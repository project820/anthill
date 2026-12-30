import { createHash, randomUUID } from 'node:crypto';
import { evalRule, executableDoc, getPath, renderTemplate, type Approval, type CommandArgs, type CommandInvocation, type FlowEdge, type FlowNode, type RuleContext,
  type RunDetail, type RunEvent, type StepArrival, type StepStatus } from '@aflow/core';
import { goneFolder, inspectCommand, isFolder, resolveExecutable } from './commands.ts';
import { executionProblem, runProblemText, type RunProblem } from './run-language.ts';
import type { PendingJoin, StoredRunDetail, StoredStep } from './store.ts';

export const isActive = ({ run }: RunDetail) => run.status === 'running' || run.status === 'waiting';
const isDone = (status: StepStatus) => status === 'done' || status === 'skipped' || status === 'rejected';
const runnable = new Set<StepStatus>(['ready', 'claimed', 'approved', 'running']);
const blocked = new Set<StepStatus>(['waiting_approval', 'needs_check']);
const isLiveStep = (step: StoredStep) => runnable.has(step.status) || blocked.has(step.status);
type StepRef = Pick<StoredStep, 'node_id' | 'visit'>;

function sameVisit(a: StepRef, b: StepRef) {
  return a.node_id === b.node_id && a.visit === b.visit;
}

/** Vertices are numbered in BFS order and 0 is the common root. */
function dominators(predecessors: number[][]) {
  const parent: number[] = predecessors.map(() => -1);
  parent[0] = 0;
  const intersect = (left: number, right: number) => {
    while (left !== right) {
      if (left > right) left = parent[left];
      else right = parent[right];
    }
    return left;
  };
  let changed: boolean;
  do {
    changed = false;
    for (let node = 1; node < predecessors.length; node++) {
      // The discovery predecessor is earlier in BFS order and already has a parent.
      const [first, ...rest] = predecessors[node];
      let candidate = first;
      for (const source of rest) if (parent[source] >= 0) candidate = intersect(candidate, source);
      if (parent[node] !== candidate) {
        parent[node] = candidate;
        changed = true;
      }
    }
  } while (changed);

  const children: number[][] = predecessors.map(() => []);
  for (let node = 1; node < parent.length; node++) children[parent[node]].push(node);
  const enter: number[] = [];
  const exit: number[] = [];
  let order = 0;
  const todo = [0];
  while (todo.length) {
    const node = todo.pop()!;
    if (node < 0) exit[~node] = order;
    else {
      enter[node] = order++;
      todo.push(~node);
      for (const child of children[node]) todo.push(child);
    }
  }
  return (through: number, target: number) => enter[through] <= enter[target] && enter[target] < exit[through];
}

export function timeoutMs(node: FlowNode): number {
  const seconds = node.timeout_s ?? 900;
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(2_147_483_647, Math.ceil(seconds * 1000)) : 900_000;
}

export class Execution {
  readonly nodes: Map<string, FlowNode>;
  private readonly incoming = new Map<string, FlowEdge[]>();
  private readonly outgoing = new Map<string, FlowEdge[]>();
  private readonly latest = new Map<string, StoredStep>();
  private readonly visits = new Map<string, Map<number, StoredStep>>();
  private readonly children = new Map<StoredStep, Set<StoredStep>>();
  private readonly eventOrder = new Map<StoredStep, number>();
  private readonly ancestorChecks = new Map<StoredStep, Map<StoredStep, boolean | undefined>>();
  private readonly backEdges = new Map<FlowEdge, boolean>();
  private legacy = false;

