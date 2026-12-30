import { groom, softBobLook, textureBase, type Groom } from "./hair.ts";

// Absolute sizes in the guide's millimetre space. Cut families used to encode
// some of this texture in their names. Only convert to offsets at the boundary.
const textures = {
  Straight: {
    wave: 0,
    wavelength: 145,
    radius: 0,
    frequency: 3,
    straight: 42,
    tips: 70,
    irregular: 18,
    shrinkage: 0,
  },
  "Slight wave": {
    wave: 5,
    wavelength: 145,
    radius: 0,
    frequency: 3,
    straight: 33,
    tips: 84,
    irregular: 24,
    shrinkage: 40,
  },
  Wavy: {
    wave: 11,
    wavelength: 108,
    radius: 0,
    frequency: 3,
    straight: 20,
    tips: 92,
    irregular: 28,
    shrinkage: 58,
  },
  "Loose curls": {
    wave: 4,
    wavelength: 128,
    radius: 11,
    frequency: 3,
    straight: 18,
    tips: 95,
    irregular: 24,
    shrinkage: 62,
  },
  "Defined curls": {
    wave: 2,
    wavelength: 102,
    radius: 9,
    frequency: 5,
    straight: 12,
    tips: 104,
    irregular: 20,
    shrinkage: 72,
  },
  "Tight curls": {
    wave: 1,
    wavelength: 80,
    radius: 6,
    frequency: 9,
    straight: 5,
    tips: 110,
    irregular: 19,
    shrinkage: 92,
  },
};
export const curlNames = Object.keys(textures);

export function curlPreset(style: string, name: string) {
  const base = textureBase(style);
  const preset = textures[name as keyof typeof textures];
  const crownTexture = preset.radius
    ? style.startsWith("short")
      ? 95
      : 65
    : preset.wave
      ? 48
      : 0;
  return {
    ...preset,
    crownTexture,
    wave: preset.wave - base.wave,
    radius: preset.radius - base.radius,
  };
}

// Set the silhouette only on an explicit selection. Never re-fit an old look
// on load, or carry a previous cut's bangs, layering or curl into the new one.
const cuts: Record<string, Partial<Groom>> = {
  bald: { sway: 0 },
  buzz: { sway: 0, volume: 74, ear: 0, clump: 90 },
  pixie: {
    sway: 21,
    ear: 28,
    lift: 8,
    crown: 112,
    part: 36,
    sweep: -16,
    layers: 48,
  },
  crop: {
    sway: 14,
    volume: 89,
    ear: 12,
    sides: 86,
    back: 88,
    lift: 4,
    part: 34,
  },
  shortWavy: {
    sway: 21,
    volume: 99,
    ear: 30,
    lift: 8,
    wavelength: 72,
    straight: 9,
    wave: 2,
  },
  shortCurly: {
    sway: 18,
    volume: 102,
    ear: 36,
    lift: 7,
    topVolume: 104,
    straight: 3,
    radius: 3,
    frequency: 6,
  },
  bob: {
    sway: 34,
    length: 111,
    back: 94,
    sides: 105,
    variation: 22,
    ear: 90,
    layers: 9,
    spread: 3,
    part: 24,
  },
  lob: {
    sway: 43,
    sides: 106,
    back: 97,
    ear: 88,
    layers: 16,
    spread: 4,
    part: -18,
  },
  softBob: { ...softBobLook, sway: 43, layers: 27, variation: 30, tips: 86 },
  medium: { sway: 47, volume: 92, lift: 4, ear: 84, spread: 1, layers: 20 },
  wavy: { sway: 49, layers: 31, ear: 85, spread: 4, sideVolume: 106 },
  mediumCurly: {
    sway: 38,
    layers: 32,
    ear: 89,
    sideVolume: 114,
    volume: 104,
    length: 108,
  },
  long: {
    sway: 64,
    lift: 3,
    topVolume: 90,
    volume: 92,
    spread: 0,
    ear: 88,
    layers: 25,
    variation: 28,
  },
  longWavy: {
    sway: 60,
    lift: 5,
    layers: 35,
    ear: 89,
    wavelength: 125,
    straight: 24,
    spread: 3,
  },
  longCurly: {
    sway: 48,
    topVolume: 95,
    sideVolume: 103,
    ear: 90,
    length: 110,
    layers: 27,
    spread: 2,
    density: 110,
    clump: 102,
    irregular: 32,
    frequency: 4,
  },
  pony: { sway: 57, volume: 79, lift: 2, spread: 10, ear: 5 },
  bun: { sway: 6, volume: 90, lift: 2, ear: 3 },
  tied: { sway: 34, volume: 83, lift: 3, spread: 5, ear: 10 },
};

const cutKeys: (keyof typeof groom)[] = [
  "length",
  "sides",
  "front",
  "back",
  "crown",
  "layers",
  "sway",
  "topVolume",
  "sideVolume",
  "rearVolume",
  "volume",
  "lift",
  "spread",
  "density",
  "clump",
  "variation",
  "part",
  "direction",
  "sweep",
  "asym",
  "flow",
  "ear",
  "bangs",
  "fringe",
  "fringeMode",
  "fringeDirection",
  "sculpt",
  "fringeTrim",
  "fringeComb",
  "wave",
  "wavelength",
  "radius",
  "frequency",
  "straight",
  "tips",
  "irregular",
  "shrinkage",
  "crownTexture",
];

export function cutSettings(h: Partial<Groom>) {
  return Object.fromEntries(cutKeys.map((k) => [k, h[k] ?? groom[k]]));
}

export function cutPreset(style: string, fit?: Partial<Groom>): Partial<Groom> {
  if (style === "auto") return { ...cutSettings(fit ?? groom), style };
  const texture = style.endsWith("Curly")
    ? "Defined curls"
    : /wavy$/i.test(style)
      ? "Wavy"
      : ["softBob", "lob", "pixie"].includes(style)
        ? "Slight wave"
        : "Straight";
  return {
    ...cutSettings(groom),
    ...curlPreset(style, texture),
    clump: 91,
    ...cuts[style],
    style,
  };
}
