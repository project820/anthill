import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyOps, gradeOps, measure, normalizeNode, planCommand, type AgentPlan, type AtomicEdit, type FlowDoc, type FlowEdge, type FlowNode, type StepIds } from './index.ts';

type Layout = 'LR' | 'TB';
const node = (id: string, x: number, y = 0, more: Partial<FlowNode> = {}) => normalizeNode({ id, kind: 'draft', title: id, x, y, pinned: true, ...more });
const edges = (...pairs: string[]): FlowEdge[] => pairs.map((pair) => ({ id: pair, source: pair.split('>')[0], target: pair.split('>')[1], label: '' }));
const board = (nodes: FlowNode[], lines: FlowEdge[], layout: Layout = 'LR'): FlowDoc =>
  ({ flow: { id: 'f', title: '주문', layout, rev: 1, created_at: '', updated_at: '', mode: 'concept', arrange: 'free' }, nodes, edges: lines });
const ids: StepIds[] = [1, 2, 3, 4, 5].map((n) => ({ node: 'n' + n, edge: 'k' + n }));
const insert = (line: string, edge = line): AtomicEdit => ({ type: 'insert', edge, source: line.split('>')[0], target: line.split('>')[1], kind: 'draft', title: '새 단계' });
const add = (after: string): AtomicEdit => ({ type: 'add', kind: 'draft', title: '새 단계', after });
const plan = (...steps: AtomicEdit[]): AgentPlan => ({ type: 'plan', steps });
const run = (doc: FlowDoc, command: AtomicEdit | AgentPlan) => applyOps(doc, planCommand(doc, command, ids).ops);
const places = (doc: FlowDoc) => Object.fromEntries(doc.nodes.map(({ id, x, y }) => [id, [x, y]]));

test('좁은 줄 사이에 끼우면 같은 줄에 들어가고 하류가 함께 밀린다', () => {
  const doc = board([node('a', 0), node('b', 248), node('c', 496), node('d', 744)], edges('a>b', 'b>c', 'c>d'));
  assert.deepEqual(places(run(doc, insert('b>c'))), { a: [0, 0], b: [248, 0], c: [744, 0], d: [992, 0], n1: [496, 0] });
  const down = board([node('a', 0), node('b', 0, 128), node('c', 0, 256), node('d', 0, 384)], edges('a>b', 'b>c', 'c>d'), 'TB');
  assert.deepEqual(places(run(down, insert('b>c'))), { a: [0, 0], b: [0, 128], c: [0, 384], d: [0, 512], n1: [0, 256] });
  // Nobody placed these by hand: they keep following their branch.
  const free = board(doc.nodes.map((item, i) => ({ ...item, pinned: false, parent: 'abc'[i - 1] ?? null })), doc.edges);
  assert.deepEqual(places(run(free, insert('b>c'))), places(run(doc, insert('b>c'))));
});

test('넓은 사이에는 가운데에 놓고, 모자란 만큼만 민다', () => {
  const row = (x: number) => board([node('a', 0), node('b', x), node('c', x + 248)], edges('a>b', 'b>c'));
  assert.deepEqual(places(run(row(600), insert('a>b'))), { a: [0, 0], b: [600, 0], c: [848, 0], n1: [300, 0] });
  assert.deepEqual(places(run(row(496), insert('a>b'))), { a: [0, 0], b: [496, 0], c: [744, 0], n1: [248, 0] });
  assert.deepEqual(places(run(row(400), insert('a>b'))), { a: [0, 0], b: [496, 0], c: [744, 0], n1: [248, 0] });
  const down = board([node('a', 0), node('b', 0, 400), node('c', 0, 528)], edges('a>b', 'b>c'), 'TB');
  assert.deepEqual(places(run(down, insert('a>b'))), { a: [0, 0], b: [0, 400], c: [0, 528], n1: [0, 200] });
});

test('핀으로 고정한 노드는 움직이지 않고, 자리가 없으면 선 바로 옆에 놓인다', () => {
  const doc = (b: number, c: number, fixed: string) => board([node('a', 0), node('b', b), node('c', c)].map((item) => item.id === fixed ? { ...item, fixed: true } : item), edges('a>b', 'b>c'));
  assert.deepEqual(places(run(doc(248, 496, 'b'), insert('a>b'))), { a: [0, 0], b: [248, 0], c: [496, 0], n1: [124, 100] });
  assert.deepEqual(places(run(doc(248, 496, 'c'), insert('a>b'))), { a: [0, 0], b: [248, 0], c: [496, 0], n1: [124, 100] }, 'b가 밀려도 고정한 c를 지나지 않는다');
  assert.deepEqual(places(run(doc(248, 900, 'c'), insert('a>b'))), { a: [0, 0], b: [496, 0], c: [900, 0], n1: [248, 0] }, 'c 앞까지는 밀 수 있다');
  assert.deepEqual(places(run(doc(410, 900, 'b'), insert('a>b'))), { a: [0, 0], b: [410, 0], c: [900, 0], n1: [205, 0] }, '조금 좁아도 줄 위에 들어가면 줄에 둔다');
});

