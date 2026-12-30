import type {FlowDoc,Op} from '@aflow/core';
import {measure,nodeIndex} from './diagram.ts';
import {branchesOf,containerOf} from './islands.ts';

/** Trades places with the neighbouring sibling of the same branch. */
export function swapSibling(doc:FlowDoc,id:string,by:-1|1):Op[]{
  const node=nodeIndex(doc).get(id);
  if(!node)return [];
  const b=branchesOf(doc,containerOf(node)),parent=b.parent.get(id);
  const kids=(parent?b.children.get(parent)??[]:[]).map(k=>nodeIndex(doc).get(k)!).filter(n=>!n.pinned&&!n.fixed);
  const at=kids.indexOf(node),other=kids[at+by];
  if(at<0||!other)return [];
  const orders=new Set(kids.map(n=>n.order)).size===kids.length?kids.map(n=>n.order):kids.map((_,i)=>kids[0].order+i);
  const next=[...kids];
  [next[at],next[at+by]]=[next[at+by],next[at]];
  return next.flatMap((n,i)=>n.order===orders[i]?[]:[{op:'node.update' as const,id:n.id,set:{order:orders[i]}}]);
}

/** Puts nodes of one container in an even row or column, in the order they already have. */
export function lineUp(doc:FlowDoc,ids:string[],axis:'x'|'y'):Op[]{
  const nodes=ids.flatMap(id=>nodeIndex(doc).get(id)??[]),sizes=measure(doc);
  if(nodes.length<2||nodes.some(n=>containerOf(n)!==containerOf(nodes[0])))return [];
  const long=axis==='x'?'width':'height',wide=axis==='x'?'height':'width',cross=axis==='x'?'y':'x',size=(id:string)=>sizes.get(id)!;
  const list=[...nodes].sort((a,b)=>a[axis]-b[axis]||a[cross]-b[cross]);
  const middle=list.reduce((sum,n)=>sum+n[cross]+size(n.id)[wide]/2,0)/list.length;
  const room=list.at(-1)![axis]+size(list.at(-1)!.id)[long]-list[0][axis]-list.reduce((sum,n)=>sum+size(n.id)[long],0);
  const gap=Math.max(axis==='x'?48:24,Math.min(120,room/(list.length-1)));
  let at=list[0][axis];
  return list.flatMap(n=>{
    const x=Math.round(at),y=Math.round(middle-size(n.id)[wide]/2);
    at+=size(n.id)[long]+gap;
    const set={[axis]:x,[cross]:y,pinned:true};
    return n.fixed||n[axis]===x&&n[cross]===y?[]:[{op:'node.update' as const,id:n.id,set}];
  });
}
