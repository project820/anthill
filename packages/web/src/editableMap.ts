import {applyOps,isBrainCanvas,publicCanvasOps,type BrainPortRoute,type FlowDoc,type Op} from '@aflow/core';
import {clusterIndex} from './clusterIndex.ts';
import {boxes,measure,nodeIndex} from './diagram.ts';
import {tidy} from './islands.ts';
import type {BoardSource} from './unifiedPlan.ts';

/**
 * Turns the flow found in a user's text into ordinary nodes, groups and lines.
 * A step that owns some of the user's thoughts becomes a folder around them;
 * a step without any is a plain node. Everything else stays where it is.
 * Reading never writes: the first edit saves these operations with it.
 */
export function editableMap(doc:FlowDoc,board?:BoardSource,routes:BrainPortRoute[]=[],append=false){
  const unchanged={doc,ops:[] as Op[]};
  if(!board||!isBrainCanvas(doc)||board.older||board.detached||!board.parts.length)return unchanged;
  const maps=doc.flow.boardMaps??[],key=board.source.id,map=(board.plan??board.source).createdAt;
  if(maps.includes(key)&&(!append||maps.includes(map)))return unchanged;
  const nodes=nodeIndex(doc),root=nodes.get(board.source.targetId);
  if(!root||board.parts.some(p=>!nodes.has(p.nodeId)))return unchanged;
  const {parts}=board;
  // Outline-only actors are display labels here. Persist the canonical role used by existing maps.
  const groups=board.graph?board.groups:{...board.groups,steps:board.groups.steps.map(step=>({...step,actor:'원문 항목'}))};
  const owners=clusterIndex(board.source,groups).partOwners;
  const taken=new Set([...doc.nodes,...doc.edges].map(n=>n.id));
  const uid=(name:string)=>{let id=name;while(taken.has(id))id+='_';taken.add(id);return id;};
  const prefix='frame_'+key+'_'+maps.length+'_';

  // A thought goes to the step that owns it, together with what hangs below it.
  const ownerOf=new Map(parts.map((p,i)=>[p.nodeId,owners[i]])),inside=groups.steps.map(():string[]=>[]);
  if(!maps.includes(key))for(const n of doc.nodes){
    if(n.group||n===root||n.kind==='group'||n.pinned)continue;
    let owner=ownerOf.get(n.id),parent=n.parent;
    for(let d=0;owner===undefined&&parent&&d<64;d++){owner=ownerOf.get(parent);parent=nodes.get(parent)?.parent??null;}
    if(owner!==undefined&&owner>=0)inside[owner]?.push(n.id);
  }
  const direction=maps.length?doc.flow.layout:groups.steps.length>3?'TB':doc.flow.layout,moved=new Set(inside.flat());
  const still=[...boxes(doc)].filter(([id])=>!moved.has(id)&&!nodes.get(id)!.group).map(([,b])=>b);
  const start=direction==='LR'?{x:Math.max(...still.map(b=>b.x+b.width))+96,y:Math.min(...still.map(b=>b.y))}:
    {x:Math.min(...still.map(b=>b.x)),y:Math.max(...still.map(b=>b.y+b.height))+96};
  const order=Math.max(-1,...doc.nodes.map(n=>n.order))+1;
  const steps=groups.steps.map((step,i)=>({id:uid(prefix+i),title:step.title,role:step.actor,stageRef:{map,step:i},order:order+i,...start,
    basis:step.parts.flatMap(p=>parts[p]?[parts[p].nodeId]:[]),...(inside[i].length?{kind:'group' as const,collapsed:true}:{kind:'draft' as const})}));
  const ops:Op[]=[{op:'flow.update',set:{layout:direction,arrange:'free',boardMaps:[...new Set([...maps,key,map])]}},
    ...steps.map((node):Op=>({op:'node.add',node}))];
  const sizes=measure(doc);
  inside.forEach((ids,i)=>{
    let y=56;
    for(const id of ids){ops.push({op:'node.update',id,set:{group:steps[i].id,x:24,y}});y+=sizes.get(id)!.height+20;}
  });
  if(board.graph)groups.links.forEach(({from,to,label},link)=>{
    if(!steps[from]||!steps[to]||from===to)return;
    // Someone who already said which thought carries this line gets it drawn there.
    const end=(step:number)=>{
      const node=routes.find(r=>r.turnId===board.plan?.id&&r.step===step&&r.link===link)?.nodeId;
      return node&&inside[step].includes(node)?node:steps[step].id;
    };
    ops.push({op:'edge.add',edge:{id:uid(prefix+'wire_'+link),source:end(from),target:end(to),label,branchRef:{map,step:from,link},relation:'자유',style:{arrow:'end'}}});
  });
  // Until there is a flow, the outline of the text is the only relation to draw.
  const outline=board.graph?new Set(parts.map(p=>p.edgeId)):undefined,work=applyOps(doc,ops);
  ops.push(...tidy(work,new Set([...steps.map(s=>s.id),...moved]),outline));
  return {doc:applyOps(doc,ops),ops:board.plan?publicCanvasOps(doc,ops,[board.plan]):ops};
}
