import { DatabaseSync } from 'node:sqlite';
import { inflateRawSync } from 'node:zlib';

/** What the reader leaves for the server. The words themselves are in a file beside it. */
export interface Opened { text: boolean; media: string[]; note?: string; error?: string; /** An office file from before 2007. */ old?: boolean }
export const MOST_TEXT = 2_000_000, MOST_OPEN = 80 * 1024 * 1024;
export const starts = (bytes: Buffer, text: string, at = 0) => bytes.subarray(at, at + text.length).toString('latin1') === text;

// ---------------- plain text ----------------
/** Any file that is words, whatever it is called. Older Korean files are not in UTF-8. */
export function wordsOf(bytes: Buffer): string | undefined {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  if (bytes.subarray(0, 65536).includes(0)) return;
  for (const encoding of ['utf-8', 'euc-kr']) try {
    const text = new TextDecoder(encoding, { fatal: true }).decode(bytes), odd = text.slice(0, 20_000).replace(/[^\u0001-\u0008\u000e-\u001a\u001c-\u001f]/g, '').length;
    return odd > text.length / 100 ? undefined : text;
  } catch { /* The next one. */ }
}

// ---------------- packets of files ----------------
export interface Entry { name: string; open: () => Buffer }
/** For the whole file, however many packets lie inside one another. */
const budget = { left: MOST_OPEN };
export function zipEntries(bytes: Buffer): Entry[] {
  let end = bytes.length - 22;
  while (end >= 0 && end > bytes.length - 66_000 && bytes.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0 || bytes.readUInt32LE(end) !== 0x06054b50) throw new Error('압축 파일이 손상되었습니다.');
  const out: Entry[] = [];
  let at = bytes.readUInt32LE(end + 16);
  for (let n = bytes.readUInt16LE(end + 10); n > 0 && out.length < 5000 && at + 46 <= bytes.length && bytes.readUInt32LE(at) === 0x02014b50; n--) {
    const flags = bytes.readUInt16LE(at + 8), how = bytes.readUInt16LE(at + 10), packed = bytes.readUInt32LE(at + 20), nameSize = bytes.readUInt16LE(at + 28), head = bytes.readUInt32LE(at + 42);
    const raw = bytes.subarray(at + 46, at + 46 + nameSize), name = flags & 0x800 ? raw.toString('utf8') : wordsOf(raw) ?? raw.toString('latin1');
    if (!name.endsWith('/')) out.push({ name, open: () => {
      if (flags & 1) throw new Error('암호가 걸린 파일입니다.');
      const from = head + 30 + bytes.readUInt16LE(head + 26) + bytes.readUInt16LE(head + 28), body = bytes.subarray(from, from + packed);
      // A small packet may open into an endless one.
      const plain = how === 0 ? body : inflateRawSync(body, { maxOutputLength: Math.max(1, budget.left) });
      budget.left -= plain.length;
      return plain;
    } });
    at += 46 + nameSize + bytes.readUInt16LE(at + 30) + bytes.readUInt16LE(at + 32);
  }
  return out;
}
export function tarEntries(bytes: Buffer): Entry[] {
  const out: Entry[] = [], word = (at: number, size: number) => bytes.subarray(at, at + size).toString('utf8').split('\0')[0].trim();
  for (let at = 0; at + 512 <= bytes.length && bytes[at] && out.length < 5000;) {
    const size = parseInt(word(at + 124, 12), 8) || 0, from = at + 512, kind = bytes[at + 156];
    if (kind === 48 || kind === 0) out.push({ name: [word(at + 345, 155), word(at, 100)].filter(Boolean).join('/'), open: () => bytes.subarray(from, from + size) });
    at = from + Math.ceil(size / 512) * 512;
  }
  return out;
}

