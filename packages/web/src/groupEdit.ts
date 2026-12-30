import { ui } from './i18n.ts';
import {linkHost,linkHosts,newId,type FlowDoc,type FlowEdge,type FlowNode,type Op,type Port} from '@aflow/core';
import type {Connection} from '@xyflow/react';
import {GROUP_HEAD,boxes,edgePort,frameInset,isHidden,isInside,measure,nodeIndex,portsOf,type Box} from './diagram.ts';
import {containerOf,freePlace} from './islands.ts';

/*
 * A group is a folder. Its members keep their lines, their names and their
 * places; only the frame around them comes and goes.
 */
export type Result={ops:Op[];id?:string;error?:undefined}|{error:string};
const filled=<T extends object>(value:T)=>Object.fromEntries(Object.entries(value).filter(([,v])=>v!==undefined)) as T;
const terminal=(n:FlowNode)=>n.kind==='start'||n.kind==='end';
export const ancestors=(doc:FlowDoc,id:string)=>{const list:string[]=[];let at=nodeIndex(doc).get(id)?.group;while(at&&!list.includes(at)){list.push(at);at=nodeIndex(doc).get(at)?.group;}return list;};
/** Everything of this board in a group. What came with a linked board is not. */
export const contentsOf=(doc:FlowDoc,id:string)=>doc.nodes.filter(n=>isInside(doc,n.id,id)&&!linkHost(doc,n.id));

/** Drops anything already inside another picked group. */
export function outermost(doc:FlowDoc,ids:Iterable<string>){
  const set=new Set(ids);
  return [...set].filter(id=>nodeIndex(doc).has(id)&&!ancestors(doc,id).some(a=>set.has(a)));
}

/** A line between a node and the frame around it needs to say which face it uses once the node moves. */
function keepFaces(doc:FlowDoc,moved:ReadonlySet<string>,frames:ReadonlySet<string|null|undefined>):Op[]{
  return doc.edges.flatMap(e=>(['source','target'] as const).flatMap(end=>{
    const peer=end==='source'?e.target:e.source;
    return frames.has(e[end])&&moved.has(peer)?[{op:'edge.update' as const,id:e.id,set:{[end+'_inner']:edgePort(doc,e,end).inner}}]:[];
  }));
}

export function wrapNodes(doc:FlowDoc,picked:string[],title=ui('새 그룹')):Result{
  const ids=outermost(doc,picked).filter(id=>!terminal(nodeIndex(doc).get(id)!)),nodes=ids.map(id=>nodeIndex(doc).get(id)!);
  if(!nodes.length)return {error:picked.length?'시작과 끝은 그룹에 넣을 수 없습니다.':'묶을 노드를 먼저 선택하세요.'};
  if(nodes.some(n=>isHidden(doc,n)))return {error:'접힌 그룹을 먼저 펼치세요.'};
  const same=nodes.every(n=>containerOf(n)===containerOf(nodes[0]));
  const container=same?containerOf(nodes[0]):ancestors(doc,ids[0]).find(a=>ids.every(id=>ancestors(doc,id).includes(a)))??null;
  const rects=boxes(doc),origin=container?rects.get(container)!:{x:0,y:0},list=ids.map(id=>rects.get(id)!);
  const inset=frameInset({kind:'group'} as FlowNode,doc.flow.layout),x=Math.min(...list.map(b=>b.x))-inset.x,y=Math.min(...list.map(b=>b.y))-inset.y,id=newId('g');
  const group:Op={op:'node.add',node:{id,kind:'group',title,x:Math.round(x-origin.x),y:Math.round(y-origin.y),
    order:Math.max(-1,...doc.nodes.map(n=>n.order))+1,...(container?{group:container}:{})}};
  return {id,ops:[group,...ids.map((n,i):Op=>({op:'node.update',id:n,set:{group:id,x:Math.round(list[i].x-x),y:Math.round(list[i].y-y)}})),
    ...keepFaces(doc,new Set(ids),new Set(nodes.map(containerOf)))]};
}

export function newGroup(doc:FlowDoc,center:{x:number;y:number},container:string|null=null):{id:string;ops:Op[]}{
  const id=newId('g'),origin=container?boxes(doc).get(container)!:{x:0,y:0},size={width:240,height:GROUP_HEAD+96};
  const at=freePlace(doc,container,{x:center.x-origin.x-120,y:center.y-origin.y-GROUP_HEAD},size);
  return {id,ops:[{op:'node.add',node:{id,kind:'group',title:ui('새 그룹'),...at,order:Math.max(-1,...doc.nodes.map(n=>n.order))+1,...(container?{group:container}:{})}}]};
}

