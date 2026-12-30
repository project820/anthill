import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AlreadyArranged, CommandError, applyOps, gradeOps, mapIds, normalizeNode, parseAgentCommand, parseSubmarineContextReply, planCommand, type AgentPlan, type AtomicEdit, type FlowDoc, type FlowNode, type StepIds } from './index.ts';

const node = (id: string, x: number, y: number, more: Partial<FlowNode> = {}) => normalizeNode({ id, kind: 'draft', title: id, x, y, ...more });
/** Two flows, both of them crooked. */
const board = (): FlowDoc => ({ flow: { id: 'f', title: '', layout: 'LR', rev: 1, created_at: '', updated_at: '', mode: 'concept', arrange: 'free' },
  nodes: [node('a', 0, 0), node('b', 300, 170, { order: 1 }), node('c', 610, 20, { order: 2 }), node('p', 0, 900, { order: 3 }), node('q', 400, 1000, { order: 4 })],
  edges: ['a>b', 'b>c', 'p>q'].map((id) => ({ id, source: id[0], target: id[2], label: '' })) });
const ids: StepIds[] = [1, 2, 3, 4, 5].map((n) => ({ node: 'n' + n, edge: 'k' + n }));
const plan = (...steps: AtomicEdit[]): AgentPlan => ({ type: 'plan', steps });
const spots = (doc: FlowDoc) => Object.fromEntries(doc.nodes.map(({ id, x, y }) => [id, [x, y]]));
const invalid = (error: unknown) => error instanceof CommandError && error.code === 'invalid';

test('정렬 명령은 노드 목록과 방향만 받고, 묶음에서는 앞 단계가 만든 노드도 부른다', () => {
  for (const good of [{ type: 'arrange' }, { type: 'arrange', nodes: ['a'] }, { type: 'arrange', layout: 'TB' }, { type: 'arrange', nodes: ['a', 'b'], layout: 'LR' }]) assert.deepEqual(parseAgentCommand(good), good);
  for (const bad of [{ nodes: [] }, { nodes: 'a' }, { nodes: ['a', 1] }, { nodes: [' '] }, { layout: 'RL' }, { layout: null }, { all: true }]) assert.throws(() => parseAgentCommand({ type: 'arrange', ...bad }), invalid, JSON.stringify(bad));
  assert.ok(parseAgentCommand(plan({ type: 'add', kind: 'draft', title: 'X' }, { type: 'arrange', nodes: ['$1'] })));
  assert.throws(() => parseAgentCommand(plan({ type: 'arrange' }, { type: 'arrange', nodes: ['$1'] })), invalid);
  assert.deepEqual(mapIds({ type: 'arrange', nodes: ['a', '$1'], layout: 'TB' }, (id) => id + '!'), { type: 'arrange', nodes: ['a!', '$1!'], layout: 'TB' });
  assert.deepEqual(mapIds({ type: 'arrange' }, (id) => id + '!'), { type: 'arrange' });
});

test('보드 전체, 말한 흐름만, 방향 전환을 저마다 정리하고 짧게 말한다', () => {
  const doc = board(), all = planCommand(doc, { type: 'arrange' }, ids), after = applyOps(doc, all.ops);
  assert.deepEqual([all.summary, all.whole, all.targets], ['보드 전체를 가지런히 정리', true, { nodes: [], edges: [] }]);
  assert.deepEqual([after.nodes[0].y, after.nodes[1].y, after.nodes[2].y], [0, 0, 0]);
  assert.equal(after.nodes[3].y, after.nodes[4].y);
  assert.equal(new Set(all.ops.map((op) => 'id' in op ? op.id : op.op)).size, all.ops.length, '항목마다 한 번만 고친다');
  const one = planCommand(doc, { type: 'arrange', nodes: ['q'] }, ids), kept = spots(applyOps(doc, one.ops));
  assert.deepEqual([one.summary, one.whole, one.targets.nodes], ['q 쪽 흐름을 가지런히 정리', undefined, ['q']]);
  assert.deepEqual([kept.a, kept.b, kept.c, kept.q[1] === kept.p[1]], [[0, 0], [300, 170], [610, 20], true]);
  const turned = planCommand(doc, { type: 'arrange', nodes: ['q'], layout: 'TB' }, ids), down = applyOps(doc, turned.ops);
  assert.deepEqual([turned.summary, turned.whole, down.flow.layout, down.nodes[0].y < down.nodes[1].y], ['보드를 세로로 바꿔 정리', true, 'TB', true]);
  assert.notEqual(gradeOps(doc, turned.ops).tier, 'T4');
  assert.equal(planCommand(down, { type: 'arrange', layout: 'LR' }, ids).summary, '보드를 가로로 바꿔 정리');
  for (const set of [{ layout: 'TB', theme: 'x' }, { title: 'x' }, { mode: 'concept' }] as object[]) assert.equal(gradeOps(doc, [{ op: 'flow.update', set }]).tier, 'T4');
  assert.throws(() => planCommand(doc, { type: 'arrange', nodes: ['gone'] }, ids), (error) => error instanceof CommandError && error.code === 'conflict');
});

