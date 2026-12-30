import { strict as assert } from "node:assert";
import { Mesh, Object3D, Vector3 } from "three";
import { cards, groom } from "./src/hair.ts";
import { HairGuides } from "./src/hairGuides.ts";

const grid = Array.from({ length: 33 }, () => Array(64).fill(96));
const rad = Math.PI / 180;
const D = { dynamics: true, collisions: true, damping: 1, margin: 2 };

function make(style = "longWavy", options, compact = false) {
  const falls = [];
  const geometry = cards(grid, { ...groom, style }, compact, falls);
  assert(falls.length > 0);
  const neck = new Object3D();
  const head = new Object3D();
  const mesh = new Mesh(geometry);
  neck.add(head);
  head.add(mesh);
  head.position.set(0, 0.094, 0.028);
  mesh.position.set(0, 0.094, -0.016);
  const sim = new HairGuides(
    mesh,
    falls,
    compact,
    new Vector3(0.001, 0.001, 0.001),
    head,
    options,
  );
  return { falls, geometry, head, mesh, sim };
}

function centre(geometry, base, j) {
  const position = geometry.getAttribute("position");
  const a = new Vector3().fromBufferAttribute(position, base + 2 * j);
  const b = new Vector3().fromBufferAttribute(position, base + 2 * j + 1);
  return a.lerp(b, 0.5);
}

function currentPoint(run, fall, j) {
  const { geometry, sim } = run;
  const binding = geometry.getAttribute("guide");
  const vertex = fall.base + 2 * j;
  const row = binding.getX(vertex);
  const sample = binding.getY(vertex);
  const width = sim.texture.image.width;
  const data = sim.texture.image.data;
  const lo = Math.floor(sample);
  const hi = Math.min(width - 1, lo + 1);
  const f = sample - lo;
  const displacement = new Vector3(
    data[4 * (row * width + lo)] * (1 - f) + data[4 * (row * width + hi)] * f,
    data[4 * (row * width + lo) + 1] * (1 - f) +
      data[4 * (row * width + hi) + 1] * f,
    data[4 * (row * width + lo) + 2] * (1 - f) +
      data[4 * (row * width + hi) + 2] * f,
  );
  return centre(geometry, fall.base, j).add(displacement);
}

function maxTip(run) {
  let peak = 0;
  for (const fall of run.falls) {
    const displacement = currentPoint(run, fall, fall.steps).sub(
      centre(run.geometry, fall.base, fall.steps),
    );
    peak = Math.max(peak, displacement.length());
  }
  return peak;
}

function maxStretch(run) {
  let ratio = 1;
  const points = run.sim.points;
  const width = run.sim.width;
  for (let i = 2; i < points.length; i++) {
    if (i % width < 2) continue;
    const point = points[i];
    const previous = points[i - 1];
    if (point.length > 1e-8)
      ratio = Math.max(ratio, point.p.distanceTo(previous.p) / point.length);
  }
  return ratio;
}

function maxDisplacement(run) {
  const data = run.sim.texture.image.data;
  let peak = 0;
  for (let i = 0; i < data.length; i += 4)
    peak = Math.max(peak, Math.hypot(data[i], data[i + 1], data[i + 2]));
  return peak;
}

function trajectory(hz, options = D, compact = false) {
  const run = make("longWavy", options, compact);
  const { head, sim } = run;
  const samples = [];
  let clock = 0;
  sim.step(clock, 1);
  for (let i = 1; i <= hz * 2.8; i++) {
    const t = i / hz;
    const angle =
      t < 0.8 ? 20 * (t / 0.8) : t < 1.6 ? 20 * (1 - (t - 0.8) / 0.8) : 0;
    head.rotation.z = angle * rad;
    clock = t * 1000;
    sim.step(clock, 1);
    samples.push({ angle, tip: maxTip(run), stretch: maxStretch(run) });
  }
  const peak = Math.max(...samples.map((sample) => sample.tip));
  const final = samples.at(-1).tip;
  const stretch = Math.max(...samples.map((sample) => sample.stretch));
  return { run, samples, peak, final, stretch, clock };
}

