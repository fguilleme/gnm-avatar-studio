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
const story: [number, string, string, string, number][] = [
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
  name,
}: {
  rx: Reactions;
  name: string;
}) {
  const [item, select] = useState("story"),
    [old, legacy] = useState(false),
    [playing, run] = useState(true),
    [intensity, level] = useState(1);
  const time = useRef(0),
    shown = useRef<Weights>({}),
    previous = useRef(item),
    bar = useRef<HTMLInputElement>(null),
    caption = useRef<HTMLOutputElement>(null);
  const length = item === "story" ? 19600 : 2200;
  useEffect(() => {
    let motion: Motion,
      step = -20,
      last = performance.now(),
      cache: Weights = {},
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
    rx.engine = "simulation";
    rx.server = true;
    rx.demo = (x, y, head) => {
      const now = performance.now();
      if (playing)
        time.current = Math.min(
          length,
          time.current + Math.min(100, now - last),
        );
      last = now;
      if (step > time.current) reset();
      while (step + 20 <= time.current) {
        step += 20;
        const t = step,
          storyMode = item === "story";
        const event = story.find((e) => e[0] === t);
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
        if (storyMode && t < 14200)
          rx.level(
            t > 13000 ||
              [2400, 5400, 7400, 10000].some((p) => t > p && t < p + 300)
              ? 0
              : 0.04 + 0.03 * rng(),
            t,
          );
        if (t && t % 200 === 0) rx.sent(6400, true, t);
        if (
          (storyMode && event && t > 0 && t < 14200) ||
          (!storyMode && t === 600)
        ) {
          const [family, key] = item.split(":");
          if (!storyMode)
            for (let j = 3; j >= 0; j--) rx.level(0.03, t - 20 * j);
          rx.receive(
            {
              turn: 1,
              revision: t,
              phase: "listening",
              audio_end: t / 1000,
              attitude: storyMode
                ? event![2]
                : family === "face"
                  ? key
                  : "attentive",
              gesture: storyMode
                ? event![3]
                : family === "gesture"
                  ? key
                  : "none",
              intensity: storyMode ? event![4] : family === "face" ? 0.62 : 0,
              attack_ms: 190,
              hold_ms: 1000,
              release_ms: 660,
              ttl_ms: 900,
              engine: "simulation",
            },
            t,
          );
        }
        const pose =
          !storyMode || t < 14200 ? listen : t < 15800 ? think : speak;
        cache = motion.sample(pose, t, x, y, undefined, head, !old);
        rx.apply(cache, pose, t, head);
      }
      if (bar.current) bar.current.value = String(step);
      if (caption.current) {
        const line = story.filter((e) => e[0] <= step).at(-1)!;
        const text =
          (step / 1000).toFixed(2) +
          " s · " +
          (item === "story" ? line[1] : item.split(":")[1]) +
          " · " +
          (old ? "Historical" : rx.attitude);
        if (caption.current.textContent !== text)
          caption.current.textContent = text;
      }
      if (playing && step >= length) run(false);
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
  }, [item, old, playing, rx, intensity, length]);
  return (
    <section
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
        <strong>Simulation · {name} · No mic / no audio</strong>
        <ReactionDebug rx={rx} demo />
      </div>
      <select
        aria-label="Preview"
        value={item}
        onChange={(e) => {
          const [family, key] = e.target.value.split(":");
          time.current =
            family === "story"
              ? 0
              : family === "face"
                ? 900
                : 600 + gestureDuration(key) * (paired(key) ? 0.25 : 0.5);
          select(e.target.value);
          run(false);
        }}
      >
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
      <output ref={caption} />
      {item !== "story" && (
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
        <a href="/player?talk=1">Back to Player</a>
      </div>
    </section>
  );
}
