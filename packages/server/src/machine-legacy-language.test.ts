import assert from 'node:assert/strict';
import { once } from 'node:events';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { MACHINE_PROTOCOL, tr, type AutomationDetail, type AutomationView, type FromMachine, type Run, type RunEvent, type RunOrder, type StepPacket, type StepVisit, type ToMachine } from '@aflow/core';
import { WebSocket } from 'ws';
import { board, pair, rest, until } from './machines.fixture.ts';
import { Runner } from './runner.ts';
import { Store } from './store.ts';

type Pair = Awaited<ReturnType<typeof pair>>;
const snapshot = () => {
  const doc = board('news', [{ id: 'start', kind: 'start' }, { id: 'summary' }, { id: 'end', kind: 'end' }]);
  return { ...doc, flow: { ...doc.flow, mode: 'agentic' as const } };
};
const stamp = '2026-12-29T11:00:00.000Z';
const eventsFor = (run: Run, ...types: string[]): RunEvent[] => types.map((type, i) => ({
  run_id: run.id, seq: i + 1, type, ts: stamp, node_id: null, visit: null, actor: run.created_by, payload: null,
}));

function queued(h: Pair, allowed?: RunOrder['allowed'], id = 'r_legacy') {
  const run: Run = { id, flow_id: 'news', flow_rev: 0, status: 'running', inputs: {}, created_by: '자동화', created_at: stamp, updated_at: stamp };
  const order: RunOrder = { run, snapshot: snapshot(), agents: [], allowed };
  const store = new Store(join(h.dataDir, 'aflow.db'));
  try {
    store.transaction(() => {
      store.saveRun({ run, snapshot: order.snapshot, steps: [], approvals: [], events: [] }, [], 0);
      store.machines.send(order, h.id);
    });
  } finally { store.close(); }
  return order;
}

async function connectMac(t: TestContext, h: Pair, runs: { id: string; v: number }[] = [], runLanguage?: true) {
  const socket = new WebSocket(h.at().replace('http', 'ws') + '/machine', { headers: { authorization: 'Bearer ' + h.key() } });
  t.after(() => socket.terminate());
  const messages: ToMachine[] = [];
  socket.on('message', raw => messages.push(JSON.parse(raw.toString()) as ToMachine));
  const send = (message: FromMachine) => socket.send(JSON.stringify(message));
  await once(socket, 'open');
  send({ type: 'hello', protocol: MACHINE_PROTOCOL, instance: 'fixture', host: 'fixture', runs, runLanguage });
  return { messages, send, socket };
}

const next = async (h: Pair, id: string) => (await h.ask<{ packet: StepPacket }>('/runs/' + id + '/next', { agent: 'claude' })).packet;

test('구형 Mac은 아직 받지 않은 레거시 자동화를 시작하지 않는다', async t => {
  const h = await pair(t, [snapshot()]);
  await h.gives('news');
  const { run } = queued(h, {});
  const { messages } = await connectMac(t, h);
  await until(() => messages.length);
  assert.deepEqual(messages.map(({ type }) => type), ['refused']);
  assert.equal((await h.look(run.id)).place?.waiting, true);
});

test('최신 Mac에 레거시 자동화를 재전달하면 승인 원본을 되살리지 않고 한국어를 고정한다', async t => {
  const h = await pair(t, [snapshot()]);
  await h.gives('news');
  const { run: { id } } = queued(h, { summary: 'obsolete' });
  await h.comes();
  const packet = await next(h, id);
  assert.deepEqual([packet.locale, packet.automated], ['ko', true]);
  const remote = h.kept(store => ({ run: store.run(id)?.run, allowed: store.taken.allowed(id) }));
  assert.deepEqual([remote.run?.locale, remote.run?.automated, remote.allowed], ['ko', true, {}]);
  const { run } = await h.look(id);
  assert.deepEqual([run.locale, run.automated], ['ko', true]);
});

test('자동화라는 이름을 쓴 수동 레거시 실행은 구형 Mac에 전달된다', async t => {
  const h = await pair(t, [snapshot()]);
  await h.gives('news');
  const { run } = queued(h);
  const { messages } = await connectMac(t, h);
  await until(() => messages.some(({ type }) => type === 'start'));
  const start = messages.find(message => message.type === 'start');
  assert.equal(start?.order.run.id, run.id);
  assert.equal(start?.order.run.automated, undefined);
});

