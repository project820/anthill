import {treeOf,treePositions,type Box} from './boardLayout.ts';
import {nodeIndex} from './hidden.ts';
import {GROUP_HEAD,frameInset,lineOf,measure,portsOf,tightInset} from './nodeSize.ts';
import {applyOps} from './ops.ts';
import type {FlowDoc,FlowEdge,FlowNode,Op} from './types.ts';
import {graphLayout} from './brainGraph.ts';

/*
 * How nodes get their places on every board.
 *
 * - Stored coordinates are what the canvas shows. Lines never move anything.
 * - A child follows its parent: Tab and Enter build a branch that stays even.
 * - A node the user dropped somewhere is pinned. It keeps that place, and its
 *   own branch grows from there.
 * - Other branches move only when a growing one runs into them, as a whole.
 * - A fixed node (the pin icon) never moves by itself. Others go around it. It
 *   travels only with the group it is in.
 */
type XY={x:number;y:number};
type Size={width:number;height:number};
type Sizes=Map<string,Size>;
export type Ignored=ReadonlySet<string>;

const gap=24,tolerance=2;
export const containerOf=(n:FlowNode)=>n.group??null;
const hits=(a:Box,b:Box,by=0)=>a.x<b.x+b.width+by&&b.x<a.x+a.width+by&&a.y<b.y+b.height+by&&b.y<a.y+a.height+by;

/** Parent links inside one container. A hint without a drawn line is not a relation. */
export function branchesOf(doc:FlowDoc,group:string|null,ignored?:Ignored){
  const members=doc.nodes.filter(n=>containerOf(n)===group).sort((a,b)=>a.order-b.order);
  const ids=new Set(members.map(n=>n.id)),links=new Map<string,FlowEdge>();
  for(const e of doc.edges){
    const key=e.source+'\n'+e.target;
    if(ids.has(e.source)&&ids.has(e.target)&&!ignored?.has(e.id)&&!links.has(key))links.set(key,e);
  }
  const parent=new Map<string,string|null>();
  for(const n of members)parent.set(n.id,n.parent&&n.parent!==n.id&&links.has(n.parent+'\n'+n.id)?n.parent:null);
  const safe=new Set<string>();
  for(const n of members){
    const path=new Set<string>();
    for(let at:string|null=n.id;at&&!safe.has(at);at=parent.get(at)??null){
      if(path.has(at)){parent.set(at,null);break;}
      path.add(at);
    }
    path.forEach(id=>safe.add(id));
  }
  const children=new Map<string,string[]>();
  for(const n of members){const p=parent.get(n.id);if(p)(children.get(p)??children.set(p,[]).get(p)!).push(n.id);}
  return {members,parent,children,links};
}
type Branches=ReturnType<typeof branchesOf>;

const settledByHand=(n:FlowNode)=>!!n.pinned||!!n.fixed;
const isAnchor=(doc:FlowDoc,b:Branches,id:string)=>!b.parent.get(id)||settledByHand(nodeIndex(doc).get(id)!);
function anchorOf(doc:FlowDoc,b:Branches,id:string){
  let at=id;
  while(!isAnchor(doc,b,at))at=b.parent.get(at)!;
  return at;
}
/** An anchored node and everything below it that nobody placed by hand. */
function blockOf(doc:FlowDoc,b:Branches,anchor:string){
  const ids=[anchor];
  for(let i=0;i<ids.length;i++)for(const c of b.children.get(ids[i])??[])if(!settledByHand(nodeIndex(doc).get(c)!))ids.push(c);
  return ids;
}

/** The nodes that come along when these are moved. */
export function followers(doc:FlowDoc,ids:string[],ignored?:Ignored):Set<string>{
  const held=new Set(ids),out=new Set<string>(),known=new Map<string|null,Branches>();
  for(const id of ids){
    const n=nodeIndex(doc).get(id);
    if(!n)continue;
    const group=containerOf(n),b=known.get(group)??branchesOf(doc,group,ignored);
    known.set(group,b);
    for(const other of blockOf(doc,b,id))if(!held.has(other))out.add(other);
  }
  return out;
}

/** Even places for one block. A child that was moved away keeps its slot, so its siblings stay put. */
function evenPlaces(doc:FlowDoc,b:Branches,anchor:string,sizes:Sizes,byMiddle=false):Map<string,XY>{
  const block=blockOf(doc,b,anchor),nodes=nodeIndex(doc);
  if(block.length===1)return new Map([[anchor,nodes.get(anchor)!]]);
  const inside=new Set(block),slots=block.flatMap(id=>(b.children.get(id)??[]).filter(c=>!inside.has(c)));
  const list=[...block,...slots];
  const at=treePositions({...doc,nodes:list.map(id=>({...nodes.get(id)!,group:undefined,parent:id===anchor?null:b.parent.get(id)!})),
    edges:list.filter(id=>id!==anchor).map(id=>b.links.get(b.parent.get(id)+'\n'+id)!)},null,sizes,doc.flow.layout,byMiddle);
  const from=at.get(anchor)!,to=nodes.get(anchor)!;
  return new Map(block.map(id=>{const p=at.get(id)!;return [id,{x:p.x+to.x-from.x,y:p.y+to.y-from.y}];}));
}

function moves(doc:FlowDoc,at:Iterable<readonly [string,XY]>):Op[]{
  const nodes=nodeIndex(doc);
  return [...at].flatMap(([id,p])=>{
    const n=nodes.get(id)!,x=Math.round(p.x),y=Math.round(p.y);
    return n.x===x&&n.y===y?[]:[{op:'node.update' as const,id,set:{x,y}}];
  });
}
const boxesOf=(doc:FlowDoc,ids:string[],sizes:Sizes):Box[]=>ids.map(id=>{const n=nodeIndex(doc).get(id)!;return {x:n.x,y:n.y,...sizes.get(id)!};});

