import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { constants, mkdirSync, watch } from 'node:fs';
import type { FSWatcher, Stats } from 'node:fs';
import { lstat, open, readdir } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { programHomes } from './homes.ts';
import { basename, isAbsolute, resolve, sep } from 'node:path';
import { readSessionObservations } from './project-rules.ts';
import { SessionTitles, sessionTime, type SessionFields, type SessionFile } from './session-titles.ts';

export type ActivityRow = {
  id: string;
  harness: 'codex' | 'claude';
  status: string;
  event: string;
  at: string;
  count: number;
  trail?: { event: string; at: string }[];
  parentId?: string;
} & SessionFields;

type Harness = ActivityRow['harness'];
type Log = { path: string; harness: Harness };
type Saved = { scope: string; offset: number; owner?: string; rows: Record<string, ActivityRow>; pendingStart?: string };
type Position = { offset: number; read: number };
type Cursor = Saved & Position & { claudeHistory?: Position & { end: number }; checkedHeader?: boolean };
type Project = { path: string; key: string };
type Entry = { status: string; event: string };
type RowMetadata = SessionFields & { parentId?: string };
type LogRecord = {
  type?: unknown;
  timestamp?: unknown;
  cwd?: unknown;
  payload?: { type?: string; cwd?: unknown; name?: unknown; id?: unknown; timestamp?: unknown };
  message?: { content?: unknown; stop_reason?: unknown };
  sessionId?: unknown;
  customTitle?: unknown;
  aiTitle?: unknown;
};

function blockType(block: unknown, type: string): block is { type: string; name?: unknown } {
  return !!block && typeof block === 'object' && 'type' in block && block.type === type;
}

const CHUNK = 128 * 1024;
const DISCOVERY_INTERVAL = 30_000;
const BACKFILL_INTERVAL = 500;
const METADATA_BACKFILL_INTERVAL = 100;
const MAX_LINE = 4 * 1024 * 1024;
const TRAIL_LIMIT = 12;
const READ_ONLY = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0);

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

async function entries(path: string) {
  return readdir(path, { withFileTypes: true }).catch(() => []);
}

function fileStamp(stat: Stats): string {
  return `${stat.dev}:${stat.ino}:${stat.birthtimeMs}:${stat.size}:${stat.mtimeMs}`;
}

function fileId(log: Log, stat: Stats): string {
  return hash(`${log.harness}:${stat.dev}:${stat.ino}:${stat.birthtimeMs}`);
}

async function firstLine(file: FileHandle, size: number): Promise<Buffer | undefined> {
  const limit = Math.min(size, MAX_LINE + 1);
  const parts: Buffer[] = [];
  for (let offset = 0; offset < limit;) {
    const buffer = Buffer.allocUnsafe(Math.min(CHUNK, limit - offset));
    const { bytesRead } = await file.read(buffer, 0, buffer.length, offset);
    if (!bytesRead) return;
    const chunk = buffer.subarray(0, bytesRead);
    const newline = chunk.indexOf(10);
    if (newline !== -1) {
      const last = chunk.subarray(0, newline);
      return parts.length ? Buffer.concat([...parts, last]) : last;
    }
    parts.push(chunk);
    offset += bytesRead;
  }
}

const toolKinds: Record<string, string> = {
  bash: 'shell', exec: 'shell', exec_command: 'shell', write_stdin: 'shell', powershell: 'shell',
  read: 'read', edit: 'edit', write: 'write', apply_patch: 'edit', multiedit: 'edit',
  glob: 'search', grep: 'search', websearch: 'search', webfetch: 'fetch',
  web_search: 'search', agent: 'agent', task: 'agent', spawn_agent: 'agent',
  js: 'javascript', skill: 'skill',
};

function tool(name: unknown): Entry {
  const key = typeof name === 'string' ? name.toLowerCase() : '';
  const event = Object.hasOwn(toolKinds, key) ? toolKinds[key] : key.startsWith('mcp__') ? 'mcp' : 'tool';
  return { status: 'active', event };
}

