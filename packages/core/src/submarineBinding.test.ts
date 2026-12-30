import assert from 'node:assert/strict';
import test from 'node:test';
import { bindSubmarineInsert, bindSubmarineRef, renderSubmarineFacts, submarineFacts } from './submarineBinding.ts';
import { buildSubmarineGraph } from './submarineGraph.ts';

const node = (id: string, title = id) => ({ id, title, kind: 'draft' });
const line = (id: string, source: string, target: string) => ({ id, source, target });
const id = (value: string) => ({ kind: 'id' as const, id: value });
const graph = buildSubmarineGraph({
  nodes: [
    node('a', '접수'), node('b', '검토'), node('c', '승인'), node('other', '검토'),
    { ...node('folder', '포장 그룹'), kind: 'group' }, { ...node('packed', '포장'), group: 'folder' },
  ],
  edges: [line('a-b', 'a', 'b'), line('b-c', 'b', 'c')],
});

test('binds one node using named, pointed, numbered and conversational evidence', () => {
  const pointed = bindSubmarineRef(graph, { kind: 'pointed' }, { pointed: ['a'] });
  assert.equal(pointed.kind === 'resolved' && pointed.value.id, 'a');
  const both = bindSubmarineRef(graph, { kind: 'name', name: '검토를' });
  assert.equal(both.kind, 'clarify');
  assert.deepEqual(both.kind === 'clarify' && both.options.map(option => option.id), ['b', 'other']);
  const selected = bindSubmarineRef(graph, { kind: 'name', name: '검토' }, { near: ['c'] });
  assert.equal(selected.kind === 'resolved' && selected.value.id, 'b');
  const previous = bindSubmarineRef(graph, { kind: 'previous', index: 1 }, { previous: ['b', 'c'] });
  assert.equal(previous.kind === 'resolved' && previous.value.id, 'b');
  const recent = bindSubmarineRef(graph, { kind: 'last-created' }, { lastCreated: ['c'] });
  assert.equal(recent.kind === 'resolved' && recent.value.id, 'c');
  const numbered = bindSubmarineRef(graph, { kind: 'ordinal', index: 2 }, {
    choices: [{ number: 2, target: { kind: 'node', id: 'other' } }],
  });
  assert.equal(numbered.kind === 'resolved' && numbered.value.id, 'other');
  const group = bindSubmarineRef(graph, { kind: 'group', of: id('packed') });
  assert.equal(group.kind === 'resolved' && group.value.id, 'folder');
});

test('never switches a stale or conflicting target to a different node', () => {
  assert.equal(bindSubmarineRef(graph, id('a'), { board: 'other-board', rev: 7, at: { board: 'board', rev: 7 } }).kind, 'blocked');
  assert.equal(bindSubmarineRef(graph, id('a'), { rev: 7, at: { rev: 6 } }).kind, 'blocked');
  assert.equal(bindSubmarineRef(graph, { kind: 'name', name: '접수', expected: 'b' }).kind, 'clarify');
  assert.equal(bindSubmarineRef(graph, { kind: 'previous' }, { previous: ['deleted', 'a'] }).kind, 'clarify');
  assert.equal(bindSubmarineRef(graph, { kind: 'pointed' }, { pointed: ['a', 'b'] }).kind, 'clarify');
  assert.equal(bindSubmarineRef(graph, { kind: 'ordinal', index: 1 }, {
    choices: [
      { number: 1, target: { kind: 'node', id: 'a' } },
      { number: 1, target: { kind: 'node', id: 'b' } },
    ],
  }).kind, 'clarify');
});

test('walks a unique direction and stops at forks rather than guessing past them', () => {
  const later = bindSubmarineRef(graph, { kind: 'neighbor', of: id('a'), direction: 'after', distance: 2 });
  assert.equal(later.kind === 'resolved' && later.value.id, 'c');
  const nested = bindSubmarineRef(graph, { kind: 'neighbor', of: { kind: 'start' }, direction: 'after' });
  assert.equal(nested.kind === 'resolved' && nested.value.id, 'b');
  const fork = buildSubmarineGraph({
    nodes: ['a', 'b', 'c', 'd'].map(value => node(value)),
    edges: [line('ab', 'a', 'b'), line('ac', 'a', 'c'), line('bd', 'b', 'd'), line('cd', 'c', 'd')],
  });
  const ambiguous = bindSubmarineRef(fork, { kind: 'neighbor', of: id('a'), direction: 'after', distance: 2 });
  assert.equal(ambiguous.kind, 'clarify');
  assert.deepEqual(ambiguous.kind === 'clarify' && ambiguous.options.map(option => option.id), ['b', 'c']);
  assert.equal(bindSubmarineRef(graph, { kind: 'neighbor', of: id('c'), direction: 'after' }).kind, 'clarify');
  const end = bindSubmarineRef(graph, { kind: 'end' });
  assert.equal(end.kind === 'resolved' && end.value.id, 'c');
});

