import { requestLocale, withLocale } from './language.ts';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Proxy } from './models.ts';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tr, briefDeck, CARD_RATIOS, filesIn, isWorkSpec, isPictureFile, type StepFile, carried, deckIn, deckText, gathered, isDrawn, itemsOf, lint, MOST_CARDS, MOST_ITEMS, newId, validateProblems, type DrawSpec, type ListItem, type AgentName, type FlowDoc, type FlowNode, type JsonSchema,
  type Approval, type AutomationMessage, type CommandArgs, type Run, type RunDetail, type StepDoing, type StepPacket, type StepStatus, type StepVisit } from '@aflow/core';
import { createAdapter, isAutomatic, type AgentExecutables, type AutomaticAgent } from './adapters/index.ts';
import { commandFrom, commandHash, inspectCommand, isFolder, invocationFrom } from './commands.ts';
import { ApiError, errorMessage } from './errors.ts';
import { Execution, isActive, timeoutMs } from './execution.ts';
import { runProcess, type ProcessResult } from './process.ts';
import { executionProblem, processProblem, RunProblemError, runProblemText, type RunProblem } from './run-language.ts';
import { FileStore } from './files.ts';
import { inOther } from './output-language.ts';
import { EngineOff, fileType, paintersFor, pictureType, type Painters } from './images.ts';
import type { SkillCatalog } from './skills.ts';
import type { Effect, Store, StoredRunDetail, StoredStep, Verdict } from './store.ts';

interface RunnerOptions {
  now?: () => number;
  cwd?: string;
  executables?: AgentExecutables;
  proxyUrl?: Proxy;
  skills?: SkillCatalog;
  /** Where the pictures of a run are kept. Without it cards come without pictures. */
  imagesDir?: string;
  /** What people put on the boards. */
  files?: FileStore;
  painters?: Painters;
  /** The model that hands a description to the image tool, where it is offered. */
  smallModel?: () => string | undefined;
  /** The folder on this Mac a board is linked to. Its steps and commands work there. */
  folderOf?: (flowId: string) => string | undefined;
  /** Whether a step of this run was allowed beforehand. Without a command it is an approval. */
  passes?: (run: Run, snapshot: FlowDoc, node: FlowNode, command?: CommandArgs) => boolean;
  /** Whether no step of this run may begin yet. go() tells when it may. */
  held?: (runId: string) => boolean;
  onChange?: (run: RunDetail) => void;
  onDoing?: (flowId: string, step: { run_id: string; node_id: string; visit: number; doing: StepDoing }) => void;
}

interface Submission {
  lease_token: string;
  submission_id: string;
  output?: unknown;
  outcome?: string;
  error?: string;
}

interface Claim {
  packet: StepPacket | null;
  status?: RunDetail['run']['status'];
  waiting?: { node_id: string; status: StepStatus; reason?: string }[];
}

/** agents: whose steps begin by themselves, from the start. given: what the run begins with. record: saved together with the run, before its first step. run: it was made elsewhere, and is run here under the same name. */
export interface RunStart { locale?: Run['locale']; automated?: boolean; agents?: AgentName[]; given?: unknown; record?: (run: Run) => void; run?: Run }

interface Task extends CommandArgs {
  step: StoredStep;
  timeout: number;
  effect?: Effect;
}

const MOST_AGENTS = 3, MOST_SIDE_BY_SIDE = 6, MOST_PICTURES = 4, MOST_BRIEF = 12_000, MOST_STEP_FILES = 40, MOST_REFS = 6;

interface Job {
  controller: AbortController;
  done: Promise<void>;
}

function schemaFor(node: FlowNode): JsonSchema | null {
  if (node.kind === 'agent' && node.makes) return null;
  if (node.kind !== 'decision') return node.output_schema && Object.keys(node.output_schema).length ? node.output_schema : null;
  return { type: 'object', properties: { outcome: { type: 'string', enum: node.outcomes ?? [] } }, required: ['outcome'] };
}

function retryLimit(node: FlowNode) {
  return Math.max(1, node.retry_max ?? 1);
}

const cutOff = { source: 'Anthill이 꺼지면서 멈춘 명령입니다. 어디까지 했는지 확인해 주세요.' };
type AgentResult = Awaited<ReturnType<ReturnType<typeof createAdapter>>> & { errorText?: AutomationMessage };

function agentFailure(errorText: AutomationMessage, locale: Run['locale']): AgentResult {
  return { raw: '', error: runProblemText(errorText, locale ?? 'ko'), errorText };
}

/** One claim, one job: a retry of the same visit gets a key of its own. */
const agentKey = (lease: string) => 'agent:' + lease;

function taskKey(step: StepVisit) {
  return `task:${step.node_id}:${step.visit}`;
}

function effectFor<Status extends Exclude<Effect['status'], 'released'>>(
  step: StepVisit, status: Status, ts: string, result: unknown = null,
): Effect & { status: Status } {
  return {
    key: `${step.run_id}:${step.node_id}:${step.visit}`, run_id: step.run_id, node_id: step.node_id, visit: step.visit,
    status, result_json: result === null ? null : JSON.stringify(result), ts,
  };
}

/** What came in, as if this had been the only value picked. */
function onlyPicked({ inputs, picked_in }: Pick<StepPacket, 'inputs' | 'picked_in'>, value: string) {
  const steps = inputs.steps as Record<string, object>, id = picked_in!.id;
  return { ...inputs, steps: { ...steps, [id]: { ...steps[id], output: { title: picked_in!.title, answer: value } } } };
}

export class Runner {
  private readonly now: () => number;
  private readonly cwd: string;
  private readonly auto = new Map<string, Set<AutomaticAgent>>();
  private readonly scheduled = new Set<string>();
  private readonly jobs = new Map<string, Map<string, Job>>();
  /** By lease, so what an earlier try was doing never shows on the next one. */
  private readonly doing = new Map<string, StepDoing>();
  private closing = false;

  constructor(private readonly store: Store, private readonly options: RunnerOptions = {}) {
    this.now = options.now ?? Date.now;
    this.cwd = resolve(options.cwd ?? process.cwd());
  }

  workplace(flowId: string) { return this.options.folderOf?.(flowId) ?? this.cwd; }

  private publicRun(detail: StoredRunDetail): RunDetail {
    return { ...detail, steps: detail.steps.map(({
      lease_token, superseded_by, superseded_lease_hash, reapproval_after, ...step
    }) => {
      const doing = step.status === 'claimed' && lease_token ? this.doing.get(lease_token) : undefined;
      return doing ? { ...step, doing } : step;
    }) };
  }

  get(id: string): RunDetail { return this.publicRun(this.storedRun(id)); }

