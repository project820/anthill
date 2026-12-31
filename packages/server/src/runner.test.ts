import { decideCommand } from './confirm.fixture.ts';
import { sampleContactFlow } from '../../core/src/sample.fixture.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as pause } from 'node:timers/promises';
import { test } from 'node:test';
import { applyOps, normalizeEdge, normalizeNode, runView, type FlowDoc, type FlowNode, type Op, type RunDetail, type StepPacket } from '@aflow/core';
import { Execution } from './execution.ts';
import { Store } from './store.ts';
import { Runner } from './runner.ts';

function fixture(ops: Op[], options?: ConstructorParameters<typeof Runner>[1], store = new Store(':memory:')) {
  const runner = new Runner(store, options);
  const doc = testDoc(ops);
  store.saveDoc(doc);
  return { store, runner, doc };
}

function testDoc(ops: Op[]) {
  return applyOps(sampleContactFlow(), [
    ...['check_contact', 'has_contact', 'read_card', 'approve', 'register'].map((id) => ({ op: 'node.delete' as const, id })),
    ...ops,
  ]);
}

function executionFor(doc: FlowDoc) {
  const ts = new Date(0).toISOString();
  return new Execution({
    run: { id: 'run', flow_id: doc.flow.id, flow_rev: doc.flow.rev, status: 'running', inputs: { again: true },
      created_by: 'test', created_at: ts, updated_at: ts },
    snapshot: doc, steps: [], approvals: [], events: [],
  }, [], 'test', ts, process.cwd(), () => false);
}

function countLookups(execution: Execution, name: string) {
  const index: Map<unknown, unknown> | undefined = Reflect.get(execution, name);
  if (!index) return () => 0;
  const original = index.get.bind(index);
  let lookups = 0;
  index.get = (key) => {
    lookups++;
    return original(key);
  };
  return () => lookups;
}

function eventOrder(detail: RunDetail) {
  return detail.events.map(({ type, node_id, visit }) => [type, node_id, visit]);
}

function autoRetryOps(visits: number): Op[] {
  return [
    { op: 'node.add', node: { id: 'loop', kind: 'decision', join: 'any', max_visits: visits,
      rule: 'inputs.again', outcomes: ['true', 'false'] } },
    { op: 'edge.add', edge: { id: 'startloop', source: 'start', target: 'loop' } },
    { op: 'edge.add', edge: { id: 'again', source: 'loop', target: 'loop', when: 'true' } },
    { op: 'edge.add', edge: { id: 'end', source: 'loop', target: 'end', when: 'false' } },
  ];
}

test('즉시 자기 루프의 방문 인덱스 조회는 방문 수의 두 배에 약 네 배 이하다', () => {
  function measure(visits: number) {
    const execution = executionFor(testDoc(autoRetryOps(visits)));
    const visitReads = countLookups(execution, 'visits');
    const childReads = countLookups(execution, 'children');
    execution.start();
    assert.equal(execution.detail.run.status, 'failed');
    assert.match(JSON.stringify(execution.detail.events.at(-1)?.payload), /max_visits/);
    assert.equal(execution.detail.steps.filter((step) => step.node_id === 'loop').length, visits);
    return visitReads() + childReads();
  }
  const single = measure(128);
  const doubled = measure(256);
  assert.ok(single > 0 && doubled <= 4.05 * single, `128: ${single}, 256: ${doubled}`);
});

test('병렬 AND 합류가 활성 경로의 연결 조회를 공유한다', () => {
  function measure(branches: number) {
    const ops = Array.from({ length: branches }, (_, i): Op[] => [
      { op: 'node.add', node: { id: `branch${i}`, kind: 'gate', gate: 'or' } },
      { op: 'node.add', node: { id: `join${i}`, kind: 'gate', gate: 'and' } },
      { op: 'edge.add', edge: { id: `seed${i}`, source: 'seed', target: `join${i}` } },
      { op: 'edge.add', edge: { id: `prepare${i}`, source: 'prepare', target: `branch${i}` } },
      { op: 'edge.add', edge: { id: `branch${i}`, source: `branch${i}`, target: `join${i}` } },
      { op: 'edge.add', edge: { id: `finish${i}`, source: `join${i}`, target: 'end' } },
    ]).flat();
    const execution = executionFor(testDoc([
      { op: 'node.add', node: { id: 'seed', kind: 'gate', gate: 'or' } },
      { op: 'node.add', node: { id: 'prepare', kind: 'agent', agent: 'manual' } },
      { op: 'edge.add', edge: { id: 'startseed', source: 'start', target: 'seed' } },
      { op: 'edge.add', edge: { id: 'startprepare', source: 'start', target: 'prepare' } },
      ...ops,
    ]));
    const reads = countLookups(execution, 'outgoing');
    execution.start();
    assert.equal(execution.pending.length, branches);
    assert.equal(execution.detail.run.status, 'running');
    return reads();
  }
  const single = measure(96);
  const doubled = measure(192);
  assert.ok(single > 0 && doubled <= 2.2 * single, `96: ${single}, 192: ${doubled}`);
});

test('자기 루프의 실행 이벤트 순서를 유지한다', () => {
  const execution = executionFor(testDoc(autoRetryOps(3)));
  execution.start();
  assert.deepEqual(eventOrder(execution.detail), [
    ['run_created', null, null], ['step_done', 'start', 1], ['step_done', 'loop', 1],
    ['step_done', 'loop', 2], ['step_done', 'loop', 3], ['run_failed', 'loop', 3],
  ]);
});

test('병렬 OR와 AND의 실행 이벤트 순서를 유지한다', async () => {
  const work = (node: string) => ['step_claimed', 'step_submitted', 'step_done'].map((type) => [type, node, 1]);
  for (const gate of ['or', 'and'] as const) {
    const { store, runner, doc } = parallelRetry(gate);
    try {
      const rid = runner.create(doc, {}, 'test').run.id;
      submit(runner, rid, {});
      submit(runner, rid, {});
      const done = submit(runner, rid, { outcome: 'end' });
      const joined = [['step_done', 'merge', 1], ['step_ready', 'retry', 1]];
      assert.deepEqual(eventOrder(done), [
        ['run_created', null, null], ['step_done', 'start', 1], ['step_done', 'fork', 1],
        ['step_ready', 'right', 1], ['step_ready', 'left', 1], ...work('right'),
        ...(gate === 'or' ? [...joined, ...work('left'), ['arrival_ignored', 'merge', 1]] : [...work('left'), ...joined]),
        ...work('retry'), ['step_done', 'end', 1], ['run_completed', null, null],
      ]);
    } finally {
      await runner.close();
      store.close();
    }
  }
});

test('AND 합류는 자기 자신을 통과해야 하는 입력을 기다리지 않는다', async () => {
  const { store, runner, doc } = fixture([
    { op: 'node.add', node: { id: 'seed', kind: 'agent', agent: 'manual' } },
    { op: 'node.add', node: { id: 'merge', kind: 'decision', join: 'all', max_visits: 2,
      outcomes: ['true', 'false'], rule: 'inputs.again == true' } },
    { op: 'node.add', node: { id: 'loop', kind: 'agent', agent: 'manual' } },
    { op: 'edge.add', edge: { id: 'startseed', source: 'start', target: 'seed' } },
    { op: 'edge.add', edge: { id: 'seedmerge', source: 'seed', target: 'merge' } },
    { op: 'edge.add', edge: { id: 'mergeloop', source: 'merge', target: 'loop', when: 'true' } },
    { op: 'edge.add', edge: { id: 'loopmerge', source: 'loop', target: 'merge' } },
    { op: 'edge.add', edge: { id: 'finish', source: 'merge', target: 'end', when: 'false' } },
  ]);
  try {
    const rid = runner.create(doc, { again: false }, 'test').run.id;
    const done = submit(runner, rid, {});
    assert.equal(done.run.status, 'completed');
    assert.deepEqual(done.steps.map(({ node_id }) => node_id), ['start', 'seed', 'merge', 'end']);
  } finally {
    await runner.close();
    store.close();
  }
});

function submit(runner: Runner, rid: string, response: { output?: unknown; outcome?: string; error?: string }) {
  const { packet } = runner.next(rid, 'test');
  assert.ok(packet);
  return runner.submit(rid, packet.node_id, 'test', {
    ...response, lease_token: packet.lease_token, submission_id: randomUUID(),
  }).run;
}