test('갈래에 끼우면 그 갈래의 줄에 놓이고 다른 갈래는 그대로다', () => {
  const doc = board([node('a', 0), node('b', 248, -50), node('c', 248, 50), node('b2', 496, -50), node('c2', 496, 50)], edges('a>b', 'a>c', 'b>b2', 'c>c2'));
  assert.deepEqual(places(run(doc, insert('a>b'))), { a: [0, 0], b: [496, -50], c: [248, 50], b2: [744, -50], c2: [496, 50], n1: [248, -50] });
  const slant = board([node('a', 0), node('b', 248, 300)], edges('a>b'));
  assert.deepEqual(places(run(slant, insert('a>b'))), { a: [0, 0], b: [496, 300], n1: [248, 150] });
});

test('합류에서는 합류하는 노드와 그 뒤만 밀리고, 되돌이 선은 따라가지 않는다', () => {
  const join = board([node('s', 0), node('p', 248, -50), node('q', 248, 50), node('j', 496), node('z', 744)], edges('s>p', 's>q', 'p>j', 'q>j', 'j>z'));
  assert.deepEqual(places(run(join, insert('p>j'))), { s: [0, 0], p: [248, -50], q: [248, 50], j: [744, 0], z: [992, 0], n1: [496, -50] });
  const loop = board([node('s', 0), node('a', 248), node('b', 496), node('c', 744)], edges('s>a', 'a>b', 'b>c', 'c>s', 'b>a'));
  for (const line of ['a>b', 'c>s']) assert.deepEqual(places(run(loop, insert(line))), { ...places(loop), n1: [372, 100] }, '앞 노드로 돌아오는 노드는 밀지 않는다 ' + line);
});

test('밀리는 길에 다른 노드가 있으면 겹치지 않게 넘고, 너무 멀면 선 옆에 놓인다', () => {
  const doc = (...far: number[]) => board([node('a', 0), node('b', 248), ...far.map((x, i) => node('m' + i, x))], edges('a>b'));
  assert.deepEqual(places(run(doc(560), insert('a>b'))), { a: [0, 0], m0: [560, 0], b: [760, 0], n1: [248, 0] });
  const many = places(run(doc(560, 760, 960, 1160, 1360), insert('a>b')));
  assert.deepEqual([many.b, many.n1], [[248, 0], [124, 100]]);
});

test('뒤에 추가하면 하나일 때는 같은 줄, 자식이 있으면 갈래로 놓이고 가리킨 자리는 지킨다', () => {
  const doc = board([node('a', 0), node('b', 248), node('c', 600)], edges('a>b'));
  assert.deepEqual(places(run(doc, add('c'))).n1, [848, 0]);
  assert.deepEqual(places(run(doc, add('a'))), { ...places(doc), n1: [248, 100] });
  assert.deepEqual(places(run(doc, add('b'))).n1, [496, 100], '다른 노드가 선 자리는 비켜 간다');
  assert.deepEqual(places(run(board([node('a', 0), node('b', 0, 128)], edges('a>b'), 'TB'), add('a'))).n1, [212, 128]);
  assert.deepEqual(places(run(board([node('a', 0, 16, { kind: 'start' })], []), add('a'))).n1, [200, 8], '크기가 달라도 가운데를 맞춘다');
  assert.deepEqual(places(run(doc, { type: 'add', kind: 'draft', title: '여기', at: { x: 260, y: 10 } })).n1, [260, 10]);
});

test('그룹 안에서도 같은 줄에 들어가고, 넓어진 그룹은 바깥의 하류를 밀어낸다', () => {
  const inside = [node('a', 24, 56, { group: 'g' }), node('b', 272, 56, { group: 'g' })];
  const doc = board([node('s', -300, 30), node('g', 0, 0, { kind: 'group' }), ...inside, node('z', 544, 30), node('note', 100, -120)], edges('s>g', 'a>b', 'g>z'));
  assert.equal(measure(doc).get('g')!.width, 484);
  const after = run(doc, insert('a>b'));
  assert.deepEqual(places(after), { ...places(doc), b: [520, 56], z: [792, 30], n1: [272, 56] });
  assert.equal(after.nodes.at(-1)!.group, 'g');
  const fixed = run({ ...doc, nodes: doc.nodes.map((item) => item.id === 'g' ? { ...item, fixed: true } : item) }, insert('a>b'));
  assert.deepEqual(places(fixed).g, [0, 0]);
});

test('그룹이 넓어져 비킬 수 없는 노드와 겹치면 밀지 않고 그룹 안의 자리나 선 옆에 둔다', () => {
  const inside = [node('a', 24, 56, { group: 'g' }), node('b', 272, 56, { group: 'g' })];
  const doc = (beside: FlowNode, more: Partial<FlowNode> = {}, ...lines: string[]) => board([node('g', 0, 0, { kind: 'group', ...more }), ...inside, beside], edges('a>b', ...lines));
  // Fixed, leading into the group, or only standing there: none of them makes room.
  for (const one of [doc(node('z', 544, 30, { fixed: true }), {}, 'g>z'), doc(node('z', 544, 30), {}, 'z>g'), doc(node('z', 544, 30))]) {
    const after = run(one, insert('a>b'));
    assert.deepEqual({ ...places(after), n1: undefined }, { ...places(one), n1: undefined });
    assert.equal(measure(after).get('g')!.width, 484);
    assert.deepEqual(places(after).n1, [148, 144], '그룹은 비어 있는 아래로만 늘어난다');
  }
  const roomy = doc(node('z', 544, 30, { fixed: true }), { h: 400 }, 'g>z'), after = run(roomy, insert('a>b'));
  assert.deepEqual([places(after).b, measure(after).get('g')], [[272, 56], measure(roomy).get('g')], '빈 자리가 있으면 그룹은 그대로다');
  const added = run(doc(node('z', 544, 30, { fixed: true })), add('b'));
  assert.equal(measure(added).get('g')!.width, 484);
  const walled = doc(node('z', 496, 0, { fixed: true }));
  walled.nodes.push(node('w', 0, 180, { fixed: true, style: { width: 640 } }));
  assert.throws(() => run(walled, insert('a>b')), /자리가 없습니다/, '둘레가 모두 막히면 겹쳐 놓지 않고 알린다');
});

