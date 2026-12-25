import assert from "node:assert/strict";
import { LiveVoice } from "./src/LiveVoice.ts";
import { PcmStream } from "./src/pcm.ts";
const output = [];
const ctx = {
  currentTime: 1,
  state: "running",
  createBuffer: (_, n, rate) => ({
    duration: n / rate,
    getChannelData: () => new Float32Array(n),
  }),
  createBufferSource() {
    return {
      connect() {},
      disconnect() {},
      stop() {
        this.stopped = true;
      },
      start(at) {
        output.push([at, this]);
      },
    };
  },
};
let done = 0,
  started = 0;
const voice = new LiveVoice(
  ctx,
  () => started++,
  () => done++,
  () => {},
);
const chunk = new Uint8Array(4800);
chunk.fill(2);
voice.push("a", chunk);
assert.equal(output.length, 1); // before any final alignment
voice.push("a", chunk);
assert(Math.abs(output[1][0] - output[0][0] - 0.1) < 1e-6);
ctx.currentTime = 1.6;
voice.push("a", chunk);
assert(Math.abs(voice.position("a") - 0.2) < 1e-6); // freeze over underrun
voice.complete();
assert.equal(done, 0);
for (const [, node] of output) node.onended();
assert.equal(done, 1);
voice.push("b", chunk);
voice.stop();
assert(output.at(-1)[1].stopped);
output.at(-1)[1].onended?.();
assert.equal(done, 1);
const wire = new PcmStream();
wire.push({
  utterance_id: "quote",
  offset: 0,
  segment: 0,
  sample_rate: 24000,
  pcm: "AQIDBA==",
});
voice.push("first", chunk);
voice.push("quote", wire.validated("quote", 0, 2 / 24000));
assert.equal(output.at(-1)[0], output.at(-2)[0] + 0.1);
assert.throws(() => wire.validated("quote", 0, 2 / 24000));
voice.stop();
console.log(
  "Live PCM: immediate schedule, gap clock, drained finish and abort OK",
);
// A provisional cue is available with the first measured mouth frames.
{
  const plans = [];
  const preview = new LiveVoice(
    ctx,
    () => {},
    () => {},
    (s, c, p) => plans.push(p),
  );
  const opening = {
    turn: 1,
    segment: 0,
    utterance_id: "opening",
    attitude: "sad",
    intensity: 0.5,
    accents: [],
  };
  const frames = [{ start: 0, end: 0.1, family: "REST", weights: {} }];
  preview.push("opening", chunk, opening);
  preview.preview("opening", frames);
  assert.equal(plans.length, 0);
  await new Promise((resolve) => setTimeout(resolve, 130));
  assert.equal(plans[0], opening);
  const final = {
    ...opening,
    accents: [{ start: 0, end: 0.1, attitude: "sad", intensity: 0.5 }],
  };
  preview.align(
    { utterance_id: "opening", visemes: frames, version: 1 },
    final,
  );
  assert.deepEqual(plans, [opening, final]);
  preview.stop();
  preview.preview("opening", frames);
  assert.equal(plans.length, 2);
}
