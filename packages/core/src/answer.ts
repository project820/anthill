import { tr } from './messages.ts';
import { appLocales, isAppLocale, type AppLocale } from './locale.ts';
import type { JsonSchema } from './types.ts';

/** How a step answers when nobody drew a result form for it. The parts are fixed here, so the page looks the same whichever model wrote it. */
export interface AnswerBlock {
  kind: 'text' | 'list' | 'steps' | 'table' | 'flow';
  title: string; text: string; items: string[];
  columns: string[]; rows: string[][];
  nodes: { id: string; text: string; decision: boolean }[];
  links: { from: string; to: string; when: string }[];
}
export interface Answer {
  locale?: AppLocale;
  conclusion: string;
  facts: { label: string; value: string }[];
  blocks: AnswerBlock[];
  sources: { title: string; url: string }[];
}

const words: JsonSchema = { type: 'string' };
const form = (properties: Record<string, JsonSchema>): JsonSchema => ({ type: 'object', required: Object.keys(properties), properties });
const many = (items: JsonSchema): JsonSchema => ({ type: 'array', items });
export const answerSchema: JsonSchema = form({
  blocked: words,
  locale: { type: 'string', enum: [...appLocales] },
  conclusion: words,
  facts: many(form({ label: words, value: words })),
  blocks: many(form({
    kind: { type: 'string', enum: ['text', 'list', 'steps', 'table', 'flow'] }, title: words, text: words, items: many(words),
    columns: many(words), rows: many(many(words)),
    nodes: many(form({ id: words, text: words, decision: { type: 'boolean' } })), links: many(form({ from: words, to: words, when: words })),
  })),
  sources: many(form({ title: words, url: words })),
});

/** Korean Protocol, level 2. answerText() holds the answer to the parts of it that can be checked. */
export const answerRules = [
  '결과는 지정된 출력 언어로 다음 형식에 맞춰 씁니다.',
  '- blocked: 꼭 필요한 도구나 앞 단계의 자료가 없어 맡은 일을 전혀 하지 못했을 때만 이유를 한 문장으로 씁니다. 일부라도 했으면 ""로 두고, 못 한 부분은 본문에 적습니다.',
  '- conclusion: 결론을 한두 문장으로 먼저 씁니다. "결론:" 같은 표지는 붙이지 않습니다.',
  '- facts: 판단에 필요한 핵심 수치나 사실을 최대 4개 넣습니다. label은 짧은 명사구, value는 "41,000원"처럼 짧은 값입니다. 없으면 []입니다.',
  '- blocks: 내용의 구조에 맞는 kind를 고릅니다. 한 화면에 들어올 만큼 2~4개로 줄입니다. title은 짧은 명사구입니다.',
  '  · table: 같은 속성을 두 개 이상 가진 항목이 세 개 이상이면 반드시 씁니다. columns의 첫 칸은 대상이고 최대 6칸입니다. 한 셀에는 값 하나를 짧게 쓰고, 단위는 머리글에 씁니다. 모르는 값은 "확인하지 못함"처럼 상태를 씁니다.',
  '  · flow: 분기, 병렬, 순환이나 상태 변화가 있을 때만 씁니다. nodes의 text는 20자 안쪽, 판단은 decision을 true로 둡니다. 판단에서 나가는 links에는 when을 모두 적습니다. 근거가 있는 관계만 그립니다.',
  '  · steps: 한 줄로 이어지는 순서입니다. 시간이 있으면 "10:00 출발"처럼 앞에 씁니다.',
  '  · list: 나란한 항목입니다. text: 짧은 문단이며 세 문장을 넘기지 않습니다.',
  '  고른 kind에 쓰지 않는 칸은 "" 또는 []로 둡니다. 같은 내용을 conclusion과 facts, 블록에 되풀이하지 않습니다.',
  '  · 부탁이 그대로 옮겨 쓸 글(원고, 소개 글, 메일, 대본)이면 글 전체를 text 블록에 완성해 담고, conclusion은 그 글이 무엇인지 한 문장으로만 씁니다. 두세 문장짜리 글이면 conclusion에 그 글만 쓰고 나머지는 []로 둡니다.',
  '- sources: 실제로 확인한 웹 주소만 넣습니다.',
  '- 문장은 출력 언어에 자연스러운 정중한 문체로 짧게 씁니다. 한 문장에는 주장 하나만 둡니다. 확인한 것과 추정한 것을 구별하고, 하지 않은 일을 했다고 쓰지 않습니다.',
  '- 글 안에서 줄을 바꿀 때 역슬래시와 n을 글자로 쓰지 않습니다. 사용한 도구나 받은 지침은 적지 않습니다.',
].join('\n');

