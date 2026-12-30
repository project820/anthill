import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeNode, type AgentProposal, type FlowDoc, type Op } from '@aflow/core';
import { cardOf } from './submarineSession.ts';
import { changesOf, namesAfter, textsOf, waysOf } from './submarineSteps.ts';

const lines: Record<string, { source: string; target: string }> = { e1: { source: 'a', target: 'b' }, e2: { source: 'b', target: 'c' } };
const line = (id: string) => lines[id];
const add = (id: string, title = id): Op => ({ op: 'node.add', node: { id, title, kind: 'draft' } }) as Op;
const join = (id: string, source: string, target: string): Op => ({ op: 'edge.add', edge: { id, source, target } }) as Op;
const turn = (id: string, target: string): Op => ({ op: 'edge.update', id, set: { target } }) as Op;

test('two nodes in one line make one way that ends where the line ended', () => {
  // Written step by step, and written as the difference of the two boards.
  assert.deepEqual(waysOf([add('x'), turn('e1', 'x'), join('n1', 'x', 'b'), add('y'), turn('n1', 'y'), join('n2', 'y', 'b')], line), [['a', 'x', 'y', 'b']]);
  assert.deepEqual(waysOf([add('x'), add('y'), turn('e1', 'x'), join('n1', 'x', 'y'), join('n2', 'y', 'b')], line), [['a', 'x', 'y', 'b']]);
});
test('ways that part, meet, stand apart or go round are all told', () => {
  assert.deepEqual(waysOf([join('n1', 'a', 'x'), join('n2', 'x', 'y'), join('n3', 'x', 'z')], line), [['a', 'x'], ['x', 'y'], ['x', 'z']]);
  assert.deepEqual(waysOf([join('n1', 'a', 'x'), join('n2', 'c', 'x'), join('n3', 'x', 'z')], line), [['a', 'x'], ['c', 'x'], ['x', 'z']]);
  assert.deepEqual(waysOf([join('n1', 'a', 'x'), join('n2', 'c', 'y')], line), [['a', 'x'], ['c', 'y']]);
  assert.deepEqual(waysOf([join('n1', 'p', 'q'), join('n2', 'q', 'p')], line), [['p', 'q', 'p']]);
  assert.deepEqual(waysOf([{ op: 'node.update', id: 'a', set: { title: 'A' } } as Op, { op: 'edge.update', id: 'e1', set: { label: '당일' } } as Op], line), [], 'no line leads elsewhere');
});
test('every line that changes is in some way, whatever the board', () => {
  let seed = 7; const pick = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let round = 0; round < 300; round++) {
    const ops = Array.from({ length: 1 + pick(8) }, (_, i) => join('n' + i, 'k' + pick(5), 'k' + pick(5)));
    const told = waysOf(ops, line).flatMap((way) => way.slice(1).map((id, i) => way[i] + '>' + id)).sort();
    assert.deepEqual(told, ops.map((op) => op.op === 'edge.add' ? op.edge.source + '>' + op.edge.target : '').sort());
  }
});
test('names are the ones after saving, and the count names each kind of change once', () => {
  const ops = [add('x', '입금 확인'), { op: 'node.update', id: 'x', set: { title: '예약금 확인' } }, { op: 'node.update', id: 'c', set: { displayTitle: '픽업 안내', x: 3 } }, { op: 'node.update', id: 'b', set: { x: 9 } }, turn('e1', 'x'), join('n1', 'x', 'b')] as Op[];
  const name = namesAfter(ops, (id) => id.toUpperCase());
  assert.deepEqual(['a', 'x', 'c'].map(name), ['A', '예약금 확인', '픽업 안내']);
  assert.equal(changesOf(ops), '새 노드 1 · 새 연결 1 · 바뀌는 연결 1 · 바뀌는 이름 1');
});

test('the card shows how a text changes, with a little of what stays around it, and counts what goes', () => {
  const doc = { nodes: [{ id: 'a', title: 'A', body: '재료를 센다.\n모자라면 오전에 주문한다. ' + '끝'.repeat(60) }, { id: 'b', title: 'B', body: '' }], edges: [{ id: 'e1', source: 'a', target: 'b', label: '', description: '확인한 뒤' }] } as unknown as FlowDoc;
  const ops = [{ op: 'node.update', id: 'a', set: { body: doc.nodes[0].body.replace('오전에', '오후에') } }, { op: 'node.update', id: 'b', set: { body: '새 글' } }, { op: 'edge.update', id: 'e1', set: { description: null } }, { op: 'node.add', node: { id: 'x', title: 'X', body: '처음 글' } }] as unknown as Op[];
  assert.deepEqual(textsOf(ops, doc, (id) => id.toUpperCase()), [
    { name: 'A의 본문', lead: '재료를 센다.\n모자라면 ', was: '오전에', now: '오후에', tail: ' 주문한다. ' + '끝'.repeat(33) + '…' },
    { name: 'B의 본문', lead: '', was: '', now: '새 글', tail: '' },
    { name: 'A → B 선의 설명', lead: '', was: '확인한 뒤', now: '', tail: '' }, { name: 'X의 본문', lead: '', was: '', now: '처음 글', tail: '' }]);
  // Whatever changes, both texts can be put together again from the parts.
  let seed = 3; const pick = (n: number) => (seed = (seed * 48271) % 2147483647) % n, words = () => Array.from({ length: pick(7) }, () => ['가', '나 ', '다라', ' ', '마'][pick(5)]).join('');
  for (let i = 0; i < 500; i++) {
    const before = words(), after = words(), [{ lead, was, now, tail }] = textsOf([{ op: 'node.update', id: 'a', set: { body: after } }], { nodes: [{ id: 'a', body: before }], edges: [] } as unknown as FlowDoc, String);
    assert.deepEqual([lead + was + tail, lead + now + tail], [before, after]);
  }
  assert.equal(changesOf([...ops, { op: 'node.delete', id: 'b' }, { op: 'edge.delete', id: 'e2' }]), '새 노드 1 · 바뀌는 본문 2 · 바뀌는 선의 글 1 · 지우는 노드 1 · 끊는 연결 1');
});

test('the card warns of a run only where something can be run', () => {
  const node = (id: string, kind = 'draft') => normalizeNode({ id, title: id, kind: kind as 'draft' });
  const board = (...nodes: ReturnType<typeof node>[]): FlowDoc => ({ flow: { id: 'f', title: '', layout: 'LR', rev: 1, created_at: '', updated_at: '', mode: 'concept', arrange: 'free' }, nodes, edges: [] });
  const proposal = (ops: Op[] = [{ op: 'node.update', id: 'a', set: { title: 'b' } }]): AgentProposal => ({ proposal_id: 'p', digest: 'd', tier: 'T2', reasons: ['C1', 'C2'], summary: '', warnings: ['주의'], ops, targets: { nodes: [], edges: [] }, base_rev: 1 });
  const lines = (stored?: FlowDoc, ops?: Op[]) => cardOf(proposal(ops), 't', new Map(), String, stored).lines, runs = '실행할 때 하는 일이 달라집니다.', goes = '보드에서 지워지는 것이 있습니다.';
  assert.deepEqual(lines(board(node('a'), node('m', 'note'))), [goes, '주의']);
  assert.deepEqual(lines(board(node('a'), node('w', 'agent'))), [runs, goes, '주의']);
  assert.deepEqual(lines(board(node('a')), [{ op: 'node.add', node: node('w', 'agent') }]), [runs, goes, '주의'], 'a step that comes back can be run again');
  assert.deepEqual(lines(), [runs, goes, '주의'], 'without the board nothing is left out');
});
