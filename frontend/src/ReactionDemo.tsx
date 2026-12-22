import { useEffect, useRef, useState } from "react";
import { Motion, initial, conversation, smooth, type Weights } from "./motion";
import { faces, gestures, faceContexts, gestureContexts } from "./expressions";
import {
  natural,
  maxGain,
  gestureDuration,
  paired,
  mix,
  type Reactions,
} from "./reactions";
import { ReactionDebug } from "./ReactionDebug";
// Fixtures live in this lazy demo only. Never loaded by the microphone path.
type Cue = [
  ms: number,
  line: string,
  face: string,
  gesture: string,
  strength: number,
  reason?: string,
];
// A single uninterrupted turn. Feed the same decisions as the live listener:
// pauses alone must not trigger nods, especially during the setback.
const listening: Cue[] = [
  [0, "Tu sais…", "attentive", "none", 0],
  [800, "Hier, je suis parti…", "attentive", "none", 0.23, "incomplete"],
  [1400, "Je suis parti en balade…", "attentive", "none", 0.25, "neutral fact"],
  [2200, "Au bord du lac.", "attentive", "none", 0.26, "neutral fact"],
  [3400, "Et là…", "attentive", "none", 0.28, "incomplete"],
  [
    4800,
    "Tu devines ce que j’ai vu ?",
    "curious",
    "none",
    0.48,
    "confirmed question",
  ],
  [6200, "Un petit chien, tout seul…", "attentive", "none", 0.31, "incomplete"],
  [
    8000,
    "Il tremblait de froid.",
    "concerned",
    "head_tilt",
    0.55,
    "confirmed current clause",
  ],
  [9400, "Il avait l’air perdu…", "concerned", "none", 0.51, "current clause"],
  [11000, "Et puis, derrière moi…", "attentive", "none", 0.26, "incomplete"],
  [
    12200,
    "Sa maîtresse est arrivée !",
    "relieved",
    "slow_blink",
    0.54,
    "confirmed resolution",
  ],
  [13600, "Il a couru vers elle…", "relieved", "none", 0.38, "resolution"],
  [15000, "Et là…", "attentive", "none", 0.24, "incomplete"],
  [
    16600,
    "Il sautait de joie !",
    "happy",
    "none",
    0.57,
    "confirmed current clause",
  ],
  [18200, "Ça m’a touché.", "happy", "none", 0.36, "current clause"],
  [19400, "…", "attentive", "none", 0.18, "incomplete"],
];
const story: Cue[] = [
  [0, "…", "attentive", "none", 0],
  [800, "Hier, j’ai voulu…", "attentive", "none", 0.25],
  [2400, "Hier, j’ai voulu réparer mon ordinateur…", "attentive", "none", 0.28],
  [4600, "Et là, j’ai fait une…", "attentive", "none", 0.26],
  [5400, "Et là, j’ai fait une sacrée bêtise…", "concerned", "head_tilt", 0.38],
  [6600, "J’ai effacé…", "concerned", "none", 0.44],
  [7400, "J’ai effacé tout mon disque dur…", "concerned", "recoil", 0.7],
  [9200, "Heureusement…", "relieved", "slow_blink", 0.35],
  [10000, "Heureusement, j’avais une sauvegarde…", "relieved", "none", 0.55],
  [11400, "Et j’ai tout ré…", "relieved", "none", 0.45],
  [12000, "Et j’ai tout récupéré…", "happy", "none", 0.51],
  [13000, "Et j’ai tout récupéré, absolument tout.", "happy", "none", 0.58],
  [14200, "…", "attentive", "none", 0],
  [15800, "Ouf, tu as eu chaud.", "relieved", "none", 0.52],
  [17200, "On vérifie la sauvegarde ensemble ?", "curious", "none", 0.48],
];
function seed() {
  let n = 1729;
  return () => (n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 4294967296;
}
export default function ReactionDemo({
  rx,
  id,
  name,
}: {
  rx: Reactions;
  id: string;
  name: string;
}) {
  const [item, select] = useState("listening"),
    [old, legacy] = useState(false),
    [playing, run] = useState(true),
    [intensity, level] = useState(1);
  const time = useRef(0),
    shown = useRef<Weights>({}),
    previous = useRef(item),
    panel = useRef<HTMLElement>(null),
    bar = useRef<HTMLInputElement>(null),
    caption = useRef<HTMLSpanElement>(null);
  const loop = item === "listening";
  const sequence = loop ? listening : item === "story" ? story : null;
  const length = loop ? 20000 : sequence ? 19600 : 2200;
  // Share Stage's camera-fit area even though this route never mounts Talk.
  useEffect(() => {
    const controls = panel.current!;
    const player = controls.closest<HTMLElement>("main.player")!;
    const observer = new ResizeObserver(() => {
      player.style.setProperty(
        "--simulation-height",
        `${controls.offsetHeight}px`,
      );
    });
    observer.observe(controls);
    return () => {
      observer.disconnect();
      player.style.removeProperty("--simulation-height");
    };
  }, []);
  useEffect(() => {
    let motion: Motion,
      step = -20,
      last = performance.now(),
      cache: Weights = {},
      opening: Weights = {},
      rng = seed();
    // Blend only catalogue selections. Time seeks, A/B and freeze remain
    // exact; rapid selections start from the last displayed composition.
    const from =
      !old && item !== previous.current && item.startsWith("face:")
        ? { ...shown.current }
        : null;
    previous.current = item;
    const selectedAt = last;
    const listen = conversation(initial, "listening", true),
      think = conversation(initial, "thinking"),
      speak = conversation(initial, "speaking");
    const clock = { currentTime: 0, ended: false };
    const reset = () => {
      rng = seed();
      motion = new Motion(seed());
      rx.setRandom(seed());
      rx.arm();
      rx.begin(1);
      step = -20;
    };
    reset();
    rx.settings = {
      ...natural,
      enabled: !old,
      listen: intensity,
      speak: intensity,
    };
    const engine = loop ? "Horizon simulation" : "simulation";
    rx.engine = engine;
    rx.server = true;
    rx.demo = (x, y, head) => {
      const now = performance.now();
      if (playing) {
        const next = time.current + Math.min(100, now - last);
        time.current = loop ? next % length : Math.min(length, next);
      }
      last = now;
      if (step > time.current) reset();
      while (step + 20 <= time.current) {
        step += 20;
        const t = step,
          storyMode = item === "story";
        const event = sequence?.find((e) => e[0] === t);
        if (storyMode && t === 14200) rx.finish(t);
        if (storyMode && t === 15800)
          rx.play(
            {
              utterance_id: "simulation",
              turn: 1,
              segment: 0,
              attitude: "relieved",
              intensity: 0.52,
              accents: [
                { start: 0, end: 1.35, attitude: "relieved", intensity: 0.52 },
                { start: 1.4, end: 3.75, attitude: "curious", intensity: 0.48 },
              ],
            },
            clock,
          );
        clock.currentTime = (t - 15800) / 1000;
        if (loop) {
          const pause = [2200, 4800, 8000, 12200, 16600].some(
            (p) => t > p && t < p + 480,
          );
          rx.level(pause ? 0 : 0.04 + 0.03 * rng(), t);
        } else if (storyMode && t < 14200)
          rx.level(
            t > 13000 ||
              [2400, 5400, 7400, 10000].some((p) => t > p && t < p + 300)
              ? 0
              : 0.04 + 0.03 * rng(),
            t,
          );
        if (t && t % 200 === 0) rx.sent(6400, true, t);
        if (
          (event && t > 0 && (loop || t < 14200)) ||
          (!sequence && t === 600)
        ) {
          const [family, key] = item.split(":");
          if (!sequence)
            for (let j = 3; j >= 0; j--) rx.level(0.03, t - 20 * j);
          rx.receive(
            {
              turn: 1,
              revision: t,
              phase: "listening",
              audio_end: t / 1000,
              attitude: event?.[2] ?? (family === "face" ? key : "attentive"),
              gesture: event?.[3] ?? (family === "gesture" ? key : "none"),
              intensity: event?.[4] ?? (family === "face" ? 0.62 : 0),
              reason: event?.[5],
              attack_ms: 190,
              hold_ms: 1000,
              release_ms: 660,
              ttl_ms: 900,
              engine,
            },
            t,
          );
        }
        const pose =
          !storyMode || t < 14200 ? listen : t < 15800 ? think : speak;
        cache = motion.sample(pose, t, x, y, undefined, head, !old);
        rx.apply(cache, pose, t, head);
        if (loop && t === 0) opening = { ...cache };
        if (loop && t > length - 460) {
          const blended = {};
          mix(cache, opening, smooth(1 - (length - t) / 460), blended);
          cache = blended;
        }
      }
      if (bar.current) bar.current.value = String(step);
      if (caption.current) {
        const line = sequence?.filter((e) => e[0] <= step).at(-1);
        const text =
          (step / 1000).toFixed(2) +
          " s · " +
          (line?.[1] ?? item.split(":")[1]) +
          " · " +
          (old ? "Historical" : rx.attitude);
        if (caption.current.textContent !== text)
          caption.current.textContent = text;
      }
      if (playing && !loop && step >= length) run(false);
      if (from && now - selectedAt < 330 && time.current === 900) {
        mix(from, cache, smooth((now - selectedAt) / 330), shown.current);
        return { ...shown.current };
      }
      shown.current = cache;
      return { ...cache };
    };
    return () => {
      rx.demo = undefined;
      rx.setRandom(Math.random);
      rx.clear();
    };
  }, [item, old, playing, rx, intensity, length, loop, sequence]);
  return (
    <section
      ref={panel}
      className="simulation"
      style={{
        position: "absolute",
        bottom: "max(12px,env(safe-area-inset-bottom))",
        left: "50%",
        transform: "translateX(-50%)",
        width: "min(94%,560px)",
        background: "#121d24ec",
        color: "#e4f6ed",
        padding: 12,
        borderRadius: 14,
        display: "grid",
        gap: 7,
        zIndex: 6,
        fontSize: 13,
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          gap: 6,
          alignItems: "center",
        }}
      >
        <strong style={{ overflowWrap: "anywhere" }}>
          Simulation · {name} · No mic / no audio
        </strong>
        <ReactionDebug rx={rx} demo />
      </div>
      <select
        aria-label="Preview"
        value={item}
        onChange={(e) => {
          const [family, key] = e.target.value.split(":");
          time.current =
            family === "story" || family === "listening"
              ? 0
              : family === "face"
                ? 900
                : 600 + gestureDuration(key) * (paired(key) ? 0.25 : 0.5);
          select(e.target.value);
          run(family === "listening");
        }}
      >
        <option value="listening">Listening · 20 s loop</option>
        <option value="story">Whisper · story replay</option>
        {Object.keys(faces).map((k) => (
          <option key={k} value={"face:" + k}>
            Face · {k}
          </option>
        ))}
        {Object.keys(gestures)
          .filter((k) => k !== "none")
          .map((k) => (
            <option key={k} value={"gesture:" + k}>
              Gesture · {k}
            </option>
          ))}
      </select>
      <output style={{ minHeight: loop ? "2.5em" : undefined }}>
        {loop && "Listening · "}
        <span ref={caption} />
      </output>
      {!sequence && (
        <small>
          {
            (item.startsWith("face:") ? faceContexts : gestureContexts)[
              item.split(":")[1]
            ]
          }
        </small>
      )}
      <input
        aria-label="Time"
        type="range"
        ref={bar}
        min={0}
        step={20}
        max={length}
        defaultValue={0}
        onInput={(e) => {
          time.current = +e.currentTarget.value;
          run(false);
        }}
      />
      <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
        Intensity
        <input
          aria-label="Intensity"
          type="range"
          style={{ flex: 1, minWidth: 0 }}
          disabled={old}
          min={0}
          max={maxGain.listen}
          step={0.05}
          value={intensity}
          onChange={(e) => level(+e.target.value)}
        />
        <span style={{ minWidth: "4ch" }}>{Math.round(intensity * 100)}%</span>
      </label>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <button
          onClick={() => {
            if (time.current >= length) time.current = 0;
            run(!playing);
          }}
        >
          {playing ? "Freeze" : "Play"}
        </button>
        <label>
          <input
            type="checkbox"
            checked={old}
            onChange={(e) => legacy(e.target.checked)}
          />{" "}
          Historical
        </label>
        <a href={"/player?talk=1&id=" + encodeURIComponent(id)}>
          Back to Player
        </a>
      </div>
    </section>
  );
}
