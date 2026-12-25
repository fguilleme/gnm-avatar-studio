import { temperaments, type Temperament } from "./reactions";

export function TemperamentSelect({
  value,
  onChange,
  disabled,
}: {
  value: Temperament;
  onChange: (style: Temperament) => void;
  disabled?: boolean;
}) {
  return (
    <select
      aria-label="Temperament"
      disabled={disabled}
      value={value}
      onChange={(e) => onChange(e.target.value as Temperament)}
    >
      {Object.entries(temperaments).map(([key, label]) => (
        <option key={key} value={key}>
          {label}
        </option>
      ))}
    </select>
  );
}
