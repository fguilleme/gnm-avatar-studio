import * as T from "three";
import { shadeG } from "./hairLightG.ts";
import type { optionsG } from "./hairG.ts";
import type { OptionsF } from "./hairDetail.ts";
import { deepMap, sampleDeep, type Deep } from "./hairDeep.ts";
import type { Groom } from "./hair.ts";

// PBRT 4, Scattering from Hair, SigmaAFromConcentration (sRGB primaries).
// Inverse fibre diameters, not 1/mm. Empirical *artist* coordinates, not
// measured concentrations. Increasing warmth also increases optical length.
export function absorption(w: number) {
  const eu = 0.39 + 0.18 * w,
    ph = 0.035 + 0.99 * w + 1.23 * w * w * w;
  return [
    0.419 * eu + 0.187 * ph,
    0.697 * eu + 0.4 * ph,
    1.37 * eu + 1.05 * ph,
  ];
}
export function opticalDepth(tau: number[], distance: number) {
  const z = Math.sqrt(Math.max(0, distance)) * tau.length;
  return tau.reduce(
    (v, t, i) => v + Math.max(0, t) * T.MathUtils.clamp(z - i, 0, 1),
    0,
  );
}
// Greedy root clusters, in authored order, never draw order. Do not mix
// diverging tangents across a part or bridge fringe and hanging sections.
export function metrics(g: T.BufferGeometry) {
  const { position: p, uv, lockInfo } = g.attributes,
    data = new Float32Array(p.count * 4);
  const fringe = new Set(
    g.userData.fringeGuides.map((r: { base: number }) => r.base),
  );
  const groups: {
    root: T.Vector3;
    dir: T.Vector3;
    zone: number;
    id: number;
  }[] = [];
  const mid = (j: number) =>
    new T.Vector3()
      .fromBufferAttribute(p, j)
      .lerp(new T.Vector3().fromBufferAttribute(p, j + 1), 0.5);
  for (let i = 0; i < p.count;) {
    const start = i,
      a = mid(i);
    let last = a,
      len = 0;
    do {
      const b = mid(i);
      len += 1000 * b.distanceTo(last);
      last = b;
      data[i * 4] = data[i * 4 + 4] = len;
      i += 2;
    } while (i < p.count && uv.getY(i) !== 1);
    const dir = mid(start + 2)
        .sub(a)
        .normalize(),
      isBang = fringe.has(start);
    const zone =
      (isBang ? 10 : uv.getX(start) < 0.25 ? 20 : last.y < -0.05 ? 30 : 40) +
      Math.sign(last.x);
    let best = 0.000225,
      group;
    for (const candidate of groups) {
      if (
        zone !== candidate.zone ||
        candidate.dir.dot(dir) < 0.86 ||
        a.x * candidate.root.x < 0
      )
        continue;
      const d = candidate.root.distanceToSquared(a);
      if (d < best) {
        best = d;
        group = candidate;
      }
    }
    if (!group) {
      group = { root: a, dir, zone, id: Math.abs(lockInfo.getX(start)) % 1 };
      groups.push(group);
    }
    for (let j = start; j < i; j++) {
      data[j * 4 + 1] = len;
      data[j * 4 + 2] = group.id;
      data[j * 4 + 3] = isBang ? 0 : 1;
    }
  }
  return data;
}