/** The deepest group under a point that could take these nodes. A folded group takes them too, like a folder. A linked board takes none: links finds it as well. */
export function groupAt(doc:FlowDoc,point:{x:number;y:number},moving:ReadonlySet<string>=new Set(),rects=boxes(doc),links=false):string|null{
  let found:string|null=null,area=Infinity;
  const inside=linkHosts(doc);
  for(const n of doc.nodes){
    if(n.kind!=='group'||n.link&&!links||inside.has(n.id)||moving.has(n.id)||isHidden(doc,n)||ancestors(doc,n.id).some(a=>moving.has(a)))continue;
    const b=rects.get(n.id)!;
    if(point.x>b.x&&point.x<b.x+b.width&&point.y>b.y&&point.y<b.y+b.height&&b.width*b.height<area){found=n.id;area=b.width*b.height;}
  }
  return found;
}

/** Puts nodes into a group, or out of every group, at the absolute places they were dropped. */
export function moveNodes(doc:FlowDoc,at:Map<string,{x:number;y:number}>,target:string|null|undefined):Op[]{
  const nodes=nodeIndex(doc),rects=boxes(doc),sizes=measure(doc),ops:Op[]=[],moved=new Set<string>();
  const folded=!!target&&!!nodes.get(target)?.collapsed;
  const leaving=new Set<string|null>();
  for(const [id,place] of at){
    const n=nodes.get(id);
    if(!n)continue;
    const from=containerOf(n),to=target===undefined||terminal(n)?from:target;
    const origin=to?rects.get(to)!:{x:0,y:0};
    const set={x:Math.round(place.x-origin.x),y:Math.round(place.y-origin.y),pinned:true};
    if(from===to){ops.push({op:'node.update',id,set});continue;}
    if(to&&folded){
      const inset=frameInset(nodes.get(to)!,doc.flow.layout),inside=doc.nodes.filter(m=>m.group===to),lr=doc.flow.layout==='LR';
      // Follow the node inside that already leads here. Otherwise join the end of the list.
      const before=doc.edges.map(e=>e.target===id?inside.find(m=>m.id===e.source):undefined).find(m=>m),size=before&&sizes.get(before.id)!;
      Object.assign(set,freePlace(doc,to,before&&size?{x:before.x+(lr?size.width+72:0),y:before.y+(lr?0:size.height+64)}:
        {x:inset.x,y:inside.length?Math.max(...inside.map(m=>m.y+sizes.get(m.id)!.height))+24:inset.y},sizes.get(id)!));
    }
    moved.add(id);leaving.add(from);leaving.add(to);
    ops.push({op:'node.update',id,set:{...set,group:to}});
  }
  return moved.size?[...ops,...keepFaces(doc,moved,leaving)]:ops;
}

/** Removes a frame and leaves its contents exactly where they are. */
export function unwrap(doc:FlowDoc,id:string):Result{
  const group=nodeIndex(doc).get(id);
  if(group?.kind!=='group')return {error:'풀 그룹을 선택하세요.'};
  if(group.link)return {error:'링크한 보드는 풀 수 없습니다. 원본을 편집하거나 링크를 빼세요.'};
  const inside=doc.nodes.filter(n=>n.group===id).sort((a,b)=>a.order-b.order),ids=new Set(inside.map(n=>n.id));
  const inner=new Map<FlowEdge,{port:string;input:boolean;node:string}>();
  const outer:FlowEdge[]=[];
  for(const e of doc.edges){
    if(e.source!==id&&e.target!==id)continue;
    const end=e.source===id?'source':'target',face=edgePort(doc,e,end),peer=end==='source'?e.target:e.source;
    if(face.inner&&ids.has(peer))inner.set(e,{port:face.id,input:end==='source',node:peer});else if(e.source!==e.target)outer.push(e);
  }
  const local=doc.edges.filter(e=>ids.has(e.source)&&ids.has(e.target));
  const first=inside.find(n=>!local.some(e=>e.target===n.id))??inside[0],last=[...inside].reverse().find(n=>!local.some(e=>e.source===n.id))??inside.at(-1);
  const ops:Op[]=[];
  // A line to the frame continues to the node inside that used it.
  for(const e of outer){
    const input=e.target===id,end=input?'target':'source',port=edgePort(doc,e,end).id;
    const peers=[...inner.values()].filter(p=>p.input===input&&p.port===port).map(p=>p.node);
    const to=peers.length?peers:first&&last?[(input?first:last).id]:[];
    to.forEach((node,i)=>{
      const set={[end]:node,[end+'_port']:null,[end+'_inner']:null};
      if(!i)ops.push({op:'edge.update',id:e.id,set});
      else ops.push({op:'edge.add',edge:filled({...e,id:newId('e'),[end]:node,[end+'_port']:undefined,[end+'_inner']:undefined})});
    });
  }
  // Writing on the group itself is content too.
  if(group.body?.trim())ops.push({op:'node.add',node:{id:newId('n'),kind:'draft',title:group.title,body:group.body,
    x:group.x,y:group.y-88,order:group.order,...(group.group?{group:group.group}:{})}});
  return {ops:[...ops,{op:'node.delete',id}]};
}

