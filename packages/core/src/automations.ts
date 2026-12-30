import type { AppLocale } from './locale.ts';
import { executableDoc } from './exec.ts';
import { isWork } from './runView.ts';
import type { AgentName, FlowNode, NodeKind, RunDetail, StepVisit } from './types.ts';

/*
 * A board that starts by itself. What starts it, when it is next, and what a person sees of it.
 * Nothing here knows a server or a screen, so both say the same.
 */

/** 0 is Sunday. day 32 stands for the last day of a month, and so does a day the month does not have. */
export type AutomationSchedule =
  | { every: 'minutes'; minutes: number }
  | { every: 'hour'; minute: number }
  | { every: 'week'; days: number[]; at: string }
  | { every: 'month'; day: number; at: string }
  | { every: 'once'; on: string; at: string };
export type AutomationTrigger =
  | { kind: 'time'; schedule: AutomationSchedule }
  | { kind: 'board'; flow_id: string }
  | { kind: 'folder'; path: string };
export const LAST_DAY = 32, LEAST_MINUTES = 5, ALL_DAYS = [0, 1, 2, 3, 4, 5, 6], WORK_DAYS = [1, 2, 3, 4, 5];

/** Running, waiting for a person, something went wrong, done, passed over, stopped by a person, never run. */
export const AUTOMATION_STATES = ['running', 'waiting', 'failed', 'done', 'skipped', 'stopped', 'new'] as const;
export type AutomationState = typeof AUTOMATION_STATES[number];
export const automationWords: Record<AutomationState, string> = {
  running: '실행 중', waiting: '승인 기다림', failed: '문제 발생', done: '완료', skipped: '넘어감', stopped: '멈춤', new: '아직 실행 전',
};

export type AutomationTranslator = (source: string, ...values: (string | number)[]) => string;
export interface AutomationMessage {
  source: string;
  values?: (string | number | AutomationMessage)[];
}

export function isAutomationMessage(value: unknown, depth = 0): value is AutomationMessage {
  if (!value || typeof value !== 'object' || depth > 8) return false;
  const { source, values } = value as Partial<AutomationMessage>;
  return typeof source === 'string' && (values === undefined || Array.isArray(values) &&
    values.every(item => typeof item === 'string' || typeof item === 'number' || isAutomationMessage(item, depth + 1)));
}

const korean: AutomationTranslator = (source, ...values) => source.replace(/\{(\d+)\}/g, (key, at) => String(values[Number(at)] ?? key));

export function automationMessageText({ source, values = [] }: AutomationMessage, translate: AutomationTranslator = korean): string {
  return translate(source, ...values.map(value => typeof value === 'object' ? automationMessageText(value, translate) : value));
}

/** Earlier history and queued alerts contain the rendered Korean line. Recover known formats. */
export function legacyAutomationNote(note: string, state: AutomationState): AutomationMessage | undefined {
  if (state === 'waiting') {
    const pending = /^‘(.*)’ (단계|결과 확인|직접 하기)$/s.exec(note);
    if (pending) return { source: '‘{0}’ ' + pending[2], values: [pending[1]] };
  }
  if (state === 'failed') {
    const stopped = /^‘(.*)’에서 멈춤(?: · (.*))?$/s.exec(note);
    if (stopped) return stopped[2] ? { source: '‘{0}’에서 멈춤 · {1}', values: [stopped[1], stopped[2]] } :
      { source: '‘{0}’에서 멈춤', values: [stopped[1]] };
  }
}

export interface Automation {
  id: string;
  /** The board that runs. */
  flow_id: string;
  /** Who made it. Shared boards will need to know whose agents work. */
  owner: string;
  enabled: boolean;
  trigger: AutomationTrigger;
  /** The wall clock the times are meant in. */
  zone: string;
  /** The output language, chosen for this automation. Earlier records use Korean. */
  locale?: AppLocale;
  inputs: Record<string, unknown>;
  /** Tell when it is done, too. Waiting and trouble are always told. */
  notify_done: boolean;
  created_at: string;
  updated_at: string;
  /** When it was last turned on or given another start. What happened before does not start it. */
  armed_at: string;
  next_at: string | null;
  /** Why it was turned off by itself, or why it cannot start now. */
  problem?: string;
  problemText?: AutomationMessage;
}

