import * as T from "three";
import { solveXpbdE } from "./hairPhysicsE.ts";
import { followers } from "./hairFollowers.ts";
import { bustProfile } from "./bustA.ts";

export type Fall = { base: number; steps: number };
export type HairGuideOptions = {
  physicsE?: boolean;
  dynamics: boolean;
  collisions: boolean;
  damping: number;
  margin: number;
};
const dt = 1 / 120;
const down = new T.Vector3(0, -1, 0);

import { sections as shirtSections } from "./crewNeck.ts";

type GuidePoint = {
  rest: T.Vector3;
  p: T.Vector3;
  before: T.Vector3;
  v: T.Vector3;
  contactNormal: T.Vector3;
  length: number;
  free: number;
  freeLength: number;
  u: number;
  group: number;
  lambda: number;
  bendLambda: number;
  contactLambda: number;
  surface: number;
  clearance: number;
  hit: boolean;
};

// Positions and corrections in groom-local metres. Each row describes a
// centreline, never the ribbon edges. Store offsets so fine curls survive.
function centres(mesh: T.Mesh, { base, steps }: Fall, count: number) {
  const pos = mesh.geometry.getAttribute("position");
  const edge = new T.Vector3();
  function middle(i: number) {
    const k = base + 2 * i;
    return new T.Vector3()
      .fromBufferAttribute(pos, k)
      .lerp(edge.fromBufferAttribute(pos, k + 1), 0.5);
  }
  return Array.from({ length: count }, (_, i) => {
    const t = (i * steps) / (count - 1),
      k = Math.min(steps - 1, Math.floor(t));
    return middle(k).lerp(middle(k + 1), t - k);
  });
}

// Farthest-first in both middle and tip space, so short cheek locks and
// long rear sections do not share a driver just because they start together.
function bind(mesh: T.Mesh, falls: Fall[], count: number, limit: number) {
  const paths = falls.map((f) => centres(mesh, f, count));
  const rows: T.Vector3[][] = [];
  const best = paths.map(() => Infinity),
    owners = paths.map(() => 0);
  const mid = Math.floor(count / 2),
    end = count - 1;
  let next = 0;
  while (rows.length < limit && best[next] > 1e-8) {
    const path = paths[next];
    rows.push(path);
    next = 0;
    for (let i = 0; i < paths.length; i++) {
      const d =
        path[mid].distanceToSquared(paths[i][mid]) +
        path[end].distanceToSquared(paths[i][end]);
      if (d < best[i]) {
        best[i] = d;
        owners[i] = rows.length - 1;
      }
      if (best[i] > best[next]) next = i;
    }
  }
  const attr = new T.BufferAttribute(
    new Float32Array(mesh.geometry.getAttribute("position").count * 2).fill(-1),
    2,
  );
  falls.forEach(({ base, steps }, i) => {
    for (let j = 0; j <= steps; j++) {
      const k = base + 2 * j,
        s = (j * end) / steps;
      attr.setXY(k, owners[i], s);
      attr.setXY(k + 1, owners[i], s);
    }
  });
  // Resolve fine copies before the CPU follower atlas snapshots bindings.
  const pairs = mesh.geometry.userData.followers;
  if (pairs)
    for (let i = 0; i < pairs.length; i += 2)
      attr.setXY(pairs[i], attr.getX(pairs[i + 1]), attr.getY(pairs[i + 1]));
  mesh.geometry.setAttribute("guide", attr);
  return rows;
}

// Ellipsoid in the neck frame, fitted to the crew-neck width and depth.
// Preserve any overlap already present in the authored neutral silhouette.
const chest = new T.Vector3(0, -0.132, 0);
function radius2(p: T.Vector3, inv: T.Vector3) {
  return p.x * p.x * inv.x + p.y * p.y * inv.y + p.z * p.z * inv.z;
}

