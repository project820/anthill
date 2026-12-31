import assert from 'node:assert/strict';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { WebSocket } from 'ws';
import { MACHINE_PROTOCOL } from '@aflow/core';
import { receiver } from './push.fixture.ts';
import { Touch, type TouchHelper } from './touch.ts';
import { test, type TestContext } from 'node:test';
import { chmodSync, existsSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from './app.ts';
import { FakeTouch, fakePasskey } from './confirm.fixture.ts';

const tail = 'https://probe.example.ts.net:5399', email = 'owner@example.com';
type Headers = Record<string, string>;
async function setup(t: TestContext, touch: TouchHelper = new FakeTouch(), addresses?: () => string[]) {
  const dir = mkdtempSync(join(tmpdir(), 'anthill-confirm-')), missing = join(dir, 'missing');
  let time = Date.now(), pushes = 0;
  const start = () => createApp({ dataDir: dir, now: () => time, touch, addresses, pushFetch: async () => { pushes++; throw new Error('offline'); }, activityHome: dir, projectDir: dir, cwd: dir, tailnetOrigin: tail,
    mac: { tailscale: async () => [{ Self: { DNSName: 'probe.example.ts.net.', UserID: 1 }, User: { '1': { LoginName: email, DisplayName: '합성 주인' } } }], person: async () => '합성' },
    executables: { codex: missing, claude: missing, grok: missing }, listModels: async () => [] });
  let app = start(), origin = await app.listen(0);
  t.after(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }); });
  const owner = { 'x-human-token': app.humanToken };
  const call = (path: string, body?: unknown, headers: Headers = owner, method = body === undefined ? 'GET' : 'POST') =>
    new Promise<{ status: number; json: any; pass?: string }>((done, fail) => {
      const sent = request({ host: '127.0.0.1', port: new URL(origin).port, method, path: '/api' + path, headers: { 'content-type': 'application/json', ...headers } }, response => {
        let text = '';
        response.on('data', part => { text += part; });
        response.on('end', () => done({ status: response.statusCode!, json: JSON.parse(text), pass: response.headers['x-anthill-pass'] as string }));
      });
      sent.on('error', fail); sent.end(body === undefined ? undefined : JSON.stringify(body));
    });
  const remote = { host: new URL(tail).host, 'tailscale-user-login': email, 'x-forwarded-for': '100.90.10.2' };
  async function login(away = false) {
    const screen = { 'x-anthill-desktop': '1', 'sec-fetch-site': 'same-origin', origin: away ? tail : origin, ...(away && remote) };
    const session = await call('/session', {}, screen);
    assert.equal(session.json.account?.owner, true);
    return { ...screen, 'x-human-token': session.json.token as string };
  }
  async function pending(away = false, command = true, run = ['/bin/echo', 'probe']) {
    const agent = { 'x-actor': 'agent', ...(away && remote) };
    const flow = (await call('/flows', { title: '합성 보드', mode: 'concept' }, agent)).json.doc.flow.id;
    const node = { id: 'cmd', title: '단계', ...(command ? { kind: 'task', run } : { kind: 'approval' }) };
    assert.equal((await call('/flows/' + flow + '/ops', { ops: [{ op: 'node.add', node }] }, agent)).status, 200);
    const path = '/flows/' + flow + '/runs', detail = (await call(path, { inputs: {} }, agent)).json.run;
    const ask = detail.approvals[0], url = '/runs/' + detail.run.id;
    const body = { decision: 'approved', args_hash: ask.args_hash, visit: ask.visit };
    const decide = (headers: Headers = owner, changes = {}) => call(url + '/approvals/cmd/decide', { ...body, ...changes }, headers);
    return { flow, path, url, agent, decide };
  }
  const enroll = async () => {
    const reply = await call('/confirm/devices', { kind: 'mac' });
    assert.equal(reply.status, 200);
    return reply.json.device.id as string;
  };
  const answer = async (id: string, device: string, headers: Headers = owner) => {
    assert.equal((await call('/confirm/asks/' + id + '/mac', { device }, headers)).status, 200);
    return { ...headers, 'x-anthill-confirm': id };
  };
  return { call, dir, login, origin: () => origin, pushes: () => pushes, pending, owner, remote, enroll, answer, advance(ms: number) { time += ms; },
    open() {
      const file = join(dir, 'confirm-open.json');
      writeFileSync(file, JSON.stringify({ until: time + 900_000 }), { mode: 0o600 });
      utimesSync(file, new Date(time), new Date(time));
    },
    async restart() { await app.close(); app = start(); origin = await app.listen(0); owner['x-human-token'] = app.humanToken; } };
}

