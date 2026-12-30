import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import {
  automationMessageText, lint, lintIssueText, normalizeEdge, normalizeNode, runState, runView, tr,
  type AppLocale, type AutomationMessage, type FlowDoc, type FlowNode, type RunDetail, type StepVisit,
} from '@aflow/core';
import { allowedNow, gatesOf, type Allowed } from './automation-gates.ts';
import { Automations, type AutomationNews } from './automations.ts';
import { inspectCommand } from './commands.ts';
import { ApiError } from './errors.ts';
import { FileStore } from './files.ts';
import { Machines } from './machines.ts';
import { Runs } from './runs.ts';
import { withLocale } from './language.ts';
import { decrypt, receiver } from './push.fixture.ts';
import { Runner } from './runner.ts';
import { Store } from './store.ts';

const daily = (at: string) => ({ kind: 'time', schedule: { every: 'week', days: [0, 1, 2, 3, 4, 5, 6], at } } as const);
const format = (locale: AppLocale) => (source: string, ...values: (string | number)[]) => tr(locale, source, ...values);

function board(nodes: Partial<FlowNode>[], edges: [string, string, string?][]): FlowDoc {
  return { flow: { id: 'demo', title: '원문 {0}', layout: 'LR', rev: 0, mode: 'concept', created_at: '', updated_at: '' },
    nodes: nodes.map(node => normalizeNode(node as FlowNode)),
    edges: edges.map(([source, target, when], i) => normalizeEdge({ id: 'e' + i, source, target, when })) };
}

function fixture(t: TestContext, doc: FlowDoc) {
  const folder = mkdtempSync(join(tmpdir(), 'anthill-auto-review-')), store = new Store(join(folder, 'db'));
  let now = Date.parse('2026-12-30T06:00:00Z');
  store.saveDoc(doc);
  const files = new FileStore(join(folder, 'files'));
  const here = new Runner(store, { now: () => now, cwd: folder, files });
  const machines = new Machines(store, { now: () => now, files, imagesDir: join(folder, 'images'), opencodex: () => false, onRun: () => {}, onDoing: () => {}, changed: () => {}, came: () => {}, onActivity: () => {}, allowedOf: () => undefined });
  const runner = new Runs(store, here, machines, files);
  const news: AutomationNews[] = [];
  const engine = new Automations(store, runner, { now: () => now, zone: 'UTC', snapshot: id => runView(store.doc(id)!),
    changed: () => {}, tell: one => { news.push(one); }, quiet: () => {} });
  t.after(async () => { await engine.close(); machines.close(); await runner.close(); store.close(); rmSync(folder, { recursive: true, force: true }); });
  return { folder, store, runner, engine, news, clock: (hour: string) => { now = Date.parse('2026-12-30T' + hour + 'Z'); } };
}

test('output language scopes an external target and its authorizing approval, while fixed and unrelated steps retain approval', t => {
  const path = join(mkdtempSync(join(tmpdir(), 'anthill-auto-command-')), 'fixture');
  t.after(() => rmSync(join(path, '..'), { recursive: true, force: true }));
  writeFileSync(path, 'mock executable, never invoked', { mode: 0o755 });
  const command = (id: string, run: string[], effects: 'none' | 'external' = 'external'): Partial<FlowNode> => ({ id, kind: 'task', title: id, run: [path, ...run], effects });
  const doc = runView(board([
    { id: 'sum', kind: 'agent', title: 'Report', agent: 'claude' },
    command('prepare', ['{{steps.sum.output.answer}}'], 'none'),
    { id: 'approve', kind: 'approval', title: 'Approve sending' },
    command('dynamic', ['fixed-body', '{{steps.prepare.output.target}}']),
    { id: 'other', kind: 'approval', title: 'Approve fixed sending' },
    command('fixed', ['{{inputs.destination}}', 'fixed report']),
  ], [['sum', 'prepare'], ['prepare', 'approve'], ['approve', 'dynamic', 'approved'], ['dynamic', 'other'], ['other', 'fixed', 'approved']]));
  const cwd = join(path, '..');
  const show = (locale: AppLocale, allowed: Record<string, Allowed>) => gatesOf(doc, cwd, allowed, () => false, locale);
  const ko = show('ko', {}), allowed = Object.fromEntries(ko.map(gate => [gate.node_id, { hash: gate.hash!, of: gate.of! }]));
  const ja = show('ja', allowed);
  for (const id of ['dynamic', 'approve']) {
    const gate = ja.find(gate => gate.node_id === id)!;
    assert.deepEqual([gate.state, gate.scopeLocale, gate.changed], ['changed', 'ja', ['결과물 언어']]);
  }
  for (const id of ['fixed', 'other', 'prepare']) assert.equal(ja.find(gate => gate.node_id === id)?.state, 'allowed', id);
  const outgoing = doc.nodes.find(node => node.id === 'dynamic')!;
  const viewed = inspectCommand({ argv: [path, 'fixed-body', 'fixture'], cwd });
  const older = { ...doc, nodes: doc.nodes.map(node => node.id === 'sum' ? { ...node, agent: 'manual' as const } : node) };
  const unbound = gatesOf(older, cwd, {}, () => false).find(gate => gate.node_id === 'dynamic')!;
  assert.equal(allowedNow(doc, outgoing, cwd, unbound.hash!, viewed, 'ko'), false);
  assert.equal(allowedNow(doc, outgoing, cwd, allowed.dynamic.hash, viewed, 'ko'), true);
  assert.equal(allowedNow(doc, outgoing, cwd, allowed.dynamic.hash, viewed, 'ja'), false);
});

