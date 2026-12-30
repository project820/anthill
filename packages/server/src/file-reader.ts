import { copyFileSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { database, hangul, listed, MOST_OPEN, MOST_TEXT, numbered, officeWords, starts, tarEntries, wordsOf, zipEntries, type Entry, type Opened } from './file-words.ts';

/** Runs on its own: opens one packet somebody else made and writes down what is in it. */
const [path, folder, kind, name] = process.argv.slice(2), made: Opened = { text: false, media: [] }, notes: string[] = [];
const inside = /^(?:(?:word|ppt)\/media|BinData)\/.*\.(png|jpe?g|gif|bmp|tiff?)$/i;
const take = (list: Entry[], where: RegExp) => { for (const [i, one] of numbered(list, where).slice(0, 8).entries()) try { const to = 'm' + (i + 1) + extname(one.name).toLowerCase(); writeFileSync(join(folder, to), one.open()); made.media.push(to); } catch { /* The words are still there. */ } };
function words(): string | undefined {
  if (kind === 'sqlite') {
    // Opened as a copy: a database with a log beside it wants to write there.
    const copy = join(folder, 'copy.db');
    copyFileSync(path, copy);
    try { return database(copy); } finally { for (const one of readdirSync(folder)) if (one.startsWith('copy.db')) rmSync(join(folder, one), { force: true }); }
  }
  const bytes = readFileSync(path);
  if (kind === 'tar') return listed(tarEntries(bytes), (note) => notes.push(note));
  if (kind === 'gz') { const plain = gunzipSync(bytes, { maxOutputLength: MOST_OPEN }); return starts(plain, 'ustar', 257) ? listed(tarEntries(plain), (note) => notes.push(note)) : wordsOf(plain); }
  if (kind === 'ole') { const text = /\.doc$/i.test(name) ? undefined : hangul(bytes); if (text === undefined) made.old = true; return text; }
  const list = zipEntries(bytes), text = officeWords(list);
  if (text !== undefined) { take(list, inside); return text; }
  if (list.some((one) => /^preview\.jpg$/i.test(one.name))) { take(list, /^preview\.jpg$/i); notes.push('첫 화면 미리 보기만 봅니다. 전부 읽히려면 PDF나 오피스 형식으로 내보내 주세요.'); return; }
  return listed(list, (note) => notes.push(note));
}
try {
  const text = words();
  // Cut a little above what is kept, so that the server can tell that something was cut.
  if (text?.trim()) { writeFileSync(join(folder, 'text.txt'), text.slice(0, MOST_TEXT + 1)); made.text = true; }
} catch (error) { made.error = error instanceof Error && /[가-힣]/.test(error.message) ? error.message : '파일이 손상됐거나 읽을 수 없는 형식입니다.'; }
if (notes.length) made.note = notes.join(' ');
writeFileSync(join(folder, 'opened.tmp'), JSON.stringify(made));
renameSync(join(folder, 'opened.tmp'), join(folder, 'opened.json'));
