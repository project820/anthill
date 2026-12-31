import { confirmedFetch, fakeTouch } from './confirm.fixture.ts';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { test, type TestContext } from 'node:test';
import type { RunDetail } from '@aflow/core';
import { createApp } from './app.ts';
import { programHomes } from './homes.ts';
import { codexPaint } from './images.ts';
import { onThisMac, unavailable } from './models.ts';
import { fakeProxy } from './seed.fixture.ts';
import { guestAt, ownerAt, screenAt } from './session.fixture.ts';

/** A Mac somebody just put Anthill on: no boards, and only the programs named here. */
async function mac(t: TestContext, has: ('codex' | 'claude')[], openCodexUrl = 'http://127.0.0.1:1/v1') {
  const dataDir = await mkdtemp(join(tmpdir(), 'anthill-first-')), log = join(dataDir, 'calls'), missing = join(dataDir, 'missing');
  // Answers whatever it is asked for, and writes down how it was started.
  const program = async (name: string) => { const path = join(dataDir, name); await writeFile(path, '#!' + process.execPath + `
const fs=require('node:fs'),args=process.argv.slice(2),flag=(n)=>args[args.indexOf(n)+1],codex=args[0]==='exec';
if(args[0]==='debug')process.exit(2);
fs.appendFileSync(${JSON.stringify(log)},JSON.stringify([${JSON.stringify(name)},...args])+'\\n');
const schema=JSON.parse(codex?fs.readFileSync(flag('--output-schema'),'utf8'):flag('--json-schema')),has=(k)=>k in schema.properties;
const out=has('steps')?{steps:[{id:'new1',title:'정리하기',after:[],when:'',who:'agent',model:0,effort:'low',web:false,each:false,makes:'',ratio:'',style:'',task:'정리한다',answer:'',ask:'',outcomes:[]}],controls:[],sections:[],presets:[],limits:[]}
  :has('ideas')?{reply:'좋습니다.',understanding:'서점 소개입니다.',ideas:[{kind:'idea',title:'독서 모임 열기',why:'단골이 생깁니다.'}]}
  :has('goal')?{goal:'다듬은 부탁',asks:[]}:has('ops_json')?{reply:'답입니다.',summary:'',questions:[],ops_json:'[]'}:Object.fromEntries(Object.keys(schema.properties).map(k=>[k,schema.properties[k].type==='array'?[]:k==='blocked'?'':schema.properties[k].enum?.at(-1)??'결과']));
process.stderr.write('OpenAI Codex\\nmodel: gpt-own-default\\nprovider: openai\\n');
if(codex)fs.writeFileSync(flag('-o'),JSON.stringify(out));else console.log(JSON.stringify({structured_output:out,modelUsage:{'claude-own-default':{outputTokens:5}}}));
`, { mode: 0o755 }); return path; };
  const executables = { codex: has.includes('codex') ? await program('codex') : missing, claude: has.includes('claude') ? await program('claude') : missing, grok: missing };
  const app = createApp({ touch: fakeTouch, dataDir, humanToken: 'owner', activityHome: dataDir, projectDir: dataDir, cwd: dataDir, openCodexUrl, executables, assistantTimeoutMs: 5000 });
  const origin = await app.listen(0), window = guestAt(origin, dataDir);
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  async function api(path: string, body?: object, { status = 200, method = body ? 'POST' : 'GET', headers = window } = {}) {
    const response = await confirmedFetch(origin + '/api' + path, { method, headers, body: JSON.stringify(body) }), json = await response.json() as any;
    assert.equal(response.status, status, method + ' ' + path + ' ' + JSON.stringify(json));
    return json;
  }
  const calls = async (): Promise<string[][]> => (await readFile(log, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
  const until = async <T>(read: () => Promise<T | undefined | false>): Promise<T> => { for (let i = 0; i < 250; i++) { const value = await read(); if (value) return value; await delay(20); } return assert.fail('기다리던 결과가 없습니다.'); };
  const board = async (starter = 'topic') => (await api('/flows', { title: '동네 서점', mode: 'concept', starter })).doc;
  const ask = async (id: string, name: string) => {
    const { message } = await api('/flows/' + id + '/room/chat', { body: '@' + name + ' 질문' });
    await api('/flows/' + id + '/room/ask', { messageId: message.id, agent: name });
    return until(async () => { const { request } = (await api('/flows/' + id + '/room/chat')).messages.find((one: { id: string }) => one.id === message.id); return request.status !== 'pending' && request; });
  };
  const runBoard = async (id: string, agents: string[]) => {
    const { run } = await api('/flows/' + id + '/runs', {}) as { run: RunDetail };
    await api('/runs/' + run.run.id + '/auto', { agents });
    return until(async () => { const now = (await api('/runs/' + run.run.id)).run as RunDetail; return !['running', 'waiting'].includes(now.run.status) && now; });
  };
  return { api, calls, board, ask, runBoard, until, dataDir };
}

test('처음 켜면 보드가 없고, 만든 보드는 이 Mac의 창에서 지울 수 있다', async (t) => {
  const { api, board } = await mac(t, []);
  assert.deepEqual((await api('/flows')).flows, []);
  const { flow } = await board(), other = await board(), path = '/flows/' + flow.id;
  await api(path + '/room/chat', { body: '남길 말' });
  await api(path, undefined, { method: 'DELETE', status: 403, headers: {} });
  await api(path, undefined, { method: 'DELETE' });
  await api(path, undefined, { status: 404 });
  assert.deepEqual((await api('/flows')).flows.map((one: { id: string }) => one.id), [other.flow.id]);
  await api('/flows/' + other.flow.id, undefined, { method: 'DELETE' });
  assert.deepEqual((await api('/flows')).flows, []);
  assert.equal((await api('/demo', {}, { status: 404 })).error, 'API 주소를 찾을 수 없습니다.');
});

test('선이 없는 단계 하나도 실제로 일하고, 결과 없이 완료로 끝나지 않는다', async (t) => {
  const { api, board, runBoard, calls } = await mac(t, ['codex']), { flow, nodes } = await board(), path = '/flows/' + flow.id;
  await api(path + '/ops', { ops: [{ op: 'node.update', id: nodes[0].id, set: { kind: 'agent', agent: 'codex' } }] });
  const done = await runBoard(flow.id, ['codex']);
  assert.equal(done.run.status, 'completed');
  assert.ok(done.steps.find((step) => step.node_id === nodes[0].id)?.output);
  assert.equal((await calls()).length, 1);
});

test('마지막에 둔 분기는 어느 결과가 나와도 실행을 마친다', async (t) => {
  const { api, board, runBoard } = await mac(t, ['codex']), { flow, nodes } = await board();
  await api('/flows/' + flow.id + '/ops', { ops: [{ op: 'node.update', id: nodes[0].id, set: { kind: 'decision', agent: 'codex', outcomes: ['예', '아니요'] } }] });
  const done = await runBoard(flow.id, ['codex']);
  assert.equal(done.run.status, 'completed', JSON.stringify(done.steps));
  assert.match(JSON.stringify(done.steps.find((step) => step.node_id === nodes[0].id)), /아니요/);
});

test('OpenCodex 없이 Codex만 있어도 제안, 구성, 답변이 Codex의 기본 모델로 된다', async (t) => {
  const { api, board, ask, calls, until } = await mac(t, ['codex']), { flow, nodes } = await board(), path = '/flows/' + flow.id;
  const settings = await api('/settings');
  assert.deepEqual([settings.worker, settings.composer, settings.mentions.Codex], ['codex', { agent: 'codex', model: null, effort: 'medium' }, { model: null, effort: null }]);
  assert.deepEqual((await api('/models')).harnesses.codex, { source: 'default', models: [], installed: true });
  assert.equal((await api(path + '/plan', { action: 'polish', goal: '소개 글' })).goal, '다듬은 부탁');
  const { steps } = await api(path + '/plan', { action: 'plan', goal: '소개 글' });
  assert.deepEqual([steps[0].agent, steps[0].model], ['codex', undefined]);
  await api(path + '/brainstorm', { action: 'ask', targetId: nodes[0].id, text: '무엇을 할까', lens: 'explore', requestId: crypto.randomUUID(), rev: flow.rev, version: 0 });
  const turn = await until(async () => { const { turns } = await api(path + '/brainstorm'); return turns[0]?.status !== 'pending' && turns[0]; });
  assert.deepEqual([turn.status, turn.request.model], ['done', '']);
  // Nobody named a model, so the answer says which one Codex took.
  assert.deepEqual(await ask(flow.id, 'Codex'), { agent: 'Codex', model: null, effort: null, status: 'done', answer: '답입니다.', served: 'gpt-own-default' });
  const all = await calls();
  // The topic already on the board was left out of the plan, so that was asked for once more.
  assert.equal(all.length, 5);
  for (const args of all) assert.ok(!args.includes('--model') && !args.join(' ').includes('opencodex') && !args.join(' ').includes('127.0.0.1'), args.join(' '));
});

test('고른 모델이 OpenCodex에만 있으면 기다리게 하지 않고 이유를 알리며, OpenAI 모델은 Codex로 바로 묻는다', async (t) => {
  const { api, board, ask, calls, runBoard } = await mac(t, ['codex']), { flow, nodes } = await board(), path = '/flows/' + flow.id;
  await api(path + '/ops', { ops: [{ op: 'node.update', id: nodes[0].id, set: { kind: 'agent', agent: 'codex', model: 'xai/grok-4.7' } }] });
  const failed = await runBoard(flow.id, ['codex']);
  assert.equal(failed.run.status, 'failed');
  assert.match(failed.steps.find((step) => step.node_id === nodes[0].id)!.error!, /OpenCodex에 연결할 수 없어 xai\/grok-4\.7 모델을/);
  await api('/settings', { mentions: { Codex: { model: 'xai/grok-4.7' } } }, { method: 'PUT' });
  assert.equal((await ask(flow.id, 'Codex')).status, 'offline');
  assert.deepEqual(await calls(), []);
  await api('/settings', { mentions: { Codex: { model: 'gpt-6.3-astra' } } }, { method: 'PUT' });
  assert.equal((await ask(flow.id, 'Codex')).status, 'done');
  const [args] = await calls();
  assert.equal(args[args.indexOf('--model') + 1], 'gpt-6.3-astra');
  assert.ok(!args.join(' ').includes('opencodex'));
});

test('Claude만 있으면 처음부터 Claude가 맡고, 템플릿과 구성안에도 Codex가 남지 않는다', async (t) => {
  const { api, board, ask, calls, runBoard } = await mac(t, ['claude']), { flow, nodes } = await board(), path = '/flows/' + flow.id;
  const settings = await api('/settings');
  assert.deepEqual([settings.worker, settings.assistant.agent, settings.composer.agent], ['claude', 'claude', 'claude']);
  const { steps } = await api(path + '/plan', { action: 'plan', goal: '소개 글' });
  assert.equal(steps[0].agent, 'claude');
  assert.equal((await ask(flow.id, 'Claude')).served, 'claude-own-default');
  assert.equal((await ask(flow.id, 'Codex')).status, 'offline');
  const agents = (await Promise.all(['intake', 'content'].map((id) => api('/flows', { title: '틀', mode: 'concept', starter: id })))).flatMap((made) => made.doc.nodes).map((node: { agent?: string }) => node.agent).filter(Boolean);
  assert.deepEqual([...new Set(agents)], ['claude']);
  await api(path + '/ops', { ops: [{ op: 'node.update', id: nodes[0].id, set: { kind: 'agent', agent: settings.worker } }] });
  assert.equal((await runBoard(flow.id, ['claude'])).run.status, 'completed');
  assert.ok((await calls()).every(([name]) => name === 'claude'));
});

test('내 모델을 Claude로 바꾸면 Codex와 OpenCodex가 있어도 구성과 새 단계가 Claude를 따른다', async (t) => {
  const proxy = await fakeProxy('gpt-6.3-astra', 'gpt-6.1-terra'); t.after(proxy.close);
  const { api, board, calls } = await mac(t, ['codex', 'claude'], proxy.url), { flow } = await board();
  assert.deepEqual((await api('/settings')).composer, { agent: 'codex', model: 'gpt-6.3-astra', effort: 'medium' });
  const settings = await api('/settings', { assistant: { agent: 'claude', model: null } }, { method: 'PUT' });
  assert.deepEqual([settings.worker, settings.composer.agent], ['claude', 'claude']);
  assert.equal((await api('/flows/' + flow.id + '/plan', { action: 'plan', goal: '소개 글' })).steps[0].agent, 'claude');
  assert.ok((await calls()).every(([name]) => name === 'claude'));
});

test('OpenCodex가 없으면 그림도 Codex의 로그인으로 그린다', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'anthill-paint-')); t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'codex');
  await writeFile(path, '#!' + process.execPath + `
const fs=require('node:fs'),args=process.argv.slice(2).join(' ');
if(args.includes('--model')||args.includes('base_url')){console.error('프록시를 불렀습니다');process.exit(1);}
fs.mkdirSync(process.env.CODEX_HOME+'/generated_images');fs.writeFileSync(process.env.CODEX_HOME+'/generated_images/a.png',Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),Buffer.alloc(2000)]));`, { mode: 0o755 });
  assert.equal((await codexPaint(path, async () => undefined)('a boat', '1:1', { timeoutMs: 5000 })).length, 2008);
});

