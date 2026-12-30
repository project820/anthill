import {useLayoutEffect,type RefObject} from 'react';

type Viewport={left:number;top:number;width:number;height:number};

/** Below the button, or above it when there is more room. Level with its right side, or with its left when that is given. */
export function placePanel(anchor:Pick<DOMRect,'right'|'top'|'bottom'>&{left?:number},viewport:Viewport,most=340){
  const edge=8,gap=6;
  const minX=viewport.left+edge,maxX=viewport.left+viewport.width-edge;
  const minY=viewport.top+edge,maxY=Math.max(minY,viewport.top+viewport.height-edge);
  const width=Math.max(0,Math.min(most,maxX-minX)),left=Math.max(minX,Math.min(anchor.left??anchor.right-width,maxX-width));
  const below=Math.min(maxY,Math.max(minY,anchor.bottom+gap)),above=Math.max(minY,Math.min(maxY,anchor.top-gap));
  const heightBelow=maxY-below,heightAbove=above-minY;
  if(heightAbove>heightBelow)return {left,top:above,width,maxHeight:heightAbove,above:true};
  if(heightBelow)return {left,top:below,width,maxHeight:heightBelow,above:false};
  return {left,top:minY,width,maxHeight:maxY-minY,above:false};
}

export function anchorPanel(button:HTMLElement|null,box:HTMLElement|null,most?:number,start=false){
  if(!button||!box)return;
  const viewport=window.visualViewport;
  const {left,top,width,maxHeight,above}=placePanel(((r)=>({top:r.top,bottom:r.bottom,right:r.right,...(start&&{left:r.left})}))(button.getBoundingClientRect()),{
    left:viewport?.offsetLeft??0,top:viewport?.offsetTop??0,
    width:viewport?.width??document.documentElement.clientWidth,height:viewport?.height??document.documentElement.clientHeight},most);
  Object.assign(box.style,{left:left+'px',top:top+'px',width:width+'px',maxHeight:maxHeight+'px'});
  box.toggleAttribute('data-above',above);
}

/** Keeps an open panel at its button while the window or the button moves. */
export function useAnchoredPanel(open:boolean,trigger:RefObject<HTMLElement|null>,panel:RefObject<HTMLElement|null>,most?:number,start=false){
  useLayoutEffect(()=>{
    const button=trigger.current;
    if(!open||!button||!panel.current)return;
    const place=()=>anchorPanel(button,panel.current,most,start);
    panel.current.scrollTop=0;
    place();
    const viewport=window.visualViewport,observer=new ResizeObserver(place),stop=new AbortController(),opts={signal:stop.signal};
    observer.observe(button);
    if(button.parentElement)observer.observe(button.parentElement);
    for(const name of ['resize','scroll'])for(const on of [window,viewport])on?.addEventListener(name,place,opts);
    return ()=>{observer.disconnect();stop.abort();};
  },[open,trigger,panel,most,start]);
}
