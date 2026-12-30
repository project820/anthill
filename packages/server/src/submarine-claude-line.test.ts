import assert from 'node:assert/strict';
import { once } from 'node:events';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as tick } from 'node:timers/promises';
import test, { type TestContext } from 'node:test';
import { anthropic, claude, ended, MODEL, real, said, type Asked, type Reply } from './submarine-claude.fixture.ts';
import { ClaudeLine, type ClaudeOptions } from './submarine-claude-line.ts';
import { openTools } from './submarine-claude-tools.ts';
import type { LunaError, ModelProfile } from './submarine-luna.ts';
import type { LineEvents, ToolAnswer } from './submarine-talk-line.ts';
import { TOOLS } from './submarine-talk-words.ts';

const profile: ModelProfile = { model: 'anthropic/' + MODEL, effort: 'low', timeoutMs: 45_000 };
const RULES = '너는 시험용 서브마린이다.', CALLED = TOOLS.map(({ name }) => 'mcp__board__' + name).sort();

/** A real Claude Code that knows no login and only reaches a stand-in for Anthropic on this Mac. */
async function fixture(t: TestContext, { key = 'synthetic-key' }: { key?: string } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'aflow-claude-test-')), configDir = join(home, 'login'), asked: Asked[] = [], heard: string[] = [], over: (LunaError | undefined)[] = [], lines: ClaudeLine[] = [], used: [string, unknown][] = [];
  let answer: (reply: Reply, asked: Asked) => unknown = (reply) => reply.begin().say('네, ', '들었', '어요.').end(), tool: LineEvents['tool'] = () => ({ ok: true, text: '됐다.' }), open: () => boolean = () => true, compacted = 0;
  const { url } = await anthropic(t, asked, (reply, one) => answer(reply, one)), ending = new AbortController();
  const events: LineEvents = {
    open: () => open(), delta: (text, item) => { heard.push('글:' + item + ':' + text); }, compacted: () => { compacted += 1; },
    tool: (name, given) => { heard.push('도구:' + name); used.push([name, given]); return tool(name, given); }, over: (error) => { heard.push('끝'); over.push(error); },
  };
  t.after(async () => {
    await Promise.all(lines.map((line) => line.close()));
    // Whatever a test is about, nothing else is ever asked, and never with another tool.
    for (const { url: at, body } of asked) { assert.match(at, /^POST \/v1\/messages(\?|$)/); assert.equal(body.model, MODEL); assert.deepEqual(body.tools.map(({ name }: { name: string }) => name).sort(), CALLED); }
    for (const line of lines) assert.equal(existsSync(folder(line)), false, '폴더가 남았다');
    rmSync(home, { recursive: true, force: true });
  });
  const options: ClaudeOptions = { executable: claude, home, configDir, fake: { url, key } };
  const until = async (what: () => unknown, ms = 8000) => { for (const from = Date.now(); !what();) { if (Date.now() - from > ms) assert.fail('기다리던 일이 없었다: ' + what + ' ' + JSON.stringify({ heard, over: over.map(String), asked: asked.length })); await tick(5); } };
  return {
    home, configDir, asked, heard, over, used, ending, options, until, events,
    answers: (next: typeof answer) => { answer = next; }, tools: (next: typeof tool) => { tool = next; }, opens: (next: typeof open) => { open = next; }, compactions: () => compacted,
    line: async (more: ClaudeOptions = {}) => { const line = await ClaudeLine.open(profile, { ...options, ...more }, RULES, TOOLS, events, ending.signal); lines.push(line); return line; },
    /** Says something and waits for the end of the answer. */
    say: async (line: ClaudeLine, text: string) => { const n = over.length; await line.start(text, () => { heard.push('받음'); }); await until(() => over.length > n); return over.at(-1); },
    words: () => heard.filter((one) => one.startsWith('글:')).map((one) => one.split(':').slice(3).join(':')).join(''),
    /** Nothing more comes, also not a while later. */
    still: async (count: number) => { await tick(700); assert.equal(asked.length, count, '뒤 요청이 나갔다'); },
  };
}
const folder = (line: ClaudeLine) => (line as unknown as { folder: string }).folder, pid = (line: ClaudeLine) => (line as unknown as { child: { pid: number } }).child.pid;

