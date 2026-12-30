import type { AgentTargets } from './agentCommand.ts';
import { DIALOGUE_LIMITS, sendable, withdraw, type Dialogue, type SaidTurn } from './submarineDialogue.ts';

export const NOTE_LIMITS = { notes: 24, text: 160, why: 160, quote: 120, ops: 6, nodes: 6 } as const;

export type NoteKind = 'goal' | 'constraint' | 'decision' | 'question';
export type NoteState = 'open' | 'done' | 'replaced' | 'dropped';

export interface DialogueNote {
  id: string;
  kind: NoteKind;
  text: string;
  why?: string;
  quote: string;
  from: string[];
  basis?: string;
  nodes: string[];
  state: NoteState;
  replaces?: string;
  receipt?: string;
  /** User acceptance of the selected wording in the answer identified by basis. */
  accepted?: { said: string; selection: string };
  /** Version of the dialogue ledger at the last change to this note. */
  v: number;
}

type Grounds = { from: string[]; quote: string; basis?: string };
export type NoteOp =
  | ({ op: 'add'; kind: NoteKind; text: string; why?: string; nodes: string[] } & Grounds)
  | ({ op: 'replace'; note: string; text: string; why?: string; nodes: string[] } & Grounds)
  | ({ op: 'done'; note: string } & Grounds)
  | ({ op: 'drop'; note: string } & Grounds);

export interface NotePatch { base: number; ops: NoteOp[] }
export type NoteRefusal = 'form' | 'quote' | 'stale' | 'gone' | 'basis' | 'full';
export interface NotedDialogue extends Dialogue { notes: DialogueNote[] }

export interface DialogueDecisionAcceptance {
  base: number;
  board: string;
  rev: number;
  said: string;
  quote: string;
  basis: string;
  selection: string;
}

const ID_LIMIT = 200;
const GROUND_FIELDS = ['op', 'from', 'quote', 'basis'];
const BODY_FIELDS = ['text', 'why', 'nodes'];
const ACCEPTANCE_FIELDS = ['base', 'board', 'rev', 'said', 'quote', 'basis', 'selection'];
const KINDS: readonly unknown[] = ['goal', 'constraint', 'decision', 'question'];

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function boundedText(value: unknown, limit: number): value is string {
  return typeof value === 'string' && value.length <= limit && Boolean(value.trim());
}

function ids(value: unknown, limit: number): value is string[] {
  return Array.isArray(value) && value.length <= limit
    && Array.from(value).every((id) => boundedText(id, ID_LIMIT));
}

function validOp(value: unknown): value is NoteOp {
  if (!object(value) || !ids(value.from, DIALOGUE_LIMITS.kept) || !boundedText(value.quote, NOTE_LIMITS.quote)
    || (value.basis !== undefined && !boundedText(value.basis, ID_LIMIT))) return false;
  const fields = [...GROUND_FIELDS];
  switch (value.op) {
    case 'add':
      if (!KINDS.includes(value.kind)) return false;
      fields.push('kind');
      break;
    case 'replace':
    case 'done':
    case 'drop':
      if (!boundedText(value.note, ID_LIMIT)) return false;
      fields.push('note');
      break;
    default:
      return false;
  }
  if (value.op === 'add' || value.op === 'replace') {
    if (!boundedText(value.text, NOTE_LIMITS.text) || !ids(value.nodes, NOTE_LIMITS.nodes)
      || (value.why !== undefined && !boundedText(value.why, NOTE_LIMITS.why))) return false;
    fields.push(...BODY_FIELDS);
  }
  return Object.keys(value).every((key) => fields.includes(key));
}

function citedTurns(d: Dialogue, from: readonly string[]): SaidTurn[] | undefined {
  const ids = new Set(from);
  if (ids.size === 0) return;
  // Pending turns can still be cancelled as a bundle. Failed turns remain valid context.
  const turns = d.said.filter((turn) => ids.has(turn.id) && sendable(turn) && turn.state !== 'open');
  if (turns.length === ids.size) return turns;
}

function citedAnswer(d: Dialogue, id: string) {
  const answer = d.answers.find((entry) => entry.id === id);
  if (!answer || answer.quoted !== undefined) return;
  const turns = citedTurns(d, answer.to);
  if (turns) return { answer, turns };
}

function excerpt(text: string, phrase: string, limit: number): string | undefined {
  const escaped = phrase.trim().split(/\s+/u)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('\\s+');
  const expression = new RegExp(escaped, 'gu');
  for (const [match] of text.matchAll(expression)) {
    if (match.length <= limit) return match;
  }
}

function sequence(id: string): number {
  return Number(id.slice(1));
}

function active(note: DialogueNote): boolean {
  return note.state === 'open' || note.state === 'done';
}

