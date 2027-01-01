import { Dial } from "./Dial";
import { useState } from "react";
import { FringeTools } from "./FringeEditor";
import type { View } from "./Stage";
import { autoStrands, maxStrands, hairMode } from "./hairDetail";
import { ExperimentalHair } from "./ExperimentalHair";
import { supportsBlond } from "./hairF";
import { settingsG, knobsG, maximaG } from "./hairG";
import {
  groom,
  labels,
  styles,
  textureBase,
  textureSize,
  type Groom,
} from "./hair";
import { curlNames, curlPreset, cutPreset, cutSettings } from "./hairPresets";
const sections: Record<string, [keyof Groom, string, number, number][]> = {
  "Fringe tuning": [
    ["bangs", "Bangs length", 15, 155],
    ["fringe", "Bangs coverage", 0, 100],
    ["fringeDirection", "Fringe direction", -65, 65],
  ],
  Length: [
    ["length", "Overall length", 40, 145],
    ["layers", "Layering", 0, 100],
    ["front", "Front length", 55, 140],
    ["sides", "Side length", 45, 150],
    ["back", "Back length", 40, 150],
    ["crown", "Crown length", 65, 155],
  ],
  Volume: [
    ["volume", "Global volume", 35, 170],
    ["topVolume", "Crown volume", 40, 180],
    ["sideVolume", "Side volume", 40, 180],
    ["rearVolume", "Back volume", 40, 180],
    ["lift", "Root lift", 0, 24],
    ["spread", "Tip spread", -10, 32],
    ["density", "Density", 65, 120],
    ["clump", "Clump thickness", 55, 155],
  ],
  "Wave & curl": [
    ["wave", "Wave amplitude", 0, 22],
    ["wavelength", "Wavelength", 35, 190],
    ["radius", "Curl radius", 0, 16],
    ["frequency", "Curl frequency", 1, 9],
    ["crownTexture", "Crown texture", 0, 100],
    ["shrinkage", "Curl shrinkage", 0, 100],
    ["irregular", "Curl irregularity", 0, 85],
    ["variation", "Strand variation", 0, 85],
    ["straight", "Root straightness", 0, 80],
    ["tips", "Tip curl", 0, 165],
  ],
  "Hairline & flow": [
    ["line", "Hairline height", -18, 18],
    ["lineWidth", "Hairline width", -45, 45],
    ["temple", "Temple recession", -25, 45],
    ["part", "Parting position", -80, 80],
    ["direction", "Parting direction", -40, 80],
    ["sweep", "Side sweep", -65, 65],
    ["ear", "Ear coverage", 0, 100],
    ["asym", "Asymmetry", -60, 60],
    ["flow", "Flow", -32, 32],
  ],
  "Pigment & gloss": [
    ["highlights", "Highlights", 0, 100],
    ["contrast", "Color variation", 0, 55],
    ["grey", "Grey hair", 0, 100],
    ["rough", "Roughness", 28, 100],
    ["spec", "Specular", 0, 90],
    ["aniso", "Anisotropy", 0, 95],
    ["opacity", "Strand opacity", 52, 100],
  ],
  Placement: [
    ["scale", "Scale", 94, 109],
    ["turn", "Rotation °", -22, 22],
    ["x", "X", -12, 12],
    ["y", "Y", -12, 12],
    ["z", "Z", -12, 12],
  ],
};
const groomHelp: Partial<Record<keyof Groom, string>> = {
  bangs: "Allonger ou raccourcir les mèches qui tombent sur le front.",
  fringe: "Augmenter ou réduire la couverture de la frange sur le front.",
  fringeDirection: "Orienter la frange vers la gauche ou la droite; le signe choisit le côté.",
  length: "Allonger ou raccourcir la chevelure globale.",
  layers: "Ajouter des dégradés; les couches raccourcissent les sections extérieures en gardant les pointes les plus longues.",
  front: "Régler la longueur des mèches à l’avant.",
  sides: "Régler la longueur des mèches sur les côtés.",
  back: "Régler la longueur des mèches à l’arrière.",
  crown: "Régler la longueur des mèches au sommet.",
  volume: "Augmenter ou réduire le volume global.",
  topVolume: "Augmenter ou réduire le volume au sommet.",
  sideVolume: "Augmenter ou réduire le volume sur les côtés.",
  rearVolume: "Augmenter ou réduire le volume à l’arrière.",
  lift: "Soulever ou aplatir les racines; une valeur élevée donne plus de volume à la racine.",
  spread: "Écarter ou rapprocher les pointes des mèches.",
  density: "Augmenter ou réduire le nombre de mèches générées.",
  clump: "Resserrer ou relâcher la largeur des bouquets de mèches.",
  wave: "Augmenter ou réduire l’amplitude de l’ondulation; zéro garde des mèches droites.",
  wavelength: "Régler la distance d’une ondulation à l’autre; une grande valeur espace les vagues.",
  radius: "Régler le rayon des boucles; une grande valeur forme des boucles plus larges.",
  frequency: "Régler le nombre de tours d’une boucle sur 21 cm; une grande valeur resserre la boucle.",
  crownTexture: "Ajouter une texture ondulée au sommet quand la chevelure est ondulée ou bouclée.",
  shrinkage: "Réduire la longueur visible quand les boucles se resserrent; zéro conserve toute la longueur.",
  irregular: "Ajouter des écarts irréguliers entre les formes de boucles.",
  variation: "Varier la position et la phase des mèches pour casser l’uniformité.",
  straight: "Garder la racine plus droite avant de commencer la boucle; une valeur élevée retarde la boucle.",
  tips: "Régler l’intensité de la boucle vers les pointes.",
  line: "Monter ou descendre la ligne des cheveux sur le front.",
  lineWidth: "Élargir ou resserrer la ligne des cheveux.",
  temple: "Régler le recul de la ligne des cheveux aux tempes.",
  part: "Déplacer la raie vers un côté ou vers l’autre.",
  direction: "Orienter le départ de la raie.",
  sweep: "Balayer les mèches latéralement pour accentuer le mouvement.",
  ear: "Couvrir davantage ou dégager les oreilles.",
  asym: "Introduire une différence de longueur ou de volume entre les côtés.",
  flow: "Faire tourner le flux global des mèches autour de la tête.",
  highlights: "Augmenter la proportion de mèches éclaircies.",
  contrast: "Renforcer ou atténuer la variation de luminosité entre les mèches.",
  grey: "Augmenter la proportion de mèches grises ou blanches.",
  rough: "Rendre la surface des fibres plus mate ou plus lisse.",
  spec: "Renforcer ou réduire les reflets brillants des fibres.",
  aniso: "Régler l’allongement des reflets dans le sens des fibres.",
  opacity: "Rendre les fibres plus ou moins opaques.",
  scale: "Agrandir ou réduire toute la chevelure.",
  turn: "Faire pivoter la chevelure autour de l’axe vertical.",
  x: "Déplacer la chevelure sur l’axe X; la plage est de -12 à +12 mm.",
  y: "Déplacer la chevelure sur l’axe Y; la plage est de -12 à +12 mm.",
  z: "Déplacer la chevelure sur l’axe Z; la plage est de -12 à +12 mm.",
};
const locksHelp = [
  "Resserrer ou relâcher les mèches en bouquets.",
  "Écarter ou rapprocher les pointes des mèches.",
  "Augmenter ou réduire la proportion de fibres libres.",
  "Varier la couleur entre les mèches.",
  "Renforcer ou réduire l’ombrage à l’intérieur des mèches.",
  "Élargir ou resserrer la largeur des reflets.",
  "Renforcer ou réduire l’occlusion entre les mèches.",
  "Augmenter ou réduire la diffusion de la lumière dans les fibres.",
  "Régler la longueur de la zone racine en millimètres.",
  "Refroidir ou réchauffer la tonalité blonde.",
] as const;
type CutProps = {
  h: Groom;
  fit: { style: string; settings?: Partial<Groom> };
  on: (cfg: Partial<Groom>) => void;
};

