import { Dial } from "./Dial";
import { useEffect, useState } from "react";
import type { View } from "./Stage";
import {
  defaults,
  modes,
  profiles,
  diagnostics,
  controls,
  type Mouth,
} from "./mouthSettings";
import "./eyePanel.css";
const selectHelp: Record<"mode" | "profile" | "debug", string> = {
  mode: "Choisir la version du matériau de bouche: A garde l’original, B active le relief et l’ivoire, C demande les effets de cavité; sans support ou effets actifs, le rendu revient à B.",
  profile: "Choisir le profil de rendu: Auto suit l’écran, Desktop permet la cavité complète et Mobile utilise la variante légère.",
  debug: "Choisir un diagnostic temporaire pour visualiser les matériaux, le masque, la profondeur ou l’éclairage de la bouche.",
};
const controlHelp: Record<keyof typeof controls, string> = {
  relief: "Renforcer ou réduire le relief des lèvres et de la peau autour de la bouche, de 0 à 100 %.",
  tint: "Régler la teinte ivoire de l’émail, de 0 à 100 %.",
  occlusion: "Renforcer ou réduire l’occlusion des lèvres et des surfaces internes, de 0 à 100 %.",
  transmission: "Régler la transmission lumineuse de l’émail fin, de 0 à 100 %.",
  scatter: "Régler la diffusion locale de la lumière dans la bouche, de 0 à 100 %.",
  wet: "Renforcer ou réduire le film humide et les reflets brillants, de 0 à 100 %.",
};
export function MouthPanel({
  id,
  view,
  update,
}: {
  id: string;
  view: View;
  update: (v: View) => void;
}) {
  const [open, set] = useState(false),
    [active, info] = useState(""),
    [note, msg] = useState("");
  useEffect(() => {
    if (!open) return;
    const h = setInterval(
      () =>
        info(
          document.querySelector<HTMLCanvasElement>(
            ".surface canvas[data-ready]",
          )?.dataset.mouth ?? "",
        ),
      160,
    );
    return () => clearInterval(h);
  }, [open]);
  const v = view.mouth;
  if (!v || !id) return null;
  const change = (p: Partial<Mouth>) => {
    msg("");
    update({ ...view, mouth: { ...v, ...p } });
  };
  function save(reset = false) {
    try {
      if (reset) {
        localStorage.removeItem("mouth:" + id);
        change(defaults);
      } else
        localStorage.setItem(
          "mouth:" + id,
          JSON.stringify({ ...v, debug: "final" }),
        );
      localStorage.setItem("mouthRevision:" + id, String(view.rigRevision ?? 0));
      msg(reset ? "Reset" : "Saved on this device");
    } catch {
      msg("Storage unavailable");
    }
  }
  return (
    <div className="eye-panel">
      <button
        type="button"
        aria-expanded={open}
        data-help="Ouvrir ou fermer les réglages des matériaux de bouche et de leur diagnostic."
        onClick={() => set(!open)}
      >
        Mouth materials
      </button>
      {open && (
        <>
          <output>Active: {active}</output>
          {(
            [
              ["mode", "Mouth version", modes],
              ["profile", "Mouth profile", profiles],
              ["debug", "Mouth diagnostic", diagnostics],
            ] as const
          ).map(([k, label, options]) => (
            <label key={k}>
              {label}
              <select
                aria-label={label}
                data-help={selectHelp[k]}
                value={v[k]}
                onChange={(e) => change({ [k]: e.target.value })}
              >
                {options.map((m) => (
                  <option key={m} value={m}>
                    {k === "mode" ? m.toUpperCase() : m}
                  </option>
                ))}
              </select>
            </label>
          ))}
          {(Object.keys(controls) as (keyof typeof controls)[]).map((k) => (
            <Dial
              key={k}
              name={controls[k]}
              help={controlHelp[k]}
              value={Math.round(100 * v[k])}
              reset={Math.round(100 * defaults[k])}
              on={(n) => change({ [k]: n / 100 })}
            />
          ))}
          <small>
            A: original · B: relief and ivory · C: all controls. Diagnostics are
            temporary.
          </small>
          <div>
            <button
              type="button"
              data-help="Enregistrer localement les réglages actuels de bouche pour cet avatar."
              onClick={() => save()}
            >
              Save mouth locally
            </button>
            <button
              type="button"
              data-help="Supprimer les réglages locaux de bouche et revenir aux valeurs par défaut."
              onClick={() => save(true)}
            >
              Reset mouth
            </button>
          </div>
          <small>{note}</small>
        </>
      )}
    </div>
  );
}