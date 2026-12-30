import { lstat, readFile, readdir } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const CODEX_STATE_INTERVAL = 2_000;

export type SessionFields = {
  title?: string;
  titleSource?: 'codex' | 'claude' | 'agent';
  role?: string;
  nickname?: string;
  startedAt?: string;
};

export type SessionFile = {
  path: string;
  harness: 'codex' | 'claude';
  cwd?: string;
  threadId?: string;
  startedAt?: string;
  customTitle?: string;
  aiTitle?: string;
  customTitleAt?: number;
  aiTitleAt?: number;
};

type Thread = {
  id: string;
  cwd?: string;
  parent?: string;
  role?: string;
  nickname?: string;
  startedAt?: string;
};

type Resolved = { cwd?: string; threadId?: string; parent?: string; rank: number; fields: SessionFields };

function nonempty(value: unknown): string | undefined {
  return typeof value === 'string' ? value.trim() || undefined : undefined;
}

function absolutePath(value: unknown): string | undefined {
  return typeof value === 'string' && isAbsolute(value) ? resolve(value) : undefined;
}

export function sessionTime(value: unknown): string | undefined {
  const time = typeof value === 'string' ? Date.parse(value) : typeof value === 'number' ? value : NaN;
  return Number.isFinite(time) && Math.abs(time) <= 8.64e15 ? new Date(time).toISOString() : undefined;
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

async function stamp(path: string): Promise<string | undefined> {
  const stat = await lstat(path).catch(() => undefined);
  if (stat?.isFile()) return [stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':');
}

function codexIndex(text: string): Map<string, string> {
  const titles = new Map<string, { title: string; updated: string }>();
  for (const line of text.split('\n')) {
    try {
      const entry = object(JSON.parse(line));
      const id = nonempty(entry.id);
      const title = nonempty(entry.thread_name);
      const updated = sessionTime(entry.updated_at) ?? '';
      if (id && title && updated >= (titles.get(id)?.updated ?? '')) titles.set(id, { title, updated });
    } catch {
      // An append can leave a partial final record.
    }
  }
  return new Map(Array.from(titles, ([id, entry]) => [id, entry.title]));
}

function codexThreads(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const columns = new Set(db.prepare('PRAGMA table_info(threads)').all().map(column => column.name));
    if (!['id', 'cwd', 'rollout_path'].every(column => columns.has(column))) return;
    const optional = ['agent_role', 'agent_nickname', 'attached_thread_parent_id', 'source', 'created_at_ms', 'created_at'];
    const select = optional.map(column => columns.has(column) ? column : `NULL AS ${column}`);
    const edges = new Map<string, string>();
    const edgeColumns = new Set(db.prepare('PRAGMA table_info(thread_spawn_edges)').all().map(column => column.name));
    if (edgeColumns.has('child_thread_id') && edgeColumns.has('parent_thread_id')) {
      for (const edge of db.prepare('SELECT child_thread_id,parent_thread_id FROM thread_spawn_edges').iterate()) {
        if (typeof edge.child_thread_id === 'string' && typeof edge.parent_thread_id === 'string') {
          edges.set(edge.child_thread_id, edge.parent_thread_id);
        }
      }
    }
    const byId = new Map<string, Thread>();
    const byPath = new Map<string, Thread>();
    for (const row of db.prepare(`SELECT id,cwd,rollout_path,${select.join(',')} FROM threads`).iterate()) {
      if (typeof row.id !== 'string') continue;
      let spawn: Record<string, unknown> = {};
      if (typeof row.source === 'string' && row.source.startsWith('{')) {
        try { spawn = object(object(object(JSON.parse(row.source)).subagent).thread_spawn); } catch { /* optional */ }
      }
      const thread = {
        id: row.id,
        cwd: absolutePath(row.cwd),
        parent: nonempty(row.attached_thread_parent_id) ?? edges.get(row.id) ?? nonempty(spawn.parent_thread_id),
        role: nonempty(row.agent_role) ?? nonempty(spawn.agent_role),
        nickname: nonempty(row.agent_nickname) ?? nonempty(spawn.agent_nickname),
        startedAt: sessionTime(row.created_at_ms ?? (typeof row.created_at === 'number' ? row.created_at * 1000 : undefined)),
      };
      byId.set(row.id, thread);
      const path = absolutePath(row.rollout_path);
      if (path) byPath.set(path, thread);
    }
    return { byId, byPath };
  } finally {
    db.close();
  }
}

function claudeIndex(text: string, directory: string): Map<string, SessionFile> {
  const result = new Map<string, SessionFile>();
  const index = object(JSON.parse(text));
  if (!Array.isArray(index.entries)) return result;
  for (const value of index.entries) {
    const entry = object(value);
    const id = nonempty(entry.sessionId);
    if (!id || basename(id) !== id) continue;
    const path = join(directory, id + '.jsonl');
    if (entry.fullPath !== undefined && path !== absolutePath(entry.fullPath)) continue;
    const projectPath = entry.projectPath ?? index.originalPath;
    const cwd = absolutePath(projectPath);
    if (projectPath != null && !cwd) continue;
    result.set(path, {
      path,
      harness: 'claude',
      cwd,
      customTitle: nonempty(entry.customTitle),
      aiTitle: nonempty(entry.aiTitle) ?? nonempty(entry.title),
      startedAt: sessionTime(entry.created),
    });
  }
  return result;
}

