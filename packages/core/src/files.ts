import type { AppLocale } from './locale.ts';
import { tr } from './messages.ts';

/*
 * Files that people put on a board and steps hand to one another. The bytes stay with the server under the hash of what
 * they say; a node only keeps this card. So a copied node, an undone delete and an old run all still find their file.
 */
export const FILE_READS = ['text', 'picture', 'both', 'none'] as const;
export interface FileRef {
  /** SHA-256 of the content. */
  id: string; name: string; type: string; size: number;
  /** What a model gets of it. none: it can be passed on, but not read. */
  reads: typeof FILE_READS[number];
  /** What was left out, or why it cannot be read. */
  note?: string;
}
/** A file as a step gets it, with what could be read from it. */
export interface StepFile extends Omit<FileRef, 'id'> { id?: string; /** The step it comes from. */ from: string; path: string; /** The step before this one, or this one, brings it. */ near?: boolean; text?: string; /** The words as a file, where they are too many to tell. */ textPath?: string; pictures?: string[] }

export const MOST_NODE_FILES = 20, MOST_FILE_BYTES = 200 * 1024 * 1024;

const rec = (value: unknown) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {}) as Record<string, unknown>;
export const fileName = (value: unknown) => (typeof value === 'string' ? value : '').normalize('NFC').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069/\\]+/g, ' ').trim().slice(-120) || '파일';
export function fileRef(value: unknown): FileRef | undefined {
  const { id, name, type, size, reads, note } = rec(value), read = FILE_READS.find((one) => one === reads);
  if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id) || !read || typeof size !== 'number' || !Number.isFinite(size) || size < 0) return;
  return { id, name: fileName(name), type: typeof type === 'string' ? type.slice(0, 100) : '', size, reads: read, ...(typeof note === 'string' && note.trim() && { note: note.trim().slice(0, 300) }) };
}
/** undefined when anything in it is not a file. */
export function checkedFiles(value: unknown): FileRef[] | undefined {
  if (!Array.isArray(value) || value.length > MOST_NODE_FILES) return;
  const files = value.map(fileRef);
  return files.every((file) => file) ? files as FileRef[] : undefined;
}
export const filesIn = (output: unknown): FileRef[] => { const { files } = rec(output); return Array.isArray(files) ? files.flatMap((file) => fileRef(file) ?? []) : []; };
export const isPictureFile = (file: Pick<FileRef, 'reads' | 'type'>) => (file.reads === 'picture' || file.reads === 'both') && file.type.startsWith('image/');
export const sizeText = (bytes: number) => bytes < 1024 ? bytes + 'B' : bytes < 1024 ** 2 ? Math.round(bytes / 1024) + 'KB' : (bytes / 1024 ** 2).toFixed(bytes < 10 * 1024 ** 2 ? 1 : 0) + 'MB';

const noteFormats = [
  [/^(\d+)쪽 가운데 (\d+)쪽까지 읽습니다\./, '{0}쪽 가운데 {1}쪽까지 읽습니다.'],
  [/^글자가 없는 PDF라 앞 (\d+)쪽을 그림으로 봅니다\./, '글자가 없는 PDF라 앞 {0}쪽을 그림으로 봅니다.'],
  [/^(\d+)초 영상에서 고르게 뽑은 장면 (\d+)장을 봅니다\. 소리는 읽지 못합니다\./, '{0}초 영상에서 고르게 뽑은 장면 {1}장을 봅니다. 소리는 읽지 못합니다.'],
  [/^안에 든 파일 (\d+)개는 너무 크거나 열 수 없어 빼고 읽습니다\./, '안에 든 파일 {0}개는 너무 크거나 열 수 없어 빼고 읽습니다.'],
  [/^안에 든 글이 많아 앞부분만 읽습니다\./, '안에 든 글이 많아 앞부분만 읽습니다.'],
  [/^글이 길어 앞 ([\d.]+)만 자만 읽습니다\./, '글이 길어 앞 {0}자만 읽습니다.'],
  [/^첫 화면 미리 보기만 봅니다\. 전부 읽히려면 PDF나 오피스 형식으로 내보내 주세요\./, '첫 화면 미리 보기만 봅니다. 전부 읽히려면 PDF나 오피스 형식으로 내보내 주세요.'],
] as const;

// A digest is shared by all readers. Translate its notice only when reading it, never in the cache or a FileRef.
export function fileReadNote(locale: AppLocale, note: string | undefined): string | undefined {
  if (!note || locale === 'ko') return note;
  const fixed = tr(locale, note);
  if (fixed !== note) return fixed;
  const translated: string[] = [];
  let rest = note;
  while (rest) {
    const format = noteFormats.find(([pattern]) => pattern.test(rest));
    const match = format?.[0].exec(rest);
    if (!format || !match) return note;
    const [whole, ...values] = match;
    const source = format[1];
    const args = source === '글이 길어 앞 {0}자만 읽습니다.' ? [Number(values[0]) * 10_000] : values;
    translated.push(tr(locale, source, ...args));
    rest = rest.slice(whole.length);
    if (rest && !rest.startsWith(' ')) return note;
    rest = rest.trimStart();
  }
  return translated.join(' ');
}