for (const away of [false, true]) for (const known of [false, true]) test('A1 HTTP alone stays pending ' + [away ? 'tailnet' : 'loopback', known], async t => {
  const h = await setup(t);
  if (known) await h.enroll();
  const p = await h.pending(away);
  assert.equal((await p.decide(p.agent)).status, 403);
  const reply = await p.decide(await h.login(away));
  assert.equal(reply.status, 403);
  assert.equal(known ? reply.json.confirm.about.kind : reply.json.confirm.needs, known ? 'command' : 'device');
  const { run } = (await h.call(p.url, undefined, p.agent)).json;
  assert.equal(run.approvals[0].status, 'pending');
  assert.equal(run.steps.find((s: any) => s.node_id === 'cmd').status, 'waiting_approval');
});

test('A2/3 approvals bind the run, visit, hash, always flag, login and deadline and are single use', async t => {
  const h = await setup(t), device = await h.enroll(), p = await h.pending(), other = await h.pending();
  const ask = async () => h.answer((await p.decide()).json.confirm.id, device);
  const proof = await ask();
  assert.equal((await other.decide(proof)).status, 403);
  assert.equal((await p.decide(proof, { visit: 2 })).status, 409);
  assert.equal((await p.decide(proof, { args_hash: 'changed' })).status, 409);
  assert.equal((await p.decide(proof, { always_allow: true })).status, 403);
  assert.equal((await p.decide({ ...proof, ...await h.login() })).status, 403);
  h.advance(360_000);
  assert.equal((await p.decide(proof)).status, 403);
  const fresh = await ask();
  assert.deepEqual((await Promise.all([p.decide(fresh), p.decide(fresh)])).map(r => r.status).sort(), [200, 409]);
  assert.equal((await other.decide(fresh)).status, 403);
});

test('A4 changing an approved file still stops execution', async t => {
  const h = await setup(t), file = join(h.dir, 'probe.sh'), device = await h.enroll();
  writeFileSync(file, '#!/bin/sh\necho first\n', { mode: 0o700 });
  const p = await h.pending(false, true, [file]), proof = await h.answer((await p.decide()).json.confirm.id, device);
  writeFileSync(file, '#!/bin/sh\necho second\n');
  assert.equal((await p.decide(proof)).status, 409);
  assert.equal((await h.call(p.url)).json.run.approvals[0].status, 'pending');
});

test('A6/14 only results accept a pass for the same login within 12 hours', async t => {
  const h = await setup(t), device = await h.enroll(), login = await h.login();
  const result = () => h.pending(false, false);
  const p = await result(), id = (await p.decide(login)).json.confirm.id;
  const response = await p.decide(await h.answer(id, device, login));
  assert.match(response.pass!, /^c_[\w-]{43}$/);
  const pass = { ...login, 'x-anthill-pass': response.pass! };
  assert.equal((await (await result()).decide(pass)).status, 200);
  assert.equal((await (await h.pending()).decide(pass)).status, 403);
  assert.equal((await (await result()).decide({ ...pass, ...await h.login() })).status, 403);
  h.advance(43_200_000);
  assert.equal((await (await result()).decide(pass)).status, 403);
  await h.call('/session', undefined, login, 'DELETE');
  assert.equal((await (await result()).decide(pass)).status, 401);
});

