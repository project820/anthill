import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyOps, normalizeNode, readStored, tidy, type AgentCommand, type AgentProposal, type FlowDoc, type FlowNode, type Op } from '@aflow/core';
import { Refusal, Submarine } from './agent-gate.ts';
import { Editing } from './editing.ts';
import { Store } from './store.ts';

/** Evening a board out by voice: shown, saved, taken back and applied again. */
const node = (id: string, x: number, y: number, more: Partial<FlowNode> = {}) => normalizeNode({ id, kind: 'draft', title: id, x, y, ...more });
const board = (more: Partial<FlowDoc['flow']> = {}, nodes: FlowNode[] = []): FlowDoc => ({
  flow: { id: 'f', title: '주문', layout: 'LR', rev: 0, created_at: '', updated_at: '', mode: 'concept', arrange: 'free', ...more },
  nodes: [node('a', 0, 0), node('b', 300, 170, { order: 1, pinned: true }), node('c', 610, 20, { order: 2 }), node('d', 640, 40, { order: 3 }), ...nodes],
  edges: ['a>b', 'b>c', 'b>d'].map((id) => ({ id, source: id[0], target: id[2], label: '', ...(id === 'a>b' && { bend: { x: 30, y: 40 } }) })) });

function gate(start: FlowDoc) {
  const store = new Store(':memory:'), editing = new Editing(store, Date.now, () => {}), submarine = new Submarine(store, editing, Date.now);
  store.saveDoc(start);
  const { session_id, epoch } = submarine.start('f', { window_id: 'w' }), read = () => editing.doc('f');
  let requests = 0;
  const propose = (command: AgentCommand, layout?: object[]) => submarine.propose('f', { session_id, epoch, request_id: String(++requests), base_rev: read().flow.rev, command, ...(layout && { layout }) });
  const confirm = ({ proposal_id, digest }: AgentProposal) => submarine.confirm('f', { session_id, epoch, proposal_id, digest });
  return { read, propose, confirm, save: (command: AgentCommand) => confirm(propose(command)),
    person: (...ops: Op[]) => store.transaction(() => editing.applyAndSave('f', ops, '나', '')) };
}
const look = ({ flow: { layout, arrange }, nodes, edges }: FlowDoc) => ({ layout, arrange, nodes, edges });
const move = (id: string, set: Partial<FlowNode>): Op => ({ op: 'node.update', id, set });
const blocked = (error: unknown) => error instanceof Refusal && error.code === 'undo_blocked' && /그대로 두었습니다/.test(error.message);

test('정렬과 방향 전환은 보여 준 그대로 저장되고, 되돌리면 자리와 선까지 처음 그대로, 다시 하면 저장한 그대로다', () => {
  const group = [node('g', 0, 500, { kind: 'group', order: 9 }), node('in', 60, 90, { group: 'g', fixed: true }), node('out', 400, 200, { group: 'g', order: 1 })];
  for (const command of [{ type: 'arrange' }, { type: 'arrange', nodes: ['c'] }, { type: 'arrange', layout: 'TB' }, { type: 'plan', steps: [{ type: 'arrange', layout: 'TB' }, { type: 'insert', edge: 'a>b', source: 'a', target: 'b', kind: 'draft', title: '새 단계' }] }] as AgentCommand[]) {
    const f = gate(board({}, group)), before = look(f.read()), shown = f.propose(command);
    assert.notDeepEqual(look(applyOps(f.read(), shown.ops)), before);
    assert.deepEqual(look(f.read()), before, '확정 전에는 저장하지 않는다');
    const wanted = look(applyOps(f.read(), shown.ops));
    f.confirm(shown);
    const after = look(f.read());
    assert.deepEqual(after, wanted);
    const back = f.propose({ type: 'undo' });
    assert.deepEqual([back.whole, back.warnings], [shown.whole, []]);
    f.confirm(back);
    assert.deepEqual(look(f.read()), before, JSON.stringify(command));
    const again = f.propose({ type: 'redo' });
    assert.deepEqual([again.whole, again.warnings, again.targets], [shown.whole, [], shown.targets]);
    f.confirm(again);
    assert.deepEqual(look(f.read()), after);
    f.save({ type: 'undo' });
    assert.deepEqual(look(f.read()), before);
  }
});

