import { randomUUID } from 'node:crypto';
import { basename } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { Sure } from './confirm.ts';
import { SERVER, confirmLabel, AGENT_NAMES, automationMessageText, automationLoop, carried, checkedSchedule, executableDoc, filesIn, isAppLocale, isAutomationMessage, isWork, isZone, lastAt, lintIssueText, newId, nextAt, runState, tr, workTitles,
  type Automation, type AutomationMessage, type AutomationDetail, type AutomationSchedule, type AutomationTrigger, type AutomationView, type CommandArgs, type FlowDoc, type FlowNode, type LintIssue, type Run, type RunDetail } from '@aflow/core';
import { allowedNow } from './automation-gates.ts';
import type { AutomationRow, Came, PastRow, WatchedFile } from './automation-store.ts';
import { ApiError, errorMessage, object, text } from './errors.ts';
import { requestLocale } from './language.ts';
import type { Runs } from './runs.ts';
import type { Store } from './store.ts';

/*
 * Boards that start by themselves. Everything that must not happen twice is written down together with the run it starts,
 * so it does not matter when the server goes away or how late it comes back: whatever is due is looked up, never waited for.
 */
export interface AutomationNews { title: string; body: string; bodyText?: AutomationMessage; url: string; tag: string }
interface Options {
  now?: () => number;
  zone?: string;
  serverName?: () => string;
  /** The board as it would run now. Throws what keeps it from running. */
  snapshot: (flowId: string) => FlowDoc;
  changed: () => void;
  /** Called while what it tells of is written down, so it is not to wait or to send at once. */
  tell: (news: AutomationNews) => void;
  /** Nobody needs to hear any more what was told of this one. */
  quiet: (tag: string) => void;
}
/** What was in a folder when it began to be waited for. on: the other Mac it is on. */
interface There { files: Omit<WatchedFile, 'state'>[]; on?: string }
interface Start extends Came { slot: string; due?: number; record?: () => void }

const lintIssues = (error: ApiError): LintIssue[] | undefined =>
  Array.isArray(error.details.issues) ? error.details.issues : undefined;

/** Keep system messages as templates, and external output as an opaque value. */
function reasonText(error: unknown): AutomationMessage {
  const issue = error instanceof ApiError && lintIssues(error)?.find(({ level }) => level === 'error');
  if (issue) return { source: '보드를 먼저 고쳐 주세요. {0}', values: [lintIssueText(issue) ?? issue.message] };
  if (error instanceof ApiError) {
    if (isAutomationMessage(error.details.problemText)) return error.details.problemText;
    return macProblem(error.message) ?? { source: error.message };
  }
  return { source: '{0}', values: [errorMessage(error)] };
}

const macHints = new Set([
  '그 Mac이 켜져 있고 인터넷에 연결되어 있는지 확인해 주세요.',
  '이 Mac의 Anthill이 서버보다 새 버전입니다. 서버를 업데이트해 주세요.',
  '이 Mac의 Anthill이 오래됐습니다. 이 Mac에서 업데이트해 주세요.',
  '이 키는 다른 Mac이나 다른 자료 폴더에서 이미 쓰고 있습니다. 서버의 설정에서 Mac을 새로 추가해 주세요.',
]);

/** The original host formats these errors before handing them to the automation. */
function macProblem(message: string): AutomationMessage | undefined {
  const offline = /^‘(.*)’에 연결되어 있지 않습니다\. (.*)$/s.exec(message);
  if (offline) return { source: '‘{0}’에 연결되어 있지 않습니다. {1}', values: [offline[1], macHints.has(offline[2]) ? { source: offline[2] } : offline[2]] };
  const timeout = /^‘(.*)’에서 답이 오지 않습니다\. 잠시 뒤에 지금 상태를 확인해 주세요\.$/s.exec(message);
  if (timeout) return { source: '‘{0}’에서 답이 오지 않습니다. 잠시 뒤에 지금 상태를 확인해 주세요.', values: [timeout[1]] };
  const disconnected = /^‘(.*)’에 이어진 연결이 끊겼습니다\. 다시 연결된 뒤에 지금 상태를 확인해 주세요\.$/s.exec(message);
  if (disconnected) return { source: '‘{0}’에 이어진 연결이 끊겼습니다. 다시 연결된 뒤에 지금 상태를 확인해 주세요.', values: [disconnected[1]] };
}

const translate = (source: string, ...values: (string | number)[]) => tr(requestLocale(), source, ...values);

function displayError(error: ApiError, problemText = reasonText(error)) {
  const issues = lintIssues(error)?.map(issue => {
    const text = lintIssueText(issue);
    return text ? { ...issue, message: automationMessageText(text, translate) } : issue;
  });
  return new ApiError(error.status, automationMessageText(problemText, translate), {
    ...error.details, ...(issues && { issues }), problemText,
  });
}

async function localized<T>(operation: Promise<T>): Promise<T> {
  try { return await operation; }
  catch (error) { throw error instanceof ApiError ? displayError(error) : error; }
}

