import { ui, useLanguage } from './i18n.ts';
import './story.css';
import { useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import type {RecapEntry} from '@aflow/core';
import type {Api} from './api.ts';
import {Icon} from './icons.tsx';
import type {Project} from './Projects.tsx';
import {distinctLabels,projectNumber,sessionLabel,harnessName as harness} from './sessions.ts';
import {SessionMap} from './SessionMap.tsx';
import {storySelection} from './story.ts';
import {StoryGraph,numberOf,stamp,statusName} from './StoryGraph.tsx';
import {StoryEditor} from './StoryEditor.tsx';

type Session=Project['activity'][number];

export function StoryView({api,project,session,show,board,boardName}:{
  api:Api;project:Project;session?:string;show:(id?:string)=>void;board:()=>void;boardName:string;
}){
  const [selected,select]=useState<string|null>(null);
  const [layer,setLayer]=useState<'sessions'|'records'>(project.recap.length?'records':'sessions');
  const [help,setHelp]=useState(false);
  const auto=!!session || layer==='sessions';
  const [follow,setFollow]=useState(false);
  const [view,setView]=useState<'map'|'time'>(()=>window.matchMedia('(max-width: 890px)').matches?'time':'map');
  const [draft,edit]=useState<ComponentProps<typeof StoryEditor>['initial']>();
  const [copied,setCopied]=useState('');
  const [search,filter]=useState('');
  const detail=useRef<HTMLElement>(null);
  const items=useMemo(()=>[...project.recap].sort((a,b)=>a.at.localeCompare(b.at)),[project.recap]);

  const current=storySelection(items,null,null);
  const locale=useLanguage();
  const labelFor=useMemo(()=>distinctLabels(project.activity,locale),[project.activity,locale]);
  const query=view==='time'?search.trim().toLowerCase():'';
  const relevant=items.filter(e=>(!query ||
    [e.title,e.reason,e.result,e.source,e.next].join(' ').toLowerCase().includes(query)));
  const choice=storySelection(relevant,selected,null);
  const matches=relevant;
  const index=relevant.findIndex(r=>r.id===choice?.id);
  const reading=follow && view==='map' && index>=0;
  const headline=reading ? choice : current;
  useEffect(()=>{filter('');setFollow(false);},[session]);
  const [saved,setSaved]=useState<RecapEntry>();
  const saving=saved && !items.some(r=>r.id===saved.id && r.rev>=saved.rev);
  useEffect(()=>{setCopied(''); if(detail.current) detail.current.scrollTop=0;},[choice?.id,session]);
  function pick(id:string){
    if (!relevant.some(e=>e.id===id)) { filter(''); show(); }
    select(id);
    if (window.matchMedia('(max-width: 890px)').matches)
      requestAnimationFrame(()=>detail.current?.scrollIntoView({block:'start'}));
  }
  function start(target?:Session){
    edit({title:target?sessionLabel(target).slice(0,200):'',reason:'',result:'',next:'',source:target?harness(target)+' · '+stamp(target.at)+' · '+target.id.slice(0,5):ui('직접 작성'),
      state:'open',at:new Date().toISOString(),related:[],sessions:target?[target.id]:[]});
  }
  function records(id?:string){
    show();setLayer('records');setFollow(false);filter('');select(id??null);
  }
  function sessions(){
    setLayer('sessions');show();setFollow(false);
  }
  const branches=(item:RecapEntry)=>items.filter(r=>r.related.includes(item.id));
  const previous=(item:RecapEntry)=>items.filter(r=>item.related.includes(r.id));
  function links(name:string,entries:RecapEntry[]){
    if(!entries.length) return null;
    return <div className="story-links"><h3>{ui(name)}</h3>{entries.map(e=>
      <button key={e.id} onClick={()=>pick(e.id)}>{e.title}<Icon name="chevronRight"/></button>)}</div>;
  }

  return <main className="story" aria-label={ui("프로젝트 작업 지도")}>
    <header className="story-bar">
      <div><Icon name="layout"/><b>{boardName}</b><span>{ui("작업 지도")}</span></div>
      <div><button onClick={board}><Icon name="flow"/>{ui("보드 편집")}</button><button onClick={()=>start()} className="primary"><Icon name="plus"/>{ui("기록 남기기")}</button></div>
    </header>
    <div className="atlas-modes">
      <div role="group" aria-label={ui("지도 종류")}>
        <button aria-pressed={auto} onClick={()=>{if(!auto)sessions();}}><Icon name="flow"/>{ui("세션 지도")} <small>{projectNumber(project.activity.length)}</small></button>
        <button aria-pressed={!auto} onClick={()=>{if(auto)records();}}><Icon name="layout"/>{ui("작업 기록")} <small>{projectNumber(items.length)}</small></button>
      </div>
      <button className="link-button" aria-expanded={help} onClick={()=>setHelp(!help)}>{ui("지도 사용법")}</button>
    </div>
    {help && <div className="atlas-help">
      <p>{ui('세션 지도는 자동으로 채워집니다. 선은 실제로 분기한 세션만 잇습니다. 대화 제목을 누르면 최근 활동이 보입니다.')}</p>
      <p>{ui('작업 기록은 ‘이 세션 기록하기’로 시작하세요. 결정과 이유를 저장한 뒤 다음 기록에서 ‘연결할 앞선 기록’을 고르세요.')}</p>
      <p>{ui('보드 편집에서 실제로 실행할 보드를 그립니다. 지도에서 기록하는 내용은 실행 절차를 바꾸지 않습니다.')}</p>
    </div>}
    {auto ? <SessionMap project={project} session={session} show={id=>{setLayer('sessions');show(id);}} start={start} openEntry={entry=>records(entry.id)}/> :
    <div className="story-content">
      <section className="story-main">
        <div className="story-intro">
          <div className="story-eyebrow">{reading?ui('장면 {0} · {1}',numberOf(index),stamp(choice!.at)):ui("현재 위치")}</div>
          <h1>{headline?.title ?? (project.name||boardName)}</h1>
          <p>{headline?.result || headline?.reason || ui('작업 기록은 직접 남긴 결정과 근거를 보여줍니다.')}</p>
        </div>
        {!!items.length && <div className="story-switch">
          <div role="group" aria-label={ui("작업 지도 보기 방식")}>
            <button aria-pressed={view==='map'} onClick={()=>setView('map')}><Icon name="layout"/>{ui("관계도")}</button>
            <button aria-pressed={view==='time'} onClick={()=>{setFollow(false);setView('time');}}>{ui("시간순")}</button>
          </div>
          {view==='map' && items.length>1?<button type="button" className="story-read"
            onClick={()=>{if(!reading) select(items[0].id);setFollow(!reading);}}>
            <Icon name={reading?'layout':'play'}/>{reading?ui("전체 펼치기"):ui("처음부터 짚기")}
          </button>:<small>{ui("오래된 기록부터 표시합니다.")}</small>}
        </div>}
        {items.length===0 ? <div className="story-empty">
          <h2>{ui("첫 기록에서 관계도를 시작하세요")}</h2>
          <p>{project.activity.length?ui("세션 지도에서 대화를 고른 뒤 ‘이 세션 기록하기’를 누르세요. 제목과 세션이 자동으로 채워집니다."):ui("연결한 폴더에서 Codex나 Claude Code를 사용하면 세션 지도에 대화가 나타납니다.")}</p>
          <button onClick={sessions}>{ui("세션 지도 열기")}</button>
        </div>:view==='map'?<StoryGraph records={items} selected={choice?.id} pick={pick} until={reading?index+1:undefined}/>:
          <section className="story-chronology">
            <input type="search" aria-label={ui("작업 기록 검색")} placeholder={ui("제목, 결정, 근거 검색")} value={search} onChange={e=>filter(e.target.value)}/>
            {!matches.length && <p>{ui("일치하는 기록이 없습니다.")}</p>}
            {matches.map(e=><button key={e.id} aria-pressed={choice?.id===e.id} onClick={()=>pick(e.id)}>
              <time dateTime={e.at}>{stamp(e.at)}</time><span><strong>{e.title}</strong>{query?
                [e.result,e.reason,e.source,e.next].find(v=>v.toLowerCase().includes(query))||e.result:e.result||e.reason}</span><Icon name="chevronRight"/>
            </button>)}
          </section>}
        {choice && <nav className="story-nav" aria-label={ui("기록 순서")}>
          <button disabled={index<=0} onClick={()=>pick(relevant[index-1].id)}>{ui("이전")}</button>
          <div><b>{numberOf(index)} / {numberOf(relevant.length-1)}</b>
          <input type="range" min={0} max={relevant.length-1} step={1} value={index} aria-label={ui("시간순으로 기록 이동")} aria-valuetext={choice.title}
            onChange={e=>pick(relevant[Number(e.target.value)].id)}/></div>
          <button disabled={index>=relevant.length-1} onClick={()=>pick(relevant[index+1].id)}>{ui("다음")}</button>
          <button disabled={!reading && !query && choice.id===current?.id} onClick={()=>{setFollow(false);show();filter('');select(null);}}>{ui("현재로")}</button>
        </nav>}
      </section>
      <aside ref={detail} className="story-detail" aria-label={ui("선택한 작업의 맥락")}>
        <button className="story-back" onClick={()=>detail.current?.previousElementSibling?.scrollIntoView({block:'start'})}><Icon name="chevronUp"/>{ui("지도로 돌아가기")}</button>
        {choice?<article>
          <div className="story-meta"><span className={'state-'+choice.state}>{ui(statusName[choice.state])}</span>
            <time dateTime={choice.at}>{stamp(choice.at)}</time><button className="link-button" onClick={()=>edit(choice)}>{ui("수정")}</button></div>
          <h2 aria-live="polite">{choice.title}</h2>
          {choice.reason && <section><h3>{ui("왜 시작했나")}</h3><p>{choice.reason}</p></section>}
          {choice.result && <section><h3>{ui("확인한 결과")}</h3><p>{choice.result}</p></section>}
          {choice.next && <section className="story-next"><h3>{choice.id===current?.id?ui("다음 할 일"):ui("당시 다음 할 일")}</h3><p>{choice.next}</p></section>}
          <section><h3>{ui("근거")}</h3><p className="story-proof">{choice.source}</p></section>
          <button className="story-copy" onClick={async()=>{
            const text=[boardName,choice.title,choice.reason,choice.result,choice.next && ui('다음 할 일 · {0}',choice.next),ui('근거 · {0}',choice.source)].filter(Boolean).join('\n');
            try{await navigator.clipboard.writeText(text);setCopied('복사했습니다.');}
            catch{setCopied('본문을 직접 선택해 복사하세요.');}
          }}>{ui("이 맥락 복사")}</button><span role="status">{copied&&ui(copied)}</span>
          {links('앞선 기록',previous(choice))}
          {!reading && links('이어진 기록',branches(choice))}
          {!!choice.sessions.length && <section className="story-links"><h3>{ui("관련 세션")}</h3>{choice.sessions.map(id=>{
            const linked=project.activity.find(s=>s.id===id);
            return linked?<button key={id} onClick={()=>show(id)}>{labelFor(linked)} · {harness(linked)}<Icon name="chevronRight"/></button>:
              <p key={id}>{ui('{0} · 활동 기록 미확인',id.slice(0,5))}</p>;
          })}</section>}
        </article>:!items.length?<section><h2>{ui("세션 없이 직접 기록하기")}</h2>
          <p>{ui("회의나 현장에서 확인한 내용도 기록할 수 있습니다. 두 번째 기록부터 ‘연결할 앞선 기록’을 선택하세요.")}</p>
          <button className="story-copy" onClick={()=>start()}>{ui("첫 기록 남기기")}</button></section>:<><h2>{ui("최근 세션")}</h2>
          <div className="story-links">{project.activity.slice(0,6).map(s=>
            <button key={s.id} onClick={()=>show(s.id)}>{labelFor(s)} · {stamp(s.at)}<Icon name="chevronRight"/></button>)}</div></>}

        {saving && <p role="status">{ui("저장된 기록을 불러오는 중입니다.")}</p>}
      </aside>
    </div>}
    {draft && <StoryEditor project={project} initial={draft} api={api} close={()=>edit(undefined)}
      saved={item=>{edit(undefined);setSaved(item);records(item.id);window.dispatchEvent(new Event('anthill-projects'));}}/>}
  </main>;
}
