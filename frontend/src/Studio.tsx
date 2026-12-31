import { tryConversation } from "./trial";
import { playerLook } from "./appearance";
import { lights } from "./editing";
import { useEditing } from "./useEditing";
import { PanelJumps } from "./PanelJumps";
import { EyePanel } from "./EyePanel";
import { MouthPanel } from "./MouthPanel";
import {
  lazy,
  Suspense,
  useState,
  useRef,
  useEffect,
  type ReactNode,
  type Dispatch,
  type SetStateAction,
} from "react";
import {
  Box,
  Axis3d,
  Upload,
  ChevronRight,
  ScanFace,
  Layers,
  Maximize,
  SplitSquareHorizontal,
  Play,
  Pause,
  Plus,
  RotateCcw,
  Download,
  Monitor,
  Trash2,
  CloudDownload,
  Eye,
} from "lucide-react";
import { url, View } from "./Stage";
import { conversation, states, initial, Pose, presets } from "./motion";
import { Avatar, api, fullscreen } from "./main";
import { labels, groom, type Groom } from "./hair";
import { downloadGroom } from "./export";
import { rigs, lighting } from "./light";
import { speech } from "./speech";
import { Pigment } from "./Pigment";
import Morphology from "./Morphology";
import {
  bare,
  worn,
  shades,
  looks,
  tone,
  zones,
  type Zone,
  type Makeup,
} from "./makeup";
import Library from "./Library";
import { CutPicker, HairStudio } from "./HairStudio";
const MotionCapture = lazy(() => import("./MotionCapture"));

function SpeechPanel() {
  const [clip, setClip] = useState<File>(),
    [status, setStatus] = useState("");
  useEffect(() => {
    if (!clip) return;
    const audio = document.querySelector<HTMLAudioElement>("#gnm-clock")!;
    const source = URL.createObjectURL(clip);
    audio.src = source;
    speech.bind(clip.name, audio);
    return () => {
      audio.pause();
      speech.bind("");
      URL.revokeObjectURL(source);
    };
  }, [clip]);
  return (
    <details>
      <summary>Timed speech</summary>
      <p>Local audio + aligned JSON. No synthesis.</p>
      <label>
        Audio
        <input
          style={{ width: "100%" }}
          type="file"
          accept="audio/*"
          onChange={(e) => setClip(e.target.files?.[0])}
        />
      </label>
      <label>
        Visemes
        <input
          style={{ width: "100%" }}
          type="file"
          accept=".json"
          onChange={async (e) => {
            try {
              const track = JSON.parse(await e.target.files![0].text());
              speech.load(track);
              setStatus("Timing: " + track.clip);
            } catch (err) {
              setStatus(String(err));
            }
          }}
        />
      </label>
      <p>{status}</p>
      <audio id="gnm-clock" style={{ width: "100%" }} controls />
    </details>
  );
}
const emotions = Object.keys(presets);
const title = (s: string) =>
  s[0].toUpperCase() + s.slice(1).replaceAll("_", " ");
