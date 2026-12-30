import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyOps, normalizeNode, type AgentCommand, type AgentProposal, type BoardEdit, type FlowDoc, type FlowEdge, type FlowNode, type Op } from '@aflow/core';
import { Refusal, Submarine } from './agent-gate.ts';
import { Editing } from './editing.ts';
import { Store } from './store.ts';

/** The one edit language of the models: shown, saved, taken back and applied again, whatever it took away. */
const node = (id: string, x: number, y = 0, more: Partial<FlowNode> = {}) => normalizeNode({ id, kind: 'draft', title: id.toUpperCase(), x, y, pinned: true, ...more });
const line = (id: string, more: Partial<FlowEdge> = {}): FlowEdge => ({ id, source: id.split('>')[0], target: id.split('>')[1], label: '', ...more });
const board = (nodes: FlowNode[], edges: FlowEdge[], more: Partial<FlowDoc['flow']> = {}): FlowDoc => ({ flow: { id: 'f', title: '주문', layout: 'LR', rev: 0, created_at: '', updated_at: '', mode: 'concept', arrange: 'free', ...more }, nodes, edges });
const row = () => board([node('a', 0), node('b', 262, 0, { body: '적어 둔 글', color: '#abc', parent: 'a' }), node('c', 524, 0, { parent: 'b', order: 2 }), node('d', 786, 0, { parent: 'c' })], [line('a>b', { label: '예', description: '왜', bend: { x: 5, y: 9, mid: true } }), line('b>c', { style: { color: '#f00' } }), line('c>d')]);

const add = (i: number, title: string): BoardEdit => ({ op: 'node.add', node: { id: '$' + i, kind: 'draft', title } });
const link = (i: number, source: string, target: string): BoardEdit => ({ op: 'edge.add', edge: { id: '$' + i, source, target } });
const cut = (id: string): BoardEdit => ({ op: 'edge.delete', id }), drop = (id: string): BoardEdit => ({ op: 'node.delete', id });
const edit = (...ops: BoardEdit[]): AgentCommand => ({ type: 'edit', ops });

function gate(start: FlowDoc) {
  const store = new Store(':memory:'), editing = new Editing(store, Date.now, () => {}), submarine = new Submarine(store, editing, Date.now);
  store.saveDoc(start);
  const { session_id, epoch } = submarine.start('f', { window_id: 'w' }), read = () => editing.doc('f');
  let requests = 0;
  const propose = (command: AgentCommand, base_rev = read().flow.rev) => submarine.propose('f', { session_id, epoch, request_id: String(++requests), base_rev, command });
  const confirm = ({ proposal_id, digest }: AgentProposal) => submarine.confirm('f', { session_id, epoch, proposal_id, digest });
  return { store, editing, read, propose, confirm, save: (command: AgentCommand) => confirm(propose(command)), person: (...ops: Op[]) => store.transaction(() => editing.applyAndSave('f', ops, '나', '')) };
}
/** The board without the order in which it was put together. */
const look = ({ flow: { layout, arrange }, nodes, edges }: FlowDoc) => ({ layout, arrange, nodes: [...nodes].sort((a, b) => a.id < b.id ? -1 : 1), edges: [...edges].sort((a, b) => a.id < b.id ? -1 : 1) });
const refuses = (code: string, why: RegExp) => (error: unknown) => error instanceof Refusal && error.code === code && why.test(error.message);
/** There and back again, twice. */
function round(doc: FlowDoc, command: AgentCommand) {
  const f = gate(doc), before = look(f.read()), shown = f.propose(command), wanted = look(applyOps(f.read(), shown.ops));
  assert.deepEqual(look(f.read()), before, '확정 전에는 저장하지 않는다');
  f.confirm(shown);
  assert.deepEqual(look(f.read()), wanted);
  assert.notDeepEqual(wanted, before);
  for (let i = 0; i < 2; i++) {
    const back = f.propose({ type: 'undo' });
    assert.deepEqual(back.warnings, []);
    f.confirm(back);
    assert.deepEqual(look(f.read()), before, 'undo ' + JSON.stringify(command));
    f.save({ type: 'redo' });
    assert.deepEqual(look(f.read()), wanted, 'redo ' + JSON.stringify(command));
  }
  return { f, shown };
}

