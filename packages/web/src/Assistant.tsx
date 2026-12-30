import { ui, getAppLocale, useLanguage } from './i18n.ts';
import { Orb } from './Doing.tsx';
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { TALK_LIMITS, changesExecution, samePoint, type AssistantFocus, type AssistantFocusRequest, type AssistantMessage, type AssistantQuestion, type FlowDoc, type Point } from '@aflow/core';
import type { Api, NodeAddResult } from './api.ts';
import './assistant.css';
import { canSelectConversationMessage, selectedConversationText } from './ConversationDraft.ts';
import { ConversationIntake, type ConversationSource } from './ConversationIntake.tsx';
import { Icon } from './icons.tsx';
import { agentLabels, dateTime, itemTitle } from './labels.ts';
import { boardComposer, composerEnter, focusCaption, quickDestination } from './assistantComposer.ts';
import { modelName, type Choice } from './modelChoice.ts';
import { quickNodeInput, quickNodeRequest } from './quickInput.ts';
import { Trouble } from './ProgramNote.tsx';
import { Known, ProposalDetails, scribeName } from './SubmarineParts.tsx';
import { editStates, submarineSummary, logOf, type Beside, type TalkLine } from './submarineSide.ts';
import { difference, describeOp, type PreviewSelection } from './Threads.tsx';

export type Intent = AssistantMessage['intent'];

const starts: [string, Intent][] = [['가족 여행을 준비할 때 챙길 것', 'draft'], ['메일로 온 견적 요청을 정리해 가격표와 비교하고, 승인 뒤 회신하는 흐름', 'draft']];
const changes: [string, Intent][] = [['그린 내용을 보고 빠진 단계와 연결을 물어봐 줘', 'tidy'], ['마지막 단계 뒤에 결과를 알리는 노드를 넣어 줘', 'chat']];
/** An almost empty board is drawn first. After that a request changes what is there. */
const usual = (doc: FlowDoc): Intent => doc.nodes.length > 2 ? 'chat' : 'draft';

type Props = {
  /** The row that picks what to ask for, and the model that answers. Without one the server's own setting answers. */
  modes?: ReactNode; choice?: Choice;
  api: Api; doc: FlowDoc; messages: AssistantMessage[]; update: (messages: AssistantMessage[], replace?: boolean) => void; human: boolean;
  preview: PreviewSelection | null; setPreview: (value: PreviewSelection | null) => void; pendingEdits: boolean;
  quickAnchor?: string; quickBlocked?: boolean;
  focusTarget?: Point; onFocusTarget?: (point: Point) => void;
  request?: { intent: Intent; body?: string; seq: number }; consumed?: () => void;
  onCreateFromChat?: (text: string) => Promise<void>; initialDraft?: string; onDraftSent?: () => void;
  onDraftChange?: (text: string) => void;
  /** Its talk is open: it goes on in this list, and what is typed goes there. */
  submarine?: Beside;
};

const previewKey = (id: string) => 'assistant:' + id;
const count = (value: number) => new Intl.NumberFormat(getAppLocale()).format(value);
const duration = (value: number, unit: 'second' | 'minute') => new Intl.NumberFormat(getAppLocale(), { style: 'unit', unit, unitDisplay: 'short' }).format(value);
const agentName = (agent: AssistantMessage['agent']) => agent === 'manual' ? ui('연결된 에이전트') : agent ? agentLabels[agent] : ui('에이전트');

const messageAgent = (message: AssistantMessage) => message.model ? modelName(message.model, message.agent ?? undefined) : agentName(message.agent);

// Keep the composer independent of canvas navigation. Only identity and revision go over the wire.
function focusSelection(doc: FlowDoc, { type, id }: Point) {
  const request = { type, id, rev: doc.flow.rev, flow_id: doc.flow.id };
  // A duplicate ID is ambiguous (null), a missing one is deleted (undefined).
  const node = (key: string) => {
    const matches = doc.nodes.filter(item => item.id === key);
    return matches.length > 1 ? null : matches.at(0);
  };
  if (type === 'node') {
    const item = node(id);
    return item && { request, focus: { ...request, type, title: item.title, body: item.body, kind: item.kind } satisfies AssistantFocus };
  }
  const edges = doc.edges.filter(edge => edge.id === id);
  if (edges.length > 1) return null;
  if (!edges.length) return;
  const edge = edges[0];
  const source = node(edge.source), target = node(edge.target);
  if (source === null || target === null) return null;
  if (source && target) return { request, focus: { ...edge, ...request, type, source, target } satisfies AssistantFocus };
}

