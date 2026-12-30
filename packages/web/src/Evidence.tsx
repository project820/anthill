/// <reference types="vite/client" />
import { getAppLocale, ui, useLanguage } from './i18n.ts';
import {createContext,useCallback,useContext,useEffect,useRef,useState,type ReactNode} from 'react';
import {
  candidate,decisionState,evidence,history,isOrder,isRelease,issueText,keyOf,localeTag,pointItem,quotation,relations,reviewStatus,sourceTitle,transport,
  type Entry,type FlowDoc,type LabState,type Op,type Point,type QueueItem,type Relation
} from '@aflow/core';
import {ApiError,type Api} from './api.ts';
import {displayNumber} from './commentTarget.ts';
import {portsOf,isHidden} from './diagram.ts';
import {readIdeaSources,type IdeaSource} from './ideaTools.ts';
import {newId} from '@aflow/core';

import {clearSent,draftKey,readDraft} from './labDraft.ts';
function useDraft(key:string,stamp?:string){
  const [draft,set]=useState(()=>readDraft(sessionStorage,key));
  const change=(text:string)=>{
    const next={text,stamp};set(next);sessionStorage.setItem(key,JSON.stringify(next));
  };
  const clear=()=>{if(clearSent(sessionStorage,key,draft))set({text:''});};
  return {draft,change,clear};
}

const lab=import.meta.env?.MODE==='lab';
export const visibleStatus=(status:string, simulation=lab)=>ui(simulation?status:status==='승인 요청'?'질문':status==='승인'?'결정함':status);
const displayDate=(time:string)=>new Date(time).toLocaleString(localeTag(getAppLocale()));

function questionLabel(q:QueueItem, rows:Entry[]){
  if(lab&&q.target.type==='node'&&q.flowId==='quote'&&q.target.id==='order')return ui('운송비를 반영해도 A사를 선택할까요?');
  if(lab&&q.target.type==='node'&&q.flowId==='release'&&q.target.id==='test')return ui('배포 검사 결과를 확인할까요?');
  if(rows.findLast(e=>e.kind==='request')?.reason)return q.label;
  const ending='을 다시 확인할까요?';
  return q.label.endsWith(ending)?ui('{0}을 다시 확인할까요?',q.label.slice(0,-ending.length)):q.label;
}

