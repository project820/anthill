import {
  CONTEXT_LIMITS, parseSubmarineContextReply, SubmarineValidationError, type SubmarineContextCommand, type SubmarineContextEvidence,
} from './submarineContext.ts';
import { DIALOGUE_LIMITS, type AnswerTurn, type SaidTurn } from './submarineDialogue.ts';
import { NOTE_LIMITS, type DialogueNote, type NoteOp, type NotePatch } from './submarineDialogueNotes.ts';
import { WINDOW_LIMITS, type DialogueWindow } from './submarineDialogueWindow.ts';
import {
  parseSubmarineContextOptions, parseSubmarineContextTargets, parseSubmarineMemoryEvents,
  type SubmarineContextOption, type SubmarineMemoryEvent,
} from './submarineMemory.ts';

export const SUBMARINE_DIALOGUE_SCOPE = 3;
export type SpeechAct = 'supplement' | 'correct' | 'question' | 'shift' | 'command';

export interface PointPair {
  turn: string;
  said: string;
  nodes: string[];
  how: 'hover' | 'circle' | 'select';
  sure: boolean;
}

export interface SubmarineDialogueRequest extends DialogueWindow {
  rev: number;
  v: number;
  notes: DialogueNote[];
  events: SubmarineMemoryEvent[];
  pairs: PointPair[];
  focus: string[];
  pending?: string;
  /** Board node IDs whose bodies are local-only for this consent segment. */
  withheld: string[];
  /** Only the presence of stopped words and a withdrawn card. open: a stop or a cancel came after the last answer, so its question and its offer are over. */
  stopped?: { words: boolean; card: boolean; open?: boolean };
}

export interface SubmarineDialogueReply {
  rev: number;
  v: number;
  to: string[];
  acts: { id: string; act: SpeechAct; quote: string; target?: string }[];
  say: { kind: 'opinion' | 'assumption' | 'question'; text: string; nodes: string[] }[];
  facts: { text: string; nodes: string[] }[];
  options?: SubmarineContextOption[];
  edit?: { text: string; command: SubmarineContextCommand; evidence: SubmarineContextEvidence };
  ask?: { text: string; options?: SubmarineContextOption[] };
  notes?: NotePatch;
  /** Requires a verbatim quote from the current bundle and local confirmation of a restorable target. */
  restore?: { what: 'words' | 'card'; quote: string };
  /** The person takes the shown proposal back. Quotes the words of the current bundle that say so. */
  withdraw?: { quote: string };
}

export interface SubmarineDialogueResult extends SubmarineDialogueReply {
  model: string;
  tier?: string;
  elapsedMs: number;
  moved?: true;
}

const ID_LIMIT = 200;
const NOTE_KINDS = ['goal', 'constraint', 'decision', 'question'] as const;
const NOTE_STATES = ['open', 'done', 'replaced', 'dropped'] as const;
const SAID_STATES = ['open', 'answered', 'settled', 'failed'] as const;
const ACTS = ['supplement', 'correct', 'question', 'shift', 'command'] as const;
const PARTS = 12;
const OPTION_TITLE_LIMIT = 400;

function invalid(label: string): never {
  throw new SubmarineValidationError('{0} 형식이 올바르지 않습니다.', [], label);
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid(label);
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return invalid(label);
  return value as Record<string, unknown>;
}

function fields(value: unknown, allowed: readonly string[], label: string): Record<string, unknown> {
  const item = record(value, label);
  if (Object.keys(item).some((key) => !allowed.includes(key))) return invalid(label);
  return item;
}

function words(value: unknown, limit: number, label: string, verbatim = false): string {
  if (typeof value !== 'string' || value.length > limit || !(verbatim ? value.length : value.trim())) return invalid(label);
  return value;
}

function number(value: unknown, label: string, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > max) return invalid(label);
  return value;
}

function bool(value: unknown, label: string): boolean {
  if (typeof value !== 'boolean') return invalid(label);
  return value;
}

function choice<const T extends string>(value: unknown, choices: readonly T[], label: string): T {
  if (!choices.includes(value as T)) return invalid(label);
  return value as T;
}

