export type Weights = Record<string, number>;
const pair = (n: string, v: number) => ({ [n + "_l"]: v, [n + "_r"]: v });
export const presets: Record<string, Weights> = {
  neutral: {},
  happy: {
    lip_corner_puller_l: 0.54,
    lip_corner_puller_r: 0.49,
    cheek_raiser_l: 0.43,
    cheek_raiser_r: 0.39,
    ...pair("lid_tightener", 0.16),
    ...pair("lip_pressor", 0.07),
    ...pair("dimpler", 0.04),
    jaw_drop: 0,
  },
  sad: {
    ...pair("lip_corner_depressor", 0.65),
    ...pair("inner_brow_raiser", 0.58),
    chin_raiser_b: 0.25,
  },
  angry: {
    ...pair("brow_lowerer", 0.8),
    ...pair("lid_tightener", 0.42),
    ...pair("lip_pressor", 0.56),
  },
  surprised: {
    ...pair("outer_brow_raiser", 0.72),
    ...pair("inner_brow_raiser", 0.54),
    ...pair("upper_lid_raiser", 0.65),
    jaw_drop: 0.58,
  },
  fearful: {
    ...pair("inner_brow_raiser", 0.72),
    ...pair("lip_stretcher", 0.45),
    ...pair("upper_lid_raiser", 0.47),
    jaw_drop: 0.27,
  },
  disgusted: {
    ...pair("nose_wrinkler", 0.57),
    ...pair("upper_lip_raiser", 0.35),
    ...pair("brow_lowerer", 0.36),
  },
  curious: {
    outer_brow_raiser_l: 0.84,
    inner_brow_raiser_l: 0.27,
    brow_lowerer_r: 0.34,
    lip_corner_puller_r: 0.14,
  },
  thinking: {
    brow_lowerer_l: 0.5,
    brow_lowerer_r: 0.18,
    outer_brow_raiser_r: 0.28,
    ...pair("lid_tightener", 0.16),
    ...pair("lip_pressor", 0.11),
    mouth_left: 0.105,
    dimpler_r: 0.1,
  },
  attentive: {
    outer_brow_raiser_l: 0.25,
    outer_brow_raiser_r: 0.18,
    ...pair("inner_brow_raiser", 0.13),
    ...pair("upper_lid_raiser", 0.12),
    lip_corner_puller_l: 0.09,
    lip_corner_puller_r: 0.07,
    ...pair("cheek_raiser", 0.075),
  },
  amused: {
    lip_corner_puller_l: 0.64,
    lip_corner_puller_r: 0.57,
    cheek_raiser_l: 0.51,
    cheek_raiser_r: 0.46,
    ...pair("lid_tightener", 0.21),
    ...pair("upper_lip_raiser", 0.08),
    ...pair("dimpler", 0.05),
    jaw_drop: 0.135,
  },
};
export const clamp = (n: number) => Math.max(0, Math.min(n, 1));
export const smooth = (t: number) => t * t * (3 - 2 * t);
export function mix(a: Weights, b: Weights, t: number) {
  let o: Weights = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)]))
    o[k] = (a[k] || 0) * (1 - t) + (b[k] || 0) * t;
  return o;
}
export const states = [
  "idle",
  "listening",
  "thinking",
  "speaking",
  "reacting",
] as const;
export type State = (typeof states)[number];
export type Pose = {
  state: State;
  hearing?: boolean;
  emotion: string;
  intensity: number;
  secondary: string;
  blend: number;
  weights: Weights;
  yaw: number;
  pitch: number;
  roll: number;
  lx: number;
  ly: number;
  rx: number;
  ry: number;
  idle: boolean;
  transition: number;
};
export const initial: Pose = {
  state: "idle",
  emotion: "neutral",
  intensity: 0.82,
  secondary: "neutral",
  blend: 0,
  weights: {},
  yaw: 0,
  pitch: 0,
  roll: 0,
  lx: 0,
  ly: 0,
  rx: 0,
  ry: 0,
  idle: false,
  transition: 400,
};
export function target(p: Pose) {
  const w = mix(
    {},
    mix(presets[p.emotion], presets[p.secondary], p.blend),
    p.intensity,
  );
  return {
    ...w,
    ...p.weights,
    yaw: p.yaw,
    pitch: p.pitch,
    roll: p.roll,
    lx: p.lx,
    ly: p.ly,
    rx: p.rx,
    ry: p.ry,
  };
}
const profiles = {
  // Mean blink interval, glance amplitude, nod amplitude, brow response.
  idle: [4500, 0.13, 0.6, 0.055],
  listening: [5100, 0.065, 1.9, 0.095],
  thinking: [5300, 0.16, 0.52, 0.085],
  speaking: [3700, 0.15, 1.45, 0.11],
  reacting: [3200, 0.11, 1.1, 0.18],
};
const limit = (n: number, r = 1) => Math.max(-r, Math.min(r, n));
export function conversation(p: Pose, state: State, hearing = false): Pose {
  const emotion = {
    idle: "neutral",
    listening: "attentive",
    thinking: "thinking",
    speaking: "neutral",
    reacting: "curious",
  }[state];
  return {
    ...p,
    state,
    hearing,
    idle: true,
    emotion,
    weights: {},
    intensity: state === "reacting" ? 0.58 : 0.62,
    blend: 0,
  };
}
const sides = ["l", "r"];
export class Motion {
  private rand: () => number;
  constructor(random = Math.random) {
    this.rand = random;
  }
  private last?: Pose;
  private from: Weights = {};
  private to: Weights = {};
  private base: Weights = {};
  private out: Weights = {};
  private keys: string[] = [];
  private start = 0;
  private stateAt = 0;
  private direction = 1;
  private smileAt = 0;
  private warmth = 0;
  private cheek = 0;
  private lastTime = 0;
  private amount = 0;
  private blinkAt = -1;
  private duration = 210;
  private strength = 1;
  private twice = false;
  private nextLook = 0;
  private nextGesture = 0;
  private resting = false;
  private listeningSide = 1;
  private turn = 0;
  private lean = 0;
  private lift = 0;
  private gestureAt = -10000;
  private length = 1;
  private glanceX = 0;
  private glanceY = 0;
  private x = 0;
  private y = 0;
  private speechPose = { yaw: 0, pitch: 0, roll: 0, brow: 0, look: 0 };
  private yaw = 0;
  private pitch = 0;
  private tilt = 0;
  private sign = 1;
  private amplitude = 0;
  private brow = 0;
  private breath = 0;
  private period = 4200;
  private interpolate(t: number) {
    const u = this.last?.transition
      ? smooth(clamp((t - this.start) / this.last.transition))
      : 1;
    for (const k of this.keys)
      this.base[k] = (this.from[k] || 0) * (1 - u) + (this.to[k] || 0) * u;
  }
  // The returned buffer is borrowed until the next sample. Procedural layers
  // are never copied into a transition's starting pose.
  sample(
    p: Pose,
    t: number,
    cameraX = 0,
    cameraY = 0,
    head?: {
      yaw: number;
      pitch: number;
      roll: number;
      brow: number;
      look: number;
    },
    cueGain = 1,
    adaptive = false,
    waiting = false,
  ) {
    const r = this.rand,
      dt = Math.max(0, Math.min(90, t - this.lastTime));
    this.lastTime = t;
    if (this.last !== p) {
      this.interpolate(t);
      this.from = { ...this.base };
      this.to = target(p);
      this.keys = Array.from(
        new Set([...Object.keys(this.from), ...Object.keys(this.to)]),
      );
      if (p.state !== this.last?.state) {
        this.stateAt = this.smileAt = t;
        this.direction = r() < 0.5 ? -1 : 1;
        this.glanceX = this.glanceY = 0;
        this.nextLook = t + (p.state === "thinking" ? 2700 : 100);
        this.nextGesture = t + 170;
      } else if (p.hearing && !this.last.hearing) {
        // Voice onset can come long after the microphone was armed.
        // Extend an existing acknowledgement instead of first dropping it.
        if (t - this.smileAt > 460) this.smileAt = t - 460 * this.warmth;
        this.nextGesture = t + 100;
      }
      this.start = t;
      this.last = p;
    }
    this.interpolate(t);
    const quiet = adaptive && p.state === "listening";
    const o = this.out;
    for (const k in o) o[k] = 0;
    Object.assign(o, this.base);
    const [interval, range, nod, raise] = profiles[p.state];
    const ease = (tau: number) => 1 - Math.exp(-dt / tau);
    this.amount += ((p.idle ? 1 : 0) - this.amount) * ease(185);
    const amount = this.amount;
    if (t > this.nextLook) {
      const away = r() < (p.state === "thinking" ? 0.66 : 0.24),
        mag = away ? range : 0.026;
      this.glanceX = (2 * r() - 1) * mag;
      this.glanceY =
        away && p.state === "thinking" ? 0.12 : (2 * r() - 1) * mag * 0.52;
      this.nextLook = t + (away ? 270 : 730) + r() * (away ? 780 : 2600);
      if (away && r() < 0.32 && this.blinkAt > t + 400) this.blinkAt = t + 40;
    }
    if (this.blinkAt < 0 || t > this.blinkAt + this.duration) {
      const echo = this.twice;
      this.twice = !echo && r() < 0.085;
      this.blinkAt =
        t + (echo ? 90 + r() * 120 : interval * (0.45 + 1.14 * r()));
      this.duration = 145 + r() * 112;
      this.strength = echo ? 0.83 : r() < 0.17 ? 0.46 + r() * 0.33 : 1;
    }
    const phase = clamp((t - this.blinkAt) / this.duration),
      blink =
        amount *
        this.strength *
        (phase < 0.37
          ? smooth(phase / 0.37)
          : 1 - smooth((phase - 0.37) / 0.63));
    // Silent hands-free waiting is not yet a listening response. A look
    // leads one relaxed weight shift, with independent ease back to centre.
    const rest =
      adaptive &&
      p.idle &&
      ((p.state === "idle" && p.emotion === "neutral") || (quiet && waiting));
    if (rest !== this.resting) {
      this.resting = rest;
      this.gestureAt = -10000;
      this.nextGesture = t + (rest ? 420 + 560 * r() : 180);
    }
    if (t >= this.nextGesture) {
      this.gestureAt = t;
      this.length = 680 + r() * 970;
      this.sign = r() > 0.5 ? 1 : -1;
      this.amplitude = nod * (0.48 + r() * 0.65);
      this.brow = raise * (0.45 + r() * 0.55);
      this.nextGesture =
        t + this.length + 450 + r() * (p.state === "speaking" ? 1350 : 4250);
      if (rest) {
        const glance = r() < 0.62;
        this.length = 2050 + r() * 1550;
        this.turn = this.sign * (glance ? 4.8 + r() * 2.4 : 1.6 + r() * 1.8);
        this.lean = this.sign * (glance ? -2.6 - r() : 3.8 + r());
        this.lift = (r() < 0.52 ? -1 : 1) * (1.1 + r() * 1.4);
        this.brow = 0.17 + r() * 0.14;
        this.nextGesture = t + this.length + 580 + r() * 2100;
      } else if (quiet && !waiting) {
        // Rebalance between phrases. Change sides with varying travel and
        // dwell times, without borrowing pitch from the semantic nods.
        this.listeningSide *= -1;
        this.length = 1800 + r() * 1250;
        this.turn = this.listeningSide * (3.4 + r() * 2.2);
        this.lean = this.sign * (3.8 + r() * 2.8);
        this.nextGesture = t + this.length + 250 + r() * 750;
      }
    }
    const u = clamp((t - this.gestureAt) / this.length),
      shift =
        rest || (quiet && !waiting)
          ? smooth(clamp(u / 0.32)) * (1 - smooth(clamp((u - 0.49) / 0.51)))
          : 0,
      glance = rest
        ? smooth(clamp(u / 0.07)) * (1 - smooth(clamp((u - 0.17) / 0.23)))
        : 0,
      pulse =
        rest || (adaptive && (quiet || p.state === "speaking"))
          ? 0
          : Math.sin(u * Math.PI) ** 2;
    this.breath += dt / this.period;
    if (this.breath > 1) {
      this.breath -= 1;
      this.period = 3600 + r() * 1800;
    }
    const breath = Math.sin(this.breath * 2 * Math.PI);
    // Acknowledge the speaker briefly. Cheeks trail the corners slightly;
    // both release independently of the next pose's interpolation.
    const listening = p.state === "listening";
    const elapsed = t - this.smileAt;
    const smile =
      !adaptive && listening && p.emotion === "attentive"
        ? smooth(clamp(elapsed / 460)) *
          (1 - smooth(clamp((elapsed - 1250) / 1500)))
        : 0;
    this.warmth += (smile - this.warmth) * ease(125);
    this.cheek += (this.warmth - this.cheek) * ease(83);
    // The eyes lead a single reflective turn, then return to the speaker.
    // Transcription and inference share this clock even on a slow reply.
    const age = t - this.stateAt;
    const reflect =
      p.state === "thinking"
        ? smooth(clamp((age - 60) / 220)) *
          (1 - smooth(clamp((age - 1250) / 650)))
        : 0;
    const aside = this.direction * reflect;
    const gain = Math.min(1.25, Math.max(0, cueGain));
    this.yaw +=
      (this.glanceX * 10 +
        this.sign * pulse * (0.9 - 0.65 * reflect) +
        (aside * 4.8 + (p.yaw ? 0 : this.turn * shift)) * gain -
        this.yaw) *
      ease(300);
    this.pitch +=
      (this.glanceY * 5 +
        (reflect * 1.45 + (rest ? this.lift * shift : 0)) * gain -
        this.amplitude * pulse * Math.sin(u * Math.PI * 1.6) +
        breath * 0.29 -
        this.pitch) *
      ease(170);
    // Keep a soft, changing incline under eye contact. Never oscillate
    // pitch on the listening clock: only a semantic beat should nod.
    const attention = quiet && !waiting ? Math.sin(Math.PI * u) ** 2 : 0;
    const tilt = quiet
      ? waiting || p.roll
        ? 0
        : this.direction * (1.55 + 0.38 * breath)
      : listening
        ? this.direction * (3.3 + 0.4 * breath)
        : -aside * 1.6;
    this.tilt +=
      ((tilt + (p.roll ? 0 : this.lean * shift)) * gain +
        this.sign * (listening ? 0.35 : 0.95) * pulse -
        this.tilt) *
      ease(330);
    // Keep eyes, breathing and expression independent of the speech clock.
    // Only the release on interruption uses elapsed render time.
    const h = this.speechPose;
    if (head) Object.assign(h, head);
    else {
      const fade = Math.exp(-dt / 115);
      h.yaw *= fade;
      h.pitch *= fade;
      h.roll *= fade;
      h.look *= fade;
      h.brow *= fade;
    }
    const drift = amount * (head ? 0.35 : 1);
    o.yaw = limit(o.yaw + this.yaw * drift + h.yaw, 55);
    o.pitch = limit(o.pitch + this.pitch * drift + h.pitch, 30);
    o.roll = limit(o.roll + this.tilt * drift + h.roll, 25);
    this.x +=
      (limit(cameraX - 0.038 * o.yaw, 0.48) +
        this.glanceX +
        aside * 0.37 +
        this.turn * 0.037 * glance -
        this.x) *
      ease(58);
    this.y +=
      (limit(cameraY - 0.05 * o.pitch, 0.42) +
        this.glanceY +
        reflect * 0.235 -
        this.y) *
      ease(69);
    for (const s of sides) {
      const shut = "eyes_closed_" + s,
        upper = "upper_lid_raiser_" + s;
      if (!(shut in p.weights)) o[shut] = Math.max(o[shut] || 0, blink);
      const open = 1 - (o[shut] || 0);
      o[upper] = (o[upper] || 0) * open;
      const micro =
        (rest ? 0.7 * shift + 0.55 * glance : pulse + attention * 1.45) *
        amount *
        this.brow *
        (s === (this.sign > 0 ? "l" : "r") ? 1 : 0.41);
      const brow = "outer_brow_raiser_" + s,
        lip = "lip_corner_puller_" + s,
        tension = "lid_tightener_" + s;
      if (!(brow in p.weights))
        o[brow] = clamp(
          (o[brow] || 0) +
            (micro + h.brow * (s === (h.yaw > 0 ? "l" : "r") ? 1 : 0.8)) *
              (1 - (o["brow_lowerer_" + s] || 0)),
        );
      const cheek = "cheek_raiser_" + s;
      if (!(cheek in p.weights))
        o[cheek] = clamp(
          (o[cheek] || 0) + this.cheek * amount * (s === "l" ? 0.18 : 0.16),
        );
      if (!(lip in p.weights) && p.state !== "speaking")
        o[lip] = clamp(
          (o[lip] || 0) +
            this.warmth * amount * (s === "l" ? 0.235 : 0.205) +
            micro * 0.43 * (1 - (o["lip_corner_depressor_" + s] || 0)),
        );
      if (!(tension in p.weights))
        o[tension] =
          clamp((o[tension] || 0) + micro * 0.35 + this.cheek * amount * 0.07) *
          open;
      if (adaptive && (quiet || p.state === "thinking")) {
        if (!(lip in p.weights)) o[lip] = 0;
        if (!(cheek in p.weights)) o[cheek] = 0;
      }
      if (!p.lx && !p.rx)
        o[s + "x"] = limit(
          o[s + "x"] + this.x * amount - 0.038 * h.yaw * (1 - amount) + h.look,
        );
      if (!p.ly && !p.ry)
        o[s + "y"] = limit(
          o[s + "y"] + this.y * amount - 0.05 * h.pitch * (1 - amount),
        );
    }
    o.breath = breath * amount;
    if (adaptive && gain === 0) {
      o.yaw = p.yaw;
      o.pitch = p.pitch;
      o.roll = p.roll;
    }
    return o;
  }
}
export type Command = {
  type: string;
  emotion: string;
  state: State;
  intensity: number;
  transition_ms: number;
  duration_ms: number;
  eye: string;
  weights: Weights;
  yaw: number;
  pitch: number;
  roll: number;
  x: number;
  y: number;
  steps: Command[];
};
export function apply(p: Pose, c: Command): Pose {
  const q = { ...p, transition: c.transition_ms };
  switch (c.type) {
    case "expression":
      return {
        ...q,
        emotion: c.emotion,
        intensity: c.intensity,
        blend: 0,
        weights: {},
      };
    case "weights":
      return { ...q, weights: { ...c.weights } };
    case "head":
      return { ...q, yaw: c.yaw, pitch: c.pitch, roll: c.roll };
    case "gaze":
      return {
        ...q,
        ...(c.eye != "right" ? { lx: c.x, ly: c.y } : {}),
        ...(c.eye != "left" ? { rx: c.x, ry: c.y } : {}),
      };
    case "state":
      return conversation(q, c.state);
    default:
      return p;
  }
}
// External audio integration supplies timestamped, measured weights. No synthetic speech loop.
export interface VisemeSource {
  clockSeconds(): number;
  sampleAt(seconds: number): Weights | undefined;
}
