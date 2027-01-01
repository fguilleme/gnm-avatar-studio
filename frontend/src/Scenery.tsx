import { useEffect, useRef, useState } from "react";
import { Check, X, ImagePlus } from "lucide-react";
import lounge from "./scenes/lounge.webp";
import forest from "./scenes/forest.webp";
import city from "./scenes/city.webp";
import sea from "./scenes/sea.webp";
import "./scenery.css";

const plates = {
  Couleur: "",
  Salon: lounge,
  Forêt: forest,
  Ville: city,
  Mer: sea,
  Photo: "",
};
type Choice = keyof typeof plates;
// Keep the stored keys stable for existing and offline Players.
const labels: Record<Choice, string> = {
  Couleur: "Color",
  Salon: "Lounge",
  Forêt: "Forest",
  Ville: "City",
  Mer: "Sea",
  Photo: "Photo",
};
type Decor = { name: Choice; color: string; blur: number; photo?: string };
const initial: Decor = { name: "Couleur", color: "#343843", blur: 3 };
function read(key: string): Decor {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "null");
    if (
      (value?.photo === undefined ||
        (typeof value.photo === "string" &&
          /^data:image\/jpeg;base64,[a-zA-Z0-9+/=]+$/.test(value.photo))) &&
      (value?.name !== "Photo" || value.photo) &&
      typeof value?.name === "string" &&
      Object.hasOwn(plates, value.name) &&
      /^#[a-f0-9]{6}$/i.test(value.color) &&
      Number.isInteger(value.blur) &&
      value.blur >= 0 &&
      value.blur <= 12
    )
      return value;
  } catch {}
  return initial;
}

// Only decode local raster files. Re-encode without EXIF and cap the
// stored copy so one camera photo cannot fill the whole origin's quota.
async function compress(file: File) {
  if (file.size > 20 * 1024 * 1024) throw Error();
  const prefix = Array.from(
    new Uint8Array(await file.slice(0, 12).arrayBuffer()),
    (n) => n.toString(16).padStart(2, "0"),
  ).join("");
  const type = prefix.startsWith("ffd8ff")
    ? "image/jpeg"
    : prefix.startsWith("89504e470d0a1a0a")
      ? "image/png"
      : /^52494646.{8}57454250/.test(prefix)
        ? "image/webp"
        : "";
  if (!type) throw Error();
  const src = URL.createObjectURL(file.slice(0, file.size, type));
  try {
    const img = new Image();
    img.src = src;
    await img.decode();
    const w = img.naturalWidth,
      h = img.naturalHeight;
    if (!w || !h || w * h > 52000000) throw Error();
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw Error();
    for (const limit of [1440, 1024, 720]) {
      const scale = Math.min(1, limit / Math.max(w, h));
      canvas.width = Math.max(1, Math.round(w * scale));
      canvas.height = Math.max(1, Math.round(h * scale));
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const photo = canvas.toDataURL("image/jpeg", 0.8);
      if (photo.startsWith("data:image/jpeg;") && photo.length < 400000)
        return photo;
    }
    throw Error();
  } finally {
    URL.revokeObjectURL(src);
  }
}

