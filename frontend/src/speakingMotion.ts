import { clamp, smooth, type Weights } from "./motion.ts";
import type { Temperament } from "./reactions.ts";

export type Invitation = Exclude<Temperament, "balanced">;

// Seconds on the source audio clock, not the renderer or network clock.
// Preserve the full outgoing pose at the boundary, even mid-glance.
export function animateSpeech(
  pose: Weights,
  cue: {
    attitude: string;
    temperament: Temperament;
    previousAccent?: string;
    invitation?: Invitation;
    from: Weights;
    to: Weights;
    intensity: number;
    start: number;
    end?: number;
    variation: number;
    movement: boolean;
  },
  sec: number,
  attack: number,
) {
  const { attitude: face, to, intensity, start, end, variation } = cue;
  if (!intensity || face === "neutral") return;
  const side = variation % 2 ? -1 : 1;
  const span = end === undefined ? 1.8 : end - start;
  const pace =
    [1, 0.88, 1.12][variation % 3] * Math.max(0.7, Math.min(1, span));
  const previous = span >= 0.32 ? cue.previousAccent : undefined;
  const exhale =
    face === "relieved" &&
    (previous === "concerned" || previous === "compassion");
  const shyLaugh =
    face === "amused" && previous === "hesitant" ? cue.temperament : undefined;
  const sobering =
    previous === "amused" && (face === "concerned" || face === "compassion");
  const smileAt = exhale ? 0.33 : shyLaugh === "reserved" ? 0.25 : 0.06;
  const elapsed = sec - start;
  const t = elapsed / pace;
  // Aligned accents and their eyelids share audio time, not gesture pace.
  const audioRise = (at: number, duration: number) =>
    smooth(clamp((elapsed - at) / duration));
  const rise = (at: number, duration: number) =>
    smooth(clamp((t - at) / duration));
  const arc = (at: number, up: number, hold: number, down: number) =>
    rise(at, up) * (1 - rise(at + up + hold, down));
  const settle = rise(face === "surprised" ? 0.29 : 0.58, 0.64);
  if (face === "curious" && previous === "tender" && span >= 0.8) {
    // Let the raised brow ask first. Crossfade the opposite frown and
    // the still-visible cheeks more slowly than the speaking lips.
    const duration = Math.min(span, cue.temperament === "gentle" ? 0.94 : 0.72);
    const release = smooth(clamp((sec - start) / duration));
    for (const key of ["cheek_raiser_l", "cheek_raiser_r", "brow_lowerer_r"]) {
      const from = cue.from[key] || 0;
      pose[key] = from + release * ((to[key] || 0) - from);
    }
  }
  // Let the eyes change first. Release the outgoing smile before pulling
  // the corners down; the cheeks can linger through the normal crossfade.
  const cornerAt = sobering ? 0.18 / pace : smileAt;
  if (sobering) {
    const release = 1 - rise(0, cornerAt);
    for (const key of ["lip_corner_puller_l", "lip_corner_puller_r"])
      if (pose[key]) pose[key] *= release;
  }
  for (const key in to) {
    const later = key.endsWith(side > 0 ? "_r" : "_l") ? 0.046 : 0;
    let weight = attack;
    if (/^lip_corner_/.test(key)) {
      weight *= rise(cornerAt + later, 0.19) * (1 - 0.24 * settle);
    } else if (/^cheek_|^lid_tightener_/.test(key)) {
      weight *= rise(later, 0.16) * (1 - 0.12 * settle);
    } else if (/brow_|^upper_lid_/.test(key)) {
      weight *= 1 - (face === "surprised" ? 0.71 : 0.36) * settle;
    } else if (/^(roll|yaw|pitch)$/.test(key)) {
      weight *= rise(0.12, 0.3) * (1 - 0.65 * settle);
    }
    pose[key] += (weight - attack) * to[key];
  }
  if (!cue.movement || span < 0.32) return;
  const k = clamp(intensity / 0.62);
  const add = (key: string, value: number) => {
    if (value) pose[key] = (pose[key] || 0) + k * value;
  };
  const both = (key: string, value: number) => {
    add(key + "_l", value);
    add(key + "_r", value);
  };
  const gaze = (x: number, y: number) => {
    for (const s of ["l", "r"]) {
      add(s + "x", side * x);
      add(s + "y", y);
    }
  };
  const follow = arc(0.21, 0.34, 0.09, 0.47);
  const glance = arc(0.05, 0.12, 0.2, 0.22);
  switch (face) {
    case "tender":
      both("eyes_closed", 0.87 * arc(0.1, 0.12, 0.1, 0.17));
      add("neckLean", 2.8 * follow);
      add("roll", side * 3.6 * follow);
      break;
    case "proud":
      both("upper_lid_raiser", 0.26 * glance);
      add("pitch", 3.8 * follow);
      add("neckLean", -2.2 * follow);
      break;
    case "disappointed":
      gaze(0, -0.3 * glance);
      add("pitch", -3.4 * follow);
      add("breath", -0.65 * arc(0.17, 0.4, 0.13, 0.58));
      break;
    case "hesitant":
    case "thoughtful":
      if (face === "hesitant" && previous === "compassion") {
        // Keep the connection through a change of mind. Only a nearby,
        // aligned expression of empathy gives this hesitation its colour.
        const gentle = cue.temperament === "gentle";
        both(
          "inner_brow_raiser",
          (gentle ? 0.52 : 0.31) * arc(0.08, 0.22, 0.35, 0.44),
        );
        if (gentle) {
          both("eyes_closed", 0.16 * glance);
          add("neckLean", 2.45 * follow);
          add("roll", -side * 1.8 * follow);
          break;
        }
        if (cue.temperament === "reserved") {
          const down = arc(0.06, 0.18, 0.32, 0.25);
          gaze(0.12 * down, -0.39 * down);
          both("eyes_closed", 0.2 * down);
          add("pitch", -2.6 * follow);
          break;
        }
      }
      gaze(0.32 * glance, (face === "hesitant" ? -0.22 : 0.21) * glance);
      add("yaw", side * 4.1 * follow);
      add("roll", -side * 2.8 * follow);
      add("outer_brow_raiser_r", 0.26 * arc(0.4, 0.16, 0.2, 0.31));
      break;
    case "surprised":
      add("pitch", 4.2 * arc(0.07, 0.18, 0.06, 0.5));
      add("neckLean", -2.6 * follow);
      break;
    case "relieved": {
      // After a scare, the gentle speaker keeps eye contact. Let the
      // reserved speaker's existing downward glance show through the blink.
      const gentle = exhale && cue.temperament === "gentle";
      const reserved = exhale && cue.temperament === "reserved";
      const blink = gentle ? 0.09 : reserved ? 0.29 : 0.85;
      // After a surprise, sustain one release through the next syllables.
      // Use audio seconds for the hold, not the variable gesture pace.
      const sustained =
        previous === "surprised" &&
        Math.round(span * 1000) >= 1300 &&
        intensity >= 0.55;
      const closure = sustained
        ? audioRise(0.04, 0.11) * (1 - audioRise(0.84, 0.17))
        : blink * arc(0.07, 0.15, 0.13, 0.24);
      both("eyes_closed", closure);
      if (sustained) {
        // The brow crests as the held blink releases, not with the smile.
        const lift = audioRise(0.61, 0.23) * (1 - audioRise(0.86, 0.23));
        both("inner_brow_raiser", 0.17 * lift);
        both("outer_brow_raiser", 0.16 * lift);
        // Follow the blink into reopening. Leave room to straighten even
        // when the next accent starts immediately after a short release.
        const peak = Math.min(1.02, span - 0.4);
        const tilt =
          audioRise(0.16, peak - 0.16) *
          (1 - audioRise(peak, Math.min(0.66, span - peak)));
        add("roll", side * 2.7 * tilt);
      }
      if (reserved) add("pitch", -2.2 * follow);
      add("neckLean", (gentle ? 1.65 : reserved ? -0.85 : -2.3) * follow);
      add("breath", -0.85 * arc(0.15, 0.5, 0.07, 0.7));
      break;
    }
    case "compassion":
    case "concerned":
    case "sad":
      if (sobering && cue.temperament === "gentle") {
        add("neckLean", 2.4 * arc(0.07, 0.3, 0.2, 0.53));
        break;
      }
      if (sobering && cue.temperament === "reserved") {
        gaze(0.08 * glance, -0.34 * glance);
        add("pitch", -3.1 * follow);
        break;
      }
      gaze(0, (face === "sad" ? -0.38 : -0.15) * glance);
      add("neckLean", 3.2 * follow);
      add("pitch", -2.7 * follow);
      both("eyes_closed", 0.18 * follow);
      break;
    case "admiring": {
      // Let the brow lift lead the lean. Never use a jaw opening for emphasis.
      const warmth = arc(0.26, 0.31, 0.16, 0.44);
      both("upper_lid_raiser", 0.29 * glance);
      both("outer_brow_raiser", 0.27 * glance);
      add("outer_brow_raiser_" + (side > 0 ? "l" : "r"), 0.22 * glance);
      both("cheek_raiser", 0.22 * warmth);
      add("neckLean", 2.25 * warmth);
      break;
    }
    case "happy":
      both("outer_brow_raiser", 0.15 * glance);
      both("upper_lid_raiser", 0.21 * glance);
      add("pitch", 2.7 * follow);
      break;
    case "restrained":
      if (cue.temperament === "balanced") gaze(0.12 * glance, -0.23 * glance);
      // A quiet thank-you reaches the eyes as the gaze comes back.
      // Keep articulation entirely on the audio track.
      both("inner_brow_raiser", 0.28 * arc(0.04, 0.17, 0.22, 0.38));
      both("cheek_raiser", 0.25 * arc(0.33, 0.27, 0.28, 0.44));
      add("pitch", -3.1 * follow);
      break;
    case "amused": {
      if (shyLaugh === "gentle") {
        // Share the laugh without looking away. The cheeks and head tilt
        // are already animated by the gentle temperament.
        both("eyes_closed", 0.12 * arc(0.19, 0.11, 0.04, 0.17));
        add("neckLean", 1.9 * follow);
        break;
      }
      if (shyLaugh === "reserved") {
        // Continue the existing shy glance instead of starting another one.
        gaze(0, -0.22 * arc(0.33, 0.2, 0.09, 0.24));
        add("pitch", -2.6 * follow);
        break;
      }
      if (shyLaugh === "playful") {
        const aside = arc(0.26, 0.16, 0.12, 0.24);
        gaze(0.38 * aside, 0);
        add("cheek_raiser_" + (side > 0 ? "l" : "r"), 0.27 * aside);
        add("pitch", 2.4 * follow);
        break;
      }
      if (shyLaugh) {
        const away = arc(0.32, 0.14, 0.21, 0.19);
        gaze(0.34 * away, -0.31 * away);
      }
      both("eyes_closed", 0.48 * arc(0.19, 0.11, 0.04, 0.17));
      add("roll", side * 4.7 * follow);
      add("pitch", 2.6 * follow - 1.7 * arc(0.74, 0.16, 0, 0.32));
      break;
    }
    case "curious":
      if (previous === "amused" && span >= 1.05) {
        // Let the laugh leave the lips first. Keep the squint on its
        // normal clock so it never fights the incoming lid lift.
        const remaining = 1 - smooth(clamp((sec - start) / 0.46));
        for (const key of ["cheek_raiser_l", "cheek_raiser_r"])
          pose[key] = remaining * (cue.from[key] || 0);
        // A reserved speaker looks down first. Wait for eye contact
        // rather than widening the eyes during that glance.
        const delay = cue.temperament === "reserved" ? 0.49 : 0.15;
        const age = sec - start - delay;
        const lift =
          smooth(clamp(age / 0.21)) * (1 - smooth(clamp((age - 0.24) / 0.27)));
        both(
          "upper_lid_raiser",
          (cue.temperament === "gentle" ? 0.19 : 0.28) * lift,
        );
        // Echo the laugh's glance once the lids settle. Restore contact
        // before the final invitation, regardless of gesture pace.
        const spanMs = Math.round(span * 1000);
        if (
          spanMs >= 1750 &&
          (cue.temperament === "balanced" || cue.temperament === "playful")
        ) {
          const playful = cue.temperament === "playful";
          const aside = audioRise(0.67, 0.08) * (1 - audioRise(0.86, 0.15));
          gaze(-(playful ? 0.43 : 0.35) * aside, 0);
          // Close only after the eyes return. Leave the final lean clear,
          // and keep the playful blink short even on a long question.
          if (spanMs >= 1850) {
            const reopen = playful ? 1.16 : Math.min(1.59, span - 0.69);
            const held = 1 - audioRise(reopen, 0.15);
            both("eyes_closed", audioRise(1.03, 0.09) * held);
            // Soften the one-brow question on the glance. Let both brows
            // rise together, releasing the frown before lifting that side.
            const ease = audioRise(0.54, 0.24);
            const dip = ease * (1 - audioRise(0.81, 0.29));
            for (const key of ["inner_brow_raiser_l", "outer_brow_raiser_l"])
              if (pose[key]) pose[key] *= 1 - 0.7 * dip;
            if (pose.brow_lowerer_r) pose.brow_lowerer_r *= 1 - ease * held;
            const arch = audioRise(0.89, 0.24) * held;
            both("inner_brow_raiser", 0.23 * arch);
            add("outer_brow_raiser_r", 0.21 * arch);
          }
        }
      }
      add("neckLean", 2.6 * follow);
      add("roll", 2.4 * follow);
      // A late invitation to answer belongs on the final words, not on
      // a timer guessed from the text or the arrival of the first PCM.
      if (end !== undefined && span >= 1.3) {
        const until = end - sec;
        const release = 1 - smooth(clamp((0.04 - until) / 0.38));
        const finish = smooth(clamp((0.53 - until) / 0.29)) * release;
        // Let the eyes lead the existing lean. Always meet the listener's
        // gaze again by the last word, even if playback was paused.
        const lead = smooth(clamp((0.72 - until) / 0.22)) * release;
        let lean = 1.85,
          brow = 0.32,
          lid = 0.19;
        switch (cue.invitation) {
          case "gentle":
            both("inner_brow_raiser", 0.34 * lead);
            lean = 2.85;
            lid = 0.05;
            break;
          case "reserved": {
            const away = lead * smooth(clamp((until - 0.28) / 0.2));
            gaze(0.13 * away, -0.32 * away);
            lean = 0.95;
            brow = 0.16;
            break;
          }
          case "playful":
            both("cheek_raiser", 0.33 * lead);
            add("roll", side * 2.8 * lead);
            brow = 0.66;
            break;
        }
        add("neckLean", lean * finish);
        add("outer_brow_raiser_r", brow * finish);
        both("upper_lid_raiser", lid * finish);
      }
      break;
    case "attentive":
      if (variation % 3 === 1) gaze(0.18 * glance, 0.09 * glance);
  }
}
