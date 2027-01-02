import type { lighting } from './light';

export const bustModes = {
  default: ['Default · Browser', 'Use the previous preference for this avatar on this browser, or a fixed shirt if none is set.'],
  off: ['Off · Fixed', 'Keep a fixed shirt in both modes. Head and facial animation stay on.'],
  classic: ['Classic · Animated', 'Animate the shirt and shoulders in both modes. Keep the collar anchored and the same zoom.'],
  natural: ['Natural', 'Fixed shirt in Player. In conversation, show moving shoulders with a wider frame and saved lighting.'],
  portrait: ['Portrait', 'Fixed shirt in Player. In conversation, widen the frame and add shoulder definition and portrait lighting where compatible.'],
  adaptive: ['Adaptive', 'Animate the shirt in Player and bare shoulders in conversation. Keep the same zoom and lighting.'],
} as const;
export type BustMode = keyof typeof bustModes;
// Opt in per browser with localStorage.setItem('bust:' + id, 'classic') for an animated shirt.
// A /player?talk=1&id=…&bust=adaptive|classic|natural|portrait|off link overrides just that avatar.
// Never infer a fit from a display name or a shared mesh. Zero is an active fit.
const portrait = 1.16;
export function resolveBust(
  id: string, conversation: boolean, query: URLSearchParams,
  read: (key: string) => string | null = key => localStorage.getItem(key),
  saved: BustMode = 'default', draft = false,
) {
  const disabled = { fit: undefined, animateTee: false };
  if (!id) return disabled;
  // A trial owns its snapshot. Links never overwrite the profile.
  const link = !draft && query.get('id') === id ? query.get('bust') : null;
  let preset = link && Object.hasOwn(bustModes, link) && link !== 'default' ? link : saved === 'default' ? null : saved;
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