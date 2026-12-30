/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyOps, normalizeNode, type FlowDoc, type FlowNode, type Op } from '@aflow/core';
import { createEditHistory, prepareHistoryEdit, type HistoryEdit } from './editHistory.ts';

const node = (id: string, fields: Partial<FlowNode> = {}) => normalizeNode({ id, ...fields });

function fixture(nodes = [node('a'), node('b')], edges: FlowDoc['edges'] = []): FlowDoc {
  return {
    flow: { id: 'fixture', title: '편집 시험', rev: 10, layout: 'LR', created_at: '', updated_at: '' },
    nodes,
    edges,
  };
}

function sortItems(doc: FlowDoc) {
  return {
    ...doc,
    nodes: [...doc.nodes].sort((a, b) => a.id.localeCompare(b.id)),
    edges: [...doc.edges].sort((a, b) => a.id.localeCompare(b.id)),
  };
}

function assertRoundTrip(doc: FlowDoc, batch: Op[], prefix: Op[] = []) {
  const { after, entry } = prepareHistoryEdit(doc, batch, prefix);
  assert.ok(entry);
  const undone = applyOps(after, entry.undo);
  assert.deepEqual(sortItems(undone), sortItems(applyOps(doc, prefix)));
  assert.deepEqual(sortItems(applyOps(undone, entry.redo)), sortItems(after));
  return { after, entry };
}

test('insertion, movement, ports, curve style and endpoints round trip as one batch', () => {
  const doc = fixture([node('a', { body: '원문', outputs: [{ id: 'out', label: '내보내기' }] }), node('b'), node('c')], [
    {
      id: 'edge', source: 'a', target: 'b', source_port: 'out', label: '경로', description: '근거',
      relation: '근거', branchRef: { map: 'sample', step: 2, link: 0 },
    },
    { id: 'parallel', source: 'a', target: 'b', label: '병렬' },
    { id: 'reverse', source: 'b', target: 'a', label: '반대 방향' },
  ]);
  const { after, entry } = assertRoundTrip(doc, [
    { op: 'node.add', node: { id: 'group', kind: 'group', inputs: [{ id: 'in', label: '받기' }] } },
    { op: 'node.update', id: 'a', set: { x: 120, y: 35, pinned: true, group: 'group', outputs: null } },
    {
      op: 'edge.update', id: 'edge',
      set: { source: 'c', source_port: null, target: 'group', target_port: 'in', bend: { x: 15, y: 20 }, style: { color: '#b5d9f2' } },
    },
    { op: 'edge.add', edge: { id: 'inserted', source: 'group', target: 'b', splice: { edge: 'edge', target: 'b' } } },
    { op: 'flow.update', set: { arrange: 'free' } },
  ]);
  assert.equal(after.edges.find(e => e.id === 'edge')?.description, '근거');
  assert.equal(after.nodes.find(n => n.id === 'a')?.body, '원문');
  assert.deepEqual(entry.undo.find(op => op.op === 'edge.update'), {
    op: 'edge.update', id: 'edge',
    set: { source: 'a', source_port: 'out', target: 'b', target_port: null, bend: null, style: null },
  });
});

test('nested group deletion restores edges, child parent and local coordinates', () => {
  const doc = fixture([
    node('child', { group: 'inner', parent: 'inner', x: 3, y: 80 }),
    node('inner', { kind: 'group', group: 'outer', parent: 'outer', x: 12, y: 19, collapsed: true }),
    node('outer', { kind: 'group', x: 90, y: 25 }),
    node('other', { parent: 'outer' }),
  ], [
    { id: 'entry', source: 'other', target: 'inner', target_port: 'entry', label: '입력' },
    { id: 'return', source: 'inner', target: 'other', label: '순환' },
    { id: 'inside', source: 'child', target: 'inner', label: '내부' },
  ]);
  assertRoundTrip(doc, [{ op: 'node.delete', id: 'outer' }, { op: 'node.delete', id: 'inner' }]);
  assertRoundTrip(doc, [{ op: 'node.update', id: 'inner', set: { kind: 'draft' } }]);
});

