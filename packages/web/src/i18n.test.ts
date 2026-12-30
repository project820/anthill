import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getAppLocale, getSpeechLocale, languageHeaders, readLanguage, setAppLocale, setSpeechLocale } from './i18n.ts';

test('An explicit choice wins. Only old browsers without the new key keep Korean.', () => {
  const prefs: Record<string, string> = {};
  const read = () => readLanguage({ getItem: key => prefs[key] ?? null }, ['de-DE','ja-JP']);
  assert.deepEqual(read(), { locale: 'ja' });
  prefs['anthill.welcome'] = '1';
  assert.equal(read().locale, 'ko');
  prefs['anthill.language'] = 'fr';
  prefs['anthill.speechLanguage'] = 'ko-KR';
  assert.deepEqual(read(), { locale: 'fr', speech: 'ko-KR' });
  assert.equal(readLanguage(undefined, ['es-419']).locale, 'es');
  assert.equal(readLanguage(undefined, ['it']).locale, 'en');
  assert.equal(readLanguage({getItem: k => k === 'anthill.lastBoard' ? 'b1' : null}, ['ja']).locale,'ko');
});
test('Speech can follow the display or stay fixed across display changes', () => {
  try {
    setAppLocale('en');
    assert.equal(getSpeechLocale(), 'en-US');
    setSpeechLocale('ko-KR');
    setAppLocale('zh-Hant');
    assert.equal(getAppLocale(), 'zh-Hant');
    assert.deepEqual(languageHeaders(), { 'x-anthill-locale': 'zh-Hant', 'x-anthill-speech': 'ko-KR' });
    setSpeechLocale();
    assert.equal(getSpeechLocale(), 'zh-TW');
  } finally { setAppLocale('ko'); setSpeechLocale(); }
});

test('저장 한도로 첫 기록에 실패해도 읽어 둔 앱 언어와 음성 입력을 유지한다', async t => {
  const win = new EventTarget();
  for (const [key, value] of Object.entries({
    window: win, document: { documentElement: { lang: '' } }, navigator: { languages: ['en-US'] },
    localStorage: {
      getItem(name: string) { return name === 'anthill.language' ? 'fr' : name === 'anthill.speechLanguage' ? 'ja-JP' : null; },
      setItem() { throw new Error('quota'); },
    },
  })) {
    const before = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => { if (before) Object.defineProperty(globalThis, key, before); else Reflect.deleteProperty(globalThis, key); });
  }
  const app = await import(new URL('./i18n.ts?storage-full', import.meta.url).href);
  assert.equal(app.getAppLocale(), 'fr');
  app.setAppLocale('es');
  assert.deepEqual(app.languageHeaders(), { 'x-anthill-locale': 'es', 'x-anthill-speech': 'ja-JP' });
});
