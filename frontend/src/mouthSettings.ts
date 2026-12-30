export const modes = ["a", "b", "c"] as const,
  profiles = ["auto", "desktop", "mobile"] as const,
  diagnostics = [
    "final",
    "materials",
    "mask",
    "normal",
    "depth",
    "contour",
    "direct",
    "ambient",
    "internal",
  ] as const;
export const controls = {
  relief: "Lip relief",
  tint: "Ivory tone",
  occlusion: "Occlusion",
  transmission: "Incisal transmission",
  scatter: "Local diffusion",
  wet: "Wet film",
};
export type Mouth = {
  mode: (typeof modes)[number];
  profile: (typeof profiles)[number];
  debug: (typeof diagnostics)[number];
} & Record<keyof typeof controls, number>;
export const defaults: Mouth = {
  mode: "a",
  profile: "auto",
  debug: "final",
  relief: 0.52,
  tint: 0.45,
  occlusion: 1,
  transmission: 0.55,
  scatter: 0.42,
  wet: 0.45,
};
export function mouthSettings(
  q: URLSearchParams,
  raw: string | null,
  previous = defaults.mode,
): Mouth {
  let data: Partial<Mouth> = {};
  try {
    const d = JSON.parse(raw || "{}");
    if (d && typeof d === "object") data = d;
  } catch {
    /* Ignore invalid local data. */
  }
  const mode = q.get("mouth") ?? data.mode,
    profile = q.get("mouthProfile") ?? data.profile,
    debug = q.get("mouthDebug");
  const result = {
    ...defaults,
    mode: modes.find((m) => m === mode) ?? previous,
    profile: profiles.find((p) => p === profile) ?? defaults.profile,
    debug: diagnostics.find((d) => d === debug) ?? defaults.debug,
  };
  for (const k of Object.keys(controls) as (keyof typeof controls)[]) {
    const n = data[k];
    if (typeof n === "number" && Number.isFinite(n))
      result[k] = Math.max(0, Math.min(1, n));
  }
  return result;
}
export function effective(o: Mouth, material: boolean, contour: boolean) {
  if (!material || o.mode === "a") return "a";
  return o.mode === "c" &&
    contour &&
    (o.occlusion || o.transmission || o.scatter || o.wet)
    ? "c"
    : "b";
}
