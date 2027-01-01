import assert from "node:assert/strict";
import { VoiceGate } from "./src/handsfree.ts";
const frame = (v = 0) => new Int16Array(640).fill(v).buffer;
function session() {
  const g = new VoiceGate(40, true);
  g.fast = true;
  for (let i = 0; i < 50; i++) g.feed(frame(2200));
  return g;
}
function tail(g, start, end) {
  for (let i = start; i <= end; i += 40) {
    const d = g.feed(frame());
    if (d.kind === "end") return i;
  }
  return 0;
}
for (const text of [
  "",
  "Euh...",
  "Fais-moi un bisou !",
  "What is the?",
  "Bonjour.",
  "Vous voulez du café ou du thé ?",
  "What is your name? And...",
]) {
  const g = session();
  g.preview("What is", 1);
  tail(g, 40, 480);
  g.hint(0.99, 2.48);
  if (text) g.preview(text, 2.24);
  assert.equal(tail(g, 520, 1520), 0, text);
  assert.equal(
    tail(g, 1560, 2000),
    !text || text.endsWith("...") ? 2000 : 1680,
  );
}
function candidate() {
  const g = session();
  g.preview("What is your", 1);
  tail(g, 40, 480);
  g.hint(0.99, 2.48);
  g.preview("What is your name?", 2.24);
  return g;
}
// Even perfect punctuation and a strong model vote cannot rule out a correction.
assert.equal(tail(candidate(), 520, 1520), 0);
function cadence(ending) {
  const gate = session();
  gate.preview("Merci", 1.8);
  for (const v of [4200, 3500, 2300, 800]) gate.feed(frame(v));
  tail(gate, 40, 480);
  gate.preview(ending, 2.52);
  return gate;
}
assert.equal(tail(cadence("Merci beaucoup."), 520, 2000), 1560);
for (const s of [
  "Merci mais...",
  "Merci pour",
  "Merci pour le.",
  "Merci de sourire.",
  "Autre phrase.",
])
  assert.equal(tail(cadence(s), 520, 1560), 0, s);
const weak = cadence("Merci beaucoup.");
assert.equal(tail(weak, 520, 1480), 0);
assert.equal(weak.feed(frame(130)).kind, "voice");
assert.equal(tail(weak, 40, 1600), 0);
const changed = candidate();
changed.preview("What is your name and", 2.4);
assert.equal(tail(changed, 520, 1600), 0);
const resumed = candidate();
resumed.feed(frame(135));
resumed.preview("What is your name?", 2.48);
resumed.hint(1, 2.48);
assert.equal(tail(resumed, 40, 1600), 0);
resumed.feed(frame());
const d = resumed.feed(frame());
assert.equal(d.kind, "end");
const pcm = new Int16Array(await d.wav.arrayBuffer(), 44);
assert.equal(pcm[62 * 640], 135);
assert.equal(pcm.length, 105 * 640);
const unstable = session();
unstable.preview("Who are you?", 1);
tail(unstable, 40, 480);
unstable.hint(0.99, 2.48);
unstable.preview("What is your name?", 2.24);
assert.equal(tail(unstable, 520, 1600), 0);
console.log("adaptive endpoints OK");
const revision = session();
revision.preview("What is your address?", 1.5);
tail(revision, 40, 480);
revision.hint(0.99, 2.48);
revision.preview("What is your name?", 2.24);
assert.equal(tail(revision, 520, 1520), 0);
const choice = session();
choice.preview("Vous voulez du café", 1.5);
tail(choice, 40, 480);
choice.hint(0.7, 2.48);
choice.preview("Vous voulez du café ou du thé ?", 2.24);
assert.equal(tail(choice, 520, 1800), 1600);
