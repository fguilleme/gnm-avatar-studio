import { useEffect, useRef, useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { Scissors, Undo2, Redo2 } from "lucide-react";
import { Vector2 } from "three";
import { Stage, type View } from "./Stage";
import { initial } from "./motion";
import type { Groom } from "./hair";
import { fineRadius, pickSurface, type Hit } from "./pickSurface";
import { shortcut } from "./editing";
import { type FringeView, type Tool } from "./fringeTools";
import "./fringe.css";

function Tools({
  active,
  choose,
}: {
  active?: Tool;
  choose: (t: Tool) => void;
}) {
  return (
    <>
      <button
        aria-pressed={active && active === "Comb"}
        className={active === "Comb" ? "active" : ""}
        data-help="Sélectionner le peigne; faire glisser sur des mèches visibles pour les déplacer."
        onClick={() => choose("Comb")}
      >
        <svg
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth="1.7"
          fill="none"
          aria-hidden="true"
        >
          <path d="M2 18V7Q2 5 4 5H20Q22 5 22 7V18M2 9H22M6 9V18M10 9V18M14 9V18M18 9V18" />
        </svg>
        Comb
      </button>
      <button
        aria-pressed={active && active === "Scissors"}
        className={active === "Scissors" ? "active" : ""}
        data-help="Sélectionner les ciseaux; tracer une ligne à travers les mèches visibles pour les couper."
        onClick={() => choose("Scissors")}
      >
        <Scissors />
        Scissors
      </button>
      {new URLSearchParams(location.search).get("lift") === "1" && (
        <button
          aria-pressed={active === "Lift"}
          data-help="Sélectionner Lift; faire glisser vers le haut pour donner du volume et vers le bas pour aplatir."
          onClick={() => choose("Lift")}
        >
          Lift
        </button>
      )}
    </>
  );
}

type Props = { id: string; view: View; on: (patch: Partial<Groom>) => void };
export function FringeTools(props: Props) {
  const [tool, select] = useState<Tool>();
  return (
    <>
      <div
        className="fringe-buttons"
        data-help="Choisir l’outil de coiffage à utiliser sur les mèches visibles."
      >
        <Tools choose={select} />
      </div>
      {tool &&
        createPortal(
          <Editor {...props} first={tool} close={() => select(undefined)} />,
          document.body,
        )}
    </>
  );
}

function Editor({
  id,
  view,
  on,
  first,
  close,
}: Props & { first: Tool; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const stage = useRef<FringeView | null>(null);
  const [orbit, setOrbit] = useState(false),
    [before, setBefore] = useState(false);
  const [radius, setRadius] = useState(38),
    [angle, setAngle] = useState(0),
    [reset, setReset] = useState(view.reset);
  const [target, aim] = useState<{
    p: Vector2;
    dots: Hit[];
  }>();
  const cache = useRef<{
    key: string;
    surface: ReturnType<typeof pickSurface>;
  } | null>(null);
  const [tool, setTool] = useState(first);
  const [history, setHistory] = useState([view.hair]);
  const [index, setIndex] = useState(0);
  const draft = history[index];
  const [hint, setHint] = useState("");
  const [points, draw] = useState<Vector2[]>([]);
  const pointer = useRef<{
    id: number;
    edit: ReturnType<ReturnType<typeof pickSurface>["stroke"]>;
    path: Vector2[];
  } | null>(null);
  const [preview, show] = useState<Groom>();
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  function go(i: number) {
    aim(undefined);
    setBefore(false);
    setIndex(i);
    setHint("");
    pointer.current = null;
    show(undefined);
    draw([]);
  }
  function add(edit: Partial<Groom>) {
    const next = history.slice(0, index + 1).concat({ ...draft, ...edit });
    setHistory(next);
    go(next.length - 1);
  }
  function local(e: PointerEvent<SVGSVGElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    return new Vector2(e.clientX - box.left, e.clientY - box.top);
  }
  function inspect(e: PointerEvent<SVGSVGElement>) {
    const v = stage.current;
    if (!v || v.hair !== draft) return;
    if (v.mesh.geometry.userData.sculptPaused) {
      setHint("Layout changed. Reset or restore the original settings.");
      return;
    }
    const { width, height } = e.currentTarget.getBoundingClientRect();
    const key = [
      width,
      height,
      v.mesh.uuid,
      ...v.mesh.matrixWorld.elements,
      ...v.camera.matrixWorld.elements,
      ...v.camera.projectionMatrix.elements,
    ].join();
    if (cache.current?.key !== key)
      cache.current = { key, surface: pickSurface(v, width, height) };
    const surface = cache.current.surface,
      p = local(e);
    aim({
      p,
      dots: Array.from(
        surface
          .trace(
            [p],
            tool === "Scissors" ? "Comb" : tool,
            tool === "Scissors" ? 5 : radius,
          )
          .values(),
      ),
    });
    return surface;
  }
  function finish(e: PointerEvent<SVGSVGElement>) {
    const gesture = pointer.current;
    if (gesture?.id !== e.pointerId) return;
    const edit = gesture.edit([...gesture.path, local(e)]);
    go(index);
    if (edit) add(edit);
    else
      setHint(
        tool !== "Scissors"
          ? "No grip · drag at least 3 px over visible hair."
          : "No cut · cross visible hair above the minimum length.",
      );
  }
  const cut = tool === "Scissors";
  return (
    <dialog
      ref={dialog}
      className="fringe-editor"
      aria-label="Hair styling"
      data-help="Modifier les mèches de la frange avec le peigne, les ciseaux ou Lift."
      onKeyDown={(e) => {
        const action = shortcut(e.nativeEvent);
        if (action) {
          e.preventDefault();
          e.stopPropagation();
          go(
            Math.max(
              0,
              Math.min(
                history.length - 1,
                index + (action === "undo" ? -1 : 1),
              ),
            ),
          );
        }
      }}
      onCancel={close}
    >
      <div className="bar">
        <strong>Style</strong>
        <button
          className="history"
          aria-label="Undo"
          data-help="Annuler la dernière modification de coiffage."
          title={`Undo (${index})`}
          disabled={!index}
          onClick={() => go(index - 1)}
        >
          <Undo2 />
          {index || null}
        </button>
        <button
          className="history"
          aria-label="Redo"
          data-help="Rétablir la modification de coiffage annulée."
          title="Redo"
          disabled={index === history.length - 1}
          onClick={() => go(index + 1)}
        >
          <Redo2 />
        </button>
        <button
          className="history"
          data-help="Réinitialiser les coups de peigne, les coupes et les soulèvements de cet éditeur."
          disabled={
            !draft.sculpt?.length &&
            !draft.fringeTrim?.length &&
            !draft.fringeComb?.length
          }
          onClick={() => add({ sculpt: [], fringeTrim: [], fringeComb: [] })}
        >
          Reset
        </button>
      </div>
      <div className="bar">
        <Tools
          active={orbit ? undefined : tool}
          choose={(t) => {
            go(index);
            setOrbit(false);
            setTool(t);
          }}
        />
        <button
          aria-pressed={orbit}
          className={orbit ? "active" : ""}
          data-help="Activer ou désactiver la rotation de la vue; faire glisser dans la scène pour orbiter autour de la tête."
          onClick={() => {
            go(index);
            setOrbit(!orbit);
          }}
        >
          Orbit
        </button>
      </div>
      <div className="bar inspect">
        {["Front", "Side", "Back"].map((name, i) => (
          <button
            key={name}
            data-help={`Afficher la vue ${name === "Front" ? "de face" : name === "Side" ? "de côté" : "arrière"} de la chevelure avant de tracer une modification.`}
            onClick={() => {
              aim(undefined);
              setAngle(i * 90);
              setReset((n) => n + 1);
            }}
          >
            {name}
          </button>
        ))}
        <label>
          {cut ? "Comb radius" : "Radius"} {radius}
          <input
            disabled={cut}
            aria-label="Brush radius"
            data-help={
              cut
                ? "Le rayon de la brosse est désactivé avec les ciseaux."
                : "Régler le rayon de la brosse; un grand rayon agit sur davantage de mèches autour du point visé."
            }
            type="range"
            min={fineRadius}
            max={86}
            value={radius}
            onChange={(e) => {
              aim(undefined);
              setRadius(+e.target.value);
            }}
          />
        </label>
      </div>
      <div className="work">
        <Stage
          id={id}
          player={false}
          view={{
            ...view,
            hair: before ? view.hair : (preview ?? draft),
            angle,
            reset,
            wire: false,
            compare: false,
          }}
          pose={initial}
          capturePose={() => ({ breath: 0 })}
          onNames={() => {}}
          fringeView={stage}
        />
        <svg
          className="trace"
          aria-label="Draw on hair"
          data-help="Dessiner un geste sur les mèches visibles; le peigne les déplace, les ciseaux les coupent et Lift modifie leur volume."
          style={{ pointerEvents: orbit || before ? "none" : "auto" }}
          onPointerLeave={() => aim(undefined)}
          onPointerDown={(e) => {
            if (
              !e.isPrimary ||
              e.button !== 0 ||
              before ||
              pointer.current ||
              stage.current?.hair !== draft
            )
              return;
            const surface = inspect(e);
            if (!surface) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            const edit = surface.stroke(tool, radius);
            pointer.current = { id: e.pointerId, edit, path: [local(e)] };
            setHint("");
            draw([...pointer.current.path]);
          }}
          onPointerMove={(e) => {
            const gesture = pointer.current;
            if (!gesture) {
              inspect(e);
              return;
            }
            if (gesture?.id !== e.pointerId) return;
            const point = local(e);
            const box = e.currentTarget.getBoundingClientRect();
            for (const sample of [
              ...(e.nativeEvent.getCoalescedEvents?.() ?? []),
              e.nativeEvent,
            ]) {
              const next = new Vector2(
                sample.clientX - box.left,
                sample.clientY - box.top,
              );
              const a = gesture.path.at(-2),
                b = gesture.path.at(-1)!;
              if (b.equals(next)) continue;
              if (a) {
                const v = b.clone().sub(a),
                  u = next.clone().sub(b);
                if (v.dot(u) > 0 && Math.abs(v.cross(u)) < 0.001)
                  gesture.path.pop();
              }
              gesture.path.push(next);
            }
            const dots: Hit[] = [];
            const edit = gesture.edit(gesture.path, dots);
            aim({ p: dots[0]?.grip ?? point, dots });
            draw([...gesture.path]);
            if (!cut) show(edit ? { ...draft, ...edit } : undefined);
          }}
          onPointerUp={finish}
          onLostPointerCapture={(e) => {
            if (e.pointerId === pointer.current?.id) go(index);
          }}
          onPointerCancel={(e) => {
            if (e.pointerId === pointer.current?.id) go(index);
          }}
        >
          {target && (
            <g stroke={target.dots.length ? "#74ffcf" : "#fca779"}>
              <circle
                cx={target.p.x}
                cy={target.p.y}
                r={cut ? 5 : radius}
                fill="#8effd61a"
                strokeWidth={2}
              />
              {target.dots.map(({ id, x, y, dx, dy }) => (
                <g key={id} data-lock={id}>
                  <path
                    d={`M${x - dx} ${y - dy}L${x + dx} ${y + dy}`}
                    strokeWidth={1.5}
                    opacity={0.75}
                  />
                  <circle
                    cx={x}
                    cy={y}
                    r={tool === "Comb" && radius === fineRadius ? 2.5 : 1.4}
                    fill="#fff"
                  />
                </g>
              ))}
            </g>
          )}
          {points.length > 0 && (
            <g stroke="currentColor" strokeWidth="2.5" fill="none">
              <polyline
                strokeDasharray={cut ? "6 4" : undefined}
                points={points.map((p) => `${p.x},${p.y}`).join(" ")}
              />
            </g>
          )}
        </svg>
        <div className="tip" role="status">
          {before
            ? "Original"
            : orbit
              ? "Drag to orbit · pinch or scroll to zoom"
              : tool === "Lift"
                ? "Lift preview · drag up for volume, down to flatten"
                : hint ||
                  (cut
                    ? "Cut along the line · drag across visible locks"
                    : tool === "Comb" && radius === fineRadius
                      ? "Single lock · drag one visible lock"
                      : "Drag visible locks to comb")}
        </div>
      </div>
      <div className="bar">
        <button
          disabled={!index}
          aria-pressed={before}
          data-help="Afficher temporairement l’état original avant les modifications de coiffage."
          onClick={() => {
            aim(undefined);
            setBefore(!before);
          }}
        >
          {before ? "After" : "Before"}
        </button>
        <button data-help="Fermer l’éditeur sans appliquer les modifications." onClick={close}>
          Cancel
        </button>
        <button
          className="apply"
          disabled={!index}
          data-help="Appliquer toutes les modifications de coiffage et fermer l’éditeur."
          onClick={() => {
            for (const snapshot of history.slice(1, index + 1)) on(snapshot);
            close();
          }}
        >
          Apply
        </button>
      </div>
    </dialog>
  );
}