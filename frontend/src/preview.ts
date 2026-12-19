import * as T from "three";
export type Preview = {
  id: string;
  points: string;
  normals: string;
  joints: number[][];
  caps: number[];
  scalp: number[][];
};
function decode(text: string) {
  return new Float32Array(
    Uint8Array.from(atob(text), (c) => c.charCodeAt(0)).buffer,
  );
}
export function rebind(
  meshes: T.SkinnedMesh[],
  head: T.Object3D,
  data: Preview,
) {
  const points = decode(data.points),
    normals = decode(data.normals);
  head.userData.scalp = data.scalp;
  head.userData.smileLimits = data.caps;
  const joints = data.joints.map((a) => new T.Vector3().fromArray(a));
  for (const m of meshes) {
    const geom = m.geometry,
      ids = geom.getAttribute("_gnm_id");
    if (!ids) throw Error("Missing topology mapping");
    for (const [name, v] of [
      ["position", points],
      ["normal", normals],
    ] as const) {
      const attr = geom.getAttribute(name);
      for (let i = 0; i < ids.count; i++) {
        const j = 3 * ids.getX(i);
        attr.setXYZ(i, v[j], v[j + 1], v[j + 2]);
      }
      attr.needsUpdate = true;
    }
    m.skeleton.bones.forEach((b, i) => {
      b.position.copy(joints[i]);
      if (i) b.position.sub(joints[i === 1 ? 0 : 1]);
      m.skeleton.boneInverses[i].makeTranslation(joints[i].clone().negate());
    });
  }
}
