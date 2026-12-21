import { existsSync, readFileSync, readdirSync } from "node:fs";
import { validateBytes } from "gltf-validator";
import { strict as assert } from "node:assert";
import { apply, presets, Motion, initial, target } from "./src/motion.ts";
import { lighting, readLighting } from "./src/light.ts";
for (const raw of [
  null,
  "bad",
  "null",
  '{"rig":"constructor","tone":"unknown","exposure":"5","reflection":null}',
])
  assert.deepEqual(readLighting(raw), lighting);
assert.deepEqual(
  readLighting('{"rig":"warm","tone":"film","exposure":200,"reflection":-8}'),
  { rig: "warm", tone: "film", exposure: 190, reflection: 0 },
);
const channels = JSON.parse(readFileSync("../backend/channels.json"));
for (const w of Object.values(presets))
  for (const k of Object.keys(w)) assert(channels.includes(k), k);
assert.equal(Object.keys(presets).length, 11);
for (const name of ["happy", "amused"]) {
  const smile = presets[name];
  assert(
    smile.cheek_raiser_l >= smile.lip_corner_puller_l * 0.6 &&
      smile.lid_tightener_l > 0.06,
    "smile reaches eyes",
  );
  const skew = smile.lip_corner_puller_l - smile.lip_corner_puller_r;
  assert(skew > 0.01 && skew < 0.14, "small smile asymmetry, not a smirk");
}
const motion = new Motion(),
  p = { ...initial, emotion: "happy", intensity: 1 };
motion.sample(initial, 1000);
motion.sample(p, 1050);
assert(
  Math.abs(
    motion.sample(p, 1250).lip_corner_puller_l -
      presets.happy.lip_corner_puller_l / 2,
  ) < 1e-5,
);
assert.equal(
  motion.sample(p, 1450).lip_corner_puller_l,
  presets.happy.lip_corner_puller_l,
);
assert.equal(
  target({ ...p, blend: 0.5, secondary: "sad" }).lip_corner_depressor_r,
  0.325,
);
assert.equal(apply(p, { type: "gaze", eye: "left", x: 0.4, y: 0.3 }).rx, 0);
assert.deepEqual(apply(p, { type: "state", state: "speaking" }).weights, {});
// Source-only checkouts have no library until the first avatar is created.
const library = existsSync("../avatars") ? readdirSync("../avatars") : [];
if (!library.length) console.log("No local avatars; skipping GLB validation");
for (const dir of library) {
  if (!/^[a-f0-9]{32}$/.test(dir)) continue;
  const folder = "../avatars/" + dir + "/";
  const path =
    folder +
    (readdirSync(folder).includes("appearance-v2") ? "appearance-v2/" : "") +
    "avatar.glb";
  if (!readdirSync("../avatars/" + dir).includes("info.json")) continue;
  const { issues } = await validateBytes(new Uint8Array(readFileSync(path)), {
    maxIssues: 0,
  });
  console.log(path, issues.numErrors, "errors", issues.numWarnings, "warnings");
  assert.equal(issues.numErrors + issues.numWarnings, 0);
}
const { styles, cards, groom } = await import("./src/hair.ts");
assert.equal(new Set(styles).size, 18);
const grid = Array.from({ length: 33 }, () => Array(64).fill(96));
const points = (params) =>
  cards(grid, { ...groom, style: "long", ...params }, true).attributes.position
    .array;
