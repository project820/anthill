import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CommandError, GRADE_RULES, appLocales, applyOps, gradeOps, normalizeNode, parseAgentCommand, planEdit, tr, type AgentEdit, type BrainTurn, type FlowDoc, type FlowEdge, type FlowNode, type Op } from './index.ts';

const at = '2026-12-26T00:00:00.000Z';
const node = (id: string, kind: FlowNode['kind'], more: Partial<FlowNode> = {}) => normalizeNode({ id, kind, title: id, ...more });
function board(mode: 'concept' | 'agentic' = 'concept', nodes: FlowNode[] = [node('a', 'draft'), node('b', 'note', { x: 300 }), node('w', 'agent', { agent: 'manual', x: 600 }), node('g', 'group', { x: 900 })]): FlowDoc {
  return { flow: { id: 'f', title: '케이크', layout: 'LR', rev: 3, created_at: at, updated_at: at, mode, arrange: 'free' }, nodes, edges: [] };
}
const code = (expected: string) => (error: unknown) => error instanceof CommandError && error.code === expected;
const plan = (doc: FlowDoc, command: AgentEdit) => planEdit(doc, command, { node: 'n_new', edge: 'e_new' });

test('명령은 정해진 필드만 받는다', () => {
  assert.deepEqual(parseAgentCommand({ type: 'add', kind: 'note', title: ' 입금 확인 ' }), { type: 'add', kind: 'note', title: '입금 확인' });
  assert.deepEqual(parseAgentCommand({ type: 'undo' }), { type: 'undo' });
  for (const wrong of [
    null, [], 'add', {}, { type: 'delete', id: 'a' }, { type: 'run' },
    { type: 'add', kind: 'agent', title: 'x' }, { type: 'add', kind: 'note', title: ' ' }, { type: 'add', kind: 'note', title: 'x'.repeat(161) },
    { type: 'add', kind: 'note', title: 'x', approved: true }, { type: 'add', kind: 'note', title: 'x', run: ['ls'] },
    { type: 'add', kind: 'note', title: 'x', after: 'a', near: 'b' }, { type: 'add', kind: 'note', title: 'x', at: { x: 1 } }, { type: 'add', kind: 'note', title: 'x', at: { x: 1, y: Infinity } },
    { type: 'rename', id: 'a' }, { type: 'rename', id: 'a', title: 'b', body: 'c' }, { type: 'connect', source: 'a' }, { type: 'undo', receipt_id: 3 },
  ]) assert.throws(() => parseAgentCommand(wrong), code('invalid'), JSON.stringify(wrong));
});

test('G-01 모든 연산의 등급이 표와 같고 모르는 필드는 거절한다', () => {
  const doc = board();
  const grade = (...ops: Op[]) => gradeOps(doc, ops);
  assert.equal(grade({ op: 'node.add', node: { id: 'n', kind: 'note', title: 'x' } }).tier, 'T1');
  assert.equal(grade({ op: 'node.add', node: { id: 'n', kind: 'draft', title: 'x' } }).tier, 'T1');
  assert.equal(gradeOps(board('agentic'), [{ op: 'node.add', node: { id: 'n', kind: 'draft', title: 'x' } }]).tier, 'T2');
  assert.equal(grade({ op: 'node.add', node: { id: 'n', kind: 'task', title: 'x' } }).tier, 'T4');
  for (const set of [{ title: 'x' }, { body: 'x' }, { x: 1, y: 2 }]) {
    assert.equal(grade({ op: 'node.update', id: 'a', set }).tier, 'T1');
    assert.equal(grade({ op: 'node.update', id: 'b', set }).tier, 'T1');
    assert.equal(grade({ op: 'node.update', id: 'w', set }).tier, 'T2');
  }
  assert.deepEqual(grade({ op: 'node.update', id: 'w', set: { title: 'x' } }).reasons, ['C1']);
  assert.deepEqual(grade({ op: 'edge.add', edge: { id: 'e', source: 'a', target: 'b' } }), { tier: 'T2', reasons: ['C1'] });
  assert.equal(grade({ op: 'edge.update', id: 'e', set: { label: 'x' } }).tier, 'T2');
  assert.deepEqual(grade({ op: 'edge.delete', id: 'e' }), { tier: 'T2', reasons: ['C2'] });
  assert.deepEqual(grade({ op: 'node.delete', id: 'a' }), { tier: 'T2', reasons: ['C2'] });
  assert.deepEqual(grade({ op: 'node.update', id: 'a', set: { title: 'x' } }, { op: 'node.update', id: 'b', set: { title: 'y' } }), { tier: 'T2', reasons: ['many'] });
  assert.equal(grade({ op: 'flow.update', set: { title: 'x' } }).tier, 'T4');
  for (const op of [
    { op: 'node.update', id: 'a', set: { run: ['ls'] } }, { op: 'node.add', node: { id: 'n', kind: 'note', effects: 'external' } },
    { op: 'edge.add', edge: { id: 'e', source: 'a', target: 'b', approved: true } }, { op: 'board.wipe' },
  ] as unknown as Op[]) assert.throws(() => grade(op), code('invalid'), JSON.stringify(op));
});