function evidenceTitle(doc:FlowDoc,p:Point){
  const item=pointItem(doc,p);
  return item?'title' in item?item.title:item.label||ui('연결선'):ui('대상 없음');
}
function displayBasis(items:ReturnType<typeof evidence>['items']){
  const context=items.map(item=>'title' in item?[item.title,item.body.split('<!-- anthill:source')[0].trim().slice(0,160)]
    .filter(Boolean).map(sourceTitle).join(' · '):item.label?sourceTitle(item.label):ui(item.relation||'자유')).join(' ← ');
  const notes=items.flatMap(item=>'source' in item&&item.description?[sourceTitle(item.description.slice(0,150))]:[]);
  return notes.length?ui('{0} · 선 의미 {1}',context,notes.join(' / ')):context;
}
const Lab=createContext<{state?:LabState;refresh:()=>Promise<void>;error:string;pick:(q:QueueItem)=>void;api:Api}|null>(null);
export function EvidenceProvider({api,human,pick,children}:{api:Api;human:boolean;pick:(q:QueueItem)=>void;children:ReactNode}){
  const locale=useLanguage();
  const [state,setState]=useState<LabState>(),[error,setError]=useState('');
  const serial=useRef(0),access=useRef<string|undefined>(undefined);
  const refresh=useCallback(async()=>{
    if(!human)return;
    const request=++serial.current;
    try{
      const data=await api.lab();
      if(request===serial.current){
        const key=JSON.stringify(Object.values(data.boards).flatMap(b=>b.restricted).sort());
        if(access.current!==undefined&&access.current!==key){
          window.dispatchEvent(new Event('lab-access'));window.dispatchEvent(new Event('anthill-projects'));
        }
        access.current=key;setState(data);setError('');
      }
    }catch(e){if(request===serial.current)setError((e as Error).message);}
  },[api,human]);
  useEffect(()=>{
    void refresh();
    const timer=setInterval(()=>{if(!document.hidden)void refresh();},4000);
    window.addEventListener('focus',refresh);window.addEventListener('anthill-projects',refresh);
    return ()=>{serial.current++;clearInterval(timer);window.removeEventListener('focus',refresh);window.removeEventListener('anthill-projects',refresh);};
  },[refresh,locale]);
  return <Lab.Provider value={{api,pick,state,refresh,error}}>{children}</Lab.Provider>;
}
export function Questions(){
  const {state,error,refresh,pick,api}=useContext(Lab)!;
  const [warning,warn]=useState('');
  if(error)return <button onClick={refresh}>{ui('질문 새로고침 · 연결 확인')}</button>;
  if(!state)return <p role="status" className="sidebar-message">{ui('판단 기록을 불러옵니다.')}</p>;
  const held=state.queue.filter(q=>q.status==='보류');
  const active=state.queue.filter(q=>q.status!=='보류');
  const groups=new Map<string,QueueItem[]>();
  for(const q of active){
    const key=q.cause?JSON.stringify([q.flowId,q.cause.id]):q.key;
    const group=groups.get(key)??[];
    group.push(q);groups.set(key,group);
  }
  function question(q:QueueItem){
    const read=localStorage.getItem('lab.seen.'+q.key);
    return <button key={q.key} className="lab-question" onClick={()=>{localStorage.setItem('lab.seen.'+q.key,'1');pick(q);}}>
      <small>{!read&&'● '}{visibleStatus(q.status)}</small><span>{questionLabel(q,history(state?.boards[q.flowId]?.entries??[],q.target))}</span></button>;
  }
  const recovery=Object.values(state.boards).flatMap(board=>board.restricted.flatMap(id=>{
    const last=board.entries.findLast(e=>e.kind==='access'&&e.source?.flowId===id);
    return last?[<button key={id} className="lab-question" onClick={async()=>{
      try{
        await api.labEvent(last.flowId,{kind:'access',value:'복구',target:last.target,source:last.source,rev:board.rev,revision:board.revision});
        warn('');
      }catch(e){warn((e as Error).message);}
      await refresh();
    }}>{ui('가상 원본 접근 복구 · {0}',id)}</button>]:[];
  }));
  if(!state.queue.length&&!recovery.length)return null;
  return <section className="lab-questions" aria-label={ui('판단할 질문')}>
    {!!active.length&&<><div className="sidebar-heading"><h2>{ui('내 판단이 필요한 일')}</h2><span>{displayNumber(active.length)}</span></div>
      {[...groups].map(([key,group])=>group.length===1?question(group[0]):
        <div key={key}><small>{ui('{0} 변경 · {1}건',group[0].cause?.title??'',displayNumber(group.length))}</small>{group.map(question)}</div>)}</>}
    {recovery}{warning&&<p role="alert">{ui(warning)}</p>}
    {!!held.length&&<details><summary>{ui('나중에 보기 · {0}',displayNumber(held.length))}</summary>{held.map(question)}</details>}
  </section>;
}

type Send=(kind:string,value?:string,reason?:string,extra?:Record<string,unknown>)=>Promise<boolean>;
type Edit=(ops:Op[])=>boolean;
const labels:Record<Entry['kind'],string>={approve:lab?'사람 승인':'결정',defer:'보류',request:lab?'승인 요청':'질문',check:'검사',review:'검토',skip:'생략',exception:'예외',
  delivery:'가상 전달',rule:'지침 변경',comment:'지적',suggestion:'반복 제안',access:'참조 접근',adopt:'제목 채택',undo:'채택 취소'};
/** Older records can contain caller-provided values as well as the built-in choices. */
export function evidenceValue(entry: Pick<Entry,'kind'|'value'|'flowId'>){
  if(entry.kind==='approve'){
    return entry.value==='현재 내용'||entry.flowId==='quote'&&['A사','B사'].includes(entry.value)?ui(entry.value):entry.value;
  }
  if(['access','check','review','rule','skip','exception','suggestion'].includes(entry.kind))return ui(entry.value);
  return entry.value;
}

