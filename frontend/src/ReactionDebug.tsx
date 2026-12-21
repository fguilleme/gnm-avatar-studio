import { useEffect, useRef, useState } from "react";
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
  const text = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!host) return;
    let next = 0;
    rx.debugFrame = (o) => {
      const now = performance.now();
      if (now < next || !text.current) return;
      next = now + 100;
      const engine = !rx.enabled
        ? "Historical"
        : rx.engine === "rules"
          ? "Local rules · fallback"
          : rx.engine || "Connecting";
      const decision =
        rx.enabled && rx.strength
          ? `${rx.attitude} ${rx.strength.toFixed(2)}${rx.nuance ? " & " + rx.nuance : ""}${rx.secondary ? " + " + rx.secondary : ""}`
          : "—";
      const latency =
        !demo && rx.phase !== "speaking" && rx.revision > 0
          ? ` · ${Math.round(rx.latency)} ms`
          : "";
      const value = `${engine} · ${rx.phase} #${rx.turn}/${rx.revision}${latency}\n${decision} · ${rx.gesture} · ${rx.active ? "voice" : "quiet"}\nBrow ${(o.brow_lowerer_l || 0).toFixed(2)} · Smile ${(o.lip_corner_puller_l || 0).toFixed(2)}${rx.dropped ? `\n${rx.dropped} rejected · ${rx.reason || "earlier"}` : ""}`;
      const detail =
        rx.enabled && !demo && rx.phase !== "speaking"
          ? [rx.decision, rx.labels, rx.timing].filter(Boolean).join("\n")
          : "";
      const output = detail ? value + "\n" + detail : value;
      if (text.current.textContent !== output)
        text.current.textContent = output;
    };
    return () => {
      rx.debugFrame = undefined;
    };
  }, [host, rx, demo]);
  return (
    <label
      style={
        demo
          ? { display: "flex", alignItems: "center", gap: 3, cursor: "pointer" }
          : undefined
      }
    >
      <input
        type="checkbox"
        aria-label="Diagnostics"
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
      {host &&
        createPortal(
          <div
            data-reaction-debug=""
            ref={text}
            aria-live="off"
            style={{
              position: "absolute",
              pointerEvents: "none",
              userSelect: "none",
              left: "max(10px, env(safe-area-inset-left))",
              top: demo
                ? "max(62px, calc(env(safe-area-inset-top) + 52px))"
                : "max(124px, calc(env(safe-area-inset-top) + 100px))",
              zIndex: 3,
              padding: "7px 10px",
              maxWidth: "calc(100% - 24px)",
              borderRadius: 10,
              color: "#baf6d6",
              background: "#0c151cda",
              whiteSpace: "pre-wrap",
              font: "11px/1.45 ui-monospace, monospace",
            }}
          />,
          host,
        )}
    </label>
  );
}
