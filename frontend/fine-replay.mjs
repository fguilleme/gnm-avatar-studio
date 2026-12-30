// Replay fine_browser.py on a disposable rig. Solver rows are shared, not edit IDs.
import { HairGuides } from "./src/hairGuides.ts";
import fs from "node:fs";
import assert from "node:assert/strict";
import * as T from "three";
import { cards, groom } from "./src/hair.ts";
import { hairDetail } from "./src/hairDetail.ts";
const out = process.env.QA_OUT || "../evidence";
const read = (p) => JSON.parse(fs.readFileSync(p));
let tested = false;
for (const key of fs
  .readdirSync("../avatars")
  .filter((k) => /^[a-f0-9]{32}$/.test(k))) {
  const dir = "../avatars/" + key + "/";
  const { name } = read(dir + "info.json");
  if (key !== process.env.QA_AVATAR) continue;
  tested = true;
  const rows = read(out + "/rows.json");
  assert.equal(rows.length, 9);
  for (const { tag, edit, ids } of rows) {
    const glb = fs.readFileSync(dir + "avatar.glb"),
      end = 20 + glb.readUInt32LE(12),
      doc = JSON.parse(glb.toString("utf8", 20, end));
    const bone = (n) => doc.nodes.find((o) => o.name === n),
      { hair, scalp } = bone("head").extras;
    const h = {
      ...groom,
      ...read(dir + "look.json").hair,
    };
    h.line += hair.line;
    const detail = hairDetail(new URLSearchParams("hair=e"));
    const build = (sculpt = [], falls = []) =>
      cards(scalp, { ...h, sculpt }, !!edit[1], falls, detail);
    const falls = [];
    const raw = build([], falls);
    const neck = new T.Object3D(),
      head = new T.Object3D(),
      mesh = new T.Mesh(raw);
    neck.add(head);
    head.add(mesh);
    const simulation = new HairGuides(
      mesh,
      falls,
      !!edit[1],
      new T.Vector3(1, 1, 1),
      head,
      detail,
    );
    const bindings = new Set();
    const mid = (g, l, j) => {
      const a = g.attributes.position,
        k = l.base + 2 * j;
      return new T.Vector3()
        .fromBufferAttribute(a, k)
        .lerp(new T.Vector3().fromBufferAttribute(a, k + 1), 0.5);
    };

    const after = build(edit);
    assert.equal(raw.userData.layout, edit[2]);
    const changed = [];
    let peak = 0,
      root = 0,
      followers = 0;
    for (const l of raw.userData.locks) {
      const a = raw.attributes.position.array,
        b = after.attributes.position.array;
      if (
        !a
          .subarray(3 * l.base, 3 * l.end)
          .some((v, i) => v !== b[3 * l.base + i])
      )
        continue;
      changed.push(l.id);
      const owner = raw.attributes.guide.getX(l.base);
      if (owner >= 0) bindings.add(owner);
      followers += (l.end - l.base) / (2 * l.steps + 2) - 1;
      root = Math.max(root, mid(raw, l, 0).distanceTo(mid(after, l, 0)));
      peak = Math.max(
        peak,
        1000 * mid(raw, l, l.steps).distanceTo(mid(after, l, l.steps)),
      );
    }
    console.log(
      tag,
      changed.length,
      bindings.size,
      followers,
      peak.toFixed(3),
      root,
    );
    simulation.texture.dispose();
    assert.deepEqual(changed, ids);
    assert.equal(root, 0);
    assert.ok(peak > 0);
  }
}
assert.ok(tested);
