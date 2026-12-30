import * as T from "three";
import { layout, unpack, reshape, type Lock } from "./coiffage.ts";
import { opticsD } from "./hairOptics.ts";
import { metrics } from "./hairF.ts";
import { clusterG } from "./hairG.ts";
import { strandsE } from "./hairStrands.ts";
import { surface } from "./hairSurface.ts";
import type { Detail, HairRendering } from "./hairDetail.ts";
import type { HairMotion } from "./hairMotion.ts";
import { HairGuides, type Fall } from "./hairGuides.ts";
export const labels: Record<string, string> = {
  bald: "Shaved",
  buzz: "Buzz cut",
  pixie: "Pixie",
  crop: "Short straight",
  shortWavy: "Short wavy",
  shortCurly: "Short curly",
  bob: "Bob",
  lob: "Long bob",
  softBob: "Soft layered bob",
  medium: "Medium straight",
  wavy: "Medium wavy",
  mediumCurly: "Medium curly",
  long: "Long straight",
  longWavy: "Long wavy",
  longCurly: "Long curly",
  pony: "Ponytail",
  bun: "Bun",
  tied: "Tied back",
};
export const styles = Object.keys(labels);
export const groom = {
  sway: 55,
  length: 100,
  // Old fits already specify the visible drop, not stretched length.
  layers: 0,
  shrinkage: 0,
  crownTexture: 0,
  front: 100,
  sides: 100,
  back: 100,
  crown: 100,
  bangs: 100,
  topVolume: 100,
  sideVolume: 100,
  rearVolume: 100,
  lift: 6,
  spread: 6,
  density: 100,
  clump: 100,
  wave: 0,
  wavelength: 85,
  radius: 0,
  frequency: 4,
  irregular: 25,
  variation: 35,
  straight: 20,
  tips: 100,
  temple: 0,
  lineWidth: 0,
  part: 0,
  direction: 25,
  fringeMode: "curtain",
  fringe: 0,
  fringeDirection: 0,
  fringeTrim: [] as number[],
  fringeComb: [] as number[],
  sculpt: [] as number[],
  sweep: 0,
  ear: 70,
  asym: 0,
  flow: 0,
  root: "",
  tip: "",
  highlights: 12,
  contrast: 28,
  grey: 0,
  rough: 69,
  spec: 18,
  aniso: 36,
  opacity: 100,

  style: "auto",
  color: "",
  scale: 100,
  x: 0,
  y: 0,
  z: 0,
  turn: 0,
  line: 0,
  volume: 100,
};
export type Groom = typeof groom & HairRendering;
// Persist the original relative controls; show and render their effective mm.
export function textureBase(style: string) {
  return {
    wave: style === "softBob" ? 6 : /wavy$/i.test(style) ? 10 : 0,
    radius: style.endsWith("Curly") ? 8 : 0,
  };
}

export function textureSize(h: Groom, style = h.style) {
  const base = textureBase(style);
  return {
    wave: Math.max(0, base.wave + h.wave),
    radius: Math.max(0, base.radius + h.radius),
  };
}

export const softBobLook: Partial<Groom> = {
  style: "softBob",
  length: 100,
  sides: 100,
  part: 55,
  ear: 96,
  volume: 97,
  wave: 0,
  wavelength: 150,
  radius: 0,
  fringeMode: "swept",
  fringe: 95,
  bangs: 108,
  fringeDirection: -50,
};
const tau = 2 * Math.PI,
  { sin, cos } = Math;