function append(notes: DialogueNote[], note: DialogueNote): boolean {
  if (notes.length >= NOTE_LIMITS.notes) {
    const index = notes.findIndex((entry) => !active(entry));
    if (index === -1) return false;
    notes.splice(index, 1);
  }
  notes.push(note);
  return true;
}

function changeNote(
  d: NotedDialogue, notes: DialogueNote[], op: NoteOp, v: number, index: number,
): NoteRefusal | undefined {
  const prior = op.op === 'add' ? undefined : notes.find((note) => note.id === op.note && active(note));
  if (op.op !== 'add' && !prior) return 'gone';
  // Decision notes come from local adoption and verified receipts.
  if ((op.op === 'add' ? op.kind : prior?.kind) === 'decision') return 'basis';

  const turns = citedTurns(d, op.from);
  if (!turns) return 'quote';
  const basis = op.basis === undefined ? undefined : citedAnswer(d, op.basis);
  if (op.basis !== undefined && !basis) return 'basis';

  const quotes = turns.flatMap((turn) => {
    const quote = excerpt(turn.text, op.quote, NOTE_LIMITS.quote);
    return quote === undefined ? [] : [{ turn, quote }];
  });
  if (quotes.length === 0) return 'quote';
  const source = quotes.findLast(({ turn }) => !basis
    || (sequence(turn.id) > sequence(basis.answer.id) && turn.rev === basis.answer.rev));
  if (!source) return 'basis';
  if (prior?.from.some((id) => sequence(id) >= sequence(source.turn.id))) return 'stale';

  // Persist the answer's dependencies so a later withdrawal still works after ledger eviction.
  const from = [...new Set([...turns.map(({ id }) => id), ...(basis?.turns ?? []).map(({ id }) => id)])];
  if (op.op === 'drop' || op.op === 'done') {
    const note = prior!;
    notes[notes.indexOf(note)] = {
      ...note,
      state: op.op === 'done' ? 'done' : 'dropped',
      from: [...new Set([...note.from, ...from])],
      basis: note.basis ?? op.basis,
      v,
    };
    return;
  }

  // Keep model memory extractive. A real quotation cannot vouch for invented text or reasons.
  const text = excerpt(source.turn.text, op.text, NOTE_LIMITS.text);
  const why = op.why === undefined ? undefined
    : turns.map((turn) => excerpt(turn.text, op.why!, NOTE_LIMITS.why)).find((value) => value !== undefined);
  if (!text || (op.why !== undefined && why === undefined)) return 'quote';

  const entry: DialogueNote = {
    id: 'n' + v + '.' + (index + 1),
    kind: op.op === 'add' ? op.kind : prior!.kind,
    text,
    ...(why !== undefined && { why }),
    quote: source.quote,
    from,
    ...(op.basis !== undefined && { basis: op.basis }),
    nodes: [...new Set(op.nodes)],
    state: 'open',
    ...(prior && { replaces: prior.id }),
    v,
  };
  if (!append(notes, entry)) return 'full';
  if (prior) notes[notes.indexOf(prior)] = { ...prior, state: 'replaced', v };
}

/** The caller checks the current session and request generation before applying a model patch. */
export function applyNotes(d: NotedDialogue, patch: NotePatch): {
  dialogue: NotedDialogue; refused: { index: number; why: NoteRefusal }[];
} {
  const refused: { index: number; why: NoteRefusal }[] = [];
  if (!object(patch) || !Number.isSafeInteger(patch.base) || patch.base < 0
    || !Array.isArray(patch.ops) || patch.ops.length > NOTE_LIMITS.ops) {
    return { dialogue: d, refused: [{ index: 0, why: 'form' }] };
  }
  if (patch.base !== d.v) {
    return { dialogue: d, refused: Array.from(patch.ops, (_, index) => ({ index, why: 'stale' })) };
  }

  const notes = [...d.notes];
  const v = d.v + 1;
  for (const [index, op] of patch.ops.entries()) {
    const why = validOp(op) ? changeNote(d, notes, op, v, index) : 'form';
    if (why) refused.push({ index, why });
  }
  return { dialogue: refused.length === patch.ops.length ? d : { ...d, v, notes }, refused };
}

/**
 * Call from the local user-adoption handler after verifying the current consent session,
 * board revision and explicit selection. Model output enters through applyNotes.
 */
