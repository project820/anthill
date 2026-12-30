import { renderSubmarineSummary } from './submarineContext.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CommandError, matchesSubmarineContextEvidence, parseSubmarineContextReply, parseSubmarineContextRequest, parseSubmarineContextResult } from './index.ts';

const refused = (error: unknown) => error instanceof CommandError && error.code === 'invalid';
const request = { rev: 3, text: ' 왜 그렇게 했지? ', focus: ['a'], history: [{ role: 'user', text: '정리하자' }, { role: 'assistant', text: '1. 확인\n2. 제작', focus: ['a', 'b'] }], pending: '뒤에 추가 · 확인 → 제작' };

test('문맥 요청은 정해진 항목과 길이만 받고 번호 목록을 그대로 둔다', () => {
  const read = parseSubmarineContextRequest(request);
  assert.equal(read.text, '왜 그렇게 했지?');
  assert.deepEqual(read.history[1], { role: 'assistant', text: '1. 확인\n2. 제작', focus: ['a', 'b'] });
  assert.equal('pending' in parseSubmarineContextRequest({ ...request, pending: undefined }), false);
  for (const wrong of [
    null, [], {}, { ...request, audio: 'x' }, { ...request, rev: -1 }, { ...request, rev: 1.5 }, { ...request, text: ' ' }, { ...request, text: 'x'.repeat(1001) },
    { ...request, focus: 'a' }, { ...request, focus: [1] }, { ...request, focus: Array(13).fill('a') }, { ...request, history: Array(13).fill(request.history[0]) },
    { ...request, history: [{ role: 'system', text: 'x' }] }, { ...request, history: [{ role: 'user', text: 'x', draft: true }] }, { ...request, pending: 'x'.repeat(401) },
  ]) assert.throws(() => parseSubmarineContextRequest(wrong), refused, JSON.stringify(wrong)?.slice(0, 80));
});

test('답의 명령은 제안에만 있고 추가, 이름 변경, 연결뿐이다', () => {
  assert.deepEqual(parseSubmarineContextReply({ kind: 'answer', text: ' 네 ', focus: ['a', 'a'] }), { kind: 'answer', text: '네', focus: ['a'] });
  assert.deepEqual(parseSubmarineContextReply({ kind: 'propose', text: '넣겠습니다', focus: [], command: { type: 'add', kind: 'draft', title: '제작', after: 'a' } }).command, { type: 'add', kind: 'draft', title: '제작', after: 'a' });
  const propose = (command?: unknown) => ({ kind: 'propose', text: 'x', focus: [], command });
  for (const wrong of [
    propose(), propose({ type: 'undo' }), propose({ type: 'redo' }), propose({ type: 'delete', id: 'a' }), propose({ type: 'run' }),
    propose({ type: 'add', kind: 'agent', title: 'x' }), propose({ type: 'add', kind: 'note', title: 'x', at: { x: 1, y: 2 } }), propose({ type: 'rename', id: 'a', title: 'b', run: ['ls'] }),
    { kind: 'answer', text: 'x', focus: [], command: { type: 'rename', id: 'a', title: 'b' } }, { kind: 'tool', text: 'x', focus: [] }, { kind: 'answer', text: '', focus: [] },
    { kind: 'answer', text: 'x'.repeat(1201), focus: [] }, { kind: 'answer', text: 'x', focus: [], ops: [] },
  ]) assert.throws(() => parseSubmarineContextReply(wrong), refused, JSON.stringify(wrong).slice(0, 80));
});

test('받은 답은 모델 이름이 있어야 하고 등급은 없을 수 있다', () => {
  const result = { kind: 'answer', text: '네', focus: [], model: 'gpt-6-luna', elapsedMs: 12.5 };
  assert.deepEqual(parseSubmarineContextResult(result), result);
  assert.equal(parseSubmarineContextResult({ ...result, tier: 'priority' }).tier, 'priority');
  for (const wrong of [{ ...result, model: '' }, { ...result, elapsedMs: NaN }, { ...result, tier: 1 }, { ...result, raw: 'x' }]) assert.throws(() => parseSubmarineContextResult(wrong), refused);
});

test('구조화 사건을 보존하고 미래 판본과 임시 전사 항목을 거절한다', () => {
  const said = { kind: 'said', id: 'turn-1', rev: 2, epoch: 0, focus: ['a'], text: '접수 다음은?' };
  const listed = { kind: 'listed', id: 'turn-2', rev: 3, epoch: 0, focus: ['b'], items: [{ number: 1, title: '검수', target: { kind: 'edge', id: 'edge-a-b' } }] };
  const events = [said, listed];
  assert.deepEqual(parseSubmarineContextRequest({ ...request, events }).events, events);
  assert.deepEqual(parseSubmarineContextRequest({ ...request, events: [] }).events, []);
  for (const invalid of [
    [{ ...said, rev: 4 }], [{ ...said, partial: true }], [{ ...said, kind: 'partial' }],
    [said, { ...listed, id: said.id }], Array.from({ length: 13 }, (_, id) => ({ ...said, id: String(id) })),
  ]) assert.throws(() => parseSubmarineContextRequest({ ...request, events: invalid }), refused);
});

