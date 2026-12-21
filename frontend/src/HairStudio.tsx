import { useState } from "react";
import { groom, type Groom } from "./hair";
const sections: Record<string, [keyof Groom, string, number, number][]> = {
  "Fringe tuning": [
    ["bangs", "Bangs length", 15, 155],
    ["fringe", "Bangs coverage", 0, 100],
    ["fringeDirection", "Fringe direction", -65, 65],
  ],
  Length: [
    ["length", "Overall length", 40, 145],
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
    ["wave", "Wave amplitude", -10, 22],
    ["wavelength", "Wavelength", 35, 190],
    ["radius", "Curl radius", -8, 16],
    ["frequency", "Curl frequency", 1, 9],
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
const curl: Record<string, number[]> = {
  Straight: [0, 0, 4],
  "Slight wave": [5, 0, 3],
  Wavy: [11, 0, 4],
  "Loose curls": [5, 8, 2],
  "Defined curls": [2, 10, 5],
  "Tight curls": [1, 6, 8],
};
export function HairStudio({
  h,
  on,
  photo,
  style,
}: {
  h: Groom;
  on: (cfg: Partial<Groom>) => void;
  photo: string;
  style: string;
}) {
  const [fine, F] = useState(false),
    [saved, set] = useState(localStorage.getItem("saved-groom"));
  const family = h.style === "auto" ? style : h.style;
  return (
    <div className="identity">
      <label>
        Fringe
        <select
          aria-label="Fringe"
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
            if (mode === "none") return on({ fringe: 0 });
            if (mode === "full" || mode === "curtain")
              return on({
                fringeMode: mode,
                fringe: 100,
                bangs: 108,
                fringeDirection: 0,
              });
            const side = mode === "left" ? -1 : 1;
            on({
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
      <label className="check">
        <input type="checkbox" checked={fine} onChange={() => F(!fine)} /> Fine
        adjustment
      </label>
      {Object.entries(sections).map(([group, items]) => (
        <details key={group}>
          <summary>{group}</summary>
          {group === "Wave & curl" && (
            <select
              value=""
              aria-label="Curl preset"
              onChange={(e) => {
                const [w, r, frequency] = curl[e.target.value];
                on({
                  wave:
                    w -
                    (family === "softBob" ? 6 : /wavy/i.test(family) ? 10 : 0),
                  radius: r - (family.endsWith("Curly") ? 8 : 0),
                  frequency,
                });
              }}
            >
              <option value="" disabled>
                Curl preset…
              </option>
              {Object.keys(curl).map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          )}
          {group === "Pigment & gloss" &&
            (["root", "tip"] as const).map((k) => (
              <label className="check" key={k}>
                {k}
                <input
                  type="color"
                  value={h[k] || h.color || photo}
                  onChange={(e) => on({ [k]: e.target.value })}
                />
                <button onClick={() => on({ [k]: "" })}>Auto</button>
              </label>
            ))}
          {items.map(([k, label, min, max]) => (
            <div key={k} className="slider">
              <span>
                {label}
                <button
                  aria-label={"Reset " + label}
                  onClick={() => on({ [k]: groom[k] })}
                >
                  {h[k]} ↺
                </button>
              </span>
              <input
                type="range"
                aria-label={label}
                min={min}
                max={max}
                value={h[k]}
                step={fine ? 0.1 : 1}
                onDoubleClick={() => on({ [k]: groom[k] })}
                onChange={(e) => on({ [k]: +e.target.value })}
              />
            </div>
          ))}
        </details>
      ))}
      <button
        onClick={() => {
          const s = JSON.stringify(h);
          localStorage.setItem("saved-groom", s);
          set(s);
        }}
      >
        Save look
      </button>{" "}
      <button
        disabled={!saved}
        onClick={() =>
          saved && on({ fringeMode: groom.fringeMode, ...JSON.parse(saved) })
        }
      >
        Load look
      </button>
    </div>
  );
}
