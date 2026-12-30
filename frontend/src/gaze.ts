import * as T from "three";
const V = T.Vector3,
  rad = Math.PI / 180;
export const limits = [0.45, 0.33] as const; // native eye excursions, radians
export type Target = { point: T.Vector3 } | { parallel: T.Vector3 };
export function projection(camera: T.Camera): Target {
  camera.updateWorldMatrix(true, false);
  return camera instanceof T.OrthographicCamera
    ? { parallel: camera.getWorldDirection(new V()).negate() }
    : { point: camera.getWorldPosition(new V()) };
}
export function ray(target: Target, p: T.Vector3) {
  return "point" in target
    ? target.point.clone().sub(p).normalize()
    : target.parallel.clone().normalize();
}
export function errorDegrees(a: T.Vector3, b: T.Vector3) {
  return (
    Math.acos(
      T.MathUtils.clamp(
        a.clone().normalize().dot(b.clone().normalize()),
        -1,
        1,
      ),
    ) / rad
  );
}
export function aim(
  bone: T.Object3D,
  rest: T.Quaternion,
  axis: T.Vector3,
  target: Target,
  dx: number,
  dy: number,
) {
  const pivot = bone.getWorldPosition(new V());
  const d = ray(target, pivot)
    .transformDirection(bone.parent!.matrixWorld.clone().invert())
    .applyQuaternion(rest.clone().invert());
  // In the neutral frame measure the swing relative to this fitted iris, not +Z.
  const align = new T.Quaternion().setFromUnitVectors(new V(0, 0, 1), axis);
  d.applyQuaternion(align.clone().invert());
  const yaw = Math.atan2(d.x, d.z) + dx * rad,
    pitch = Math.asin(T.MathUtils.clamp(d.y, -1, 1)) + dy * rad;
  const scale = Math.max(1, Math.hypot(yaw / limits[0], pitch / limits[1]));
  const x = yaw / scale,
    y = pitch / scale;
  const goal = new V(
    Math.sin(x) * Math.cos(y),
    Math.sin(y),
    Math.cos(x) * Math.cos(y),
  ).applyQuaternion(align);
  bone.quaternion
    .copy(rest)
    .multiply(new T.Quaternion().setFromUnitVectors(axis, goal));
  bone.updateWorldMatrix(false, false);
  return {
    x: x / limits[0],
    y: y / limits[1],
    saturated: scale > 1 || d.lengthSq() < 1e-10,
    excess: [yaw - x, pitch - y],
  };
}
// Iris L/R are rigidly skinned in GNM. Re-read the fitted centre after a
// morphology rebind; the exporter embeds a single pupil at UV (.5,.5).
export function bindAxis(mesh: T.SkinnedMesh, bone: T.Object3D) {
  const { uv, position } = mesh.geometry.attributes;
  const i = mesh.skeleton.bones.findIndex((b) => b === bone);
  if (i < 0 || !uv) return;
  for (let k = 0; k < uv.count; k++)
    if (Math.hypot(uv.getX(k) - 0.5, uv.getY(k) - 0.5) < 1e-5) {
      const v = new V()
        .fromBufferAttribute(position, k)
        .applyMatrix4(mesh.bindMatrix)
        .applyMatrix4(mesh.skeleton.boneInverses[i]);
      if (v.z > 0.004 && v.z < 0.03) return v.normalize();
    }
}
// Invert the shader's translation at the pupil, then interpolate actual final
// morphed + skinned triangle vertices. The radial remap fixes radius zero.
export function pupilPoint(mesh: T.Mesh, shift: T.Vector2) {
  const {
    index,
    attributes: { uv },
  } = mesh.geometry;
  const a = new V(),
    b = new V(),
    c = new V(),
    w = new V(),
    p = new V(0.5 + shift.x, 0.5 + shift.y, 0);
  const at = (i: number) => (index ? index.getX(i) : i);
  const sample = (v: T.Vector3, k: number) =>
    v.set(uv.getX(at(k)), uv.getY(at(k)), 0);
  for (let k = 0; k < (index?.count ?? uv.count); k += 3) {
    if (
      !T.Triangle.getBarycoord(
        p,
        sample(a, k),
        sample(b, k + 1),
        sample(c, k + 2),
        w,
      ) ||
      Math.min(w.x, w.y, w.z) < -1e-6
    )
      continue;
    mesh.getVertexPosition(at(k), a);
    mesh.getVertexPosition(at(k + 1), b);
    mesh.getVertexPosition(at(k + 2), c);
    return a
      .multiplyScalar(w.x)
      .addScaledVector(b, w.y)
      .addScaledVector(c, w.z)
      .applyMatrix4(mesh.matrixWorld);
  }
  throw Error("Pupil outside GNM iris");
}
