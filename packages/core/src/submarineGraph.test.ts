import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSubmarineGraph } from './submarineGraph.ts';

const node = (id: string, title = id) => ({ id, title, kind: 'draft' });
const line = (id: string, source: string, target: string) => ({ id, source, target });

test('indexes drawn directions, parallel lines, group membership and isolated nodes', () => {
  const nodes = [
    node('start'), { ...node('box'), kind: 'group' }, { ...node('a'), group: 'box' },
    node('b'), node('end'), node('spare'),
  ];
  const edges = [
    line('s-a', 'start', 'a'), line('a-b', 'a', 'b'), line('a-b-2', 'a', 'b'),
    line('a-e', 'a', 'end'), line('b-e', 'b', 'end'),
  ];
  const graph = buildSubmarineGraph({ nodes, edges });

  assert.deepEqual(graph.order, ['start', 'box', 'a', 'b', 'end', 'spare']);
  assert.deepEqual(graph.starts, ['start']);
  assert.deepEqual(graph.ends, ['end']);
  assert.deepEqual(graph.isolated, ['box', 'spare']);
  assert.deepEqual(graph.branches, ['a']);
  assert.deepEqual(graph.merges, ['b', 'end']);
  assert.deepEqual(graph.groups.get('box'), ['a']);
  assert.deepEqual(graph.focus('a'), {
    node: graph.nodes.get('a'), before: ['start'], after: ['b', 'end'],
    group: 'box', members: [], branch: true, merge: false, isolated: false, cyclic: false,
  });
  assert.deepEqual(graph.nodes.get('a')?.out.map(edge => edge.id), ['a-b', 'a-b-2', 'a-e']);
  assert.deepEqual(graph.path('start', 'end')?.map(edge => edge.id), ['s-a', 'a-e']);
  assert.equal(graph.path('end', 'start'), null);
  assert.equal(graph.path('start', 'spare'), null);
  assert.equal(graph.focus('unknown'), undefined);
});

test('looks up only whole names and preserves ambiguity through spacing, particles and aliases', () => {
  const nodes = [
    node('one', '결제 확인'), node('two', '결제확인'), node('a', 'A'), node('ab', 'AB'),
    { ...node('send', '발송'), aliases: ['보내기'] },
    node('word', '발송을'), node('up'), node('down'), node('both'),
    node('x', 'Ⓜ'), node('latin', 'M'),
  ];
  const graph = buildSubmarineGraph({ nodes, edges: [
    line('up-one', 'up', 'one'), line('two-down', 'two', 'down'),
    line('both-one', 'both', 'one'), line('both-two', 'both', 'two'),
  ] });

  assert.deepEqual(graph.lookup('결제 확인을'), ['one', 'two']);
  assert.deepEqual(graph.lookup('결제확인', { selected: ['two'], near: ['up'] }), ['two']);
  assert.deepEqual(graph.lookup('결제확인', { near: ['down'] }), ['two']);
  assert.deepEqual(graph.lookup('결제확인', { near: ['both'] }), ['one', 'two']);
  assert.deepEqual(graph.lookup('결제 확인', { selected: ['one', 'two'], near: ['up'] }), ['one', 'two']);
  assert.deepEqual(graph.lookup('보내기를'), ['send']);
  assert.deepEqual(graph.lookup('발송을'), ['send', 'word']);
  assert.deepEqual(graph.lookup('“발송을”'), ['word']);
  assert.deepEqual(graph.lookup('결제'), []);
  assert.deepEqual(graph.lookup('Ⓜ'), ['x']);
  assert.deepEqual(graph.mentions('AB와 A, 결제 확인을 거쳐 보내기를 실행'), [
    { name: 'AB와', ids: ['ab'] }, { name: 'A', ids: ['a'] },
    { name: '결제 확인을', ids: ['one', 'two'] }, { name: '보내기를', ids: ['send'] },
  ]);
  assert.deepEqual(graph.mentions('결제\n확인'), []);
  assert.deepEqual(graph.mentions('결제  확인을'), [{ name: '결제  확인을', ids: ['one', 'two'] }]);
});

test('inserts only by actual directed line and asks on forks or parallel lines', () => {
  const nodes = ['a', 'b', 'c', 'd', 'e'].map(id => node(id));
  const edges = [line('a-b', 'a', 'b'), line('a-c', 'a', 'c'), line('a-c-2', 'a', 'c'), line('d-e', 'd', 'e')];
  const graph = buildSubmarineGraph({ nodes, edges });
  assert.deepEqual(graph.insertAfter('a'), { kind: 'choose', edges: edges.slice(0, 3) });
  assert.deepEqual(graph.insertAfter('d'), { kind: 'insert', edges: edges.slice(3) });
  assert.deepEqual(graph.insertAfter('e'), { kind: 'append', edges: [] });
  assert.deepEqual(graph.insertBetween('a', 'b'), { kind: 'insert', edges: edges.slice(0, 1) });
  assert.deepEqual(graph.insertBetween('a', 'c'), { kind: 'choose', edges: edges.slice(1, 3) });
  assert.deepEqual(graph.insertBetween('a', 'c', 'a-c-2'), { kind: 'insert', edges: edges.slice(2, 3) });
  assert.equal(graph.insertBetween('a', 'b', 'a-c').kind, 'blocked');
  assert.equal(graph.insertBetween('b', 'a').kind, 'blocked');
  assert.equal(graph.insertBetween('a', 'e').kind, 'blocked');
});

