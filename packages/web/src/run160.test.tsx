/** @jsxRuntime automatic */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { appLocales, runView, templateDoc, templates, tr, type Approval, type AutomationView, type FlowDoc, type RunDetail, type RunEvent, type StepVisit } from '@aflow/core';
import messages from '../../core/src/locales/run160.ts';
import type { Api } from './api.ts';
import { notice, stepErrorText } from './automationText.ts';
import { getAppLocale, setAppLocale } from './i18n.ts';
import { answerHeld, runPlaceText, runState } from './machineText.ts';
import { RunEvents, RunHistory } from './RunHistory.tsx';
import { runPlayback } from './RunPlayback.ts';
import { RunProgress } from './RunProgress.tsx';
import { ApprovalCard, CheckCard, Runs } from './Runs.tsx';

const doc = templateDoc(templates[0], { id: 'board-160' });
const node = doc.nodes[0];
const at = '2026-12-30T08:00:00.000Z';
const step: StepVisit = {
  run_id: 'run-160', node_id: node.id, visit: 1, status: 'needs_check', attempt: 1,
  lease_until: null, claimed_by: null, input: null, output: null, outcome: null,
  error: '실행할 수 없는 보드입니다.', updated_at: at,
};
const detail: RunDetail = {
  run: { id: step.run_id, flow_id: doc.flow.id, flow_rev: doc.flow.rev, status: 'waiting', inputs: {},
    created_by: '원문', created_at: at, updated_at: at },
  snapshot: doc, steps: [step], approvals: [], events: [],
  place: { machine: 'workshop', name: '원문 Mac {0}', online: false, waiting: true },
};

test('an offline execution displays its assigned Mac and keeps both approval paths disabled', t => {
  const previous = getAppLocale();
  t.after(() => setAppLocale(previous));
  setAppLocale('fr');
  const name = detail.place!.name;
  const progress = renderToStaticMarkup(<RunProgress detail={detail} ask={() => null} api={{} as Api} />);
  assert.ok(progress.includes(name));
  assert.ok(progress.includes(runState(detail.run.status, detail.place)));
  for (const text of runPlaceText(detail.place)) assert.ok(progress.includes(text));
  const held = answerHeld(detail.place);
  assert.ok(held?.includes(name));
  const approval: Approval = {
    run_id: step.run_id, node_id: step.node_id, visit: step.visit, args: {}, args_hash: 'fixture',
    status: 'pending', decided_by: null, decided_at: null,
  };
  const approvalCard = renderToStaticMarkup(<ApprovalCard approval={approval} title={node.title} before={null}
    canTrust={false} disabled={false} held={held} decide={() => assert.fail('Rendered approval was submitted')} />);
  const checkCard = renderToStaticMarkup(<CheckCard step={step} title={node.title}
    disabled={false} held={held} confirm={() => assert.fail('Rendered confirmation was submitted')} />);
  for (const card of [approvalCard, checkCard]) {
    assert.ok(card.includes(held!));
    assert.equal(card.match(/<button\b[^>]*disabled=""/g)?.length, 2);
    assert.match(card, /<textarea\b[^>]*disabled=""/);
  }
});

test('structured step errors use the app language while matching raw errors stay verbatim', t => {
  const previous = getAppLocale();
  t.after(() => setAppLocale(previous));
  for (const locale of appLocales) {
    setAppLocale(locale);
    const keyed = { ...step, error: 'old formatted error', errorText: { source: '보드를 먼저 고쳐 주세요. {0}',
      values: [{ source: '{0}', values: [step.error!] }] } };
    const formatted = tr(locale, '보드를 먼저 고쳐 주세요. {0}', step.error!);
    assert.equal(stepErrorText(keyed), formatted);
    assert.equal(stepErrorText(step), step.error);
    const history = renderToStaticMarkup(<RunHistory doc={doc} detail={{ ...detail, steps: [keyed] }} human />);
    assert.ok(history.includes(formatted), locale);
    assert.doesNotMatch(history, /old formatted error/);
  }
  setAppLocale('en');
  const check = renderToStaticMarkup(<CheckCard step={step} title={node.title} disabled={false} confirm={() => {}} />);
  assert.ok(check.includes(step.error!));
  assert.notEqual(tr('en', step.error!), step.error);
});