function codexEvent(record: LogRecord): Entry[] {
  const payload = record.payload;
  if (record.type === 'event_msg') {
    switch (payload?.type) {
      case 'task_started': case 'turn_started': return [{ status: 'active', event: 'start' }];
      case 'user_message': return [{ status: 'active', event: 'user' }];
      case 'task_complete': case 'turn_completed': return [{ status: 'completed', event: 'complete' }];
      case 'turn_aborted': case 'task_aborted': return [{ status: 'aborted', event: 'abort' }];
    }
  }
  if (record.type === 'response_item' && ['function_call', 'custom_tool_call', 'web_search_call'].includes(payload?.type ?? '') && payload) {
    return [tool(payload.type === 'web_search_call' ? 'web_search' : payload.name)];
  }
  return [];
}

function claudeEvent(record: LogRecord): Entry[] {
  if (record.type === 'user') {
    const blocks = record.message?.content;
    if (Array.isArray(blocks) && blocks.some(block => blockType(block, 'tool_result'))) return [];
    return [{ status: 'active', event: 'user' }];
  }
  if (record.type !== 'assistant') return [];
  const message = record.message;
  const calls = Array.isArray(message?.content)
    ? message.content.flatMap(block => blockType(block, 'tool_use') ? [tool(block.name)] : [])
    : [];
  if (calls.length) return calls;
  if (message?.stop_reason === 'end_turn' || message?.stop_reason === 'stop_sequence') {
    return [{ status: 'completed', event: 'complete' }];
  }
  return [{ status: 'active', event: 'assistant' }];
}

export class Activity {
  private readonly homes: ReturnType<typeof programHomes>;
  private cache?: DatabaseSync;
  private readonly saved = new Map<string, Saved>();
  private readonly cursors = new Map<string, Cursor>();
  private projects: Project[] = [];
  private scope = '';
  private generation = 0;
  private readonly backlog = new Map<string, Log>();
  private rescanAt = 0;
  private backfillAt = 0;
  private scanning = false;
  private readonly caughtUp = new Map<string, string>();
  private readonly watches = new Map<string, FSWatcher>();
  private readonly pending = new Map<string, Log>();
  private timer?: NodeJS.Timeout;
  private timerAt = Infinity;
  private running = false;
  private closed = false;
  private readonly dirty = new Set<string>();
  private readonly sessionTitles: SessionTitles;
  private readonly sessionFiles = new Map<string, SessionFile>();
  private readonly sessionPaths = new Map<string, string>();
  private readonly claudeDirectories = new Set<string>();
  private rowMetadata = new Map<string, { owner: string; fields: RowMetadata }>();
  private metadataAt = 0;
  private stateMetadataAt = Infinity;
  private metadataBackfillAt = 0;
  private readonly metadataBacklog = new Map<string, Log>();
  private metadataDirty = false;

  constructor(private readonly dataDir: string, private readonly onChange: (project: string) => void, home?: string) {
    this.homes=programHomes(home);
    this.sessionTitles = new SessionTitles(this.homes.codex);
  }

  private openCache(){
    if(this.cache) return;
    try {
      mkdirSync(this.dataDir,{recursive:true});
      this.cache=new DatabaseSync(resolve(this.dataDir,'activity-v1.db'));
      this.cache.exec('CREATE TABLE IF NOT EXISTS checkpoints (id TEXT PRIMARY KEY, value TEXT NOT NULL)');
      for(const row of this.cache.prepare('SELECT id,value FROM checkpoints').all())
        this.saved.set(String(row.id), JSON.parse(String(row.value)));
    } catch {
      this.cache?.close();
      this.cache=undefined;
    }
  }

