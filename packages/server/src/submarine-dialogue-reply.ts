import { isDeepStrictEqual } from 'node:util';
import {
  applyNotes, beginDialogue, boardCaptions, CommandError, CONTEXT_LIMITS, NOTE_LIMITS, parseSubmarineContextReply, parseSubmarineDialogueResult, planCommand,
  SUBMARINE_MEMORY_LIMITS, WINDOW_LIMITS,
  type BrainTurn, type FlowDoc, type NoteOp, type SaidTurn, type SubmarineContextCommand, type SubmarineContextOption,
  type SubmarineContextTarget, type SubmarineDialogueReply, type SubmarineDialogueRequest,
} from '@aflow/core';
import { objects } from '../../web/src/submarineConversation.ts';
import { parseIntent, type Ref } from '../../web/src/submarineIntent.ts';
import { compact, HIDDEN, outline, shared, unique, UNSENT, type Outline } from './submarine-context.ts';
import type { DialogueAttestation, DialogueOutline, EditChoice, HeldEdit, OpenEdit, PartialEdit } from './submarine-dialogue.ts';
import { aside, denied as deniedOrdinal, evidence as speechEvidence, hasInsertionAlternative, insertionHasList, insertionList, ordinals, requests, spokenOptionNumber, titleHasListOperator } from './submarine-evidence.ts';
import { callsStep, contradictions, nodesIn, placed, tell, type Fact } from './submarine-relations.ts';
import { dialogueText, correctsSubmarine, currentIntents, inputLocales, restoresSubmarine } from './submarine-language.ts';
import { requestLocale } from './language.ts';
import { describeSpokenEdit } from './submarine-spoken-edit.ts';
import { Mismatch, settle, type Asking } from './submarine-understanding.ts';

const PARTS = 12;
const ACTS = ['supplement', 'correct', 'question', 'shift', 'command'] as const;
const SAY = ['opinion', 'assumption', 'question'] as const;
const NO_PLACE = '편집할 대상과 자리를 어떻게 정할까요?';
const NAME_QUESTION = '새 이름을 무엇으로 할까요?';
const NOT_MADE = '아직 제안을 만들지 못했습니다. ';
const SAY_ANEW = '넣거나 바꿀 것이 있으면 이름과 자리를 말해 주세요.';
const WHICH_NUMBER = '몇 번으로 할까요?';
const NO_SUCH_NUMBER = '말씀하신 번호에 맞는 보기를 찾지 못했습니다. 넣거나 바꿀 것의 이름과 자리를 말해 주세요.';
/** True of a proposal that waits, and of one that the screen just stopped for these words. */
const NOT_CHANGED = '제안을 바꾸지 못했습니다. 바꿀 것이 있으면 새 이름이나 자리를 말해 주세요.';
const NO_CONSULTATION = '확인된 근거로 상담 답을 정리하지 못했습니다.';
const UNSUPPORTED = '삭제, 이동, 실행, 되돌리기는 말로 처리할 수 없습니다.';
const malformed = () => new CommandError('invalid', dialogueText('대화 답의 형식을 확인하지 못했습니다.'));
/** The answer had words, but every sentence named a step that was not sent. */
export class Unshown extends CommandError {
  constructor() { super('invalid', dialogueText('보내지 않은 단계 이름이 든 답은 쓰지 않습니다.')); }
}

type RecordValue = Record<string, unknown>;
function fields(value: unknown, allowed: readonly string[]): RecordValue | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const item = value as RecordValue;
  if (Object.keys(item).some((key) => !allowed.includes(key))) return;
  return item;
}
function words(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string' || value.length > max || !value.trim() || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) return;
  return value.trim();
}
function choice<T extends string>(value: unknown, allowed: readonly T[]): T | undefined {
  return allowed.find((entry) => entry === value);
}
function parts(value: unknown, max = PARTS): unknown[] {
  return Array.isArray(value) ? value.slice(0, max) : [];
}
/**
 * The strict form of the answer makes the model fill in every field. One that is null or an empty text is the same as one that was left out,
 * except where a part of the open edit is told to be changed.
 */
function answerIn(raw: string): unknown {
  try {
    return JSON.parse(raw.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/, '$1'), function (this: unknown, key, value: unknown) {
      const empty = value === null || (value === '' && !(key === 'title' && Object.hasOwn(this as object, 'accept')));
      return empty && key && !Array.isArray(this) ? undefined : value;
    });
  } catch {
    throw malformed();
  }
}
function json(raw: string, keys: readonly string[]): RecordValue {
  if (raw.length > 32_000) throw malformed();
  const item = fields(answerIn(raw), keys);
  if (!item) throw malformed();
  return item;
}

function node(sent: Outline, alias: unknown) {
  return typeof alias === 'string' ? sent.names.get(alias)?.id : undefined;
}
function nodes(sent: Outline, value: unknown, max = PARTS): string[] | undefined {
  if (!Array.isArray(value) || value.length > max) return;
  const ids = value.map((item) => node(sent, item));
  return ids.every((id) => id !== undefined) ? unique(ids) : undefined;
}
type RepairRelation = (sentence: string) => string | undefined;
/** heard are nodes that the person named in words that were sent. Such a name is no guess of the model. */
function visibleText(text: string, sent: DialogueOutline, heard: Iterable<string> = [], repair?: RepairRelation): string | undefined {
  const visible = new Set([...[...sent.names.values()].map(({ id }) => id), ...heard]);
  let unknown = false;
  const aliased = text.replace(/@n\d+/g, (alias) => {
    if (!sent.names.has(alias)) { unknown = true; return ''; }
    return '‘' + sent.board.nodes.find(({ id }) => id === alias)!.title + '’';
  });
  if (unknown || aliased.includes(UNSENT) || /@[ne]\w+|\$\d+/.test(aliased)) return;
  const shown = shared(aliased);
  const unseen = (ids: readonly string[]) => ids.every((id) => !visible.has(id));
  const names = sent.graph.mentions(shown).filter(({ ids }) => unseen(ids));
  if (!names.length) return shown;
  // An everyday word may also be the name of a node that was not sent. Only what tells where that node stands needs the board.
  if (placed(shown, sent, unseen)) return repair?.(shown);
  return names.some(({ name, ids }) => ids.some((id) => sent.withheld.has(id)) && callsStep(shown, name)) ? undefined : shown;
}
/** dropped is told when a sentence cannot be shown. */
function prose(value: unknown, sent: DialogueOutline, max: number = CONTEXT_LIMITS.reply, heard?: Iterable<string>, repair?: RepairRelation, dropped?: () => void): string | undefined {
  const text = words(value, max);
  if (!text) return;
  const safe = text.split(/((?<=[.?!。])\s+|\n)/).map((part, index) => index % 2 || !part ? part : visibleText(part, sent, heard, repair) ?? (dropped?.(), '')).join('').trim();
  return words(safe, max);
}

interface Projection {
  opening?: SubmarineDialogueRequest['opening'];
  now: { id: string; text: string }[];
  before: { id: string; text: string; rev: number; to?: string[] }[];
  memo: { id: string }[];
  events?: { kind: string; items?: { number: number; title: string }[] }[];
  pending?: string;
}

/** Only an explicitly named current subject and a complete, projected side can certify a replacement. */
function groundedRelations(sent: DialogueOutline, now: Projection['now'], used: (nodes: readonly string[]) => void): RepairRelation {
  const { graph } = sent;
  const anchors = unique(now.flatMap(({ text }) => graph.mentions(text).flatMap(({ ids }) => ids.length === 1 ? ids : [])));
  const names = new Map(sent.board.nodes.map(({ id, title }) => [node(sent, id), title]));
  const projected = new Map(sent.board.lines.map(([alias, , , label, details]) =>
    [typeof alias === 'string' ? sent.lines.get(alias)?.id : undefined, { label, when: typeof details === 'object' ? details.when : undefined }]));
  const isNamed = (id: string) => names.get(id) === sent.title(id);
  const proven = new Map<string, string[]>();
  for (const id of anchors) {
    if (!isNamed(id)) continue;
    const subject = graph.nodes.get(id)!;
    for (const side of ['before', 'after'] as const) {
      const edges = side === 'before' ? subject.in : subject.out;
      if (!edges.every((edge) => {
        const wire = projected.get(edge.id);
        return wire && isNamed(edge.source) && isNamed(edge.target) &&
          (edge.label ? wire.label === edge.label : wire.when === graph.edgeCondition(edge.id));
      })) continue;
      const fact = tell({ of: id, side, hops: 1 }, sent);
      if (visibleText(fact, sent) === fact) proven.set(fact, [id, ...graph.focus(id)![side]]);
    }
  }
  return (sentence) => {
    const real = contradictions(sentence, sent)[0]?.proofs.map((fact) => tell(fact, sent)).find((fact) => proven.has(fact));
    if (real) used(proven.get(real)!);
    return real;
  };
}

interface DialogueDraft {
  request: SubmarineDialogueRequest;
  projection: Projection;
  acts: SubmarineDialogueReply['acts'];
  corrections: Pick<SubmarineDialogueReply['acts'][number], 'id' | 'target'>[];
  /** within are the only nodes that this may point at. */
  say: (SubmarineDialogueReply['say'][number] & { repaired?: string; within?: readonly string[] })[];
  facts: Fact[];
  options: SubmarineContextOption[];
  edit: unknown;
  /** Edits that the answer advises or asks about. */
  offer: unknown;
  withdraw?: SubmarineDialogueReply['withdraw'];
  ask?: SubmarineDialogueReply['ask'];
  memory: unknown[];
  /** A sentence or the question of the model could not be shown. */
  lost: boolean;
  restore?: SubmarineDialogueReply['restore'];
}

function excerpt(value: unknown, source: string, sent: string, max: number) {
  const quote = words(value, max);
  return quote && !quote.includes(HIDDEN) && !quote.includes(UNSENT) && source.includes(quote) && sent.includes(quote) ? quote : undefined;
}
type Graph = Outline['graph'];

function linesBeside(graph: Graph, anchor: string, side: string): string[] {
  const [id, extra] = graph.lookup(anchor.trim());
  const node = id && graph.nodes.get(id);
  if (!node || extra) return [];
  return /^(?:앞|이전|직전)$/u.test(side) ? node.in.map(({ source }) => source) : node.out.map(({ target }) => target);
}

/** A displayed label must identify its own node, including when it qualifies a shared name. */
function optionNamesNode(title: string, id: string, sent: Outline): boolean {
  const { graph } = sent;
  const names = graph.mentions(title);
  if (names.length === 1) return names[0].ids.length === 1 && names[0].ids[0] === id;
  if (!names.length) return false;

  const prefixed = /^(.+?)\s+(?:바로\s+)?(앞|뒤|다음|이전|이후|직전)(?:의|에\s+있는)?\s+(.+)$/u.exec(title);
  const parenthesized = /^(.+?)\s*\((.+?)\s+(앞|뒤|다음|이전|이후|직전)(?:[,，]\s*[^()]*)?\)$/u.exec(title);
  const location = parenthesized ? [parenthesized[2], parenthesized[3], parenthesized[1]] : prefixed?.slice(1);
  if (location) {
    const [anchor, side, label] = location, mentions = graph.mentions(label);
    if (mentions.length !== 1) return false;
    const matches = unique(linesBeside(graph, anchor, side)).filter((candidate) => mentions[0].ids.includes(candidate));
    return matches.length === 1 && matches[0] === id;
  }
  const matching = unique(names.flatMap(({ ids }) => ids)).filter((candidate) => sent.placeName(candidate) === title);
  return matching.length === 1 && matching[0] === id;
}

/** A deictic answer about the step next to a named node can only ground that actual neighbour. */
function relativeTopic(text: string, graph: Graph): { nodes: readonly string[]; kept?: string } | undefined {
  const parts = text.trim().split(/\s+말고[\s,]+/u);
  const chosen = /^(.+?)\s+(?:바로\s+)?(앞|뒤|다음|이전|이후|직전)(?:에)?\s+(?:있는|오는|이어지는)\s+(?:거|것|노드|단계)[.!?。]*$/u.exec(parts.at(-1)!);
  if (!chosen) return;
  const found = linesBeside(graph, chosen[1], chosen[2]);
  if (parts.length === 1) return { nodes: found.length === 1 ? found : [] };

  const excluded = /^(.+?)\s+(?:바로\s+)?(앞|뒤|다음|이전|이후|직전)(?:의|에\s+있는)?\s+(.+)$/u.exec(parts[0]);
  if (found.length !== 1 || parts.length !== 2 || !excluded) return { nodes: [], kept: '' };
  const named = graph.lookup(excluded[3]);
  const other = linesBeside(graph, excluded[1], excluded[2]).filter((id) => named.includes(id));
  if (other.length !== 1 || other[0] === found[0]) return { nodes: [], kept: '' };
  return { nodes: found, kept: parts[1] };
}