test('구형 Mac은 레거시 자동화의 완료를 다시 알리고 대기 중인 자동화는 받지 않는다', async t => {
  const h = await pair(t, [snapshot()]);
  await h.gives('news');
  const { run } = queued(h, {});
  const pending = queued(h, {}, 'r_queued');
  const { messages, send } = await connectMac(t, h, [{ id: run.id, v: 2 }]);
  await until(() => messages.some(message => message.type === 'kept'));
  assert.deepEqual(messages.filter(message => message.type === 'kept'), [{ type: 'kept', id: run.id, v: 0 }]);
  const events = eventsFor(run, 'run_created', 'run_completed');
  send({ type: 'news', news: { id: run.id, v: 2, run: { ...run, status: 'completed' }, events, steps: [], approvals: [], ended: 1 } });
  await h.ends(run.id);
  await until(() => messages.some(message => message.type === 'kept' && message.v === 2 && message.over));
  assert.deepEqual(messages.filter(message => message.type === 'kept'), [
    { type: 'kept', id: run.id, v: 0 }, { type: 'kept', id: run.id, v: 2, over: true },
  ]);
  assert.ok(!messages.some(({ type }) => type === 'start'));
  assert.equal((await h.look(pending.run.id)).place?.waiting, true);

  const stale = eventsFor(run, 'run_created', 'step_ready', 'step_claimed');
  send({ type: 'news', news: { id: run.id, v: stale.length, run, events: stale, steps: [], approvals: [] } });
  await until(() => messages.filter(message => message.type === 'kept' && message.over).length === 2);
  const completed = await h.look(run.id);
  assert.equal(completed.run.status, 'completed');
  assert.deepEqual(completed.events, events);
});

test('마지막 단계가 실행 중인 구형 Mac에서 새 보고를 요청해 완료를 동기화한다', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const h = await pair(t, [snapshot()]);
  await h.gives('news');
  const { run, snapshot: doc } = queued(h, { summary: 'obsolete' });
  const pending = queued(h, {}, 'r_pending');
  const events = eventsFor(run, 'run_created', 'step_done', 'step_ready', 'step_claimed', 'step_submitted', 'step_done', 'step_done', 'run_completed');
  const step: StepVisit = {
    run_id: run.id, node_id: 'summary', visit: 1, status: 'claimed', attempt: 0, lease_until: null,
    claimed_by: 'claude', input: null, output: null, outcome: null, error: null, updated_at: stamp,
  };
  const store = new Store(join(h.dataDir, 'aflow.db'));
  try { store.saveRun({ run, snapshot: doc, events: events.slice(0, 3), steps: [{ ...step, status: 'ready', lease_token: null }], approvals: [] }, [], 0); }
  finally { store.close(); }

  const { messages, send, socket } = await connectMac(t, h, [{ id: run.id, v: 4 }]);
  const journalRequests = () => messages.filter(message => message.type === 'kept' && message.id === run.id && message.v === 0 && !message.over);
  const report = async () => {
    send({ type: 'news', news: { id: run.id, v: 4, run, events: events.slice(0, 4), steps: [step], approvals: [] } });
    const pong = once(socket, 'pong');
    socket.ping();
    await pong;
  };
  await until(() => journalRequests().length === 1);
  await report();
  const progress = await h.look(run.id);
  assert.equal(progress.run.status, 'running');
  assert.equal(progress.events.at(-1)?.seq, 4);
  assert.equal(journalRequests().length, 1);
  assert.equal((await h.look(pending.run.id)).place?.waiting, true);
  await h.ask('/runs/' + run.id + '/next', { agent: 'claude' }, 'POST', 409);

  // In ac4584c an outstanding report suppresses further news until another kept arrives.
  t.mock.timers.tick(10_000);
  await until(() => journalRequests().length === 2, 'v=4 보고 이후 구형 Mac에 기록을 다시 요청하지 않았습니다.', 20);
  await report();
  assert.equal(journalRequests().length, 2);
  t.mock.timers.tick(10_000);
  await until(() => journalRequests().length === 3, '중복 진행 보고 이후 완료 기록을 다시 요청하지 않았습니다.', 20);
  send({ type: 'news', news: {
    id: run.id, v: 8, run: { ...run, status: 'completed' }, events,
    steps: [{ ...step, status: 'done', output: { answer: 'result' } }], approvals: [], ended: 1,
  } });
  await until(() => messages.some(message => message.type === 'kept' && message.id === run.id && message.v === 8 && message.over));
  const completed = await h.look(run.id);
  assert.equal(completed.run.status, 'completed');
  assert.deepEqual(completed.events.map(({ seq }) => seq), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(completed.steps[0].output, { answer: 'result' });
  assert.ok(!messages.some(message => message.type === 'start' || message.type === 'ask' || message.type === 'stop'));
  assert.ok(!messages.some(message => message.type === 'kept' && message.v > 0 && !message.over));
  assert.deepEqual(messages.filter(message => message.type === 'allowed'), [{ type: 'allowed', id: run.id, allowed: {} }]);
});

