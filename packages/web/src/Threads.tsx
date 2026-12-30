import { getAppLocale, ui } from './i18n.ts';
import {useDraft} from './roomDrafts.ts';
import {DiscussionMessage} from './Collaboration.tsx';
import {MentionField} from './MentionField.tsx';
import {NewThread} from './CommentComposer.tsx';
import {threadMatches,commentKey,sameTarget,threadAt,moduleLabel,displayNumber,type CommentTarget} from './commentTarget.ts';
import type { MentionModels, RoomState } from '@aflow/core';
import { useLayoutEffect, useState, type FormEvent } from 'react';
import {changesExecution,lintMessage} from '@aflow/core';
import type { FlowDoc, LintIssue, Op, Thread } from '@aflow/core';
import type { Api } from './api.ts';

import { dateTime, kindLabels, personName, threadLabels } from './labels.ts';

export type PreviewSelection = { threadId: string; proposalId: string; indexes: number[]; reviewedRev?: number; confirmed?:number[] };

type ThreadsProps = {
  room?:RoomState; alias?:CommentTarget; reveal?:(next:CommentTarget|null)=>void; moduleTitle?:string;
  /** Who answers a mention, so that a request can say so beforehand. */
  models?: MentionModels;
  api: Api; doc: FlowDoc; selection: CommentTarget | null; threads: Thread[]; human: boolean;
  update: (thread: Thread) => void; preview: PreviewSelection | null; setPreview: (value: PreviewSelection | null) => void;
  previewError: string; pendingEdits: boolean;
};

function checkText(issue: LintIssue) {
  return ui(issue.level === 'error' ? '오류 · {0}' : '경고 · {0}',lintMessage(issue,getAppLocale()));
}

const fields: Record<string, string> = {
  description: '의미',relation:'관계 의미',source_port:'출발 포트',target_port:'도착 포트',kind: '종류', title: '제목', body: '지시문', parent: '부모 노드', order: '순서', x: '가로 위치', y: '세로 위치',
  pinned: '직접 놓은 자리', fixed: '위치 고정', color: '색', agent: '담당', output_schema: '출력 스키마', tools_allow: '허용 도구',
  tools_deny: '금지 도구', retry_max: '최대 시도 횟수', timeout_s: '제한 시간', run: '실행 명령',
  effects: '외부 작업', rule: '분기 규칙', outcomes: '결과값', join: '합류 방식', max_visits: '방문 상한',
  show: '승인 표시 항목', source: '출발 노드', target: '도착 노드', label: '라벨', when: '조건', layout: '배치 방향',
  displayTitle:'표시 제목', role:'역할', basis:'근거', answer:'답변', files:'파일', control:'입력 도구',
  style:'스타일', inputs:'입력', outputs:'출력', gate:'게이트 방식', group:'그룹', link:'보드 링크',
  collapsed:'접기', w:'너비', h:'높이', model:'모델', effort:'추론 강도', skills:'스킬',
  makes:'생성 결과 유형', each:'항목마다 처리', part:'원문 구간', source_inner:'출발 포트 내부', target_inner:'도착 포트 내부',
  bend:'선 굽힘', goal:'목표', theme:'테마', canvas:'캔버스', styles:'스타일', edge_types:'선 종류', arrange:'자동 배치', mode:'보드 모드', presets:'사전 설정',
};
const fieldLabel=(key:string)=>Object.hasOwn(fields,key)?ui(fields[key]):key;
const titleOf=(title:string|undefined)=>title?.trim()?title:ui('제목 없음');

