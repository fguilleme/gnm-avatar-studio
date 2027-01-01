import { Phrasing } from "./phrasing.ts";
import type { Weights } from "./motion";
// Articulation targets, never a sequence. Only a supplied alignment schedules them.
const poses: Record<string, Weights> = {
  MBP: { jaw_drop: 0, lip_pressor_l: 0.16, lip_pressor_r: 0.16 },
  AA: {
    jaw_drop: 0.44,
    lower_lip_depressor_l: 0.1,
    lower_lip_depressor_r: 0.1,
  },
  EE: { jaw_drop: 0.12, lip_stretcher_l: 0.28, lip_stretcher_r: 0.28 },
  OO: {
    jaw_drop: 0.19,
    lip_pucker_l: 0.38,
    lip_pucker_r: 0.38,
    lip_funneler_lb: 0.22,
    lip_funneler_rb: 0.22,
    lip_funneler_lt: 0.22,
    lip_funneler_rt: 0.22,
  },
  FV: { jaw_drop: 0.065, lip_suck_lb: 0.22, lip_suck_rb: 0.22 },
  L: { jaw_drop: 0.15, tongue_up: 0.3 },
  REST: {},
};
type Cue = { start_ms: number; end_ms: number; viseme: string };
type Track = { clip: string; events: Cue[] };
function ease(t: number) {
  t = Math.min(1, Math.max(0, t));
  return t * t * (3 - 2 * t);
}
export const speechCornerGain = 0.28;
const oral = /^(jaw_|mouth_|tongue_|lip_|lips_|lower_lip_|upper_lip_|chin_)/;
const channels = Array.from(new Set(Object.values(poses).flatMap(Object.keys)));
export type Frame = {
  family: string;
  start: number;
  end: number;
  weights: Weights;
  symbol?: string;
};
export type Sheet = {
  version: number;
  utterance_id: string;
  visemes: Frame[];
  waveform?: number[];
  words?: { text: string; start: number; end: number }[];
  spoken_text?: string;
};
export const calibration = {
  head: 1,
  offset: 0,
  intensity: 1,
  jaw: 1,
  compression: 1,
  coarticulation: 1,
  anticipation: 1,
  release: 1,
};
// Keep a full closure for at least one display refresh, if the measured
// bilabial is long enough. Transition on the adjacent vowel for shorter ones.
function shoulder(f: Frame) {
  const duration = f.end - f.start;
  return f.family === "MBP"
    ? Math.max(0, Math.min(duration * 0.28, (duration - 0.022) * 0.5))
    : duration * 0.49;
}
const rest: Frame = { family: "REST", start: 0, end: 0, weights: {} };

function protectsCorners(f: Frame) {
  return ["MBP", "FV", "OU"].includes(f.family) || !!f.weights.lip_pucker_l;
}

// Let expression yield to contact before it starts and recover after release.
// Overlap both ramps across short intervening sounds. Use the audio clock so
// pausing or seeking gives the same pose without filtering the articulation.
function cornerFreedom(frames: Frame[], index: number, t: number) {
  if (protectsCorners(frames[index])) return 0;
  const ramp = 0.07;
  let freedom = 1;
  for (let i = index - 1; i >= 0 && t - frames[i].end < ramp; i--) {
    if (protectsCorners(frames[i])) {
      freedom = ease((t - frames[i].end) / ramp);
      break;
    }
  }
  for (
    let i = index + 1;
    i < frames.length && frames[i].start - t < ramp;
    i++
  ) {
    if (protectsCorners(frames[i])) {
      freedom *= ease((frames[i].start - t) / ramp);
      break;
    }
  }
  return freedom;
}

