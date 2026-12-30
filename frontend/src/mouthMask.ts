import * as T from "three";
import { rings } from "./mouthRings";
// Linear vertex data on the original triangulation. No dependence on complexion or lipstick.
export function mouthMask(g: T.BufferGeometry, name: string) {
  const ids = g.getAttribute("_gnm_id"),
    p = g.getAttribute("position"),
    index = g.index;
  if (!ids || !index || !p || !g.hasAttribute("uv")) return;
  const attr = new T.BufferAttribute(new Float32Array(p.count * 4), 4);
  if (name === "Skin") {
    const byId = new Map<number, number[]>();
    for (let i = 0; i < ids.count; i++) {
      const id = ids.getX(i);
      if (!byId.has(id)) byId.set(id, []);
      byId.get(id)!.push(i);
    }
    for (const [lower, lip] of rings.entries())
      for (const [row, ring] of lip.entries())
        for (const [j, id] of ring.entries()) {
          const copies = byId.get(id);
          if (!copies) return;
          for (const i of copies)
            attr.setXYZW(
              i,
              [0.94, 1, 1, 0.85, 0.23][row] *
                Math.min(1, (1 + Math.min(j, 28 - j)) / 3),
              lower,
              [1, 0.65, 0.15, 0, 0][row],
              j / 28,
            );
        }
  } else if (name === "Enamel") {
    // Each crown is a disconnected component. Work in rest metres, never displace it.
    const links = Array.from({ length: p.count }, () => new Set<number>());
    for (let k = 0; k < index.count; k += 3) {
      const a = index.getX(k),
        b = index.getX(k + 1),
        c = index.getX(k + 2);
      links[a].add(b).add(c);
      links[b].add(a).add(c);
      links[c].add(a).add(b);
    }
    const seen = new Set<number>();
    for (let i = 0; i < p.count; i++) {
      if (seen.has(i)) continue;
      const island = new Set([i]),
        bounds = new T.Box3(),
        point = new T.Vector3();
      let id = Infinity;
      for (const v of island) {
        seen.add(v);
        id = Math.min(id, ids.getX(v));
        bounds.expandByPoint(point.fromBufferAttribute(p, v));
        for (const n of links[v]) island.add(n);
      }
      const { min, max } = bounds,
        lower = id >= 13236 && id <= 14675;
      for (const v of island) {
        const y = (p.getY(v) - min.y) / Math.max(0.0001, max.y - min.y),
          h = lower ? y : 1 - y;
        const side = Math.abs(
          (2 * (p.getX(v) - min.x)) / Math.max(0.0001, max.x - min.x) - 1,
        );
        attr.setXYZW(
          v,
          h,
          T.MathUtils.smoothstep(h, 0.68, 0.99),
          T.MathUtils.smoothstep(side, 0.65, 1),
          island.size >= 20 ? Math.sin(id * 17) : 0,
        );
      }
    }
  } else if (name === "Tongue") {
    const bounds = new T.Box3().setFromBufferAttribute(p as T.BufferAttribute),
      size = bounds.getSize(new T.Vector3());
    for (let i = 0; i < p.count; i++)
      attr.setXYZW(
        i,
        (p.getZ(i) - bounds.min.z) / Math.max(0.001, size.z),
        (Math.abs(p.getX(i)) / Math.max(0.001, size.x)) * 2,
        0,
        0,
      );
  } else if (name !== "Gums") return;
  return attr;
}
