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
  get quietMs() { return this.quiet; }
  private floor = 0.002;
  level = 0;
  patience = 1300;
  resume() {
    this.prior = [];
    this.recording = [];
    this.quiet = 0;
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
      this.prior = [];
      return { kind: "start", frames: this.recording.slice() };
    }
    this.recording.push(block);
    if (this.quiet < this.patience && this.recording.length < 275)
      return { kind: "voice" };
    this.locked = true;
    const wav = monoWav(this.recording, this.recording.length * 6400, 16000);
    this.recording = [];
    return { kind: "end", wav };
  }
}
