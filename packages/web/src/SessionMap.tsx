import { getAppLocale, ui, useLanguage } from './i18n.ts';
import { useEffect, useMemo, useRef, useState } from 'react';
import { activityName, projectNumber, projectDate, distinctLabels, harnessName, sessionGroups, sessionTree, type SessionBranch, type SessionRow } from './sessions.ts';
import { stamp } from './StoryGraph.tsx';
import { Icon } from './icons.tsx';
import type { Project } from './Projects.tsx';
import type { AppLocale, RecapEntry } from '@aflow/core';

function Node({row,controls}:{row:SessionRow;controls:Controls}) {
  const label=controls.labelFor(row);
  const active=controls.active===row.id;
  return <button type="button" className="atlas-node" aria-pressed={active}
    title={label} onClick={()=>controls.pick(row.id)}>
    <span className="atlas-meta"><b>{harnessName(row)}</b><time dateTime={row.at}>{stamp(row.at)}</time></span>
    <strong>{label}</strong>
    <span className="atlas-meta"><span>{activityName(row.event)}</span><span>{ui('활동 {0}건',projectNumber(row.count))}</span></span>
  </button>;
}

type Controls={labelFor:(row:SessionRow)=>string;active?:string;pick:(id:string)=>void;searching:boolean};
function Branches({branches,controls}:{branches:SessionBranch[];controls:Controls}){
  const [expanded,expand]=useState(false);
  const all=expanded || controls.searching;
  const visible=all?branches:branches.slice(0,3);
  const current=branches.find(b=>b.selected);
  if(current && !all && !visible.includes(current))visible[visible.length-1]=current;
  return <div className="atlas-children">
    {visible.map(({row,branches})=><div className="atlas-branch" key={row.id}>
      <div className="atlas-anchor"><Node row={row} controls={controls}/></div>
      {branches.length>0 && <Branches branches={branches} controls={controls}/>}
    </div>)}
    {!controls.searching && branches.length>3 && <button type="button" aria-expanded={expanded} className="link-button"
      onClick={()=>expand(!expanded)}>{expanded?ui("접기"):ui('하위 작업 {0}개 더 보기',projectNumber(branches.length-visible.length))}</button>}
  </div>;
}

function Family({family,controls}:{family:SessionBranch;controls:Controls}) {
  const {row:root,branches}=family;
  return <div className="atlas-family">
    <Node row={root} controls={controls}/>
    {branches.length>0?<Branches branches={branches} controls={controls}/>:<div className="atlas-past" aria-label={ui("최근 활동")}>
      {root.trail?.slice(-3).map((e,i)=><span key={i}>{activityName(e.event)}</span>)}
    </div>}
  </div>;
}