export class HairGuides {
  readonly physicsE: boolean;
  private readonly followers?: ReturnType<typeof followers>;
  get followerOffsets() {
    return this.followers?.texture;
  }
  get followerNeutralLengths() {
    return this.followers?.length;
  }
  readonly texture: T.DataTexture;
  private readonly contactsScale: T.Vector3;
  private readonly dynamics: boolean;
  private readonly collisions: boolean;
  private readonly damping: number;
  private readonly margin: number;
  private readonly shirtScaleX: number;
  private readonly shirtScaleZ: number;
  private readonly shirtScaleY: number;
  private readonly shirt?: T.Object3D;
  contacts = 0;
  private mesh: T.Mesh;
  private points: GuidePoint[];
  private width: number;
  private last = -Infinity;
  private remainder = 0;
  private orientation = new T.Quaternion();
  private local = new T.Quaternion();
  private target = new T.Quaternion();
  private previous = new T.Quaternion();
  private turn = new T.Quaternion();
  private inverseTurn = new T.Quaternion();
  private targetInverse = new T.Quaternion();
  private neutralDown = new T.Vector3();
  private gravity = new T.Vector3();
  private toNeck = new T.Matrix4();
  private fromNeck = new T.Matrix4();
  private tmp = new T.Vector3();
  private normal = new T.Vector3();
  private profileNormal = new T.Vector3();
  private profileWidth = 0;
  private profileFront = 0;
  private profileBack = 0;

  constructor(
    mesh: T.Mesh,
    falls: Fall[],
    compact: boolean,
    shirtScale: T.Vector3,
    head: T.Object3D,
    options?: HairGuideOptions,
  ) {
    this.mesh = mesh;
    this.physicsE = options?.physicsE === true;
    this.width = compact ? 8 : 12;
    this.dynamics = options?.dynamics === true;
    this.collisions = options?.collisions === true;
    this.damping = T.MathUtils.clamp(options?.damping ?? 1, 0.7, 1.5);
    this.margin = T.MathUtils.clamp(options?.margin ?? 2, 0, 6) * 0.001;
    this.shirtScaleX = shirtScale.x;
    this.shirtScaleZ = shirtScale.z;
    this.shirt =
      head.parent?.children.find(
        (child) => child !== head && child instanceof T.Mesh && child.userData.bustA,
      ) ??
      head.parent?.children.find(
        (child) => child !== head && child instanceof T.Mesh,
      );
    this.shirtScaleY =
      this.shirt && Math.abs(this.shirt.scale.y) < 0.01
        ? this.shirt.scale.y
        : 0.001;
    const rows = bind(mesh, falls, this.width, compact ? 64 : 128);
    const data = new Float32Array(rows.length * this.width * 4);
    this.texture = new T.DataTexture(
      data,
      this.width,
      rows.length,
      T.RGBAFormat,
      T.FloatType,
    );
    if (this.physicsE) this.followers = followers(mesh, this.texture);
    const x = 213 * shirtScale.x,
      z = 113 * shirtScale.z;
    this.contactsScale = new T.Vector3(
      1 / (x * x),
      1 / (0.181 * 0.181),
      1 / (z * z),
    );
    mesh.updateMatrix();
    this.points = rows.flatMap((row, r) => {
      let distance = 0;
      const total = row.reduce(
        (sum, point, j) => sum + (j ? point.distanceTo(row[j - 1]) : 0),
        0,
      );
      const group = T.MathUtils.clamp(
        0.5 + Math.atan2(row[0].x, row[0].z) / (2 * Math.PI),
        0,
        1,
      );
      return row.map((rest, j) => {
        const length = j ? rest.distanceTo(row[j - 1]) : 0;
        distance += length;
        const bind = rest
          .clone()
          .applyMatrix4(mesh.matrix)
          .add(head.position)
          .sub(chest);
        const free = T.MathUtils.smoothstep(-rest.y, 0, 0.2);
        data[4 * (r * this.width + j) + 3] = 1 / Math.max(length, 0.005);
        return {
          rest,
          p: rest.clone(),
          before: rest.clone(),
          v: new T.Vector3(),
          contactNormal: new T.Vector3(),
          length,
          free,
          freeLength: T.MathUtils.clamp(
            free * 0.35 + (distance / Math.max(total, 0.005)) * 0.65,
            0,
            1,
          ),
          u: j / Math.max(1, row.length - 1),
          group,
          lambda: 0,
          bendLambda: 0,
          contactLambda: 0,
          surface: Math.min(1, radius2(bind, this.contactsScale)),
          clearance: Math.min(0.09, Math.hypot(rest.x, rest.z)),
          hit: false,
        };
      });
    });
    mesh.getWorldQuaternion(this.target);
    this.orientation.copy(this.target);
    this.targetInverse.copy(this.target).invert();
    this.neutralDown.copy(down);
    this.local.copy(head.quaternion);
    this.texture.needsUpdate = true;
  }