function seeded() {
  let i = 345;
  return () => (i = (Math.imul(i, 1664525) + 0x3c6ef35f) >>> 0) / 2 ** 32;
}
// Stable across densities: samples span the unedited fringe, not vertex IDs.
export const fringeBins = 33;
export function fringeSample(
  profile: number[],
  slot: number,
  min: number,
  max: number,
) {
  if (!Array.isArray(profile) || profile.length !== fringeBins) return 0;
  const x = slot * (fringeBins - 1),
    i = Math.min(Math.floor(x), fringeBins - 2);
  const value = T.MathUtils.lerp(profile[i], profile[i + 1], x - i);
  return Number.isFinite(value) ? T.MathUtils.clamp(value, min, max) : 0;
}
// Card space is millimetres, relative to the polar grid origin. All ribbons are
// batched as one indexed mesh. Their roots are on the subject's own scalp.
export function cards(
  grid: number[][],
  h: Groom,
  mobile: boolean,
  falls?: Fall[],
  detail?: Detail,
) {
  if (h.style === "bald") return null;
  // Secondary sampling never advances the authored cut's random stream.
  const extra = seeded(),
    flyaway = seeded(),
    locks: number[] = [],
    copies: number[] = [];
  const signature = layout(h),
    edits = unpack(h.sculpt, signature),
    authored: Lock[] = [];
  if (edits.size) mobile = !!h.sculpt[1];
  let serial = 0;
  const rand = seeded(),
    pos: number[] = [],
    uv: number[] = [],
    idx: number[] = [],
    rgba: number[] = [],
    flex: number[] = [],
    tangents: number[] = [];
  const n = Math.floor(((mobile ? 64 : 90) * h.density) / 100);
  const style = h.style,
    volume = h.volume / 100,
    tied = ["pony", "bun", "tied"].includes(style),
    buzz = style === "buzz",
    short = buzz || style === "crop" || style.startsWith("short"),
    softBob = style === "softBob",
    bob = softBob || style === "bob" || style === "lob",
    explicit = h.fringeMode === "full" || h.fringeMode === "swept";
  const { wave, radius } = textureSize(h);
  // Approximate the vertical projection of a wavy/helical free length.
  // Roots stay on the scalp. Gradual onset limits contraction near the part.
  const slope2 =
    ((tau * radius * h.frequency) / 210) ** 2 +
    0.5 * ((tau * wave) / h.wavelength) ** 2;
  const contraction = Math.min(
    0.48,
    (1 - 1 / Math.sqrt(1 + slope2)) *
      (1 - h.straight * 0.01) *
      (0.45 + h.tips * 0.003),
  );
  function freeDrop(depth: number) {
    return (
      (1 - contraction * h.shrinkage * 0.01) * (1 - depth * h.layers * 0.004)
    );
  }
  // Follow the curved scalp instead of curling in the horizontal plane.
  // Neighbouring guides share a crest; fade both ends into the existing fit.
  function crest(u: number, phase: number, length: number) {
    if (!h.crownTexture || (!wave && !radius)) return 0;
    const start = h.straight * 0.005;
    const envelope =
      T.MathUtils.smoothstep(u, start, start + 0.23) *
      (1 - T.MathUtils.smoothstep(u, 0.74, 1));
    const turn = tau * u * Math.min(3.5, (length * h.frequency) / 210);
    const arc = tau * u * Math.min(3.5, length / h.wavelength);
    return (
      h.crownTexture *
      0.01 *
      envelope *
      (Math.min(11, radius) * (0.62 + 0.58 * sin(turn + phase)) +
        Math.min(14, wave) * (0.33 + 0.32 * cos(arc + phase)))
    );
  }
  const color = new T.Color(h.color || "#59351f"),
    root = h.root ? new T.Color(h.root) : color.clone().multiplyScalar(0.69),
    tip = h.tip ? new T.Color(h.tip) : color;
  const clamp = T.MathUtils.clamp;
  function point(a: number, t: number, lift: number) {
    const u = ((a / tau + 5) % 1) * 64,
      v = Math.min(31.99, Math.max(0, t / 0.075)),
      i = Math.floor(u),
      j = Math.floor(v);
    const row = (k: number) =>
      T.MathUtils.lerp(grid[k][i], grid[k][(i + 1) % 64], u - i);
    const r = T.MathUtils.lerp(row(j), row(j + 1), v - j) + lift;
    return new T.Vector3(
      sin(a) * sin(t),
      cos(t),
      cos(a) * sin(t),
    ).multiplyScalar(r);
  }
  // Leave room for cheek sections and bangs even at maximum curl/density.
  const maxFallSteps = softBob
    ? mobile
      ? 48
      : 68
    : mobile
      ? explicit
        ? 60
        : 78
      : 88;
  const fringeGuides: { base: number; steps: number; slot: number }[] = [];
  function ribbon(
    path: (t: number) => T.Vector3,
    width: number,
    shade: number,
    fall = false,
    cycles = 0,
    baseLayer = false,
    fringe = false,
    hairlineRoot = false,
    slot?: number,
  ) {
    // Reserve more samples for actual bends, not every layer of the scalp.
    const steps =
      width < 2
        ? 6
        : baseLayer
          ? mobile
            ? 15
            : 19
          : Math.min(
              fall ? maxFallSteps : mobile ? 36 : 40,
              Math.ceil((fall ? 24 : 17) + cycles * (mobile ? 7 : 7.6)),
            );
    const id = serial++,
      key = (id * 0.61803398875 + 0.345) % 1,
      group = (Math.floor(id / 5) * 0.381966 + 0.17) % 1;
    const previous = new T.Vector3();
    const base = pos.length / 3,
      twist = (rand() - 0.5) * 0.58;
    if (fringe && slot !== undefined) {
      fringeGuides.push({ base, steps, slot });
      const trim = fringeSample(h.fringeTrim, slot, 0, 0.5);
      const bend = fringeSample(h.fringeComb, slot, -0.55, 0.55);
      if (trim || bend) {
        const original = path;
        // Cut along the existing guide. Bend the free length around the
        // fitted head, retaining the original clearance above the skin.
        const keep = (1 - trim) * Math.cos(bend * 0.86);
        path = (t) => {
          const p = original(t * keep);
          if (!bend || t <= 0) return p;
          const a = Math.atan2(p.x, p.z);
          const theta = Math.acos(clamp(p.y / p.length(), -1, 1));
          const lift = p.length() - point(a, theta, 0).length();
          return point(
            a + bend * (1 - trim) * t * t,
            theta,
            Math.max(lift, 0.5),
          );
        };
      }
    }
    const free = !baseLayer && !buzz;
    const edit = free && edits.get(id);
    const blunt = !!edit && edit[0] < 1000;
    const gray = rand() * 100 < h.grey,
      light = rand() * 100 < h.highlights,
      offset = 0.02 + rand() * 0.03;
    const lane = baseLayer
      ? 0
      : fringe || width < 4.2
        ? 3
        : shade > 1.05
          ? 2
          : 1;
    const tone = gray
      ? new T.Color("#b5b2ae")
      : color.clone().multiplyScalar(light ? 1.55 : 1);
    const gain = clamp(1 + ((shade - 1) * h.contrast) / 35, 0.22, 1.52);
    // Encode once per lock. Undercoat and the tiny hairs along the
    // hairline stay attached. Longer free ends follow the slower spring.
    const loose = fall && style !== "bun";
    const originalPath = path;
    // A clump spreads freely as it hangs, but on a curved scalp a wide
    // ribbon reads as a single sheet. Limit its angular width smoothly.
    const spread = (width * h.clump) / 100;
    const clumps =
      detail?.f?.clumps && !fringe && !baseLayer && !tied && !buzz
        ? detail.f
        : undefined;
    if (clumps) {
      // Draw the most elevated arcs towards the scalp, not the roots.
      // A varying, shallow bend breaks up the hanging sheets near the tips.
      const original = path;
      path = (t) => {
        const p = original(t),
          u = clamp(t, 0, 1),
          fade = smooth(u, 0, 0.17);
        if (p.y > 12 && fade > 0) {
          const r = p.length(),
            floor = point(
              Math.atan2(p.x, p.z),
              Math.acos(clamp(p.y / r, -1, 1)),
              4 * fit,
            ).length();
          const excess = Math.max(0, r - floor);
          p.setLength(
            r -
              fade *
                smooth(p.y, 12, 65) *
                clumps.cohesion *
                0.009 *
                (excess - 7 * Math.tanh(excess / 7)),
          );
        }
        if (loose) {
          const tail =
            smooth(u, 0.55, 1) * smooth(-p.y, 0, 75) * clumps.separation * 0.01;
          p.z += tail * (5 * sin(7 * u + group * tau) + 2 * sin(key * tau));
          p.y += tail * 6 * key * key;
        }
        return p;
      };
    }
    // Finish F's authored clump bend before preserving segment lengths.
    if (edit) path = reshape(path, steps, edit);
    const length = loose ? Math.max(0, -(edit ? path : originalPath)(1).y) : 0;
    // Root colour belongs to the scalp arc, not a fraction of the hanging
    // length. Otherwise long side locks paint a dark band over the crown.
    const rootRate = tied ? 1 : 1 + Math.min(2, length / (96 * fit));
    if (loose && !tied && !baseLayer && width >= 2 && length > 65)
      falls?.push({ base, steps });
    const freedom =
      buzz || baseLayer || width < 2
        ? 0
        : loose
          ? clamp(0.13 + length / 232, 0.13, 1)
          : fringe
            ? 0.21
            : tied
              ? 0.045
              : hairlineRoot
                ? 0.095
                : 0.075;
    const delay = clamp(0.18 + freedom * 0.58 + twist * 0.76, 0, 1);
    const cap = 10 * fit;
    const scalpWidth = baseLayer ? spread : cap * Math.tanh(spread / cap);
    for (let j = 0; j <= steps; j++) {
      const t = j / steps,
        p = path(t),
        dir = path(t + 0.001)
          .sub(path(t - 0.001))
          .normalize();
      // Part-to-temple locks start almost horizontal. A cylindrical frame
      // here turns them edge-on and lifts one edge straight off the head.
      // Transition to the hanging frame only below the curved scalp.
      const onScalp = smooth(p.y / fit, 20, 64);
      const normal = p.clone();
      if (fall) normal.y *= onScalp;
      normal.normalize();
      const side = dir
        .clone()
        .cross(normal)
        .normalize()
        .applyAxisAngle(dir, twist * (1 - 0.72 * onScalp));
      // Project the previous edge into the new tangent plane. A guide that
      // bends towards the viewer must not flip its two ribbon vertices.
      if (j) {
        if (side.dot(previous) < 0) side.negate();
        const projected = previous
          .clone()
          .addScaledVector(dir, -previous.dot(dir));
        if (projected.lengthSq() > 1e-8)
          side.lerp(projected.normalize(), 0.53 - 0.41 * onScalp).normalize();
        if (side.dot(previous) < 0) side.negate();
      }
      previous.copy(side);
      const span =
        T.MathUtils.lerp(spread, scalpWidth, onScalp) *
        (clumps && loose
          ? 1 - clumps.separation * 0.0045 * smooth(t, 0.69, 1)
          : 1) *
        (baseLayer
          ? 0.55 + 0.45 * Math.min(1, t * 5)
          : 0.065 + 0.935 * T.MathUtils.smoothstep(t, 0, 0.19)) *
        (1 -
          (baseLayer
            ? 0.34
            : fringe && explicit
              ? 0.48
              : softBob && fall
                ? 0.42
                : 0.91) *
            (blunt ? 0.32 : 1) *
            t ** (fall ? 4 : 3));
      // Taper optical coverage separately from width. The scalp guides point
      // towards the hairline, the little hairs grow in the opposite direction.
      const fine = width < 2;
      // The extended fringe overlaps both the part and the temple locks.
      // Feather individual roots over different distances, not the tips.
      const rootFade =
        fringe && explicit && slot !== undefined
          ? smooth(t, 0.07, 0.42 + 0.19 * key)
          : smooth(t, 0, fine ? 0.56 : hairlineRoot ? 0.29 : 0.12);
      const tipFade = blunt
        ? 1 - 0.22 * t ** 8
        : 1 -
          T.MathUtils.smoothstep(
            t,
            (fringe && explicit) || (softBob && fall)
              ? 0.85
              : baseLayer
                ? 0.82
                : fall
                  ? 0.8
                  : 0.68,
            1,
          );
      const coverage =
        rootFade * tipFade * (fine ? 0.68 : lane === 3 && !fringe ? 0.76 : 1);
      const bendWeight =
        freedom *
        (0.9 + twist * 0.32) *
        T.MathUtils.smoothstep(t, loose ? 0.18 : 0.34, 1) *
        (loose && !tied ? T.MathUtils.smoothstep(-p.y, -29, 65) : 1);
      for (const s of [-1, 1]) {
        if (detail) locks.push(key, group);
        flex.push(bendWeight, delay);
        const v = p.clone().addScaledVector(side, s * span);
        // Wrap wide sections around the skull rather than building a
        // polygonal envelope from the outside corners of flat strips.
        if (onScalp)
          v.setLength(T.MathUtils.lerp(v.length(), p.length(), 0.86 * onScalp));
        pos.push(v.x / 1000, v.y / 1000, v.z / 1000);
        tangents.push(dir.x, dir.y, dir.z);
        uv.push((lane + (s < 0 ? offset : 1 - offset)) / 4, 1 - t);
        const c = tone.clone();
        if (!gray)
          c.lerp(root, Math.max(0, 1 - t * 3 * rootRate)).lerp(
            tip,
            Math.max(0, 3 * t - 2),
          );
        // Darken the roots and the centre of dense clumps; edge strands catch light.
        c.multiplyScalar(
          gain *
            (baseLayer ? 0.78 : 1) *
            (0.73 + 0.27 * smooth(t * rootRate, 0, 0.32)) *
            (1 + 0.08 * s * sin(t * 4 + twist * 8)),
        );
        rgba.push(
          Math.min(1, c.r),
          Math.min(1, c.g),
          Math.min(1, c.b),
          coverage,
        );
      }
      if (j) {
        const k = base + 2 * j;
        idx.push(k - 2, k - 1, k, k, k - 1, k + 1);
      }
    }
    // A sparse companion follows the exact parent binding. Use both edges
    // to derive its local frame; the root shares the parent's centre.
    if (
      detail?.fibres &&
      !buzz &&
      !baseLayer &&
      width >= 3 &&
      key < (detail.quality ? 0.095 : 0.035)
    ) {
      const first = pos.length / 3,
        sign = group > 0.5 ? 1 : -1,
        reach = 1.5 + flyaway() * 5,
        phase = flyaway() * tau;
      for (let j = 0; j <= steps; j++) {
        const u = j / steps,
          k = base + j * 2;
        const gap = 0.001 * reach * u * (0.85 + 0.45 * sin(u * 5 + phase));
        const side = new T.Vector3()
          .fromArray(pos, 3 * (k + 1))
          .sub(new T.Vector3().fromArray(pos, 3 * k))
          .normalize();
        const mid = new T.Vector3()
          .fromArray(pos, 3 * k)
          .lerp(new T.Vector3().fromArray(pos, 3 * (k + 1)), 0.5);
        const normal = mid.clone();
        if (fall) normal.y = Math.max(0, mid.y);
        mid
          .addScaledVector(normal.normalize(), 0.001 * reach * sin(Math.PI * u))
          .addScaledVector(side, sign * gap);
        mid.addScaledVector(
          new T.Vector3().fromArray(tangents, 3 * k),
          0.00055 * reach * sin(phase) * u * u,
        );
        for (const edge of [-1, 1]) {
          const i = k + (edge > 0 ? 1 : 0),
            p = mid
              .clone()
              .addScaledVector(side, 0.00046 * edge * (1 - 0.58 * u));
          pos.push(p.x, p.y, p.z);
          tangents.push(...tangents.slice(3 * i, 3 * i + 3));
          flex.push(flex[i * 2], flex[i * 2 + 1]);
          uv.push((3.5 + edge * 0.28) / 4, 1 - u);
          locks.push(-1 - key, group);
          rgba.push(...rgba.slice(i * 4, i * 4 + 3), 0.57 * rgba[i * 4 + 3]);
          copies.push(pos.length / 3 - 1, i);
        }
        if (j) {
          const a = first + j * 2;
          idx.push(a - 2, a - 1, a, a, a - 1, a + 1);
        }
      }
    }
    authored.push({ id, base, steps, free, end: pos.length / 3 });
  }
  function hairline(a: number) {
    const side = sin(a),
      f = Math.max(0, cos(a)),
      back = Math.max(0, -cos(a)),
      edge = Math.exp(-((cos(a) - 0.36) ** 2) / 0.032);
    return (
      1.55 -
      0.56 * f +
      0.78 * back +
      (0.11 - h.temple * 0.005) * edge -
      h.line * 0.01 * f +
      0.003 * h.lineWidth * f * Math.abs(side) +
      0.009 * sin(a * 11) +
      0.001 * h.asym * side
    );
  }
  // The scalp grid describes skin, not the ends of the hair. Follow
  // the measured skull to that boundary, then drape down rather than scaling
  // the whole rig away from the forehead. Local dimensions are in mm.
  const smooth = T.MathUtils.smoothstep;
  const cropped = short && !buzz;
  // Match the fall to the size of the fitted skull, not to the viewport.
  const fit = clamp(grid[0][0] / 100, 0.84, 1.16);
  // Work in the tangent chart at the top of the fitted scalp. A negative
  // longitudinal coordinate starts on the far side of the apex; the lateral
  // offset lets neighbouring hairs pass beside one another, not through a pole.
  function crownPoint(
    angle: number,
    along: number,
    across: number,
    rise: number,
  ) {
    if (!across && along >= 0) return point(angle, along, rise);
    return point(
      angle + Math.atan2(across, along),
      Math.hypot(along, across),
      rise,
    );
  }
  function contour(a: number) {
    const z = cos(a),
      behind = smooth(-z, 0.02, 0.64),
      temple = Math.exp(-(((z - 0.46) / 0.115) ** 2)),
      ear = Math.exp(-(((z - 0.16) / 0.23) ** 2)),
      length = cropped ? (h.length - 100) * 0.12 : 0,
      sides = cropped ? (h.sides - 100) * 0.16 : 0,
      rear = cropped ? (h.back - 100) * 0.21 : 0;
    return {
      arc: 0.16 + temple * 0.11 + behind * 0.055,
      drop:
        (buzz ? 8 : 13) * temple +
        behind * ((buzz || tied ? 14 : 21) + rear + length) +
        (1 - behind) * (sides + length) * 0.65 +
        ear * (cropped ? h.ear * 0.15 : 0),
    };
  }
  // Keep the same pigment distribution where the two sets of locks meet.
  const outerShade = () => 0.69 + rand() * 0.49;
  // Guides start at the subject surface, fan away from the part, then
  // follow a lifted scalp arc. Long locks transition into gravity in millimetres.
  for (let layer = 0; layer < (mobile ? 3 : 4); layer++)
    for (let i = 0; i < n; i++) {
      const a = ((i + 0.7 * rand()) * tau) / n,
        side = sin(a),
        f = Math.max(0, cos(a)),
        back = Math.max(0, -cos(a)),
        variation = h.variation / 100;
      const phase = a * 7 + layer * 0.82 + (rand() - 0.5) * (0.58 + variation),
        sign = side >= 0 ? 1 : -1;
      const rootAngle = a + 0.01 * h.flow;
      const edge = contour(rootAngle),
        band = smooth(0.75 - cos(rootAngle), 0, 0.34);
      const line =
        hairline(a) + 0.022 * variation * sin(phase) + band * edge.arc;
      const part = h.part * 0.006;
      const lift =
        (buzz
          ? 1
          : layer * (tied ? 2.4 : short ? 4.5 : 6) +
            h.lift * (0.35 + rand() * 0.45)) * volume;
      const factor = 1 + variation * (rand() - 0.5) * 0.46,
        rate = 1 + (rand() - 0.5) * h.irregular * 0.01;
      const cycles = (length: number) =>
        Math.max(
          radius > 0 ? (h.frequency * rate * length) / 210 : 0,
          wave > 0 ? length / h.wavelength : 0,
        );
      function bend(p: T.Vector3, t: number, length: number, scalp = false) {
        const u = clamp(
            (t - h.straight * 0.01) / (1 - h.straight * 0.01),
            0,
            1,
          ),
          v = u * u * (3 - 2 * u),
          q =
            phase +
            tau *
              t *
              Math.min(scalp ? 3.5 : 8.5, h.frequency * rate * (length / 210)),
          r = radius * v * (1 + (h.tips * 0.01 - 1) * u) * (scalp ? 0.48 : 1);
        const lateral =
            r * cos(q) +
            wave *
              v *
              (scalp ? 0.43 : 1) *
              sin(
                phase +
                  tau * t * Math.min(scalp ? 3.5 : 8.5, length / h.wavelength),
              ),
          out =
            r * (1 + sin(q)) * 0.82 +
            wave *
              v *
              0.44 *
              cos(
                phase +
                  tau * t * Math.min(scalp ? 3.5 : 8.5, length / h.wavelength),
              );
        p.x += lateral * cos(a) + side * out;
        p.z += -lateral * side + cos(a) * out;
        return p;
      }
      const bangs =
        !explicit && f > 0.69 && h.fringe > 0 && rand() < h.fringe / 100;
      const arc = clamp(
        line *
          (1 +
            0.0018 * (h.front - 100) * f +
            (layer ? 0.0014 * (h.crown - 100) : 0) +
            0.0013 * (h.length - 100) * (short ? 1 : 0.32)) *
          (1 + (factor - 1) * 0.38),
        0.62,
        2.38,
      );
      const length = arc * 98;
      const swept = f > 0.36 && !buzz && !bangs && layer > 0;
      const lead = (buzz ? 0.11 : 0.22) + 0.075 * sin(phase * 2.3);
      const offset = 0.045 * sin(phase * 3.1) + 0.12 * part * cos(a);
      function guide(t: number) {
        const u = clamp(t, 0, 1),
          crown = sin(Math.PI * u),
          sweep =
            (side - part > 0 ? 1 : -1) * 0.46 + (h.direction * 0.01 - 0.25);
        const turn =
          (1 - u) *
            (tied
              ? 0.07
              : buzz || !layer
                ? 0.04
                : -sweep * Math.min(1, Math.abs(side - part) * 2) +
                  0.052 * sin(phase + 5 * u)) +
          (style === "pixie" ? 0.26 : 0) * crown +
          h.sweep * 0.006 * f * u;
        const angle = rootAngle + turn;
        if (bangs && layer > 0) {
          // Curved curtain fringe. Widen away from the split instead of
          // curling individual triangles in front of the brows.
          const hand = side > part ? 1 : -1,
            across = Math.min(1, Math.abs(side - part) * 1.3),
            flow = u ** (2.35 - 0.65 * across),
            start = part * 0.7 + hand * (0.016 + across * 0.085),
            finish =
              hand * (0.39 + 0.98 * across + 0.038 * sin(phase)) +
              h.fringeDirection * 0.006 +
              h.sweep * 0.003,
            theta = 0.43 + (arc - 0.43) * u + 0.002 * h.bangs * u,
            p = point(
              start + (finish - start) * flow,
              theta,
              0.6 + lift * (0.94 * crown + 0.37 * u) + 0.05 * wave * crown,
            );
          p.y -=
            (0.15 + 0.12 * across + 0.034 * sin(phase)) * h.bangs * flow * u;
          p.z += flow * (5 + sin(Math.PI * u) * (0.4 * radius + 5));
          // A gentle bend through the exposed ends breaks the straight wedge.
          p.x += hand * (6.5 + 2.7 * sin(phase)) * sin(u * Math.PI * 2) * flow;
          return p;
        }
        if (swept) {
          // Comb back from the hairline past the crown. A sign jump at the
          // part would split adjacent guides into two disjoint fans.
          const start = line + 0.006 * sin(phase);
          const wind = 0.003 * h.sweep + 0.055 * sin(phase);
          return crownPoint(
            0,
            start * cos(rootAngle) * (1 - u) - (0.23 + 0.08 * sin(phase)) * u,
            start * sin(rootAngle) * (1 - 0.45 * u) +
              (0.22 * (part - h.flow * 0.01) + wind * 0.34) * crown,
            0.25 + (3.4 + lift * 0.61) * crown + crest(u, phase, length),
          );
        }
        const vol =
          (1 - u) * h.topVolume +
          u * (back * h.rearVolume + (1 - back) * h.sideVolume);
        const theta =
          (!layer && !buzz && !tied && f > 0.36 ? line + 0.023 * f : arc) *
          u ** (100 / h.crown);
        const body =
          !buzz && layer > 0
            ? (tied ? 1.5 : 4.2) *
              fit *
              volume *
              smooth(u, 0, 0.23) *
              (1 - smooth(u, 0.35, 0.86))
            : 0;
        const rise =
          (body + lift * (crown + (0.24 + band * (0.39 - 0.22 * back)) * u)) *
            vol *
            0.01 +
          0.5;
        const relief = layer && !buzz && !tied ? crest(u, phase, length) : 0;
        const blend = 1 - smooth(theta, 0, 0.98);
        const p = crownPoint(
          angle + blend * (0.32 + h.flow * 0.002) * (1 - smooth(u, 0, 0.55)),
          theta - lead * blend,
          (offset + 0.13 * sin(phase * 0.5) * smooth(theta, 0.18, 0.6)) * blend,
          rise +
            relief +
            smooth(u, 0, 0.09) *
              (layer ? 1.8 * blend : 2.6 * (1 - smooth(u, 0.65, 1))),
        );
        if (!buzz && !tied && layer > 0) {
          bend(p, u, length, true);
          const r = point(
            Math.atan2(p.x, p.z),
            Math.acos(clamp(p.y / p.length(), -1, 1)),
            0.6,
          ).length();
          if (p.length() < r) p.setLength(r);
        }
        const drape = band * smooth(u, 0.62, 1);
        p.y -= drape * edge.drop * factor * fit;
        p.z += drape * back * back * 6;
        return p;
      }
      ribbon(
        guide,
        layer === 0 ? 15 : (bangs ? 3.7 : swept ? 4 : 5.5) + rand() * 3.5,
        layer === 0 ? 0.51 : outerShade(),
        false,
        layer && !buzz && !tied ? cycles(length) : 0,
        !layer,
        bangs && !!layer,
        swept,
        0.5 + 0.5 * clamp((side - part) * 1.3, -1, 1),
      );
      if (tied || short || !layer || cos(a) > 0.28 + 0.004 * h.ear) continue;
      const drop =
        style === "pixie"
          ? 38
          : style === "bob"
            ? 93
            : style === "lob"
              ? 135
              : softBob
                ? 171
                : style.startsWith("long")
                  ? 218
                  : 157;
      const len =
        drop *
        h.length *
        0.01 *
        ((1 - back) * h.sides + back * h.back) *
        0.01 *
        (bob ? 1 + (factor - 1) * 0.2 : factor) *
        (1 + h.asym * side * 0.003);
      const fallScale = freeDrop((layer - 1) / (mobile ? 1 : 2));
      const start = 0.64 + rand() * 0.34;
      ribbon(
        (t) => {
          const u = clamp((t * (len + 85)) / 85, 0, 1),
            tail = clamp((t * (len + 85) - 85) / len, 0, 1);
          const p = point(
            rootAngle + 0.17 * (1 - u),
            start + (1.54 - start) * u,
            0.6 + u * (lift * 0.6 + 9),
          );
          p.y -= len * tail * fallScale;
          p.z -= tail * (13 + 10 * back);
          p.x +=
            side *
            (tail * h.spread + (bob ? -15 * tail ** 4 : 4 * sin(3 * tail)));
          bend(p, t, len + 85);
          // A soft anatomical clearance field replaces the hard horizontal
          // ledge at ear height. Keep the rear curtain away from the neck.
          const ear = Math.exp(
            -((p.y + 29) ** 2 / 1700 + (p.z + 9) ** 2 / 2000),
          );
          p.x +=
            sign *
            (12 * ear + T.MathUtils.smoothstep(-p.y, 130, 245) * 18) *
            Math.abs(side);
          p.z -= back * T.MathUtils.smoothstep(-p.y, 80, 224) * 30;
          if (softBob) p.z += back * tail ** 2 * 36;
          return p;
        },
        7.5 + rand() * 5,
        0.64 + rand() * 0.62,
        true,
        cycles(len + 85),
      );
    }
  // Part-to-temple arcs: seed along a line on the measured scalp instead of
  // letting every visible guide radiate from a single point on the crown.
  const outerStart = idx.length;
  if (!buzz && !tied) {
    const locks = Math.round(n * 0.48);
    for (const side of [-1, 1])
      for (let i = 0; i < locks; i++) {
        const v = (i + rand()) / locks,
          fine = i % 4 === 0,
          phase = v * 9 + side + rand() * 0.63,
          part = h.part * 0.006 + (h.direction - 25) * 0.0015,
          start = -0.73 + v * (1.69 - h.line * 0.009),
          // The back of the part fans into the rear locks rather than
          // ending in a straight transverse band above the ears.
          rear = (1 - smooth(v, 0, 0.35)) * (0.32 + 0.08 * sin(phase * 4)),
          // Root on a gently curved seam, with interleaved left/right rows.
          seam =
            part * (0.32 + 0.44 * v) +
            0.035 * sin(phase) -
            side * (0.035 + 0.09 * rand()),
          end =
            side * (1.77 - 0.78 * v + 0.08 * rand() + 0.003 * (70 - h.ear)) +
            h.sweep * 0.003,
          height =
            volume *
            (7 + h.lift * 0.65 + rand() * 7 + radius * 0.42) *
            (fine ? 1.12 : 1) *
            (short ? 0.94 : 1.08),
          reach =
            (short ? 1.57 + 0.002 * (h.sides - 100) + 0.001 * h.ear : 1.55) +
            0.07 * sin(phase) +
            0.001 * (h.front - 100),
          length =
            (short
              ? 0
              : style === "pixie"
                ? 25
                : softBob
                  ? 152
                  : bob
                    ? 65
                    : 136) *
            h.length *
            h.sides *
            0.0001 *
            (0.75 + rand() * 0.49),
          fallScale = freeDrop(0.55 + 0.45 * v),
          distance = 132 + length,
          turns =
            Math.min(short ? 2.45 : 5.7, (h.frequency * distance) / 225) *
            (1 + (rand() - 0.5) * h.irregular * 0.006),
          shape = radius > 0 ? turns : 0,
          period = wave > 0 ? Math.min(5, distance / h.wavelength) : 0;
        ribbon(
          (t) => {
            const s = clamp(t, 0, 1) * distance,
              u = Math.min(1, s / 132),
              drop = Math.max(0, s - 132),
              release = T.MathUtils.smoothstep(u, 0, 1),
              along =
                T.MathUtils.lerp(start, reach * cos(end), release) +
                (0.055 * sin(phase) - 0.16 * (1 - v) - rear) * sin(Math.PI * u),
              across = T.MathUtils.lerp(seam, reach * sin(end), u),
              lift =
                height *
                (h.topVolume * (1 - u) + h.sideVolume * u) *
                0.01 *
                (sin(Math.PI * u) * 0.82 + release * (short ? 0.43 : 0.95)),
              root = crownPoint(
                0,
                along,
                across,
                lift + 0.55 + crest(u, phase, 132),
              ),
              band =
                T.MathUtils.smoothstep(t, h.straight * 0.006, 0.88) *
                (1 + (h.tips * 0.01 - 1) * t * t) *
                (short ? 0.36 : 1),
              q = phase + tau * turns * t,
              w = phase + tau * period * t,
              bend = (radius * cos(q) + wave * sin(w)) * band,
              out =
                (radius * (0.6 + 0.78 * sin(q)) + 0.5 * wave * cos(w)) * band;
            root.x +=
              side *
              (out +
                drop * h.spread * 0.001 +
                6 * Math.exp(-((drop - 32) ** 2) / 1250) * release);
            root.y -= drop * fallScale + bend * (1 - u) * 0.55;
            root.x +=
              side * (0.8 * radius * sin(q) + 0.73 * wave * cos(w)) * band;
            root.z += 0.14 * drop * v;
            root.z += bend * u - drop * 0.065;
            if (detail?.coverage && !short) {
              const frame = smooth(v, 0.64, 1) * smooth(u, 0.66, 1),
                tail = drop / Math.max(1, length);
              // Sweep back from the cheek instead of ending every arc on
              // the same vertical line. Ease into the existing wave.
              root.x +=
                side *
                frame *
                (3.2 * sin(phase * 3 + tail * 4.4) - 3.5 * sin(tail * Math.PI));
              root.z +=
                frame * (2.5 * sin(phase * 5 + tail * 3) - tail * tail * 7);
              root.y -= frame * tail * 6 * sin(phase * 7);
            }
            return root;
          },
          fine
            ? 2.3 + rand()
            : (5.3 + rand() * 3) *
                (detail?.coverage ? 1 - 0.22 * smooth(v, 0.64, 1) : 1),
          outerShade(),
          !short,
          Math.max(shape, period),
        );
      }
  }
  if (!buzz && !tied) {
    // Dense short, staggered hairs break up the hard boundary at the forehead.
    // Keep these last so their count never re-seeds the longer guides.
    const count = Math.floor(n * 2.15);
    for (let i = 0; i < count; i++) {
      const a = ((i + rand()) / count - 0.5) * 2.22,
        start = hairline(a) + 0.042 * (rand() - 0.5),
        hand = sin(a) > h.part * 0.006 ? 1 : -1,
        sweep = hand * (0.06 + 0.11 * rand()) + 0.001 * h.sweep,
        run = 0.15 + 0.15 * rand(),
        rise = 1 + rand() * 2.5;
      ribbon(
        (t) =>
          point(
            a + h.flow * 0.01 + sweep * t,
            start - run * t,
            0.35 + rise * sin(Math.PI * t),
          ),
        0.45 + 0.65 * rand(),
        0.53 + 0.32 * rand(),
      );
    }
  }
  if (tied)
    for (let k = 0; k < n; k++) {
      const a = (k * tau) / n,
        theta = style === "tied" ? 1.97 : style === "pony" ? 1.32 : 0.98,
        root = point(Math.PI, theta, 0),
        r = rand() * 15,
        len =
          ((style === "pony" ? 176 : 97) *
            (0.8 + rand() * 0.36) *
            h.length *
            h.back) /
          10000;
      ribbon(
        (t) => {
          const p = root.clone(),
            u = clamp(t * 5, 0, 1);
          if (style === "bun") {
            const angle = t * tau * 1.25 + a,
              ring = (20 + r) * volume * u;
            p.x = ring * cos(angle);
            p.y += ring * sin(angle);
            p.z -= u * (23 + 11 * sin(t * tau + a));
          } else {
            p.x += u * (r + t * h.spread) * sin(a) + 7 * sin(t * 4);
            p.y -= len * t * t;
            p.z -= u * (15 + r * cos(a)) + 55 * sin(t * 2.15);
            p.z = Math.min(p.z, root.z - 65 * t);
          }
          return p;
        },
        7,
        0.65 + rand() * 0.7,
        true,
      );
    }
  // Narrow, staggered temple locks between the hairline and the front of
  // the helix. Append last: their random variation must not reseed the part.
  const templeStart = idx.length;
  for (const sign of [-1, 1]) {
    const count = mobile ? 12 : 18;
    for (let i = 0; i < count; i++) {
      const v = (i + rand()) / count,
        a = sign * (0.96 + 0.32 * v + 0.002 * h.temple) + 0.001 * h.flow,
        reach =
          (buzz ? 20 : tied ? 22 : 25) + (cropped ? (h.sides - 100) * 0.17 : 0),
        end =
          fit *
          reach *
          (0.39 + 0.63 * sin(Math.PI * v)) *
          (0.82 + 0.34 * rand()),
        drift = rand() - 0.5,
        lift = (buzz ? 1.5 : 3.5 + rand() * 3) * volume;
      ribbon(
        (t) => {
          const u = clamp(t, 0, 1),
            drop = smooth(u, 0.24, 0.92),
            angle = a + sign * (0.1 * (1 - u) + 0.04 * sin(Math.PI * u)),
            p = point(
              angle,
              1.03 + 0.54 * (1 - (1 - u) ** 1.78),
              0.7 + lift * sin(Math.PI * u) + drop * 1.6,
            );
          p.y -= end * drop;
          p.z -= drop * (1.7 + drift * 3) + sin(u * Math.PI) * drift * 3;
          return p;
        },
        3.2 + rand() * 2.3,
        0.82 + rand() * 0.32,
        false,
        0,
        false,
        false,
        true,
      );
    }
  }
  // Draw the short temple hairs underneath the outer locks as whole
  // ribbons. Keep vertex order, guide bindings and the random stream intact.
  if (!buzz && !tied) idx.splice(outerStart, 0, ...idx.splice(templeStart));
  // Overlapping cheek-length sections. Keep the roots on the fitted scalp,
  // then roll the loose ends inwards without following the jaw into the neck.
  if (softBob) {
    const count = Math.round(n * 0.56);
    for (const sign of [-1, 1])
      for (let i = 0; i < count; i++) {
        const v = 1 - ((i + rand()) / count) ** 1.25,
          start = 0.25 + 0.57 * v,
          part = h.part * 0.006 + sign * (0.03 + 0.09 * rand()),
          end = sign * (1.6 - 0.93 * v + 0.004 * (90 - h.ear)),
          lift = (8 + 14 * rand()) * volume * h.sideVolume * 0.01,
          length =
            (174 - 20 * v * v + 17 * (rand() - 0.5)) *
            h.length *
            h.sides *
            0.0001,
          fallScale = freeDrop(0.3 + 0.7 * v),
          phase = v * 8 + sign + 0.52 * rand();
        ribbon(
          (t) => {
            const s = clamp(t, 0, 1) * (135 + length),
              u = Math.min(1, s / 135),
              fall = Math.max(0, s - 135) / length,
              angle = part + (end - part) * (1 - (1 - u) ** 1.7),
              theta = start + (1.54 - start) * u ** 1.5,
              p = point(
                angle,
                theta,
                0.6 + lift * (smooth(u, 0, 1) + 0.57 * sin(Math.PI * u)),
              ),
              bend =
                wave *
                sin(phase + (tau * fall * 140) / h.wavelength) *
                smooth(fall, 0, 0.4);
            // Let the inner edge turn towards the cheek, not jut out in profile.
            const frame = smooth(v, 0.56, 1) * smooth(u, 0.64, 1);
            p.x +=
              sign *
              (smooth(u, 0.5, 1) * (2 + 11 * sin(Math.PI * fall)) +
                bend -
                (17 + 7 * v) * fall ** 3 * h.tips * 0.01 -
                frame * (8 + 5 * sin(Math.PI * fall)));
            p.y -= fall * length * fallScale;
            p.z += bend * 0.8 - smooth(fall, 0, 0.8) * (12 + 12 * v);
            return p;
          },
          i % 4 === 0 ? 4 : 11 + rand() * 4,
          0.68 + 0.53 * rand(),
          true,
          1,
        );
      }
  }
  // Add independent front guides last. Changing bang density must not
  // resample the cut underneath, including its part and hairline.
  if (explicit && !buzz && h.fringe > 0) {
    const sweep = h.fringeMode === "swept",
      sign = h.fringeDirection > 0 ? 1 : -1,
      count = Math.round((n * 1.25 * h.fringe) / 100);
    for (let i = 0; i < count; i++) {
      const v = (i + rand()) / count,
        side = v * 2 - 1,
        depth = rand(),
        start = 0.38 + 0.25 * depth,
        root = sweep
          ? -sign * 0.15 + h.part * 0.004 + 0.13 * side
          : 0.41 * side + h.part * 0.002,
        end = sweep
          ? sign * (0.57 + 0.59 * v + 0.003 * Math.abs(h.fringeDirection))
          : 0.75 * side + 0.003 * h.fringeDirection,
        reach =
          (sweep ? 1.6 + 0.21 * v : 1.55 + 0.085 * side ** 4) +
          0.0058 * (h.bangs - 108) +
          0.032 * sin(v * 32) +
          0.064 * (rand() - 0.5),
        rise = fit * (sweep ? 3 + 14 * rand() : 7 + 10 * rand()) * volume,
        phase = rand() * tau;
      ribbon(
        (t) => {
          const u = clamp(t, 0, 1),
            flow = sweep ? u ** (1.69 - 1.04 * v) : u,
            angle = root + (end - root) * flow + 0.025 * sin(phase + u * 4) * u,
            theta =
              start +
              (reach - start) * u -
              (sweep ? 0.14 * v * sin(Math.PI * u) : 0),
            lift = 0.65 + rise * (smooth(u, 0, 0.65) - 0.56 * u ** 5);
          // Stagger the roots back along the part. Rejoin the original
          // curve before the editable ends so saved trims keep their length.
          const join = (1 - smooth(u, 0, 0.5)) * (1 - depth);
          if (!join) return point(angle, theta, lift);
          return crownPoint(
            angle,
            theta - 0.56 * join,
            (0.002 * h.part + 0.13 * side + 0.04 * sin(phase)) * join,
            lift + 3.5 * join * smooth(u, 0, 0.14),
          );
        },
        i % 4 === 0 ? 3 : 7 + rand() * 3,
        0.68 + 0.49 * rand(),
        false,
        0,
        false,
        true,
        false,
        sweep && sign < 0 ? 1 - v : v,
      );
    }
  }
  // Bridge only an authored full fringe. The two angular limits follow
  // the existing locks; a swept or parted fringe must keep its opening.
  if (
    detail?.coverage &&
    !buzz &&
    !tied &&
    h.fringeMode === "full" &&
    h.fringe > 0
  ) {
    for (const side of [-1, 1]) {
      const start = side * 0.75 + 0.003 * h.fringeDirection,
        end = side * (0.96 + 0.002 * h.temple) + 0.001 * h.flow;
      const gap = side * (end - start);
      const count = Math.ceil((Math.max(0, gap + 0.08) * 46 * h.fringe) / 100);
      for (let i = 0; i < count; i++) {
        const v = (i + extra()) / count,
          a = start + (end - start) * (v * 1.22 - 0.11),
          origin = side * 0.41 + h.part * 0.002,
          phase = extra() * tau,
          length = 1.64 + 0.0058 * (h.bangs - 108) + 0.18 * v + 0.09 * extra(),
          height = (6 + extra() * 6) * volume * fit;
        ribbon(
          (t) => {
            const u = clamp(t, 0, 1),
              theta = 0.62 + u * (length - 0.62),
              angle =
                origin +
                (a - origin) * (0.28 * v + (1 - 0.28 * v) * u) +
                side * 0.037 * sin(u * 4 + phase) * u;
            return point(
              angle,
              theta,
              // Keep the anchor at the fitted scalp. Clear the first visible
              // edge before it widens, even on a low-volume, lowered cut.
              0.58 +
                Math.max(
                  3.75 * smooth(u, 0, 0.092) * (1 - smooth(u, 0.46, 0.82)),
                  height * smooth(u, 0, 0.61),
                ) *
                  (1 - 0.66 * u ** 4),
            );
          },
          3.6 + extra() * 2.2,
          0.78 + extra() * 0.35,
          false,
          0,
          false,
          true,
        );
      }
    }
  }
  const g = new T.BufferGeometry();
  // Texture strands normally end well before UV=1. Use the dense part of
  // the atlas on clipped cards only; keep longitudinal guide UVs unchanged.
  if (edits.size) {
    const edge = new T.BufferAttribute(new Float32Array(pos.length), 3);
    const p = new T.Vector3(),
      last = new T.Vector3(),
      next = new T.Vector3();
    for (const { id, base, end, steps } of authored) {
      if ((edits.get(id)?.[0] ?? 1000) >= 1000) continue;
      // A stable seed per authored ribbon, including its sparse followers.
      // Do not advance the generator or change geometry, guide UVs or coverage.
      const seed = 0.01 + 0.99 * ((id * 0.61803398875 + 0.345) % 1);
      for (let start = base; start < end; start += 2 * (steps + 1)) {
        let mm = 0;
        for (let j = steps; j >= 0; j--) {
          const k = start + 2 * j;
          p.fromArray(pos, 3 * k).lerp(last.fromArray(pos, 3 * (k + 1)), 0.5);
          if (j < steps) mm += 1000 * p.distanceTo(next);
          next.copy(p);
          edge.setXYZ(k, seed, mm, -1);
          edge.setXYZ(k + 1, seed, mm, 1);
        }
      }
    }
    if (edge.array.some(Boolean)) g.setAttribute("cutEdge", edge);
  }
  g.userData.fringeGuides = fringeGuides;
  Object.assign(g.userData, {
    locks: authored,
    layout: signature,
    mobile,
    sculptPaused: !!h.sculpt?.length && !edits.size,
  });
  if (detail) {
    g.setAttribute("lockInfo", new T.Float32BufferAttribute(locks, 2));
    g.userData.followers = copies;
  }
  g.setIndex(idx);
  for (const [key, arr, size] of [
    ["position", pos, 3],
    ["uv", uv, 2],
    ["color", rgba, 4],
    ["fiber", tangents, 3],
    ["flex", flex, 2],
  ] as const)
    g.setAttribute(key, new T.Float32BufferAttribute(arr, size));
  if (detail?.lighting) {
    // Difference the final centreline, not a single undeformed tangent or
    // the two edge directions on a taper. Last sample uses a backward step.
    const neighbor = new T.BufferAttribute(
        new Float32Array((4 * pos.length) / 3),
        4,
      ),
      interval = new T.BufferAttribute(new Float32Array(pos.length / 3), 1);
    for (let i = 0; i < pos.length / 3; i += 2) {
      const j = uv[2 * i + 1] === 0 ? i - 2 : i + 2;
      for (const k of [i, i + 1]) {
        const d = (a: number) =>
          (pos[j * 3 + a] +
            pos[j * 3 + a + 3] -
            pos[i * 3 + a] -
            pos[i * 3 + a + 3]) *
          0.5;
        neighbor.setXYZW(
          k,
          pos[k * 3] + d(0),
          pos[k * 3 + 1] + d(1),
          pos[k * 3 + 2] + d(2),
          flex[2 * j],
        );
        interval.setX(k, uv[2 * i + 1] - uv[2 * j + 1]);
      }
    }
    g.setAttribute("neighbor", neighbor);
    g.setAttribute("interval", interval);
  }
  g.computeVertexNormals();
  // Soften the planar highlight breaks between neighbouring ribbons.
  const normal = g.getAttribute("normal"),
    p = new T.Vector3(),
    v = new T.Vector3();
  for (let k = 0; k < normal.count; k++) {
    p.fromBufferAttribute(g.getAttribute("position"), k);
    p.y = Math.max(0, p.y);
    p.normalize();
    v.fromBufferAttribute(normal, k);
    if (v.dot(p) < 0) p.negate();
    v.lerp(p, 0.76).normalize();
    normal.setXYZ(k, v.x, v.y, v.z);
  }
  return g;
}
function strands(mobile: boolean) {
  const c = document.createElement("canvas");
  c.width = mobile ? 768 : 1024;
  c.height = mobile ? 768 : 1024;
  const g = c.getContext("2d")!,
    r = seeded();
  g.scale(c.width / 1024, c.height / 1024);
  // Four texture lanes in the same draw: dense undergrowth, two clump
  // patterns and fine flyaways. Feather both lateral edges, not just tips.
  for (let lane = 0; lane < 4; lane++) {
    g.save();
    g.translate(lane * 256, 0);
    g.beginPath();
    g.rect(6, 0, 244, 1024);
    g.clip();
    const groups = [46, 32, 28, 14][lane];
    for (let i = 0; i < groups; i++) {
      const x = 22 + (212 * (i + r())) / groups,
        side = (x - 128) / 106,
        drift = (r() - 0.5) * 24,
        bias = r() * 0.38,
        end = 1008 - 95 * r() - Math.abs(side) ** 2 * 130;
      const count = Math.floor(
        (lane === 0 ? 32 : lane === 3 ? 12 : 20) *
          (1 - 0.77 * Math.abs(side) ** 3),
      );
      for (let j = 0; j < count; j++) {
        const y = x + (r() - 0.5) * 18,
          v = Math.round(255 * Math.min(1, 0.32 + bias + 0.45 * r())),
          tail = end - r() ** 3 * 195;
        g.strokeStyle = `rgb(${v},${v},${v})`;
        g.lineWidth =
          (lane === 0 ? 1.5 : lane === 3 ? 0.85 : 1.04) + r() * 0.94;
        g.beginPath();
        g.moveTo(y, lane === 0 ? -1 : 78 * r() ** 2);
        g.bezierCurveTo(
          y + drift,
          285,
          y - drift + side * 7,
          660,
          128 + (y - 128) * ((lane === 3 ? 1.12 : 0.79) + 0.16 * r()) + drift,
          tail,
        );
        g.stroke();
      }
    }
    // Feather the completed group, not each fibre: overlapping lines would
    // otherwise build back up to solid black. Keep the centre of the base dense.
    const mask = g.createLinearGradient(0, 0, 256, 0);
    const reach = lane === 0 ? 0.16 : lane === 3 ? 0.38 : 0.32;
    for (const [at, alpha] of [
      [0, 0],
      [0.075, 0],
      [reach, 1],
      [1 - reach, 1],
      [0.925, 0],
      [1, 0],
    ])
      mask.addColorStop(at, `rgba(255,255,255,${alpha})`);
    g.globalCompositeOperation = "destination-in";
    g.fillStyle = mask;
    g.fillRect(0, 0, 256, 1024);
    g.restore();
  }
  const map = new T.CanvasTexture(c);
  map.anisotropy = 4;
  return map;
}
export function createHair(
  head: T.Object3D,
  h: Groom,
  mobile: boolean,
  motion?: HairMotion,
  shirtScale?: T.Vector3,
  studioLight = false,
  detail?: Detail,
  skin?: T.BufferGeometry,
) {
  const { hair, scalp } = head.userData;
  if (!scalp) return;
  const opt = {
    ...groom,
    ...h,
    color: h.color || hair.color,
    style: h.style === "auto" ? hair.style : h.style,
    line: h.line + hair.line,
  };
  const falls: Fall[] = [];
  const geometry = cards(
    scalp,
    opt,
    mobile,
    shirtScale ? falls : undefined,
    detail,
  );
  if (!geometry) return;
  const mat = new T.MeshPhysicalMaterial({
    color: 0xffffff,
    vertexColors: true,
    map: strands(mobile),
    // Draw the undercoat first and blend strands over it. Read face depth,
    // but do not let faint edges occlude the rest of the hair behind them.
    transparent: true,
    depthWrite: false,
    forceSinglePass: true,
    alphaTest: 0.018,
    side: T.DoubleSide,
    roughness: opt.rough / 100,
    opacity: opt.opacity / 100,
    specularIntensity: opt.spec / 100,
    anisotropy: mobile ? 0 : opt.aniso / 100,
    anisotropyRotation: Math.PI / 2,
  });
  const m = new T.Mesh(geometry, mat);
  m.name = "Groom";
  m.scale.setScalar(h.scale / 100);
  m.rotation.y = (h.turn * Math.PI) / 180;
  m.position
    .set(h.x / 1000, 0.302 + h.y / 1000, 0.014 + h.z / 1000)
    .sub(head.position.clone().add(head.parent!.position));
  const guides =
    shirtScale && falls.length
      ? new HairGuides(m, falls, mobile, shirtScale, head, detail)
      : undefined;
  if (detail?.g) clusterG(geometry, detail.g);
  if (detail?.f)
    geometry.setAttribute("lockF", new T.BufferAttribute(metrics(geometry), 4));
  const finish = detail
    ? surface(m, head, skin, shirtScale, detail)
    : undefined;
  if (detail)
    mat.customProgramCacheKey = () =>
      JSON.stringify([detail, !!skin, !!shirtScale]);
  if (guides) {
    mat.defines = { ...mat.defines, GNM_GUIDES: 1 };
    geometry.addEventListener("dispose", () => guides.texture.dispose());
  }
  if (geometry.attributes.cutEdge)
    mat.defines = { ...mat.defines, GNM_CUT_EDGE: 1 };
  if (studioLight) mat.defines = { ...mat.defines, GNM_FIBERS: 1 };
  if (detail?.lighting) mat.defines = { ...mat.defines, GNM_D_LIGHT: 1 };
  mat.onBeforeCompile = (s) => {
    if (guides) s.uniforms.displacements = { value: guides.texture };
    s.uniforms.hairQuick = { value: motion?.quick ?? new T.Vector3() };
    s.uniforms.hairSlow = { value: motion?.slow ?? new T.Vector3() };
    // Longitudinal highlight follows each lock even on compact devices.
    s.uniforms.fiberGlow = { value: opt.aniso * 0.01 * opt.spec * 0.01 };
    s.vertexShader =
      `attribute vec3 fiber; varying vec3 vFiber;
      attribute vec2 flex;
      uniform vec3 hairQuick, hairSlow;
      #ifdef GNM_GUIDES
        attribute vec2 guide;
        uniform highp sampler2D displacements;
      #endif
      ` +
      s.vertexShader.replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
      #ifdef GNM_GUIDES
      if (guide.x >= 0.) {
        int j = min(int(guide.y), textureSize(displacements, 0).x - 2);
        vec4 a = texelFetch(displacements, ivec2(j, int(guide.x)), 0);
        vec4 b = texelFetch(displacements, ivec2(j+1, int(guide.x)), 0);
        // A shared guide can start lower than the ribbon it drives. Use
        // the ribbon's own anchored region, identical for both edges.
        float release = smoothstep(0., .045, flex.x);
        transformed += release * mix(a.xyz, b.xyz, guide.y - float(j));
        vFiber = normalMatrix * (fiber + release * (b.xyz - a.xyz) * b.w);
      } else
      #endif
      {
      // Capped lever arm in metres. Predict a small angular displacement
      // about the scalp, bending the two edges of each lock together.
      vec3 lag = flex.x * mix(hairQuick, hairSlow, flex.y);
      vec3 arm = position * min(1., .179 / max(length(position), .001));
      transformed += cross(lag, arm);
      vFiber = normalMatrix * (fiber + cross(lag, fiber));
      }`,
      );
    s.fragmentShader =
      "varying vec3 vFiber; uniform float fiberGlow;\n" + s.fragmentShader;
    s.fragmentShader = s.fragmentShader.replace(
      "#include <opaque_fragment>",
      `
      // Bound the grazing highlight on overlapping alpha cards to avoid white strips.
      vec3 spec=reflectedLight.directSpecular+reflectedLight.indirectSpecular;
      outgoingLight=reflectedLight.directDiffuse+reflectedLight.indirectDiffuse+spec/(vec3(1.)+spec*22.);
      vec3 strandDir=vFiber/max(length(vFiber),.0001);
      #ifdef GNM_FIBERS
      // The strand atlas is grey. Vary cuticle tilt and shine along its
      // existing fibres, without another texture lookup or changing alpha.
      float grain = sampledDiffuseColor.r;
      float depth = smoothstep(.0, .32, 1. - vMapUv.y);
      float shift = .065 + .14 * (grain - .65);
      float sharpness = mix(105., 22., roughnessFactor);
      vec3 tint = sqrt(diffuseColor.rgb);
      vec3 eye = normalize(vViewPosition);
      outgoingLight *= (.80 + .20 * depth) * (.79 + .32 * grain);
      #if NUM_DIR_LIGHTS > 0 && !defined(GNM_D_LIGHT)
      for (int i = 0; i < NUM_DIR_LIGHTS; i++) {
        vec3 lightDir = directionalLights[i].direction;
        vec3 h = eye + lightDir;
        float axial = dot(strandDir, h) * inversesqrt(max(dot(h,h), .0001));
        float primary = axial - shift;
        float secondary = axial + .16 + shift;
        float facing = max(0., dot(normal, lightDir));
        float back = max(0., -dot(eye, lightDir));
        // A narrow surface reflection, a broader pigmented lobe and
        // transmission through the thin, backlit edge of the lock.
        vec3 sheen = (.18 + .52 * tint) * exp(-sharpness * primary * primary)
                   + .64 * tint * exp(-.38 * sharpness * secondary * secondary);
        vec3 through = tint * back * back * (1. - sampledDiffuseColor.a) * .17;
        outgoingLight += directionalLights[i].color * fiberGlow * (.16 + .84 * depth)
                       * grain * (sheen * (.08 + .56 * facing) + through);
      }
      #endif
      #else
      vec3 halfVector=normalize(normalize(vViewPosition)+normalize(mat3(viewMatrix)*vec3(-.5,1.,.55)));
      float axial=dot(strandDir,halfVector);
      float band=exp(-19.*axial*axial);
      float edge=pow(1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.),3.);
      outgoingLight+=fiberGlow*(band+.26*edge)*(.11+1.1*sqrt(diffuseColor.rgb));
      #endif
      #include <opaque_fragment>`,
    );
    if (detail) opticsD(s, detail);
    finish?.compile(s);
    if (geometry.attributes.cutEdge) {
      s.vertexShader =
        "attribute vec3 cutEdge; varying vec3 vCutTip;\n" +
        s.vertexShader.replace(
          "#include <uv_vertex>",
          `#include <uv_vertex>
      #ifdef USE_MAP
      vCutTip=cutEdge;
      vMapUv.y+=step(.001,cutEdge.x)*.22*pow(1.-uv.y,3.);
      #endif`,
        );
      // Fixed material coordinates only. No temporal jitter or screen-space
      // noise. Retain the central strands and soften the sides a little sooner.
      s.fragmentShader =
        "varying vec3 vCutTip;\n" +
        s.fragmentShader.replace(
          "#include <alphatest_fragment>",
          `
      if(vCutTip.x>0.){
        float wing=abs(vCutTip.z);
        float endMM=mix(1.25,3.3,vCutTip.x)*(.75+.6*wing);
        float rim=1.-smoothstep(0.,endMM,vCutTip.y);
        float gain=mix(.48,.81,wing)+.08*(vCutTip.x-.5);
        diffuseColor.a*=1.-rim*gain;
      }
      #include <alphatest_fragment>`,
        );
    }
  };
  const curves = detail?.strands
    ? strandsE(m, detail, guides?.texture, motion, mobile)
    : undefined;
  return Object.assign(m, { guides, curves, updateSurface: finish?.update });
}