test('G-11 등급은 표 하나에서만 바뀐다', () => {
  const rules = structuredClone(GRADE_RULES);
  rules['node.add'].note = 'T2';
  assert.equal(gradeOps(board(), [{ op: 'node.add', node: { id: 'n', kind: 'note' } }], rules).tier, 'T2');
  assert.equal(gradeOps(board(), [{ op: 'node.add', node: { id: 'n', kind: 'note' } }]).tier, 'T1');
});

test('추가는 정한 자리에 놓이고 뒤에 추가하면 선도 생긴다', () => {
  const doc = board();
  const free = plan(doc, { type: 'add', kind: 'note', title: '메모', at: { x: 12.4, y: 9.6 } });
  assert.deepEqual(free.ops.map((op) => op.op), ['node.add']);
  const alone = applyOps(doc, free.ops).nodes.at(-1)!;
  assert.deepEqual([alone.x, alone.y, alone.parent, alone.kind, alone.title], [12, 10, null, 'note', '메모']);

  const step = plan(doc, { type: 'add', kind: 'draft', title: '제작 일정 잡기', after: 'a' });
  const after = applyOps(doc, step.ops), added = after.nodes.at(-1)!;
  assert.deepEqual(after.edges, [{ id: 'e_new', source: 'a', target: 'n_new', label: '' }]);
  assert.equal(added.parent, 'a');
  // b already stands at the first place to the right of a.
  assert.ok(!doc.nodes.some((other) => Math.abs(other.x - added.x) < 200 && Math.abs(other.y - added.y) < 90));
  assert.deepEqual(step.targets, { nodes: ['a', 'n_new'], edges: ['e_new'] });

  const near = plan(doc, { type: 'add', kind: 'note', title: '곁', near: 'a' });
  assert.equal(near.ops.length, 1);
});

test('이름 변경은 보이는 이름을 바꾸고 연결은 가리킨 방향을 지킨다', () => {
  const doc = board('concept', [node('a', 'draft', { displayTitle: '보이는 이름' }), node('b', 'note')]);
  assert.deepEqual(plan(doc, { type: 'rename', id: 'a', title: '새 이름' }).ops, [{ op: 'node.update', id: 'a', set: { displayTitle: '새 이름' } }]);
  assert.match(plan(doc, { type: 'rename', id: 'a', title: '새 이름' }).summary, /보이는 이름 → 새 이름/);
  assert.deepEqual(plan(doc, { type: 'rename', id: 'b', title: '새 이름' }).ops, [{ op: 'node.update', id: 'b', set: { title: '새 이름' } }]);
  assert.throws(() => plan(doc, { type: 'rename', id: 'b', title: 'b' }), code('invalid'));
  assert.deepEqual(plan(doc, { type: 'connect', source: 'b', target: 'a' }).ops, [{ op: 'edge.add', edge: { id: 'e_new', source: 'b', target: 'a', label: '' } }]);
});
const line = (id: string, source: string, target: string, more: Partial<FlowEdge> = {}): FlowEdge => ({ id, source, target, label: '', ...more });
const insert = (edge = 'e1', source = 'a', target = 'b', title = '입금 확인') => ({ type: 'insert', edge, source, target, kind: 'draft', title }) as const;

test('끼우기 명령은 선과 양 끝과 이름을 모두 받아야 한다', () => {
  assert.deepEqual(parseAgentCommand({ ...insert(), title: ' 입금 확인 ' }), insert());
  for (const wrong of [{ ...insert(), title: ' ' }, { ...insert(), kind: 'note' }, { ...insert(), kind: undefined }, { ...insert(), edge: undefined }, { ...insert(), source: '' }, { ...insert(), target: undefined }, { ...insert(), after: 'a' }])
    assert.throws(() => parseAgentCommand(wrong), code('invalid'), JSON.stringify(wrong));
});

