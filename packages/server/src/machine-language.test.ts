import { confirmedFetch } from './confirm.fixture.ts';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { appLocales, isAutomationMessage, MACHINE_PROTOCOL, tr, type AppLocale, type AutomationDetail, type AutomationView, type RunDetail, type StepPacket } from '@aflow/core';
import { WebSocket } from 'ws';
import { board, daily, owner, pair, until } from './machines.fixture.ts';
import { runProblemText } from './run-language.ts';

type Pair = Awaited<ReturnType<typeof pair>>;
async function post<T>(h: Pair, locale: AppLocale, path: string, body: unknown, status = 200): Promise<T> {
  const response = await confirmedFetch(h.at() + '/api' + path, {
    method: 'POST', body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', 'x-human-token': owner, 'x-actor': 'me', 'x-anthill-locale': locale },
  });
  const data = await response.json() as T & { error?: string };
  assert.equal(response.status, status, path + ' ' + (data.error ?? ''));
  return data;
}

const begin = (h: Pair, locale: AppLocale) => post<{ run: RunDetail }>(h, locale, '/flows/news/runs', { inputs: {}, agents: [] });
const news = () => board('news', [{ id: 'review', title: '최종 검토 · 取消訂單 · {0}' }]);

test('다른 Mac도 실행을 시작할 때 정한 언어를 쓴다. 다시 연결한 기기의 언어는 별개다', async t => {
  const h = await pair(t, [news()]);
  await h.comes();
  await h.gives('news');
  for (const locale of appLocales) {
    const { run: { run } } = await begin(h, locale);
    assert.equal(run.locale, locale);
    if (locale === 'zh-Hant') await h.bounce();
    const { packet } = await post<{ packet: StepPacket }>(h, locale === 'fr' ? 'ja' : 'fr', '/runs/' + run.id + '/next', { agent: 'claude' });
    assert.deepEqual([packet.locale, packet.automated, packet.title], [locale, undefined, '최종 검토 · 取消訂單 · {0}']);
    assert.equal(h.kept(store => store.run(run.id)?.run.locale), locale);
    await h.ask('/runs/' + run.id + '/cancel', {});
    await h.ends(run.id, 'cancelled');
  }
});

test('연결 오류는 요청마다 번역하고 Mac을 뺀 사유는 수신 기기가 다시 읽을 수 있다', async t => {
  const h = await pair(t, [news()]);
  await h.comes();
  await h.gives('news');
  const { run: { run } } = await begin(h, 'es');
  await until(async () => (await h.look(run.id)).place?.waiting !== true);
  await h.stop();
  await until(async () => !await h.online());
  await Promise.all(appLocales.map(async locale => {
    const issue = await post<{ error: string }>(h, locale, '/flows/news/runs', { inputs: {}, agents: [] }, 409);
    assert.equal(issue.error, tr(locale, '‘{0}’에 연결되어 있지 않습니다. {1}', 'MacBook', tr(locale, '그 Mac이 켜져 있고 인터넷에 연결되어 있는지 확인해 주세요.')));
  }));
  await h.ask('/machines/' + h.id, undefined, 'DELETE');
  const failed = await h.look(run.id);
  assert.equal(failed.run.status, 'failed');
  const { reason, reasonText } = failed.events.find(e => e.type === 'run_failed')!.payload as Record<string, unknown>;
  assert.ok(isAutomationMessage(reasonText));
  assert.equal(reason, runProblemText(reasonText, 'es'));
  const messages = appLocales.map(locale => runProblemText(reasonText, locale));
  assert.equal(new Set(messages).size, appLocales.length);
  for (const message of messages) assert.ok(message.includes('MacBook'));
});