function list<T>(value: unknown, limit: number, label: string, read: (item: unknown) => T): T[] {
  if (!Array.isArray(value) || value.length > limit) return invalid(label);
  return Array.from(value, read);
}

function distinct<T>(items: T[], label: string): T[] {
  if (new Set(items).size !== items.length) return invalid(label);
  return items;
}

function id(value: unknown): string {
  return words(value, ID_LIMIT, '번호');
}

function ids(value: unknown, limit: number, label: string): string[] {
  return distinct(list(value, limit, label, id), label);
}

function nodes(value: unknown): string[] {
  return ids(value, CONTEXT_LIMITS.focus, '노드 목록');
}

function turnIds(value: unknown, max: number = DIALOGUE_LIMITS.kept): string[] {
  const result = ids(value, max, '발화 번호');
  return result.length ? result : invalid('발화 번호');
}

function budget(items: readonly { text: string }[], max: number, label: string) {
  if (items.reduce((sum, { text }) => sum + text.length, 0) > max) invalid(label);
}

function readSaid(value: unknown, rev: number, current: boolean): SaidTurn {
  const label = '사용자 발화';
  const item = fields(value, ['id', 'text', 'state', 'nodes', 'rev', 'allowed'], label);
  const state = choice(item.state, SAID_STATES, label);
  if (item.allowed !== true || current !== (state === 'open')) return invalid(label);
  return {
    id: id(item.id), text: words(item.text, WINDOW_LIMITS.now, label, true), state, nodes: nodes(item.nodes),
    rev: number(item.rev, '보드 판본', rev), allowed: true,
  };
}

function readAnswer(value: unknown, rev: number): AnswerTurn {
  const label = '이전 답';
  const item = fields(value, ['id', 'to', 'text', 'nodes', 'rev'], label);
  return {
    id: id(item.id), to: turnIds(item.to, DIALOGUE_LIMITS.bundle), text: words(item.text, WINDOW_LIMITS.answer, label),
    nodes: nodes(item.nodes), rev: number(item.rev, '보드 판본', rev),
  };
}

function readOpening(value: unknown): NonNullable<DialogueWindow['opening']> {
  const label = '첫말';
  const item = fields(value, ['id', 'text', 'cut', 'nodes'], label);
  const text = words(item.text, WINDOW_LIMITS.opening, label, true);
  if (item.cut !== undefined && (item.cut !== true || text.length < WINDOW_LIMITS.opening - 1)) return invalid(label);
  return {
    id: id(item.id), text,
    ...(item.cut === true && { cut: true }),
    ...(item.nodes !== undefined && { nodes: nodes(item.nodes) }),
  };
}

function readNote(value: unknown, v: number): DialogueNote {
  const label = '대화 메모';
  const item = fields(value, ['id', 'kind', 'text', 'why', 'quote', 'from', 'basis', 'nodes',
    'state', 'replaces', 'receipt', 'accepted', 'v'], label);
  const kind = choice(item.kind, NOTE_KINDS, label);
  const from = turnIds(item.from);
  const basis = item.basis === undefined ? undefined : id(item.basis);
  const receipt = item.receipt === undefined ? undefined : id(item.receipt);
  const accepted = item.accepted === undefined ? undefined : fields(item.accepted, ['said', 'selection'], label);
  const state = choice(item.state, NOTE_STATES, label);
  if ((kind === 'decision' && !accepted && !receipt) || (kind !== 'decision' && (accepted || receipt))
    || (accepted && (!basis || receipt || !from.includes(id(accepted.said))))) return invalid(label);
  if (receipt && state !== 'done' && state !== 'dropped') return invalid(label);
  if (item.replaces !== undefined && item.replaces === item.id) return invalid(label);
  return {
    id: id(item.id), kind, state, from, nodes: ids(item.nodes, NOTE_LIMITS.nodes, label),
    text: accepted && item.text === '' ? '' : words(item.text, NOTE_LIMITS.text, label),
    quote: item.quote === '' ? '' : words(item.quote, NOTE_LIMITS.quote, label),
    ...(item.why !== undefined && { why: words(item.why, NOTE_LIMITS.why, label) }),
    ...(basis !== undefined && { basis }), ...(receipt !== undefined && { receipt }),
    ...(item.replaces !== undefined && { replaces: id(item.replaces) }),
    ...(accepted && { accepted: { said: id(accepted.said), selection: words(accepted.selection, NOTE_LIMITS.text, label) } }),
    v: number(item.v, '메모 판본', v),
  };
}