test('끼우면 그 선만 A→X→B가 되고 조건, 이름, 연결점과 다른 선은 그대로다', () => {
  const port = (id: string) => ({ id, label: id });
  const doc = board('concept', [node('a', 'draft', { outputs: [port('p'), port('q')] }), node('b', 'draft', { x: 700, parent: 'a', order: 2, inputs: [port('in1'), port('in2')] }), node('c', 'draft', { x: 700, y: 300 })]);
  doc.edges = [line('e0', 'c', 'b'), line('e1', 'a', 'b', { label: '맞으면', source_port: 'q', target_port: 'in2', style: { pattern: 'dashed' }, bend: { x: 3, y: 4, mid: true } }), line('e2', 'a', 'c'), line('e3', 'b', 'a')];
  const before = structuredClone(doc), made = plan(doc, insert()), after = applyOps(doc, made.ops), added = after.nodes.at(-1)!;
  assert.deepEqual(doc, before, '제안은 원본을 바꾸지 않는다');
  assert.deepEqual(after.edges, [before.edges[0], line('e1', 'a', 'n_new', { label: '맞으면', source_port: 'q', style: { pattern: 'dashed' } }), before.edges[2], before.edges[3],
    line('e_new', 'n_new', 'b', { target_port: 'in2', style: { pattern: 'dashed' } })]);
  assert.deepEqual([added.id, added.kind, added.title, added.parent, added.order], ['n_new', 'draft', '입금 확인', 'a', 2]);
  assert.deepEqual(after.nodes.slice(0, 3), [before.nodes[0], { ...before.nodes[1], parent: 'n_new' }, before.nodes[2]], '다른 노드는 자리까지 그대로다');
  assert.deepEqual([made.summary, made.targets], ['사이에 추가 · a → 입금 확인 → b', { nodes: ['a', 'b', 'n_new'], edges: ['e1', 'e_new'] }]);
  assert.deepEqual(gradeOps(doc, made.ops), { tier: 'T2', reasons: ['C1', 'many'] });
});

test('끼울 자리는 가운데이고, 좁으면 뒤가 밀리고 막혀 있으면 겹치지 않게 비켜 놓는다', () => {
  const place = (nodes: FlowNode[], layout: 'LR' | 'TB' = 'LR') => {
    const doc = board('concept', nodes);
    doc.flow.layout = layout; doc.edges = [line('e1', 'a', 'b')];
    const after = applyOps(doc, plan(doc, insert()).ops).nodes, added = after.at(-1)!;
    assert.ok(!after.slice(0, -1).some((other) => Math.abs(other.x - added.x) < 210 && Math.abs(other.y - added.y) < 90), JSON.stringify([added.x, added.y]));
    return [added.x, added.y, added.parent, after[1][layout === 'LR' ? 'x' : 'y']];
  };
  assert.deepEqual(place([node('a', 'draft'), node('b', 'draft', { x: 600, y: 40 })]), [300, 20, null, 600]);
  assert.deepEqual(place([node('a', 'draft'), node('b', 'draft', { x: 240 })]), [248, 0, null, 496]);
  assert.deepEqual(place([node('a', 'draft'), node('b', 'draft', { x: 240 }), node('c', 'draft', { x: 120, y: 110 })]), [248, 0, null, 496]);
  assert.deepEqual(place([node('a', 'draft'), node('b', 'draft', { x: 600 }), node('c', 'draft', { x: 300, y: 20 })]), [300, -80, null, 600]);
  assert.deepEqual(place([node('a', 'draft'), node('b', 'draft', { y: 120 })], 'TB'), [0, 128, null, 256]);
});