  constructor(
    readonly detail: StoredRunDetail, readonly pending: PendingJoin[], readonly actor: string, readonly ts: string,
    private readonly cwd: string,
    /** Whether a step may go on without asking. Without a command it is an approval. */
    private readonly isTrusted: (flowId: string, node: FlowNode, command?: CommandArgs) => boolean,
  ) {
    const doc = executableDoc(detail.snapshot);
    this.nodes = new Map(doc.nodes.map((node) => [node.id, node]));
    for (const edge of doc.edges) {
      const incoming = this.incoming.get(edge.target) ?? [];
      incoming.push(edge);
      this.incoming.set(edge.target, incoming);
      const outgoing = this.outgoing.get(edge.source) ?? [];
      outgoing.push(edge);
      this.outgoing.set(edge.source, outgoing);
    }
    for (const [index, step] of detail.steps.entries()) this.indexStep(step, index);
    for (const step of detail.steps) this.indexParents(step);
  }

  step(nodeId: string) { return this.latest.get(nodeId); }

  supersededSubmission(nodeId: string, leaseToken: string) {
    const hash = createHash('sha256').update(leaseToken).digest('hex');
    return this.detail.steps.find((step) => step.node_id === nodeId && step.superseded_lease_hash === hash);
  }

  private stepAt(ref: StepRef) {
    return this.visits.get(ref.node_id)?.get(ref.visit);
  }

  private indexStep(step: StoredStep, index: number) {
    const visits = this.visits.get(step.node_id) ?? new Map<number, StoredStep>();
    visits.set(step.visit, step);
    this.visits.set(step.node_id, visits);
    if (step.visit > (this.latest.get(step.node_id)?.visit ?? 0)) this.latest.set(step.node_id, step);
    if (step.from === undefined) this.legacy = true;
    this.eventOrder.set(step, index);
  }

  private indexParents(step: StoredStep) {
    for (const ref of step.from ?? []) {
      const parent = this.stepAt(ref);
      if (!parent) continue;
      const children = this.children.get(parent) ?? new Set<StoredStep>();
      children.add(step);
      this.children.set(parent, children);
    }
  }

  approval(step: StoredStep) {
    return this.detail.approvals.find((approval) => approval.node_id === step.node_id && approval.visit === step.visit);
  }

  context(visit: number): RuleContext {
    return {
      inputs: this.detail.run.inputs,
      steps: Object.fromEntries([...this.latest].map(([id, step]) => [id, { output: step.output, outcome: step.outcome }])),
      run: { id: this.detail.run.id },
      visit,
    };
  }

  event(type: string, step?: StepRef, payload: unknown = null) {
    const { run, events } = this.detail;
    const event: RunEvent = {
      run_id: run.id, seq: (events.at(-1)?.seq ?? 0) + 1, type, node_id: step?.node_id ?? null,
      visit: step?.visit ?? null, actor: this.actor, payload, ts: this.ts,
    };
    events.push(event);
    run.updated_at = this.ts;
    return event;
  }

  change(step: StoredStep, status: StepStatus, type = `step_${status}`, payload: unknown = null) {
    step.error = null;
    delete step.errorText;
    step.status = status;
    step.updated_at = this.ts;
    return this.event(type, step, payload);
  }

  problemText(problem: RunProblem) {
    return runProblemText(problem, this.detail.run.locale ?? 'ko');
  }

  private failureReason(problem: RunProblem) {
    return { reason: this.problemText(problem), ...(typeof problem !== 'string' && { reasonText: problem }) };
  }

  setProblem(step: StoredStep, problem: RunProblem | null) {
    step.error = problem === null ? null : this.problemText(problem);
    if (problem !== null && typeof problem !== 'string') step.errorText = problem;
    else delete step.errorText;
  }

  clearLease(step: StoredStep) {
    step.lease_token = step.lease_until = step.claimed_by = null;
  }

  /** given: what the run begins with, for the steps right after the start. */
  start(given: unknown = null) {
    const { run, events } = this.detail;
    const offset = events.length;
    this.event('run_created');
    const start = [...this.nodes.values()].find((node) => node.kind === 'start')!;
    const step = this.makeStep({ node_id: start.id, visit: 1, from: [] });
    step.output = given;
    this.finish(step);
    if (run.automated) {
      for (const event of events.slice(offset)) event.actorKind = 'automation';
    }
  }