export function CutPicker({ h, fit, on }: CutProps) {
  const [undo, setUndo] = useState<Partial<Groom>>();
  function apply(style: string) {
    setUndo({ ...cutSettings(h), style: h.style });
    on(cutPreset(style, fit.settings));
  }
  return (
    <>
      <div
        className="cut-strip"
        role="group"
        aria-label="Haircuts"
        data-help="Parcourir les coupes disponibles et appliquer celle qui est sélectionnée."
        ref={(el) => {
          const current = el?.querySelector<HTMLElement>("[aria-pressed=true]");
          if (
            el &&
            current &&
            el.clientWidth &&
            el.dataset.center !== h.style
          ) {
            el.dataset.center = h.style;
            el.scrollLeft =
              current.offsetLeft - (el.clientWidth - current.clientWidth) / 2;
          }
        }}
      >
        {styles.map((style, i) => (
          <button
            type="button"
            key={style}
            aria-pressed={h.style === style}
            data-help="Appliquer cette coupe; la couleur, la ligne des cheveux et le placement restent inchangés."
            onClick={() => apply(style)}
          >
            <span aria-hidden><CutIcon index={i} /></span>
            {labels[style]}
          </button>
        ))}
      </div>
      <select
        aria-label="Hairstyle"
        data-help="Choisir la coupe à appliquer; ses réglages remplacent la coupe courante sans modifier la couleur ni le placement."
        value={h.style}
        onChange={(e) => apply(e.target.value)}
      >
        <option value="auto">Auto · {labels[fit.style] ?? fit.style}</option>
        {styles.map((s) => (
          <option key={s} value={s}>
            {labels[s]}
          </option>
        ))}
      </select>
      <div className="row3">
        <button
          data-help="Réinitialiser les paramètres de coupe à la coupe actuellement sélectionnée."
          onClick={() => apply(h.style)}
        >
          Reset cut
        </button>
        <button
          disabled={!undo}
          data-help="Annuler la dernière application de coupe."
          onClick={() => {
            if (undo) on(undo);
            setUndo(undefined);
          }}
        >
          Undo cut
        </button>
      </div>
      <p>Changing the cut keeps your color, hairline and placement.</p>
    </>
  );
}