test('지우기, 옮기기, 끊기는 갈래와 합류와 본문이 있어도 되돌리면 처음 그대로, 다시 하면 저장한 그대로다', () => {
  const both = () => board([node('a', 0, 80), node('b', 262, 0, { body: '글' }), node('c', 262, 160, { kind: 'agent', agent: 'codex', body: '할 일', skills: ['s'], timeout_s: 30 }), node('d', 524, 80, { join: 'all' }), node('n', 0, 400, { kind: 'note', answer: '적은 답' })], [line('a>b', { label: '예' }), line('a>c'), line('b>d', { type: 't', description: '설명' }), line('c>d', { bend: { x: 1, y: 2 } })],
    { edge_types: [{ id: 't', name: '참고', description: '', style: {}, exec: false }] });
  for (const ops of [[drop('b')], [drop('b'), link(2, 'a', 'c')], [drop('b'), drop('c'), link(3, 'a', 'd')], [drop('d')], [cut('b>c')], [cut('a>b'), cut('b>c'), link(3, 'a', 'c'), link(4, 'd', 'b')], [drop('b'), add(2, '새'), link(3, 'a', '$2'), link(4, '$2', 'c')], [drop('a'), drop('b'), drop('c'), drop('d')],
    [add(1, '확인'), cut('a>b'), link(3, 'a', '$1'), link(4, '$1', 'b'), { op: 'node.update', id: 'c', set: { title: '씨', body: '새 글' } }, { op: 'edge.update', id: 'c>d', set: { label: '좋음', description: '뜻' } }, { op: 'arrange', layout: 'TB' }]] as BoardEdit[][]) round(row(), edit(...ops));
  for (const ops of [[drop('b')], [drop('c')], [drop('a')], [drop('d'), link(2, 'c', 'n')], [drop('n'), cut('a>c')]] as BoardEdit[][]) round(both(), edit(...ops));
});

test('그룹, 포트, 근거처럼 다른 노드에 남은 흔적까지 되돌린다', () => {
  const doc = () => board([node('g', 262, 40, { kind: 'group', w: 640, h: 300 }), node('in', 100, 90, { group: 'g', parent: 'a' }), node('sub', 300, 90, { kind: 'group', group: 'g', w: 300, h: 200 }), node('deep', 90, 80, { group: 'sub' }), node('a', 0), node('x', 0, 500, { parent: 'a', body: '글' }), node('y', 0, 650, { parent: 'x' }),
    node('u', 0, 800, { basis: ['x', 'a'], inputs: [{ id: 'p', label: '담당', assignee: 'x', reference: 'a' }], outputs: [{ id: 'o', label: '결과', candidate: 'x' }] })], [line('a>x', { when: 'y' }), line('x>u', { target_port: 'p' })]);
  for (const ops of [[drop('x')], [drop('x'), link(2, 'a', 'u')], [drop('g')], [drop('sub')], [drop('g'), drop('sub')], [drop('in'), drop('g'), drop('x')]] as BoardEdit[][]) round(doc(), edit(...ops));
});

test('카드에는 지운다는 까닭과 주의가 있고, 실행 설정이 있는 노드도 지웠다가 되살린다', () => {
  const doc = row();
  Object.assign(doc.nodes[1], { kind: 'task', run: ['echo', 'x'], effects: 'external' });
  const { shown } = round(doc, edit(drop('b'), link(2, 'a', 'c')));
  assert.ok(shown.reasons.includes('C2') && shown.reasons.includes('C1'));
  assert.ok(shown.warnings.some((one) => /실행 설정/.test(one)) && shown.warnings.some((one) => /설명이 적힌/.test(one)));
});