export function DecisionActions({status,release,company,note,canApprove,send,clear,reset}:{
  status:ReturnType<typeof decisionState>;release:boolean;company:string;note:string;canApprove:boolean;send:Send;clear:()=>void;reset:()=>void;
}){
  return <div className="lab-row">
    <button className="primary" disabled={!canApprove}
      onClick={async()=>{if(await send('approve',company||'현재 내용',note)){clear();reset();}}}>
      {company?ui('{0} 현재 판본 승인',ui(company)):ui(release?'현재 판본 모의 승인':lab?'현재 판본 승인':'결정 기록')}
    </button>
    {status==='미요청'?<button disabled={!note.trim()} onClick={async()=>{if(await send('request','',note))clear();}}>
      {ui(lab?'판단 요청':'질문으로 남기기')}</button>:
      status!=='보류'&&<button onClick={()=>send('defer','',note)}>{ui('나중에 보기')}</button>}
  </div>;
}

function Timeline({rows}:{rows:Entry[]}){
  if(!rows.length)return null;
  return <details><summary>{ui('판단과 변경 이력 · {0}',displayNumber(rows.length))}</summary>
    {[...rows].reverse().map(e=><article key={e.id}>
      <strong>r{e.rev} · {e.simulation?ui('모의 {0}',ui(labels[e.kind])):ui(labels[e.kind])} {e.reviewer&&ui(e.reviewer)} {evidenceValue(e)}</strong>
      <p>{e.kind==='check'||e.kind==='comment'?ui(e.reason):e.reason}</p><small>{e.summary}</small>
      <small>{e.project} · {e.actor} · {displayDate(e.at)}</small>
      {e.run&&<small>{e.run.id} · {e.run.step} · {ui('{0}회차',displayNumber(e.run.visit))}</small>}
    </article>)}</details>;
}

function CrossReference({id,source,rows,send,open}:{id:string;source:IdeaSource;rows:Entry[];send:Send;open:(flowId:string,nodeId:string)=>void}){
  const {api,state}=useContext(Lab)!;
  const [snapshot,setSnapshot]=useState<IdeaSource>(),[problem,setProblem]=useState(''),[attempt,retry]=useState(0);
  const rev=state?.boards[source.flowId]?.rev;
  const restricted=Object.values(state?.boards??{}).some(b=>b.restricted.includes(source.flowId));
  useEffect(()=>{
    let live=true;setSnapshot(undefined);setProblem('');
    if(!restricted)void api.sourceSnapshot(id,source.flowId,source.nodeId).then(s=>{if(live)setSnapshot(s);}).catch(e=>{
      if(live)setProblem(e instanceof ApiError&&e.status===404?e.message:e instanceof ApiError&&e.status===403?'접근 제한':'원본 확인 실패');
    });
    return ()=>{live=false;};
  },[id,source.flowId,source.nodeId,api,rev,restricted,attempt]);
  const last=rows.findLast(e=>(e.kind==='adopt'||e.kind==='undo')&&e.source?.flowId===source.flowId&&e.source?.nodeId===source.nodeId);
  const adopted=last?.kind==='adopt'?last.source:null;
  return <details><summary>{ui('다른 보드 참조 · {0}',ui(restricted?'접근 제한':problem||(!snapshot?'확인 중':snapshot.title!==(adopted??source).title?'판본 변경':adopted?'채택함':'참고 중')))}</summary>
    {!restricted&&<p>{ui('참조 r{0} · {1}',source.rev,source.title)}</p>}
    {!restricted&&adopted&&<p>{ui('채택본 r{0} · {1}',adopted.rev,adopted.title)}</p>}
    {snapshot&&!restricted&&<>
      <p>{ui('원본 r{0} · {1}',snapshot.rev,snapshot.title)}</p>
      <button onClick={()=>open(source.flowId,source.nodeId)}>{ui('원본 노드 열기')}</button>
      {snapshot.title!=='제목 숨김'&&snapshot.rev!==adopted?.rev&&<button onClick={()=>send('adopt','','',{source:snapshot})}>{ui('이 판본의 제목 채택')}</button>}
    </>}
    {!restricted&&problem&&<button onClick={()=>retry(n=>n+1)}>{ui('다시 확인')}</button>}
    {adopted&&<button onClick={()=>send('undo','','',{source})}>{ui('채택 취소')}</button>}
    {restricted&&<small>{ui('모든 시험 창에서 이 원본을 숨겼습니다. 이전에 복제한 제목은 보존합니다.')}</small>}
    <small>{ui('제목만 별도로 보관합니다. 실행 권한과 승인을 가져오지 않습니다.')}</small>
    {lab&&<button onClick={()=>send('access',restricted?'복구':'제한','',{source})}>{ui(restricted?'가상 참조 접근 복구':'가상 참조 접근 제한')}</button>}
  </details>;
}

