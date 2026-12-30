import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { automationMessageText, normalizeEdge, normalizeNode, runState, runView, tr, type AutomationMessage, type FlowDoc, type FlowNode } from '@aflow/core';
import type { RunAgent } from './adapters/index.ts';
import { Automations, type AutomationNews } from './automations.ts';
import { FileStore } from './files.ts';
import { Machines } from './machines.ts';
import { Runs } from './runs.ts';
import type { ProcessResult } from './process.ts';
import { decrypt, receiver } from './push.fixture.ts';
import { Runner } from './runner.ts';
import { Store, type StoredStep } from './store.ts';

const errorSource = '템플릿 경로 {0}을 찾을 수 없습니다.';
const missingPath = 'inputs.recipient.original';
const title = '전송 단계 {0}';

function fixture(t: TestContext, node: Partial<FlowNode>, id = 'stage', options?: ConstructorParameters<typeof Runner>[1]) {
  const folder = mkdtempSync(join(tmpdir(), 'anthill-step-error-'));
  const database = join(folder, 'fixture.db'), executable = join(folder, 'fixture');
  writeFileSync(executable, 'fixture metadata only, never run', { mode: 0o755 });
  const doc: FlowDoc = {
    flow: { id: 'sample', title: '보드 {0}', rev: 0, mode: 'concept', layout: 'LR', created_at: '', updated_at: '' },
    nodes: [normalizeNode({ id, title, ...node } as FlowNode)],
    edges: [],
  };
  if (doc.nodes[0].kind === 'task') doc.nodes[0].run = [executable, ...(node.run ?? [])];
  const open = () => {
    const store = new Store(database), files = new FileStore(join(folder, 'files'));
    const runner = new Runner(store, { cwd: folder, executables: { claude: executable, codex: join(folder, 'missing-codex') }, files, ...options });
    const machines = new Machines(store, { now: Date.now, files, imagesDir: join(folder, 'images'), opencodex: () => false, onRun: () => {}, onDoing: () => {}, changed: () => {}, came: () => {}, onActivity: () => {}, allowedOf: () => undefined });
    const runs = new Runs(store, runner, machines, files);
    return { store, runner, runs, close: async () => { machines.close(); await runs.close(); store.close(); } };
  };
  let fixture = open();
  fixture.store.saveDoc(doc);
  t.after(async () => { await fixture.close(); rmSync(folder, { recursive: true, force: true }); });
  const reopen = async () => {
    await fixture.close();
    fixture = open();
    fixture.runs.recover();
  };
  return { folder, doc, get store() { return fixture.store; }, get runner() { return fixture.runner; }, get runs() { return fixture.runs; }, reopen };
}

test('a Korean automation persists the missing input reason and its translation source', async t => {
  const h = fixture(t, { kind: 'task', run: ['{{' + missingPath + '}}'] });
  const auto = new Automations(h.store, h.runs, { snapshot: () => runView(h.doc), changed: () => {},
    tell: () => {}, quiet: () => {} });
  const target = await auto.create({ flow_id: h.doc.flow.id, locale: 'ko',
    trigger: { kind: 'time', schedule: { every: 'minutes', minutes: 15 } } }, 'fixture');
  auto.runNow(target.id);
  const [past] = (await auto.detail(target.id)).past;
  await auto.close();
  await h.reopen();
  const detail = h.runner.get(past.run_id!);
  const reason = tr('ko', errorSource, missingPath), reasonText = { source: errorSource, values: [missingPath] };
  assert.deepEqual([detail.run.locale, detail.run.status], ['ko', 'failed']);
  for (const type of ['run_failed', 'step_failed']) {
    const event = detail.events.find(event => event.type === type)!;
    assert.deepEqual([event.node_id, event.visit, event.payload], ['stage', 1, { reason, reasonText }]);
  }
});