function readOptions(value: unknown, sent: DialogueOutline): SubmarineContextOption[] {
  const options: SubmarineContextOption[] = [];
  for (const raw of parts(value, SUBMARINE_MEMORY_LIMITS.options)) {
    const item = fields(raw, ['title', 'node']);
    const title = item && prose(item.title, sent, 400);
    const id = item && node(sent, item.node);
    // Removing a wrongly bound numbered item would silently shift the remaining choices.
    if (id && (!title || !optionNamesNode(title, id, sent))) return [];
    if (title && (item?.node === undefined || item.node === null || id !== undefined)) {
      options.push({ title, number: options.length + 1, ...(id && { target: { kind: 'node', id } }) });
    }
  }
  return options;
}
function readAsk(raw: unknown, sent: DialogueOutline, dropped?: () => void): DialogueDraft['ask'] {
  const item = fields(raw, ['text', 'options']);
  const text = item && prose(item.text, sent, undefined, undefined, undefined, dropped);
  if (!text) return;
  const options = readOptions(item.options, sent);
  return { text, ...(options.length && { options }) };
}

/** Asks for the stopped card by itself, also when the model says nothing. */
const asksForCard = (text: string) => restoresSubmarine(text, 'card');
function readRestore(raw: unknown, draft: Pick<DialogueDraft, 'request' | 'projection' | 'acts'>): DialogueDraft['restore'] {
  const item = fields(raw, ['what', 'quote']);
  const what = choice(item?.what, ['words', 'card'] as const);
  if (!item || !what || !draft.request.stopped?.[what]) return;
  // The screen kept one card and shows it again as a preview. The model has to take the last words for a request and for nothing else,
  // and they may not turn anything down. The screen asks for the same.
  if (what === 'card') {
    const { id, text } = draft.request.now.at(-1)!, quote = excerpt(item.quote, text, draft.projection.now.at(-1)!.text, WINDOW_LIMITS.now);
    const mine = draft.acts.filter((act) => act.id === id);
    const asked = asksForCard(text) || (inputLocales().includes('ko') && /[가-힣]/u.test(text) && mine.length > 0 && mine.every(({ act }) => act === 'command') && !refuses(text) && !objects(text));
    return quote && asked ? { what, quote } : undefined;
  }
  // Words that were stopped are sent out again, so asking for them keeps its fixed forms.
  for (const [index, turn] of draft.request.now.entries()) {
    const quote = excerpt(item.quote, turn.text, draft.projection.now[index].text, WINDOW_LIMITS.now);
    const whole = turn.text.trim().replace(/[.?!。]+$/, '');
    if (quote && restoresSubmarine(turn.text, 'words') && (quote === whole || quote === turn.text.trim())) return { what, quote };
  }
}

export function readDialogue(raw: string, sent: DialogueOutline, request: SubmarineDialogueRequest): DialogueDraft {
  const item = json(raw, ['acts', 'say', 'facts', 'options', 'edit', 'offer', 'ask', 'withdraw', 'restore', 'memory']);
  const projection: Projection = JSON.parse(sent.context);
  const originals = new Map(request.now.map((turn, index) => [projection.now[index].id, turn]));
  const acts: DialogueDraft['acts'] = [];
  const corrections: DialogueDraft['corrections'] = [];
  const duplicate = new Set<string>();
  for (const raw of parts(item.acts, request.now.length * 2)) {
    const part = fields(raw, ['id', 'act', 'quote', 'target']);
    const turn = typeof part?.id === 'string' ? originals.get(part.id) : undefined;
    const act = choice(part?.act, ACTS);
    if (!turn || !act || !part) continue;
    if (part.target !== undefined && act !== 'correct') continue;
    const target = typeof part.target === 'string' && sent.dialogueIds.get(part.target);
    const knownTarget = target && (request.now.slice(0, request.now.indexOf(turn)).some(({ id }) => id === target) ||
      request.before.some((prior) => prior.id === target && !('to' in prior) &&
        projection.before.some(({ id }) => id === part.target)));
    const source = { id: turn.id, ...(knownTarget && { target }) };
    // A correction hint can withhold authority even when its proposed quote cannot be shown.
    if (act === 'correct') corrections.push(source);
    const quote = excerpt(part.quote, turn.text, projection.now.find(({ id }) => id === part.id)!.text, WINDOW_LIMITS.now);
    if (!quote) continue;
    if (acts.some(({ id }) => id === turn.id)) duplicate.add(turn.id);
    acts.push({ ...source, act, quote });
  }

  const topic = request.now.length === 1 ? relativeTopic(request.now[0].text, sent.graph) : undefined;
  const exposedTopic = topic && relativeTopic(projection.now[0].text, sent.graph);
  const withheld = new Set(request.withheld);
  const heard = unique([projection.opening, ...projection.before.filter(({ to }) => !to), ...projection.now]
    .flatMap((turn) => turn ? sent.graph.mentions(turn.text).flatMap(({ ids }) => ids) : [])).filter((id) => !withheld.has(id));
  const grounds: string[] = [];
  let lost = false;
  const dropped = () => { lost = true; };
  const repair = groundedRelations(sent, projection.now, (nodes) => grounds.push(...nodes));
  const say = parts(item.say).flatMap((raw): DialogueDraft['say'] => {
    const part = fields(raw, ['kind', 'text', 'about']);
    const kind = choice(part?.kind, SAY);
    const text = prose(part?.text, sent, CONTEXT_LIMITS.reply, heard, undefined, kind === 'opinion' ? undefined : dropped);
    grounds.length = 0;
    const repaired = kind === 'opinion' ? prose(part?.text, sent, CONTEXT_LIMITS.reply, heard, repair, dropped) : undefined;
    // A bad annotation does not erase sound advice.
    const mentioned = nodes(sent, part?.about) ?? [];
    const within = topic?.nodes.filter((id) => exposedTopic?.nodes.includes(id) && !withheld.has(id));
    const about = within ? mentioned.filter((id) => within.includes(id)) : mentioned;
    return kind && (text || repaired) ? [{ kind, text: text ?? '', nodes: topic ? about : unique([...about, ...grounds.filter((id) => !withheld.has(id))]),
      ...(repaired && repaired !== text && { repaired }), ...(within && { within }) }] : [];
  });
  const facts = parts(item.facts).flatMap((raw): Fact[] => {
    const step = fields(raw, ['of', 'side', 'hops']);
    if (step) {
      const of = node(sent, step.of), side = choice(step.side, ['before', 'after'] as const);
      const hops = step.hops;
      return of && side && typeof hops === 'number' && Number.isInteger(hops) && hops > 0 && hops <= 20 ? [{ of, side, hops }] : [];
    }
    const path = fields(raw, ['from', 'to', 'side', 'hops']);
    const from = node(sent, path?.from), to = node(sent, path?.to);
    return from && to && from !== to ? [{ from, to }] : [];
  });
  const ask = readAsk(item.ask, sent, dropped);
  let restore = readRestore(item.restore, { request, projection, acts });
  const taken = fields(item.withdraw, ['quote'])?.quote;
  const withdraw = request.now.map((turn, index) => {
    const intents = currentIntents(turn.text);
    const withdraws = intents.some(({ locale, intent }) => locale !== 'ko' && intent.kind === 'cancel');
    if (withdraws && projection.now[index].text === turn.text) return turn.text.trim();
    if (inputLocales().some((locale) => locale !== 'ko') && (!/[가-힣]/u.test(turn.text) || !inputLocales().includes('ko'))) return;
    if (intents.some(({ locale, intent }) => locale !== 'ko' && intent.kind !== 'cancel')) return;
    return excerpt(taken, turn.text, projection.now[index].text, WINDOW_LIMITS.now);
  }).findLast(Boolean);
  if (!say.length && !facts.length && !ask && !restore && !withdraw && item.edit == null && (item.offer == null || (Array.isArray(item.offer) && !item.offer.length))) {
    // The last words asked for what was stopped, in a fixed form. A model that forgot to say so cannot know the question either.
    const quote = request.now.at(-1)!.text, given = { request, projection, acts };
    restore = readRestore({ what: 'words', quote }, given) ?? (asksForCard(quote) ? readRestore({ what: 'card', quote }, given) : undefined);
    if (!restore) throw parts(item.say).some((part) => words(fields(part, ['kind', 'text', 'about'])?.text, CONTEXT_LIMITS.reply)) ? new Unshown() : malformed();
  }
  return {
    request, projection, acts: acts.filter(({ id }) => !duplicate.has(id)), say, facts,
    corrections,
    options: readOptions(item.options, sent), edit: item.edit, offer: item.offer,
    ...(withdraw && { withdraw: { quote: withdraw } }), ask, restore, memory: parts(item.memory, NOTE_LIMITS.ops),
    // Going back to the question that was stopped needs no better sentence.
    lost: lost && !restore,
  };
}

function readNotes(draft: DialogueDraft, sent: DialogueOutline, doc: FlowDoc,
  attestation?: DialogueAttestation): SubmarineDialogueReply['notes'] {
  const { request, projection } = draft;
  const memoIds = new Set(projection.memo.map(({ id }) => sent.dialogueIds.get(id)));
  const memo = new Map(request.notes.filter(({ id }) => memoIds.has(id)).map((note) => [note.id, note]));
  const present = new Set(doc.nodes.map(({ id }) => id));
  const current = new Map(projection.now.map(({ id, text }, index) => [id, { turn: request.now[index], text }]));
  const prior = new Set(projection.before.map(({ id }) => sent.dialogueIds.get(id)));
  const say = [{ kind: 'question', text: dialogueText(NO_PLACE), nodes: [] }];
  const base = {
    model: 'fixture', elapsedMs: 0, rev: request.rev, v: request.v, to: request.now.map(({ id }) => id), say, acts: [], facts: [],
  };
  const ops = draft.memory.flatMap((raw): NoteOp[] => {
    const part = fields(raw, ['op', 'from', 'quote', 'note', 'kind', 'text', 'why', 'nodes', 'basis']);
    if (!part || !Array.isArray(part.from) || !part.from.length || part.from.length > current.size) return [];
    const from = part.from.map((id) => current.get(id));
    if (!from.every((item) => item !== undefined) || new Set(part.from).size !== from.length) return [];
    const quote = from.map(({ turn, text }) => excerpt(part.quote, turn.text, text, NOTE_LIMITS.quote)).findLast(Boolean);
    if (!quote) return [];
    const note = typeof part.note === 'string' ? sent.dialogueIds.get(part.note) : undefined;
    const previous = note && memo.get(note);
    if (part.note !== undefined && (!previous || attestation?.noteCurrent?.(previous) === false)) return [];
    const basis = typeof part.basis === 'string' ? sent.dialogueIds.get(part.basis) : undefined;
    if (part.basis !== undefined && (!basis || !prior.has(basis))) return [];
    const refs = part.nodes === undefined ? undefined : nodes(sent, part.nodes, NOTE_LIMITS.nodes);
    if (part.nodes !== undefined && !refs) return [];
    if (part.text !== undefined && !from.some(({ turn, text }) => excerpt(part.text, turn.text, text, NOTE_LIMITS.text))) return [];
    if (part.why !== undefined && !from.some(({ turn, text }) => excerpt(part.why, turn.text, text, NOTE_LIMITS.why))) return [];
    const mapped = { ...part, from: from.map(({ turn }) => turn.id), quote,
      ...(note !== undefined && { note }), ...(basis !== undefined && { basis }), ...(refs !== undefined && { nodes: refs.filter((id) => present.has(id)) }) };
    try {
      return parseSubmarineDialogueResult({ ...base, notes: { base: request.v, ops: [mapped] } }).notes!.ops;
    } catch (error) {
      if (!(error instanceof CommandError)) throw error;
      return [];
    }
  });
  if (!ops.length) return;
  const earlier = request.before.filter((entry) => prior.has(entry.id));
  const ledger = {
    ...beginDialogue(doc.flow.id), v: request.v, notes: [...memo.values()],
    said: [...earlier.filter((entry): entry is SaidTurn => !('to' in entry)), ...request.now.map((turn): SaidTurn => ({ ...turn, state: 'answered' }))],
    answers: earlier.filter((entry) => 'to' in entry),
  };
  const { refused } = applyNotes(ledger, { base: request.v, ops });
  const accepted = ops.filter((_, index) => !refused.some((entry) => entry.index === index));
  return accepted.length ? { base: request.v, ops: accepted } : undefined;
}