const fileErrors = new Set(['읽지 못했습니다.', '빈 파일입니다.', '파일 하나는 200MB까지 넣을 수 있습니다.']);
function fileProblem(name: string, raw: string): AutomationMessage | string {
  // Both hosts keep the filename and reason together on the wire. Remove only that known wrapper.
  const prefix = name + ' (';
  if (!raw.startsWith(prefix) || !raw.endsWith(')')) return raw;
  const reason = raw.slice(prefix.length, -1);
  return { source: '{0} ({1})', values: [name, fileErrors.has(reason) ? { source: reason } : reason] };
}

const LOOK_MS = 15_000, SOON_MS = 3_000, STILL_MS = 10_000, AWAY_MS = 2 * LOOK_MS, LATE_MS = 90_000, MOST_SHOWN = 8, MOST_PAST = 20, MOST_FILES = 20, MOST_AN_HOUR = 20;
/** Nothing was written to it yet. One that had its run may be like that for a moment while it is written anew. */
const isEmpty = ({ sig }: Pick<WatchedFile, 'sig'>) => sig.startsWith('0:');
/** Starts that came with something of their own, and those that begin with it once more. */
const cameWith = /^(?:again:)?(files|run):/;
const editable = ['trigger', 'inputs', 'enabled', 'notify_done', 'locale'] as const;
function editValue(row: AutomationRow, key: typeof editable[number]) {
  return key === 'locale' ? row.locale ?? 'ko' : row[key];
}
const changedAutomation = () => new ApiError(409, '그사이 이 자동화가 바뀌었습니다. 지금 상태를 확인하고 다시 해 주세요.');
const busy = '앞 실행이 아직 끝나지 않아 이번은 건너뛰었습니다', goneFolder = '폴더를 찾을 수 없습니다. 폴더를 옮겼거나 이름을 바꿨다면 시작 조건에서 다시 골라 주세요.';

export class Automations {
  private readonly now: () => number;
  private readonly zone: string;
  private timer?: NodeJS.Timeout;
  private looking?: Promise<void>;
  private again = false;
  /** A file came that may still be written. */
  private soon = false;
  private open = false;
  /** When each folder was last read. */
  private readonly looked = new Map<string, number>();
  /** Folders on other Macs that are being read. A slow one keeps nobody else waiting. */
  private readonly reading = new Map<string, Promise<void>>();

  constructor(private readonly store: Store, private readonly runner: Runs, private readonly options: Options) {
    this.now = options.now ?? Date.now;
    this.zone = options.zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  }

  private get rows() { return this.store.automations; }
  private stamp(at = this.now()) { return new Date(at).toISOString(); }

  // ---------------- what is there ----------------

  private row(id: string): AutomationRow {
    const row = this.rows.get(id);
    if (!row) throw new ApiError(404, '자동화를 찾을 수 없습니다. 이미 지웠을 수 있습니다.');
    return row;
  }

  private view({ allowed, folder_on, ...row }: AutomationRow): AutomationView {
    const { trigger } = row, past = this.rows.past(row.id, MOST_SHOWN), going = this.rows.going(row.flow_id).find((one) => one.automation_id === row.id), last = going ?? past[0];
    const from = trigger.kind === 'board' ? this.store.findFlowHeader(trigger.flow_id) : undefined;
    let steps: string[] = [], unnamedSteps: number[] = [], problemText = row.problemText;
    try {
      const snapshot = this.options.snapshot(row.flow_id);
      const nodes = executableDoc(snapshot).nodes.filter(isWork);
      steps = workTitles(nodes);
      unnamedSteps = nodes.flatMap((node, index) => node.title.trim() ? [] : [index]);
      this.runner.check(snapshot, 'ko');
    } catch (error) { if (!row.problem) problemText = reasonText(error); }
    const machine = this.runner.machineOf(row.flow_id);
    const waits = !!machine && !machine.online && row.enabled && (trigger.kind === 'time' ? !!row.next_at && Date.parse(row.next_at) <= this.now() : trigger.kind === 'board' && this.rows.finished(row.id, trigger.flow_id).length > 0);
    if (machine && row.enabled && !row.problem && this.runner.older(row.flow_id)) problemText ??= { source: '‘{0}’의 Anthill이 오래됐습니다. 그 Mac에서 업데이트하면 이어서 시작합니다.', values: [machine.name] };
    if (trigger.kind === 'board' && !from && !row.problem) problemText ??= { source: '먼저 끝나야 할 보드를 지워서 시작할 수 없습니다. 시작 조건을 바꿔 주세요.' };
    const problem = row.problem ?? (problemText && automationMessageText(problemText));
    return {
      ...row, title: this.store.findFlowHeader(row.flow_id)?.title ?? '', steps, ...(unnamedSteps.length && { unnamedSteps }), ...(problem && { problem }), ...(problemText && { problemText }),
      ...(trigger.kind === 'folder' ? { source: basename(trigger.path) } : from && { source: from.title }),
      state: last?.state ?? 'new', ...(last?.note && { note: last.note }), ...(last?.noteText && { noteText: last.noteText }), ...(last && { last_at: last.at }), ...(last?.due && { due: last.due }), ...(last?.state === 'failed' && cameWith.test(last.slot) && (last.came || last.run_id) && { again: last.id }),
      ...(going?.progress && { progress: { run_id: going.run_id!, started_at: going.at, ...going.progress } }),
      ...(machine && { machine: { ...machine, ...(waits && { waits }) } }),
      recent: past.map(({ state }) => state).reverse(),
    };
  }

