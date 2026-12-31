import { confirmedFetch, fakeTouch } from './confirm.fixture.ts';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, request, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import WebSocket from 'ws';
import type { Account, Door } from '@aflow/core';
import { headerText, SESSION_MS } from './accounts.ts';
import { createApp } from './app.ts';
import { Google } from './google.ts';
import { seed } from './seed.fixture.ts';
import { screenAt } from './session.fixture.ts';

const shown = 'https://mac.example.ts.net:5212', host = 'mac.example.ts.net:5212', screen = { 'x-anthill-desktop': '1', 'sec-fetch-site': 'same-origin' };
const status = (login: string, name = '김주인', dns = 'mac.example.ts.net.') => ({ Self: { DNSName: dns, UserID: 7 }, User: { 7: { LoginName: login, DisplayName: name, ProfilePicURL: 'https://pics.example/7' } } });
const device = (login: string, more: Record<string, string> = {}) => ({ host, origin: shown, ...screen, 'tailscale-user-login': login, 'x-forwarded-for': '100.64.0.1', 'x-forwarded-host': host, 'x-forwarded-proto': 'https', ...more });
type Session = Door & { account?: Account };

async function house(t: TestContext, options: Parameters<typeof createApp>[0] = {}) {
  const folder = await mkdtemp(join(tmpdir(), 'anthill-session-')), dataDir = join(folder, 'data'), webDir = join(folder, 'web');
  seed(dataDir);
  mkdirSync(webDir);
  writeFileSync(join(webDir, 'index.html'), '<!doctype html><title>Anthill</title>');
  const make = () => createApp({ touch: fakeTouch, listModels: async () => [], dataDir, webDir, activityHome: folder, projectDir: folder, cwd: folder, humanToken: 'fixture-owner', tailnetOrigin: shown,
    loginUrl: '0', ...options, mac: { tailscale: async () => [status('Owner@example.com')], person: async () => 'macOS 이름', ...options!.mac } });
  let app = make(), at = new URL(await app.listen(0));
  const sockets: WebSocket[] = [];
  t.after(async () => { for (const ws of sockets) ws.terminate(); await app.close(); await rm(folder, { recursive: true, force: true }); });
  // fetch does not let the Host be chosen.
  const ask = (method: string, path: string, headers: Record<string, string>, body?: object) => new Promise<{ status: number; body: any; headers: Record<string, unknown> }>((done, fail) => {
    request({ host: at.hostname, port: at.port, path, method, headers: { ...headers, ...(body && { 'content-type': 'application/json' }) } }, async (response) => {
      let text = '';
      for await (const part of response) text += part;
      done({ status: response.statusCode!, headers: response.headers, body: text.startsWith('{') ? JSON.parse(text) : text });
    }).on('error', fail).end(body && JSON.stringify(body));
  });
  const here = () => ({ host: at.host, ...screenAt(at.origin) }), api = async (method: string, path: string, headers: Record<string, string>, body?: object) => {
    if (method !== 'POST' || !path.includes('/room') || headers.host !== at.host) return ask(method, '/api' + path, headers, body);
    const response = await confirmedFetch(at.origin + '/api' + path, { method, headers, body: JSON.stringify(body) });
    return { status: response.status, headers: Object.fromEntries(response.headers), body: await response.json() };
  };
  return {
    dataDir, ask, api, here,
    door: async (headers: Record<string, string>) => (await api('GET', '/session', headers)).body as Session,
    enter: async (headers: Record<string, string>) => { const { status, body } = await api('POST', '/session', headers, {}); assert.equal(status, 200, body.error); return { ...headers, 'x-human-token': body.token as string }; },
    flows: (headers: Record<string, string>) => api('GET', '/flows', headers),
    async live(headers: Record<string, string>) {
      const ws = new WebSocket('ws://' + at.host + '/ws', { headers: { host: headers.host, ...(headers.origin && { origin: headers.origin }), ...Object.fromEntries(Object.entries(headers).filter(([name]) => /^(tailscale|x-forwarded)/.test(name))) } });
      sockets.push(ws);
      await once(ws, 'open');
      const first = Promise.race([once(ws, 'message').then(([data]) => JSON.parse(String(data)).type as string), once(ws, 'close').then(([code]) => code as number)]);
      ws.send(JSON.stringify({ type: 'hello', flow_id: 'f_sample', actor: 'x', token: headers['x-human-token'] }));
      return { ws, first: await first };
    },
    async restart() { await app.close(); app = make(); at = new URL(await app.listen(0)); },
  };
}

