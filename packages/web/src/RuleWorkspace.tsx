import { ui, useLanguage } from './i18n.ts';
import './rules.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Flow, LayoutDir } from '@aflow/core';
import type { ProjectRules, RulesHarness } from '../../server/src/project-rules.types.ts';
import {projectError} from './shelf.ts';
import type { Api } from './api.ts';
import { Canvas } from './Canvas.tsx';
import type { Target } from './diagram.ts';
import { Icon } from './icons.tsx';
import type { Project } from './Projects.tsx';
import { distinctLabels, projectDate, projectNumber, projectStamp, type SessionRow } from './sessions.ts';
import {
  compareRule, eventId, eventMention, eventName, eventResult, hasEventResult, PAGE_SIZE, ruleGraph, ruleKinds, ruleNote, ruleTitle,
  timeOf, type Comparison, type Observation, type Source,
} from './ruleMap.ts';

type Props={
  project:Project;flow:Flow;api:Api;sessionId?:string;
  board:()=>void;show:(id?:string)=>void;archive:()=>void;
};
const ignore=()=>{};
const disallow=()=>false;
const empty:ProjectRules={sources:[],rules:[],events:[],notes:[]};
const sourceLabel=(s:Source)=>ui(s.scope==='global'?'전역 · {0}':'프로젝트 · {0}',s.label);
const traceSize=6;
const tone={'일치':'positive-text','불일치':'error-text','확인 불가':'warning-text','해당 없음':'muted'};


function EventInfo({event}:{event:Observation}){
  const locale=useLanguage();
  return <div className="rule-proof">
    <div><b>{eventName(event,locale)}</b>{hasEventResult(event)&&
      <span className={event.outcome==='failure'?'error-text':event.outcome==='success'?'positive-text':''}>{eventResult(event,locale)}</span>}</div>
    <time dateTime={event.at}>{projectDate(event.at,{year:'numeric',month:'numeric',day:'numeric'})} · {timeOf(event.at,locale)}</time>
    {!!event.mentions?.length&&<p className="rule-source">{ui('요청에 포함 · {0}',event.mentions.map(name=>eventMention(name,locale)).join(' · '))}<br/>{ui("개별 도구의 실행 여부는 미확인입니다.")}</p>}
    <code>{event.evidence.record} · {event.evidence.byteOffset!==undefined?
      ui('{0}바이트 위치',projectNumber(event.evidence.byteOffset)):ui('{0}행',projectNumber(event.evidence.line))}</code>
  </div>;
}
function RuleInfo({source,item,session,inspect}:{source:Source;item:Comparison;session?:SessionRow;inspect:(e:Observation)=>void}){
  const {rule,verdict,evidence,explanation}=item;
  return <>
    <section>
      <div className="rule-row"><h3>{ui('{0} 원문',ui(ruleKinds[rule.kind]))}</h3>
        {session&&<b className={tone[verdict]}>{ui(verdict)}</b>}</div>
      <p className="rule-text">{rule.text}</p>
      <p className="rule-source">{source.label} · {ui('{0}행',projectNumber(rule.line))}{rule.section?' · '+rule.section:''}</p>
      <code className="rule-source" title={source.version}>{ui('현재 판본 · {0}',source.version.slice(7,19))}</code>
    </section>
    {session?<section>
      <h3>{item.related?ui("관련 활동"):ui("대조 근거")}{evidence.length?' · '+ui('{0}건',projectNumber(evidence.length)):''}</h3>
      <p>{ui(explanation)}</p>
      {evidence.length>0&&<button className="rule-jump" onClick={()=>inspect(evidence.at(-1)!)}>{ui("실제 경로에서 보기")} <Icon name="chevronRight"/></button>}
      {evidence.slice().reverse().map(event=><EventInfo key={eventId(event)} event={event}/>)}
    </section>:<section><h3>{ui("세션 대조")}</h3><p>{ui("왼쪽에서 대화를 선택하면 해당 세션의 도구 호출과 결과를 확인할 수 있습니다.")}</p></section>}
  </>;
}

