import { strict as assert } from "node:assert";
import { Mesh, Object3D, Vector3 } from "three";
import { cards, groom } from "./src/hair.ts";
import { HairGuides } from "./src/hairGuides.ts";

const grid = Array.from({ length: 33 }, () => Array(64).fill(96));
function run(hz, mobile, style, neckOnly = false) {
  const falls = [],
    cut = { ...groom, style };
  const geometry = cards(grid, cut, mobile, falls);
  assert(falls.length);
  const neck = new Object3D(),
    head = new Object3D(),
    mesh = new Mesh(geometry);
  neck.add(head);
  head.add(mesh);
  head.position.set(0, 0.094, 0.028);
  mesh.position.set(0, 0.094, -0.016);
  const sim = new HairGuides(
    mesh,
    falls,
    mobile,
    new Vector3(0.001, 0.001, 0.001),
    head,
  );
  const { width, height, data } = sim.texture.image;
  assert.equal(width, mobile ? 8 : 12);
  assert.equal(height, mobile ? 64 : 128);
  const binding = geometry.getAttribute("guide");
  for (const { base, steps } of falls) {
    for (let i = base; i <= base + 2 * steps; i += 2) {
      assert.equal(binding.getX(i), binding.getX(i + 1));
      assert.equal(binding.getY(i), binding.getY(i + 1));
      assert(binding.getX(i) >= 0 && binding.getX(i) < height);
    }
  }
  const tips = () =>
    Array.from({ length: height }, (_, i) =>
      new Vector3().fromArray(data, 4 * ((i + 1) * width - 1)),
    );
  let hits = 0,
    held;
  for (let i = 0; i <= hz * 4; i++) {
    const t = i / hz,
      angle = (Math.min(1, 2 * t, Math.max(0, 6 - 2 * t)) * Math.PI) / 9;
    if (neckOnly) neck.rotation.x = angle;
    else head.rotation.z = angle;
    sim.step(t * 1000, 0.55);
    hits += sim.contacts;
    if (t === 2.5) held = tips();
  }
  assert(data.every(Number.isFinite));
  for (let row = 0; row < height; row++)
    for (let i = 0; i < 2; i++)
      assert.equal(
        new Vector3().fromArray(data, 4 * (row * width + i)).length(),
        0,
      );
  const peak = Math.max(...held.map((v) => v.length()));
  assert(peak > 0.009 && peak < 0.095, `held tilt: ${peak}`);
  assert(
    Math.max(...tips().map((v) => v.length())) < 0.001,
    "settle after returning upright",
  );
  if (!neckOnly && style === "longWavy") assert(hits > 0, "shoulder contacts");
  head.rotation.y = 0.62;
  sim.step(4017, 1);
  assert(tips().some((v) => v.length() > 0.001));
  sim.step(5017, 1);
  assert(
    tips().every((v) => v.length() === 0),
    "no stale kick after pause",
  );
  head.rotation.y = 0;
  sim.step(5050, 0);
  assert(tips().every((v) => v.length() === 0));
  console.log(
    style,
    hz,
    neckOnly ? "neck" : "head",
    height,
    width,
    "peak mm",
    (peak * 1000).toFixed(2),
    "contacts",
    hits,
  );
  sim.texture.dispose();
  return held;
}
for (const mobile of [true, false]) {
  for (const style of ["longWavy", "softBob"]) {
    const a = run(30, mobile, style),
      b = run(60, mobile, style);
    assert(Math.max(...a.map((v, i) => v.distanceTo(b[i]))) < 0.001);
  }
}
run(60, true, "longWavy", true);
