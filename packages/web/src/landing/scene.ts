import {bezier} from '../goo.ts';

/*
 * The picture behind the first screen, as numbers. A line comes in, wakes a node, parts there, runs past or through the
 * door where people sign in, and comes together again. Nothing here touches the page, so all of it can be tested.
 */
export type Pt={x:number;y:number};
export type Box={x:number;y:number;w:number;h:number};
export type NodeId='ask'|'read'|'draw'|'check';
export type Spot=Box&{id:NodeId};
/** A node, the door, or the edge of the screen. */
export type End=NodeId|'door'|null;
/** Points at even distances along a line, and the unit normals there. */
export type Line={x:Float32Array;y:Float32Array;nx:Float32Array;ny:Float32Array;step:number;length:number};
export type Wire=Line&{from:End;to:End;/** Which color of the board it takes. 0 is the quiet one. */ink:number};
export type Plan={/** The flow runs down the screen instead of across it. */down:boolean;scale:number;nodes:Spot[];wires:Wire[];door:Box};

/** The size of a card on a board. */
export const NODE={w:176,h:64};
/** How far inside a socket a line begins and ends, so no end of it shows. */
const TUCK=4;

type Knot=Pt&{/** Which way the line runs here. */dx:number;dy:number};
const dot=(a:Pt,b:Pt)=>a.x*b.x+a.y*b.y;

/** A smooth line through the knots. Each piece leaves and arrives the way its knots point, the way a wire on a board does. */
export function trace(knots:Knot[],step=3):Line{
  const fine:Pt[]=[knots[0]];
  for(let k=1;k<knots.length;k++){
    const a=knots[k-1],b=knots[k],chord={x:b.x-a.x,y:b.y-a.y},far=Math.hypot(chord.x,chord.y);
    // Half the way along, as a wire does, and a little more where the line has to climb steeply.
    const pull=(d:Knot)=>{const along=Math.max(0,dot(chord,{x:d.dx,y:d.dy}));return Math.max(Math.min(far*.5,18),along*.5+Math.sqrt(Math.max(0,far*far-along*along))*.12);};
    const p=pull(a),q=pull(b),c1={x:a.x+a.dx*p,y:a.y+a.dy*p},c2={x:b.x-b.dx*q,y:b.y-b.dy*q},count=Math.max(8,Math.ceil(far/2));
    for(let i=1;i<=count;i++){
      const t=i/count,s=1-t;
      fine.push({x:s*s*s*a.x+3*s*s*t*c1.x+3*s*t*t*c2.x+t*t*t*b.x,y:s*s*s*a.y+3*s*s*t*c1.y+3*s*t*t*c2.y+t*t*t*b.y});
    }
  }
  return even(fine,step);
}

/** The same line as points at even distances, with the normals there. */
export function even(fine:Pt[],step=3):Line{
  const run=[0];
  for(let i=1;i<fine.length;i++)run.push(run[i-1]+Math.hypot(fine[i].x-fine[i-1].x,fine[i].y-fine[i-1].y));
  const length=run[run.length-1],n=Math.max(2,Math.round(length/step)),x=new Float32Array(n+1),y=new Float32Array(n+1),nx=new Float32Array(n+1),ny=new Float32Array(n+1);
  for(let i=0,j=1;i<=n;i++){
    const s=length*i/n;
    while(j<fine.length-1&&run[j]<s)j++;
    const r=run[j]===run[j-1]?0:(s-run[j-1])/(run[j]-run[j-1]);
    x[i]=fine[j-1].x+(fine[j].x-fine[j-1].x)*r;y[i]=fine[j-1].y+(fine[j].y-fine[j-1].y)*r;
  }
  for(let i=0;i<=n;i++){
    const a=Math.max(0,i-1),b=Math.min(n,i+1),tx=x[b]-x[a],ty=y[b]-y[a],far=Math.hypot(tx,ty)||1;
    nx[i]=-ty/far;ny[i]=tx/far;
  }
  return {x,y,nx,ny,step:length/n,length};
}

const clamp=(v:number,low:number,high:number)=>Math.max(low,Math.min(Math.max(low,high),v));

/**
 * Where everything stands for a screen of this size, around the door.
 * Along the flow is u and across it v, so one set of rules serves a wide screen and a tall one.
 */
