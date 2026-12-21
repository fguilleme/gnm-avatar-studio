import assert from "node:assert/strict";
import { Motion, initial, conversation } from "./src/motion.ts";
import { Reactions, readPlan } from "./src/reactions.ts";
import { Speech } from "./src/speech.ts";
const rx = new Reactions(() => 0.33),
  motion = new Motion(() => 0.5),
  pose = conversation(initial, "listening");
function frame(t) {
  const o = motion.sample(pose, t, 0, 0, undefined, 1, true);
  rx.apply(o, pose, t, 1);
  return { ...o };
}
rx.arm();
for (let t = 0; t < 1400; t += 20) {
  rx.level(0.001, t);
  const o = frame(t);
  assert.equal(o.lip_corner_puller_l || 0, 0);
}
assert.equal(rx.active, false);
for (let t = 1400; t < 2100; t += 20) {
  rx.level(0.03, t);
  frame(t);
}
assert(rx.active);
rx.begin(3);
rx.sent(32000, true, 2100);
const msg = {
  turn: 3,
  revision: 1,
  phase: "listening",
  audio_end: 1,
  attitude: "concerned",
  gesture: "none",
  attack_ms: 180,
  hold_ms: 650,
  release_ms: 450,
  ttl_ms: 900,
  intensity: 0.6,
};
// Test the *composed* face with natural gains and no head movement. Modest
// decisions are common on the first useful partial, not just in the gallery.
function held(attitude, intensity, gain = 1, manual = {}) {
  const control = new Reactions(() => 0.5);
  control.settings.listen = gain;
  control.arm();
  control.begin(msg.turn);
  for (let t = 0; t <= 1000; t += 20) control.level(0.04, t);
  control.sent(32000, true, 1000);
  assert(control.receive({ ...msg, attitude, intensity }, 1000));
  const out = { ...manual };
  control.apply(out, { ...pose, weights: manual }, 1240, 0);
  return out;
}
// Former Expressive settings migrate, not custom combinations or new manual values.
{
  const saved = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const old = {
    listen: 1.3,
    speak: 1.3,
    frequency: 1.3,
    patience: 2100,
    enabled: false,
  };
  let value = old;
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: () => JSON.stringify(value) },
  });
  try {
    const c = new Reactions();
    c.configure("old");
    assert.deepEqual(c.settings, {
      ...old,
      listen: 1.75,
      speak: 1.55,
      frequency: 1.5,
    });
    const loud = held("concerned", 0.52, c.settings.listen);
    assert(
      loud.brow_lowerer_l > held("concerned", 0.52, 1.3).brow_lowerer_l * 1.15,
    );
    assert(!loud.lip_corner_puller_l && loud.inner_brow_raiser_l <= 1);
    assert(!held("surprised", 0.7, 2, { eyes_closed_l: 1 }).upper_lid_raiser_l);
    assert.equal(
      held("concerned", 0.52, 2, { brow_lowerer_l: 0.1 }).brow_lowerer_l,
      0.1,
    );
    for (const changes of [
      { speak: 1.15 },
      { version: 2 },
      { listen: 2, speak: 1.85 },
    ]) {
      value = { ...old, ...changes };
      c.configure("custom");
      assert.deepEqual(c.settings, {
        ...old,
        listen: value.listen,
        speak: value.speak,
      });
    }
    value = { listen: 2.1, speak: -1, frequency: 2 };
    c.configure("invalid");
    assert.deepEqual(c.settings, new Reactions().settings);
  } finally {
    if (saved) Object.defineProperty(globalThis, "localStorage", saved);
    else delete globalThis.localStorage;
  }
}
const worry = held("concerned", 0.38);
assert(worry.brow_lowerer_l > 0.36 && worry.lip_corner_depressor_r > 0.35);
assert(!worry.lip_corner_puller_l && !worry.roll);
assert(held("concerned", 0.7).brow_lowerer_l > worry.brow_lowerer_l);
assert(held("concerned", 0.1).brow_lowerer_l < 0.2);
assert(!held("concerned", 0.7, 0).brow_lowerer_l);
assert.equal(
  held("concerned", 0.7, 1, { brow_lowerer_l: 0.12 }).brow_lowerer_l,
  0.12,
);
const relief = held("relieved", 0.55),
  joy = held("happy", 0.51);