test('병렬 all 합류는 활성 입력을 기다리고 any 합류의 중복 도착은 무시한다', async () => {
  for (const join of ['all', 'any'] as const) {
    const {store, runner, doc} = fixture([
      ...['left', 'right', 'merge'].map((id) => ({
        op: 'node.add' as const, node: { id, kind: 'agent' as const, agent: 'manual' as const, join },
      })),
      ...[['start', 'left'], ['start', 'right'], ['left', 'merge'], ['right', 'merge'], ['merge', 'end']]
        .map(([source, target]) => ({ op: 'edge.add' as const, edge: { id: source + target, source, target } })),
    ]);
    try {
      const rid = runner.create(doc, {}, 'test').run.id;
      const left = runner.next(rid, 'test').packet!;
      const right = runner.next(rid, 'test').packet!;
      assert.equal(left.node_id, 'left');
      assert.equal(right.node_id, 'right');
      const detail = runner.submit(rid, left.node_id, 'test', {
        lease_token: left.lease_token, submission_id: 'left',
      }).run;
      assert.equal(detail.steps.some((s) => s.node_id === 'merge'), join === 'any');
      if (join === 'any') submit(runner, rid, {});
      runner.submit(rid, right.node_id, 'test', { lease_token: right.lease_token, submission_id: 'right' });
      if (join === 'all') submit(runner, rid, {});
      assert.equal(runner.get(rid).run.status, 'completed');
      assert.equal(runner.get(rid).steps.filter((s) => s.node_id === 'merge').length, 1);
    } finally {
      await runner.close();
      store.close();
    }
  }
});

test('되돌림은 새 방문을 만들며 retry_max와 max_visits를 강제한다', async () => {
  const { store, runner, doc } = fixture([
    {op: 'node.add', node: { id: 'retry', kind: 'decision', agent: 'manual', join: 'any', outcomes: ['again','end'], max_visits: 2, retry_max: 2 }},
    {op: 'edge.add', edge: { id: 's', source: 'start', target: 'retry' }},
    {op: 'edge.add', edge: { id: 'r', source: 'retry', target: 'retry', when: 'again' }},
    {op: 'edge.add', edge: { id: 'e', source: 'retry', target: 'end', when: 'end' }},
  ]);
  try {
    const rid = runner.create(doc, {}, 'test').run.id;
    const retried = submit(runner, rid, { error: 'temporary' });
    assert.equal(retried.steps.at(-1)?.status, 'ready');
    const repeated = submit(runner, rid, { outcome: 'again' });
    assert.equal(repeated.steps.at(-1)?.visit, 2);
    assert.equal(repeated.steps.at(-1)?.attempt, 0);
    const failed = submit(runner, rid, { outcome: 'again' });
    assert.equal(failed.run.status, 'failed');
    assert.match(JSON.stringify(failed.events.at(-1)), /max_visits/);
  } finally {
    await runner.close();
    store.close();
  }
});

test('두 노드 루프에서 대상의 직전 방문에서 이어진 단계는 새 방문을 연다', async () => {
  const { store, runner, doc } = fixture([
    { op: 'node.add', node: { id: 'work', kind: 'agent', agent: 'manual', join: 'any', max_visits: 2 } },
    { op: 'node.add', node: { id: 'retry', kind: 'decision', agent: 'manual', outcomes: ['again', 'end'], max_visits: 2 } },
    { op: 'edge.add', edge: { id: 's', source: 'start', target: 'work' } },
    { op: 'edge.add', edge: { id: 'w', source: 'work', target: 'retry' } },
    { op: 'edge.add', edge: { id: 'r', source: 'retry', target: 'work', when: 'again' } },
    { op: 'edge.add', edge: { id: 'e', source: 'retry', target: 'end', when: 'end' } },
  ], { now: () => 0 });
  try {
    const rid = runner.create(doc, {}, 'test').run.id;
    submit(runner, rid, {});
    assert.equal(submit(runner, rid, { outcome: 'again' }).steps.at(-1)?.visit, 2);
    submit(runner, rid, {});
    const done = submit(runner, rid, { outcome: 'end' });
    assert.equal(done.run.status, 'completed');
    for (const id of ['work', 'retry']) {
      assert.deepEqual(done.steps.filter((step) => step.node_id === id).map((step) => step.visit), [1, 2]);
    }
  } finally {
    await runner.close();
    store.close();
  }
});

function parallelRetry(gate: 'or' | 'and', maxVisits = 2, delayed = false, store?: Store) {
  return fixture([
    { op: 'node.add', node: { id: 'fork', kind: 'gate', gate: 'or', max_visits: 2 } },
    ...['left', 'right'].map((id): Op => ({
      op: 'node.add', node: { id, kind: 'agent', agent: 'manual', max_visits: 2 },
    })),
    { op: 'node.add', node: { id: 'merge', kind: 'gate', gate, max_visits: maxVisits } },
    { op: 'node.add', node: { id: 'retry', kind: 'decision', agent: 'manual', outcomes: ['again', 'end'], max_visits: 2 } },
    ...(delayed ? [{ op: 'node.add', node: { id: 'prepare', kind: 'agent', agent: 'manual', max_visits: 2 } } satisfies Op] : []),
    ...[['start', 'fork'], ...(delayed
      ? [['fork', 'left'], ['fork', 'prepare'], ['prepare', 'right']]
      : [['fork', 'right'], ['fork', 'left']]),
      ['left', 'merge'], ['right', 'merge'], ['merge', 'retry']]
      .map(([source, target]): Op => ({ op: 'edge.add', edge: { id: source + target, source, target } })),
    { op: 'edge.add', edge: { id: 'r', source: 'retry', target: 'fork', when: 'again' } },
    { op: 'edge.add', edge: { id: 'e', source: 'retry', target: 'end', when: 'end' } },
  ], { now: () => 0 }, store);
}

test('순환 OR 합류에 늦게 도착한 병렬 입력은 하류를 다시 실행하지 않는다', async () => {
  const { store, runner, doc } = parallelRetry('or', 1);
  try {
    const rid = runner.create(doc, {}, 'test').run.id;
    const right = runner.next(rid, 'test').packet!;
    const left = runner.next(rid, 'test').packet!;
    assert.equal(right.node_id, 'right');
    assert.equal(left.node_id, 'left');
    runner.submit(rid, left.node_id, 'test', { lease_token: left.lease_token, submission_id: 'left' });
    assert.equal(submit(runner, rid, { outcome: 'end' }).run.status, 'running');
    const done = runner.submit(rid, right.node_id, 'test', {
      lease_token: right.lease_token, submission_id: 'right',
    }).run;
    assert.equal(done.run.status, 'completed');
    for (const id of ['merge', 'retry']) assert.equal(done.steps.filter((step) => step.node_id === id).length, 1);
    assert.deepEqual(done.events.find((event) => event.type === 'arrival_ignored')?.payload, {
      edge: 'rightmerge', source: { node_id: 'right', visit: 1 }, target: { node_id: 'merge', visit: 1 }, reason: 'late',
    });
  } finally {
    await runner.close();
    store.close();
  }
});

test('재시도가 갈림길로 돌아오면 대체된 첫 회차 OR 입력의 제출을 거절한다', async () => {
  const { store, runner, doc } = parallelRetry('or');
  try {
    const rid = runner.create(doc, {}, 'test').run.id;
    const right = runner.next(rid, 'test').packet!;
    assert.equal(right.node_id, 'right');
    submit(runner, rid, {});
    const retried = submit(runner, rid, { outcome: 'again' });
    assert.ok(retried.steps.some((step) => step.node_id === 'left' && step.visit === 2 && step.status === 'ready'));
    assert.equal(retried.steps.find((step) => step.node_id === 'right' && step.visit === 1)?.status, 'superseded');
    const rightAgain = runner.next(rid, 'test').packet!;
    assert.equal(rightAgain.node_id, 'right');
    assert.throws(() => runner.submit(rid, right.node_id, 'test', {
      lease_token: right.lease_token, submission_id: 'right-first',
    }), { status: 409, message: '대체된 단계에는 결과를 제출할 수 없습니다.' });
    const late = runner.get(rid);
    assert.equal(late.events.filter((event) => event.type === 'step_superseded_submit').at(-1)?.visit, 1);
    assert.equal(late.steps.filter((step) => step.node_id === 'merge').length, 1);
    const second = submit(runner, rid, {});
    assert.ok(second.steps.some((step) => step.node_id === 'merge' && step.visit === 2));
    assert.equal(second.steps.find((step) => step.node_id === 'right' && step.visit === 2)?.status, 'claimed');
    runner.submit(rid, rightAgain.node_id, 'test', { lease_token: rightAgain.lease_token, submission_id: 'right-second' });
    assert.equal(submit(runner, rid, { outcome: 'end' }).run.status, 'completed');
  } finally {
    await runner.close();
    store.close();
  }
});