test('nested groups can exchange their ancestor order without an intermediate cycle', () => {
  const doc = fixture([node('outer', { kind: 'group' }), node('inner', { kind: 'group', group: 'outer' })]);
  assertRoundTrip(doc, [
    { op: 'node.update', id: 'inner', set: { group: null } },
    { op: 'node.update', id: 'outer', set: { group: 'inner' } },
  ]);
});

test('a previously persisted null group is equivalent to an absent group', () => {
  const doc = fixture([node('a', { group: null }), node('g', { kind: 'group' })]);
  const { after, entry } = prepareHistoryEdit(doc, [{ op: 'node.update', id: 'a', set: { group: 'g' } }]);
  assert.ok(entry);
  assert.equal(applyOps(after, entry.undo).nodes[0].group ?? null, null);
});

test('first edit transmits materialized modules and the user line together', () => {
  const doc = fixture();
  const prefix: Op[] = [
    { op: 'flow.update', set: { boardMaps: ['source-map'] } },
    { op: 'node.add', node: { id: 'first', kind: 'group', title: '원문 모듈', stageRef: { map: 'source-map', step: 1 } } },
    { op: 'node.add', node: { id: 'second', kind: 'group', title: '작동 단계' } },
    { op: 'node.update', id: 'b', set: { group: 'second' } },
  ];
  const ops: Op[] = [
    { op: 'node.update', id: 'first', set: { collapsed: true, outputs: [{ id: 'out', label: '출력' }] } },
    { op: 'edge.add', edge: { id: 'module-wire', source: 'first', target: 'second', source_port: 'out' } },
  ];
  const { entry } = assertRoundTrip(doc, ops, prefix);
  assert.ok(entry.undo.every(op => op.op !== 'node.delete'));
  const history = harness(doc);
  assert.equal(history.apply(ops, prefix), true);
  assert.deepEqual(history.last().ops, [...prefix, ...ops]);
  history.ack();
  assert.equal(history.undo(), true);
  history.ack();
  assert.ok(history.doc().nodes.some(n => n.id === 'first' && n.title === '원문 모듈'));
  assert.ok(history.doc().nodes.some(n => n.id === 'b' && n.group === 'second'));
  assert.deepEqual(history.doc().flow.boardMaps, ['source-map']);
  assert.equal(history.doc().edges.length, 0);
  assert.equal(history.redo(), true);
  history.ack();
  assert.equal(history.doc().edges[0].id, 'module-wire');
});

function harness(initial = fixture()) {
  const calls: { ops: Op[]; rev?: number; fail?: () => void }[] = [];
  const waiting: { ops: Op[]; fail?: () => void }[] = [];
  let saved = initial;
  let accept = true;
  const edit: HistoryEdit = (ops, rev, fail) => {
    calls.push({ ops, rev, fail });
    if (accept) waiting.push({ ops, fail });
    return accept;
  };
  const history = createEditHistory(() => {});
  const next = (doc: FlowDoc, ops: Op[]) => {
    const after = applyOps(doc, ops);
    return { ...after, flow: { ...after.flow, rev: doc.flow.rev + 1, updated_at: 'timestamp' } };
  };
  // Like realtime.ts: the screen shows the saved document with the waiting edits on top.
  const shown = () => waiting.reduce((doc, { ops }) => { try { return applyOps(doc, ops); } catch { return doc; } }, saved);
  const draw = () => history.observe(shown(), edit);
  draw();
  return {
    ...history, calls, shown, draw,
    last: () => calls.at(-1)!,
    doc: () => saved,
    ack: () => { saved = next(saved, waiting.shift()!.ops); draw(); },
    reject: () => { waiting.shift()!.fail?.(); draw(); },
    refuse: () => { accept = false; },
    observe: (doc: FlowDoc | undefined) => history.observe(doc, edit),
    external: (ops: Op[]) => { saved = next(saved, ops); draw(); },
  };
}

const move = (x: number): Op[] => [{ op: 'node.update', id: 'a', set: { x } }];

