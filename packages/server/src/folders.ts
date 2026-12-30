import { execFile } from 'node:child_process';
import { createReadStream, realpathSync, statSync } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, sep } from 'node:path';
import { promisify } from 'node:util';
import { tr, type FileRef } from '@aflow/core';
import { requestLocale } from './language.ts';
import { ApiError } from './errors.ts';
import type { FileStore } from './files.ts';

/** What programs leave behind while they are still writing, and what a person does not see in the folder. */
const unfinished = /^(?:\.|~\$)|\.(?:part|partial|crdownload|download|tmp|temp|swp|icloud)$|~$/i;

/** sig: what tells a file from another under its name. */
export interface Seen { name: string; sig: string }
/** ref: the copy that was made, or why there is none. sig: how the file was after that. Undefined when it was gone. */
export interface TakenFile { name: string; path: string; ref: FileRef | string; sig?: string }

/** The folder itself, without a link in between. Undefined when there is none. */
export function realFolder(path: string): string | undefined {
  if (!isAbsolute(path)) return;
  try { const real = realpathSync.native(path); return statSync(real).isDirectory() ? real : undefined; } catch { return; }
}
/** A folder that a project can be: neither the whole disk nor all of a person's things. */
export function projectFolder(path: string): string | undefined {
  const real = realFolder(path);
  return real === undefined || real === sep || real === homedir() ? undefined : real;
}

let choosing = false;
/** Lets the person at this Mac pick one. Null when they pick none. */
export async function pickFolder(signal?: AbortSignal): Promise<string | null> {
  if (process.platform !== 'darwin') throw new ApiError(400, 'Mac에서만 폴더 선택을 지원합니다.');
  if (choosing) throw new ApiError(409, '열린 폴더 선택 창을 확인하세요.');
  choosing = true;
  try {
    const script = 'try\nreturn POSIX path of (choose folder with prompt ' + JSON.stringify(tr(requestLocale(), 'Anthill에 연결할 프로젝트 폴더 선택')) + ')\non error number -128\nreturn ""\nend try';
    const { stdout } = await promisify(execFile)('/usr/bin/osascript', ['-e', script], { timeout: 120_000, signal });
    return stdout.replace(/\n$/, '').replace(/\/$/, '') || null;
  } catch { throw new ApiError(400, '폴더 선택 창을 열지 못했습니다. 잠시 후 다시 시도하세요.'); }
  finally { choosing = false; }
}

async function sigOf(path: string): Promise<string | undefined> {
  const file = await lstat(path).catch(() => undefined);
  return file && file.size + ':' + Math.round(file.mtimeMs);
}

/** Every file a person would see in the folder. Undefined when the folder cannot be read. */
export async function readFolder(folder: string): Promise<Seen[] | undefined> {
  try {
    const names = (await readdir(folder, { withFileTypes: true })).filter((one) => one.isFile() && !unfinished.test(one.name)).map(({ name }) => name).sort();
    return (await Promise.all(names.map(async (name) => { const sig = await sigOf(join(folder, name)); return sig ? [{ name, sig }] : []; }))).flat();
  } catch { return; }
}

/** Copies files from a folder. Somebody may write to one meanwhile, so all are looked at once more in the end. */
export async function takeFiles(files: FileStore, folder: string, names: string[]): Promise<TakenFile[]> {
  const copies: { name: string; path: string; ref: FileRef | string }[] = [];
  for (const name of names) {
    const path = join(folder, name);
    const ref = await files.take(createReadStream(path), name).catch((error: unknown) => name + ' (' + (error instanceof ApiError ? error.message : '읽지 못했습니다.') + ')');
    copies.push({ name, path, ref });
  }
  return Promise.all(copies.map(async (copy) => ({ ...copy, sig: await sigOf(copy.path) })));
}
