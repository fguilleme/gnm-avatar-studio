import assert from "node:assert/strict";

// Processing times: never retain websocket bodies, do not reset on the microphone rearm.
import { TurnTiming } from "./src/turnTiming.ts";
const timer = new TurnTiming();
timer.event("user.speech.started", {}, 100);
timer.received("user.speech.started", {}, 180);
assert.equal(timer.rows[0].at, 100);
timer.event("transcription.partial", {text:"private"}, 700);
timer.event("user.speech.ended", {quiet_ms:1300}, 3100);
timer.received("user.speech.ended", {}, 3200);
timer.received("transcription.completed", {asr:"Vulkan",elapsed_ms:401, queue_ms:10,text:"private"}, 3520);
timer.event("assistant.response.started",{model_first_ms:350,model_at_ms:-610, draft_status:"reused"},3530);
timer.event("assistant.audio.ready",{tts_ms:420, align_ms:22},4100);
timer.event("playing",{},4110);
timer.event("playing",{},5100);
assert.equal(timer.delay,1010);
assert.equal(timer.voiceDelay,2310);
assert.equal(timer.rows.find(r=>r.label==="Model call").at,2490);
assert.equal(timer.rows.find(r=>r.label==="First token").ms,350);
assert.equal(timer.rows.find(r=>r.label==="First audio").at,4100);
assert.equal(timer.rows.find(r=>r.label==="Whisper").ms,401);
assert.equal(timer.draft,"reused");
assert.equal(timer.engine,"Vulkan");
const checkLabel=new TurnTiming();
checkLabel.event("user.speech.started");
checkLabel.event("transcription.completed",{asr:"Large v3 · Vulkan"});
assert.equal(checkLabel.engine,"Large v3 · Vulkan");
timer.event("done",{},6110);
assert.equal(timer.rows.find(r=>r.label==="Finished").ms,2000);
assert.equal(timer.rows.find(r=>r.label==="First audio").ms,570);
assert.ok(!JSON.stringify(timer).includes("private"));
timer.event("user.message",{text:"private"},6000);
assert.equal(timer.delay,undefined);
assert.equal(timer.rows.length,1);
assert.equal(timer.voiceDelay,undefined);
timer.event("interrupt",{},6100);
timer.event("playing",{},6200);
assert.equal(timer.delay,undefined);
timer.event("avatar.select");assert.equal(timer.rows.length,0);

import { Speech } from "./src/speech.ts";
const s = new Speech(),
  clock = { currentTime: 0.15, ended: false };