type Edit = NonNullable<SubmarineDialogueReply['edit']>;
interface EditCheck {
  edit?: Edit;
  ask?: SubmarineDialogueReply['ask'];
  retry: boolean;
  /** What stays open after this answer. */
  open?: OpenEdit;
  /** Nothing goes on after this answer. */
  over?: true;
}

// ---- One edit that is talked about over several turns ----
type EditCommand = SubmarineContextCommand;
type Asked = NonNullable<DialogueDraft['ask']>;
type Offer = Omit<EditChoice, 'number' | 'title'>;
/** The open edit, and whether the last answer of the app was the question about it. */
type Held = Pick<HeldEdit, 'open' | 'asked' | 'card'>;
const spot = (id: string): SubmarineContextTarget => ({ kind: 'node', id });
const realIds = (ids: readonly (string | undefined)[]) => unique(ids.flatMap((id) => id === undefined || id.startsWith('$') ? [] : id));
const stepsOf = (command: EditCommand) => command.type === 'plan' ? command.steps : [command];
const nodesOf = (command: EditCommand) => realIds(stepsOf(command).flatMap((step) => step.type === 'rename' ? [step.id] :
  step.type === 'add' ? [step.after, step.near] : [step.source, step.target]));

/** An edit that was worked out, taken apart again so that one part of it can change. */
export function partsOf(command: EditCommand): PartialEdit | undefined {
  switch (command.type) {
    case 'add': {
      const of = command.after ?? command.near;
      return { do: 'add', kind: command.kind, title: command.title, where: command.after ? 'branch' : of ? 'beside' : 'free', ...(of && { of }) };
    }
    case 'insert': return { do: 'add', kind: 'draft', title: command.title, where: 'line', edge: command.edge };
    case 'rename': return { do: 'rename', of: command.id, title: command.title };
    case 'connect': return { do: 'connect', of: command.source, and: command.target };
  }
}

/** Told from the edit itself, so that a yes to these words is a yes to exactly this edit. */
function phrase(command: EditCommand, sent: Outline, how: 'ask' | 'tell' | 'name'): string {
  if (command.type === 'plan') return command.steps.map((step, index) => (index + 1) + '. ' + phrase(step, sent, 'name')).join(', ') +
    { ask: '. ' + dialogueText('이대로 제안할까요?'), tell: ' ' + dialogueText('제안입니다. 확정하면 저장됩니다.'), name: '' }[how];
  if (requestLocale() !== 'ko') {
    const named = (id: string) => id.startsWith('$') ? dialogueText('{0}번에서 만든 단계', id.slice(1)) : sent.short(id);
    const branch = command.type === 'add' && command.after !== undefined && !!sent.graph.nodes.get(command.after)?.out.length;
    const text = describeSpokenEdit(command, named, branch);
    return text + (how === 'ask' ? ' ' + dialogueText('이대로 제안할까요?') : how === 'tell' ? ' ' + dialogueText('확정하면 저장됩니다.') : '');
  }
  const name = (id: string) => '‘' + (id.startsWith('$') ? id.slice(1) + '번에서 만든 단계' : (sent.graph.lookup(sent.title(id)).length > 1 ? sent.placeName(id) : sent.short(id))) + '’';
  const told = (words: string, verb: [string, string, string]) =>
    words + ' ' + { ask: verb[0] + '까요?', tell: verb[1] + ' 제안입니다. 확정하면 저장됩니다.', name: verb[2] }[how];
  switch (command.type) {
    case 'insert': return told(name(command.source) + ' 단계와 ' + name(command.target) + ' 단계 사이에 ‘' + command.title + '’ 단계를', ['넣을', '넣는', '넣기']);
    case 'rename': return told(name(command.id) + ' 이름을 ‘' + command.title + '’(으)로', ['바꿀', '바꾸는', '바꾸기']);
    case 'connect': return told(name(command.source) + '에서 ' + name(command.target) + '(으)로 선을', ['이을', '잇는', '잇기']);
    case 'add': {
      const what = '‘' + command.title + '’ ' + (command.kind === 'note' ? '메모를' : '단계를');
      if (command.after === undefined) return told((command.near === undefined ? '' : name(command.near) + ' 곁에 ') + what, ['둘', '두는', '두기']);
      return told(name(command.after) + (sent.graph.nodes.get(command.after)?.out.length ? '에서 별도 갈래로 ' : ' 뒤에 ') + what, ['이을', '잇는', '잇기']);
    }
  }
}

type Way = Omit<EditChoice, 'number' | 'command'>;
type Completion = { command: EditCommand } | { blank: NonNullable<OpenEdit['blank']>; text: string; choices: Way[] };
/** Fills nothing in. Either every part is there and lies on the board of now, or it tells which part is asked for. */
function complete(edit: PartialEdit, sent: Outline, withheld: readonly string[]): Completion {
  const { graph } = sent, { title, of, and } = edit;
  const usable = (id: string | undefined): id is string => id !== undefined && graph.nodes.has(id) && !withheld.includes(id);
  const lacks = (blank: NonNullable<OpenEdit['blank']>, text: string, choices: Way[] = []): Completion => ({ blank, text, choices });
  if (edit.do === 'connect') return usable(of) && usable(and) && of !== and
    ? { command: { type: 'connect', source: of, target: and } } : lacks('target', dialogueText('어느 노드에서 어느 노드로 이을까요?'));
  if (edit.do === 'rename') {
    if (!usable(of)) return lacks('target', title ? dialogueText('어느 노드의 이름을 ‘{0}’(으)로 바꿀까요?', title) : dialogueText('어느 노드의 이름을 바꿀까요?'));
    return title ? { command: { type: 'rename', id: of, title } } : lacks('title', dialogueText(NAME_QUESTION));
  }
  const kind = edit.kind ?? 'draft', named = title ? '‘' + title + '’ ' + (kind === 'note' ? '메모를' : '단계를') : '새 단계를';
  const settled = (command: EditCommand): Completion => title ? { command } : lacks('title', dialogueText('새 단계의 이름을 무엇으로 할까요?'));
  const add = (more: { after?: string; near?: string } = {}) => settled({ type: 'add', kind, title: title ?? '', ...more });
  const nowhere = (why = '') => lacks('place', why + (requestLocale() === 'ko'
    ? named + ' 어느 단계의 앞이나 뒤에 넣을까요?'
    : title ? dialogueText('‘{0}’ 단계를 어느 단계의 앞이나 뒤에 넣을까요?', title) : dialogueText('어느 단계의 앞이나 뒤에 넣을까요?')));
  const on = (lines: readonly { id: string; source: string; target: string; label?: string }[], from?: string): Completion => {
    if (lines.length === 1) {
      const [{ id, source, target }] = lines;
      return usable(source) && usable(target) ? settled({ type: 'insert', edge: id, source, target, kind: 'draft', title: title ?? '' }) : nowhere();
    }
    const choices = lines.length > 4 ? [] : lines.map((line): Way => ({ title: sent.lineName(line), target: { kind: 'edge', id: line.id },
      partial: { ...edit, where: 'line', edge: line.id, of: undefined, and: undefined } }));
    if (from && choices.length) choices.push({ title: sent.branchName(from), target: spot(from), partial: { ...edit, where: 'branch', of: from } });
    const text = requestLocale() === 'ko' ? named + ' 어디에 넣을까요?' :
      title ? dialogueText('‘{0}’을(를) 어디에 넣을까요?', title) : dialogueText('어느 단계의 앞이나 뒤에 넣을까요?');
    return lacks('place', text, choices);
  };
  if (edit.where === 'free') return add();
  if (edit.where === 'line') {
    const line = edit.edge === undefined ? undefined : graph.edges.get(edit.edge);
    return line ? on([line]) : nowhere();
  }
  if (!usable(of)) return nowhere();
  if (kind === 'note' || edit.where === 'beside') return add({ near: of });
  const at = '‘' + sent.short(of) + '’', { in: into, out } = graph.nodes.get(of)!;
  switch (edit.where) {
    case 'branch': return add({ after: of });
    case 'between': {
      if (!usable(and)) return nowhere();
      const lines = [...graph.direct(of, and), ...graph.direct(and, of)];
      return lines.length ? on(lines) : nowhere(dialogueText('‘{0}’ 노드와 ‘{1}’ 노드는 바로 이어져 있지 않습니다. ', sent.short(of), sent.short(and)));
    }
    case 'before': return into.length ? on(into) : nowhere(dialogueText('‘{0}’ 앞에는 이어진 선이 없어 끼울 자리가 없습니다. ', sent.short(of)));
    case 'after': return out.length ? on(out, of) : add({ after: of });
    default: return lacks('place', requestLocale() === 'ko' ? named + ' ' + at + '의 앞과 뒤 가운데 어디에 넣을까요?' : dialogueText('‘{0}’의 앞과 뒤 가운데 어디에 넣을까요?', sent.short(of)), (['before', 'after'] as const)
      .map((where) => ({ title: dialogueText(where === 'before' ? '‘{0}’ 앞' : '‘{0}’ 뒤', sent.short(of)), partial: { ...edit, where } })));
  }
}

function question(text: string, choices: readonly EditChoice[] = []): Asked {
  return { text: text.slice(0, CONTEXT_LIMITS.reply),
    ...(choices.length && { options: choices.map(({ number, title, target }) => ({ number, title, ...(target && { target }) })) }) };
}

/** Tried on the board and thrown away. The preview works it out again. */
function fitsBoard(command: EditCommand, sent: Outline, withheld: readonly string[], doc: FlowDoc, turns: readonly BrainTurn[]): EditCommand | undefined {
  if (nodesOf(command).some((id) => withheld.includes(id) || !sent.graph.nodes.has(id))) return;
  try {
    const { command: parsed } = parseSubmarineContextReply({ kind: 'propose', text: '제안', focus: [], command });
    if (!parsed) return;
    planCommand(doc, parsed, stepsOf(parsed).map((_, index) => ({ node: 'n_context_check_' + index, edge: 'e_context_check_' + index })), turns);
    return parsed;
  } catch (error) {
    if (!(error instanceof CommandError)) throw error;
  }
}

/** What is still open once this much is known. A choice that lacks nothing is kept as the whole edit. */
function openWith(edit: PartialEdit, about: OpenEdit['about'], sent: Outline, withheld: readonly string[], offered: readonly Way[] = []): OpenEdit {
  const found = complete(edit, sent, withheld), ways = offered.length ? offered : 'choices' in found ? found.choices : [];
  return { about, partial: edit, ...('command' in found ? { command: found.command } : { blank: found.blank }),
    choices: ways.map((way, index) => {
      const whole = way.partial && complete(way.partial, sent, withheld);
      return { ...way, number: index + 1, ...(whole && 'command' in whole && { command: whole.command }) };
    }) };
}
const consentTo = (command: EditCommand, partial?: PartialEdit): OpenEdit =>
  ({ about: 'offer', ...((partial ?? partsOf(command)) && { partial: partial ?? partsOf(command) }), command, blank: 'consent', choices: [] });

/** Asks for the one part that is missing, or for a yes to the whole. What is known already is told and not asked for again. */
function askOpen(open: OpenEdit, sent: Outline, withheld: readonly string[]): Asked {
  if (open.blank === 'consent' && open.command) return question(phrase(open.command, sent, 'ask'));
  if (open.about === 'card' && open.blank === 'title') return question(dialogueText(NAME_QUESTION));
  const lacking = open.partial && complete(open.partial, sent, withheld);
  if (lacking && 'blank' in lacking) return question(lacking.text, open.choices);
  if (open.choices.length) return question(dialogueText(WHICH_NUMBER), open.choices);
  if (open.command) return question(dialogueText('지금 제안은 단추로 확정합니다. 바꿀 것이 있으면 새 이름이나 자리를 말해 주세요.'));
  return question(dialogueText(NO_PLACE));
}

/** Each choice that is shown, with the edit that it stands for. */
function ways(shown: readonly SubmarineContextOption[], edit: PartialEdit | undefined): Way[] {
  return shown.map(({ title, target }) => ({ title, ...(target && { target }), ...(edit && { partial:
    !target ? { ...edit, title } : target.kind === 'edge' ? { ...edit, where: 'line', edge: target.id, of: undefined, and: undefined } :
    edit.do === 'connect' && edit.of !== undefined ? { ...edit, and: target.id } : { ...edit, of: target.id } }) }));
}

