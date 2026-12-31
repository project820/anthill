import { confirmedFetch, fakeTouch } from './confirm.fixture.ts';
import { fakeProxy } from './seed.fixture.ts';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createRoomModel, type RoomPrompt } from './room-model.ts';

const proxyUrl = 'http://127.0.0.1:1/v1';
const signal = new AbortController().signal;
const prompt = {
  title: '협업 보드',
  target: '검토 노드',
  history: [{ author: '가상 편집자', body: '배경 정보', token: 'hidden-member-credential' }],
  question: '검토 방향을 알려 주세요.',
  token: 'hidden-room-credential',
} satisfies RoomPrompt & { token: string; history: { author: string; body: string; token: string }[] };

async function fixture(t: TestContext) {
  const sandbox = resolve(import.meta.dirname, '../../../.sandbox');
  await mkdir(sandbox, { recursive: true });
  const folder = await mkdtemp(join(sandbox, 'room-model-'));
  const originalTemp = process.env.TMPDIR;
  process.env.TMPDIR = folder;
  t.after(async () => {
    if (originalTemp === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = originalTemp;
    await rm(folder, { recursive: true, force: true });
  });

  const executable = join(folder, 'mock-agent.cjs');
  const calls = join(folder, 'calls');
  await writeFile(executable, `#!${process.execPath}
const assert = require('node:assert/strict');
const fs = require('node:fs');
const args = process.argv.slice(2);
const has = (flag) => args.includes(flag);
const value = (flag) => args[args.indexOf(flag) + 1];
const codex = args[0] === 'exec';
const agent = codex ? 'Codex' : 'Claude';
assert.deepEqual(fs.readdirSync(process.cwd()), []);
if (codex) {
  assert.ok(has('--ephemeral') && has('mcp_servers={}') && has('web_search="disabled"'));
  for (const tool of ['shell_tool', 'unified_exec', 'browser_use', 'multi_agent']) assert.ok(has(tool));
  assert.equal(value('--sandbox'), 'read-only');
  assert.ok(has('model_provider="opencodex"'));
  assert.equal(value('--model'), 'gpt-6.1-terra');
  assert.ok(args.some(arg => /^model_providers\\.opencodex\\.base_url="http:\\/\\/127\\.0\\.0\\.1:\\d+\\/v1"$/.test(arg)));
} else {
  assert.equal(value('--tools'), '');
  assert.equal(value('--mcp-config'), '{"mcpServers":{}}');
  assert.ok(has('--strict-mcp-config') && has('--no-session-persistence'));
}
const raw = fs.readFileSync(0, 'utf8');
const data = JSON.parse(raw.split('대화 데이터(JSON):\\n')[1].split('\\n\\n출력 스키마:')[0]);
assert.equal(data.title, '협업 보드');
assert.equal(data.target, '검토 노드');
assert.deepEqual(data.history, [{ author: data.question === '@Codex 질문' ? '가상편집자' : '가상 편집자', body: '배경 정보' }]);
assert.ok(!raw.includes('credential') && !args.some(arg => arg.includes(data.question)));
fs.appendFileSync(${JSON.stringify(calls)}, agent + '\\n');

if (data.question === '미연결') {
  process.stderr.write('Error: connect ECONNREFUSED 가상 비밀');
  process.exit(1);
}
if (data.question === '프록시 미연결') {
  process.stderr.write('ERROR: stream disconnected before completion: error sending request for url (가상 비밀)');
  process.exit(1);
}
if (data.question === '인증 실패') {
  process.stderr.write('Not logged in · Please run /login 가상 비밀');
  process.exit(1);
}
if (data.question === '실행 실패') {
  process.stderr.write('내부 오류 · 가상 비밀');
  process.exit(1);
}
if (data.question === '느린 응답') {
  setTimeout(() => {}, 60_000);
  return;
}
const output = { reply: '  ' + agent + ' 검토 답변\\n', summary: '', questions: [], ops_json: '[]' };
if (data.question === '편집 연산') output.ops_json = '[{"op":"node.delete","id":"n1"}]';
if (data.question === '잘못된 연산 형식') output.ops_json = 'not json';
if (data.question === '후속 질문 구조') output.questions = [{ id:'q', text:'다시 부르기', options:[], node_id:null }];
if (data.question === '빈 답변') output.reply = '  ';
const reply = data.question === '잘못된 출력' ? '비정형 원문 ECONNREFUSED' : JSON.stringify(output);
if (codex) fs.writeFileSync(value('-o'), reply);
else console.log(JSON.stringify({ structured_output: data.question === '잘못된 출력' ? reply : output }));
`, { mode: 0o700 });

  const executables = { codex: executable, claude: executable };
  async function invoked() {
    return (await readFile(calls, 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
      return '';
    })).trim().split('\n').filter(Boolean);
  }
  return { folder, executables, invoked };
}

test('두 에이전트를 각각 한 번 실행하고 도구 권한 없이 답변 본문만 돌려준다', async (t) => {
  const { executables, invoked } = await fixture(t);
  const run = createRoomModel({ proxyUrl, executables, timeoutMs: 3_000 });
  for (const agent of ['Codex', 'Claude'] as const) {
    assert.deepEqual(await run(agent, prompt, signal), { status: 'done', answer: agent + ' 검토 답변' });
  }
  assert.deepEqual(await invoked(), ['Codex', 'Claude']);
});

