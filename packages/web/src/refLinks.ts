import type {BrainReference} from '@aflow/core';

export function referenceTree(items:BrainReference[],id:string){
  const depth=new Map([[id,0]]);
  for(const [reader,level] of depth){
    for(const ref of items)if(ref.to===reader&&!depth.has(ref.from))depth.set(ref.from,level+1);
  }
  depth.delete(id);
  return depth;
}
