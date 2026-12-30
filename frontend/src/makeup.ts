// Signed pigment adjustments in sRGB. Scale with local luminance so natural
// creases, skin texture and highlights survive the colour wash.
export const shades = {
  rose: {
    name: "Rose",
    color: "#cc7085",
    lips: [17, -63, -23],
    cheeks: [17, -36, -13],
    eyes: [-52, -79, -54],
  },
  peach: {
    name: "Peach",
    color: "#e3926d",
    lips: [25, -39, -44],
    cheeks: [24, -22, -32],
    eyes: [-43, -67, -73],
  },
  berry: {
    name: "Plum",
    color: "#974960",
    lips: [-16, -85, -27],
    cheeks: [7, -44, -10],
    eyes: [-71, -95, -63],
  },
};
export const zones = ["lips", "eyes", "liner", "cheeks"] as const;
export type Zone = (typeof zones)[number];
type Shade = keyof typeof shades;
export type Makeup = {
  tones?: Partial<Record<Zone, Shade>>;
  liner?: number;
  wing?: boolean;
  mascara?: number;
  shade: keyof typeof shades;
  lips: number;
  cheeks: number;
  eyes: number;
};
export const bare: Makeup = { shade: "rose", lips: 0, cheeks: 0, eyes: 0 };
export const worn = (m: Makeup) =>
  !!(m.lips || m.cheeks || m.eyes || m.liner || m.mascara);
export const tone = (m: Makeup, z: Zone) => m.tones?.[z] ?? m.shade;
export const looks: { name: string; value: Makeup }[] = [
  { name: "Veil", value: { shade: "rose", lips: 21, cheeks: 16, eyes: 9 } },
  {
    name: "Apricot",
    value: { shade: "peach", lips: 74, cheeks: 38, eyes: 28, liner: 18 },
  },
  {
    name: "Flick",
    value: {
      shade: "berry",
      lips: 26,
      cheeks: 9,
      eyes: 48,
      liner: 100,
      tones: { lips: "peach" },
    },
  },
  {
    name: "Bloom",
    value: { shade: "rose", lips: 85, cheeks: 45, eyes: 38, liner: 42 },
  },
  {
    name: "Velvet",
    value: {
      shade: "berry",
      lips: 100,
      cheeks: 32,
      eyes: 96,
      liner: 96,
      tones: { liner: "rose" },
    },
  },
];
export const inks = { rose: 0x26171e, peach: 0x452817, berry: 0x100d17 };
function overrides(raw: unknown) {
  const tones: Makeup["tones"] = {};
  if (raw && typeof raw === "object")
    for (const zone of zones) {
      const value = (raw as Record<string, unknown>)[zone];
      if (typeof value === "string" && Object.hasOwn(shades, value))
        tones[zone] = value as Shade;
    }
  return Object.keys(tones).length ? { tones } : {};
}
export function readMakeup(raw: string | null): Makeup {
  const amount = (x: number) =>
    Number.isFinite(x) ? Math.max(0, Math.min(100, x)) : 0;
  try {
    const m = JSON.parse(raw || "null");
    if (m && typeof m.shade === "string" && Object.hasOwn(shades, m.shade))
      return {
        shade: m.shade,
        lips: amount(m.lips),
        cheeks: amount(m.cheeks),
        eyes: amount(m.eyes),
        ...(amount(m.liner) ? { liner: amount(m.liner) } : {}),
        ...(m.wing === true ? { wing: true } : {}),
        ...(amount(m.mascara) ? { mascara: amount(m.mascara) } : {}),
        ...overrides(m.tones),
      };
  } catch {}
  return bare;
}
function ease(t: number) {
  t = Math.min(1, Math.max(0, t));
  return t * t * (3 - 2 * t);
}
// All GNM HEAD rigs share the same skin chart (UDIM 1001, top-left
// origin). Keep the mouth opening, sclera, brow and nose unpainted.
export function masks(u: number, v: number) {
  const x = Math.abs(u - 512);
  let lips = 0,
    cheeks = 0,
    eyes = 0;
  if (v > 520 && v < 565 && x < 54) {
    const d = x / 51;
    const top = 525 + 20 * d * d + 2 * Math.exp(-((x / 7) ** 2));
    const bottom = 561 - 16 * d ** 1.65;
    const inner = 540 + 5 * d * d;
    lips =
      ease((v - top + 2) / 5) *
      ease((bottom - v + 2) / 6) *
      ease((53 - x) / 9) *
      ease((Math.abs(v - inner) - 2 * (1 - d)) / 2.5);
  }
  if (v > 393 && v < 499) {
    const dx = x - 101,
      dy = v - 447 + dx * 0.4;
    cheeks = ease(1 - (dx / 64) ** 2 - (dy / 42) ** 2);
  }
  if (v > 337 && v < 391) {
    const dx = x - 75;
    const line = 359 + 0.021 * dx * dx - 0.2 * dx;
    const depth = line - v;
    eyes =
      ease((depth + 2) / 5) *
      ease((22 - depth) / 17) *
      ease((38 - Math.abs(dx - 3)) / 16) *
      ease((383 - v) / 14);
  }
  return [lips, cheeks, eyes];
}

