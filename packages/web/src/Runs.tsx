/** @jsxRuntime automatic */
import { ConfirmationCancelled } from './confirmation.ts';
import { ui } from './i18n.ts';
import { harnesses } from './harness.tsx';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { isWork, controlShort, linkHost, lint, runView, workIn, type ChoicesWork, type BrainTurn, type AgentName, type Approval, type CommandIdentity, type CommandInvocation, type FlowDoc, type FlowNode, type LintIssue,
  type Op, type Run, type RunDetail, type StepVisit, type TrustedCommand } from '@aflow/core';
import { ApiError, type Api, type LinkVersions } from './api.ts';
import { json } from './field-values.ts';
import { itemTitle } from './labels.ts';
import { RunEvents, RunHistory, inWords } from './RunHistory.tsx';
import { RunGoal } from './RunGoal.tsx';
import type { Unfolder } from './unfold.ts';
import { RunProgress } from './RunProgress.tsx';
import { ChoiceList, WorkPeek } from './WorkView.tsx';
import { RunInputForm } from './RunInputForm.tsx';
import { runDateTime, RunMessage, runErrorText, runNumber, inferRunInputs, type RunInputs } from './RunInputValues.ts';
import { activeRun, checkMessage, runCheckKey } from './RunPlayback.ts';
import { passedNotes, runSteps, setWork, undecided, workOf, type Work } from './work.ts';
import { WorkFields } from './WorkFields.tsx';
import { agentNames, modelName } from './modelChoice.ts';
import { ideaText } from './ideaTools.ts';
import { Trouble } from './ProgramNote.tsx';
import { openHelp } from './Help.tsx';
import { MachineSelect, useMachines } from './machines.tsx';
import { answerHeld, boardMachine, canChooseMachine, runState } from './machineText.ts';
import { automationErrorText, stepErrorText } from './automationText.ts';

const autoAgents = harnesses;

type RunProps = {
  doc: FlowDoc; turns?: readonly BrainTurn[]; edit?: (ops: Op[]) => boolean; api: Api; human: boolean; runs: Run[]; details: Record<string, RunDetail>;
  selected: string | null; select: (id: string) => void; update: (detail: RunDetail) => void;
  linkVersions?: LinkVersions;
  /** The server may still decline the goal shown in the local document. */
  confirmedGoal?: string | null;
  pendingEdits: boolean; loadError: string; placesReady?: boolean; onIssue?: (issue: LintIssue) => void;
  selectedNodeId?: string;
  onNodeFocus?: (id: string) => void;
  openResult?: (id: string) => void;
  /** Can run agents and look at results. */
  desk?: boolean;
  /** Nodes picked on the canvas to be planned on their own. */
  scope?: string[]; unscope?: () => void; drew?: () => void; unfolder?: Unfolder;
};

type DisplayedCommand = CommandInvocation & { identity?: CommandIdentity };

function CommandDetails({ argv, cwd, identity }: DisplayedCommand) {
  return <>
    <p className="muted">{ui("실행 명령 (argv)")}</p>
    <pre>{json(argv)}</pre>
    <p className="muted">{ui("작업 디렉터리")}</p>
    <pre>{identity?.cwd_realpath ?? cwd}</pre>
    {identity && <details>
      <summary>{ui("확인한 파일 경로와 SHA-256")}</summary>
      <pre>{[identity.executable, ...identity.files].map(({ realpath, sha256 }) => realpath + '\n' + sha256).join('\n\n')}</pre>
    </details>}
  </>;
}

/** What a step before left, the way it is shown where somebody decides about it. */
export function Left({ title, output, open, locale='ko' }: { locale?: Run['locale']; title: string; output: unknown; open?: () => void }) {
  const work = workIn(output,locale), words = work ? work.kind !== 'choices' && <WorkPeek locale={locale} work={work} open={open} /> : inWords(output);
  return words ? <div><b>{title}</b>{words}</div> : null;
}

