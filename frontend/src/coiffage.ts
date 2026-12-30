import { Vector3, MathUtils } from "three";
import type { Groom } from "./hair.ts";
export type Lock = {
  id: number;
  base: number;
  steps: number;
  free: boolean;
  end: number;
};
// v1: authored card topology, independent of follower/instance and solver budgets.
export function layout(h: Groom) {
  let key = 0;
  for (const c of JSON.stringify([
    h.style,
    h.density,
    h.ear,
    h.fringeMode,
    h.fringe,
    h.fringeDirection,
    h.temple,
    h.flow,
  ]))
    key = (Math.imul(key, 31) + c.charCodeAt(0)) >>> 0;
  return key;
}
export function unpack(data: number[], key: number) {
  const map = new Map<number, number[]>();
  if (
    data?.[0] === 1 &&
    data[2] === key &&
    data.length % 6 === 3 &&
    data.length <= 24579 &&
    data.every(Number.isSafeInteger)
  )
    for (let i = 3; i < data.length; i += 6)
      map.set(data[i], data.slice(i + 1, i + 6));
  return map;
}
export function reshape(
  path: (t: number) => Vector3,
  n: number,
  [keep, x, y, z, pivot]: number[],
) {
  const points = Array.from({ length: n + 1 }, (_, i) => path(i / n));
  const arc = [0];
  for (let i = 1; i <= n; i++)
    arc.push(arc[i - 1] + points[i].distanceTo(points[i - 1]));
  const length = arc[n];
  if (length < 0.001) return path;
  const limit = MathUtils.clamp(
    keep / 1000,
    Math.min(1, Math.max(0.24, 24 / length)),
    1,
  );
  // Bend in original arc space. Trimming must not move the pivot or
  // reorient the retained part of an already combed lock.
  if (x || y || z) {
    const force = new Vector3(x, y, z)
      .multiplyScalar(0.001)
      .clampLength(0, 0.82);
    // Reintegrate tangents, not vertex offsets. Protect the scalp-side radius
    // on the cranial arc; lower contacts are resolved by the existing solver.
    const original = points.slice();
    for (let i = 2; i <= n; i++) {
      const step = original[i].clone().sub(original[i - 1]),
        size = step.length();
      const weight = MathUtils.smoothstep(
        arc[i] / length,
        0,
        Math.max(0.22, pivot * 0.001),
      );
      step.normalize().addScaledVector(force, weight).setLength(size);
      const start = points[i - 1],
        target = start.clone().add(step);
      if (
        original[i].y > 0 &&
        target.length() < original[i].length() &&
        size > 0
      ) {
        const axis = start.clone().normalize(),
          r = start.length();
        const along = MathUtils.clamp(
          (original[i].lengthSq() - r * r - size * size) / (2 * r),
          -size,
          size,
        );
        step
          .addScaledVector(axis, -step.dot(axis))
          .setLength(Math.sqrt(Math.max(0, size * size - along * along)))
          .addScaledVector(axis, along);
      }
      points[i] = start.clone().add(step);
    }
  }
  const rest = [points[0]];
  for (let i = 1; i <= n; i++) {
    const distance = arc[i] * limit;
    let k = i;
    while (k > 1 && arc[k - 1] > distance) k--;
    const p =
      limit === 1
        ? points[i]
        : points[k - 1]
            .clone()
            .lerp(
              points[k],
              (distance - arc[k - 1]) / Math.max(1e-9, arc[k] - arc[k - 1]),
            );
    rest.push(p);
  }
  return (t: number) => {
    if (Math.abs(t) <= 0.001) return path(t);
    const u = MathUtils.clamp(t, 0, 1) * n,
      i = Math.min(n - 1, Math.floor(u));
    return rest[i].clone().lerp(rest[i + 1], u - i);
  };
}
