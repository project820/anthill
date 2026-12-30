import { clearStep, placeStep, type MadeSteps } from './agentPlaces.ts';
import { arrangeStored, turning } from './arrange.ts';
import { edgePort } from './boardLayout.ts';
import { boardCaptions } from './boardCaptions.ts';
import type { BrainTurn } from './brainstorm.ts';
import { changesExecution } from './evidence.ts';
import { isHidden, nodeIndex } from './hidden.ts';
import { olderGroups } from './legacyGroups.ts';
import { lint, lintMessage } from './lint.ts';
import type { AppLocale } from './locale.ts';
import { tr } from './messages.ts';
import { portCalls } from './nodeSize.ts';
import { applyOps } from './ops.ts';
import { shortName } from './privateText.ts';
import { IMPLICIT_INPUT, IMPLICIT_OUTPUT, type FlowDoc, type FlowEdge, type FlowNode, type LayoutDir, type NodeKind, type Op } from './types.ts';

/** What Submarine may ask for. Everything else is refused: deleting, running, settings, other boards. */
export type AgentEdit =
  | { type: 'add'; kind: 'note' | 'draft'; title: string; /** With a line from it. */ after?: string; /** Beside it, without a line. */ near?: string; at?: { x: number; y: number } }
  | { type: 'rename'; id: string; title: string }
  | { type: 'connect'; source: string; target: string }
  /** Puts a new step into that one line. source and target are its ends as they were seen. */
  | { type: 'insert'; edge: string; source: string; target: string; kind: 'draft'; title: string }
  /** Evens out the whole board, or just the flows that these nodes are in. layout turns the whole board. */
  | { type: 'arrange'; nodes?: string[]; layout?: LayoutDir };
/** One step of a plan. An ID may be "$1": what the first step makes, a node where a node is meant and a line where a line is. */
export type AtomicEdit = AgentEdit;
/** Several edits that belong together, in this order. What evens the board out comes last wherever it stands. Shown, saved and taken back as one, or not at all. */
export interface AgentPlan { type: 'plan'; steps: AtomicEdit[] }
/** The one language in which a model edits a board: the ops of the board itself, and evening it out. Where things stand is worked out here. */
export interface ArrangeOp { op: 'arrange'; nodes?: string[]; layout?: LayoutDir }
export type BoardEdit = Op | ArrangeOp;
/** Edits that belong together, in any order. "$1" is the ID of what the first of them adds. */
export interface AgentOps { type: 'edit'; ops: BoardEdit[] }
export type AgentCommand = AgentEdit | AgentPlan | AgentOps | { type: 'undo'; receipt_id?: string } | { type: 'redo'; receipt_id?: string };

export type SubmarineCode = 'disabled' | 'forbidden' | 'shared' | 'busy' | 'stale_session' | 'stale_epoch' | 'stale_proposal' |
  'conflict' | 'undo_blocked' | 'invalid' | 'offline' |
  /** The person did not allow the board to go to the model of the conversation, or that model did not answer. */
  'consent' | 'model';
/**
 * Which things a person agrees to send to the model of the conversation. Goes up with everything that is sent in addition,
 * so that a tab that asked about less cannot send more. 2: what a line says and means, and what was listed, proposed and saved.
 */
export const SUBMARINE_CONTEXT_SCOPE = 2;
export type AgentTier = 'T1' | 'T2' | 'T4';
/** C1 changes what a run does, C2 deletes, many touches more than one thing. */
export type AgentReason = 'C1' | 'C2' | 'many';
export interface AgentTargets { nodes: string[]; edges: string[] }
/** One step of a plan as it came out. node and edge: what it made. */
export interface AgentStep { type: AtomicEdit['type'] | 'delete' | 'change'; summary: string; node?: string; edge?: string }
export interface AgentReceipt { receipt_id: string; flow_id: string; rev: number; type: AgentCommand['type']; summary: string; targets: AgentTargets; /** Only of a plan. */ steps?: AgentStep[]; applied_at: string }
export interface AgentProposal {
  proposal_id: string; digest: string; tier: AgentTier; reasons: AgentReason[]; summary: string; warnings: string[];
  ops: Op[]; targets: AgentTargets; base_rev: number;
  /** Only of a plan, one for each step in the order that was asked for. */
  steps?: AgentStep[];
  /** The whole board is evened out or turned, so all of it is to be seen. */
  whole?: true;
  /** Already saved: the same request arrived twice. */
  receipt?: AgentReceipt;
}
/** Why an edit of the agent cannot be taken back on its own. */
export interface AgentBlock { kind: 'node' | 'edge'; id: string; title: string; message: string }
export interface SubmarineStatus {
  available: boolean;
  reason?: SubmarineCode;
  message?: string;
  /** Submarine is on somewhere. here: in the window that asked. */
  active?: { flow_id: string; here: boolean; started_at: string };
  undo?: AgentReceipt;
  redo?: AgentReceipt;
  /** A conversation can be followed by a model outside this Mac, once the person allows it. */
  luna?: boolean;
  /** The server may advertise this model after the dialogue path is enabled. */
  dialogue?: { model: string };
}

export class CommandError extends Error {
  /** step: which step of a plan it was, counted from 1. */
  constructor(readonly code: Extract<SubmarineCode, 'invalid' | 'conflict'>, message: string, readonly step?: number, readonly sourceMessage = message) { super(message); }
}
/** There is nothing to even out. What was asked for is already so. */
export class AlreadyArranged extends CommandError {
  constructor(message = '이미 가지런합니다.', sourceMessage = message) { super('invalid', message, undefined, sourceMessage); }
}
export function commandError(code: CommandError['code'], locale: AppLocale, source: string, ...values: (string | number)[]): CommandError {
  return new CommandError(code, tr(locale, source, ...values), undefined, tr('ko', source, ...values));
}
let planningLocale: AppLocale = 'ko';
export const currentPlanningLocale = () => planningLocale;