  /** A command allowed for good still asks again in a run where somebody passed a check without a key. */
  private trustIn = (detail: StoredRunDetail) => (flowId: string, node: FlowNode, command?: CommandArgs) =>
    this.options.passes?.(detail.run, detail.snapshot, node, command) || !!command && node.effects !== 'external' && this.store.isTrusted(flowId, node.id, commandHash(command)) &&
      !detail.events.some((event) => event.type === 'approval_decided' && (event.payload as { keyless?: boolean } | null)?.keyless);

  private storedRun(id: string): StoredRunDetail {
    const run = this.store.run(id);
    if (!run) throw new ApiError(404, '실행을 찾을 수 없습니다.');
    return run;
  }

  /** Throws what would keep it from running. */
  check(snapshot: FlowDoc, locale = requestLocale()) {
    if (snapshot.flow.mode === 'concept') throw new ApiError(409, '실행할 수 없는 보드입니다.');
    const checks = lint(snapshot, locale);
    if (!checks.ok) throw new ApiError(400, '플로우 검사에 오류가 있습니다.', { issues: checks.issues });
  }

  create(snapshot: FlowDoc, inputs: Record<string, unknown>, actor: string, expectedRev?: number, { agents, given, record, run, automated = run?.automated, locale = run?.locale ?? requestLocale() }: RunStart = {}): RunDetail {
    if (expectedRev !== undefined && snapshot.flow.rev !== expectedRev)
      throw new ApiError(409, '보드가 변경됐습니다. 최신 내용을 확인한 뒤 실행하세요.');
    this.check(snapshot, locale);
    const ts = new Date(this.now()).toISOString();
    const detail: StoredRunDetail = {
      run: {
        id: run?.id ?? newId('r'), flow_id: snapshot.flow.id, flow_rev: snapshot.flow.rev, status: 'running', inputs, locale, ...(automated && { automated: true }),
        created_by: actor, created_at: run?.created_at ?? ts, updated_at: ts,
      },
      snapshot, steps: [], approvals: [], events: [],
    };
    const automatic = agents?.filter(isAutomatic) ?? [];
    this.store.transaction(() => {
      if (record) { this.store.saveRun(detail, [], 0); record(detail.run); }
      const execution = new Execution(detail, [], actor, ts, this.workplace(detail.run.flow_id), this.trustIn(detail));
      execution.start(given);
      this.store.saveRun(detail, execution.pending, 0);
      if (automatic.length) this.store.saveAuto(detail.run.id, automatic);
    });
    if (automatic.length) this.auto.set(detail.run.id, new Set(automatic));
    this.changed(detail);
    return this.publicRun(detail);
  }

  private change<T>(id: string, actor: string, transition: (execution: Execution) => T) {
    const { value, detail, changed } = this.store.transaction(() => {
      const detail = this.storedRun(id);
      const offset = detail.events.length;
      const execution = new Execution(detail, this.store.pendingJoins(id), actor, new Date(this.now()).toISOString(),
        this.workplace(detail.run.flow_id), this.trustIn(detail));
      const value = transition(execution);
      const changed = detail.events.length !== offset;
      if (changed) this.store.saveRun(detail, execution.pending, offset);
      return { value, detail, changed };
    });
    if (changed) this.changed(detail);
    return { value, detail };
  }

  private changed(detail: StoredRunDetail) {
    if (isActive(detail)) {
      const jobs = this.jobs.get(detail.run.id);
      for (const step of detail.steps) {
        if (step.status === 'running' && (step.superseded_by || step.reapproval_after)) {
          jobs?.get(taskKey(step))?.controller.abort();
        }
      }
      this.wake(detail.run.id);
    }
    else this.stop(detail.run.id);
    if (this.options.onChange) {
      const snapshot = this.publicRun(detail);
      queueMicrotask(() => this.options.onChange?.(snapshot));
    }
  }

  private requireActive(detail: RunDetail) {
    if (!isActive(detail)) throw new ApiError(409, '이미 끝난 실행입니다.');
  }

  /** An agent this server started ends by its own time limit. After a restart nobody is left to end it. */
  private reclaim(execution: Execution, restarted = false) {
    const jobs = this.jobs.get(execution.detail.run.id);
    for (const step of execution.detail.steps) {
      if (step.status !== 'claimed' || jobs?.has(agentKey(step.lease_token!))) continue;
      const cut = restarted && step.claimed_by === 'auto';
      if (cut && step.cut) {
        // Begun over and over it would only cost, and nobody may be there to see it.
        execution.failStep(step, { source: '서버가 다시 켜지면서 이 단계가 두 번 끊겼습니다. 보드를 다시 실행해 주세요.' });
        return;
      }
      if (cut || Date.parse(step.lease_until!) <= Date.parse(execution.ts)) {
        if (cut) step.cut = true;
        execution.clearLease(step);
        execution.change(step, 'ready', 'step_lease_expired');
      }
    }
  }

  /** An agent from outside may take a step and never come back. Its time is looked at now and then. */
  tend(id: string) {
    const jobs = this.jobs.get(id), late = this.store.run(id)?.steps.some(({ status, lease_token, lease_until }) =>
      status === 'claimed' && !jobs?.has(agentKey(lease_token!)) && Date.parse(lease_until!) <= this.now());
    if (late && !this.closing) this.change(id, 'system', (execution) => { this.reclaim(execution); execution.settle(); });
  }

