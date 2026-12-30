import * as T from "three";
import { rings } from "./mouthRings.ts";
const smooth = T.MathUtils.smoothstep;
// Mean height divided by width, not an audio or jaw proxy. Head coordinates in metres.
export function aperture(edges: T.Vector4[]) {
  let area = 0;
  for (let i = 1; i < edges.length; i++) {
    const a = edges[i - 1],
      b = edges[i];
    area +=
      Math.max(0, b.x - a.x) *
      (Math.max(0, a.z - a.y) + Math.max(0, b.z - b.y)) *
      0.5;
  }
  return smooth(area / Math.max(1e-6, (edges[8].x - edges[0].x) ** 2), 0, 0.23);
}
// CPU counterpart of the desktop portal, for fixed-point diagnostics only.
export function visibility(e: T.Vector4[], p: T.Vector3, l: T.Vector3) {
  const depth = Math.max(0, e[4].w - p.z),
    t = depth / Math.max(0.075, l.z),
    x = p.x + l.x * t,
    y = p.y + l.y * t;
  let i = 1;
  while (i < 8 && x > e[i].x) i++;
  const a = e[i - 1],
    b = e[i],
    k = T.MathUtils.clamp((x - a.x) / Math.max(0.00001, b.x - a.x), 0, 1);
  const lo = T.MathUtils.lerp(a.y, b.y, k),
    hi = T.MathUtils.lerp(a.z, b.z, k),
    s = 0.00075 + 0.14 * depth;
  return (
    smooth(l.z, 0.075, 0.3) *
    smooth(hi - lo, 0.00035, 0.002) *
    smooth(Math.min(x - e[0].x, e[8].x - x, y - lo, hi - y), -s, s)
  );
}
export function portal(
  skin: T.SkinnedMesh | undefined,
  head: T.Object3D,
  camera: T.Camera,
  enamel?: T.SkinnedMesh,
) {
  const e = Array.from({ length: 9 }, () => new T.Vector4()),
    fromView = new T.Matrix4(),
    inv = new T.Matrix4(),
    a = new T.Vector3(),
    b = new T.Vector3();
  const ids = new Map<number, number>(),
    attr = skin?.geometry.getAttribute("_gnm_id");
  if (attr) for (let i = 0; i < attr.count; i++) ids.set(attr.getX(i), i);
  const pairs = [1, 5, 8, 11, 14, 17, 20, 23, 27].map((j) =>
    rings.map((lip) => ids.get(lip[0][j]) ?? -1),
  );
  const valid = !!skin && pairs.every((pair) => pair.every((v) => v >= 0));
  const opening = { value: 0 };
  // Narrow anterior screen for rays reaching the tongue. Find the lower
  // cutting edge once, then sample the actual morph, lift and skin each frame.
  const arc = new T.Vector4(),
    teeth = enamel?.geometry.getAttribute("_gnm_id"),
    pos = enamel?.geometry.getAttribute("position");
  let top = -1,
    bottom = -1;
  if (teeth && pos)
    for (let i = 0; i < teeth.count; i++) {
      const id = teeth.getX(i);
      if (id === 16297) top = i;
      if (
        id >= 13236 &&
        id <= 14675 &&
        Math.abs(pos.getX(i)) < 0.007 &&
        (bottom < 0 || pos.getY(i) > pos.getY(bottom))
      )
        bottom = i;
    }
  function edge(mesh: T.SkinnedMesh, i: number, v: T.Vector3) {
    T.Mesh.prototype.getVertexPosition.call(mesh, i, v);
    v.y += mesh.geometry.getAttribute("incisorLift")?.getX(i) ?? 0;
    mesh
      .applyBoneTransform(i, v)
      .applyMatrix4(mesh.matrixWorld)
      .applyMatrix4(inv);
  }
  function sample(mobile: boolean) {
    if (!valid || !skin) return false;
    head.updateWorldMatrix(true, false);
    camera.updateWorldMatrix(true, false);
    skin.parent?.updateWorldMatrix(true, false);
    skin.updateMatrixWorld(true);
    inv.copy(head.matrixWorld).invert();
    fromView.multiplyMatrices(inv, camera.matrixWorld);
    for (let i = 0; i < 9; i++) {
      skin
        .getVertexPosition(pairs[i][0], a)
        .applyMatrix4(skin.matrixWorld)
        .applyMatrix4(inv);
      skin
        .getVertexPosition(pairs[i][1], b)
        .applyMatrix4(skin.matrixWorld)
        .applyMatrix4(inv);
      const x = (a.x + b.x) * 0.5,
        mid = (a.y + b.y) * 0.5,
        half = Math.max(0, (a.y - b.y) * 0.5 - 0.00013);
      // The two corners close the polygon even on a broad smile.
      const h = i === 0 || i === 8 ? 0 : half;
      e[i].set(
        i ? Math.max(e[i - 1].x + 0.00001, x) : x,
        mid - h,
        mid + h,
        (a.z + b.z) * 0.5,
      );
      if (!Number.isFinite(x + mid + half + e[i].w)) return false;
    }
    if (!mobile && enamel && top >= 0 && bottom >= 0) {
      enamel.updateMatrixWorld(true);
      edge(enamel, top, a);
      edge(enamel, bottom, b);
      arc.set(e[4].x, b.y, a.y, (a.z + b.z) * 0.5);
      if (!Number.isFinite(arc.y + arc.z + arc.w)) return false;
    }
    opening.value = aperture(e);
    return e[8].x - e[0].x > 0.004;
  }
  return {
    sample,
    edges: e,
    uniforms: {
      mLip: { value: e },
      mArc: { value: arc },
      mFromView: { value: fromView },
      mOpening: opening,
    },
  };
}