type Whole = Record<string, unknown>;
const refFields = (value: unknown) => fields(value, ['as', 'said', 'by', 'id', 'beside', 'nth', 'number', 'of', 'side', 'hops', 'end', 'line']);
const stepFields = (value: unknown) => fields(value, ['do', 'said', 'kind', 'title', 'where', 'of', 'and', 'cue', 'from', 'to']);
/** The steps of an answer on the board that was sent. What the answer does not know stays empty. An alias that was not sent refuses all of it. */
function readSteps({ refs: givenRefs, steps: givenSteps }: Whole, sent: Outline): PartialEdit[] | undefined {
  const refs = parts(givenRefs, 8).map(refFields), steps = parts(givenSteps, 5).map(stepFields);
  let foreign = !steps.length;
  const find = (as: unknown, seen: readonly unknown[] = []): string | undefined => {
    if (typeof as === 'string' && /^\$[1-4]$/.test(as)) return as;
    const ref = seen.includes(as) ? undefined : refs.find((entry) => entry?.as === as);
    if (ref?.by === 'board' || ref?.by === 'talk') {
      const id = node(sent, ref.id);
      foreign ||= id === undefined;
      return id;
    }
    if (ref?.by === 'saved') return sent.saved.at(-Number(ref.nth ?? 1));
    if (ref?.by === 'list') {
      const target = sent.listed.find(({ number }) => number === ref.number)?.target;
      return target?.kind === 'node' ? target.id : undefined;
    }
    if (ref?.by !== 'neighbor') return;
    let at = find(ref.of, [...seen, as]);
    for (let hop = typeof ref.hops === 'number' ? Math.min(ref.hops, 20) : 1; at && hop > 0; hop--) {
      const next: readonly string[] | undefined = sent.graph.focus(at)?.[ref.side === 'before' ? 'before' : 'after'];
      at = next?.length === 1 ? next[0] : undefined;
    }
    return at;
  };
  const made = steps.flatMap((step): PartialEdit[] => {
    const does = choice(step?.do, ['add', 'rename', 'connect'] as const), title = words(step?.title, 160);
    if (!step || !does || (title && (title.includes(HIDDEN) || title.includes(UNSENT) || /@[ne]\d|\$\d/.test(title)))) return [];
    if (does === 'connect') return [{ do: does, of: find(step.from), and: find(step.to) }];
    if (does === 'rename') return [{ do: does, of: find(step.of), title }];
    const kind = step.kind === 'note' ? 'note' : 'draft';
    const where = choice(step.where, ['after', 'before', 'beside', 'branch', 'line', 'between', 'free'] as const);
    if (where === 'line') {
      const { line } = refs.find((entry) => entry?.as === step.of) ?? {}, edge = typeof line === 'string' ? sent.lines.get(line)?.id : undefined;
      return [{ do: does, kind, title, ...(edge && { where, edge }) }];
    }
    // A new step without a line is what an advice says that knows no place yet.
    return [{ do: does, kind, title, ...(where === 'free' ? kind === 'note' && { where } : { where, of: find(step.of), and: find(step.and) }) }];
  });
  return foreign || made.length !== steps.length ? undefined : made;
}

/** The edits that an answer advises or asks about, each checked on the board. */
function readOffers(value: unknown, sent: Outline, withheld: readonly string[], doc: FlowDoc, turns: readonly BrainTurn[]): Offer[] {
  return parts(Array.isArray(value) ? value : value == null ? [] : [value], SUBMARINE_MEMORY_LIMITS.options).flatMap((raw): Offer[] => {
    const item = fields(raw, ['refs', 'steps', 'excluded', 'evidence']), made = item && readSteps(item, sent);
    if (!made) return [];
    const whole = made.map((step): EditCommand | undefined => {
      if (step.do === 'add' && step.of?.startsWith('$')) return step.title && (step.where === 'after' || step.where === 'branch')
        ? { type: 'add', kind: 'draft', title: step.title, after: step.of } : undefined;
      const found = complete(step, sent, withheld);
      return 'command' in found ? found.command : undefined;
    });
    const all = whole.flatMap((command) => command && command.type !== 'plan' ? [command] : []);
    if (all.length < made.length) return made.length === 1 ? [{ partial: made[0] }] : [];
    const command = fitsBoard(made.length === 1 ? all[0] : { type: 'plan', steps: all }, sent, withheld, doc, turns);
    return command ? [{ command, ...(made.length === 1 && { partial: made[0] }) }] : [];
  });
}

/** What the person said and pointed at. A new name and a new place have to come from there. */
function hearing({ request, projection }: DialogueDraft, sent: DialogueOutline, held?: Held) {
  const { graph } = sent, now = projection.now.map(({ text }) => text), last = projection.before.at(-1);
  const talk = [...(projection.opening ? [projection.opening] : []), ...projection.before.filter(({ rev }) => rev === request.rev)];
  // The words that the open question was about still count. Those of an older talk do not.
  const asking = held?.asked ? talk.filter(({ id }) => last?.to?.includes(id)).map(({ text }) => text) : [];
  const mentions = (text: string, title = '') => graph.mentions(title ? text.replaceAll(title, ' ') : text).filter(({ name }) => !deniedOrdinal(text, name));
  const { open } = held ?? {}, line = open?.partial?.edge === undefined ? undefined : graph.edges.get(open.partial.edge);
  const offered = (open?.choices ?? []).flatMap(({ target }) => target?.kind === 'node' ? target.id : []);
  const own = new Set(realIds([open?.partial?.of, open?.partial?.and, line?.source, line?.target, ...(open?.command ? nodesOf(open.command) : []),
    ...offered, ...sent.saved]));
  const pointed = new Set([...request.pairs.flatMap(({ sure, nodes }) => sure && nodes.length === 1 ? nodes : []), ...request.now.flatMap(({ nodes }) => nodes)]);
  const spokenOf = (title?: string) => now.flatMap((text) => mentions(text, title));
  return {
    /** The words name nodes, and none of these is among them. */
    against(nodes: readonly string[], title?: string) {
      const spoken = spokenOf(title);
      return nodes.length > 0 && spoken.length > 0 && !nodes.some((id) => pointed.has(id) || offered.includes(id) || spoken.some(({ ids }) => ids.includes(id)));
    },
    name: (title: string) => [...now, ...asking].some((text) => compact(text).includes(compact(title))),
    node(id: string, title?: string) {
      if (pointed.has(id)) return true;
      const spoken = spokenOf(title), all = unique(spoken.flatMap(({ ids }) => ids));
      const beside = (one: string) => [...graph.focus(one)!.before, ...graph.focus(one)!.after].some((other) => all.includes(other));
      if (spoken.length) return spoken.some(({ ids }) => ids.includes(id) &&
        (ids.length === 1 || own.has(id) || (beside(id) && ids.filter(beside).length === 1))) ||
        // "면접 뒤에 있는 거" tells the choices apart by what stands beside them.
        (offered.includes(id) && beside(id) && offered.filter(beside).length === 1);
      const earlier = talk.map(({ text }) => mentions(text, title)).findLast((found) => found.length) ?? [];
      return own.has(id) || earlier.some(({ ids }) => ids.length === 1 && ids[0] === id);
    },
  };
}

interface Onward {
  pick?: number;
  accept?: boolean;
  title?: string;
  place?: Pick<PartialEdit, 'where' | 'of' | 'and'>;
  /** The parts to change whose new value was not said. */
  unsaid: ('title' | 'place')[];
  /** The kind of the edit, when the answer has the form of a whole order. */
  order?: Pick<PartialEdit, 'do' | 'kind'>;
}
/** The model says what the words mean for the open edit. undefined: its answer names something that was not sent. */
function readOnward(value: unknown, sent: Outline): Onward | undefined {
  const item = fields(value, ['pick', 'accept', 'title', 'place']);
  const place = item && (item.place === undefined ? {} : fields(item.place, ['where', 'node', 'and']));
  if (!item || !place) return;
  const { pick } = item, title = words(item.title, 160);
  if (pick !== undefined && !Number.isSafeInteger(pick)) return;
  if (title ? title.includes(HIDDEN) || title.includes(UNSENT) : item.title !== undefined && item.title !== '') return;
  const where = choice(place.where, ['after', 'before', 'branch', 'beside', 'between'] as const), of = node(sent, place.node), and = node(sent, place.and);
  if ((place.where !== undefined && !where) || (place.node !== undefined && !of) || (place.and !== undefined && !and)) return;
  const made: Onward = { ...(pick !== undefined && { pick: pick as number }), ...(item.accept === true && { accept: true }), ...(title && { title }),
    ...((where || of) && { place: { ...(where && { where }), ...(of && { of }), ...(and && { and }) } }), unsaid: [] };
  // An empty part next to one that is filled was only not left out.
  if (Object.keys(made).length === 1) made.unsaid = [...(item.title === '' ? ['title' as const] : []), ...(item.place !== undefined ? ['place' as const] : [])];
  return made;
}

/** An answer in the form of a whole order, given to words that only go on with the open edit. */
function onwardOf(given: Whole, sent: Outline): Onward | undefined {
  const [step, more] = readSteps(given, sent) ?? [];
  if (!step || more || !step.title || !step.of || step.of.startsWith('$') || (step.where === 'between' && !step.and)) return;
  const { title, of, and, where } = step;
  return { title, place: { of, ...(where && { where }), ...(and && { and }) }, unsaid: [], order: { do: step.do, ...(step.kind && { kind: step.kind }) } };
}

/** Whether the words only turn something down. The model tells what they mean, and a yes is still never taken from these. */
function refuses(text: string): boolean {
  return currentIntents(text).some(({ intent }) => ['cancel', 'stop', 'wait'].includes(intent.kind) ||
    (intent.kind === 'talk' && intent.why === 'negated'));
}

/**
 * Goes on with the open edit. What the words mean is told by the model. Here it is only checked that the number was offered, that a new
 * name and a new place were said or shown, and that the place is on the board. Everything else stays as the server kept it.
 */