  private claim(id: string, actor: string, accepts: (node: FlowNode) => boolean, actorKind?: 'model') {
    return this.change(id, actor, (execution) => {
      const { detail, nodes } = execution;
      if (!isActive(detail) || this.options.held?.(id)) return null;
      this.reclaim(execution);
      const step = detail.steps.find((step) => {
        if (step.status !== 'ready') return false;
        const node = nodes.get(step.node_id)!;
        return (node.kind === 'agent' || (node.kind === 'decision' && !node.rule)) && accepts(node);
      });
      if (!step) {
        execution.settle();
        return null;
      }
      const node = nodes.get(step.node_id)!;
      const leaseToken = randomUUID();
      const leaseUntil = new Date(Date.parse(execution.ts) + timeoutMs(node)).toISOString();
      const ctx = execution.context(step.visit);
      const inputs = { inputs: ctx.inputs, steps: ctx.steps };
      step.input = inputs;
      step.lease_token = leaseToken;
      step.lease_until = leaseUntil;
      step.claimed_by = actor;
      const claimed = execution.change(step, 'claimed', 'step_claimed', { lease_until: leaseUntil });
      if (actorKind) claimed.actorKind = actorKind;
      execution.settle();
      const { skills, missing } = this.options.skills?.resolve(node.skills ?? [], node.agent) ?? { skills: [], missing: node.skills ?? [] };
      // A whole request written on the board goes to the engine as it stands. Told again by a model, it would lose its detail.
      const into = execution.detail.snapshot.edges.filter((edge) => edge.target === node.id).map((edge) => nodes.get(edge.source)!), told = into.filter((from) => !(from?.files?.length && !from.answer?.trim())), pieces = told.length > 0 && told.every((from) => from?.part && from.answer !== undefined);
      const whole = node.kind === 'agent' && node.makes?.kind === 'images' && !node.body.trim() && pieces ? told.map((from) => from.answer!.trim()).join('\n\n') : '', brief = whole.length <= MOST_BRIEF ? whole : '';
      // What a step works on is the list the steps right before it made. A gate only passes on what came in.
      const before = (at: string, seen = new Set<string>()): string[] => execution.detail.snapshot.edges.filter((edge) => edge.target === at && !seen.has(edge.source)).flatMap((edge) => { seen.add(edge.source); return nodes.get(edge.source)?.kind === 'gate' && nodes.get(edge.source)?.answer === undefined ? before(edge.source, seen) : [edge.source]; });
      // Values a person picked to be done one by one are the list, whatever else comes in.
      const chosen = (at: string) => { const id = before(at).find((one) => { const control = nodes.get(one)?.control; return control?.kind === 'pick' && control.each; }); return id && ctx.steps[id] ? { id, title: nodes.get(id)!.title } : undefined; };
      const listed = (at: string) => { const from = before(at), chosen = from.filter((id) => { const control = nodes.get(id)?.control; return control?.kind === 'pick' && control.each; }); return chosen.length ? chosen : from; };
      const items = node.kind === 'agent' && node.each && isAutomatic(node.agent) ? listed(node.id).map((from) => itemsOf(ctx.steps[from]?.output, execution.detail.run.locale)).sort((a, b) => b.length - a.length)[0] ?? [] : undefined;
      const files = this.filesFor(execution, node);
      const packet: StepPacket = {
        locale: execution.detail.run.locale ?? 'ko',
        ...(this.byItself(execution.detail.run) && { automated: true }),
        run_id: id, node_id: node.id, visit: step.visit, lease_token: leaseToken, lease_until: leaseUntil,
        kind: node.kind, title: node.title, instructions: node.body, ...(items && { items, ...(items.length && chosen(node.id) && { picked_in: chosen(node.id) }) }), ...(files.length && { files }),
        // A table, a page or a set of files is handed on whole, not as the short words a reader sees.
        inputs: { ...inputs, steps: Object.fromEntries(Object.entries(ctx.steps).map(([key, step]) => [key, { ...step, output: carried(step.output, undefined, execution.detail.run.locale) }])) },
        ...(brief && { brief }),
        ...(execution.detail.snapshot.flow.goal?.trim() && { goal: execution.detail.snapshot.flow.goal.trim() }),
        names: Object.fromEntries(Object.keys(ctx.steps).flatMap((key) => { const from = execution.nodes.get(key); return from && from.kind !== 'start' ? [[key, from.title]] : []; })),
        ...(node.inputs?.length || node.outputs?.length
          ? { ports: { inputs: node.inputs ?? [], outputs: node.outputs ?? [] } }
          : {}),
        output_schema: schemaFor(node), ...(node.kind === 'agent' && node.makes && { makes: this.shaped(execution, node) }), tools_allow: node.tools_allow ?? [], tools_deny: node.tools_deny ?? [],
        model: node.model, effort: node.effort, skills,
        ...(missing.length ? { missing_skills: missing } : {}),
        submit_hint: `/api/runs/${encodeURIComponent(id)}/steps/${encodeURIComponent(node.id)}/submit`,
      };
      return { packet, node };
    });
  }

  /** The files a step gets: its own, and those of the steps before it, the nearest first. Pictures a step drew go only to the one right after it. */
  private filesFor(execution: Execution, node: FlowNode): StepFile[] {
    const { store, imagesDir } = { store: this.options.files, imagesDir: this.options.imagesDir }, { snapshot, run } = execution.detail, out: StepFile[] = [], have = new Set<string>(), seen = new Set([node.id]);
    const add = (from: FlowNode, output: unknown, near: boolean) => {
      if (store) for (const file of filesIn(output)) if (!have.has(file.id)) { have.add(file.id); out.push({ ...file, from: from.title, near, path: store.path(file.id) }); }
      if (near && imagesDir) deckIn(output)?.items.forEach((card, i) => card.image && out.push({ name: (i + 1) + '. ' + (card.title || from.title), type: pictureType(card.image), size: 0, reads: 'picture', from: from.title, near, path: join(imagesDir, run.id, card.image) }));
    };
    add(node, node, true);
    for (let level = [node.id], near = true; level.length && out.length < MOST_STEP_FILES; near = false) {
      const next: string[] = [];
      // A point where ways meet, or a person's look at a result, only passes on what came in.
      for (const at of level) for (const edge of snapshot.edges) {
        if (edge.target !== at || seen.has(edge.source)) continue;
        seen.add(edge.source);
        const from = execution.nodes.get(edge.source), output = execution.step(edge.source)?.output;
        if (!from) continue;
        if ((from.kind === 'gate' && from.answer === undefined || from.kind === 'approval' || from.kind === 'decision') && !filesIn(output).length) { level.push(from.id); continue; }
        add(from, output, near);
        next.push(from.id);
      }
      level = next;
    }
    return out.slice(0, MOST_STEP_FILES);
  }

  /** A shape picked on the board on the way to this step is the shape it draws. */
  private shaped(execution: Execution, node: FlowNode) {
    const { makes } = node;
    if (!makes || isWorkSpec(makes)) return makes;
    const seen = new Set([node.id]);
    for (const at of seen) for (const edge of execution.detail.snapshot.edges) {
      if (edge.target !== at || seen.has(edge.source)) continue;
      seen.add(edge.source);
      const control = execution.nodes.get(edge.source)?.control, ratio = control?.kind === 'pick' && control.picked.length === 1 ? CARD_RATIOS.find((one) => one === control.options[control.picked[0]]?.name) : undefined;
      if (ratio) return { ...makes, ratio };
    }
    return makes;
  }

  /** What can be read from the files of a step. One that is gone is named, so the step can say so. */
  private async opened(files?: StepFile[], locale: Run['locale'] = 'ko'): Promise<StepFile[] | undefined> {
    return files && Promise.all(files.map(async (file) => {
      if (!file.id) return { ...file, pictures: file.type.startsWith('image/') ? [file.path] : [] };
      try { return { ...file, ...await this.options.files!.read(file.id, file.name, locale) }; } catch { return { ...file, reads: 'none' as const, note: tr(locale ?? 'ko', '파일을 찾지 못했습니다.') }; }
    }));
  }

