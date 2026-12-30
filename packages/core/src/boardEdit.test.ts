import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AlreadyArranged, CommandError, appLocales, applyOps, diffDocs, diffOps, expandEdits, gradeOps, measure, normalizeNode, parseAgentCommand, planCommand, planEdits, tr, withPlanningLocale, type AgentOps, type AgentPlan, type AtomicEdit, type BoardEdit, type BrainTurn, type FlowDoc, type FlowEdge, type FlowNode, type LayoutDir, type StepIds } from './index.ts';

const date = '2026-12-27T00:00:00.000Z', ids: StepIds[] = Array.from({ length: 12 }, (_, i) => ({ node: 'n' + (i + 1), edge: 'l' + (i + 1) }));
const node = (id: string, x: number, y = 0, more: Partial<FlowNode> = {}) => normalizeNode({ id, kind: 'draft', title: id.toUpperCase(), x, y, pinned: true, ...more });
const edges = (...lines: string[]): FlowEdge[] => lines.map((line) => { const [ends, label = ''] = line.split(':'), [source, target] = ends.split('>'); return { id: ends, source, target, label }; });
const board = (nodes: FlowNode[], lines: FlowEdge[], layout: LayoutDir = 'LR'): FlowDoc => ({ flow: { id: 'f', title: 'T', layout, rev: 3, created_at: date, updated_at: date, mode: 'concept', brainstorm: true, arrange: 'free' }, nodes, edges: lines });
const row = (...names: string[]) => names.map((id, i) => node(id, i * 262));
const four = () => board(row('a', 'b', 'c', 'd'), edges('a>b', 'b>c', 'c>d'));
const line = (doc: FlowDoc, source: string, target: string) => doc.edges.find((edge) => edge.source === source && edge.target === target)?.id;