function carryOn(draft: DialogueDraft, sent: DialogueOutline, doc: FlowDoc, turns: readonly BrainTurn[], held: Held | undefined,
  given: Onward | undefined, quoted: unknown): EditCheck {
  const { request, projection, acts, corrections } = draft, { withheld } = request, { graph } = sent;
  const open: OpenEdit = held?.open ?? { about: 'question', choices: [] };
  const again = (retry = false): EditCheck => ({ ask: askOpen(open, sent, withheld), retry, ...(held && { open }) });
  const at = request.now.findLastIndex((turn, index) => excerpt(quoted, turn.text, projection.now[index].text, WINDOW_LIMITS.now)), source = request.now[at];
  if (!given || !source || source.rev !== request.rev) return again(true);
  // Only an open edit can be gone on with by a yes, a choice or a correction. A new edit has to be asked for.
  const mine = acts.find(({ id, act }) => id === source.id && (held !== undefined || act === 'command'));
  if (!held && !mine) return { ...again(), open: undefined };
  if (mine?.act === 'question' || mine?.act === 'shift') return { retry: false };
  if (corrections.some(({ id, target }) => id !== source.id && (target === source.id ||
    (target === undefined && request.now.findIndex((turn) => turn.id === id) > at)))) return again();

  const heard = hearing(draft, sent, held);
  // What ends like a question may only wonder about the edit, unless the model takes it for a request.
  const wonders = mine?.act !== 'command' && /[?？]$/u.test(source.text.trimEnd());
  let { title } = given, sure = true;
  const sameName = open.choices.filter((item) => title && !item.target && compact(item.title) === compact(title));
  const picked = given.pick !== undefined ? open.choices.find(({ number }) => number === given.pick) : sameName.length === 1 ? sameName[0] : undefined;
  if (given.pick !== undefined) {
    if (!picked) return again(true);
    if (inputLocales().some((locale) => locale !== 'ko')) {
      const names = sent.graph.lookupLiteral(source.text.trim());
      if (standaloneOrdinal(source.text) !== given.pick || names.some((id) => id !== picked.target?.id)) return again(true);
    }
  }
  let base: Offer = open;
  if (picked) {
    if (title && !picked.target && compact(picked.title) === compact(title)) title = undefined;
    base = picked.command || picked.partial ? picked : { partial: open.partial };
  } else if (!title && !given.place && !given.unsaid.length) {
    // A yes changes nothing by itself. A correction, or words without a kind, say something else than the yes that was filled in.
    if (!given.accept || !mine || mine.act === 'correct') return again(true);
    if (refuses(source.text)) return { retry: false };
    const [only, other] = open.choices;
    if (open.blank !== 'consent' && (!only || other || !(only.command || only.partial))) return again();
    if (open.blank !== 'consent') base = only;
  }
  const known: PartialEdit | undefined = base.partial ?? (base.command && partsOf(base.command));
  if (!known && base.command && (title || given.place || given.unsaid.length)) return again();
  if (given.order && known && known.do !== given.order.do) return again(true);
  let edit: PartialEdit = { ...(known ?? { ...given.order, do: given.order?.do ?? 'add' }) }, { command } = base;

  if (title && compact(title) !== compact(edit.title ?? '')) {
    if (standaloneOrdinal(title) !== undefined) return again(true);
    sure = heard.name(title);
    edit = { ...edit, title };
    if (command && command.type !== 'plan' && 'title' in command) command = { ...command, title };
  } else if (given.unsaid.includes('title')) {
    edit = { ...edit, title: undefined };
    command = undefined;
  }
  if (given.place) {
    const line = edit.edge === undefined ? undefined : graph.edges.get(edit.edge);
    // "뒤가 낫겠다" about a step between two others means the far side of the step that it was put next to.
    const of = given.place.of ?? (line ? given.place.where === 'before' ? line.source : line.target : edit.of);
    const where = edit.do === 'add' ? given.place.where ?? (edit.where === 'line' ? undefined : edit.where) : undefined;
    const moved: PartialEdit = { ...edit, where, of, and: given.place.and ?? (edit.do === 'connect' ? edit.and : undefined), edge: undefined };
    const [old, next] = [edit, moved].map((item) => complete({ ...item, title: '이름' }, sent, withheld));
    if (!('command' in old && 'command' in next && isDeepStrictEqual(old.command, next.command))) {
      const ends = realIds([given.place.of, given.place.and]);
      if (heard.against(ends, edit.title)) return again(true);
      if (!ends.every((id) => heard.node(id, edit.title))) sure = false;
      edit = moved;
      command = undefined;
    }
  } else if (given.unsaid.includes('place')) {
    edit = { ...edit, where: undefined, of: undefined, and: undefined, edge: undefined };
    command = undefined;
  }

  if (!command) {
    const found = complete(edit, sent, withheld);
    if ('blank' in found) {
      if (!sure) return again(true);
      const left = openWith(edit, open.about, sent, withheld);
      return { ask: askOpen(left, sent, withheld), retry: false, open: left };
    }
    command = found.command;
  }
  const fitting = fitsBoard(command, sent, withheld, doc, turns);
  if (!fitting) return again(true);
  if (!sure || wonders) {
    // Nobody said this name or this place, or asked for it. It can be offered in the words of the server, and only a yes makes it a proposal.
    const offered = consentTo(fitting);
    return { ask: askOpen(offered, sent, withheld), retry: false, open: offered };
  }
  // The contract ties the evidence to the act, and the screen looks for the act inside the evidence.
  const own = excerpt(quoted, source.text, projection.now[at].text, WINDOW_LIMITS.now)!;
  const quote = !mine || own.includes(mine.quote) ? own : mine.quote.includes(own) ? mine.quote : projection.now[at].text;
  if (!mine) acts.push({ id: source.id, act: 'supplement', quote });
  return { retry: false, edit: { text: phrase(fitting, sent, 'tell'), command: fitting,
    evidence: { rev: request.rev, quote, targets: nodesOf(fitting).slice(0, CONTEXT_LIMITS.focus).map(spot) } } };
}

/** What a question about a whole order leaves open. Only what was said stays, and the part that is asked for is taken out. */
function leftOf(given: Whole, part: Asking['part'], ask: Asked, draft: DialogueDraft, sent: DialogueOutline): OpenEdit | undefined {
  const [step, more] = readSteps(given, sent) ?? [];
  if (!step || more || !part) return;
  const heard = hearing(draft, sent), keep = (id: string | undefined) => id !== undefined && heard.node(id, step.title) ? id : undefined;
  const edit: PartialEdit = { ...step, of: keep(step.of), and: keep(step.and), ...(step.title && !heard.name(step.title) && { title: undefined }),
    ...(part === 'title' && { title: undefined }), ...(part === 'place' && { where: undefined }), ...(part === 'target' && step.do !== 'connect' && { of: undefined }) };
  if (edit.do === 'connect' && edit.of && edit.and) return;
  return openWith(edit, 'question', sent, draft.request.withheld, ways(ask.options ?? [], edit));
}

/** What a single, clear order says by itself. A name that is on the board more than once leaves the choice open. */
export function orderSaid(text: string, board: Outline, withheld: readonly string[]): OpenEdit | undefined {
  if (correctsSubmarine(text)) return;
  const intent = parseIntent(text), order = intent.kind === 'ask' ? (intent.joined ? undefined : intent.open) : intent;
  if (order?.kind !== 'after' && order?.kind !== 'before' && order?.kind !== 'rename' && order?.kind !== 'insert') return;
  const title = 'title' in order && typeof order.title === 'string' ? order.title : undefined;
  const find = (ref: Ref | undefined) => ref?.type !== 'name' ? [] : [...board.graph.nodes.values()].flatMap(({ id, title }) => title === ref.text ? id : []);
  if (order.kind === 'insert') {
    const [of, and] = order.between.pair ? [[], []] : [find(order.between.from), find(order.between.to)];
    return of.length === 1 && and.length === 1 ? openWith({ do: 'add', kind: 'draft', title, where: 'between', of: of[0], and: and[0] }, 'question', board, withheld) : undefined;
  }
  const ids = find(order.target), branch = 'branch' in order && order.branch;
  if (!ids.length || ids.length > 5 || ('join' in order && order.join)) return;
  const edit: PartialEdit = order.kind === 'rename' ? { do: 'rename', title } : { do: 'add', kind: 'draft', title, where: branch ? 'branch' : order.kind };
  if (ids.length === 1) return openWith({ ...edit, of: ids[0] }, 'question', board, withheld);
  return openWith(edit, 'question', board, withheld, ways(ids.map((id, index) => ({ number: index + 1, title: board.placeName(id), target: spot(id) })), edit));
}

/** What stays open after an answer without a proposal. The question that is shown and the edit that is kept say the same. */
function leaveOpen(draft: DialogueDraft, sent: DialogueOutline, doc: FlowDoc, turns: readonly BrainTurn[], held: Held | undefined,
  ask: Asked | undefined): { open?: OpenEdit; ask?: Asked } {
  const { request, acts } = draft, { withheld } = request, shown = ask?.options ?? draft.options;
  const asked = acts.some(({ act }) => act === 'command' || act === 'correct');
  let offers = readOffers(draft.offer, sent, withheld, doc, turns);
  // An order that could not be taken as it is may still be offered. Nothing is proposed before the person says yes to it.
  if (!offers.length && !draft.ask && acts.some(({ act }) => ['command', 'correct', 'supplement'].includes(act)))
    offers = readOffers(draft.edit, sent, withheld, doc, turns).filter(({ command, partial }) =>
      command && !misnumbered(command, draft, sent, held) && !hearing(draft, sent, held).against(partial ? realIds([partial.of, partial.and]) : nodesOf(command), partial?.title));
  if (offers.length > 1) {
    const choices = offers.flatMap((offer) => {
      const title = offer.command ? phrase(offer.command, sent, 'name') : offer.partial?.title;
      return title ? [{ ...offer, title }] : [];
    }).map((offer, index) => ({ ...offer, number: index + 1 }));
    return { open: { about: 'offer', choices }, ask: question(ask?.text ?? dialogueText('어느 것을 제안으로 만들까요?'), choices) };
  }
  const [offer] = offers;
  if (offer?.command && shown.length < 2) {
    const open = consentTo(offer.command, offer.partial);
    return { open, ask: askOpen(open, sent, withheld) };
  }
  if (offer?.partial) {
    const open = openWith(shown.some(({ target }) => !target) ? { ...offer.partial, title: undefined } : offer.partial, 'question', sent, withheld, ways(shown, offer.partial));
    return { open, ask: ask && (shown.length || !open.choices.length) ? ask : askOpen(open, sent, withheld) };
  }
  // A question of the model leaves the edit open that it was about. It asked for no yes, so none can be given.
  if (!ask || !asked) return { ask };
  const about = held && !(held.open.about === 'card' && request.now.some(({ text }) => requests(text).some(({ does }) => does === 'add'))) ? held.open : undefined;
  const edit = about ? about.partial ?? (about.command && partsOf(about.command)) :
    request.now.length === 1 && !request.pairs.length ? orderSaid(request.now[0].text, sent, withheld)?.partial : undefined;
  if (shown.length) return { ask, open: edit ? openWith(edit, about?.about ?? 'question', sent, withheld, ways(shown, edit))
    : { about: 'question', choices: shown.map(({ number, title, target }) => ({ number, title, ...(target && { target }) })) } };
  return { ask, open: about ? { ...about, ...(about.blank === 'consent' && { blank: undefined }) } : edit ? openWith(edit, 'question', sent, withheld) : { about: 'question', choices: [] } };
}

/** The older form with a name alone answers the question for that name. An order for anything else is not one. */
function answersName(text: string, title: string): boolean {
  const intent = parseIntent(text);
  if (intent.kind === 'rename') return intent.title === title && (intent.target.type === 'context' || (intent.target.type === 'name' && !aside(intent.target.text)));
  return compact(text.replace(/[.!。]+$/, '')) === compact(title) && !refuses(text) && standaloneOrdinal(title) === undefined;
}

/**
 * An edit was ordered, or the open one was to change or to be made, and the answer has none. Whatever its words claim, the person is told so.
 * The words may as well have turned the open one down, so it is not asked about again and no later yes can mean it. A card that is shown stays.
 */
function unmade(draft: DialogueDraft, sent: DialogueOutline, held: Held | undefined): EditCheck | undefined {
  const { request, acts, ask, options, offer, restore, withdraw } = draft;
  if (ask || options.length || restore || withdraw || parts(Array.isArray(offer) ? offer : offer == null ? [] : [offer]).length) return;
  const kind = (id: string) => acts.find((act) => act.id === id)?.act, waits = held && (held.asked || held.open.about === 'card');
  const ordered = request.now.findLast(({ id, text }) => kind(id) === 'command' ? held?.asked || requests(text).length > 0 : kind(id) === 'correct' && waits);
  if (!ordered) return;
  if (waits && held.open.about === 'card') return { ask: question(dialogueText(NOT_CHANGED)), retry: true, open: held.open };
  if (refuses(ordered.text)) return;
  if (waits) {
    // A yes, a choice or a place says so with its own words. Without one of these it may ask for an explanation, and only the model is asked again.
    const { near, far, before, after, numbers } = speechEvidence(ordered.text);
    const asks = kind(ordered.id) === 'correct' || requests(ordered.text).length > 0 || parseIntent(ordered.text).kind !== 'talk' || near || far || before || after || numbers.length > 0;
    return { ...(asks && { ask: question(dialogueText(NOT_MADE) + dialogueText(SAY_ANEW)) }), retry: true, over: true };
  }
  const said = orderSaid(ordered.text, sent, request.withheld), open: OpenEdit = said?.command ? consentTo(said.command, said.partial) : said ?? { about: 'question', choices: [] };
  const next = askOpen(open, sent, request.withheld);
  return { ask: { ...next, text: (dialogueText(NOT_MADE) + (request.stopped?.card ? dialogueText('취소한 카드는 “카드 다시 보여 줘”라고 하면 다시 보입니다. ') : '') + next.text).slice(0, CONTEXT_LIMITS.reply) }, retry: true, open };
}

/** The numbers that the last words with one chose. A number inside a name is none, and neither is one that was turned down. */
function numbersSaid({ request }: DialogueDraft, sent: Outline, names: readonly (string | undefined)[]): number[] {
  for (const { text } of request.now.toReversed()) {
    const inside = unique([...names, ...sent.graph.mentions(text).map(({ name }) => name)]).filter((name) => name && standaloneOrdinal(name) === undefined);
    const bare = inside.reduce<string>((rest, name) => rest.replaceAll(name!, ' '), text);
    const whole = standaloneOrdinal(bare);
    if (whole !== undefined) return [whole];
    const said = listOrdinals(bare).filter(({ said }) => !deniedOrdinal(bare, said)).map(({ number }) => number);
    if (said.length) return said;
  }
  return [];
}
/** The same edit, also when it was written down another way. */
function sameEdit(a: EditCommand, b: EditCommand, named = true): boolean {
  const [one, other] = [stepsOf(a), stepsOf(b)].map((steps) => steps.map((step) => ({ ...step, title: named && 'title' in step ? compact(step.title) : '' })));
  return isDeepStrictEqual(one, other);
}
/** The edit that is left open, with any name while its own is still asked for. */
function wouldBe({ command, partial }: Pick<OpenEdit, 'command' | 'partial'>, sent: Outline, withheld: readonly string[]): EditCommand | undefined {
  if (command || !partial) return command;
  const found = complete({ ...partial, title: partial.title ?? '이름' }, sent, withheld);
  return 'command' in found ? found.command : undefined;
}
/** The choices that an edit stands for. */
function chosenBy(command: EditCommand, choices: readonly EditChoice[], sent: Outline, withheld: readonly string[], named = false): number[] {
  const whole = choices.filter((item) => { const one = wouldBe(item, sent, withheld); return one && sameEdit(one, command, !item.target); });
  return (whole.length ? whole : choices.filter(({ title, target }) => !target ? stepsOf(command).some((step) => 'title' in step && compact(step.title) === compact(title)) :
    named ? false : target.kind === 'node' ? nodesOf(command).includes(target.id) : stepsOf(command).some((step) => step.type === 'insert' && step.edge === target.id))).map(({ number }) => number);
}
/** The list that a number of now can mean: that of the open question, or else the one on the screen. */
const choicesNow = (sent: Outline, held: Held | undefined): readonly EditChoice[] => held?.open.choices.length ? held.open.choices : sent.listed;

