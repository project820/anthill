import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CommandError, applyOps, gradeOps, newId, normalizeNode, parseAgentCommand, planCommand, planEdit, remember, type AgentPlan, type AtomicEdit, type FlowDoc, type FlowEdge, type FlowNode, type MadeSteps, type StepIds, type SubmarineContextEdit } from './index.ts';

const node = (id: string, x: number, more: Partial<FlowNode> = {}) => normalizeNode({ id, kind: 'draft', title: id, x, ...more });
const line = (id: string, source: string, target: string, more: Partial<FlowEdge> = {}): FlowEdge => ({ id, source, target, label: '', ...more });
function board(): FlowDoc {
  return { flow: { id: 'f', title: '예약', layout: 'LR', rev: 3, created_at: '', updated_at: '', mode: 'concept', arrange: 'free' },
    nodes: [node('a', 0), node('b', 900, { parent: 'a', order: 1 }), node('c', 900, { y: 400, order: 2 })], edges: [line('e1', 'a', 'b', { label: '맞으면' }), line('e2', 'a', 'c')] };
}
const plan = (...steps: AtomicEdit[]): AgentPlan => ({ type: 'plan', steps });
const insert = (title: string, edge: string, source: string, target: string): AtomicEdit => ({ type: 'insert', edge, source, target, kind: 'draft', title });
const add = (title: string, after?: string): AtomicEdit => ({ type: 'add', kind: 'draft', title, ...(after && { after }) });
const ids: StepIds[] = [1, 2, 3, 4, 5].map((n) => ({ node: 'n' + n, edge: 'k' + n }));
const refused = (code: string, step?: number) => (error: unknown) => { assert.ok(error instanceof CommandError, String(error)); assert.deepEqual([error.code, error.step], [code, step], error.message); return true; };
const links = (doc: FlowDoc) => doc.edges.map(({ id, source, target }) => [id, source, target].join(' ')).sort();

test('묶음은 한 단계에서 다섯 단계까지이고 앞 단계가 만든 것만 부른다', () => {
  const good = plan(insert('X', 'e1', 'a', 'b'), insert('Y', '$1', '$1', 'b'), add('Z', '$2'), { type: 'connect', source: '$3', target: 'c' }, { type: 'rename', id: '$1', title: 'X2' });
  assert.deepEqual(parseAgentCommand(structuredClone(good)), good);
  assert.throws(() => parseAgentCommand(plan()), refused('invalid'));
  assert.throws(() => parseAgentCommand(plan(...Array.from({ length: 6 }, () => add('x')))), refused('invalid'));
  assert.throws(() => parseAgentCommand({ ...plan(add('x')), approved: true }), refused('invalid'));
  const wrong: [number, ...unknown[]][] = [
    [1, add('x', '$1')], [1, add('x', '$2'), add('y')], [2, add('x'), add('y', '$2')], [2, add('x'), add('y', '$3')],
    [2, add('x'), add('y', '$0')], [2, add('x'), add('y', '$01')], [2, add('x'), add('y', '$')], [2, add('x'), add('y', '$1 ')],
    [2, { type: 'rename', id: 'a', title: 'x' }, add('y', '$1')], [2, { type: 'connect', source: 'b', target: 'c' }, add('y', '$1')],
    // Without a line, there is none to put anything into.
    [2, add('x'), insert('y', '$1', '$1', 'b')], [2, { type: 'rename', id: 'a', title: 'x' }, insert('y', '$1', 'a', 'b')],
    [1, plan(add('x'))], [1, { type: 'undo' }], [2, add('x'), { type: 'redo' }], [1, { type: 'delete', id: 'a' }], [1, null], [2, add('x'), { ...add('y'), run: ['ls'] }],
  ];
  for (const [step, ...steps] of wrong) assert.throws(() => parseAgentCommand({ type: 'plan', steps }), refused('invalid', step), JSON.stringify(steps));
});

test('A와 B 사이에 X, Y를 차례로 넣으면 A→X→Y→B가 되고 다른 선은 그대로다', () => {
  const doc = board(), before = structuredClone(doc), made = planCommand(doc, plan(insert('X', 'e1', 'a', 'b'), insert('Y', '$1', '$1', 'b')), ids), after = applyOps(doc, made.ops);
  assert.deepEqual(doc, before, '원본은 그대로다');
  assert.deepEqual(after.edges, [line('e1', 'a', 'n1', { label: '맞으면' }), before.edges[1], line('k1', 'n1', 'n2'), line('k2', 'n2', 'b')]);
  assert.deepEqual(after.nodes.map(({ id, title, parent }) => [id, title, parent]), [['a', 'a', null], ['b', 'b', 'n2'], ['c', 'c', null], ['n1', 'X', 'a'], ['n2', 'Y', 'n1']]);
  assert.deepEqual(made.ops.map((op) => op.op), ['node.add', 'node.add', 'edge.update', 'edge.add', 'edge.add', 'node.update'], '항목마다 한 번만 고친다');
  assert.deepEqual(made.targets, { nodes: ['a', 'b', 'n1', 'n2'], edges: ['e1', 'k1', 'k2'] });
  assert.deepEqual(made.steps, [{ type: 'insert', summary: '사이에 추가 · a → X → b', node: 'n1', edge: 'k1' }, { type: 'insert', summary: '사이에 추가 · X → Y → b', node: 'n2', edge: 'k2' }]);
  assert.match(made.warnings.join(), /맞으면/);
  assert.equal(gradeOps(doc, made.ops).tier, 'T2');
  // The other way round: the second goes before the first.
  assert.deepEqual(links(applyOps(doc, planCommand(doc, plan(insert('Y', 'e1', 'a', 'b'), insert('X', 'e1', 'a', '$1')), ids).ops)), ['e1 a n2', 'e2 a c', 'k1 n1 b', 'k2 n2 n1']);
});

