import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeNode, runView, type FlowDoc, type FlowNode } from '@aflow/core';
import { Execution } from './execution.ts';
import type { StoredRunDetail } from './store.ts';

const now = '2026-12-30T08:00:00Z';
function start(node: Partial<FlowNode>, automated: true | undefined) {
  const board: FlowDoc = {
    flow: { id: 'actor-board', rev: 1, mode: 'concept', layout: 'LR', title: 'Actor test',
      created_at: now, updated_at: now },
    nodes: [normalizeNode({ id: 'step', title: 'Step', ...node })],
    edges: [],
  };
  const detail: StoredRunDetail = {
    run: { id: 'actor-run', flow_id: board.flow.id, flow_rev: board.flow.rev, status: 'running',
      inputs: {}, automated, created_by: '자동화', created_at: now, updated_at: now },
    snapshot: runView(board), steps: [], approvals: [], events: [],
  };
  const execution = new Execution(detail, [], detail.run.created_by, now, process.cwd(), () => false);
  execution.start();
  return detail;
}

test('only the automation startup batch gets automation actor provenance', () => {
  const ready = start({ kind: 'agent', agent: 'manual' }, true);
  assert.ok(ready.events.some(({ type }) => type === 'step_ready'));
  assert.ok(ready.events.every(({ actorKind }) => actorKind === 'automation'));

  const human = new Execution(ready, [], '자동화', now, process.cwd(), () => false);
  human.skipQueued();
  human.event('run_cancelled');
  assert.deepEqual(ready.events.slice(-2).map(({ actor, actorKind }) => [actor, actorKind]),
    [['자동화', undefined], ['자동화', undefined]]);

  const failed = start({ kind: 'task', run: ['fixture', '{{inputs.missing}}'] }, true);
  assert.deepEqual(failed.events.slice(-2).map(({ type, actorKind }) => [type, actorKind]),
    [['step_failed', 'automation'], ['run_failed', 'automation']]);

  const manual = start({ kind: 'agent', agent: 'manual' }, undefined);
  assert.ok(manual.events.every(({ actor, actorKind }) => actor === '자동화' && actorKind === undefined));
});