const MessageFocus = memo(function MessageFocus({ focus, doc, onFocusTarget }: Pick<Props, 'doc' | 'onFocusTarget'> & { focus?: AssistantFocus }) {
  useLanguage();
  if (!focus) return null;
  const current = focus.flow_id === doc.flow.id && focusSelection(doc, focus);
  const changed = focus.type === 'edge' && !doc.edges.some(edge => edge.id === focus.id &&
    edge.source === focus.source.id && edge.target === focus.target.id);
  const warning = current === null ? ui('대상 ID 중복') : !current ? ui('대상 삭제됨') : changed ? ui('연결 양끝 변경됨') : '';
  return <div className="assistant-focus">
    <Icon name="pin" size={14} />
    <details>
      <summary>{focusCaption(focus)}{warning ? ' · ' + warning : focus.rev !== doc.flow.rev ? ' · ' + ui('현재 판본 {0}', count(doc.flow.rev)) : ''}</summary>
      <small>{ui('{0} · 판본 {1}', focus.id, count(focus.rev))}</small>
      <div>{focus.type === 'node' ? focus.body || ui('설명 없음') : <>
        {focus.description || ui('설명 없음')}
        {focus.relation && <div>{ui('관계 · {0}', focus.relation)}</div>}
        {focus.when && <div>{ui('조건 · {0}', focus.when)}</div>}
        <div>{ui('출발 · {0} ({1})', itemTitle(focus.source.title), focus.source.id)}</div>
        <div>{ui('도착 · {0} ({1})', itemTitle(focus.target.title), focus.target.id)}</div>
      </>}</div>
    </details>
    {!warning && onFocusTarget && <button type="button" className="link-button"
      onClick={() => onFocusTarget({ type: focus.type, id: focus.id })}>{ui("다시 선택")}</button>}
  </div>;
});

function Elapsed({ since }: { since: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer); }, []);
  const seconds = Math.max(0, Math.round((now - Date.parse(since)) / 1000));
  return <span>{seconds < 60 ? duration(seconds, 'second') : duration(Math.floor(seconds / 60), 'minute') + ' ' + duration(seconds % 60, 'second')}</span>;
}

function Questions({ message, doc, answered, send, busy }: {
  message: AssistantMessage; doc: FlowDoc; answered: boolean; busy: boolean;
  send: (answers: Record<string, string>, questions: AssistantQuestion[]) => void;
}) {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [typed, setTyped] = useState<Record<string, string>>({});
  const filled = message.questions.filter((question) => (answers[question.id] ?? '').trim()).length;
  return <section className="assistant-questions" aria-label={ui("에이전트의 질문")}>
    <ol>{message.questions.map((question, index) => {
      const node = question.node_id ? doc.nodes.find((item) => item.id === question.node_id) : undefined;
      const value = answers[question.id] ?? '';
      return <li key={question.id}>
        <p><b>{count(index + 1)}</b>{question.text}</p>
        {node && <span className="question-target"><Icon name="arrowRight" size={12} />{itemTitle(node.title)}</span>}
        {!answered && <div className="question-options" role="group" aria-label={question.text}>
          {question.options.map((option) => <button key={option} type="button" aria-pressed={value === option}
            onClick={() => { setAnswers({ ...answers, [question.id]: option }); setTyped({ ...typed, [question.id]: '' }); }}>{option}</button>)}
          <input aria-label={ui("직접 답하기")} placeholder={ui("직접 답하기")} value={typed[question.id] ?? ''}
            onChange={(event) => { setTyped({ ...typed, [question.id]: event.target.value }); setAnswers({ ...answers, [question.id]: event.target.value }); }} />
        </div>}
      </li>;
    })}</ol>
    {!answered && <button className="primary" type="button" disabled={!filled || busy}
      onClick={() => send(answers, message.questions)}>{filled < message.questions.length ? ui('답한 것만 보내기 ({0}/{1})', count(filled), count(message.questions.length)) : ui('답변 보내기')}</button>}
  </section>;
}