  configure(projects: string[]): void {
    if (this.closed) return;
    const paths = [...new Set(projects.filter(isAbsolute).map(path => resolve(path)))].sort();
    const scope = hash(JSON.stringify(paths));
    if (scope === this.scope) return;
    if (paths.length) this.openCache();
    this.projects = paths.map(path => ({ path, key: hash(path) })).sort((a, b) => b.path.length - a.path.length);
    this.scope = scope;
    this.generation++;
    this.stopWatching();
    this.cancelTimer();
    this.backlog.clear();
    this.caughtUp.clear();
    this.rescanAt = 0;
    this.backfillAt = 0;
    this.pending.clear();
    this.cursors.clear();
    this.sessionFiles.clear();
    this.sessionPaths.clear();
    this.claudeDirectories.clear();
    this.rowMetadata.clear();
    this.metadataAt = 0;
    this.stateMetadataAt = Infinity;
    this.metadataBackfillAt = 0;
    this.metadataBacklog.clear();
    this.metadataDirty = false;
    this.schedule(0);
  }

  list(project: string): ActivityRow[] {
    if (!isAbsolute(project)) return [];
    const configured = this.projects.find(item => item.path === resolve(project));
    if (!configured) return [];
    return [...this.saved.values()]
      .filter(state => state.scope === this.scope && Object.hasOwn(state.rows, configured.key))
      .map(state => {
        const row = state.rows[configured.key];
        return {
          ...row, ...this.rowMetadata.get(row.id)?.fields,
          ...(row.trail ? { trail: row.trail.map(item => ({ ...item })) } : {}),
        };
      })
      .sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
  }

  async observe(project: string, harness: Harness, rowId: string) {
    const configured = this.projects.find(item => item.path === project);
    if (!configured) return;
    for (const [id, state] of this.saved) {
      const row = state.scope === this.scope ? state.rows[configured.key] : undefined;
      if (row?.id !== rowId || row.harness !== harness) continue;
      const log = this.sessionFiles.get(id);
      if (!log || log.harness !== harness) {
        return { events: [], notes: ['선택한 활동과 일치하는 세션 로그 위치를 확인할 수 없습니다.'] };
      }
      const generation = this.generation;
      const result = await readSessionObservations(harness === 'codex' ? resolve(this.homes.codex, 'sessions') : resolve(this.homes.claude, 'projects'), log.path, harness,
        stat => fileId(log, stat) === id, cwd => this.match(cwd) === configured.key);
      if (!this.closed && generation === this.generation) return result;
      return;
    }
  }

  close(): void {
    this.closed = true;
    this.cancelTimer();
    this.stopWatching();
    this.pending.clear();
    this.backlog.clear();
    this.metadataBacklog.clear();
    this.persist();
    this.cache?.close();
    this.cache=undefined;
    this.cursors.clear();
  }

  private cancelTimer(): void {
    clearTimeout(this.timer);
    this.timerAt = Infinity;
  }

  private schedule(delay: number): void {
    const at = Date.now() + delay;
    if (this.closed || this.running || !this.projects.length || this.timerAt <= at) return;
    this.cancelTimer();
    this.timerAt = at;
    this.timer = setTimeout(() => {
      this.timerAt = Infinity;
      void this.poll();
    }, delay);
    this.timer.unref();
  }

  private stopWatching(): void {
    for (const watcher of this.watches.values()) watcher.close();
    this.watches.clear();
  }

  private watchDirectory(path: string, recursive: boolean, onFile: (name: string) => void): void {
    if (this.watches.has(path)) return;
    try {
      const watcher = watch(path, { recursive, persistent: false }, (_event, filename) => {
        if (filename && this.watches.get(path) === watcher) onFile(filename);
      });
      this.watches.set(path, watcher);
      watcher.on('error', () => {
        watcher.close();
        if (this.watches.get(path) === watcher) this.watches.delete(path);
      });
    } catch {
      // Periodic discovery also works when watch is unavailable.
    }
  }

  private queueLive(root: string, name: string, harness: Harness): void {
    const path = resolve(root, name);
    if (this.pending.size >= 512 && !this.pending.has(path)) return;
    this.pending.set(path, { path, harness });
    this.schedule(0);
  }

  private queueMetadata(): void {
    this.metadataAt = Math.min(this.metadataAt, Date.now() + 100);
    this.schedule(100);
  }