/** The smallest shift along one axis that clears every obstacle. */
function clearance(moving:Box[],still:Box[],axis:'x'|'y',onwards=false){
  const size=axis==='x'?'width':'height';
  const free=(by:number)=>!moving.some(m=>still.some(s=>hits({...m,[axis]:m[axis]+by},s,gap-1)));
  if(free(0))return 0;
  return moving.flatMap(m=>still.flatMap(s=>[s[axis]+s[size]+gap-m[axis],s[axis]-gap-m[size]-m[axis]]))
    .filter(by=>!onwards||by>0).sort((a,b)=>Math.abs(a)-Math.abs(b)).find(free);
}

/** A free place near a wish. It slides across the flow, so the node stays level with what it belongs to. */
export function freePlace(doc:FlowDoc,group:string|null,wish:XY,size:Size,skip?:ReadonlySet<string>,sizes=measure(doc)):XY{
  const still=boxesOf(doc,doc.nodes.filter(n=>containerOf(n)===group&&!skip?.has(n.id)).map(n=>n.id),sizes);
  const across=doc.flow.layout==='LR'?'y':'x',by=clearance([{...wish,...size}],still,across,true)??0;
  return {x:Math.round(wish.x+(across==='x'?by:0)),y:Math.round(wish.y+(across==='y'?by:0))};
}

/** Moves the blocks a grown block ran into. Something that already lay on top before the edit is left alone. */
function makeWay(doc:FlowDoc,group:string|null,mine:string[],sizes:Sizes,before:FlowDoc,sizesBefore:Sizes,ignored?:Ignored):{ops:Op[];moved:NonNullable<FlowNode['room']>}{
  const b=branchesOf(doc,group,ignored),was=nodeIndex(before),settled=new Set(mine),ops:Op[]=[],moved:NonNullable<FlowNode['room']>=[];
  const own=new Set(mine),blocks=b.members.filter(n=>!own.has(n.id)&&!n.fixed&&isAnchor(doc,b,n.id)).map(n=>blockOf(doc,b,n.id).filter(id=>!own.has(id)));
  const overlapped=(id:string,other:string)=>was.has(id)&&was.has(other)&&containerOf(was.get(id)!)===containerOf(was.get(other)!)&&
    hits({...was.get(id)!,...sizesBefore.get(id)!},{...was.get(other)!,...sizesBefore.get(other)!});
  const held=b.members.filter(n=>!own.has(n.id)&&n.fixed).flatMap(n=>blockOf(doc,b,n.id));
  let work=doc;
  for(let round=0;round<blocks.length;round++){
    const still=boxesOf(work,[...settled],sizes);
    const block=blocks.find(ids=>!settled.has(ids[0])&&boxesOf(work,ids,sizes).some(m=>still.some(s=>hits(m,s)))&&
      !ids.some(id=>mine.some(other=>overlapped(id,other))));
    if(!block)break;
    const around=[...still,...boxesOf(work,held.filter(id=>!settled.has(id)),sizes)];
    const moving=boxesOf(work,block,sizes),x=clearance(moving,around,'x'),y=clearance(moving,around,'y');
    // What a group leads to stays beyond it. Pushed across the flow, its line would run back over the group.
    const lr=doc.flow.layout==='LR',along=lr?'x':'y',long=lr?'width':'height',far=(d:FlowDoc,ids:string[],s:Sizes)=>ids.flatMap(id=>{const n=nodeIndex(d).get(id),z=s.get(id);return n&&z?[[n[along],n[along]+z[long]]]:[];});
    const old=far(before,mine,sizesBefore),then=far(before,block,sizesBefore),onward=!!old.length&&!!then.length&&Math.min(...then.map(p=>p[0]))>=Math.max(...old.map(p=>p[1]))&&doc.edges.some(e=>!ignored?.has(e.id)&&own.has(e.source)&&block.includes(e.target));
    const ahead=onward?clearance(moving,around,along,true):undefined,sideways=x!==undefined&&(y===undefined||Math.abs(x)<Math.abs(y));
    const by=ahead!==undefined?{x:lr?ahead:0,y:lr?0:ahead}:{x:sideways?x??0:0,y:sideways?0:y??0};
    const step=moves(work,block.map(id=>{const n=nodeIndex(work).get(id)!;return [id,{x:n.x+by.x,y:n.y+by.y}] as const;}));
    if(step.length){work=applyOps(work,step);ops.push(...step);moved.push({id:block[0],x:Math.round(by.x),y:Math.round(by.y)});}
    block.forEach(id=>settled.add(id));
  }
  return {ops,moved};
}

/** A group always wraps its contents. Keep every node where it is on the board while the frame follows. */
export function fitFrame(doc:FlowDoc,id:string):Op[]{
  const group=nodeIndex(doc).get(id),inside=doc.nodes.filter(n=>n.group===id);
  if(!group||!inside.length)return [];
  const inset=frameInset(group,doc.flow.layout),dx=Math.min(...inside.map(n=>n.x))-inset.x,dy=Math.min(...inside.map(n=>n.y))-inset.y;
  if(!dx&&!dy)return [];
  // A folded card stays where it is seen. Only what is inside takes its new places.
  return moves(doc,[...(group.collapsed?[]:[[id,{x:group.x+dx,y:group.y+dy}] as const]),...inside.map(n=>[n.id,{x:n.x-dx,y:n.y-dy}] as const)]);
}

