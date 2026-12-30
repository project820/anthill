import { closesFence, codeFence, markdownFences, tableNumber, plainBreaks } from './answer.ts';
import { automationMessageText, type AutomationMessage } from './automations.ts';
import { filesIn } from './files.ts';
import { tr } from './messages.ts';
import { appLocales, isAppLocale, type AppLocale } from './locale.ts';
import type { JsonSchema } from './types.ts';

/*
 * Results that are neither words nor pictures. Each kind is a small form the model fills in; code shows it, saves it as a
 * real file and hands its whole content to the next step. Every one of them also comes with words, so a reader, a search or
 * an older version always has something to show.
 */
export const WORK_KINDS = ['table', 'choices', 'slides', 'page', 'files'] as const;
export type WorkKind = typeof WORK_KINDS[number];
export interface WorkSpec { kind: WorkKind; /** How it should look or be built, in the user's own words. */ style?: string }

export interface WorkSource { title: string; url: string }
export const CHART_KINDS = ['bar', 'line', 'pie'] as const;
// A manual step can produce a document in a different language from its run.
// Older documents omit this field and use the language recorded on the run.
interface WorkLanguage { locale?: AppLocale }
export interface TableWork extends WorkLanguage { kind: 'table'; title: string; about: string; columns: { name: string; unit: string }[]; rows: string[][]; chart?: { kind: typeof CHART_KINDS[number]; label: number; values: number[] }; sources: WorkSource[] }
export interface Choice { name: string; summary: string; facts: { label: string; value: string }[]; good: string[]; bad: string[] }
export interface ChoicesWork extends WorkLanguage { kind: 'choices'; title: string; about: string; options: Choice[]; /** The one that is recommended, by place. */ best?: number; why: string; sources: WorkSource[] }
export interface Slide { title: string; points: string[]; big: string; columns: string[]; rows: string[][]; note: string }
export interface SlidesWork extends WorkLanguage { kind: 'slides'; title: string; about: string; accent: string; slides: Slide[]; sources: WorkSource[] }
export interface PageWork extends WorkLanguage { kind: 'page'; title: string; about: string; html: string }
export interface WorkFile { path: string; text: string }
export interface FilesWork extends WorkLanguage { kind: 'files'; title: string; about: string; files: WorkFile[] }
export type Work = TableWork | ChoicesWork | SlidesWork | PageWork | FilesWork;

export const MOST_ROWS = 1000, MOST_COLUMNS = 24, MOST_SLIDES = 40, MOST_CHOICES = 12, MOST_FILES = 60, MOST_CHARS = 600_000;

const words: JsonSchema = { type: 'string' }, whole: JsonSchema = { type: 'integer' }, many = (items: JsonSchema): JsonSchema => ({ type: 'array', items });
const form = (properties: Record<string, JsonSchema>): JsonSchema => ({ type: 'object', required: Object.keys(properties), properties });
const sources = many(form({ title: words, url: words })), facts = many(form({ label: words, value: words }));
// Strict model schemas require all declared properties. Legacy stored output may omit locale.
const workForm = (properties: Record<string, JsonSchema>): JsonSchema => ({
  ...form(properties), properties: { ...properties, locale: { type: 'string', enum: [...appLocales] } },
});
export const workSchemas: Record<WorkKind, JsonSchema> = {
  table: workForm({ blocked: words, title: words, about: words, columns: many(form({ name: words, unit: words })), rows: many(many(words)),
    chart: form({ kind: { type: 'string', enum: ['none', ...CHART_KINDS] }, label: whole, values: many(whole) }), sources }),
  choices: workForm({ blocked: words, title: words, about: words, options: many(form({ name: words, summary: words, facts, good: many(words), bad: many(words) })), best: whole, why: words, sources }),
  slides: workForm({ blocked: words, title: words, about: words, accent: words, slides: many(form({ title: words, points: many(words), big: words, columns: many(words), rows: many(many(words)), note: words })), sources }),
  page: workForm({ blocked: words, title: words, about: words, html: words }),
  files: workForm({ blocked: words, title: words, about: words, files: many(form({ path: words, text: words })) }),
};

