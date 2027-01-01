import { monoWav } from "./pcm.ts";

// The mic worklet emits 40 or 200 ms blocks. Examine 20 ms windows locally; never
// send idle room audio. Only the complete WAV can trigger a model response.
type Decision =
  | { kind: "wait" | "voice" }
  | { kind: "start"; frames: ArrayBuffer[] }
  | { kind: "end"; wav: Blob };
export class VoiceGate {
  readonly frameMs: 40 | 200;
  private attack = 0;
  private attackEnergy = 0;
  private attackMs = 0;
  private hintMs = 0;
  private adaptive: boolean;
  private prefix = 0;
  private prefixWords = 0;
  private stable = false;
  private tapered = false;
  private envelope: number[] = [];
  private cadence = false;
  private resumed = false;
  private hesitant = false;
  constructor(frameMs: 40 | 200 = 200, adaptive = false) {
    this.adaptive = adaptive && frameMs === 40;
    this.frameMs = frameMs;
  }
  private get duration() {
    return this.recording.length * this.frameMs;
  }
  private prior: ArrayBuffer[] = [];
  private recording: ArrayBuffer[] = [];
  private locked = false;
  private quiet = 0;
  private voicedMs = 0;
  private previewMs = 0;
  private complete = false;
  private choice = false;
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
    if (!this.fast || !(ms > this.previewMs && ms <= this.duration)) return;
    this.previewMs = ms;
    if (this.adaptive) {
      // Compare the entire previous prefix; a changed ending vetoes speed.
      const words = text.toLowerCase().match(/[\p{L}\d’-]+/gu) ?? [];
      const fingerprint = (n: number) => {
        let key = 0;
        for (const c of words.slice(0, n).join(" "))
          key = (key * 31 + c.charCodeAt(0)) | 0;
        return key;
      };
      this.stable =
        this.prefixWords >= 1 &&
        words.length >= this.prefixWords &&
        fingerprint(this.prefixWords) === this.prefix;
      const last = words.at(-1) ?? "";
      this.hesitant =
        /^(?:et|mais|alors|donc|and|but)\s|\b(?:euh+|heu+|hum+|hmm+|uh+|um+)\b|…|\.\.\./iu.test(
          text,
        );
      this.stable =
        this.stable &&
        words.length >= 2 &&
        /[.!?]$/u.test(text.trim()) &&
        !/^(?:de|du|un|une|le|la|les|à|pour|avec|sans|dans|sur|que|qui|si|je|tu|il|elle|on|est|as|des|a|an|the|of|to|for|in|is|are|your|my|because|if|with)$/u.test(
          last,
        );
      // A prefix can grow, but not be replaced. A single initial word
      // is sufficient only in combination with the acoustic envelope.
      this.cadence =
        this.stable &&
        this.voicedMs >= 720 &&
        !this.hesitant &&
        !/[«»“”"]|\b(?:but|or|and|mais|ou|et|non|pas|not|no)\s*[.!?]$/iu.test(
          text,
        ) &&
        !words.some((w) =>
          /^(?:sour\p{L}*|bisou\p{L}*|tête|tourne\p{L}*|smil\p{L}*|kiss|turn|wink|nod|look|frown|please|non|pas|not|no)$/u.test(
            w,
          ),
        );
      this.stable = this.stable && this.prefixWords >= 2;
      this.prefixWords = words.length;
      this.prefix = fingerprint(words.length);
      return;
    }
    const tail = text.replace(/^[«“"\s]+|[»”"\s]+$/gu, "");
    const ending = tail.match(/([\p{L}\d-]+)\s*([.!?])$/u);
    const direct =
      ending?.[2] === "?" &&
      /^(?:quel(?:le)?s?|quand|comment|combien|pourquoi|où|est-ce|peux-tu|pourrais-tu)\s/iu.test(
        tail,
      );
    // A short alternative needs a second option, not just Whisper's "?".
    this.choice =
      this.frameMs === 40 &&
      this.voicedMs >= 1500 &&
      this.voicedMs < 2400 &&
      !direct &&
      ending?.[2] === "?" &&
      /^(?:tu|vous)\s+\S+\s+.+\s+ou\s+\S+\s+[\p{L}\d]/iu.test(tail);
    this.complete =
      !!ending &&
      (direct || this.choice || this.voicedMs >= 2400) &&
      !/^(?:euh+|heu+|hum+|hmm+|ben|alors|donc|mais|et|ou|si|que|qui|quand|parce|de|du|un|une|le|la|les|à|pour|avec|sans|dans|sur|je|tu|il|elle|on|est|and|or|but|because|uh+|um+)$/iu.test(
        ending[1],
      );
  }
  hint(probability: number, audioEnd: number) {
    const ms = Math.round(audioEnd * 1000);
    if (
      this.frameMs === 40 &&
      this.fast &&
      probability >= 0.9 &&
      probability <= 1 &&
      ms <= this.duration &&
      ms >= this.duration - this.quiet + 480
    )
      this.hintMs = ms;
  }
  private endSilence() {
    if (!this.fast || this.patience > 1300) return this.patience;
    // Whisper often punctuates a short opening as a complete sentence.
    // New speech invalidates even a convincing earlier question mark.
    const lastVoice = this.duration - this.quiet;
    if (this.adaptive) {
      // The exact same falling contour can precede a correction. Keep
      // 1.5 s of lookahead plus two 20 ms frames even when all votes agree.
      if (this.hesitant || (this.previewMs < lastVoice && !this.resumed))
        return 2000;
      if (this.resumed || this.previewMs < lastVoice + 120) return 1680;
      if (
        this.cadence &&
        (this.tapered || (this.stable && this.hintMs > lastVoice))
      )
        return 1540;
      return this.stable && this.prefixWords >= 3 ? 1600 : 1680;
    }
    if (!this.complete || this.previewMs < lastVoice) return 1020;
    if (this.choice) return this.previewMs >= lastVoice + 120 ? 720 : 1020;
    return this.hintMs > lastVoice ? 520 : 620;
  }
  resume() {
    this.stable = false;
    this.prefixWords = this.prefix = 0;
    this.envelope = [];
    this.cadence = this.tapered = this.hesitant = this.resumed = false;
    this.prior = [];
    this.recording = [];
    this.attack = this.attackEnergy = this.attackMs = this.hintMs = 0;
    this.quiet = 0;
    this.voicedMs = this.previewMs = 0;
    this.complete = this.choice = false;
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
    if (block.byteLength !== this.frameMs * 32)
      throw Error("Invalid microphone frame");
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
      const rms = Math.sqrt(energy / 320);
      const protect =
        this.adaptive && capturing && this.fast && this.patience <= 1300;
      if (
        rms > threshold ||
        (protect && rms > Math.max(0.0035, this.floor * 1.65))
      ) {
        if (protect) {
          if (this.quiet >= 300) this.resumed = true;
          this.stable = this.cadence = false;
          if (this.quiet >= 120) this.envelope = [];
          this.envelope.push(rms);
          if (this.envelope.length > 15) this.envelope.shift();
          const peak = Math.max(...this.envelope);
          const last = this.envelope.slice(-3);
          this.tapered =
            this.envelope.length >= 5 &&
            peak > 0.015 &&
            last.reduce((a, b) => a + b, 0) < 1.65 * peak &&
            rms < 0.42 * peak;
          this.hintMs = 0;
        }
        voiced++;
        this.quiet = 0;
      } else this.quiet += 20;
    }
    this.level = Math.sqrt(total / samples.length);
    if (!capturing) {
      this.prior.push(block);
      if (this.prior.length * this.frameMs > 600) this.prior.shift();
      // Keep onset detection and noise-floor adaptation on the same 200 ms clock.
      this.attack += voiced;
      this.attackEnergy += total;
      this.attackMs += this.frameMs;
      if (this.attackMs < 200) return { kind: "wait" };
      voiced = this.attack;
      this.level = Math.sqrt(this.attackEnergy / 3200);
      this.attack = this.attackEnergy = this.attackMs = 0;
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
    if (this.quiet < this.endSilence() && this.duration < 55000)
      return { kind: "voice" };
    this.locked = true;
    const wav = monoWav(this.recording, this.duration * 32, 16000);
    this.recording = [];
    return { kind: "end", wav };
  }
}
