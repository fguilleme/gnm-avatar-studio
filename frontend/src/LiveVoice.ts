import type { Sheet } from "./speech";
import type { Plan } from "./reactions";

type Span = { at: number; until: number; base: number };
type Segment = { spans: Span[]; sheet: Sheet; plan?: Plan; final: boolean };
type Clock = Pick<HTMLMediaElement, "currentTime" | "ended">;

// PCM playback never waits for a complete WAV. Every preview and final sheet
// uses the source clock, not elapsed wall time (which includes network stalls).
export class LiveVoice {
  private context: AudioContext;
  private start: (id: string) => void;
  private finish: () => void;
  private animate: (sheet: Sheet, clock: Clock, plan?: Plan) => void;
  private segments = new Map<string, Segment>();
  private sources = new Set<AudioBufferSourceNode>();
  private timers = new Set<ReturnType<typeof setTimeout>>();
  reference?: AudioNode;
  readonly progressive: boolean;
  private next = 0;
  private active = "";
  private completed = false;
  constructor(
    context: AudioContext,
    start: (id: string) => void,
    finish: () => void,
    animate: (sheet: Sheet, clock: Clock, plan?: Plan) => void,
    progressive = true,
  ) {
    this.progressive = progressive;
    this.context = context;
    this.start = start;
    this.finish = finish;
    this.animate = animate;
  }
  position(id: string) {
    const spans = this.segments.get(id)?.spans || [],
      now = this.context.currentTime;
    for (let i = spans.length - 1; i >= 0; i--) {
      const s = spans[i];
      if (now >= s.at) return s.base + Math.min(s.until, now) - s.at;
    }
    return 0;
  }
  push(id: string, bytes: Uint8Array, plan?: Plan) {
    const ctx = this.context;
    if (ctx.state !== "running" || !bytes.length || bytes.length % 2)
      throw Error("Invalid live PCM");
    const audio = ctx.createBuffer(1, bytes.length / 2, 24000),
      data = audio.getChannelData(0),
      view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let i = 0; i < data.length; i++)
      data[i] = view.getInt16(i * 2, true) / 32768;
    let clip = this.segments.get(id);
    if (!clip) {
      clip = {
        spans: [],
        sheet: { version: 1, utterance_id: id, visemes: [] },
        final: false,
        plan,
      };
      this.segments.set(id, clip);
    }
    const src = ctx.createBufferSource();
    src.buffer = audio;
    src.connect(ctx.destination);
    if (this.reference) src.connect(this.reference, 0, 1);
    const at =
      this.next >= ctx.currentTime && this.next
        ? this.next
        : ctx.currentTime + 0.085;
    const prior = clip.spans.at(-1);
    this.next = at + audio.duration;
    clip.spans.push({
      at,
      until: this.next,
      base: prior ? prior.base + prior.until - prior.at : 0,
    });
    this.sources.add(src);
    src.onended = () => {
      src.disconnect();
      this.sources.delete(src);
      this.drain();
    };
    src.start(at);
    if (!prior) {
      const timer = setTimeout(
        () => {
          this.timers.delete(timer);
          this.active = id;
          this.start(id);
          this.sync(id);
        },
        Math.max(0, 1000 * (at - ctx.currentTime)),
      );
      this.timers.add(timer);
    }
  }
  preview(id: string, frames: Sheet["visemes"]) {
    const clip = this.segments.get(id);
    if (!clip || clip.final || !frames.length) return;
    clip.sheet.visemes = clip.sheet.visemes
      .filter((f) => f.end <= frames[0].start)
      .concat(frames);
    this.sync(id);
  }
  align(sheet: Sheet, plan?: Plan) {
    const clip = this.segments.get(sheet.utterance_id);
    if (!clip) throw Error("Unknown clip");
    clip.sheet = sheet;
    clip.final = true;
    clip.plan = plan;
    this.sync(sheet.utterance_id);
  }
  private sync(id: string) {
    const clip = this.segments.get(id);
    if (!clip || this.active !== id || !clip.sheet.visemes.length) return;
    const owner = this;
    this.animate(
      clip.sheet,
      {
        get currentTime() {
          return owner.position(id);
        },
        get ended() {
          return owner.active !== id;
        },
      },
      clip.plan,
    );
  }
  complete() {
    this.completed = true;
    this.drain();
  }
  private drain() {
    if (this.completed && !this.sources.size) {
      this.stop();
      this.finish();
    }
  }
  stop() {
    this.completed = false;
    this.active = "";
    this.next = 0;
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    for (const node of this.sources) {
      node.onended = null;
      node.stop();
      node.disconnect();
    }
    this.sources.clear();
    this.segments.clear();
  }
}
