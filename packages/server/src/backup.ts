import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, lstatSync } from 'node:fs';
import { chmod, copyFile, mkdir, mkdtemp, readdir, rename, rm, rmdir, utimes } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { restoredConfirm } from './confirm-store.ts';
import { DatabaseSync } from 'node:sqlite';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { nextAt, tr, type AppLocale } from '@aflow/core';
import { AutomationStore } from './automation-store.ts';
import { ApiError } from './errors.ts';

const DB = 'aflow.db', dayName = /^\d{4}-\d{2}-\d{2}$/;
const original = /^[a-f0-9]{64}$/;
const picture = /\.(?:png|jpe?g|webp|gif|avif|mp4)$/i;
const hour = 60 * 60_000, requestTime = 10 * 60_000;
type Asset = { path: string; size: number };
type Snapshot = { path: string; boards: number };

export async function boardsCopy(db: { copyTo(path: string): void }, dir: string): Promise<{ path: string; done(): Promise<void> }> {
  const temp = await mkdtemp(join(dir, '.boards-')), path = join(temp, DB);
  const done = () => rm(temp, { recursive: true, force: true });
  try { db.copyTo(path); return { path, done }; }
  catch (error) { await done(); throw error; }
}

function partsOf(path: string): string[] | undefined {
  const parts = path.split('/');
  if (parts.some((one) => !one || one.startsWith('.') || /[\\:\x00-\x1f\x7f]/.test(one))) return;
  const [kind, name] = parts;
  if (kind === 'files' && parts.length === 2 && original.test(name)) return parts;
  if (kind === 'images' && parts.length >= 2 && picture.test(parts.at(-1)!)) return parts;
}

function entry(path: string) { return lstatSync(path, { throwIfNoEntry: false }); }

/** Only files we would advertise, even when the caller names one directly. */
export function backupPath(dataDir: string, path: string): string | undefined {
  const parts = partsOf(path);
  if (!parts || !entry(dataDir)?.isDirectory()) return;
  let at = dataDir;
  for (const [i, part] of parts.entries()) {
    at = join(at, part);
    const found = entry(at);
    if (!(i === parts.length - 1 ? found?.isFile() : found?.isDirectory())) return;
  }
  return at;
}

export async function backupList(dataDir: string): Promise<Asset[]> {
  if (!entry(dataDir)?.isDirectory()) return [];
  const files: Asset[] = [];
  const walk = async (path: string, nested: boolean) => {
    const at = join(dataDir, path);
    if (!entry(at)?.isDirectory()) return;
    for (const name of await readdir(at).catch((error) => { if (error.code === 'ENOENT') return []; throw error; })) {
      if (name.startsWith('.')) continue;
      const next = path + '/' + name, found = entry(join(dataDir, next));
      if (nested && found?.isDirectory()) await walk(next, true);
      else if (found?.isFile() && partsOf(next)) files.push({ path: next, size: found.size });
    }
  };
  await walk('files', false);
  await walk('images', true);
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

/** What a Mac fetches for its daily copy. False when it asked for something else. */
export const backupFrom = (db: { copyTo(path: string): void }, dataDir: string) => async (path: string, query: URLSearchParams, response: ServerResponse): Promise<boolean> => {
  const send = async (from: string) => {
    response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': lstatSync(from).size, 'Cache-Control': 'no-store' });
    await pipeline(createReadStream(from), response);
  };
  if (path === '/machine/backup') {
    const copy = await boardsCopy(db, dataDir);
    try { await send(copy.path); } finally { await copy.done(); }
  } else if (path === '/machine/backup/files') {
    response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify(await backupList(dataDir)));
  } else if (path === '/machine/backup/file') {
    const file = backupPath(dataDir, query.get('path') ?? '');
    if (!file) throw new ApiError(404, '파일을 찾을 수 없습니다.');
    await send(file);
  } else return false;
  return true;
};

function boards(path: string, check = false, locale: AppLocale = 'ko'): number {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    if (check && db.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok') throw new Error(tr(locale, '보드 백업의 무결성을 확인하지 못했습니다.'));
    return Number(db.prepare('SELECT count(*) AS n FROM flows').get()!.n);
  } finally { db.close(); }
}

async function folder(path: string, recursive = false, locale: AppLocale = 'ko') {
  await mkdir(path, { mode: 0o700, recursive }).catch((error) => { if (error.code !== 'EEXIST') throw error; });
  if (!entry(path)?.isDirectory()) throw new Error(tr(locale, '백업 폴더 경로를 확인하세요.'));
}

function dateName(now: number) {
  const date = new Date(now);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((n, i) => String(n).padStart(i ? 2 : 4, '0')).join('-');
}