const common = [
  '- blocked: 앞 단계의 자료나 도구가 없어 전혀 만들 수 없을 때만 이유를 한 문장으로 씁니다. 만들었으면 ""입니다.',
  '- title: 결과물의 이름. 30자 안쪽. about: 무엇을 담았고 어떻게 쓰는지 한두 문장. 못 채운 부분이 있으면 여기에 적습니다. 출력 언어에 자연스러운 정중한 문체로 씁니다.',
];
const cited = '- sources: 실제로 확인한 웹 주소만 넣습니다. 없으면 [].', honest = '- 확인하지 못한 값은 지어내지 말고 "확인하지 못함"으로 씁니다. 값이 없다고 확인한 것과 확인하지 못한 것을 구별합니다.';
const rules: Record<WorkKind, string[]> = {
  table: [
    '결과는 정렬하고 계산하고 엑셀로 저장할 수 있는 표 하나입니다. 표를 설명하는 글이 아니라 자료 자체를 채웁니다.',
    '- columns: 열마다 name과 unit(원, %, km, 없으면 ""). 첫 열은 대상의 이름입니다. 최대 ' + MOST_COLUMNS + '열입니다.',
    '- rows: 부탁한 대상을 빠짐없이, 한 줄에 하나씩 넣습니다. 칸 수는 columns와 같습니다. 숫자 열에는 단위 없이 숫자만 씁니다. 한 칸에 값 하나만 씁니다.',
    '- chart: 숫자를 비교하거나 흐름을 보는 표이면 bar, line, pie 가운데 하나를 고르고 label에 이름 열, values에 숫자 열의 번호(0부터, 최대 3개)를 씁니다. 단위가 다른 열은 함께 넣지 않습니다. 필요 없으면 kind는 none, label은 0, values는 []입니다.',
    honest, cited,
  ],
  choices: [
    '결과는 사람이 견줘 보고 하나를 고를 수 있는 후보들입니다.',
    '- options: 부탁에 수가 있으면 그 수, 없으면 3~5개. 서로 뚜렷이 달라야 합니다. name은 짧은 이름, summary는 한두 문장, good은 좋은 점, bad는 아쉬운 점을 짧게 1~3개씩 씁니다.',
    '- facts: 후보마다 같은 label을 같은 순서로 씁니다. 가격, 거리, 걸리는 시간처럼 견줄 수 있는 값 2~5개입니다.',
    '- best: 추천하는 후보의 번호(0부터). why: 추천하는 까닭을 한두 문장으로. 추천할 수 없으면 best는 -1입니다.',
    honest, cited,
  ],
  slides: [
    '결과는 바로 발표할 수 있는 슬라이드입니다. 발표 자료를 기획하는 글이 아닙니다.',
    '- slides: 부탁에 장수가 있으면 그 수, 없으면 6~10장. 첫 장은 표지이며 points에 부제 한 줄만 둡니다. 한 장에 주장 하나만 담습니다.',
    '- title: 그 장의 주장이 드러나는 한 줄. 34자 안쪽. "개요"처럼 이름만 붙이지 않습니다.',
    '- points: 짧은 줄 2~5개, 줄마다 45자 안쪽. big: 크게 보여 줄 숫자나 말 하나(예: "42%", "3배"). 없으면 "".',
    '- columns와 rows: 비교가 필요한 장에만 표를 넣습니다. 최대 5열 7행. 없으면 [].',
    '- note: 그 장에서 말할 내용. 두세 문장입니다.',
    '- accent: 강조색 하나. "#2f6bff" 같은 형식이며 흰 배경에서 잘 보이는 색입니다.',
    '- 확인하지 못한 내용은 장표에 넣지 않습니다. 지어내지도, "확인하지 못함"이라고 적지도 말고 about에 무엇이 비었는지 적습니다.', cited,
  ],
  page: [
    '결과는 브라우저에서 바로 움직이는 화면 하나입니다. 코드 설명이나 일부 조각이 아니라 완성된 HTML 파일 전체를 html에 넣습니다.',
    '- 한 파일 안에 CSS와 JavaScript를 모두 넣습니다. 외부 주소의 스크립트, 글꼴, 이미지, API는 막혀 있어 쓸 수 없습니다. 그림이 필요하면 SVG, canvas, CSS로 직접 그립니다.',
    '- 저장소(localStorage, 쿠키), alert, confirm, prompt, 새 창은 쓰지 않습니다. 필요한 안내는 화면 안에 보여 줍니다.',
    '- 부탁한 기능은 모두 실제로 작동해야 합니다. 눌러도 아무 일이 없는 버튼, "준비 중", 가짜 자료를 두지 않습니다. 앞 단계의 자료를 쓰면 그 값을 그대로 옮깁니다.',
    '- 휴대폰 폭(360px)과 넓은 화면에서 모두 깨지지 않게 하고, 키보드로도 쓸 수 있게 합니다. 지정된 출력 언어를 쓰고 배경과 글자의 대비를 충분히 둡니다.',
  ],
  files: [
    '결과는 바로 쓸 수 있는 파일들입니다. 파일을 설명하는 글이 아니라 파일의 전체 내용을 넣습니다.',
    '- files: path는 "src/main.py"처럼 폴더와 확장자가 있는 상대 경로, text는 그 파일의 내용 전부입니다. 생략하거나 "나머지는 같음"으로 줄이지 않습니다.',
    '- 부탁에 형식이 있으면 따릅니다. 일정은 .ics, 자막은 .srt, 표 자료는 .csv, 설정은 .json이나 .yaml, 문서는 .md, 벡터 그림은 .svg로 냅니다.',
    '- 오피스 파일과 PDF도 낼 수 있습니다. 화면이 text를 진짜 파일로 바꿔 줍니다. .docx와 .pdf의 text는 마크다운 문서(제목, 목록, 표)로, .xlsx의 text는 CSV로 씁니다. 시트가 여럿이면 시트마다 앞줄에 "## 시트: 이름"을 둡니다. .pptx의 text는 슬라이드마다 "## 제목"과 "- 요점"으로 쓰고, 말할 내용은 "> " 줄에 둡니다.',
    '- 사진, 소리, 영상, 실행 파일은 만들 수 없습니다. 코드이면 실행에 필요한 파일과 실행 방법을 담은 README.md도 넣습니다. 비밀번호나 API 키는 넣지 않고 넣을 자리를 표시합니다.',
    '- 실행하거나 시험해 보지 못했으면 했다고 쓰지 않습니다.',
  ],
};
export const workRules = ({ kind, style }: WorkSpec) => [rules[kind][0], ...common, ...rules[kind].slice(1),
  ...(style?.trim() ? ['- 사용자가 정한 모양이나 방식: "' + style.trim().slice(0, 200) + '". 이것을 따릅니다.'] : [])].join('\n');

