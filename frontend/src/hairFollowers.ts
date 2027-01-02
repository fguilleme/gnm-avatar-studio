import * as T from "three";
import { sections } from "./crewNeck.ts";
import type { BustProfile } from "./bustA.ts";

// Mirror the envelope used by contact() for the *centre*. The shader still
// checks each final edge and each individual fibre against the exact surface.
export function projector(
  depth: T.DataTexture,
  scale: T.Vector3,
  margin: number,
  neck: T.Matrix4,
  groom: T.Matrix4,
  scalp: T.Matrix4,
  local: T.Matrix4,
  profile?: () => BustProfile | undefined,
) {
  const field = depth.image.data as Uint8Array,
    v = new T.Vector3();
  const { smoothstep, clamp, lerp } = T.MathUtils;
  return (p: T.Vector3, u: number) => {
    if (u < 0.001) return;
    v.copy(p).applyMatrix4(scalp);
    const lateral = Math.abs(v.x);
    if (
      lateral > 0.028 &&
      v.y < 0.055 &&
      v.y > -0.136 &&
      v.z > -0.06 &&
      v.z < 0.12
    ) {
      const x = clamp((v.z + 0.071) * 500 - 0.5, 0, 99),
        y = clamp((v.y + 0.146) * 500 - 0.5, 0, 99);
      const i = Math.floor(x),
        j = Math.floor(y),
        k = (j * 100 + i) * 2 + Number(v.x > 0);
      const h = i < 99 ? 2 : 0,
        b = j < 99 ? 200 : 0;
      const limit =
        0.0005 *
        lerp(
          lerp(field[k], field[k + h], x - i),
          lerp(field[k + b], field[k + b + h], x - i),
          y - j,
        );
      const edge =
        smoothstep(lateral, 0.03, 0.055) * (1 - smoothstep(v.z, 0.085, 0.116));
      v.x +=
        Math.sign(v.x) *
        u *
        edge *
        smoothstep(v.y, -0.136, -0.105) *
        (1 - smoothstep(v.y, 0.03, 0.055)) *
        Math.max(0, limit + 0.001 * margin + 0.002 - lateral);
      p.copy(v).applyMatrix4(local);
    }
    v.copy(p).applyMatrix4(neck).divide(scale);
    if (v.y > 55 || v.y < -170) return;
    const r = Math.max(0.01, Math.sqrt(v.x * v.x + v.z * v.z)),
      dx = r > 0.01 ? v.x / r : 0,
      dz = r > 0.01 ? v.z / r : -1;
    const slope = 0.54 + smoothstep(-v.y, 0, 105),
      ry = 1 / Math.sqrt(1 + slope * slope),
      rx = ry * slope;
    let ax = 0,
      ay = 44,
      slide = 0;
    const dynamic = profile?.();
    for (let i = 2; i < sections.length; i++) {
      const ring = sections[i];
      const width = dynamic?.rings[4 * i] ?? ring[0];
      const front = dynamic?.rings[4 * i + 1] ?? ring[1];
      const back = dynamic?.rings[4 * i + 2] ?? ring[2];
      const height = dynamic?.rings[4 * i + 3] ?? ring[3];
      const drop = dynamic?.drops[i] ?? ring[4];
      const x = dx / width,
        z = dz / (v.z > 0 ? front : back);
      const radius = 1 / Math.sqrt(x * x + z * z),
        by = height - drop * Math.max(0, z * radius) ** 2;
      const nx = ay - by,
        ny = radius - ax,
        t =
          ((ax - r) * nx + (ay - v.y) * ny) /
          Math.max(0.001, rx * nx + ry * ny);
      const hit = r + rx * t;
      if (hit >= ax && hit <= radius) slide = Math.max(slide, t + margin + 3);
      ax = radius;
      ay = by;
    }
    if (slide > 0) {
      v.x += dx * rx * slide * u;
      v.z += dz * rx * slide * u;
      v.y += ry * slide * u;
      p.copy(v).multiply(scale).applyMatrix4(groom);
    }
  };
}

