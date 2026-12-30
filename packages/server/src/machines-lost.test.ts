import assert from 'node:assert/strict';
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { AutomationDetail, AutomationView, FileRef, FlowDoc, FromMachine, StepPacket, ToMachine } from '@aflow/core';
import { Machine, type MachineOptions } from './machine.ts';
import { Machines } from './machines.ts';
import { board, daily, listenTest, owner, pair, rest, until } from './machines.fixture.ts';

/** What a test reaches into to lose one word on the way, or to hold a file back. */
interface Inside { send(message: FromMachine): void; hear(message: ToMachine): void; fetchFile(...args: unknown[]): Promise<void>; asks: Record<'take' | 'folder' | 'read', (args: unknown) => Promise<unknown>> }
const inside = (machine: Machine) => machine as unknown as Inside;

/** A board whose last step sends something out, with an automation that may do so by itself. */
async function mail(t: TestContext, more: { file?: boolean; steps?: string[]; also?: FlowDoc[]; machine?: Partial<MachineOptions> } = {}) {
  const h = await pair(t, [board('메일', [...(more.steps ?? ['정리']).map((id) => ({ id })), { id: '보내기', kind: 'task', effects: 'external' }]), ...more.also ?? []], more.machine), machine = await h.comes();
  await h.gives('메일');
  const ops: object[] = [{ op: 'node.update', id: '보내기', set: { run: [h.mac.send, 'sample@example.com'] } }];
  if (more.file) {
    const { file } = await (await fetch(h.at() + '/api/flows/메일/files?name=input.txt', { method: 'POST', headers: { 'x-human-token': owner }, body: 'synthetic' })).json() as { file: FileRef };
    ops.push({ op: 'node.update', id: '정리', set: { files: [file] } });
  }
  await h.ask('/flows/메일/ops', { ops });
  const { automation: { id } } = await h.ask<{ automation: AutomationView }>('/automations', { flow_id: '메일', trigger: daily, zone: 'Asia/Seoul' }), detail = () => h.ask<AutomationDetail>('/automations/' + id);
  const { gates: [gate] } = await detail(), allow = (on: boolean) => h.ask<AutomationDetail>('/automations/' + id + '/allow', { node_id: '보내기', hash: gate.hash, allow: on });
  await allow(true);
  return { ...h, machine, automation: id, detail, allow, begin: async () => { await h.ask('/automations/' + id + '/run', {}); return (await h.ask<{ runs: { id: string }[] }>('/flows/메일/runs')).runs[0].id; } };
}

test('서버가 실행을 넘겨받았다고 적기 전에는 Mac이 첫 단계도 시작하지 않아, 옛 자료로 되돌려도 두 번 보내지 않는다', async (t) => {
  const h = await mail(t), off = async () => { await h.stop(); await until(async () => !await h.online()); };
  await off();
  cpSync(h.macDir, h.macDir + '-old', { recursive: true });
  await h.comes();
  h.way.lost.up = true;
  const id = await h.begin();
  await until(() => h.kept((store) => store.run(id)));
  await rest();
  assert.deepEqual([h.mac.asked(), (await h.look(id)).place?.waiting], [[], true]);
  // The Mac gets its things from before back. It has never heard of the run.
  h.way.cut();
  await off();
  rmSync(h.macDir, { recursive: true });
  cpSync(h.macDir + '-old', h.macDir, { recursive: true });
  h.way.mend();
  await h.comes();
  await h.ends(id);
  assert.deepEqual([h.mac.asked(), h.mac.sent()], [['정리'], ['sample@example.com']]);
  // Once more, now that it was all done.
  await off();
  rmSync(h.macDir, { recursive: true });
  cpSync(h.macDir + '-old', h.macDir, { recursive: true });
  await h.comes();
  await rest();
  assert.deepEqual([h.mac.sent().length, (await h.look(id)).run.status], [1, 'completed']);
});