  private makeStep(join: PendingJoin): StoredStep {
    const step: StoredStep = {
      ...join, run_id: this.detail.run.id, status: 'ready', attempt: 0,
      lease_token: null, lease_until: null, claimed_by: null, input: null, output: null,
      outcome: null, error: null, updated_at: this.ts,
    };
    this.indexStep(step, this.detail.steps.length);
    this.indexParents(step);
    this.detail.steps.push(step);
    return step;
  }

  private reachable(todo: string[]) {
    const seen = new Set<string>();
    while (todo.length) {
      const id = todo.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      for (const next of this.outgoing.get(id) ?? []) todo.push(next.target);
    }
    return seen;
  }

  private isBackEdge(edge: FlowEdge): boolean {
    const cached = this.backEdges.get(edge);
    if (cached !== undefined) return cached;
    const backEdge = this.reachable([edge.target]).has(edge.source);
    this.backEdges.set(edge, backEdge);
    return backEdge;
  }

  private pathsWithout(roots: ReadonlySet<string>) {
    const indexes = new Map<string, number>();
    const queue: string[] = [];
    const predecessors: number[][] = [[]];
    const add = (id: string, parent: number) => {
      let vertex = indexes.get(id);
      if (vertex === undefined) {
        vertex = predecessors.length;
        indexes.set(id, vertex);
        queue.push(id);
        predecessors.push([]);
      }
      predecessors[vertex].push(parent);
    };
    for (const root of roots) add(root, 0);
    for (let i = 0; i < queue.length; i++) {
      for (const edge of this.outgoing.get(queue[i]) ?? []) add(edge.target, i + 1);
    }

    // A reachable input cannot bypass a join exactly when that join dominates it.
    let dominates: ReturnType<typeof dominators> | undefined;
    return (input: string, join: string) => {
      const target = indexes.get(input);
      if (target === undefined) return false;
      const through = indexes.get(join);
      if (through === undefined || through > target) return true;
      dominates ??= dominators(predecessors);
      return !dominates(through, target);
    };
  }

  // A missing link is unknown for a run saved before arrivals were recorded.
  private follows(source: StepRef, ancestor: StepRef): boolean | undefined {
    if (sameVisit(source, ancestor)) return true;
    const origin = this.stepAt(source);
    const target = this.stepAt(ancestor);
    if (!origin || !target) return undefined;
    const cache = this.ancestorChecks.get(target) ?? new Map<StoredStep, boolean | undefined>();
    this.ancestorChecks.set(target, cache);
    const todo = [origin];
    const seen = new Set<StoredStep>();
    let missingLink = false;
    while (todo.length) {
      const step = todo.pop()!;
      if (seen.has(step)) continue;
      seen.add(step);
      if (step === target || cache.get(step) === true) {
        cache.set(origin, true);
        return true;
      }
      if (cache.has(step) || step.from === undefined) {
        missingLink ||= cache.get(step) === undefined;
        continue;
      }
      for (const ref of step.from) {
        const parent = this.stepAt(ref);
        if (parent) todo.push(parent);
        else missingLink = true;
      }
    }
    const result = missingLink ? undefined : false;
    cache.set(origin, result);
    return result;
  }

  private supersede(prior: StoredStep, replacement: StepRef) {
    const affected = new Set([prior]);
    const todo = [prior];
    while (todo.length) {
      for (const child of this.children.get(todo.pop()!) ?? []) {
        if (affected.has(child)) continue;
        affected.add(child);
        todo.push(child);
      }
    }
    if (prior.from === undefined) {
      const reachable = this.reachable([prior.node_id]);
      for (const step of this.detail.steps) {
        if (!affected.has(step) && isDone(step.status) && reachable.has(step.node_id) && this.follows(step, prior) === undefined) {
          step.superseded_by = replacement;
        }
      }
    }
    // Keep the event order of affected visits when several branches are invalidated.
    const descendants = [...affected].filter((step) => step !== prior);
    descendants.sort((a, b) => this.eventOrder.get(a)! - this.eventOrder.get(b)!);
    for (const step of descendants) {
      this.supersedeVisit(step, replacement);
    }
    for (let index = this.pending.length - 1; index >= 0; index--) {
      const join = this.pending[index];
      if (!join.from) continue;
      join.from = join.from.filter((source) => !affected.has(this.stepAt(source)!));
      if (!join.from.length) this.pending.splice(index, 1);
    }
  }

