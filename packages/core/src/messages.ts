import { appLocales, type AppLocale } from './locale.ts';

/** Keys are source messages, never board contents. Each row follows appLocales without ko. */
export type Messages = Readonly<Record<string, readonly [string, string, string, string, string, string]>>;
export type Dictionary = Readonly<Record<string, string>>;

const dictionaries = new Map<AppLocale, { messages: Dictionary; complete: boolean }>();
export function registerMessages(locale: AppLocale, messages: Dictionary, complete = true) {
  if (!dictionaries.get(locale)?.complete || complete) dictionaries.set(locale, { messages, complete });
}
// Node exposes the original rows for catalog validation. There are no catalog imports here.
export let catalogs: readonly Messages[] = [];
export function registerCatalogs(packs: readonly Messages[]) {
  catalogs = packs;
  const rows = Object.entries(Object.assign({}, ...packs) as Messages);
  for (const [column, locale] of appLocales.slice(1).entries()) {
    registerMessages(locale, Object.fromEntries(rows.map(([source, row]) => [source, row[column]])));
  }
}
export function hasMessages(locale: AppLocale): boolean {
  return locale === 'ko' || dictionaries.get(locale)?.complete === true;
}

/** Substitute only in the format string, never in a previously inserted value. */
export function tr(locale: AppLocale, source: string, ...values: (string | number)[]): string {
  const message = locale === 'ko' ? undefined : dictionaries.get(locale)?.messages;
  const text = message && Object.hasOwn(message, source) ? message[source] : source;
  if (!values.length) return text;
  return text.replace(/\{(\d+)\}/g, (key, n) => values[n] === undefined ? key : String(values[n]));
}