test('시작했다는 말이 오지 않은 실행을 멈추면, 연결된 뒤에도 아무 단계도 하지 않는다', async (t) => {
  const h = await mail(t, { steps: [] });
  // Its Mac has the run, and could not say so.
  h.way.lost.up = true;
  const first = await h.begin();
  await until(() => h.kept((store) => store.run(first)));
  h.way.cut();
  await until(async () => !await h.online());
  assert.equal((await h.ask<{ run: { run: { status: string } } }>('/runs/' + first + '/cancel', {})).run.run.status, 'cancelled');
  h.way.mend();
  await until(h.online);
  await until(() => h.kept((store) => store.run(first)?.run.status === 'cancelled'));
  // Neither the start nor the stop came to the Mac.
  h.way.lost.down = true;
  const second = await h.begin(), heard: string[] = [];
  // It looks as if the Mac were there, and it may never answer. What has not begun is over at once all the same.
  assert.equal((await h.ask<{ run: { run: { status: string } } }>('/runs/' + second + '/cancel', {})).run.run.status, 'cancelled');
  await rest(50);
  h.way.cut();
  await until(async () => !await h.online());
  const one = inside(h.machine), hear = one.hear.bind(one);
  one.hear = (message) => { heard.push(message.type); hear(message); };
  h.way.mend();
  await h.ends(second, 'cancelled');
  await rest();
  assert.deepEqual([h.mac.sent(), heard.includes('start')], [[], false]);
});

for (const what of ['멈추면', '허용을 거두면', '자동화를 지우면'] as const) test('서버가 넘겨받았다는 답을 잃고 끊긴 사이에 ' + what + ' 다시 연결돼도 그대로 보내지 않는다', async (t) => {
  const h = await mail(t, { steps: [] }), one = inside(h.machine), hear = one.hear.bind(one);
  let lost = false;
  one.hear = (message) => { if (message.type === 'kept' && message.v) lost = true; else hear(message); };
  const id = await h.begin();
  await until(() => lost);
  h.way.cut();
  await until(async () => !await h.online());
  if (what === '멈추면') await h.ask('/runs/' + id + '/cancel', {});
  else if (what === '허용을 거두면') await h.allow(false);
  else await h.ask('/automations/' + h.automation, undefined, 'DELETE');
  // Between any two words there is time enough to send something out.
  let last = Promise.resolve();
  one.hear = (message) => { last = last.then(() => hear(message)).then(async () => { await rest(60); }); };
  h.way.mend();
  await h.ends(id, what === '멈추면' ? 'cancelled' : 'waiting');
  await rest(400);
  assert.deepEqual(h.mac.sent(), []);
});

for (const what of ['허용을 거두면', '보드를 지우면'] as const) test('실행에 쓸 파일을 받는 사이에 ' + what + ' 그대로 보내지 않는다', async (t) => {
  const h = await mail(t, { file: true }), one = inside(h.machine), fetchFile = one.fetchFile.bind(one), gone = what === '보드를 지우면';
  let ready = false, release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  one.fetchFile = async (...args) => { await fetchFile(...args); ready = true; await held; };
  await h.begin();
  await until(() => ready);
  if (gone) await h.ask('/flows/메일', undefined, 'DELETE'); else await h.allow(false);
  await rest(50);
  release();
  if (gone) await rest(400); else await until(async () => (await h.detail()).automation.state === 'waiting');
  assert.deepEqual([h.mac.asked(), h.mac.sent()], [gone ? [] : ['정리'], []]);
});

test('도는 중인 자동화를 지우면 미리 허용한 단계도 사람에게 묻는다', async (t) => {
  const h = await mail(t);
  h.mac.hold('정리');
  const id = await h.begin();
  await h.works(id);
  await h.ask('/automations/' + h.automation, undefined, 'DELETE');
  h.mac.hold();
  await h.ends(id, 'waiting');
  assert.deepEqual(h.mac.sent(), []);
});

test('끊긴 사이에 끝난 실행을 먼저 받고 나서 밀린 예약을 시작한다', async (t) => {
  const h = await mail(t);
  h.mac.hold('정리');
  const id = await h.begin();
  await h.works(id);
  h.way.cut();
  await until(async () => !await h.online());
  h.mac.hold();
  await until(() => h.kept((store) => store.run(id)?.run.status === 'completed'));
  h.clock('2026-12-30T09:41:00');
  h.way.mend();
  await until(async () => { const { past } = await h.detail(); return past.length === 2 && past.every(({ state }) => state === 'done'); }, '밀린 예약이 돌지 않았습니다.');
  assert.deepEqual([(await h.detail()).past[0].due, h.mac.sent().length], ['2026-12-29T23:00:00.000Z', 2]);
});