  private async discover(generation: number): Promise<void> {
    const current = () => !this.closed && generation === this.generation;
    const codex = resolve(this.homes.codex, 'sessions');
    const claude = resolve(this.homes.claude, 'projects');
    const slugs = this.projects.map(project => project.path.replace(/[^a-zA-Z0-9]/g, '-'));
    const matchingSlug = (name: string) => /^[^/\\]+$/.test(name) &&
      slugs.some(slug => name === slug || name.startsWith(slug + '-'));
    this.watchDirectory(this.homes.codex, false, name => {
      if (name === 'session_index.jsonl') this.queueMetadata();
      if (/^state_\d+\.sqlite(?:-wal)?$/.test(name)) {
        this.stateMetadataAt = Math.min(this.stateMetadataAt, Date.now() + 100);
        this.schedule(Math.max(this.stateMetadataAt, this.sessionTitles.nextStateRefreshAt) - Date.now());
      }
    });
    this.watchDirectory(codex, true, name => {
      if (/^\d{4}[/\\]\d{2}[/\\]\d{2}[/\\][^/\\]+\.jsonl$/.test(name)) this.queueLive(codex, name, 'codex');
    });
    this.watchDirectory(claude, false, name => {
      if (!matchingSlug(name) || this.watches.has(resolve(claude, name))) return;
      this.rescanAt = Math.min(this.rescanAt, Date.now() + 250);
      this.schedule(250);
    });
    const logs: Log[] = [];
    for (const directory of await entries(claude)) {
      if (!current()) return;
      if (!directory.isDirectory() || !matchingSlug(directory.name)) continue;
      const path = resolve(claude, directory.name);
      if (!this.claudeDirectories.has(path)) {
        this.claudeDirectories.add(path);
        this.queueMetadata();
      }
      this.watchDirectory(path, false, name => {
        if (/^[^/\\]+\.jsonl$/.test(name)) this.queueLive(path, name, 'claude');
        if (name === 'sessions-index.json') this.queueMetadata();
      });
      for (const file of await entries(path)) {
        if (file.isFile() && file.name.endsWith('.jsonl')) logs.push({ path: resolve(path, file.name), harness: 'claude' });
      }
    }
    for (const year of await entries(codex)) {
      if (!current()) return;
      if (!year.isDirectory() || !/^\d{4}$/.test(year.name)) continue;
      const yearPath = resolve(codex, year.name);
      for (const month of await entries(yearPath)) {
        if (!current()) return;
        if (!month.isDirectory() || !/^\d{2}$/.test(month.name)) continue;
        const monthPath = resolve(yearPath, month.name);
        for (const day of await entries(monthPath)) {
          if (!current()) return;
          if (!day.isDirectory() || !/^\d{2}$/.test(day.name)) continue;
          const dayPath = resolve(monthPath, day.name);
          for (const file of await entries(dayPath)) {
            if (file.isFile() && file.name.endsWith('.jsonl')) logs.push({ path: resolve(dayPath, file.name), harness: 'codex' });
          }
        }
      }
    }
    const dated: { log: Log; mtime: number; priority: number }[] = [];
    for (let index = 0; index < logs.length; index += 16) {
      if (!current()) return;
      const batch = await Promise.all(logs.slice(index, index + 16).map(async log => {
        const stat = await lstat(log.path).catch(() => undefined);
        if (!stat?.isFile() || this.caughtUp.get(log.path) === fileStamp(stat)) return;
        return { log, stat };
      }));
      if (!current()) return;
      for (const item of batch) {
        if (!item) continue;
        const { log, stat } = item;
        const id = fileId(log, stat);
        const cached = this.saved.get(id)?.scope === this.scope;
        // Existing linked rows can receive SQLite metadata without opening the rollout.
        if (cached) this.registerSession(log, id);
        const known = log.harness === 'claude' || this.match(this.sessionTitles.codexCwd(log.path));
        dated.push({ log, mtime: stat.mtimeMs, priority: cached ? 0 : known ? 1 : 2 });
      }
    }
    if (!current()) return;
    dated.sort((a, b) => a.priority - b.priority || b.mtime - a.mtime || b.log.path.localeCompare(a.log.path));
    this.backlog.clear();
    for (const { log } of dated) this.backlog.set(log.path, log);
    this.schedule(0);
  }