test('앞 노드로 이어 들어오는 노드는 어디에 있든 밀지 않고, 뒤 노드보다 앞에 있는 노드도 밀지 않는다', () => {
  // On a loop everything leads to the first node as well as away from it.
  for (const at of [[248, 160], [400, 160], [744, 160], [744, 0]]) {
    const loop = board([node('a', 0), node('b', 248), node('c', 496), node('s', at[0], at[1])], edges('s>a', 'a>b', 'b>c', 'c>s')), after = places(run(loop, insert('a>b')));
    assert.deepEqual({ ...after, n1: undefined }, { ...places(loop), n1: undefined });
    assert.deepEqual(after.n1, at[0] === 248 ? [124, -100] : [124, 100]);
  }
  // What hangs from the loop without leading back is not pushed either: the loop stands between.
  const branch = board([node('a', 0), node('b', 248), node('c', 496), node('d', 744)], edges('a>b', 'b>c', 'b>a', 'c>d'));
  assert.deepEqual(places(run(branch, insert('a>b'))), { ...places(branch), n1: [124, 100] });
  // The way back may lead over other groups, or go through a group as a whole.
  const inside = [node('a', 24, 56, { group: 'g' }), node('b', 272, 56, { group: 'g' })];
  for (const lines of [['b>z', 'z>a'], ['g>z', 'z>g'], ['g>z', 'z>a']]) {
    const doc = board([node('g', 0, 0, { kind: 'group' }), ...inside, node('z', 800, 30)], edges('a>b', ...lines)), after = places(run(doc, insert('a>b')));
    assert.deepEqual([after.a, after.b, after.g, after.z], [[24, 56], [272, 56], [0, 0], [800, 30]], lines.join());
  }
  // Written on in a second row that begins at the left.
  const rows = board([node('a', 0), node('b', 248), node('c', 496), node('d', 0, 160), node('e', 248, 160)], edges('a>b', 'b>c', 'c>d', 'd>e'));
  assert.deepEqual(places(run(rows, insert('a>b'))), { a: [0, 0], b: [496, 0], c: [744, 0], d: [0, 160], e: [248, 160], n1: [248, 0] });
});

test('밀린 노드의 자리는 x와 y를 함께 적는다', () => {
  for (const layout of ['LR', 'TB'] as const) {
    const at = (i: number): [number, number] => layout === 'LR' ? [i * 248, 7] : [7, i * 128], doc = board([node('a', ...at(0)), node('b', ...at(1)), node('c', ...at(2))], edges('a>b', 'b>c'), layout);
    for (const command of [insert('a>b'), plan(insert('a>b'), add('c'))]) {
      const set = planCommand(doc, command, ids).ops.flatMap((op) => op.op === 'node.update' && op.id === 'c' ? [op.set] : []);
      assert.deepEqual(set, [{ x: at(3)[0], y: at(3)[1] }]);
    }
  }
});

test('다시 넣을 때는 가리킨 자리가 막혔으면 가장 가까운 빈자리에 놓고, 비었으면 그대로 둔다', () => {
  const again = (doc: FlowDoc, command: AtomicEdit | AgentPlan) => places(applyOps(doc, planCommand(doc, command, ids, [], true).ops));
  const doc = board([node('a', 0), node('b', 248), node('w', 700, 200, { fixed: true })], edges('a>b')), at = (x: number, y: number): AtomicEdit => ({ type: 'add', kind: 'draft', title: '여기', at: { x, y } });
  assert.deepEqual(again(doc, at(700, 100)), { ...places(doc), n1: [700, 100] });
  assert.deepEqual(again(doc, at(700, 190)), { ...places(doc), n1: [700, 100] });
  assert.deepEqual(again(doc, plan(at(690, 210), insert('a>b'))), { a: [0, 0], b: [496, 0], w: [700, 200], n1: [690, 300], n2: [248, 0] });
  assert.deepEqual(places(run(doc, at(690, 210))).n1, [690, 210], '처음에는 가리킨 그대로 놓는다');
  assert.deepEqual(again(doc, insert('a>b')), places(run(doc, insert('a>b'))));
});

test('가리킨 자리에 놓은 노드는 같은 묶음의 뒤 단계에서도 움직이지 않는다', () => {
  const doc = board([node('a', 0), node('b', 248), node('c', 496)], edges('a>b', 'b>c')), pointed: AtomicEdit = { type: 'add', kind: 'draft', title: '여기', at: { x: 744, y: 0 } };
  const after = places(run(doc, plan(pointed, { type: 'connect', source: 'c', target: '$1' }, insert('a>b'))));
  assert.deepEqual([after.n1, after.b, after.c, after.n3], [[744, 0], [248, 0], [496, 0], [124, 100]]);
});