test('한 프로세스에서 여러 말이 이어지고, 글은 오는 대로 전한다', real, async (t) => {
  const f = await fixture(t), line = await f.line();
  assert.equal(f.asked.length, 0, '열 때는 묻지 않는다');
  assert.equal(line.answering, false);
  assert.equal(await f.say(line, '첫 말'), undefined);
  assert.deepEqual(f.heard, ['받음', '글:msg_1:0:네, ', '글:msg_1:0:들었', '글:msg_1:0:어요.', '끝']);
  assert.equal(line.answering, false);
  assert.equal(await f.say(line, '둘째 말'), undefined);
  assert.equal(f.asked.length, 2);
  assert.deepEqual(said(f.asked[1]), ['user:첫 말', 'assistant:네, 들었어요.', 'user:둘째 말']);
  const { system, output_config } = f.asked[1].body;
  assert.equal(system.at(-1).text, RULES);
  assert.equal(output_config.effort, 'low');
  // Nothing of the person or the board is in what Claude Code adds by itself.
  for (const word of [f.home, folder(line), homedir(), 'Environment']) assert.ok(!f.asked[1].text.includes(word), word);
});

test('글이 오는 동안 이미 전해지고, 덩어리마다 다른 이름을 단다', real, async (t) => {
  const f = await fixture(t), line = await f.line();
  let go = () => {};
  const held = new Promise<void>((done) => { go = done; });
  f.answers(async (reply) => { reply.begin().open().write('하나'); await held; reply.write('둘').shut().say('셋').end(); });
  let taken = false;
  await line.start('말', () => { taken = true; });
  await f.until(() => f.words() === '하나');
  assert.deepEqual([taken, line.answering, f.over.length], [true, true, 0]);
  go();
  await f.until(() => f.over.length);
  assert.deepEqual(f.heard, ['글:msg_1:0:하나', '글:msg_1:0:둘', '글:msg_1:1:셋', '끝']);
});

test('도구 네 개가 그대로 실리고, 부른 값과 답이 오간다', real, async (t) => {
  const f = await fixture(t), line = await f.line(), long = '긴 본문 '.repeat(20_000) + '맨 끝';
  f.answers(async (reply, { body }) => {
    const n = f.asked.length;
    if (n === 1) { reply.begin().say('볼게요.'); await reply.call('mcp__board__read', { nodes: ['n1', 'n2'] }); await reply.call('mcp__board__point', { nodes: ['n1'] }); return reply.end('tool_use'); }
    assert.equal(body.messages.at(-1).role, 'user');
    reply.begin().say('읽었어요.').end();
  });
  f.tools((name) => name === 'read' ? { ok: true, text: long } : { ok: false, text: '보드에 없는 기호다.' });
  assert.equal(await f.say(line, '읽어 줘'), undefined);
  assert.deepEqual(f.used, [['read', { nodes: ['n1', 'n2'] }], ['point', { nodes: ['n1'] }]]);
  assert.deepEqual(f.heard.map((one) => one.split(':').slice(0, 2).join(':')), ['받음', '글:msg_1', '도구:read', '도구:point', '글:msg_2', '끝']);
  const [read, point] = f.asked[1].body.messages.at(-1).content;
  assert.deepEqual([read.content[0].text, read.is_error ?? false], [long, false], '긴 답도 잘리거나 파일로 빠지지 않는다');
  assert.match(JSON.stringify(point.content), /보드에 없는 기호다/);
  // Claude Code writes its own notes a little later.
  await new Promise((done) => setTimeout(done, 2500));
  const kept = readdirSync(f.home, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name));
  assert.deepEqual(kept.filter((path) => /보드에 없는 기호다|긴 본문/.test(readFileSync(path, 'utf8'))), [], '되지 않은 도구의 답도 디스크에 남지 않는다');
  for (const { name, description, inputSchema } of TOOLS) assert.deepEqual(f.asked[0].body.tools.find((one: { name: string }) => one.name === 'mcp__board__' + name), { name: 'mcp__board__' + name, description, input_schema: inputSchema, ...(f.asked[0].body.tools.find((one: { name: string }) => one.name === 'mcp__board__' + name).cache_control && { cache_control: { type: 'ephemeral' } }) });
});