test('a Korean automation keeps the OpenCodex failure available to an English UI', { timeout: 2000 }, async t => {
  const model = 'external/model';
  const reason = 'OpenCodex에 연결할 수 없어 external/model 모델을 쓰지 못했습니다. 설정의 ‘Codex 연결’에서 OpenCodex를 고르고 켜거나, 다른 모델을 고르세요.';
  const reasonText = {
    source: 'OpenCodex에 연결할 수 없어 {0} 모델을 쓰지 못했습니다. 설정의 ‘Codex 연결’에서 OpenCodex를 고르고 켜거나, 다른 모델을 고르세요.',
    values: [model],
  };
  const englishReason = 'Couldn’t use external/model because OpenCodex was unreachable. Enable OpenCodex under “Codex connection” in Settings or choose another model.';
  let auto: Automations, failed!: () => void;
  const failure = new Promise<void>(resolve => { failed = resolve; });
  const h = fixture(t, { kind: 'agent', agent: 'codex', model, retry_max: 2 }, 'stage', {
    proxyUrl: '', onChange: detail => auto.told(detail),
  });
  auto = new Automations(h.store, h.runs, { snapshot: () => runView(h.doc), changed: () => {},
    tell: () => failed(), quiet: () => {} });
  const target = await auto.create({ flow_id: h.doc.flow.id, locale: 'ko',
    trigger: { kind: 'time', schedule: { every: 'minutes', minutes: 15 } } }, 'fixture');
  auto.runNow(target.id);
  await failure;
  const { automation, past: [past] } = await auto.detail(target.id);
  await auto.close();
  await h.reopen();
  const detail = h.runner.get(past.run_id!);
  const step = detail.steps.find(one => one.node_id === 'stage')!;
  const english = (message: AutomationMessage) => automationMessageText(message, (source, ...values) => tr('en', source, ...values));

  assert.deepEqual([detail.run.automated, detail.run.locale, step.status, step.error, step.errorText],
    [true, 'ko', 'failed', reason, reasonText]);
  assert.equal(english(step.errorText!), englishReason);
  for (const type of ['run_failed', 'step_failed', 'step_retry']) {
    const payload = detail.events.find(event => event.type === type)!.payload as { reason: string; reasonText: typeof reasonText };
    assert.deepEqual([payload.reason, payload.reasonText], [reason, reasonText]);
    assert.equal(english(payload.reasonText), englishReason);
  }
  const submitted = detail.events.find(event => event.type === 'step_submitted')!.payload as { error: string; errorText: typeof reasonText };
  assert.deepEqual([submitted.error, submitted.errorText], [reason, reasonText]);
  assert.equal(english(submitted.errorText), englishReason);
  for (const summary of [runState(detail), automation, past]) {
    assert.equal(summary.state, 'failed');
    const note = english(summary.noteText!);
    assert.ok(note.includes(englishReason));
    assert.ok(note.includes(title));
  }
});

test('a completed manual concept run persists the provenance of generated endpoint titles', async t => {
  const h = fixture(t, { kind: 'agent', agent: 'manual', title: '시작' });
  const runId = h.runner.create(runView(h.doc), {}, 'fixture', undefined, { locale: 'en' }).run.id;
  const packet = h.runner.next(runId, 'fixture').packet!;
  const output = { answer: '작업 결과', original: '원문 {0}' };
  h.runner.submit(runId, packet.node_id, 'fixture', { lease_token: packet.lease_token, submission_id: randomUUID(), output });
  await h.reopen();
  const completed = h.runner.get(runId);
  assert.deepEqual([completed.run.status, completed.run.locale], ['completed', 'en']);
  assert.deepEqual(completed.snapshot, runView(h.doc));
  assert.deepEqual(completed.steps.find(step => step.node_id === 'stage')?.output, output);
});

