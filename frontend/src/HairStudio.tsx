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
      <select
        aria-label="Hairstyle"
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
        <button onClick={() => apply(h.style)}>Reset cut</button>
        <button
          disabled={!undo}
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
        <details open>
          <summary>G · Advanced locks</summary>
          <p>
            Save appearance to avatar stores these settings. Preview mode and
            palette are temporary.
          </p>
          <label>
            Palette
            <select
              aria-label="G palette"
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
            <label key={knobsG[i]}>
              {knobsG[i]} · {values[i]}
              <input
                type="range"
                aria-label={knobsG[i]}
                disabled={
                  (i === 9 && (!!blondHint || query.get("blond") === "art")) ||
                  (i === 6 &&
                    (query.get("lite") === "1" || query.get("deep") === "0"))
                }
                min={i === 2 ? 1 : 0}
                max={maximaG[i]}
                step={i === 2 ? 0.1 : 1}
                value={values[i]}
                onChange={(e) =>
                  on({
                    locksG: values.map((v, j) =>
                      j === i ? Number(e.target.value) : v,
                    ),
                  })
                }
              />
            </label>
          ))}
          <label>
            Lightweight preview
            <input
              type="checkbox"
              checked={query.get("lite") === "1"}
              onChange={(e) => preview("lite", e.target.checked ? "1" : "")}
            />
          </label>
          <button type="button" onClick={() => on({ locksG: undefined })}>
            Reset G
          </button>
        </details>
      )}
      {(h.renderer === "e" || mode === "e" || mode === "f" || mode === "g") && (
        <div className="strand-budget">
          <span>Strands</span>
          <input
            type="number"
            inputMode="numeric"
            aria-label="Strands"
            min={0}
            max={maxStrands}
            placeholder="Auto"
            value={h.strands ?? ""}
            onChange={(e) => {
              const n = e.target.valueAsNumber;
              on({
                strands: Number.isNaN(n)
                  ? undefined
                  : Math.max(0, Math.min(maxStrands, Math.round(n))),
              });
            }}
          />
          <button
            aria-label="Auto strands"
            disabled={h.strands === undefined}
            onClick={() => on({ strands: undefined })}
          >
            Auto
          </button>
          <input
            type="range"
            aria-label="Strand count"
            aria-valuetext={
              h.strands === undefined ? "Auto" : String(h.strands)
            }
            min={0}
            max={maxStrands}
            value={h.strands ?? autoStrands}
            onChange={(e) => on({ strands: e.target.valueAsNumber })}
          />
          <p>Auto adjusts up to 10,000. Enter 0–30,000 for a fixed count.</p>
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
      <RenderControls h={h} on={on} />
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
        <input type="checkbox" checked={fine} onChange={() => F(!fine)} /> Fine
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
          <details key={group}>
            <summary>{group}</summary>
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
                    value={h[k] || h.color || photo}
                    onChange={(e) => on({ [k]: e.target.value })}
                  />
                  <button onClick={() => on({ [k]: "" })}>Auto</button>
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
              const display = `${Number(Number(value).toFixed(1))}${unit}`;
              return (
                <div key={k} className="slider">
                  <span>
                    {label}
                    <button aria-label={"Reset " + label} onClick={reset}>
                      {display} ↺
                    </button>
                  </span>
                  <input
                    type="range"
                    aria-label={label}
                    min={min}
                    max={max + offset}
                    value={value}
                    aria-valuetext={display}
                    step={fine ? 0.1 : 1}
                    onDoubleClick={reset}
                    onChange={(e) =>
                      on({
                        [k]: Math.round((+e.target.value - offset) * 10) / 10,
                      })
                    }
                  />
                </div>
              );
            })}
          </details>
        ))}
      <button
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
        onClick={() => saved && on({ ...groom, ...JSON.parse(saved) })}
      >
        Load look
      </button>
      <small>Local haircut only. To update Player, use Export → Save appearance to avatar.</small>
    </div>
  );
}