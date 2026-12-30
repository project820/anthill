import assert from 'node:assert/strict';
import test from 'node:test';
import * as core from './index.ts';

const turn = { id: 'u1', rev: 2, allowed: true, state: 'open', text: '  절단 뒤에 검사를 추가해 줘  ', nodes: ['cut'] };
const request = {
  rev: 3, v: 5, now: [turn], opening: { id: 'u1', text: turn.text }, before: [],
  hidden: 2, notes: [], events: [],
  pairs: [{ turn: 'u1', said: '절단', nodes: ['cut'], how: 'hover', sure: true }],
  focus: ['cut'], withheld: ['memo'], stopped: { words: true, card: false },
};
const result = {
  rev: 3, v: 5, to: ['u1'], acts: [{ id: 'u1', act: 'command', quote: '검사를 추가해 줘' }],
  say: [{ kind: 'opinion', text: '검사를 별도 단계에 두면 됩니다.', nodes: ['cut'] }],
  facts: [{ text: '절단 다음은 용접입니다.', nodes: ['cut', 'weld'] }],
  edit: {
    text: '검사 추가', evidence: { rev: 3, quote: '검사를 추가해 줘' },
    command: { type: 'add', kind: 'draft', title: '검사', after: 'cut' },
  },
  model: 'synthetic', elapsedMs: 4,
};

test('scope 2 remains while scope 3 has a separate passive contract and keeps verbatim words', () => {
  assert.equal(core.SUBMARINE_CONTEXT_SCOPE, 2);
  assert.equal(core.SUBMARINE_DIALOGUE_SCOPE, 3);
  assert.deepEqual(core.parseSubmarineDialogueRequest(request), request);
  assert.deepEqual(core.parseSubmarineDialogueResult(result), result);
  for (const raw of [null, [], { ...request, board: 'other' }, { ...request, partial: '음성 중' },
    { ...request, opening: { ...request.opening, quoted: ['memo'] } },
    { ...request, pairs: [{ ...request.pairs[0], said: '도장' }] }]) {
    assert.throws(() => core.parseSubmarineDialogueRequest(raw), core.CommandError, JSON.stringify(raw));
  }
});

test('reject unsafe words and nested future revisions without depending on current model identity', () => {
  for (const bad of [{ allowed: false }, { state: 'stopped' }, { state: 'withdrawn' }, { rev: 4 }, { cause: 'cancel' },
    { text: '가'.repeat(3001) }]) {
    assert.throws(() => core.parseSubmarineDialogueRequest({ ...request, now: [{ ...turn, ...bad }] }), core.CommandError);
  }
  assert.throws(() => core.parseSubmarineDialogueRequest({ ...request, before: [
    { id: 'a2', to: ['u1'], rev: 2, text: '로컬 본문', nodes: [], quoted: ['memo'] },
  ] }), core.CommandError);
  const note = { id: 'n1', state: 'open', kind: 'goal', text: '목표', quote: '', from: ['u1'], nodes: [], v: 6 };
  assert.throws(() => core.parseSubmarineDialogueRequest({ ...request, notes: [note] }), core.CommandError);
  assert.deepEqual(core.parseSubmarineDialogueResult({ ...result, model: 'other' }).to, ['u1']);
});

test('reject excess bounds and duplicates in the transport envelope', () => {
  const now = Array.from({ length: 4 }, (_, index) => ({ ...turn, id: 'u' + (index + 1), text: '가'.repeat(800) }));
  for (const raw of [
    { ...request, opening: undefined, pairs: [], now },
    { ...request, now: [turn, turn] },
    { ...request, hidden: -1 },
    { ...request, before: [{ ...turn, id: 'u2', state: 'open' }] },
    { ...request, pairs: Array(7).fill(request.pairs[0]) },
  ]) assert.throws(() => core.parseSubmarineDialogueRequest(raw), core.CommandError);
});