test('A7/13/23 phone-only enrollment, challenge lifetime and duplicate credentials', async t => {
  const h = await setup(t), user = await h.login(true), key = fakePasskey(tail), path = '/confirm/devices';
  const start = () => h.call(path, { kind: 'passkey', name: '휴대폰' }, user);
  assert.equal((await start()).status, 403);
  h.open();
  const create = async () => {
    const { creation } = (await start()).json;
    return { id: creation.id, ...key(creation.challenge, true) };
  };
  const expired = await create();
  h.advance(300_000);
  const finish = (body: object, who = user) => h.call(path + '/finish', body, who);
  assert.notEqual((await finish(expired)).status, 200);
  const valid = await create();
  assert.notEqual((await finish(valid, await h.login(true))).status, 200);
  assert.equal((await finish(valid)).status, 200);
  assert.notEqual((await finish(valid)).status, 200);
  assert.equal((await finish(await create())).status, 409);
  const p = await h.pending(), ask = (await p.decide(user)).json.confirm;
  assert.equal(ask.ways[0].credential, valid.credential);
  const answer = '/confirm/asks/' + ask.id + '/passkey';
  assert.equal((await h.call(answer, key(ask.challenge), user)).status, 200);
  assert.equal((await p.decide({ ...user, 'x-anthill-confirm': ask.id })).status, 200);
});

test('A8 passkey creation and assertions reject each inconsistent field', async t => {
  const h = await setup(t), user = await h.login(true), key = fakePasskey(tail), path = '/confirm/devices';
  h.open();
  for (const create of [true, false]) {
    const p = await h.pending();
    const send = async (mutate?: (data: ReturnType<typeof key>, challenge: string) => object) => {
      const ask = create ? (await h.call(path, { kind: 'passkey', name: '휴대폰' }, user)).json.creation : (await p.decide(user)).json.confirm;
      const data = key(ask.challenge, create);
      return h.call(create ? path + '/finish' : '/confirm/asks/' + ask.id + '/passkey', { id: ask.id, ...data, ...mutate?.(data, ask.challenge) }, user);
    };
    for (const client of [{ type: 'wrong' }, { challenge: 'wrong' }, { origin: 'https://invalid.ts.net' }, { crossOrigin: true }, { topOrigin: tail }])
      assert.notEqual((await send((_, c) => key(c, create, client))).status, 200);
    for (const flags of [4, 1, 21]) assert.notEqual((await send((_, c) => key(c, create, {}, flags | (create ? 64 : 0)))).status, 200);
    assert.notEqual((await send((_, c) => key(c, create, {}, undefined, 'wrong'))).status, 200);
    const bad = create ? [{ algorithm: -8 }, { publicKey: fakePasskey(tail)('', true).publicKey }, { publicKey: 'xxx' }] : [{ signature: 'invalid' }];
    for (const patch of [...bad, { credential: 'wrong' }]) assert.notEqual((await send(() => patch)).status, 200);
    if (create) {
      assert.notEqual((await send((_, c) => key(c, true, {}, 5))).status, 200);
      for (const offset of [-77, -1, 54]) assert.notEqual((await send(data => {
        const bytes = Buffer.from(data.authenticatorData, 'base64url');
        bytes[offset < 0 ? bytes.length + offset : offset] ^= 1;
        return { authenticatorData: bytes.toString('base64url') };
      })).status, 200);
      assert.notEqual((await send(data => ({ authenticatorData: data.authenticatorData + 'AAAA' }))).status, 200);
    }
    assert.equal((await send()).status, 200);
  }
});

test('A3/22 wrong server, withdrawn and evicted questions cannot authorize', async t => {
  const fake = new FakeTouch();
  let wrong = false, hold = false, release!: () => void, opened!: () => void;
  const ready = new Promise<void>(done => opened = done);
  const h = await setup(t, { create: () => fake.create(), async sign(data, signal) {
    if (hold) { opened(); await new Promise<void>(done => release = done); }
    return fake.sign(wrong ? { ...data, text: JSON.stringify({ ...JSON.parse(data.text), server: 'elsewhere' }) } : data, signal);
  } });
  const device = await h.enroll(), p = await h.pending();
  const id = (await p.decide()).json.confirm.id, path = '/confirm/asks/' + id;
  wrong = true;
  assert.equal((await h.call(path + '/mac', { device })).status, 502);
  wrong = false;
  hold = true;
  const pending = h.call(path + '/mac', { device });
  await ready;
  assert.equal((await h.call(path, undefined, await h.login(), 'DELETE')).status, 409);
  assert.equal((await h.call(path, undefined, h.owner, 'DELETE')).status, 200);
  release();
  assert.equal((await pending).status, 409);
  hold = false;
  const old = await h.answer((await p.decide({ ...h.owner, 'x-anthill-confirm': id })).json.confirm.id, device);
  for (let i = 0; i < 10; i++) assert.equal((await p.decide()).status, 403);
  assert.equal((await p.decide(old)).status, 403);
});

