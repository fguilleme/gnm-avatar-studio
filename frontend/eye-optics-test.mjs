import assert from "node:assert/strict";
import { eyeOptics, adapt, opticsShift } from "./src/eyeOptics.ts";
import * as T from "three";
for (const hz of [30, 60]) {
  let d = 1;
  for (let k = 0; k < 4 * hz; k++) d = adapt(d, 0, 1, 1 / hz);
  assert.ok(d > 1.17 && d <= 1.35);
  const at = d;
  for (let k = 0; k < 4 * hz; k++) d = adapt(d, 9, 1, 1 / hz);
  assert.ok(d < 0.89 && d >= 0.65);
  assert.ok(adapt(at, 9, 1, 0) === at);
}
const eye = new T.Bone();
eye.updateMatrixWorld();
const delta = new T.Vector2();
opticsShift(eye, new T.Vector3(0, 0, 1), new T.Vector3(0, 0, 1), delta);
assert.equal(delta.length(), 0);
opticsShift(eye, new T.Vector3(0, 0, 1), new T.Vector3(0.6, 0.8, 0), delta);
assert.ok(delta.length() > 0 && delta.length() <= 0.009);
// Exercise actual material selection and shader injection, including fallbacks.
const rig = new T.Group();
rig.add(eye);
rig.updateMatrixWorld();
const meshes = ["Iris", "Sclera", "Cornea"].map(name => {
  const material = new T.MeshStandardMaterial({map: new T.Texture()});
  material.name = name + " L";
  return new T.SkinnedMesh(new T.BufferGeometry(), material);
});
const base = meshes.map(m => m.material);
const optics = eyeOptics([{s:"l", bone:eye, axis:new T.Vector3(0,0,1), shift:delta}],
  meshes, new T.Camera(), new T.DirectionalLight(), new T.HemisphereLight());
function render(material, iris, cornea, sclera) {
  optics.update({material, iris, pupil:1, effects:[false,true,cornea,sclera,false]}, {}, [0,0,1], 16);
  return meshes.map(m => {
    const shader = {fragmentShader:T.ShaderLib.standard.fragmentShader, uniforms:{}};
    m.material.onBeforeCompile(shader);
    return shader;
  });
}
for (const mode of ["full", "lite"]) {
  for (const shade of ["original", "espresso", "chestnut", "amber", "fern", "slate", "fjord"]) {
    const parts = render(mode, shade, true, true);
    assert.deepEqual(parts.map(p => p.fragmentShader.includes("vascular")), [false,true,false]);
    assert.deepEqual(parts.map(p => p.fragmentShader.includes("softbox")), [false,false,true]);
    assert.deepEqual(parts.map(p => p.fragmentShader.includes("irisPigment")), [shade !== "original",false,false]);
    assert.equal(parts[1].uniforms.eyeDrive.value.z, 1);
    const off = render(mode, shade, false, false);
    assert.equal(off[1].uniforms.eyeDrive.value.z, 0);
    assert.equal(meshes[2].material, base[2]);
  }
}
render("legacy", "fern", true, true);
meshes.forEach((m,i) => assert.equal(m.material, base[i]));
optics.dispose();
