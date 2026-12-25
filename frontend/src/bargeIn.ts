// Compare simultaneous 16 kHz microphone and render blocks, on the main
// thread. The second input is a local reference, never part of the upload.
const block = 3200,
  history = 5120,
  slice = 640;
export class BargeIn {
  private ref = new Int16Array(history + block);
  private prior?: ArrayBuffer;
  private voice = 0;

  reset() {
    this.ref.fill(0);
    this.prior = undefined;
    this.voice = 0;
  }

  // Search up to 320 ms of delay. Refine the strongest correlation at
  // sample resolution; a speaker may attenuate or invert the signal.
  private echo(mic: Int16Array, start: number) {
    const score = (lag: number, step: number) => {
      let xy = 0,
        xx = 0,
        yy = 0;
      for (let i = start; i < start + slice; i += step) {
        const x = mic[i],
          y = this.ref[history + i - lag];
        xy += x * y;
        xx += x * x;
        yy += y * y;
      }
      return xx && yy ? (xy * xy) / (xx * yy) : 0;
    };
    let best = 0,
      delay = 0;
    for (let i = 0; i <= history; i += 2) {
      const value = score(i, 5);
      if (value > best) {
        best = value;
        delay = i;
      }
    }
    for (let i = Math.max(0, delay - 1); i <= Math.min(history, delay + 1); i++)
      if (score(i, 1) > 0.55) return true;
    return false;
  }

  // Retain at most one preceding microphone block. Silence echo-dominated
  // windows without changing the PCM framing or the preview clock.
  filter(mic: Int16Array, playback: Int16Array) {
    if (mic.length !== block || playback.length !== block)
      throw Error("Invalid duplex frame");
    this.ref.copyWithin(0, block);
    this.ref.set(playback, history);
    let triggered = false;
    for (let start = 0; start < block; start += slice) {
      let energy = 0;
      for (let i = start; i < start + slice; i++) energy += mic[i] ** 2;
      const rms = Math.sqrt(energy / slice) / 32768;
      const echo = rms > 0.005 && this.echo(mic, start);
      if (echo) mic.fill(0, start, start + slice);
      this.voice =
        !echo && rms > 0.018 ? this.voice + 40 : Math.max(0, this.voice - 80);
      triggered ||= this.voice >= 240;
    }
    return triggered;
  }

  feed(mic: Int16Array, playback: Int16Array) {
    const triggered = this.filter(mic, playback);
    const previous = this.prior;
    this.prior = mic.slice().buffer;
    if (!triggered || !previous) return null;
    this.voice = 0;
    const frames = [previous, this.prior];
    this.prior = undefined;
    return frames;
  }
}
