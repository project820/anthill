import { createHash, randomUUID } from 'node:crypto';
import { constants, copyFileSync, createWriteStream, existsSync, mkdirSync } from 'node:fs';
import { copyFile, link, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fileName, MOST_FILE_BYTES, fileReadNote, type FileRef } from '@aflow/core';
import { ApiError } from './errors.ts';
import { MOST_OPEN, MOST_TEXT, starts, wordsOf, type Opened } from './file-words.ts';
import { requestLocale } from './language.ts';
import { runProcess } from './process.ts';

/*
 * What people put on a board, and what can be read from it. Nothing here runs a file or fetches what it points to.
 * Formats are read with what Node and macOS already have. What cannot be read is said when the file is added, not at the run.
 */
interface Digest { reads: FileRef['reads']; note?: string; /** Names inside the folder of the digest. */ pictures: string[]; text: boolean }
const MOST_PAGES = 12, MOST_FRAMES = 8, LIMIT = 60_000;

const types: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif', avif: 'image/avif', tif: 'image/tiff', tiff: 'image/tiff', bmp: 'image/bmp', svg: 'image/svg+xml',
  pdf: 'application/pdf', mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska', avi: 'video/x-msvideo',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', aac: 'audio/aac', flac: 'audio/flac', ogg: 'audio/ogg',
  json: 'application/json', csv: 'text/csv', md: 'text/markdown', txt: 'text/plain', html: 'text/html', zip: 'application/zip',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};
/** Kinds a browser may show as they are. The rest only ever download: a page or a drawing could carry a script. */
export const shownAs = (type: string) => /^(?:image\/(?:png|jpeg|gif|webp|avif)|video\/|audio\/)/.test(type) ? type : 'application/octet-stream';

/** What it is by its first bytes. A name can say anything. */
function kindOf(bytes: Buffer, name: string): string {
  const said = extname(name).slice(1).toLowerCase();
  if (starts(bytes, '\x89PNG')) return 'png';
  if (starts(bytes, '\xff\xd8\xff')) return 'jpg';
  if (starts(bytes, 'GIF8')) return 'gif';
  if (starts(bytes, 'RIFF')) return starts(bytes, 'WEBP', 8) ? 'webp' : starts(bytes, 'WAVE', 8) ? 'wav' : 'avi';
  if (starts(bytes, '%PDF')) return 'pdf';
  if (starts(bytes, 'II*\0') || starts(bytes, 'MM\0*')) return 'tiff';
  if (starts(bytes, 'SQLite format 3\0')) return 'sqlite';
  if (starts(bytes, 'bplist')) return 'bplist';
  if (starts(bytes, '\x1f\x8b')) return 'gz';
  if (starts(bytes, 'PK\x03\x04')) return 'zip';
  if (starts(bytes, '\xd0\xcf\x11\xe0')) return 'ole';
  if (starts(bytes, 'ustar', 257)) return 'tar';
  if (starts(bytes, 'ftyp', 4)) { const brand = bytes.subarray(8, 12).toString('latin1'); return /hei[cxs]|mif1|hevc/.test(brand) ? 'heic' : /avi[fs]/.test(brand) ? 'avif' : /M4A/.test(brand) ? 'm4a' : brand.startsWith('qt') ? 'mov' : 'mp4'; }
  if (starts(bytes, '\x1a\x45\xdf\xa3')) return said === 'mkv' ? 'mkv' : 'webm';
  if (starts(bytes, 'ID3') || bytes[0] === 0xff && (bytes[1] & 0xe6) === 0xe2) return 'mp3';
  if (starts(bytes, 'fLaC')) return 'flac';
  if (starts(bytes, 'OggS')) return 'ogg';
  if (starts(bytes, '{\\rtf')) return 'rtf';
  if (starts(bytes, 'BM') && bytes.length >= 26 && bytes.readUInt32LE(6) === 0) return 'bmp';
  if (starts(bytes, '8BPS')) return 'psd';
  if (starts(bytes, 'icns')) return 'icns';
  if (starts(bytes, '\0\0\x01\0')) return 'ico';
  // A name alone never picks a program to open the file with.
  return /^(?:json|csv|md|html?|txt|svg)$/.test(said) ? said : '';
}

