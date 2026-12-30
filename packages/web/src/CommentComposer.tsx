import { ui } from './i18n.ts';
import {useId,useLayoutEffect,useRef,useState} from 'react';
import {boardAcceptsInput} from './canvasKeys.ts';
import {createPortal} from 'react-dom';
import type {RoomState,Thread} from '@aflow/core';
import type {Api} from './api.ts';
import {Icon} from './icons.tsx';
import {MentionField} from './MentionField.tsx';
import {useDraft} from './roomDrafts.ts';
import {placePopover} from './NodePopover.tsx';
import {commentKey,threadMatches,commentPointTitle,displayNumber,type CommentTarget,type CommentPoint} from './commentTarget.ts';

type Props={rev:number;room?:RoomState;api:Api;flowId:string;selection:CommentTarget|null;update:(t:Thread)=>void};

export function NewThread({rev,room,api,flowId,selection,update,floating=false}:Props&{floating?:boolean}){
  const key=commentKey(selection);
  const [body,setBody,completeBody,send]=useDraft('new:'+key,rev);
  const busy=send.busy;
  const [assignee,setAssignee,completeAssignee,assigneeDraft]=useDraft('assignee:'+key);
  const assigneeId=useId();
  const composing=useRef(false);
  const changeComposition=(active:boolean)=>{composing.current=active;};
  const [error,setError]=useState('');
  const [assigning,assign]=useState(!!assignee);
  async function create(){
    if(composing.current||!body.trim()||busy||!send.begin())return;
    setError('');
    try{
      const result=await api.createThread(flowId,{
        target_type:selection?.type??'flow',target_id:selection?.id??null,
        ...(selection?.module?{anchor:{module:selection.module}}:{}),
        body:body.trim(),assignee:assignee.trim()||undefined,base_rev:send.baseRev,
      });
      completeBody();completeAssignee();assign(false);
      update(result.thread);
    }catch(e){setError((e as Error).message);}
    finally{send.finish();}
  }
  return <form className="thread-editor" onSubmit={e=>{e.preventDefault();void create();}}>
    {!floating&&<strong>{ui('새 주석')}</strong>}
    <MentionField room={room} boundaries={send.boundaries} value={body} onChange={setBody} rows={3} autoFocus={floating}
      label={ui(floating?'여기에 주석 쓰기':'새 주석')} disabled={busy}
      placeholder={ui('의견을 남기거나 @로 멘션하세요')}
      onCompositionChange={changeComposition} onSubmit={()=>void create()}/>
    {assigning&&<div className="field"><label htmlFor={assigneeId}>{ui('담당 지정')}</label>
      <MentionField id={assigneeId} mode="assignee" room={room} boundaries={assigneeDraft.boundaries}
        value={assignee} onChange={setAssignee} onCompositionChange={changeComposition}
        label={ui('담당 지정')} placeholder={ui('담당 이름 또는 @agent')} disabled={busy}/>
    </div>}
    <div className="thread-submit">
      <button type="button" className="link-button" aria-expanded={assigning} disabled={busy}
        onClick={()=>assign(!assigning)}>{assigning?ui('담당 접기'):assignee?ui('담당 · {0}',assignee):ui('담당 지정')}</button>
      <button type="submit" className="primary" title={ui('주석 등록 (⌘ 또는 Ctrl + Enter)')}
        disabled={busy||!body.trim()}>{ui(busy?'등록 중':'주석 등록')}</button>
    </div>
    {error&&<p className="field-error" role="alert">{ui(error)}</p>}
  </form>;
}

type PopupProps=Omit<Props,'selection'>&{
  hidden:boolean;point:CommentPoint;alias?:CommentTarget;threads:Thread[];close:()=>void;view:()=>void;canInspect:boolean;
};
export function CommentPopover({hidden,point,alias,close,threads,view,canInspect,update,...props}:PopupProps){
  const box=useRef<HTMLDivElement>(null);
  const heading=useId();
  const count=threads.filter(t=>threadMatches(t,point.target,alias)).length;
  const current=useRef(true);
  const restore=()=>{
    close();
    if(point.frame.isConnected)point.frame.focus({preventScroll:true});
  };
  useLayoutEffect(()=>{
    const el=box.current!;
    current.current=true;
    point.trigger.setAttribute('data-commenting','');
    const position=()=>{
      if(!boardAcceptsInput(point.frame))return;
      const frame=point.frame.getBoundingClientRect();
      const rect={left:point.x,right:point.x,top:point.y,bottom:point.y};
      const pos=placePopover(rect,frame,el.offsetWidth,el.offsetHeight);
      el.style.left=pos.left+'px';el.style.top=pos.top+'px';
    };
    const outside=(e:Event)=>{
      if(!boardAcceptsInput(point.frame))return;
      if(e.target instanceof Element&&(el.contains(e.target)||e.target.closest('[data-mention-popup]')))return;
      close();
    };
    position();
    const resize=new ResizeObserver(position);
    resize.observe(el);resize.observe(point.frame);
    const controller=new AbortController();
    const opts={capture:true,signal:controller.signal};
    document.addEventListener('pointerdown',outside,opts);
    document.addEventListener('wheel',outside,opts);
    document.addEventListener('focusin',outside,opts);
    window.addEventListener('resize',position,opts);
    return ()=>{
      current.current=false;
      point.trigger.removeAttribute('data-commenting');
      controller.abort();resize.disconnect();
    };
  },[point,close]);
  const title=commentPointTitle(point);
  return createPortal(<div role="dialog" aria-labelledby={heading} ref={box} className="comment-popover" hidden={hidden} inert={hidden}
    onKeyDown={e=>{if(e.key==='Escape'&&!e.defaultPrevented&&!e.nativeEvent.isComposing&&e.keyCode!==229){
      e.stopPropagation();e.preventDefault();restore();
    }}}>
    <header>
      <span className="comment-kind"><Icon name="comment" size={14}/>{ui(point.kind)}</span>
      <strong id={heading} title={title}>{title}</strong>
      <button type="button" className="icon-button" aria-label={ui('주석 창 닫기')} onClick={restore}><Icon name="close"/></button>
    </header>
    <NewThread {...props} floating selection={point.target} update={thread=>{
      update(thread);
      if(current.current)view();
    }}/>
    <footer>
      <button type="button" className="link-button" onClick={view}><Icon name="comment" size={14}/>{count?ui('주석 보기 · {0}',displayNumber(count)):ui('주석 보기')}</button>
      {canInspect&&point.detail&&<button type="button" className="link-button" onClick={()=>{
        close();point.detail?.dispatchEvent(new CustomEvent('anthill-show-detail',{bubbles:true}));
      }}><Icon name="info" size={14}/>{ui('상세 보기')}</button>}
    </footer>
  </div>,document.body);
}
