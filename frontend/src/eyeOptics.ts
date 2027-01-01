import { pigments, validIris } from "./iris.ts";
import * as T from "three";
import type { Options } from "./attention.ts";
import type { Weights } from "./motion.ts";
import { ray, type Target } from "./gaze.ts";

// A bounded artistic response to incident rig power, not display brightness.
export function adapt(
  current: number,
  light: number,
  scale: number,
  dt: number,
) {
  const goal = T.MathUtils.clamp(
    scale * (1.24 - 0.48 * T.MathUtils.smoothstep(light, 0, 6)),
    0.65,
    1.35,
  );
  return T.MathUtils.damp(current, goal, goal < current ? 4 : 1.75, dt);
}
export function opticsShift(
  bone: T.Object3D,
  axis: T.Vector3,
  view: T.Vector3,
  out: T.Vector2,
) {
  const d = view.clone().transformDirection(bone.matrixWorld.clone().invert());
  d.applyQuaternion(
    new T.Quaternion().setFromUnitVectors(axis, new T.Vector3(0, 0, 1)),
  );
  // Inner UV slope ≈ 20/m. Keep the recess below half a millimetre.
  return out.set(-d.x, d.y).multiplyScalar(0.008);
}
const common = `
uniform vec2 eyeShift;
uniform vec4 eyeDrive; // pupil scale, detail, lid shading, closure
uniform vec3 eyePivot,eyeUp,eyeRight,eyeKey,eyeColor;
uniform float lidLift, shellActive;
`;
// One sRGB map, decoded by the renderer before any lighting multiplication.
// The pupil already exists in the source. Resize it by resampling the annulus,
// returning to the original UV before crossing the iris / sclera seam.
// Tint only the interior of the sampled annulus. Preserve the native pupil
// transition, the dark limbus, texture contrast and all subsequent lighting.
const tinted = `
 float irisRadius=length(lookupEye);
 float zone=smoothstep(.046,.054,irisRadius)*(1.-smoothstep(.152,.192,irisRadius));
 float luma=dot(diffuseColor.rgb,vec3(.2126,.7152,.0722));
 // At portrait scale mip filtering can mix dark pupil texels into the ring.
 zone*=smoothstep(.013,.040,luma);
 diffuseColor.rgb=mix(diffuseColor.rgb,luma*irisPigment,zone);
`;
const iris = `
 vec2 uvEye=vMapUv-vec2(.5);
 uvEye-=eyeShift*(1.-smoothstep(.085,.176,length(uvEye)));
 float rEye=length(uvEye);
 float pupilEdge=.048*eyeDrive.x;
 float rMap=rEye<pupilEdge ? rEye/eyeDrive.x : mix(.048,.18,(rEye-pupilEdge)/(.18-pupilEdge));
 vec2 lookupEye=uvEye*(rEye>.00001 && rEye<.18?rMap/max(.00001,rEye):1.);
 diffuseColor*=texture2D(map,vec2(.5)+lookupEye);
 #ifndef EYE_LITE
 float detail=eyeDrive.y*(1.-smoothstep(.004,.016,fwidth(rEye)));
 float theta=atan(uvEye.y,uvEye.x+1e-7);
 float band=smoothstep(pupilEdge,pupilEdge+.014,rEye)*(1.-smoothstep(.169,.19,rEye));
 float ripple=sin(59.*theta+sin(11.*theta)+rEye*19.);
 diffuseColor.rgb*=1.+detail*band*.065*ripple;
 float edge=rEye+.003*sin(17.*theta)+.002*sin(43.*theta);
 diffuseColor.rgb*=1.-.16*detail*smoothstep(.15,.18,edge)*(1.-smoothstep(.187,.202,edge));
 #endif
`;
// An analytic approximation of the moving lid margins in head space (mm).
const lid = `
 vec3 deltaEye=(-vViewPosition-eyePivot)*1000.;
 float across=abs(dot(deltaEye,eyeRight));
 float level=dot(deltaEye,eyeUp)-lidLift;
 float corner=smoothstep(6.,14.,across);
 float shadow=smoothstep(.2,5.4,level+corner*2.+4.*eyeDrive.w);
 // Keep the globe free of highlights tied to an estimated lid margin.
 diffuseColor.rgb*=1.-eyeDrive.z*.28*shadow;
`;
// In the globe's UVs, not screen coordinates. Only the Sclera material gets this code.
const white = `
 vec2 veinUV=vMapUv-vec2(.5);
 float vx=abs(veinUV.x), vr=length(veinUV);
 float footprint=max(length(dFdx(veinUV)),length(dFdy(veinUV)));
 float fade=smoothstep(.211,.295,vr)*smoothstep(.15,.255,vx)
     *(1.-smoothstep(.005,.012,footprint));
 float vascular=0.;
 if(fade>0. && eyeDrive.z>0.){
   float side=step(0.,veinUV.x);
   float aa=max(.0004,.56*footprint);
   for(int j=0;j<5;j++){
     float k=float(j), phase=1.73*k+side*2.35;
     float u=.414-vx;
     float y0=(k-2.)*.051+.012*sin(phase*3.1)+.009;
     float path=y0*(1.-1.9*u)+.033*sin(phase+u*9.)
        +.006*sin(91.*u+phase+.7*sin(32.*u))+.0025*sin(211.*u+phase*4.);
     float width=.0024*(1.-smoothstep(.036,.206,u));
     float mainVein=1.-smoothstep(width-aa,width+aa,abs(veinUV.y-path));
     float split=u-.05-.04*sin(phase);
     float branch=path+split*(.44+.11*cos(phase))*mix(-1.,1.,mod(k,2.))+.003*sin(split*116.);
     float twig=smoothstep(0.,.015,split)*(1.-smoothstep(.045,.109,split))
       *(1.-smoothstep(.55*width-aa,.55*width+aa,abs(veinUV.y-branch)));
     vascular=max(vascular,max(mainVein,.72*twig)*min(1.,width/aa));
   }
 }
 diffuseColor.rgb*=1.-eyeDrive.z*vascular*fade*vec3(.012,.205,.168);
 diffuseColor.rgb*=mix(vec3(1.),vec3(.98,.96,.93)*mix(vec3(1.),vec3(1.,.86,.84),corner),eyeDrive.z);
`;
const shell = `
 vec3 Veye=normalize(vViewPosition);
 vec3 lampEye=normalize(mat3(viewMatrix)*eyeKey);
 float fr=.025+.975*pow(clamp(1.-dot(normal,Veye),0.,1.),5.);
 // A bright core and a weaker inner shoulder from the same key light.
 vec3 reflectedEye=reflect(-Veye,normal);
 float spot=smoothstep(.976,.999,dot(reflectedEye,lampEye));
 float softbox=smoothstep(.938,.999,dot(reflectedEye,normalize(lampEye+.52*Veye)));
 spot=max(spot,.31*softbox*softbox);
 float openEye=1.-smoothstep(.42,.93,eyeDrive.w);
 outgoingLight=reflectedLight.indirectSpecular+eyeColor*(.55+fr)*spot;
 diffuseColor.a=openEye*clamp(.055+fr+.74*spot,0.,.86);
 #include <opaque_fragment>
`;

