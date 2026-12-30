/** Presentation, speech recognition, and the language of a stored run are separate choices. */
export const appLocales = ['ko', 'en', 'ja', 'zh-Hans', 'zh-Hant', 'es', 'fr'] as const;
export type AppLocale = typeof appLocales[number];
export const languageNames: Record<AppLocale, string> = {
  ko: '한국어', en: 'English', ja: '日本語', 'zh-Hans': '简体中文', 'zh-Hant': '繁體中文', es: 'Español', fr: 'Français',
};
export const speechLocales = ['ko-KR', 'en-US', 'ja-JP', 'zh-CN', 'zh-TW', 'zh-HK', 'es-ES', 'fr-FR'] as const;
export type SpeechLocale = typeof speechLocales[number];
export function isAppLocale(value: unknown): value is AppLocale {
  return typeof value === 'string' && appLocales.some(code => code === value);
}
export function isSpeechLocale(value: unknown): value is SpeechLocale {
  return typeof value === 'string' && speechLocales.some(code => code === value);
}
export function speechLanguage(code: SpeechLocale): AppLocale {
  return displayLanguage(code)!;
}

/** An explicit script wins over a region (e.g. zh-Hans-TW). Ignore malformed preferences. */
export function displayLanguage(tag: string): AppLocale | undefined {
  try {
    const { language, script, region } = new Intl.Locale(tag.replaceAll('_', '-'));
    if (language !== 'zh') return isAppLocale(language) ? language : undefined;
    if (script === 'Hant') return 'zh-Hant';
    if (script === 'Hans') return 'zh-Hans';
    return region === 'TW' || region === 'HK' || region === 'MO' ? 'zh-Hant' : 'zh-Hans';
  } catch { return undefined; }
}
export function browserLanguage(preferred: readonly string[]): AppLocale {
  for (const tag of preferred) {
    const lang = displayLanguage(tag);
    if (lang) return lang;
  }
  return 'en';
}

const defaults: Record<AppLocale, SpeechLocale> = {
  ko: 'ko-KR', en: 'en-US', ja: 'ja-JP', 'zh-Hans': 'zh-CN', 'zh-Hant': 'zh-TW', es: 'es-ES', fr: 'fr-FR',
};
export const localeTag = (locale: AppLocale): string => defaults[locale];
export function defaultSpeechLocale(locale: AppLocale, preferred: readonly string[] = []): SpeechLocale {
  for (const tag of preferred) {
    if (displayLanguage(tag) !== locale) continue;
    const { language, region } = new Intl.Locale(tag.replaceAll('_', '-'));
    const candidate = language + '-' + region;
    if (isSpeechLocale(candidate) && speechLanguage(candidate) === locale) return candidate;
    return defaults[locale];
  }
  return defaults[locale];
}
const writing: Record<AppLocale, string> = {
  ko: 'Korean', en: 'English', ja: 'Japanese', 'zh-Hans': 'Simplified Chinese (简体中文)',
  'zh-Hant': 'Traditional Chinese (繁體中文)', es: 'Spanish', fr: 'French',
};
export function languageInstruction(locale: AppLocale): string {
  return 'Write your reply and newly created titles, node labels, descriptions and output in ' + writing[locale] +
    ', even if the request or examples are in another language. Keep quoted text, explicitly requested names, existing user content, code, identifiers, schema keys, URLs, numbers, units and currency intact.';
}