test('a Korean automation failure renders the same English diagnostic in the overview and visit', t => {
  const previous = getAppLocale();
  t.after(() => setAppLocale(previous));
  setAppLocale('en');
  const source = '템플릿 경로 {0}을 찾을 수 없습니다.', path = 'inputs.recipient.original';
  const reason = tr('ko', source, path), reasonText = { source, values: [path] };
  const expected = 'Template path inputs.recipient.original was not found.';
  const failedStep: StepVisit = { ...step, status: 'failed', error: reason, errorText: reasonText };
  const run: RunDetail['run'] = { ...detail.run, status: 'failed', locale: 'ko', automated: true };
  const failure: RunEvent = { run_id: run.id, seq: 2, type: 'run_failed', node_id: node.id, visit: 1,
    actor: 'fixture', ts: at, payload: { reason } };
  for (const payload of [{ reason }, { reason, reasonText }]) {
    const failed: RunDetail = { ...detail, run, steps: [failedStep], events: [
      { ...failure, type: 'step_failed', seq: 1, payload }, { ...failure, payload },
    ] };
    const before = JSON.stringify(failed);
    const history = renderToStaticMarkup(<RunHistory doc={doc} detail={failed} human />);
    const events = renderToStaticMarkup(<RunEvents detail={failed} />);
    for (const markup of [history, events]) {
      assert.equal(markup.split(expected).length - 1, 2, markup);
      assert.ok(!markup.includes(reason));
    }
    assert.equal(JSON.stringify(failed), before);
  }
  const opaque: RunDetail = { ...detail, run, steps: [failedStep], events: [{ ...failure, visit: 2 }] };
  assert.ok(renderToStaticMarkup(<RunHistory doc={doc} detail={opaque} human />).includes(reason));
});

test('completed concept history renders generated endpoints in the viewing language', t => {
  const previous = getAppLocale();
  t.after(() => setAppLocale(previous));
  const drawn: FlowDoc = { ...doc, flow: { ...doc.flow, mode: 'concept' },
    nodes: [{ ...node, kind: 'agent', agent: 'manual', title: '시작' }], edges: [] };
  const snapshot = runView(drawn);
  const output = '사용자가 쓴 작업 결과';
  const run: RunDetail['run'] = { ...detail.run, status: 'completed', locale: 'en' };
  const steps: StepVisit[] = snapshot.nodes.map(({ id }, index) => ({
    ...step, node_id: id, status: 'done', error: null, output: id === node.id ? { answer: output } : null,
    from: index ? [{ node_id: snapshot.nodes[index - 1].id, visit: 1, edge: snapshot.edges[index - 1].id }] : [],
  }));
  const completed: RunDetail = { ...detail, run, snapshot, steps, events: steps.map(({ node_id, visit }, seq) => ({
    run_id: run.id, seq: seq + 1, type: 'step_done', node_id, visit, actor: 'fixture', ts: at, payload: null,
  })) };
  const before = JSON.stringify(completed);
  for (const [locale, start, end] of [['en', 'Start', 'End'], ['fr', 'Début', 'Fin']] as const) {
    setAppLocale(locale);
    const history = renderToStaticMarkup(<RunHistory doc={drawn} detail={completed} human />);
    const events = renderToStaticMarkup(<RunEvents detail={completed} />);
    for (const title of [start, end, '시작']) {
      const visit = tr(locale, '{0} · 방문 {1}', title, 1);
      assert.ok(history.includes(visit), visit);
      assert.ok(events.includes(visit), visit);
    }
    assert.ok(history.includes(output));
    assert.doesNotMatch(history, /run-version-warning/);
  }
  assert.equal(JSON.stringify(completed), before);
});

