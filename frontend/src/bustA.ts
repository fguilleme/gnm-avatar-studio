import * as T from "three";
import { crewNeck, sections } from "./crewNeck.ts";

const ringSize = 80;
const ringCount = sections.length;
const clamp = T.MathUtils.clamp;
const smooth = T.MathUtils.smoothstep;

export type BustProfile = {
  /** [width, front depth, back depth, side height] per ring, in millimetres. */
  rings: Float32Array;
  /** Front drop per ring, in millimetres. */
  drops: Float32Array;
  version: number;
};

export type BustDiagnostics = BustProfile & {
  /** Per-vertex local displacement in the shirt's millimetre bind frame. */
  delta: Float32Array;
  enabled: boolean;
  breath: number;
  left: number;
  right: number;
  turn: number;
  maxDisplacementMM: number;
  collarDriftMM: number;
  baseDriftMM: number;
  verticesChanged: number;
  maxThoraxWeight: number;
  maxClavicleLeftWeight: number;
  maxClavicleRightWeight: number;
};

type BustState = BustDiagnostics & { rest: Float32Array };
export type BustShirt = ReturnType<typeof crewNeck>;

function stateFor(shirt: BustShirt, source: Float32Array): BustState {
  const old = shirt.userData.bust as BustState | undefined;
  if (old && old.rest.length === source.length) return old;
  const rings = new Float32Array(ringCount * 4);
  const drops = new Float32Array(ringCount);
  const delta = new Float32Array(source.length);
  const state: BustState = {
    rest: source.slice(),
    rings,
    drops,
    version: 0,
    delta,
    enabled: false,
    breath: 0,
    left: 0,
    right: 0,
    turn: 0,
    maxDisplacementMM: 0,
    collarDriftMM: 0,
    baseDriftMM: 0,
    verticesChanged: 0,
    maxThoraxWeight: 0,
    maxClavicleLeftWeight: 0,
    maxClavicleRightWeight: 0,
  };
  shirt.userData.bust = state;
  shirt.userData.bustA = true;
  return state;
}

function profileFromPositions(
  positions: Float32Array,
  rings: Float32Array,
  drops: Float32Array,
) {
  for (let r = 0; r < ringCount; r++) {
    let width = 0;
    let front = 0;
    let back = 0;
    let height = -Infinity;
    let frontY = Infinity;
    const start = r * ringSize;
    for (let j = 0; j < ringSize; j++) {
      const i = 3 * (start + j);
      const x = positions[i];
      const y = positions[i + 1];
      const z = positions[i + 2];
      width = Math.max(width, Math.abs(x));
      front = Math.max(front, z);
      back = Math.max(back, -z);
    }
    const sideBand = Math.max(1, Math.min(front || 1, back || 1) * 0.28);
    for (let j = 0; j < ringSize; j++) {
      const i = 3 * (start + j);
      const y = positions[i + 1];
      const z = positions[i + 2];
      if (Math.abs(z) <= sideBand) height = Math.max(height, y);
      if (z >= front * 0.72) frontY = Math.min(frontY, y);
    }
    if (!Number.isFinite(height)) {
      height = -Infinity;
      for (let j = 0; j < ringSize; j++)
        height = Math.max(height, positions[3 * (start + j) + 1]);
    }
    if (!Number.isFinite(frontY)) frontY = height;
    rings[4 * r] = Math.max(1, width);
    rings[4 * r + 1] = Math.max(1, front);
    rings[4 * r + 2] = Math.max(1, back);
    rings[4 * r + 3] = height;
    drops[r] = clamp(height - frontY, 0, 180);
  }
}

/**
 * Deform the local crew-neck garment for one frame.
 *
 * The mesh stays under the neck joint. Its bind positions are restored before
 * every evaluation, so repeated frames never accumulate numerical drift.
 */