  next(id: string, actor: string, agent?: AgentName): Claim {
    const { value, detail } = this.claim(id, actor, (node) => !agent || node.agent === agent || node.agent === 'manual');
    if (value) return { packet: value.packet };
    return {
      packet: null, status: detail.run.status,
      waiting: isActive(detail) ? detail.steps.filter((step) =>
        ['ready', 'claimed', 'waiting_approval', 'needs_check', 'approved', 'running'].includes(step.status),
      ).map(({ node_id, status }) => ({
        node_id, status, reason: status === 'waiting_approval' ? tr(requestLocale(), '사람 승인 대기') : undefined,
      })) : [],
    };
  }

  /** One that began before runs had a language is known by its automation. */
  private byItself({ id, automated, locale }: Run) { return !!automated || !locale && !!this.store.automations.ofRun(id); }

  submit(id: string, nodeId: string, actor: string, submission: Submission, automatic = false): Verdict & { run: RunDetail } {
    return this.recordSubmission(id, nodeId, actor, submission, automatic);
  }

  private recordSubmission(id: string, nodeId: string, actor: string, submission: Submission, automatic: boolean, systemError?: AutomationMessage): Verdict & { run: RunDetail } {
    const { value, detail } = this.change(id, actor, (execution): Verdict | null => {
      const superseded = execution.supersededSubmission(nodeId, submission.lease_token);
      if (superseded) {
        execution.event('step_superseded_submit', superseded);
        return null;
      }
      const replay = this.store.submission(id, nodeId, submission.submission_id);
      if (replay) {
        if (replay.lease_token !== submission.lease_token) throw new ApiError(409, '임대 토큰이 일치하지 않습니다.');
        const { lease_token, ...verdict } = replay;
        return verdict;
      }
      this.requireActive(execution.detail);
      const step = execution.step(nodeId);
      if (!step || step.status !== 'claimed' || step.lease_token !== submission.lease_token ||
          (!automatic && Date.parse(step.lease_until!) <= Date.parse(execution.ts))) {
        throw new ApiError(409, '임대가 만료되었거나 토큰이 일치하지 않습니다.');
      }
      const node = execution.nodes.get(nodeId)!;
      let verdict: Verdict = { accepted: true };
      if (submission.error !== undefined) {
        step.attempt++;
        const error = submission.error.replaceAll(submission.lease_token, tr(execution.detail.run.locale ?? 'ko', '[임대 토큰 삭제]'));
        // Only internal callers can pass a structured error. A redacted token must not reappear in its arguments.
        const problem = systemError && error === submission.error && !JSON.stringify(systemError).includes(submission.lease_token) ? systemError : error;
        execution.event('step_submitted', step, { error, ...(typeof problem !== 'string' && { errorText: problem }), attempt: step.attempt });
        this.retryOrFail(execution, node, step, problem);
      } else {
        const containsToken = JSON.stringify([submission.output, submission.outcome]).includes(submission.lease_token);
        const value = node.kind === 'decision' ? { outcome: submission.outcome } : submission.output;
        // What runs here by itself was held to its language before it came this far. Other agents are held to it here.
        const foreign = !automatic && node.kind === 'agent' && !schemaFor(node) && this.byItself(execution.detail.run) && inOther(value, execution.detail.run.locale ?? 'ko');
        const problems = containsToken ? [{ source: '제출 결과에 임대 토큰을 포함할 수 없습니다.' }]
          : foreign ? [{ source: '결과물 언어가 자동화에서 정한 언어와 다릅니다.' }]
          : validateProblems(schemaFor(node), value);
        if (problems.length) {
          const reasonText = problems.length === 1 ? problems[0] :
            { source: problems.map((_, index) => '{' + index + '}').join('; '), values: problems };
          const reason = runProblemText(reasonText, execution.detail.run.locale ?? (containsToken || foreign ? 'ko' : 'en'));
          verdict = { accepted: false, reason };
          execution.event('step_rejected', step, { reason, reasonText });
        } else {
          step.attempt++;
          step.output = submission.output ?? null;
          execution.event('step_submitted', step, { attempt: step.attempt });
          execution.finish(step, node.kind === 'decision' ? submission.outcome! : null);
        }
      }
      this.store.saveSubmission(id, nodeId, submission.submission_id, submission.lease_token, verdict);
      return verdict;
    });
    if (!value) throw new ApiError(409, '대체된 단계에는 결과를 제출할 수 없습니다.');
    return { ...value, run: this.publicRun(detail) };
  }

  private retryOrFail(execution: Execution, node: FlowNode, step: StoredStep, problem: RunProblem) {
    execution.clearLease(step);
    if (step.attempt >= retryLimit(node)) execution.failStep(step, problem);
    else {
      const status = node.kind === 'task' ? 'approved' : 'ready';
      const reason = execution.problemText(problem);
      execution.change(step, status, 'step_retry', { reason, ...(typeof problem !== 'string' && { reasonText: problem }), attempt: step.attempt });
      execution.setProblem(step, problem);
      execution.settle();
    }
  }

  /** Whether deciding on this step lets a command run on this computer. */
  isCommand(id: string, nodeId: string) { return this.get(id).snapshot.nodes.find((node) => node.id === nodeId)?.kind === 'task'; }