test('지운 노드와 선에 달린 주석은 되돌리면 살아난다', () => {
  const f = gate(row()), notes = () => f.store.threads('f').map(({ status }) => status);
  for (const [target_type, target_id] of [['node', 'b'], ['edge', 'b>c']]) f.editing.createThread('f', '나', { target_type, target_id, body: '확인' });
  f.save(edit(drop('b')));
  assert.deepEqual(notes(), ['orphaned', 'orphaned']);
  f.save({ type: 'undo' });
  assert.deepEqual(notes(), ['open', 'open']);
});

test('지우거나 나누는 곳에 달린 주석은 몇 개인지 알리고, 미리보기 뒤에 달린 것이 있으면 저장하지 않는다', () => {
  const note = (f: ReturnType<typeof gate>, target_type: string, target_id: string) => f.editing.createThread('f', '나', { target_type, target_id, body: '확인' });
  const f = gate(row());
  note(f, 'node', 'b'); note(f, 'edge', 'b>c'); note(f, 'edge', 'c>d');
  const has = (ops: BoardEdit[], text: string) => assert.deepEqual(f.propose(edit(...ops)).warnings.filter((one) => /주석/.test(one)), text ? [text] : []);
  has([drop('b')], '함께 지워지는 주석이 2개 있습니다.');
  has([drop('b'), link(2, 'a', 'c')], '함께 지워지는 주석이 2개 있습니다.');
  has([cut('b>c')], '함께 지워지는 주석이 1개 있습니다.');
  has([add(1, '확인'), cut('c>d'), link(3, 'c', '$1'), link(4, '$1', 'd')], '선에 단 주석은 앞쪽 선에 남습니다.');
  has([{ op: 'node.update', id: 'b', set: { title: '새' } }], '');
  has([cut('a>b')], '');
  const seen = f.propose(edit(drop('b')));
  f.confirm(seen);
  assert.deepEqual(f.propose({ type: 'undo' }).warnings, []);

  for (const [ops, type, id] of [[[drop('b')], 'node', 'b'], [[drop('b')], 'edge', 'a>b'], [[cut('b>c')], 'edge', 'b>c'], [[add(1, '확인'), cut('c>d'), link(3, 'c', '$1'), link(4, '$1', 'd')], 'edge', 'c>d']] as [BoardEdit[], string, string][]) {
    const g = gate(row()), shown = g.propose(edit(...ops)), before = look(g.read());
    note(g, type, id);
    assert.throws(() => g.confirm(shown), refuses('conflict', /주석이 달렸습니다/), id);
    assert.deepEqual(look(g.read()), before);
    g.save(edit(...ops));
  }
  // A comment on something else is no reason to ask again. An answer to one that is lost is.
  const g = gate(row()), thread = note(g, 'node', 'b'), shown = g.propose(edit(drop('b')));
  note(g, 'node', 'd');
  g.confirm(shown);
  const h = gate(row()), asked = note(h, 'node', 'b'), first = h.propose(edit(drop('b')));
  h.store.saveThread({ ...asked, messages: [...asked.messages, { ...asked.messages[0], id: 'm2', body: '답' }] });
  assert.throws(() => h.confirm(first), refuses('conflict', /주석이 달렸습니다/));
  assert.ok(thread.id);
});

