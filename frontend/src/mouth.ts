import * as T from "three";
import { rigMaterial } from "./lipGuard";
import { portal, cavity } from "./mouthPortal";
import { mouthMask } from "./mouthMask";
import { diagnostics, effective, defaults, type Mouth } from "./mouthSettings";

// Perturb the deformed view normal in the surface direction of increasing phase.
// This is an analytic height derivative, not a derivative of the photograph.
const detail = `
vec3 mSlope(vec3 n,vec3 p,float phase){
 vec3 u=dFdx(p),v=dFdy(p),a=cross(v,n),b=cross(n,u);
 vec3 g=a*dFdx(phase)+b*dFdy(phase);
 return sign(dot(u,a))*g*inversesqrt(max(1.e-20,dot(g,g)));
}
`;
const treatments: Record<string, string> = {
  Skin: `
 float mArea=smoothstep(.03,.94,vOral.x),mShine=vOral.z;
 float phase=vOral.w*440.+.55*sin(vOral.w*96.+mShine*1.7)+.4*sin(205.*vOral.w);
 float detailScale=1.-smoothstep(.95,3.05,fwidth(phase));
 vec3 slope=mSlope(normal,-vViewPosition,phase);
 if(mArea>0.){
   normal=normalize(normal+slope*(.13*mAdjust.x*detailScale*mArea*cos(phase)));
   roughnessFactor=mix(roughnessFactor,mix(mix(.455,.365,vOral.y),.26,mShine),mArea);
   diffuseColor.rgb*=1.-.065*mShine*mArea;
 }
 vec3 mID=mix(vec3(.64,.035,.08),vec3(.16,.01,.11),mShine);`,
  Enamel: `
 float mArea=1.,mShine=.16;
 vec3 mID=vec3(.75,.63,.24);
 float neckTint=1.-smoothstep(.0,.48,vOral.x);
 diffuseColor.rgb*=mix(vec3(.93,.989,1.14),vec3(1.,.945,.84),mAdjust.y)
  *mix(vec3(1.),vec3(.97,.84,.72),neckTint)*(.96+.036*vOral.w-.125*vOral.z);
 roughnessFactor=.335+.08*neckTint;`,
  Gums: `float mArea=1.,mShine=.73;vec3 mID=vec3(.085,.56,.27);
 roughnessFactor=.435;diffuseColor.rgb*=vec3(1.,.95,.96);`,
  Tongue: `float mArea=1.,mShine=.85;vec3 mID=vec3(.03,.29,.85);
 vec2 grain=vOralUV*vec2(497.,563.);
 float fine=1.-smoothstep(.9,3.,length(fwidth(grain)));
 float seed=grain.x+sin(grain.y*1.75)+sin(grain.x*.36);
 float dots=cos(seed)*sin(grain.y+cos(grain.x));
 normal=normalize(normal+.085*fine*dots*mSlope(normal,-vViewPosition,seed));
 diffuseColor.rgb*=.91+.105*vOral.x+.04*vOral.y+.048*fine*dots;
 roughnessFactor=.57-.045*vOral.x;`,
};

