import assert from "node:assert/strict";
import {
  BufferGeometry,
  Float32BufferAttribute,
  Mesh,
  Object3D,
  Vector3,
} from "three";
import { bustA } from "./src/bustA.ts";
import { crewNeck } from "./src/crewNeck.ts";
import { cards, groom } from "./src/hair.ts";
import { HairGuides } from "./src/hairGuides.ts";
import { surface } from "./src/hairSurface.ts";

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

function bodyGeometry() {
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    "position",
    new Float32BufferAttribute(
      [
        -0.04, 0.20, 0.04,
        0.04, 0.20, 0.04,
        -0.04, 0.23, 0.08,
        0.04, 0.23, 0.08,
        -0.04, 0.26, 0.02,
        0.04, 0.26, 0.02,
      ],
      3,
    ),
  );
  return geometry;
}

function makeHairRun(shirt) {
  const falls = [];
  const geometry = cards(
    grid,
    { ...groom, style: "longWavy" },
    false,
    falls,
    detail,
  );
  const neck = new Object3D();
  const head = new Object3D();
  const mesh = new Mesh(geometry);
  neck.add(shirt);
  neck.add(head);
  head.add(mesh);
  head.position.set(0, 0.094, 0.028);
  mesh.position.set(0, 0.094, -0.016);
  const guides = new HairGuides(
    mesh,
    falls,
    false,
    new Vector3(0.001, 0.001, 0.001),
    head,
    { ...detail, dynamics: false },
  );
  return { geometry, head, mesh, guides };
}

{
  const shirt = crewNeck();
  const position = shirt.geometry.getAttribute("position");
  const neutral = position.array.slice();

  bustA(shirt, 1.4, -1, 2, 2, true);
  const state = shirt.userData.bust;
  assert(state, "bust diagnostics are required");
  assert.equal(state.enabled, true);
  assert.equal(state.breath, 1);
  assert.equal(state.left, 0);
  assert.equal(state.right, 1);
  assert.equal(state.turn, 1);
  assert(state.maxDisplacementMM > 0, "enabled garment did not deform");
  assert.equal(state.collarDriftMM, 0, "the collar must stay fixed");
  assert.equal(state.baseDriftMM, 0, "the garment base must stay stabilised");
  assert(
    position.array.some((value, i) => Math.abs(value - neutral[i]) > 1e-4),
    "local thorax deformation is missing",
  );
  assert(
    state.delta.some((value) => Math.abs(value) > 1e-4),
    "bust diagnostics must expose usable local deltas",
  );

  bustA(shirt, -2, 1, 1, -2, false);
  assert.equal(state.enabled, false);
  assert.equal(state.breath, -1);
  assert.equal(state.left, 1);
  assert.equal(state.right, 1);
  assert.equal(state.turn, -1);
  assert.deepEqual(position.array, neutral, "disabled bust must restore bind pose");
  assert.equal(state.maxDisplacementMM, 0);
}

{
  const shirt = crewNeck();
  const position = shirt.geometry.getAttribute("position");
  const neutral = position.array.slice();
  const sideSignal = (left, right) => {
    bustA(shirt, 0, left, right, 0, true);
    let leftRise = 0;
    let rightRise = 0;
    for (let i = 0; i < position.count; i++) {
      const x = neutral[3 * i];
      const dy = position.getY(i) - neutral[3 * i + 1];
      if (x < -0.02) leftRise = Math.max(leftRise, Math.abs(dy));
      if (x > 0.02) rightRise = Math.max(rightRise, Math.abs(dy));
    }
    return { leftRise, rightRise };
  };
  const left = sideSignal(1, 0);
  const right = sideSignal(0, 1);
  assert(left.leftRise > left.rightRise * 2, "left clavicle leaked to the right");
  assert(right.rightRise > right.leftRise * 2, "right clavicle leaked to the left");
}

{
  const shirt = crewNeck();
  const run = makeHairRun(shirt);
  bustA(shirt, 0, 0, 0, 0, true);
  const finish = surface(
    run.mesh,
    run.head,
    bodyGeometry(),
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
  assert(shader.uniforms.rings, "GPU garment collision rings are missing");
  const neutralFront = shader.uniforms.rings.value[10].z;
  bustA(shirt, 1, 1, 0, 0, true);
  finish.update();
  const state = shirt.userData.bust;
  assert.notEqual(
    shader.uniforms.rings.value[10].z,
    neutralFront,
    "GPU collision profile did not follow the garment",
  );
  assert.equal(shader.uniforms.rings.value[10].z, state.rings[10 * 4 + 2]);
  assert.equal(shader.uniforms.drops.value[10], state.drops[10]);
}

{
  const shirt = crewNeck();
  const run = makeHairRun(shirt);
  bustA(shirt, 0, 0, 0, 0, true);
  assert(run.guides.profileAt(-0.02, 0.5));
  const neutralWidth = run.guides.profileWidth;
  run.guides.step(0, 1);
  run.guides.step(1000 / 60, 1);
  bustA(shirt, 1, 1, 1, 1, true);
  assert(run.guides.profileAt(-0.02, 0.5));
  assert.notEqual(
    run.guides.profileWidth,
    neutralWidth,
    "CPU collision profile did not follow the garment",
  );
  run.guides.step(2000 / 60, 1);
  const deformed = run.guides.texture.image.data;
  assert(deformed.every(Number.isFinite), "CPU collision output is not finite");
  assert(run.guides.contacts > 0, "CPU hair collision path was not exercised");
}

console.log("bust A garment and CPU/GPU collision contracts passed");