function RenderControls({ h, on }: Pick<CutProps, "h" | "on">) {
  const [, refresh] = useState(0);
  const values = settingsG(h);
  function preview(key: string, value: string) {
    const url = new URL(location.href);
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
    history.replaceState(history.state, "", url);
    window.dispatchEvent(new Event("gnm-preview-f"));
    refresh((n) => n + 1);
  }
  const query = new URLSearchParams(location.search);
  const mode = hairMode(query, h);
  const blondHint =
    query.get("pigment") === "0" || query.get("phase") === "groups"
      ? "Blond pigment is off in this preview link."
      : h.root || h.tip
        ? "Set root and tip to Auto in Pigment & gloss to adjust blond warmth."
        : !supportsBlond(h)
          ? "Choose a blond shade under Hair color to adjust warmth."
          : "";
  return (
    <div className="hair-renderer">
      <label>
        Hair renderer
        <select
          aria-label="Hair renderer"
          data-help="Choisir le moteur qui génère les cheveux; le choix change le rendu utilisé par l’avatar."
          value={h.renderer ?? "classic"}
          onChange={(e) =>
            on({ renderer: e.target.value as Groom["renderer"] })
          }
        >
          <option value="classic">Classic · Default</option>
          <option value="studio">C · Studio</option>
          <option value="d">D · Detailed</option>
          <option value="e">E · GPU strands</option>
        </select>
      </label>
      <label>
        Live preview
        <select
          aria-label="Live hair preview"
          data-help="Changer temporairement le mode d’aperçu F ou G via le lien de la page, sans modifier les réglages enregistrés."
          value={mode === "f" || mode === "g" ? mode : ""}
          onChange={(e) => preview("hair", e.target.value)}
        >
          <option value="">Saved renderer</option>
          <option value="f">F · Reference</option>
          <option value="g">G · Locks</option>
        </select>
      </label>
      {mode === "f" && <ExperimentalHair />}
      {mode === "g" && (
        <details
          open
          data-help="Afficher ou masquer les réglages avancés des bouquets et fibres du mode G."
        >
          <summary data-help="Ouvrir les réglages avancés des bouquets et fibres du mode G.">
            G · Advanced locks
          </summary>
          <p>
            Save appearance to avatar stores these settings. Preview mode and
            palette are temporary.
          </p>
          <label>
            Palette
            <select
              aria-label="G palette"
              data-help="Choisir la palette blonde de l’aperçu G; elle règle la chaleur de la couleur quand le blond est disponible."
              disabled={!!blondHint}
              value={query.get("blond") ?? ""}
              onChange={(e) => preview("blond", e.target.value)}
            >
              <option value="">Automatic</option>
              <option value="art">Original color</option>
              <option value="beige">Beige</option>
              <option value="gold">Honey</option>
              <option value="copper">Strawberry</option>
            </select>
          </label>
          {blondHint ? (
            <p>{blondHint}</p>
          ) : query.get("blond") === "art" ? (
            <p>Choose a blond palette to adjust warmth.</p>
          ) : null}
          {/* Show warmth beside the palette without reordering saved locksG. */}
          {[9, 0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
            <Dial
              key={i}
              name={knobsG[i]}
              help={locksHelp[i]}
              unit={i === 8 ? "mm" : "%"}
              reset={settingsG({ ...h, locksG: undefined })[i]}
              disabled={
                (i === 9 && (!!blondHint || query.get("blond") === "art")) ||
                (i === 6 &&
                  (query.get("lite") === "1" || query.get("deep") === "0"))
              }
              min={i === 2 ? 1 : 0}
              max={maximaG[i]}
              step={i === 2 ? 0.1 : 1}
              value={values[i]}
              on={(n) =>
                on({ locksG: values.map((v, j) => (j === i ? n : v)) })
              }
            />
          ))}
          <label>
            Lightweight preview
            <input
              type="checkbox"
              data-help="Alléger l’aperçu G pour réduire le coût de rendu; ce réglage reste temporaire."
              checked={query.get("lite") === "1"}
              onChange={(e) => preview("lite", e.target.checked ? "1" : "")}
            />
          </label>
          <button
            type="button"
            data-help="Réinitialiser les réglages G pour revenir aux valeurs dérivées de la coupe."
            onClick={() => on({ locksG: undefined })}
          >
            Reset G
          </button>
        </details>
      )}
      {(h.renderer === "e" || mode === "e" || mode === "f" || mode === "g") && (
        <div>
          <Dial
            name="Strand count"
            help="Régler le nombre de mèches générées pour les rendus E, F ou G; la valeur est limitée à 30 000."
            unit=""
            max={maxStrands}
            value={h.strands ?? autoStrands}
            reset={() => on({ strands: undefined })}
            on={(strands) => on({ strands })}
          />
          <button
            aria-pressed={h.strands === undefined}
            data-help="Revenir au nombre automatique de mèches, jusqu’à 10 000."
            onClick={() => on({ strands: undefined })}
          >
            Auto · up to 10,000
          </button>
        </div>
      )}
      {(query.has("hair") || query.has("strands")) && (
        <p>
          This link overrides the preview. Open Studio without parameters to see
          the avatar settings above.
        </p>
      )}
    </div>
  );
}