/** The legacy planner is synchronous. Scope its presentation language to this call, including nested plans. */
export function withPlanningLocale<T extends { ops: Op[] }>(locale: AppLocale, plan: () => T): T {
  const before = planningLocale;
  planningLocale = locale;
  try { return plan(); }
  finally { planningLocale = before; }
}

const invalid = (locale: AppLocale, source: string, ...values: (string | number)[]): never => {
  throw commandError('invalid', locale, source, ...values);
};

const COMMAND_FIELDS: Record<AgentCommand['type'], readonly string[]> = {
  add: ['kind', 'title', 'after', 'near', 'at'], rename: ['id', 'title'], connect: ['source', 'target'],
  insert: ['edge', 'source', 'target', 'kind', 'title'], arrange: ['nodes', 'layout'], plan: ['steps'], edit: ['ops'], undo: ['receipt_id'], redo: ['receipt_id'],
};
export const MOST_STEPS = 5;
const MOST_TITLE = 160;
export const MOST_OPS = 40;
/** What a model may set. Settings of a run, places and looks are not in it. */
const TEXTS = { node: { title: MOST_TITLE, body: 20_000 }, edge: { label: MOST_TITLE, description: 4000 } } as const;

/** Reads a command from outside. A field nobody knows refuses the whole command. */
export function parseAgentCommand(value: unknown, locale: AppLocale = 'ko'): AgentCommand {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid(locale, '명령이 올바르지 않습니다.');
  const given = value as Record<string, unknown>, type = given.type as AgentCommand['type'];
  if (typeof type !== 'string' || !Object.hasOwn(COMMAND_FIELDS, type)) return invalid(locale, '서브마린이 하지 않는 일입니다.');
  const unknown = Object.keys(given).find((key) => key !== 'type' && !COMMAND_FIELDS[type].includes(key));
  if (unknown) return invalid(locale, '명령에 쓸 수 없는 항목입니다: {0}', unknown);
  const id = (key: string) => typeof given[key] === 'string' && given[key].trim() ? given[key] : invalid(locale, '{0} 값이 필요합니다.', key);
  const optional = (key: string) => given[key] === undefined ? {} : { [key]: id(key) };
  const title = () => {
    const said = id('title').trim();
    return said.length > MOST_TITLE ? invalid(locale, '이름은 {0}자까지 쓸 수 있습니다.', MOST_TITLE) : said;
  };
  switch (type) {
    case 'add': {
      if (given.kind !== 'note' && given.kind !== 'draft') return invalid(locale, '메모나 생각만 추가할 수 있습니다.');
      if (['after', 'near', 'at'].filter((key) => given[key] !== undefined).length > 1) return invalid(locale, '놓을 자리를 하나만 정하세요.');
      const place = given.at as { x?: unknown; y?: unknown } | null | undefined;
      if (place !== undefined && (!place || !Number.isFinite(place.x) || !Number.isFinite(place.y))) return invalid(locale, '놓을 자리가 올바르지 않습니다.');
      return { type, kind: given.kind, title: title(), ...optional('after'), ...optional('near'), ...(place && { at: { x: place.x as number, y: place.y as number } }) };
    }
    case 'rename': return { type, id: id('id'), title: title() };
    case 'connect': return { type, source: id('source'), target: id('target') };
    case 'insert':
      if (given.kind !== 'draft') return invalid(locale, '선 사이에는 생각만 끼울 수 있습니다.');
      return { type, edge: id('edge'), source: id('source'), target: id('target'), kind: given.kind, title: title() };
    case 'arrange': return { type, ...arranging(given, locale) };
    case 'edit': return { type, ops: parseOps(given.ops, locale) };
    case 'plan': {
      if (!Array.isArray(given.steps) || !given.steps.length || given.steps.length > MOST_STEPS) return invalid(locale, '한 번에 1개에서 {0}개까지 묶을 수 있습니다.', MOST_STEPS);
      const steps: AtomicEdit[] = [];
      for (const raw of given.steps) steps.push(atStep(steps.length + 1, () => {
        const step = parseAgentCommand(raw, locale);
        if (step.type === 'plan' || step.type === 'edit' || step.type === 'undo' || step.type === 'redo') return invalid(locale, '다른 일과 묶을 수 없는 명령입니다.');
        mapIds(step, (id, slot) => {
          if (!id.startsWith('$')) return id;
          const made = /^\$[1-9]\d*$/.test(id) ? steps[Number(id.slice(1)) - 1] : undefined;
          if (!made || !makes(made, slot)) invalid(locale, '앞 단계에서 만들지 않은 것을 가리켰습니다: {0}', id.slice(0, 20));
          return id;
        });
        return step;
      }));
      return { type, steps };
    }
    default: return { type, ...optional('receipt_id') };
  }
}

/** What is to be evened out, and which way the board is to run. */
export function arranging({ nodes, layout }: { nodes?: unknown; layout?: unknown }, locale: AppLocale = 'ko'): Omit<ArrangeOp, 'op'> {
  if (nodes !== undefined && (!Array.isArray(nodes) || !nodes.length || nodes.some((one) => typeof one !== 'string' || !one.trim()))) return invalid(locale, '정리할 노드 목록이 올바르지 않습니다.');
  if (layout !== undefined && layout !== 'LR' && layout !== 'TB') return invalid(locale, '방향은 가로나 세로만 고를 수 있습니다.');
  return { ...(nodes !== undefined && { nodes: nodes as string[] }), ...(layout !== undefined && { layout }) };
}