export function noteAcceptedDecision(d: NotedDialogue, given: DialogueDecisionAcceptance): {
  dialogue: NotedDialogue; refused?: NoteRefusal;
} {
  if (!object(given) || !Object.keys(given).every((key) => ACCEPTANCE_FIELDS.includes(key))
    || !Number.isSafeInteger(given.base) || given.base < 0 || !boundedText(given.board, ID_LIMIT)
    || !Number.isSafeInteger(given.rev) || given.rev < 0 || !boundedText(given.said, ID_LIMIT)
    || !boundedText(given.basis, ID_LIMIT) || !boundedText(given.quote, NOTE_LIMITS.quote)
    || !boundedText(given.selection, NOTE_LIMITS.text)) return { dialogue: d, refused: 'form' };

  if (given.base !== d.v || given.board !== d.board
    || d.said.some(({ rev }) => rev > given.rev) || d.answers.some(({ rev }) => rev > given.rev)) {
    return { dialogue: d, refused: 'stale' };
  }
  const said = citedTurns(d, [given.said])?.[0];
  const quote = said && excerpt(said.text, given.quote, NOTE_LIMITS.quote);
  if (!said || !quote) return { dialogue: d, refused: 'quote' };
  if (said.rev !== given.rev) return { dialogue: d, refused: 'stale' };

  const basis = citedAnswer(d, given.basis);
  if (!basis || basis.answer.rev !== given.rev || sequence(said.id) <= sequence(basis.answer.id)) {
    return { dialogue: d, refused: 'basis' };
  }
  const selection = excerpt(basis.answer.text, given.selection, NOTE_LIMITS.text);
  if (!selection) return { dialogue: d, refused: 'basis' };

  const prior = d.notes.find((note) => note.accepted?.said === said.id);
  if (prior) {
    if (prior.basis === basis.answer.id && prior.accepted?.selection === selection && prior.quote === quote) {
      return { dialogue: d };
    }
    return { dialogue: d, refused: 'stale' };
  }

  const v = d.v + 1;
  const notes = [...d.notes];
  if (!append(notes, {
    id: 'n' + v + '.1',
    kind: 'decision',
    state: 'open',
    text: quote,
    quote,
    from: [...basis.turns.map(({ id }) => id), said.id],
    basis: basis.answer.id,
    accepted: { said: said.id, selection },
    nodes: [],
    v,
  })) return { dialogue: d, refused: 'full' };
  return { dialogue: { ...d, v, notes } };
}

function prefix(text: string, limit: number): string {
  const end = (text.codePointAt(limit - 1) ?? 0) > 0xffff ? limit - 1 : limit;
  return text.slice(0, end);
}

/** Records a caller-verified save or undo for this board and consent session. For undo, pass the original receipt ID. */
export function noteReceipt(d: NotedDialogue, given: {
  receipt: string; summary: string; touched: AgentTargets; from: string[]; undone?: boolean;
}): NotedDialogue {
  if (!boundedText(given.receipt, ID_LIMIT)) return d;
  const prior = d.notes.find((note) => note.receipt === given.receipt);
  const v = d.v + 1;
  if (given.undone === true) {
    if (prior?.state !== 'done') return d;
    return { ...d, v, notes: d.notes.map((note) => note === prior ? { ...note, state: 'dropped', v } : note) };
  }
  if (prior || typeof given.summary !== 'string' || !given.summary.trim()
    || !ids(given.from, DIALOGUE_LIMITS.kept)) return d;
  const turns = citedTurns(d, given.from);
  const latest = turns?.at(-1);
  if (!turns || !latest) return d;
  const quote = prefix(latest.text.trim(), NOTE_LIMITS.quote).trimEnd();
  if (!quote) return d;
  const notes = [...d.notes];
  if (!append(notes, {
    id: 'n' + v + '.1',
    kind: 'decision',
    state: 'done',
    text: prefix(given.summary.trim(), NOTE_LIMITS.text).trimEnd(),
    quote,
    from: turns.map(({ id }) => id),
    nodes: [...new Set(given.touched.nodes)].slice(0, NOTE_LIMITS.nodes),
    receipt: given.receipt,
    v,
  })) return d;
  return { ...d, v, notes };
}

export function withdrawWithNotes(d: NotedDialogue, id: string): NotedDialogue {
  const ledger = withdraw(d, id);
  const lostAnswers = new Set(d.answers.filter((answer) => answer.to.includes(id)).map((answer) => answer.id));
  const answers = lostAnswers.size ? ledger.answers.filter((answer) => !lostAnswers.has(answer.id)) : ledger.answers;
  const v = d.v + 1;
  let scrubbed = false;
  const notes = d.notes.map((note): DialogueNote => {
    if (!note.from.includes(id) && (note.basis === undefined || !lostAnswers.has(note.basis))) return note;
    scrubbed = true;
    const { id: noteId, kind, replaces, receipt } = note;
    return {
      id: noteId, kind, state: 'dropped', text: '', quote: '', from: [], nodes: [], v,
      ...(replaces !== undefined && { replaces }),
      ...(receipt !== undefined && { receipt }),
    };
  });
  if (ledger === d && answers === d.answers && !scrubbed) return d;
  return { ...ledger, v, answers, notes: scrubbed ? notes : d.notes };
}
