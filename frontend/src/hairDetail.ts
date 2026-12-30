import { optionsG } from "./hairG.ts";

// Absent on older looks. Only the renderer and fixed E count are saved;
// comparison links override each independently without editing the avatar.
export type HairRendering = {
  renderer?: "classic" | "studio" | "d" | "e";
  strands?: number;
  locksG?: number[];
};
export const autoStrands = 10000;
export const maxStrands = 30000;
export function hairMode(query: URLSearchParams, saved: HairRendering) {
  return query.get("hair") ?? saved.renderer ?? "classic";
}

const switches = [
  "coverage",
  "pigment",
  "lighting",
  "fibres",
  "dynamics",
  "collisions",
] as const;
export function hairDetail(
  query: URLSearchParams,
  saved: HairRendering & { style?: string; tip?: string } = {},
  id = "",
) {
  const mode = hairMode(query, saved);
  const g = mode === "g" ? optionsG(query, saved, id) : undefined;
  const e = mode === "e" || mode === "f" || !!g;
  if (!e && mode !== "d") return;
  const enabled = Object.fromEntries(
    switches.map((key) => [key, e || query.get(key) !== "0"]),
  ) as Record<(typeof switches)[number], boolean>;
  if (!switches.some((k) => enabled[k])) return;
  function number(key: string, fallback: number, min: number, max: number) {
    const value = Number(query.get(key) || fallback);
    return Number.isFinite(value)
      ? Math.min(max, Math.max(min, value))
      : fallback;
  }
  const fixed = Number.isInteger(saved.strands) ? saved.strands : undefined;
  const count = Math.round(
    number("strands", fixed ?? autoStrands, 0, maxStrands),
  );
  const physicsE = e && query.get("physics") !== "d";
  const f = mode === "f" || g ? optionsF(query) : undefined;
  return {
    ...(g && f && activeF(f) ? { g } : {}),
    ...(f && activeF(f) ? { f } : {}),
    ...(e && (count || physicsE)
      ? {
          physicsE,
          strands: count,
          fixed:
            !!(f && activeF(f)) || query.has("strands") || fixed !== undefined,
          opticsE: query.get("optics") !== "d",
          oit: query.get("oit") === "1",
          layer: query.get("layer"),
          segments: Math.round(number("segments", 0, 0, 48)),
        }
      : {}),
    ...enabled,
    quality: query.get("quality") === "0" ? 0 : 1,
    gradient: number("gradient", 0.55, 0, 1),
    damping: number("damping", 1, 0.7, 1.5),
    margin: number("margin", 2, 0, 6),
  };
}
export type Detail = NonNullable<ReturnType<typeof hairDetail>>;

// Experimental link state only. It never becomes part of a saved groom.
export const switchesF = [
  "pigment",
  "roots",
  "clumps",
  "deep",
  "scatter",
] as const;
export const rangesF = {
  warmth: [0, 100, 25],
  rootPower: [0, 100, 45],
  rootMM: [0, 60, 23],
  cohesion: [0, 100, 68],
  separation: [0, 100, 65],
  shadow: [0, 100, 65],
  bounce: [0, 100, 45],
} as const;
export function optionsF(q: URLSearchParams) {
  const flags = Object.fromEntries(
    switchesF.map((k) => [k, q.get(k) !== "0"]),
  ) as Record<(typeof switchesF)[number], boolean>;
  const values = Object.fromEntries(
    Object.entries(rangesF).map(([k, [lo, hi, d]]) => {
      const n = Number(q.get(k) || d);
      return [k, Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d];
    }),
  ) as Record<keyof typeof rangesF, number>;
  const preset = q.get("blond");
  if (preset === "beige" || preset === "gold" || preset === "copper")
    values.warmth = preset === "beige" ? 0 : preset === "gold" ? 50 : 100;
  return {
    ...flags,
    ...values,
    natural: preset !== "art",
    size: q.get("map") === "512" ? 512 : 256,
    layers: q.get("layers") === "8" ? 8 : 4,
  };
}
export type OptionsF = ReturnType<typeof optionsF>;
export const activeF = (f: OptionsF) => switchesF.some((k) => f[k]);
