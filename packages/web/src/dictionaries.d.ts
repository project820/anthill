declare module 'virtual:anthill-dictionaries' {
  type Language = Exclude<import('../../core/src/locale.ts').AppLocale, 'ko'>;
  type Dictionary = import('../../core/src/messages.ts').Dictionary;
  export function loadDictionary(locale: Language): Promise<Dictionary>;
}