  list(): AutomationView[] { return this.rows.all().map((row) => this.view(row)); }

  private async gates({ flow_id, allowed, locale }: AutomationRow) {
    let snapshot: FlowDoc;
    try { snapshot = this.options.snapshot(flow_id); } catch { return []; /* The view says why the board cannot run. */ }
    return this.runner.gates(snapshot, allowed, locale ?? 'ko');
  }

  async detail(id: string): Promise<AutomationDetail> {
    const before = this.row(id), machine = this.runner.machineOf(before.flow_id)?.id;
    let gatesProblemText: AutomationMessage | undefined;
    const gates = await this.gates(before).catch((error) => { gatesProblemText = reasonText(error); return []; }), row = this.row(id);
    if (editValue(before, 'locale') !== editValue(row, 'locale') || machine !== this.runner.machineOf(row.flow_id)?.id || !isDeepStrictEqual(before.allowed, row.allowed)) {
      gatesProblemText = reasonText(changedAutomation());
    }
    const gates_problem = gatesProblemText && automationMessageText(gatesProblemText, translate);
    return { automation: this.view(row), gates: gatesProblemText ? [] : gates.map(({ of, ...gate }) => gate), ...(gates_problem && { gates_problem, gatesProblemText }), past: this.rows.past(id, MOST_PAST).map(({ automation_id, slot, told, came, progress, ...past }) => past) };
  }

  // ---------------- what a person changes ----------------

  private async trigger(value: unknown, on?: string): Promise<AutomationTrigger> {
    const { kind, schedule, flow_id, path } = object(value, '시작 조건');
    if (kind === 'time') {
      const checked = checkedSchedule(schedule);
      if (!checked) throw new ApiError(400, '실행할 시각을 다시 골라 주세요.');
      return { kind, schedule: checked };
    }
    if (kind === 'board') {
      const id = text(flow_id, 'flow_id');
      if (!this.store.findFlowHeader(id)) throw new ApiError(404, '먼저 끝날 보드를 찾을 수 없습니다.');
      return { kind, flow_id: id };
    }
    if (kind !== 'folder') throw new ApiError(400, '시작 조건을 골라 주세요.');
    const folder = await localized(this.runner.folder(on, text(path, 'path')));
    if (folder === undefined) throw new ApiError(400, '폴더를 찾을 수 없습니다. 폴더를 다시 골라 주세요.');
    return { kind, path: folder };
  }

  private checkLoop(row: Pick<Automation, 'id' | 'flow_id' | 'trigger'>) {
    const path = automationLoop(this.rows.all().filter(({ id }) => id !== row.id), row);
    if (path) throw new ApiError(409, path.length === 1 ? '자기 자신이 끝났을 때 다시 시작하면 끝없이 반복됩니다. 다른 보드를 골라 주세요.' :
      '보드끼리 서로를 다시 시작해 끝없이 반복됩니다. (' + [...path, path[0]].map((id) => this.store.findFlowHeader(id)?.title ?? id).join(' → ') + ')');
  }

  async create(body: Record<string, unknown>, owner: string): Promise<AutomationView> {
    const flow_id = text(body.flow_id, 'flow_id'), known = () => { if (!this.store.findFlowHeader(flow_id)) throw new ApiError(404, '실행할 보드를 찾을 수 없습니다.'); };
    known();
    const on = this.runner.machineOf(flow_id)?.id, trigger = await this.trigger(body.trigger, on), there = await this.there(trigger, flow_id, on), ts = this.stamp();
    known();
    if (body.zone !== undefined && !isZone(body.zone)) throw new ApiError(400, '시간대를 알 수 없습니다.');
    const locale = body.locale === undefined ? 'ko' : body.locale;
    if (!isAppLocale(locale)) throw new ApiError(400, '지원하는 결과물 언어를 골라 주세요.');
    return this.put({
      id: newId('a'), flow_id, owner, enabled: body.enabled !== false, trigger, zone: (body.zone as string | undefined) ?? this.zone, locale,
      inputs: body.inputs === undefined ? {} : object(body.inputs, 'inputs'), notify_done: body.notify_done === true,
      created_at: ts, updated_at: ts, armed_at: ts, next_at: null, allowed: {},
    }, there);
  }

