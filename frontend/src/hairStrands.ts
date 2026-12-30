import * as T from "three";
import type { Detail } from "./hairDetail.ts";
import type { HairMotion } from "./hairMotion.ts";
import { project } from "./hairSurface.ts";
import { lobesE } from "./hairLobes.ts";
import { arcTable, strandF } from "./hairF.ts";
import { bindG } from "./hairG.ts";

// One row per authored surface lock. Nothing is interpolated across the part.
// Entries: metric centre/flex, transverse half-edge/delay, linear pigment/group.
const stride = 3;
function random(i: number) {
  i = Math.imul(i ^ (i >>> 16), 0x7feb352d);
  i = Math.imul(i ^ (i >>> 15), 0x846ca68b);
  return ((i ^ (i >>> 16)) >>> 0) / 4294967296;
}
export function strandData(g: T.BufferGeometry, count: number) {
  const { position: p, uv, flex, color, lockInfo, guide } = g.attributes;
  const roots: number[] = [],
    steps: number[] = [];
  let ribbons = 0,
    width = 0;
  for (let k = 0; k < p.count;) {
    const base = k;
    k += 2;
    while (k < p.count && uv.getY(k) !== 1) k += 2;
    ribbons++;
    const n = (k - base) / 2 - 1;
    if (n <= 6 || uv.getX(base) < 0.25 || lockInfo.getX(base) < 0) continue;
    roots.push(base);
    steps.push(n);
    width = Math.max(width, n + 1);
  }
  const paths = roots.length,
    data = new Float32Array(paths * width * stride * 4);
  const mates = new Int32Array(paths).fill(-1);
  const pos = (k: number) => new T.Vector3().fromBufferAttribute(p, k);
  const points = roots.map((k, r) => [
    pos(k),
    pos(k + 2 * Math.floor(steps[r] / 2)),
    pos(k + 2 * steps[r]),
  ]);
  for (let r = 0; r < paths; r++) {
    const k = roots[r],
      driver = guide?.getX(k) ?? -1;
    // Reject unrelated lengths, part crossings and diverging locks. The
    // secondary row only transfers displacement, never replaces the rest arc.
    let best = 0.0016;
    if (driver >= 0)
      for (let s = 0; s < paths; s++) {
        const other = guide.getX(roots[s]);
        if (
          other < 0 ||
          other === driver ||
          points[r][0].x * points[s][0].x < 0 ||
          points[r][2].x * points[s][2].x < 0
        )
          continue;
        const d =
          points[r][0].distanceToSquared(points[s][0]) +
          points[r][1].distanceToSquared(points[s][1]) +
          points[r][2].distanceToSquared(points[s][2]);
        if (d < best) {
          best = d;
          mates[r] = other;
        }
      }
    for (let j = 0; j <= steps[r]; j++) {
      const i = k + j * 2,
        o = (r * width + j) * 12;
      for (let c = 0; c < 3; c++) {
        const a = p.getComponent(i, c),
          b = p.getComponent(i + 1, c);
        data[o + c] = (a + b) * 0.5;
        data[o + 4 + c] = (b - a) * 0.5;
        data[o + 8 + c] =
          (color.getComponent(i, c) + color.getComponent(i + 1, c)) * 0.5;
      }
      data[o + 3] = flex.getX(i);
      data[o + 7] = flex.getY(i);
      data[o + 11] = lockInfo.getY(i);
    }
  }
  // Each cycle visits a permutation of all locks. The instance index is its
  // stable ID; varying the draw count never redistributes previous fibres.
  const order = roots
    .map((_, i) => i)
    .sort((a, b) => random(a + 345) - random(b + 345));
  const instances = new Float32Array(paths ? count * 12 : 0);
  for (let i = 0; i < instances.length / 12; i++) {
    const r = order[i % paths],
      o = 12 * i,
      seed = 345 + i * 13,
      bundle = 345 + r * 17 + Math.floor(i / paths / 5) * 14143;
    const v = random(seed + 2),
      fly = v < 0.026;
    instances[o] = r;
    instances[o + 1] = guide?.getX(roots[r]) ?? -1;
    instances[o + 2] = mates[r];
    instances[o + 3] = mates[r] < 0 ? 0 : random(bundle) * 0.22;
    instances[o + 4] = g.attributes.cutEdge?.getX(roots[r])
      ? 1
      : 1 - 0.116 * random(seed + 4) ** 2;
    instances[o + 5] = 0.000046 + 0.000061 * random(seed + 6);
    instances[o + 6] = steps[r];
    instances[o + 7] =
      (random(bundle + 2) - 0.5) * 1.46 + (random(seed + 3) - 0.5) * 0.32;
    instances[o + 8] = random(bundle + 3) * 6.283;
    instances[o + 9] = random(seed + 7);
    instances[o + 10] = (fly ? 0.0045 : 0.0006) * (0.35 + random(seed + 8));
    instances[o + 11] = 0.49 * random(bundle + 6) + 0.51 * random(seed + 9);
  }
  return { paths, ribbons, instances, data, roots, width: width * stride };
}