  decide(id: string, nodeId: string, actor: string, decision: 'approved' | 'rejected', argsHash: string, visit: number, alwaysAllow = false, note?: string, keyless = false) {
    const { value, detail } = this.change(id, actor, (execution) => {
      this.requireActive(execution.detail);
      const step = execution.step(nodeId);
      const approval = step && execution.approval(step);
      if (!step || step.status !== 'waiting_approval' || approval?.status !== 'pending') throw new ApiError(409, '결정할 승인이 없습니다.');
      if (approval.visit !== visit || approval.args_hash !== argsHash) {
        throw new ApiError(409, '승인 방문 또는 인자 해시가 일치하지 않습니다.');
      }
      const node = execution.nodes.get(nodeId)!;
      if (alwaysAllow && (decision !== 'approved' || node.kind !== 'task' || node.effects === 'external')) {
        throw new ApiError(400, '외부 작업이 아닌 명령을 승인할 때만 항상 허용할 수 있습니다.');
      }
      const command = node.kind === 'task' && decision === 'approved' ? this.checkCommand(execution, node, step, approval) : undefined;
      if (node.kind === 'task' && decision === 'approved' && !command) return false;
      if (alwaysAllow && command) {
        this.store.trust({
          ...command, flow_id: execution.detail.run.flow_id, node_id: nodeId, command_hash: commandHash(command),
        });
      }
      approval.status = decision;
      approval.decided_by = actor;
      approval.decided_at = execution.ts;
      execution.event('approval_decided', step, { decision, args_hash: argsHash, ...(alwaysAllow ? { always_allow: true } : {}), ...(keyless && { keyless }) });
      if (node.kind === 'task') {
        step.outcome = decision;
        if (decision === 'approved') {
          delete step.reapproval_after;
          execution.change(step, 'approved');
          execution.settle();
        } else {
          execution.change(step, 'rejected');
          execution.failRun({ source: '명령 승인이 거절되었습니다.' }, step);
        }
      } else {
        // What the person said while deciding is this step's result, so the next step can act on it.
        if (note?.trim()) step.output = { title: node.title, answer: note.trim() };
        execution.finish(step, decision, decision === 'rejected');
      }
      return true;
    });
    if (!value) throw new ApiError(409, '명령 승인 대상이 바뀌었거나 확인할 수 없습니다. 현재 승인 정보를 다시 확인해 주세요.');
    return this.publicRun(detail);
  }

  private requireCommandReapproval(execution: Execution, step: StoredStep, args: unknown, problem: RunProblem) {
    const pending = execution.approval(step), reason = execution.problemText(problem);
    const errorText = typeof problem === 'string' ? undefined : problem;
    if (pending?.status === 'pending' && pending.requires_reapproval && pending.args === args &&
        step.error === reason && isDeepStrictEqual(step.errorText, errorText)) return;
    execution.event('command_identity_changed', step, { reason, ...(errorText && { reasonText: errorText }) });
    execution.requestApproval(step, args, false, true);
    execution.setProblem(step, problem);
  }

  private checkCommand(execution: Execution, node: FlowNode, step: StoredStep, approval: Approval): CommandArgs | undefined {
    let current: CommandArgs;
    try {
      current = execution.commandArgs(node, step, invocationFrom(approval.args));
    } catch (error) {
      this.requireCommandReapproval(execution, step, approval.args, executionProblem(error));
      return;
    }
    const previous = commandFrom(approval.args);
    if (previous && commandHash(previous) === commandHash(current)) return current;
    this.requireCommandReapproval(execution, step, current, { source: '명령 승인 대상이 바뀌었습니다. 현재 파일과 작업 디렉터리를 확인해 주세요.' });
  }

  confirm(id: string, nodeId: string, actor: string, result: 'done' | 'failed', visit: number, note?: string) {
    const { detail } = this.change(id, actor, (execution) => {
      const step = execution.step(nodeId);
      if (step?.status !== 'needs_check') throw new ApiError(409, '확인할 단계가 없습니다.');
      if (step.visit !== visit) throw new ApiError(409, '확인할 단계의 방문 번호가 바뀌었습니다.');
      const receipt = { result, note: note ?? null };
      if (execution.nodes.get(nodeId)?.effects === 'external') {
        this.store.saveEffect(effectFor(step, 'done', execution.ts, receipt));
      }
      const active = isActive(execution.detail);
      const failed = note || { source: '사람이 실패로 확인했습니다.' };
      execution.event('effect_confirmed', step, receipt);
      if (step.superseded_by) {
        execution.change(step, 'superseded', undefined, { replacement: step.superseded_by });
        execution.setProblem(step, result === 'failed' ? failed : null);
        execution.progress();
      } else if (!active) {
        execution.change(step, result);
        execution.setProblem(step, result === 'failed' ? failed : null);
      } else if (result === 'done') {
        delete step.reapproval_after;
        execution.finish(step, step.outcome);
      }
      else execution.failStep(step, failed);
    });
    return this.publicRun(detail);
  }

  cancel(id: string, actor: string) {
    const { detail } = this.change(id, actor, (execution) => {
      if (execution.detail.run.status === 'cancelled') return;
      this.requireActive(execution.detail);
      execution.skipQueued();
      execution.detail.run.status = 'cancelled';
      execution.event('run_cancelled');
    });
    return this.publicRun(detail);
  }

  deleteFlow(id: string) {
    const ids = this.store.transaction(() => {
      const ids = this.store.runs(id).map((run) => run.id);
      this.store.deleteFlow(id);
      return ids;
    });
    for (const runId of ids) {
      this.stop(runId);
      if (this.options.imagesDir) void rm(join(this.options.imagesDir, runId), { recursive: true, force: true }).catch(() => {});
    }
  }

  recover() {
    const reserved = new Map<string, Effect[]>();
    for (const effect of this.store.reservedEffects()) {
      const effects = reserved.get(effect.run_id) ?? [];
      effects.push(effect);
      reserved.set(effect.run_id, effects);
    }
    for (const id of new Set([...reserved.keys(), ...this.store.recoverableRunIds()])) {
      this.change(id, 'system', (execution) => {
        for (const effect of reserved.get(id) ?? []) {
          this.store.saveEffect({ ...effect, status: 'unknown', ts: execution.ts });
          const step = execution.detail.steps.find((step) => step.node_id === effect.node_id && step.visit === effect.visit);
          if (step) this.markUnknown(execution, step, { source: '이전 서버에서 시작한 외부 작업의 결과를 확인해야 합니다.' });
        }
        for (const step of execution.detail.steps) {
          if (step.status === 'running') {
            this.markUnknown(execution, step, { source: '이전 서버에서 시작한 작업의 결과를 확인해야 합니다.' });
          }
        }
        if (isActive(execution.detail)) this.reclaim(execution, true);
        execution.progress();
      });
      const agents = this.store.autoOf(id)?.filter(isAutomatic);
      if (agents?.length && isActive(this.storedRun(id))) this.auto.set(id, new Set(agents));
      this.wake(id);
    }
  }

  startAuto(id: string, agents: AgentName[]) {
    this.requireActive(this.get(id));
    const automatic = agents.filter(isAutomatic);
    if (automatic.length) this.auto.set(id, new Set(automatic));
    else this.auto.delete(id);
    this.store.saveAuto(id, automatic);
    this.wake(id);
  }

  go(id: string) { this.wake(id); }
  private wake(id: string) {
    if (this.closing || this.scheduled.has(id)) return;
    this.scheduled.add(id);
    queueMicrotask(() => {
      this.scheduled.delete(id);
      if (this.closing) return;
      try { this.pump(id); } catch (error) { console.error('실행기 작업 오류', error); }
    });
  }