test('직전 답의 목록과 발화 근거를 구조로 받아 후보의 순서와 종류를 보존한다', () => {
  const reply = {
    kind: 'clarify', text: '어느 선에 넣을까요?', focus: ['b'],
    options: [
      { number: 1, title: '배송 완료', target: { kind: 'node', id: 'b' } },
      { number: 2, title: '승인됨', target: { kind: 'edge', id: 'e' } },
    ],
    evidence: { rev: 3, quote: '배송 다음에', targets: [{ kind: 'node', id: 'b' }] },
  };
  assert.deepEqual(parseSubmarineContextReply(reply), reply);
  assert.deepEqual(parseSubmarineContextResult({ ...reply, model: 'gpt-6-luna', elapsedMs: 0 }), { ...reply, model: 'gpt-6-luna', elapsedMs: 0 });
  for (const invalid of [
    { ...reply, options: [reply.options[0], reply.options[0]] }, { ...reply, options: [{ ...reply.options[0], number: 2 }] },
    { ...reply, options: [{ ...reply.options[0], target: { kind: 'proposal', id: 'b' } }] },
    { ...reply, evidence: { ...reply.evidence, rev: -1 } }, { ...reply, evidence: { ...reply.evidence, quote: '' } },
    { ...reply, kind: 'unsupported' }, { ...reply, kind: 'unsupported', options: undefined, command: { type: 'rename', id: 'b', title: '배송' } },
  ]) assert.throws(() => parseSubmarineContextReply(invalid), refused);
  const unsupported = { kind: 'unsupported', text: '그 작업은 지원하지 않습니다.', focus: [] };
  assert.deepEqual(parseSubmarineContextReply(unsupported), unsupported);
});

test('문맥 답의 묶음은 기존 명령 파서를 거치고 내부 좌표까지 거절한다', () => {
  const plan = { type: 'plan', steps: [
    { type: 'insert', edge: 'e-a-b', source: 'a', target: 'b', kind: 'draft', title: 'X' },
    { type: 'insert', edge: '$1', source: '$1', target: 'b', kind: 'draft', title: 'Y' },
  ] };
  const reply = { kind: 'propose', text: '두 단계를 넣겠습니다.', focus: ['a', 'b'], command: plan };
  assert.deepEqual(parseSubmarineContextReply(reply), reply);
  assert.deepEqual(parseSubmarineContextResult({ ...reply, model: 'gpt-6-luna', elapsedMs: 8 }).command, plan);
  for (const invalid of [
    { ...plan, steps: [] }, { ...plan, steps: [plan] }, { ...plan, steps: [{ type: 'undo' }] },
    { ...plan, steps: [{ type: 'add', kind: 'note', title: 'X', at: { x: 1, y: 2 } }] },
    { ...plan, steps: [{ type: 'rename', id: '$1', title: 'X' }, plan.steps[0]] },
  ]) assert.throws(() => parseSubmarineContextReply({ ...reply, command: invalid }), refused);
});

test('발화 근거는 실제 발화의 연속 구간과 같은 보드 판본에 맞아야 한다', () => {
  const evidence = { rev: 3, quote: '배송 다음에' }, request = { rev: 3, text: '배송 다음에 검수 단계 넣어' };
  assert.equal(matchesSubmarineContextEvidence(evidence, request), true);
  assert.equal(matchesSubmarineContextEvidence({ ...evidence, rev: 2 }, request), false);
  assert.equal(matchesSubmarineContextEvidence({ ...evidence, quote: '다음에 배송' }, request), false);
  assert.equal(matchesSubmarineContextEvidence({ ...evidence, quote: '' }, request), false);
});

test('receipt presentation changes operation labels and keeps original operands intact', () => {
  const literal = '원문 / 연결 · 끝 → {0}';
  const steps = [{ summary: '생각 추가 · ' + literal }, { summary: '이름 변경 · 기존 → 새 이름' }];
  const stored = steps.map(({ summary }) => summary).join(' / ');
  const visible = renderSubmarineSummary('en', stored, steps);
  assert.equal(visible, 'Add draft · ' + literal + ' / Rename · 기존 → 새 이름');
  assert.equal(renderSubmarineSummary('ko', 'Add draft · ' + literal), steps[0].summary);
  assert.equal(renderSubmarineSummary('en', '되돌리기 · ' + steps[0].summary), 'Undo · Add draft · ' + literal);
  assert.equal(steps[0].summary, '생각 추가 · ' + literal);
});
