/** @jsxRuntime automatic */
import {boardAcceptsInput} from './canvasKeys.ts';
import {contrastText,isDrawn,localeTag,luminance,mix,onScale,skinOf,type FlowNode,type ResolvedNodeStyle,type ScaleControl,type Skin,type SkinPart} from '@aflow/core';
import {useContext,useRef,useState,type CSSProperties,type KeyboardEvent,type PointerEvent,type ReactNode} from 'react';
import {ideaText} from './ideaTools.ts';
import {getAppLocale,ui} from './i18n.ts';
import {controlOps,picking} from './inputs.ts';
import {PickMenu} from './PickMenu.tsx';
import {NodeEditing} from './NodeInput.tsx';

type Glyph='pick'|'scale'|'text'|'file'|'idea'|'ai'|'make'|'human'|'gate'|'task'|'end';
/** What a node is, in one color and one sign. */
export function partOf(node:FlowNode):{part:SkinPart;glyph:Glyph}{
  switch(node.kind){
    case 'agent':return isDrawn(node.makes)?{part:'make',glyph:'make'}:{part:'ai',glyph:'ai'};
    case 'approval':return {part:'human',glyph:'human'};
    case 'decision':case 'gate':return {part:'gate',glyph:'gate'};
    case 'task':return {part:'make',glyph:'task'};
    case 'start':case 'end':return {part:'gate',glyph:'end'};
    case 'draft':return {part:'gate',glyph:'idea'};
    default:return node.files?.length||node.control?.kind==='file'?{part:'file',glyph:'file'}:{part:'input',glyph:node.control?.kind==='pick'?'pick':node.control?.kind==='scale'?'scale':'text'};
  }
}
/** Colors for a skin. One the user gave the node wins, moved only as far as it takes to be seen. */
export function skinLook(look:ResolvedNodeStyle,node:FlowNode,skin:Skin,dark:boolean):ResolvedNodeStyle{
  const own=skin.parts![dark?'dark':'light'][partOf(node).part],gate=node.kind==='gate',fill=node.style?.fill??(gate?mix(own,skin.canvas?.[dark?'dark':'light']??(dark?'#1c1c1f':'#ffffff'),.86):own);
  const socket=node.style?.fill&&luminance(fill)<.02&&dark?mix(fill,'#ffffff',.4):node.style?.fill??own;
  return {...look,shape:'rounded',fill,border:gate?own:'none',border_width:gate?1.25:0,text:gate?contrastText(fill):dark?'#f1eff3':'#1a1a1f',socket,bold:true,italic:false,underline:false,strike:false,align:gate?'center':'left',font_size:13};
}
const signs:Record<Glyph,ReactNode>={
  pick:<><path d="M4 6h8M4 10h5"/><path d="m10.5 9.5 1.5 1.5 2-3"/></>,
  scale:<><path d="M3 5.500h10M3 10.500h10"/><circle cx="6" cy="5.5" r="1.8" fill="currentColor"/><circle cx="10.5" cy="10.5" r="1.8" fill="currentColor"/></>,
  text:<path d="M4 4.500h8M8 4.500v7.5"/>,
  file:<path d="M4.5 2.500h4.700l2.8 2.800v8.200H4.500zM9 2.700v2.800h2.8"/>,
  idea:<path d="M6 11.500h4M6.5 13.500h3M8 2.500a4 4 0 0 0-2.4 7.200c.3.3.4.9.4 1.300h4c0-.4.1-1 .4-1.300A4 4 0 0 0 8 2.500z"/>,
  ai:<path d="M8 2.500c.5 3.2 1.8 4.6 5 5.1-3.2.5-4.5 1.9-5 5.1-.5-3.2-1.8-4.6-5-5.1 3.2-.5 4.5-1.9 5-5.100Z" fill="currentColor"/>,
  make:<><rect x="2.5" y="3.5" width="11" height="9" rx="2"/><path d="m3.5 11 3-3 2.2 2 1.6-1.4 2.7 2.6"/></>,
  human:<><circle cx="8" cy="5.3" r="2.5"/><path d="M3.5 13c.6-2.6 2.3-3.9 4.5-3.900s3.9 1.3 4.5 3.9"/></>,
  gate:<path d="M3 8h3.500M6.5 8C9 8 9 4.5 11.5 4.500H13M6.5 8C9 8 9 11.5 11.5 11.500H13"/>,
  task:<path d="m3.5 5 3 3-3 3M8.5 11.500h4"/>,
  end:<circle cx="8" cy="8" r="3.5" fill="currentColor"/>,
};
const Sign=({of}:{of:Glyph})=><svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{signs[of]}</svg>;