export function SessionMap({project,session,show,start,openEntry}:{
  project:Project;session?:string;show:(id?:string)=>void;start:(row?:SessionRow)=>void;openEntry:(entry:RecapEntry)=>void;
}){
  const locale=useLanguage();
  const labelFor=useMemo(()=>distinctLabels(project.activity,locale),[project.activity,locale]);
  const groups=useMemo(()=>sessionGroups(project.activity),[project.activity]);
  const [search,setSearch]=useState<{term:string;session?:string;locale:AppLocale}>(()=>({term:'',locale}));
  // A click in the sidebar can point outside the current filter.
  const term=search.session===session ? search.term : '';
  const query=term.trim();
  const [composing,setComposing]=useState<string>();
  const queryLocale=search.locale;
  const {visible,chosen}=useMemo(()=>sessionTree(groups,term,session,queryLocale),[groups,term,session,queryLocale]);
  const missing=!chosen && !!session;
  const entries=chosen?project.recap.filter(e=>e.sessions.includes(chosen.id)):[];
  const parent=chosen?.parentId?project.activity.find(s=>s.id===chosen.parentId):undefined;
  const canvas=useRef<HTMLDivElement>(null);
  const panel=useRef<HTMLElement>(null);
  useEffect(()=>{if(search.session!==session)setSearch({term:'',session,locale:getAppLocale()});},[session,search.session]);
  useEffect(()=>{
    const active=canvas.current?.querySelector<HTMLButtonElement>('button[aria-pressed=true]');
    if(!active || !canvas.current || (!session && !query))return;
    const box=canvas.current.getBoundingClientRect(),rect=active.getBoundingClientRect();
    if(rect.top<box.top || rect.bottom>box.bottom) canvas.current.scrollTop+=rect.top-box.top-20;
    if(panel.current)panel.current.scrollTop=0;
  },[session,chosen?.id,query]);
  function filter(value:string){
    // Keep the sidebar on the displayed result. A later click on the former
    // selection must be distinguishable from a passive activity refresh.
    const activeLocale=getAppLocale();
    const id=value.trim()?sessionTree(groups,value,undefined,activeLocale).chosen?.id:session;
    setSearch({term:value,session:id,locale:activeLocale});
    if(id!==session)show(id);
  }
  function pick(id:string){
    setSearch({term,session:id,locale:queryLocale});
    show(id);
    if(window.matchMedia('(max-width:890px)').matches)
      requestAnimationFrame(()=>panel.current?.scrollIntoView({block:'start'}));
  }
  return <div className="story-content atlas">
    <section className="story-main">
      <div className="atlas-head">
        <div><h1>{ui('대화 {0}개 · 하위 작업 {1}개',projectNumber(groups.length),projectNumber(project.activity.length-groups.length))}</h1>
        <p>{project.activity.length>groups.length?ui("대화에서 갈라진 하위 작업을 자동으로 연결했습니다."):ui("하위 작업이 생기면 대화와 연결해 보여줍니다.")}</p></div>
        {groups.length>0 && <input type="search" aria-label={ui("세션 제목 검색")} placeholder={ui("세션 제목 검색")} value={composing??term}
          onCompositionStart={e=>setComposing(e.currentTarget.value)}
          onCompositionEnd={e=>{setComposing(undefined);if(e.currentTarget.value!==term)filter(e.currentTarget.value);}}
          onChange={e=>{if(composing!==undefined)setComposing(e.target.value);else if(e.target.value!==term)filter(e.target.value);}}/>}
      </div>
      <div className="atlas-scroll" ref={canvas} tabIndex={0} role="region" aria-label={ui("대화와 하위 작업 관계도")}>
        {visible.length>0?<div className="atlas-tree">
          {visible.map(g=><Family key={g.row.id} family={g} controls={{labelFor,active:chosen?.id,pick,searching:!!query}}/>)}
        </div>:<div className="atlas-empty">
          <h2>{query?ui("검색한 제목을 찾지 못했습니다"):ui("아직 감지된 세션이 없습니다")}</h2>
          <p>{query?ui("다른 단어로 검색해 보세요."):ui("이 프로젝트 폴더에서 Codex 또는 Claude Code로 작업하면 자동으로 표시됩니다. 기존 기록은 순차적으로 불러옵니다.")}</p>
        </div>}
      </div>
    </section>
    <aside className="story-detail" ref={panel} aria-label={ui("선택한 세션")}>
      <button className="story-back" onClick={()=>canvas.current?.scrollIntoView({block:'start'})}><Icon name="chevronUp"/>{ui("지도로 돌아가기")}</button>
      {chosen && <>
        <div className="story-meta"><span>{harnessName(chosen)}</span><time dateTime={chosen.at}>{stamp(chosen.at)}</time></div>
        <h2 aria-live="polite">{labelFor(chosen)}</h2>
        <p className="atlas-status">{ui('{0} · 누적 활동 {1}건',activityName(chosen.event),projectNumber(chosen.count))}</p>
        {parent && <div className="story-links"><h3>{ui("상위 세션")}</h3>
          <button onClick={()=>pick(parent.id)}>{labelFor(parent)}<Icon name="chevronRight"/></button></div>}
        {entries.length>0 && <div className="story-links"><h3>{ui("연결된 작업 기록")}</h3>
          {entries.map(e=><button key={e.id} onClick={()=>openEntry(e)}>{e.title}<Icon name="chevronRight"/></button>)}</div>}
      </>}
      {missing ? <p role="status">{ui("선택한 세션을 현재 목록에서 찾을 수 없습니다. 세션을 다시 선택하세요.")}</p> :
        !chosen && query ? <button onClick={()=>setSearch({term:'',session,locale:getAppLocale()})}>{ui("전체 세션 보기")}</button> : <section className="atlas-guide">
        <h3>{ui("결정과 근거를 관계도로 남기려면")}</h3>
        <p>{chosen?ui("이 세션에서 결정한 내용을 기록하세요. 제목과 근거는 미리 채워집니다."):ui("대화가 없어도 직접 기록할 수 있습니다.")} {project.recap.length?ui("‘연결할 앞선 기록’을 선택하고 저장하면 화살표가 생깁니다."):ui("두 번째 기록부터 ‘연결할 앞선 기록’을 고를 수 있습니다.")}</p>
        <button className="primary" onClick={()=>start(chosen)}><Icon name="plus"/>{chosen?ui("이 세션 기록하기"):ui("첫 기록 남기기")}</button>
      </section>}
      {chosen && <section className="story-trail"><h3>{ui('최근 활동 {0}건',projectNumber(chosen.trail?.length??0))}</h3>
        <ol>{chosen.trail?.slice().reverse().map((e,i)=><li key={i}><time dateTime={e.at}>{projectDate(e.at,{hour:'numeric',minute:'2-digit',second:'2-digit'})}</time> {activityName(e.event)}</li>)}</ol>
      </section>}
    </aside>
  </div>;
}
