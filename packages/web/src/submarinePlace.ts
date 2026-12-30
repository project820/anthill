import type { SubmarineGraphEdge } from '@aflow/core';
import { getAppLocale, ui } from './i18n.ts';
import { evidence, findAll, graphOf, plain, type BoardView, type Draft, type Found, type Line, type Option, type Past, type Slot, type Utterance } from './submarineTarget.ts';
import { cite, citeRo, misplaced, type Between, type Ref } from './submarineIntent.ts';

/** Where a new step goes, worked out from the lines that are really there. It is only ever asked when more than one place fits: nothing is chosen for the user. */

/** The answer that leaves every line as it is and begins a branch. */
export const BRANCH = 'branch';
type Edge = Pick<SubmarineGraphEdge, 'id' | 'source' | 'target' | 'label'>;
type PlaceLabel = { from: string; to: string; label?: string; ordinal?: number } | 'branch';
type PlaceOption = Option & { placeLabel?: PlaceLabel };
const titleOf = (board: BoardView, id: string) => board.nodes.find(node => node.id === id)?.title || '';
const count = (value: number) => value.toLocaleString(getAppLocale());

/** Keys and titles used by speech matching stay independent from the displayed label. */
export function placeOptionLabel({ title, placeLabel }: PlaceOption): string {
  if (!placeLabel) return title;
  if (placeLabel === 'branch') return ui('새 갈래로 추가');
  const { from, to, label, ordinal } = placeLabel;
  const ends = (from || ui('제목 없음')) + ' → ' + (to || ui('제목 없음'));
  const named = label ? ends + ' (' + label + ')' : ends;
  return ordinal === undefined ? named : ui('{0} · {1}번째 선', named, count(ordinal));
}

/** Lines to choose from. Two between the same nodes are told apart by their names, or by their order. */
export function lineOptions(board: BoardView, lines: readonly Edge[]): PlaceOption[] {
  const labels = lines.map(line => ({ from: titleOf(board, line.source), to: titleOf(board, line.target), label: line.label?.trim() }));
  const titles = labels.map(({ from, to, label }) => (from || '제목 없음') + ' → ' + (to || '제목 없음') + (label ? ' (' + label + ')' : ''));
  return lines.map(({ id }, i) => {
    const title = titles[i];
    const ordinal = titles.indexOf(title) === titles.lastIndexOf(title) ? undefined : titles.slice(0, i + 1).filter(item => item === title).length;
    return { id, title: ordinal === undefined ? title : title + ' · ' + ordinal + '번째 선', placeLabel: { ...labels[i], ordinal } };
  });
}
const lineOf = ({ id, source, target }: Edge): Line => ({ edge: id, source, target });
/** Without what was worked out from the lines, so it is worked out anew. */
export function unplaced(draft: Draft): Draft {
  if (!('line' in draft)) return draft;
  const { line: _, ...kept } = draft;
  return kept;
}

