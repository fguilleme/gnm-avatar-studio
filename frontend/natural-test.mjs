import assert from 'node:assert/strict';
import {PerformanceLayer} from './src/perform.ts';
function pose(id,blink=0){const p=new PerformanceLayer();p.accept(id,0);p.apply({},0,false);const o={eyes_closed_l:blink,eyes_closed_r:blink};p.apply(o,id.startsWith('wink')?380:800,false);return [o,p]}
for(const side of ['left','right']){
 const [o]=pose('wink_'+side,1);assert(o[side==='left'?'eyes_closed_r':'eyes_closed_l']<.1);
}
assert(pose('look_up')[1].gaze[1]<.45);
assert(pose('head_down')[1].gaze);
assert(pose('look_down')[0].eyes_closed_l>.1);
assert(pose('attentive')[0].upper_lid_raiser_l>.2);
assert(pose('surprised')[0].jaw_drop<.48);
assert(pose('pout')[0].lip_pucker_l>.3);
assert(pose('thinking')[1].gaze);
// Speech owns the mouth, even if a facial action overlaps its start.
const talking=new PerformanceLayer();talking.accept('surprised',0);
talking.apply({},0,false);const viseme={jaw_drop:.17};talking.apply(viseme,750,true);
assert.equal(viseme.jaw_drop,.17);
for(const key of ['shake_no','nod_yes','quick_turn','head_down','curious','thinking','attentive']){
 const layer=new PerformanceLayer();layer.accept(key,0);layer.apply({},0,false);
 layer.apply({},3000,false);assert.equal(layer.id,'');assert.equal(layer.gaze,undefined);
}