test('이 Mac 앞의 사람은 한 번 눌러 주인으로 들어오고, 로그아웃하면 그 화면만 끝난다', async (t) => {
  const h = await house(t), before = await h.door(h.here());
  assert.deepEqual(before.known, { name: '김주인', email: 'owner@example.com', picture: 'https://pics.example/7', owner: true });
  assert.deepEqual([before.google, before.invited, typeof before.server.name, before.account], [false, false, 'string', undefined]);
  assert.equal((await h.flows(h.here())).status, 401);
  assert.equal((await h.live(h.here())).first, 1012);
  const one = await h.enter(h.here()), two = await h.enter(h.here());
  assert.match(one['x-human-token'], /^s_[\w-]{43}$/);
  assert.equal(readFileSync(join(h.dataDir, 'aflow.db')).includes(one['x-human-token']), false);
  const { viewer } = (await h.flows(one)).body;
  assert.deepEqual([viewer.role, viewer.desktop, viewer.account], ['owner', true, before.known]);
  assert.equal((await h.api('GET', '/flows/f_sample/trusted', one)).status, 200);
  const [mine, other] = [await h.live(one), await h.live(two)], gone = once(mine.ws, 'close', { signal: AbortSignal.timeout(2500) });
  assert.deepEqual([mine.first, other.first], ['snapshot', 'snapshot']);
  assert.deepEqual((await h.api('DELETE', '/session', one)).body, { ok: true });
  assert.equal((await gone)[0], 1008);
  assert.equal((await h.flows(one)).status, 401);
  assert.equal((await h.door(one)).account, undefined);
  assert.equal(other.ws.readyState, WebSocket.OPEN);
  await h.restart();
  assert.equal((await h.flows({ ...two, ...h.here() })).body.viewer.role, 'owner');
});

test('마지막으로 쓴 때부터 90일이 지나면 다시 로그인한다', async (t) => {
  let now = Date.now();
  const h = await house(t, { now: () => now }), me = await h.enter(h.here());
  for (let i = 0; i < 2; i++) { now += SESSION_MS - 60_000; assert.equal((await h.flows(me)).status, 200); }
  now += SESSION_MS;
  assert.equal((await h.flows(me)).status, 401);
});

test('tailnet에서는 이 Mac과 같은 계정만 주인이고, 다른 사람은 주인의 일을 하지 못한다', async (t) => {
  const h = await house(t), phone = device('OWNER@example.com', { 'tailscale-user-name': '=?utf-8?q?=EA=B9=80_=EC=A3=BC=EC=9D=B8?=', 'tailscale-user-profile-pic': 'https://pics.example/a' });
  assert.deepEqual((await h.door(phone)).known, { name: '김 주인', email: 'owner@example.com', picture: 'https://pics.example/a', owner: true });
  assert.equal((await h.flows(await h.enter(phone))).body.viewer.role, 'owner');
  const guest = await h.enter(device('guest@example.com', { 'tailscale-user-profile-pic': 'javascript:alert(1)' })), { viewer } = (await h.flows(guest)).body;
  assert.deepEqual([viewer.role, viewer.desktop, viewer.account], ['local', true, { name: 'guest@example.com', email: 'guest@example.com', owner: false }]);
  for (const [method, path, body] of [['GET', '/flows/f_sample/trusted'], ['GET', '/projects'], ['POST', '/flows/f_sample/room', {}], ['POST', '/automations', { flow_id: 'f_sample', trigger: { kind: 'folder', path: '/tmp' } }], ['DELETE', '/machines/m']] as [string, string, object?][]) {
    const answer = await h.api(method, path, guest, body);
    assert.deepEqual([answer.status, answer.body.error], [403, '이 Anthill의 주인만 할 수 있습니다.'], path);
  }
  assert.equal((await h.live(guest)).first, 'snapshot');
});

