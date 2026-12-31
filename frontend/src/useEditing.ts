import {
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { groom } from "./hair";
import { Journal, shortcut } from "./editing";
import {
  cacheLook,
  face,
  snapshot,
  withoutPreview,
  type Draft,
  type SharedLook,
} from "./appearance";
import type { Avatar } from "./main";
import type { View } from "./Stage";
function signature(value: Draft) {
  return value.eyes ? JSON.stringify(snapshot(value)) : "";
}
function session(v: View, a?: Avatar) {
  const { hair, makeup, light, eyes, mouth, skin } = v;
  const history = new Journal<Draft>({
    hair,
    makeup,
    light,
    eyes,
    mouth,
    skin,
    shape: a?.morphology ?? {},
  });
  const dirty = a && localStorage.getItem("lookDirty:" + a.id);
  return {
    history,
    submitted: withoutPreview(a?.id ?? "", a?.look, v),
    revision: a?.look?.revision,
    saved: dirty
      ? a?.look
        ? signature({
            ...a.look,
            ...face(a.id, a.look, false, undefined, false),
            shape: a.morphology ?? {},
            hair: { ...groom, ...a.look.hair },
          })
        : ""
      : signature(history.current),
  };
}
export function useEditing(
  a: Avatar | undefined,
  v: View,
  setView: Dispatch<SetStateAction<View>>,
) {
  const id = a?.id ?? "";
  const sessions = useRef(new Map<string, ReturnType<typeof session>>());
  let state = sessions.current.get(id);
  if (!state || state.revision !== a?.look?.revision) {
    state = session(v, a);
    sessions.current.set(id, state);
  }
  const entry = state,
    h = entry.history;
  const [, redraw] = useState(0);
  useLayoutEffect(() => {
    const { shape, ...groups } = h.current;
    if (id)
      setView((prev) => ({ ...prev, inspectMakeup: undefined, ...groups }));
    return () => h.end();
  }, [id, h]);
  function persist(next: Draft) {
    if (
      Number(localStorage.getItem("lookRevision:" + id)) > (entry.revision ?? 0)
    )
      return;
    cacheLook(id, next);
    if (signature(next) === entry.saved)
      localStorage.removeItem("lookDirty:" + id);
    else localStorage.setItem("lookDirty:" + id, "1");
  }
  function show(next: Draft) {
    const { shape, ...groups } = next;
    if (id) {
      try {
        persist(next);
      } catch {
        /* Cache quota must not block editing. */
      }
    }
    setView((prev) => ({ ...prev, inspectMakeup: undefined, ...groups }));
  }
  function edit(patch: Partial<Draft>) {
    if (!id) {
      setView((prev) => ({ ...prev, ...patch }));
      return;
    }
    const next = { ...h.current, ...patch };
    if (JSON.stringify(next) === JSON.stringify(h.current)) return;
    h.push(next);
    show(next);
  }
  function saved(look: SharedLook, submitted: Draft) {
    entry.saved = signature(submitted);
    entry.revision = look.revision;
    // A pin owns its rig and snapshot together. Refresh both via Save offline.
    if (Number(localStorage.getItem("lookRevision:" + id)) > look.revision)
      return;
    localStorage.setItem("lookRevision:" + id, String(look.revision));
    persist(h.current);
    redraw((n) => n + 1);
  }
  const update: Dispatch<SetStateAction<View>> = (value) => {
    const next = typeof value === "function" ? value(v) : value;
    const { hair, makeup, light, eyes, mouth, skin } = next;
    edit({ hair, makeup, light, eyes, mouth, skin });
    if (next.reset !== v.reset)
      setView((prev) => ({ ...prev, angle: next.angle, reset: next.reset }));
  };
  function step(direction: "undo" | "redo") {
    show(h[direction]());
  }
  useLayoutEffect(() => {
    const range = (e: Event) =>
      e.target instanceof HTMLInputElement && e.target.type === "range";
    const start = (e: Event) => {
      if (range(e)) h.start();
    };
    const end = () => h.end();
    function key(e: KeyboardEvent) {
      if (range(e) && !e.repeat && /^(Arrow|Page|Home|End)/.test(e.key))
        h.start();
      const action = shortcut(e),
        t = e.target;
      if (
        !action ||
        !id ||
        !(t instanceof HTMLElement) ||
        t.isContentEditable ||
        t.closest(
          "textarea,[role=textbox],input:not([type=range]):not([type=checkbox]):not([type=button])",
        )
      )
        return;
      e.preventDefault();
      step(action);
    }
    window.addEventListener("keydown", key);
    window.addEventListener("pointerdown", start, true);
    const ends = ["pointerup", "pointercancel", "keyup", "blur"] as const;
    ends.forEach((k) => window.addEventListener(k, end));
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("pointerdown", start, true);
      ends.forEach((k) => window.removeEventListener(k, end));
    };
  });
  return {
    edit,
    submitted: entry.submitted,
    update,
    saved,
    step,
    h,
    forget: (key: string) => sessions.current.delete(key),
  };
}
