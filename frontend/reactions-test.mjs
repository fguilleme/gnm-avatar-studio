import assert from "node:assert/strict";
import { Motion, initial, conversation } from "./src/motion.ts";
import { Reactions, readPlan } from "./src/reactions.ts";
import { Speech } from "./src/speech.ts";
const rx = new Reactions(() => 0.33),
  motion = new Motion(() => 0.5),
  pose = conversation(initial, "listening");
function frame(t) {
  const o = motion.sample(pose, t, 0, 0, undefined, 1, true);
  rx.apply(o, pose, t, 1);
  return { ...o };
}
// A relaxed turn should read at phone size without becoming a rhythmic nod.
{
  const rest = conversation(initial, "idle");
  function rangeOfMotion(head, armed = false) {
    const m = new Motion(() => 0.52),
      samples = [];
    const p = armed ? conversation(initial, "listening") : rest;
    for (let t = 0; t <= 9000; t += 20)
      samples.push({ ...m.sample(p, t, 0, 0, undefined, head, true, armed) });
    const peak = (key) =>
      Math.max(...samples.map((o) => Math.abs(o[key] || 0)));
    for (let i = 1; i < samples.length; i++)
      assert(Math.abs(samples[i].yaw - samples[i - 1].yaw) < 0.42);
    return [
      peak("yaw"),
      peak("roll"),
      peak("outer_brow_raiser_l"),
      peak("lip_corner_puller_l"),
    ];
  }
  const [yaw, roll, brow, smile] = rangeOfMotion(1);
  console.log("idle peak", { yaw, roll, brow, smile });
  assert(yaw > 3 && yaw < 8 && roll > 1.6 && brow > 0.14);
  assert(rangeOfMotion(1, true)[0] > 2);
  assert.equal(rangeOfMotion(1, true)[3], 0);
  assert.equal(rangeOfMotion(0)[0], 0);
  assert(rangeOfMotion(0.5)[0] < yaw * 0.65);
}
rx.arm();
for (let t = 0; t < 1400; t += 20) {
  rx.level(0.001, t);
  const o = frame(t);
  assert.equal(o.lip_corner_puller_l || 0, 0);
}
assert.equal(rx.active, false);
for (let t = 1400; t < 2100; t += 20) {
  rx.level(0.03, t);
  frame(t);
}
assert(rx.active);
rx.begin(3);
rx.sent(32000, true, 2100);
const msg = {
  turn: 3,
  revision: 1,
  phase: "listening",
  audio_end: 1,
  attitude: "concerned",
  gesture: "none",
  attack_ms: 180,
  hold_ms: 650,
  release_ms: 450,
  ttl_ms: 900,
  intensity: 0.6,
};
// The same reading and the same spoken accent keep their meaning. Only
// their delivery changes; a playful character never jokes through grief.
{
  function take(temperament, speaking, attitude = "happy", frequency = 1) {
    const c = new Reactions(() => 0.5);
    c.temperament = temperament;
    c.settings.frequency = frequency;
    c.arm();
    c.begin(msg.turn, speaking);
    const audio = { currentTime: 0, ended: false };
    if (speaking) {
      c.play(
        {
          turn: msg.turn,
          segment: 0,
          utterance_id: "take",
          intensity: 0.6,
          attitude,
          accents: [],
        },
        audio,
      );
    } else {
      for (let t = 0; t <= 1000; t += 20) c.level(0.03, t);
      c.sent(32000, true, 1000);
      assert(
        c.receive(
          { ...msg, attitude, engine: "Horizon", reason: "current clause" },
          1000,
        ),
      );
    }
    const paint = (ms) => {
      audio.currentTime = ms / 1000;
      const out = {};
      c.apply(out, initial, 1000 + ms, 1);
      return out;
    };
    const early = paint(260),
      late = paint(550);
    if (speaking) assert.deepEqual(paint(260), early);
    c.clear();
    assert.deepEqual(paint(570), {});
    return [early, late];
  }
  for (const speaking of [false, true]) {
    const [base, held] = take("balanced", speaking);
    const [wink] = take("playful", speaking);
    const [, soft] = take("gentle", speaking);
    const [quiet] = take("reserved", speaking);
    assert(
      Math.max(
        ...["outer_brow_raiser_l", "outer_brow_raiser_r"].map(
          (k) => (wink[k] || 0) - (base[k] || 0),
        ),
      ) > 0.2,
    );
    assert(soft.cheek_raiser_l > held.cheek_raiser_l + 0.1);
    assert(quiet.ly < (base.ly || 0) - 0.15);
    assert(quiet.lip_corner_puller_l < base.lip_corner_puller_l);
    for (const mode of ["gentle", "playful", "reserved"]) {
      assert.deepEqual(
        take(mode, speaking, "happy", 0),
        take("balanced", speaking, "happy", 0),
      );
      for (const o of take(mode, speaking, "concerned"))
        assert(!o.lip_corner_puller_l);
      assert.equal(take(mode, speaking)[0].jaw_drop, base.jaw_drop);
    }
    // Curiosity alone is not permission to tease about a serious subject.
    assert.deepEqual(
      take("playful", speaking, "curious"),
      take("balanced", speaking, "curious"),
    );
    assert.deepEqual(
      take("playful", speaking, "concerned"),
      take("balanced", speaking, "concerned"),
    );
  }
}
// Listening has a posture, not a series of automatic yeses.
{
  const c = new Reactions(() => 0.6),
    m = new Motion(() => 0.6);
  c.arm();
  c.begin(3);
  c.semanticGesturesOnly = true;
  const samples = [];
  for (let t = 0; t <= 4200; t += 20) {
    c.level(0.03, t);
    const o = m.sample(pose, t, 0, 0, undefined, 1, true);
    c.apply(o, pose, t, 1);
    if (t > 600) samples.push({ ...o });
  }
  assert(
    samples.some((o) => Math.abs(o.roll) > 1.25),
    "attentive tilt",
  );
  assert(
    samples.every((o) => Math.abs(o.pitch) < 1.25 && !o.lip_corner_puller_l),
  );
  assert.equal(c.gesture, "none");
}
// Even between semantic beats a long listening turn must not lock the head.
{
  const c = new Reactions(() => 0.6),
    m = new Motion(() => 0.6);
  c.arm();
  c.begin(1);
  c.semanticGesturesOnly = true;
  const frames = [];
  for (let t = 0; t <= 20000; t += 20) {
    c.level(0.03, t);
    const o = m.sample(pose, t, 0, 0, undefined, 1, true);
    c.apply(o, pose, t, 1);
    frames.push({ ...o });
  }
  for (let start = 0; start < frames.length - 250; start += 250) {
    const part = frames.slice(start, start + 250);
    const range = (k) =>
      Math.max(...part.map((f) => f[k])) - Math.min(...part.map((f) => f[k]));
    console.log("listening", start * 20, range("yaw"), range("roll"));
    assert(range("yaw") > 2.2 && range("roll") > 1.3);
    assert(part.every((f) => Math.abs(f.pitch) < 1.25));
  }
  assert.equal(c.gesture, "none");
}
// Same voice, different meaning: a positive reading must be confirmed,
// and an ordinary acknowledgement requires both a fact and a pause.
function hear(
  attitude,
  reason,
  extra = {},
  frequency = 1,
  temperament = "balanced",
) {
  const c = new Reactions(() => 0.5);
  c.arm();
  c.begin(msg.turn);
  c.semanticGesturesOnly = true;
  c.settings.frequency = frequency;
  c.temperament = temperament;
  for (let t = 0; t <= 1600; t += 20) c.level(0.03, t);
  c.sent(51200, true, 1600);
  const report = {
    ...msg,
    audio_end: 1.6,
    engine: "Horizon",
    attitude,
    reason,
    ...extra,
  };
  assert(c.receive(report, 1600));
  const at = (t, head = 1) => {
    const o = {};
    c.apply(o, pose, t, head);
    return o;
  };
  return { c, report, at };
}
// Preserve only a compatible, recent reading through a tentative partial.
{
  const laugh = {
    attitude: "happy",
    reason: "confirmed current clause",
    labels: ["amusement", "joy"],
    intensity: 0.55,
  };
  const maybe = {
    reason: "tentative current clause",
    labels: laugh.labels,
    intensity: 0.19,
  };
  const pair = (first, frequency = 1, style = "balanced") => {
    const { c, report, at } = hear(
      "concerned",
      "current clause",
      { labels: [first], intensity: 0.52 },
      frequency,
      style,
    );
    let last = 1600,
      revision = 1;
    function next(t, reading) {
      for (let ms = last + 20; ms <= t; ms += 20) {
        c.level(0.03, ms);
        at(ms);
      }
      c.sent(32 * (t - last), true, t);
      last = t;
      assert(
        c.receive(
          { ...report, ...reading, revision: ++revision, audio_end: t / 1000 },
          t,
        ),
      );
    }
    return { c, at, next };
  };
  const shy = pair("embarrassment");
  shy.next(2200, maybe);
  assert(!shy.at(2600).lip_corner_puller_l);
  shy.next(2800, laugh);
  const caught = shy.at(3400);
  assert(
    caught.ly < -0.22 &&
      Math.abs(caught.lx) > 0.24 &&
      caught.cheek_raiser_l > 0.3,
    "shy laughter",
  );
  assert(!shy.c.gesture.endsWith("nod"));
  assert(Math.abs(shy.at(3760).ly || 0) < 0.05);
  // Different ways to share the laugh, but only after it is confirmed.
  for (const style of ["gentle", "reserved", "playful"]) {
    const scene = pair("embarrassment", 1, style);
    scene.next(2200, maybe);
    assert(!scene.at(2600).lip_corner_puller_l);
    scene.next(2800, laugh);
    const start = scene.at(3100),
      hold = scene.at(3400);
    assert(hold.cheek_raiser_l > 0.3 && !scene.c.gesture.endsWith("nod"));
    if (style !== "playful") {
      assert(start.jaw_drop < 0.035, "do not open before the held smile");
      assert(scene.at(3240).jaw_drop > start.jaw_drop);
    }
    if (style === "gentle") {
      assert(
        start.eyes_closed_l < 0.32 && start.inner_brow_raiser_l > 0.15,
        "share the laugh without breaking contact",
      );
      assert(hold.neckLean > 1 && Math.abs(hold.ly || 0) < 0.06);
    } else if (style === "reserved") {
      assert(
        start.lip_corner_puller_l < 0.2 &&
          hold.ly < -0.3 &&
          Math.abs(hold.lx) < 0.15,
      );
    } else {
      assert(
        Math.abs(start.lip_corner_puller_l - start.lip_corner_puller_r) > 0.22,
      );
      assert(Math.abs(hold.lx) > 0.25 && Math.abs(hold.ly || 0) < 0.06);
    }
    const back = scene.at(3760);
    assert(Math.abs(back.ly || 0) < 0.06 && Math.abs(back.lx || 0) < 0.06);
    const plain = pair("fear", 1, style);
    plain.next(2800, laugh);
    const other = plain.at(3400);
    assert(
      !other.neckLean &&
        Math.abs(other.ly || 0) < 0.06 &&
        Math.abs(other.lx || 0) < 0.06,
    );
  }
  for (const intervening of [
    { ...maybe, correction: true },
    { ...maybe, reason: "pending negation" },
    { ...maybe, reason: "new topic" },
    { ...maybe, labels: ["curiosity"] },
  ]) {
    const plain = pair("embarrassment");
    plain.next(2200, intervening);
    plain.next(2800, laugh);
    assert(Math.abs(plain.at(3400).ly || 0) < 0.05);
  }
  for (const [t, frequency, correction] of [
    [5400, 1, false],
    [2400, 0, false],
    [2400, 1, true],
  ]) {
    const plain = pair("embarrassment", frequency);
    plain.next(t, { ...laugh, correction });
    assert(Math.abs(plain.at(t + 600).ly || 0) < 0.05);
  }
  for (const [label, soft] of [
    ["caring", true],
    ["fear", false],
  ]) {
    const doubt = pair(label);
    doubt.next(2400, { labels: ["disapproval"] });
    const look = doubt.at(3000);
    assert.equal(look.inner_brow_raiser_l > 0.22, soft);
    assert(look.outer_brow_raiser_l > 0.3 && !look.lip_corner_puller_l);
  }
  // A warning out of concern is not a joke, or disapproval in isolation.
  const warning = { labels: ["disapproval"] };
  const listenToWarning = (
    style,
    first = "caring",
    frequency = 1,
    t = 2400,
  ) => {
    const scene = pair(first, frequency, style);
    scene.next(t, warning);
    return scene;
  };
  const direct = listenToWarning("balanced");
  const softWarning = listenToWarning("gentle");
  const cautious = listenToWarning("reserved");
  const lean = softWarning.at(3000),
    pause = cautious.at(2700);
  assert(
    lean.neckLean > 1.4 &&
      lean.inner_brow_raiser_l > direct.at(3000).inner_brow_raiser_l + 0.12,
    "lean in on a caring warning",
  );
  assert(lean.mouth_left < direct.at(3000).mouth_left * 0.5 && !lean.ly);
  assert(pause.ly < -0.25 && pause.lip_pressor_l > 0.14);
  assert(
    Math.abs(cautious.at(3200).ly || 0) < 0.04 &&
      !cautious.at(3300).lip_pressor_l,
  );
  assert.deepEqual(listenToWarning("playful").at(3000), direct.at(3000));
  for (const style of ["gentle", "reserved", "playful", "balanced"]) {
    const scene = listenToWarning(style);
    const held = scene.at(2700);
    assert(
      !held.lip_corner_puller_l && !held.lip_corner_puller_r && !held.jaw_drop,
    );
    assert(!scene.c.gesture.endsWith("nod"));
    for (const [label, frequency, t] of [
      ["fear", 1, 2400],
      ["caring", 0, 2400],
      ["caring", 1, 5100],
    ]) {
      const plain = listenToWarning(style, label, frequency, t).at(t + 300);
      assert(!plain.neckLean && !plain.ly && !plain.lip_pressor_l);
    }
    scene.next(2700, { ...warning, correction: true });
    const corrected = scene.at(3000);
    assert(!corrected.neckLean && !corrected.ly && !corrected.lip_pressor_l);
  }

  const relief = hear("relieved", "confirmed resolution", {
    labels: ["fear"],
    intensity: 0.48,
  });
  assert(!relief.at(1880).lip_corner_puller_l);
  const exhale = relief.at(2200);
  assert(exhale.brow_lowerer_l > 0.12 && exhale.lip_corner_puller_l > 0.2);
  assert(!relief.at(2700).brow_lowerer_l);
  // Horizon often clears the label on a separate « Quel soulagement ! ».
  const resolved = {
    attitude: "relieved",
    reason: "confirmed resolution",
    intensity: 0.48,
    labels: [],
    gesture: "slow_blink",
  };
  const pending = {
    reason: "tentative resolution",
    intensity: 0.19,
    labels: [],
  };
  for (const label of ["fear", "nervousness"]) {
    const scene = pair(label);
    scene.next(2400, pending);
    assert(!scene.at(2800).lip_corner_puller_l);
    scene.next(3200, resolved);
    assert(
      !scene.at(3480).lip_corner_puller_l,
      "release tension before smiling after " + label,
    );
    const returning = scene.at(3620);
    assert(
      Math.min(returning.lip_corner_puller_l, returning.lip_corner_puller_r) >
        0.22,
      "smile should be visible during the relief nod",
    );
    assert(scene.at(3800).lip_corner_puller_l > 0.2);
    assert.equal(scene.c.gesture, "single_nod");
  }
  for (const [label, bridge, t] of [
    ["caring", pending, 3200],
    ["fear", { ...pending, correction: true }, 3200],
    ["fear", { ...pending, reason: "incomplete" }, 3200],
    ["fear", pending, 4900],
  ]) {
    const scene = pair(label);
    scene.next(2400, bridge);
    scene.next(t, resolved);
    assert(
      scene.at(t + 300).lip_corner_puller_l > 0.12,
      "ordinary relief after a different or expired cue",
    );
  }

  // Same mixed feeling in one clause. A requested slow blink must not
  // cover up eye contact or a reserved glance.
  const reliefStyle = (style, extra = {}, frequency = 1) =>
    hear(
      "relieved",
      "confirmed resolution",
      { ...resolved, labels: ["fear"], ...extra },
      frequency,
      style,
    );
  const close = reliefStyle("gentle"),
    privateSmile = reliefStyle("reserved");
  for (const scene of [close, privateSmile]) {
    const early = scene.at(1810),
      held = scene.at(1900);
    assert(
      early.eyes_closed_l < 0.7 && held.eyes_closed_r < 0.7,
      "do not stack two blinks",
    );
    assert(
      held.eyes_closed_l < early.eyes_closed_l * 0.6,
      "reopen during the glance, before smiling",
    );
    assert(
      held.brow_lowerer_l > 0.18 &&
        !held.lip_corner_puller_l &&
        !held.lip_corner_puller_r,
    );
    assert(!held.jaw_drop);
    assert.equal(held.pitch, reliefStyle("balanced").at(1900).pitch);
  }
  const contact = close.at(2200);
  assert(
    contact.neckLean > 1.3 && !contact.ly && contact.lip_corner_puller_l > 0.2,
  );
  const downcast = privateSmile.at(2050);
  assert(
    downcast.ly < -0.25 && downcast.ry < -0.25 && !downcast.lip_corner_puller_r,
  );
  assert(privateSmile.at(2260).lip_corner_puller_l > 0.11);
  assert(Math.abs(privateSmile.at(2440).ly || 0) < 0.04);
  assert.deepEqual(
    reliefStyle("playful").at(1900),
    reliefStyle("balanced").at(1900),
  );
  for (const [extra, frequency] of [
    [{ labels: ["neutral", "fear"] }, 1],
    [{ correction: true }, 1],
    [{ reason: "resolution" }, 1],
    [{}, 0],
  ]) {
    assert(!reliefStyle("gentle", extra, frequency).at(2200).neckLean);
  }

  const repair = pair("embarrassment");
  repair.next(2200, laugh);
  const down = repair.at(2740).ly;
  repair.next(2740, { ...laugh, correction: true });
  assert.equal(repair.at(2740).ly, down);
  assert(Math.abs(repair.at(2940).ly || 0) < 0.05);
}
// Surprise draws back before the smile. Anticipation moves closer instead.
{
  const listen = (labels, extra = {}, frequency = 1) =>
    hear(
      "happy",
      "confirmed current clause",
      { labels, intensity: 0.55, ...extra },
      frequency,
    );
  const surprise = listen(["surprise", "excitement"]),
    eager = listen(["excitement"]);
  assert(surprise.at(1930).neckLean < -1.5 && eager.at(2150).neckLean > 1.5);
  assert(
    (surprise.at(1750).lip_corner_puller_l || 0) < 0.05 &&
      eager.at(1850).lip_corner_puller_l > 0.33,
  );
  assert(Math.abs(eager.at(2180).roll || 0) < 2 && !eager.at(2150, 0).neckLean);
  const admire = listen(["admiration"]);
  const early = admire.at(1790),
    warm = admire.at(2230);
  assert(
    early.upper_lid_raiser_l > 0.28 && (early.lip_corner_puller_l || 0) < 0.06,
  );
  assert(
    warm.cheek_raiser_l > 0.32 &&
      warm.lip_corner_puller_l > 0.22 &&
      warm.lip_corner_puller_l < 0.4,
  );
  assert(warm.neckLean > 1 && warm.upper_lid_raiser_l < 0.16);
  assert(!listen(["neutral", "excitement"]).at(2100).neckLean);
  assert(!listen(["joy", "surprise"]).at(1930).neckLean);
  for (const [extra, frequency] of [
    [{ intensity: 0.19 }, 1],
    [{ reason: "tentative current clause" }, 1],
    [{ correction: true }, 1],
    [{ engine: "rules" }, 1],
    [{}, 0],
  ]) {
    assert(!listen(["surprise"], extra, frequency).at(1930).neckLean);
    assert(!listen(["excitement"], extra, frequency).at(2100).neckLean);
    assert(!listen(["admiration"], extra, frequency).at(2200).neckLean);
  }
  const atChange = eager.at(2100);
  eager.c.level(0.04, 2100);
  eager.c.sent(16000, true, 2100);
  assert(
    eager.c.receive(
      {
        ...eager.report,
        revision: 2,
        audio_end: 2.1,
        labels: ["surprise"],
        correction: true,
      },
      2100,
    ),
  );
  assert.deepEqual(eager.at(2100), atChange);
  assert(!eager.at(2490).neckLean);
}
// A confirmed win should be recognisable before the reply. Keep the
// surprise recoil distinct from leaning in to share excitement.
{
  function win(temperament, label, extra = {}, frequency = 1) {
    return hear(
      "happy",
      "confirmed current clause",
      { intensity: 0.55, labels: [label], ...extra },
      frequency,
      temperament,
    );
  }
  for (const label of ["excitement", "surprise"]) {
    const plain = win("balanced", label),
      soft = win("gentle", label),
      shy = win("reserved", label),
      bright = win("playful", label);
    const focus = plain.at(1900),
      gentle = soft.at(1900),
      quiet = shy.at(1900),
      grin = bright.at(1900);
    assert(gentle.inner_brow_raiser_l > focus.inner_brow_raiser_l + 0.12);
    assert(gentle.lip_corner_puller_l < focus.lip_corner_puller_l * 0.68);
    assert(soft.at(2190).lip_corner_puller_l > 0.35);
    assert(quiet.ly < -0.12 && Math.abs(shy.at(2390).ly || 0) < 0.02);
    assert(Math.abs(quiet.neckLean) < Math.abs(focus.neckLean) * 0.8);
    assert(
      grin.lip_corner_puller_l - grin.lip_corner_puller_r >
        focus.lip_corner_puller_l - focus.lip_corner_puller_r + 0.09,
    );
    assert(
      Math.abs(
        bright.at(2310).lip_corner_puller_l -
          bright.at(2310).lip_corner_puller_r,
      ) < 0.09,
    );
    for (const o of [focus, gentle, quiet, grin]) {
      assert(label === "surprise" ? o.neckLean < 0 : o.neckLean > 0);
      assert(!o.jaw_drop);
    }
    for (const mode of ["gentle", "reserved", "playful"]) {
      assert.deepEqual(
        win(mode, label, {}, 0).at(1900),
        win("balanced", label, {}, 0).at(1900),
      );
      assert.deepEqual(
        win(mode, label, { correction: true }).at(1900),
        win("balanced", label, { correction: true }).at(1900),
      );
    }
    const { c, report, at } = win("reserved", label);
    const before = at(1900);
    c.level(0.04, 1900);
    c.sent(9600, true, 1900);
    assert(
      c.receive(
        { ...report, revision: 2, audio_end: 1.9, intensity: 0.65 },
        1900,
      ),
    );
    assert.deepEqual(at(1900), before);
    assert(Math.abs(at(2390).ly || 0) < 0.02);
    c.clear();
    assert.deepEqual(at(2400), {});
  }
}
// The same positive reading need not be a broad smile or a second nod.
{
  const listen = (labels, extra = {}, frequency = 1) =>
    hear(
      "happy",
      "confirmed current clause",
      { labels, intensity: 0.55, ...extra },
      frequency,
    );
  const love = listen(["love"]);
  const soft = love.at(1880);
  assert(soft.eyes_closed_l > 0.9 && soft.cheek_raiser_l > 0.2);
  assert((soft.lip_corner_puller_l || 0) < 0.1);
  const close = love.at(2300);
  assert(close.neckLean > 1.5 && close.eyes_closed_l < 0.2);
  assert(close.lip_corner_puller_l > 0.22 && close.lip_corner_puller_l < 0.42);
  assert(!love.at(2300, 0).neckLean);
  const pride = listen(["pride", "admiration"]);
  assert(pride.at(1810).upper_lid_raiser_l > 0.21);
  const proud = pride.at(2240);
  assert(proud.neckLean < -1 && proud.lip_corner_puller_l > 0.36);
  assert(proud.upper_lid_raiser_l < 0.13);
  assert(!listen(["love"], {}, 0).at(2300).neckLean);
  for (const extra of [
    { correction: true },
    { intensity: 0.21 },
    { reason: "tentative current clause" },
    { engine: "rules" },
  ])
    assert(!listen(["pride"], extra).at(2240).neckLean);
  assert(!listen(["joy", "love"]).at(2300).neckLean);
  const loss = hear("concerned", "current clause", {
    labels: ["disappointment"],
  });
  const pause = loss.at(1950);
  assert(pause.ly < -0.24 && pause.lip_pressor_l > 0.16);
  const returnLook = loss.at(2400);
  assert(
    Math.abs(returnLook.ly || 0) < 0.06 &&
      returnLook.inner_brow_raiser_l > 0.26,
  );
  assert(!returnLook.lip_corner_puller_l && !returnLook.jaw_drop);
  assert(
    !hear("concerned", "current clause", { labels: ["love"] }).at(2300)
      .lip_corner_puller_l,
  );
}
// Amusement breaks, is held back, then peeks through on just one side.
{
  const laugh = hear("amused", "confirmed current clause");
  const open = laugh.at(1980),
    held = laugh.at(2250),
    echo = laugh.at(2470);
  assert(open.jaw_drop > 0.06 && open.lip_corner_puller_l > 0.45);
  assert(held.jaw_drop < 0.015 && held.lip_pressor_r > 0.2);
  assert(held.cheek_raiser_l > 0.38 && held.lip_corner_puller_l < 0.21);
  assert(echo.lip_corner_puller_l > held.lip_corner_puller_l + 0.09);
  assert(echo.lip_corner_puller_l > echo.lip_corner_puller_r + 0.07);
  assert(!hear("amused", "tentative current clause").at(2250).lip_pressor_l);
  assert(!hear("amused", "current clause", {}, 0).at(2250).lip_pressor_l);
  assert(
    !hear("amused", "current clause", { correction: true }).at(2250)
      .lip_pressor_l,
  );
}
// Joy alone can hide a smile. Dominant, confirmed amusement opens into
// a laugh: lift before eye closure, then a smaller dip under raised cheeks.
{
  const cue = {
    labels: ["amusement", "joy"],
    nuance: "amused",
    intensity: 0.55,
  };
  const react = (extra = {}, frequency = 1, style = "balanced") =>
    hear(
      "happy",
      "confirmed current clause",
      { ...cue, ...extra },
      frequency,
      style,
    );
  const { c, at } = react();
  const lift = at(2000),
    peak = at(2100),
    dip = at(2460),
    back = at(2820);
  assert(lift.pitch > 4 && peak.pitch > lift.pitch, "laugh lifts, not a nod");
  assert.equal(c.gesture, "none");
  assert(peak.eyes_closed_l > 0.85 && peak.eyes_closed_r > 0.85);
  assert(peak.jaw_drop > 0.1 && !peak.lip_pressor_r);
  // The upper lip reveals the teeth on the rebound, not a held open jaw.
  assert(peak.upper_lip_raiser_l > 0.14);
  assert(dip.upper_lip_raiser_r > peak.upper_lip_raiser_r + 0.05);
  assert(!back.upper_lip_raiser_l);
  assert(
    dip.pitch < -3 && dip.eyes_closed_l < 0.4 && dip.cheek_raiser_l > 0.55,
  );
  assert(dip.jaw_drop > peak.jaw_drop && dip.lip_corner_puller_r > 0.38);
  assert(Math.abs(back.pitch || 0) < 0.3 && back.jaw_drop < 0.03);
  assert(!react().at(2100, 0).pitch);
  assert(react({}, 1, "playful").at(2100).pitch > peak.pitch);
  for (const quiet of [
    react({ labels: ["joy", "amusement"] }),
    react({ labels: ["amusement", "joy", "sadness"] }),
    react({ correction: true }),
    react({ reason: "tentative current clause" }),
    react({ intensity: 0.36 }),
    react({}, 0),
    react({}, 1, "reserved"),
  ])
    assert(!(quiet.at(2100).pitch > 1));
  assert(react({ labels: ["joy", "amusement"] }).at(2260).lip_pressor_r > 0.2);
  const repair = react();
  const visible = repair.at(2100);
  repair.c.sent(16000, true, 2100);
  assert(
    repair.c.receive(
      { ...repair.report, revision: 2, audio_end: 2.1, correction: true },
      2100,
    ),
  );
  assert.deepEqual(repair.at(2100), visible);
  assert(!repair.at(2460).upper_lip_raiser_l && !repair.at(2460).pitch);
}
// Compare the same expression on the listening and audio clocks.
{
  function expression(
    face,
    speaking,
    style = "balanced",
    frequency = 1,
    duration = 1.6,
  ) {
    if (!speaking) {
      const scene = hear(
        "happy",
        "confirmed current clause",
        { labels: [face === "tender" ? "love" : "amusement"] },
        frequency,
        style,
      );
      return (ms) => scene.at(1600 + ms);
    }
    const c = new Reactions(() => 0.5);
    c.temperament = style;
    c.settings.frequency = frequency;
    c.begin(msg.turn, true);
    const clock = { currentTime: 0, ended: false };
    const cue = { attitude: face, intensity: 0.6 };
    c.play(
      {
        ...cue,
        turn: msg.turn,
        segment: 0,
        utterance_id: face,
        accents: [{ ...cue, start: 0, end: duration }],
      },
      clock,
    );
    return (ms) => {
      clock.currentTime = ms / 1000;
      const o = {};
      c.apply(o, initial, 13000, 1);
      return o;
    };
  }
  // An amused aside: a brief crease over a smile, then a glance through
  // the reopening lids. Neither clock should drive the mouth from the gaze.
  const laugh = (...args) => expression("amused", ...args);
  for (const speaking of [false, true]) {
    const at = laugh(speaking);
    const grin = at(300),
      aside = at(580),
      back = at(1020);
    assert(grin.lip_corner_puller_l > 0.35 && !grin.lx);
    assert(Math.max(grin.brow_lowerer_l || 0, grin.brow_lowerer_r || 0) > 0.12);
    assert(Math.abs(aside.lx) > 0.43 && aside.lx === aside.rx);
    assert(!aside.eyes_closed_l && aside.cheek_raiser_l > 0.43);
    assert(!back.lx && !back.brow_lowerer_l && !back.brow_lowerer_r);
    assert(!laugh(speaking, "balanced", 0)(580).lx);
    assert(!laugh(speaking, "gentle")(580).lx);
    assert(Math.abs(laugh(speaking, "playful")(580).lx) > Math.abs(aside.lx));
    if (speaking) {
      assert.deepEqual(at(580), aside);
      assert(!aside.jaw_drop && !aside.lip_pressor_l);
      assert(!laugh(true, "balanced", 1, 0.55)(500).lx);
    }
  }
  // A tender smile reaches the brows as the eyes reopen, then the cheeks.
  // A shy dip hidden entirely by the blink cannot be seen by the listener.
  for (const speaking of [false, true]) {
    const warm = (style, frequency, duration) =>
      expression("tender", speaking, style, frequency, duration);
    const at = warm("balanced"),
      quiet = warm("reserved");
    const peak = at(540),
      late = at(780),
      rest = at(1320);
    assert(peak.inner_brow_raiser_l > rest.inner_brow_raiser_l + 0.15);
    assert(
      peak.eyes_closed_l < 0.16 &&
        late.cheek_raiser_l > rest.cheek_raiser_l + 0.12,
    );
    assert(!peak.ly && !peak.lx && !peak.jaw_drop && !peak.lip_pressor_l);
    assert(!quiet(260).ly && quiet(540).ly < -0.22 && !quiet(960).ly);
    const gentle = warm("gentle")(540),
      playful = warm("playful")(540);
    assert(gentle.inner_brow_raiser_l > peak.inner_brow_raiser_l + 0.07);
    assert(
      gentle.roll === peak.roll && gentle.eyes_closed_l === peak.eyes_closed_l,
    );
    assert(
      Math.abs(playful.outer_brow_raiser_l - playful.outer_brow_raiser_r) >
        0.18,
    );
    for (const p of [gentle, playful, quiet(540)]) {
      assert(!p.jaw_drop && !p.lip_pressor_l);
      assert(p.lip_corner_puller_l <= peak.lip_corner_puller_l);
    }
    assert(!warm("reserved", 0)(540).ly);
    if (speaking) {
      assert.deepEqual(at(540), peak);
      assert(!warm("reserved", 1, 0.6)(540).ly);
    }
  }
}
// Sustain a strong, aligned release after surprise through articulation.
{
  const release = (
    duration = 1.8,
    prior = "surprised",
    intensity = 0.59,
    frequency = 1,
    segment = 0,
  ) => {
    const c = new Reactions(() => 0.5);
    c.begin(msg.turn, true);
    c.settings.frequency = frequency;
    const clock = { currentTime: 0, ended: false };
    c.play(
      {
        turn: msg.turn,
        segment,
        utterance_id: "release",
        attitude: prior,
        intensity: 0.6,
        accents: [
          { start: 0, end: 0.9, attitude: prior, intensity: 0.6 },
          { start: 1, end: 1 + duration, attitude: "relieved", intensity },
        ],
      },
      clock,
    );
    const speech = new Speech();
    speech.bind("release", clock);
    speech.attach({
      version: 1,
      utterance_id: "release",
      visemes: [
        {
          family: "MBP",
          start: 1.2,
          end: 1.4,
          weights: { lip_pressor_l: 0.32 },
        },
        { family: "OU", start: 1.4, end: 1.6, weights: { lip_pucker_l: 0.55 } },
        { family: "A", start: 1.6, end: 1.8, weights: { jaw_drop: 0.4 } },
      ],
    });
    return (t) => {
      const out = {};
      clock.currentTime = 1 + t;
      c.apply(out, initial, 13000, 1);
      speech.apply(out, true);
      return out;
    };
  };
  const at = release();
  const closed = at(0.3),
    rounded = at(0.5),
    open = at(0.7);
  assert(closed.eyes_closed_l > 0.9 && open.eyes_closed_r > 0.9);
  assert(closed.lip_pressor_l === 0.32 && !closed.jaw_drop);
  assert(rounded.lip_pucker_l === 0.55 && open.jaw_drop === 0.4);
  // Hold through the last syllable, even at the classifier's usual 0.56.
  const relief = release(1.3, "surprised", 0.56);
  for (let ms = 160; ms <= 840; ms += 40) {
    const pose = relief(ms / 1000);
    assert(pose.eyes_closed_l > 0.85 && pose.eyes_closed_r > 0.85);
  }
  assert(at(1.05).eyes_closed_l < 0.12);
  assert.deepEqual(at(0.5), rounded);
  // The brow lifts just before the eyes reopen, then settles with them.
  const brief = release(1.299, "surprised", 0.56);
  // The head follows the closed eyes, peaking after the brow, then
  // returns before the next accent even on the shortest held release.
  const tilt = (t) => Math.abs(at(t).roll || 0);
  assert(tilt(0.16) < 0.05 && tilt(0.44) > 0.45);
  assert(tilt(0.84) > tilt(0.44) + 1 && tilt(1.02) > tilt(0.84));
  assert(tilt(1.02) > 2.4 && tilt(1.02) < 3);
  assert(tilt(1.32) > 1 && tilt(1.68) < 0.05);
  assert(Math.abs(relief(1).roll) > 2 && !relief(1.3).roll);
  const mirrored = release(1.8, "surprised", 0.59, 1, 1);
  assert.equal(mirrored(1.02).roll, -at(1.02).roll);
  assert.deepEqual(at(0.5), rounded);
  for (const side of ["l", "r"]) {
    const inner = "inner_brow_raiser_" + side;
    const outer = "outer_brow_raiser_" + side;
    const crest = relief(0.84);
    assert(crest[inner] > relief(0.6)[inner] + 0.07);
    assert(crest[outer] > 0.12 && crest[outer] > relief(0.96)[outer]);
    assert.equal(relief(0.6)[inner], brief(0.6)[inner]);
    assert.equal(relief(1.12)[inner], brief(1.12)[inner]);
    assert(!relief(1.12)[outer] && !brief(0.84)[outer]);
  }
  assert.deepEqual(at(0.7), open);
  for (const sample of [
    release(0.9),
    release(1.299),
    release(2, "happy"),
    release(2, "surprised", 0.3),
    release(2, "surprised", 0.6, 0),
  ]) {
    assert(sample(0.7).eyes_closed_l < 0.15);
    assert(!sample(0.96).roll);
    // Residual warmth from a happy line decays without a second lift.
    assert(sample(0.84).inner_brow_raiser_l < sample(0.6).inner_brow_raiser_l);
    assert(
      (sample(0.84).outer_brow_raiser_l || 0) <=
        (sample(0.6).outer_brow_raiser_l || 0),
    );
  }
}
// The smile subsides while the listener's head is still inclining.
{
  const warm = (frequency = 1, extra = {}) =>
    hear(
      "happy",
      "confirmed current clause",
      { labels: ["love"], ...extra },
      frequency,
    );
  const { at } = warm();
  const smile = at(2240),
    tilt = at(2500);
  assert(Math.abs(tilt.roll) > Math.abs(smile.roll) + 1.2);
  assert(tilt.lip_corner_puller_l < smile.lip_corner_puller_l * 0.62);
  assert(tilt.lip_corner_puller_r < smile.lip_corner_puller_r * 0.62);
  assert(tilt.cheek_raiser_l > 0.4 && !tilt.jaw_drop);
  // Keep a small closed smile through the incline, not a second grin.
  for (const style of ["balanced", "gentle", "reserved", "playful"]) {
    const listen = hear(
      "happy",
      "confirmed current clause",
      { labels: ["love"], intensity: 0.55, hold_ms: 1000 },
      1,
      style,
    );
    const poses = [620, 960, 1080, 1200, 1440].map((ms) =>
      listen.at(1600 + ms),
    );
    for (const side of ["l", "r"]) {
      const corners = poses.map((p) => p["lip_corner_puller_" + side]);
      assert(corners[2] > 0.46 * corners[0] && corners[1] < 0.6 * corners[0]);
      assert(corners[4] < 0.25 * corners[0]);
      for (let i = 1; i < corners.length; i++)
        assert(corners[i] <= corners[i - 1]);
      for (const p of poses) assert(!p.jaw_drop && !p["lip_pressor_" + side]);
    }
  }
  assert(!at(2500, 0).roll && !at(3160).roll);
  assert(
    !warm(0).at(2500).roll && !warm(1, { correction: true }).at(2500).roll,
  );
}
// Interest: settle on the speaker before leaning closer, not a search
// from side to side. Nervousness breaks eye contact before the head dips.
{
  const ask = (why = "confirmed question", extra = {}, freq = 1) =>
    hear("curious", why, { intensity: 0.42, ...extra }, freq);
  const q = ask();
  const focus = q.at(1760);
  assert(focus.ly < -0.1 && focus.ly === focus.ry && !focus.neckLean);
  const lean = q.at(2180);
  assert(lean.neckLean > 1.65 && Math.abs(lean.ly || 0) < 0.03);
  assert(lean.lid_tightener_r > 0.12 && !lean.lip_corner_puller_l);
  assert(!q.at(2180, 0).neckLean && !q.at(2950).neckLean);
  assert(!ask("tentative question").at(2180).neckLean);
  assert(!ask("question", { correction: true }).at(2180).neckLean);
  assert(!ask("question", {}, 0).at(1760).ly);
  const nervous = hear("concerned", "current clause", {
    labels: ["nervousness"],
  });
  const away = nervous.at(1800),
    back = nervous.at(2340);
  assert(Math.abs(away.lx) > 0.2 && away.ly < -0.13 && !away.pitch);
  assert(!back.lx && back.pitch < -1 && back.lip_pressor_l > 0.15);
  assert(!back.lip_corner_puller_l && !back.jaw_drop);
  nervous.c.clear();
  assert.deepEqual(nervous.at(2360), {});
}
// Nerves call for attention, not teasing. The quieter listener looks
// down longer, but reconnects before the speaker finishes.
{
  const nerves = (style, extra = {}, frequency = 1) =>
    hear(
      "concerned",
      "confirmed current clause",
      { intensity: 0.52, labels: ["nervousness"], ...extra },
      frequency,
      style,
    );
  const plain = nerves("balanced"),
    soft = nerves("gentle"),
    quiet = nerves("reserved"),
    light = nerves("playful");
  const focus = plain.at(1840),
    warm = soft.at(1840),
    away = quiet.at(1840);
  assert(warm.inner_brow_raiser_l > focus.inner_brow_raiser_l + 0.14);
  assert(Math.abs(warm.lx) < 0.08 && Math.abs(warm.ly) < 0.06);
  assert(away.ly < focus.ly - 0.1 && Math.abs(away.lx) < 0.17);
  const dip = plain.at(2120),
    held = quiet.at(2120),
    close = soft.at(2120);
  assert(held.ly < -0.14 && Math.abs(held.pitch) < Math.abs(dip.pitch) * 0.8);
  assert(close.neckLean > 1 && close.lip_pressor_l < dip.lip_pressor_l * 0.75);
  assert(!soft.at(2120, 0).neckLean);
  assert.deepEqual(light.at(1840), focus);
  assert.deepEqual(light.at(2120), dip);
  for (const o of [warm, away, close, held])
    assert(!o.jaw_drop && !o.lip_corner_puller_l && !o.lip_corner_puller_r);
  for (const style of ["gentle", "reserved"]) {
    assert.deepEqual(
      nerves(style, {}, 0).at(1840),
      nerves("balanced", {}, 0).at(1840),
    );
    for (const extra of [
      { correction: true },
      { reason: "tentative current clause" },
      { labels: ["caring", "nervousness"] },
    ]) {
      const o = nerves(style, extra).at(2120);
      assert(!o.neckLean && !o.ly);
    }
    const { c, report, at } = nerves(style);
    const start = at(1840);
    c.level(0.04, 1840);
    c.sent(7680, true, 1840);
    assert(
      c.receive(
        { ...report, revision: 2, audio_end: 1.84, intensity: 0.6 },
        1840,
      ),
    );
    assert.deepEqual(at(1840), start);
    assert(Math.abs(at(2390).ly || 0) < 0.02);
    c.clear();
    assert.deepEqual(at(2410), {});
  }
}
// Confusion: a second fixation, not a second nod or a positive answer.
{
  const puzzled = (reason, extra = {}) =>
    hear("concerned", reason, { labels: ["confusion"], ...extra });
  const { at } = puzzled("current clause");
  const first = at(1780),
    second = at(2140);
  assert(first.ly > 0.22 && Math.abs(first.lx) > 0.3 && !first.yaw);
  assert(second.lx * first.lx < -0.035 && second.yaw * first.lx > 0.5);
  assert(!second.lip_corner_puller_l && second.lip_pressor_r > 0.15);
  assert(!at(2140, 0).yaw && Math.abs(at(2140, 0).lx) > 0.1);
  assert(!at(2700).lx);
  assert(!puzzled("pending negation").at(1780).lx);
  assert(!puzzled("current clause", { correction: true }).at(1780).lx);
}
// A fresh final Listener can confirm the same reading under a broader name.
// A laugh already held back must not turn into a second full smile.
function finalReading(turn, t, changes = {}) {
  const { c, report } = turn;
  assert(
    c.receive(
      {
        ...report,
        phase: "thinking",
        audio_end: 0,
        reason: "current clause",
        ...changes,
      },
      t,
    ),
  );
}
function laughAtEnd() {
  const turn = hear("happy", "confirmed current clause", {
    labels: ["amusement", "joy"],
    nuance: "amused",
    intensity: 0.55,
  });
  turn.at(2200);
  turn.c.finish(2200);
  return turn;
}
{
  const final = laughAtEnd(),
    silent = laughAtEnd();
  for (let t = 2200; t <= 4100; t += 20) {
    if (t === 2480) finalReading(final, t);
    const expected = silent.at(t);
    const actual = final.at(t);
    assert.deepEqual(actual, expected, `final replay at ${t}`);
  }
  assert.equal(final.c.decision, "current clause");
  assert.equal(final.c.revision, 1);
  const reversal = laughAtEnd();
  finalReading(reversal, 2480, {
    attitude: "concerned",
    labels: ["sadness"],
    nuance: "compassion",
  });
  const changed = reversal.at(2900);
  assert(!changed.lip_corner_puller_l && changed.brow_lowerer_l > 0.3);
}
// The mouth finishes first. Only the relevant upper face settles slowly.
{
  const laugh = laughAtEnd();
  const quiet = laugh.at(3200);
  assert(
    quiet.cheek_raiser_l > 0.13 &&
      !quiet.lip_corner_puller_l &&
      !quiet.jaw_drop,
  );
  assert(!quiet.lip_pressor_r && !quiet.eyes_closed_l && !quiet.roll);
  assert(!laugh.at(4300).cheek_raiser_l);
  const worried = hear("concerned", "current clause", {
    labels: ["sadness"],
    nuance: "compassion",
  });
  worried.at(2080);
  worried.c.finish(2080);
  const trace = worried.at(3240);
  assert(
    trace.inner_brow_raiser_l > 0.18 &&
      !trace.lip_corner_depressor_l &&
      !trace.lip_pressor_l,
  );
  assert(!worried.at(4760).inner_brow_raiser_l);
  const relief = hear("relieved", "confirmed resolution");
  relief.c.finish(2200);
  assert(
    relief.at(3210).cheek_raiser_l > 0.09 &&
      !relief.at(3210).lip_corner_puller_l,
  );
  for (const extra of [{ correction: true }, { engine: "rules" }]) {
    const other = hear("concerned", "current clause", extra);
    other.c.finish(2080);
    assert(!other.at(3240).inner_brow_raiser_l);
  }
}
// Thinking has its own frown and sideways glance. A warm release should
// yield to those channels progressively, without overriding manual controls.
{
  const { c } = laughAtEnd();
  const think = conversation(initial, "thinking");
  const base = {
    brow_lowerer_l: 0.31,
    lip_pressor_l: 0.068,
    lx: 0.29,
    rx: 0.29,
    ly: 0.17,
    ry: 0.17,
  };
  function thinkingAt(t, p = think) {
    const o = { ...base };
    c.apply(o, p, t, 1);
    return o;
  }
  const settling = thinkingAt(2650);
  assert(settling.brow_lowerer_l < 0.13 && settling.lx < 0.14);
  assert(settling.lip_pressor_l < 0.04 && settling.ly < 0.1);
  assert(thinkingAt(3210).brow_lowerer_l > settling.brow_lowerer_l);
  const manual = thinkingAt(2650, { ...think, ...base, weights: base });
  for (const key in base) assert.equal(manual[key], base[key]);
  const later = thinkingAt(4300);
  for (const key in base) assert.equal(later[key], base[key]);
  c.arm();
  c.begin(4);
  assert(!thinkingAt(4380).cheek_raiser_l);
}
// A fright takes the breath away before the neck draws back. Frustration
// breaks eye contact briefly but doesn't recoil or bare the teeth.
{
  const listen = (label, extra = {}, frequency = 1) =>
    hear(
      "concerned",
      "confirmed current clause",
      { labels: [label], intensity: 0.52, ...extra },
      frequency,
    );
  const fear = listen("fear");
  const start = fear.at(1770),
    peak = fear.at(1950),
    late = fear.at(2420);
  assert(
    start.upper_lid_raiser_l > 0.42 && !start.neckLean,
    "eyes lead the recoil",
  );
  assert(peak.breath > 0.34 && peak.neckLean < -1.25);
  assert(
    late.neckLean > -0.5 &&
      late.jaw_drop < 0.06 &&
      late.inner_brow_raiser_l > 0.26,
  );
  assert(!fear.at(1950, 0).neckLean);
  const frustrated = listen("annoyance");
  const glance = frustrated.at(1870),
    back = frustrated.at(2270);
  assert(Math.abs(glance.lx) > 0.25 && glance.ly < -0.11 && !glance.neckLean);
  assert(!back.lx && !back.lip_corner_puller_l && back.lip_pressor_l > 0.24);
  assert(frustrated.at(2480).lip_pressor_l < back.lip_pressor_l * 0.55);
  assert(!listen("anger").at(1870).lx);
  for (const [extra, frequency] of [
    [{ intensity: 0.19 }, 1],
    [{ reason: "tentative current clause" }, 1],
    [{ correction: true }, 1],
    [{ engine: "rules" }, 1],
    [{}, 0],
  ]) {
    assert(!listen("annoyance", extra, frequency).at(1870).lx);
    assert(!listen("fear", extra, frequency).at(1950).neckLean);
  }
}
// The same broad Horizon decision can describe very different reactions.
{
  const listen = (label, reason = "confirmed current clause", extra = {}) =>
    hear("concerned", reason, { labels: [label], ...extra });
  const fear = listen("fear");
  const alert = fear.at(1960);
  assert(alert.upper_lid_raiser_l > 0.4, "fear opens the eyes");
  assert(alert.lip_stretcher_l > 0.18 && !alert.lip_corner_puller_l);
  assert(listen("disgust").at(1960).nose_wrinkler_l > 0.3);
  assert(listen("anger").at(1960).lip_pressor_r > 0.2);
  assert(listen("embarrassment").at(1960).cheek_raiser_l > 0.18);
  assert(
    !listen("disgust", "tentative current clause").at(1960).nose_wrinkler_l,
  );
  assert(!listen("disgust", "low confidence").at(1960).nose_wrinkler_l);
  assert(
    !listen("disgust", "current clause", { intensity: 0.19 }).at(1960)
      .nose_wrinkler_l,
  );
  assert(
    !listen("disgust", "current clause", { engine: "rules" }).at(1960)
      .nose_wrinkler_l,
  );
  assert(
    !hear("attentive", "new topic", { labels: ["disgust"] }).at(1960)
      .nose_wrinkler_l,
  );
  fear.c.level(0.04, 1960);
  fear.c.sent(12800, true, 1960);
  assert(
    fear.c.receive(
      { ...fear.report, audio_end: 2, revision: 2, labels: ["disgust"] },
      1960,
    ),
  );
  assert.deepEqual(fear.at(1960), alert);
  assert(
    fear.at(2360).nose_wrinkler_l > 0.3,
    "new label under unchanged attitude",
  );
}
// Rearming the mic does not erase the last reaction. Test the actual face,
// not the head gesture (whose strength already varies independently).
{
  const c = new Reactions(() => 0.5);
  function repeat(turn, correction = false) {
    c.arm();
    c.begin(turn);
    for (let t = 0; t <= 1000; t += 20) c.level(0.03, t);
    c.sent(32000, true, 1000);
    const event = {
      ...msg,
      turn,
      correction,
      engine: "Horizon",
      attitude: "relieved",
      reason: "confirmed resolution",
    };
    assert(c.receive(event, 1000));
    const at = (age) => {
      const out = {};
      c.apply(out, pose, 1000 + age, 1);
      return out;
    };
    const early = at(220);
    c.level(0.03, 1300);
    c.sent(9600, true, 1300);
    assert(c.receive({ ...event, revision: 2, audio_end: 1.3 }, 1300));
    const late = at(540);
    assert(late.lip_corner_puller_l > 0.17);
    return [
      early.lip_corner_puller_l || 0,
      early.eyes_closed_l || 0,
      late.eyes_closed_l || 0,
    ];
  }
  const first = repeat(1);
  assert(repeat(2, true)[1] < 0.1);
  const group = [first, repeat(3), repeat(4)];
  assert(
    Math.max(...group.map((a) => a[0])) - Math.min(...group.map((a) => a[0])) >
      0.2,
    "vary smile timing",
  );
  assert(
    group.some((a) => a[1] < 0.1),
    "keep eye contact",
  );
  assert(
    group.some((a) => a[2] > 0.7),
    "hold the blink through the smile",
  );
  let previous = group[2];
  for (let turn = 5; turn < 24; ++turn) {
    const next = repeat(turn);
    assert.notDeepEqual(next, previous);
    previous = next;
  }
  c.setRandom(() => 0.5);
  assert.deepEqual(repeat(24), first, "deterministic simulation rewind");
}
// Averted eyes can return before the head or linger, independently of
// the gesture controller. Never fake an acknowledgement during embarrassment.
{
  const { c, at, report } = hear("concerned", "current clause", {
    labels: ["embarrassment"],
  });
  const looks = [],
    tilts = [];
  for (let i = 0; i < 3; i++) {
    const t = 1600 + 2200 * i;
    if (i) {
      for (let j = t - 2180; j <= t; j += 20) c.level(0.03, j);
      c.sent(70400, true, t);
      assert(c.receive({ ...report, revision: i + 1, audio_end: t / 1000 }, t));
    }
    looks.push(Math.abs(at(t + 460).ly || 0));
    tilts.push(Math.abs(at(t + 600).roll || 0));
    assert(!at(t + 600, 0).yaw);
    assert.equal(c.gesture, "none");
    at(t + 2000);
  }
  assert(
    Math.max(...looks) - Math.min(...looks) > 0.24,
    "vary gaze depth and duration",
  );
  assert(
    Math.max(...tilts) - Math.min(...tilts) > 3,
    "vary head follow-through",
  );
}
// Small, independent beats inside a single reading, not one full-face lerp.
{
  const relief = hear("relieved", "confirmed resolution");
  const early = relief.at(1740),
    mid = relief.at(1910),
    late = relief.at(2220);
  assert(early.eyes_closed_l > 0.72 && early.lip_corner_puller_l < 0.09);
  assert(mid.eyes_closed_l > 0.85 && mid.lip_corner_puller_l > 0.2);
  assert(mid.lip_corner_puller_l !== mid.lip_corner_puller_r);
  assert(late.eyes_closed_l < 0.15 && late.lip_corner_puller_r > 0.3);
  const quiet = hear("relieved", "confirmed resolution", {}, 0);
  assert(quiet.at(1910).eyes_closed_l < 0.1);
  const shy = hear("concerned", "current clause", {
    labels: ["embarrassment"],
  });
  const glance = shy.at(1720),
    tilt = shy.at(2110);
  assert(
    Math.abs(glance.lx) > 0.18 && glance.lx === glance.rx && glance.ly < -0.15,
  );
  assert(Math.abs(glance.yaw || 0) < 0.5 && Math.abs(tilt.yaw) > 3);
  assert(!shy.at(2110, 0).yaw);
  const surprise = hear("happy", "confirmed current clause", {
    labels: ["surprise"],
  });
  assert(surprise.at(1750).upper_lid_raiser_l > 0.42);
  assert((surprise.at(1750).lip_corner_puller_l || 0) < 0.05);
  const smile = surprise.at(2200);
  assert(smile.lip_corner_puller_l > 0.55);
  assert(smile.outer_brow_raiser_l > 0.34);
  surprise.c.level(0.04, 2200);
  surprise.c.sent(19200, true, 2200);
  assert(
    surprise.c.receive(
      { ...surprise.report, revision: 2, audio_end: 2.2 },
      2200,
    ),
  );
  assert.deepEqual(surprise.at(2200), smile);
  assert(surprise.at(2460).upper_lid_raiser_l < 0.14);
  const manual = { lx: 0.31, rx: -0.1, yaw: 2, eyes_closed_l: 1 };
  const out = { ...manual };
  shy.c.apply(
    out,
    { ...pose, ...manual, weights: { eyes_closed_l: 1 } },
    2110,
    1,
  );
  for (const key in manual) assert.equal(out[key], manual[key]);
}
// Real Horizon can emit an unfinished clause and a tentative resolution
// between two strong readings. Only the eyebrows may bridge this gap.
function waitForNews({
  bridge = "incomplete",
  label = "sadness",
  correction = false,
  engine = "Horizon",
  late = 0,
} = {}) {
  const { c, at, report } = hear("concerned", "confirmed current clause", {
    labels: [label],
    nuance: "compassion",
    intensity: 0.52,
    engine,
  });
  let stamp = 1600;
  const send = (t, revision, attitude, intensity, reason, extra = {}) => {
    for (let j = stamp + 20; j <= t; j += 20) {
      c.level(0.03, j);
      at(j);
    }
    c.sent((t - stamp) * 32, true, t);
    stamp = t;
    assert(
      c.receive(
        {
          ...report,
          revision,
          audio_end: t / 1000,
          attitude,
          intensity,
          reason,
          labels: ["neutral"],
          nuance: "",
          ...extra,
        },
        t,
      ),
    );
  };
  send(2800, 2, "concerned", 0.18, bridge, { correction });
  const waiting = at(4900);
  send(5200 + late, 3, "concerned", 0.19, "tentative resolution");
  const tentative = at(5780 + late);
  send(5800 + late, 4, "relieved", 0.48, "confirmed resolution");
  const smile = at(6300 + late);
  const secondary = c.secondary;
  send(6420 + late, 5, "relieved", 0.57, "resolution");
  const settled = at(7300 + late);
  return { waiting, tentative, smile, secondary, settled };
}
{
  const { waiting, tentative, smile, secondary, settled } = waitForNews();
  assert(
    waiting.brow_lowerer_l > 0.12,
    "stay concerned across the unfinished sentence",
  );
  for (const p of [waiting, tentative])
    assert(!p.lip_corner_puller_l && !p.jaw_drop);
  assert(!waiting.lip_corner_depressor_l, "do not hold the whole face");
  assert(
    smile.brow_lowerer_l > 0.1 && smile.brow_lowerer_l < waiting.brow_lowerer_l,
  );
  assert(smile.lip_corner_puller_l > 0.3 && !smile.lip_corner_depressor_l);
  assert.equal(secondary, "concerned");
  assert(!settled.brow_lowerer_l, "refinements must not restart the trace");
  for (const option of [
    { bridge: "new topic" },
    { bridge: "pending negation" },
    { correction: true },
    { label: "disgust" },
    { engine: "rules" },
    { late: 4400 },
  ]) {
    const control = waitForNews(option);
    assert(
      !control.smile.brow_lowerer_l && !control.secondary,
      JSON.stringify(option),
    );
  }
}
// Only a suspended thought after established concern should break eye contact.
function suspended(frequency = 1, reason = "incomplete", extra = {}) {
  const { c, at, report } = hear(
    "concerned",
    "confirmed current clause",
    {},
    frequency,
  );
  let stamp = 1600;
  function update(t, changes = {}) {
    c.level(0.03, t);
    c.sent((t - stamp) * 32, true, t);
    stamp = t;
    assert(
      c.receive(
        {
          ...report,
          revision: t,
          audio_end: t / 1000,
          reason,
          intensity: 0.18,
          ...changes,
        },
        t,
      ),
    );
  }
  at(2640);
  update(2800, extra);
  return { c, at, update };
}
{
  const { c, at, update } = suspended();
  assert(!at(2950).lx);
  const glance = at(3200);
  assert(Math.abs(glance.lx) > 0.24 && glance.ly < -0.22, "eyes lead");
  assert(!glance.yaw && !glance.neckLean);
  update(3300);
  const following = at(3600);
  assert(Math.abs(following.yaw) > 3 && following.neckLean > 0.6);
  assert(following.lx * following.yaw < 0, "eyes return before head");
  const poised = at(4500);
  assert(!poised.yaw && Math.abs(poised.roll) > 2 && poised.neckLean > 1);
  assert(poised.breath > 0.35 && !poised.pitch && !poised.jaw_drop);
  assert.equal(c.gesture, "none");
  assert(!at(4500, 0).neckLean && !at(4500, 0).roll);
  for (const other of [
    suspended(0),
    suspended(1, "tentative resolution"),
    suspended(1, "incomplete", { correction: true }),
  ]) {
    assert(!other.at(3200).lx && !other.at(4500).neckLean);
  }
  update(7000);
  assert(!at(7700).neckLean && !at(7700).breath);
}
// Resolve from the exact pose, independent of how often the renderer ran.
{
  const resolution = {
    attitude: "relieved",
    intensity: 0.48,
    reason: "confirmed resolution",
  };
  const good = suspended(),
    bad = suspended();
  const before = good.at(5200);
  good.update(5200, resolution);
  bad.update(5200, { reason: "current clause", intensity: 0.52 });
  for (const branch of [good, bad]) {
    const boundary = branch.at(5200);
    for (const key of ["neckLean", "roll", "breath", "ly"])
      assert.equal(boundary[key], before[key]);
  }
  assert(good.at(6000).breath < -0.3 && good.at(6000).neckLean < 0);
  assert(!good.at(6800).neckLean);
  assert(bad.at(5450).ly < -0.22 && bad.at(5450).neckLean <= before.neckLean);
  const bowed = bad.at(6060);
  assert(bowed.neckLean > 3 && !bowed.lip_corner_puller_l && !bowed.pitch);
  assert(!bad.at(7560).neckLean);
  const interrupted = suspended();
  const glance = interrupted.at(3190);
  interrupted.update(3190, { correction: true });
  assert.equal(interrupted.at(3190).lx, glance.lx);
  assert(!interrupted.at(3550).lx && !interrupted.at(3550).neckLean);
  const manual = {
    yaw: 2,
    pitch: 3,
    roll: -4,
    lx: 0.2,
    ly: -0.2,
    rx: 0.2,
    ry: -0.2,
  };
  const out = { ...manual };
  suspended().c.apply(out, { ...pose, ...manual }, 3600, 1);
  for (const key in manual) assert.equal(out[key], manual[key]);
  assert(!out.neckLean);
}
// Concern is held in the brow; the corners relax into a brief lip press.
{
  const { at } = hear("concerned", "confirmed current clause", {
    intensity: 0.52,
  });
  const onset = at(1950),
    held = at(2370);
  assert(onset.lip_corner_depressor_l > 0.32);
  assert(held.lip_corner_depressor_l < onset.lip_corner_depressor_l * 0.6);
  assert(held.lip_pressor_l > 0.12 && held.brow_lowerer_l > 0.35);
  assert(!held.jaw_drop && !held.lip_corner_puller_l);
  assert(!hear("concerned", "incomplete").at(2370).lip_pressor_l);
  assert(
    !hear("concerned", "current clause", { correction: true }).at(2370)
      .lip_pressor_l,
  );
}
// Further partials just after bad news must not snap the neck to neutral.
{
  const { c, at, update } = suspended();
  update(5200, { reason: "current clause", intensity: 0.52 });
  const before = at(6000);
  update(6000);
  assert.equal(at(6000).neckLean, before.neckLean);
  c.finish(6020);
  assert(at(6020).neckLean > 3 && !at(6400).neckLean);
}
// The detailed face (afraid) can differ from its broad attitude (concerned).
// A duplicate observation must neither cancel nor restart its decay.
{
  const { c, at, report } = hear("concerned", "current clause", {
    labels: ["fear"],
  });
  at(2000);
  c.level(0.03, 2100);
  c.sent(16000, true, 2100);
  assert(c.receive({ ...report, revision: 2, audio_end: 2.1 }, 2100));
  assert(at(4300).inner_brow_raiser_l > 0.1);
  assert(!at(7640).inner_brow_raiser_l);
}
// A late end-of-turn must ease the brow floor away, not drop it on one paint.
{
  const { c, at } = hear("concerned", "confirmed current clause");
  const before = at(4100);
  assert(before.brow_lowerer_l > 0.1);
  c.finish(4100);
  assert.equal(at(4100).brow_lowerer_l, before.brow_lowerer_l);
  assert(at(4210).brow_lowerer_l < before.brow_lowerer_l);
  assert(!at(4450).brow_lowerer_l);
}
// Transcription repairs shouldn't trigger a new avoidance gesture. A revised
// signal still fades from the visible face, including a partial blink.
{
  const repair = hear("concerned", "current clause", {
    labels: ["disgust"],
    correction: true,
  });
  const fixed = repair.at(1930);
  assert(fixed.nose_wrinkler_l > 0.3 && !fixed.yaw && !fixed.lx);
  const { c, report, at } = hear("relieved", "confirmed resolution");
  const blink = at(1880);
  c.level(0.04, 1880);
  c.sent(8960, true, 1880);
  assert(
    c.receive(
      {
        ...report,
        revision: 2,
        audio_end: 1.88,
        correction: true,
        attitude: "concerned",
        labels: ["fear"],
        reason: "current clause",
      },
      1880,
    ),
  );
  assert.deepEqual(at(1880), blink);
  const revised = at(2240);
  assert(
    !revised.eyes_closed_l &&
      !revised.lip_corner_puller_l &&
      revised.upper_lid_raiser_l > 0.4,
  );
  c.clear();
  assert.deepEqual(at(2260), {});
  const disgust = hear("concerned", "current clause", { labels: ["disgust"] });
  assert(disgust.at(2000).upper_lip_raiser_l > 0.2);
  disgust.c.play(
    {
      turn: 3,
      segment: 0,
      utterance_id: "next",
      attitude: "neutral",
      intensity: 0,
      accents: [],
    },
    { currentTime: 0, ended: false },
  );
  assert(!disgust.at(2010).upper_lip_raiser_l);
}
{
  const { c, report, at } = hear("happy", "confirmed current clause");
  assert.equal(c.gesture, "nod");
  assert(at(1890).pitch < -7 && at(1890).pitch > -9);
  assert.equal(at(1890, 0.5).pitch, at(1890).pitch / 2);
  assert(at(1910, 1.75).pitch >= -10);
  const twice = hear("amused", "confirmed current clause", {}, 1.5);
  const firstDip = twice.at(1810).pitch;
  assert(firstDip < -6);
  assert(!twice.at(2020).pitch);
  assert(twice.at(2230).pitch > firstDip && twice.at(2230).pitch < -4);
  assert(!at(1890, 0).pitch);
  const mid = at(1890).pitch;
  assert(
    c.receive(
      { ...report, revision: 2, attitude: "concerned", correction: true },
      1890,
    ),
  );
  assert.equal(at(1890).pitch, mid);
  assert(!at(2070).pitch && c.gesture === "none");
  assert.equal(
    hear("relieved", "resolution", { gesture: "slow_blink" }).c.gesture,
    "single_nod",
  );
  assert.equal(
    hear("amused", "current clause", {}, 1.5).c.gesture,
    "double_nod",
  );
  assert.equal(
    hear("happy", "confirmed current clause", {}, 0).c.gesture,
    "none",
  );
  function extend({ c, report }, update = {}) {
    for (let t = 1620; t <= 2200; t += 20) c.level(0.03, t);
    c.sent(19200, true, 2200);
    assert(
      c.receive({ ...report, ...update, audio_end: 2.2, revision: 2 }, 2200),
    );
  }
  // ASR may correct a word while preserving the same semantic resolution.
  const repair = hear("concerned", "tentative resolution", { intensity: 0.19 });
  extend(repair, {
    attitude: "relieved",
    reason: "resolution",
    correction: true,
    intensity: 0.48,
  });
  assert.equal(repair.c.gesture, "single_nod");
  const question = hear("curious", "tentative question", { intensity: 0.19 });
  extend(question, { reason: "question", intensity: 0.42 });
  assert.equal(question.c.gesture, "head_tilt");
  const isolated = hear("attentive", "neutral fact");
  isolated.c.level(0, 1800);
  assert.equal(isolated.c.gesture, "none");
  const fact = hear("attentive", "neutral fact", { intensity: 0.18 });
  extend(fact);
  assert.equal(fact.c.gesture, "none");
  fact.c.level(0, 2400);
  assert.equal(fact.c.gesture, "single_nod");
  assert(fact.at(2700).pitch < -5);
  const late = hear("attentive", "neutral fact");
  extend(late);
  for (let t = 2220; t <= 3200; t += 20) late.c.level(0.03, t);
  late.c.level(0, 3400);
  assert.equal(late.c.gesture, "none");
  for (const [a, why, extra] of [
    ["attentive", "pending negation"],
    ["attentive", "ambiguous confirmation"],
    ["attentive", "incomplete"],
    ["attentive", "tentative current clause"],
    ["happy", "current clause", { correction: true }],
    ["concerned", "confirmed current clause"],
    ["attentive", "neutral fact", { correction: true }],
    ["curious", "confirmed question"],
    ["attentive", "neutral fact", { labels: ["grief"] }],
  ]) {
    const { c, at } = hear(a, why, extra);
    c.level(0, 1800);
    assert(!c.gesture.includes("nod"), why);
    if (a === "curious") assert(at(1900).roll > 2.6);
  }
}
// Test the *composed* face with natural gains and no head movement. Modest
// decisions are common on the first useful partial, not just in the gallery.
function held(attitude, intensity, gain = 1, manual = {}) {
  const control = new Reactions(() => 0.5);
  control.settings.listen = gain;
  control.arm();
  control.begin(msg.turn);
  for (let t = 0; t <= 1000; t += 20) control.level(0.04, t);
  control.sent(32000, true, 1000);
  assert(control.receive({ ...msg, attitude, intensity }, 1000));
  const out = { ...manual };
  control.apply(out, { ...pose, weights: manual }, 1240, 0);
  return out;
}
// Former Expressive settings migrate, not custom combinations or new manual values.
{
  const saved = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const old = {
    listen: 1.3,
    speak: 1.3,
    frequency: 1.3,
    patience: 2100,
    enabled: false,
  };
  let value = old;
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: () => JSON.stringify(value) },
  });
  try {
    const c = new Reactions();
    c.configure("old");
    assert.deepEqual(c.settings, {
      ...old,
      listen: 1.75,
      speak: 1.55,
      frequency: 1.5,
    });
    const loud = held("concerned", 0.52, c.settings.listen);
    assert(
      loud.brow_lowerer_l > held("concerned", 0.52, 1.3).brow_lowerer_l * 1.15,
    );
    assert(!loud.lip_corner_puller_l && loud.inner_brow_raiser_l <= 1);
    assert(!held("surprised", 0.7, 2, { eyes_closed_l: 1 }).upper_lid_raiser_l);
    assert.equal(
      held("concerned", 0.52, 2, { brow_lowerer_l: 0.1 }).brow_lowerer_l,
      0.1,
    );
    for (const changes of [
      { speak: 1.15 },
      { version: 2 },
      { listen: 2, speak: 1.85 },
    ]) {
      value = { ...old, ...changes };
      c.configure("custom");
      assert.deepEqual(c.settings, {
        ...old,
        listen: value.listen,
        speak: value.speak,
      });
    }
    value = { listen: 2.1, speak: -1, frequency: 2 };
    c.configure("invalid");
    assert.deepEqual(c.settings, new Reactions().settings);
  } finally {
    if (saved) Object.defineProperty(globalThis, "localStorage", saved);
    else delete globalThis.localStorage;
  }
}
const worry = held("concerned", 0.38);
assert(worry.brow_lowerer_l > 0.36 && worry.lip_corner_depressor_r > 0.35);
assert(!worry.lip_corner_puller_l && !worry.roll);
assert(held("concerned", 0.7).brow_lowerer_l > worry.brow_lowerer_l);
assert(held("concerned", 0.1).brow_lowerer_l < 0.2);
assert(!held("concerned", 0.7, 0).brow_lowerer_l);
assert.equal(
  held("concerned", 0.7, 1, { brow_lowerer_l: 0.12 }).brow_lowerer_l,
  0.12,
);
const relief = held("relieved", 0.55),
  joy = held("happy", 0.51);
