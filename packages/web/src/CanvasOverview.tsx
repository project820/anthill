import {useLayoutEffect,useRef,type RefObject} from 'react';
import {useViewport} from '@xyflow/react';
import type {FlowDoc,FlowNode} from '@aflow/core';
import {itemTitle} from './labels.ts';
import {nodeIndex,type Box} from './diagram.ts';

// Paint an overview in screen coordinates. Large boards must not allocate
// a backing bitmap as tall as the world or mount thousands of tiny controls.
const depthOf=(byId:ReadonlyMap<string,FlowNode>,node:FlowNode)=>{let d=0,at=node.group;while(at&&d<64){d++;at=byId.get(at)?.group;}return d;};
export function CanvasOverview({view,placed,hidden,active,root,ink,paper,accent,link}:{
  view:FlowDoc;placed:Map<string,Box>;hidden:ReadonlySet<string>;active?:string;
  root:RefObject<HTMLDivElement|null>;ink:string;paper:string;accent:string;/** Around a linked board. */link:string;
}){
  const canvas=useRef<HTMLCanvasElement>(null);
  const {x,y,zoom:z}=useViewport();
  useLayoutEffect(()=>{
    const el=canvas.current,frame=root.current;
    const ctx=el?.getContext('2d');
    if(!el||!frame||!ctx)return;
    function draw(){
      if(!el||!frame||!ctx)return;
      const w=frame.clientWidth,h=frame.clientHeight,dpr=Math.min(2,window.devicePixelRatio||1);
      if(el.width!==Math.round(w*dpr)||el.height!==Math.round(h*dpr)){
        el.width=Math.round(w*dpr);el.height=Math.round(h*dpr);
      }
      ctx.setTransform(dpr,0,0,dpr,0,0);
      ctx.clearRect(0,0,w,h);
      ctx.strokeStyle=ink;ctx.globalAlpha=.16;ctx.lineWidth=.8;
      ctx.beginPath();
      for(const edge of view.edges){
        const a=placed.get(edge.source),b=placed.get(edge.target);
        if(!a||!b||hidden.has(edge.source)||hidden.has(edge.target))continue;
        const ax=x+(a.x+a.width/2)*z,ay=y+(a.y+a.height/2)*z;
        const bx=x+(b.x+b.width/2)*z,by=y+(b.y+b.height/2)*z;
        if(Math.max(ax,bx)<0||Math.min(ax,bx)>w||Math.max(ay,by)<0||Math.min(ay,by)>h)continue;
        ctx.moveTo(ax,ay);
        if(view.flow.layout==='LR')ctx.bezierCurveTo((ax+bx)/2,ay,(ax+bx)/2,by,bx,by);
        else ctx.bezierCurveTo(ax,(ay+by)/2,bx,(ay+by)/2,bx,by);
      }
      ctx.stroke();
      const names:{text:string;left:number;top:number;width:number;height:number;depth:number}[]=[],byId=nodeIndex(view);
      const shown=[...placed].flatMap(([id,p])=>{const node=byId.get(id);return !node||hidden.has(id)?[]:[{id,p,node,depth:depthOf(byId,node)}];}).sort((a,b)=>a.depth-b.depth);
      for(const {id,p,node,depth} of shown){
        const left=x+p.x*z,top=y+p.y*z,bw=Math.max(1,p.width*z),bh=Math.max(1,p.height*z);
        if(left>w||top>h||left+bw<0||top+bh<0)continue;
        ctx.fillStyle=id===active?accent:ink;
        // An open folder is a floor. What stands on it has to stay visible.
        const floor=node.kind==='group'&&!node.collapsed;
        ctx.globalAlpha=floor?.09:id===active?1:node.kind==='group'?.5:.68;
        ctx.fillRect(left,top,bw,bh);
        if(node.link){ctx.globalAlpha=1;ctx.strokeStyle=link;ctx.lineWidth=1.5;ctx.strokeRect(left,top,bw,bh);}
        if(node.kind==='group')names.push({text:itemTitle(node.title),left,top,width:bw,height:bh,depth});
        if(id===active){ctx.strokeStyle=accent;ctx.lineWidth=2;ctx.strokeRect(left-3,top-3,bw+6,bh+6);}
      }
      // Folder names keep a readable size. Outer ones first; one that would cover another waits until the board is closer.
      const used:{left:number;top:number;right:number;bottom:number}[]=[];
      ctx.textBaseline='middle';
      for(const {text,left,top,width,height,depth} of names){
        const size=depth?11:13;ctx.font=(depth?'500 ':'600 ')+size+'px '+getComputedStyle(frame).fontFamily;
        if(width<44||height<16||!text)continue;
        let said=text;const room=Math.max(width-8,depth?0:140);
        while(said.length>2&&ctx.measureText(said).width>room-10)said=said.replace(/…$/,'').slice(0,-1)+'…';
        const w=ctx.measureText(said).width+10,at={left:left+4,top:top+4,right:left+4+w,bottom:top+4+size+7};
        if(used.some(u=>at.left<u.right+3&&at.right+3>u.left&&at.top<u.bottom+2&&at.bottom+2>u.top))continue;
        used.push(at);
        ctx.globalAlpha=.88;ctx.fillStyle=paper;ctx.beginPath();ctx.roundRect(at.left,at.top,w,size+7,4);ctx.fill();
        ctx.globalAlpha=1;ctx.fillStyle=ink;ctx.fillText(said,at.left+5,at.top+(size+7)/2+.5);
      }
    }
    draw();
    const observer=new ResizeObserver(draw);observer.observe(frame);
    return ()=>observer.disconnect();
  },[x,y,z,view,placed,hidden,active,root,ink,paper,accent,link]);
  return <canvas ref={canvas} className="canvas-overview" aria-hidden="true"/>;
}