/** The ops of Submarine. Anything beyond titles, texts, thoughts, notes and lines refuses all of them. */
function parseOps(given: unknown, locale: AppLocale): BoardEdit[] {
  if (!Array.isArray(given) || !given.length || given.length > MOST_OPS) return invalid(locale, '한 번에 1개에서 {0}개까지 고칠 수 있습니다.', MOST_OPS);
  const record = (value: unknown, known: readonly string[]) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid(locale, '편집이 올바르지 않습니다.');
    const strange = Object.keys(value).find((key) => !known.includes(key));
    return strange ? invalid(locale, '편집에 쓸 수 없는 항목입니다: {0}', strange) : value as Record<string, unknown>;
  };
  /** Whether that one of the ops makes a node or a line. */
  const made = (id: string, slot: 'node' | 'edge') => /^\$[1-9]\d*$/.test(id) && (given[Number(id.slice(1)) - 1] as Record<string, unknown> | null)?.op === slot + '.add';
  const ref = (value: unknown, slot: 'node' | 'edge') => typeof value !== 'string' || !value.trim() ? invalid(locale, '고칠 대상이 필요합니다.') :
    value.startsWith('$') && !made(value, slot) ? invalid(locale, '이 편집에서 만들지 않은 것을 가리켰습니다: {0}', value.slice(0, 20)) : value;
  const texts = (values: Record<string, unknown>, kind: 'node' | 'edge') => Object.fromEntries(Object.entries(TEXTS[kind]).flatMap(([key, most]) => {
    const value = values[key];
    if (value === undefined) return [];
    if (typeof value !== 'string' || key === 'title' && !value.trim()) return invalid(locale, '{0} 값이 필요합니다.', key);
    if (value.length > most) return invalid(locale, key === 'title' || key === 'label' ? '이름은 {0}자까지 쓸 수 있습니다.' : '글은 {0}자까지 쓸 수 있습니다.', most);
    return [[key, key === 'body' ? value : value.trim()]];
  }));
  const kind = (value: unknown) => value === undefined ? {} : value === 'note' || value === 'draft' ? { kind: value as 'note' | 'draft' } : invalid(locale, '메모나 생각만 만들 수 있습니다.');
  return given.map((raw, i): BoardEdit => {
    const type = (raw as { op?: unknown } | null)?.op, own = (value: unknown) => value === '$' + (i + 1) ? value : invalid(locale, '새로 만드는 것의 이름이 올바르지 않습니다.');
    switch (type) {
      case 'node.add': {
        const node = record(record(raw, ['op', 'node']).node, ['id', 'kind', 'title', 'body']);
        if (node.title === undefined) return invalid(locale, '{0} 값이 필요합니다.', 'title');
        return { op: type, node: { id: own(node.id), kind: 'draft', ...kind(node.kind), ...texts(node, 'node') } };
      }
      case 'node.update': {
        const { id, set } = record(raw, ['op', 'id', 'set']), values = record(set, ['title', 'body', 'kind']);
        return { op: type, id: ref(id, 'node'), set: { ...kind(values.kind), ...texts(values, 'node') } };
      }
      case 'edge.add': {
        const edge = record(record(raw, ['op', 'edge']).edge, ['id', 'source', 'target', 'source_port', 'target_port', 'label', 'description']);
        const port = (key: 'source_port' | 'target_port') => edge[key] === undefined ? {} : typeof edge[key] === 'string' && edge[key].trim() ? { [key]: edge[key] } : invalid(locale, '연결점이 올바르지 않습니다.');
        return { op: type, edge: { id: own(edge.id), source: ref(edge.source, 'node'), target: ref(edge.target, 'node'), ...port('source_port'), ...port('target_port'), ...texts(edge, 'edge') } };
      }
      case 'edge.update': {
        const { id, set } = record(raw, ['op', 'id', 'set']), values = record(set, ['source', 'target', 'label', 'description']);
        return { op: type, id: ref(id, 'edge'), set: { ...texts(values, 'edge'), ...(values.source !== undefined && { source: ref(values.source, 'node') }), ...(values.target !== undefined && { target: ref(values.target, 'node') }) } };
      }
      case 'node.delete': return { op: type, id: ref(record(raw, ['op', 'id']).id, 'node') };
      case 'edge.delete': return { op: type, id: ref(record(raw, ['op', 'id']).id, 'edge') };
      case 'arrange': {
        const how = arranging(record(raw, ['op', 'nodes', 'layout']), locale);
        how.nodes?.forEach((id) => ref(id, 'node'));
        return { op: type, ...how };
      }
      default: return invalid(locale, '서브마린이 하지 않는 일입니다.');
    }
  });
}

/** Says which step it was when one of a plan is refused. */
export function atStep<T>(step: number, work: () => T): T {
  try { return work(); }
  catch (error) { throw error instanceof CommandError && !(error instanceof AlreadyArranged) ? new CommandError(error.code, error.message, step, error.sourceMessage) : error; }
}
/** Whether an edit makes a node or a line of its own. */
export function makes(edit: AtomicEdit, slot: 'node' | 'edge') {
  return edit.type === 'insert' || (slot === 'node' ? edit.type === 'add' : edit.type === 'connect' || edit.type === 'add' && edit.after !== undefined);
}
/** The same edit with each ID in it replaced. */
export function mapIds(edit: AtomicEdit, to: (id: string, slot: 'node' | 'edge') => string): AtomicEdit {
  switch (edit.type) {
    case 'add': return { ...edit, ...(edit.after !== undefined && { after: to(edit.after, 'node') }), ...(edit.near !== undefined && { near: to(edit.near, 'node') }) };
    case 'rename': return { ...edit, id: to(edit.id, 'node') };
    case 'connect': return { ...edit, source: to(edit.source, 'node'), target: to(edit.target, 'node') };
    case 'insert': return { ...edit, edge: to(edit.edge, 'edge'), source: to(edit.source, 'node'), target: to(edit.target, 'node') };
    case 'arrange': return { ...edit, ...(edit.nodes && { nodes: edit.nodes.map((id) => to(id, 'node')) }) };
  }
}

// ---------------- 등급 ----------------
const PLACE = ['x', 'y', 'w', 'h', 'pinned', 'order', 'collapsed', 'room'] as const;
/** Fields that only say where a node stands or how it is folded. */
export const PLACE_FIELDS: readonly string[] = PLACE;
/** Moves a node and does nothing else to it. */
export const onlyPlaces = (op: Op) => op.op === 'node.update' && Object.keys(op.set).every((key) => PLACE_FIELDS.includes(key));
/**
 * The only place that decides how much an edit weighs. In this version every tier is shown first and saved
 * by the button, so a tier changes what is said about an edit. It never opens a way around the button.
 */