const track = {
  version: 1,
  utterance_id: "x",
  visemes: [
    { family: "A", start: 0, end: 0.1, weights: { jaw_drop: 0.42 } },
    {
      family: "MBP",
      start: 0.1,
      end: 0.17,
      weights: { jaw_drop: 0, lip_pressor_l: 0.32 },
    },
    {
      family: "OU",
      start: 0.17,
      end: 0.3,
      weights: { jaw_drop: 0.1, lip_pucker_l: 0.5 },
    },
  ],
};
s.bind("x", clock);
s.attach(track);
const at = (t) => {
  clock.currentTime = t;
  const v = { jaw_drop: 0.54, lip_corner_puller_l: 0.65, eyes_closed_l: 0.7 };
  s.apply(v);
  assert.equal(v.eyes_closed_l, 0.7);
  return v;
};
assert.equal(at(0.137).jaw_drop, 0);
assert(at(0.137).lip_pressor_l > 0.25);
assert.equal(at(0.137).lip_corner_puller_l, 0);
assert(at(0.166).lip_pucker_l > 0);
assert(at(0.26).lip_pucker_l > 0.4);
assert(at(0.04).jaw_drop > 0.39);
const frame = at(0.08);
at(0.29);
assert.deepEqual(at(0.08), frame);
assert.throws(() =>
  s.attach({
    ...track,
    visemes: [{ family: "A", start: 0, end: 1, weights: { eyes_closed_l: 1 } }],
  }),
);
clock.ended = true;
assert.equal(at(0.137).jaw_drop, 0.54);
// A short French initial P can be visible for just one refresh at 60 Hz.
clock.ended = false;
s.attach({
  ...track,
  visemes: [
    { family: "REST", start: 0, end: 3.59, weights: {} },
    { ...track.visemes[1], start: 3.59, end: 3.6125 },
    { ...track.visemes[0], start: 3.6125, end: 3.683 },
  ],
});
assert.equal(at(3.610564).jaw_drop, 0);
assert(at(3.610564).lip_pressor_l > 0.29);
// A real voiced phrase should move the head without idle animation.
import { Motion, initial, conversation } from "./src/motion.ts";
// The listener holds eye contact and a closed smile. Thought looks aside,
// then meets the speaker again even if inference takes several seconds.
{
  const m = new Motion(() => 0.5);
  const listen = conversation(initial, "listening"),
    think = conversation(listen, "thinking");
  const samples = (pose, start, count) =>
    Array.from({ length: count }, (_, i) => ({
      ...m.sample(pose, start + i * 16),
    }));
  samples(initial, 0, 50);
  const a = samples(listen, 800, 100);
  assert(
    a[70].lip_corner_puller_l > 0.16 && a[70].outer_brow_raiser_r > 0.09,
    "attentive closed smile and brows",
  );
  assert(
    Math.abs(a[70].roll) > 2 && Math.abs(a[70].lx) < 0.09 && !a[70].jaw_drop,
  );
  const b = samples(think, 2400, 180);
  assert(
    b[40].ly > 0.13 && Math.abs(b[40].lx) > 0.17 && Math.abs(b[40].yaw) > 2.5,
    "thought glance",
  );
  assert(b[40].brow_lowerer_l > 0.28 && b[40].lip_pressor_r > 0.04);
  assert(
    Math.abs(b[155].lx) < 0.08 && Math.abs(b[155].ly) < 0.08,
    "return to speaker",
  );
  const frames = [...a, ...b];
  for (const [i, v] of frames.entries()) {
    const prev = frames[i - 1];
    if (prev)
      assert(
        Math.abs(prev.roll - v.roll) < 0.5 && Math.abs(prev.lx - v.lx) < 0.1,
        "continuous movement",
      );
    assert.equal(v.lx, v.rx);
    assert.equal(v.ly, v.ry);
  }
  const off = samples(conversation(think, "idle"), 5280, 80).at(-1);
  assert(!off.lip_pressor_r && !off.brow_lowerer_l && Math.abs(off.roll) < 1.2);
}
// Don't restart an ongoing smile when the microphone picks up speech.
for (const wait of [960, 4000]) {
  const motion = new Motion(() => 0.5);
  const ready = conversation(initial, "listening");
  const heard = conversation(ready, "listening", true);
  const samples = Array.from({ length: 500 }, (_, i) => {
    const t = i * 16;
    return {
      ...motion.sample(t < wait ? ready : heard, t, 0, 0, undefined, 0),
    };
  });
  const onset = wait / 16;
  if (wait === 960)
    assert(samples[onset + 10].lip_corner_puller_l > 0.22, "no smile dip");
  else assert(samples[onset - 1].lip_corner_puller_l < 0.1, "no fixed grin");
  assert(samples[onset + 48].lip_corner_puller_l > 0.2);
  assert(samples.at(-1).lip_corner_puller_l < 0.1);
  assert(
    samples.every((s) => Math.abs(s.roll) < 1),
    "disable listening tilt",
  );
}
const lab = { ...initial, state: "speaking", idle: false, transition: 0 };
const motor = new Motion(() => 0.5);
const phrase = {
  version: 1,
  utterance_id: "x",
  waveform: [0, 0, 0.2, 0.3, 0.2, 0.7, 1, 0.6, 0.3, 0.2, 0.3, 0, 0, 0],
  visemes: [
    { family: "REST", start: 0, end: 0.2, weights: {} },
    { family: "E", start: 0.2, end: 0.46, weights: { jaw_drop: 0.22 } },
    { family: "A", start: 0.46, end: 0.83, weights: { jaw_drop: 0.42 } },
    { family: "OU", start: 0.83, end: 1.1, weights: { lip_pucker_l: 0.5 } },
    { family: "REST", start: 1.1, end: 1.4, weights: {} },
  ],
};
s.attach(phrase);
let now = 0;
function poseAt(t, pose = lab) {
  clock.currentTime = t;
  const v = motor.sample(pose, (now += 16), 0, 0, s.head);
  s.apply(v);
  return { ...v };
}
const spoken = Array.from({ length: 141 }, (_, i) => poseAt(i / 100));
for (const key of ["yaw", "pitch", "roll"]) {
  const values = spoken.map((x) => x[key]);
  assert(Math.max(...values) - Math.min(...values) > 1.2, `no speech ${key}`);
  assert(Math.max(...values.map(Math.abs)) < 8);
  assert(values.every((v, i) => !i || Math.abs(v - values[i - 1]) < 0.6));
  assert.equal(values.at(-1), 0);
}
assert.equal(poseAt(0.6).pitch, spoken[60].pitch);
assert.equal(poseAt(0.6).yaw, spoken[60].yaw);
assert.equal(poseAt(0.6).jaw_drop, 0.42);
assert.equal(poseAt(0.6).lx, poseAt(0.6).rx);
s.settings.head = 0;
assert.equal(poseAt(0.6).yaw, 0);
s.settings.head = 1;
const peak = poseAt(0.6);
s.stop();
const released = poseAt(0.6);
assert(
  Math.abs(released.yaw) < Math.abs(peak.yaw) && Math.abs(released.yaw) > 0,
);
for (let i = 0; i < 50; i++) poseAt(0.6);
assert(Math.abs(poseAt(0.6).yaw) < 0.01);
// A question lifts the brow before the head settles. Manual overrides win.
s.bind("x", clock);
s.attach({ ...phrase, spoken_text: "Vraiment ?" });
const asking = poseAt(0.47);
assert(asking.outer_brow_raiser_l > 0.045);
assert.equal(
  poseAt(0.47, { ...lab, weights: { outer_brow_raiser_l: 0 } })
    .outer_brow_raiser_l,
  0,
);
assert(asking.roll !== spoken[47].roll);
s.attach({ ...phrase, waveform: phrase.waveform.map(() => 0) });
assert.equal(poseAt(0.6).yaw, 0);
// The last breath is shorter than a phrase break on many Qwen clips.
s.attach({
  ...phrase,
  visemes: [
    ...phrase.visemes.slice(0, -1),
    { ...phrase.visemes.at(-1), end: 1.28 },
  ],
});
assert(Math.abs(poseAt(0.6).yaw) > 1.5);
// PCM delivery must be contiguous, per utterance and byte-identical to alignment.
import { PcmStream } from "./src/pcm.ts";
const wire = new PcmStream();
const packet = {
  utterance_id: "first",
  segment: 0,
  offset: 0,
  pcm: "AQID",
  sample_rate: 24000,
};
wire.push(packet);
assert.throws(() => wire.push({ ...packet, offset: 4 }));
assert.throws(() => wire.push({ ...packet, utterance_id: "other", offset: 3 }));
assert.throws(() => wire.wav("first", 0, 2 / 24000));
wire.push({ ...packet, offset: 3, pcm: "BA==" });
const wav = new Uint8Array(await wire.wav("first", 0, 2 / 24000).arrayBuffer());
assert.equal(new DataView(wav.buffer).getUint32(24, true), 24000);
assert.deepEqual([...wav.slice(44)], [1, 2, 3, 4]);
assert.throws(() => wire.wav("first", 0, 2 / 24000));
wire.reset();
assert.throws(() => wire.push({ ...packet, segment: 1 }));
wire.push(packet);
assert.throws(() => wire.discard("stale", 0, false));
wire.discard("first", 0, false);
wire.push({ ...packet, utterance_id: "second" });
wire.discard("second", 0, true);
wire.push({ ...packet, segment: 1, utterance_id: "next", pcm: "AQIDBA==" });
assert.equal(wire.wav("next", 1, 2 / 24000).size, 48);
// A local gate keeps quiet audio private, includes the initial consonant,
// tolerates pauses and latches closed until the whole answer has played.
const { VoiceGate } = await import("./src/handsfree.ts");
const gate = new VoiceGate();
const block = (level = 0) => new Int16Array(3200).fill(level).buffer;
for (let i = 0; i < 350; i++) assert.equal(gate.feed(block(15)).kind, "wait");
const click = new Int16Array(3200);
click[0] = 32767;
assert.equal(gate.feed(click.buffer).kind, "wait");
const onset = gate.feed(block(1500));
assert.equal(onset.kind, "start");
assert.equal(onset.frames.length, 3);
for (let i = 0; i < 5; i++) assert.equal(gate.feed(block()).kind, "voice");
assert.equal(gate.feed(block(950)).kind, "voice");
for (let i = 0; i < 6; i++) assert.equal(gate.feed(block()).kind, "voice");
const final = gate.feed(block());
assert.equal(final.kind, "end");
const bytes = new DataView(await final.wav.arrayBuffer());
assert.equal(bytes.getUint32(24, true), 16000);
assert.equal(bytes.getUint32(40, true), 16 * 6400);
assert.equal(bytes.getInt16(44 + 2 * 6400, true), 1500);
for (let i = 0; i < 50; i++) assert.equal(gate.feed(block(3500)).kind, "wait");
gate.resume();
assert.equal(gate.feed(block(500)).kind, "start");
let count = 1;
while (count < 320 && gate.feed(block(1200)).kind !== "end") count++;
assert(count < 300 && count > 200);
