import { appLocales, automationMessageText, languageInstruction, tr, type AppLocale, type AutomationMessage } from '@aflow/core';
import { requestLocale } from './language.ts';
import { checkSelection, names, needsOpenCodex, PROXY_OFF, toldWhy } from './models.ts';

export function authorLanguage(locale: AppLocale = requestLocale()): string {
  return [
    languageInstruction(locale),
    "If the current user's request explicitly names an output language, use it for the requested output. Do not infer an override from the language of the input, examples, quotes or conversation history.",
    'Apply the language to all newly written user-facing prose, including summaries, questions, options, and headings. Examples illustrate the format only. Retain exact user-supplied names, quotes and text that the task carries forward.',
  ].join(' ');
}

export const authorText = (source: string, ...values: (string | number)[]) => tr(requestLocale(), source, ...values);

const missingExecutable = '이 Mac에서 {0} 찾지 못했습니다. 설치되어 있는지 확인하세요.';
const modelProblems = [
  '{0}에 로그인되어 있지 않습니다. 터미널에서 로그인한 뒤 다시 시도하세요.',
  '{0} 계정이 요청을 막았습니다. 터미널에서 계정 상태를 확인하거나 다른 모델을 고르세요.',
  '{0} 사용 한도에 닿았습니다. 잠시 뒤에 다시 시도하거나 다른 모델을 고르세요.',
  '{0}에서 고른 모델을 쓸 수 없습니다. 다른 모델을 고르세요.',
];
const proxySuffix = ' 모델을 쓰지 못했습니다. 설정의 ‘Codex 연결’에서 OpenCodex를 고르고 켜거나, 다른 모델을 고르세요.';
const selectionProblems = ['모델 이름이 올바르지 않습니다: {0}', '추론 강도가 올바르지 않습니다: {0}'];

/** Only for known failures from model selection or adapter diagnostics. */
export function authorModelProblem(error: string, selection = false): AutomationMessage | undefined {
  if (error.startsWith(PROXY_OFF) && error.endsWith(proxySuffix) && error.length > PROXY_OFF.length + proxySuffix.length) {
    const model = error.slice(PROXY_OFF.length, -proxySuffix.length);
    if (!checkSelection({ model }) && needsOpenCodex({ agent: 'codex', model })) {
      return { source: PROXY_OFF + '{0}' + proxySuffix, values: [model] };
    }
    return;
  }
  for (const { name, them } of Object.values(names)) {
    if (error === tr('ko', missingExecutable, them)) return { source: missingExecutable, values: [{ source: them }] };
    for (const source of modelProblems) {
      if (error === tr('ko', source, name)) return { source, values: [name] };
    }
  }
  // Only modelFlags can establish the provenance of a selection message.
  if (!selection) return;
  for (const source of selectionProblems) {
    for (const locale of appLocales) {
      const prefix = tr(locale, source).split('{0}')[0];
      if (error.startsWith(prefix) && error.length > prefix.length) {
        return { source, values: [error.slice(prefix.length)] };
      }
    }
  }
}

/** Translate only known adapter messages. Logs and original user text can contain any words. */
export function authorModelError(error: string, selection = false): string | undefined {
  const problem = authorModelProblem(error, selection);
  return problem ? automationMessageText(problem, authorText) : toldWhy(error);
}