function readPair(value: unknown, now: ReadonlyMap<string, SaidTurn>): PointPair {
  const label = '말과 손짓의 짝';
  const item = fields(value, ['turn', 'said', 'nodes', 'how', 'sure'], label);
  const turn = id(item.turn);
  const said = words(item.said, WINDOW_LIMITS.now, label);
  const found = nodes(item.nodes);
  const sure = bool(item.sure, label);
  if (!now.get(turn)?.text.includes(said) || (sure && found.length === 0)) return invalid(label);
  return { turn, said, nodes: found, sure, how: choice(item.how, ['hover', 'circle', 'select'], label) };
}

function readOptions(value: unknown): SubmarineContextOption[] {
  const options = parseSubmarineContextOptions(value);
  for (const raw of value as unknown[]) words(record(raw, '선택 목록').title, OPTION_TITLE_LIMIT, '선택 제목');
  return options;
}

function readStopped(value: unknown): NonNullable<SubmarineDialogueRequest['stopped']> {
  const label = '중지 표시';
  const item = fields(value, ['words', 'card', 'open'], label);
  return { words: bool(item.words, label), card: bool(item.card, label), ...(item.open !== undefined && { open: bool(item.open, label) }) };
}

/** Shape and budgets only. The caller owns the consent segment, board identity and provenance of optional previews. */
export function parseSubmarineDialogueRequest(value: unknown): SubmarineDialogueRequest {
  const label = '대화 요청';
  const item = fields(value, ['rev', 'v', 'now', 'opening', 'before', 'hidden', 'notes', 'events',
    'pairs', 'focus', 'pending', 'withheld', 'stopped'], label);
  const rev = number(item.rev, '보드 판본');
  const v = number(item.v, '대화 판본');
  const now = list(item.now, DIALOGUE_LIMITS.bundle, label, (turn) => readSaid(turn, rev, true));
  if (!now.some(({ text }) => text.trim())) return invalid(label);
  budget(now, WINDOW_LIMITS.now, label);
  const before = list(item.before, 2 * DIALOGUE_LIMITS.kept, '이전 대화', (turn) =>
    Object.hasOwn(record(turn, '이전 대화'), 'to') ? readAnswer(turn, rev) : readSaid(turn, rev, false));
  const timeline = [...now, ...before];
  distinct(timeline.map(({ id }) => id), '대화 번호');
  const byId = new Map(timeline.map((turn) => [turn.id, turn]));
  const current = new Map(now.map((turn) => [turn.id, turn]));
  const opening = item.opening === undefined ? undefined : readOpening(item.opening);
  const first = opening && byId.get(opening.id);
  if (first) {
    if ('to' in first) return invalid('첫말');
    const length = (first.text.codePointAt(WINDOW_LIMITS.opening - 1) ?? 0) > 0xffff
      ? WINDOW_LIMITS.opening - 1 : WINDOW_LIMITS.opening;
    if (opening.text !== first.text.slice(0, length)
      || Boolean(opening.cut) !== (first.text.length > WINDOW_LIMITS.opening)) return invalid('첫말');
  }

  const earlierSaid = before.filter((turn): turn is SaidTurn => !('to' in turn));
  const earlierAnswers = before.filter((turn): turn is AnswerTurn => 'to' in turn);
  budget(earlierSaid, WINDOW_LIMITS.recentSaid + WINDOW_LIMITS.recalled, '이전 발화');
  budget(earlierAnswers, WINDOW_LIMITS.answers, '이전 답');
  if (earlierAnswers.some((answer) => answer.to.some((source) => {
    const turn = byId.get(source);
    return current.has(source) || (turn !== undefined && ('to' in turn || turn.rev > answer.rev));
  }))) return invalid('이전 답 근거');

  const notes = list(item.notes, NOTE_LIMITS.notes, '대화 메모', (note) => readNote(note, v));
  distinct(notes.map(({ id }) => id), '메모 번호');
  budget(notes.map((note) => ({ text: note.text + note.quote + (note.why ?? '') + (note.accepted?.selection ?? '') })),
    WINDOW_LIMITS.notes, '대화 메모');
  if (notes.some((note) => note.from.some((source) => current.has(source) || earlierAnswers.some(({ id }) => id === source))
    || (note.basis !== undefined && (note.basis === opening?.id || current.has(note.basis) || earlierSaid.some(({ id }) => id === note.basis))))) {
    return invalid('대화 메모 근거');
  }

  const events = parseSubmarineMemoryEvents(item.events, rev);
  for (const raw of item.events as unknown[]) {
    const event = record(raw, '대화 사건');
    switch (event.kind) {
      case 'saved':
      case 'undone':
        break;
      case 'listed':
        readOptions(event.items);
        break;
      case 'proposed':
      case 'held':
        words(event.summary, CONTEXT_LIMITS.turn, '카드 설명');
        break;
      default:
        return invalid('대화 사건');
    }
  }
  return {
    rev, v, now, ...(opening && { opening }), before, hidden: number(item.hidden, '빠진 발화 수'), notes, events,
    pairs: list(item.pairs, WINDOW_LIMITS.pairs, '말과 손짓의 짝', (pair) => readPair(pair, current)),
    focus: nodes(item.focus), withheld: ids(item.withheld, DIALOGUE_LIMITS.kept, '가린 본문'),
    ...(item.pending !== undefined && { pending: words(item.pending, CONTEXT_LIMITS.pending, '미리보기') }),
    ...(item.stopped !== undefined && { stopped: readStopped(item.stopped) }),
  };
}

