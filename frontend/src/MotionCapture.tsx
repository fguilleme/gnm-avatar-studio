import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ScanFace,
  Upload,
  X,
  Download,
  Pause,
  Play,
  StepBack,
  StepForward,
} from "lucide-react";
import { api, type Avatar } from "./main";
import { Stage, defaults, type View } from "./Stage";
import { chooseLook } from "./appearance";
import { initial } from "./motion";
import { readCapture, sampleCapture, type Capture } from "./capturedMotion";
import "./capture.css";

type Crop = { x: number; y: number; size: number };
type Scan = {
  width: number;
  height: number;
  poster: string;
  duration: number;
  faces: Crop[];
};
type Phone = {
  symbol: string;
  start: number;
  end: number;
  peak: number;
  family: string;
  confidence: number;
  frame: number;
  jaw: number;
  expected: number;
  press: number;
  expected_press: number;
  pucker: number;
  expected_pucker: number;
};
type Take = {
  score: Capture;
  source?: {
    url: string;
    points: Int16Array;
    covered: number[];
    phones: Phone[];
    error: string;
    start: number;
  };
};
type Props = { id: string; list: Avatar[]; view: View; close: () => void };
type Clip = { name: string; score: Capture };
const storageKey = "gnm:motion:1";
function library(): Clip[] {
  try {
    const clips = JSON.parse(localStorage.getItem(storageKey) || "[]");
    return clips.filter(
      (c: Clip) => typeof c?.name === "string" && readCapture(c.score),
    );
  } catch {
    return [];
  }
}
function bytes(raw: string) {
  return Uint8Array.from(atob(raw), (c) => c.charCodeAt(0));
}
const time = (i: number) => (i / 25).toFixed(2) + " s";
const bound = (n: number, max: number) => Math.max(0, Math.min(max, n));
function download(name: string, score: Capture) {
  const a = document.createElement("a");
  a.dataset.help = "Télécharge la séquence de mouvement au format JSON.";
  a.href = URL.createObjectURL(
    new Blob(
      [
        JSON.stringify({
          format: "gnm-motion-1",
          channels: score.channels,
          frames: score.frames,
        }),
      ],
      { type: "application/json" },
    ),
  );
  a.download = (name.trim() || "motion") + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

export default function MotionCapture(props: Props) {
  const dialog = useRef<HTMLDialogElement>(null),
    file = useRef<HTMLInputElement>(null),
    request = useRef<AbortController | null>(null);
  const [scan, setScan] = useState<Scan>(),
    [video, setVideo] = useState<File>(),
    [crop, setCrop] = useState<Crop>({ x: 0, y: 0, size: 128 }),
    [take, setTake] = useState<Take>(),
    [clips, setClips] = useState(library),
    [busy, setBusy] = useState(""),
    [error, setError] = useState("");
  const [start, setStart] = useState(0),
    [duration, setDuration] = useState(0),
    [captions, setCaptions] = useState(false),
    [language, setLanguage] = useState("fr"),
    [text, setText] = useState("");
  const [title, setTitle] = useState(""),
    [target, setTarget] = useState(props.id || props.list[0]?.id || "");
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => {
      request.current?.abort();
      el.close();
    };
  }, []);
  const url = take?.source?.url;
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );
  function persist(next: Clip[]) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      setClips(next);
      setError("");
      return true;
    } catch {
      setError("Browser storage full or blocked. Export JSON instead.");
      return false;
    }
  }
  function save(name: string, score: Capture) {
    if (!name || clips.some((c) => c.name === name)) {
      setError("Choose a unique clip name.");
      return false;
    }
    return persist([...clips, { name, score }]);
  }
  async function upload(f: File, inspect = true, offset = 0) {
    if (busy) return;
    setError("");
    if (f.size > 256000000) {
      setError("Video exceeds 256 MB. Trim the file first.");
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    const body = new FormData();
    body.set("video", f);
    body.set("start", String(offset));
    setBusy(inspect ? "Detecting faces…" : "Tracking motion at 25 Hz…");
    try {
      if (inspect) {
        const s: Scan = await api("capture/inspect", {
          method: "POST",
          body,
          signal: controller.signal,
        });
        const size = Math.min(s.width, s.height);
        setScan(s);
        setCrop(
          s.faces[0] ?? {
            x: Math.floor((s.width - size) / 2),
            y: Math.floor((s.height - size) / 2),
            size,
          },
        );
        setStart(offset);
        const remaining = Math.floor((s.duration - offset) * 100) / 100;
        setDuration(Math.min(f === video ? duration : 30, remaining));
        setVideo(f);
        if (f !== video) setText("");
        setTake(undefined);
        setTitle("");
      } else {
        for (const [k, v] of Object.entries({
          ...crop,
          duration,
          captions,
          language,
          text,
        }))
          body.set(k, String(v));
        const data = await api("capture/extract", {
          method: "POST",
          body,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        const score = readCapture(data.score),
          points = new Int16Array(bytes(data.points).buffer);
        if (!score || points.length !== 1458 * score.frames.length)
          throw Error("Incomplete tracking data");
        const blob = new Blob([bytes(data.clip)], { type: "video/mp4" });
        setTake({
          score,
          source: {
            url: URL.createObjectURL(blob),
            points,
            covered: data.covered,
            phones: data.phones,
            error: data.alignment_error,
            start: offset,
          },
        });
        setTitle("");
      }
    } catch (e) {
      if (!controller.signal.aborted)
        setError(e instanceof Error ? e.message : "Import failed");
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy("");
      }
    }
  }
  function adjust(change: Partial<Crop>) {
    if (!scan) return;
    const next = { ...crop, ...change };
    setCrop({
      ...next,
      x: bound(next.x, scan.width - next.size),
      y: bound(next.y, scan.height - next.size),
    });
  }
  const choose = () => file.current?.click();
  return createPortal(
    <dialog
      className="mc"
      aria-label="Motion Capture"
      data-help="Importe une vidéo, recadre le visage et analyse ses mouvements."
      ref={dialog}
      onCancel={props.close}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const f = e.dataTransfer.files[0];
        if (f) void upload(f);
      }}
    >
      <div className="mc-top">
        <ScanFace />
        <strong>Motion Capture</strong>
        <small>GNM V4 · 25 Hz</small>
        <input
          hidden
          ref={file}
          type="file"
          accept="video/mp4,video/quicktime,video/webm,.mov,.mkv"
          data-help="Choisis une vidéo MP4, MOV ou WebM à analyser."
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void upload(f);
          }}
        />
        <button
          data-help="Choisis une vidéo à importer dans Motion Capture."
          disabled={!!busy}
          onClick={choose}
        >
          <Upload />
          Import video
        </button>
        <button
          data-help="Ferme Motion Capture sans modifier la pose actuelle."
          onClick={props.close}
          aria-label="Close motion capture"
        >
          <X />
        </button>
      </div>
      <div className="mc-body">
        {error && <div role="alert">{error}</div>}
        {busy && (
          <div role="status">
            {busy} <progress />
          </div>
        )}
        {!take && !scan && (
          <button
            className="mc-drop"
            data-help="Choisis une vidéo à analyser ou dépose-la dans cette zone."
            disabled={!!busy}
            onClick={choose}
          >
            <Upload />
            <b>Drop a video here or browse</b>
            <span>MP4 · MOV · WebM · 256 MB max</span>
            <span>Processed on your Studio server. No video saved.</span>
          </button>
        )}
        {scan && video && !take && (
          <div className="mc-setup">
            <div
              className="mc-poster"
              data-help="Clique sur l’image pour centrer le carré de recadrage."
              style={{
                width: `min(100%, ${(67 * scan.width) / scan.height}dvh)`,
              }}
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                adjust({
                  x: Math.round(
                    ((e.clientX - r.left) * scan.width) / r.width -
                      crop.size / 2,
                  ),
                  y: Math.round(
                    ((e.clientY - r.top) * scan.height) / r.height -
                      crop.size / 2,
                  ),
                });
              }}
            >
              <img
                src={"data:image/jpeg;base64," + scan.poster}
                alt="Video frame. Click to center the crop."
              />
              <div
                style={{
                  left: `${(crop.x / scan.width) * 100}%`,
                  top: `${(crop.y / scan.height) * 100}%`,
                  width: `${(crop.size / scan.width) * 100}%`,
                }}
              />
            </div>
            <fieldset disabled={!!busy} className="mc-card mc-options">
              <b>{video.name}</b>
              <small>
                {scan.width} × {scan.height} · {scan.duration.toFixed(2)} s
              </small>
              <div className="mc-row">
                {scan.faces.map((r, i) => (
                  <button
                    key={i}
                    data-help={`Sélectionne le visage ${i + 1} pour le recadrage.`}
                    aria-pressed={crop === r}
                    onClick={() => setCrop(r)}
                  >
                    Face {i + 1}
                  </button>
                ))}
              </div>
              <span>
                {!scan.faces.length ? "No clear face detected. " : ""}Click the
                image to center the square. Keep one face in view throughout the
                take.
              </span>
              {(["size", "x", "y"] as const).map((k) => (
                <label
                  key={k}
                  data-help={
                    k === "size"
                      ? "Ajuste la taille du carré de recadrage."
                      : k === "x"
                        ? "Déplace le recadrage horizontalement."
                        : "Déplace le recadrage verticalement."
                  }
                >
                  {k === "size" ? "Crop size" : k.toUpperCase()}
                  <input
                    type="range"
                    data-help={
                      k === "size"
                        ? "Ajuste la taille du carré de recadrage."
                        : k === "x"
                          ? "Déplace le recadrage horizontalement."
                          : "Déplace le recadrage verticalement."
                    }
                    min={k === "size" ? 128 : 0}
                    max={
                      k === "size"
                        ? Math.min(scan.width, scan.height)
                        : (k === "x" ? scan.width : scan.height) - crop.size
                    }
                    value={crop[k]}
                    onChange={(e) => adjust({ [k]: +e.target.value })}
                  />
                  <output>{crop[k]}</output>
                </label>
              ))}
              <div className="mc-row">
                <label data-help="Choisit le début de l’extrait vidéo à analyser.">
                  Start (s)
                  <input
                    type="number"
                    data-help="Choisit le début de l’extrait en secondes."
                    min="0"
                    step="0.04"
                    value={start}
                    onChange={(e) => {
                      const v = bound(+e.target.value, scan.duration - 0.08);
                      setStart(v);
                      setDuration(
                        Math.min(duration, +(scan.duration - v).toFixed(3)),
                      );
                    }}
                  />
                </label>
                <label data-help="Choisit la durée de l’extrait vidéo à analyser.">
                  Duration (s)
                  <input
                    type="number"
                    data-help="Choisit la durée de l’extrait en secondes."
                    min="0.08"
                    max={Math.min(30, scan.duration - start)}
                    step="0.04"
                    value={duration}
                    onChange={(e) => setDuration(+e.target.value)}
                  />
                </label>
                <button
                  data-help="Relance la détection au nouveau point de départ."
                  onClick={() => upload(video, true, start)}
                >
                  Rescan at start
                </button>
              </div>
              <small>
                Up to 30 s per take · rescan after changing the start to refresh
                the image.
              </small>
              <label data-help="Masque les sous-titres blancs fixes pendant le suivi.">
                <input
                  type="checkbox"
                  data-help="Masque les sous-titres blancs fixes pendant le suivi."
                  checked={captions}
                  onChange={(e) => setCaptions(e.target.checked)}
                />
                Filter fixed white captions
              </label>
              <details data-help="Ouvre l’alignement facultatif du texte parlé.">
                <summary data-help="Ouvre l’alignement facultatif du texte parlé.">
                  Phoneme alignment · optional
                </summary>
                <p>
                  One speaker only. Enter the exact words in the selected
                  interval. No speech synthesis.
                </p>
                <select
                  aria-label="Language"
                  data-help="Choisit la langue du texte à aligner."
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                >
                  <option value="fr">French</option>
                  <option value="en">English</option>
                  <option value="ru">Russian</option>
                </select>
                <textarea
                  aria-label="Transcript"
                  data-help="Saisis le texte exact prononcé dans l’extrait."
                  maxLength={950}
                  placeholder="Exact transcript"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                />
              </details>
              <button
                className="mc-primary"
                data-help="Analyse le mouvement du visage dans l’extrait choisi."
                disabled={
                  duration < (captions ? 1 : 0.08) ||
                  duration > 30 ||
                  duration + start > scan.duration + 0.01
                }
                onClick={() => upload(video, false, start)}
              >
                Analyze motion
              </button>
              {captions && (
                <small>
                  Minimum 1 s. The mask only affects tracking, not the preview.
                </small>
              )}
            </fieldset>
          </div>
        )}
        {take && (
          <Review
            key={url || title}
            {...{ take, save, title, target, setTarget }}
            studio={props}
            back={() => {
              setTake(undefined);
              setError("");
            }}
          />
        )}
        <div className="mc-row mc-library">
          <b>Expression library</b>
          <small>On this browser · motion only</small>
          {clips.map((c) => (
            <div key={c.name}>
              <button
                disabled={!!busy}
                data-help={`Ouvre le clip de mouvement « ${c.name} ».`}
                onClick={() => {
                  setTitle(c.name);
                  setTake({ score: c.score });
                  setError("");
                }}
              >
                {c.name}
              </button>
              <button
                aria-label="Delete clip"
                title={"Delete " + c.name}
                data-help={`Supprime le clip de mouvement « ${c.name} ».`}
                onClick={() => persist(clips.filter((item) => item !== c))}
              >
                <X />
              </button>
            </div>
          ))}
        </div>
      </div>
    </dialog>,
    document.body,
  );
}