test('묶음은 끝난 모습이 규칙에 맞고 넓은 사이를 나눠 쓴다', () => {
  const narrow = board([node('a', 0), node('b', 248), node('c', 496)], edges('a>b', 'b>c'));
  for (const steps of [plan(insert('a>b'), insert('n1>b', '$1')), plan(insert('a>b'), insert('a>n1', 'a>b'))]) {
    const named = plan(...steps.steps.map((step): AtomicEdit => step.type !== 'insert' ? step : { ...step, source: step.source.replace('n1', '$1'), target: step.target.replace('n1', '$1') }));
    const at = places(run(narrow, named)), first = steps.steps[1].type === 'insert' && steps.steps[1].source === 'n1' ? 'n1' : 'n2';
    assert.deepEqual([at.a, at[first], at[first === 'n1' ? 'n2' : 'n1'], at.b, at.c], [[0, 0], [248, 0], [496, 0], [744, 0], [992, 0]]);
  }
  const wide = board([node('a', 0), node('b', 900)], edges('a>b'));
  assert.deepEqual(places(run(wide, plan(insert('a>b'), { ...insert('$1>b'), edge: '$1' } as AtomicEdit))), { a: [0, 0], b: [900, 0], n1: [300, 0], n2: [600, 0] });
  assert.deepEqual(places(run(narrow, plan(add('c'), add('$1')))), { ...places(narrow), n1: [744, 0], n2: [992, 0] });
  // A step that was put at a place the person pointed at keeps it.
  const pointed = run(wide, plan({ type: 'add', kind: 'draft', title: '여기', at: { x: 300, y: 200 } }, { type: 'connect', source: 'a', target: '$1' }, { type: 'connect', source: '$1', target: 'b' }, { ...insert('$1>b'), edge: '$3' } as AtomicEdit));
  assert.deepEqual(places(pointed).n1, [300, 200]);
});

/** A step an older version put beside the line instead of into it: its two lines run backwards. Nobody has moved it by hand since. */
const order = (layout: Layout = 'LR', point: Partial<FlowNode> = {}, ...more: FlowNode[]) => {
  const at = (id: string, main: number, cross: number, set: Partial<FlowNode> = {}) => layout === 'LR' ? node(id, main, cross, set) : node(id, cross, main, set), step = layout === 'LR' ? 248 : 128;
  return board([at('주문', 0, 0), at('재고', step, 0), at('결제', 2 * step, 0), at('포인트', 2.5 * step, layout === 'LR' ? 100 : 212, { pinned: false, ...point }), at('제작', 3 * step, 0), at('포장', 4 * step, 0), ...more],
    edges('주문>재고', '재고>결제', '결제>포인트', '포인트>제작', '제작>포장'), layout);
};

test('줄에서 빠져 선이 거꾸로 돌던 노드는 앞이나 뒤에 끼울 때 줄로 돌아온다', () => {
  for (const [line, first, second] of [['결제>포인트', 'n1', '포인트'], ['포인트>제작', '포인트', 'n1']]) {
    assert.deepEqual(places(run(order(), insert(line))), { ...places(order()), [first]: [744, 0], [second]: [992, 0], 제작: [1240, 0], 포장: [1488, 0] });
    assert.deepEqual(places(run(order('TB'), insert(line))), { ...places(order('TB')), [first]: [0, 384], [second]: [0, 512], 제작: [0, 640], 포장: [0, 768] });
    // The same inside a group, which grows and moves on what it leads to.
    const flat = order(), doc = board([node('g', 0, 0, { kind: 'group' }), ...flat.nodes.map((item) => ({ ...item, group: 'g', x: item.x + 24, y: item.y + 56 })), node('z', 1288, 30)], [...flat.edges, ...edges('g>z')]);
    assert.deepEqual(places(run(doc, insert(line))), { ...places(doc), [first]: [768, 56], [second]: [1016, 56], 제작: [1264, 56], 포장: [1512, 56], z: [1784, 30] });
    // Where there is room already nothing else moves.
    const wide = order(); wide.nodes = wide.nodes.map((item) => item.id === '제작' || item.id === '포장' ? { ...item, x: item.x + 600 } : item);
    assert.deepEqual({ ...places(run(wide, insert(line))), [first]: 0, [second]: 0 }, { ...places(wide), [first]: 0, [second]: 0 });
    assert.equal(places(run(wide, insert(line)))['포인트'][1], 0);
  }
  const both = places(run(order(), plan(insert('결제>포인트'), insert('포인트>제작'))));
  assert.deepEqual([both.결제, both.n1, both.포인트, both.n2, both.제작, both.포장], [496, 744, 992, 1240, 1488, 1736].map((x) => [x, 0]));
});