function readAct(value: unknown, to: readonly string[]): SubmarineDialogueReply['acts'][number] {
  const label = '발화 종류';
  const item = fields(value, ['id', 'act', 'quote', 'target'], label);
  const act = choice(item.act, ACTS, label);
  const source = id(item.id);
  if (!to.includes(source) || (item.target !== undefined && (act !== 'correct' || item.target === source))) return invalid(label);
  return {
    id: source, act, quote: words(item.quote, WINDOW_LIMITS.now, label),
    ...(item.target !== undefined && { target: id(item.target) }),
  };
}

function readSay(value: unknown): SubmarineDialogueReply['say'][number] {
  const label = '상담 글';
  const item = fields(value, ['kind', 'text', 'nodes'], label);
  return {
    kind: choice(item.kind, ['opinion', 'assumption', 'question'], label),
    text: words(item.text, CONTEXT_LIMITS.reply, label), nodes: nodes(item.nodes),
  };
}

function readFact(value: unknown): SubmarineDialogueReply['facts'][number] {
  const label = '보드 사실';
  const item = fields(value, ['text', 'nodes'], label);
  return { text: words(item.text, CONTEXT_LIMITS.reply, label), nodes: nodes(item.nodes) };
}

function readEdit(value: unknown, rev: number, acts: SubmarineDialogueReply['acts']): NonNullable<SubmarineDialogueReply['edit']> {
  const label = '편집 제안';
  const item = fields(value, ['text', 'command', 'evidence'], label);
  const text = words(item.text, CONTEXT_LIMITS.reply, label);
  const evidence = fields(item.evidence, ['rev', 'quote', 'targets'], '편집 근거');
  const quote = words(evidence.quote, WINDOW_LIMITS.now, '편집 근거');
  // The words that go on with an open proposal may correct or add to it. A question or another subject never carries an edit.
  if (evidence.rev !== rev || !acts.some((act) => ['command', 'correct', 'supplement'].includes(act.act) && (act.quote.includes(quote) || quote.includes(act.quote)))) return invalid('편집 근거');
  // Scope 2 and scope 3 share the edit allowlist. Neither parser binds a command to the live board.
  const { command } = parseSubmarineContextReply({ kind: 'propose', focus: [], text, command: item.command });
  return {
    text, command: command!,
    evidence: { rev, quote, ...(evidence.targets !== undefined && { targets: parseSubmarineContextTargets(evidence.targets) }) },
  };
}

function readAsk(value: unknown): NonNullable<SubmarineDialogueReply['ask']> {
  const label = '확인 질문';
  const item = fields(value, ['text', 'options'], label);
  return {
    text: words(item.text, CONTEXT_LIMITS.reply, label),
    ...(item.options !== undefined && { options: readOptions(item.options) }),
  };
}

