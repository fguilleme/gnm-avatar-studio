import { animateSpeech, type Invitation } from "./speakingMotion.ts";
import { TurnTiming } from "./turnTiming.ts";
import { clamp, smooth, type Pose, type Weights } from "./motion.ts";
import { speechCornerGain } from "./speech.ts";
import { faces, gestures } from "./expressions.ts";
import {
  animateListening,
  applyHesitation,
  hesitationEnded,
  type Hesitation,
  ListeningRhythms,
  listeningFace,
  type ListeningBeat,
} from "./listeningMotion.ts";
export const natural = {
  enabled: true,
  listen: 1,
  speak: 1,
  frequency: 1,
  patience: 1300,
};
export const expressive = { listen: 1.75, speak: 1.55, frequency: 1.5 };
export const maxGain = { listen: 2, speak: 2, frequency: 1.5 };
const range = (x: number, lo: number, hi: number) =>
  Number.isFinite(x) && x >= lo && x <= hi;
type Accent = {
  attitude: string;
  intensity: number;
  start: number;
  end: number;
};
export type Plan = {
  turn: number;
  segment: number;
  utterance_id: string;
  attitude: string;
  intensity: number;
  accents: Accent[];
  clipEnd?: number;
};
const valid = (x: any) =>
  x &&
  typeof x.attitude === "string" &&
  Object.hasOwn(faces, x.attitude) &&
  range(x.intensity, 0, 1);
export function readPlan(m: any, duration: number): Plan | undefined {
  const p = m.expression;
  if (
    !valid(p) ||
    p.turn !== m.turn ||
    !Number.isSafeInteger(p.turn) ||
    p.turn <= 0 ||
    p.segment !== m.segment ||
    !Number.isSafeInteger(p.segment) ||
    !range(p.segment, 0, 63) ||
    typeof p.utterance_id !== "string" ||
    !p.utterance_id ||
    p.utterance_id !== m.utterance_id ||
    !Array.isArray(p.accents) ||
    p.accents.length > 6 ||
    !range(duration, 0, 46)
  )
    return;
  let last = 0;
  for (const a of p.accents) {
    if (
      !valid(a) ||
      !range(a.start, last, duration) ||
      !range(a.end, a.start, duration) ||
      a.end === a.start
    )
      return;
    last = a.end;
  }
  return { ...p, clipEnd: duration || undefined };
}
export const mix = (from: Weights, to: Weights, u: number, out: Weights) => {
  for (const k in out) out[k] = 0;
  for (const k in from) out[k] = from[k] * (1 - u);
  for (const k in to) out[k] = (out[k] || 0) + to[k] * u;
};
const scaled = (w: Weights, n: number) =>
  Object.fromEntries(Object.entries(w).map(([k, v]) => [k, v * n]));
// Decision strength is not a second linear rig gain. Keep zero and full
// scale fixed, but make the middle of the range legible on a phone. Keep
// the original angles and let the measured articulation lead during speech.
function facialTarget(
  name: string,
  strength: number,
  speaking = false,
  style: Temperament = "balanced",
) {
  const drive = strength + (speaking ? 0.6 : 1) * strength * (1 - strength);
  const target = scaled(faces[name], drive);
  for (const axis of ["pitch", "yaw", "roll"])
    if (target[axis]) target[axis] = faces[name][axis] * strength;
  if (style === "reserved" && warmFaces.has(name)) {
    for (const k of ["lip_corner_puller_l", "lip_corner_puller_r"])
      if (target[k]) target[k] *= 0.66;
  }
  return target;
}
const lengths: Record<string, number> = {
  blink_simple: 200,
  blink_double: 480,
  slow_blink: 420,
  partial_blink: 160,
  asymmetric_blink: 240,
  double_nod: 840,
  breath: 1440,
  inhale: 840,
  release: 940,
  weight_shift: 1160,
  recoil: 620,
};
export const gestureDuration = (name: string) =>
  name.startsWith("microsaccade_") ? 140 : (lengths[name] ?? 620);
export const paired = (name: string) =>
  name === "blink_double" || name === "double_nod";
const pulse = (x: number) => Math.sin(Math.PI * clamp(x)) ** 2;
// Let the startled expression subside more slowly than it arrives.
const recoilPulse = (ms: number) =>
  ms <= 230
    ? smooth(clamp(ms / 230))
    : 1 - smooth(clamp((ms - 230) / (lengths.recoil - 230)));
// Do not treat neutral polarity as agreement over a distress signal.
const adverse = new Set([
  "grief",
  "sadness",
  "fear",
  "anger",
  "disapproval",
  "disappointment",
  "remorse",
  "nervousness",
  "disgust",
]);
// Only combine compatible, already-observed decisions. Each mask describes
// what can survive the change, never a second gesture, jaw or head rotation.
const brows = /brow_/;
const cheeks = /^cheek_raiser_|^lid_tightener_/;
const warmFaces = new Set([
  "amused",
  "relieved",
  "happy",
  "restrained",
  "admiring",
  "tender",
  "proud",
]);
const worriedFaces = new Set([
  "concerned",
  "compassion",
  "afraid",
  "sad",
  "disappointed",
]);
const upper = /brow_|^lid_tightener_|^cheek_raiser_/;
const warmth = /brow_|^lid_tightener_|^cheek_raiser_|^lip_corner_puller_/;
const compatible: Record<string, Record<string, RegExp>> = {
  relieved: { concerned: brows, compassion: upper, happy: warmth },
  happy: { relieved: warmth, amused: warmth, surprised: brows },
  amused: { happy: warmth, curious: brows },
  curious: {
    relieved: warmth,
    happy: warmth,
    concerned: brows,
    compassion: upper,
  },
  concerned: { surprised: brows, compassion: upper, curious: brows },
  compassion: { concerned: brows, curious: brows },
  surprised: { curious: brows },
};
type Layer = {
  name: string;
  start: number;
  delta: Weights;
  prior: Weights;
  soften?: number;
};
function layer(
  primary: string,
  target: Weights,
  previous: string,
  prior: Weights,
  start: number,
  mask = compatible[primary]?.[previous],
  faceShare = 0.3,
): Layer | undefined {
  if (!mask) return;
  const delta: Weights = {};
  for (const k in prior) {
    if (!mask.test(k) || !prior[k]) continue;
    // Convex per-muscle blend, not a sum. The new intent stays dominant.
    const share = k.startsWith("lip_") ? 0.18 : faceShare;
    delta[k] = share * (prior[k] - (target[k] || 0));
  }
  if (Object.keys(delta).length) return { name: previous, start, delta, prior };
}
// All layer clocks are seconds, derived from render time or audio time.
function addLayer(
  out: Weights,
  secondary: Layer | undefined,
  t: number,
  attack: number,
) {
  if (!secondary) return "";
  const k = attack * (1 - smooth(clamp((t - secondary.start - 0.58) / 0.64)));
  if (!k) return "";
  for (const name in secondary.delta)
    out[name] = (out[name] || 0) + k * secondary.delta[name];
  if (secondary.soften) {
    const ease = 1 - 0.6 * k * secondary.soften;
    if (out.roll) out.roll *= ease;
    if (out.outer_brow_raiser_l) out.outer_brow_raiser_l *= ease;
  }
  return secondary.name;
}
// Horizon can insert several weak observations between distress and relief.
// Keep only the original brow target, never the displayed composite or text.
type Concern = {
  name: string;
  brows: Weights;
  start: number;
};
function remaining(concern: Concern, t: number) {
  return 1 - smooth(clamp((t - concern.start - 3800) / 2200));
}

