import type {Box} from './diagram.ts';
import type {DiagramNode,DiagramEdge} from './CanvasElements.tsx';
import {useViewportStore} from '@xyflow/react';
import {useMemo} from 'react';

// Quantize movement, not node coordinates. An extra tile prevents popping
// while panning without reconstructing the graph at every pixel.
export function windowKey([x,y,zoom]:number[],w:number,h:number) {
  const span=2**Math.ceil(Math.log2(256/zoom));
  return [Math.floor(-x/zoom/span)-1,Math.floor(-y/zoom/span)-1,
    Math.ceil((w-x)/zoom/span)+1,Math.ceil((h-y)/zoom/span)+1,span].join('/');
}

export function nearbyGraph(nodes:DiagramNode[],edges:DiagramEdge[],placed:Map<string,Box>,key:string) {
  if(!key)return {nodes,edges};
  const [l,t,r,b,span]=key.split('/').map(Number);
  const left=l*span,top=t*span,right=r*span,bottom=b*span;
  const near=new Set<string>(),parents=new Map<string,string>();
  for(const node of nodes){
    if(node.hidden)continue;
    if(node.parentId)parents.set(node.id,node.parentId);
    const p=placed.get(node.id);
    if(node.dragging||node.selected||node.data.editing||p&&
      p.x+p.width>=left&&p.x<=right&&p.y+p.height>=top&&p.y<=bottom)near.add(node.id);
  }
  const keep=new Set(near);
  // Include the remote ends of visible runs, but never recursively pull
  // their neighbours into the window. Keep the document for keyboard use.
  const lines=edges.filter(e=>{
    if(e.hidden)return false;
    if(!e.selected&&!near.has(e.source)&&!near.has(e.target)){
      const a=placed.get(e.source),z=placed.get(e.target);
      if(!a||!z)return false;
      // Loops and lanes stay close to the cards they pass. windowKey already includes one complete tile on each side.
      const pad=Math.max(0,268+22*(e.data?.parallel??0)-span);
      if(Math.min(a.x,z.x)>right+pad||Math.max(a.x+a.width,z.x+z.width)<left-pad||
         Math.min(a.y,z.y)>bottom+pad||Math.max(a.y+a.height,z.y+z.height)<top-pad)return false;
    }
    keep.add(e.source);keep.add(e.target);return true;
  });
  for(const id of keep){
    const parent=parents.get(id);
    if(parent)keep.add(parent);
  }
  return {nodes:nodes.filter(n=>keep.has(n.id)),edges:lines};
}

export function useCanvasWindow(nodes:DiagramNode[],edges:DiagramEdge[],placed:Map<string,Box>,enabled:boolean){
  const key=useViewportStore(s=>enabled?windowKey(s.transform,s.width,s.height):'');
  return useMemo(()=>nearbyGraph(nodes,edges,placed,key),[nodes,edges,placed,key]);
}