export class SessionTitles {
  private readonly stamps = new Map<string, string>();
  private codexTitles = new Map<string, string>();
  private threads = { byId: new Map<string, Thread>(), byPath: new Map<string, Thread>() };
  private stateVersion?: string;
  private stateCheckedAt = -Infinity;
  private readonly claude = new Map<string, Map<string, SessionFile>>();

  constructor(private readonly codex: string, private readonly now = Date.now) {}

  get nextStateRefreshAt(): number {
    return this.stateCheckedAt + CODEX_STATE_INTERVAL;
  }

  private async refreshState(directory: string): Promise<boolean> {
    const now = this.now();
    if (now < this.nextStateRefreshAt) return false;
    this.stateCheckedAt = now;
    const entries = await readdir(directory).catch(() => []);
    const candidates = entries.flatMap(name => {
      const version = /^state_(\d+)\.sqlite$/.exec(name)?.[1];
      return version ? [{ path: join(directory, name), version: Number(version) }] : [];
    }).sort((a, b) => b.version - a.version);
    for (const { path } of candidates) {
      const signature = await stamp(path);
      if (!signature) continue;
      const version = [path, signature, await stamp(path + '-wal')].join(':');
      if (version === this.stateVersion) return false;
      try {
        const threads = codexThreads(path);
        if (!threads) continue;
        this.threads = threads;
        this.stateVersion = version;
        return true;
      } catch {
        // An unavailable database can still be covered by an older compatible version.
      }
    }
    if (this.stateVersion === undefined) return false;
    this.stateVersion = undefined;
    this.threads = { byId: new Map(), byPath: new Map() };
    return true;
  }

  async refresh(claudeDirectories: string[]): Promise<boolean> {
    const { codex } = this;
    const index = join(codex, 'session_index.jsonl');
    const refresh = async (path: string, load: (exists: boolean) => Promise<void>) => {
      const version = await stamp(path);
      if (version === this.stamps.get(path)) return false;
      try {
        await load(version !== undefined);
        if (version === undefined) this.stamps.delete(path);
        else this.stamps.set(path, version);
        return true;
      } catch {
        // Keep the last valid snapshot. A later poll can retry a concurrent write.
        return false;
      }
    };
    const changes = await Promise.all([
      refresh(index, async exists => {
        this.codexTitles = exists ? codexIndex(await readFile(index, 'utf8')) : new Map();
      }),
      this.refreshState(codex),
      ...claudeDirectories.map(directory => {
        const path = join(directory, 'sessions-index.json');
        return refresh(path, async exists => {
          if (exists) this.claude.set(directory, claudeIndex(await readFile(path, 'utf8'), directory));
          else this.claude.delete(directory);
        });
      }),
    ]);
    return changes.some(Boolean);
  }

  needsCodexHeader(path: string): boolean {
    const thread = this.threads.byPath.get(path);
    return !thread?.cwd || !thread.startedAt;
  }

  codexCwd(path: string): string | undefined {
    return this.threads.byPath.get(path)?.cwd;
  }

  resolve(file: SessionFile): Resolved {
    const fields: SessionFields = {};
    if (file.harness === 'claude') {
      const indexed = this.claude.get(dirname(file.path))?.get(file.path);
      const cwd = absolutePath(file.cwd);
      const index = cwd && indexed && (!indexed.cwd || indexed.cwd === cwd) ? indexed : undefined;
      const title = file.customTitle ?? index?.customTitle ?? file.aiTitle ?? index?.aiTitle;
      if (title) Object.assign(fields, { title, titleSource: 'claude' });
      const startedAt = index?.startedAt;
      if (startedAt) fields.startedAt = startedAt;
      return { cwd, rank: 0, fields };
    }

    const ids = basename(file.path).match(/[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/gi);
    const suffix = ids?.at(-1);
    // Side-chat filenames can include the original thread before the current one.
    const side = suffix && file.threadId && ids?.includes(file.threadId) &&
      (this.threads.byId.has(suffix) || this.codexTitles.has(suffix)) ? suffix : undefined;
    const exact = this.threads.byPath.get(file.path);
    const threadId = exact?.id ?? side ?? file.threadId ?? suffix;
    const thread = exact ?? (threadId ? this.threads.byId.get(threadId) : undefined);
    const indexed = threadId ? this.codexTitles.get(threadId) : undefined;
    const title = indexed ?? thread?.nickname ?? thread?.role;
    if (title) Object.assign(fields, { title, titleSource: indexed ? 'codex' : 'agent' });
    if (thread?.role) fields.role = thread.role;
    if (thread?.nickname) fields.nickname = thread.nickname;
    const startedAt = thread?.startedAt ?? file.startedAt;
    if (startedAt) fields.startedAt = startedAt;
    const rank = exact ? 3 : threadId === file.threadId ? 2 : 1;
    return { cwd: thread?.cwd ?? file.cwd, threadId, parent: thread?.parent, rank, fields };
  }
}