export const temperaments = {
  balanced: "Balanced",
  gentle: "Gentle",
  playful: "Playful",
  reserved: "Reserved",
};
export type Temperament = keyof typeof temperaments;

// Colour a confirmed expression, never choose one. Both clocks are relative
// to the original cue, so a revised transcript does not replay the gesture.
function inflect(
  pose: Weights,
  style: Temperament,
  face: string,
  age: number,
  strength: number,
  side: number,
  allowAccent: boolean,
) {
  if (!strength) return;
  const warm = warmFaces.has(face);
  const serious = worriedFaces.has(face);
  const arc = (at: number, up: number, release: number, down: number) =>
    smooth(clamp((age - at) / up)) *
    (1 - smooth(clamp((age - release) / down)));
  const add = (key: string, value: number) => {
    if (value) pose[key] = (pose[key] || 0) + strength * value;
  };
  if (face === "tender") {
    // Both clocks already supply a blink and a tilt. Let the brow lift
    // emerge as the eyes reopen and the cheeks settle after the smile.
    if (!allowAccent) return;
    const lift = arc(242, 256, 610, 380);
    const warmth = arc(392, 290, 800, 408);
    const dip = style === "reserved" ? arc(335, 170, 590, 284) : 0;
    for (const s of ["l", "r"]) {
      const raised = style === "playful" && s === (side > 0 ? "l" : "r");
      add("inner_brow_raiser_" + s, (style === "gentle" ? 0.34 : 0.21) * lift);
      add("outer_brow_raiser_" + s, (raised ? 0.43 : 0.16) * lift);
      add("cheek_raiser_" + s, (style === "gentle" ? 0.25 : 0.17) * warmth);
      add(s + "y", -0.29 * dip);
    }
    return;
  }
  if (
    allowAccent &&
    face === "amused" &&
    (style === "balanced" || style === "playful")
  ) {
    // Let the far brow knit over the grin, then look aside as the blink
    // opens. The near cheek stays up through lip closure or rounding.
    const near = side > 0 ? "l" : "r";
    const far = side > 0 ? "r" : "l";
    const glance = arc(370, 160, 660, 260);
    add("brow_lowerer_" + far, 0.21 * arc(110, 150, 320, 185));
    for (const s of ["l", "r"])
      add(s + "x", side * (style === "playful" ? 0.55 : 0.46) * glance);
    add("cheek_raiser_" + near, 0.17 * arc(280, 220, 690, 300));
  }
  if (style === "balanced") return;
  if (style === "gentle" && (warm || serious)) {
    // Soften the eyes before the cheeks rise. No smile on difficult news.
    const soften = arc(60, 260, 440, 390);
    const hold = arc(210, 310, 690, 440);
    for (const s of ["l", "r"]) {
      add("inner_brow_raiser_" + s, (serious ? 0.26 : 0.17) * soften);
      add("eyes_closed_" + s, 0.17 * soften);
      if (warm) add("cheek_raiser_" + s, 0.2 * hold);
    }
    add("roll", side * 2.8 * hold);
    if (face === "restrained") add("neckLean", 1.95 * hold);
  } else if (face === "restrained") {
    // Own the glance for both received and spoken thanks. Do not stack
    // a generic shy glance over the dip already used by Balanced.
    if (style === "reserved") {
      const dip = arc(60, 190, 480, 250);
      for (const s of ["l", "r"]) {
        add(s + "y", -0.34 * dip);
        add(s + "x", side * 0.09 * dip);
      }
    } else {
      // A fleeting smile in one cheek, without a wink or a laugh.
      const aside = arc(80, 175, 315, 235);
      for (const s of ["l", "r"]) add(s + "x", side * 0.25 * aside);
      add("cheek_raiser_" + (side > 0 ? "l" : "r"), 0.22 * aside);
    }
  } else if (style === "playful" && light.has(face)) {
    const near = side > 0 ? "l" : "r";
    add("outer_brow_raiser_" + near, 0.42 * arc(25, 155, 290, 280));
    add(
      "lid_tightener_" + (side > 0 ? "r" : "l"),
      0.32 * arc(115, 160, 370, 310),
    );
    add("roll", -side * 3.5 * arc(120, 280, 490, 380));
  } else if (style === "reserved" && (warm || face === "curious")) {
    // Look down briefly, then meet the other person's eyes again.
    const glance = arc(40, 160, 295, 300);
    for (const s of ["l", "r"]) {
      add(s + "y", -0.29 * glance);
      add(s + "x", side * 0.17 * glance);
      add("lid_tightener_" + s, 0.16 * arc(300, 240, 560, 310));
    }
  }
}
const light = new Set(["amused", "happy", "proud", "admiring"]);