assert(relief.lip_corner_puller_l > 0.27 && relief.lip_corner_puller_l < 0.45);
assert(joy.lip_corner_puller_l > 0.58 && joy.cheek_raiser_l > 0.42);
assert(joy.lid_tightener_l > 0.15);
assert(!held("surprised", 0.7, 1, { eyes_closed_l: 1 }).upper_lid_raiser_l);
// Measure an actual reversal and a correction arriving mid-crossfade.
{
  const c = new Reactions(() => 0.5);
  c.begin(3, true);
  c.finish(0);
  const decide = (t, revision, attitude) =>
    assert(
      c.receive(
        { ...msg, audio_end: 0, phase: "thinking", revision, attitude },
        t,
      ),
    );
  const sample = (t) => {
    const o = {};
    c.apply(o, initial, t, 0);
    return [o.brow_lowerer_l || 0, o.lip_corner_puller_l || 0];
  };
  decide(0, 1, "concerned");
  const first = sample(300);
  decide(300, 2, "happy");
  assert.deepEqual(sample(300), first);
  const steps = Array.from({ length: 21 }, (_, i) => sample(300 + i * 20));
  const peak = Math.max(
    ...steps.slice(1).map((w, i) => Math.abs(w[1] - steps[i][1])),
  );
  console.log("crossfade peak smile change per 20ms", peak);
  assert(peak < 0.08 && steps[6][1] > 0.06 && steps[10][0] > 0.1);
  assert(steps[20][1] > 0.7);
  decide(700, 3, "concerned");
  const partial = sample(810);
  decide(810, 4, "attentive");
  assert.deepEqual(sample(810), partial);
}
assert(rx.receive(msg, 2100));
assert(!rx.receive(msg, 2110));
assert(!rx.receive({ ...msg, revision: 2, intensity: NaN }, 2120));
assert(frame(2320).brow_lowerer_l > 0.16);
assert.equal(frame(2330).lip_corner_puller_l || 0, 0);
assert(rx.receive({ ...msg, revision: 2, attitude: "relieved" }, 2350));
assert(frame(2630).lip_corner_puller_l > 0.03);
// After the normal transition, the *held* relief still carries some worry
// in the brows, but not the old downward pull on the lips.
const blended = frame(2790);
assert(blended.brow_lowerer_l > 0.08 && blended.brow_lowerer_l < 0.25);
assert(!blended.lip_corner_depressor_l && blended.lip_corner_puller_l > 0.28);
assert.equal(rx.secondary, "concerned");
assert(frame(3320).brow_lowerer_l < blended.brow_lowerer_l);
assert(!rx.receive({ ...msg, revision: 3 }, 3350));
rx.clear();
assert.equal(rx.secondary, "");
assert(!rx.receive({ ...msg, revision: 4 }, 3351));
// A correction or a loss supersedes warmth. A repeated partial cannot
// restart the secondary layer and extend a stale reading indefinitely.
{
  const c = new Reactions(() => 0.5);
  c.arm();
  c.begin(3);
  const decide = (t, revision, attitude, intensity = 0.6) => {
    for (let i = 3; i >= 0; i--) c.level(0.04, t - 20 * i);
    c.sent(6400, true, t);
    assert(
      c.receive(
        { ...msg, revision, attitude, intensity, audio_end: revision * 0.2 },
        t,
      ),
    );
  };
  const at = (t) => {
    const o = {};
    c.apply(o, initial, t, 1);
    return o;
  };
  decide(0, 1, "relieved");
  at(350);
  decide(400, 2, "happy");
  at(870);
  assert.equal(c.secondary, "relieved");
  decide(900, 3, "happy", 0.41);
  at(1120);
  assert.equal(c.secondary, "relieved");
  at(1640);
  assert.equal(c.secondary, "");
  decide(1660, 4, "concerned");
  const sad = at(2060);
  assert(!sad.lip_corner_puller_l && !sad.cheek_raiser_l && !c.secondary);
  decide(2070, 5, "attentive", 0.18);
  at(2460);
  assert.equal(c.secondary, "");
}
const clock = { currentTime: 0.3, ended: false };
const id = { turn: 5, segment: 2, utterance_id: "x" };
const expression = {
  ...id,
  attitude: "happy",
  intensity: 0.65,
  accents: [{ start: 0.75, end: 1.55, attitude: "curious", intensity: 0.6 }],
};
const plan = readPlan({ ...id, expression }, 2);
assert(plan);
{
  const c = new Reactions();
  c.begin(id.turn, true);
  const media = { currentTime: 0, ended: false };
  c.play(
    {
      ...plan,
      accents: [
        { start: 0.17, end: 0.24, attitude: "concerned", intensity: 0.7 },
        { start: 0.24, end: 1, attitude: "curious", intensity: 0.5 },
      ],
    },
    media,
  );
  const at = (sec) => {
    media.currentTime = sec;
    const o = {};
    c.apply(o, initial, 0, 1);
    return o.lip_corner_puller_l || 0;
  };
  const mid = at(0.239);
  assert(mid > 0.12 && Math.abs(mid - at(0.24)) < 0.01);
  assert.equal(at(0.6), 0);
  assert.equal(at(0.239), mid);
}
for (const bad of [
  { turn: 6 },
  { utterance_id: "zz" },
  { segment: 3 },
  { intensity: NaN },
  { accents: [{ ...expression.accents[0], end: 4 }] },
])
  assert(!readPlan({ ...id, expression: { ...expression, ...bad } }, 2));
