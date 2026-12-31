import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { MACHINE_PROTOCOL, type MachinesReply, type RunDetail } from '@aflow/core';
import { WebSocket } from 'ws';
import { ApiError } from './errors.ts';
import { FileStore } from './files.ts';
import { computerForm, Machines } from './machines.ts';
import { Store } from './store.ts';
import { board, listenTest, pair, until } from './machines.fixture.ts';

type Pair = Awaited<ReturnType<typeof pair>>;
/** A window or program on another device in the tailnet. */
const by = (h: Pair, headers: Record<string, string>) => (path: string, body: unknown) => new Promise<{ status: number; data: Record<string, unknown> }>((done, fail) => {
  const text = JSON.stringify(body), asked = request(h.at() + '/api' + path, { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text), 'x-actor': 'someone', ...headers } }, (answer) => {
    let said = '';
    answer.setEncoding('utf8').on('data', (part) => { said += part; }).on('end', () => done({ status: answer.statusCode!, data: JSON.parse(said) }));
  });
  asked.on('error', fail).end(text);
});

test('주인이 아닌 사람은 보드를 다른 Mac에 맡길 수 없고, 서버로는 되돌릴 수 있다', async (t) => {
  const h = await pair(t, [board('소식', [{ id: '모으기' }])], {}, ['guest@example.com']);
  const headers = { 'x-anthill-desktop': '1', 'sec-fetch-site': 'same-origin', origin: 'https://board.example.ts.net', host: 'board.example.ts.net', 'x-forwarded-for': '100.64.0.4', 'tailscale-user-login': 'guest@example.com' };
  const signed = await by(h, headers)('/session', {});
  assert.equal(signed.status, 200);
  const window = by(h, { ...headers, 'x-human-token': String(signed.data.token) });
  await h.comes();
  const refused = await window('/flows/소식/place', { machine: h.id });
  assert.deepEqual([refused.status, refused.data.error === '이 Anthill의 주인만 다른 Mac을 고를 수 있습니다.', (await h.machines()).boards], [403, true, {}]);
  await h.gives('소식');
  // Its owner gave it to that Mac, so a window may run it there.
  const begun = await window('/flows/소식/runs', { inputs: {}, agents: ['claude'] });
  assert.equal(begun.status, 200);
  await h.ends((begun.data.run as RunDetail).run.id);
  assert.deepEqual([h.mac.asked(), h.here.asked()], [['모으기'], []]);
  assert.equal((await window('/flows/소식/place', { machine: 'server' })).status, 200);
  assert.deepEqual((await h.machines()).boards, {});
});

test('하드웨어 번호를 잠시 읽지 못해도 같은 Mac으로 남고, 거절된 Mac은 실행을 누르면 그 이유를 말한다', async (t) => {
  const h = await pair(t, [board('소식', [{ id: '모으기' }])]);
  await h.comes();
  await h.gives('소식');
  for (const hardware of ['', 'first']) {
    await h.stop();
    await until(async () => !await h.online());
    await h.comes({ hardware });
  }
  await h.stop();
  await until(async () => !await h.online());
  h.start({ hardware: 'another' });
  await until(() => h.logs.some((line) => /거절했습니다/.test(line)));
  const { error } = await h.ask<{ error: string }>('/flows/소식/runs', { inputs: {}, agents: ['claude'] }, 'POST', 409);
  assert.match(error, /‘MacBook’에 연결되어 있지 않습니다\. 이 연결은 다른 Mac이나 다른 자료 폴더에서/);
});

