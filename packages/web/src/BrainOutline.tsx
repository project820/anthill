import { ui, getAppLocale } from './i18n.ts';
import {useState} from 'react';
import type {BrainTurn} from '@aflow/core';
import {nextIssue,turnLabel,type DiscussionEntry} from './brainDiscussion.ts';
import type {Controller} from './BrainPanel.tsx';
import {agentNames} from './modelChoice.ts';
import {issueOwners} from './brainGraph.ts';
import {IssueBadge,issueLabels} from './IssueBadge.tsx';
import {Icon} from './icons.tsx';

const count = (value: number) => new Intl.NumberFormat(getAppLocale()).format(value);

function MapAction({b,turn}:{b:Controller;turn:BrainTurn}){
  const projection=b.projection;
  if(!projection||projection.source.id!==turn.id)return null;
  const {graph,attempt,plan}=projection;
  if(graph)return <>
    <p>{ui('작동 흐름 {0}단계 · 세부 항목 {1}개', count(graph.steps.length), count(projection.parts.length))}</p>
    {plan?.sourceTurn&&<small>{ui('흐름 · {0}', turnLabel(plan))}</small>}

  </>;
  const busy=attempt?.status==='pending';
  return <>
    {attempt?.error&&<p role="status">{attempt.error}</p>}
    <button type="button" disabled={b.disabled||!!b.pending} className="map-trigger" onClick={()=>void b.mapExisting()}>
      <Icon name="flow"/>{busy?ui('흐름을 찾고 있어요'):ui('작동 흐름 그리기')}
    </button>
    <small>{ui('원문과 항목을 {0}에 보냅니다. 기존 노드는 그대로 둡니다.', agentNames[b.config.agent??'codex'])}</small>
  </>;
}

function StepDetail({b,row}:{b:Controller;row:DiscussionEntry}){
  if(!b.useMap||!b.projection?.graph||b.projection.source.id!==row.turn.id)return null;
  const {parts,graph}=b.projection;
  const focus=b.mapFocus?.nodeId===row.node.id&&b.mapFocus.source===row.turn.id?b.mapFocus:undefined;
  const line=focus?.link===undefined?undefined:graph.links[focus.link];
  if(line){
    const a=graph.steps[line.from],z=graph.steps[line.to];
    return <div className="map-selection"><strong>{a.actor} · {a.title}</strong>
      <p>↓ {line.label}</p><strong>{z.actor} · {z.title}</strong><p>{ui("아래 원문을 바탕으로 연결했습니다.")}</p></div>;
  }
  const home=issueOwners(graph,parts).findIndex(set=>set.some(p=>p.nodeId===row.node.id));
  const i=focus?.step??(home<0?graph.steps.findIndex(s=>s.parts.some(j=>parts[j].nodeId===row.node.id)):home);
  const step=graph.steps[i];
  if(!step)return null;
  return <>
    <p className="map-selection">{step.actor} · <strong>{step.title}</strong></p>
    {step.parts.length>1&&<details className="step-parts"><summary>{ui('이 단계의 세부 항목 {0}개', count(step.parts.length))}</summary>
      <div className="map-sources" role="group" aria-label={ui("이 단계의 세부 항목")}>
      {step.parts.map(j=>{
        const part=parts[j];
        return <button key={j} type="button" aria-pressed={row.node.id===part.nodeId} onClick={()=>b.inspectMap(part.nodeId,i)}>
          {part.title}{part.mark!=='none'&&<IssueBadge kind={part.decision??part.mark}/>}
        </button>;
      })}
    </div></details>}
  </>;
}

export function OutlineView({b,turn}:{b:Controller;turn:BrainTurn}){
  const [confirm,setConfirm]=useState(false);
  const outline=turn.outline!;
  if(outline.undone)return <><p role="status">{ui("구조를 되돌렸습니다. 원문은 위에 남아 있습니다.")}</p>
    <button type="button" className="link-button" disabled={!!b.draft||b.disabled} onClick={()=>{
      b.change(turn.text);b.setMapping(true);b.input.current?.focus();
    }}>{ui("원문에서 다시 시작")}</button></>;
  const live=outline.parts.filter(p=>b.index.entries.get(p.nodeId)?.turn.id===turn.id);
  const issues=live.filter(p=>p.mark!=='none');
  const left=issues.filter(p=>!p.decision);
  return <section className="outline-overview">
    <h2>{outline.title}</h2>
    {(!b.projection?.graph||b.projection.source.id!==turn.id)&&<p>{ui('내 설명에서 나눈 항목 {0}개', count(outline.parts.length))}</p>}
    {live.length===outline.parts.length&&<MapAction b={b} turn={turn}/>}
    {issues.length>0?<><div className="outline-progress">
      <b>{ui("함께 짚어볼 곳")}</b><small>{ui('{0}개 남음', count(left.length))}</small>
    </div>
    {issues.map(p=><button key={p.nodeId} className="outline-jump" onClick={()=>b.jump(p.nodeId)}>
      {p.mark!=='none'&&<IssueBadge kind={p.decision??p.mark}/>}<span>{p.title}</span><Icon name="chevronRight" size={12}/>
    </button>)}</>:<small>{ui("노드를 누르면 근거가 된 문장을 읽고 대화를 시작할 수 있습니다.")}</small>}
    {live.length<outline.parts.length&&<small>{ui("보드가 바뀌었거나 동기화 중입니다. 현재 연결된 항목만 표시합니다.")}</small>}
    <details><summary>{ui("원문과 항목 대조하기")}</summary>
      {outline.parts.map(p=><div key={p.nodeId}>
        <button className="link-button" disabled={!b.index.entries.has(p.nodeId)} onClick={()=>b.jump(p.nodeId)}>{p.title} ↗</button>
        <blockquote>{p.quote}</blockquote>
      </div>)}
    </details>
    {confirm?<div className="outline-undo"><p>{ui("이번에 그린 항목과 연결선을 함께 되돌릴까요? 처음 적은 문장은 남습니다.")}</p>
      <button onClick={()=>setConfirm(false)}>{ui("취소")}</button>
      <button disabled={b.disabled} onClick={()=>{void b.undoOutline(turn);setConfirm(false);}}>{ui("구조만 되돌리기")}</button>
    </div>:<button className="link-button" onClick={()=>setConfirm(true)}>{ui("구조 되돌리기")}</button>}
  </section>;
}
