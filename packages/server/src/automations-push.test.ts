import assert from 'node:assert/strict';
import { cpSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { localeTag, normalizeEdge, normalizeNode, type AutomationDetail, type AutomationView, type FlowDoc, type FlowNode, type PushDevice } from '@aflow/core';
import { createApp } from './app.ts';
import { decrypt, receiver } from './push.fixture.ts';
import { seed } from './seed.fixture.ts';
import { guestAt } from './session.fixture.ts';

/** The app with a board that stops for a person, and a stand-in for the push services. Nothing leaves this Mac. */
async function house(t: TestContext) {
  const folder = await mkdtemp(join(tmpdir(), 'aflow-push-')), dataDir = join(folder, 'data'), fake = join(folder, 'claude');
  writeFileSync(fake, '#!' + process.execPath + '\nconst text=require("node:fs").readFileSync(0,"utf8");console.log(JSON.stringify({structured_output:{locale:/Output locale: ([a-zA-Z-]+)/.exec(text)?.[1]??"ko",answer:"요약"}}));', { mode: 0o755 });
  const doc: FlowDoc = { flow: { id: 'quote', title: '견적 비교', layout: 'LR', rev: 0, mode: 'concept', created_at: '', updated_at: '' },
    nodes: ([{ id: 'read', title: '읽기', kind: 'agent', agent: 'claude' }, { id: 'look', title: '금액 확인', kind: 'approval' }] as FlowNode[]).map(normalizeNode), edges: [normalizeEdge({ id: 'e', source: 'read', target: 'look' })] };
  seed(dataDir, doc);
  const out: { url: string; body: Buffer }[] = [];
  let deliver = async () => new Response(null, { status: 201 });
  const make = (dataDir: string, now?: () => number) => createApp({ dataDir, humanToken: 'fixture-owner', cwd: folder, activityHome: folder, projectDir: folder, listModels: async () => [], executables: { claude: fake }, now,
    pushFetch: async (url, init) => { const answer = await Promise.race([deliver(), new Promise<never>((_, fail) => init!.signal!.addEventListener('abort', () => fail(init!.signal!.reason), { once: true }))]); out.push({ url: String(url), body: Buffer.from(init!.body as Uint8Array) }); return answer; } });
  let app = make(dataDir), origin = await app.listen(0), page: Record<string, string> = {};
  const seen = (dir = dataDir) => { page = guestAt(origin, dir); };
  seen();
  t.after(async () => { await app.close(); await rm(folder, { recursive: true, force: true }); });
  /** The server closes, and one opens again, on the same boards or on others. */
  const reopen = async (from = dataDir, now?: () => number) => { await app.close(); app = make(from, now); origin = await app.listen(0); seen(from); };
  const ask = async <T>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST', as?: Record<string, string>) => {
    const response = await fetch(origin + '/api' + path, { method, headers: { 'content-type': 'application/json', ...as ?? page }, ...(body !== undefined && { body: JSON.stringify(body) }) });
    return { status: response.status, data: await response.json() as T };
  };
  const until = async (done: () => boolean) => { for (let i = 0; i < 300; i++) { if (done()) return; await new Promise((next) => setTimeout(next, 20)); } assert.fail('알림이 오지 않았습니다.'); };
  return { ask, until, out, origin, dataDir, folder, reopen, answers: (how: typeof deliver) => { deliver = how; } };
}

test('사람을 기다리면 두 등록 기기에 각 언어로 한 번씩 알리고 해당 자동화를 연다', async (t) => {
  const h = await house(t), phone = receiver(), laptop = receiver('https://fcm.googleapis.com/fcm/send/laptop');
  const { data: { device } } = await h.ask<{ device: PushDevice }>('/push/devices', { subscription: phone.subscription, name: 'iPhone' });
  const { data: { device: second } } = await h.ask<{ device: PushDevice }>('/push/devices', { subscription: laptop.subscription, name: 'Mac', locale: 'en' });
  const { data: { automation: { id } } } = await h.ask<{ automation: AutomationView }>('/automations', {
    flow_id: 'quote', locale: 'ja', trigger: { kind: 'time', schedule: { every: 'week', days: [1], at: '08:00' } },
  });
  assert.equal((await h.ask('/automations/' + id + '/run', {})).status, 200);
  await h.until(() => h.out.length === 2);
  await new Promise((done) => setTimeout(done, 100));
  assert.equal(h.out.length, 2);
  const common = { title: '견적 비교', url: '/?automation=' + id, tag: id };
  assert.ok(h.out.every(({ body }) => !body.includes('견적')));
  const message = (target: typeof phone) => decrypt(h.out.find(({ url }) => url === target.subscription.endpoint)!.body, target);
  assert.deepEqual(message(phone), { ...common, body: '확인을 기다립니다 · ‘금액 확인’ 단계', lang: localeTag('ko') });
  assert.deepEqual(message(laptop), { ...common, body: 'Action required · Step “금액 확인”', lang: localeTag('en') });

  const refreshed = await h.ask<{ device: PushDevice }>('/push/devices', {
    subscription: phone.subscription, name: 'ignored', locale: 'es', expected_id: device.id,
  });
  assert.deepEqual(refreshed.data.device, { ...device, locale: 'es' });
  assert.deepEqual((await h.ask<{ devices: PushDevice[] }>('/push')).data.devices, [refreshed.data.device, second]);
  assert.equal((await h.ask<{ automation: AutomationView }>('/automations/' + id)).data.automation.locale, 'ja');
  await h.ask('/push/test', { id: device.id });
  assert.equal(h.out.length, 3);
  assert.equal(decrypt(h.out[2].body, phone).body, 'Esta es una notificación de prueba.');
  for (const { id } of [device, second]) {
    assert.deepEqual((await h.ask('/push/devices/' + id, undefined, 'DELETE')).data, { ok: true });
  }
  assert.equal((await h.ask<{ sent: number }>('/push/test', {})).data.sent, 0);
});