// One shared correction for each pair of edges, not one simulation per fibre.
// Rest samples and scratch space live for the lifetime of the groom.
export function followers(mesh: T.Mesh, drivers: T.DataTexture) {
  const { position, uv, guide, flex } = mesh.geometry.attributes;
  const count = position.count,
    width = 1024,
    height = Math.ceil(count / width);
  const data = new Float32Array(width * height * 4),
    bindings = new Float32Array(count * 2);
  const texture = new T.DataTexture(
    data,
    width,
    height,
    T.RGBAFormat,
    T.FloatType,
  );
  const roots: number[] = [];
  const step = drivers.image.width,
    field = drivers.image.data as Float32Array;
  const rest = new Float32Array((count / 2) * 3),
    indices = new Int32Array(count / 2),
    weights = new Float32Array(count),
    blend = new Float32Array(count / 2);
  for (let i = 0; i < count; i++) {
    bindings[i * 2] = ((i % width) + 0.5) / width;
    bindings[i * 2 + 1] = (Math.floor(i / width) + 0.5) / height;
    if (i % 2) continue;
    const k = i / 2;
    if (uv.getY(i) === 1) roots.push(k);
    for (let j = 0; j < 3; j++)
      rest[k * 3 + j] =
        0.5 * (position.getComponent(i, j) + position.getComponent(i + 1, j));
    const t = 1 - uv.getY(i),
      f = t * (step - 1),
      lo = Math.min(step - 2, Math.floor(f));
    indices[k] = (guide.getX(i) * step + lo) * 4;
    const release = T.MathUtils.smoothstep(flex.getX(i), 0, 0.045);
    weights[i] = release * (1 - (f - lo));
    weights[i + 1] = release * (f - lo);
    blend[k] = T.MathUtils.smoothstep(t, 0.03, 0.27);
  }
  roots.push(count / 2);
  const length = new Float32Array(roots.length - 1);
  const size = roots.reduce(
    (n, x, i) => (i ? Math.max(n, x - roots[i - 1]) : 0),
    0,
  );
  const pre = Array.from({ length: size }, () => new T.Vector3()),
    arc = pre.map(() => new T.Vector3());
  const cum = new Float64Array(size),
    delta = new T.Vector3();
  mesh.geometry.setAttribute(
    "followerOffsetUV",
    new T.BufferAttribute(bindings, 2),
  );
  mesh.geometry.addEventListener("dispose", () => texture.dispose());
  mesh.userData.hairFollowerOffsets = texture;
  let captured = false;
  function update(reset: boolean) {
    const project = mesh.userData.hairSurfaceProject as
      ((v: T.Vector3, u: number) => void) | undefined;
    if (!project) return;
    mesh.userData.hairSurfaceUpdate();
    texture.needsUpdate = true;
    if (reset) {
      data.fill(0);
      if (captured) return;
    }
    for (let row = 0; row < length.length; row++) {
      const start = roots[row],
        n = roots[row + 1] - start;
      // Only guide-driven rows can transfer a common correction. The others
      // use the shader's angular lag and its own contact projection.
      if (indices[start] < 0) continue;
      for (let j = 0; j < n; j++) {
        const k = start + j,
          p = pre[j].fromArray(rest, 3 * k),
          i = indices[k];
        if (i >= 0 && !reset) {
          const a = weights[2 * k],
            b = weights[2 * k + 1];
          p.x += field[i] * a + field[i + 4] * b;
          p.y += field[i + 1] * a + field[i + 5] * b;
          p.z += field[i + 2] * a + field[i + 6] * b;
        }
        project(arc[j].copy(p), blend[k]);
        if (j) cum[j] = cum[j - 1] + arc[j].distanceTo(arc[j - 1]);
      }
      const total = cum[n - 1];
      if (!captured) length[row] = total;
      if (reset) continue;
      // Slide over the projected arc, only removing excess stretch. Do not
      // scale the original trim or move a root along its normal.
      const ratio = total > 1e-8 ? Math.min(1, length[row] / total) : 1;
      for (let j = 1, lo = 0; j < n; j++) {
        const d = cum[j] * ratio;
        while (lo < j - 1 && cum[lo + 1] < d) lo++;
        delta
          .lerpVectors(
            arc[lo],
            arc[lo + 1],
            (d - cum[lo]) / Math.max(1e-10, cum[lo + 1] - cum[lo]),
          )
          .sub(pre[j]);
        const offset = (start + j) * 8;
        delta.toArray(data, offset);
        delta.toArray(data, offset + 4);
        data[offset + 3] = data[offset + 7] = 1;
      }
    }
    captured = true;
  }
  return { texture, length, update };
}