function MakeupPanel({
  m,
  apply,
  inspect,
  freeze,
}: {
  m: Makeup;
  apply: (value: Makeup) => void;
  inspect: View["inspectMakeup"];
  freeze: (mode: View["inspectMakeup"]) => void;
}) {
  const direct = new URLSearchParams(location.search).get("makeup") === "liner";
  const [zone, select] = useState<Zone>(direct ? "liner" : "lips");
  const panel = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const details = panel.current;
    const canvas = document.querySelector("main .surface > canvas");
    if (!direct || !details || !canvas) return;
    details.open = true;
    const show = () => {
      if (canvas.getAttribute("data-ready") !== "true") return;
      observer.disconnect();
      frame("eyes");
      details.querySelector(".lash-tools")?.scrollIntoView({ block: "center" });
    };
    const observer = new MutationObserver(show);
    observer.observe(canvas, {
      attributes: true,
      attributeFilter: ["data-ready"],
    });
    show();
    return () => observer.disconnect();
  }, [direct]);
  const labels = {
    lips: "Lips",
    eyes: "Shadow",
    liner: "Eyeliner",
    cheeks: "Blush",
  };
  const frame = (target: string) =>
    document
      .querySelector<HTMLButtonElement>(`main [data-camera-zone="${target}"]`)
      ?.click();
  const amount = m[zone] ?? 0;
  return (
    <section className="makeup">
      <details
        ref={panel}
        onToggle={(e) => {
          if (!e.currentTarget.open) freeze(undefined);
        }}
      >
        <summary>Makeup</summary>
        <div className="look-grid" aria-label="Makeup looks">
          {[{ name: "Initial", value: bare }, ...looks].map(
            ({ name, value }, i) => (
              <button
                key={name}
                aria-pressed={
                  i === 0
                    ? !worn(m)
                    : !m.wing &&
                      !m.mascara &&
                      zones.every(
                        (z) =>
                          (m[z] ?? 0) === (value[z] ?? 0) &&
                          tone(m, z) === tone(value, z),
                      )
                }
                onClick={() => {
                  apply(value);
                  frame("face");
                }}
              >
                <i
                  aria-hidden
                  style={{ backgroundPosition: `${i * 20}% center` }}
                />
                {name}
              </button>
            ),
          )}
        </div>
        <p>
          Initial removes added pigments. The photo may already include makeup.
        </p>
        <div className="pigment-row" aria-label="Compare makeup">
          {(["before", "after", undefined] as const).map((mode) => (
            <button
              key={mode ?? "live"}
              aria-pressed={inspect === mode}
              onClick={() => freeze(mode)}
            >
              {mode === "before" ? "Before" : mode ? "After" : "Live"}
            </button>
          ))}
        </div>
        <div className="pigment-row zones" aria-label="Makeup zones">
          {zones.map((z) => (
            <button
              key={z}
              aria-pressed={z === zone}
              onClick={() => {
                freeze(undefined);
                select(z);
                frame(
                  z === "lips" ? "mouth" : z === "cheeks" ? "face" : "eyes",
                );
              }}
            >
              {labels[z]}
            </button>
          ))}
        </div>
        {zone === "liner" && (
          <div className="lash-tools">
            <Slider
              name="Eyeliner"
              value={amount}
              on={(liner) => apply({ ...m, liner })}
            />
            <div className="pigment-row">
              <label className="check">
                <input
                  type="checkbox"
                  checked={!!m.wing}
                  onChange={(e) =>
                    apply({
                      ...m,
                      wing: e.target.checked,
                      liner: e.target.checked && !amount ? 55 : amount,
                    })
                  }
                />{" "}
                Short wing
              </label>
              <button
                aria-label="Clear added makeup"
                disabled={!worn(m)}
                onClick={() => apply(bare)}
              >
                Initial
              </button>
            </div>
            <Slider
              name="Mascara"
              value={m.mascara ?? 0}
              on={(mascara) => apply({ ...m, mascara })}
            />
          </div>
        )}
        <div role="group" aria-label="Makeup shades">
          {(Object.keys(shades) as Makeup["shade"][]).map((shade) => (
            <button
              key={shade}
              aria-pressed={!!amount && tone(m, zone) === shade}
              onClick={() =>
                apply({
                  ...m,
                  [zone]: amount || 55,
                  tones: { ...m.tones, [zone]: shade },
                })
              }
            >
              <span
                style={{
                  background:
                    zone === "liner"
                      ? { rose: "#26171e", peach: "#452817", berry: "#100d17" }[
                          shade
                        ]
                      : shades[shade].color,
                }}
              />
              {shades[shade].name}
            </button>
          ))}
        </div>
        {zone !== "liner" && (
          <Slider
            name={labels[zone]}
            value={amount}
            on={(n) => apply({ ...m, [zone]: n })}
          />
        )}
      </details>
    </section>
  );
}

