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
    <details open>
      <summary>F · Experimental preview</summary>
      <p>
        Link only. Natural blond targets light, warm colors without explicit
        gradients. F locks the strand count.
      </p>
      {switchesF.map((k) => (
        <label key={k}>
          {labels[k]}
          <input
            type="checkbox"
            checked={f[k]}
            onChange={(e) => update(k, e.target.checked ? "1" : "0")}
          />
        </label>
      ))}
      <label>
        Palette
        <select
          aria-label="Blond preset"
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
        <label key={k}>
          {labels[k]} · {f[k]}
          <input
            type="range"
            aria-label={labels[k]}
            min={rangesF[k][0]}
            max={rangesF[k][1]}
            value={f[k]}
            onChange={(e) => update(k, e.target.value)}
          />
        </label>
      ))}
      <label>
        Shadow map
        <select
          aria-label="Shadow map"
          value={f.size}
          onChange={(e) => update("map", e.target.value)}
        >
          <option value="256">Balanced · 256² × 4</option>
          <option value="512">Quality · 512² × 8</option>
        </select>
      </label>
      <button onClick={() => update()}>Reset F</button>{" "}
      <a href={location.href.replace(/([?&]hair=)f(?=&|$)/, "$1e")}>
        Return to E
      </a>
    </details>
  );
}
