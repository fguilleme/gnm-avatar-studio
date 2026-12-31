import type { View } from "./Stage";

// Only the primary Studio canvas registers a frame. Keep the GLB that was
// actually decoded (including offline pins), not a mutable library URL.
type Frame = { id: string; rig: Blob; view: View; query: URLSearchParams };
const frames = new WeakMap<HTMLCanvasElement, Frame>();
export function rendered(el: HTMLCanvasElement, frame: Frame) {
  frames.set(el, frame);
}
export const trialKey =
  location.pathname === "/player"
    ? new URLSearchParams(location.hash.slice(1)).get("draft")
    : null;
export const unavailable =
  "Draft unavailable or incompatible. Return to Studio and try again.";
export function tryConversation(
  id: string,
  expected: View["makeup"],
  expectedHair: View["hair"],
  expectedEyes?: View["eyes"],
) {
  const canvas = document.querySelector<HTMLCanvasElement>(
    ".app main .surface > canvas",
  );
  const frame = canvas && frames.get(canvas);
  if (
    !frame ||
    frame.id !== id ||
    frame.view.makeup !== expected ||
    frame.view.hair !== expectedHair ||
    (expectedEyes && frame.view.eyes !== expectedEyes) ||
    canvas?.dataset.ready !== "true"
  )
    throw Error("Wait for the avatar to finish loading.");
  const { hair, makeup, light, eyes, mouth, skin, preview, bg } = frame.view;
  const key = crypto.randomUUID();
  const payload = {
    version: 1,
    id,
    key,
    query: frame.query.toString(),
    view: { hair, makeup, light, eyes, mouth, skin, preview, bg },
  };
  // A tab-local capability; no settings, portrait or rig in HTTP requests.
  // Blob URLs avoid the Web Storage quota for large morphology buffers.
  const tab = window.open("about:blank", "_blank");
  if (!tab) throw Error("Allow pop-ups to try this draft.");
  const rig = URL.createObjectURL(frame.rig);
  const data = URL.createObjectURL(
    new Blob([JSON.stringify({ ...payload, rig })]),
  );
  const release = () => {
    URL.revokeObjectURL(data);
    URL.revokeObjectURL(rig);
  };
  try {
    tab.opener = null;
    tab.sessionStorage.setItem("gnm-trial:" + key, JSON.stringify({ data }));
    tab.location.replace(
      "/player?talk=1&id=" + encodeURIComponent(id) + "#draft=" + key,
    );
    const timer = window.setInterval(() => {
      if (tab.closed) {
        clearInterval(timer);
        release();
      }
    }, 2000);
  } catch (e) {
    tab.close();
    release();
    throw e;
  }
}
export async function readTrial(id: string) {
  const { data } = JSON.parse(
    sessionStorage.getItem("gnm-trial:" + trialKey) ?? "null",
  );
  const local = (x: unknown) =>
    typeof x === "string" && x.startsWith("blob:" + location.origin + "/");
  if (!trialKey || !local(data)) throw Error(unavailable);
  const snapshot = await (await fetch(data)).json();
  const { view, query, rig } = snapshot;
  if (
    !local(rig) ||
    snapshot.key !== trialKey ||
    snapshot.id !== id ||
    snapshot.version !== 1 ||
    typeof query !== "string" ||
    !view?.hair?.style ||
    !view.makeup?.shade ||
    !view.light?.rig ||
    !view.eyes?.mode ||
    !view.skin?.mode ||
    !view.mouth?.mode ||
    (view.preview && view.preview.id !== id)
  )
    throw Error(unavailable);
  return { ...view, trial: { rig, query } } as View;
}
