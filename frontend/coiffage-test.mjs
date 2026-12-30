import assert from "node:assert/strict";
import { Vector3, Mesh, PerspectiveCamera, Vector2 } from "three";
import { cards, groom } from "./src/hair.ts";
import { hairDetail } from "./src/hairDetail.ts";
const grid = Array.from({ length: 33 }, () => Array(64).fill(96));
const h = { ...groom, style: "long", fringe: 90, fringeMode: "full" };
const make = (hair = h, mobile = false, mode = "e") =>
  cards(
    grid,
    hair,
    mobile,
    [],
    hairDetail(new URLSearchParams("hair=" + mode)),
  );
const base = make();
assert.ok(base.userData.locks?.length > 200, "missing rest lock map");
function curve(g, id) {
  const { base, steps } = g.userData.locks.find((l) => l.id === id);
  const pos = g.attributes.position;
  return Array.from({ length: steps + 1 }, (_, i) =>
    new Vector3()
      .fromBufferAttribute(pos, base + i * 2)
      .lerp(new Vector3().fromBufferAttribute(pos, base + i * 2 + 1), 0.5),
  );
}
const len = (p) => p.slice(1).reduce((a, v, i) => a + v.distanceTo(p[i]), 0);
const id = base.userData.locks.find(
  (l) => l.free && curve(base, l.id).at(-1).y < -0.15,
).id;
const orig = curve(base, id);
const edited = (keep, x = 0) => ({
  ...h,
  sculpt: [1, 0, base.userData.layout, id, keep, x, 0, 0, 450],
});
const cut = curve(make(edited(500)), id);
assert.ok(Math.abs(len(cut) / len(orig) - 0.5) < 0.015);
assert.deepEqual(orig[0], cut[0]);
const bent = curve(make(edited(1000, 450)), id);
assert.ok(bent.at(-1).x > orig.at(-1).x + 0.01, "comb follows stroke");
assert.deepEqual(orig[0], bent[0]);
assert.ok(Math.abs(len(orig) - len(bent)) < 0.0002);
for (const mode of ["classic", "studio", "d", "e", "f", "g"]) {
  const a = make(h, false, mode),
    b = make(edited(500), true, mode);
  assert.ok(len(curve(b, id)) < 0.55 * len(curve(a, id)));
  assert.deepEqual(curve(a, id + 1), curve(b, id + 1));
}
assert.ok(make({ ...edited(500), density: 80 }).userData.sculptPaused);
assert.ok(len(curve(make(edited(0)), id)) >= 0.23 * len(orig));
const { pickSurface } = await import("./src/pickSurface.ts");
const camera = new PerspectiveCamera(35, 1, 0.01, 4);
camera.position.z = 0.6;
camera.updateMatrixWorld();
const mesh = new Mesh(base);
const pick = pickSurface({ mesh, camera, hair: h }, 400, 400);
const at = new Vector2(200, 125);
const hits = pick.select(at, 40);
assert.ok(hits.size > 0);
for (const [id, { u }] of hits) {
  const p = curve(base, id);
  assert.ok(p[Math.round(u * (p.length - 1))].z > 0, "opposite lock");
}
assert.equal(pick.select(new Vector2(0, 0), 40).size, 0);
const stroke = pick.stroke("Comb", 40);
assert.ok(stroke([at, new Vector2(260, 125)])?.sculpt.length > 3);
assert.equal(stroke([at, at]), undefined);
const { PlaneGeometry } = await import("three");
const shirt = new Mesh(new PlaneGeometry(0.3, 0.3));
shirt.position.z = 0.2;
shirt.updateMatrixWorld();
assert.equal(
  pickSurface({ mesh, camera, hair: h, shirt }, 400, 400).select(at, 40).size,
  0,
  "opaque garment must mask locks",
);
// UV is not an arc-length parameter, e.g. on draped and curved locks.
const pos = base.attributes.position;
const { BufferGeometry, Float32BufferAttribute } = await import("three");
const uneven = new BufferGeometry();
uneven.setAttribute(
  "position",
  new Float32BufferAttribute(
    [
      -0.02, 0.01, 0, 0.02, 0.01, 0, -0.02, 0, 0, 0.02, 0, 0, -0.02, -0.09, 0,
      0.02, -0.09, 0,
    ],
    3,
  ),
);
uneven.setIndex([0, 1, 2, 2, 1, 3, 2, 3, 4, 4, 3, 5]);
uneven.setAttribute("color", new Float32BufferAttribute(Array(24).fill(1), 4));
uneven.setAttribute(
  "uv",
  new Float32BufferAttribute([0, 1, 1, 1, 0, 0.5, 1, 0.5, 0, 0, 1, 0], 2),
);
uneven.userData = {
  locks: [{ base: 0, end: 6, steps: 2, free: true, id: 0 }],
  layout: 1,
  mobile: false,
};
const unevenPick = pickSurface(
  { mesh: new Mesh(uneven), camera, hair: h },
  400,
  400,
);
const clipped = unevenPick.stroke(
  "Scissors",
  10,
)([new Vector2(200, 200), new Vector2(210, 200)]);
assert.equal(clipped.sculpt[4], 240, "safe minimum, not a 50% UV cut");
for (const mode of ["f", "g"]) {
  const raw = curve(make(h, false, mode), id),
    combed = curve(make(edited(1000, 600), false, mode), id);
  assert.ok(Math.abs(len(raw) - len(combed)) < 0.0002, mode + " length");
}
const f0 = make(h, false, "f");
const pack = [1, 0, f0.userData.layout];
for (const l of f0.userData.locks)
  if (l.free) pack.push(l.id, 1000, 620, 0, 0, 500);
