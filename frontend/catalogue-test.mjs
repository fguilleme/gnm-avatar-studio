import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  faceContexts,
  faceNames,
  faces,
  gestureContexts,
  gestureNames,
  gestures,
} from "./src/expressions.ts";
import { conversation, initial, Motion } from "./src/motion.ts";
import { Reactions } from "./src/reactions.ts";

const channels = new Set(
  JSON.parse(
    readFileSync(new URL("../backend/channels.json", import.meta.url), "utf8"),
  ),
);
const motionChannels = new Set([
  "yaw",
  "pitch",
  "roll",
  "lx",
  "ly",
  "rx",
  "ry",
  "breath",
]);
const limits = new Map([
  ["yaw", [-12, 12]],
  ["pitch", [-8, 8]],
  ["roll", [-8, 8]],
  ["lx", [-1, 1]],
  ["ly", [-1, 1]],
  ["rx", [-1, 1]],
  ["ry", [-1, 1]],
  ["breath", [-1, 1]],
]);

// The prompt's labels are kept verbatim as snake_case demo identifiers.
const expectedFaces = [
  "neutral",
  "living",
  "attentive",
  "curious",
  "thoughtful",
  "hesitant",
  "confused",
  "skeptical",
  "one_brow",
  "happy",
  "amused",
  "restrained",
  "asymmetrical",
  "admiring",
  "tender",
  "proud",
  "disappointed",
  "relieved",
  "visual_laugh",
  "sad",
  "concerned",
  "compassion",
  "surprised",
  "afraid",
  "embarrassed",
  "awkward",
  "annoyed",
  "frustrated",
  "controlled_anger",
  "disgust",
  "ironic",
  "exasperated",
  "bored",
];

const expectedGestures = [
  "none",
  "blink_simple",
  "blink_double",
  "slow_blink",
  "partial_blink",
  "asymmetric_blink",
  "squint",
  "microsaccade_side",
  "microsaccade_up",
  "microsaccade_down",
  "eye_contact",
  "head_anticipation",
  "lip_pinch",
  "lip_tuck",
  "lip_preparation",
  "inhale",
  "release",
  "nod",
  "single_nod",
  "double_nod",
  "head_tilt",
  "tilt",
  "recoil",
  "lean",
  "straighten",
  "breath",
  "weight_shift",
];

assert.deepEqual(faceNames, expectedFaces);
assert.deepEqual(gestureNames, expectedGestures);
assert.deepEqual(Object.keys(faces), expectedFaces);
assert.deepEqual(Object.keys(gestures), expectedGestures);
for (const s of ["l", "r"]) {
  assert(faces.attentive["inner_brow_raiser_" + s] >= 0.22);
  assert(faces.attentive["upper_lid_raiser_" + s] >= 0.19);
  assert(!faces.attentive["lip_corner_puller_" + s]);
  for (const channel of ["lip_corner_puller_", "cheek_raiser_"]) {
    assert(faces.happy[channel + s] > faces.relieved[channel + s]);
    assert(!faces.concerned[channel + s]);
  }
}
assert.deepEqual(gestures.slow_blink, {
  eyes_closed_l: 1,
  eyes_closed_r: 1,
});
assert.deepEqual(gestures.head_tilt, { roll: 4 });
assert.deepEqual(gestures.nod, { pitch: -3.2 });
assert.deepEqual(gestures.recoil, {
  pitch: 3,
  upper_lid_raiser_l: 0.65,
  upper_lid_raiser_r: 0.65,
  outer_brow_raiser_l: 0.6,
  outer_brow_raiser_r: 0.6,
  inner_brow_raiser_l: 0.52,
  inner_brow_raiser_r: 0.52,
  jaw_drop: 0.16,
});

function signature(value) {
  return JSON.stringify(
    Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .filter(([, v]) => v !== 0),
  );
}

function checkCatalogue(table, names, contexts, kind) {
  const signatures = new Set();
  for (const name of names) {
    assert.equal(typeof contexts[name], "string", `${kind} context: ${name}`);
    assert(contexts[name].length > 12, `${kind} context: ${name}`);
    const value = table[name];
    assert(value && typeof value === "object", `${kind}: ${name}`);
    const keys = Object.keys(value);
    if (name !== "neutral" && name !== "none")
      assert(keys.length > 0, `${kind} signature: ${name}`);
    for (const key of keys) {
      assert(
        channels.has(key) || motionChannels.has(key),
        `${kind} channel: ${name}.${key}`,
      );
      const n = value[key];
      assert(Number.isFinite(n), `${kind} finite: ${name}.${key}`);
      if (channels.has(key))
        assert(n >= 0 && n <= 1, `${kind} bound: ${name}.${key}`);
      else {
        const [lo, hi] = limits.get(key);
        assert(n >= lo && n <= hi, `${kind} motion bound: ${name}.${key}`);
      }
    }
    assert(!signatures.has(signature(value)), `${kind} duplicate: ${name}`);
    signatures.add(signature(value));
  }
}

checkCatalogue(faces, faceNames, faceContexts, "face");
checkCatalogue(gestures, gestureNames, gestureContexts, "gesture");

for (const [gesture, duration, key] of [
  ["blink_double", 480, "eyes_closed_l"],
  ["double_nod", 840, "pitch"],
  ["head_anticipation", 620, "pitch"],
]) {
  const control = new Reactions(() => 0.5);
  control.begin(1, true);
  control.finish(0);
  assert(
    control.receive(
      {
        turn: 1,
        revision: 1,
        phase: "thinking",
        audio_end: 0,
        attitude: "neutral",
        gesture,
        attack_ms: 180,
        hold_ms: 500,
        release_ms: 450,
        ttl_ms: 900,
        intensity: 0,
      },
      0,
    ),
  );
  const sample = (t) => {
    const weights = {};
    control.apply(weights, initial, t, 1);
    return Math.abs(weights[key] || 0);
  };
  if (gesture === "head_anticipation") {
    assert.equal(sample(60), 0);
    assert(sample(200) > 0);
  } else {
    assert(sample(duration * 0.25) > 0.5);
    assert(sample(duration * 0.5) < 0.01);
    assert(sample(duration * 0.75) > 0.4);
    assert.equal(sample(duration), 0);
  }
}

// Exercise every face/gesture through the existing reaction and motion APIs.
const rx = new Reactions(() => 0.5);
const motion = new Motion(() => 0.5);
const pose = conversation(initial, "thinking");
rx.arm();
rx.begin(7);
rx.finish(0);
let t = 1000;
let revision = 0;
for (const attitude of faceNames) {
  for (const gesture of gestureNames) {
    revision++;
    rx.finish(t - 1);
    assert(
      rx.receive(
        {
          turn: 7,
          revision,
          phase: "thinking",
          audio_end: 0,
          attitude,
          gesture,
          attack_ms: 180,
          hold_ms: 500,
          release_ms: 450,
          ttl_ms: 900,
          intensity: 0.72,
        },
        t,
      ),
      `${attitude}/${gesture} rejected`,
    );
    const output = motion.sample(pose, t);
    rx.apply(output, pose, t, 1);
    for (const [key, value] of Object.entries(output))
      assert(Number.isFinite(value), `${attitude}/${gesture} sample ${key}`);
    t += 2000;
  }
}

console.log(
  `catalogue ok: ${faceNames.length} faces, ${gestureNames.length} gestures`,
);
