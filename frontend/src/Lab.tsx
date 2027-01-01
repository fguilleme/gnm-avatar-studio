import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { speech, calibration, type Sheet } from "./speech";
import { type Pose } from "./motion";
import "./voice.css";
export type Track = Sheet & {
  text: string;
  spoken_text: string;
  audio_url: string;
  timeline_url: string;
  duration: number;
  tts_ms: number;
  align_ms: number;
  confidence: number;
  words: { text: string; start: number; end: number }[];
  phonemes: {
    symbol: string;
    start: number;
    end: number;
    confidence: number;
  }[];
  waveform: number[];
  cached: boolean;
};
export type Actor = { id: string; setPose: Dispatch<SetStateAction<Pose>> };
export function configure(id: string) {
  try {
    speech.settings = {
      ...calibration,
      ...JSON.parse(localStorage.getItem("speech:" + id) || "{}"),
    };
  } catch {
    // A damaged Lab preset must not block the Player's server profile.
    speech.settings = { ...calibration };
  }
}
export function Lab({ id, setPose }: Actor) {
  const sound = useRef<HTMLAudioElement>(null),
    file = useRef<HTMLInputElement>(null),
    request = useRef<AbortController | null>(null),
    out = useRef<HTMLOutputElement>(null),
    cursor = useRef<HTMLDivElement>(null);
  const [text, T] = useState("Hello, how are you today?"),
    [lang, L] = useState("en"),
    [voice, V] = useState(localStorage.getItem("speaker:" + id) || "serena"),
    [mood, M] = useState("neutral"),
    [sheet, S] = useState<Track>(),
    [settings, C] = useState(calibration),
    [status, B] = useState(""),
    [busy, Q] = useState(false),
    [choices, O] = useState<{ voices: string[]; styles: string[] }>({
      voices: [],
      styles: [],
    });
  const url = useRef("");
  function stop() {
    request.current?.abort();
    request.current = null;
    Q(false);
    const a = sound.current;
    if (a) {
      a.pause();
      a.currentTime = 0;
    }
    speech.stop();
    setPose((p) => ({ ...p, state: "idle" }));
    B("");
  }
  useEffect(() => {
    configure(id);
    C(speech.settings);
    const audio = sound.current;
    fetch("/api/v1/speech")
      .then((r) => r.json())
      .then((options) => {
        O(options);
        V((current) =>
          options.voices.includes(current) ? current : options.voices[0],
        );
      })
      .catch(() => B("Voice service offline"));
    return () => {
      request.current?.abort();
      audio?.pause();
      URL.revokeObjectURL(url.current);
      speech.stop();
      setPose((p) => (p.state === "speaking" ? { ...p, state: "idle" } : p));
    };
  }, [id]);
  useEffect(() => {
    if (!sheet) return;
    let raf = 0;
    function tick() {
      const a = sound.current;
      if (!a || !out.current || !sheet || !cursor.current) return;
      const t = a.currentTime;
      cursor.current.style.left = `${(100 * t) / sheet.duration}%`;
      const f = speech.frame;
      const v = speech.measured;
      out.current.textContent = `${t.toFixed(3)} s · ${f.symbol || "–"} / ${f.family} · jaw ${(v.jaw_drop || 0).toFixed(2)} · press ${(v.lip_pressor_l || 0).toFixed(2)} · round ${(v.lip_pucker_l || 0).toFixed(2)}`;
      raf = requestAnimationFrame(tick);
    }
    tick();
    return () => cancelAnimationFrame(raf);
  }, [sheet]);
  async function generate(upload: boolean) {
    const a = sound.current!;
    stop();
    S(undefined);
    const r = (request.current = new AbortController());
    Q(true);
    B(upload ? "Aligning WAV…" : "TTS → IPA → GNM…");
    const data = new FormData();
    data.set("text", text);
    data.set("language", lang);
    data.set("voice", voice);
    data.set("emotion", mood);
    try {
      if (upload) {
        const f = file.current?.files?.[0];
        if (!f) throw Error("Choose a WAV first");
        data.set("audio", f);
      }
      const response = await fetch("/api/v1/speech", {
        method: "POST",
        body: data,
        signal: r.signal,
      });
      const d = await response.json();
      if (!response.ok)
        throw Error(
          typeof d.detail === "string" ? d.detail : "Check transcript and WAV",
        );
      if (request.current !== r) return;
      const raw = await fetch(d.audio_url, { signal: r.signal });
      if (!raw.ok) throw Error("Audio expired");
      const blob = await raw.blob();
      if (request.current !== r) return;
      URL.revokeObjectURL(url.current);
      url.current = URL.createObjectURL(blob);
      speech.attach(d);
      speech.bind(d.utterance_id, a);
      S(d);
      B("");
      a.src = url.current;
      await a.play().catch(() => {
        if (request.current === r) B("Press play");
      });
    } catch (e) {
      if (!r.signal.aborted) B(String(e));
    } finally {
      if (request.current === r) Q(false);
    }
  }
  function sync() {
    if (sheet) {
      speech.attach(sheet);
      speech.bind(sheet.utterance_id, sound.current!);
    }
  }
  const labels = {
    head: "Head motion",
    offset: "Offset (ms)",
    intensity: "Intensity",
    jaw: "Jaw",
    compression: "Lip pressure",
    coarticulation: "Coarticulation",
    anticipation: "Anticipation",
    release: "Release",
  };
  return (
    <details
      className="lab"
      data-help="Ouvre les outils de synthèse et de synchronisation labiale."
      onToggle={(e) => {
        if (!e.currentTarget.open) stop();
      }}
    >
      <summary data-help="Ouvre les outils de synthèse et de synchronisation labiale.">
        Lip Sync Lab
      </summary>
      <section>
        <textarea
          aria-label="Spoken text"
          data-help="Saisis le texte que l’avatar doit prononcer."
          value={text}
          onChange={(e) => T(e.target.value)}
          maxLength={650}
        />
        <div className="row3">
          <select
            aria-label="Language"
            data-help="Choisit la langue de la parole à générer."
            value={lang}
            onChange={(e) => L(e.target.value)}
          >
            <option value="fr">FR</option>
            <option value="en">EN</option>
            <option value="ru">RU β</option>
          </select>
          <select
            aria-label="TTS voice"
            data-help="Choisit la voix utilisée pour la synthèse."
            value={voice}
            onChange={(e) => {
              V(e.target.value);
              localStorage.setItem("speaker:" + id, e.target.value);
            }}
          >
            {choices.voices.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
          <select
            aria-label="Voice style"
            data-help="Choisit le style émotionnel de la voix."
            value={mood}
            onChange={(e) => M(e.target.value)}
          >
            {choices.styles.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </div>
        <div className="row3">
          <button
            className="generate"
            data-help="Génère un WAV et synchronise les mouvements des lèvres."
            disabled={busy || !text}
            onClick={() => generate(false)}
          >
            Generate WAV
          </button>
          <button data-help="Arrête la génération, la lecture et les mouvements de parole." onClick={stop}>
            Stop
          </button>
        </div>
        <details data-help="Ouvre l’alignement d’un fichier WAV déjà enregistré.">
          <summary data-help="Ouvre l’alignement d’un fichier WAV déjà enregistré.">
            Align an existing WAV
          </summary>
          <input
            type="file"
            ref={file}
            accept="audio/wav,.wav"
            data-help="Choisis le fichier WAV à aligner sur le texte."
          />
          <button
            data-help="Aligne le texte sur le WAV choisi et pilote les lèvres."
            disabled={busy}
            onClick={() => generate(true)}
          >
            Align transcript
          </button>
        </details>
        <small>{status}</small>
        <audio
          ref={sound}
          controls
          data-help="Lit la parole générée et déplace l’avatar en temps réel."
          hidden={!sheet}
          onPlay={() => {
            sync();
            B("");
            setPose((p) => ({ ...p, state: "speaking" }));
          }}
          onSeeked={sync}
          onPause={() => setPose((p) => ({ ...p, state: "idle" }))}
          onEnded={() => speech.stop()}
        />
        {sheet && (
          <>
            <div className="reading">
              <select
                aria-label="Playback speed"
                data-help="Choisit la vitesse de lecture de la parole."
                defaultValue="1"
                onChange={(e) => {
                  sound.current!.playbackRate = Number(e.target.value);
                }}
              >
                {[0.5, 0.75, 1, 1.25, 1.5].map((x) => (
                  <option key={x} value={x}>
                    {x}×
                  </option>
                ))}
              </select>
              <a
                href={sheet.audio_url}
                download
                data-help="Télécharge le fichier WAV généré."
              >
                WAV ↓
              </a>
              <a
                href={sheet.timeline_url}
                download
                data-help="Télécharge la chronologie JSON des visèmes."
              >
                JSON ↓
              </a>
            </div>
            <output ref={out} />
            <div className="roll">
              <div
                className="tracks"
                data-help="Clique sur la piste pour déplacer la lecture à un instant précis."
                style={{ width: Math.max(270, sheet.duration * 310) }}
                onClick={(e) => {
                  const box = e.currentTarget.getBoundingClientRect();
                  sound.current!.currentTime =
                    (sheet.duration * (e.clientX - box.left)) / box.width;
                }}
              >
                <svg viewBox="0 0 300 60" preserveAspectRatio="none">
                  {sheet.waveform.map((v, i) => (
                    <path
                      key={i}
                      d={`M${i} ${30 - v * 30}v${60 * v}`}
                      stroke="#96ddcd"
                    />
                  ))}
                </svg>
                {[
                  sheet.words.map((x) => ({ ...x, label: x.text })),
                  sheet.phonemes.map((x) => ({
                    ...x,
                    label: x.symbol,
                    title: x.confidence.toFixed(2),
                  })),
                  sheet.visemes.map((x) => ({ ...x, label: x.family })),
                ].map((arr, i) => (
                  <div className="lane" key={i}>
                    {arr.map((x, j) => (
                      <span
                        key={j}
                        title={x.label + ("title" in x ? " · " + x.title : "")}
                        style={{
                          left: (x.start * 100) / sheet.duration + "%",
                          width:
                            ((x.end - x.start) * 100) / sheet.duration + "%",
                        }}
                      >
                        {x.label}
                      </span>
                    ))}
                  </div>
                ))}
                <div className="needle" ref={cursor} />
              </div>
            </div>
            <p>{sheet.spoken_text}</p>
            <small>
              CTC {sheet.confidence.toFixed(2)} · {sheet.duration.toFixed(2)} s
              · TTS {Math.round(sheet.tts_ms)} ms · Alignment{" "}
              {Math.round(sheet.align_ms)} ms {sheet.cached ? "(cache)" : ""}
            </small>
          </>
        )}
        <details data-help="Ouvre les réglages de synchronisation enregistrés pour cet avatar.">
          <summary data-help="Ouvre les réglages de synchronisation enregistrés pour cet avatar.">
            Calibration · saved per avatar
          </summary>
          {(Object.keys(labels) as (keyof typeof labels)[]).map((k) => (
            <label
              key={k}
              data-help={`Ajuste le paramètre « ${labels[k]} » de la synchronisation.`}
            >
              {labels[k]} {settings[k]}
              <input
                type="range"
                data-help={`Ajuste le paramètre « ${labels[k]} » de la synchronisation.`}
                min={k === "offset" ? -350 : k === "head" ? 0 : 0.15}
                max={k === "offset" ? 350 : 1.75}
                step={k === "offset" ? 5 : 0.05}
                value={settings[k]}
                onChange={(e) => {
                  const x = { ...settings, [k]: +e.target.value };
                  C(x);
                  speech.settings = x;
                  localStorage.setItem("speech:" + id, JSON.stringify(x));
                }}
              />
            </label>
          ))}
          <button
            data-help="Rétablit les paramètres de synchronisation par défaut."
            onClick={() => {
              localStorage.removeItem("speech:" + id);
              configure(id);
              C(calibration);
            }}
          >
            Reset
          </button>
        </details>
      </section>
    </details>
  );
}