test('새 단계 뒤에 새 단계를 잇고, 만든 것의 이름을 바꾸고, 있던 노드로 되잇는다', () => {
  const doc = board(), made = planCommand(doc, plan(add('X', 'b'), add('Y', '$1'), { type: 'connect', source: '$2', target: 'c' }, { type: 'rename', id: '$1', title: '검수' }, { type: 'rename', id: 'c', title: '배송' }), ids), after = applyOps(doc, made.ops);
  assert.deepEqual(links(after), ['e1 a b', 'e2 a c', 'k1 b n1', 'k2 n1 n2', 'k3 n2 c']);
  assert.deepEqual(after.nodes.map(({ title }) => title), ['a', 'b', '배송', '검수', 'Y']);
  assert.equal(made.summary, ['뒤에 추가 · b → X', '뒤에 추가 · X → Y', '연결 · Y → c', '이름 변경 · X → 검수', '이름 변경 · c → 배송'].join(' / '));
  assert.deepEqual(made.targets.nodes, ['b', 'c', 'n1', 'n2'], '새 노드는 만든 순서로 마지막에 온다');
  assert.ok(made.ops.filter((op) => op.op === 'node.add').every((op, i, all) => all.slice(i + 1).every((other) => Math.abs(op.node.x! - other.node.x!) >= 210 || Math.abs(op.node.y! - other.node.y!) >= 90)));
  const onLine = planCommand(doc, plan({ type: 'connect', source: 'b', target: 'c' }, insert('X', '$1', 'b', 'c')), ids);
  assert.deepEqual(links(applyOps(doc, onLine.ops)), ['e1 a b', 'e2 a c', 'k1 b n2', 'k2 n2 c']);
});

test('한 단계라도 안 되면 몇째 단계인지 알리고 아무것도 내지 않는다', () => {
  const doc = board(), before = structuredClone(doc), fails = (code: string, step: number | undefined, ...steps: AtomicEdit[]) => {
    assert.throws(() => planCommand(doc, plan(...steps), ids), refused(code, step));
    assert.deepEqual(doc, before);
  };
  fails('conflict', 3, add('X', 'b'), add('Y', '$1'), { type: 'rename', id: 'gone', title: 'z' });
  fails('conflict', 2, insert('X', 'e1', 'a', 'b'), insert('Y', 'e1', 'a', 'b'));
  fails('invalid', 2, { type: 'connect', source: 'b', target: 'c' }, { type: 'connect', source: 'b', target: 'c' });
  fails('invalid', 2, add('X', 'b'), { type: 'connect', source: 'b', target: '$1' });
  fails('invalid', undefined, { type: 'rename', id: 'a', title: 'z' }, { type: 'rename', id: 'a', title: 'a' });
  assert.throws(() => planCommand(doc, plan(add('X'), add('Y')), ids.slice(0, 1)));
});