/** The draft with the line it goes into, or what has to be asked first. doubt: a line that could be meant is asked about even when it is the only one. */
export function place(given: Draft, board: BoardView, doubt = false): { draft: Draft; ask?: undefined; options?: undefined } | { draft: Draft; ask: string; options: PlaceOption[] } {
  if (given.kind !== 'after' && given.kind !== 'before' && given.kind !== 'insert') return { draft: given };
  const graph = graphOf(board);
  if (!graph) return given.kind === 'after' ? { draft: given } : { draft: given, ask: ui('선의 연결 정보를 읽지 못해 사이에 넣을 수 없습니다. 보드를 다시 연 뒤 말해 주세요.'), options: [] };
  if (given.kind === 'after' && given.branch) return { draft: given };
  const known = given.line && graph.edges.get(given.line.edge);
  const draft = unplaced(given) as typeof given, name = (id: string) => titleOf(board, id) || ui('제목 없음');
  const ko = getAppLocale() === 'ko';
  const named = (id: string, closed = '', open = '') => ko ? cite(name(id), closed, open) : name(id);
  const toward = (id: string) => ko ? citeRo(name(id)) : name(id);
  const into = (line: Edge) => {
    const found = graph.insertBetween(line.source, line.target, line.id);
    return found.kind === 'insert' ? { draft: { ...draft, line: lineOf(line) } as Draft } :
      { draft, ask: ui('{0} {1} 잇는 선에는 끼워 넣지 못합니다. {2}', named(line.source, '과', '와'), named(line.target, '을', '를'),
        'reason' in found ? ui(found.reason) : ui('보드에서 직접 넣어 주세요.')), options: [] };
  };
  if (known && known.source === given.line!.source && known.target === given.line!.target) return into(known);
  if (draft.kind === 'insert') {
    const { from, to } = draft;
    if (!from || !to || !graph.nodes.has(from) || !graph.nodes.has(to)) return { draft };
    // Lines both ways: one particle that was heard wrong would turn it around, so that is asked.
    const there = graph.nodes.get(from)!.out.filter(line => line.target === to), back = graph.nodes.get(to)!.out.filter(line => line.target === from), lines = [...there, ...back];
    // The way that was said is not there. The other way is never taken for it.
    if (draft.directed && !there.length && (back.length || !graph.path(from, to))) return { draft, ask: ui('{0}에서 {1} 가는 선은 없습니다. {2}', named(from), toward(to),
      back.length ? ui('반대로 가는 선만 있습니다. 그 선에 넣을까요?') : ui('이어진 두 노드를 말하거나 먼저 둘을 이어 주세요.')), options: lineOptions(board, back) };
    if (lines.length === 1) return into(lines[0]);
    if (lines.length) return { draft, ask: ui('두 노드 사이에 선이 {0}개입니다. 어느 선에 넣을까요?', count(lines.length)), options: lineOptions(board, lines) };
    const way = graph.path(from, to) ?? (draft.directed ? undefined : graph.path(to, from)), a = named(from, '과', '와'), b = named(to, '은', '는');
    return way?.length ? { draft, ask: ui('{0} {1} 바로 이어져 있지 않고 사이에 다른 노드가 있습니다. 어느 선에 넣을까요?', a, b), options: lineOptions(board, way.slice(0, 6)) } :
      { draft, ask: ui('{0} {1} 이어져 있지 않습니다. 이어진 두 노드를 말하거나 먼저 둘을 이어 주세요.', a, b), options: [] };
  }
  const { target } = draft, node = target ? graph.nodes.get(target) : undefined;
  if (!node) return { draft };
  if (draft.kind === 'before') {
    if (!node.in.length) return { draft, ask: ui('{0} 앞에 이어진 노드가 없습니다. 앞에 놓으려면 새 노드를 만든 뒤 둘을 이어 주세요.', named(node.id, '은', '는')), options: [] };
    return node.in.length === 1 ? into(node.in[0]) : { draft, ask: ui('{0} 들어오는 선이 {1}개입니다. 어느 선에 넣을까요?', toward(node.id), count(node.in.length)), options: lineOptions(board, node.in) };
  }
  if (!node.out.length) {
    const found = graph.insertAfter(node.id);
    return 'reason' in found ? { draft, ask: ui(found.reason), options: [] } : { draft };
  }
  // A line out of these needs a condition, which only the board can give it.
  const side: PlaceOption[] = draft.branch === false || node.kind === 'decision' || node.kind === 'approval' || node.kind === 'group' ? [] : [{ id: BRANCH, title: '새 갈래로 추가', placeLabel: 'branch' }];
  if (node.out.length > 1 || doubt) return { draft, ask: node.out.length > 1 ? ui(side.length ? '{0} 뒤로 선이 {1}개입니다. 어느 선에 넣을까요, 새 갈래로 둘까요?' : '{0} 뒤로 선이 {1}개입니다. 어느 선에 넣을까요?', named(node.id, '은', '는'), count(node.out.length)) :
    ui('{0} {1} 사이에 넣을까요, 새 갈래로 둘까요?', named(node.id, '과', '와'), named(node.out[0].target)), options: [...lineOptions(board, node.out), ...side] };
  const found = into(node.out[0]);
  return found.ask !== undefined && side.length ? { ...found, ask: ui('{0} 기존 연결을 두고 새 갈래로 넣을까요?', found.ask), options: side } : found;
}