test('a missing command input keeps its original path through storage and mock delivery', async t => {
  const h = fixture(t, { kind: 'task', run: ['{{' + missingPath + '}}'] });
  const news: AutomationNews[] = [];
  const auto = new Automations(h.store, h.runs, { snapshot: () => runView(h.doc), changed: () => {},
    tell: one => { news.push(one); }, quiet: () => {} });
  const target = await auto.create({ flow_id: h.doc.flow.id, locale: 'ja', trigger: { kind: 'time', schedule: { every: 'minutes', minutes: 15 } } }, 'fixture');
  auto.runNow(target.id);
  const [past] = (await auto.detail(target.id)).past, runId = past.run_id!;
  const errorText = { source: errorSource, values: [missingPath] };
  const check = () => {
    const detail = h.runner.get(runId), step = detail.steps.find(one => one.node_id === 'stage')!;
    assert.deepEqual([detail.run.automated, detail.run.locale, step.error, step.errorText],
      [true, 'ja', tr('ja', errorSource, missingPath), errorText]);
    return detail;
  };
  check();
  await auto.close();
  await h.reopen();
  const restored = check();
  const note = runState(restored).noteText!;
  const es = automationMessageText(note, (source, ...values) => tr('es', source, ...values));
  assert.ok(es.includes(tr('es', errorSource, missingPath)));
  assert.ok(es.includes(title));

  const english = receiver('https://fcm.googleapis.com/runner-en'), french = receiver('https://fcm.googleapis.com/runner-fr');
  const out = new Map<string, { title: string; body: string }>();
  const push = h.store.push({ keyFile: join(h.folder, 'push.pem'), fetch: async (address, init) => {
    const url = String(address), device = url === english.subscription.endpoint ? english : french;
    out.set(url, decrypt(Buffer.from(init!.body as Uint8Array), device));
    return new Response(null, { status: 201 });
  } });
  try {
    push.add({ subscription: english.subscription, locale: 'en', name: 'English' });
    push.add({ subscription: french.subscription, locale: 'fr', name: 'Français' });
    push.tell(news[0]);
    await push.resume();
    for (const [locale, device] of [['en', english], ['fr', french]] as const) {
      const message = out.get(device.subscription.endpoint)!;
      assert.equal(message.title, '보드 {0}');
      assert.ok(message.body.includes(tr(locale, errorSource, missingPath)));
      assert.ok(message.body.includes(title));
    }
  } finally { await push.close(); }
});

test('rejecting a reapproval records the new reason and clears the earlier command diagnostic', async t => {
  const h = fixture(t, { kind: 'task', run: [] });
  const { run, approvals } = h.runner.create(runView(h.doc), {}, 'fixture', undefined, { locale: 'ja' });
  const detail = h.store.run(run.id)!;
  const step = detail.steps.find(one => one.node_id === 'stage')!;
  step.error = tr('ja', errorSource, missingPath);
  step.errorText = { source: errorSource, values: [missingPath] };
  h.store.saveRun(detail, [], detail.events.length);
  const after = h.runner.decide(run.id, 'stage', 'fixture', 'rejected', approvals[0].args_hash, 1);
  assert.deepEqual(after.steps.find(one => one.node_id === 'stage')?.errorText, { source: '명령 승인이 거절되었습니다.' });
});

test('a Korean submission rejection retains each validation issue for the viewer', t => {
  const h = fixture(t, { kind: 'agent', agent: 'manual', output_schema: {
    type: 'object', required: ['필수 {0}'], properties: { count: { type: 'number' }, choice: { enum: ['원문 {1}'] } },
  } });
  const run = h.runner.create(runView(h.doc), {}, 'fixture', undefined, { locale: 'ko' }).run;
  const packet = h.runner.next(run.id, 'fixture').packet!;
  const verdict = h.runner.submit(run.id, packet.node_id, 'fixture', {
    lease_token: packet.lease_token, submission_id: randomUUID(), output: { count: '문자', choice: '다른 선택' },
  });
  const reason = '$.필수 {0}: 필수 항목입니다.; $.count: 기대한 타입은 number이고 실제 타입은 string입니다.; $.choice: ["원문 {1}"] 중 하나여야 합니다.';
  assert.deepEqual([verdict.accepted, verdict.reason], [false, reason]);
  const step = verdict.run.steps.find(one => one.node_id === 'stage')!;
  assert.deepEqual([step.status, step.attempt], ['claimed', 0]);
  const event = verdict.run.events.find(one => one.type === 'step_rejected')!;
  const payload = event.payload as { reason: string; reasonText?: AutomationMessage };
  assert.equal(payload.reason, reason);
  assert.ok(payload.reasonText);
  assert.equal(automationMessageText(payload.reasonText, (source, ...values) => tr('en', source, ...values)),
    '$.필수 {0}: required; $.count: expected number, got string; $.choice: must be one of ["원문 {1}"]');

  const withToken = h.runner.submit(run.id, packet.node_id, 'fixture', {
    lease_token: packet.lease_token, submission_id: randomUUID(), output: packet.lease_token,
  });
  const tokenReason = '제출 결과에 임대 토큰을 포함할 수 없습니다.';
  assert.deepEqual([withToken.accepted, withToken.reason], [false, tokenReason]);
  assert.deepEqual(withToken.run.events.findLast(one => one.type === 'step_rejected')?.payload,
    { reason: tokenReason, reasonText: { source: tokenReason } });
});

