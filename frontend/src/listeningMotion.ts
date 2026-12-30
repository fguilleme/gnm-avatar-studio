import { clamp, smooth, type Pose, type Weights } from "./motion.ts";
import type { Temperament } from "./reactions.ts";

// Interpret labels only within the server's chosen attitude. In particular,
// an uncertain observation can still include quite confident raw labels.
const distinctions = new Map([
  ["fear", "afraid"],
  ["disgust", "disgust"],
  ["anger", "controlled_anger"],
  ["annoyance", "frustrated"],
  ["embarrassment", "embarrassed"],
  ["confusion", "confused"],
  ["grief", "sad"],
  ["remorse", "sad"],
  ["disappointment", "compassion"],
]);

export function listeningFace(
  engine: string,
  phase: string,
  reason: string,
  attitude: string,
  intensity: number,
  labels: string[] = [],
) {
  if (
    (phase !== "listening" && phase !== "thinking") ||
    !engine.startsWith("Horizon") ||
    intensity < 0.35 ||
    !["current clause", "linked context", "resolution", "question"].includes(
      reason.replace(/^confirmed /, ""),
    )
  )
    return "";
  if (attitude === "concerned") {
    // These change the meaning of concern. A secondary prediction must
    // not turn caring into hesitation, or bad news into a judgement.
    if (labels[0] === "nervousness") return "hesitant";
    if (labels[0] === "disapproval") return "skeptical";
    if (labels[0] === "disappointment") return "disappointed";
    for (const label of labels) {
      const face = distinctions.get(label);
      if (face) return face;
    }
  }
  if (attitude === "happy") {
    if (labels[0] === "love") return "tender";
    if (labels[0] === "pride") return "proud";
    if (labels.includes("gratitude")) return "restrained";
    if (labels.includes("admiration")) return "admiring";
    if (labels.includes("amusement")) return "amused";
  }
  return attitude === "attentive" ? "" : attitude;
}

type Rhythm = "natural" | "brisk" | "lingering";
const rhythms: Rhythm[] = ["natural", "brisk", "lingering"];

// One small shuffle bag per catalogue face. Keep it across mic rearms, not
// across avatar changes. Only draw on a new reading, never on a paint.
export class ListeningRhythms {
  private history = new Map<string, { last: Rhythm; left: Rhythm[] }>();

  reset() {
    this.history.clear();
  }

  next(face: string, rand: () => number) {
    const prior = this.history.get(face);
    const pool = prior?.left.length ? prior.left : rhythms;
    const choices = pool.filter((v) => v !== prior?.last);
    const last = prior
      ? choices[Math.floor(rand() * choices.length)]
      : "natural";
    this.history.set(face, { last, left: pool.filter((v) => v !== last) });
    return last;
  }
}

export type ListeningBeat = {
  keepContact: boolean;
  shade?: "embarrassed" | "caring" | "worried" | "laugh";
  rhythm: Rhythm;
  face: string;
  start: number;
  side: number;
  spark?: "surprise" | "excitement";
  style: Temperament;
  movement: boolean;
};