  async update(id: string, body: Record<string, unknown>): Promise<AutomationView> {
    const locale = body.locale;
    if (locale !== undefined && !isAppLocale(locale)) throw new ApiError(400, '지원하는 결과물 언어를 골라 주세요.');
    const previous = body.previous === undefined ? undefined : object(body.previous, 'previous');
    const assertPrevious = (row: AutomationRow) => {
      if (!previous) return;
      for (const key of editable) {
        if (body[key] === undefined || !Object.hasOwn(previous, key)) continue;
        if (!isDeepStrictEqual(editValue(row, key), previous[key])) throw changedAutomation();
      }
    };
    const before = this.row(id);
    assertPrevious(before);
    const on = this.runner.machineOf(before.flow_id)?.id;
    const trigger = body.trigger === undefined ? before.trigger : await this.trigger(body.trigger, on);
    const arms = !isDeepStrictEqual(trigger, before.trigger) || body.enabled === true && !before.enabled, there = arms ? await this.there(trigger, before.flow_id, on) : undefined;
    // From here on nothing waits. What somebody else did while the folder was read stays done.
    const row = this.row(id), set = ({ enabled, trigger, inputs, notify_done, allowed }: AutomationRow) => JSON.stringify([enabled, trigger, inputs, notify_done, allowed]);
    assertPrevious(row);
    if (previous) {
      const changed = editable.some(key => body[key] !== undefined && !isDeepStrictEqual(editValue(row, key), editValue(before, key)));
      if (changed || arms && body.trigger === undefined && !isDeepStrictEqual(row.trigger, before.trigger)) throw changedAutomation();
    } else if (set(row) !== set(before) || locale !== undefined && editValue(row, 'locale') !== editValue(before, 'locale')) throw changedAutomation();
    const oldInputs = row.inputs, oldTrigger = row.trigger, oldFolder = row.folder_on;
    if (body.trigger !== undefined) row.trigger = trigger;
    if (locale !== undefined && isAppLocale(locale)) row.locale = locale;
    if (body.inputs !== undefined) row.inputs = object(body.inputs, 'inputs');
    for (const key of ['notify_done', 'enabled'] as const) {
      if (body[key] === undefined) continue;
      if (typeof body[key] !== 'boolean') throw new ApiError(400, key + '는 참 또는 거짓이어야 합니다.');
      row[key] = body[key];
    }
    const reset = !isDeepStrictEqual(row.inputs, oldInputs) ||
      !(oldTrigger.kind === 'time' && row.trigger.kind === 'time') && !isDeepStrictEqual(oldTrigger, row.trigger) ||
      row.trigger.kind === 'folder' && !!there && oldFolder !== there.on;
    if (reset) row.allowed = {};
    row.updated_at = this.stamp();
    const result = this.put(row, there);
    if (reset) for (const past of this.rows.going(row.flow_id)) if (past.automation_id === id) this.runner.allow(past.run_id!, {});
    return result;
  }

  /** What is in the folder before it is waited for. on: the Mac it was chosen on. */
  private async there(trigger: AutomationTrigger, flowId: string, on?: string): Promise<There> {
    if (trigger.kind !== 'folder') return { files: [] };
    const there = await localized(this.read(on, trigger.path));
    if (this.runner.machineOf(flowId)?.id !== on) throw new ApiError(409, '그사이 보드를 실행할 Mac이 바뀌었습니다. 그 Mac에 있는 폴더인지 확인하고 다시 골라 주세요.');
    if (!there) throw new ApiError(400, '폴더를 읽을 수 없습니다. 폴더가 있는지, Anthill이 읽을 수 있는지 확인해 주세요.');
    return { files: there, on };
  }

  /** there: it starts to wait now. Whatever was there before is not new. */
  private put(row: AutomationRow, there?: There): AutomationView {
    const { trigger, enabled } = row, armed = !!there;
    this.checkLoop(row);
    // A board that cannot run is said now, not at eight in the morning.
    if (enabled && armed) this.ready(row.flow_id);
    if (there) { row.armed_at = this.stamp(); row.folder_on = there.on; delete row.problem; delete row.problemText; }
    if (armed || !enabled) {
      const next = enabled && trigger.kind === 'time' ? nextAt(trigger.schedule, this.now(), row.zone) : undefined;
      if (enabled && trigger.kind === 'time' && next === undefined) throw new ApiError(400, '이미 지난 시각입니다. 앞으로 올 시각을 골라 주세요.');
      row.next_at = next === undefined ? null : this.stamp(next);
    }
    this.store.transaction(() => {
      this.rows.save(row);
      if (!there) return;
      this.rows.forgetFiles(row.id);
      for (const file of there.files) this.rows.saveFile(row.id, { ...file, state: isEmpty(file) ? 'new' : 'seen' });
      if (trigger.kind === 'board') for (const name of this.rows.finished(row.id, trigger.flow_id)) this.rows.saveFile(row.id, { name, sig: '', state: 'seen', at: this.now() });
    });
    this.options.changed();
    this.plan();
    return this.view(row);
  }

  private ready(flowId: string) {
    try { this.runner.check(this.options.snapshot(flowId), 'ko'); }
    catch (error) { throw error instanceof ApiError ? displayError(error) : error; }
  }

  /** A run that is under way goes on. It can be stopped on its board. */
  remove(id: string) {
    const { flow_id } = this.row(id), going = this.rows.going(flow_id).filter((one) => one.automation_id === id);
    this.rows.remove(id);
    // What was allowed was allowed to the automation. From here on its last run asks a person.
    for (const { run_id } of going) this.runner.allow(run_id!, {});
    this.options.quiet(id);
    this.options.changed();
  }