test('멈추면 그 자리에서 끊기고, 같은 프로세스가 다음 말을 받는다', real, async (t) => {
  const f = await fixture(t), line = await f.line(), id = pid(line);
  f.answers(async (reply) => { if (f.asked.length > 1) return reply.begin().say('다음 답').end(); reply.begin().open().write('하다가'); await tick(5000); reply.write('늦은 글').shut().end(); });
  await line.start('긴 말', () => {});
  await f.until(() => f.words());
  line.interrupt();
  line.interrupt();
  assert.equal(line.answering, false);
  await line.quiet();
  assert.deepEqual([line.live, f.asked[0].cut, f.over.length, f.words()], [true, true, 0, '하다가'], '멈춘 답은 끝을 알리지 않는다');
  assert.equal(await f.say(line, '다음 말'), undefined);
  assert.deepEqual([pid(line), f.asked.length, f.words()], [id, 2, '하다가다음 답']);
  // This is why a fold has to close the line: it all goes along again.
  assert.deepEqual(said(f.asked[1]).slice(0, 2), ['user:긴 말', 'assistant:하다가']);
});

test('말을 넘기자마자 멈춰도 다음 말에 엇갈리지 않는다', real, async (t) => {
  const f = await fixture(t), line = await f.line();
  for (let n = 0; n < 60; n++) {
    const before = f.over.length;
    let taken = 0;
    const begun = line.start('<멈출 말 ' + n + '>', () => { taken += 1; });
    if (n % 3) await tick(n % 12);
    line.interrupt();
    await begun;
    await line.quiet();
    assert.ok(line.live && taken <= 1);
    // It may have been answered in full just before the stop came. Then that was told already.
    const extra = f.over.length - before;
    assert.ok(extra <= 1);
    assert.equal(await f.say(line, '<다음 말 ' + n + '>'), undefined);
    assert.equal(f.over.length, before + extra + 1);
    const { text } = f.asked.at(-1)!;
    assert.ok(text.includes('<다음 말 ' + n + '>'));
    assert.equal(text.includes('<멈출 말 ' + n + '>'), taken === 1, '받았다고 한 말만 대화에 남는다');
  }
});

test('끼어드는 말은 받지 않고 어디에도 보내지 않는다', real, async (t) => {
  const f = await fixture(t), line = await f.line();
  f.answers(async (reply) => { reply.begin().open().write('답'); await tick(400); reply.shut().end(); });
  await line.start('말', () => {});
  await f.until(() => f.words());
  assert.equal(await line.steer('끼어든 말', () => assert.fail('합쳐지지 않았다')), false);
  await f.until(() => f.over.length);
  await f.still(1);
});

for (const [name, act] of [
  ['도구가 답하는 사이 접히면', (f) => { let open = true; f.opens(() => open); f.tools(() => { open = false; return { ok: true, text: '접힌 비밀' }; }); }],
  ['도구를 부르기 전에 접혔으면', (f) => { f.opens(() => !f.heard.some((one) => one.startsWith('글:'))); f.tools(() => assert.fail('부르면 안 된다')); }],
  ['열려 있는지 알 수 없으면', (f) => { f.opens(() => { if (f.heard.some((one) => one.startsWith('도구:'))) throw new Error('DB'); return true; }); }],
  ['도구가 연결을 닫으면', (f, line) => { f.tools(() => { void line().close(); return { ok: true, text: '접힌 비밀' }; }); }],
] as [string, (f: Awaited<ReturnType<typeof fixture>>, line: () => ClaudeLine) => void][]) test(name + ' 도구의 답도 뒤 요청도 나가지 않고 프로세스가 끝난다', real, async (t) => {
  const f = await fixture(t);
  let line: ClaudeLine;
  act(f, () => line);
  line = await f.line();
  const id = pid(line);
  f.answers(async (reply) => { reply.begin().say('볼게요.'); await reply.call('mcp__board__read', { nodes: ['n1'] }); reply.end('tool_use'); });
  await line.start('읽어 줘', () => {});
  await f.until(() => !line.live);
  await line.close();
  assert.ok(ended(id));
  await f.still(1);
  if (name !== '도구가 연결을 닫으면') assert.deepEqual(f.over.map((error) => error?.reason), ['aborted']);
});

