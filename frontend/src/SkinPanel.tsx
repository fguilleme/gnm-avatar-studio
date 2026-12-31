import { useEffect, useState } from "react";
import type { View } from "./Stage";
import {
  defaults,
  modes,
  profiles,
  diagnostics,
  controls,
  type Skin,
} from "./skinSettings";
import "./eyePanel.css";
const selectHelp: Record<"mode" | "profile" | "debug", string> = {
  mode: "Choisir la version du matériau de peau: A garde l’original, B ajoute le relief synthétique et C demande la diffusion; si elle est indisponible, le rendu revient à B.",
  profile: "Choisir le profil de diffusion: Auto suit l’écran, Desktop privilégie le calcul HDR et Mobile utilise la variante légère.",
  debug: "Choisir un diagnostic temporaire pour visualiser la peau, ses cartes, ses normales ou sa diffusion.",
};
const controlHelp: Record<keyof typeof controls, string> = {
  relief: "Renforcer ou réduire le relief des pores et micro-détails de la peau, de 0 à 100 %.",
  roughness: "Rendre la peau plus mate ou plus lisse, de 0 à 100 %.",
  correction: "Corriger la luminosité basse fréquence de la peau, de 0 à 100 %.",
  scatter: "Régler la force de la diffusion sous la peau, de 0 à 100 %.",
  radius: "Régler le rayon de diffusion, de 0 à 4 mm.",
  transmission: "Régler la transmission de lumière dans les zones fines, de 0 à 100 %.",
};
export function SkinPanel({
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
          )?.dataset.skin ?? "",
        ),
      160,
    );
    return () => clearInterval(h);
  }, [open]);
  const v = view.skin;
  if (!v || !id) return null;
  const change = (p: Partial<Skin>) => {
    msg("");
    update({ ...view, skin: { ...v, ...p } });
  };
  function save(reset = false) {
    try {
      if (reset) {
        localStorage.removeItem("skin:" + id);
        change(defaults);
      } else
        localStorage.setItem(
          "skin:" + id,
          JSON.stringify({ ...v, debug: "final" }),
        );
      localStorage.setItem("skinRevision:" + id, String(view.rigRevision ?? 0));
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
        data-help="Ouvrir ou fermer les réglages des matériaux de peau et de leur diagnostic."
        onClick={() => set(!open)}
      >
        Skin materials
      </button>
      {open && (
        <>
          <output>Active: {active}</output>
          {(
            [
              ["mode", "Skin version", modes],
              ["profile", "Skin profile", profiles],
              ["debug", "Skin diagnostic", diagnostics],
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
            <label key={k}>
              {controls[k]}
              <input
                aria-label={controls[k]}
                type="range"
                data-help={controlHelp[k]}
                min="0"
                max={k === "radius" ? 400 : 100}
                value={Math.round(100 * v[k])}
                onChange={(e) => change({ [k]: Number(e.target.value) / 100 })}
              />
              {k === "radius" ? v[k].toFixed(2) : Math.round(100 * v[k])}
            </label>
          ))}
          <small>
            A: original · B: synthetic pores · C: diffusion. Diagnostics are
            temporary.
          </small>
          <div>
            <button
              type="button"
              data-help="Faire défiler rapidement les versions A, B et C; le diagnostic revient au rendu final."
              onClick={() =>
                change({
                  mode: modes[(modes.indexOf(v.mode) + 1) % 3],
                  debug: "final",
                })
              }
            >
              Cycle A / B / C
            </button>
            <button
              type="button"
              data-help="Enregistrer localement les réglages actuels de peau pour cet avatar."
              onClick={() => save()}
            >
              Save skin locally
            </button>
            <button
              type="button"
              data-help="Supprimer les réglages locaux de peau et revenir aux valeurs par défaut."
              onClick={() => save(true)}
            >
              Reset skin
            </button>
          </div>
          <small>{note}</small>
        </>
      )}
    </div>
  );
}