test('처음 켤 때 키를 만들지 않고, 이 Mac 앞의 사람이 한 번 눌러 주인으로 들어온다', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'anthill-door-')), env = { PATH: '/usr/bin:/bin', HOME: home, TMPDIR: tmpdir(), AFLOW_DATA: join(home, 'data'), AFLOW_PORT: '0', AFLOW_OPENCODEX_URL: 'http://127.0.0.1:1/v1' };
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', fileURLToPath(new URL('./main.ts', import.meta.url))], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(async () => { const gone = new Promise((done) => child.once('close', done)); child.kill('SIGTERM'); await gone; await rm(home, { recursive: true, force: true }); });
  const origin = await new Promise<string>((done, fail) => { child.stdout.once('data', (said) => done(String(said).trim())); child.once('close', () => fail(new Error('서버가 켜지지 않았습니다.'))); });
  assert.equal(existsSync(join(home, '.config')), false);
  const list = (headers: Record<string, string>) => fetch(origin + '/api/flows', { headers });
  assert.equal((await list(screenAt(origin))).status, 401);
  const { viewer } = await (await list(await ownerAt(origin))).json() as { viewer: { role: string; desktop: boolean; }; };
  assert.deepEqual([viewer.role, viewer.desktop], ['owner', true]);
});

test('폴더는 프로그램이 아니다', () => { assert.equal(onThisMac(tmpdir()), false); });

