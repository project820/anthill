import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import WebSocket from 'ws';
import { createApp } from './app.ts';
import { seed } from './seed.fixture.ts';

const shown = 'https://mac.example.ts.net:5212', host = 'mac.example.ts.net:5212';
const phone = { host, origin: shown, 'tailscale-user-login': 'person@example.com', 'x-forwarded-for': '100.64.0.1', 'x-forwarded-host': host, 'x-forwarded-proto': 'https' };
const { 'tailscale-user-login': _login, ...unnamed } = phone, { origin: _origin, ...plain } = phone;
/** What each of these lacks is one of the things that make it the person's own device. */
const strangers: Record<string, Record<string, string>> = {
  '이름표 없음': unnamed,
  '인터넷에서 옴': { ...phone, 'tailscale-funnel-request': '?1' },
  '다른 이름': { ...phone, host: 'other.example.ts.net:5212', origin: 'https://other.example.ts.net:5212' },
  '다른 포트': { ...phone, host: 'mac.example.ts.net:8443', origin: 'https://mac.example.ts.net:8443' },
  '다른 사이트의 화면': { ...phone, origin: 'https://evil.example' },
  '이 Mac의 다른 화면': { ...phone, origin: 'http://127.0.0.1:3000' },
  '빈 출처': { ...phone, origin: 'null' },
  '출처 없이 다른 이름': { ...plain, host: 'other.example.ts.net:5212' },
  '출처 없이 다른 포트': { ...plain, host: 'mac.example.ts.net:8443' },
};