function testLegacySwitch() {
  const a = trajectory(60, null);
  const b = trajectory(60, {
    dynamics: false,
    collisions: false,
    damping: 1.5,
    margin: 6,
  });
  const da = a.run.sim.texture.image.data;
  const db = b.run.sim.texture.image.data;
  let difference = 0;
  for (let i = 0; i < da.length; i++)
    difference = Math.max(difference, Math.abs(da[i] - db[i]));
  assert(difference < 1e-12, `C changed when D is disabled: ${difference}`);
  a.run.sim.texture.dispose();
  b.run.sim.texture.dispose();
}

function testDynamicTrajectory() {
  const options = { dynamics: true, collisions: false, damping: 1, margin: 2 };
  const a = trajectory(30, options);
  const b = trajectory(60, options);
  assert(
    a.peak > 0.003,
    `20 degree angle produced no hair trajectory: ${a.peak}`,
  );
  assert(
    a.final < 0.003,
    `hair did not return after the angle trajectory: ${a.final}`,
  );
  assert(a.stretch < 1.16, `constraint stretch is unstable: ${a.stretch}`);
  assert(b.peak > 0.003, `60 Hz angle produced no hair trajectory: ${b.peak}`);
  assert(Math.abs(a.peak - b.peak) < 0.003, "30/60 Hz trajectories diverged");
  assert(Math.abs(a.final - b.final) < 0.001, "30/60 Hz return diverged");
  const compact = trajectory(60, options, true);
  assert.equal(compact.run.sim.texture.image.width, 8);
  assert.equal(compact.run.sim.texture.image.height, 64);
  assert(compact.peak > 0.002, "compact dynamics produced no trajectory");
  a.run.sim.texture.dispose();
  b.run.sim.texture.dispose();
  compact.run.sim.texture.dispose();
}

function testCollisionSwitchAndReset() {
  const noCollision = trajectory(60, {
    dynamics: true,
    collisions: false,
    damping: 1,
    margin: 2,
  });
  assert.equal(
    noCollision.run.sim.contacts,
    0,
    "disabled collisions still reported contacts",
  );
  noCollision.run.head.rotation.y = 1.35;
  noCollision.clock += 1000 / 60;
  noCollision.run.sim.step(noCollision.clock, 1);
  assert(
    maxDisplacement(noCollision.run) < 1e-6,
    "teleport left a stale dynamic kick",
  );
  noCollision.run.sim.texture.dispose();

  const collision = trajectory(60, D);
  assert(
    collision.run.sim.contacts > 0,
    "fitted shirt never received a contact",
  );
  for (let i = 1; i <= 180; i++)
    collision.run.sim.step(collision.clock + (i * 1000) / 60, 1);
  const residual = maxTip(collision.run);
  assert(residual < 0.001, `contact pinned a tip at ${residual} m`);
  assert(
    collision.stretch < 1.16,
    `contact projection stretched a lock: ${collision.stretch}`,
  );
  collision.run.sim.texture.dispose();
}

testLegacySwitch();
testDynamicTrajectory();
testCollisionSwitchAndReset();
// Match every timestamp on the 30 Hz grid, not just the two extrema.
for (const compact of [false, true]) {
  const a = make("longWavy", D, compact),
    b = make("longWavy", D, compact);
  let worst = 0,
    peak = 0;
  for (let i = 0; i <= 420; i++) {
    const roll = 20 * rad * Math.min(1, i / 30, Math.max(0, (180 - i) / 30));
    const yaw =
      35 * rad * Math.max(0, Math.min(1, (i - 180) / 18, (216 - i) / 18)) -
      35 * rad * Math.max(0, Math.min(1, (i - 216) / 18, (252 - i) / 18));
    for (const run of i % 2 ? [b] : [a, b]) {
      run.head.rotation.set(0, yaw, roll, "YXZ");
      run.sim.step((i * 1000) / 60, 0.55);
      peak = Math.max(peak, maxStretch(run));
    }
    if (i % 2 === 0) {
      const x = a.sim.texture.image.data,
        y = b.sim.texture.image.data;
      for (let j = 0; j < x.length; j++)
        worst = Math.max(worst, Math.abs(x[j] - y[j]));
    }
    if (i === 150) assert(maxTip(a) > 0.005);
  }
  assert(worst < 0.001);
  assert(maxTip(b) < 0.001);
  assert(peak < 1.04);
  console.log({
    compact,
    guideStretch: peak,
    deltaMM: worst * 1000,
    residualMM: maxTip(b) * 1000,
  });
}
console.log("physics D tests passed");
