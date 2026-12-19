// Signed pigment adjustments in sRGB. Scale with local luminance so natural
// creases, skin texture and highlights survive the colour wash.
export const shades = {
  rose: {
    name: "Rosé",
    color: "#cc7085",
    lips: [17, -63, -23],
    cheeks: [17, -36, -13],
    eyes: [-52, -79, -54],
  },
  peach: {
    name: "Pêche",
    color: "#e3926d",
    lips: [25, -39, -44],
    cheeks: [24, -22, -32],
    eyes: [-43, -67, -73],
  },
  berry: {
    name: "Prune",
    color: "#974960",
    lips: [-16, -85, -27],
    cheeks: [7, -44, -10],
    eyes: [-71, -95, -63],
  },
};
export type Makeup = {
  shade: keyof typeof shades;
  lips: number;
  cheeks: number;
  eyes: number;
};
export const bare: Makeup = { shade: "rose", lips: 0, cheeks: 0, eyes: 0 };
export const worn = (m: Makeup) => !!(m.lips || m.cheeks || m.eyes);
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
    palette = shades[m.shade];
  for (let y = 0, i = 0; y < area.height; y++)
    for (let x = 0; x < area.width; x++, i += 4) {
      const [a, b, c] = masks(
        ((x + x0 + 0.5) * 1024) / w,
        ((y + y0 + 0.5) * 1024) / h,
      );
      if (!a && !b && !c) continue;
      const light = Math.min(
        1.15,
        (data[i] * 0.3 + data[i + 1] * 0.6 + data[i + 2] * 0.1) / 140,
      );
      for (let k = 0; k < 3; k++)
        data[i + k] +=
          light *
          0.01 *
          (a * m.lips * palette.lips[k] +
            b * m.cheeks * palette.cheeks[k] +
            c * m.eyes * palette.eyes[k]);
    }
  ctx.putImageData(area, x0, y0);
  return canvas;
}