  private async poll(): Promise<void> {
    this.running = true;
    const generation = this.generation;
    const changed = new Set<string>();
    try {
      const now = Date.now();
      const stateDue = now >= Math.max(this.stateMetadataAt, this.sessionTitles.nextStateRefreshAt);
      if (stateDue || now >= this.metadataAt) {
        if (stateDue) this.stateMetadataAt = Infinity;
        if (now >= this.metadataAt) this.metadataAt = now + DISCOVERY_INTERVAL;
        const updated = await this.sessionTitles.refresh([...this.claudeDirectories]);
        if (this.closed || generation !== this.generation) return;
        this.metadataDirty ||= updated;
      }
      for (const log of [...this.pending.values()].slice(0, 8)) {
        this.pending.delete(log.path);
        const bytes = await this.tail(log, generation, changed);
        if (this.closed || generation !== this.generation) return;
        if (bytes >= CHUNK && !this.pending.has(log.path) && this.pending.size < 512) {
          this.pending.set(log.path, log);
        }
      }
      if (!this.scanning && Date.now() >= this.rescanAt) {
        this.scanning = true;
        this.rescanAt = Date.now() + DISCOVERY_INTERVAL;
        void this.discover(generation).finally(() => {
          this.scanning = false;
          this.schedule(generation === this.generation ? Math.max(0, this.rescanAt - Date.now()) : 0);
        });
      }
      if (this.backlog.size && Date.now() >= this.backfillAt) {
        this.backfillAt = Date.now() + BACKFILL_INTERVAL;
        let bytes = 0;
        let files = Math.min(8, this.backlog.size);
        for (const log of this.backlog.values()) {
          if (this.closed || generation !== this.generation) return;
          if (!files || bytes >= 3 * CHUNK) break;
          files--;
          this.backlog.delete(log.path);
          if (this.pending.has(log.path)) continue;
          const read = await this.tail(log, generation, changed);
          if (this.closed || generation !== this.generation) return;
          bytes += read;
          if (read >= CHUNK && !this.pending.has(log.path)) this.backlog.set(log.path, log);
        }
      }
      // Reserve one historical chunk even when every poll sees live edits.
      if (this.metadataBacklog.size && Date.now() >= this.metadataBackfillAt) {
        this.metadataBackfillAt = Date.now() + METADATA_BACKFILL_INTERVAL;
        for (const log of [...this.metadataBacklog.values()].slice(0, changed.size ? 1 : 2)) {
          this.metadataBacklog.delete(log.path);
          await this.tail(log, generation, changed, true);
          if (this.closed || generation !== this.generation) return;
        }
      }
    } finally {
      this.running = false;
      this.persist();
      const next = this.pending.size ? Date.now() + 100 : Math.min(
        this.scanning ? Infinity : this.rescanAt,
        this.backlog.size ? this.backfillAt : Infinity,
        this.metadataAt,
        Math.max(this.stateMetadataAt, this.sessionTitles.nextStateRefreshAt),
        this.metadataBacklog.size ? this.metadataBackfillAt : Infinity,
      );
      if (Number.isFinite(next)) this.schedule(Math.max(0, next - Date.now()));
      if (!this.closed && generation === this.generation) {
        if (this.metadataDirty || changed.size) this.updateMetadata(changed);
        for (const project of this.projects) {
          if (changed.has(project.key)) this.onChange(project.path);
        }
      }
    }
  }