/** A room: corners that start turning early, so the card has no straight bend. */
export function hullPath(w:number,h:number){
  const r=Math.min(24,h/2-2),q=r*.45;
  return ['M',r,0,'H',w-r,'C',w-q,0,w,q,w,r,'V',h-r,'C',w,h-q,w-q,h,w-r,h,'H',r,'C',q,h,0,h-q,0,h-r,'V',r,'C',0,q,q,0,r,0,'Z'].join(' ');
}

/** How round a card is in a skin. The light of a working node and the ring of a chosen one follow it. */
export const skinRound=(skin:string)=>({colony:24,stack:24,paragraphic:10,rack:6,hobbyist:9,blueprint:0,editorial:0} as Record<string,number>)[skin]??12;
export const roundBox=(w:number,h:number,r:number)=>'M'+r+' 0H'+(w-r)+'a'+[r,r,0,0,1,r,r].join(' ')+'V'+(h-r)+'a'+[r,r,0,0,1,-r,r].join(' ')+'H'+r+'a'+[r,r,0,0,1,-r,-r].join(' ')+'V'+r+'a'+[r,r,0,0,1,r,-r].join(' ')+'Z';

/** A value that can be turned right on the node. It is saved once, when the hand lets go. */
function Turn({node,control,title,open}:{node:FlowNode;control:ScaleControl;title:string;open:boolean}){
  const given=useContext(NodeEditing),box=useRef<HTMLDivElement>(null),[held,hold]=useState<number>(),live=useRef<number>(undefined);
  const value=held??control.value,free=open&&!!given,part=(value-control.min)/(control.max-control.min);
  const display=new Intl.NumberFormat(localeTag(getAppLocale()),{useGrouping:false,maximumFractionDigits:6}).format(value)+(control.unit??'');
  const save=(value:number)=>{if(value!==control.value)given!.edit(controlOps(node,{...control,value}));};
  function start(e:PointerEvent){
    if(!free||e.button)return;
    e.stopPropagation();e.preventDefault();box.current?.closest<HTMLElement>('.react-flow__node')?.focus({preventScroll:true});
    // A bar follows the hand. A knob listens to one direction only, the one the hand sets out in: up and right are more. Shift goes slowly.
    const r=box.current!.getBoundingClientRect(),round=getComputedStyle(box.current!).getPropertyValue('--knob').trim()==='1',range=control.max-control.min;
    let from=control.value,x=e.clientX,y=e.clientY,way:'x'|'y'|undefined,slow=e.shiftKey;
    // Where the bar stands beside the number, only the bar counts.
    const beside=!round&&getComputedStyle(box.current!,'::after').display!=='none',left=beside?box.current!.firstElementChild!.getBoundingClientRect().right+9*r.width/box.current!.offsetWidth:r.left;
    const at=(e:{clientX:number;clientY:number})=>onScale(control,round?from+(way==='x'?e.clientX-x:y-e.clientY)/(slow?900:180)*range:control.min+Math.max(0,Math.min(1,(e.clientX-left)/(r.right-left)))*range);
    // A plain click picks the node. Only a pull changes the value.
    const move=(e:globalThis.PointerEvent)=>{
      if(!boardAcceptsInput(box.current))return;
      if(round&&!way){
        if(Math.hypot(e.clientX-x,e.clientY-y)<4)return;
        way=Math.abs(e.clientX-x)>Math.abs(e.clientY-y)?'x':'y';x=e.clientX;y=e.clientY;box.current?.setAttribute('data-way',way);document.documentElement.style.cursor=way==='x'?'ew-resize':'ns-resize';
      }
      if(round&&slow!==e.shiftKey){from=live.current??from;x=e.clientX;y=e.clientY;slow=e.shiftKey;}
      if(live.current!==undefined||Math.hypot(e.clientX-x,e.clientY-y)>2||way)hold(live.current=at(e));};
    const stop=(e:globalThis.PointerEvent)=>{window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',stop);window.removeEventListener('pointercancel',stop);box.current?.removeAttribute('data-way');document.documentElement.style.cursor='';
      if(e.type==='pointerup'&&boardAcceptsInput(box.current)&&live.current!==undefined)save(live.current);live.current=undefined;hold(undefined);};
    window.addEventListener('pointermove',move);window.addEventListener('pointerup',stop);window.addEventListener('pointercancel',stop);
  }
  const key=(e:KeyboardEvent)=>{const by={ArrowRight:1,ArrowUp:1,ArrowLeft:-1,ArrowDown:-1}[e.key];if(!by||!free)return;e.preventDefault();e.stopPropagation();save(onScale(control,control.value+by*control.step));};
  return <div ref={box} className={'face-turn'+(free?' nodrag nopan':'')} role="slider" tabIndex={free?0:-1} aria-label={title} aria-valuemin={control.min} aria-valuemax={control.max} aria-valuenow={value} aria-valuetext={display} aria-disabled={!free||undefined}
    style={{'--v':part*100+'%','--n':part*100} as CSSProperties} onPointerDown={start} onKeyDown={key} onDoubleClick={e=>e.stopPropagation()}><b>{display}</b></div>;
}
function Choose({node,title,open}:{node:FlowNode;title:string;open:boolean}){
  const given=useContext(NodeEditing),control=node.control;
  if(control?.kind!=='pick')return null;
  const names=control.picked.flatMap(at=>control.options[at]?.name||[]);
  const said=names.length?new Intl.ListFormat(localeTag(getAppLocale()),{style:'short'}).format(names):ui('고르기');
  return open&&given?<PickMenu control={control} title={title} said={said} pick={at=>given.edit(controlOps(node,picking(control,at)))}><b>{said}</b></PickMenu>:<span className="face-pick"><b>{said}</b></span>;
}

