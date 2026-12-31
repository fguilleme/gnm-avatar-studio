import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { SkinnedMesh } from "three";

// Keep the large binary transfer out of the service worker: replacing the
// worker during startup must not interrupt a download it is forwarding.
export async function loadRig(
  id: string,
  base: string,
  signal: AbortSignal,
  trialRig?: string,
  revision?: number,
) {
  const path = trialRig ?? base + "avatar.glb";
  const pinned = () => !trialRig && localStorage.getItem("pin") === id;
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    const request = new AbortController();
    const abort = () => request.abort();
    signal.addEventListener("abort", abort, { once: true });
    const timeout = window.setTimeout(abort, 90000);
    try {
      const cached =
        revision === undefined && !attempt && pinned() && "caches" in window
          ? await caches
              .match(path, { cacheName: "gnm-pinned" })
              .catch(() => undefined)
          : undefined;
      request.signal.throwIfAborted();
      // A version of the worker still controlling an existing tab can match
      // the original URL even when the browser HTTP cache is bypassed.
      const response =
        cached ??
        (await fetch(
          path +
            (trialRig
              ? ""
              : revision !== undefined
                ? `?revision=${revision}${attempt ? "&retry=1" : ""}`
                : attempt
                  ? "?retry=1"
                  : ""),
          {
            signal: request.signal,
            cache: "no-store",
          },
        ));
      if (!response.ok) throw Error(`HTTP ${response.status}`);
      const data = await response.arrayBuffer();
      request.signal.throwIfAborted();
      const header = new DataView(data);
      if (
        data.byteLength < 20 ||
        header.getUint32(0, true) !== 0x46546c67 ||
        header.getUint32(8, true) !== data.byteLength
      )
        throw Error("Incomplete or invalid GLB file");
      const g = await new GLTFLoader().parseAsync(data, base);
      let rigged = false;
      g.scene.traverse((m) => {
        if (m instanceof SkinnedMesh && m.morphTargetDictionary) rigged = true;
      });
      if (
        !rigged ||
        !["head", "left_eye", "right_eye"].every((n) =>
          g.scene.getObjectByName(n),
        )
      )
        throw Error("Missing GNM skeleton");
      if (!signal.aborted && !cached && pinned() && "caches" in window) {
        // Never pin another avatar or replace an offline copy on a failed parse.
        void caches
          .open("gnm-pinned")
          .then((c) => {
            if (pinned() && !signal.aborted)
              return c.put(
                path,
                new Response(data, {
                  headers: { "Content-Type": "model/gltf-binary" },
                }),
              );
          })
          .catch((e) => console.warn("Offline rig cache", e));
      }
      return { ...g, bytes: data };
    } catch (e) {
      if (trialRig) throw Error("Draft rig unavailable. Reopen from Studio.");
      if (signal.aborted || attempt >= 1) throw e;
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener("abort", abort);
    }
    await new Promise((resolve) => setTimeout(resolve, 650));
  }
}