test('갈림길의 조건 선과 평행선은 고른 선만 바꾸고 알린다', () => {
  const doc = board('concept', [node('a', 'decision', { outcomes: ['예', '아니오'] }), node('b', 'draft', { x: 700 }), node('c', 'draft', { x: 700, y: 300 })]);
  doc.edges = [line('e1', 'a', 'b', { when: '예' }), line('e2', 'a', 'c', { when: '아니오' })];
  const after = applyOps(doc, plan(doc, insert()).ops);
  assert.deepEqual(after.edges, [line('e1', 'a', 'n_new', { when: '예' }), doc.edges[1], line('e_new', 'n_new', 'b')]);

  const twice = board();
  twice.edges = [line('e1', 'a', 'b'), line('e2', 'a', 'b', { label: '급할 때' })];
  const made = plan(twice, insert('e2'));
  assert.deepEqual(applyOps(twice, made.ops).edges, [twice.edges[0], line('e2', 'a', 'n_new', { label: '급할 때' }), line('e_new', 'n_new', 'b')]);
  assert.match(made.warnings.join(), /다른 선/);
});

test('끼우면 잃는 것이 있거나 대상이 맞지 않으면 거절한다', () => {
  const made = (more: Partial<FlowEdge> = {}, a: Partial<FlowNode> = {}, b: Partial<FlowNode> = {}, turns: BrainTurn[] = []) => {
    const doc = board('concept', [node('a', 'draft', a), node('b', 'draft', { x: 700, ...b }), node('g', 'group', { x: 1500 }), node('h', 'group', { x: 2500 })]);
    doc.edges = [line('e1', 'a', 'b', more)];
    return (command: AgentEdit = insert()) => planEdit(doc, command, { node: 'n_new', edge: 'e_new' }, turns);
  };
  assert.throws(() => made()(insert('gone')), code('conflict'), '없는 선');
  assert.throws(() => made()(insert('e1', 'b', 'a')), code('conflict'), '반대 방향');
  assert.throws(() => made()(insert('e1', 'a', 'g')), code('conflict'), '다른 끝');
  assert.throws(() => made({ target: 'a' })(insert('e1', 'a', 'a')), code('invalid'), '제자리 선');
  assert.throws(() => made({ target: 'g' })(insert('e1', 'a', 'g')), code('invalid'), '그룹');
  for (const [a, b] of [[{ group: 'g' }, {}], [{}, { group: 'g' }], [{ group: 'g' }, { group: 'h' }]]) assert.throws(made({}, a, b), code('invalid'), '그룹 경계');
  assert.ok(made({}, { group: 'g' }, { group: 'g' })().ops.some((op) => op.op === 'node.add' && op.node.group === 'g'));
  const typed = [{ id: 'p', label: 'p', schema: { type: 'string' as const } }];
  assert.throws(made({}, { outputs: typed }), code('invalid'), '값 형식');
  assert.throws(made({ target_port: 'p' }, {}, { inputs: typed }), code('invalid'), '값 형식');
  assert.throws(made({}, {}, { kind: 'agent', each: true }), code('invalid'), '목록을 받는 단계');
  for (const more of [{ description: '결과를 넘긴다' }, { relation: '근거' }, { splice: { edge: 'x', target: 'y' } }, { branchRef: { map: 'm', step: 0, link: 0 } }, { later: 1 }] as Partial<FlowEdge>[])
    assert.throws(made(more), code('invalid'), JSON.stringify(more));
  assert.equal((made({ relation: '자유' })().ops.at(-1) as { edge?: FlowEdge }).edge?.relation, '자유');
  const turn = (more: object) => [{ id: 't', targetId: 'g', rev: 0, status: 'done', ...more }] as unknown as BrainTurn[];
  const outline = { parts: [{ title: 'b', nodeId: 'b', edgeId: 'e1' }] };
  assert.throws(made({}, {}, { parent: 'a' }, turn({ outline })), code('invalid'), '원문에서 나온 선');
  assert.ok(made({}, {}, { parent: 'a' }, turn({ outline: { ...outline, undone: true } }))());
  // A talk about b is tied to where b hangs. That stays, and only the lines change.
  const kept = made({}, {}, { parent: 'a' }, turn({ targetId: 'b' }))().ops;
  assert.deepEqual(kept.map((op) => op.op), ['node.add', 'edge.update', 'edge.add']);
  assert.equal(kept[0].op === 'node.add' && kept[0].node.parent, null);
});

