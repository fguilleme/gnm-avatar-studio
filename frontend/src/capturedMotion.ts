import { clamp, mix, type Weights } from "./motion.ts";

// 25 Hz, semantic channels only. Neither images nor executable rig names.
const angles: Weights = { yaw: 30, pitch: 20, roll: 22 };
const bipolar = new Set([
  "gazeX",
  "gazeY",
  "shift",
  "lidL",
  "lidR",
  "outerL",
  "outerR",
  "innerL",
  "innerR",
  "smileL",
  "smileR",
]);
const positive = new Set([
  "jaw",
  "press",
  "pucker",
  "upperLip",
  "lowerLip",
  "cheekL",
  "cheekR",
  "tightL",
  "tightR",
  "nose",
  "stretch",
]);
export type Capture = { channels: string[]; frames: number[][] };
export function readCapture(data: unknown): Capture | undefined {
  if (!data || typeof data !== "object") return;
  const { format, channels, frames } = data as Partial<Capture> & {
    format?: unknown;
  };
  if (
    format !== "gnm-motion-1" ||
    !Array.isArray(channels) ||
    !Array.isArray(frames) ||
    frames.length < 2 ||
    frames.length > 750 ||
    !channels.length ||
    channels.length > 32 ||
    new Set(channels).size !== channels.length
  )
    return;
  for (const c of channels)
    if (
      typeof c !== "string" ||
      !(Object.hasOwn(angles, c) || bipolar.has(c) || positive.has(c))
    )
      return;
  for (const row of frames) {
    if (!Array.isArray(row) || row.length !== channels.length) return;
    for (const [i, c] of channels.entries()) {
      const n = row[i];
      if (
        !Number.isFinite(n) ||
        Math.abs(n) > (angles[c] ?? 1) ||
        (positive.has(c) && n < 0)
      )
        return;
    }
  }
  return { frames, channels };
}

export function sampleCapture(
  { frames, channels }: Capture,
  ms: number,
  base: Weights,
  gain: number,
  head: number,
  articulate: boolean,
) {
  const time = Math.max(0, Math.min(frames.length - 1, ms / 40)),
    i = Math.floor(time),
    a = frames[i],
    b = frames[Math.min(i + 1, frames.length - 1)];
  const w: Weights = {};
  channels.forEach((c, j) => {
    w[c] = a[j] + (b[j] - a[j]) * (time - i);
  });
  // Replace procedural movement, including random blinks. Intensity above
  // 100% exaggerates expression, not speech, eye travel or head angles.
  const boost = Math.max(1, gain),
    expressive = (v = 0) => clamp(v * boost);
  // Stage's per-avatar contact limit assumes a pure smile. Fade redundant
  // lateral pulls before that limit, keeping the original corner asymmetry.
  const room =
    1 - clamp((Math.max(w.smileL || 0, w.smileR || 0) * boost) / 0.4);
  if (w.shift) w.shift *= room;
  if (w.stretch) w.stretch *= room;
  const pose: Weights = { breath: base.breath || 0 };
  for (const c of Object.keys(angles))
    pose[c] = (w[c] || 0) * Math.min(1, head);
  for (const side of ["l", "r"]) {
    const s = side.toUpperCase(),
      lid = w["lid" + s] || 0,
      inner = w["inner" + s] || 0,
      outer = w["outer" + s] || 0,
      smile = w["smile" + s] || 0;
    const set = (name: string, value = 0) => {
      pose[name + "_" + side] = value;
    };
    pose[side + "x"] = w.gazeX || 0;
    pose[side + "y"] = w.gazeY || 0;
    set("eyes_closed", clamp(-lid));
    set("upper_lid_raiser", expressive(lid));
    set("lid_tightener", expressive(w["tight" + s]) * (1 - clamp(-lid)));
    set("inner_brow_raiser", expressive(inner));
    set("outer_brow_raiser", expressive(outer));
    set("brow_lowerer", expressive(-Math.min(inner, outer)));
    set("lip_corner_puller", expressive(smile));
    set("lip_corner_depressor", expressive(-smile));
    set("cheek_raiser", expressive(w["cheek" + s]));
    set("nose_wrinkler", expressive(w.nose));
    set("lip_pressor", w.press);
    set("lip_stretcher", w.stretch);
    if (articulate) {
      set("upper_lip_raiser", w.upperLip);
      set("lower_lip_depressor", w.lowerLip);
      set("lip_pucker", w.pucker);
    }
  }
  pose.jaw_drop = articulate ? w.jaw || 0 : 0;
  pose.mouth_left = clamp(w.shift || 0);
  pose.mouth_right = clamp(-(w.shift || 0));
  const layers = Object.entries(w)
    .filter(
      ([key]) =>
        !Object.hasOwn(angles, key) &&
        (articulate ||
          !["jaw", "upperLip", "lowerLip", "pucker"].includes(key)),
    )
    .map(([k, v]): [string, number] => [k, Math.abs(v)])
    .sort((a, b) => b[1] - a[1]);
  return { pose: gain >= 1 ? pose : mix(base, pose, gain), layers };
}
