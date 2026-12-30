import { getAppLocale, ui } from './i18n.ts';
import { lintMessage, executableDoc, isAutomationMessage, runView, type BrainTurn, type FlowDoc, type FlowNode, type LintIssue, type RunDetail, type RunEvent, type RunViewDoc, type StepArrival, type StepStatus, type StepVisit } from '@aflow/core';
import type { LinkVersions } from './api.ts';
import { asBoard } from './asBoard.ts';
import { agentLabels, personName } from './labels.ts';

function documentValue({ flow, nodes, edges }: FlowDoc) {
  // WebSocket edits and stored snapshots can carry different metadata timestamps. Places do not change a run.
  const { created_at, updated_at, brainstorm, boardMaps, mode, layout, arrange, ...definition } = flow;
  return JSON.stringify({ flow: definition, nodes: nodes.map(({ room, x, y, w, h, pinned, fixed, collapsed, parent, order, ...node }) => node),
    edges: edges.map(({ bend, ...edge }) => edge) }, (_, value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
      : value);
}

/** Which version of the board and its linked originals a check was for. */
export function runCheckKey({ flow }: FlowDoc, links?: LinkVersions) {
  return JSON.stringify([flow.id, flow.rev, Object.entries(links ?? {}).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)]);
}

function runVersionMismatch(doc: FlowDoc, { run, snapshot }: RunDetail) {
  if (doc.flow.id !== run.flow_id || snapshot.flow.id !== run.flow_id) return 'flow';
  if (doc.flow.rev !== run.flow_rev || snapshot.flow.rev !== run.flow_rev) return 'revision';
}

export function runFit(doc: FlowDoc, detail: RunDetail, preview = false, turns: readonly BrainTurn[] = []) {
  const mismatch = runVersionMismatch(doc, detail);
  if (mismatch) return mismatch;
  if (preview) return 'preview';
  const shown = documentValue(runView(doc, turns));
  // A run that began before the board was renewed carries the flow as it was stored then.
  const { snapshot } = detail;
  return shown === documentValue(snapshot) || shown === documentValue(runView(asBoard(snapshot))) ? 'match' : 'edited';
}

export function runTitleSnapshot(detail: RunDetail, doc?: FlowDoc, turns?: readonly BrainTurn[]): RunViewDoc {
  const snapshot: RunViewDoc = detail.snapshot;
  if (snapshot.generatedEndpoints || !doc || runVersionMismatch(doc, detail)) return snapshot;
  const projected = runView(doc, turns);
  // The stored snapshot must match the projection before borrowing its endpoint provenance.
  if (!projected.generatedEndpoints || documentValue(projected) !== documentValue(snapshot)) return snapshot;
  return { ...snapshot, generatedEndpoints: projected.generatedEndpoints };
}

export function focusRunNode(doc: FlowDoc, detail: RunDetail, nodeId: string, focus?: (id: string) => void, turns?: readonly BrainTurn[]) {
  if (focus && runFit(doc, detail, false, turns) === 'match' && doc.nodes.some(({ id }) => id === nodeId)) focus(nodeId);
}

const waitingStatuses = new Set<StepStatus>(['ready', 'waiting_approval', 'needs_check']);
const ongoingStatuses = new Set<StepStatus>(['claimed', 'approved', 'running']);
export const activeRun = ({ run }: RunDetail) => run.status === 'running' || run.status === 'waiting';

export function boardRun(detail:RunDetail|undefined,flow:string,id:string|undefined){
  return detail?.run.id===id&&detail?.run.flow_id===flow?detail:undefined;
}

export function finishedInView(watched:{current:string|undefined},detail:RunDetail,hidden:boolean){
  if(activeRun(detail)){watched.current=detail.run.id;return false;}
  const mine=watched.current===detail.run.id;
  watched.current=undefined;
  return !hidden&&mine&&detail.run.status==='completed';
}

function projectedRoutes(snapshot: FlowDoc) {
  const projected = executableDoc(snapshot).edges;
  // Project again with separator-free IDs to recover every drawn segment, even when IDs contain "~".
  const indexed = snapshot.nodes.some(({ kind }) => kind === 'group')
    ? executableDoc({ ...snapshot, edges: snapshot.edges.map((edge, index) => ({ ...edge, id: String(index) })) }).edges
    : null;
  const routes = new Map<string, string[] | null>();
  projected.forEach((edge, index) => {
    const key = JSON.stringify([edge.id, edge.source, edge.target]);
    const segments = indexed ? indexed[index].id.split('~').map((id) => snapshot.edges[Number(id)].id) : edge.path ?? [edge.id];
    routes.set(key, routes.has(key) ? null : segments);
  });
  return routes;
}