test('uses exact real edges for insert and refuses ambiguous or mismatched edits', () => {
  const parallel = buildSubmarineGraph({
    nodes: ['a', 'b', 'c'].map(value => node(value)),
    edges: [line('ab-1', 'a', 'b'), line('ab-2', 'a', 'b'), line('ac', 'a', 'c')],
  });
  const ambiguous = bindSubmarineInsert(parallel, { source: id('a'), target: id('b') });
  assert.equal(ambiguous.kind, 'clarify');
  assert.deepEqual(ambiguous.kind === 'clarify' && ambiguous.options.map(option => option.id), ['ab-1', 'ab-2']);
  const numbered = bindSubmarineInsert(parallel, { source: id('a'), target: id('b'), edge: { kind: 'ordinal', index: 2 } }, {
    choices: [{ number: 2, target: { kind: 'edge', id: 'ab-2' } }],
  });
  assert.deepEqual(numbered, { kind: 'resolved', value: { kind: 'insert', source: 'a', target: 'b', edge: 'ab-2' } });
  const exact = bindSubmarineInsert(parallel, { source: id('b'), target: id('a'), eitherDirection: true, edge: 'ab-2' });
  assert.deepEqual(exact, { kind: 'resolved', value: { kind: 'insert', source: 'a', target: 'b', edge: 'ab-2' } });
  const before = bindSubmarineInsert(graph, { source: id('c'), direction: 'before' });
  assert.deepEqual(before, { kind: 'resolved', value: { kind: 'insert', source: 'b', target: 'c', edge: 'b-c' } });
  const wrong = bindSubmarineInsert(parallel, { source: id('a'), target: id('b'), edge: 'ac' });
  assert.equal(wrong.kind, 'clarify');
  assert.equal(bindSubmarineInsert(graph, { source: id('a'), target: id('c') }).kind, 'clarify');
  assert.deepEqual(bindSubmarineInsert(graph, { source: id('c') }), { kind: 'resolved', value: { kind: 'append', source: 'c' } });
  assert.deepEqual(bindSubmarineInsert(parallel, { source: id('a'), branch: true }), { kind: 'resolved', value: { kind: 'branch', source: 'a' } });
});

test('distinguishes drawn direct lines, paths, conditions, forks and execution', () => {
  const withCondition = buildSubmarineGraph({
    nodes: [
      { ...node('a', '검토'), kind: 'decision', outputs: [{ id: 'yes', when: 'passed' }] },
      node('b', '발송'), node('c', '정산'), node('d', '회수'),
    ],
    edges: [
      { ...line('ab', 'a', 'b'), source_port: 'yes', label: '고객 안내' },
      { ...line('ad', 'a', 'd'), when: 'failed' },
      line('bc', 'b', 'c'),
    ],
  });
  const direct = submarineFacts(withCondition, 'a', 'b');
  assert.equal(direct.kind, 'relation');
  assert.equal(direct.kind === 'relation' && direct.direct[0].id, 'ab');
  assert.equal(direct.kind === 'relation' && direct.direct[0].condition, 'passed');
  assert.match(renderSubmarineFacts(direct), /직접.*passed/);
  const path = submarineFacts(withCondition, 'a', 'c');
  assert.equal(path.kind, 'relation');
  assert.deepEqual(path.kind === 'relation' && path.path?.map(edge => edge.id), ['ab', 'bc']);
  assert.deepEqual(path.kind === 'relation' && path.direct, []);
  assert.match(renderSubmarineFacts(path), /거치는 경로/);
  assert.match(renderSubmarineFacts(path), /실행 여부는 연결만으로 알 수 없습니다/);
  const reverse = submarineFacts(withCondition, 'c', 'a');
  assert.equal(reverse.kind === 'relation' && reverse.path, null);
  assert.deepEqual(reverse.kind === 'relation' && reverse.reversePath?.map(edge => edge.id), ['ab', 'bc']);
  const fork = submarineFacts(withCondition, 'a');
  assert.equal(fork.kind === 'node' && fork.branch, true);
  assert.equal(fork.kind === 'node' && fork.out.length, 2);
  assert.equal(submarineFacts(withCondition, 'missing').kind, 'missing');
});

test('a cyclic route needs real edges and an invalid explicit port cannot invent a condition', () => {
  const loop = buildSubmarineGraph({
    nodes: [{ ...node('a'), kind: 'approval', outputs: [{ id: 'yes', when: 'approved' }] }, node('b'), node('c')],
    edges: [{ ...line('ab', 'a', 'b'), source_port: 'unknown' }, line('ba', 'b', 'a')],
  });
  const fact = submarineFacts(loop, 'a', 'a');
  assert.equal(fact.kind, 'relation');
  assert.deepEqual(fact.kind === 'relation' && fact.path?.map(edge => edge.id), ['ab', 'ba']);
  assert.equal(fact.kind === 'relation' && fact.path?.[0].condition, undefined);
  assert.match(renderSubmarineFacts(fact), /거치는 경로/);
  assert.match(renderSubmarineFacts(submarineFacts(loop, 'c', 'c')), /이어지는 경로가 없습니다/);
});

test('localized choices and graph facts preserve literal board names', () => {
  const bound = bindSubmarineRef(graph, { kind: 'name', name: '검토' }, { locale: 'en' });
  assert.equal(bound.kind, 'clarify');
  if (bound.kind !== 'clarify') return;
  assert.equal(bound.reason, 'Which of the 2 nodes do you mean?');
  assert.deepEqual(bound.options.map(({ id, title }) => ({ id, title })), [{ id: 'b', title: '검토' }, { id: 'other', title: '검토' }]);
  assert.match(renderSubmarineFacts(submarineFacts(graph, 'a', 'b'), 'fr'), /Connexions directes.*‘접수’ → ‘검토’/);
});