export function difference(op:Op, doc:FlowDoc){
  if(op.op==='node.add'&&changesExecution(op,doc))return <div className="lab-diff">
    <strong>{op.node.kind&&kindLabels[op.node.kind]}</strong><p>{op.node.body}</p>
    {op.node.agent&&<p>{ui('담당 · {0}',op.node.agent)}</p>}
  </div>;
  if(!('set' in op))return null;
  const item=op.op==='flow.update'?doc.flow:op.op==='node.update'?doc.nodes.find(n=>n.id===op.id):doc.edges.find(e=>e.id===op.id);
  if(!item)return <small>{ui('현재 대상 없음')}</small>;
  const display=(value:unknown)=>(typeof value==='string'?value:JSON.stringify(value))||ui('없음');
  return Object.entries(op.set).map(([key,value])=><div key={key} className="lab-diff">
    <strong>{fieldLabel(key)}</strong><p>{ui('현재 · {0}',display(Reflect.get(item,key)))}</p><p>{ui('제안 · {0}',display(value))}</p></div>);
}
export function describeOp(op: Op, doc: FlowDoc) {
  const node = (id: string) => doc.nodes.find((item) => item.id === id)?.title || id;
  const line = (id: string) => {
    const edge = doc.edges.find((item) => item.id === id);
    return edge ? edge.label || `${node(edge.source)} → ${node(edge.target)}` : id;
  };
  // Anything that runs or reaches outside is shown in full, so the approver sees the actual command.
  const exact = (key: string, value: unknown) => {
    if (key === 'run') return Array.isArray(value) ? ui('실행 명령 = {0}',value.map((part) => JSON.stringify(part)).join(' ')) : ui('실행 명령 삭제');
    if (key === 'tools_allow' || key === 'tools_deny') return fieldLabel(key) + ' = ' + (Array.isArray(value) ? value.join(', ') || ui('없음') : ui('기본값'));
    if (key === 'effects') return ui('외부 작업 = {0}',ui(value === 'external' ? '있음' : '없음'));
    return '';
  };
  const altered = (set: Record<string, unknown>) => Object.entries(set).map(([key, value]) => exact(key, value) || fieldLabel(key)).join(', ');
  const added = (node: Record<string, unknown>) => ['run', 'tools_allow', 'tools_deny', 'effects']
    .filter((key) => node[key] !== undefined).map((key) => exact(key, node[key])).join(', ');

  switch (op.op) {
    case 'node.add': {
      const risky = added(op.node as Record<string, unknown>);
      return ui('노드 추가 · {0}',titleOf(op.node.title)) + (risky ? ' (' + risky + ')' : '');
    }
    case 'node.update': return ui('노드 변경 · {0} ({1})',node(op.id),altered(op.set));
    case 'node.delete': return ui('노드 삭제 · {0}',node(op.id));
    case 'edge.add': return ui('선 추가 · {0} → {1}',node(op.edge.source),node(op.edge.target));
    case 'edge.update': return ui('선 변경 · {0} ({1})',line(op.id),altered(op.set));
    case 'edge.delete': return ui('선 삭제 · {0}',line(op.id));
    case 'flow.update': return ui('보드 변경 · {0}',altered(op.set));
  }
}

type CardProps = Omit<ThreadsProps, 'selection' | 'threads'> & { thread: Thread };