test('the run tab localizes legacy endpoint events only when the board proves their origin', t => {
  const previous = getAppLocale();
  t.after(() => setAppLocale(previous));
  setAppLocale('en');
  const drawn: FlowDoc = { ...doc, flow: { ...doc.flow, mode: 'concept' },
    nodes: [{ ...node, kind: 'agent', agent: 'manual', title: '시작' }], edges: [] };
  const snapshot = runView(drawn);
  const legacySnapshot: FlowDoc = { flow: snapshot.flow, nodes: snapshot.nodes, edges: snapshot.edges };
  const run: RunDetail['run'] = { ...detail.run, status: 'completed' };
  const steps: StepVisit[] = snapshot.nodes.map(({ id }) => ({ ...step, node_id: id, status: 'done', error: null }));
  const legacy: RunDetail = { ...detail, run, snapshot: legacySnapshot, steps,
    events: steps.map(({ node_id, visit }, seq) => ({
      run_id: run.id, seq: seq + 1, type: 'step_done', node_id, visit, actor: 'fixture', ts: at, payload: null,
    })) };
  const before = JSON.stringify(legacy);
  const draw = (board: FlowDoc) => {
    const markup = renderToStaticMarkup(<Runs doc={board} api={{} as Api} human={false} runs={[run]}
      details={{ [run.id]: legacy }} selected={run.id} select={() => {}} update={() => {}} pendingEdits={false} loadError="" />);
    return [markup.match(/<tbody>(.*?)<\/tbody>/)?.[1], markup.match(/<ol class="event-list">(.*?)<\/ol>/)?.[1]];
  };
  const authored = { ...legacySnapshot, flow: { ...legacySnapshot.flow, mode: 'concept' as const } };
  const cases: [FlowDoc, string[], number[]][] = [
    [drawn, ['Start', 'End', '시작'], [1, 1, 1]],
    [{ ...drawn, flow: { ...drawn.flow, rev: drawn.flow.rev + 1 } }, ['Start', 'End', '시작', '끝'], [0, 0, 2, 1]],
    [{ ...drawn, nodes: [{ ...drawn.nodes[0], title: '편집 중' }] }, ['Start', 'End', '시작', '끝'], [0, 0, 2, 1]],
    [authored, ['Start', 'End', '시작', '끝'], [0, 0, 2, 1]],
  ];
  for (const [board, titles, counts] of cases) {
    for (const section of draw(board)) {
      assert.ok(section);
      assert.deepEqual(titles.map(title => section.split(title + ' · Visit 1').length - 1), counts);
    }
  }
  assert.equal(JSON.stringify(legacy), before);
});

test('the event log localizes the automation starter and preserves a person named 자동화', t => {
  const previous = getAppLocale();
  t.after(() => setAppLocale(previous));
  const run: RunDetail['run'] = { ...detail.run, created_by: '자동화', automated: true };
  const snapshot = runView({ ...doc, flow: { ...doc.flow, mode: 'concept' },
    nodes: [{ ...node, kind: 'approval' }], edges: [] });
  const start = snapshot.nodes.find(({ kind }) => kind === 'start')!;
  const created: RunEvent = { run_id: run.id, seq: 1, type: 'run_created', node_id: null, visit: null,
    actor: '자동화', ts: at, payload: null };
  const started: RunEvent = { ...created, seq: 2, type: 'step_done', node_id: start.id, visit: 1 };
  const ready: RunEvent = { ...started, seq: 3, type: 'step_ready', node_id: node.id, actorKind: 'automation' };
  const stepFailed: RunEvent = { ...ready, seq: 4, type: 'step_failed' };
  const runFailed: RunEvent = { ...stepFailed, seq: 5, type: 'run_failed' };
  const decided: RunEvent = { ...created, seq: 4, type: 'approval_decided', node_id: node.id, visit: 1,
    payload: { decision: 'approved', args_hash: 'fixture' } };
  const completed: RunEvent = { ...decided, seq: 5, type: 'step_done', payload: { outcome: 'approved' } };
  const draw = (detail: RunDetail) => [...renderToStaticMarkup(<RunEvents detail={detail} />)
    .matchAll(/<p>(.*?)<\/p>/g)].map(([, actor]) => actor);
  for (const [locale, label] of [['en', 'Automations'], ['fr', 'Automatisations']] as const) {
    setAppLocale(locale);
    assert.deepEqual(draw({ ...detail, run, snapshot, events: [created, started, ready, stepFailed, runFailed] }),
      [label, label, label, label, label]);
    assert.deepEqual(draw({ ...detail, run, snapshot, events: [created, started, decided, completed] }),
      ['자동화', '자동화', label, label]);
    assert.deepEqual(draw({ ...detail, run: { ...run, automated: undefined }, snapshot, events: [created, started] }),
      ['자동화', '자동화']);
  }
});