/** Tabs in Markdown indentation advance to the next multiple of four columns. */
function columnsOf(prefix: string): number {
  let width = 0;
  for (const char of prefix) width += char === '\t' ? 4 - width % 4 : 1;
  return width;
}

export function codeFence(line: string) {
  const found = /^([ \t]*)(`{3,}|~{3,})[ \t]*([^\r\n]*)\r?$/.exec(line);
  // A backtick fence's info string cannot contain backticks.
  if (found && (found[2][0] === '~' || !found[3].includes('`'))) {
    return { indent: columnsOf(found[1]), marker: found[2], info: found[3] };
  }
}
/** A closing fence must match the opening character and be at least as long. */
export function closesFence(line: string, opening: NonNullable<ReturnType<typeof codeFence>>, maxIndent = Math.max(3, opening.indent)): boolean {
  const end = codeFence(line);
  return !!end && end.indent <= maxIndent && end.marker[0] === opening.marker[0]
    && end.marker.length >= opening.marker.length && !end.info.trim();
}

type FenceLine = { kind: 'open'; info: string; listItem?: string } | { kind: 'code' | 'close' };

/** Recognize fences on their own lines and inside list items, without changing the source lines. */
export function markdownFences(lines: readonly string[]): (FenceLine | undefined)[] {
  const listIndents: number[] = [];
  let active: { fence: NonNullable<ReturnType<typeof codeFence>>; listIndent: number } | undefined;
  return lines.map((row) => {
    const indent = columnsOf(/^[ \t]*/.exec(row)![0]);
    const item = /^([ \t]*(\d{1,9}[.)]|[-+*•])[ \t]+)([^\r\n]*)\r?$/.exec(row);
    if (active && !(item && indent < active.listIndent)) {
      if (!closesFence(row, active.fence, active.listIndent + 3)) return { kind: 'code' };
      active = undefined;
      return { kind: 'close' };
    }
    active = undefined;
    if (row.trim()) while (listIndents.length && indent < listIndents.at(-1)!) listIndents.pop();
    if (item) listIndents.push(columnsOf(item[1]));
    const listIndent = listIndents.at(-1) ?? 0;
    const fence = codeFence(item ? item[3] : row);
    if (!fence || (item ? fence.indent : indent - listIndent) > 3) return;
    active = { fence, listIndent };
    return { kind: 'open', info: fence.info, listItem: item?.[2] };
  });
}