/**
 * A node put down where its branch would have it anyway belongs to the branch again, so it follows the next change.
 * Only what the user moved elsewhere counts as placed by hand.
 */
export function rejoin(doc:FlowDoc,edit:Op[],ignored?:Ignored):Op[]{
  const placed=new Set(edit.flatMap(o=>o.op==='node.add'?o.node.pinned&&!o.node.fixed?[o.node.id]:[]:o.op==='node.update'&&o.set.pinned===true&&'x' in o.set?[o.id]:[]));
  if(!placed.size)return edit;
  const back=new Set<string>();
  let work=applyOps(doc,edit);
  const sizes=measure(work),depth=(id:string)=>{let d=0;for(let at=nodeIndex(work).get(id)?.parent;at&&d<64;d++)at=nodeIndex(work).get(at)?.parent;return d;};
  for(const id of [...placed].sort((a,b)=>depth(a)-depth(b))){
    const n=nodeIndex(work).get(id);
    if(!n||n.fixed||!n.parent)continue;
    const own=new Set(blockOf(work,branchesOf(work,containerOf(n),ignored),id)),next=applyOps(work,[{op:'node.update',id,set:{pinned:false}}]);
    const b=branchesOf(next,containerOf(n),ignored);
    if(!b.parent.get(id))continue;
    const fits=[...evenPlaces(next,b,anchorOf(next,b,id),sizes)].every(([k,p])=>{
      const m=nodeIndex(next).get(k)!;
      return k!==id&&own.has(k)||Math.abs(p.x-m.x)<=tolerance&&Math.abs(p.y-m.y)<=tolerance;
    });
    if(fits){back.add(id);work=next;}
  }
  return !back.size?edit:edit.map((o):Op=>o.op==='node.add'&&back.has(o.node.id)?{...o,node:{...o.node,pinned:false}}:
    o.op==='node.update'&&back.has(o.id)&&o.set.pinned?{...o,set:{...o.set,pinned:false}}:o);
}

const depthOf=(doc:FlowDoc,group:string|null)=>{let d=0,at=group;while(at&&d<64){d++;at=nodeIndex(doc).get(at)?.group??null;}return d;};
const within=(doc:FlowDoc,id:string,outer:string)=>{let at=nodeIndex(doc).get(id)?.group;for(let d=0;at&&d<64;d++){if(at===outer)return true;at=nodeIndex(doc).get(at)?.group;}return false;};
const resizing=['kind','collapsed','inputs','outputs','title','style','order','parent','pinned','files'];

/** A block that came to lie on a fixed node steps off it. What it already lay on before is left alone. */
function stepOff(doc:FlowDoc,group:string|null,block:string[],sizes:Sizes,before:FlowDoc,sizesBefore:Sizes):Op[]{
  if(nodeIndex(doc).get(block[0])!.fixed)return [];
  const own=new Set(block),was=nodeIndex(before),held=doc.nodes.filter(n=>n.fixed&&containerOf(n)===group&&!own.has(n.id)).map(n=>n.id);
  const lay=(id:string,other:string)=>was.has(id)&&was.has(other)&&hits({...was.get(id)!,...sizesBefore.get(id)!},{...was.get(other)!,...sizesBefore.get(other)!});
  const still=boxesOf(doc,held,sizes),moving=boxesOf(doc,block,sizes);
  if(!moving.some((m,i)=>still.some((s,j)=>hits(m,s)&&!lay(block[i],held[j]))))return [];
  const x=clearance(moving,still,'x'),y=clearance(moving,still,'y'),sideways=x!==undefined&&(y===undefined||Math.abs(x)<Math.abs(y));
  return moves(doc,block.map(id=>{const n=nodeIndex(doc).get(id)!;return [id,{x:n.x+(sideways?x!:0),y:n.y+(sideways?0:y??0)}] as const;}));
}