const add = (i: number, title: string, more: object = {}): BoardEdit => ({ op: 'node.add', node: { id: '$' + i, kind: 'draft', title, ...more } });
const link = (i: number, source: string, target: string, more: object = {}): BoardEdit => ({ op: 'edge.add', edge: { id: '$' + i, source, target, ...more } });
const cut = (id: string): BoardEdit => ({ op: 'edge.delete', id }), drop = (id: string): BoardEdit => ({ op: 'node.delete', id });
const edit = (...ops: BoardEdit[]) => parseAgentCommand({ type: 'edit', ops }) as AgentOps;
const plan = (doc: FlowDoc, ops: BoardEdit[], turns: BrainTurn[] = []) => { const made = planCommand(doc, edit(...ops), ids, turns); return { ...made, doc: applyOps(doc, made.ops) }; };
const lines = (doc: FlowDoc) => doc.edges.map(({ source, target }) => source + '>' + target).sort();
const places = (doc: FlowDoc) => Object.fromEntries(doc.nodes.map(({ id, x, y }) => [id, [x, y]]));
const sorted = (doc: FlowDoc) => ({ nodes: [...doc.nodes].sort((a, b) => a.id < b.id ? -1 : 1), edges: [...doc.edges].sort((a, b) => a.id < b.id ? -1 : 1), layout: doc.flow.layout });
const refused = (work: () => unknown, why: RegExp, code = 'invalid') => assert.throws(work, (error) => error instanceof CommandError && error.code === code && why.test(error.message));
/** What lies on one another. */
const piles = ({ nodes, ...doc }: FlowDoc) => { const sizes = measure({ nodes, ...doc }); return nodes.flatMap((a, i) => nodes.slice(i + 1).filter((b) => { const p = sizes.get(a.id)!, q = sizes.get(b.id)!; return a.x < b.x + q.width && b.x < a.x + p.width && a.y < b.y + q.height && b.y < a.y + p.height; }).map((b) => [a.id, b.id].join())); };
/** No two nodes touch, and every line runs along the flow. */
const tidy = (doc: FlowDoc) => {
  const sizes = measure(doc), box = new Map(doc.nodes.map(({ id, x, y }) => [id, { x, y, ...sizes.get(id)! }])), all = [...box.values()];
  assert.ok(!all.some((a, i) => all.slice(i + 1).some((b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height)), 'overlap ' + JSON.stringify(places(doc)));
  for (const { source, target } of doc.edges) { const a = box.get(source)!, b = box.get(target)!; assert.ok(doc.flow.layout === 'TB' ? a.y + a.height <= b.y : a.x + a.width <= b.x, source + '>' + target + ' ' + JSON.stringify(places(doc))); }
};

test('형식: 아는 항목만 받고, 좌표와 실행 설정과 없는 것을 가리키는 편집은 받지 않는다', () => {
  assert.deepEqual(edit(add(1, ' 새 '), link(2, 'a', '$1', { label: ' 예 ' }), { op: 'arrange', layout: 'TB' }), { type: 'edit', ops: [add(1, '새'), link(2, 'a', '$1', { label: '예' }), { op: 'arrange', layout: 'TB' }] });
  // The order does not matter, so a line may come before the node it leads to.
  assert.equal(edit(link(1, 'a', '$2'), add(2, '새')).ops.length, 2);
  for (const wrong of [add(1, '새', { x: 1, y: 2 }), add(1, '새', { kind: 'agent' }), add(1, '새', { run: ['ls'] }), add(1, '  '), add(2, '새'), { op: 'node.update', id: 'a', set: { x: 3 } }, { op: 'node.update', id: 'a', set: { agent: 'codex' } }, { op: 'edge.update', id: 'e', set: { when: 'x' } },
    link(1, 'a', '$3'), link(1, 'a', '$1'), { op: 'flow.update', set: { title: 'x' } }, { op: 'arrange', nodes: [] }, { op: 'run' }, null, { op: 'node.delete', id: 'a', approved: true }] as BoardEdit[]) refused(() => edit(wrong), /./);
  refused(() => edit(), /1개에서/);
  refused(() => edit(...Array.from({ length: 41 }, () => drop('a'))), /40개/);
  refused(() => parseAgentCommand({ type: 'plan', steps: [edit(drop('a'))] }), /묶을 수 없는/);
});

test('사이와 끝에 넣는 것은 예전 명령과 같은 보드가 된다', () => {
  const docs = [four(), board([node('a', 0), node('b', 700, 90), node('w', 380, 300)], edges('a>b:예')), board(row('a', 'b', 'c').map((one, i) => ({ ...one, parent: ['a', 'b'][i - 1] ?? null, order: i })), edges('a>b', 'b>c')), board(row('a', 'b').map(({ x, y, ...one }) => ({ ...one, x: 0, y: x })), edges('a>b'), 'TB')];
  for (const doc of docs) {
    const same = (command: AtomicEdit | AgentPlan, ...ops: BoardEdit[]) => {
      const old = applyOps(doc, planCommand(doc, command, ids).ops), now = plan(doc, ops).doc, shape = (one: FlowDoc) => one.nodes.map(({ id, title, x, y, parent, order, group }) => ({ title: old.nodes.some((n) => n.id === id) || /^n\d/.test(id) ? title : id, x, y, order, group, parent: parent && one.nodes.find((n) => n.id === parent)!.title }));
      assert.deepEqual(shape(now), shape(old));
      const named = (one: FlowDoc) => one.edges.map(({ id, source, target, label }) => [/^l\d/.test(id) ? 'new' : id, one.nodes.find((n) => n.id === source)!.title, one.nodes.find((n) => n.id === target)!.title, label]).sort();
      assert.deepEqual(named(now), named(old));
    };
    const first: AtomicEdit = { type: 'insert', edge: 'a>b', source: 'a', target: 'b', kind: 'draft', title: '새' };
    same(first, add(1, '새'), cut('a>b'), link(3, 'a', '$1'), link(4, '$1', 'b'));
    same({ type: 'add', kind: 'draft', title: '끝', after: 'b' }, add(1, '끝'), link(2, 'b', '$1'));
    same({ type: 'plan', steps: [first, { type: 'insert', edge: '$1', source: '$1', target: 'b', kind: 'draft', title: '둘' }] }, add(1, '새'), add(2, '둘'), link(3, '$1', '$2'), link(4, 'a', '$1'), link(5, '$2', 'b'), cut('a>b'));
    same({ type: 'add', kind: 'note', title: '메모' }, add(1, '메모', { kind: 'note' }));
  }
});

test('사이에 넣으면 앞 선이 ID와 이름과 조건을 지키고, 다른 갈래와 고정한 자리는 그대로다', () => {
  const doc = board([...row('a', 'b', 'c'), node('z', 524, 160)], edges('a>b:없음', 'b>c', 'b>z')), first = doc.edges[0];
  Object.assign(first, { when: 'no', description: '재고가 없을 때', style: { color: '#f00' } });
  const made = plan(doc, [add(1, '확인'), cut('a>b'), link(3, 'a', '$1'), link(4, '$1', 'b')]), [kept, more] = [made.doc.edges.find(({ id }) => id === 'a>b')!, made.doc.edges.find(({ id }) => id === 'l4')!];
  assert.deepEqual([kept.target, kept.when, kept.label, kept.description], ['n1', 'no', '없음', '재고가 없을 때']);
  assert.deepEqual([more.target, more.when, more.style], ['b', undefined, { color: '#f00' }]);
  assert.match(made.summary, /^사이에 추가 · A → 확인 → B$/);
  assert.ok(made.warnings.some((one) => one.includes('없음')));
  assert.deepEqual([made.doc.nodes.find(({ id }) => id === 'a')!.x, made.doc.nodes.find(({ id }) => id === 'b')!.pinned], [0, true]);
  tidy(made.doc);
});

test('가운데를 지우고 이으면 빈자리가 메워지고, 끝을 지우거나 선만 끊으면 아무것도 움직이지 않는다', () => {
  const doc = board([...four().nodes, node('p', 0, 400), node('q', 500, 420)], [...four().edges, ...edges('p>q')]), made = plan(doc, [drop('b'), link(2, 'a', 'c')]), at = places(made.doc);
  assert.deepEqual(lines(made.doc), ['a>c', 'c>d', 'p>q']);
  assert.ok(at.c[0] < 400 && at.d[0] < 700, JSON.stringify(at));
  assert.deepEqual([at.p, at.q], [[0, 400], [500, 420]], 'another flow stays');
  assert.equal(made.summary, '지우기 · B (앞뒤 연결 · A → C)');
  assert.equal(made.doc.edges.find(({ target }) => target === 'c')!.id, 'a>b', 'the line before it goes on');
  assert.deepEqual(plan(doc, [drop('b'), cut('a>b'), cut('b>c'), link(4, 'a', 'c')]).doc, made.doc, 'said twice is no mistake');
  for (const [ops, summary] of [[[drop('d')], '지우기 · D'], [[cut('b>c')], '선 끊기 · B → C']] as const) {
    const still = plan(doc, [...ops]);
    assert.equal(still.summary, summary);
    assert.ok(still.doc.nodes.every(({ id, x, y }) => doc.nodes.some((one) => one.id === id && one.x === x && one.y === y)));
  }
  assert.deepEqual(gradeOps(doc, made.ops), { tier: 'T2', reasons: ['C1', 'C2', 'many'] });
});

test('옮기면 노드는 그대로이고 그 흐름만 새 순서로 놓인다', () => {
  const doc = four();
  Object.assign(doc.nodes[2], { body: '본문', color: '#123' });
  const front = plan(doc, [cut('a>b'), cut('b>c'), cut('c>d'), link(4, 'a', 'c'), link(5, 'c', 'b'), link(6, 'b', 'd')]);
  assert.deepEqual(lines(front.doc), ['a>c', 'b>d', 'c>b']);
  assert.equal(front.summary, '연결 변경 · A → C → B → D');
  const moved = front.doc.nodes.find(({ id }) => id === 'c')!;
  assert.deepEqual([moved.body, moved.color, moved.title], ['본문', '#123', 'C']);
  tidy(front.doc);
  const end = plan(doc, [cut('a>b'), cut('b>c'), link(3, 'a', 'c'), link(4, 'd', 'b')]);
  assert.deepEqual(lines(end.doc), ['a>c', 'c>d', 'd>b']);
  tidy(end.doc);
  const first = plan(doc, [cut('c>d'), link(2, 'd', 'a')]);
  assert.deepEqual(lines(first.doc), ['a>b', 'b>c', 'd>a']);
  tidy(first.doc);
});

test('잇기만 하면 자리를 바꾸지 않고, 끊은 끝을 다른 데서 이으면 그쪽으로 놓인다', () => {
  const doc = board([...row('a', 'b', 'c'), node('z', 262, 160)], edges('a>b', 'b>c', 'a>z:없음'));
  assert.deepEqual(places(plan(doc, [link(1, 'c', 'z')]).doc), places(doc));
  const made = plan(doc, [cut('a>z'), link(2, 'b', 'z')]);
  assert.deepEqual(lines(made.doc), ['a>b', 'b>c', 'b>z']);
  tidy(made.doc);
});

test('여러 개를 한꺼번에 하고, 새 흐름도 서로 겹치지 않는다', () => {
  const made = plan(four(), [drop('b'), link(2, 'a', 'c'), { op: 'node.update', id: 'd', set: { title: '정산' } }, add(4, '끝'), link(5, 'd', '$4'), add(6, '메모', { kind: 'note' })]);
  assert.deepEqual(made.steps!.map(({ summary }) => summary), ['지우기 · B (앞뒤 연결 · A → C)', '뒤에 추가 · D → 끝', '메모 추가 · 메모', '이름 변경 · D → 정산']);
  assert.equal(made.summary, made.steps!.map(({ summary }) => summary).join(' / '));
  tidy(made.doc);
  for (const layout of ['LR', 'TB'] as const) {
    const fresh = plan(board([node('a', 0)], [], layout), [add(1, '하나'), add(2, '둘'), add(3, '셋'), add(4, '넷'), link(5, '$1', '$2'), link(6, '$1', '$3'), link(7, '$2', '$4'), link(8, '$3', '$4')]);
    assert.deepEqual(places(fresh.doc).a, [0, 0]);
    tidy(fresh.doc);
  }
  const before = plan(four(), [add(1, '앞'), link(2, '$1', 'a')]);
  assert.equal(before.summary, '앞에 추가 · 앞 → A');
  tidy(before.doc);
  const both = plan(four(), [drop('b'), add(2, '새'), link(3, 'a', '$2'), link(4, '$2', 'c')]);
  assert.deepEqual(both.steps!.map(({ summary }) => summary), ['지우기 · B', '사이에 추가 · A → 새 → C']);
  assert.deepEqual(both.doc.nodes.filter(({ id }) => id !== 'n2').map(({ x }) => x), [0, 524, 786], 'the new one takes the place that got free');
});

test('본문과 선의 설명과 종류를 고치고, 바뀌지 않는 것은 바뀐다고 하지 않는다', () => {
  const doc = four();
  doc.nodes[0].body = '앞 글';
  const made = plan(doc, [{ op: 'node.update', id: 'a', set: { body: '새 글\n둘째 줄' } }, { op: 'node.update', id: 'b', set: { kind: 'note', title: 'B' } }, { op: 'edge.update', id: 'b>c', set: { description: '왜 가는지', label: '예' } }]);
  assert.deepEqual([made.doc.nodes[0].body, made.doc.nodes[1].kind, made.doc.edges[1].description, made.doc.edges[1].label], ['새 글\n둘째 줄', 'note', '왜 가는지', '예']);
  assert.deepEqual(made.steps!.map(({ summary }) => summary), ['본문 고치기 · A', '종류 변경 · B → 메모', '선 이름 · B → C: 예', '선 설명 고치기 · B → C']);
  assert.equal(gradeOps(doc, made.ops).tier, 'T2');
  assert.equal(plan(made.doc, [{ op: 'edge.update', id: 'b>c', set: { description: '' } }]).doc.edges[1].description, undefined);
  refused(() => plan(doc, [{ op: 'node.update', id: 'a', set: { title: 'A', body: '앞 글' } }]), /바뀌는 것이 없습니다/);
  const run = four();
  run.nodes[1].kind = 'agent';
  assert.deepEqual(gradeOps(run, plan(run, [{ op: 'node.update', id: 'b', set: { body: '할 일' } }]).ops).reasons, ['C1']);
  refused(() => plan(run, [{ op: 'node.update', id: 'b', set: { kind: 'note' } }]), /종류/);
});

test('하지 않는 일은 알기 쉬운 까닭으로 거절하고, 하나라도 안 되면 모두 하지 않는다', () => {
  const doc = four();
  refused(() => plan(doc, [link(1, 'a', 'b')]), /이미 이어져/);
  refused(() => plan(doc, [link(1, 'a', 'a')]), /같은 노드끼리/);
  refused(() => plan(doc, [drop('b'), { op: 'node.update', id: 'b', set: { title: 'x' } }]), /지우는 노드/);
  refused(() => plan(doc, [drop('nope')]), /보드에 없습니다/, 'conflict');
  refused(() => plan(doc, [cut('nope')]), /보드에 없습니다/, 'conflict');
  const grouped = board([node('g', 0, 0, { kind: 'group', collapsed: true }), node('in', 24, 64, { group: 'g' }), node('b', 600)], []);
  refused(() => plan(grouped, [drop('g')]), /접힌 그룹/);
  refused(() => plan(grouped, [link(1, 'g', 'b')]), /그룹/);
  const choice = board([node('a', 0, 0, { kind: 'decision', outcomes: ['y'] }), node('b', 262)], []);
  refused(() => plan(choice, [link(1, 'a', 'b')]), /조건/);
});

test('정렬은 마지막에 하고, 가지런한 보드에서 정렬만 시키면 그렇다고 한다', () => {
  const doc = four();
  doc.nodes[1].y = 90;
  const made = plan(doc, [{ op: 'arrange' }, drop('d')]);
  assert.deepEqual([made.steps!.map(({ type }) => type), made.whole], [['delete', 'arrange'], true]);
  tidy(made.doc);
  assert.throws(() => plan(plan(doc, [{ op: 'arrange' }]).doc, [{ op: 'arrange' }]), AlreadyArranged);
  assert.equal(plan(doc, [{ op: 'arrange', layout: 'TB' }]).doc.flow.layout, 'TB');
});

test('다른 편집이 이미 줄을 맞췄으면 가지런히 정리했다고 적고, 옮긴 것이 없을 때만 이미 가지런하다고 적는다', () => {
  const even = plan({ ...four(), nodes: four().nodes.map((one, i) => ({ ...one, y: i * 30 })) }, [{ op: 'arrange' }]).doc;
  const told = (doc: FlowDoc, ...ops: BoardEdit[]) => { const made = plan(doc, ops); return [made.steps!.at(-1)!.summary, made.whole]; };
  const heal = [drop('b'), link(2, 'a', 'c')];
  assert.notDeepEqual(places(plan(even, heal).doc).c, places(even).c, '지우고 이으면 이미 자리가 당겨진다');
  assert.deepEqual(told(even, ...heal, { op: 'arrange' }), ['보드 전체를 가지런히 정리', true]);
  assert.deepEqual(told(even, ...heal, { op: 'arrange', nodes: ['c'] }), ['C 쪽 흐름을 가지런히 정리', undefined]);
  const rename: BoardEdit = { op: 'node.update', id: 'a', set: { title: '새 이름' } };
  assert.deepEqual(told(even, rename, { op: 'arrange' }), ['이미 가지런합니다', undefined]);
  // What moved belongs to another flow than the one that was meant.
  const two = plan({ ...even, nodes: [...even.nodes, node('p', 0, 900), node('q', 262, 940)], edges: [...even.edges, ...edges('p>q')] }, [{ op: 'arrange' }]).doc;
  assert.deepEqual(told(two, ...heal, { op: 'arrange', nodes: ['q'] }), ['이미 가지런합니다', undefined]);
});

test('두 보드의 차이는 어느 쪽으로든 그대로 옮긴다', () => {
  const doc = board([node('g', 262, 0, { kind: 'group', w: 500, h: 300 }), node('in', 40, 60, { group: 'g', parent: 'a', basis: ['a', 'x'] }), node('a', 0), node('x', 0, 300, { parent: 'a', body: '글' }), node('u', 0, 500, { inputs: [{ id: 'p', label: '담당', assignee: 'x' }] })],
    [...edges('a>x:예'), { id: 'port', source: 'x', target: 'u', label: '', target_port: 'p', when: 'y', bend: { x: 3, y: 4, mid: true } }]);
  const other = applyOps(doc, [{ op: 'node.delete', id: 'g' }, { op: 'node.delete', id: 'x' }, { op: 'node.add', node: { id: 'y', title: '새' } }, { op: 'edge.add', edge: { id: 'e', source: 'a', target: 'y' } }, { op: 'flow.update', set: { layout: 'TB' } }]);
  for (const [from, to] of [[doc, other], [other, doc]]) assert.deepEqual(sorted(applyOps(from, diffOps(from, diffDocs(from, to)))), sorted(to));
});

test('채팅 에이전트의 편집은 준 차례를 지키고 자리와 정렬이 뒤따른다', () => {
  const doc = four();
  doc.nodes[2].y = 200;
  const given: BoardEdit[] = [{ op: 'node.add', node: { id: 'n', kind: 'agent', agent: 'codex', title: '새' } }, { op: 'edge.add', edge: { id: 'e', source: 'd', target: 'n' } }];
  const ops = expandEdits(doc, given);
  assert.deepEqual(ops.slice(0, 2).map(({ op }) => op), ['node.add', 'edge.add']);
  assert.ok(applyOps(doc, ops).nodes.at(-1)!.x > doc.nodes[3].x);
  const evened = expandEdits(doc, [...given, { op: 'arrange' }]);
  assert.ok(evened.every((op) => op.op as string !== 'arrange'));
  tidy(applyOps(doc, evened));
  assert.equal(applyOps(doc, expandEdits(doc, [{ op: 'arrange', layout: 'TB' }])).flow.layout, 'TB');
  // Where the board arranges itself, or a group comes along, the canvas sees to the places.
  const auto = { ...doc, flow: { ...doc.flow, arrange: 'auto' as const } };
  assert.deepEqual(expandEdits(auto, given), given);
  const group: BoardEdit[] = [{ op: 'node.add', node: { id: 'g', kind: 'group', title: '묶음' } }, { op: 'node.add', node: { id: 'in', title: '안', group: 'g' } }];
  assert.deepEqual(expandEdits(doc, group), group);
  assert.deepEqual(expandEdits(doc, []), []);
});

test('사라지는 글은 직접 끊은 선이라도 알리고, 새 선에 옮겨 적은 글은 사라졌다고 하지 않는다', () => {
  const doc = board([...row('a', 'b'), node('p', 262, 140), node('q', 262, 280)], edges('a>b:재고 있음'));
  Object.assign(doc.edges[0], { description: '창고 확인 뒤', when: 'yes' });
  const two = plan(doc, [cut('a>b'), link(2, 'a', 'p'), link(3, 'a', 'q')]);
  assert.deepEqual(two.warnings, ['선에 적힌 ‘재고 있음’, 조건 ‘yes’, 설명도 함께 지워집니다.']);
  assert.deepEqual(plan(doc, [cut('a>b')]).warnings, two.warnings);
  assert.deepEqual(plan(doc, [cut('a>b'), link(2, 'a', 'p', { label: '재고 있음', description: '창고 확인 뒤' }), link(3, 'a', 'q')]).warnings, ['선에 적힌 조건 ‘yes’도 함께 지워집니다.']);
  assert.deepEqual(plan(doc, [cut('a>b'), link(2, 'a', 'p')]).warnings, ['선에 적힌 ‘재고 있음’은(는) 앞쪽 선에 남습니다.']);
});

test('선 이름을 바꾸면 옛 이름과 새 이름을 함께 보이고, 답이 적힌 노드를 지우면 알린다', () => {
  const doc = board(row('a', 'b', 'c'), edges('a>b:재고 있음', 'b>c'));
  doc.nodes[2].answer = '사람이 적은 답';
  assert.equal(plan(doc, [{ op: 'edge.update', id: 'a>b', set: { label: '입고됨' } }]).summary, '선 이름 · A → B: 재고 있음 → 입고됨');
  assert.equal(plan(doc, [{ op: 'edge.update', id: 'a>b', set: { label: '' } }]).summary, '선 이름 지우기 · A → B: 재고 있음');
  assert.deepEqual(plan(doc, [drop('c')]).warnings, ['답이 적힌 노드를 지웁니다.']);
});

test('끝난 보드에서 이번 편집이 만든 겹침은 풀고, 사람이 겹쳐 둔 것은 그대로 둔다', () => {
  const doc = board([node('a', 0, 280), node('e', 1048, 280), node('k', 1310), node('m', 1572, 280)], edges('k>m', 'a>e'));
  const made = plan(doc, [add(1, '메모 하나', { kind: 'note' }), { op: 'edge.update', id: 'k>m', set: { target: 'e' } }, add(3, '메모 둘', { kind: 'note' })]);
  assert.deepEqual(piles(made.doc), []);
  const piled = board([node('a', 0), node('b', 262), node('p', 0, 400), node('q', 20, 420)], edges('a>b'));
  const kept = plan(piled, [add(1, '사이'), cut('a>b'), link(3, 'a', '$1'), link(4, '$1', 'b'), add(5, '새')]);
  assert.deepEqual(piles(kept.doc), ['p,q']);
  assert.deepEqual([places(kept.doc).p, places(kept.doc).q], [[0, 400], [20, 420]]);
});

test('채팅 에이전트가 자리를 직접 준 노드는 뒤따른 정렬이 옮기지 않는다', () => {
  const doc = four();
  doc.nodes[2].y = 200;
  const put: BoardEdit[] = [{ op: 'node.update', id: 'c', set: { x: 900, y: 500 } }, { op: 'node.add', node: { id: 'n', title: '새', x: 1500, y: 700 } }, { op: 'edge.add', edge: { id: 'e', source: 'd', target: 'n' } }];
  for (const how of [{ op: 'arrange' }, { op: 'arrange', layout: 'TB' }] as BoardEdit[]) {
    const after = applyOps(doc, expandEdits(doc, [...put, how]));
    assert.deepEqual([places(after).c, places(after).n], [[900, 500], [1500, 700]]);
    assert.ok(after.nodes.every(({ fixed }) => !fixed));
  }
});

// ---------------- 연결점 ----------------
const ports = (...labels: string[]) => labels.map((label, i) => ({ id: 'p' + (i + 1), label }));
/** Two choices that both lead to the same place, and a wish that is joined to nothing here. */
const trip = () => board([node('limit', 0, 0, { title: '날짜와 예산', outputs: ports('날짜', '예산') }), node('wish', 262, 0, { title: '갈 곳', outputs: ports('후보') }), node('choose', 524, 0, { title: '고르기', inputs: ports('후보', '예산', '날짜') })], []);
const joints = (doc: FlowDoc) => doc.edges.map(({ source, source_port = '', target, target_port = '' }) => source + ':' + source_port + '>' + target + ':' + target_port).sort();

test('연결점이 여럿이어도 잇고, 정하지 않으면 이름이 같은 곳, 빈 곳, 첫 곳 차례로 고르며, 고른 곳을 저장 전에 적는다', () => {
  const plainTarget = plan(trip(), [link(1, 'limit', 'wish')]);
  assert.deepEqual(joints(plainTarget.doc), ['limit:p1>wish:']);
  assert.equal(plainTarget.summary, '연결 · 날짜와 예산 → 갈 곳 (연결점 · 날짜와 예산의 날짜)');
  assert.deepEqual(plainTarget.warnings, []);
  assert.deepEqual(joints(plan(trip(), [link(1, 'limit', 'wish', { source_port: 'p2' })]).doc), ['limit:p2>wish:']);
  const same = plan(trip(), [link(1, 'limit', 'choose')]);
  assert.deepEqual(joints(same.doc), ['limit:p1>choose:p3']);
  assert.equal(same.summary, '연결 · 날짜와 예산 → 고르기 (연결점 · 날짜와 예산의 날짜, 고르기의 날짜)');
  // What is called the same is taken by now, so the next free one is.
  const busy = trip();
  busy.nodes.push(node('x', 262, 300), node('y', 0, 300));
  busy.edges.push({ id: 'e', source: 'x', target: 'choose', label: '' });
  assert.deepEqual(joints(plan(busy, [link(1, 'x', 'choose', { target_port: 'p2' })]).doc), ['x:>choose:', 'x:>choose:p2']);
  assert.ok(joints(plan(busy, [link(1, 'y', 'choose')]).doc).includes('y:>choose:p2'));
  assert.deepEqual(plan(trip(), [add(1, '새'), link(2, 'limit', '$1', { source_port: 'p2' })]).summary, '뒤에 추가 · 날짜와 예산 → 새 (연결점 · 날짜와 예산의 예산)');
});

test('같은 두 노드도 다른 연결점끼리는 더 잇고, 같은 연결점끼리와 정하지 않은 되풀이는 막는다', () => {
  const both = plan(trip(), [link(1, 'limit', 'wish', { source_port: 'p1' }), link(2, 'limit', 'wish', { source_port: 'p2' })]);
  assert.deepEqual(joints(both.doc), ['limit:p1>wish:', 'limit:p2>wish:']);
  assert.match(both.summary, /연결점 · 날짜와 예산의 날짜, 날짜와 예산의 예산/);
  const one = trip();
  one.edges.push({ id: 'e', source: 'limit', source_port: 'p1', target: 'wish', label: '' });
  refused(() => plan(one, [link(1, 'limit', 'wish')]), /이미 이어져.*어느 연결점/);
  refused(() => plan(one, [link(1, 'limit', 'wish', { source_port: 'p1' })]), /이미 이어져/);
  refused(() => plan(one, [link(1, 'limit', 'wish', { source_port: 'gone' })]), /연결점을 찾을 수 없습니다/);
  assert.deepEqual(joints(plan(one, [link(1, 'limit', 'wish', { source_port: 'p2' })]).doc), ['limit:p1>wish:', 'limit:p2>wish:']);
  // A line that names no port is joined to the first one.
  const old = trip();
  old.edges.push({ id: 'e', source: 'limit', target: 'wish', label: '' });
  refused(() => plan(old, [link(1, 'limit', 'wish', { source_port: 'p1' })]), /이미 이어져/);
});

test('선이 붙은 연결점을 바꾸면 선은 그대로 살고, 끝만 옮긴 선은 남은 끝의 연결점을 지킨다', () => {
  const doc = trip();
  doc.edges.push({ id: 'e', source: 'limit', source_port: 'p2', target: 'choose', target_port: 'p2', label: '한도' });
  const other = plan(doc, [cut('e'), link(2, 'limit', 'choose', { source_port: 'p1', target_port: 'p3' })]);
  assert.deepEqual([joints(other.doc), other.doc.edges[0].id, other.doc.edges[0].label], [['limit:p1>choose:p3'], 'e', '한도']);
  assert.equal(other.summary, '연결점 변경 · 날짜와 예산 → 고르기 (연결점 · 날짜와 예산의 날짜, 고르기의 날짜)');
  assert.deepEqual(joints(plan(doc, [cut('e'), link(2, 'limit', 'choose', { source_port: 'p1' })]).doc), ['limit:p1>choose:p2']);
  assert.deepEqual(joints(plan(doc, [{ op: 'edge.update', id: 'e', set: { source: 'wish' } }]).doc), ['wish:p1>choose:p2']);
  assert.deepEqual(joints(plan(doc, [{ op: 'edge.update', id: 'e', set: { target: 'wish' } }]).doc), ['limit:p2>wish:']);
  assert.deepEqual(joints(plan(doc, [add(1, '사이'), cut('e'), link(3, 'limit', '$1'), link(4, '$1', 'choose')]).doc), ['limit:p2>n1:', 'n1:>choose:p2']);
});

test('값 형식이 맞는 연결점을 고르고, 맞는 곳이 없거나 결과에 따라 나뉘는 곳은 추측하지 않는다', () => {
  const doc = trip(), [limit, wish] = doc.nodes;
  limit.outputs![0].schema = { type: 'string' }; limit.outputs![1].schema = { type: 'number' };
  wish.inputs = [{ id: 'in', label: '값', schema: { type: 'number' } }];
  assert.deepEqual(joints(plan(doc, [link(1, 'limit', 'wish')]).doc), ['limit:p2>wish:in']);
  refused(() => plan(doc, [link(1, 'limit', 'wish', { source_port: 'p1' })]), /값 형식/);
  wish.inputs[0].schema = { type: 'boolean' };
  refused(() => plan(doc, [link(1, 'limit', 'wish')]), /값 형식/);
  const forked = trip();
  forked.nodes[0].outputs!.forEach((port, i) => { port.when = String(i); });
  refused(() => plan(forked, [link(1, 'limit', 'wish')]), /어느 연결점/);
});

test('접힌 곳의 연결점 이름은 적지 않는다', () => {
  const doc = trip();
  doc.nodes.push(node('g', 0, 400, { kind: 'group', collapsed: true }), node('in', 24, 64, { group: 'g', outputs: ports('속이름', '속둘') }), node('mid', 200, 64, { group: 'g' }), node('to', 400, 64, { group: 'g' }));
  doc.edges.push({ id: 'h1', source: 'in', source_port: 'p1', target: 'mid', label: '' });
  assert.doesNotMatch(plan(doc, [{ op: 'edge.update', id: 'h1', set: { target: 'to' } }]).summary, /속/);
});

/** Two nodes with two ports on the sides that face each other. */
const pair = (...lines: FlowEdge[]) => ({ ...board([node('a', 0, 0, { outputs: ports('A1', 'A2') }), node('b', 262, 0, { inputs: ports('B1', 'B2') }), node('c', 524), node('d', 786)], []), edges: lines });
const wire = (id: string, at: number, more: object = {}): FlowEdge => ({ id, source: 'a', source_port: 'p' + at, target: 'b', target_port: 'p' + at, label: '', ...more });

test('나란한 두 선에 한꺼번에 끼워도 저마다의 연결점을 지킨다', () => {
  const made = plan(pair(wire('e', 1), wire('f', 2)), [add(1, 'X'), add(2, 'Y'), cut('e'), cut('f'), link(5, 'a', '$2', { source_port: 'p2' }), link(6, 'a', '$1', { source_port: 'p1' }), link(7, '$1', 'b'), link(8, '$2', 'b')]);
  assert.deepEqual(joints(made.doc), ['a:p1>n1:', 'a:p2>n2:', 'n1:>b:p1', 'n2:>b:p2']);
  // Only where the ways come in is said, and the first halves come the other way round.
  const tails = plan(pair(wire('e', 1, { when: 'yes' }), wire('f', 2, { when: 'no' })), [add(1, 'X'), add(2, 'Y'), cut('e'), cut('f'), link(5, 'a', '$2'), link(6, '$1', 'b', { target_port: 'p1' }), link(7, 'a', '$1'), link(8, '$2', 'b', { target_port: 'p2' })]);
  assert.deepEqual([joints(tails.doc), tails.doc.edges.slice(0, 2).map(({ target, when }) => target + when)], [['a:p1>n1:', 'a:p2>n2:', 'n1:>b:p1', 'n2:>b:p2'], ['n1yes', 'n2no']]);
  // Both through one new node, and only one of the second halves says where it comes in.
  const one = plan(pair(wire('e', 1), wire('f', 2)), [add(1, 'X'), cut('e'), cut('f'), link(4, 'a', '$1', { source_port: 'p1' }), link(5, 'a', '$1', { source_port: 'p2' }), link(6, '$1', 'b', { target_port: 'p2' }), link(7, '$1', 'b')]);
  assert.deepEqual(joints(one.doc), ['a:p1>n1:', 'a:p2>n1:', 'n1:>b:p1', 'n1:>b:p2']);
  // What was put in and is taken out again leaves the line as it was.
  const middle = pair({ id: 'e', source: 'a', source_port: 'p2', target: 'c', label: '' }, { id: 'f', source: 'c', target: 'b', target_port: 'p2', label: '' });
  assert.deepEqual(joints(plan(middle, [drop('c'), link(2, 'a', 'b')]).doc), ['a:p2>b:p2']);
  refused(() => plan(pair(wire('e', 1)), [add(1, 'X', { kind: 'note' }), cut('e'), link(3, 'a', '$1'), link(4, '$1', 'b', { target_port: 'gone' })]), /연결점을 찾을 수 없습니다/);
});

test('조건이 적힌 선을 끊고 다시 이어도 조건이 다른 결과의 연결점으로 넘어가지 않는다', () => {
  const fork = (...lines: FlowEdge[]) => { const doc = pair(...lines); Object.assign(doc.nodes[0], { kind: 'decision', outcomes: ['yes', 'no'], outputs: [{ id: 'p1', label: '예', when: 'yes' }, { id: 'p2', label: '아니요', when: 'no' }] }); return doc; };
  const doc = fork(wire('e', 1, { when: 'yes' }), wire('f', 2, { when: 'no' }));
  const back = plan(doc, [cut('e'), cut('f'), link(3, 'a', 'b', { source_port: 'p2', target_port: 'p1' }), link(4, 'a', 'b', { source_port: 'p1', target_port: 'p2' })]).doc;
  assert.deepEqual(back.edges.map(({ id, source_port, when }) => [id, source_port, when]), [['e', 'p1', 'yes'], ['f', 'p2', 'no']]);
  const [other] = plan(fork(wire('e', 1, { when: 'yes' })), [cut('e'), link(2, 'a', 'b', { source_port: 'p2', target_port: 'p1' })]).doc.edges;
  assert.deepEqual([other.source_port, other.when], ['p2', undefined], 'the port says which result it is for');
  refused(() => plan(fork(), [link(1, 'a', 'b')]), /어느 연결점/);
  assert.deepEqual(joints(plan(fork(), [link(1, 'a', 'b', { source_port: 'p2' })]).doc), ['a:p2>b:p1']);
});

test('연결점이 적히지 않은 선도 첫 연결점의 선으로 보고, 한쪽만 다시 말해도 두 번 잇지 않는다', () => {
  const doc = pair({ id: 'e', source: 'a', target: 'b', label: '' });
  doc.nodes[0].outputs![0].schema = { type: 'string' };
  doc.nodes[2].inputs = [{ id: 'in1', label: '값', schema: { type: 'number' } }];
  refused(() => plan(doc, [{ op: 'edge.update', id: 'e', set: { target: 'c' } }]), /값 형식/);
  refused(() => plan(pair(wire('e', 1)), [link(1, 'a', 'b', { source_port: 'p1' })]), /이미 이어져.*양쪽/);
  assert.equal(plan(pair(wire('e', 1)), [link(1, 'a', 'b', { source_port: 'p1', target_port: 'p2' })]).doc.edges.length, 2);
  // A node without ports has one that goes by a name of its own.
  refused(() => plan(pair({ id: 'e', source: 'a', source_port: 'p1', target: 'd', target_port: 'in', label: '' }), [link(1, 'a', 'd', { source_port: 'p1' })]), /이미 이어져/);
  const both = pair({ id: 'e', source: 'a', source_port: 'p1', target: 'c', label: '' }, { id: 'f', source: 'a', source_port: 'p1', target: 'd', label: '' });
  both.nodes[1].inputs = undefined;
  refused(() => plan(both, [{ op: 'edge.update', id: 'e', set: { target: 'b' } }, { op: 'edge.update', id: 'f', set: { target: 'b' } }]), /이미 이어져/);
});

test('보드 편집의 경고만 번역하고 이름, 조건, 연산과 실행 등급을 보존한다', () => {
  const title = '원문 {0}／Texto';
  const doc = board(row('a', 'b'), [{ id: 'ab', source: 'a', target: 'b', label: '조건이 아닙니다 {1}', when: 'yes' }]);
  const ops = [cut('ab'), add(2, title), link(3, 'a', '$2'), link(4, '$2', 'b')];
  const original = planEdits(doc, ops, ids);
  const planned = appLocales.map((locale) => planEdits(doc, ops, ids, [], locale));
  for (const [i, locale] of appLocales.entries()) {
    const one = planned[i];
    assert.deepEqual(one.ops, original.ops);
    assert.deepEqual(one.targets, original.targets);
    assert.deepEqual(gradeOps(doc, one.ops), gradeOps(doc, original.ops));
    assert.ok(one.summary.includes(title));
    assert.ok(one.warnings.includes(tr(locale, '선에 적힌 ‘{0}’은(는) 앞쪽 선에 남습니다.', '조건이 아닙니다 {1}')));
    assert.equal(applyOps(doc, one.ops).edges.find(({ id }) => id === 'ab')?.when, 'yes');
  }
  assert.equal(new Set(planned.map(({ summary }) => summary)).size, appLocales.length);
});

test('동기 계획이 실패해도 다음 계획의 기본 언어를 유지한다', () => {
  const doc = four();
  const command: AgentPlan = { type: 'plan', steps: [{ type: 'rename', id: 'a', title: 'Original' }, { type: 'add', kind: 'note', title: '日本語' }] };
  const original = planCommand(doc, command, ids);
  assert.throws(() => withPlanningLocale('fr', () => {
    const french = planCommand(doc, command, ids);
    assert.deepEqual(french.ops, original.ops);
    assert.match(french.summary, /Renommer · A → Original/);
    assert.match(french.summary, /Ajouter une note · 日本語/);
    return withPlanningLocale('es', () => { throw new Error('fixture'); });
  }), /fixture/);
  assert.deepEqual(planCommand(doc, command, ids), original);
});
