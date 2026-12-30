import { CommandError, type AgentTargets } from './agentCommand.ts';

export type SubmarineContextTarget = { kind: 'node' | 'edge'; id: string };

/** An item without a target is an idea brought up in the conversation. */
export interface SubmarineContextOption {
  number: number;
  title: string;
  target?: SubmarineContextTarget;
}

interface SubmarineMemoryStamp {
  id: string;
  rev: number;
  epoch: number;
  /** Board nodes in the order they were pointed at or discussed. */
  focus: string[];
}

/** In-memory events for the open board. IDs belong to the app and must be aliased before use in a model prompt. */
export type SubmarineMemoryEvent = SubmarineMemoryStamp & (
  | { kind: 'said' | 'answered'; text: string }
  | { kind: 'listed'; items: SubmarineContextOption[] }
  | { kind: 'proposed' | 'held' | 'withdrawn' | 'replaced'; proposal: string; summary: string }
  | { kind: 'stopped' }
  /** The client records a receipt returned by the gate. The server must authenticate it before relying on it. */
  | { kind: 'saved' | 'undone'; receipt: string; created: string[]; touched: AgentTargets }
);

export const SUBMARINE_MEMORY_LIMITS = { events: 12, focus: 12, text: 2000, options: 12 } as const;
const { events: MEMORY_LIMIT, focus: FOCUS_LIMIT, text: TEXT_LIMIT, options: OPTION_LIMIT } = SUBMARINE_MEMORY_LIMITS;
const TARGET_LIMIT = 32;
const ID_LIMIT = 200;
const COMMON = ['kind', 'id', 'rev', 'epoch', 'focus'] as const;

function invalid(name: string): never {
  throw new CommandError('invalid', name + ' 형식이 올바르지 않습니다.');
}

function object(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid(name);
  return value as Record<string, unknown>;
}

function fields(value: Record<string, unknown>, keys: readonly string[], name: string) {
  if (Object.keys(value).some((key) => !keys.includes(key))) invalid(name);
}

function text(value: unknown, maxLength: number, name: string): string {
  if (typeof value !== 'string') return invalid(name);
  const result = value.trim();
  if (!result.length || result.length > maxLength) return invalid(name);
  return result;
}

function count(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) return invalid(name);
  return value;
}

function list<T>(value: unknown, limit: number, name: string, parse: (item: unknown, i: number) => T): T[] {
  if (!Array.isArray(value) || value.length > limit) return invalid(name);
  return Array.from(value, parse);
}

function target(value: unknown): SubmarineContextTarget {
  const name = '대상', item = object(value, name);
  fields(item, ['kind', 'id'], name);
  if (item.kind !== 'node' && item.kind !== 'edge') return invalid(name);
  return { kind: item.kind, id: text(item.id, ID_LIMIT, name) };
}

export function parseSubmarineContextTargets(value: unknown): SubmarineContextTarget[] {
  return list(value, FOCUS_LIMIT, '근거 대상', target);
}

export function parseSubmarineContextOptions(value: unknown): SubmarineContextOption[] {
  const name = '선택 목록';
  return list(value, OPTION_LIMIT, name, (entry, i) => {
    const item = object(entry, name);
    fields(item, ['number', 'title', 'target'], name);
    if (item.number !== i + 1) return invalid(name);
    return { number: i + 1, title: text(item.title, 400, name), ...(item.target !== undefined && { target: target(item.target) }) };
  });
}

function parseEvent(value: unknown, currentRev: number): SubmarineMemoryEvent {
  const name = '대화 사건', item = object(value, name);
  const rev = count(item.rev, '보드 판본');
  if (rev > currentRev) return invalid('보드 판본');
  const ids = (value: unknown, limit: number) => list(value, limit, name, (id) => text(id, ID_LIMIT, name));
  const stamp = { id: text(item.id, ID_LIMIT, name), rev, epoch: count(item.epoch, '작업 번호'), focus: ids(item.focus, FOCUS_LIMIT) };
  const { kind } = item;
  switch (kind) {
    case 'said':
    case 'answered':
      fields(item, [...COMMON, 'text'], name);
      return { ...stamp, kind, text: text(item.text, TEXT_LIMIT, name) };
    case 'listed':
      fields(item, [...COMMON, 'items'], name);
      return { ...stamp, kind, items: parseSubmarineContextOptions(item.items) };
    case 'proposed':
    case 'held':
    case 'withdrawn':
    case 'replaced':
      fields(item, [...COMMON, 'proposal', 'summary'], name);
      return { ...stamp, kind, proposal: text(item.proposal, ID_LIMIT, name), summary: text(item.summary, TEXT_LIMIT, name) };
    case 'stopped':
      fields(item, COMMON, name);
      return { ...stamp, kind };
    case 'saved':
    case 'undone': {
      fields(item, [...COMMON, 'receipt', 'created', 'touched'], name);
      const targets = object(item.touched, '저장 대상');
      fields(targets, ['nodes', 'edges'], '저장 대상');
      const touched = { nodes: ids(targets.nodes, TARGET_LIMIT), edges: ids(targets.edges, TARGET_LIMIT) };
      const created = ids(item.created, TARGET_LIMIT);
      if (created.some((id) => !touched.nodes.includes(id))) return invalid('추가한 노드 목록');
      return { ...stamp, kind, receipt: text(item.receipt, ID_LIMIT, '저장 영수증'), created, touched };
    }
    default: return invalid('대화 사건 종류');
  }
}

/** Checks the shape and board revisions of events. A supplied receipt ID is not proof of a save. */
export function parseSubmarineMemoryEvents(value: unknown, currentRev: number): SubmarineMemoryEvent[] {
  const events = list(value, MEMORY_LIMIT, '대화 사건 목록', (event) => parseEvent(event, currentRev));
  if (new Set(events.map(({ id }) => id)).size !== events.length) return invalid('대화 사건 번호');
  return events;
}

/** Keeps the first copy of an event and the most recent events of the session. */
export function appendSubmarineMemory(events: readonly SubmarineMemoryEvent[], event: SubmarineMemoryEvent): SubmarineMemoryEvent[] {
  const recorded = events.some(({ id }) => id === event.id) ? events : [...events, event];
  return recorded.slice(-MEMORY_LIMIT);
}

/** A list can be picked until another answer, proposal or state transition takes its place. */
export function findSubmarineMemoryOption(
  events: readonly SubmarineMemoryEvent[], number: number, scope: { rev: number; epoch: number },
): SubmarineContextOption | undefined {
  const event = events.findLast(({ kind }) => kind !== 'said');
  if (event?.kind !== 'listed' || event.rev !== scope.rev || event.epoch !== scope.epoch) return;
  return event.items.find((item) => item.number === number);
}
