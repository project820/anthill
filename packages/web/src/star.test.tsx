/** @jsxRuntime automatic */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { appLocales, tr } from '@aflow/core';
import messages from '../../core/src/locales/star.ts';
import type { Api } from './api.ts';
import { AboutSource, StarAsk } from './Star.tsx';
import { getAppLocale, setAppLocale } from './i18n.ts';

const api = { star: () => assert.fail('그리면서 물었습니다.'), answerStar: () => assert.fail('누르지 않았는데 답했습니다.') } as unknown as Api;

test('소스 링크와 라이선스는 모두에게, 스타 버튼은 주인에게만 보인다', (t) => {
  const before = getAppLocale();
  t.after(() => setAppLocale(before));
  for (const locale of appLocales) {
    setAppLocale(locale);
    const [owner, guest] = [true, false].map((owner) => renderToStaticMarkup(<AboutSource api={api} owner={owner} />)), give = tr(locale, '스타 주기');
    for (const html of [owner!, guest!]) { assert.match(html, /href="https:\/\/github\.com\/project820\/anthill"/); assert.match(html, /AGPL-3\.0/); }
    assert.ok(owner!.includes('>' + give + '</button>'));
    assert.ok(!guest!.includes(give + '</button>'));
  }
});

test('서버가 물으라고 하기 전에는 카드를 그리지 않는다', () => {
  assert.equal(renderToStaticMarkup(<StarAsk api={api} completed={9} quiet={false} />), '');
});

test('스타 문구는 여섯 언어에 모두 있다', () => {
  for (const [korean, said] of Object.entries(messages)) {
    assert.equal(said.length, appLocales.length - 1, korean);
    for (const one of said) { assert.ok(one, korean); assert.deepEqual(one.match(/\{\d\}/g) ?? [], korean.match(/\{\d\}/g) ?? [], one); }
  }
});
