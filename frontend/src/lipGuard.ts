import * as T from "three";

// Skin uses a single shared material for both stencil draw groups.
export function rigMaterial(mesh: T.SkinnedMesh) {
  const mat = mesh.material;
  return (Array.isArray(mat) ? mat[0] : mat) as T.MeshStandardMaterial;
}

// The exterior lip and the lining of the mouth share one Skin primitive.
// Mark only the exterior in the stencil, using the actual posed triangles:
// the lining behind the teeth must never close the aperture. No CPU pose
// sampling, extra morph buffers or changes to the exported rig.
export function guardLips(meshes: T.SkinnedMesh[]) {
  const face = meshes.find((m) => rigMaterial(m).name === "Skin");
  if (!face) return;
  const geometry = face.geometry,
    uv = geometry.getAttribute("uv"),
    index = geometry.index;
  if (
    !uv ||
    !index ||
    !geometry.hasAttribute("_gnm_id") ||
    geometry.groups.length
  )
    return;

  // GNM V4 UDIM 1001, in 1024 atlas coordinates. This patch includes both
  // lips and the corners, not the separate UV island of the mouth lining.
  const exterior = (i: number) => {
    const x = uv.getX(i) * 1024,
      y = uv.getY(i) * 1024;
    return x > 410 && x < 614 && y > 505 && y < 615;
  };
  const lips: number[] = [],
    rest: number[] = [];
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i),
      b = index.getX(i + 1),
      c = index.getX(i + 2);
    const group = exterior(a) && exterior(b) && exterior(c) ? lips : rest;
    group.push(a, b, c);
  }
  if (!lips.length || !rest.length) return;
  geometry.setIndex(lips.concat(rest));
  geometry.addGroup(0, lips.length, 0);
  geometry.addGroup(lips.length, rest.length, 0);

  // Both draws share the live makeup, lighting and wireframe material.
  const skin = rigMaterial(face);
  face.material = [skin];
  face.renderOrder = -1;
  skin.stencilRef = 1;
  skin.stencilZPass = T.ReplaceStencilOp;
  skin.onBeforeRender = (
    _renderer,
    _scene,
    _camera,
    _geometry,
    _mesh,
    group: unknown,
  ) => {
    skin.stencilWrite = group === geometry.groups[0];
  };
  for (const mesh of meshes) {
    const mat = rigMaterial(mesh);
    if (!["Enamel", "Dentition", "Gums"].includes(mat.name)) continue;
    mat.stencilWrite = true;
    mat.stencilFunc = T.EqualStencilFunc;
    mat.stencilRef = 0;
    mat.stencilWriteMask = 0;
  }
}