test('새 편집은 다시 실행 목록을 비우고, 되돌리기와 다시 실행은 순서대로 간다', () => {
  const h = harness();
  const x = () => h.doc().nodes[0].x;
  assert.equal(h.apply(move(20)), true);
  assert.equal(h.apply(move(30)), true);
  h.ack(); h.ack();
  assert.equal(x(), 30);
  for (const [run, value] of [[h.undo, 20], [h.undo, 0], [h.redo, 20]] as const) {
    assert.equal(run(), true);
    h.ack();
    assert.equal(x(), value);
  }
  assert.equal(h.apply(move(50)), true);
  assert.equal(h.status().canRedo, false);
  h.ack();
  assert.equal(h.status().canRedo, false);
});

test('저장을 기다리는 동안 이어서 한 편집도 바로 보이고 되돌릴 수 있다', () => {
  const h = harness();
  assert.equal(h.apply([{ op: 'node.add', node: { id: 'c', title: '첫째' } }]), true);
  assert.equal(h.apply([{ op: 'node.add', node: { id: 'd', parent: 'c', title: '둘째' } }]), true);
  h.draw();
  assert.deepEqual(h.shown().nodes.map(n => n.id), ['a', 'b', 'c', 'd']);
  assert.equal(h.undo(), true);
  h.draw();
  assert.deepEqual(h.shown().nodes.map(n => n.id), ['a', 'b', 'c']);
  h.ack(); h.ack(); h.ack();
  assert.deepEqual(h.doc().nodes.map(n => n.id), ['a', 'b', 'c']);
});

test('거부된 편집은 이력에서 빠지고, 다른 편집은 남는다', () => {
  const h = harness();
  h.apply(move(20)); h.ack();
  h.apply([{ op: 'node.add', node: { id: 'c' } }]);
  h.apply([{ op: 'node.update', id: 'b', set: { x: 70 } }]);
  h.reject();
  assert.match(h.status().reason, /저장/);
  h.ack();
  assert.equal(h.undo(), true); h.ack();
  assert.equal(h.doc().nodes[1].x, 0);
  assert.equal(h.undo(), true); h.ack();
  assert.equal(h.doc().nodes[0].x, 0);
  assert.equal(h.status().canUndo, false);
});

test('거부된 편집을 이미 되돌렸어도 다시 실행으로 살아나지 않는다', () => {
  const h = harness();
  h.apply([{ op: 'node.add', node: { id: 'c' } }]);
  h.undo();
  h.reject();
  assert.deepEqual([h.status().canUndo, h.status().canRedo], [false, false]);
});

test('거부된 되돌리기는 다시 할 수 있다', () => {
  const h = harness();
  h.apply(move(20)); h.ack();
  h.undo(); h.reject();
  assert.deepEqual([h.status().canUndo, h.status().canRedo], [true, false]);
  h.undo(); h.ack();
  assert.equal(h.status().canRedo, true);
  h.refuse();
  assert.equal(h.redo(), false);
  assert.equal(h.status().canRedo, true);
});

test('자리만 읽어 온 편집은 연결이 끊겨도 받고, 보드를 바꾸는 읽기는 판본을 확인한다', () => {
  const h = harness();
  h.apply(move(20), [{ op: 'node.update', id: 'b', set: { pinned: true } }]);
  assert.equal(h.last().rev, undefined);
  h.ack();
  h.apply(move(30), [{ op: 'flow.update', set: { arrange: 'free' } }]);
  assert.equal(h.last().rev, h.doc().flow.rev);
});

test('다른 사람의 편집은 내 이력을 지우지 않고, 내가 바꾼 것만 되돌린다', () => {
  const h = harness();
  assert.equal(h.apply([{ op: 'node.update', id: 'a', set: { x: 20, title: '내 제목' } }]), true);
  h.ack();
  h.external([{ op: 'node.update', id: 'a', set: { title: '다른 사람의 제목' } }, { op: 'node.update', id: 'b', set: { x: 99 } }]);
  assert.equal(h.status().canUndo, true);
  assert.equal(h.undo(), true);
  h.ack();
  assert.equal(h.doc().nodes[0].x, 0);
  assert.equal(h.doc().nodes[0].title, '다른 사람의 제목');
  assert.equal(h.doc().nodes[1].x, 99);
  assert.equal(h.redo(), true);
  h.ack();
  assert.equal(h.doc().nodes[0].x, 20);
});

