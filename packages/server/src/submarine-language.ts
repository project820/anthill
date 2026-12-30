import { languageInstruction, mayAgree, speechLanguage, tr, type AppLocale, type CommandError } from '@aflow/core';
import { parseIntent, takesBack, type Intent } from '../../web/src/submarineIntent.ts';
import { readCommand } from '../../web/src/submarineCommands.ts';
import { SubmarineValidationError } from '../../core/src/submarineContext.ts';
import { requestLocale, requestSpeechLocale } from './language.ts';

/** Use only for application-authored text. Board content, names and quotes are passed as values. */
export const dialogueText = (source: string, ...values: (number | string)[]) => tr(requestLocale(), source, ...values);

/** Contract diagnostics have authored labels. Field names from a request stay verbatim. */
export function submarineValidationText(error: CommandError, fallback: string): string {
  const locale = requestLocale();
  if (error instanceof SubmarineValidationError) return error.display(locale);
  const message = tr(locale, error.message);
  return locale !== 'ko' && message === error.message && error.message === error.sourceMessage ? tr(locale, fallback) : message;
}

export function inputLocales(): AppLocale[] {
  return [...new Set([speechLanguage(requestSpeechLocale()), requestLocale()])];
}

export function currentIntents(text: string): { locale: AppLocale; intent: Intent }[] {
  return inputLocales().flatMap((locale) => {
    const intent = locale === 'ko' ? parseIntent(text) : readCommand(text, locale);
    return intent ? [{ locale, intent }] : [];
  });
}

const koreanApproval = /^(?:(?:네|응|좋네|좋아|그래|알겠어)[,，]?\s*)?(?:(?:(?:일단|우선|지금은?|이대로|그대로|그걸로|그렇게)\s*)?(?:저장|확정|적용)\s*(?:해(?:\s*(?:줘|주세요))?요?|하자)|(?:이대로|그대로|그걸로|그렇게)\s*(?:하자|가자))$/u;

export function koreanOnly(locale = requestLocale(), speech = requestSpeechLocale()): boolean {
  return locale === 'ko' && speech === 'ko-KR';
}

/** Only a Korean-only turn can rely on the model to interpret an acknowledgement. */
export function explicitSubmarineApproval(text: string): boolean {
  if (koreanOnly()) return mayAgree(text);
  const phrase = text.normalize('NFC').trim().replace(/[.!。！]+$/u, '').trimEnd();
  return currentIntents(text).some(({ locale, intent }) => locale === 'ko'
    ? koreanApproval.test(phrase)
    : intent.kind === 'affirm' && intent.explicit === true);
}

export function correctsSubmarine(text: string): boolean {
  return currentIntents(text).some(({ locale, intent }) => locale === 'ko' ? takesBack(text)
    : 'instead' in intent && intent.instead === true);
}

export function submarineLanguageInstruction(locale = requestLocale(), speech = requestSpeechLocale()): string {
  return [
    'By default: ' + languageInstruction(locale),
    'Follow the current user’s explicit output-language request. Keep exact names and evidence excerpts verbatim.',
    'The speech recognition locale is ' + speech + '. The user can also type in the app language. Neither the transcript nor its language changes the default output language.',
    koreanOnly(locale, speech) ? '' : 'Ask which endpoint is meant if timing leaves the direction uncertain. Acknowledgements do not authorize confirmation.',
  ].filter(Boolean).join(' ');
}

const restore: Record<AppLocale, Record<'words' | 'card', RegExp>> = {
  ko: { words: /^(?:다시 묻기|다시 답해 줘|아까 물어본 거 다시 답해 줘|아까 물어본 거 다시 답해 주세요)$/u, card: /^(?:아까 그 제안 다시 보여 줘|카드 다시 보여 줘)$/u },
  en: { words: /^(?:please )?(?:answer again|answer (?:my|the) last question again)$/iu, card: /^(?:please )?show (?:the|that) (?:proposal|card) again$/iu },
  ja: { words: /^(?:もう一度|もういちど)(?:答えて|回答して)(?:ください)?$/u, card: /^(?:前の提案|この提案|その提案|カード)をもう一度見せて(?:ください)?$/u },
  'zh-Hans': { words: /^(?:请)?(?:再回答一次|再回答刚才的问题)$/u, card: /^(?:请)?(?:再显示|再看看)(?:刚才的|那个)?(?:提案|卡片)$/u },
  'zh-Hant': { words: /^(?:請)?(?:再回答一次|再回答剛才的問題)$/u, card: /^(?:請)?(?:再顯示|再看看)(?:剛才的|那個)?(?:提案|卡片)$/u },
  es: { words: /^(?:responde otra vez|vuelve a responder)(?:,? por favor)?$/iu, card: /^(?:vuelve a mostrar|muestra otra vez) (?:la propuesta|la tarjeta)(?:,? por favor)?$/iu },
  fr: { words: /^(?:réponds à nouveau|réponds encore une fois)(?:,? s['’]il te plaît)?$/iu, card: /^(?:montre|affiche) de nouveau (?:la proposition|la carte)(?:,? s['’]il te plaît)?$/iu },
};

export function restoresSubmarine(text: string, target: 'words' | 'card'): boolean {
  const normalized = text.normalize('NFC').trim();
  return inputLocales().some((locale) =>
    restore[locale][target].test(normalized.replace(locale === 'ko' ? /[.?!。]+$/u : /[.!。！]+$/u, '')));
}

const proposalNames: Record<AppLocale, RegExp> = {
  ko: /^(?:이|그|지금)\s*(?:제안|카드)(?:의)?\s*이름(?:만|을|은)\s*(?:(?<name>.+?)(?:으?로)\s*)?(?:바꿔|변경해|고쳐|해)\s*(?:줘|주세요)?$/u,
  en: /^(?:please )?(?:rename (?:the|this|that) proposal|change (?:only )?the (?:proposal name|name of (?:this|the) proposal))(?: to (?<name>.+))?$/iu,
  ja: /^(?:(?:その|この)提案の名前(?:だけ)?を)(?:(?<name>.+?)に)?(?:変えて|変更して)(?:ください)?$/u,
  'zh-Hans': /^(?:请)?(?:只)?(?:把|将)?(?:这个|该|此)提案的名称(?:改(?:为|成)(?<name>.+)|改一下)$/u,
  'zh-Hant': /^(?:請)?(?:只)?(?:把|將)?(?:這個|該|此)提案的名稱(?:改(?:為|成)(?<name>.+)|改一下)$/u,
  es: /^(?:por favor,? )?(?:cambia (?:solo )?el nombre de (?:esta|la) propuesta|renombra (?:esta|la) propuesta)(?: a (?<name>.+))?$/iu,
  fr: /^(?:renomme (?:cette|la) proposition|change seulement le nom de (?:cette|la) proposition)(?: en (?<name>.+))?$/iu,
};

/** undefined: no correction request; null: explicitly asked to change just the name, without choosing one. */
export function proposalTitleChange(text: string): string | null | undefined {
  const phrase = text.trim().replace(/[.!。！]+$/u, '').trimEnd();
  for (const locale of inputLocales()) {
    const edit = proposalNames[locale].exec(phrase);
    if (edit && !/[?？]/u.test(phrase.slice(0, edit.groups?.name === undefined ? phrase.length : -edit.groups.name.length)))
      return edit.groups?.name?.trim() ?? null;
  }
}