test('A9/11 closing the screen cancels enrollment without counting against the person', async t => {
  const fake = new FakeTouch();
  let hang = true, opened!: () => void, ended!: () => void;
  const h = await setup(t, { create: () => fake.create(), async sign(data, signal) {
    if (!hang) return fake.sign(data, signal);
    opened();
    await once(signal, 'abort');
    ended();
    return { code: 'cancelled' };
  } });
  for (let i = 0; i < 3; i++) {
    const ready = new Promise<void>(done => opened = done), left = new Promise<void>(done => ended = done);
    const stop = new AbortController();
    const pending = fetch(h.origin() + '/api/confirm/devices', { method: 'POST', headers: h.owner, body: '{"kind":"mac"}', signal: stop.signal });
    await ready;
    stop.abort();
    await assert.rejects(pending);
    await left;
    assert.deepEqual((await h.call('/confirm')).json.devices, []);
  }
  hang = false;
  await h.enroll();
});

test('A11 a Mac registered again and refused twice still approves with the key the server trusts', async t => {
  const fake = new FakeTouch(), phone = fakePasskey(tail);
  let during: (() => Promise<unknown>) | undefined;
  const h = await setup(t, { create: () => fake.create(), async sign(data, signal) {
    await during?.();
    return fake.sign(data, signal);
  } });
  const device = await h.enroll(), user = await h.login(true), again = () => h.call('/confirm/devices', { kind: 'mac' });
  h.open();
  during = async () => h.advance(900_001);
  assert.equal((await again()).status, 409, 'the time to register ended under the window');
  h.open();
  during = async () => {
    const { creation } = (await h.call('/confirm/devices', { kind: 'passkey', name: '휴대폰' }, user)).json;
    assert.equal((await h.call('/confirm/devices/finish', { id: creation.id, ...phone(creation.challenge, true) }, user)).status, 200);
  };
  assert.equal((await again()).status, 409, 'another device came under the window');
  during = undefined;
  const p = await h.pending();
  assert.equal((await p.decide(await h.answer((await p.decide()).json.confirm.id, device))).status, 200);
  h.open();
  const next = (await again()).json.device.id, q = await h.pending();
  assert.equal((await q.decide(await h.answer((await q.decide()).json.confirm.id, next))).status, 200, 'the new key takes over once it is saved');
});

test('A8 the Mac of the server is known by its own tailnet address, another device is not', async t => {
  const h = await setup(t, undefined, () => ['127.0.0.1', '100.90.10.2']), user = await h.login(true);
  const state = (await h.call('/confirm', undefined, user)).json;
  assert.deepEqual([state.add, state.here.machine, state.here.can], ['first', 'server', true]);
  assert.equal((await h.call('/confirm/devices', { kind: 'mac' }, { ...user, 'x-forwarded-for': '100.90.10.3' })).status, 409);
  const { 'x-forwarded-for': _, ...unsaid } = user as Headers;
  assert.equal((await h.call('/confirm/devices', { kind: 'mac' }, unsaid)).status, 409);
  const { device } = (await h.call('/confirm/devices', { kind: 'mac' }, user)).json;
  assert.equal(device.here, true);
  const p = await h.pending(true);
  assert.equal((await p.decide(await h.answer((await p.decide(user)).json.confirm.id, device.id, user))).status, 200);
});

