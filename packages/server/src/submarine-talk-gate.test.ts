import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http';
import { setTimeout as tick } from 'node:timers/promises';
import test, { type TestContext } from 'node:test';
import { openGate, type GateRules } from './submarine-talk-gate.ts';

const model = 'xai/grok-5', named = (...names: string[]) => names.map((name) => ({ type: 'function', name, parameters: {} }));
const asks = (more: object = {}) => ({ model, input: [{ role: 'user', content: '안녕' }], stream: true, tools: named('propose', 'read'), tool_choice: 'auto', ...more });
interface Came { url: string; headers: IncomingHttpHeaders; body: any }

/** Stands in for OpenCodex behind a gate. */
async function fixture(t: TestContext, rules: Partial<GateRules> = {}) {
  const came: Came[] = [];
  let answer = (response: ServerResponse) => { response.writeHead(200, { 'content-type': 'text/event-stream', 'x-kept': 'yes' }).end('data: 네\n\n'); };
  const server = createServer(async (request, response) => {
    const parts: Buffer[] = [];
    try { for await (const part of request) parts.push(part as Buffer); } catch { return; }
    came.push({ url: request.url!, headers: request.headers, body: JSON.parse(Buffer.concat(parts).toString('utf8')) });
    answer(response);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const to = 'http://127.0.0.1:' + (server.address() as { port: number }).port + '/v1', gate = await openGate({ to, model, tools: ['propose', 'read'], open: () => true, ...rules });
  t.after(() => { gate.close(); server.closeAllConnections(); server.close(); });
  const post = (body: unknown = asks(), path = '/responses', init: RequestInit = {}) => fetch(gate.url + path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer synthetic' }, body: typeof body === 'string' ? body : JSON.stringify(body), ...init });
  return { gate, came, post, answers: (next: typeof answer) => { answer = next; } };
}

test('이 Mac 안의 임의 포트와 추측할 수 없는 경로에서만 받고, 관문마다 다르다', async (t) => {
  const f = await fixture(t), other = await fixture(t), url = new URL(f.gate.url);
  assert.equal(url.hostname, '127.0.0.1');
  assert.match(url.pathname, /^\/[0-9a-f]{64}\/v1$/);
  assert.notEqual(url.pathname, new URL(other.gate.url).pathname);
  for (const path of ['/v1/responses', '/responses', '/' + '0'.repeat(64) + '/v1/responses', url.pathname + '/models', url.pathname + '/responses/other', url.pathname + '/responses?x=1'])
    assert.equal((await fetch(url.origin + path, { method: 'POST', body: JSON.stringify(asks()) })).status, 404, path);
  assert.equal((await fetch(f.gate.url + '/responses')).status, 404);
  assert.equal(f.came.length, 0);
});

test('오류에 적힌 관문의 주소는 어떤 꼴이든 지우고, 다른 글은 그대로 둔다', async (t) => {
  const { gate } = await fixture(t), { host, origin, pathname } = new URL(gate.url);
  for (const at of [gate.url, gate.url + '/responses', origin, origin + '/', host, host + pathname, pathname, pathname + '/responses/compact', origin + '/ab401cd/v1'])
    assert.equal(gate.hide('앞 (' + at + '), 뒤 "' + at + '" 429'), '앞 ((관문)), 뒤 "(관문)" 429', at);
  const other = 'HTTP 401 http://127.0.0.1:' + host.split(':')[1] + '9/v1 http://localhost/v1';
  assert.equal(gate.hide(other), other);
});

test('정한 도구만 쓰게 바꿔 넘기고, 도구 없는 요약 요청에는 아무 도구도 못 붙이게 한다', async (t) => {
  const f = await fixture(t), response = await f.post(asks({ prompt_cache_key: 'k' }));
  assert.deepEqual([response.status, response.headers.get('x-kept'), await response.text()], [200, 'yes', 'data: 네\n\n']);
  assert.deepEqual([f.came[0].url, f.came[0].headers.authorization], ['/v1/responses', 'Bearer synthetic']);
  assert.deepEqual(f.came[0].body, asks({ prompt_cache_key: 'k', tool_choice: { type: 'allowed_tools', mode: 'auto', tools: [{ type: 'function', name: 'propose' }, { type: 'function', name: 'read' }] } }));
  for (const [path, tools] of [['/responses', []], ['/responses/compact', undefined]] as const) {
    assert.equal((await f.post(asks({ tools }), path)).status, 200);
    assert.deepEqual([f.came.at(-1)!.url, f.came.at(-1)!.body], ['/v1' + path, JSON.parse(JSON.stringify(asks({ tools, tool_choice: 'none' })))]);
  }
});

test('모델이나 도구가 정한 것과 다르거나 읽을 수 없는 요청은 넘기지 않는다', async (t) => {
  const f = await fixture(t);
  for (const body of [asks({ model: 'gpt-6-luna' }), asks({ model: undefined }), asks({ tools: named('propose') }), asks({ tools: named('propose', 'read', 'advisor') }), asks({ tools: named('propose', 'advisor') }), asks({ tools: [...named('propose', 'read'), { type: 'web_search' }] }), asks({ tools: 'all' }), asks({ tools: null }), 'x', 'null'])
    assert.equal((await f.post(body)).status, 400, JSON.stringify(body));
  assert.equal((await f.post(asks(), '/responses', { headers: { 'content-encoding': 'zstd' } })).status, 415);
  assert.equal(f.came.length, 0);
});

test('넘기기 직전에 다시 확인해, 연결하는 사이 접혀도 넘기지 않는다', async (t) => {
  let open = false, looks = 0;
  const f = await fixture(t, { open: () => { looks += 1; return open; } });
  assert.equal((await f.post()).status, 409);
  open = true;
  assert.equal((await f.post()).status, 200);
  const often = looks;
  const g = await fixture(t, { open: () => ++looks === often + 1 });
  assert.equal((await g.post()).status, 409, 'it held when the body came, and no longer when the socket was there');
  const h = await fixture(t, { open: () => { throw new Error('DB'); } });
  assert.equal((await h.post()).status, 409, 'nobody can say');
  await tick(20);
  assert.deepEqual([f.came.length, g.came.length, h.came.length], [1, 0, 0]);
});

test('답은 오는 대로 흘려 보내고, 관문을 닫으면 가던 답과 새 요청이 모두 끊긴다', async (t) => {
  const f = await fixture(t);
  let last!: ServerResponse, cut = false;
  f.answers((response) => { last = response; response.once('close', () => { cut = true; }); response.writeHead(200, { 'content-type': 'text/event-stream' }).write('data: 앞\n\n'); });
  const reader = (await f.post()).body!.getReader();
  assert.match(new TextDecoder().decode((await reader.read()).value), /앞/, 'before the answer is over');
  last.write('data: 뒤\n\n');
  assert.match(new TextDecoder().decode((await reader.read()).value), /뒤/);
  f.gate.close();
  await assert.rejects(async () => { while (!(await reader.read()).done); });
  for (let i = 0; i < 100 && !cut; i++) await tick(5);
  assert.equal(cut, true, 'the other side is not left answering');
  await assert.rejects(f.post());
  assert.equal(f.came.length, 1);
});

test('보내던 쪽이 떠나면 넘어간 요청도 끊고, OpenCodex가 없으면 502로 알린다', async (t) => {
  const f = await fixture(t);
  let cut = false;
  f.answers((response) => { response.once('close', () => { cut = true; }); response.writeHead(200).write('앞'); });
  const gone = new AbortController();
  await f.post(asks(), '/responses', { signal: gone.signal });
  gone.abort();
  for (let i = 0; i < 100 && !cut; i++) await tick(5);
  assert.equal(cut, true);
  const none = await fixture(t, { to: 'http://127.0.0.1:9/v1' });
  assert.equal((await none.post()).status, 502);
});
