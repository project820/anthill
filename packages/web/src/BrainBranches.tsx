import { ui } from './i18n.ts';
import {useLayoutEffect, useMemo, useRef, useState} from 'react';
import {adoptionMs,between,easeAdoption,type Adoption} from './brainMotion.ts';
import type {Box} from './diagram.ts';
import {Position,useReactFlow} from '@xyflow/react';
import type {BrainCandidate} from '@aflow/core';
import {branchLayout, branchViewport, branchWidth, liveBoxes, type LiveNode} from './brainLayout.ts';
import {curve} from './flowGeometry.ts';
import {ProposalCard,type ProposalActions} from './ProposalCard.tsx';
import './brainBranches.css';

export type Brainstorm={
  groups:OfferGroup[]; positions:Map<string,Box>; destinations:Map<string,Box>; move?:Adoption;
};
export type OfferGroup = ProposalActions & {
  turnId:string;
  anchorId:string; parentId?:string; ideas:BrainCandidate[]; pending:boolean;
};

// Interpolate model-space coordinates for both candidate and curve. CSS-only
// transitions move the button while leaving the connector at its destination.
function useCardMotion(keys:string[],destinations:Box[],snap:boolean){
  const prior=useRef(new Map<string,Box>());
  const [display,paint]=useState(new Map<string,Box>());
  const positions=JSON.stringify(destinations.map((b,i)=>[keys[i],b.x,b.y,b.height]));
  useLayoutEffect(()=>{
    const start=performance.now();
    const from=keys.map((key,i)=>prior.current.get(key)??destinations[i]);
    let frame=0;
    const draw=(t:number)=>{
      const k=Math.min(1,Math.max(0,(t-start)/adoptionMs));
      const current=new Map(keys.map((key,i)=>[key,k===1?destinations[i]:between(from[i],destinations[i],k)]));
      prior.current=current;
      paint(current);
      if(k<1)frame=requestAnimationFrame(draw);
    };
    if(snap||from.every((b,i)=>b?.x===destinations[i]?.x&&b?.y===destinations[i]?.y)){
      prior.current=new Map(keys.map((key,i)=>[key,destinations[i]]));
      if(!snap)paint(prior.current);
    }else frame=requestAnimationFrame(draw);
    return ()=>cancelAnimationFrame(frame);
  },[positions,snap]);
  return destinations.map((b,i)=>snap?b:display.get(keys[i])??b);
}

type BranchProps={
  nodes:LiveNode[];dark:boolean;seen:Set<string>;finalBoxes:Map<string,Box>;reduced:boolean;
  layout:'LR'|'TB'; activeId?:string; board:Brainstorm; transfer?:Adoption;
};

export function BrainBranches(props:BranchProps){
  const [prior,reserve]=useState<{key:string;end:number}>();
  const first=props.board.groups[0];
  const key=props.layout+first?.turnId;
  return <>{props.board.groups.map((brain,i)=><Branches key={brain.turnId} {...props} brain={brain}
    after={i>0&&prior?.key===key?prior.end:undefined}
    reserve={i===0?(end)=>reserve(old=>old?.key===key&&old.end===end?old:{key,end}):undefined}/>)}</>;
}

