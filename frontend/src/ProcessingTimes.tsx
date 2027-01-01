import { useSyncExternalStore } from "react";
import type { TurnTiming } from "./turnTiming";

function clock(ms: number) {
  const t = new Date(performance.timeOrigin + ms);
  return (
    t.toTimeString().slice(0, 8) +
    "." +
    String(t.getMilliseconds()).padStart(3, "0")
  );
}
function duration(ms: number) {
  return `${Math.round(ms)} ms`;
}
export function ProcessingTimes({ log }: { log: TurnTiming }) {
  const rows = useSyncExternalStore(log.subscribe, log.snapshot);
  const summary = [log.engine, log.draft && `Draft ${log.draft}`]
    .filter(Boolean)
    .join(" · ");
  return (
    <section
      aria-label="Processing times"
      data-help="Consultez ici les temps locaux de la première réponse audio."
      className="turn-times"
      aria-live="off"
    >
      <strong>Processing times</strong>
      {rows.length === 0 ? (
        <div>Waiting for a turn…</div>
      ) : (
        <>
          {log.voiceDelay !== undefined && (
            <div>
              Voice end → playback ≈ <b>{duration(log.voiceDelay)}</b>
            </div>
          )}
          {log.delay !== undefined && (
            <div>
              Sent → playback <b>{duration(log.delay)}</b>
            </div>
          )}
          {summary && <div>{summary}</div>}
          <table>
            <thead>
              <tr>
                <th>Stage</th>
                <th>Time</th>
                <th>Elapsed</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ label, ms, at }) => (
                <tr key={label}>
                  <td>{label}</td>
                  <td>{clock(at)}</td>
                  <td>{ms === undefined ? "—" : duration(ms)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div>
            {[
              ["Queue", log.queue],
              ["TTS", log.synthesis],
              ["Sync", log.alignment],
            ]
              .map(([key, v]) =>
                typeof v === "number" ? `${key} ${duration(v)}` : null,
              )
              .filter(Boolean)
              .join(" · ")}
          </div>
          <div className="time-note">
            Local events · model times estimated. Stages overlap. Audio timings
            refer to the first clip.
          </div>
        </>
      )}
    </section>
  );
}