test('앞 보드가 두 번 끝난 소식이 한꺼번에 오면 나중 결과로 한 번만 시작한다', async (t) => {
  const h = await pair(t, [board('앞', [{ id: '모으기' }]), board('뒤', [{ id: '정리' }])]), one = inside(await h.comes()), send = one.send.bind(one);
  await h.gives('앞');
  const { automation: { id } } = await h.ask<{ automation: AutomationView }>('/automations', { flow_id: '뒤', trigger: { kind: 'board', flow_id: '앞' } });
  one.send = (message) => { if (message.type !== 'news' || message.news.run.status !== 'completed') send(message); };
  for (const title of ['먼저', '나중']) {
    await h.ask('/flows/앞/ops', { ops: [{ op: 'node.update', id: '모으기', set: { title } }] });
    const { run } = await h.run('앞');
    await until(() => h.kept((store) => store.run(run.id)?.run.status === 'completed'));
  }
  one.send = send;
  await h.bounce();
  await until(async () => (await h.ask<AutomationDetail>('/automations/' + id)).automation.state === 'done');
  const { past } = await h.ask<AutomationDetail>('/automations/' + id), begun = past.filter(({ run_id }) => run_id);
  assert.deepEqual([past.map(({ state }) => state).sort(), begun.length, h.here.asked()], [['done', 'skipped'], 1, ['정리']]);
  assert.match(JSON.stringify((await h.look(begun[0].run_id!)).steps[0].output), /나중 결과/);
});

test('밀린 소식을 받다가 다시 끊기거나 서버가 다시 켜져도, 나머지를 들은 뒤에 나중 결과로 한 번만 시작한다', async (t) => {
  const h = await pair(t, [board('앞', [{ id: '모으기' }]), board('뒤', [{ id: '정리' }])]), one = inside(await h.comes()), send = one.send.bind(one), runs: string[] = [];
  await h.gives('앞');
  const { automation: { id } } = await h.ask<{ automation: AutomationView }>('/automations', { flow_id: '뒤', trigger: { kind: 'board', flow_id: '앞' } });
  let told = 0;
  one.send = (message) => { if (message.type !== 'news' || message.news.run.status !== 'completed' || runs.indexOf(message.news.id) < told) send(message); };
  for (const title of ['먼저', '나중']) {
    await h.ask('/flows/앞/ops', { ops: [{ op: 'node.update', id: '모으기', set: { title } }] });
    const { run } = await h.run('앞');
    runs.push(run.id);
    await until(() => h.kept((store) => store.run(run.id)?.run.status === 'completed'));
  }
  // Only the first of the two gets through before the line breaks again.
  told = 1;
  await h.bounce();
  await h.ends(runs[0]);
  h.way.cut();
  await until(async () => !await h.online());
  await h.closes();
  await h.opens();
  await rest(400);
  assert.deepEqual(h.here.asked(), []);
  told = 2;
  h.way.mend();
  await until(async () => (await h.ask<AutomationDetail>('/automations/' + id)).automation.state === 'done');
  await rest();
  const { past } = await h.ask<AutomationDetail>('/automations/' + id);
  assert.deepEqual([past.map(({ state }) => state).sort(), h.here.asked()], [['done', 'skipped'], ['정리']]);
});