// Rest arc table for the actual shortened fibre at every draw sample. Includes
// transverse E offset, flyaway lift and sub-lock spread. No dynamics or contact.
export function arcTable(
  g: T.InstancedBufferGeometry,
  roots: number[],
  points: Float32Array,
  width: number,
  steps: number,
  metric: Float32Array,
  f: OptionsF,
) {
  const n = g.instanceCount,
    cols = steps + 1,
    rows = Math.floor(1024 / cols);
  const table = new Float32Array(1024 * Math.ceil(n / rows)),
    attr = new Float32Array(4 * n);
  const { bindingE: b, shapeE: s, noiseE: r } = g.attributes,
    mid = new T.Vector3(),
    edge = new T.Vector3(),
    side = new T.Vector3(),
    out = new T.Vector3(),
    last = new T.Vector3();
  const sin = Math.sin;
  for (let i = 0; i < n; i++) {
    const row = b.getX(i),
      m = roots[row] * 4,
      group = metric[m + 2],
      free = metric[m + 3],
      scale = f.clumps && free && r.getZ(i) < 0.0015 ? 1 : 0;
    let len = 0;
    for (let j = 0; j <= steps; j++) {
      const u = (j / steps) * s.getX(i),
        v = u * s.getZ(i),
        k = Math.min(Math.floor(v), s.getZ(i) - 1),
        a = row * width * 4 + k * 12;
      const at = (d: number) =>
        points[a + d] + (v - k) * (points[a + 12 + d] - points[a + d]);
      mid.set(at(0), at(1), at(2));
      edge.set(at(4), at(5), at(6));
      side.copy(edge).multiplyScalar(1 / Math.max(0.0001, edge.length()));
      out.set(mid.x, Math.max(0, mid.y), mid.z).normalize();
      const lift = T.MathUtils.smoothstep(u, 0, 0.28),
        phase = r.getX(i) + u * 6.28,
        res = r.getY(i) - 0.5;
      const off =
        0.0017 * sin(phase) +
        res * 0.0013 * sin(13 * u + r.getX(i)) +
        u * u * s.getW(i) * 0.0025;
      const release = T.MathUtils.smoothstep(u, 0.65, 1),
        pull =
          f.cohesion *
          0.01 *
          lift *
          (1 - release * (0.5 + 0.5 * r.getY(i))) *
          scale;
      const shift =
        scale *
        f.separation *
        0.01 *
        release *
        (0.003 * sin(phase + 2 * group) + 0.002 * res);
      mid
        .addScaledVector(edge, s.getW(i) * (1 - 0.36 * pull))
        .addScaledVector(
          side,
          lift * off * (1 - 0.64 * pull) +
            pull *
              (0.0013 * sin(6.28 * group + 4 * u) + 0.001 * sin(r.getX(i))) +
            shift,
        )
        .addScaledVector(
          out,
          lift * (r.getZ(i) * (0.8 + 0.35 * sin(phase)) + 0.0005 * res),
        );
      if (j) len += 1000 * mid.distanceTo(last);
      last.copy(mid);
      table[Math.floor(i / rows) * 1024 + (i % rows) * cols + j] = len;
    }
    attr.set([len, group, free, scale], i * 4);
  }
  g.setAttribute("lockF", new T.InstancedBufferAttribute(attr, 4));
  const tex = new T.DataTexture(
    table,
    1024,
    table.length / 1024,
    T.RedFormat,
    T.FloatType,
  );
  tex.needsUpdate = true;
  g.addEventListener("dispose", () => tex.dispose());
  return tex;
}
const grouped = `
 // The ribbon sides already use parallel transport. Project onto the bent
 // guide normal plane, never the camera plane. Lock phase is shared by the
 // primary cluster; noiseE.x is shared by E's five-fibre subgroups.
 if(lockF.w>0. && lift>0.){
   vec3 tangentF=texelFetch(rootsE,b,0).xyz-texelFetch(rootsE,a,0).xyz;
   if(bindingE.y>=0.){
    float dtF=1./shapeE.z;
    tangentF+=.5*smoothstep(0.,.045,m.w)*(displacementE(bindingE.y,min(1.,u+dtF))-displacementE(bindingE.y,max(0.,u-dtF)));
   }
   tangentF/=max(length(tangentF),1.e-6);
   vec3 transported=side-dot(side,tangentF)*tangentF;
   transported/=max(.1,length(transported));
   float releaseF=smoothstep(.65,1.,u);
   float pullF=groupF.x*lift*(1.-releaseF*(.5+.5*noiseE.y));
   float spreadF=groupF.y*releaseF*(.003*sin(phase+2.*lockF.y)+.002*residual);
   float localF=.0017*sin(phase)+residual*.0013*sin(13.*u+noiseE.x)+u*u*shapeE.w*.0025;
   float targetF=.0013*sin(6.28*lockF.y+4.*u)+.001*sin(noiseE.x);
   p+=transported*(pullF*(targetF-.36*length(edge.xyz)*shapeE.w-.64*lift*localF)+spreadF);
 }
`;
export function strandF(
  s: T.WebGLProgramParametersWithUniforms,
  tex: T.DataTexture,
  steps: number,
  f: OptionsF,
) {
  const rows = Math.floor(1024 / (steps + 1));
  s.uniforms.arcF = { value: tex };
  s.uniforms.groupF = {
    value: new T.Vector2(0.01 * f.cohesion, 0.01 * f.separation),
  };
  s.vertexShader =
    `attribute vec4 lockF;uniform highp sampler2D arcF;uniform vec2 groupF;varying vec4 metricF;\n` +
    s.vertexShader.replace(
      "vec3 centreE=pointE",
      `
 int slotF=gl_InstanceID%${rows};
 float arc=texelFetch(arcF,ivec2(slotF*${steps + 1}+int(position.x),gl_InstanceID/${rows}),0).r;
 metricF=vec4(arc,lockF.xyz);
 vec3 centreE=pointE`,
    );
  if (f.clumps)
    s.vertexShader = s.vertexShader
      .replace("#ifdef CONTACT_E", grouped + "\n #ifdef CONTACT_E")
      .replace(
        "float pixel=max",
        `width*=1.-.32*groupF.y*lockF.w*smoothstep(.72,1.,t);\n float pixel=max`,
      );
}

