import { strict as assert } from "node:assert";
import { hairDetail } from "./src/hairDetail.ts";
import { cards, groom } from "./src/hair.ts";
const query = (s) => hairDetail(new URLSearchParams(s));
assert(!query("hair=studio"));
assert(
  !query(
    "hair=d&coverage=0&pigment=0&lighting=0&fibres=0&dynamics=0&collisions=0",
  ),
);
assert.equal(query("hair=d&damping=90").damping, 1.5);
assert.equal(query("hair=d&margin=-5").margin, 0);
const grid = Array.from({ length: 33 }, () => Array(64).fill(96));
const h = {
  ...groom,
  style: "wavy",
  fringeMode: "full",
  fringe: 100,
  fringeDirection: 65,
  flow: 32,
};
const cut = (options, look = h) => cards(grid, look, true, [], options);
const c = cut(),
  d = cut({ coverage: true });
assert(
  d.attributes.position.count > c.attributes.position.count,
  "missing fringe transition",
);
// First visible section must clear the interpolated scalp even when a
// saved low-volume cut is offset down by 0.8 mm. Keep the root attached.
const low = { ...h, volume: 43, y: -0.8 };
const start = cut(undefined, low).attributes.position.count;
const bridge = cut({ coverage: true }, low).attributes;
for (let i = start; i < bridge.position.count; i += 2) {
  const radius = Math.hypot(...bridge.position.array.slice(3 * i, 3 * i + 3));
  if (bridge.uv.getY(i) === 1) assert(radius < 0.097);
  if (bridge.uv.getY(i) > 0.65 && bridge.color.getW(i) > 0.12)
    assert(radius > 0.0978, `temple lock buried at ${radius} m`);
}
for (const fringeMode of ["curtain", "swept"]) {
  const look = { ...h, fringeMode };
  assert.equal(
    cut({ coverage: true }, look).attributes.position.count,
    cut(undefined, look).attributes.position.count,
  );
}
const opts = {
  coverage: true,
  fibres: true,
  pigment: true,
  lighting: true,
  quality: 1,
};
const a = cut(opts),
  b = cut(opts);
assert(a.attributes.position.count > d.attributes.position.count);
assert(a.attributes.lockInfo.array.some((x) => x < 0));
for (const [key, value] of Object.entries(a.attributes)) {
  assert(value.array.every(Number.isFinite), key);
  assert.deepEqual(value.array, b.attributes[key].array);
}
for (const key of ["volume", "length", "wave"])
  assert.notDeepEqual(
    cut(opts, { ...h, [key]: h[key] + 10 }).attributes.position.array,
    a.attributes.position.array,
  );
assert(
  a.getAttribute("neighbor"),
  "D needs the rest-space neighbour for the deformed tangent",
);
console.log(
  "surface D: anchored transition, fringe isolation, seeded fibres and look controls OK",
);