test('순환 OR 합류를 지난 뒤 활성화된 첫 회차의 병렬 입력도 무시한다', async () => {
  const { store, runner, doc } = parallelRetry('or', 1, true);
  try {
    const rid = runner.create(doc, {}, 'test').run.id;
    assert.equal(submit(runner, rid, {}).steps.find((step) => step.node_id === 'left')?.status, 'done');
    assert.equal(submit(runner, rid, {}).steps.find((step) => step.node_id === 'prepare')?.status, 'done');
    assert.equal(submit(runner, rid, { outcome: 'end' }).run.status, 'running');
    const done = submit(runner, rid, {});
    assert.equal(done.run.status, 'completed');
    assert.equal(done.steps.filter((step) => step.node_id === 'merge').length, 1);
    assert.equal(done.events.find((event) => event.type === 'arrival_ignored')?.node_id, 'merge');
  } finally {
    await runner.close();
    store.close();
  }
});

test('첫 AND 방문은 아직 생성되지 않은 입력으로 갈 수 있는 활성 분기를 기다린다', async () => {
  const { store, runner, doc } = parallelRetry('and', 2, true);
  try {
    const rid = runner.create(doc, {}, 'test').run.id;
    const left = submit(runner, rid, {});
    assert.ok(!left.steps.some((step) => step.node_id === 'merge'));
    assert.equal(left.steps.find((step) => step.node_id === 'prepare')?.status, 'ready');
    assert.deepEqual(store.pendingJoins(rid).find((step) => step.node_id === 'merge')?.from, [
      { node_id: 'left', visit: 1, edge: 'leftmerge' },
    ]);
    submit(runner, rid, {});
    const joined = submit(runner, rid, {}).steps.find((step) => step.node_id === 'merge');
    assert.deepEqual(joined?.from, [
      { node_id: 'left', visit: 1, edge: 'leftmerge' }, { node_id: 'right', visit: 1, edge: 'rightmerge' },
    ]);
    submit(runner, rid, { outcome: 'again' });
    const waiting = submit(runner, rid, {});
    assert.deepEqual(waiting.steps.filter((step) => step.node_id === 'merge').map((step) => step.visit), [1]);
    assert.deepEqual(waiting.steps.filter((step) => step.node_id === 'right').map((step) => step.visit), [1]);
    assert.equal(waiting.steps.find((step) => step.node_id === 'prepare' && step.visit === 2)?.status, 'ready');
    submit(runner, rid, {});
    const second = submit(runner, rid, {}).steps.find((step) => step.node_id === 'merge' && step.visit === 2);
    assert.deepEqual(second?.from, [
      { node_id: 'left', visit: 2, edge: 'leftmerge' }, { node_id: 'right', visit: 2, edge: 'rightmerge' },
    ]);
    assert.equal(submit(runner, rid, { outcome: 'end' }).run.status, 'completed');
  } finally {
    await runner.close();
    store.close();
  }
});

test('AND 합류를 우회한 재시도는 첫 회차에 대기 중이던 도착을 지운다', async () => {
  const { store, runner, doc } = parallelRetry('and', 2, true);
  try {
    const retryDoc = applyOps(doc, [
      { op: 'node.update', id: 'left', set: { kind: 'decision', outcomes: ['again', 'join'] } },
      { op: 'edge.update', id: 'leftmerge', set: { when: 'join' } },
      { op: 'edge.add', edge: { id: 'retry-before-join', source: 'left', target: 'fork', when: 'again' } },
    ]);
    const rid = runner.create(retryDoc, {}, 'test').run.id;
    const left = runner.next(rid, 'test').packet!;
    assert.equal(left.node_id, 'left');
    assert.equal(submit(runner, rid, {}).steps.find((step) => step.node_id === 'prepare')?.status, 'done');
    submit(runner, rid, {});
    assert.deepEqual(store.pendingJoins(rid).find((step) => step.node_id === 'merge')?.from, [
      { node_id: 'right', visit: 1, edge: 'rightmerge' },
    ]);
    runner.submit(rid, left.node_id, 'test', {
      outcome: 'again', lease_token: left.lease_token, submission_id: 'left-first',
    });
    assert.ok(!store.pendingJoins(rid).some((step) => step.node_id === 'merge'));
    const joined = submit(runner, rid, { outcome: 'join' }).steps.find((step) => step.node_id === 'merge');
    assert.equal(joined?.visit, 1);
    assert.deepEqual(joined?.from, [
      { node_id: 'left', visit: 2, edge: 'leftmerge' },
    ]);
    assert.equal(submit(runner, rid, { outcome: 'end' }).run.status, 'completed');
  } finally {
    await runner.close();
    store.close();
  }
});

test('조건을 선택한 되돌림은 병렬로 먼저 끝난 단계를 다시 연다', async () => {
  const { store, runner, doc } = fixture([
    { op: 'node.add', node: { id: 'source', kind: 'decision', agent: 'manual', join: 'any', max_visits: 4, outcomes: ['retry', 'end'],
      outputs: [{ id: 'retry', label: '재시도', when: 'retry' }, { id: 'end', label: '완료', when: 'end' }] } },
    { op: 'node.add', node: { id: 'target', kind: 'decision', agent: 'manual', join: 'any', max_visits: 4, outcomes: ['continue', 'end'] } },
    { op: 'edge.add', edge: { id: 'e0', source: 'start', target: 'source' } },
    { op: 'edge.add', edge: { id: 'e1', source: 'start', target: 'target' } },
    { op: 'edge.add', edge: { id: 'e2', source: 'source', target: 'target', source_port: 'retry' } },
    { op: 'edge.add', edge: { id: 'e3', source: 'source', target: 'end', source_port: 'end' } },
    { op: 'edge.add', edge: { id: 'e4', source: 'target', target: 'source', when: 'continue' } },
    { op: 'edge.add', edge: { id: 'e5', source: 'target', target: 'end', when: 'end' } },
  ]);
  try {
    const rid = runner.create(doc, {}, 'test').run.id;
    const source = runner.next(rid, 'test').packet!;
    assert.equal(source.node_id, 'source');
    submit(runner, rid, { outcome: 'end' });
    const retried = runner.submit(rid, source.node_id, 'test', {
      outcome: 'retry', lease_token: source.lease_token, submission_id: 'source',
    }).run;
    assert.equal(retried.run.status, 'running');
    assert.deepEqual(retried.steps.filter((step) => step.node_id === 'target').map((step) => [step.visit, step.status]), [
      [1, 'done'], [2, 'ready'],
    ]);
  } finally {
    await runner.close();
    store.close();
  }
});

test('분기에서 조건부로 늦게 도착한 입력은 이전 합류를 다시 열지 않고 조건을 기록한다', async () => {
  const { store, runner, doc } = fixture([
    { op: 'node.add', node: { id: 'source', kind: 'decision', agent: 'manual', outcomes: ['retry'] } },
    { op: 'node.add', node: { id: 'target', kind: 'gate', gate: 'or' } },
    { op: 'edge.add', edge: { id: 's', source: 'start', target: 'source' } },
    { op: 'edge.add', edge: { id: 't', source: 'start', target: 'target' } },
    { op: 'edge.add', edge: { id: 'late', source: 'source', target: 'target', when: 'retry' } },
    { op: 'edge.add', edge: { id: 'e', source: 'target', target: 'end' } },
  ]);
  try {
    const rid = runner.create(doc, {}, 'test').run.id;
    const done = submit(runner, rid, { outcome: 'retry' });
    assert.equal(done.run.status, 'completed');
    assert.equal(done.steps.filter((step) => step.node_id === 'target').length, 1);
    assert.deepEqual(done.events.find((event) => event.type === 'arrival_ignored')?.payload, {
      edge: 'late', source: { node_id: 'source', visit: 1 }, target: { node_id: 'target', visit: 1 },
      reason: 'late', when: 'retry',
    });
  } finally {
    await runner.close();
    store.close();
  }
});

