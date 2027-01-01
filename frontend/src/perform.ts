import actions from '../../backend/actions.json' with {type:'json'};
import {headPath,moves,type HeadTest} from './headTest.ts';
import {presets, type Weights} from './motion.ts';
type Axis='yaw'|'pitch'|'roll';
type Card={ms:number;label:string;motion?:number;axis?:Axis;deg?:number;preset?:string;target?:number[];weights?:Weights};
export const catalog:Record<string,Card>=actions as Record<string,Card>;
// Player-only accents. Do not edit the Studio presets or the speech rig.
const accents:Record<string,Weights> = {
  attentive:{upper_lid_raiser_l:.29,upper_lid_raiser_r:.27,inner_brow_raiser_l:.32,inner_brow_raiser_r:.28},
  surprised:{jaw_drop:.34,upper_lid_raiser_l:.46,upper_lid_raiser_r:.46,outer_brow_raiser_l:.52,outer_brow_raiser_r:.54},
  angry:{brow_lowerer_l:.68,brow_lowerer_r:.71,lid_tightener_l:.54,lid_tightener_r:.49},
  frown:{brow_lowerer_l:.68,brow_lowerer_r:.54,inner_brow_raiser_l:.16},
  pout:{lip_pucker_l:.43,lip_pucker_r:.43,lip_corner_depressor_l:.22,lip_corner_depressor_r:.22,chin_raiser_b:.38},
  sad:{inner_brow_raiser_l:.69,inner_brow_raiser_r:.62,lip_corner_depressor_l:.48,lip_corner_depressor_r:.45},
  brow_left:{outer_brow_raiser_l:1,inner_brow_raiser_l:.43,upper_lid_raiser_l:.16},
  brow_right:{outer_brow_raiser_r:1,inner_brow_raiser_r:.43,upper_lid_raiser_r:.16},
};
const focus:Record<string,number[]> = {
  look_up:[0,.412,.8],look_down:[0,.066,.8],head_down:[0,.14,.8],
  thinking:[.15,.36,.8],sad:[0,.2,.8],
};
const posture:Record<string,Weights> = {
  attentive:{pitch:-4,neckLean:2.4},curious:{roll:7,pitch:-2},thinking:{roll:-3},
  angry:{pitch:-5,neckLean:1.6},sad:{pitch:-4},surprised:{pitch:3},
};
const rhythms:Record<string,number[]> = {
  shake_no:[0,23,6,-19,-6,9,0],nod_yes:[0,-12,6,-7,2,0],quick_turn:[0,-18,21,3,0],
};
export class PerformanceLayer {
  private path?: HeadTest;
  private card?: Card;
  private age=0;
  contact=0;
  private releasedAt?:number;
  private kiss(o:Weights){
    const ramp=(a:number,b:number)=>{const u=Math.max(0,Math.min(1,(this.age-a)/(b-a)));return u*u*(3-2*u)};
    const fade=this.releasedAt===undefined?1:1-ramp(this.releasedAt,this.releasedAt+180);
    const env=(a:number,b:number,c:number,d:number)=>fade*ramp(a,b)*(1-ramp(c,d));
    const seal=env(0,180,840,1270), round=env(135,540,705,1110), lean=env(165,650,750,1330);
    this.value=round;this.contact=env(0,240,900,1380);
    o.yaw=(o.yaw||0)*(1-.68*this.contact);
    o.pitch=(o.pitch||0)*(1-.65*this.contact)-1.65*lean+.55*env(0,160,185,405);
    o.neckLean=(o.neckLean||0)+1.2*lean;
    o.roll=(o.roll||0)*(1-.75*this.contact)+.65*lean;
    for(const k of Object.keys(o))if(/^(jaw_|lip_|lips_|lower_lip_|upper_lip_|mouth_)/.test(k))o[k]*=1-seal;
    o.lips_toward=(o.lips_toward||0)+.018*seal;
    for(const s of ['l','r']){
      const add=(k:string,v:number)=>{o[k+s]=(o[k+s]||0)+v};
      add('lip_pucker_',.63*round);add('lip_tightener_',.095*round);
      add('lip_pressor_',.15*seal+.07*env(60,225,280,490));
      add('lip_corner_puller_',.10*env(0,135,150,360)+.15*env(850,1100,1150,1390));
      add('cheek_raiser_',.10*env(70,450,830,1350));
      add('eyes_closed_',.11*env(245,535,630,950));
      for(const row of ['t','b'])o['lip_funneler_'+s+row]=(o['lip_funneler_'+s+row]||0)+.035*round;
    }
  }
  private start=0;
  id='';
  value=0;
  gaze?:number[];
  accept(key:unknown,t=performance.now()) {
    if(typeof key!=='string'||!Object.hasOwn(catalog,key))return false;
    this.contact=0;this.releasedAt=undefined;
    const a=this.card=catalog[key];
    this.age=0;this.start=t;this.id=key;this.value=0;this.gaze=undefined;
    this.path=headPath({name:key,axis:a.motion!==undefined?moves[a.motion].axis:a.axis??'yaw',ms:a.ms,
      keys:rhythms[key] ?? (a.axis ? [0,.45,1,.94,.46,0] : [0,1,1,0])});
    return true;
  }
  cancel(){this.path?.stop();if(this.id==='kiss')this.releasedAt=this.age}
  apply(o:Weights,t:number,speaking:boolean){
    const a=this.card,h=this.path;
    if(!a||!h)return;
    this.age=t-this.start;
    const v=h.sample(t);
    if(h.done||this.age>a.ms+300||(this.id==='kiss'&&speaking)){
      this.contact=0;this.path=undefined;this.card=undefined;this.gaze=undefined;this.id='';this.value=0;return;
    }
    if(this.id==='kiss'){this.kiss(o);return}
    this.value=v;
    this.gaze=focus[this.id] ?? a.target;
    if(this.id.startsWith('wink_')){
      // Ease out any incidental bilateral blink on the non-winking side.
      const other=this.id==='wink_left'?'eyes_closed_r':'eyes_closed_l';
      o[other]=(o[other]||0)*(1-Math.min(1,3*v));
    }
    if(this.id==='look_down')for(const eye of ['eyes_closed_l','eyes_closed_r'])
      o[eye]=Math.max(o[eye]||0,.16*v);
    for(const [k,amount] of Object.entries(posture[this.id]??{}))o[k]=(o[k]||0)+amount*v;
    if(a.axis||a.motion!==undefined){
      const k=h.move.axis,limit={yaw:55,pitch:30,roll:25}[k];
      o[k]=Math.max(-limit,Math.min(limit,(o[k]||0)+v*(a.deg??1)));
    }
    const weights={...(a.preset?presets[a.preset]:a.weights),...accents[this.id]};
    if(weights)for(const [k,to] of Object.entries(weights)){
      if(speaking && /^(jaw_|lip_|mouth_|chin_)/.test(k))continue;
      const base=o[k]||0;
      o[k]=base+(to-base)*v;
    }
  }
}
