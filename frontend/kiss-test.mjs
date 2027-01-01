import assert from 'node:assert/strict';
import {catalog, PerformanceLayer} from './src/perform.ts';
assert.equal(Object.keys(catalog).length,32);
for (const name of Object.keys(catalog)) {
  const layer=new PerformanceLayer();
  assert(layer.accept(name,0));
  layer.apply({},0,false);
  layer.apply({},name==='kiss' ? 620 : 120,false);
  assert.equal(layer.id,name);
  assert.notEqual(layer.value,0);
}
const p=new PerformanceLayer(); assert(p.accept('kiss',0));
function pose(t,s=false){const o={jaw_drop:.16,lip_corner_puller_l:.41};p.apply(o,t,s);return o}
pose(0);const a=pose(190),b=pose(620),c=pose(960);assert(a.jaw_drop<.01);assert(a.lip_pucker_l<b.lip_pucker_l);assert(b.jaw_drop===0 && b.lip_pucker_l>.4 && Math.abs(b.pitch)<4);assert(c.lip_pucker_l<b.lip_pucker_l);assert.equal(pose(1600).jaw_drop,.16);assert.equal(p.id,'');p.accept('kiss',2000);pose(2000);pose(2300,true);assert.equal(p.id,'');assert(!p.accept('invalid'));console.log('PASS kiss phases, release, interruption');