import assert from "node:assert/strict";
import { mouthSettings, effective, defaults } from "./src/mouthSettings.ts";
const read = (q, s, m) => mouthSettings(new URLSearchParams(q), s, m);
assert.equal(read("", null).mode, "a");
assert.equal(read("", null, "c").mode, "c");
assert.equal(read("", JSON.stringify({ mode: "b" }), "c").mode, "b");
assert.equal(read("mouth=c", JSON.stringify({ mode: "b" })).mode, "c");
assert.equal(read("", "{bad").mode, "a");
assert.equal(read("", '{"wet":999}').wet, 1);
assert.equal(effective({ ...defaults, mode: "c" }, false, false), "a");
assert.equal(effective({ ...defaults, mode: "c" }, true, false), "b");
assert.equal(
  effective(
    {
      ...defaults,
      mode: "c",
      wet: 0,
      occlusion: 0,
      transmission: 0,
      scatter: 0,
    },
    true,
    true,
  ),
  "b",
);
console.log("PASS Mouth settings / fallback");
import { aperture, visibility } from "./src/mouthPortal.ts";
import { Vector4, Vector3 } from "three";
const edges = Array.from(
    { length: 9 },
    (_, i) => new Vector4(0.006 * (i - 4), 0, 0, 0.1),
  ),
  p = new Vector3(0, 0, 0.09);
for (const gap of [0, -0.0002, 0.000001, 0.008, 0.024]) {
  for (const a of edges) {
    a.y = -gap / 2;
    a.z = gap / 2;
  }
  const f = aperture(edges);
  assert.ok(Number.isFinite(f) && f >= 0 && f <= 1);
  for (const z of [-1, 0, 1e-8, 1]) {
    const v = visibility(edges, p, new Vector3(0, 0, z));
    assert.ok(v >= 0 && v <= 1);
    if (z < 0.01 || gap <= 0) assert.equal(v, 0);
    else if (gap > 0.007) assert.ok(v > 0.95);
  }
}
assert.equal(visibility(edges, p, new Vector3(5, 0, 1)), 0);