type Cue = {
  temperament: Temperament;
  opening: boolean;
  previousAccent?: string;
  invitation?: Invitation;
  movement: boolean;
  variation: number;
  end?: number;
  layer?: Layer;
  start: number;
  duration: number;
  from: Weights;
  to: Weights;
  attitude: string;
  intensity: number;
};
function sampleCue(cue: Cue, time: number, out: Weights) {
  const u = smooth(clamp((time - cue.start) / cue.duration));
  mix(cue.from, cue.to, u, out);
  animateSpeech(out, cue, time, u);
  inflect(
    out,
    cue.temperament,
    cue.attitude,
    (time - cue.start) * 1000,
    u * clamp(cue.intensity / 0.55),
    cue.variation % 2 ? -1 : 1,
    cue.movement &&
      cue.intensity >= 0.35 &&
      (cue.attitude === "tender" ||
        cue.opening ||
        warmFaces.has(cue.previousAccent ?? "")) &&
      cue.end !== undefined &&
      cue.end - cue.start >= 1,
  );
  return addLayer(out, cue.layer, time, u);
}
import {PerformanceLayer} from './perform.ts';
export class Reactions {
  readonly performanceLayer = new PerformanceLayer();
  readonly timingLog = new TurnTiming();
  settings = { ...natural };
  temperament: Temperament = "balanced";
  server = true;
  semanticGesturesOnly = false;
  get enabled() {
    return this.server && this.settings.enabled;
  }
  demo?: (x: number, y: number, head: number) => Weights;
  debugFrame?: (o: Weights) => void;
  active = false;
  turn = 0;
  revision = 0;
  attitude = "attentive";
  secondary = "";
  nuance = "";
  decision = "";
  labels = "";
  timing = "";
  private layer?: Layer;
  private concern?: Concern;
  private hesitation?: Hesitation;
  private listening?: ListeningBeat;
  private trace?: { label: string; start: number };
  private rhythms = new ListeningRhythms();
  gesture = "none";
  reason = "";
  engine = "";
  latency = 0;
  dropped = 0;
  phase: "idle" | "armed" | "listening" | "thinking" | "speaking" = "idle";
  private rand: () => number;
  constructor(rand = Math.random) {
    this.rand = rand;
  }
  setRandom(rand: () => number) {
    this.rhythms.reset();
    this.rand = rand;
  }
  configure(id: string) {
    this.rhythms.reset();
    this.clear();
    this.settings = { ...natural };
    this.temperament = "balanced";
    this.server = true;
    this.semanticGesturesOnly = false;
    this.engine = "";
    try {
      const s = JSON.parse(localStorage.getItem("reactions:" + id) || "{}");
      for (const k of ["listen", "speak", "frequency"] as const)
        if (range(s[k], 0, maxGain[k])) this.settings[k] = s[k];
      // The old preset stored just three equal gains. Preserve custom mixes.
      if (
        s.version == null &&
        s.listen === 1.3 &&
        s.speak === 1.3 &&
        s.frequency === 1.3
      )
        Object.assign(this.settings, expressive);
      if (typeof s.enabled === "boolean") this.settings.enabled = s.enabled;
      if (s.patience === 2100) this.settings.patience = 2100;
    } catch {}
  }
  private from: Weights = {};
  private target: Weights = {};
  private pose: Weights = {};
  private at = 0;
  private until = 0;
  private attack = 190;
  private release = 530;
  private lastVoice = -Infinity;
  private onset = -Infinity;
  private voiced = 0;
  private floor = 0.002;
  private energy = 0;
  private accent = 0;
  private gAt = -Infinity;
  private gLevel = 0;
  private nodRelease = Infinity;
  private factUntil = -Infinity;
  private evidenceEnd = -Infinity;
  private side = 1;
  private next = 0;
  private cooldown = new Map<string, number>();
  private bytes = 0;
  private gap = -1;
  private stamps = new Map<number, number>();
  private finalAt = 0;
  private lastReading = "";
  private stoppedAt = -Infinity;
  private releasingSpeech = false;
  private clip?: {
    clock: Pick<HTMLMediaElement, "currentTime" | "ended">;
    plan: Plan;
    cues: Cue[];
    heard?: string;
    join?: { at: number; from: Weights };
  };
  // Only expose the accepted turn and the actual playback cursor. A partial
  // or an alignment refinement never schedules another eye movement.
  gazeEpoch = 0;
  gazeReady = false;
  get gazeCue() {
    const c = this.clip;
    if (!c || c.clock.ended || c.plan.turn !== this.turn || this.phase !== "speaking") return;
    const { accents, clipEnd, attitude, segment } = c.plan;
    return { at: c.clock.currentTime, accents, clipEnd, attitude, segment };
  }
  clear() {
    this.gazeEpoch++;
    this.gazeReady = false;
    this.trace = undefined;
    this.lastReading = "";
    this.concern = undefined;
    this.hesitation = undefined;
    this.listening = undefined;
    this.side = 1;
    this.releasingSpeech = false;
    this.secondary = "";
    this.nuance = this.decision = this.labels = this.timing = "";
    this.layer = undefined;
    this.phase = "idle";
    this.turn = 0;
    this.revision = 0;
    this.active = false;
    this.lastVoice = this.onset = this.gAt = -Infinity;
    this.next = this.voiced = this.energy = this.accent = this.until = 0;
    this.cooldown.clear();
    this.factUntil = -Infinity;
    this.gesture = "none";
    this.attitude = "attentive";
    this.from = {};
    this.target = {};
    this.pose = {};
    this.stamps.clear();
    this.clip = undefined;
    this.strength = this.contact = this.dropped = this.latency = 0;
    this.reason = "";
    this.floor = 0.002;
  }
  arm() {
    this.clear();
    this.phase = "armed";
  }
  begin(turn: number, typed = false) {
    this.gazeEpoch++;
    this.gazeReady = false;
    this.trace = undefined;
    this.lastReading = "";
    this.concern = undefined;
    this.hesitation = undefined;
    if (typed) this.clear();
    this.turn = turn;
    this.bytes = 0;
    this.gap = -1;
    this.stamps.clear();
    this.evidenceEnd = this.factUntil = -Infinity;
    this.revision = 0;
    this.phase = "listening";
    if (typed) this.finish();
  }
  finish(t = performance.now()) {
    this.trace = undefined;
    if (this.hesitation) this.hesitation.stop ??= t;
    if (this.phase !== "thinking") this.stoppedAt = t;
    this.finalAt = t;
    this.phase = "thinking";
    this.revision = 0;
    this.active = false;
    this.until = Math.min(this.until, t + 400);
  }
  confirmed() {
    if (this.phase === "thinking") this.finalAt = performance.now();
  }
  sent(n: number, ok: boolean, t = performance.now()) {
    if (!ok) {
      this.gap = this.bytes;
      return;
    }
    this.bytes += n;
    this.stamps.set(this.bytes, t);
  }
  private beat(name: string, t: number, level: number) {
    const family = name.endsWith("nod") ? "nod" : name;
    if (
      name === "none" ||
      t < this.next ||
      t < (this.cooldown.get(family) ?? 0) ||
      this.settings.frequency <= 0
    )
      return;
    this.gAt = t;
    this.nodRelease = Infinity;
    this.gesture = name;
    // Reinforce the questioning brow's tilt instead of cancelling it.
    this.side =
      name === "head_tilt" && this.attitude === "curious"
        ? 1
        : this.rand() > 0.5
          ? 1
          : -1;
    this.gLevel = level * (0.93 + 0.14 * this.rand());
    this.next =
      t + Math.max(gestureDuration(name), 590 / this.settings.frequency);
    // A small acknowledgement and a double nod share one refractory period.
    this.cooldown.set(
      family,
      t + (family === "nod" ? 3100 : 1650) / this.settings.frequency,
    );
  }
  private acknowledge(t: number) {
    const gap = t - this.lastVoice;
    if (
      this.phase !== "listening" ||
      t > this.factUntil ||
      gap < 170 ||
      gap > 420
    )
      return;
    this.factUntil = -Infinity;
    this.beat("single_nod", t, 1.12);
  }
  level(x: number, t = performance.now(), dt = 20) {
    if (
      !this.enabled ||
      !["armed", "listening"].includes(this.phase) ||
      !range(x, 0, 1)
    )
      return;
    const gap = t - this.lastVoice;
    if (
      x >
      Math.max(
        this.active ? 0.005 : 0.009,
        this.floor * (this.active ? 1.8 : 3),
      )
    ) {
      if (gap > 320) {
        this.voiced = 0;
        this.accent = 0;
      }
      this.voiced += dt;
      this.lastVoice = t;
      if (x > this.energy * 1.35 && this.energy > 0.003) this.accent++;
      this.energy = 0.84 * this.energy + 0.16 * x;
      if (this.voiced >= 70 && !this.active) {
        this.onset = t;
        this.active = true;
      }
    } else {
      if (!this.active)
        this.floor = 0.96 * this.floor + 0.04 * Math.min(0.009, x);
      this.acknowledge(t);
      if (this.active && gap > 160 && gap < 420 && this.voiced > 620) {
        if (
          this.accent &&
          !["compassion", "concerned"].includes(this.attitude) &&
          !this.semanticGesturesOnly &&
          !this.engine.startsWith("Horizon")
        )
          this.beat("nod", t, 0.48);
        this.voiced = 0;
      }
      if (gap > 1000) this.active = false;
    }
  }
  receive(m: any, t = performance.now()) {
    const reject = (why: string) => {
      this.reason = why;
      this.dropped++;
      return false;
    };
    if (
      !this.enabled ||
      m.turn !== this.turn ||
      !Number.isSafeInteger(m.turn) ||
      m.turn <= 0 ||
      m.phase !== this.phase ||
      !["listening", "thinking"].includes(m.phase) ||
      !Number.isSafeInteger(m.revision) ||
      m.revision <= this.revision
    )
      return reject("turn / phase / revision");
    if (
      !valid(m) ||
      (m.nuance !== undefined &&
        (typeof m.nuance !== "string" ||
          (m.nuance !== "" &&
            (!Object.hasOwn(compatible, m.attitude) ||
              !Object.hasOwn(compatible[m.attitude], m.nuance))))) ||
      (m.reason !== undefined &&
        (typeof m.reason !== "string" || !/^[a-z -]{1,48}$/.test(m.reason))) ||
      (m.labels !== undefined &&
        (!Array.isArray(m.labels) ||
          m.labels.length > 28 ||
          !m.labels.every(
            (v: unknown) => typeof v === "string" && /^[a-z]{1,22}$/.test(v),
          ))) ||
      ![m.queue_ms ?? 0, m.pair_ms ?? 0, m.context_ms ?? 0].every((v) =>
        range(v, 0, 900),
      ) ||
      (m.correction !== undefined && typeof m.correction !== "boolean") ||
      typeof m.gesture !== "string" ||
      !Object.hasOwn(gestures, m.gesture) ||
      !range(m.attack_ms, 120, 300) ||
      !range(m.hold_ms, 300, 1000) ||
      !range(m.release_ms, 300, 750) ||
      !range(m.ttl_ms, 100, 1500) ||
      !range(m.audio_end, 0, 62) ||
      !range(m.latency_ms ?? 0, 0, m.ttl_ms) ||
      !/^[\w. -]{1,36}$/.test(m.engine ?? "rules")
    )
      return reject("invalid");
    if (m.phase === "listening") {
      const n = Math.round(m.audio_end * 32000),
        stamp = this.stamps.get(n);
      if (
        !this.active ||
        stamp === undefined ||
        t - stamp > m.ttl_ms ||
        t - this.lastVoice > m.ttl_ms ||
        (this.gap >= 0 && n > this.gap && n - this.gap <= 320000)
      )
        return reject("stale or missing PCM");
    } else if (t - this.finalAt > m.ttl_ms || m.audio_end !== 0)
      return reject("late final");
    this.revision = m.revision;
    this.reason = "";
    this.engine = m.engine ?? "rules";
    this.latency = m.latency_ms ?? 0;
    const previousDecision = this.decision;
    this.decision = m.reason ?? "";
    this.labels = (m.labels ?? []).slice(0, 3).join(" · ");
    this.timing = m.pair_ms
      ? `Queue ${Math.round(m.queue_ms ?? 0)} · Duo ${Math.round(m.pair_ms)} · Context ${Math.round(m.context_ms ?? 0)} ms`
      : "";
    // Final transcription uses a fresh Listener and can repeat a reading
    // without the partial's "confirmed" prefix. Accept its revision and
    // diagnostics without reopening the mouth or restarting the attack.
    const reading =
      this.engine.startsWith("Horizon") && !m.correction
        ? JSON.stringify([
            m.attitude,
            m.intensity,
            this.decision.replace(/^confirmed /, ""),
            m.labels ?? [],
            m.nuance ?? "",
          ])
        : "";
    if (
      m.phase === "thinking" &&
      reading &&
      reading === this.lastReading &&
      this.listening &&
      m.gesture === "none"
    )
      return true;
    this.lastReading = m.phase === "listening" ? reading : "";
    const same = m.attitude === this.attitude && t < this.until;
    const face = listeningFace(
      this.engine,
      m.phase,
      this.decision,
      m.attitude,
      m.intensity,
      m.labels,
    );
    const memory = this.concern;
    const waiting =
      m.phase === "listening" &&
      this.engine.startsWith("Horizon") &&
      !m.correction &&
      (m.attitude === "concerned" || m.attitude === "compassion") &&
      [
        "incomplete",
        "tentative resolution",
        "tentative current clause",
        "tentative linked context",
      ].includes(this.decision);
    if (!waiting && (!face || m.correction || this.listening?.face !== face))
      this.concern = undefined;
    // Only an actual unfinished clause can interrupt eye contact. Tentative
    // updates can preserve that hesitation, but must never trigger it again.
    const h = this.hesitation;
    if (
      waiting &&
      memory &&
      this.decision === "incomplete" &&
      this.settings.frequency > 0 &&
      remaining(memory, t) &&
      (!h || hesitationEnded(h, t))
    ) {
      this.hesitation = {
        start: t,
        side: this.side,
        deadline: memory.start + 6000,
      };
    } else if (h && !waiting && h.stop === undefined) {
      const answer = face === "relieved" || worriedFaces.has(face);
      if (
        m.correction ||
        !answer ||
        (h.outcome && face !== this.listening?.face)
      )
        h.stop = t;
      else if (!h.outcome && t < h.deadline)
        h.outcome = { at: t, relief: face === "relieved" };
    }
    const label = m.labels?.[0];
    // These have opposite postures. A secondary guess must not reverse one.
    const spark =
      face === "happy" &&
      !m.correction &&
      (label === "surprise" || label === "excitement")
        ? label
        : undefined;
    const newBeat =
      !same ||
      face !== (this.listening?.face ?? "") ||
      spark !== this.listening?.spark;
    const trusted =
      m.phase === "listening" && !m.correction && this.settings.frequency > 0;
    const priorLabel =
      trusted && this.trace && t - this.trace.start < 3200
        ? this.trace.label
        : undefined;
    // A separate resolution can arrive without the fear label. Keep the
    // dominant cue across its tentative reading, never the words themselves.
    const afterScare = priorLabel === "fear" || priorLabel === "nervousness";
    // Bridge only an expected tentative reading. A topic change, repair or
    // negation consumes the trace; duplicates never extend its lifetime.
    if (
      trusted &&
      ((face === "embarrassed" && label === "embarrassment") ||
        (face === "concerned" && label === "caring") ||
        (face === "afraid" && label === "fear") ||
        (face === "hesitant" && label === "nervousness"))
    ) {
      if (this.trace?.label !== label) this.trace = { label, start: t };
    } else if (!(
      waiting &&
      ((this.decision === "tentative resolution" && afterScare) ||
        (this.decision === "tentative current clause" &&
          ((priorLabel === "embarrassment" && label === "amusement") ||
            (priorLabel === "caring" && label === "disapproval"))))
    ))
      this.trace = undefined;
    let shade: ListeningBeat["shade"];
    if (face === "amused" && priorLabel === "embarrassment")
      shade = "embarrassed";
    const caution = m.labels?.some((v: string) => adverse.has(v));
    // Keep an amused aside or a nervous smile small. Only a clear, joyful
    // laugh gets its own head movement, in place of the acknowledgement.
    const openLaugh =
      trusted &&
      face === "amused" &&
      label === "amusement" &&
      m.labels.includes("joy") &&
      !caution &&
      m.intensity >= 0.45 &&
      this.temperament !== "reserved" &&
      this.decision.replace(/^confirmed /, "") === "current clause";
    if (openLaugh && !shade && !afterScare && !worriedFaces.has(this.attitude))
      shade = "laugh";
    if (face === "skeptical" && priorLabel === "caring") shade = "caring";
    if (
      trusted &&
      face === "relieved" &&
      this.decision === "confirmed resolution" &&
      (label === "fear" || label === "nervousness" || (!label && afterScare))
    )
      shade = "worried";
    const removeShade =
      (m.correction && this.listening?.shade) ||
      (this.listening?.shade === "laugh" && !openLaugh);
    if (
      newBeat ||
      removeShade ||
      Math.abs(this.strength - m.intensity) > 0.05 ||
      this.nuance !== (m.nuance ?? "")
    ) {
      this.nuance = m.nuance ?? "";
      const previous = this.target;
      const settled = t - this.at >= this.attack;
      this.at = t;
      this.from = { ...this.pose };
      if (removeShade && this.listening) this.listening.shade = undefined;
      if (newBeat)
        this.listening =
          face && m.phase === "listening"
            ? {
                face,
                shade,
                // A laugh after a scare should reconnect, not look away.
                keepContact:
                  priorLabel === "fear" ||
                  (worriedFaces.has(this.attitude) && this.strength >= 0.35),
                start: t,
                // A full laugh must not consume the next restrained smile's rhythm.
                rhythm: m.correction
                  ? "natural"
                  : this.rhythms.next(
                      shade === "laugh" ? shade : face,
                      this.rand,
                    ),
                side: this.side,
                spark,
                style: trusted ? this.temperament : "balanced",
                movement: !m.correction && this.settings.frequency > 0,
              }
            : undefined;
      this.target = facialTarget(
        face || m.attitude,
        m.intensity,
        false,
        trusted && face ? this.temperament : "balanced",
      );
      // Grief softens, but does not erase, the underlying concern.
      if (face === "sad") {
        const worry = facialTarget(m.attitude, m.intensity);
        this.target.brow_lowerer_l = worry.brow_lowerer_l;
        this.target.brow_lowerer_r = 0.78 * worry.brow_lowerer_r;
      }
      // A simultaneous semantic nuance is part of the target itself, unlike
      // the fading carry-over from a previous clause. No extra gesture or jaw.
      if (this.nuance) {
        const other = facialTarget(this.nuance, m.intensity);
        for (const k of new Set([
          ...Object.keys(this.target),
          ...Object.keys(other),
        ])) {
          if (!/brow_|^lid_tightener_|^cheek_raiser_|^lip_corner_/.test(k))
            continue;
          const share = k.startsWith("lip_") ? 0.14 : 0.28;
          this.target[k] =
            (1 - share) * (this.target[k] || 0) + share * (other[k] || 0);
        }
      }
      // Start immediately. A reversal needs more time to travel than a
      // first response or a small correction of the same expression.
      const changing =
        this.strength > 0 &&
        m.attitude !== this.attitude &&
        t < this.until + this.release;
      // Repeated partials must not keep an old interpretation alive forever.
      // Use the previous *pure* target to avoid accumulating older layers.
      const prior = this.layer;
      this.layer = undefined;
      if (
        m.intensity >= 0.25 &&
        !m.correction &&
        changing &&
        settled &&
        this.strength >= 0.25 &&
        t < this.until
      ) {
        this.layer = layer(
          m.attitude,
          this.target,
          this.attitude,
          previous,
          t / 1000,
        );
      } else if (
        !m.correction &&
        same &&
        prior &&
        m.intensity >= 0.25 &&
        t / 1000 < prior.start + 1.22
      ) {
        // Continue the existing decay from the visible pose, don't restart it.
        this.layer = layer(
          m.attitude,
          this.target,
          prior.name,
          prior.prior,
          prior.start,
        );
      }
      if (!m.correction && newBeat && worriedFaces.has(face)) {
        this.concern = {
          name: m.attitude,
          start: t,
          brows: Object.fromEntries(
            Object.entries(this.target).filter(([key]) => brows.test(key)),
          ),
        };
      }
      if (
        !this.layer &&
        memory &&
        !m.correction &&
        face === "relieved" &&
        newBeat &&
        t - memory.start >= 330 &&
        remaining(memory, t) > 0
      ) {
        this.layer = layer(
          "relieved",
          this.target,
          memory.name,
          scaled(memory.brows, remaining(memory, t)),
          t / 1000,
        );
      }
      this.strength = m.intensity;
      this.attack = changing ? 330 : m.attack_ms;
    }
    this.until = t + this.attack + m.hold_ms;
    this.release = Math.max(650, m.release_ms);
    this.attitude = m.attitude;
    this.factUntil = -Infinity;
    let gesture = m.gesture;
    let corrected = !!m.correction;
    let promoted = false;
    if (this.engine.startsWith("Horizon") && m.phase === "listening") {
      // Compare independent PCM windows, not the number of UI updates.
      const delta = m.audio_end - this.evidenceEnd;
      const adjacent = delta > 0 && delta <= 1.25;
      const reason = this.decision.replace(/^confirmed /, "");
      this.evidenceEnd = corrected || caution ? -Infinity : m.audio_end;
      promoted = adjacent && previousDecision === "tentative " + reason;
      // A word repair can preserve a resolution on both windows. Never
      // promote a reversed interpretation or the first optimistic partial.
      const warm =
        this.listening?.shade !== "embarrassed" &&
        this.listening?.shade !== "laugh" &&
        !caution &&
        m.intensity >= 0.35 &&
        ["current clause", "linked context", "resolution"].includes(reason) &&
        ["happy", "amused", "relieved"].includes(m.attitude);
      if (warm && (!corrected || (promoted && reason === "resolution"))) {
        corrected = false;
        gesture =
          m.attitude === "relieved"
            ? "single_nod"
            : m.attitude === "amused" && this.settings.frequency > 1
              ? "double_nod"
              : "nod";
      } else {
        if (this.gesture.endsWith("nod"))
          this.nodRelease = Math.min(t, this.nodRelease);
        if (reason === "question" && m.attitude === "curious")
          gesture = "head_tilt";
        // A single stray neutral fragment during a pause is not a fact.
        if (
          !corrected &&
          !caution &&
          adjacent &&
          previousDecision === "neutral fact" &&
          reason === "neutral fact" &&
          m.attitude === "attentive" &&
          this.lastVoice - this.onset >= 1200
        ) {
          this.factUntil = Math.min(
            t + 700,
            this.stamps.get(Math.round(m.audio_end * 32000))! + m.ttl_ms,
          );
          this.acknowledge(t);
        }
      }
    }
    // The uneasy release already animates the lids. A second full blink
    // would hide the gentle eye contact or the reserved glance.
    if (
      gesture === "slow_blink" &&
      this.listening?.shade === "worried" &&
      (this.listening.style === "gentle" || this.listening.style === "reserved")
    )
      gesture = "none";
    if (
      !corrected &&
      (!same ||
        gesture === "recoil" ||
        (gesture !== "none" &&
          this.gesture === "none" &&
          (promoted || m.reason?.startsWith("confirmed "))))
    )
      this.beat(
        gesture,
        t,
        gesture === "slow_blink" || gesture === "nod" ? 1 : 0.8,
      );
    return true;
  }
  play(
    plan: Plan | undefined,
    clock: Pick<HTMLMediaElement, "currentTime" | "ended">,
  ) {
    if (!this.enabled || (plan && plan.turn !== this.turn)) return;
    if (this.phase === "speaking" && this.clip?.plan === plan) return;
    const prior = this.clip;
    const refining = prior && prior.plan.utterance_id === plan?.utterance_id;
    // Only the visible trace of a trusted reading in this turn can colour
    // an opening. Never resurrect a faded expression from its label.
    const heard = refining
      ? prior.heard
      : this.phase === "thinking" && this.lastReading && plan?.segment === 0
        ? this.listening?.face
        : undefined;
    const join = refining
      ? { at: clock.currentTime, from: { ...this.pose } }
      : undefined;
    this.releasingSpeech = false;
    this.phase = "speaking";
    this.trace = undefined;
    this.lastReading = "";
    this.concern = undefined;
    this.hesitation = undefined;
    this.listening = undefined;
    this.secondary = "";
    this.nuance = this.decision = this.labels = this.timing = "";
    this.layer = undefined;
    this.active = false;
    this.contact = 0;
    this.gAt = -Infinity;
    this.gesture = "none";
    this.clip = undefined;
    if (!plan || plan.turn !== this.turn) return;
    // Precompute each starting pose at its exact audio boundary, including
    // unfinished blends. This remains deterministic on pause, replay or seek.
    const leading = plan.accents[0]?.attitude === plan.attitude;
    const variation = plan.turn + plan.segment;
    const movement = this.settings.frequency > 0;
    const temperament = movement ? this.temperament : "balanced";
    const cues: Cue[] = [
      {
        start: 0,
        duration: 0.24,
        opening: true,
        end:
          ["curious", "amused", "tender"].includes(plan.attitude) &&
          !plan.accents.length
            ? plan.clipEnd
            : undefined,
        variation,
        movement,
        temperament,
        from: refining ? prior.cues[0].from : { ...this.pose },
        to: leading
          ? {}
          : facialTarget(plan.attitude, plan.intensity, true, temperament),
        attitude: leading ? "neutral" : plan.attitude,
        intensity: leading ? 0 : plan.intensity,
      },
    ];
    const carry = (cue: Cue) => {
      if (!heard || !cue.intensity) return;
      const question = cue.attitude === "curious";
      if (question) {
        if (
          !movement ||
          !this.settings.listen ||
          cue.intensity < 0.35 ||
          cue.start > 0.45 ||
          (cue.end !== undefined && cue.end - cue.start < 0.32)
        )
          return;
      } else if (!["attentive", "thoughtful"].includes(cue.attitude)) return;
      const from = cues[0].from;
      const worried = worriedFaces.has(heard);
      if (!worried && !warmFaces.has(heard)) return;
      cue.layer = layer(
        cue.attitude,
        cue.to,
        heard,
        from,
        0,
        worried ? brows : cheeks,
        question ? 0.42 : 0.3,
      );
      // Ease the questioning tilt in proportion to the remaining concern.
      // Don't copy the listener's head motion or add a new gesture.
      if (question && worried && cue.layer)
        cue.layer.soften = clamp(
          1.6 *
            Math.max(from.inner_brow_raiser_r || 0, from.brow_lowerer_l || 0),
        );
    };
    if (!leading) carry(cues[0]);
    for (const a of plan.accents) {
      const from: Weights = {};
      const prev = cues[cues.length - 1];
      sampleCue(prev, a.start, from);
      const style = a.end - a.start >= 0.32 ? temperament : "balanced";
      const to = facialTarget(a.attitude, a.intensity, true, style);
      cues.push({
        ...a,
        opening: cues.length === 1,
        temperament: style,
        // The global plan isn't an aligned accent. Never infer proximity
        // from the arrival time of two clips or an unverified end time.
        previousAccent:
          movement &&
          cues.length > 1 &&
          prev.end !== undefined &&
          prev.end - prev.start >= 0.32 &&
          a.start - prev.end <= 0.45 &&
          prev.intensity >= 0.35 &&
          a.intensity >= 0.35
            ? prev.attitude
            : undefined,
        variation: variation + cues.length - 1,
        movement,
        from,
        to,
        layer:
          a.intensity >= 0.25 &&
          prev.intensity >= 0.25 &&
          a.start - prev.start >= 0.12
            ? layer(a.attitude, to, prev.attitude, prev.to, a.start)
            : undefined,
        duration: Math.max(0.16, Math.min(0.28, (a.end - a.start) * 0.8)),
      });
      if (leading && cues.length === 2) carry(cues[1]);
    }
    // A question before another accent isn't a handoff. Leave space for
    // the opening reaction to fade before colouring the final words.
    const last = cues[cues.length - 1];
    if (
      last.attitude === "curious" &&
      last.intensity >= 0.35 &&
      last.end !== undefined &&
      last.end - last.start >= 2 &&
      temperament !== "balanced"
    ) {
      // Curiosity alone is not a reason to tease. Require a light preceding
      // accent or a confirmed, still-visible positive listening reaction.
      const opening = cues[leading ? 1 : 0];
      const context = last === opening ? last.layer?.name : last.previousAccent;
      if (temperament !== "playful" || (context && light.has(context)))
        last.invitation = temperament;
    }
    this.clip = { clock, plan, cues, join, heard };
  }
  // Normal playback drains gently. Explicit stops and avatar changes still
  // use clear() immediately, with no delayed callback to affect the next turn.
  settle() {
    if (this.releasingSpeech) this.phase = "idle";
    else this.clear();
  }
  end(t = performance.now()) {
    this.lastReading = "";
    this.concern = undefined;
    this.hesitation = undefined;
    this.releasingSpeech = !!this.clip;
    this.secondary = "";
    this.nuance = this.decision = this.labels = this.timing = "";
    this.clip = undefined;
    this.phase = "thinking";
    this.stoppedAt = this.finalAt = -Infinity;
    this.from = { ...this.pose };
    this.target = {};
    this.at = this.until = t;
    // Finish before the hands-free mic rearms (280 ms).
    this.attack = this.releasingSpeech ? 260 : 350;
  }
  strength = 0;
  contact = 0;
  apply(o: Weights, p: Pose, t: number, head: number) {
    if (!this.enabled || (this.phase === "idle" && !this.releasingSpeech))
      return;
    if (this.releasingSpeech && t >= this.at + this.attack) {
      this.releasingSpeech = false;
      this.pose = {};
      if (this.phase === "idle") this.clear();
      return;
    }
    const speaking = this.phase === "speaking";
    const voicePose = speaking || this.releasingSpeech;
    const gain = voicePose ? this.settings.speak : this.settings.listen,
      // Higher face gains must not reverse eye contact or exaggerate head motion.
      motionGain = Math.min(gain, 1.3),
      age = t - this.onset;
    const contact = (this.contact =
      this.active && (this.phase === "listening" || this.phase === "armed")
        ? smooth(clamp(age / 130)) *
          (1 - smooth(clamp((t - this.lastVoice - 610) / 490))) *
          motionGain
        : 0);
    const follow = clamp(contact * smooth(clamp((age - 85) / 200)) * head);
    if (!p.yaw) o.yaw = (o.yaw || 0) * (1 - 0.28 * follow);
    if (!p.roll) o.roll = (o.roll || 0) * (1 - 0.32 * follow);
    for (const s of ["l", "r"]) {
      if (!p.lx && !p.rx) o[s + "x"] = (o[s + "x"] || 0) * (1 - 0.72 * contact);
      if (!p.ly && !p.ry) o[s + "y"] = (o[s + "y"] || 0) * (1 - 0.66 * contact);
      const eye = "upper_lid_raiser_" + s;
      if (!(eye in p.weights))
        o[eye] =
          (o[eye] || 0) + 0.105 * contact * (1 - (o["eyes_closed_" + s] || 0));
    }
    if (speaking) {
      if (!this.clip) return;
      const { clock, cues } = this.clip,
        sec = clock.currentTime;
      let i = 0;
      while (i + 1 < cues.length && sec >= cues[i + 1].start) i++;
      this.attitude = cues[i].attitude;
      this.strength = cues[i].intensity;
      this.secondary = sampleCue(cues[i], sec, this.pose);
      // A progressive sheet can arrive halfway through a clause. Join at
      // the audible position instead of replaying the smile from time zero.
      const join = this.clip.join;
      if (join && sec >= join.at && sec < join.at + 0.16)
        mix(
          join.from,
          { ...this.pose },
          smooth((sec - join.at) / 0.16),
          this.pose,
        );
    } else {
      const u = smooth(clamp((t - this.at) / this.attack));
      mix(this.from, this.target, u, this.pose);
      if (this.listening)
        animateListening(
          this.pose,
          this.target,
          this.listening,
          t,
          this.at,
          this.attack,
          u,
        );
      if (
        this.listening?.movement &&
        !this.listening.shade &&
        !this.listening.spark
      )
        inflect(
          this.pose,
          this.temperament,
          this.listening.face,
          t - this.listening.start,
          u * clamp(this.strength / 0.55),
          this.listening.side,
          !this.listening.keepContact && this.listening.rhythm !== "brisk",
        );
      this.secondary = addLayer(this.pose, this.layer, t / 1000, u);
      const fade = 1 - smooth(clamp((t - this.until) / this.release));
      // Keep the existing attack and the exact release level at mic stop.
      // Let the lips go on time; only the cheeks or brows trail the phrase.
      const stopped = this.stoppedAt;
      const beat =
        this.phase === "thinking" && this.lastReading && this.listening;
      const warm = beat && warmFaces.has(beat.face);
      const worried = beat && worriedFaces.has(beat.face);
      const trail =
        warm || worried
          ? (1 - smooth(clamp((stopped - this.until) / this.release))) *
            (1 -
              smooth(
                clamp(
                  (t - Math.max(stopped, this.until)) / (warm ? 1480 : 1870),
                ),
              ))
          : 0;
      for (const key in this.pose) {
        const linger =
          (warm && cheeks.test(key)) || (worried && brows.test(key));
        this.pose[key] *= linger ? Math.max(fade, trail) : fade;
      }
      // Answer a warm smile with a single incline as the lips relax. Use
      // the original mic stop, never a repeated final or a guessed TTS ETA.
      // play() will crossfade from the visible pose at actual audio onset.
      if (
        beat &&
        beat.face === "happy" &&
        beat.movement &&
        !beat.spark &&
        !beat.keepContact &&
        trail &&
        this.settings.frequency > 0
      ) {
        const age = t - stopped;
        const onset = beat.style === "reserved" ? 200 : 80;
        const peak =
          onset +
          (beat.rhythm === "brisk"
            ? 260
            : beat.rhythm === "lingering"
              ? 530
              : 400);
        const lean =
          smooth(clamp((age - onset) / (peak - onset))) *
          (1 - smooth(clamp((age - peak) / 650)));
        const weight = lean * clamp((this.pose.cheek_raiser_l || 0) / 0.4);
        const roll = this.pose.roll || 0;
        this.pose.roll = roll + weight * (beat.side * 4.2 - roll);
      }
      // Crossfade the thinking preset's frown and glance, not the reaction
      // itself. Explicit pose controls still have priority on each axis.
      if (warm && trail && p.state === "thinking") {
        const ease =
          1 -
          0.8 * trail * Math.min(gain, 1) * smooth(clamp((t - stopped) / 240));
        for (const key in o) {
          if (!o[key] || key in p.weights) continue;
          if (
            /^(brow_lowerer_|outer_brow_raiser_|lip_pressor_|mouth_left$|dimpler_r$)/.test(
              key,
            ) ||
            ((key === "lx" || key === "rx") && !p.lx && !p.rx) ||
            ((key === "ly" || key === "ry") && !p.ly && !p.ry)
          )
            o[key] *= ease;
        }
      }
      // A low floor under the natural release, not a held frown. It can
      // only decay, even if an unfinished sentence is reported repeatedly.
      if (this.concern) {
        const trace = this.concern;
        const release =
          this.phase === "listening"
            ? 1
            : 1 - smooth(clamp((t - this.stoppedAt) / 300));
        const weight = release * remaining(trace, t);
        const strength = weight * 0.44 * smooth(clamp((t - trace.start) / 500));
        for (const key in trace.brows)
          this.pose[key] = Math.max(
            this.pose[key] || 0,
            strength * trace.brows[key],
          );
      }
    }
    const apply = (
      w: Weights,
      k: number,
      side = 1,
      headGain = k,
      boost = 0,
    ) => {
      for (const key in w) {
        if (
          !w[key] ||
          key in p.weights ||
          (voicePose &&
            /^(jaw|mouth_|tongue|chin_|upper_lip_|lower_lip_|lip_(?!corner))/.test(
              key,
            )) ||
          ((p.lx || p.rx) && /^(lx$|rx$|eyes_look_(left|right)_)/.test(key)) ||
          ((p.ly || p.ry) && /^(ly$|ry$|eyes_look_(up|down)_)/.test(key))
        )
          continue;
        let v = w[key] * k;
        // Ease the extra drive into the remaining range, not a hard plateau.
        if (
          boost > 0 &&
          /brow_|^cheek_|^lid_|^upper_lid_|^lip_corner_/.test(key)
        ) {
          const room = 1 - (o[key] || 0) - v;
          if (room > 0) v += room * Math.tanh((w[key] * boost) / room);
          else v = Math.max(0, 1 - (o[key] || 0));
        }
        // The audio element can end one paint before its ended event. Until
        // the next play(), Speech.apply no longer attenuates lip corners.
        if (
          (this.releasingSpeech || this.clip?.clock.ended) &&
          key.startsWith("lip_corner")
        )
          v *= speechCornerGain;
        if (key === "neckLean" || key === "breath") {
          if (p.pitch || !head) continue;
          v *= Math.min(1, head);
        }
        if (key === "roll" || key === "pitch" || key === "yaw") {
          if (p[key]) continue;
          v = w[key] * headGain * head * (key === "roll" ? side : 1);
        }
        if (key.startsWith("eyes_closed")) {
          const lid = "upper_lid_raiser_" + key.slice(-1);
          const prior = o[key] || 0;
          o[key] = Math.max(prior, clamp(v));
          if (o[key] > prior && o[lid] && !(lid in p.weights))
            o[lid] *= (1 - o[key]) / (1 - prior);
        } else {
          if (key.startsWith("upper_lid_raiser_"))
            v *= 1 - (o["eyes_closed_" + key.slice(-1)] || 0);
          o[key] = (o[key] || 0) + v;
        }
      }
    };
    // Let knitted brows displace the listening preset, and soften the
    // wide-eyed contact reflex as cheeks rise or lids relax.
    for (const s of ["l", "r"]) {
      const brow = "outer_brow_raiser_" + s,
        eye = "upper_lid_raiser_" + s;
      if (o[brow] && !(brow in p.weights))
        o[brow] *= 1 - clamp((this.pose["brow_lowerer_" + s] || 0) * gain * 2);
      if (o[eye] && !(eye in p.weights))
        o[eye] *=
          1 -
          clamp(
            ((this.pose["cheek_raiser_" + s] || 0) +
              (this.pose["eyes_closed_" + s] || 0)) *
              gain *
              2,
          );
    }
    const name = this.gesture;
    const elapsed = t - this.gAt;
    // Surprise leads the concern rather than fighting it on the same brows.
    const recoil = name === "recoil" ? recoilPulse(elapsed) : 0;
    apply(
      this.pose,
      motionGain * (1 - recoil),
      1,
      motionGain * (1 - recoil),
      (gain - motionGain) * (1 - recoil),
    );
    if (
      this.hesitation &&
      !hesitationEnded(this.hesitation, t) &&
      this.settings.frequency > 0 &&
      !voicePose
    )
      applyHesitation(
        o,
        p,
        this.hesitation,
        t,
        motionGain * (1 - recoil),
        head,
      );
    if (name === "none") return;
    const duration = gestureDuration(name),
      u = elapsed / duration;
    const release = 1 - smooth(clamp((t - this.nodRelease) / 160));
    if (u >= 1 || release === 0) {
      this.gesture = "none";
      return;
    }
    const level = this.gLevel * motionGain * release;
    const k =
      level *
      (name === "recoil"
        ? recoil
        : paired(name)
          ? u < 0.5
            ? pulse(2 * u)
            : 0.78 * pulse(2 * u - 1)
          : pulse(u));
    if (name === "eye_contact") {
      for (const axis of ["lx", "ly", "rx", "ry"] as const)
        if (!p[axis]) o[axis] = (o[axis] || 0) * (1 - clamp(k));
    }
    const followGain =
      name === "head_anticipation"
        ? level * pulse((elapsed - 80) / (duration - 80))
        : k;
    // Make acknowledgements readable at phone size. Scale only the rotation,
    // not the chin morph or the timing. Limit the peak before the envelope
    // so even at maximum gain the dip never stalls against a hard stop.
    const gesture = gestures[name];
    const nodGain = name.endsWith("nod")
      ? Math.min(
          2.6,
          10 /
            Math.max(
              1,
              Math.abs(gesture.pitch * this.gLevel * motionGain * head),
            ),
        )
      : 1;
    apply(gesture, k, this.side, followGain * nodGain);
  }
}
