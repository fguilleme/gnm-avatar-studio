import assert from "node:assert/strict";
import * as T from "three";
import { hairDetail } from "./src/hairDetail.ts";
import { installF } from "./src/hairF.ts";
import { cards, groom } from "./src/hair.ts";
import { strandData, curveBudget } from "./src/hairStrands.ts";
import { clusterG, bindG, settingsG } from "./src/hairG.ts";
// Test the uniform actually used by the material, including the preset mapping.
function pigment(palette, warmth, overrides = {}) {
  const look = { ...groom, color: "#dfb974", ...overrides };
  const locksG = settingsG(look);
  locksG[9] = warmth;
  const query = new URLSearchParams(
    `hair=g&phase=pigment&deep=0&blond=${palette}`,
  );
  const { f, g } = hairDetail(query, { ...look, locksG });
  const mesh = new T.Mesh(new T.BufferGeometry(), new T.MeshPhysicalMaterial());
  const shader = { ...T.ShaderLib.physical, uniforms: {} };
  installF(null, new T.Scene(), mesh, undefined, f, look, g);
  mesh.material.onBeforeCompile(shader);
  return shader.uniforms.sigmaF.value.toArray();
}
for (const palette of ["", "beige", "gold", "copper"]) {
  const ratios = [0, 68, 100].map((value) => {
    const [r, g, b] = pigment(palette, value);
    assert(0 < r && r < g && g < b);
    return Math.exp(1.53 * (g - r)); // red / green transmission
  });
  assert(
    ratios[0] < ratios[1] && ratios[1] < ratios[2],
    `${palette || "automatic"} warmth: ${ratios}`,
  );
}
for (const look of [{ tip: "#9b5718" }, { color: "#191719" }])
  assert.deepEqual(pigment("gold", 0, look), pigment("gold", 100, look));
assert.deepEqual(pigment("art", 0), pigment("art", 100));

const grid = Array.from({ length: 33 }, () => Array(64).fill(96));
for (const style of ["softBob", "wavy", "longWavy", "medium"]) {
  const look = { ...groom, style, fringeMode: "full", fringe: 100 };
  const d = hairDetail(new URLSearchParams("hair=g"), look, "a");
  assert.ok(d.g && d.fixed && d.strands === 10000);
  assert.equal(hairDetail(new URLSearchParams("hair=f"), look).g, undefined);
  const make = (count) => {
    const a = cards(grid, look, true, [], d);
    const p = a.attributes.position,
      rest = p.array.slice();
    clusterG(a, d.g);
    const pop = strandData(a, count);
    const groups = bindG(a, pop, d.g);
    for (let i = 0; i < p.count; i++)
      if (a.attributes.uv.getY(i) === 1)
        assert.deepEqual(
          p.array.slice(i * 3, i * 3 + 3),
          rest.slice(i * 3, i * 3 + 3),
        );
    assert(p.array.every(Number.isFinite) && groups.every(Number.isFinite));
    return groups;
  };
  const ref = make(10000);
  assert.deepEqual(ref, make(10000));
  assert.deepEqual(ref.slice(0, 4200 * 4), make(4200));
  assert.equal(ref.length, 40000);
  const b = curveBudget(10000, 24, d.fixed);
  for (let i = 0; i < 100; i++) b.update(20, 1.3, false);
  assert.equal(b.count, 10000);
  assert.equal(b.blend, 0);
  const def = settingsG(look);
  assert.deepEqual(settingsG({ ...look, locksG: [-1] }), def);
}