  private supersedeVisit(step: StoredStep, replacement: StepRef) {
    step.superseded_by = replacement;
    if (!isLiveStep(step) || step.status === 'running' || step.status === 'needs_check') return;
    if (step.lease_token) step.superseded_lease_hash = createHash('sha256').update(step.lease_token).digest('hex');
    this.clearLease(step);
    this.change(step, 'superseded', undefined, { replacement });
  }

  private requireLegacyReapprovals(replacement: StepRef) {
    if (!this.legacy) return;
    for (const step of this.latest.values()) {
      const node = this.nodes.get(step.node_id);
      if (node?.kind !== 'task' || node.effects !== 'external') continue;
      if (!isLiveStep(step) && step.status !== 'superseded') continue;
      step.reapproval_after ??= replacement;
      if (step.superseded_by || step.status === 'running' || step.status === 'needs_check') {
        const approval = this.approval(step);
        if (approval) approval.requires_reapproval = true;
      } else this.reapproveExternal(step);
    }
  }

  reapproveExternal(step: StoredStep) {
    const args = this.approval(step)?.args;
    const command = args && typeof args === 'object' ? args : this.commandArgs(this.nodes.get(step.node_id)!, step);
    this.requestApproval(step, { ...command, approval_nonce: randomUUID() }, false, true);
  }

  private ignoreArrival(arrival: StepArrival, target: StepRef, reason: 'late' | 'duplicate', when?: string) {
    this.event('arrival_ignored', target, {
      edge: arrival.edge,
      source: { node_id: arrival.node_id, visit: arrival.visit },
      target: { node_id: target.node_id, visit: target.visit },
      reason,
      ...(when === undefined ? {} : { when }),
    });
  }

  private arrive(edge: FlowEdge, source: StoredStep) {
    const arrival = { node_id: source.node_id, visit: source.visit, edge: edge.id };
    const alreadyArrived = (from?: StepArrival[]) => from?.some((item) => item.edge === edge.id && sameVisit(item, arrival));
    const node = this.nodes.get(edge.target)!;
    const prior = this.latest.get(edge.target);
    const visit = (prior?.visit ?? 0) + 1;
    const pending = this.pending.find((join) => join.node_id === edge.target && join.visit === visit);
    if (pending && node.join !== 'all') return this.ignoreArrival(arrival, pending, 'duplicate', edge.when);
    const guarded = prior?.reapproval_after && this.follows(source, prior.reapproval_after) === true;
    const replay = guarded || (prior?.superseded_by && this.follows(source, prior.superseded_by) === true);
    if (prior) {
      if (alreadyArrived(prior.from)) return this.ignoreArrival(arrival, prior, 'duplicate', edge.when);
      if (isDone(prior.status)) {
        const causal = prior.from === undefined ? undefined : this.follows(source, prior);
        if (causal !== true && !((causal === undefined || edge.when) && this.isBackEdge(edge))) {
          return this.ignoreArrival(arrival, prior, 'late', edge.when);
        }
      } else if (!replay) {
        return this.ignoreArrival(arrival, prior, prior.superseded_by ? 'late' : 'duplicate', edge.when);
      }
    }
    if (pending) {
      if (alreadyArrived(pending.from)) return this.ignoreArrival(arrival, pending, 'duplicate', edge.when);
      (pending.from ??= []).push(arrival);
      return;
    }
    if (visit > (node.max_visits ?? 1)) {
      this.failRun({ source: '{0}: max_visits 초과 ({1})', values: [node.id, visit] }, prior);
      return;
    }
    const next = { node_id: node.id, visit };
    if (prior) {
      if (guarded && !prior.superseded_by && isLiveStep(prior)) this.supersedeVisit(prior, prior.reapproval_after!);
      if (!replay) this.supersede(prior, next);
      this.requireLegacyReapprovals(next);
    }
    this.pending.push({ ...next, from: [arrival] });
  }

