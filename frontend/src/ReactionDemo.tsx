import { useEffect, useRef, useState } from "react";
import { Motion, initial, conversation, smooth, type Weights } from "./motion";
import { faces, gestures, faceContexts, gestureContexts } from "./expressions";
import {
  natural,
  temperaments,
  type Temperament,
  maxGain,
  gestureDuration,
  paired,
  mix,
  type Reactions,
} from "./reactions";
import { speechCornerGain } from "./speech";
import { TemperamentSelect } from "./TemperamentSelect";
import { ReactionDebug } from "./ReactionDebug";
import { readScore, sampleScore, type Score } from "./expressionScore";
import { studies } from "./expressionStudies";
// Fixtures live in this lazy demo only. Never loaded by the microphone path.
type Cue = [
  ms: number,
  line: string,
  face: string,
  gesture: string,
  strength: number,
  reason?: string,
  labels?: string[],
  nuance?: string,
];
// A single uninterrupted turn. Feed the same decisions as the live listener:
// pauses alone must not trigger nods, especially during the setback.
const listening: Cue[] = [
  [0, "Tu sais…", "attentive", "none", 0],
  [800, "Hier, je suis parti…", "attentive", "none", 0.23, "incomplete"],
  [1400, "Je suis parti en balade…", "attentive", "none", 0.25, "neutral fact"],
  [2200, "Au bord du lac.", "attentive", "none", 0.26, "neutral fact"],
  [3400, "Et là…", "attentive", "none", 0.28, "incomplete"],
  [
    4800,
    "Tu devines ce que j’ai vu ?",
    "curious",
    "none",
    0.48,
    "confirmed question",
  ],
  [6200, "Un petit chien, tout seul…", "attentive", "none", 0.31, "incomplete"],
  [
    8000,
    "Il tremblait de froid.",
    "concerned",
    "head_tilt",
    0.55,
    "confirmed current clause",
  ],
  [9400, "Il avait l’air perdu…", "concerned", "none", 0.51, "current clause"],
  [11000, "Et puis, derrière moi…", "attentive", "none", 0.26, "incomplete"],
  [
    12200,
    "Sa maîtresse est arrivée !",
    "relieved",
    "slow_blink",
    0.54,
    "confirmed resolution",
  ],
  [13600, "Il a couru vers elle…", "relieved", "none", 0.38, "resolution"],
  [15000, "Et là…", "attentive", "none", 0.24, "incomplete"],
  [
    16600,
    "Il sautait de joie !",
    "happy",
    "none",
    0.57,
    "confirmed current clause",
  ],
  [18200, "Ça m’a touché.", "happy", "none", 0.36, "current clause"],
  [19400, "…", "attentive", "none", 0.18, "incomplete"],
];
// Short captions for a local Horizon run. Preserve tentative windows before
// confirmations: this fixture tests the listener, not a pre-animated face.
const nuances: Cue[] = [
  [0, "…", "attentive", "none", 0],
  [
    600,
    "Tu as entendu ce bruit ?",
    "curious",
    "none",
    0.19,
    "tentative question",
    ["curiosity"],
  ],
  [
    1200,
    "Tu as entendu ce bruit ?",
    "curious",
    "none",
    0.42,
    "confirmed question",
    ["curiosity"],
  ],
  [
    2800,
    "J’ai peur…",
    "concerned",
    "none",
    0.19,
    "tentative current clause",
    ["fear"],
  ],
  [
    3400,
    "Il y a quelqu’un dans la maison !",
    "concerned",
    "head_tilt",
    0.52,
    "confirmed current clause",
    ["fear"],
    "compassion",
  ],
  [5000, "Ouf…", "concerned", "none", 0.19, "tentative resolution"],
  [
    5600,
    "C’était le chat, tout va bien !",
    "relieved",
    "slow_blink",
    0.48,
    "confirmed resolution",
  ],
  [
    7200,
    "Le lait était pourri…",
    "concerned",
    "none",
    0.19,
    "tentative current clause",
    ["disgust"],
  ],
  [
    7800,
    "Ça sent atrocement mauvais !",
    "concerned",
    "head_tilt",
    0.52,
    "confirmed current clause",
    ["disgust"],
  ],
  [
    9400,
    "Quelle honte !",
    "concerned",
    "none",
    0.52,
    "current clause",
    ["embarrassment"],
  ],
  [
    11600,
    "Je t’ai organisé…",
    "concerned",
    "none",
    0.19,
    "tentative current clause",
    ["surprise", "excitement"],
  ],
  [
    12200,
    "Une fête surprise !",
    "happy",
    "none",
    0.55,
    "confirmed current clause",
    ["surprise", "excitement"],
  ],
  [
    13800,
    "Le chien a mangé le gâteau !",
    "happy",
    "none",
    0.55,
    "current clause",
    ["amusement"],
    "amused",
  ],
  [
    16000,
    "Ils refusent de te rembourser…",
    "concerned",
    "none",
    0.19,
    "tentative current clause",
    ["annoyance"],
  ],
  [
    16600,
    "C’est scandaleux !",
    "concerned",
    "head_tilt",
    0.52,
    "confirmed current clause",
    ["annoyance"],
  ],
  [
    18200,
    "Je suis tellement heureux…",
    "concerned",
    "none",
    0.19,
    "tentative current clause",
    ["joy"],
  ],
  [
    18800,
    "De partir avec toi !",
    "happy",
    "none",
    0.55,
    "confirmed current clause",
    ["joy"],
  ],
];
// Repeat the very same three messages, not three different intensities.
const variations: Cue[] = [[0, "…", "attentive", "none", 0]];
for (const start of [400, 7000, 13600]) {
  variations.push(
    [
      start,
      "Tout va bien !",
      "relieved",
      "slow_blink",
      0.48,
      "confirmed resolution",
    ],
    [
      start + 2200,
      "Quelle honte !",
      "concerned",
      "none",
      0.52,
      "current clause",
      ["embarrassment"],
    ],
    [
      start + 4400,
      "Le chien a mangé le gâteau !",
      "happy",
      "none",
      0.55,
      "current clause",
      ["amusement"],
      "amused",
    ],
  );
}
// Timed Horizon decisions: the endings share the same unfinished lead-in.
const continuity: Cue[] = [];
for (const start of [0, 10000]) {
  continuity.push(
    [start, "…", "attentive", "none", 0],
    [
      start + 600,
      "Mon chat…",
      "concerned",
      "none",
      0.19,
      "tentative current clause",
      ["sadness", "grief"],
    ],
    [
      start + 1200,
      "Mon chat était gravement malade.",
      "concerned",
      "head_tilt",
      0.52,
      "confirmed current clause",
      ["sadness", "grief"],
      "compassion",
    ],
    [
      start + 2400,
      "Le vétérinaire vient de me dire…",
      "concerned",
      "none",
      0.18,
      "incomplete",
      ["neutral"],
    ],
  );
  if (!start)
    continuity.push(
      [
        4800,
        "… qu’il est guéri…",
        "concerned",
        "none",
        0.19,
        "tentative resolution",
        ["neutral"],
      ],
      [
        5400,
        "… qu’il est guéri !",
        "relieved",
        "slow_blink",
        0.48,
        "confirmed resolution",
        ["neutral"],
      ],
    );
  else
    continuity.push([
      start + 4800,
      "… qu’il ne pourra pas le sauver.",
      "concerned",
      "none",
      0.52,
      "current clause",
      ["neutral", "disapproval"],
    ]);
  continuity.push([
    start + 7200,
    "Au fait, le courrier est sur la table.",
    "attentive",
    "none",
    0.18,
    "new topic",
    ["neutral"],
  ]);
}
// Three independent Horizon readings. Notice the label order in the
// two amused readings: dominant amusement vs a smile with a hint of it.
const contrasts: Cue[] = [
  [0, "…", "attentive", "none", 0],
  [
    600,
    "Je suis mort de rire !",
    "attentive",
    "none",
    0.19,
    "tentative current clause",
    ["amusement", "joy"],
  ],
  [
    1200,
    "Je suis mort de rire !",
    "happy",
    "none",
    0.55,
    "confirmed current clause",
    ["amusement", "joy"],
    "amused",
  ],
  [
    4600,
    "Je suis tellement confus !",
    "concerned",
    "none",
    0.19,
    "tentative current clause",
    ["confusion"],
  ],
  [
    5200,
    "Je suis tellement confus !",
    "concerned",
    "head_tilt",
    0.52,
    "confirmed current clause",
    ["confusion"],
  ],
  [
    8600,
    "Ça me fait rire !",
    "attentive",
    "none",
    0.19,
    "tentative current clause",
    ["joy", "amusement"],
  ],
  [
    9200,
    "Ça me fait rire !",
    "happy",
    "none",
    0.55,
    "confirmed current clause",
    ["joy", "amusement"],
    "amused",
  ],
];
// Three mic turns. The final pass is a separate Horizon decision, not a
// second PCM window. Silence is simulated; there is no assistant playback.
const turnLength = 8400;
const afterglow: Cue[] = [
  [
    600,
    "Tu connais mon chien ?",
    "curious",
    "none",
    0.19,
    "tentative question",
    ["curiosity", "neutral"],
  ],
  [
    1200,
    "Tu connais mon chien ?",
    "curious",
    "none",
    0.42,
    "confirmed question",
    ["curiosity", "neutral"],
  ],
  [
    2400,
    "Il a mangé mon gâteau.",
    "attentive",
    "none",
    0.18,
    "neutral fact",
    ["neutral"],
  ],
  [
    4800,
    "Je suis mort de rire !",
    "attentive",
    "none",
    0.19,
    "tentative current clause",
    ["amusement", "joy"],
  ],
  [
    5400,
    "Je suis mort de rire !",
    "happy",
    "none",
    0.55,
    "confirmed current clause",
    ["amusement", "joy"],
    "amused",
  ],
  [
    6360,
    "…",
    "happy",
    "none",
    0.55,
    "current clause",
    ["amusement", "joy"],
    "amused",
  ],
  [
    9000,
    "Mais le gâteau était au chocolat.",
    "attentive",
    "none",
    0.18,
    "neutral fact",
    ["neutral"],
  ],
  [
    10800,
    "Le chien est malade.",
    "concerned",
    "none",
    0.19,
    "tentative current clause",
    ["neutral", "sadness"],
  ],
  [
    11400,
    "Le chien est malade.",
    "concerned",
    "head_tilt",
    0.52,
    "confirmed current clause",
    ["neutral", "sadness"],
    "compassion",
  ],
  [
    13200,
    "Je suis très inquiet pour lui.",
    "concerned",
    "none",
    0.52,
    "current clause",
    ["caring", "nervousness"],
    "compassion",
  ],
  [
    14760,
    "…",
    "concerned",
    "none",
    0.52,
    "current clause",
    ["caring", "nervousness"],
    "compassion",
  ],
  [
    17400,
    "Mon chien était gravement malade.",
    "concerned",
    "none",
    0.19,
    "tentative current clause",
    ["sadness", "grief"],
  ],
  [
    18000,
    "Mon chien était gravement malade.",
    "concerned",
    "head_tilt",
    0.52,
    "confirmed current clause",
    ["sadness", "grief"],
    "compassion",
  ],
  [
    19200,
    "Le vétérinaire vient de me dire…",
    "concerned",
    "none",
    0.18,
    "incomplete",
    ["neutral"],
  ],
  [
    21600,
    "… qu’il est guéri !",
    "concerned",
    "none",
    0.19,
    "tentative resolution",
    ["neutral"],
  ],
  [
    22200,
    "… qu’il est guéri !",
    "relieved",
    "slow_blink",
    0.48,
    "confirmed resolution",
    ["neutral"],
  ],
  [23160, "…", "relieved", "none", 0.48, "resolution", ["neutral"]],
];
// Hand-authored decisions, not a recording. The same controller handles
// confirmed input, deliberation and the six audio-clock accents below.
const reply: Cue[] = [
  [8000, "Alors, si je récapitule…", "thoughtful", "none", 0.53],
  [10000, "Tu as le premier rôle !", "surprised", "none", 0.66],
  [12000, "Ouf, enfin la fin du suspense !", "relieved", "none", 0.59],
  [14000, "Je suis impressionnée.", "admiring", "none", 0.68],
  [
    16000,
    "Et moi qui avais préparé un lot de consolation !",
    "amused",
    "none",
    0.65,
  ],
  [18000, "C’est quand, la première ?", "curious", "none", 0.58],
];
const delivery: Cue[] = [
  [0, "…", "attentive", "none", 0],
  [
    600,
    "J’étais très anxieuse.",
    "concerned",
    "none",
    0.52,
    "confirmed current clause",
    ["nervousness"],
  ],
  [
    2400,
    "Ils m’ont donné le premier rôle !",
    "happy",
    "none",
    0.55,
    "confirmed current clause",
    ["excitement"],
  ],
  [
    4400,
    "Merci d’avoir cru en moi.",
    "happy",
    "none",
    0.55,
    "confirmed current clause",
    ["gratitude"],
  ],
  [
    5600,
    "Merci d’avoir cru en moi.",
    "happy",
    "none",
    0.55,
    "current clause",
    ["gratitude"],
  ],
  [6360, "…", "happy", "none", 0.55, "current clause", ["gratitude"]],
  ...reply,
];
// Confirmed French Horizon readings followed by a directed silent reply.
const connectionReply: Cue[] = [
  [8000, "Je suis déçue pour elle aussi.", "disappointed", "none", 0.49],
  [10000, "Tu l’as vue aller jusqu’au bout.", "thoughtful", "none", 0.46],
  [12000, "Tu peux être fier d’elle.", "proud", "none", 0.62],
  [14000, "Et tu sais quoi ?", "curious", "none", 0.42],
  [16000, "Ça se sent, combien tu l’aimes.", "tender", "none", 0.51],
  [18000, "Tu le lui as dit ?", "curious", "none", 0.42],
];
const connection: Cue[] = [
  [0, "…", "attentive", "none", 0],
  [
    600,
    "Je suis déçu du résultat.",
    "concerned",
    "head_tilt",
    0.52,
    "confirmed current clause",
    ["disappointment"],
  ],
  [
    2400,
    "Je suis tellement fier de ma fille !",
    "happy",
    "none",
    0.55,
    "confirmed current clause",
    ["pride"],
  ],
  [
    4400,
    "Je l’aime de tout mon cœur.",
    "happy",
    "none",
    0.55,
    "confirmed current clause",
    ["love"],
  ],
  ...connectionReply,
];
const mixedReply: Cue[] = [
  [10400, "J’hésite à te le dire.", "hesitant", "none", 0.49],
  [12000, "Mais ça me fait rire !", "amused", "none", 0.61],
  [13600, "J’ai eu peur pour toi.", "concerned", "none", 0.52],
  [15200, "Ouf, tu n’as rien.", "relieved", "none", 0.54],
  [16800, "Je comprends ton envie.", "compassion", "none", 0.52],
  [18400, "J’hésite encore un peu.", "hesitant", "none", 0.49],
];
const mixed: Cue[] = [
  [0, "…", "attentive", "none", 0],
  [
    600,
    "Quelle honte, j’ai rougi !",
    "concerned",
    "head_tilt",
    0.52,
    "current clause",
    ["embarrassment", "sadness", "remorse"],
    "compassion",
  ],
  [
    1800,
    "Je suis mort de…",
    "concerned",
    "none",
    0.19,
    "tentative current clause",
    ["amusement", "joy"],
  ],
  [
    2400,
    "Je suis mort de rire !",
    "happy",
    "none",
    0.55,
    "confirmed current clause",
    ["amusement", "joy"],
    "amused",
  ],
  [
    4400,
    "Quel soulagement, j’avais tellement peur !",
    "relieved",
    "slow_blink",
    0.48,
    "confirmed resolution",
    ["fear"],
  ],
  [
    6600,
    "Je me fais du souci pour toi.",
    "concerned",
    "head_tilt",
    0.52,
    "current clause",
    ["caring"],
    "compassion",
  ],
  [
    7800,
    "C’est une mauvaise idée.",
    "concerned",
    "none",
    0.52,
    "current clause",
    ["disapproval"],
  ],
  ...mixedReply,
];
// Matched takes: the last observation is confirmed at mic stop, then the
// exact same question plays on the same clock, without a second gesture.
const followUp: Cue[] = [
  [6600, "Et toi, comment tu le vis ?", "curious", "none", 0.42],
];
function questionStudy(line: string, attitude: string, label: string): Cue[] {
  return [
    [0, "…", "attentive", "none", 0],
    [1400, "On vient de m’appeler…", "attentive", "none", 0.2, "incomplete"],
    [5000, line, attitude, "none", 0.58, "confirmed current clause", [label]],
    [6200, line, attitude, "none", 0.58, "current clause", [label]],
    ...followUp,
  ];
}
const askWorry = questionStudy(
  "Je m’inquiète pour elle.",
  "concerned",
  "caring",
);
const askJoy = questionStudy(
  "Je suis tellement heureux pour elle !",
  "happy",
  "joy",
);
const thanksReply: Cue[] = [
  [6600, "Merci beaucoup, à toi aussi.", "restrained", "none", 0.53],
];
const thanksLine = "Merci d’avoir cru en moi.";
const thanks: Cue[] = [
  [0, "…", "attentive", "none", 0],
  [
    4200,
    thanksLine,
    "attentive",
    "none",
    0.19,
    "tentative current clause",
    ["gratitude"],
  ],
  [
    5000,
    thanksLine,
    "happy",
    "none",
    0.55,
    "confirmed current clause",
    ["gratitude"],
  ],
  [6200, thanksLine, "happy", "none", 0.55, "current clause", ["gratitude"]],
  ...thanksReply,
];
const replies = new Map([
  [askWorry, followUp],
  [askJoy, followUp],
  [thanks, thanksReply],
  [mixed, mixedReply],
  [connection, connectionReply],
  [delivery, reply],
]);
const listeningLoops = new Map([
  ["thanks", thanks],
  ["ask-worry", askWorry],
  ["ask-joy", askJoy],
  ["mixed", mixed],
  ["delivery", delivery],
  ["connection", connection],
  ["afterglow", afterglow],
  ["contrasts", contrasts],
  ["listening", listening],
  ["nuances", nuances],
  ["variations", variations],
  ["continuity", continuity],
]);
const story: Cue[] = [
  [0, "…", "attentive", "none", 0],
  [800, "Hier, j’ai voulu…", "attentive", "none", 0.25],
  [2400, "Hier, j’ai voulu réparer mon ordinateur…", "attentive", "none", 0.28],
  [4600, "Et là, j’ai fait une…", "attentive", "none", 0.26],
  [5400, "Et là, j’ai fait une sacrée bêtise…", "concerned", "head_tilt", 0.38],
  [6600, "J’ai effacé…", "concerned", "none", 0.44],
  [7400, "J’ai effacé tout mon disque dur…", "concerned", "recoil", 0.7],
  [9200, "Heureusement…", "relieved", "slow_blink", 0.35],
  [10000, "Heureusement, j’avais une sauvegarde…", "relieved", "none", 0.55],
  [11400, "Et j’ai tout ré…", "relieved", "none", 0.45],
  [12000, "Et j’ai tout récupéré…", "happy", "none", 0.51],
  [13000, "Et j’ai tout récupéré, absolument tout.", "happy", "none", 0.58],
  [14200, "…", "attentive", "none", 0],
  [15800, "Ouf, tu as eu chaud.", "relieved", "none", 0.52],
  [17200, "On vérifie la sauvegarde ensemble ?", "curious", "none", 0.48],
];
function seed() {
  let n = 1729;
  return () => (n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 4294967296;
}
export default function ReactionDemo({
  rx,
  id,
  name,
}: {
  rx: Reactions;
  id: string;
  name: string;
}) {
  const [item, select] = useState(() => {
      const study = new URLSearchParams(location.search).get("study");
      if (study && listeningLoops.has(study)) return study;
      return study && Object.hasOwn(studies, study)
        ? "score:" + study
        : "listening";
    }),
    [custom, setCustom] = useState<Score>(),
    [articulate, setArticulate] = useState(true),
    [invalid, setInvalid] = useState(false),
    [slow, halfSpeed] = useState(false),
    [old, legacy] = useState(false),
    [temperament, setTemperament] = useState<Temperament>(() => {
      const style = new URLSearchParams(location.search).get("temperament");
      return style && Object.hasOwn(temperaments, style)
        ? (style as Temperament)
        : "balanced";
    }),
    [playing, run] = useState(true),
    [intensity, level] = useState(1);
  const time = useRef(0),
    shown = useRef<Weights>({}),
    previous = useRef(item),
    panel = useRef<HTMLElement>(null),
    bar = useRef<HTMLInputElement>(null),
    caption = useRef<HTMLSpanElement>(null);
  const loop = listeningLoops.has(item);
  const recorded = loop && item !== "listening";
  const score =
    item === "score:custom"
      ? custom
      : item.startsWith("score:")
        ? studies[item.slice(6)].score
        : undefined;
  const fileInput = useRef<HTMLInputElement>(null);
  const sequence =
    listeningLoops.get(item) ?? (item === "story" ? story : null);
  const turns = sequence === afterglow;
  const response = sequence && replies.get(sequence);
  const replyAt = response?.[0][0] ?? 8000;
  const thinkAt = sequence === mixed ? 9400 : 6000;
  const length =
    score?.length ??
    (response === followUp || response === thanksReply
      ? 9000
      : turns
        ? 3 * turnLength
        : item === "contrasts"
          ? 12000
          : loop
            ? 20000
            : sequence
              ? 19600
              : 2200);
  // Share Stage's camera-fit area even though this route never mounts Talk.
  useEffect(() => {
    const controls = panel.current!;
    const player = controls.closest<HTMLElement>("main.player")!;
    const observer = new ResizeObserver(() => {
      player.style.setProperty(
        "--simulation-height",
        `${controls.offsetHeight}px`,
      );
    });
    observer.observe(controls);
    return () => {
      observer.disconnect();
      player.style.removeProperty("--simulation-height");
    };
  }, []);
  useEffect(() => {
    let motion: Motion,
      step = -20,
      names = "",
      phase = "",
      last = performance.now(),
      cache: Weights = {},
      opening: Weights = {},
      rng = seed();
    // Blend only catalogue selections. Time seeks, A/B and freeze remain
    // exact; rapid selections start from the last displayed composition.
    const from =
      !old && item !== previous.current && item.startsWith("face:")
        ? { ...shown.current }
        : null;
    previous.current = item;
    const selectedAt = last;
    const listen = conversation(initial, "listening", true),
      think = conversation(initial, "thinking"),
      speak = conversation(initial, "speaking");
    const clock = { currentTime: 0, ended: false };
    const reset = () => {
      rng = seed();
      motion = new Motion(seed());
      rx.setRandom(seed());
      rx.arm();
      rx.begin(1);
      step = -20;
    };
    reset();
    rx.temperament = loop ? temperament : "balanced";
    rx.settings = {
      ...natural,
      enabled: !old,
      listen: intensity,
      speak: intensity,
    };
    const engine = loop ? "Horizon simulation" : "simulation";
    rx.engine = engine;
    rx.server = true;
    rx.demo = (x, y, head) => {
      const now = performance.now();
      if (playing) {
        const next =
          time.current + Math.min(100, now - last) * (score && slow ? 0.5 : 1);
        time.current = loop || score ? next % length : Math.min(length, next);
      }
      last = now;
      if (step > time.current) reset();
      while (step + 20 <= time.current) {
        step += 20;
        const t = step,
          storyMode = item === "story";
        if (score) {
          const base = motion.sample(listen, t, x, y, undefined, head, true);
          const { pose, layers } = sampleScore(
            score,
            t,
            base,
            old ? 0 : intensity,
            head,
            articulate,
          );
          cache = pose;
          rx.attitude = layers[0]?.[0] ?? "attentive";
          rx.strength = layers[0]?.[1] ?? 0;
          rx.secondary = layers[1]?.[0] ?? "";
          names =
            layers
              .filter(([, v]) => v > 0.04)
              .slice(0, 3)
              .map(([name]) => name.replaceAll("_", " "))
              .join(" + ") || "rest";
          if (!t) opening = { ...cache };
          if (t > length - 300) {
            const blended = {};
            mix(cache, opening, smooth(1 - (length - t) / 300), blended);
            cache = blended;
          }
          continue;
        }
        const event = sequence?.find((e) => e[0] === t);
        const local = turns ? t % turnLength : t;
        if (turns && t && !local) {
          rx.arm();
          rx.begin(1 + t / turnLength);
        }
        const answering = response && t >= replyAt;
        const thinking = (turns || response) && local >= thinkAt && !answering;
        if (loop)
          phase = answering ? "Speaking" : thinking ? "Thinking" : "Listening";
        if ((thinking && local === thinkAt) || (storyMode && t === 14200))
          rx.finish(t);
        if (storyMode && t === 15800)
          rx.play(
            {
              utterance_id: "simulation",
              turn: 1,
              segment: 0,
              attitude: "relieved",
              intensity: 0.52,
              accents: [
                { start: 0, end: 1.35, attitude: "relieved", intensity: 0.52 },
                { start: 1.4, end: 3.75, attitude: "curious", intensity: 0.48 },
              ],
            },
            clock,
          );
        clock.currentTime = (t - (answering ? replyAt : 15800)) / 1000;
        if (answering) {
          if (t === replyAt)
            rx.play(
              {
                utterance_id: item,
                turn: 1,
                segment: 0,
                attitude: response[0][2],
                intensity: response[0][4],
                accents: response.map(([ms, , attitude, , strength], i) => ({
                  start: (ms - replyAt) / 1000,
                  end:
                    ((response[i + 1]?.[0] ?? length) - replyAt - 140) / 1000,
                  attitude,
                  intensity: strength,
                })),
              },
              clock,
            );
          cache = motion.sample(speak, t, x, y, undefined, head, !old);
          rx.apply(cache, speak, t, head);
          // Silent demo: REST attenuation only. Do not invent visemes.
          for (const key in cache)
            if (key.startsWith("lip_corner")) cache[key] *= speechCornerGain;
        } else {
          if (loop && !thinking) {
            const pause =
              item === "listening" &&
              [2200, 4800, 8000, 12200, 16600].some(
                (p) => t > p && t < p + 480,
              );
            rx.level(pause ? 0 : 0.04 + 0.03 * rng(), t);
          } else if (storyMode && t < 14200)
            rx.level(
              t > 13000 ||
                [2400, 5400, 7400, 10000].some((p) => t > p && t < p + 300)
                ? 0
                : 0.04 + 0.03 * rng(),
              t,
            );
          if (!thinking && local && local % 200 === 0) rx.sent(6400, true, t);
          if (
            (event && t > 0 && (loop || t < 14200)) ||
            (!sequence && t === 600)
          ) {
            const [family, key] = item.split(":");
            if (!sequence)
              for (let j = 3; j >= 0; j--) rx.level(0.03, t - 20 * j);
            rx.receive(
              {
                turn: rx.turn,
                revision: thinking ? 1 : local,
                phase: thinking ? "thinking" : "listening",
                audio_end: thinking ? 0 : local / 1000,
                attitude: event?.[2] ?? (family === "face" ? key : "attentive"),
                gesture: event?.[3] ?? (family === "gesture" ? key : "none"),
                intensity: event?.[4] ?? (family === "face" ? 0.62 : 0),
                reason: event?.[5],
                labels: event?.[6],
                nuance: event?.[7],
                attack_ms: 190,
                hold_ms: recorded ? 800 : 1000,
                release_ms: recorded ? 560 : 660,
                ttl_ms: 900,
                engine,
              },
              t,
            );
          }
          const pose = thinking
            ? think
            : !storyMode || t < 14200
              ? listen
              : t < 15800
                ? think
                : speak;
          cache = motion.sample(pose, t, x, y, undefined, head, !old);
          rx.apply(cache, pose, t, head);
        }
        if (loop && t === 0) opening = { ...cache };
        if (loop && t > length - 460) {
          const blended = {};
          mix(cache, opening, smooth(1 - (length - t) / 460), blended);
          cache = blended;
        }
      }
      if (bar.current) bar.current.value = String(step);
      if (caption.current) {
        const line = sequence?.filter((e) => e[0] <= step).at(-1);
        const pause =
          phase === "Thinking" || (turns && step % turnLength < 600);
        const text = score
          ? `${(step / 1000).toFixed(2)} s · ${names}`
          : (loop ? phase + " · " : "") +
            (step / 1000).toFixed(2) +
            " s · " +
            (pause ? "…" : (line?.[1] ?? item.split(":")[1])) +
            " · " +
            (old ? "Historical" : rx.attitude);
        if (caption.current.textContent !== text)
          caption.current.textContent = text;
      }
      if (playing && !loop && !score && step >= length) run(false);
      if (from && now - selectedAt < 330 && time.current === 900) {
        mix(from, cache, smooth((now - selectedAt) / 330), shown.current);
        return { ...shown.current };
      }
      shown.current = cache;
      return { ...cache };
    };
    return () => {
      rx.demo = undefined;
      rx.setRandom(Math.random);
      rx.clear();
    };
  }, [
    item,
    old,
    playing,
    rx,
    intensity,
    temperament,
    length,
    loop,
    sequence,
    score,
    slow,
    articulate,
  ]);
  return (
    <section
      ref={panel}
      className="simulation"
      data-help="Choisissez une étude de réaction et contrôlez sa lecture."
      style={{
        position: "absolute",
        bottom: "max(12px,env(safe-area-inset-bottom))",
        left: "50%",
        transform: "translateX(-50%)",
        width: "min(94%,560px)",
        background: "#121d24ec",
        color: "#e4f6ed",
        padding: 12,
        borderRadius: 14,
        display: "grid",
        gap: 7,
        zIndex: 6,
        fontSize: 13,
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          gap: 6,
          alignItems: "center",
        }}
      >
        <strong style={{ overflowWrap: "anywhere" }}>
          Simulation · {name} · No mic / no audio
        </strong>
        <ReactionDebug rx={rx} demo />
      </div>
      <select
        aria-label="Preview"
        data-help="Choisissez la scène ou l’étude de réaction à simuler."
        style={{ minWidth: 0, width: "100%" }}
        value={item}
        onChange={(e) => {
          const [family, key] = e.target.value.split(":");
          const autoplay = listeningLoops.has(family) || family === "score";
          time.current =
            family === "story" || autoplay
              ? 0
              : family === "face"
                ? 900
                : 600 + gestureDuration(key) * (paired(key) ? 0.25 : 0.5);
          select(e.target.value);
          setInvalid(false);
          run(autoplay);
        }}
      >
        <option value="listening">Listening · 20 s loop</option>
        <option value="ask-worry">Dialogue · Same question after worry</option>
        <option value="ask-joy">Dialogue · Same question after joy</option>
        <option value="thanks">Dialogue · Giving and receiving thanks</option>
        <option value="delivery">Dialogue · From listening to speaking</option>
        <option value="mixed">Dialogue · Mixed feelings</option>
        <option value="connection">Dialogue · Pride and tenderness</option>
        <option value="nuances">Listening · Nine reactions</option>
        <option value="variations">Listening · Three takes</option>
        <option value="afterglow">Listening · After the words</option>
        <option value="contrasts">
          Listening · Laugh / puzzled / holding back
        </option>
        <option value="continuity">Listening · Waiting for news</option>
        {Object.entries(studies).map(([key, study]) => (
          <option key={key} value={"score:" + key}>
            Complex · {study.title}
          </option>
        ))}
        {custom && (
          <option value="score:custom">
            Complex · {custom.capture ? "Motion capture" : "Imported"}
          </option>
        )}
        <option value="story">Whisper · story replay</option>
        {Object.keys(faces).map((k) => (
          <option key={k} value={"face:" + k}>
            Face · {k}
          </option>
        ))}
        {Object.keys(gestures)
          .filter((k) => k !== "none")
          .map((k) => (
            <option key={k} value={"gesture:" + k}>
              Gesture · {k}
            </option>
          ))}
      </select>
      <output
        data-help="Suivez ici le temps, la phase et la réaction affichés."
        style={{ minHeight: loop || score ? "2.5em" : undefined }}
      >
        <span ref={caption} />
      </output>
      {score && (
        <div
          data-help="Réglez la vitesse et l’articulation du score importé."
          style={{
            display: "flex",
            flexWrap: "wrap",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <label>
            <input
              type="checkbox"
              data-help="Lisez ce score à demi-vitesse pour examiner les détails."
              checked={slow}
              onChange={(e) => halfSpeed(e.target.checked)}
            />{" "}
            Half speed
          </label>
          {score.capture && (
            <label>
              <input
                type="checkbox"
                data-help="Activez l’articulation de la bouche dans ce score."
                checked={articulate}
                onChange={(e) => setArticulate(e.target.checked)}
              />{" "}
              Articulation
            </label>
          )}
          <button
            data-help="Importez un score JSON de mouvement facial."
            onClick={() => fileInput.current?.click()}
          >
            {invalid ? "Invalid · Retry" : "Load score"}
          </button>
          <input
            ref={fileInput}
            hidden
            type="file"
            data-help="Sélectionnez un fichier JSON de score facial valide."
            accept=".json"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              let next;
              try {
                if (file.size <= 256 * 1024) {
                  next = readScore(JSON.parse(await file.text()));
                  if (!next?.capture && file.size > 16384) next = undefined;
                }
              } catch {
                /* Leave the current study intact. */
              }
              setInvalid(!next);
              if (!next) return;
              time.current = 0;
              setCustom(next);
              setArticulate(true);
              select("score:custom");
              legacy(false);
              run(true);
            }}
          />
        </div>
      )}
      {!sequence && !score && (
        <small>
          {
            (item.startsWith("face:") ? faceContexts : gestureContexts)[
              item.split(":")[1]
            ]
          }
        </small>
      )}
      <input
        aria-label="Time"
        data-help="Déplacez ce curseur pour chercher un instant précis de la simulation."
        type="range"
        ref={bar}
        min={0}
        step={20}
        max={length}
        defaultValue={0}
        onInput={(e) => {
          time.current = +e.currentTarget.value;
          run(false);
        }}
      />
      <div
        data-help="Réglez le tempérament et l’intensité des réactions simulées."
        style={{ display: "flex", alignItems: "center", gap: 8 }}
      >
        {loop && (
          <TemperamentSelect
            value={temperament}
            onChange={setTemperament}
            disabled={old}
          />
        )}
        Intensity
        <input
          aria-label="Intensity"
          data-help="Ajustez l’intensité globale des réactions simulées."
          type="range"
          style={{ flex: 1, minWidth: 0 }}
          disabled={old}
          min={0}
          max={maxGain.listen}
          step={0.05}
          value={intensity}
          onChange={(e) => level(+e.target.value)}
        />
        <span style={{ minWidth: "4ch" }}>{Math.round(intensity * 100)}%</span>
      </div>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <button
          data-help={
            playing
              ? "Mettez la simulation en pause à l’instant courant."
              : "Relancez la simulation à partir de l’instant courant."
          }
          onClick={() => {
            if (time.current >= length) time.current = 0;
            run(!playing);
          }}
        >
          {playing ? "Freeze" : "Play"}
        </button>
        <label>
          <input
            type="checkbox"
            data-help={
              score
                ? "Affichez uniquement la pose de base sans le score importé."
                : "Affichez le comportement historique sans les réactions adaptatives."
            }
            checked={old}
            onChange={(e) => legacy(e.target.checked)}
          />{" "}
          {score ? "Base only" : "Historical"}
        </label>
        <a
          data-help="Revenez au Player conversationnel de cet avatar."
          href={"/player?talk=1&id=" + encodeURIComponent(id)}
        >
          Back to Player
        </a>
      </div>
    </section>
  );
}