export const GRADE_RULES = {
  'node.add': { note: 'T1', draft: 'T1', draftInRun: 'T2', other: 'T4' },
  'node.update': { thought: 'T1', other: 'T2' },
  'node.delete': 'T2', 'edge.add': 'T2', 'edge.update': 'T2', 'edge.delete': 'T2', 'flow.update': 'T4', many: 'T2',
} as { 'node.add': Record<'note' | 'draft' | 'draftInRun' | 'other', AgentTier>; 'node.update': Record<'thought' | 'other', AgentTier> } &
  Record<'node.delete' | 'edge.add' | 'edge.update' | 'edge.delete' | 'flow.update' | 'many', AgentTier>;
export type GradeRules = typeof GRADE_RULES;

/** parent only says below which node a node is drawn. */
const NODE_FIELDS = new Set<string>(['title', 'titleLiteral', 'displayTitle', 'body', 'parent', ...PLACE]);
const ADD_FIELDS = new Set<string>([...NODE_FIELDS, 'id', 'kind', 'parent', 'group']);
const EDGE_FIELDS = new Set(['id', 'source', 'target', 'label', 'description', 'source_port', 'target_port', 'style', 'type', 'relation', 'bend']);
export const thought = (kind?: NodeKind) => kind === 'note' || kind === 'draft';

/** back: it takes an edit back or makes it anew, so it may name everything that stood there before. */
export function gradeOps(doc: FlowDoc, ops: Op[], rules: GradeRules = GRADE_RULES, back = false, locale: AppLocale = 'ko'): { tier: AgentTier; reasons: AgentReason[] } {
  const known = (value: object, fields: ReadonlySet<string>) => {
    const field = Object.keys(value).find((key) => !fields.has(key));
    if (field && !back) invalid(locale, '편집에 쓸 수 없는 항목입니다: {0}', field);
  };
  const reasons = new Set<AgentReason>(), tiers: AgentTier[] = [], touched = new Set<string>();
  // Making room for an edit weighs nothing beside the edit itself.
  const edits = ops.filter((op) => !onlyPlaces(op));
  for (const op of edits.length ? edits : ops) {
    switch (op.op) {
      case 'node.add': {
        known(op.node, ADD_FIELDS);
        const kind = op.node.kind ?? 'draft';
        tiers.push(rules['node.add'][kind === 'note' ? 'note' : kind !== 'draft' && !back ? 'other' : kind === 'draft' && doc.flow.mode === 'concept' ? 'draft' : 'draftInRun']);
        touched.add(op.node.id);
        break;
      }
      case 'node.update': {
        const own = thought(doc.nodes.find((node) => node.id === op.id)?.kind), { kind, ...set } = op.set;
        known(own && (kind === undefined || thought(kind)) ? set : op.set, NODE_FIELDS);
        tiers.push(rules['node.update'][own ? 'thought' : 'other']);
        // A run hands the title and the text of a step to whoever does it.
        if (!own && Object.keys(op.set).some((key) => key !== 'parent' && !PLACE_FIELDS.includes(key))) reasons.add('C1');
        touched.add(op.id);
        break;
      }
      case 'edge.add': known(op.edge, EDGE_FIELDS); tiers.push(rules[op.op]); touched.add(op.edge.id); break;
      case 'edge.update': known(op.set, EDGE_FIELDS); tiers.push(rules[op.op]); touched.add(op.id); break;
      case 'node.delete': case 'edge.delete': tiers.push(rules[op.op]); touched.add(op.id); break;
      // Turning the board is part of evening it out. Any other setting of it is not for an agent.
      case 'flow.update': tiers.push(Object.keys(op.set).every((key) => key === 'layout' || key === 'arrange' && op.set.arrange === 'free') ? rules.many : rules[op.op]); break;
      default: invalid(locale, '지원하지 않는 편집입니다.');
    }
    if (op.op.endsWith('.delete')) reasons.add('C2');
    else if (changesExecution(op, doc)) reasons.add('C1');
  }
  if (touched.size > 1) { reasons.add('many'); tiers.push(rules.many); }
  return { tier: tiers.includes('T4') ? 'T4' : tiers.includes('T2') ? 'T2' : 'T1', reasons: [...reasons] };
}

// ---------------- 편집 계획 ----------------
/** What the board shows as the name, which is not always the stored title. */
export function shownTitles(doc: FlowDoc, turns: readonly BrainTurn[] = []) {
  return new Map(boardCaptions(doc, turns).nodes.map((node) => [node.id, node.displayTitle ?? node.title]));
}

/** Mistakes in a drawing that no later step repairs. Unfinished paths are only mentioned. */
const REFUSED = new Set(['start_incoming', 'end_outgoing', 'when_missing', 'when_unknown', 'when_not_allowed', 'approval_when', 'unknown_port', 'dangling_edge', 'bad_group', 'group_cycle', 'duplicate_port']);

/** What a line may carry and still be made into two. Anything else is about the line as a whole and would be wrong on a half. */
const DIVISIBLE = new Set(['id', 'source', 'target', 'label', 'labelLiteral', 'when', 'source_port', 'target_port', 'style', 'type', 'relation', 'bend']);
export const crowded = (nodes: FlowNode[], place: { x: number; y: number }) => nodes.some((node) => Math.abs(node.x - place.x) < 210 && Math.abs(node.y - place.y) < 90);