function ProposalCard({ message, doc, api, human, preview, setPreview, pendingEdits, update }: {
  message: AssistantMessage; doc: FlowDoc; api: Api; human: boolean; pendingEdits: boolean;
  preview: PreviewSelection | null; setPreview: (value: PreviewSelection | null) => void; update: (messages: AssistantMessage[]) => void;
}) {
  const proposal = message.proposal!;
  const affected=proposal.ops.flatMap((op,i)=>changesExecution(op,doc)?[i]:[]);
  const [checkedRev,confirm]=useState<string>();
  const reviewKey=proposal.proposal_id+':'+doc.flow.rev;
  const needsReview=affected.length>0&&checkedRev!==reviewKey;
  const [open, setOpen] = useState(false);
  const [action, setAction] = useState<'apply' | 'reject' | null>(null);
  const [error, setError] = useState('');
  const showing = preview?.threadId === previewKey(message.id) && preview.proposalId === proposal.proposal_id;
  const counts = useMemo(() => {
    const result = { added: 0, changed: 0, removed: 0 };
    for (const op of proposal.ops) {
      if (op.op.endsWith('.add')) result.added++;
      else if (op.op.endsWith('.delete')) result.removed++;
      else result.changed++;
    }
    return result;
  }, [proposal.ops]);
  const errors = proposal.checks.issues.filter((issue) => issue.level === 'error');
  // A line to a node of the same proposal is described by that node's title.
  const named = useMemo(() => ({ ...doc, nodes: [...doc.nodes, ...proposal.ops.flatMap((op) => op.op === 'node.add' ? [op.node as FlowDoc['nodes'][number]] : [])] }), [doc, proposal.ops]);
  async function perform(label: 'apply' | 'reject', work: () => Promise<{ message: AssistantMessage }>) {
    setAction(label);
    setError('');
    try {
      const result = await work();
      update([result.message]);
      if (showing) setPreview(null);
    } catch (failure) { setError((failure as Error).message); }
    finally { setAction(null); }
  }
  const status = proposal.status;
  return <section className={'assistant-proposal status-' + status} aria-label={ui("변경 제안")}>
    <header>
      <strong>{ui("변경 제안")}</strong>
      <span className="proposal-counts">
        {counts.added > 0 && <span className="added">{ui('추가 {0}', count(counts.added))}</span>}
        {counts.changed > 0 && <span className="updated">{ui('변경 {0}', count(counts.changed))}</span>}
        {counts.removed > 0 && <span className="deleted">{ui('삭제 {0}', count(counts.removed))}</span>}
      </span>
    </header>
    {proposal.summary && <p>{proposal.summary}</p>}
    {proposal.checks.issues.length > 0 && <p className={errors.length ? 'field-error' : 'warning-text'}>
      {errors.length ? ui('적용하면 오류 {0}개가 남습니다.', count(errors.length)) : ui('경고 {0}개가 남습니다.', count(proposal.checks.issues.length))}</p>}
    <button type="button" className="link-button" aria-expanded={open} onClick={() => setOpen(!open)}>
      <Icon name={open ? 'chevronDown' : 'chevronRight'} size={12} />{ui('변경 {0}개 자세히', count(proposal.ops.length))}</button>
    {open && <ul className="operation-list">{proposal.ops.map((op, index) => <li key={index}>{describeOp(op, named)}</li>)}</ul>}
    {status==='pending'&&affected.length>0&&<div className="lab-warning">
      <strong>{ui("다음 실행에 영향을 주는 변경")}</strong>
      {affected.map(i=><div key={i}><p>{describeOp(proposal.ops[i],named)}</p>{difference(proposal.ops[i],doc)}</div>)}
      <label className="check-row"><input type="checkbox" checked={!needsReview}
        onChange={e=>confirm(e.target.checked?reviewKey:undefined)}/>{ui("변경 내용을 확인했습니다. 지금 실행하지 않습니다.")}</label>
    </div>}
    {status === 'pending' ? <div className="button-row">
      <button type="button" aria-pressed={showing} onClick={() => setPreview(showing ? null : {
        threadId: previewKey(message.id), proposalId: proposal.proposal_id, indexes: proposal.ops.map((_, index) => index) })}>
        {showing ? ui('미리보기 닫기') : ui('캔버스에서 미리보기')}</button>
      <button type="button" className="primary" disabled={!human || !!action || pendingEdits || needsReview}
        title={human ? undefined : ui('이 창에서는 제안을 미리 볼 수만 있습니다.')}
        onClick={() => void perform('apply', () => api.assistantApply(doc.flow.id, message.id, proposal.proposal_id,undefined,affected))}>
        {action === 'apply' ? ui('적용 중') : ui('적용')}</button>
      <button type="button" className="danger-text" disabled={!human || !!action}
        onClick={() => void perform('reject', () => api.assistantReject(doc.flow.id, message.id))}>{ui("거절")}</button>
    </div> : <span className={'badge ' + (status === 'applied' ? 'positive' : '')}>
      {status === 'applied' ? ui('적용함') : status === 'rejected' ? ui('거절함') : ui('문서가 바뀌어 적용할 수 없음')}</span>}
    {error && <p className="field-error" role="alert">{ui(error)}</p>}
  </section>;
}

