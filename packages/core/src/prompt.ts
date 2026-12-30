import type { AppLocale } from './locale.ts';
import { tr } from './messages.ts';
import type { FlowDoc, FlowNode } from './types.ts';

/*
 * A long request taken apart and put back together.
 *
 * Every piece keeps the text that stood around it, so the pieces in order are the text again, to the letter.
 * The structure comes from the text itself: headings, lists, keys, tags, sentences. No model has a hand in it.
 */
export interface PromptPart {
  /** Its place in the text. Folders on the board may gather pieces from all over; the text keeps its order. */
  at: number;
  /** What stands before the value, and after it. A folder's own ending has a place of its own. */
  lead: string; tail?: string; end?: number;
  /** The value stands inside a JSON string, inside one whose own quotes are not marked as such, or is a bare JSON value. */
  json?: 'string' | 'loose' | 'value';
  /** Left out of the text. */
  off?: boolean;
  /** Other values to try. */
  alts?: string[];
  /** Added by a model, and not in the text that was brought. */
  by?: 'model';
  /** Fills in this name wherever the text asks for it. */
  fills?: string;
  /** What fills it in the text: the marks as they were written. */
  marks?: string[];
}
export interface PromptPiece { title: string; text?: string; part: PromptPart; kids?: PromptPiece[] }
export interface PromptRead { form: 'json' | 'text'; pieces: PromptPiece[]; tail: string }

