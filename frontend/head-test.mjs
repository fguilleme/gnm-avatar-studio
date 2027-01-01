import assert from 'node:assert/strict';
import {headPath, moves} from './src/headTest.ts';
assert.equal(moves.length,4);
for (const m of moves){
 const path=headPath(m);assert.equal(path.sample(100),0);
 const trace=Array.from({length:101},(_,i)=>path.sample(100+m.ms*i/100));
 assert.ok(Math.max(...trace)>6 && Math.min(...trace)<-3);assert.equal(trace.at(-1),0);
 const cut=headPath(m);cut.sample(20);const v=cut.sample(20+m.ms*.25);cut.stop();assert.equal(cut.sample(21+m.ms*.25),v);assert.equal(cut.sample(300+m.ms*.25),0);assert.ok(cut.done);
 console.log(m.name,Math.min(...trace),Math.max(...trace));
}