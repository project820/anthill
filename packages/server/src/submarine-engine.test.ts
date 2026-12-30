import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { createApp } from './app.ts';
import { seed } from './seed.fixture.ts';

/** Only where app.ts picks who writes the final words. The models themselves have their own tests. */
const NAMES = ['DELIVERY', 'ROOT', 'PYTHON', 'PYTHONPATH', 'MODEL', 'TRIAL'].map((name) => 'AFLOW_NORTHPOLE_' + name);
async function folder(t: TestContext, env: Record<string, string> = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'aflow-engine-')), before = Object.fromEntries(NAMES.map((name) => [name, process.env[name]]));
  for (const name of NAMES) delete process.env[name];
  Object.assign(process.env, env);
  t.after(async () => {
    for (const [name, value] of Object.entries(before)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
    await rm(dataDir, { recursive: true, force: true });
  });
  seed(dataDir);
  return dataDir;
}
const boot = (dataDir: string, more: Partial<Parameters<typeof createApp>[0]> = {}) => createApp({ listModels: async () => [], dataDir, humanToken: 'test-token', submarine: true, ...more });
async function asks(origin: string) {
  const headers = { 'x-human-token': 'test-token', 'content-type': 'application/json' };
  const get = async (path: string, more = {}) => (await fetch(origin + '/api' + path, { headers: { ...headers, ...more } })).text();
  const { session_id } = await (await fetch(origin + '/api/flows/f_sample/submarine/start', { method: 'POST', headers, body: '{"window_id":"w"}' })).json();
  return [await get('/flows/f_sample/submarine'), await get('/submarine/voice/state', { 'x-submarine-session': session_id }), await get('/settings'), await get('/submarine/voice/x')].join('\n');
}

test('서버가 열리면 기다리지 않고 모델을 준비하고, 서버를 끄면 한 번 닫는다', async (t) => {
  // Never ready: nothing may wait for it.
  const did: string[] = [], speechModels = { prepare: () => { did.push('prepare'); return new Promise<void>(() => {}); }, open: () => { throw new Error('듣기 전'); }, close: () => { did.push('close'); } };
  const app = boot(await folder(t), { speechModels });
  t.after(() => app.close());
  assert.deepEqual(did, [], '열리기 전에는 적재하지 않는다');
  const origin = await app.listen(0, '127.0.0.1');
  assert.deepEqual(did, ['prepare']);
  // Asked again when a board is opened, for a model may have been let go since.
  const answer = await fetch(origin + '/api/flows/f_sample/submarine', { headers: { 'x-human-token': 'test-token' } });
  assert.deepEqual([answer.status, did], [200, ['prepare', 'prepare']]);
  await fetch(origin + '/api/flows/f_sample/submarine');
  assert.deepEqual(did, ['prepare', 'prepare'], '화면이 아닌 요청은 적재하지 못한다');
  await Promise.all([app.close(), app.close()]);
  assert.deepEqual(did, ['prepare', 'prepare', 'close']);
});

test('기능이 꺼져 있거나 서버를 열지 못하면 모델을 준비하지 않는다', async (t) => {
  const did: string[] = [], speechModels = { prepare: async () => { did.push('prepare'); }, open: () => { throw new Error(); }, close() {} };
  const off = boot(await folder(t), { speechModels, submarine: false });
  t.after(() => off.close());
  const { port } = new URL(await off.listen(0, '127.0.0.1'));
  await assert.rejects(boot(await folder(t), { speechModels }).listen(Number(port), '127.0.0.1'), { code: 'EADDRINUSE' });
  assert.deepEqual(did, []);
});

test('모델 준비가 실패해도 보드 상태는 그대로 답한다', async (t) => {
  const app = boot(await folder(t), { speechModels: { prepare: async () => { throw new Error('/secret/model'); }, open: () => { throw new Error(); }, close() {} } });
  t.after(() => app.close());
  const answer = await fetch(await app.listen(0, '127.0.0.1') + '/api/flows/f_sample/submarine', { headers: { 'x-human-token': 'test-token' } });
  assert.deepEqual([answer.status, (await answer.json()).available], [200, true]);
});

test('설정이 없거나 기능이 꺼져 있으면 모델 설정을 쓰지 않는다', async (t) => {
  const dataDir = await folder(t);
  await boot(dataDir).close();
  // Half a setting, on a server that does not have Submarine.
  process.env.AFLOW_NORTHPOLE_DELIVERY = '/nowhere';
  await boot(dataDir, { submarine: false }).close();
});

test('설정이 덜 되었으면 자료 폴더를 잠그기 전에 이유를 말하고 멈춘다', async (t) => {
  const dataDir = await folder(t, { AFLOW_NORTHPOLE_DELIVERY: '/private/place/deliver' });
  assert.throws(() => boot(dataDir), (error: Error) => /AFLOW_NORTHPOLE_ROOT/.test(error.message) && !error.message.includes('/private/place'));
  delete process.env.AFLOW_NORTHPOLE_DELIVERY;
  await boot(dataDir).close();
});

test('전달된 모델을 쓸 수 없어도 켜지고, 답에는 경로와 명령이 없다', async (t) => {
  const place = await mkdtemp(join(tmpdir(), 'aflow-secret-place-'));
  t.after(() => rm(place, { recursive: true, force: true }));
  await mkdir(join(place, 'nano'));
  await writeFile(join(place, 'nano', 'current.json'), '{"schema":1,"path":"' + place + '/weights"}');
  const app = boot(await folder(t, { AFLOW_NORTHPOLE_DELIVERY: place, AFLOW_NORTHPOLE_ROOT: place, AFLOW_NORTHPOLE_PYTHON: join(place, 'python') }));
  t.after(() => app.close());
  const said = await asks(await app.listen(0, '127.0.0.1'));
  assert.match(said, /"available":true/);
  for (const secret of ['aflow-secret-place', 'python', 'current.json', 'AFLOW_NORTHPOLE']) assert.ok(!said.includes(secret), secret);
});
