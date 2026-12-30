import assert from "node:assert/strict";
import { Director, settings } from "./src/attention.ts";
import { Reactions } from "./src/reactions.ts";
const opt = settings(new URLSearchParams("gaze=auto&micro=0"), null, false);
assert.equal(opt.mode, "auto");
assert.equal(
  settings(new URLSearchParams(), '{"offset":[99]}', false).offset[0],
  0,
);
const d = new Director("a");
let input = { phase: "thinking", epoch: 1 };
const frame = (t) => d.sample(t, opt, input);
frame(0);
assert.equal(frame(510).state, "reflect");
input = { phase: "listening", epoch: 2 };
assert.equal(frame(540).state, "contact");
assert.equal(frame(800).dx, 0);
d.object([0.3, 0.3, 0.6], 800, 500);
assert.ok(frame(1080).mix > 0.99);
assert.equal(frame(1490).mix, 0);
d.object([0.3, 0.3, 0.6], 1500, 10000);
frame(1600);
input.epoch++;
assert.equal(frame(1660).mix, 0);
const rx = new Reactions();
rx.begin(1, true);
const clock = { currentTime: 1.04, ended: false };
const plan = {
  turn: 1,
  segment: 0,
  utterance_id: "x",
  attitude: "attentive",
  intensity: 0.5,
  clipEnd: 3,
  accents: [{ start: 1, end: 1.8, attitude: "attentive", intensity: 0.5 }],
};
rx.play(plan, clock);
assert.equal(rx.gazeCue?.at, clock.currentTime);
input = { phase: "speaking", epoch: rx.gazeEpoch, cue: rx.gazeCue };
frame(2000);
assert.equal(frame(2220).state, "phrase");
clock.currentTime = 2.8;
input.cue = rx.gazeCue;
assert.equal(frame(2300).state, "contact");
// Realignment of an already played accent must not trigger a second glance.
input.cue = {
  ...input.cue,
  accents: [{ ...plan.accents[0], start: 2 }],
  at: 2.1,
  clipEnd: 4,
};
assert.equal(frame(2400).state, "contact");
const custom = { ...opt, effects: [false, true, true, false, true] };
assert.deepEqual(
  settings(new URLSearchParams(), JSON.stringify(custom), false).effects,
  custom.effects,
);
rx.clear();
rx.begin(2);
rx.play(plan, clock);
assert.equal(rx.gazeCue, undefined);
console.log("PASS gaze turn, cancellation, audio and object");