  async allow(id: string, body: Record<string, unknown>, sure: Sure): Promise<AutomationDetail> {
    const node = text(body.node_id, 'node_id');
    if (typeof body.allow !== 'boolean') throw new ApiError(400, 'allow는 참 또는 거짓이어야 합니다.');
    const before = this.row(id), machine = this.runner.machineOf(before.flow_id)?.id;
    const header = body.allow && this.store.flowHeader(before.flow_id);
    const gates = body.allow ? await localized(this.gates(before)) : [], row = this.row(id);
    if (body.allow) {
      if (editValue(before, 'locale') !== editValue(row, 'locale') || machine !== this.runner.machineOf(row.flow_id)?.id) throw changedAutomation();
      const hash = text(body.hash, 'hash'), gate = gates.find(({ node_id }) => node_id === node);
      if (!gate || gate.problem) throw new ApiError(409, gate?.problem ?? '단계를 찾을 수 없습니다. 보드가 바뀌었을 수 있습니다.');
      if (gate.hash !== hash) throw new ApiError(409, '그사이 단계의 내용이 바뀌었습니다. 지금 내용을 확인하고 다시 허용해 주세요.');
      const where = this.runner.machineOf(row.flow_id);
      if (!header || header.rev !== this.store.flowHeader(row.flow_id).rev || where && !where.online ||
          !isDeepStrictEqual(before.inputs, row.inputs) || !isDeepStrictEqual(before.trigger, row.trigger)) throw changedAutomation();
      sure({ kind: 'allow', automation: id, flow: row.flow_id, board: confirmLabel(header.title), node, step: confirmLabel(gate.title),
        hash, ...(gate.kind === 'command' && { line: confirmLabel(gate.about) }), machine: machine ?? SERVER,
        mac: confirmLabel(where?.name ?? this.options.serverName?.() ?? SERVER) }, JSON.stringify([row.inputs, row.trigger, row.folder_on]));
      row.allowed[node] = { hash, of: gate.of! };
    } else delete row.allowed[node];
    row.updated_at = this.stamp();
    this.rows.save(row);
    for (const { run_id, automation_id } of this.rows.going(row.flow_id)) if (automation_id === id) this.runner.allow(run_id!, hashes(row));
    this.options.changed();
    return this.detail(id);
  }

  /** What the run of an automation may do by itself, for the Mac that has it. */
  allowedOf(runId: string): Record<string, string> | undefined {
    const past = this.rows.ofRun(runId), row = past && this.rows.get(past.automation_id);
    return row && hashes(row);
  }

  /** Asked when the run of an automation comes to a step that stops for a person. */
  passes = (run: Run, snapshot: FlowDoc, node: FlowNode, command?: CommandArgs): boolean => {
    const past = this.rows.ofRun(run.id), hash = past && this.rows.get(past.automation_id)?.allowed[node.id]?.hash;
    return !!hash && allowedNow(snapshot, node, this.runner.workplace(run.flow_id), hash, command, run.locale ?? 'ko');
  };

  /** again: an earlier start, whose files or result it begins with once more. */
  runNow(id: string, again?: unknown): AutomationView {
    const row = this.row(id), start = again === undefined ? { slot: 'now:' + randomUUID() } : this.came(id, again);
    if (this.rows.going(row.flow_id).length) throw new ApiError(409, '이 보드가 아직 실행 중입니다. 끝나거나 멈춘 뒤에 다시 눌러 주세요.');
    this.ready(row.flow_id);
    const failed = this.begin(row, start);
    if (failed) throw failed;
    return this.view(this.row(id));
  }

  private came(id: string, pastId: unknown): Start {
    const past = typeof pastId === 'number' ? this.rows.one(id, pastId) : undefined, kind = past && cameWith.exec(past.slot)?.[1], slot = 'again:' + kind + ':' + randomUUID();
    if (kind && past.came) return { slot, ...past.came };
    if (!kind || !past.run_id) throw new ApiError(409, '그때 받은 파일이나 결과가 남아 있지 않습니다.');
    const { run, snapshot, steps } = this.runner.get(past.run_id), start = executableDoc(snapshot).nodes.find(({ kind }) => kind === 'start')!, { original, originals } = run.inputs;
    // Only a folder says which file it is. After another board these are words a person chose, and those are taken as they are now.
    return { slot, given: steps.find(({ node_id }) => node_id === start.id)?.output, ...(kind === 'files' && { inputs: { original, originals } }) };
  }

  /** runId: the one that was on the screen. By now another may be under way. */
  stop(id: string, runId: unknown, actor: string): AutomationView {
    const row = this.row(id), going = this.rows.going(row.flow_id).find((one) => one.automation_id === id);
    if (!going) throw new ApiError(409, '실행 중이 아닙니다.');
    if (going.run_id !== runId) throw new ApiError(409, '그사이 다른 실행이 시작됐습니다. 지금 상태를 확인하고 다시 눌러 주세요.');
    this.told(this.runner.cancel(going.run_id!, actor));
    return this.view(row);
  }

  // ---------------- starting ----------------