test('인터넷, 다른 사이트, 다른 포트, 이 화면 밖에서는 로그인할 수 없다', async (t) => {
  const h = await house(t), here = h.here(), { origin: _, ...plain } = here;
  for (const headers of [device('owner@example.com', { 'tailscale-funnel-request': '?1' }), device('owner@example.com', { origin: 'https://evil.example' }), device('owner@example.com', { host: 'mac.example.ts.net:8443', origin: 'https://mac.example.ts.net:8443' }),
    device('owner@example.com', { host: here.host, origin: here.origin }), device(''), { ...here, 'x-forwarded-for': '203.0.113.9' }, { ...here, origin: 'http://127.0.0.1:3000' }, { ...here, origin: here.origin.replace('127.0.0.1', 'localhost') }, { ...here, origin: 'null' },
    { ...here, 'sec-fetch-site': 'cross-site' }, { ...here, 'sec-fetch-site': 'same-site' }, { host: here.host, origin: here.origin }, plain] as Record<string, string>[])
    for (const [path, body] of [['/session', {}], ['/session/google', {}], ['/session/google/finish', { code: 'c', state: 's' }]] as const) assert.equal((await h.api('POST', path, headers, body)).status, 403, path + JSON.stringify(headers));
  assert.equal((await h.api('PUT', '/session', here, {})).status, 404);
});

test('공유하는 동안 주인이 아닌 계정은 초대 키로만 들어온다', async (t) => {
  const h = await house(t), owner = await h.enter(h.here()), guest = await h.enter(device('guest@example.com')), { ws } = await h.live(guest), gone = once(ws, 'close', { signal: AbortSignal.timeout(2500) });
  assert.equal((await h.api('POST', '/flows/f_sample/room', owner, {})).status, 200);
  assert.equal((await gone)[0], 1008);
  assert.equal((await h.flows(guest)).status, 403);
  assert.equal((await h.flows(device('guest@example.com'))).status, 401);
  assert.equal((await h.api('POST', '/session', device('guest@example.com'), {})).status, 403);
  const door = await h.door(guest);
  assert.deepEqual([door.known, door.account, door.invited], [undefined, undefined, true]);
  assert.equal((await h.flows(owner)).body.viewer.role, 'owner');
  assert.equal((await h.flows(await h.enter(device('owner@example.com')))).body.viewer.role, 'owner');
  const { token } = (await h.api('POST', '/flows/f_sample/room/members', owner, { name: '손님' })).body;
  assert.equal((await h.flows({ ...device('guest@example.com'), 'x-editor-token': token })).body.viewer.role, 'editor');
  assert.equal((await h.api('DELETE', '/flows/f_sample/room', owner)).status, 200);
  assert.equal((await h.api('DELETE', '/sharing', owner)).status, 200);
  assert.equal((await h.flows(guest)).body.viewer.account.owner, false);
});

test('주소가 같은 Tailscale만 믿고, 답이 없으면 기다리지 않고 다음에 다시 묻는다', async (t) => {
  let answer: () => Promise<unknown[]> = async () => [status('other@example.com', '다른 사람', 'mac-2.example.ts.net.'), {}, status('tagged-devices')], asked = 0;
  const h = await house(t, { mac: { tailscale: () => { asked++; return answer(); } } });
  assert.deepEqual((await h.door(h.here())).known, { name: 'macOS 이름', owner: true });
  assert.equal((await h.door(device('other@example.com'))).known?.owner, false);
  answer = async () => { throw new Error('꺼짐'); };
  assert.equal((await h.door(h.here())).known?.name, 'macOS 이름');
  let late!: (all: unknown[]) => void;
  answer = () => new Promise((done) => { late = done; });
  const from = Date.now();
  assert.equal((await h.door(h.here())).known?.name, 'macOS 이름');
  assert.ok(Date.now() - from < 2000);
  late([status('owner@example.com')]);
  assert.equal((await h.door(h.here())).known?.name, '김주인');
  const before = asked;
  await h.door(h.here());
  assert.equal(asked, before);
  // Known from before when Tailscale does not answer after a restart.
  answer = async () => [];
  await h.restart();
  assert.equal((await h.door(device('owner@example.com'))).known?.owner, true);
});

