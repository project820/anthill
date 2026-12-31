import { phoneFetch, phoneOrigin } from './confirm.fixture.ts';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { AutomationDetail, AutomationView, MachinesReply, RunDetail } from '@aflow/core';
import { board, hands, listenTest, rest, road, until } from './machines.fixture.ts';
import { seed } from './seed.fixture.ts';

const owner = 'k'.repeat(32), program = (name: string) => fileURLToPath(new URL('./' + name, import.meta.url));

/** The server and the Mac as programs of their own, so that each can be killed in the middle. */
async function pair(t: TestContext) {
  const folder = await mkdtemp(join(tmpdir(), 'aflow-machine-killed-')), way = await road(t), mac = hands(folder, 'mac'), bin = join(folder, 'bin'), conf = join(folder, 'machine.json'), log = join(folder, 'machine.log');
  await import('node:fs').then((fs) => { fs.mkdirSync(bin); fs.symlinkSync(mac.claude, join(bin, 'claude')); });
  seed(join(folder, 'data'), board('메일', [{ id: 'sum', title: '정리' }, { id: '보내기', kind: 'task', effects: 'external', run: [mac.send, 'sample@example.com', '{{steps.sum.output.answer}}'] }]));
  const env = { HOME: folder, TMPDIR: process.env.TMPDIR, PATH: [bin, process.env.PATH].join(delimiter), AFLOW_OPENCODEX_URL: 'http://127.0.0.1:1/v1' };
  const alive = new Map<string, ChildProcess>(), said: string[] = [];
  let base = '';
  const run = (name: string, set: Record<string, string>) => {
    const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', program(name)], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...env, ...set } });
    alive.set(name, child);
    child.stdout!.on('data', (part) => said.push(String(part)));
    return child;
  };
  const kill = async (name: string, how: NodeJS.Signals = 'SIGKILL') => { const child = alive.get(name); alive.delete(name); if (!child || child.exitCode !== null || child.signalCode) return child?.exitCode; const gone = once(child, 'exit'); child.kill(how); await gone; return child.exitCode; };
  // Another test may take the port between finding it free and this program opening it.
  const server = async (tries = 3): Promise<void> => {
    const child = run('main.ts', { AFLOW_DATA: join(folder, 'data'), AFLOW_TAILNET_ORIGIN: phoneOrigin, AFLOW_PORT: String(await listenTest()), AFLOW_HUMAN_TOKEN: owner, AFLOW_UPDATE: '0', AFLOW_SUBMARINE: '0' });
    const found = await new Promise<string | undefined>((done, fail) => {
      child.once('exit', (code) => fail(new Error('시험 서버가 먼저 종료됐습니다. ' + code)));
      child.stdout!.on('data', (part) => { const at = /http:\/\/\S+/.exec(String(part)); if (at) done(at[0]); });
    }).catch((error) => { if (tries > 1) return undefined; throw error; });
    if (!found) return server(tries - 1);
    way.leads(base = found);
  };
  t.after(async () => { mac.hold(); await Promise.all([...alive.keys()].map((name) => kill(name))); await rest(100); await rm(folder, { recursive: true, force: true }); });
  await server();
  const confirmed = phoneFetch(join(folder, 'data'), owner);
  const ask = async <T>(path: string, body?: unknown) => {
    const response = await confirmed(base + '/api' + path, { method: body === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json', 'x-human-token': owner }, ...(body !== undefined && { body: JSON.stringify(body) }) }), data = await response.json() as T & { error?: string };
    assert.equal(response.status, 200, path + ': ' + (data.error ?? ''));
    return data;
  };
  const { id, key } = await ask<{ id: string; key: string; }>('/machine/join', { name: 'MacBook' });
  writeFileSync(conf, JSON.stringify({ server: way.url, key, data: join(folder, 'machine') }), { mode: 0o644 });
  const online = async () => (await ask<MachinesReply>('/machines')).machines[1].online;
  const comes = async () => { run('machine-main.ts', { AFLOW_MACHINE_FILE: conf }); await until(online, '연결되지 않았습니다.'); };
  await comes();
  await ask('/flows/메일/place', { machine: id });
  const { automation: { id: automation } } = await ask<{ automation: AutomationView }>('/automations', { flow_id: '메일', trigger: { kind: 'time', schedule: { every: 'week', days: [0, 1, 2, 3, 4, 5, 6], at: '08:00' } } });
  const detail = () => ask<AutomationDetail>('/automations/' + automation), { gates: [gate] } = await detail();
  await ask('/automations/' + automation + '/allow', { node_id: '보내기', hash: gate.hash, allow: true });
  return { way, mac, ask, kill, server, comes, detail, online, conf, key, said, log, folder,
    begin: async () => { await ask('/automations/' + automation + '/run', {}); return (await detail()).past[0].run_id!; },
    becomes: (state: string) => until(async () => (await detail()).automation.state === state, state + '(이)가 되지 않았습니다.') };
}

for (const how of ['SIGKILL', 'SIGTERM'] as const) test('외부로 보내는 도중 그 Mac이 ' + (how === 'SIGKILL' ? '강제로 꺼져도' : '종료돼도') + ' 다시 보내지 않고 사람에게 결과를 묻는다', async (t) => {
  const h = await pair(t);
  h.mac.hold('보내기');
  const run = await h.begin();
  await until(() => h.mac.sent().length === 1);
  const code = await h.kill('machine-main.ts', how);
  // One that is closed says what it left before it goes.
  if (how === 'SIGTERM') { assert.equal(code, 0); await h.becomes('waiting'); }
  await until(async () => !await h.online());
  h.mac.hold();
  await h.comes();
  await h.becomes('waiting');
  await rest(400);
  assert.deepEqual([h.mac.asked(), h.mac.sent(), (await h.detail()).automation.note], [['정리'], ['sample@example.com 정리 결과'], '‘보내기’ 결과 확인']);
  const { run: confirmed } = await h.ask<{ run: RunDetail }>('/runs/' + run + '/steps/보내기/confirm', { result: 'done', visit: 1 });
  assert.equal(confirmed.run.status, 'completed');
  await h.becomes('done');
  assert.deepEqual([h.mac.sent().length, (await h.detail()).past.length, statSync(h.conf).mode & 0o777, h.said.join('').includes(h.key)], [1, 1, 0o600, false]);
});

test('에이전트가 일하는 도중 그 Mac과 서버가 강제로 꺼져도 켜진 뒤 그 단계부터 이어서 한 번만 보낸다', async (t) => {
  const h = await pair(t);
  h.mac.hold('정리');
  const run = await h.begin();
  await until(() => h.mac.asked().length === 1);
  await Promise.all([h.kill('main.ts'), h.kill('machine-main.ts')]);
  h.mac.hold();
  await h.server();
  assert.equal((await h.ask<{ run: RunDetail }>('/runs/' + run)).run.place?.online, false);
  await h.comes();
  await h.becomes('done');
  assert.deepEqual([h.mac.asked(), h.mac.sent(), (await h.detail()).past.length], [['정리', '정리'], ['sample@example.com 정리 결과'], 1]);
});

test('서버가 꺼진 사이에 Mac이 끝낸 실행은 서버가 켜진 뒤 끝난 것으로 남고, 다시 하지 않는다', async (t) => {
  const h = await pair(t);
  h.mac.hold('정리');
  const run = await h.begin();
  await until(() => h.mac.asked().length === 1);
  await h.kill('main.ts');
  h.mac.hold();
  await until(() => h.mac.sent().length === 1);
  await rest(300);
  await h.server();
  await h.becomes('done');
  await rest(300);
  const { run: { run: ended, steps } } = await h.ask<{ run: RunDetail }>('/runs/' + run);
  assert.deepEqual([ended.status, steps.every(({ status }) => status === 'done'), h.mac.asked(), h.mac.sent().length], ['completed', true, ['정리'], 1]);
});