test('그룹, 조건, 형식 검사는 중간 보드에서도 똑같이 하고, 경고는 끝난 모습으로 낸다', () => {
  const doc = board();
  doc.nodes.push(node('g', 1500, { kind: 'group' }), node('in', 0, { group: 'g' }), node('d', 2000, { kind: 'decision', outcomes: ['예'] }));
  doc.edges.push(line('e3', 'd', 'c', { when: '예' }));
  for (const steps of [[add('X', 'in'), { type: 'connect', source: '$1', target: 'c' }], [add('X'), { type: 'connect', source: '$1', target: 'g' }], [add('X'), { type: 'connect', source: 'd', target: '$1' }]] as AtomicEdit[][])
    assert.throws(() => planCommand(doc, plan(...steps), ids), refused('invalid', 2), JSON.stringify(steps));
  const inside = applyOps(doc, planCommand(doc, plan(add('X', 'in'), add('Y', '$1')), ids).ops);
  assert.deepEqual(inside.nodes.slice(-2).map((item) => item.group), ['g', 'g']);
  const when = applyOps(doc, planCommand(doc, plan(insert('X', 'e3', 'd', 'c'), insert('Y', '$1', '$1', 'c')), ids).ops);
  assert.deepEqual(when.edges.slice(-3), [line('e3', 'd', 'n1', { when: '예' }), line('k1', 'n1', 'n2'), line('k2', 'n2', 'c')]);

  const ports = board();
  ports.nodes[0].outputs = [{ id: 'out', label: '나감' }];
  ports.nodes[1].inputs = [{ id: 'in', label: '들어옴' }];
  ports.edges[0] = line('e1', 'a', 'b', { source_port: 'out', target_port: 'in', style: { pattern: 'dashed' } });
  const made = planCommand(ports, plan(insert('X', 'e1', 'a', 'b'), insert('Y', '$1', '$1', 'b')), ids);
  assert.deepEqual(applyOps(ports, made.ops).edges.filter(({ id }) => id !== 'e2'), [line('e1', 'a', 'n1', { source_port: 'out', style: { pattern: 'dashed' } }), line('k1', 'n1', 'n2', { style: { pattern: 'dashed' } }), line('k2', 'n2', 'b', { target_port: 'in', style: { pattern: 'dashed' } })]);

  const run = board();
  run.flow.mode = 'agentic';
  run.nodes = [node('s', 0, { kind: 'start' }), node('w', 300, { kind: 'agent', agent: 'manual' }), node('end', 900, { kind: 'end' })];
  run.edges = [line('e1', 's', 'w'), line('e2', 'w', 'end')];
  assert.throws(() => planCommand(run, plan(add('X'), { type: 'connect', source: '$1', target: 's' }, add('Y')), ids), refused('invalid', 2));
  const loose = planCommand(run, plan(add('X')), ids).warnings, joined = planCommand(run, plan(add('X'), { type: 'connect', source: 'w', target: '$1' }, { type: 'connect', source: '$1', target: 'end' }), ids).warnings;
  assert.ok(loose.some((said) => /들어오는 선이 없/.test(said)) && !joined.some((said) => /들어오는 선이 없|나가는 선이 없/.test(said)), joined.join());
});

test('단일 명령은 묶지 않은 때와 똑같다', () => {
  const doc = board();
  for (const edit of [add('X', 'a'), insert('X', 'e1', 'a', 'b'), { type: 'rename', id: 'a', title: 'z' }, { type: 'connect', source: 'b', target: 'c' }] as AtomicEdit[]) {
    const alone = planEdit(doc, edit, ids[0]);
    assert.deepEqual(planCommand(doc, edit, ids), alone);
    const [one, other] = [alone.ops, planCommand(doc, plan(edit), ids).ops].map((ops) => applyOps(doc, ops));
    assert.deepEqual(other, one);
  }
});

test('무작위 묶음도 한 단계씩 적용한 것과 같은 보드가 된다', () => {
  let seed = 7, made = 0;
  const random = (most: number) => { seed = seed * 16807 % 2147483647; return seed % most; };
  for (let round = 0; round < 400; round++) {
    const doc = board(), steps: AtomicEdit[] = [], own = ids.map(() => ({ node: newId(), edge: newId('e') })), so: MadeSteps = { fresh: new Set(), held: new Set() };
    let now = doc;
    for (let i = 0; i < 1 + random(5); i++) {
      const call = (id: string, slot: 'node' | 'edge') => { const at = own.findIndex((one) => one[slot] === id); return at < 0 ? id : '$' + (at + 1); };
      const pick = () => now.nodes[random(now.nodes.length)].id, edge = now.edges[random(now.edges.length)], one = pick(), other = pick();
      const real = [add('t' + i, one), insert('t' + i, edge.id, edge.source, edge.target), { type: 'rename', id: one, title: 'r' + i }, { type: 'connect', source: one, target: other }, add('t' + i)][random(5)] as SubmarineContextEdit;
      try { now = applyOps(now, planEdit(now, real, own[steps.length], [], so).ops); } catch { continue; }
      remember(so, real, own[steps.length].node);
      steps.push(real.type === 'add' ? { ...real, ...(real.after && { after: call(real.after, 'node') }) } : real.type === 'rename' ? { ...real, id: call(real.id, 'node') } :
        { ...real, source: call(real.source, 'node'), target: call(real.target, 'node'), ...(real.type === 'insert' && { edge: call(real.edge, 'edge') }) });
    }
    if (!steps.length) continue;
    made++;
    const after = applyOps(doc, planCommand(doc, parseAgentCommand(plan(...steps)) as AgentPlan, own).ops), sorted = (one: FlowDoc) => [one.nodes, one.edges].map((list) => [...list].sort((a, b) => a.id.localeCompare(b.id)));
    assert.deepEqual(sorted(after), sorted(now), JSON.stringify(steps));
  }
  assert.ok(made > 300);
});
