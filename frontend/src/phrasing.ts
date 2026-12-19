import type { Sheet, Frame } from "./speech";

// A sustained shift of stance and a shorter pitch accent. The voice supplies
// the timing, not a periodic oscillator or the size of the jaw opening.
type Beat = {
  start: number;
  end: number;
  accent: number;
  yaw: number;
  roll: number;
  nod: number;
  lift: number;
  brow: number;
};
const smooth = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const vowel = /^(A|E|I|O|U|OU|EU|NASAL|MID)$/;
export class Phrasing {
  private beats: Beat[] = [];
  private pose = { yaw: 0, pitch: 0, roll: 0, brow: 0, look: 0 };
  plan(sheet: Sheet) {
    const frames = sheet.visemes,
      duration = frames[frames.length - 1].end;
    const wave = sheet.waveform;
    this.beats = [];
    if (!wave?.length || wave.length > 4096 || !wave.every(Number.isFinite))
      return;
    const peak = Math.max(...wave);
    if (peak < 0.0001) return;
    const energy = (f: Frame) => {
      const a = Math.floor((f.start * wave.length) / duration),
        b = Math.ceil((f.end * wave.length) / duration);
      let sum = 0;
      for (let j = a; j < b; j++) sum += wave[j] * wave[j];
      return Math.sqrt(sum / Math.max(1, b - a)) / peak;
    };
    // Match punctuation only if transcript words correspond to alignment words.
    const words = sheet.words || [];
    const tokens =
      sheet.spoken_text?.match(
        /[\p{L}\p{N}]+(?:[-’'][\p{L}\p{N}]+)*\s*[?？.!…]?/gu,
      ) || [];
    const questions =
      words.length === tokens.length
        ? words.filter((_, i) => /[?？]/.test(tokens[i]))
        : [];
    let first = 0,
      previous = -1;
    for (let i = 0; i < frames.length; i++) {
      const f = frames[i];
      if (f.family === "REST") continue;
      if (previous < 0) first = i;
      previous = i;
      const next = frames[i + 1];
      const span = f.end - frames[first].start;
      // Prefer a breath boundary. In continuous speech, group several syllables.
      if (
        next &&
        !(
          next.family === "REST" &&
          (i === frames.length - 2 || next.end - next.start >= 0.27)
        ) &&
        span < 2.65
      )
        continue;
      const start = Math.max(0, frames[first].start - 0.14),
        end = Math.min(duration, f.end + 0.28);
      let accent = 0,
        strength = 0;
      for (let j = first; j <= i; j++) {
        const v = frames[j];
        if (!vowel.test(v.family)) continue;
        const middle = (v.start + v.end) * 0.5;
        const score =
          energy(v) * (0.62 + 0.38 * Math.min(1, (v.end - v.start) / 0.16));
        if (score > strength) {
          strength = score;
          accent = middle;
        }
      }
      previous = -1;
      if (strength < 0.055 || span < 0.12 || end - start < 0.39) continue;
      const amount =
        Math.min(1, span / 0.72) * (0.58 + 0.42 * Math.min(1, strength * 1.6));
      const location = (accent - start) / (end - start);
      const side = location > 0.5 ? 1 : -1;
      const question =
        questions.some(
          (w) => w.end > frames[first].start && w.end <= f.end + 0.005,
        ) ||
        (i >= frames.length - 2 && /[?？]\s*$/.test(sheet.spoken_text || ""));
      this.beats.push({
        start,
        end,
        accent: Math.max(start + 0.2, Math.min(end - 0.18, accent)),
        yaw: side * (3.6 + 2.6 * location) * amount,
        roll:
          (location < 0.33 ? side : -side) * (question ? 3.9 : 2.7) * amount,
        nod: (question ? 1.15 : 3.6) * amount,
        lift: (question ? 3.3 : 1.45) * amount,
        brow: (question ? 0.14 : 0.062) * amount,
      });
    }
  }
  at(t: number, gain: number) {
    const o = this.pose;
    o.yaw = o.pitch = o.roll = o.brow = o.look = 0;
    const scale = Number.isFinite(gain) ? Math.min(1.75, Math.max(0, gain)) : 1;
    for (const b of this.beats) {
      if (b.start >= t) break;
      if (t >= b.end) continue;
      const span = b.end - b.start;
      const enter = Math.min(0.65, span * 0.48),
        leave = Math.min(0.62, span * 0.42);
      const turn = smooth((t - b.start) / enter) * smooth((b.end - t) / leave);
      const tilt =
        smooth((t - b.start - 0.07) / enter) *
        smooth((b.end - t) / (leave * 0.84));
      const d = t - b.accent;
      const nod = smooth(1 + d / 0.215) * smooth(1 - d / 0.345);
      const lift =
        smooth(1 + (d + 0.23) / 0.25) * smooth(1 - (d + 0.23) / 0.235);
      const envelope = smooth((t - b.start) / 0.2) * smooth((b.end - t) / 0.21);
      o.pitch += scale * envelope * (lift * b.lift - nod * b.nod + 0.45 * turn);
      // Eyes lead a turn briefly; gaze subsequently returns to the viewer.
      o.look +=
        scale *
        b.yaw *
        0.017 *
        smooth((t - b.start) / 0.13) *
        smooth((b.start + 0.46 - t) / 0.3) *
        envelope;
      o.brow +=
        scale *
        b.brow *
        envelope *
        smooth(1 + (d + 0.115) / 0.205) *
        smooth(1 - (d + 0.115) / 0.35);
      o.yaw += scale * turn * b.yaw;
      o.roll += scale * tilt * b.roll;
    }
    return o;
  }
}