test('manual approval and rejection preserve system and auto as user names', t => {
  const previous = getAppLocale();
  t.after(() => setAppLocale(previous));
  setAppLocale('en');
  const snapshot: FlowDoc = { ...doc, nodes: [{ ...node, kind: 'approval' }], edges: [] };
  for (const actor of ['system', 'auto']) {
    for (const decision of ['approved', 'rejected'] as const) {
      const approval: Approval = { run_id: step.run_id, node_id: step.node_id, visit: 1,
        args: {}, args_hash: 'fixture', status: decision, decided_by: actor, decided_at: at };
      const event: RunEvent = { run_id: step.run_id, node_id: step.node_id, visit: 1, seq: 1, actor,
        type: 'approval_decided', ts: at, payload: { decision } };
      const visit: StepVisit = { ...step, status: decision === 'approved' ? 'done' : 'rejected', error: null };
      const record: RunDetail = { ...detail, snapshot, steps: [visit], approvals: [approval], events: [event] };
      const history = renderToStaticMarkup(<RunHistory detail={record} doc={snapshot} human />);
      assert.ok(history.includes(`<strong>${decision === 'approved' ? 'Approved' : 'Rejected'}</strong> · ${actor}`));
      assert.ok(history.includes(`<td>${actor}</td>`));
      assert.ok(history.includes(`Approval decision recorded · ${actor} ·`));
      assert.ok(renderToStaticMarkup(<RunEvents detail={record} />).includes(`<p>${actor}</p>`));
      assert.equal(runPlayback(record).owners.get(node.id), actor);
    }
  }
});

test('run playback preserves ambiguous actor names and localizes engine-only events', t => {
  const previous = getAppLocale();
  t.after(() => setAppLocale(previous));
  setAppLocale('en');
  const commandId = node.id + '-command';
  const snapshot: FlowDoc = { ...doc, nodes: [
    { ...node, kind: 'agent', agent: 'codex' },
    { ...node, id: commandId, kind: 'task', effects: 'external' },
  ], edges: [] };
  const base = { run_id: step.run_id, node_id: step.node_id, visit: 1, ts: at, payload: null };
  const events: RunEvent[] = [
    { ...base, seq: 1, node_id: commandId, type: 'step_running', actor: 'system' },
    { ...base, seq: 2, node_id: commandId, type: 'effect_unknown', actor: 'system' },
    { ...base, seq: 3, node_id: commandId, type: 'effect_confirmed', actor: 'system', payload: { result: 'done' } },
    { ...base, seq: 4, type: 'step_lease_expired', actor: 'system' },
    { ...base, seq: 5, type: 'step_claimed', actor: 'auto' },
    { ...base, seq: 6, type: 'step_submitted', actor: 'auto' },
  ];
  const finished: RunDetail = { ...detail, snapshot, events, steps: [{ ...step, status: 'done', error: null }] };
  const log = renderToStaticMarkup(<RunEvents detail={finished} />);
  assert.deepEqual([...log.matchAll(/<p>(.*?)<\/p>/g)].map(([, actor]) => actor),
    ['auto', 'auto', 'system', 'system', 'Run engine', 'Run engine']);
  assert.equal(runPlayback(finished).owners.get(node.id), 'auto');
  for (const actor of ['system', 'auto']) {
    const claimed: StepVisit = { ...step, status: 'claimed', claimed_by: actor, error: null };
    assert.equal(runPlayback({ ...detail, snapshot, steps: [claimed] }).owners.get(node.id), actor);
  }
});