test('다른 Mac에서 실행할 자동화는 예약한 언어와 해당 언어로 허용한 명령만 쓴다', async t => {
  const h = await pair(t, [board('draft', [{ id: 'summary' }, { id: 'send', kind: 'task', effects: 'external' }])]);
  await h.comes();
  await h.gives('draft');
  // The fixture command only appends its arguments to a temporary local file.
  await h.ask('/flows/draft/ops', { ops: [{ op: 'node.update', id: 'send', set: { run: [h.mac.send, '{{steps.summary.output.answer}}'] } }] });
  const { automation } = await post<{ automation: AutomationView }>(h, 'es', '/automations', { flow_id: 'draft', trigger: daily, zone: 'Asia/Seoul', locale: 'fr' });
  const path = '/automations/' + automation.id, detail = () => h.ask<AutomationDetail>(path);
  const { gates: [gate] } = await detail();
  assert.equal(gate.scopeLocale, 'fr');
  const permission = { node_id: 'send', hash: gate.hash, allow: true };
  await post(h, 'ja', path + '/allow', permission);
  await h.stop();
  await until(async () => !await h.online());
  h.clock('2026-12-30T09:00:00');
  await until(async () => (await detail()).automation.machine?.waits);
  await h.comes();
  await until(async () => (await detail()).automation.state === 'done');
  const { past } = await detail();
  assert.equal(past.length, 1);
  const id = past[0].run_id!, { run } = await h.look(id);
  assert.deepEqual([run.locale, run.automated, h.kept(store => store.run(id)?.run.locale), h.mac.sent()], ['fr', true, 'fr', ['summary 결과']]);
  await post(h, 'en', path, { locale: 'zh-Hans' });
  const { gates: [next] } = await detail();
  assert.deepEqual([next.scopeLocale, next.state], ['zh-Hans', 'changed']);
  assert.notEqual(next.hash, gate.hash);
  await post(h, 'en', path + '/allow', permission, 409);
  assert.deepEqual(h.mac.sent(), ['summary 결과']);
});

test('언어를 모르는 이전 Mac에는 새 다국어 실행이나 자동 승인을 맡기지 않는다', async t => {
  const h = await pair(t, [news()]);
  const socket = new WebSocket(h.at().replace('http', 'ws') + '/machine', { headers: { authorization: 'Bearer ' + h.key() } });
  t.after(() => socket.terminate());
  await once(socket, 'open');
  const sent: string[] = [];
  socket.on('message', raw => sent.push(JSON.parse(raw.toString()).type));
  socket.send(JSON.stringify({ type: 'hello', protocol: MACHINE_PROTOCOL, instance: 'old', host: 'older', runs: [] }));
  await until(h.online);
  await h.gives('news');
  const error = await post<{ error: string }>(h, 'ja', '/flows/news/runs', { inputs: {}, agents: [] }, 409);
  assert.equal(error.error, tr('ja', '이 Mac의 Anthill이 오래됐습니다. 이 Mac에서 업데이트해 주세요.'));
  const { automation } = await h.ask<{ automation: AutomationView }>('/automations', { flow_id: 'news', trigger: daily });
  await post(h, 'ko', '/automations/' + automation.id + '/run', {}, 409);
  assert.ok(!sent.includes('start'));
  await begin(h, 'ko');
  await until(() => sent.includes('start'));
});

test('다른 Mac이 파일을 받지 못해도 알림과 실행 이력은 기기 언어로 사유까지 보여 준다', async t => {
  const missing = { id: 'a'.repeat(64), type: 'text/plain', name: '보고서 · {0}.txt', size: 3, reads: 'text' as const };
  const h = await pair(t, [board('lost', [{ id: 'summary', files: [missing] }])]);
  await h.comes();
  await h.gives('lost');
  const { automation } = await h.ask<{ automation: AutomationView }>('/automations', { flow_id: 'lost', trigger: daily, locale: 'ja' });
  const path = '/automations/' + automation.id, detail = () => h.ask<AutomationDetail>(path);
  await h.ask(path + '/run', {});
  await until(async () => (await detail()).automation.state === 'failed');
  const { past: [entry] } = await detail();
  const { events } = await h.look(entry.run_id!);
  const { reason, reasonText } = events.find(e => e.type === 'run_failed')!.payload as Record<string, unknown>;
  assert.ok(isAutomationMessage(reasonText) && isAutomationMessage(entry.noteText));
  for (const locale of appLocales) {
    const expected = tr(locale, '시작하지 못했습니다. {0}', tr(locale, '파일을 찾을 수 없습니다.'));
    assert.equal(runProblemText(reasonText, locale), expected);
    assert.equal(runProblemText(entry.noteText, locale), expected);
    if (locale === 'ja') assert.equal(reason, expected);
  }
});