function Slider({
  name,
  value,
  on,
  min = 0,
  max = 100,
}: {
  name: string;
  value: number;
  on: (n: number) => void;
  min?: number;
  max?: number;
}) {
  return (
    <label className="slider">
      <span>
        {name}
        <output>
          {Math.round(value)}
          {max === 100 && min === 0 ? "%" : ""}
        </output>
      </span>
      <input
        aria-label={name}
        type="range"
        min={min}
        max={max}
        value={value}
        onChange={(e) => on(+e.target.value)}
      />
    </label>
  );
}
import { Lab } from "./Lab";
import { SkinPanel } from "./SkinPanel";
import { face, snapshot, type Draft, type SharedLook } from "./appearance";
function LookControls({
  avatar, draftView, submitted, edit, onSaved, savedLook, trackSave,
}: {
  avatar: Avatar;
  draftView: Draft;
  trackSave: (request: Promise<number | undefined>) => void;
  submitted: (draft: Draft) => Draft;
  edit: (value: Partial<Draft>) => void;
  savedLook: (look: SharedLook, submitted: Draft) => void;
  onSaved: (id: string, look: SharedLook) => void;
}) {
  const { id, look } = avatar;
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  useEffect(() => setNotice(""), [draftView]);
  const recovery = "failedLook:" + id;
  const latest = useRef(draftView);
  latest.current = draftView;
  async function save() {
    setSaving(true);
    try {
      const saved: SharedLook = await api(`avatars/${id}/look`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          revision: look?.revision ?? 0,
          ...snapshot(submitted(draftView)),
        }),
      });
      if (saved.revision !== (look?.revision ?? 0) + 1)
        throw Error("Unexpected revision. Check the saved avatar before leaving.");
      onSaved(id, saved);
      try {
        savedLook(saved, draftView);
        sessionStorage.removeItem(recovery);
      } catch {
        setNotice("Saved to avatar. Local cache unavailable.");
        return latest.current === draftView ? saved.revision : undefined;
      }
      setNotice(
        localStorage.getItem("lookDirty:" + id)
          ? "Saved. Newer edits are still local."
          : "Saved to avatar. Reload on other devices.",
      );
      return latest.current === draftView ? saved.revision : undefined;
    } catch (e) {
      // A stale tab must not overwrite another tab's cache. Offer its own
      // complete draft after reload, without automatically applying it.
      try {
        sessionStorage.setItem(recovery, JSON.stringify(snapshot(submitted(latest.current))));
      } catch { /* The journal still holds all edits. */ }
      setNotice(String(e));
    } finally {
      setSaving(false);
    }
  }
  const draft = sessionStorage.getItem(recovery) ?? localStorage.getItem("lookDraft:" + id);
  function restore() {
    if (!draft) return;
    const stored = JSON.parse(draft);
    applyLook(stored, stored.morphology ?? draftView.shape);
    sessionStorage.removeItem(recovery);
    localStorage.removeItem("lookDraft:" + id);
  }
  function applyLook(value: SharedLook, shape: Draft['shape']) {
    const panels = face(id,value,false,undefined,false);
    edit({hair:{...groom,...value.hair}, makeup:value.makeup, light:value.light, shape,
      eyes:value.eyes ? {...panels.eyes,debug:draftView.eyes!.debug,trace:draftView.eyes!.trace} : draftView.eyes,
      mouth:value.mouth ? {...panels.mouth,debug:draftView.mouth!.debug} : draftView.mouth,
      skin:value.skin ? {...panels.skin,debug:draftView.skin!.debug} : draftView.skin});
  }
  return (
    <section>
      <button
        className="wide"
        data-help="Enregistre les yeux, la coiffure, la morphologie, les matériaux, le maquillage et la lumière sur cet avatar."
        disabled={saving}
        id="save-look" onClick={() => trackSave(save())}
      >
        {saving ? "Saving…" : "Save appearance to avatar"}
      </button>
      <p>Saves face shape, eyes, hair, skin, mouth, makeup and lighting. Poses and diagnostics stay temporary.</p>
      {notice && <p role="status">{notice}</p>}
      {look && localStorage.getItem("lookDirty:" + id) && (
        <button
          disabled={saving}
          onClick={() => {
            sessionStorage.removeItem(recovery);
            localStorage.setItem(
              "lookDraft:" + id,
              JSON.stringify(snapshot(draftView)),
            );
            applyLook(look,avatar.morphology ?? {});
          }}
        >
          Use saved appearance
        </button>
      )}
      {draft && (
        <button disabled={saving} onClick={restore}>
          Restore local draft
        </button>
      )}
    </section>
  );
}

// Only the Studio camera controls fade. Never capture the canvas pointer:
// OrbitControls owns drags, pinch gestures and wheel zoom.
function useCameraToolbar(id: string) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const bar = ref.current!;
    const canvas = bar.parentElement!.querySelector("canvas")!;
    const events = new AbortController();
    const { signal } = events;
    let timer: number | undefined;
    function show() {
      window.clearTimeout(timer);
      bar.removeAttribute("data-idle");
      if (canvas.dataset.ready !== "true") return;
      timer = window.setTimeout(() => bar.setAttribute("data-idle", ""), 4000);
    }
    const ready = new MutationObserver(show);
    ready.observe(canvas, {
      attributes: true,
      attributeFilter: ["data-ready"],
    });
    show();

    let tap: { id: number; x: number; y: number } | undefined;
    const cancel = () => {
      tap = undefined;
    };
    canvas.addEventListener(
      "pointerdown",
      (e) => {
        tap =
          e.isPrimary && e.button === 0
            ? { id: e.pointerId, x: e.clientX, y: e.clientY }
            : undefined;
      },
      { signal },
    );
    const moved = (e: PointerEvent) => {
      if (
        tap &&
        (tap.id !== e.pointerId ||
          Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > 8)
      )
        cancel();
    };
    canvas.addEventListener("pointermove", moved, { signal });
    canvas.addEventListener("pointercancel", cancel, { signal });
    canvas.addEventListener(
      "pointerup",
      (e) => {
        moved(e);
        if (tap) show();
        cancel();
      },
      { signal },
    );
    for (const event of ["pointerdown", "pointermove", "click", "input"])
      bar.addEventListener(event, show, { signal });
    document.addEventListener(
      "keydown",
      (e) => {
        if (e.key === "Tab") show();
      },
      { signal },
    );
    document.addEventListener("fullscreenchange", show, { signal });
    return () => {
      events.abort();
      ready.disconnect();
      window.clearTimeout(timer);
    };
  }, [id]);
  return ref;
}

