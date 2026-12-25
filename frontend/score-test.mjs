import assert from "node:assert/strict";
import { faces } from "./src/expressions.ts";
import { readScore, sampleScore } from "./src/expressionScore.ts";
import { studies } from "./src/expressionStudies.ts";

// A smile can arrive while worried brows are still held. Neither should
// attenuate the other, and the gaze must not borrow the surprised jaw.
const rows = [
  [100, "surprised", "eyes", 1, 100, 100, 200],
  [200, "concerned", "brows", 1, 200, 500, 300],
  [500, "happy", "mouth", 1, 200, 500, 500],
];
const wrinkle = readScore([[0, "disgust", "nose", 1, 150, 200, 320]]);
assert.ok(wrinkle);
const nose = sampleScore(wrinkle, 150, {}, 1, 1).pose;
assert.equal(nose.nose_wrinkler_l, faces.disgust.nose_wrinkler_l);
assert.ok(!nose.upper_lip_raiser_l && !nose.brow_lowerer_r);
const score = readScore(rows);
assert.ok(score);
const at = (t, gain = 1, base = {}) =>
  sampleScore(score, t, base, gain, 1).pose;
assert.equal(at(200).upper_lid_raiser_l, faces.surprised.upper_lid_raiser_l);
assert.ok(!at(200).jaw_drop);
assert.equal(at(700).brow_lowerer_r, faces.concerned.brow_lowerer_r);
assert.equal(at(700).lip_corner_puller_l, faces.happy.lip_corner_puller_l);
assert.equal(at(600).lip_corner_puller_l, faces.happy.lip_corner_puller_l / 2);
assert.deepEqual(at(700, 0, { yaw: 2 }), { yaw: 2 });
assert.deepEqual(at(1800), {});
const blink = at(200, 1, { eyes_closed_l: 1, upper_lid_raiser_l: 0 });
assert.equal(blink.eyes_closed_l, 1);
assert.equal(blink.upper_lid_raiser_l, 0);
for (const bad of [
  null,
  [],
  [[...rows[0], 2]],
  [rows[0].with(3, NaN)],
  [...rows, [2500, "neutral", "eyes", 1, 100, 30, 200]],
  Array(33).fill(rows[0]),
])
  assert.equal(readScore(bad), undefined);
for (const [i, v] of [
  [0, -1],
  [1, "constructor"],
  [1, "__proto__"],
  [2, "jaw"],
  [2, "mouthx"],
  [3, 2],
  [4, 0],
  [6, Infinity],
])
  assert.equal(readScore([rows[0].with(i, v), ...rows.slice(1)]), undefined);