/** One time it started, or did not. */
export interface AutomationPast {
  id: number;
  at: string;
  /** When it was meant to be, where it began later than that. */
  due?: string;
  state: AutomationState;
  run_id?: string;
  /** What happened, in one line. */
  note?: string;
  noteText?: AutomationMessage;
  /** How long it ran, once it is over. */
  seconds?: number;
}

/** Where a run is. at counts from 1. */
export interface AutomationProgress { run_id: string; started_at: string; at: number; of: number; title: string }

/** What the list shows of one. */
export interface AutomationView extends Automation {
  title: string;
  /** The other board, or the last part of the folder. */
  source?: string;
  steps: string[];
  unnamedSteps?: number[];
  state: AutomationState;
  note?: string;
  noteText?: AutomationMessage;
  last_at?: string;
  due?: string;
  /** What went wrong last can be made once more with the files or the result it came with: the id of that start. */
  again?: number;
  progress?: AutomationProgress;
  /** The Mac that runs the board, when it is not the server. waits: it is time, and that Mac is away. */
  machine?: { id: string; name: string; online: boolean; waits?: boolean };
  /** Oldest first, at most eight. */
  recent: AutomationState[];
}

/** A step that goes on by itself after an approval, with everything that decides what it does. all: whether it waits for every step before it, where there are more than one. */
export interface AutomationNext {
  title: string;
  unnamed?: boolean;
  kind: NodeKind;
  text: string;
  external: boolean;
  agent?: AgentName;
  each?: boolean;
  all?: boolean;
  tools_allow?: string[];
  tools_deny?: string[];
  skills?: string[];
  /** Files that are put on it. */
  files?: string[];
  /** Where it goes from here, by how it comes out. */
  paths?: { when: string; title: string; titleText?: AutomationMessage }[];
  /** The steps right before it, where that is not just the one listed before it. */
  from?: string[];
  unnamedFrom?: number[];
}

/**
 * A step that asks a person. ask: every time. allowed: goes on by itself in this automation. changed: it was allowed, and has changed since.
 * always: a command that was allowed for good on the board. never: a person does it.
 */
export interface AutomationGate {
  node_id: string;
  title: string;
  unnamed?: boolean;
  kind: 'approval' | 'command' | 'manual';
  external: boolean;
  state: 'ask' | 'allowed' | 'changed' | 'always' | 'never';
  /** Where it is another than what was allowed. */
  changed?: string[];
  /** Structured display text for system-named parts, keyed by position in changed. */
  changedText?: Record<number, AutomationMessage>;
  /** Output language included in the approval scope of a dependent external command. */
  scopeLocale?: AppLocale;
  /** What is allowed, exactly. Sent back when it is allowed, so nobody allows what they have not seen. */
  hash?: string;
  /** The command, or what the approval says. */
  about: string;
  /** The parts of the command that are another each time. */
  varies: string[];
  /** What an approval shows of the run, by path. */
  show?: string[];
  /** Where a command works, and the program and script behind it. It asks again when one of them is another. */
  cwd?: string;
  files?: string[];
  /** What goes on by itself after an approval, up to the next one. It asks again when any of it is another. */
  then?: AutomationNext[];
  /** Why it cannot be allowed beforehand. */
  problem?: string;
}

/** gates_problem: why the steps that ask cannot be shown now. */
export interface AutomationDetail {
  automation: AutomationView;
  past: AutomationPast[];
  gates: AutomationGate[];
  gates_problem?: string;
  gatesProblemText?: AutomationMessage;
}

/** A device that is told. */
export interface PushDevice { id: string; name: string; added_at: string; locale?: AppLocale; problem?: string }

// ---------------- when ----------------

const pad = (value: number) => String(value).padStart(2, '0');
const time = /^([01]\d|2[0-3]):([0-5]\d)$/, date = /^(\d{4})-(\d\d)-(\d\d)$/;
const whole = (value: unknown, least: number, most: number): value is number => Number.isInteger(value) && (value as number) >= least && (value as number) <= most;