/** Refuses a line that a step cannot be put into. told: what it says of itself stays on its first part, so that is no reason. */
export function divisible(line: FlowEdge, source: FlowNode, target: FlowNode, turns: readonly BrainTurn[], told = false, locale: AppLocale = 'ko') {
  if (source.id === target.id) invalid(locale, '같은 노드로 돌아오는 선에는 끼울 수 없습니다.');
  if (source.kind === 'group' || target.kind === 'group' || (source.group ?? null) !== (target.group ?? null)) invalid(locale, '그룹이나 그룹 경계를 넘는 선에는 보드에서 직접 끼워 주세요.');
  if (Object.entries(line).some(([key, value]) => value !== undefined && !DIVISIBLE.has(key) && !(told && key === 'description')) || line.relation !== undefined && line.relation !== '자유') invalid(locale, '뜻이 적힌 선이라 나누면 내용이 달라집니다. 보드에서 직접 끼워 주세요.');
  if (quotedLine(line.id, turns)) invalid(locale, '원문에서 나온 선입니다. 나누면 원문과의 연결이 끊어집니다.');
  const from = source.outputs?.find((port) => port.id === line.source_port) ?? source.outputs?.[0], to = target.inputs?.find((port) => port.id === line.target_port) ?? target.inputs?.[0];
  if (from?.schema || to?.schema || target.each) invalid(locale, '정해진 형식의 값이 오가는 선입니다. 보드에서 직접 끼워 주세요.');
}
/** Whether a line stands for a part of a text that was taken apart. */
export const quotedLine = (id: string, turns: readonly BrainTurn[]) => turns.some((turn) => turn.outline && !turn.outline.undone && turn.outline.parts.some((part) => part.edgeId === id));
/** Whether a node may be drawn below another one than now. What was said about it or anything below it is tied to where it hangs. */
export function mayHang(doc: FlowDoc, target: string, turns: readonly BrainTurn[]): boolean {
  const parents = new Map(doc.nodes.map((node) => [node.id, node.parent])), below = (id: string | null | undefined) => {
    for (const seen = new Set<string>(); id && !seen.has(id); id = parents.get(id)) { if (id === target) return true; seen.add(id); }
    return false;
  };
  return !turns.some((turn) => below(turn.targetId) || turn.outline?.parts.some((part) => part.nodeId === target));
}
export type LinePorts = Pick<FlowEdge, 'source_port' | 'target_port'>;
/** Where a line is joined to a node. One that does not say so is joined to the first port. */
export const joinedAt = (line: LinePorts, end: 'source' | 'target', node?: Pick<FlowNode, 'inputs' | 'outputs'>) => line[end === 'source' ? 'source_port' : 'target_port'] ?? (end === 'source' ? node?.outputs : node?.inputs)?.[0]?.id ?? (end === 'source' ? IMPLICIT_OUTPUT : IMPLICIT_INPUT);
/**
 * A line that may be drawn between these two. kept: it is this one, led elsewhere, so that its condition goes with it. ports: where it is to be joined.
 * Where that is left open and there is a choice, it goes to what is called the same, then to what is still free, then to the first.
 */