export function mouthMaterials(
  meshes: T.SkinnedMesh[],
  head: T.Object3D,
  camera: T.Camera,
  el: HTMLCanvasElement,
) {
  const skin = meshes.find((m) => rigMaterial(m).name === "Skin");
  const gate = portal(
      skin,
      head,
      camera,
      meshes.find((m) => rigMaterial(m).name === "Enamel"),
    ),
    effects = new T.Vector4(),
    lite = { value: false };
  const hook = "getDirectionalLightInfo( directionalLight, directLight );";
  const lighting = T.ShaderChunk.lights_fragment_begin;
  const shadow = lighting.replace(
    hook,
    hook +
      `
  if(mEffects.x>0.){
   mVis=mDirect(mP,mat3(mFromView)*directLight.direction);
   mMax=max(mMax,mVis);
   directLight.color*=mix(1.,mVis,mEffects.x);
  }`,
  );
  const tongueShadow = shadow.replace(
    "mVis=mDirect(mP,mat3(mFromView)*directLight.direction);",
    "$& mVis*=mTeeth(mP,mat3(mFromView)*directLight.direction);",
  );
  const adjust = new T.Vector2(),
    debug = { value: 0 };
  const surfaces: string[] = [];
  let enabled = false,
    previous = "";
  const materials: T.MeshStandardMaterial[] = [];
  for (const mesh of meshes) {
    const mat = rigMaterial(mesh),
      name = mat.name;
    if (!Object.hasOwn(treatments, name)) continue;
    const mask = mouthMask(mesh.geometry, name);
    if (!mask) continue;
    surfaces.push(name);
    materials.push(mat);
    mesh.geometry.setAttribute("mouthMask", mask);
    const compile = mat.onBeforeCompile,
      key = mat.customProgramCacheKey();
    mat.customProgramCacheKey = () => (enabled ? key + ":mouth:" + name : key);
    mat.onBeforeCompile = function (s, r) {
      compile.call(this, s, r);
      if (!enabled) return;
      Object.assign(s.uniforms, {
        mAdjust: { value: adjust },
        mDebug: debug,
        ...gate.uniforms,
        mEffects: { value: effects },
        mLite: lite,
      });
      const vary = "varying vec4 vOral; varying vec2 vOralUV;\n";
      s.vertexShader =
        vary +
        "attribute vec4 mouthMask;\n" +
        s.vertexShader.replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
 vOral=mouthMask;vOralUV=uv;`,
        );
      s.fragmentShader =
        vary +
        "uniform vec2 mAdjust; uniform int mDebug;\n" +
        detail +
        cavity +
        s.fragmentShader
          .replace(
            "#include <lights_physical_fragment>",
            treatments[name] +
              `
 vec3 mP=(mFromView*vec4(-vViewPosition,1.)).xyz;
 float mVis=1.,mMax=0.,mAmbient=${name === "Skin" ? "1." : "mix(1.,mFill(mP),mEffects.x)"};
 float mFilm=mEffects.w*mShine*mArea;
 // One dielectric lobe: narrow it instead of adding a second specular pass.
 roughnessFactor=mix(roughnessFactor,.235,mFilm*.72);
 ${name === "Skin" ? "if(mDebug==8)discard;" : ""}
 #include <lights_physical_fragment>`,
          )
          .replace(
            "#include <lights_fragment_begin>",
            name === "Skin"
              ? lighting
              : name === "Tongue"
                ? tongueShadow
                : shadow,
          )
          .replace(
            "#include <opaque_fragment>",
            `
 if(mArea>0.){
 vec3 d=reflectedLight.directDiffuse+reflectedLight.indirectDiffuse*mAmbient;
 vec3 sp=reflectedLight.directSpecular+reflectedLight.indirectSpecular*mAmbient*mAmbient;
 // Approximate thin enamel from the crown edge. No alpha or sampling across lips.
 ${
   name === "Enamel"
     ? `float mThin=vOral.y*mEffects.y*(.65+.35*vOral.z);
 d=mix(d,d*vec3(.85,.95,1.05)+reflectedLight.indirectDiffuse*mAmbient*.16,.66*mThin);`
     : `vec3 wrap=reflectedLight.indirectDiffuse*mAmbient*vec3(1.48,1.14,1.01);
 d=mix(d,.76*d+.42*wrap,mEffects.z*mArea);`
 }
 d*=1.-.025*mFilm;
 sp*=1.+.65*mFilm;
 vec3 oralColor=d+sp*${name === "Enamel" ? ".32" : name === "Tongue" ? ".085" : name === "Gums" ? ".15" : ".26"};
 outgoingLight=mix(outgoingLight,oralColor,mArea);
 if(mDebug==1)outgoingLight=mID;
 if(mDebug==2)outgoingLight=vec3(mArea);
 if(mDebug==3)outgoingLight=.5+.5*normal;
 if(mDebug==4)outgoingLight=vec3(clamp(.5+(vViewPosition.z-length(mFromView[3].xyz)+.1)*12.,0.,1.));
 if(mDebug==5){vec4 rim=mSlice(mP.x);float line=min(abs(mP.y-rim.y),abs(mP.y-rim.z));outgoingLight=mix(mID*.22,vec3(.04,1.,.55),1.-smoothstep(.00024,.00062,line));}
 if(mDebug==6||mDebug==8)outgoingLight=vec3(mMax);
 if(mDebug==7)outgoingLight=vec3(mAmbient);
 }
 #include <opaque_fragment>`,
          );
    };
  }
  const scope = surfaces.join("/");
  return (o: Mouth = defaults) => {
    lite.value =
      o.profile === "mobile" || (o.profile === "auto" && el.width <= 820);
    const ready =
      o.mode === "c" &&
      lighting !== shadow &&
      surfaces.includes("Skin") &&
      gate.sample(lite.value);
    const active = effective(o, materials.length > 0, ready);
    if (active === "c")
      effects.set(o.occlusion, o.transmission, o.scatter, o.wet);
    else effects.set(0, 0, 0, 0);
    if (el.hasAttribute("data-mouth-probe"))
      Object.assign(el, {
        mouthTrace: ready
          ? {
              opening: gate.uniforms.mOpening.value,
              edges: gate.edges.map((e) => e.toArray()),
            }
          : null,
      });
    if (enabled !== (active !== "a")) {
      enabled = !enabled;
      // hairShade wraps onBeforeCompile and owns the skin cache key on F/G.
      // A real define distinguishes programs even after that wrapper is installed.
      for (const mat of materials) {
        const defs = (mat.defines ??= {});
        if (enabled) defs.MOUTH_MATERIAL = 1;
        else delete defs.MOUTH_MATERIAL;
        mat.needsUpdate = true;
      }
    }
    adjust.set(o.relief, o.tint);
    debug.value = diagnostics.indexOf(o.debug);
    const status =
      active.toUpperCase() +
      (active === "c" ? (lite.value ? " mobile" : " desktop") : "") +
      " · " +
      scope +
      (active !== o.mode ? " (fallback / effects off)" : "");
    if (previous !== status) el.dataset.mouth = previous = status;
  };
}