export function checkedSchedule(value: unknown): AutomationSchedule | undefined {
  if (!value || typeof value !== 'object') return;
  const { every, minutes, minute, days, day, at, on } = value as Record<string, unknown>;
  if (every === 'minutes') return whole(minutes, LEAST_MINUTES, 720) ? { every, minutes } : undefined;
  if (every === 'hour') return whole(minute, 0, 59) ? { every, minute } : undefined;
  if (typeof at !== 'string' || !time.test(at)) return;
  if (every === 'week') {
    if (!Array.isArray(days) || !days.length || !days.every((one) => whole(one, 0, 6))) return;
    return { every, days: [...new Set(days as number[])].sort((a, b) => a - b), at };
  }
  if (every === 'month') return whole(day, 1, LAST_DAY) ? { every, day, at } : undefined;
  if (every !== 'once' || typeof on !== 'string') return;
  const [, year, month, monthDay] = date.exec(on)?.map(Number) ?? [];
  const real = new Date(Date.UTC(year, month - 1, monthDay));
  return real.getUTCMonth() === month - 1 && real.getUTCDate() === monthDay ? { every, on, at } : undefined;
}

export const isZone = (zone: unknown): zone is string => {
  try { return typeof zone === 'string' && !!zone && !!new Intl.DateTimeFormat('en', { timeZone: zone }); } catch { return false; }
};

const clocks = new Map<string, Intl.DateTimeFormat>();
/** What the wall clock of a place shows at a moment, as if it were UTC. */
function wall(ms: number, zone: string): Date {
  let clock = clocks.get(zone);
  if (!clock) clocks.set(zone, clock = new Intl.DateTimeFormat('en-CA', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }));
  const part = Object.fromEntries(clock.formatToParts(ms).map(({ type, value }) => [type, Number(value)]));
  return new Date(Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute, part.second));
}
/** The moment a wall clock shows this. A time that a change to summer time leaves out is the same time after it. */
function moment(shown: number, zone: string): number {
  const offset = (at: number) => wall(at, zone).getTime() - Math.floor(at / 1000) * 1000;
  const first = shown - offset(shown), again = shown - offset(first);
  return offset(again) === shown - again ? again : Math.max(first, again);
}

/** The first time after this moment. */
export function nextAt(schedule: AutomationSchedule, after: number, zone: string): number | undefined {
  const now = wall(after, zone), at = (year: number, month: number, day: number, clock: string) => {
    const [hour, minute] = clock.split(':').map(Number);
    return moment(Date.UTC(year, month, day, hour, minute), zone);
  };
  if (schedule.every === 'once') {
    const [year, month, day] = schedule.on.split('-').map(Number), then = at(year, month - 1, day, schedule.at);
    return then > after ? then : undefined;
  }
  if (schedule.every === 'minutes') {
    // Counted from midnight, so every 15 minutes means on the quarter. An hour is an hour, whatever the clock does in between.
    const day = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()), start = moment(day, zone), length = schedule.minutes * 60_000;
    return Math.min(start + (Math.floor((after - start) / length) + 1) * length, moment(day + 86_400_000, zone));
  }
  if (schedule.every === 'hour') {
    const hour = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), now.getUTCHours(), schedule.minute);
    // An hour is an hour, whatever the clock does.
    let then = after - (now.getTime() - hour);
    then = Math.floor(then / 60_000) * 60_000;
    while (then <= after) then += 3_600_000;
    return then;
  }
  if (schedule.every === 'week') {
    for (let ahead = 0; ahead < 9; ahead++) {
      const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + ahead));
      if (!schedule.days.includes(day.getUTCDay())) continue;
      const then = at(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), schedule.at);
      if (then > after) return then;
    }
    return;
  }
  for (let ahead = 0; ahead < 3; ahead++) {
    const year = now.getUTCFullYear(), month = now.getUTCMonth() + ahead, last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const then = at(year, month, Math.min(schedule.day, last), schedule.at);
    if (then > after) return then;
  }
}

/** The last time up to a moment, where the first of them is known. However long ago that was, only the end is looked through. */
export function lastAt(schedule: AutomationSchedule, first: number, until: number, zone: string): number {
  // No two of its times lie further apart than this.
  const gap = { minutes: 1, hour: 1, week: 9, month: 63, once: 0 }[schedule.every] * 86_400_000;
  let last = first;
  for (let next = nextAt(schedule, Math.max(first, until - gap), zone); next !== undefined && next <= until; next = nextAt(schedule, next, zone)) last = next;
  return last;
}

