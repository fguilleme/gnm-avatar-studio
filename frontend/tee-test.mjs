import assert from 'node:assert/strict';
import {crewNeck,sections} from './src/crewNeck.ts';
import {resolveBust,frameZoom,portraitLight} from './src/playerBust.ts';
import {teeMotion} from './src/teeMotion.ts';
const read = key => key === 'bust:one' ? 'classic' : null;
const pick = (query, talk = true) => resolveBust('one', talk, new URLSearchParams(query), read);
for (const talk of [true, false]) {
  const {fit, animateTee} = pick('', talk);
  assert.equal(animateTee, true);
  assert.equal(fit, undefined);
  assert.equal(portraitLight(fit, {}, 'model', false), false);
  assert.equal(pick('id=one&bust=off', talk).animateTee, false);
  assert.equal(pick('id=two&bust=off', talk).animateTee, true);
}
assert.equal(frameZoom(.9, .6, true, pick('').fit), .9);
assert.equal(pick('id=one&bust=natural').fit, 0);
assert.equal(pick('id=one&bust=portrait').animateTee, false);
assert.equal(resolveBust('two', true, new URLSearchParams(), read).animateTee, false);
assert.equal(resolveBust('two', true, new URLSearchParams('id=two&bust=classic'), read).animateTee, true);

const tee=crewNeck(),p=tee.geometry.attributes.position.array,rest=p.slice(),motion=teeMotion(tee);
let max=0;
for(let f=0;f<720;f++){
 const t=f/60;
 motion(f*1000/60,true,Math.sin(t*1.5),12*Math.sin(t),25*Math.sin(t),f<300?'listening':'speaking',0.4);
 assert.deepEqual(p.subarray(0,6*240),rest.subarray(0,6*240));
 assert.deepEqual(p.subarray(15*240),rest.subarray(15*240));
 assert(p.every(Number.isFinite));max=Math.max(max,tee.userData.bust.maxDisplacementMM);
}
assert(max>3&&max<12);
motion(12000,false,0,0,0,'idle',0);assert.deepEqual(rest,p);
sections.forEach((v,i)=>{assert.deepEqual([...tee.userData.bust.rings.slice(i*4,i*4+4)],v.slice(0,4));assert.equal(tee.userData.bust.drops[i],v[4])});
console.log('720 frames pinned; peak',max,'mm; reset exact');
