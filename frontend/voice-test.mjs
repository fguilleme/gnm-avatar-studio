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

const web = new TurnTiming();
web.event("user.message", {}, 100);
web.received("assistant.web.started", {kind_of_search:"search"}, 120);
web.received("assistant.web.sources", {sources:[{url:"private"}]}, 470);
assert.equal(web.rows.find(r=>r.label==="Web sources")?.ms, 350);
assert.ok(!JSON.stringify(web).includes("private"));
web.event("user.speech.started", {}, 500);
web.received("assistant.web.unavailable", {message:"private"}, 510);
assert.equal(web.rows.at(-1).label, "Web not run");
assert.ok(!web.rows.some(r=>r.label==="Web search"));
web.event("user.message", {}, 550);
web.received("assistant.web.started", {}, 570);
web.received("assistant.web.unavailable", {}, 600);
assert.equal(web.rows.at(-1).label, "No sources");
assert.equal(web.rows.at(-1).ms, 30);
web.event("interrupt", {}, 650);
web.received("assistant.web.sources", {}, 690);
assert.equal(web.rows.at(-1).label, "Stopped");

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
// A constant expression should not flicker at contact boundaries or flash
// back to full strength on the short vowel between two protected sounds.
{
  const smile = new Speech();
  const [a, stop, ou] = track.visemes;
  const fv = { family: "FV", weights: { lip_suck_lb: 0.29, jaw_drop: 0.06 } };
  const visemes = [
    { ...a, start: 0, end: 0.2 },
    { ...ou, start: 0.2, end: 0.31 },
    { ...a, start: 0.31, end: 0.37 },
    { ...fv, start: 0.37, end: 0.45 },
    { ...a, start: 0.45, end: 0.49 },
    { ...stop, start: 0.49, end: 0.56 },
    { ...a, start: 0.56, end: 0.8 },
  ];
  smile.attach({ ...track, visemes });
  smile.bind("x", clock);
  function corners(t) {
    clock.currentTime = t;
    const o = { lip_corner_puller_l: 0.54, lip_corner_depressor_r: 0.35 };
    smile.apply(o, true);
    return [o.lip_corner_puller_l, o.lip_corner_depressor_r];
  }
  for (const { start } of visemes.slice(1)) {
    const left = corners(start - 0.0005),
      right = corners(start + 0.0005);
    assert(
      left.every((x, i) => Math.abs(x - right[i]) < 0.005),
      `snap at ${start}`,
    );
  }
  for (const t of [0.23, 0.38, 0.49, 0.55])
    assert.deepEqual(corners(t), [0, 0]);
  assert(corners(0.34)[0] < 0.06 && corners(0.47)[0] < 0.06);
  assert(corners(0.15)[0] > 0 && corners(0.15)[0] < corners(0.1)[0]);
  assert.deepEqual(corners(0.7), corners(0.1));
  assert(corners(0.1)[0] > 0.15);
}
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
// The same provisional punctuation is not equally convincing on a short
// opening, an unfinished clause and a request that covers the last word.
function fastTurn(n = 18, patience = 1300) {
  const mic = new VoiceGate();
  mic.fast = true;
  mic.patience = patience;
  for (let i = 0; i < n; i++) mic.feed(block(1200));
  return mic;
}
function silenceUntilEnd(mic) {
  for (let i = 1; i < 15; i++) {
    if (mic.feed(block()).kind === "end") return i * 200;
  }
  assert.fail("no end of turn");
}
assert.equal(silenceUntilEnd(fastTurn()), 1200);
const question = "« De quelle couleur est la voiture ? »";
const fineBlock = (level = 0) => new Int16Array(640).fill(level).buffer;
function fineTurn() {
  const mic = new VoiceGate(40);
  mic.fast = true;
  for (let i = 0; i < 20; i++) assert.equal(mic.feed(fineBlock()).kind, "wait");
  for (let i = 0; i < 90; i++) {
    const result = mic.feed(fineBlock(1200));
    if (i === 0) assert.equal(result.kind, "wait");
    if (result.kind === "start") assert.equal(result.frames.length, 15);
  }
  return mic;
}
for (const [words, score, delay] of [
  [question, 0.94, 520],
  [question, 0.4, 640],
  ["Je réfléchis, euh !", 0.99, 1040],
]) {
  const mic = fineTurn();
  mic.preview(words, 4);
  for (let ms = 40; ms <= delay; ms += 40) {
    if (ms === 520) mic.hint(score, 4.48);
    const result = mic.feed(fineBlock());
    if (ms < delay) assert.equal(result.kind, "voice");
    else {
      assert.equal(result.kind, "end");
      assert.equal(result.wav.size, 44 + (4000 + delay) * 32);
    }
  }
}
// A spoken alternative is a complete short question only with both choices,
// a fresh pause transcript and enough voice. Keep a longer guard than direct WH.
for (const [words, delay] of [
  ["Tu préfères le rouge ou le bleu ?", 720],
  ["Vous prenez le train ou bien le bus ?", 720],
  ["Tu préfères le rouge ou bien ?", 1040],
  ["Tu préfères le rouge ou le ?", 1040],
  ["Tu préfères le rouge ou euh ?", 1040],
  ["Tu préfères le rouge ou le bleu.", 1040],
  ["Tu as vu la rue ?", 1040],
]) {
  const mic = new VoiceGate(40);
  mic.fast = true;
  for (let i = 0; i < 38; i++) mic.feed(fineBlock(1250));
  for (let ms = 40; ms <= delay; ms += 40) {
    if (ms === 400) mic.preview(words, 1.64);
    assert.equal(mic.feed(fineBlock()).kind, ms === delay ? "end" : "voice");
  }
}
for (const [frames, coverage, patience] of [
  [36, 0.12, 1300],
  [40, 0, 1300],
  [40, 0.12, 2100],
]) {
  const mic = new VoiceGate(40);
  mic.fast = true;
  mic.patience = patience;
  for (let i = 0; i < frames; i++) mic.feed(fineBlock(1250));
  for (let i = 0; i < 24; i++) {
    if (i === 8)
      mic.preview(
        "Vous préférez la mer ou la montagne ?",
        frames * 0.04 + coverage,
      );
    assert.equal(mic.feed(fineBlock()).kind, "voice");
  }
}
const resumed = fineTurn();
resumed.preview(question, 4);
for (let i = 0; i < 12; i++) resumed.feed(fineBlock());
resumed.feed(fineBlock(1200));
resumed.hint(0.99, 4.48);
resumed.preview(question, 4.52);
for (let i = 0; i < 15; i++) assert.equal(resumed.feed(fineBlock()).kind, "voice");
assert.equal(resumed.feed(fineBlock()).kind, "end");
const finePatient = fineTurn();
finePatient.patience = 2100;
finePatient.preview(question, 4);
for (let i = 0; i < 52; i++) {
  if (i === 12) finePatient.hint(1, 4.48);
  assert.equal(finePatient.feed(fineBlock()).kind, "voice");
}
assert.equal(finePatient.feed(fineBlock()).kind, "end");
finePatient.resume();
finePatient.patience = 1300;
for (let i = 0; i < 40; i++) finePatient.feed(fineBlock(1100));
finePatient.preview("Tu as vu la rue ?", 1.6);
for (let i = 0; i < 24; i++) {
  if (i === 12) finePatient.hint(1, 2.08);
  assert.equal(finePatient.feed(fineBlock()).kind, "voice");
}
assert.equal(finePatient.feed(fineBlock(1100)).kind, "voice");
for (const [words, end, ms] of [
  [question, 3.6, 800],
  [question, 2.8, 1200],
  ["Je voudrais savoir si…", 3.6, 1200],
  ["Je ne sais pas encore mais.", 3.6, 1200],
  ["C'est ce que je voulais dire.", 3.6, 800],
  ["Je réfléchis, euh !", 3.6, 1200],
]) {
  const mic = fastTurn();
  mic.preview(words, end);
  assert.equal(silenceUntilEnd(mic), ms, words);
}
const patient = fastTurn(18, 2100);
patient.preview(question, 3.6);
assert.equal(silenceUntilEnd(patient), 2200);
const direct = fastTurn(9);
direct.preview("Quelle heure est-il ?", 1.8);
assert.equal(silenceUntilEnd(direct), 800);
const unfinished = fastTurn(9);
unfinished.preview("Est-ce que tu peux me dire si ?", 1.8);
assert.equal(silenceUntilEnd(unfinished), 1200);
const hesitant = fastTurn(8);
hesitant.preview("Tu as vu la rue ?", 1.6);
for (let i = 0; i < 4; i++) assert.equal(hesitant.feed(block()).kind, "voice");
assert.equal(hesitant.feed(block(1400)).kind, "voice");
assert.equal(silenceUntilEnd(hesitant), 1200);
const revision = fastTurn();
revision.preview(question, 3.6);
revision.feed(block());
revision.preview("De quelle couleur est la voiture et", 3.8);
revision.preview(question, 3.6);
assert.equal(silenceUntilEnd(revision), 1000);
revision.resume();
for (let i = 0; i < 18; i++) revision.feed(block(1200));
assert.equal(silenceUntilEnd(revision), 1200);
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
// A delayed, attenuated loudspeaker must not start another turn. User onset
// crosses a block boundary and must reach the preview and WAV exactly once.
const { BargeIn } = await import("./src/bargeIn.ts");
const monitor = new BargeIn();
const tone = (hz, amp, at = 0) => Int16Array.from({ length: 3200 }, (_, i) =>
  i < at ? 0 : Math.round(amp * Math.sin(2 * Math.PI * hz * i / 16000)));