/** Completes an edit with the places it needs. before is the document as shown on the canvas. */
export function settle(before:FlowDoc,edit:Op[],ignored?:Ignored):Op[]{
  if(!edit.length)return edit;
  let work=applyOps(before,edit);
  const extra:Op[]=[],run=(ops:Op[])=>{if(ops.length){work=applyOps(work,ops);extra.push(...ops);}};
  const was=nodeIndex(before),sizesBefore=measure(before);
  const queue=new Map<string|null,Set<string>>();
  const touch=(id?:string|null)=>{const n=id&&nodeIndex(work).get(id);if(n)(queue.get(containerOf(n))??queue.set(containerOf(n),new Set()).get(containerOf(n))!).add(n.id);};

  /** A frame that lost a member closes around the ones that stay. */
  const refit=(group?:string|null)=>{if(group&&nodeIndex(work).has(group)&&!queue.has(group))queue.set(group,new Set());touch(group);};

  // A line gives a loose node its parent. Placed nodes and whole diagrams stay where they are.
  for(const op of edit){
    const id=op.op==='edge.add'?op.edge.id:op.op==='edge.update'&&('source' in op.set||'target' in op.set)?op.id:undefined;
    const line=id&&work.edges.find(e=>e.id===id);
    if(!line||ignored?.has(line.id))continue;
    const target=nodeIndex(work).get(line.target)!,b=branchesOf(work,containerOf(target),ignored);
    if(b.parent.get(target.id)||!b.links.has(line.source+'\n'+line.target)||work.edges.some(e=>e.id!==line.id&&e.target===target.id&&!ignored?.has(e.id)))continue;
    const block=new Set(blockOf(work,b,target.id));
    if(block.has(line.source)||anchorOf(work,b,line.source)===target.id)continue;
    const loose=!work.edges.some(e=>e.id!==line.id&&!ignored?.has(e.id)&&block.has(e.source)!==block.has(e.target));
    if(target.parent!==line.source)run([{op:'node.update',id:target.id,set:{parent:line.source}}]);
    if(!loose&&!settledByHand(target))run([{op:'node.update',id:target.id,set:{pinned:true}}]);
    touch(target.id);
  }
  for(const op of edit){
    if(op.op==='node.add'){touch(op.node.id);if(op.node.group)touch(op.node.group);}
    else if(op.op==='node.update'){
      const from=was.get(op.id);
      if('x' in op.set||'y' in op.set||resizing.some(k=>k in op.set))touch(op.id);
      if('group' in op.set){touch(op.id);refit(from?.group);}
      // Named sockets need room inside the frame.
      if(('inputs' in op.set||'outputs' in op.set)&&from?.kind==='group')refit(op.id);
    }else if(op.op==='node.delete'){touch(was.get(op.id)?.parent);refit(was.get(op.id)?.group);}
    else if(op.op==='edge.delete')touch(before.edges.find(e=>e.id===op.id)?.source);
  }
  // Contents that come out of a folded group need the room the group did not take.
  for(const op of edit){
    const gone=op.op==='node.delete'?was.get(op.id):undefined;
    if(!gone?.collapsed||nodeIndex(work).has(gone.id))continue;
    const out=before.nodes.filter(n=>n.group===gone.id&&nodeIndex(work).has(n.id)).map(n=>n.id);
    if(out.length)run(makeWay(work,containerOf(nodeIndex(work).get(out[0])!),out,measure(work),before,sizesBefore,ignored).ops);
  }
  const folds=edit.flatMap(o=>o.op==='node.update'&&'collapsed' in o.set&&nodeIndex(work).has(o.id)?[o.id]:[]);
  const dragged=new Set(edit.flatMap(o=>o.op==='node.update'&&('x' in o.set||'y' in o.set)?[o.id]:[]));
  while(queue.size){
    const group=[...queue.keys()].sort((a,b)=>depthOf(work,b)-depthOf(work,a))[0],touched=queue.get(group)!;
    queue.delete(group);
    let sizes=measure(work);
    const b=branchesOf(work,group,ignored),anchors=new Set([...touched].filter(id=>b.parent.has(id)).map(id=>anchorOf(work,b,id)));
    // One placed by hand still holds a slot in its branch. When its size changes, the others there keep even with it.
    const slots=new Map<string,string[]>();
    for(const id of [...anchors]){
      const up=b.parent.get(id),a=sizesBefore.get(id),c=sizes.get(id)!;
      if(!up||!a||a.width===c.width&&a.height===c.height)continue;
      const top=anchorOf(work,b,up);
      anchors.add(top);slots.set(top,[...slots.get(top)??[],id]);
    }
    for(const anchor of anchors){
      const block=blockOf(work,b,anchor);
      const changed=block.some(id=>{const a=sizesBefore.get(id),c=sizes.get(id)!,old=was.get(id);
        return !a||!old||containerOf(old)!==group||a.width!==c.width||a.height!==c.height;});
      // A new node on its own only looks for a free spot; it has no branch to grow.
      if(block.length===1&&!was.has(anchor)&&!dragged.has(anchor)&&!nodeIndex(work).get(anchor)!.pinned&&nodeIndex(work).get(anchor)!.kind!=='group')
        run(moves(work,[[anchor,freePlace(work,group,nodeIndex(work).get(anchor)!,sizes.get(anchor)!,new Set([anchor]),sizes)]]));
      else{
        run(moves(work,evenPlaces(work,b,anchor,sizes)));
        if(!was.has(anchor)&&nodeIndex(work).get(anchor)!.kind==='group')run(stepOff(work,group,block,sizes,before,sizesBefore));
        // A new node gives way to relatives the user placed by hand.
        const kin=new Set(islandsOf(work,group,ignored).find(i=>i.ids.includes(anchor))!.ids.filter(id=>!block.includes(id)));
        const held=work.nodes.filter(n=>n.fixed&&containerOf(n)===group&&!block.includes(n.id)).map(n=>n.id),fixed=boxesOf(work,held,sizes);
        held.forEach(id=>kin.add(id));
        const still=boxesOf(work,[...kin],sizes);
        for(const id of block){
          const n=nodeIndex(work).get(id)!;
          if(id===anchor||!still.some(s=>hits({x:n.x,y:n.y,...sizes.get(id)!},s)))continue;
          // One that was already here only steps aside for a fixed node it was not touching before.
          const old=was.get(id);
          if(old&&!fixed.some(f=>hits({x:n.x,y:n.y,...sizes.get(id)!},f)&&!hits({x:old.x,y:old.y,...sizesBefore.get(id)!},f)))continue;
          run([{op:'node.update',id,set:{...freePlace(work,group,n,sizes.get(id)!,new Set([id]),sizes),pinned:true}}]);
        }
      }
      for(const id of folds)if([...block,...slots.get(anchor)??[]].includes(id)&&nodeIndex(work).get(id)!.collapsed)run(giveBack(work,id));
      if(changed||slots.has(anchor)||dragged.size&&block.length>1&&dragged.has(anchor)){
        const way=makeWay(work,group,block,sizes,before,sizesBefore,ignored);
        run(way.ops);
        // Opening a group inside another also pushes the neighbours of the outer one.
        const opened=folds.find(id=>!nodeIndex(work).get(id)!.collapsed&&[...block,...slots.get(anchor)??[]].some(b=>b===id||within(work,id,b)));
        if(opened&&way.moved.length)run([{op:'node.update',id:opened,set:{room:[...(nodeIndex(work).get(opened)!.room??[]),...way.moved]}}]);
      }
    }
    if(group){run(fitFrame(work,group));touch(group);}
    sizes=measure(work);
  }
  // A neighbour the user has moved since no longer owes its place to an open group.
  if(dragged.size)for(const n of work.nodes)if(n.room?.some(r=>dragged.has(r.id))&&!edit.some(o=>o.op==='node.update'&&o.id===n.id&&'collapsed' in o.set)){
    const rest=n.room.filter(r=>!dragged.has(r.id));
    run([{op:'node.update',id:n.id,set:{room:rest.length?rest:null}}]);
  }
  // Whatever no longer sits where its branch would put it stays as shown. The next reading then finds nothing to add.
  run(adopt(work,ignored));
  return extra.length?[...edit,...extra]:edit;
}