test('AND 대기 중인 분기가 다른 출구를 고르면 도착 없이도 합류 준비를 다시 확인한다', async () => {
  const { store, runner, doc } = fixture([
    { op: 'node.add', node: { id: 'left', kind: 'agent', agent: 'manual' } },
    { op: 'node.add', node: { id: 'choose', kind: 'decision', agent: 'manual', outcomes: ['branch', 'skip'] } },
    { op: 'node.add', node: { id: 'right', kind: 'agent', agent: 'manual' } },
    { op: 'node.add', node: { id: 'merge', kind: 'gate', gate: 'and' } },
    ...[['start', 'left'], ['start', 'choose'], ['left', 'merge'], ['right', 'merge'], ['merge', 'end']]
      .map(([source, target]): Op => ({ op: 'edge.add', edge: { id: source + target, source, target } })),
    { op: 'edge.add', edge: { id: 'branch', source: 'choose', target: 'right', when: 'branch' } },
    { op: 'edge.add', edge: { id: 'skip', source: 'choose', target: 'end', when: 'skip' } },
  ]);
  try {
    const rid = runner.create(doc, {}, 'test').run.id;
    assert.ok(!submit(runner, rid, {}).steps.some((step) => step.node_id === 'merge'));
    const done = submit(runner, rid, { outcome: 'skip' });
    assert.equal(done.run.status, 'completed');
    assert.deepEqual(done.steps.find((step) => step.node_id === 'merge')?.from, [
      { node_id: 'left', visit: 1, edge: 'leftmerge' },
    ]);
  } finally {
    await runner.close();
    store.close();
  }
});

test('대기 합류만 서로 기다리면 교착 이벤트를 남기고 실행을 실패 처리한다', async () => {
  const { store, runner, doc } = fixture([
    { op: 'node.add', node: { id: 'seed', kind: 'agent', agent: 'manual' } },
    { op: 'node.add', node: { id: 'first', kind: 'gate', gate: 'and', max_visits: 2 } },
    { op: 'node.add', node: { id: 'second', kind: 'gate', gate: 'and' } },
    ...[['start', 'seed'], ['seed', 'first'], ['seed', 'second'], ['first', 'second'], ['second', 'first'], ['second', 'end']]
      .map(([source, target]): Op => ({ op: 'edge.add', edge: { id: source + target, source, target } })),
  ]);
  try {
    const rid = runner.create(doc, {}, 'test').run.id;
    const result = submit(runner, rid, {});
    assert.equal(result.run.status, 'failed');
    assert.deepEqual(result.events.find((event) => event.type === 'join_deadlock')?.payload, {
      pending: [{ node_id: 'first', visit: 1 }, { node_id: 'second', visit: 1 }],
    });
  } finally {
    await runner.close();
    store.close();
  }
});

function externalRetryOps(run: string[]): Op[] {
  return [
    { op: 'node.add', node: { id: 'fork', kind: 'gate', gate: 'or', max_visits: 2 } },
    { op: 'node.add', node: { id: 'retry', kind: 'decision', agent: 'manual', max_visits: 2, outcomes: ['again', 'end'] } },
    { op: 'node.add', node: { id: 'command', kind: 'task', effects: 'external', max_visits: 2, run } },
    ...[['start', 'fork'], ['fork', 'retry'], ['fork', 'command'], ['command', 'end']]
      .map(([source, target]): Op => ({ op: 'edge.add', edge: { id: source + target, source, target } })),
    { op: 'edge.add', edge: { id: 'again', source: 'retry', target: 'fork', when: 'again' } },
    { op: 'edge.add', edge: { id: 'end', source: 'retry', target: 'end', when: 'end' } },
  ];
}

async function until(check: () => boolean) {
  const deadline = Date.now() + 4_000;
  while (!check() && Date.now() < deadline) await pause(10);
  assert.ok(check(), 'expected state did not arrive before the deadline');
}

test('옛 실행을 재방문하면 외부 작업의 이전 승인 전체를 갱신한다', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'aflow-legacy-approval-'));
  const path = join(folder, 'run.db');
  const { store, runner, doc } = fixture([
    ...externalRetryOps(['/bin/echo', 'old approval']),
    { op: 'node.add', node: { id: 'independent', kind: 'task', effects: 'external', run: ['/bin/echo', 'independent'] } },
    { op: 'edge.add', edge: { id: 'independent-start', source: 'start', target: 'independent' } },
    { op: 'edge.add', edge: { id: 'independent-end', source: 'independent', target: 'end' } },
  ], undefined, new Store(path));
  const created = runner.create(doc, {}, 'test');
  const rid = created.run.id;
  await runner.close();
  store.close();
  const db = new DatabaseSync(path);
  db.exec("UPDATE steps SET json = json_remove(json, '$.from')");
  db.close();
  const restored = new Store(path);
  const resumed = new Runner(restored);
  try {
    resumed.recover();
    const retried = submit(resumed, rid, { outcome: 'again' });
    assert.equal(retried.steps.find((step) => step.node_id === 'command' && step.visit === 2)?.status, 'waiting_approval');
    for (const old of created.approvals) {
      assert.throws(() => resumed.decide(rid, old.node_id, 'test', 'approved', old.args_hash, 1), { status: 409 });
      const current = resumed.get(rid).approvals.filter((item) => item.node_id === old.node_id).at(-1);
      assert.equal(current?.requires_reapproval, true);
    }
    assert.ok(!resumed.get(rid).events.some((event) => event.type === 'effect_done' && event.visit === 1));
  } finally {
    await resumed.close();
    restored.close();
    rmSync(folder, { recursive: true, force: true });
  }
});

test('같은 배치의 OR 두 번째 도착은 인과 관계를 만들지 않는다', async () => {
  const { store, runner, doc } = fixture([
    ...['left', 'right', 'merge'].map((id): Op => ({
      op: 'node.add', node: { id, kind: 'gate', gate: 'or', max_visits: 1 },
    })),
    ...[['start', 'left'], ['start', 'right'], ['left', 'merge'], ['right', 'merge'], ['merge', 'right'], ['merge', 'end']]
      .map(([source, target]): Op => ({ op: 'edge.add', edge: { id: source + target, source, target } })),
  ]);
  try {
    const done = runner.create(doc, {}, 'test');
    assert.equal(done.run.status, 'completed');
    assert.deepEqual(done.steps.find((step) => step.node_id === 'merge')?.from, [
      { node_id: 'left', visit: 1, edge: 'leftmerge' },
    ]);
    assert.deepEqual(done.events.find((event) => event.type === 'arrival_ignored' && event.node_id === 'merge')?.payload, {
      edge: 'rightmerge', target: { node_id: 'merge', visit: 1 }, source: { node_id: 'right', visit: 1 }, reason: 'duplicate',
    });
  } finally {
    await runner.close();
    store.close();
  }
});

test('실행 중인 any 작업의 추가 도착은 중복으로 거절한다', async () => {
  const { store, runner, doc } = fixture([
    ...['left', 'right'].map((id): Op => ({ op: 'node.add', node: { id, kind: 'agent', agent: 'manual' } })),
    { op: 'node.add', node: { id: 'merge', kind: 'task', join: 'any', run: ['/bin/sleep', '20'] } },
    ...[['start', 'left'], ['start', 'right'], ['left', 'merge'], ['right', 'merge'], ['merge', 'end']]
      .map(([source, target]): Op => ({ op: 'edge.add', edge: { id: source + target, source, target } })),
  ]);
  try {
    const rid = runner.create(doc, {}, 'test').run.id;
    const first = submit(runner, rid, {});
    await decideCommand(runner, rid, 'merge', 'test', 'approved', first.approvals[0].args_hash, 1);
    await until(() => runner.get(rid).steps.some((step) => step.node_id === 'merge' && step.status === 'running'));
    const received = submit(runner, rid, {});
    assert.deepEqual(received.steps.find((step) => step.node_id === 'merge')?.from, [
      { node_id: 'left', visit: 1, edge: 'leftmerge' },
    ]);
    assert.deepEqual(received.events.find((event) => event.type === 'arrival_ignored')?.payload, {
      edge: 'rightmerge', target: { node_id: 'merge', visit: 1 }, source: { node_id: 'right', visit: 1 }, reason: 'duplicate',
    });
    runner.cancel(rid, 'test');
  } finally {
    await runner.close();
    store.close();
  }
});

