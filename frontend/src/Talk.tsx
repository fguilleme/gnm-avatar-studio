import { catalog } from "./perform";
import { TemperamentSelect } from "./TemperamentSelect";
import { PersonaEditor } from "./PersonaEditor";
import { PersonalMemory, memoryDevice } from "./PersonalMemory";
import { PanelJumps } from "./PanelJumps";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { conversation, type State } from "./motion";
import { configure, type Actor, type Track } from "./Lab";
import { speech } from "./speech";
import { conversationId, selection, type Engine } from "./avatarProfile";
import { usePlayerProfile } from "./usePlayerProfile";
import { Mic } from "lucide-react";
import { BargeIn } from "./bargeIn";
import { VoiceGate } from "./handsfree";
import { readPlan, type Plan } from "./reactions";
import { ReactionSettings } from "./ReactionSettings";
import { EyePanel } from "./EyePanel";
import { SkinPanel } from "./SkinPanel";
import { MouthPanel } from "./MouthPanel";
import { followCaption } from "./captions";
import { PcmStream } from "./pcm";
import { LiveVoice } from "./LiveVoice";
type Mood = { emotion: string; intensity: number };
function facialMood({ emotion: k, intensity }: Mood) {
  return {
    emotion: k === "concerned" ? "sad" : k === "thoughtful" ? "thinking" : k,
    intensity,
  };
}
import type { Avatar } from "./main";
import type { View } from "./Stage";
import "./voice.css";
import previewURL from "./mic-worklet.js?url&no-inline";
type WebSource = { title: string; url: string; host: string };
function sourceLinks(sources: unknown): WebSource[] {
  const links = new Map<string, WebSource>();
  if (!Array.isArray(sources)) return [];
  for (const source of sources) {
    if (typeof source?.url !== "string" || typeof source.title !== "string")
      continue;
    try {
      const url = new URL(source.url);
      if (
        url.protocol !== "https:" ||
        url.username ||
        url.password ||
        links.has(url.href)
      )
        continue;
      links.set(url.href, {
        title: source.title,
        url: url.href,
        host: url.hostname.replace(/^www\./, ""),
      });
    } catch {
      // A malformed result must not prevent playback or microphone rearming.
    }
  }
  return [...links.values()];
}
const labels = {
  idle: "Ready",
  listening: "Listening",
  thinking: "Thinking",
  speaking: "Speaking",
  reacting: "Reacting",
};
// Do not rely on the delayed compatibility click to close settings or
// release a microphone. Never synthesize a gesture that starts capture.
function touchControl(e: React.TouchEvent<HTMLElement>) {
  if (!e.cancelable || e.touches.length || e.changedTouches.length !== 1)
    return;
  const { clientX, clientY } = e.changedTouches[0];
  e.preventDefault(); // a second click on Stop would turn the mic back on
  if (e.currentTarget.contains(document.elementFromPoint(clientX, clientY)))
    e.currentTarget.click();
}
const params = new URLSearchParams(location.search);
export default function Talk({
  rx,
  id,
  setPose,
  list,
  choose,
  view,
  update,
}: Actor & {
  rx: import("./reactions").Reactions;
  list: Avatar[];
  choose: (id: string) => void;
  view: View;
  update: (v: View) => void;
}) {
  const settings = useRef<HTMLDetailsElement>(null),
    captionText = useRef<HTMLParagraphElement>(null),
    follow = useRef<ReturnType<typeof followCaption> | null>(null),
    sound = useRef<HTMLAudioElement>(null),
    socket = useRef<WebSocket | null>(null),
    floor = useRef(0),
    seq = useRef(0),
    epoch = useRef(0),
    meter = useRef<HTMLMeterElement>(null),
    releaseMeter = useRef<(() => void) | null>(null),
    capable = useRef(false),
    canPreview = useRef(false),
    smartTurn = useRef(false),
    loop = useRef<{
      gate: VoiceGate;
      stop: () => void;
      resume: () => void;
    } | null>(null),
    opening = useRef(false),
    rec = useRef<MediaRecorder | null>(null),
    uid = useRef(""),
    url = useRef(""),
    playing = useRef(false),
    pcm = useRef(new PcmStream()),
    generating = useRef(false),
    hasFullReply = useRef(false),
    awaitingVoice = useRef(false),
    current = useRef<{ d: Track; plan?: Plan; started: boolean } | null>(null),
    queue = useRef<{ d: Track; b: Blob; meta?: Mood; plan?: Plan }[]>([]),
    mood = useRef({ emotion: "neutral", intensity: 0.38 });
  const [connected, O] = useState(false),
    [auto, setAuto] = useState(false),
    [barge, setBarge] = useState(() => {
      try {
        return localStorage.getItem("barge:" + id) === "on";
      } catch {
        return false;
      }
    }),
    [active, R] = useState(false),
    [text, T] = useState(""),
    [{ caption, fromUser }, setCaption] = useState({
      caption: "",
      fromUser: false,
    }),
    [phase, P] = useState("Connecting…"),
    [missed, setMissed] = useState<string[]>([]),
    [fault, setFault] = useState(false),
    [engines, setEngines] = useState<Engine[]>([]),
    [blocked, B] = useState(false),
    [saved, setSaved] = useState(true);
  const protocol = useRef(false);
  const personal = useRef(false);
  const [canFast, setCanFast] = useState(false);
  const { profile, status, loaded, updateProfile, flush, retry } =
    usePlayerProfile(id, engines, rx);
  const { fast, expressive, subtitles, head: headGain, web } = profile;
  const online = connected && loaded;
  useEffect(() => {
    if (loaded && view.angle !== profile.angle)
      update({ ...view, angle: profile.angle, reset: view.reset + 1 });
  }, [loaded, profile.angle]);
  const liveAudio = useRef<LiveVoice | null>(null);
  const selected = selection(engines, profile);
  const { engine, voices } = selected;
  const [replyLanguage, setReplyLanguage] = useState('auto');
  const replyRef = useRef(replyLanguage);
  replyRef.current = replyLanguage;
  const currentProfile = useRef({
    voice: selected.voice,
    tts_engine: engine,
    persona: profile.persona,
    temperament: profile.temperament,
  });
  currentProfile.current = {
    voice: selected.voice,
    tts_engine: engine,
    persona: profile.persona,
    temperament: profile.temperament,
  };
  function showReply(caption: string) {
    setCaption({ caption, fromUser: false });
  }
  function showInput(caption: string) {
    setCaption({ caption, fromUser: true });
  }
  function selectConversation(fresh = false) {
    let conversation_id: string | undefined;
    if (protocol.current && !view.trial) {
      try {
        conversation_id = conversationId(id, fresh);
      } catch {
        setSaved(false);
      }
    }
    send("avatar.select", { avatar: id, conversation_id });
  }
  useEffect(() => {
    const panel = settings.current!;
    const player = panel.closest("main.player")!;
    const canvas = player.querySelector("canvas")!;
    let tap: { id: number; x: number; y: number } | undefined;
    const down = (e: PointerEvent) => {
      tap = undefined;
      if (panel.contains(e.target as Node)) return;
      panel.open = false;
      if (e.target === canvas && e.isPrimary && e.button === 0)
        tap = { id: e.pointerId, x: e.clientX, y: e.clientY };
    };
    // OrbitControls captures the pointer for drags and two-finger zoom.
    // Do not steal it or treat a drag returning to its origin as a tap.
    const move = (e: PointerEvent) => {
      if (
        tap &&
        (tap.id !== e.pointerId ||
          Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > 8)
      )
        tap = undefined;
    };
    const cancel = () => {
      tap = undefined;
    };
    const up = (e: PointerEvent) => {
      move(e);
      if (tap && e.target === canvas) player.toggleAttribute("data-hide-tools");
      cancel();
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || panel.querySelector("dialog[open]")) return;
      if (panel.open) {
        panel.open = false;
        panel.querySelector("summary")?.focus({ preventScroll: true });
        e.preventDefault();
      } else player.removeAttribute("data-hide-tools");
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("pointermove", move, true);
    document.addEventListener("pointercancel", cancel, true);
    document.addEventListener("pointerup", up, true);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointermove", move, true);
      document.removeEventListener("pointercancel", cancel, true);
      document.removeEventListener("pointerup", up, true);
      document.removeEventListener("keydown", escape);
      player.removeAttribute("data-hide-tools");
    };
  }, []);
  const override = params.get("model");
  const choice = override ? "ani:" + override : profile.choice;
  const [sources, setSources] = useState<WebSource[]>([]);
  const [gestureHint, setGestureHint] = useState('');
  const [webStatus, setWebStatus] = useState<
    "pending" | "found" | "empty" | "skipped" | null
  >(null);
  const webMs = rx.timingLog.rows.find(
    (row) => row.label === "Web sources",
  )?.ms;
  const [models, setModels] = useState<{
    ani: string[];
    polystrata: string | null;
    portable?: string;
  }>();
  const provider =
    models?.portable || choice === "polystrata" ? "polystrata" : "ani";
  const canStream =
    canFast &&
    provider === "polystrata" &&
    (engine === "qwen" || engine === "fish");
  const model = choice.startsWith("ani:") ? choice.slice(4) : undefined;
  useEffect(() => {
    const panel = settings.current!;
    let controller: AbortController | undefined;
    const refresh = async () => {
      if (!panel.open && controller) return;
      controller?.abort();
      const current = (controller = new AbortController());
      try {
        const r = await fetch("/api/v1/conversation/models", {
          signal: current.signal,
          cache: "no-store",
        });
        if (!r.ok) throw Error();
        const data = await r.json();
        if (!current.signal.aborted) setModels(data);
      } catch {
        if (!current.signal.aborted) setModels({ ani: [], polystrata: null });
      }
    };
    void refresh();
    panel.addEventListener("toggle", refresh);
    return () => {
      controller?.abort();
      panel.removeEventListener("toggle", refresh);
    };
  }, []);
  function send(type: string, data: object = {}) {
    if (socket.current?.readyState !== 1) return;
    rx.timingLog.event(type);
    if (
      [
        "interrupt",
        "avatar.select",
        "user.message",
        "user.speech.started",
      ].includes(type)
    )
      floor.current++;
    if (type === "user.message" || type === "user.speech.started") {
      setWebStatus(null);
      setSources([]);
      // Keep listening, the draft and the spoken reply on one delivery style.
      rx.temperament = currentProfile.current.temperament ?? "balanced";
      rx.performanceLayer.cancel();
      rx.begin(floor.current, type === "user.message");
      if (capable.current && rx.enabled) data = { ...data, reactions: true };
    }
    if (type === "user.speech.ended") rx.finish();
    const preparing = type === "user.speech.started" && protocol.current;
    const lookup =
      type === "user.message" || type === "user.speech.ended" || preparing;
    socket.current.send(
      JSON.stringify({
        seq: ++seq.current,
        type,
        ...(lookup
          ? {
              web,
              reply_language: replyRef.current,
              locale: (navigator.language || navigator.languages?.[0] || '').toLowerCase().split(/[-_]/)[0].slice(0, 3),
              memory_device:
                personal.current && provider === "polystrata"
                  ? memoryDevice()
                  : undefined,
              ...(preparing ? { provider, model } : {}),
              ...(liveAudio.current?.progressive && type !== "user.message"
                ? {
                    fast_voice: true,
                    fish_expression: engine === "fish" && expressive,
                  }
                : {}),
              ...(protocol.current
                ? {
                    ...currentProfile.current,
                    temperament:
                      rx.temperament === "balanced"
                        ? undefined
                        : rx.temperament,
                  }
                : { voice: currentProfile.current.voice }),
            }
          : {}),
        ...data,
      }),
    );
  }
  function state(s: State, hearing = false) {
    P(labels[s]);
    setPose((p) => ({
      ...conversation(p, s, hearing),
      transition: 260,
      ...(s === "speaking" ? mood.current : {}),
    }));
  }
  function playback(status: string) {
    if (uid.current) send("playback", { utterance_id: uid.current, status });
  }
  // Cut the reply without closing the hands-free stream. Invalidate pending
  // play/fetch callbacks as well as already scheduled audio and visemes.
  function cutReply() {
    rx.performanceLayer.cancel();
    liveAudio.current?.stop();
    rx.timingLog.event("interrupt");
    rx.clear();
    epoch.current++;
    awaitingVoice.current = false;
    hasFullReply.current = false;
    B(false);
    uid.current = "";
    const a = sound.current;
    a?.pause();
    a?.removeAttribute("src");
    a?.load();
    speech.stop();
    URL.revokeObjectURL(url.current);
    queue.current = [];
    current.current = null;
    pcm.current.reset();
    generating.current = false;
    playing.current = false;
  }
  function clear() {
    cutReply();
    liveAudio.current = null;
    loop.current?.stop();
    loop.current = null;
    setAuto(false);
    setMissed([]);
    setSources([]);
    setWebStatus(null);
    setFault(false);
    opening.current = false;
    releaseMeter.current?.();
    releaseMeter.current = null;
    const r = rec.current;
    rec.current = null;
    if (r) {
      if (r.state === "recording") r.stop();
      r.stream.getTracks().forEach((x) => x.stop());
    }
    R(false);
  }
  function interrupt() {
    clear();
    send("interrupt");
    showReply("");
    state("idle");
  }
  function finishReply() {
    if (generating.current || playing.current || queue.current.length) return;
    rx.timingLog.event("done");
    follow.current?.finish();
    if (loop.current) loop.current.resume();
    else {
      rx.settle();
      state("idle");
    }
  }
  async function handsFree() {
    if (loop.current) return interrupt();
    interrupt();
    let e = epoch.current;
    const monitor = barge && protocol.current ? new BargeIn() : null;
    // Duplex echo cancellation keeps its original 200 ms reference frames.
    const gate = new VoiceGate(
      !monitor && fast && canStream && smartTurn.current ? 40 : 200,
      true,
    );
    let tail = 0,
      sentBytes = 0;
    let context: AudioContext | undefined,
      stream: MediaStream | undefined,
      node: AudioWorkletNode | undefined;
    let timer = 0,
      listening = false,
      awaitingReply = false;
    const current = () => epoch.current === e;
    const fail = (message: string) => {
      if (!current()) return;
      interrupt();
      state("idle");
      setFault(true);
      P(message);
    };
    const listen = () => {
      if (!current() || !stream) return;
      if (document.hidden || context?.state !== "running")
        return fail("Listening paused. Restart hands-free mode.");
      rx.arm();
      gate.resume();
      monitor?.reset();
      tail = 0;
      listening = true;
      const track = stream.getAudioTracks()[0];
      track.enabled = true;
      R(true);
      state("listening");
      P(track.muted ? "Microphone muted" : "Your turn");
    };
    loop.current = {
      gate,
      stop() {
        window.clearTimeout(timer);
        listening = false;
        if (node) {
          node.port.onmessage = null;
          node.port.close();
          node.disconnect();
        }
        stream?.getTracks().forEach((t) => t.stop());
        if (context && context.state !== "closed")
          void context.close().catch(() => {});
      },
      resume() {
        if (!awaitingReply || !current()) return;
        awaitingReply = false;
        if (stream) stream.getAudioTracks()[0].enabled = false;
        // Allow the speaker tail to decay before accepting the next turn.
        timer = window.setTimeout(listen, 280);
      },
    };
    setAuto(true);
    P("Starting microphone…");
    try {
      context = new AudioContext();
      // For duplex playback keep both paths on the microphone's Web Audio
      // clock. Normal mode still waits for the validated timeline before push.
      if ((fast && canStream) || monitor) {
        liveAudio.current = new LiveVoice(
          context,
          (clip) => {
            if (!current()) return;
            playing.current = true;
            uid.current = clip;
            rx.timingLog.event("playing");
            if (rx.enabled) mood.current = { emotion: "neutral", intensity: 0 };
            state("speaking");
          },
          () => {
            if (!current()) return;
            playing.current = false;
            uid.current = "";
            speech.stop();
            rx.end();
            finishReply();
          },
          (sheet, clock, plan) => {
            if (!current()) return;
            speech.attach(sheet);
            speech.bind(sheet.utterance_id, clock);
            rx.play(plan, clock);
          },
          fast && canStream,
        );
      }
      if (!context.audioWorklet || context.sampleRate < 16000)
        return fail("Hands-free mode is unavailable. Try manual dictation.");
      const ready = Promise.all([
        context.resume(),
        context.audioWorklet.addModule(previewURL),
      ]);
      const request = navigator.mediaDevices
        .getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            channelCount: 1,
          },
        })
        .then((s) => {
          if (!current()) s.getTracks().forEach((t) => t.stop());
          else stream = s;
        });
      await Promise.all([ready, request]);
      if (!current() || !stream) return;
      const track = stream.getAudioTracks()[0];
      track.onended = () => fail("Microphone disconnected. Try again.");
      track.onmute = () => {
        if (current() && listening) P("Microphone muted");
      };
      track.onunmute = () => {
        if (current() && listening) P("Your turn");
      };
      node = new AudioWorkletNode(context, "whisper-preview", {
        processorOptions: { frameMs: gate.frameMs },
        numberOfInputs: monitor ? 2 : 1,
        numberOfOutputs: 0,
        channelCount: 1,
        channelCountMode: "explicit",
      });
      if (monitor && liveAudio.current) liveAudio.current.reference = node;
      node.onprocessorerror = () => fail("Microphone interrupted. Try again.");
      node.port.onmessage = ({ data }) => {
        const ws = socket.current;
        if (!current() || track.muted || ws?.readyState !== 1) return;
        const block = data.pcm ?? data;
        if (!(block instanceof ArrayBuffer)) {
          if (listening) rx.level(data.level);
          return;
        }
        let onset: ArrayBuffer[] | null = null;
        if (!listening) {
          if (!monitor || !awaitingReply || !playing.current || !data.reference)
            return;
          onset = monitor.feed(
            new Int16Array(block),
            new Int16Array(data.reference),
          );
          if (!onset) return;
          cutReply();
          e = epoch.current;
          send("interrupt");
          awaitingReply = false;
          listening = true;
          tail = 2;
          R(true);
          rx.arm();
        } else if (monitor && tail > 0) {
          // The speaker and the room can still ring after a local stop.
          monitor.filter(new Int16Array(block), new Int16Array(data.reference));
          tail--;
        }
        gate.fast = !!liveAudio.current?.progressive;
        gate.patience = rx.enabled ? rx.settings.patience : 1300;
        const result = onset ? gate.takeOver(onset) : gate.feed(block);
        if (meter.current)
          meter.current.value = Math.min(1, Math.sqrt(gate.level * 4));
        if (result.kind === "wait") return;
        if (result.kind === "start") {
          sentBytes = 0;
          pcm.current.reset();
          setMissed([]);
          showReply("");
          state("listening", true);
          P("Listening…");
          send("user.speech.started", { stream: canPreview.current });
        }
        if (result.kind === "end") {
          listening = false;
          track.enabled = !!monitor;
          monitor?.reset();
          R(false);
          state("thinking");
          P("Transcribing…");
          awaitingReply = true;
          generating.current = true;
          rx.timingLog.event("voice.tail", { quiet_ms: gate.quietMs });
          // A skipped frame, a long turn or an older server needs the full WAV.
          const bytes = result.wav.size - 44;
          const streamed =
            gate.frameMs === 40 &&
            bytes <= 320000 &&
            sentBytes + block.byteLength === bytes &&
            ws.bufferedAmount < 64000;
          if (streamed) ws.send(block);
          send("user.speech.ended", {
            text: "audio/wav",
            pcm_bytes: streamed ? bytes : undefined,
            provider,
            model,
          });
          if (!streamed) ws.send(result.wav);
          return;
        }
        if (canPreview.current) {
          for (const frame of result.kind === "start"
            ? result.frames
            : [block]) {
            const ok = ws.bufferedAmount < 64000;
            rx.sent(frame.byteLength, ok);
            if (ok) {
              ws.send(frame);
              sentBytes += frame.byteLength;
            }
          }
        }
      };
      context.createMediaStreamSource(stream).connect(node);
      listen();
    } catch {
      fail(
        "Microphone unavailable. Check permissions or try manual dictation.",
      );
    }
  }
  function next() {
    if (playing.current || !queue.current.length) return;
    const { d, b, meta, plan } = queue.current.shift()!,
      a = sound.current!;
    if (plan && rx.enabled) mood.current = { emotion: "neutral", intensity: 0 };
    else if (meta) mood.current = facialMood(meta);
    current.current = { d, plan, started: false };
    playing.current = true;
    uid.current = d.utterance_id;
    URL.revokeObjectURL(url.current);
    a.src = url.current = URL.createObjectURL(b);
    if (!rx.enabled) {
      speech.attach(d);
      speech.bind(d.utterance_id, a);
    }
    // A timeline describes only one normalized audio clip, not the reply.
    if (!hasFullReply.current) showReply(d.spoken_text);
    const e = epoch.current;
    a.play().catch(() => {
      if (e === epoch.current) B(true);
    });
  }
  useEffect(() => {
    let done = false,
      retry = 0;
    configure(id);
    function connect() {
      const ws = (socket.current = new WebSocket(
        (location.protocol === "https:" ? "wss://" : "ws://") +
          location.host +
          "/api/v1/conversation",
      ));
      let last = 0,
        turn = 0;
      let performed = -1;
      const seen = new Set<string>();
      let chain = Promise.resolve();
      ws.onopen = () => {
        if (done || ws !== socket.current) return;
        floor.current = seq.current = 0;
        send("client.ready", { stream: true, recover: true });
      };
      ws.onclose = () => {
        if (done || ws !== socket.current) return;
        clear();
        O(false);
        state("idle");
        P("Reconnecting…");
        retry = window.setTimeout(connect, 1800);
      };
      ws.onmessage = (e) => {
        if (done || ws !== socket.current) return;
        const m = JSON.parse(e.data);
        if (m.seq <= last || m.turn < turn) return;
        if (m.turn < floor.current && m.type !== "conversation.started") return;
        last = m.seq;
        turn = m.turn;
        rx.timingLog.received(m.type, m);
        switch (m.type) {
          case "conversation.started":
            capable.current = m.reaction_protocol === 1;
            rx.server = m.reaction_engine !== "off";
            rx.engine = m.reaction_engine || "acoustic only";
            rx.semanticGesturesOnly = rx.engine.startsWith("Horizon");
            canPreview.current = m.preview_hz === 16000;
            smartTurn.current = canPreview.current && m.smart_turn === true;
            protocol.current = m.conversation_protocol === 1;
            personal.current = m.personal_memory === true;
            setCanFast(protocol.current && m.fast_voice === true);
            setEngines(
              m.tts_engines || [
                { id: "default", label: "Server default", voices: m.voices },
              ],
            );
            selectConversation();
            break;
          case "avatar.selected":
            if (m.avatar !== id) break;
            O(true);
            state("idle");
            break;
          case "user.speech.started":
            // Capture readiness comes from the recorder, not the WebSocket ack.
            break;
          case "listener.reaction":
            rx.receive(m);
            break;
          case "turn.hint":
            if (loop.current && !generating.current)
              loop.current.gate.hint(m.probability, m.audio_end);
            break;
          case "transcription.partial":
            if (loop.current && !generating.current)
              loop.current.gate.preview(m.text, m.audio_end);
            if (
              rec.current?.state === "recording" ||
              (loop.current && !generating.current)
            )
              showInput(m.text);
            break;
          case "transcription.completed":
            rx.confirmed();
            setGestureHint(typeof m.gesture_hint === "string" ? m.gesture_hint : "");
            showInput(m.text);
            break;
          case "assistant.thinking":
            state("thinking");
            break;
          case "assistant.web.started":
            setWebStatus("pending");
            P(
              m.kind_of_search === "news"
                ? "Searching news…"
                : m.kind_of_search === "weather"
                  ? "Checking weather…"
                  : "Searching the web…",
            );
            break;
          case "assistant.web.unavailable":
            setSources([]);
            setWebStatus((last) => (last === "pending" ? "empty" : "skipped"));
            showReply(m.message);
            break;
          case "assistant.web.sources": {
            const links = sourceLinks(m.sources);
            setSources(links);
            setWebStatus(links.length ? "found" : "empty");
            P(links.length ? "Sources found" : "No sources");
            break;
          }
          case "assistant.response.completed":
            if (typeof m.text === "string" && m.text.trim()) {
              hasFullReply.current = true;
              showReply(typeof m.caption === "string" ? m.caption : m.text);
            }
            break;
          case "assistant.perform": {
            if(m.tool!=='avatar_perform'||m.avatar!==id||m.turn!==floor.current||m.turn<=performed||
               typeof m.call_id!=='string'||!/^[-a-zA-Z0-9_]{1,100}$/.test(m.call_id)||seen.has('perform:'+m.call_id))break;
            if(rx.performanceLayer.accept(m.action)){
              performed=m.turn;seen.add('perform:'+m.call_id);
            }
            break;
          }
          case "assistant.response.started":
            // Report the Player's lookup only, never infer it from model text.
            setWebStatus((last) => last ?? "skipped");
            hasFullReply.current = false;
            P("Responding…");
            break;
          case "assistant.emotion": {
            mood.current = facialMood(m.performance);
            // Response metadata precedes the audio. Apply it on playback,
            // not while the listener is still waiting for synthesis.
            if (m.text) {
              awaitingVoice.current = true;
              P("Generating speech…");
            } else state("reacting");
            break;
          }
          case "assistant.audio.retry":
          case "assistant.audio.skipped": {
            if (seen.has(m.utterance_id)) break;
            const skip = m.type === "assistant.audio.skipped";
            try {
              pcm.current.discard(m.utterance_id, m.segment, skip);
              seen.add(m.utterance_id);
              if (skip) setMissed((prev) => [...prev, m.text]);
              else if (!playing.current) P("Retrying speech…");
            } catch {
              interrupt();
              setFault(true);
              P("Incomplete audio stream");
            }
            break;
          }
          case "assistant.audio.visemes":
            if (liveAudio.current)
              liveAudio.current.preview(m.utterance_id, m.frames);
            break;
          case "assistant.audio.chunk": {
            if (seen.has(m.utterance_id)) break;
            if (m.turn === rx.turn) rx.gazeReady = true;
            generating.current = true;
            try {
              const bytes = pcm.current.push(m);
              if (m.progressive) {
                if (!liveAudio.current) throw Error("Live audio not armed");
                liveAudio.current.push(
                  m.utterance_id,
                  bytes,
                  m.offset === 0 ? readPlan(m, 0) : undefined,
                );
              }
            } catch {
              interrupt();
              P("Incomplete audio stream");
            }
            break;
          }
          case "assistant.audio.completed": {
            awaitingVoice.current = false;
            const n = epoch.current;
            void chain.then(() => {
              if (!done && n === epoch.current) {
                generating.current = false;
                if (liveAudio.current) liveAudio.current.complete();
                else finishReply();
              }
            });
            break;
          }
          case "assistant.audio.ready": {
            awaitingVoice.current = false;
            if (seen.has(m.utterance_id)) break;
            if (m.turn === rx.turn) rx.gazeReady = true;
            seen.add(m.utterance_id);
            if (seen.size > 96) seen.delete(seen.values().next().value!);
            if (m.timeline) {
              try {
                const d: Track = m.timeline;
                if (d.utterance_id !== m.utterance_id)
                  throw Error("Timeline mismatch");
                if (liveAudio.current) {
                  const quote = pcm.current.validated(
                    m.utterance_id,
                    m.segment,
                    d.duration,
                    m.progressive === true,
                  );
                  if (quote) liveAudio.current.push(m.utterance_id, quote);
                  liveAudio.current.align(d, readPlan(m, d.duration));
                } else {
                  const b = pcm.current.wav(
                    m.utterance_id,
                    m.segment,
                    d.duration,
                  );
                  queue.current.push({
                    d,
                    b,
                    meta: m.performance,
                    plan: readPlan(m, d.duration),
                  });
                  next();
                }
              } catch {
                interrupt();
                P("Could not sync audio");
              }
              break;
            }
            const n = epoch.current;
            chain = chain
              .then(async () => {
                const [tr, ar] = await Promise.all([
                  fetch(m.timeline_url),
                  fetch(m.audio_url),
                ]);
                if (!tr.ok || !ar.ok) throw Error("Clip expired");
                const d = await tr.json(),
                  b = await ar.blob();
                if (
                  n !== epoch.current ||
                  done ||
                  d.utterance_id !== m.utterance_id
                )
                  return;
                queue.current.push({
                  d,
                  b,
                  meta: m.performance,
                  plan: readPlan(m, d.duration),
                });
                next();
                if (m.segment + 1 === m.total) generating.current = false;
              })
              .catch(() => {
                if (n === epoch.current) {
                  clear();
                  state("idle");
                  P("Audio unavailable");
                }
              });
            break;
          }
          case "conversation.error":
            awaitingVoice.current = false;
            // A failed web turn is not a failed microphone. Finish any
            // committed audio before arming the same capture again.
            if (
              m.scope === "web_turn" ||
              m.message?.startsWith("Web search unavailable") ||
              m.message?.startsWith("Recherche Web indisponible")
            ) {
              pcm.current.reset();
              generating.current = false;
              setWebStatus((last) => (last === "pending" ? "empty" : last));
              showReply("I couldn’t finish the search. Please try again.");
              if (liveAudio.current) liveAudio.current.complete();
              else finishReply();
              break;
            }
            if (
              loop.current &&
              generating.current &&
              (m.message?.startsWith("No speech detected") ||
                m.message?.startsWith("Aucune parole reconnue"))
            ) {
              generating.current = false;
              showReply("I didn’t catch that. Could you repeat it?");
              finishReply();
              break;
            }
            clear();
            state("idle");
            setFault(true);
            P(
              m.message?.startsWith("Transcript ")
                ? "Could not sync audio"
                : m.message || "Audio unavailable",
            );
            break;
          case "assistant.interrupted":
            // Local interrupt already set the pose. A late ack must not mask microphone errors.
            break;
          case "conversation.state":
            if (m.state === "interrupted") interrupt();
            else state(m.state);
            break;
        }
      };
    }
    connect();
    const off = () => {
      clear();
      socket.current?.close();
    };
    const hidden = () => {
      if (document.hidden && loop.current) {
        interrupt();
        state("idle");
      }
    };
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", off);
    return () => {
      done = true;
      clearTimeout(retry);
      off();
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", off);
    };
  }, [id]);
  async function mic() {
    if (rec.current) {
      if (rec.current.state !== "recording") return;
      rx.finish();
      rec.current.stop();
      R(false);
      state("thinking");
      P("Transcribing…");
      return;
    }
    if (opening.current) return;
    interrupt();
    opening.current = true;
    P("Starting microphone…");
    const e = epoch.current;
    let context: AudioContext | undefined;
    let node: AudioWorkletNode | undefined;
    let animation = 0;
    const dispose = () => {
      node?.port.close();
      node?.disconnect();
      cancelAnimationFrame(animation);
      if (context && context.state !== "closed")
        void context.close().catch(() => {});
    };
    releaseMeter.current = dispose;
    try {
      context = new AudioContext();
      void context.resume().catch(() => {});
    } catch {
      /* Metering is optional; do not prevent capture. */
    }
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
      if (e !== epoch.current) {
        stream.getTracks().forEach((x) => x.stop());
        return;
      }
      const r = (rec.current = new MediaRecorder(stream));
      const track = stream.getAudioTracks()[0];
      const fail = (reason: string) => {
        if (e !== epoch.current || rec.current !== r) return;
        interrupt();
        state("idle");
        P(reason);
      };
      track.onended = () => fail("Microphone disconnected. Try again.");
      r.onerror = () => fail("Microphone error. Try again.");
      r.onstart = () => {
        if (e !== epoch.current || rec.current !== r || r.state !== "recording")
          return;
        opening.current = false;
        R(true);
        const preview = !!(
          canPreview.current &&
          context?.audioWorklet &&
          context.sampleRate >= 16000
        );
        rx.arm();
        send("user.speech.started", preview ? { stream: true } : {});
        state("listening");
        P(track.muted ? "Microphone muted" : "Speak now");
        track.onmute = () => {
          if (rec.current === r) P("Microphone muted");
        };
        track.onunmute = () => {
          if (rec.current === r) P("Speak now");
        };
        if (!context) return;
        try {
          const analyser = context.createAnalyser();
          analyser.fftSize = 1024;
          const src = context.createMediaStreamSource(r.stream);
          src.connect(analyser);
          const ctx = context;
          if (preview)
            void ctx.audioWorklet
              .addModule(previewURL)
              .then(() => {
                if (
                  epoch.current !== e ||
                  rec.current !== r ||
                  r.state !== "recording"
                )
                  return;
                node = new AudioWorkletNode(ctx, "whisper-preview", {
                  numberOfOutputs: 0,
                  channelCount: 1,
                  channelCountMode: "explicit",
                });
                node.port.onmessage = ({ data }) => {
                  const ws = socket.current;
                  if (
                    epoch.current === e &&
                    rec.current === r &&
                    r.state === "recording" &&
                    ws?.readyState === 1
                  ) {
                    if (!(data instanceof ArrayBuffer)) {
                      rx.level(data.level);
                      return;
                    }
                    const ok = ws.bufferedAmount < 64000;
                    rx.sent(data.byteLength, ok);
                    if (ok) ws.send(data);
                  }
                };
                src.connect(node);
              })
              .catch(() => {
                /* MediaRecorder remains available. */
              });
          const samples = new Float32Array(analyser.fftSize);
          let meterAt = performance.now();
          const update = () => {
            if (
              e !== epoch.current ||
              rec.current !== r ||
              r.state !== "recording"
            )
              return;
            analyser.getFloatTimeDomainData(samples);
            let energy = 0;
            for (const x of samples) energy += x * x;
            const now = performance.now();
            if (!node)
              rx.level(
                Math.sqrt(energy / samples.length),
                now,
                Math.min(40, now - meterAt),
              );
            meterAt = now;
            if (meter.current)
              meter.current.value = Math.min(
                1,
                Math.sqrt(Math.sqrt(energy / samples.length) * 4),
              );
            animation = requestAnimationFrame(update);
          };
          update();
        } catch {
          /* Capture still works without a meter. */
        }
      };
      const chunks: Blob[] = [];
      let size = 0;
      const began = performance.now();
      r.ondataavailable = (event) => {
        size += event.data.size;
        chunks.push(event.data);
        if (
          (size > 5500000 || performance.now() - began > 60000) &&
          r.state === "recording"
        )
          r.stop();
      };
      r.onstop = () => {
        r.stream.getTracks().forEach((x) => x.stop());
        if (epoch.current !== e || rec.current !== r) return;
        releaseMeter.current?.();
        releaseMeter.current = null;
        opening.current = false;
        R(false);
        rec.current = null;
        const mime = r.mimeType.split(";")[0];
        if (size > 6000000 || !size) {
          interrupt();
          P("Invalid recording");
          return;
        }
        send("user.speech.ended", { text: mime, provider, model });
        socket.current?.send(new Blob(chunks, { type: mime }));
        state("thinking");
        P("Transcribing…");
      };
      r.start(500);
    } catch {
      stream?.getTracks().forEach((x) => x.stop());
      if (e !== epoch.current) return;
      clear();
      state("idle");
      P("Microphone unavailable. Check permissions.");
    }
  }
  const previewing = fromUser && active && (!auto || phase === "Listening…");
  useLayoutEffect(() => {
    const el = captionText.current;
    if (!el || !sound.current) return;
    // A microphone transcript stays on its last line after capture stops.
    // Only avatar replies have an audio clock or a text-only reading timer.
    el.scrollTop = fromUser ? el.scrollHeight : 0;
    if (fromUser) return;
    const scroller = followCaption(
      el,
      sound.current,
      () => current.current?.d,
      () => awaitingVoice.current,
    );
    follow.current = scroller;
    return () => {
      scroller.dispose();
      follow.current = null;
    };
  }, [caption, fromUser, previewing, subtitles]);
  return (
    <div className="talk">
      <div className="talktop">
        <small
          data-connected={online}
          data-error={fault}
          role={fault ? "alert" : "status"}
        >
          {online ? "● " : ""}
          {status === "unavailable"
            ? "Settings unavailable"
            : connected && !loaded
              ? "Loading settings…"
              : auto && barge && protocol.current && phase === labels.speaking
                ? "Speaking · mic on"
                : phase}
          {(webStatus === "skipped" || webStatus === "empty") && (
            <span className="web-status" data-empty={webStatus === "empty"}>
              {webStatus === "empty"
                ? "Web · No sources"
                : "GNM · No web search"}
            </span>
          )}
        </small>
        <details
          ref={settings}
          data-help="Ouvrez les réglages de la voix, du mouvement et de la conversation."
          onToggle={(e) => {
            if (!e.currentTarget.open) flush();
          }}
        >
          <summary
            data-help="Ouvrez ou fermez le panneau des réglages du Player."
            onTouchEnd={touchControl}
          >
            <span>
              {status === "failed" || status === "conflict"
                ? "Settings · Unsaved"
                : "Settings"}
            </span>
            <span className="dismiss">
              Close <span aria-hidden="true">×</span>
            </span>
          </summary>
          <PanelJumps panel="settings" />
          <div className="talk-options" id="settings-scroll">
            <div
              className="option-group"
              id="settings-Voice"
              tabIndex={-1}
              data-help="Réglez la voix, la persona et les options visibles du Player."
            >
              {status === "unavailable" && (
                <button
                  type="button"
                  data-help="Réessayez de charger les réglages du Player."
                  onClick={retry}
                >
                  Retry loading settings
                </button>
              )}
              {status === "conflict" && (
                <span className="reaction-status" role="alert">
                  Settings changed elsewhere. Copy your edits before reloading.
                </span>
              )}
              {status === "failed" && (
                <button
                  type="button"
                  data-help="Relancez l’enregistrement des réglages modifiés."
                  onClick={retry}
                >
                  Not saved · Retry
                </button>
              )}
              <label className="talk-model">
                Avatar
                <select
                  aria-label="Avatar"
                  data-help="Choisissez l’avatar qui répondra à la conversation."
                  value={id}
                  onChange={(e) => {
                    interrupt();
                    flush();
                    choose(e.target.value);
                  }}
                >
                  {list.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="talk-model">
                Engine
                <select
                  aria-label="TTS engine"
                  data-help="Choisissez le moteur qui synthétise la voix de l’avatar."
                  value={engine}
                  disabled={!online || engines.length < 2}
                  onChange={(e) => {
                    interrupt();
                    updateProfile({ engine: e.target.value });
                  }}
                >
                  {engines.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.label}
                    </option>
                  ))}
                </select>
                {engine && engine !== "qwen" && engine !== "default" && (
                  <span>
                    Remote speech sends reply text to the provider. Charges may
                    apply.
                  </span>
                )}
              </label>
              <label className="talk-model">
                Voice
                <select
                  aria-label="Voice"
                  data-help="Choisissez la voix disponible pour ce moteur."
                  value={selected.voice}
                  disabled={!online}
                  onChange={(e) =>
                    updateProfile({
                      engine,
                      voices: { ...profile.voices, [engine]: e.target.value },
                    })
                  }
                >
                  {voices.map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </label>
              <div className="talk-model">
                <label>
                  <input
                    type="checkbox"
                    data-help="Autorisez une nouvelle parole à interrompre la réponse audio."
                    disabled={!protocol.current}
                    checked={barge}
                    aria-describedby="barge-hint"
                    onChange={(event) => {
                      const enabled = event.target.checked;
                      interrupt();
                      setBarge(enabled);
                      if (view.trial) return;
                      try {
                        localStorage.setItem(
                          "barge:" + id,
                          enabled ? "on" : "off",
                        );
                      } catch {
                        // This session still works when storage is disabled.
                      }
                    }}
                  />{" "}
                  Interrupt by speaking · Hands-free
                </label>
                <span id="barge-hint">
                  Keeps the mic on during replies. Use headphones if the speaker
                  triggers interruptions. Saved on this device.
                </span>
              </div>
              {loaded && canStream && (
                <div className="talk-model">
                  <label>
                    <input
                      type="checkbox"
                      aria-describedby="low-latency-hint"
                      data-help="Activez la lecture à faible latence pendant le mode mains libres."
                      checked={fast}
                      onChange={(e) => {
                        interrupt();
                        updateProfile({ fast: e.target.checked });
                      }}
                    />{" "}
                    Low latency · Hands-free
                  </label>
                  <span id="low-latency-hint">
                    Starts audio before validation. Adapts to pauses.{" "}
                    {engine === "fish"
                      ? "One Fish request for short replies. Charges may apply."
                      : "Local Qwen · French."}
                  </span>
                </div>
              )}
              {loaded && canStream && fast && engine === "fish" && (
                <label>
                  <input
                    type="checkbox"
                    data-help="Ajoutez les balises expressives aux requêtes Fish."
                    checked={expressive}
                    onChange={(e) => {
                      interrupt();
                      updateProfile({ expressive: e.target.checked });
                    }}
                  />{" "}
                  Expressive Fish · Show voice tags
                </label>
              )}
              <PersonaEditor
                value={profile.persona}
                disabled={!loaded || !protocol.current}
                onChange={(persona) => updateProfile({ persona })}
              />
              <label>
                Temperament
                <TemperamentSelect
                  value={profile.temperament ?? "balanced"}
                  disabled={
                    !loaded || !protocol.current || !profile.temperament
                  }
                  onChange={(temperament) => updateProfile({ temperament })}
                />
              </label>
              <small>Reply style and adaptive expressions · next turn</small>
              <label>
                <input
                  type="checkbox"
                  data-help="Affichez les sous-titres des messages dans le Player."
                  disabled={!loaded}
                  checked={subtitles}
                  onChange={(e) =>
                    updateProfile({ subtitles: e.target.checked })
                  }
                />{" "}
                Captions
              </label>
              <button
                type="button"
                popoverTarget="decors"
                data-help="Choisissez l’arrière-plan visuel de cet avatar."
                onClick={() => {
                  if (settings.current) settings.current.open = false;
                }}
              >
                Player background
              </button>
              <label>
                Angle
                <input
                  type="range"
                  data-help="Réglez l’angle de caméra enregistré pour cet avatar."
                  min={-60}
                  max={60}
                  disabled={!loaded}
                  value={profile.angle}
                  onChange={(e) => updateProfile({ angle: +e.target.value })}
                />
              </label>
            </div>
            <div
              className="option-group"
              id="settings-Motion"
              tabIndex={-1}
              inert={!loaded}
              data-help="Réglez les mouvements de tête, le regard, la bouche et les réactions."
            >
              <h3>Movement</h3>
              <label>
                Head {Math.round(headGain * 100)}%
                <input
                  type="range"
                  aria-label="Head movement"
                  data-help="Réglez l’amplitude des mouvements de tête."
                  min={0}
                  max={1.75}
                  step={0.05}
                  value={headGain}
                  onChange={(e) => {
                    const head = Number(e.target.value);
                    speech.settings = { ...speech.settings, head };
                    updateProfile({ head });
                  }}
                />
              </label>
              {!view.trial && <>
              <EyePanel id={id} view={view} update={update} />
              <MouthPanel id={id} view={view} update={update} />
              <SkinPanel id={id} view={view} update={update} />
              </>}
              <ReactionSettings
                rx={rx}
                temperament={profile.temperament}
                id={id}
                onChange={(reactions) => updateProfile({ reactions })}
              />
            </div>
            <div
              className="option-group"
              id="settings-Chat"
              tabIndex={-1}
              inert={!loaded}
              data-help="Réglez le modèle, la recherche et la mémoire de conversation."
            >
              <h3>Conversation</h3>
              <label className="talk-model">
                Model
                <select
                  aria-label="Conversation model"
                  data-help="Choisissez le modèle qui génère les réponses de la conversation."
                  disabled={!!models?.portable}
                  value={models?.portable ? "polystrata" : choice}
                  onChange={(e) => {
                    const next = e.target.value;
                    interrupt();
                    state("idle");
                    updateProfile({ choice: next });
                    if (params.has("model")) {
                      params.delete("model");
                      const link = new URL(location.href);
                      link.searchParams.delete("model");
                      history.replaceState(history.state, "", link);
                    }
                  }}
                >
                  {!models?.portable && (
                    <option value="ani">Ani · default</option>
                  )}
                  <option value="polystrata">
                    {models?.portable || "PolyStrata"}
                  </option>
                  {!models?.portable &&
                    model &&
                    !models?.ani.includes(model) && (
                      <option value={choice}>{model}</option>
                    )}
                  {models?.ani.map((name) => (
                    <option key={name} value={"ani:" + name}>
                      {name}
                    </option>
                  ))}
                </select>
                {provider === "polystrata" && (
                  <span>
                    {models
                      ? models.polystrata || "PolyStrata unavailable"
                      : "Checking…"}
                  </span>
                )}
              </label>
              <label className="talk-model">
                Reply language
                <select aria-label="Reply language" value={replyLanguage}
                  data-help="Auto démarre dans la langue du navigateur, puis suit les tours clairs. English ou Français impose la réponse et aide à reconnaître les phrases ambiguës sans modifier le profil."
                  onChange={e=>setReplyLanguage(e.target.value)}>
                  <option value="auto">Auto · System → conversation</option>
                  <option value="en">English</option>
                  <option value="fr">Français</option>
                </select>
              </label>
              <label className="talk-model">
                Web search
                <select
                  aria-label="Web search"
                  data-help="Choisissez si la conversation peut rechercher des informations sur le Web."
                  value={web}
                  onChange={(e) => {
                    const next = e.target.value;
                    interrupt();
                    updateProfile({ web: next });
                  }}
                >
                  <option value="auto">Automatic</option>
                  <option value="manual">On request</option>
                  <option value="off">Off in GNM</option>
                </select>
                <span>
                  {web === "auto"
                    ? "Searches when needed."
                    : web === "manual"
                      ? "Say “Search the web for…”"
                      : "Web search is off in GNM."}
                  {web !== "off" &&
                    " Search terms are sent to external services."}
                  {provider === "ani"
                    ? " Ani can still use its own tools."
                    : ""}
                </span>
              </label>
              {online && personal.current && provider === "polystrata" && (
                <PersonalMemory key={id} id={id} interrupt={interrupt} />
              )}
              <div className="talk-model">
                <button
                  type="button"
                  data-help="Commencez une nouvelle conversation sans modifier la voix ni la persona."
                  disabled={!online || !protocol.current}
                  onClick={() => {
                    if (
                      !window.confirm(
                        "Start a new conversation for this avatar? Voice and persona will be kept. This does not delete server history.",
                      )
                    )
                      return;
                    interrupt();
                    T("");
                    selectConversation(true);
                  }}
                >
                  New conversation
                </button>
                <span aria-live="polite">
                  {status === "saving"
                    ? "Saving settings…"
                    : status === "ready"
                      ? "Settings shared on this server. "
                      : "Settings not saved. "}
                  {saved && protocol.current
                    ? "Chat ID stays in this browser."
                    : "Session only."}
                </span>
              </div>
            </div>
          </div>
        </details>
      </div>
      <audio
        ref={sound}
        onPlaying={() => {
          const item = current.current;
          if (!item || item.d.utterance_id !== uid.current) return;
          B(false);
          if (!item.started) {
            item.started = true;
            rx.timingLog.event("playing");
            if (rx.enabled) {
              try {
                speech.attach(item.d);
                speech.bind(item.d.utterance_id, sound.current!);
                rx.play(item.plan, sound.current!);
              } catch {
                interrupt();
                P("Could not sync audio");
                return;
              }
            }
            state("speaking");
          }
          playback("playing");
        }}
        onError={() => {
          if (!uid.current) return;
          playback("error");
          interrupt();
          state("idle");
          P("Playback failed");
        }}
        onPause={() => playback("paused")}
        onEnded={() => {
          if (!current.current?.started) return;
          current.current = null;
          rx.end();
          playback("ended");
          uid.current = "";
          playing.current = false;
          speech.stop();
          if (queue.current.length) next();
          else if (generating.current) {
            state("thinking");
            P("Generating speech…");
          } else finishReply();
        }}
      />
      {caption && subtitles && (
        <div className="caption-box">
          <p ref={captionText} data-preview={previewing}>
            {previewing ? "… " + caption.slice(-110) : caption}
          </p>
        </div>
      )}
      {sources.length > 0 && (
        <details
          className="web-sources"
          data-help="Consultez les sources utilisées pour la dernière recherche Web."
        >
          <summary data-help="Ouvrez ou fermez la liste des sources Web.">
            Web sources · {sources.length}
            {webMs !== undefined && ` · ${Math.round(webMs)} ms`}
          </summary>
          {sources.map((s) => (
            <a
              key={s.url}
              data-help={`Ouvrez la source Web ${s.host} dans un nouvel onglet.`}
              href={s.url}
              target="_blank"
              rel="noopener noreferrer"
              referrerPolicy="no-referrer"
            >
              <span className="web-host">{s.host} ↗</span>
              {s.title}
            </a>
          ))}
        </details>
      )}
      {missed.length > 0 && (
        <details
          className="missed"
          data-help="Consultez le texte des passages dont l’audio n’a pas été lu."
        >
          <summary data-help="Affichez ou masquez les passages audio manquants.">
            {missed.length === 1
              ? "Audio unavailable for 1 passage · Show text"
              : `Audio unavailable for ${missed.length} passages · Show text`}
          </summary>
          {missed.map((s, i) => (
            <div key={i}>{s}</div>
          ))}
        </details>
      )}
      {active && (
        <meter
          aria-label="Microphone level"
          ref={meter}
          min="0"
          max="1"
          style={{
            display: "block",
            width: "100%",
            height: 14,
            marginBottom: 6,
          }}
        />
      )}
      <div style={{display:'flex',gap:6,flexWrap:'wrap',justifyContent:'center',marginBottom:6}}>
        {gestureHint && <small role="status">{gestureHint}</small>}
        <select aria-label="Geste direct" style={{width:155,minHeight:38}} disabled={active || playing.current || generating.current} value="" onChange={e=>{if(e.target.value)rx.performanceLayer.accept(e.target.value)}}>
          <option value="">Geste direct…</option>
          {Object.entries(catalog).map(([id,a])=><option key={id} value={id}>{a.label}</option>)}
        </select>
      </div>
      <form
        data-help="Écrivez un message ou utilisez le micro pour parler à l’avatar."
        onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim() || !online) return;
          interrupt();
          send("user.message", { text, provider, model });
          setGestureHint('');
          showInput(text);
          T("");
          state("thinking");
        }}
      >
        <button
          type="button"
          className={auto ? "hot" : ""}
          aria-label="Hands-free"
          aria-pressed={auto}
          data-help={
            auto
              ? "Arrêtez l’écoute mains libres et fermez la conversation automatique."
              : "Écoutez et envoyez automatiquement votre parole après une pause."
          }
          disabled={!online}
          onTouchEnd={auto ? touchControl : undefined}
          onClick={handsFree}
          title={
            auto
              ? "Turn off the microphone and end the conversation"
              : "Listen and send automatically after a pause"
          }
        >
          {auto ? "Stop" : "Hands-free"}
        </button>
        {blocked ? (
          <button
            type="button"
            data-help="Relancez la lecture de la réponse audio bloquée."
            onClick={() => sound.current?.play()}
          >
            Listen
          </button>
        ) : (
          !auto && (
            <button
              type="button"
              aria-label={active ? "Send" : "Microphone"}
              data-help={
                active
                  ? "Arrêtez l’enregistrement et envoyez votre parole."
                  : "Démarrez une dictée manuelle avec le microphone."
              }
              title={active ? "Send" : "Manual dictation"}
              className={active ? "hot" : ""}
              disabled={!online}
              onClick={mic}
            >
              {active ? "Send" : <Mic size={18} aria-hidden="true" />}
            </button>
          )
        )}
        <input
          value={text}
          onChange={(e) => T(e.target.value)}
          placeholder="Type a message…"
          aria-label="Message"
          data-help="Saisissez ici le message à envoyer à l’avatar."
          autoComplete="off"
          enterKeyHint="send"
        />
        <button
          data-help="Envoyez le message saisi à l’avatar."
          disabled={!online || !text.trim()}
        >
          ↑
        </button>
        <button
          type="button"
          data-help="Interrompez la réponse ou l’enregistrement en cours."
          onTouchEnd={touchControl}
          onClick={interrupt}
          aria-label="Interrupt"
        >
          ■
        </button>
      </form>
    </div>
  );
}