// F keeps the two original lighting paths. Alter the key before RE_Direct
// and its custom lobes only, never the environment, skin or fill lights.
function shade(
  s: T.WebGLProgramParametersWithUniforms,
  f: OptionsF,
  deep: Deep,
  curve: boolean,
  dye: boolean,
  sigma: T.Vector3,
) {
  const natural = f.pigment && f.natural && !dye;
  const extra = deep ? `uniform mat4 lightF;varying vec3 shadowCoordF;\n` : "";
  const coord = deep
    ? `shadowCoordF=.5+.5*(lightF*modelMatrix*vec4(${curve ? "centreE" : "transformed"},1.)).xyz;`
    : "";
  s.vertexShader =
    extra +
    (curve
      ? s.vertexShader.replace(
          "vNormal=normalize(radial",
          coord + "vNormal=normalize(radial",
        )
      : "attribute vec4 lockF; varying vec4 metricF;\n" +
        s.vertexShader.replace(
          "#include <project_vertex>",
          `metricF=lockF;${coord}\n#include <project_vertex>`,
        ));
  Object.assign(s.uniforms, deep?.uniforms, {
    sigmaF: { value: sigma },
    rootF: { value: new T.Vector2(f.rootMM, f.roots ? f.rootPower / 100 : 0) },
    strengthF: {
      value: new T.Vector3(
        f.clumps ? f.cohesion / 100 : 0,
        f.shadow / 100,
        f.bounce / 100,
      ),
    },
  });
  let code = s.fragmentShader;
  const pigment = `
 float variationF=metricF.z-.5;
 float mmF=min(.32*metricF.y,rootF.x*(1.+.32*variationF));
 float rootMaskF=(1.-smoothstep(0.,max(.001,mmF),metricF.x))*step(.001,mmF)*rootF.y*mix(.4,1.,metricF.w);
 float grainF=sampledDiffuseColor.r;
 vec3 pathF=clamp(diffuseColor.rgb,vec3(.0001),vec3(1.));
 ${
   natural
     ? `// Replace inherited colour rather than tint it twice. Keep neutral greys.
 float pathLengthF=1.53*(1.+.19*variationF+.045*(gnmOpticsLock-.5));
 vec3 absorbF=sigmaF*pathLengthF;
 float toneF=clamp(vColor.r*1.35,.24,1.32);
 if(vColor.r-vColor.b>.025){
   pathF=exp(-absorbF);
   // Lower attenuation on the short path contributes a small warm glint.
   diffuseColor.rgb=mix(pathF,sqrt(pathF),.15)*(.13+.64*grainF)*(.20+.74*toneF);
 }`
     : ""
 }
 vec3 rootsF=exp(-rootMaskF*vec3(.95,1.03,1.11));
 pathF*=rootsF;diffuseColor.rgb*=rootsF;
 float bandF=.5+.5*sin(6.283*(metricF.z+gnmOpticsUv.x*4.+.16*sin(7.*gnmOpticsTip+metricF.z*6.)));
 float valleysF=1.-strengthF.x*metricF.w*smoothstep(5.,40.,metricF.x)*(.48*bandF*bandF-.52*variationF);
 diffuseColor.rgb*=valleysF;
 float tauF=${deep ? "thicknessF()*.31*strengthF.y" : "-log(max(.01,1.-clamp(diffuseColor.a,0.,.98)))"};
 float keyF=${deep ? "exp(-tauF)" : "1."};
 `;
  code = code.replace(
    "#include <roughnessmap_fragment>",
    pigment + "\n#include <roughnessmap_fragment>",
  );
  if (natural)
    code = code
      .replace("(.31+.69*sigmaE)", "vec3(1.)")
      .replace("(.42+.85*tint)", "vec3(1.)")
      .replace("sqrt(max(diffuseColor.rgb,vec3(0.)))", "sqrt(pathF)")
      .replace("(.69+.38*grain)", "(.85+.14*grain)");
  if (deep) {
    const lights = T.ShaderChunk.lights_fragment_begin.replace(
      "getDirectionalLightInfo( directionalLight, directLight );",
      `$&\n#if UNROLLED_LOOP_INDEX == 0\n directLight.color*=keyF;\n#endif`,
    );
    code = code
      .replace("#include <lights_fragment_begin>", lights)
      .replaceAll(
        "directionalLights[gnmOpticsLightIndex].color",
        "(directionalLights[gnmOpticsLightIndex].color*(gnmOpticsLightIndex==0?keyF:1.))",
      )
      .replace(
        "directionalLights[i].color*energy",
        "directionalLights[i].color*(i==0?keyF:1.)*energy",
      );
  }
  if (f.scatter)
    code = code.replace(
      "#include <opaque_fragment>",
      `
 #if NUM_DIR_LIGHTS > 0
 // Multiple events only: probability of >=2 interactions, <= 1-exp(-tau).
 float massF=1.-exp(-tauF), eventsF=max(0.,massF-tauF*exp(-tauF));
 vec3 Lf=directionalLights[0].direction,Vf=vViewPosition/max(length(vViewPosition),.0001);
 float tiltF=dot(Lf,strandDir),acrossF=sqrt(max(0.,1.-tiltF*tiltF));
 float angleF=clamp(.5-.5*dot(Lf,Vf),0.,1.);
 vec3 forwardF=pathF*pathF*(.10+.26*angleF)*exp(-.30*tauF);
 vec3 backF=pathF*(.085+.08*(1.-angleF))*(.5+.5*acrossF);
 vec3 multipleF=directionalLights[0].color*eventsF*strengthF.z*acrossF*(forwardF+backF);
 outgoingLight+=multipleF;
 #endif
 #include <opaque_fragment>`,
    );
  s.fragmentShader =
    `varying vec4 metricF; uniform vec3 sigmaF,strengthF;uniform vec2 rootF;\n${deep ? sampleDeep(deep.k) : ""}\n` +
    code;
}
export function supportsBlond(h: Pick<Groom, "color" | "root" | "tip">) {
  const color = new T.Color(h.color || "#59351f");
  return (
    !h.root &&
    !h.tip &&
    color.r >= 0.32 &&
    color.g <= color.r &&
    color.b <= color.g
  );
}
export function installF(
  renderer: T.WebGLRenderer,
  scene: T.Scene,
  hair: T.Mesh<T.BufferGeometry, T.MeshPhysicalMaterial>,
  curves: T.Mesh<T.InstancedBufferGeometry, T.MeshPhysicalMaterial> | undefined,
  f: OptionsF,
  h: Groom,
  g?: ReturnType<typeof optionsG>,
) {
  const key = scene.children.find((x) => x instanceof T.DirectionalLight) as
    T.DirectionalLight | undefined;
  const deep =
    f.deep && key && !g?.lite ? deepMap(renderer, hair, key, f) : undefined;
  const dye = !supportsBlond(h);
  const warmth = f.warmth / 100;
  const sigma = new T.Vector3(...absorption(warmth));
  if (!g && f.pigment && f.natural && !dye) {
    // Balance F's olive midtones at nearly constant transmitted luminance.
    // Keep the red/blue ratio and fade the adjustment out at copper.
    const balance = 1 - warmth * warmth;
    sigma.x -= 0.023 * balance;
    sigma.y += 0.011 * balance;
    sigma.z -= 0.023 * balance;
  }
  for (const mesh of [hair, curves])
    if (mesh) {
      const mat = mesh.material,
        prev = mat.onBeforeCompile,
        cache = mat.customProgramCacheKey();
      mat.customProgramCacheKey = () =>
        [cache, "F", deep?.k, f.pigment && f.natural && !dye, f.scatter].join(
          ":",
        );
      mat.onBeforeCompile = (s, r) => {
        prev.call(mat, s, r);
        shade(s, f, deep, mesh === curves, dye, sigma);
        if (g)
          shadeG(
            s,
            g,
            f,
            mesh === curves,
            f.pigment && f.natural && !dye,
            absorption,
          );
      };
    }
  console.info(
    "[GNM F]",
    JSON.stringify({
      requested: f,
      effective: {
        ...f,
        natural: f.pigment && f.natural && !dye,
        deep: !!deep,
        size: deep?.n ?? 0,
        layers: deep?.k ?? 0,
        density: deep ? "DOM" : "E alpha",
        fibres: curves?.geometry.instanceCount ?? 0,
      },
    }),
  );
  return deep;
}
