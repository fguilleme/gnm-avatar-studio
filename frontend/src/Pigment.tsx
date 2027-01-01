const palette: Record<string, string> = {
  Black: "#191719",
  "Dark brown": "#38231c",
  Brown: "#603d2b",
  "Light brown": "#966647",
  Chestnut: "#784032",
  Auburn: "#873a26",
  Copper: "#bd6031",
  "Dark blond": "#aa8253",
  Blond: "#dfb974",
  Platinum: "#f2dfbe",
  Grey: "#959493",
  White: "#efece5",
};
export function Pigment({
  value,
  photo,
  on,
}: {
  value: string;
  photo: string;
  on: (color: string) => void;
}) {
  const label = value
    ? Object.keys(palette).find((k) => palette[k] === value) || "Custom"
    : "Photo color";
  return (
    <div className="pigment">
      <span>
        Hair color <strong>{label}</strong>
      </span>
      <div
        role="group"
        aria-label="Hair colors"
        data-help="Choisir une couleur prédéfinie pour toute la chevelure."
      >
        {Object.entries(palette).map(([name, hex]) => (
          <button
            key={name}
            title={name}
            aria-label={name}
            data-help={`Choisir la nuance prédéfinie «${name}» pour la chevelure.`}
            aria-pressed={value === hex}
            style={{ background: hex }}
            onClick={() => on(hex)}
          />
        ))}
      </div>
      <span>
        <button
          data-help="Revenir à la couleur fournie par la photo de l’avatar."
          aria-pressed={!value}
          onClick={() => on("")}
        >
          Photo color
        </button>
        <label>
          Custom{" "}
          <input
            aria-label="Hair pigment"
            type="color"
            data-help="Choisir une couleur personnalisée pour la chevelure."
            value={value || photo}
            onChange={(e) => on(e.target.value)}
          />
        </label>
      </span>
    </div>
  );
}