  step(ms: number, gain: number) {
    if (this.dynamics || this.collisions) {
      this.stepD(ms, gain);
      // A paused clock resets inertia, not the static contact envelope.
      this.followers?.update(!(gain > 0));
      return;
    }
    this.stepClassic(ms, gain);
  }

  private stepClassic(ms: number, gain: number) {
    const elapsed = (ms - this.last) / 1000;
    this.last = ms;
    this.contacts = 0;
    const mesh = this.mesh;
    const head = mesh.parent!;
    mesh.getWorldQuaternion(this.target);
    if (!(elapsed > 0 && elapsed <= 0.16 && gain > 0)) {
      this.orientation.copy(this.target);
      this.local.copy(head.quaternion);
      this.remainder = 0;
      for (const a of this.points) {
        a.p.copy(a.rest);
        a.v.setScalar(0);
      }
    } else {
      this.remainder += elapsed;
      const ticks = Math.floor(this.remainder / dt + 1e-8);
      this.remainder -= ticks * dt;
      if (!ticks) return;
      for (let k = Math.min(ticks, 12); k > 0; k--) {
        this.local.slerp(head.quaternion, 1 / k);
        this.toNeck
          .compose(head.position, this.local, head.scale)
          .multiply(mesh.matrix);
        this.fromNeck.copy(this.toNeck).invert();
        this.previous.copy(this.orientation);
        this.orientation.slerp(this.target, 1 / k);
        this.turn.copy(this.orientation).invert();
        // Neutral gravity is already baked into the cut. Only its change
        // relative to the head (including its neck parent) drives the locks.
        this.gravity
          .copy(down)
          .applyQuaternion(this.turn)
          .sub(down)
          .multiplyScalar(9.81 * gain);
        this.turn.multiply(this.previous);
        this.integrate(gain);
      }
    }
    const data = this.texture.image.data as Float32Array;
    for (let i = 0; i < this.points.length; i++) {
      const a = this.points[i];
      this.tmp.subVectors(a.p, a.rest).toArray(data, 4 * i);
    }
    this.texture.needsUpdate = true;
  }

  private integrate(gain: number) {
    const points = this.points,
      w = this.width,
      d = this.tmp;
    for (let i = 2; i < points.length; i++) {
      if (i % w < 2) continue;
      const a = points[i];
      a.lambda = 0;
      a.hit = false;
      // Transport a fraction of the tip's motion into the new moving frame.
      // Do not feed this frame change back into the spring velocity.
      d.copy(a.p).applyQuaternion(this.turn).sub(a.p).clampLength(0, 0.01);
      a.p.addScaledVector(d, gain * a.free * 0.65);
      a.before.copy(a.p);
      const k = 260 - 201 * a.free;
      a.v
        .multiplyScalar(1 - dt * (22 - 10 * a.free))
        .addScaledVector(this.gravity, a.free * dt)
        .addScaledVector(d.subVectors(a.rest, a.p), k * dt);
      a.p.addScaledVector(a.v, dt);
    }
    // Compliant length constraints. Lambda is accumulated across iterations,
    // reset per physical step. Both points at the root are kinematic.
    const alpha = 1e-6 / (dt * dt);
    for (let pass = 0; pass < 4; pass++) {
      for (let i = 2; i < points.length; i++) {
        const j = i % w;
        if (j < 2) continue;
        const a = points[i],
          b = points[i - 1];
        const len = d.subVectors(a.p, b.p).length();
        if (len > 1e-8) {
          const dl =
            (a.length - len - alpha * a.lambda) / ((j === 2 ? 1 : 2) + alpha);
          a.lambda += dl;
          a.p.addScaledVector(d, dl / len);
          if (j > 2) b.p.addScaledVector(d, -dl / len);
        }
        // Keep the side locks outside the ear / cheek envelope, tapering
        // into the neck. Don't push a fitted root out of the scalp.
        const r2 = a.p.x * a.p.x + a.p.z * a.p.z;
        const r = Math.min(
          a.clearance,
          Math.max(0.052, 0.09 + Math.min(0, a.p.y + 0.057) * 0.43),
        );
        if (r2 < r * r && r2 > 1e-10) {
          const scale = r / Math.sqrt(r2);
          a.p.x *= scale;
          a.p.z *= scale;
        }
        if (a.free > 0) {
          d.copy(a.p).applyMatrix4(this.toNeck).sub(chest);
          const q = radius2(d, this.contactsScale);
          if (q > 1e-10 && q < a.surface - 1e-7) {
            const n = this.normal.copy(d).multiply(this.contactsScale);
            d.addScaledVector(
              n,
              Math.min(
                0.012 / n.length(),
                (a.surface - q) / (2 * n.lengthSq()),
              ),
            );
            a.p.copy(d).add(chest).applyMatrix4(this.fromNeck);
            a.hit = true;
          }
        }
      }
    }
    for (let i = 2; i < points.length; i++) {
      if (i % w < 2) continue;
      const a = points[i];
      if (a.hit) this.contacts++;
      a.v
        .subVectors(a.p, a.before)
        .multiplyScalar((a.hit ? 0.65 : 1) / dt)
        .clampLength(0, 1.3);
    }
  }

