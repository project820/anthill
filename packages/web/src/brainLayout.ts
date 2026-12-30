import type {Node, Viewport} from '@xyflow/react';
import type {Box} from './diagram.ts';

export type LiveNode = Pick<Node,'id'|'position'|'parentId'|'width'|'height'|'hidden'|'dragging'>;
export function liveBoxes(nodes: LiveNode[]) {
  const boxes = new Map<string,Box>();
  // Canvas supplies parents before children, including during drag and layout animation.
  for (const node of nodes) {
    if (node.hidden) continue;
    const parent = node.parentId ? boxes.get(node.parentId) : undefined;
    boxes.set(node.id,{x:node.position.x+(parent?.x ?? 0),y:node.position.y+(parent?.y ?? 0),
      width:node.width ?? 0,height:node.height ?? 0});
  }
  return boxes;
}

export const branchWidth = 224;
const gap = 14;
const transpose=({x,y,width,height}:Box):Box=>({x:y,y:x,width:height,height:width});
type Slot={index:number;box:Box};

// The same layout runs on both axes. Only the coordinates rotate, never the card text.
export function branchLayout(anchor:Box,boxes:Box[],heights:number[],offsets:(number|undefined)[]=[],slot?:Slot,
  layout:'LR'|'TB'='LR',after?:number):Box[]{
  if(!heights.length)return [];
  if(layout==='TB'){
    const start=Math.max(anchor.y+anchor.height+68,after??-Infinity);
    const row=arrange(transpose(anchor),boxes.map(transpose),heights.map(()=>branchWidth),offsets,
      slot?{...slot,box:transpose(slot.box)}:undefined,start,Math.max(...heights));
    return row.map((box,i)=>({...transpose(box),height:heights[i]}));
  }
  return arrange(anchor,boxes,heights,offsets,slot,Math.max(anchor.x+anchor.width+76,after??-Infinity),branchWidth);
}

function arrange(anchor:Box,boxes:Box[],heights:number[],offsets:(number|undefined)[],slot:Slot|undefined,
  x:number,depth:number):Box[]{
  const mid = anchor.y + anchor.height/2;
  const obstacles = boxes.filter(b => b.x < x+depth+20 && b.x+b.width+20 > x)
    .sort((a,b) => a.y-b.y);
  const reversed = [...obstacles].reverse();
  // Keep surviving cards at their old offsets. A newly arrived set starts centered.
  let start = mid - (heights.reduce((sum,h)=>sum+h,0) + gap*(heights.length-1))/2;
  const preferred = heights.map((height,i) => {
    const y = offsets[i] === undefined ? start : anchor.y+offsets[i];
    start += height+gap;
    return y;
  });
  // Try pushing each prefix up and the rest down around existing nodes.
  let best: Box[] = [], score = Infinity;
  for (let split=0;split<=heights.length;split++) {
    // Reserve the accepted card's slot. Its neighbours move away on their own side.
    if(slot&&split!==slot.index)continue;
    const cards: Box[] = [];
    let top=slot?slot.box.y-6:Infinity, bottom=slot?slot.box.y+slot.box.height+6:-Infinity;
    for (let i=split-1;i>=0;i--) {
      const height = heights[i];
      top = Math.min(preferred[i],top-gap-height);
      for (const b of reversed) {
        if (top < b.y+b.height+20 && top+height > b.y-20) top = b.y-20-height;
      }
      cards[i] = {x,y:top,width:depth,height};
    }
    if (split) bottom = Math.max(bottom,cards[split-1].y+cards[split-1].height);
    for (let i=split;i<heights.length;i++) {
      const height = heights[i];
      bottom = Math.max(preferred[i],bottom+gap);
      for (const b of obstacles) {
        if (bottom < b.y+b.height+20 && bottom+height > b.y-20) bottom = b.y+b.height+20;
      }
      cards[i] = {x,y:bottom,width:depth,height};
      bottom += height;
    }
    const cost = cards.reduce((sum,card,i) => sum+(card.y-preferred[i])**2,0);
    if (cost < score) { best = cards; score = cost; }
  }
  return best;
}

export function branchViewport(anchor: Box, cards: Box[], view: Viewport, width: number, height: number, tools = 72,parentX?:number) {
  const {zoom,x,y} = view;
  if (!cards.length || width<=32 || height<=60+tools || x+anchor.x*zoom >= width || y+anchor.y*zoom >= height ||
      x+(anchor.x+anchor.width)*zoom <= 0 || y+(anchor.y+anchor.height)*zoom <= 0) return null;
  const right=Math.max(anchor.x+anchor.width,...cards.map(c=>c.x+c.width));
  // Preserve the preceding thought when a small zoom adjustment fits both generations.
  const left=Math.min(...cards.map(c=>c.x),parentX!==undefined&&parentX<anchor.x&&
    (width-32)/(right-parentX)>=Math.min(.85,zoom) ? parentX : anchor.x);
  const top=Math.min(anchor.y,...cards.map(c=>c.y));
  const bottom=Math.max(anchor.y+anchor.height,...cards.map(c=>c.y+c.height));
  const z = Math.min(zoom,Math.max(.65,Math.min((width-32)/(right-left),(height-60-tools)/(bottom-top))));
  const nx = Math.min(width-16-right*z, Math.max(16-left*z,x+left*(zoom-z)));
  // If the stack cannot fit at readable scale, retain the anchor and nearby branches.
  const ny = (bottom-top)*z > height-60-tools
    ? Math.max(60-anchor.y*z, Math.min(height-tools-(anchor.y+anchor.height)*z,y+anchor.y*(zoom-z)))
    : Math.max(60-top*z,Math.min(height-tools-bottom*z,y+top*(zoom-z)));
  return Math.abs(nx-x)<.5 && Math.abs(ny-y)<.5 && zoom===z ? null : {x:nx,y:ny,zoom:z};
}