test('A12 first enrollment and rebuilt helper can each take over a minute before signing', async t => {
  const h = await setup(t), original = Touch.prototype.ready;
  t.mock.method(Touch.prototype, 'ready', function(this: Touch) { h.advance(70_000); return original.call(this); });
  const device = await h.enroll();
  await h.restart();
  const p = await h.pending(), proof = await h.answer((await p.decide()).json.confirm.id, device);
  assert.equal((await p.decide(proof)).status, 200);
});

test('A7/16 failed push cannot undo enrollment, last device removal needs that device', async t => {
  const h = await setup(t);
  assert.equal((await h.call('/push/devices', { name: 'phone', subscription: receiver().subscription })).status, 200);
  h.advance(901_000);
  await h.restart();
  const device = await h.enroll(), path = '/confirm/devices/' + device;
  assert.ok(h.pushes() > 0);
  const ask = await h.call(path, undefined, h.owner, 'DELETE');
  assert.equal(ask.status, 403);
  const proof = await h.answer(ask.json.confirm.id, device);
  assert.equal((await h.call(path, undefined, proof, 'DELETE')).status, 200);
  assert.equal((await h.call('/confirm', undefined, await h.login(true))).json.add, 'closed');
  assert.equal((await h.call('/confirm')).json.add, 'first');
});

test('A7/23 known device confirms finish once for the exact new passkey', async t => {
  const h = await setup(t), device = await h.enroll(), user = await h.login(true);
  const path = '/confirm/devices', key = fakePasskey(tail);
  const { creation } = (await h.call(path, { kind: 'passkey', name: '휴대폰' }, user)).json;
  const body = { id: creation.id, ...key(creation.challenge, true) };
  const finish = (headers: Headers, data = body) => h.call(path + '/finish', data, headers);
  const ask = await finish(user);
  assert.equal(ask.status, 403);
  assert.equal(ask.json.confirm.about.kind, 'device.add');
  const proof = await h.answer(ask.json.confirm.id, device, user);
  assert.equal((await finish(proof, { id: creation.id, ...fakePasskey(tail)(creation.challenge, true) })).status, 403);
  assert.equal((await finish(proof)).status, 200);
  assert.equal((await finish(proof)).status, 409);
});

async function peer(t: TestContext, h: Awaited<ReturnType<typeof setup>>, name: string, ip: string, old = false, earlier = true) {
  const { id, key } = (await h.call('/machine/join', { name })).json;
  if (earlier) {
    const db = new DatabaseSync(join(h.dir, 'aflow.db'));
    db.prepare('UPDATE machines SET added_at=? WHERE id=?').run(new Date(Date.now() - 3600_000).toISOString(), id);
    db.close();
  }
  const remote = { ...h.remote, 'x-forwarded-for': ip };
  const ws = new WebSocket(h.origin().replace('http:', 'ws:') + '/machine', { headers: { ...remote, authorization: 'Bearer ' + key } });
  t.after(() => ws.terminate());
  await once(ws, 'open');
  ws.send(JSON.stringify({ type: 'hello', instance: id, host: name, protocol: MACHINE_PROTOCOL, runLanguage: true, touch: !old, runs: [] }));
  await once(ws, 'message');
  const fake = new FakeTouch(), made = await fake.create(), calls: string[] = [];
  let release: (() => void) | undefined, open!: () => void;
  const opened = new Promise<void>(done => open = done);
  ws.on('message', async data => {
    const { type, n, what, args } = JSON.parse(String(data));
    if (type !== 'ask') return;
    calls.push(what);
    let value: unknown = { ready: true };
    if (what === 'touch') {
      if (args.make) { open(); await new Promise<void>(done => release = done); }
      value = { public: made.public, ...await fake.sign({ key: made.key, text: args.text, reason: '', seconds: 60 }, new AbortController().signal) };
    }
    ws.send(JSON.stringify({ type: 'answer', n, value }));
  });
  const headers = { ...remote, ...h.owner };
  return { id, ws, calls, opened, release: () => release!(), headers, enroll: () => h.call('/confirm/devices', { kind: 'mac' }, headers) };
}

