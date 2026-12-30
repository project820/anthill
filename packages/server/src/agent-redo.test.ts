import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyOps, measure, readPlaces, normalizeNode, type AgentCommand, type AgentProposal, type FlowDoc, type FlowNode, type Op } from '@aflow/core';
import { Submarine } from './agent-gate.ts';
import { Editing } from './editing.ts';
import { ApiError } from './errors.ts';
import { Store } from './store.ts';

/** Taking an edit back and applying it again on a board that a person goes on working on. */
const node = (id: string, x: number, y = 0, more: Partial<FlowNode> = {}) => normalizeNode({ id, kind: 'draft', title: id, x, y, pinned: true, ...more });
const board = (nodes: FlowNode[], pairs: string[], layout: 'LR' | 'TB' = 'LR'): FlowDoc =>
  ({ flow: { id: 'f', title: '주문', layout, rev: 0, created_at: '', updated_at: '', mode: 'concept', arrange: 'free' }, nodes, edges: pairs.map((id) => ({ id, source: id.split('>')[0], target: id.split('>')[1], label: '' })) });
const insert = { type: 'insert', edge: 'a>b', source: 'a', target: 'b', kind: 'draft', title: '새 단계' } as const;
const pointed = (x: number, y: number): AgentCommand => ({ type: 'plan', steps: [{ type: 'add', kind: 'draft', title: '여기', at: { x, y } }, insert] });

function gate(start: FlowDoc) {
  const store = new Store(':memory:'), editing = new Editing(store, Date.now, () => {}), submarine = new Submarine(store, editing, Date.now);
  store.saveDoc(start);
  const { session_id, epoch } = submarine.start('f', { window_id: 'w' }), read = () => editing.doc('f');
  let requests = 0;
  const propose = (command: AgentCommand) => submarine.propose('f', { session_id, epoch, request_id: String(++requests), base_rev: read().flow.rev, command });
  const confirm = ({ proposal_id, digest }: AgentProposal) => submarine.confirm('f', { session_id, epoch, proposal_id, digest });
  return { read, propose, confirm, save: (command: AgentCommand) => confirm(propose(command)),
    person: (...ops: Op[]) => store.transaction(() => editing.applyAndSave('f', ops, '나', '')) };
}
const places = (doc: FlowDoc) => Object.fromEntries(doc.nodes.map(({ id, title, x, y }) => [id.length > 3 ? title : id, [x, y]]));
const overlaps = (doc: FlowDoc) => {
  const sizes = measure(doc), found = new Set<string>();
  doc.nodes.forEach((a, i) => doc.nodes.slice(i + 1).forEach((b) => {
    const one = sizes.get(a.id)!, other = sizes.get(b.id)!;
    if ((a.group ?? null) === (b.group ?? null) && a.x < b.x + other.width && b.x < a.x + one.width && a.y < b.y + other.height && b.y < a.y + one.height) found.add([a.id, b.id].sort().join());
  }));
  return found;
};
const row = () => [node('a', 0), node('b', 248), node('c', 496)];
const NEW = /새로 잡았습니다/, KEPT = /지금 그대로 둡니다/;