test('a missing folder at approval keeps the original path in the reapproval event', t => {
  let cwd = '';
  const h = fixture(t, { kind: 'task', run: [] }, 'stage', { folderOf: () => cwd });
  cwd = join(h.folder, '작업 폴더 {0}');
  mkdirSync(cwd);
  const { run, approvals: [approval] } = h.runner.create(runView(h.doc), {}, 'fixture', undefined, { locale: 'ko' });
  renameSync(cwd, join(h.folder, 'moved'));
  assert.throws(() => h.runner.decide(run.id, 'stage', 'fixture', 'approved', approval.args_hash, 1), { status: 409 });
  const detail = h.runner.get(run.id);
  assert.equal(detail.approvals.find(one => one.node_id === 'stage')?.requires_reapproval, true);
  const event = detail.events.find(one => one.type === 'command_identity_changed');
  const source = '이 보드에 연결한 폴더를 찾을 수 없습니다: {0}';
  const reasonText = { source, values: [cwd] };
  assert.deepEqual(event?.payload, { reason: '이 보드에 연결한 폴더를 찾을 수 없습니다: ' + cwd, reasonText });
  assert.equal(automationMessageText(reasonText, (message, ...values) => tr('en', message, ...values)),
    'The folder linked to this board could not be found: ' + cwd);
});

test('external errors that match a system key stay opaque through retry and success', async t => {
  const h = fixture(t, { kind: 'agent', agent: 'manual', retry_max: 2 });
  const run = h.runner.create(runView(h.doc), {}, 'fixture', undefined, { locale: 'ja' }).run;
  const submit = (data: { error: string } | { output: unknown }) => {
    const packet = h.runner.next(run.id, 'fixture').packet!;
    const active = h.runner.get(run.id).steps.find(one => one.node_id === 'stage')!;
    assert.deepEqual([active.error, active.errorText], [null, undefined]);
    return h.runner.submit(run.id, packet.node_id, 'fixture', { lease_token: packet.lease_token, submission_id: randomUUID(), ...data }).run;
  };
  const opaque = 'OpenCodex에 연결할 수 없어 external/model 모델을 쓰지 못했습니다. 설정의 ‘Codex 연결’에서 OpenCodex를 고르고 켜거나, 다른 모델을 고르세요.';
  const retried = submit({ error: opaque });
  const retry = retried.steps.find(one => one.node_id === 'stage')!;
  assert.deepEqual([retry.error, retry.errorText], [opaque, undefined]);
  assert.deepEqual(retried.events.find(event => event.type === 'step_submitted')?.payload, { error: opaque, attempt: 1 });
  assert.deepEqual(retried.events.find(event => event.type === 'step_retry')?.payload, { reason: opaque, attempt: 1 });
  assert.deepEqual(submit({ output: { answer: '원문 그대로' } }).steps.find(one => one.node_id === 'stage')?.errorText, undefined);
});

/** Simulate a reserved step or a process result without launching a command. */
function running(h: ReturnType<typeof fixture>, id: string): StoredStep {
  const detail = h.store.run(id)!;
  const step = detail.steps.find(one => one.node_id === 'stage')!;
  step.status = 'running';
  detail.run.status = 'running';
  h.store.saveRun(detail, [], detail.events.length);
  return step;
}