test('다시 켠 뒤 다른 기기로만 들어와도 주인을 알아본다', async (t) => {
  let answer: () => Promise<unknown[]> = async () => { throw new Error('아직 켜지는 중'); };
  const h = await house(t, { mac: { tailscale: () => answer() } }), phone = device('owner@example.com');
  assert.equal((await h.door(phone)).known?.owner, false);
  answer = async () => [status('owner@example.com')];
  assert.equal((await h.door(phone)).known?.owner, true);
  assert.equal((await h.flows(await h.enter(phone))).body.viewer.role, 'owner');
});

test('업데이트를 기다리는 1.6 화면은 로그인하지 않아도 새 버전이 켜진 것을 안다', async (t) => {
  const version = { commit: 'a'.repeat(40), at: '2026-12-30T00:00:00Z' };
  const updates = { read: () => ({ state: 'ready' as const, version, ready: { commit: 'b'.repeat(40), at: version.at }, error: '내부 사정' }), look: async () => {}, start() {}, stop() {}, close() {} };
  const h = await house(t, { updates: updates as unknown as NonNullable<Parameters<typeof createApp>[0]>['updates'] });
  assert.deepEqual([(await h.api('GET', '/update', h.here())).status, (await h.api('GET', '/update', h.here())).body], [200, { state: 'off', version, running: 0 }]);
  assert.equal((await h.api('GET', '/update', await h.enter(h.here()))).body.state, 'ready');
  for (const path of ['/update/check', '/update/restart']) assert.equal((await h.api('POST', path, h.here(), {})).status, 401, path);
});

test('로그인을 모르는 1.6 화면은 보드를 닫지 않고 다시 연결하고, 끝난 로그인은 닫힌다', async (t) => {
  const h = await house(t), here = h.here();
  for (const token of ['', 'key-of-1.6']) assert.equal((await h.live({ ...here, 'x-human-token': token })).first, 1012, token);
  for (const token of ['s_ended', 'edit_ended']) assert.equal((await h.live({ ...here, 'x-human-token': token })).first, 1008, token);
  assert.equal((await h.live(await h.enter(here))).first, 'snapshot');
});

test('화면 개발 서버에서도 AFLOW_DEV_ORIGIN으로 정한 주소면 로그인한다', async (t) => {
  const kept = process.env.AFLOW_DEV_ORIGIN, dev = { host: 'localhost:5173', ...screenAt('http://localhost:5173') };
  t.after(() => { if (kept === undefined) delete process.env.AFLOW_DEV_ORIGIN; else process.env.AFLOW_DEV_ORIGIN = kept; });
  delete process.env.AFLOW_DEV_ORIGIN;
  const closed = await house(t);
  assert.equal((await closed.api('POST', '/session', dev, {})).status, 403);
  process.env.AFLOW_DEV_ORIGIN = 'http://localhost:5173';
  const h = await house(t), window = await h.enter(dev);
  assert.equal((await h.flows(window)).body.viewer.role, 'owner');
  assert.equal((await h.live(window)).first, 'snapshot');
  assert.equal((await h.api('POST', '/session', { ...dev, host: 'localhost:5174', origin: 'http://localhost:5174' }, {})).status, 403);
});

test('AFLOW_OWNERS를 정하면 그 계정들이 주인이고, 이 Mac 앞은 언제나 주인이다', async (t) => {
  const h = await house(t, { owners: ['a@example.com', ' B@example.com'] });
  assert.deepEqual(await Promise.all(['a@example.com', 'b@example.com', 'owner@example.com'].map(async (login) => (await h.door(device(login))).known?.owner)), [true, true, false]);
  assert.equal((await h.flows(await h.enter(h.here()))).body.viewer.role, 'owner');
  await assert.rejects(house(t, { owners: [''] }), /AFLOW_OWNERS/);
});