test('되돌린 뒤 그대로면 옛 자리로 돌아가고, 관련 노드가 하나라도 달라졌으면 지금 보드에서 새로 잡는다', () => {
  const inside = () => [node('g', 0, 0, { kind: 'group' }), node('a', 36, 76, { group: 'g' }), node('b', 284, 76, { group: 'g' }), node('z', 544, 30), node('w', 0, 200, { fixed: true, style: { width: 640 } })];
  const move = (id: string, set: Partial<FlowNode>): Op => ({ op: 'node.update', id, set });
  const tries: [string, FlowDoc, AgentCommand, Op[], object, RegExp | undefined][] = [
    ['그대로', board(row(), ['a>b', 'b>c']), insert, [], { b: [496, 0], c: [744, 0], '새 단계': [248, 0] }, undefined],
    ['상관없는 노드를 옮김', board([...row(), node('w', 0, 500)], ['a>b', 'b>c']), insert, [move('w', { x: 300 })], { b: [496, 0], c: [744, 0], w: [300, 500], '새 단계': [248, 0] }, undefined],
    ['앞 노드를 옮김', board(row(), ['a>b', 'b>c']), insert, [move('a', { x: -100 })], { b: [396, 0], c: [644, 0], '새 단계': [148, 0] }, NEW],
    ['밀린 노드를 다른 줄로 옮김', board(row(), ['a>b', 'b>c']), insert, [move('c', { y: 160 })], { b: [496, 0], c: [744, 160], '새 단계': [248, 0] }, NEW],
    ['그룹을 옮김', board(inside(), ['a>b', 'g>z']), insert, [move('g', { x: -40 })], { g: [-40, 0], b: [532, 76], '새 단계': [284, 76] }, NEW],
    ['그룹 밖의 노드를 옮김', board(inside(), ['a>b', 'g>z']), insert, [move('z', { x: 600 })], { b: [532, 76], z: [816, 30], '새 단계': [284, 76] }, NEW],
    ['그룹 안의 노드를 고정함', board(inside(), ['a>b', 'g>z']), insert, [move('b', { fixed: true })], { b: [284, 76], z: [744, 30], '새 단계': [484, 76] }, NEW],
    ['가리킨 자리가 막힘', board([...row(), node('d', 1500)], ['a>b', 'b>c']), pointed(700, 200), [move('d', { x: 710, y: 200, fixed: true })], { b: [496, 0], c: [744, 0], d: [710, 200], 여기: [700, 300], '새 단계': [248, 0] }, NEW],
    ['가리킨 자리는 빔', board([...row(), node('d', 1500)], ['a>b', 'b>c']), pointed(700, 200), [move('b', { x: 260 })], { b: [496, 0], c: [732, 0], 여기: [700, 200], '새 단계': [248, 0] }, NEW],
  ];
  for (const [name, start, command, changes, expected, said] of tries) {
    const f = gate(start);
    f.save(command); f.save({ type: 'undo' });
    assert.deepEqual(places(f.read()), places(start), name);
    if (changes.length) f.person(...changes);
    const before = overlaps(f.read()), shown = f.propose({ type: 'redo' });
    assert.deepEqual(shown.warnings.filter((text) => !said?.test(text)), [], name);
    assert.equal(shown.warnings.length, said ? 1 : 0, name);
    f.confirm(shown);
    const after = places(f.read());
    assert.deepEqual({ ...after, ...expected }, after, name);
    assert.deepEqual([...overlaps(f.read())].filter((pair) => !before.has(pair)), [], name);
  }
});

test('줄로 돌아온 노드도 본 대로 저장되고, 한 번에 되돌리고 다시 적용한다', () => {
  for (const layout of ['LR', 'TB'] as const) for (const grouped of [false, true]) for (const [source, target] of [['b', 'p'], ['p', 'c']]) {
    const lr = layout === 'LR', step = lr ? 248 : 128, inside = grouped ? { group: 'g' } : {}, at = (id: string, main: number, cross: number, more = {}) => lr ? node(id, main + 36, cross + 76, { ...inside, ...more }) : node(id, cross + 36, main + 76, { ...inside, ...more });
    const start = board([at('a', 0, 0), at('b', step, 0), at('p', 1.5 * step, lr ? 100 : 212, { pinned: false }), at('c', 2 * step, 0), at('d', 3 * step, 0), ...(grouped ? [node('g', 0, 0, { kind: 'group' })] : [])], ['a>b', 'b>p', 'p>c', 'c>d'], layout);
    const f = gate(start), before = f.read(), shown = f.propose({ ...insert, edge: source + '>' + target, source, target }), seen = places(applyOps(before, shown.ops)), on = (main: number) => lr ? [main + 36, 76] : [36, main + 76];
    assert.deepEqual([shown.tier, shown.warnings], ['T2', []]);
    f.confirm(shown);
    assert.deepEqual(places(f.read()), seen);
    assert.deepEqual([seen.b, seen[source === 'p' ? 'p' : '새 단계'], seen[source === 'p' ? '새 단계' : 'p'], seen.c, seen.d], [1, 2, 3, 4, 5].map((i) => on(i * step)));
    f.save({ type: 'undo' });
    const { nodes, edges } = f.read();
    assert.deepEqual([nodes, edges], [before.nodes, before.edges]);
    f.save({ type: 'redo' });
    assert.deepEqual(places(f.read()), seen);
  }
});