test('무작위로 빠져 있던 노드도 길이 비어 있으면 줄로 돌아오고, 막혀 있으면 겹치지 않는다', () => {
  let seed = 5, back = 0, kept = 0, hands = 0;
  const random = (most: number) => { seed = seed * 16807 % 2147483647; return seed % most; };
  for (let round = 0; round < 600; round++) {
    const layout: Layout = round % 2 ? 'TB' : 'LR', lr = layout === 'LR', main = lr ? 'x' : 'y', cross = lr ? 'y' : 'x', [long, wide] = lr ? [176, 64] : [64, 176], group = round % 3 ? {} : { group: 'g' };
    const at = (id: string, along: number, across: number, set: Partial<FlowNode> = {}) => lr ? node(id, along + 56, across + 400, set) : node(id, across + 400, along + 56, set);
    const row = ['a', 'b', 'c', 'd'], starts = [0]; for (let i = 0; i < 3; i++) starts.push(starts[i] + long + 24 + random(120));
    // Beside the line, and reaching back over the end of the step before or on over the start of the one after.
    const beside = (random(2) ? 1 : -1) * (wide + 1 + random(150)), along = random(2) ? starts[1] + random(long + 1) : starts[2] - long + random(long);
    const nodes = [...row.map((id, i) => at(id, starts[i], 0, group)), at('p', along, beside, { ...group, pinned: round % 7 === 6 })], blocked = round % 5 > 2, byHand = round % 7 === 6;
    if (blocked) for (let i = 0; i < 4; i++) nodes.push(at('w' + i, random(1200), random(9) * 60 - 240, { ...group, fixed: !!random(2) }));
    if (!(round % 3)) nodes.push(node('g', 0, 0, { kind: 'group' }));
    const doc = board(nodes, edges('a>b', 'b>p', 'p>c', 'c>d'), layout), line = random(2) ? 'b>p' : 'p>c', about = JSON.stringify({ round, line, before: places(doc) });
    const cover = (board: FlowDoc) => board.nodes.flatMap((one, i) => board.nodes.slice(i + 1).flatMap((other) => one.kind !== 'group' && other.kind !== 'group' && one.x < other.x + 176 && other.x < one.x + 176 && one.y < other.y + 64 && other.y < one.y + 64 ? [one.id + other.id] : []));
    const after = run(doc, insert(line)), now = new Map(after.nodes.map((item) => [item.id, item])), was = cover(doc);
    assert.deepEqual(cover(after).filter((pair) => !was.includes(pair)), [], about);
    for (const item of doc.nodes) if (item.fixed || item.id === 'a' || item.id === 'b') assert.deepEqual([now.get(item.id)!.x, now.get(item.id)!.y], [item.x, item.y], about);
    if (byHand) { assert.equal(now.get('p')![cross], doc.nodes[4][cross], '손으로 옮긴 노드가 옆으로 움직였다 ' + about); hands++; }
    else if (now.get('p')![cross] === 400 || !blocked) {
      const order = ['a', 'b', ...line === 'b>p' ? ['n1', 'p'] : ['p', 'n1'], 'c', 'd'].map((id) => now.get(id)!);
      assert.ok(order.every((item, i) => item[cross] === 400 && (!i || item[main] >= order[i - 1][main] + long + 24)), about + JSON.stringify(places(after)));
      back++;
    } else kept++;
  }
  assert.ok(back > 350 && kept > 20 && hands > 80, [back, kept, hands].join());
});

test('줄 옆의 노드라도 고정했거나, 갈래가 있거나, 선이 앞으로 가거나, 되돌아가는 길이면 줄로 옮기지 않는다', () => {
  const stays = (name: string, doc: FlowDoc, ...lines: string[]) => { const across = doc.flow.layout === 'LR' ? 1 : 0; for (const line of lines) assert.equal(places(run(doc, insert(line)))['포인트'][across], places(doc)['포인트'][across], name + ' ' + line); };
  const joined = (doc: FlowDoc, ...lines: string[]): FlowDoc => ({ ...doc, edges: [...doc.edges, ...edges(...lines)] });
  // Moved by hand: it still goes along the flow, but never across it.
  for (const layout of ['LR', 'TB'] as const) stays('손으로 옮김', order(layout, { pinned: true }), '결제>포인트', '포인트>제작');
  const fixed = order('LR', { fixed: true });
  for (const line of ['결제>포인트', '포인트>제작']) assert.deepEqual(places(run(fixed, insert(line)))['포인트'], [620, 100]);
  stays('다른 갈래', joined(order('LR', {}, node('m', 1000, 300)), '포인트>m'), '결제>포인트', '포인트>제작');
  stays('다른 합류', joined(order('LR', {}, node('m', 300, 300)), 'm>포인트'), '결제>포인트', '포인트>제작');
  const forward = order(); forward.nodes = forward.nodes.map((item) => item.id === '제작' || item.id === '포장' ? { ...item, x: item.x + 400 } : item.id === '포인트' ? { ...item, x: 744 } : item);
  stays('앞으로 가는 선', forward, '결제>포인트', '포인트>제작');
  for (const back of ['제작>결제', '포장>주문']) for (const line of ['결제>포인트', '포인트>제작']) {
    const loop = joined(order(), back), after = places(run(loop, insert(line)));
    assert.deepEqual({ ...after, n1: undefined }, { ...places(loop), n1: undefined }, back + ' ' + line);
  }
  // What comes next cannot make room: the step that lies beside the line stays there as well.
  const held = order(); held.nodes = held.nodes.map((item) => item.id === '제작' ? { ...item, fixed: true } : item);
  assert.deepEqual(places(run(held, insert('포인트>제작')))['포인트'], [620, 100]);
  // A tight gap with something in it: neither of the two goes round it past the steps they stand between.
  const tight = board([node('결제', 0), node('포인트', 100, 100, { pinned: false }), node('제작', 610, 0, { fixed: true }), node('w', 300, 0, { fixed: true })], edges('결제>포인트', '포인트>제작'));
  for (const line of ['결제>포인트', '포인트>제작']) assert.deepEqual(places(run(tight, insert(line)))['포인트'], [100, 100], line);
  // Put there in the same request.
  const pointed: AtomicEdit = { type: 'add', kind: 'draft', title: '여기', at: { x: 124, y: 100 } }, row = board([node('a', 0), node('b', 248)], []);
  const asked = places(run(row, plan(pointed, { type: 'connect', source: 'a', target: '$1' }, { type: 'connect', source: '$1', target: 'b' }, { ...insert('a>b'), target: '$1', edge: '$2' } as AtomicEdit)));
  assert.deepEqual(asked.n1, [124, 100]);
});