test('미리보기 뒤에 지울 노드나 고칠 선이 바뀌면 저장하지 않는다', () => {
  for (const change of [{ op: 'node.update', id: 'b', set: { body: '새로 쓴 글' } }, { op: 'node.update', id: 'b', set: { color: '#000' } }, { op: 'edge.add', edge: { id: 'new', source: 'b', target: 'd' } }, { op: 'node.delete', id: 'b' }] as Op[]) {
    const f = gate(row()), shown = f.propose(edit(drop('b')));
    f.person(change);
    assert.throws(() => f.confirm(shown), (error) => error instanceof Refusal && error.code === 'conflict', JSON.stringify(change));
  }
  const f = gate(row()), shown = f.propose(edit({ op: 'edge.update', id: 'b>c', set: { label: '예' } }));
  f.person({ op: 'edge.update', id: 'b>c', set: { label: '아니요' } });
  assert.throws(() => f.confirm(shown), refuses('conflict', /선이 바뀌었습니다/));
  const text = gate(row()), written = text.propose(edit({ op: 'node.update', id: 'b', set: { body: '모델 글' } }));
  text.person({ op: 'node.update', id: 'b', set: { body: '사람 글' } });
  assert.throws(() => text.confirm(written), refuses('conflict', /노드가 바뀌었습니다/));
});

test('되돌리기와 다시 하기는 사람이 손댄 것을 덮지 않는다', () => {
  const f = gate(row());
  f.save(edit(drop('b'), link(2, 'a', 'c')));
  f.person({ op: 'edge.update', id: 'a>b', set: { target: 'd' } });
  assert.throws(() => f.propose({ type: 'undo' }), refuses('undo_blocked', /그대로 두었습니다/));

  // What the edit did not touch is the person's, and stays as it is.
  const beside = gate(row());
  beside.save(edit(drop('b'), link(2, 'a', 'c')));
  beside.person({ op: 'edge.update', id: 'a>b', set: { label: '바꿈' } });
  beside.save({ type: 'undo' });
  assert.deepEqual([beside.read().nodes.length, beside.read().edges.find(({ id }) => id === 'a>b')!.label], [4, '바꿈']);

  const gone = gate(row());
  gone.save(edit(cut('b>c')));
  gone.person({ op: 'node.delete', id: 'c' });
  assert.throws(() => gone.propose({ type: 'undo' }), refuses('undo_blocked', /이제 없습니다/));

  for (const [change, why] of [[{ op: 'node.update', id: 'b', set: { body: '더 씀' } }, /고친 내용/], [{ op: 'edge.add', edge: { id: 'new', source: 'b', target: 'd' } }, /이은 선/], [{ op: 'node.delete', id: 'b' }, /이미 없습니다/], [{ op: 'edge.update', id: 'b>c', set: { label: '바꿈' } }, /고친 선/]] as [Op, RegExp][]) {
    const again = gate(row());
    again.save(edit(drop('b')));
    again.save({ type: 'undo' });
    again.person(change);
    assert.throws(() => again.propose({ type: 'redo' }), refuses('undo_blocked', why), JSON.stringify(change));
  }
});

test('빈자리에 다른 것이 놓였으면 되살린 노드는 겹치지 않는 자리로 온다', () => {
  const f = gate(row());
  f.save(edit(drop('d')));
  f.person({ op: 'node.add', node: { id: 'z', title: '새로 놓음', x: 786, y: 0, pinned: true } });
  f.save({ type: 'undo' });
  const [d, z] = ['d', 'z'].map((id) => f.read().nodes.find((one) => one.id === id)!);
  assert.ok(Math.abs(d.y - z.y) > 40 || Math.abs(d.x - z.x) > 180, JSON.stringify([d, z]));
  const moved = gate(row());
  moved.save(edit(drop('b'), link(2, 'a', 'c')));
  moved.person({ op: 'node.update', id: 'c', set: { x: 3000 } });
  const back = moved.propose({ type: 'undo' });
  assert.match(back.warnings.join(), /지금 그대로/);
  moved.confirm(back);
  assert.deepEqual([moved.read().nodes.length, moved.read().edges.length, moved.read().nodes.find(({ id }) => id === 'c')!.x], [4, 3, 3000]);
});