// Dedicated fringes reach the forehead, independent of the legacy curtains.
assert(styles.includes("softBob"));
for (const mobile of [true, false]) {
  const make = (o) =>
    cards(grid, { ...groom, style: "softBob", fringe: 100, ...o }, mobile);
  const bare = make({ fringe: 0 });
  const stats = (options) => {
    const g = make(options),
      { position: p, color: c, uv, flex } = g.attributes;
    assert(p.count > bare.attributes.position.count);
    if (!options.density)
      assert.deepEqual(
        p.array.subarray(0, bare.attributes.position.array.length),
        bare.attributes.position.array,
      );
    assert(g.index.array.every((k) => k < p.count));
    assert(p.array.every(Number.isFinite));
    assert(g.index.count / 3 < (mobile ? 43000 : 96000));
    const ends = [];
    let cover = 0;
    for (let i = bare.attributes.position.count; i < p.count; i += 2) {
      const x = (p.getX(i) + p.getX(i + 1)) / 2,
        y = (p.getY(i) + p.getY(i + 1)) / 2;
      if (uv.getY(i) === 1) assert.equal(flex.getX(i), 0);
      if (uv.getY(i) === 0) ends.push([x, y]);
      if (
        Math.abs(x) < 0.018 &&
        y < 0.032 &&
        p.getZ(i) > 0.082 &&
        c.getW(i) > 0.28
      )
        cover++;
    }
    assert(ends.length > 20);
    return {
      cover,
      x: ends.reduce((a, b) => a + b[0], 0) / ends.length,
      y: ends.reduce((a, b) => a + b[1], 0) / ends.length,
    };
  };
  const full = stats({ fringeMode: "full", bangs: 108 });
  assert(full.cover > 12, "fringe should cover centre forehead");
  assert(stats({ fringeMode: "full", bangs: 52 }).y > full.y + 0.012);
  assert(stats({ fringeMode: "swept", fringeDirection: -50 }).x < -0.023);
  assert(stats({ fringeMode: "swept", fringeDirection: 50 }).x > 0.023);
  stats({
    fringeMode: "full",
    density: 120,
    length: 145,
    sides: 150,
    back: 150,
    ear: 100,
    wave: 22,
    wavelength: 35,
    radius: 16,
    frequency: 9,
  });
}
// Do not accept a small cap that stops above both ears. Measure opaque
// coverage on both sides, not just the transparent tips of the longest cards.
for (const mobile of [true, false]) {
  for (const style of styles.filter((s) => s !== "bald")) {
    const { position: p, color: c } = cards(
      grid,
      { ...groom, style, ear: 6, line: 5 },
      mobile,
    ).attributes;
    for (const side of [-1, 1]) {
      let temple = 0,
        nape = 0;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i) * side,
          y = p.getY(i),
          z = p.getZ(i);
        if (c.getW(i) < 0.24) continue;
        if (x > 0.078 && z > 0.03 && z < 0.054 && y < -0.011) temple++;
        if (x > 0.042 && z < -0.035 && y < -0.05) nape++;
      }
      assert(
        temple >= 4 && nape >= 6,
        `${style} mobile=${mobile} side=${side} temple=${temple} nape=${nape}`,
      );
    }
  }
}
for (const style of ["crop", "shortWavy", "shortCurly"]) {
  const base = points({ style });
  for (const param of [{ back: 145 }, { sides: 145 }, { ear: 0 }]) {
    const changed = points({ style, ...param });
    assert(
      changed.some((v, i) => Math.abs(v - base[i]) > 0.003),
      `${style} ${JSON.stringify(param)} had no effect`,
    );
  }
}
const long = points({});
const pointsBangs = points({ fringe: 100 });
assert(
  points({ fringe: 100, fringeDirection: 48 }).some(
    (x, i) => x !== pointsBangs[i],
  ),
);
for (const options of [
  { style: "longCurly" },
  { length: 135 },
  { sides: 120 },
  { wave: 9 },
  { lift: 14 },
  { radius: 6 },
  { fringe: 45 },
]) {
  const v = points(options);
  assert.notDeepEqual(v, long);
  assert(v.every(Number.isFinite));
}

