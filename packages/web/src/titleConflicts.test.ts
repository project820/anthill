/// <reference types="node" />
import { appLocales } from '@aflow/core';
import { getAppLocale, setAppLocale, ui } from './i18n.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ConflictEditableField, EditableField } from './StylePanel.tsx';
import { titleEdit } from './canvasKeys.ts';
import { fieldConflicts, fieldKey, keepTitle, pendingTitles, resolveTitle, TitleConflictScope } from './titleConflicts.tsx';

test('캔버스 충돌은 보드 재진입 때 복구하고 해당 초안만 해제한다', () => {
  const first = { id: 'node', title: '원격 제목', draft: '원래 초안' };
  const second = { ...first, id: 'other', draft: '다음 초안' };
  assert.equal(titleEdit('기존 제목', first.title, first.draft), false);
  keepTitle('a', first);
  keepTitle('a', { ...first });
  keepTitle('a', second);
  assert.deepEqual(pendingTitles('b'), []);
  assert.deepEqual(pendingTitles('a'), [first, second]);
  assert.deepEqual(resolveTitle('a', first), [second]);
  assert.deepEqual(resolveTitle('a', second), []);
});

test('속성 제목은 다른 선택과 탭 재마운트에서 격리하고 명시적으로 해제한다', () => {
  const render = (flowId: string, nodeId: string, label = '제목') => renderToStaticMarkup(
    createElement(TitleConflictScope, { flowId, nodeId },
      createElement(EditableField, { label, value: '원격 제목', save: () => assert.fail() })));
  const key = fieldKey({ flowId: 'a', nodeId: 'n' }, '제목')!;
  fieldConflicts.set(key, '내 초안');
  assert.doesNotMatch(render('a', 'm'), /내 초안/);
  assert.doesNotMatch(render('b', 'n'), /내 초안/);
  assert.doesNotMatch(render('a', 'n', '보드 제목'), /내 초안/);
  assert.match(render('a', 'n'), /value="내 초안"/);
  assert.match(render('a', 'n'), /현재 값 유지/);
  fieldConflicts.delete(key);
  assert.doesNotMatch(render('a', 'n'), /내 초안|현재 값 유지/);
});

test('다른 언어에서도 보드 제목의 충돌 초안을 복구하고 다른 보드와 구별한다', () => {
  const before = getAppLocale();
  const key = fieldKey({ flowId: 'board' }, '보드 제목')!;
  const draft = 'Brouillon · 東京 {0}';
  const render = (flowId: string) => renderToStaticMarkup(createElement(TitleConflictScope, { flowId },
    createElement(ConflictEditableField, { bare: true, label: '보드 제목', value: '원격 제목', save: () => assert.fail() })));
  fieldConflicts.set(key, draft);
  try {
    for (const locale of appLocales) {
      setAppLocale(locale);
      const html = render('board');
      assert.ok(html.includes('aria-label="' + ui('보드 제목') + '"'), locale);
      assert.ok(html.includes(draft) && html.includes('data-title-conflict="field"'), locale);
      assert.ok(!render('other').includes(draft), locale);
      assert.equal(fieldConflicts.get(key), draft);
    }
  } finally { fieldConflicts.delete(key); setAppLocale(before); }
});