const silent = tone(0, 0);
const playback = tone(385, 9000);
for (let round = 0; round < 2; round++) {
  monitor.reset();
  const delayed = new Int16Array(3200);
  for (let i=0;i<5;i++) {
    for (let j=0;j<3200;j++) delayed[j] = !i && j<1123 ? 0 : -playback[(j+3200-1123)%3200]/2;
    assert.equal(monitor.feed(delayed, playback), null);
  }
  assert.equal(monitor.feed(click,silent), null);
  const first=tone(241,5000,1600);
  assert.equal(monitor.feed(first,playback),null);
  const second=tone(243,5500);
  const kept=monitor.feed(second,playback);
  assert.equal(kept.length,2);
  assert.deepEqual(new Int16Array(kept[0]),first);
  assert.deepEqual(new Int16Array(kept[1]),second);
  gate.resume();
  const start=gate.takeOver(kept);
  assert.equal(start.kind,"start");
  assert.deepEqual(start.frames,kept);
  for(let i=0;i<6;i++)assert.equal(gate.feed(block()).kind,"voice");
  const wav=await gate.feed(block()).wav.arrayBuffer();
  assert.equal(wav.byteLength,44+9*6400);
  assert.deepEqual(new Int16Array(wav,44,3200),first);
}
console.log("Barge-in: echo rejected, onset preserved, two turns OK");
// A short interruption can reach threshold and finish within the same block.
monitor.reset();
assert.equal(monitor.feed(tone(241, 4000), silent), null);
const shortEnd = tone(241, 4000);
shortEnd.fill(0, 1280);
assert.ok(monitor.feed(shortEnd, silent));
