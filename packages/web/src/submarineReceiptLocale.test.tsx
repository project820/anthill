import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { appLocales, type AppLocale, type TalkEdit } from '@aflow/core';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { getAppLocale, setAppLocale, ui } from './i18n.ts';
import { submarineEditDisplay, submarineSummary } from './submarineSide.ts';
import type { SubmarineActions } from './SubmarineBar.tsx';
import type { SubmarineSession, SubmarineView } from './submarineSession.ts';

const hooks = registerHooks({
  load: (url, context, next) => url.endsWith('.css') ? { format: 'module', shortCircuit: true, source: '' } : next(url, context),
});
const { SubmarineBar } = await import('./SubmarineBar.tsx');
hooks.deregister();

function inLocale<T>(locale: AppLocale, render: () => T): T {
  const old = getAppLocale();
  try { setAppLocale(locale); return render(); }
  finally { setAppLocale(old); }
}

const noop = () => {};
const act: SubmarineActions = {
  send: noop, listen: noop, mute: noop, choose: noop, resume: noop, luna: noop, withdrawSaid: noop,
  forgetNote: noop, askAgain: noop, confirm: noop, cancel: noop, again: noop, stop: noop, undo: noop, leave: noop, takeOver: noop,
};
const sound: SubmarineSession['sound'] = {
  view: () => ({ level: 0, text: '취소', guess: '', speaking: false, settling: false }), subscribe: () => noop,
};
const base: SubmarineView = {
  on: true, starting: false, phase: 'idle', say: '', tone: 'plain', choices: [], resumable: false, points: [], lock: 'idle',
  live: false, halted: false, turn: 'turn:1', mic: 'off', speaking: false, queued: 0, canUndo: false, fresh: false, elsewhere: false,
};
type Proposal = NonNullable<SubmarineView['proposal']>;
const draw = (view: SubmarineView, aside = false) => renderToStaticMarkup(createElement(SubmarineBar, { view, sound, act, aside }));

test('multi-step proposal labels follow all seven display locales while preserving their operands', () => {
  const title = '취소 / 연결 · 原文 → {0}';
  const steps = ['생각 추가 · ' + title, '이름 변경 · 저장 → 決済 {1}'];
  const proposal: Proposal = { id: 'p-1', turn: base.turn, summary: steps.join(' / '), steps, ways: [title], keeps: false, lines: ['취소'],
    texts: [{ name: '취소', lead: '미리보기', was: '저장', now: '확정하기', tail: '서브마린' }] };
  const original = structuredClone(proposal);
  const labels = [
    ['생각 추가', '이름 변경'],
    ['Add draft', 'Rename'],
    ['下書きを追加', '名前を変更'],
    ['添加草稿', '重命名'],
    ['新增草稿', '重新命名'],
    ['Añadir borrador', 'Cambiar nombre'],
    ['Ajouter un brouillon', 'Renommer'],
  ];
  for (const [i, locale] of appLocales.entries()) inLocale(locale, () => {
    const [add, rename] = labels[i];
    const summary = add + ' · ' + title + ' / ' + rename + ' · 저장 → 決済 {1}';
    const view = { ...base, phase: 'confirm' as const, proposal };
    const html = draw(view);
    assert.ok(html.includes('<strong>' + summary + '</strong>'), locale);
    assert.ok(html.includes('<li>' + add + ' · ' + title + '</li>'), locale);
    assert.ok(html.includes('<li>' + rename + ' · 저장 → 決済 {1}</li>'), locale);
    assert.ok(html.includes('미리보기<del>저장</del><ins>확정하기</ins>서브마린'), locale);
    assert.ok(html.includes('<b>' + title + '</b>'), locale);
    assert.ok(html.includes('<span>취소</span>'), locale);
    const compact = draw({ ...view, talk: { model: 'fixture', name: 'Fixture', vendor: 'Fixture', opening: false } }, true);
    assert.ok(compact.includes('<strong title="' + summary + '">' + summary + '</strong>'), locale);
    assert.deepEqual(proposal, original, locale);
  });
});

test('legacy receipt display translates edit and status labels but does not write to the stored edit', () => {
  const edit: TalkEdit = { proposal_id: 'edit-17', state: 'undone', summary: '되돌리기 · 생각 추가 · 저장 / 연결 · {0}' };
  const before = structuredClone(edit);
  assert.deepEqual(inLocale('en', () => submarineEditDisplay(edit)), {
    status: 'Undone', summary: 'Undo · Add draft · 저장 / 연결 · {0}',
  });
  assert.deepEqual(inLocale('fr', () => submarineEditDisplay({ ...edit, summary: 'Undo · Add draft · 저장 / 연결 · {0}' })), {
    status: 'Annulé', summary: 'Annuler · Ajouter un brouillon · 저장 / 연결 · {0}',
  });
  assert.deepEqual(edit, before);
});

test('literal catalog keys stay untouched even inside older undo frames', () => {
  inLocale('en', () => {
    for (const title of ['취소', '저장했습니다.', '문장 확정 · {0} · 이 Mac 안에서 처리', '서브마린 · {0}']) {
      assert.notEqual(ui(title), title);
      assert.equal(submarineSummary(title), title);
      assert.equal(submarineSummary('되돌리기 · ' + title), 'Undo · ' + title);
    }
    assert.equal(submarineSummary('생각 추가 · {0}'), 'Add draft · {0}');
    assert.equal(submarineSummary('이름 변경 · {0} → {1}'), 'Rename · {0} → {1}');
    assert.equal(submarineSummary('저장', ['이름 변경 · A → B']), '저장');
  });
});

test('an unstructured legacy plan never translates the next step’s last operand as a node type', () => {
  const steps = ['종류 변경 · 검토 / 원문 → 생각', '이름 변경 · 시작 → 메모'];
  const stored = steps.join(' / ');
  inLocale('en', () => {
    assert.equal(submarineSummary(stored), 'Change type · 검토 / 원문 → 생각 / 이름 변경 · 시작 → 메모');
    assert.equal(submarineSummary(stored, steps), 'Change type · 검토 / 원문 → Draft / Rename · 시작 → 메모');
    assert.equal(submarineSummary(steps[0], [steps[0]]), 'Change type · 검토 / 원문 → Draft');
  });
});

test('save status is translated at render time while transcript and assistant answers remain as spoken', () => {
  const view: SubmarineView = { ...base, tone: 'done', say: '저장했습니다. 연결 · 취소 → 저장' };
  inLocale('en', () => {
    const html = draw(view);
    assert.ok(html.includes('role="status" data-tone="done">Saved. Connect · 취소 → 저장</p>'));
    assert.ok(html.includes('“취소”</p>'));
    const raw = draw({ ...view, tone: 'plain' });
    assert.ok(raw.includes('>저장했습니다. 연결 · 취소 → 저장</p>'));
    const talk = draw({ ...view, talk: { model: 'm', name: 'M', vendor: 'Fixture', opening: false, answer: view.say } });
    assert.ok(talk.includes('>저장했습니다. 연결 · 취소 → 저장</p>'));
  });
  inLocale('ja', () => {
    assert.ok(draw(view).includes('保存しました。 接続 · 취소 → 저장</p>'));
  });
  assert.equal(view.say, '저장했습니다. 연결 · 취소 → 저장');
});