/** Some models write the two characters \n for a new line. Code and quoted commands are literal. */
export function plainBreaks(text: string) {
  if (!(/\\n/.test(text) && !text.includes('\n') || /\\n\\n|\\n[-•\d#|]/.test(text))) return text;
  const rows = text.split('\n'), fences = markdownFences(rows);
  return rows.map((row, i) => {
    if (fences[i]) return row;
    return row.replace(/(?<!`)(`+)(?!`).*?(?<!`)\1(?!`)|\\r\\n|\\n|\\t/g, part => part.startsWith('`') ? part : part === '\\t' ? ' ' : '\n');
  }).join('\n');
}

const str = (value: unknown) => typeof value === 'string' ? plainBreaks(value).trim() : typeof value === 'number' ? String(value) : '';
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const rec = (value: unknown) => (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
const line = (value: unknown) => str(value).replace(/\s*\n\s*/g, ' ');
function answerItem(value: unknown): string {
  const text = str(value);
  const content = text.replace(/^([-*•]|\d{1,2}[.)])[ \t]+/, '');
  if (content.includes('\n') && markdownFences(content.split('\n')).some((fence) => fence?.kind === 'open')) return content;
  return text.replace(/\s*\n\s*/g, ' ').replace(/^([-*•]|\d{1,2}[.)])\s+/, '');
}
function markedItem(mark: string, item: string): string {
  const first = /^([^\r\n]*)(\r?\n)/.exec(item);
  const opening = first && codeFence(first[1]);
  if (!first || !opening) return mark + ' ' + item;
  const end = first[2];
  // Keep the code at its original indentation, so numbered lines inside it stay literal.
  const closed = item.split('\n').slice(1).some((row) => closesFence(row, opening));
  return mark + end + item + (closed ? '' : end + opening.marker);
}
const cell = (value: string) => value.replace(/\|/g, '\\|');
const long = (value: string) => /[.!?]\s+\S.*[.!?]\s+\S/.test(value) || value.length > 90;
/** Parse only the sortable value. The cell itself is never rewritten. */
export function tableNumber(value: string, locale: AppLocale = 'ko'): number | undefined {
  const match = /^(?:약|~|≈)?\s*([−-]?)\s*[₩$€¥￥]?\s*(\d+(?:[., \u00a0\u202f]\d+)*)\s*(원|만\s?원|억\s?원|%|％|개|명|분|시간|km|m|kg|g|점|회|일|박|°C|℃|€|¥|￥|円|元|人|件|個|个|日|回|分|時間|小时|小時|h|min|EUR|USD|JPY|CNY|KRW)?$/iu.exec(value.trim());
  if (!match) return;
  const [, sign, digits, unit = ''] = match;
  const dot = digits.lastIndexOf('.'), comma = digits.lastIndexOf(',');
  // Mixed formats use the rightmost separator for decimals. A single group
  // of three after punctuation is ambiguous, so use the run's writing system.
  const point = Math.max(dot, comma);
  const grouped = comma >= 0 && dot < 0 && /^([1-9]\d{0,2}|0)(,\d{3})+$/.test(digits)
    && (digits.indexOf(',') !== comma || (locale !== 'es' && locale !== 'fr' && !digits.startsWith('0,')))
    || dot >= 0 && comma < 0 && /^[1-9]\d{0,2}(\.\d{3})+$/.test(digits)
    && (digits.indexOf('.') !== dot || locale === 'es');
  const decimal = point >= 0 && !grouped;
  const integer = decimal ? digits.slice(0, point) : digits;
  if (!/^\d+$/.test(integer) && !/^\d{1,3}([., \u00a0\u202f])\d{3}(?:\1\d{3})*$/.test(integer)) return;
  if (decimal && (integer.includes(digits[point]) || !/^\d+$/.test(digits.slice(point + 1)))) return;
  const n = Number((sign ? '-' : '') + integer.replace(/\D/g, '') + (decimal ? '.' + digits.slice(point + 1) : ''));
  const result = n * (unit.startsWith('억') ? 1e8 : unit.startsWith('만') ? 1e4 : 1);
  return Number.isFinite(result) ? result : undefined;
}

export const isNumeric = (value: string) => tableNumber(value) !== undefined;

function tableText(block: Record<string, unknown>): string[] {
  const columns = list(block.columns).map(line), rows = list(block.rows).map((row) => list(row).map(line)).filter((row) => row.some(Boolean));
  if (!rows.length) return [];
  if (!columns.length) return rows.map((row) => '- ' + row.filter(Boolean).join(' · '));
  // A cell says something even when the value is not known.
  const full = rows.map((row) => columns.map((_, i) => (i === columns.length - 1 ? row.slice(i).filter(Boolean).join(' · ') : row[i]) || '기재하지 않음'));
  if (columns.length === 1) return full.map(([value]) => '- ' + value);
  if (columns.length === 2) return full.map(([name, value]) => '- **' + name + ':** ' + value);
  // Too wide, or sentences squeezed into narrow cells: one paragraph for each subject reads better.
  if (columns.length > 6 || full.some((row) => row.some(long))) return full.flatMap(([name, ...values]) =>
    ['### ' + name, ...values.map((value, i) => '- **' + columns[i + 1] + ':** ' + value), '']);
  const right = columns.map((_, i) => i > 0 && full.every((row) => isNumeric(row[i])));
  return [columns, right.map((yes) => yes ? '---:' : '---'), ...full].map((row, i) => '| ' + (i === 1 ? row : (row as string[]).map(cell)).join(' | ') + ' |');
}

function flowText(block: Record<string, unknown>): string[] {
  const nodes = list(block.nodes).map(rec).map((node) => ({ id: str(node.id), text: line(node.text), decision: node.decision === true })).filter((node) => node.id && node.text);
  const at = new Map(nodes.map((node) => [node.id, node]));
  const links = list(block.links).map(rec).map((link) => ({ from: str(link.from), to: str(link.to), when: line(link.when) })).filter((link) => at.has(link.from) && at.has(link.to));
  const out = (id: string) => links.filter((link) => link.from === id), into = (id: string) => links.filter((link) => link.to === id);
  if (!links.length) return nodes.map((node) => '- ' + node.text);
  // A single line of steps is an order, and an order is a numbered list.
  if (nodes.every((node) => out(node.id).length < 2 && into(node.id).length < 2)) {
    let next = nodes.find((node) => !into(node.id).length);
    const order: string[] = [];
    while (next && order.length < nodes.length) { order.push(next.text); next = at.get(out(next.id)[0]?.to ?? ''); }
    if (order.length === nodes.length) return order.map((text, i) => i + 1 + '. ' + text);
  }
  const clear = nodes.every((node) => !node.decision || out(node.id).every((link) => link.when));
  if (nodes.length > 14 || !clear) return links.map((link) => '- **' + at.get(link.from)!.text + (link.when ? ' (' + link.when + ')' : '') + ':** ' + at.get(link.to)!.text);
  const name = new Map(nodes.map((node, i) => [node.id, String.fromCharCode(65 + i)])), quoted = (text: string) => '"' + text.replace(/"/g, '#quot;').replace(/\|/g, '/').replace(/-->/g, '→') + '"';
  return ['```mermaid', 'flowchart TD', ...nodes.map((node) => '  ' + name.get(node.id) + (node.decision ? '{' + quoted(node.text) + '}' : '[' + quoted(node.text) + ']')),
    ...links.map((link) => '  ' + name.get(link.from) + ' -->' + (link.when ? '|' + quoted(link.when) + '|' : '') + ' ' + name.get(link.to)), '```'];
}

/** The answer as text that people, the next step and the page can all read. What breaks the form is put right here instead of being asked for again. */
export function answerText(output: unknown, locale: AppLocale = 'ko'): string | undefined {
  const answer = rec(output);
  if (isAppLocale(answer.locale)) locale = answer.locale;
  if (typeof answer.answer === 'string') return plainBreaks(answer.answer).trim() || undefined;
  const out: string[] = [], part = (title: string, lines: string[]) => { if (lines.length) out.push('', ...(title ? ['## ' + title, ''] : []), ...lines); };
  const conclusion = str(answer.conclusion).replace(/^\**결론\**\s*:\**\s*/, '');
  if (conclusion) out.push(conclusion);
  const facts = list(answer.facts).map(rec).map((fact) => [line(fact.label), line(fact.value)]).filter(([label, value]) => label && value).slice(0, 4);
  part('', facts.map(([label, value]) => '- **' + label + ':** ' + value));
  for (const raw of list(answer.blocks)) {
    const block = rec(raw), title = line(block.title).replace(/^#+\s*/, ''), items = list(block.items).map(answerItem).filter(Boolean);
    const text = str(block.text);
    const body = block.kind === 'table' ? tableText(block) : block.kind === 'flow' ? flowText(block) :
      block.kind === 'steps' ? items.map((item, i) => markedItem(i + 1 + '.', item)) : block.kind === 'list' ? items.map((item) => markedItem('-', item)) : [];
    part(title, [...(text ? [text] : []), ...(text && body.length ? [''] : []), ...body]);
  }
  part(tr(locale, '출처'), list(answer.sources).map(rec).map((source) => [line(source.title), str(source.url)]).filter(([, url]) => /^https?:\/\/[^\s)]+$/.test(url))
    .map(([title, url]) => '- [' + (title || url).replace(/[[\]]/g, '') + '](' + url + ')'));
  return out.join('\n').trim() || undefined;
}