export function SuggestionActions({send,intent}:{send:Send;intent:string}){
  return <div className="lab-row">{['채택','보류','취소'].map(value=>
    <button key={value} onClick={()=>send('suggestion',value,intent)}>{ui(value)}</button>
  )}</div>;
}

function AgentHistory({rows,send,rule,threads,storageKey}:{storageKey:string;rows:Entry[];send:Send;rule:string;threads:()=>void}){
  const [agent,setAgent]=useState('Codex'),[session,setSession]=useState('1');
  const {draft:{text:ask},change:setAsk,clear}=useDraft(storageKey);
  const receipts=rows.filter(e=>e.kind==='delivery'&&e.receipt);
  const cases=candidate(rows,issueText);
  const suggestion=rows.findLast(e=>e.kind==='suggestion');
  const [intent,setIntent]=useState(()=>suggestion?.reason??ui('운송비 포함 여부를 명시해 주세요.'));
  return <>
    <h3>{ui('가상 에이전트 · {0}',ui(rule))}</h3>
    <p>{ui(rule==='지침 1판'?'견적 비교 시 운송비 포함 여부를 표시한다.':'운송비가 미정이면 순위도 미정으로 둔다.')}</p>
    <small>{ui('로컬 수신기만 사용합니다. 외부 세션의 전달·열람·수행 여부는 미확인입니다.')}</small>
    <div className="lab-row">
      <select aria-label={ui('가상 에이전트')} value={agent} onChange={e=>setAgent(e.target.value)}><option>Codex</option><option>Claude</option></select>
      <select aria-label={ui('가상 세션')} value={session} onChange={e=>setSession(e.target.value)}>{['1','2','3'].map(s=><option key={s} value={s}>{ui('세션 {0}',displayNumber(Number(s)))}</option>)}</select>
    </div>
    <textarea placeholder={ui('선택한 항목에서 확인할 점')} aria-label={ui('가상 검토 요청')} rows={2} value={ask} onChange={e=>setAsk(e.target.value)}/>
    <div className="lab-row">
      <button disabled={!ask.trim()} onClick={async()=>{if(await send('ask',agent,ask,{session}))clear();}}>{ui('주석으로 검토 요청')}</button>
      <button onClick={threads}>{ui('주석 보기')}</button>
    </div>
    <small>{ui('답변은 요청한 위치의 주석에 남습니다.')}</small>
    <div className="lab-row">{['목록','본문'].map(scope=><button key={scope} onClick={()=>send('delivery',agent,'',{session,scope})}>{ui(scope==='목록'?'목록 전달':'본문 전달')}</button>)}
      <button onClick={()=>send('rule')}>{ui('지침 판본 바꾸기')}</button></div>
    <details open><summary>{ui('전달 이력 · {0}',displayNumber(receipts.length))}</summary>
      {!receipts.length&&<p>{ui('이 항목의 전달 기록이 없습니다.')}</p>}
      {[...receipts].reverse().map(e=>{
        const r=e.receipt!;
        return <article key={e.id}><strong>{r.harness} · {ui(r.edition)} · {ui(r.scope)}</strong>
          <small>{r.path} · r{e.rev} · {ui('지침 본문 {0}바이트',displayNumber(r.bytes))}</small>
          <small>{ui(r.edition===rule?'현재 지침':'이전 지침')} · {ui(r.observed?'로컬 응답 처리':'행동 미관측')} · {ui(r.verified?'주석 저장 확인':'결과 미검증')}</small>
          {r.thread&&<small>{ui('대상만 발췌했습니다. 지침 전달 기록과 구분합니다.')}</small>}
          <details><summary>{ui('호출 근거')}</summary><small>{r.session} · {r.call} · {displayDate(e.at)}</small></details>
        </article>;
      })}
    </details>
    <details><summary>{cases.length>=2?ui('반복 지적 {0}건 · 제안 {1}',displayNumber(cases.length),ui(suggestion?.value??'검토')):ui('반복 지적 {0}건',displayNumber(cases.length))}</summary>
      <p>{ui('운송비 포함 여부를 명시해 주세요.')}</p><button onClick={()=>send('comment',agent,'',{session})}>{ui('선택한 세션에 지적 기록')}</button>
      {cases.map(c=><small key={c.id}>{c.receipt?.session} · {c.receipt&&ui(c.receipt.scope)} · {c.receipt?.call}</small>)}
      {cases.length>=2&&<>
        <label>{ui('제안 문구')}<input value={intent} onChange={e=>setIntent(e.target.value)}/></label>
        <SuggestionActions send={send} intent={intent}/>
        <small>{ui('제안만 기록합니다. 지침을 자동으로 변경하지 않습니다.')}</small>
      </>}
    </details>
  </>;
}

