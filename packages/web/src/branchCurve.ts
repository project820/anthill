import type {Box} from './diagram.ts';

/*
 * How a line runs. Lines keep to the lanes between cards.
 *
 * - A guide runs from end to end, through the handle if the user moved it. It is only a hint: it says on which side
 *   of each card the line passes. The line itself keeps to the middle of the gap it is sent through.
 * - So a small move of the handle changes nothing, and with no card in the way the line is always one plain S.
 * - Between two lanes the line makes one S. Going back it leaves and arrives round a corner.
 * - A handle held past cards beyond the ends takes the line round those cards.
 */
type Point={x:number;y:number};
export type Used={points:Point[];start:Point;end:Point};
export type Branch={d:string;mid:Point;sx:number;sy:number;tx:number;ty:number;
  /** The same line for another place of the handle, among the same cards. */
  again?:(bend?:Point)=>Branch};
/** Along the flow and across it, so both directions share one set of rules. */
type Rail={u:number;v:number};
type Wall={u0:number;u1:number;v0:number;v1:number};

/** Room beside a card: at the least, and when nothing else is near. */
const tight=4,loose=12;
/** How far past a socket a line turns back, and how round. */
const past=14,round=14;

const straight=(a:Rail,b:Rail):Rail[]=>[a,{u:a.u+(b.u-a.u)/3,v:a.v+(b.v-a.v)/3},{u:b.u-(b.u-a.u)/3,v:b.v-(b.v-a.v)/3},b];
const turn=(a:Rail,b:Rail):Rail[]=>[a,{u:(a.u+b.u)/2,v:a.v},{u:(a.u+b.u)/2,v:b.v},b];
/** From lane to lane: an S, or in a narrow gap two round corners with a straight piece across. */
function change(a:Rail,b:Rail):Rail[][]{
  const room=b.u-a.u,rise=Math.abs(b.v-a.v);
  if(room>=40||rise<room*3)return [turn(a,b)];
  const u=(a.u+b.u)/2,by=Math.sign(b.v-a.v)*room/2,p={u,v:a.v+by},q={u,v:b.v-by};
  return [corner(a,{u,v:a.v},p),straight(p,q),corner(q,{u,v:b.v},b)];
}
/** A quarter circle from a to b that touches the lines meeting at the corner. */
const corner=(a:Rail,at:Rail,b:Rail):Rail[]=>[a,{u:a.u+(at.u-a.u)*.55,v:a.v+(at.v-a.v)*.55},{u:b.u+(at.u-b.u)*.55,v:b.v+(at.v-b.v)*.55},b];

function sample(parts:Rail[][]){
  const points:Rail[]=[parts[0][0]];
  for(const [a,b,c,d] of parts){
    const flat=a.v===d.v&&b.v===a.v&&c.v===a.v||a.u===d.u&&b.u===a.u&&c.u===a.u,count=flat?1:12;
    for(let i=1;i<=count;i++){
      const t=i/count,s=1-t,at=(k:'u'|'v')=>s*s*s*a[k]+3*s*s*t*b[k]+3*s*t*t*c[k]+t*t*t*d[k];
      points.push({u:at('u'),v:at('v')});
    }
  }
  return points;
}
/** How far a polyline runs under cards. */
function covered(points:Rail[],walls:Wall[]){
  let sum=0;
  for(let i=1;i<points.length;i++){
    const a=points[i-1],b=points[i],du=b.u-a.u,dv=b.v-a.v;
    for(const w of walls){
      if(Math.max(a.u,b.u)<=w.u0||Math.min(a.u,b.u)>=w.u1||Math.max(a.v,b.v)<=w.v0||Math.min(a.v,b.v)>=w.v1)continue;
      let from=0,to=1;
      for(const [p,d,lo,hi] of [[a.u,du,w.u0,w.u1],[a.v,dv,w.v0,w.v1]] as const){
        if(!d)continue;
        const s=(lo-p)/d,e=(hi-p)/d;
        from=Math.max(from,Math.min(s,e));to=Math.min(to,Math.max(s,e));
      }
      if(to>from)sum+=(to-from)*Math.hypot(du,dv);
    }
  }
  return sum;
}
/** kin: a line that shares one end with this one. It may come close, but not run in the same track. */
type Other={line:Rail[];box:Wall;kin?:boolean};
const extent=(points:Rail[]):Wall=>{
  const box={u0:Infinity,u1:-Infinity,v0:Infinity,v1:-Infinity};
  for(const {u,v} of points){box.u0=Math.min(box.u0,u);box.u1=Math.max(box.u1,u);box.v0=Math.min(box.v0,v);box.v1=Math.max(box.v1,v);}
  return box;
};
const side=(a:Rail,b:Rail,c:Rail)=>(b.u-a.u)*(c.v-a.v)-(b.v-a.v)*(c.u-a.u);
/** Crossings are fine now and then. Two lines on top of each other are not. Stops counting once past the limit. */
function crowded(points:Rail[],others:Other[],limit=Infinity){
  let cost=0;
  const own=extent(points);
  for(const {line,box,kin} of others)if(!kin&&cost<limit&&box.u0<=own.u1&&box.u1>=own.u0&&box.v0-7<=own.v1&&box.v1+7>=own.v0)for(let i=1;i<points.length;i++){
    const a=points[i-1],b=points[i];
    for(let j=1;j<line.length;j++){
      const c=line[j-1],d=line[j];
      if(Math.max(a.u,b.u)<Math.min(c.u,d.u)||Math.min(a.u,b.u)>Math.max(c.u,d.u)||
        Math.max(a.v,b.v)+7<Math.min(c.v,d.v)||Math.min(a.v,b.v)-7>Math.max(c.v,d.v))continue;
      if(side(a,b,c)*side(a,b,d)<0&&side(c,d,a)*side(c,d,b)<0)cost+=14;
      else if(a.v===b.v&&c.v===d.v&&Math.abs(a.v-c.v)<7){
        const shared=Math.min(Math.max(a.u,b.u),Math.max(c.u,d.u))-Math.max(Math.min(a.u,b.u),Math.min(c.u,d.u));
        if(shared>12)cost+=30+shared*.15;
      }
    }
  }
  return cost;
}