export function layout(W:number,H:number,door:Box):Plan{
  const down=door.x<346,scale=down?(W>=700?.86:W>=380?.82:.76):W>=1312?1:W>=1120?.9:.82;
  const U=down?H:W,V=down?W:H,nu=(down?NODE.h:NODE.w)*scale,nv=(down?NODE.w:NODE.h)*scale;
  const c=down?{u0:door.y,u1:door.y+door.h,v0:door.x,v1:door.x+door.w}:{u0:door.x,u1:door.x+door.w,v0:door.y,v1:door.y+door.h},mid=(c.v0+c.v1)/2;
  const at=(u:number,v:number):Pt=>down?{x:v,y:u}:{x:u,y:v};
  /** Tilted across the flow by so much. */
  const way=(tilt=0)=>{const far=Math.hypot(1,tilt),p=at(1/far,tilt/far);return {dx:p.x,dy:p.y};};
  const knot=(u:number,v:number,tilt=0):Knot=>({...at(u,v),...way(tilt)});
  const nodes:Spot[]=[],wires:Wire[]=[],place=new Map<End,{u:number;v:number}>([['door',{u:(c.u0+c.u1)/2,v:mid}]]);
  const put=(id:NodeId,u:number,v:number)=>{place.set(id,{u,v});const p=at(u-nu/2,v-nv/2);nodes.push({id,x:Math.round(p.x),y:Math.round(p.y),w:NODE.w*scale,h:NODE.h*scale});};
  const half=(id:End)=>id==='door'?(c.u1-c.u0)/2:nu/2;
  const into=(id:End,tilt=0)=>{const p=place.get(id)!;return knot(p.u-half(id)-TUCK,p.v,tilt);};
  const out=(id:End,tilt=0)=>{const p=place.get(id)!;return knot(p.u+half(id)+TUCK,p.v,tilt);};
  const wire=(from:End,to:End,ink:number,knots:Knot[])=>wires.push({from,to,ink,...trace(knots)});

  // Room beside the door for a lane on each side, and before it for the node everything starts from.
  const edge=down?14:30,lanes=c.v0>=nv+edge+(down?22:54)&&V-c.v1>=nv+edge+(down?22:54)&&c.u0>=nu+(down?150:200);
  if(lanes){
    const side=mid+(c.v1-c.v0)*(down?-.1:.1);
    put('ask',clamp(c.u0*.42,edge+nu/2+(down?40:70),c.u0-(down?70:96)-nu/2),side);
    const near=clamp(c.v0*.5,edge+nv/2+(down?0:14),c.v0-nv/2-(down?20:44)),far=V-clamp((V-c.v1)*.5,edge+nv/2,V-c.v1-nv/2-(down?20:44));
    put('check',c.u1+Math.max((U-c.u1)*.55,nu/2+(down?70:120)),mid+(c.v1-c.v0)*(down?.08:-.04));
    const ask=place.get('ask')!,last=place.get('check')!,from=ask.u+nu/2+TUCK,to=last.u-nu/2-TUCK;
    /**
     * Past a corner of the door. With room the line turns into its lane before the door, as a wire on a board does.
     * Without it the line would have to stand on end, so it passes the corner at a slant and reaches its lane beside the door.
     */
    const turn=(lane:number,start:boolean)=>{
      const side=lane<mid?-1:1,room=start?c.u0-8-from:to-c.u1-10,rise=Math.abs(lane-(start?ask.v:last.v));
      if(rise<=room*1.9)return {tight:false,u:start?c.u0-22:c.u1+(down?6:10),v:lane-side*(start?7:-5),tilt:side*(start?.16:-.2)};
      const v=side<0?Math.max(lane,c.v0-42):Math.min(lane,c.v1+42),u=start?c.u0-12:c.u1+12,slant=clamp(1.15*Math.abs(v-(start?ask.v:last.v))/Math.abs(u-(start?from:to)),.6,2.4);
      return {tight:true,u,v,tilt:side*(start?slant:-slant)};
    };
    const up=turn(near,true),low=turn(far,true),back=turn(near,false),home=turn(far,false);
    // With room it stands where the door begins, so the line to it never comes near the door.
    put('read',up.tight?up.u+Math.max(36,Math.abs(near-up.v)*.8)+TUCK+nu/2:c.u0-8+TUCK+nu/2,near);
    put('draw',Math.max(c.u0+(c.u1-c.u0)*.58,low.tight?low.u+Math.max(36,Math.abs(far-low.v)*.8)+TUCK+nu/2:0),far);
    wire(null,'ask',0,[knot(-28,ask.v+V*.17,-.4),into('ask')]);
    wire('ask','read',1,up.tight?[out('ask'),knot(up.u,up.v,up.tilt),into('read')]:[out('ask'),into('read')]);
    wire('ask','door',2,[out('ask'),into('door')]);
    wire('ask','draw',3,[out('ask'),knot(low.u,low.v,low.tilt),into('draw')]);
    wire('read','check',1,[out('read'),knot(back.u,back.v,back.tilt),into('check')]);
    wire('door','check',2,[out('door'),into('check')]);
    wire('draw','check',3,[out('draw'),knot(home.u,home.v,home.tilt),into('check')]);
    wire('check',null,0,[out('check'),knot(U+28,last.v-V*.17,-.4)]);
    return {down,scale,nodes,wires,door};
  }
  if(!down){
    // A wide and low window: one line through the door.
    const room=c.u0>=nu+150;
    if(room){put('ask',clamp(c.u0*.45,edge+nu/2+50,c.u0-70-nu/2),mid+18);put('check',c.u1+Math.max((U-c.u1)*.55,nu/2+70),mid-14);}
    const a:End=room?'ask':'door',b:End=room?'check':'door',first=place.get(a)!,last=place.get(b)!;
    wire(null,a,0,[knot(-28,first.v+V*.16,-.5),into(a)]);
    if(room){wire('ask','door',0,[out('ask'),into('door')]);wire('door','check',0,[out('door'),into('check')]);}
    wire(b,null,0,[out(b),knot(U+28,last.v-V*.14,-.45)]);
    return {down,scale,nodes,wires,door};
  }
  // A phone: everything happens above the door, and the line goes on below it.
  const top=18,gap=(c.u0-top-2*nu)/2,split=gap>=34,one=!split&&c.u0>=top+nu+40;
  if(split){
    const spread=Math.min(V*.24,nv/2+18+V*.02);
    put('ask',top+nu/2,mid-V*.07);
    put('read',top+nu+gap*.92+nu/2,mid-spread);
    put('draw',top+nu+gap*1.08+nu/2,mid+spread);
    wire(null,'ask',0,[knot(-26,place.get('ask')!.v-V*.2,.7),into('ask')]);
    wire('ask','read',1,[out('ask'),into('read')]);
    wire('ask','draw',2,[out('ask'),into('draw')]);
    wire('read','door',1,[out('read'),into('door')]);
    wire('draw','door',2,[out('draw'),into('door')]);
  }else if(one){
    put('ask',top+nu/2+(c.u0-top-nu-40)*.3,mid-V*.08);
    wire(null,'ask',0,[knot(-26,place.get('ask')!.v-V*.2,.7),into('ask')]);
    wire('ask','door',0,[out('ask'),into('door')]);
  }else wire(null,'door',0,[knot(-26,mid-V*.2,.6),into('door')]);
  const below=U-c.u1;
  if(below>=nu+92){
    put('check',c.u1+(below-nu)*.44+nu/2,mid+V*.09);
    wire('door','check',0,[out('door'),into('check')]);
    wire('check',null,0,[out('check'),knot(U+26,place.get('check')!.v-V*.22,-.6)]);
  }else wire('door',null,0,[out('door'),knot(U+26,mid+V*.2,.6)]);
  return {down,scale,nodes,wires,door};
}

