import * as T from "three";
import type { Groom } from "./hair.ts";
import type { strandData } from "./hairStrands.ts";

// Storage order is versioned by the key locksG. A missing vector inherits the cut.
export const knobsG = [
  "Cohesion",
  "Tip dispersion",
  "Free fibres (%)",
  "Pigment variation",
  "Root depth",
  "Highlight width",
  "Occlusion",
  "Scattering",
  "Root length (mm)",
  "Blond warmth",
] as const;
export const defaultWarmthG = 68;
export const maximaG = [100, 100, 3, 100, 100, 100, 100, 100, 60, 100];
type Look = Partial<Pick<Groom, "style" | "locksG" | "tip" | "color">>;
export function settingsG(h: Look) {
  const preset = h.locksG;
  if (
    Array.isArray(preset) &&
    preset.length === 10 &&
    preset.every(
      (n, i) => Number.isFinite(n) && n >= (i === 2 ? 1 : 0) && n <= maximaG[i],
    )
  )
    return preset.slice();
  const waves = /wavy|curly/i.test(h.style ?? "");
  const dye = !!h.tip;
  return [
    waves ? 54 : 69,
    dye && !waves ? 92 : waves ? 44 : 72,
    2,
    dye ? 42 : 68,
    waves ? 30 : 42,
    waves ? 62 : 49,
    waves ? 45 : 58,
    waves ? 56 : 42,
    23,
    defaultWarmthG,
  ];
}
function rnd(x: number) {
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}
export function optionsG(q: URLSearchParams, h: Look, id: string) {
  let seed = 345;
  for (const c of id + ":" + (h.style ?? "auto"))
    seed = Math.imul(seed ^ c.charCodeAt(0), 16777619) >>> 0;
  const [pull, tips, free, variation, root, width, shadow, bounce, mm, copper] =
    settingsG(h);
  const phase = q.get("phase");
  return {
    seed,
    pull,
    tips,
    free,
    variation,
    root,
    width,
    shadow,
    bounce,
    mm,
    copper,
    paint: phase !== "groups",
    relief: phase !== "groups" && phase !== "pigment",
    view: q.get("gView"),
    lite: q.get("lite") === "1",
  };
}
type Options = ReturnType<typeof optionsG>;
const { smoothstep, clamp } = T.MathUtils;
type Path = {
  a: T.Vector3;
  b: T.Vector3;
  c: T.Vector3;
  t: T.Vector3;
  zone: number;
  major: number;
  minor: number;
  driver: number;
};
// Bind only once, after F's guide and follower rest state is frozen. Distances
// include the middle and end, preventing bridges between locks that diverge.
export function clusterG(g: T.BufferGeometry, o: Options) {
  const { uv, guide, neighbor, position: p, lockInfo } = g.attributes;
  const pos = (i: number) => new T.Vector3().fromBufferAttribute(p, i);
  const mid = (i: number) => pos(i).lerp(pos(i + 1), 0.5);
  const bangs = new Set(
    g.userData.fringeGuides.map((r: { base: number }) => r.base),
  );
  const keys = new Float32Array(p.count * 4),
    big: Path[] = [],
    small: Path[] = [];
  const strips = [];
  function find(path: Path, pool: Path[], fine: boolean) {
    let best = fine ? 0.00082 : 0.012,
      index = -1;
    for (let j = 0; j < pool.length; j++) {
      const s = pool[j];
      if (
        s.zone !== path.zone ||
        s.a.x * path.a.x < 0 ||
        s.c.x * path.c.x < 0 ||
        (fine && s.major !== path.major)
      )
        continue;
      const dot = s.t.dot(path.t);
      if (dot < (fine ? 0.68 : 0.14)) continue;
      const d =
        path.a.distanceToSquared(s.a) +
        0.36 * path.b.distanceToSquared(s.b) +
        0.15 * path.c.distanceToSquared(s.c) +
        0.00044 * (1 - dot) +
        (fine && path.driver !== s.driver ? 0.00013 : 0);
      if (d < best) {
        best = d;
        index = j;
      }
    }
    if (index < 0) {
      index = pool.length;
      pool.push(path);
    }
    return index;
  }
  for (let i = 0; i < p.count;) {
    const start = i;
    i += 2;
    while (i < p.count && uv.getY(i) !== 1) i += 2;
    const end = i - 2;
    const a = mid(start),
      c = mid(end),
      b = mid(start + 2 * Math.floor((end - start) / 4)),
      t = mid(start + 2)
        .sub(a)
        .normalize();
    const fringe = bangs.has(start),
      under = uv.getX(start) < 0.25,
      hang = c.y < -0.048,
      temple = c.z > 0.035 && Math.abs(c.x) > 0.05;
    const path = {
      a,
      b,
      c,
      t,
      zone: fringe ? 1 : hang ? (temple ? 2 : 3) : 4,
      major: 0,
      minor: 0,
      driver: guide?.getX(start) ?? -1,
    };
    path.major = find(path, big, false);
    path.minor = find(path, small, true);
    strips.push({
      start,
      end,
      fringe,
      under,
      hang,
      path,
      copy: lockInfo.getX(start) < 0,
    });
  }
  for (const { start, end, fringe, under, hang, path, copy } of strips) {
    const major = rnd(o.seed + path.major * 73),
      minor = rnd(o.seed + path.minor * 109 + 11),
      local = rnd(o.seed + start * 7 + 99);
    const amount = fringe || under || copy ? 0 : o.pull * 0.01;
    const points = [];
    let total = 0;
    for (let i = start; i <= end; i += 2) {
      const m = mid(i);
      if (i > start) total += m.distanceTo(mid(i - 2));
      points.push({ m, len: total });
    }
    for (let i = start; i <= end; i += 2) {
      const j = (i - start) / 2,
        { m, len } = points[j],
        u = len / Math.max(0.000001, total);
      for (const k of [i, i + 1]) keys.set([major, minor, local, 0.5], k * 4);
      if (i === start || !amount) continue;
      const edge = pos(i + 1)
          .sub(pos(i))
          .multiplyScalar(0.5),
        side = edge.clone().normalize();
      const tail = smoothstep(u, 0.59, 1) * o.tips * 0.01,
        gate = smoothstep(u, 0, 0.32),
        wave = Math.sin(4.5 * u + major * 6.28 + minor * 2);
      const target = small[path.minor],
        center = target.a
          .clone()
          .lerp(target.b, Math.min(1, 2 * u))
          .lerp(target.c, Math.max(0, 2 * u - 1));
      const shift = clamp(center.sub(m).dot(side), -0.005, 0.005);
      const drift =
        gate *
        amount *
        (shift * 0.72 + wave * 0.003 + (0.5 - minor) * tail * 0.012);
      const offset = side.multiplyScalar(drift);
      if (hang) {
        // Resample the existing rest curve towards its root, never pull it longer.
        const shorten =
          tail *
          (0.001 + 0.021 * minor ** 2 + 0.008 * local ** 3) *
          smoothstep(total, 0.08, 0.19);
        const desired = len - shorten;
        let k = j;
        while (k > 1 && points[k - 1].len > desired) k--;
        const l = points[k - 1],
          r = points[k];
        offset.add(
          l.m
            .clone()
            .lerp(
              r.m,
              clamp(
                (desired - l.len) / Math.max(0.000001, r.len - l.len),
                0,
                1,
              ),
            )
            .sub(m),
        );
      } else if (m.y > 0.05) {
        offset.addScaledVector(
          m,
          -gate *
            amount *
            smoothstep(m.y, 0.05, 0.1) *
            smoothstep(m.length(), 0.1, 0.122) *
            0.045,
        );
      }
      const width =
        1 - gate * amount * (0.055 + 0.16 * local + 0.07 * wave + 0.19 * tail);
      for (const sign of [-1, 1]) {
        const v = m
          .clone()
          .add(offset)
          .addScaledVector(edge, sign * width);
        p.setXYZ(i + (sign === 1 ? 1 : 0), v.x, v.y, v.z);
      }
    }
    if (neighbor && amount)
      for (let i = start; i <= end; i += 2) {
        const diff = mid(i === end ? i - 2 : i + 2).sub(mid(i));
        for (const k of [i, i + 1]) {
          const v = pos(k).add(diff);
          neighbor.setXYZ(k, v.x, v.y, v.z);
        }
      }
  }
  g.setAttribute("clusterG", new T.BufferAttribute(keys, 4));
  g.userData.hierarchyG = {
    seed: o.seed,
    primary: big.length,
    secondary: small.length,
    cards: strips.length,
  };
}
export function bindG(
  g: T.BufferGeometry,
  pop: ReturnType<typeof strandData>,
  o: Options,
) {
  const { roots, instances: data, paths } = pop,
    attr = g.attributes.clusterG;
  const ids = new Float32Array(data.length / 3),
    groups = new Set<number>();
  let free = 0;
  for (let i = 0; i < data.length / 12; i++) {
    const k = i * 12,
      r = data[k],
      root = roots[r],
      set = Math.floor(i / paths / 6),
      bundle = r + set * paths;
    const major = attr.getX(root),
      minor = attr.getY(root),
      local = attr.getZ(root),
      micro = set === 0 ? local : rnd(o.seed + bundle * 23),
      fine = rnd(o.seed + i * 31 + 17);
    groups.add(bundle);
    ids.set([major, minor, micro, fine], 4 * i);
    // Edge-biased, prefix-stable selection. Keep the existing root and binding.
    const loose =
      rnd(o.seed + i * 47 + 5) <
      0.01 * o.free * (0.44 + 1.5 * Math.abs(data[k + 7]));
    const hanging =
      pop.data[(r * pop.width + data[k + 6] * 3) * 4 + 1] < -0.048;
    data[k + 8] =
      6.283 * (0.36 * major + 0.28 * minor + 0.36 * micro) +
      0.19 * (fine - 0.5);
    data[k + 10] = loose ? 0.0017 + 0.0031 * fine : 0.00023 + 0.00057 * fine;
    if (loose) free++;
    if (hanging && !loose)
      data[k + 4] = clamp(data[k + 4] - 0.00063 * o.tips * micro ** 2, 0.8, 1);
  }
  console.info(
    "[GNM G]",
    JSON.stringify({
      ...g.userData.hierarchyG,
      bouquets: groups.size,
      free,
      paths,
      fibres: ids.length / 4,
    }),
  );
  return ids;
}