test('연결이 없을 때 기본 공급자로 우회하지 않는다', async (t) => {
  const { folder, executables, invoked } = await fixture(t);
  const unconfigured = createRoomModel({ proxyUrl });
  assert.deepEqual(await unconfigured('Claude', prompt, signal), { status: 'offline' });
  for (const url of ['http://example.test/v1', 'http://user:secret@127.0.0.1:1/v1', 'http://127.0.0.1:1/v1?k=secret']) {
    const invalid = createRoomModel({ proxyUrl: url, executables });
    assert.deepEqual(await invalid('Codex', prompt, signal), { status: 'offline' });
  }
  const missing = createRoomModel({ proxyUrl, executables: { codex: join(folder, 'missing-agent') } });
  assert.deepEqual(await missing('Codex', prompt, signal), { status: 'offline' });
  assert.deepEqual(await invoked(), []);
});

test('미연결과 실행·응답 실패를 구분하고 오류 원문을 반환하지 않는다', async (t) => {
  const { executables, invoked } = await fixture(t);
  const run = createRoomModel({ proxyUrl, executables, timeoutMs: 3_000 });
  assert.deepEqual(await run('Codex', { ...prompt, question: '미연결' }, signal), { status: 'offline' });
  assert.deepEqual(await run('Codex', { ...prompt, question: '프록시 미연결' }, signal), { status: 'offline' });
  assert.deepEqual(await run('Claude', { ...prompt, question: '인증 실패' }, signal), { status: 'offline' });
  for (const question of ['실행 실패', '잘못된 출력', '빈 답변', '편집 연산', '잘못된 연산 형식', '후속 질문 구조']) {
    assert.deepEqual(await run('Claude', { ...prompt, question }, signal), { status: 'failed' }, question);
  }
  assert.deepEqual(await invoked(), ['Codex', 'Codex', 'Claude', 'Claude', 'Claude', 'Claude', 'Claude', 'Claude', 'Claude']);
});

test('이미 취소된 호출은 건너뛰고 한 번 시작한 호출은 취소할 수 있다', async (t) => {
  const { executables, invoked } = await fixture(t);
  const run = createRoomModel({ proxyUrl, executables, timeoutMs: 3_000 });
  assert.deepEqual(await run('Claude', prompt, AbortSignal.abort()), { status: 'failed' });
  assert.deepEqual(await invoked(), []);

  const controller = new AbortController();
  const response = run('Claude', { ...prompt, question: '느린 응답' }, controller.signal);
  for (let count = 0; count < 100 && !(await invoked()).length; count++) await delay(10);
  assert.deepEqual(await invoked(), ['Claude']);
  controller.abort();
  assert.deepEqual(await response, { status: 'failed' });
  assert.deepEqual(await invoked(), ['Claude']);
});

test('실행 제한에 걸린 응답은 실패로 끝낸다', async (t) => {
  const { executables, invoked } = await fixture(t);
  const run = createRoomModel({ proxyUrl, executables, timeoutMs: 500 });
  assert.deepEqual(await run('Claude', { ...prompt, question: '느린 응답' }, signal), { status: 'failed' });
  assert.deepEqual(await invoked(), ['Claude']);
});

test('주석의 명시 요청이 서버와 기존 어댑터를 거쳐 같은 주석에 모의 답변을 남긴다',async t=>{
  const {createApp}=await import('./app.ts');
  const {folder,executables,invoked}=await fixture(t);
  const proxy=await fakeProxy('gpt-6.1-terra');t.after(proxy.close);
  const dataDir=join(folder,'db');
  const app=createApp({ touch: fakeTouch,listModels:async()=>[],dataDir,activityHome:folder,cwd:folder,projectDir:folder,executables,
    openCodexUrl:proxy.url,humanToken:'fixture',assistantTimeoutMs:3000});
  try{
    const base=await app.listen(0,'127.0.0.1');
    const api=async(path:string,body?:object,key='fixture')=>{
      const result=await confirmedFetch(base+'/api'+path,{method:body?'POST':'GET',body:JSON.stringify(body),
        headers:{'x-human-token':key,'content-type':'application/json'}});
      assert.equal(result.status,200);
      return await result.json() as any;
    };
    const doc=(await api('/flows',{title:'협업 보드',mode:'concept'})).doc;
    const path='/flows/'+doc.flow.id;
    await api(path+'/ops',{ops:[{op:'node.update',id:doc.nodes[0].id,set:{title:'검토 노드'}}]});
    await api(path+'/room',{});
    const {token}=await api(path+'/room/members',{name:'가상편집자'});
    const {thread}=await api(path+'/threads',{target_type:'node',target_id:doc.nodes[0].id,body:'배경 정보'},token);
    const {thread:updated}=await api('/threads/'+thread.id+'/messages',{body:'@Codex 질문'},token);
    assert.deepEqual(await invoked(),[]);
    await api(path+'/room/ask',{threadId:thread.id,messageId:updated.messages[1].id,agent:'Codex'});
    const read=async()=>(await api(path+'/threads',undefined,token)).threads[0].messages[1].request;
    let result=await read();
    for(let i=0;i<150 && result.status==='pending';i++){await delay(20);result=await read();}
    assert.deepEqual(result,{agent:'Codex',model:'gpt-6.1-terra',effort:null,status:'done',answer:'Codex 검토 답변'});
    assert.deepEqual(await invoked(),['Codex']);
    assert.equal((await api(path)).doc.flow.rev,1);
  }finally{await app.close();}
});