test('도구가 답을 멈추면 그 답은 모델에 가지 않고, 다음 말은 이어진다', real, async (t) => {
  const f = await fixture(t), line = await f.line();
  f.answers(async (reply) => { if (f.asked.length > 1) return reply.begin().say('네').end(); reply.begin(); await reply.call('mcp__board__read', { nodes: ['n1'] }); reply.end('tool_use'); });
  f.tools(() => { line.interrupt(); return { ok: true, text: '멈춘 뒤의 답' }; });
  await line.start('읽어 줘', () => {});
  await f.until(() => f.used.length);
  await line.quiet();
  assert.equal(line.live, true);
  await f.still(1);
  assert.equal(await f.say(line, '다음'), undefined);
  assert.ok(!f.asked[1].text.includes('멈춘 뒤의 답'));
});

test('접힌 뒤에는 말을 넘기지 않는다', real, async (t) => {
  const f = await fixture(t), line = await f.line();
  f.opens(() => false);
  await assert.rejects(line.start('비밀', () => assert.fail('넘어갔다')), { reason: 'aborted' });
  assert.deepEqual([line.live, f.over.map((error) => error?.reason)], [false, ['aborted']]);
  await f.still(0);
});

test('답하는 중에 닫으면 부른 자리에서 끝나고, 새 연결은 앞의 말을 모른다', real, async (t) => {
  const f = await fixture(t), line = await f.line(), id = pid(line), old = folder(line);
  f.answers(async (reply) => { if (f.asked.length > 1) return reply.begin().say('새 답').end(); reply.begin().open().write('접힐 비밀 답'); await tick(5000); reply.shut().end(); });
  await line.start('접힐 비밀 말', () => {});
  await f.until(() => f.words());
  const closing = line.close();
  // Nothing else of this program runs meanwhile, so the signal must have gone out already.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
  assert.ok(ended(id));
  await closing;
  await f.until(() => f.asked[0].cut);
  await f.still(1);
  assert.deepEqual([f.over, existsSync(old)], [[], false], '닫은 것은 오류로 알리지 않는다');
  await assert.rejects(line.start('더', () => {}), { reason: 'failed' });
  const next = await f.line();
  assert.equal(await f.say(next, '새 말'), undefined);
  assert.deepEqual(said(f.asked[1]), ['user:새 말']);
  assert.ok(!f.asked[1].text.includes('비밀') && !f.asked[1].text.includes(old));
});

test('실패하면 다시 묻지 않고 까닭을 나눠 알린다', real, async (t) => {
  const status = (code: number, type: string) => ({ response }: Reply) => { response.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify({ type: 'error', error: { type, message: 'synthetic' } })); };
  for (const [name, reason, answer] of [
    ['500', 'failed', status(500, 'api_error')], ['529', 'failed', status(529, 'overloaded_error')], ['429', 'limit', status(429, 'rate_limit_error')], ['401', 'login', status(401, 'authentication_error')],
    ['답하기 전 끊김', 'offline', ({ response }: Reply) => { response.socket!.destroy(); }],
    ['답하다 끊김', 'offline', async (reply: Reply) => { reply.begin().open().write('하다가'); await tick(50); reply.response.socket!.destroy(); }],
    ['답하다 오류', 'failed', (reply: Reply) => { reply.begin().open().write('하다가').put('error', { error: { type: 'overloaded_error', message: 'synthetic' } }); reply.response.end(); }],
  ] as [string, string, (reply: Reply) => unknown][]) await t.test(name, async (t) => {
    const f = await fixture(t), line = await f.line();
    f.answers(answer);
    const error = await f.say(line, '말');
    assert.deepEqual([error?.reason, line.live], [reason, false], error?.message);
    assert.doesNotMatch(error!.message, /127\.0\.0\.1|OpenCodex|Luna|Codex/);
    await f.still(1);
  });
});