export const cavity = `
uniform vec4 mLip[9]; // x, lower, upper, depth
uniform mat4 mFromView;
uniform bool mLite;
uniform vec4 mArc;
float mTeeth(vec3 p,vec3 l){
 if(mLite||mArc.w<=p.z)return 1.;
 vec2 ray=p.xy+l.xy*((mArc.w-p.z)/max(.075,l.z));
 float span=1.-smoothstep(.010,.019,abs(ray.x-mArc.x));
 float freePath=smoothstep(-.002,.002,min(ray.y-mArc.y,mArc.z-ray.y));
 return 1.-span*(1.-freePath)*.72;
}
uniform float mOpening;
uniform vec4 mEffects; // occlusion, transmission, local diffusion, film

vec4 mSlice(float x){
 // Binary search in the ordered, nonuniform lip samples.
 int i=x<mLip[4].x?0:4;
 if(x>mLip[i+2].x)i+=2;
 if(x>mLip[i+1].x)i+=1;
 vec4 a=mLip[i],b=mLip[i+1];
 return mix(a,b,clamp((x-a.x)/max(.00001,b.x-a.x),0.,1.));
}
float mDirect(vec3 p,vec3 l){
 float depth=max(0.,mLip[4].w-p.z);
 vec2 ray=p.xy+l.xy*(depth/max(.075,l.z));
 vec4 rim=mLite?mLip[4]:mSlice(ray.x);
 float dx=min(ray.x-mLip[0].x,mLip[8].x-ray.x);
 float edge=min(dx,min(ray.y-rim.y,rim.z-ray.y));
 float s=.00075+.14*depth;
 return smoothstep(.075,.3,l.z)*smoothstep(.00035,.002,rim.z-rim.y)*smoothstep(-s,s,edge);
}
float mFill(vec3 p){
 float depth=max(0.,mLip[4].w-p.z);
 // Existing COLOR_0 retains baked falloff. Only a modest residual depth term.
 float gap=mLite?mLip[4].z-mLip[4].y: mSlice(p.x).z-mSlice(p.x).y;
 return .098+.88*mix(sqrt(mOpening),smoothstep(0.,.012,gap),.34)/(1.+11.*depth);
}
`;
