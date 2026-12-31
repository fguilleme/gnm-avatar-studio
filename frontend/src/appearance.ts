import type { Avatar } from "./main";
import type { View } from "./Stage";
import { groom } from "./hair";
import { lighting, readLighting } from "./light";
import { readMakeup } from "./makeup";

export type Appearance = Pick<View, "hair" | "makeup" | "light">;
export type Draft = Appearance &
  Pick<View, "eyes" | "mouth" | "skin"> & { shape: Record<string, number> };
export type SharedLook = Appearance & {
  revision: number;
  morphology?: Draft["shape"];
  eyes?: Omit<NonNullable<View["eyes"]>, "debug" | "trace">;
  mouth?: Omit<NonNullable<View["mouth"]>, "debug">;
  skin?: Omit<NonNullable<View["skin"]>, "debug">;
};
import { settings } from "./attention";
import { validIris } from "./iris";
import { skinSettings } from "./skinSettings";
import { mouthSettings } from "./mouthSettings";

// A panel save is an explicit device override of this revision only.
export function face(
  id: string,
  look: Partial<SharedLook>,
  talking = false,
  q = new URLSearchParams(),
  local = true,
) {
  function raw(k: "eyes" | "mouth" | "skin") {
    const stored = local && localStorage.getItem(k + ":" + id);
    if (
      stored &&
      (!look[k] ||
        localStorage.getItem(k + "Revision:" + id) === String(look.revision))
    )
      return stored;
    return JSON.stringify(look[k] ?? {});
  }
  const eyes = settings(q, raw("eyes"), talking);
  eyes.iris = validIris(look.eyes?.iris);
  return {
    eyes,
    mouth: mouthSettings(q, raw("mouth")),
    skin: skinSettings(q, raw("skin")),
  };
}

// URL overrides affect the initial display, never an unrelated save.
// Compare individual effects so toggling one doesn't commit a preview of another.
export function withoutPreview(
  id: string,
  look: SharedLook | undefined,
  initial: View,
) {
  const base = face(id, look ?? {});
  function original<T extends object>(current: T, shown: T, stored: T): T {
    const result = { ...current };
    for (const key of Object.keys(current) as (keyof T)[]) {
      if (JSON.stringify(shown[key]) === JSON.stringify(current[key]))
        result[key] = stored[key];
    }
    return result;
  }
  return (value: Draft) => {
    const eyes = original(value.eyes!, initial.eyes!, base.eyes);
    eyes.effects = value.eyes!.effects.map((enabled, i) =>
      enabled === initial.eyes!.effects[i] ? base.eyes.effects[i] : enabled,
    );
    return {
      ...value,
      eyes,
      mouth: original(value.mouth!, initial.mouth!, base.mouth),
      skin: original(value.skin!, initial.skin!, base.skin),
    };
  };
}

export function snapshot({
  hair,
  makeup,
  light,
  shape,
  eyes,
  mouth,
  skin,
}: Draft) {
  const { debug, trace, ...optics } = eyes!;
  const { debug: mouthDebug, ...oral } = mouth!;
  const { debug: skinDebug, ...surface } = skin!;
  return {
    hair,
    makeup,
    light,
    morphology: shape,
    eyes: optics,
    mouth: oral,
    skin: surface,
  };
}

// Keep the existing keys for legacy edits, duplicated avatars and offline Player.
function localLook(id: string, avatar?: Avatar): Appearance {
  let hair = { ...groom, ...avatar?.hair_fit?.settings };
  try {
    hair = {
      ...hair,
      ...JSON.parse(localStorage.getItem("groom:" + id) || "{}"),
    };
  } catch {
    /* use the fitted preset */
  }
  return {
    hair,
    makeup: readMakeup(
      localStorage.getItem("makeup:" + id) ??
        JSON.stringify(avatar?.makeup ?? null),
    ),
    light: readLighting(localStorage.getItem("lighting:" + id)),
  };
}

export function cacheLook(id: string, look: Appearance) {
  localStorage.setItem("groom:" + id, JSON.stringify(look.hair));
  localStorage.setItem("makeup:" + id, JSON.stringify(look.makeup));
  localStorage.setItem("lighting:" + id, JSON.stringify(look.light));
}

export function acceptLook(id: string, saved: SharedLook) {
  cacheLook(id, saved);
  localStorage.setItem("lookRevision:" + id, String(saved.revision));
  localStorage.removeItem("lookDirty:" + id);
}

// Read-only: a regular Player must never accept, consume or expose Studio edits.
export function playerLook(id: string, avatar?: Avatar): Appearance {
  if (avatar?.look)
    return { ...avatar.look, hair: { ...groom, ...avatar.look.hair } };
  if (!avatar) {
    const pin = localStorage.getItem("savedLook:" + id);
    if (pin)
      try {
        return JSON.parse(pin);
      } catch {
        /* legacy pin */
      }
  }
  if (!localStorage.getItem("lookDirty:" + id)) return localLook(id, avatar);
  return {
    hair: { ...groom, ...avatar?.hair_fit?.settings },
    makeup: readMakeup(JSON.stringify(avatar?.makeup ?? null)),
    light: lighting,
  };
}

export function chooseLook(id: string, avatar?: Avatar): Appearance {
  const local = localLook(id, avatar);
  const saved = avatar?.look;
  const revision = Number(localStorage.getItem("lookRevision:" + id));
  if (!saved) return local;
  if (saved.revision < revision)
    return { ...saved, hair: { ...groom, ...saved.hair } };
  const dirty = localStorage.getItem("lookDirty:" + id);
  if (saved.revision === revision && dirty) return { ...saved, ...local };
  const next = { ...saved, hair: { ...groom, ...saved.hair } };
  if (saved.revision === revision) return next;
  // Another device saved a newer look. Retain one recoverable local draft,
  // including pre-sync edits which have no revision marker yet.
  const legacy =
    !revision &&
    ["groom:", "makeup:", "lighting:"].some(
      (k) => localStorage.getItem(k + id) !== null,
    );
  try {
    if (legacy || dirty)
      localStorage.setItem("lookDraft:" + id, JSON.stringify(local));
    acceptLook(id, next);
  } catch {
    // A full browser cache must not stop a shared avatar from rendering.
  }
  return next;
}