const traces = [
  ["Jaw", "jaw", "#6ce5bf"],
  ["Rounding", "pucker", "#87b9ff"],
  ["Smile", "smileL", "#ff98b1"],
  ["Eyelid", "lidL", "#ffc66d"],
];
function Review({
  take,
  studio,
  target,
  setTarget,
  save,
  title,
  back,
}: {
  take: Take;
  studio: Props;
  target: string;
  setTarget: (id: string) => void;
  save: (name: string, score: Capture) => boolean;
  title: string;
  back: () => void;
}) {
  const { source, score } = take,
    { channels, frames } = score,
    last = frames.length - 1;
  const video = useRef<HTMLVideoElement>(null),
    overlay = useRef<HTMLCanvasElement>(null),
    lips = useRef<HTMLCanvasElement>(null);
  const [i, frame] = useState(0),
    [selectedPhone, selectPhone] = useState<Phone>(),
    [a, setA] = useState(0),
    [b, setB] = useState(last),
    [playing, play] = useState(false),
    [slow, half] = useState(false),
    [dots, show] = useState(false),
    [articulate, enable] = useState(true),
    [name, rename] = useState(title),
    [notice, notify] = useState("");
  const look = useMemo(
    () => ({
      ...defaults,
      ...(target === studio.id
        ? studio.view
        : chooseLook(
            target,
            studio.list.find((v) => v.id === target),
          )),
      angle: 0,
      compare: false,
      wire: false,
    }),
    [target, studio.id, studio.view, studio.list],
  );
  const curves = useMemo(
    () =>
      traces.map(([, key]) => {
        const j = channels.indexOf(key);
        return frames
          .map(
            (f, k) =>
              `${(k * 1000) / last},${key === "lidL" ? 12 - 10 * f[j] : 23 - 22 * f[j]}`,
          )
          .join(" ");
      }),
    [frames, channels, last],
  );
  function pause() {
    video.current?.pause();
    play(false);
  }
  function seek(k: number, selected?: Phone) {
    pause();
    selectPhone(selected);
    k = bound(k, last);
    frame(k);
    if (video.current) video.current.currentTime = k / 25;
  }
  function toggle() {
    if (playing) {
      pause();
      return;
    }
    const start = i < a || i >= b ? a : i;
    selectPhone(undefined);
    frame(start);
    const v = video.current;
    if (v) {
      v.currentTime = start / 25;
      v.playbackRate = slow ? 0.5 : 1;
      v.play().catch(() => {
        play(false);
        notify("Cannot play this preview.");
      });
    }
    play(true);
  }
  useEffect(() => {
    if (!playing) return;
    const v = video.current;
    if (v) v.playbackRate = slow ? 0.5 : 1;
    let id = 0;
    const epoch = performance.now(),
      from = i;
    function tick() {
      const k = Math.floor(
        v
          ? v.currentTime * 25 + 0.0001
          : from + (performance.now() - epoch) / (slow ? 80 : 40),
      );
      if (k > b || v?.ended) {
        seek(b);
        return;
      }
      frame(k);
      id = requestAnimationFrame(tick);
    }
    tick();
    return () => cancelAnimationFrame(id);
  }, [playing, slow, b]);
  function draw() {
    const v = video.current,
      ctx = overlay.current?.getContext("2d"),
      detail = lips.current?.getContext("2d");
    if (!source || !v || v.readyState < 2 || !ctx || !detail) return;
    const pos = (n: number, d: number) =>
      source.points[i * 1458 + n * 2 + d] / 4;
    ctx.clearRect(0, 0, 840, 840);
    if (dots) {
      ctx.fillStyle = "#82ffcf";
      for (let j = 0; j < 729; j++)
        ctx.fillRect(pos(j, 0) - 1.5, pos(j, 1) - 1.5, 3, 3);
    }
    const x = (pos(226, 0) + pos(233, 0)) / 2,
      y = (pos(226, 1) + pos(233, 1)) / 2;
    const w = Math.min(560, Math.max(180, (pos(135, 0) - pos(510, 0)) * 1.65));
    detail.clearRect(0, 0, 480, 216);
    const scale = v.videoWidth / 840;
    detail.drawImage(
      v,
      (x - w / 2) * scale,
      (y - w * 0.225) * scale,
      w * scale,
      w * 0.45 * scale,
      0,
      0,
      480,
      216,
    );
    if (dots)
      for (const n of [510, 135, 226, 227, 597, 233, 234, 603]) {
        detail.fillStyle =
          n === 135 || n === 510
            ? "#6ce5bf"
            : [226, 227, 597].includes(n)
              ? "#87b9ff"
              : "#ff98b1";
        detail.beginPath();
        detail.arc(
          240 + ((pos(n, 0) - x) * 480) / w,
          108 + ((pos(n, 1) - y) * 480) / w,
          4,
          0,
          2 * Math.PI,
        );
        detail.fill();
      }
  }
  useEffect(draw, [i, dots, source]);
  // Two nearby acoustic peaks can share a video frame. Keep the chosen one.
  const phone =
    selectedPhone ??
    source?.phones.find((p) => p.start <= i / 25 && p.end > i / 25);
  const range = () => ({
    format: "gnm-motion-1",
    channels,
    frames: frames.slice(a, b + 1),
  });
  return (
    <>
      <div className="mc-row mc-bar">
        <button data-help="Revient au choix de la vidéo et du recadrage." onClick={back}>
          ← {studio.list.length ? "Import / crop" : "Back"}
        </button>
        <select
          aria-label="Target avatar"
          data-help="Choisit l’avatar qui recevra le mouvement analysé."
          value={target}
          onChange={(e) => setTarget(e.target.value)}
        >
          {studio.list.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
        </select>
        <label data-help="Active les corrections d’articulation de la bouche.">
          <input
            type="checkbox"
            checked={articulate}
            data-help="Active les corrections d’articulation de la bouche."
            onChange={(e) => enable(e.target.checked)}
          />
          Articulation
        </label>
        {source && (
          <label data-help="Affiche les points de repère du visage sur la vidéo.">
            <input
              type="checkbox"
              checked={dots}
              data-help="Affiche les points de repère du visage sur la vidéo."
              onChange={(e) => show(e.target.checked)}
            />
            Landmarks
          </label>
        )}
        <output>
          {frames.length} poses · {channels.length} channels
        </output>
      </div>
      <div className={"mc-review" + (source ? "" : " mc-only")}>
        {source && (
          <div className="mc-square">
            <video
              playsInline
              preload="auto"
              src={source.url}
              ref={video}
              onLoadedData={draw}
              onSeeked={draw}
              onError={() =>
                notify("Video preview unavailable. Check H.264 playback.")
              }
            />
            <canvas width="840" height="840" ref={overlay} />
            <small>Source · {(source.start + i / 25).toFixed(2)} s</small>
          </div>
        )}
        <div
          className="mc-square"
          data-help="Inspecte l’avatar et sa pose produite par la capture."
        >
          <Stage
            player={false}
            id={target}
            pose={initial}
            view={look}
            onNames={() => {}}
            capturePose={() =>
              sampleCapture(score, i * 40, {}, 1, 1, articulate).pose
            }
          />
          <small>
            GNM ·{" "}
            {studio.list.find((v) => v.id === target)?.name || "No avatar"}
          </small>
        </div>
        <div className="mc-card mc-data">
          {source && (
            <div>
              <canvas className="mc-lips" width="480" height="216" ref={lips} />
              <small>
                Lip detail{" "}
                {source.covered.length > 0 &&
                  `· ${Math.round(source.covered[i] * 100)}% masked`}
              </small>
            </div>
          )}
          <div>
            {[
              ...traces,
              ["Lip press", "press", "#6ce5bf"],
              ["Stretch", "stretch", "#87b9ff"],
              ["Upper lip", "upperLip", "#87b9ff"],
              ["Brow", "innerL", "#ffc66d"],
            ].map(([label, key, color]) => {
              const v = frames[i][channels.indexOf(key)];
              return (
                <div key={key} className="mc-level">
                  <span>{label}</span>
                  <meter
                    min={["innerL", "lidL", "smileL"].includes(key) ? -1 : 0}
                    max="1"
                    value={v}
                    style={{ accentColor: color }}
                  />
                  <output style={{ color }}>{v.toFixed(2)}</output>
                </div>
              );
            })}
          </div>
        </div>
      </div>
      <div className="mc-card mc-timeline">
        <div className="mc-row">
          <button
            onClick={() => seek(i - 1)}
            aria-label="Previous frame"
            data-help="Affiche l’image précédente de la vidéo."
            disabled={!i}
          >
            <StepBack />
          </button>
          <button
            className="mc-primary"
            data-help="Lit ou met en pause la prévisualisation du mouvement."
            onClick={toggle}
          >
            {playing ? <Pause /> : <Play />}
            {playing ? "Pause" : "Play"}
          </button>
          <button
            onClick={() => seek(i + 1)}
            aria-label="Next frame"
            data-help="Affiche l’image suivante de la vidéo."
            disabled={i === last}
          >
            <StepForward />
          </button>
          <label data-help="Lit la prévisualisation à demi-vitesse.">
            <input
              type="checkbox"
              checked={slow}
              data-help="Lit la prévisualisation à demi-vitesse."
              onChange={(e) => half(e.target.checked)}
            />
            Half speed
          </label>
          <output>
            {time(i)} / {time(last + 1)}
          </output>
          <button
            onClick={() => {
              pause();
              setA(i);
            }}
            data-help="Définit l’image actuelle comme début de l’extrait exporté."
            disabled={i >= b}
          >
            Set in
          </button>
          <button
            onClick={() => {
              pause();
              setB(i);
            }}
            data-help="Définit l’image actuelle comme fin de l’extrait exporté."
            disabled={i <= a}
          >
            Set out
          </button>
          <button
            onClick={() => {
              pause();
              setA(0);
              setB(last);
            }}
            data-help="Sélectionne toute la prise pour l’export."
          >
            Full take
          </button>
        </div>
        <div
          className="mc-plot"
          data-help="Clique sur la courbe pour aller à une image précise."
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            seek(Math.round((last * (e.clientX - r.left)) / r.width));
          }}
        >
          <div
            className="mc-band"
            style={{
              left: `${(a / last) * 100}%`,
              width: `${((b - a) / last) * 100}%`,
            }}
          />
          {traces.map(([label, key, color], k) => (
            <div key={key}>
              <small style={{ color }}>{label}</small>
              <svg viewBox="0 0 1000 25" preserveAspectRatio="none">
                <polyline
                  points={curves[k]}
                  stroke={color}
                  fill="none"
                  vectorEffect="non-scaling-stroke"
                  strokeWidth="1.6"
                />
              </svg>
            </div>
          ))}
          <i style={{ left: `${(i / last) * 100}%` }} />
        </div>
        <input
          aria-label="Frame"
          data-help="Déplace la tête de lecture sur une image précise."
          type="range"
          min={0}
          max={last}
          step={1}
          value={i}
          onChange={(e) => seek(+e.target.value)}
        />
        {source?.error && <div role="alert">{source.error}</div>}
        {!!source?.phones.length && (
          <div>
            <b>Phoneme alignment</b>{" "}
            <output>
              {phone ? (
                <>
                  /{phone.symbol}/ · {phone.family} · {phone.peak.toFixed(3)} s
                  · {(phone.confidence * 100).toFixed(0)}% alignment confidence
                  <br />
                  Nearest frame / rig target · Jaw {phone.jaw.toFixed(2)} /{" "}
                  {phone.expected.toFixed(2)} · Lip press{" "}
                  {phone.press.toFixed(2)} / {phone.expected_press.toFixed(2)} ·
                  Rounding {phone.pucker.toFixed(2)} /{" "}
                  {phone.expected_pucker.toFixed(2)}
                </>
              ) : (
                "Pause"
              )}
            </output>
            <div className="mc-row mc-phones">
              {source.phones.map((p) => (
                <button
                  key={p.peak}
                  aria-pressed={p === phone}
                  title={`${p.peak.toFixed(3)} s · ${p.family}`}
                  data-help={`Va au phonème ${p.symbol} dans la vidéo.`}
                  onClick={() => seek(p.frame, p)}
                >
                  {p.symbol}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      <div className="mc-row mc-save">
        <output>
          {time(a)} → {time(b + 1)} · {b - a + 1} frames
        </output>
        <input
          aria-label="Clip name"
          data-help="Saisis le nom du clip avant de l’enregistrer."
          placeholder="Clip name"
          value={name}
          onChange={(e) => {
            rename(e.target.value);
            notify("");
          }}
          maxLength={54}
        />
        <button
          data-help="Enregistre la portion sélectionnée dans la bibliothèque locale."
          onClick={() => {
            if (save(name.trim(), range())) notify("Saved on this browser.");
          }}
          disabled={!name.trim()}
        >
          Save clip
        </button>
        <button
          data-help="Exporte la portion sélectionnée au format JSON."
          onClick={() => download(name, range())}
        >
          <Download />
          Export JSON
        </button>
        <small>
          {notice || "Saves the selected motion only, with all channels."}
        </small>
      </div>
    </>
  );
}