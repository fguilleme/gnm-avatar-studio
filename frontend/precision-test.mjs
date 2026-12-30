import assert from "node:assert/strict";
import {
  Vector2,
  OrthographicCamera,
  Float32BufferAttribute,
  BufferGeometry,
  Mesh,
} from "three";
import { pickSurface } from "./src/pickSurface.ts";
import { groom } from "./src/hair.ts";
// 1 CSS px = 1 mm. Narrow exposed cards and two superimposed translucent layers.
const cam = new OrthographicCamera(-0.1, 0.1, 0.1, -0.1, 0.01, 2);
cam.position.z = 0.6;
cam.updateMatrixWorld();
const g = new BufferGeometry(),
  pos = [],
  indices = [],
  uv = [],
  locks = [];
for (const [x, z] of [
  [-60, 40],
  [-24, 45],
  [0, 42],
  [0, 22],
  [0, -40],
  [37, 32],
  [44, 30],
  [64, 39],
  [83, 35],
]) {
  const base = pos.length / 3;
  for (let j = 0; j <= 10; j++) {
    for (const t of [-1, 1]) {
      pos.push((x + t * 0.85) / 1000, (60 - j * 12) / 1000, z / 1000);
      uv.push(0.5, 1 - j / 10);
    }
    const a = base + 2 * j;
    if (j) indices.push(a - 2, a - 1, a, a, a - 1, a + 1);
  }
  locks.push({ base, end: base + 22, id: locks.length, steps: 10, free: true });
}
g.setIndex(indices);
for (const [k, a, n] of [
  ["position", pos, 3],
  ["uv", uv, 2],
  ["color", Array((pos.length / 3) * 4).fill(1), 4],
])
  g.setAttribute(k, new Float32BufferAttribute(a, n));
g.userData = { locks, layout: 123, mobile: false };
const mesh = new Mesh(g),
  pick = pickSurface({ mesh, camera: cam, hair: groom }, 200, 200),
  p = (x, y = 112) => new Vector2(x, y);
const edit = (tool, path) => pick.stroke(tool, 38)(path)?.sculpt ?? [];
const fast = edit("Scissors", [p(25), p(168)]),
  slow = edit(
    "Scissors",
    Array.from({ length: 144 }, (_, i) => p(25 + i)),
  );
const ids = (a) => a.filter((_, i) => i >= 3 && i % 6 === 3);
console.log(
  "fast",
  ids(fast),
  "slow",
  ids(slow),
  "gap comb",
  ids(edit("Comb", [p(90), p(96)])),
);
assert.deepEqual(ids(fast), [0, 1, 2, 3, 5, 6, 7]);
assert.deepEqual(fast, slow);
for (let i = 4; i < fast.length; i += 6) assert.equal(fast[i], 600);
assert.ok(ids(edit("Comb", [p(90), p(96)])).includes(2));
assert.ok(ids(edit("Comb", [p(90), p(151)])).includes(6));
assert.equal(edit("Comb", [p(90), p(91)]).length, 0);
assert.equal(edit("Scissors", [p(10, 8), p(190, 8)]).length, 0);
import { reshape } from "./src/coiffage.ts";
import { Vector3 } from "three";
const line = (t) => new Vector3(80, -t * 240, 0);
const combed = reshape(line, 40, [1000, 510, 0, 0, 680]);
const clipped = reshape(line, 40, [500, 510, 0, 0, 680]);
assert.ok(
  clipped(1).distanceTo(combed(0.5)) < 0.01,
  "cut should retain the combed arc",
);
// A fine comb grabs the first visible ribbon, not the translucent layers behind it.
const fine = pick.stroke("Comb", 8);
const lead = fine([p(100), p(112)]).sculpt;
assert.deepEqual(ids(lead), [2]);
assert.ok(lead[5] > 0 && lead[5] < 175);
assert.deepEqual([...pick.select(p(137), 8).keys()], [5]);
assert.deepEqual(ids(pick.stroke("Comb", 8)([p(137), p(175)]).sculpt), [5]);
assert.equal(pick.select(p(90), 8).size, 0);
const enter = pick.stroke("Comb", 8);
assert.equal(enter([p(80, 10), p(86, 10)]), undefined);
assert.deepEqual(ids(enter([p(80, 10), p(100, 112), p(175)]).sculpt), [2]);
const outside = pick.stroke("Comb", 8);
const marks = [];
const first = outside([p(114), p(134)], marks).sculpt;
assert.deepEqual(ids(first), [5]);
assert.ok(first[5] < 9 * (134 - 114)); // no force in air
assert.ok(marks[0].grip.distanceTo(p(marks[0].x, marks[0].y)) <= 8);
assert.deepEqual(ids(outside([p(114), p(134), p(175)]).sculpt), [5]);
assert.deepEqual(ids(pick.stroke("Comb", 8)([p(114), p(175)]).sculpt), [5]);
