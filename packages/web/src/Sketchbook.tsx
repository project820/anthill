/** @jsxRuntime automatic */
import {useEffect,useId,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import type {BoardShelf,Flow,Follower,TalkView} from '@aflow/core';
import {ApiError,type Api} from './api.ts';
import {makerOf,MakerMark} from './AgentMark.tsx';
import {ui} from './i18n.ts';
import {Icon} from './icons.tsx';
import {itemTitle} from './labels.ts';
import {anchorPanel,useAnchoredPanel} from './popover.ts';
import {DeleteDialog} from './Projects.tsx';
import {projectNumber} from './sessions.ts';
import {SettingRow} from './SettingRow.tsx';

type Page={book:TalkView;index:number};
export type Sketch=Page & {
  projects:BoardShelf['projects'];turn:(id:string)=>void;changed:()=>void;
};
type Actions={sketch:Sketch;api:Api;error:(message:string)=>void};

// Keep the complete list for search and navigation, including links to temporary pages.
export function splitSketches(flows:Flow[],talks:TalkView[]|undefined,active:string|null){
  if(!talks?.length)return {boards:flows,books:[],current:undefined};
  const temporary=new Set<string>(),titles=new Map(flows.map(f=>[f.id,f.title]));
  let current:Page|undefined;
  const books:TalkView[]=[];
  for(const talk of talks){
    if(!talk.pages.length)continue;
    const pages=talk.pages.map(page=>({...page,title:titles.get(page.flow_id)??page.title}));
    const book={...talk,pages,title:pages[0].title};
    books.push(book);
    pages.forEach(({flow_id},index)=>{
      temporary.add(flow_id);
      if(flow_id===active)current={book,index};
    });
  }
  return {boards:temporary.size?flows.filter(f=>!temporary.has(f.id)):flows,books,current};
}
export const lastPage=(book:TalkView)=>book.pages.at(-1)!.flow_id;
export const neighbor=(book:TalkView,index:number,by:1|-1)=>book.pages[index+by]?.flow_id;
export const samePages=(book:TalkView,next?:TalkView)=>book.id===next?.id&&book.pages.length===next.pages.length&&
  book.pages.every((page,i)=>page.flow_id===next.pages[i].flow_id);

export const programName={codex:'Codex',claude:'Claude Code',grok:'Grok'};
function Program({program}:{program:TalkView['program']}){
  const maker=makerOf({agent:program})!;
  return <span className="flow-file sketch-program" role="img" aria-label={programName[program]}>
    {maker==='xai'?<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="currentColor">
      <path d="M14.9 1 8.5 9.1 5 10.6 14.9 1ZM1.1 15l4.5-5.6 1.1 1.2Z"/>
      <path d="M3.7 11.8A5.8 5.8 0 0 1 10.9 3M12.4 4.4A5.8 5.8 0 0 1 5 13" fill="none" stroke="currentColor" strokeWidth="1.5"/>
    </svg>:<MakerMark maker={maker} size={16}/>}
  </span>;
}

export function SketchList({books,active,pick}:{books:TalkView[];active:string|null;pick:(id:string)=>void}){
  if(!books.length)return null;
  const past=books.filter(b=>b.folded);
  const rows=(items:TalkView[])=>!!items.length&&<ul className="flow-list">{items.map(book=>
    <li key={book.id}><button type="button" aria-current={book.pages.some(p=>p.flow_id===active)?'page':undefined}
      onClick={()=>pick(lastPage(book))} title={programName[book.program]+' · '+itemTitle(book.title)}>
      <Program program={book.program}/><span className="sketch-name">{itemTitle(book.title)}</span>
      <small className="board-time">{projectNumber(book.pages.length)}</small>
    </button></li>)}</ul>;
  return <section className="sketch-list" aria-label={ui('대화 그림')}>
    <h3>{ui('대화 그림')}</h3>{rows(books.filter(b=>!b.folded))}
    {!!past.length&&<details><summary>{ui('지난 대화 그림 {0}권',projectNumber(past.length))}</summary>{rows(past)}</details>}
  </section>;
}

type Action={name:string;icon:'folder'|'flow'|'trash'|'eyeOff';run:()=>Promise<void>|void};
function ActionsMenu({label,icon,actions,description,error}:{
  label:string;icon?:ReactNode;actions:Action[];description?:ReactNode;error:Actions['error'];
}){
  const id=useId(),trigger=useRef<HTMLButtonElement>(null),panel=useRef<HTMLDivElement>(null);
  const [open,setOpen]=useState(false),[busy,setBusy]=useState(false);
  const width=description?292:256,role=description?'dialog':'menu';
  useAnchoredPanel(open,trigger,panel,width);
  useLayoutEffect(()=>{
    if(open)panel.current?.querySelector('button')?.focus({preventScroll:true});
  },[open]);
  // After keeping a page or ending a follow the trigger itself disappears.
  useLayoutEffect(()=>{
    const button=trigger.current,box=panel.current;
    return ()=>{
      if(document.activeElement!==button&&!box?.contains(document.activeElement))return;
      const fromTab=button?.closest('.inspector'),fromHeader=button?.closest('.presence-list');
      requestAnimationFrame(()=>{
        if(document.activeElement!==document.body)return;
        const next=fromTab?'.tabs [aria-selected=true]':fromHeader?'.presence-list button':'.doc-name input';
        (document.querySelector<HTMLElement>(next)??document.querySelector<HTMLElement>('.start-action'))?.focus({preventScroll:true});
      });
    };
  },[]);
  function close(){
    panel.current?.hidePopover();
    trigger.current?.focus({preventScroll:true});
  }
  async function act(action:Action){
    if(busy)return;
    close();setBusy(true);
    try{await action.run();}catch(e){error((e as Error).message);}finally{setBusy(false);}
  }
  return <>
    <button ref={trigger} type="button" className={icon?'icon-button':'primary sketch-keep'} title={label} aria-label={label}
      popoverTarget={id} aria-expanded={open} aria-haspopup={role} aria-disabled={busy||undefined}
      onClick={e=>{if(busy)e.preventDefault();}}>{icon??label}</button>
    <div ref={panel} id={id} popover="auto" className="row-menu sketch-pop" role={role} aria-label={label}
      onBeforeToggle={e=>{if(e.newState==='open')anchorPanel(trigger.current,panel.current,width);}}
      onToggle={e=>setOpen(e.newState==='open')}
      onBlur={e=>{if(e.relatedTarget instanceof Node&&!e.currentTarget.contains(e.relatedTarget)&&e.relatedTarget!==trigger.current)panel.current?.hidePopover();}}
      onKeyDown={e=>{
        e.stopPropagation();
        if(e.key==='Escape'){e.preventDefault();close();return;}
        const items=Array.from(e.currentTarget.querySelectorAll('button')),at=items.indexOf(e.target as HTMLButtonElement);
        const next=e.key==='ArrowDown'?at+1:e.key==='ArrowUp'?at-1:e.key==='Home'?0:e.key==='End'?items.length-1:null;
        if(next!==null){e.preventDefault();items[(next+items.length)%items.length].focus();}
        if(e.key==='Tab'&&e.shiftKey){e.preventDefault();close();}
      }}>
      {description}
      {actions.map((action,i)=><button key={i} type="button" role={description?undefined:'menuitem'} tabIndex={i?-1:0}
        className={action.icon==='trash'?'row-delete':undefined} onClick={()=>void act(action)}>
        <Icon name={action.icon}/><span>{action.name}</span>
      </button>)}
    </div>
  </>;
}

function Keep({sketch:{book,index,projects,changed},api,error}:Actions){
  async function keep(project?:string){
    await api.keepSketch(book.pages[index].flow_id,project);
    changed();
  }
  return <ActionsMenu label={ui('보관')} error={error} actions={[
    {name:ui('프로젝트 없이 보관'),icon:'flow',run:()=>keep()},
    ...projects.map(p=>({name:p.name,icon:'folder' as const,run:()=>keep(p.id)})),
  ]}/>;
}
export function KeepNotice(props:Actions){
  return <div className="sketch-notice"><span>{ui('보관하면 쓸 수 있습니다')}</span><Keep {...props}/></div>;
}

export function SketchBar(props:Actions){
  const {api,error,sketch:{book,index,turn,changed}}=props,page=book.pages[index];
  const [deleting,setDeleting]=useState<TalkView>();
  const move=(by:1|-1)=>{
    const id=neighbor(book,index,by);
    if(id)turn(id);
  };
  const arrow=(by:1|-1)=>book.pages.length>1&&<button type="button" className="icon-button" aria-label={by<0?ui('이전 장'):ui('다음 장')}
    disabled={!neighbor(book,index,by)} onClick={()=>move(by)}><Icon name="chevronRight" style={by<0?{rotate:'180deg'}:undefined}/></button>;
  return <>
    <div className="sketch-bar" role="group" tabIndex={-1} aria-label={ui('대화 그림')} onKeyDown={e=>{
      if(e.altKey||e.metaKey||e.ctrlKey||!['ArrowLeft','ArrowRight'].includes(e.key))return;
      e.preventDefault();e.stopPropagation();move(e.key==='ArrowLeft'?-1:1);
    }}>
      <span className="sketch-pages">{arrow(-1)}<span>{projectNumber(index+1)} / {projectNumber(book.pages.length)}</span>{arrow(1)}</span>
      <span className="sketch-summary" title={page.summary}>{page.summary}</span>
      <Keep {...props}/>
      <ActionsMenu label={ui('더 보기')} icon={<Icon name="dots"/>} error={error}
        actions={[{name:ui('이 대화 그림 모두 지우기'),icon:'trash',run:()=>setDeleting(book)}]}/>
    </div>
    {deleting&&<DeleteSketches book={deleting}
      close={()=>setDeleting(undefined)} remove={async()=>{
        // A conversation can draw another page while the question is open.
        const {talks}=await api.listFlows();
        if(!samePages(deleting,talks?.find(t=>t.id===deleting.id))){
          changed();throw new Error(ui('그림 목록이 바뀌었습니다. 닫고 다시 확인하세요.'));
        }
        await api.deleteTalk(deleting.id,deleting.pages.map(p=>p.flow_id));
        changed();
      }}/>}
  </>;
}

export function DeleteSketches({book,remove,close}:{book:TalkView;remove:()=>Promise<void>;close:()=>void}){
  return <DeleteDialog title={ui('이 대화의 그림 {0}장을 지울까요?',projectNumber(book.pages.length))} remove={remove} close={close}>
    <p>{ui('보관한 보드는 남습니다. 지운 그림은 되돌릴 수 없습니다.')}</p>
  </DeleteDialog>;
}

export function noticeTime(at:string|undefined,now:number){
  const remaining=at?Date.parse(at)+60000-now:0;
  return remaining>0?Math.min(60000,remaining):0;
}
function FollowerNote({at}:{at?:string}){
  const [now,tick]=useState(Date.now),remaining=noticeTime(at,now);
  useEffect(()=>{
    if(!remaining)return;
    const timer=setTimeout(()=>tick(Date.now()),remaining);
    return ()=>clearTimeout(timer);
  },[remaining]);
  return <><p>{ui('이 대화가 보드를 함께 봅니다. 연결이나 단계를 바꾸면 먼저 말을 꺼냅니다.')}</p>
    {!!remaining&&<p role="status">{ui('방금 알렸습니다')}</p>}</>;
}

/** The conversations that follow, each with the line its tools have open, and everybody else. A line does not say which conversation it is of. So it counts as one that follows only when there is none too many, and it is given to a conversation only when there is no other. */
export function company<P extends {actor:string;observer?:boolean}>(people:P[],followers:Follower[]){
  const rest=[...people],of=(program:string)=>(p:P)=>!!p.observer&&p.actor.split('#')[0].toLowerCase()===program;
  const rows=followers.map(follower=>{
    const alike=followers.filter(({program})=>program===follower.program).length;
    const at=people.filter(of(follower.program)).length<=alike?rest.findIndex(of(follower.program)):-1;
    const line=at===-1?undefined:rest.splice(at,1)[0];
    return {...follower,line:alike===1?line:undefined};
  });
  return {rows,rest};
}

export function Followers({followers,flow,api,error}:{followers:Follower[];flow:string;api:Api;error:Actions['error']}){
  return followers.map(({talk,program,told_at},i)=><ActionsMenu key={talk} label={programName[program]+' · '+ui('함께 보기')+(followers.length>1?' '+projectNumber(i+1):'')}
    icon={<span className="sketch-listening"><Program program={program}/></span>} error={error}
    description={<FollowerNote key={told_at} at={told_at}/>}
    actions={[{name:ui('그만 보기'),icon:'eyeOff',run:async()=>{await api.stopFollower(flow,talk);}}]}/>);
}

export function OfferSetting({api,owner}:{api:Api;owner:boolean}){
  const [on,setOn]=useState<boolean|null>(),[busy,setBusy]=useState(false),[error,setError]=useState(''),hint=useId();
  useEffect(()=>{
    let live=true;
    void api.offers().then(next=>{if(live)setOn(next.on);},(e:Error)=>{
      if(!live)return;
      if(e instanceof ApiError&&e.status===404)setOn(null);
      else setError(e.message);
    });
    return ()=>{live=false;};
  },[api]);
  async function change(){
    if(!owner||on==null||busy)return;
    setBusy(true);setError('');
    try{setOn((await api.setOffers(!on)).on);}catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  if(on===null)return null;
  const name=ui('대화가 먼저 그림을 권하기');
  return <><SettingRow name={name} hint={<span id={hint}>{ui('흐름이 복잡할 때 Codex, Claude Code, Grok이 그려 줄지 한 번 묻습니다.')}</span>}>
    <div className="push-settings"><button type="button" className="push-toggle" role="switch" aria-label={name} aria-describedby={hint}
      aria-checked={on??true} aria-busy={on===undefined} disabled={!owner||on===undefined} aria-disabled={busy||undefined} onClick={()=>void change()}/></div>
  </SettingRow>{error&&<p role="alert" className="field-error">{error}</p>}</>;
}
