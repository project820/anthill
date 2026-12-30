import { ui } from './i18n.ts';
import { timedSubmarinePointWords } from '../../core/src/submarineLanguage.ts';
import type { AppLocale } from '@aflow/core';
import { commandControl, usesCommands } from './submarineCommands.ts';
import { buildSubmarineGraph, type AgentCommand, type SubmarineContextCommand, type SubmarineContextEdit, type SubmarineGraph, type SubmarineGraphEdge } from '@aflow/core';
import { kindLabels } from './labels.ts';
import { MADE_SAID, parseIntent, pointingWords, type Intent, type Ref } from './submarineIntent.ts';

/** What an order is about: finds the nodes meant by a name, a pointing word or the place of the wand. Used while someone speaks and after. */

/** The open board, with the titles as they are shown. Without edges it cannot be told whether a line was saved. */
export interface BoardView { id: string; nodes: { id: string; title: string; kind: string; body?: string; group?: string | null }[]; edges?: { id: string; source?: string; target?: string; label?: string }[];
  /** All its lines, both ways. Worked out once for each version of the board. */
  graph?: SubmarineGraph;
  rev?: number }
/** How everything on the board hangs together. The same nodes and edges give the same one. Nothing when a line has a loose end, or is not known. */
export const graphOf = (board: BoardView): SubmarineGraph | undefined => board.edges?.every(edge => edge.source && edge.target) ?
  board.graph ?? buildSubmarineGraph({ nodes: board.nodes, edges: board.edges as (SubmarineGraphEdge & { id: string })[] }) : undefined;

/** What the talk was about so far. */
export interface Past {
  last?: string;
  /** Several at once: the answer was more than one node, or two were joined. */
  near?: string[];
  /** The node the last question about the lines was about, and then those that were the answer: "방금 설명한 그 두 단계". */
  told?: string[];
  /** The nodes that were added here, the latest last. */
  made?: string[];
  /** The step the card is about. */
  prior?: string;
  /** When the sentence before this one ended. */
  heard?: number;
}

/** Where the wand was. camera changes with every pan and zoom. */
export interface PointerSample { t: number; board: string; node: string | null; camera: number; panning?: boolean }
/** A stay over one node, a circle around some, or a node that was clicked. A circle and a click say more than a stay. */
export interface Pointing { kind: 'hover' | 'circle' | 'select'; board: string; from: number; to: number; nodes: string[] }

export interface Utterance {
  text: string;
  /** Grammar selected for these words. Existing callers use Korean. */
  locale?: AppLocale;
  /** As it was said, when text is how it is read on this board. */
  spoken?: string;
  /** The board that was open when speaking began. */
  board: string;
  /** From the first sound or key to the last. While it is still being said, to is now. */
  from: number; to: number;
  /** about: the time is a guess. It tells the order of the words and never which place was meant. */
  words?: { text: string; from: number; to: number; about?: true }[];
  pointing: Pointing[];
}

/** The line a new step goes into, with its ends as they are now. */
/** Keep an explicitly separate command after a cancellation. Give it only its own pointing evidence. */
export function controlFollowUp(said: Utterance): [Utterance, Utterance] | undefined {
  if (!usesCommands(said.locale)) return;
  const split = /[.!。！;；\n]+\s*/u.exec(said.text);
  if (!split) return;
  const end = split.index + split[0].length, first = said.text.slice(0, split.index), next = said.text.slice(end);
  const control = commandControl(first, said.locale);
  if (!next.trim() || control !== 'cancel' && control !== 'stop') return;
  const normalize = (text: string) => text.normalize('NFC').replace(/[\s.!。！;；]/gu, '').toLowerCase();
  const chunks = (said.words ?? []).map(word => ({ word, text: normalize(word.text) }));
  const leading = normalize(first), trailing = normalize(next);
  let consumed = '', index = 0;
  while (index < chunks.length && consumed.length < leading.length) consumed += chunks[index++].text;
  const rest = chunks.slice(index), word = rest.find(item => item.text)?.word;
  const timed = consumed === leading && rest.map(item => item.text).join('') === trailing &&
    !!word && !word.about && word.from < word.to && word.from >= said.from && word.to <= said.to;
  return [
    { ...said, text: first, pointing: [], words: undefined },
    { ...said, text: next, ...(timed ? { from: word.from, words: rest.map(item => item.word),
      pointing: said.pointing.filter(item => item.from >= word.from) } : { pointing: [], words: said.words ? [] : undefined }) },
  ];
}