// Change only the incoming contribution: the caller's mix already releases
// the previous pose, including any interrupted blink or glance.
export function animateListening(
  pose: Weights,
  target: Weights,
  beat: ListeningBeat,
  now: number,
  at: number,
  attack: number,
  u: number,
) {
  const { face, side, movement } = beat;
  const surprise = beat.spark === "surprise";
  const eager = beat.spark === "excitement";
  // Only a confirmed laugh following embarrassment shares the softer
  // smile or the one-sided grin. Keep its own timing for the glance.
  const sharing = movement && beat.shade === "embarrassed";
  const gentle = (beat.spark || sharing) && beat.style === "gentle";
  const reserved = beat.spark && beat.style === "reserved";
  const playful = (beat.spark || sharing) && beat.style === "playful";
  const quietLaugh = sharing && beat.style === "reserved";
  const admire = movement && face === "admiring";
  const lingering = beat.rhythm === "lingering";
  const brisk = beat.rhythm === "brisk";
  const age = now - beat.start;
  const ramp = (start: number, duration: number) =>
    smooth(clamp((age - start) / duration));
  // A refinement blends out of the visible pose but never resets the clock.
  const entry = beat.start === at ? 1 : u;
  if (beat.shade === "laugh") {
    // From the observed laugh: chin rises before the lids close, then
    // rebounds under a second, smaller release of the jaw. No speech poses.
    const tempo = brisk ? 0.82 : lingering ? 1.1 : 1;
    const size =
      beat.style === "gentle" ? 0.66 : beat.style === "playful" ? 1.14 : 1;
    const rise = (start: number, duration: number) =>
      ramp(start * tempo, duration * tempo);
    const lift = rise(60, 440) * (1 - rise(500, 360));
    const dip = rise(570, 290) * (1 - rise(860, 340));
    const close = rise(230, 240) * (1 - rise(580, 350));
    const release = rise(930, 300);
    const jaw = 1.65 * rise(55, 205) - 0.54 * rise(260, 260) + 0.35 * dip;
    const reveal =
      size * rise(120, 310) * (0.27 + 0.15 * dip) * (1 - rise(960, 240));
    for (const key in target) {
      const delay = key.endsWith(side > 0 ? "_r" : "_l") ? 36 : 0;
      const weight =
        key === "jaw_drop"
          ? size * jaw * (1 - release)
          : key.startsWith("lip_corner")
            ? rise(95 + delay, 280) * (1 - 0.75 * release)
            : rise(110 + delay, 320) * (1 + 0.22 * dip);
      pose[key] += target[key] * (entry * weight - u);
    }
    for (const s of ["l", "r"]) {
      const key = "eyes_closed_" + s;
      pose[key] = (pose[key] || 0) + entry * Math.min(1, size) * 0.96 * close;
      const lip = "upper_lip_raiser_" + s;
      pose[lip] =
        (pose[lip] || 0) + entry * reveal * target["lip_corner_puller_" + s];
    }
    pose.pitch = (pose.pitch || 0) + entry * size * (7.2 * lift - 4.8 * dip);
    return;
  }
  const relief = face === "relieved";
  const worried = movement && beat.shade === "worried";
  const stayClose = worried && beat.style === "gentle";
  const quietRelief = worried && beat.style === "reserved";
  const caring = movement && beat.shade === "caring";
  const reassuring = caring && beat.style === "gentle";
  const shy = face === "embarrassed";
  const amused = face === "amused";
  const alert = face === "afraid";
  // Quiet a laugh without dropping the cheeks. The near corner escapes
  // first while the other side is still trying to keep the lips together.
  const catchAt = brisk ? 326 : lingering ? 590 : 414;
  const catchLaugh = movement && amused ? ramp(catchAt, 192) : 0;
  const escape = ramp(catchAt + 265, 172);
  for (const key in target) {
    const mouth = /^(lip_|jaw_|upper_lip_|chin_|mouth_)/.test(key);
    const cheek = /^(cheek_|lid_tightener_)/.test(key);
    const lag = key.endsWith(side > 0 ? "_r" : "_l")
      ? lingering
        ? 82
        : brisk
          ? 18
          : 36
      : 0;
    let weight = u;
    if (mouth || cheek) {
      const delay = surprise ? 166 : relief ? 98 : alert ? 48 : 70;
      // A held smile reaches the cheeks first. Keep surprise ahead of
      // the lips even in the brisk version.
      const shift = lingering
        ? cheek
          ? 12
          : 118
        : brisk && !surprise
          ? -44
          : 0;
      // Affection reaches the eyes well before a small smile forms.
      const onset =
        face === "tender"
          ? (cheek ? 24 : 242 + shift) + lag
          : delay + lag + shift + (cheek ? 46 : 0);
      weight =
        entry *
        ramp(onset, Math.max(lingering ? 308 : brisk ? 200 : 245, attack));
      if (
        movement &&
        face === "concerned" &&
        key.startsWith("lip_corner_depressor")
      )
        weight *=
          0.8 - 0.46 * ramp((lingering ? 420 : brisk ? 255 : 350) + lag, 340);
      if (key.startsWith("lip_corner_puller"))
        weight *=
          1 -
          (amused ? 0.36 : 0.23) *
            ramp((lingering ? 820 : brisk ? 480 : 620) + lag, 340);
      // Share the news through the eyes first, or let just one corner
      // escape. Delay the existing smile without increasing its peak.
      if (key.startsWith("lip_corner_puller")) {
        if (movement && face === "tender") {
          // Keep the small closed smile through the incline. On a brisk
          // reading the head is already returning, so release in one pass.
          const relax = (lingering ? 810 : brisk ? 490 : 620) + lag;
          weight *= brisk
            ? 1 - 0.57 * ramp(relax, 315)
            : 1 - 0.34 * ramp(relax, 315) - 0.23 * ramp(relax + 460, 300);
        }
        if (gentle) weight *= ramp(214 + lag, 254);
        if (quietLaugh) weight *= ramp(192 + lag, 244);
        if (playful && lag) weight *= 0.32 + 0.68 * ramp(292, 256);
      }
      if (admire && key.startsWith("lip_corner_puller"))
        weight *= ramp((lingering ? 312 : brisk ? 148 : 212) + lag, 216);
      if (worried && key.startsWith("lip_corner_puller")) {
        // Let both corners emerge during a normal nod. Only the reserved
        // smile waits for the eyes to start coming back up.
        const ease = lingering ? 532 : brisk ? 236 : 312;
        weight *=
          quietRelief || lingering || brisk
            ? ramp(ease + (quietRelief ? 146 : 0) + lag, 230)
            : ramp(300 + lag / 2, 144);
      }
      // Let the held smile lead the jaw, not the other way round.
      if (sharing && (gentle || quietLaugh) && key === "jaw_drop")
        weight *= ramp(235, 238);
      if (catchLaugh) {
        if (key === "jaw_drop") weight *= 1 - 0.96 * catchLaugh;
        if (key.startsWith("lip_corner_puller"))
          weight *= 1 - catchLaugh * (0.79 - (lag ? 0.12 : 0.54) * escape);
      }
    } else if (key.includes("brow_")) {
      if (beat.start === at)
        weight = ramp(
          lag / 2,
          attack * (lingering ? 1.15 : brisk ? 0.65 : 0.82),
        );
      weight *=
        1 -
        (alert ? 0.36 : 0.22) * ramp(lingering ? 640 : brisk ? 310 : 460, 420);
    }
    // Release tension in the mouth before the expression leaves the eyes.
    if (
      movement &&
      alert &&
      (key === "jaw_drop" || key.startsWith("lip_stretcher"))
    )
      weight *= 1 - 0.84 * ramp(lingering ? 530 : brisk ? 265 : 382, 355);
    if (
      movement &&
      face === "frustrated" &&
      (key.startsWith("lip_pressor") || key === "jaw_thrust")
    )
      weight *= 1 - 0.76 * ramp(lingering ? 745 : brisk ? 398 : 625, 272);
    if (caring && key === "brow_lowerer_r") weight *= 1 - 0.74 * ramp(110, 295);
    if (reassuring && key === "mouth_left") weight *= 0.35;
    pose[key] += target[key] * (weight - u);
  }
  const accent = (key: string, value: number) => {
    pose[key] = (pose[key] || 0) + entry * value;
  };
  for (const s of ["l", "r"]) {
    const delay = s === (side > 0 ? "l" : "r") ? 0 : 14;
    if (catchLaugh)
      accent(
        "lip_pressor_" + s,
        0.33 *
          catchLaugh *
          (1 - escape * (delay ? 0.48 : 0.94)) *
          (1 - ramp(catchAt + 524, 214)),
      );
    if (movement && face === "concerned") {
      const hold = lingering ? 910 : brisk ? 630 : 800;
      accent(
        "lip_pressor_" + s,
        0.21 * ramp(360 + delay, 290) * (1 - ramp(hold, 300)),
      );
    }
    if (worried) {
      const crease =
        ramp(delay, 154) * (1 - ramp(lingering ? 730 : brisk ? 354 : 530, 450));
      accent("brow_lowerer_" + s, 0.26 * crease);
    }
    if (surprise) {
      const lift = ramp(delay, 128);
      accent("upper_lid_raiser_" + s, 0.62 * lift * (1 - ramp(210, 280)));
      accent("outer_brow_raiser_" + s, 0.49 * lift * (1 - ramp(410, 410)));
    }
    if (eager) {
      const lift = ramp(24 + delay, 148) * (1 - ramp(260, 260));
      accent("upper_lid_raiser_" + s, 0.46 * lift);
      accent("outer_brow_raiser_" + s, 0.28 * lift);
    }
    if (gentle) {
      const soften = ramp(120 + delay, 160) * (1 - ramp(470, 370));
      accent("inner_brow_raiser_" + s, 0.32 * soften);
      accent("cheek_raiser_" + s, 0.16 * soften);
    } else if (reserved) {
      // Acknowledge the news before glancing down, then reconnect.
      const away = ramp(146, 144) * (1 - ramp(396, 255));
      accent(s + "y", -0.29 * away);
      accent(s + "x", side * 0.13 * away);
    } else if (playful && !delay) {
      accent(
        "outer_brow_raiser_" + s,
        0.32 * ramp(96, 142) * (1 - ramp(350, 320)),
      );
    }
    if (movement && !brisk && (relief || amused)) {
      const hold = lingering ? (relief ? 235 : 130) : 0;
      const reopen = stayClose || quietRelief ? 166 : 330 + hold;
      const blink = relief
        ? ramp(12 + delay, 136) * (1 - ramp(reopen + delay, 206))
        : ramp(196 + delay, 96) * (1 - ramp(326 + hold + delay, 172));
      const reliefDepth = stayClose ? 0.24 : quietRelief ? 0.48 : 0.94;
      const depth = relief ? reliefDepth : sharing && gentle ? 0.24 : 0.65;
      accent("eyes_closed_" + s, depth * blink);
    }
  }
  if (!movement) return;
  const follow = lingering ? 1.28 : brisk ? 0.46 : 1;
  if (stayClose) {
    // Keep looking at the speaker through the release. A separate
    // acknowledgement may already own the head pitch.
    const near = ramp(184, 332) * (1 - ramp(590 + 142 * follow, 410));
    accent("neckLean", 1.95 * near);
  } else if (quietRelief) {
    const down = ramp(96, 182) * (1 - ramp(390 + 110 * follow, 294));
    for (const s of ["l", "r"]) accent(s + "y", -0.34 * down);
  } else if (caring) {
    // Keep the questioning brow. Even a playful listener takes this seriously.
    const soften = ramp(88, 225) * (1 - ramp(550 + 170 * follow, 415));
    accent("inner_brow_raiser_l", (reassuring ? 0.53 : 0.34) * soften);
    accent("inner_brow_raiser_r", (reassuring ? 0.57 : 0.42) * soften);
    if (reassuring) {
      const lean = ramp(180, 310) * (1 - ramp(560 + 125 * follow, 425));
      accent("neckLean", 2.15 * lean);
    } else if (beat.style === "reserved") {
      // Look back before releasing the lips, without nodding agreement.
      const down = ramp(70, 162) * (1 - ramp(325 + 95 * follow, 234));
      const press = ramp(142, 175) * (1 - ramp(460 + 85 * follow, 238));
      for (const s of ["l", "r"]) {
        accent(s + "y", -0.33 * down);
        accent("lip_pressor_" + s, 0.24 * press);
      }
    }
  } else if (sharing && gentle) {
    const close = ramp(152, 300) * (1 - ramp(catchAt + 166, 384));
    accent("neckLean", 2.1 * close);
  } else if (sharing) {
    // Meet the speaker's eyes again as the laugh escapes. A reserved
    // listener looks down; a playful one steals a sideways glance.
    const away = ramp(catchAt - 76, 158) * (1 - ramp(catchAt + 213, 192));
    for (const s of ["l", "r"]) {
      accent(s + "x", side * (quietLaugh ? 0.09 : 0.36) * away);
      if (!playful) accent(s + "y", (quietLaugh ? -0.42 : -0.32) * away);
    }
  }
  if (admire) {
    // Attention first, then a small smile that reaches the cheeks.
    const focus = ramp(22, 152) * (1 - ramp(210 + 65 * follow, 256));
    const warmth = ramp(228, 338) * (1 - ramp(585 + 184 * follow, 458));
    for (const s of ["l", "r"]) {
      accent("upper_lid_raiser_" + s, 0.31 * focus);
      accent("cheek_raiser_" + s, 0.24 * warmth);
    }
    accent("outer_brow_raiser_" + (side > 0 ? "l" : "r"), 0.32 * focus);
    accent("neckLean", 1.85 * warmth);
  } else if (eager) {
    const approach = ramp(108, 338) * (1 - ramp(510 + 182 * follow, 420));
    accent("neckLean", (reserved ? 1.65 : 2.85) * approach);
    accent("breath", 0.56 * ramp(48, 226) * (1 - ramp(312, 431)));
  } else if (alert) {
    // The intake precedes a small withdrawal. Keep eye contact and leave
    // pitch and roll to the scheduled gesture.
    const inhale = ramp(68, 166) * (1 - ramp(330 + 110 * follow, 467));
    const back = ramp(172, 210) * (1 - ramp(360 + 88 * follow, 408));
    accent("breath", 0.66 * inhale);
    accent("neckLean", -2.45 * back);
    for (const s of ["l", "r"]) accent("upper_lid_raiser_" + s, 0.19 * inhale);
  } else if (face === "frustrated") {
    // Break contact, not an eye roll. Look back before unclenching.
    const away = ramp(75, 156) * (1 - ramp(262 + 102 * follow, 210));
    for (const s of ["l", "r"]) {
      accent(s + "x", side * 0.38 * away);
      accent(s + "y", -0.17 * away);
    }
    accent("breath", -0.52 * ramp(315, 323) * (1 - ramp(678, 398)));
  } else if (face === "tender") {
    // Close briefly rather than holding a half-blink over raised cheeks.
    const soften = ramp(104, 120) * (1 - ramp(218 + 74 * follow, 180));
    const closer = ramp(206, 390) * (1 - ramp(570 + 190 * follow, 454));
    for (const s of ["l", "r"]) accent("eyes_closed_" + s, 0.88 * soften);
    accent("neckLean", 2.7 * closer);
    // Let the incline finish after the smile, not with the forward lean.
    const peak = lingering ? 1100 : brisk ? 670 : 940;
    const incline = ramp(210, peak - 210) * (1 - ramp(peak, 510));
    accent("roll", side * (brisk ? 4.1 : 6.4) * incline);
  } else if (face === "proud") {
    // Let the acknowledgement gesture own pitch. Straighten after it.
    const lift = ramp(30, 124) * (1 - ramp(190 + 52 * follow, 238));
    for (const s of ["l", "r"]) accent("upper_lid_raiser_" + s, 0.32 * lift);
    accent(
      "neckLean",
      -2.6 * ramp(292, 358) * (1 - ramp(640 + 160 * follow, 380)),
    );
  } else if (face === "disappointed") {
    const drop = ramp(52, 139) * (1 - ramp(346 + 140 * follow, 224));
    const hold = ramp(172, 170) * (1 - ramp(325 + 95 * follow, 285));
    for (const s of ["l", "r"]) {
      accent(s + "y", -0.32 * drop);
      accent("lip_pressor_" + s, 0.29 * hold);
    }
    accent("breath", -0.68 * ramp(276, 300) * (1 - ramp(695, 432)));
  } else if (face === "curious") {
    // Briefly look towards the speaker's mouth. Return to the eyes while
    // leaning in; leave the roll axis to the existing question gesture.
    const look = ramp(32, 104) * (1 - ramp(brisk ? 185 : 260, 145));
    const lean = ramp(185, 345) * (1 - ramp(550 + 175 * follow, 440));
    for (const s of ["l", "r"]) {
      accent(s + "y", -0.17 * look);
      accent("lid_tightener_" + s, (s === "r" ? 0.19 : 0.08) * lean);
    }
    accent("neckLean", 2.45 * lean);
  } else if (face === "hesitant") {
    // A gentle listener keeps eye contact and leans closer instead of
    // mirroring the speaker's tension. Never turn nerves into a joke.
    const reassure = beat.style === "gentle";
    const quiet = beat.style === "reserved";
    const away =
      ramp(60, 125) * (1 - ramp((quiet ? 357 : 215) + 155 * follow, 180));
    const dip = ramp(220, 310) * (1 - ramp(515 + 145 * follow, 410));
    const soften = ramp(48, 188) * (1 - ramp(440 + 64 * follow, 378));
    for (const s of ["l", "r"]) {
      if (reassure) {
        accent("inner_brow_raiser_" + s, 0.32 * soften);
        accent("eyes_closed_" + s, 0.12 * soften);
        continue;
      }
      accent(s + "x", side * (quiet ? 0.11 : 0.29) * away);
      accent(s + "y", (quiet ? -0.39 : -0.21) * away);
      accent("eyes_closed_" + s, 0.25 * away);
      accent("lip_pressor_" + s, (s === "l" ? 0.16 : 0.08) * dip);
    }
    if (reassure) accent("neckLean", 2.15 * dip);
    else accent("pitch", (quiet ? -1.65 : -2.85) * dip);
  } else if (face === "restrained" || face === "sad") {
    const quiet = face === "sad";
    const glance =
      ramp(70, 180) * (1 - ramp((quiet ? 780 : 480) * follow, 290));
    const dip = ramp(188, 315) * (1 - ramp((quiet ? 760 : 580) * follow, 450));
    for (const s of ["l", "r"]) {
      if (quiet || beat.style === "balanced")
        accent(s + "y", -(quiet ? 0.41 : 0.23) * glance);
      accent("eyes_closed_" + s, (quiet ? 0.21 : 0.12) * dip);
    }
    if (!quiet) {
      // Receive the compliment first, then let the cheeks lift on returning.
      const warmth =
        ramp(284 * follow, 325) * (1 - ramp(735 + 128 * follow, 386));
      for (const s of ["l", "r"]) {
        accent("inner_brow_raiser_" + s, 0.26 * dip);
        accent("cheek_raiser_" + s, 0.24 * warmth);
      }
    }
    accent("pitch", -(quiet ? 3.8 : 2.5) * dip);
    accent("roll", side * (quiet ? -2.6 : 1.7) * dip);
  } else if (face === "confused") {
    // Search briefly above the eyeline, then check the other side while
    // the head is still catching up. Keep the second fixation smaller.
    const shift = lingering ? 482 : brisk ? 272 : 372;
    const first = ramp(48, 108) * (1 - ramp(shift, 104));
    const check = ramp(shift + 14, 122) * (1 - ramp(shift + 230, 160));
    const turn = ramp(184, 310) * (1 - ramp(shift + 212, 368));
    accent("yaw", side * 3.8 * turn);
    for (const s of ["l", "r"]) {
      accent(s + "x", side * (0.39 * first - 0.21 * check));
      accent(s + "y", 0.31 * first + 0.09 * check);
      accent("lip_pressor_" + s, 0.26 * turn);
    }
  } else if (shy || face === "disgust") {
    const hold = shy ? (lingering ? 710 : brisk ? 212 : 488) : 245 * follow;
    const glance = ramp(10, 106) * (1 - ramp(hold, 180));
    const turn = follow * ramp(114, 324) * (1 - ramp(Math.max(hold, 552), 432));
    const yaw = side * (shy ? 5.4 : 3.8) * turn;
    for (const s of ["l", "r"]) {
      accent(s + "x", side * 0.33 * glance - 0.038 * yaw);
      if (shy) accent(s + "y", (lingering ? -0.42 : -0.24) * glance);
    }
    accent("yaw", yaw);
    if (shy) accent("roll", side * 5.6 * turn);
  } else if (amused || surprise) {
    if (surprise) {
      const back = ramp(72, 196) * (1 - ramp(248 + 88 * follow, 336));
      accent("neckLean", (reserved ? -1.35 : -2.35) * back);
    }
    accent(
      "roll",
      side *
        follow *
        (amused ? 4.5 : 6.4) *
        ramp(brisk ? 90 : 180, 388) *
        (1 - ramp(lingering ? 770 : 618, 408)),
    );
  }
}

