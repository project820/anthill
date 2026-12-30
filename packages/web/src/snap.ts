import type {Box} from '@aflow/core';

/*
 * Where a card in hand settles. It lines up with the cards around it, edge to edge or middle to middle,
 * and keeps the same distance as they keep from each other. Nothing else on the board moves.
 */
/** line: how far below its top the lines of this card run, where that is not its middle. */
export type Stop=Box&{line?:number};
export type Mark={x1:number;y1:number;x2:number;y2:number};
export type Snap={dx:number;dy:number;/** Shared edges and middles. */lines:Mark[];/** Equal distances. */gaps:Mark[]};
type Axis='x'|'y';

const other={x:'y',y:'x'} as const,long={x:'width',y:'height'} as const;
const start=(b:Box,a:Axis)=>b[a],end=(b:Box,a:Axis)=>b[a]+b[long[a]];
const apart=(a:Box,b:Box,axis:Axis)=>Math.max(start(a,axis)-end(b,axis),start(b,axis)-end(a,axis),0);
const shifted=(b:Stop,axis:Axis,by:number):Stop=>({...b,[axis]:b[axis]+by});
/** Middles first, then edges. */
function anchors(b:Stop,axis:Axis){
  const list=[{kind:'middle',at:b[axis]+b[long[axis]]/2},{kind:'start',at:start(b,axis)},{kind:'end',at:end(b,axis)}];
  if(axis==='y')list.unshift({kind:'line',at:b.y+(b.line??b.height/2)});
  return list;
}
const meets=(a:Stop,b:Stop,axis:Axis)=>{const theirs=anchors(b,axis);return anchors(a,axis).map((p,i)=>({kind:p.kind,at:theirs[i].at,by:theirs[i].at-p.at}));};

/** The cards before and after this one in its row, and the distances the row already keeps. */
function rowOf(box:Stop,others:Stop[],axis:Axis,slack:number){
  const across=other[axis],row=others.filter(o=>start(o,across)<end(box,across)&&start(box,across)<end(o,across)).sort((a,b)=>start(a,axis)-start(b,axis));
  const middle=(b:Box)=>start(b,axis)+b[long[axis]]/2;
  const before=row.filter(o=>end(o,axis)<=start(box,axis)+slack&&middle(o)<middle(box)).sort((a,b)=>end(b,axis)-end(a,axis))[0];
  const after=row.filter(o=>start(o,axis)>=end(box,axis)-slack&&middle(o)>middle(box))[0];
  const pairs:{a:Stop;b:Stop;gap:number}[]=[];
  row.forEach((b,i)=>{
    const a=row.slice(0,i).filter(o=>end(o,axis)<=start(b,axis)).sort((p,q)=>end(q,axis)-end(p,axis))[0];
    if(a&&!(a===before&&b===after)&&start(b,axis)>end(a,axis))pairs.push({a,b,gap:start(b,axis)-end(a,axis)});
  });
  return {before,after,pairs};
}