test('다른 Mac은 주인 계정이거나 이 Mac일 때만 연결된다', async (t) => {
  const h = await house(t), { origin: _, ...program } = device('owner@example.com'), join = (headers: Record<string, string>) => h.api('POST', '/machine/join', headers, { name: '맥북' });
  assert.equal((await join(program)).status, 200);
  assert.equal((await join({ host: h.here().host })).status, 200);
  const other = await join({ ...program, 'tailscale-user-login': 'guest@example.com' });
  assert.equal(other.status, 403);
  assert.match(other.body.error, /guest@example\.com/);
});

/** The shared login service as far as this app speaks with it. Nothing goes out to the internet. */
async function service(t: TestContext) {
  const asked: { path: string; body: Record<string, string> }[] = [], begun = new Map<string, URLSearchParams>();
  const fake = { said: undefined as ((response: ServerResponse) => void) | undefined, person: { name: '구글 이름', email: 'Owner@example.com', picture: 'https://pics.example/g' } as Record<string, unknown> };
  const server = createServer(async (request, response) => {
    let text = '';
    for await (const part of request) text += part;
    const body = JSON.parse(text) as Record<string, string>, first = begun.get(body.code);
    asked.push({ path: request.method + ' ' + request.url, body });
    if (fake.said) return fake.said(response);
    const right = request.url === '/token' && first?.get('return') === body.return && createHash('sha256').update(body.verifier).digest('base64url') === first?.get('challenge');
    response.writeHead(right ? 200 : 400, { 'content-type': 'application/json' }).end(JSON.stringify(right ? fake.person : { error: 'private-reason' }));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  /** What the browser brings back from there. */
  const visit = (at: string) => { const query = new URL(at).searchParams, code = 'code-' + begun.size; begun.set(code, query); return { code, state: query.get('state')! }; };
  return { asked, fake, url, visit, stop: () => new Promise<void>((done) => { server.closeAllConnections(); server.close(() => done()); }) };
}

test('공용 로그인 주소를 거쳐 Google 계정으로 들어온다', async (t) => {
  const s = await service(t), h = await house(t, { loginUrl: s.url }), here = h.here();
  assert.equal((await h.door(here)).google, true);
  for (const from of [here, device('guest@example.com')]) {
    const begun = (await h.api('POST', '/session/google', from, {})).body, sent = new URL(begun.url).searchParams;
    assert.equal(new URL(begun.url).origin + new URL(begun.url).pathname, s.url + '/google');
    assert.deepEqual([[...sent.keys()], sent.get('return'), sent.get('state')], [['return', 'state', 'challenge'], from.origin, begun.state]);
    for (const value of [begun.state, sent.get('challenge')]) assert.match(value, /^[\w-]{43}$/);
    const back = s.visit(begun.url), done = await h.api('POST', '/session/google/finish', from, back);
    assert.deepEqual([done.status, done.body.account], [200, { name: '구글 이름', email: 'owner@example.com', picture: 'https://pics.example/g', owner: true }]);
    const { path, body } = s.asked.at(-1)!;
    assert.deepEqual([path, Object.keys(body), body.code, body.return], ['POST /token', ['code', 'verifier', 'return'], back.code, from.origin]);
    assert.equal(createHash('sha256').update(body.verifier).digest('base64url'), sent.get('challenge'));
    assert.doesNotMatch(begun.url, new RegExp(body.verifier));
    assert.equal((await h.flows({ ...from, 'x-human-token': done.body.token })).body.viewer.role, 'owner');
    // Once is all it is good for.
    const asked = s.asked.length;
    assert.equal((await h.api('POST', '/session/google/finish', from, back)).status, 400);
    assert.equal(s.asked.length, asked);
  }
});

test('이 요청의 것이 아닌 로그인과 이상한 답은 들이지 않고, 오간 내용을 적지 않는다', async (t) => {
  let now = Date.now();
  const s = await service(t), elsewhere = await service(t), h = await house(t, { loginUrl: s.url, now: () => now }), here = h.here(), logged: string[] = [];
  t.mock.method(console, 'error', (...said: unknown[]) => { logged.push(said.join(' ')); });
  const begin = async () => s.visit((await h.api('POST', '/session/google', here, {})).body.url);
  const finish = (back: object, from: Record<string, string> = here) => h.api('POST', '/session/google/finish', from, back);
  // Got for another try, or for another address.
  const [one, two] = [await begin(), await begin()];
  assert.equal((await finish({ code: one.code, state: two.state })).status, 502);
  assert.equal((await finish(await begin(), device('owner@example.com'))).status, 400);
  assert.equal((await finish({ code: 'code-0', state: 'unknown' })).status, 400);
  assert.equal((await finish({ ...await begin(), code: 'x'.repeat(9000) })).status, 502);
  const answers: [string, (response: ServerResponse) => void][] = [
    ['다른 곳으로 보냄', (response) => response.writeHead(307, { location: elsewhere.url + '/token' }).end()],
    ['너무 긺', (response) => { response.writeHead(200); response.end(JSON.stringify({ ...s.fake.person, more: 'x'.repeat(20_000) })); }],
    ['JSON이 아님', (response) => { response.writeHead(200); response.end('<html>private-reason'); }],
    ...[null, [], {}, { email: 1 }, { email: 'owner' }, { email: 'owner@example.com, x@example.com' }, { email: ['owner@example.com'] }, { email: 'owner@example.com' + 'x'.repeat(300) }].map((body) => [JSON.stringify(body), (response: ServerResponse) => { response.writeHead(200); response.end(JSON.stringify(body)); }] as [string, (response: ServerResponse) => void]),
  ];
  for (const [name, said] of answers) {
    s.fake.said = said;
    const { status, body } = await finish(await begin());
    assert.deepEqual([status, Object.keys(body)], [502, ['error']], name);
    assert.doesNotMatch(body.error, /private-reason/);
  }
  assert.equal(elsewhere.asked.length, 0);
  // Only the person is taken from an answer.
  s.fake.said = undefined;
  s.fake.person = { name: '가'.repeat(500), email: 'owner@example.com', picture: 'javascript:alert(1)', owner: false, token: 'x' };
  const { account } = (await finish(await begin())).body;
  assert.deepEqual([Object.keys(account), account.name.length], [['name', 'email', 'owner'], 200]);
  const late = await begin(), asked = s.asked.length;
  now += 10 * 60_000;
  assert.equal((await finish(late)).status, 400);
  assert.equal(s.asked.length, asked);
  s.fake.said = (response) => response.writeHead(503).end();
  assert.match((await finish(await begin())).body.error, /답하지 않습니다\. 잠시 뒤 다시 시도해 주세요/);
  const gone = await begin();
  await s.stop();
  assert.match((await finish(gone)).body.error, /답하지 않습니다\. 잠시 뒤 다시 시도해 주세요/);
  assert.doesNotMatch(logged.join('\n'), /code-\d|private-reason|example\.com|x{20}/);
  for (const { body } of s.asked) assert.equal(logged.join('\n').includes(body.verifier), false);
});

test('AFLOW_LOGIN_URL이 0이면 Google 단추가 없고, 정하지 않으면 공용 주소를 쓴다', async (t) => {
  const off = await house(t, { loginUrl: '0' });
  assert.equal((await off.door(off.here())).google, false);
  assert.equal((await off.api('POST', '/session/google', off.here(), {})).status, 409);
  const kept = process.env.AFLOW_LOGIN_URL;
  t.after(() => { if (kept === undefined) delete process.env.AFLOW_LOGIN_URL; else process.env.AFLOW_LOGIN_URL = kept; });
  delete process.env.AFLOW_LOGIN_URL;
  const usual = await house(t, { loginUrl: undefined });
  assert.equal((await usual.door(usual.here())).google, true);
  assert.match((await usual.api('POST', '/session/google', usual.here(), {})).body.url, /^https:\/\/anthill-login\.vercel\.app\/google\?/);
  for (const wrong of ['http://login.example.com', 'https://login.example.com/path', 'https://me@login.example.com', 'login.example.com', 'file:///tmp']) assert.throws(() => new Google(Date.now, wrong), /AFLOW_LOGIN_URL/, wrong);
});

test('주인을 모르면 이 Mac에서 처음 Google로 들어온 계정이 주인이 되고, 다른 계정은 이유를 듣는다', async (t) => {
  const s = await service(t), h = await house(t, { loginUrl: s.url, mac: { tailscale: async () => [] } }), here = h.here(), phone = device('guest@example.com');
  const come = async (from: Record<string, string>, email: string) => { s.fake.person = { name: '이름', email }; return h.api('POST', '/session/google/finish', from, s.visit((await h.api('POST', '/session/google', from, {})).body.url)); };
  assert.equal((await come(phone, 'first@example.com')).body.account.owner, false, '다른 기기에서는 주인이 되지 않는다');
  assert.equal((await come(here, 'first@example.com')).body.account.owner, true);
  const other = await come(here, 'second@example.com');
  assert.equal(other.status, 403);
  assert.match(other.body.error, /second@example\.com 계정은 이 Anthill에 들어올 수 없습니다/);
  assert.equal((await come(phone, 'first@example.com')).body.account.owner, true);
  assert.equal((await h.door(device('first@example.com'))).known?.owner, true);
});

test('Google에서 돌아온 주소는 앱을 열고, 코드가 든 주소를 다른 곳에 알리지 않는다', async (t) => {
  const h = await house(t), page = await h.ask('GET', '/signin/google?code=the-code&state=s', { host: h.here().host });
  assert.deepEqual([page.status, page.headers['content-type'], page.headers['referrer-policy'], page.headers['cache-control']], [200, 'text/html; charset=utf-8', 'same-origin', 'no-store']);
  assert.match(page.body, /Anthill/);
});

test('1.6.1이 새 버전을 시험할 때처럼 AFLOW_HUMAN_TOKEN으로 보드 목록을 읽는다', async (t) => {
  const kept = process.env.AFLOW_HUMAN_TOKEN;
  t.after(() => { if (kept === undefined) delete process.env.AFLOW_HUMAN_TOKEN; else process.env.AFLOW_HUMAN_TOKEN = kept; });
  process.env.AFLOW_HUMAN_TOKEN = 'key-of-the-update';
  const h = await house(t, { humanToken: undefined, tailnetOrigin: undefined }), { host } = h.here();
  assert.equal((await h.flows({ host, 'x-human-token': 'key-of-the-update' })).body.viewer.role, 'owner');
  // Programs on this Mac go on as before.
  assert.deepEqual((await h.flows({ host })).body.viewer, { role: 'local', actor: '' });
});

test('머리글에 적힌 이름을 읽는다', () => {
  assert.deepEqual(['Kim', '=?utf-8?q?=EA=B9=80_A?=', '=?UTF-8?B?6rmA?= =?utf-8?q?=EB=AF=BC?=', undefined].map(headerText), ['Kim', '김 A', '김민', '']);
});

test('로그인 페이지에는 앱에서 고른 지원 언어만 전달하고 계정 이름은 그대로 둔다', async t => {
  const { appLocales, tr } = await import('@aflow/core');
  const s = await service(t), h = await house(t,{loginUrl:s.url});
  for (const locale of [...appLocales, 'unknown']) {
    const headers = { ...h.here(), 'x-anthill-locale': locale };
    const {body} = await h.api('POST','/session/google',headers,{});
    const selected = new URL(body.url).searchParams.get('lang');
    assert.equal(selected,locale === 'unknown' ? null : locale);
    assert.equal((await h.door(headers)).known?.name,'김주인');
    const expired = await h.flows(headers);
    assert.equal(expired.status,401);
    assert.equal(expired.body.error,tr(locale==='unknown' ? 'ko' : locale as typeof appLocales[number],'로그인이 필요합니다.'));
    if(locale!=='ko'&&locale!=='unknown')assert.doesNotMatch(expired.body.error,/[가-힣]/);
  }
  assert.equal(s.asked.length,0);
});
