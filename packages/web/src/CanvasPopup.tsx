import {useLayoutEffect,useRef,type ReactNode} from 'react';
import {boardAcceptsInput} from './canvasKeys.ts';
import {createPortal} from 'react-dom';

export type PopupPoint={x:number;y:number};
export function popupOffset(at:number,size:number,limit:number){
  const start=at+size+12<=limit?at+4:at-size-4;
  return Math.max(8,Math.min(limit-size-8,start));
}

// Render in the canvas, outside the scaled viewport, even for a card deep inside a module.
export function CanvasPopup({canvas,point,className,label,children,dismiss}:{
  canvas:HTMLElement;point:PopupPoint;className:string;label:string;children:ReactNode;dismiss:(why?:'escape')=>void;
}){
  const ref=useRef<HTMLElement>(null);
  const latest=useRef(dismiss);
  latest.current=dismiss;
  useLayoutEffect(()=>{
    const el=ref.current!;
    function position(){
      if(!boardAcceptsInput(canvas))return;
      const b=canvas.getBoundingClientRect();
      el.style.left=popupOffset(point.x-b.left,el.offsetWidth,canvas.clientWidth)+'px';
      el.style.top=popupOffset(point.y-b.top,className==='relation-popup'?Math.max(220,el.offsetHeight):el.offsetHeight,canvas.clientHeight)+'px';
    }
    position();
    const observer=new ResizeObserver(position);
    observer.observe(canvas);observer.observe(el);
    const outside=(e:Event)=>{
      if(boardAcceptsInput(canvas)&&e.target instanceof Node&&!el.contains(e.target))latest.current();
    };
    const escape=(e:KeyboardEvent)=>{
      if(!boardAcceptsInput(canvas)||e.key!=='Escape'||e.isComposing||e.keyCode===229)return;
      e.stopPropagation();e.preventDefault();latest.current('escape');canvas.focus({preventScroll:true});
    };
    document.addEventListener('pointerdown',outside,true);
    document.addEventListener('wheel',outside,true);
    document.addEventListener('keydown',escape,true);
    el.focus({preventScroll:true});
    return ()=>{
      observer.disconnect();
      document.removeEventListener('pointerdown',outside,true);
      document.removeEventListener('wheel',outside,true);
      document.removeEventListener('keydown',escape,true);
    };
  },[canvas,point.x,point.y,className]);
  return createPortal(<aside ref={ref} tabIndex={-1} aria-label={label}
    className={'studio-panel canvas-popup nodrag nopan nowheel '+className}
    onPointerDown={e=>e.stopPropagation()} onClick={e=>e.stopPropagation()}
    onDoubleClick={e=>e.stopPropagation()} onContextMenu={e=>{e.preventDefault();e.stopPropagation();}}
    onKeyDown={e=>e.stopPropagation()}>{children}</aside>,canvas);
}