test('바뀔 것이 없으면 이미 가지런하다고 알리고, 묶음에서는 나머지만 한다', () => {
  const doc = board(), tidy = applyOps(doc, planCommand(doc, { type: 'arrange' }, ids).ops), already = (error: unknown) => error instanceof AlreadyArranged && /가지런/.test(error.message);
  assert.throws(() => planCommand(tidy, { type: 'arrange' }, ids), already);
  assert.throws(() => planCommand(tidy, { type: 'arrange', layout: 'LR' }, ids), already);
  assert.throws(() => planCommand(tidy, plan({ type: 'arrange' }, { type: 'arrange', nodes: ['a'] }), ids), already);
  const both = planCommand(tidy, plan({ type: 'rename', id: 'a', title: '가' }, { type: 'arrange' }), ids);
  assert.deepEqual(both.ops, [{ op: 'node.update', id: 'a', set: { title: '가' } }]);
});

test('묶으면 어디에 적었든 정렬은 마지막에 하고, 단계의 번호와 순서는 말한 그대로다', () => {
  const doc = board(), insert = (edge: string): AtomicEdit => ({ type: 'insert', edge, source: 'a', target: 'b', kind: 'draft', title: 'X' });
  const first = planCommand(doc, plan({ type: 'arrange' }, insert('a>b'), { type: 'add', kind: 'draft', title: 'Y', after: '$2' }), ids), after = applyOps(doc, first.ops);
  assert.deepEqual(first.steps!.map(({ type, node }) => [type, node]), [['arrange', undefined], ['insert', 'n2'], ['add', 'n3']]);
  assert.deepEqual([first.whole, after.edges.some(({ source, target }) => source === 'n2' && target === 'n3')], [true, true]);
  // Tidied afterwards means that tidying again finds nothing.
  assert.throws(() => planCommand(after, { type: 'arrange' }, ids), AlreadyArranged);
  const last = planCommand(doc, plan(insert('a>b'), { type: 'add', kind: 'draft', title: 'Y', after: '$1' }, { type: 'arrange' }), [ids[1], ids[2], ids[0]]);
  assert.deepEqual(spots(applyOps(doc, last.ops)), spots(after));
  // A plan tells which of its steps cannot be done by the number it was said with.
  assert.throws(() => planCommand(doc, plan({ type: 'arrange' }, { type: 'rename', id: 'gone', title: 'x' }), ids), (error) => error instanceof CommandError && error.step === 2);
});

test('접힌 곳이나 보이지 않는 값만 달라지는 것은 바뀔 것이 아니다', () => {
  const doc = board(), tidy = applyOps(doc, planCommand(doc, { type: 'arrange' }, ids).ops);
  assert.throws(() => planCommand({ ...tidy, nodes: tidy.nodes.map((one) => ({ ...one, pinned: true })) }, { type: 'arrange' }, ids), AlreadyArranged);
});

test('예전 형식의 그룹 보드는 말로 정리하지 않고, 대화 모델의 옛 경로는 정렬을 제안하지 못한다', () => {
  const old = board();
  delete old.flow.arrange;
  old.nodes.push(node('g', 0, 0, { kind: 'group' }));
  assert.throws(() => planCommand(old, { type: 'arrange' }, ids), (error) => invalid(error) && !(error instanceof AlreadyArranged));
  const reply = (command: object) => ({ kind: 'propose', text: '정리합니다', focus: [], command });
  for (const command of [{ type: 'arrange' }, plan({ type: 'rename', id: 'a', title: '가' }, { type: 'arrange' })]) assert.throws(() => parseSubmarineContextReply(reply(command)), invalid);
});