  private updateMetadata(changed: Set<string>): void {
    this.metadataDirty = false;
    const next = new Map<string, { owner: string; fields: RowMetadata }>();
    const candidates: { id: string; owner: string; key?: string; metadata: ReturnType<SessionTitles['resolve']> }[] = [];
    const threads = new Map<string, { id?: string; rank: number }>();
    for (const [id, file] of this.sessionFiles) {
      const saved = this.saved.get(id);
      if (saved?.scope !== this.scope) continue;
      const metadata = this.sessionTitles.resolve(file);
      const owner = this.match(metadata.cwd);
      const row = owner ? saved.rows[owner] : undefined;
      if (!owner || !row) continue;
      const key = metadata.threadId ? owner + ':' + metadata.threadId : undefined;
      candidates.push({ id: row.id, owner, key, metadata });
      if (key) {
        const existing = threads.get(key);
        if (!existing || metadata.rank > existing.rank) threads.set(key, { id: row.id, rank: metadata.rank });
        else if (metadata.rank === existing.rank) existing.id = undefined;
      }
    }
    for (const { id, owner, key, metadata } of candidates) {
      if (key && threads.get(key)?.id !== id) continue;
      const fields: RowMetadata = metadata.fields;
      const parentId = metadata.parent && threads.get(owner + ':' + metadata.parent)?.id;
      if (parentId && parentId !== id) fields.parentId = parentId;
      next.set(id, { owner, fields });
    }
    for (const [id, { owner, fields }] of next) {
      if (JSON.stringify(fields) !== JSON.stringify(this.rowMetadata.get(id)?.fields ?? {})) changed.add(owner);
    }
    for (const [id, { owner, fields }] of this.rowMetadata) {
      if (!next.has(id) && Object.keys(fields).length) changed.add(owner);
    }
    this.rowMetadata = next;
  }

  private registerSession(log: Log, id: string): SessionFile {
    const previousId = this.sessionPaths.get(log.path);
    if (previousId && previousId !== id) this.sessionFiles.delete(previousId);
    const session = this.sessionFiles.get(id);
    if (session?.path === log.path) return session;
    if (session) this.sessionPaths.delete(session.path);
    const registered = { ...session, ...log };
    this.sessionFiles.set(id, registered);
    this.sessionPaths.set(log.path, id);
    this.metadataDirty = true;
    return registered;
  }

  private match(cwd: unknown): string | undefined {
    if (typeof cwd !== 'string' || !isAbsolute(cwd)) return;
    const path = resolve(cwd);
    return this.projects.find(project => path === project.path ||
      path.startsWith(project.path.endsWith(sep) ? project.path : project.path + sep))?.key;
  }

  private captureMetadata(record: LogRecord, file: SessionFile, offset: number, canSetCwd: boolean): void {
    if (file.harness === 'codex') {
      if (record.type !== 'session_meta') return;
      const { cwd, id, timestamp } = record.payload ?? {};
      if (typeof cwd === 'string' && isAbsolute(cwd)) file.cwd = cwd;
      if (typeof id === 'string') file.threadId = id;
      file.startedAt = sessionTime(timestamp) ?? sessionTime(record.timestamp);
      this.metadataDirty = true;
      return;
    }
    if (canSetCwd && !file.cwd && (record.type === 'user' || record.type === 'assistant') &&
      typeof record.cwd === 'string' && isAbsolute(record.cwd)) {
      file.cwd = record.cwd;
      this.metadataDirty = true;
    }
    if (record.sessionId !== undefined && record.sessionId !== basename(file.path, '.jsonl')) return;
    if (record.type === 'custom-title' && typeof record.customTitle === 'string' && offset > (file.customTitleAt ?? -1)) {
      file.customTitle = record.customTitle.trim() || undefined;
      file.customTitleAt = offset;
      this.metadataDirty = true;
    }
    if (record.type === 'ai-title' && typeof record.aiTitle === 'string' && offset > (file.aiTitleAt ?? -1)) {
      file.aiTitle = record.aiTitle.trim() || undefined;
      file.aiTitleAt = offset;
      this.metadataDirty = true;
    }
  }