/** One run along the flow, either way. Ends without a level are free: a corner joins them. */
type Leg={from:number;to:number;start?:number;end?:number;
  /** Where the line is before and after this run. */
  before:number;after:number;guide:(u:number)=>number};
type Lanes={levels:number[];turns:{from:number;to:number}[];cramped:number};
type Placed=Wall&{fixed:number;by:number};

function lanesAt(leg:Leg,walls:Placed[],shift:number,taken:Other[],parallel:number):Lanes{
  const {from,to,start,end}=leg;
  // -1: the line passes before this card, 1: after it.
  const sides=walls.map(w=>w.fixed||(w.by+shift<=0?-1:1));
  // Two cards side by side with no room between them are passed on the same side.
  for(let tries=0;tries<walls.length;tries++){
    let changed=false;
    for(let i=0;i<walls.length;i++)for(let j=0;j<walls.length;j++){
      const a=walls[i],b=walls[j];
      if(sides[i]!==-1||sides[j]!==1||a.u0>=b.u1||b.u0>=a.u1||b.v1+tight<=a.v0-tight)continue;
      const flip=a.fixed?j:b.fixed?i:Math.abs(a.by+shift)<=Math.abs(b.by+shift)?i:j;
      if(walls[flip].fixed)continue;
      sides[flip]=-sides[flip];changed=true;
    }
    if(!changed)break;
  }
  const blocks=(i:number,v:number)=>sides[i]===-1?v>walls[i].v0-tight:v<walls[i].v1+tight;
  const all=walls.map((_,i)=>i);
  const first=start===undefined?-Infinity:Math.min(Infinity,...all.filter(i=>blocks(i,start)).map(i=>walls[i].u0));
  const last=end===undefined?Infinity:Math.max(-Infinity,...all.filter(i=>blocks(i,end)).map(i=>walls[i].u1));
  const levels:number[]=start===undefined?[]:[start];
  const single=start!==undefined&&end!==undefined&&last<=first;
  if(!single){
    let low=-Infinity,high=Infinity,u0=0,u1=0,open=false;
    const settle=()=>{
      const middle=(leg.before+leg.after)/2,room=high-low;
      let v=room===Infinity?low===-Infinity?high===Infinity?middle:Math.min(high-loose,parallel?high-loose:Infinity):low+loose:
        Math.max(low+Math.min(room/2,240),Math.min(high-Math.min(room/2,240),middle));
      // Strangers in the same lane keep a track of their own while there is room.
      const free=(at:number)=>!taken.some(({line,box,kin})=>box.v0-9<=at&&box.v1+9>=at&&line.some((p,i)=>{
        const q=line[i-1];
        return q&&q.v===p.v&&Math.abs(p.v-at)<(kin?9:6)&&Math.min(Math.max(p.u,q.u),u1)-Math.max(Math.min(p.u,q.u),u0)>12;
      }));
      const steps=[0,14,-14,28,-28,8,-8].map(by=>v+by).filter(at=>at>low+tight&&at<high-tight);
      v=(steps.find(free)??v)+(parallel?(high===Infinity?1:low===-Infinity?-1:parallel%2?1:-1)*Math.ceil(parallel/(room===Infinity?1:2))*22:0);
      levels.push(low+tight<high-tight?Math.max(low+tight,Math.min(high-tight,v)):v);
    };
    for(const i of all){
      const w=walls[i];
      if(w.u1<=first||w.u0>=last)continue;
      const lo=sides[i]===1?Math.max(low,w.v1):low,hi=sides[i]===-1?Math.min(high,w.v0):high;
      if(open&&lo+tight>hi-tight){settle();low=sides[i]===1?w.v1:-Infinity;high=sides[i]===-1?w.v0:Infinity;u0=w.u0;u1=w.u1;}
      else{if(!open)u0=w.u0;low=lo;high=hi;u1=Math.max(u1,w.u1);}
      open=true;
    }
    if(open||!levels.length&&end===undefined)settle();
  }
  if(end!==undefined)levels.push(end);
  const turns:{from:number;to:number}[]=[];
  // A corner at a free end needs its own room.
  const head=start===undefined?Math.min(from+round,(from+to)/2):from,tail=end===undefined?Math.max(to-round,(from+to)/2):to;
  let at=head,cramped=0;
  for(let k=0;k+1<levels.length;k++){
    const leave=Math.min(tail,...all.filter(i=>walls[i].u0>=at-1&&blocks(i,levels[k])).map(i=>walls[i].u0));
    let start=Math.max(at,...all.filter(i=>walls[i].u0<leave-1&&blocks(i,levels[k+1])).map(i=>walls[i].u1)),stop=Math.max(at,leave);
    if(stop-start<16){const middle=Math.max(at+8,Math.min(tail-8,(start+stop)/2));start=Math.max(at,middle-8);stop=Math.max(start,Math.min(tail,middle+8));cramped++;}
    // Between two lanes the line changes over at once and then runs straight.
    if((k>0||leg.start===undefined)&&(k+2<levels.length||end===undefined))stop=Math.min(stop,start+Math.max(90,Math.abs(levels[k+1]-levels[k])*1.4));
    turns.push({from:start,to:stop});at=stop;
  }
  return {levels,turns,cramped};
}

