import assert from "node:assert/strict";
import * as T from "three";
import { aim, errorDegrees, projection, pupilPoint } from "./src/gaze.ts";
const V = T.Vector3,
  rad = Math.PI / 180;
const head = new T.Group(),
  left = new T.Bone(),
  right = new T.Bone();
left.position.set(0.03, 0.095, 0.07);
right.position.set(-0.03, 0.095, 0.07);
head.add(left, right);
const rest = new T.Quaternion().setFromAxisAngle(new V(0, 1, 0), 0.02);
const axis = new V(0.001, -0.004, 1).normalize();
const perspective = new T.PerspectiveCamera(29, 0.46, 0.01, 4),
  ortho = new T.OrthographicCamera(-1, 1, 1, -1);
perspective.setViewOffset(390, 844, 20, 85, 390, 844);
for (const camera of [perspective, ortho, perspective]) {
  camera.position.set(0.018, 0.111, 0.85);
  camera.lookAt(0, 0.1, 0);
  const target = projection(camera);
  for (const angle of [-20, 0, 20]) {
    head.rotation.set(angle ? 0 : 0.16, angle * rad, angle ? 0 : 0.25, "YXZ");
    head.position.x = angle * 0.0004;
    head.updateMatrixWorld();
    for (const bone of [left, right]) {
      const pivot = bone.getWorldPosition(new V());
      const expected =
        camera === ortho
          ? camera.getWorldDirection(new V()).negate()
          : camera.position.clone().sub(pivot).normalize();
      const result = aim(bone, rest, axis, target, 0, 0);
      assert.equal(result.saturated, false);
      const actual = axis.clone().transformDirection(bone.matrixWorld);
      assert.ok(errorDegrees(actual, expected) < 0.00001);
      const biased = actual
        .clone()
        .applyAxisAngle(new V(0, 1, 0).cross(actual).normalize(), -3 * rad);
      assert.ok(Math.abs(errorDegrees(biased, expected) - 3) < 1e-6);
    }
    if (camera === perspective)
      assert.ok(left.quaternion.angleTo(right.quaternion) > 0.04);
  }
}
assert.ok(aim(left, rest, axis, { point: new V(5, 1, 0) }, 0, 0).saturated);
// Two independent cropped subviews under a moving camera parent. A-B-A
// must not reuse the previous lens, including when both see the same rig.
const rig = new T.Group();
const second = perspective.clone();
rig.add(perspective, second);
rig.rotation.y = 0.08;
second.position.x -= 0.06;
second.setViewOffset(1280, 720, 640, 0, 640, 720);
head.rotation.set(0, 0, 0.15);
let previous;
for (const camera of [perspective, second, perspective]) {
  const expected = camera.position.clone().applyQuaternion(rig.quaternion);
  const lens = projection(camera);
  for (const bone of [left, right]) {
    assert.ok(!aim(bone, rest, axis, lens, 0, 0).saturated);
    const actual = axis.clone().transformDirection(bone.matrixWorld);
    const ref = expected.clone().sub(bone.getWorldPosition(new V()));
    assert.ok(errorDegrees(actual, ref) < 0.00001);
  }
  if (previous) assert.ok(previous.angleTo(left.quaternion) > 0.05);
  previous = left.quaternion.clone();
}
const iris = new T.Mesh(new T.PlaneGeometry(2, 2, 2, 2));
iris.position.z = 2;
iris.updateMatrixWorld();
assert.ok(
  pupilPoint(iris, new T.Vector2(0.03, -0.01)).distanceTo(
    new V(0.06, -0.02, 2),
  ) < 1e-6,
);