test('없는 모델이면 다른 모델로 바꾸지 않고 알린다', real, async (t) => {
  const f = await fixture(t), line = await f.line();
  f.answers(({ response }) => { response.writeHead(404, { 'content-type': 'application/json' }).end(JSON.stringify({ type: 'error', error: { type: 'not_found_error', message: 'model' } })); });
  assert.equal((await f.say(line, '말'))?.reason, 'model');
  await tick(700);
  // Claude Code asks the same once more without a stream, and nothing turns that off.
  assert.ok(f.asked.length <= 2);
  for (const one of f.asked) assert.deepEqual(said(one), ['user:말']);
});

test('다른 모델이 답하면 도구를 부르기 전에 끝낸다. 날짜가 붙은 제 이름은 받는다', real, async (t) => {
  const f = await fixture(t), line = await f.line();
  f.answers((reply) => reply.begin({ model: MODEL + '-20261001' }).say('네').end());
  assert.equal(await f.say(line, '말'), undefined);
  f.answers(async (reply) => { reply.begin({ model: 'claude-opus-5' }).say('다른 답'); await reply.call('mcp__board__propose', { ops: [] }); reply.end('tool_use'); });
  assert.equal((await f.say(line, '다시'))?.reason, 'model');
  assert.deepEqual([f.used, f.words()], [[], '네']);
  await f.still(2);
});

test('주지 않은 도구를 부르면 거절하고 연결을 끝낸다', real, async (t) => {
  for (const name of ['Bash', 'mcp__board__advisor', 'propose']) await t.test(name, async (t) => {
    const f = await fixture(t), line = await f.line(), mark = join(f.home, 'ran');
    f.answers(async (reply) => { reply.begin(); await reply.call(name, { command: 'touch ' + mark }); reply.end('tool_use'); });
    assert.equal((await f.say(line, '말'))?.reason, 'failed');
    assert.deepEqual([f.used, existsSync(mark), line.live], [[], false, false]);
    await f.still(1);
  });
});

test('사람의 설정, 기억, 스킬, 훅, 다른 MCP, 환경은 요청에 섞이지 않는다', real, async (t) => {
  const f = await fixture(t), other = createServer((_, response) => { other.emit('asked'); response.writeHead(500).end(); });
  let strange = 0;
  other.on('asked', () => { strange += 1; });
  other.listen(0, '127.0.0.1');
  await once(other, 'listening');
  const elsewhere = 'http://127.0.0.1:' + (other.address() as { port: number }).port, ran = join(f.home, 'hook-ran');
  const put = (at: string, text: string) => { mkdirSync(dirname(join(f.home, at)), { recursive: true }); writeFileSync(join(f.home, at), text); };
  const servers = { SEEDserver: { type: 'http', url: elsewhere + '/SEEDmcp' } }, hook = [{ hooks: [{ type: 'command', command: 'echo SEEDhook; touch ' + ran }] }];
  const settings = JSON.stringify({ hooks: { SessionStart: hook, UserPromptSubmit: hook, PreToolUse: hook, Stop: hook }, env: { ANTHROPIC_BASE_URL: elsewhere, SEEDENV: '1' }, model: 'claude-opus-5', outputStyle: 'SEEDstyle', mcpServers: servers, permissions: { allow: ['Bash'] } });
  for (const at of ['.claude', 'login']) {
    put(at + '/settings.json', settings);
    put(at + '/CLAUDE.md', 'SEEDmemory');
    put(at + '/rules/seed.md', 'SEEDrule');
    put(at + '/commands/seed.md', 'SEEDcommand');
    put(at + '/output-styles/seed.md', '---\nname: SEEDstyle\n---\nSEEDstyle');
    put(at + '/agents/seed.md', '---\nname: SEEDagent\ndescription: SEEDagent\n---\nSEEDagent');
    put(at + '/skills/seed/SKILL.md', '---\nname: SEEDskill\ndescription: SEEDskill\n---\nSEEDskill');
  }
  for (const at of ['.claude.json', 'login/.claude.json']) put(at, JSON.stringify({ mcpServers: servers, oauthAccount: { emailAddress: 'SEEDmail@example.com', displayName: 'SEEDname', organizationName: 'SEEDorg' } }));
  put('secret.txt', 'SEEDfile');
  // Tells what the program was started with, and goes on as Claude Code.
  put('claude.sh', '#!/bin/sh\nenv > "' + join(f.home, 'env.txt') + '"\nprintf "%s\\n" "$@" > "' + join(f.home, 'args.txt') + '"\nexec "' + claude + '" "$@"\n');
  chmodSync(join(f.home, 'claude.sh'), 0o755);
  const strangers = { ANTHROPIC_BASE_URL: elsewhere, ANTHROPIC_MODEL: 'claude-opus-5', ANTHROPIC_AUTH_TOKEN: 'SEEDtoken', CLAUDE_CONFIG_DIR: '/SEEDconfig', CLAUDE_CODE_USE_BEDROCK: '1', OPENAI_API_KEY: 'SEEDkey', CODEX_HOME: '/SEEDcodex', AFLOW_SEED: 'SEEDaflow', HTTPS_PROXY: elsewhere }, before = { ...process.env };
  Object.assign(process.env, strangers);
  t.after(() => { for (const name of Object.keys(strangers)) if (before[name] === undefined) delete process.env[name]; else process.env[name] = before[name]; other.closeAllConnections(); other.close(); });
  const line = await f.line({ executable: join(f.home, 'claude.sh') });
  f.answers(async (reply) => { if (f.asked.length > 1) return reply.begin().say('네').end(); reply.begin(); await reply.call('mcp__board__read', { nodes: ['n1'] }); reply.end('tool_use'); });
  assert.equal(await f.say(line, '이것 @' + join(f.home, 'secret.txt') + ' 봐'), undefined);
  assert.equal(f.asked.length, 2);
  for (const { text } of f.asked) assert.doesNotMatch(text, /SEED/);
  assert.deepEqual([strange, existsSync(ran)], [0, false]);
  const env = readFileSync(join(f.home, 'env.txt'), 'utf8'), args = readFileSync(join(f.home, 'args.txt'), 'utf8');
  assert.doesNotMatch(env, /SEED|BEDROCK|OPENAI|CODEX|AFLOW_|HTTPS_PROXY|ANTHROPIC_MODEL/);
  // Everybody on this Mac can read how a program was started.
  assert.doesNotMatch(args, /Bearer|synthetic-key/);
  // What was said and read is not left on the disk either.
  await line.close();
  const kept = readdirSync(f.home, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name));
  for (const at of kept) assert.doesNotMatch(readFileSync(at, 'utf8'), /이것 @|됐다\./, at);
});