/**
 * Folding a group returns the neighbours it pushed. One whose old place is
 * taken by another open group waits, and returns when that one folds.
 */
function giveBack(doc:FlowDoc,folded:string):Op[]{
  const ops:Op[]=[];
  let work=doc,sizes=measure(doc);
  const run=(list:Op[])=>{if(list.length){work=applyOps(work,list);sizes=measure(work);ops.push(...list);}};
  // Inside first: the frame around it only shrinks once its contents are back.
  const deep=(id:string)=>depthOf(work,nodeIndex(work).get(id)?.group??null);
  const waiting=doc.nodes.filter(n=>n.id!==folded&&n.kind==='group'&&n.collapsed&&n.room?.length).map(n=>n.id);
  for(const id of [folded,...waiting]){
    const room=nodeIndex(work).get(id)!.room??[],rest:typeof room=[];
    for(const item of [...room].reverse().sort((a,b)=>deep(b.id)-deep(a.id))){
      const {id:anchor,x,y}=item,n=nodeIndex(work).get(anchor);
      if(!n)continue;
      const b=branchesOf(work,containerOf(n)),block=blockOf(work,b,anchorOf(work,b,anchor)),mine=new Set(block);
      const others=boxesOf(work,b.members.filter(m=>!mine.has(m.id)&&!room.some(r=>r.id===m.id)).map(m=>m.id),sizes);
      const at=block.map(i=>{const m=nodeIndex(work).get(i)!;return [i,{x:m.x-x,y:m.y-y}] as const;});
      if(at.some(([i,p])=>others.some(o=>hits({...p,...sizes.get(i)!},o))))rest.unshift(item);
      else run(moves(work,at));
    }
    if(rest.length<room.length)run([{op:'node.update',id,set:{room:rest.length?rest:null}}]);
  }
  return ops;
}

// ---------------- tidy up on request ----------------

/** Sets of nodes in one container joined by lines. */
export function islandsOf(doc:FlowDoc,group:string|null,ignored?:Ignored){
  const members=doc.nodes.filter(n=>containerOf(n)===group).sort((a,b)=>a.order-b.order);
  const root=new Map(members.map(n=>[n.id,n.id])),nodes=nodeIndex(doc);
  const find=(id:string)=>{let at=id;while(root.get(at)!==at){root.set(at,root.get(root.get(at)!)!);at=root.get(at)!;}return at;};
  const lift=(id:string)=>{let at=nodes.get(id);for(let d=0;at&&d<64;d++){if(containerOf(at)===group)return at.id;at=at.group?nodes.get(at.group):undefined;}};
  const lines:FlowEdge[]=[];
  for(const edge of doc.edges){
    const source=lift(edge.source),target=lift(edge.target);
    if(ignored?.has(edge.id)||!source||!target||source===target)continue;
    lines.push(source===edge.source&&target===edge.target?edge:{...edge,source,target,
      source_port:source===edge.source?edge.source_port:undefined,target_port:target===edge.target?edge.target_port:undefined});
    root.set(find(target),find(source));
  }
  const out=new Map<string,{ids:string[];lines:FlowEdge[]}>();
  for(const n of members){const key=find(n.id);(out.get(key)??out.set(key,{ids:[],lines:[]}).get(key)!).ids.push(n.id);}
  for(const line of lines)out.get(find(line.source))!.lines.push(line);
  return [...out.values()];
}

/** Joins and loops need ranks; anything else reads best as a tree. */
function isTree(island:{ids:string[];lines:FlowEdge[]}){
  const into=new Map<string,string>();
  for(const {source,target} of island.lines){if((into.get(target)??source)!==source)return false;into.set(target,source);}
  return into.size<island.ids.length;
}

