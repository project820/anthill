import { ui } from './i18n.ts';
import {distinctLabels,projectNumber} from './sessions.ts';
import {useEffect,useRef,useState} from 'react';
import type {RecapEntry} from '@aflow/core';
import type {Api} from './api.ts';
import type {Project} from './Projects.tsx';
import {Icon} from './icons.tsx';
import {projectError} from './shelf.ts';
import {stamp} from './StoryGraph.tsx';

type Draft=Omit<RecapEntry,'id'|'rev'> & Partial<Pick<RecapEntry,'id'|'rev'>>;
const toggle=(ids:string[],id:string)=>ids.includes(id)?ids.filter(key=>key!==id):[...ids,id];
export function StoryEditor({api,project,initial,close,saved}:{
  api:Api;project:Project;initial:Draft;close:()=>void;saved:(r:RecapEntry)=>void;
}){
  const dialog=useRef<HTMLDialogElement>(null);
  const composing=useRef(false);
  const [draft,set]=useState(initial);
  const labelFor=distinctLabels(project.activity);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  useEffect(()=>{
    const el=dialog.current!;
    el.showModal();return ()=>el.close();
  },[]);
  function change(part:Partial<Draft>){set(d=>({...d,...part}));}
  function dismiss(){
    if (!busy && (draft===initial || window.confirm(ui('저장하지 않은 내용을 닫을까요?')))) close();
  }
  return <dialog ref={dialog} className="story-editor" aria-labelledby="story-edit-title" onCancel={e=>{e.preventDefault();if(!composing.current)dismiss();}}>
    <form onCompositionStart={()=>{composing.current=true;}} onCompositionEnd={()=>{composing.current=false;}} onSubmit={async e=>{
      e.preventDefault();
      if (busy || composing.current) return;
      setBusy(true);
      try {const {entry}=await api.saveRecap(project.path,draft);saved(entry);}
      catch(err){setError((err as Error).message);setBusy(false);}
    }}>
      <header><h2 id="story-edit-title">{draft.id?ui("기록 수정"):ui("작업 기록 남기기")}</h2>
        <button className="icon-button" type="button" aria-label={ui("기록 닫기")} onClick={dismiss}><Icon name="close"/></button>
      </header>
      <fieldset disabled={busy}>
        <label className="field">{ui("제목")}<input required autoFocus maxLength={200} value={draft.title} onChange={e=>change({title:e.target.value})} placeholder={ui("무엇이 달라졌나요?")}/></label>
        <label className="field">{ui("상태")}<select value={draft.state} onChange={e=>change({state:e.target.value as RecapEntry['state']})}>
          <option value="open">{ui("진행 중")}</option><option value="blocked">{ui("막힘")}</option><option value="done">{ui("완료")}</option>
        </select></label>
        {([['reason','왜 시작했나요?'],['result','무엇을 결정하거나 확인했나요?'],['next','다시 시작할 때 할 일']] as const).map(([key,label])=>
          <label className="field" key={key}>{ui(label)}<textarea rows={2} maxLength={4000} value={draft[key]} onChange={e=>change({[key]:e.target.value})}/></label>)}
        <label className="field">{ui("근거")}<input required maxLength={500} value={draft.source} onChange={e=>change({source:e.target.value})} placeholder={ui("커밋, 회의 일자, 직접 작성한 메모 등")}/></label>
        {project.recap.some(e=>e.id!==draft.id) && <details open={draft.related.length>0}><summary>{ui('연결할 앞선 기록 · {0}',projectNumber(draft.related.length))}</summary>
          <div className="story-checks">{project.recap.filter(e=>e.id!==draft.id).map(e=>
            <label key={e.id}><input type="checkbox" checked={draft.related.includes(e.id)} onChange={()=>change({related:toggle(draft.related,e.id)})}/>{e.title}</label>)}</div>
        </details>}
        <details><summary>{ui('관련 세션 · {0}',projectNumber(draft.sessions.length))}</summary>
          <div className="story-checks">{project.activity.map(s=>
            <label key={s.id}><input type="checkbox" checked={draft.sessions.includes(s.id)} onChange={()=>change({sessions:toggle(draft.sessions,s.id)})}/>
              {labelFor(s)} · {s.harness==='codex'?'Codex':'Claude Code'} · {stamp(s.at)}</label>)}
            {!project.activity.length && <p>{ui("이 프로젝트에 기록된 세션이 없습니다.")}</p>}</div>
        </details>
      </fieldset>
      {error && <p role="alert" className="field-error">{projectError(error)}</p>}
      <footer><button type="button" onClick={dismiss} disabled={busy}>{ui("취소")}</button><button type="submit" className="primary" disabled={busy}>{busy?ui("저장 중…"):ui("기록 저장")}</button></footer>
    </form>
  </dialog>;
}