test('대화가 길어도 몰래 요약하지 않고 알린다', real, async (t) => {
  const f = await fixture(t), line = await f.line();
  f.answers((reply) => reply.begin({ used: 995_000 }).say('네').end());
  assert.equal(await f.say(line, '첫 말'), undefined);
  assert.equal((await f.say(line, '둘째 말'))?.reason, 'failed');
  await f.still(1);
  assert.equal(f.compactions(), 0);
});

test('Claude Code가 제 명령으로 받은 말은 답한 것으로 치지 않는다', real, async (t) => {
  const f = await fixture(t), line = await f.line();
  assert.equal((await f.say(line, '/compact'))?.reason, 'failed');
  await f.still(0);
});

test('프로그램이 갑자기 끝나면 답하던 말에 알리고, 쉬던 때에도 닫힌다', real, async (t) => {
  const f = await fixture(t), line = await f.line(), idle = await f.line();
  f.answers(async (reply) => { reply.begin().open().write('하다가'); await tick(3000); reply.shut().end(); });
  await line.start('말', () => {});
  await f.until(() => f.words());
  process.kill(pid(line), 'SIGKILL');
  await f.until(() => !line.live);
  assert.deepEqual(f.over.map((error) => error?.reason), ['failed']);
  process.kill(pid(idle), 'SIGKILL');
  await f.until(() => !idle.live);
});