  private stepD(ms: number, gain: number) {
    const elapsed = (ms - this.last) / 1000;
    this.last = ms;
    this.contacts = 0;
    const mesh = this.mesh;
    const head = mesh.parent!;
    const strength = T.MathUtils.clamp(gain, 0, 1);
    mesh.getWorldQuaternion(this.target);
    if (!(elapsed > 0 && elapsed <= 0.16 && strength > 0)) {
      this.resetD(head);
      this.writeDTexture();
      return;
    }
    const angularDelta =
      2 *
      Math.acos(
        T.MathUtils.clamp(Math.abs(this.orientation.dot(this.target)), 0, 1),
      );
    // A reset or a dragged camera can move farther than a physical frame. Do
    // not turn that discontinuity into a stored spring kick.
    if (angularDelta > 0.62) {
      this.resetD(head);
      this.writeDTexture();
      return;
    }
    if (!this.dynamics) {
      this.resetD(head);
      if (this.collisions) {
        this.toNeck
          .compose(head.position, head.quaternion, head.scale)
          .multiply(mesh.matrix);
        this.fromNeck.copy(this.toNeck).invert();
        for (let i = 0; i < this.points.length; i++) {
          const a = this.points[i];
          if (a.freeLength > 0 && this.resolveDContact(a)) this.contacts++;
        }
      }
      this.writeDTexture();
      return;
    }
    this.remainder += elapsed;
    let ticks = Math.floor(this.remainder / dt + 1e-8);
    this.remainder -= ticks * dt;
    if (!ticks) return;
    if (ticks > 12) {
      ticks = 12;
      this.remainder = 0;
    }
    for (let k = ticks; k > 0; k--) {
      this.local.slerp(head.quaternion, 1 / k);
      this.toNeck
        .compose(head.position, this.local, head.scale)
        .multiply(mesh.matrix);
      this.fromNeck.copy(this.toNeck).invert();
      this.previous.copy(this.orientation);
      this.orientation.slerp(this.target, 1 / k);
      this.turn.copy(this.previous).invert().multiply(this.orientation);
      this.inverseTurn.copy(this.turn).invert();
      this.targetInverse.copy(this.orientation).invert();
      // Gravity is measured from the authored vertical frame. A twenty-degree
      // turn therefore still has a real gravity component, while the neutral
      // authored drape remains untouched.
      this.gravity
        .copy(down)
        .applyQuaternion(this.targetInverse)
        .sub(this.neutralDown)
        .multiplyScalar(9.81 * strength);
      this.integrateD(strength);
    }
    this.writeDTexture();
  }