test('먼저 시작한 실행이 나중에 끝났으면 그 결과로 다음 보드를 시작한다', async (t) => {
  const h = await pair(t, [board('앞', [{ id: '모으기' }]), board('뒤', [{ id: '정리' }])]), one = inside(await h.comes()), send = one.send.bind(one), runs: string[] = [];
  await h.gives('앞');
  const { automation: { id } } = await h.ask<{ automation: AutomationView }>('/automations', { flow_id: '뒤', trigger: { kind: 'board', flow_id: '앞' } }), over = (run: string) => until(() => h.kept((store) => store.run(run)?.run.status === 'completed'));
  one.send = (message) => { if (message.type !== 'news' || message.news.run.status !== 'completed') send(message); };
  h.mac.hold('느린');
  for (const title of ['느린', '빠른']) {
    await h.ask('/flows/앞/ops', { ops: [{ op: 'node.update', id: '모으기', set: { title } }] });
    runs.push((await h.run('앞')).run.id);
    await until(() => h.mac.asked().includes(title));
  }
  await over(runs[1]);
  h.clock('2026-12-30T07:00:10');
  h.mac.hold();
  await over(runs[0]);
  one.send = send;
  await h.bounce();
  await until(async () => (await h.ask<AutomationDetail>('/automations/' + id)).automation.state === 'done');
  const { past } = await h.ask<AutomationDetail>('/automations/' + id);
  assert.match(JSON.stringify((await h.look(past.find(({ run_id }) => run_id)!.run_id!)).steps[0].output), /느린 결과/);
});

test('지운 보드의 밀린 소식은 기다리지 않는다', async (t) => {
  const h = await pair(t, [board('앞', [{ id: '모으기' }]), board('뒤', [{ id: '정리' }])]), one = inside(await h.comes()), send = one.send.bind(one);
  await h.gives('앞');
  await h.gives('뒤');
  one.send = (message) => { if (message.type !== 'news' || message.news.run.status !== 'completed') send(message); };
  const { run: { id } } = await h.run('앞');
  await until(() => h.kept((store) => store.run(id)?.run.status === 'completed'));
  const { automation } = await h.ask<{ automation: AutomationView }>('/automations', { flow_id: '뒤', trigger: daily, zone: 'Asia/Seoul' });
  h.clock('2026-12-30T08:00:01');
  await h.bounce();
  assert.deepEqual(h.mac.asked(), ['모으기']);
  await h.ask('/flows/앞', undefined, 'DELETE');
  one.send = send;
  await until(async () => (await h.ask<AutomationDetail>('/automations/' + automation.id)).automation.state === 'done');
});

test('폴더를 고르는 사이에 보드를 다른 Mac으로 옮기면 자동화를 만들거나 켜지 않는다', async (t) => {
  const h = await pair(t, [board('견적', [{ id: '정리' }])]), one = inside(await h.comes()), { folder } = one.asks, trigger = { kind: 'folder', path: h.inbox };
  await h.gives('견적');
  let asked = false, release = () => {};
  const wait = () => { asked = false; const held = new Promise<void>((done) => { release = done; }); one.asks.folder = async (args) => { const found = await folder(args); asked = true; await held; return found; }; };
  wait();
  const made = h.ask<{ error: string }>('/automations', { flow_id: '견적', trigger }, 'POST', 409);
  await until(() => asked);
  await h.gives('견적', 'server');
  release();
  assert.match((await made).error, /실행할 Mac이 바뀌었습니다/);
  assert.deepEqual((await h.ask<{ automations: unknown[] }>('/automations')).automations, []);
  await h.gives('견적');
  const { automation: { id } } = await h.ask<{ automation: AutomationView }>('/automations', { flow_id: '견적', trigger: daily, zone: 'Asia/Seoul' });
  wait();
  const changed = h.ask<{ error: string }>('/automations/' + id, { trigger }, 'POST', 409);
  await until(() => asked);
  await h.gives('견적', 'server');
  release();
  assert.match((await changed).error, /실행할 Mac이 바뀌었습니다/);
  assert.equal((await h.ask<AutomationDetail>('/automations/' + id)).automation.trigger.kind, 'time');
});