test('command retries and failures keep the engine label separate from a same-named approver', t => {
  const previous = getAppLocale();
  t.after(() => setAppLocale(previous));
  setAppLocale('en');
  const snapshot: FlowDoc = { ...doc, nodes: [{ ...node, kind: 'task' }], edges: [] };
  const base = { run_id: step.run_id, node_id: step.node_id, visit: 1, ts: at, actor: 'system', payload: null };
  const approved: RunEvent = { ...base, seq: 1, type: 'approval_decided', payload: { decision: 'approved' } };
  const started: RunEvent = { ...base, seq: 2, type: 'step_running' };
  const failed: RunEvent = { ...base, seq: 5, type: 'step_failed', payload: { reason: 'fixture failure' } };
  const runFailed: RunEvent = { ...failed, seq: 7, type: 'run_failed' };
  const draw = (events: RunEvent[]) => [...renderToStaticMarkup(<RunEvents detail={{ ...detail, snapshot, events }} />)
    .matchAll(/<p>(.*?)<\/p>/g)].map(([, actor]) => actor);
  const retried: RunEvent[] = [
    approved, started, { ...base, seq: 3, type: 'step_retry', payload: { reason: 'fixture failure', attempt: 1 } },
    { ...started, seq: 4 }, failed, { ...base, seq: 6, node_id: 'queued', type: 'step_skipped' }, runFailed,
  ];
  const retryActors = draw(retried);
  assert.equal(retryActors[retryActors.length - 1], 'system');
  for (const index of [0, 2, 3, 4, 5]) assert.equal(retryActors[index], 'Run engine');

  const confirmed: RunEvent[] = [
    approved, started, { ...base, seq: 3, type: 'step_needs_check' },
    { ...base, seq: 4, type: 'effect_confirmed', payload: { result: 'failed' } }, failed, runFailed,
  ];
  assert.deepEqual(draw(confirmed), ['system', 'system', 'system', 'Run engine', 'Run engine', 'system']);
  assert.deepEqual(draw([approved, failed, runFailed]), ['system', 'system', 'system']);
});

test('only an automatic model submission with server error metadata identifies the preceding auto claim', t => {
  const previous = getAppLocale();
  t.after(() => setAppLocale(previous));
  setAppLocale('en');
  const snapshot: FlowDoc = { ...doc, nodes: [{ ...node, kind: 'agent', agent: 'codex' }], edges: [] };
  const base = { run_id: step.run_id, node_id: step.node_id, visit: 1, ts: at };
  const claimed: RunEvent = { ...base, seq: 1, type: 'step_claimed', actor: 'auto', payload: { lease_until: at } };
  const submitted: RunEvent = { ...base, seq: 2, type: 'step_submitted', actor: 'codex', payload: {
    attempt: 1, error: '실행할 수 없는 보드입니다.', errorText: { source: '실행할 수 없는 보드입니다.' },
  } };
  const draw = (events: RunEvent[]) => [...renderToStaticMarkup(<RunEvents detail={{ ...detail, snapshot, events }} />)
    .matchAll(/<p>(.*?)<\/p>/g)].map(([, actor]) => actor);
  assert.deepEqual(draw([claimed, submitted]), ['codex', 'Automatic execution']);
  assert.deepEqual(draw([claimed, { ...submitted, payload: { error: '실행할 수 없는 보드입니다.', attempt: 1 } }]),
    ['codex', 'auto']);
  assert.deepEqual(draw([claimed]), ['auto']);
  const automatic: RunEvent = { ...claimed, actorKind: 'model' };
  assert.deepEqual(draw([automatic]), ['Automatic execution']);
  const active = { ...detail, snapshot, steps: [{ ...step, status: 'claimed' as const, claimed_by: 'auto', error: null }] };
  assert.equal(runPlayback({ ...active, events: [automatic] }).owners.get(node.id), 'Automatic execution');
  assert.equal(runPlayback({ ...active, events: [automatic, { ...claimed, seq: 2 }] }).owners.get(node.id), 'auto');
  assert.deepEqual(draw([
    claimed, { ...claimed, seq: 2, type: 'step_lease_expired', actor: 'system', payload: null },
    { ...claimed, seq: 3 }, { ...submitted, seq: 4 },
  ]), ['codex', 'Automatic execution', 'system', 'auto']);
});