test('실행 통지에서 즉시 재시도하면 대체된 예약을 해제하고 명령을 시작하지 않는다', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'aflow-launch-superseded-'));
  const marker = join(folder, 'started');
  let onRunning: (() => void) | undefined;
  const { store, runner, doc } = fixture(externalRetryOps(['/bin/sh', '-c', 'echo started > "$1"', 'sh', marker]), {
    onChange: ({ steps }) => {
      if (!onRunning || !steps.some((step) => step.node_id === 'command' && step.visit === 1 && step.status === 'running')) return;
      const retry = onRunning;
      onRunning = undefined;
      retry();
    },
  });
  try {
    const created = runner.create(doc, {}, 'test');
    const rid = created.run.id;
    onRunning = () => { submit(runner, rid, { outcome: 'again' }); };
    await decideCommand(runner, rid, 'command', 'test', 'approved', created.approvals[0].args_hash, 1);
    await until(() => runner.get(rid).steps.some((step) => step.node_id === 'command' && step.visit === 1 && step.status === 'superseded'));
    const done = runner.get(rid);
    await assert.rejects(readFile(marker), { code: 'ENOENT' });
    assert.ok(done.events.some((event) => event.type === 'effect_released' && event.visit === 1));
    assert.ok(!done.events.some((event) => event.type === 'effect_done' && event.visit === 1));
    assert.equal(done.steps.find((step) => step.node_id === 'command' && step.visit === 2)?.status, 'waiting_approval');
  } finally {
    await runner.close();
    store.close();
    rmSync(folder, { recursive: true, force: true });
  }
});

test('대체된 외부 작업이 시작됐으면 확인 뒤에만 새 방문을 승인할 수 있다', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'aflow-superseded-task-'));
  const marker = join(folder, 'started');
  const { store, runner, doc } = fixture(externalRetryOps(
    ['/bin/sh', '-c', 'echo started > "$1"; exec /bin/sleep 20', 'sh', marker],
  ));
  try {
    const created = runner.create(doc, {}, 'test');
    const rid = created.run.id;
    await decideCommand(runner, rid, 'command', 'test', 'approved', created.approvals[0].args_hash, 1);
    const deadline = Date.now() + 4_000;
    while (!(await readFile(marker, 'utf8').catch(() => '')) && Date.now() < deadline) await pause(10);
    assert.equal(await readFile(marker, 'utf8'), 'started\n');
    const retry = submit(runner, rid, { outcome: 'again' });
    assert.deepEqual(retry.steps.filter((step) => step.node_id === 'command').map((step) => step.visit), [1]);
    while (runner.get(rid).steps.find((step) => step.node_id === 'command')?.status !== 'needs_check'
      && Date.now() < deadline) await pause(10);
    assert.equal(runner.get(rid).steps.find((step) => step.node_id === 'command')?.status, 'needs_check');
    const confirmed = runner.confirm(rid, 'command', 'test', 'done', 1);
    assert.deepEqual(confirmed.steps.filter((step) => step.node_id === 'command').map((step) => [step.visit, step.status]), [
      [1, 'superseded'], [2, 'waiting_approval'],
    ]);
    assert.ok(!confirmed.steps.some((step) => step.node_id === 'end'));
  } finally {
    await runner.close();
    store.close();
    rmSync(folder, { recursive: true, force: true });
  }
});

function invariantOps(mode: number, run: string[]): Op[] {
  if (mode === 4) return externalRetryOps(run);
  const nodes: Op[] = [
    { op: 'node.add', node: { id: 'retry', kind: 'decision', agent: 'manual', join: 'any', max_visits: 3, outcomes: ['again', 'review'] } },
    { op: 'node.add', node: { id: 'review', kind: 'approval' } },
    { op: 'node.add', node: { id: 'command', kind: 'task', effects: 'external', max_visits: 2, run } },
  ];
  const edges: Op[] = [];
  const connect = (source: string, target: string, when?: string) => {
    edges.push({ op: 'edge.add', edge: { id: [source, target, when].join(':'), source, target, when } });
  };
  if (mode < 2) {
    nodes.push(
      { op: 'node.add', node: { id: 'fork', kind: 'gate', gate: 'or', max_visits: 3 } },
      { op: 'node.add', node: { id: 'merge', kind: 'gate', gate: mode === 0 ? 'or' : 'and', max_visits: 3 } },
      ...['left', 'right'].map((id): Op => ({ op: 'node.add', node: { id, kind: 'agent', agent: 'manual', max_visits: 3 } })),
    );
    connect('start', 'fork');
    for (const branch of ['left', 'right']) {
      connect('fork', branch);
      connect(branch, 'merge');
    }
    connect('merge', 'retry');
    connect('retry', 'fork', 'again');
  } else {
    connect('start', 'retry');
    if (mode === 2) connect('retry', 'retry', 'again');
    else {
      nodes.push({ op: 'node.add', node: { id: 'work', kind: 'agent', agent: 'manual', max_visits: 3 } });
      connect('retry', 'work', 'again');
      connect('work', 'retry');
    }
  }
  connect('retry', 'review', 'review');
  connect('review', 'command', 'approved');
  connect('review', 'end', 'rejected');
  connect('command', 'end');
  return [...nodes, ...edges];
}

test('고정 시드의 240개 무작위 실행이 방문·합류·외부 작업 불변식을 지킨다', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'aflow-run-invariants-'));
  const launcher = join(folder, 'fake-command');
  const effects = join(folder, 'effects');
  writeFileSync(launcher, '#!/bin/sh\nprintf "%s\\n" "$1" >> "$2"\n', { mode: 0o700 });
  const active = new Set(['ready', 'claimed', 'approved', 'running', 'waiting_approval', 'needs_check']);
  let seed = 0x90ac53d1;
  const random = (limit: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor(seed / 2 ** 32 * limit);
  };
  let completed = 0;
  try {
    for (let index = 0; index < 240; index++) {
      const mode = index % 5;
      const { store, runner, doc } = fixture(invariantOps(mode, [launcher, '{{run.id}}:{{visit}}', effects]));
      try {
        const rid = runner.create(doc, {}, 'test').run.id;
        const packets: StepPacket[] = [];
        for (let turn = 0; turn < 48; turn++) {
          const run = runner.get(rid);
          if (run.run.status !== 'running' && run.run.status !== 'waiting') break;
          for (let { packet } = runner.next(rid, 'test'); packet; { packet } = runner.next(rid, 'test')) packets.push(packet);
          const approvals = run.approvals.filter((approval) => approval.status === 'pending' && run.steps.some((step) =>
            step.node_id === approval.node_id && step.visit === approval.visit && step.status === 'waiting_approval'));
          const size = packets.length + approvals.length;
          if (!size) {
            if (run.steps.some(({ status }) => status === 'running' || status === 'approved')) {
              await until(() => runner.get(rid).events.length > run.events.length);
              continue;
            }
            break;
          }
          const choice = random(size);
          if (choice >= packets.length) {
            const approval = approvals[choice - packets.length];
            const decision = random(5) === 0 ? 'rejected' : 'approved';
            await decideCommand(runner, rid, approval.node_id, 'test', decision, approval.args_hash, approval.visit);
            continue;
          }
          const [packet] = packets.splice(choice, 1);
          const step = runner.get(rid).steps.find((row) => row.node_id === packet.node_id && row.visit === packet.visit)!;
          const outcome = packet.node_id === 'retry' ? random(3) === 0 ? 'again' : mode === 4 ? 'end' : 'review' : undefined;
          const send = () => runner.submit(rid, packet.node_id, 'test', {
            submission_id: randomUUID(), lease_token: packet.lease_token, outcome,
          });
          if (step.status === 'superseded') assert.throws(send, { status: 409 });
          else assert.equal(send().accepted, true);
        }

        const final = runner.get(rid);
        assert.ok(['completed', 'failed', 'waiting'].includes(final.run.status), `run ${index} did not settle`);
        if (final.run.status === 'completed') {
          completed++;
          assert.ok(!final.steps.some(({ status }) => active.has(status)));
          assert.deepEqual(store.pendingJoins(rid), []);
        }
        if (final.run.status === 'waiting') {
          assert.ok(final.steps.some(({ status }) => status === 'waiting_approval' || status === 'needs_check'));
        }
        for (const step of final.steps) {
          const node = doc.nodes.find(({ id }) => id === step.node_id)!;
          assert.ok(step.visit <= (node.max_visits ?? 1));
          if (node.join === 'any' || node.kind === 'end' || (node.kind === 'gate' && node.gate === 'or')) {
            assert.equal(step.from?.length, 1);
          }
          const done = final.events.filter((event) => event.type === 'effect_done' &&
            event.node_id === step.node_id && event.visit === step.visit);
          assert.ok(done.length <= (step.status === 'superseded' ? 0 : 1));
        }
      } finally {
        await runner.close();
        store.close();
      }
    }
    const launched = (await readFile(effects, 'utf8')).trim().split('\n');
    assert.ok(completed > 100 && launched.length > 50, 'expected successful runs and external invocations');
    assert.equal(new Set(launched).size, launched.length);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('출처가 없는 예전 단계와 대기 합류를 복구한 뒤 순환을 계속한다', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'aflow-legacy-joins-'));
  const path = join(folder, 'run.db');
  const { store, runner, doc } = parallelRetry('and', 2, false, new Store(path));
  const rid = runner.create(doc, {}, 'test').run.id;
  submit(runner, rid, {});
  await runner.close();
  store.close();
  const db = new DatabaseSync(path);
  if (db.prepare('PRAGMA table_info(pending_joins)').all().some(({ name }) => name === 'from_json')) {
    db.exec('ALTER TABLE pending_joins DROP COLUMN from_json');
  }
  db.exec("UPDATE steps SET json = json_remove(json, '$.from')");
  db.close();
  const restored = new Store(path);
  const resumed = new Runner(restored, { now: () => 0 });
  try {
    assert.deepEqual(restored.pendingJoins(rid), [{ node_id: 'merge', visit: 1 }]);
    resumed.recover();
    submit(resumed, rid, {});
    const retried = submit(resumed, rid, { outcome: 'again' });
    assert.deepEqual(retried.steps.find((step) => step.node_id === 'fork' && step.visit === 2)?.from, [
      { node_id: 'retry', visit: 1, edge: 'r' },
    ]);
    submit(resumed, rid, {});
    submit(resumed, rid, {});
    assert.equal(submit(resumed, rid, { outcome: 'end' }).run.status, 'completed');
  } finally {
    await resumed.close();
    restored.close();
    rmSync(folder, { recursive: true, force: true });
  }
});