export interface Line { edge: string; source: string; target: string }
export type Slot = 'near' | 'target' | 'from' | 'to';
export type Draft =
  /** step: one without a line, as on an empty board. */
  | { kind: 'note' | 'step'; title: string; near?: string }
  /** line: it goes into that one. branch: a line of its own, and the others stay. false: that was turned down. */
  | { kind: 'after'; title: string; target?: string; line?: Line; branch?: boolean }
  | { kind: 'before'; title: string; target?: string; line?: Line }
  | { kind: 'insert'; title: string; from?: string; to?: string; line?: Line; /** Said as going from the one to the other. */ directed?: true }
  | { kind: 'rename'; title: string; target?: string }
  | { kind: 'connect'; from?: string; to?: string }
  /** Several edits that are one: "$1" is what the first of them makes. */
  | { kind: 'plan'; steps: SubmarineContextEdit[] }
  /** Several things that were said at once, while one of them is being asked about. picks: the answers so far. */
  | { kind: 'many'; said: Utterance; past: Past; picks: string[] }
  | { kind: 'undo' | 'redo' };
/** id is a node, or for an end of a line 'from' or 'to'. Hand it back with choose. */
export interface Option { id: string; title: string }

export const BEFORE = 2500;
const STAY = 300, REST = 8000, AFTER = 1500, AROUND = 300;

/** The stays over a node, from the samples up to now. A pointer at rest sends no samples, so the last stay runs until now. */
export function hovers(samples: readonly PointerSample[], now: number): Pointing[] {
  const found: Pointing[] = [];
  let start = 0;
  for (let i = 1; i <= samples.length; i++) {
    const first = samples[start], next = samples[i];
    if (!first) break;
    if (next && next.node === first.node && next.board === first.board && !!next.panning === !!first.panning) continue;
    const before = samples[start - 1], to = next?.t ?? now;
    // A node that slid under a pointer at rest was not pointed at.
    const slid = !!before && before.camera !== first.camera;
    if (first.node && !first.panning && !slid && to - first.t >= STAY) found.push({ kind: 'hover', board: first.board, from: first.t, to, nodes: [first.node] });
    start = i;
  }
  return found;
}

// ---------------- what an order needs ----------------
export const slots = (draft: Draft): Slot[] => draft.kind === 'connect' || draft.kind === 'insert' ? ['from', 'to'] : draft.kind === 'note' || draft.kind === 'step' ? ['near'] : draft.kind === 'after' || draft.kind === 'before' || draft.kind === 'rename' ? ['target'] : [];
export const read = (draft: Draft, slot: Slot) => (draft as Partial<Record<Slot, string>>)[slot];
/** Another node has other lines, so the line goes. */
export const fill = (draft: Draft, slot: Slot, id: string) => { const { line: _, ...kept } = { line: undefined, ...draft }; return { ...kept, [slot]: id } as Draft; };

/** A draft without a name has the empty one. */
export function commandOf(draft: Draft): SubmarineContextCommand | Extract<AgentCommand, { type: 'undo' | 'redo' }> | undefined {
  if ('title' in draft && !draft.title) return;
  if ('line' in draft && draft.line) return { type: 'insert', ...draft.line, kind: 'draft', title: draft.title };
  switch (draft.kind) {
    case 'note': case 'step': return { type: 'add', kind: draft.kind === 'note' ? 'note' : 'draft', title: draft.title, ...(draft.near && { near: draft.near }) };
    case 'after': return draft.target ? { type: 'add', kind: 'draft', title: draft.title, after: draft.target } : undefined;
    case 'before': case 'insert': return;
    case 'rename': return draft.target ? { type: 'rename', id: draft.target, title: draft.title } : undefined;
    case 'connect': return draft.from && draft.to ? { type: 'connect', source: draft.from, target: draft.to } : undefined;
    case 'plan': return draft.steps.length === 1 ? draft.steps[0] : { type: 'plan', steps: draft.steps };
    case 'many': return;
    default: return { type: draft.kind };
  }
}

// ---------------- which node ----------------
export type Found = { id: string } | { ask: string; options: Option[] };

export const plain = (text: string) => text.normalize('NFC').toLowerCase().replace(/[\s'"“”‘’,!?]|(?<!\d)\.|\.(?!\d)/g, '');
export const options = (board: BoardView, ids: string[]): Option[] => ids.flatMap(id => board.nodes.filter(node => node.id === id).map(node => ({ id, title: node.title || '제목 없음' })));

function oneApart(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 1 || Math.min(a.length, b.length) < 3) return false;
  let i = 0, j = 0, off = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++off > 1) return false;
    if (a.length >= b.length) i++;
    if (b.length >= a.length) j++;
  }
  return off + (a.length - i) + (b.length - j) <= 1;
}