  private readyJoins(): PendingJoin[] {
    let roots: Set<string> | undefined;
    let canBypass: ReturnType<Execution['pathsWithout']> | undefined;
    return this.pending.filter((join) => {
      const prior = this.latest.get(join.node_id);
      if (prior?.superseded_by && isLiveStep(prior)) return false;
      const incoming = this.incoming.get(join.node_id) ?? [];
      if (incoming.length < 2 || this.nodes.get(join.node_id)?.join !== 'all') return true;
      const arrived = new Set(join.from?.map(({ node_id }) => node_id));
      const missing = incoming.filter(({ source }) => source !== join.node_id && !arrived.has(source));
      if (!missing.length) return true;
      if (!roots) {
        roots = new Set(this.pending.map(({ node_id }) => node_id));
        for (const step of this.detail.steps) if (isLiveStep(step) && !step.superseded_by) roots.add(step.node_id);
      }
      if (missing.some(({ source }) => roots!.has(source))) return false;
      canBypass ??= this.pathsWithout(roots);
      return missing.every(({ source }) => !canBypass!(source, join.node_id));
    });
  }

  private route(step: StoredStep) {
    const node = this.nodes.get(step.node_id)!;
    let edges = this.outgoing.get(step.node_id) ?? [];
    if (node.kind === 'decision' || node.kind === 'approval') {
      edges = edges.filter(({ when }) => when === step.outcome);
      if (!edges.length) {
        this.failRun({ source: '{0}: 결과 "{1}"에 연결된 선이 없습니다.', values: [node.id, String(step.outcome)] }, step);
        return;
      }
    }
    for (const edge of edges) {
      if (!isActive(this.detail)) break;
      this.arrive(edge, step);
    }
  }

  private completeStep(step: StoredStep, outcome: string | null, rejected: boolean) {
    step.outcome = outcome;
    this.clearLease(step);
    this.change(step, rejected ? 'rejected' : 'done', undefined, { outcome });
    this.route(step);
  }

  finish(step: StoredStep, outcome: string | null = null, rejected = false) {
    this.completeStep(step, outcome, rejected);
    this.progress();
  }

  progress() {
    // Register the whole batch before running immediate branches, so siblings count as active inputs.
    while (isActive(this.detail)) {
      const ready = this.readyJoins();
      if (!ready.length) break;
      const rows = ready.map((join) => {
        this.pending.splice(this.pending.indexOf(join), 1);
        return this.makeStep(join);
      });
      for (const step of rows) {
        if (!isActive(this.detail)) return;
        if (step.status !== 'ready') continue;
        const node = this.nodes.get(step.node_id)!;
        const context = this.context(step.visit);
        step.input = { inputs: context.inputs, steps: context.steps };
        try {
          if (node.kind === 'end' || node.kind === 'gate') {
            // What the user wrote on the board is this step's result.
            if (node.answer !== undefined) step.output = { title: node.title, answer: node.answer, ...(node.files?.length && { files: node.files }) };
            this.completeStep(step, null, false);
          }
          else if (node.kind === 'decision' && node.rule) this.completeStep(step, evalRule(node.rule, context, 'ko'), false);
          else if (node.kind === 'approval') {
            const trusted = this.isTrusted(this.detail.run.flow_id, node);
            this.requestApproval(step, Object.fromEntries((node.show ?? []).map((path) => [path, getPath(context, path) ?? null])), trusted);
            if (trusted) this.completeStep(step, 'approved', false);
          } else if (node.kind === 'task') {
            this.requestCommandApproval(node, step);
          } else this.change(step, 'ready');
        } catch (error) {
          this.failStep(step, executionProblem(error));
        }
      }
    }
    this.settle();
  }

