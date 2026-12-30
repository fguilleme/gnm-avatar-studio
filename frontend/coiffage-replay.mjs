// Local-only replay of coiffage_browser.py gestures on disposable GNM rigs.
import fs from "node:fs";
import assert from "node:assert/strict";
import * as T from "three";
import { cards, groom } from "./src/hair.ts";
import { cutPreset } from "./src/hairPresets.ts";
import { hairDetail } from "./src/hairDetail.ts";
import { HairGuides } from "./src/hairGuides.ts";
import { fitCrewNeck } from "./src/crewNeck.ts";
const out = process.env.QA_OUT || "../evidence";
const read = (p) => JSON.parse(fs.readFileSync(p));
for (const key of fs
  .readdirSync("../avatars")
  .filter((k) => /^[a-f0-9]{32}$/.test(k))) {
  const dir = "../avatars/" + key + "/";
  const { name } = read(dir + "info.json");
  for (const ext of ["", "-long"]) {
    const prefix = out + "/" + name + ext + "-";
    if (!fs.existsSync(prefix + "Back-comb.json")) continue;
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
          glb.byteOffset +
            end +
            8 +
            (bv.byteOffset || 0) +
            (acc.byteOffset || 0),
          acc.count * 3,
        ),
        3,
      ),
    );
    const h = {
      ...groom,
      ...read(dir + "look.json").hair,
      ...(ext ? cutPreset("long") : {}),
    };
    h.line += hair.line;
    const detail = hairDetail(new URLSearchParams("hair=e"));
    const build = (sculpt = [], falls = []) =>
      cards(scalp, { ...h, sculpt }, false, falls, detail);
    const raw = build();
    let prev = raw;
    const stats = [];
    const mid = (g, l, j) => {
      const a = g.attributes.position,
        k = l.base + 2 * j;
      return new T.Vector3()
        .fromBufferAttribute(a, k)
        .lerp(new T.Vector3().fromBufferAttribute(a, k + 1), 0.5);
    };
    const falls = [];
    for (const tag of ["Side-cut", "Side-comb", "Back-cut", "Back-comb"]) {
      const data = read(prefix + tag + ".json");
      assert.equal(data[2], raw.userData.layout);
      const g = build(data, tag === "Back-comb" ? falls : []);
      let changed = 0,
        hidden = 0,
        root = 0,
        err = 0,
        shortened = 0,
        tip = 0;
      for (const l of g.userData.locks) {
        const axis = tag.startsWith("Side") ? "x" : "z",
          sign = axis === "x" ? 1 : -1;
        let far = true,
          diff = false,
          a = 0,
          b = 0;
        for (let j = 0; j <= l.steps; j++) {
          const p = mid(prev, l, j),
            q = mid(g, l, j);
          if (p[axis] * sign > -0.005) far = false;
          if (!p.equals(q)) diff = true;
          if (!j) root = Math.max(root, p.distanceTo(q));
          else {
            a += p.distanceTo(mid(prev, l, j - 1));
            b += q.distanceTo(mid(g, l, j - 1));
          }
          if (j === l.steps) tip = Math.max(tip, p.distanceTo(q));
        }
        if (diff) changed++;
        if (far) {
          hidden++;
          assert(!diff, "changed hidden card");
        }
        if (b < a - 0.0001) shortened++;
        err = Math.max(err, Math.abs(a - b));
      }
      assert(changed && hidden && root < 1e-6);
      if (tag.endsWith("comb")) assert(err < 0.0005);
      else assert(shortened > 0);
      stats.push({ tag, changed, hidden, root, err, shortened, tip });
      prev = g;
    }
    const neck = new T.Object3D(),
      head = new T.Object3D(),
      shirt = new T.Object3D(),
      mesh = new T.Mesh(prev);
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
    const sim = new HairGuides(mesh, falls, false, shirt.scale, head, detail);
    let contacts = 0,
      root = 0,
      peak = 0,
      shoulder = 0;
    for (let i = 0; i <= 120; i++) {
      const t = i < 90 ? Math.sin((i * Math.PI) / 45) : 0;
      head.rotation.set(0.1 * t, 0.53 * t, 0.32 * t, "YXZ");
      sim.step(1000 + (i * 1000) / 60, 1);
      contacts += sim.contacts;
      sim.points.forEach((a, j) => {
        const delta = a.p.distanceTo(a.rest);
        if (j % sim.width === 0) root = Math.max(root, delta);
        peak = Math.max(peak, delta);
        if (a.hit && a.p.clone().applyMatrix4(sim.toNeck).y < 0.025) shoulder++;
      });
      assert(sim.followerOffsets.image.data.every(Number.isFinite));
    }
    assert(root < 1e-7 && peak > 0 && Number.isFinite(peak));
    if (ext) assert(shoulder > 0);
    console.log(
      JSON.stringify({
        name: name + ext,
        stats,
        contacts,
        shoulder,
        root,
        peak,
      }),
    );
  }
}
