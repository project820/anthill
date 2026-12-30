/** @jsxRuntime automatic */
import { ui } from './i18n.ts';
import {useCallback,useEffect,useState,useSyncExternalStore,type CSSProperties,type KeyboardEvent,type PointerEvent} from 'react';
import {Icon} from './icons.tsx';

const key='anthill.side',least=280,SLIDE_MS=320;
type Side={width?:number;open:boolean};
const read=():Side=>{try{const saved=JSON.parse(localStorage.getItem(key)??'null');if(saved&&typeof saved==='object')return {width:typeof saved.width==='number'?saved.width:undefined,open:saved.open!==false};}catch{/* An unreadable size is no size. */}return {open:true};};

/** The panel beside the board: as wide as the user likes, or out of the way. */
export function useSide(){
  const [side,set]=useState(read);
  const keep=useCallback((next:Partial<Side>)=>set(now=>{const all={...now,...next};localStorage.setItem(key,JSON.stringify(all));return all;}),[]);
  // It slides only when it is opened or closed. Dragging its edge or resizing the window follows at once.
  const [sliding,slide]=useState(false);
  const setOpen=useCallback((open:boolean)=>{if(open!==read().open)slide(true);keep({open});},[keep]);
  useEffect(()=>{if(!sliding)return;const timer=setTimeout(()=>slide(false),SLIDE_MS);return ()=>clearTimeout(timer);},[sliding,side.open]);
  return {...side,sliding,setOpen,resize:(width?:number)=>keep({width}),
    style:(side.width?{'--side-open':'min('+side.width+'px, 70vw)'}:undefined) as CSSProperties|undefined};
}

export function SideGrip({resize,close}:{resize:(width?:number)=>void;close:()=>void}){
  const most=()=>Math.round((document.querySelector('.editor-columns')?.clientWidth??1200)*.7);
  const now=(el:Element)=>el.closest('.inspector')!.getBoundingClientRect().width;
  function drag(e:PointerEvent<HTMLDivElement>){
    if(e.button!==0)return;
    e.preventDefault();
    const grip=e.currentTarget,columns=grip.closest<HTMLElement>('.editor-columns')!,before=columns.style.getPropertyValue('--side-open'),right=grip.closest('.inspector')!.getBoundingClientRect().right;
    grip.setPointerCapture(e.pointerId);grip.toggleAttribute('data-held',true);
    let width=0;
    const move=(m:globalThis.PointerEvent)=>{width=right-m.clientX;columns.style.setProperty('--side-open',Math.max(least,Math.min(most(),width))+'px');};
    const end=()=>{
      grip.removeEventListener('pointermove',move);grip.removeEventListener('lostpointercapture',end);grip.toggleAttribute('data-held',false);
      // Pushed against the edge, it closes, and opens again as wide as it was.
      if(width&&width<least*.55){columns.style.setProperty('--side-open',before);close();}
      else if(width)resize(Math.round(Math.max(least,Math.min(most(),width))));
    };
    grip.addEventListener('pointermove',move);grip.addEventListener('lostpointercapture',end);
  }
  function step(e:KeyboardEvent<HTMLDivElement>){
    const by=e.key==='ArrowLeft'?24:e.key==='ArrowRight'?-24:0;
    if(!by)return;
    e.preventDefault();resize(Math.max(least,Math.min(most(),Math.round(now(e.currentTarget)+by))));
  }
  return <div className="side-grip" role="separator" aria-orientation="vertical" aria-label={ui("오른쪽 칸 폭 조절")} tabIndex={0} title={ui("끌어서 폭 조절 · 두 번 누르면 원래 폭")}
    onPointerDown={drag} onKeyDown={step} onDoubleClick={()=>resize(undefined)}/>;
}
/** Opens and closes from the same place, so the pointer never has to go looking for it. */
export const SideToggle=({open,toggle}:{open:boolean;toggle:()=>void})=>{
  const label=open?ui('오른쪽 칸 접기'):ui('오른쪽 칸 열기');
  return <button type="button" className="side-toggle icon-button" aria-label={label} title={label} aria-expanded={open} aria-controls="board-side" onClick={toggle}><Icon name="panel"/></button>;
};

const small=typeof window==='undefined'?undefined:window.matchMedia?.('(max-width: 640px)');
/** The window is too narrow for the panel to stand beside the board. It comes below it then. */
export const useNarrow=()=>useSyncExternalStore(useCallback((heard:()=>void)=>{small?.addEventListener('change',heard);return ()=>small?.removeEventListener('change',heard);},[]),()=>!!small?.matches,()=>false);