// GNM HEAD Skin 1001. Consecutive _GNM_ID edges on the upper lid,
// inner to outer; UVs in 1024 chart coordinates, not screen positions.
export const rims = [
  [
    [4923, 564.21, 374.1],
    [4922, 566.56, 370.47],
    [4924, 569.48, 367.02],
    [4925, 572.87, 364.03],
    [4926, 576.76, 361.81],
    [4905, 580.95, 360.27],
    [4906, 585.28, 359.42],
    [4907, 589.71, 359.35],
    [4908, 594, 359.88],
    [4909, 598.18, 360.95],
    [4910, 602.08, 362.64],
    [4911, 605.76, 364.97],
    [4932, 608.97, 368.08],
    [4933, 611.64, 371.05],
    [4882, 614.09, 373.6],
    [4883, 616.57, 375.43],
  ],
  [
    [11051, 459.78, 374.1],
    [11050, 457.43, 370.47],
    [11052, 454.51, 367.02],
    [11053, 451.12, 364.03],
    [11054, 447.23, 361.81],
    [11033, 443.04, 360.27],
    [11034, 438.71, 359.42],
    [11035, 434.29, 359.35],
    [11036, 429.99, 359.88],
    [11037, 425.81, 360.95],
    [11038, 421.92, 362.64],
    [11039, 418.23, 364.97],
    [11060, 415.02, 368.08],
    [11061, 412.35, 371.05],
    [11010, 409.9, 373.6],
    [11011, 407.42, 375.43],
  ],
] as const;

// A narrow ribbon on the skin side. Only alpha varies with the slider.
export function linerMask(u: number, v: number, wing = false, aa = 0.16) {
  if (v < 352 || v > 378 || Math.abs(u - 512) < 51 || Math.abs(u - 512) > 114)
    return 0;
  const side = u > 512 ? 1 : -1,
    path = rims[side === 1 ? 0 : 1];
  const end = path[path.length - 1];
  const tip = (u - end[1]) * side;
  let alpha = 0;
  if (wing && tip >= -4 && tip < 7) {
    const t = (tip + 4) / 11;
    const center = end[2] - 2.25 + 4.1 * t - 9.2 * t * t;
    alpha =
      ease((t + 0.02) / 0.16) *
      ease((1 - t) / 0.16) *
      ease((1.32 * (1 - t) + aa - Math.abs(center - v)) / (2 * aa));
  }
  for (let k = 1; k < path.length; k++) {
    const [, x, y] = path[k - 1],
      [, x1, y1] = path[k];
    const f = (u - x) / (x1 - x);
    if (f < 0 || f > 1) continue;
    const t = (k - 1 + f) / (path.length - 1);
    const radius =
      (0.29 + 0.48 * ease(t / 0.72)) * (1 - 0.46 * ease((t - 0.8) / 0.2));
    const dist = (v - y - f * (y1 - y)) / Math.hypot(1, (y1 - y) / (x1 - x));
    return Math.max(
      alpha,
      ease(t / 0.14) *
        ease((1 - t) / 0.085) *
        ease((radius + aa - Math.abs(dist - 0.27)) / (2 * aa)),
    );
  }
  return alpha;
}

// Draw from the untouched source every time, never from a previous tint.
export function paint(
  source: CanvasImageSource & { width: number; height: number },
  m: Makeup,
  canvas = document.createElement("canvas"),
) {
  const w = source.width,
    h = source.height;
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(source, 0, 0);
  const x0 = Math.floor(w * 0.33),
    y0 = Math.floor(h * 0.32);
  const area = ctx.getImageData(
    x0,
    y0,
    Math.ceil(w * 0.34),
    Math.ceil(h * 0.24),
  );
  const data = area.data,
    lips = shades[tone(m, "lips")].lips,
    cheeks = shades[tone(m, "cheeks")].cheeks,
    eyes = shades[tone(m, "eyes")].eyes,
    ink = inks[tone(m, "liner")];
  for (let y = 0, i = 0; y < area.height; y++)
    for (let x = 0; x < area.width; x++, i += 4) {
      const [a, b, c] = masks(
        ((x + x0 + 0.5) * 1024) / w,
        ((y + y0 + 0.5) * 1024) / h,
      );
      const line = m.liner
        ? m.liner *
          linerMask(
            ((x + x0 + 0.5) * 1024) / w,
            ((y + y0 + 0.5) * 1024) / h,
            m.wing,
            (0.5 * 1024) / w,
          )
        : 0;
      if (!a && !b && !c && !line) continue;
      const light = Math.min(
        1.15,
        (data[i] * 0.3 + data[i + 1] * 0.6 + data[i + 2] * 0.1) / 140,
      );
      for (let k = 0; k < 3; k++) {
        data[i + k] +=
          light *
          0.01 *
          (a * m.lips * lips[k] +
            b * m.cheeks * cheeks[k] +
            c * m.eyes * eyes[k]);
        if (line)
          data[i + k] +=
            ((((ink >> (16 - 8 * k)) & 255) - data[i + k]) * line) / 100;
      }
    }
  ctx.putImageData(area, x0, y0);
  return canvas;
}
