import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { automationMessageText, normalizeNode, runState, runView, tr, type AppLocale, type FlowDoc, type RunDetail, type StepPacket } from '@aflow/core';
import { createAdapter } from './adapters/index.ts';
import { authorModelError, authorModelProblem } from './author-language.ts';
import { askHelp } from './helper.ts';
import { withLocale } from './language.ts';
import { modelFlags } from './models.ts';
import { cliPlanner, Planner } from './planner.ts';
import { createRoomModel } from './room-model.ts';
import { Runner } from './runner.ts';
import { Store } from './store.ts';

const selection = { agent: 'codex', model: 'external/model' } as const;
const missingExecutable = '/anthill-test-no-codex';
const doc: FlowDoc = {
  flow: { id: 'model-locale', title: '검토', rev: 0, mode: 'concept', layout: 'LR', created_at: '', updated_at: '' },
  nodes: [normalizeNode({ id: 'report', title: '보고서', kind: 'agent', ...selection })],
  edges: [],
};

test('an English automation records the OpenCodex connection guide in English', { timeout: 2000 }, async t => {
  const store = new Store(':memory:');
  store.saveDoc(doc);
  let finish!: (detail: RunDetail) => void;
  const failed = new Promise<RunDetail>(resolve => { finish = resolve; });
  const runner = new Runner(store, {
    executables: { codex: missingExecutable }, proxyUrl: '',
    onChange: detail => { if (detail.run.status === 'failed') finish(detail); },
  });
  t.after(async () => { await runner.close(); store.close(); });

  withLocale('fr', () => runner.create(runView(doc), {}, 'fixture', undefined, {
    agents: ['codex'], automated: true, locale: 'en',
  }));

  const { run, steps } = await failed;
  assert.equal(run.automated, true);
  assert.equal(run.locale, 'en');
  assert.equal(steps.find(step => step.node_id === 'report')?.error,
    'Couldn’t use external/model because OpenCodex was unreachable. Enable OpenCodex under “Codex connection” in Settings or choose another model.');
});

test('model selection validation uses the step language outside the runner', async () => {
  const packet: StepPacket = {
    run_id: 'r', node_id: 'report', visit: 1, lease_token: 'lease', lease_until: '',
    kind: 'agent', title: '보고서', instructions: '', inputs: {}, output_schema: null,
    locale: 'en', model: '--invalid', skills: [], tools_allow: [], tools_deny: [], submit_hint: '',
  };
  const run = createAdapter('codex', missingExecutable, '');
  const result = await withLocale('fr', () => run(packet, { cwd: '.', timeoutMs: 1000 }));
  assert.deepEqual(result, {
    raw: '', error: 'Invalid model name: --invalid',
    errorText: { source: '모델 이름이 올바르지 않습니다: {0}', values: ['--invalid'] },
  });
});

test('translated model flag errors keep the exact selection as a message value', () => {
  const effort = '사용자 {0} 입력';
  assert.throws(() => withLocale('ja', () => modelFlags('codex', { effort }, '')), error => {
    assert.ok(error instanceof Error);
    const problem = authorModelProblem(error.message, true);
    assert.deepEqual(problem, { source: '추론 강도가 올바르지 않습니다: {0}', values: [effort] });
    assert.equal(automationMessageText(problem!, (source, ...values) => tr('en', source, ...values)),
      'Invalid reasoning effort: 사용자 {0} 입력');
    return true;
  });
});