for (const style of styles) {
  const mesh = cards(
    Array.from({ length: 33 }, () => Array(64).fill(96)),
    { ...groom, style },
    false,
  );
  if (style === "bald") {
    assert.equal(mesh, null);
    continue;
  }
  assert(mesh.index.count > 8000 && mesh.attributes.position.count < 65535);
  assert(mesh.attributes.position.array.every(Number.isFinite));
  assert(mesh.attributes.uv.count === mesh.attributes.position.count);
}
// The scalp, roots and the two edges of every card must remain coherent.
for (const mobile of [true, false]) {
  const peaks = {};
  for (const style of styles.filter((s) => s !== "bald")) {
    const { flex, uv, position } = cards(
      grid,
      { ...groom, style, fringe: 60 },
      mobile,
    ).attributes;
    assert(
      flex && flex.count === position.count,
      `missing strand weights: ${style}`,
    );
    let peak = 0;
    for (let i = 0; i < flex.count; i += 2) {
      const w = flex.getX(i),
        mix = flex.getY(i);
      assert(w >= 0 && w <= 1 && mix >= 0 && mix <= 1);
      assert.equal(w, flex.getX(i + 1));
      assert.equal(mix, flex.getY(i + 1));
      if (uv.getY(i) > 0.95 || uv.getX(i) < 0.25) assert.equal(w, 0);
      if (uv.getY(i) > 0.15) peak = Math.max(peak, w);
    }
    peaks[style] = peak;
  }
  assert.equal(peaks.buzz, 0);
  assert(
    peaks.bun < 0.2 &&
      peaks.crop < peaks.bob &&
      peaks.bob < peaks.long &&
      peaks.long > 0.55,
  );
  assert(peaks.pony > peaks.tied && peaks.tied > peaks.crop);
}
// Different render rates must give the same lag, not a per-frame kick.
const { HairMotion } = await import("./src/hairMotion.ts");
const { Quaternion, Euler } = await import("three");
for (const axis of ["x", "y", "z"]) {
  const peaks = [];
  for (const fps of [20, 30, 60, 120]) {
    const hair = new HairMotion(),
      rot = new Euler(),
      q = new Quaternion();
    let peak = 0;
    for (let i = 0; i <= fps * 2; i++) {
      const sec = i / fps;
      rot[axis] = 0.24 * Math.min(1, sec / 0.3);
      hair.step(1000 * sec, q.setFromEuler(rot), 1);
      for (const lag of [hair.quick, hair.slow])
        assert(lag.length() <= 0.085001);
      if (!i) assert.equal(hair.slow.length(), 0);
      if (i === fps * 0.3)
        assert(hair.slow[axis] < hair.quick[axis] && hair.quick[axis] < 0);
      peak = Math.max(peak, -hair.slow[axis]);
    }
    assert(
      peak > 0.025 &&
        hair.slow.length() < 0.00001 &&
        hair.quick.length() < 0.00001,
    );
    peaks.push(peak);
    rot[axis] = -0.5;
    hair.step(3200, q.setFromEuler(rot), 1);
    assert.equal(hair.slow.length(), 0, "stale frame after tab resume");
    hair.step(3216, q.identity(), 0);
    assert.equal(hair.quick.length() + hair.slow.length(), 0);
    hair.step(3232, q, 1);
    assert.equal(
      hair.quick.length() + hair.slow.length(),
      0,
      "no wind at rest",
    );
  }
  assert(Math.max(...peaks) / Math.min(...peaks) < 1.12);
}
const moving = new Motion(() => 0.31);
const talking = apply(initial, {
  type: "state",
  state: "speaking",
  transition_ms: 300,
});
assert.equal(talking.state, "speaking");
let blink = false,
  nod = false;