function ThreadCard({ room, models, thread, doc, api, human, update, preview, setPreview, previewError, pendingEdits }: CardProps) {
  const { proposal } = thread;
  const [reply,setReply,completeReply,replyDraft]=useDraft('reply:'+thread.id);
  const [action, setAction] = useState(false);
  const [error, setError] = useState('');
  const [checked, setChecked] = useState<PreviewSelection | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const showing = preview?.threadId === thread.id && preview.proposalId === proposal?.proposal_id;
  const latest=showing?preview:checked;
  const choice=latest?.reviewedRev===doc.flow.rev?latest:null;
  const confirmed=choice?.confirmed??[];
  const indexes=choice?.indexes??proposal?.ops.flatMap((op,index)=>changesExecution(op,doc)?[]:[index])??[];
  useLayoutEffect(()=>{
    if(showing&&preview.reviewedRev!==doc.flow.rev)setPreview(null);
  },[showing,preview,doc.flow.rev,setPreview]);
  const [past,setPast]=useState<{rev:number;ops:Op[]}>();
  useLayoutEffect(()=>{
    if(!proposal||proposal.base_rev===doc.flow.rev)return;
    let live=true;
    void api.getOplog(doc.flow.id,proposal.base_rev).then(({entries})=>{
      if(live)setPast({rev:doc.flow.rev,ops:entries.flatMap(row=>row.ops)});
    }).catch(()=>{if(live)setPast(undefined);});
    return ()=>{live=false;};
  },[proposal?.proposal_id,doc.flow.id,doc.flow.rev,api]);
  const conflict=(op:Op)=>past?.rev===doc.flow.rev&&past.ops.some(prior=>{
    if(!('set' in op)||!('set' in prior)||op.op!==prior.op)return false;
    if('id' in op&&(!('id' in prior)||op.id!==prior.id))return false;
    return Object.keys(op.set).some(field=>Object.hasOwn(prior.set,field));
  });
  const blocked=proposal?.ops.some((op,i)=>indexes.includes(i)&&conflict(op));
  const proposed = thread.status === 'proposed' && proposal;

  async function perform(request: () => Promise<{ thread: Thread }>, done?: () => void) {
    if (action) return;
    setAction(true);
    setError('');
    try {
      const result = await request();
      update(result.thread);
      done?.();
    } catch (error) {
      setError((error as Error).message);
    } finally { setAction(false); }
  }
  function setIndex(index: number, selected: boolean) {
    const next = selected ? [...indexes, index].sort((a, b) => a - b) : indexes.filter((item) => item !== index);
    if(!proposal)return;
    const explicit=confirmed.filter(i=>i!==index);
    if(selected&&changesExecution(proposal.ops[index],doc))explicit.push(index);
    const nextChoice={threadId:thread.id,proposalId:proposal.proposal_id,indexes:next,reviewedRev:doc.flow.rev,confirmed:explicit};
    setChecked(nextChoice);
    if(showing)setPreview(next.length?nextChoice:null);
  }
  function sendReply(event?: FormEvent) {
    event?.preventDefault();
    if(action)return;
    const text = reply.trim();
    if (text) void perform(() => api.reply(thread.id, text), completeReply);
  }

  return <article className="thread-card">
    <header className="card-header"><span className={`badge thread-${thread.status}`}>{threadLabels[thread.status]}</span>
      <span className="muted">{dateTime(thread.created_at)}</span></header>
    {thread.assignee && <p className="assigned">{ui('담당')} <strong>{thread.assignee === '@agent' ? ui('모든 에이전트') : personName(thread.assignee)}</strong>
      {thread.claimed_by && <span> · {ui('{0} 처리 중',personName(thread.claimed_by))}</span>}</p>}
    {thread.status === 'orphaned' && thread.anchor.quote && <p className="muted">{ui('이전 대상 · {0}',thread.anchor.quote)}</p>}
    <ol className="message-list">
      {thread.messages.map((message) => <li key={message.id}>
        {room && message.authorId
          ? <DiscussionMessage room={room} models={models} message={message} ask={(id,agent)=>api.askRoom(doc.flow.id,id,agent,thread.id)}/>
          : <><div><strong>{personName(message.author)}{room && !room.local && (room.enabled||room.paused) && !message.authorId && ' · '+ui('신원 미확인')}</strong><time dateTime={message.created_at}>{dateTime(message.created_at)}</time></div>
        <p>{message.body}</p></>}
      </li>)}
    </ol>
    {proposed && <section className="proposal">
      <h3>{ui('수정 제안 · r{0} → 현재 r{1}',proposed.base_rev,doc.flow.rev)}</h3>
      {blocked&&<p className="lab-warning" role="alert">{ui('같은 항목을 나중에 수정해 적용할 수 없습니다. 충돌 항목을 빼거나 현재 판본으로 다시 요청하세요.')}</p>}
      <p>{proposed.summary}</p>
      <div className="proposal-checks">
        {proposed.checks.issues.length ? <ul>{proposed.checks.issues.map((issue, index) =>
          <li key={index} className={issue.level === 'error' ? 'field-error' : 'warning-text'}>{checkText(issue)}</li>,
        )}</ul> : <span className="muted">{ui('제안 당시 구조 검사 · 오류 없음')}</span>}
      </div>
      <ul className="operation-list">{proposed.ops.map((op, index) => <li key={index}>
        <label className="check-row"><input type="checkbox" checked={indexes.includes(index)}
          onChange={(event) => setIndex(index, event.target.checked)} />{conflict(op)&&ui('충돌')+' · '}{changesExecution(op,doc)&&ui('실행 의미 검토 필요 · 별도 선택 · 실행 승인 아님')+' · '}{describeOp(op, doc)}</label>{difference(op,doc)}
      </li>)}</ul>
      {showing && previewError && <p className="field-error" role="alert">{ui(previewError)}</p>}
      <div className="button-row">
        <button aria-pressed={showing} disabled={!indexes.length} onClick={() =>
          {const next={threadId:thread.id,proposalId:proposed.proposal_id,indexes,confirmed,reviewedRev:doc.flow.rev};
            setChecked(next);setPreview(showing?null:next);}}>{ui(showing ? '미리보기 닫기' : '미리보기')}</button>
        <button className="primary" disabled={blocked||!human || !indexes.length || !!action || pendingEdits}
          onClick={() => void perform(() => api.accept(thread.id, proposed.proposal_id, indexes,confirmed,doc.flow.rev), () => { if (showing) setPreview(null); })}>{ui('선택 적용')}</button>
        <button className="danger-text" aria-expanded={rejecting} disabled={!human || !!action}
          onClick={() => setRejecting(!rejecting)}>{ui('거절')}</button>
      </div>
      {rejecting && <form className="field-group compact" onSubmit={(event) => {
        event.preventDefault();
        void perform(() => api.reject(thread.id, proposed.proposal_id, reason.trim() || undefined), () => {
          if (showing) setPreview(null);
          setRejecting(false);
          setReason('');
        });
      }}>
        <label className="field"><span>{ui('거절 사유 (선택)')}</span><textarea data-unsent rows={2} value={reason} onChange={(event) => setReason(event.target.value)} /></label>
        <button className="danger" type="submit" disabled={!!action}>{ui('제안 거절')}</button>
      </form>}
    </section>}
    {thread.status !== 'resolved' && <form className="reply-form" onSubmit={sendReply}>
      <MentionField room={room} boundaries={replyDraft.boundaries} value={reply} onChange={setReply} rows={1} label={ui('답글')}
        placeholder={ui('답글 또는 @멘션')} onSubmit={sendReply} disabled={!!action}/>
      <button type="submit" disabled={!reply.trim() || !!action}>{ui('등록')}</button>
    </form>}
    {thread.status !== 'resolved' && thread.status !== 'orphaned' && <button
      className="link-button" disabled={!human || !!action} onClick={() =>
        void perform(() => api.resolve(thread.id), () => { if (showing) setPreview(null); })}>{ui('주석 해결')}</button>}
    {error && <p className="field-error" role="alert">{ui(error)}</p>}
  </article>;
}

