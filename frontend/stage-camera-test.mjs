import { strict as assert } from "node:assert";
import {
  BoxGeometry,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  PerspectiveCamera,
  Vector3,
} from "three";
import {
  CAMERA_ZONES,
  CAMERA_ZONE_LABELS,
  cameraGoal,
  cameraTransitionProgress,
  createZoneCamera,
  zoneBounds,
} from "./src/stageCamera.ts";

assert.deepEqual(
  [...CAMERA_ZONES],
  ["overview", "face", "eyes", "mouth", "hair"],
);
assert.deepEqual(CAMERA_ZONE_LABELS, {
  overview: "Overview",
  face: "Face",
  eyes: "Eyes",
  mouth: "Mouth",
  hair: "Hair",
});

const root = new Object3D();
const head = new Object3D();
const leftEye = new Mesh(
  new BoxGeometry(0.04, 0.03, 0.025),
  new MeshBasicMaterial(),
);
leftEye.material.name = "Iris L";
leftEye.position.set(-0.035, 0.33, 0.08);
const rightEye = new Mesh(
  new BoxGeometry(0.04, 0.03, 0.025),
  new MeshBasicMaterial(),
);
rightEye.material.name = "Iris R";
rightEye.position.set(0.035, 0.33, 0.08);
const mouth = new Mesh(
  new BoxGeometry(0.075, 0.035, 0.03),
  new MeshBasicMaterial(),
);
mouth.material.name = "Enamel";
mouth.position.set(0, 0.22, 0.09);
const hair = new Mesh(new BoxGeometry(0.3, 0.22, 0.2), new MeshBasicMaterial());
hair.material.name = "Hair";
hair.position.set(0, 0.47, 0.01);
head.position.set(0, 0.29, 0.03);
root.add(head, leftEye, rightEye, mouth, hair);
root.updateWorldMatrix(true, true);
const source = {
  root,
  head,
  eyes: [leftEye, rightEye],
  meshes: [leftEye, rightEye, mouth, hair],
  hair,
};

// The E renderer uses segment indices as shader inputs, not positions.
const fibres = new Mesh(new BoxGeometry(20, 2, 1));
fibres.name = "Surface fibres";
fibres.position.x = 10;
hair.add(fibres);
for (const zone of ["face", "overview", "hair"]) {
  assert(
    Math.abs(zoneBounds(zone, source).getCenter(new Vector3()).x) < 0.1,
    zone,
  );
}
const overview = zoneBounds("overview", source);
const eyes = zoneBounds("eyes", source);
const mouthBounds = zoneBounds("mouth", source);
const hairBounds = zoneBounds("hair", source);
assert(overview && eyes && mouthBounds && hairBounds);
assert(overview.max.y > hairBounds.max.y - 0.001);
assert(Math.abs(eyes.getCenter(new Vector3()).y - 0.33) < 0.001);
assert(Math.abs(mouthBounds.getCenter(new Vector3()).y - 0.22) < 0.001);
assert(Math.abs(hairBounds.getCenter(new Vector3()).y - 0.47) < 0.001);
assert(eyes.getSize(new Vector3()).x < overview.getSize(new Vector3()).x);
assert(
  mouthBounds.getSize(new Vector3()).y < overview.getSize(new Vector3()).y,
);

const camera = new PerspectiveCamera(29, 1, 0.01, 4);
camera.position.set(0, 0.29, 0.7);
camera.lookAt(0, 0.29, 0);
const controls = {
  target: new Vector3(0, 0.29, 0),
  minDistance: 0.05,
  maxDistance: 1.6,
  getDistance() {
    return camera.position.distanceTo(this.target);
  },
};
const eyesGoal = cameraGoal("eyes", source, camera, controls);
const hairGoal = cameraGoal("hair", source, camera, controls);
assert(eyesGoal && hairGoal);
assert(Math.abs(eyesGoal.target.y - 0.33) < 0.001);
assert(Math.abs(hairGoal.target.y - 0.47) < 0.001);
assert(eyesGoal.position.z > eyesGoal.target.z);
assert(eyesGoal.distance < hairGoal.distance);

assert.equal(cameraTransitionProgress(0, 240), 0);
assert(cameraTransitionProgress(120, 240) > 0);
assert(cameraTransitionProgress(120, 240) < 1);
assert.equal(cameraTransitionProgress(240, 240), 1);
assert.equal(cameraTransitionProgress(500, 240), 1);

const listeners = new Map();
const orbit = {
  ...controls,
  addEventListener(type, fn) {
    listeners.set(type, fn);
  },
  removeEventListener(type) {
    listeners.delete(type);
  },
  update() {},
};
const animated = createZoneCamera(camera, orbit, () => source, {
  reducedMotion: () => false,
  duration: 240,
});
assert(animated.focus("eyes", 1000));
const start = camera.position.clone();
animated.step(1120);
assert(camera.position.distanceTo(start) > 0);
const during = camera.position.clone();
listeners.get("start")();
animated.step(1400);
assert.deepEqual(camera.position.toArray(), during.toArray());
animated.dispose();
assert(!listeners.has("start"));

const immediateCamera = new PerspectiveCamera(29, 1, 0.01, 4);
immediateCamera.position.set(0, 0.29, 0.7);
immediateCamera.lookAt(0, 0.29, 0);
const immediateControls = {
  ...controls,
  target: new Vector3(0, 0.29, 0),
  addEventListener() {},
  removeEventListener() {},
  update() {},
};
const immediate = createZoneCamera(
  immediateCamera,
  immediateControls,
  () => source,
  { reducedMotion: () => true },
);
assert(immediate.focus("mouth", 0));
const immediateGoal = cameraGoal(
  "mouth",
  source,
  immediateCamera,
  immediateControls,
);
assert(immediateGoal);
assert.deepEqual(
  immediateCamera.position.toArray(),
  immediateGoal.position.toArray(),
);
immediate.dispose();

console.log("PASS Stage camera zones / geometry, motion, manual control");