  /** Starts the board, or writes down why not. The slot is used up either way. By hand, what went wrong is given back instead. */
  private begin(row: AutomationRow, { slot, due, given, inputs, record }: Start): unknown {
    const base = { automation_id: row.id, at: this.stamp(), ...this.late(due) };
    let run: RunDetail;
    try {
      const snapshot = this.options.snapshot(row.flow_id);
      run = this.runner.create(snapshot, { ...row.inputs, ...inputs }, '자동화', undefined, {
        agents: [...AGENT_NAMES], given, locale: row.locale ?? 'ko', automated: true, allowed: hashes(row), ...(cameWith.exec(slot)?.[1] === 'files' && { lend: filesIn(given) }),
        record: ({ id }) => { this.rows.add(slot, { ...base, run_id: id, state: 'running' }); record?.(); },
      });
    } catch (error) {
      const reason = reasonText(error);
      if (/^(?:now|again):/.test(slot)) return error instanceof ApiError ? displayError(error, reason) : error;
      if (!(error instanceof ApiError)) console.error('자동화를 시작하지 못했습니다:', errorMessage(error));
      this.fail(row, slot, { source: '시작하지 못했습니다. {0}', values: [reason] }, record, { ...base, ...(given !== undefined && { came: { given, inputs } }) });
      return;
    }
    this.told(run);
    this.options.changed();
  }

  private late(due?: number) { return due !== undefined && this.now() - due > LATE_MS ? { due: this.stamp(due) } : {}; }

  private skip(row: AutomationRow, slot: string, note: string, due?: number, record?: () => void) {
    this.store.transaction(() => { this.rows.add(slot, { automation_id: row.id, at: this.stamp(), state: 'skipped', note, ...this.late(due) }); record?.(); });
    this.options.changed();
  }

  private fail(row: AutomationRow, slot: string, noteText: AutomationMessage, record?: () => void, base: object = {}) {
    this.store.transaction(() => { this.rows.add(slot, { automation_id: row.id, at: this.stamp(), ...base, state: 'failed', note: automationMessageText(noteText), noteText, told: 'failed' }); record?.(); this.tell(row, 'failed', noteText); });
    this.options.changed();
  }

  /** A folder that its own board fills, or anything else that never comes to rest, ends here. */
  private ranAway(row: AutomationRow): boolean {
    if (this.rows.starts(row.id, this.stamp(this.now() - 3_600_000)) < MOST_AN_HOUR) return false;
    const problemText = { source: '한 시간에 {0}번 시작해서 껐습니다. 보드가 만든 파일이 같은 폴더에 다시 쌓이는지 확인한 뒤 켜 주세요.', values: [MOST_AN_HOUR] };
    this.wrong(row, { enabled: false, next_at: null, updated_at: this.stamp() }, problemText);
    this.options.changed();
    return true;
  }

  private wrong(row: AutomationRow, set: Partial<AutomationRow>, problemText: AutomationMessage) {
    this.store.transaction(() => { this.rows.save({ ...row, ...set, problem: automationMessageText(problemText), problemText }); this.tell(row, 'failed', problemText); });
  }

  // ---------------- what is due ----------------

  start() {
    this.open = true;
    // Runs may have moved on, or ended, while nobody was listening.
    for (const id of this.rows.unsettled()) this.told(this.runner.get(id));
    void this.look();
  }
  async close() {
    this.open = false;
    clearTimeout(this.timer);
    await Promise.all([this.looking, ...this.reading.values()]);
  }

  private plan() {
    clearTimeout(this.timer);
    if (!this.open) return;
    const next = this.rows.all().flatMap(({ enabled, next_at, flow_id }) => enabled && next_at && this.runner.automates(flow_id) ? [Date.parse(next_at) - this.now()] : []);
    // Never far ahead: a Mac that slept, or a clock that was set, is noticed soon.
    this.timer = setTimeout(() => void this.look(), Math.max(500, Math.min(this.soon ? SOON_MS : LOOK_MS, ...next)));
    this.timer.unref();
  }

  /** Looks at everything that may be due. Asked again meanwhile, it looks once more. */
  look(): Promise<void> {
    if (this.looking) { this.again = true; return this.looking; }
    this.looking = (async () => {
      do {
        this.again = this.soon = false;
        for (const { id } of this.rows.all()) {
          if (!this.open) return;
          try { await this.due(id); } catch (error) { console.error('자동화를 확인하지 못했습니다:', errorMessage(error)); }
        }
        if (this.open) for (const { run_id } of this.rows.going()) this.runner.tend(run_id!);
      } while (this.again && this.open);
    })().finally(() => { this.looking = undefined; if (this.open) this.plan(); });
    return this.looking;
  }

  private async due(id: string) {
    const row = this.rows.get(id);
    if (row?.enabled && row.trigger.kind === 'folder' && row.folder_on !== this.runner.machineOf(row.flow_id)?.id) {
      // The same path on another Mac is another folder. Whatever is in it would be taken for new.
      this.wrong(row, { enabled: false, updated_at: this.stamp() }, { source: '보드를 실행할 Mac이 바뀌어 껐습니다. 그 Mac에서 폴더를 확인한 뒤 다시 켜 주세요.' });
      return this.options.changed();
    }
    // Whatever is due waits for the Mac that runs the board. When it comes back the last of it is done, once.
    if (!row?.enabled || !this.runner.automates(row.flow_id)) return;
    if (row.trigger.kind === 'time') this.dueTime(row, row.trigger.schedule);
    else if (row.trigger.kind === 'board') { if (!this.runner.behind(row.trigger.flow_id)) this.dueBoard(row, row.trigger.flow_id); }
    else if (!this.runner.machineOf(row.flow_id)) await this.dueFolder(row, row.trigger.path);
    else if (!this.reading.has(id)) this.reading.set(id, this.dueFolder(row, row.trigger.path).catch((error) => console.error('다른 Mac의 폴더를 확인하지 못했습니다:', errorMessage(error)))
      .finally(() => { this.reading.delete(id); if (this.soon) this.plan(); }));
  }

