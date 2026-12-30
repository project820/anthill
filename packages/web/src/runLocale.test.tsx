/** @jsxRuntime automatic */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { appLocales, applyOps, compilePrompt, localeTag, templateDoc, templates, tr, type Approval, type ChoicesWork, type EdgeType, type StepVisit, type TableWork } from '@aflow/core';
import messages from '../../core/src/locales/run.ts';
import type { Api } from './api.ts';
import { doingOf } from './Doing.tsx';
import { RunInputForm } from './RunInputForm.tsx';
import { inferRunInputs, isRunComposition, RunMessage, runDateTime, runNumber, setRunInput } from './RunInputValues.ts';
import { checkMessage } from './RunPlayback.ts';
import { ApprovalCard, approvalReply } from './Runs.tsx';
import { chartSvg } from './chartArt.ts';
import { setAppLocale } from './i18n.ts';
import { removeNodes } from './groupEdit.ts';
import { promptBoard } from './promptBoard.ts';

const when = '2026-12-30T01:15:12.000Z';
const doc = templateDoc(templates[0], { id: 'f_test' });
const args = ['test-command', '원문 {0}', '--flag'];
const cwd = '/tmp/승인';
const approval: Approval = {
  run_id: 'r_test', node_id: 'n_test', visit: 2, args: { argv: args, cwd },
  args_hash: 'original-approval-hash', status: 'pending', decided_by: null, decided_at: null,
};

test('run translations cover six target spellings and retain the message placeholders', () => {
  for (const [source, translations] of Object.entries(messages)) {
    const args = (text: string) => [...text.matchAll(/\{\d+\}/g)].map(([placeholder]) => placeholder).sort();
    assert.equal(translations.length, 6, source);
    for (const translation of translations) {
      assert.ok(translation.trim(), source);
      assert.deepEqual(args(translation), args(source), source);
    }
  }
});

test('approval display changes in seven spellings while command arguments and choice replies stay original', () => {
  const labels = new Set<string>();
  const title = '원문 승인 {1}';
  const choices = { options: [{ name: '파일 이름 {0}' }] } as ChoicesWork;
  const before = JSON.stringify(approval);
  try {
    for (const locale of appLocales) {
      setAppLocale(locale);
      const markup = renderToStaticMarkup(<ApprovalCard approval={approval} title={title}
        command={{ argv: args, cwd }} canTrust disabled={false} before={null}
        decide={() => assert.fail('Rendering cannot make an approval decision')} />);
      const label = tr(locale, '승인 대기 · {0}', title);
      labels.add(label);
      assert.ok(markup.includes(label));
      assert.ok(markup.includes(cwd));
      assert.ok(markup.includes('원문 {0}'));
      assert.ok(markup.includes(tr(locale, '이 명령 항상 허용')));
      assert.equal(approvalReply(' 검토 근거 ', 0, choices), '고른 것: 1번 파일 이름 {0}\n검토 근거');
      assert.equal(JSON.stringify(approval), before);
    }
    assert.equal(labels.size, 7);
  } finally { setAppLocale('ko'); }
});

test('input forms and lint diagnostics localize controls while preserving keys and values', () => {
  const board = { ...doc, nodes: [{ ...doc.nodes[0], kind: 'decision' as const,
    body: 'inputs.person을 확인합니다.', rule: 'inputs.flag == true' }] };
  const inputs = { person: '원문 {0}', flag: false };
  const storage = { getItem: () => JSON.stringify({ values: inputs }), setItem: () => assert.fail('Rendering cannot save a draft') };
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: storage });
  try {
    assert.deepEqual(inferRunInputs(board), [{ path: ['person'], type: 'text' }, { path: ['flag'], type: 'boolean' }]);
    for (const locale of appLocales) {
      setAppLocale(locale);
      const markup = renderToStaticMarkup(<RunInputForm api={{} as Api} doc={board}
        busy={false} blocked={false} onStart={() => assert.fail('Rendering cannot start a run')} />);
      assert.ok(markup.includes(tr(locale, '대상 인물')));
      assert.ok(markup.includes('원문 {0}'));
      assert.match(markup, /value="false" selected=""/);
      assert.deepEqual(setRunInput(inputs, ['flag'], true), { person: '원문 {0}', flag: true });
      const issue = { code: 'unknown_port', message: '노드에 포트 "구분 {0}"가 없습니다.' };
      assert.equal(checkMessage(issue), tr(locale, '노드에 포트 "{0}"가 없습니다.', '구분 {0}'));
      assert.equal(issue.message, '노드에 포트 "구분 {0}"가 없습니다.');
    }
    const error = new RunMessage('항목 이름을 입력해 주세요.');
    setAppLocale('en');
    assert.equal(error.display(), 'Enter a field name.');
    setAppLocale('fr');
    assert.equal(error.display(), 'Saisissez un nom de champ.');
  } finally {
    if (prior) Object.defineProperty(globalThis, 'sessionStorage', prior);
    else Reflect.deleteProperty(globalThis, 'sessionStorage');
    setAppLocale('ko');
  }
});

