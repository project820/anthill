import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  appendSubmarineMemory, findSubmarineMemoryOption, parseSubmarineMemoryEvents, type SubmarineMemoryEvent,
} from './submarineMemory.ts';

const listed: SubmarineMemoryEvent = {
  id: 'turn-1', kind: 'listed', rev: 2, epoch: 0, focus: ['node-1'],
  items: [{ number: 1, title: '검수', target: { kind: 'node', id: 'node-1' } }],
};
const proposed: SubmarineMemoryEvent = {
  id: 'turn-2', kind: 'proposed', rev: 2, epoch: 0, focus: ['node-1'], proposal: 'proposal-1', summary: '검수 단계 추가',
};
const stopped: SubmarineMemoryEvent = {
  id: 'turn-3', kind: 'stopped', rev: 2, epoch: 1, focus: [],
};
const saved: SubmarineMemoryEvent = {
  id: 'turn-4', kind: 'saved', rev: 3, epoch: 0, focus: ['node-2'],
  receipt: 'receipt-1', created: ['node-2'], touched: { nodes: ['node-1', 'node-2'], edges: ['edge-1'] },
};

test('최근 목록에서 순번을 찾고 중지·제안·판본 변경 후에는 오래된 선택을 쓰지 않는다', () => {
  const said: SubmarineMemoryEvent = { id: 'turn-5', kind: 'said', rev: 2, epoch: 0, text: '첫 번째', focus: [] };
  assert.deepEqual(findSubmarineMemoryOption([listed, said], 1, { rev: 2, epoch: 0 }), listed.items[0]);
  assert.equal(findSubmarineMemoryOption([listed, proposed], 1, { rev: 2, epoch: 0 }), undefined);
  assert.equal(findSubmarineMemoryOption([listed, stopped], 1, { rev: 2, epoch: 1 }), undefined);
  assert.equal(findSubmarineMemoryOption([listed], 1, { rev: 3, epoch: 0 }), undefined);
  assert.equal(findSubmarineMemoryOption([listed], 2, { rev: 2, epoch: 0 }), undefined);
});

test('기록 추가는 원본을 보존하고 최근 12개만 유지하며 같은 사건을 중복 기록하지 않는다', () => {
  const before: readonly SubmarineMemoryEvent[] = Object.freeze([listed]);
  const events = appendSubmarineMemory(before, proposed);
  assert.deepEqual(before, [listed]);
  assert.deepEqual(events, [listed, proposed]);
  assert.deepEqual(appendSubmarineMemory(events, { ...proposed, summary: '덮어쓰기' }), events);
  const many = Array.from({ length: 13 }, (_, i) => ({ ...listed, id: 'list-' + i })).reduce<SubmarineMemoryEvent[]>(appendSubmarineMemory, []);
  assert.equal(many.length, 12);
  assert.equal(many[0].id, 'list-1');
});

test('저장 영수증과 그 대상은 보존하고 제안이나 중지에 영수증을 붙이지 않는다', () => {
  assert.deepEqual(parseSubmarineMemoryEvents([listed, proposed, saved, stopped], 3), [listed, proposed, saved, stopped]);
  const invalid = [
    [{ ...proposed, receipt: 'receipt-1' }], [{ ...stopped, audio: 'data' }],
    [{ ...saved, receipt: undefined }], [{ ...saved, created: ['other'] }],
    [{ ...saved, touched: { nodes: ['node-2'], edges: [], board: 'board-1' } }],
  ];
  for (const events of invalid) assert.throws(() => parseSubmarineMemoryEvents(events, 3));
});