  private consume(line: Buffer, cursor: Cursor, file: SessionFile, id: string, changed: Set<string>, offset: number, replay: boolean): void {
    const { harness } = file;
    if (replay && file.cwd && !line.includes('"custom-title"') && !line.includes('"ai-title"')) return;
    // An unlinked session may change folders on the next turn. Only inspect its context markers.
    if (harness==='codex' && !cursor.owner && !line.includes('"turn_context"') && !line.includes('"session_meta"') && !line.includes('"task_started"') && !line.includes('"turn_started"')) return;
    let record: LogRecord;
    try { record = JSON.parse(line.toString('utf8')); } catch { return; }
    if (!record || typeof record !== 'object') return;
    // A new record cannot establish the first cwd while older Claude records are still pending.
    this.captureMetadata(record, file, offset, replay || !cursor.claudeHistory);
    if (replay) return;
    if (harness==='codex' && record.type==='event_msg' && ['task_started','turn_started'].includes(record.payload?.type??'')) {
      // Codex writes task_started before the new turn's folder. Wait for the folder or first actual event.
      cursor.pendingStart=typeof record.timestamp==='string' ? record.timestamp : undefined;
      return;
    }
    if (harness === 'codex' && (record.type === 'session_meta' || record.type === 'turn_context')) {
      cursor.owner = this.match(record.payload?.cwd);
      if(cursor.owner && cursor.pendingStart)
        this.record(cursor,harness,id,changed,cursor.owner,[{status:'active',event:'start'}],cursor.pendingStart);
      cursor.pendingStart=undefined;
      return;
    }
    const owner = harness === 'codex' ? cursor.owner : this.match(record.cwd);
    if (!owner) return;
    const events = harness === 'codex' ? codexEvent(record) : claudeEvent(record);
    if (!events.length) return;
    if (cursor.pendingStart) {
      this.record(cursor,harness,id,changed,owner,[{status:'active',event:'start'}],cursor.pendingStart);
      cursor.pendingStart=undefined;
    }
    this.record(cursor,harness,id,changed,owner,events,record.timestamp);
  }

  private record(cursor:Cursor,harness:Harness,id:string,changed:Set<string>,owner:string,events:Entry[],timestamp:unknown) {
    const time = typeof timestamp === 'string' ? Date.parse(timestamp) : NaN;
    if (!events.length || !Number.isFinite(time)) return;
    const at = new Date(time).toISOString();
    const previous = cursor.rows[owner];
    const latest = events[events.length - 1];
    const priorTrail = previous?.trail ?? (previous ? [{ event: previous.event, at: previous.at }] : []);
    const trail = [...priorTrail, ...events.map(({ event }) => ({ event, at }))]
      .sort((a, b) => a.at.localeCompare(b.at))
      .slice(-TRAIL_LIMIT);
    cursor.rows[owner] = {
      id: previous?.id ?? hash(id + owner),
      harness,
      ...(previous && previous.at > at ? { status: previous.status, event: previous.event, at: previous.at }
        : { ...latest, at }),
      count: (previous?.count ?? 0) + events.length,
      trail,
    };
    changed.add(owner);
  }

