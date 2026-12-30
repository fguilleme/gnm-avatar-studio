import assert from "node:assert/strict";
import { Journal, lights, shortcut } from "./src/editing.ts";
import { readLighting } from "./src/light.ts";
for (const light of Object.values(lights))
  assert.deepEqual(readLighting(JSON.stringify(light)), light);
const j = new Journal(0);
j.start();
j.push(1);
j.push(2);
j.end();
assert.equal(j.undo(), 0);
assert.equal(j.redo(), 2);
j.push(3);
j.undo();
j.push(4);
assert.equal(j.canRedo, false);
assert.equal(shortcut({ ctrlKey: true, key: "y" }), "redo");
assert.equal(shortcut({ metaKey: true, shiftKey: true, key: "Z" }), "redo");
assert.equal(shortcut({ metaKey: true, key: "z" }), "undo");
