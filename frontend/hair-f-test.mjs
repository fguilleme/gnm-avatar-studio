import assert from "node:assert/strict";
import * as T from "three";
import { hairDetail } from "./src/hairDetail.ts";
import { cards, groom } from "./src/hair.ts";
import { strandData } from "./src/hairStrands.ts";
const get = (s) => hairDetail(new URLSearchParams("hair=" + s));
const keys = ["pigment", "roots", "clumps", "deep", "scatter"];
const off = keys.map((k) => "&" + k + "=0").join("");
assert.deepEqual(get("f" + off), get("e"));
assert.equal(get("f").fixed, true);
assert.equal(get("f&strands=0").strands, 0);
for (const k of keys) {
  const d = get("f" + off.replace(k + "=0", k + "=1"));
  assert.deepEqual(
    keys.filter((n) => d.f[n]),
    [k],
  );
}
const { absorption, installF, metrics, opticalDepth } =
  await import("./src/hairF.ts");
// Test the actual pigment sent to the material, not the shared F/G coefficients.
for (const preset of ["beige", "", "gold", "copper"]) {
  const { f } = get(`f&deep=0&blond=${preset}`);
  const hair = new T.Mesh(new T.BufferGeometry(), new T.MeshPhysicalMaterial());
  const shader = { ...T.ShaderLib.physical, uniforms: {} };
  installF(null, new T.Scene(), hair, undefined, f, { color: "#dab575" });
  hair.material.onBeforeCompile(shader);
  const sigma = shader.uniforms.sigmaF.value.toArray();
  const raw = absorption(f.warmth / 100);
  const transmit = (v) => Math.exp(-1.53 * v);
  const [r, g, b] = sigma.map(transmit);
  const luma = ([x, y, z]) => 0.2126 * x + 0.7152 * y + 0.0722 * z;
  assert(Math.abs(luma([r, g, b]) / luma(raw.map(transmit)) - 1) < 0.005);
  if (preset === "copper") assert.deepEqual(sigma, raw);
  else {
    const balance = (r - g) / (r - b);
    assert(
      balance > 0.42 && balance < 0.49,
      `${preset || "default"}: green balance ${balance}`,
    );
  }
}
let prev = 0;
for (const w of [0, 0.5, 1]) {
  const [r, g, b] = absorption(w);
  assert(r > 0 && g > r && b > g && b - r > prev);
  prev = b - r;
}
for (const bins of [
  [0, 0, 0, 0],
  [1, 0.3, 0, 4, 0.5, 0.2, 0, 0],
]) {
  let last = 1;
  for (let t = 0; t <= 100; t++) {
    const trans = Math.exp(-opticalDepth(bins, t / 100));
    assert(trans >= 0 && trans <= last);
    last = trans;
  }
  assert(Math.abs(last - Math.exp(-bins.reduce((a, b) => a + b))) < 1e-8);
}
const grid = Array.from({ length: 33 }, () => Array(64).fill(96));
for (const style of ["softBob", "longWavy", "buzz"]) {
  const make = (d) =>
    cards(
      grid,
      { ...groom, style, fringeMode: "full", fringe: 100 },
      true,
      [],
      d,
    );
  const a = make(get("e")),
    b = make(get("f"));
  const x = strandData(a, 10000),
    y = strandData(b, 10000);
  assert.deepEqual(x.instances, y.instances);
  const m = metrics(b);
  assert(m.every(Number.isFinite));
  for (let i = 0; i < m.length; i += 8) {
    assert(m[i] >= 0 && m[i] <= m[i + 1]);
    if (b.attributes.uv.getY(i / 4) === 1) {
      assert.equal(m[i], 0);
      for (const k of [0, 1, 2])
        assert.equal(
          a.attributes.position.array[(i / 4) * 3 + k],
          b.attributes.position.array[(i / 4) * 3 + k],
        );
    } else assert(m[i] >= m[i - 8]);
  }
}
console.log(
  "F: switches, absorption, cumulative depth, stable instances and metric roots OK",
);