  commandArgs(node: FlowNode, step: StoredStep, previous?: CommandInvocation): CommandArgs {
    if (!isFolder(this.cwd)) throw new Error(goneFolder(this.cwd));
    if (previous?.cwd === this.cwd) return inspectCommand(previous);
    const args = node.run!.map((arg) => renderTemplate(arg, this.context(step.visit), 'ko'));
    if (!args[0] || args.some((arg) => arg.includes('\0'))) throw new Error('작업 명령의 argv가 올바르지 않습니다.');
    const [command, ...rest] = args;
    return inspectCommand({ argv: [resolveExecutable(command, this.cwd), ...rest], cwd: this.cwd });
  }

  requestCommandApproval(node: FlowNode, step: StoredStep) {
    const args = this.commandArgs(node, step);
    const previous = this.visits.get(step.node_id)?.get(step.visit - 1);
    const reapproval = node.effects === 'external' && previous?.reapproval_after !== undefined;
    this.requestApproval(step, args, !reapproval && this.isTrusted(this.detail.run.flow_id, node, args), reapproval);
  }

  requestApproval(step: StoredStep, args: unknown, trusted = false, requiresReapproval = false) {
    const approval: Approval = {
      run_id: step.run_id, node_id: step.node_id, visit: step.visit, args,
      args_hash: createHash('sha256').update(JSON.stringify(args)).digest('hex'),
      status: 'pending', decided_by: null, decided_at: null,
    };
    const previous = this.approval(step);
    if (requiresReapproval) approval.requires_reapproval = true;
    const current = previous ? Object.assign(previous, { trusted: undefined, requires_reapproval: undefined }, approval) : approval;
    if (!previous) this.detail.approvals.push(current);
    if (trusted) this.approveTrusted(step, current);
    else {
      step.outcome = null;
      this.change(step, 'waiting_approval', 'approval_requested', { args_hash: approval.args_hash });
    }
  }

  approveTrusted(step: StoredStep, approval: Approval) {
    approval.status = 'approved';
    approval.trusted = true;
    approval.decided_at = this.ts;
    step.outcome = 'approved';
    this.change(step, 'approved', 'approval_trusted', { args_hash: approval.args_hash });
  }

  failStep(step: StoredStep, problem: RunProblem) {
    this.clearLease(step);
    this.change(step, 'failed', 'step_failed', this.failureReason(problem));
    this.failRun(problem, step);
  }

  skipQueued() {
    for (const step of this.detail.steps) {
      if (step.status === 'ready' || step.status === 'claimed' || step.status === 'waiting_approval' || step.status === 'approved') {
        this.clearLease(step);
        this.change(step, 'skipped');
      }
    }
    this.pending.length = 0;
  }

  failRun(problem: RunProblem, step?: StoredStep) {
    this.skipQueued();
    if (step) this.setProblem(step, problem);
    this.detail.run.status = 'failed';
    this.event('run_failed', step, this.failureReason(problem));
  }

  settle() {
    if (!isActive(this.detail)) return;
    const { run, steps } = this.detail;
    const previous = run.status;
    if (steps.some((step) => runnable.has(step.status))) run.status = 'running';
    else if (steps.some((step) => blocked.has(step.status))) run.status = 'waiting';
    else if (!this.pending.length && steps.some((step) => step.status === 'done' && this.nodes.get(step.node_id)?.kind === 'end')) {
      run.status = 'completed';
    } else {
      if (this.pending.length) {
        this.event('join_deadlock', undefined, { pending: this.pending.map(({ node_id, visit }) => ({ node_id, visit })) });
        this.failRun({ source: '대기 중인 합류를 진행할 수 없습니다.' });
        return;
      }
      this.failRun({ source: '진행할 수 있는 단계가 없거나 끝 노드에 도달하지 못했습니다.' });
      return;
    }
    if (run.status !== previous) this.event(`run_${run.status}`);
  }
}