export function newLine(doc: FlowDoc, source: FlowNode, target: Pick<FlowNode, 'id' | 'kind' | 'group' | 'inputs'>, id: string, kept?: FlowEdge, ports: LinePorts = {}, locale: AppLocale = 'ko'): FlowEdge {
  if (source.id === target.id) invalid(locale, '같은 노드끼리는 이을 수 없습니다.');
  if (source.kind === 'group' || target.kind === 'group' || (source.group ?? null) !== (target.group ?? null)) invalid(locale, '그룹이나 그룹 경계를 넘는 선은 보드에서 직접 이어 주세요.');
  // A branch that says its result needs no other condition. Which one is meant is not guessed.
  if (!kept && (source.kind === 'decision' || source.kind === 'approval') && !source.outputs?.some(({ id, when }) => when && id === ports.source_port)) invalid(locale, ports.source_port === undefined && source.outputs?.some(({ when }) => when) ? '결과에 따라 나뉘는 연결점입니다. 어느 연결점에서 이을지 정해 주세요.' : '갈래가 나뉘는 노드의 선은 조건이 필요합니다. 보드에서 직접 이어 주세요.');
  // A node without ports of its own has one on each side, which goes by a name of its own.
  const asked = { from: ports.source_port === IMPLICIT_OUTPUT && !source.outputs?.length ? undefined : ports.source_port, to: ports.target_port === IMPLICIT_INPUT && !target.inputs?.length ? undefined : ports.target_port };
  const open = !kept && asked.from === undefined, start = asked.from ?? joinedAt(kept ?? {}, 'source', source);
  const from = (source.outputs ?? []).filter((port) => open || port.id === start), to = (target.inputs ?? []).filter((port) => asked.to === undefined || port.id === asked.to);
  if (asked.from !== undefined && !from.length || asked.to !== undefined && !to.length) invalid(locale, '연결점을 찾을 수 없습니다.');
  const there = doc.edges.filter((edge) => edge.source === source.id && edge.target === target.id), named = ports.source_port !== undefined || ports.target_port !== undefined || !!kept && (source.outputs?.length ?? 0) > 1;
  // Asked for once more without a word on where, it would only be drawn twice.
  if (there.length && !named) invalid(locale, (source.outputs?.length ?? 0) > 1 || (target.inputs?.length ?? 0) > 1 ? '이미 이어져 있습니다. 다른 연결점끼리 더 이으려면 어느 연결점인지 정해 주세요.' : '이미 이어져 있습니다.');
  // Nor may one be drawn twice because only one of its ends was said again.
  if (!kept && (asked.from === undefined || asked.to === undefined) && there.some((edge) => (asked.from === undefined || joinedAt(edge, 'source', source) === asked.from) && (asked.to === undefined || joinedAt(edge, 'target', target) === asked.to))) invalid(locale, '이미 이어져 있습니다. 다른 연결점끼리 더 이으려면 양쪽 연결점을 모두 정해 주세요.');
  type Side = NonNullable<FlowNode['inputs']>[number] | undefined;
  const sides = (list: Side[]) => list.length ? list : [undefined];
  const free = sides(from).flatMap((out) => sides(to).map((into) => ({ out, into }))).filter(({ out, into }) => !there.some((edge) =>
    joinedAt(edge, 'source', source) === (out?.id ?? start) && joinedAt(edge, 'target', target) === (into?.id ?? IMPLICIT_INPUT)));
  if (!free.length) invalid(locale, '이미 이어져 있습니다.');
  const fit = free.filter(({ out, into }) => !out?.schema || !into?.schema || JSON.stringify(out.schema) === JSON.stringify(into.schema));
  if (!fit.length) invalid(locale, '값 형식이 서로 다릅니다.');
  // A port that only counts for one result is not for anyone but the person to choose.
  const plain = fit.filter(({ out }) => !open || from.length < 2 || !out?.when);
  if (!plain.length) invalid(locale, '결과에 따라 나뉘는 연결점입니다. 어느 연결점에서 이을지 정해 주세요.');
  const used = (end: 'source' | 'target', node: Pick<FlowNode, 'id' | 'inputs'>, port: Side) => Number(!!port && doc.edges.some((edge) => edge[end] === node.id && joinedAt(edge, end, node) === port.id));
  const cost = ({ out, into }: typeof plain[number]) => (out?.label.trim() && out.label.trim() === into?.label.trim() ? 0 : 4) + 2 * used('target', target, into) + used('source', source, out);
  const { out, into } = plain.reduce((best, one) => cost(one) < cost(best) ? one : best);
  return { id, source: source.id, target: target.id, label: '', ...(out && { source_port: out.id }), ...(into && { target_port: into.id }) };
}
/** What the port is called that a line is joined to, where there are several on that side. The inner side of a group has ports of its own. */
export function calledAt(doc: FlowDoc, line: FlowEdge, end: 'source' | 'target', locale: AppLocale = 'ko'): string | undefined {
  const node = doc.nodes.find(({ id }) => id === line[end]);
  if (!node) return undefined;
  const at = edgePort(doc, line, end), side = (end === 'source') !== at.inner ? 'out' : 'in';
  const field = side === 'in' ? 'inputs' : 'outputs', ports = node[field] ?? [];
  if (ports.length <= 1) return undefined;
  if (locale === 'ko') return portCalls(node, side).find(({ id }) => id === at.id)?.name;
  const source = side === 'in' ? '입력 {0}' : '출력 {0}';
  const shown = ports.map((port, index) => {
    const label = port.label.trim(), automatic = port.labelLiteral === false && /^(?:입력|출력) (\d+)$/u.exec(label);
    return { ...port, label: label && !automatic ? label : tr(locale, source, automatic ? automatic[1] : index + 1) };
  });
  // Localized defaults can also match a literal label, so disambiguate the displayed list.
  const calls = portCalls({ [field]: shown }, side), index = calls.findIndex(({ id }) => id === at.id);
  if (index < 0) return undefined;
  const call = calls[index].name, label = shown[index].label;
  return call === label ? label : tr(locale, '{0} ({1}번째){2}', label, index + 1, call.match(/\**$/)![0]);
}
/** Which ports a line is joined to, where a node has several: so that a person sees it before it is saved. Nothing of a line that runs to what is folded away. */
export function jointsOf(doc: FlowDoc, line: FlowEdge, name: (id: string) => string, locale: AppLocale = 'ko'): string[] {
  if (doc.nodes.some((node) => (node.id === line.source || node.id === line.target) && isHidden(doc, node))) return [];
  return (['source', 'target'] as const).flatMap((end) => {
    const call = calledAt(doc, line, end, locale);
    return call ? [tr(locale, '{0}의 {1}', name(line[end]), call)] : [];
  });
}
export const jointWords = (joints: readonly string[], locale: AppLocale = 'ko') => joints.length ? tr(locale, ' (연결점 · {0})', [...new Set(joints)].join(', ')) : '';
/** The text a node came from keeps its own words. Only the shown name changes, as on the board itself. */
export function renaming(node: FlowNode, title: string, turns: readonly BrainTurn[]): { displayTitle: string } | { title: string } {
  const quoted = node.displayTitle !== undefined || turns.some((turn) => turn.outline && (turn.targetId === node.id || turn.outline.parts.some((part) => part.nodeId === node.id)));
  return quoted ? { displayTitle: title } : { title };
}
/** Evens the board out as its own button does. Throws when nobody would see a difference. */
export function arrangement(doc: FlowDoc, { nodes, layout }: Omit<ArrangeOp, 'op'>, turns: readonly BrainTurn[], locale: AppLocale = currentPlanningLocale()) {
  const picked = [...new Set(nodes)];
  if (picked.some((id) => !doc.nodes.some((node) => node.id === id))) throw commandError('conflict', locale, '가리킨 노드가 보드에 없습니다. 다시 골라 주세요.');
  if (olderGroups(doc)) invalid(locale, '예전 형식의 그룹 보드입니다. 보드에서 한 번 고치면 말로도 정리할 수 있습니다.');
  const turned = turning(doc, { layout }), some = !turned && picked.length > 0;
  const { ops, shown } = arrangeStored(doc, { layout, ...(some && { only: picked }) }, turns);
  // A change that nobody sees is none.
  if (!ops.length || !turned && !looksOther(shown, applyOps(doc, ops))) {
    const source = layout === 'TB' ? '이미 세로 방향이고 가지런합니다.' : layout === 'LR' ? '이미 가로 방향이고 가지런합니다.' : '이미 가지런합니다.';
    throw new AlreadyArranged(tr(locale, source), source);
  }
  const turnedSummary = layout === 'TB' ? '보드를 세로로 바꿔 정리' : '보드를 가로로 바꿔 정리';
  return { ops, picked: some ? picked : undefined, summary: turned ? tr(locale, turnedSummary) : evenedOut(doc, picked, turns, locale) };
}
function evenedOut(doc: FlowDoc, picked: readonly string[], turns: readonly BrainTurn[], locale: AppLocale) {
  if (!picked.length) return tr(locale, '보드 전체를 가지런히 정리');
  const name = toldApart(doc, shownTitles(doc, turns), picked[0], locale);
  return picked.length > 1 ? tr(locale, '{0} 외 {1}개 쪽 흐름을 가지런히 정리', name, picked.length - 1) : tr(locale, '{0} 쪽 흐름을 가지런히 정리', name);
}
/** What to say where the other edits left nothing to even out: they did it themselves, or nothing has moved. */
export function evenAlready(error: AlreadyArranged, before: FlowDoc, now: FlowDoc, { nodes }: Pick<ArrangeOp, 'nodes'>, turns: readonly BrainTurn[], locale: AppLocale = currentPlanningLocale()): { summary: string; whole?: true } {
  const old = nodeIndex(before), picked = [...new Set(nodes)], about = new Set(picked.length ? picked : now.nodes.map(({ id }) => id));
  for (const id of about) for (const { source, target } of now.edges) { if (source === id) about.add(target); if (target === id) about.add(source); }
  const moved = now.nodes.some((node) => { const was = old.get(node.id); return was && about.has(node.id) && (was.x !== node.x || was.y !== node.y) && !isHidden(now, node); });
  return moved ? { summary: evenedOut(now, picked, turns, locale), ...(!picked.length && { whole: true }) } : { summary: error.message.replace(/[.。]$/, '') };
}