// Collapse odd samples onto their preceding even sample before switching
// index ranges. Neither strand IDs nor their guide bindings ever change.
export function curveBudget(max: number, segments: number, fixed: boolean) {
  let low = false;
  return {
    count: max,
    steps: segments,
    blend: 0,
    update(fps: number, distance: number, speaking: boolean) {
      if (fixed || speaking) return;
      if (fps < 44 || distance > 1.02) low = true;
      else if (fps > 55 && distance < 0.78) low = false;
      const step = Math.ceil(max / 50),
        target = low ? Math.ceil(max * 0.42) : max;
      this.count += T.MathUtils.clamp(target - this.count, -step, step);
      if (segments % 2 === 0)
        this.blend = T.MathUtils.clamp(this.blend + (low ? 0.04 : -0.04), 0, 1);
      this.steps = this.blend === 1 ? segments / 2 : segments;
    },
  };
}
const vertex = `
#define STANDARD
attribute vec4 bindingE,shapeE,noiseE;
uniform highp sampler2D rootsE, driversE;
#ifdef FOLLOW_E
uniform highp sampler2D followerOffsets;
attribute float rootIndexE;
vec3 followE(int i){
  int width=textureSize(followerOffsets,0).x;
  return texelFetch(followerOffsets,ivec2(i%width,i/width),0).xyz;
}
#endif
uniform vec3 fastE, slowE;
uniform float pixelsE, countE, stepsE, collapseE;
varying vec3 vFiber;
varying vec2 vOpticsLockInfo;
varying vec3 profileE;
#ifdef GNM_CUT_EDGE
 varying vec3 vCutTip;
#endif
varying vec3 vViewPosition;
#include <common>
#include <uv_pars_vertex>
#include <color_pars_vertex>
#include <normal_pars_vertex>
vec3 displacementE(float row,float t){
 float u=t*float(textureSize(driversE,0).x-1);int i=min(int(u),textureSize(driversE,0).x-2);
 return mix(texelFetch(driversE,ivec2(i,int(row)),0).xyz,texelFetch(driversE,ivec2(i+1,int(row)),0).xyz,u-float(i));
}
vec3 pointE(float t,out vec4 pigment,out vec3 outward){
 float u=t*shapeE.x, f=u*shapeE.z; int j=min(int(f),int(shapeE.z)-1);
 ivec2 a=ivec2(3*j,int(bindingE.x)), b=a+ivec2(3,0);float w=f-float(j);
 vec4 m=mix(texelFetch(rootsE,a,0),texelFetch(rootsE,b,0),w);
 vec4 edge=mix(texelFetch(rootsE,a+ivec2(1,0),0),texelFetch(rootsE,b+ivec2(1,0),0),w);
 pigment=mix(texelFetch(rootsE,a+ivec2(2,0),0),texelFetch(rootsE,b+ivec2(2,0),0),w);
 vec3 n=vec3(m.x,max(0.,m.y),m.z); outward=n/max(length(n),.0001);
 float lift=smoothstep(.0,.28,u), phase=noiseE.x+u*6.28, residual=noiseE.y-.5;
 vec3 side=edge.xyz/max(.0001,length(edge.xyz));
 vec3 p=m.xyz+edge.xyz*shapeE.w + lift*(side*(.0017*sin(phase)+residual*.0013*sin(13.*u+noiseE.x)+u*u*shapeE.w*.0025)+outward*(noiseE.z*(.8+.35*sin(phase))+.0005*residual));
 if(bindingE.y>=0.){
   vec3 drift=displacementE(bindingE.y,u);
   if(bindingE.w>0.) drift=mix(drift,displacementE(bindingE.z,u),bindingE.w);
   p+=smoothstep(0.,.045,m.w)*drift;
 }else p+=cross(m.w*mix(fastE,slowE,edge.w),p*min(1.,.179/max(length(p),.001)));
 #ifdef FOLLOW_E
 int idx=int(rootIndexE)+2*j;
 p+=mix(followE(idx),followE(idx+2),w);
 #endif
 #ifdef CONTACT_E
 return contact(p,smoothstep(.03,.27,u));
 #else
 return p;
 #endif
}
void main() {
 float t=(position.x-collapseE*mod(position.x,2.))/stepsE, dt=1./stepsE;
 vec4 c,tmp;vec3 n,junk;
 vec3 centreE=pointE(t,c,n);
 #ifdef GNM_CUT_EDGE
 // One additional texel per row on clipped grooms only. Neither screen
 // coordinates nor an incidental full-length fibre identify a cut.
 vec2 terminal=texelFetch(rootsE,ivec2(textureSize(rootsE,0).x-1,int(bindingE.x)),0).xy;
 vCutTip=vec3(terminal.x>0.?mix(terminal.x,noiseE.w,.35):0.,terminal.y*(1.-t),position.y);
 #endif
 vec3 delta=(pointE(t<1.?t+dt:t-dt,tmp,junk)-centreE)*(t<1.?1.:-1.);
 vec3 tangent=normalMatrix*delta; vFiber=tangent/max(1.e-7,length(tangent));
 vec4 mvPosition=modelViewMatrix*vec4(centreE,1.); vViewPosition=-mvPosition.xyz;
 vec3 eye=normalize(vViewPosition);vec3 radial=normalMatrix*n;
 vec3 axis=cross(vFiber,eye);float len=length(axis);
 // Collapse optical width at end-on tangencies; a degenerate tangent never
 // produces an unbounded miter or a visible 180 degree billboard reversal.
 vec3 side=axis/max(len,1.e-4);
 float facing=smoothstep(-.19,.25,dot(eye,radial));
 float blunt=step(1.,shapeE.x);float width=shapeE.y*(1.-(.88-.7*blunt)*smoothstep(.68,1.,t));
 float pixel=max(.000001,-mvPosition.z/(pixelsE*projectionMatrix[1][1]));
 float raster=max(width,.68*pixel);
 mvPosition.xyz+=side*position.y*raster;
 gl_Position=projectionMatrix*mvPosition;
 vNormal=normalize(radial+.05*eye);
 vMapUv=vec2(.31+.39*noiseE.w,1.-t);
 vOpticsLockInfo=vec2(noiseE.w,c.w);
 vColor=vec4(c.rgb,1.);
 float cover=(bindingE.y<0.?.25:.84)*min(1.,pow(10000./countE,.64));
 profileE=vec3(position.y,noiseE.w, cover*facing*smoothstep(0.,.16,len)*smoothstep(.0,.16,t)*(1.-(1.-.8*blunt)*smoothstep(.76,1.,t))*width/raster*clamp((countE-float(gl_InstanceID))/min(800.,countE),0.,1.));
}`;

