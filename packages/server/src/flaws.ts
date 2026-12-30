import { Script } from 'node:vm';
import { tr, type AppLocale, type Work, type WorkFile } from '@aflow/core';

/*
 * What can be told about a result without asking the model that made it. A model says "three files" and hands over one;
 * a calendar breaks off halfway. Nothing is run here: scripts are only read, to see whether they could start.
 */
const known = 'ics|srt|vtt|csv|tsv|json|yaml|yml|toml|md|txt|html|css|js|mjs|ts|tsx|jsx|py|rb|go|rs|java|kt|swift|c|cpp|h|cs|php|sh|sql|svg|xml|tex|docx|xlsx|pptx|pdf';
const ending = (path: string) => /\.([^./]+)$/.exec(path)?.[1].toLowerCase() ?? '';
const base = (path: string) => path.split('/').at(-1)!.toLowerCase();
const count = (text: string, of: RegExp) => text.match(of)?.length ?? 0;

/** Files that are named in a text, and kinds that are only named by their ending. */
function namedIn(text: string) {
  const whole = [...text.matchAll(new RegExp('([\\p{L}\\p{N}_\\-]+(?:\\.[\\p{L}\\p{N}_\\-]+)*\\.(?:' + known + '))(?![\\p{L}\\p{N}_]*\\.|[a-z0-9])', 'giu'))].map(([, name]) => name);
  const kinds = [...text.matchAll(new RegExp('(?:^|[\\s(,·])\\.(' + known + ')(?![a-z0-9])', 'gi'))].map(([, kind]) => kind.toLowerCase());
  return { whole: [...new Set(whole)], kinds: [...new Set(kinds)] };
}

function scriptFlaws(html: string, locale: AppLocale): string[] {
  const out: string[] = [];
  if (count(html, /<script\b/gi) !== count(html, /<\/script\s*>/gi)) return [tr(locale, 'script가 닫히지 않고 끊겼습니다')];
  for (const [, attributes, code] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    if (/\bsrc\s*=/i.test(attributes)) { out.push(tr(locale, '막혀 있는 외부 스크립트를 불러옵니다')); continue; }
    if (/\btype\s*=\s*["']?(?!text\/javascript|application\/javascript)[\w/+-]+/i.test(attributes) || !code.trim()) continue;
    try { new Script(code); } catch (error) { out.push(tr(locale, '스크립트 문법 오류: {0}', String((error as Error).message).slice(0, 160))); }
  }
  if (/@import\s+(?:url\()?["']?https?:|<link\b[^>]+href\s*=\s*["']?https?:|\bfetch\s*\(\s*["'\x60]https?:|<img\b[^>]+src\s*=\s*["']?https?:/i.test(html)) out.push(tr(locale, '막혀 있는 외부 주소를 불러옵니다'));
  return out;
}

function fileFlaws({ path, text }: WorkFile, locale: AppLocale): string[] {
  const say = (what: string) => [path + ': ' + tr(locale, what)];
  switch (ending(path)) {
    case 'json': try { JSON.parse(text); return []; } catch { return say('JSON 형식이 깨졌습니다'); }
    case 'ics': return /^\s*BEGIN:VCALENDAR[\s\S]*END:VCALENDAR\s*$/.test(text) && ['VEVENT', 'VALARM', 'VTIMEZONE'].every((part) => count(text, new RegExp('^BEGIN:' + part + '\\s*$', 'gm')) === count(text, new RegExp('^END:' + part + '\\s*$', 'gm'))) ? [] : say('일정이 끝까지 적히지 않았습니다');
    case 'svg': return /<svg\b[\s\S]*<\/svg>\s*$/i.test(text) ? [] : say('그림이 끝까지 적히지 않았습니다');
    case 'html': case 'htm': return scriptFlaws(text, locale).map((what) => path + ': ' + what);
    case 'csv': {
      if (text.includes('"')) return [];
      const widths = new Set(text.trim().split(/\r?\n/).map((row) => row.split(',').length));
      return widths.size > 1 ? say('줄마다 칸 수가 다릅니다') : [];
    }
    default: return /^\s*(?:\/\/|#|\/\*)?\s*(?:\.\.\.|…|나머지는 (?:같|동일)|rest of (?:the )?(?:code|file)|\(?생략\)?)\s*(?:\*\/)?\s*$/im.test(text) && !['md', 'txt'].includes(ending(path)) ? say('내용을 줄여 적은 곳이 있습니다') : [];
  }
}

/** asked: what the step was told to make. */
export function flawsOf(work: Work, asked: string, /** Files it was given to read. */ given: readonly string[] = [], locale: AppLocale = 'ko'): string[] {
  if (work.kind === 'page') return scriptFlaws(work.html, locale);
  if (work.kind !== 'files') return [];
  const have = new Set(work.files.map((file) => base(file.path))), endings = new Set(work.files.map((file) => ending(file.path)));
  const order = namedIn(asked), claimed = namedIn(work.about), missing = [...new Set([...order.whole, ...claimed.whole])].filter((name) => !have.has(name.toLowerCase()) && !given.some((one) => one.toLowerCase() === name.toLowerCase() || one.toLowerCase().endsWith(' ' + name.toLowerCase())));
  const kinds = order.kinds.filter((kind) => !endings.has(kind) && !given.some((one) => ending(one) === kind));
  return [...missing.map((name) => tr(locale, '{0} 파일이 없습니다', name)), ...kinds.map((kind) => tr(locale, '{0} 파일이 없습니다', '.' + kind)), ...work.files.flatMap(file => fileFlaws(file, locale))].slice(0, 8);
}