test('알림 기기는 로그인한 화면에서만 보고 바꾸며, 키는 이 사용자만 읽는다', async (t) => {
  const h = await house(t), { subscription } = receiver();
  for (const as of [{}, { ...guestAt(h.origin, h.dataDir), 'sec-fetch-site': 'cross-site' }] as Record<string, string>[]) {
    assert.equal((await h.ask('/push', undefined, 'GET', as)).status, 403);
    assert.equal((await h.ask('/push/devices', { subscription, name: '몰래' }, 'POST', as)).status, 403);
    assert.equal((await h.ask('/push/test', {}, 'POST', as)).status, 403);
  }
  assert.deepEqual((await h.ask<{ devices: PushDevice[] }>('/push')).data.devices, []);
  assert.equal(statSync(join(h.dataDir, 'push-key.pem')).mode & 0o777, 0o600);
});

const daily = { kind: 'time', schedule: { every: 'week', days: [0, 1, 2, 3, 4, 5, 6], at: '08:00' } };

test('알림을 보내는 도중 서버가 꺼지면 다시 켜진 뒤 한 번 보낸다', async (t) => {
  const h = await house(t), phone = receiver();
  await h.ask('/push/devices', { subscription: phone.subscription, name: 'iPhone' });
  const { data: { automation: { id } } } = await h.ask<{ automation: AutomationView }>('/automations', { flow_id: 'quote', trigger: daily });
  let tries = 0;
  h.answers(() => { tries++; return new Promise(() => {}); });
  await h.ask('/automations/' + id + '/run', {});
  await h.until(() => tries > 0);
  h.answers(async () => new Response(null, { status: 201 }));
  await h.reopen();
  await h.until(() => h.out.length > 0);
  await h.reopen();
  await new Promise((done) => setTimeout(done, 100));
  assert.deepEqual(h.out.map(({ body }) => decrypt(body, phone).body), ['확인을 기다립니다 · ‘금액 확인’ 단계']);
});

test('새 버전을 시험하려고 옛 버전이 만든 사본에서는 예약이 돌지 않는다', async (t) => {
  const h = await house(t), { data: { automation: { id } } } = await h.ask<{ automation: AutomationView }>('/automations', { flow_id: 'quote', trigger: daily });
  const later = () => Date.now() + 3 * 86_400_000, trial = join(await mkdtemp(join(tmpdir(), 'anthill-update-')), 'data'), named = join(h.folder, 'anthill-update-x', 'data'), past = async () => (await h.ask<AutomationDetail>('/automations/' + id)).data.past.length;
  // An older version knows nothing of automations, so all of it is in its copy.
  await h.reopen();
  mkdirSync(join(h.folder, 'anthill-update-x'));
  await h.reopen(join(h.folder, 'empty'));
  for (const copy of [trial, named]) cpSync(h.dataDir, copy, { recursive: true });
  await h.reopen(trial, later);
  await new Promise((done) => setTimeout(done, 300));
  assert.equal(await past(), 0);
  // Somebody may keep their boards in a folder that is only called like that.
  await h.reopen(named, later);
  await new Promise((done) => setTimeout(done, 300));
  assert.equal(await past(), 1);
  await h.reopen(h.dataDir, later);
  await new Promise((done) => setTimeout(done, 300));
  assert.equal(await past(), 1);
});

test('승인을 기다리던 보드를 지우면 보내지 못한 알림도 지운다', async (t) => {
  const h = await house(t), phone = receiver();
  await h.ask('/push/devices', { subscription: phone.subscription, name: 'iPhone' });
  const { data: { automation: { id } } } = await h.ask<{ automation: AutomationView }>('/automations', { flow_id: 'quote', trigger: daily });
  let tries = 0;
  h.answers(() => { tries++; return new Promise(() => {}); });
  await h.ask('/automations/' + id + '/run', {});
  await h.until(() => tries > 0);
  assert.equal((await h.ask('/flows/quote', undefined, 'DELETE')).status, 200);
  h.answers(async () => new Response(null, { status: 201 }));
  await h.reopen();
  await new Promise((done) => setTimeout(done, 300));
  assert.equal(h.out.length, 0);
});