assert(relief.lip_corner_puller_l > 0.27 && relief.lip_corner_puller_l < 0.45);
assert(joy.lip_corner_puller_l > 0.58 && joy.cheek_raiser_l > 0.42);
assert(joy.lid_tightener_l > 0.15);
assert(!held("surprised", 0.7, 1, { eyes_closed_l: 1 }).upper_lid_raiser_l);
// Measure an actual reversal and a correction arriving mid-crossfade.
{
  const c = new Reactions(() => 0.5);
  c.begin(3, true);
  c.finish(0);
  const decide = (t, revision, attitude) =>
    assert(
      c.receive(
        { ...msg, audio_end: 0, phase: "thinking", revision, attitude },
        t,
      ),
    );
  const sample = (t) => {
    const o = {};
    c.apply(o, initial, t, 0);
    return [o.brow_lowerer_l || 0, o.lip_corner_puller_l || 0];
  };
  decide(0, 1, "concerned");
  const first = sample(300);
  decide(300, 2, "happy");
  assert.deepEqual(sample(300), first);
  const steps = Array.from({ length: 21 }, (_, i) => sample(300 + i * 20));
  const peak = Math.max(
    ...steps.slice(1).map((w, i) => Math.abs(w[1] - steps[i][1])),
  );
  console.log("crossfade peak smile change per 20ms", peak);
  assert(peak < 0.08 && steps[6][1] > 0.06 && steps[10][0] > 0.1);
  assert(steps[20][1] > 0.7);
  decide(700, 3, "concerned");
  const partial = sample(810);
  decide(810, 4, "attentive");
  assert.deepEqual(sample(810), partial);
}
assert(rx.receive(msg, 2100));
assert(!rx.receive(msg, 2110));
assert(!rx.receive({ ...msg, revision: 2, intensity: NaN }, 2120));
assert(frame(2320).brow_lowerer_l > 0.16);
assert.equal(frame(2330).lip_corner_puller_l || 0, 0);
assert(rx.receive({ ...msg, revision: 2, attitude: "relieved" }, 2350));
assert(frame(2630).lip_corner_puller_l > 0.03);
// After the normal transition, the *held* relief still carries some worry
// in the brows, but not the old downward pull on the lips.
const blended = frame(2790);
assert(blended.brow_lowerer_l > 0.08 && blended.brow_lowerer_l < 0.25);
assert(!blended.lip_corner_depressor_l && blended.lip_corner_puller_l > 0.28);
assert.equal(rx.secondary, "concerned");
assert(frame(3320).brow_lowerer_l < blended.brow_lowerer_l);
assert(!rx.receive({ ...msg, revision: 3 }, 3350));
rx.clear();
assert.equal(rx.secondary, "");
assert(!rx.receive({ ...msg, revision: 4 }, 3351));
// A correction or a loss supersedes warmth. A repeated partial cannot
// restart the secondary layer and extend a stale reading indefinitely.
{
  const c = new Reactions(() => 0.5);
  c.arm();
  c.begin(3);
  const decide = (t, revision, attitude, intensity = 0.6) => {
    for (let i = 3; i >= 0; i--) c.level(0.04, t - 20 * i);
    c.sent(6400, true, t);
    assert(
      c.receive(
        { ...msg, revision, attitude, intensity, audio_end: revision * 0.2 },
        t,
      ),
    );
  };
  const at = (t) => {
    const o = {};
    c.apply(o, initial, t, 1);
    return o;
  };
  decide(0, 1, "relieved");
  at(350);
  decide(400, 2, "happy");
  at(870);
  assert.equal(c.secondary, "relieved");
  decide(900, 3, "happy", 0.41);
  at(1120);
  assert.equal(c.secondary, "relieved");
  at(1640);
  assert.equal(c.secondary, "");
  decide(1660, 4, "concerned");
  const sad = at(2060);
  assert(!sad.lip_corner_puller_l && !sad.cheek_raiser_l && !c.secondary);
  decide(2070, 5, "attentive", 0.18);
  at(2460);
  assert.equal(c.secondary, "");
}
const clock = { currentTime: 0.3, ended: false };
const id = { turn: 5, segment: 2, utterance_id: "x" };
const expression = {
  ...id,
  attitude: "happy",
  intensity: 0.65,
  accents: [{ start: 0.75, end: 1.55, attitude: "curious", intensity: 0.6 }],
};
const plan = readPlan({ ...id, expression }, 2);
assert(plan);
{
  const c = new Reactions();
  c.begin(id.turn, true);
  const media = { currentTime: 0, ended: false };
  c.play(
    {
      ...plan,
      accents: [
        { start: 0.17, end: 0.24, attitude: "concerned", intensity: 0.7 },
        { start: 0.24, end: 1, attitude: "curious", intensity: 0.5 },
      ],
    },
    media,
  );
  const at = (sec) => {
    media.currentTime = sec;
    const o = {};
    c.apply(o, initial, 0, 1);
    return o.lip_corner_puller_l || 0;
  };
  const mid = at(0.239);
  assert(mid > 0.12 && Math.abs(mid - at(0.24)) < 0.01);
  assert.equal(at(0.6), 0);
  assert.equal(at(0.239), mid);
}
for (const bad of [
  { turn: 6 },
  { utterance_id: "zz" },
  { segment: 3 },
  { intensity: NaN },
  { accents: [{ ...expression.accents[0], end: 4 }] },
])
  assert(!readPlan({ ...id, expression: { ...expression, ...bad } }, 2));