function Release({doc,rows,send,edit,reason}:{doc:FlowDoc;rows:Entry[];send:Send;edit:Edit;reason:string}){
  const [reviewer,selectReviewer]=useState('검토자 2');
  const status=reviewStatus(rows);
  const build=doc.nodes.find(n=>n.id==='build');
  return <>
    <h3>{ui('{0} · 검사 {1}',build?.title??ui('검사 대상 없음'),ui(status.check?.value??'미확인'))}</h3>
    <p>{ui('가상 검토 {0}/{1}명 통과 · {2}명 배정',displayNumber(status.passed),displayNumber(2),displayNumber(status.assigned))}</p>
    <small>{ui('한 사람이 두 역할을 시험합니다. 독립성은 미확인입니다. 기준 입력 A와 대조하며 실제 배포는 차단합니다.')}</small>
    <div className="lab-row">
      {['A','B'].map(v=><button key={v} disabled={!build||build.title==='판본 '+v} onClick={()=>edit([{op:'node.update',id:'build',set:{title:'판본 '+v,body:'검사 대상 '+v}}])}>{ui('판본 {0}',v)}</button>)}
      <button onClick={()=>send('check')}>{ui('다시 검사')}</button>
    </div>
    <div className="lab-row"><select aria-label={ui('검토자')} value={reviewer} onChange={e=>selectReviewer(e.target.value)}><option value="검토자 1">{ui('검토자 1')}</option><option value="검토자 2">{ui('검토자 2')}</option></select>
      {['배정','통과','반려'].map(value=><button key={value} onClick={()=>send('review',value,'',{reviewer})}>{ui(value)}</button>)}</div>
    <div className="lab-row">{['예외','생략'].map(v=><button key={v} disabled={!reason.trim()} onClick={()=>send(v==='예외'?'exception':'skip',v,reason)}>{ui(v==='예외'?'예외 기록':'생략 기록')}</button>)}</div>
  </>;
}

function Connect({doc,p,edit}:{doc:FlowDoc;p:Point;edit:Edit}){
  const nodes=doc.nodes.filter(n=>n.kind!=='group'&&!isHidden(doc,n));
  const start=nodes.find(n=>n.id===p.id);
  const [endId,setEnd]=useState(''),[from,setFrom]=useState(''),[to,setTo]=useState('');
  const end=nodes.find(n=>n.id===endId&&n.group===start?.group);
  if(!start||p.type!=='node')return null;
  const outputs=portsOf(start,'out'),inputs=end?portsOf(end,'in'):[];
  const source=outputs.find(o=>o.id===from)??outputs[0],target=inputs.find(i=>i.id===to)??inputs[0];
  return <details><summary>{ui('다른 노드에 연결')}</summary>
    {outputs.length>1&&<select aria-label={ui('출발 단자')} value={source.id} onChange={e=>setFrom(e.target.value)}>{outputs.map(o=><option key={o.id} value={o.id}>{o.label||ui('기본 출력')}</option>)}</select>}
    <select aria-label={ui('연결할 노드')} value={end?.id??''} onChange={e=>{setEnd(e.target.value);setTo('');}}>
      <option value="">{ui('연결할 노드 선택')}</option>{nodes.filter(n=>n.id!==p.id&&n.group===start.group).map(n=><option key={n.id} value={n.id}>{n.title}</option>)}
    </select>
    {end&&inputs.length>1&&<select aria-label={ui('도착 단자')} value={target.id} onChange={e=>setTo(e.target.value)}>{inputs.map(i=><option key={i.id} value={i.id}>{i.label||ui('기본 입력')}</option>)}</select>}
    <button disabled={!end} onClick={()=>{if(end&&edit([{op:'edge.add',edge:{id:newId('e'),source:p.id,target:end.id,source_port:source.id,target_port:target.id}}]))setEnd('');}}>{ui('연결하기')}</button>
  </details>;
}