export class DailyBackup {
  private readonly dir: string;
  private readonly now: () => number;
  private readonly keep: number;
  private readonly stop = new AbortController();
  private timer?: ReturnType<typeof setInterval>;
  private going?: Promise<Snapshot | undefined>;
  private result: { last?: string; boards?: number; problem?: string } = {};

  constructor(private readonly options: { dir: string; get: (path: string, signal: AbortSignal) => Promise<Response>; now?: () => number; keep?: number; log?: (line: string) => void }) {
    this.dir = resolve(options.dir);
    this.now = options.now ?? Date.now;
    this.keep = Math.max(1, Math.floor(options.keep ?? 14));
  }

  start(): void {
    if (this.timer || this.stop.signal.aborted) return;
    void this.run();
    this.timer = setInterval(() => { void this.run(); }, 60_000);
    this.timer.unref();
  }

  state(): { last?: string; boards?: number; problem?: string } { return { ...this.result }; }

  run(): Promise<Snapshot | undefined> {
    if (this.stop.signal.aborted) return Promise.resolve(undefined);
    return this.going ??= this.take().catch((error: unknown) => {
      if (!this.stop.signal.aborted) this.problem(error instanceof Error ? error.message : String(error));
      return undefined;
    }).finally(() => { this.going = undefined; });
  }

  async close(): Promise<void> {
    clearInterval(this.timer);
    this.stop.abort();
    await this.going;
  }

  private problem(line: string) {
    this.result.problem = line;
    this.options.log?.(line);
  }

  private async take(): Promise<Snapshot | undefined> {
    await folder(this.dir, true);
    const previous: (Snapshot & { at: number })[] = [];
    let lastGood: number | undefined, lastDrop = false;
    for (const day of (await readdir(this.dir)).sort()) {
      if (!dayName.test(day) || !entry(join(this.dir, day))?.isDirectory()) continue;
      const path = join(this.dir, day, DB), found = entry(path);
      if (!found?.isFile()) continue;
      let count: number;
      try { count = boards(path); } catch { continue; }
      previous.push({ path, boards: count, at: found.mtimeMs });
      lastDrop = lastGood !== undefined && count < lastGood / 2;
      if (!lastDrop) lastGood = count;
    }
    const latest = previous.at(-1), now = this.now(), day = dateName(now), dir = join(this.dir, day), path = join(dir, DB);
    const warning = '보드 수가 이전 백업의 절반 미만으로 줄었습니다. 이전 백업을 보관합니다.';
    if (latest) {
      this.result.last = new Date(latest.at).toISOString();
      this.result.boards = latest.boards;
      if (lastDrop) this.result.problem ??= warning;
      // Keep a day's first good copy even if the clock or time zone changes.
      if (now - latest.at <= 20 * hour || previous.some((copy) => copy.path === path)) return;
    }
    const temp = await mkdtemp(join(this.dir, '.backup-')), draft = join(temp, DB);
    try {
      await this.download('/backup', draft);
      const count = boards(draft, true);
      const response = await this.get('/backup/files', this.signal());
      const list: unknown = await response.json();
      if (!Array.isArray(list)) throw new Error('백업 파일 목록을 읽을 수 없습니다.');
      for (const item of list) {
        const parts = item && typeof item.path === 'string' ? partsOf(item.path) : undefined;
        if (!parts || !Number.isSafeInteger(item.size) || item.size < 0) throw new Error('백업 파일 목록에 잘못된 항목이 있습니다.');
        let at = this.dir;
        for (const part of parts.slice(0, -1)) { at = join(at, part); await folder(at); }
        const asset = join(at, parts.at(-1)!), found = entry(asset);
        if (found?.isFile()) continue;
        if (found) throw new Error('백업 파일 경로를 확인하세요.');
        const part = join(at, '.backup-' + randomUUID());
        try {
          await this.download('/backup/file?path=' + encodeURIComponent(item.path), part, item);
          this.stop.signal.throwIfAborted();
          await rename(part, asset);
        } finally { await rm(part, { force: true }); }
      }
      const date = new Date(now);
      await utimes(draft, date, date);
      await folder(dir);
      this.stop.signal.throwIfAborted();
      await rename(draft, path);
      this.result = { last: date.toISOString(), boards: count };
      if (lastGood !== undefined && count < lastGood / 2) this.problem(warning);
      else await this.prune(previous).catch(() => this.problem('새 백업을 저장했습니다. 오래된 백업 일부를 정리하지 못했습니다.'));
      return { path, boards: count };
    } finally { await rm(temp, { recursive: true, force: true }); }
  }

  private async prune(previous: Snapshot[]) {
    for (const old of previous.slice(0, Math.max(0, previous.length + 1 - this.keep))) {
      await rm(old.path, { force: true });
      await rmdir(dirname(old.path)).catch((error) => { if (error.code !== 'ENOTEMPTY' && error.code !== 'ENOENT') throw error; });
    }
  }

