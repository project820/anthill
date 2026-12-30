import { automationMessageText, tr, type AppLocale, type AutomationMessage } from '@aflow/core';
import { errorMessage } from './errors.ts';

/** A bare string is already display text, including any output from another program. */
export type RunProblem = AutomationMessage | string;

export function runProblemText(problem: RunProblem, locale: AppLocale): string {
  return typeof problem === 'string' ? problem :
    automationMessageText(problem, (source, ...values) => tr(locale, source, ...values));
}

/** For internal failures crossing an asynchronous boundary that also carries opaque errors. */
export class RunProblemError extends Error {
  constructor(readonly problem: AutomationMessage, locale: AppLocale) {
    super(runProblemText(problem, locale));
  }
}

const commandSources = [
  '이 보드에 연결한 폴더를 찾을 수 없습니다: {0}',
  '작업 실행 파일을 찾을 수 없습니다. ({0})',
  '일반 파일이 아닙니다. ({0})',
  '승인 대상 파일을 읽는 동안 변경되었습니다. ({0})',
  '작업 디렉터리를 사용할 수 없습니다. ({0})',
  '템플릿 경로 {0}을 찾을 수 없습니다.',
  '잘못된 규칙입니다: {0}',
];
const fixedExecutionSources = new Set([
  '비교할 값은 JSON이어야 합니다. 문자열은 큰따옴표로 묶으세요.',
  '작업 명령의 argv가 올바르지 않습니다.',
]);

/** Only for errors from the local execution, rule, and command helpers. */
export function executionProblem(error: unknown): RunProblem {
  if (error instanceof RunProblemError) return error.problem;
  const message = errorMessage(error);
  if (fixedExecutionSources.has(message)) return { source: message };
  for (const source of commandSources) {
    const [before, after] = source.split('{0}');
    if (message.startsWith(before) && message.endsWith(after) && message.length >= before.length + after.length) {
      return { source, values: [message.slice(before.length, message.length - after.length)] };
    }
  }
  return message;
}

/** Only for runProcess.error. The child process's stdout and stderr are opaque. */
export function processProblem(message: string): RunProblem {
  switch (message) {
    case '실행이 취소되었습니다.':
    case '실행 제한 시간을 넘겼습니다.':
    case '프로세스 출력 한도를 넘겼습니다.':
      return { source: message };
    default: {
      const signal = /^프로세스가 (SIG[A-Z0-9]+) 신호로 종료되었습니다\.$/.exec(message);
      return signal ? { source: '프로세스가 {0} 신호로 종료되었습니다.', values: [signal[1]] } : message;
    }
  }
}