test('두 컴퓨터에 같은 경로의 폴더가 있으면, 에이전트는 자기 컴퓨터에 연결된 보드만 찾는다', async (t) => {
  const h = await pair(t, [board('맥북', [{ id: '하나' }]), board('서버', [{ id: '하나' }])], {}, ['me@example.com']);
  const [ours, theirs] = ['서버 폴더', '맥북 폴더'].map((name) => { const path = join(h.folder, name); mkdirSync(path); return path; });
  await h.comes();
  await h.ask('/projects', { flow_id: '맥북', path: theirs, primary: true, machine: h.id });
  await h.ask('/projects', { flow_id: '서버', path: ours, primary: true });
  const here = by(h, {}), there = by(h, { host: 'board.example.ts.net', 'x-forwarded-for': '100.64.0.1', 'tailscale-user-login': 'me@example.com' });
  const found = async (ask: typeof here) => Promise.all([ours, theirs].map(async (cwd) => (await ask('/project-board', { cwd })).data.flow_id));
  assert.deepEqual([await found(here), await found(there)], [['서버', null], [null, '맥북']]);
  assert.equal((await there('/quick-edit', { project: ours, rename: '바뀜' })).status, 409);
  assert.equal((await h.ask<MachinesReply>('/machines')).address, 'https://board.example.ts.net');
});


test('앱은 로컬 실행기와 주인 기기의 연결만 받아들인다', async (t) => {
  const h = await pair(t, [], {}, ['owner@example.com', 'guest@example.com']);
  const forwarded = { host: 'board.example.ts.net', 'x-forwarded-for': '100.64.0.4' };
  const ask = (login: string, headers = {}) => by(h, { ...forwarded, 'tailscale-user-login': login, ...headers })('/machine/join', { name: '시험 Mac' });
  const owner = await ask('owner@example.com');
  assert.equal(owner.status, 200);
  assert.equal(owner.data.name, '시험 Mac');
  const guest = await ask('guest@example.com');
  assert.equal(guest.status, 403);
  assert.match(String(guest.data.error), /guest@example.com/);
  assert.equal((await ask('owner@example.com', { origin: 'https://board.example.ts.net' })).status, 403);
  assert.equal((await by(h, {})('/machines', { name: '이전 경로' })).status, 404);
  assert.equal((await h.machines()).machines.length, 3);
});

async function joinFixture(t: TestContext, addresses = () => ['127.0.0.1', '100.64.0.9', 'fd7a:115c:a1e0:0:0:0:0:9']) {
  const folder = await mkdtemp(join(tmpdir(), 'aflow-join-')), store = new Store(join(folder, 'aflow.db'));
  const machines = new Machines(store, {
    now: Date.now, addresses, files: new FileStore(join(folder, 'files')), imagesDir: folder, opencodex: () => false,
    onRun: () => {}, onDoing: () => {}, changed: () => {}, came: () => {}, onActivity: () => {}, allowedOf: () => undefined,
    joins: (request) => request.headers['x-test-owner'] === 'yes' ? { ok: true } : { ok: false, reason: '이 Mac은 시험 계정으로 로그인되어 있습니다.' },
  });
  const server = createServer(async (req, res) => {
    const path = req.url?.slice(4) ?? '';
    try {
      if (path === '/machines') res.end(JSON.stringify(machines.list(req)));
      else await machines.serve(req, res, path, new URLSearchParams());
    } catch (error) {
      const status = error instanceof ApiError ? error.status : 500;
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: String((error as Error).message) }));
    }
  });
  machines.attach(server, () => true);
  const url = 'http://127.0.0.1:' + await listenTest(server);
  t.after(async () => {
    machines.close();
    await new Promise<void>((done) => server.close(() => done()));
    store.close();
    await rm(folder, { recursive: true, force: true });
  });
  const joinMac = async (body: string, headers: Record<string, string> = { 'x-test-owner': 'yes' }, method = 'POST') => {
    const response = await fetch(url + '/api/machine/join', { method, headers, ...(method === 'POST' && { body }) });
    const data = await response.json() as { id: string, name: string, key: string, error?: string; };
    return { response, data };
  }
  return { joinMac, machines, store, url };
}