type Eye = { s: string; bone: T.Object3D; axis?: T.Vector3; shift: T.Vector2 };
export function eyeOptics(
  eyes: Eye[],
  meshes: T.SkinnedMesh[],
  camera: T.Camera,
  key: T.DirectionalLight,
  sky: T.HemisphereLight,
) {
  const dir = new T.Vector3(),
    color = new T.Color();
  let pupil = 1;
  const sides = eyes.map((e) => {
    const pivot = new T.Vector3(),
      up = new T.Vector3(),
      right = new T.Vector3(),
      pigment = new T.Vector3(),
      drive = new T.Vector4(),
      lift = { value: 0 },
      shellActive = { value: 0 };
    const uniforms = {
      irisPigment: { value: pigment },
      eyePivot: { value: pivot },
      eyeUp: { value: up },
      eyeRight: { value: right },
      eyeDrive: { value: drive },
      eyeKey: { value: dir },
      eyeColor: { value: color },
      eyeShift: { value: e.shift },
      shellActive,
      lidLift: lift,
    };
    const parts = meshes.flatMap((m) => {
      const mat = m.material;
      if (
        Array.isArray(mat) ||
        !(mat instanceof T.MeshStandardMaterial) ||
        !["Iris", "Sclera", "Cornea"].some(
          (name) => mat.name === name + " " + e.s.toUpperCase(),
        )
      )
        return [];
      const cornea = mat.name.startsWith("Cornea"),
        inner = mat.name.startsWith("Iris");
      if (!cornea && !mat.map) return [];
      const variants = new Map<string, T.MeshStandardMaterial>();
      return [
        {
          dispose() {
            m.material = mat;
            for (const v of variants.values()) v.dispose();
          },
          select(o: Options) {
            const shade = validIris(o.iris);
            const tint = inner && shade !== 'original';
            if (tint) pigment.fromArray(pigments[shade]);
            if (
              !e.axis ||
              o.material === "legacy" ||
              (!o.effects.some(Boolean) && !tint) ||
              (cornea && !o.effects[2])
            ) {
              m.material = mat;
              return;
            }
            const variant = o.material + (tint ? ':iris' : '');
            let v = variants.get(variant);
            if (!v) {
              const lite = o.material === "lite";
              v = mat.clone();
              const cacheKey = `ocular:${mat.name}:${lite}` + (tint ? ":iris" : "");
              v.customProgramCacheKey = () => cacheKey;
              v.onBeforeCompile = (s) => {
                Object.assign(s.uniforms, uniforms);
                let code = s.fragmentShader;
                if (cornea)
                  code = code.replace("#include <opaque_fragment>", shell);
                else {
                  code = code.replace(
                    "#include <map_fragment>",
                    (inner ? (tint ? iris.replace("#ifndef EYE_LITE", tinted+"\n #ifndef EYE_LITE") : iris) : "#include <map_fragment>") +
                      lid +
                      (inner ? "" : white),
                  );
                  code = code.replace(
                    "#include <opaque_fragment>",
                    `
 outgoingLight-=(reflectedLight.directSpecular+reflectedLight.indirectSpecular)*.72*shellActive;
 #include <opaque_fragment>`,
                  );
                }
                s.fragmentShader =
                  (lite ? "#define EYE_LITE\n" : "") + common + (tint ? "uniform vec3 irisPigment;\n" : "") + code;
              };
              variants.set(variant, v);
            }
            m.material = v;
          },
        },
      ];
    });
    return {
      dispose() {
        for (const part of parts) part.dispose();
      },
      update(o: Options, pose: Weights, lens: Target) {
        for (const part of parts) part.select(o);
        e.shift.set(0, 0);
        if (!e.axis || o.material === "legacy") return;
        shellActive.value = +o.effects[2];
        e.bone.getWorldPosition(pivot);
        if (o.effects[0] && o.material === "full")
          opticsShift(e.bone, e.axis, ray(lens, pivot), e.shift);
        pivot.applyMatrix4(camera.matrixWorldInverse);
        const parent = e.bone.parent!.matrixWorld;
        up.set(0, 1, 0)
          .transformDirection(parent)
          .transformDirection(camera.matrixWorldInverse);
        right
          .set(1, 0, 0)
          .transformDirection(parent)
          .transformDirection(camera.matrixWorldInverse);
        const weight = (k: string) => pose[k + "_" + e.s] || 0;
        lift.value =
          1.6 * weight("eyes_look_up") -
          1.9 * weight("eyes_look_down") +
          weight("upper_lid_raiser") +
          0.6 * weight("cheek_raiser");
        drive.set(
          o.effects[4] ? pupil : 1,
          +o.effects[1],
          +o.effects[3],
          weight("eyes_closed"),
        );
      },
    };
  });
  return {
    dispose() {
      for (const side of sides) side.dispose();
    },
    update(o: Options, pose: Weights, lens: Target, dt: number) {
      dir.copy(key.position).sub(key.target.position).normalize();
      color.copy(key.color).multiplyScalar(key.intensity);
      pupil = adapt(
        pupil,
        key.intensity + 0.8 * sky.intensity,
        o.pupil,
        dt / 1000,
      );
      for (const side of sides) side.update(o, pose, lens);
      return o.effects[4] && o.material !== "legacy" ? pupil : 1;
    },
  };
}