export function unsavedReply(note:string,picked?:number){
  return note||picked!==undefined?true:undefined;
}

/** Keep the choice reference in the existing run protocol, across interface languages. */
export function approvalReply(note: string, picked: number | undefined, choices?: ChoicesWork) {
  return [picked !== undefined && '고른 것: ' + (picked + 1) + '번 ' + choices!.options[picked].name, note.trim()].filter(Boolean).join('\n');
}

export function ApprovalCard({ approval, title, command, canTrust, error, disabled, held, decide, before, about, choices }: {
  /** Why nothing can be answered now. */
  held?: string;
  /** The step before offered things to choose from. */
  choices?: ChoicesWork;
  /** What to look at, in the words written on the step. */
  about?: string;
  /** What the steps before this one said. It is what gets approved. */
  before: ReactNode;
  approval: Approval; title: string; command?: DisplayedCommand; canTrust: boolean; error?: string | null; disabled: boolean;
  decide: (decision: 'approved' | 'rejected', alwaysAllow?: boolean, note?: string) => void;
}) {
  const [alwaysAllow, setAlwaysAllow] = useState(false), [note, setNote] = useState(''), [picked, pick] = useState<number>();
  const off = disabled || !!held;
  const said = approvalReply(note, picked, choices);
  return <section className="approval-card" data-unsaved={unsavedReply(note,picked)}>
    {command && <h3>{ui('승인 대기 · {0}', title)}</h3>}
    {!command && about && <p>{about}</p>}
    {approval.visit > 1 && <p className="muted">{ui('{0}번째 방문', runNumber(approval.visit))}</p>}
    {command ? <CommandDetails {...command} /> : json(approval.args) !== '{}' && <pre>{json(approval.args)}</pre>}
    {before}
    {choices && <ChoiceList work={choices} picked={picked} pick={off ? undefined : (at) => pick(at === picked ? undefined : at)} />}
    {error && <p className="field-error">{error}</p>}
    {canTrust && <>
      <label className="check-row">
        <input type="checkbox" disabled={off} checked={alwaysAllow}
          onChange={(event) => setAlwaysAllow(event.target.checked)} />
        {ui("이 명령 항상 허용")}{' '}</label>
    </>}
    {command?.identity && <p className="muted">{ui("파일 검사는 실행 파일과 인터프리터에 직접 전달한 스크립트만 대상으로 합니다. 셸 문자열(-c)이나 npm·make의 간접 실행은 검사 범위 밖의 파일을 사용할 수 있습니다.")}</p>}
    {!command && <textarea data-unsent rows={2} value={note} disabled={off} maxLength={4000} aria-label={ui("하고 싶은 말")} placeholder={choices ? ui('덧붙일 말 (선택)') : ui('하고 싶은 말 (선택) 예: 1번으로. 숙소는 바다 쪽이면 좋겠어')} onChange={(event) => setNote(event.target.value)} />}
    {held && <p className="muted" role="status">{held}</p>}
    <div className="button-row">
      <button className="primary" disabled={off} onClick={() => decide('approved', canTrust && alwaysAllow, said || undefined)}>{picked === undefined ? ui('승인') : ui('이것으로 하기')}</button>
      <button className="danger-text" disabled={off} onClick={() => decide('rejected')}>{ui("거절")}</button>
    </div>
  </section>;
}

