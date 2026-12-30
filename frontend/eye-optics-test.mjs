import assert from "node:assert/strict";
import { adapt, opticsShift } from "./src/eyeOptics.ts";
import * as T from "three";
for (const hz of [30, 60]) {
  let d = 1;
  for (let k = 0; k < 4 * hz; k++) d = adapt(d, 0, 1, 1 / hz);
  assert.ok(d > 1.17 && d <= 1.35);
  const at = d;
  for (let k = 0; k < 4 * hz; k++) d = adapt(d, 9, 1, 1 / hz);
  assert.ok(d < 0.89 && d >= 0.65);
  assert.ok(adapt(at, 9, 1, 0) === at);
}
const eye = new T.Bone();
eye.updateMatrixWorld();
const delta = new T.Vector2();
opticsShift(eye, new T.Vector3(0, 0, 1), new T.Vector3(0, 0, 1), delta);
assert.equal(delta.length(), 0);
opticsShift(eye, new T.Vector3(0, 0, 1), new T.Vector3(0.6, 0.8, 0), delta);
assert.ok(delta.length() > 0 && delta.length() <= 0.009);