test('an affected rule scopes only external branches that depend on its choice', t => {
  const folder = mkdtempSync(join(tmpdir(), 'anthill-auto-rule-')), path = join(folder, 'fixture');
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  writeFileSync(path, 'mock executable, never invoked', { mode: 0o755 });
  const cmd = (id: string): Partial<FlowNode> => ({ id, kind: 'task', title: id, effects: 'external', run: [path, 'fixed'] });
  const doc = runView(board([
    { id: 'report', kind: 'agent', title: 'Report', agent: 'claude' },
    { id: 'route', kind: 'decision', title: 'Route', rule: 'steps.report.output.send == true', outcomes: ['true', 'false'] },
    cmd('selected'), { id: 'merge', title: 'Merge', kind: 'gate', gate: 'or' }, cmd('always'),
  ], [['report', 'route'], ['route', 'selected', 'true'], ['route', 'merge', 'false'], ['selected', 'merge'], ['merge', 'always']]));
  const byId = (id: string) => gatesOf(doc, folder, {}, () => false, 'en').find(gate => gate.node_id === id);
  assert.equal(byId('selected')?.scopeLocale, 'en');
  assert.equal(byId('always')?.scopeLocale, undefined);
});

test('optional previous compares only changed fields, with legacy Korean and legacy clients', async t => {
  const h = fixture(t, board([{ id: 'a', title: 'Approval', kind: 'approval' }], []));
  const created = await h.engine.create({ flow_id: 'demo', trigger: daily('07:00'), enabled: false }, 'fixture');
  const row = h.store.automations.get(created.id)!;
  delete row.locale;
  h.store.automations.save(row);
  await h.engine.update(created.id, { trigger: daily('08:00'), inputs: { b: 1, a: 2 } });
  const changed = await h.engine.update(created.id, { locale: 'ja', previous: { locale: 'ko', trigger: daily('07:00') } });
  assert.deepEqual([changed.locale, changed.trigger, changed.inputs], ['ja', daily('08:00'), { b: 1, a: 2 }]);
  await assert.rejects(h.engine.update(created.id, { locale: 'en', previous: { locale: 'ko' } }),
    (error: unknown) => error instanceof ApiError && error.status === 409);
  await assert.rejects(h.engine.update(created.id, { trigger: daily('09:00'), previous: { trigger: daily('07:00') } }),
    (error: unknown) => error instanceof ApiError && error.status === 409);
  assert.deepEqual((await h.engine.update(created.id, { inputs: { c: 3 }, previous: { inputs: { a: 2, b: 1 } } })).inputs, { c: 3 });
  assert.equal((await h.engine.detail(created.id)).automation.locale, 'ja');
});

test('a guarded folder edit preserves an interleaved input edit and rejects a competing trigger edit', async t => {
  const h = fixture(t, board([{ id: 'a', title: 'Approval', kind: 'approval' }], []));
  const initial = await h.engine.create({ flow_id: 'demo', trigger: daily('07:00'), enabled: false }, 'fixture');
  const folder = join(h.folder, 'watch'), second = join(h.folder, 'other');
  mkdirSync(folder); mkdirSync(second);
  const trigger = { kind: 'folder', path: folder };
  const slow = h.engine.update(initial.id, { trigger, previous: { trigger: initial.trigger } });
  await h.engine.update(initial.id, { inputs: { new: true }, previous: { inputs: {} } });
  const saved = await slow;
  assert.deepEqual(saved.inputs, { new: true });
  assert.equal(saved.trigger.kind, 'folder');

  const competing = h.engine.update(initial.id, { trigger: { kind: 'folder', path: second }, previous: { trigger: saved.trigger } });
  const won = await h.engine.update(initial.id, { trigger: daily('09:00'), previous: { trigger: saved.trigger } });
  await assert.rejects(competing, (error: unknown) => error instanceof ApiError && error.status === 409);
  assert.deepEqual((await h.engine.detail(initial.id)).automation.trigger, won.trigger);
});

