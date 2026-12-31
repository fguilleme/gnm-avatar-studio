import { useEffect, useState } from "react";
import type { View } from "./Stage";
import { modes, optics, effects, type Options } from "./attention";
import "./eyePanel.css";
import { pigments, type Iris } from "./iris";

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
export function EyePanel({
  id,
  view,
  update,
}: {
  id: string;
  view: View;
  update: (v: View) => void;
}) {
  const [show, set] = useState(false),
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
      <button type="button" aria-expanded={show} onClick={() => set(!show)}>
        Eye contact
      </button>
      {show && (
        <>
          <output>{status}</output>
          <label>
            Gaze mode
            <select
              aria-label="Gaze mode"
              value={v.mode}
              onChange={(e) =>
                change({ mode: e.target.value as Options["mode"] })
              }
            >
              {modes.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </label>
          <label>
            Eye material
            <select
              aria-label="Eye material"
              value={v.material}
              onChange={(e) =>
                change({ material: e.target.value as Options["material"] })
              }
            >
              {optics.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </label>
          <label>
            Iris · Full or Lite
            <select aria-label="Iris" disabled={v.material === "legacy"} value={v.iris}
              onChange={(e) => change({ iris: e.target.value as Iris })}>
              {Object.keys(pigments).map((shade) => <option key={shade}>{shade}</option>)}
            </select>
          </label>
          <small>
            Virtual camera only · no webcam. Legacy uses manual eye channels.
          </small>
          <div>
            <button onClick={() => preview(0)}>Preview front</button>
            <button onClick={() => preview(32)}>Preview ¾</button>
          </div>
          {(v.mode === "auto" || v.mode === "target") && (
            <>
              <small>World target · metres</small>
              {["X", "Y", "Z"].map((a, i) => (
                <label key={a}>
                  {a} {v.point[i].toFixed(2)}
                  <input
                    type="range"
                    aria-label={"Target " + a}
                    min={-1}
                    max={1}
                    step={0.01}
                    value={v.point[i]}
                    onChange={(e) => {
                      const point = structuredClone(v.point);
                      point[i] = +e.target.value;
                      change({ point });
                    }}
                  />
                </label>
              ))}
              {v.mode === "auto" && (
                <div>
                  <button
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
          {[
            "Horizontal",
            "Vertical",
            "Left X",
            "Left Y",
            "Right X",
            "Right Y",
          ].map((a, i) => (
            <label key={a}>
              {a} {v.offset[i].toFixed(1)}°
              <input
                aria-label={a + " °"}
                type="range"
                min={-8}
                max={8}
                step={0.1}
                value={v.offset[i]}
                disabled={v.mode === "legacy"}
                onChange={(e) =>
                  change({
                    offset: v.offset.map((x, j) =>
                      j === i ? +e.target.value : x,
                    ),
                  })
                }
              />
            </label>
          ))}
          <button onClick={() => change({ offset: [0, 0, 0, 0, 0, 0] })}>
            Zero calibration
          </button>
          {v.material !== "legacy" && (
            <>
              <label>
                Pupil ×{v.pupil.toFixed(2)}
                <input
                  type="range"
                  aria-label="Pupil scale"
                  min={0.65}
                  max={1.35}
                  step={0.01}
                  value={v.pupil}
                  onChange={(e) => change({ pupil: +e.target.value })}
                />
              </label>
              <div>
                {effects.map((a, i) => (
                  <label key={a}>
                    <input
                      type="checkbox"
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
                checked={v[k]}
                onChange={() => change({ [k]: !v[k] })}
              />
              {a}
            </label>
          ))}
          <div>
            <button onClick={download}>Export gaze JSON</button>
            <button
              onClick={() =>
                change({
                  mode: "legacy",
                  material: "legacy",
                  iris: "original",
                  legacy: [0, 0, 0, 0],
                  debug: false,
                  trace: false,
                })
              }
            >
              Original eyes
            </button>
          </div>
          <button onClick={save}>Save eyes locally</button>
          <small>{note}</small>
        </>
      )}
    </div>
  );
}