function readNoteOp(value: unknown): NoteOp {
  const label = '메모 변경';
  const item = record(value, label);
  const op = choice(item.op, ['add', 'replace', 'done', 'drop'], label);
  const grounds = ['op', 'from', 'quote', 'basis'];
  const body = ['text', 'why', 'nodes'];
  fields(item, [...grounds, ...(op === 'add' ? ['kind', ...body] : op === 'replace' ? ['note', ...body] : ['note'])], label);
  const from = turnIds(item.from);
  const quote = words(item.quote, NOTE_LIMITS.quote, label);
  const common = { from, quote, ...(item.basis !== undefined && { basis: id(item.basis) }) };
  if (op === 'done' || op === 'drop') return { op, ...common, note: id(item.note) };
  const wording = {
    text: words(item.text, NOTE_LIMITS.text, label), nodes: ids(item.nodes, NOTE_LIMITS.nodes, label),
    ...(item.why !== undefined && { why: words(item.why, NOTE_LIMITS.why, label) }),
  };
  return op === 'add' ? { op, ...common, ...wording, kind: choice(item.kind, NOTE_KINDS, label) }
    : { op, ...common, ...wording, note: id(item.note) };
}

function readPatch(value: unknown, v: number): NotePatch {
  const label = '메모 변경안';
  const item = fields(value, ['base', 'ops'], label);
  if (item.base !== v) return invalid(label);
  return { base: v, ops: list(item.ops, NOTE_LIMITS.ops, label, readNoteOp) };
}

function readRestore(value: unknown): NonNullable<SubmarineDialogueReply['restore']> {
  const label = '다시 묻기';
  const item = fields(value, ['what', 'quote'], label);
  return { what: choice(item.what, ['words', 'card'], label), quote: words(item.quote, WINDOW_LIMITS.now, label) };
}

function readWithdraw(value: unknown): NonNullable<SubmarineDialogueReply['withdraw']> {
  const label = '카드 거두기';
  return { quote: words(fields(value, ['quote'], label).quote, WINDOW_LIMITS.now, label) };
}

/** Strict wire result. Validate model parts independently before assembling this result. */
export function parseSubmarineDialogueResult(value: unknown): SubmarineDialogueResult {
  const label = '대화 응답';
  const item = fields(value, ['rev', 'v', 'to', 'acts', 'say', 'facts', 'options', 'edit', 'ask', 'notes',
    'restore', 'withdraw', 'model', 'tier', 'elapsedMs', 'moved'], label);
  const rev = number(item.rev, '보드 판본');
  const v = number(item.v, '대화 판본');
  const to = turnIds(item.to, DIALOGUE_LIMITS.bundle);
  const acts = list(item.acts, DIALOGUE_LIMITS.bundle, '발화 종류', (act) => readAct(act, to));
  distinct(acts.map(({ id }) => id), '발화 종류');
  const say = list(item.say, PARTS, '상담 글', readSay);
  if (say.length === 0) return invalid('상담 글');
  if (typeof item.elapsedMs !== 'number' || !Number.isFinite(item.elapsedMs) || item.elapsedMs < 0) return invalid('걸린 시간');
  if (item.moved !== undefined && item.moved !== true) return invalid('보드 변경');
  return {
    rev, v, to, acts, say, facts: list(item.facts, PARTS, '보드 사실', readFact),
    ...(item.options !== undefined && { options: readOptions(item.options) }),
    ...(item.edit !== undefined && { edit: readEdit(item.edit, rev, acts) }),
    ...(item.ask !== undefined && { ask: readAsk(item.ask) }),
    ...(item.notes !== undefined && { notes: readPatch(item.notes, v) }),
    ...(item.restore !== undefined && { restore: readRestore(item.restore) }),
    ...(item.withdraw !== undefined && { withdraw: readWithdraw(item.withdraw) }),
    model: words(item.model, ID_LIMIT, '모델'), elapsedMs: item.elapsedMs,
    ...(item.tier !== undefined && { tier: words(item.tier, 100, '등급') }),
    ...(item.moved === true && { moved: true }),
  };
}
