export const modes = ["a", "b", "c"] as const,
  profiles = ["auto", "desktop", "mobile"] as const,
  diagnostics = [
    "final",
    "source",
    "regions",
    "normal",
    "roughness",
    "diffuse",
    "specular",
    "scatter",
    "thin",
  ] as const;
export const controls = {
  relief: "Skin relief",
  roughness: "Skin roughness",
  correction: "Light correction",
  scatter: "Diffusion",
  radius: "Radius (mm)",
  transmission: "Thin transmission",
};
export type Skin = {
  mode: (typeof modes)[number];
  profile: (typeof profiles)[number];
  debug: (typeof diagnostics)[number];
} & Record<keyof typeof controls, number>;
export const defaults: Skin = {
  mode: "a",
  profile: "auto",
  debug: "final",
  relief: 0.52,
  roughness: 0.5,
  correction: 0,
  scatter: 0.56,
  radius: 2.4,
  transmission: 0.36,
};
export function skinSettings(q: URLSearchParams, raw: string | null): Skin {
  let data: Partial<Skin> = {};
  try {
    data = JSON.parse(raw || "{}") ?? {};
  } catch {
    /* Corrupt preferences use the historical look. */
  }
  const result: Skin = {
    ...defaults,
    mode:
      modes.find((k) => k === (q.get("skin") ?? data.mode)) ?? defaults.mode,
    profile:
      profiles.find((k) => k === (q.get("skinProfile") ?? data.profile)) ??
      defaults.profile,
    debug: diagnostics.find((k) => k === q.get("skinDebug")) ?? defaults.debug,
  };
  for (const k of Object.keys(controls) as (keyof typeof controls)[]) {
    const n = data[k];
    if (typeof n === "number" && Number.isFinite(n))
      result[k] = Math.max(0, Math.min(k === "radius" ? 4 : 1, n));
  }
  return result;
}
export function activeSkin(
  o: Skin,
  valid: boolean,
  width = 0,
  hdr = false,
  lut = true,
) {
  if (!valid || o.mode === "a") return "A";
  if (o.mode !== "c" || !o.scatter) return "B";
  if (hdr && (o.profile === "desktop" || (o.profile === "auto" && width > 820)))
    return "C desktop";
  return lut ? "C mobile" : "B";
}
