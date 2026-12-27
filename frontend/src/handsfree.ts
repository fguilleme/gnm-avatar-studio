import { monoWav } from "./pcm.ts";

// The mic worklet emits 200 ms blocks. Examine 20 ms windows locally; never
// send idle room audio. Only the complete WAV can trigger a model response.
type Decision =
  | { kind: "wait" | "voice" }
  | { kind: "start"; frames: ArrayBuffer[] }
  | { kind: "end"; wav: Blob };
export class VoiceGate {
  private prior: ArrayBuffer[] = [];
  private recording: ArrayBuffer[] = [];
  private locked = false;
  private quiet = 0;
  private voicedMs = 0;
  private previewMs = 0;
  private complete = false;
  fast = false;
  get quietMs() {
    return this.quiet;
  }
  private floor = 0.002;
  level = 0;
  patience = 1300;
  // Keep only an endpoint hint, never a copy of the user's transcript.
  preview(text: string, audioEnd: number) {
    const ms = Math.round(audioEnd * 1000);
    if (
      !this.fast ||
      !(ms > this.previewMs && ms <= this.recording.length * 200)
    )
      return;
    this.previewMs = ms;
    const tail = text.replace(/^[«“"\s]+|[»”"\s]+$/gu, "");
    const ending = tail.match(/([\p{L}\d-]+)\s*([.!?])$/u);
    const direct =
      ending?.[2] === "?" &&
      /^(?:quel(?:le)?s?|quand|comment|combien|pourquoi|où|est-ce|peux-tu|pourrais-tu)\s/iu.test(
        tail,
      );
    this.complete =
      !!ending &&
      (direct || this.voicedMs >= 2400) &&
      !/^(?:euh+|heu+|hum+|hmm+|ben|alors|donc|mais|et|ou|si|que|qui|quand|parce|de|du|un|une|le|la|les|à|pour|avec|sans|dans|sur|je|tu|il|elle|on|est|and|or|but|because|uh+|um+)$/iu.test(
        ending[1],
      );
  }
  private endSilence() {
    if (!this.fast || this.patience > 1300) return this.patience;
    // Whisper often punctuates a short opening as a complete sentence.
    // New speech invalidates even a convincing earlier question mark.
    const lastVoice = this.recording.length * 200 - this.quiet;
    return this.complete && this.previewMs >= lastVoice ? 620 : 1020;
  }
  resume() {
    this.prior = [];
    this.recording = [];
    this.quiet = 0;
    this.voicedMs = this.previewMs = 0;
    this.complete = false;
    this.locked = false;
    this.level = 0;
  }
  // Playback monitoring already confirmed the onset. Do not run a second
  // attack or lose the first syllable to the previous turn's lock.
  takeOver(frames: ArrayBuffer[]): Decision {
    this.resume();
    this.recording = frames.slice();
    return { kind: "start", frames };
  }
  feed(block: ArrayBuffer): Decision {
    if (this.locked) return { kind: "wait" };
    if (block.byteLength !== 6400) throw Error("Invalid microphone frame");
    const samples = new Int16Array(block);
    const capturing = this.recording.length > 0;
    const threshold = Math.max(
      capturing ? 0.005 : 0.009,
      this.floor * (capturing ? 1.8 : 3),
    );
    let voiced = 0,
      total = 0;
    for (let i = 0; i < samples.length; i += 320) {
      let energy = 0;
      for (let j = i; j < i + 320; j++) energy += (samples[j] / 32768) ** 2;
      total += energy;
      if (Math.sqrt(energy / 320) > threshold) {
        voiced++;
        this.quiet = 0;
      } else this.quiet += 20;
    }
    this.level = Math.sqrt(total / samples.length);
    if (!capturing) {
      this.prior.push(block);
      if (this.prior.length > 3) this.prior.shift();
      if (voiced < 4) {
        this.floor = 0.9 * this.floor + 0.1 * Math.min(0.009, this.level);
        this.quiet = 0;
        return { kind: "wait" };
      }
      this.recording = this.prior;
      this.voicedMs = voiced * 20;
      this.prior = [];
      return { kind: "start", frames: this.recording.slice() };
    }
    this.recording.push(block);
    this.voicedMs += voiced * 20;
    if (this.quiet < this.endSilence() && this.recording.length < 275)
      return { kind: "voice" };
    this.locked = true;
    const wav = monoWav(this.recording, this.recording.length * 6400, 16000);
    this.recording = [];
    return { kind: "end", wav };
  }
}