  private dueTime(row: AutomationRow, schedule: AutomationSchedule) {
    const now = this.now();
    if (!row.next_at || Date.parse(row.next_at) > now) return;
    // However many times were missed, it runs once, for the last of them.
    const due = lastAt(schedule, Date.parse(row.next_at), now, row.zone), next = nextAt(schedule, now, row.zone), slot = 'time:' + this.stamp(due);
    const forward = () => this.rows.save({ ...this.row(row.id), next_at: next === undefined ? null : this.stamp(next), enabled: next !== undefined });
    // The clock was set back, and this one has had its run.
    if (this.rows.has(row.id, slot)) forward();
    else if (this.rows.going(row.flow_id).length) this.skip(row, slot, busy, due, forward);
    else this.begin(row, { slot, due, record: forward });
  }

  private dueBoard(row: AutomationRow, flowId: string) {
    const ended = this.rows.finished(row.id, flowId).map((id) => this.runner.get(id));
    // One that found nothing to do has nothing to hand on.
    const latest = ended.find((detail) => runState(detail).state !== 'skipped');
    for (const detail of ended) if (detail !== latest) this.skip(row, 'run:' + detail.run.id, runState(detail).state === 'skipped' ? '앞 보드가 할 일 없이 넘어가 이번은 시작하지 않았습니다' : '더 나중에 끝난 결과로 실행했습니다');
    if (!latest) return;
    if (this.rows.going(row.flow_id).length) this.skip(row, 'run:' + latest.run.id, busy);
    else if (!this.ranAway(row)) this.begin(row, { slot: 'run:' + latest.run.id, given: resultOf(latest) });
  }

  /** Every file a person would see in the folder. Undefined when the folder cannot be read. */
  private async read(on: string | undefined, folder: string): Promise<Omit<WatchedFile, 'state'>[] | undefined> {
    const at = this.now();
    return (await this.runner.readFolder(on, folder))?.map((file) => ({ ...file, at }));
  }

  private async dueFolder({ id, armed_at, flow_id, folder_on }: AutomationRow, folder: string) {
    const there = await this.read(folder_on, folder);
    /** It may have been changed or turned off, or its board given to another Mac, while something was read. */
    const now = () => {
      const row = this.rows.get(id);
      return this.open && row?.enabled && row.armed_at === armed_at && row.trigger.kind === 'folder' && row.trigger.path === folder &&
        row.folder_on === folder_on && this.runner.machineOf(flow_id)?.id === folder_on && this.runner.automates(flow_id) ? row : undefined;
    };
    const row = now();
    if (!row) return;
    const since = this.now() - (this.looked.get(id) ?? -Infinity), steady = since >= 0 && since < AWAY_MS;
    if (there) this.looked.set(id, this.now()); else this.looked.delete(id);
    if (!there) {
      if (row.problem === goneFolder) return;
      this.wrong(row, {}, { source: goneFolder });
      return this.options.changed();
    }
    if (row.problem) { delete row.problem; delete row.problemText; this.rows.save(row); this.options.changed(); }
    const known = new Map(this.rows.files(id).map((file) => [file.name, file])), names = new Set(there.map(({ name }) => name));
    for (const one of there) {
      const file = known.get(one.name), same = file?.sig === one.sig;
      // Another file under the name of one that was taken away is new. The same one put back is not.
      if (!file || !same && file.state !== 'seen') this.rows.saveFile(id, { ...one, state: 'new' });
      // One that needs no run is followed as it changes, so it is known again when it is put back.
      else if (file.state === 'gone' || !same) this.rows.saveFile(id, { ...one, state: 'seen' });
    }
    for (const file of known.values()) {
      if (names.has(file.name)) continue;
      if (file.state === 'seen') this.rows.saveFile(id, { ...file, state: 'gone' });
      // It has not had its run, so it is new again when it comes back.
      else if (file.state === 'new') this.rows.forgetFile(id, file.name);
    }
    // The Mac slept, the clock was set, or the server or the folder was away: whoever writes may have stood still as long, so the wait begins anew.
    if (!steady) for (const file of this.rows.files(id)) if (file.state === 'new') this.rows.saveFile(id, { ...file, at: this.now() });
    // Unchanged for a while, so whoever wrote it is done.
    const waits = this.rows.files(id).filter((file) => file.state === 'new' && !isEmpty(file)), still = waits.filter(({ at }) => this.now() - at >= STILL_MS), ready = still.slice(0, MOST_FILES);
    if (still.length < waits.length) this.soon = true;
    // They wait together until the run before them is over.
    if (!ready.length || this.rows.going(flow_id).length || this.ranAway(row)) return;
    const copies = await this.runner.takeFiles(folder_on, folder, ready.map(({ name }) => name));
    // Somebody wrote to one, or took it away, while all of them were copied. It is looked at anew.
    const done = ready.flatMap((file) => { const copy = copies.find(({ name }) => name === file.name); return copy?.sig === file.sig ? [{ ...copy, file }] : []; });
    if (done.length < ready.length) this.soon = true;
    const taken = done.flatMap(({ path, ref }) => typeof ref === 'string' ? [] : [{ path, ref }]), left = done.flatMap(({ name, ref }) => typeof ref === 'string' ? [{ raw: ref, reason: fileProblem(name, ref) }] : []);
    const current = now();
    if (!done.length || !current || this.rows.going(flow_id).length) return;
    const used = () => { for (const { file } of done) this.rows.saveFile(id, { ...file, state: 'seen' }); }, slot = 'files:' + randomUUID();
    if (!taken.length) return this.fail(current, slot, { source: '새 파일을 읽지 못했습니다. {0}', values: [left[0].reason] }, used);
    const files = taken.map(({ ref }) => ref), paths = taken.map(({ path }) => path);
    this.begin(current, { slot, record: used, inputs: { original: paths[0], originals: paths },
      given: { title: '새 파일', answer: '새로 들어온 파일 ' + files.length + '개: ' + files.map(({ name }) => name).join(', ') + (left.length ? '\n읽지 못한 파일: ' + left.map(({ raw }) => raw).join(', ') : ''), files } });
  }

