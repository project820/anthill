import { ui, useLanguage } from './i18n.ts';
import {memo,useCallback,useEffect,useId,useMemo,useRef,useState,type CSSProperties} from 'react';
import {boardAcceptsInput} from './canvasKeys.ts';
import {marked} from './BoardSearch.tsx';
import {Icon} from './icons.tsx';
import {itemTitle} from './labels.ts';
import {touched} from './shelf.ts';

export type LinkChoice={id:string;title:string;updated_at?:string};
export type LinkRow=LinkChoice&{/** Why it cannot be picked. */reason?:string};
const wordsOf=(query:string)=>query.normalize('NFC').toLowerCase().split(/\s+/).filter(Boolean);

/** The boards with every word in their name, in the order given. Those that cannot be picked come last. */
export function linkRows(boards:readonly LinkChoice[],current:string,blocked:ReadonlyMap<string,string>,query=''):LinkRow[]{
  const words=wordsOf(query),rows=boards.filter(board=>{
    if(board.id===current)return false;
    const title=itemTitle(board.title).normalize('NFC').toLowerCase();
    return words.every(word=>title.includes(word));
  }).map((board):LinkRow=>({...board,reason:blocked.get(board.id)}));
  return [...rows.filter(row=>row.reason===undefined),...rows.filter(row=>row.reason!==undefined)];
}
/** Where a key leads in a list of this length. Nothing for a key that does not move. */
export function stepTo(key:string,at:number,length:number):number|undefined{
  const to={ArrowDown:at+1,ArrowUp:at-1,Home:0,End:length-1}[key];
  return to===undefined?undefined:Math.max(0,Math.min(length-1,to));
}

const Choice=memo(function Choice({row,id,on,query,aim,pick}:{row:LinkRow;id:string;on:boolean;query:string;aim:(board:string)=>void;pick:(row:LinkRow)=>void}){
  useLanguage();
  const title=itemTitle(row.title);
  return <li id={id} role="option" aria-selected={on} aria-disabled={row.reason!==undefined||undefined} title={title} onPointerMove={()=>aim(row.id)} onClick={()=>pick(row)}>
    <Icon name="flow" size={14}/><b>{marked(title,wordsOf(query))}</b>
    {row.reason!==undefined?<small>{ui(row.reason)}</small>:row.updated_at&&<time dateTime={row.updated_at}>{touched(row.updated_at)}</time>}
  </li>;
});

/** Picks the board to link, inside the menu of the canvas. */
export function BoardLinkPicker({boards,current,blocked,pick,back}:{boards:LinkChoice[];current:string;/** Boards that cannot be picked, and why. */blocked:ReadonlyMap<string,string>;pick:(id:string)=>void;back?:()=>void}){
  const locale=useLanguage();
  const id=useId(),input=useRef<HTMLInputElement>(null),list=useRef<HTMLUListElement>(null),latest=useRef({pick,back});
  const [query,setQuery]=useState(''),[aimed,aim]=useState<string>();
  latest.current={pick,back};
  const total=useMemo(()=>linkRows(boards,current,blocked).length,[boards,current,blocked]);
  const rows=useMemo(()=>linkRows(boards,current,blocked,query),[boards,current,blocked,query,locale]),at=Math.max(0,rows.findIndex(row=>row.id===aimed));
  const choose=useCallback((row?:LinkRow)=>{if(row&&row.reason===undefined)latest.current.pick(row.id);},[]);
  // The menu around it takes the focus when it opens, so this waits until that is done.
  useEffect(()=>input.current?.focus({preventScroll:true}),[]);
  const returns=!!back;
  useEffect(()=>{
    if(!returns)return;
    // The menu closes itself on Escape. Here that key only goes one step back.
    const key=(e:KeyboardEvent)=>{
      if(!boardAcceptsInput(input.current)||e.key!=='Escape'||e.isComposing||e.keyCode===229||!(e.target instanceof Node&&input.current?.closest('.link-picker')?.contains(e.target)))return;
      e.preventDefault();e.stopPropagation();latest.current.back?.();
    };
    window.addEventListener('keydown',key,true);
    return ()=>window.removeEventListener('keydown',key,true);
  },[returns]);
  const go=(to:number)=>{aim(rows[to]?.id);list.current?.children[to]?.scrollIntoView({block:'nearest'});};
  return <div className="link-picker" style={{'--rows':Math.max(2,Math.min(8,total))} as CSSProperties}>
    <label className="link-find"><Icon name="search" size={14}/>
      <input ref={input} type="text" role="combobox" aria-expanded aria-autocomplete="list" aria-controls={id} aria-activedescendant={rows[at]&&id+at} aria-label={ui('링크할 보드 찾기')} placeholder={ui('보드 이름으로 찾기')}
        autoComplete="off" spellCheck={false} readOnly={!total} value={query} onChange={e=>{setQuery(e.target.value);aim(undefined);list.current?.scrollTo(0,0);}} onKeyDown={e=>{
          if(e.nativeEvent.isComposing||e.nativeEvent.keyCode===229)return;
          if(e.key==='Enter'){e.preventDefault();choose(rows[at]);return;}
          const to=rows.length&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&!e.shiftKey?stepTo(e.key,at,rows.length):undefined;
          if(to!==undefined){e.preventDefault();go(to);}
        }}/></label>
    {rows.length?<ul ref={list} id={id} role="listbox" aria-label={ui('링크할 보드')} onPointerDown={e=>e.preventDefault()}>
      {rows.map((row,i)=><Choice key={row.id} row={row} id={id+i} on={i===at} query={query} aim={aim} pick={choose}/>)}</ul>:
      <p id={id} role="status">{total?ui('‘{0}’이 들어간 보드가 없습니다.',query.trim()):ui('링크할 다른 보드가 없습니다.')}</p>}
  </div>;
}