function run(leg:Leg,cards:Wall[],taken:Other[],held:boolean,parallel:number){
  const {from,to}=leg;
  const inside=cards.map(w=>({...w,u0:w.u0-5,u1:w.u1+5})).filter(w=>w.u1>from&&w.u0<to).sort((a,b)=>a.u0-b.u0);
  // A card over an end leaves the line no choice there.
  const walls:Placed[]=inside.flatMap(w=>{
    const middle=(w.v0+w.v1)/2,ends=[...(w.u0<from?[leg.before]:[]),...(w.u1>to?[leg.after]:[])];
    if(ends.some(v=>v>w.v0&&v<w.v1))return [];
    const fixed=ends.length?ends[0]<middle?-1:1:0;
    return [{...w,fixed,by:leg.guide((Math.max(w.u0,from)+Math.min(w.u1,to))/2)-middle}];
  });
  // Moving the guide across the flow gives every sensible way past the cards, nearest first.
  const cuts=[...new Set(walls.filter(w=>!w.fixed).map(w=>-w.by))].sort((a,b)=>Math.abs(a)-Math.abs(b)).slice(0,14);
  const shifts=[0,...cuts.flatMap(at=>[at-.5,at+.5])].sort((a,b)=>Math.abs(a)-Math.abs(b));
  const price=held?2:.12,low=Math.min(leg.before,leg.after),high=Math.max(leg.before,leg.after);
  let best:Rail[][]=[],levels:number[]=[],cost=Infinity;
  const attempt=(among:Placed[],shift:number,extra=0)=>{
    const lanes=lanesAt(leg,among,shift,taken,parallel),parts:Rail[][]=[];
    let at=from,next=Math.abs(shift)*price+extra+lanes.cramped*150;
    lanes.levels.forEach((v,k)=>{
      const go=lanes.turns[k],stop=go?.from??to;
      if(stop-at>.5)parts.push(straight({u:at,v},{u:stop,v}));
      if(!go){at=to;return;}
      const b=lanes.levels[k+1],rise=Math.abs(b-v);
      parts.push(...change({u:stop,v},{u:go.to,v:b}));at=go.to;
      // A step to the side of a few pixels reads as a wobble.
      next+=12+Math.min(8,rise/(go.to-go.from))*4+(rise>2&&rise<28&&!held?60:0);
      if(k&&!held)next+=Math.max(0,low-v,v-high)*.3;
    });
    if(!parts.length)parts.push(straight({u:from,v:lanes.levels[0]},{u:to,v:lanes.levels[0]}));
    if(!held&&leg.start===undefined)next+=Math.abs(lanes.levels[0]-leg.before)*.3;
    if(!held&&leg.end===undefined)next+=Math.abs(lanes.levels.at(-1)!-leg.after)*.3;
    if(next>=cost)return;
    const points=sample(parts);
    next+=covered(points,cards)*40;
    if(next<cost&&taken.length&&!held)next+=crowded(points,taken,cost-next);
    if(next<cost){best=parts;levels=lanes.levels;cost=next;}
  };
  for(const shift of shifts){
    if(Math.abs(shift)*price>=cost)break;
    attempt(walls,shift);
  }
  // On a crowded board the guide may lead nowhere. One level lane past everything in reach often does.
  if(cost>=150){
    const middle=(leg.before+leg.after)/2,levels=[...new Set(walls.flatMap(w=>[w.v0-loose,w.v1+loose]))].sort((x,y)=>Math.abs(x-middle)-Math.abs(y-middle));
    for(const v of [...levels.slice(0,24),Math.min(...levels),Math.max(...levels)])attempt(walls.map(w=>({...w,by:v-(w.v0+w.v1)/2})),0,40+Math.abs(v-middle)*.12);
  }
  return {parts:best,first:levels[0],last:levels.at(-1)!,cost};
}

