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
      <button type="button" aria-expanded={open} onClick={() => set(!open)}>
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
                min="0"
                max="100"
                value={Math.round(100 * v[k])}
                onChange={(e) => change({ [k]: Number(e.target.value) / 100 })}
              />
              {Math.round(100 * v[k])}
            </label>
          ))}
          <small>
            A: original · B: relief and ivory · C: all controls. Diagnostics are
            temporary.
          </small>
          <div>
            <button type="button" onClick={() => save()}>
              Save mouth locally
            </button>
            <button type="button" onClick={() => save(true)}>
              Reset mouth
            </button>
          </div>
          <small>{note}</small>
        </>
      )}
    </div>
  );
}