test('detects actual members of cycles and rejects unsafe insert targets', () => {
  const nodes = [
    node('before'), node('a'), node('b'), node('after'), node('loop'),
    node('broken'), node('partial'), node('plain'),
    { ...node('conditional'), kind: 'decision' }, { ...node('box'), kind: 'group' },
    { ...node('inside'), group: 'box' }, { ...node('inside-next'), group: 'box' },
  ];
  const graph = buildSubmarineGraph({ nodes, edges: [
    line('before-a', 'before', 'a'), line('a-b', 'a', 'b'), line('b-a', 'b', 'a'),
    line('b-after', 'b', 'after'), line('loop', 'loop', 'loop'),
    line('dangling', 'broken', 'missing'), { id: 'incomplete', source: 'partial' },
    { ...line('conditional', 'conditional', 'plain'), when: 'yes', label: '승인' }, { ...line('when', 'plain', 'after'), when: 'yes' },
    line('cross', 'after', 'inside'), line('inside-next', 'inside', 'inside-next'),
  ] });
  assert.deepEqual(graph.order.filter(id => graph.focus(id)?.cyclic), ['a', 'b', 'loop']);
  assert.deepEqual(graph.path('a', 'after')?.map(edge => edge.id), ['a-b', 'b-after']);
  assert.deepEqual(graph.path('loop', 'loop'), []);
  assert.equal(graph.path('broken', 'missing'), null);
  assert.equal(graph.edges.get('dangling')?.target, 'missing');
  for (const id of ['loop', 'broken', 'partial', 'plain', 'after', 'box']) {
    assert.equal(graph.insertAfter(id).kind, 'blocked', id);
  }
  assert.equal(graph.insertBetween('inside', 'inside-next').kind, 'insert');
  assert.deepEqual(graph.insertAfter('conditional'), {
    kind: 'insert', edges: [{ ...line('conditional', 'conditional', 'plain'), when: 'yes', label: '승인' }],
  });
});


test('blocks typed handoffs and preserves the actual line metadata on eligible inserts', () => {
  const graph = buildSubmarineGraph({
    nodes: [
      node('a'), { ...node('each'), each: true }, node('b'),
      { ...node('typed'), inputs: [{ id: 'in', schema: { type: 'string' } }] },
      { ...node('ports'), outputs: [{ id: 'left' }, { id: 'right' }] },
    ],
    edges: [
      line('items', 'a', 'each'), { ...line('data', 'a', 'typed'), target_port: 'in' },
      { ...line('ref', 'a', 'b'), relation: '참고' },
      { ...line('free', 'a', 'b'), label: '전달', relation: '자유' },
      { ...line('original', 'b', 'a'), branchRef: { map: 'board', step: 1, link: 1 } },
    ],
  });
  assert.equal(graph.insertBetween('a', 'each').kind, 'blocked');
  assert.equal(graph.insertBetween('a', 'typed').kind, 'blocked');
  assert.equal(graph.insertBetween('b', 'a').kind, 'blocked');
  assert.equal(graph.insertBetween('a', 'b', 'ref').kind, 'blocked');
  assert.deepEqual(graph.insertBetween('a', 'b', 'free'), {
    kind: 'insert', edges: [{ ...line('free', 'a', 'b'), label: '전달', relation: '자유' }],
  });
  assert.equal(graph.insertAfter('ports').kind, 'blocked');
});

test('uses immutable array identity, bounds summaries and indexes beyond 60 nodes', () => {
  const count = 20_000;
  const nodes = Array.from({ length: count }, (_, i) => node(String(i), '노드 ' + i));
  const edges = nodes.slice(1).map(({ id }, i) => line('e' + i, String(i), id));
  const graph = buildSubmarineGraph({ nodes, edges });
  assert.equal(buildSubmarineGraph({ nodes, edges }), graph);
  assert.equal(graph.nodes.size, count);
  assert.deepEqual(graph.ends, ['19999']);
  assert.deepEqual(graph.lookup('노드 19999'), ['19999']);
  assert.equal(graph.path('0', '19999')?.length, count - 1);
  assert.equal(graph.focus('19999')?.cyclic, false);

  const area = graph.neighborhood(['100', '19999'], { limit: 4, depth: 2 });
  assert.deepEqual(area.nodes.map(item => item.id), ['100', '19999', '99', '101']);
  assert.deepEqual(area.edges.map(item => item.id), ['e100', 'e99']);
  assert.deepEqual(graph.neighborhood(['missing']), { nodes: [], edges: [], truncated: false });
  assert.equal(area.truncated, true);
  const changed = buildSubmarineGraph({ nodes, edges: edges.slice(0, -1) });
  assert.notEqual(changed, graph);
  assert.equal(changed.nodes.get('19999')?.in.length, 0);
  assert.equal(graph.nodes.get('19999')?.in.length, 1);
  const renamed = buildSubmarineGraph({ nodes: [...nodes.slice(0, -1), node('19999', '새 제목')], edges });
  assert.deepEqual(renamed.lookup('새 제목'), ['19999']);
  assert.deepEqual(renamed.lookup('노드 19999'), []);
});

test('literal matching keeps punctuation and distinct user names', () => {
  const direct = buildSubmarineGraph({ nodes: [
    { id: 'plain', title: 'Phase A', kind: 'draft' },
    { id: 'punctuated', title: 'Phase A!', kind: 'draft', aliases: ['Étape « A »'] },
  ] });
  assert.deepEqual(direct.lookupLiteral('phase a'), ['plain']);
  assert.deepEqual(direct.lookupLiteral('phase a!'), ['punctuated']);
  assert.deepEqual(direct.lookupLiteral('Étape « A »'), ['punctuated']);
  assert.deepEqual(direct.lookupLiteral('Phase A?'), []);
});