test('되돌리기는 사람이 다시 굽힌 선을 펴지 않고, 그사이 바뀐 것이 없으면 겹쳐 두었던 노드도 제자리로 돌린다', () => {
  for (const ops of [[drop('b'), link(2, 'a', 'c')], [add(1, '확인'), cut('a>b'), link(3, 'a', '$1'), link(4, '$1', 'b')]] as BoardEdit[][]) {
    const f = gate(row());
    f.save(edit(...ops));
    f.person({ op: 'edge.update', id: 'a>b', set: { bend: { x: 91, y: 92 } } });
    f.save({ type: 'undo' });
    assert.deepEqual(f.read().edges.find(({ id }) => id === 'a>b')!.bend, { x: 91, y: 92 });
    assert.equal(f.read().edges.find(({ id }) => id === 'a>b')!.target, 'b');
  }
  // They lay on one another before, as the person had put them.
  const piled = () => board([node('a', 0), node('p', 300, 20), node('q', 320, 40)], []);
  round(piled(), edit(drop('p')));
  const f = gate(piled());
  f.save(edit(drop('p')));
  f.person({ op: 'node.add', node: { id: 'z', title: '새로 놓음', x: 300, y: 20, pinned: true } });
  const back = f.propose({ type: 'undo' });
  assert.deepEqual(back.warnings, ['원래 자리에 다른 것이 있어 옆에 되살립니다.']);
});

test('다시 적용이 사람이 굽힌 선을 지우면 그렇다고 알리고, 굽힌 적이 없으면 알리지 않는다', () => {
  for (const bent of [true, false]) {
    const f = gate(row());
    f.save(edit(drop('b'), link(2, 'a', 'c')));
    f.save({ type: 'undo' });
    if (bent) f.person({ op: 'edge.update', id: 'b>c', set: { bend: { x: 91, y: 92 } } });
    const again = f.propose({ type: 'redo' });
    assert.deepEqual(again.warnings, bent ? ['직접 굽힌 선의 모양이 사라집니다.'] : []);
    f.confirm(again);
    assert.equal(f.read().edges.some(({ id }) => id === 'b>c'), false);
  }
});

test('예전 형식으로 저장한 영수증도 되돌리고 다시 한다', () => {
  const f = gate(row()), before = look(f.read());
  f.save({ type: 'insert', edge: 'c>d', source: 'c', target: 'd', kind: 'draft', title: '확인' });
  const after = look(f.read()), [saved] = f.store.agents.saved('f'), { nodes, edges, changes, lines } = saved.trace!;
  // As it was written before anything could be taken away: just these, and only what the ops named.
  f.store.agents.save({ ...saved, trace: { nodes, edges, changes, lines } });
  assert.ok(!('gone' in saved.trace!));
  f.save({ type: 'undo' });
  assert.deepEqual(look(f.read()), before);
  f.save({ type: 'redo' });
  assert.deepEqual(look(f.read()), after);
});

test('무작위 보드에서도 되돌리면 처음 그대로다', () => {
  let seed = 7;
  const random = (most: number) => { seed = seed * 48271 % 2147483647; return seed % most; };
  for (let i = 0; i < 60; i++) {
    const names = ['a', 'b', 'c', 'd', 'e', 'h'], nodes = names.map((id, n) => node(id, n * 262, random(3) * 140, { order: n, ...(n && random(2) && { parent: names[random(n)] }), body: random(2) ? '글 ' + id : '' }));
    const pairs = new Set(Array.from({ length: 7 }, () => { const from = random(5); return names[from] + '>' + names[from + 1 + random(5 - from)]; }));
    const doc = board(nodes, [...pairs].map((id) => line(id, { label: random(2) ? '말' : '' }))), gone = names[random(6)], ops: BoardEdit[] = [drop(gone)];
    const [into] = doc.edges.filter(({ target }) => target === gone), [out] = doc.edges.filter(({ source }) => source === gone);
    if (into && out && !pairs.has(into.source + '>' + out.target)) ops.push(link(2, into.source, out.target));
    round(doc, edit(...ops));
  }
});