const millimetres = new Set([
  "wave",
  "radius",
  "wavelength",
  "lift",
  "spread",
  "x",
  "y",
  "z",
]);
const percentages = new Set([
  "length",
  "front",
  "sides",
  "back",
  "crown",
  "layers",
  "volume",
  "topVolume",
  "sideVolume",
  "rearVolume",
  "density",
  "clump",
  "straight",
  "tips",
  "shrinkage",
  "crownTexture",
  "fringe",
  "grey",
  "opacity",
  "scale",
]);
export function HairStudio({
  h,
  on,
  photo,
  fit,
  id,
  view,
  children,
}: CutProps & {
  photo: string;
  id: string;
  view: View;
  children: React.ReactNode;
}) {
  const [fine, F] = useState(false),
    [saved, set] = useState(localStorage.getItem("saved-groom"));
  const family = h.style === "auto" ? fit.style : h.style;
  const defaults = { ...groom, ...cutPreset(h.style, fit.settings) };
  const base = textureBase(family),
    size = textureSize(h, family);
  const tied = ["bun", "pony", "tied"].includes(family);
  const loose =
    !tied &&
    !["buzz", "bald", "crop", "shortCurly", "shortWavy"].includes(family);
  function available(k: keyof Groom) {
    if (k === "layers" || k === "shrinkage") return loose;
    if (k === "back") return family !== "buzz" && family !== "bun";
    if (k === "spread") return loose || family === "pony" || family === "tied";
    if (k === "ear" || k === "sides" || k === "direction")
      return !tied && family !== "buzz";
    if (k === "lift" || k === "part") return family !== "buzz";
    return true;
  }
  return (
    <div className="identity">
      <details data-help="Afficher ou masquer les réglages de rendu et de fibres.">
        <summary data-help="Ouvrir ou fermer les réglages de rendu et de fibres.">
          Rendering & fibres
        </summary>
        <RenderControls h={h} on={on} />
      </details>
      <label>
        Fringe
        <select
          aria-label="Fringe"
          data-help="Choisir la forme de la frange; None la retire et les autres options appliquent une couverture et une direction prédéfinies."
          disabled={family === "bald" || family === "buzz"}
          value={
            !h.fringe
              ? "none"
              : h.fringeMode === "swept"
                ? h.fringeDirection > 0
                  ? "right"
                  : "left"
                : h.fringeMode || "curtain"
          }
          onChange={(e) => {
            const mode = e.target.value;
            const clear = { fringeTrim: [], fringeComb: [] };
            if (mode === "none") return on({ ...clear, fringe: 0 });
            if (mode === "full" || mode === "curtain")
              return on({
                ...clear,
                fringeMode: mode,
                fringe: 100,
                bangs: 108,
                fringeDirection: 0,
              });
            const side = mode === "left" ? -1 : 1;
            on({
              ...clear,
              fringeMode: "swept",
              fringe: 95,
              bangs: 108,
              fringeDirection: 50 * side,
              part: -55 * side,
            });
          }}
        >
          <option value="none">None</option>
          <option value="curtain">Curtain</option>
          <option value="full">Full bangs</option>
          <option value="left">Side sweep · left</option>
          <option value="right">Side sweep · right</option>
        </select>
      </label>
      {family !== "bald" && family !== "buzz" && (
        <FringeTools key={id} id={id} view={view} on={on} />
      )}
      {children}
      <label className="check">
        <input
          type="checkbox"
          data-help="Activer les pas de réglage fins de 0,1 pour les curseurs de coiffage."
          checked={fine}
          onChange={() => F(!fine)}
        /> Fine
        adjustment
      </label>
      {Object.entries(sections)
        .filter(
          ([group]) =>
            family !== "bald" &&
            !(group === "Wave & curl" && (tied || family === "buzz")) &&
            !(group === "Fringe tuning" && !h.fringe),
        )
        .map(([group, items]) => (
          <details
            key={group}
            data-help="Afficher ou masquer ce groupe de réglages de coiffage."
          >
            <summary data-help="Ouvrir ou fermer ce groupe de réglages de coiffage.">
              {group}
            </summary>
            <button
              type="button"
              className="group-reset"
              data-help="Réinitialiser les paramètres disponibles de ce groupe sans modifier les autres groupes."
              onClick={() =>
                on(
                  Object.fromEntries(
                    items
                      .filter(([k]) => available(k))
                      .map(([k]) => [k, defaults[k]]),
                  ),
                )
              }
            >
              Reset {group}
            </button>
            {group === "Length" && loose && (
              <p>
                Layering shortens the outer sections while keeping the longest
                ends.
              </p>
            )}
            {group === "Wave & curl" && (
              <>
                <select
                  value=""
                  aria-label="Curl preset"
                  data-help="Appliquer un préréglage de boucles qui règle ensemble l’ondulation, le rayon, la fréquence et le rétrécissement."
                  onChange={(e) => on(curlPreset(family, e.target.value))}
                >
                  <option value="" disabled>
                    Curl preset…
                  </option>
                  {curlNames.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
                {loose && (
                  <p>
                    Shrinkage draws the ends up as curls tighten. Set it to zero
                    to keep the full length.
                  </p>
                )}
              </>
            )}
            {group === "Pigment & gloss" &&
              (["root", "tip"] as const).map((k) => (
                <label className="check" key={k}>
                  {k}
                  <input
                    type="color"
                    data-help={
                      k === "root"
                        ? "Choisir la couleur des racines; une valeur vide suit la couleur principale."
                        : "Choisir la couleur des pointes; une valeur vide suit la couleur principale."
                    }
                    value={h[k] || h.color || photo}
                    onChange={(e) => on({ [k]: e.target.value })}
                  />
                  <button
                    data-help={`Revenir à la couleur automatique des ${k === "root" ? "racines" : "pointes"}.`}
                    onClick={() => on({ [k]: "" })}
                  >
                    Auto
                  </button>
                </label>
              ))}
            {items.map(([k, label, min, max]) => {
              if (!available(k)) return null;
              const reset = () => on({ [k]: defaults[k] });
              const offset = k === "wave" || k === "radius" ? base[k] : 0;
              const value =
                k === "wave" || k === "radius" ? size[k] : Number(h[k]);
              const unit = millimetres.has(k)
                ? " mm"
                : percentages.has(k)
                  ? "%"
                  : k === "frequency"
                    ? " / 21 cm"
                    : "";
              return (
                <Dial
                  key={k}
                  name={label}
                  unit={unit.trim()}
                  min={min}
                  max={max + offset}
                  step={fine ? 0.1 : 1}
                  value={value}
                  help={groomHelp[k] ?? "Ajuster ce paramètre de coiffage."}
                  reset={reset}
                  on={(n) => on({ [k]: Math.round((n - offset) * 10) / 10 })}
                />
              );
            })}
          </details>
        ))}
      <button
        data-help="Enregistrer cette apparence de coiffure sur cet appareil sans exporter les réglages de rendu."
        onClick={() => {
          // A reusable cut must not transfer this avatar's GPU settings.
          const s = JSON.stringify({
            ...h,
            renderer: undefined,
            strands: undefined,
          });
          localStorage.setItem("saved-groom", s);
          set(s);
        }}
      >
        Save look
      </button>{" "}
      <button
        disabled={!saved}
        data-help="Charger l’apparence de coiffure enregistrée sur cet appareil."
        onClick={() => saved && on({ ...groom, ...JSON.parse(saved) })}
      >
        Load look
      </button>
      <small>Local haircut only. To update Player, use Export → Save appearance to avatar.</small>
    </div>
  );
}
// Schematic previews, independent of portraits and saved looks.
function CutIcon({index:i}:{index:number}) {
  const end = [18,22,32,38,41,43,51,59,55,64,65,66,78,78,78,72,37,44][i];
  const curls = [5,11,14].includes(i), waves = [4,8,10,13].includes(i);
  return <svg viewBox="0 0 80 80" fill="#a77855">
    {i===16 && <circle cx="40" cy="11" r="11"/>}
    {i===15 && <ellipse cx="60" cy="47" rx="9" ry="28"/>}
    {i>1 && i<15 && <path d={`M20 32 Q40 -10 60 32 L66 ${end} H14 Z`}/>}
    <ellipse cx="40" cy="38" rx="19" ry="25" fill="#efc7a9"/>
    {i>0 && <path d={`M19 36 Q18 10 40 10 Q62 10 61 36 L${i===2?52:42} ${i===1?15:23} Q30 ${i===3?39:28} 19 36`}/>}
    {(curls||waves) && [18,62].map(x=><g key={x}>{Array.from({length:Math.floor((end-20)/6)},(_,j)=><circle key={j} cx={x+(j%2?2:-2)} cy={24+6*j} r={curls?7:5}/>)}</g>)}
    {i===17 && <circle cx="61" cy="43" r="7"/>}
  </svg>;
}
