import { faces, gestures } from "./expressions.ts";
import { readCapture, sampleCapture, type Capture } from "./capturedMotion.ts";
import { clamp, smooth, type Weights } from "./motion.ts";

// Longer head accents for the simulation only, not live reaction triggers.
const accents: Record<string, Weights> = {
  ...gestures,
  incline: { roll: 11 },
  turn_across: { yaw: -11 },
};

// A score contains names from the rig catalogue, never arbitrary morphs.
const masks = {
  leftBrow: /brow_.*_l$/,
  rightBrow: /brow_.*_r$/,
  brows: /brow_/,
  eyes: /^(eyes_|upper_lid_|lid_)/,
  nose: /^nose_/,
  cheeks: /^cheek_/,
  leftCorner: /^lip_corner_(puller|depressor)_l$/,
  rightCorner: /^lip_corner_(puller|depressor)_r$/,
  mouth: /lip_|^mouth_|^jaw_|^chin_|^dimpler_|^lips_/,
  face: /^(?!yaw$|pitch$|roll$|breath$)/,
  gesture: /./,
};
type Row = [
  start: number,
  name: string,
  zone: keyof typeof masks,
  drive: number,
  attack: number,
  hold: number,
  release: number,
];
type Track = { row: Row; weights: Weights };
export type Score = { tracks: Track[]; length: number; capture?: Capture };

export function readScore(input: unknown): Score | undefined {
  if (!Array.isArray(input)) {
    const capture = readCapture(input);
    if (capture)
      return { tracks: [], capture, length: capture.frames.length * 40 + 300 };
    return;
  }
  if (!input.length || input.length > 32) return;
  const tracks: Track[] = [];
  let length = 0;
  for (const row of input) {
    if (!Array.isArray(row) || row.length !== 7) return;
    const [start, name, zone, drive, attack, hold, release] = row as Row;
    const bank = zone === "gesture" ? accents : faces;
    if (
      typeof name !== "string" ||
      !Object.hasOwn(bank, name) ||
      typeof zone !== "string" ||
      !Object.hasOwn(masks, zone) ||
      ![start, attack, hold, release].every(Number.isSafeInteger) ||
      start < 0 ||
      hold < 0 ||
      attack < 60 ||
      release < 60 ||
      !Number.isFinite(drive) ||
      drive <= 0 ||
      drive > 1
    )
      return;
    length = Math.max(length, start + attack + hold + release);
    if (length > 15000) return;
    const weights = Object.fromEntries(
      Object.entries(bank[name]).filter(([key]) => masks[zone].test(key)),
    );
    if (!Object.keys(weights).length) return;
    tracks.push({ row: row as Row, weights });
  }
  return { tracks, length: Math.ceil(length / 20) * 20 + 300 };
}

// Absolute time makes scrubbing and slow motion independent of the frame rate.
// Normalize only contributions to the SAME channel, not the entire face.
export function sampleScore(
  score: Score,
  ms: number,
  base: Weights,
  gain: number,
  head: number,
  articulate = true,
) {
  if (score.capture && gain)
    return sampleCapture(score.capture, ms, base, gain, head, articulate);
  const pose = { ...base },
    sums: Weights = {},
    mass: Weights = {},
    active: Weights = {};
  for (const {
    row: [start, name, , drive, attack, hold, release],
    weights,
  } of score.tracks) {
    const t = ms - start;
    const k =
      drive *
      smooth(clamp(t / attack)) *
      smooth(clamp((attack + hold + release - t) / release));
    if (!k || !gain) continue;
    active[name] = Math.max(active[name] || 0, k);
    for (const key in weights) {
      sums[key] = (sums[key] || 0) + k * weights[key];
      mass[key] = (mass[key] || 0) + k;
    }
  }
  for (const key in sums) {
    const v = sums[key] / Math.max(1, mass[key]),
      prior = pose[key] || 0;
    if (key === "pitch" || key === "yaw" || key === "roll") {
      const delta = v * Math.min(gain, 1) * head;
      pose[key] = prior + delta;
      // Motion already aims at the camera for the base rotation. Compensate
      // only this extra turn, leaving deliberate glances and roll alone.
      if (delta && key !== "roll") {
        const axis = key === "yaw" ? "x" : "y";
        for (const side of ["l", "r"])
          pose[side + axis] =
            (base[side + axis] || 0) - delta * (axis === "x" ? 0.038 : 0.05);
      }
    } else if (key === "breath") pose[key] = prior + v * Math.min(gain, 1);
    else if (key.startsWith("eyes_closed_"))
      pose[key] = Math.max(prior, clamp(v * gain));
    else pose[key] = clamp(prior + (1 - prior) * v * gain);
  }
  for (const side of ["l", "r"]) {
    const lid = "upper_lid_raiser_" + side,
      shut = "eyes_closed_" + side;
    // Motion already attenuated its own lid contribution for spontaneous blinks.
    if (lid in sums || shut in sums) {
      const open = 1 - (pose[shut] || 0),
        prior = base[lid] || 0;
      pose[lid] =
        (prior * open) / Math.max(1e-6, 1 - (base[shut] || 0)) +
        ((pose[lid] || 0) - prior) * open;
    }
    for (const [a, b] of [
      ["outer_brow_raiser_", "brow_lowerer_"],
      ["lip_corner_puller_", "lip_corner_depressor_"],
    ]) {
      if (!(a + side in sums || b + side in sums)) continue;
      const cancel = Math.min(pose[a + side] || 0, pose[b + side] || 0);
      if (cancel) {
        pose[a + side] -= cancel;
        pose[b + side] -= cancel;
      }
    }
  }
  return { pose, layers: Object.entries(active).sort((a, b) => b[1] - a[1]) };
}