export function byName(text: string, board: BoardView, near: string[], locale?: AppLocale): Found {
  if (!usesCommands(locale) && /^(?:이름|제목)\s*(?:이\s*)?없는(?:\s*(?:노드|거|것))?$/.test(text.trim())) {
    const blank = board.nodes.filter(node => !node.title.trim()).map(node => node.id);
    return { ask: blank.length ? '이름 없는 노드가 ' + blank.length + '개입니다. ' + (blank.length === 1 ? '이것인가요?' : '어느 것인가요?') : '이름 없는 노드가 없습니다. 노드를 가리켜 주세요.', options: options(board, blank.slice(0, 6)) };
  }
  const keyOf = usesCommands(locale) ? (value: string) => value.normalize('NFC').toLowerCase().trim().replace(/\s+/g, ' ') : plain;
  const same = (name: string) => board.nodes.filter(node => keyOf(node.title) === keyOf(name)).map(node => node.id);
  let ids = same(text);
  if (!ids.length && !usesCommands(locale)) ids = same(text.replace(/\s*(?:메모|단계|항목)$/, ''));
  if (ids.length === 1) return { id: ids[0] };
  if (ids.length > 1) {
    const pointed = ids.filter(id => near.includes(id));
    if (!usesCommands(locale) && pointed.length === 1) return { id: pointed[0] };
    return { ask: ui('‘{0}’ 노드가 {1}개입니다. 어느 것인가요?', text, ids.length), options: options(board, ids) };
  }
  if (usesCommands(locale)) return { ask: ui('‘{0}’ 노드를 찾지 못했습니다. 가리키거나 이름을 다시 말해 주세요.', text), options: [] };
  const key = plain(text);
  const close = key.length < 2 ? [] : board.nodes.filter(node => { const title = plain(node.title); return title && (oneApart(title, key) || title.includes(key)); }).map(node => node.id);
  if (!close.length) return { ask: ui('‘{0}’ 노드를 찾지 못했습니다. 가리키거나 이름을 다시 말해 주세요.', text), options: [] };
  return { ask: '‘' + text + '’ 노드가 없습니다. ' + (close.length === 1 ? '이것인가요?' : '이 가운데 있나요?'), options: options(board, close.slice(0, 4)) };
}

export const NAME_ONLY = '바꿀 수 있는 것은 노드의 이름뿐이라 보드를 그대로 두었습니다. 이름이라면 “예약 확인 이름을 입금 확인으로 바꿔 줘”처럼 보드에 있는 이름으로 말해 주세요.';
const VALUES = new Set(Object.values(kindLabels).map(plain)), COLOUR = /^(?:빨강|파랑|노랑|초록|주황|보라|검정|하양|분홍|연두)$|색$/;
/** "이거 색을 빨강으로 바꿔 줘", "결제 확인을 승인 노드로 바꿔 줘": something of a node that is not its name must not end up as one. Whoever says "이름" means the name.
 * sure: not when the node may only be called by something that was said before. */
