import type { lighting } from './light';

// Opt in per browser with localStorage.setItem('bust:' + id, 'portrait') or use 'natural'.
// A /player?talk=1&id=…&bust=natural|portrait|off link overrides just that avatar.
// Never infer a fit from a display name or a shared mesh. Zero is an active fit.
const portrait = 1.16;
export function bustFit(
  id: string, conversation: boolean, query: URLSearchParams,
  read: (key: string) => string | null = key => localStorage.getItem(key),
) {
  if (!id || !conversation) return undefined;
  let preset = query.get('id') === id ? query.get('bust') : null;
  if (preset === null) {
    try { preset = read('bust:' + id); }
    catch { return undefined; } // Storage may be disabled in private browsing.
  }
  return preset === 'portrait' ? portrait : preset === 'natural' ? 0 : undefined;
}

// Classic conversations can shift for the composer without changing Player scale.
export function frameZoom(zoom: number, limit: number, conversation: boolean, fit: number | undefined) {
  return conversation && fit === undefined ? zoom : Math.min(zoom, limit);
}

export function portraitLight(fit: number | undefined, light: typeof lighting, mode: string | null, draft: boolean) {
  if (draft || fit !== portrait) return false;
  if (mode !== null) return mode === 'model';
  // Only adapt the validated saved setup; later Studio edits take precedence.
  return light.rig === 'studio' && light.tone === 'neutral' &&
    light.exposure === 176 && light.reflection === 55;
}

// Couple lateral weight to the final pose, in degrees. No independent clock.
export function bodyDrive(roll: number, yaw: number): [number, number, number] {
  return [Math.min(1, Math.max(0, roll / 12)), Math.min(1, Math.max(0, -roll / 12)),
    Math.max(-1, Math.min(1, yaw / 30))];
}