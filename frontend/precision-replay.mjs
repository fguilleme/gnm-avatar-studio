// Local-only replay of precision_browser.py gestures on disposable GNM rigs.
import { surface } from "./src/hairSurface.ts";
import fs from "node:fs";
import assert from "node:assert/strict";
import * as T from "three";
import { cards, groom } from "./src/hair.ts";

import { hairDetail } from "./src/hairDetail.ts";
import { HairGuides } from "./src/hairGuides.ts";
import { fitCrewNeck } from "./src/crewNeck.ts";
const out = process.env.QA_OUT || "../evidence";
const read = (p) => JSON.parse(fs.readFileSync(p));
let tested = false;
for (const key of fs
  .readdirSync("../avatars")
  .filter((k) => /^[a-f0-9]{32}$/.test(k))) {
  const dir = "../avatars/" + key + "/";
  const { name } = read(dir + "info.json");
  if (name !== (process.env.QA_NAME ?? "Michèle")) continue;
  tested = true;
  const glb = fs.readFileSync(dir + "avatar.glb"),
    end = 20 + glb.readUInt32LE(12),
    doc = JSON.parse(glb.toString("utf8", 20, end));
  const bone = (n) => doc.nodes.find((o) => o.name === n),
    { hair, scalp } = bone("head").extras;
  const skin = new T.BufferGeometry(),
    acc =
      doc.accessors[
        doc.meshes
          .flatMap((m) => m.primitives)
          .find((p) => doc.materials[p.material].name === "Skin").attributes
          .POSITION
      ],
    bv = doc.bufferViews[acc.bufferView];
  skin.setAttribute(
    "position",
    new T.BufferAttribute(
      new Float32Array(
        glb.buffer,
        glb.byteOffset + end + 8 + (bv.byteOffset || 0) + (acc.byteOffset || 0),
        acc.count * 3,
      ),
      3,
    ),
  );
  const h = {
    ...groom,
    ...read(dir + "look.json").hair,
  };
  h.line += hair.line;
  const detail = hairDetail(new URLSearchParams("hair=e"));
  const build = (sculpt = [], falls = []) =>
    cards(scalp, { ...h, sculpt }, false, falls, detail);
  const falls = [];
  const raw = build([], falls);

  const stats = [];
  const mid = (g, l, j) => {
    const a = g.attributes.position,
      k = l.base + 2 * j;
    return new T.Vector3()
      .fromBufferAttribute(a, k)
      .lerp(new T.Vector3().fromBufferAttribute(a, k + 1), 0.5);
  };
  const neck = new T.Object3D(),
    head = new T.Object3D(),
    shirt = new T.Object3D(),
    mesh = new T.Mesh(raw);
  neck.add(head);
  head.add(mesh);
  neck.position.fromArray(bone("neck").translation);
  head.position.fromArray(bone("head").translation);
  fitCrewNeck(shirt, skin, neck.position);
  mesh.scale.setScalar(h.scale / 100);
  mesh.rotation.y = (h.turn * Math.PI) / 180;
  mesh.position
    .set(h.x / 1000, 0.302 + h.y / 1000, 0.014 + h.z / 1000)
    .sub(head.position)
    .sub(neck.position);
  new HairGuides(mesh, falls, false, shirt.scale, head, detail);

  surface(mesh, head, skin, shirt.scale, detail).update();
  neck.updateMatrixWorld();
  const cam = new T.PerspectiveCamera(29, 674 / 584, 0.01, 4);
  function project(p) {
    const v = p.clone().applyMatrix4(mesh.matrixWorld).project(cam);
    return new T.Vector2((v.x + 1) * 337, (1 - v.y) * 292);
  }
  const all = raw.userData.locks;
  function curve(g, l) {
    return Array.from({ length: l.steps + 1 }, (_, i) => mid(g, l, i));
  }
  const len = (c) => c.slice(1).reduce((a, p, i) => a + p.distanceTo(c[i]), 0);
  const rest = all.map((l) => curve(raw, l));
  // Independent centre crossing oracle: only unambiguous exposed rows, near
  // the front envelope, not behind skin or in holes. No picker calls.
  const occ = new T.Mesh(skin, new T.MeshBasicMaterial({ side: T.DoubleSide }));
  const prim = doc.meshes
    .flatMap((m) => m.primitives)
    .find((p) => doc.materials[p.material].name === "Skin");
  const idx = doc.accessors[prim.indices],
    buf = doc.bufferViews[idx.bufferView];
  const Type = idx.componentType === 5125 ? Uint32Array : Uint16Array;
  skin.setIndex(
    new T.BufferAttribute(
      new Type(
        glb.buffer,
        glb.byteOffset +
          end +
          8 +
          (buf.byteOffset || 0) +
          (idx.byteOffset || 0),
        idx.count,
      ),
      1,
    ),
  );
  const ray = new T.Raycaster();
  const memo = new Map();
  for (const row of read(out + "/results.json")) {
    const [a, b, r, ...o] = row.camera;
    const center = new T.Vector3(...o);
    cam.position.setFromSphericalCoords(r, b, a).add(center);
    cam.lookAt(center);
    cam.updateMatrixWorld();
    const [x, y] = row.start,
      cut = row.tag.includes("Scissors");
    const clips = new Set(row.edit.filter((_, i) => i >= 3 && i % 6 === 3));
    const after = build(row.edit);
    let err = 0,
      shift = [],
      root = 0,
      hidden = 0,
      changed = 0,
      short = 0;
    for (const l of all) {
      const p = rest[l.id],
        q = curve(after, l);
      if (q.every((v, i) => v.equals(p[i]))) continue;
      changed++;
      if (!clips.has(l.id)) throw Error("unselected");
      root = Math.max(root, p[0].distanceTo(q[0]));
      if (p.every((v) => v.x * Math.sin(a) + v.z * Math.cos(a) < -0.005))
        hidden++;
      err = Math.max(err, Math.abs(len(q) - len(p)) * 1000);
      if (cut && len(q) < len(p) - 1e-6) short++;
      shift.push(project(q.at(-1)).x - project(p.at(-1)).x);
    }
    const key = row.tag.split("-").slice(0, 3).join("-");
    if (cut && !memo.has(key)) {
      const crossing = [];
      for (const l of all) {
        if (!l.free) continue;
        let last;
        for (let j = 0; j <= l.steps; j++) {
          const p = rest[l.id][j].clone();
          mesh.userData.hairSurfaceProject(
            p,
            T.MathUtils.smoothstep(j / l.steps, 0.03, 0.27),
          );
          const v = project(p);
          const depth = -p
            .applyMatrix4(mesh.matrixWorld)
            .applyMatrix4(cam.matrixWorldInverse).z;
          if (
            j &&
            last.y < y &&
            v.y >= y &&
            raw.attributes.color.getW(l.base + 2 * j) > 0.15
          ) {
            const t = (y - last.y) / (v.y - last.y),
              X = last.x + t * (v.x - last.x);
            crossing.push({
              id: l.id,
              x: X,
              d: last.d + t * (depth - last.d),
            });
          }
          last = { x: v.x, y: v.y, d: depth };
        }
      }
      const refs = new Set();
      for (const hit of crossing) {
        if (hit.x < x || hit.x > x + row.length || hit.d > r) continue;
        if (
          crossing.some((h) => Math.abs(h.x - hit.x) < 7 && h.d < hit.d - 0.008)
        )
          continue;
        ray.setFromCamera(new T.Vector2(hit.x / 337 - 1, 1 - y / 292), cam);
        if (
          ray
            .intersectObject(occ)
            .some(
              (i) =>
                -i.point.clone().applyMatrix4(cam.matrixWorldInverse).z < hit.d,
            )
        )
          continue;
        refs.add(hit.id);
      }
      memo.set(key, [...refs]);
    }
    const refs = memo.get(key) ?? [],
      miss = refs.filter((i) => !clips.has(i)),
      dy = refs
        .filter((i) => clips.has(i))
        .map((i) => Math.abs(project(mid(after, all[i], all[i].steps)).y - y));
    stats.push({
      tag: row.tag,
      changed,
      short,
      hidden,
      root,
      ref: refs.length,
      miss,
      dy,
      err,
      wrong: cut ? 0 : shift.filter((d) => d <= 0).length,
      min: Math.min(...shift),
      marks: row.marks.length,
      mismatch:
        row.marks.filter((i) => !clips.has(i)).length +
        Array.from(clips).filter((i) => !row.marks.includes(i)).length,
    });
  }
  if (!process.env.BASELINE) {
    assert.equal(stats.length, 48);
    for (const m of stats) {
      assert.equal(m.marks, m.changed, m.tag);
      assert.equal(m.mismatch + m.hidden + m.wrong, 0, m.tag);
      assert.ok(m.root < 1e-7, m.tag);
      if (m.tag.includes("Scissors")) {
        assert.equal(m.short, m.changed);
        assert.ok(m.ref > 0 && !m.miss.length && Math.max(...m.dy) < 4, m.tag);
      } else assert.ok(m.err < 0.1, m.tag);
    }
  }
  fs.writeFileSync(out + "/measure.json", JSON.stringify(stats, null, 2));
  console.log(stats.length, "gestures");
}
assert.ok(tested, "missing QA copy");
