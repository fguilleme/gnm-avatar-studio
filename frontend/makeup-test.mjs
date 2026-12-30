import assert from "node:assert/strict";
import * as m from "./src/makeup.ts";
const legacy = { shade: "rose", lips: 47, cheeks: 0, eyes: 49 };
const parse = (x) => m.readMakeup(JSON.stringify(x));
assert.deepEqual(parse(legacy), legacy);
const v2 = { ...legacy, liner: 82, tones: { eyes: "berry", liner: "peach" } };
assert.deepEqual(parse(v2), v2);
assert.equal(m.worn({ ...m.bare, liner: 50 }), true);
assert.equal(m.tone(v2, "lips"), "rose");
assert.equal(m.tone(v2, "eyes"), "berry");
assert.equal(m.linerMask(587, 356), 0, "no high arc");
assert.ok(m.linerMask(585.28, 359.42) > 0);
assert.ok(m.linerMask(438.71, 359.42) > 0);
assert.equal(m.linerMask(618, 372), 0);
assert.ok(m.linerMask(613.5, 373.6, true) > 0.75);
assert.ok(m.linerMask(619, 372, true) > 0);
for (let x = 613; x < 621; x += 0.05) {
  let peak = 0;
  for (let y = 367; y < 377; y += 0.05)
    peak = Math.max(peak, m.linerMask(x, y, true));
  assert.ok(peak > 0.7, `wing gap at ${x}`);
}
assert.equal(m.linerMask(626, 371, true), 0);
assert.deepEqual(parse({ ...v2, wing: true, mascara: 60 }), {
  ...v2,
  wing: true,
  mascara: 60,
});
assert.ok(m.worn({ ...m.bare, mascara: 30 }));
for (const [x, y] of [
  [587, 366],
  [437, 368],
  [512, 540],
  [562, 545],
  [450, 450],
])
  assert.equal(m.linerMask(x, y), 0);
assert.ok(m.looks.length >= 5 && m.looks.length <= 6);
for (const { value } of m.looks) assert.deepEqual(parse(value), value);