/** Words for how things hang together, with more after them: they say where, and what comes after them is the name. */
const HANGS = '(?:\\S*(?:갈래|분기|경로|길목|쪽|방향|구간|사이|중간|가운데)(?:쯤|께)?|길|선|부분|직전|직후|이전|이후)(?:에서는?|에다가?|에는?|으로는?|로는?|의)?';
const LEADS = /(?:^|\s)(?:가는|이어지는|이어진|연결된|잇는|향하는|넘어가는|빠지는|나가는|들어오는)\s+(?:길|선|쪽|갈래|부분|구간|사이|중간|데|곳)\S*\s+\S/;
/** Whether a place that could not be read is still in a name that was not put in quotes. A name with a place in it is never made: the model or the user has to say what was meant. */
export const unread = (title: string, board: BoardView) => misplaced(title) || LEADS.test(title) || /\S\s+\S*갈래\s+\S/.test(title) ||
  (new RegExp('(?:^|\\s)' + HANGS + '\\s+\\S').test(title) && board.nodes.some(node => { const name = node.title.trim().replace(/[.?!]+$/, ''); return name.length > 1 && (' ' + title + ' ').includes(' ' + name + ' '); }));

/** The two nodes of "이 둘 사이에": circled together, pointed at one after the other, or what was just spoken of. */
export function pairOf(said: Utterance, board: BoardView, past: Past): { ids: [string, string] } | { ask: string; options: PlaceOption[] } {
  const known = (ids: string[]) => [...new Set(ids)].filter(id => board.nodes.some(node => node.id === id));
  const { items, strong } = evidence(said, past), shown = known(items.flatMap(item => item.nodes)), near = known(past.near ?? []);
  // "방금 설명한 그 두 단계" is what was just told, wherever the wand is.
  const told = known(past.told ?? []), back = /(?:방금|아까|좀\s*전에)\s*(?:[내네]가\s*)?(?:말한|설명한|얘기한|물어본|답한)|(?:말한|설명한|얘기한|물어본|답한)\s*(?:그\s*)?(?:둘|두\s)/.test(said.text), before = told.length > 1 ? told : near;
  const seen = back ? before : strong || before.length < 2 || (shown.length > 1 && !/그\s*(?:둘|두\s)/.test(said.text)) ? shown : before;
  if (seen === told && told.length > 2) {
    const lines = [...graphOf(board)?.edges.values() ?? []].filter(line => told.includes(line.source) && told.includes(line.target));
    return { ask: ui('방금 말씀드린 노드가 {0}개입니다. 어느 선에 넣을까요?', count(told.length)), options: lineOptions(board, lines.slice(0, 6)) };
  }
  if (seen.length === 2) return { ids: [seen[0], seen[1]] };
  const graph = graphOf(board), touching = seen.length === 1 ? [...graph?.nodes.get(seen[0])?.in ?? [], ...graph?.nodes.get(seen[0])?.out ?? []] : [...graph?.edges.values() ?? []].filter(line => seen.includes(line.source) && seen.includes(line.target));
  return { ask: touching.length ? ui('어느 두 노드 사이인가요? 하나를 고르거나 두 이름을 말해 주세요.') : ui('어느 두 노드 사이인가요? 두 노드를 함께 동그라미로 묶거나 두 이름을 말해 주세요.'), options: lineOptions(board, touching.slice(0, 6)) };
}

/** Both ends of "A와 B 사이에". A name may hold the word that joins them, so every way to read it is tried on the board. */
export function endsOf(between: Extract<Between, { from: Ref }>, said: Utterance, board: BoardView, past: Past): [Slot, Found][] {
  if (!between.to) return [['from', findAll([between.from], said, board, past)[0]]];
  const ways = [[between.from, between.to], ...between.or ?? []].map(refs => findAll(refs, said, board, past));
  const found = ways.find(items => items.every(item => 'id' in item)) ?? ways.find(items => items.some(item => 'id' in item)) ?? ways[0], graph = graphOf(board);
  // Two nodes have the name, and only one of them is joined to the other end.
  const settled = found.map((item, i): Found => {
    const other = found[1 - i], node = 'id' in other ? graph?.nodes.get(other.id) : undefined;
    if ('id' in item || !node || item.options.length < 2) return item;
    const joined = item.options.filter(({ id }) => node.out.some(line => line.target === id) || node.in.some(line => line.source === id));
    return joined.length === 1 ? { id: joined[0].id } : item;
  });
  return [['from', settled[0]], ['to', settled[1]]];
}

/** The one node that has exactly this name. */
export const exactly = (title: string, board: BoardView) => board.nodes.filter(node => plain(node.title) === plain(title)).map(node => node.id);
