import * as T from "three";

export type PhysicsEPoint = {
  rest: T.Vector3;
  p: T.Vector3;
  before: T.Vector3;
  v: T.Vector3;
  contactNormal: T.Vector3;
  length: number;
  freeLength: number;
  lambda: number;
  bendLambda: number;
  contactLambda: number;
  hit: boolean;
};

export type PhysicsEContact = {
  gap: number;
  normal: T.Vector3;
};

export type PhysicsEOptions = {
  width: number;
  dt: number;
  passes?: number;
  tolerance?: number;
  lengthCompliance?: number;
  bendCompliance?: number;
  contactCompliance?: number;
};

export type PhysicsEStats = {
  iterations: number;
  contacts: number;
  maxError: number;
  stopped: boolean;
};

function projectPair(
  delta: T.Vector3,
  a: PhysicsEPoint,
  b: PhysicsEPoint,
  restLength: number,
  alpha: number,
  weight: number,
  field: "lambda" | "bendLambda",
): number {
  const lambda = a[field];
  delta.subVectors(a.p, b.p);
  const length = delta.length();
  if (!(length > 1e-9)) return 0;
  const dl = (restLength - length - alpha * lambda) / (weight + alpha);
  const next = lambda + dl;
  const correction = delta.multiplyScalar((next - lambda) / length);
  a.p.add(correction);
  if (weight > 1) b.p.sub(correction);
  a[field] = next;
  return Math.abs(length - restLength);
}

/**
 * One bounded XPBD projection substep for authored hair rows.
 *
 * Lambdas are reset once at entry, then accumulated across the alternating
 * length/flexion/contact passes. Every compliance is converted with dt².
 */
export function solveXpbdE(
  points: PhysicsEPoint[],
  options: PhysicsEOptions,
  contact: (point: PhysicsEPoint, index: number) => PhysicsEContact | undefined,
): PhysicsEStats {
  const width = Math.max(2, Math.floor(options.width));
  const dt2 = Math.max(1e-12, options.dt * options.dt);
  const passes = Math.max(1, Math.min(16, Math.floor(options.passes ?? 8)));
  const tolerance = Math.max(1e-10, options.tolerance ?? 1e-6);
  const lengthAlpha = Math.max(0, options.lengthCompliance ?? 2e-8) / dt2;
  const bendAlpha = Math.max(0, options.bendCompliance ?? 4e-8) / dt2;
  const contactAlpha = Math.max(0, options.contactCompliance ?? 0) / dt2;

  // A lambda belongs to this substep, not to the previous contact frame.
  for (const point of points) {
    point.lambda = 0;
    point.bendLambda = 0;
    point.contactLambda = 0;
    point.hit = false;
    point.contactNormal.setScalar(0);
  }

  let maxError = Infinity;
  let contacts = 0;
  let iterations = 0;
  const delta = new T.Vector3();
  for (let pass = 0; pass < passes; pass++) {
    iterations = pass + 1;
    maxError = 0;

    // Inextensible authored segments. The first two samples of every row are
    // kinematic scalp anchors, so the first free segment has one weight.
    for (let i = 0; i < points.length; i++) {
      const j = i % width;
      if (j < 2) continue;
      const a = points[i];
      const b = points[i - 1];
      const result = projectPair(
        delta,
        a,
        b,
        Math.max(1e-8, a.length),
        lengthAlpha,
        j === 2 ? 1 : 2,
        "lambda",
      );
      maxError = Math.max(maxError, result);
    }

    // Preserve the authored bend/chord, rather than forcing every row straight.
    // This is the flexion constraint between every other sample.
    for (let i = 3; i < points.length; i++) {
      const j = i % width;
      if (j < 3 || (i - 2) % width < 2) continue;
      const a = points[i];
      const b = points[i - 2];
      const restChord = Math.max(1e-8, a.rest.distanceTo(b.rest));
      const error = projectPair(
        delta,
        a,
        b,
        restChord,
        bendAlpha,
        2,
        "bendLambda",
      );
      maxError = Math.max(maxError, error);
    }

    // Unilateral contacts come after shape constraints, but the next pass
    // revisits length and flexion without clearing their lambdas.
    for (let i = 0; i < points.length; i++) {
      const j = i % width;
      if (j < 2) continue;
      const point = points[i];
      const hit = contact(point, i);
      if (!hit || !(hit.gap > 0)) {
        point.contactLambda = 0;
        point.hit = false;
        continue;
      }
      const normal = point.contactNormal.copy(hit.normal);
      if (normal.lengthSq() <= 1e-12) continue;
      normal.normalize();
      const next = Math.max(
        0,
        point.contactLambda +
          hit.gap / (1 + contactAlpha) -
          (contactAlpha * point.contactLambda) / (1 + contactAlpha),
      );
      const dl = next - point.contactLambda;
      point.contactLambda = next;
      point.p.addScaledVector(normal, dl);
      point.hit = true;
      contacts++;
      maxError = Math.max(maxError, hit.gap);
    }

    if (maxError <= tolerance) {
      break;
    }
  }

  return {
    iterations,
    contacts,
    maxError,
    stopped: iterations === passes || maxError <= tolerance,
  };
}
