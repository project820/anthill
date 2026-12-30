import '../packages/core/src/register-messages.ts';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isAppLocale, type AppLocale } from '../packages/core/src/locale.ts';
import { tr } from '../packages/core/src/messages.ts';

export const cliLocale = (value: unknown): AppLocale => isAppLocale(value) ? value : 'ko';

const logTemplates = [
  '서버에 연결했습니다. 이 Mac의 이름은 ‘{0}’입니다.',
  '서버에 연결하지 못했습니다. 계속 다시 연결합니다. ({0})',
  '연결 설정이 올바르지 않습니다. bin/aflow-machine join <서버 주소>를 다시 실행해 주세요. ({0})',
  '이 Anthill의 주인만 Mac을 연결할 수 있습니다. 이 Mac은 Tailscale에 {0} 계정으로 로그인되어 있습니다.',
  '서버의 말을 처리하지 못했습니다: {0}',
  '서버와 주고받지 못해 다시 연결합니다: {0}',
  '이 Mac의 모델을 확인하지 못했습니다: {0}',
  '그림을 서버로 보내지 못했습니다: {0}',
  '백업 서버가 HTTP {0} 응답을 보냈습니다.',
  '연결 설정을 읽지 못했습니다. bin/aflow-machine join <서버 주소>를 다시 실행해 주세요. ({0})',
  '보드를 실행할 준비를 마쳤습니다. {0}에 연결합니다.',
].map(source => ({ source, bounds: source.split('{0}') }));

/** The on-disk log stays in the format used by join. Translate only the displayed copy. */
export function machineLogText(locale: AppLocale, line: string): string {
  if (locale === 'ko') return line;
  const timestamp = /^\d{4}-\d{2}-\d{2}T\S+ /.exec(line)?.[0];
  if (timestamp) return timestamp + machineLogText(locale, line.slice(timestamp.length));
  if (line.startsWith('백업: ')) return tr(locale, '백업: {0}', machineLogText(locale, line.slice('백업: '.length)));
  const refusal = '서버가 연결을 거절했습니다. ';
  if (line.startsWith(refusal)) return tr(locale, refusal + '{0}', machineLogText(locale, line.slice(refusal.length)));
  for (const { source, bounds: [before, after] } of logTemplates) {
    if (line.length >= before.length + after.length && line.startsWith(before) && line.endsWith(after))
      return tr(locale, source, line.slice(before.length, line.length - after.length));
  }
  return tr(locale, line);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.stdout.write(machineLogText(cliLocale(process.argv[2]), readFileSync(0, 'utf8')));
}