function EvidenceView({data,flow,session,project,harness,show,archive,waiting}:{
  waiting:boolean;
  data:ProjectRules;session?:SessionRow;harness:RulesHarness;
}&Pick<Props,'flow'|'project'|'show'|'archive'>){
  const [direction,setDirection]=useState<LayoutDir>(flow.layout);
  const [sourceId,choose]=useState<string>();
  const [section,setSection]=useState('');
  const [query,filter]=useState('');
  const [matched,onlyMatched]=useState(false);
  const [page,setPage]=useState(0);
  const [tracePage,setTracePage]=useState(0);
  const [panel,setPanel]=useState<'rules'|'trace'>('rules');
  const [selected,select]=useState<Target|null>(null);
  const [center,setCenter]=useState<Target & {request:number}>();
  const [fit,setFit]=useState(0);
  const inspector=useRef<HTMLDivElement>(null);
  const locale=useLanguage();
  const label=useMemo(()=>distinctLabels(project.activity,locale),[project.activity,locale]);
  const parent=session?.parentId?project.activity.find(row=>row.id===session.parentId):undefined;
  const children=session?project.activity.filter(row=>row.parentId===session.id):[];
  const reviewers=children.filter(c=>c.role==='cx-review'||c.role==='reviewer');
  // Compared with the rules as they read now. What the session was given back then is not known, and the panel says so.
  const all=useMemo(()=>data.rules.map(rule=>compareRule(rule,data.events,harness)),[data,harness]);
  const sources=data.sources;
  const source=sources.find(s=>s.id===sourceId) ??
    sources.find(s=>s.scope==='project'&&all.some(r=>r.rule.source===s.id)) ??
    sources.find(s=>all.some(r=>r.rule.source===s.id)) ?? sources[0];
  const term=query.trim().normalize('NFC').toLowerCase();
  const sections=[...new Set(data.rules.filter(rule=>rule.source===source?.id&&rule.section).map(rule=>rule.section!))];
  const sectionName=sections.includes(section)?section:'';
  const filtered=useMemo(()=>all.filter(({rule})=>rule.source===source?.id && (!sectionName||rule.section===sectionName) &&
    (!term||(rule.title+' '+rule.text).normalize('NFC').toLowerCase().includes(term))),[all,source,term,sectionName]);
  const hits=useMemo(()=>filtered.filter(item=>item.evidence.length>0),[filtered]);
  const rules=session&&matched?hits:filtered;
  const trace=!!session && (panel==='trace'||!data.rules.length);
  const pages=Math.max(1,Math.ceil(trace?data.events.length/traceSize:rules.length/PAGE_SIZE));
  const cursor=Math.min(trace?tracePage:page,pages-1);
  const start=trace?Math.max(0,data.events.length-(cursor+1)*traceSize):cursor*PAGE_SIZE;
  const list=useMemo(()=>rules.slice(start,start+PAGE_SIZE),[rules,start]);
  const events=useMemo(()=>data.events.slice(start,data.events.length-cursor*traceSize),[data,start,cursor]);
  const graph=useMemo(()=>ruleGraph(flow,direction,source,list,!!session,trace?events:undefined,locale),
    [flow,direction,source,list,!!session,trace,events,locale]);
  const focus=selected && graph.items.has(selected.id)?selected:null;
  const chosen=focus?graph.items.get(focus.id):undefined;
  const active=chosen?.comparison ?? (!focus && !trace?list[0]:undefined);
  const observed=chosen?.event ?? (!focus && trace?events.at(-1):undefined);
  const unavailable=!graph.doc.nodes.length;
  useEffect(()=>{setTracePage(0);select(null);setCenter(undefined);if(!session)onlyMatched(false);},[session?.id]);
  useEffect(()=>{if(!waiting && sourceId && !sources.some(s=>s.id===sourceId)){
    choose(undefined);filter('');setPage(0);setSection('');select(null);
  }},[waiting,sourceId,sources]);
  const switchPage=(n:number)=>{(trace?setTracePage:setPage)(n);select(null);setFit(v=>v+1);};
  const pick=(t:Target|null)=>{select(t);if(inspector.current)inspector.current.scrollTop=0;};
  const reveal=(id:string)=>{
    const target:Target={type:'node',id};pick(target);
    setCenter(last=>({...target,request:(last?.request??0)+1}));
  };
  function changePanel(next:'rules'|'trace'){
    setPanel(next);setFit(v=>v+1);pick(null);
  }
  function inspect(e:Observation){
    const position=data.events.indexOf(e);
    if(position<0)return;
    setTracePage(Math.floor((data.events.length-position-1)/traceSize));
    changePanel('trace');
    pick({type:'node',id:eventId(e)});
  }
  if(waiting)return <div className="workspace-empty" role="status">{ui("운영 규칙을 확인하고 있습니다.")}</div>;
  return <div className="editor-columns rule-columns">
    <section className="rule-stage" aria-label={ui("운영 규칙과 세션 대조")}>
      <div className="rule-tools">
        <div className="direction" role="group" aria-label={ui("캔버스 보기")}>
          <button aria-pressed={!trace} disabled={!!session&&!data.rules.length} onClick={()=>changePanel('rules')}>{session?ui("규칙 대조"):ui("규칙 보기")}</button>
          {session&&<button aria-pressed={trace} onClick={()=>changePanel('trace')}>{ui("실제 경로")}</button>}
        </div>
        {!trace&&source&&<select aria-label={ui("규칙 문서")} value={source.id} onChange={ev=>{
          choose(ev.target.value);filter('');setSection('');switchPage(0);
        }}>{sources.map(s=><option key={s.id} value={s.id}>{sourceLabel(s)}</option>)}</select>}
        {trace&&<span className="rule-caption">{ui('관측 순서 · {0}건',projectNumber(data.events.length))}</span>}
        <div className="direction" role="group" aria-label={ui("지도 방향")}>
          {(['LR','TB'] as const).map(dir=><button key={dir} aria-pressed={dir===direction}
            onClick={()=>{setDirection(dir);setFit(v=>v+1)}}>{dir==='LR'?ui("가로"):ui("세로")}</button>)}
        </div>
      </div>
      <div className="rule-viewport">
        {unavailable?<div className="empty-state" role="status">
          <strong>{trace?ui("대조할 실행 기록이 없습니다."):matched?ui("관련 활동을 찾지 못했습니다."):term?ui("일치하는 규칙이 없습니다."):ui("읽을 수 있는 규칙이 없습니다.")}</strong>
          <p>{trace?ui("기록이 없으면 규칙과 견주지 않습니다."):matched?ui("관련 활동이 없는 규칙도 확인할 수 있습니다."):term?ui("다른 검색어를 입력하세요."):
            ui('연결한 폴더의 {0} 또는 {1}를 확인하세요.',harness==='codex'?'AGENTS.md':'CLAUDE.md','PROJECT.md')}</p>
          {term&&!trace&&<button onClick={()=>{filter('');switchPage(0)}}>{ui("검색 지우기")}</button>}
          {matched&&!trace&&<button onClick={()=>{onlyMatched(false);switchPage(0)}}>{ui("전체 규칙 보기")}</button>}
        </div>:<Canvas doc={graph.doc} readOnly selected={focus} select={pick} edit={disallow} focus={center}
            tidyUp={ignore} fitRequest={fit} threads={[]} people={[]} publish={ignore} issues={[]} openThread={ignore}/>}
      </div>
      <div className="rule-footer">
        <span>{trace?ui("화살표는 기록 순서입니다."):graph.ordered?ui("점선 화살표는 문서의 번호 순서입니다."):
          session?ui("점선은 문서 관계 또는 미확인 경로입니다."):ui("점선은 문서와 규칙의 관계입니다.")}</span>
        {pages>1&&<div className="rule-pages">
          <button aria-label={trace?ui("이전 활동"):ui("이전 규칙")} disabled={trace?cursor>=pages-1:cursor===0} onClick={()=>switchPage(cursor+(trace?1:-1))}><Icon name="chevronRight"/></button>
          <span>{projectNumber(trace?pages-cursor:cursor+1)} / {projectNumber(pages)}</span>
          <button aria-label={trace?ui("최근 활동"):ui("다음 규칙")} disabled={trace?cursor===0:cursor>=pages-1} onClick={()=>switchPage(cursor+(trace?-1:1))}><Icon name="chevronRight"/></button>
        </div>}
      </div>
    </section>
    <aside className="inspector rule-inspector" aria-label={ui("규칙과 관측 근거")}>
      <div className="inspector-heading"><h2>{session?ui("세션 대조"):ui("운영 규칙")}</h2>
        <button className="link-button" onClick={archive}>{ui("작업 지도")}<Icon name="chevronRight"/></button></div>
      <div className="inspector-scroll" ref={inspector}>
        <section>
          <label className="field">{ui("대조할 세션")}
            <select value={session?.id??''} onChange={ev=>show(ev.target.value||undefined)}>
              <option value="">{ui("규칙만 보기")}</option>
              {project.activity.filter(row=>row.harness===harness).map(row=>
                <option key={row.id} value={row.id}>{label(row)}</option>)}
            </select>
          </label>
          {session&&<>
            <p className="rule-source">{projectStamp(session.at)} · {ui('활동 {0}건',projectNumber(session.count))}</p>
            {parent?<button className="rule-jump" onClick={()=>show(parent.id)}>{ui('상위 세션 · {0}',label(parent))}</button>:
              <p className="rule-source">{ui("상위 세션 미확인")}</p>}
            {children.length>0&&<details><summary>{ui('하위 세션 {0}개',projectNumber(children.length))}</summary>
              {children.map(c=><button className="rule-jump" key={c.id} onClick={()=>show(c.id)}>{label(c)}</button>)}</details>}
          </>}
          {!sources.some(s=>s.scope==='project')&&<p className="rule-caution">{ui("프로젝트 지침 문서 미확인")}</p>}
          {session&&<p className="rule-caution">{ui("지금 문서의 규칙과 기록을 견준 결과입니다. 그때 세션이 받은 지침은 확인할 수 없습니다.")}</p>}
          {session&&data.notes.some(note=>note.includes('일부')||note.includes('MiB'))&&
            <p className="rule-caution">{ui("일부 기록만 확인했습니다. 아래 확인 범위를 참조하세요.")}</p>}
        </section>
        {!trace&&source&&<section>
          {sections.length>1&&<label className="field">{ui("문서 항목")}
            <select value={sectionName} onChange={e=>{setSection(e.target.value);filter('');switchPage(0);}}>
              <option value="">{ui("전체 항목")}</option>{sections.map(name=><option key={name}>{name}</option>)}
            </select>
          </label>}
          <label className="field">{ui('규칙 후보 {0}개',projectNumber(filtered.length))}
            <input type="search" placeholder={ui("규칙 또는 명령 검색")} value={query} onChange={ev=>{filter(ev.target.value);switchPage(0)}}/>
          </label>
          {session&&<label className="rule-row"><input type="checkbox" checked={matched}
            onChange={e=>{onlyMatched(e.target.checked);switchPage(0)}}/>{ui('관련 활동이 있는 규칙만 보기 · {0}',projectNumber(hits.length))}</label>}
          {session&&rules.length>0&&<div className="rule-counts">
            {(['일치','불일치','확인 불가','해당 없음'] as const).map(v=><span key={v} className={tone[v]}>{ui(v)} · {projectNumber(rules.filter(r=>r.verdict===v).length)}</span>)}
          </div>}
        </section>}
        {chosen?.description&&<section><p>{ui(chosen.description)}</p></section>}
        {!trace&&active&&source&&<RuleInfo item={active} source={source} session={session} inspect={inspect}/>}
        {!trace&&active&&reviewers.length>0&&/검토|\breview\b/i.test(active.rule.text)&&<section>
          <h3>{ui("검토 역할로 연결된 세션")}</h3>
          <p className="rule-source">{ui("역할만 확인됐습니다. 검토 대상과 독립성은 별도 확인이 필요합니다.")}</p>
          {reviewers.map(r=><button key={r.id} className="rule-jump" onClick={()=>show(r.id)}>{label(r)}</button>)}
        </section>}
        {trace&&observed&&<section><h3>{ui("선택한 활동")}</h3><EventInfo event={observed}/></section>}
        {!unavailable&&<section><h3>{trace?ui("현재 구간"):ui("화면에 표시된 규칙")}</h3>
          {trace?events.map(e=><button className="rule-jump" key={eventId(e)} aria-pressed={observed===e}
            onClick={()=>reveal(eventId(e))}>{timeOf(e.at,locale)} · {eventName(e,locale)}{hasEventResult(e)&&' · '+eventResult(e,locale)}</button>):
            list.map(item=><button className="rule-jump" key={item.rule.id} aria-pressed={item===active}
              onClick={()=>reveal('rule-'+item.rule.id)}>{ui('{0}행',projectNumber(item.rule.line))} · {ruleTitle(item.rule,locale)}</button>)}
        </section>}
        <section><h3>{ui("확인 범위")}</h3>
          {data.notes.map((message,i)=><p className="rule-source" key={i}>{ruleNote(message,locale)}</p>)}
        </section>
      </div>
    </aside>
  </div>;
}