export class Speech {
  settings = { ...calibration };
  private sheet?: Sheet;
  private phrasing = new Phrasing();
  get bound() {return !!this.clock && !this.clock.ended;}
  get head() {
    if (
      !this.sheet ||
      !this.clock ||
      this.clock.ended ||
      this.sheet.utterance_id !== this.clip
    )
      return undefined;
    return this.phrasing.at(this.clock.currentTime, this.settings.head);
  }
  private keys: string[] = [];
  frame = rest;
  time = 0;
  measured: Weights = {};
  attach(sheet: Sheet) {
    let last = 0;
    if (
      sheet.version !== 1 ||
      !sheet.utterance_id ||
      !sheet.visemes.length ||
      sheet.visemes.length > 1500
    )
      throw Error("Invalid timeline");
    const keys = new Set<string>();
    for (const f of sheet.visemes) {
      if (
        !Number.isFinite(f.start) ||
        !Number.isFinite(f.end) ||
        f.start < last ||
        f.end <= f.start ||
        f.end > 46
      )
        throw Error("Invalid time");
      for (const [k, v] of Object.entries(f.weights)) {
        if (!oral.test(k) || !Number.isFinite(v) || v < 0 || v > 1)
          throw Error("Invalid mouth weight");
        keys.add(k);
      }
      last = f.end;
    }
    this.keys = [...keys];
    if (this.sheet !== sheet) this.phrasing.plan(sheet);
    this.sheet = sheet;
    this.track = undefined;
    this.measured = {};
  }
  stop() {
    this.clock = undefined;
    this.frame = rest;
    this.sheet = undefined;
    this.track = undefined;
    this.measured = {};
  }
  private sample(
    o: Weights,
    frames: Frame[],
    seconds: number,
    adaptive = false,
  ) {
    const s = this.settings,
      t = (this.time = seconds + s.offset / 1000);
    let lo = 0,
      hi = frames.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (frames[mid].start <= t) lo = mid + 1;
      else hi = mid;
    }
    const cur = frames[lo - 1];
    if (!cur || t > cur.end) {
      // Offset calibration may place the sample just outside the timeline.
      // Preserve the same corner gain as an explicit REST, not a full grin.
      if (adaptive)
        for (const k in o)
          if (k.startsWith("lip_corner")) o[k] *= speechCornerGain;
      this.frame = rest;
      return;
    }
    this.frame = cur;
    const early = t < (cur.start + cur.end) / 2;
    const a = early ? frames[lo - 2] || rest : cur,
      b = early ? cur : frames[lo] || rest;
    const at = early ? cur.start : cur.end;
    const rounded = !!b.weights.lip_pucker_l;
    const ahead = Math.min(
      shoulder(a),
      (rounded ? 0.083 : b.family === "MBP" ? 0.055 : 0.035) *
        s.anticipation *
        s.coarticulation,
    );
    const tail = Math.min(
      shoulder(b),
      (a.family === "MBP" ? 0.021 : b.family === "MBP" ? 0.014 : 0.045) *
        s.release *
        s.coarticulation,
    );
    const mix = ease((t - at + ahead) / Math.max(0.00001, ahead + tail));
    const freedom = adaptive
      ? cornerFreedom(frames, lo - 1, t)
      : a.family === "MBP"
        ? mix
        : b.family === "MBP"
          ? 1 - mix
          : 1;
    for (const k in o)
      if (oral.test(k))
        o[k] *= k.startsWith("lip_corner") ? speechCornerGain * freedom : 0;
    for (const k of this.keys) {
      const gain =
        k === "jaw_drop"
          ? s.jaw
          : k.startsWith("lip_pressor")
            ? s.compression
            : 1;
      const value =
        ((a.weights[k] || 0) * (1 - mix) + (b.weights[k] || 0) * mix) *
        gain *
        s.intensity;
      this.measured[k] = o[k] = Math.min(
        k === "jaw_drop" ? 0.53 : 1,
        (o[k] || 0) + value,
      );
    }
  }
  private clock?: Pick<HTMLMediaElement, "currentTime" | "ended">;
  private clip = "";
  private track?: Track;
  bind(clip: string, clock?: Pick<HTMLMediaElement, "currentTime" | "ended">) {
    this.clip = clip;
    this.clock = clock;
  }
  load(t: Track) {
    let end = 0;
    if (!t.clip || !Array.isArray(t.events) || t.events.length > 400)
      throw Error("Invalid viseme track");
    for (const e of t.events) {
      if (
        !Object.hasOwn(poses, e.viseme) ||
        !Number.isInteger(e.start_ms) ||
        !Number.isInteger(e.end_ms) ||
        e.start_ms < end ||
        e.end_ms <= e.start_ms
      )
        throw Error("Invalid timed cue");
      end = e.end_ms;
    }
    this.track = t;
  }
  apply(o: Weights, adaptive = false) {
    if (
      this.sheet &&
      this.clock &&
      !this.clock.ended &&
      this.sheet.utterance_id === this.clip
    ) {
      this.sample(o, this.sheet.visemes, this.clock.currentTime, adaptive);
      return;
    }
    if (!this.clock || this.clock.ended || this.track?.clip !== this.clip)
      return;
    const t = this.clock.currentTime * 1000,
      a = this.track.events;
    // Binary search supports scrubbing, pausing and playback-rate changes.
    let lo = 0,
      hi = a.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (a[mid].start_ms <= t) lo = mid + 1;
      else hi = mid;
    }
    const cur = a[lo - 1],
      next = a[lo],
      prev = a[lo - 2];
    let left = cur,
      right = next;
    if (cur && t < (cur.start_ms + cur.end_ms) / 2) {
      left = prev;
      right = cur;
    }
    const duration = (e: Cue) =>
      e ? Math.min(60, (e.end_ms - e.start_ms) * 0.45) : 60;
    const at = left?.end_ms ?? -Infinity,
      bt = right?.start_ms ?? Infinity;
    const ramp = Math.min(duration(left), duration(right));
    let l = left ? 1 - ease((t - at + ramp) / (2 * ramp)) : 0,
      r = right ? ease((t - bt + ramp) / (2 * ramp)) : 0;
    if (at === bt) {
      r = 1 - l;
    }
    if (l + r <= 0) return;
    const strength = Math.min(1, l + r),
      close =
        (left?.viseme === "MBP" ? l : 0) + (right?.viseme === "MBP" ? r : 0);
    const x = poses[left?.viseme] || poses.REST,
      y = poses[right?.viseme] || poses.REST;
    for (const key in o)
      if (oral.test(key)) {
        const preserve = key.startsWith("lip_corner") ? 0.6 * (1 - close) : 0;
        o[key] *= 1 - strength * (1 - preserve);
      }
    for (const key of channels)
      o[key] = (o[key] || 0) + l * (x[key] || 0) + r * (y[key] || 0);
  }
}
export const speech = new Speech();
