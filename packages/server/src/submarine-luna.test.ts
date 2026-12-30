import assert from 'node:assert/strict';
import { chmod, lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { applyNotes, beginDialogue, recordAnswer, recordSaid, selectDialogue, selectDialogueNotes, type JsonSchema } from '@aflow/core';
import * as adapter from './submarine-luna.ts';
import { askLuna, LunaError, type LunaOptions, type LunaReason, type ModelProfile } from './submarine-luna.ts';

const proxyUrl = 'http://127.0.0.1:1/v1';
const input = (signal = new AbortController().signal) => ({ instructions: '합성 지시', context: '합성 보드와 합성 문장', signal });
const because = (reason: LunaReason, words?: RegExp) => (error: unknown) => {
  assert.ok(error instanceof LunaError, String(error));
  assert.equal(error.reason, reason, error.message);
  if (words) assert.match(error.message, words);
  return true;
};

/** Stands in for Codex. `turn` is what it does once it is asked; `say` sends one line back. */
async function codex(t: TestContext, turn: string, model = 'gpt-6-luna', tier: string | null = 'priority') {
  const folder = await mkdtemp(join(tmpdir(), 'luna-test-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const codexHome = join(folder, 'own'), executable = join(folder, 'codex'), seenFile = join(folder, 'seen.json');
  await mkdir(codexHome);
  await writeFile(join(codexHome, 'auth.json'), 'synthetic-login');
  await writeFile(join(codexHome, 'AGENTS.md'), '개인 규칙');
  await writeFile(join(codexHome, 'config.toml'), 'model = "other"');
  await writeFile(executable, `#!${process.execPath}
const fs = require('node:fs'), path = require('node:path');
const seen = { pid: process.pid, args: process.argv.slice(2), env: process.env, home: fs.readdirSync(process.env.CODEX_HOME), asked: [] };
const setting = seen.args.find((one) => one.startsWith('model_catalog_json='));
if (setting) seen.catalog = JSON.parse(fs.readFileSync(JSON.parse(setting.slice(setting.indexOf('=') + 1)), 'utf8'));
const keep = () => fs.writeFileSync(${JSON.stringify(seenFile)}, JSON.stringify(seen));
keep();
const say = (line) => process.stdout.write(JSON.stringify(line) + '\\n');
const tell = (method, params) => say({ method, params: { threadId: 't1', turnId: 'u1', ...params } });
const answer = (text) => { tell('item/completed', { item: { type: 'agentMessage', id: 'a', text } }); end('completed'); };
const end = (status, message) => tell('turn/completed', { turn: { id: 'u1', status, items: [], error: message ? { message } : null } });
const lent = path.join(process.env.CODEX_HOME, 'auth.json');
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line);
  seen.asked.push({ method, params }); keep();
  if (method === 'initialize') say({ id, result: {} });
  if (method === 'thread/start') say({ id, result: { thread: { id: 't1' }, model: ${JSON.stringify(model)}, serviceTier: ${JSON.stringify(tier)} } });
  if (method === 'turn/start') { say({ id, result: { turn: { id: 'u1' } } }); ${turn} }
}).on('close', () => process.exit(0));
`);
  await chmod(executable, 0o755);
  const options: LunaOptions = { executable, codexHome, proxyUrl, timeoutMs: 5000 };
  const seen = async () => JSON.parse(await readFile(seenFile, 'utf8'));
  return { options, seen, codexHome };
}
const gone = async (pid: number) => {
  for (let i = 0; i < 100; i++) {
    try { process.kill(pid, 0); } catch { return true; }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return false;
};

test('asks GPT-6 Luna for the fast tier through OpenCodex, with nothing but what it was given', async (t) => {
  process.env.OPENAI_API_KEY = 'synthetic-key';
  t.after(() => { delete process.env.OPENAI_API_KEY; });
  const f = await codex(t, `answer('{"reply":"네"}');`);
  const schema: JsonSchema = { type: 'object', properties: { reply: { type: 'string' } }, required: ['reply'] };
  const result = await askLuna(input(), { ...f.options, schema });
  assert.equal(result.text, '{"reply":"네"}');
  assert.equal(result.model, 'gpt-6-luna');
  assert.equal('tier' in result, false, 'a tier that was only asked for is not reported as the one that answered');
  assert.ok(result.elapsedMs >= 0);

  const seen = await f.seen(), of = (method: string) => seen.asked.find((one: { method: string }) => one.method === method).params;
  assert.deepEqual(seen.home, ['auth.json'], 'no rules or settings of the person');
  assert.equal(seen.env.OPENAI_API_KEY, undefined);
  assert.notEqual(seen.env.HOME, process.env.HOME);
  assert.ok(seen.args.includes('model_providers.opencodex.base_url="' + proxyUrl + '"'));
  assert.ok(seen.args.includes('model_provider="opencodex"'));
  assert.equal(JSON.stringify(seen.args).includes('합성'), false, 'words do not show in the list of processes');
  const [luna, ...others] = seen.catalog.models;
  assert.deepEqual([luna.slug, luna.shell_type, luna.tool_mode, luna.experimental_supported_tools, others], ['gpt-6-luna', 'disabled', 'direct', [], []]);
  const thread = of('thread/start');
  assert.deepEqual([thread.model, thread.serviceTier, thread.ephemeral, thread.sandbox, thread.approvalPolicy, thread.environments, thread.baseInstructions],
    ['gpt-6-luna', 'priority', true, 'read-only', 'never', [], '합성 지시']);
  const turn = of('turn/start');
  assert.deepEqual(turn.input, [{ type: 'text', text: '합성 보드와 합성 문장', text_elements: [] }]);
  assert.deepEqual([turn.effort, turn.outputSchema], ['low', { ...schema, additionalProperties: false }]);
  assert.ok(await gone(seen.pid));
  await assert.rejects(readdir(seen.env.CODEX_HOME), 'its folder is gone');
  assert.equal(await readFile(join(f.codexHome, 'auth.json'), 'utf8'), 'synthetic-login');
});

test('nothing is started for an address outside this Mac, for no words or for too many', async (t) => {
  const f = await codex(t, `answer('네');`);
  for (const proxyUrl of ['https://example.com/v1', 'http://127.0.0.1.example.com/v1', 'http://user:pass@127.0.0.1/v1', 'nonsense'])
    await assert.rejects(askLuna(input(), { ...f.options, proxyUrl }), because('offline'));
  await assert.rejects(askLuna({ ...input(), context: ' ' }, f.options), because('failed'));
  await assert.rejects(askLuna({ ...input(), context: '가'.repeat(40_000) }, f.options), because('failed'));
  await assert.rejects(f.seen());
});

test('a newer word stops the request at once', async (t) => {
  const f = await codex(t, '');
  await assert.rejects(askLuna(input(AbortSignal.abort()), f.options), because('aborted'));
  await assert.rejects(f.seen(), 'not even started');
  const stop = new AbortController(), asked = askLuna(input(stop.signal), f.options);
  const refused = assert.rejects(asked, because('aborted'));
  while (!(await f.seen().catch(() => ({ asked: [] }))).asked.some((one: { method: string }) => one.method === 'turn/start')) await new Promise((resolve) => setTimeout(resolve, 10));
  const at = performance.now();
  stop.abort();
  await refused;
  assert.ok(performance.now() - at < 500);
  const seen = await f.seen();
  assert.ok(await gone(seen.pid));
});

test('an answer that does not come is given up', async (t) => {
  const f = await codex(t, '');
  await assert.rejects(askLuna(input(), { ...f.options, timeoutMs: 400 }), because('timeout'));
  assert.ok(await gone((await f.seen()).pid));
});

test('stopping counts while it gets ready and while the answer is put away', async (t) => {
  const early = await codex(t, `answer('네');`), first = new AbortController(), asked = askLuna(input(first.signal), early.options);
  first.abort();
  await assert.rejects(asked, because('aborted'));
  assert.equal((await early.seen().catch(() => ({ asked: [] }))).asked.length, 0, 'nothing was said');
  const late = await codex(t, `answer('네'); seen.answered = true; keep(); const until = Date.now() + 400; while (Date.now() < until);`), second = new AbortController();
  const refused = assert.rejects(askLuna(input(second.signal), late.options), because('aborted'));
  while (!(await late.seen().catch(() => ({}))).answered) await new Promise((resolve) => setTimeout(resolve, 10));
  setTimeout(() => second.abort(), 50);
  await refused;
});

test('a request that failed says why', async (t) => {
  const cases: [string, LunaReason, RegExp][] = [
    ['unexpected status 401 Unauthorized: requires a caller Authorization bearer token', 'login', /로그인/],
    ['unexpected status 429 Too Many Requests: usage limit', 'limit', /사용 한도/],
    ['error sending request for url (http://127.0.0.1:1/v1/responses)', 'offline', /OpenCodex/],
    ['unexpected status 500: synthetic trouble', 'failed', /synthetic trouble/],
  ];
  for (const [message, reason, words] of cases) {
    const f = await codex(t, `end('failed', ${JSON.stringify(message)});`);
    await assert.rejects(askLuna(input(), f.options), because(reason, words));
  }
});

test('a lost connection is not waited for', async (t) => {
  // Codex would go on trying for as long as it is left to.
  const f = await codex(t, `tell('error', { willRetry: true, error: { message: 'Reconnecting... waiting for network', additionalDetails: 'Connection failed: error sending request' } });`), at = performance.now();
  await assert.rejects(askLuna(input(), f.options), because('offline', /OpenCodex/));
  assert.ok(performance.now() - at < 2000);
});

test('another model never answers in its place', async (t) => {
  const other = await codex(t, `answer('네');`, 'gpt-6.1-terra');
  await assert.rejects(askLuna(input(), other.options), because('model', /gpt-6\.1-terra/));
  assert.equal((await other.seen()).asked.some((one: { method: string }) => one.method === 'turn/start'), false, 'the words were not sent');
  const moved = await codex(t, `tell('model/rerouted', { fromModel: 'gpt-6-luna', toModel: 'gpt-6-sol' }); answer('네');`);
  await assert.rejects(askLuna(input(), moved.options), because('model', /gpt-6-sol/));
});

test('an answer that reaches for a tool is thrown away', async (t) => {
  const tool = await codex(t, `tell('item/started', { item: { type: 'commandExecution', id: 'x' } }); answer('네');`);
  await assert.rejects(askLuna(input(), tool.options), because('failed', /도구/));
  const asks = await codex(t, `say({ id: 99, method: 'item/commandExecution/requestApproval', params: {} }); answer('네');`);
  await assert.rejects(askLuna(input(), asks.options), because('failed', /도구/));
});

test('nothing is asked when the fast tier was not taken', async (t) => {
  const f = await codex(t, `answer('네');`, 'gpt-6-luna', null);
  await assert.rejects(askLuna(input(), f.options), because('model', /빠른 등급/));
  assert.equal((await f.seen()).asked.some((one: { method: string }) => one.method === 'turn/start'), false, 'the words were not sent');
});

test('no words, a broken line, a program that ends or is not there are all failures', async (t) => {
  const empty = await codex(t, `answer('  ');`);
  await assert.rejects(askLuna(input(), empty.options), because('failed'));
  const broken = await codex(t, `process.stdout.write('not json' + require('node:os').EOL);`);
  await assert.rejects(askLuna(input(), broken.options), because('failed'));
  const ended = await codex(t, 'process.exit(3);');
  await assert.rejects(askLuna(input(), ended.options), because('failed'));
  await assert.rejects(askLuna(input(), { ...empty.options, executable: join(empty.codexHome, 'none') }), because('offline', /Codex/));
  await assert.rejects(askLuna(input(), { ...empty.options, codexHome: join(empty.codexHome, 'none') }), because('login'));
});

test('a login renewed along the way goes back, unless a newer one is there', async (t) => {
  const renew = `fs.rmSync(lent); fs.writeFileSync(lent, 'renewed', { mode: 0o600 });`;
  const f = await codex(t, renew + `answer('네');`);
  await askLuna(input(), f.options);
  assert.equal(await readFile(join(f.codexHome, 'auth.json'), 'utf8'), 'renewed');
  assert.equal((await lstat(join(f.codexHome, 'auth.json'))).mode & 0o777, 0o600);
  const g = await codex(t, renew + `answer('네');`);
  await writeFile(g.options.executable!, (await readFile(g.options.executable!, 'utf8')).replace(`fs.rmSync(lent);`, `fs.writeFileSync(${JSON.stringify(join(g.codexHome, 'auth.json'))}, 'newer'); fs.rmSync(lent);`));
  await askLuna(input(), g.options);
  assert.equal(await readFile(join(g.codexHome, 'auth.json'), 'utf8'), 'newer');
});

const alternate: ModelProfile = { model: 'fixture-alternate', effort: 'high', timeoutMs: 5000 };

test('the dialogue profile is fixed and carries its model, tier and effort to the runner', async (t) => {
  assert.deepEqual(adapter.DIALOGUE_PROFILE, { model: 'gpt-6-luna', effort: 'low', tier: 'priority', timeoutMs: 30_000 });
  assert.ok(Object.isFrozen(adapter.DIALOGUE_PROFILE));
  const options = [
    { ...adapter.DIALOGUE_PROFILE, effort: 'medium' },
    alternate,
  ] satisfies ModelProfile[];
  for (const profile of options) {
    const f = await codex(t, "answer('네');", profile.model, profile.tier ?? null);
    const answer = await adapter.askModel(profile, input(), f.options);
    assert.equal(answer.model, profile.model);
    assert.equal('tier' in answer, false);

    const seen = await f.seen();
    const [entry, ...others] = seen.catalog.models;
    assert.deepEqual([entry.slug, entry.default_reasoning_level, entry.supported_reasoning_levels, others],
      [profile.model, profile.effort, [{ effort: profile.effort, description: '' }], []]);
    assert.deepEqual(entry.service_tiers.map(({ id }: { id: string }) => id), profile.tier ? [profile.tier] : []);
    assert.deepEqual([entry.shell_type, entry.tool_mode, entry.experimental_supported_tools, entry.supports_parallel_tool_calls],
      ['disabled', 'direct', [], false]);
    assert.deepEqual(seen.home, ['auth.json']);
    for (const flag of ['web_search="disabled"', 'mcp_servers={}', 'project_doc_max_bytes=0']) assert.ok(seen.args.includes(flag));
    for (const feature of ['shell_tool', 'apps', 'plugins', 'view_image']) {
      const index = seen.args.indexOf(feature);
      assert.ok(index > 0);
      assert.equal(seen.args[index - 1], '--disable');
    }
    const thread = seen.asked.find(({ method }: { method: string }) => method === 'thread/start').params;
    assert.deepEqual([thread.model, thread.serviceTier, thread.ephemeral, thread.sandbox, thread.approvalPolicy, thread.environments],
      [profile.model, profile.tier, true, 'read-only', 'never', []]);
    const turn = seen.asked.find(({ method }: { method: string }) => method === 'turn/start').params;
    assert.equal(turn.effort, profile.effort);
    assert.deepEqual(turn.environments, []);
  }
});

test('an invalid dialogue profile or request starts no runner', async (t) => {
  const f = await codex(t, "answer('네');", alternate.model, null);
  for (const change of [
    { model: '' }, { model: '--fast' }, { model: 'fixture with space' }, { model: 'fixture\n' }, { model: 12 },
    { effort: 'xhigh' }, { effort: undefined }, { tier: 'fast' }, { tier: null },
    { timeoutMs: 0 }, { timeoutMs: Infinity }, { timeoutMs: 1.5 }, { timeoutMs: 2 ** 31 },
  ]) {
    await assert.rejects(adapter.askModel({ ...alternate, ...change } as ModelProfile, input(), f.options), because('model'));
  }
  await assert.rejects(adapter.askModel(alternate, input(), {}), because('offline'));
  await assert.rejects(adapter.askModel(alternate, input(), { ...f.options, proxyUrl: 'https://example.com/v1' }), because('offline'));
  await assert.rejects(adapter.askModel(alternate, { ...input(), instructions: ' ' }, f.options), because('failed'));
  await assert.rejects(adapter.askModel(alternate, { ...input(), context: '가'.repeat(32_000) }, f.options), because('failed'));
  await assert.rejects(adapter.askModel(alternate, input(AbortSignal.abort()), f.options), because('aborted'));
  await assert.rejects(f.seen());
});

test('the requested profile supplies the timeout without the legacy override', async (t) => {
  const f = await codex(t, '', alternate.model, null);
  const { timeoutMs: _, ...options } = f.options;
  const started = performance.now();
  await assert.rejects(adapter.askModel({ ...alternate, timeoutMs: 400 }, input(), options), because('timeout'));
  assert.ok(performance.now() - started < 2500);
  assert.ok(await gone((await f.seen()).pid));
});

test('a different reported model or tier receives no dialogue turn', async (t) => {
  for (const [model, tier] of [['fixture-different', null], [alternate.model, 'priority']] as const) {
    const f = await codex(t, "answer('네');", model, tier);
    await assert.rejects(adapter.askModel(alternate, input(), f.options), because('model'));
    assert.equal((await f.seen()).asked.some(({ method }: { method: string }) => method === 'turn/start'), false);
  }
  const missingFastTier = await codex(t, "answer('네');", adapter.DIALOGUE_PROFILE.model, null);
  await assert.rejects(adapter.askModel(adapter.DIALOGUE_PROFILE, input(), missingFastTier.options), because('model'));
  assert.equal((await missingFastTier.seen()).asked.some(({ method }: { method: string }) => method === 'turn/start'), false);
});

test('a runner cannot replace the selected model after a dialogue turn starts', async (t) => {
  const moved = await codex(t, "tell('model/rerouted', { toModel: 'fixture-different' }); answer('네');", alternate.model, null);
  await assert.rejects(adapter.askModel(alternate, input(), moved.options), because('model', /fixture-different/));
  assert.equal((await moved.seen()).asked.filter(({ method }: { method: string }) => method === 'turn/start').length, 1);
});

test('a runner cannot return dialogue after using web, shell or files', async (t) => {
  for (const type of ['webSearch', 'commandExecution', 'fileChange', 'mcpToolCall']) {
    const ranTool = await codex(t, `tell('item/started', { item: { type: '${type}' } }); answer('네');`, alternate.model, null);
    await assert.rejects(adapter.askModel(alternate, input(), ranTool.options), because('failed', /도구/));
  }
});

test('an explicit mock model switch receives the same opening and grounded memory', async (t) => {
  const opening = '납기를 이틀 줄이고 싶어';
  const text = '검사는 줄이면 안 돼';
  const first = recordSaid(beginDialogue('fixture-board'), { text: opening, rev: 1, allowed: true, state: 'settled' });
  const ledger = recordSaid(first, { text, rev: 1, allowed: true, state: 'settled' });
  const { dialogue, refused } = applyNotes({ ...ledger, notes: [] }, { base: ledger.v, ops: [
    { op: 'add', kind: 'constraint', from: [ledger.said[1].id], text, quote: text, nodes: [] },
  ] });
  assert.deepEqual(refused, []);
  const pending = { ...dialogue, ...recordSaid(dialogue, { text: '선택지는 뭐야?', rev: 1, allowed: true }) };
  const context = (data: typeof dialogue) => ({ ...selectDialogue(data), notes: selectDialogueNotes(data) });
  const initial = context(pending);
  const firstRunner = await codex(t, "answer('검사를 유지합니다');");
  const firstResult = await adapter.askModel(adapter.DIALOGUE_PROFILE, { ...input(), context: JSON.stringify(initial) }, firstRunner.options);
  const answered = recordAnswer(pending, { to: initial.now.map(({ id }) => id), text: firstResult.text, rev: 1 });
  const next = context({ ...pending, ...recordSaid(answered, { text: '그럼 뭐가 먼저야?', rev: 1, allowed: true }) });
  const nextRunner = await codex(t, "answer('절단부터 봅니다');", alternate.model, null);
  const secondResult = await adapter.askModel(alternate, { ...input(), context: JSON.stringify(next) }, nextRunner.options);
  assert.equal(secondResult.model, alternate.model);

  const sent = async (runner: typeof firstRunner) => {
    const { asked } = await runner.seen();
    return JSON.parse(asked.find(({ method }: { method: string }) => method === 'turn/start').params.input[0].text);
  };
  const firstSent = await sent(firstRunner), nextSent = await sent(nextRunner);
  assert.equal(firstSent.opening.text, opening);
  assert.equal(firstSent.notes[0].quote, text);
  assert.deepEqual(nextSent.opening, firstSent.opening);
  assert.deepEqual(nextSent.notes, firstSent.notes);
  assert.equal(nextSent.now[0].text, '그럼 뭐가 먼저야?');
  assert.ok(nextSent.before.some((event: { text: string }) => event.text === firstResult.text));
});

test('no dialogue answer is accepted before the runner confirms the requested thread', async (t) => {
  const f = await codex(t, "answer('네');", alternate.model, null);
  const executable = f.options.executable!;
  const program = await readFile(executable, 'utf8');
  await writeFile(executable, program.replace("if (method === 'initialize') say({ id, result: {} });",
    "if (method === 'initialize') { answer('확인 전 답'); process.stdin.destroy(); }"));
  await assert.rejects(adapter.askModel(alternate, input(), f.options), because('failed'));
  assert.equal((await f.seen()).asked.some(({ method }: { method: string }) => method === 'turn/start'), false);
});