export function RuleWorkspace({project,sessionId,api,flow,show,board,archive}:Props) {
  const session=project.activity.find(row=>row.id===sessionId);
  const [choice,setChoice]=useState<RulesHarness>(()=>session?.harness??project.activity[0]?.harness??'codex');
  const harness=session?.harness??choice;
  const missing=!!sessionId&&!session;
  const key=JSON.stringify([project.path,harness,sessionId]);
  const [result,setResult]=useState<{key:string;data?:ProjectRules;error?:string}>();
  const [reload,refresh]=useState(0);
  const [busy,setBusy]=useState(false);
  const data=result?.key===key?result.data:undefined;
  const error=result?.key===key?result.error:undefined;
  useEffect(()=>{if(session)setChoice(session.harness);},[session?.harness]);
  const queue=useRef(ignore);
  useEffect(()=>{
    if(missing){setBusy(false);return;}
    let live=true, running=false, dirty=false;
    let timer:number|undefined;
    const load=()=>{
      if(!live||running)return;
      running=true;
      dirty=false;
      setBusy(true);
      api.projectRules(project.path,harness,sessionId).then(data=>{
        if(live)setResult({key,data});
      }).catch(err=>{
        if(live)setResult({key,error:(err as Error).message});
      }).finally(()=>{
        if(!live)return;
        running=false;setBusy(false);
        if(dirty)queue.current();
      });
    };
    // Coalesce a stream of activity notifications without deferring the
    // request until an active session goes quiet.
    queue.current=()=>{
      if(!live)return;
      dirty=true;
      if(!running&&timer===undefined)timer=window.setTimeout(()=>{timer=undefined;load();},600);
    };
    load();
    return ()=>{live=false;window.clearTimeout(timer);queue.current=ignore;};
  },[api,key,project.path,harness,sessionId,missing,reload]);
  const prior=useRef({key,count:session?.count});
  useEffect(()=>{
    if(prior.current.key===key&&prior.current.count!==session?.count)queue.current();
    prior.current={key,count:session?.count};
  },[key,session?.count]);
  useEffect(()=>{
    const update=()=>refresh(n=>n+1);
    window.addEventListener('focus',update);
    return ()=>window.removeEventListener('focus',update);
  },[]);
  return <main className="workspace rule-workspace" aria-label={ui("프로젝트 운영 규칙")}>
    <header className="workspace-header">
      <div className="doc-name">
        <span className="doc-glyph"><Icon name="layout"/></span>
        <h1 title={project.name||flow.title}>{project.name||flow.title}</h1>
        <span className="badge">{session?ui("세션 대조"):ui("운영 규칙")}</span>
      </div>
      <div className="header-tools">
        <div className="direction" role="group" aria-label={ui("규칙을 볼 도구")}>
          {(['codex','claude'] as const).map(id=><button key={id} aria-pressed={id===harness}
            onClick={()=>{if(id!==harness){setChoice(id);show();}}}>{id==='codex'?'Codex':'Claude Code'}</button>)}
        </div>
        <button onClick={()=>refresh(n=>n+1)} disabled={busy||missing}>{busy?ui("확인 중"):ui("새로고침")}</button>
        <button onClick={board} className="primary"><Icon name="flow"/>{ui("보드 편집")}</button>
      </div>
    </header>
    {missing?<section className="workspace-empty" role="status"><h2>{ui("이 세션은 현재 프로젝트에서 찾을 수 없습니다.")}</h2>
      <button onClick={()=>show()}>{ui("규칙만 보기")}</button></section>:
      error?<section className="workspace-empty" role="alert"><h2>{ui("운영 규칙을 읽지 못했습니다.")}</h2>
        <p>{projectError(error)}</p><button onClick={()=>refresh(n=>n+1)}>{ui("다시 시도")}</button></section>:
      <EvidenceView key={harness} waiting={!data} data={data??empty} flow={flow} project={project} harness={harness}
        session={session} show={show} archive={archive}/>}
  </main>;
}