test('the visit keeps earlier OpenCodex attempts and renders the current failure once', t => {
  const previous = getAppLocale();
  t.after(() => setAppLocale(previous));
  setAppLocale('en');
  const source = 'OpenCodex에 연결할 수 없어 {0} 모델을 쓰지 못했습니다. 설정의 ‘Codex 연결’에서 OpenCodex를 고르고 켜거나, 다른 모델을 고르세요.';
  const errorText = { source, values: ['external/model'] };
  const raw = tr('ko', source, ...errorText.values);
  const english = tr('en', source, ...errorText.values);
  assert.notEqual(raw, english);
  const failure = { ...step, status: 'failed' as const, attempt: 2, error: raw, errorText };
  const base = { run_id: step.run_id, node_id: step.node_id, visit: 1, actor: 'codex', ts: at };
  const events: RunEvent[] = [
    { ...base, seq: 1, type: 'step_submitted', payload: { error: raw, errorText, attempt: 1 } },
    { ...base, seq: 2, type: 'step_retry', payload: { reason: raw, reasonText: errorText, attempt: 1 } },
    { ...base, seq: 3, type: 'step_submitted', payload: { error: raw, errorText, attempt: 2 } },
    { ...base, seq: 4, type: 'step_failed', payload: { reason: raw, reasonText: errorText } },
    { ...base, seq: 5, type: 'run_failed', payload: { reason: raw, reasonText: errorText } },
  ];
  const failed: RunDetail = { ...detail, run: { ...detail.run, status: 'failed', automated: true, locale: 'ko' },
    steps: [failure], events };
  const history = renderToStaticMarkup(<RunHistory doc={doc} detail={failed} human />);
  const visit = history.match(/<details class="run-visit".*?<\/details>/)?.[0];
  assert.ok(visit);
  assert.equal(visit.split(english).length - 1, 2);
  assert.ok(!history.includes(raw));
  const log = renderToStaticMarkup(<RunEvents detail={failed} />);
  assert.equal(log.split(english).length - 1, events.length);
  assert.ok(!log.includes(raw));
});

test('rejected and changed-command reasons translate only with explicit message metadata', t => {
  const previous = getAppLocale();
  t.after(() => setAppLocale(previous));
  setAppLocale('en');
  const source = '템플릿 경로 {0}을 찾을 수 없습니다.', path = 'inputs.原文';
  const reason = tr('ko', source, path), reasonText = { source, values: [path] };
  const english = 'Template path inputs.原文 was not found.';
  const base = { run_id: step.run_id, node_id: step.node_id, visit: 1, actor: 'fixture', ts: at };
  const events: RunEvent[] = [
    { ...base, seq: 1, type: 'step_rejected', payload: { reason, reasonText } },
    { ...base, seq: 2, type: 'step_rejected', payload: { reason } },
    { ...base, seq: 3, type: 'command_identity_changed', payload: { reason, reasonText } },
    { ...base, seq: 4, type: 'command_identity_changed', payload: { reason } },
  ];
  const keyed = { ...step, error: reason, errorText: reasonText };
  const record = { ...detail, steps: [keyed], events };
  const log = renderToStaticMarkup(<RunEvents detail={record} />);
  assert.equal(log.split(english).length - 1, 2);
  assert.equal(log.split(reason).length - 1, 2);
  const history = renderToStaticMarkup(<RunHistory doc={doc} detail={record} human />);
  const visit = history.match(/<details class="run-visit".*?<\/details>/)?.[0];
  assert.ok(visit);
  assert.equal(visit.split(english).length - 1, 1);
  assert.equal(visit.split(reason).length - 1, 1);
});

