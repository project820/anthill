import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { StepDoing } from '@aflow/core';
import { follow } from './adapters/doing.ts';

const read = (agent: 'codex' | 'claude', events: unknown[]) => {
  const told: StepDoing[] = [], line = follow(agent, (doing) => told.push(doing));
  const kept = events.map((event) => line(typeof event === 'string' ? event : JSON.stringify(event)));
  return { told: told.map(({ phase, about }) => [phase, ...about]), kept };
};
const block = (content_block: object, more = {}) => ({ type: 'stream_event', event: { type: 'content_block_start', content_block }, ...more });
const use = (name: string, input: object) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } });

test('Claude가 하는 일을 순서대로 알리고, 답이 든 줄만 남긴다', () => {
  const { told, kept } = read('claude', [{ type: 'system' }, block({ type: 'thinking' }), use('WebSearch', { query: '부산  실내' }), { type: 'user' }, block({ type: 'thinking' }),
    use('WebFetch', { url: 'https://www.busan.go.kr/a?b' }), use('WebSearch', { query: '부산 실내' }), block({ type: 'tool_use', name: 'WebSearch' }, { parent_tool_use_id: 'x' }),
    block({ type: 'tool_use', name: 'StructuredOutput' }), { type: 'user' }, { type: 'result', structured_output: { answer: '답' } }]);
  assert.deepEqual(told, [['thinking'], ['searching', '부산 실내'], ['thinking', '부산 실내'], ['searching', '부산 실내', 'busan.go.kr'], ['writing', '부산 실내', 'busan.go.kr']]);
  assert.deepEqual(kept.map(Number).join(''), '00000000001');
});

test('Codex가 하는 일을 알리고, 멈춘 이유만 남긴다. 모르는 줄은 답을 막지 않는다', () => {
  const { told, kept } = read('codex', [{ type: 'turn.started' }, { type: 'item.started', item: { type: 'web_search', query: '' } }, { type: 'item.completed', item: { type: 'web_search', action: { queries: ['날씨'] } } },
    { type: 'item.completed', item: { type: 'agent_message', text: '{}' } }, { type: 'item.completed' }, { type: 'item.completed', item: { type: 'web_search', action: { queries: 3 } } }, 'null', '깨진 줄', { type: 'turn.failed', error: { message: '한도' } }]);
  assert.deepEqual(told, [['thinking'], ['searching'], ['searching', '날씨'], ['thinking', '날씨'], ['writing', '날씨']]);
  assert.deepEqual(kept.map(Number).join(''), '000000111');
});