test('멈춘 뒤에 온 명령의 결과도 잃지 않고 사람에게 확인을 맡긴다', async (t) => {
  const h = await mail(t, { steps: [] }), one = inside(h.machine), send = one.send.bind(one), sending = async () => (await h.look(id)).steps.find(({ node_id }) => node_id === '보내기')?.status;
  h.mac.hold('보내기');
  const id = await h.begin();
  await until(async () => h.mac.sent().length === 1 && await sending() === 'running');
  let lost = 0;
  one.send = (message) => { if (message.type === 'news' && message.news.steps.some(({ status }) => status === 'needs_check')) lost++; else send(message); };
  await h.ask('/runs/' + id + '/cancel', {});
  await until(() => lost);
  one.send = send;
  await h.bounce();
  await until(async () => await sending() === 'needs_check', '명령의 결과를 알 수 없다는 소식이 오지 않았습니다.');
  assert.deepEqual([(await h.look(id)).run.status, h.kept((store) => store.taken.unsettled())], ['cancelled', []]);
});

test('Mac을 빼는 일은 한 번에 적히고, 꺼진 Mac이 계속할 수 있다는 것을 알린다', async (t) => {
  const h = await mail(t), { write } = Machines.prototype as unknown as { write: () => void };
  h.mac.hold('정리');
  const id = await h.begin();
  await h.works(id);
  h.way.cut();
  await until(async () => !await h.online());
  (Machines.prototype as unknown as { write: () => void }).write = () => { throw new Error('synthetic'); };
  try { await h.ask('/machines/' + h.id, undefined, 'DELETE', 500); } finally { (Machines.prototype as unknown as { write: () => void }).write = write; }
  assert.deepEqual([(await h.look(id)).run.status, (await h.machines()).machines.length], ['running', 2]);
  await h.ask('/machines/' + h.id, undefined, 'DELETE');
  const { run, events } = await h.look(id);
  assert.equal(run.status, 'failed');
  assert.match((events.at(-1)!.payload as { reason: string }).reason, /다시 연결될 때까지 남은 단계를 계속할 수 있습니다/);
});

test('도는 중에는 폴더 연결을 바꿀 수 없고, 다른 Mac으로 옮긴 보드의 폴더 자동화는 꺼진다', async (t) => {
  const h = await pair(t, [board('폴더', [{ id: '읽기' }]), board('견적', [{ id: '정리' }])]), one = inside(await h.comes()), take = one.asks.take;
  await h.ask('/projects', { flow_id: '폴더', path: h.inbox, machine: h.id });
  h.mac.hold('읽기');
  const { run: { id } } = await h.run('폴더');
  await h.works(id);
  assert.match((await h.ask<{ error: string }>('/projects', { flow_id: '폴더', path: null }, 'POST', 409)).error, /실행 중인 보드의 폴더 연결/);
  h.mac.hold();
  await h.ends(id);
  await h.ask('/projects', { flow_id: '폴더', path: null });
  // The board goes to another Mac while a new file is on its way.
  await h.gives('견적');
  const { automation } = await h.ask<{ automation: AutomationView }>('/automations', { flow_id: '견적', trigger: { kind: 'folder', path: h.inbox } }), detail = () => h.ask<AutomationDetail>('/automations/' + automation.id);
  let taken = false, release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  one.asks.take = async (args) => { const files = await take(args); taken = true; await held; return files; };
  writeFileSync(join(h.inbox, '견적.txt'), 'synthetic');
  await h.bounce();
  h.clock('2026-12-30T07:00:13');
  await h.bounce();
  await until(() => taken);
  await h.gives('견적', 'server');
  release();
  await until(async () => (await detail()).automation.enabled === false || (await h.bounce(), false), '폴더 자동화가 꺼지지 않았습니다.', 20);
  const { automation: { problem }, past } = await detail();
  assert.match(problem!, /실행할 Mac이 바뀌어/);
  assert.deepEqual([past, h.here.asked(), h.mac.asked()], [[], [], ['읽기']]);
  // Turned on again, what is in the folder by now is not new.
  await h.ask('/automations/' + automation.id, { enabled: true });
  await h.bounce();
  h.clock('2026-12-30T07:01:00');
  await h.bounce();
  assert.deepEqual([(await detail()).automation.enabled, (await detail()).past], [true, []]);
});