/** Whether the words of now name both what the edit makes and one place of it that no other node could be. Then they need no list. */
function named(command: EditCommand, { projection }: DialogueDraft, sent: Outline): boolean {
  const titles = stepsOf(command).flatMap((step) => 'title' in step ? [step.title] : []), ids = nodesOf(command);
  return projection.now.some(({ text }) => {
    if (!titles.every((title) => text.includes(title) && !deniedOrdinal(text, title))) return false;
    const bare = titles.reduce((rest, title) => rest.replaceAll(title, ' '), text);
    const places = sent.graph.mentions(bare).flatMap(({ name, ids: found }) => found.length === 1 && ids.includes(found[0]) && !deniedOrdinal(bare, name) ? found : []);
    return command.type === 'connect' ? ids.every((id) => places.includes(id)) : places.length > 0;
  });
}

/** Whether the person said one number and the edit stands for another choice. */
function misnumbered(command: EditCommand, draft: DialogueDraft, sent: Outline, held: Held | undefined, pick?: unknown): boolean {
  const choices = choicesNow(sent, held);
  if (!choices.length) return false;
  const said = numbersSaid(draft, sent, [...choices.map(({ title }) => title), ...stepsOf(command).map((step) => 'title' in step ? step.title : undefined)]);
  if (!said.length) return false;
  // "네 번째 단계인 세탁 앞에 라벨 달기": a number in a whole order picks from the list only when the edit is one of the choices.
  const own = pick === undefined && named(command, draft, sent);
  if (own && !said.some((number) => choices.some((item) => item.number === number))) return false;
  const chosen = typeof pick === 'number' && choices.some(({ number }) => number === pick) ? [pick] : chosenBy(command, choices, sent, draft.request.withheld, own);
  if (own && !chosen.length) return false;
  return !chosen.some((number) => said.includes(number));
}

/** The new name that an order of now has, when it is a name and no pointing at one. Without a place in the words, what is left of them is only a guess: "응 넣어 줘". */
function titleSaid(text: string): string | undefined {
  const intent = parseIntent(text), order = intent.kind === 'ask' ? intent.open : intent;
  if ('loose' in intent && intent.loose) return;
  const title = order && 'title' in order && typeof order.title === 'string' ? order.title : undefined;
  if (!title || !aside(title)) return;
  const { far, near, just, earlier, told, shown, numbers } = speechEvidence(title);
  return far || near || just || earlier || told || shown || numbers.length ? undefined : title;
}

/** What an answer makes of the talk, if it says the number and the name that the person said. A preview of anything else would be easy to mistake. */
function editCheck(draft: DialogueDraft, sent: DialogueOutline, doc: FlowDoc, turns: readonly BrainTurn[], held: Held | undefined): EditCheck {
  const { request } = draft, { withheld } = request;
  const made = checkEdit(draft, sent, doc, turns, held), left = made.open && made.open !== held?.open ? made.open : undefined;
  // Which number is meant was asked already. The same question would only come round again.
  const unfound: EditCheck | undefined = held?.asked && held.open.numbers ? { ask: question(dialogueText(NO_SUCH_NUMBER)), retry: true, over: true } : undefined;
  if (unfound && made.ask?.text === dialogueText(WHICH_NUMBER) && numbersSaid(draft, sent, []).length) return unfound;
  const command = made.edit?.command ?? (left && wouldBe(left, sent, withheld));
  if (!command || draft.edit == null) return made;
  const pick = held && fields(fields(draft.edit, ['refs', 'steps', 'excluded', 'evidence', 'continue', 'pendingTitle'])?.continue, ['pick', 'accept', 'title', 'place'])?.pick;
  if (misnumbered(command, draft, sent, held, pick)) {
    if (unfound) return unfound;
    const partial = held?.open.partial, choices = [...choicesNow(sent, held)];
    const open: OpenEdit = held?.open.choices.length ? held.open : partial ? openWith(partial, 'question', sent, withheld, ways(choices, partial)) : { about: 'question', choices };
    return { ask: question(dialogueText(WHICH_NUMBER), open.choices), retry: true, open };
  }
  // An earlier name in place of the one that was just said.
  const [step, more] = stepsOf(command), now = request.now.map(({ text }) => text), title = !more && 'title' in step ? (made.edit ? step.title : left?.partial?.title) : undefined;
  const said = title && !now.some((text) => compact(text).includes(compact(title))) ? now.map(titleSaid).findLast(Boolean) : undefined;
  const partial = said && partsOf(command);
  if (!title || !said || !partial) return made;
  const open = openWith({ ...partial, title: undefined }, 'question', sent, withheld, ways([said, title].map((title, index) => ({ number: index + 1, title })), partial));
  return { ask: askOpen(open, sent, withheld), retry: true, open };
}

/** Along with taking the shown proposal back, something else may be asked for. The same edit does not come back, and nothing of it stays open. */
function anew(draft: DialogueDraft, sent: DialogueOutline, doc: FlowDoc, turns: readonly BrainTurn[], held: Held | undefined): EditCheck {
  if (draft.edit == null && draft.offer == null) return { retry: false };
  const gone = [held?.card, held?.open.command].flatMap((command) => command ? stepsOf(command) : []);
  const again = (command: EditCommand) => stepsOf(command).some((step) => gone.some((one) => sameEdit(one, step)));
  const whole = draft.edit == null ? undefined : editCheck(draft, sent, doc, turns, held);
  if (whole?.edit) return again(whole.edit.command) ? { retry: false } : whole;
  const rest = editCheck(draft, sent, doc, turns, undefined);
  const next = rest.edit || rest.over || rest.open ? rest : { ...rest, ...leaveOpen(draft, sent, doc, turns, undefined, rest.ask ?? draft.ask) };
  const { open } = next, command = next.edit?.command ?? open?.command;
  if (command && again(command)) return { retry: false };
  // A yes or a correction without anything else only spoke of what is gone.
  return next.edit || open?.partial || open?.command || open?.choices.length || draft.ask ? next : { retry: false };
}

function checkEdit(draft: DialogueDraft, sent: DialogueOutline, doc: FlowDoc, turns: readonly BrainTurn[], held: Held | undefined): EditCheck {
  const { request, projection, acts, restore } = draft;
  const commands = request.now.flatMap((turn, index) => {
    const act = acts.find((entry) => entry.id === turn.id && entry.act === 'command');
    return act ? [{ turn, text: projection.now[index].text, quote: act.quote }] : [];
  });
  const unsupported = commands.some(({ text }) => requests(text).some(({ does }) => does === 'other'));
  if (unsupported) return { ask: { text: dialogueText(UNSUPPORTED) }, retry: false, over: true };
  if (draft.corrections.some(({ id, target }) => commands.some(({ turn }) =>
    target === turn.id || (target === undefined && request.now.indexOf(turn) < request.now.findIndex((entry) => entry.id === id))))) {
    return { ask: { text: dialogueText('고친 내용대로 무엇을 어디에 편집할까요?') }, retry: false, over: true };
  }
  if (draft.edit != null && commands.some(({ turn }) => turn.rev !== request.rev))
    return { ask: { text: dialogueText('보드가 바뀌었습니다. 어디를 편집할지 다시 말해 주세요.') }, retry: false, over: true };
  const given = fields(draft.edit, ['refs', 'steps', 'excluded', 'evidence', 'continue', 'pendingTitle']);
  const evidence = fields(given?.evidence, ['quote', 'rev']);
  const current = evidence && (evidence.rev === undefined || evidence.rev === request.rev) ? evidence.quote : undefined;
  const steps = parts(given?.steps, Infinity);
  const onward = given && given.continue !== undefined && readOnward(given.continue, sent);
  // The card stays and only its name is wrong. The model may call the same words a correction.
  if (request.pending && !restore && !draft.withdraw && !(onward && !onward.unsaid.length)) {
    const only = request.now.find(({ id, text }) => acts.some((act) => act.id === id && (act.act === 'command' || act.act === 'correct')) &&
      requests(text).some(({ does, clause }) => does === 'rename' && compact(clause).endsWith('이름만')));
    if (only) {
      const card = held?.open.about === 'card' ? held.open : undefined, intent = parseIntent(only.text);
      const alone = intent.kind === 'ask' && intent.open?.kind === 'rename';
      return { ask: { text: dialogueText(NAME_QUESTION) }, retry: false,
        ...(card && { open: alone ? { about: 'card', command: card.command, partial: { ...card.partial!, title: undefined }, blank: 'title', choices: [] } : card }) };
    }
  }
  if (draft.edit == null) return unmade(draft, sent, held) ?? { retry: false };
  if (steps.some((step) => step !== null && typeof step === 'object' && (step as RecordValue).do === 'reorder')) {
    return { ask: { text: dialogueText('순서 바꾸기는 지원하지 않습니다. 보드에서 직접 순서를 바꿔 주세요. 대화에서 제안할 수 있는 편집은 추가, 끼우기, 이름 변경, 연결입니다.') }, retry: false, over: true };
  }
  const ask = draft.ask ?? { text: dialogueText(NO_PLACE) };
  if (restore) return { ask, retry: false };
  if (given?.pendingTitle !== undefined) {
    const title = words(given.pendingTitle, 160), text = projection.now[0].text;
    if (!title || steps.length || request.now.length !== 1 || !held?.asked || held.open.about !== 'card' || held.open.blank !== 'title' ||
      current !== title || acts.length !== 1 || acts[0].act !== 'command' || acts[0].quote !== title || !answersName(text, title)) return { ask, retry: false };
    return carryOn(draft, sent, doc, turns, held, { title, unsaid: [] }, title);
  }
  if (given?.continue !== undefined && (held || !steps.length)) return held ? carryOn(draft, sent, doc, turns, held, onward || undefined, current) : { ask, retry: true };

  const order = commands.length ? orderCheck(draft, sent, doc, turns, commands) : { ask, retry: false };
  const rest = order.edit || !given ? undefined : onwardOf(given, sent);
  if (rest && (held || (order.part === 'target' && requests(projection.now.map(({ text }) => text).join('\n')).length === 1))) {
    const next = carryOn(draft, sent, doc, turns, held, rest, current);
    if (next.edit || (next.open && next.open !== held?.open && !order.open?.choices.length)) return next;
  }
  return order;
}