export function snapTo(box:Stop,others:Stop[],reach:number,/** What the board itself leaves between two cards. */step:{x:number;y:number}):Snap{
  function align(axis:Axis){
    let best:{by:number;score:number}|undefined;
    for(const o of others){
      const far=Math.min(2,Math.hypot(apart(box,o,'x'),apart(box,o,'y'))/300);
      for(const {kind,by} of meets(box,o,axis)){
        const score=Math.abs(by)+far+(kind==='start'||kind==='end'?1.5:0);
        if(Math.abs(by)<=reach&&(!best||score<best.score))best={by,score};
      }
    }
    return best;
  }
  function space(axis:Axis,box:Stop){
    const {before,after,pairs}=rowOf(box,others,axis,reach),tries:number[]=[];
    const known=[...new Set([...pairs.map(p=>p.gap),step[axis]])];
    if(before&&after&&start(after,axis)-end(before,axis)-box[long[axis]]>=8)tries.push((end(before,axis)+start(after,axis)-start(box,axis)-end(box,axis))/2);
    if(before)tries.push(...known.map(gap=>end(before,axis)+gap-start(box,axis)));
    if(after)tries.push(...known.map(gap=>start(after,axis)-gap-end(box,axis)));
    const by=tries.filter(by=>Math.abs(by)<=reach).sort((a,b)=>Math.abs(a)-Math.abs(b))[0];
    return by===undefined?undefined:{by,score:Math.abs(by)+.5};
  }
  const ax=align('x'),ay=align('y');
  const pick=(a?:{by:number;score:number},b?:{by:number;score:number})=>!a||b&&b.score<a.score?b?.by:a.by;
  const x=pick(ax,space('x',shifted(box,'y',ay?.by??0))),y=pick(ay,space('y',shifted(box,'x',ax?.by??0)));
  const dx=x===undefined?0:Math.round(box.x+x)-box.x,dy=y===undefined?0:Math.round(box.y+y)-box.y,now={...box,x:box.x+dx,y:box.y+dy};
  return {dx,dy,lines:[...x===undefined?[]:linesOf(now,others,'x'),...y===undefined?[]:linesOf(now,others,'y')],
    gaps:[...x===undefined?[]:gapsOf(now,others,'x',step.x),...y===undefined?[]:gapsOf(now,others,'y',step.y)]};
}

const mark=(axis:Axis,at:number,from:number,to:number):Mark=>axis==='x'?{x1:at,x2:at,y1:from,y2:to}:{y1:at,y2:at,x1:from,x2:to};
function linesOf(box:Stop,others:Stop[],axis:Axis){
  const found=new Map<number,[number,number]>(),across=other[axis];
  for(const o of others){
    const met=meets(box,o,axis).filter(m=>Math.abs(m.by)<.75);
    // Two cards of one size share three lines. The middle says it all.
    for(const {at} of met.some(m=>m.kind==='line'||m.kind==='middle')?met.slice(0,1):met){
      const key=[...found.keys()].find(k=>Math.abs(k-at)<.75)??at,seen=found.get(key)??[start(box,across),end(box,across)];
      found.set(key,[Math.min(seen[0],start(o,across)),Math.max(seen[1],end(o,across))]);
    }
  }
  return [...found].map(([at,[from,to]])=>mark(axis,at,from,to));
}
function gapsOf(box:Stop,others:Stop[],axis:Axis,step:number){
  const {before,after,pairs}=rowOf(box,others,axis,0),across=other[axis],out:Mark[]=[];
  const show=(a:Box,b:Box)=>{const at=(Math.max(start(a,across),start(b,across))+Math.min(end(a,across),end(b,across)))/2;out.push(mark(across,at,end(a,axis),start(b,axis)));};
  const same=(a:number,b:number)=>Math.abs(a-b)<1.25,left=before&&start(box,axis)-end(before,axis),right=after&&start(after,axis)-end(box,axis);
  for(const [mine,peer,opposite] of [[left,before,right],[right,after,left]] as const){
    if(mine===undefined||!peer)continue;
    const like=pairs.filter(p=>same(p.gap,mine));
    if(!like.length&&!same(mine,step)&&!(opposite!==undefined&&same(mine,opposite)))continue;
    if(peer===before)show(peer,box);else show(box,peer);
    for(const {a,b} of like)show(a,b);
  }
  return out.filter((m,i)=>out.findIndex(o=>o.x1===m.x1&&o.y1===m.y1&&o.x2===m.x2&&o.y2===m.y2)===i);
}
/** One box around everything in hand. */
export function around(list:Stop[]):Stop{
  if(list.length===1)return list[0];
  const x=Math.min(...list.map(b=>b.x)),y=Math.min(...list.map(b=>b.y));
  return {x,y,width:Math.max(...list.map(b=>b.x+b.width))-x,height:Math.max(...list.map(b=>b.y+b.height))-y};
}
