import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyOps, normalizeNode, planCommand, type AtomicEdit, type FlowDoc } from '@aflow/core';
import { previewDocument, readPlaces } from './diagram.ts';
import { settle, tidy } from './islands.ts';

const ids = [{ node: 'x', edge: 'ex' }];
/** A tree as the canvas lays it out, left to follow its branches or placed by hand. */
function board(seed: number): FlowDoc {
  const random = (most: number) => { seed = seed * 16807 % 2147483647; return seed % most; };
  const count = 4 + random(10), layout = random(2) ? 'LR' : 'TB', parents = Array.from({ length: count }, (_, i) => i ? random(i) : -1);
  const doc: FlowDoc = { flow: { id: 'f', title: '', layout, rev: 1, created_at: '', updated_at: '', mode: 'concept', arrange: 'free' },
    nodes: parents.map((parent, i) => normalizeNode({ id: 'n' + i, kind: 'draft', title: 'n' + i, order: i, parent: i ? 'n' + parent : null })),
    edges: parents.slice(1).map((parent, i) => ({ id: 'e' + i, source: 'n' + parent, target: 'n' + (i + 1), label: '' })) };
  const laid = applyOps(doc, tidy(doc));
  return random(2) ? laid : { ...laid, nodes: laid.nodes.map((node) => ({ ...node, pinned: true })) };
}

test('정돈된 보드의 어느 선에 끼워도 줄 위에 들어가고, 미리보기와 저장한 자리가 같다', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const doc = readPlaces(board(seed)).doc, main = doc.flow.layout === 'LR' ? 'x' : 'y', cross = main === 'x' ? 'y' : 'x';
    for (const line of doc.edges) {
      const command: AtomicEdit = { type: 'insert', edge: line.id, source: line.source, target: line.target, kind: 'draft', title: '새 단계' };
      const { ops } = planCommand(doc, command, ids), after = applyOps(doc, ops), at = new Map(after.nodes.map((node) => [node.id, node])), x = at.get('x')!;
      const [a, b] = [at.get(line.source)!, at.get(line.target)!];
      assert.ok(a[main] < x[main] && x[main] < b[main] && (x[cross] === a[cross] || x[cross] === b[cross]), seed + line.id);
      const spots = (one: FlowDoc) => one.nodes.map(({ id, x, y }) => [id, x, y]);
      assert.deepEqual(spots(previewDocument(doc, ops).doc), spots(after), seed + line.id);
      // Editing by hand afterwards finds nothing left to put right.
      assert.deepEqual(spots(applyOps(after, settle(readPlaces(after).doc, [{ op: 'node.update', id: 'n0', set: { body: '글' } }]))), spots(after));
    }
  }
});

test('자리 없이 저장된 보드에서는 화면이 새 노드까지 함께 놓는다', () => {
  const nodes = [['a', null], ['b', 'a'], ['c', 'b'], ['d', 'b']].map(([id, parent], order) => normalizeNode({ id: id!, kind: 'draft', title: id!, parent, order }));
  const doc: FlowDoc = { flow: { id: 'f', title: '', layout: 'LR', rev: 1, created_at: '', updated_at: '', mode: 'concept', arrange: 'free' }, nodes,
    edges: [['a', 'b'], ['b', 'c'], ['b', 'd']].map(([source, target]) => ({ id: source + target, source, target, label: '' })) };
  const shown = (command: AtomicEdit) => Object.fromEntries(previewDocument(doc, planCommand(doc, command, ids).ops).doc.nodes.map(({ id, x, y }) => [id, [x, y]]));
  assert.deepEqual(shown({ type: 'insert', edge: 'ab', source: 'a', target: 'b', kind: 'draft', title: '새 단계' }), { a: [0, 0], x: [248, 0], b: [496, 0], c: [744, -42], d: [744, 42] });
  const added = shown({ type: 'add', kind: 'draft', title: '새 단계', after: 'd' });
  assert.deepEqual([added.x[0] - added.d[0], added.x[1]], [248, added.d[1]]);
});