function rankPlaces(doc:FlowDoc,island:{ids:string[];lines:FlowEdge[]},sizes:Sizes){
  const ids=new Set(island.ids),lr=doc.flow.layout==='LR';
  const alone={...doc,edges:island.lines,nodes:doc.nodes.filter(n=>ids.has(n.id)).map(n=>({...n,group:undefined,parent:null}))};
  if(island.ids.length>160||island.lines.length>640)return treePositions(alone,null,sizes,doc.flow.layout);
  const tree=treeOf(alone,null),steps=(n:FlowNode)=>n.stageRef&&n.stageRef.step>=0?n.stageRef.step:tree.rank.get(n.id)!;
  const nodes=[...alone.nodes].sort((a,b)=>steps(a)-steps(b)||a.order-b.order),index=new Map(nodes.map((n,i)=>[n.id,i]));
  const result=graphLayout({links:island.lines.map(e=>({from:index.get(e.source)!,to:index.get(e.target)!,label:e.label,basis:0})),
    steps:nodes.map(n=>({title:n.title,actor:n.role??'',parts:[]}))},doc.flow.layout,[],false,nodes.map(n=>{
      const size=sizes.get(n.id)!,across=lr?size.height:size.width,line=lineOf(n,size,doc.flow.layout),inputs=new Map<number,number>(),outputs=new Map<number,number>();
      island.lines.forEach((edge,i)=>{
        for(const out of [false,true]){
          if(n.id!==(out?edge.source:edge.target))continue;
          const list=portsOf(n,out?'out':'in'),at=Math.max(0,list.findIndex(p=>p.id===(out?edge.source_port:edge.target_port)));
          (out?outputs:inputs).set(i,line+(across/2-Math.abs(line-across/2))*(2*(at+1)/(list.length+1)-1));
        }
      });
      return {w:size.width,h:size.height,ports:{inputs,outputs}};
    }),false,true);
  // One step after another reads as a straight row. A line that skips a step goes round it.
  const u=lr?'x':'y',v=lr?'y':'x',rows=new Map<number,typeof result.nodes>();
  for(const p of result.nodes)(rows.get(p[u])??rows.set(p[u],[]).get(p[u])!).push(p);
  let row:typeof result.nodes=[];
  const level=new Map(result.nodes.map((p,i)=>[p,lineOf(nodes[i],sizes.get(nodes[i].id)!,doc.flow.layout)-(lr?p.h:p.w)/2]));
  const straighten=()=>{const at=row.map(p=>p[v]+level.get(p)!).sort((a,b)=>a-b)[row.length>>1];for(const p of row)p[v]=at-level.get(p)!;row=[];};
  for(const [,cards] of [...rows].sort((a,b)=>a[0]-b[0])){if(cards.length===1)row.push(cards[0]);else straighten();}
  straighten();
  return new Map(result.nodes.map((p,i)=>[nodes[i].id,{x:Math.round(p.x-p.w/2),y:Math.round(p.y-p.h/2)}]));
}

/** Turning the flow turns the whole drawing: what was stacked now stands side by side. */
export function turnFlow(doc:FlowDoc,layout:FlowDoc['flow']['layout'],ignored?:Ignored):Op[]{
  if(doc.flow.layout===layout)return [];
  const ops:Op[]=[{op:'flow.update',set:{layout}},...doc.nodes.flatMap((n):Op[]=>n.fixed||n.x===n.y?[]:[{op:'node.update',id:n.id,set:{x:n.y,y:n.x}}])];
  // A line that was pulled to one side goes round the same card after the turn.
  const pulled=doc.edges.flatMap((e):Op[]=>e.bend?.mid?[{op:'edge.update',id:e.id,set:{bend:{...e.bend,x:e.bend.y,y:e.bend.x}}}]:[]);
  return [...ops,...tidy(applyOps(doc,ops),undefined,ignored).filter(o=>!(o.op==='edge.update'&&o.set.bend===null&&pulled.some(p=>p.op==='edge.update'&&p.id===o.id))),...pulled];
}

/**
 * Lays out whole islands, innermost groups first. only limits it to the
 * islands that hold these nodes. Nothing outside them moves unless it is hit.
 */
