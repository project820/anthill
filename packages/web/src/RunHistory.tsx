/** @jsxRuntime automatic */
import { getAppLocale, ui } from './i18n.ts';
import { useId, useMemo, useState } from 'react';
import { isAutomationMessage, runNodeTitle, type Approval, type BrainTurn, type FlowDoc,
  type RunDetail, type RunEvent, type StepVisit } from '@aflow/core';
import { json } from './field-values.ts';
import { wordsOf } from './RunProgress.tsx';
import { Said } from './Said.tsx';
import { eventLabels, itemTitle, personName, runLabels, stepLabels } from './labels.ts';
import { runDateTime, runNumber } from './RunInputValues.ts';
import { automationDisplay, stepErrorText } from './automationText.ts';
import { activeRun, eventsByVisit, focusRunNode, handledStep, nextStepAction, resumableStep, runEventActor, runFit, runPlayback, runTitleSnapshot, stepOwner, visitKey } from './RunPlayback.ts';

const approvalLabels = { pending: '승인 대기', approved: '승인됨', rejected: '거절됨' };
const executionEventLabels: Record<string, string> = {
  approval_trusted: '신뢰 목록으로 승인',
  step_needs_check: '작업 결과 확인 필요',
  command_identity_changed: '명령 대상 확인 필요',
};

const eventTitleFor = (type: string) => Object.hasOwn(executionEventLabels, type) ? ui(executionEventLabels[type])
  : Object.hasOwn(eventLabels, type) ? eventLabels[type] : ui('실행 이벤트');

// Event metadata is untyped. Display only fields written by the execution service as records.
const recordedFields: Record<string, string[]> = {
  step_submitted: ['error', 'attempt'],
  step_rejected: ['reason'],
  step_failed: ['reason'],
  step_retry: ['reason', 'error', 'attempt'],
  step_done: ['outcome'],
  step_needs_check: ['reason', 'error'],
  step_claimed: ['lease_until'],
  approval_decided: ['decision', 'always_allow'],
  command_identity_changed: ['reason'],
  effect_confirmed: ['result', 'note'],
  effect_done: ['key', 'code'],
  run_failed: ['reason'],
  join_deadlock: ['pending'],
  arrival_ignored: ['edge', 'source', 'reason'],
};

function eventMessage(data: Record<string, unknown>, key: 'error' | 'reason') {
  const text = data[key === 'error' ? 'errorText' : 'reasonText'];
  return isAutomationMessage(text) ? text : undefined;
}

function recordedEvent(event: RunEvent, step?: StepVisit): Record<string, unknown> | null {
  if (!event.payload || typeof event.payload !== 'object' || !Object.hasOwn(recordedFields, event.type)) return null;
  const data = event.payload as Record<string, unknown>;
  const fields = recordedFields[event.type].flatMap((key) => {
    const value: unknown = data[key];
    if (key === 'error' || key === 'reason') {
      const raw = typeof value === 'string' ? value : undefined;
      const message = eventMessage(data, key);
      if (message) return [[key, automationDisplay(raw, message)]];
      // Older events can use the same failure recorded on the matching visit.
      if (key === 'reason' && (event.type === 'run_failed' || event.type === 'step_failed')
        && raw !== undefined && step?.status === 'failed' && step.error === raw && isAutomationMessage(step.errorText))
        return [[key, automationDisplay(raw, step.errorText)]];
    }
    if (key === 'source' || key === 'pending') {
      const refs = (Array.isArray(value) ? value : [value]).flatMap((entry: unknown) => {
        const ref = entry as { node_id?: unknown; visit?: unknown } | null;
        return typeof ref?.node_id === 'string' && typeof ref.visit === 'number' ? [{ node_id: ref.node_id, visit: ref.visit }] : [];
      });
      return refs.length ? [[key, refs]] : [];
    }
    return ['string', 'boolean', 'number'].includes(typeof value) ? [[key, value]] : [];
  });
  return fields.length ? Object.fromEntries(fields) : null;
}

/** What a person or an agent wrote reads as text. Other results stay as they were recorded. */
export function inWords(output: unknown) {
  const words = wordsOf(output);
  return words === undefined ? undefined : <div className="run-words"><Said text={words} /></div>;
}