test('줄에서 빠진 노드가 이어져 있으면 함께 돌아오고, 하나라도 손으로 옮겼으면 함께 남는다', () => {
  for (const layout of ['LR', 'TB'] as const) {
    const lr = layout === 'LR', step = lr ? 248 : 128, lane = lr ? 100 : 212, on = (i: number) => lr ? [i * step, 0] : [0, i * step];
    const at = (id: string, main: number, cross: number, pinned = true) => lr ? node(id, main, cross, { pinned }) : node(id, cross, main, { pinned });
    const doc = (q: boolean) => board([at('a', 0, 0), at('p', step / 2, lane, false), at('q', step * 0.75, 2 * lane, q), at('b', step, 0), at('c', 2 * step, 0)], edges('a>p', 'p>q', 'q>b', 'b>c'), layout);
    for (const [line, ...row] of [['a>p', 'n1', 'p', 'q'], ['p>q', 'p', 'n1', 'q'], ['q>b', 'p', 'q', 'n1']]) {
      assert.deepEqual(places(run(doc(false), insert(line))), { a: on(0), [row[0]]: on(1), [row[1]]: on(2), [row[2]]: on(3), b: on(4), c: on(5) }, line);
      const after = places(run(doc(true), insert(line))), across = lr ? 1 : 0;
      assert.deepEqual([after.p[across], after.q[across]], [lane, 2 * lane], line);
    }
  }
});

test('자리를 만들 수 없으면 가로든 세로든 선 옆에 놓이고, 앞뒤 노드를 넘어가지 않는다', () => {
  for (const layout of ['LR', 'TB'] as const) {
    const lr = layout === 'LR', step = lr ? 248 : 128, spot = (main: number, cross: number) => lr ? [main, cross] : [cross, main], beside = (i: number) => spot((i + 0.5) * step, lr ? 100 : 212);
    const row = (fixed: string, ...more: string[]) => board(['a', 'b', 'c'].map((id, i) => node(id, spot(i * step, 0)[0], spot(i * step, 0)[1], { fixed: id === fixed })), edges('a>b', 'b>c', ...more), layout);
    for (const [doc, line, i] of [[row('b'), 'a>b', 0], [row('c'), 'a>b', 0], [row('c'), 'b>c', 1], [row('', 'c>a'), 'a>b', 0], [row('', 'c>a'), 'b>c', 1]] as const)
      assert.deepEqual(places(run(doc, insert(line))), { ...places(doc), n1: beside(i) }, layout + ' ' + line);
    // Three in one request do not fit side by side there: they lie under one another.
    const start = row('b'), three = places(run(start, plan(insert('a>b'), { ...insert('a>b'), target: '$1' } as AtomicEdit, { ...insert('a>b'), target: '$2' } as AtomicEdit)));
    for (const id of ['n1', 'n2', 'n3']) assert.ok(three[id][lr ? 0 : 1] >= 0 && three[id][lr ? 0 : 1] <= step, layout + id + ' ' + three[id]);
    // One after another before a fixed step: none of them is pushed on past it.
    for (const pick of ['front', 'back']) {
      let doc = row('b');
      for (let i = 1; i <= 5; i++) {
        const { id, source, target } = doc.edges.find((edge) => pick === 'front' ? edge.source === 'a' : edge.target === 'b')!, before = places(doc);
        doc = applyOps(doc, planCommand(doc, { type: 'insert', edge: id, source, target, kind: 'draft', title: '새 단계' }, [{ node: 'n' + i, edge: 'k' + i }]).ops);
        const { ['n' + i]: added, ...rest } = places(doc), main = added[lr ? 0 : 1];
        assert.deepEqual(rest, before, layout + pick + i);
        assert.ok(main >= 0 && main <= step, layout + pick + i + ' ' + added);
      }
    }
  }
});

test('비스듬히 겹쳐 선 뒤 노드도 뒤로 밀어 선이 앞으로 가게 한다', () => {
  const doc = board([node('a', 0), node('b', 100, 150), node('c', 348, 150)], edges('a>b', 'b>c'));
  assert.deepEqual(places(run(doc, insert('a>b'))), { a: [0, 0], b: [496, 150], c: [744, 150], n1: [248, 75] });
  const down = board([node('a', 0), node('b', 220, 40), node('c', 220, 168)], edges('a>b', 'b>c'), 'TB');
  assert.deepEqual(places(run(down, insert('a>b'))), { a: [0, 0], b: [220, 256], c: [220, 384], n1: [110, 128] });
  for (const same of [{ ...doc, edges: [...doc.edges, ...edges('c>a')] }, { ...doc, nodes: doc.nodes.map((item) => item.id === 'b' ? { ...item, fixed: true } : item) }, { ...doc, nodes: doc.nodes.map((item) => item.id === 'b' ? { ...item, x: 0 } : item) }]) {
    assert.deepEqual({ ...places(run(same, insert('a>b'))), n1: undefined }, { ...places(same), n1: undefined }, '되돌이, 고정, 바로 아래는 그대로다');
  }
});