export const automationDays = ['일', '월', '화', '수', '목', '금', '토'] as const;
const longDays = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'] as const;
export function scheduleText(schedule: AutomationSchedule, translate: AutomationTranslator = korean): string {
  switch (schedule.every) {
    case 'minutes': return schedule.minutes % 60 ? translate('{0}분마다', schedule.minutes) : translate('{0}시간마다', schedule.minutes / 60);
    case 'hour': return schedule.minute ? translate('매시간 {0}분', schedule.minute) : translate('매시간 정각');
    case 'month': return schedule.day >= LAST_DAY ? translate('매달 말일 {0}', schedule.at) : translate('매달 {0}일 {1}', schedule.day, schedule.at);
    case 'once': {
      const [, month, day] = schedule.on.split('-').map(Number);
      return translate('{0}월 {1}일 {2} 한 번', month, day, schedule.at);
    }
    default: {
      const days = schedule.days.join('');
      if (days === ALL_DAYS.join('')) return translate('매일 {0}', schedule.at);
      if (days === WORK_DAYS.join('')) return translate('평일 {0}', schedule.at);
      if (days === '06') return translate('주말 {0}', schedule.at);
      const labels = schedule.days.length === 1 ? translate(longDays[schedule.days[0]]) :
        [...schedule.days].sort((a, b) => (a || 7) - (b || 7)).map(day => translate(automationDays[day])).join(translate('·'));
      return translate('매주 {0} {1}', labels, schedule.at);
    }
  }
}

/** What starts it, as it stands in the list. */
export function triggerText({ trigger, source }: Pick<AutomationView, 'trigger' | 'source'>, translate: AutomationTranslator = korean): string {
  if (trigger.kind === 'time') return scheduleText(trigger.schedule, translate);
  return trigger.kind === 'folder' ? translate('‘{0}’에 새 파일', source ?? trigger.path) :
    translate('‘{0}’ 보드가 끝나면', source ?? translate('지운 보드'));
}

/** The board that would come back to itself, by way of the boards that start each other. */
export function automationLoop(all: Pick<Automation, 'flow_id' | 'trigger'>[], added: Pick<Automation, 'flow_id' | 'trigger'>): string[] | undefined {
  if (added.trigger.kind !== 'board') return;
  const from = added.trigger.flow_id, todo: string[][] = [[added.flow_id]], seen = new Set<string>();
  while (todo.length) {
    const path = todo.shift()!, at = path.at(-1)!;
    if (at === from) return path;
    if (seen.has(at)) continue;
    seen.add(at);
    for (const { flow_id, trigger } of all) if (trigger.kind === 'board' && trigger.flow_id === at) todo.push([...path, flow_id]);
  }
}

// ---------------- how it went ----------------

const over = new Set(['done', 'skipped', 'rejected', 'failed', 'superseded']);
export interface RunState { state: AutomationState; note?: string; noteText?: AutomationMessage; progress?: Omit<AutomationProgress, 'run_id' | 'started_at'>; /** Changes when a person is needed for something else. */ key: string; seconds?: number }

