import {useLayoutEffect,useRef,type RefObject} from 'react';
import {useReactFlowStoreApi} from '@xyflow/react';
import {pulseMetrics,pulseTriangle,visibleSegments} from './flowDisplay.ts';

type PulseProps={
  x?:number;
  y?:number;
  path:string;
  running?:boolean;
  reverse?:boolean;
  both?:boolean;
  active?:boolean;
  /** Where the line steps over others, measured along it. */
  steps?:[from:number,to:number][];
  /** One path on each of those steps, to draw on while an arrow passes over it. */
  decks?:RefObject<(SVGPathElement|null)[]>;
  /** Where another line covers most of this one. Arrows shrink away there, or only splinters of them would show. */
  under?:[from:number,to:number][];
};
type Frame=(t:number)=>void;
const pulses=new Set<Frame>();
let frame=0;
function tick(time:number){
  for(const run of pulses)run(time);
  frame=pulses.size?requestAnimationFrame(tick):0;
}

// One clock and one filled path per moving link. SVG supplies the position and
// tangent on the original curve, without per-arrow motion paths or timers.
// Arrows belong to their line: what covers the line covers them, and only the steps of the line itself carry them over others.
export function FlowPulse({path,running=false,reverse=false,both=false,active=false,steps,decks,under,x=0,y=0}:PulseProps){
  const line=useRef<SVGPathElement>(null);
  const ink=useRef<SVGPathElement>(null);
  const {viewportStore}=useReactFlowStoreApi();
  const fill=`var(--${running?'run':'flow'}-${active?'active':'triangle'})`,places=JSON.stringify([steps??[],under??[]]);
  useLayoutEffect(()=>{
    const el=line.current,marker=ink.current;
    if(!el||!marker||!el.getTotalLength)return;
    const canvas=el.closest('.canvas');
    const [over,hidden]:[number,number][][]=JSON.parse(places),tops=over.map((_,i)=>decks?.current[i]);
    for(const top of tops){top?.setAttribute('fill',fill);top?.toggleAttribute('data-active',active);}
    const draw=(d:string,on:string[])=>{
      marker.setAttribute('d',d);
      tops.forEach((top,i)=>{if(top&&(top.getAttribute('d')??'')!==on[i])top.setAttribute('d',on[i]);});
    };
    const leave=()=>{for(const top of tops)top?.removeAttribute('d');},clear=()=>{marker.removeAttribute('d');leave();};
    let length:number|undefined,gone=false;
    const reduced=matchMedia('(prefers-reduced-motion: reduce)');
    let slots:number[]=[],stride=0,scale=0,period=1,dirty=true,fixed=false;
    const offset=Array.from(path.slice(0,30)).reduce((k,ch)=>(k*31+ch.charCodeAt(0))%997,0)/997;
    const position=(at:number)=>el.getPointAtLength(at);
    function run(ms:number){
      if(!el||!marker)return;
      // While cards glide the wire changes on every frame. Its geometry is read once it has settled.
      if(dirty&&canvas?.hasAttribute('data-folding')){
        // Without motion nobody asks again, so it does so itself.
        if(reduced.matches&&!gone)requestAnimationFrame(()=>{if(!gone)run(0);});
        return;
      }
      length??=el.getTotalLength();
      if(dirty){
        const matrix=el.getScreenCTM();
        if(!matrix)return;
        const zoom=Math.hypot(matrix.a,matrix.b);
        const metric=pulseMetrics(length,zoom,running,both);
        scale=metric.scale;
        fixed=metric.fixed;
        stride=length/Math.max(1,metric.count);
        period=1000*metric.duration/Math.max(1,metric.count);
        slots=visibleSegments(metric.count,stride,position,matrix,innerWidth,innerHeight);
        if(!slots.length)clear();
        dirty=false;
      }
      if(!slots.length)return;
      const phase=reduced.matches||fixed ? .5 : (ms/period+offset)%1;
      let d='';
      const on=over.map(()=>'');
      for(const slot of slots){
        const back=both?slot<Math.round(length/stride)/2:reverse;
        const at=(slot+(back?1-phase:phase))*stride;
        const step=over.findIndex(([from,to],i)=>tops[i]&&at>from-scale&&at<to+scale);
        if(step>=0){on[step]+=pulseTriangle(position,length,at,scale,back);continue;}
        const seen=hidden.reduce((k,[from,to])=>Math.min(k,Math.max(from-at,at-to,0)/scale),1);
        if(seen>.2)d+=pulseTriangle(position,length,at,scale*seen,back);
      }
      draw(d,on);
      if(fixed)pulses.delete(run); // A viewport change reactivates the line.
    }
    function activate(){
      dirty=true;
      if(reduced.matches){pulses.delete(run);run(0);}
      else {pulses.add(run);if(!frame)frame=requestAnimationFrame(tick);}
    }
    // Arrows of the old path would stay behind in the air. A line pulled by hand takes them along at once.
    if(canvas?.hasAttribute('data-folding'))clear();
    else if(marker.hasAttribute('d'))run(performance.now());
    const stop=viewportStore.subscribe(activate);
    reduced.addEventListener('change',activate);
    activate();
    return ()=>{
      gone=true;leave();stop();reduced.removeEventListener('change',activate);pulses.delete(run);
      if(!pulses.size&&frame){cancelAnimationFrame(frame);frame=0;}
    };
  },[path,running,reverse,both,active,fill,places,decks,viewportStore,x,y]);
  return <g transform={'translate('+x+' '+y+')'} className={'edge-flow '+(running?'is-run':'is-flow')} aria-hidden="true" pointerEvents="none">
    <path ref={line} d={path} fill="none" stroke="none"/>
    <path ref={ink} className="flow-triangle" data-active={active?true:undefined}
      fill={fill} stroke="none"/>
  </g>;
}