  private pump(id: string) {
    const current = this.store.run(id);
    if (!current || !isActive(current) || this.options.held?.(id)) return;
    const tasks = this.change(id, 'system', (execution) => {
      const tasks: Task[] = [];
      for (const step of execution.detail.steps) {
        if (!isActive(execution.detail)) break;
        const node = execution.nodes.get(step.node_id)!;
        if (node.kind !== 'task' || this.jobs.get(id)?.has(taskKey(step))) continue;
        const external = node.effects === 'external';
        if (step.status !== 'ready' && step.status !== 'waiting_approval' && step.status !== 'approved') continue;
        try {
          if (!execution.approval(step)) execution.requestCommandApproval(node, step);
          const approval = execution.approval(step)!;
          const command = commandFrom(approval.args);
          if (!command || command.cwd !== this.workplace(execution.detail.run.flow_id)) {
            // Legacy approvals must be renewed with a recorded file identity.
            if (!approval.requires_reapproval) this.checkCommand(execution, node, step, approval);
            continue;
          }
          const trusted = this.trustIn(execution.detail)(execution.detail.run.flow_id, node, command);
          if (approval.status === 'pending' && !approval.requires_reapproval && trusted) execution.approveTrusted(step, approval);
          if (approval.trusted && !trusted) {
            execution.requestApproval(step, command);
            continue;
          }
          if (approval.status !== 'approved') continue;
          const effect = external ? effectFor(step, 'reserved', execution.ts) : undefined;
          if (effect) {
            this.store.saveEffect(effect);
            execution.event('effect_reserved', step, { key: effect.key, attempt: step.attempt + 1 });
          }
          execution.change(step, 'running');
          tasks.push({ step, ...command, timeout: timeoutMs(node), effect });
        } catch (error) {
          execution.failStep(step, executionProblem(error));
          break;
        }
      }
      execution.settle();
      return tasks;
    });
    if (!isActive(tasks.detail)) {
      for (const task of tasks.value) this.inspectBeforeLaunch(task);
      return;
    }
    for (const task of tasks.value) {
      this.launch(id, taskKey(task.step), async (signal) => {
        const command = this.inspectBeforeLaunch(task);
        if (!command) return;
        const result = await runProcess([command.identity.executable.realpath, ...command.argv.slice(1)], {
          cwd: command.identity.cwd_realpath, argv0: command.argv[0], timeoutMs: task.timeout, signal,
        });
        this.finishTask(task, result);
      });
    }
    const auto = this.auto.get(id);
    if (!auto?.size) return;
    // Steps that do not wait for each other run side by side, a few at a time.
    while ([...this.jobs.get(id)?.keys() ?? []].filter((key) => key.startsWith('agent:')).length < MOST_AGENTS && this.launchAgent(id, auto));
  }

  private launchAgent(id: string, auto: ReadonlySet<AutomaticAgent>) {
    const { value } = this.claim(id, 'auto', (node) => isAutomatic(node.agent) && auto.has(node.agent), 'model');
    if (!value) return false;
    const { node, packet } = value;
    const agent = node.agent as AutomaticAgent;
    this.launch(id, agentKey(packet.lease_token), signal => withLocale(packet.locale ?? 'ko', async () => {
      const runAgent = createAdapter(agent, this.options.executables?.[agent], this.options.proxyUrl);
      const step = { run_id: id, node_id: packet.node_id, visit: packet.visit }, flowId = this.store.run(id)?.run.flow_id;
      const onDoing = (doing: StepDoing) => {
        if (signal.aborted || !flowId) return;
        this.doing.set(packet.lease_token, doing);
        this.options.onDoing?.(flowId, { ...step, doing });
      };
      if (packet.files) packet.files = await this.opened(packet.files,packet.locale);
      const cwd = flowId ? this.workplace(flowId) : this.cwd;
      const result: AgentResult = await (!isFolder(cwd)
        ? Promise.resolve(agentFailure({ source: '이 보드에 연결한 폴더를 찾을 수 없습니다: {0}', values: [cwd] }, packet.locale))
        : packet.brief ? Promise.resolve({ raw: '', output: { made: briefDeck(packet.title, packet.brief, packet.makes as DrawSpec) } })
        : packet.items ? this.oneByOne(packet, runAgent, cwd, timeoutMs(node), signal, onDoing)
        : runAgent(packet, { cwd, timeoutMs: timeoutMs(node), signal, onDoing }))
        .then(async (result: AgentResult) => isDrawn(packet.makes) && !result.error ? { ...result, output: await this.draw(result.output, packet, packet.makes, signal, onDoing) } : result)
        .catch((error): AgentResult => error instanceof RunProblemError ? agentFailure(error.problem, packet.locale) : { raw: '', error: errorMessage(error) })
        .finally(() => this.doing.delete(packet.lease_token));
      if (signal.aborted) return;
      try {
        this.recordSubmission(id, packet.node_id, agent, {
          lease_token: packet.lease_token, submission_id: randomUUID(), output: result.output,
          outcome: result.outcome, error: result.error,
        }, true, result.errorText);
      } catch (error) {
        if (!(error instanceof ApiError) || ![404, 409].includes(error.status)) throw error;
      }
    }));
    return true;
  }

