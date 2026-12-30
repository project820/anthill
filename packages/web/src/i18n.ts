import { useSyncExternalStore } from 'react';
import { browserLanguage, defaultSpeechLocale, isAppLocale, isSpeechLocale, type AppLocale, type SpeechLocale } from '../../core/src/locale.ts';
import { hasMessages, registerMessages, tr, type Dictionary } from '../../core/src/messages.ts';

type LoadDictionary = (locale: Exclude<AppLocale, 'ko'>) => Promise<Dictionary>;

const displayKey = 'anthill.language', speechKey = 'anthill.speechLanguage';
type Preferences = { locale: AppLocale; speech?: SpeechLocale };
export function readLanguage(store: Pick<Storage, 'getItem'> | undefined, preferred: readonly string[]): Preferences {
  const selected = store?.getItem(displayKey), voice = store?.getItem(speechKey);
  const returning = store?.getItem('anthill.welcome') || store?.getItem('anthill.lastBoard');
  const locale = isAppLocale(selected) ? selected : returning ? 'ko' : browserLanguage(preferred);
  return { locale, ...(isSpeechLocale(voice) && { speech: voice }) };
}

const browser = typeof window !== 'undefined' && typeof document !== 'undefined' && !!document.documentElement;
const preferred = () => browser ? (navigator.languages?.length ? navigator.languages : [navigator.language]) : ['ko'];
function initial(): Preferences {
  if (!browser) return { locale: 'ko' };
  try { return readLanguage(localStorage, preferred()); }
  catch { return readLanguage(undefined, preferred()); }
}
const wanted = initial();
let current = hasMessages(wanted.locale) ? wanted : { ...wanted, locale: 'ko' as const };
function remember(locale: AppLocale) {
  if (!browser) return;
  // Remember the first choice before the welcome flag makes this a returning browser, even when its words could not be fetched yet.
  try { localStorage.setItem(displayKey, locale); } catch { /* an ephemeral window */ }
}
remember(wanted.locale);
let loadDictionary: LoadDictionary | undefined;
let selection = 0;
let ready: (() => void) | undefined;
const listeners = new Set<() => void>();
export const getAppLocale = () => current.locale;
export const getSpeechLocale = () => current.speech ?? defaultSpeechLocale(current.locale, preferred());
export const getSpeechChoice = () => current.speech;
export const ui = (source: string, ...args: (string | number)[]) => tr(current.locale, source, ...args);
export const languageHeaders = () => ({ 'x-anthill-locale': getAppLocale(), 'x-anthill-speech': getSpeechLocale() });
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
const snapshot = () => current;
export const useLanguage = () => useSyncExternalStore(subscribe, snapshot, snapshot).locale;

function apply(next: Preferences) {
  if (current.locale === next.locale && current.speech === next.speech) return;
  current = next;
  if (browser) {
    document.documentElement.lang = next.locale;
    window.dispatchEvent(new CustomEvent('anthill-language', { detail: { locale: next.locale, speech: getSpeechLocale() } }));
  }
  for (const fn of listeners) fn();
}
function selectLanguage(locale: AppLocale, save: boolean) {
  const choice = ++selection;
  const finish = (loaded: boolean) => {
    if (choice !== selection) return;
    if (loaded) {
      if (save) remember(locale);
      apply({ ...current, locale });
    }
    if (choice === selection) {
      ready?.();
      ready = undefined;
      return loaded;
    }
  };
  if (hasMessages(locale)) finish(true);
  else if (locale !== 'ko' && loadDictionary) {
    return loadDictionary(locale).then(messages => {
      registerMessages(locale, messages);
      return finish(true);
    }, () => finish(false));
  } else finish(false);
}
export function setAppLocale(locale: AppLocale) {
  if (isAppLocale(locale)) return selectLanguage(locale, true);
}
export function startLanguage(load: LoadDictionary): Promise<void> {
  loadDictionary = load;
  return new Promise(resolve => {
    ready = resolve;
    selectLanguage(wanted.locale, true);
  });
}
export function setSpeechLocale(speech?: SpeechLocale) {
  if (speech !== undefined && !isSpeechLocale(speech)) return;
  try { if (speech) localStorage.setItem(speechKey, speech); else localStorage.removeItem(speechKey); } catch { /* see above */ }
  apply({ ...current, speech });
}
if (browser) {
  document.documentElement.lang = current.locale;
  window.addEventListener('storage', ({ key }) => {
    if (key !== displayKey && key !== speechKey) return;
    try {
      const next = readLanguage(localStorage, preferred());
      apply({ ...current, speech: next.speech });
      if (key === displayKey) void selectLanguage(next.locale, false);
    } catch { /* no local storage */ }
  });
}