export function CheckCard({ step, title, disabled, held, confirm }: {
  step: StepVisit; title: string; disabled: boolean; /** Why nothing can be answered now. */ held?: string;
  confirm: (result: 'done' | 'failed', note?: string) => void;
}) {
  const [note, setNote] = useState(''), off = disabled || !!held;
  return <section className="check-card" data-unsaved={unsavedReply(note)}>
    <h3>{ui('확인 필요 · {0}', title)}</h3>
    <p className="muted">{ui('{0}번째 방문', runNumber(step.visit))}</p>
    <p>{stepErrorText(step) || ui('작업의 실제 결과를 확인해 주세요.')}</p>
    <label className="run-check-note">{ui("확인 근거 (선택)")}{' '}<textarea data-unsent rows={2} value={note} disabled={off} onChange={(event) => setNote(event.target.value)} />
    </label>
    {held && <p className="muted" role="status">{held}</p>}
    <div className="button-row">
      <button disabled={off} onClick={() => confirm('done', note.trim() || undefined)}>{ui("완료로 처리")}</button>
      <button className="danger-text" disabled={off} onClick={() => confirm('failed', note.trim() || undefined)}>{ui("실패로 처리")}</button>
    </div>
  </section>;
}

function TrustedCommands({ api, doc, revision }: { api: Api; doc: FlowDoc; revision: number }) {
  const [open, setOpen] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [commands, setCommands] = useState<TrustedCommand[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const flowId = doc.flow.id;

  useEffect(() => {
    if (!open) return;
    let stale = false;
    setError('');
    setCommands(null);
    void api.listTrustedCommands(flowId).then(({ trusted }) => { if (!stale) setCommands(trusted); })
      .catch((error: Error) => { if (!stale) setError(error.message); });
    return () => { stale = true; };
  }, [api, flowId, open, revision, refresh]);

  async function revoke(command: TrustedCommand) {
    setBusy(true);
    setError('');
    try {
      await api.revokeTrustedCommand(command);
      setRefresh((value) => value + 1);
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }

  return <details className="field-group" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>{ui("항상 허용한 명령")}</summary>
    {error && <p className="field-error" role="alert">{error}</p>}
    {!error && !commands && open && <p className="muted">{ui("신뢰 목록을 불러오는 중입니다.")}</p>}
    {commands && !commands.length && <p className="muted">{ui("항상 허용한 명령이 없습니다.")}</p>}
    {commands?.map((command) => <section className="approval-card" key={command.node_id + ':' + command.command_hash}>
      <h3>{itemTitle(doc.nodes.find((node) => node.id === command.node_id)?.title ?? command.node_id)}</h3>
      <CommandDetails {...command} />
      <button className="danger-text" disabled={busy} onClick={() => void revoke(command)}>{ui("허용 해제")}</button>
    </section>)}
  </details>;
}

function RunChecks({ issues, onIssue }: {
  issues: LintIssue[]; onIssue: RunProps['onIssue'];
}) {
  if (!issues.length) return null;
  const groups = new Map<string, LintIssue[]>();
  issues.forEach((issue, i) => {
    const key = issue.node ? 'n:' + issue.node : issue.edge ? 'e:' + issue.edge : 'f:' + i;
    const group = groups.get(key) ?? [];
    group.push(issue);
    groups.set(key, group);
  });
  return <section className="field-group">
    {issues.length > 0 && <>
      <h3>{ui('실행 전 확인할 곳 {0}개 · 오류 {1}건', runNumber(groups.size), runNumber(issues.length))}</h3>
      <ul className="operation-list">{[...groups].map(([key, [issue, ...rest]], i) =>
        <li className="run-issue" key={key}>
          <p>{runNumber(i + 1)}. {checkMessage(issue)}</p>
          {rest.length > 0 && <details><summary>{ui(rest.length === 1 ? '관련 오류' : '관련 오류 {0}건', runNumber(rest.length))}</summary>
            {rest.map((item, j) => <p key={j}>{checkMessage(item)}</p>)}</details>}
          {onIssue && (issue.node || issue.edge) && <button type="button" className="link-button" onClick={() => onIssue(issue)}
            aria-label={ui('{0} · 위치로 이동', checkMessage(issue))}>{ui("위치로 이동")}</button>}
        </li>,
      )}</ul>
    </>}
  </section>;
}

const choices: [Work, string][] = [['write', '직접 적기'], ['agent', '에이전트가 하기'], ['approval', '사람이 확인하기'], ['decision', '결과에 따라 나누기'], ['task', '명령 실행하기'], ['note', '메모로 두기']];

/** What was decided for a step, in one line. */
function said(node: FlowNode) {
  switch (workOf(node)) {
    case 'write': return (node.control ? node.control.kind === 'scale' ? runNumber(node.control.value) + (node.control.unit ?? '') : controlShort(node.control) : '') || node.answer?.trim() || node.files?.map((file) => file.name).join(', ') || ui('적을 내용이 비어 있습니다');
    case 'agent': return [ideaText(node.body).trim() || ui('제목만 보고 합니다'), node.agent === 'manual' ? agentNames.manual : modelName(node.model, node.agent)].join(' · ');
    case 'decision': return (node.outcomes ?? []).map(value => node.outputs?.find(p => p.outcomeLabel && p.when === value)?.label ?? value).join(' / ');
    case 'approval': return ideaText(node.body).trim() || ui('승인 또는 거절');
    case 'task': return node.run?.join(' ') || ui('실행할 명령이 비어 있습니다');
    default: return ui('실행하지 않는 메모');
  }
}

/** A drawing becomes a run by saying who does each step on the way. What the step needs is written in the same place. */
function WhoDoes({ api, doc, view, edit, focus, selected, blocked }: { blocked: boolean; api: Api; doc: FlowDoc; view: FlowDoc; edit: (ops: Op[]) => boolean; focus?: (id: string) => void; selected?: string }) {
  const left = undecided(doc, view), steps = useMemo(() => runSteps(doc, view), [doc, view]);
  const [open, setOpen] = useState<string>();
  // Looking at a step of a linked board selects the link on the canvas. The step stays open here.
  useEffect(() => { setOpen((now) => now && linkHost(doc, now) === selected ? now : selected); }, [selected]);
  const own = left.filter((node) => !linkHost(doc, node.id));
  const passed = useMemo(() => passedNotes(doc), [doc]);
  if (!steps.length) return <section className="field-group">
    <p className="muted">{ui("노드를 선으로 잇거나 노드의 속성에서 누가 할지 정하면 여기에 순서대로 나옵니다.")}</p>
  </section>;
  return <section className="field-group who-does">
    <p className="muted" role="status">{own.length ? ui('단계마다 누가 할지 정하세요. {0}개 남았습니다.', runNumber(own.length)) : left.length ? ui('링크한 보드에 정하지 않은 단계가 {0}개 있습니다. 원본 보드에서 정해 주세요.', runNumber(left.length)) : blocked ? ui('아래에 확인할 곳이 있습니다.') : ui('모두 정했습니다. 아래에서 실행할 수 있습니다.')}</p>
    <ol>{[...steps, ...passed].map((node, i) => {
      const work = workOf(node), decided = work !== 'draft', title = itemTitle(node.title), shown = open === node.id, quoted = !!linkHost(doc, node.id);
      return <li key={node.id} data-open={shown && decided || undefined} data-left={!decided || undefined}>
        <span className="step-number" data-passed={work === 'note' || undefined}>{work === 'note' ? '–' : runNumber(i + 1)}</span>
        <button type="button" className="step-title" aria-expanded={decided ? shown : undefined} onClick={() => { setOpen(shown ? undefined : node.id); focus?.(node.id); }}>
          <b>{title}</b>{decided && !shown && <small>{said(node)}</small>}</button>
        <select value={decided ? work : ''} aria-label={ui('{0} · 누가', title)} disabled={quoted} title={quoted ? ui('원본에서 바꿉니다') : undefined} onChange={(event) => {
          if (edit(setWork(doc, node.id, event.target.value as Work))) setOpen(node.id);
        }}>
          <option value="" disabled>{ui("정하기")}</option>{choices.map(([value, label]) => <option key={value} value={value}>{ui(label)}</option>)}
        </select>
        {shown && decided && work !== 'note' && <div className="step-fields">{quoted ? <><p className="muted">{ui("링크한 보드의 단계입니다. 원본에서 바꿉니다.")}</p>
          <fieldset disabled className="quoted-fields"><WorkFields doc={doc} node={node} edit={edit} api={api} guest /></fieldset></> : <WorkFields doc={doc} node={node} edit={edit} api={api} />}</div>}
      </li>;
    })}</ol>
    {own.length > 1 && <button type="button" onClick={() => { edit(own.flatMap((node) => setWork(doc, node.id, 'agent'))); }}>{ui('남은 {0}개 모두 에이전트에게 맡기기', runNumber(own.length))}</button>}
  </section>;
}

function OpenConversation({ runId, waiting }: { runId: string; waiting: string[] }) {
  const [notice, setNotice] = useState('');
  const request = ui('Anthill 실행 {0}을 agentic-flow로 이어서 진행해 줘. 수동 단계만 순서대로 처리하고 사람 승인이 필요하면 멈춰 줘.', runId);
  return <section className="field-group">
    {waiting.length > 0 && <p>{ui('수동 담당 대기 · {0}', waiting.join(', '))}</p>}
    <details open={waiting.length > 0}>
      <summary>{ui("열어 둔 대화에서 이어서 하기")}</summary>
      <p className="muted">{ui('이 보드를 쓸 수 있게 등록한 Codex나 Claude Code의 새 대화에 아래 문장을 보내세요. 아직 등록하지 않았다면 연결 점검에서 먼저 등록하세요.')}{' '}<button type="button" className="link-button" onClick={() => openHelp('links')}>{ui('연결 점검')}</button></p>
      <p>{request}</p>
      <button type="button" className="link-button" onClick={async () => {
        try {
          await navigator.clipboard.writeText(request);
          setNotice('요청 문장을 복사했습니다.');
        } catch { setNotice('요청 문장을 선택해 직접 복사해 주세요.'); }
      }}>{ui("요청 문장 복사")}</button>
      {notice && <p className="muted" role="status">{ui(notice)}</p>}
    </details>
  </section>;
}

export function Runs({ doc, confirmedGoal, turns, edit, api, human, runs, details, selected, select, update, pendingEdits, loadError, placesReady = true,
  onIssue, selectedNodeId, onNodeFocus, desk = human, scope, unscope = () => {}, drew, unfolder, openResult, linkVersions }: RunProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | RunMessage>('');
  const [placeError, setPlaceError] = useState('');
  const {reply,refresh:refreshMachines}=useMachines();
  const place=(machine:string)=>void perform(async()=>{
    setPlaceError('');
    try{await api.setPlace(doc.flow.id,machine);await refreshMachines();}
    catch(err){setPlaceError((err as Error).message);}
  });
  const [serverChecks, setServerChecks] = useState<{ key: string; issues: LintIssue[] }>();
  const [trustRevision, setTrustRevision] = useState(0);
  const heading = useRef<HTMLDivElement>(null);
  const asked = autoAgents.filter((agent) => doc.nodes.some((node) => isWork(node) && node.agent === agent));
  const detail = selected ? details[selected] : undefined;
  const active = detail && activeRun(detail);
  const anyActive=runs.some(run=>run.status==='running'||run.status==='waiting');
  const view = useMemo(() => runView(doc, turns), [doc, turns]);
  const idle = !doc.nodes.some(isWork);
  // Steps nobody was asked to do are listed on their own, with a way to decide.
  const localChecks = useMemo(() => idle ? [] : lint(view).issues.filter((issue) => issue.level === 'error' && issue.code !== 'draft_node')
    .map((issue) => ({ ...issue, ...(issue.code === 'unbounded_cycle' && { message: '끝없이 되풀이되는 길이 있습니다. 되돌아가는 단계를 ‘결과에 따라 나누기’나 ‘사람이 확인하기’로 바꿔 주세요.' }), node: doc.nodes.some((node) => node.id === issue.node) ? issue.node : undefined, edge: doc.edges.some((edge) => edge.id === issue.edge) ? issue.edge : undefined })), [doc, view, idle]);
  const waiting = idle || view.nodes.some((node) => node.kind === 'draft');
  const checkKey = useMemo(() => runCheckKey(doc, linkVersions), [doc, linkVersions]);
  const issues = localChecks.length ? localChecks : serverChecks?.key === checkKey ? serverChecks.issues : [];
  const latest = runs[0];
  const latestDetail = latest && details[latest.id];
  // The same steps the progress list shows. The start and end marks added for a run are not steps.
  const shownSteps = latestDetail ? runSteps(latestDetail.snapshot, latestDetail.snapshot).map((node) =>
    latestDetail.steps.filter((step) => step.node_id === node.id).reduce<StepVisit | undefined>((last, step) => last && last.visit > step.visit ? last : step, undefined)) : [];
  const previous = detail?.run ?? runs.find((run) => run.id === selected) ?? latest;

  async function perform(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try { await action(); }
    catch (error) {
      if (error instanceof ConfirmationCancelled) return;
      const issues = error instanceof ApiError ? error.issues?.filter((issue) => issue.level === 'error') : [];
      if (issues?.length) setServerChecks({ key: checkKey, issues });
      else setError(error instanceof ApiError ? automationErrorText(error.message) : (error as Error).message);
    } finally { setBusy(false); }
  }
  function start(inputs: RunInputs) {
    if (pendingEdits || waiting || issues.length) return;
    void perform(async () => {
      const result = await api.startRun(doc.flow.id, inputs, doc.flow.rev, linkVersions, desk && asked.length ? asked : undefined);
      update(result.run);
      select(result.run.run.id);
      heading.current?.scrollIntoView({ block: 'start' });
    });
  }
  const needsInput = inferRunInputs(doc).length > 0;
  // A plan that was just drawn runs as soon as the board is saved.
  const [armed, arm] = useState<number>();
  useEffect(() => {
    if (armed === undefined || pendingEdits || busy) return;
    arm(undefined);
    if (doc.flow.rev < armed) setError(new RunMessage('바뀐 내용을 저장하지 못해 실행하지 않았습니다. 다시 눌러 주세요.'));
    else if (waiting || issues.length) setError(new RunMessage('아직 실행할 수 없습니다. 아래에 표시된 단계를 먼저 고쳐 주세요.'));
    else start({});
  }, [armed, pendingEdits, busy, doc]);

  const nodes = new Map(detail?.snapshot.nodes.map((node) => [node.id, node]));
  const stepTitle = (id: string) => itemTitle(nodes.get(id)?.title ?? id);
  const manualWaiting = detail?.steps.filter((step) =>
    step.status === 'ready' && nodes.get(step.node_id)?.agent === 'manual').map((step) => stepTitle(step.node_id)) ?? [];

  // An agent's step is waiting and nobody has taken one, as after a restart or a run begun from a chat.
  const reachable = !detail?.place || detail.place.online && !detail.place.waiting && !detail.place.stopping;
  const stalled = !!active && reachable && !detail.steps.some((step) => step.status === 'claimed') && detail.steps.some((step) => {
    const agent = nodes.get(step.node_id)?.agent;
    return step.status === 'ready' && !!agent && agent !== 'manual';
  });
  const held = answerHeld(detail?.place);
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    setStuck(false);
    if (!stalled) return;
    const timer = window.setTimeout(() => setStuck(true), 4000);
    return () => window.clearTimeout(timer);
  }, [stalled]);
  /** What this step looks at. Points where ways only meet have nothing to say, so the steps before them do. */
  const spoken = (step: StepVisit, depth = 0): NonNullable<StepVisit['from']> => (step.from ?? []).flatMap((from) => {
    const at = nodes.get(from.node_id)?.kind === 'gate' && depth < 8 ? detail?.steps.find((item) => item.node_id === from.node_id && item.visit === from.visit) : undefined;
    return at ? spoken(at, depth + 1) : [from];
  });
  function approvalOf(step: StepVisit) {
    if (!active || !detail || step.status !== 'waiting_approval') return;
    const approval = detail.approvals.find((item) => item.status === 'pending' && item.node_id === step.node_id && item.visit === step.visit);
    if (!approval) return;
    const node = nodes.get(approval.node_id);
    if(node?.kind==='task'&&!human)return;
    const args = approval.args as Partial<DisplayedCommand> | null, resultOf = (from: { node_id: string; visit: number }) => detail.steps.find((step) => step.node_id === from.node_id && step.visit === from.visit)?.output;
    const command = node?.kind === 'task' && Array.isArray(args?.argv) && typeof args.cwd === 'string'
      ? { argv: args.argv, cwd: args.cwd, identity: args.identity } : undefined;
    return <ApprovalCard key={[detail.run.id, approval.node_id, approval.visit, approval.args_hash].join(':')}
      approval={approval} title={stepTitle(approval.node_id)} command={command}
      choices={command ? undefined : spoken(step).map((from) => workIn(resultOf(from),detail.run.locale)).find((work) => work?.kind === 'choices')}
      before={spoken(step).map((from) => <Left key={from.edge} locale={detail.run.locale} title={stepTitle(from.node_id)} output={resultOf(from)} open={() => openResult?.(from.node_id)} />)}
      about={ideaText(node?.body ?? '').trim() || undefined}
      canTrust={!!command?.identity && node?.effects !== 'external'} disabled={!(command ? human : desk) || busy} held={held}
      error={approval.requires_reapproval ? stepErrorText(step) : undefined}
      decide={(decision, alwaysAllow, note) => void perform(async () => {
        const result = await api.decide(detail.run.id, approval.node_id, decision, approval.args_hash, approval.visit, alwaysAllow, note, command);
        if (alwaysAllow) setTrustRevision((value) => value + 1);
        update(result.run);
      })} />;
  }
  const stop = () => void perform(async () => {
    const result = await api.cancelRun(detail!.run.id);
    update(result.run);
  });
  // The two stand side by side, so each needs a key of its own.
  const goal = edit && desk && <RunGoal key={'goal ' + doc.flow.id} api={api} doc={doc} confirmedGoal={confirmedGoal} view={view} edit={edit} scope={scope} unscope={unscope} ready={!waiting && !issues.length}
      needsInput={needsInput} busy={busy} focus={onNodeFocus} drew={drew} unfolder={unfolder} stop={active ? stop : undefined} stopping={detail?.place?.stopping} run={(drawn) => arm(doc.flow.rev + (drawn ? 1 : 0))} />;
  const prepare = <>
    <RunChecks issues={edit && desk ? issues.filter((issue) => issue.code !== 'empty_answer') : issues} onIssue={onIssue} />
    <details className="run-manual" open={!desk || undefined}><summary>{ui("단계별로 직접 정하기")}</summary>
    {edit && <WhoDoes api={api} doc={doc} view={view} edit={edit} focus={onNodeFocus} selected={selectedNodeId} blocked={issues.length > 0} />}
    {!waiting && <RunInputForm key={doc.flow.id} api={api} doc={doc} previous={previous} busy={busy} blocked={pendingEdits || !!issues.length} onStart={start} />}
    </details>
  </>;

  const progress = detail && <RunProgress key={detail.run.id} detail={detail} focus={onNodeFocus} selected={selectedNodeId} ask={approvalOf} open={openResult} api={api} />;
  return <>
    <div className="inspector-heading" ref={heading}><h2>{ui('플로우 실행해보기')}</h2>
      {active && desk && !goal && <button type="button" disabled={busy || detail.place?.stopping} onClick={stop}>{ui(detail.place?.stopping ? '멈추는 중' : '실행 중단')}</button>}</div>
    {reply&&canChooseMachine(human,reply)&&<div className="run-message">
      <MachineSelect label={ui('실행할 곳')} machines={reply.machines} value={boardMachine(reply,doc.flow.id)}
        disabled={busy||anyActive||!placesReady} change={place}/>
      {placeError&&<p className="field-error" role="alert">{automationErrorText(placeError)}</p>}
    </div>}
    {goal}
    {error && <Trouble className="run-message field-error" text={runErrorText(error)} alert />}
    {selected && loadError && <p className="run-message field-error" role="alert">{loadError}</p>}
    {selected && !detail && !loadError && <p className="run-message muted">{ui("실행 정보를 불러오는 중입니다.")}</p>}
    {progress}
    {detail && !human && (detail.steps.some((step) => step.status === 'needs_check') || active && detail.steps.some((step) => step.status === 'waiting_approval' && nodes.get(step.node_id)?.kind === 'task')) &&
      <p className="run-message muted">{ui('이 Anthill의 주인만 할 수 있습니다.')}</p>}
    {detail && <div>
      {active && manualWaiting.length > 0 && <OpenConversation key={detail.run.id} runId={detail.run.id} waiting={manualWaiting} />}
      {human&&detail.steps.filter((step) => step.status === 'needs_check').map((step) =>
        <CheckCard key={JSON.stringify([detail.run.id, step.node_id, step.visit])} step={step} title={stepTitle(step.node_id)}
          disabled={busy} held={held} confirm={(result, note) => void perform(async () => {
            const confirmed = await api.confirm(detail.run.id, step.node_id, result, step.visit, note);
            update(confirmed.run);
          })} />,
      )}
    </div>}
    {active && desk && stuck && <div className="run-message button-row">
      <span>{ui("에이전트 단계가 멈춰 있습니다.")}</span>
      <button type="button" disabled={busy} onClick={() => void perform(async () => {
        await api.autoRun(detail.run.id, autoAgents.filter((agent) => detail.snapshot.nodes.some((node) => node.agent === agent)));
      })}>{ui("이어서 실행")}</button>
    </div>}
    {prepare}
    <section className="field-group">
      <h3>{ui("최근 실행")}</h3>
      {runs.length ? <ul className="run-list">{runs.map((run) =>
        <li key={run.id}><button type="button" className={run.id === selected ? 'current' : ''} aria-pressed={run.id === selected}
          onClick={() => { setError(''); select(run.id); }}>
          <span><strong>{runDateTime(run.created_at)}</strong><small>{ui('문서 버전 {0} · 입력 {1}개', runNumber(run.flow_rev), runNumber(Object.keys(run.inputs).length))}</small>
            {run.id === latest.id && latestDetail && <small>{ui('완료 단계 {0}/{1}', runNumber(shownSteps.filter((step) => step?.status === 'done').length), runNumber(shownSteps.length))}</small>}
          </span>
          <span className={`badge run-${run.status}`}>{runState(run.status, details[run.id]?.place)}</span>
        </button></li>,
      )}</ul> : <p className="muted">{ui("실행한 적이 없습니다.")}</p>}
    </section>
    {human && <TrustedCommands key={'trust ' + doc.flow.id} api={api} doc={doc} revision={trustRevision} />}
    {detail && <details className="run-record"><summary>{ui("자세한 실행 기록")}</summary>
    {detail && <RunHistory key={detail.run.id} doc={doc} turns={turns} detail={detail} human={desk}
      selectedNodeId={selectedNodeId} onNodeFocus={onNodeFocus} />}
      <RunEvents detail={detail} doc={doc} turns={turns} /></details>}
  </>;
}
