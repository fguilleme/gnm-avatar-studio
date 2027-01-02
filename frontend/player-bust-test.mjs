import assert from 'node:assert/strict';
import { resolveBust, bustFit, frameZoom, portraitLight, bodyDrive } from './src/playerBust.ts';

const prefs = new Map([['bust:one', 'portrait'], ['bust:two', 'natural'], ['bust:bad', 'unknown']]);
const read = key => prefs.get(key) ?? null;
const fit = (id, query = '') => bustFit(id, true, new URLSearchParams(query), read);
const portrait = fit('one'), natural = fit('two');
assert.equal(portrait, 1.16);
assert.equal(natural, 0); // enabled without extra relief
assert.equal(fit('bad'), undefined);
assert.equal(fit('other'), undefined);
assert.equal(fit('other', 'id=other&bust=portrait'), portrait);
assert.equal(fit('two', 'id=one&bust=portrait'), natural);
assert.equal(fit('one', 'id=one&bust=off'), undefined);
assert.equal(fit('one'), portrait); // link did not persist
assert.equal(bustFit('one', false, new URLSearchParams(), read), undefined);
assert.equal(bustFit('one', true, new URLSearchParams(), () => { throw Error('storage blocked'); }), undefined);

const mode = (saved, query = '', draft = false, talking = true) =>
  resolveBust('one', talking, new URLSearchParams(query), read, saved, draft);
assert.equal(mode('adaptive').fit, 0);
assert.equal(mode('adaptive', '', false, false).animateTee, true);
assert.equal(mode('default').fit, portrait); // legacy browser preference
assert.equal(mode('classic', 'id=one&bust=natural').fit, 0);
assert.equal(mode('classic', 'id=two&bust=portrait').animateTee, true);
assert.equal(mode('classic', 'id=one&bust=portrait', true).animateTee, true);
assert.equal(mode('off').fit, undefined);
assert.equal(mode('off').animateTee, false);
assert.equal(mode('portrait').fit, portrait);
assert.equal(mode('natural').animateTee, false);
assert.equal(mode('adaptive', 'id=one&bust=unknown').fit, 0);

// A short viewport would otherwise shrink the classic Player for the composer.
const zoom = (fit, conversation = true) => frameZoom(0.9, 0.6, conversation, fit);
assert.equal(zoom(fit('other')), 0.9);
assert.equal(zoom(fit('one', 'id=one&bust=off')), 0.9);
assert.equal(zoom(portrait), 0.6);
assert.equal(zoom(natural), 0.6);
assert.equal(zoom(undefined, false), 0.6); // demo framing
assert.equal(frameZoom(0.5, 0.6, true, natural), 0.5);

const light = {rig:'studio',tone:'neutral',reflection:55,exposure:176};
assert(portraitLight(portrait, light, null, false));
assert(!portraitLight(natural, light, 'model', false));
for (const mode of ['saved','rake','front']) assert(!portraitLight(portrait, light, mode, false));
assert(!portraitLight(portrait, light, null, true));
assert(!portraitLight(portrait, {...light,exposure:120}, null, false));
assert(!portraitLight(portrait, {...light,rig:'warm'}, null, false));
assert(portraitLight(portrait, {...light,rig:'warm'}, 'model', false));
assert.deepEqual(bodyDrive(0,0),[0,0,0]);
assert.deepEqual(bodyDrive(12,30),[1,0,1]);
assert.deepEqual(bodyDrive(-12,-30),[0,1,-1]);
console.log('Player bust selection, lighting and live pose passed');