test('다시 켜진 Mac은 혼자 이어 갈 때가 지나도, 연결된 서버가 다 말하기 전에는 아무것도 보내지 않는다', async (t) => {
  const h = await mail(t);
  h.mac.hold('정리');
  const id = await h.begin();
  await h.works(id);
  await h.stop();
  await until(async () => !await h.online());
  await h.allow(false);
  await h.ask('/runs/' + id + '/cancel', {});
  h.mac.hold();
  // The welcome is there. What was taken back meanwhile is still on its way.
  const one = inside(h.start({ aloneMs: 100 })), hear = one.hear.bind(one), late: ToMachine[] = [];
  one.hear = (message) => { if (message.type === 'welcome') hear(message); else late.push(message); };
  await until(() => late.some(({ type }) => type === 'stop'));
  await rest(500);
  assert.deepEqual(h.mac.asked(), ['정리']);
  one.hear = hear;
  late.forEach(hear);
  await h.ends(id, 'cancelled');
  await rest();
  assert.deepEqual([h.mac.asked(), h.mac.sent()], [['정리'], []]);
});

test('서버에 닿지 못한 채 연결만 끊긴 Mac은 때가 되면 하던 실행을 혼자 이어 간다', async (t) => {
  const h = await mail(t);
  h.mac.hold('정리');
  const id = await h.begin();
  await h.works(id);
  await h.stop();
  await until(async () => !await h.online());
  h.mac.hold();
  const one = inside(h.start({ aloneMs: 150 }));
  let heard = false;
  one.hear = () => { heard = true; };
  await until(() => heard);
  await rest(300);
  assert.deepEqual(h.mac.sent(), []);
  h.way.cut();
  await until(() => h.mac.sent().length);
});

test('서버에서 이미 멈춘 실행의 단계는 밖에서 온 에이전트에게 넘기지 않는다', async (t) => {
  const h = await pair(t, [board('뉴스', [{ id: '하나' }])]), one = inside(await h.comes()), hear = one.hear.bind(one), late: ToMachine[] = [];
  await h.gives('뉴스');
  await rest(50);
  one.hear = (message) => { late.push(message); };
  const { run: { id } } = await h.run('뉴스', []), next = h.ask<{ error: string }>('/runs/' + id + '/next', { agent: 'claude' }, 'POST', 409);
  await until(() => late.some(({ type }) => type === 'ask'));
  await h.ask('/runs/' + id + '/cancel', {});
  await until(() => late.some(({ type }) => type === 'stop'));
  // It answers before it comes to the stop.
  while (late.length) { hear(late.shift()!); await rest(15); }
  one.hear = hear;
  assert.match((await next).error, /이미 끝난 실행/);
});

test('서버가 적어 두었다고 답하기 전에는 밖에서 온 에이전트에게도 첫 단계를 넘기지 않는다', async (t) => {
  const h = await pair(t, [board('뉴스', [{ id: '하나' }])]), one = inside(await h.comes()), hear = one.hear.bind(one), late: ToMachine[] = [];
  await h.gives('뉴스');
  one.hear = (message) => { if (message.type === 'kept' && message.v > 0) late.push(message); else hear(message); };
  const { run: { id } } = await h.run('뉴스', []), next = () => h.ask<{ packet: { node_id: string } | null }>('/runs/' + id + '/next', { agent: 'claude' });
  await until(() => late.length);
  assert.equal((await next()).packet, null);
  one.hear = hear;
  for (const message of late) hear(message);
  await until(async () => (await next()).packet?.node_id === '하나');
});

test('서버의 답을 기다리는 사이에 연결이 끊기면 단계를 넘기지 않아, 다시 연결된 뒤 바로 받을 수 있다', async (t) => {
  const h = await pair(t, [board('뉴스', [{ id: '하나' }])]), one = inside(await h.comes()), hear = one.hear.bind(one);
  await h.gives('뉴스');
  let asked = false, kept: ToMachine | undefined;
  one.hear = (message) => {
    if (message.type === 'kept' && message.v > 0) kept = message; else hear(message);
    asked ||= message.type === 'ask' && message.what === 'next';
    if (!asked || !kept) return;
    // The word comes, and the line breaks before the step is on its way.
    one.hear = hear;
    hear(kept);
    h.way.cut();
  };
  const { run: { id } } = await h.run('뉴스', []);
  await h.ask('/runs/' + id + '/next', { agent: 'claude' }, 'POST', 409);
  await rest(120);
  h.way.mend();
  await until(h.online);
  const { packet } = await h.ask<{ packet: { node_id: string } | null }>('/runs/' + id + '/next', { agent: 'claude' });
  assert.equal(packet?.node_id, '하나');
});