test('순환 AND 합류는 두 회차 모두 활성 병렬 입력을 기다린다', async () => {
  const { store, runner, doc } = parallelRetry('and');
  try {
    const rid = runner.create(doc, {}, 'test').run.id;
    for (const visit of [1, 2]) {
      const first = submit(runner, rid, {});
      assert.equal(first.steps.filter((step) => step.node_id === 'merge').length, visit - 1);
      const second = submit(runner, rid, {});
      assert.equal(second.steps.filter((step) => step.node_id === 'merge').length, visit);
      submit(runner, rid, { outcome: visit === 1 ? 'again' : 'end' });
    }
    assert.equal(runner.get(rid).run.status, 'completed');
  } finally {
    await runner.close();
    store.close();
  }
});

test('같은 해시라도 이전 방문의 승인은 현재 방문에 적용되지 않는다', async () => {
  const { store, runner, doc } = fixture([
    { op: 'node.add', node: { id: 'review', kind: 'approval', join: 'any', max_visits: 2 } },
    { op: 'edge.add', edge: { id: 's', source: 'start', target: 'review' } },
    { op: 'edge.add', edge: { id: 'r', source: 'review', target: 'review', when: 'approved' } },
    { op: 'edge.add', edge: { id: 'e', source: 'review', target: 'end', when: 'rejected' } },
  ]);
  try {
    const first = runner.create(doc, {}, 'test');
    const rid = first.run.id;
    const hash = first.approvals[0].args_hash;
    const second = runner.decide(rid, 'review', 'test', 'approved', hash, 1);
    assert.equal(second.approvals[1].args_hash, hash);
    assert.throws(() => runner.decide(rid, 'review', 'test', 'rejected', hash, 1), { status: 409 });
    assert.equal(runner.get(rid).approvals[1].status, 'pending');
    assert.equal(runner.decide(rid, 'review', 'test', 'rejected', hash, 2).run.status, 'completed');
  } finally {
    await runner.close();
    store.close();
  }
});

test('완료된 원장 키는 다시 예약할 수 없다', async () => {
  const { store, runner, doc } = fixture([
    { op: 'edge.add', edge: { id: 'startend', source: 'start', target: 'end' } },
  ]);
  try {
    const rid = runner.create(doc, {}, 'test').run.id;
    const effect = { key: rid + ':end:1', run_id: rid, node_id: 'end', visit: 1, result_json: null, ts: '' };
    store.saveEffect({ ...effect, status: 'reserved' });
    store.saveEffect({ ...effect, status: 'done' });
    assert.throws(() => store.saveEffect({ ...effect, status: 'reserved' }), { status: 409 });
    assert.deepEqual(store.reservedEffects(), []);
  } finally {
    await runner.close();
    store.close();
  }
});