  private signal() { return AbortSignal.any([this.stop.signal, AbortSignal.timeout(requestTime)]); }

  private async get(path: string, signal: AbortSignal) {
    const response = await this.options.get(path, signal);
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(tr('ko', '백업 서버가 HTTP {0} 응답을 보냈습니다.', response.status));
    }
    return response;
  }

  private async download(path: string, to: string, asset?: Asset) {
    const signal = this.signal();
    const response = await this.get(path, signal);
    if (!response.body) throw new Error('백업 서버가 파일을 보내지 않았습니다.');
    const hash = asset?.path.startsWith('files/') ? createHash('sha256') : undefined;
    let size = 0;
    await pipeline(response.body, new Transform({
      transform(chunk: Buffer, _, done) {
        size += chunk.length;
        if (asset && size > asset.size) return done(new Error('백업 파일 크기가 목록과 다릅니다.'));
        hash?.update(chunk);
        done(null, chunk);
      },
    }), createWriteStream(to, { flags: 'wx', mode: 0o600 }), { signal });
    if (asset && size !== asset.size) throw new Error('백업 파일 크기가 목록과 다릅니다.');
    if (hash && hash.digest('hex') !== asset!.path.slice('files/'.length)) throw new Error('백업 원본 파일의 SHA-256이 이름과 다릅니다.');
  }
}

/** What was done after the copy was made is not known in it. So nothing that was due before now is done, as it may have been already. */
function fromNow(db: DatabaseSync) {
  const rows = new AutomationStore(db), at = Date.now(), ts = new Date(at).toISOString();
  for (const row of rows.all()) {
    const { trigger, zone } = row, next = trigger.kind === 'time' ? nextAt(trigger.schedule, at, zone) : undefined;
    if (!row.enabled) continue;
    if (trigger.kind === 'board') for (const name of rows.finished(row.id, trigger.flow_id)) rows.saveFile(row.id, { name, sig: '', state: 'seen', at });
    rows.save({ ...row, armed_at: ts, next_at: next === undefined ? null : new Date(next).toISOString(), enabled: trigger.kind === 'board' || next !== undefined,
      ...(trigger.kind === 'folder' && { problem: '백업에서 되살리면서 껐습니다. 폴더를 확인한 뒤 다시 켜 주세요.' }) });
  }
}

export async function restoreBackup(from: string, dest: string, keep: boolean, locale: AppLocale = 'ko'): Promise<number> {
  const source = join(from, DB), exists = entry(dest);
  if (!dayName.test(from.split('/').at(-1)!) || !entry(from)?.isDirectory() || !entry(source)?.isFile()) throw new Error(tr(locale, '백업의 날짜 폴더를 지정하세요.'));
  if (exists && (!exists.isDirectory() || (await readdir(dest)).length)) throw new Error(tr(locale, '새 자료 폴더는 비어 있거나 없어야 합니다.'));
  // Publish the complete restore in one move. A second process cannot replace a directory that has become occupied.
  await mkdir(dirname(dest), { recursive: true, mode: 0o700 });
  const temp = await mkdtemp(join(dirname(dest), '.restore-'));
  try {
    const path = join(temp, DB);
    await copyFile(source, path);
    await chmod(path, 0o600);
    const count = boards(path, true, locale), db = new DatabaseSync(path);
    try {
      db.exec('BEGIN IMMEDIATE');
      const has = (name: string) => db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?").get(name);
      restoredConfirm(db);
      if (has('automations')) keep ? fromNow(db) : db.exec("UPDATE automations SET json = json_set(json, '$.enabled', json('false'))");
      // The key that goes with these devices is not in a backup.
      for (const gone of ['push_waiting', 'push_devices']) if (has(gone)) db.exec('DELETE FROM ' + gone);
      if (has('runs')) {
        // A remote Mac can still have news for an old run after a server is restored.
        if (has('runs_away')) db.exec("UPDATE runs_away SET over = 1, order_json = '{}' WHERE run_id IN (SELECT id FROM runs WHERE status IN ('running', 'waiting'))");
        db.exec("UPDATE runs SET status = 'cancelled' WHERE status IN ('running', 'waiting')");
      }
      db.exec('COMMIT');
    } finally { db.close(); }
    const root = dirname(from);
    for (const top of ['files', 'images']) await folder(join(temp, top), false, locale);
    for (const asset of await backupList(root)) {
      const file = backupPath(root, asset.path);
      if (!file) throw new Error(tr(locale, '백업 파일을 찾을 수 없습니다.'));
      const to = join(temp, asset.path);
      await folder(dirname(to), true, locale);
      await copyFile(file, to);
      await chmod(to, 0o600);
    }
    await rename(temp, dest);
    return count;
  } finally { await rm(temp, { recursive: true, force: true }); }
}