function StepLabel({ step }: { step: StepVisit }) {
  return <span className={'step-label step-' + step.status}>{stepLabels[step.status]}</span>;
}

function ApprovalRecord({ approval }: { approval: Approval }) {
  return <p>
    <strong>{ui(approvalLabels[approval.status])}</strong>
    {approval.decided_by && ' · ' + personName(approval.decided_by)}
    {approval.trusted && ui(' · 신뢰 목록')}
    {approval.decided_at && ' · ' + runDateTime(approval.decided_at)}
    {approval.requires_reapproval && ui(' · 재승인 요청')}
  </p>;
}

export function RunHistory({ doc, turns, detail, human, selectedNodeId, onNodeFocus }: {
  doc: FlowDoc; turns?: readonly BrainTurn[]; detail: RunDetail; human: boolean; selectedNodeId?: string;
  onNodeFocus?: (id: string) => void;
}) {
  const playback = useMemo(() => runPlayback(detail), [detail]);
  const approvalsByVisit = useMemo(() => {
    const result = new Map<string, Approval[]>();
    for (const approval of detail.approvals) {
      const key = visitKey(approval);
      result.set(key, [...(result.get(key) ?? []), approval]);
    }
    return result;
  }, [detail.approvals]);
  const fit = runFit(doc, detail, false, turns);
  const titleSnapshot = runTitleSnapshot(detail, doc, turns);
  const locale = getAppLocale();
  const eventTitle = (id: string) => {
    const node = playback.nodes.get(id);
    return itemTitle(node ? runNodeTitle(titleSnapshot, node, locale) : id);
  };
  const stepEvents = (step: StepVisit) => playback.events.get(visitKey(step)) ?? [];
  const stepApprovals = (step: StepVisit) => approvalsByVisit.get(visitKey(step)) ?? [];
  const owner = (step: StepVisit) => {
    const node = playback.nodes.get(step.node_id);
    const approver = node?.kind === 'approval' && stepApprovals(step).findLast(({ decided_by }) => !!decided_by)?.decided_by;
    return approver ? personName(approver) : stepOwner(step, node, stepEvents(step));
  };
  const active = activeRun(detail);
  const ongoing = detail.steps.filter((step) => resumableStep(step, active));
  const completed = detail.steps.filter(handledStep).sort((a, b) => b.updated_at.localeCompare(a.updated_at) ||
    (stepEvents(b).at(-1)?.seq ?? 0) - (stepEvents(a).at(-1)?.seq ?? 0));
  const last = completed.find((step) => {
    const kind = playback.nodes.get(step.node_id)?.kind;
    return kind === 'agent' || kind === 'task' || kind === 'approval' || kind === 'decision';
  }) ?? completed[0];
  const failure = detail.run.status === 'failed' ? detail.events.findLast(({ type }) => type === 'run_failed') : undefined;
  const failureStep = failure && detail.steps.find(step => step.node_id === failure.node_id && step.visit === failure.visit);
  const failureReason = failure && recordedEvent(failure, failureStep)?.reason;
  const historyId = useId();
  const [selection, setSelection] = useState<{ canvasId?: string; visit?: StepVisit }>({ canvasId: selectedNodeId });
  let picked = selection.visit;
  if (selection.canvasId !== selectedNodeId) {
    // A canvas selection sent by this panel keeps the exact visit open.
    if (picked?.node_id !== selectedNodeId) picked = undefined;
    setSelection({ canvasId: selectedNodeId, visit: picked });
  }
  function chooseVisit(step: StepVisit) {
    setSelection({ canvasId: selectedNodeId, visit: step });
    focusRunNode(doc, detail, step.node_id, onNodeFocus, turns);
  }
  const nodeId = picked?.node_id ?? selectedNodeId ?? ongoing[0]?.node_id ?? last?.node_id ?? detail.steps[0]?.node_id;
  const visits = detail.steps.filter((step) => step.node_id === nodeId).sort((a, b) => b.visit - a.visit);
  const overviewLink = (step: StepVisit) => <a href={'#' + historyId} onClick={() => chooseVisit(step)}>
    {ui('{0} · 방문 {1}', eventTitle(step.node_id), runNumber(step.visit))}
  </a>;

  return <>
    <section className="field-group run-resume">
      <div className="run-section-heading">
        <h3>{active ? ui('지금 하는 일') : ui('실행 결과')}</h3>
        <span className={'badge run-' + detail.run.status}>{runLabels[detail.run.status]}</span>
      </div>
      <p className="muted">{runDateTime(detail.run.updated_at)}</p>
      {fit !== 'match' && <p className="run-version-warning">{ui("실행한 뒤에 보드가 바뀌었습니다. 아래 기록은 실행 당시 보드 기준입니다.")}</p>}
      {last && <p className="run-last-step">{ui("마지막 처리 ·")}{' '}{overviewLink(last)} · <StepLabel step={last} /> · {owner(last)}</p>}
      {typeof failureReason === 'string' && <p className="field-error">{failureReason}</p>}
      {ongoing.length > 0 ? <ul className="run-next-list">
        {ongoing.map((step) => {
          const error = stepErrorText(step);
          return <li key={visitKey(step)}>
            <p>{overviewLink(step)} · <StepLabel step={step} /> · {owner(step)}</p>
            <p>{nextStepAction(step, playback.nodes.get(step.node_id), human)}</p>
            {error && <p className="field-error">{error}</p>}
          </li>;
        })}
      </ul> : <p>{active ? ui('실행 엔진이 다음 단계를 기록할 때까지 기다리세요.') : ui('이어서 처리할 단계가 없습니다.')}</p>}
    </section>

    <section className="field-group run-node-history" id={historyId}>
      <h3>{ui("노드 실행 이력")}{nodeId && ' · ' + eventTitle(nodeId)}</h3>
      {!visits.length && <p className="muted">{nodeId && !playback.nodes.has(nodeId)
        ? ui('실행 당시 문서에 이 노드가 없습니다.') : ui('기록된 방문이 없습니다.')}</p>}
      {visits.map((step, index) => {
        const activity = stepEvents(step);
        const approvals = stepApprovals(step);
        const evidence = activity.filter(({ type }) => type === 'effect_confirmed');
        const decisions = activity.filter(({ type }) => type === 'approval_decided' || type === 'approval_trusted');
        const arrivals = playback.arrivals.get(step), error = stepErrorText(step);
        const errors = activity.flatMap((event) => {
          if (event.type !== 'step_submitted' && event.type !== 'step_rejected') return [];
          if (!event.payload || typeof event.payload !== 'object') return [];
          const data = event.payload as Record<string, unknown>;
          const key = event.type === 'step_submitted' ? 'error' : 'reason';
          const raw = data[key];
          if (typeof raw !== 'string') return [];
          const message = eventMessage(data, key);
          const rendered = message ? automationDisplay(raw, message) : raw;
          const sameAttempt = typeof data.attempt !== 'number' || data.attempt === step.attempt;
          const sameOrigin = Boolean(message) === isAutomationMessage(step.errorText);
          return sameAttempt && sameOrigin && raw === step.error && rendered === error ? [] : [{ event, error: rendered }];
        });
        return <details className="run-visit" key={visitKey(step)} open={picked ? picked.visit === step.visit : index === 0}>
          <summary>{ui('방문 {0}', runNumber(step.visit))} · <StepLabel step={step} /> · {owner(step)}</summary>
          <p className="muted"><time dateTime={step.updated_at}>{runDateTime(step.updated_at)}</time> · {ui('수행 시도 {0}회', runNumber(step.attempt))}</p>
          {step.outcome !== null && <p>{ui("분기·승인 결과 ·")}{' '}<code>{step.outcome}</code></p>}
          {step.output !== null && step.output !== undefined && (inWords(step.output) ?? <><p>{ui("기록된 출력")}</p><pre>{json(step.output)}</pre></>)}
          {error && <p className="field-error">{error}</p>}
          {errors.map(({ event, error }) => <p className="field-error" key={event.seq}>
            {runDateTime(event.ts)} · {runEventActor(event, detail)} · {error}
          </p>)}
          {approvals.map((approval) => <ApprovalRecord key={approval.args_hash} approval={approval} />)}
          {decisions.map((event) => {
            const decision = recordedEvent(event)?.decision;
            return <p key={event.seq}>
              {eventTitleFor(event.type)} · {runEventActor(event, detail)} · {runDateTime(event.ts)}
              {(decision === 'approved' || decision === 'rejected') && ' · ' + ui(approvalLabels[decision])}
            </p>;
          })}
          {evidence.map((event) => {
            const record = recordedEvent(event);
            return <div className="run-visit-evidence" key={event.seq}>
              <p>{ui('사용자 확인 기록 · {0} · {1}', runEventActor(event, detail), runDateTime(event.ts))}
                {record?.result === 'done' ? ui(' · 완료') : record?.result === 'failed' ? ui(' · 실패') : ''}</p>
              {typeof record?.note === 'string' && <p className="run-evidence-note">{record.note}</p>}
            </div>;
          })}
          {!arrivals ? <p className="muted">{ui("이 방문의 도착 경로 기록이 없습니다.")}</p> : arrivals.length > 0 && <ul className="run-arrivals">
            {arrivals.map((arrival, index) => <li key={index}>
              <span>{ui('도착 · {0} · 방문 {1}', eventTitle(arrival.node_id), runNumber(arrival.visit))}</span>
            </li>)}
          </ul>}
        </details>;
      })}
    </section>

    <section className="field-group">
      <h3>{ui("실행 단계")}</h3>
      {playback.unknownArrivals && <p className="muted">{ui("일부 방문의 도착 경로를 확인할 수 없습니다.")}</p>}
      {detail.steps.length ? <div className="table-scroll"><table className="steps-table">
        <thead><tr><th>{ui("노드")}</th><th>{ui("방문")}</th><th>{ui("상태")}</th><th>{ui("담당")}</th></tr></thead>
        <tbody>{detail.steps.map((step) => <tr key={visitKey(step)} className={nodeId === step.node_id ? 'run-step-selected' : undefined}>
          <th scope="row"><a href={'#' + historyId} onClick={() => chooseVisit(step)}
            aria-label={ui('{0} · 방문 {1}', eventTitle(step.node_id), runNumber(step.visit))}>{eventTitle(step.node_id)}</a></th>
          <td>{runNumber(step.visit)}</td><td><StepLabel step={step} /></td><td>{owner(step)}</td>
        </tr>)}</tbody>
      </table></div> : <p className="muted">{ui("기록된 단계가 없습니다.")}</p>}
    </section>
  </>;
}

