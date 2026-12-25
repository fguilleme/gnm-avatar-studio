import { useEffect, useState } from "react";
import {
  expressive,
  maxGain,
  natural,
  type Reactions,
  type Temperament,
} from "./reactions";
import { ReactionDebug } from "./ReactionDebug";
export function ReactionSettings({
  rx,
  temperament,
  id,
  onChange,
}: {
  rx: Reactions;
  temperament: Temperament;
  id: string;
  onChange: (value: typeof natural) => void;
}) {
  const s = rx.settings;
  const [status, report] = useState("");
  function save(delta: Partial<typeof natural>) {
    rx.settings = { ...s, ...delta };
    onChange(rx.settings);
  }
  useEffect(() => {
    const update = () =>
      report(
        !s.enabled
          ? "Historical"
          : rx.engine === "rules"
            ? "Local rules · fallback"
            : rx.engine || "Connecting",
      );
    update();
    const timer = setInterval(update, 400);
    return () => clearInterval(timer);
  }, [rx, s]);
  return (
    <>
      <label>
        <input
          type="checkbox"
          checked={s.enabled}
          onChange={(e) => save({ enabled: e.target.checked })}
        />{" "}
        Adaptive reactions
      </label>
      <span className="reaction-status" aria-live="off">
        Reaction engine: {status}
      </span>
      {s.enabled && (
        <>
          <label>
            Presence
            <select
              value={
                s.listen === expressive.listen &&
                s.speak === expressive.speak &&
                s.frequency === expressive.frequency
                  ? "expressive"
                  : s.listen === s.speak &&
                      s.listen === s.frequency &&
                      (s.listen === 0.6 || s.listen === 1)
                    ? s.listen
                    : ""
              }
              onChange={(e) => {
                if (e.target.value === "expressive") return save(expressive);
                const v = Number(e.target.value);
                save({ listen: v, speak: v, frequency: v });
              }}
            >
              <option disabled value="">
                Custom
              </option>
              <option value="0.6">Discreet</option>
              <option value="1">Natural</option>
              <option value="expressive">Expressive</option>
            </select>
          </label>
          {(["listen", "speak", "frequency"] as const).map((k, i) => (
            <label key={k}>
              {["Listening", "Speaking", "Gestures"][i]}{" "}
              {Math.round(s[k] * 100)}%
              <input
                type="range"
                min={0}
                max={maxGain[k]}
                step={0.05}
                value={s[k]}
                onChange={(e) => save({ [k]: +e.target.value })}
              />
            </label>
          ))}
          <label>
            End silence
            <select
              value={s.patience}
              onChange={(e) => save({ patience: +e.target.value })}
            >
              <option value={1300}>1.3 s</option>
              <option value={2100}>2.1 s · Patient</option>
            </select>
          </label>
        </>
      )}
      <ReactionDebug rx={rx} />
      <button type="button" onClick={() => save(natural)}>
        Reset reactions
      </button>
      <a
        aria-label="Expression studio · simulation"
        href={
          "/player?talk=1&demo=1&id=" +
          id +
          (temperament && temperament !== "balanced"
            ? "&temperament=" + temperament
            : "")
        }
      >
        Simulate reactions →
      </a>
    </>
  );
}