test('OpenCodex가 켜져 있는데 답을 못 하면 Codex 로그인으로 몰래 바꾸지 않는다', async (t) => {
  const busy = createServer((_request, response) => { response.statusCode = 503; response.end(); });
  await new Promise<void>((done) => busy.listen(0, '127.0.0.1', done));
  t.after(() => new Promise((done) => busy.close(done)));
  const url = 'http://127.0.0.1:' + (busy.address() as AddressInfo).port + '/v1';
  const { api, board, runBoard, calls } = await mac(t, ['codex'], url), { flow, nodes } = await board();
  await api('/flows/' + flow.id + '/ops', { ops: [{ op: 'node.update', id: nodes[0].id, set: { kind: 'agent', agent: 'codex', model: 'gpt-6.3-astra' } }] });
  await runBoard(flow.id, ['codex']);
  assert.ok((await calls())[0].some((arg) => arg.includes(url)), '고른 길로 물어야 한다');
});

test('Mac 폴더에 연결된 보드는 주인만 지운다', async (t) => {
  const { api, board, dataDir } = await mac(t, []), { flow } = await board(), owner = { 'x-human-token': 'owner' }, folder = join(dataDir, 'work');
  await mkdir(folder);
  await api('/projects', { flow_id: flow.id, path: await realpath(folder), primary: true }, { headers: owner });
  assert.match((await api('/flows/' + flow.id, undefined, { method: 'DELETE', status: 403 })).error, /폴더에 연결된 보드/);
  await api('/flows/' + flow.id, undefined, { method: 'DELETE', headers: owner });
  assert.deepEqual((await api('/flows')).flows, []);
});