export function removeNodes(doc:FlowDoc,ids:string[]):Op[]{
  const all=new Set(ids);
  for(const id of ids)if(nodeIndex(doc).get(id)?.kind==='group')for(const n of contentsOf(doc,id))all.add(n.id);
  // The step that came with a text taken apart has nothing to carry once the text is gone, unless something was made of it.
  for(const id of ids)if(nodeIndex(doc).get(id)?.part&&!nodeIndex(doc).get(id)!.group)for(const line of doc.edges.filter(e=>e.source===id)){
    const step=nodeIndex(doc).get(line.target);
    if(step?.kind==='agent'&&step.promptResult?.source===id&&step.title===step.promptResult.title&&!step.body.trim()&&!step.files?.length&&!step.makes&&!step.skills?.length&&!step.output_schema&&doc.edges.every(e=>e.target!==step.id&&e.source!==step.id||e===line))all.add(step.id);
  }
  // Children first: deleting a frame would lift them into the container around it.
  return [...all].sort((a,b)=>ancestors(doc,b).length-ancestors(doc,a).length).map(id=>({op:'node.delete',id}));
}

// ---------------- lines ----------------

const wide=(type:unknown)=>(Array.isArray(type)?type:[type]) as string[];
function accepts(from:Port,to:Port){
  const given=from.schema?.type,wanted=to.schema?.type;
  if(!given?.length||!wanted?.length)return true;
  return wide(given).every(t=>wide(wanted).includes(t)||t==='integer'&&wide(wanted).includes('number'));
}
export type WireEnd={id:string;port?:string|null;inner?:boolean};
/** One rule for every way to draw a line. */
export function wireProblem(doc:FlowDoc,from:WireEnd,to:WireEnd,except?:string){
  const a=nodeIndex(doc).get(from.id),b=nodeIndex(doc).get(to.id);
  if(!a||!b)return '연결할 노드를 찾을 수 없습니다.';
  if(a===b)return '같은 노드에는 이을 수 없습니다.';
  if(a.kind==='end')return '끝 노드에서는 선이 나갈 수 없습니다.';
  if(b.kind==='start')return '시작 노드로는 선이 들어올 수 없습니다.';
  const out=portsOf(a,from.inner?'in':'out'),into=portsOf(b,to.inner?'out':'in');
  const p=from.port?out.find(p=>p.id===from.port):out[0],q=to.port?into.find(p=>p.id===to.port):into[0];
  if(!p||!q)return '연결점을 찾을 수 없습니다.';
  if(!accepts(p,q))return '값 형식이 서로 다릅니다.';
  if(doc.edges.some(e=>e.id!==except&&e.source===a.id&&e.target===b.id&&edgePort(doc,e,'source').id===p.id&&edgePort(doc,e,'target').id===q.id&&
    edgePort(doc,e,'source').inner===!!from.inner&&edgePort(doc,e,'target').inner===!!to.inner))return '이미 이어져 있습니다.';
}

