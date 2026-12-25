// Numeric, bounded and scoped to one turn. No audio, prompts or event bodies.
type Row = { label: string; at: number; ms?: number };
export class TurnTiming {
  rows: Row[] = [];
  delay?: number;
  voiceDelay?: number;
  draft = "";
  engine = "";
  queue?: number;
  synthesis?: number;
  alignment?: number;
  private sent?: number;
  private quiet?: number;
  private active = false;
  private listeners = new Set<() => void>();
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  snapshot = () => this.rows;
  received(type: string, m: Record<string, unknown>, now = performance.now()) {
    // The server echoes microphone events. Keep the original local send time.
    if (typeof type === "string" && !type.startsWith("user."))
      this.event(type, m, now);
  }
  event(
    type: string,
    m: Record<string, unknown> = {},
    now = performance.now(),
  ) {
    const value = (key: string) => {
      const x = m[key];
      return typeof x === "number" && Number.isFinite(x) ? x : undefined;
    };
    const mark = (label: string, ms?: number, at = now) => {
      if (this.rows.some((r) => r.label === label)) return;
      this.rows = [...this.rows, { label, at, ms }].sort((a, b) => a.at - b.at);
    };
    const since = (label: string) => {
      const row = this.rows.find((r) => r.label === label);
      return row && now - row.at;
    };
    const before = this.rows;
    if (
      type === "user.message" ||
      type === "user.speech.started" ||
      type === "avatar.select"
    ) {
      this.rows = [];
      this.active = type !== "avatar.select";
      this.delay =
        this.voiceDelay =
        this.quiet =
        this.sent =
        this.queue =
        this.synthesis =
        this.alignment =
          undefined;
      this.engine = this.draft = "";
    }
    if (this.active)
      switch (type) {
        case "user.speech.started":
          mark("Listening");
          break;
        case "transcription.partial":
          mark("First preview", now - this.rows[0].at);
          break;
        case "voice.tail":
          this.quiet = value("quiet_ms");
          break;
        case "user.speech.ended":
        case "user.message":
          this.sent = now;
          this.quiet = value("quiet_ms") ?? this.quiet;
          if (this.quiet !== undefined)
            mark("Voice end ≈", undefined, now - this.quiet);
          mark("Sent", this.quiet);
          break;
        case "transcription.completed":
          this.engine =
            m.asr === "Large v3 · Vulkan"
              ? "Large v3 · Vulkan"
              : m.asr === "Vulkan"
                ? "Vulkan"
                : m.asr === "Bridge"
                  ? "Bridge"
                  : "Local";
          this.queue = value("queue_ms");
          mark("Whisper", value("elapsed_ms"));
          break;
        case "assistant.web.started":
          mark("Web search");
          break;
        case "assistant.web.sources":
          mark("Web sources", since("Web search"));
          break;
        case "assistant.web.unavailable": {
          const elapsed = since("Web search");
          mark(elapsed === undefined ? "Web not run" : "No sources", elapsed);
          break;
        }
        case "assistant.response.started": {
          this.draft =
            m.draft_status === "reused"
              ? "reused"
              : m.draft_status === "discarded"
                ? "discarded"
                : "";
          const offset = value("model_at_ms"),
            first = value("model_first_ms"),
            elapsed = value("elapsed_ms");
          if (
            offset !== undefined &&
            first !== undefined &&
            elapsed !== undefined
          ) {
            // Anchor server intervals to the received event, not to the server's wall clock.
            const call = now - elapsed + offset;
            mark("Model call", undefined, call);
            mark("First token", first, call + first);
          } else if (
            offset !== undefined &&
            first !== undefined &&
            this.sent !== undefined
          ) {
            mark("Model call", undefined, this.sent + offset);
            mark("First token", first, this.sent + offset + first);
          }
          mark("Reply released");
          break;
        }
        case "assistant.response.completed":
          mark("Reply complete", since("Model call"));
          break;
        case "assistant.audio.chunk":
          mark("First PCM", since("Reply released"));
          break;
        case "assistant.audio.ready":
          if (!this.rows.some((r) => r.label === "First audio")) {
            this.synthesis = value("tts_ms");
            this.alignment = value("align_ms");
            mark("First audio", since("Reply released"));
          }
          break;
        case "playing":
          if (this.sent === undefined || this.delay !== undefined) break;
          this.delay = now - this.sent;
          if (this.quiet !== undefined)
            this.voiceDelay = this.delay + this.quiet;
          mark("Playing", this.delay);
          break;
        case "conversation.error":
        case "interrupt":
        case "done":
          mark(
            type === "done"
              ? "Finished"
              : type === "interrupt"
                ? "Stopped"
                : "Error",
            type === "done" ? since("Playing") : undefined,
          );
          this.active = false;
          break;
      }
    if (before !== this.rows) this.listeners.forEach((fn) => fn());
  }
}