test('폴더를 연결한 보드는 단계와 명령이 그 폴더에서 돌고, 폴더가 없어지면 이유를 알린다', async (t) => {
  const { api, board, runBoard, calls, until, dataDir } = await mac(t, ['codex']), { flow, nodes } = await board(), path = '/flows/' + flow.id, owner = { 'x-human-token': 'owner' };
  const folder = join(dataDir, 'work'); await mkdir(folder);
  const real = await realpath(folder);
  await api('/projects', { flow_id: flow.id, path: real, primary: true }, { headers: owner });
  await api(path + '/ops', { ops: [{ op: 'node.update', id: nodes[0].id, set: { kind: 'agent', agent: 'codex' } }] });
  assert.equal((await runBoard(flow.id, ['codex'])).run.status, 'completed');
  const [args] = await calls();
  assert.equal(args[args.indexOf('-C') + 1], real);
  await api(path + '/ops', { ops: [{ op: 'node.update', id: nodes[0].id, set: { kind: 'task', agent: null, run: ['/usr/bin/touch', 'made-here'], effects: 'none' } }] });
  const start = async () => (await api(path + '/runs', {}, { headers: owner })).run as RunDetail;
  const asked = await start(), [approval] = asked.approvals;
  assert.equal((approval.args as { cwd: string }).cwd, real);
  const decide = (run: RunDetail, always_allow: boolean) => api('/runs/' + run.run.id + '/approvals/' + nodes[0].id + '/decide', { decision: 'approved', visit: 1, args_hash: run.approvals[0].args_hash, always_allow }, { headers: owner });
  const ended = (run: RunDetail) => until(async () => { const now = (await api('/runs/' + run.run.id)).run as RunDetail; return !['running', 'waiting'].includes(now.run.status) && now; });
  await decide(asked, true);
  assert.equal((await ended(asked)).run.status, 'completed');
  assert.ok(existsSync(join(folder, 'made-here')));
  // What was allowed for one folder is asked again in another.
  const next = join(dataDir, 'next'); await mkdir(next);
  await api('/projects', { flow_id: flow.id, path: await realpath(next), primary: true }, { headers: owner });
  const again = await start();
  assert.equal(again.approvals[0].status, 'pending');
  await rm(next, { recursive: true });
  await api('/runs/' + again.run.id + '/cancel', {}, { headers: owner });
  assert.match(JSON.stringify(await start()), /연결한 폴더를 찾을 수 없습니다/);
  await api(path + '/ops', { ops: [{ op: 'node.update', id: nodes[0].id, set: { kind: 'agent', agent: 'codex', run: null } }] });
  assert.match(JSON.stringify((await runBoard(flow.id, ['codex'])).steps), /연결한 폴더를 찾을 수 없습니다/);
});