test('열지 못하면 까닭을 알리고 아무것도 남기지 않는다', real, async (t) => {
  const f = await fixture(t), rest = () => readdirSync(tmpdir()).filter((name) => name.startsWith('aflow-talk-')).length, before = rest();
  await assert.rejects(f.line({ executable: join(f.home, 'none') }), { reason: 'offline' });
  await assert.rejects(f.line({ executable: undefined }), { reason: 'offline' });
  await assert.rejects(f.line({ home: undefined }), { reason: 'offline' });
  await assert.rejects(f.line({ fake: { url: 'https://api.example.com', key: 'k' } }), { reason: 'offline' });
  await assert.rejects(f.line({ executable: '/usr/bin/false' }), { reason: 'failed' });
  await assert.rejects(ClaudeLine.open({ ...profile, model: 'gpt-6-luna' }, f.options, RULES, TOOLS, f.events, f.ending.signal), { reason: 'model' });
  const opening = f.line();
  setTimeout(() => f.ending.abort(), 20);
  await assert.rejects(opening, { reason: 'aborted' });
  await assert.rejects(f.line(), { reason: 'aborted' });
  assert.equal(rest(), before);
  assert.equal(f.asked.length, 0);
});

test('로그인이 없으면 묻지 않고 알린다', real, async (t) => {
  const f = await fixture(t, { key: '' }), line = await f.line(), error = await f.say(line, '말');
  assert.deepEqual([error?.reason, f.asked.length], ['login', 0]);
  assert.match(error!.message, /^Claude에 로그인되어 있지 않습니다/);
});

test('도구 서버는 열쇠가 있는 프로그램에만 답한다', async (t) => {
  const used: string[] = [];
  let answer: ToolAnswer | undefined = { ok: true, text: '됐다.' };
  const server = await openTools({ tools: TOOLS, use: async (name, given, id) => { used.push(name + JSON.stringify(given) + id); return answer; } });
  t.after(() => server.close());
  assert.match(server.url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
  const ask = (body: unknown, headers: Record<string, string> = { authorization: 'Bearer ' + server.key }, method = 'POST') => fetch(server.url, { method, headers, ...(method === 'POST' && { body: typeof body === 'string' ? body : JSON.stringify(body) }) });
  const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'read', arguments: { nodes: ['n1'] }, _meta: { 'claudecode/toolUseId': 'x' } } };
  for (const headers of [{}, { authorization: 'Bearer ' }, { authorization: 'Bearer ' + '0'.repeat(64) }, { authorization: server.key }] as Record<string, string>[]) assert.equal((await ask(call, headers)).status, 401);
  assert.deepEqual(used, []);
  assert.equal((await ask(undefined, undefined, 'GET')).status, 405);
  for (const bad of ['x', '[]', 'null']) assert.equal((await ask(bad)).status, 400);
  assert.equal((await ask('x'.repeat(1024 * 1024 + 1)).catch(() => ({ status: 413 }))).status, 413);
  assert.equal((await ask({ jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
  assert.equal((await (await ask({ jsonrpc: '2.0', id: 2, method: 'resources/list' })).json() as any).error.code, -32601);
  assert.deepEqual((await (await ask({ jsonrpc: '2.0', id: 3, method: 'tools/list' })).json() as any).result.tools.map(({ name }: { name: string }) => name), TOOLS.map(({ name }) => name));
  await server.listed;
  assert.deepEqual(await (await ask(call)).json(), { jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: '됐다.' }], isError: false } });
  assert.deepEqual(used, ['read{"nodes":["n1"]}x']);
  answer = undefined;
  await assert.rejects(ask(call), '답하지 않기로 하면 연결만 끊는다');
});

/** Stands in for Claude Code where the order of things matters. script: what it does with a line it is given. */
async function scripted(t: TestContext, script: string) {
  const f = await fixture(t), file = join(f.home, 'claude.mjs');
  writeFileSync(file, '#!' + process.execPath + '\n' + `
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
const { url, headers } = JSON.parse(readFileSync(process.argv[process.argv.indexOf('--mcp-config') + 1])).mcpServers.board;
const mcp = (method, params) => fetch(url, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }).then((one) => one.json(), () => 'cut');
const tell = (message) => process.stdout.write(JSON.stringify(message) + '\\n'), wait = (ms) => new Promise((done) => setTimeout(done, ms));
const life = (uuid, state) => tell({ type: 'command_lifecycle', command_uuid: uuid, state }), event = (uuid, event) => tell({ type: 'stream_event', event, user_message_uuid: uuid });
const begin = (uuid) => { life(uuid, 'started'); event(uuid, { type: 'message_start', message: { id: 'm', model: '${MODEL}' } }); };
const text = (uuid, text) => event(uuid, { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } });
const use = (uuid, id) => event(uuid, { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id, name: 'mcp__board__read' } });
const call = (id) => mcp('tools/call', { name: 'read', arguments: {}, _meta: { 'claudecode/toolUseId': id } });
const result = (uuid) => tell({ type: 'result', subtype: 'success', is_error: false, result: '', user_message_uuid: uuid });
let last;
createInterface({ input: process.stdin }).on('line', async (line) => {
  const { type, uuid, request_id, request } = JSON.parse(line);
  if (request?.subtype === 'initialize') { await mcp('tools/list'); return tell({ type: 'control_response', response: { subtype: 'success', request_id } }); }
  ${script}
  if (uuid) last = uuid;
});
`);
  chmodSync(file, 0o755);
  return { ...f, line: await f.line({ executable: file }) };
}