// Offset a single lip corner without borrowing a jaw or bilateral smile.
for (const [region, side] of [
  ["leftCorner", "l"],
  ["rightCorner", "r"],
]) {
  const corner = readScore([[0, "visual_laugh", region, 1, 200, 200, 200]]);
  assert.ok(corner);
  const k = "lip_corner_puller_" + side;
  assert.deepEqual(sampleScore(corner, 300, {}, 1, 1).pose, {
    [k]: faces.visual_laugh[k],
  });
  assert.equal(
    readScore([[0, "surprised", region, 1, 200, 200, 200]]),
    undefined,
  );
}
// Opposing intentions: align each region on a different clock.
function studyAt(name, ms) {
  const score = studies[name]?.score;
  assert.ok(score, name);
  return sampleScore(score, ms, {}, 1, 1).pose;
}
{
  const caught = studyAt("nervous", 800),
    recoil = studyAt("nervous", 1240);
  assert(caught.lip_corner_puller_l > 0.35 && !caught.lip_corner_puller_r);
  assert(caught.inner_brow_raiser_r > 0.55 && !caught.jaw_drop);
  assert(recoil.lip_pressor_r > 0.25 && !recoil.lip_corner_puller_l);
  const retry = studyAt("nervous", 1880);
  assert(retry.lip_corner_puller_r > 0.2 && !retry.lip_corner_puller_l);
}
{
  const mask = studyAt("mask", 1240),
    slip = studyAt("mask", 2120);
  assert(mask.inner_brow_raiser_r > 0.6 && mask.lip_corner_puller_l > 0.24);
  assert(!mask.lip_corner_depressor_l && slip.lip_corner_depressor_l > 0.26);
  assert(slip.eyes_closed_l > 0.9 && !slip.lip_corner_puller_l);
  assert(studyAt("mask", 2640).inner_brow_raiser_l > 0.5);
}
{
  const start = studyAt("distrust", 440),
    doubt = studyAt("distrust", 1640);
  assert(start.upper_lid_raiser_l > 0.62 && start.jaw_drop > 0.15);
  const listening = sampleScore(
    studies.distrust.score,
    1640,
    { outer_brow_raiser_r: 0.22 },
    1,
    1,
  ).pose;
  assert(
    listening.brow_lowerer_r > 0.23 && listening.outer_brow_raiser_l > 0.54,
  );
  assert(doubt.outer_brow_raiser_l > 0.54 && doubt.brow_lowerer_r > 0.25);
  assert(
    doubt.lid_tightener_r > 0.17 &&
      !doubt.jaw_drop &&
      !doubt.lip_corner_puller_l,
  );
  assert(studyAt("distrust", 2180).yaw < -7);
}
// In the pause study the smile grows with shut eyes, not on reopening.
assert.ok(studies.pause?.score);
const pauseAt = (t) => sampleScore(studies.pause.score, t, {}, 1, 1).pose;
assert.equal(pauseAt(500).eyes_closed_l, 1);
assert.equal(pauseAt(1400).eyes_closed_r, 1);
assert.ok((pauseAt(500).lip_corner_puller_l || 0) < 0.1);
assert.ok(pauseAt(1100).lip_corner_puller_l > 0.4);
assert.ok(!pauseAt(1900).eyes_closed_l);
assert.ok(pauseAt(3680).eyes_closed_l > 0.9);
assert.ok(pauseAt(3800).eyes_closed_l < 0.7);
assert.ok(pauseAt(4000).eyes_closed_l > 0.9);
assert.ok(pauseAt(4940).outer_brow_raiser_l > 0.55);
assert.ok(pauseAt(4940).lip_corner_puller_l > 0.5);
assert.ok((pauseAt(5200).lip_corner_puller_l || 0) < 0.2);
assert.ok(pauseAt(5200).upper_lid_raiser_l > 0.25);
assert.ok(pauseAt(5560).roll > 9);
assert.ok(pauseAt(6560).upper_lid_raiser_r > 0.25);
// A head turn must not drag the gaze away from the interlocutor.
const turn = readScore([[0, "turn_across", "gesture", 1, 200, 200, 400]]);
const looking = { yaw: 2, lx: -0.07, rx: -0.06 };
const turned = sampleScore(turn, 300, looking, 1, 1).pose;
assert.ok(turned.yaw < 0 && turned.lx > 0.28 && turned.rx > 0.28);
assert.deepEqual(sampleScore(turn, 300, looking, 2, 0).pose, looking);
assert.deepEqual(sampleScore(turn, 300, looking, 2, 1).pose, turned);
// Optical motion replaces automatic blinking, rather than stacking on it.
const take = {
  format: "gnm-motion-1",
  channels: ["roll", "gazeX", "lidL", "lidR", "smileL", "jaw"],
  frames: [
    [-8, 0.1, -1, 0.4, 0.2, 0],
    [12, 0.3, 0, 0.6, 0.6, 0.4],
  ],
};
const capture = readScore(take);
assert.ok(capture?.capture);
const background = { eyes_closed_r: 1, roll: 4, breath: 0.2 };
const sample = (t, gain = 1, mouth = true) =>
  sampleScore(capture, t, background, gain, 1, mouth).pose;
assert.equal(sample(20).roll, 2);
assert.equal(sample(20).lx, 0.2);
assert.equal(sample(20).eyes_closed_l, 0.5);
assert.equal(sample(20).eyes_closed_r, 0);
assert.equal(sample(20).upper_lid_raiser_r, 0.5);
assert.equal(sample(20).lip_corner_puller_l, 0.4);
assert.equal(sample(20).jaw_drop, 0.2);
assert.equal(sample(20, 1, false).jaw_drop, 0);
assert.equal(sample(20, 1, false).lip_corner_puller_l, 0.4);
assert.equal(sample(40, 2).roll, 12);
assert.equal(sample(40, 2).jaw_drop, 0.4);
assert.equal(sample(40, 2).lip_corner_puller_l, 1);
assert.deepEqual(sample(20, 0), background);
assert.deepEqual(sample(320), sample(40));
// Sideways pull plus stretch can expose the lower gum through a thin chin
// even after Stage caps the smile. Reserve room for the dominant motion.
const wide = readScore({
  ...take,
  channels: ["smileL", "smileR", "stretch", "shift"],
  frames: [
    [0, 0, 0.2, -0.15],
    [0.51, 0.49, 0.2, -0.15],
  ],
});
const broad = sampleScore(wide, 40, {}, 1, 1).pose;
assert.equal(broad.lip_stretcher_l, 0);
assert.equal(broad.mouth_right, 0);
assert.equal(broad.lip_corner_puller_l, 0.51);
assert.equal(sampleScore(wide, 0, {}, 1, 1).pose.mouth_right, 0.15);
for (const change of [
  { format: "gnm-motion-2" },
  { channels: ["__proto__"], frames: [[0], [1]] },
  {
    channels: ["jaw", "jaw"],
    frames: [
      [0, 0],
      [1, 1],
    ],
  },
  { frames: Array(751).fill(take.frames[0]) },
  { frames: [take.frames[0], []] },
  { frames: [take.frames[0], take.frames[1].with(0, 91)] },
  { frames: [take.frames[0], take.frames[1].with(4, NaN)] },
  { frames: [take.frames[0], take.frames[1].with(5, -0.5)] },
])
  assert.equal(readScore({ ...take, ...change }), undefined);
console.log("Overlapping score, masks, timing, blink and untrusted input OK");