for (let t = 0; t < 12000; t += 16) {
  const o = moving.sample(talking, t);
  assert(!o.jaw_drop);
  assert(Math.abs(o.lx) <= 1);
  blink ||= o.eyes_closed_l > 0.8;
  nod ||= Math.abs(o.pitch) > 0.2;
}
assert(blink && nod);
const waking = apply(talking, {
  type: "state",
  state: "reacting",
  transition_ms: 300,
});
assert.equal(waking.state, "reacting");
assert.equal(waking.idle, true);
const { Speech } = await import("./src/speech.ts");
const speech = new Speech();
const audio = { currentTime: 0, ended: false };
speech.load({
  clip: "test.wav",
  events: [
    { start_ms: 100, end_ms: 260, viseme: "AA" },
    { start_ms: 260, end_ms: 390, viseme: "MBP" },
  ],
});
function mouth(t) {
  audio.currentTime = t;
  const o = { jaw_drop: 0.1, brow_lowerer_r: 0.56, lip_corner_puller_l: 0.65 };
  speech.apply(o);
  assert.equal(o.brow_lowerer_r, 0.56);
  return o;
}
assert.equal(mouth(0.32).jaw_drop, 0.1);
speech.bind("test.wav", audio);
assert(mouth(0.17).jaw_drop > 0.3);
assert(mouth(0.25).jaw_drop > 0 && mouth(0.25).jaw_drop < mouth(0.17).jaw_drop);
assert.equal(mouth(0.32).jaw_drop, 0);
assert(mouth(0.32).lip_pressor_r > 0);
assert.equal(mouth(0.32).lip_corner_puller_l, 0);
assert.equal(mouth(0.6).jaw_drop, 0.1);
assert(mouth(0.17).jaw_drop > 0.3);
audio.ended = true;
assert.equal(mouth(0.17).jaw_drop, 0.1);
const { budget } = await import("./src/quality.ts");
assert.equal(budget(60, 1, 1400), 1);
assert.equal(budget(11, 1, 1400), 0.6);
assert.equal(budget(8, 0.72, 390), 0.72);
// The longest curls need more geometry than the same cut worn straight.
for (const mobile of [true, false]) {
  const mesh = (o) => cards(grid, { ...groom, style: "long", ...o }, mobile);
  const straight = mesh({}),
    curved = mesh({ style: "longCurly", frequency: 6, fringe: 74 });
  assert(
    curved.index.count > straight.index.count * 1.35,
    "undersampled curl guides",
  );
  const heavy = mesh({
    style: "longCurly",
    frequency: 9,
    radius: 14,
    density: 120,
    length: 145,
    fringe: 100,
    ear: 100,
  });
  for (const geo of [curved, heavy]) {
    const { position, normal, uv } = geo.attributes;
    assert(normal.array.every(Number.isFinite));
    assert(
      position.count === uv.count &&
        geo.index.array.every((k) => k < position.count),
    );
    assert(
      geo.index.count / 3 < (mobile ? 43000 : 96000),
      "hair triangle budget",
    );
    // UV resets at the root of each lock. Adjacent edges must not twist inside out.
    let last,
      flipped = 0;
    for (let i = 0; i < position.count; i += 2) {
      const x = position.getX(i + 1) - position.getX(i),
        y = position.getY(i + 1) - position.getY(i),
        z = position.getZ(i + 1) - position.getZ(i);
      if (
        last &&
        uv.getY(i) < uv.getY(i - 2) &&
        x * last[0] + y * last[1] + z * last[2] < -1e-10
      )
        flipped++;
      last = [x, y, z];
    }
    assert.equal(flipped, 0);
  }
}
// Separate texture lanes for undercoat, locks and fine perimeter strands.
const hairUV = cards(grid, { ...groom, style: "longCurly" }, true).attributes
  .uv;
