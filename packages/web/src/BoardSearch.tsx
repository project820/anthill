import { ui } from './i18n.ts';
import {useEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import type {BoardHit,BoardShelf,Flow} from '@aflow/core';
import type {Api} from './api.ts';
import {Icon} from './icons.tsx';
import {itemTitle} from './labels.ts';
import {touched} from './shelf.ts';

type Row={key:string;flow:Flow;node?:BoardHit['nodes'][number]};
/** Marks the words that were looked for. */
export function marked(text:string,words:string[]):ReactNode{
  const found=words.filter(Boolean).map(w=>w.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'));
  if(!found.length)return text;
  return text.split(new RegExp('('+found.join('|')+')','giu')).map((part,i)=>i%2?<mark key={i}>{part}</mark>:part);
}

/** Finds a board by its name, its project or anything written on its nodes. Without a word it lists the last ones. */
export function BoardSearch({api,flows,recent=flows,shelf,active,open,close}:{
  api:Pick<Api,'search'>;flows:Flow[];recent?:Flow[];shelf?:BoardShelf;active:string|null;open:(id:string,node?:string)=>void;close:()=>void;
}){
  const dialog=useRef<HTMLDialogElement>(null),list=useRef<HTMLDivElement>(null);
  const [query,setQuery]=useState(''),[result,setResult]=useState<{q:string;boards:BoardHit[];more:boolean}>(),[at,setAt]=useState(0),[error,setError]=useState('');
  const q=query.trim().normalize('NFC'),words=q.split(/\s+/);
  useEffect(()=>{const d=dialog.current!;d.showModal();return ()=>d.close();},[]);
  useEffect(()=>{
    setAt(0);
    if(!q)return;
    let live=true;
    const timer=window.setTimeout(()=>void api.search(q).then(found=>{if(live){setResult({q,...found});setError('');}})
      .catch((e:Error)=>{if(live)setError(e.message);}),110);
    return ()=>{live=false;window.clearTimeout(timer);};
  },[q,api]);
  const byId=useMemo(()=>new Map(flows.map(f=>[f.id,f])),[flows]);
  const projects=useMemo(()=>new Map(shelf?.projects.map(p=>[p.id,p.name])),[shelf]);
  // Titles are at hand. They answer at once while the contents are still being searched.
  const quick=useMemo(()=>q?flows.filter(f=>words.every(w=>f.title.normalize('NFC').toLowerCase().includes(w.toLowerCase()))).slice(0,40).map(f=>({id:f.id,nodes:[]})):[],[q,flows]);
  const boards=q?(result?.q===q?result.boards:quick):recent.filter(f=>f.id!==active).slice(0,12).map(f=>({id:f.id,nodes:[]}));
  const rows=boards.flatMap((hit):Row[]=>{const flow=byId.get(hit.id);return flow?[{key:hit.id,flow},...hit.nodes.map(node=>({key:hit.id+node.id,flow,node}))]:[];});
  const current=Math.min(at,rows.length-1);
  useEffect(()=>{list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({block:'nearest'});},[current,rows.length]);
  const go=(row?:Row)=>{if(row){close();open(row.flow.id,row.node?.id);}};
  return <dialog ref={dialog} className="board-search" aria-label={ui("보드 찾기")} onCancel={e=>{e.preventDefault();close();}} onClick={e=>{if(e.target===e.currentTarget)close();}}>
    <div>
      <label className="search-box"><Icon name="search"/>
        <input type="text" value={query} autoFocus role="combobox" aria-expanded aria-controls="board-hits" aria-activedescendant={rows[current]?'hit-'+current:undefined}
          placeholder={ui("보드 이름, 프로젝트, 노드에 적은 말로 찾기")} aria-label={ui("보드 찾기")} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{
            if(e.nativeEvent.isComposing||e.nativeEvent.keyCode===229)return;
            if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();setAt(Math.max(0,Math.min(rows.length-1,current+(e.key==='ArrowDown'?1:-1))));}
            else if(e.key==='Enter'){e.preventDefault();go(rows[current]);}
          }}/><kbd>esc</kbd></label>
      <div className="board-results">
        {!q&&rows.length>0&&<h3>{ui("최근에 고친 보드")}</h3>}
        <div ref={list} id="board-hits" role="listbox" aria-label={q?ui('찾은 보드'):ui('최근에 고친 보드')}>
          {rows.map((row,i)=><button type="button" role="option" tabIndex={-1} id={'hit-'+i} key={row.key} aria-selected={i===current} className={row.node?'is-node':undefined}
            onPointerMove={()=>{if(at!==i)setAt(i);}} onClick={()=>go(row)}>
            {row.node?<><span>{marked(itemTitle(row.node.title),words)}</span>{row.node.text&&<small>{marked(row.node.text,words)}</small>}</>:
              <><Icon name="flow" size={14}/><b>{marked(itemTitle(row.flow.title),q?words:[])}</b>
                <small>{[projects.get(shelf?.boards[row.flow.id]??''),touched(row.flow.updated_at)].filter(Boolean).join(' · ')}</small></>}
          </button>)}
        </div>
        {error?<p className="field-error" role="alert">{error}</p>:q&&!rows.length&&result?.q===q&&<p role="status">{ui('‘{0}’이 적힌 보드가 없습니다.',q)}</p>}
        {q&&result?.q===q&&result.more&&<p>{ui("먼저 찾은 40개만 보입니다. 말을 더 적으면 좁혀집니다.")}</p>}
      </div>
    </div>
  </dialog>;
}
