import { usesCommands } from './submarineCommands.ts';
import { bindSubmarineRef, type SubmarineContextEdit, type SubmarineRef } from '@aflow/core';
import { cite, clauses, joinedNames, nameless, parseIntent, pointingWords, twoWays, UNPLACED, type Intent, type Ref } from './submarineIntent.ts';
import { BRANCH, exactly, pairOf, place, unread } from './submarinePlace.ts';
import { inQuotes } from './submarineConversation.ts';
import { onlyPlace, reading, unnamed } from './submarineSlots.ts';
import { beyondName, byName, commandOf, evidence, findAll, graphOf, options, plain, read, slots, type BoardView, type Draft, type Found, type Option, type Past, type Utterance } from './submarineTarget.ts';

/** Several things said in one sentence. Each is worked out on the board the ones before it lead to, with "$1" for what the first one makes.
 * Either all of them come out as one plan, or none does: a part that is not understood is never left out without a word. Pure. */

const MOST = 5;
type Order = Extract<Intent, { kind: 'note' | 'after' | 'before' | 'insert' | 'rename' | 'connect' }>;
const isOrder = (intent: Intent): intent is Order => ['note', 'after', 'before', 'insert', 'rename', 'connect'].includes(intent.kind);

export type Compound =
  /** back: it goes on from what was spoken of before this sentence. */
  | { draft: Extract<Draft, { kind: 'plan' }>; back?: true } | { draft: Draft; back?: true }
  | { draft: Extract<Draft, { kind: 'many' }>; ask: string; options: Option[] }
  /** Not understood. never: it holds something Submarine does not do at all. */
  | { fail: string; never?: true };

/** The board after a step, as the next step finds it. The caller has made sure that the step fits. */
function moved(board: BoardView, edit: SubmarineContextEdit, n: number): BoardView {
  const id = '$' + n, { graph: _, ...kept } = board, line = (source: string, target: string) => ({ id, source, target, label: '' });
  switch (edit.type) {
    case 'add': return { ...kept, nodes: [...board.nodes, { id, title: edit.title, kind: edit.kind, group: board.nodes.find(node => node.id === (edit.after ?? edit.near))?.group }], edges: edit.after ? [...board.edges ?? [], line(edit.after, id)] : board.edges };
    case 'insert': return { ...kept, nodes: [...board.nodes, { id, title: edit.title, kind: edit.kind, group: board.nodes.find(node => node.id === edit.source)?.group }], edges: [...board.edges!.map(edge => edge.id === edit.edge ? { ...edge, target: id } : edge), line(id, edit.target)] };
    case 'rename': return { ...kept, nodes: board.nodes.map(node => node.id === edit.id ? { ...node, title: edit.title } : node) };
    case 'connect': return { ...kept, edges: [...board.edges ?? [], line(edit.source, edit.target)] };
  }
}

/** Whether every step of a plan fits the board the steps before it lead to. Says what is wrong with the first that does not. */
export function checkSteps(steps: readonly SubmarineContextEdit[], board: BoardView): string | undefined {
  if (!steps.length || steps.length > MOST) return '한 번에 다섯 가지까지만 할 수 있습니다. 나눠서 말해 주세요.';
  let now = board;
  for (const [i, edit] of steps.entries()) {
    const known = (id?: string) => id === undefined || now.nodes.some(node => node.id === id), nth = steps.length > 1 ? i + 1 + '번째 일: ' : '';
    if ('title' in edit && (!edit.title.trim() || edit.title.trim().length > 160 || nameless(edit.title))) return nth + '이름을 정하지 못했습니다. 무엇으로 할지 말해 주세요.';
    if (edit.type === 'add' && (!known(edit.after) || !known(edit.near)) || edit.type === 'rename' && !known(edit.id) || (edit.type === 'connect' || edit.type === 'insert') && (!known(edit.source) || !known(edit.target)))
      return nth + '말한 노드가 지금 보드에 없습니다. 어느 노드인지 이름을 말하거나 가리키면서 말해 주세요.';
    if (edit.type === 'insert' && !now.edges?.some(edge => edge.id === edit.edge && edge.source === edit.source && edge.target === edit.target)) return nth + '넣으려던 선이 지금 보드와 다릅니다. 어느 두 노드 사이인지 다시 말해 주세요.';
    if (edit.type === 'connect' && (edit.source === edit.target || now.edges?.some(edge => edge.source === edit.source && edge.target === edit.target))) return nth + (edit.source === edit.target ? '시작과 끝이 같은 노드입니다.' : '이미 이어져 있습니다.') + ' 어디서 어디로 이을지 말해 주세요.';
    now = moved(now, edit, i + 1);
  }
}