test('A7/10/18/21 only one previously connected Mac wins, no new or old clients, no reopening', async t => {
  const h = await setup(t);
  const a = await peer(t, h, 'One', '100.90.1.1'), b = await peer(t, h, 'Two', '100.90.1.2');
  const old = await peer(t, h, 'Old', '100.90.1.3', true), recent = await peer(t, h, 'New', '100.90.1.4', false, false);
  assert.equal((await old.enroll()).json.code, 'old');
  assert.equal((await recent.enroll()).status, 403);
  assert.deepEqual([...old.calls, ...recent.calls], []);
  const first = a.enroll(), second = b.enroll();
  await Promise.all([a.opened, b.opened]);
  a.release();
  const result = await first;
  assert.equal(result.status, 200);
  b.release();
  assert.equal((await second).status, 409);
  const device = result.json.device.id, path = '/confirm/devices/' + device;
  const ask = (await h.call(path, undefined, h.owner, 'DELETE')).json.confirm;
  const proof = await h.answer(ask.id, device);
  assert.deepEqual(a.calls, ['touch.ready', 'touch', 'touch.ready', 'touch']);
  assert.equal((await h.call(path, undefined, proof, 'DELETE')).status, 200);
  assert.equal((await b.enroll()).status, 403);
});

test('A7/10 first window expires across restart and lost Mac connection discards enrollment', async t => {
  const h = await setup(t);
  h.advance(900_001);
  await h.restart();
  const a = await peer(t, h, 'One', '100.90.1.1');
  assert.equal((await a.enroll()).status, 403);
  h.open();
  const pending = a.enroll();
  await a.opened;
  a.ws.terminate();
  assert.equal((await pending).status, 409);
  assert.deepEqual((await h.call('/confirm')).json.devices, []);
});

test('A21 unwritable registration directory keeps the permit and saves no device', async t => {
  const h = await setup(t), user = await h.login(true), key = fakePasskey(tail);
  h.open();
  const { creation } = (await h.call('/confirm/devices', { kind: 'passkey', name: '휴대폰' }, user)).json;
  chmodSync(h.dir, 0o500);
  try {
    const reply = await h.call('/confirm/devices/finish', { id: creation.id, ...key(creation.challenge, true) }, user);
    assert.equal(reply.status, 409);
    assert.ok(existsSync(join(h.dir, 'confirm-open.json')));
    assert.deepEqual((await h.call('/confirm')).json.devices, []);
  } finally { chmodSync(h.dir, 0o700); }
});

test('A14 lab refuses confirmation and command routes', async t => {
  const dataDir = mkdtempSync(join(tmpdir(), 'confirm-lab-'));
  const app = createApp({ dataDir, lab: true, touch: new FakeTouch(), activityHome: dataDir, projectDir: dataDir, cwd: dataDir });
  t.after(async () => { await app.close(); rmSync(dataDir, { recursive: true, force: true }); });
  const origin = await app.listen(0);
  for (const path of ['/confirm', '/confirm/devices', '/runs/r/approvals/n/decide', '/runs/r/steps/n/confirm']) {
    const response = await fetch(origin + '/api' + path, { method: path === '/confirm' ? 'GET' : 'POST', headers: { 'x-human-token': app.humanToken } });
    assert.equal(response.status, 400);
  }
});

test('A14 invitation cannot approve results, sharing and new invitations each need confirmation', async t => {
  const h = await setup(t), device = await h.enroll(), p = await h.pending(false, false);
  const room = '/flows/' + p.flow + '/room', members = room + '/members', invite = { name: 'guest' };
  assert.equal((await h.call(members, invite)).status, 409);
  const share = await h.call(room, {});
  assert.equal(share.status, 403);
  const proof = await h.answer(share.json.confirm.id, device);
  assert.equal((await h.call(room, {}, proof)).status, 200);
  assert.equal((await h.call(room, {})).status, 200);
  const question = await h.call(members, invite, proof);
  assert.equal(question.status, 403);
  const approved = await h.answer(question.json.confirm.id, device);
  assert.equal((await h.call(members, { name: 'other' }, approved)).status, 403);
  const token = (await h.call(members, invite, approved)).json.token;
  assert.equal((await p.decide({ 'x-editor-token': token })).status, 403);
  assert.equal((await h.call(members, invite)).status, 409);
  assert.equal((await h.call('/confirm', undefined, { 'x-editor-token': token })).status, 403);
});

