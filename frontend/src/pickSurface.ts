import { Vector2, Vector3, Matrix4, MathUtils, type Mesh } from "three";
import type { FringeView, Tool } from "./fringeTools.ts";
import { unpack, type Lock } from "./coiffage.ts";

export const fineRadius = 8;
export type Hit = {
  grip?: Vector2;
  id: number;
  dx: number;
  dy: number;
  u: number;
  weight: number;
  x: number;
  y: number;
};
// CPU ID/depth pass in CSS pixels. Freeze the result across the whole gesture,
// including preview rebuilds. No colour picking, GPU sync or instance IDs.
export function pickSurface(
  { mesh, camera, hair, body, shirt }: FringeView,
  width: number,
  height: number,
) {
  const w = Math.ceil(width),
    h = Math.ceil(height),
    size = w * h;
  const depth = new Float32Array(size).fill(Infinity),
    ids = new Int32Array(size).fill(-1),
    along = new Float32Array(size);
  const { locks, layout, mobile } = mesh.geometry.userData as {
    locks: Lock[];
    layout: number;
    mobile: boolean;
  };
  // One segment per rest interval, including sparse companion ribbons. The
  // shader uses the same rows to grow fibres; solver row numbers are NOT IDs.
  type Sample = { x: number; y: number; z: number; u: number; alpha: number };
  type Span = { a: Sample; b: Sample; id: number };
  const spans: Span[] = [],
    lengths: number[] = [];
  const opaque = new Float32Array(size).fill(Infinity);
  function raster(m: Mesh) {
    const g = m.geometry,
      count = g.attributes.position.count,
      idx = g.index,
      arc = new Float32Array(count),
      color = g.attributes.color;
    const x = new Float32Array(count),
      y = new Float32Array(count),
      z = new Float32Array(count),
      owner = new Int32Array(count).fill(-1);
    if (m === mesh)
      for (const l of locks) {
        if (!l.free) continue;
        owner.fill(l.id, l.base, l.end);
        const stride = (l.steps + 1) * 2,
          prev = new Vector3(),
          p = new Vector3(),
          edge = new Vector3();
        let length = 0;
        for (let j = 0; j < stride; j += 2) {
          const k = l.base + j;
          p.fromBufferAttribute(g.attributes.position, k).lerp(
            edge.fromBufferAttribute(g.attributes.position, k + 1),
            0.5,
          );
          if (j) length += prev.distanceTo(p);
          prev.copy(p);
          arc[k] = arc[k + 1] = length;
        }
        lengths[l.id] = length;
        for (let k = l.base; k < l.end; k++)
          arc[k] =
            k < l.base + stride
              ? arc[k] / Math.max(length, 1e-8)
              : arc[k - stride];
      }
    const mv = new Matrix4().multiplyMatrices(
        camera.matrixWorldInverse,
        m.matrixWorld,
      ),
      p = new Vector3();
    for (let i = 0; i < count; i++) {
      m.getVertexPosition(i, p);
      if (m === mesh)
        mesh.userData.hairSurfaceProject?.(
          p,
          MathUtils.smoothstep(1 - g.attributes.uv.getY(i), 0.03, 0.27),
        );
      p.applyMatrix4(mv);
      z[i] = -p.z;
      p.applyMatrix4(camera.projectionMatrix);
      x[i] = ((1 + p.x) * width) / 2;
      y[i] = ((1 - p.y) * height) / 2;
    }
    if (m === mesh)
      for (const l of locks) {
        if (!l.free) continue;
        for (let k = l.base; k < l.end;) {
          let a: Sample | undefined;
          for (let j = 0; j <= l.steps; j++, k += 2) {
            const b = {
              x: (x[k] + x[k + 1]) / 2,
              y: (y[k] + y[k + 1]) / 2,
              z: (z[k] + z[k + 1]) / 2,
              u: arc[k],
              alpha: color.getW(k),
            };
            if (a && Math.min(a.z, b.z) > 0.01) spans.push({ id: l.id, a, b });
            a = b;
          }
        }
      }
    for (let i = 0; i < (idx?.count ?? count); i += 3) {
      const a = idx ? idx.getX(i) : i,
        b = idx ? idx.getX(i + 1) : i + 1,
        c = idx ? idx.getX(i + 2) : i + 2;
      if (Math.min(z[a], z[b], z[c]) < 0.01) continue;
      const bx = x[b] - x[a],
        cx = x[c] - x[a],
        by = y[b] - y[a],
        cy = y[c] - y[a],
        det = bx * cy - cx * by;
      if (Math.abs(det) < 1e-6) continue;
      const x0 = Math.max(0, Math.floor(Math.min(x[a], x[b], x[c]))),
        x1 = Math.min(w, Math.ceil(Math.max(x[a], x[b], x[c]))),
        y1 = Math.min(h, Math.ceil(Math.max(y[a], y[b], y[c])));
      for (
        let j = Math.max(0, Math.floor(Math.min(y[a], y[b], y[c])));
        j < y1;
        j++
      )
        for (let k = x0; k < x1; k++) {
          const dx = k + 0.5 - x[a],
            dy = j + 0.5 - y[a],
            v = (dx * cy - dy * cx) / det,
            t = (dy * bx - dx * by) / det,
            u = 1 - v - t;
          if (Math.min(u, v, t) < 0) continue;
          const q = j * w + k,
            d = u * z[a] + v * z[b] + t * z[c];
          if (d >= depth[q]) continue;
          if (
            m === mesh &&
            u * color.getW(a) + v * color.getW(b) + t * color.getW(c) < 0.06
          )
            continue;
          if (owner[a] < 0) opaque[q] = d;
          depth[q] = d;
          ids[q] = owner[a];
          if (owner[a] >= 0) along[q] = u * arc[a] + v * arc[b] + t * arc[c];
        }
    }
  }
  if (body) raster(body);
  if (shirt) raster(shirt);
  raster(mesh);
  // Fine comb: the ID pass already discarded skin, clothes and deeper ribbons.
  // Search pixel centres inside the CSS circle, never the scissors' depth shell.
  function firstContact(path: Vector2[], r: number): Hit | undefined {
    for (let i = 0; i < path.length; i++) {
      const p = path[i],
        q = path[i + 1] ?? p;
      const n = Math.max(1, Math.ceil(p.distanceTo(q) * 2));
      for (let j = 0; j < n; j++) {
        const cx = p.x + ((q.x - p.x) * j) / n,
          cy = p.y + ((q.y - p.y) * j) / n;
        let best = r * r,
          k = -1;
        for (
          let y = Math.max(0, Math.ceil(cy - r - 0.5));
          y < h && y + 0.5 <= cy + r;
          y++
        ) {
          for (
            let x = Math.max(0, Math.ceil(cx - r - 0.5));
            x < w && x + 0.5 <= cx + r;
            x++
          ) {
            const ix = y * w + x;
            if (ids[ix] < 0) continue;
            const d = (x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2;
            if (d < best || (d === best && (k < 0 || depth[ix] < depth[k]))) {
              best = d;
              k = ix;
            }
          }
        }
        if (k >= 0) {
          const id = ids[k],
            x = (k % w) + 0.5,
            y = Math.floor(k / w) + 0.5;
          return {
            id,
            x,
            y,
            grip: new Vector2(cx, cy),
            u: along[k],
            weight: 1,
            dx: 0,
            dy: 0,
          };
        }
      }
    }
  }
  // Resolve a whole polyline against one immutable depth pass. For cutting,
  // prefer the exact centre crossing; the visible edge covers grazing strokes.
  function trace(path: Vector2[], tool: Tool, r: number) {
    const hits = new Map<number, Hit>(),
      cut = tool === "Scissors";
    if (tool === "Comb" && r === fineRadius) {
      const hit = firstContact(path, r);
      if (hit) hits.set(hit.id, hit);
      return hits;
    }
    const scores = new Map<number, number>();
    function offer(
      id: number,
      x: number,
      y: number,
      u: number,
      score: number,
      weight: number,
      dx: number,
      dy: number,
    ) {
      if (score >= (scores.get(id) ?? Infinity) || weight < 0.03) return;
      const scale = 7 / (Math.hypot(dx, dy) || 1);
      hits.set(id, { id, x, y, u, weight, dx: dx * scale, dy: dy * scale });
      scores.set(id, score);
    }
    for (let i = 0; i < Math.max(1, path.length - 1); i++) {
      const p = path[i],
        q = path[i + 1] ?? p,
        vx = q.x - p.x,
        vy = q.y - p.y,
        len = vx * vx + vy * vy;
      const pad = cut ? 0 : r;
      const left = Math.min(p.x, q.x) - pad,
        right = Math.max(p.x, q.x) + pad,
        top = Math.min(p.y, q.y) - pad,
        bottom = Math.max(p.y, q.y) + pad;
      if (cut) {
        const n = Math.max(1, Math.ceil(Math.sqrt(len) * 2));
        for (let j = 0; j <= n; j++) {
          const x = p.x + (vx * j) / n,
            y = p.y + (vy * j) / n;
          if (x < 0 || y < 0 || x >= w || y >= h) continue;
          const k = Math.floor(y) * w + Math.floor(x),
            id = ids[k];
          if (id >= 0) offer(id, x, y, along[k], 2, 1, -vy, vx);
        }
      }
      for (const { a, b, id } of spans) {
        if (
          Math.max(a.x, b.x) < left ||
          Math.min(a.x, b.x) > right ||
          Math.max(a.y, b.y) < top ||
          Math.min(a.y, b.y) > bottom
        )
          continue;
        const dx = b.x - a.x,
          dy = b.y - a.y,
          ax = p.x - a.x,
          ay = p.y - a.y,
          det = dx * vy - dy * vx;
        const u = (ax * vy - ay * vx) / det,
          v = (ax * dy - ay * dx) / det;
        function candidate(t: number, s: number) {
          const x = a.x + dx * t,
            y = a.y + dy * t;
          if (x < 0 || x >= w || y < 0 || y >= h) return;
          const k = Math.floor(y) * w + Math.floor(x),
            d = a.z + (b.z - a.z) * t;
          if (
            d > opaque[k] + 0.0001 ||
            d > depth[k] + 0.032 ||
            a.alpha + (b.alpha - a.alpha) * t < 0.06
          )
            return;
          const distance =
            ((x - p.x - s * vx) ** 2 + (y - p.y - s * vy) ** 2) / (r * r);
          if (distance >= 1) return;
          const along = MathUtils.lerp(
            a.u,
            b.u,
            (t * a.z) / ((1 - t) * b.z + t * a.z),
          );
          offer(
            id,
            x,
            y,
            along,
            distance,
            cut ? 1 : (1 - distance) ** 2,
            dx,
            dy,
          );
        }
        if (u >= 0 && u <= 1 && v >= 0 && v <= 1) candidate(u, v);
        else if (!cut) {
          const clamp = (n: number) => MathUtils.clamp(n, 0, 1),
            seg = dx * dx + dy * dy || 1;
          candidate(clamp((ax * dx + ay * dy) / seg), 0);
          if (len) {
            candidate(clamp(((ax + vx) * dx + (ay + vy) * dy) / seg), 1);
            candidate(0, clamp((-ax * vx - ay * vy) / len));
            candidate(1, clamp(((dx - ax) * vx + (dy - ay) * vy) / len));
          }
        }
      }
    }
    return hits;
  }
  const select = (p: Vector2, r: number) => trace([p], "Comb", r);
  const basis = mesh.matrixWorld.clone().invert().multiply(camera.matrixWorld);
  function stroke(tool: Tool, r: number) {
    const single = tool === "Comb" && r === fineRadius;
    // One closure per pointer-down. Never repick against a rebuilt preview.
    let held: Hit | undefined;
    return (path: Vector2[], marked?: Hit[]) => {
      const start = path[0],
        end = path.at(-1)!;
      if (single) {
        held ??= firstContact(path, r);
        if (!held) return;
        marked?.push(held);
      }
      if (path.length < 2 || path.every((p) => p.distanceTo(start) < 3)) return;
      if (tool !== "Scissors" && start.distanceTo(end) < 3) return;
      const hits = held ? new Map([[held.id, held]]) : trace(path, tool, r);
      const origin = held?.grip ?? start;
      const move = new Vector3(end.x - origin.x, origin.y - end.y, 0)
        .transformDirection(basis)
        .multiplyScalar(
          single
            ? Math.min(350, 9 * origin.distanceTo(end))
            : Math.min(680, 175 + 6 * start.distanceTo(end)),
        );
      const map = unpack(hair.sculpt, layout);
      let changed = false;
      for (const [id, { u, weight }] of hits) {
        const prev = map.get(id) ?? [1000, 0, 0, 0, 0];
        const [keep, x, y, z] = prev;
        let next: number[];
        if (tool === "Scissors") {
          const n = Math.max(
            240,
            Math.max(
              Math.ceil((keep * 0.024) / lengths[id]),
              Math.round(keep * u),
            ),
          );
          if (n >= keep) continue;
          next = [n, x, y, z, prev[4]];
        } else {
          if (move.length() < 10) continue;
          let direction = move;
          if (tool === "Lift") {
            if (Math.abs(start.y - end.y) < 4) continue;
            const k = locks[id].base,
              pos = mesh.geometry.attributes.position;
            direction = new Vector3()
              .fromBufferAttribute(pos, k)
              .lerp(new Vector3().fromBufferAttribute(pos, k + 1), 0.5)
              .normalize()
              .multiplyScalar(
                MathUtils.clamp((start.y - end.y) * 2, -125, 125),
              );
          }
          const force = new Vector3(x, y, z)
            .addScaledVector(direction, weight)
            .clampLength(0, 820);
          next = [
            keep,
            ...force.toArray().map(Math.round),
            tool === "Lift" ? 220 : Math.round(u * keep),
          ];
        }
        if (next.some((v, i) => v !== prev[i])) {
          if (!held) marked?.push(hits.get(id)!);
          map.set(id, next);
          changed = true;
        }
      }
      if (changed)
        return {
          sculpt: [
            1,
            Number(mobile),
            layout,
            ...Array.from(map)
              .sort(([a], [b]) => a - b)
              .flatMap(([id, values]) => [id, ...values]),
          ],
        };
    };
  }
  return { select, stroke, trace };
}