test('최신 Mac은 이미 시작한 레거시 자동화의 다음 단계에도 한국어를 고정한다', async t => {
  const h = await pair(t, [snapshot()]);
  await h.gives('news');
  await h.comes();
  await h.stop();
  await until(async () => !await h.online());
  const { run, snapshot: doc } = queued(h, {});
  const remote = new Store(join(h.macDir, 'aflow.db'));
  const runner = new Runner(remote, { cwd: h.folder, now: () => Date.parse(stamp) });
  let started;
  try {
    remote.saveDoc(doc);
    runner.create(doc, {}, run.created_by, undefined, { run, record: () => remote.taken.add(run.id, {}) });
    const saved = remote.run(run.id)!;
    remote.taken.keep(run.id, saved.events.at(-1)!.seq);
    started = { ...saved, run };
  } finally {
    await runner.close();
    remote.close();
  }
  const store = new Store(join(h.dataDir, 'aflow.db'));
  try { store.saveRun(started, [], 0); } finally { store.close(); }

  await h.comes();
  const packet = await next(h, run.id);
  assert.deepEqual([packet.locale, packet.automated], ['ko', true]);
  const saved = h.kept(store => store.run(run.id)!);
  assert.equal(saved.run.automated, true);
  assert.deepEqual(saved.events.slice(0, started.events.length), started.events);
  assert.equal(saved.events.filter(({ type }) => type === 'run_created').length, 1);
});

test('구형 Mac은 시작 확인을 받지 못한 자동화를 재개하지 않고 취소를 보고한다', async t => {
  const h = await pair(t, [snapshot()]);
  await h.gives('news');
  const { run } = queued(h, {});
  const received = eventsFor(run, 'run_created', 'step_ready');
  const { messages, send } = await connectMac(t, h, [{ id: run.id, v: received.length }]);
  await until(() => messages.some(message => message.type === 'kept' && message.id === run.id));
  assert.deepEqual(messages.find(message => message.type === 'kept'), { type: 'kept', id: run.id, v: 0 });
  send({ type: 'news', news: { id: run.id, v: received.length, run, events: received, steps: [], approvals: [] } });
  await until(async () => (await h.look(run.id)).events.length === received.length);
  assert.equal((await h.look(run.id)).run.status, 'running');
  const blocked = await h.ask<{ error: string }>('/runs/' + run.id + '/next', { agent: 'claude' }, 'POST', 409);
  assert.equal(blocked.error, tr('ko', '이 Mac의 Anthill이 오래됐습니다. 이 Mac에서 업데이트해 주세요.'));
  assert.ok(!messages.some(message => message.type === 'ask'));

  const { run: manual } = await h.run('news', []);
  await until(() => messages.some(message => message.type === 'start' && message.order.run.id === manual.id));
  const manualEvents = eventsFor(manual, 'run_created', 'step_ready');
  send({ type: 'news', news: { id: manual.id, v: manualEvents.length, run: manual, events: manualEvents, steps: [], approvals: [] } });
  await until(() => messages.some(message => message.type === 'kept' && message.id === manual.id && message.v === manualEvents.length && !message.over));

  await h.ask('/runs/' + run.id + '/cancel', {});
  assert.equal((await h.look(run.id)).place?.stopping, true);
  await until(() => messages.filter(message => message.type === 'kept' && message.id === run.id && message.v === 0).length === 2);
  assert.ok(messages.some(message => message.type === 'stop' && message.id === run.id));

  const cancelled = eventsFor(run, 'run_created', 'step_ready', 'run_cancelled');
  send({ type: 'news', news: { id: run.id, v: cancelled.length, run: { ...run, status: 'cancelled' }, events: cancelled, steps: [], approvals: [], ended: 1 } });
  await h.ends(run.id, 'cancelled');
  await until(() => messages.some(message => message.type === 'kept' && message.id === run.id && message.v === cancelled.length && message.over));
  assert.ok(!messages.some(message => message.type === 'kept' && message.id === run.id && message.v > 0 && !message.over));
});