/**
 * Fine lines over the whole floor. They part before the door and close again behind it, the way water passes a stone,
 * so the door stands in the flow and nothing has to be drawn behind its words.
 */
export function grain(W:number,H:number,door:Box,down:boolean,gap=46):Line[]{
  const U=down?H:W,V=down?W:H,cu=down?door.y+door.h/2:door.x+door.w/2,cv=down?door.x+door.w/2:door.y+door.h/2;
  const a=(down?door.h:door.w)*.74,b=(down?door.w:door.h)*.74,sway=Math.min(1,V/720),lines:Line[]=[];
  for(let k=-Math.ceil(V/gap);k<Math.ceil(V/gap);k++){
    const far=(k+.5)*gap/b,points:Pt[]=[];
    let y=far,seen=false;
    for(let u=-24;u<=U+24;u+=8){
      // The line of a still flow round a circle: y(1-1/(x²+y²)) stays what it was far away.
      const x=(u-cu)/a;
      for(let i=0;i<8;i++){const r=x*x+y*y,next=y-(y-y/r-far)/(1-(x*x-y*y)/(r*r));y=Math.sign(far)*Math.max(Math.abs(far),Math.abs(next));}
      const v=cv+b*y+sway*(10*Math.sin(u/U*7.2+.6)+5*Math.sin(u/U*14.5+2));
      seen||=v>-8&&v<V+8;
      points.push(down?{x:v,y:u}:{x:u,y:v});
    }
    if(seen)lines.push(even(points,6));
  }
  return lines;
}

