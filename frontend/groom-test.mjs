import assert from "node:assert/strict";
import { cards, groom, styles, textureSize } from "./src/hair.ts";
import { curlNames, curlPreset, cutPreset } from "./src/hairPresets.ts";

const grid = Array.from({ length: 33 }, () => Array(64).fill(96));
// Test the mesh in scalp space: the apex needs crossing hairs, not a
// stack of transparent roots coinciding at the polar singularity.
for (const mobile of [false, true]) {
  for (const style of ["lob", "shortCurly", "long", "bun", "buzz"]) {
    const {
      position: p,
      uv,
      color,
    } = cards(
      grid,
      {
        ...groom,
        style,
        volume: 43,
        lift: 0,
        part: -55,
        clump: 155,
        fringeMode: "full",
        fringe: 97,
        y: -0.8,
      },
      mobile,
    ).attributes;
    let stacked = 0,
      crossing = 0;
    const mid = (i, k) => (p.array[i * 3 + k] + p.array[i * 3 + k + 3]) * 500;
    for (let i = 0; i < p.count; i += 2) {
      if (mid(i, 1) < 90) continue;
      const x = mid(i, 0),
        z = mid(i, 2);
      if (uv.getY(i) === 1) {
        if (Math.hypot(x, z) < 0.1) stacked++;
        continue;
      }
      const dx = mid(i - 2, 0) - x,
        dz = mid(i - 2, 2) - z;
      const t = Math.max(
        0,
        Math.min(1, -(dx * x + dz * z) / (dx * dx + dz * dz || 1)),
      );
      if (
        Math.hypot(x + t * dx, z + t * dz) < 3 &&
        color.getW(i) > 0.55 &&
        mid(i, 1) > 97
      )
        crossing++;
    }
    assert(stacked < 3, `${style}: ${stacked} roots at a single point`);
    assert(crossing >= 3, `${style}: ${crossing} visible sections over crown`);
  }
}
// Wide ribbons should lie flat across the curved crown and the visible
// upper locks must run through to the fringe, not expose the undercoat.
for (const mobile of [false, true]) {
  const {
    position: p,
    uv,
    color,
  } = cards(
    grid,
    {
      ...groom,
      style: "lob",
      part: -55,
      sweep: 65,
      flow: -13,
      lift: 0,
      volume: 43,
      topVolume: 180,
      sideVolume: 180,
      clump: 155,
      fringeMode: "full",
      fringe: 97,
    },
    mobile,
  ).attributes;
  let maxEdge = 0;
  let maxWidth = 0;
  const joined = new Set();
  for (let i = 0; i < p.count; i += 2) {
    const mid = (k) => (p.array[i * 3 + k] + p.array[i * 3 + k + 3]) * 500;
    if (mid(1) < 65 || color.getW(i) < 0.55 || uv.getX(i) < 0.25) continue;
    const r = (j) => Math.hypot(...p.array.slice(j * 3, j * 3 + 3)) * 1000;
    maxEdge = Math.max(maxEdge, Math.abs(r(i) - r(i + 1)));
    maxWidth = Math.max(
      maxWidth,
      1000 *
        Math.hypot(
          ...[0, 1, 2].map((k) => p.array[i * 3 + k] - p.array[i * 3 + 3 + k]),
        ),
    );
    if (
      Math.abs(mid(0)) < 10 &&
      mid(2) > 16 &&
      mid(2) < 56 &&
      uv.getY(i) < 0.8 &&
      uv.getY(i) > 0.26
    )
      joined.add(Math.floor(mid(2) / 8));
  }
  assert(maxEdge < 9, `lifted crown edges: ${maxEdge} mm`);
  assert(maxWidth < 21, `broad, flat outer section on crown: ${maxWidth} mm`);
  assert.equal(
    joined.size,
    5,
    "visible locks should connect the crown and fringe",
  );
}
// Short temple hairs sit under the long side locks, not across them.
for (const mobile of [false, true]) {
  const paths = [];
  const mesh = cards(grid, { ...groom, style: "long" }, mobile, paths);
  const { position: p, uv } = mesh.attributes;
  const temple = [];
  for (let i = 0; i < p.count; i += 2) {
    if (uv.getY(i) !== 1 || Math.abs(p.getX(i)) < 0.07 || p.getZ(i) < 0.012)
      continue;
    if (p.getY(i) > 0.048 && p.getY(i) < 0.052 && uv.getY(i + 34) === 0)
      temple.push(i);
  }
  assert(temple.length >= 20);
  const order = mesh.index.array;
  assert(
    order.indexOf(temple.at(-1)) < order.indexOf(paths.at(-1).base),
    "temple hair drawn over outer locks",
  );
}
for (const style of styles) {
  const cut = cutPreset(style);
  assert.equal(cut.style, style);
  for (const key of ["color", "line", "temple", "scale", "grey", "root", "tip"])
    assert(!(key in cut));
  for (const preset of curlNames) {
    const h = { ...groom, ...cut, ...curlPreset(style, preset) };
    assert.deepEqual(
      textureSize(h),
      textureSize({ ...groom, style: "long", ...curlPreset("long", preset) }),
    );
  }
}
const fit = cutPreset("auto", {
  wave: 3,
  part: -28,
  ear: 80,
  color: "#222222",
});
assert(
  fit.wave === 3 && fit.part === -28 && fit.ear === 80 && !("color" in fit),
);
for (const mobile of [false, true]) {
  const shape = (crownTexture) =>
    cards(grid, { ...groom, ...cutPreset("shortCurly"), crownTexture }, mobile)
      .attributes;
  const smooth = shape(0),
    textured = shape(90);
  assert.equal(smooth.position.count, textured.position.count);
  let changed = 0,
    rear = 0;
  for (let i = 0; i < textured.position.count; i += 2) {
    const mid = (a, k) =>
      (a.position.array[i * 3 + k] + a.position.array[i * 3 + 3 + k]) * 500;
    const delta = Math.hypot(
      ...[0, 1, 2].map((k) => mid(textured, k) - mid(smooth, k)),
    );
    if (textured.uv.getY(i) === 1)
      assert(delta < 0.00001, "roots stay attached");
    if (mid(smooth, 1) > 75 && delta > 3) changed++;
    if (mid(smooth, 1) > 55 && mid(smooth, 2) < -45 && delta > 2) rear++;
  }
  assert(changed > 100, "defined curls must reach the crown");
  assert(rear > 30, "texture must continue over the back of the crown");
}
function falls(options, mobile) {
  const paths = [];
  const { position: p } = cards(
    grid,
    { ...groom, style: "long", ...options },
    mobile,
    paths,
  ).attributes;
  assert(p.array.every(Number.isFinite));
  const sample = (i, k) => (p.array[3 * i + k] + p.array[3 * i + 3 + k]) * 500;
  return paths.map(({ base, steps }) => ({
    root: [0, 1, 2].map((k) => sample(base, k)),
    drop: -sample(base + 2 * steps, 1),
  }));
}
for (const mobile of [false, true]) {
  const natural = falls({}, mobile);
  const part = natural.filter(({ root }) => root[1] > 85);
  assert(
    part.some(({ root }) => root[2] < -18),
    "side locks must reach behind the apex",
  );
  assert(
    part.some(({ root }) => root[2] > 25),
    "part must continue forward",
  );
  const layered = falls({ layers: 75 }, mobile);
  assert.deepEqual(
    layered.map((s) => s.root),
    natural.map((s) => s.root),
  );
  const trim = natural.map((s, i) => s.drop - layered[i].drop);
  assert(
    Math.max(...trim) > 25 && Math.min(...trim) < 1,
    "layers shorten outer sections, keeping the perimeter",
  );
  assert.deepEqual(
    falls({ shrinkage: 100 }, mobile),
    natural,
    "no shrinkage on straight hair",
  );
  const curly = { style: "longCurly", frequency: 5 };
  const loose = falls(curly, mobile),
    sprung = falls({ ...curly, shrinkage: 80 }, mobile);
  assert.deepEqual(
    sprung.map((s) => s.root),
    loose.map((s) => s.root),
  );
  assert(
    Math.max(...sprung.map((s) => s.drop)) <
      Math.max(...loose.map((s) => s.drop)) - 20,
    "curls draw up the ends",
  );
}