/**
 * The line itself goes on to the new node and keeps its ID, its name, its condition and where it starts. A second one takes
 * the rest of the way. Every other line stays. Where the step stands and what makes room for it is up to placeStep.
 */
function insertOps(doc: FlowDoc, line: FlowEdge, source: FlowNode, target: FlowNode, title: string, ids: { node: string; edge: string }, turns: readonly BrainTurn[], made: MadeSteps | undefined, locale: AppLocale): Op[] {
  divisible(line, source, target, turns, false, locale);
  const group = source.group ?? null, members = doc.nodes.filter((node) => (node.group ?? null) === group);
  const between = target.parent === source.id && mayHang(doc, target.id, turns);
  const { target_port, style, type, relation } = line;
  return roomFor(placeStep(doc, [
    { op: 'node.add', node: { id: ids.node, kind: 'draft', title, body: '', parent: between ? source.id : null, x: source.x, y: source.y,
      order: between ? target.order : Math.max(-1, ...members.map((item) => item.order)) + 1, pinned: false, ...(group && { group }) } },
    { op: 'edge.update', id: line.id, set: { target: ids.node, ...(target_port !== undefined && { target_port: null }), ...(line.bend && { bend: null }) } },
    { op: 'edge.add', edge: { id: ids.edge, source: ids.node, target: target.id, label: '', ...(target_port !== undefined && { target_port }), ...(style && { style }), ...(type !== undefined && { type }), ...(relation && { relation }) } },
    ...(between ? [{ op: 'node.update' as const, id: target.id, set: { parent: ids.node } }] : []),
  ], ids.node, made), locale);
}

const roomFor = (ops: Op[] | undefined, locale: AppLocale): Op[] => ops ?? invalid(locale, '그룹 안에 겹치지 않게 놓을 자리가 없습니다. 그룹 둘레를 비우거나 보드에서 직접 넣어 주세요.');

/** The name of a node. When another node has the same name, a step beside it that tells the two apart comes with it. */
export function toldApart(doc: FlowDoc, titles: ReadonlyMap<string, string>, id: string, locale: AppLocale = 'ko'): string {
  const original = (one: string) => titles.get(one)?.trim() || '이름 없는 노드';
  const name = (one: string) => titles.get(one)?.trim() || tr(locale, '이름 없는 노드');
  const twins = doc.nodes.filter((node) => original(node.id) === original(id)).map((node) => node.id), others = twins.filter((one) => one !== id);
  if (!others.length) return name(id);
  const beside = (one: string) => [
    ...doc.edges.flatMap(({ source, target }) => target === one ? [tr(locale, '{0} 뒤', shortName(name(source)))] : []),
    ...doc.edges.flatMap(({ source, target }) => source === one ? [tr(locale, '{0} 앞', shortName(name(target)))] : []),
  ];
  const own = [...new Set(beside(id))], taken = others.map(beside);
  // One step is enough when no other node of this name stands beside a step called so. Otherwise all of them together may be.
  const alone = own.find((place) => !taken.some((places) => places.includes(place)));
  const whole = own.length && !taken.some((places) => own.every((place) => places.includes(place))) ? own.slice(0, 3).join(', ') : undefined;
  const free = !own.length && taken.every((places) => places.length) ? tr(locale, '이어진 선 없음') : undefined;
  return name(id) + '(' + (alone ?? whole ?? free ?? [...own.slice(0, 1), tr(locale, '같은 이름 {0}개 중 {1}번째', twins.length, twins.indexOf(id) + 1)].join(', ')) + ')';
}

/** The ops for a command on this board as it is now. The same IDs give the same ops. made: what the same request made before. */
export function planEdit(doc: FlowDoc, command: AgentEdit, ids: { node: string; edge: string }, turns: readonly BrainTurn[] = [], made?: MadeSteps, locale: AppLocale = currentPlanningLocale()) {
  const { notes, ...edit } = editOf(doc, command, ids, turns, made, locale);
  return { ...edit, warnings: [...new Set([...notes, ...problems(doc, applyOps(doc, edit.ops), locale)])] };
}

/** What a run would stumble over on the board after and did not on the one before. Some of it is not even proposed. */
export function problems(before: FlowDoc, after: FlowDoc, locale: AppLocale = currentPlanningLocale()): string[] {
  const key = (issue: { code: string; node?: string; edge?: string }) => JSON.stringify([issue.code, issue.node, issue.edge]);
  const known = new Set(lint(before).issues.map(key));
  const found = lint(after).issues.filter((issue) => issue.level === 'error' && !known.has(key(issue)));
  const wrong = found.find((issue) => REFUSED.has(issue.code));
  if (wrong) throw new CommandError('invalid', lintMessage(wrong, locale), undefined, wrong.message);
  return found.map((issue) => lintMessage(issue, locale));
}

