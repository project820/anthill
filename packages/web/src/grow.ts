import type {FlowDoc,Op} from '@aflow/core';
import {insertionTarget} from './canvasKeys.ts';
import {boxes,frameInset,insertNode,nodeIndex} from './diagram.ts';
import {branchesOf,freePlace} from './islands.ts';

const card={width:176,height:64};

/** What Tab and Enter add: the next node after this one, or another beside it. */
export function growNode(doc:FlowDoc,anchorId:string,mode:'child'|'sibling'):{id:string;ops:Op[]}|undefined{
  const anchor=nodeIndex(doc).get(anchorId);
  if(!anchor)return;
  const target=insertionTarget(doc,anchor,mode),lr=doc.flow.layout==='LR',rects=boxes(doc),box=rects.get(anchor.id)!;
  // On a drawing, a thought beside another belongs to the same parent, however many lines reach it.
  const link=doc.flow.mode==='concept'&&target.parent&&anchor.kind!=='note'?target.link??{}:target.link;
  let wish=mode==='child'?lr?{x:box.x+box.width+72,y:box.y}:{x:box.x,y:box.y+box.height+64}:
    lr?{x:box.x,y:box.y+box.height+24}:{x:box.x+box.width+32,y:box.y};
  if(mode==='child'&&anchor.kind==='group'){
    const inset=frameInset(anchor,doc.flow.layout),inside=doc.nodes.filter(n=>n.group===anchor.id).map(n=>rects.get(n.id)!);
    wish={x:box.x+inset.x,y:inside.length?Math.max(...inside.map(b=>b.y+b.height))+24:box.y+inset.y};
  }
  const created=insertNode(doc,target.parent,wish,target.group,link);
  // Beside a node the user placed by hand means right beside it, not in the row its parent keeps.
  const op=created.ops.find(o=>o.op==='node.add');
  if(mode==='sibling'&&anchor.pinned&&target.parent&&op?.op==='node.add')
    Object.assign(op.node,freePlace(doc,target.group,{x:op.node.x!,y:op.node.y!},card),{pinned:true});
  // The next one in line, not the last one of the family.
  if(mode==='sibling'&&target.parent&&op?.op==='node.add'){
    const kids=(branchesOf(doc,target.group).children.get(target.parent)??[]).map(id=>nodeIndex(doc).get(id)!);
    let last=op.node.order=anchor.order+1;
    if(kids.includes(anchor))for(const n of kids.slice(kids.indexOf(anchor)+1)){
      if(n.order>last)break;
      created.ops.push({op:'node.update',id:n.id,set:{order:++last}});
    }
  }
  return created;
}