test('실행 직전 파일이 바뀌면 예약을 해제하고 새 승인이 올 때까지 실행하지 않는다', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'aflow-launch-'));
  const script = join(cwd, 'script.sh');
  const marker = join(cwd, 'marker');
  const content = (value: string) => `printf '${value}' > marker\n`;
  writeFileSync(script, content('first'));
  let replaceBeforeLaunch = true;
  const { store, runner, doc } = fixture([
    { op: 'node.add', node: { id: 'task', kind: 'task', run: ['/bin/sh', './script.sh'], effects: 'external' } },
    { op: 'edge.add', edge: { id: 'starttask', source: 'start', target: 'task' } },
    { op: 'edge.add', edge: { id: 'taskend', source: 'task', target: 'end' } },
  ], {
    cwd,
    onChange(detail) {
      if (replaceBeforeLaunch && detail.steps.some((step) => step.node_id === 'task' && step.status === 'running')) {
        replaceBeforeLaunch = false;
        writeFileSync(script, content('changed'));
      }
    },
  });
  try {
    const first = runner.create(doc, {}, 'test');
    const rid = first.run.id;
    await decideCommand(runner, rid, 'task', 'test', 'approved', first.approvals[0].args_hash, 1);
    await pause(0);
    const held = runner.get(rid);
    assert.equal(held.run.status, 'waiting');
    assert.ok(held.events.some((event) => event.type === 'command_identity_changed'));
    assert.ok(held.events.some((event) => event.type === 'effect_released'));
    assert.ok(held.approvals[0].requires_reapproval);
    assert.deepEqual(store.reservedEffects(), []);
    await assert.rejects(readFile(marker), { code: 'ENOENT' });

    await decideCommand(runner, rid, 'task', 'test', 'approved', held.approvals[0].args_hash, 1);
    for (let i = 0; i < 100 && runner.get(rid).run.status === 'running'; i++) await pause(10);
    assert.equal(runner.get(rid).run.status, 'completed');
    assert.equal(await readFile(marker, 'utf8'), 'changed');
  } finally {
    await runner.close();
    store.close();
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('OR 게이트는 분기의 활성 경로 하나로 완료한다', async () => {
  const { store, runner, doc } = fixture([
    { op: 'node.add', node: { id: 'decision', kind: 'decision', rule: 'inputs.pass', outcomes: ['true', 'false'] } },
    { op: 'node.add', node: { id: 'gate', kind: 'gate', gate: 'or' } },
    { op: 'edge.add', edge: { id: 'start-decision', source: 'start', target: 'decision' } },
    { op: 'edge.add', edge: { id: 'yes-gate', source: 'decision', target: 'gate', when: 'true' } },
    { op: 'edge.add', edge: { id: 'no-gate', source: 'decision', target: 'gate', when: 'false' } },
    { op: 'edge.add', edge: { id: 'gate-end', source: 'gate', target: 'end' } },
  ]);
  try {
    const detail = runner.create(doc, { pass: true }, 'test');
    assert.deepEqual(detail.steps.map((s) => [s.node_id, s.status]), [
      ['start', 'done'], ['decision', 'done'], ['gate', 'done'], ['end', 'done'],
    ]);
    assert.equal(detail.run.status, 'completed');
  } finally {
    await runner.close();
    store.close();
  }
});

test('AND 게이트는 병렬 에이전트 둘의 제출을 기다린다', async () => {
  const { store, runner, doc } = fixture([
    { op: 'node.add', node: { id: 'left', kind: 'agent', agent: 'manual' } },
    { op: 'node.add', node: { id: 'right', kind: 'agent', agent: 'manual' } },
    { op: 'node.add', node: { id: 'gate', kind: 'gate', gate: 'and' } },
    ...[['start', 'left'], ['start', 'right'], ['left', 'gate'], ['right', 'gate'], ['gate', 'end']]
      .map(([source, target]) => ({ op: 'edge.add' as const, edge: { id: source + target, source, target } })),
  ]);
  try {
    const rid = runner.create(doc, {}, 'test').run.id;
    const first = submit(runner, rid, {});
    assert.equal(first.steps.some((s) => s.node_id === 'gate' || s.node_id === 'end'), false);
    const second = submit(runner, rid, {});
    assert.equal(second.steps.find((s) => s.node_id === 'gate')?.status, 'done');
    assert.equal(second.run.status, 'completed');
  } finally {
    await runner.close();
    store.close();
  }
});

test('저장한 그룹 내부 에이전트가 포트 정의를 받고 그룹 출구로 완료한다', async () => {
  const outputs = [{ id: 'result', label: '결과', description: '처리한 값', schema: { type: 'string' } }];
  const { store, runner, doc } = fixture([
    { op: 'flow.update', set: {
      theme: 'paper', canvas: { grid: 'lines' }, styles: [],
      edge_types: [{ id: 'comment', name: '설명', description: '', style: {}, exec: false }],
    } },
    { op: 'node.add', node: { id: 'box', kind: 'group', outputs: [{ id: 'exit', label: '출구' }] } },
    { op: 'node.add', node: { id: 'work', kind: 'agent', agent: 'manual', group: 'box', outputs } },
    ...[['start', 'box'], ['box', 'work'], ['work', 'box'], ['box', 'end']]
      .map(([source, target]) => ({ op: 'edge.add' as const, edge: { id: source + target, source, target } })),
    { op: 'edge.add', edge: { id: 'comment', source: 'end', target: 'start', type: 'comment' } },
  ]);
  try {
    const stored = store.doc(doc.flow.id)!;
    assert.deepEqual(stored, doc);
    assert.deepEqual(store.flows()[0], doc.flow);
    const initial = runner.create(stored, {}, 'test');
    assert.deepEqual(initial.snapshot, doc);
    const packet = runner.next(initial.run.id, 'test').packet!;
    assert.equal(packet.node_id, 'work');
    assert.deepEqual(packet.ports, { inputs: [], outputs });
    const final = runner.submit(initial.run.id, packet.node_id, 'test', {
      lease_token: packet.lease_token, submission_id: randomUUID(), output: 'ok',
    }).run;
    assert.equal(final.run.status, 'completed');
    assert.deepEqual(final.steps.map((s) => s.node_id), ['start', 'work', 'end']);
    assert.deepEqual(final.snapshot, doc);
  } finally {
    await runner.close();
    store.close();
  }
});

test('recovery makes an expired manual lease ready again without a claim request', async () => {
  let now = Date.UTC(2026, 0, 1);
  const { store, runner, doc } = fixture([
    { op: 'node.add', node: { id: 'manual', kind: 'agent', agent: 'manual' } },
    { op: 'edge.add', edge: { id: 'entry', source: 'start', target: 'manual' } },
    { op: 'edge.add', edge: { id: 'exit', source: 'manual', target: 'end' } },
  ], { now: () => now });
  const id = runner.create(doc, {}, 'test').run.id;
  assert.ok(runner.next(id, 'test').packet);
  const claimed = runner.get(id).steps.find(s => s.node_id === 'manual')!;
  now = Date.parse(claimed.lease_until!) + 1;
  await runner.close();
  const restarted = new Runner(store, { now: () => now });
  try {
    restarted.recover();
    const recovered = restarted.get(id);
    const step = recovered.steps.find(s => s.node_id === 'manual')!;
    assert.equal(step.status, 'ready');
    assert.equal(step.lease_until, null);
    assert.ok(recovered.events.some(e => e.type === 'step_lease_expired'));
  } finally { await restarted.close(); store.close(); }
});

test('replacing the automatic selection before dispatch does not claim a deselected agent', async () => {
  const { store, runner, doc } = fixture([
    { op: 'node.add', node: { id: 'codex', kind: 'agent', agent: 'codex' } },
    { op: 'edge.add', edge: { id: 'entry', source: 'start', target: 'codex' } },
    { op: 'edge.add', edge: { id: 'exit', source: 'codex', target: 'end' } },
  ], { executables: { codex: '/not-an-anthill-test-executable' } });
  try {
    const id = runner.create(doc, {}, 'test').run.id;
    runner.startAuto(id, ['codex']);
    runner.startAuto(id, ['claude']);
    await Promise.resolve();
    const detail = runner.get(id);
    assert.equal(detail.steps.find(s => s.node_id === 'codex')?.status, 'ready');
  } finally { await runner.close(); store.close(); }
});

test('직접 적은 내용은 그 단계의 결과가 되어 다음 단계로 넘어간다', () => {
  const doc: FlowDoc = {
    flow: { id: 'trip', title: '여행', layout: 'TB', rev: 0, mode: 'concept', created_at: '', updated_at: '' },
    nodes: [normalizeNode({ id: 'where', kind: 'note', title: '가고 싶은 곳', answer: '강릉' }), normalizeNode({ id: 'memo', kind: 'note', title: '메모' }),
      normalizeNode({ id: 'stay', kind: 'agent', agent: 'codex', title: '숙소' })],
    edges: [normalizeEdge({ id: 'a', source: 'where', target: 'memo' }), normalizeEdge({ id: 'b', source: 'memo', target: 'stay' })],
  };
  // An older board has its own beginning, and the answer goes the same way.
  const older = runView({ ...doc, flow: { ...doc.flow, mode: 'agentic' },
    nodes: [normalizeNode({ id: 'start', kind: 'start', title: '시작' }), doc.nodes[0], doc.nodes[2]],
    edges: [normalizeEdge({ id: 's', source: 'start', target: 'where' }), normalizeEdge({ id: 'w', source: 'where', target: 'stay' })] });
  const first = executionFor(older);
  first.start();
  assert.deepEqual((first.detail.steps.find((item) => item.node_id === 'stay')!.input as { steps: Record<string, { output: unknown }> }).steps.where.output, { title: '가고 싶은 곳', answer: '강릉' });
  const execution = executionFor(runView(doc));
  execution.start();
  const step = (id: string) => execution.detail.steps.find((item) => item.node_id === id)!;
  assert.equal(step('where').status, 'done');
  assert.equal(step('stay').status, 'ready');
  const { steps } = step('stay').input as { steps: Record<string, { output: unknown }> };
  assert.deepEqual(steps.where.output, { title: '가고 싶은 곳', answer: '강릉' });
  assert.equal(steps.memo.output, null);
});

test('서로 기다리지 않는 에이전트 단계는 함께 돌고, 그다음 단계는 모두 끝난 뒤에 돈다', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'aflow-side-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const fake = join(folder, 'claude'), log = join(folder, 'log');
  await writeFile(fake, '#!' + process.execPath + '\nconst fs=require("node:fs"),log=' + JSON.stringify(log) + ';const name=/단계: (.*)/.exec(fs.readFileSync(0,"utf8"))[1];fs.appendFileSync(log,"+"+name+"\\n");setTimeout(()=>{fs.appendFileSync(log,"-"+name+"\\n");console.log(JSON.stringify({structured_output:{answer:name}}));},400);', { mode: 0o755 });
  const names = ['하나', '둘', '셋', '넷'];
  const doc: FlowDoc = { flow: { id: 'side', title: '함께', layout: 'LR', rev: 0, mode: 'concept', created_at: '', updated_at: '' },
    nodes: [...names, '끝맺음'].map((title) => normalizeNode({ id: title, kind: 'agent', agent: 'claude', title })),
    edges: names.map((name) => normalizeEdge({ id: name, source: name, target: '끝맺음' })) };
  const store = new Store(join(folder, 'db'));
  const runner = new Runner(store, { cwd: folder, executables: { claude: fake }, now: Date.now } as ConstructorParameters<typeof Runner>[1]);
  try {
    store.saveDoc(doc);
    const { run: { id } } = runner.create(runView(doc), {}, 'test');
    runner.startAuto(id, ['claude']);
    for (let i = 0; i < 100 && runner.get(id).run.status === 'running'; i++) await new Promise((done) => setTimeout(done, 50));
    assert.equal(runner.get(id).run.status, 'completed');
    const lines = (await readFile(log, 'utf8')).trim().split('\n');
    let now = 0, most = 0;
    for (const line of lines) { now += line[0] === '+' ? 1 : -1; most = Math.max(most, now); }
    assert.equal(most, 3);
    assert.deepEqual(lines.slice(-2), ['+끝맺음', '-끝맺음']);
  } finally { await runner.close(); store.close(); }
});