export function bustA(
  shirt: BustShirt,
  breath: number,
  left: number,
  right: number,
  turn: number,
  enabled: boolean,
  visibleTee = false,
): void {
  const attribute = shirt.geometry.getAttribute("position");
  if (!attribute || attribute.itemSize !== 3) return;
  const source = attribute.array as Float32Array;
  const state = stateFor(shirt, source);
  const rest = state.rest;
  const b = clamp(Number.isFinite(breath) ? breath : 0, -1, 1);
  const l = clamp(Number.isFinite(left) ? left : 0, 0, 1);
  const r = clamp(Number.isFinite(right) ? right : 0, 0, 1);
  const tw = clamp(Number.isFinite(turn) ? turn : 0, -1, 1);
  const active = enabled === true;
  let maxDisplacement = 0;
  let collarDrift = 0;
  let baseDrift = 0;
  let changed = 0;
  let maxThorax = 0;
  let maxLeft = 0;
  let maxRight = 0;

  for (let i = 0; i < attribute.count; i++) {
    const offset = 3 * i;
    const x0 = rest[offset];
    const y0 = rest[offset + 1];
    const z0 = rest[offset + 2];
    const ring = Math.min(ringCount - 1, Math.floor(i / ringSize));
    const collar = visibleTee ? smooth(ring, 5.9, 8.6) : ring <= 3 ? 0 : smooth(ring, 3.25, 5.2);
    const base = 1 - smooth(ring, 13.35, 15);
    const thorax =
      Math.exp(-(((y0 + 24) / 70) ** 2)) * collar * base;
    const clavicleBand =
      smooth(y0, -46, 24) * (1 - smooth(y0, 24, 42)) * collar * base;
    const front = smooth(z0, -8, 62);
    const side = x0 < 0 ? l : r;
    const lateral=smooth(Math.abs(x0),44,120);
    const clavicle = clavicleBand * lateral * (.78+.22*front) * side;
    const turnWeight = Math.min(1, 0.75 * thorax + 0.45 * clavicle);
    maxThorax = Math.max(maxThorax, thorax);
    if (x0 < 0) maxLeft = Math.max(maxLeft, clavicleBand * front);
    else maxRight = Math.max(maxRight, clavicleBand * front);

    let x = x0;
    let y = y0;
    let z = z0;
    if (active && collar > 0 && base > 0) {
      const expand = 1 + 0.018 * b * thorax;
      x *= 1 + (expand - 1) * collar * base;
      z += b * thorax * (1.3 + 2.6 * front);
      y += b * thorax * (0.6 + 0.9 * front);
      y += clavicle * 5.8;
      z += clavicle * 2.7;
      x += Math.sign(x0 || 1) * clavicle * 1.7;
      if (turnWeight > 0) {
        const angle = tw * 0.065 * turnWeight;
        const c = Math.cos(angle);
        const s = Math.sin(angle);
        const tx = x * c - z * s;
        const tz = x * s + z * c;
        x += tx - x;
        z += tz - z;
      }
    }
    // Collar and the lower two rings are hard anchors, not merely low weights.
    if (ring <= 3 || ring >= 15 || !active) {
      x = x0;
      y = y0;
      z = z0;
    }
    source[offset] = x;
    source[offset + 1] = y;
    source[offset + 2] = z;
    state.delta[offset] = x - x0;
    state.delta[offset + 1] = y - y0;
    state.delta[offset + 2] = z - z0;
    const d = Math.hypot(x - x0, y - y0, z - z0);
    if (d > 1e-6) changed++;
    maxDisplacement = Math.max(maxDisplacement, d);
    if (ring <= 3) collarDrift = Math.max(collarDrift, d);
    if (ring >= 15) baseDrift = Math.max(baseDrift, d);
  }

  profileFromPositions(source, state.rings, state.drops);
  if (visibleTee && !active) sections.forEach(([w,f,b,y,drop],i)=>{
    state.rings.set([w,f,b,y],i*4); state.drops[i]=drop;
  });
  state.version++;
  state.enabled = active;
  state.breath = b;
  state.left = l;
  state.right = r;
  state.turn = tw;
  state.maxDisplacementMM = maxDisplacement;
  state.collarDriftMM = collarDrift;
  state.baseDriftMM = baseDrift;
  state.verticesChanged = changed;
  state.maxThoraxWeight = maxThorax;
  state.maxClavicleLeftWeight = maxLeft;
  state.maxClavicleRightWeight = maxRight;
  attribute.needsUpdate = true;
  shirt.geometry.computeVertexNormals();
}

export function bustProfile(shirt: T.Object3D | undefined): BustProfile | undefined {
  return shirt?.userData.bust as BustProfile | undefined;
}
