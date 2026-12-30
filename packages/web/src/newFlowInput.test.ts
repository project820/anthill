import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appLocales, templates } from '@aflow/core';
import { getAppLocale, setAppLocale, ui } from './i18n.ts';
import { needsPrompt, newFlowInput, promptLength, unsavedNewFlow } from './newFlowInput.ts';

test('보드 제목이 넘치면 이모지를 자르지 않고 원문을 함께 넘긴다', () => {
  const original = '旅'.repeat(159) + '🗼Paris';
  assert.equal(needsPrompt('旅'.repeat(160)), false);
  assert.equal(needsPrompt(original), true);
  assert.deepEqual(newFlowInput(original), { title: '旅'.repeat(40), starter: 'blank', prompt: original });
  for (const suffix of ['🗼', '👩🏼‍⚕️', 'e\u0301']) {
    const text = 'a'.repeat(39) + suffix + 'X'.repeat(200);
    assert.equal(newFlowInput(text).title, 'a'.repeat(39));
    assert.equal(newFlowInput(text).prompt, text);
    assert.equal(newFlowInput(text, templates[0]).prompt, text);
    assert.equal(newFlowInput(text, templates[0]).starter, templates[0].id);
  }
});

test('숫자만 있는 입력과 제목이 없는 글도 원문을 유지하고 새 보드를 연다', () => {
  const previous = getAppLocale();
  try {
    for (const code of appLocales) {
      setAppLocale(code);
      const numbers = '7'.repeat(501), symbols = '🗼'.repeat(251);
      assert.deepEqual(newFlowInput(numbers), { title: numbers.slice(0,40), starter: 'blank', prompt: numbers });
      assert.deepEqual(newFlowInput(symbols), { title: ui('새 보드'), starter: 'blank', prompt: symbols });
      assert.deepEqual(newFlowInput('  '), { title: ui('새 보드'), starter: 'topic' });
      assert.deepEqual(newFlowInput('  東京 · 원문  '), { title: '東京 · 원문', starter: 'topic' });
      assert.equal(newFlowInput('', templates[0]).title, ui(templates[0].title));
    }
  } finally { setAppLocale(previous); }
});

test('긴 글 안내는 이모지와 결합 문자를 한 글자로 센다', () => {
  assert.equal(promptLength('  ' + '旅'.repeat(159) + '🗼Paris  '), 165);
  assert.equal(promptLength('e\u0301👩🏼‍⚕️가한字'), 5);
  assert.equal(promptLength('한글中文日本語éA'), 9);
});

test('세션 만료 시 첫 보드의 입력도 저장하지 않은 글로 취급한다', () => {
  const field = { value: '  ' };
  const page = { querySelector: (selector: string) => selector === '.start-flow textarea[data-unsent]' ? field : null } as unknown as Document;
  assert.equal(unsavedNewFlow(page), false);
  field.value = '최종 검토 · 取消訂單 {0}';
  assert.equal(unsavedNewFlow(page), true);
  assert.equal(unsavedNewFlow({querySelector: () => null}), false);
});
