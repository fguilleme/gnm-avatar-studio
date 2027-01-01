import { Dial } from "./Dial";
import { useEffect, useState, useRef } from "react";
import { api, type Avatar } from "./main";
import { url, type View } from "./Stage";
type Settings = Record<string, number>;
type Props = {
  current: Avatar;
  settings: Settings;
  onChange: (value: Settings) => void;
  setView: React.Dispatch<React.SetStateAction<View>>;
  refresh: (id: string) => Promise<void>;
};
const presets: Record<string, Settings> = {
  "Narrow jaw": { "Jaw width": -36, "Lower face width": -16 },
  "Cheek contour": { "Cheekbone prominence": 27, "Sub-cheek hollowing": 18 },
  "Fuller cheeks": { "Cheek volume": 29, "Lower cheek fullness": 22 },
  "Longer chin": { "Chin height": 25, "Chin projection": 12 },
};
export default function Morphology({
  current,
  setView,
  refresh,
  settings,
  onChange,
}: Props) {
  const id = current.id,
    path = "avatars/" + id + "/",
    [schema, setSchema] = useState<Record<string, string>>({}),
    [open, setOpen] = useState(false),
    [before, B] = useState(false),
    [fine, F] = useState(false),
    [status, msg] = useState(""),
    [saving, saveBusy] = useState(false),
    [name, N] = useState(current.name + " · edit"),
    [show, compare] = useState(false);
  function change(next: Settings) {
    onChange(next);
    B(false);
  }
  useEffect(() => {
    if (open && !Object.keys(schema).length)
      api("morphology")
        .then(setSchema)
        .catch((e) => msg(String(e)));
  }, [open]);
  const [touched, touch] = useState(false);
  useEffect(() => {
    if (
      !touched &&
      !before &&
      JSON.stringify(settings) === JSON.stringify(current.morphology ?? {})
    )
      return;
    touch(true);
    let live = true;
    msg("Evaluating GNM…");
    const t = setTimeout(
      () =>
        api(path + "preview", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ settings: before ? {} : settings }),
        })
          .then((data) => {
            if (live) {
              setView((v) => ({ ...v, preview: { ...data, id } }));
              msg(
                before
                  ? "Original identity"
                  : "Preview · save a copy to export",
              );
            }
          })
          .catch((e) => {
            if (live) msg(String(e));
          }),
      180,
    );
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [settings, before]);
  async function save(duplicate: boolean) {
    saveBusy(true);
    try {
      const result = await api(path + "save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          settings: duplicate ? current.morphology || {} : settings,
          name: name.trim() || "Edited",
        }),
      });
      for (const field of ["groom:", "makeup:", "lighting:"]) {
        const value = localStorage.getItem(field + id);
        if (value) localStorage.setItem(field + result.id, value);
      }
      await refresh(result.id);
    } catch (e) {
      msg(String(e));
    } finally {
      saveBusy(false);
    }
  }
  return (
    <section className="identity">
      <button
        className="wide"
        data-help="Ouvrir une comparaison entre la photo source et la morphologie rendue."
        onClick={() => compare(true)}
      >
        Identity comparison
      </button>
      {show && (
        <Compare
          id={id}
          close={() => compare(false)}
          settings={before ? {} : settings}
        />
      )}
      <details
        data-help="Afficher ou masquer les réglages de morphologie du visage."
        onToggle={(e) => setOpen(e.currentTarget.open)}
      >
        <summary data-help="Ouvrir ou fermer les réglages de morphologie du visage.">
          Morphology
        </summary>
        <p>
          GNM V4 ·{" "}
          {current.fit_metrics
            ? current.fit_metrics.mode +
              " · " +
              current.fit_metrics.views +
              " view(s)"
            : "Original fit"}
        </p>
        <div className="row3">
          <button
            data-help="Réinitialiser tous les paramètres de morphologie à l’identité courante."
            onClick={() => change({})}
          >
            Reset all
          </button>
        </div>
        <button
          className="wide"
          aria-pressed={before}
          data-help="Afficher l’identité originale ou revenir à l’aperçu avec les modifications actuelles."
          onClick={() => B(!before)}
        >
          {before ? "Show edits" : "Show original"}
        </button>
        <p role="status">{status}</p>
        <select
          aria-label="Morphology presets"
          data-help="Ajouter un préréglage qui modifie plusieurs paramètres de morphologie à la fois."
          value=""
          onChange={(e) => change({ ...settings, ...presets[e.target.value] })}
        >
          <option disabled value="">
            Add preset…
          </option>
          {Object.keys(presets).map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <label className="check">
          <input
            type="checkbox"
            data-help="Activer les pas de réglage fins de 0,1 pour les paramètres de morphologie."
            checked={fine}
            onChange={() => F(!fine)}
          />{" "}
          Fine adjustment
        </label>
        {[...new Set(Object.values(schema))].map((group) => (
          <details
            key={group}
            data-help="Afficher ou masquer ce groupe de paramètres du visage."
          >
            <summary data-help="Ouvrir ou fermer ce groupe de paramètres du visage.">
              {group}
            </summary>
            {Object.keys(schema)
              .filter((k) => schema[k] === group)
              .map((k) => (
                <Dial
                  key={k}
                  name={k}
                  help={`Réduire ou accentuer la caractéristique «${k}»; la plage va de -100 à +100 et le pas dépend du réglage fin.`}
                  min={-100}
                  step={fine ? 0.1 : 1}
                  value={settings[k] || 0}
                  on={(n) => change({ ...settings, [k]: n })}
                />
              ))}
          </details>
        ))}
        <input
          aria-label="Copy name"
          data-help="Saisir le nom de la copie qui sera enregistrée comme nouvel avatar."
          value={name}
          maxLength={80}
          onChange={(e) => N(e.target.value)}
        />
        <button
          className="wide"
          disabled={saving || before}
          data-help="Enregistrer les modifications dans une nouvelle copie d’avatar."
          onClick={() => save(false)}
        >
          Save edited copy
        </button>
        <button
          disabled={saving}
          data-help="Dupliquer l’avatar enregistré sans appliquer les modifications en cours."
          onClick={() => save(true)}
        >
          Duplicate saved avatar
        </button>
      </details>
    </section>
  );
}