export function Threads(props: ThreadsProps) {
  const { doc, selection, threads, preview, setPreview } = props;
  useLayoutEffect(() => {
    if (preview && !threads.some((thread) => thread.id === preview.threadId &&
        thread.status === 'proposed' && thread.proposal?.proposal_id === preview.proposalId)) setPreview(null);
  }, [threads, preview, setPreview]);
  const addressed=props.room && threads.filter(thread=>thread.status!=='orphaned' &&
    thread.messages.some(m=>m.mentions?.includes(props.room!.self.id)));
  const filtered=threads.filter(t=>threadMatches(t,selection,props.alias));
  const related=new Map<string,CommentTarget>();
  if(selection?.type==='node')for(const thread of threads){
    const target=threadAt(thread);
    if(target?.type==='node'&&target.id===selection.id&&!sameTarget(target,selection))
      related.set(commentKey(target),target);
  }
  const node = selection?.type === 'node' && doc.nodes.find((item) => item.id === selection.id);
  const edge = selection?.type === 'edge' && doc.edges.find((item) => item.id === selection.id);
  const title = props.moduleTitle || (node ? titleOf(node.title) : edge ? edge.label || ui('선 주석') : ui('보드 주석'));

  return <>
    <div className="inspector-heading"><div>{selection?.module&&<span className="comment-subject">{ui('{0} 주석',moduleLabel(selection.module.step,selection.module.link))}</span>}<h2>{title}</h2></div><span className="badge">{ui('{0}개',displayNumber(filtered.length))}</span></div>
    {!!addressed?.length && <details className="collab-mentions">
      <summary>{ui('나를 멘션한 주석 · {0}',displayNumber(addressed.length))}</summary>
      {addressed.map(t=><button key={t.id} type="button"
        onClick={()=>props.reveal?.(threadAt(t))}>
        {t.anchor.module&&moduleLabel(t.anchor.module.step,t.anchor.module.link)+' · '}
        {t.anchor.quote?.slice(0,50)||ui('보드 주석')}</button>)}
    </details>}
    {selection?.module&&!props.human?<p className="empty-compact muted">{ui('이 대화에는 답글로 참여하세요.')}</p>:
    <NewThread rev={doc.flow.rev} key={commentKey(selection)} room={props.room} flowId={doc.flow.id} api={props.api} selection={selection} update={props.update} />}
    {related.size>0&&<div className="comment-related">{[...related].map(([key,next])=>
      <button key={key} type="button" onClick={()=>props.reveal?.(next)}>{ui('{0} 주석 보기',next.module?moduleLabel(next.module.step,next.module.link):ui('노드'))}</button>)}</div>}
    <section className="threads-list" aria-label={ui('주석 목록')}>{filtered.length ? [...filtered].reverse().map((thread) =>
      <ThreadCard key={thread.id + (thread.proposal?.proposal_id ?? '')} {...props} thread={thread} />,
    ) : <p className="muted empty-compact">{ui('등록된 주석이 없습니다.')}</p>}</section>
  </>;
}
