import type {RecapEntry} from '@aflow/core';
import {graphlib,layout} from '@dagrejs/dagre';

// The plot is independent of scrollbars. CSS fills unused space inside the scrollport.
export function storyViewport(plot:{w:number;h:number}, graph:{width:number;height:number}, zoom?:number) {
  const fit=Math.min(1.2,Math.max(1,plot.w-2)/graph.width,Math.max(1,plot.h-2)/graph.height);
  const scale=zoom ?? Math.max(.72,fit);
  return {scale,fit,width:Math.ceil(graph.width*scale),height:Math.ceil(graph.height*scale)};
}

export function storySelection(records:RecapEntry[], selected:string|null, session:string|null) {
  const visible=session?records.filter(r=>r.sessions.includes(session)):records;
  return visible.find(r=>r.id===selected) ?? visible.findLast(r=>r.state!=='done') ?? visible.at(-1);
}

// Explore ancestors and successors separately. Following both in one pass would also select siblings.
export function storyPath(records:RecapEntry[], selected:string) {
  const up=new Map(records.map(r=>[r.id,r.related]));
  const down=new Map<string,string[]>();
  for (const r of records) for (const parent of r.related) {
    if (!down.has(parent)) down.set(parent,[]);
    down.get(parent)!.push(r.id);
  }
  const result=new Set<string>();
  for(const graph of [up,down]){
    const seen=new Set<string>();
    const stack=[selected];
    while(stack.length){
      const id=stack.pop()!;
      if(seen.has(id)) continue;
      seen.add(id); result.add(id);
      stack.push(...graph.get(id)??[]);
    }
  }
  return result;
}

type Point={x:number;y:number};
function smooth([a,...rest]:Point[]){
  let path='M'+a.x+','+a.y;
  for(let i=0;i<rest.length-1;i++){
    const b=rest[i],c=rest[i+1];
    path+=' Q'+b.x+','+b.y+' '+(b.x+c.x)/2+','+(b.y+c.y)/2;
  }
  const end=rest.at(-1)!;
  return path+' L'+end.x+','+end.y;
}

export function storyLayout(records:RecapEntry[], vertical=false){
  const nodeWidth=218,nodeHeight=132;
  // A straight prelude above the first fork can share one column on wide screens.
  const roots=records.filter(r=>!r.related.length);
  const lead:RecapEntry[]=[];
  if (!vertical && roots.length===1) {
    let cursor=roots[0];
    while(lead.length<2) {
      const children=records.filter(r=>r.related.includes(cursor.id));
      if (children.length!==1 || children[0].related.length!==1) break;
      lead.push(cursor);
      cursor=children[0];
    }
    if (records.length<5) lead.length=0;
  }
  const prefix=new Set(lead.map(n=>n.id));
  const graph=new graphlib.Graph();
  graph.setGraph({rankdir:vertical?'TB':'LR',ranksep:vertical?46:60,nodesep:vertical?28:40,marginx:34,marginy:28});
  for (const r of records) if(!prefix.has(r.id)) graph.setNode(r.id,{width:nodeWidth,height:nodeHeight});
  for (const r of records) for (const parent of r.related) if(graph.hasNode(parent)) graph.setEdge(parent,r.id,{});
  if (records.length) layout(graph);
  const start=lead.length?records.find(n=>n.related.includes(lead.at(-1)!.id)):undefined;
  const stride=nodeHeight+42;
  const shift=start?Math.max(0,lead.length*stride+nodeHeight/2+26-graph.node(start.id).y):0;
  const nodes=records.map((item,index)=>{
    if(prefix.has(item.id) && start) {
      const a=graph.node(start.id);
      return {item,index,x:a.x-nodeWidth/2,y:a.y+shift-nodeHeight/2-(lead.length-lead.indexOf(item))*stride};
    }
    const {x,y}=graph.node(item.id);
    return {item,index,x:x-nodeWidth/2,y:y-nodeHeight/2+(item===start ? shift : 0)};
  });
  // Centre the branches beside the opening sequence without moving the opening nodes.
  const branchShift=start?Math.max(0,(stride*lead.length+nodeHeight+52-Number(graph.graph().height))/2):0;
  for (const n of nodes) if(n.item!==start && !prefix.has(n.item.id)) n.y+=branchShift;
  const links=graph.edges().map(edge=>{
    const points=graph.edge(edge).points.map((p:Point)=>({...p,y:p.y+branchShift}));
    const a=points[0], b=points.at(-1)!;
    if (edge.v===start?.id && points.length===3) {
      const y=graph.node(edge.v).y+shift;
      const endY=graph.node(edge.w).y+branchShift;
      return {from:edge.v,to:edge.w,d:`M${a.x} ${y} C${a.x+40} ${y} ${b.x-40} ${endY} ${b.x} ${endY}`};
    }
    if(edge.v===start?.id) a.y+=shift-branchShift;
    return {from:edge.v,to:edge.w,d:smooth(points)};
  });
  for(const parent of lead){
    const child=nodes.find(n=>n.item.related.includes(parent.id))!;
    links.push({from:parent.id,to:child.item.id,d:'M'+(child.x+nodeWidth/2)+','+(child.y-42)+' v42'});
  }
  return {nodeWidth,nodeHeight,nodes,links,width:Number(graph.graph().width)||1,height:nodes.reduce((max,n)=>Math.max(max,n.y+nodeHeight+28),1)};
}
