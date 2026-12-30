/** @jsxRuntime automatic */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { appLocales, languageNames, tr, type AutomationGate, type AutomationMessage, type AutomationView } from '@aflow/core';
import messages from '../../core/src/locales/gate-locale.ts';
import type { Api } from './api.ts';
import { Automations, Gate } from './Automations.tsx';
import { automationCounts, automationDisplay, historyText, nextText, notice } from './automationText.ts';
import { getAppLocale, setAppLocale } from './i18n.ts';

const scopeLabel = '외부 전송에 적용되는 결과물 언어 · {0}';
const impact = '결과물 언어에 따라 전송 내용이나 전송 여부가 달라질 수 있습니다. 허용한 언어와 다르면 다시 확인합니다.';
const gate: AutomationGate = {
  node_id: 'send', title: '원문 {0}', kind: 'command', state: 'changed', external: true, hash: 'shown-approval',
  about: 'fixture-command --payload {{steps.report.output.answer}}', varies: ['steps.report.output.answer'],
  changed: ['결과물 언어'], changedText: { 0: { source: '결과물 언어' } }, scopeLocale: 'ja',
};
const draw = (gate: AutomationGate) => renderToStaticMarkup(<Gate gate={gate} owner busy={false}
  allow={() => assert.fail('Rendering cannot approve or revoke a step')} />);

test('the selected output language and its effect appear before reviewing a scoped approval', t => {
  const previous = getAppLocale();
  t.after(() => setAppLocale(previous));
  for (const locale of appLocales) {
    setAppLocale(locale);
    const markup = draw(gate);
    assert.ok(markup.includes(tr(locale, scopeLabel, languageNames.ja)), locale);
    assert.ok(markup.includes(tr(locale, impact)), locale);
    assert.ok(markup.includes(tr(locale, '바뀐 곳 {0}', tr(locale, '결과물 언어'))), locale);
    const control = /<input[^>]*role="switch"[^>]*>/.exec(markup)?.[0];
    assert.ok(control, locale);
    const describedBy = /aria-describedby="([^"]+)"/.exec(control)?.[1];
    assert.ok(describedBy, locale);
    const description = markup.split('id="' + describedBy + '"')[1]?.split('</p>')[0];
    assert.ok(description?.includes(languageNames.ja) && description.includes(tr(locale, impact)), locale);
    assert.ok(markup.includes(tr(locale, '{0} 단계 미리 허용', gate.title)), locale);
  }
});

test('an upstream approval shows the external dependency and an unrelated gate has no language hint', () => {
  const upstream: AutomationGate = {
    ...gate, kind: 'approval', external: false, state: 'allowed', about: '결과 확인 {1}',
    then: [{ title: '파일 원문 {0}', kind: 'task', text: gate.about, external: true }],
  };
  const markup = draw(upstream);
  assert.match(markup, /이어서 외부로 보냄/);
  assert.ok(markup.includes(upstream.about));
  assert.ok(markup.includes(upstream.then![0].title));
  assert.ok(markup.includes(tr('ko', scopeLabel, languageNames.ja)));
  assert.ok(markup.includes(gate.about));
  const unrelated = draw({ ...gate, scopeLocale: undefined, external: false, changed: undefined, changedText: undefined });
  assert.ok(!unrelated.includes(impact));
  assert.doesNotMatch(unrelated, /aria-describedby=/);
});

const when = '2026-12-30T08:00:00.000Z';
const commandReason = '작업 {0}에 실행할 명령이 없습니다.';
const title = '작업 {1} 원문';
const rawFailure = '실행할 수 없는 보드입니다.';
const reason: AutomationMessage = { source: '보드를 먼저 고쳐 주세요. {0}', values: [
  { source: commandReason, values: [title] },
] };
const note: AutomationMessage = { source: '시작하지 못했습니다. {0}', values: [reason] };
const row: AutomationView = {
  id: 'failure', flow_id: 'board', owner: 'fixture', title, locale: 'ja', enabled: true,
  trigger: { kind: 'time', schedule: { every: 'hour', minute: 2 } },
  zone: 'Asia/Seoul', inputs: {}, notify_done: false, created_at: when, updated_at: when, armed_at: when,
  next_at: null, state: 'failed', steps: [], recent: ['failed'], problemText: reason, noteText: note,
};

test('the recipient language formats nested failure messages without translating original values', t => {
  const previous = getAppLocale();
  t.after(() => setAppLocale(previous));
  const untouched = JSON.stringify(row), displayed = new Set<string>();
  for (const locale of appLocales) {
    setAppLocale(locale);
    const expected = tr(locale, reason.source, tr(locale, commandReason, title));
    const expectedNote = tr(locale, note.source, expected);
    assert.equal(notice(row), expectedNote);
    assert.equal(historyText({ id: 1, at: when, state: 'failed', noteText: note }, row.zone), expectedNote);
    assert.equal(nextText(row), expected);
    assert.equal(nextText({ ...row, enabled: false }), tr(locale, '꺼짐 · {0}', expected));
    assert.equal(automationCounts([{ ...row, state: 'new' }]).need, 1);
    const opaque: AutomationMessage = { source: note.source, values: [{ source: '{0}', values: [rawFailure + ' {1}'] }] };
    assert.equal(notice({ ...row, noteText: opaque }), tr(locale, note.source, rawFailure + ' {1}'));
    assert.ok(notice(row).includes(title), locale);
    displayed.add(expectedNote);
  }
  assert.equal(displayed.size, 7);
  assert.equal(JSON.stringify(row), untouched);
});

test('a structured-only problem reaches the expanded approval panel', t => {
  const previous = getAppLocale();
  t.after(() => setAppLocale(previous));
  setAppLocale('en');
  const problem = tr('en', reason.source, tr('en', commandReason, title));
  const markup = renderToStaticMarkup(<Automations api={{} as Api} flows={[]} owner
    rows={[row]} error="" refresh={() => {}} back={() => {}} openRun={() => {}} expanded={row.id} expand={() => {}} />);
  assert.ok(markup.includes('<b>' + problem + '</b>'));
  assert.ok(markup.includes('<p>' + tr('en', note.source, problem) + '</p>'));
});

test('malformed stored message data falls back to the saved text verbatim', t => {
  const previous = getAppLocale();
  t.after(() => setAppLocale(previous));
  setAppLocale('fr');
  const damaged = { source: '시작하지 못했습니다. {0}', values: [null] } as unknown as AutomationMessage;
  assert.equal(automationDisplay(rawFailure, damaged), rawFailure);
});

test('the standalone gate pack contains the six requested translations before catalog registration', () => {
  const translations = messages[impact];
  assert.equal(translations.length, appLocales.length - 1);
  assert.equal(new Set(translations).size, translations.length);
  for (const translation of translations) {
    assert.ok(translation.trim());
    assert.doesNotMatch(translation, /[가-힣{}]/);
  }
});
