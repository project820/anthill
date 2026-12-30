import {edgePort} from './boardLayout.ts';
import {nodeIndex} from './hidden.ts';
import {frameInset,isNamed,measure} from './nodeSize.ts';
import {applyOps} from './ops.ts';
import type {FlowDoc,FlowEdge,FlowNode,Op,Port} from './types.ts';
import {tidy,type Ignored} from './islands.ts';

/*
 * Boards made before groups became folders kept three separate things for one
 * connection: a port card, an owner on that card and sometimes a line. Read
 * such a board as plain nodes, groups and lines. The result is shown right
 * away and saved together with the next edit.
 */
const states=[['assignee',undefined],['candidate','dashed'],['reference','dotted']] as const;

/** Lines for owners recorded on a port, when the owner sits in the same group. */
export function ownerLines(doc:FlowDoc,group:FlowNode):Op[]{
  const ops:Op[]=[];
  for(const side of ['inputs','outputs'] as const){
    const input=side==='inputs',ports=group[side]??[];
    const next=ports.map((port):Port=>{
      const found=states.find(([key])=>port[key]&&nodeIndex(doc).get(port[key]!)?.group===group.id);
      if(!found)return port;
      const [key,pattern]=found,node=port[key]!,rest={...port};
      delete rest.assignee;delete rest.candidate;delete rest.reference;
      const drawn=doc.edges.some(e=>(input?e.source===group.id&&e.target===node:e.target===group.id&&e.source===node)&&
        edgePort(doc,e,input?'source':'target').id===port.id);
      const id='owner_'+group.id+'_'+side+'_'+port.id;
      if(!drawn&&!doc.edges.some(e=>e.id===id))ops.push({op:'edge.add',edge:{id,...(input?
        {source:group.id,source_port:port.id,source_inner:true,target:node}:{source:node,target:group.id,target_port:port.id,target_inner:true}),
        ...(pattern?{style:{pattern}}:{})}});
      return rest;
    });
    if(next.some((p,i)=>p!==ports[i]))ops.push({op:'node.update',id:group.id,set:{[side]:next}});
  }
  return ops;
}

/** A generated port only repeated the name of its line. Let the line reach the owner, or the group itself. */
function dropLinkPorts(doc:FlowDoc,group:FlowNode):Op[]{
  const ops:Op[]=[];
  for(const side of ['inputs','outputs'] as const){
    const list=group[side]??[],end=side==='inputs'?'target':'source';
    const kept=list.filter(port=>{
      if(!/^link_\d+$/.test(port.id))return true;
      const at=(inner:boolean)=>doc.edges.filter(e=>(['source','target'] as const).some(k=>e[k]===group.id&&
        (k===end)!==inner&&edgePort(doc,e,k).id===port.id&&edgePort(doc,e,k).inner===inner));
      const lines=at(false);
      if(at(true).length||isNamed(port)&&lines.some(e=>e.label!==port.label)||!lines.length&&(port.assignee||isNamed(port)))return true;
      const owner=port.assignee&&nodeIndex(doc).get(port.assignee)?.group===group.id?port.assignee:undefined;
      for(const e of lines)ops.push({op:'edge.update',id:e.id,set:{...(owner?{[end]:owner}:{}),[end+'_port']:null,[end+'_inner']:null}});
      return false;
    });
    if(kept.length<list.length)ops.push({op:'node.update',id:group.id,set:{[side]:kept.length?kept:null}});
  }
  return ops;
}

export const olderGroups=(doc:FlowDoc)=>doc.flow.mode==='concept'&&doc.flow.arrange!=='free'&&doc.nodes.some(n=>n.kind==='group');