test('a recovered command keeps a localized check reason until a person confirms the current result', async t => {
  const h = fixture(t, { kind: 'task', run: [] });
  const start = () => h.runner.create(runView(h.doc), {}, 'fixture', undefined, { locale: 'ja' }).run.id;
  const complete = start(), fail = start();
  for (const id of [complete, fail]) running(h, id);
  await h.reopen();
  const source = '이전 서버에서 시작한 작업의 결과를 확인해야 합니다.';
  for (const id of [complete, fail]) {
    const detail = h.runner.get(id);
    const step = detail.steps.find(one => one.node_id === 'stage')!;
    assert.deepEqual([step.status, step.error, step.errorText], ['needs_check', tr('ja', source), { source }]);
    assert.deepEqual(detail.events.find(event => event.type === 'step_needs_check')?.payload,
      { reason: tr('ja', source), reasonText: { source } });
  }
  const checked = h.runner.confirm(complete, 'stage', 'fixture', 'done', 1).steps.find(one => one.node_id === 'stage')!;
  assert.deepEqual([checked.status, checked.error, checked.errorText], ['done', null, undefined]);
  const rejected = h.runner.confirm(fail, 'stage', 'fixture', 'failed', 1, source);
  const raw = rejected.steps.find(one => one.node_id === 'stage')!;
  assert.deepEqual([raw.status, raw.error, raw.errorText], ['failed', source, undefined]);
  assert.deepEqual(rejected.events.find(event => event.type === 'run_failed')?.payload, { reason: source });
});

test('mocked process results keep OS signals structured and never interpret stderr as a message key', t => {
  const h = fixture(t, { kind: 'task', run: [] });
  const start = () => h.runner.create(runView(h.doc), {}, 'fixture', undefined, { locale: 'ja' }).run.id;
  const signal = start(), standardError = start(), exit = start();
  const finish = Reflect.get(h.runner, 'finishTask').bind(h.runner) as (task: { step: StoredStep }, result: ProcessResult) => void;
  const source = '프로세스가 {0} 신호로 종료되었습니다.';
  const output = '실행 제한 시간을 넘겼습니다.';
  const result = (id: string, process: ProcessResult) => {
    finish({ step: running(h, id) }, process);
    return h.runner.get(id).steps.find(one => one.node_id === 'stage')!;
  };
  const signalled = result(signal, { stdout: '', stderr: '', code: null, started: true, error: '프로세스가 SIGTERM 신호로 종료되었습니다.' });
  assert.deepEqual([signalled.error, signalled.errorText], [tr('ja', source, 'SIGTERM'), { source, values: ['SIGTERM'] }]);
  const opaque = result(standardError, { stdout: '', stderr: output, code: 9, started: true });
  assert.deepEqual([opaque.error, opaque.errorText], [output, undefined]);
  const exited = result(exit, { stdout: '', stderr: '', code: 19, started: true });
  assert.deepEqual(exited.errorText, { source: '작업 종료 코드: {0}', values: ['19'] });
});

test('a person named auto is distinct from a model claimed by the runner', async t => {
  const h = fixture(t, { kind: 'agent', agent: 'claude', each: true });
  const create = () => h.runner.create(runView(h.doc), {}, 'fixture', undefined, { locale: 'ja' }).run.id;
  const manual = create(), automatic = create();
  assert.ok(h.runner.next(manual, 'auto').packet);
  h.runner.startAuto(automatic, ['claude']);
  await new Promise<void>(resolve => queueMicrotask(resolve));
  const claim = (id: string) => h.runner.get(id).events.find(event => event.type === 'step_claimed');
  assert.equal(claim(manual)?.actor, 'auto');
  assert.equal(claim(manual)?.actorKind, undefined);
  assert.equal(claim(automatic)?.actor, 'auto');
  assert.equal(claim(automatic)?.actorKind, 'model');
});