const plain = (text: string) => text.replace(/<[^<>]*>/g, '').replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex, code, name) => hex || code ? String.fromCodePoint(Math.min(0x10ffff, parseInt(hex ?? code, hex ? 16 : 10))) : ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' } as Record<string, string>)[name] ?? all);
export const numbered = (list: Entry[], pattern: RegExp) => list.filter(({ name }) => pattern.test(name)).sort((a, b) => Number(/(\d+)\D*$/.exec(a.name)?.[1]) - Number(/(\d+)\D*$/.exec(b.name)?.[1]));
/** Paragraphs and rows of a document's XML as lines. */
function paragraphs(xml: string, tag: { p: string; row: string; cell: string }) {
  const flat = xml.replace(new RegExp('<' + tag.row + '[ >][\\s\\S]*?</' + tag.row + '>', 'g'), (row) => '\n| ' + row.split('</' + tag.cell + '>').slice(0, -1).map((one) => plain(one.replace(/<\/(?:w:p|hp:p|text:p)>/g, ' ')).replace(/\s+/g, ' ').trim().replace(/\|/g, '\\|')).join(' | ').replace(/</g, '&lt;') + ' |\n');
  return plain(flat.replace(/<(?:w:tab|hp:tab|text:tab)\b[^>]*>/g, '\t').replace(/<(?:w:br|hp:lineBreak|text:line-break)\b[^>]*>/g, '\n').replaceAll('</' + tag.p + '>', '\n').replace(/<\/text:h>/g, '\n')).replace(/\|\n\s*\n(?=\|)/g, '|\n').replace(/\n{3,}/g, '\n\n').trim();
}
function sheets(list: Entry[]) {
  const open = (name: string) => list.find((one) => one.name === name)?.open().toString('utf8') ?? '', attr = (tag: string, name: string) => plain(new RegExp('(?:^|\\s)' + name + '="([^"]*)"').exec(tag)?.[1] ?? '');
  const shared = [...open('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)].map(([, inside]) => plain(inside.replace(/<rPh[\s\S]*?<\/rPh>/g, '')));
  const styles = open('xl/styles.xml'), formats = new Map([...styles.matchAll(/<numFmt [^>]*>/g)].map(([tag]) => [Number(attr(tag, 'numFmtId')), attr(tag, 'formatCode')]));
  // Days are kept as numbers and only the look of the cell says so.
  const dated = [...(/<cellXfs[\s\S]*?<\/cellXfs>/.exec(styles)?.[0] ?? '').matchAll(/<xf [^>]*>/g)].map(([tag]) => { const id = Number(attr(tag, 'numFmtId')); return id >= 14 && id <= 22 || /[ymdh]/i.test((formats.get(id) ?? '').replace(/"[^"]*"|\[[^\]]*\]/g, '')); });
  const day = (serial: number) => { const at = new Date(Math.round((serial - 25569) * 86_400_000)); return Number.isNaN(+at) ? String(serial) : at.toISOString().replace(/T00:00:00\.000Z$/, '').replace('T', ' ').replace(/(:00)?\.\d+Z$/, ''); };
  const links = new Map([...open('xl/_rels/workbook.xml.rels').matchAll(/<Relationship [^>]*>/g)].map(([tag]) => [attr(tag, 'Id'), attr(tag, 'Target').replace(/^\/?(?:xl\/)?/, 'xl/')]));
  return [...open('xl/workbook.xml').matchAll(/<sheet [^>]*>/g)].map(([tag]) => {
    const rows = [...open(links.get(attr(tag, 'r:id')) ?? '').matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)].map(([, inside = '']) => {
      const cells: string[] = [];
      for (const [, head, body = ''] of inside.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const letters = /[A-Z]+/.exec(attr(head, 'r'))?.[0], column = letters ? [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1 : cells.length, kind = attr(head, 't');
        const value = plain((kind === 'inlineStr' ? body : /<v[^>]*>([\s\S]*?)<\/v>/.exec(body)?.[1]) ?? '');
        if (column > 500) continue;
        while (cells.length < column) cells.push('');
        cells[column] = kind === 's' ? shared[Number(value)] ?? '' : kind === 'b' ? value === '1' ? 'TRUE' : 'FALSE' : !kind && value && dated[Number(attr(head, 's'))] ? day(Number(value)) : value;
      }
      return cells.map((cell) => /[",\n]/.test(cell) ? '"' + cell.replace(/"/g, '""') + '"' : cell).join(',');
    });
    while (rows.length && !rows.at(-1)!.replace(/,/g, '')) rows.pop();
    return '## 시트: ' + attr(tag, 'name') + ' (' + rows.length + '줄)\n' + rows.join('\n');
  }).join('\n\n');
}

/** The words of an office document, or nothing when the packet is something else. */
export function officeWords(list: Entry[]): string | undefined {
  const has = (at: string) => list.some((one) => one.name === at), open = (at: string) => list.find((one) => one.name === at)!.open().toString('utf8');
  if (has('word/document.xml')) return paragraphs(open('word/document.xml'), { p: 'w:p', row: 'w:tr', cell: 'w:tc' });
  if (has('xl/workbook.xml')) return sheets(list);
  if (has('ppt/presentation.xml')) {
    const slide = { p: 'a:p', row: 'a:tr', cell: 'a:tc' };
    const notesOf = (at: number) => { const rel = 'ppt/slides/_rels/slide' + at + '.xml.rels', target = has(rel) ? /notesSlides\/notesSlide\d+\.xml/.exec(open(rel))?.[0] : undefined; return target && has('ppt/' + target) ? paragraphs(open('ppt/' + target), slide).replace(/\n\d+$/, '') : ''; };
    return numbered(list, /^ppt\/slides\/slide\d+\.xml$/).map((one) => { const at = Number(/(\d+)\.xml$/.exec(one.name)![1]), said = notesOf(at); return '## ' + at + '번 슬라이드\n' + paragraphs(one.open().toString('utf8'), slide) + (said && '\n(발표 메모) ' + said); }).join('\n\n');
  }
  const parts = numbered(list, /^Contents\/section\d+\.xml$/i);
  if (parts.length) return parts.map((one) => paragraphs(one.open().toString('utf8'), { p: 'hp:p', row: 'hp:tr', cell: 'hp:tc' })).join('\n\n');
  if (has('content.xml') && has('mimetype')) return paragraphs(open('content.xml'), { p: 'text:p', row: 'table:table-row', cell: 'table:table-cell' });
  if (has('META-INF/container.xml')) return list.filter((one) => /\.x?html?$/i.test(one.name)).map((one) => plain(one.open().toString('utf8').replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, '').replace(/<\/(?:p|div|h\d|li)>/gi, '\n'))).join('\n\n').replace(/\n{3,}/g, '\n\n');
}

/** Hangul word processor files up to version 5: a small disk inside a file, with packed records of paragraphs. */
export function hangul(bytes: Buffer): string | undefined {
  if (bytes.length < 1536 || ![9, 12].includes(bytes.readUInt16LE(30)) || bytes.readUInt16LE(32) !== 6) return;
  const size = 1 << bytes.readUInt16LE(30), small = 1 << bytes.readUInt16LE(32), sector = (n: number) => bytes.subarray((n + 1) * size, (n + 2) * size);
  const fat: number[] = [], numbers = (part: Buffer) => Array.from({ length: part.length >> 2 }, (_, i) => part.readUInt32LE(i * 4));
  for (let i = 0; i < Math.min(109, bytes.readUInt32LE(44)); i++) fat.push(...numbers(sector(bytes.readUInt32LE(76 + i * 4))));
  const chain = (start: number, table: number[], part: (n: number) => Buffer, most = Infinity) => { const out: Buffer[] = [], seen = new Set<number>(); for (let n = start; n < 0xfffffff0 && n < table.length && !seen.has(n) && (seen.size - 1) * size < most; n = table[n]) { seen.add(n); out.push(part(n)); } return Buffer.concat(out); };
  const folder = chain(bytes.readUInt32LE(48), fat, sector), entries = Array.from({ length: folder.length >> 7 }, (_, i) => folder.subarray(i * 128, i * 128 + 128)).filter((one) => one[66])
    .map((one) => ({ name: one.subarray(0, Math.max(0, one.readUInt16LE(64) - 2)).toString('utf16le'), kind: one[66], start: one.readUInt32LE(116), size: one.readUInt32LE(120) }));
  const top = entries.find((one) => one.kind === 5), smallFat = numbers(chain(bytes.readUInt32LE(60), fat, sector)), pool = top ? chain(top.start, fat, sector) : Buffer.alloc(0);
  const read = (one: typeof entries[number]) => (one.size < 4096 ? chain(one.start, smallFat, (n) => pool.subarray(n * small, (n + 1) * small)) : chain(one.start, fat, sector, one.size)).subarray(0, one.size);
  const head = entries.find((one) => one.name === 'FileHeader');
  if (!head || !read(head).toString('latin1').startsWith('HWP Document File')) return;
  const flags = read(head).readUInt32LE(36);
  if (flags & 2) throw new Error('암호가 걸린 한글 파일입니다.');
  const lines: string[] = [];
  for (const one of entries.filter(({ name }) => /^Section\d+$/.test(name)).sort((a, b) => Number(a.name.slice(7)) - Number(b.name.slice(7)))) {
    const body = flags & 1 ? inflateRawSync(read(one), { maxOutputLength: MOST_OPEN }) : read(one);
    for (let at = 0; at + 4 <= body.length;) {
      const mark = body.readUInt32LE(at); at += 4;
      let length = mark >>> 20;
      if (length === 0xfff) { length = body.readUInt32LE(at); at += 4; }
      if ((mark & 0x3ff) === 67) {
        let line = '';
        for (let i = at; i + 1 < at + length && i + 1 < body.length; i += 2) { const c = body.readUInt16LE(i); if (c > 31) line += String.fromCharCode(c); else if (c === 9) { line += '\t'; i += 14; } else if (c === 10) line += '\n'; else if (![0, 13, 24, 25, 26, 27, 28, 29, 30, 31].includes(c)) i += 14; }
        lines.push(line);
      }
      at += length;
    }
  }
  return lines.join('\n').trim();
}

export function database(path: string) {
  const db = new DatabaseSync(path, { readOnly: true }), quote = (name: string) => '"' + name.replace(/"/g, '""') + '"';
  try {
    return (db.prepare("SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' LIMIT 60").all() as { name: string; sql: string }[]).map(({ name, sql }) => {
      let rows: unknown[] = [], count: unknown = '?';
      try { count = (db.prepare('SELECT count(*) AS n FROM ' + quote(name)).get() as { n: number }).n; rows = db.prepare('SELECT * FROM ' + quote(name) + ' LIMIT 30').all(); } catch { /* Made by something this one does not know. */ }
      return '## 표: ' + name + ' (' + count + '줄 가운데 앞 ' + rows.length + '줄)\n' + sql + '\n' + rows.map((row) => JSON.stringify(row, (_, value) => value instanceof Uint8Array ? '(이진 자료 ' + value.length + '바이트)' : typeof value === 'bigint' ? String(value) : typeof value === 'string' && value.length > 500 ? value.slice(0, 500) + '…' : value)).join('\n');
    }).join('\n\n');
  } finally { db.close(); }
}

/** A packet of anything: what is in it, and the words of what can be read. */
export function listed(list: Entry[], say: (note: string) => void) {
  const parts = ['파일 ' + list.length + '개\n' + list.slice(0, 400).map((one) => '- ' + one.name).join('\n')];
  let left = MOST_TEXT / 2, shut = 0;
  for (const one of list) {
    if (left <= 0) break;
    if (/(^|\/)(?:node_modules|\.git|__MACOSX|dist|build)\/|(^|\/)\._|\.(?:png|jpe?g|gif|webp|mp4|mov|mp3|zip|gz|pdf|woff2?|ttf|exe|dylib|so|DS_Store)$/i.test(one.name)) continue;
    try { const inside = one.open(), said = starts(inside, 'PK\x03\x04') ? officeWords(zipEntries(inside)) : /\.hwp$/i.test(one.name) ? hangul(inside) : wordsOf(inside); if (said?.trim()) { parts.push('===== ' + one.name + ' =====\n' + said.slice(0, left)); left -= said.length; } } catch { shut++; }
  }
  if (shut) say('안에 든 파일 ' + shut + '개는 너무 크거나 열 수 없어 빼고 읽습니다.');
  if (left <= 0) say('안에 든 글이 많아 앞부분만 읽습니다.');
  return parts.join('\n\n');
}
