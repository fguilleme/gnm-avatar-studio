import type { Avatar } from "./main";
import type { View } from "./Stage";
import { groom } from "./hair";
import { readLighting } from "./light";
import { readMakeup } from "./makeup";

export type Appearance = Pick<View, "hair" | "makeup" | "light">;
export type SharedLook = Appearance & { revision: number };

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

export function chooseLook(id: string, avatar?: Avatar): Appearance {
  const local = localLook(id, avatar);
  const saved = avatar?.look;
  const revision = Number(localStorage.getItem("lookRevision:" + id));
  if (!saved || saved.revision < revision) return local;
  const dirty = localStorage.getItem("lookDirty:" + id);
  if (saved.revision === revision && dirty) return local;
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