test('자리가 밀려도 등급, 이유, 대상과 요약은 그대로다', () => {
  const grade = (x: number, command: AtomicEdit) => { const doc = board([node('a', 0), node('b', x, 0, { kind: 'agent' }), node('c', x + 248, 0, { kind: 'agent' })], edges('a>b', 'b>c')), made = planCommand(doc, command, ids); return [gradeOps(doc, made.ops), made.targets, made.summary, made.warnings]; };
  assert.deepEqual(grade(248, insert('a>b')), grade(900, insert('a>b')));
  const doc = board([node('a', 0), node('b', 248)], edges('a>b'));
  assert.deepEqual(gradeOps(doc, [{ op: 'node.update', id: 'a', set: { title: 'x' } }, { op: 'node.update', id: 'b', set: { x: 500 } }]), { tier: 'T1', reasons: [] });
  assert.deepEqual(gradeOps(doc, [{ op: 'node.update', id: 'a', set: { x: 1 } }, { op: 'node.update', id: 'b', set: { x: 500 } }]).reasons, ['many'], '자리만 옮기는 편집은 전처럼 센다');
});

test('무작위 보드에서 하류만 나란히 밀리고, 상류는 그대로이며, 새로 겹치는 노드가 없다', () => {
  let seed = 11, pushed = 0, level = 0, made = 0, loops = 0, wider = 0, refused = 0, returned = 0, past = 0;
  const random = (most: number) => { seed = seed * 16807 % 2147483647; return seed % most; };
  type Shown = { x: number; y: number; width: number; height: number; group: string | null };
  const absolute = (doc: FlowDoc) => {
    const sizes = measure(doc), at = new Map(doc.nodes.map((item) => [item.id, item]));
    return new Map(doc.nodes.map((item): [string, Shown] => { const g = item.group ? at.get(item.group)! : undefined; return [item.id, { x: item.x + (g?.x ?? 0), y: item.y + (g?.y ?? 0), group: item.group ?? null, ...sizes.get(item.id)! }]; }));
  };
  const overlaps = (doc: FlowDoc) => {
    const all = [...absolute(doc)], found = new Set<string>();
    all.forEach(([one, a], i) => all.slice(i + 1).forEach(([other, b]) => { if (a.group === b.group && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height) found.add([one, other].sort().join()); }));
    return found;
  };
  for (let round = 0; round < 6000; round++) {
    const layout: Layout = round % 2 ? 'TB' : 'LR', main = layout === 'LR' ? 'x' : 'y', cross = main === 'x' ? 'y' : 'x', grouped = round % 3 === 2;
    const count = 4 + random(12), nodes: FlowNode[] = [], pairs = new Set<string>();
    for (let i = 0; i < count; i++) {
      const inside = grouped && i > 2 && !!random(2), column = random(inside ? 4 : 7), row = random(inside ? 3 : 6);
      nodes.push(node('v' + i, 24 + column * 200 + random(60), 56 + row * 90 + random(24), { pinned: !!random(2), fixed: !random(9), ...(!random(8) && { kind: 'start' }), ...(inside && { group: 'g' }) }));
    }
    if (grouped) nodes.push(node('g', random(4) * 250, random(4) * 200, { kind: 'group', fixed: !random(9), ...(!random(3) && { w: 1100, h: 500 }) }));
    // Mostly onwards, now and then back to what came before.
    for (let i = 0; i < count + random(5); i++) { const one = random(count), other = random(4) ? Math.min(count - 1, one + 1 + random(3)) : random(count); if (one !== other && nodes[one].group === nodes[other].group) pairs.add('v' + one + '>v' + other); }
    if (grouped) for (let i = 0; i < 3; i++) { const one = random(count); if (!nodes[one].group) pairs.add(random(2) ? 'g>v' + one : 'v' + one + '>g'); }
    if (grouped && random(3)) {
      // Something the group leads to, close behind it.
      const box = measure(board(nodes, [], layout)).get('g')!, g = nodes.at(-1)!, beyond = g[main] + (main === 'x' ? box.width : box.height) + random(120);
      nodes.push(node('o', main === 'x' ? beyond : g.x + random(200), main === 'x' ? g.y + random(200) : beyond, { fixed: !random(6) }));
      pairs.add('g>o');
    }
    const doc = board(nodes, edges(...pairs), layout), kinds = new Map(nodes.map((item) => [item.id, item]));
    const own = doc.edges.filter(({ source, target }) => source !== 'g' && target !== 'g' && kinds.get(target)!.kind !== 'start');
    if (!own.length) continue;
    const { id: line, source, target } = own[random(own.length)], inserting = !!random(4), command = inserting ? insert(line) : add(source);
    let after: FlowDoc;
    try { after = run(doc, command); }
    catch (error) { assert.match(String(error), /자리가 없습니다/); assert.ok(kinds.get(source)!.group); refused++; continue; }
    made++;
    const about = JSON.stringify({ round, layout, line, inserting, before: places(doc), after: places(after), pairs: [...pairs] });
    const reach = (first: string, stop?: string) => { const seen = new Set([first]); for (const id of seen) for (const edge of doc.edges) if (edge.source === id && edge.target !== stop) seen.add(edge.target); return seen; };
    const below = inserting ? reach(target, source) : new Set<string>(), beyond = reach('g'), moved = new Set<number>(), group = kinds.get(source)!.group, was = absolute(doc), is = absolute(after);
    // One end of the line may come back to it: with one line in and one out, beside two neighbours on one line, and with no room to run onwards.
    const long = main === 'x' ? 'width' : 'height', wide = main === 'x' ? 'height' : 'width', from = (box: Shown) => box[main], end = (box: Shown) => box[main] + box[long];
    const abreast = (one: Shown, other: Shown) => one[cross] < other[cross] + other[wide] && other[cross] < one[cross] + one[wide];
    const across = new Set(doc.nodes.filter((item) => is.get(item.id)![cross] !== was.get(item.id)![cross] && item.group === group).map(({ id }) => id));
    const back: string[] = [source, 'n1', target], lines = (id: string) => [doc.edges.filter((edge) => edge.target === id), doc.edges.filter((edge) => edge.source === id)];
    while (across.has(back[0])) back.unshift(lines(back[0])[0][0].source);
    while (across.has(back.at(-1)!)) back.push(lines(back.at(-1)!)[1][0].target);
    const slips = back.slice(1, -1).filter((id) => id !== 'n1'), old = back.filter((id) => id !== 'n1').map((id) => was.get(id)!);
    assert.equal(slips.length, across.size, '이어지지 않은 노드가 옆으로 움직였다 ' + about);
    if (slips.length) {
      const row = back.map((id) => is.get(id)!), [first, last] = [old[0], old.at(-1)!];
      slips.forEach((id, i) => {
        const [ins, outs] = lines(id), own = was.get(id)!, item = kinds.get(id)!;
        assert.ok(inserting && !item.pinned && !item.fixed && ins.length === 1 && outs.length === 1 && !reach(target).has(source), '돌아오면 안 되는 노드가 돌아왔다 ' + about);
        assert.ok(abreast(first, last) && !abreast(own, first) && !abreast(own, last) && (from(own) <= end(old[i]) || end(own) >= from(old[i + 2])), '빠지지 않은 노드가 줄로 옮겨졌다 ' + about);
      });
      assert.ok(row.every((box, i) => !i || from(box) > end(row[i - 1])) && row.slice(1, -1).some((box) => abreast(box, row[0]) || abreast(box, row.at(-1)!)), '줄로 돌아온 노드의 선이 앞으로 가지 않는다 ' + about);
      returned++;
    }
    const aim = kinds.get(back.at(-1)!)!;
    if (below.has(source) || [...below].some((id) => reach(id).has(source))) loops++;
    for (const item of doc.nodes) {
      const now = after.nodes.find(({ id }) => id === item.id)!, by = now[main] - item[main];
      if (now.x === item.x && now.y === item.y) continue;
      if (across.has(item.id)) continue;
      assert.ok(!item.fixed && by > 0 && now[cross] === item[cross], about);
      if (item.group === group) {
        assert.ok(below.has(item.id), '하류가 아닌 노드가 움직였다 ' + about);
        assert.ok(item[main] >= aim[main], '뒤 노드보다 앞에 있는 노드가 움직였다 ' + about);
        assert.ok(!reach(item.id).has(source), '상류가 움직였다 ' + about);
        moved.add(by);
      } else { assert.ok(group === 'g' && beyond.has(item.id) && !reach(item.id).has('g'), '그룹의 하류가 아닌 노드가 움직였다 ' + about); wider++; }
    }
    assert.ok(moved.size <= 1, '함께 민 만큼은 같다 ' + about);
    for (const edge of doc.edges) if (kinds.get(edge.target)!.fixed && kinds.get(edge.source)!.group === kinds.get(edge.target)!.group && !across.has(edge.source) && after.nodes.find(({ id }) => id === edge.source)![main] !== kinds.get(edge.source)![main])
      assert.ok(end(is.get(edge.source)!) <= from(was.get(edge.target)!), '고정 노드를 지나 더 밀렸다 ' + about);
    if (inserting && from(was.get(source)!) < from(was.get(target)!)) {
      const x = is.get('n1')!, [a, b] = [is.get(source)!, is.get(target)!];
      // Only a group that is hemmed in has no other place left.
      if (abreast(x, a) && from(x) < from(a) || abreast(x, b) && end(x) > end(b)) { assert.ok(group, '앞이나 뒤 노드를 넘어갔다 ' + about); past++; }
    }
    const before = overlaps(doc);
    for (const pair of overlaps(after)) assert.ok(before.has(pair), '새로 겹쳤다 ' + pair + about);
    if (moved.size) pushed++;
    const step = after.nodes.at(-1)!, box = absolute(after), a = box.get(source)!, x = box.get(step.id)!, tall = main === 'x' ? 'height' : 'width';
    if (a[cross] < x[cross] + x[tall] && x[cross] < a[cross] + a[tall]) level++;
    assert.deepEqual(run(doc, command), after, '같은 보드에서는 같은 자리다');
  }
  assert.ok(made > 2500 && pushed > 250 && level > 900 && loops > 200 && returned > 20 && wider > 50 && refused < made / 50 && past < made / 200, [made, pushed, level, loops, wider, refused, returned, past].join());
});