test('AI 프로그램이 없을 때 내부 오류 대신 무엇을 할지 알린다', async (t) => {
  const { api, board, runBoard } = await mac(t, []), { flow, nodes } = await board(), path = '/flows/' + flow.id;
  await api(path + '/ops', { ops: [{ op: 'node.update', id: nodes[0].id, set: { kind: 'agent', agent: 'codex' } }] });
  const failed = await runBoard(flow.id, ['codex']), said = failed.steps.find((step) => step.node_id === nodes[0].id)!.error!;
  assert.match(said, /이 Mac에서 Codex를 찾지 못했습니다/);
  assert.doesNotMatch(said, /ENOENT|spawn/);
  assert.equal(unavailable('codex', said), said, '한 번 바꾼 말은 다시 바꾸지 않는다');
  assert.match(unavailable('claude', 'Error: Not logged in')!, /Claude에 로그인되어 있지 않습니다/);
  for (const other of ['답을 쓰다가 멈췄습니다', 'tokens used\n13,429']) assert.equal(unavailable('codex', other), undefined);
  assert.match(unavailable('codex', 'unexpected status 429 Too Many Requests')!, /사용 한도에 닿았습니다/);
});

test('Codex와 Claude의 자료 폴더를 옮겨 쓰는 Mac에서도 그 폴더를 본다', (t) => {
  const kept = { codex: process.env.CODEX_HOME, claude: process.env.CLAUDE_CONFIG_DIR };
  t.after(() => { for (const [name, value] of [['CODEX_HOME', kept.codex], ['CLAUDE_CONFIG_DIR', kept.claude]] as const) if (value === undefined) delete process.env[name]; else process.env[name] = value; });
  process.env.CODEX_HOME = '/moved/codex'; process.env.CLAUDE_CONFIG_DIR = '/moved/claude';
  assert.deepEqual(programHomes(), { codex: '/moved/codex', claude: '/moved/claude', claudeSettings: '/moved/claude/.claude.json' });
  assert.equal(programHomes('/home').codex, '/home/.codex');
});

