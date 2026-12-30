import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';
import type { StepPacket } from '@aflow/core';
import { createAdapter, createAssistantAdapter, lastObject, runBrain } from './adapters/index.ts';
import { createApp } from './app.ts';
import { cliModels, readCodexModels, readGrokModels } from './cli-models.ts';
import { askOpenCodex, modelCatalog, unavailable } from './models.ts';
import { fakeProxy, seed } from './seed.fixture.ts';
import { sampleContactFlow } from '../../core/src/sample.fixture.ts';

type Call = { args: string[]; home: string; grok: string; prompt: string; config: string; login: string };
/** Stands in for a command. The body is what it does; every start is written down. */
async function program(t: TestContext, body: string) {
  const folder = await mkdtemp(join(tmpdir(), 'anthill-cli-')), path = join(folder, 'program'), log = join(folder, 'calls');
  t.after(() => rm(folder, { recursive: true, force: true }));
  const read = (name: string) => '(()=>{try{return fs.readFileSync(' + name + ',"utf8")}catch{return ""}})()';
  await writeFile(path, '#!' + process.execPath + '\nconst fs=require("node:fs"),args=process.argv.slice(2),flag=(n)=>args.includes(n)?args[args.indexOf(n)+1]:undefined,home=process.env.GROK_HOME??process.env.CODEX_HOME;' +
    'const prompt=' + read('flag("--prompt-file")') + ',before=' + read(JSON.stringify(log)) + '.split("\\n").filter(Boolean).length;' +
    'fs.appendFileSync(' + JSON.stringify(log) + ',JSON.stringify({args,home:process.env.HOME,grok:home,prompt,config:' + read('home+"/config.toml"') + ',login:' + read('home+"/auth.json"') + '})+"\\n");' +
    'const say=(result,more={})=>console.log(JSON.stringify({type:"result",subtype:"success",is_error:false,result:typeof result==="string"?result:JSON.stringify(result),modelUsage:{"grok-own":{outputTokens:3}},...more}));' + body, { mode: 0o755 });
  return { path, folder, calls: async (): Promise<Call[]> => (await readFile(log, 'utf8').catch(() => '')).split('\n').filter(Boolean).map((line) => JSON.parse(line)) };
}
/** Keeps the login of whoever runs the tests out of them. */
async function own(t: TestContext) {
  const folder = await mkdtemp(join(tmpdir(), 'anthill-own-')), before = { GROK_HOME: process.env.GROK_HOME, CODEX_HOME: process.env.CODEX_HOME };
  for (const name of ['GROK_HOME', 'CODEX_HOME'] as const) { process.env[name] = join(folder, name); await mkdir(process.env[name]!); await writeFile(join(process.env[name]!, 'auth.json'), 'login of ' + name); await writeFile(join(process.env[name]!, 'config.toml'), 'model = "a-proxy/model"'); }
  t.after(async () => { for (const [name, value] of Object.entries(before)) if (value === undefined) delete process.env[name]; else process.env[name] = value; await rm(folder, { recursive: true, force: true }); });
  return folder;
}
const packet = (more: Partial<StepPacket> = {}) => ({ title: '정리', instructions: '정리한다', inputs: {}, skills: [], tools_allow: ['Read'], tools_deny: [], output_schema: null, kind: 'agent', ...more }) as unknown as StepPacket;
const flagOf = (args: string[], name: string) => args[args.indexOf(name) + 1];
const shut = (args: string[]) => args[args.indexOf('--tools') + 1] === 'read_file' && args[args.indexOf('--disallowed-tools') + 1] === 'read_file,search_tool,use_tool' && args.includes('--disable-web-search');