const lanes = new Set();
for (let i = 0; i < hairUV.count; i += 2) {
  const lane = Math.floor(hairUV.getX(i) * 4);
  assert.equal(lane, Math.floor(hairUV.getX(i + 1) * 4), "crossed atlas lanes");
  lanes.add(lane);
}
assert.equal(lanes.size, 4);
// An exposed temple or forehead root cannot begin as a broad square tab.
for (const mobile of [true, false]) {
  const {
    position: p,
    uv,
    fiber,
  } = cards(grid, { ...groom, style: "long" }, mobile).attributes;
  assert(fiber.count === p.count && fiber.array.every(Number.isFinite));
  let roots = 0;
  for (let i = 0; i < p.count; i += 2) {
    if (uv.getY(i) !== 1 || p.getZ(i) < 0.055 || p.getY(i) < 0.02) continue;
    roots++;
    const width = Math.hypot(
      ...[0, 1, 2].map((k) => p.array[i * 3 + k] - p.array[i * 3 + 3 + k]),
    );
    assert(width < 0.002, `blocky exposed root: ${width}m`);
  }
  assert(roots >= 105, "sparse front hairline");
}
// The two halves of the curtain fringe should sweep clear of the centre
// instead of crossing over the bridge of the nose at brow height.
for (const mobile of [true, false]) {
  const { position: p, uv } = cards(
    grid,
    { ...groom, style: "longCurly", fringe: 100, line: -10, frequency: 6 },
    mobile,
  ).attributes;
  let brow = 0;
  for (let i = 0; i < p.count; i += 2) {
    if (uv.getY(i) !== 0 || p.getZ(i) < 0.08 || p.getY(i) > 0.035) continue;
    brow++;
    assert(Math.abs(p.getX(i)) > 0.023, "fringe crossing centre brow");
  }
  assert(brow > 4, "missing fringe");
}
// Coverage is independent of pigment. Fine hair should never start or end
// with a fully opaque edge, even on a non-multisampled canvas.
for (const mobile of [true, false]) {
  const { color, position, uv } = cards(
    grid,
    { ...groom, style: "longCurly", fringe: 40, line: -10 },
    mobile,
  ).attributes;
  assert.equal(color.itemSize, 4, "missing per-strand alpha");
  assert.equal(position.count, color.count);
  let soft = 0,
    core = 0,
    ends = 0;
  for (let i = 0; i < position.count; i += 2) {
    const a = color.getW(i);
    assert(a >= 0 && a <= 1 && a === color.getW(i + 1));
    if (uv.getY(i) === 0) {
      assert(a < 0.03, "opaque tip");
      ends++;
    }
    if (uv.getY(i) === 1 && position.getZ(i) > 0.055) {
      assert(a < 0.1, "solid forehead root");
      soft++;
    }
    if (a > 0.95 && uv.getX(i) < 0.25) core++;
  }
  assert(soft > 70 && ends > 150 && core > 150);
}
// A loose fringe must use the fine-fibre texture, not the solid undercoat
// or a broad clump. Inspect only the ends hanging over the forehead.
for (const mobile of [true, false]) {
  const { position: p, uv } = cards(
    grid,
    { ...groom, style: "longCurly", fringe: 100, line: -10 },
    mobile,
  ).attributes;
  let tips = 0;
  for (let i = 0; i < p.count; i += 2) {
    if (uv.getY(i) !== 0 || p.getY(i) > 0.035 || p.getZ(i) < 0.08) continue;
    assert.equal(Math.floor(uv.getX(i) * 4), 3, "solid fringe texture");
    tips++;
  }
  assert(tips > 4);
}

import { masks, readMakeup, bare } from "./src/makeup.ts";
assert.deepEqual(readMakeup("invalid"), bare);
assert.deepEqual(readMakeup('{"shade":"constructor","lips":99}'), bare);
assert.deepEqual(readMakeup('{"shade":"rose","lips":230,"eyes":-4}'), {
  ...bare,
  shade: "rose",
  lips: 100,
});
// Skin UDIM 1001, normalized to the GNM 1024-pixel atlas.
for (const [x, y] of [
  [512, 480],
  [512, 329],
  [512, 542],
  [440, 379],
  [580, 379],
  [512, 573],
  [430, 326],
]) {
  assert.deepEqual(masks(x, y), [0, 0, 0], `protect ${x},${y}`);
}
for (const [x, y, i] of [
  [512, 552, 0],
  [496, 533, 0],
  [415, 449, 1],
  [434, 354, 2],
]) {
  const w = masks(x, y);
  assert(w[i] > 0.45 && w[i] <= 1, `pigment ${x},${y}`);
  assert.deepEqual(masks(1024 - x, y), w);
}
