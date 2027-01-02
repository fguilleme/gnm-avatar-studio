import assert from 'node:assert/strict';
import { crewNeck } from './src/crewNeck.ts';
import { teeMotion } from './src/teeMotion.ts';
import { bustA } from './src/bustA.ts';
import { resolveBust, frameZoom } from './src/playerBust.ts';
const read = (key) => (key === 'bust:one' ? 'adaptive' : null);
const pick = (query, talk = true) =>
  resolveBust('one', talk, new URLSearchParams(query), read);
for (const talk of [true, false]) {
  const saved = pick('', talk);
  assert.equal(saved.animateTee, true);
  assert.equal(saved.fit, talk ? 0 : undefined);
  assert.deepEqual(pick('id=other&bust=off', talk), saved);
  assert.deepEqual(
    resolveBust(
      'one',
      talk,
      new URLSearchParams('id=one&bust=adaptive'),
      () => null,
    ),
    saved,
  );
  assert.equal(pick('id=one&bust=off', talk).animateTee, false);
  assert.equal(pick('id=one&bust=natural', talk).animateTee, false);
}
assert.equal(
  resolveBust('two', true, new URLSearchParams(), read).animateTee,
  false,
);
assert.equal(frameZoom(0.9, 0.6, true, pick('').fit, pick('').animateTee), 0.9);
assert.equal(frameZoom(0.9, 0.6, true, 0, false), 0.6);
const tee = crewNeck(),
  driver = crewNeck(),
  ref = crewNeck(),
  a = teeMotion(tee),
  b = teeMotion(driver, false);
for (let f = 0; f < 720; f++) {
  const t = f / 60,
    args = [
      t * 1000,
      true,
      Math.sin(t * 1.52),
      Math.sin(t) * 10,
      Math.cos(t) * 18,
      f < 330 ? 'listening' : 'speaking',
      Math.abs(Math.sin(t * 3)) * 0.4,
    ];
  a(...args);
  b(...args);
  const s = tee.userData.bust,
    d = driver.userData.bust;
  for (const k of ['version', 'breath', 'left', 'right', 'turn'])
    assert.equal(s[k], d[k]);
  bustA(ref, s.breath, s.left, s.right, s.turn, true);
  assert.equal(d.version, f + 1);
  assert.equal(d.collarDriftMM, 0);
  assert(
    d.delta.every((n, i) => n === ref.userData.bust.delta[i]),
    'shoulder fit must use proxy weights',
  );
}
for (const [mesh, step] of [
  [tee, a],
  [driver, b],
]) {
  step(12000, false, 0, 0, 0, 'idle', 0);
  assert(mesh.userData.bust.delta.every((x) => x === 0));
}
console.log(
  '720 frames, same signals, distinct weights, one step, exact reset',
);
