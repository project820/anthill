/** @jsxRuntime automatic */
import {useId,useRef,useState,type KeyboardEvent,type ReactNode} from 'react';
import type {PickControl} from '@aflow/core';
import {Icon} from './icons.tsx';
import {anchorPanel,useAnchoredPanel} from './popover.ts';

/** The choices of a node, dropping down from it. With several to pick it stays open until the hand goes elsewhere. */
export function PickMenu({control,title,said,pick,children}:{control:PickControl&{optional?:boolean};title:string;said:string;pick:(at:number)=>unknown;children:ReactNode}){
  const id=useId(),spot=useRef<HTMLSpanElement>(null),panel=useRef<HTMLDivElement>(null),[open,setOpen]=useState(false),many=!!control.many;
  useAnchoredPanel(open,spot,panel,220,true);
  const keys=(e:KeyboardEvent<HTMLDivElement>)=>{
    e.stopPropagation();
    const step={ArrowDown:1,ArrowUp:-1}[e.key];
    if(!step)return;
    e.preventDefault();
    const all=[...panel.current!.querySelectorAll('button')];
    all[(all.indexOf(document.activeElement as HTMLButtonElement)+step+all.length)%all.length]?.focus();
  };
  return <span ref={spot} className="face-pick nodrag nopan" onPointerDown={e=>e.stopPropagation()} onClick={e=>e.stopPropagation()} onDoubleClick={e=>e.stopPropagation()}>{children}
    <button type="button" aria-haspopup="menu" aria-expanded={open} aria-label={title+' · '+said} title={said} popoverTarget={id} onKeyDown={e=>{if(e.key!=='Escape')e.stopPropagation();}}/>
    <div ref={panel} id={id} popover="auto" role="menu" aria-label={title} className="pick-menu nowheel" onKeyDown={keys}
      onBeforeToggle={e=>{if(e.newState==='open')anchorPanel(spot.current,panel.current,220,true);}}
      onToggle={e=>{const on=e.newState==='open';setOpen(on);if(on)requestAnimationFrame(()=>(panel.current?.querySelector<HTMLElement>('[aria-checked=true]')??panel.current?.querySelector<HTMLElement>('button'))?.focus());}}>
      {open&&control.options.map((o,i)=>{const on=control.picked.includes(i);return <button key={i} type="button" role={many?'menuitemcheckbox':'menuitemradio'} aria-checked={on} title={o.text}
        onClick={()=>{if(many||!on||control.optional)pick(i);if(!many)panel.current?.hidePopover();}}><span className={'pick-box'+(many?' is-many':'')}>{on&&<Icon name="check" size={11}/>}</span>{o.name}</button>;})}
    </div></span>;
}