  // ---------------- how it goes ----------------

  /** Any change of any run. Those of automations are written down, and a person is told once when they are needed. */
  told(detail: RunDetail) {
    const past = this.rows.ofRun(detail.run.id), row = past && this.rows.get(past.automation_id);
    if (past && row) {
      const { state, note, noteText, progress, key, seconds } = runState(detail), news = state === 'waiting' || state === 'failed' || state === 'done' && row.notify_done;
      const { note: _, noteText: __, progress: ___, seconds: ____, ...kept } = past, tell = news && past.told !== key;
      // Once it goes on by itself again, whoever is needed next is told anew.
      const next: PastRow = { ...kept, state, ...(tell ? { told: key } : state === 'running' && { told: undefined }), ...(note && { note }), ...(noteText && { noteText }), ...(progress ? { progress } : { seconds }) };
      if (JSON.stringify(next) !== JSON.stringify(past)) {
        // What is told goes with what is written down, so neither is there without the other.
        this.store.transaction(() => { this.rows.update(next); if (tell) this.tell(row, state, noteText); else if (!news) this.options.quiet(row.id); });
        this.options.changed();
      }
    }
    // Another board may wait for this one, and files for the run before them.
    if (this.open && detail.run.status !== 'running' && detail.run.status !== 'waiting') void this.look();
  }

  private tell({ id, flow_id }: Automation, state: 'waiting' | 'failed' | 'done', note?: AutomationMessage) {
    const said = { source: { waiting: '확인을 기다립니다', failed: '문제가 생겼습니다', done: '끝났습니다' }[state] };
    const bodyText = note ? { source: '{0} · {1}', values: [said, note] } : said;
    this.options.tell({ title: this.store.findFlowHeader(flow_id)?.title || 'Anthill', body: automationMessageText(bodyText), bodyText, url: '/?automation=' + encodeURIComponent(id), tag: id });
  }
}

const hashes = ({ allowed }: AutomationRow) => Object.fromEntries(Object.entries(allowed).map(([node, { hash }]) => [node, hash]));

/** What the last steps of a run left, as if the next board had come right after them. */
export function resultOf({ run, snapshot, steps }: RunDetail): unknown {
  const doc = executableDoc(snapshot), nodes = new Map(doc.nodes.map((node) => [node.id, node])), last = new Map(steps.map((step) => [step.node_id, step]));
  const ends = new Set<string>(), seen = new Set<string>(), todo = doc.nodes.filter(({ kind }) => kind === 'end').map(({ id }) => id);
  for (const at of todo) for (const { source, target } of doc.edges) {
    const step = last.get(source);
    if (target !== at || seen.has(source) || step?.status !== 'done') continue;
    seen.add(source);
    // A meeting point, a decision or a person's look only passes on what came in.
    if (step.output === null || step.output === undefined) todo.push(source); else ends.add(source);
  }
  const said = [...ends].map((id) => {
    const { output } = last.get(id)!, words = carried(output, undefined, run.locale) as { answer?: unknown } | string | null;
    return { title: nodes.get(id)!.title, files: filesIn(output), words: typeof words === 'string' ? words : typeof words?.answer === 'string' ? words.answer : JSON.stringify(words) };
  }), files = said.flatMap((one) => one.files);
  return { title: snapshot.flow.title, answer: said.length === 1 ? said[0].words : said.map(({ title, words }) => '## ' + title + '\n' + words).join('\n\n'), finished_at: run.updated_at, ...(files.length && { files }) };
}
