import { BufferAttribute, MathUtils, type BufferGeometry } from "three";

// One GNM V4 source vertex on each upper incisor, not GLB buffer offsets.
// Central incisors project slightly farther than the adjacent lateral pair.
const crowns = new Map([
  [16297, 0.00085],
  [16464, 0.00085],
  [16238, 0.00055],
  [16638, 0.00055],
]);

// Build a render-only displacement once. Each tooth is a disconnected island
// in Enamel. Never move a gum seam, change the jaw targets or edit the GLB.
export function incisorLift(geometry: BufferGeometry) {
  const ids = geometry.getAttribute("_gnm_id"),
    p = geometry.getAttribute("position"),
    index = geometry.index;
  if (!ids || !index) return;

  const neighbors = Array.from({ length: p.count }, () => new Set<number>());
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i),
      b = index.getX(i + 1),
      c = index.getX(i + 2);
    neighbors[a].add(b).add(c);
    neighbors[b].add(a).add(c);
    neighbors[c].add(a).add(b);
  }
  const lift = new Float32Array(p.count);
  let found = 0;
  for (let i = 0; i < p.count; i++) {
    const amount = crowns.get(ids.getX(i));
    if (!amount) continue;
    const tooth = new Set([i]);
    for (const v of tooth) for (const next of neighbors[v]) tooth.add(next);
    if (tooth.size !== 51) return; // Not the expected V4 crown topology.
    const edge = Math.min(...Array.from(tooth, (v) => p.getY(v)));
    for (const v of tooth) {
      // Ease into the original shape within 3 mm of the cutting edge.
      lift[v] = amount * (1 - MathUtils.smoothstep(p.getY(v) - edge, 0, 0.003));
    }
    found++;
  }
  if (found === crowns.size) return new BufferAttribute(lift, 1);
}
