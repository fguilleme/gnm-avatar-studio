import type { lighting } from './light';

// Opt in per browser with localStorage.setItem('bust:' + id, 'classic') for an animated shirt.
// A /player?talk=1&id=…&bust=adaptive|classic|natural|portrait|off link overrides just that avatar.
// Never infer a fit from a display name or a shared mesh. Zero is an active fit.
const portrait = 1.16;
export function resolveBust(
  id: string, conversation: boolean, query: URLSearchParams,
  read: (key: string) => string | null = key => localStorage.getItem(key),
) {
  const disabled = { fit: undefined, animateTee: false };
  if (!id) return disabled;
  let preset = query.get('id') === id ? query.get('bust') : null;
  if (preset === null) {
    try { preset = read('bust:' + id); }
    catch { return disabled; } // Storage may be disabled in private browsing.
  }
  // Adaptive keeps the Player scale and drives the existing natural shoulders in Talk.
  const adaptive = preset === 'adaptive';
  const fit = !conversation ? undefined :
    preset === 'portrait' ? portrait : (adaptive || preset === 'natural') ? 0 : undefined;
  return { fit, animateTee: adaptive || preset === 'classic' };
}

export function bustFit(...args: Parameters<typeof resolveBust>) {
  return resolveBust(...args).fit;
}

// Classic conversations can shift for the composer without changing Player scale.
export function frameZoom(zoom: number, limit: number, conversation: boolean, fit: number | undefined, animateTee = false) {
  return conversation && (fit === undefined || animateTee) ? zoom : Math.min(zoom, limit);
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