export function beyondName(intent: Intent, said: Utterance, board: BoardView, sure = false): boolean {
  if (usesCommands(said.locale) || intent.kind !== 'rename' || /이름|제목/.test(said.text) || /["“'‘]/.test(said.text)) return false;
  if (VALUES.has(plain(intent.title)) || COLOUR.test(intent.title.trim())) return true;
  const thing = intent.target.type === 'name' ? intent.target.text : intent.target.type === 'point' ? intent.target.noun : undefined;
  if (!thing || /^(?:노드|메모|단계|항목)$/.test(thing)) return false;
  const found = byName(thing, board, []);
  return !('id' in found) && ((!sure && !found.options.length) || board.nodes.some(({ title }) => title.trim() && thing.startsWith(title.trim() + ' ')));
}

export const overlap = (item: Pointing, from: number, to: number) => item.from <= to && item.to >= from;
/** What says most about where this sentence points. A circle, or a node chosen since the sentence before, says it for sure. A node chosen long ago counts as long as it stays chosen,
 * but a stay that is shorter and newer comes first. The wand always rests somewhere, so that says least. */
export function evidence(said: Utterance, past: Past = {}): { items: Pointing[]; strong: boolean } {
  const inTime = said.pointing.filter(item => overlap(item, said.from - BEFORE, said.to) || item.kind === 'select');
  const now = inTime.filter(item => item.kind === 'circle' || (item.kind === 'select' && item.from >= said.from - BEFORE));
  const fresh = now.length ? now : inTime.filter(item => item.kind === 'select' && item.from > (past.heard ?? -Infinity));
  if (fresh.length) return { items: fresh, strong: true };
  const hovers = inTime.filter(item => item.kind === 'hover'), moving = hovers.filter(item => item.to - item.from < REST), chosen = inTime.filter(item => item.kind === 'select');
  return { items: moving.length ? moving : chosen.length ? chosen : hovers, strong: false };
}
/** The places in the order they were pointed at, the same place twice in a row counted once. */
function sequence(items: Pointing[]) {
  const out: Pointing[] = [];
  for (const item of [...items].sort((a, b) => a.from - b.from || a.to - b.to)) {
    if (out.at(-1)?.nodes.join() !== item.nodes.join()) out.push(item);
  }
  return out;
}

/** Match each exact, independent speech span to one unambiguous gesture. */
export function timedPointing<T extends Pointing>({ text, locale, words, from, to }: Utterance, items: readonly T[]) {
  const times = timedSubmarinePointWords(text, words ?? [], from, to, phrase => pointingWords(phrase, locale));
  if (!times) return;
  if (items.some(({ from, to }) => !Number.isFinite(from) || !Number.isFinite(to) || from > to)) return;
  const matches = times.map(time => {
    const candidates = items.filter(item => item.from === item.to
      ? item.from >= time.from && item.from < time.to
      : item.from < time.to && item.to > time.from);
    const [item] = candidates;
    if (!item || item.nodes.length !== 1 || candidates.some(candidate => candidate.nodes.length !== 1 || candidate.nodes[0] !== item.nodes[0])) return;
    return { said: time.said, item };
  });
  if (!matches.every(match => match !== undefined) || new Set(matches.map(({ item }) => item.nodes[0])).size !== matches.length) return;
  return matches;
}

/** One place for every wanted pointing word, or for none of them. */
function places(said: Utterance, wanted: number[], skip: string[], past: Past = {}): { found?: Pointing[]; seen: Pointing[]; exact?: true } {
  const items = evidence({ ...said, pointing: said.pointing.filter(item => item.board === said.board)
    .map(item => ({ ...item, nodes: item.nodes.filter(id => !skip.includes(id)) })).filter(item => item.nodes.length) }, past).items;
  const seen = sequence(items);
  if (usesCommands(said.locale) && (wanted.length > 1 || wanted.length === 1 &&
    (said.words !== undefined || parseIntent(said.text, said.locale).kind === 'connect'))) {
    const matches = timedPointing(said, items);
    // An unquoted name can contain a pointing word. It cannot supply timing for another reference.
    const found = matches?.length === wanted.length && wanted.every((nth, i) => nth === i)
      ? matches.map(({ item }) => item) : undefined;
    return { found, seen, exact: true };
  }
  const words = pointingWords(said.text, said.locale);
  const times = (said.words ?? []).filter(word => /^[이저그요]$/.test(word.text) || pointingWords(word.text, said.locale).length === 1);
  const timed = times.length === words.length ? times.map(word => word.about ? undefined : word) : undefined;
  if (wanted.length === 1) {
    if (seen.length === 1) return { found: seen, seen };
    if (seen.length === words.length && wanted[0] < seen.length) return { found: [seen[wanted[0]]], seen };
    const word = timed?.[wanted[0]];
    if (word) {
      const around = sequence(seen.filter(item => overlap(item, word.from - BEFORE, word.to + AFTER)));
      if (around.length === 1) return { found: around, seen };
      const during = sequence(seen.filter(item => overlap(item, word.from - AROUND, word.to + AROUND)));
      if (during.length === 1) return { found: during, seen };
      return { seen: around.length ? around : seen };
    }
    return { seen };
  }
  if (seen.length === wanted.length) return { found: seen, seen };
  if (timed) {
    const each = wanted.map(nth => {
      const word = timed[nth];
      return word && sequence(seen.filter(item => overlap(item, word.from - AROUND, word.to + AROUND)));
    });
    if (each.every(items => items?.length === 1)) return { found: each.map(items => items![0]), seen };
  }
  return { seen };
}

const BACK = /^(?:거기|그)/;

/** Finds the node of every target of the sentence. skip: nodes that were just turned down. */
export function findAll(refs: Ref[], said: Utterance, board: BoardView, past: Past, skip: string[] = [], held: string[] = []): Found[] {
  const roots = refs.map(root), found = directly(roots, said, board, past, skip, held);
  return refs.map((ref, i) => beside(ref, found[i], board));
}
/** "그 다음 노드" is found from the node it is said of. */
const root = (ref: Ref): Ref => ref.type === 'next' || ref.type === 'prev' ? root(ref.of) : ref;
function beside(ref: Ref, found: Found, board: BoardView): Found {
  if (ref.type !== 'next' && ref.type !== 'prev') return found;
  // A node may be called just that.
  const named = board.nodes.filter(node => plain(node.title) === plain(ref.text));
  if (named.length === 1) return { id: named[0].id };
  const of = beside(ref.of, found, board);
  if (!('id' in of)) return of;
  const graph = graphOf(board), at = graph?.focus(of.id), ids = ref.type === 'next' ? at?.after : at?.before, where = '‘' + (at?.node.title || '제목 없음') + '’ ' + (ref.type === 'next' ? '다음' : '앞');
  if (!ids) return { ask: '선의 연결 정보를 읽지 못했습니다. 노드를 가리키거나 이름을 말해 주세요.', options: [] };
  return ids.length === 1 ? { id: ids[0] } : ids.length ? { ask: where + ' 노드가 ' + ids.length + '개입니다. 어느 것인가요?', options: options(board, [...ids]) } : { ask: where + '에는 이어진 노드가 없습니다. 어느 노드인가요?', options: [] };
}

function directly(refs: Ref[], said: Utterance, board: BoardView, past: Past, skip: string[], held: string[]): Found[] {
  const known = (id: string) => board.nodes.some(node => node.id === id);
  const points = refs.filter(ref => ref.type === 'point');
  const { strong } = evidence(said, past), { last } = past, near = (past.near ?? []).filter(id => known(id) && !skip.includes(id));
  const { found, seen, exact } = places(said, points.map(ref => ref.nth), skip, past);
  const everything = [...new Set(seen.flatMap(item => item.nodes))].filter(known);
  return refs.map((ref): Found => {
    if (ref.type === 'name') return byName(ref.text, board, everything, said.locale);
    if (ref.type === 'made') {
      const made = past.made ?? [], id = made.at(-1), others = made.filter(known).reverse();
      return id && known(id) ? { id } : { ask: others.length ? '방금 넣은 노드는 지금 보드에 없습니다. 이 노드인가요?' : '방금 넣은 노드를 모르겠습니다. 가리키거나 이름을 말해 주세요.', options: options(board, others.slice(0, 3)) };
    }
    if (ref.type === 'end' || ref.type === 'first') {
      const graph = graphOf(board), ids = (ref.type === 'end' ? graph?.ends : graph?.starts) ?? [], word = ref.type === 'end' ? '맨 끝' : '맨 앞';
      return ids.length === 1 ? { id: ids[0] } : { ask: ids.length ? word + ' 노드가 ' + ids.length + '개입니다. 어느 것인가요?' : '선으로 이어진 흐름이 없어 ' + word + '을 정할 수 없습니다. 노드를 가리키거나 이름을 말해 주세요.', options: options(board, ids.slice(0, 6)) };
    }
    if (ref.type === 'prior' && past.prior && known(past.prior)) return { id: past.prior };
    const before = last && known(last) && !skip.includes(last) ? last : undefined;
    // What the talk is about: a circle or a click now, what was spoken of last, or where the wand rests.
    if (ref.type === 'context' || ref.type === 'prior' || ref.type === 'next' || ref.type === 'prev') {
      if (!strong && before) return { id: before };
      if (!strong && near.length > 1) return { ask: '어느 노드인가요?', options: options(board, near.slice(0, 6)) };
      return everything.length === 1 ? { id: everything[0] } : { ask: '어느 노드인가요? 가리키거나 이름을 말해 주세요.', options: options(board, everything) };
    }
    const fits = (id: string) => {
      const node = board.nodes.find(item => item.id === id)!;
      return !ref.noun || plain(node.title).includes(plain(ref.noun)) || (ref.noun === '메모' && node.kind === 'note');
    };
    const place = found?.[points.indexOf(ref)];
    if (exact && !place) return { ask: ui('어느 노드인지 정하지 못했습니다. 하나를 골라 주세요.'), options: options(board, everything) };
    // What was circled to halt the work stands, unless something else was circled or clicked since.
    if (!usesCommands(said.locale) && held.length && !seen.some(item => item.kind !== 'hover')) {
      const stayed = held.filter(id => everything.includes(id));
      const one = held.length === 1 ? held : stayed;
      return one.length === 1 ? { id: one[0] } : { ask: '어느 노드인가요?', options: options(board, held) };
    }
    // The wand always rests somewhere, so "그 다음에" goes back to what was spoken of unless something was circled or clicked.
    if (BACK.test(ref.word) && !strong && before && fits(before)) return { id: before };
    if (BACK.test(ref.word) && !strong && !before && near.length > 1) return { ask: '어느 노드인가요?', options: options(board, near.filter(fits).slice(0, 6)) };
    if (!place) {
      const likely = everything.filter(fits);
      if (points.length === 1 && ref.noun && likely.length === 1) return { id: likely[0] };
      if (!seen.length && ref.noun && !/^(?:노드|메모)$/.test(ref.noun)) return byName(ref.noun, board, []);
      // Nothing is pointed at now, so "이거" is what the talk is about.
      if (!usesCommands(said.locale) && !seen.length && points.length === 1 && before && fits(before)) return { id: before };
      return seen.length ? { ask: '어느 노드인지 정하지 못했습니다. 하나를 골라 주세요.', options: options(board, points.length === 1 ? likely : everything) } :
        { ask: '어느 노드인지 모르겠습니다. 노드를 가리키면서 말하거나 이름을 말해 주세요.', options: [] };
    }
    const ids = place.nodes.filter(known);
    if (!ids.length) return { ask: '가리킨 노드가 삭제되어 보드에 없습니다. 다른 노드를 가리켜 주세요.', options: [] };
    const right = ids.filter(fits);
    if (right.length === 1) return { id: right[0] };
    if (!right.length) return { ask: '가리킨 노드의 이름이 ‘' + ref.noun + '’와 다릅니다. 어느 노드인가요?', options: options(board, ids) };
    return { ask: '노드가 ' + right.length + '개 들어 있습니다. 어느 것인가요?', options: options(board, right) };
  });
}

/** Every node a sentence speaks of or points at so far, in order, and the words that are left. pointed: a pointing word was said. unsure: what it may point at, when that is not clear. */
export function mentioned(said: Utterance, board: BoardView, past: Past = {}): { ids: string[]; rest: string; pointed: boolean; unsure: string[] } {
  const words = pointingWords(said.text, said.locale), ids: string[] = [], unsure: string[] = [];
  if (words.length) {
    const found = findAll(words.map((word, nth) => ({ type: 'point', word, nth })), said, board, past);
    const sure = found.flatMap(item => 'id' in item ? [item.id] : []);
    unsure.push(...new Set(found.flatMap(item => 'id' in item ? [] : item.options.map(({ id }) => id))));
    // Fewer places than words so far: the wand is still on its way to the next.
    ids.push(...(sure.length ? sure : places(said, [], [], past).seen.filter(item => item.nodes.length === 1).flatMap(item => item.nodes).slice(0, words.length)));
  }
  // "방금 추가한 것" is the step that was added last, whatever was spoken of since.
  const added = usesCommands(said.locale) ? null : MADE_SAID.exec(said.text), id = past.made?.at(-1), stands = board.nodes.some(node => node.id === id);
  if (added && stands) ids.push(id!);
  let rest = added && (stands || added[1]) ? said.text.replace(added[0], ' '.repeat(added[0].length)) : said.text;
  const titles = board.nodes.filter(node => plain(node.title).length > 1).sort((a, b) => b.title.length - a.title.length), named: { id: string; at: number }[] = [];
  for (const { id, title } of titles) {
    const at = rest.indexOf(title);
    if (at < 0) continue;
    named.push({ id, at });
    rest = rest.slice(0, at) + '·'.repeat(title.length) + rest.slice(at + title.length);
  }
  ids.push(...named.sort((a, b) => a.at - b.at).map(item => item.id));
  // A name is known before it has been said to the end, once only one node can be meant.
  const begun = plain(said.text);
  if (!ids.length && begun.length > 2) {
    const only = board.nodes.filter(node => plain(node.title).startsWith(begun));
    if (only.length === 1) ids.push(only[0].id);
  }
  return { ids: [...new Set(ids)].filter(id => board.nodes.some(node => node.id === id)), rest: rest.replace(/·+/g, ' '), pointed: !!words.length || !!added?.[1], unsure };
}