test('only adapter-generated model diagnostics carry translation metadata', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'anthill-stderr-locale-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const executable = join(directory, 'fixture');
  const packet: StepPacket = {
    run_id: 'r', node_id: 'report', visit: 1, lease_token: 'lease', lease_until: '',
    kind: 'agent', title: '보고서', instructions: '', inputs: {}, output_schema: null,
    locale: 'en', skills: [], tools_allow: [], tools_deny: [], submit_hint: '',
  };
  const run = createAdapter('claude', executable, '');
  const report = (stderr: string) => {
    writeFileSync(executable, "#!/bin/sh\nprintf '%s' '" + stderr + "' >&2\nexit 1\n", { mode: 0o755 });
    return run(packet, { cwd: directory, timeoutMs: 1000 });
  };
  for (const stderr of [
    'Invalid model name: manual note {0}\nsecond line',
    'OpenCodex에 연결할 수 없어 external/model 모델을 쓰지 못했습니다. 설정의 ‘Codex 연결’에서 OpenCodex를 고르고 켜거나, 다른 모델을 고르세요.\n',
    'Claude에 로그인되어 있지 않습니다. 터미널에서 로그인한 뒤 다시 시도하세요.',
    'Failed to parse input at line 401: 사용자 메모 {0}',
    'Failed to parse input at column 403: 사용자 메모 {0}',
    'Failed to parse input at offset 429: 사용자 메모 {0}',
    '프로세스가 SIGTERM 신호로 종료되었습니다.',
  ]) {
    assert.deepEqual(await report(stderr), { raw: '', error: stderr });
  }
  assert.deepEqual(await report('Error: Not logged in'), {
    raw: '', error: 'You’re not signed in to Claude. Sign in from Terminal and try again.',
    errorText: { source: '{0}에 로그인되어 있지 않습니다. 터미널에서 로그인한 뒤 다시 시도하세요.', values: ['Claude'] },
  });
  assert.equal((await report('API Error: 401 {"type":"authentication_error"}')).error,
    'You’re not signed in to Claude. Sign in from Terminal and try again.');
  assert.equal((await report('HTTP/1.1 403 Forbidden')).error,
    'Your Claude account blocked the request. Check the account in Terminal or choose another model.');
  assert.equal((await report('unexpected status 429 Too Many Requests')).error,
    'The Claude usage limit was reached. Try again later or choose another model.');
  assert.equal((await report('API Error: Request rejected (429) · synthetic')).error,
    'The Claude usage limit was reached. Try again later or choose another model.');
});

function claudeFailure(t: TestContext, script: string, locale: AppLocale): Promise<RunDetail> {
  const directory = mkdtempSync(join(tmpdir(), 'anthill-claude-failure-'));
  const executable = join(directory, 'fixture');
  writeFileSync(executable, '#!/bin/sh\n' + script + '\n', { mode: 0o755 });
  const flow: FlowDoc = { ...doc, nodes: [normalizeNode({ id: 'report', title: '보고서', kind: 'agent', agent: 'claude' })] };
  const store = new Store(':memory:');
  store.saveDoc(flow);
  let finish!: (detail: RunDetail) => void;
  const failed = new Promise<RunDetail>(resolve => { finish = resolve; });
  const runner = new Runner(store, {
    cwd: directory, executables: { claude: executable }, proxyUrl: '',
    onChange: detail => { if (detail.run.status === 'failed') finish(detail); },
  });
  t.after(async () => { await runner.close(); store.close(); rmSync(directory, { recursive: true, force: true }); });
  runner.create(runView(flow), {}, 'fixture', undefined, { agents: ['claude'], automated: true, locale });
  return failed;
}

test('multiline Claude stderr resembling the OpenCodex guide stays raw in an automation', { timeout: 2000 }, async t => {
  const firstLine = 'OpenCodex에 연결할 수 없어 사용자 메모 {0}';
  const stderr = firstLine + '\n두 번째 줄 {1} 모델을 쓰지 못했습니다. 설정의 ‘Codex 연결’에서 OpenCodex를 고르고 켜거나, 다른 모델을 고르세요.';
  const detail = await claudeFailure(t, "printf '%s' '" + stderr + "' >&2\nexit 1", 'fr');
  const step = detail.steps.find(one => one.node_id === 'report')!;
  assert.deepEqual([step.error, step.errorText], [stderr, undefined]);
  assert.deepEqual(detail.events.find(one => one.type === 'step_submitted')?.payload, { error: stderr, attempt: 1 });
  for (const type of ['step_failed', 'run_failed']) {
    assert.deepEqual(detail.events.find(one => one.type === type)?.payload, { reason: stderr });
  }
  const english = automationMessageText(runState(detail).noteText!, (source, ...values) => tr('en', source, ...values));
  assert.ok(english.includes(firstLine));
  assert.doesNotMatch(english, /OpenCodex was unreachable/);
  assert.equal(authorModelProblem(stderr), undefined);
  assert.equal(withLocale('fr', () => authorModelError(stderr)), stderr);
});

test('a numbered stderr diagnostic survives a Korean automation unchanged', { timeout: 2000 }, async t => {
  const stderr = 'Failed to parse input at line 401: 사용자 메모 {0}';
  const detail = await claudeFailure(t, "printf '%s' '" + stderr + "' >&2\nexit 1", 'ko');
  const step = detail.steps.find(one => one.node_id === 'report')!;
  assert.deepEqual([step.error, step.errorText], [stderr, undefined]);
  assert.deepEqual(detail.events.find(event => event.type === 'run_failed')?.payload, { reason: stderr });
  const english = automationMessageText(runState(detail).noteText!, (source, ...values) => tr('en', source, ...values));
  assert.ok(english.includes(stderr));
});