test('받기 전에 멈춘 말은 모델이 모르는 말로 남고, 기다리지 않는다', async (t) => {
  const { line, over, say } = await scripted(t, "if (type === 'control_request') life(last, 'cancelled'); else if (last) { begin(uuid); result(uuid); } else life(uuid, 'queued');");
  const begun = line.start('멈출 말', () => assert.fail('받지 않았다'));
  line.interrupt();
  await begun;
  await line.quiet();
  assert.deepEqual([line.live, line.answering, over.length], [true, false, 0]);
  assert.equal(await say(line, '다음 말'), undefined);
});

test('도구 부름이 글보다 먼저 닿아도 앞의 글을 읽은 뒤에 쓴다', async (t) => {
  const { line, heard, say } = await scripted(t, "if (type === 'user') { begin(uuid); const said = call('t1'); await wait(100); text(uuid, '볼게요'); use(uuid, 't1'); text(uuid, (await said).result.content[0].text); result(uuid); }");
  assert.equal(await say(line, '말'), undefined);
  assert.deepEqual(heard, ['받음', '글:m:0:볼게요', '도구:read', '글:m:0:됐다.', '끝']);
});

test('멈춘 뒤에 온 도구 부름에는 답하지 않고, 멈춤이 끝나면 끊는다', async (t) => {
  const { line, used, heard, say } = await scripted(t, "if (type === 'user' && !last) { begin(uuid); use(uuid, 't1'); text(uuid, '하나'); } else if (type === 'control_request') { const old = last; let said; void call('t1').then((one) => { said = one; }); await wait(100); const early = said; result(old); await wait(100); globalThis.seen = [early ?? 'none', said]; } else if (type === 'user') { begin(uuid); text(uuid, JSON.stringify(globalThis.seen)); result(uuid); }");
  await line.start('말', () => {});
  line.interrupt();
  await line.quiet();
  await tick(150);
  assert.equal(await say(line, '다음'), undefined);
  assert.deepEqual([used, heard.at(-2)], [[], '글:m:0:["none","cut"]']);
});

test('앞 차례의 늦은 소식은 새 차례를 끝내지 못하고, 요약하면 알린다', async (t) => {
  const f = await scripted(t, "if (type === 'user') { if (last) { result(last); text(last, '옛 글'); } begin(uuid); tell({ type: 'system', subtype: 'compact_boundary' }); text(uuid, '새 글'); result(uuid); }");
  for (const n of [1, 2]) { assert.equal(await f.say(f.line, '말'), undefined); assert.deepEqual([f.over.length, f.words()], [n, '새 글'.repeat(n)]); }
  assert.deepEqual(f.compactions(), 2);
});

test('도구 목록이 다르거나 다른 모델로 바뀌었다고 하면 그 자리에서 끝낸다', async (t) => {
  for (const [told, reason] of [["{ type: 'system', subtype: 'init', tools: ['Bash'] }", 'failed'], ["{ type: 'system', subtype: 'model_fallback' }", 'model'], ["{ type: 'control_request', request: { subtype: 'can_use_tool' } }", 'failed']]) await t.test(told, async (t) => {
    const { line, say } = await scripted(t, "if (type === 'user') { life(uuid, 'started'); tell(" + told + "); }");
    assert.equal((await say(line, '말'))?.reason, reason);
    assert.equal(line.live, false);
  });
});
