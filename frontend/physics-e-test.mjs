import { strict as assert } from "node:assert";
import { Mesh, Object3D, Vector3 } from "three";
import { cards, groom } from "./src/hair.ts";
import { HairGuides } from "./src/hairGuides.ts";
import { hairDetail } from "./src/hairDetail.ts";
import { surface } from "./src/hairSurface.ts";
import { solveXpbdE } from "./src/hairPhysicsE.ts";

const grid = Array.from({ length: 33 }, () => Array(64).fill(96));
const detail = {
  coverage: true,
  pigment: true,
  lighting: true,
  fibres: true,
  dynamics: true,
  collisions: true,
  quality: 1,
  gradient: 0.55,
  damping: 1,
  margin: 2,
  physicsE: true,
};

// XPBD E must keep one lambda through length → flexion → contact in a bounded
// substep. The contact is deliberately on the last point so a reset-after-
// contact implementation leaves a measurable length error.
{
  const points = Array.from({ length: 6 }, (_, i) => {
    const rest = new Vector3(0, -0.05 * i, 0);
    return {
      rest,
      p: rest.clone(),
      before: rest.clone(),
      v: new Vector3(),
      contactNormal: new Vector3(),
      length: 0.05,
      lambda: 0,
      bendLambda: 0,
      contactLambda: 0,
      hit: false,
    };
  });
  points[5].p.x = -0.025;
  const stats = solveXpbdE(
    points,
    {
      width: 6,
      dt: 1 / 120,
      passes: 16,
      tolerance: 1e-8,
      lengthCompliance: 0,
      bendCompliance: 0,
    },
    (point) =>
      point.p.x < 0
        ? { gap: -point.p.x, normal: new Vector3(1, 0, 0) }
        : undefined,
  );
  assert(stats.stopped, "XPBD E must stop within its bounded passes");
  assert(stats.contacts > 0, "XPBD E must project a contact");
  assert(
    points[5].p.x >= -1e-7,
    "contact projection did not clear penetration",
  );
  let worst = 0;
  for (let i = 1; i < points.length; i++)
    worst = Math.max(worst, points[i].p.distanceTo(points[i - 1].p) / 0.05 - 1);
  assert(worst < 1e-4, `length lambda was lost after contact: ${worst}`);
}

function make(options = detail, compact = false) {
  const falls = [];
  const geometry = cards(
    grid,
    { ...groom, style: "longWavy" },
    compact,
    falls,
    options,
  );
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
  return { geometry, head, mesh, sim };
}

// E is opt-in; D keeps its original controls and never advertises E physics.
const d = hairDetail(new URLSearchParams("hair=d"));
const e = hairDetail(new URLSearchParams("hair=e"));
assert(d && !d.physicsE, "D must not enable E physics");
assert.equal(e?.physicsE, true, "hair=e must enable physicsE");

const run = make();
assert.equal(run.sim.physicsE, true, "HairGuides must expose the E branch");
assert(run.sim.followerOffsets, "E must expose follower correction offsets");
assert(
  run.sim.followerOffsets.image.width * run.sim.followerOffsets.image.height >=
    run.geometry.getAttribute("position").count,
  "follower correction texture must have one texel per rendered vertex",
);

const data = run.sim.followerOffsets.image.data;
assert(data.every(Number.isFinite), "initial E offsets must be finite");
const finish = surface(
  run.mesh,
  run.head,
  run.geometry,
  new Vector3(0.001, 0.001, 0.001),
  detail,
);
const shader = {
  uniforms: {},
  vertexShader:
    "void main() { #include <begin_vertex> #include <morphtarget_vertex> }",
  fragmentShader: "",
};
finish.compile(shader);
assert(shader.uniforms.followerOffsets, "surface E must bind follower offsets");
assert(
  shader.vertexShader.includes("followerOffsetUV"),
  "surface E must sample per-vertex offsets",
);
assert(
  shader.vertexShader.includes(
    "followerCorrection.xyz*min(1.,followerCorrection.w)",
  ) && shader.vertexShader.includes("contact(p,smoothstep"),
  "surface E must allow a distributed post-contact follower correction",
);
run.sim.step(0, 1);
const firstContact = data.slice();
const binding = run.geometry.getAttribute("guide");
const copies = run.geometry.userData.followers;
let guidedCopies = 0;
for (let i = 0; i < copies.length; i += 2) {
  const driver = binding.getX(copies[i + 1]);
  if (driver < 0) continue;
  guidedCopies++;
  assert.equal(binding.getX(copies[i]), driver, "bind before caching offsets");
}
assert(guidedCopies > 0);
for (let i = 0; i < binding.count; i++)
  if (binding.getX(i) < 0)
    assert.equal(
      firstContact[4 * i + 3],
      0,
      "unguided bangs use shader contacts only",
    );
assert(
  firstContact.some((value, i) => i % 4 !== 3 && Math.abs(value) > 1e-6),
  "a clock reset must still project the drape, even without inertia",
);
run.sim.step(500, 1);
assert.deepEqual(data, firstContact, "a pause must not change static contacts");
assert(
  run.sim.followerNeutralLengths?.some((value) => value > 1e-6),
  "E must capture the displayed neutral follower-length reference",
);
for (let i = 1; i <= 180; i++) {
  run.head.rotation.z = (20 * Math.PI) / 180;
  run.sim.step((i * 1000) / 60, 1);
}
assert(run.sim.contacts > 0, "E must exercise the clothing contact path");
assert(
  data.every(Number.isFinite),
  "E offsets must stay finite after contacts",
);
assert(
  data.some((value) => Math.abs(value) > 1e-7),
  "E must write distributed corrections, not only a guide displacement",
);

// Turning sway off is a hard stop, not a stale dynamic kick.
run.head.rotation.z = 0;
run.sim.step(3017, 0);
assert(
  data.every((value) => Math.abs(value) < 1e-8),
  "sway=0 must clear follower corrections",
);

console.log(
  "physics E contract: opt-in, per-vertex follower texture, contacts and stop",
);