/** Everything a card says in a skin: a sign, the name, and the value it stands for. Who does it stands on the edge of the card. */
export function SkinFace({item,gate,free,title,name,by,box}:{item:FlowNode;/** What a gate says. */gate?:string;/** Its value may be changed right here. */free:boolean;title:ReactNode;name:string;by?:string;box:CSSProperties}){
  const {glyph}=partOf(item),control=item.control;
  if(gate)return <div className="face is-gate" style={box} title={ui(gate==='AND'?'모두 끝나면 지나갑니다':'하나라도 끝나면 지나갑니다')}><span className="face-sign"><Sign of={glyph}/></span><b>{gate}</b></div>;
  const said=item.answer?.trim()||(item.kind==='note'||item.kind==='draft'?ideaText(item.body).trim().replace(/\s+/g,' '):'');
  const value=control?.kind==='scale'?<Turn node={item} control={control} title={name} open={free}/>:control?.kind==='pick'?<Choose node={item} title={name} open={free}/>:said&&!item.files?.length?<span className="face-words" title={said}>{said}</span>:null;
  const who=by?<span className="face-who">{by}</span>:null;
  return <div className={'face'+(value||who?'':' is-lone')} style={box}><span className="face-sign"><Sign of={glyph}/></span><div className="face-name">{title}</div>{who}{value}</div>;
}
export {skinOf};