test('Mac 연결은 허락된 POST만 받고 이름을 정리하며 이미 등록된 연결을 재사용한다', async (t) => {
  const { joinMac, machines, store } = await joinFixture(t);
  const name = '  시험  ' + '가'.repeat(50) + '  ', body = JSON.stringify({ name, form: 'laptop' });
  const first = await joinMac(body), second = await joinMac(body);
  const third = await joinMac(body), same = await joinMac(body, { 'x-test-owner': 'yes', authorization: 'Bearer ' + first.data.key });
  assert.deepEqual([first.response.status, second.response.status, third.response.status], [200, 200, 200]);
  assert.equal(first.data.name, '시험 ' + '가'.repeat(37));
  assert.deepEqual([second.data.name, third.data.name], ['시험 ' + '가'.repeat(35) + ' 2', '시험 ' + '가'.repeat(35) + ' 3']);
  assert.deepEqual(same.data, first.data);
  assert.equal(machines.list().machines.length, 4);
  assert.equal(machines.list().machines[1].form, 'laptop');
  assert.equal(store.machines.get(first.data.id)?.key_hash, createHash('sha256').update(first.data.key).digest('hex'));
  assert.equal(first.response.headers.get('cache-control'), 'no-store');
});

test('Mac 연결은 다른 계정, Origin, GET, 잘못된 JSON과 큰 요청을 거절한다', async (t) => {
  const { joinMac, machines } = await joinFixture(t), body = JSON.stringify({ name: '시험' });
  const refused = await joinMac(body, {});
  assert.deepEqual([refused.response.status, refused.data.error], [403, '이 Mac은 시험 계정으로 로그인되어 있습니다.']);
  for (const origin of ['https://other.example', 'null', '']) {
    assert.equal((await joinMac(body, { 'x-test-owner': 'yes', origin })).response.status, 403);
  }
  const get = await joinMac(body, undefined, 'GET');
  assert.deepEqual([get.response.status, get.response.headers.get('allow')], [405, 'POST']);
  assert.equal((await joinMac('{')).response.status, 400);
  assert.equal((await joinMac(JSON.stringify({ name: 'a'.repeat(4096) }))).response.status, 413);
  assert.deepEqual(machines.list().machines.map(({ id }) => id), ['server']);
});

test('현재 기기는 연결된 tailnet IP로 표시하고, 옛 실행기도 연결된다', async (t) => {
  const { joinMac, machines, url } = await joinFixture(t);
  const one = (await joinMac(JSON.stringify({ name: '다른 Mac' }))).data;
  const from = async (forwarded?: string) => (await fetch(url + '/api/machines', {
    headers: forwarded === undefined ? {} : { 'x-forwarded-for': forwarded },
  })).json() as Promise<MachinesReply>;
  assert.equal((await from()).here, 'server');
  assert.equal((await from('100.64.0.3')).here, undefined);
  assert.equal((await from()).machines[0].form, computerForm());
  for (const own of ['100.64.0.9', 'fd7a:115c:a1e0::9']) assert.equal((await from(own)).here, 'server');
  assert.equal((await from('127.0.0.1')).here, undefined);
  const open = async (ip: string, form?: string) => {
    const socket = new WebSocket(url.replace('http', 'ws') + '/machine', {
      headers: { authorization: 'Bearer ' + one.key, 'x-forwarded-for': ip },
    });
    t.after(() => socket.terminate());
    await once(socket, 'open');
    const welcome = once(socket, 'message');
    socket.send(JSON.stringify({ type: 'hello', protocol: MACHINE_PROTOCOL, instance: 'fixture-instance', host: 'fixture', form, runs: [] }));
    assert.equal(JSON.parse(String((await welcome)[0])).type, 'welcome');
    return socket;
  }
  const v4 = await open('100.64.0.3', 'desktop');
  assert.equal((await from('100.64.0.3')).here, one.id);
  assert.equal((await from('100.64.0.4')).here, undefined);
  assert.equal((await from('100.64.0.3, 100.64.0.4')).here, undefined);
  assert.equal((await from('100.64.0.3')).machines[1].form, 'desktop');
  const v4Closed = once(v4, 'close');
  v4.close();
  await v4Closed;
  await until(() => !machines.online(one.id));
  assert.equal((await from('100.64.0.3')).here, undefined);
  await open('fd7a:115c:a1e0:0:0:0:0:43');
  assert.equal((await from('fd7a:115c:a1e0::43')).here, one.id);
  assert.equal((await from()).machines[1].form, 'desktop');
});