test('정리한 뒤 손으로 바꾼 것이 있으면 정렬은 통째로 두고 까닭을 말하며, 상관없는 편집은 막지 않는다', () => {
  for (const change of [move('c', { x: 5000 }), move('d', { fixed: true }), { op: 'flow.update', set: { layout: 'LR' } } as Op]) {
    const f = gate(board());
    f.save({ type: 'arrange', layout: 'TB' });
    f.person(change);
    const now = look(f.read());
    assert.throws(() => f.propose({ type: 'undo' }), blocked, JSON.stringify(change));
    assert.deepEqual(look(f.read()), now);
  }
  const f = gate(board());
  f.save({ type: 'arrange' });
  f.person(move('a', { body: '직접 쓴 글' }));
  f.save({ type: 'undo' });
  assert.deepEqual(f.read().nodes.map(({ x, y, body }) => [x, y, body]), board().nodes.map(({ id, x, y }) => [x, y, id === 'a' ? '직접 쓴 글' : '']));
});

test('묶음을 되돌릴 때 자리를 되돌릴 수 없으면 방향과 자리는 두고 나머지만 되돌린다', () => {
  const f = gate(board());
  f.save({ type: 'plan', steps: [{ type: 'rename', id: 'a', title: '접수' }, { type: 'arrange', layout: 'TB' }] });
  f.person(move('c', { x: 5000 }));
  const now = f.read(), back = f.propose({ type: 'undo' });
  assert.match(back.warnings.join(), /지금 그대로 둡니다/);
  f.confirm(back);
  const after = f.read();
  assert.deepEqual([after.flow.layout, after.nodes[0].title], ['TB', 'a']);
  assert.deepEqual(after.nodes.map(({ x, y }) => [x, y]), now.nodes.map(({ x, y }) => [x, y]));
});

test('되돌린 뒤 보드가 달라졌으면 다시 하기는 지금 보드를 정리하고, 이미 가지런하면 그렇게 말한다', () => {
  const f = gate(board());
  f.save({ type: 'arrange' });
  f.save({ type: 'undo' });
  f.person(move('c', { x: 900, y: 600 }));
  f.save({ type: 'redo' });
  assert.deepEqual(tidy(f.read()).filter((op) => op.op === 'node.update' && 'x' in op.set), []);
  const tidied = gate(board());
  tidied.save({ type: 'arrange' });
  assert.throws(() => tidied.propose({ type: 'arrange' }), (error) => error instanceof Refusal && error.code === 'invalid' && /이미 가지런/.test(error.message));
});

test('미리보기 뒤에 다른 노드를 옮기면 그 정렬은 저장하지 않는다', () => {
  const f = gate(board()), shown = f.propose({ type: 'arrange' });
  f.person(move('d', { x: 100, y: 700, fixed: true }));
  assert.throws(() => f.confirm(shown), (error) => error instanceof Refusal && error.code === 'conflict');
});

test('스스로 배치되던 보드는 화면에 보이던 자리부터 정리하고, 되돌리면 그 자리로 돌아간다', () => {
  for (const sent of [true, false]) {
    const f = gate(board({ arrange: undefined })), { shown } = readStored(f.read()), layout = shown.nodes.map(({ id, x, y }) => ({ id, x, y }));
    const card = f.propose({ type: 'arrange', layout: 'TB' }, sent ? layout : undefined);
    f.confirm(card);
    assert.deepEqual([f.read().flow.layout, f.read().flow.arrange], ['TB', 'free']);
    f.save({ type: 'undo' });
    assert.deepEqual([f.read().flow.layout, f.read().nodes.map(({ id, x, y }) => ({ id, x, y }))], ['LR', layout], String(sent));
  }
});