/** An answer of Submarine that is still coming, or words that are not written down yet. */
function Coming({ line: { role, text }, name }: { line: TalkLine; name: string }) {
  return role === 'user' ? <li className="assistant-message from-user"><p>{text}</p></li> :
    <li className="assistant-message from-agent"><div className="assistant-meta"><strong>{ui('서브마린 · {0}', name)}</strong></div><p>{text}</p></li>;
}

export function Assistant({ modes, choice, api, doc, messages, update, human, preview, setPreview, pendingEdits, quickAnchor, quickBlocked, focusTarget, onFocusTarget, request, consumed, onCreateFromChat, initialDraft, onDraftSent, onDraftChange, submarine }: Props) {
  useLanguage();
  const selected = focusTarget && focusSelection(doc, focusTarget);
  const composer = useMemo(() => boardComposer(doc.flow.id, {
    draft: initialDraft ?? '', reviewingHere: false,
    intent: initialDraft !== undefined ? 'draft' : request?.intent ?? usual(doc),
    pin: request?.intent === 'chat' && initialDraft === undefined ? selected : undefined,
  }, typeof window === 'undefined'), [doc.flow.id]);
  const snapshot = useSyncExternalStore(composer.subscribe, composer.read, composer.read);
  const { draft, pin, intent, reviewingHere } = snapshot;
  const setIntent = (intent: Intent) => composer.change({ intent });
  const setDraft = (draft: string) => composer.change({ draft });
  const setPin = (pin: typeof snapshot.pin) => composer.change({ pin });
  const [conversationSource, setConversationSource] = useState<ConversationSource | null>(null);
  const [selectedMessages, setSelectedMessages] = useState<Set<string>>(() => new Set());
  const sending = useSyncExternalStore(composer.subscribe, composer.sending, composer.sending);
  const { setSending } = composer;
  const [quickResult, setQuickResult] = useState<NodeAddResult | null>(null);
  /** The error of an add that did not go through. */
  const [quickFailed, setQuickFailed] = useState('');
  const [error, setError] = useState('');
  const composing = useRef(false);
  const list = useRef<HTMLOListElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const previousInitialDraft = useRef<string | undefined>(undefined);
  const pending = messages.find((message) => message.role === 'assistant' && message.status === 'pending');
  const last = messages[messages.length - 1];
  const handled = useRef(0);
  const log = useMemo(() => logOf(messages, submarine?.lines ?? []), [messages, submarine?.lines]), tail = submarine?.lines.at(-1)?.text;
  const reviewing = !submarine && (initialDraft !== undefined || reviewingHere);
  const reviewHasHistory = reviewing && messages.length > 0;
  // Submarine hears all of what is typed, and saves only what it has shown before.
  const quick = reviewing || submarine ? null : quickNodeInput(draft, intent);
  // What Submarine is told is about what is pointed at.
  const attached = reviewing || submarine ? undefined : pin;
  const attachedLabel = attached ? focusCaption(attached.focus) : '';
  const destination = quickDestination(doc.flow, attached?.request, quickAnchor);
  function focusError(focus?: AssistantFocusRequest) {
    if (!focus) return '';
    if (preview || pendingEdits) return '미리보기를 닫고 편집이 저장된 뒤 보내세요.';
    if (focus.flow_id !== doc.flow.id) return '다른 보드의 대상입니다. 다시 선택해 주세요.';
    const current = focusSelection(doc, focus);
    if (current === null) return '대상 ID가 중복되어 구별할 수 없습니다.';
    if (!current) return '대상이 삭제되었습니다. 다시 선택해 주세요.';
    if (focus.rev > doc.flow.rev) return '보드에 변경 사항을 반영하고 있습니다.';
    if (focus.rev !== doc.flow.rev) return '보드가 바뀌었습니다. 대상을 다시 확인해 주세요.';
    return '';
  }
  const pinError = focusError(attached?.request);
  const quickError = quick?.kind === 'invalid-command' ? '명령에 노드 이름 하나를 적어 주세요. 예) /노드 검토' :
    quick?.kind !== 'add' ? '' :
    destination.error ? destination.error :
    preview ? '미리보기를 닫은 뒤 추가할 수 있습니다.' :
    pendingEdits ? '편집을 저장하는 중입니다.' :
    quickBlocked ? '현재 캔버스에서는 바로 추가할 수 없습니다.' :
    quickResult && quickResult.rev > doc.flow.rev ? '캔버스에 추가 결과를 반영하는 중입니다.' : '';

  useEffect(() => {
    const previous = previousInitialDraft.current;
    previousInitialDraft.current = initialDraft;
    if (initialDraft === undefined) {
      if (previous !== undefined) setDraft('');
    } else if (previous === undefined || initialDraft !== draft) {
      fillDraft(initialDraft);
    }
  }, [initialDraft]);
  useLayoutEffect(() => { list.current?.scrollTo({ top: list.current.scrollHeight }); }, [messages.length, last?.status, last?.updated_at, log.length, tail, submarine?.card?.proposal.id, submarine?.thinking]);
  useEffect(() => {
    // Keep the conversation fresh while an answer is on its way, even without the live connection.
    if (!pending) return;
    const timer = window.setInterval(() => {
      void api.assistantList(doc.flow.id).then((result) => update(result.messages)).catch(() => undefined);
    }, 2500);
    return () => window.clearInterval(timer);
  }, [api, doc.flow.id, pending, update]);

  async function send(body: string, options: { intent?: Intent; answers?: Record<string, string>; focus?: AssistantFocusRequest; fromDraft?: boolean } = {}) {
    const text = body.trim();
    if (!text || composer.sending() || pending || reviewHasHistory) return;
    const issue = focusError(options.focus);
    if (issue) { setError(issue); return; }
    setSending('message');
    setError('');
    try {
      // The inspector can mount before its conversation snapshot arrives.
      if (reviewing) {
        const latest = await api.assistantList(doc.flow.id);
        if (latest.messages.length > 0) {
          update(latest.messages);
          return;
        }
      }
      const target = choice ? { agent: choice.agent, ...(choice.agent === 'manual' ? {} : { model: choice.model ?? undefined, effort: choice.effort ?? undefined }) } : {};
      const result = await api.assistantSend(doc.flow.id, { body: text, focus: options.focus, require_empty: reviewing, intent: options.intent ?? intent, answers: options.answers, ...target });
      update(result.messages);
      if (options.fromDraft && composer.complete(snapshot)) onDraftSent?.();
      composer.change({ intent: result.messages.length ? 'chat' : usual(doc) });
    } catch (failure) { setError((failure as Error).message); }
    finally { setSending(null); }
  }

  async function submitDraft() {
    if (submarine) {
      if (!draft.trim() || composing.current || submarine.held || composer.sending() === 'node') return;
      submarine.send(draft.trim());
      composer.complete(snapshot);
      setError('');
      // From here Space stops the work, so it must not be going into the field.
      input.current?.blur();
      return;
    }
    if (!draft.trim() || composing.current || composer.sending() || pending || reviewHasHistory || quickError || pinError) return;
    if (quick?.kind !== 'add') { await send(draft, { focus: attached?.request, fromDraft: true }); return; }
    setSending('node');
    setError('');
    try {
      const result = await api.nodeAdd(quickNodeRequest(doc.flow, quick, destination.anchor));
      setQuickResult(result);
      composer.complete(snapshot,result.created?result.rev:undefined);
    } catch (failure) { const { message } = failure as Error; setError(message); setQuickFailed(message); }
    finally { setSending(null); }
  }
  useEffect(() => {
    if (!request || request.seq === handled.current) return;
    handled.current = request.seq;
    consumed?.();
    if (reviewing) {
      input.current?.focus();
      return;
    }
    if (!draft) setIntent(request.intent);
    if (request.intent === 'chat' && !draft) setPin(selected);
    if (request.intent === 'chat' && draft && selected && (!pin || !samePoint(pin.request,selected.request)))
      setError('쓰던 질문을 유지했습니다. 아래에서 대상을 바꿀 수 있습니다.');
    if (request.body) void send(request.body, { intent: request.intent, focus: request.intent === 'chat' ? (pin ?? selected)?.request : undefined });
    else input.current?.focus();
  }, [request]);

  function fillDraft(text: string) {
    setIntent('draft');
    setDraft(text);
    input.current?.focus();
  }
  function changeDraft(text: string) {
    setDraft(text);
    setError('');
    if (initialDraft !== undefined) onDraftChange?.(text);
  }
  function prefillConversation(text: string) {
    composer.change({ reviewingHere: true, intent: 'draft' });
    changeDraft(text);
    input.current?.focus();
  }
  function changeConversationSource(source: ConversationSource | null) {
    setConversationSource(source);
    if (source === null) setSelectedMessages(new Set());
  }
  function selectMessage(message: AssistantMessage) {
    if (conversationSource !== 'chat' || !canSelectConversationMessage(message)) return null;
    const checked = selectedMessages.has(message.id);
    return <label className="conversation-select">
      <input type="checkbox" checked={checked}
        aria-label={ui('대화에 포함: {0}', message.body.trim().slice(0, 80))}
        onChange={(event) => {
          const include = event.target.checked;
          setSelectedMessages((current) => {
            const next = new Set(current);
            if (include) next.add(message.id);
            else next.delete(message.id);
            return next;
          });
        }} />{ui('선택')}
    </label>;
  }
  function submit(event: FormEvent) { event.preventDefault(); void submitDraft(); }
  function keys(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (composerEnter(event, composing.current)) {
      event.preventDefault();
      void submitDraft();
    }
  }
  function answer(message: AssistantMessage, answers: Record<string, string>, questions: AssistantQuestion[]) {
    const lines = questions.filter((question) => answers[question.id]?.trim()).map((question) => '- ' + question.text + ' → ' + answers[question.id].trim());
    const issue = focusError(message.focus);
    if (issue) { setError(issue); return; }
    const focus = message.focus && focusSelection(doc, message.focus)?.request;
    void send(ui('답변입니다.') + '\n' + lines.join('\n'), { intent: message.intent, answers, focus });
  }
  const prompts: [string, Intent][] = attached
    ? attached.request.type==='edge'
      ? [['이 둘을 연결한 이유를 설명해 줘', 'chat'], ['이 사이에 빠진 단계를 찾아 줘', 'chat']]
      : [['이 생각에 다른 방법도 있을까?', 'chat'], ['여기서 먼저 정할 것 한 가지만 물어봐 줘', 'chat']]
    : doc.nodes.length > 2 ? changes : starts;
  const answeredAfter = (index: number) => messages.slice(index + 1).some((message) => message.role === 'user');
  const submitLabel = quick ? ui('노드 추가') : ui('보내기');

  return <div className="assistant">
    {(conversationSource !== null || !messages.length) && <ConversationIntake source={conversationSource} setSource={changeConversationSource}
      hasMessages={messages.some(canSelectConversationMessage)} hasHistory={messages.length > 0}
      selectedText={conversationSource === 'chat' ? selectedConversationText(messages, selectedMessages) : ''}
      hasDraft={!!draft.trim()} canPrefill={!sending} prefill={prefillConversation} onCreateFromChat={onCreateFromChat} />}
    <ol className="assistant-log" ref={list} aria-live="polite" data-submarine-control={submarine && 'read'}>
      {!log.length && <li className="assistant-empty">
        <p>{attached ? attachedLabel : doc.nodes.length > 2 ? ui('보드에서 무엇을 바꿀까요?') : ui('하고 싶은 일을 적으면 보드에 그릴 안을 만듭니다.')}</p>
        <div className="assistant-examples">{prompts.map(([example, kind]) =>
          <button key={example} type="button" onClick={() => { setIntent(kind); changeDraft(ui(example)); input.current?.focus(); }}
            disabled={sending === 'node' || (reviewing && !!sending)}>{ui(example)}</button>)}</div>
      </li>}
      {log.map(({ message, line }, at) => !message ? <Coming key={'line' + line.at + line.role + at} line={line} name={submarine?.name ?? ''} /> : message.role === 'user'
        ? <li key={message.id} className="assistant-message from-user">
          <MessageFocus focus={message.focus} doc={doc} onFocusTarget={onFocusTarget} />
          <p>{message.body}</p>
          <div className="assistant-meta"><time dateTime={message.created_at}>{dateTime(message.created_at)}</time>{selectMessage(message)}</div>
        </li>
        : <li key={message.id} className={'assistant-message from-agent status-' + message.status}>
          <div className="assistant-meta"><strong>{message.submarine ? ui('서브마린 · {0}', messageAgent(message)) : messageAgent(message)}</strong>
            {message.status !== 'pending' && <time dateTime={message.updated_at}>{dateTime(message.updated_at)}</time>}
            {selectMessage(message)}</div>
          <MessageFocus focus={message.focus} doc={doc} onFocusTarget={onFocusTarget} />
          {message.status === 'pending' ? <div className="assistant-working" role="status">
            <Orb state={message.agent === 'manual' ? 'listening' : 'solving'} />
            {message.agent === 'manual' ? ui('기존 대화에서 답변 대기 중') : ui('읽고 정리하는 중')} · <Elapsed since={message.created_at} />
            <button type="button" className="link-button" onClick={() => void api.assistantCancel(doc.flow.id)
              .then((result) => update(result.messages)).catch((failure: Error) => setError(failure.message))}>{ui("중단")}</button>
          </div> : <>
            {message.body && <p>{message.body}</p>}
            {message.status === 'error' && <Trouble text={message.error || ui('답을 만들지 못했습니다.')} />}
            {message.status === 'canceled' && <p className="muted">{ui("중단했습니다.")}</p>}
            {message.questions.length > 0 && <Questions message={message} doc={doc} answered={answeredAfter(messages.indexOf(message))} busy={!!pending || !!sending || reviewHasHistory}
              send={(answers, questions) => answer(message, answers, questions)} />}
            {message.proposal && <ProposalCard message={message} doc={doc} api={api} human={human} preview={preview}
              setPreview={setPreview} pendingEdits={pendingEdits} update={update} />}
            {message.submarine?.edit && <p className="assistant-edit"><span className={'badge ' + (message.submarine.edit.state === 'saved' ? 'positive' : '')}>{editStates[message.submarine.edit.state]}</span>{submarineSummary(message.submarine.edit.summary)}</p>}
          </>}
        </li>)}
      {submarine?.thinking && <li className="assistant-working" role="status"><Orb state="solving" />{submarine.opening ? ui('연결하는 중') : ui('생각하는 중')}</li>}
      {submarine?.card && <li className="assistant-message from-agent assistant-card"><strong>{ui("확정을 기다리는 제안")}</strong>
        <div className="submarine-details"><b>{submarineSummary(submarine.card.proposal.summary, submarine.card.proposal.steps)}</b><ProposalDetails proposal={submarine.card.proposal} queued={submarine.card.queued} /></div></li>}
    </ol>
    <form className="assistant-composer" onSubmit={submit}>
      {modes}
      {submarine && <div className="assistant-submarine" data-submarine-control title={submarine.scribe && ui('문장 확정 · {0} · 이 Mac 안에서 처리', scribeName(submarine.scribe))}>
        <Known map={submarine.map} sound={submarine.sound} />
        <p>{submarine.opening && <span>{ui("연결하는 중입니다.")}</span>}
          {submarine.canUndo && <button type="button" className="link-button" onClick={submarine.undo}>{ui("방금 것 되돌리기")}</button>}
          <button type="button" className="link-button" onClick={submarine.close}>{ui("대화 끄기")}</button>
          <button type="button" className="link-button" title={ui("이 브라우저에 남긴 동의를 지우고 서브마린을 끕니다. 다음에 켤 때 다시 묻습니다.")} onClick={submarine.revoke}>{ui("동의 거두기")}</button></p>
      </div>}
      {!reviewing && !submarine && <>
        {attached && <div className="assistant-focus pinned" role="status">
          <Icon name="pin" size={14} /><b>{ui("고정")}</b><span title={ui('{0} · 판본 {1}', attached.request.id, count(attached.request.rev))}>{attachedLabel}</span>
          <button type="button" className="link-button" disabled={!!sending} aria-label={ui("대화 대상 해제")}
            onClick={() => { setPin(undefined); setError(''); }}>{ui("고정 해제")}</button>
        </div>}
        {pinError && !quick && <p className="field-error" role="alert">{ui(pinError)}</p>}
        {selected && (!attached || !samePoint(attached.request, selected.request) || attached.request.rev !== selected.request.rev)
          ? <button type="button" className="assistant-focus attach" disabled={!!sending || !!preview || pendingEdits}
            onClick={() => { setPin(selected); setError(''); input.current?.focus(); }}>
            <Icon name="pin" size={14} /><span>{attached ? samePoint(attached.request,selected.request)?ui('새 내용 확인'):ui('현재 선택으로 변경') : ui('이 대상만 이야기하기')} · {focusCaption(selected.focus)}</span>
          </button>
          : !attached && focusTarget && <p className="assistant-hint">{ui("선택한 대상을 구별할 수 없습니다.")}</p>}
      </>}
      {quick ? <p className="assistant-quick" id="assistant-quick-note" role="status">
        <Icon name="plus" size={14} />{quick.kind === 'add' && !quickError && !pinError && (attached ? ui('고정한 {0}에 추가', attachedLabel ?? '') + ' · ' : selected ? ui('현재 선택 {0}에 추가', focusCaption(selected.focus)) + ' · ' : '')}
        {sending === 'node' ? ui('노드 추가 중…') : ui(pinError || quickError) ||
          (quick.kind === 'add' && (quick.title ? ui('‘{0}’ 노드 바로 추가', quick.title) : ui('노드 하나 바로 추가')))}
      </p> : submarine ? null : choice?.agent === 'manual' || pending?.agent === 'manual'
        ? <p className="assistant-hint">{ui('함께 보는 Codex 또는 Claude 대화에 “Anthill의 {0} 메시지에 답해 줘”라고 입력하세요.', doc.flow.title)}</p>
        : <p className="assistant-hint">{ui("보드 내용과 최근 대화를 함께 보냅니다. 적용을 눌러야 보드가 바뀝니다.")}</p>}
      <div className="assistant-input" data-submarine-control={submarine && ''}>
        <textarea ref={input} rows={3} value={draft} data-unsent placeholder={submarine ? ui('가리키면서 말하거나 여기에 써도 됩니다') : attached ? ui('이 부분에 대해 무엇이 궁금하세요?') : doc.nodes.length > 2 ? ui('예: 승인 단계 다음에 알림 보내는 노드를 넣어 줘') : ui('예: 고객 문의를 종류별로 나누고, 환불은 승인을 거쳐 처리하는 흐름')} aria-label={submarine ? ui('서브마린에게 보낼 말') : ui('에이전트에게 보낼 내용')} maxLength={submarine && TALK_LIMITS.text}
          aria-describedby={quick ? 'assistant-quick-note' : undefined}
          readOnly={!!submarine?.held || sending === 'node' || (reviewing && !!sending)} onChange={(event) => changeDraft(event.target.value)} onKeyDown={keys}
          onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} />
        <button type="submit" className="primary" disabled={!draft.trim() || !!sending || (submarine ? submarine.held : !!pending) || reviewHasHistory || !!quickError || !!pinError}
          aria-label={submitLabel} title={ui('{0} (Enter)', submitLabel)}><Icon name={quick ? 'plus' : 'arrowRight'} /></button>
      </div>
      {!submarine && !draft.trim() && quickResult && <p className="assistant-quick" role="status">
        {ui(quickResult.created ? '‘{0}’ 노드를 추가했습니다.' : '‘{0}’ 노드가 이미 있습니다.', itemTitle(quickResult.title))}
      </p>}
      {reviewHasHistory && <p className="assistant-hint" role="status">{ui("이 보드에 대화가 있습니다. 초안은 대화가 비어 있는 보드에서 보낼 수 있습니다.")}</p>}
      {error && !(submarine && error === quickFailed) && <Trouble text={error} alert />}
      {messages.length > 0 && !pending && <div className="assistant-more">
        {conversationSource === null && onCreateFromChat && <button type="button" className="link-button assistant-clear" onClick={() => changeConversationSource('chat')}>{ui("대화에서 보드 만들기")}</button>}
        <button type="button" className="link-button assistant-clear" data-submarine-control={submarine && ''} disabled={submarine?.held}
        onClick={() => void api.assistantClear(doc.flow.id).then(() => update([], true)).catch((failure: Error) => setError(failure.message))}>{ui("대화 비우기")}</button></div>}
    </form>
  </div>;
}