  private resetD(head: T.Object3D) {
    this.orientation.copy(this.target);
    this.targetInverse.copy(this.target).invert();
    this.local.copy(head.quaternion);
    this.remainder = 0;
    for (let i = 0; i < this.points.length; i++) {
      const a = this.points[i];
      a.p.copy(a.rest);
      a.before.copy(a.rest);
      a.v.setScalar(0);
      a.contactNormal.setScalar(0);
      a.lambda = 0;
      a.hit = false;
    }
  }

  private writeDTexture() {
    const data = this.texture.image.data as Float32Array;
    for (let i = 0; i < this.points.length; i++) {
      const a = this.points[i];
      this.tmp.subVectors(a.p, a.rest).toArray(data, 4 * i);
    }
    this.texture.needsUpdate = true;
  }

  private integrateD(gain: number) {
    const points = this.points;
    const w = this.width;
    const d = this.tmp;
    for (let i = 0; i < points.length; i++) {
      const j = i % w;
      const a = points[i];
      if (j < 2) {
        a.p.copy(a.rest);
        a.before.copy(a.rest);
        a.v.setScalar(0);
        a.lambda = 0;
        a.hit = false;
        continue;
      }
      a.lambda = 0;
      a.hit = false;
      a.contactNormal.setScalar(0);
      // Move the free section only part-way with the new frame. This is the
      // inertia term; it is bounded so a camera jump cannot create a kink.
      d.copy(a.p)
        .applyQuaternion(this.inverseTurn)
        .sub(a.p)
        .clampLength(0, 0.014);
      const inertia =
        gain * a.freeLength * (0.12 + 0.56 * a.u) * (0.86 + 0.14 * a.group);
      a.p.addScaledVector(d, inertia);
      a.before.copy(a.p);
      const stiffness =
        (390 - 230 * a.freeLength) * (1 - 0.24 * a.u) * (0.9 + 0.1 * a.group);
      this.normal.subVectors(a.rest, a.p);
      a.v
        .addScaledVector(this.normal, stiffness * dt)
        .addScaledVector(this.gravity, a.freeLength * (0.58 + 0.42 * a.u) * dt)
        .multiplyScalar(
          Math.exp(
            -(2 * Math.sqrt(stiffness) + 10 * a.freeLength) *
              this.damping *
              (0.88 + 0.18 * a.u + 0.08 * a.group) *
              dt,
          ),
        )
        .clampLength(0, 1.3);
      a.p.addScaledVector(a.v, dt);
      const maxOffset =
        0.105 * (0.24 + 0.76 * a.freeLength) * (0.34 + 0.66 * a.u);
      this.normal.subVectors(a.p, a.rest);
      if (this.normal.lengthSq() > maxOffset * maxOffset) {
        a.p
          .copy(a.rest)
          .addScaledVector(this.normal, maxOffset / this.normal.length());
        a.v.multiplyScalar(0.25);
      }
    }
    if (this.physicsE) {
      const before = this.probePosition,
        hit = this.probeContact;
      solveXpbdE(
        points,
        {
          width: w,
          dt,
          passes: w <= 8 ? 6 : 8,
          tolerance: 2e-6,
          lengthCompliance: 2e-8,
          bendCompliance: 8e-8,
        },
        (_, i) => {
          const a = points[i];
          if (!this.collisions || a.freeLength <= 0) return;
          before.copy(a.p);
          if (!this.resolveDContact(a)) return;
          hit.gap = a.p.distanceTo(before);
          hit.normal.copy(a.contactNormal);
          a.p.copy(before);
          return hit.gap > 1e-10 ? hit : undefined;
        },
      );
      this.contacts = 0;
      for (const a of points) if (a.hit) this.contacts++;
      this.velocityD();
      return;
    }
    // XPBD-style length constraints. Compliance rises with free length, but
    // the roots remain exactly kinematic and all rows get the same passes.
    this.constrain(w <= 8 ? 4 : 8);
    if (this.collisions) {
      for (let i = 2; i < points.length; i++) {
        if (i % w < 2) continue;
        const a = points[i];
        if (a.freeLength > 0 && this.resolveDContact(a)) this.contacts++;
        a.lambda = 0;
      }
      this.constrain(4);
    }
    this.velocityD();
  }