export type RunRouteState = 'traversed' | 'waiting' | 'working' | 'superseded';
const routePriority: Record<RunRouteState, number> = { superseded: 0, traversed: 1, waiting: 2, working: 3 };

export function runPlayback(detail: RunDetail) {
  const visits = new Map<string, StepVisit>();
  const nodes = new Map(detail.snapshot.nodes.map((node) => [node.id, node]));
  const edges = new Map<string, RunRouteState>();
  const arrivals = new Map<StepVisit, StepArrival[]>();
  let unknownArrivals = false;
  const routes = projectedRoutes(detail.snapshot);
  const active = activeRun(detail);
  for (const step of detail.steps) {
    if ((visits.get(step.node_id)?.visit ?? 0) < step.visit) visits.set(step.node_id, step);
    if (!step.from) {
      unknownArrivals = true;
      continue;
    }
    const state: RunRouteState = step.status === 'superseded' ? 'superseded'
      : active && ongoingStatuses.has(step.status) ? 'working'
      : step.status === 'needs_check' || (active && waitingStatuses.has(step.status)) ? 'waiting' : 'traversed';
    arrivals.set(step, step.from);
    for (const arrival of step.from) {
      const segments = routes.get(JSON.stringify([arrival.edge, arrival.node_id, step.node_id]));
      if (!segments) unknownArrivals = true;
      for (const id of segments ?? []) {
        const previous = edges.get(id);
        if (!previous || routePriority[state] > routePriority[previous]) edges.set(id, state);
      }
    }
  }
  const events = eventsByVisit(detail.events);
  const approvals = new Map(detail.approvals.map((approval) => [visitKey(approval), approval]));
  const owners = new Map<string, string>();
  for (const [id, step] of visits) {
    const node = nodes.get(id);
    const key = visitKey(step);
    const approver = node?.kind === 'approval' && approvals.get(key)?.decided_by;
    const owner = approver ? personName(approver) : recordedStepOwner(step, events.get(key));
    if (owner) owners.set(id, owner);
  }
  return { visits, nodes, edges, arrivals, unknownArrivals, events, owners };
}

export const visitKey = ({ node_id, visit }: { node_id: string | null; visit: number | null }) => JSON.stringify([node_id, visit]);

export function eventsByVisit(events: RunEvent[]) {
  const result = new Map<string, RunEvent[]>();
  for (const event of events) {
    if (event.node_id === null || event.visit === null) continue;
    const key = visitKey(event);
    const group = result.get(key) ?? [];
    if (!group.length) result.set(key, group);
    group.push(event);
  }
  return result;
}

// Only the command engine emits these event types.
const engineEvents = new Set(['step_running', 'step_needs_check', 'effect_reserved', 'effect_released', 'effect_done', 'effect_unknown']);
const commandBookkeeping = new Set(['arrival_ignored', 'effect_released']);

function commandEngineOutcome(event: RunEvent, visitEvents: readonly RunEvent[]) {
  if (event.type === 'step_retry') return true;
  if (event.type !== 'step_failed' && event.type !== 'run_failed') return false;
  const previous = (before: RunEvent) => visitEvents.findLast(({ seq, type }) =>
    seq < before.seq && !commandBookkeeping.has(type));
  // Confirming a recovered command records effect_confirmed before a person's failure.
  const failure = event.type === 'step_failed' ? event : previous(event);
  if (failure?.type !== 'step_failed' || failure.actor !== 'system') return false;
  const started = previous(failure);
  return started?.type === 'step_running' && started.actor === 'system';
}

function confirmedModelClaim(event: RunEvent, node: FlowNode | undefined, visitEvents: readonly RunEvent[]) {
  if (event.actor !== 'auto' || event.type !== 'step_claimed' || !node?.agent) return false;
  const submitted = visitEvents.find(({ seq, type }) => seq > event.seq && type !== 'arrival_ignored');
  if (submitted?.type !== 'step_submitted' || submitted.actor !== node.agent) return false;
  // The runner attaches errorText only when its own model adapter submits a failure.
  const payload = submitted.payload as { error?: unknown; errorText?: unknown } | null;
  return typeof payload?.error === 'string' && isAutomationMessage(payload.errorText);
}