const making = (draft: Draft): draft is Extract<Draft, { kind: 'note' | 'step' | 'after' | 'before' | 'insert' }> => ['note', 'step', 'after', 'before', 'insert'].includes(draft.kind);
/** "둘을 이어 줘", right after two were made. */
const PAIR = /^(?:그\s*)?(?:둘|두\s*(?:개|노드|로드|단계|항목))(?:을|를|은|도)?\s*(?:서로\s*)?(?:이어|연결해)/;

/** Nothing when the sentence says one thing only. picks: what was chosen so far, in the order it was asked. */
export function compound(said: Utterance, board: BoardView, past: Past, picks: readonly string[] = []): Compound | undefined {
  if (usesCommands(said.locale)) return;
  const parts = clauses(said.text);
  if (!parts.length) return;
  const many = parts.length > 1, answers = [...picks], strong = evidence(said, past).strong;
  const asking = (ask: string, options: Option[]): Compound => ({ ask, options, draft: { kind: 'many', said, past, picks: [...picks] } });
  /** The answer to the next question, when it has been given. */
  const chosen = (options: Option[]) => { const id = answers[0]; if (id !== undefined && options.some(option => option.id === id)) return answers.shift(); };
  const steps: SubmarineContextEdit[] = [], created: string[] = [], free = new Set<string>(), used = new Set<string>();
  let back = false as boolean, now = board, before: string | undefined, pointed = 0;

  for (const [k, part] of parts.entries()) {
    const own = parts.length > 1 ? reading(part.text, now) : part.text, read1 = parseIntent(own), words = pointingWords(part.text), offset = pointed;
    pointed += words.length;
    const pair = PAIR.test(part.text) && created.length === 2;
    if (read1.kind === 'refuse') return many ? { fail: read1.say + ' 함께 말한 나머지도 하지 않았습니다.', never: true } : undefined;
    let names: { items: string[]; each?: boolean; sure: boolean } | undefined;
    if (isOrder(read1) && 'title' in read1 && read1.kind !== 'rename') names = joinedNames(read1.title, said.text, part.mark);
    if (!many && (!names || names.items.length < 2)) return;
    const lost = (why = ''): Compound => ({ fail: (many ? '말씀하신 일 가운데 “' + part.said + '” 부분을 ' : '') + (why || '알아듣지 못했습니다.') + ' 보드는 바꾸지 않았습니다.' });
    if ((!isOrder(read1) && !pair) || ('instead' in read1 && read1.instead)) return lost();

    // ---- whom it is about ----
    const refs: Ref[] = !isOrder(read1) ? [] : read1.kind === 'insert' ? read1.between.pair ? [] : [read1.between.from, ...(read1.between.to ? [read1.between.to] : [])] : read1.kind === 'connect' ? [read1.from, read1.to] : read1.kind === 'note' ? (read1.near ? [read1.near] : []) : [read1.target];
    // The places are counted over the whole sentence.
    const shift = (ref: Ref): Ref => ref.type === 'point' ? { ...ref, nth: ref.nth + offset } : ref.type === 'next' || ref.type === 'prev' ? { ...ref, of: shift(ref.of) } : ref;
    let stop: Compound | undefined;
    const settle = (found: Found): string | undefined => {
      if ('id' in found) return found.id;
      const id = found.options.length ? chosen(found.options) : undefined;
      if (id === undefined) stop ??= found.options.length ? asking(found.ask, found.options) : lost(found.ask);
      return id;
    };
    const bound = (ref: SubmarineRef): string | undefined => {
      const graph = graphOf(now);
      if (!graph) { stop ??= lost('선의 연결 정보를 읽지 못했습니다.'); return; }
      const found = bindSubmarineRef(graph, ref, { near: created });
      return settle(found.kind === 'resolved' ? { id: found.value.id } : { ask: found.reason, options: options(now, found.options.map(option => option.id)) });
    };
    const resolve = (ref: Ref): string | undefined => {
      const goesBack = ref.type === 'context' || (ref.type === 'point' && /^(?:거기|그)/.test(ref.word));
      if (k > 0 && goesBack) { if (!before) stop ??= lost(); return before; }
      if (ref.type === 'made' && created.length) return created.at(-1);
      if (ref.type === 'next' || ref.type === 'prev') {
        const same = now.nodes.filter(node => plain(node.title) === plain(ref.text));
        if (same.length === 1) return same[0].id;
        const of = resolve(ref.of);
        return of && bound({ kind: 'neighbor', of: { kind: 'id', id: of }, direction: ref.type === 'next' ? 'after' : 'before' });
      }
      if (ref.type === 'end' || ref.type === 'first') return bound({ kind: ref.type === 'end' ? 'end' : 'start' });
      if (ref.type === 'name') {
        const same = now.nodes.filter(node => plain(node.title) === plain(ref.text)).map(node => node.id);
        return same.length === 1 ? same[0] : settle(same.length ? byName(ref.text, now, []) : byName(ref.text, board, []));
      }
      if (goesBack && !strong) back = true;
      return settle(findAll([ref], said, board, past)[0]);
    };
    const run = (draft: Draft): string | undefined => {
      const placed = place(draft, now);
      let ready = placed.draft;
      if (placed.ask !== undefined) {
        const id = placed.options.length ? chosen(placed.options) : undefined, line = id && graphOf(now)?.edges.get(id);
        if (id === BRANCH && draft.kind === 'after') ready = { ...draft, branch: true };
        else if (line) ready = { ...draft, line: { edge: line.id, source: line.source, target: line.target } } as Draft;
        else { stop ??= placed.options.length ? asking(placed.ask, placed.options) : lost(placed.ask); return; }
      }
      const command = commandOf(ready);
      if (!command || command.type === 'undo' || command.type === 'redo' || command.type === 'plan') { stop ??= lost(); return; }
      const wrong = checkSteps([command], now);
      if (wrong) { stop ??= lost(wrong); return; }
      steps.push(command);
      for (const id of slots(ready).flatMap(slot => read(ready, slot) ?? [])) used.add(id);
      now = moved(now, command, steps.length);
      return command.type === 'add' || command.type === 'insert' ? '$' + steps.length : command.type === 'rename' ? command.id : command.target;
    };

    if (pair) { before = run({ kind: 'connect', from: created[0], to: created[1] }); if (stop) return stop; continue; }
    const order = read1 as Order;
    if ('loose' in order && order.loose && unnamed(order.title, said.text, now) && (names?.items.length ?? 1) < 2) return lost(UNPLACED);
    if (order.kind === 'note' && !inQuotes(order.title, said.text) && onlyPlace(order.title, now)) return lost('메모에 무엇이라고 적을지 알아듣지 못했습니다.');
    if (beyondName(order, { ...said, text: part.text }, now)) return lost('이름을 바꾸는 말로 읽지 못했습니다.');
    // ---- and how ----
    let draft: Draft = { kind: 'step', title: '' };
    if (order.kind === 'rename') draft = { kind: 'rename', title: order.title, target: resolve(shift(order.target)) };
    else if (order.kind === 'connect') draft = { kind: 'connect', from: resolve(shift(order.from)), to: resolve(shift(order.to)) };
    else if (order.kind === 'note') draft = { kind: 'note', title: order.title, ...(order.near && { near: resolve(shift(order.near)) }) };
    else if (order.kind === 'insert') {
      draft = { kind: 'insert', title: order.title };
      const { between } = order;
      if (between.pair) {
        const two = created.length === 2 ? { ids: created as [string, string] } : pairOf(said, board, past);
        if (!('ids' in two)) { stop = lost(two.ask); } else draft = { kind: 'insert', title: order.title, from: two.ids[0], to: two.ids[1] };
      } else {
        // A name may hold the word that joins the two, so the reading that is on the board counts.
        const ways: Ref[][] = [refs, ...between.or ?? []], here = (ref: Ref) => ref.type !== 'name' || now.nodes.some(node => plain(node.title) === plain(ref.text));
        const [from, to] = (ways.find(way => way.every(here)) ?? refs).map(shift);
        if (!to) stop = lost(UNPLACED); else draft = { kind: 'insert', title: order.title, from: resolve(from), to: resolve(to), ...(between.directed && { directed: true as const }) };
      }
    } else if (order.kind === 'before') draft = { kind: 'before', title: order.title, target: resolve(shift(order.target)) };
    else if ('loose' in order && order.loose && (k > 0 || !strong)) draft = { kind: 'step', title: order.title };
    else draft = { kind: 'after', title: order.title, target: resolve(shift(order.target)), ...(order.branch !== undefined && { branch: order.branch }) };
    if (stop) return stop;
    if ('title' in draft && draft.kind !== 'note' && !['“', '"', "'", '‘', '「', '『'].some(open => said.text.includes(open)) && unread(draft.title, now)) return lost(UNPLACED);

    if (steps.length + (names?.items.length ?? 1) > MOST) return { fail: '한 번에 다섯 가지까지만 할 수 있습니다. 나눠서 말해 주세요. 보드는 바꾸지 않았습니다.' };
    let titles = names?.items ?? ('title' in draft ? [draft.title] : ['']);
    if (names && titles.length > 1 && !names.sure) {
      // "제작이랑 포장 이어지는 선 중간쯤 검품": the words join two nodes that are there, and are no list of new ones.
      if (names.items.some(item => exactly(item, now).length || now.nodes.some(node => node.title.trim().length > 1 && item.startsWith(node.title.trim() + ' ') && unread(item, now)))) return lost(UNPLACED);
      const whole = names.items.length + '단계', both = [{ id: 'one', title: cite(order.kind === 'connect' ? '' : order.title, '', '') + ' 한 단계' }, { id: 'each', title: titles.join(' → ') + ' ' + whole }];
      const id = chosen(both);
      if (!id) return asking(cite((order as { title: string }).title, '이', '가') + ' 한 단계의 이름인가요, 차례로 놓을 여러 단계인가요?', both);
      if (id === 'one') titles = [(order as { title: string }).title];
    }
    // "포장이랑 발송 각각 이어 줘": a line of its own to each. Where a line goes on already, that is asked first.
    if (names?.each && titles.length > 1 && draft.kind === 'after' && draft.branch === undefined && draft.target) {
      const from = graphOf(now)?.nodes.get(draft.target);
      if (!from || ['decision', 'approval', 'group'].includes(from.kind)) return lost('각각 어디에 놓을지 알아듣지 못했습니다.');
      const apart = [{ id: BRANCH, title: cite(from.title, '', '') + '에서 새 갈래 ' + titles.length + '개로 추가' }];
      if (from.out.length && !chosen(apart)) return asking(cite(from.title, '은', '는') + ' 뒤로 이미 이어져 있습니다. 기존 연결은 그대로 두고 각각 새 갈래로 둘까요?', apart);
      draft = { ...draft, branch: true };
    }
    if (names?.each && titles.length > 1 && draft.kind !== 'note' && !(draft.kind === 'after' && draft.branch) && draft.kind !== 'step') return lost('각각 어디에 놓을지 알아듣지 못했습니다.');
    for (const [i, heard] of titles.entries()) {
      let title = heard;
      const ways = order.kind !== 'connect' && ![['“', '”'], ['"', '"'], ["'", "'"]].some(([open, close]) => said.text.includes(open + title + close)) ? twoWays(title) : undefined;
      if (ways) {
        const offered = ways.map(way => ({ id: 'name:' + way, title: way })), id = chosen(offered);
        if (!id) return asking('새 이름이 어느 것인가요?', offered);
        title = id.slice(5);
      }
      const named: Draft = making(draft) || draft.kind === 'rename' ? { ...draft as Extract<Draft, { title: string }>, title } : draft;
      // The next one follows the one before it, on the same line.
      let next = i && !names?.each && named.kind !== 'note' && named.kind !== 'step' ? { kind: 'after', title, target: before } as Draft : named;
      // What is there already is joined and not made a second time.
      const there = 'join' in order && order.join ? now.nodes.filter(node => plain(node.title) === plain(title)) : [];
      if (there.length > 1) return lost(cite(title, '이', '가') + ' 여러 개라 어느 것인지 정하지 못했습니다.');
      if (there.length && next.kind === 'after') next = { kind: 'connect', from: next.target, to: there[0].id };
      before = run(next);
      if (stop) return stop;
      if (next.kind !== 'rename' && next.kind !== 'connect') { created.push(before!); if (next.kind === 'step') free.add(before!); }
    }
  }
  if ([...free].some(id => !used.has(id))) return { fail: '새 단계를 어디에 놓을지 알아듣지 못했습니다. “접수 다음에 확인, 포장을 차례로 넣어 줘”처럼 자리를 함께 말해 주세요. 보드는 바꾸지 않았습니다.' };
  const wrong = checkSteps(steps, board);
  if (wrong) return { fail: wrong + ' 보드는 바꾸지 않았습니다.' };
  return { draft: { kind: 'plan', steps }, ...(back && { back: true as const }) };
}