// A sibling behind the transparent WebGL canvas. Never change the rig,
// the portrait lights or the camera when only the scenery changes.
export function Scenery({ id }: { id: string }) {
  const key = "decor:" + id;
  const [decor, set] = useState(() => read(key));
  const picker = useRef<HTMLInputElement>(null);
  const pending = useRef(0);
  const [error, fail] = useState("");
  useEffect(() => {
    const sync = (e: StorageEvent) => {
      if (e.storageArea === localStorage && (e.key === key || e.key === null)) {
        pending.current++;
        set(read(key));
      }
    };
    window.addEventListener("storage", sync);
    return () => {
      pending.current++;
      window.removeEventListener("storage", sync);
    };
  }, [key]);
  const { name, color, blur } = decor;
  const choices = { ...plates, Photo: decor.photo || "" };
  const image = choices[name];
  async function load(file: File) {
    const task = ++pending.current;
    try {
      const photo = await compress(file);
      if (pending.current === task) update({ name: "Photo", photo });
    } catch {
      if (pending.current === task)
        fail(
          "Could not read the photo. Choose a JPEG, PNG or WebP image up to 20 MB.",
        );
    }
  }
  function update(change: Partial<Decor>) {
    pending.current++;
    const value = { ...decor, ...change };
    try {
      localStorage.setItem(key, JSON.stringify(value));
      set(value);
      fail("");
    } catch {
      fail("Browser storage is full or unavailable.");
    }
  }
  return (
    <>
      <div
        className="scene"
        aria-hidden="true"
        style={{
          background: `radial-gradient(ellipse at 48% 42%,${color},#111318 97%)`,
        }}
      >
        {image && (
          <img
            alt=""
            src={image}
            data-scene={name}
            style={{
              filter: `blur(${blur}px)`,
              transform: `scale(${1 + blur * 0.017})`,
            }}
          />
        )}
      </div>
      <div
        id="decors"
        popover="auto"
        role="group"
        aria-label="Player backgrounds"
        data-help="Choisissez l’arrière-plan de cet avatar dans ce navigateur."
      >
        <div className="scene-head">
          <strong>Background</strong>
          <span>Per avatar · this browser</span>
          <button
            popoverTarget="decors"
            popoverTargetAction="hide"
            aria-label="Close backgrounds"
            data-help="Fermez le choix des arrière-plans."
          >
            <X size={18} />
          </button>
        </div>
        <div
          className="scene-grid"
          data-help="Sélectionnez une couleur, un décor ou votre photo locale."
        >
          {(Object.keys(choices) as Choice[]).map((n) =>
            n === "Photo" && !decor.photo ? (
              <button
                type="button"
                className="add-photo"
                key={n}
                data-help="Ajoutez une photo locale comme arrière-plan de l’avatar."
                onClick={() => picker.current?.click()}
              >
                <ImagePlus size={19} />
                My photo
              </button>
            ) : (
              <button
                type="button"
                key={n}
                aria-pressed={name === n}
                data-help={
                  name === n
                    ? `Le fond ${n} est actif pour cet avatar.`
                    : `Appliquez le fond ${n} à cet avatar.`
                }
                onClick={() => update({ name: n })}
                style={{
                  backgroundColor: color,
                  backgroundImage: choices[n]
                    ? `url(${choices[n]})`
                    : undefined,
                }}
              >
                {name === n && <Check size={17} aria-hidden="true" />}
                <span>{labels[n]}</span>
              </button>
            ),
          )}
        </div>
        <input
          hidden
          ref={picker}
          type="file"
          aria-label="Upload a background"
          data-help="Choisissez une image JPEG, PNG ou WebP pour l’arrière-plan."
          accept="image/jpeg,image/png,image/webp"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void load(file);
          }}
        />
        {image ? (
          <label>
            Background blur
            <input
              type="range"
              data-help="Réglez le flou appliqué à l’image d’arrière-plan."
              min={0}
              max={12}
              value={blur}
              onChange={(e) => update({ blur: e.target.valueAsNumber })}
            />
          </label>
        ) : (
          <label>
            Background color
            <input
              type="color"
              data-help="Choisissez la couleur de fond derrière l’avatar."
              value={color}
              onChange={(e) => update({ color: e.target.value })}
            />
          </label>
        )}
        {decor.photo && (
          <div className="photo-tools">
            <button
              type="button"
              data-help="Remplacez la photo locale utilisée comme arrière-plan."
              onClick={() => picker.current?.click()}
            >
              Replace
            </button>
            <button
              type="button"
              data-help="Supprimez la photo locale et revenez au fond précédent."
              onClick={() =>
                update({
                  name: name === "Photo" ? "Couleur" : name,
                  photo: undefined,
                })
              }
            >
              Remove photo
            </button>
          </div>
        )}
        {error && <div role="status">{error}</div>}
      </div>
    </>
  );
}