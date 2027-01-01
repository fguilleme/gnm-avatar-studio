import { useEffect, useRef, useState } from "react";
import { ProcessingTimes } from "./ProcessingTimes";
import { createPortal } from "react-dom";
import type { Reactions } from "./reactions";

// A portal keeps the readout inside fullscreen but outside the collapsible
// settings / transformed demo panel. Never copy transcripts or PCM here.
export function ReactionDebug({
  rx,
  demo = false,
}: {
  rx: Reactions;
  demo?: boolean;
}) {
  const [host, mount] = useState<HTMLElement | null>(null);
  const title = useRef<HTMLElement>(null);
  const status = useRef<HTMLSpanElement>(null);
  const details = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!host) return;
    let next = 0;
    rx.debugFrame = (o) => {
      const now = performance.now();
      if (now < next || !title.current || !status.current) return;
      next = now + 100;
      const engine = !rx.enabled
        ? "Historical"
        : demo
          ? "simulation"
          : rx.engine || "Connecting";
      const active = rx.enabled && rx.strength > 0 && rx.phase !== "idle";
      const secondary = rx.nuance || rx.secondary;
      const face = active
        ? `${rx.attitude}${secondary ? " + " + secondary : ""} · ${Math.round(rx.strength * 100)}%`
        : rx.phase;
      const gesture =
        rx.gesture === "none" ? "" : rx.gesture.replaceAll("_", " ");
      const line = [active ? rx.phase : "", gesture || engine]
        .filter(Boolean)
        .join(" · ");
      const heading = face.replaceAll("_", " ");
      if (title.current.textContent !== heading)
        title.current.textContent = heading;
      if (status.current.textContent !== line)
        status.current.textContent = line;
      // Detailed numbers belong in Settings, not over the portrait.
      if (details.current?.closest("details[open]")) {
        const detail = [
          `${engine} · ${rx.active ? "voice" : "quiet"} · #${rx.turn}/${rx.revision}`,
          rx.decision,
          rx.labels,
          rx.revision > 0 && rx.phase !== "speaking"
            ? [`${Math.round(rx.latency)} ms`, rx.timing]
                .filter(Boolean)
                .join(" · ")
            : "",
          `Brow ${(o.brow_lowerer_l || 0).toFixed(2)} · Smile ${(o.lip_corner_puller_l || 0).toFixed(2)}`,
          rx.dropped
            ? `${rx.dropped} rejected · ${rx.reason || "earlier"}`
            : "",
        ]
          .filter(Boolean)
          .join("\n");
        if (details.current.textContent !== detail)
          details.current.textContent = detail;
      }
    };
    return () => {
      rx.debugFrame = undefined;
    };
  }, [host, rx, demo]);
  return (
    <>
      <label
        data-help="Affichez les diagnostics de réaction et les temps de traitement."
        style={
          demo
            ? {
                display: "flex",
                alignItems: "center",
                gap: 3,
                cursor: "pointer",
              }
            : undefined
        }
      >
        <input
          type="checkbox"
          aria-label="Diagnostics"
          data-help="Affichez ou masquez les diagnostics de réaction."
          checked={!!host}
          onChange={(e) =>
            mount(
              e.target.checked
                ? e.currentTarget.closest<HTMLElement>("main.player")
                : null,
            )
          }
        />{" "}
        {demo ? "Debug" : "Diagnostics"}
      </label>
      {host && !demo && (
        <>
          <ProcessingTimes log={rx.timingLog} />
          <div
            ref={details}
            className="reaction-details"
            aria-live="off"
            data-help="Consultez les détails chiffrés de la réaction active."
          />
        </>
      )}
      {host &&
        createPortal(
          <div
            data-reaction-debug=""
            aria-live="off"
            data-help="Suivez au-dessus du portrait l’état de la réaction."
          >
            <strong ref={title} />
            <span ref={status} />
          </div>,
          host,
        )}
    </>
  );
}