// ---------------- what macOS reads for us ----------------
const pdfScript = `ObjC.import('PDFKit');ObjC.import('AppKit');
function run([path,folder,most]){
  const doc=$.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(path));
  if(!doc||doc.isNil&&doc.isNil())return JSON.stringify({error:'열 수 없는 PDF입니다.'});
  if(doc.isLocked)return JSON.stringify({error:'암호가 걸린 PDF입니다.'});
  const pages=Number(doc.pageCount),parts=[];let words=0,at=0;
  for(;at<pages&&words<${MOST_TEXT};at++){const s=ObjC.unwrap(doc.pageAtIndex(at).string)||'';words+=s.replace(/\\s/g,'').length;parts.push('--- '+(at+1)+'쪽 ---\\n'+s.trim());}
  $(parts.join('\\n\\n')).writeToFileAtomicallyEncodingError(folder+'/text.txt',true,4,null);
  // Pages with hardly a word on them are pictures of pages, or drawings.
  const drawn=[];
  if(words<pages*80||pages<=4)for(let i=0;i<Math.min(pages,Number(most));i++){
    const page=doc.pageAtIndex(i),box=page.boundsForBox(1),scale=1600/Math.max(box.size.width,box.size.height);
    const image=page.thumbnailOfSizeForBox($.NSMakeSize(box.size.width*scale,box.size.height*scale),1);
    const jpeg=$.NSBitmapImageRep.imageRepWithData(image.TIFFRepresentation).representationUsingTypeProperties(3,$({NSImageCompressionFactor:0.8}));
    jpeg.writeToFileAtomically(folder+'/p'+(i+1)+'.jpg',true);drawn.push('p'+(i+1)+'.jpg');
  }
  return JSON.stringify({pages,read:at,words,drawn});
}`;
/** Something about this computer or this moment, and not about the file. It is tried again next time. */
class Later extends Error {}
const run = async (argv: string[]) => { const done = await runProcess(argv, { cwd: tmpdir(), timeoutMs: LIMIT }); if (done.error) throw new Later('시간 안에 읽지 못했습니다. 다시 넣어 주세요.'); return done; };
/** The longer side of a picture. */
const sides = async (path: string) => Math.max(...[...(await run(['/usr/bin/sips', '-g', 'pixelWidth', '-g', 'pixelHeight', path])).stdout.matchAll(/pixel(?:Width|Height): (\d+)/g)].map(([, n]) => Number(n)), 0);
const tool = (name: string) => ['/opt/homebrew/bin/', '/usr/local/bin/', '/usr/bin/'].map((at) => at + name).find((path) => existsSync(path));
const why = (error: unknown) => error instanceof Error && /[가-힣]/.test(error.message) ? error.message : '파일이 손상됐거나 읽을 수 없는 형식입니다.';

export class FileStore {
  private readonly busy = new Map<string, Promise<Digest>>();
  constructor(private readonly dir: string) {}

  path(id: string) { if (!/^[a-f0-9]{64}$/.test(id)) throw new ApiError(404, '파일을 찾을 수 없습니다.'); return join(this.dir, id); }

  /** Takes a file in as it arrives, and says what can be read from it. */
  async take(from: IncomingMessage | AsyncIterable<Buffer>, given: unknown): Promise<FileRef> {
    const name = fileName(given), hash = createHash('sha256'), part = join(this.dir, 'in-' + randomUUID());
    let size = 0;
    await mkdir(this.dir, { recursive: true });
    const out = createWriteStream(part, { mode: 0o600 });
    const failed = new Promise<never>((_, reject) => out.once('error', reject));
    failed.catch(() => {});
    try {
      for await (const chunk of 'iterator' in from ? from.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer> : from) {
        size += chunk.length;
        if (size > MOST_FILE_BYTES) { if ('resume' in from) from.resume(); throw new ApiError(413, '파일 하나는 200MB까지 넣을 수 있습니다.'); }
        hash.update(chunk);
        if (!out.write(chunk)) await Promise.race([new Promise<void>((resolve) => out.once('drain', () => resolve())), failed]);
      }
      await Promise.race([new Promise<void>((resolve) => out.end(() => resolve())), failed]);
      if (!size) throw new ApiError(400, '빈 파일입니다.');
      const id = hash.digest('hex');
      if (!existsSync(this.path(id))) await rename(part, this.path(id));
      const { reads, note, kind } = { ...await this.digest(id, name), kind: kindOf(await head(this.path(id)), name) };
      return { id, name, type: types[kind === 'zip' || kind === 'ole' ? extname(name).slice(1).toLowerCase() : kind] ?? types[kind] ?? (reads === 'text' ? 'text/plain' : 'application/octet-stream'), size, reads, ...(note && { note }) };
    } finally { out.destroy(); await rm(part, { force: true }); }
  }