const f1 = make({ ...h, sculpt: pack }, false, "f");
const worst = Math.max(
  ...f0.userData.locks.map((l) =>
    Math.abs(len(curve(f1, l.id)) - len(curve(f0, l.id))),
  ),
);
assert.ok(worst < 0.0005, "F comb worst delta " + worst);
const crown = new Vector2(200, 100),
  crownHits = pick.select(crown, 42);
const lift = pick.stroke("Lift", 42)([crown, new Vector2(200, 40)]);
const raised = make({ ...h, ...lift });
const gain = [];
for (const [id, hit] of crownHits) {
  if (hit.weight < 0.45) continue;
  const a = curve(base, id),
    b = curve(raised, id);
  assert.deepEqual(a[0], b[0]);
  assert.ok(Math.abs(len(a) - len(b)) < 0.0005);
  const j = Math.round(0.32 * (a.length - 1));
  gain.push((b[j].length() - a[j].length()) * 1000);
  assert.ok(
    b.at(-1).distanceTo(a.at(-1)) < 0.045,
    "limit lift to a subtle brush",
  );
}
assert.ok(gain.length && Math.max(...gain) > 1);
console.log("Lift at 32% (mm)", gain);
assert.equal(
  !!pick.stroke("Lift", 42)([crown, new Vector2(240, 100)]),
  false,
  "lift ignores horizontal strokes",
);
// Do not hand the last rendered haircut to a newly edited draft during the 75ms rebuild throttle.
globalThis.location = { pathname: "/" };
const { rendered, tryConversation } = await import("./src/trial.ts");
const canvas = { dataset: { ready: "true" } },
  makeup = {};
globalThis.document = { querySelector: () => canvas };
rendered(canvas, {
  id: "a",
  view: { makeup, hair: h },
  query: new URLSearchParams(),
});
assert.throws(
  () => tryConversation("a", makeup, edited(500)),
  /Wait for the avatar/,
);
const { strandData } = await import("./src/hairStrands.ts");
const trimmed = make(edited(500));
const cutBase = trimmed.userData.locks[id].base;
const population = strandData(trimmed, 10000),
  control = strandData(base, 10000);
let samples = 0;
for (let i = 0; i < population.instances.length; i += 12) {
  const r = population.instances[i];
  if (population.roots[r] === cutBase) {
    samples++;
    assert.ok(
      population.instances[i + 4] > 0.99,
      "cut fibre ends near the blade",
    );
  } else assert.equal(population.instances[i + 4], control.instances[i + 4]);
}
assert.ok(samples > 0);
assert.ok(
  trimmed.attributes.color.getW(
    cutBase + 2 * trimmed.userData.locks[id].steps,
  ) > 0.4,
  "cut edge must not dissolve before cut",
);
// The optical taper must use distance to the existing end, not shorten the arc.
const mask = trimmed.attributes.cutEdge;
assert.equal(mask.itemSize, 3, "per-lock seed, remaining mm and side");
const repeat = make(edited(500));
assert.deepEqual(mask.array, repeat.attributes.cutEdge.array);
const lock = trimmed.userData.locks[id];
assert.ok(mask.getX(cutBase) > 0 && mask.getX(cutBase) <= 1);
assert.equal(mask.getX(trimmed.userData.locks[id + 1].base), 0);
assert.equal(mask.getY(cutBase + 2 * lock.steps), 0);
assert.ok(Math.abs(mask.getY(cutBase) - len(cut) * 1000) < 0.001);
for (let i = cutBase; i < cutBase + 2 * lock.steps; i += 2) {
  assert.ok(mask.getY(i) >= mask.getY(i + 2));
  assert.equal(mask.getY(i), mask.getY(i + 1));
  assert.equal(mask.getZ(i), -1);
  assert.equal(mask.getZ(i + 1), 1);
}
assert.equal(make(edited(1000, 450)).attributes.cutEdge, undefined);
// Uncut fibres can round to a full-length ratio too. Classify by authored
// root only; adding a GPU-only metadata texel must not change solver rows.
const { tipAtlas } = await import("./src/hairStrands.ts");
const atlas = tipAtlas(trimmed, population);
for (let r = 0; r < population.paths; r++) {
  const o = r * atlas.width * 4,
    n = population.width * 4;
  assert.deepEqual(
    atlas.data.subarray(o, o + n),
    population.data.subarray(r * n, r * n + n),
  );
  assert.equal(atlas.data[o + n], mask.getX(population.roots[r]));
}
assert.equal(tipAtlas(base, control).data, control.data);