/** One edit, before the board it leads to is looked at. notes: what the person should know about it. */
export function editOf(doc: FlowDoc, command: AgentEdit, ids: { node: string; edge: string }, turns: readonly BrainTurn[] = [], made?: MadeSteps, locale: AppLocale = currentPlanningLocale()) {
  const titles = shownTitles(doc, turns);
  const find = (id: string): FlowNode => {
    const node = doc.nodes.find((item) => item.id === id);
    if (!node) throw commandError('conflict', locale, '가리킨 노드가 보드에 없습니다. 다시 골라 주세요.');
    return node;
  };
  const name = (id: string, language: AppLocale = locale) => titles.get(id) || tr(language, '이름 없는 노드');
  const told = (id: string) => toldApart(doc, titles, id, locale);
  let ops: Op[], summary: string, whole: true | undefined;
  const notes: string[] = [];
  const targets: AgentTargets = { nodes: [], edges: [] };
  if (command.type === 'rename') {
    const node = find(command.id), before = name(node.id, 'ko');
    if (before === command.title) invalid(locale, '이미 같은 이름입니다.');
    ops = [{ op: 'node.update', id: node.id, set: renaming(node, command.title, turns) }];
    summary = tr(locale, '이름 변경 · {0} → {1}', told(node.id), command.title);
    targets.nodes.push(node.id);
  } else if (command.type === 'connect') {
    const source = find(command.source), target = find(command.target);
    const edge = newLine(doc, source, target, ids.edge, undefined, undefined, locale);
    ops = [{ op: 'edge.add', edge }];
    summary = tr(locale, '연결 · {0}', told(source.id) + ' → ' + told(target.id)) + jointWords(jointsOf(boardCaptions(doc, turns), edge, told, locale), locale);
    targets.nodes.push(source.id, target.id);
    targets.edges.push(ids.edge);
  } else if (command.type === 'insert') {
    const source = find(command.source), target = find(command.target), edge = doc.edges.find((item) => item.id === command.edge);
    if (edge?.source !== source.id || edge.target !== target.id) throw commandError('conflict', locale, '끼울 선이 없거나 다른 곳으로 이어져 있습니다. 다시 골라 주세요.');
    ops = insertOps(doc, edge, source, target, command.title, ids, turns, made, locale);
    // The two ends tell a line apart, unless another line runs between steps of the same names.
    const likely = doc.edges.some((item) => (item.source !== source.id || item.target !== target.id) && name(item.source, 'ko') === name(source.id, 'ko') && name(item.target, 'ko') === name(target.id, 'ko'));
    const end = likely ? told : name;
    summary = tr(locale, '사이에 추가 · {0}', [end(source.id), command.title, end(target.id)].join(' → '));
    targets.nodes.push(source.id, target.id, ids.node);
    targets.edges.push(edge.id, ids.edge);
    if (edge.when || edge.label) notes.push(tr(locale, '선에 적힌 ‘{0}’은(는) 앞쪽 선에 남습니다.', edge.label || edge.when!));
    if (doc.edges.some((item) => item !== edge && item.source === source.id && item.target === target.id)) notes.push(tr(locale, '같은 두 노드를 잇는 다른 선은 그대로 둡니다.'));
  } else if (command.type === 'arrange') {
    const made = arrangement(doc, command, turns, locale);
    ({ ops, summary } = made);
    if (made.picked) targets.nodes.push(...made.picked); else whole = true;
  } else {
    const by = command.after ?? command.near, anchor = by === undefined ? undefined : find(by);
    if (anchor?.kind === 'group') invalid(locale, '그룹 옆이나 뒤에는 추가할 수 없습니다. 안의 노드를 골라 주세요.');
    const group = anchor?.group ?? null, members = doc.nodes.filter((node) => (node.group ?? null) === group), down = doc.flow.layout === 'TB';
    const place = command.at ? { x: Math.round(command.at.x), y: Math.round(command.at.y) } :
      anchor ? { x: anchor.x + (down ? 0 : 240), y: anchor.y + (down ? 120 : 0) } :
      members.length ? { x: Math.min(...members.map((node) => node.x)), y: Math.max(...members.map((node) => node.y)) + 110 } : { x: 0, y: 0 };
    // The place that was pointed at is kept. One that was worked out moves aside for what is there.
    if (!command.at && command.after === undefined) while (crowded(members, place)) {
      if (down && anchor) place.x += 230; else place.y += 110;
    }
    const node = { id: ids.node, kind: command.kind, title: command.title, body: '', parent: command.after ?? null, ...place,
      order: Math.max(-1, ...members.map((item) => item.order)) + 1, pinned: false, ...(group && { group }) };
    ops = [{ op: 'node.add', node }];
    let joints = '';
    if (command.after !== undefined) {
      const edge = newLine(doc, anchor!, node, ids.edge, undefined, undefined, locale);
      ops.push({ op: 'edge.add', edge });
      joints = jointWords(jointsOf(boardCaptions(doc, turns), edge, told, locale), locale);
      targets.edges.push(ids.edge);
    }
    if (command.after !== undefined && !command.at) ops = roomFor(placeStep(doc, ops, node.id, made), locale);
    else if (made?.again) ops = roomFor(clearStep(doc, ops, node.id, made), locale);
    summary = (command.after !== undefined ? tr(locale, '뒤에 추가 · {0}', told(anchor!.id) + ' → ' + command.title) : tr(locale, command.kind === 'note' ? '메모 추가 · {0}' : '생각 추가 · {0}', command.title)) + joints;
    targets.nodes.push(...(anchor ? [anchor.id] : []), node.id);
  }
  return { ops, summary, targets, notes, ...(whole && { whole }) };
}

/** Whether anything that can be seen of a board stands elsewhere or bends another way. */
function looksOther(before: FlowDoc, after: FlowDoc): boolean {
  const nodes = new Map(before.nodes.map((node) => [node.id, node])), bends = new Map(before.edges.map((edge) => [edge.id, edge.bend]));
  return after.nodes.some((node) => { const was = nodes.get(node.id); return !isHidden(after, node) && (was?.x !== node.x || was.y !== node.y); }) ||
    after.edges.some(({ id, bend }) => JSON.stringify(bends.get(id)) !== JSON.stringify(bend));
}
