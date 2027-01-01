import { Dial } from "./Dial";
import { useState } from "react";
import { optionsF, switchesF, rangesF } from "./hairDetail";
const labels = {
  pigment: "Natural pigment",
  roots: "Root shading",
  clumps: "Lock grouping",
  deep: "Internal shadows",
  scatter: "Multiple scattering",
  warmth: "Blond warmth",
  rootPower: "Root intensity",
  rootMM: "Root length (mm)",
  cohesion: "Cohesion",
  separation: "Tip separation",
  shadow: "Shadow strength",
  bounce: "Scatter strength",
};
const switchHelp: Record<(typeof switchesF)[number], string> = {
  pigment: "Activer la teinte naturelle appliquée aux fibres.",
  roots: "Activer l’ombrage progressif des racines.",
  clumps: "Activer le regroupement des mèches en bouquets.",
  deep: "Activer les ombres internes entre les mèches.",
  scatter: "Activer la diffusion multiple de la lumière dans les fibres.",
};
const rangeHelp: Record<keyof typeof rangesF, string> = {
  warmth: "Régler la chaleur du blond de froid à cuivré, de 0 à 100.",
  rootPower: "Renforcer ou réduire l’intensité de l’ombrage des racines, de 0 à 100.",
  rootMM: "Régler la longueur de l’ombrage des racines, de 0 à 60 mm.",
  cohesion: "Rapprocher ou relâcher les mèches d’un même bouquet.",
  separation: "Écarter ou rapprocher les pointes des mèches libres.",
  shadow: "Renforcer ou réduire la force des ombres internes.",
  bounce: "Régler la force de la lumière renvoyée entre les mèches.",
};
export function ExperimentalHair() {
  const [f, set] = useState(() =>
    optionsF(new URLSearchParams(location.search)),
  );
  function update(key?: string, value?: string) {
    const url = new URL(location.href),
      q = url.searchParams;
    if (!key) {
      for (const k of [
        ...switchesF,
        ...Object.keys(rangesF),
        "blond",
        "map",
        "layers",
      ])
        q.delete(k);
    } else if (key === "map") {
      q.set("layers", value === "512" ? "8" : "4");
      q.set(key, value!);
    } else {
      if (key === "warmth") q.delete("blond");
      q.set(key, value!);
    }
    history.replaceState(history.state, "", url);
    set(optionsF(q));
    window.dispatchEvent(new Event("gnm-preview-f"));
  }
  return (
    <details
      open
      data-help="Afficher ou masquer les réglages temporaires de l’aperçu expérimental F."
    >
      <summary data-help="Ouvrir les réglages temporaires de l’aperçu expérimental F.">
        F · Experimental preview
      </summary>
      <p>
        Link only. Natural blond targets light, warm colors without explicit
        gradients. F locks the strand count.
      </p>
      {switchesF.map((k) => (
        <label key={k}>
          {labels[k]}
          <input
            type="checkbox"
            data-help={switchHelp[k]}
            checked={f[k]}
            onChange={(e) => update(k, e.target.checked ? "1" : "0")}
          />
        </label>
      ))}
      <label>
        Palette
        <select
          aria-label="Blond preset"
          data-help="Choisir une palette blonde ou conserver la couleur originale; Custom garde les valeurs réglées manuellement."
          value={
            !f.natural
              ? "art"
              : f.warmth === 0
                ? "beige"
                : f.warmth === 50
                  ? "gold"
                  : f.warmth === 100
                    ? "copper"
                    : "custom"
          }
          onChange={(e) => update("blond", e.target.value)}
        >
          <option value="art">Original color</option>
          <option value="beige">Beige</option>
          <option value="gold">Golden</option>
          <option value="copper">Copper</option>
          <option value="custom">Custom</option>
        </select>
      </label>
      {(Object.keys(rangesF) as (keyof typeof rangesF)[]).map((k) => (
        <Dial
          key={k}
          name={labels[k]}
          help={rangeHelp[k]}
          min={rangesF[k][0]}
          max={rangesF[k][1]}
          unit={k === "rootMM" ? "mm" : "%"}
          value={f[k]}
          reset={rangesF[k][2]}
          on={(n) => update(k, String(n))}
        />
      ))}
      <label>
        Shadow map
        <select
          aria-label="Shadow map"
          data-help="Choisir la résolution de la carte d’ombres; 512² × 8 privilégie la qualité et 256² × 4 la légèreté."
          value={f.size}
          onChange={(e) => update("map", e.target.value)}
        >
          <option value="256">Balanced · 256² × 4</option>
          <option value="512">Quality · 512² × 8</option>
        </select>
      </label>
      <button
        data-help="Supprimer les paramètres temporaires du mode F et revenir à ses valeurs par défaut."
        onClick={() => update()}
      >
        Reset F
      </button>{" "}
      <a
        data-help="Quitter l’aperçu F et revenir au rendu E de la page."
        href={location.href.replace(/([?&]hair=)f(?=&|$)/, "$1e")}
      >
        Return to E
      </a>
    </details>
  );
}