/** What a run comes to, for somebody who was not there. */
export function runState({ run, snapshot, steps, events }: RunDetail): RunState {
  const doc = executableDoc(snapshot), nodes = new Map(doc.nodes.map((node) => [node.id, node])), latest = new Map<string, StepVisit>();
  for (const step of steps) if ((latest.get(step.node_id)?.visit ?? 0) <= step.visit) latest.set(step.node_id, step);
  const work = doc.nodes.filter(isWork);
  const named = (step: { node_id: string }) => nodes.get(step.node_id)?.title.trim() || { source: '이름 없는 단계' };
  const noteFor = (source: string, ...values: NonNullable<AutomationMessage['values']>) => withNote({ source, ...(values.length && { values }) });
  const live = [...latest.values()].filter(({ status, node_id }) => !over.has(status) && isWork(nodes.get(node_id)));
  const seconds = Math.max(0, Math.round((Date.parse(run.updated_at) - Date.parse(run.created_at)) / 1000));
  if (run.status === 'cancelled') return { state: 'stopped', ...noteFor('직접 멈췄습니다'), key: 'stopped', seconds };
  if (run.status === 'failed') {
    const event = events?.findLast(({ type }) => type === 'run_failed');
    const cause = whyFailed(event);
    const failed = event?.node_id === null && cause ? undefined :
      [...latest.values()].reverse().find(({ status }) => status === 'failed' || status === 'rejected');
    const reason = failed?.errorText ?? (failed?.error ? firstLine(failed.error) : cause);
    const note = !failed ? (reason ? noteFor('{0}', reason) : noteFor('끝까지 가지 못했습니다')) : reason
      ? noteFor('‘{0}’에서 멈춤 · {1}', named(failed), reason) : noteFor('‘{0}’에서 멈춤', named(failed));
    return { state: 'failed', ...note, key: 'failed', seconds };
  }
  if (run.status === 'completed') {
    const missed = notMet(doc, latest);
    return missed ? { state: 'skipped', ...withNote(missed), key: 'skipped', seconds } : { state: 'done', key: 'done', seconds };
  }
  const count = [...latest.values()].filter(({ status, node_id }) => status === 'done' && isWork(nodes.get(node_id))).length;
  const asks = live.filter(({ status, node_id }) => status === 'waiting_approval' || status === 'needs_check' || status === 'ready' && nodes.get(node_id)?.agent === 'manual');
  const going = live.filter((step) => !asks.includes(step)), at = (going[0] ?? asks[0]);
  const progress = { at: Math.min(work.length, count + 1), of: work.length, title: at ? nodes.get(at.node_id)!.title : '' };
  // As long as something still goes on by itself, it is running. The person is told when only they are left.
  if (asks.length && !going.length) {
    const [ask] = asks;
    return { state: 'waiting', ...noteFor(ask.status === 'needs_check' ? '‘{0}’ 결과 확인' : ask.status === 'ready' ? '‘{0}’ 직접 하기' : '‘{0}’ 단계', named(ask)), progress, key: 'waiting:' + asks.map(({ node_id, visit, status }) => [node_id, visit, status].join(':')).sort().join(',') };
  }
  return { state: 'running', progress, key: 'running' };
}

const withNote = (noteText: AutomationMessage) => ({ note: automationMessageText(noteText), noteText });

function whyFailed(event: RunDetail['events'][number] | undefined): AutomationMessage | string | undefined {
  const payload = event?.payload as { reasonText?: unknown; reason?: unknown } | null | undefined;
  if (isAutomationMessage(payload?.reasonText)) return payload.reasonText;
  return typeof payload?.reason === 'string' ? firstLine(payload.reason) : undefined;
}
const firstLine = (text: string) => { const line = text.trim().split('\n')[0]; return line.length > 120 ? line.slice(0, 119) + '…' : line; };

/** A decision that led past all the work that hung on it: the condition was not met, and nothing was wrong. A way back for another try is no such work. What was done beside the decision, and not on the way to it, is a result of its own. */
function notMet(doc: ReturnType<typeof executableDoc>, latest: ReadonlyMap<string, StepVisit>): AutomationMessage | undefined {
  const nodes = new Map(doc.nodes.map((node) => [node.id, node]));
  const leads = (from: string, to: (id: string) => boolean, seen = new Set<string>()): boolean => !seen.has(from) && !!seen.add(from) &&
    (to(from) || doc.edges.some((edge) => edge.source === from && leads(edge.target, to, seen)));
  const work = (id: string) => isWork(nodes.get(id));
  for (const node of doc.nodes) {
    if (node.kind !== 'decision') continue;
    const step = latest.get(node.id);
    if (step?.status !== 'done') continue;
    const out = doc.edges.filter((edge) => edge.source === node.id), took = out.filter((edge) => edge.when === step.outcome), other = out.filter((edge) => edge.when !== step.outcome);
    const beside = doc.nodes.some(({ id, kind }) => kind !== 'decision' && work(id) && latest.get(id)?.status === 'done' && !leads(id, (at) => at === node.id));
    if (took.length && !beside && !took.some((edge) => leads(edge.target, work)) && other.some((edge) => leads(edge.target, work) && !leads(edge.target, (id) => id === node.id)))
      return { source: '‘{0}’ · {1}', values: [node.title.trim() || { source: '조건' }, took[0].label.trim() || outcomeText(step.outcome)] };
  }
}
const outcomeText = (outcome: string | null) => outcome === 'true' ? { source: '예' } : outcome === 'false' ? { source: '아니요' } : outcome ?? '';

/** The steps a list names, in the order they are drawn. */
export const workTitles = (nodes: FlowNode[]) => nodes.filter(isWork).map(({ title }) => title.trim() || '이름 없는 단계');
