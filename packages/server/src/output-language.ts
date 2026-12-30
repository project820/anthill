import { displayLanguage, pageRoot, workOfOutput, type AppLocale } from '@aflow/core';

/** Whether a page says in its own tag that it is in another language. One without a word for it takes the language of its work. */
export function pageInOther(html: string, asked: AppLocale | undefined): boolean {
  const { language } = pageRoot(html);
  return language !== undefined && displayLanguage(language) !== asked;
}

const rec = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const list = (value: unknown) => Array.isArray(value) ? value.map(rec) : [];
/** Whether a result, or a part of it that is handed on by itself, names another language than the one it was asked for. What names none is taken as it is. */
export function inOther(output: unknown, asked: AppLocale): boolean {
  const all = rec(output), made = rec(all.made);
  // The page as it is handed on, out of its code fence. A model asked for one writes it straight into its form.
  const pages = [workOfOutput(made), ...(all.html === undefined ? [] : [workOfOutput(all, 'page')])];
  return [all, made, ...list(all.parts), ...list(made.items)].some(({ locale }) => locale !== undefined && locale !== null && locale !== '' && (typeof locale !== 'string' || displayLanguage(locale) !== asked)) ||
    pages.some((page) => page?.kind === 'page' && pageInOther(page.html, asked));
}