test('이을 수 없는 곳과 없는 대상은 거절한다', () => {
  const port = (id: string) => ({ id, label: id });
  const doc = board('concept', [node('a', 'draft'), node('b', 'note'), node('g', 'group'), node('in', 'note', { group: 'g' }),
    node('d', 'decision', { outcomes: ['true'] }), node('one', 'draft', { outputs: [port('p')] }), node('two', 'draft', { outputs: [port('p'), port('q')] })]);
  doc.edges.push({ id: 'e', source: 'a', target: 'b', label: '' });
  for (const [source, target] of [['a', 'a'], ['a', 'b'], ['a', 'g'], ['a', 'in'], ['d', 'a']])
    assert.throws(() => plan(doc, { type: 'connect', source, target }), code('invalid'), source + target);
  assert.throws(() => plan(doc, { type: 'connect', source: 'a', target: 'gone' }), code('conflict'));
  assert.throws(() => plan(doc, { type: 'rename', id: 'gone', title: 'x' }), code('conflict'));
  const op = plan(doc, { type: 'connect', source: 'one', target: 'a' }).ops[0];
  assert.equal(op.op === 'edge.add' && op.edge.source_port, 'p');
  // Several ports are a choice, and no reason to refuse.
  const { ops: [several], summary } = plan(doc, { type: 'connect', source: 'two', target: 'a' });
  assert.deepEqual([several.op === 'edge.add' && several.edge.source_port, summary.endsWith('의 p)')], ['p', true]);

  const run = board('agentic', [node('s', 'start'), node('w', 'agent', { agent: 'manual' }), node('end', 'end')]);
  run.edges.push({ id: 'e1', source: 's', target: 'w', label: '' }, { id: 'e2', source: 'w', target: 'end', label: '' });
  assert.throws(() => plan(run, { type: 'add', kind: 'draft', title: 'x', after: 'end' }), code('invalid'));
  assert.throws(() => plan(run, { type: 'connect', source: 'w', target: 's' }), code('invalid'));
  assert.ok(plan(run, { type: 'add', kind: 'draft', title: 'x', after: 'w' }).warnings.length, '실행 검사에 걸리는 점을 미리 알린다');
});

test('이름이 같은 노드가 있으면 요약에 둘을 가르는 이웃을 적는다', () => {
  const steps: [string, string][] = [['edit', '편집'], ['p1', '교정'], ['set', '조판'], ['p2', '교정'], ['print', '인쇄']];
  const doc = board('concept', steps.map(([id, title], i) => node(id, 'draft', { title, x: i * 300 })));
  doc.edges = [line('e1', 'edit', 'p1'), line('e2', 'p1', 'set'), line('e3', 'set', 'p2'), line('e4', 'p2', 'print')];
  const summary = (command: AgentEdit, on = doc) => plan(on, command).summary;
  assert.equal(summary({ type: 'rename', id: 'p1', title: '초교' }), '이름 변경 · 교정(편집 뒤) → 초교');
  assert.equal(summary({ type: 'rename', id: 'p2', title: '재교' }), '이름 변경 · 교정(조판 뒤) → 재교');
  assert.equal(summary({ type: 'rename', id: 'set', title: '앉히기' }), '이름 변경 · 조판 → 앉히기', '하나뿐인 이름은 그대로 적는다');
  assert.equal(summary({ type: 'add', kind: 'draft', title: '확인', after: 'p2' }), '뒤에 추가 · 교정(조판 뒤) → 확인');
  assert.equal(summary({ type: 'connect', source: 'p1', target: 'print' }), '연결 · 교정(편집 뒤) → 인쇄');
  assert.equal(summary(insert('e3', 'set', 'p2', '확인')), '사이에 추가 · 조판 → 확인 → 교정', '선의 두 끝이 이미 가른다');

  // The step before is the same for both, so the one after tells them apart.
  const fork = structuredClone(doc);
  fork.edges = [line('e1', 'edit', 'p1'), line('e2', 'edit', 'p2'), line('e3', 'p1', 'set'), line('e4', 'p2', 'print')];
  assert.equal(summary({ type: 'rename', id: 'p2', title: '재교' }, fork), '이름 변경 · 교정(인쇄 앞) → 재교');
  assert.equal(summary(insert('e2', 'edit', 'p2', '확인'), fork), '사이에 추가 · 편집 → 확인 → 교정(인쇄 앞)', '같은 이름끼리 잇는 선이 둘이다');

  // Nothing beside them tells them apart, so their order on the board does.
  const alike = structuredClone(doc);
  alike.edges = [line('e1', 'edit', 'p1'), line('e2', 'edit', 'p2')];
  assert.equal(summary({ type: 'rename', id: 'p2', title: '재교' }, alike), '이름 변경 · 교정(편집 뒤, 같은 이름 2개 중 2번째) → 재교');
  alike.edges = [line('e1', 'edit', 'p1')];
  assert.equal(summary({ type: 'rename', id: 'p2', title: '재교' }, alike), '이름 변경 · 교정(이어진 선 없음) → 재교');
});

