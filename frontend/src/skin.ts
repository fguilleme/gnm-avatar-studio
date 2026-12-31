import * as T from "three";
import { rigMaterial } from "./lipGuard";
import { activeSkin, defaults, diagnostics, type Skin } from "./skinSettings";
import { skinMaps, slopes } from "./skinMaps";
import {
  diffusion,
  preintegrate,
  scatterLight,
  scatterUniforms,
} from "./skinScatter";

const varying = `varying vec3 sRest,sWeights;
`;
const library = `
uniform sampler2D sTile;
uniform vec3 sAdjust;
uniform int sDebug;
float zone(vec2 p,vec2 c,vec2 r){return 1.-smoothstep(.68,1.,length((p-c)/r));}
vec2 slope(vec2 p,float oil,float fade){
 vec4 a=texture2D(sTile,p)*2.-1.;
 vec2 b=texture2D(sTile,vec2(p.y,-p.x)*.69).ba*2.-1.;
 return .072*a.rg+fade*mix(.082*a.ba,.125*vec2(-b.y,b.x),oil);
}
// Pull back a rest-space gradient onto the current deformed tangent plane.
vec3 surfaceSlope(vec3 n,vec3 g,vec3 pos){
 vec3 u=dFdx(pos),v=dFdy(pos),a=cross(v,n),b=cross(n,u);
 float det=dot(u,a);
 return (a*dot(g,dFdx(sRest))+b*dot(g,dFdy(sRest)))*sign(det)/max(abs(det),1.e-12);
}
`;
const prepare = `
 vec2 chart=vMapUv*1024.;
 vec2 q=vec2(abs(chart.x-512.),chart.y);
 float eye=zone(q,vec2(75.,367.),vec2(55.,45.));
 float brow=zone(q,vec2(78.,326.),vec2(68.,32.));
 float lips=zone(q,vec2(0.,541.),vec2(88.,46.));
 float nostril=zone(q,vec2(23.,492.),vec2(18.,12.));
 float cheek=zone(q,vec2(88.,439.),vec2(76.,66.));
 float nose=zone(q,vec2(0.,443.),vec2(48.,85.));
 float forehead=zone(q,vec2(0.,274.),vec2(144.,80.));
 float chin=zone(q,vec2(0.,606.),vec2(78.,53.));
 float oil=max(nose,max(.83*forehead,.68*chin));
 float region=1.-max(max(eye,brow),max(lips,nostril));
 region*=smoothstep(.115,.19,sRest.y)*(1.-smoothstep(392.,423.,q.x));
 float ear=smoothstep(.067,.079,abs(sRest.x))*(1.-smoothstep(.022,.048,abs(sRest.z-.016)))*(1.-smoothstep(.023,.045,abs(sRest.y-.272)));
 float thin=region*max(ear,.38*zone(q,vec2(35.,477.),vec2(13.,17.)));
 float sMask=region*sAdjust.z;
 vec3 p=sRest/.032;
 float fade=1.-smoothstep(.00024,.00069,length(fwidth(sRest)));
 vec3 w=sWeights/max(dot(sWeights,vec3(1.)),.0001);

 vec2 yz=slope(p.yz,oil,fade),xz=slope(p.xz,oil,fade),xy=slope(p.xy,oil,fade);
 vec3 grad=w.x*vec3(0.,yz)+w.y*vec3(xz.x,0.,xz.y)+w.z*vec3(xy,0.);
 vec3 perturb=surfaceSlope(nonPerturbedNormal,grad,-vViewPosition);
 vec3 detailNormal=normalize(nonPerturbedNormal+clamp(perturb,vec3(-.25),vec3(.25))*sAdjust.x);
 normal=normalize(mix(normal,detailNormal,sMask));
 roughnessFactor=mix(roughnessFactor,clamp(.615-.155*oil+.035*cheek+(sAdjust.y-.5)*.44,.32,.82),sMask);
 // Symmetric low-frequency compensation only. Keep chroma and high frequencies.
 vec3 l=vec3(.2126,.7152,.0722);
 float nearL=dot(textureLod(map,vMapUv,5.).rgb,l);
 float farL=dot(textureLod(map,vec2(1.-vMapUv.x,vMapUv.y),5.).rgb,l);
 float reliable=smoothstep(.065,.19,nearL)*(1.-smoothstep(.08,.25,abs(nearL-dot(diffuseColor.rgb,l))));
 diffuseColor.rgb*=1.+sCorrect*sMask*max(cheek,forehead)*reliable*clamp((farL-nearL)/max(.1,farL+nearL),-.055,.055);
`;
const finish = `
 vec3 sD=totalDiffuse;
 ${scatterLight}
 vec3 sS=totalSpecular*.60;
 outgoingLight=mix(outgoingLight,sD+sS,sMask);
 if(sDebug==1)outgoingLight=texture2D(map,vMapUv).rgb;
 if(sDebug==2)outgoingLight=vec3(oil,region*.6,cheek+thin)*region;
 if(sDebug==3)outgoingLight=.5+.5*normal;
 if(sDebug==4)outgoingLight=vec3(roughnessFactor);
 if(sDebug==5)outgoingLight=sD;
 if(sDebug==6)outgoingLight=sS;
 if(sDebug==7)outgoingLight=abs(sD-totalDiffuse)*sMask*28.;
 if(sDebug==8)outgoingLight=vec3(thin);
`;
// Optional typed arrays may fail under memory pressure. Don't hide unrelated
// shader/programming errors or retry the same allocation on every frame.
function optionalTexture(make: () => T.DataTexture) {
  try {
    return make();
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    console.warn("[GNM Skin] texture allocation failed:", make.name);
    return null;
  }
}

