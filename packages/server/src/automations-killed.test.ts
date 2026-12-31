import { phoneFetch, phoneOrigin } from './confirm.fixture.ts';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { normalizeEdge, normalizeNode, type AutomationDetail, type AutomationView, type FlowDoc, type FlowNode, type RunDetail } from '@aflow/core';
import { seed } from './seed.fixture.ts';
import { guestAt } from './session.fixture.ts';

const key = 'k'.repeat(32), main = fileURLToPath(new URL('./main.ts', import.meta.url));

/** The whole server as a program of its own, so that it can be killed in the middle. */
async function server(t: TestContext, held: string, send: Partial<FlowNode> = { effects: 'external' }) {
  const folder = await mkdtemp(join(tmpdir(), 'aflow-killed-')), bin = join(folder, 'bin'), log = join(folder, 'log'), sent = join(folder, 'sent'), hold = join(folder, 'hold'), inbox = join(folder, 'inbox');
  mkdirSync(bin); mkdirSync(inbox); writeFileSync(log, ''); writeFileSync(sent, ''); writeFileSync(hold, held);
  const waits = 'const wait=()=>new Promise(done=>{const look=()=>fs.readFileSync(' + JSON.stringify(hold) + ',"utf8")===name?setTimeout(look,30):done();look();});';
  writeFileSync(join(bin, 'claude'), '#!' + process.execPath + '\nconst fs=require("node:fs"),name=/단계: (.*)/.exec(fs.readFileSync(0,"utf8"))[1];' + waits + 'fs.appendFileSync(' + JSON.stringify(log) + ',name+"\\n");wait().then(()=>console.log(JSON.stringify({structured_output:{locale:"ko",answer:"요약"}})));', { mode: 0o755 });
  writeFileSync(join(bin, 'send'), '#!' + process.execPath + '\nconst fs=require("node:fs"),name="보내기";' + waits + 'fs.appendFileSync(' + JSON.stringify(sent) + ',process.argv.slice(2).join(" ")+"\\n");wait();', { mode: 0o755 });
  const doc: FlowDoc = { flow: { id: 'mail', title: '메일', layout: 'LR', rev: 0, mode: 'concept', created_at: '', updated_at: '' },
    nodes: ([{ id: 'sum', title: '정리', kind: 'agent', agent: 'claude' }, { id: 'send', title: '보내기', kind: 'task', run: [join(bin, 'send'), 'sample@example.com', '{{steps.sum.output.answer}}'], ...send }] as FlowNode[]).map(normalizeNode),
    edges: [normalizeEdge({ id: 'e', source: 'sum', target: 'send' })] };
  seed(join(folder, 'data'), doc);
  let child: ChildProcess | undefined, base = '';
  const open = async () => {
    child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', main], { stdio: ['ignore', 'pipe', 'inherit'], env: {
      HOME: folder, TMPDIR: process.env.TMPDIR, PATH: [bin, process.env.PATH].join(delimiter), AFLOW_DATA: join(folder, 'data'), AFLOW_TAILNET_ORIGIN: phoneOrigin, AFLOW_PORT: '0', AFLOW_HUMAN_TOKEN: key, AFLOW_UPDATE: '0', AFLOW_SUBMARINE: '0', AFLOW_OPENCODEX_URL: 'http://127.0.0.1:1/v1' } });
    for await (const line of child.stdout!) { const found = /http:\/\/\S+/.exec(String(line)); if (found) { base = found[0]; break; } }
  };
  const kill = async (how: NodeJS.Signals = 'SIGKILL') => { if (!child || child.exitCode !== null || child.signalCode) return; const gone = once(child, 'exit'); child.kill(how); await gone; };
  await open();
  t.after(async () => { await kill(); writeFileSync(hold, ''); await new Promise((done) => setTimeout(done, 100)); await rm(folder, { recursive: true, force: true }); });
  const confirmed = phoneFetch(join(folder, 'data'), key);
  const ask = async <T>(path: string, body?: unknown, as: Record<string, string> = { 'x-human-token': key }) => {
    const response = await confirmed(base + '/api' + path, { method: body === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json', ...as }, ...(body !== undefined && { body: JSON.stringify(body) }) });
    return { status: response.status, data: await response.json() as T };
  };
  const lines = (path: string) => readFileSync(path, 'utf8').split('\n').filter(Boolean);
  const until = async (done: () => boolean | Promise<boolean>) => { for (let i = 0; i < 300; i++) { if (await done()) return; await new Promise((next) => setTimeout(next, 30)); } assert.fail('기다린 일이 일어나지 않았습니다.'); };
  return { inbox, data: join(folder, 'data'), open, kill, ask, until, base: () => base, asked: () => lines(log), sent: () => lines(sent), release: () => writeFileSync(hold, '') };
}
const daily = { kind: 'time', schedule: { every: 'week', days: [0, 1, 2, 3, 4, 5, 6], at: '08:00' } };

for (const [how, send, words] of [['SIGKILL', { effects: 'external' }, '외부로 보내는 도중 서버가 강제로 꺼져도'], ['SIGTERM', { effects: 'external' }, '외부로 보내는 도중 서버를 끄거나 새 버전으로 바꿔도'],
  ['SIGTERM', { retry_max: 3 }, '다시 해 보기로 한 명령이 도는 도중 서버를 꺼도'], ['SIGTERM', {}, '한 번만 하는 명령이 도는 도중 서버를 꺼도']] as [NodeJS.Signals, Partial<FlowNode>, string][]) test(words + ' 다시 하지 않고 사람에게 결과를 묻는다', async (t) => {
  const s = await server(t, '보내기', send), { data: { automation: { id } } } = await s.ask<{ automation: AutomationView }>('/automations', { flow_id: 'mail', trigger: daily });
  const { data: { gates: [gate] } } = await s.ask<AutomationDetail>('/automations/' + id);
  assert.equal((await s.ask<AutomationDetail>('/automations/' + id + '/allow', { node_id: 'send', hash: gate.hash, allow: true })).data.gates[0].state, 'allowed');
  await s.ask('/automations/' + id + '/run', {});
  await s.until(() => s.sent().length === 1);
  await s.kill(how);
  s.release();
  await s.open();
  const view = async () => (await s.ask<AutomationDetail>('/automations/' + id)).data;
  await s.until(async () => (await view()).automation.state === 'waiting');
  const { automation, past } = await view();
  assert.deepEqual([automation.note, past.length], ['‘보내기’ 결과 확인', 1]);
  await new Promise((done) => setTimeout(done, 400));
  assert.deepEqual([s.sent(), s.asked()], [['sample@example.com 요약'], ['정리']]);
  const { data: { run } } = await s.ask<{ run: RunDetail }>('/runs/' + past[0].run_id + '/steps/send/confirm', { result: 'done', visit: 1 });
  assert.equal(run.run.status, 'completed');
  await s.until(async () => (await view()).automation.state === 'done');
  assert.equal(s.sent().length, 1);
});

test('에이전트가 일하는 도중 서버가 강제로 꺼지면 켜진 뒤 그 단계부터 이어서 끝낸다', async (t) => {
  const s = await server(t, '정리'), { data: { automation: { id } } } = await s.ask<{ automation: AutomationView }>('/automations', { flow_id: 'mail', trigger: daily });
  const { data: { gates: [gate] } } = await s.ask<AutomationDetail>('/automations/' + id);
  await s.ask('/automations/' + id + '/allow', { node_id: 'send', hash: gate.hash, allow: true });
  await s.ask('/automations/' + id + '/run', {});
  await s.until(() => s.asked().length === 1);
  await s.kill();
  s.release();
  await s.open();
  await s.until(async () => (await s.ask<AutomationDetail>('/automations/' + id)).data.automation.state === 'done');
  assert.deepEqual([s.asked(), s.sent()], [['정리', '정리'], ['sample@example.com 요약']]);
});

test('주인이 아니면 폴더를 읽게 하거나 단계를 미리 허용할 수 없다', async (t) => {
  const s = await server(t, ''), screen = guestAt(s.base(), s.data), folder = { kind: 'folder', path: s.inbox };
  assert.equal((await s.ask('/automations', { flow_id: 'mail', trigger: daily }, {})).status, 403);
  const made = await s.ask<{ automation: AutomationView }>('/automations', { flow_id: 'mail', trigger: daily }, screen), at = '/automations/' + made.data.automation.id;
  assert.equal(made.status, 200);
  for (const [path, body] of [['/automations', { flow_id: 'mail', trigger: folder }], [at, { trigger: folder }], [at + '/allow', { node_id: 'send', hash: 'x', allow: true }]] as const) assert.equal((await s.ask(path, body, screen)).status, 403, path);
  assert.equal((await s.ask<{ automation: AutomationView }>(at, { trigger: folder })).data.automation.source, 'inbox');
  assert.equal((await s.ask<{ automations: AutomationView[] }>('/automations', undefined, screen)).data.automations.length, 1);
});
