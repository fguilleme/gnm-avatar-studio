import {bustA,type BustShirt} from './bustA.ts';
import {bodyDrive} from './playerBust.ts';

// Follow the composed pose; the low-pass envelope never writes back into it.
export function teeMotion(shirt: BustShirt, visibleTee = true) {
  let last=0, b=0, left=0, right=0, turn=0, accent=0, old=0;
  return (now:number, active:boolean, breath:number, roll:number, yaw:number, phase:string, jaw:number) => {
    if (!active && !shirt.userData.bust?.enabled) return;
    const dt=Math.max(0,Math.min(65,now-last));last=now;
    const k=1-Math.exp(-dt/245);
    const [l,r,t]=bodyDrive(roll,yaw);
    const lift=Math.max(0,breath*.5+.5);
    const talking=phase==='speaking', listening=phase==='listening'||phase==='armed';
    accent+=(Math.min(1,Math.max(0,jaw)*3)-accent)*(1-Math.exp(-dt/310));
    const slope=breath-old;old=breath;
    const bias=(talking ? .19:listening ? .14:.10)*Math.tanh(roll*.38+yaw*.12+slope*400/Math.max(8,dt));
    const rise=.46*lift+(talking ? .09+.24*accent:listening ? .06:0);
    b+=(breath*.84-b)*k;
    left+=(rise+Math.max(0,bias)+.45*l-left)*k;
    right+=(rise+Math.max(0,-bias)+.45*r-right)*k;
    turn+=(.32*t-turn)*k;
    bustA(shirt,b,left,right,turn,active,visibleTee);
  };
}