rx.begin(5, true);
rx.play(plan, clock);
const face = () => {
  const o = {};
  rx.apply(o, conversation(initial, "speaking"), performance.now(), 0);
  return o;
};
const first = face();
assert(first.lip_corner_puller_l > 0.25);
rx.play(plan, clock);
assert.deepEqual(first, face());
clock.currentTime = 1.1;
assert(face().outer_brow_raiser_l > 0.2);
assert(face().cheek_raiser_l > 0.05);
assert.equal(rx.secondary, "happy");
assert(!face().roll);
clock.currentTime = 0.3;
assert.deepEqual(first, face());
assert.equal(rx.secondary, "");
const speech = new Speech();
for (const family of ["MBP", "FV", "OU"]) {
  speech.attach({
    version: 1,
    utterance_id: "x",
    spoken_text: "Papa prépare un bon petit plat",
    visemes: [{ start: 0, end: 0.6, family, weights: { jaw_drop: 0 } }],
  });
  speech.bind("x", clock);
  const o = face();
  speech.apply(o, true);
  assert.equal(o.lip_corner_puller_l, 0);
  assert.equal(o.jaw_drop, 0);
}
rx.clear();
assert(!face().lip_corner_puller_l);
rx.arm();
rx.level(0.06, 30);
frame(32);
assert.equal(rx.contact, 0);
rx.level(0, 400);
frame(402);
assert.equal(rx.contact, 0);
rx.begin(14);
for (let t = 420; t <= 1300; t += 20) rx.level(0.03, t);
rx.sent(6400, false, 1000);
rx.sent(32000, true, 1300);
assert(!rx.receive({ ...msg, turn: 14 }, 1320));
assert.match(rx.reason, /missing PCM/);
rx.finish(1450);
assert(
  !rx.receive({ ...msg, phase: "thinking", audio_end: 0, turn: 14 }, 2650),
);