test('멈추는 중인 실행의 단계는 밖에서 온 에이전트에게 넘기지 않는다', async (t) => {
  const h = await pair(t, [board('뉴스', [{ id: '하나' }])]), one = inside(await h.comes()), hear = one.hear.bind(one), late: ToMachine[] = [];
  await h.gives('뉴스');
  const { run: { id } } = await h.run('뉴스', []);
  await until(() => h.kept((store) => store.taken.kept(id)));
  one.hear = (message) => { late.push(message); };
  const next = h.ask<{ error: string }>('/runs/' + id + '/next', { agent: 'claude' }, 'POST', 409);
  await until(() => late.some(({ type }) => type === 'ask'));
  await h.ask('/runs/' + id + '/cancel', {});
  await until(() => late.some(({ type }) => type === 'stop'));
  // Its answer is on the way when the person stops the run.
  while (late.length) { hear(late.shift()!); await rest(15); }
  one.hear = hear;
  assert.match((await next).error, /멈추는 중/);
  await h.ends(id, 'cancelled');
  assert.deepEqual(await h.ask('/runs/' + id + '/next', { agent: 'claude' }), { packet: null, status: 'cancelled', waiting: [] });
});

for (const what of ['멈추면', '옮긴 뒤 지우면'] as const) test('밀린 소식이 있는 실행을 ' + what + ' 그 Mac이 꺼져 있어도 다른 보드는 기다리지 않는다', async (t) => {
  const h = await mail(t, { steps: [], also: [board('앞', [{ id: '모으기' }]), board('뒤', [{ id: '정리' }])] }), one = inside(h.machine), send = one.send.bind(one), stops = what === '멈추면';
  await h.gives('앞');
  const { automation } = await h.ask<{ automation: AutomationView }>('/automations', { flow_id: '뒤', trigger: { kind: 'board', flow_id: '앞' } });
  let told = false, stuck = '';
  // Nothing comes through of the one that is stopped before it has begun. Of the other only how its command ended is missing.
  one.send = (message) => {
    if (message.type !== 'news') return send(message);
    const { run: { flow_id, status }, steps } = message.news;
    if (flow_id === '앞' ? told || status !== 'completed' : !stops && !steps.some((step) => step.status === 'needs_check')) send(message);
  };
  if (!stops) h.mac.hold('보내기');
  stuck = await h.begin();
  if (stops) await until(() => h.kept((store) => store.run(stuck)));
  else {
    await until(async () => h.mac.sent().length === 1 && (await h.look(stuck)).steps.some(({ status }) => status === 'running'));
    await h.ask('/runs/' + stuck + '/cancel', {});
    await h.ends(stuck, 'cancelled');
    await until(() => h.kept((store) => store.run(stuck)?.steps.some(({ status }) => status === 'needs_check')));
  }
  const { run: { id } } = await h.run('앞');
  await until(() => h.kept((store) => store.run(id)?.run.status === 'completed'));
  told = true;
  await h.bounce();
  await h.ends(id);
  assert.deepEqual(h.here.asked(), []);
  h.way.cut();
  await until(async () => !await h.online());
  if (stops) await h.ask('/runs/' + stuck + '/cancel', {});
  else { await h.gives('메일', 'server'); await h.ask('/flows/메일', undefined, 'DELETE'); }
  await until(async () => (await h.ask<AutomationDetail>('/automations/' + automation.id)).automation.state === 'done', '꺼진 Mac을 기다립니다.', 80);
  assert.deepEqual(h.here.asked(), ['정리']);
});