const handle=(value:string|null|undefined)=>({inner:!!value?.startsWith('inner:'),port:value?.replace(/^inner:/,'')||undefined});
export function wireEdit(doc:FlowDoc,c:Connection,old?:Partial<Connection>&{id:string}):Result{
  const wire=old&&doc.edges.find(e=>e.id===old.id);
  if(old&&!wire)return {error:'선이 바뀌었습니다. 다시 선택하세요.'};
  // A folded card can stand in for the stored end. Only the end that was dragged changes.
  const keep=(end:'source'|'target')=>!!old&&old[end]===c[end]&&(old[end==='source'?'sourceHandle':'targetHandle']??null)===(c[end==='source'?'sourceHandle':'targetHandle']??null);
  const read=(end:'source'|'target'):WireEnd=>{
    if(wire&&keep(end)){const p=edgePort(doc,wire,end);return {id:wire[end],port:p.id,inner:p.inner};}
    const h=handle(c[end==='source'?'sourceHandle':'targetHandle']);
    const known=portsOf(nodeIndex(doc).get(c[end])??{},(end==='source')!==h.inner?'out':'in').some(p=>p.id===h.port);
    return {id:c[end],port:known?h.port:undefined,inner:h.inner};
  };
  const from=read('source'),to=read('target'),problem=wireProblem(doc,from,to,wire?.id);
  if(problem)return {error:problem};
  const declared=(end:WireEnd,out:boolean)=>{const n=nodeIndex(doc).get(end.id)!;return (out!==!!end.inner?n.outputs:n.inputs)?.length?end.port??undefined:undefined;};
  // Lines between a group and its own member are inner by nature. Write down only what differs from that.
  const face=(end:WireEnd,peer:WireEnd)=>{
    const natural=nodeIndex(doc).get(end.id)!.kind==='group'&&nodeIndex(doc).get(peer.id)!.group===end.id;
    return !!end.inner===natural?undefined:!!end.inner;
  };
  const ends={source:from.id,target:to.id,source_port:declared(from,true),target_port:declared(to,false),
    source_inner:face(from,to),target_inner:face(to,from)};
  if(wire){
    const set=Object.fromEntries(Object.entries(ends).filter(([k,v])=>wire[k as keyof FlowEdge]!==v).map(([k,v])=>[k,v??null]));
    return Object.keys(set).length?{ops:[{op:'edge.update',id:wire.id,set}],id:wire.id}:{error:'선이 그대로입니다.'};
  }
  const id=newId('e');
  return {id,ops:[{op:'edge.add',edge:filled({id,...ends})}]};
}

/** Puts a node into the middle of a line. */
export function insertBetween(doc:FlowDoc,edge:FlowEdge):{id:string;ops:Op[]}{
  const nodes=nodeIndex(doc),a=nodes.get(edge.source)!,b=nodes.get(edge.target)!,rects=boxes(doc),A=rects.get(a.id)!,B=rects.get(b.id)!;
  const shared=[...(a.kind==='group'&&edgePort(doc,edge,'source').inner?[a.id]:[]),...ancestors(doc,a.id)].find(g=>b.group===g||ancestors(doc,b.id).includes(g)||b.id===g)??null;
  const origin=shared?rects.get(shared)!:{x:0,y:0},id=newId(),size={width:176,height:64};
  const wish={x:(A.x+A.width/2+B.x+B.width/2)/2-88-origin.x,y:(A.y+A.height/2+B.y+B.height/2)/2-32-origin.y};
  const inline=b.parent===a.id&&containerOf(a)===containerOf(b)&&containerOf(a)===shared;
  const at=inline?{x:Math.round(wish.x),y:Math.round(wish.y)}:freePlace(doc,shared,wish,size);
  return {id,ops:[{op:'node.add',node:{id,kind:'draft',title:ui('새 노드'),...at,order:b.order,parent:inline?a.id:null,...(shared?{group:shared}:{})}},
    {op:'edge.update',id:edge.id,set:{target:id,target_port:null,target_inner:null,bend:null}},
    {op:'edge.add',edge:filled({id:newId('e'),source:id,target:b.id,target_port:edge.target_port,target_inner:edge.target_inner,style:edge.style})},
    ...(inline?[{op:'node.update' as const,id:b.id,set:{parent:id}}]:[])]};
}

export function openAncestors(doc:FlowDoc,id:string):Op[]{
  return ancestors(doc,id).filter(g=>nodeIndex(doc).get(g)?.collapsed).map(g=>({op:'node.update',id:g,set:{collapsed:false}}));
}
export type {Box};