// A single multi-label observation affects the pose even without a prior layer.
function horizon(nuance, reason = "current clause") {
  const c = new Reactions(() => 0.5);
  c.arm();
  c.begin(msg.turn);
  for (let t = 0; t <= 1000; t += 20) c.level(0.04, t);
  c.sent(32000, true, 1000);
  const ok = c.receive(
    { ...msg, engine: "Horizon", nuance, reason, labels: ["grief", "sadness"] },
    1000,
  );
  const out = {};
  c.apply(out, pose, 1250, 1);
  return { ok, c, out };
}
const fine = horizon("compassion");
assert(fine.ok);
assert.equal(fine.c.nuance, "compassion");
assert(fine.out.brow_lowerer_l !== horizon("").out.brow_lowerer_l);
assert(!fine.out.lip_corner_puller_l);
assert(!horizon("happy").ok);
assert(!horizon("compassion", "bad\nreason").ok);
fine.c.clear();
assert.equal(fine.c.nuance, "");

// A pause while the interpretation is uncertain is not agreement.
for (const reason of [
  "tentative current clause",
  "context inconclusive",
  "low confidence",
  "sentiment unavailable",
]) {
  const c = new Reactions(() => 0.5);
  c.arm();
  c.begin(msg.turn);
  for (let t = 0; t <= 1000; t += 20) c.level(t === 600 ? 0.12 : 0.025, t);
  c.sent(32000, true, 1000);
  assert(
    c.receive(
      {
        ...msg,
        attitude: "attentive",
        engine: "Horizon",
        reason,
        intensity: 0.18,
      },
      1000,
    ),
  );
  c.level(0, 1200);
  assert.equal(c.gesture, "none", reason);
}