test('scheduled lint failure reaches both device languages with source arguments and the original step title', async t => {
  const node = { id: 'task', title: '작업 {0}', kind: 'task' as const, run: ['/fixture'] };
  const h = fixture(t, board([node], []));
  const created = await h.engine.create({ flow_id: 'demo', trigger: daily('07:00'), locale: 'ja' }, 'fixture');
  const invalid = board([{ ...node, run: [] }], []);
  h.store.saveDoc(invalid);
  const check = lint(runView(invalid), 'ja').issues.find(issue => issue.code === 'task_no_run')!;
  assert.deepEqual(lintIssueText(check), { source: '작업 {0}에 실행할 명령이 없습니다.', values: ['"작업 {0}"'] });
  const laptop = receiver('https://fcm.googleapis.com/review-en'), phone = receiver('https://fcm.googleapis.com/review-ja');
  const out = new Map<string, string>();
  const push = h.store.push({ keyFile: join(h.folder, 'key.pem'), fetch: async (address, init) => {
    const url = String(address);
    const payload = decrypt(Buffer.from(init!.body as Uint8Array), url === laptop.subscription.endpoint ? laptop : phone);
    assert.equal(payload.title, '원문 {0}');
    out.set(url, payload.body);
    return new Response(null, { status: 201 });
  } });
  t.after(() => push.close());
  push.add({ subscription: laptop.subscription, name: 'Laptop', locale: 'en' });
  push.add({ subscription: phone.subscription, name: 'Phone', locale: 'ja' });
  h.clock('07:00:00');
  await withLocale('es', async () => { h.engine.start(); await h.engine.look(); });
  const detail = await h.engine.detail(created.id);
  withLocale('en', () => assert.throws(() => h.engine.runNow(created.id), (error: unknown) => {
    assert.ok(error instanceof ApiError);
    assert.match(error.message, /Fix the board first/);
    assert.deepEqual(error.details.problemText, detail.automation.problemText);
    return error.status === 400;
  }));
  const note = detail.past[0].noteText!;
  const boardProblem = detail.automation.problemText!;
  for (const locale of ['en', 'ja'] as const) {
    const reason = tr(locale, '작업 {0}에 실행할 명령이 없습니다.', '"작업 {0}"');
    assert.ok(automationMessageText(note, format(locale)).includes(reason));
    assert.ok(automationMessageText(boardProblem, format(locale)).includes(reason));
  }
  push.tell(h.news[0]);
  await push.resume();
  for (const [locale, target] of [['en', laptop], ['ja', phone]] as const) {
    const message = out.get(target.subscription.endpoint);
    assert.ok(message?.includes(tr(locale, '작업 {0}에 실행할 명령이 없습니다.', '"작업 {0}"')));
  }
});

test('the run records the automation flag and its reserved locale before an approval', async t => {
  const h = fixture(t, board([
    { id: 'approval', kind: 'approval', title: 'Review' },
    { id: 'manual', kind: 'agent', agent: 'manual', title: 'Work' },
  ], [['approval', 'manual', 'approved']]));
  const row = await h.engine.create({ flow_id: 'demo', trigger: daily('07:00'), locale: 'ja' }, 'fixture');
  const live = h.engine.runNow(row.id), { run } = h.runner.get(live.progress!.run_id);
  assert.deepEqual([run.automated, run.locale, run.status], [true, 'ja', 'waiting']);
});

test('runtime status formats keyed system errors and leaves the same string untouched when it is external output', () => {
  const snapshot = board([{ id: 'task', title: '작업 {0}', kind: 'task' }], []);
  const at = '2026-12-30T06:00:00.000Z';
  const detail = { run: { id: 'fixture', locale: 'ja', status: 'failed', created_at: at, updated_at: at }, snapshot } as RunDetail;
  const source = '실행할 수 없는 보드입니다.';
  const errorText: AutomationMessage = { source };
  const raw = { node_id: 'task', status: 'failed', visit: 1, error: source } as StepVisit;
  const keyed = { ...raw, error: tr('ja', source), errorText };
  assert.ok(automationMessageText(runState({ ...detail, steps: [keyed] }).noteText!, format('en')).includes(tr('en', source)));
  assert.ok(automationMessageText(runState({ ...detail, steps: [raw] }).noteText!, format('en')).includes(source));
});