export function skinMaterial(
  id: string,
  body: T.SkinnedMesh | undefined,
  el: HTMLCanvasElement,
  renderer: T.WebGLRenderer,
  scene: T.Scene,
  camera: T.PerspectiveCamera,
) {
  const mat = body && rigMaterial(body);
  if (
    !body?.geometry.hasAttribute("_gnm_id") ||
    !body.geometry.hasAttribute("uv") ||
    !mat?.map ||
    !mat.normalMap
  ) {
    el.dataset.skin = "A (missing maps)";
    return () => {};
  }
  mat.userData.skinMaps = skinMaps(
    id,
    mat.map.image as { width: number; height: number },
  );
  const original = mat.onBeforeCompile,
    key = mat.customProgramCacheKey();
  const adjust = new T.Vector3(),
    debug = { value: 0 },
    tile = { value: null as T.DataTexture | null },
    correct = { value: 0 };
  let enabled = false,
    tileAvailable = true,
    lutAvailable = true;
  let pass: ReturnType<typeof diffusion>,
    hdr = true;
  const scatter = new T.Vector4(),
    lut = { value: null as T.DataTexture | null },
    blur = { value: null as T.Texture | null };
  mat.customProgramCacheKey = () => key + (enabled ? ":skin-v1" : "");
  mat.onBeforeCompile = function (s, r) {
    original.call(this, s, r);
    if (!enabled) return;
    Object.assign(s.uniforms, {
      sTile: tile,
      sAdjust: { value: adjust },
      sDebug: debug,
      sCorrect: correct,
    });
    s.vertexShader =
      varying +
      s.vertexShader.replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
    sRest=position;sWeights=pow(abs(normal),vec3(4.));`,
      );
    Object.assign(s.uniforms, {
      sBlur: blur,
      sLut: lut,
      sSSS: { value: scatter },
    });
    s.fragmentShader =
      varying +
      library +
      scatterUniforms +
      "uniform float sCorrect;\n" +
      s.fragmentShader
        .replace(
          "#include <normal_fragment_maps>",
          "#include <normal_fragment_maps>\n" + prepare,
        )
        .replace(
          "#include <opaque_fragment>",
          finish + "\n#include <opaque_fragment>",
        );
  };
  mat.addEventListener("dispose", () => {
    tile.value?.dispose();
    pass?.dispose();
    lut.value?.dispose();
  });
  return (o: Skin = defaults) => {
    if (!tileAvailable) return;
    let mode = activeSkin(o, true, el.width, hdr, lutAvailable);
    debug.value = diagnostics.indexOf(o.debug);
    const on = mode !== "A" || debug.value > 0;
    if (enabled !== on) {
      const defs = (mat.defines ??= {});
      if (on) {
        tile.value ??= optionalTexture(slopes);
        if (!tile.value) {
          tileAvailable = false;
          el.dataset.skin = "A";
          return;
        }
        defs.SKIN_MATERIAL = 1;
      } else delete defs.SKIN_MATERIAL;
      enabled = on;
      mat.needsUpdate = true;
    }
    adjust.set(o.relief, o.roughness, mode === "A" ? 0 : 1);
    correct.value = o.correction;
    blur.value = null;
    if (mode === "C desktop") {
      pass ??= diffusion(renderer, scene, camera, body, mat);
      blur.value = pass?.render(o.radius) ?? null;
      if (!blur.value) {
        hdr = false;
        mode = activeSkin(o, true, el.width, false, lutAvailable);
      }
    }
    if (mode !== "C desktop" && pass) {
      pass.dispose();
      pass = undefined;
    }
    if (mode === "C mobile" && !lut.value) {
      lut.value = optionalTexture(preintegrate);
      if (!lut.value) {
        lutAvailable = false;
        mode = "B";
      }
    }
    scatter.set(
      mode.startsWith("C") ? o.scatter : 0,
      o.radius,
      o.transmission,
      blur.value ? 1 : 0,
    );
    if (el.dataset.skin !== mode) el.dataset.skin = mode;
  };
}