/** The guide: one bow from end to end through the handle. */
export function guideOf(start:Point,end:Point,bend:Point){
  const h={x:(start.x+end.x)/2+bend.x,y:(start.y+end.y)/2+bend.y};
  return {handle:h,control:{x:h.x+bend.x,y:h.y+bend.y}};
}
function level(a:Rail,c:Rail,b:Rail,from:number,to:number){
  const points=Array.from({length:33},(_,i)=>{const t=from+(to-from)*i/32,s=1-t;return {u:s*s*a.u+2*s*t*c.u+t*t*b.u,v:s*s*a.v+2*s*t*c.v+t*t*b.v};});
  return (u:number)=>{
    for(let i=1;i<points.length;i++){
      const p=points[i-1],q=points[i];
      if((p.u-u)*(q.u-u)<=0&&p.u!==q.u)return p.v+(q.v-p.v)*(u-p.u)/(q.u-p.u);
    }
    return Math.abs(points[0].u-u)<Math.abs(points[32].u-u)?points[0].v:points[32].v;
  };
}

function route(a:Rail,b:Rail,cards:Wall[],taken:Other[],parallel:number,bend?:Rail):Rail[][]{
  const forward=b.u-a.u>=14,held=!!bend,left=Math.min(a.u,b.u),right=Math.max(a.u,b.u);
  const h={u:(a.u+b.u)/2+(bend?.u??0),v:(a.v+b.v)/2+(bend?.v??0)};
  if(forward&&!held){
    const plain=[a.v===b.v?straight(a,b):turn(a,b)];
    if(parallel){
      const v=(a.v+b.v)/2+(parallel%2?1:-1)*Math.ceil(parallel/2)*26,p={u:a.u+(b.u-a.u)*.4,v},q={u:b.u-(b.u-a.u)*.4,v};
      const beside=[turn(a,p),straight(p,q),turn(q,b)];
      if(!covered(sample(beside),cards))return beside;
    }else if(!covered(sample(plain),cards)&&crowded(sample(plain),taken,30)<30)return plain;
  }
  // A step right inside a frame leaves little room. A short step still reads better there than turning back.
  if(!forward&&!held&&!parallel&&b.u-a.u>=8){
    const close=change(a,b);
    if(!covered(sample(close),cards)&&crowded(sample(close),taken,30)<30)return close;
  }
  // Past the ends the handle counts only when there is a card to go round.
  const reach=Math.abs(h.v-(a.v+b.v)/2)+Math.abs(a.v-b.v)/2+80,middle=(a.v+b.v)/2;
  const own=(w:Wall)=>[a,b].some(p=>p.u>w.u0-10&&p.u<w.u1+10&&p.v>w.v0&&p.v<w.v1);
  const near=cards.filter(w=>w.v1>middle-reach&&w.v0<middle+reach&&!own(w));
  const beyond=!held?[]:h.u>right+past?near.filter(w=>w.u0>right&&(w.u0+w.u1)/2<h.u).map(w=>w.u1+5+past):
    h.u<left-past?near.filter(w=>w.u1<left&&(w.u0+w.u1)/2>h.u).map(w=>w.u0-5-past):[];
  const flip=(walls:Wall[])=>walls.map(w=>({...w,u0:-w.u1,u1:-w.u0})),back=flip(cards);
  const takenBack=taken.map(({line,box,kin}):Other=>({kin,line:line.map(p=>({u:-p.u,v:p.v})),box:{...box,u0:-box.u1,u1:-box.u0}}));
  /** A run from u to w, which may go against the flow. */
  const go=(u:number,w:number,start:number|undefined,end:number|undefined,before:number,after:number,guide:(u:number)=>number)=>{
    if(w>=u)return run({from:u,to:w,start,end,before,after,guide},cards,taken,held,parallel);
    const r=run({from:-u,to:-w,start,end,before,after,guide:x=>guide(-x)},back,takenBack,held,parallel);
    return {...r,parts:r.parts.map(p=>p.map(q=>({u:-q.u,v:q.v})))};
  };
  /** Along, round a corner, across, round a corner and along again. */
  const bendAt=(u:number,v:number,to:number,enter:number,leave:number,most:number)=>{
    const by=Math.sign(to-v)||1,r=Math.min(most,Math.abs(to-v)/2);
    const p={u:u-enter*r,v},q={u,v:v+by*r},s={u,v:to-by*r},t={u:u+leave*r,v:to};
    return {first:corner(p,{u,v},q),across:Math.abs(s.v-q.v)>.5?[straight(q,s)]:[],last:corner(s,{u,v:to},t),p,t};
  };
  const stitch=(runs:Rail[][][],edges:{u:number;enter:number;leave:number}[])=>{
    // Two corners close together share the room between them.
    const most=edges.length>1?Math.min(round,Math.abs(edges[0].u-edges[1].u)/2):round;
    const out:Rail[][]=[];
    runs.forEach((parts,i)=>{
      const list=parts.map(p=>[...p]);
      const cut=(end:'start'|'end',to:Rail)=>{
        // The straight part of a run gives way to the corner.
        const k=end==='start'?0:list.length-1,p=list[k],spare=Math.abs(p[3].u-p[0].u)-Math.abs(to.u-(end==='start'?p[0].u:p[3].u));
        if(p[0].v===p[3].v&&spare>-.5){if(spare>.5)list[k]=end==='start'?straight(to,p[3]):straight(p[0],to);else list.splice(k,1);}
        else if(end==='start')list.unshift(straight(to,p[0]));else list.push(straight(p[3],to));
      };
      const before=edges[i-1],after=edges[i];
      if(before){const v=runs[i-1].at(-1)![3].v,c=bendAt(before.u,v,parts[0][0].v,before.enter,before.leave,most);out.push(c.first,...c.across,c.last);if(list.length)cut('start',c.t);}
      if(after){const c=bendAt(after.u,parts.at(-1)![3].v,runs[i+1][0][0].v,after.enter,after.leave,most);cut('end',c.p);}
      out.push(...list);
    });
    return out;
  };
  const line=(u:number,w:number,v:number)=>[straight({u,v},{u:w,v})];
  const only=(guide:(u:number)=>number)=>{
    if(forward)return go(a.u,b.u,a.v,b.v,a.v,b.v,guide).parts;
    const u=a.u+past,w=b.u-past,r=go(u,w,undefined,undefined,a.v,b.v,guide);
    return stitch([line(a.u,u,a.v),r.parts,line(w,b.u,b.v)],[{u,enter:1,leave:-1},{u:w,enter:-1,leave:1}]);
  };
  const within=()=>{
    const u=Math.max(left,Math.min(right,h.u)),c={u:2*u-(a.u+b.u)/2,v:2*h.v-(a.v+b.v)/2};
    return only(level(a,c,b,0,1));
  };
  /** Past the ends on one side and back, round one of these places. */
  const around=(places:number[],h:Rail)=>{
    const c={u:2*h.u-(a.u+b.u)/2,v:2*h.v-(a.v+b.v)/2},far=Math.max(.05,Math.min(.95,(a.u-c.u)/(a.u-2*c.u+b.u)));
    const out=level(a,c,b,0,far),home=level(a,c,b,far,1);
    let best:Rail[][]|undefined,cost=Infinity;
    for(const u of [...new Set(places)].sort((x,y)=>Math.abs(x-h.u)-Math.abs(y-h.u)).slice(0,4)){
      let parts:Rail[][],apart:number;
      if(h.u>right){
        const one=go(a.u,u,a.v,undefined,a.v,h.v,out),w=b.u-past,two=go(u,w,undefined,undefined,h.v,b.v,home);
        apart=Math.abs(one.last-two.first);
        parts=stitch([one.parts,two.parts,line(w,b.u,b.v)],[{u,enter:1,leave:-1},{u:w,enter:-1,leave:1}]);
      }else{
        const w=a.u+past,one=go(w,u,undefined,undefined,a.v,h.v,out),two=go(u,b.u,undefined,b.v,h.v,b.v,home);
        apart=Math.abs(one.last-two.first);
        parts=stitch([line(a.u,w,a.v),one.parts,two.parts],[{u:w,enter:1,leave:-1},{u,enter:-1,leave:1}]);
      }
      // Out and back in one lane is no way round.
      const under=covered(sample(parts),cards),next=Math.abs(u-h.u);
      if(apart>=2*round&&!under&&next<cost){best=parts;cost=next;}
    }
    return best;
  };
  const usual=(beyond.length?around(beyond,h):undefined)??within();
  // Ends close together along the flow with a card right across: the only way is round that card.
  const seen=sample(usual),blocking=cards.filter(w=>covered(seen,[w]));
  if(!blocking.length)return usual;
  const outer=Math.max(right,...blocking.map(w=>w.u1+5))+past,inner=Math.min(left,...blocking.map(w=>w.u0-5))-past;
  return [outer,inner].sort((x,y)=>Math.abs(x-h.u)-Math.abs(y-h.u)).map(u=>around([u],{u,v:middle})).find(Boolean)??usual;
}