export function runEventActor(event: RunEvent, detail?: RunDetail, node?: FlowNode, visitEvents: readonly RunEvent[] = []) {
  if (event.actorKind === 'automation') return ui('자동화');
  if (event.actorKind === 'model') return ui('자동 수행');
  if (event.actor === 'system' && (engineEvents.has(event.type)
    || (node?.kind === 'task' && commandEngineOutcome(event, visitEvents)))) return ui('실행 엔진');
  if (confirmedModelClaim(event, node, visitEvents)) return ui('자동 수행');
  const run = detail?.run;
  const created = detail?.events[0];
  // Older runs lack actor provenance. Only the first two startup records can be inferred safely.
  if (run?.automated && run.created_by === '자동화' && event.actor === run.created_by
    && created?.seq === 1 && created.type === 'run_created' && created.actor === event.actor
    && (event === created || (event.seq === 2 && event.type === 'step_done' && event.visit === 1 && node?.kind === 'start'))) {
    return ui('자동화');
  }
  return personName(event.actor);
}

function recordedStepOwner(step: StepVisit, events: RunEvent[] = []) {
  if (step.claimed_by) {
    const claim = events.findLast(event => event.type === 'step_claimed');
    return claim?.actorKind === 'model' && claim.actor === step.claimed_by ? runEventActor(claim) : personName(step.claimed_by);
  }
  if (step.status !== 'ready' && step.status !== 'waiting_approval') {
    const performed = events.findLast(({ type }) => type === 'step_submitted' || type === 'step_running');
    if (performed?.actor) return runEventActor(performed);
  }
}

export function stepOwner(step: StepVisit, node: FlowNode | undefined, events: RunEvent[] = []) {
  const recorded = recordedStepOwner(step, events);
  if (recorded) return recorded;
  if (step.status === 'waiting_approval' || node?.kind === 'approval') return ui('사람 승인');
  if (node?.agent) return ui('{0} · 지정 담당', agentLabels[node.agent]);
  return node ? ui('실행 엔진') : ui('담당 기록 없음');
}

export const handledStep = ({ status }: StepVisit) => status === 'done' || status === 'failed' || status === 'rejected';

export function nextStepAction(step: StepVisit, node: FlowNode | undefined, human: boolean) {
  switch (step.status) {
    case 'waiting_approval':
      return human ? ui('위 승인 요청을 검토하세요.') : ui('서버 콘솔의 주소로 열어 승인 요청을 검토하세요.');
    case 'needs_check':
      return human ? ui('실제 결과를 확인하고 위에 기록하세요.') : ui('서버 콘솔의 주소로 열어 실제 결과를 확인하세요.');
    case 'ready':
      if (node?.agent === 'manual') return ui('위 요청을 Anthill에 연결한 Codex 대화에 보내세요.');
      if (node?.agent === 'antigravity') return ui('Antigravity는 이제 쓰지 않습니다. 실행을 중단하고 모델을 다시 고르세요.');
      if (!node?.agent) return ui('실행 엔진이 이 단계를 진행할 때까지 기다리세요.');
      return human ? ui('담당이 곧 시작합니다. 멈춰 있으면 ‘이어서 실행’을 누르세요.') : ui('서버 콘솔의 주소로 열어 자동 수행을 시작하세요.');
    case 'claimed':
      return ui('담당이 결과를 제출할 때까지 기다리세요.');
    default:
      return ui('실행 엔진이 결과를 기록할 때까지 기다리세요.');
  }
}

export function resumableStep(step: StepVisit, active: boolean) {
  return step.status === 'needs_check' || (active && (waitingStatuses.has(step.status) || ongoingStatuses.has(step.status)));
}

export function checkMessage(issue: Pick<LintIssue, 'code' | 'message'>) {
  if (issue.code === 'unbounded_cycle' && issue.message === '끝없이 되풀이되는 길이 있습니다. 되돌아가는 단계를 ‘결과에 따라 나누기’나 ‘사람이 확인하기’로 바꿔 주세요.') {
    return ui(issue.message);
  }
  return lintMessage(issue, getAppLocale());
}