  /** Copies under the names they came with, for programs that are given a path. Whatever is done to them, what is kept here stays. */
  lend(files: Pick<FileRef, 'id' | 'name'>[]): string[] {
    const lent = resolve(this.dir, 'lent-' + randomUUID());
    return files.map(({ id, name }, i) => {
      const folder = join(lent, String(i + 1)), path = join(folder, name);
      mkdirSync(folder, { recursive: true });
      copyFileSync(this.path(id), path, constants.COPYFILE_FICLONE);
      return path;
    });
  }

  /** What a browser is told it is. */
  async typeOf(id: string, name: string) { const kind = kindOf(await head(this.path(id)), name); return shownAs(types[kind] ?? ''); }

  /** The words and pictures of a file, for a model. */
  async read(id: string, name: string, locale = requestLocale()): Promise<{ reads: FileRef['reads']; text?: string; textPath?: string; pictures: string[]; note: string | undefined }> {
    const digest = await this.digest(id, name), folder = this.folder(id, name);
    return { reads: digest.reads, note: fileReadNote(locale, digest.note), pictures: digest.pictures.map((one) => join(folder, one)), ...(digest.text && { text: await readFile(join(folder, 'text.txt'), 'utf8'), textPath: join(folder, 'text.txt') }) };
  }

  // The same bytes under another ending may be read another way.
  private folder(id: string, name: string) { return this.path(id) + '-' + (extname(name).slice(1).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12) || 'x'); }
  private digest(id: string, name: string): Promise<Digest> {
    const folder = this.folder(id, name), going = this.busy.get(folder);
    if (going) return going;
    const work = (async () => {
      const known = await readFile(join(folder, 'digest.json'), 'utf8').then((text) => JSON.parse(text) as Digest, () => undefined);
      if (known) return known;
      await mkdir(folder, { recursive: true });
      let later = false;
      const made = await this.open(this.path(id), name, folder).catch((error): Digest => { later = error instanceof Later; return { reads: 'none', pictures: [], text: false, note: why(error) }; });
      if (!later) await writeFile(join(folder, 'digest.json'), JSON.stringify(made));
      return made;
    })().finally(() => this.busy.delete(folder));
    this.busy.set(folder, work);
    return work;
  }

  private async open(path: string, name: string, folder: string): Promise<Digest> {
    const kind = kindOf(await head(path), name), size = (await stat(path)).size, notes: string[] = [], pictures: string[] = [];
    let text: string | undefined;
    const bytes = async () => { if (size > MOST_OPEN) throw new Error('너무 커서 내용을 읽지 않았습니다. 80MB까지 읽습니다.'); return readFile(path); };
    /** Pictures inside a document, and any picture in a form or size a model does not take. */
    const small = async (from: string, to: string) => { const done = await run(['/usr/bin/sips', '-s', 'format', 'jpeg', '-s', 'formatOptions', '90', '-Z', '2000', from, '--out', join(folder, to)]); if (done.code !== 0 || !existsSync(join(folder, to))) throw new Error('이 이미지는 열 수 없습니다.'); pictures.push(to); };
    switch (kind) {
      case 'png': case 'jpg': case 'webp':
        if (size < 1_200_000 && await sides(path) <= 2000) { await link(path, join(folder, 'p1.' + kind)).catch(() => copyFile(path, join(folder, 'p1.' + kind))); pictures.push('p1.' + kind); } else await small(path, 'p1.jpg');
        break;
      case 'gif': case 'heic': case 'heif': case 'avif': case 'tif': case 'tiff': case 'bmp': case 'ico': case 'icns': case 'psd':
        await small(path, 'p1.jpg');
        break;
      case 'pdf': {
        const done = await run(['/usr/bin/osascript', '-l', 'JavaScript', '-e', pdfScript, path, folder, String(MOST_PAGES)]);
        if (!done.stdout.trim()) throw new Later('PDF를 읽지 못했습니다. 다시 넣어 주세요.');
        const said = JSON.parse(done.stdout) as { error?: string; pages: number; read: number; words: number; drawn: string[] };
        if (said.error) throw new Error(said.error);
        if (said.words) text = await readFile(join(folder, 'text.txt'), 'utf8');
        pictures.push(...said.drawn);
        if (said.read < said.pages) notes.push(said.pages + '쪽 가운데 ' + said.read + '쪽까지 읽습니다.');
        if (!said.words && said.pages > said.drawn.length) notes.push('글자가 없는 PDF라 앞 ' + said.drawn.length + '쪽을 그림으로 봅니다.');
        break;
      }
      case 'zip': case 'gz': case 'tar': case 'ole': case 'sqlite': {
        if (size > MOST_OPEN) throw new Error('너무 커서 내용을 읽지 않았습니다. 80MB까지 읽습니다.');
        // Someone else's packet is opened in a process of its own. It may take too long or too much, and only that one ends.
        const done = await runProcess([process.execPath, '--max-old-space-size=1024', ...process.execArgv.filter((flag, i, all) => /^--(?:import|loader|experimental|disable-warning)/.test(flag) || all[i - 1] === '--import'), fileURLToPath(new URL('./file-reader.ts', import.meta.url)), path, folder, kind, name], { cwd: dirname(fileURLToPath(import.meta.url)), timeoutMs: LIMIT / 2 });
        const said = await readFile(join(folder, 'opened.json'), 'utf8').then((text) => JSON.parse(text) as Opened, () => undefined);
        // Stopped for taking too long or too much is about the file. Anything else is about this computer, and may pass.
        if (!said) throw done.started && done.code === null ? new Error('내용이 너무 복잡해서 읽지 못했습니다.') : new Later('파일을 읽지 못했습니다. 다시 넣어 주세요.');
        if (said.old) { const doc = await run(['/usr/bin/textutil', '-convert', 'txt', '-format', 'doc', '-stdout', path]); if (doc.code === 0 && doc.stdout.trim() && /\.doc$/i.test(name)) text = doc.stdout; else throw new Error('예전 오피스 형식입니다. xlsx나 pptx로 다시 저장해 주세요.'); break; }
        if (said.error) throw new Error(said.error);
        if (said.text) text = await readFile(join(folder, 'text.txt'), 'utf8');
        if (said.note) notes.push(said.note);
        for (const [i, one] of said.media.entries()) try { await small(join(folder, one), 'p' + (i + 1) + '.jpg'); } catch { /* The words are still there. */ }
        break;
      }
      case 'rtf': { const done = await run(['/usr/bin/textutil', '-convert', 'txt', '-format', 'rtf', '-stdout', path]); text = done.code === 0 ? done.stdout : undefined; break; }
      case 'bplist': { const done = await run(['/usr/bin/plutil', '-convert', 'xml1', '-o', '-', path]); text = done.code === 0 ? done.stdout : undefined; break; }
      case 'mp4': case 'mov': case 'm4v': case 'webm': case 'mkv': case 'avi': {
        const ffmpeg = tool('ffmpeg'), probe = tool('ffprobe');
        if (!ffmpeg || !probe) throw new Later('영상을 보려면 이 컴퓨터에 ffmpeg가 필요합니다.');
        const seconds = Number((await run([probe, '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path])).stdout) || 0;
        for (let i = 0; i < MOST_FRAMES; i++) { await run([ffmpeg, '-v', 'error', '-nostdin', '-ss', String(seconds * (i + .5) / MOST_FRAMES), '-protocol_whitelist', 'file,pipe', '-i', path, '-frames:v', '1', '-vf', "scale='min(1280,iw)':-2", '-q:v', '4', '-y', join(folder, 'p' + (i + 1) + '.jpg')]); if (existsSync(join(folder, 'p' + (i + 1) + '.jpg'))) pictures.push('p' + (i + 1) + '.jpg'); }
        if (!pictures.length) throw new Error('영상을 열지 못했습니다.');
        notes.push(Math.round(seconds) + '초 영상에서 고르게 뽑은 장면 ' + pictures.length + '장을 봅니다. 소리는 읽지 못합니다.');
        break;
      }
      case 'mp3': case 'm4a': case 'wav': case 'aac': case 'flac': case 'ogg': throw new Error('소리는 읽지 못합니다. 받아 적은 글을 함께 넣어 주세요.');
      default: text = wordsOf(await bytes());
    }
    text = text?.replace(/\r\n?/g, '\n').replace(/\u0000/g, '');
    if (!text?.trim()) text = undefined;
    if (text && text.length > MOST_TEXT) { notes.push('글이 길어 앞 ' + (MOST_TEXT / 10_000) + '만 자만 읽습니다.'); text = text.slice(0, MOST_TEXT); }
    if (text) await writeFile(join(folder, 'text.txt'), text);
    if (!text && !pictures.length) throw new Error('모델이 읽을 수 있는 내용을 찾지 못했습니다.');
    return { reads: text ? pictures.length ? 'both' : 'text' : 'picture', pictures, text: !!text, ...(notes.length && { note: notes.join(' ') }) };
  }
}
async function head(path: string) { const { open } = await import('node:fs/promises'), file = await open(path); try { const { buffer, bytesRead } = await file.read(Buffer.alloc(600), 0, 600, 0); return buffer.subarray(0, bytesRead); } finally { await file.close(); } }