test('서버가 기록했지만 시작 확인을 잃은 자동화도 구형 Mac에서 재개하지 않는다', async t => {
  const h = await pair(t, [snapshot()]);
  await h.gives('news');
  const { run, snapshot: doc } = queued(h, {});
  const events = eventsFor(run, 'run_created', 'step_ready');
  const store = new Store(join(h.dataDir, 'aflow.db'));
  try { store.saveRun({ run, snapshot: doc, events, steps: [], approvals: [] }, [], 0); } finally { store.close(); }

  const { messages } = await connectMac(t, h, [{ id: run.id, v: events.length }]);
  await until(() => messages.some(message => message.type === 'kept' && message.id === run.id));
  assert.deepEqual(messages.find(message => message.type === 'kept'), { type: 'kept', id: run.id, v: 0 });
  assert.equal((await h.look(run.id)).run.status, 'running');

  const upgraded = await connectMac(t, h, [{ id: run.id, v: events.length }], true);
  await until(() => upgraded.messages.some(message => message.type === 'kept' && message.id === run.id));
  const repair = upgraded.messages.find(message => message.type === 'start');
  assert.deepEqual([repair?.order.run.id, repair?.order.run.locale, repair?.order.run.automated], [run.id, 'ko', true]);
  assert.deepEqual(upgraded.messages.find(message => message.type === 'kept'), { type: 'kept', id: run.id, v: events.length });
});

test('예약 시각에 구형 Mac이 연결돼 있으면 실패로 끝내지 않고, 그 Mac을 업데이트한 뒤 한 번 시작한다', async t => {
  const h = await pair(t, [snapshot()]);
  await h.gives('news');
  const old = await connectMac(t, h);
  await until(h.online);
  const { automation: { id } } = await h.ask<{ automation: AutomationView }>('/automations', { flow_id: 'news', trigger: { kind: 'time', schedule: { every: 'once', on: '2026-12-30', at: '08:00' } }, zone: 'Asia/Seoul' });
  const view = () => h.ask<AutomationDetail>('/automations/' + id);
  const stated = '‘MacBook’의 Anthill이 오래됐습니다. 그 Mac에서 업데이트하면 이어서 시작합니다.', outdated = '이 Mac의 Anthill이 오래됐습니다. 이 Mac에서 업데이트해 주세요.';
  assert.equal((await view()).automation.problem, stated);
  assert.equal((await h.machines()).machines.find(({ server }) => !server)?.problem, outdated);
  h.clock('2026-12-30T08:00:00');
  // The server looks at what is due when a Mac comes, too.
  old.socket.terminate();
  await until(async () => !await h.online());
  const again = await connectMac(t, h);
  await until(h.online);
  await rest();
  const waiting = await view();
  assert.deepEqual([waiting.past.length, waiting.automation.enabled, waiting.automation.next_at, waiting.automation.problem], [0, true, '2026-12-29T23:00:00.000Z', stated]);
  assert.ok(!again.messages.some(({ type }) => type === 'start'));
  // What a person starts says at once why it cannot.
  assert.equal((await h.ask<{ error: string }>('/automations/' + id + '/run', {}, 'POST', 409)).error, outdated);
  again.socket.terminate();
  await until(async () => !await h.online());

  const updated = await connectMac(t, h, [], true);
  await until(() => updated.messages.some(({ type }) => type === 'start'));
  await rest();
  const began = await view();
  assert.deepEqual([began.past.length, began.automation.enabled, began.automation.problem], [1, false, undefined]);
  assert.equal(updated.messages.filter(({ type }) => type === 'start').length, 1);
  assert.equal((await h.machines()).machines.find(({ server }) => !server)?.problem, undefined);
});