for (const [scenario, script, korean, english] of [
  ['exit code', 'exit 7', 'CLI 종료 코드: 7', 'CLI exit code 7'],
  ['signal', 'kill -TERM $$', '프로세스가 SIGTERM 신호로 종료되었습니다.', 'The process was terminated by signal SIGTERM.'],
  ['empty stdout', 'exit 0', 'Claude가 답을 남기지 않고 끝났습니다. 다시 시도하거나 다른 모델을 고르세요.',
    'Claude ended without a reply. Try again or choose another model.'],
  ['empty answer', "printf '%s' '{\"structured_output\":{\"answer\":\"\",\"locale\":\"ko\"}}'", '빈 답을 받았습니다.', 'The response was empty.'],
]) {
  test('a Korean automation retains translatable CLI failure details for ' + scenario, { timeout: 2000 }, async t => {
    const detail = await claudeFailure(t, script, 'ko');
    const step = detail.steps.find(one => one.node_id === 'report')!;
    assert.equal(step.error, korean);
    assert.ok(step.errorText);
    assert.equal(automationMessageText(step.errorText, (source, ...values) => tr('en', source, ...values)), english);
    assert.deepEqual(detail.events.find(event => event.type === 'step_submitted')?.payload,
      { error: korean, errorText: step.errorText, attempt: 1 });
    for (const type of ['step_failed', 'run_failed']) {
      assert.deepEqual(detail.events.find(event => event.type === type)?.payload, { reason: korean, reasonText: step.errorText });
    }
    const note = automationMessageText(runState(detail).noteText!, (source, ...values) => tr('en', source, ...values));
    assert.ok(note.includes(english));
  });
}

test('known model diagnostics are reusable while similar log text stays opaque', () => {
  const login = 'Claude에 로그인되어 있지 않습니다. 터미널에서 로그인한 뒤 다시 시도하세요.';
  const problem = authorModelProblem(login);
  assert.ok(problem);
  assert.equal(automationMessageText(problem), login);
  assert.equal(automationMessageText(problem, (source, ...values) => tr('en', source, ...values)),
    'You’re not signed in to Claude. Sign in from Terminal and try again.');
  assert.equal(authorModelProblem(login + ' 사용자 메모 {0}'), undefined);
  const missing = '이 Mac에서 Grok을 찾지 못했습니다. 설치되어 있는지 확인하세요.';
  assert.equal(withLocale('ko', () => authorModelError(missing)), missing);
  assert.equal(withLocale('en', () => authorModelError(missing)), 'Couldn’t find Grok on this Mac. Check that it’s installed.');
});

test('missing CLI diagnostics keep the original Korean wording and their English translation', () => {
  for (const [name, object] of [['Codex', 'Codex를'], ['Claude', 'Claude를'], ['Grok', 'Grok을']]) {
    const korean = '이 Mac에서 ' + object + ' 찾지 못했습니다. 설치되어 있는지 확인하세요.';
    const english = 'Couldn’t find ' + name + ' on this Mac. Check that it’s installed.';
    const problem = authorModelProblem(korean);
    assert.ok(problem);
    assert.equal(automationMessageText(problem), korean);
    assert.equal(automationMessageText(problem, (source, ...values) => tr('en', source, ...values)), english);
  }
});

test('authoring and help still display the OpenCodex connection guide in the request language', async () => {
  const ask = cliPlanner({ executables: { codex: missingExecutable }, proxyUrl: '' });
  const planner = new Planner(ask);
  const message = 'Le modèle external/model est inutilisable, car OpenCodex est inaccessible. Activez OpenCodex dans « Connexion Codex » dans les paramètres ou choisissez un autre modèle.';
  await assert.rejects(withLocale('fr', () => planner.polish(doc, [], 'A report', selection, new AbortController().signal)),
    { status: 502, message });
  await assert.rejects(withLocale('en', () => askHelp(ask, selection, 'How do I make a report?', [], '', undefined, 'fr')),
    { status: 502, message });
});

test('an unreachable OpenCodex stays an offline result for room mentions', async () => {
  const room = createRoomModel({ proxyUrl: 'http://127.0.0.1:1/v1', proxy: '' });
  const result = await withLocale('en', () => room('Codex', { title: 'Report', history: [], question: 'Can you help?' },
    new AbortController().signal, selection));
  assert.deepEqual(result, { status: 'offline' });
});