test('A5/19 preapproval cannot follow changed inputs even while an answer is pending', async t => {
  const h = await setup(t), device = await h.enroll(), p = await h.pending();
  const { automation } = (await h.call('/automations', { flow_id: p.flow, trigger: { kind: 'time', schedule: { every: 'minutes', minutes: 20 } } })).json;
  const path = '/automations/' + automation.id, gate = (await h.call(path)).json.gates[0];
  const allow = (headers: Headers = h.owner) => h.call(path + '/allow', { node_id: gate.node_id, hash: gate.hash, allow: true }, headers);
  const ask = (await allow()).json.confirm;
  assert.equal(ask.about.kind, 'allow');
  const proof = await h.answer(ask.id, device);
  assert.equal((await h.call(path, { inputs: { test: true } })).status, 200);
  const changed = await allow(proof);
  assert.equal(changed.status, 403);
  assert.equal((await allow(await h.answer(changed.json.confirm.id, device))).status, 200);
  assert.equal((await h.call(path)).json.gates[0].state, 'allowed');
});

test('A7/21 an expired permit cannot authorize the final save', async t => {
  const h = await setup(t), user = await h.login(true), key = fakePasskey(tail);
  h.open();
  const { creation } = (await h.call('/confirm/devices', { kind: 'passkey', name: '휴대폰' }, user)).json;
  const past = new Date(Date.now() - 901_000);
  utimesSync(join(h.dir, 'confirm-open.json'), past, past);
  assert.equal((await h.call('/confirm/devices/finish', { id: creation.id, ...key(creation.challenge, true) }, user)).status, 403);
  assert.deepEqual((await h.call('/confirm')).json.devices, []);
});

test('A5 always allowed runs again without a question and rejection never asks', async t => {
  const h = await setup(t), device = await h.enroll(), p = await h.pending();
  const ask = await p.decide(h.owner, { always_allow: true });
  assert.equal(ask.json.confirm.about.always, true);
  assert.equal((await p.decide(await h.answer(ask.json.confirm.id, device), { always_allow: true })).status, 200);
  const again = (await h.call(p.path, {})).json.run;
  assert.equal(again.approvals[0].trusted, true);
  const other = await h.pending();
  assert.equal((await other.decide(h.owner, { decision: 'rejected' })).status, 200);
});

test('A6 logout clears the pass even for a reusable humanToken', async t => {
  const h = await setup(t), device = await h.enroll(), p = await h.pending(false, false);
  const id = (await p.decide()).json.confirm.id, result = await p.decide(await h.answer(id, device));
  assert.ok(result.pass);
  await h.call('/session', undefined, h.owner, 'DELETE');
  const next = await h.pending(false, false);
  assert.equal((await next.decide({ ...h.owner, 'x-anthill-pass': result.pass })).status, 403);
});

test('A8/23 local passkeys and non-P256 keys fail, only three creations per login survive', async t => {
  const h = await setup(t), user = await h.login(true), path = '/confirm/devices';
  h.open();
  const create = (who: Headers = user) => h.call(path, { kind: 'passkey', name: '휴대폰' }, who);
  assert.equal((await create(h.owner)).status, 403);
  const { creation } = (await create()).json;
  for (let i = 0; i < 3; i++) await create();
  const key = fakePasskey(tail);
  assert.equal((await h.call(path + '/finish', { id: creation.id, ...key(creation.challenge, true) }, user)).status, 409);
  const { generateKeyPairSync } = await import('node:crypto');
  const publicKey = generateKeyPairSync('ec', { namedCurve: 'secp384r1' }).publicKey.export({ type: 'spki', format: 'der' }).toString('base64url');
  const next = (await create()).json.creation;
  assert.equal((await h.call(path + '/finish', { id: next.id, ...key(next.challenge, true), publicKey }, user)).status, 502);
  assert.deepEqual((await h.call('/confirm')).json.devices, []);
});