async function board(t: TestContext, tailnetOrigin?: string, tailnetUsers?: string[]) {
  const dataDir = await mkdtemp(join(tmpdir(), 'anthill-tailnet-'));
  seed(dataDir);
  const app = createApp({ listModels: async () => [], dataDir, humanToken: 'fixture-owner', activityHome: dataDir, projectDir: dataDir, tailnetOrigin, tailnetUsers, mac: { tailscale: async () => [], person: async () => '나' },
    roomModel: async () => ({ status: 'done', answer: '확인' }), brainstormGenerator: async () => assert.fail() });
  const at = new URL(await app.listen(0)), sockets: WebSocket[] = [];
  t.after(async () => { for (const ws of sockets) ws.terminate(); await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  // fetch does not let the Host be chosen.
  const ask = (path: string, headers: Record<string, string>, body?: object) => new Promise<{ status: number; body: any }>((done, fail) => {
    const sent = request({ host: at.hostname, port: at.port, path: '/api' + path, method: body ? 'POST' : 'GET', headers: { ...headers, ...(body && { 'content-type': 'application/json' }) } }, async (response) => {
      let text = '';
      for await (const part of response) text += part;
      done({ status: response.statusCode!, body: JSON.parse(text) });
    });
    sent.on('error', fail).end(body && JSON.stringify(body));
  });
  const screen = { 'x-anthill-desktop': '1', 'sec-fetch-site': 'same-origin' };
  /** Whether the live connection opens. */
  const live = async (headers: Record<string, string>) => {
    const ws = new WebSocket('ws://' + at.host + '/ws', { headers });
    sockets.push(ws);
    return once(ws, 'open').then(() => ws, () => undefined);
  };
  /** The same headers once the person of that device pressed to come in. */
  const enter = async (headers: Record<string, string>) => ({ ...headers, 'x-human-token': (await ask('/session', { ...headers, ...screen }, {})).body.token as string });
  return { ask, enter, live, screen, port: at.port, local: { host: at.host, origin: at.origin } };
}

test('정해 둔 tailnet 주소에서 로그인한 사람은 이 Mac의 창처럼 보드를 보고 고친다', async (t) => {
  const { ask, enter, live, screen, local } = await board(t, shown), known = await enter(phone);
  for (const from of [known, await enter(local)]) {
    const { status, body } = await ask('/flows', { ...from, ...screen });
    assert.equal(status, 200);
    assert.equal(body.viewer.desktop, true);
    assert.equal((await ask('/flows', { ...from, ...screen }, { title: '구상', mode: 'concept' })).status, 200);
    const ws = await live(from);
    assert.ok(ws);
    const first = once(ws, 'message', { signal: AbortSignal.timeout(2500) });
    ws.send(JSON.stringify({ type: 'hello', flow_id: 'f_sample', actor: 'local', token: from['x-human-token'] }));
    assert.equal(JSON.parse(String((await first)[0])).type, 'snapshot');
    // 개인 보드의 채팅은 이 Mac의 창으로 인정된 연결에만 온다.
    const next = once(ws, 'message', { signal: AbortSignal.timeout(2500) });
    assert.equal((await ask('/flows/f_sample/room/chat', { ...from, ...screen }, { body: '안녕' })).status, 200);
    assert.equal(JSON.parse(String((await next)[0])).message.body, '안녕');
  }
  // 브라우저는 같은 출처의 GET에 출처를 적지 않는다.
  const { status, body } = await ask('/flows', { ...plain, ...screen, 'x-human-token': known['x-human-token'] });
  assert.equal(status, 200);
  assert.equal(body.viewer.desktop, true);
  // 주인만 하는 일은 그대로 막힌다.
  assert.equal((await ask('/flows/f_sample/trusted', { ...known, ...screen })).status, 403);
});

test('이름표, 주소, 출처 가운데 하나라도 어긋나면 읽지도 잇지도 못한다', async (t) => {
  const { ask, live, screen, local } = await board(t, shown);
  const posing = { 'x-forwarded-for': '203.0.113.9', 'tailscale-funnel-request': '?1' };
  for (const [name, headers] of Object.entries({ ...strangers, '이 Mac인 척함': { host: local.host, ...posing }, '이 Mac의 창인 척함': { ...local, ...posing }, '이름표를 달고 이 Mac인 척함': { ...plain, host: local.host } })) {
    assert.equal((await ask('/flows', { ...headers, ...screen })).status, 403, name);
    assert.equal((await ask('/flows', { ...headers, ...screen }, { title: '구상', mode: 'concept' })).status, 403, name);
    assert.equal(await live(headers), undefined, name);
  }
});

test('주소를 정하지 않으면 tailnet에서 온 요청은 모두 거절한다', async (t) => {
  const { ask, live, screen } = await board(t);
  assert.equal((await ask('/flows', { ...phone, ...screen })).status, 403);
  assert.equal(await live(phone), undefined);
});

test('tailnet 주소가 아니면 서버를 켜지 않는다', async (t) => {
  for (const wrong of ['http://mac.example.ts.net:5212', 'https://example.com', 'https://ts.net', 'https://mac.example.ts.net:5212/board', 'https://me@mac.example.ts.net:5212', 'mac.example.ts.net'])
    await assert.rejects(board(t, wrong), /AFLOW_TAILNET_ORIGIN/, wrong);
});

test('로그인하지 않은 tailnet의 화면은 보드를 읽지도 잇지도 못한다', async (t) => {
  const { ask, live, screen } = await board(t, shown);
  for (const headers of [{ ...phone, ...screen }, { ...plain, 'sec-fetch-site': 'same-origin' }, { ...plain, 'sec-fetch-dest': 'image' }, phone, { ...plain, 'x-anthill-desktop': '1' }, { ...phone, ...screen, 'x-human-token': 's_unknown' }]) {
    const { status, body } = await ask('/flows', headers);
    assert.deepEqual([status, body.error], [401, '로그인이 필요합니다.'], JSON.stringify(headers));
  }
  const ws = (await live(phone))!, closed = once(ws, 'close', { signal: AbortSignal.timeout(2500) }), heard: string[] = [];
  ws.on('message', (data) => heard.push(String(data)));
  ws.send(JSON.stringify({ type: 'hello', flow_id: 'f_sample', actor: 'local' }));
  // A window of 1.6 says the same, so it is told to come back. It hears nothing of the board.
  assert.deepEqual([(await closed)[0], heard], [1012, []]);
});

/** Passes on what comes to it the way Tailscale serve does. login: who is signed in on the device it came from. */
async function serve(t: TestContext, port: string, login?: string) {
  const heard: Record<string, unknown>[] = [];
  const passed = (headers: Record<string, unknown>) => { heard.push(headers); return { ...headers, host, 'x-forwarded-for': '100.64.0.2', 'x-forwarded-host': host, 'x-forwarded-proto': 'https', ...(login && { 'tailscale-user-login': login }) } as Record<string, string>; };
  const server = createServer((asked, reply) => {
    asked.pipe(request({ host: '127.0.0.1', port, path: asked.url, method: asked.method, headers: passed(asked.headers) }, (got) => { reply.writeHead(got.statusCode!, got.headers); got.pipe(reply); }));
  });
  server.on('upgrade', (asked, socket) => {
    const line = request({ host: '127.0.0.1', port, path: asked.url, headers: passed(asked.headers) }).on('error', () => socket.destroy()).on('response', () => socket.destroy()).on('upgrade', (got, far) => {
      socket.write('HTTP/1.1 101 Switching Protocols\r\n' + Object.entries(got.headers).map(([name, value]) => name + ': ' + value + '\r\n').join('') + '\r\n');
      far.pipe(socket).pipe(far);
      for (const end of [far, socket]) end.on('error', () => { far.destroy(); socket.destroy(); });
    });
    line.end();
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { heard, port: (server.address() as AddressInfo).port, as: (name?: string) => { login = name; } };
}

test('다른 Mac의 MCP는 로그인 없이 보드를 고치고, 주인만 하는 일은 하지 못한다', async (t) => {
  const { ask, port } = await board(t, shown), way = await serve(t, port, 'person@example.com');
  process.env.AFLOW_URL = 'http://127.0.0.1:' + way.port;
  t.after(() => { delete process.env.AFLOW_URL; });
  const { api } = await import('../../mcp/src/client.ts'), { closeBoards, connectBoard } = await import('../../mcp/src/board.ts');
  t.after(closeBoards);
  const { viewer } = await api('GET', '/api/flows');
  assert.deepEqual([viewer.role, viewer.desktop, viewer.account], ['local', undefined, undefined]);
  await api('POST', '/api/flows/f_sample/ops', { ops: [{ op: 'node.add', node: { id: 'mcp', title: '다른 Mac에서' } }] });
  await connectBoard('f_sample', 'codex');
  // Node writes sec-fetch-mode by itself, and that alone makes no browser of it.
  assert.ok(way.heard.some((headers) => headers['sec-fetch-mode']) && way.heard.some((headers) => headers.upgrade));
  for (const headers of way.heard) for (const name of ['origin', 'sec-fetch-site', 'sec-fetch-dest', 'x-anthill-desktop', 'x-human-token']) assert.equal(headers[name], undefined, name);
  // As in 1.6.1, also when the owner is signed in on that Mac.
  const owned: [string, string, object?][] = [['GET', '/projects'], ['POST', '/projects/connect', { path: '/tmp' }], ['GET', '/flows/f_sample/trusted'], ['POST', '/flows/f_sample/room', {}], ['DELETE', '/sharing'], ['POST', '/automations', { flow_id: 'f_sample' }],
    ['POST', '/automations/x/allow', {}], ['POST', '/machines/m', { name: 'x' }], ['DELETE', '/machines/m'], ['DELETE', '/flows/f_sample'], ['GET', '/machines'], ['POST', '/session', {}], ['POST', '/runs/r/approvals/n/decide', { decision: 'approved' }]];
  for (const [method, path, body] of owned) await assert.rejects(api(method, '/api' + path, body), /→ 403/, method + ' ' + path);
  way.as(undefined);
  await assert.rejects(api('GET', '/api/flows'), /→ 403/);
  way.as('person@example.com');
  assert.equal((await ask('/flows', { host: '127.0.0.1:' + port })).status, 200);
});

test('들어올 사람을 정하면 다른 사람의 프로그램은 거절한다', async (t) => {
  const { ask } = await board(t, shown, ['me@example.com']);
  assert.equal((await ask('/flows', plain)).status, 403);
  assert.equal((await ask('/flows', { ...plain, 'tailscale-user-login': 'Me@example.com' })).status, 200);
});