  /** The same step for every item of a list, several side by side. One that fails is named in the result; the others stand. */
  private async oneByOne({ items: list, ...packet }: StepPacket, runAgent: ReturnType<typeof createAdapter>, cwd: string, timeoutMs: number, signal: AbortSignal, tell: (doing: StepDoing) => void): Promise<AgentResult> {
    const items = list!.slice(0, isDrawn(packet.makes) ? MOST_CARDS : MOST_ITEMS), about: string[] = [];
    if (!items.length) return agentFailure({ source: '앞 단계의 결과에서 나눌 목록을 찾지 못했습니다. 앞 단계가 표나 번호 목록을 내게 하거나, ‘항목마다 따로’를 꺼 주세요.' }, packet.locale);
    const done: { item: ListItem; output?: unknown; error?: string; errorText?: AutomationMessage }[] = items.map((item) => ({ item }));
    const cut: AutomationMessage | undefined = list!.length > items.length
      ? { source: '목록 {0}개 가운데 앞의 {1}개만 했습니다.', values: [list!.length, items.length] } : undefined;
    let next = 0, over = 0, failed = 0;
    // However long the list, the step as a whole ends.
    const until = Date.now() + timeoutMs * 3;
    tell({ phase: 'each', about: ['0 / ' + tr(packet.locale ?? 'ko', '{0}개', items.length)] });
    const worker = async () => {
      // When the first few all fail the reason is not the item, and asking on would only repeat it.
      while (next < items.length && !signal.aborted && !(failed >= 3 && failed === over)) {
        const at = next++, one = done[at];
        for (let tries = 0; tries < 2 && one.output === undefined && !signal.aborted; tries++) {
          const left = until - Date.now();
          if (left < 5000) {
            if (one.error === undefined) {
              one.errorText = { source: '단계의 제한 시간이 지났습니다.' };
              one.error = runProblemText(one.errorText, packet.locale ?? 'ko');
            }
            break;
          }
          const result = await runAgent({ ...packet, ...(packet.picked_in && { inputs: onlyPicked(packet, one.item.text) }), ...(one.item.file && { files: packet.files?.filter((file) => file.id === one.item.file || !items.some((item) => item.file === file.id)) }), item: { ...one.item, at: at + 1, of: items.length } }, { cwd, timeoutMs: Math.min(timeoutMs, left), signal }).catch((error): AgentResult =>
            error instanceof RunProblemError ? agentFailure(error.problem, packet.locale) : { raw: '', error: errorMessage(error) });
          one.error = result.error;
          one.errorText = result.error === undefined ? undefined : result.errorText;
          if (result.error === undefined) one.output = result.output;
        }
        over++; if (one.output === undefined) failed++;
        about.push(over + ' / ' + tr(packet.locale ?? 'ko', '{0}개', items.length) + ' · ' + one.item.title);
        tell({ phase: 'each', about: about.slice(-12) });
      }
    };
    await Promise.all(Array.from({ length: Math.min(MOST_SIDE_BY_SIDE, items.length) }, worker));
    if (done.every((one) => one.output === undefined)) {
      const first = done.find(one => one.error);
      const reason = first?.errorText ?? (first?.error ?? '').slice(0, 300);
      return agentFailure({ source: '{0} {1}', values: [{ source: '항목 {0}개를 하지 못했습니다.', values: [items.length] }, reason] }, packet.locale);
    }
    const decks = done.map((one) => deckIn(one.output)), first = decks.find((deck) => !!deck);
    if (isDrawn(packet.makes) && first) {
      const lost = decks.filter((deck) => !deck).length;
      const mixed = decks.some(deck => deck && deck.locale !== first.locale);
      const locale = (mixed ? undefined : first.locale) ?? packet.locale ?? 'ko';
      const cards = decks.flatMap(deck => deck?.items.map(item => mixed && deck.locale ? { ...item, locale: deck.locale } : item) ?? []);
      return { raw: '', output: { made: { ...first, locale, items: cards.slice(0, MOST_CARDS) }, note: [runProblemText(cut ?? '', locale), lost ? tr(locale, '{0}개 항목은 하지 못했습니다.', lost) : ''].filter(Boolean).join(' ') } };
    }
    return { raw: '', output: gathered(done, cut, packet.locale) };
  }

  /** The pictures for the cards a step wrote. A card whose picture fails stays, in color and type, and the answer says so. */
  private async draw(output: unknown, packet: StepPacket, spec: DrawSpec, signal: AbortSignal, tell: (doing: StepDoing) => void) {
    const deck = deckIn(output)!, dir = this.options.imagesDir, said = (output as { note?: string }).note ?? '';
    const engines = this.options.painters ?? paintersFor(this.options.executables, this.options.proxyUrl, this.options.smallModel);
    // Only Grok makes clips here.
    // A photo handed over by a line is what the picture is made from. One from further back counts only when there is none nearer.
    const seen = (packet.files ?? []).filter((file) => file.pictures?.length && (!file.id || isPictureFile(file))), refs = (seen.some((file) => file.near) ? seen.filter((file) => file.near) : seen).slice(0, MOST_REFS).map((file) => ({ name: file.name, path: file.pictures![0] }));
    const paint = !dir ? undefined : spec.kind === 'video' ? engines.film : spec.engine === 'none' ? undefined : engines[spec.engine];
    const locale = deck.locale ?? packet.locale ?? 'ko';
    if (!paint && spec.kind !== 'cards') throw new RunProblemError({ source: '이미지를 만들 엔진을 골라 주세요.' }, locale);
    if (!paint) return { answer: deckText(deck, said, packet.locale), made: deck };
    const unit = !packet.locale || packet.locale === 'ko' ? (spec.kind === 'video' ? '개' : '장') : '';
    const folder = join(dir!, packet.run_id), todo = deck.items.map((card, i) => ({ card, i })), about: string[] = [];
    // Writing had its own time. Drawing gets as much as its pictures need, a few of them at once.
    const each = spec.kind === 'video' ? 420_000 : 240_000, until = Date.now() + each * (Math.ceil(todo.length / MOST_PICTURES) + 1), written: string[] = [];
    let why: RunProblem = '', kept = false;
    await mkdir(folder, { recursive: true });
    tell({ phase: 'drawing', about: ['0 / ' + deck.items.length + unit] });
    const worker = async () => {
      for (let next = todo.shift(); next; next = todo.shift()) {
        const { card, i } = next;
        for (let attempt = 0; attempt < 2 && !card.image && !signal.aborted; attempt++) try {
          const left = until - Date.now();
          if (left < 5000) throw new RunProblemError({ source: '제한 시간이 지났습니다.' }, locale);
          const bytes = await paint([deck.style, card.scene].filter(Boolean).join('\n'), deck.ratio, { signal, timeoutMs: Math.min(left, each), wordsOver: spec.kind === 'cards', refs });
          const name = [packet.node_id.replace(/[^\w-]/g, '').slice(0, 40), packet.visit, i + 1, randomUUID().slice(0, 8)].join('-') + fileType(bytes);
          written.push(name);
          await writeFile(join(folder, name), bytes);
          card.image = name;
        } catch (error) {
          why = error instanceof RunProblemError ? error.problem : errorMessage(error);
          // What the engine refuses for good is not asked for again.
          if (error instanceof EngineOff) { todo.length = 0; break; }
        }
        about.push(deck.items.filter((item) => item.image).length + ' / ' + deck.items.length + unit + ' · ' + card.title);
        tell({ phase: 'drawing', about: about.slice(-12) });
      }
    };
    try {
      await Promise.all(Array.from({ length: Math.min(MOST_PICTURES, todo.length) }, worker));
      const failed = deck.items.filter((card) => !card.image).length;
      // A card still says something in color and type. A picture that was not made is nothing.
      if (spec.kind !== 'cards') {
        deck.items = deck.items.filter((card) => card.image);
        if (!deck.items.length) throw new RunProblemError({
          source: spec.kind === 'video' ? '영상을 만들지 못했습니다. {0}' : '이미지를 만들지 못했습니다. {0}',
          values: [typeof why === 'string' ? why.slice(0, 300) : why],
        }, locale);
      }
      const missing = tr(locale, spec.kind === 'video' ? '그중 {0}개는 만들지 못했습니다.' : '그중 {0}장은 만들지 못했습니다.', failed) + ' ' + (spec.kind === 'cards' ? tr(locale, '그 자리는 색 배경으로 두었습니다.') + ' ' : '') + '(' + runProblemText(why, locale).slice(0, 160) + ')';
      kept = !signal.aborted;
      return { answer: deckText(deck, [said, failed ? missing : ''].filter(Boolean).join(' '), packet.locale), made: deck };
    } finally {
      // Nobody will ask for the pictures of a step that was stopped or came to nothing.
      if (!kept) await Promise.all(written.map((name) => rm(join(folder, name), { force: true }).catch(() => {})));
    }
  }