test('모델 목록은 각 CLI가 메뉴에 내놓는 것만, 기본 모델부터 읽는다', () => {
  const codex = JSON.stringify({ models: [{ slug: 'gpt-b', display_name: 'B', visibility: 'list', priority: 2 }, { slug: 'gpt-hidden', visibility: 'hide', priority: 0 }, { slug: 'gpt-a', visibility: 'list', priority: 1 }, { slug: '--danger', visibility: 'list' }] });
  assert.deepEqual(readCodexModels(codex), [{ id: 'gpt-a', label: 'gpt-a' }, { id: 'gpt-b', label: 'B' }]);
  assert.deepEqual(readGrokModels('You are logged in.\n\nDefault model: grok-4.7\n\nAvailable models:\n  - grok-4.6\n  * grok-4.7 (default)\n  - --danger\n').map(({ id }) => id), ['grok-4.7', 'grok-4.6']);
  assert.deepEqual(readGrokModels('Not signed in.'), []);
});

test('목록을 물을 때 로그인만 빌려 주고, 프록시를 가리키는 개인 설정은 넘기지 않는다', async (t) => {
  await own(t);
  const codex = await program(t, 'if(args.join(" ")!=="debug models")process.exit(2);console.log(JSON.stringify({models:[{slug:"gpt-own",visibility:"list"}]}));');
  const grok = await program(t, 'if(args[0]!=="models")process.exit(2);console.log("  * grok-own (default)");');
  const list = cliModels({ codex: codex.path, grok: grok.path });
  assert.deepEqual([(await list('codex'))[0].id, (await list('grok'))[0].id], ['gpt-own', 'grok-own']);
  const [asked] = await codex.calls(), [other] = await grok.calls();
  assert.deepEqual([asked.login, asked.config, other.login], ['login of CODEX_HOME', '', 'login of GROK_HOME']);
  assert.doesNotMatch(other.config, /a-proxy/);
  const old = await program(t, 'process.exit(2)');
  assert.deepEqual(await cliModels({ codex: old.path })('codex'), []);
});