test('an empty per-item step keeps the system diagnostic without starting a model', async t => {
  const h = fixture(t, { kind: 'agent', agent: 'claude', each: true });
  const run = h.runner.create(runView(h.doc), {}, 'fixture', undefined, { locale: 'ja' }).run;
  h.runner.startAuto(run.id, ['claude']);
  for (let i = 0; i < 100 && h.runner.get(run.id).run.status !== 'failed'; i++) {
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  const source = '앞 단계의 결과에서 나눌 목록을 찾지 못했습니다. 앞 단계가 표나 번호 목록을 내게 하거나, ‘항목마다 따로’를 꺼 주세요.';
  const step = h.runner.get(run.id).steps.find(one => one.node_id === 'stage')!;
  assert.deepEqual([step.status, step.error, step.errorText], ['failed', tr('ja', source), { source }]);
});

test('per-item failures retain only the final attempt’s translation source', async t => {
  const h = fixture(t, { kind: 'agent', agent: 'codex' });
  const run = h.runner.create(runView(h.doc), {}, 'fixture', undefined, { locale: 'ko' }).run;
  const packet = h.runner.next(run.id, 'fixture').packet!;
  const item = { title: '항목 {0}', text: '사용자가 준 항목' };
  const source = '{0}에 로그인되어 있지 않습니다. 터미널에서 로그인한 뒤 다시 시도하세요.';
  const error = 'Codex에 로그인되어 있지 않습니다. 터미널에서 로그인한 뒤 다시 시도하세요.';
  const failure = { raw: '', error, errorText: { source, values: ['Codex'] } };
  type Result = Awaited<ReturnType<RunAgent>>;
  const each = Reflect.get(h.runner, 'oneByOne').bind(h.runner) as (
    step: typeof packet, agent: () => Promise<Result>, cwd: string, timeout: number, signal: AbortSignal, tell: () => void,
  ) => Promise<Result>;
  const attempt = (agent: () => Promise<Result>) => each({ ...packet, items: [item] }, agent, h.folder, 5000,
    new AbortController().signal, () => {});
  const english = (message: AutomationMessage) => automationMessageText(message, (source, ...values) => tr('en', source, ...values));

  const known = await attempt(async () => failure);
  assert.equal(known.error, '항목 1개를 하지 못했습니다. ' + error);
  assert.ok(english(known.errorText!).endsWith('You’re not signed in to Codex. Sign in from Terminal and try again.'));

  let attempts = 0;
  const userError = '원문 {0} ' + error;
  const opaque = await attempt(async () => ++attempts === 1 ? failure : { raw: '', error: userError });
  assert.ok(english(opaque.errorText!).endsWith(userError));
});

test('lease token redaction cannot be bypassed by the structured error arguments', async t => {
  const h = fixture(t, { kind: 'agent', agent: 'manual' });
  const run = h.runner.create(runView(h.doc), {}, 'fixture', undefined, { locale: 'ja' }).run;
  const packet = h.runner.next(run.id, 'fixture').packet!;
  const errorText = { source: errorSource, values: [packet.lease_token] };
  const invoke = Reflect.get(h.runner, 'recordSubmission').bind(h.runner) as (
    id: string, nodeId: string, actor: string,
    submission: { lease_token: string; submission_id: string; error: string },
    automatic: boolean, metadata: typeof errorText,
  ) => { run: ReturnType<Runner['get']> };
  const result = invoke(run.id, packet.node_id, 'fixture', {
    lease_token: packet.lease_token, submission_id: randomUUID(), error: tr('ja', errorSource, packet.lease_token),
  }, true, errorText).run;
  const step = result.steps.find(one => one.node_id === 'stage')!;
  assert.equal(step.errorText, undefined);
  assert.equal(step.error, tr('ja', errorSource, tr('ja', '[임대 토큰 삭제]')));
  assert.ok(!JSON.stringify(result).includes(packet.lease_token));
});

test('a result an outside agent hands to an automation is held to its language, and may be handed in again', t => {
  const html = (lang: string) => '<?xml version="1.0"?><html lang="' + lang + '"><body></body></html>';
  for (const [automated, output, accepted] of [
    [true, { locale: 'fr', answer: 'Bonjour' }, false],
    [true, { locale: 'de-DE', answer: 'Guten Tag' }, false],
    [true, { answer: 'x', made: { kind: 'table', locale: 'fr' } }, false],
    [true, { locale: 'ko', answer: '요약', parts: [{ title: '하나', text: '안녕' }, { locale: 'fr', title: 'premier', text: 'Bonjour' }] }, false],
    [true, { locale: 'ko', answer: '요약', parts: [{ locale: 'ko', title: '하나', text: '안녕' }] }, true],
    [true, { answer: 'x', made: { kind: 'cards', locale: 'ko', items: [{ locale: 'fr', title: 'Mer' }] } }, false],
    [true, { answer: 'x', made: { kind: 'page', html: html('fr') } }, false],
    [true, { answer: 'x', made: { kind: 'page', locale: 'ko', html: '```html\n' + html('fr') + '\n```' } }, false],
    [true, { answer: 'x', made: { kind: 'page', locale: 'ko', html: '```html\n' + html('ko') + '\n```' } }, true],
    [true, { answer: 'x', made: { kind: 'page', locale: 'ko', html: html('ko-KR') } }, true],
    [true, { locale: 'ko-KR', answer: '안녕하세요' }, true],
    [true, { locale: null, answer: '안녕하세요' }, true],
    [true, { answer: '안녕하세요' }, true],
    [true, '안녕하세요', true],
    [undefined, { locale: 'fr', answer: 'Bonjour' }, true],
  ] as const) {
    const h = fixture(t, { kind: 'agent', agent: 'manual' }), about = JSON.stringify([automated, output]);
    const run = h.runner.create(runView(h.doc), {}, 'fixture', undefined, { locale: 'ko', automated }).run;
    const packet = h.runner.next(run.id, 'fixture').packet!, hand = (output: unknown) =>
      h.runner.submit(run.id, packet.node_id, 'fixture', { lease_token: packet.lease_token, submission_id: randomUUID(), output });
    const verdict = hand(output);
    assert.equal(verdict.accepted, accepted, about);
    if (accepted) continue;
    assert.equal(verdict.reason, '결과물 언어가 자동화에서 정한 언어와 다릅니다.');
    assert.equal(verdict.run.steps.find(one => one.node_id === 'stage')?.status, 'claimed');
    assert.equal(hand({ locale: 'ko', answer: '안녕하세요' }).accepted, true);
  }
});

test('a form of the person’s own may use the word locale for anything', t => {
  const h = fixture(t, { kind: 'agent', agent: 'manual', output_schema: { type: 'object', properties: { locale: { type: 'string' } } } });
  const run = h.runner.create(runView(h.doc), {}, 'fixture', undefined, { locale: 'ko', automated: true }).run, packet = h.runner.next(run.id, 'fixture').packet!;
  assert.equal(h.runner.submit(run.id, packet.node_id, 'fixture', { lease_token: packet.lease_token, submission_id: randomUUID(), output: { locale: 'fr' } }).accepted, true);
});

test('an automation that began before runs had a language holds outside agents to Korean', async t => {
  const h = fixture(t, { kind: 'agent', agent: 'manual' });
  const auto = new Automations(h.store, h.runs, { snapshot: () => runView(h.doc), changed: () => {}, tell: () => {}, quiet: () => {} });
  const { id } = await auto.create({ flow_id: h.doc.flow.id, locale: 'ko', trigger: { kind: 'time', schedule: { every: 'minutes', minutes: 15 } } }, 'fixture');
  auto.runNow(id);
  const runId = (await auto.detail(id)).past[0].run_id!;
  await auto.close();
  const old = new DatabaseSync(join(h.folder, 'fixture.db'));
  old.exec('DELETE FROM run_locales');
  old.close();
  await h.reopen();
  const packet = h.runner.next(runId, 'fixture').packet!;
  assert.deepEqual([h.runner.get(runId).run.automated, packet.automated, packet.locale], [undefined, true, 'ko']);
  const hand = (output: unknown) => h.runner.submit(runId, packet.node_id, 'fixture', { lease_token: packet.lease_token, submission_id: randomUUID(), output });
  const verdict = hand({ locale: 'fr', answer: 'Bonjour' });
  assert.deepEqual([verdict.accepted, verdict.reason], [false, '결과물 언어가 자동화에서 정한 언어와 다릅니다.']);
  assert.equal(hand({ answer: '안녕하세요' }).accepted, true);
});