// A single hesitation, independent of the short facial envelope and of
// the gesture scheduler. Extra rotations are in degrees, only the eyes lead.
export type Hesitation = {
  start: number;
  side: number;
  deadline: number;
  outcome?: { at: number; relief: boolean };
  stop?: number;
};

export function hesitationEnded(h: Hesitation, now: number) {
  if (h.stop !== undefined) return now >= h.stop + 300;
  if (!h.outcome) return now >= h.deadline;
  return now >= h.outcome.at + (h.outcome.relief ? 1480 : 2180);
}

export function applyHesitation(
  o: Weights,
  p: Pose,
  h: Hesitation,
  now: number,
  gain: number,
  head: number,
) {
  const t = Math.min(now, h.stop ?? now);
  const at = Math.min(t, h.outcome?.at ?? t);
  const age = at - h.start;
  const rise = (start: number, duration: number) =>
    smooth(clamp((age - start) / duration));
  const elapsed = h.outcome ? t - h.outcome.at : 0;
  const release = (start: number, duration: number) =>
    smooth(clamp((elapsed - start) / duration));
  const relief = h.outcome?.relief;
  // Freeze the source pose at the decision boundary. A repair or a mic
  // stop instead fades the current sample without finishing its motion.
  const weight =
    gain *
    (1 - smooth(clamp((at - h.deadline + 2200) / 2200))) *
    (1 - smooth(clamp((now - (h.stop ?? now)) / 300)));
  if (!weight) return;
  const glance = rise(230, 134) * (1 - rise(592, 180)) * (1 - release(0, 170));
  const follow = rise(408, 425) * (1 - rise(914, 590)) * (1 - release(0, 520));
  const tension = 1 - release(0, relief ? 650 : 850);
  const exhale = relief ? release(100, 550) * (1 - release(810, 670)) : 0;
  const drop = relief ? 0 : release(60, 170) * (1 - release(880, 360));
  const bow = relief ? 0 : release(280, 600) * (1 - release(1130, 1050));
  const move = weight * Math.min(head, 1);
  const yaw = p.yaw ? 0 : h.side * 5.2 * move * follow;
  const lean = p.pitch
    ? 0
    : move * (2.25 * rise(480, 720) * tension + 3.9 * bow - 1.65 * exhale);
  o.yaw = (o.yaw || 0) + yaw;
  if (!p.roll)
    o.roll =
      (o.roll || 0) +
      h.side *
        move *
        (3.8 * rise(620, 860) * tension + 3.2 * bow - 2.4 * exhale);
  o.neckLean = lean;
  o.breath =
    (o.breath || 0) +
    move * (0.72 * rise(120, 690) * tension - 0.86 * exhale - 0.55 * bow);
  for (const side of ["l", "r"]) {
    if (!p.lx && !p.rx)
      o[side + "x"] =
        (o[side + "x"] || 0) + h.side * 0.37 * weight * glance - 0.038 * yaw;
    if (!p.ly && !p.ry)
      o[side + "y"] =
        (o[side + "y"] || 0) -
        weight * (0.32 * glance + 0.42 * drop) +
        0.05 * lean;
  }
}