export function tidy(doc:FlowDoc,only?:ReadonlySet<string>,ignored?:Ignored,/** Just this container, when nothing else can have changed. */inside?:string|null):Op[]{
  let work=doc;
  const ops:Op[]=[],run=(list:Op[])=>{if(list.length){work=applyOps(work,list);ops.push(...list);}};
  const nodes=nodeIndex(doc),chosen=(id:string)=>{for(let at:string|undefined|null=id,d=0;at&&d<64;d++){if(only!.has(at))return true;at=nodes.get(at)?.group;}return false;};
  const touched=new Set<string>(),members=(group:string)=>doc.nodes.filter(n=>n.group===group).map(n=>n.id);
  const groups=inside!==undefined?[inside]:[...doc.nodes.filter(n=>n.kind==='group').map(n=>n.id),null].sort((a,b)=>depthOf(doc,b)-depthOf(doc,a));
  for(const group of groups){
    const sizes=measure(work);
    for(const island of islandsOf(work,group,ignored)){
      if(only&&!island.ids.some(id=>only.has(id))&&!(group&&chosen(group)))continue;
      island.ids.forEach(id=>touched.add(id));
      // Tidied nodes no longer owe their place to an open group.
      run(work.nodes.flatMap(n=>{
        const rest=n.room?.filter(r=>!island.ids.includes(r.id));
        return rest&&rest.length<n.room!.length?[{op:'node.update' as const,id:n.id,set:{room:rest.length?rest:null}}]:[];
      }));
      // A line pulled aside belonged to the old places.
      run(island.lines.flatMap(l=>work.edges.some(e=>e.id===l.id&&e.bend)?[{op:'edge.update' as const,id:l.id,set:{bend:null}}]:[]));
      if(island.ids.length>1){
        const flat={...work,edges:island.lines,nodes:work.nodes.filter(n=>island.ids.includes(n.id)).map(n=>({...n,group:undefined}))};
        const root=treeOf(flat,null).children.get(null)?.[0]??island.ids[0],held=island.ids.filter(id=>nodeIndex(work).get(id)!.fixed);
        if(isTree(island)){
          const into=new Map(island.lines.filter(e=>nodeIndex(work).get(e.source)!==undefined&&work.edges.some(o=>o.id===e.id&&o.source===e.source&&o.target===e.target)).map(e=>[e.target,e.source]));
          const direct=island.ids.every(id=>id===root||into.has(id));
          if(direct){
            run(island.ids.flatMap(id=>{const n=nodeIndex(work).get(id)!,parent=id===root?null:into.get(id)!;
              return (n.parent??null)===parent&&(!n.pinned||n.fixed)?[]:[{op:'node.update' as const,id,set:{parent,...(!n.fixed&&{pinned:false})}}];}));
            // Branches grow from the root and from every node that is fixed in place.
            const b=branchesOf(work,group,ignored);
            run(moves(work,evenPlaces(work,b,root,sizes)));
            for(const id of held.filter(id=>id!==root))run(moves(work,evenPlaces(work,b,id,sizes)));
            for(const id of held)run(makeWay(work,group,blockOf(work,b,id),sizes,{...work,nodes:[]},new Map(),ignored).ops);
          }else place(root);
        }else place(root);
        function place(root:string){
          // Everything lines up with the first node that may not move.
          const at=rankPlaces(work,island,sizes),lead=held[0]??root,from=at.get(lead)!,to=nodeIndex(work).get(lead)!;
          const b=branchesOf(work,group,ignored);
          run(island.ids.filter(id=>!held.includes(id)).map(id=>{const p=at.get(id)!;return {op:'node.update' as const,id,set:{x:p.x+to.x-from.x,y:p.y+to.y-from.y,pinned:!!b.parent.get(id)}};})
            .filter(o=>{const n=nodeIndex(work).get(o.id)!;return n.x!==o.set.x||n.y!==o.set.y||n.pinned!==o.set.pinned;}));
          const still=boxesOf(work,held,sizes);
          for(const id of still.length>1?island.ids:[]){
            const n=nodeIndex(work).get(id)!,size=sizes.get(id)!;
            if(!n.fixed&&still.some(s=>hits({x:n.x,y:n.y,...size},s)))run([{op:'node.update',id,set:{...freePlace(work,group,n,size,new Set([id]),sizes),pinned:true}}]);
          }
        }
      }
    }
    // Loose nodes in a folder that nearly share a row or column stand in one, evenly spaced.
    if(group&&members(group).some(id=>touched.has(id))){
      const lead=work.flow.layout==='LR'?'x':'y',long=lead==='x'?'width':'height';
      const loose=islandsOf(work,group,ignored).filter(i=>i.ids.length===1).map(i=>nodeIndex(work).get(i.ids[0])!).sort((a,b)=>a[lead]-b[lead]);
      const lines:FlowNode[][]=[],cross=lead==='x'?'y':'x',wide=lead==='x'?'height':'width';
      for(const n of loose){
        const line=lines.at(-1);
        if(line&&n[lead]<line[0][lead]+sizes.get(line[0].id)![long])line.push(n);else lines.push([n]);
      }
      for(const line of lines){
        const still=line.some(n=>n.fixed),start=line[0][lead];
        let next=Math.min(...line.map(n=>n[cross]));
        for(const n of line.sort((a,b)=>a[cross]-b[cross])){
          if(!n.fixed)run(moves(work,[[n.id,{x:n.x,y:n.y,[lead]:start,...(!still&&{[cross]:next})}]]));
          next+=sizes.get(n.id)![wide]+gap;
        }
      }
    }
    // Separate islands that now share space. The earlier one keeps its place. Two that nobody touched may stay close.
    const fixed=(ids:string[])=>ids.some(id=>nodeIndex(work).get(id)!.fixed);
    const islands=islandsOf(work,group,ignored).sort((a,b)=>Number(fixed(b.ids))-Number(fixed(a.ids))),settled:string[]=[];
    for(const {ids} of islands){
      const free=!ids.some(id=>touched.has(id));
      const still=boxesOf(work,free?settled.filter(id=>touched.has(id)):settled,sizes),moving=boxesOf(work,ids,sizes);
      if(!fixed(ids)&&moving.some(m=>still.some(s=>hits(m,s,gap-1)))){
        const across=work.flow.layout==='LR'?'y':'x',by=clearance(moving,still,across,true)??0;
        run(moves(work,ids.map(id=>{const n=nodeIndex(work).get(id)!;return [id,{x:n.x+(across==='x'?by:0),y:n.y+(across==='y'?by:0)}] as const;})));
      }
      settled.push(...ids);
    }
    if(group){
      run(fitFrame(work,group));
      if(work.nodes.some(n=>containerOf(n)===group&&touched.has(n.id)))touched.add(group);
    }
  }
  return ops;
}

// ---------------- documents this canvas did not lay out ----------------

/**
 * Reads a document whose coordinates came from somewhere else: an agent, an
 * example or an earlier version. Nodes that sit where a branch would put them
 * follow it. Others count as placed by hand. Unplaced ones get a place.
 */