// A media element may report ended one paint before the event, and the next
// play() may start several paints later. No neutral frame or raw smile in between.
for (const [listen, speak] of [
  [1, 1],
  [1.75, 1.55],
  [2, 0.6],
]) {
  const r = new Reactions(),
    voice = new Speech();
  Object.assign(r.settings, { listen, speak });
  const audio = { currentTime: 0.96, ended: false };
  r.begin(1, true);
  function start(segment) {
    const utterance_id = `boundary-${segment}`;
    r.play(
      {
        turn: 1,
        segment,
        utterance_id,
        attitude: "happy",
        intensity: 0.7,
        accents: [],
      },
      audio,
    );
    voice.attach({
      version: 1,
      utterance_id,
      visemes: [{ start: 0, end: 1, family: "REST", weights: {} }],
    });
    voice.bind(utterance_id, audio);
  }
  function paint(t) {
    const o = {};
    r.apply(o, initial, t, 1);
    voice.apply(o, true);
    return [o.cheek_raiser_l || 0, o.lip_corner_puller_l || 0];
  }
  start(0);
  const prior = paint(1000);
  assert(prior[0] > 0.2 && prior[1] > 0.06);
  // Calibration can sample a few milliseconds past the last viseme before
  // the media element itself is ended. It is still a speaking frame.
  voice.settings.offset = 65;
  const outside = paint(1008);
  voice.settings.offset = 0;
  audio.ended = true;
  audio.currentTime = 1;
  const tail = paint(1016);
  r.end(1018);
  voice.stop();
  const gap = paint(1032);
  audio.currentTime = 0.006;
  audio.ended = false;
  start(1);
  const next = paint(1048);
  for (const sample of [outside, tail, gap, next])
    for (const i of [0, 1])
      assert(
        Math.abs(sample[i] - prior[i]) < 0.03,
        `boundary flash ${prior} → ${sample}`,
      );
  audio.currentTime = 0.94;
  const final = paint(2000);
  r.end(2001);
  voice.stop();
  r.settle();
  const early = paint(2016),
    mid = paint(2130);
  for (const i of [0, 1])
    assert(early[i] > 0.9 * final[i] && mid[i] > 0 && mid[i] < early[i]);
  assert.deepEqual(paint(2280), [0, 0]);
  assert.equal(r.phase, "idle");
  r.begin(2, true);
  assert.deepEqual(paint(2300), [0, 0]);
}
// A quiet thank-you isn't a victory. Even without a partial, the final
// keeps the softer face while the listener thinks, without a new gesture.
{
  const thanks = hear("happy", "confirmed current clause", {
    labels: ["gratitude"],
  });
  const held = thanks.at(2060);
  const returning = thanks.at(2380);
  assert(held.inner_brow_raiser_l > 0.18 && !returning.ly);
  assert(
    returning.cheek_raiser_l > 0.3 && returning.lip_corner_puller_l < 0.34,
  );
  assert(held.lip_corner_puller_l < 0.34 && held.lip_corner_puller_l > 0.13);
  assert(held.ly < -0.15 && held.pitch < -1);
  assert(
    !hear("happy", "current clause", { labels: ["gratitude"] }, 0).at(2060).ly,
  );
  const thought = new Reactions();
  thought.begin(3, true);
  const t = performance.now();
  assert(
    thought.receive({ ...thanks.report, phase: "thinking", audio_end: 0 }, t),
  );
  const o = {};
  thought.apply(o, initial, t + 360, 1);
  assert(o.lip_corner_puller_l < 0.34 && o.lip_corner_puller_l > 0.13);
  assert(!o.ly && !o.pitch);
  const loss = hear("concerned", "current clause", { labels: ["grief"] }).at(
    2090,
  );
  assert(
    loss.eyes_closed_l > 0.12 && loss.ly < -0.2 && !loss.lip_corner_puller_l,
  );
  const doubt = hear("concerned", "current clause", {
    labels: ["disapproval"],
  }).at(2050);
  assert(doubt.outer_brow_raiser_l > 0.35 && doubt.brow_lowerer_r > 0.24);
  const excited = hear("happy", "current clause", {
    labels: ["excitement"],
  }).at(1860);
  assert(excited.upper_lid_raiser_l > 0.38);
}
// A weak secondary label is not a verdict on someone else's bad news.
{
  const news = hear("concerned", "current clause", {
    labels: ["neutral", "disapproval"],
  }).at(2050);
  assert(news.brow_lowerer_l > 0.4 && !news.outer_brow_raiser_l);
  const caring = hear("concerned", "current clause", {
    labels: ["caring", "nervousness"],
    nuance: "compassion",
    intensity: 0.52,
  });
  caring.c.finish(2200);
  assert(caring.at(2920).inner_brow_raiser_l > 0.22);
  const grief = hear("concerned", "current clause", {
    labels: ["sadness", "grief"],
    nuance: "compassion",
    intensity: 0.52,
  });
  assert(grief.at(4200).brow_lowerer_l > 0.12);
}
// The same quiet opening carries a trace of what she just heard, not a
// second smile or a repeated head gesture. Refinement must not restart it.
{
  function answer(heard, attitude = "attentive", correction = false) {
    const { c, at } = hear(heard, "confirmed current clause", { correction });
    at(2050);
    c.finish(2100);
    at(2230);
    const clock = { currentTime: 0, ended: false };
    const plan = {
      turn: 3,
      segment: 0,
      utterance_id: "reply",
      attitude,
      intensity: 0.18,
      accents: [],
    };
    c.play(plan, clock);
    clock.currentTime = 0.32;
    const first = at(2550);
    c.play(
      { ...plan, accents: [{ attitude, intensity: 0.18, start: 0, end: 2 }] },
      clock,
    );
    clock.currentTime = 0.53;
    const refined = at(2760);
    clock.currentTime = 1.65;
    return [first, refined, at(3880)];
  }
  const sad = answer("concerned"),
    glad = answer("happy");
  for (const i of [0, 1]) {
    assert(sad[i].brow_lowerer_l > (glad[i].brow_lowerer_l || 0) + 0.07);
    assert(glad[i].cheek_raiser_l > (sad[i].cheek_raiser_l || 0) + 0.04);
    assert(!glad[i].lip_corner_puller_l && !sad[i].jaw_drop);
  }
  assert.equal(sad[2].brow_lowerer_l || 0, glad[2].brow_lowerer_l || 0);
  assert(!answer("concerned", "happy")[0].brow_lowerer_l);
  assert(!answer("concerned", "attentive", true)[0].brow_lowerer_l);
}
// Warm handoff: a small incline follows the eyes, without anticipating
// the first syllable or waiting for the reply to arrive.
{
  const scene = (style = "balanced", frequency = 1, extra = {}) => {
    const turn = hear(
      "happy",
      "confirmed current clause",
      { labels: ["joy"], ...extra },
      frequency,
      style,
    );
    turn.at(2240);
    turn.c.finish(2300);
    return turn;
  };
  const turn = scene();
  assert(!turn.at(2300).roll);
  const ready = turn.at(2820);
  assert(Math.abs(ready.roll) > 3 && !ready.jaw_drop && !ready.lip_pressor_l);
  assert(ready.lip_corner_puller_l < 0.21);
  assert(
    Math.abs(scene("reserved").at(2620).roll) <
      Math.abs(turn.at(2620).roll) / 2,
  );
  assert(!turn.at(2820, 0).roll && !turn.at(3800).roll);
  assert(!scene("balanced", 0).at(2820).roll);
  assert(!scene("balanced", 1, { correction: true }).at(2820).roll);
  const revised = scene();
  finalReading(revised, 2500);
  assert.deepEqual(revised.at(2820), ready);
  const clock = { currentTime: 0, ended: false };
  revised.c.play(
    {
      turn: msg.turn,
      segment: 0,
      utterance_id: "joy",
      attitude: "attentive",
      intensity: 0.3,
      accents: [],
    },
    clock,
  );
  assert.equal(revised.at(2820).roll, ready.roll);
  clock.currentTime = 0.36;
  assert(!revised.at(3180).roll);
  revised.c.clear();
  assert.deepEqual(revised.at(3200), {});
}
// Same question, different lead-in: no new mouth pose, and no guessing
// from stale labels, corrected input or a later clip.
{
  function followUp(
    heard,
    {
      correction = false,
      segment = 0,
      wait = 200,
      frequency = 1,
      listen = 1,
      intensity = 0.42,
      endTime = 2,
    } = {},
  ) {
    const { c, at } = hear(
      heard,
      "confirmed current clause",
      { correction },
      frequency,
    );
    c.settings.listen = listen;
    at(2050);
    c.finish(2100);
    at(2100 + wait);
    const media = { currentTime: 0, ended: false };
    const prompt = {
      turn: msg.turn,
      segment,
      utterance_id: "follow-up",
      attitude: "curious",
      intensity,
      accents: [],
      clipEnd: endTime,
    };
    c.play(prompt, media);
    const sample = (sec) => {
      media.currentTime = sec;
      return at(2100 + wait + sec * 1000);
    };
    const first = sample(0.42);
    c.play(
      {
        ...prompt,
        accents: [{ attitude: "curious", intensity, start: 0, end: endTime }],
      },
      media,
    );
    assert.deepEqual(sample(0.42), first);
    const held = sample(0.68);
    const end = sample(1.76);
    c.clear();
    assert.deepEqual(sample(1.8), {});
    return [first, held, end];
  }
  const worry = followUp("concerned"),
    joy = followUp("happy");
  for (const i of [0, 1]) {
    assert(
      worry[i].inner_brow_raiser_r > (joy[i].inner_brow_raiser_r || 0) + 0.12,
    );
    assert(joy[i].cheek_raiser_l > (worry[i].cheek_raiser_l || 0) + 0.09);
    assert(worry[i].outer_brow_raiser_l < joy[i].outer_brow_raiser_l);
    assert(worry[i].roll < joy[i].roll - 0.5);
    for (const o of [worry[i], joy[i]])
      assert(!o.jaw_drop && !o.lip_corner_puller_l);
  }
  assert.equal(worry[2].roll, joy[2].roll);
  assert(worry[2].neckLean > 0.8 && !joy[2].cheek_raiser_l);
  for (const opts of [
    { correction: true },
    { segment: 1 },
    { wait: 3500 },
    { frequency: 0 },
    { listen: 0 },
    { intensity: 0.2 },
    { endTime: 0.3 },
  ]) {
    const [plain] = followUp("concerned", opts);
    assert(!plain.inner_brow_raiser_r);
    assert(!followUp("happy", opts)[0].cheek_raiser_l);
  }
}
// Only a timed final question hands the floor back in character.
{
  function invite(
    temperament,
    {
      heard = "happy",
      frequency = 1,
      end = 2.26,
      correction = false,
      more = false,
      intensity = 0.42,
    } = {},
  ) {
    const { c, at } = hear(
      heard,
      "confirmed current clause",
      { correction },
      frequency,
    );
    at(2050);
    c.finish(2100);
    at(2300);
    // Compare the delivery against exactly the same listening pose.
    c.temperament = temperament;
    const clock = { currentTime: 0, ended: false };
    const cue = { attitude: "curious", intensity, start: 0, end };
    c.play(
      {
        turn: msg.turn,
        segment: 0,
        utterance_id: "invitation",
        attitude: cue.attitude,
        intensity,
        clipEnd: end,
        accents: more
          ? [
              cue,
              {
                ...cue,
                start: end + 0.12,
                end: end + 1.6,
                attitude: "thoughtful",
              },
            ]
          : [],
      },
      clock,
    );
    const sample = (sec) => {
      clock.currentTime = sec;
      return at(2300 + sec * 1000);
    };
    const early = sample(end - 0.48),
      late = sample(end - 0.28);
    assert.deepEqual(sample(end - 0.48), early);
    for (const o of [early, late])
      assert(!o.jaw_drop && !o.lip_corner_puller_l);
    c.clear();
    assert.deepEqual(sample(end - 0.2), {});
    return [early, late];
  }
  const [start, base] = invite("balanced");
  const [soft, kind] = invite("gentle");
  const [shy, quiet] = invite("reserved");
  const [, bright] = invite("playful");
  assert(soft.inner_brow_raiser_l > start.inner_brow_raiser_l + 0.1);
  assert(
    kind.neckLean > base.neckLean + 0.45 &&
      kind.upper_lid_raiser_l < base.upper_lid_raiser_l,
  );
  assert(shy.ly < -0.13 && !quiet.ly && quiet.neckLean < base.neckLean - 0.35);
  assert(
    bright.cheek_raiser_l > 0.12 &&
      bright.outer_brow_raiser_r > base.outer_brow_raiser_r,
  );
  for (const opts of [
    { heard: "concerned" },
    { heard: "attentive" },
    { correction: true },
  ])
    assert.deepEqual(invite("playful", opts), invite("balanced", opts));
  for (const opts of [
    { frequency: 0 },
    { more: true },
    { end: 1.55 },
    { intensity: 0.22 },
  ])
    for (const style of ["gentle", "reserved", "playful"])
      assert.deepEqual(invite(style, opts), invite("balanced", opts));
}
// A spoken thank-you softens as eye contact returns, even on a backwards seek.
{
  const c = new Reactions();
  c.begin(id.turn, true);
  const audio = { currentTime: 0, ended: false };
  const plan = readPlan(
    {
      ...id,
      expression: {
        ...id,
        attitude: "restrained",
        intensity: 0.53,
        accents: [],
      },
    },
    2,
  );
  assert(plan);
  c.play(plan, audio);
  const at = (sec) => {
    audio.currentTime = sec;
    const o = {};
    c.apply(o, initial, performance.now(), 1);
    return o;
  };
  const returned = at(0.82),
    dip = at(0.28);
  assert(dip.ly < -0.13 && dip.inner_brow_raiser_l > 0.15);
  assert(!returned.ly && returned.cheek_raiser_l > 0.26);
  assert(!returned.lip_pressor_l && !returned.jaw_drop);
  assert.deepEqual(returned, at(0.82));

  // Gratitude uses one glance, not a generic shy glance added to a second
  // downward look. Compare received and spoken thanks on their own clocks.
  for (const style of ["reserved", "gentle", "playful"]) {
    const listen = hear(
      "happy",
      "confirmed current clause",
      { labels: ["gratitude"], intensity: 0.55 },
      1,
      style,
    );
    const speak = new Reactions();
    speak.temperament = style;
    speak.begin(id.turn, true);
    speak.play(plan, audio);
    const say = (sec) => {
      audio.currentTime = sec;
      const o = {};
      speak.apply(o, initial, performance.now(), 1);
      assert(!o.jaw_drop && !o.lip_pressor_r);
      return o;
    };
    for (const sample of [
      (ms) => listen.at(1600 + ms),
      (ms) => say(ms / 1000),
    ]) {
      const early = sample(300),
        late = sample(540),
        back = sample(900);
      assert(!early.jaw_drop && back.cheek_raiser_l > 0.1);
      assert(Math.abs(back.ly || 0) < 0.04 && Math.abs(back.lx || 0) < 0.04);
      if (style === "reserved") {
        assert(early.ly > -0.4 && early.ly < -0.27, "a single lowered glance");
        assert(late.ly < -0.18 && Math.abs(early.lx) < 0.14);
      } else if (style === "gentle") {
        assert(
          Math.abs(early.ly || 0) < 0.04 && early.inner_brow_raiser_l > 0.24,
        );
        assert(late.neckLean > 1.3);
      } else {
        assert(Math.abs(early.lx) > 0.18 && Math.abs(early.ly || 0) < 0.04);
        assert(Math.abs(early.cheek_raiser_l - early.cheek_raiser_r) > 0.13);
      }
    }
    const first = say(0.3);
    say(0.9);
    assert.deepEqual(say(0.3), first);
    const disabled = hear(
      "happy",
      "confirmed current clause",
      { labels: ["gratitude"] },
      0,
      style,
    ).at(1900);
    assert(!disabled.lx && !disabled.ly && !disabled.neckLean);
  }
}
// Let a smile soften the next question without holding the mouth.
{
  function ask(
    style,
    {
      gap = 0.14,
      strength = 0.51,
      frequency = 1,
      span = 1.86,
      prior = "tender",
    } = {},
  ) {
    const c = new Reactions();
    c.temperament = style;
    c.settings.frequency = frequency;
    c.begin(id.turn, true);
    const clock = { currentTime: 0, ended: false };
    const first = { attitude: prior, intensity: strength };
    const accents = [
      { ...first, start: 0, end: 2 - gap },
      { attitude: "curious", intensity: 0.42, start: 2, end: 2 + span },
    ];
    c.play({ ...id, ...first, accents }, clock);
    return (age) => {
      clock.currentTime = 2 + age;
      const o = {};
      c.apply(o, initial, 10000, 1);
      return o;
    };
  }
  for (const style of ["balanced", "gentle", "reserved", "playful"]) {
    const say = ask(style),
      plain = ask(style, { gap: 0.7 });
    const at = say(0),
      early = say(0.28);
    for (const key of ["cheek_raiser_l", "cheek_raiser_r"]) {
      assert(Math.abs(at[key] - say(-0.0001)[key]) < 0.001);
      assert(at[key] >= say(0.14)[key] && say(0.14)[key] > early[key]);
      assert(early[key] > 0.14 && early[key] > say(0.54)[key]);
    }
    const normal = plain(0.28);
    assert(early.brow_lowerer_r < normal.brow_lowerer_r * 0.5);
    assert.equal(early.outer_brow_raiser_l, normal.outer_brow_raiser_l);
    for (const age of [0.14, 0.28, 0.54]) {
      const a = say(age),
        b = plain(age);
      for (const key of [
        "lip_corner_puller_l",
        "lip_corner_puller_r",
        "jaw_drop",
        "lip_pressor_r",
        "ly",
        "neckLean",
        "roll",
      ])
        assert.equal(a[key], b[key]);
    }
    assert.deepEqual(say(0.96), plain(0.96));
    assert.deepEqual(say(0.28), early);
  }
  assert(
    ask("gentle")(0.54).cheek_raiser_l >
      ask("balanced")(0.54).cheek_raiser_l + 0.05,
  );
  for (const option of [{ strength: 0.2 }, { frequency: 0 }, { span: 0.48 }])
    assert(!ask("balanced", option)(0.28).cheek_raiser_l);

  // After laughter the cheeks settle, then both eyes open briefly.
  const laugh = (style, opts) =>
    ask(style, { prior: "amused", strength: 0.61, ...opts });
  const withoutBrows = (o) =>
    Object.fromEntries(
      Object.entries(o).filter(([key]) => !key.includes("brow")),
    );
  for (const style of ["balanced", "gentle", "playful", "reserved"]) {
    const at = laugh(style),
      plain = laugh(style, { gap: 0.7 });
    const peak = style === "reserved" ? 0.7 : 0.42;
    const neutral = ask(style, { prior: "attentive" });
    assert.equal(
      plain(peak).upper_lid_raiser_l,
      neutral(peak).upper_lid_raiser_l,
    );
    assert.deepEqual(at(0), plain(0));
    for (const side of ["l", "r"]) {
      const cheek = "cheek_raiser_" + side;
      const lid = "upper_lid_raiser_" + side;
      assert(at(0.28)[cheek] > 0.06 && at(0.28)[cheek] < at(0.14)[cheek]);
      assert(at(peak)[lid] > (plain(peak)[lid] || 0) + 0.1);
      assert(!at(0.54)[cheek]);
    }
    for (const age of [0.14, 0.28, peak]) {
      const normal = plain(age),
        after = at(age);
      for (const key of [
        "lip_corner_puller_l",
        "lip_corner_puller_r",
        "jaw_drop",
        "lip_pressor_l",
        "roll",
        "neckLean",
        "ly",
        "ry",
      ])
        assert.equal(after[key], normal[key]);
    }
    if (style === "gentle" || style === "reserved")
      assert.deepEqual(at(1.02), plain(1.02));
    else assert.deepEqual(withoutBrows(at(1.02)), withoutBrows(plain(1.02)));
    assert.deepEqual(at(1.32), plain(1.32));
  }
  for (const option of [{ strength: 0.2 }, { frequency: 0 }, { span: 0.7 }])
    assert.deepEqual(
      laugh("balanced", option)(0.42),
      laugh("balanced", { ...option, gap: 0.7 })(0.42),
    );
  assert(!laugh("reserved")(0.36).upper_lid_raiser_r);

  // Only a long, light question has room for a glance before the handoff.
  const aside = laugh("balanced", { span: 1.75 });
  const direct = laugh("balanced", { span: 1.749 });
  const peak = aside(0.8);
  assert(Math.abs(peak.lx) > 0.18 && peak.lx === peak.rx);
  assert(Math.abs(laugh("playful")(0.8).lx) > Math.abs(peak.lx));
  for (const style of ["gentle", "reserved"])
    assert.deepEqual(laugh(style)(0.8), laugh(style, { span: 1.749 })(0.8));
  for (const option of [{ strength: 0.2 }, { frequency: 0 }, { gap: 0.7 }])
    assert(!laugh("balanced", option)(0.8).lx);
  assert(!direct(0.8).lx && !ask("balanced")(0.8).lx);
  for (const age of [0.64, 0.72, 0.8, 0.94, 1.02]) {
    const { lx, rx } = aside(age);
    assert.equal(lx, rx);
    assert.deepEqual(aside(age), { ...direct(age), lx, rx });
    if (age === 0.64 || age === 1.02) assert(!lx);
    else if (age !== 0.8) assert(lx / peak.lx > 0 && lx / peak.lx < 1);
  }
  assert.deepEqual(aside(0.8), peak);

  // Blink only after the aside, with room to reopen before the invitation.
  const blink = laugh("balanced", { span: 1.85 });
  const short = laugh("balanced", { span: 1.849 });
  const closed = blink(1.13);
  assert(closed.eyes_closed_l > 0.6 && !closed.lx);
  assert.equal(closed.eyes_closed_l, closed.eyes_closed_r);
  assert(!short(1.13).eyes_closed_l && !blink(1.32).eyes_closed_l);
  // Let the questioning arch soften on the aside, then raise both
  // brows without pulling the opposite one down during the blink.
  const glance = blink(0.8);
  assert(glance.inner_brow_raiser_l < short(0.8).inner_brow_raiser_l * 0.5);
  assert(glance.outer_brow_raiser_l < short(0.8).outer_brow_raiser_l * 0.5);
  assert(closed.inner_brow_raiser_l > glance.inner_brow_raiser_l + 0.15);
  assert(closed.inner_brow_raiser_r > 0.13 && !closed.brow_lowerer_r);
  assert(closed.outer_brow_raiser_r > 0.09);
  assert(short(1.13).brow_lowerer_r > 0 && !short(1.13).inner_brow_raiser_r);
  assert(!blink(1.32).inner_brow_raiser_r && blink(1.32).brow_lowerer_r > 0);
  for (const age of [0.64, 0.8, 1.02])
    assert.deepEqual(withoutBrows(blink(age)), withoutBrows(short(age)));
  const long = laugh("balanced", { span: 2.5 });
  const control = laugh("balanced", { span: 2.5, gap: 0.7 });
  const withoutEyes = (o) =>
    Object.entries(withoutBrows(o)).filter(
      ([key]) => !/^(eyes_closed|upper_lid_)/.test(key),
    );
  for (const age of [1.13, 1.32, 1.55]) {
    const pose = long(age);
    assert.equal(pose.eyes_closed_l, closed.eyes_closed_l);
    assert(pose.inner_brow_raiser_r > 0.13 && !pose.brow_lowerer_r);
    assert.deepEqual(withoutEyes(pose), withoutEyes(control(age)));
  }
  assert.deepEqual(long(1.8), control(1.8));
  assert.deepEqual(long(1.13), closed);
  const quick = laugh("playful", { span: 2.5 });
  assert(quick(1.13).eyes_closed_l > 0.6 && !quick(1.32).eyes_closed_l);
  assert(
    quick(1.13).inner_brow_raiser_r > 0.13 && !quick(1.32).inner_brow_raiser_r,
  );
  for (const style of ["gentle", "reserved"])
    assert(!laugh(style)(1.13).eyes_closed_l);
  for (const option of [{ strength: 0.2 }, { frequency: 0 }, { gap: 0.7 }])
    assert(!laugh("balanced", option)(1.13).eyes_closed_l);
  assert(!ask("balanced")(1.13).eyes_closed_l);
}
// Only adjacent aligned accents in this clip can colour the speaker's next line.
{
  const render = (
    gap = 0.14,
    strength = 0.52,
    frequency = 1,
    style = "balanced",
    afterLaugh = "concerned",
  ) => {
    const accents = [
      "hesitant",
      "amused",
      afterLaugh,
      "relieved",
      "compassion",
      "hesitant",
    ].map((attitude, i) => ({
      attitude,
      start: 2 * i,
      end: 2 * i + 2 - gap,
      intensity: i % 2 ? 0.57 : strength,
    }));
    const plan = readPlan(
      {
        ...id,
        expression: { ...id, attitude: "hesitant", intensity: 0.52, accents },
      },
      12,
    );
    assert(plan);
    const audio = { currentTime: 0, ended: false };
    const c = new Reactions();
    c.settings.frequency = frequency;
    c.temperament = style;
    c.begin(id.turn, true);
    c.play(plan, audio);
    return (sec) => {
      audio.currentTime = sec;
      const o = {};
      c.apply(o, initial, performance.now(), 1);
      assert(!o.jaw_drop && !o.lip_pressor_r && !o.mouth_left);
      return o;
    };
  };
  const say = render(),
    plain = render(0.7);
  const shy = say(2.56);
  assert(
    shy.ly < -0.2 && shy.cheek_raiser_l > 0.38,
    "look away during the laugh",
  );
  for (const control of [plain, render(0.14, 0.2), render(0.14, 0.52, 0)])
    assert(!control(2.56).ly);
  assert(
    (say(6.28).lip_corner_puller_l || 0) <
      plain(6.28).lip_corner_puller_l * 0.4,
  );
  assert(say(6.7).lip_corner_puller_l > 0.18);
  const gentle = say(10.55);
  assert(
    gentle.inner_brow_raiser_l > (plain(10.55).inner_brow_raiser_l || 0) + 0.16,
  );
  assert(!gentle.lip_corner_puller_l);
  assert.deepEqual(say(2.56), shy);

  const soft = render(0.14, 0.52, 1, "gentle");
  const quiet = render(0.14, 0.52, 1, "reserved");
  // A hesitant laugh: catch the listener's eye, share the joke or
  // hold back a smile. Do not layer two downward glances on a shy face.
  const playful = render(0.14, 0.52, 1, "playful");
  const tease = playful(2.56),
    share = soft(2.56),
    shyLaugh = quiet(2.56);
  assert(share.neckLean > 1 && Math.abs(share.ly || 0) < 0.05);
  assert(soft(2.32).eyes_closed_l < 0.32);
  assert(Math.abs(tease.lx) > 0.26 && Math.abs(tease.ly || 0) < 0.05);
  assert(Math.abs(tease.cheek_raiser_l - tease.cheek_raiser_r) > 0.18);
  assert(
    shyLaugh.ly < -0.15 && Math.abs(shyLaugh.lx) < 0.14 && shyLaugh.pitch < 0,
  );
  assert(
    (quiet(2.24).lip_corner_puller_l || 0) <
      render(0.7, 0.52, 1, "reserved")(2.24).lip_corner_puller_l * 0.3,
  );
  for (const style of ["gentle", "reserved", "playful"]) {
    const laugh = render(0.14, 0.52, 1, style);
    const back = laugh(3.08);
    assert(Math.abs(back.lx || 0) < 0.02 && Math.abs(back.ly || 0) < 0.02);
    assert(Math.abs(back.cheek_raiser_l - back.cheek_raiser_r) < 0.02);
    assert.deepEqual(laugh(2.56), render(0.14, 0.52, 1, style)(2.56));
    for (const args of [
      [0.7, 0.52, 1],
      [0.14, 0.2, 1],
      [0.14, 0.52, 0],
    ]) {
      const control = render(...args, style)(2.56);
      assert(!control.neckLean && Math.abs(control.lx || 0) < 0.03);
      assert(Math.abs(control.cheek_raiser_l - control.cheek_raiser_r) < 0.02);
    }
  }

  // Let go of the laugh before showing worry. At the boundary the
  // previous pose is still intact, even when seeking backwards.
  const empathy = render(0.14, 0.52, 1, "gentle", "compassion");
  for (const sample of [say, soft, quiet, playful, empathy]) {
    const at = sample(4),
      early = sample(4.14);
    for (const key of ["lip_corner_puller_l", "lip_corner_puller_r"]) {
      assert(at[key] > 0 && Math.abs(at[key] - sample(3.9999)[key]) < 0.001);
      assert(
        early[key] > 0 && early[key] < plain(4.14)[key] * 0.25,
        "release the smile before concern",
      );
    }
    assert(!early.lip_corner_depressor_l && !early.lip_corner_depressor_r);
    assert(sample(4.36).lip_corner_depressor_l > 0.05);
    assert(early.inner_brow_raiser_l > 0.2);
    assert(Math.abs(sample(4.9).ly || 0) < 0.02);
    assert.deepEqual(sample(4.14), early);
  }
  assert(soft(4.36).neckLean > 1.6 && !soft(4.36).ly);
  assert(quiet(4.36).ly < -0.21);
  assert.deepEqual(playful(4.36), say(4.36));
  for (const args of [
    [0.7, 0.52, 1],
    [0.14, 0.2, 1],
    [0.14, 0.52, 0],
  ]) {
    const control = render(...args);
    assert.equal(
      render(...args, "gentle")(4.36).neckLean,
      control(4.36).neckLean,
    );
    assert.equal(render(...args, "reserved")(4.36).ly, control(4.36).ly);
  }

  // Let relief show in the eyes before the smile. This is not a general
  // change to all relieved lines, or to the speaker's articulation.
  const eased = soft(6.26),
    lowered = quiet(6.26);
  assert(eased.eyes_closed_l < 0.35 && say(6.26).eyes_closed_l > 0.65);
  assert(lowered.ly < -0.18 && lowered.eyes_closed_l < 0.47);
  assert(soft(6.64).neckLean > 0.8 && quiet(6.64).neckLean < 0);
  assert(Math.abs(quiet(6.84).ly || 0) < 0.02);
  assert(!eased.lip_corner_puller_l && !lowered.lip_corner_puller_l);
  assert(soft(6.64).breath < -0.3 && quiet(6.64).breath < -0.3);
  assert.deepEqual(render(0.14, 0.52, 1, "playful")(6.64), say(6.64));
  for (const style of ["reserved", "gentle"]) {
    for (const args of [
      [0.7, 0.52, 1],
      [0.14, 0.2, 1],
      [0.14, 0.52, 0],
    ]) {
      const control = render(...args, style);
      assert.equal(control(6.64).neckLean, render(...args)(6.64).neckLean);
    }
  }
  assert.deepEqual(soft(6.26), eased);

  // Doubt after a supportive phrase should not look like the same doubt
  // out of context. No mouth drive, no teasing, no replay on seek.
  const close = soft(10.55);
  assert(
    close.neckLean > 1 &&
      close.inner_brow_raiser_l > gentle.inner_brow_raiser_l + 0.1,
  );
  assert(
    Math.abs(soft(10.32).lx || 0) < 0.08 &&
      Math.abs(soft(10.32).ly || 0) < 0.06,
  );
  assert(quiet(10.55).ly < -0.22 && Math.abs(quiet(10.9).ly || 0) < 0.02);
  assert(!close.lip_corner_puller_l && !quiet(10.55).lip_corner_puller_l);
  assert.deepEqual(soft(10.55), close);
  assert.deepEqual(render(0.14, 0.52, 1, "playful")(10.55), gentle);
  for (const style of ["gentle", "reserved"]) {
    for (const args of [
      [0.7, 0.52, 1],
      [0.14, 0.2, 1],
      [0.14, 0.52, 0],
    ]) {
      assert.deepEqual(render(...args, style)(10.55), render(...args)(10.55));
    }
  }
}
// Speech is timed by its own audio clock. Seek through all six intentions,
// including the ones between the opening and closing lines.
{
  const accents = [
    "thoughtful",
    "surprised",
    "relieved",
    "admiring",
    "amused",
    "curious",
  ].map((attitude, i) => ({
    start: 2 * i,
    end: 2 * i + 1.85,
    attitude,
    intensity: 0.62,
  }));
  const response = { ...id, attitude: "thoughtful", intensity: 0.62, accents };
  const parsed = readPlan({ ...id, expression: response }, 12);
  assert(parsed);
  assert(
    !readPlan(
      {
        ...id,
        expression: {
          ...response,
          accents: [...accents, { ...accents[0], start: 12, end: 13 }],
        },
      },
      13,
    ),
  );
  const audio = { currentTime: 0, ended: false };
  const c = new Reactions();
  c.begin(id.turn, true);
  c.play(parsed, audio);
  const at = (sec, head = 1, p = initial) => {
    audio.currentTime = sec;
    const o = {};
    c.apply(o, p, performance.now(), head);
    assert(!o.jaw_drop && !o.lip_pressor_l && !o.mouth_left);
    return o;
  };
  const glance = at(0.18);
  assert(Math.abs(glance.lx) > 0.17 && Math.abs(glance.yaw || 0) < 0.2);
  assert(Math.abs(at(0.57).yaw) > 2 && Math.abs(at(0.9).lx || 0) < 0.08);
  assert(at(2.23).upper_lid_raiser_l > at(3.55).upper_lid_raiser_l * 1.6);
  const soft = at(4.29);
  assert(soft.eyes_closed_l > 0.62 && soft.cheek_raiser_l > 0.15);
  // The strong surprise → relief pair now holds past a normal blink.
  assert(at(4.82).eyes_closed_l > 0.9);
  assert(at(5.04).eyes_closed_l < 0.1);
  assert(at(6.43).outer_brow_raiser_l > 0.28);
  const admiration = at(6.66);
  assert(admiration.cheek_raiser_l > 0.29 && admiration.neckLean > 1.1);
  assert(!at(6.66, 0).neckLean);
  assert.deepEqual(at(6.66), admiration);
  assert(at(8.42).cheek_raiser_l > 0.48 && Math.abs(at(8.52).roll) > 1.5);
  assert(at(10.43).outer_brow_raiser_l > 0.45);
  // Check for a response near the end of the question, not while asking it.
  const invite = at(11.62);
  assert(invite.neckLean > 0.8 && invite.upper_lid_raiser_r > 0.11);
  assert(!at(11.62, 0).neckLean && !at(12.32).neckLean);
  assert(!at(11.62).lip_corner_puller_l && !at(11.62).jaw_drop);
  assert.deepEqual(at(0.18), glance);
  assert(!at(0.57, 0).yaw && !at(4.6, 0).neckLean);
  assert(!at(0.18, 1, { ...initial, lx: 0.1 }).lx);
  for (const a of accents.slice(1)) {
    const before = at(a.start - 0.0001),
      after = at(a.start);
    for (const key of Object.keys(before))
      assert(Math.abs((after[key] || 0) - before[key]) < 0.01, key);
  }
  c.clear();
  assert.deepEqual(at(8.42), {});
  c.settings.frequency = 0;
  c.begin(id.turn, true);
  c.play(parsed, audio);
  assert(!at(0.54).yaw && !at(4.31).neckLean && at(4.31).eyes_closed_l < 0.1);
}
// Spoken nuance stays on the media clock and never takes over articulation.
{
  const c = new Reactions();
  const media = { currentTime: 0, ended: false };
  const accents = ["disappointed", "proud", "tender"].map((attitude, i) => ({
    attitude,
    intensity: 0.56,
    start: i * 2,
    end: i * 2 + 1.8,
  }));
  const plan = { ...id, ...accents[0], accents };
  c.begin(id.turn, true);
  c.play(plan, media);
  const at = (sec, head = 1) => {
    media.currentTime = sec;
    const o = {};
    c.apply(o, initial, performance.now(), head);
    assert(!o.jaw_drop && !o.lip_pressor_l && !o.chin_raiser_b);
    return o;
  };
  const pause = at(0.23);
  assert(pause.ly < -0.18 && !pause.lip_corner_puller_l);
  assert(at(0.66).pitch < -1.5 && !at(0.9).ly);
  assert(at(2.23).upper_lid_raiser_l > 0.14);
  assert(at(2.59).pitch > 2 && at(2.59).neckLean < -1);
  assert(at(4.29).eyes_closed_l > 0.8);
  assert(at(4.61).neckLean > 1.4 && at(4.61).cheek_raiser_l > 0.25);
  assert(!at(4.61, 0).neckLean && !at(2.59, 0).pitch);
  assert.deepEqual(at(0.23), pause);
  c.clear();
  assert.deepEqual(at(4.61), {});
}
// Single-clause questions have no accents: use only the verified audio
// duration, never an untrusted end supplied on the preliminary plan.
{
  const question = {
    ...expression,
    attitude: "curious",
    accents: [],
    clipEnd: 2,
  };
  const c = new Reactions();
  c.begin(id.turn, true);
  const media = { currentTime: 1.82, ended: false };
  const sample = (duration) => {
    c.clear();
    c.begin(id.turn, true);
    c.play(readPlan({ ...id, expression: question }, duration), media);
    const o = {};
    c.apply(o, initial, 0, 1);
    return o;
  };
  assert(!sample(0).neckLean && !sample(4).neckLean);
  assert(sample(2).neckLean > 1 && sample(2).outer_brow_raiser_r > 0.2);
}
// A late alignment for the same progressive utterance can add new accents
// but must not replay the opening or snap to a new face.
{
  const c = new Reactions();
  c.begin(id.turn, true);
  const media = { currentTime: 0.95, ended: false };
  c.play({ ...plan, accents: [] }, media);
  function read() {
    const o = {};
    c.apply(o, initial, 0, 1);
    return o;
  }
  const before = read();
  c.play(plan, media);
  assert.equal(read().lip_corner_puller_l, before.lip_corner_puller_l);
  media.currentTime = 1.36;
  read();
  assert.equal(c.attitude, "curious");
}