for (const where of ['서버', '다른 Mac'] as const) test(where + '의 시계가 되돌려져도 나중에 끝난 실행의 결과로 다음 보드를 시작한다', async (t) => {
  const h = await pair(t, [board('앞', [{ id: '모으기' }]), board('뒤', [{ id: '정리' }])]), here = where === '서버', one = inside(await h.comes()), send = one.send.bind(one);
  await h.gives(here ? '뒤' : '앞');
  const { automation: { id } } = await h.ask<{ automation: AutomationView }>('/automations', { flow_id: '뒤', trigger: { kind: 'board', flow_id: '앞' } });
  // The board after it cannot begin yet: its Mac is off, or has yet to tell.
  if (here) { await h.stop(); await until(async () => !await h.online()); }
  else one.send = (message) => { if (message.type !== 'news' || message.news.run.status !== 'completed') send(message); };
  for (const [title, at] of [['먼저', '07:05:02'], ['나중', '07:05:01']]) {
    h.clock('2026-12-30T' + at);
    await h.ask('/flows/앞/ops', { ops: [{ op: 'node.update', id: '모으기', set: { title } }] });
    const run = (await h.run('앞')).run.id;
    if (here) await h.ends(run); else await until(() => h.kept((store) => store.run(run)?.run.status === 'completed'));
  }
  one.send = send;
  if (here) await h.comes(); else await h.bounce();
  await until(async () => (await h.ask<AutomationDetail>('/automations/' + id)).automation.state === 'done');
  const { past } = await h.ask<AutomationDetail>('/automations/' + id);
  assert.match(JSON.stringify((await h.look(past.find(({ run_id }) => run_id)!.run_id!)).steps[0].output), /나중 결과/);
});

test('폴더를 확인하는 사이에 보드를 옮겼다가 되돌려도, 고른 Mac의 폴더에 있던 파일을 새 파일로 보지 않는다', async (t) => {
  const h = await pair(t, [board('견적', [{ id: '정리' }])]), one = inside(await h.comes()), { folder, read } = one.asks, there = join(h.folder, '그 Mac의 폴더');
  await h.gives('견적');
  // The same path is another folder there, and something is in it.
  mkdirSync(there);
  writeFileSync(join(there, '전부터.txt'), 'synthetic');
  let asked = false, release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  one.asks.folder = async (args) => { const found = await folder(args); asked = true; await held; return found; };
  one.asks.read = async () => { await h.gives('견적'); return read({ path: there }); };
  const made = h.ask<{ automation: AutomationView }>('/automations', { flow_id: '견적', trigger: { kind: 'folder', path: h.inbox } });
  await until(() => asked);
  await h.gives('견적', 'server');
  release();
  const { automation: { id } } = await made;
  await h.bounce();
  h.clock('2026-12-30T07:00:13');
  await h.bounce();
  await rest();
  assert.deepEqual([(await h.ask<AutomationDetail>('/automations/' + id)).past, h.mac.asked()], [[], []]);
});


test('밖에서 온 에이전트가 단계를 받고 돌아오지 않으면 그 Mac이 단계를 되돌려 놓는다', async (t) => {
  const h = await pair(t, [board('뉴스', [{ id: '하나', agent: 'manual' }])], { tendMs: 50 });
  await h.comes();
  await h.gives('뉴스');
  const { run: { id } } = await h.run('뉴스', []), status = async () => (await h.look(id)).steps.find(({ node_id }) => node_id === '하나')?.status;
  assert((await h.ask<{ packet?: StepPacket }>('/runs/' + id + '/next', {})).packet);
  assert.equal(await status(), 'claimed');
  h.clock('2027-01-04T07:00:00');
  await until(async () => await status() === 'ready');
});

test('연결을 여는 도중에 꺼도 조용히 끝난다', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'aflow-closing-')), server = createServer();
  t.after(async () => { server.close(); await rm(folder, { recursive: true, force: true }); });
  const port = await listenTest(server);
  const machine = new Machine({ server: 'http://127.0.0.1:' + port, key: 'mac_' + 'x'.repeat(40), dataDir: folder, hardware: 'first', listModels: async () => [], activityHome: folder });
  const refused = new Promise<void>((done) => server.on('upgrade', async (_, socket) => { socket.on('error', () => {}); await machine.close(); socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'); done(); }));
  machine.start();
  await refused;
  await rest(100);
});
