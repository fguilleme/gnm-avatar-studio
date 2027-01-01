import { useState, useId, useRef } from "react";
import { ChevronLeft, ChevronRight, RotateCcw } from "lucide-react";
import { quantize } from "./dial";
import "./dial.css";
type Props = {
  help?: string;
  name: string;
  value: number;
  on: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  reset?: number | (() => void);
  disabled?: boolean;
};
export function Dial({
  name, help,
  value,
  on,
  min = 0,
  max = 100,
  step = 1,
  unit = "%",
  reset = 0,
  disabled = false,
}: Props) {
  const id = useId(),
    cancelled = useRef(false),
    [draft, set] = useState<string | null>(null);
  const pos = (x: number) =>
    100 * Math.min(1, Math.max(0, (x - min) / (max - min)));
  const neutral = min < 0 && max > 0,
    zero = neutral ? pos(0) : 0,
    fill = pos(value);
  const apply = (text: string) => {
    const n = quantize(text, min, max, step);
    if (n !== null && n !== value) on(n);
  };
  const text = String(Number(value.toFixed(4)));
  const move = (d: number) => apply(String(value + d * step));
  return (
    <div
      className="gnm-dial"
      data-help={help}
      data-param={name}
      role="group"
      aria-label={name}
      aria-disabled={disabled}
    >
      <label htmlFor={id}>{name}</label>
      <div className="dial-controls">
        <button
          type="button"
          aria-label={"Decrease " + name}
          disabled={disabled || value <= min}
          onClick={() => move(-1)}
        >
          <ChevronLeft />
        </button>
        <div className="dial-track">
          <div>
            <i
              style={{
                left: Math.min(fill, zero) + "%",
                width: Math.abs(fill - zero) + "%",
              }}
            />
            {neutral && <b style={{ left: zero + "%" }} />}
          </div>
          <input
            id={id}
            type="range"
            aria-label={name}
            min={min}
            max={max}
            step={step}
            disabled={disabled}
            value={value}
            aria-valuetext={text + unit}
            onChange={(e) => on(e.currentTarget.valueAsNumber)}
          />
        </div>
        <button
          type="button"
          aria-label={"Increase " + name}
          disabled={disabled || value >= max}
          onClick={() => move(1)}
        >
          <ChevronRight />
        </button>
        <div className="dial-readout">
          <input
            type="text"
            inputMode={min < 0 ? "text" : step < 1 ? "decimal" : "numeric"}
            enterKeyHint="done"
            autoComplete="off"
            role="spinbutton"
            aria-label={name + " value"}
            aria-valuemin={min}
            aria-valuemax={max}
            aria-valuenow={value}
            aria-valuetext={text + unit}
            title={`${min} … ${max} · ${step} ${unit}`}
            disabled={disabled}
            value={draft ?? text}
            onFocus={(e) => {
              cancelled.current = false;
              e.currentTarget.select();
            }}
            onChange={(e) => set(e.target.value)}
            onBlur={() => {
              if (!cancelled.current && draft !== null) apply(draft);
              set(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape" || e.key === "Enter") {
                e.preventDefault();
                cancelled.current = e.key === "Escape";
                e.currentTarget.blur();
              }
              if (["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) {
                e.preventDefault();
                set(null);
                apply(
                  String(
                    e.key === "Home"
                      ? min
                      : e.key === "End"
                        ? max
                        : (quantize(draft ?? text, min, max, step) ?? value) +
                          (e.key === "ArrowUp" ? step : -step),
                  ),
                );
              }
            }}
          />
          <span>{unit}</span>
        </div>
        <button
          type="button"
          aria-label={"Reset " + name}
          title={"Reset " + name}
          disabled={disabled}
          onClick={() => (typeof reset === "function" ? reset() : on(reset))}
        >
          <RotateCcw />
        </button>
      </div>
    </div>
  );
}