test('gCarry / 요약에 붙는 긴 이웃 이름은 가린 뒤에 잘라 가릴 값의 조각이 남지 않는다', () => {
  for (const secret of ['900101-1234567', 'sk-abcdEFGH1234ijklMNOP5678qrstUVWX9012', 'hong.gildong.accounting@example-company.co.kr']) {
    const parts = Array.from({ length: secret.length - 4 }, (_, i) => secret.slice(i, i + 5));
    for (let before = 0; before <= 45; before++) for (const after of [0, 3, 10, 14, 30]) {
      const title = ('가'.repeat(before) + ' ' + secret + ' ' + '나'.repeat(after)).trim();
      const doc = board('concept', [['long', title], ['p1', '교정'], ['set', '조판'], ['p2', '교정']].map(([id, name], i) => node(id, 'draft', { title: name, x: i * 300 })));
      doc.edges = [line('e1', 'long', 'p1'), line('e2', 'p1', 'set'), line('e3', 'set', 'p2')];
      const { summary } = plan(doc, { type: 'rename', id: 'p1', title: '초교' });
      assert.match(summary, /^이름 변경 · 교정\(.+ 뒤\) → 초교$/);
      if (title.length > 40) assert.ok(!parts.some((part) => summary.includes(part)), summary);
    }
  }
  const long = '단골 손님 외투 안주머니에서 나온 물건을 봉투에 담아 이름을 적고 보관함에 넣어 두기';
  const doc = board('concept', [['long', long], ['p1', '교정'], ['p2', '교정']].map(([id, name], i) => node(id, 'draft', { title: name, x: i * 300 })));
  doc.edges = [line('e1', 'long', 'p1')];
  assert.equal(plan(doc, { type: 'rename', id: 'p1', title: '초교' }).summary, '이름 변경 · 교정(' + long.slice(0, 24) + '…' + long.slice(-15) + ' 뒤) → 초교', '가릴 것이 없으면 양 끝을 남긴다');
});

test('모든 표기에서 허용 필드와 단계 번호를 그대로 읽는다', () => {
  const title = '입금 {} {0} / 東京';
  const extra = 'approved-{0}';
  const command = { type: 'add', kind: 'note', title };
  const plan = { type: 'plan', steps: [command, { type: 'rename', id: '$1', title, [extra]: true }] };
  const source = '명령에 쓸 수 없는 항목입니다: {0}';
  const messages = new Set<string>();
  for (const locale of appLocales) {
    assert.deepEqual(parseAgentCommand(command, locale), command);
    assert.throws(() => parseAgentCommand(plan, locale), (error) => {
      assert.ok(error instanceof CommandError);
      assert.equal(error.code, 'invalid');
      assert.equal(error.step, 2);
      assert.equal(error.sourceMessage, '명령에 쓸 수 없는 항목입니다: approved-{0}');
      assert.equal(error.message, tr(locale, source, extra));
      messages.add(error.message);
      return true;
    });
  }
  assert.equal(messages.size, appLocales.length);
});

test('연결점의 기본 이름과 중복 표시는 번역하고 노드와 포트 ID는 보존한다', () => {
  const doc = board('concept', [
    node('a', 'draft', { title: '원문 {0}', outputs: [{ id: 'o1', label: '출력 1', labelLiteral: false }, { id: 'o2', label: 'Output 1', labelLiteral: true }] }),
    node('b', 'note', { title: '目的地', inputs: [{ id: 'i1', label: '입력 1', labelLiteral: true }, { id: 'i2', label: '입력 1', labelLiteral: true }] }),
  ]);
  const command: AgentEdit = { type: 'connect', source: 'a', target: 'b' };
  const ids = { node: 'new', edge: 'edge' };
  const korean = planEdit(doc, command, ids);
  const english = planEdit(doc, command, ids, [], undefined, 'en');
  assert.deepEqual(english.ops, korean.ops);
  assert.match(english.summary, /원문 \{0\}’s Output 1 \(1\)/);
  assert.match(english.summary, /目的地’s 입력 1 \(1\)/);
});
