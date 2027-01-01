export function quantize(raw: string, min: number, max: number, step: number) {
  const text = raw.trim().replace(",", ".");
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(text)) return null;
  const n = Number(text);
  if (!Number.isFinite(n)) return null;
  const ticks = Math.round((n - min) / step + 1e-9);
  return Number(Math.max(min, Math.min(max, min + ticks * step)).toFixed(6));
}