type Match = {
  render: string;
  sil: string;
  marks: string;
  median: number;
  contour: number | null;
  samples: number;
  photo: number[];
  fit: number[];
};
function Compare({
  id,
  settings,
  close,
}: {
  id: string;
  settings: Settings;
  close: () => void;
}) {
  const [data, set] = useState<Match>(),
    [opacity, O] = useState(65),
    [marks, M] = useState(false),
    [sil, S] = useState(true),
    [error, E] = useState("");
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
    api("avatars/" + id + "/compare", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ settings }),
    })
      .then(set)
      .catch((e) => E(String(e)));
  }, []);
  return (
    <dialog
      className="match"
      ref={ref}
      data-help="Comparer la photo source avec le rendu de la morphologie."
      onCancel={close}
    >
      <div>
        <div style={{ position: "relative" }}>
          <img src={url(id) + "portrait.png"} />
          {data && (
            <>
              <img style={{ opacity: opacity / 100 }} src={data.render} />
              {marks && <img src={data.marks} />}
              {sil && <img src={data.sil} />}
            </>
          )}
        </div>
      </div>
      <article>
        <button
          data-help="Fermer la comparaison et revenir aux réglages de morphologie."
          onClick={close}
        >
          Close ×
        </button>
        <h3>Identity comparison</h3>
        <p>Source camera · photographed expression</p>
        <button
          data-help="Basculer entre la photo source seule et la superposition du rendu ajusté."
          onClick={() => O(opacity ? 0 : 100)}
        >
          Photo / fit
        </button>
        <input
          type="range"
          value={opacity}
          aria-label="Overlay opacity"
          data-help="Régler l’opacité de la superposition du rendu, de 0 à 100 %."
          onChange={(e) => O(+e.target.value)}
        />
        <label>
          <input
            type="checkbox"
            data-help="Afficher ou masquer les repères de points détectés et ajustés."
            checked={marks}
            onChange={() => M(!marks)}
          />{" "}
          Landmarks
        </label>
        <label>
          <input
            type="checkbox"
            data-help="Afficher ou masquer les contours de la photo et du maillage ajusté."
            checked={sil}
            onChange={() => S(!sil)}
          />{" "}
          Outlines
        </label>
        <p>Orange: detected · mint: mesh · violet: visible hair</p>
        {data ? (
          <>
            <p>
              Median {data.median.toFixed(2)} px · contour{" "}
              {data.contour?.toFixed(2) ?? "—"} px ({data.samples} matches)
            </p>
            <table>
              <thead>
                <tr>
                  <th>Projected px</th>
                  <th>Photo</th>
                  <th>Fit</th>
                </tr>
              </thead>
              <tbody>
                {[
                  "W/H ratio",
                  "Jaw",
                  "Cheeks",
                  "Chin W",
                  "Chin H",
                  "Eye spacing",
                  "Nose W",
                  "Nose H",
                  "Mouth",
                ].map((k, i) => (
                  <tr key={k}>
                    <td>{k}</td>
                    <td>{data.photo[i]}</td>
                    <td>{data.fit[i]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p>
              Landmark spans, not physical measurements. Skin and eyes only; no
              hair mesh in this pass.
            </p>
            <div className="row3">
              {["coverage", "segmentation", "hair"].map((k) => (
                <img title={k} key={k} src={url(id) + k + ".png"} />
              ))}
            </div>
          </>
        ) : (
          error || "Rendering…"
        )}
      </article>
    </dialog>
  );
}