function Branches({brain,nodes,dark,activeId,seen,finalBoxes,board,transfer:move,reduced,layout,after,reserve}:
  BranchProps&{brain:OfferGroup;after?:number;reserve?:(end:number)=>void}){
  const active=activeId===brain.anchorId;
  const vertical=layout==='TB';
  const {positions,destinations}=board;
  const layer = useRef<HTMLDivElement>(null);
  const {getViewport,setViewport,viewportInitialized} = useReactFlow();
  const boxes = useMemo(() => liveBoxes(nodes),[nodes]);
  const anchor = boxes.get(brain.anchorId);
  const dragging=nodes.some(n=>n.dragging);
  const destination=dragging?anchor:finalBoxes.get(brain.anchorId)??anchor;
  const obstacles=dragging?boxes:finalBoxes;
  const ideas = brain.ideas.filter(idea => idea.status === 'open' && move?.idea!==idea.id);
  const keys = ideas.map(idea => idea.id);
  const waiting = brain.pending && !ideas.length;
  const signature = JSON.stringify([brain.anchorId,keys,waiting]);
  const [measured,setMeasured] = useState<{signature:string; heights:number[]}>();
  useLayoutEffect(() => {
    if (!layer.current) return;
    const cards = Array.from(layer.current.querySelectorAll<HTMLElement>('.brain-card'));
    const measure = () => {
      const heights = cards.map(card => card.offsetHeight);
      setMeasured(prev => prev?.signature === signature && heights.every((h,i)=>h===prev.heights[i])
        ? prev : {signature,heights});
    };
    measure();
    const observer = new ResizeObserver(measure);
    cards.forEach(card => observer.observe(card));
    return () => observer.disconnect();
  },[signature,!!anchor]);
  const ready = measured?.signature === signature;
  const heights = ready ? measured.heights : waiting ? [44] : ideas.map(()=>78);
  const offsets=useMemo(()=>new Map<string,number>(),[layout,brain.turnId]);
  const selected=move?.turn===brain.turnId&&move.node?obstacles.get(move.node):undefined;
  const order=brain.ideas.findIndex(c=>c.id===move?.idea);
  const slot=selected&&order>=0&&!dragging&&destination&&
    (vertical? Math.abs(selected.y-(destination.y+destination.height+68))<selected.height+14 :
       Math.abs(selected.x-(destination.x+destination.width+76))<branchWidth)
    ?{index:brain.ideas.slice(0,order).filter(c=>c.status==='open').length,box:selected}:undefined;
  const goals=destination?branchLayout(destination,[...obstacles.values()],heights,
    keys.map(id=>offsets.get(id)),slot,layout,after):[];
  const end=goals.length?Math.max(...goals.map(b=>vertical?b.y+b.height:b.x+b.width))+16:-Infinity;
  useLayoutEffect(()=>{reserve?.(end);},[end,layout,!!reserve,brain.turnId]);
  const animateKeys=waiting?['wait-'+brain.turnId]:keys;
  const cards=useCardMotion(animateKeys,goals,reduced||dragging);
  useLayoutEffect(()=>{
    if(!anchor)return;
    keys.forEach((key,i)=>{positions.set(key,cards[i]);destinations.set(key,goals[i]);});
    return ()=>keys.forEach(key=>{positions.delete(key);destinations.delete(key);});
  });
  useLayoutEffect(() => {
    if (!ready || !anchor || nodes.some(node=>node.dragging)) return;
    if(destination){
      offsets.clear();
      keys.forEach((id,i)=>offsets.set(id,vertical?goals[i].x-destination.x:goals[i].y-destination.y));
    }
  });
  useLayoutEffect(() => {
    const arrivals=animateKeys;
    if (!ready || !viewportInitialized || !arrivals.some(id=>!seen.has(id))) return;
    arrivals.forEach(id=>seen.add(id));
    // Consume even a skipped reveal so returning to an old selection never moves the camera.
    const frame = layer.current?.closest<HTMLElement>('.canvas');
    if (!active || !anchor || !frame || nodes.some(node=>node.dragging)) return;
    const toolbar = frame.querySelector<HTMLElement>('.canvas-toolbar');
    const tools = toolbar ? Math.max(72,frame.clientHeight-toolbar.offsetTop+10) : 72;
    const next=branchViewport(anchor,goals,getViewport(),frame.clientWidth,frame.clientHeight,tools,brain.parentId?boxes.get(brain.parentId)?.x:undefined);
    if(next)void setViewport(next,{duration:reduced?0:270,interpolate:'linear',ease:easeAdoption});
  });
  if (!anchor || !cards.length) return null;
  const x=vertical?anchor.x+anchor.width/2:anchor.x+anchor.width+10;
  const y=vertical?anchor.y+anchor.height+10:anchor.y+anchor.height/2;
  return <div ref={layer} className={'brain-branches'+(dark?' is-dark':'')} aria-label={ui("브레인스토밍 후보")} role="group">
    <svg className="brain-links" data-pending={brain.pending} aria-hidden="true" width="1" height="1">
      {cards.map((card,i) => {
        const tx=vertical?card.x+card.width/2:card.x;
        const ty=vertical?card.y:card.y+card.height/2;
        const path=curve(x,y,vertical?Position.Bottom:Position.Right,tx,ty,vertical?Position.Top:Position.Left,
          0,false,32);
        return <path key={keys[i] ?? 'pending'} className={brain.highlight && brain.highlight===keys[i] ? 'is-lit' : ''}
          d={path.d}/>;
      })}
    </svg>
    {cards.map((card,i) => {
      const idea = ideas[i];
      const style = {left:card.x,top:card.y,width:branchWidth};
      if (!idea) return <div key="pending" role="status" className="brain-card brain-wait" style={style}>{ui("생각을 펼치는 중")}</div>;
      return <ProposalCard key={idea.id} idea={idea} row={brain} style={style}/>;
    })}
  </div>;
}