/** Stands in for claude: fails the first time, then waits until it is told to stop. */
async function stubborn(t: { after: (work: () => Promise<void>) => void }, more: Partial<FlowNode> = {}) {
  const folder = await mkdtemp(join(tmpdir(), 'aflow-retry-')), fake = join(folder, 'claude'), log = join(folder, 'log');
  await writeFile(fake, '#!' + process.execPath + '\nconst fs=require("node:fs"),log=' + JSON.stringify(log) + ';const again=fs.existsSync(log);fs.appendFileSync(log,process.pid+"\\n");if(!again)process.exit(3);setTimeout(()=>{},60000);', { mode: 0o755 });
  const doc: FlowDoc = { flow: { id: 'retry', title: '다시', layout: 'LR', rev: 0, mode: 'concept', created_at: '', updated_at: '' },
    nodes: ['하나', '둘'].map((title) => normalizeNode({ id: title, kind: 'agent', agent: 'claude', title, retry_max: 2, ...more })), edges: [normalizeEdge({ id: 'e', source: '하나', target: '둘' })] };
  const store = new Store(join(folder, 'db'));
  store.saveDoc(doc);
  t.after(async () => { store.close(); await rm(folder, { recursive: true, force: true }); });
  const pids = async () => (await readFile(log, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map(Number);
  const until = async (done: () => boolean | Promise<boolean>) => { for (let i = 0; i < 200 && !await done(); i++) await new Promise((next) => setTimeout(next, 25)); assert.ok(await done()); };
  const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  return { doc, store, options: { cwd: folder, executables: { claude: fake } }, pids, until, alive };
}

test('다시 시도하는 에이전트도 실행을 중단하면 함께 멈춘다', async (t) => {
  const { doc, store, options, pids, until, alive } = await stubborn(t);
  const runner = new Runner(store, options);
  try {
    const { run: { id } } = runner.create(runView(doc), {}, 'test');
    runner.startAuto(id, ['claude']);
    await until(async () => (await pids()).length === 2);
    const [, second] = await pids();
    assert.ok(alive(second));
    runner.cancel(id, 'test');
    await until(() => !alive(second));
  } finally { await runner.close(); }
});

test('서버를 다시 켜면 돌던 에이전트 단계를 곧바로 이어서 맡길 수 있다', async (t) => {
  const { doc, store, options, pids, until } = await stubborn(t);
  const runner = new Runner(store, options), { run: { id } } = runner.create(runView(doc), {}, 'test');
  runner.startAuto(id, ['claude']);
  await until(async () => (await pids()).length === 2);
  await runner.close();
  assert.equal(runner.get(id).steps.find((step) => step.node_id === '하나')!.status, 'claimed');
  const restarted = new Runner(store, options);
  try {
    restarted.recover();
    assert.equal(restarted.get(id).steps.find((step) => step.node_id === '하나')!.status, 'ready');
  } finally { await restarted.close(); }
});

test('에이전트가 지금 하는 일은 도는 동안만 보이고 저장되지 않는다', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'aflow-doing-')), fake = join(folder, 'claude');
  t.after(() => rm(folder, { recursive: true, force: true }));
  await writeFile(fake, '#!' + process.execPath + '\nconst say=(x)=>console.log(JSON.stringify(x));say({type:"assistant",message:{content:[{type:"tool_use",name:"WebSearch",input:{query:"바다"}}]}});setTimeout(()=>say({type:"result",structured_output:{answer:"끝"}}),300);', { mode: 0o755 });
  const doc: FlowDoc = { flow: { id: 'doing', title: '지금', layout: 'LR', rev: 0, mode: 'concept', created_at: '', updated_at: '' },
    nodes: ['하나', '둘'].map((title) => normalizeNode({ id: title, kind: 'agent', agent: title === '하나' ? 'claude' : 'manual', title })), edges: [normalizeEdge({ id: 'e', source: '하나', target: '둘' })] };
  const store = new Store(join(folder, 'db')), seen: unknown[] = [];
  store.saveDoc(doc);
  const runner: Runner = new Runner(store, { cwd: folder, executables: { claude: fake }, onDoing: (flow, { node_id, doing }) => seen.push([flow, node_id, doing, runner.get(id).steps.find((step) => step.node_id === '하나')!.doing]) });
  const { run: { id } } = runner.create(runView(doc), {}, 'test');
  try {
    runner.startAuto(id, ['claude']);
    for (let i = 0; i < 100 && runner.get(id).steps.every((step) => step.node_id !== '둘'); i++) await new Promise((done) => setTimeout(done, 25));
    const doing = { phase: 'searching', about: ['바다'] };
    assert.deepEqual(seen, [['doing', '하나', doing, doing]]);
    const step = runner.get(id).steps.find((item) => item.node_id === '하나')!;
    assert.deepEqual([step.status, step.output, step.doing], ['done', { answer: '끝' }, undefined]);
    assert.doesNotMatch(JSON.stringify(store.run(id)), /searching/);
  } finally { await runner.close(); store.close(); }
});

test('실행 언어는 승인 전후와 재시작을 거쳐도 원문과 함께 남는다', async t => {
  const { withLocale } = await import('./language.ts');
  const { appLocales } = await import('@aflow/core');
  const folder = await mkdtemp(join(tmpdir(), 'anthill-run-languages-'));
  const database = join(folder, 'test.db');
  let store = new Store(database), runner = new Runner(store);
  t.after(async () => { await runner.close(); store.close(); await rm(folder, { recursive: true, force: true }); });
  const doc = testDoc([
    { op: 'node.add', node: { id: 'review', kind: 'approval', title: '取消订单' } },
    { op: 'node.add', node: { id: 'write', kind: 'agent', title: '주제', body: 'Écrire « 최종 검토 »', agent: 'manual' } },
    { op: 'edge.add', edge: { id: 's', source: 'start', target: 'review' } },
    { op: 'edge.add', edge: { id: 'a', source: 'review', target: 'write', when: 'approved' } },
    { op: 'edge.add', edge: { id: 'b', source: 'review', target: 'end', when: 'rejected' } },
    { op: 'edge.add', edge: { id: 'c', source: 'write', target: 'end' } },
  ]);
  store.saveDoc(doc);
  // The automation itself and its history may no longer exist when approval arrives.
  const before = appLocales.flatMap(locale => [false, true].map(automated =>
    withLocale(locale, () => ({ automated, ...runner.create(doc, { language: '사용자 입력' }, 'test', undefined, { automated }) }))));
  await runner.close(); store.close();
  store = new Store(database); runner = new Runner(store);
  runner.recover();
  for (const { run, approvals, automated } of before) {
    const saved = store.run(run.id)!;
    assert.equal(saved.run.locale, run.locale);
    assert.equal(store.runs(doc.flow.id).find(r => r.id === run.id)?.locale, run.locale);
    assert.deepEqual(saved.approvals, approvals);
    assert.deepEqual(saved.run.inputs, { language: '사용자 입력' });
    assert.deepEqual(saved.snapshot, JSON.parse(JSON.stringify(doc)));
    withLocale(run.locale === 'fr' ? 'ja' : 'fr', () => {
      runner.decide(run.id, 'review', 'test', 'approved', approvals[0].args_hash, 1);
      const { packet } = runner.next(run.id, 'test');
      assert.equal(packet?.locale, run.locale);
      assert.equal(!!saved.run.automated, automated);
      assert.equal(!!packet?.automated, automated);
      assert.equal(packet?.title, '주제');
      assert.equal(packet?.instructions, 'Écrire « 최종 검토 »');
    });
  }
});