  private probePosition = new T.Vector3();
  private probeContact = { gap: 0, normal: new T.Vector3() };
  private constrain(passes: number) {
    const points = this.points,
      w = this.width,
      d = this.tmp;
    for (let pass = 0; pass < passes; pass++) {
      for (let i = 2; i < points.length; i++) {
        const j = i % w;
        if (j < 2) continue;
        const a = points[i];
        const b = points[i - 1];
        const len = d.subVectors(a.p, b.p).length();
        if (len <= 1e-8 || a.length <= 1e-8) continue;
        const alpha =
          (2e-8 + 1.6e-7 * a.freeLength * (0.58 + 0.42 * a.u)) / (dt * dt);
        const dl =
          (a.length - len - alpha * a.lambda) / ((j === 2 ? 1 : 2) + alpha);
        a.lambda += dl;
        d.multiplyScalar(dl / len);
        a.p.add(d);
        if (j > 2) b.p.sub(d);
      }
    }
  }

  private velocityD() {
    const points = this.points,
      w = this.width,
      d = this.tmp;
    for (let i = 2; i < points.length; i++) {
      if (i % w < 2) continue;
      const a = points[i];
      a.v
        .subVectors(a.p, a.before)
        .multiplyScalar(1 / dt)
        .clampLength(0, 1.3);
      if (a.hit) {
        // Dampen incoming speed, not the outgoing recovery spring.
        const normalSpeed = a.v.dot(a.contactNormal);
        if (normalSpeed < 0 && a.v.dot(d.subVectors(a.p, a.rest)) > 0)
          a.v.addScaledVector(a.contactNormal, -normalSpeed);
        a.v.multiplyScalar(
          Math.max(0, 1 - (4.2 + 2.8 * a.freeLength) * this.damping * dt),
        );
      }
      if (
        a.v.lengthSq() < 1e-8 &&
        this.normal.subVectors(a.p, a.rest).lengthSq() < 1e-10
      )
        a.v.setScalar(0);
    }
  }