test('둘레가 막혀 넣을 자리가 없으면 겹쳐 놓지 않고 알린다', () => {
  const f = gate(board([node('g', 0, 0, { kind: 'group' }), node('a', 36, 76, { group: 'g' }), node('b', 284, 76, { group: 'g' }), node('z', 544, 30), node('w', 0, 200, { fixed: true, style: { width: 640 } })], ['a>b', 'g>z']));
  f.save(insert); f.save({ type: 'undo' });
  f.person({ op: 'node.update', id: 'z', set: { fixed: true } });
  const now = f.read();
  assert.throws(() => f.propose({ type: 'redo' }), /자리가 없습니다/);
  assert.deepEqual(f.read(), now);
});

test('무작위로 옮기고 고정하고 놓는 사이에도 되돌리기와 다시 적용은 새로 겹치지 않고, 고정한 노드와 상류는 그대로이며, 본 대로 저장된다', () => {
  let seed = 7;
  const random = (most: number) => { seed = seed * 16807 % 2147483647; return seed % most; };
  const count = { exact: 0, anew: 0, kept: 0, back: 0, refused: 0, conflict: 0, same: 0 };
  for (let round = 0; round < 500; round++) {
    const layout = round % 2 ? 'TB' : 'LR', grouped = round % 4 > 1, lr = layout === 'LR', group = grouped ? { group: 'g' } : {};
    const at = (id: string, main: number, cross: number, more: Partial<FlowNode> = {}) => lr ? node(id, main, cross, more) : node(id, cross, main, more), step = lr ? 248 : 128;
    const nodes = [at('a', 76, 76, { ...group, pinned: !random(3) }), at('b', 76 + step, 76, group), at('c', 76 + 2 * step, 76 + random(2) * 100, group), at('d', (grouped ? 5 : 3) * step + 76 + random(200), random(2) * 60),
      at('s', random(5) * step, 420), at('w', random(900), -300, { fixed: true }), ...(grouped ? [node('g', 0, 0, { kind: 'group' })] : [])];
    const pairs = ['a>b', 'b>c', grouped ? 'g>d' : 'c>d', ...(random(2) ? ['s>' + (grouped ? 'g' : 'a')] : []), ...(random(4) ? [] : ['d>s'])];
    const f = gate(board(nodes, pairs, layout)), about = () => JSON.stringify({ round, layout, pairs, now: places(f.read()) });
    const reach = (doc: FlowDoc, from: string) => {
      const seen = new Set([from]), member = (id: string, of: string) => doc.nodes.some((item) => item.id === id && item.group === of);
      for (const id of seen) for (const { source, target } of doc.edges) if (source === id || member(id, source)) { seen.add(target); for (const item of doc.nodes) if (item.group === target) seen.add(item.id); }
      return seen;
    };
    const returns = (doc: FlowDoc) => {
      const into = doc.edges.filter(({ target }) => target === 'a'), out = doc.edges.filter(({ source }) => source === 'a'), sizes = measure(doc), [along, across, long, wide] = lr ? ['x', 'y', 'width', 'height'] as const : ['y', 'x', 'height', 'width'] as const;
      const [own, before, next] = ['a', into[0]?.source, 'b'].map((id) => { const item = doc.nodes.find((one) => one.id === id), size = item && sizes.get(item.id)!; return item && { from: item[along], end: item[along] + size![long], top: item[across], bottom: item[across] + size![wide] }; });
      const abreast = (one: typeof own, other: typeof own) => one!.top < other!.bottom && other!.top < one!.bottom;
      return !doc.nodes.find(({ id }) => id === 'a')!.pinned && into.length === 1 && out.length === 1 && !reach(doc, 'b').has('a') && abreast(before, next) && !abreast(own, before) && !abreast(own, next) && (own!.from <= before!.end || own!.end >= next!.from);
    };
    const meddle = () => {
      const all = f.read().nodes.filter(({ kind }) => kind !== 'group'), one = all[random(all.length)], many = random(6);
      if (many < 2) f.person({ op: 'node.update', id: one.id, set: { x: random(1400), y: random(5) * 60 } });
      else if (many === 2 && one.id.length < 4) f.person({ op: 'node.update', id: one.id, set: { fixed: !one.fixed } });
      else if (many === 3) f.person({ op: 'node.add', node: node('z' + f.read().flow.rev, random(1500), random(5) * 60, random(2) ? group : {}) });
      else if (many === 4 && grouped) f.person({ op: 'node.update', id: 'g', set: { x: random(200), y: random(100) } });
    };
    // What lay there before the edit goes back to how it was, even onto one another.
    let first = Infinity;
    const act = (command: AgentCommand): boolean => {
      const now = f.read(), was = overlaps(now), kind = command.type;
      let shown: AgentProposal;
      try { shown = f.propose(command); }
      catch (error) { assert.ok(error instanceof ApiError && /자리가 없습니다/.test(error.message), String(error) + about()); count.refused++; return false; }
      const seen = applyOps(now, shown.ops), old = new Map(now.nodes.map((item) => [item.id, item])), hand = now.nodes.filter(({ id }) => id.startsWith('z') && Number(id.slice(1)) >= first).map(({ id }) => id);
      const moved = seen.nodes.filter(({ id, x, y }) => old.has(id) && (old.get(id)!.x !== x || old.get(id)!.y !== y));
      for (const { id } of moved) {
        assert.ok(!old.get(id)!.fixed, '고정한 노드가 움직였다 ' + id + about());
        // The step before may only come back to the line of its two neighbours, and only where nothing leads back to it.
        if (kind !== 'undo' && id === 'a') assert.ok(returns(now), '앞 노드가 움직였다 ' + about());
        else if (kind !== 'undo') assert.ok(!reach(now, id).has('a'), '상류가 움직였다 ' + id + about());
      }
      for (const pair of overlaps(seen)) if (!was.has(pair) && (kind === 'redo' || kind === 'undo' && hand.some((id) => pair.split(',').includes(id)))) assert.fail('새로 겹쳤다 ' + kind + ' ' + pair + about());
      if (kind === 'undo') { const kept = KEPT.test(shown.warnings.join()); assert.ok(!kept || !moved.length, about()); count[kept ? 'kept' : 'back']++; }
      if (kind === 'redo') count[NEW.test(shown.warnings.join()) ? 'anew' : 'exact']++;
      // Someone goes on drawing while the preview is open.
      if (!random(4)) meddle();
      const last = f.read();
      try { f.confirm(shown); }
      catch (error) { assert.ok(error instanceof ApiError && error.status === 409, String(error) + about()); assert.deepEqual(f.read(), last); count.conflict++; return act(command); }
      const saved = new Map(f.read().nodes.map((item) => [item.id, item]));
      for (const op of shown.ops) {
        const id = op.op === 'node.add' ? op.node.id : op.op === 'node.update' ? op.id : undefined, one = seen.nodes.find((item) => item.id === id), then = saved.get(id!);
        if (one && (op.op === 'node.add' || op.op === 'node.update' && 'x' in op.set)) assert.deepEqual([then!.x, then!.y], [one.x, one.y], '보여 준 자리와 다르게 저장됐다 ' + about());
      }
      first = Math.min(first, f.read().flow.rev);
      count.same++;
      return true;
    };
    if (!act(random(3) ? insert : pointed(random(900), 200 + random(4) * 40))) continue;
    for (const type of ['undo', 'redo', 'undo', 'redo'] as const) { if (random(3)) meddle(); if (!act({ type })) break; }
  }
  assert.ok(count.exact > 100 && count.anew > 200 && count.kept > 100 && count.back > 200 && count.conflict > 20 && count.refused < 60, JSON.stringify(count));
});

test('여백이 좁게 저장된 그룹도 화면이 보여 주는 넓은 자리에서 고치고 그대로 저장한다', () => {
  const old = board([node('g', 0, 0, { kind: 'group' }), node('a', 24, 56, { group: 'g' }), node('b', 272, 56, { group: 'g' })], ['a>b']), f = gate(old);
  const shown = readPlaces(old).doc, proposal = f.propose(insert), seen = places(applyOps(f.read(), proposal.ops));
  assert.deepEqual([places(shown).a, seen.a, seen.b], [[36, 76], [36, 76], [532, 76]]);
  f.confirm(proposal);
  assert.deepEqual(places(f.read()), seen);
  assert.deepEqual(readPlaces(f.read()).ops, []);
});
