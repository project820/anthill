import assert from 'node:assert/strict';
import { test } from 'node:test';
import { requestLocale, requestSpeechLocale, withRequestLanguage } from './language.ts';

test('Overlapping requests cannot exchange their language, and old callers keep Korean', async () => {
  const run = (app?: string, speech?: string) => withRequestLanguage(
    { 'x-anthill-locale': app, 'x-anthill-speech': speech }, async () => {
      await new Promise(resolve => setImmediate(resolve));
      return [requestLocale(), requestSpeechLocale()];
    });
  assert.deepEqual(await Promise.all([run('en','ko-KR'), run('zh-Hant','zh-HK'), run('fr'), run('bad','bad'), run()]),
    [['en','ko-KR'],['zh-Hant','zh-HK'],['fr','fr-FR'],['ko','ko-KR'],['ko','ko-KR']]);
  assert.equal(requestLocale(), 'ko');
});
