import type { Iris } from "./iris.ts";
import type { Reactions } from "./reactions.ts";
export const modes = ["legacy", "contact", "target", "auto"] as const;
export const optics = ["legacy", "full", "lite"] as const;
export const effects = [
  "depth",
  "fibres",
  "cornea",
  "sclera",
  "pupil",
] as const;
export type Point = [number, number, number];
const valid = (v: unknown, n: number, max: number): v is number[] =>
  Array.isArray(v) &&
  v.length === n &&
  v.every((x) => Number.isFinite(x) && Math.abs(x) <= max);
const pick = <T extends string>(
  choices: readonly T[],
  x: unknown,
  fallback: T,
) => choices.find((v) => v === x) ?? fallback;
export function settings(
  q: URLSearchParams,
  raw: string | null,
  talking: boolean,
) {
  let saved: Record<string, unknown> = {};
  try {
    saved = JSON.parse(raw ?? "{}") ?? {};
  } catch {
    /* Ignore invalid browser profiles. */
  }
  const target = q.get("target")?.split(",").map(Number);
  const mode = pick(
    modes,
    q.get("gaze"),
    pick(modes, saved.mode, talking ? "auto" : "legacy"),
  );
  const pupil = Number(q.get("pupilSize") ?? saved.pupil);
  return {
    mode,
    legacy: valid(saved.legacy, 4, 1) ? saved.legacy : [0, 0, 0, 0],
    iris: 'original' as Iris, // Never hydrate a preview from device settings.
    material: pick(
      optics,
      q.get("eyes"),
      pick(optics, saved.material, "legacy"),
    ),
    point: (valid(target, 3, 10)
      ? target
      : valid(saved.point, 3, 10)
        ? saved.point
        : [0.14, 0.29, 0.62]) as Point,
    offset: valid(saved.offset, 6, 8) ? saved.offset : [0, 0, 0, 0, 0, 0],
    micro: q.has("micro") ? q.get("micro") !== "0" : saved.micro !== false,
    assist: q.has("assist") ? q.get("assist") === "1" : saved.assist === true,
    pupil: pupil >= 0.65 && pupil <= 1.35 ? pupil : 1,
    effects: effects.map((k, i) =>
      q.has("eye" + k)
        ? q.get("eye" + k) !== "0"
        : !Array.isArray(saved.effects) || saved.effects[i] !== false,
    ),
    debug: q.get("eyeDebug") === "1",
    trace: q.get("eyeTrace") === "1",
  };
}
export type Options = ReturnType<typeof settings>;
type Input = {
  phase: string;
  epoch: number;
  cue?: Reactions["gazeCue"];
  ready?: boolean;
};

// One binocular intent in camera space. Never interpolate the head compensation.
export class Director {
  private epoch = -1;
  private phase = "";
  private since = 0;
  private last = -1;
  private mode = "";
  private seed = 17;
  private next = 0;
  private dx = 0;
  private dy = 0;
  private mix = 0;
  private until = 0;
  private point: Point = [0, 0, 0];
  private jitter = [0, 0];
  private jitterEnd = 0;
  private sign = 1;
  private lastAccent = -1;
  private segment = -1;
  private phraseAt = -Infinity;
  private phraseUntil = -Infinity;
  private phrase(cue: NonNullable<Input["cue"]>) {
    if (cue.segment !== this.segment) {
      this.segment = cue.segment;
      this.lastAccent = -1;
      this.phraseAt = this.phraseUntil = -Infinity;
    }
    if (cue.at >= this.phraseAt && cue.at < this.phraseUntil) return true;
    if (cue.at < this.phraseUntil + 0.65) return false;
    const index = cue.accents.findIndex(
      (a, i) =>
        i > this.lastAccent &&
        a.attitude !== "curious" &&
        a.start >= 0.72 &&
        cue.at >= a.start &&
        cue.at < a.start + 0.22,
    );
    if (index < 0) return false;
    this.lastAccent = index;
    this.phraseAt = cue.accents[index].start;
    this.phraseUntil = this.phraseAt + 0.22;
    return true;
  }
  constructor(id: string) {
    for (const c of id)
      this.seed = Math.imul(this.seed ^ c.charCodeAt(0), 16777619) >>> 0;
  }
  private random() {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }
  object(p: Point, time: number, duration: number) {
    if (valid(p, 3, 10) && Number.isFinite(duration)) {
      this.point = [...p];
      this.until = time + Math.min(30000, Math.max(0, duration));
    }
  }
  cancel() {
    this.until = 0;
  }
  sample(t: number, o: Options, { phase, epoch, cue, ready }: Input) {
    const reset = epoch !== this.epoch || this.last > t || this.mode !== o.mode;
    const changed = phase !== this.phase || reset;
    if (changed) {
      this.since = t;
      this.phase = phase;
      this.epoch = epoch;
      this.mode = o.mode;
      this.next = t + 1800 + this.random() * 1700;
      this.jitter = [0, 0];
      this.sign = this.random() < 0.5 ? -1 : 1;
    }
    if (reset || (changed && ["listening", "armed"].includes(phase))) {
      this.segment = -1;
      this.cancel();
      this.mix = this.dx = this.dy = 0;
    }
    const age = t - this.since,
      dt = Math.max(0, t - this.last);
    this.last = t;
    let x = 0,
      y = 0,
      state = "contact",
      mix = 0;
    if (o.mode === "legacy") state = "legacy";
    if (o.mode === "target") {
      state = "target";
      mix = 1;
    }
    if (o.mode === "auto") {
      if (t < this.until) {
        state = "object";
        mix = 1;
      } else if (phase === "thinking" && !ready && age >= 260 && age < 1120) {
        state = "reflect";
        x = this.sign * 8;
        y = 4;
      } else if (
        phase === "speaking" &&
        cue &&
        cue.at > 0.72 &&
        cue.attitude !== "curious" &&
        cue.at < (cue.clipEnd ?? Infinity) - 0.6 &&
        this.phrase(cue)
      ) {
        state = "phrase";
        x = this.sign * 3.2;
        y = -1.1;
      } else if (phase === "idle" && age > 1500 && t >= this.next - 620) {
        state = "rest";
        x = this.sign * 9;
        y = -3;
      }
      if (t >= this.next) {
        this.jitterEnd = t + 155;
        this.jitter = [this.random() * 0.42 - 0.21, this.random() * 0.3 - 0.15];
        this.sign *= -1;
        this.next = t + 2100 + this.random() * 3100;
      }
      if (o.micro && state === "contact" && t < this.jitterEnd && age > 1750) {
        x += this.jitter[0];
        y += this.jitter[1];
      }
    }
    // Interrupt and speech onset are hard deadlines. Other intent changes have a short saccade.
    const gain =
      reset || o.mode !== "auto" || (changed && phase === "speaking")
        ? 1
        : 1 - Math.exp(-dt / 38);
    const move = (a: number, b: number) =>
      Math.abs(a - b) < 0.01 || gain > 0.985 ? b : a + (b - a) * gain;
    this.dx = move(this.dx, x);
    this.dy = move(this.dy, y);
    this.mix = move(this.mix, mix);
    return {
      state,
      phase,
      epoch,
      dx: this.dx,
      dy: this.dy,
      mix: this.mix,
      point: o.mode === "target" ? o.point : this.point,
      transition:
        Math.hypot(x - this.dx, y - this.dy, 10 * (mix - this.mix)) > 0.15,
    };
  }
}