test('edit requires an echoed command quote; advice, facts and a missing-title question can stand alone', () => {
  assert.throws(() => core.parseSubmarineDialogueResult({ ...result, say: [] }), core.CommandError);
  for (const act of ['question', 'shift']) {
    assert.throws(() => core.parseSubmarineDialogueResult({ ...result, acts: [{ ...result.acts[0], act }] }), core.CommandError);
  }
  assert.throws(() => core.parseSubmarineDialogueResult({
    ...result, edit: { ...result.edit, evidence: { rev: 3, quote: '왜 그렇게 해야 돼?' } },
  }), core.CommandError);
  assert.throws(() => core.parseSubmarineDialogueResult({
    ...result, edit: { ...result.edit, command: { type: 'rename', id: 'cut', title: ' ' } },
  }), core.CommandError);
  const { edit: _edit, ...withoutEdit } = result;
  const ask = { text: '어떤 제목으로 바꿀까요?' };
  assert.deepEqual(core.parseSubmarineDialogueResult({ ...withoutEdit, ask }), { ...withoutEdit, ask });
});

test('reject unknown nested reply fields and local-only actions', () => {
  for (const raw of [
    { ...result, trace: 'unknown' },
    { ...result, acts: [{ ...result.acts[0], id: 'u2' }] },
    { ...result, edit: { ...result.edit, evidence: { ...result.edit.evidence, rev: 4 } } },
    { ...result, edit: { ...result.edit, command: { type: 'delete', id: 'cut' } } },
    { ...result, edit: { ...result.edit, command: { type: 'undo' } } },
    { ...result, edit: { ...result.edit, command: { type: 'add', kind: 'draft', title: '검사', at: { x: 1, y: 2 } } } },
    { ...result, notes: { base: 5, ops: [{ op: 'done', note: 'n1', from: ['u1'], quote: '검사', unknown: true }] } },
    { ...result, notes: { base: 6, ops: [] } },
    { ...result, moved: false },
  ]) assert.throws(() => core.parseSubmarineDialogueResult(raw), core.CommandError);
});

test('gWhole / the opening may tell its nodes, and a request from before that is still read', () => {
  const pointed = { ...request, opening: { ...request.opening, nodes: ['cut'] } };
  assert.deepEqual(core.parseSubmarineDialogueRequest(pointed), pointed);
  const old = core.parseSubmarineDialogueRequest(request);
  assert.deepEqual(old, request);
  assert.ok(old.opening && !('nodes' in old.opening));
  for (const wrong of [null, 'cut', [7], [''], ['cut', 'cut'], Array.from({ length: core.CONTEXT_LIMITS.focus + 1 }, (_, index) => 'n' + index)])
    assert.throws(() => core.parseSubmarineDialogueRequest({ ...request, opening: { ...request.opening, nodes: wrong } }), core.CommandError, JSON.stringify(wrong));
});

test('a clipped opening must be the exact prefix of its source, and raw option lengths are bounded', () => {
  const long = { ...turn, text: '가'.repeat(399) + '😀다' };
  const given = { ...request, now: [long], pairs: [], opening: { id: long.id, text: '가'.repeat(399), cut: true } };
  assert.deepEqual(core.parseSubmarineDialogueRequest(given), given);
  assert.throws(() => core.parseSubmarineDialogueRequest({
    ...given, opening: { ...given.opening, text: '가' },
  }), core.CommandError);
  assert.throws(() => core.parseSubmarineDialogueResult({
    ...result, options: [{ number: 1, title: ' '.repeat(400) + '항목' }],
  }), core.CommandError);
});

test('gCarry / 카드를 거두는 말은 인용만 싣고 다른 칸이나 빈 인용은 거절한다', () => {
  const { edit: _edit, ...rest } = result;
  const withdraw = { quote: '그만둘게' };
  assert.deepEqual(core.parseSubmarineDialogueResult({ ...rest, withdraw }).withdraw, withdraw);
  for (const wrong of [null, {}, { quote: ' ' }, { quote: '그만둘게', proposal: 'p1' }])
    assert.throws(() => core.parseSubmarineDialogueResult({ ...rest, withdraw: wrong }), core.CommandError);
});

test('gCarry / 승낙과 정정의 편집을 받고, 질문·전환의 편집과 잘못된 중지 표시는 거절한다', () => {
  for (const act of ['supplement', 'correct'] as const)
    assert.equal(core.parseSubmarineDialogueResult({ ...result, acts: [{ ...result.acts[0], act }] }).acts[0].act, act);
  const stopped = { words: false, card: false, open: true };
  assert.deepEqual(core.parseSubmarineDialogueRequest({ ...request, stopped }).stopped, stopped);
  for (const wrong of [{ ...stopped, open: 'yes' }, { ...stopped, more: true }, { open: true }])
    assert.throws(() => core.parseSubmarineDialogueRequest({ ...request, stopped: wrong }), core.CommandError);
});