/** The point halfway along, where a label sits. */
function halfway(points:Rail[]){
  const steps=points.slice(1).map((p,i)=>Math.hypot(p.u-points[i].u,p.v-points[i].v)),total=steps.reduce((s,n)=>s+n,0);
  let left=total/2;
  for(let i=0;i<steps.length;i++){
    if(left<=steps[i]){const t=steps[i]?left/steps[i]:0,a=points[i],b=points[i+1];return {u:a.u+(b.u-a.u)*t,v:a.v+(b.v-a.v)*t};}
    left-=steps[i];
  }
  return points.at(-1)!;
}

/** Bend is how far the handle sits from the middle of the two ends, so it follows them. */
export function planBranch(start:Point,end:Point,lr:boolean,obstacles:Box[]=[],used:Used[]=[],parallel=0,bend?:Point):Branch{
  const rail=(p:Point):Rail=>lr?{u:p.x,v:p.y}:{u:p.y,v:p.x},point=(r:Rail):Point=>lr?{x:r.u,y:r.v}:{x:r.v,y:r.u};
  const a=rail(start),b=rail(end);
  const cards=obstacles.map((r):Wall=>lr?{u0:r.x,u1:r.x+r.width,v0:r.y,v1:r.y+r.height}:{u0:r.y,u1:r.y+r.height,v0:r.x,v1:r.x+r.width});
  // Lines that share an end belong together there. Only strangers keep clear of each other everywhere.
  const same=(p:Point,q:Point)=>Math.abs(p.x-q.x)<1&&Math.abs(p.y-q.y)<1;
  const others=used.length>70?[]:used.filter(o=>!same(o.start,start)||!same(o.end,end)).map((o):Other=>{const line=o.points.map(rail);return {line,box:extent(line),kin:same(o.start,start)||same(o.end,end)};});
  const parts=route(a,b,cards,others,parallel,bend&&(bend.x||bend.y)?rail(bend):undefined),points=sample(parts);
  used.push({points:points.map(point),start,end});
  const tidy=(p:Point)=>({x:Math.round(p.x*10)/10,y:Math.round(p.y*10)/10});
  const text=(p:Rail)=>{const q=tidy(point(p));return q.x+' '+q.y;};
  return {d:'M '+text(parts[0][0])+parts.map(p=>' C '+p.slice(1).map(text).join(' ')).join(''),
    mid:tidy(point(halfway(points))),sx:start.x,sy:start.y,tx:end.x,ty:end.y};
}