test('the failed-step preview does not translate an opaque program error a second time', t => {
  const previous = getAppLocale();
  t.after(() => setAppLocale(previous));
  setAppLocale('en');
  const snapshot = { ...doc, nodes: [{ ...node, kind: 'agent' as const, agent: 'codex' as const }], edges: [] };
  const failed: RunDetail = { ...detail, snapshot, run: { ...detail.run, status: 'failed' },
    steps: [{ ...step, status: 'failed' }] };
  const draw = (detail: RunDetail) => renderToStaticMarkup(<RunProgress detail={detail} ask={() => null} api={{} as Api} />);
  assert.ok(draw(failed).includes(step.error!));
  const keyed = { ...failed.steps[0], errorText: { source: step.error! } };
  assert.ok(draw({ ...failed, steps: [keyed] }).includes(tr('en', step.error!)));
});

test('an automation waiting for its offline Mac gives a complete sentence in the app language', t => {
  const previous = getAppLocale();
  t.after(() => setAppLocale(previous));
  const machineName = 'Atelier {0}';
  const automation: AutomationView = {
    id: 'fixture-automation', flow_id: doc.flow.id, title: 'Fixture', owner: 'fixture', created_at: at,
    updated_at: at, armed_at: at, trigger: { kind: 'time', schedule: { every: 'hour', minute: 0 } },
    enabled: true, inputs: {}, notify_done: false, zone: 'Europe/Paris', next_at: at,
    state: 'new', steps: [], recent: [], machine: { id: 'fixture-mac', name: machineName, online: false, waits: true },
  };
  setAppLocale('fr');
  assert.equal(notice(automation), 'Quand Atelier {0} sera en ligne, l’automatisation démarrera.');
});

test('the v1.6 run pack has six translations and intact placeholders', () => {
  const slots = (text: string) => [...text.matchAll(/\{\d+\}/g)].map(([key]) => key).sort();
  for (const [source, translations] of Object.entries(messages)) {
    assert.equal(translations.length, appLocales.length - 1);
    for (const text of translations) {
      assert.ok(text.length);
      assert.deepEqual(slots(text), slots(source));
    }
  }
});

test('submission and retry messages use the viewing language without translating a worker’s own error', t => {
  const previous = getAppLocale();
  t.after(() => setAppLocale(previous));
  const source = '템플릿 경로 {0}을 찾을 수 없습니다.', path = 'inputs.原文', errorText = { source, values: [path] };
  const error = tr('ko', source, path);
  const base = { run_id: step.run_id, node_id: step.node_id, visit: 1, actor: 'fixture', ts: at };
  const events: RunEvent[] = [
    { ...base, seq: 1, type: 'step_submitted', payload: { error, errorText, attempt: 1 } },
    { ...base, seq: 2, type: 'step_retry', payload: { reason: error, reasonText: errorText, attempt: 1 } },
    { ...base, seq: 3, type: 'step_submitted', payload: { error, attempt: 2 } },
  ];
  const before = JSON.stringify(events);
  for (const locale of appLocales.filter(code => code !== 'ko')) {
    setAppLocale(locale);
    const markup = renderToStaticMarkup(<RunEvents detail={{ ...detail, events }} />);
    assert.equal(markup.split(tr(locale, source, path)).length - 1, 2, locale);
    assert.equal(markup.split(error).length - 1, 1, locale);
  }
  assert.equal(JSON.stringify(events), before);
});