  private async tail(log: Log, generation: number, changed: Set<string>, history = false): Promise<number> {
    const scope = this.scope;
    if (this.closed || generation !== this.generation) return 0;
    const file = await open(log.path, READ_ONLY).catch(() => undefined);
    if (this.closed || generation !== this.generation) {
      await file?.close().catch(() => {});
      return 0;
    }
    const previousId = this.sessionPaths.get(log.path);
    if (!file) {
      if (previousId) {
        this.sessionPaths.delete(log.path);
        this.sessionFiles.delete(previousId);
        this.metadataDirty = true;
      }
      return 0;
    }
    try {
      const stat = await file.stat();
      if (!stat.isFile() || this.closed || generation !== this.generation) return 0;
      const id = fileId(log, stat);
      let cursor = this.cursors.get(id);
      if (!cursor) {
        const previous = this.saved.get(id);
        const state = previous?.scope === scope ? previous : undefined;
        cursor = { scope, offset: 0, ...state, rows: { ...state?.rows }, read: state?.offset ?? 0 };
        if (log.harness === 'claude' && cursor.offset) cursor.claudeHistory = { offset: 0, read: 0, end: cursor.offset };
        this.cursors.set(id, cursor);
      }
      if (cursor.read > stat.size) {
        // Truncation starts a fresh stream under the same file identity.
        cursor = { scope, offset: 0, rows: cursor.rows, read: 0 };
        if (Object.keys(cursor.rows).length) {
          this.saved.set(id, { scope, offset: 0, rows: { ...cursor.rows } });
          this.dirty.add(id);
        }
        this.cursors.set(id, cursor);
        this.sessionFiles.delete(id);
        this.metadataBacklog.delete(log.path);
      }
      const session = this.registerSession(log, id);
      if (log.harness === 'codex' && cursor.offset && !cursor.checkedHeader &&
        !session.cwd && this.sessionTitles.needsCodexHeader(log.path)) {
        // A cached rollout can still be identified by its first session_meta record.
        const header = await firstLine(file, stat.size);
        if (this.closed || generation !== this.generation) return 0;
        cursor.checkedHeader = true;
        if (header?.includes('"session_meta"')) {
          try { this.captureMetadata(JSON.parse(header.toString('utf8')), session, 0, true); } catch { /* optional */ }
        }
      }
      // Old Claude checkpoints use a separate, lower-priority metadata cursor.
      if (!history && cursor.claudeHistory) this.metadataBacklog.set(log.path, log);
      const position = history ? cursor.claudeHistory : cursor;
      const limit = history ? cursor.claudeHistory?.end ?? 0 : stat.size;
      if (!position) return 0;
      if (position.read === limit) {
        if (!history) this.caughtUp.set(log.path, fileStamp(stat));
        return 0;
      }
      const buffer = Buffer.allocUnsafe(Math.min(CHUNK, limit - position.read));
      const { bytesRead } = await file.read(buffer, 0, buffer.length, position.read);
      if (!bytesRead || this.closed || generation !== this.generation) return 0;
      const chunk = buffer.subarray(0, bytesRead);
      let extraBytes = 0;
      let start = 0;
      while (start < chunk.length) {
        const newline = chunk.indexOf(10, start);
        if (newline < 0) break;
        const end = position.read + newline;
        const length = end - position.offset;
        if (length <= MAX_LINE) {
          if (position.offset >= position.read) {
            this.consume(chunk.subarray(start, newline), cursor, session, id, changed, end, history);
          } else {
            // Only byte positions survive between reads. Re-read a split record once it has a newline.
            const complete = Buffer.allocUnsafe(length);
            const result = await file.read(complete, 0, length, position.offset);
            if (this.closed || generation !== this.generation) return 0;
            if (result.bytesRead !== length) return 0;
            extraBytes += result.bytesRead;
            this.consume(complete, cursor, session, id, changed, end, history);
          }
        }
        position.offset = end + 1;
        start = newline + 1;
      }
      position.read += bytesRead;
      if (history) {
        if (position.read < limit) this.metadataBacklog.set(log.path, log);
        else cursor.claudeHistory = undefined;
        return bytesRead + extraBytes;
      }
      if (cursor.read === stat.size) this.caughtUp.set(log.path, fileStamp(stat));
      if (Object.keys(cursor.rows).length) {
        const previous = this.saved.get(id);
        if (previous?.offset !== cursor.offset || previous.scope !== scope) {
          this.saved.set(id, { scope, offset: cursor.offset, owner: cursor.owner, pendingStart:cursor.pendingStart, rows: { ...cursor.rows } });
          this.dirty.add(id);
        }
      }
      // Finish linked sessions first so opening the app does not wait behind unrelated history.
      if (cursor.owner && cursor.read < stat.size && this.pending.size < 512) this.pending.set(log.path,log);
      return bytesRead + extraBytes;
    } catch {
      return 0;
    } finally {
      await file.close().catch(() => {});
    }
  }

  private persist(): void {
    if (!this.dirty.size || !this.cache) return;
    try {
      const put=this.cache.prepare('INSERT OR REPLACE INTO checkpoints VALUES (?,?)');
      this.cache.exec('BEGIN');
      try {
        for (const id of this.dirty) put.run(id, JSON.stringify(this.saved.get(id)));
        this.cache.exec('COMMIT');
        this.dirty.clear();
      } catch (error) {
        this.cache.exec('ROLLBACK');
        throw error;
      }
    } catch {
      // Keep the in-memory snapshot and retry the checkpoint on the next poll.
    }
  }
}