export function RunEvents({ detail, doc, turns }: { detail: RunDetail; doc?: FlowDoc; turns?: readonly BrainTurn[] }) {
  const nodes = new Map(detail.snapshot.nodes.map((node) => [node.id, node]));
  const steps = new Map(detail.steps.map(step => [visitKey(step), step]));
  const visits = eventsByVisit(detail.events);
  const titleSnapshot = runTitleSnapshot(detail, doc, turns);
  const locale = getAppLocale();
  return <section className="field-group">
    <h3>{ui("이벤트 로그")}</h3>
    {detail.events.length ? <ol className="event-list">{[...detail.events].reverse().map((event) => {
      const key = visitKey(event);
      const record = recordedEvent(event, steps.get(key));
      const title = eventTitleFor(event.type);
      const node = event.node_id ? nodes.get(event.node_id) : undefined;
      const nodeTitle = itemTitle(node ? runNodeTitle(titleSnapshot, node, locale) : event.node_id ?? undefined);
      return <li key={event.seq}><details><summary>
        <time dateTime={event.ts}>{runDateTime(event.ts)}</time>
        <strong>{title}</strong>
        {event.node_id && <span>{event.visit === null ? nodeTitle : ui('{0} · 방문 {1}', nodeTitle, runNumber(event.visit))}</span>}
      </summary>
        <p>{runEventActor(event, detail, node, visits.get(key))}</p>
        {record && <pre>{json(record)}</pre>}
      </details></li>;
    })}</ol> : <p className="muted">{ui("아직 이벤트가 없습니다.")}</p>}
  </section>;
}