export function adopt(doc:FlowDoc,ignored?:Ignored):Op[]{
  let work=doc;
  const ops:Op[]=[],run=(list:Op[])=>{if(list.length){work=applyOps(work,list);ops.push(...list);}};
  const groups=[...doc.nodes.filter(n=>n.kind==='group').map(n=>n.id),null].sort((a,b)=>depthOf(doc,b)-depthOf(doc,a));
  const narrow=narrowFrames(doc),measured=(doc:FlowDoc)=>narrow.size?measure(doc,(n,layout)=>(narrow.has(n.id)?tightInset:frameInset)(n,layout)):measure(doc);
  for(const group of groups){
    const members=doc.nodes.filter(n=>containerOf(n)===group);
    if(!members.length)continue;
    const spots=new Map<string,number>();
    for(const n of members)spots.set(n.x+','+n.y,(spots.get(n.x+','+n.y)??0)+1);
    // Agents and accepted ideas arrive without coordinates, which reads as the origin.
    const joined=branchesOf(doc,group,ignored).parent;
    const bare=(n:FlowNode)=>!n.pinned&&!n.x&&!n.y;
    const stacked=(id:string)=>{const n=nodeIndex(work).get(id)!;return !n.pinned&&spots.get(n.x+','+n.y)!>1||bare(n)&&!!joined.get(id);};
    if(members.length>1&&members.every(n=>stacked(n.id))){
      run(tidy({...work,nodes:work.nodes},new Set(members.map(n=>n.id)),ignored,group).filter(o=>o.op==='node.update'&&members.some(n=>n.id===o.id)));
    }else{
      const sizes=measured(work);
      for(let round=0;round<64;round++){
        const b=branchesOf(work,group,ignored),off:string[]=[];
        for(const n of b.members){
          if(!isAnchor(work,b,n.id))continue;
          const strays=(byMiddle:boolean)=>{
            const at=evenPlaces(work,b,n.id,sizes,byMiddle);
            const wrong=(id:string)=>{const p=at.get(id)!,m=nodeIndex(work).get(id)!;return Math.abs(p.x-m.x)>tolerance||Math.abs(p.y-m.y)>tolerance;};
            return [...at.keys()].filter(id=>id!==n.id&&wrong(id)&&!stacked(id)&&(b.parent.get(id)===n.id||!wrong(b.parent.get(id)!)));
          };
          // A branch that still stands the way it was laid out before follows its parent all the same.
          const now=strays(false),old=now.length?strays(true):now;
          off.push(...(old.length<now.length?old:now));
        }
        if(!off.length)break;
        run(off.map(id=>({op:'node.update',id,set:{pinned:true}})));
      }
      const b=branchesOf(work,group,ignored);
      const fresh=new Set(b.members.filter(n=>stacked(n.id)).map(n=>n.id)),before={...work,nodes:work.nodes.filter(n=>!fresh.has(n.id))};
      for(const n of b.members){
        if(!isAnchor(work,b,n.id))continue;
        const block=blockOf(work,b,n.id);
        if(!block.some(id=>fresh.has(id)))continue;
        run(moves(work,evenPlaces(work,b,n.id,sizes)));
        run(makeWay(work,group,block,sizes,before,sizes,ignored).ops);
      }
      // Loose nodes that share one spot, such as several added without coordinates.
      const seen=new Set<string>();
      for(const n of b.members){
        const now=nodeIndex(work).get(n.id)!,key=now.x+','+now.y;
        const lost=seen.has(key)||bare(n)&&!n.fixed&&!group&&b.members.some(m=>m.id!==n.id&&hits({x:0,y:0,...sizes.get(n.id)!},{...nodeIndex(work).get(m.id)!,...sizes.get(m.id)!}));
        if(lost&&isAnchor(work,b,n.id)&&!n.pinned){
          const at=freePlace(work,group,now,sizes.get(n.id)!,new Set([n.id]),sizes),block=blockOf(work,b,n.id);
          run(moves(work,block.map(id=>{const m=nodeIndex(work).get(id)!;return [id,{x:m.x+at.x-now.x,y:m.y+at.y-now.y}] as const;})));
        }
        seen.add(key);
      }
    }
    if(group&&doc.nodes.some(n=>n.group===group&&(nodeIndex(work).get(n.id)!.y<GROUP_HEAD||nodeIndex(work).get(n.id)!.x<0)))run(fitFrame(work,group));
  }
  // Frames with too little room inside widen, and what stands beside them gives way as it does for any group that grows.
  const before=work,sizesBefore=measured(work);
  for(const group of groups)if(group&&narrow.has(group)){
    run(fitFrame(work,group));
    if(nodeIndex(work).get(group)!.collapsed)continue;
    for(let at:string|null=group,d=0;at&&d<64;d++){
      const around=containerOf(nodeIndex(work).get(at)!),b=branchesOf(work,around,ignored),anchor=anchorOf(work,b,at),sizes=measure(work);
      // One placed by hand still holds a slot in the branch of its parent, which grew as well.
      const up=anchor===at?b.parent.get(at):undefined;
      for(const root of up?[anchor,anchorOf(work,b,up)]:[anchor]){
        const block=blockOf(work,b,root);
        run(moves(work,evenPlaces(work,b,root,sizes)));
        run(stepOff(work,around,block,sizes,before,sizesBefore));
        run(makeWay(work,around,block,sizes,before,sizesBefore,ignored).ops);
      }
      if(around)run(fitFrame(work,around));
      at=around;
    }
  }
  return ops;
}
/** Groups drawn when a frame ran closer to its contents. The canvas always closed them at just that distance, which tells them from contents put there on purpose. */
export function narrowFrames(doc:FlowDoc):Set<string>{
  const corner=new Map<string,XY>(),nodes=nodeIndex(doc);
  for(const n of doc.nodes)if(n.group){const at=corner.get(n.group);corner.set(n.group,at?{x:Math.min(at.x,n.x),y:Math.min(at.y,n.y)}:n);}
  return new Set([...corner].flatMap(([id,at])=>{
    const group=nodes.get(id);
    if(group?.kind!=='group')return [];
    const now=frameInset(group,doc.flow.layout),old=tightInset(group,doc.flow.layout);
    return (at.x===old.x&&at.x<now.x&&at.y>=old.y)||(at.y===old.y&&at.y<now.y&&at.x>=old.x)?[id]:[];
  }));
}