test('묶은 뒤 다른 사람이 안에서 옮긴 노드는 묶기를 되돌려도 보던 자리에 있다', () => {
  const h = harness(fixture([node('a', { x: 500, y: 300 }), node('b', { x: 500, y: 400 })]));
  h.apply([{ op: 'node.add', node: { id: 'g', kind: 'group', x: 480, y: 240 } },
    { op: 'node.update', id: 'a', set: { group: 'g', x: 20, y: 60 } }, { op: 'node.update', id: 'b', set: { group: 'g', x: 20, y: 160 } }]);
  h.ack();
  h.external([{ op: 'node.update', id: 'a', set: { x: 90 } }]);
  assert.equal(h.undo(), true);
  h.ack();
  assert.deepEqual(h.doc().nodes.map(n => [n.id, n.group ?? null, n.x, n.y]), [['a', null, 570, 300], ['b', null, 500, 400]]);
});

test('이미 다른 사람이 바꾼 값은 되돌리지 않고 이유를 알린다', () => {
  const h = harness();
  assert.equal(h.apply(move(20)), true);
  h.ack();
  h.external(move(65));
  assert.equal(h.undo(), false);
  assert.match(h.status().reason, /다른 곳/);
  assert.equal(h.doc().nodes[0].x, 65);
});

test('다른 보드를 열면 이력을 비운다', () => {
  const h = harness();
  assert.equal(h.apply(move(40)), true);
  const oldBoardFailure = h.last().fail!;
  h.observe({ ...h.doc(), flow: { ...h.doc().flow, id: 'other' } });
  oldBoardFailure();
  assert.deepEqual(h.status(), { canUndo: false, canRedo: false, reason: '' });
});

test('a large board produces inverse operations for only modified records', () => {
  const nodes = Array.from({ length: 2_000 }, (_, i) => node('n' + i, { x: i, y: i }));
  const edges = Array.from({ length: 4_500 }, (_, i) => ({
    id: 'e' + i, source: 'n' + i % 2_000, target: 'n' + (i + 1) % 2_000, label: '',
  }));
  const { entry } = assertRoundTrip(fixture(nodes, edges), [
    { op: 'node.update', id: 'n123', set: { x: 10, y: 20, pinned: true } },
    { op: 'edge.update', id: 'e3999', set: { source: 'n6', target: 'n12' } },
  ]);
  assert.equal(entry.undo.length, 2);
  assert.equal(entry.redo.length, 2);
});

test('deleting an assigned node cleans both port lists and basis, and undo restores them', () => {
  const doc = fixture([node('removed'), node('kept'), node('holder', {
    basis: ['removed', 'kept', 'removed'],
    inputs: [{ id: 'in', label: '입력', assignee: 'removed', candidate: 'kept', reference: 'removed' }],
    outputs: [{ id: 'out', label: '출력', assignee: 'kept', candidate: 'removed' }],
  })]);
  const { after } = assertRoundTrip(doc, [{ op: 'node.delete', id: 'removed' }]);
  const holder = after.nodes.find(n => n.id === 'holder')!;
  assert.deepEqual(holder.basis, ['kept']);
  assert.deepEqual(holder.inputs, [{ id: 'in', label: '입력', candidate: 'kept' }]);
  assert.deepEqual(holder.outputs, [{ id: 'out', label: '출력', assignee: 'kept' }]);
});

test('the latest step tells whether an undo takes back that very edit, with the neighbours it pushed', () => {
  let doc = fixture([node('a', { x: 0, y: 0 }), node('b', { x: 0, y: 60 })]);
  const history = createEditHistory(() => {}), send: HistoryEdit = ops => { doc = applyOps(doc, ops); return true; };
  history.observe(doc, send);
  const start = sortItems(doc);
  assert.equal(history.latest(), undefined);
  assert.ok(history.apply([{ op: 'node.update', id: 'a', set: { outputs: [{ id: 'out', label: '출력 1' }] } }, { op: 'node.update', id: 'b', set: { y: 120 } }]));
  const step = history.latest();
  assert.ok(step);
  assert.ok(history.apply([{ op: 'node.update', id: 'b', set: { title: '다른 편집' } }]));
  assert.notEqual(history.latest(), step);
  assert.ok(history.undo());
  assert.equal(history.latest(), step);
  assert.ok(history.undo());
  assert.deepEqual(sortItems(doc).nodes, start.nodes);
});