test('답만 받는 Grok에는 도구를 하나도 주지 않고, 개인 규칙과 폴더를 보이지 않는다', async (t) => {
  await own(t);
  const grok = await program(t, 'say("",{structured_output:{reply:"답",summary:"",questions:[],ops_json:"[]"}});');
  const result = await createAssistantAdapter('grok', grok.path, { model: 'grok-4.7', effort: 'high' })('비밀 질문', { timeoutMs: 5000 });
  assert.deepEqual([result.output?.reply, result.served], ['답', 'grok-own']);
  const [{ args, home, grok: folder, prompt, config }] = await grok.calls();
  assert.ok(shut(args), args.join(' '));
  assert.ok(args.includes('--json-schema') && args.includes('--no-memory') && args.includes('--no-subagents'));
  assert.deepEqual([args[args.indexOf('--model') + 1], args[args.indexOf('--reasoning-effort') + 1]], ['grok-4.7', 'high']);
  assert.ok(prompt.startsWith('비밀 질문') && !args.join(' ').includes('비밀 질문'), '질문은 프로세스 목록에 드러나지 않는다');
  assert.ok(home !== process.env.HOME && folder !== process.env.GROK_HOME);
  assert.match(config, /\[compat\.claude\]\nagents = false[^[]*rules = false/);
});

test('Grok 단계는 읽는 도구만 쓰고, 형식이 어긋나면 도구 없이 형식만 고쳐 받는다', async (t) => {
  await own(t);
  const grok = await program(t, 'if(flag("--json-schema"))say("",{structured_output:{answer:"옮긴 답",blocked:""}});else say(prompt.includes("바로")?"먼저 읽겠습니다.\\n{\\"answer\\":\\"읽는 중\\"}\\n{\\"answer\\":\\"끝난 답\\",\\"blocked\\":\\"\\"}":"형식 없이 쓴 답");');
  const run = createAdapter('grok', grok.path);
  assert.deepEqual((await run(packet({ instructions: '바로' }), { cwd: grok.folder, timeoutMs: 5000 })).output, { answer: '끝난 답' });
  assert.equal((await grok.calls()).length, 1);
  const seen: string[] = [];
  assert.deepEqual((await run(packet({ model: 'grok-4.6' }), { cwd: grok.folder, timeoutMs: 5000, onDoing: ({ phase }) => seen.push(phase) })).output, { answer: '옮긴 답' });
  const [first, , again] = await grok.calls();
  assert.equal(first.args[first.args.indexOf('--tools') + 1], 'read_file,grep,list_dir');
  assert.ok(first.args.includes('dontAsk') && first.args.includes('--disable-web-search') && !first.args.includes('--json-schema') && !first.args.includes('--always-approve'));
  assert.ok(shut(again.args) && again.prompt.includes('형식 없이 쓴 답') && again.args[again.args.indexOf('--model') + 1] === 'grok-4.6');
  await run(packet({ instructions: '바로', tools_deny: ['Read', 'Grep', 'Glob'] }), { cwd: grok.folder, timeoutMs: 5000 });
  assert.ok(shut((await grok.calls()).at(-1)!.args), '막은 도구가 전부면 하나도 주지 않는다');
  await run(packet({ instructions: '바로', tools_deny: ['read_file', 'grep'] }), { cwd: grok.folder, timeoutMs: 5000 });
  assert.equal(flagOf((await grok.calls()).at(-1)!.args, '--tools'), 'list_dir', 'Grok의 이름으로 막아도 막힌다');
  await run(packet({ instructions: '바로', tools_allow: ['WebSearch'], tools_deny: ['web_search'] }), { cwd: grok.folder, timeoutMs: 5000 });
  assert.ok(shut((await grok.calls()).at(-1)!.args));
});

test('웹을 찾는 Grok 단계는 이 Mac을 읽지 못하고, 첨부한 그림은 어느 단계에나 함께 보여 준다', async (t) => {
  await own(t);
  const grok = await program(t, 'say({answer:"답",blocked:""});'), run = createAdapter('grok', grok.path);
  const bytes = Buffer.concat([Buffer.from([0x89]), Buffer.from('PNG 그림')]);
  await writeFile(join(grok.folder, 'p.png'), bytes);
  const files = [{ id: 'a', name: '사진.png', from: '입력', reads: 'picture', pictures: [join(grok.folder, 'p.png')] }] as unknown as StepPacket['files'];
  await run(packet({ tools_allow: ['WebSearch'] }), { cwd: grok.folder, timeoutMs: 5000 });
  assert.deepEqual((await run(packet({ tools_allow: ['WebSearch'], files }), { cwd: grok.folder, timeoutMs: 5000 })).output, { answer: '답' });
  await run(packet({ files }), { cwd: grok.folder, timeoutMs: 5000 });
  const [plain, web, here] = await grok.calls();
  for (const { args } of [plain, web]) { assert.equal(flagOf(args, '--tools'), 'web_search'); assert.ok(!args.includes('--disable-web-search')); }
  assert.ok(flagOf(here.args, '--tools').includes('read_file'));
  for (const { prompt, args } of [web, here]) {
    assert.match(flagOf(args, '--prompt-file'), /\.json$/, 'Grok은 .json 파일만 그림 묶음으로 읽는다');
    const [picture, words] = JSON.parse(prompt);
    assert.deepEqual(picture, { type: 'image', mimeType: 'image/png', data: bytes.toString('base64') });
    assert.ok(words.type === 'text' && words.text.includes('정리한다'));
  }
  const loose = await program(t, 'if(flag("--json-schema"))say("",{structured_output:{answer:"옮긴 답",blocked:""}});else say("형식 없이 쓴 답");');
  assert.deepEqual((await createAdapter('grok', loose.path)(packet({ files }), { cwd: grok.folder, timeoutMs: 5000 })).output, { answer: '옮긴 답' });
  const again = (await loose.calls())[1];
  assert.ok(flagOf(again.args, '--prompt-file').endsWith('.txt') && again.prompt.startsWith('아래 글은'), '형식만 고칠 때는 글만 보낸다');
});

test('Grok 모델이 받지 않는 깊이는 그 모델의 가장 깊은 단계로 바꿔 한 번만 다시 묻는다', async (t) => {
  await own(t);
  const grok = await program(t, 'if(flag("--reasoning-effort")!=="high"){console.log(JSON.stringify({type:"error",message:"--effort/--reasoning-effort: unknown effort level \'xhigh\'; use one of: high, medium, low"}));process.exit(1);}say("",{structured_output:{a:"답"}});');
  const { output, error } = await runBrain('grok', '질문', { type: 'object', required: ['a'], properties: { a: { type: 'string' } } }, { executable: grok.path, timeoutMs: 5000, request: { model: 'grok-4.5', effort: 'xhigh' } });
  assert.deepEqual([output, error, (await grok.calls()).length], [{ a: '답' }, undefined, 2]);
  const step = await program(t, 'if(flag("--reasoning-effort")==="max"){console.log(JSON.stringify({type:"error",message:"unknown effort level \'max\'; use one of: high, low"}));process.exit(1);}say({answer:"답",blocked:""});');
  assert.deepEqual((await createAdapter('grok', step.path)(packet({ effort: 'max' }), { cwd: step.folder, timeoutMs: 5000, onDoing() {} })).output, { answer: '답' });
});

test('Grok이 답하지 못한 이유를 설정 경고와 섞지 않고 우리말로 알린다', async (t) => {
  await own(t);
  const why = async (body: string) => (await runBrain('grok', '질문', { type: 'object', required: [], properties: {} }, { executable: (await program(t, 'console.error("warning: Deny rule 401 is not enforced");' + body)).path, timeoutMs: 5000, request: {} })).error;
  assert.equal(await why('console.log(JSON.stringify({type:"error",message:"Not signed in. To authenticate without a browser, run: grok login"}));process.exit(1);'), 'Grok에 로그인되어 있지 않습니다. 터미널에서 로그인한 뒤 다시 시도하세요.');
  assert.equal(await why('console.log(JSON.stringify({type:"error",message:"Couldn\'t set model: unknown model id"}));process.exit(1);'), 'Grok에서 고른 모델을 쓸 수 없습니다. 다른 모델을 고르세요.');
  assert.equal(await why('say("",{is_error:true,subtype:"error_during_execution",errors:["rate limit reached"]});'), 'Grok 사용 한도에 닿았습니다. 잠시 뒤에 다시 시도하거나 다른 모델을 고르세요.');
  assert.equal((await runBrain('grok', '질문', { type: 'object' }, { executable: '/없는/grok', timeoutMs: 5000, request: {} })).error, '이 Mac에서 Grok을 찾지 못했습니다. 설치되어 있는지 확인하세요.');
  assert.equal(unavailable('grok', 'Grok 사용 한도에 닿았습니다.'), 'Grok 사용 한도에 닿았습니다.');
});

test('글에서 마지막 JSON만 답으로 읽는다', () => {
  assert.deepEqual(lastObject('{"a":1} 다음 {"a":{"b":"}{"}}'), { a: { b: '}{' } });
  assert.deepEqual(lastObject('여는 { 괄호 뒤 {"a":"\\"}"} 끝 {'), { a: '"}' });
  assert.equal(lastObject('없음'), undefined);
});

test('OpenCodex가 켜져 있어도 고르기 전에는 거치지 않고, 고르면 그 목록과 길을 쓴다', async (t) => {
  await own(t);
  const proxy = await fakeProxy('gpt-6.1-terra', 'xai/grok-4.7'), dataDir = await mkdtemp(join(tmpdir(), 'anthill-way-')), before = process.env.AFLOW_OPENCODEX_URL;
  const codex = await program(t, 'if(args[0]==="debug"){console.log(JSON.stringify({models:[{slug:"gpt-6.1-terra",visibility:"list"},{slug:"gpt-6-luna",visibility:"list"}]}));return;}fs.writeFileSync(flag("-o"),JSON.stringify({goal:"다듬은 부탁",asks:[]}));');
  delete process.env.AFLOW_OPENCODEX_URL;
  const open = (openCodexUrl?: string) => createApp({ dataDir, humanToken: 'owner', activityHome: dataDir, projectDir: dataDir, cwd: dataDir, openCodexUrl, executables: { codex: codex.path, claude: '/없음', grok: '/없음' } });
  let app = open(), origin = await app.listen(0);
  t.after(async () => { await app.close(); await proxy.close(); if (before !== undefined) process.env.AFLOW_OPENCODEX_URL = before; await rm(dataDir, { recursive: true, force: true }); });
  const api = async (path: string, body?: object, method = body ? 'POST' : 'GET', status = 200) => { const response = await fetch(origin + '/api' + path, { method, headers: { 'x-human-token': 'owner' }, body: JSON.stringify(body) }); assert.equal(response.status, status, path); return await response.json() as any; };
  const { harnesses, gateway } = await api('/models');
  assert.deepEqual([gateway, harnesses.codex.source, harnesses.codex.models.map((m: { id: string }) => m.id)], ['cli', 'cli', ['gpt-6.1-terra', 'gpt-6-luna']]);
  // An address given to the server counts until somebody chooses. After that the choice stands.
  await app.close(); app = open(proxy.url); origin = await app.listen(0);
  assert.equal((await api('/settings')).gateway, 'opencodex');
  await api('/settings', { gateway: 'cli' }, 'PUT');
  await app.close(); app = open(proxy.url); origin = await app.listen(0);
  const { flow } = (await api('/flows', { title: '길', mode: 'concept', starter: 'topic' })).doc, polish = async () => { await api('/flows/' + flow.id + '/plan', { action: 'polish', goal: '소개' }); return (await codex.calls()).at(-1)!.args.join(' '); };
  await api('/settings', { composer: { agent: 'codex', model: 'gpt-6.1-terra' } }, 'PUT');
  assert.equal((await api('/settings')).gateway, 'cli');
  assert.doesNotMatch(await polish(), /opencodex|127\.0\.0\.1/);
  await api('/settings', { gateway: 'proxy' }, 'PUT', 400);
  const chosen = await api('/settings', { gateway: 'opencodex' }, 'PUT');
  assert.deepEqual([chosen.gateway, chosen.composer.model], ['opencodex', 'gpt-6.1-terra']);
  assert.deepEqual((await api('/models')).harnesses.codex.models.map((m: { id: string }) => m.id), ['gpt-6.1-terra', 'xai/grok-4.7']);
  assert.ok((await polish()).includes(proxy.url));
});

test('예전 보드에 OpenCodex 모델이 있으면 쓰던 연결을 그대로 잇고, 없으면 CLI로 시작한다', async (t) => {
  const before = process.env.AFLOW_OPENCODEX_URL;
  delete process.env.AFLOW_OPENCODEX_URL;
  t.after(() => { if (before !== undefined) process.env.AFLOW_OPENCODEX_URL = before; });
  for (const [model, way] of [['xai/grok-4.7', 'opencodex'], ['gpt-6.3-astra--fast', 'opencodex'], ['gpt-6.3-astra', 'cli']]) {
    const dataDir = await mkdtemp(join(tmpdir(), 'anthill-old-')), doc = sampleContactFlow();
    doc.nodes = doc.nodes.map((node, i) => i === 1 ? { ...node, agent: 'codex', model } : node);
    seed(dataDir, doc);
    const app = createApp({ dataDir, humanToken: 'owner', activityHome: dataDir, projectDir: dataDir, cwd: dataDir, listModels: async () => [], executables: { codex: '/없음', claude: '/없음', grok: '/없음' } });
    try { assert.equal((await (await fetch(await app.listen(0) + '/api/settings', { headers: { 'x-human-token': 'owner' } })).json() as any).gateway, way, model); }
    finally { await app.close(); await rm(dataDir, { recursive: true, force: true }); }
  }
});

test('실행 중에 갱신된 로그인은 이어서 두 번 바뀌어도, 나란히 바뀌어도 원래 자리에 남는다', async (t) => {
  await own(t);
  const auth = join(process.env.GROK_HOME!, 'auth.json');
  const grok = await program(t, 'const f=home+"/auth.json";const n=fs.readFileSync(f,"utf8");fs.rmSync(f);fs.writeFileSync(f,n+"+");if(flag("--json-schema"))say("",{structured_output:{answer:"답",blocked:""}});else say("글");');
  await createAdapter('grok', grok.path)(packet(), { cwd: grok.folder, timeoutMs: 5000 });
  assert.equal(await readFile(auth, 'utf8'), 'login of GROK_HOME++');
  await Promise.all([1, 2, 3].map(() => createAdapter('grok', grok.path)(packet(), { cwd: grok.folder, timeoutMs: 5000 })));
  assert.match(await readFile(auth, 'utf8'), /^login of GROK_HOME\+{3,4}$/);
});

test('OpenCodex가 이상하게 답하면 없는 것으로 보지 않고, 늦은 목록은 새 선택을 덮지 않는다', async (t) => {
  let answer: (response: import('node:http').ServerResponse) => void = (response) => response.end('not json');
  const server = createServer((_request, response) => answer(response)); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/v1';
  assert.deepEqual(await askOpenCodex(url), { here: true });
  answer = (response) => { response.writeHead(302, { location: '/elsewhere' }); response.end(); };
  assert.deepEqual(await askOpenCodex(url), { here: true });
  answer = (response) => response.end(JSON.stringify({ data: [{ id: 'xai/grok-4.7' }] }));
  let way: 'cli' | 'opencodex' = 'cli', done = (_: { id: string; label: string }[]) => {};
  const catalog = modelCatalog(url, Date.now, { gateway: () => way, list: () => new Promise((resolve) => { done = resolve; }) }), late = catalog.ready();
  await new Promise((resolve) => setImmediate(resolve));
  way = 'opencodex'; await catalog.ready();
  done([{ id: 'gpt-own', label: '' }]); await late;
  assert.deepEqual([catalog.here, catalog.codex?.map(({ id }) => id)], [true, ['xai/grok-4.7']]);
  await new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); });
  assert.deepEqual(await askOpenCodex(url), { here: false });
});

test('Grok이 표 언어를 빠뜨리면 한 번 더 확인하고, 그래도 없으면 부탁한 언어로 본다', async t => {
  await own(t);
  const raw = { blocked: '', title: 'Coût', about: '', columns: [{ name: 'Article', unit: '' }, { name: 'Prix', unit: 'EUR' }],
    rows: [['A', '1,234'], ['B', '2']], chart: { kind: 'pie', label: 0, values: [1] }, sources: [] };
  const step = packet({ locale: 'en', instructions: 'Write a French table.', makes: { kind: 'table' } });
  for (const repair of [false, true]) {
    const grok = await program(t, 'const raw=' + JSON.stringify(raw) + ';if(flag("--json-schema")&&' + repair + ')raw.locale="fr";say(raw);');
    const result = await createAdapter('grok', grok.path)(step, { cwd: grok.folder, timeoutMs: 5000 });
    assert.equal((await grok.calls()).length, 2);
    assert.equal(result.error, undefined);
    const { made } = result.output as { made: { locale: string; rows: string[][] } };
    assert.equal(made.locale, repair ? 'fr' : 'en');
    assert.deepEqual(made.rows, raw.rows);
  }
});