/** Where a line of a node ends: just inside its socket. */
export function socket(plan:Plan,id:Exclude<End,null>,side:'in'|'out'):Pt{
  const box=id==='door'?plan.door:plan.nodes.find(n=>n.id===id)!,far=side==='in'?-TUCK:TUCK;
  return plan.down?{x:box.x+box.w/2,y:box.y+(side==='in'?0:box.h)+far}:{x:box.x+(side==='in'?0:box.w)+far,y:box.y+box.h/2};
}

/* ---------- time ---------- */
/** Pixels a second on the way, how long a node takes before its lines leave, and the pause between lines that leave together. */
const PACE=175,DWELL=1,STAGGER=.18;
/** How long the finished picture stands, and how long a place stays empty before the next line comes. */
const HOLD=2.6,GAP=3.4;
/** Slowly away from a socket, quickly along, and gently into the next one. */
export const glide=bezier(.5,0,.18,1);

export type Life={/** The first line arrives. */wake:number;/** Its work is done and its lines leave. */done:number;/** The last line has left it. */rest:number};
export type Score={beats:{start:number;dur:number}[];lives:Map<Exclude<End,null>,Life>;/** Every line is drawn. */end:number;/** How long after its head the end of a line follows. */lag:number;period:number;/** A moment at which the whole picture stands. */still:number};

/** When every line sets out. Lines leave a node together once all of its lines have arrived. */
export function score(plan:Plan):Score{
  const {wires}=plan,beats=wires.map(w=>({start:-1,dur:Math.min(4.2,Math.max(1.3,w.length/PACE))})),arrive=new Map<End,number[]>();
  for(let left=wires.length,pass=0;left&&pass<=wires.length;pass++)wires.forEach((w,i)=>{
    if(beats[i].start>=0)return;
    const before=wires.flatMap((v,k)=>v.to===w.from&&w.from?[beats[k]]:[]);
    if(before.some(b=>b.start<0))return;
    const rank=wires.filter((v,k)=>k<i&&v.from===w.from).length;
    beats[i].start=w.from?Math.max(...before.map(b=>b.start+b.dur))+DWELL+rank*STAGGER:0;
    if(w.to)arrive.set(w.to,[...arrive.get(w.to)??[],beats[i].start+beats[i].dur]);
    left--;
  });
  const end=Math.max(...beats.map(b=>b.start+b.dur)),lag=end+HOLD,lives:Score['lives']=new Map();
  for(const [id,times] of arrive){
    const done=Math.max(...times)+DWELL,leave=wires.flatMap((w,i)=>w.from===id?[beats[i].start]:[]);
    lives.set(id as Exclude<End,null>,{wake:Math.min(...times)-.2,done,rest:lag+(leave.length?Math.min(...leave):done)});
  }
  return {beats,lives,end,lag,period:lag+GAP,still:end+HOLD/2};
}

/** How much of a line shows at a time within one round: from where to where, as parts of its length. */
export function reach(score:Score,wire:number,t:number):[from:number,to:number]{
  const {start,dur}=score.beats[wire];
  return [glide((t-score.lag-start)/dur),glide((t-start)/dur)];
}
/** The rounds that show at a moment since the start: the one under way, and the one before it that is still leaving. */
export function rounds(score:Score,time:number):number[]{
  const t=time%score.period;
  return time>=score.period?[t,t+score.period]:[t];
}
/** Whether a node sleeps, works, or is done. */
export function mood(score:Score,id:Exclude<End,null>,times:number[]):''|'on'|'done'{
  const life=score.lives.get(id);
  if(!life)return '';
  return times.some(t=>t>=life.done&&t<life.rest)?'done':times.some(t=>t>=life.wake&&t<life.done)?'on':'';
}
