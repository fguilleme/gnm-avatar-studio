import assert from "node:assert/strict";
import { quantize } from "./src/dial.ts";
for (const [x, m, M, s, n] of [
  ["-2,34", -8, 8, 0.1, -2.3],
  ["", 0, 100, 1, null],
  ["-", -8, 8, 0.1, null],
  ["101", 0, 100, 1, 100],
  ["-12", -8, 8, 0.1, -8],
  ["0.1", -1, 1, 0.01, 0.1],
  ["0.661", 0.65, 1.35, 0.01, 0.66],
  ["1e9", 0, 100, 1, null],
])
  assert.equal(quantize(x, m, M, s), n);
console.log("dial: ok");