export default function Studio({
  stage,
  id,
  choose,
  list,
  pose: p,
  setPose,
  view: v,
  setView,
  names,
  online,
  removed,
  onRenamed,
  onSaved,
  refresh,
}: {
  stage: ReactNode;
  id: string;
  choose: (i: string) => void;
  list: Avatar[];
  pose: Pose;
  setPose: Dispatch<SetStateAction<Pose>>;
  view: View;
  setView: Dispatch<SetStateAction<View>>;
  names: string[];
  online: boolean;
  removed: (key: string) => void;
  onRenamed: (entry: Pick<Avatar, "id" | "name">) => void;
  onSaved: (id: string, look: SharedLook) => void;
  refresh: (i?: string) => Promise<void>;
}) {
  const toolbar = useCameraToolbar(id);
  // Keep the Studio document alive until the PUT (including a native shape
  // export) has committed. A failed save or intervening edit cancels the jump.
  const pending = useRef<{ open: boolean } | null>(null);
  const [opening, setOpening] = useState(false);
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    pending.current = null;
    setOpening(false);
    setBlocked(false);
    return () => { pending.current = null; };
  }, [id]);
  function trackSave(request: Promise<number | undefined>) {
    const task = { open: false };
    pending.current = task;
    setBlocked(false);
    void request.then(revision => {
      if (pending.current !== task) return;
      pending.current = null;
      setBlocked(revision === undefined);
      setOpening(false);
      if (!task.open) return;
      if (revision === undefined) document.getElementById("save-look")?.scrollIntoView();
      else location.assign(`/player?id=${id}&revision=${revision}`);
    });
  }
  const [capture, setCapture] = useState(false);
  const [mode, setMode] = useState("refined"),
    [busy, setBusy] = useState(false),
    [status, message] = useState(""),
    [percent, progress] = useState(0),
    [atlas, setAtlas] = useState(false),
    [caching, setCaching] = useState(false),
    [pinned, pin] = useState(localStorage.pin),
    [filter, search] = useState(""),
    [cues, setCues] = useState<Pose[]>([]),
    [playing, play] = useState(false),
    [index, seek] = useState(0),
    [hold, setHold] = useState(1400);
  const current = list.find((a) => a.id === id),
    src = url(id);
  const update = (q: Partial<Pose>) => setPose((prev) => ({ ...prev, ...q }));
  const look = (angle: number) => setView({ ...v, angle, reset: v.reset + 1 });
  async function upload(files: FileList) {
    const f = files[0];
    if (!f) return;
    if (files.length > 4 || (files.length > 1 && mode === "fast")) {
      message("Choose up to four views in Refined or High Fidelity");
      return;
    }
    if (busy) return;
    setBusy(true);
    progress(1);
    message("Importing…");
    try {
      let data = new FormData();
      data.append("photo", f);
      for (const image of Array.from(files).slice(1))
        data.append("views", image);
      const job = await api("jobs?mode=" + mode, {
        method: "POST",
        body: data,
      });
      for (;;) {
        await new Promise((r) => setTimeout(r, 850));
        const s = await api("jobs/" + job.id);
        message(s.stage);
        progress(s.progress);
        if (s.progress < 0) break;
        if (s.progress === 100) {
          await refresh(job.id);
          setPose(initial);
          break;
        }
      }
    } catch (e) {
      message(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function cache() {
    setCaching(true);
    try {
      if (!navigator.serviceWorker)
        throw Error("Offline mode needs HTTPS or localhost");
      await navigator.serviceWorker.ready;
      const c = await caches.open("gnm-pinned");
      const key = src + "avatar.glb";
      if (pinned === id) {
        await c.delete(key);
        localStorage.removeItem("pin");
        localStorage.removeItem("savedLook:" + id);
        pin("");
        return;
      }
      const response = await fetch(`${key}?revision=${current?.look?.revision ?? 0}`);
      if (!response.ok) throw Error('Reload before pinning this avatar.');
      await c.put(key, response);
      for (const r of await c.keys())
        if (new URL(r.url).pathname !== key) await c.delete(r);
      // The offline Player has the GLB but no library metadata.
      if (current?.hair_fit?.settings && !localStorage.getItem("groom:" + id))
        localStorage.setItem("groom:" + id, JSON.stringify(v.hair));
      if (current?.makeup && !localStorage.getItem("makeup:" + id))
        localStorage.setItem("makeup:" + id, JSON.stringify(v.makeup));
      localStorage.setItem(
        "savedLook:" + id,
        JSON.stringify(playerLook(id, current)),
      );
      if (pinned && pinned !== id)
        localStorage.removeItem("savedLook:" + pinned);
      localStorage.pin = id;
      pin(id);
      message("Saved to this device");
    } catch (e) {
      message(String(e));
    } finally {
      setCaching(false);
    }
  }
  useEffect(() => {
    if (!playing || !cues.length) return;
    setPose(cues[index]);
    const t = setTimeout(() => {
      if (index === cues.length - 1) {
        play(false);
        seek(0);
      } else seek(index + 1);
    }, hold + cues[index].transition);
    return () => clearTimeout(t);
  }, [playing, index, hold, cues]);
  useEffect(() => {
    const stop = () => play(false);
    addEventListener("remote-control", stop);
    return () => removeEventListener("remote-control", stop);
  }, []);
  const {
    edit,
    submitted,
    update: editView,
    saved,
    step,
    h,
    forget,
  } = useEditing(current, v, setView);
  function hair(options: Partial<Groom>) {
    edit({ hair: { ...v.hair, ...options } });
  }
  function setLighting(patch?: Partial<View["light"]>) {
    edit({ light: patch ? { ...v.light, ...patch } : lighting });
  }
  // A frozen inspection must never swallow camera, pose or timeline input.
  useEffect(() => {
    if (!v.inspectMakeup) return;
    function resume(e: Event) {
      if (e.target instanceof Element && e.target.closest(".makeup")) return;
      setView((prev) => ({ ...prev, inspectMakeup: undefined }));
    }
    const events = [
      "pointerdown",
      "click",
      "wheel",
      "resize",
      "input",
      "remote-control",
    ] as const;
    events.forEach((event) => window.addEventListener(event, resume, true));
    return () =>
      events.forEach((event) =>
        window.removeEventListener(event, resume, true),
      );
  }, [v.inspectMakeup, setView]);
  function makeup(m: Makeup) {
    if (v.inspectMakeup)
      setView((prev) => ({ ...prev, inspectMakeup: undefined }));
    edit({ makeup: m });
  }
  function blink() {
    const w = p.weights;
    update({
      transition: 85,
      weights: { ...w, eyes_closed_l: 1, eyes_closed_r: 1 },
    });
    setTimeout(() => update({ transition: p.transition, weights: w }), 145);
  }
  return (
    <div className="app">
      <header>
        <b className="logo">
          <ScanFace /> GNM <span>Avatar Studio</span>
        </b>
        <small className="connection">
          {online ? "●  Local link" : "○  Disconnected"}
        </small>
        <div className="edit-actions">
          <button
            aria-label="Undo edit"
            title="Undo (Ctrl/⌘ Z)"
            disabled={!h.canUndo}
            onClick={() => step("undo")}
          >
            <RotateCcw />
          </button>
          <button
            aria-label="Redo edit"
            title="Redo (Ctrl/⌘ Shift Z)"
            disabled={!h.canRedo}
            onClick={() => step("redo")}
          >
            <RotateCcw style={{ transform: "scaleX(-1)" }} />
          </button>
        </div>
        <button
          className="try-look"
          disabled={!current}
          aria-label="Try in conversation"
          onClick={() => {
            try {
              tryConversation(id, v.makeup, v.hair, v.eyes);
            } catch (e) {
              alert(String(e));
            }
          }}
        >
          Try<span> in conversation</span>
        </button>
        <a
          className="btn"
          data-help="Ouvre le lecteur plein écran de cet avatar."
          href={id ? `/player?id=${id}${current?.look && navigator.onLine ? `&revision=${current.look.revision}` : ""}` : "/player"}
          aria-label="Player"
          aria-busy={opening}
          onClick={(event) => {
            const request = pending.current;
            if (!request) {
              if (blocked && !confirm("The latest changes are not saved. Leave Studio and open the saved version?"))
                event.preventDefault();
              return;
            }
            event.preventDefault();
            request.open = true;
            setOpening(true);
          }}
        >
          <Monitor /> {opening ? "Saving…" : "Player"} <ChevronRight />
        </a>
      </header>
      <main>
        {stage}
        <div className="tag">
          {current?.name} <small> / PBR</small>
        </div>
        <nav
          ref={toolbar}
          className="camera-toolbar"
          aria-label="Camera controls"
        >
          <button title="Front" onClick={() => look(0)}>
            Front
          </button>
          <button title="Three-quarter" onClick={() => look(38)}>
            ¾
          </button>
          <button onClick={() => look(88)}>Side</button>
          <i />
          <button
            title="Wireframe"
            className={v.wire ? "active" : ""}
            onClick={() => setView({ ...v, wire: !v.wire })}
          >
            <Box />
          </button>
          <button
            title="Compare portrait"
            className={v.compare ? "active" : ""}
            onClick={() => setView({ ...v, compare: !v.compare })}
          >
            <SplitSquareHorizontal />
          </button>
          <input
            type="color"
            title="Backdrop"
            value={v.bg}
            onChange={(e) => setView({ ...v, bg: e.target.value })}
          />
          <button title="Fullscreen" onClick={fullscreen}>
            <Maximize />
          </button>
        </nav>
        <Axis3d className="axis" />
        {atlas && id && (
          <article>
            <button onClick={() => setAtlas(false)}>Close ×</button>
            <h2>Skin · UDIM 1001</h2>
            <img src={src + "skin.png"} />
            <img src={src + "coverage.png"} />
            <p>
              Mint: observed {((current?.coverage || 0) * 100).toFixed(1)}% of
              skin UV area · Rust: completed · Black: unused
            </p>
            {current?.diagnostics &&
              ["segmentation", "confidence", "seams"].map((key) => (
                <div key={key}>
                  <h3>{key}</h3>
                  <img alt={key} src={src + key + ".png"} />
                </div>
              ))}
            {current?.observed_hair !== undefined && (
              <>
                <h3>Scalp mask · Eye interiors 1002 / 1004</h3>
                <div style={{ display: "flex" }}>
                  {["hair.png", "eye.1002.png", "eye.1004.png"].map(
                    (name, i) => (
                      <img
                        key={name}
                        alt={["Hair mask", "Left eye", "Right eye"][i]}
                        style={{ width: "33%" }}
                        src={src + name}
                      />
                    ),
                  )}
                </div>
                <p>
                  Hair mask estimated from portrait.{" "}
                  {current.observed_iris === false
                    ? "Iris not visible; dark material used."
                    : "Iris pigment estimated from the photo."}
                </p>
              </>
            )}
          </article>
        )}
      </main>
      <PanelJumps panel="studio" />
      <div id="studio-scroll" className="studio-scroll">
        <aside className="left" id="studio-Library" tabIndex={-1}>
          <Library
            {...{ list, id, choose, refresh, onRenamed }}
            disabled={busy || caching}
            removed={(key) => {
              forget(key);
              if (pinned === key) pin("");
              if (id === key) setAtlas(false);
              removed(key);
            }}
          />
          <section className="import-portrait">
            <label
              className="drop"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (e.dataTransfer.files[0]) upload(e.dataTransfer.files);
              }}
            >
              <Upload />
              <b>{busy ? "Reconstructing" : "Import portrait"}</b>
              <small>JPG, PNG, WebP</small>
              <input
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp"
                disabled={busy}
                hidden
                onChange={(e) => {
                  const f = e.target.files;
                  if (f) upload(f);
                  e.target.value = "";
                }}
              />
            </label>
            <select
              aria-label="Quality"
              value={mode}
              onChange={(e) => setMode(e.target.value)}
            >
              <option value="fast">Fast · GMR</option>
              <option value="refined">Refined · GNM</option>
              <option value="high">High Fidelity · contour</option>
            </select>
            <p>
              {mode === "fast"
                ? "Single portrait"
                : "1–4 photos · same person, front first."}
            </p>
            {busy && <progress value={percent} max="100" />}
            {status && <p role="status">{status}</p>}
            {current?.observed_iris === false && (
              <p style={{ color: "#ffd092" }}>
                Dark iris used. Import with eyes open for eye color.
              </p>
            )}
          </section>
          <h3 id="studio-Look" tabIndex={-1}>
            Appearance
          </h3>
          {current && (
            <section className="quick-light">
              <strong>GNM lighting</strong>
              <div>
                {Object.entries(lights).map(([name, value]) => (
                  <button
                    key={name}
                    aria-pressed={Object.entries(value).every(
                      ([key, n]) => v.light[key as keyof typeof value] === n,
                    )}
                    onClick={() => setLighting(value)}
                  >
                    {name}
                  </button>
                ))}
              </div>
              <p>
                Changes only the rig, tone mapping, exposure and reflections.
              </p>
            </section>
          )}
          {current?.hair_fit && (
            <section>
              <details>
                <summary>Hair Studio</summary>
                <button
                  onClick={async () => {
                    try {
                      const result = await api("avatars/" + id + "/hair", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ settings: {} }),
                      });
                      if (!result.style) {
                        message("Not enough visible hair");
                        return;
                      }
                      hair({
                        ...groom,
                        ...result.settings,
                        style: result.style,
                        color: result.color,
                      });
                      message(
                        `Inferred: ${labels[result.style]}${result.cropped ? " · ends outside frame" : ""}`,
                      );
                    } catch (err) {
                      message(String(err));
                    }
                  }}
                >
                  Estimate from photo
                </button>

                <CutPicker
                  key={id}
                  h={v.hair}
                  fit={current.hair_fit}
                  on={hair}
                />
                <HairStudio
                  id={id}
                  view={v}
                  h={v.hair}
                  on={hair}
                  photo={current.hair_fit.color}
                  fit={current.hair_fit}
                >
                  <Pigment
                    value={v.hair.color}
                    photo={current.hair_fit.color}
                    on={(color) => hair({ color })}
                  />
                  <Slider
                    name="Hair movement"
                    value={v.hair.sway}
                    on={(sway) => hair({ sway })}
                  />
                </HairStudio>
                <button onClick={() => hair(groom)}>Reset fit</button>
              </details>
            </section>
          )}
          {current && (
            <MakeupPanel
              key={id}
              m={v.makeup}
              apply={makeup}
              inspect={v.inspectMakeup}
              freeze={(inspectMakeup) =>
                setView((prev) => ({ ...prev, inspectMakeup }))
              }
            />
          )}
          <section>
            <details>
              <summary>Portrait lighting</summary>
              <select
                aria-label="Light rig"
                value={v.light.rig}
                onChange={(e) =>
                  setLighting({ rig: e.target.value as keyof typeof rigs })
                }
              >
                {Object.keys(rigs).map((s, i) => (
                  <option key={s} value={s}>
                    {
                      [
                        "Soft studio",
                        "Daylight",
                        "Warm indoor",
                        "Low key",
                        "Diagnostic",
                      ][i]
                    }
                  </option>
                ))}
              </select>
              <select
                aria-label="Tone mapping"
                value={v.light.tone}
                onChange={(e) => setLighting({ tone: e.target.value })}
              >
                {["neutral", "linear", "film"].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
              <Slider
                name="Exposure"
                value={v.light.exposure}
                min={45}
                max={190}
                on={(exposure) => setLighting({ exposure })}
              />
              <Slider
                name="Reflections"
                value={v.light.reflection}
                on={(reflection) => setLighting({ reflection })}
              />
              <button onClick={() => setLighting()}>Reset lighting</button>
            </details>
          </section>
          {current && (
            <LookControls
              key={`look:${id}`}
              avatar={current}
              trackSave={trackSave}
              submitted={submitted}
              draftView={h.current}
              edit={edit}
              savedLook={saved}
              onSaved={onSaved}
            />
          )}
          {current && (
            <Morphology
              key={`morphology:${id}`}
              current={current}
              settings={h.current.shape}
              onChange={(shape) => edit({ shape })}
              setView={setView}
              refresh={refresh}
            />
          )}
          {current && <h3>Export &amp; tools</h3>}
          {current && (
            <section>
              <a
                className="wide btn"
                download={current.name + ".glb"}
                href={src + "avatar.glb"}
              >
                <Download /> Export GLB
              </a>
              {current.hair_fit && (
                <button
                  className="wide"
                  onClick={() =>
                    downloadGroom(
                      src + "avatar.glb",
                      current.name + "-styled",
                      v.hair,
                      v.makeup,
                    ).catch((e) => message(String(e)))
                  }
                >
                  <Download />
                  Styled GLB
                </button>
              )}
              <button
                data-pinned={id === pinned}
                title="Cache for offline player"
                className="wide"
                disabled={caching}
                onClick={cache}
              >
                <CloudDownload />
                {id === pinned ? "Remove offline copy" : "Save offline"}
              </button>
              <button
                className="wide"
                onClick={() => {
                  setAtlas(!atlas);
                  if (!atlas && innerWidth <= 840)
                    document
                      .querySelector("main")
                      ?.scrollIntoView({ block: "center" });
                }}
              >
                <Layers /> Texture diagnostics
              </button>
            </section>
          )}
        </aside>
        <aside className="right" id="studio-Motion" tabIndex={-1}>
          <button
            style={{ margin: "12px 12px 0", width: "calc(100% - 24px)" }}
            onClick={() => {
              play(false);
              setCapture(true);
            }}
          >
            <ScanFace /> Motion Capture
          </button>
          {capture && (
            <Suspense fallback={<small>Opening Motion Capture…</small>}>
              <MotionCapture
                id={id}
                list={list}
                view={v}
                close={() => setCapture(false)}
              />
            </Suspense>
          )}
          <h3>
            Expressions
            <button title="Reset pose" onClick={() => setPose({ ...initial })}>
              <RotateCcw />
            </button>
          </h3>
          <section>
            <div className="presets">
              {emotions.map((emotion) => (
                <button
                  key={emotion}
                  className={p.emotion === emotion ? "active" : ""}
                  onClick={() => update({ emotion, weights: {} })}
                >
                  {title(emotion)}
                </button>
              ))}
            </div>
            <Slider
              name="Intensity"
              value={p.intensity * 100}
              on={(n) => update({ intensity: n / 100 })}
            />
            <Slider
              name="Transition · ms"
              value={p.transition}
              max={1800}
              on={(transition) => update({ transition })}
            />
            <details>
              <summary>Blend expression</summary>
              <select
                value={p.secondary}
                onChange={(e) => update({ secondary: e.target.value })}
              >
                {emotions.map((em) => (
                  <option key={em} value={em}>
                    {title(em)}
                  </option>
                ))}
              </select>
              <Slider
                name="Mix"
                value={100 * p.blend}
                on={(n) => update({ blend: n / 100 })}
              />
            </details>
          </section>
          <h3>Motion</h3>
          <section>
            <select
              aria-label="Conversation"
              value={p.idle ? p.state : "manual"}
              onChange={(e) =>
                e.target.value === "manual"
                  ? update({ idle: false })
                  : setPose(conversation(p, e.target.value as Pose["state"]))
              }
            >
              <option value="manual">Manual</option>
              {states.map((s) => (
                <option key={s} value={s}>
                  {title(s)}
                </option>
              ))}
            </select>
            <div className="check">
              <label className="check">
                <input
                  type="checkbox"
                  checked={p.idle}
                  onChange={() => update({ idle: !p.idle })}
                />{" "}
                Natural idle
              </label>
              <button onClick={blink}>
                <Eye /> Blink
              </button>
            </div>
            <Slider
              name="Jaw"
              value={(p.weights.jaw_drop || 0) * 100}
              on={(n) =>
                update({ weights: { ...p.weights, jaw_drop: n / 100 } })
              }
            />
            <div className="head-angles">
              {(["yaw", "pitch", "roll"] as const).map((k, i) => (
                <Slider
                  key={k}
                  name={title(k)}
                  min={-[55, 30, 25][i]}
                  max={[55, 30, 25][i]}
                  value={p[k]}
                  on={(n) => update({ [k]: n })}
                />
              ))}
            </div>
            <EyePanel key={id} id={id} view={v} update={editView} />
            <SkinPanel key={`skin:${id}`} id={id} view={v} update={editView} />
            <MouthPanel key={id} id={id} view={v} update={editView} />
            <details>
              <summary>Eye gaze · legacy</summary>
              {(["lx", "ly", "rx", "ry"] as const).map((k, i) => (
                <Slider
                  key={k}
                  name={(k[0] == "l" ? "Left " : "Right ") + k[1]}
                  min={-100}
                  value={(v.eyes?.legacy[i] ?? 0) * 100}
                  on={(n) => v.eyes && edit({
                    eyes: { ...v.eyes, legacy: v.eyes.legacy.map((x, j) => j === i ? n / 100 : x) },
                  })}
                />
              ))}
            </details>
            <details>
              <summary>OpenXR channels · {names.length}</summary>
              <input
                placeholder="Filter channels"
                value={filter}
                onChange={(e) => search(e.target.value)}
              />
              <button onClick={() => update({ weights: {} })}>
                Clear overrides
              </button>
              {names
                .filter((k) => k.includes(filter))
                .map((k) => (
                  <Slider
                    key={k}
                    name={k}
                    value={(p.weights[k] || 0) * 100}
                    on={(n) =>
                      update({ weights: { ...p.weights, [k]: n / 100 } })
                    }
                  />
                ))}
            </details>
          </section>
          <h3 id="studio-Speech" tabIndex={-1}>
            Speech
          </h3>
          <section>
            {current && <Lab key={id} id={id} setPose={setPose} />}
            <SpeechPanel />
          </section>
        </aside>
        <footer>
          <div className="tools">
            <button
              title="Play timeline"
              className="primary"
              disabled={!cues.length}
              onClick={() => play(!playing)}
            >
              {playing ? <Pause /> : <Play />}
            </button>
            <b>Timeline</b>
            <button disabled={playing} onClick={() => setCues([...cues, p])}>
              <Plus /> Add cue
            </button>
            <button
              title="Clear"
              onClick={() => {
                setCues([]);
                play(false);
                seek(0);
              }}
            >
              <Trash2 />
            </button>
            <small>Hold</small>
            <select value={hold} onChange={(e) => setHold(+e.target.value)}>
              {[600, 1400, 2400, 4000].map((n) => (
                <option key={n} value={n}>
                  {n / 1000}s
                </option>
              ))}
            </select>
          </div>
          <div className="track">
            {cues.length === 0 && (
              <small>Capture a pose to start a sequence</small>
            )}
            {cues.map((c, i) => (
              <button
                className={index === i ? "active" : ""}
                key={i}
                onClick={() => {
                  seek(i);
                  setPose(c);
                }}
              >
                {i + 1} · {title(c.emotion)}
              </button>
            ))}
          </div>
        </footer>
      </div>
    </div>
  );
}