// Do not change population.width: it determines LOD and F arc bindings.
export function tipAtlas(
  g: T.BufferGeometry,
  p: ReturnType<typeof strandData>,
) {
  const edge = g.attributes.cutEdge;
  if (!edge) return { data: p.data, width: p.width };
  const width = p.width + 1,
    n = p.width * 4;
  const data = new Float32Array(p.paths * width * 4);
  p.roots.forEach((root, r) => {
    const offset = r * width * 4;
    data.set(p.data.subarray(r * n, r * n + n), offset);
    data[offset + n] = edge.getX(root);
    // Convert the last interval's UV fraction into millimetres.
    let k = root;
    if (edge.getX(root)) {
      while (edge.getY(k + 2) > 0) k += 2;
      data[offset + n + 1] = edge.getY(k) * (1 + (k - root) / 2);
    }
  });
  return { data, width };
}
export function strandsE(
  parent: T.Mesh<T.BufferGeometry, T.MeshPhysicalMaterial>,
  d: Detail,
  drivers: T.DataTexture | undefined,
  motion: HairMotion | undefined,
  mobile: boolean,
) {
  if (!d.strands || d.layer === "ribbons") return;
  const population = strandData(parent.geometry, d.strands);
  const { paths, ribbons, data, width, instances } = population;
  if (!paths) {
    console.warn("[GNM E] D fallback: no surface paths");
    return;
  }
  const upload = tipAtlas(parent.geometry, population);
  const atlas = new T.DataTexture(
    upload.data,
    upload.width,
    paths,
    T.RGBAFormat,
    T.FloatType,
  );
  atlas.needsUpdate = true;
  const g = new T.InstancedBufferGeometry(),
    mat = parent.material.clone();
  if (d.g)
    g.setAttribute(
      "clusterG",
      new T.InstancedBufferAttribute(
        bindG(parent.geometry, population, d.g),
        4,
      ),
    );
  const buffer = new T.InstancedInterleavedBuffer(instances, 12);
  if (parent.userData.hairFollowerOffsets) {
    const indices = new Float32Array(d.strands);
    for (let i = 0; i < indices.length; i++)
      indices[i] = population.roots[instances[12 * i]];
    g.setAttribute("rootIndexE", new T.InstancedBufferAttribute(indices, 1));
  }
  ["bindingE", "shapeE", "noiseE"].forEach((key, i) =>
    g.setAttribute(key, new T.InterleavedBufferAttribute(buffer, 4, i * 4)),
  );
  const segments = d.segments
    ? Math.max(8, d.segments)
    : Math.min(mobile ? 24 : 32, Math.max(16, 2 * Math.ceil(width / 12)));
  const v: number[] = [],
    indices: number[] = [];
  for (let i = 0; i <= segments; i++) {
    v.push(i, -1, 0, i, 1, 0);
    const k = 2 * i;
    if (i) indices.push(k - 2, k - 1, k, k, k - 1, k + 1);
  }
  for (let k = 4; k <= segments * 2; k += 4)
    indices.push(k - 4, k - 3, k, k, k - 3, k + 1);
  g.setDrawRange(0, 6 * segments);
  g.setIndex(indices);
  g.setAttribute("position", new T.Float32BufferAttribute(v, 3));
  // PhysicalMaterial chooses FLAT_SHADED if no normal stream is present.
  // The actual smooth normal is reconstructed by the vertex shader.
  g.setAttribute("normal", g.getAttribute("position"));
  mat.defines = { ...parent.material.defines };
  g.setAttribute(
    "color",
    new T.Float32BufferAttribute(new Float32Array((segments + 1) * 8), 4),
  );
  g.instanceCount = d.strands;
  const arc = d.f
    ? arcTable(
        g,
        population.roots,
        data,
        width,
        segments,
        parent.geometry.attributes.lockF.array as Float32Array,
        d.g ? { ...d.f, cohesion: d.g.pull, separation: d.g.tips } : d.f,
      )
    : undefined;
  const pixels = { value: 1 },
    count = { value: d.strands },
    steps = { value: segments };
  const budget = curveBudget(d.strands, segments, !!d.fixed),
    collapse = { value: 0 };
  function adapt(fps: number, distance: number, speaking: boolean) {
    budget.update(fps, distance, speaking);
    if (budget.steps !== g.drawRange.count / 6)
      console.info(
        "[GNM E] LOD",
        budget.count,
        budget.steps,
        budget.count * budget.steps,
      );
    count.value = g.instanceCount = budget.count;
    collapse.value = budget.blend;
    g.setDrawRange(
      budget.steps === segments ? 0 : 6 * segments,
      6 * budget.steps,
    );
  }
  const mesh = new T.Mesh(g, mat);
  mesh.name = "Surface fibres";
  mesh.frustumCulled = false;
  mesh.renderOrder = 10;
  const size = new T.Vector2();
  mesh.onBeforeRender = (renderer) => {
    pixels.value = renderer.getDrawingBufferSize(size).y * 0.5;
  };
  mat.alphaTest = 0.001;
  mat.anisotropy = 0;
  mat.customProgramCacheKey = () =>
    "curves:" + parent.material.customProgramCacheKey();
  const compileD = parent.material.onBeforeCompile;
  parent.material.onBeforeCompile = (s, r) => {
    compileD.call(parent.material, s, r);
    s.uniforms.countE = count;
    s.fragmentShader =
      "uniform float countE;\n" +
      s.fragmentShader.replace(
        "#include <alphatest_fragment>",
        `
      float surfaceE=step(.25,vMapUv.x)*smoothstep(0.,9000.,countE);
      diffuseColor.a*=1.-surfaceE*(vOpticsLockInfo.x<0.?.88:.26);
      #include <alphatest_fragment>`,
      );
  };
  mat.onBeforeCompile = (s, r) => {
    compileD.call(parent.material, s, r);
    Object.assign(s.uniforms, {
      rootsE: { value: atlas },
      driversE: { value: drivers ?? atlas },
      pixelsE: pixels,
      countE: count,
      stepsE: steps,
      fastE: { value: motion?.quick ?? new T.Vector3() },
      slowE: { value: motion?.slow ?? new T.Vector3() },
    });
    s.uniforms.collapseE = collapse;
    s.vertexShader =
      (s.uniforms.followerOffsets ? "#define FOLLOW_E\n" : "") +
      (s.uniforms.skinDepth ? "#define CONTACT_E\n" + project + "\n" : "") +
      vertex;
    if (arc && d.f)
      strandF(
        s,
        arc,
        segments,
        d.g ? { ...d.f, cohesion: d.g.pull, separation: d.g.tips } : d.f,
      );
    s.fragmentShader =
      "varying vec3 profileE;\n" +
      s.fragmentShader
        .replace(
          "#include <map_fragment>",
          `
      float eGrain=.40+.57*profileE.y;
      float eAlpha=profileE.z*(1.-smoothstep(.35,1.,abs(profileE.x)));
      vec4 sampledDiffuseColor=vec4(vec3(eGrain),eAlpha);
      diffuseColor*=sampledDiffuseColor;`,
        )
        .replace(
          "#include <alphatest_fragment>",
          "if(diffuseColor.a<.001) discard;",
        )
        .replace(/float span=fwidth\(vMapUv.x\);[\s\S]*?fineLock\);/, "")
        .replace("varying float fineLock;", "");
    if (d.opticsE && d.lighting) {
      const start = s.fragmentShader.indexOf("// GNM_OPTICS_D_LIGHTING");
      if (start < 0) throw Error("Missing D optics anchor");
      s.fragmentShader =
        s.fragmentShader.slice(0, start) +
        lobesE +
        s.fragmentShader.slice(
          s.fragmentShader.indexOf("#include <opaque_fragment>", start),
        );
    }
    if (d.layer === "groups" || d.layer === "tangents")
      s.fragmentShader = s.fragmentShader.replace(
        "#include <opaque_fragment>",
        `outgoingLight=${d.layer === "groups" ? "fract(vOpticsLockInfo.y*vec3(3.,7.,13.))" : ".5+.5*normalize(vFiber)"};\n#include <opaque_fragment>`,
      );
  };
  parent.add(mesh);
  if (["strands", "groups", "tangents"].includes(d.layer ?? ""))
    parent.material.visible = false;
  parent.geometry.addEventListener("dispose", () => {
    mesh.removeFromParent();
    atlas.dispose();
    mat.dispose();
    g.dispose();
  });
  console.info(
    "[GNM E]",
    JSON.stringify({
      strands: g.instanceCount,
      segments,
      drawn: segments * g.instanceCount,
      ribbons,
      paths,
      physics: d.physicsE ? "E" : "D",
      optics: d.opticsE ? "E" : "D",
      fixed: d.fixed,
    }),
  );
  return { mesh, count, steps, segments, adapt };
}