type Command = { turn: SubmarineDialogueRequest['now'][number]; text: string; quote: string };
/** A whole order in the words of now. Every part of it is proved from those words and the board. */
function orderCheck(draft: DialogueDraft, sent: DialogueOutline, doc: FlowDoc, turns: readonly BrainTurn[], commands: readonly Command[]): EditCheck & { part?: Asking['part'] } {
  const { request, projection } = draft;
  const ask = draft.ask ?? { text: dialogueText(NO_PLACE) };
  const blocked = { ask, retry: true };
  const given = fields(draft.edit, ['refs', 'steps', 'excluded', 'evidence', 'continue']);
  const evidence = fields(given?.evidence, ['quote', 'rev']);
  if (!given || !evidence || (evidence.rev !== undefined && evidence.rev !== request.rev) ||
      !Array.isArray(given.steps) || !given.steps.length || given.steps.length > 5 ||
      !Array.isArray(given.refs) || given.refs.length > 8) return blocked;

  const visibleList = projection.events?.at(-1);
  const listed = visibleList?.kind === 'listed' ? sent.listed.filter(({ number, title }) =>
    visibleList.items?.some((item) => item.number === number && item.title === title)) : [];
  const covers = (part: string, act: string) => part.includes(act) || act.includes(part);
  const cited = (value: unknown) => commands.flatMap(({ turn, text, quote: act }) => {
    const quote = excerpt(value, turn.text, text, CONTEXT_LIMITS.text);
    return quote && covers(quote, act) && commandIn(act, turn.text) && commandIn(quote, turn.text) ? [{ quote, turn }] : [];
  });
  const [authority] = cited(evidence.quote);
  if (!authority) return blocked;
  const steps = given.steps.map((step) => fields(step, ['do', 'said', 'kind', 'title', 'where', 'of', 'and', 'cue', 'from', 'to']));
  const sources = steps.map((step) => cited(step?.said));
  // A temporary node can only come from an earlier addition in this proposal.
  const missingTemporary = steps.some((step, index) => [step?.of, step?.and, step?.from, step?.to].some((ref) => {
    if (typeof ref !== 'string' || !/^\$\d+$/.test(ref)) return false;
    const maker = Number(ref.slice(1)) - 1;
    return maker < 0 || maker >= index || steps[maker]?.do !== 'add';
  }));
  if (missingTemporary || sources.some((items) => items.length !== 1) ||
      !sources.some(([{ quote, turn }]) => turn.id === authority.turn.id && covers(quote, authority.quote))) return blocked;

  const previous = request.before.findLast((entry) => !('to' in entry));
  const origin = previous ?? (request.hidden === 0 && !request.opening?.cut ? request.opening : undefined);
  const topic = origin && relativeTopic(origin.text, sent.graph);
  const visible = origin && (previous
    ? projection.before.find(({ id }) => sent.dialogueIds.get(id) === origin.id)
    : projection.opening);
  const originalShown = visible?.text === origin?.text;
  const prior = new Map(projection.before.flatMap(({ id, text, rev, to }) => {
    if (to || rev !== request.rev) return [];
    // The excluded side stays in the transcript but cannot authorize an edit or a beside reference.
    const kept = topic?.kept !== undefined && id === visible?.id ? originalShown ? topic.kept : '' : text;
    return [[id, kept] as const];
  }));
  const stated = projection.now.map(({ text }) => text).join('\n');
  const earlier = [...prior.values()];
  const refs = given.refs.map((ref) => fields(ref, ['as', 'said', 'by', 'id', 'beside', 'nth', 'number', 'of', 'side', 'hops', 'end', 'line']));
  if (refs.some((ref) => !ref || !words(ref.said, 400))) return blocked;
  const citedTurns = unique(sources.map(([{ turn }]) => turn));
  const bareTurns = citedTurns.map(({ text }) => withoutQuotes(text));
  if (citedTurns.some(({ id }, index) => {
    const additions = steps.filter((step, stepIndex) => step?.do === 'add' && sources[stepIndex][0].turn.id === id);
    if (!additions.length) return false;
    const namedAnchors = refs.flatMap((ref) => {
      const name = words(ref?.said, 400);
      const target = node(sent, ref?.id);
      return ref?.by === 'board' && name && target && name === sent.title(target) &&
        additions.some((step) => step?.of === ref.as) ? [name] : [];
    });
    return hasInsertionAlternative(bareTurns[index], unique(namedAnchors));
  })) return blocked;
  const requested = bareTurns.map(requests);
  const lexical = requested.some((actions) => actions.some(({ fullTurn }) => fullTurn));
  const anchor = refs.find((ref) => ref?.as === steps[0]?.of);
  const [firstAction] = requested[0];
  const name = words(anchor?.said, 400);
  let clause = firstAction?.clause ?? '';
  if (name && firstAction) {
    const original = citedTurns[0].text.slice(firstAction.from, firstAction.from + clause.length);
    const nameAt = original.indexOf(name);
    const nameEnd = nameAt + name.length;
    // Quotation masking keeps offsets, so a quoted anchor can locate the unquoted object list.
    if (nameAt >= 0 && !clause.slice(0, nameEnd).trim()) clause = name + clause.slice(nameEnd);
  }
  const spokenList = name && insertionHasList(clause, name);
  const firstTitle = words(steps[0]?.title, 160);
  const flattened = steps.length === 1 && firstTitle && titleHasListOperator(firstTitle) && bareTurns[0].includes(firstTitle);
  const samePlacementList = (steps.length > 1 || spokenList || flattened) && citedTurns.length === 1 && anchor?.by === 'board' &&
    steps.every((step) => step?.do === 'add' &&
      (step.of === anchor.as || (typeof step.of === 'string' && step.of.startsWith('$')))) &&
    requested[0].length === 1 && requested[0][0].does === 'add';
  if (lexical || samePlacementList) {
    const [source] = citedTurns;
    const [action] = requested[0];
    const id = node(sent, anchor?.id);
    if (citedTurns.length !== 1 || requested[0].length !== 1 || !action || action.does !== 'add' ||
      authority.turn.id !== source.id || refs.length !== 1 || anchor?.by !== 'board' || !name || !id ||
      name !== sent.title(id) || withoutQuotes(source.text) !== source.text ||
      !Array.isArray(given.excluded) || given.excluded.length || source.text.slice(action.to).trim()) return blocked;

    const titles = steps.flatMap((step) => {
      const title = words(step?.title, 160);
      return title ? [title] : [];
    });
    const direction = insertionList(action.clause, name, titles);
    if (!direction || titles.length !== steps.length || steps.some((step, index) =>
      step?.do !== 'add' || step.kind !== 'draft' || step.of !== (index ? '$' + index : anchor.as) ||
      step.where !== (index ? 'after' : direction))) return blocked;
  }
  const pairs = request.pairs.filter(({ turn }) => sources.some(([source]) => source.turn.id === turn));
  const pointed = unique(pairs.flatMap(({ sure, nodes }) => sure ? nodes : []));
  if (pairs.some(({ sure, nodes }) => !sure || !nodes.length) ||
      pairs.some(({ said }) => !refs.some((ref) => ref?.by === 'pointed' && ref.said === said))) return blocked;
  const withheld = new Set(request.withheld);
  if ([...request.focus, ...request.now.flatMap(({ nodes }) => nodes), ...pointed].some((id) => withheld.has(id)) ||
      sent.graph.mentions(stated).some(({ ids }) => ids.some((id) => withheld.has(id)))) return { ask, retry: false };

  const selected = new Set<string>();
  const selectedNumbers = new Set<number>();
  for (const ref of refs) {
    const said = words(ref?.said, 400);
    if (!ref || !said || said.includes(HIDDEN) || said.includes(UNSENT)) return blocked;
    if (ref.by === 'pointed') {
      const target = typeof ref.nth === 'number' && pointed.at(-ref.nth);
      const matched = pairs.filter((pair) => pair.said === said);
      if (!target || !matched.length || !matched.every((pair) => pair.nodes.includes(target)) ||
        (matched.some((pair) => pair.nodes.length > 1) && !matched.every((pair) =>
          pair.nodes.every((id) => refs.some((other) => other?.by === 'pointed' && other.said === said &&
            typeof other.nth === 'number' && pointed.at(-other.nth) === id))))) return blocked;
    }
    if (ref.by === 'list') {
      const item = listed.find(({ number }) => number === ref.number);
      const { first, last } = speechEvidence(said);
      const numbers = listOrdinals(said).map(({ number }) => number);
      const matches = item && (numbers.length ? numbers.length === 1 && numbers[0] === item.number :
        first ? listed[0] === item : last ? listed.at(-1) === item : compact(said) === compact(item.title));
      if (!item || !matches || !sources.some(([source]) =>
        numbers.length ? citesOrdinal(said, source.quote, source.turn.text, item.number) : source.quote.includes(said))) return blocked;
      selected.add(item.title);
      selectedNumbers.add(item.number);
    }
    if (ref.by === 'board') {
      const id = node(sent, ref.id);
      if (!id || !compact(sent.title(id)).includes(compact(said)) && !sent.graph.lookup(said).includes(id)) return blocked;
      if (!stated.includes(said) && !earlier.at(-1)?.includes(said)) return { ...blocked, part: 'target' };
    }
  }

  // The older resolver masks quoted reference words. A longer ordinal must stay visible until it is checked here.
  if (selectedNumbers.size && sources.some(([source]) => listOrdinals(source.turn.text)
    .some(({ number, said }) => !selectedNumbers.has(number) && !deniedOrdinal(source.turn.text, said)))) return blocked;

  const saved = sent.saved.filter((id) => [...sent.names.values()].some((entry) => entry.id === id));
  const sourcesOfTalk = topic !== undefined
    ? (!previous || previous.rev === request.rev) && originalShown ? topic.nodes : []
    : sent.spoken;
  const spoken = sourcesOfTalk.length === 1 && sourcesOfTalk.every((id) => !withheld.has(id)) ? [...sourcesOfTalk] : [];
  const verification: Outline = {
    ...sent, now: stated, own: earlier, open: [...earlier, ...selected], asking: earlier, listed, pointed,
    fresh: pointed, last_pointed: pointed.at(-1), saved, spoken,
    talked: new Set(spoken), lately: new Set([...spoken, ...pointed]),
  };
  let result;
  const asking: Asking = {};
  const left = (reply: { text: string; options?: SubmarineContextOption[] }) => {
    const ask = localAsk(reply), open = leftOf(given, asking.part, ask, draft, sent);
    return { ask, retry: true, part: asking.part, ...(open && { open }) };
  };
  try {
    result = settle(JSON.stringify({ act: 'edit', refs: given.refs, steps: given.steps, excluded: given.excluded,
      facts: [], options: [], text: '' }), verification,
    { doc, turns, rev: request.rev, text: request.now.map(({ text }) => text).join('\n'), asking });
  } catch (error) {
    if (!(error instanceof CommandError)) throw error;
    return error instanceof Mismatch && error.question ? left(error.question) : { ...blocked, part: asking.part };
  }
  if (result.kind === 'clarify') return left(result);
  if (result.kind !== 'propose' || !result.command || !result.evidence) return blocked;
  const known = new Set([...sent.names.values()].map(({ id }) => id));
  const knownLines = new Set([...sent.lines.values()].map(({ id }) => id));
  function eligible(target: SubmarineContextTarget) {
    return target.kind === 'edge' ? knownLines.has(target.id) : known.has(target.id) && !withheld.has(target.id);
  }
  const edits = result.command.type === 'plan' ? result.command.steps : [result.command];
  const allowed = (kind: SubmarineContextTarget['kind'], id: string | undefined) => id === undefined || /^\$\d+$/.test(id) || eligible({ kind, id });
  if (!edits.every((edit) => {
    switch (edit.type) {
      case 'add': return allowed('node', edit.after) && allowed('node', edit.near);
      case 'rename': return allowed('node', edit.id);
      case 'connect': return allowed('node', edit.source) && allowed('node', edit.target);
      case 'insert': return allowed('edge', edit.edge) && allowed('node', edit.source) && allowed('node', edit.target);
      default: return false;
    }
  })) return blocked;
  return { edit: { text: result.text, command: result.command, evidence: { ...result.evidence, quote: authority.quote } }, retry: false };
}

/** A bare ordinal answers one verified edit question. The selected proposal still goes through settle and the preview. */
function confirmedEditChoice(draft: DialogueDraft, sent: DialogueOutline, listed: SubmarineContextOption[],
  attestation?: DialogueAttestation) {
  const { request, projection } = draft;
  if (request.now.length !== 1) return;
  const number = standaloneOrdinal(request.now[0].text);
  const item = listed.find((item) => item.number === number);
  if (number === undefined || !item || item.target || standaloneOrdinal(projection.now[0].text) !== number) return;
  const trusted = attestation?.editChoice?.(request, number);
  if (!trusted || trusted.rev !== request.rev || trusted.list !== request.events.at(-1)?.id) return;
  const { command } = trusted;
  if ((command.type !== 'insert' && command.type !== 'add') || command.title !== item.title) return;

  const asked = request.before.at(-1);
  const sentAsked = projection.before.at(-1);
  if (!asked || !('to' in asked) || asked.id !== trusted.asked || asked.rev !== trusted.rev ||
    asked.to.length !== 1 || asked.to[0] !== trusted.source ||
    !sentAsked || sent.dialogueIds.get(sentAsked.id) !== asked.id ||
    sentAsked.to?.length !== 1 || sent.dialogueIds.get(sentAsked.to[0]) !== trusted.source) return;

  const earlier = request.before.at(-2);
  const sentEarlier = projection.before.at(-2);
  if (earlier && ('to' in earlier || earlier.rev !== trusted.rev)) return;
  // selectDialogue puts the first turn in opening, outside the history of the immediately preceding question.
  const origin = earlier ?? request.opening;
  const sentOrigin = earlier ? sentEarlier : projection.opening;
  if (!origin || !sentOrigin || origin.id !== trusted.source ||
    sent.dialogueIds.get(sentOrigin.id) !== origin.id || sentOrigin.text !== origin.text) return;
  if (!earlier && (request.hidden !== 0 || sentEarlier || request.opening?.cut || projection.opening?.cut ||
    origin.text.includes(HIDDEN) || origin.text.includes(UNSENT))) return;
  if (!commandIn(origin.text.trim(), origin.text)) return;
  return { number, title: item.title, command };
}