for (const mobile of [false, true]) {
  for (const fringeMode of ["full", "swept", "curtain"]) {
    const h = { ...groom, style: "long", fringe: 100, fringeMode, bangs: 108 };
    const shape = (edit) => cards(grid, { ...h, ...edit }, mobile);
    const original = shape({});
    const raw = original.attributes;
    if (fringeMode !== "curtain") {
      for (const { base, steps } of original.userData.fringeGuides) {
        const opacity = (t) => raw.color.getW(base + 2 * Math.round(steps * t));
        assert(
          opacity(0.18) < 0.55 && opacity(0.7) > 0.95,
          "blend the fringe roots into the crown, not the free ends",
        );
      }
      const starts = original.userData.fringeGuides.map(
        ({ base }) =>
          (raw.position.getZ(base) + raw.position.getZ(base + 1)) * 500,
      );
      assert(
        starts.some((z) => z < 12),
        "fringe must start up at the part",
      );
      assert(
        starts.some((z) => z > 35),
        "retain shorter overlapping fringe roots",
      );
    }
    for (const key of ["fringeTrim", "fringeComb"]) {
      const profile = Array.from({ length: 33 }, (_, i) => (i < 16 ? 0.28 : 0));
      const edited = shape({ [key]: profile }).attributes;
      const guides = original.userData.fringeGuides;
      assert(guides.some(({ slot }) => slot > 0.6));
      for (const { base, steps, slot } of guides) {
        if (slot < 0.5) continue;
        const end = 3 * (base + 2 * (steps + 1));
        assert.deepEqual(
          edited.position.array.subarray(3 * base, end),
          raw.position.array.subarray(3 * base, end),
        );
      }
      let moved = 0;
      for (let i = 0; i < raw.position.count; i += 2) {
        const mid = (a, k) =>
          (a.position.array[i * 3 + k] + a.position.array[i * 3 + k + 3]) * 500;
        const delta = [0, 1, 2].map((k) => mid(edited, k) - mid(raw, k));
        assert(delta.every(Number.isFinite));
        if (raw.uv.getY(i) === 1) assert(Math.hypot(...delta) < 0.0001);
        if (raw.uv.getY(i) === 0 && delta[key === "fringeTrim" ? 1 : 0] > 4)
          moved++;
      }
      assert(moved > 2, `${fringeMode}: ${key} should move the selected ends`);
      assert.deepEqual(cutPreset("long")[key], []);
    }
  }
}
