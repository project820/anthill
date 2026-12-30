import { ui } from './i18n.ts';
import {useEffect,useId,useRef,useState} from 'react';
import type {BoardShelf,Flow} from '@aflow/core';
import type {ShelfCommand} from './api.ts';
import {Icon} from './icons.tsx';
import {displayNumber} from './commentTarget.ts';
import {anchorPanel,useAnchoredPanel} from './popover.ts';
import {projectError,shelve,touched} from './shelf.ts';

export type BoardGroup={id:string|null;name:string;flows:Flow[]};
/** Every board that can be put into a project, by the project it is in now. */
export function boardGroups(flows:readonly Flow[],shelf:BoardShelf):BoardGroup[]{
  const {boards,loose}=shelve(flows,shelf);
  return [...shelf.projects.map(p=>({id:p.id,name:p.name,flows:boards.get(p.id)??[]})),{id:null,name:ui('프로젝트 없음'),flows:loose}].filter(group=>group.flows.length);
}
const titleOf=(flow:Flow)=>flow.title?.trim()?flow.title:ui('제목 없음');

export function groupCheckState(ids:readonly string[],chosen:ReadonlySet<string>){
  const count=ids.filter(id=>chosen.has(id)).length;
  return {checked:ids.length>0&&count===ids.length,indeterminate:count>0&&count<ids.length};
}
/** Turns one board on or off. from: with Shift, every board between the last press and this one follows it. */
export function choose(ids:readonly string[],chosen:ReadonlySet<string>,id:string,on:boolean,from?:string){
  const result=new Set(chosen),a=from===undefined?-1:ids.indexOf(from),b=ids.indexOf(id);
  for(const one of a<0||b<0?[id]:ids.slice(Math.min(a,b),Math.max(a,b)+1))if(on)result.add(one);else result.delete(one);
  return result;
}

/** Boards that are there already go into one project together. The boards themselves stay as they are. */
export function ChooseBoards({flows,shelf,edit,close,left=0}:{flows:Flow[];shelf:BoardShelf;edit:(command:ShelfCommand)=>Promise<string|undefined>;
  /** project: the one the boards went into, so that it can be shown. */close:(project?:string)=>void;/** How many boards belong to a connected folder. */left?:number}){
  const id=useId(),trigger=useRef<HTMLButtonElement>(null),panel=useRef<HTMLDivElement>(null),last=useRef<string>(undefined),sending=useRef(false);
  const [all,setChosen]=useState<ReadonlySet<string>>(new Set()),[open,setOpen]=useState(false),[name,setName]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  useAnchoredPanel(open,trigger,panel,260);
  const groups=boardGroups(flows,shelf),ids=groups.flatMap(group=>group.flows.map(flow=>flow.id));
  // A board that was deleted elsewhere meanwhile is not sent along.
  const chosen=new Set(ids.filter(one=>all.has(one)));
  useEffect(()=>{
    const key=(e:KeyboardEvent)=>{
      if(e.key!=='Escape'||e.defaultPrevented||e.isComposing||e.keyCode===229||document.querySelector(':popover-open,dialog[open]'))return;
      if(e.target instanceof Element&&e.target.closest('textarea,select,[contenteditable=true],input:not([type=checkbox])'))return;
      close();
    };
    window.addEventListener('keydown',key);return ()=>window.removeEventListener('keydown',key);
  },[close]);
  async function send(command:ShelfCommand){
    if(sending.current)return;
    sending.current=true;setBusy(true);setError('');
    try{
      const created=await edit(command);
      close(command.action==='create'?created:command.action==='move'?command.project_id??undefined:undefined);
    }catch(e){panel.current?.hidePopover();setError((e as Error).message);setBusy(false);sending.current=false;}
  }
  const create=()=>{if(name.trim())void send({action:'create',name:name.trim(),flow_ids:[...chosen]});};
  return <div className="choose-boards">
    {groups.map(group=>{
      const own=group.flows.map(flow=>flow.id),{checked,indeterminate}=groupCheckState(own,chosen);
      return <section key={group.id??''}>
        <label className="choose-all"><input type="checkbox" checked={checked} ref={el=>{if(el)el.indeterminate=indeterminate;}} aria-label={ui('{0} 모두 선택',group.name)}
          onChange={e=>{const next=new Set(chosen);for(const one of own)if(e.target.checked)next.add(one);else next.delete(one);setChosen(next);}}/>
          <span>{group.name}</span><small>{displayNumber(own.length)}</small></label>
        {group.flows.map(flow=><label key={flow.id} title={titleOf(flow)}><input type="checkbox" checked={chosen.has(flow.id)} onChange={e=>{
          setChosen(choose(ids,chosen,flow.id,e.target.checked,(e.nativeEvent as MouseEvent).shiftKey?last.current:undefined));last.current=flow.id;}}/>
          <span>{titleOf(flow)}</span><small>{touched(flow.updated_at)}</small></label>)}
      </section>;
    })}
    {left>0&&<p>{ui('Mac 폴더에 연결한 보드 {0}개는 여기에 나오지 않습니다.',displayNumber(left))}</p>}
    <div className="choose-bar">
      {error&&<p className="field-error" role="alert">{projectError(error)}</p>}
      <span role="status">{chosen.size?ui('{0}개 선택',displayNumber(chosen.size)):ui('묶을 보드를 고르세요')}</span>
      <button ref={trigger} type="button" className="primary" disabled={!chosen.size||busy} aria-haspopup="dialog" aria-expanded={open} popoverTarget={id}>{ui(busy?'묶는 중':'프로젝트로 묶기')}</button>
    </div>
    <div ref={panel} id={id} popover="auto" className="row-menu choose-menu" role={open?'dialog':undefined} aria-label={ui('프로젝트로 묶기')}
      onBeforeToggle={e=>{if(e.newState==='open')anchorPanel(trigger.current,panel.current,260);}} onToggle={e=>setOpen(e.newState==='open')}>
      {open&&<>
        <h3>{ui('새 프로젝트')}</h3>
        <form onSubmit={e=>{e.preventDefault();create();}}><input autoFocus aria-label={ui('새 프로젝트 이름')} placeholder={ui('예: 신제품 출시')} maxLength={80} value={name} onChange={e=>setName(e.target.value)}
          onKeyDown={e=>{if(e.key==='Enter'&&(e.nativeEvent.isComposing||e.nativeEvent.keyCode===229))e.preventDefault();}}/>
          <button type="submit" className="primary" disabled={!name.trim()||busy}>{ui('묶기')}</button></form>
        {shelf.projects.length>0&&<><h3>{ui('있던 프로젝트에 넣기')}</h3><div className="row-menu-list">{shelf.projects.map(p=>
          <button type="button" key={p.id} disabled={busy} onClick={()=>void send({action:'move',flow_ids:[...chosen],project_id:p.id})}><Icon name="folder"/>{p.name}</button>)}</div></>}
        {[...chosen].some(one=>shelf.boards[one])&&<button type="button" disabled={busy} onClick={()=>void send({action:'move',flow_ids:[...chosen],project_id:null})}><Icon name="close"/>{ui('프로젝트에서 빼기')}</button>}
      </>}
    </div>
  </div>;
}