  private profileAt(y: number, zNorm: number) {
    const frontness = Math.max(0, zNorm);
    const dynamic = bustProfile(this.shirt);
    const useDynamic =
      !!dynamic && dynamic.rings.length >= shirtSections.length * 4;
    const rings = useDynamic ? dynamic!.rings : undefined;
    const drops = useDynamic ? dynamic!.drops : undefined;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let s = 0; s < shirtSections.length; s++) {
      const section = shirtSections[s];
      const height = rings
        ? rings[4 * s + 3] * this.shirtScaleY
        : section[3] * 0.001;
      const drop = rings
        ? drops![s] * this.shirtScaleY
        : section[4] * 0.001;
      const sy = height - drop * frontness * frontness;
      minY = Math.min(minY, sy);
      maxY = Math.max(maxY, sy);
    }
    if (y < minY - 0.012 || y > maxY + 0.012) return false;
    let bestError = Infinity;
    let best = 0;
    let bestT = 0;
    for (let i = 0; i < shirtSections.length - 1; i++) {
      const a = shirtSections[i];
      const b = shirtSections[i + 1];
      const ay =
        (rings ? rings[4 * i + 3] * this.shirtScaleY : a[3] * 0.001) -
        (rings ? drops![i] * this.shirtScaleY : a[4] * 0.001) *
          frontness *
          frontness;
      const by =
        (rings
          ? rings[4 * (i + 1) + 3] * this.shirtScaleY
          : b[3] * 0.001) -
        (rings
          ? drops![i + 1] * this.shirtScaleY
          : b[4] * 0.001) *
          frontness *
          frontness;
      const t = T.MathUtils.clamp((y - ay) / (by - ay || 1), 0, 1);
      const error = Math.abs(y - T.MathUtils.lerp(ay, by, t));
      if (error < bestError) {
        bestError = error;
        best = i;
        bestT = t;
      }
    }
    const a = shirtSections[best];
    const b = shirtSections[best + 1];
    this.profileWidth = T.MathUtils.lerp(
      rings ? rings[4 * best] * this.shirtScaleX : a[0] * this.shirtScaleX,
      rings
        ? rings[4 * (best + 1)] * this.shirtScaleX
        : b[0] * this.shirtScaleX,
      bestT,
    );
    this.profileFront = T.MathUtils.lerp(
      rings
        ? rings[4 * best + 1] * this.shirtScaleZ
        : a[1] * this.shirtScaleZ,
      rings
        ? rings[4 * (best + 1) + 1] * this.shirtScaleZ
        : b[1] * this.shirtScaleZ,
      bestT,
    );
    this.profileBack = T.MathUtils.lerp(
      rings
        ? rings[4 * best + 2] * this.shirtScaleZ
        : a[2] * this.shirtScaleZ,
      rings
        ? rings[4 * (best + 1) + 2] * this.shirtScaleZ
        : b[2] * this.shirtScaleZ,
      bestT,
    );
    return true;
  }

  private resolveDContact(a: GuidePoint) {
    this.tmp.copy(a.p).applyMatrix4(this.toNeck);
    const y = this.tmp.y;
    if (y > 0.057 || y < -0.18) return false;
    const horizontal = Math.hypot(this.tmp.x, this.tmp.z);
    const zNorm = horizontal > 1e-8 ? this.tmp.z / horizontal : 0;
    let touched = false;
    if (this.profileAt(y, zNorm)) {
      const depth = zNorm >= 0 ? this.profileFront : this.profileBack;
      const width = Math.max(this.profileWidth, 0.01);
      const thick = Math.max(depth, 0.01);
      const q =
        (this.tmp.x * this.tmp.x) / (width * width) +
        (this.tmp.z * this.tmp.z) / (thick * thick);
      const target = 1 + this.margin / Math.max(Math.min(width, thick), 0.01);
      const targetQ = target * target;
      if (q < targetQ) {
        this.profileNormal.set(
          this.tmp.x / (width * width),
          0,
          this.tmp.z / (thick * thick),
        );
        let n2 = this.profileNormal.lengthSq();
        if (n2 < 1e-10) {
          this.profileNormal.set(a.rest.x >= 0 ? 1 : -1, 0, 0);
          n2 = 1;
        }
        // The final surface pass already lifts the authored overlap. Only
        // oppose additional inward motion relative to this posed rest point.
        const rest = this.normal.copy(a.rest).applyMatrix4(this.toNeck);
        const inward = rest.sub(this.tmp).dot(this.profileNormal) / n2;
        const correction = Math.min(
          Math.max(0, inward),
          0.003 / Math.sqrt(n2),
          (targetQ - q) / (2 * n2),
        );
        this.tmp.addScaledVector(this.profileNormal, correction);
        touched = true;
      }
    }
    // The shirt profile handles the torso. This smaller clearance field keeps
    // free locks off the ear, cheek and exposed neck above the collar.
    const neckProgress = T.MathUtils.smoothstep(-y, 0.005, 0.17);
    const cheekBand = Math.exp(-((y + 0.052) ** 2) / 0.0028);
    const clearance =
      0.031 + 0.026 * neckProgress + 0.012 * cheekBand + this.margin;
    const radius = Math.hypot(this.tmp.x, this.tmp.z);
    if (y < 0.045 && y > -0.18 && radius < clearance) {
      this.profileNormal.set(this.tmp.x, 0, this.tmp.z);
      if (this.profileNormal.lengthSq() < 1e-10)
        this.profileNormal.set(a.rest.x >= 0 ? 1 : -1, 0, 0);
      this.profileNormal.normalize();
      const rest = this.normal.copy(a.rest).applyMatrix4(this.toNeck);
      this.tmp.addScaledVector(
        this.profileNormal,
        Math.max(
          0,
          Math.min(
            clearance - radius,
            rest.sub(this.tmp).dot(this.profileNormal),
          ),
        ),
      );
      touched = true;
    }
    if (!touched) return false;
    a.p.copy(this.tmp).applyMatrix4(this.fromNeck);
    this.normal
      .copy(this.profileNormal)
      .normalize()
      .transformDirection(this.fromNeck)
      .normalize();
    a.contactNormal.copy(this.normal);
    a.hit = true;
    return true;
  }
}
