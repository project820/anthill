import type {Viewport} from '@xyflow/react';
import type {BrainTurn,FlowNode,Point} from '@aflow/core';
import type {Box} from './diagram.ts';

export const adoptionMs=390;
export const easeAdoption=(t:number)=>t*t*(3-2*t);
export type Adoption={
  idea:string; parent:string; title:string; rev:number; origin?:Box;
  node?:string; previous:string; turn:string;
};

// WebSocket edits can arrive before the HTTP reply. Only animate a new child
// from the local action, never infer a selection from a title alone.
export function adoptionOrigin(m:Adoption|undefined,item:FlowNode,rev:number,final:Box,relative:{x:number;y:number}){
  if(!m?.origin||m.rev+1!==rev||item.parent!==m.parent||item.title!==m.title||
    (m.node&&m.node!==item.id))return;
  return {x:m.origin.x+(m.origin.width-final.width)/2-final.x+relative.x,
    y:m.origin.y+(m.origin.height-final.height)/2-final.y+relative.y};
}

export function continuation(turns:BrainTurn[],node?:FlowNode){
  if(!node||!node.parent)return;
  return turns.findLast(t=>t.targetId===node.parent&&t.status==='done'&&!t.manual&&
    t.ideas.some(c=>c.status==='adopted'&&c.nodeId===node.id));
}

export function mayFollow(m:Adoption,selection:Point|null,visible:boolean){
  return visible&&selection?.type==='node'&&selection.id===m.previous;
}

export function adoptionViewport(box:Box,view:Viewport,width:number,height:number,tools:number,others:Box[]=[]){
  // Keep the chosen node central; allow a small offset on short/narrow screens for readable cards.
  const available=Math.max(72,height-60-tools);
  const cx=box.x+box.width/2,cy=box.y+box.height/2;
  const left=Math.min(box.x,...others.map(n=>n.x)),right=Math.max(box.x+box.width,...others.map(n=>n.x+n.width));
  const top=Math.min(box.y,...others.map(n=>n.y)),bottom=Math.max(box.y+box.height,...others.map(n=>n.y+n.height));
  const centered=Math.min((width-32)/(2*Math.max(right-cx,cx-left)),available/(2*Math.max(cy-top,bottom-cy)));
  const zoom=Math.max(.2,Math.min(view.zoom,Math.max(.76,centered),
    Math.max(.65,Math.min((width-32)/(right-left),available/(bottom-top))),
    (width-36)/box.width,available/box.height));
  const x=width/2-cx*zoom,y=60+available/2-cy*zoom;
  return {zoom,
    x:(right-left)*zoom>width-32?x:Math.max(16-left*zoom,Math.min(width-16-right*zoom,x)),
    y:(bottom-top)*zoom>available?y:Math.max(60-top*zoom,Math.min(height-tools-bottom*zoom,y))};
}

export function between(from:Box,to:Box,k:number){
  const a=easeAdoption(Math.max(0,Math.min(1,k)));
  return {...to,x:from.x+(to.x-from.x)*a,y:from.y+(to.y-from.y)*a};
}