const short = (text: string, most = 28) => { const one = text.replace(/[*_\x60#"“”]+/g, '').replace(/\s+/g, ' ').trim(); return one.length > most ? one.slice(0, most).replace(/\s+\S*$/, '').replace(/[,;:.\s]+$/, '') + '…' : one.replace(/[.,;:]+$/, ''); };
const named = (key: string) => { const one = key.replace(/[_*\x60"]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/\s+/g, ' ').trim(); return one.charAt(0).toUpperCase() + one.slice(1); };

/** Where one sentence ends and the next begins. Numbers, lens openings and initials do not end one. */
function sentences(text: string): [number, number][] {
  const out: [number, number][] = [], stop = /[.!?。！？…]+["'”’)\]]*(?=\s|$)|[。！？]/g;
  let from = 0;
  for (let m = stop.exec(text); m; m = stop.exec(text)) {
    const end = m.index + m[0].length, before = text.slice(Math.max(from, m.index - 12), m.index), after = text.slice(end).trimStart();
    if (/(?:^|\s)(?:\d{1,2}|[A-Z]|e\.g|i\.e|etc|vs|approx|no|mr|mrs|ms|dr|st|fig)$/i.test(before) && !/[。！？]/.test(m[0]) && end < text.length) continue;
    if (after && /^[a-z]/.test(after) && m[0] === '.') continue;
    out.push([from, end]);
    from = end;
  }
  if (text.slice(from).trim()) out.push([from, text.length]);
  else if (out.length) out.at(-1)![1] = text.length;
  return out;
}
/** Key words set side by side read as a list. A sentence that merely has commas does not. */
function phrases(text: string): [number, number][] {
  const out: [number, number][] = [];
  let from = 0, depth = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if ('([{「『“'.includes(c)) depth++; else if (')]}」』”'.includes(c)) depth = Math.max(0, depth - 1);
    else if (!depth && (c === ',' || c === ';' || c === '、' || c === '，') && !(c === ',' && /\d/.test(text[i - 1] ?? '') && /\d/.test(text[i + 1] ?? ''))) { out.push([from, i + 1]); from = i + 1; }
  }
  if (text.slice(from).trim()) out.push([from, text.length]); else if (out.length) out.at(-1)![1] = text.length;
  const words = out.map(([a, b]) => text.slice(a, b).trim().length);
  // Told as a sentence, its commas belong to the telling.
  if (/\b(?:is|are|was|were|has|have|wears?|sits?|stands?|holds?|occup(?:y|ies)|depicts?|shows?|features?|includes?|must|should|you|your)\b/i.test(text.slice(0, out[1]?.[1] ?? 0))) return [[0, text.length]];
  return out.length >= 4 && words.reduce((sum, n) => sum + n, 0) / out.length <= 46 ? out : [[0, text.length]];
}
const inline = /^(\s*)((?:\*\*)?([^\s:：*][^:：*\n.!?]{0,46}?)(?:\*\*)?\s*[:：](?:\*\*)?\s+)(?=\S)/;
const isKey = (key: string) => key.trim().split(/\s+/).length <= 6 && /\p{L}/u.test(key) && !/^(?:https?|note that|and|but|so)$/i.test(key.trim());

/** A stretch of prose as pieces: sentences, and the key words inside them. base: its place in the whole. */
function prose(text: string, base: number, json?: PromptPart['json']): PromptPiece[] {
  const piece = (from: number, to: number, title = ''): PromptPiece => {
    const all = text.slice(from, to), lead = /^\s*/.exec(all)![0], rest = all.slice(lead.length), value = rest.trimEnd();
    return { title: title || short(value), text: value, part: { at: base + from, lead, ...(rest.length > value.length && { tail: rest.slice(value.length) }), ...(json && { json }) } };
  };
  const split = (from: number, to: number): PromptPiece[] => {
    const list = phrases(text.slice(from, to));
    return list.length > 1 ? list.map(([a, b]) => piece(from + a, from + b)) : [piece(from, to)];
  };
  return sentences(text).flatMap(([from, to]): PromptPiece[] => {
    const all = text.slice(from, to), key = inline.exec(all);
    if (key && isKey(key[3])) {
      const start = from + key[0].length, kids = split(start, to), lead = key[0], title = named(key[3]);
      if (kids.length === 1) { const [one] = kids; return [{ ...one, title, part: { ...one.part, at: base + from, lead: lead + one.part.lead } }]; }
      return [{ title, part: { at: base + from, lead, end: base + to }, kids }];
    }
    const kids = split(from, to);
    return kids.length > 1 ? [{ title: short(all), part: { at: base + from, lead: '', end: base + to }, kids }] : kids;
  });
}
/** A value under a name: one piece, or a folder when it says several things. */
function valued(title: string, lead: string, text: string, at: number, tail = '', json?: PromptPart['json']): PromptPiece {
  const start = at + lead.length, kids = prose(text, start, json);
  if (kids.length < 2 && !kids[0]?.kids) {
    const value = text.trim(), before = text.slice(0, text.indexOf(value));
    return { title: title || short(value), text: value, part: { at, lead: lead + before, ...(text.slice(before.length + value.length) + tail && { tail: text.slice(before.length + value.length) + tail }), ...(json && { json }) } };
  }
  return { title: title || short(text), part: { at, lead, end: start + text.length, ...(tail && { tail }) }, kids: kids.length === 1 ? kids[0].kids && title ? [{ ...kids[0] }] : kids : kids };
}

// ---- JSON ----
/** Marks such as {argument name="x"} break the quotes around them. For finding the ends they are read as if they had none. */
const quiet = (text: string) => text.replace(/\{argument\b[^}\n]*\}/g, (m) => m.replace(/"/g, "'"));
function readJson(text: string, locale: AppLocale): PromptRead | undefined {
  const plain = quiet(text), open = /[[{]/.exec(plain)?.index ?? -1;
  if (open < 0 || plain.slice(0, open).trim().length > 200 || /\n\s*\n/.test(plain.slice(0, open).trim())) return;
  let i = open, last = 0;
  const space = () => { while (/\s/.test(plain[i] ?? '')) i++; }, fail = () => { throw new SyntaxError(); };
  const string = () => { if (plain[i] !== '"') fail(); const from = ++i; while (i < plain.length && plain[i] !== '"') i += plain[i] === '\\' ? 2 : 1; if (i >= plain.length) fail(); return text.slice(from, i++); };
  const plainText = (raw: string) => { try { return JSON.parse('"' + raw + '"') as string; } catch { return raw; } };
  /** last: up to where the text has been given to a piece. */
  function value(title: string): PromptPiece {
    space();
    const c = plain[i], at = last;
    if (c === '"') {
      const from = i + 1, raw = string(), json = /(?:^|[^\\])(?:\\\\)*"/.test(raw) ? 'loose' : 'string', said = plainText(raw), lead = text.slice(at, from);
      last = i;
      // Only a string that is written the way it reads can be cut at the places it reads.
      const whole: PromptPiece = { title: title || short(said), text: said, part: { at, lead, tail: '"', json } };
      if (raw !== said) return whole;
      const cut = valued(title, lead, raw, at, '"', json);
      return cut.kids ? cut : whole;
    }
    if (c === '{' || c === '[') {
      const lead = text.slice(at, ++i), kids: PromptPiece[] = [], list = c === '[';
      last = i; space();
      const close = list ? ']' : '}';
      while (plain[i] !== close) {
        if (i >= plain.length) fail();
        let name = '';
        if (!list) { space(); name = named(plainText(string())); space(); if (plain[i++] !== ':') fail(); }
        kids.push(value(name));
        space();
        if (plain[i] === ',') { i++; space(); } else if (plain[i] !== close) fail();
      }
      const end = last;
      last = ++i;
      return { title: title || (list ? tr(locale,'목록') : short(kids.map((kid) => kid.title).join(', '))), part: { at, lead, end, tail: text.slice(end, i) }, kids };
    }
    const bare = /^(?:-?\d[\d.eE+-]*|true|false|null)(?=[\s,\]}])/.exec(plain.slice(i))?.[0];
    if (!bare) return fail() as never;
    const lead = text.slice(at, i);
    i += bare.length; last = i;
    return { title, text: bare, part: { at, lead, json: 'value' } };
  }
  try {
    const root = value('');
    const rest = text.slice(last);
    if (rest.trim().length > 200 && !/^\s*[\x60]{3}/.test(rest)) return;
    // The outermost braces are nobody's folder: they stay as the edges of the text.
    if (!root.kids?.length) return;
    const [first] = root.kids;
    first.part.lead = root.part.lead + first.part.lead; first.part.at = root.part.at;
    return { form: 'json', pieces: root.kids, tail: (root.part.tail ?? '') + rest };
  } catch { return; }
}

// ---- headings, lists, keys, tags, prose ----
type Open = { level: number; kids: PromptPiece[]; piece?: PromptPiece; tag?: string };
export function readPrompt(source: string, locale: AppLocale = 'ko'): PromptRead {
  const text = source.replace(/\r\n?/g, '\n'), json = readJson(text, locale);
  if (json) return json;
  const root: Open = { level: 0, kids: [] }, stack: Open[] = [root];
  const lines: { from: number; to: number; text: string }[] = [];
  for (let from = 0; from < text.length;) { const at = text.indexOf('\n', from), to = at < 0 ? text.length : at + 1; lines.push({ from, to, text: text.slice(from, at < 0 ? to : at) }); from = to; }
  /** Blank lines and rules between pieces go with the next one. */
  let gap = 0;
  const top = () => stack.at(-1)!, add = (piece: PromptPiece) => { top().kids.push(piece); };
  const close = (level: number, at: number) => { while (stack.length > 1 && top().level >= level && !top().tag) { top().piece!.part.end = at; stack.pop(); } };
  const folder = (level: number, title: string, from: number, to: number, tag?: string) => {
    if (!tag) close(level, gap);
    const piece: PromptPiece = { title, part: { at: gap, lead: text.slice(gap, to), end: to }, kids: [] };
    add(piece); stack.push({ level, kids: piece.kids!, piece, tag }); gap = to;
  };
  const indentOf = (line: string) => /^[ \t]*/.exec(line)![0].replace(/\t/g, '  ').length;
  const bullet = /^([ \t]*)((?:[-*•▪◦‣–]|\d{1,3}[.)]|[①-⑳])\s+)(.*)$/;
  const nextLine = (i: number) => lines.slice(i + 1).find((line) => line.text.trim());
  /** The rest of a line after its marks, with the line break as its ending. */
  const leaf = (title: string, start: number, line: typeof lines[number]) => {
    const piece = valued(title, text.slice(gap, start), text.slice(start, line.from + line.text.length), gap, text.slice(line.from + line.text.length, line.to));
    add(piece); gap = line.to;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i], said = line.text.trim();
    if (!said || /^([-*_=─—])\1{2,}$/.test(said)) continue;
    if (/^[\x60]{3}|^~~~/.test(said)) {
      let j = i + 1;
      while (j < lines.length && !lines[j].text.trim().startsWith(said.slice(0, 3))) j++;
      const last = lines[Math.min(j, lines.length - 1)], body = text.slice(line.from, last.from + last.text.length);
      add({ title: short(lines[i + 1]?.text ?? '') || tr(locale,'코드'), text: body, part: { at: gap, lead: text.slice(gap, line.from), tail: text.slice(last.from + last.text.length, last.to) } });
      gap = last.to; i = Math.min(j, lines.length - 1);
      continue;
    }
    const indent = indentOf(line.text), end = line.from + line.text.length;
    const ends = /^<\/([\w-]+)>$/.exec(said);
    if (ends && stack.some((open) => open.tag === ends[1])) {
      while (top().tag !== ends[1]) { top().piece!.part.end = gap; stack.pop(); }
      const { piece } = stack.pop()!;
      piece!.part.end = gap; piece!.part.tail = text.slice(gap, line.to); gap = line.to;
      continue;
    }
    const tag = /^<([A-Za-z][\w-]*)(?:\s[^>]*)?>$/.exec(said);
    if (tag && lines.slice(i + 1).some((next) => next.text.trim() === '</' + tag[1] + '>')) { folder(0, named(tag[1]), line.from, line.to, tag[1]); continue; }
    const around = /^\s*<([A-Za-z][\w-]*)(?:\s[^>]*)?>(.+)<\/\1>\s*$/.exec(line.text);
    if (around) {
      const start = line.from + line.text.indexOf('>') + 1, stop = line.from + line.text.lastIndexOf('</');
      add(valued(named(around[1]), text.slice(gap, start), text.slice(start, stop), gap, text.slice(stop, line.to))); gap = line.to;
      continue;
    }
    const heading = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*$/.exec(line.text);
    if (heading) { folder(heading[1].length, short(heading[2], 60), line.from, line.to); continue; }
    const bracket = /^\s*(?:【([^】]{1,60})】|\[([^\][]{2,60})\](?=\s*[:：]?\s*$))\s*[:：]?\s*/.exec(line.text);
    if (bracket) {
      const start = line.from + bracket[0].length, alone = start >= end;
      if (alone) folder(7, short(bracket[1] ?? bracket[2], 60), line.from, line.to);
      else { close(7, gap); leaf(short(bracket[1] ?? bracket[2], 60), start, line); }
      continue;
    }
    const mark = bullet.exec(line.text), start = line.from + (mark ? mark[1].length + mark[2].length : indent ? /^[ \t]*/.exec(line.text)![0].length : 0), body = mark ? mark[3] : line.text.trim();
    const level = 10 + indent * 2 + (mark ? 1 : 0), next = nextLine(i), deeper = !!next && (indentOf(next.text) > indent && (bullet.test(next.text) || /[:：]/.test(next.text)));
    const alone = /^(?:\*\*)?([^:：\n]{1,60}?)(?:\*\*)?\s*[:：]\s*(?:\*\*)?$/.exec(body) ?? /^\*\*([^*\n]{1,60})\*\*$/.exec(body);
    if (alone && isKey(alone[1]) && next) { folder(level, named(alone[1]), line.from, line.to); continue; }
    if (!mark && /^[^a-z]{3,60}$/.test(said) && /[A-Z]{3}/.test(said) && !/[.!?,]$/.test(said) && next) { folder(7, named(said.toLowerCase()), line.from, line.to); continue; }
    if (mark && deeper) { folder(level, short(body, 60), line.from, line.to); continue; }
    // A list item or a key at this depth ends what was deeper. Prose stays in the folder it is in.
    if (mark || indent) close(level, gap);
    const key = inline.exec(body);
    if (key && !key[1] && isKey(key[3])) {
      if (!mark) close(level, gap);
      leaf(named(key[3]), start + key[0].length, line);
      continue;
    }
    if (mark) { leaf('', start, line); continue; }
    // Prose goes straight into the folder it stands in, sentence by sentence.
    const pieces = prose(text.slice(start, end), start), tail = text.slice(end, line.to);
    pieces[0].part = { ...pieces[0].part, at: gap, lead: text.slice(gap, start) + pieces[0].part.lead };
    const last = pieces.at(-1)!;
    last.part.tail = (last.part.tail ?? '') + tail;
    if (last.kids) last.part.end = end;
    pieces.forEach(add);
    gap = line.to;
  }
  close(-1, gap);
  while (stack.length > 1) { top().piece!.part.end = gap; stack.pop(); }
  const tidy = (list: PromptPiece[]): PromptPiece[] => list.map((piece) => piece.kids ? { ...piece, kids: tidy(piece.kids) } : piece);
  return { form: 'text', pieces: tidy(root.kids), tail: text.slice(gap) };
}

// ---- and back ----
/** What a piece says inside the text. */
const written = (value: string, { json }: PromptPart) => json === 'string' ? JSON.stringify(value).slice(1, -1) : json === 'value' && !/^(?:-?\d+(?:\.\d+)?|true|false|null)$/.test(value.trim()) ? JSON.stringify(value) : value;
/** line: added on the board, so it needs a line of its own. */
type Event = { at: number; step: number; text: string; line?: boolean };
function put(events: Event[], part: PromptPart, value: string | undefined, inside: () => void, count: { n: number }, line?: boolean) {
  if (part.off) return;
  events.push({ at: part.at, step: count.n++, text: part.lead + (value === undefined ? '' : written(value, part) + (part.tail ?? '')), line });
  inside();
  if (value === undefined && part.tail) events.push({ at: part.end ?? part.at, step: count.n++, text: part.tail });
}
const joined = (events: Event[]) => events.sort((a, b) => a.at - b.at || a.step - b.step).reduce((text, { text: next, line }, i, all) => text + (text && !text.endsWith('\n') && !next.startsWith('\n') && (line || all[i - 1]?.line && next.trim()) ? '\n' : '') + next, '');
export function writePrompt({ pieces, tail }: PromptRead): string {
  const events: Event[] = [], count = { n: 0 };
  const walk = (list: PromptPiece[]) => list.forEach((piece) => put(events, piece.part, piece.kids ? undefined : piece.text ?? '', () => walk(piece.kids ?? []), count));
  walk(pieces);
  return joined(events) + tail;
}


/** A name the text leaves open, and what it says to use when nobody fills it in. */
export interface PromptBlank { name: string; mark: string; value: string }
export function blanksOf(text: string): PromptBlank[] {
  const found = new Map<string, PromptBlank>(), add = (mark: string, name: string, value = '') => { if (!found.has(mark)) found.set(mark, { mark, name: named(name), value }); };
  for (const m of text.matchAll(/\{argument\b([^}]*)\}/g)) {
    const read = (key: string) => new RegExp(key + '=\\\\?["“]([^]*?)\\\\?["”](?=\\s+\\w+=|\\s*$)').exec(m[1])?.[1] ?? '';
    add(m[0], read('name') || '빈칸', read('default'));
  }
  const rest = text.replace(/\{argument\b[^}]*\}/g, ' ');
  for (const m of rest.matchAll(/\{\{\s*([\p{L}][\p{L}\p{N} _-]{0,40}?)\s*\}\}|\$\{([\p{L}][\p{L}\p{N} _-]{0,40}?)\}|(?<![{$])\{([\p{L}][\p{L}\p{N} _-]{0,40}?)\}(?!\})|\[((?:[A-Z][A-Z0-9 _/-]{2,40}|(?:[Ii]nsert|[Yy]our|INSERT|YOUR) [^\]\n]{2,40}))\]/gu))
    add(m[0], m[1] ?? m[2] ?? m[3] ?? (m[4] === m[4].toUpperCase() ? m[4].toLowerCase() : m[4]));
  return [...found.values()];
}

/** The outermost folders that hold a text taken apart. */
export function promptRoots(doc: FlowDoc): FlowNode[] {
  const nodes = new Map(doc.nodes.map((node) => [node.id, node]));
  const within = (node: FlowNode) => { for (let at = node.group ? nodes.get(node.group) : undefined, d = 0; at && d < 64; d++) { if (at.part) return true; at = at.group ? nodes.get(at.group) : undefined; } return false; };
  return doc.nodes.filter((node) => node.kind === 'group' && node.part && !within(node));
}

/** The text a folder on the board stands for, as it is now: edited, switched off, filled in, added to. */
export function compilePrompt(doc: FlowDoc, folder: string): string {
  const children = new Map<string, FlowNode[]>(), nodes = new Map(doc.nodes.map((node) => [node.id, node]));
  for (const node of doc.nodes) if (node.group) (children.get(node.group) ?? children.set(node.group, []).get(node.group)!).push(node);
  for (const list of children.values()) list.sort((a, b) => a.order - b.order || a.y - b.y || a.x - b.x);
  const fills: [string, string][] = [];
  const gather = (id: string) => { for (const node of children.get(id) ?? []) { if (node.part?.fills && !node.part.off && node.answer?.trim()) for (const mark of node.part.marks ?? []) fills.push([mark, node.answer.trim()]); if (node.kind === 'group') gather(node.id); } };
  gather(folder);
  const fill = (text: string) => fills.reduce((now, [mark, value]) => now.includes(mark) ? now.replaceAll(mark, () => value) : now, text);
  const events: Event[] = [], count = { n: 0 }, top = nodes.get(folder);
  // JSON says where a thing belongs by its braces, so what is added has to be written that way too.
  const form = top?.part?.json === 'value' ? 'json' : 'text';
  const reach = (id: string): number => (children.get(id) ?? []).reduce((most, node) => Math.max(most, node.part ? node.part.end ?? node.part.at : -1, node.kind === 'group' ? reach(node.id) : -1), -1);
  const walk = (id: string) => {
    let last = nodes.get(id)?.part?.at ?? 0;
    const own = Math.max(last, reach(id));
    for (const node of children.get(id) ?? []) {
      if (node.part?.fills !== undefined || node.kind !== 'group' && node.kind !== 'note' && node.kind !== 'draft') continue;
      const said = node.kind === 'group' ? undefined : fill(node.answer ?? node.body ?? '');
      if (node.part) { last = Math.max(last, node.part.at); put(events, { ...node.part, lead: fill(node.part.lead) }, said, () => walk(node.id), count); continue; }
      if (said !== undefined && !said.trim() && !node.title.trim()) continue;
      const name = node.title.trim(), key = name && said?.trim() && name !== short(said) ? name : '';
      const part: PromptPart = form === 'json' ? { at: own, lead: ',\n' + JSON.stringify(name || '추가') + ': "', tail: '"', json: 'string' } :
        { at: own, lead: node.kind === 'group' ? name + ':' : '- ' + (key ? key + ': ' : '') };
      put(events, part, node.kind === 'group' ? undefined : said!.trim() || name, () => walk(node.id), count, form === 'text');
    }
  };
  walk(folder);
  const text = joined(events) + (top?.part?.tail ?? '');
  return form === 'json' ? evenJson(text) : text.trim();
}
/** What was switched off leaves its comma behind. Only what stands outside strings is touched. */
function evenJson(text: string): string {
  const parts = text.split(/("(?:[^"\\]|\\.)*")/), clean = parts.map((part, i) => i % 2 ? part : part.replace(/,(\s*,)+/g, ','));
  for (let i = 0; i < clean.length; i += 2) {
    clean[i] = clean[i].replace(/([[{]\s*),/g, '$1').replace(/,(\s*[\]}])/g, '$1');
  }
  return clean.join('').trim();
}

/**
 * For the runner a text taken apart is one thing that is said. Its two thousand pieces cost nothing to pass:
 * the folder hands on the whole text, and a piece with a line of its own out of the folder hands on just that.
 */
export function gatherPrompts(doc: FlowDoc): FlowDoc {
  const roots = promptRoots(doc);
  if (!roots.length) return doc;
  const nodes = new Map(doc.nodes.map((node) => [node.id, node])), top = new Map(roots.map((node) => [node.id, node]));
  const rootOf = (id: string) => { for (let at = nodes.get(id), d = 0; at && d < 64; d++) { if (top.has(at.id)) return at.id; at = at.group ? nodes.get(at.group) : undefined; } };
  const notes = new Set(doc.flow.edge_types?.filter((type) => !type.exec).map((type) => type.id)), home = new Map(doc.nodes.map((node) => [node.id, rootOf(node.id)]));
  const speaks = new Set(doc.edges.filter((edge) => !(edge.type && notes.has(edge.type)) && home.get(edge.source) !== home.get(edge.target)).flatMap((edge) => [edge.source, edge.target]));
  const works = (node: FlowNode) => !['group', 'note', 'draft'].includes(node.kind);
  const kept = doc.nodes.flatMap((node): FlowNode[] => {
    const root = home.get(node.id);
    if (!root) return [node];
    const { inputs, outputs, collapsed, w, h, room, group, ...rest } = node, at = top.get(root)!.group, place = { ...rest, ...(at && { group: at }) };
    if (node.id !== root && !(speaks.has(node.id) || works(node))) return [];
    if (works(node)) return [{ ...node, group: at }];
    return [{ ...place, kind: 'note', body: '', answer: node.kind === 'group' ? compilePrompt(doc, node.id) : node.answer ?? '' }];
  });
  const left = new Set(kept.map((node) => node.id));
  return { ...doc, nodes: kept, edges: doc.edges.filter((edge) => left.has(edge.source) && left.has(edge.target)).map((edge) => {
    const strip = { ...edge };
    if (home.get(edge.source)) { delete strip.source_port; delete strip.source_inner; }
    if (home.get(edge.target)) { delete strip.target_port; delete strip.target_inner; }
    return strip;
  }) };
}

// ---- what a model says about the pieces ----
export interface PromptSurvey {
  title: string; goal: string; step: string; makes?: import('./cards.ts').AnyKind; ratio?: import('./cards.ts').CardRatio;
  sections: { title: string; pieces: number[]; topics: string[] }[];
  /** Pieces nobody placed. */
  left: number[];
}
export interface PromptNamed { i: number; name: string; alts: string[] }
export interface PromptGrown { topic: string; items: { name: string; text: string; alts: string[] }[] }
export interface PromptLink { from: number; to: number; kind: 'match' | 'when' | 'clash'; why: string }