  private inspectBeforeLaunch(task: Task): CommandArgs | undefined {
    const id = task.step.run_id;
    if (!this.store.run(id)) return;
    return this.change(id, 'system', (execution) => {
      const step = execution.detail.steps.find(({ node_id, visit }) => node_id === task.step.node_id && visit === task.step.visit);
      if (step?.status !== 'running' || step !== execution.step(task.step.node_id)
          || step.superseded_by || step.reapproval_after || !isActive(execution.detail)) {
        if (task.effect && this.store.isEffectReserved(task.effect.key)) this.releaseEffect(execution, step ?? task.step, task.effect);
        if (step?.status === 'running') {
          if (step.superseded_by) execution.change(step, 'superseded', undefined, { replacement: step.superseded_by });
          else if (step.reapproval_after && isActive(execution.detail)) execution.reapproveExternal(step);
          else execution.change(step, 'skipped');
          execution.progress();
        }
        return;
      }
      let current: CommandArgs | undefined;
      let problem: RunProblem = { source: '실행 직전에 명령 승인 대상이 바뀌었습니다.' };
      try { current = inspectCommand(task); }
      catch (error) { problem = executionProblem(error); }
      if (current && commandHash(current) === commandHash(task)) return current;
      if (task.effect) this.releaseEffect(execution, step, task.effect);
      const previous = execution.approval(step)!;
      this.requireCommandReapproval(execution, step, current ?? previous.args, problem);
      execution.settle();
    }).value;
  }

  private releaseEffect(execution: Execution, step: StoredStep, effect: Effect) {
    this.store.releaseEffect(effect.key, execution.ts);
    execution.event('effect_released', step, { key: effect.key });
  }

  private finishTask(task: Task, result: ProcessResult) {
    const id = task.step.run_id;
    if (!this.store.run(id)) return;
    this.change(id, 'system', (execution) => {
      const step = execution.step(task.step.node_id);
      if (!step || step.visit !== task.step.visit || step.status !== 'running') return;
      step.attempt++;
      const { stdout, stderr, code } = result;
      const error = result.error === undefined ? undefined : processProblem(result.error);
      const output = { stdout, stderr, code };
      const success = code === 0 && !result.error;
      // Closing stops every command. How far one of them came, nobody knows.
      const cut = this.closing && !!result.error;
      if (cut && !result.started && isActive(execution.detail) && !step.superseded_by && !step.reapproval_after) {
        // It never began, so it is begun when the server comes back.
        step.attempt--;
        if (task.effect) this.releaseEffect(execution, step, task.effect);
        execution.change(step, 'approved', 'step_retry', { reason: error === undefined ? undefined : execution.problemText(error),
          ...(error && typeof error !== 'string' && { reasonText: error }), attempt: step.attempt });
        execution.settle();
        return;
      }
      step.output = output;
      if (task.effect) {
        if (result.started && (!success || step.superseded_by || step.reapproval_after)) {
          this.store.saveEffect(effectFor(step, 'unknown', execution.ts, output));
          const problem = step.superseded_by || step.reapproval_after
            ? { source: '재시도 전에 시작된 외부 작업의 실제 결과를 확인해 주세요.' }
            : cut ? cutOff : error ?? (stderr.trim() || { source: '외부 작업이 종료 코드 {0}로 실패했습니다. 실제 결과를 확인해 주세요.', values: [String(code)] });
          this.markUnknown(execution, step, problem);
          execution.settle();
          return;
        }
        if (success) {
          this.store.saveEffect(effectFor(step, 'done', execution.ts, output));
          execution.event('effect_done', step, { key: task.effect.key, code });
        } else {
          this.releaseEffect(execution, step, task.effect);
        }
      }
      if (step.superseded_by) {
        execution.change(step, 'superseded', undefined, { replacement: step.superseded_by });
        execution.setProblem(step, error ?? null);
        execution.progress();
      } else if (!isActive(execution.detail)) {
        execution.change(step, success ? 'done' : 'skipped');
        execution.setProblem(step, error ?? null);
      } else if (step.reapproval_after) {
        execution.reapproveExternal(step);
        execution.progress();
      } else if (success) {
        execution.finish(step, step.outcome);
      } else if (cut) {
        this.markUnknown(execution, step, cutOff);
        execution.settle();
      } else {
        const problem = error ?? (stderr.trim() || { source: '작업 종료 코드: {0}', values: [String(code)] });
        this.retryOrFail(execution, execution.nodes.get(step.node_id)!, step, problem);
      }
    });
  }

  private markUnknown(execution: Execution, step: StoredStep, problem: RunProblem) {
    const external = execution.nodes.get(step.node_id)?.effects === 'external';
    execution.change(step, 'needs_check', external ? 'effect_unknown' : 'step_needs_check',
      { reason: execution.problemText(problem), ...(typeof problem !== 'string' && { reasonText: problem }) });
    execution.setProblem(step, problem);
  }

  private launch(id: string, key: string, work: (signal: AbortSignal) => Promise<void>) {
    const jobs = this.jobs.get(id) ?? new Map<string, Job>();
    const controller = new AbortController();
    // Register the handle before a notification can reenter the runner.
    const done = Promise.resolve().then(() => work(controller.signal)).catch((error) => console.error('백그라운드 실행 오류', error)).finally(() => {
      jobs.delete(key);
      if (!jobs.size) this.jobs.delete(id);
      this.wake(id);
    });
    jobs.set(key, { controller, done });
    this.jobs.set(id, jobs);
  }

  private stop(id: string) {
    if (this.auto.delete(id)) this.store.saveAuto(id);
    for (const job of this.jobs.get(id)?.values() ?? []) job.controller.abort();
  }

  async close() {
    this.closing = true;
    const pending = [];
    for (const jobs of this.jobs.values()) {
      for (const job of jobs.values()) {
        job.controller.abort();
        pending.push(job.done);
      }
    }
    await Promise.all(pending);
  }
}
