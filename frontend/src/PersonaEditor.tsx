import { Maximize2 } from "lucide-react";
import { useRef, useState } from "react";

const minHeight = 82;
const maxHeight = 480;

export function PersonaEditor({
  value,
  disabled,
  onChange,
}: {
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const drag = useRef(0);
  const [height, setHeight] = useState(124);
  function resize(next: number) {
    setHeight(Math.round(Math.min(maxHeight, Math.max(minHeight, next))));
  }
  const field = {
    value,
    disabled,
    maxLength: 1600,
    placeholder: "Name, role, speaking style…",
    onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => onChange(e.target.value),
  };
  return (
    <div
      className="talk-model persona-editor"
      data-help="Définissez la personnalité et le style de parole de l’avatar."
    >
      <div className="persona-title">
        <label htmlFor="persona">Persona</label>
        <button
          type="button"
          aria-label="Expand persona"
          aria-haspopup="dialog"
          data-help="Ouvrez l’éditeur agrandi pour modifier la persona."
          disabled={disabled}
          onClick={() => {
            dialog.current?.showModal();
            dialog.current?.querySelector("textarea")?.focus();
          }}
        >
          <Maximize2 size={16} /> Expand
        </button>
      </div>
      <textarea
        id="persona"
        {...field}
        data-help="Écrivez le nom, le rôle et le style de parole de l’avatar."
        style={{ height }}
      />
      <div
        className="persona-grip"
        role="separator"
        tabIndex={0}
        aria-label="Resize persona"
        aria-controls="persona"
        aria-valuemin={minHeight}
        aria-valuemax={maxHeight}
        aria-valuenow={height}
        data-help="Agrandissez ou réduisez la zone de persona avec la souris ou les flèches."
        title="Drag or use ↑ / ↓ to resize"
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = height - e.clientY;
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId))
            resize(drag.current + e.clientY);
        }}
        onKeyDown={(e) => {
          if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
          e.preventDefault();
          resize(height + (e.key === "ArrowUp" ? -21 : 21));
        }}
      />
      <dialog
        ref={dialog}
        className="persona-dialog"
        aria-label="Persona editor"
        data-help="Modifiez la persona complète pour le prochain tour."
      >
        <div className="persona-title">
          <strong>Persona</strong>
          <button
            type="button"
            data-help="Fermez l’éditeur et gardez la persona modifiée."
            onClick={() => dialog.current?.close()}
          >
            Done
          </button>
        </div>
        <textarea
          id="persona-large"
          aria-label="Edit persona"
          {...field}
          data-help="Modifiez ici la persona complète de l’avatar."
        />
        <span>Applies next turn. Blank uses the default. · {value.length}/1600</span>
      </dialog>
    </div>
  );
}