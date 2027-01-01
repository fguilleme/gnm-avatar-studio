import { Dial } from "./Dial";
import { useEffect, useState } from "react";
import type { View } from "./Stage";
import { modes, optics, effects, type Options } from "./attention";
import "./eyePanel.css";
import { IrisGallery } from "./IrisGallery";

const canvas = () =>
  document.querySelector<HTMLCanvasElement & { eyeHistory?: unknown[] }>(
    ".surface canvas[data-ready]",
  );
function download() {
  const a = document.createElement("a");
  a.download = "gaze.json";
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(canvas()?.eyeHistory ?? [])], {
      type: "application/json",
    }),
  );
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const gazeHelp: Record<(typeof modes)[number], string> = {
  legacy: "Conserver les canaux oculaires manuels hérités, sans pilotage par cible.",
  contact: "Garder le regard sur le contact de la caméra.",
  target: "Viser le point monde défini par les coordonnées X, Y et Z ci-dessous.",
  auto: "Laisser le regard suivre automatiquement les phases de parole, de réflexion et de repos.",
};
const opticsHelp: Record<(typeof optics)[number], string> = {
  legacy: "Utiliser le matériau oculaire historique sans variante optique.",
  full: "Activer la variante complète; les effets cochés peuvent ajouter profondeur, cornée et détails de l’iris.",
  lite: "Utiliser la variante légère des yeux; les effets de profondeur et de fibres sont indisponibles.",
};
const effectHelp: Record<(typeof effects)[number], string> = {
  depth: "Simule un iris légèrement en retrait quand on regarde l’œil de biais. Full uniquement.",
  fibres: "Afficher le détail radial des fibres de l’iris.",
  cornea: "Étend le reflet de la lumière du portrait devant la pupille. Désactivé, le reflet de base subsiste.",
  sclera: "Nuance le blanc de l’œil et révèle de fines veinules près des coins en gros plan.",
  pupil: "Adapter la taille de la pupille à l’échelle choisie et à l’éclairage.",
};
const calibrationHelp: Record<string, string> = {
  Horizontal: "Décaler les deux yeux horizontalement, de -8 à +8 degrés.",
  Vertical: "Décaler les deux yeux verticalement, de -8 à +8 degrés.",
  "Left X": "Décaler horizontalement l’œil gauche, de -8 à +8 degrés.",
  "Left Y": "Décaler verticalement l’œil gauche, de -8 à +8 degrés.",
  "Right X": "Décaler horizontalement l’œil droit, de -8 à +8 degrés.",
  "Right Y": "Décaler verticalement l’œil droit, de -8 à +8 degrés.",
};
export function EyePanel({
  id,
  view,
  update,
  expanded = false,
}: {
  id: string;
  expanded?: boolean;
  view: View;
  update: (v: View) => void;
}) {
  const [show, set] = useState(expanded),
    [status, info] = useState(""),
    [note, msg] = useState("");
  useEffect(() => {
    if (!show) return;
    const h = setInterval(() => info(canvas()?.dataset.gaze ?? ""), 150);
    return () => clearInterval(h);
  }, [show]);
  const v = view.eyes;
  if (!v || !id) return null;
  const change = (patch: Partial<Options>) => {
    msg("");
    update({ ...view, eyes: { ...v, ...patch } });
  };
  const preview = (angle: number) =>
    update({ ...view, angle, reset: view.reset + 1 });
  const save = () => {
    try {
      const { iris: _preview, ...settings } = v;
      localStorage.setItem("eyes:" + id, JSON.stringify(settings));
      localStorage.setItem("eyesRevision:" + id, String(view.rigRevision ?? 0));
      msg("Saved on this device");
    } catch {
      msg("Browser storage unavailable");
    }
  };
  return (
    <div className="eye-panel">
      <button
        type="button"
        aria-expanded={show}
        data-help="Ouvrir ou fermer les réglages du regard, des matériaux oculaires et de leur diagnostic."
        onClick={() => set(!show)}
      >
        Eye contact
      </button>
      {show && (
        <>
          <output>{status}</output>
          <div className="mode-list">
            {(
              [
                ["Gaze mode", modes, "mode"],
                ["Eye material", optics, "material"],
              ] as const
            ).map(([label, list, key]) => (
              <fieldset
                key={key}
                data-help={
                  key === "mode"
                    ? "Choisir la manière dont les yeux suivent la caméra, une cible ou les phases d’animation."
                    : "Choisir la variante de matériau utilisée par les yeux."
                }
              >
                <legend>{label}</legend>
                {list.map((x) => (
                  <button
                    type="button"
                    key={x}
                    data-help={
                      key === "mode"
                        ? gazeHelp[x as (typeof modes)[number]]
                        : opticsHelp[x as (typeof optics)[number]]
                    }
                    aria-pressed={v[key] === x}
                    onClick={() => change({ [key]: x })}
                  >
                    {x}
                  </button>
                ))}
              </fieldset>
            ))}
          </div>
          {expanded && (
            <IrisGallery value={v.iris} legacy={v.material === "legacy"} change={iris => change({iris})} />
          )}
          <small>
            Virtual camera only · no webcam. Legacy uses manual eye channels.
          </small>
          <div>
            <button
              data-help="Tourner la caméra face au visage pour vérifier le regard de face."
              onClick={() => preview(0)}
            >
              Preview front
            </button>
            <button
              data-help="Tourner la caméra à 32 degrés pour vérifier le regard en trois-quarts."
              onClick={() => preview(32)}
            >
              Preview ¾
            </button>
          </div>
          {(v.mode === "auto" || v.mode === "target") && (
            <>
              <small>World target · metres</small>
              {["X", "Y", "Z"].map((a, i) => (
                <Dial
                  key={a}
                  name={"Target " + a}
                  help={`Déplacer la cible du regard sur l’axe ${a}; la valeur est en mètres et limitée de -1 à +1.`}
                  min={-1}
                  max={1}
                  step={0.01}
                  unit="m"
                  reset={[0.14, 0.29, 0.62][i]}
                  value={v.point[i]}
                  on={(n) => {
                    const point = structuredClone(v.point);
                    point[i] = n;
                    change({ point });
                  }}
                />
              ))}
              {v.mode === "auto" && (
                <div>
                  <button
                    data-help="Faire regarder l’avatar vers la cible actuelle pendant deux secondes."
                    onClick={() =>
                      canvas()?.dispatchEvent(
                        new CustomEvent("gnm-look", {
                          detail: { point: v.point, ms: 2000 },
                        }),
                      )
                    }
                  >
                    Look for 2 s
                  </button>
                  <button
                    data-help="Annuler le regard temporaire vers la cible et reprendre le comportement courant."
                    onClick={() =>
                      canvas()?.dispatchEvent(new CustomEvent("gnm-look"))
                    }
                  >
                    Cancel target
                  </button>
                </div>
              )}
            </>
          )}
          <details
            open
            data-help="Afficher ou masquer les décalages angulaires appliqués au regard."
          >
            <summary data-help="Ouvrir les décalages angulaires appliqués au regard.">
              Calibration
            </summary>
            {[
              "Horizontal",
              "Vertical",
              "Left X",
              "Left Y",
              "Right X",
              "Right Y",
            ].map((a, i) => (
              <Dial
                key={a}
                name={a}
                help={calibrationHelp[a]}
                min={-8}
                max={8}
                step={0.1}
                unit="°"
                value={v.offset[i]}
                disabled={v.mode === "legacy"}
                on={(n) =>
                  change({ offset: v.offset.map((x, j) => (i === j ? n : x)) })
                }
              />
            ))}
            <button
              data-help="Remettre tous les décalages de calibration à zéro degré."
              onClick={() => change({ offset: [0, 0, 0, 0, 0, 0] })}
            >
              Zero calibration
            </button>
          </details>
          {v.material !== "legacy" && (
            <>
              <Dial
                name="Pupil scale"
                help="Agrandir ou réduire la pupille; 1× garde la taille de référence et la plage va de 0,65× à 1,35×."
                unit="×"
                step={0.01}
                min={0.65}
                max={1.35}
                reset={1}
                value={v.pupil}
                on={(pupil) => change({ pupil })}
              />
              <div>
                {effects.map((a, i) => (
                  <label key={a}>
                    <input
                      type="checkbox"
                      data-help={effectHelp[a]}
                      checked={v.effects[i]}
                      disabled={v.material === "lite" && i < 2}
                      onChange={() =>
                        change({
                          effects: v.effects.map((x, j) => (i === j ? !x : x)),
                        })
                      }
                    />
                    {a}
                  </label>
                ))}
              </div>
            </>
          )}
          {(
            [
              ["micro", "Microsaccades"],
              ["assist", "Allow head assist"],
              ["debug", "Show axes"],
              ["trace", "Record gaze"],
            ] as const
          ).map(([k, a]) => (
            <label key={k}>
              <input
                type="checkbox"
                data-help={
                  k === "micro"
                    ? "Autoriser de petites micro-saccades en mode auto."
                    : k === "assist"
                      ? "Autoriser la compensation de tête quand le regard suivi atteint sa limite."
                      : k === "debug"
                        ? "Afficher les axes et l’état interne du regard sur la scène."
                        : "Enregistrer les trames du regard pour l’export JSON."
                }
                checked={v[k]}
                onChange={() => change({ [k]: !v[k] })}
              />
              {a}
            </label>
          ))}
          <div>
            <button
              data-help="Télécharger l’historique enregistré du regard au format JSON."
              onClick={download}
            >
              Export gaze JSON
            </button>
            <button
              data-help="Rétablit la couleur d’origine et passe le regard et le matériau en Legacy. Coupe les axes et la trace."
              onClick={() =>
                change({
                  iris: "original",
                  legacy: [0, 0, 0, 0],
                  mode: "legacy",
                  material: "legacy",
                  debug: false,
                  trace: false,
                })
              }
            >
              Original eyes
            </button>
          </div>
          <button
            data-help="Enregistre les réglages des yeux sur cet appareil, sauf la teinte temporaire de l’iris."
            onClick={save}
          >
            Save eyes locally
          </button>
          <small>{note}</small>
        </>
      )}
    </div>
  );
}