const rec = (value: unknown) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {}) as Record<string, unknown>;
const localeOn = (value: unknown) => { const { locale } = rec(value); return isAppLocale(locale) ? locale : undefined; };
const localeField = (locale?: AppLocale): WorkLanguage => locale ? { locale } : {};
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const line = (value: unknown, most: number) => (typeof value === 'string' ? plainBreaks(value) : typeof value === 'number' || typeof value === 'boolean' ? String(value) : '').replace(/\s+/g, ' ').trim().slice(0, most);
const lines = (value: unknown, count: number, most: number) => list(value).map((item) => line(item, most)).filter(Boolean).slice(0, count);
const grid = (value: unknown, width: number, most: number) => list(value).map((row) => list(row).map((cell) => line(cell, 2000))).filter((row) => row.some(Boolean)).slice(0, most)
  .map((row) => Array.from({ length: width }, (_, i) => row[i] ?? ''));
const links = (value: unknown): WorkSource[] => list(value).map(rec).map((item) => ({ title: line(item.title, 200), url: line(item.url, 2000) })).filter(({ url }) => /^https?:\/\/[^\s)]+$/.test(url)).slice(0, 40);
const color = (value: unknown, or: string) => { const text = line(value, 7); return /^#[0-9a-f]{6}$/i.test(text) ? text : or; };
/** "1,200", "약 3.5" and "₩900" are numbers to sort and draw by. */
export function numberIn(text: string): number | undefined {
  return tableNumber(text);
}
/** A place inside a folder, whatever was written. */
export function safePath(value: unknown): string {
  return line(value, 300).replace(/\\/g, '/').split('/').map((part) => part.replace(/[\u0000-\u001f:*?"<>|]+/g, ' ').trim()).filter((part) => part && !/^\.+$/.test(part)).slice(-8).join('/');
}
const fenced = (text: string) => /^\s*```[\w-]*\n([\s\S]*?)\n?```\s*$/.exec(text)?.[1] ?? text;

/** Unwrap a model's single file container without stripping fences from a Markdown document. */
function unwrapFileFence(text: string): string {
  const rows = text.split('\n'), start = rows.findIndex((row) => row.trim());
  if (start < 0 || !/^[ \t]*```[\w-]*\r?$/.test(rows[start])) return text;
  const opening = codeFence(rows[start]);
  if (!opening || opening.indent > 3) return text;
  const end = rows.findIndex((row, i) => i > start && closesFence(row, opening));
  if (end < 0 || rows.slice(end + 1).some((row) => row.trim())) return text;
  return rows.slice(start + 1, end).join('\n').replace(/\r$/, '');
}

/** What came back, held to its form. Also used on what is read again, since anyone may hand in a result. */
export function workOfOutput(output: unknown, wanted?: WorkKind, locale: AppLocale = 'ko'): Work | undefined {
  const raw = rec(output), kind = wanted ?? WORK_KINDS.find((one) => one === raw.kind), title = line(raw.title, 80), about = line(raw.about, 600);
  const language = isAppLocale(raw.locale) ? { locale: raw.locale } : undefined;
  locale = language?.locale ?? locale;
  if (kind === 'table') {
    const columns = list(raw.columns).map(rec).slice(0, MOST_COLUMNS).map((column, i) => ({ name: line(column.name, 80) || tr(locale, '{0}열', i + 1), unit: line(column.unit, 20) }));
    const rows = grid(raw.rows, columns.length, MOST_ROWS), drawn = rec(raw.chart), at = (value: unknown): value is number => Number.isInteger(value) && !!columns[value as number];
    if (!columns.length || !rows.length) return;
    const type = CHART_KINDS.find((one) => one === drawn.kind), values = [...new Set(list(drawn.values).filter(at))].filter((i) => i !== drawn.label && rows.some((row) => tableNumber(row[i], locale) !== undefined)).slice(0, 3);
    return { kind, ...language, title, about, columns, rows, ...(type && at(drawn.label) && values.length && { chart: { kind: type, label: drawn.label, values } }), sources: links(raw.sources) };
  }
  if (kind === 'choices') {
    const options = list(raw.options).map(rec).map((item): Choice => ({ name: line(item.name, 80), summary: line(item.summary, 600), good: lines(item.good, 5, 200), bad: lines(item.bad, 5, 200),
      facts: list(item.facts).map(rec).map((fact) => ({ label: line(fact.label, 40), value: line(fact.value, 160) })).filter((fact) => fact.label && fact.value).slice(0, 8) })).filter((item) => item.name).slice(0, MOST_CHOICES);
    const best = raw.best as number;
    return options.length ? { kind, ...language, title, about, options, ...(Number.isInteger(best) && options[best] && { best }), why: line(raw.why, 600), sources: links(raw.sources) } : undefined;
  }
  if (kind === 'slides') {
    const slides = list(raw.slides).map(rec).map((item): Slide => { const columns = lines(item.columns, 6, 80); return { title: line(item.title, 120), points: lines(item.points, 8, 300), big: line(item.big, 40), columns, rows: columns.length ? grid(item.rows, columns.length, 12) : [], note: line(item.note, 2000) }; })
      .filter((item) => item.title || item.points.length || item.big).slice(0, MOST_SLIDES);
    return slides.length ? { kind, ...language, title, about, accent: color(raw.accent, '#2f6bff'), slides, sources: links(raw.sources) } : undefined;
  }
  if (kind === 'page') {
    const html = typeof raw.html === 'string' ? fenced(raw.html).trim() : '';
    return /<[a-z!][^>]*>/i.test(html) && html.length <= MOST_CHARS ? { kind, ...language, title, about, html } : undefined;
  }
  if (kind === 'files') {
    const used = new Set<string>(); let left = MOST_CHARS;
    const files = list(raw.files).map(rec).flatMap((item, i): WorkFile[] => {
      if (typeof item.text !== 'string' || !item.text.trim()) return [];
      const given = safePath(item.path) || 'file-' + (i + 1) + '.txt', dot = given.lastIndexOf('.');
      const text = /\.(?:md|markdown|docx|pdf)$/i.test(given) ? item.text : unwrapFileFence(item.text);
      if ((left -= text.length) < 0) return [];
      let path = given;
      for (let n = 2; used.has(path.toLowerCase()); n++) path = dot > given.lastIndexOf('/') ? given.slice(0, dot) + '-' + n + given.slice(dot) : given + '-' + n;
      used.add(path.toLowerCase());
      return [{ path, text }];
    }).slice(0, MOST_FILES);
    return files.length ? { kind, ...language, title, about, files } : undefined;
  }
}
export const workIn = (output: unknown, locale: AppLocale = 'ko'): Work | undefined => workOfOutput(rec(output).made, undefined, localeOn(output) ?? locale);

const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\n/g, ' ') || ' ';
const tableText = (columns: string[], rows: string[][]) => [columns, columns.map(() => '---'), ...rows].map((row, i) => '| ' + (i === 1 ? row : row.map(cell)).join(' | ') + ' |').join('\n');
const sourceText = (items: WorkSource[], locale: AppLocale) => items.length ? '## ' + tr(locale, '출처') + '\n\n' + items.map(({ title, url }) => '- [' + (title || url).replace(/[[\]]/g, '') + '](' + url + ')').join('\n') : '';
export const headsOf = (columns: TableWork['columns']) => columns.map(({ name, unit }) => name + (unit ? ' (' + unit + ')' : ''));

/** The same result in words. short: for a reader. Otherwise nothing is left out, for the step that works on with it. */
export function workText(work: Work, short = true, locale: AppLocale = 'ko'): string {
  locale = work.locale ?? locale;
  const t = (source: string, ...args: (string | number)[]) => tr(locale, source, ...args);
  const parts = [work.about];
  switch (work.kind) {
    case 'table': {
      const shown = short ? work.rows.slice(0, 30) : work.rows;
      parts.push(tableText(headsOf(work.columns), shown), shown.length < work.rows.length ? t('전체 {0}줄 가운데 {1}줄입니다. 나머지는 표에서 볼 수 있습니다.', work.rows.length, shown.length) : '', sourceText(work.sources, locale));
      break;
    }
    case 'choices':
      work.options.forEach((option, i) => parts.push('## ' + (i + 1) + '. ' + option.name + (i === work.best ? ' (' + t('추천') + ')' : ''), option.summary, [...option.facts.map(({ label, value }) => '- **' + label + ':** ' + value),
        ...option.good.map((text) => '- ' + t('좋은 점: {0}', text)), ...option.bad.map((text) => '- ' + t('아쉬운 점: {0}', text))].join('\n')));
      parts.push(work.best !== undefined && work.why ? '## ' + t('추천하는 까닭') + '\n\n' + work.why : '', sourceText(work.sources, locale));
      break;
    case 'slides':
      work.slides.forEach((slide, i) => parts.push('## ' + (i + 1) + '. ' + slide.title, slide.big ? '**' + slide.big + '**' : '', slide.points.map((text) => '- ' + text).join('\n'), slide.rows.length ? tableText(slide.columns, slide.rows) : '', !short && slide.note ? t('말할 내용: {0}', slide.note) : ''));
      parts.push(sourceText(work.sources, locale));
      break;
    case 'page':
      if (!short) parts.push(t('아래는 만든 HTML 파일의 전체입니다.'), work.html);
      else if (!work.about) parts.push(t('브라우저에서 움직이는 화면을 만들었습니다.'));
      break;
    case 'files':
      if (short) parts.push(t('파일 {0}개를 만들었습니다.', work.files.length), work.files.map((file) => '- ' + file.path).join('\n'));
      else return [work.about, ...work.files.map((file) => '===== ' + file.path + ' =====\n' + file.text)].filter(Boolean).join('\n\n');
  }
  return parts.filter(Boolean).join('\n\n').trim();
}

/** What the next step gets to read. A cut is said, never silent. */
export function carried(output: unknown, most = 200_000, locale: AppLocale = 'ko'): unknown {
  const work = workIn(output, locale);
  // Files are told on their own, and what was done one by one is already in the words.
  if (!work) { const { parts, files, ...rest } = rec(output); return Array.isArray(parts) || Array.isArray(files) ? rest : output; }
  const language = work.locale ?? localeOn(output);
  locale = language ?? locale;
  const text = workText(work, false, locale);
  return { ...localeField(language), answer: text.length > most ? text.slice(0, most) + '\n\n(' + tr(locale, '전체 {0}자 가운데 앞부분 {1}자만 전달했습니다.', text.length.toLocaleString(locale), most.toLocaleString(locale)) + ')' : text };
}

export function checkedWork(value: unknown): WorkSpec | undefined {
  const { kind, style } = rec(value), known = WORK_KINDS.find((one) => one === kind);
  if (!known || style !== undefined && typeof style !== 'string') return;
  return { kind: known, ...(typeof style === 'string' && style.trim() && { style: style.trim().slice(0, 200) }) };
}

// ---------------- one at a time ----------------

export const MOST_ITEMS = 40;
export interface ListItem extends WorkLanguage { title: string; text: string; /** The one file this item is about. */ file?: string }
/** The things a result is a list of, so that a step can be done for each of them. */
export function itemsOf(output: unknown, locale: AppLocale = 'ko'): ListItem[] {
  const { made: rawMade, parts, answer } = rec(output), made = rec(rawMade), work = workIn(output, locale), files = filesIn(output);
  const declared = work?.locale ?? (Array.isArray(made.items) ? localeOn(made) : undefined) ?? localeOn(output), language = localeField(declared), all: ListItem[] = [];
  locale = declared ?? locale;
  // Done one by one before, it goes on one by one.
  if (Array.isArray(parts)) return parts.map(rec).flatMap((part) => {
    const { title, text } = part;
    return typeof title === 'string' && typeof text === 'string' ? [{ title, text, ...localeField(localeOn(part) ?? declared) }] : [];
  });
  // Several files and no words: the files are the list.
  if (files.length > 1 && !String(answer ?? '').trim()) return files.map(({ id, name }) => ({ title: name, text: name, file: id, ...language }));
  const add = (title: string, text: string, own = declared) => { if ((title + text).trim()) all.push({ title: line(title, 80) || tr(own ?? locale, '{0}번째', all.length + 1), text: text.trim() || title, ...localeField(own) }); };
  if (work?.kind === 'table') { const heads = headsOf(work.columns); work.rows.forEach((row) => add(row[0], heads.map((head, i) => head + ': ' + row[i]).join('\n'))); }
  else if (work?.kind === 'choices') work.options.forEach((option) => add(option.name, workText({ ...work, about: '', options: [option], best: undefined, sources: [] }, true, locale).replace(/^## 1\. /, '')));
  else if (work?.kind === 'slides') work.slides.forEach((slide) => add(slide.title, workText({ ...work, about: '', slides: [slide], sources: [] }, false, locale).replace(/^## 1\. /, '')));
  else if (work?.kind === 'files') work.files.forEach((file) => all.push({ title: line(file.path, 80), text: file.path + '\n' + file.text, ...language }));
  else if (Array.isArray(made.items)) made.items.map(rec).forEach((item) => {
    const own = localeOn(item) ?? declared;
    add(line(item.title, 200), [item.title, item.body, item.source && tr(own ?? locale, '출처: {0}', String(item.source)), item.scene].filter(Boolean).join('\n'), own);
  });
  else return typeof answer === 'string' ? listsIn(answer).map((item) => ({ ...item, ...language })) : [];
  return all;
}
/** A table names its subjects best, then a numbered list, then points. Lines that only cite do not count. */
function listsIn(source: string): ListItem[] {
  // A bibliography can occur between two sections. Stop skipping at its next sibling or ancestor.
  let sources = 0;
  const mark = /^(\d{1,3}[.)]|[-*•])\s+(.+)$/;
  const kept: string[] = [], rows: string[] = [], headings: number[] = [], literal = new Map<number, string>();
  const original = source.split('\n'), fences = markdownFences(original);
  for (const [i, raw] of original.entries()) {
    const row = raw.trimEnd(), fence = fences[i];
    if (fence && !(fence.kind === 'open' && fence.listItem && mark.test(row))) {
      // Preserve literal code for the step. Ignore its comments, example tables and numbered lines.
      if (!sources) {
        const separator = original[i - 1]?.endsWith('\r') ? '\r\n' : '\n';
        const code = i < original.length - 1 ? raw.replace(/\r$/, '') : raw;
        literal.set(rows.length, separator + code);
        kept.push(raw);
        rows.push('');
      }
      continue;
    }
    const heading = /^(#{1,6})[ \t]*(.+)$/.exec(row);
    if (heading && (!sources || heading[1].length <= sources)) {
      sources = /^(출처|Sources|出典|来源|來源|Fuentes)$/i.test(heading[2]) ? heading[1].length : 0;
    }
    if (sources) continue;
    if (/^#{2,3}\s+\S/.test(row)) headings.push(rows.length);
    rows.push(row);
    kept.push(row);
  }
  const text = kept.join('\n');
  const groups: { rank: number; items: ListItem[] }[] = [], isRow = (row?: string) => /^\s*\|.*\|\s*$/.test(row ?? '');
  const itemAt = (i: number) => mark.exec(rows[i]) ?? (literal.has(i + 1) ? /^(\d{1,3}[.)]|[-*•])$/.exec(rows[i]) : null);
  const clean = (value: string) => line(value.replace(/\*\*/g, ''), 4000);
  const cells = (row: string) => row.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((value) => clean(value.replace(/\\\|/g, '|')));
  const heads = headings.map((index, i) => {
    const title = clean(rows[index].replace(/^#{2,3}\s+/, ''));
    return { title: title.slice(0, 80), text: title + '\n' + kept.slice(index + 1, headings[i + 1]).join('\n').trim() };
  });
  // Headings that are counted off ("1. ...") are the list, and what stands below each belongs to it.
  const counted = heads.filter((head) => /^\d{1,3}[.)]\s/.test(head.title));
  if (counted.length > 1) return counted.map((head) => ({ title: head.title.replace(/^\d{1,3}[.)]\s+/, ''), text: head.text.trim() }));
  for (let i = 0; i < rows.length; i++) {
    if (isRow(rows[i]) && /^[\s:|-]+$/.test(rows[i + 1] ?? '') && isRow(rows[i + 1])) {
      const names = cells(rows[i]), items: ListItem[] = [];
      for (i += 2; isRow(rows[i]); i++) { const row = cells(rows[i]); items.push({ title: row[0].slice(0, 80), text: names.map((name, k) => name + ': ' + (row[k] ?? '')).join('\n') }); }
      groups.push({ rank: 3, items }); i--;
      continue;
    }
    const first = itemAt(i);
    if (!first) continue;
    const numbered = /\d/.test(first[1]), items: ListItem[] = [];
    for (; i < rows.length; i++) {
      const next = itemAt(i), code = literal.get(i);
      if (next && /\d/.test(next[1]) === numbered) {
        items.push({ title: clean(next[2] ?? kept[i + 1]).split(/: | — | – /)[0].slice(0, 80), text: clean(next[2] ?? '') });
      } else if (items.length && code !== undefined) {
        const item = items.at(-1)!;
        item.text += item.text ? code : code.replace(/^\r?\n/, '');
      }
      else if (items.length && /^\s+\S/.test(rows[i])) items.at(-1)!.text += '\n' + clean(rows[i]);
      else if (rows[i].trim()) break;
    }
    i--;
    groups.push({ rank: numbered ? 2 : 1, items });
  }
  // Nothing is marked as a list: short lines, or names between commas, are how people write one.
  if (!groups.length && heads.length < 2 && !literal.size) {
    const plain = rows.map((row) => row.trim()).filter(Boolean), parts = plain.length > 1 ? plain : (plain[0] ?? '').split(/\s*[,،、]\s*/).filter(Boolean);
    if (parts.length > 1 && parts.every((part) => part.length <= (plain.length > 1 ? 160 : 40))) return parts.map((part) => ({ title: clean(part).slice(0, 80), text: clean(part) }));
  }
  const best = groups.filter((group) => group.items.length > 1).sort((a, b) => b.rank - a.rank || b.items.length - a.items.length)[0];
  return best?.items ?? (heads.length > 1 ? heads.map((head) => ({ ...head, text: head.text.trim() })) : text.trim() ? [{ title: line(text, 40), text: text.trim() }] : []);
}

function nestHeadings(text: string): string {
  const rows = text.split('\n'), fences = markdownFences(rows);
  return rows.map((row, i) => !fences[i] && /^(#{1,4}) /.test(row) ? '#' + row : row).join('\n');
}

function literalBlock(text: string): string {
  let length = 3;
  for (const [, marker] of text.matchAll(/^[ \t]{0,3}(`{3,})[ \t]*\r?$/gm)) length = Math.max(length, marker.length + 1);
  const fence = '`'.repeat(length);
  return fence + '\n' + text + '\n' + fence;
}

/** Many results of the same kind as one. What failed is named, so a gap never looks like an answer. */
export function gathered(done: readonly { item: ListItem; output?: unknown; error?: string; errorText?: AutomationMessage }[], before: string | AutomationMessage = '', locale: AppLocale = 'ko'): { answer: string; made?: unknown; parts?: ListItem[] } & WorkLanguage {
  const lost = done.filter((one) => one.output === undefined);
  const good = done.filter((one) => one.output !== undefined).map(({ item, output }) => {
    const work = workIn(output, locale);
    return { item, output, work, locale: work?.locale ?? localeOn(output) };
  });
  const firstLocale = good[0]?.locale ?? locale;
  const mixedLocales = good.some((one) => (one.locale ?? locale) !== firstLocale);
  const declared = mixedLocales ? undefined : good.find((one) => one.locale)?.locale;
  locale = declared ?? locale;
  const cuts: string[] = [], fit = <T,>(all: T[], most: number, what: string) => { if (all.length > most) cuts.push(tr(locale, '{0} {1}개 가운데 {2}개만 담았습니다.', tr(locale, what), all.length, most)); return all.slice(0, most); };
  const say = (message: string | AutomationMessage) => typeof message === 'string' ? message : automationMessageText(message, (source, ...values) => tr(locale, source, ...values));
  const failures = lost.map(({ item, error, errorText }) => {
    const reason = say(errorText ?? error ?? '');
    return item.title + (reason ? ' (' + reason + ')' : '');
  });
  const note = [say(before), lost.length ? tr(locale, '{0}개 가운데 {1}개는 하지 못했습니다: {2}', done.length, lost.length, failures.join(', ')) : ''].filter(Boolean).join(' ');
  const works = good.map((one) => one.work), first = works[0];
  // A mixed-language column can contain both '1,234' and '1.234' with different meanings.
  if (first && !mixedLocales && works.every((work) => work?.kind === first.kind)) {
    let made: Work | undefined;
    if (first.kind === 'table') { const same = works as TableWork[], heads = headsOf(first.columns).join('\n'); if (same.every((work) => headsOf(work.columns).join('\n') === heads)) made = { ...first, rows: fit(same.flatMap((work) => work.rows), MOST_ROWS, '줄'), sources: same.flatMap((work) => work.sources).slice(0, 40) }; }
    if (first.kind === 'slides') { const same = works as SlidesWork[]; made = { ...first, slides: fit(same.flatMap((work) => work.slides), MOST_SLIDES, '슬라이드'), sources: same.flatMap((work) => work.sources).slice(0, 40) }; }
    if (first.kind === 'files' || first.kind === 'page') {
      const all = works.flatMap((work, i) => work!.kind === 'page' ? [{ path: good[i].item.title.replace(/[\\/]/g, ' ') + '.html', text: work!.html }] : (work as FilesWork).files);
      made = workOfOutput({ title: first.title, locale: first.locale, files: all }, 'files', locale);
      if (made?.kind === 'files' && made.files.length < all.length) cuts.push(tr(locale, '{0} {1}개 가운데 {2}개만 담았습니다.', tr(locale, '파일'), all.length, made.files.length));
    }
    if (made) {
      made = { ...made, ...localeField(declared), about: [tr(locale, '항목 {0}개를 하나씩 만들어 모았습니다.', good.length), note, ...cuts].filter(Boolean).join(' ') };
      return { answer: workText(made, true, locale), made };
    }
  }
  const sections = good.map(({ item, output, work, locale: ownLocale }) => {
    const language = ownLocale ?? (mixedLocales ? locale : declared);
    const told = work ? workText(work, false, language ?? locale) : rec(output).answer;
    const text = typeof told === 'string' ? told : JSON.stringify(output) ?? '';
    const label = mixedLocales ? ' [locale: ' + language + ']' : '';
    const body = work?.kind === 'files' || work?.kind === 'page' ? literalBlock(text) : nestHeadings(text);
    return { part: { title: item.title, text, ...localeField(language) }, section: '## ' + item.title + label + '\n\n' + body };
  });
  return { ...localeField(declared), ...(sections.length > 1 && { parts: sections.map(({ part }) => part) }),
    answer: [note, ...sections.map(({ section }) => section)].filter(Boolean).join('\n\n') };
}
