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
      <label data-help="Activez ou désactivez les réactions adaptées au sens de la conversation.">
        <input
          type="checkbox"
          data-help="Activez les réactions adaptées au sens de la conversation."
          checked={s.enabled}
          onChange={(e) => save({ enabled: e.target.checked })}
        />{" "}
        Adaptive reactions
      </label>
      <span
        className="reaction-status"
        aria-live="off"
        data-help="Vérifiez ici le moteur de réaction actuellement utilisé."
      >
        Reaction engine: {status}
      </span>
      {s.enabled && (
        <>
          <label data-help="Choisissez l’intensité globale de la présence de l’avatar.">
            Presence
            <select
              data-help="Choisissez un préréglage de présence ou gardez vos réglages personnalisés."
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
                data-help={
                  [
                    "Réglez l’animation pendant l’écoute.",
                    "Réglez l’animation pendant la parole.",
                    "Réglez la fréquence des gestes.",
                  ][i]
                }
                min={0}
                max={maxGain[k]}
                step={0.05}
                value={s[k]}
                onChange={(e) => save({ [k]: +e.target.value })}
              />
            </label>
          ))}
          <label data-help="Choisissez le délai de silence avant la fin de la parole.">
            End silence
            <select
              data-help="Choisissez le temps d’attente après votre dernière parole."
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
      <button
        type="button"
        data-help="Rétablissez les réglages naturels des réactions."
        onClick={() => save(natural)}
      >
        Reset reactions
      </button>
      <a
        aria-label="Expression studio · simulation"
        data-help="Ouvrez la simulation pour observer les réactions sans microphone."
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