test('chart and counters format by app language without changing dates, raw steps, or row content', () => {
  const table: TableWork = { kind: 'table', title: '원문', about: '', columns: [{name: '항목', unit: ''}, {name: '측정값', unit: ''}],
    rows: [['<원문>', '1200.25'], ['표시용', '없음']], chart: { kind: 'bar', label: 0, values: [1] }, sources: [] };
  const step = { status: 'claimed', doing: { phase: 'each', about: ['1 / 2개 · 원문 · 다음 {0}'] } } as StepVisit;
  try {
    for (const locale of appLocales) {
      setAppLocale(locale);
      const expected = new Date(when).toLocaleString(localeTag(locale), {
        month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
      });
      assert.equal(runDateTime(when), expected);
      assert.equal(runNumber(0.00005), new Intl.NumberFormat(localeTag(locale), { maximumSignificantDigits: 21 }).format(0.00005));
      const chart = chartSvg(table);
      assert.ok(chart.includes('&lt;원문&gt;'));
      assert.ok(chart.includes(new Intl.NumberFormat(localeTag(locale)).format(1200.25)));
      assert.equal(doingOf(step, undefined)?.label, tr(locale, '항목 {0} / {1}개', 1, 2));
      assert.match(doingOf(step, undefined)!.about[0], /원문 · 다음 \{0\}/);
    }
    assert.deepEqual(table.rows, [['<원문>', '1200.25'], ['표시용', '없음']]);
    assert.equal(step.doing!.about[0], '1 / 2개 · 원문 · 다음 {0}');
  } finally { setAppLocale('ko'); }
});

test('prompt board generation localizes new defaults and preserves existing names and source', () => {
  const source = '# 原題\n\n먼저 계획합니다.\n\nÉcrire la suite.';
  const existing: EdgeType = { id: 'prompt-fill', name: '사용자 선 이름', description: '', exec: false, style: { color: '#4fb3a5', pattern: 'dotted', width: 1.5 } };
  const board = { ...doc, flow: { ...doc.flow, edge_types: [existing] } };
  try {
    for (const locale of appLocales) {
      setAppLocale(locale);
      const made = promptBoard(board, source);
      const next = applyOps(board, made.ops);
      assert.equal(next.nodes.find(n => n.id === made.folder)?.title, tr(locale, '글'));
      assert.equal(next.nodes.find(n => n.id === made.step)?.title, tr(locale, '결과 만들기'));
      assert.equal(next.flow.edge_types?.find(t => t.id === existing.id)?.name, existing.name);
      assert.equal(compilePrompt(next, made.folder), source.trimEnd());
      const title = tr(locale, '결과 만들기');
      const authored = promptBoard(board, source, { step:title });
      const literal = applyOps(board, authored.ops);
      const renamed = applyOps(next, [{op:'node.update', id:made.step, set:{ title }}]);
      setAppLocale(locale === 'fr' ? 'ja' : 'fr');
      const remove = (doc: typeof next, item: typeof made) =>
        applyOps(doc,removeNodes(doc,[item.folder])).nodes.some(n => n.id === item.step);
      assert.equal(remove(next,made),false);
      assert.equal(remove(literal,authored),true);
      assert.equal(remove(renamed,made),true);
      setAppLocale(locale);
      const explicit = promptBoard(board, source, { step: '原文 {0}', title: '그대로' });
      assert.equal(applyOps(board, explicit.ops).nodes.find(n => n.id === explicit.step)?.title, '原文 {0}');
    }
  } finally { setAppLocale('ko'); }
});

test('CJK composition guards handle native composition and the legacy 229 event', () => {
  assert.equal(isRunComposition({ isComposing: true, keyCode: 13 }), true);
  assert.equal(isRunComposition({ isComposing: false, keyCode: 229 }), true);
  assert.equal(isRunComposition({ isComposing: false, keyCode: 13 }), false);
});