type PanelProps={doc:FlowDoc;p:Point;edit:Edit;agent:boolean;busy:boolean;open:(id:string,node:string)=>void;threads:()=>void;focus:(p:Point)=>void};
export function EvidencePanel({doc,p,edit,agent,busy,open,threads,focus}:PanelProps){
  const {api,state,error,refresh}=useContext(Lab)!;
  const [pending,setPending]=useState(false),[problem,setProblem]=useState('');
  const [choice,choose]=useState<{company:string;stamp?:string}>();

  const id=doc.flow.id,board=state?.boards[id];
  const {draft:{text:note,stamp:draftVersion},change:setNote,clear}=useDraft(draftKey(id,p,'decision'),board?.versions[keyOf(p)]);
  useEffect(()=>{void refresh();},[doc.flow.rev,refresh]);
  if(!board)return <div className="lab-panel">{ui(error||'근거를 불러옵니다.')}</div>;
  const stamp=board.versions[keyOf(p)],rows=history(board.entries,p),current=rows.filter(e=>e.version===stamp);
  const company=choice?.stamp===stamp?choice?.company??'':'';
  const status=decisionState(rows,stamp),previous=rows.findLast(e=>e.kind==='approve');
  const order=lab&&isOrder(doc,p),release=lab&&isRelease(doc,p),q=quotation(doc);
  const edge=p.type==='edge'?doc.edges.find(e=>e.id===p.id):undefined;
  const node=p.type==='node'?doc.nodes.find(n=>n.id===p.id):undefined;
  const basis=evidence(doc,p,lab),question=board.queue.find(q=>keyOf(q.target)===keyOf(p));
  const refs=node?readIdeaSources(node.body):[];
  const detached=rows.filter((e,i)=>e.kind==='adopt'&&e.source&&!refs.some(r=>r.flowId===e.source!.flowId&&r.nodeId===e.source!.nodeId)&&
    !rows.slice(i+1).some(l=>(l.kind==='adopt'||l.kind==='undo')&&l.source?.flowId===e.source?.flowId&&l.source?.nodeId===e.source?.nodeId));
  const blocked=pending||busy||!!error||board.rev!==doc.flow.rev;
  const send:Send=async(kind,value='',reason='',extra={})=>{
    if(blocked){setProblem('동기화가 끝난 뒤 다시 선택하세요.');return false;}
    setPending(true);setProblem('');
    try{
      await api.labEvent(id,{target:p,kind,value,reason,rev:doc.flow.rev,revision:board.revision,version:stamp,...extra});
      await refresh();
      return true;
    }catch(e){setProblem((e as Error).message);await refresh();return false;}
    finally{setPending(false);}
  };
  const prior=previous&&<article><strong>{ui(release?(status==='승인'?'모의 승인':'지난 모의 승인'):lab?(status==='승인'?'승인':'지난 승인'):(status==='승인'?'결정':'지난 결정'))} · {evidenceValue(previous)} · r{previous.rev}</strong>
    <p>{previous.reason}</p><small>{previous.summary}</small></article>;
  const decision=<>
    {!order&&!release&&prior}
    {!lab&&<small className="decision-help">{ui('여기에 남긴 결정은 작업을 실행하지 않습니다. 근거가 바뀌면 다시 알려 드립니다.')}</small>}
    {!lab&&previous&&previous.summary!==basis.summary&&<p className="decision-reason">{ui('지금 · {0}',displayBasis(basis.items))}</p>}
    {!lab&&basis.uncertain&&<small>{ui('연결선이 ‘자유’이면 앞선 생각의 변화는 추적하지 않습니다.')}</small>}
    {status!=='승인'&&<>
              {note&&draftVersion!==stamp&&<small role="status">{ui('이전 조건에서 적은 초안입니다. 근거를 다시 확인하세요.')}</small>}
      <textarea value={note} rows={2} onChange={e=>{setNote(e.target.value);}} aria-label={ui('판단 이유')} placeholder={ui('판단 이유 또는 확인할 질문')}/>
      {order&&<div className="lab-row">{['A사','B사'].map(v=><button key={v} aria-pressed={company===v} onClick={()=>choose({company:v,stamp})}>{ui('{0} 선택',ui(v))}</button>)}</div>}
      <DecisionActions {...{status,release,company,note,send,clear}} reset={()=>choose(undefined)}
        canApprove={!blocked&&!!note.trim()&&(!order||!!(company&&q.a&&q.b))&&(!release||reviewStatus(current).ready)}/>
    </>}
    <Timeline rows={rows}/>
  </>;
  return <section className={'lab-panel'+(!lab&&!question?' compact':'')}>
    {(problem||error)&&<p className="field-error" role="alert">{ui(problem||error)}</p>}
    <fieldset disabled={pending}>
      <legend>{blocked&&!pending?ui('동기화 중')+' · ':''}{evidenceTitle(doc,p)} · r{doc.flow.rev}{status!=='미요청'&&' · '+(release&&status==='승인'?ui('모의 승인'):visibleStatus(status))}</legend>
      {lab&&agent?<AgentHistory storageKey={draftKey(id,p,'ask')} rows={rows} send={send} rule={board.currentRule} threads={threads}/>:<>
        {question&&<h3>{questionLabel(question,rows)}</h3>}
        {order&&<>
          <div className="lab-comparison"><strong>{ui(q.result)}</strong><p>{ui('A사 {0} · B사 {1}',q.a===null?ui('미정'):ui('{0}만 원',displayNumber(q.a)),q.b===null?ui('미정'):ui('{0}만 원',displayNumber(q.b)))}</p><small>{ui('부가세 제외 · 가상 견적')}</small></div>
          <label>{ui('A사 기본 1,000만 원 · 운송비')}
            <select aria-label={ui('A사 운송비')} value={q.term} onChange={e=>edit([{op:'node.update',id:'price',set:{body:'운송비 '+e.target.value}}])}>
              {transport.map(t=><option key={t} value={t}>{ui(t)}</option>)}</select>
          </label>
          <div className="lab-row"><button onClick={()=>focus({type:'node',id:'price'})}>{ui('A사 견적 원문')}</button>
            <button onClick={()=>focus({type:'node',id:'other'})}>{ui('B사 견적 원문')}</button></div>
          {previous&&previous.summary!==basis.summary&&<small>{ui('현재 근거 · {0}',basis.items.flatMap(i=>'source' in i&&i.description?[i.description]:[]).join(' · ')||ui('선 의미 미기재'))}</small>}
          {prior}
        </>}
        {release&&<><Release doc={doc} rows={current} send={send} reason={note} edit={edit}/>{prior}</>}
        {edge&&<>
          <label>{ui('관계 의미')}
            <select value={edge.relation??'자유'} onChange={e=>edit([{op:'edge.update',id:p.id,set:{relation:e.target.value as Relation}}])}>
              {relations.map(value=><option key={value} value={value}>{ui(value)}</option>)}</select>
          </label>
          <small>{(!edge.relation||edge.relation==='자유')&&ui('영향 미확인')+' · '}{ui('실행은 할 일을 맡긴 노드 사이의 선을 따릅니다.')}</small>
          {edge.description&&<p>{edge.description}</p>}
          {lab&&edge.target==='order'&&id==='quote'&&<button onClick={()=>focus({type:'node',id:'order'})}>{ui('발주 판단과 근거 보기')}</button>}
        </>}
        {lab&&basis.uncertain&&<small>{ui('관계가 정해지지 않은 선은 영향 미확인입니다.')}</small>}
        {basis.reference&&<small>{ui('참고선은 판단 근거에 포함하지 않습니다.')}</small>}
        {order||release||question?decision:<details><summary>{status==='미요청'?ui('질문과 결정 남기기'):ui('판단 근거 · {0}',visibleStatus(status))}</summary>{decision}</details>}
        {detached.map(e=><button key={e.id} onClick={()=>send('undo','','',{source:e.source})}>{ui('분리된 참조의 채택 취소')}</button>)}
        {refs.map((source,i)=><CrossReference key={JSON.stringify([source.flowId,source.nodeId,source.rev,i])} id={id} source={source} rows={rows} send={send} open={open}/>)}
        <Connect doc={doc} p={p} edit={edit}/>
      </>}
    </fieldset>
  </section>;
}