export function readLegacyGroups(doc:FlowDoc,ignored?:Ignored):Op[]{
  if(!olderGroups(doc))return [];
  let work=doc;
  const ops:Op[]=[],run=(list:Op[])=>{if(list.length){work=applyOps(work,list);ops.push(...list);}};
  run([{op:'flow.update',set:{arrange:'free'}}]);
  for(const {id} of doc.nodes.filter(n=>n.kind==='group')){
    const topic=nodeIndex(work).get(id)!.stageRef?.topic,members=work.nodes.filter(n=>n.group===id);
    // A frame that only held the opening topic adds nothing.
    if(topic&&members.every(n=>n.id===topic)&&!work.edges.some(e=>e.source===id||e.target===id)){run([{op:'node.delete',id}]);continue;}
    run(dropLinkPorts(work,nodeIndex(work).get(id)!));
    run(ownerLines(work,nodeIndex(work).get(id)!));
    // Ports that were only placeholders give way to the frame itself. Where a plain inner line only said which
    // node a port leads to, the outer line goes straight to that node. Anything with words of its own stays.
    const group=nodeIndex(work).get(id)!;
    for(const side of ['inputs','outputs'] as const){
      const list=group[side];
      if(!list?.length||list.some(p=>isNamed(p)))continue;
      const gone=new Set(list.map(p=>p.id)),input=side==='inputs';
      const lines=work.edges.filter(e=>(['source','target'] as const).some(end=>e[end]===id&&gone.has(edgePort(work,e,end).id)&&
        ((end==='source')===edgePort(work,e,end).inner)===input));
      const outEnd=input?'target':'source',inEnd=input?'source':'target';
      const portLines=(port:string,inner:boolean)=>lines.filter(e=>e[inner?inEnd:outEnd]===id&&edgePort(work,e,inner?inEnd:outEnd).inner===inner&&edgePort(work,e,inner?inEnd:outEnd).id===port);
      run([...gone].flatMap((port):Op[]=>{
        const outer=portLines(port,false),inner=portLines(port,true),only=inner.length===1?inner[0]:undefined;
        const bare=(e:FlowEdge)=>!e.label&&!e.description&&!e.when&&!e.style&&!e.type&&!e.branchRef;
        const plain=only&&outer.length&&bare(only);
        const near=only?.[outEnd],nearPort=only?.[(outEnd+'_port') as 'source_port'];
        return [
          ...outer.map((e):Op=>({op:'edge.update',id:e.id,set:plain?{[outEnd]:near,[outEnd+'_port']:nearPort??null,[outEnd+'_inner']:null}:{[outEnd+'_port']:null}})),
          // An owner noted on a port that nothing reached says no more than being in the group does.
          ...inner.map((e):Op=>plain||!outer.length&&bare(e)&&e.id.startsWith('owner_')?{op:'edge.delete',id:e.id}:{op:'edge.update',id:e.id,set:{[inEnd+'_port']:null}}),
        ];
      }));
      run([{op:'node.update',id,set:{[side]:null}}]);
    }
  }
  // Members used to be stacked and spread out on screen. Give them real places.
  const groups=work.nodes.filter(n=>n.kind==='group');
  const depth=(n:FlowNode)=>{let d=0,at=n.group;while(at&&d<64){d++;at=nodeIndex(work).get(at)?.group;}return d;};
  for(const group of groups.sort((a,b)=>depth(b)-depth(a))){
    const members=work.nodes.filter(n=>n.group===group.id);
    if(!members.length)continue;
    const inset=frameInset(nodeIndex(work).get(group.id)!,work.flow.layout);
    let y=inset.y;
    const sizes=measure(work);
    run(members.sort((a,b)=>a.y-b.y||a.order-b.order).map(n=>{const at=y;y+=sizes.get(n.id)!.height+20;return {op:'node.update',id:n.id,set:{x:inset.x,y:at,pinned:false}};}));
    const ids=new Set(members.map(n=>n.id));
    // Keep the frame's corner: only the inside is new.
    const inside=tidy(work,ids,ignored).filter(o=>o.op==='node.update'&&ids.has(o.id));
    run(inside);
    const placed=work.nodes.filter(n=>n.group===group.id),dx=inset.x-Math.min(...placed.map(n=>n.x)),dy=inset.y-Math.min(...placed.map(n=>n.y));
    if(dx||dy)run(placed.map(n=>({op:'node.update',id:n.id,set:{x:n.x+dx,y:n.y+dy}})));
  }
  // A step that never held anything is just a node.
  run(work.nodes.filter(n=>n.kind==='group'&&n.stageRef&&!n.inputs?.length&&!n.outputs?.length&&!work.nodes.some(m=>m.group===n.id))
    .map(n=>({op:'node.update',id:n.id,set:{kind:'draft',collapsed:null}})));
  // Frames are a third of their old size, so the old gaps mean nothing. Draw the flow afresh once.
  if(work.nodes.some(n=>!n.group&&n.kind==='group'))run(tidy(work,new Set(work.nodes.filter(n=>!n.group).map(n=>n.id)),ignored));
  return ops;
}
