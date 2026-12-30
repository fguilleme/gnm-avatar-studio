import assert from "node:assert/strict";
import { hairDetail } from "./src/hairDetail.ts";
import { cards, groom } from "./src/hair.ts";
const d = hairDetail(new URLSearchParams("hair=d"));
const config = (q = "") => hairDetail(new URLSearchParams("hair=e" + q));
assert.deepEqual(config("&strands=0&optics=d&physics=d&oit=0"), d);
assert.equal(config("&strands=40000").strands, 30000);
assert.equal(config("&strands=10").fixed, true);
assert.equal(config().fixed, false);
const render = (saved, q = "") => hairDetail(new URLSearchParams(q), saved);
const saved = { renderer: "e", strands: 12456 };
assert.deepEqual(render(saved), config("&strands=12456"));
assert.deepEqual(render({ renderer: "e" }), config());
assert.deepEqual(render({ renderer: "e", strands: 0 }), config("&strands=0"));
assert.deepEqual(render({ renderer: "d", strands: 1000 }), d);
assert.deepEqual(render(saved, "hair=d"), d);
assert.deepEqual(render(saved, "strands=4500"), config("&strands=4500"));
assert.equal(render(saved, "hair=studio"), undefined);
assert.equal(render(saved, "hair=classic"), undefined);
assert.equal(render({}), undefined);
assert.deepEqual(saved, { renderer: "e", strands: 12456 });
const { strandData } = await import("./src/hairStrands.ts");
const grid = Array.from({ length: 33 }, () => Array(64).fill(96));
const mesh = cards(
  grid,
  { ...groom, style: "wavy", fringeMode: "full", fringe: 100 },
  true,
  [],
  d,
);
const a = strandData(mesh, 10000),
  b = strandData(mesh, 30000);
assert.equal(a.instances.length, 10000 * 12);
assert.deepEqual(a.instances, b.instances.slice(0, a.instances.length));
assert(a.instances.every(Number.isFinite));
assert(a.paths > 100 && a.ribbons > a.paths);
assert.deepEqual(a.data, b.data);
assert.equal(new Set(a.instances.filter((_, k) => k % 12 === 0)).size, a.paths);
for (let i = 0; i < a.instances.length; i += 12) {
  assert(a.instances[i + 3] >= 0 && a.instances[i + 3] <= 1);
  assert(a.instances[i + 4] > 0 && a.instances[i + 4] <= 1);
  assert(a.instances[i + 5] > 0);
}
console.log("E: deterministic nested strand population", a.paths, a.ribbons);
const { curveBudget } = await import("./src/hairStrands.ts");
assert.equal(typeof curveBudget, "function");
const lod = curveBudget(10000, 24, false);
for (let i = 0; i < 100; i++) lod.update(40, 1.3, true);
assert.equal(lod.count, 10000);
lod.update(40, 1.3, false);
assert(lod.count < 10000 && lod.count > 9000);
for (let i = 0; i < 100; i++) lod.update(40, 1.3, false);
assert.equal(lod.steps, 12);
assert(lod.count <= 5000);
for (let i = 0; i < 100; i++) lod.update(60, 0.85, false);
assert.equal(lod.steps, 12);
for (let i = 0; i < 100; i++) lod.update(60, 0.5, false);
assert.equal(lod.count, 10000);
assert.equal(lod.steps, 24);
const fixed = curveBudget(20000, 32, true);
for (let i = 0; i < 100; i++) fixed.update(15, 1.4, false);
assert.deepEqual([fixed.count, fixed.steps], [20000, 32]);