test('주소나 자료를 이미 쓰고 있으면 무엇을 할지 알리고 끝난다', async (t) => {
  const { dataDir } = await mac(t, []), other = join(dataDir, 'other'), busy = createServer(() => {});
  await mkdir(other);
  await new Promise<void>((done) => busy.listen(0, '127.0.0.1', done));
  t.after(() => new Promise((done) => busy.close(done)));
  const start = (data: string) => new Promise<{ code: number | null; said: string }>((done) => {
    const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', fileURLToPath(new URL('./main.ts', import.meta.url))],
      { env: { ...process.env, HOME: dataDir, AFLOW_DATA: data, AFLOW_PORT: String((busy.address() as AddressInfo).port), AFLOW_HUMAN_TOKEN: 'owner-key-for-test' }, stdio: ['ignore', 'ignore', 'pipe'] });
    let said = ''; child.stderr.on('data', (part) => { said += part; });
    child.on('close', (code) => done({ code, said }));
  });
  const [port, data] = await Promise.all([start(other), start(dataDir)]);
  assert.deepEqual([port.code, data.code], [1, 1]);
  assert.match(port.said, /주소를 다른 프로그램이 쓰고 있습니다.*AFLOW_PORT/);
  assert.match(data.said, /이미 켜져 있습니다/);
  assert.doesNotMatch(port.said + data.said, /\n\s+at |owner-key/);
});

test('설치 명령이 넣는 폴더를 터미널이 아직 모르는 Mac에서도 Claude Code를 찾는다', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'anthill-path-')), folder = join(home, '.local', 'bin');
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, 'claude'), '#!/bin/sh\ncase "$1" in --version) echo "2.1.358 (Claude Code)";; auth) echo \'{"loggedIn":false}\'; exit 1;; *) echo "No MCP server found"; exit 1;; esac\n', { mode: 0o755 });
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', fileURLToPath(new URL('./main.ts', import.meta.url))],
    { env: { PATH: '/usr/bin:/bin', HOME: home, TMPDIR: tmpdir(), AFLOW_DATA: join(home, 'data'), AFLOW_PORT: '0', AFLOW_HUMAN_TOKEN: 'owner-key-for-test', AFLOW_OPENCODEX_URL: 'http://127.0.0.1:1/v1' }, stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(async () => { const gone = new Promise((done) => child.once('close', done)); child.kill('SIGTERM'); await gone; await rm(home, { recursive: true, force: true }); });
  const origin = await new Promise<string>((done, fail) => { child.stdout.once('data', (said) => done(String(said).trim())); child.once('close', () => fail(new Error('서버가 켜지지 않았습니다.'))); });
  const { claude } = await (await fetch(origin + '/api/connections', { headers: { 'x-human-token': 'owner-key-for-test' } })).json() as { claude: object };
  assert.deepEqual(claude, { installed: true, version: '2.1.358', signedIn: false, tools: 'none', skill: 'none' });
});

test('서브마린은 처음부터 있고 AFLOW_SUBMARINE=0이면 없다', async (t) => {
  for (const [value, there] of [[undefined, true], ['0', false]] as const) {
    const home = await mkdtemp(join(tmpdir(), 'anthill-submarine-')), key = { 'x-human-token': 'owner-key-for-test', 'content-type': 'application/json' };
    const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', fileURLToPath(new URL('./main.ts', import.meta.url))],
      { env: { PATH: '/usr/bin:/bin', HOME: home, TMPDIR: tmpdir(), AFLOW_DATA: join(home, 'data'), AFLOW_PORT: '0', AFLOW_HUMAN_TOKEN: 'owner-key-for-test', AFLOW_OPENCODEX_URL: 'http://127.0.0.1:1/v1', ...(value && { AFLOW_SUBMARINE: value }) }, stdio: ['ignore', 'pipe', 'inherit'] });
    t.after(async () => { if (child.exitCode === null) { const gone = new Promise((done) => child.once('close', done)); child.kill('SIGTERM'); await gone; } await rm(home, { recursive: true, force: true }); });
    const origin = await new Promise<string>((done, fail) => { child.stdout.once('data', (said) => done(String(said).trim())); child.once('close', () => fail(new Error('서버가 켜지지 않았습니다.'))); });
    const made = await (await fetch(origin + '/api/flows', { method: 'POST', headers: key, body: JSON.stringify({ title: '빈 보드', mode: 'concept' }) })).json() as { doc: { flow: { id: string } } };
    const asked = await fetch(origin + '/api/flows/' + made.doc.flow.id + '/submarine', { headers: key });
    assert.equal(asked.status, there ? 200 : 404);
    if (there) { const { available, talk } = await asked.json() as { available: boolean; talk?: { vendor: string } }; assert.deepEqual([available, talk?.vendor], [true, 'Anthropic']); }
  }
});
