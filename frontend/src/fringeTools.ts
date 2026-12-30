import { MathUtils, Vector2, Vector3, type Mesh, type Camera } from "three";
import { fringeBins, fringeSample, type Groom } from "./hair.ts";

export type FringeView = {
  mesh: Mesh;
  body?: Mesh;
  shirt?: Mesh;
  camera: Camera;
  hair: Groom;
};
export type Tool = "Scissors" | "Comb" | "Lift";

// Intersection along AB with a segment of the scissors stroke (CD).
function crossing(a: Vector2, b: Vector2, c: Vector2, d: Vector2) {
  const ab = b.clone().sub(a),
    cd = d.clone().sub(c),
    ac = c.clone().sub(a);
  const det = ab.cross(cd);
  if (Math.abs(det) < 1e-6) return;
  const t = ac.cross(cd) / det,
    s = ac.cross(ab) / det;
  if (t >= 0 && t <= 1 && s >= 0 && s <= 1) return t;
}

// Only the picking is in CSS pixels. Persist cut fractions and bend angles in
// the original fringe's coordinates, even when the hair is already combed.
export function beginStroke(
  { mesh, camera, hair }: FringeView,
  tool: Tool,
  width: number,
  height: number,
) {
  const cut = tool === "Scissors";
  const key = cut ? "fringeTrim" : "fringeComb";
  const sample = (u: number) =>
    cut
      ? fringeSample(hair[key], u, 0, 0.5)
      : fringeSample(hair[key], u, -0.55, 0.55);
  const pos = mesh.geometry.attributes.position;
  const guides: { base: number; steps: number; slot: number }[] =
    mesh.geometry.userData.fringeGuides;
  function center(i: number) {
    const p = new Vector3()
      .fromBufferAttribute(pos, i)
      .lerp(new Vector3().fromBufferAttribute(pos, i + 1), 0.5)
      .applyMatrix4(mesh.matrixWorld)
      .project(camera);
    return new Vector2(((p.x + 1) * width) / 2, ((1 - p.y) * height) / 2);
  }
  const scale = Math.min(width, height),
    radius = scale * 0.235;
  // Freeze the selection at pointer-down. Preview meshes can be replaced
  // during the gesture; dragging back must not accumulate extra deflection.
  const paths = guides.map(({ base, steps, slot }) => ({
    slot,
    steps,
    points: Array.from({ length: steps + 1 }, (_, i) => center(base + 2 * i)),
  }));
  return (stroke: Vector2[]): Partial<Groom> | undefined => {
    const start = stroke[0],
      drag = stroke.at(-1)!.clone().sub(start);
    if (!stroke.some((p) => p.distanceTo(start) > 5)) return;
    const hits: { slot: number; delta: number }[] = [];
    let closest = Infinity;
    for (const { points, steps, slot } of paths) {
      let distance = Infinity,
        at = 1;
      const first = Math.floor(steps * 0.32);
      for (let j = first + 1; j <= steps; j++) {
        const a = points[j - 1],
          b = points[j];
        if (cut) {
          for (let i = 1; i < stroke.length; i++) {
            const t = crossing(a, b, stroke[i - 1], stroke[i]);
            if (t !== undefined) at = Math.min(at, (j - 1 + t) / steps);
          }
        } else {
          const ab = b.clone().sub(a);
          const t = MathUtils.clamp(
            start.clone().sub(a).dot(ab) / (ab.lengthSq() || 1),
            0,
            1,
          );
          distance = Math.min(distance, a.clone().lerp(b, t).distanceTo(start));
        }
      }
      const old = sample(slot);
      if (cut) {
        // The atlas fades out before the geometric tip. Protect the roots.
        const edge = hair.fringeMode === "curtain" ? 0.85 : 0.93;
        if (at >= edge || at < 0.43) continue;
        hits.push({ slot, delta: (1 - old) * (1 - at / edge) });
      } else if (distance < radius) {
        closest = Math.min(closest, distance);
        const weight = 1 - MathUtils.smoothstep(distance, 0, radius);
        const release = MathUtils.clamp(
          (drag.y - Math.abs(drag.x)) / (scale * 0.15),
          0,
          1,
        );
        hits.push({
          slot,
          delta:
            weight *
            (MathUtils.clamp((2 * drag.x) / scale, -0.45, 0.45) -
              old * release),
        });
      }
    }
    if (!hits.length || (!cut && closest > Math.max(12, scale * 0.042))) return;
    // Smooth neighbouring locks, without extending strokes over the entire cut.
    let changed = false;
    const profile = Array.from({ length: fringeBins }, (_, i) => {
      const u = i / (fringeBins - 1),
        old = sample(u);
      let sum = 0,
        weight = 0;
      for (const hit of hits) {
        const w = Math.max(
          0,
          1 - (Math.abs(hit.slot - u) * (fringeBins - 1)) / 1.65,
        );
        sum += w * hit.delta;
        weight += w;
      }
      const value = MathUtils.clamp(
        old + sum / Math.max(0.5, weight),
        cut ? 0 : -0.55,
        cut ? 0.5 : 0.55,
      );
      if (Math.abs(value - old) > 0.001) changed = true;
      return value;
    });
    return changed ? { [key]: profile } : undefined;
  };
}
