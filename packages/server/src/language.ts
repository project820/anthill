import { AsyncLocalStorage } from 'node:async_hooks';
import type { IncomingHttpHeaders } from 'node:http';
import { defaultSpeechLocale, isAppLocale, isSpeechLocale, type AppLocale, type SpeechLocale } from '@aflow/core';

// Each request gets a fixed choice. No browser can change the language of another in-flight request.
const language = new AsyncLocalStorage<{ locale: AppLocale; speech: SpeechLocale }>();
export const requestLocale = (): AppLocale => language.getStore()?.locale ?? 'ko';
export const requestSpeechLocale = (): SpeechLocale => language.getStore()?.speech ?? 'ko-KR';
export function withLocale<T>(locale: AppLocale, callback: () => T, speech = defaultSpeechLocale(locale)): T {
  return language.run({ locale, speech }, callback);
}
export function withRequestLanguage<T>(headers: IncomingHttpHeaders, callback: () => T): T {
  const app = headers['x-anthill-locale'], voice = headers['x-anthill-speech'];
  return withLocale(isAppLocale(app) ? app : 'ko', callback, isSpeechLocale(voice) ? voice : undefined);
}