/** The open edit, checked against the words that really were sent. */
export function heldEdit(draft: DialogueDraft, sent: DialogueOutline, doc: FlowDoc, attestation?: DialogueAttestation): Held | undefined {
  const { request, projection } = draft;
  if (attestation?.open) {
    const held = attestation.open(request);
    return held && held.rev === request.rev && held.rev === doc.flow.rev ? held : undefined;
  }
  // A caller that keeps no open edit proves one card or one list only.
  const card = attestation?.pendingRename?.(request), last = request.before.at(-1), shown = projection.before.at(-1);
  if (card && projection.pending && !request.pairs.length && card.rev === doc.flow.rev && last?.id === card.asked && 'to' in last &&
    last.rev === card.rev && shown && sent.dialogueIds.get(shown.id) === card.asked)
    return { asked: true, open: { about: 'card', command: card.command, partial: { ...partsOf(card.command)!, title: undefined }, blank: 'title', choices: [] } };
  const listed = request.events.at(-1);
  const picked = listed?.kind === 'listed' ? confirmedEditChoice(draft, sent, listed.items, attestation) : undefined;
  return picked && { asked: true, open: { about: 'question', blank: 'title', choices: [picked] } };
}

function withoutQuotes(text: string): string {
  return text.replace(/“[^”]*(?:”|$)|‘[^’]*(?:’|$)|「[^」]*(?:」|$)|『[^』]*(?:』|$)|〈[^〉]*(?:〉|$)|《[^》]*(?:》|$)|«[^»]*(?:»|$)|"[^"]*"|(?<![\p{L}\p{N}])'[^'\r\n]+'(?![\p{L}\p{N}])|`[^`]*`/gu,
    (quoted) => ' '.repeat(quoted.length));
}

/** Keep the offsets of numbered options before particles that join alternatives. */
function listOrdinals(source: string) {
  const normalized = withoutQuotes(source).replace(/(\d+\s*번)(?:하고|이랑|랑|과|와|및)/g,
    (phrase, token: string) => token + ' '.repeat(phrase.length - token.length));
  const found = inputLocales().flatMap((locale) => ordinals(normalized, locale));
  return found.filter((entry, index) => found.findIndex((other) =>
    entry.at === other.at && entry.number === other.number && entry.said === other.said) === index).sort((a, b) => a.at - b.at);
}

function standaloneOrdinal(text: string): number | undefined {
  const plain = text.trim().replace(/[.!。]+$/, '').trimEnd();
  const locales = inputLocales();
  const found = new Set(locales.flatMap((locale) => {
    if (locale !== 'ko') {
      const picked = spokenOptionNumber(text, locale);
      return picked === undefined ? [] : [picked];
    }
    const choice = locales.length > 1
      ? plain.replace(/\s*(?:으?로|걸로)(?:\s*(?:해\s*(?:줘|주세요)|하자))?$/u, '').trimEnd() : plain;
    const [ordinal] = ordinals(choice);
    return ordinal?.said === choice ? [ordinal.number] : [];
  }));
  return found.size === 1 ? [...found][0] : undefined;
}

/** Bind the quoted ordinal to a whole token in the source, within the actual step quotation. */
function citesOrdinal(said: string, quote: string, source: string, number: number): boolean {
  const [part] = listOrdinals(said);
  if (!part || part.number !== number) return false;
  const found = listOrdinals(source).filter((entry) => entry.number === number && entry.said === part.said);
  for (let at = source.indexOf(quote); at !== -1; at = source.indexOf(quote, at + 1)) {
    if (found.some((entry) => {
      const start = entry.at - part.at;
      return start >= at && start + said.length <= at + quote.length && source.startsWith(said, start);
    })) return true;
  }
  return false;
}

/** Check the actual request in its full sentence before letting any of its excerpts serve as authority. */
function commandIn(quote: string, source: string): boolean {
  if (quote.trim() === source.trim() && currentIntents(source).some(({ locale, intent }) =>
    locale !== 'ko' && ['step', 'note', 'connect', 'rename', 'insert', 'before', 'after'].includes(intent.kind))) return true;
  const bare = withoutQuotes(source);
  const fullTurn = requests(bare).find((action) => action.fullTurn);
  if (fullTurn) return bare === source && quote.trim() === source.trim() && !source.slice(fullTurn.to).trim();
  const verbs = [...bare.matchAll(/[^.?!。\n]+[.?!。]?/g)].flatMap((sentence) => {
    const text = sentence[0];
    const last = text.replace(/[.?!。]+$/, '').trimEnd();
    const politeRequest = ['줘', '주세요', '줄래', '줄래요'].some((ending) => last.endsWith(ending));
    if (text.trimStart().startsWith('왜 ') || (text.endsWith('?') && !politeRequest)) return [];
    return requests(text).flatMap((action) => {
      const start = action.from + action.clause.length;
      const spoken = text.slice(start, action.to).replace(/[\s\p{P}]+$/u, '');
      if (action.does === 'other' || /(?:[라다자]고|[라다]는)/.test(text.slice(start)) ||
        text.slice(action.to).includes('이유')) return [];
      if (action.fullTurn) return [];
      return [{ from: sentence.index + start, to: sentence.index + start + spoken.length }];
    });
  });
  for (let at = source.indexOf(quote); at !== -1; at = source.indexOf(quote, at + 1)) {
    if (verbs.some(({ from, to }) => at <= from && to <= at + quote.length)) return true;
  }
  return false;
}

function localAsk(result: { text: string; options?: SubmarineContextOption[] }): NonNullable<DialogueDraft['ask']> {
  const [text] = result.text.split(/\n(?=\d+\. )/);
  return { text: text.slice(0, CONTEXT_LIMITS.reply), ...(result.options?.length && { options: result.options }) };
}

/** A retry may replace the proposal and its question only. The first consultation and its evidence still stand. */
export function retryDialogueEdit(raw: string, draft: DialogueDraft, sent: DialogueOutline): DialogueDraft {
  if (raw.length > 32_000) throw malformed();
  const value = answerIn(raw);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw malformed();
  const { edit, ask, offer } = value as RecordValue;
  return { ...draft, edit, offer: offer ?? draft.offer, ask: readAsk(ask, sent) ?? draft.ask };
}

/** An answer that only asks, or that lost a sentence, can be repaired. The first edit and memory stay unless the edit has to be asked again too. */
export function retryDialogueConsultation(raw: string, draft: DialogueDraft, sent: DialogueOutline, edits = false): DialogueDraft {
  const repair = readDialogue(raw, sent, draft.request);
  if (!repair.facts.length && !repair.say.some(({ kind }) => kind !== 'question')) return draft;
  const edit = edits && repair.edit != null ? repair.edit : draft.edit;
  // Losing something again is no better than what is there.
  if (repair.lost && draft.say.some(({ kind }) => kind !== 'question')) return { ...draft, edit };
  return { ...draft, edit, say: repair.say, facts: repair.facts, ask: repair.ask ?? (draft.lost ? draft.ask : undefined),
    ...(draft.lost && repair.options.length && { options: repair.options }) };
}

export function finishDialogue(draft: DialogueDraft, sent: DialogueOutline, doc: FlowDoc, turns: readonly BrainTurn[],
  attestation?: DialogueAttestation):
  { reply: SubmarineDialogueReply; retryEdit: boolean; retryConsultation: boolean; open?: OpenEdit } {
  const { request, acts, options, restore } = draft;
  const moved = doc.flow.rev !== request.rev;
  const board = moved ? outline(boardCaptions(doc, turns), {
    rev: doc.flow.rev, text: '', focus: request.focus, history: [],
  }, { neighbour: false }) : sent;
  const facts = draft.facts.flatMap((fact) => {
    const ids = 'of' in fact ? [fact.of] : [fact.from, fact.to];
    return ids.every((id) => board.graph.nodes.has(id)) ? [{
      text: tell(fact, board).slice(0, CONTEXT_LIMITS.reply), nodes: ids,
    }] : [];
  });
  const say = draft.say.flatMap(({ kind, text, nodes, repaired, within }): SubmarineDialogueReply['say'] => {
    const safe = moved ? text : repaired ?? text;
    if (!safe) return [];
    const wrong = contradictions(safe, board, kind === 'assumption'), fixes = new Map(wrong.map((fix) => [fix.sentence, fix]));
    const pieces = safe.split(/((?<=[.?!。])\s+|\n)/), answer = pieces.map((sentence, index) =>
      index % 2 ? sentence : fixes.get(sentence)?.real ?? sentence).join('');
    // A relation told by the server points at its own nodes, and no longer at those that only the wrong sentence named.
    // The screen goes on with the last node, so what the relation is about comes last.
    const real = unique(wrong.flatMap(({ told }) => told.flatMap((fact) => 'of' in fact ? [fact.of, ...board.graph.focus(fact.of)![fact.side]] : [fact.from, fact.to])))
      .filter((id) => !request.withheld.includes(id) && (!within || within.includes(id))).slice(0, CONTEXT_LIMITS.focus);
    const still = wrong.length ? pieces.flatMap((sentence, index) => index % 2 ? [] : nodesIn(fixes.get(sentence)?.kept ?? sentence, board)) : [];
    const gone = wrong.flatMap(({ sentence }) => nodesIn(sentence, board)).filter((id) => !still.includes(id));
    const own = nodes.filter((id) => board.graph.nodes.has(id) && !gone.includes(id) && !real.includes(id)).slice(0, CONTEXT_LIMITS.focus - real.length);
    return [{ kind, text: answer.slice(0, CONTEXT_LIMITS.reply), nodes: [...own, ...real.reverse()] }];
  });
  const held = moved ? undefined : heldEdit(draft, sent, doc, attestation);
  const settlement: EditCheck = moved
    ? { over: true, ask: draft.edit != null ? { text: dialogueText('보드가 바뀌었습니다. 어디를 편집할지 다시 말해 주세요.') } : undefined, retry: false }
    : draft.withdraw ? anew(draft, sent, doc, turns, held) : editCheck(draft, sent, doc, turns, held);
  const left = settlement.edit || settlement.over || settlement.open || draft.withdraw || restore ? settlement
    : leaveOpen(draft, sent, doc, turns, held, settlement.ask ?? draft.ask);
  let ask = left.ask ?? (!moved && !settlement.edit ? draft.ask : undefined);
  const open = left.open && { ...left.open, numbers: ask?.text === dialogueText(WHICH_NUMBER) ? true as const : undefined };
  const notes = readNotes(draft, sent, doc, attestation);
  const hasCommand = acts.some(({ id, act, quote }) => act === 'command' &&
    request.now.some((turn) => turn.id === id && commandIn(quote, turn.text)));
  const retryConsultation = !hasCommand && !restore && !draft.withdraw && !settlement.open && !facts.length && !say.some(({ kind }) => kind !== 'question') &&
    (draft.ask !== undefined || say.length > 0) && !settlement.edit;
  // One list at a time. A number has to mean the same on the screen and in what is kept.
  const listed = ask?.options && ask !== draft.ask ? [] : options;
  const shownOptions = moved ? options.filter(({ target }) => !target).map((item, i) => ({ ...item, number: i + 1 })) : listed;
  if (retryConsultation) {
    if (!ask && !moved && say[0]) ask = { text: say[0].text };
    say.splice(0, say.length, { kind: 'opinion', text: dialogueText(NO_CONSULTATION), nodes: [] });
  }
  if (!say.length) {
    const text = facts[0]?.text ?? ask?.text ?? (draft.withdraw ? dialogueText('알겠습니다. 이 제안은 저장하지 않습니다.') : restore && !moved ? dialogueText('다시 물을 내용을 확인해 주세요.') : dialogueText(NO_CONSULTATION));
    say.push({ kind: ask || restore ? 'question' : 'opinion', text, nodes: [] });
  }
  return { retryEdit: settlement.retry, retryConsultation, open, reply: {
    rev: request.rev, v: request.v, to: request.now.map(({ id }) => id), acts, say, facts,
    ...(shownOptions.length && { options: shownOptions }), ...(ask && { ask }),
    ...(notes && { notes }), ...(draft.withdraw && { withdraw: draft.withdraw }), ...(!moved && { ...(restore && { restore }), ...(settlement.edit && { edit: settlement.edit }) }),
  } };
}
