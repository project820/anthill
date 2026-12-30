import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyOps, normalizeEdge, normalizeNode, type FlowDoc } from '@aflow/core';
import { basisEdit, basisUsage } from './basisUsage.ts';
import { baseSize } from './diagram.ts';

function board(): FlowDoc {
  return {
    flow: { id: 'basis-board', title: '검증 보드', rev: 1, layout: 'LR', created_at: '', updated_at: '' },
    nodes: [
      normalizeNode({ id: 'source', title: '근거', body: '테스트 문장' }),
      normalizeNode({ id: 'first', kind: 'group', basis: ['source', 'source', 'missing', 'first'] }),
      normalizeNode({ id: 'second', kind: 'group', group: 'first', basis: ['source'] }),
      normalizeNode({ id: 'member', kind: 'note', group: 'first', x: 88, y: 100, order: 5 }),
      normalizeNode({ id: 'standalone', kind: 'draft', basis: ['source'] }),
    ],
    edges: [normalizeEdge({ id: 'existing', source: 'source', target: 'first', label: '기존 연결' })],
  };
}

test('실제 근거만 모듈별로 한 번 집계하며 원본과 구조 연결을 보존한다', () => {
  const doc = board();
  assert.deepEqual(basisUsage(doc), new Map([['source', ['first', 'second']]]));
  assert.deepEqual(doc.nodes[1].basis, ['source', 'source', 'missing', 'first']);
  assert.deepEqual(basisUsage({ ...doc, nodes: doc.nodes.filter(node => node.id !== 'source') }), new Map());
  assert.deepEqual(basisUsage({ ...doc, nodes: doc.nodes.filter(node => node.id !== 'second') }),
    new Map([['source', ['first']]]));
});

test('기존 근거를 재사용하고 해제하면 사용처만 바뀐다', () => {
  const doc = board();
  const added = applyOps(doc, basisEdit(doc, 'second', { type: 'link', id: 'member' }));
  assert.deepEqual(basisUsage(added), new Map([['source', ['first', 'second']], ['member', ['second']]]));
  const released = applyOps(added, basisEdit(added, 'first', { type: 'unlink', id: 'source' }));
  assert.deepEqual(basisUsage(released), new Map([['source', ['second']], ['member', ['second']]]));
  assert.deepEqual(released.nodes[0], doc.nodes[0]);
  assert.deepEqual(released.nodes[3], doc.nodes[3]);
  assert.deepEqual(released.edges, doc.edges);
  assert.deepEqual(released.nodes[1].basis, ['missing', 'first']);
});

test('신규 근거를 비실행 메모로 만들고 같은 편집에서 모듈에 참조한다', () => {
  const doc = board();
  const ops = basisEdit(doc, 'first', { type: 'create', title: '  새 근거  ' });
  assert.equal(ops.length, 2);
  const next = applyOps(doc, ops);
  const note = next.nodes.at(-1)!;
  assert.equal(note.kind, 'note');
  assert.equal(note.title, '새 근거');
  assert.equal(note.body, '');
  assert.equal(note.group, 'first');
  assert.equal(note.order, 6);
  assert.ok(note.y > doc.nodes[3].y + baseSize(doc.nodes[3]).height);
  assert.deepEqual(basisUsage(next).get(note.id), ['first']);
  assert.deepEqual(next.edges, doc.edges);
  const released = applyOps(next, basisEdit(next, 'first', { type: 'unlink', id: note.id }));
  assert.deepEqual(released.nodes.at(-1), note);
  assert.equal(basisUsage(released).has(note.id), false);
});

test('중복, 자기 참조, 보드에 없는 근거와 빈 이름은 편집하지 않는다', () => {
  const doc = board();
  assert.deepEqual(basisEdit(doc, 'first', { type: 'link', id: 'source' }), []);
  assert.deepEqual(basisEdit(doc, 'second', { type: 'link', id: 'second' }), []);
  assert.deepEqual(basisEdit(doc, 'second', { type: 'link', id: 'another-board' }), []);
  assert.deepEqual(basisEdit(doc, 'source', { type: 'link', id: 'member' }), []);
  assert.deepEqual(basisEdit(doc, 'second', { type: 'create', title: '   ' }), []);
});