rx.begin(5, true);
rx.play(plan, clock);
const face = () => {
  const o = {};
  rx.apply(o, conversation(initial, "speaking"), performance.now(), 0);
  return o;
};
const first = face();
assert(first.lip_corner_puller_l > 0.25);
rx.play(plan, clock);
assert.deepEqual(first, face());
clock.currentTime = 1.1;
assert(face().outer_brow_raiser_l > 0.2);
assert(face().cheek_raiser_l > 0.05);
assert.equal(rx.secondary, "happy");
assert(!face().roll);
clock.currentTime = 0.3;
assert.deepEqual(first, face());
assert.equal(rx.secondary, "");
const speech = new Speech();
for (const family of ["MBP", "FV", "OU"]) {
  speech.attach({
    version: 1,
    utterance_id: "x",
    spoken_text: "Papa prépare un bon petit plat",
    visemes: [{ start: 0, end: 0.6, family, weights: { jaw_drop: 0 } }],
  });
  speech.bind("x", clock);
  const o = face();
  speech.apply(o, true);
  assert.equal(o.lip_corner_puller_l, 0);
  assert.equal(o.jaw_drop, 0);
}
rx.clear();
assert(!face().lip_corner_puller_l);
rx.arm();
rx.level(0.06, 30);
frame(32);
assert.equal(rx.contact, 0);
rx.level(0, 400);
frame(402);
assert.equal(rx.contact, 0);
rx.begin(14);
for (let t = 420; t <= 1300; t += 20) rx.level(0.03, t);
rx.sent(6400, false, 1000);
rx.sent(32000, true, 1300);
assert(!rx.receive({ ...msg, turn: 14 }, 1320));
assert.match(rx.reason, /missing PCM/);
rx.finish(1450);
assert(
  !rx.receive({ ...msg, phase: "thinking", audio_end: 0, turn: 14 }, 2650),
);

// A single multi-label observation affects the pose even without a prior layer.
function horizon(nuance, reason = "current clause") {
  const c = new Reactions(() => 0.5);
  c.arm();
  c.begin(msg.turn);
  for (let t = 0; t <= 1000; t += 20) c.level(0.04, t);
  c.sent(32000, true, 1000);
  const ok = c.receive(
    { ...msg, engine: "Horizon", nuance, reason, labels: ["grief", "sadness"] },
    1000,
  );
  const out = {};
  c.apply(out, pose, 1250, 1);
  return { ok, c, out };
}
const fine = horizon("compassion");
assert(fine.ok);
assert.equal(fine.c.nuance, "compassion");
assert(fine.out.brow_lowerer_l !== horizon("").out.brow_lowerer_l);
assert(!fine.out.lip_corner_puller_l);
assert(!horizon("happy").ok);
assert(!horizon("compassion", "bad\nreason").ok);
fine.c.clear();
assert.equal(fine.c.nuance, "");

// A pause while the interpretation is uncertain is not agreement.
for (const reason of [
  "tentative current clause",
  "context inconclusive",
  "low confidence",
  "sentiment unavailable",
]) {
  const c = new Reactions(() => 0.5);
  c.arm();
  c.begin(msg.turn);
  for (let t = 0; t <= 1000; t += 20) c.level(t === 600 ? 0.12 : 0.025, t);
  c.sent(32000, true, 1000);
  assert(
    c.receive(
      {
        ...msg,
        attitude: "attentive",
        engine: "Horizon",
        reason,
        intensity: 0.18,
      },
      1000,
    ),
  );
  c.level(0, 1200);
  assert.equal(c.gesture, "none", reason);
}
