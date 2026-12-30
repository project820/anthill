import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { basename, isAbsolute, join, parse, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { tr } from '@aflow/core';
import { requestLocale } from './language.ts';
import { programHomes } from './homes.ts';

export type Candidate = {
  path: string;
  name: string;
  sources: ('codex' | 'claude')[];
  recent: number;
  worktree: boolean;
};

type Root = { project: string; path: string; name?: string; recent: number };
type Folder = (path: unknown) => Promise<string | undefined>;

const record = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value)
  ? value as Record<string, unknown> : undefined;
const label = (value: unknown) => typeof value === 'string' ? value.trim() || undefined : undefined;
const time = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';

async function folderPath(path: unknown, home: string) {
  if (typeof path !== 'string' || !isAbsolute(path)) return undefined;
  try {
    const canonical = await realpath(path);
    if (canonical !== home && canonical !== parse(canonical).root && (await stat(canonical)).isDirectory()) {
      return canonical;
    }
  } catch { /* Unavailable paths are not candidates. */ }
  return undefined;
}

async function config(path: string, warning: string, warnings: string[]) {
  try {
    const parsed = record(JSON.parse(await readFile(path, 'utf8')));
    if (parsed) return parsed;
    warnings.push(warning);
  } catch (error) {
    if (!missing(error)) warnings.push(warning);
  }
  return undefined;
}

function columns(db: DatabaseSync, table: string) {
  return new Set(db.prepare('SELECT name FROM pragma_table_info(?)').all(table).map(row => row.name));
}

async function openState(path: string) {
  const url = pathToFileURL(path);
  // An immutable connection skips WAL. Use a read-only shared-memory map for live WAL data.
  const wal = await stat(`${path}-wal`).catch(error => {
    if (!missing(error)) throw error;
    return undefined;
  });
  url.search = wal?.size ? 'mode=ro&readonly_shm=1' : 'mode=ro&immutable=1';
  return new DatabaseSync(url.href, { readOnly: true });
}

async function sqliteRoots(path: string, folder: Folder): Promise<Root[] | undefined> {
  const db = await openState(path);
  try {
    db.exec('BEGIN');
    const projects = columns(db, 'projects');
    const roots = columns(db, 'project_roots');
    if (!projects.has('id') || !roots.has('project_id') || !roots.has('path')) return undefined;

    const rows = db.prepare(`
      SELECT p.id AS project, r.path,
             ${projects.has('name') ? 'p.name' : 'NULL'} AS name,
             ${projects.has('updated_at_ms') ? 'p.updated_at_ms' : 'NULL'} AS updated
      FROM projects AS p JOIN project_roots AS r ON r.project_id = p.id
      ORDER BY ${projects.has('position') ? 'p.position, ' : ''}p.id,
               ${roots.has('position') ? 'r.position, ' : ''}r.path
    `).all();
    const paths = await Promise.all(rows.map(row => folder(row.path)));
    const threads = columns(db, 'threads');
    const activity = ['project_id', 'cwd', 'updated_at_ms'].every(column => threads.has(column))
      ? db.prepare(`
          SELECT max(updated_at_ms) AS recent FROM threads
          WHERE cwd IN (?, ?) AND (project_id = ? OR project_id IS NULL OR project_id = '')
        `)
      : undefined;

    return rows.flatMap((row, index) => {
      const path = paths[index];
      if (!path) return [];
      // Older threads have no project ID. Their cwd must still match an explicitly registered root.
      const recent = time(activity?.get(row.path, path, row.project)?.recent) || time(row.updated);
      return [{ project: String(row.project), path, name: label(row.name), recent }];
    });
  } finally {
    db.close();
  }
}

async function codexRoots(directory: string, folder: Folder, warnings: string[]): Promise<Root[]> {
  const warning = 'Codex 프로젝트 데이터베이스를 읽지 못했습니다.';
  let states;
  try {
    const files = await readdir(directory, { withFileTypes: true });
    states = files.flatMap(file => {
      const version = /^state_(\d+)\.sqlite$/.exec(file.name);
      return version && (file.isFile() || file.isSymbolicLink()) ? [{ name: file.name, version: Number(version[1]) }] : [];
    }).sort((a, b) => b.version - a.version || a.name.localeCompare(b.name));
  } catch (error) {
    if (!missing(error)) warnings.push(warning);
    return [];
  }

  for (const state of states) {
    try {
      const roots = await sqliteRoots(join(directory, state.name), folder);
      if (roots) return roots;
    } catch {
      // An unreadable current database cannot establish that the project catalog is absent.
      warnings.push(warning);
      return [];
    }
  }

  const legacyWarning = 'Codex 구버전 프로젝트 목록을 읽지 못했습니다.';
  const settings = await config(join(directory, '.codex-global-state.json'), legacyWarning, warnings);
  const local = settings?.['local-projects'];
  const saved = record(local);
  const projects = Array.isArray(saved?.rootPaths) ? [saved] : Array.isArray(local) ? local : Object.values(saved ?? {});
  const groups = await Promise.all(projects.map(async (value, index) => {
    const project = record(value);
    const roots = Array.isArray(project?.rootPaths) ? project.rootPaths : [];
    const paths = await Promise.all(roots.map(folder));
    return paths.flatMap(path => path ? [{ project: String(index), path, name: label(project?.name), recent: 0 }] : []);
  }));
  return groups.flat();
}

function worktree(path: string) {
  return path.split(sep).slice(0, -1).some(part => part === 'worktrees' || part === '.worktrees');
}

export async function discoverProjects(home: string, homes = programHomes(home)): Promise<{ candidates: Candidate[]; warnings: string[] }> {
  const warnings: string[] = [];
  const canonicalHome = await realpath(home).catch(() => resolve(home));
  const folder: Folder = path => folderPath(path, canonicalHome);
  const roots = await codexRoots(homes.codex, folder, warnings);
  const groups = new Map<string, Set<string>>();
  for (const root of roots) {
    const paths = groups.get(root.project) ?? new Set<string>();
    paths.add(root.path);
    groups.set(root.project, paths);
  }

  const candidates = new Map<string, Candidate>();
  for (const root of roots) {
    const existing = candidates.get(root.path);
    if (existing) {
      existing.recent = Math.max(existing.recent, root.recent);
      continue;
    }
    const paths = groups.get(root.project)!;
    const leaf = basename(root.path);
    const repeatedLeaf = [...paths].some(path => path !== root.path && basename(path) === leaf);
    const name = root.name ?? leaf;
    candidates.set(root.path, {
      path: root.path, name: paths.size > 1 ? `${name} · ${repeatedLeaf ? root.path : leaf}` : name,
      sources: ['codex'], recent: root.recent, worktree: worktree(root.path),
    });
  }

  const claudeWarning = 'Claude 프로젝트 목록을 읽지 못했습니다.';
  const claude = await config(homes.claudeSettings, claudeWarning, warnings);
  const projects = record(claude?.projects);
  if (claude?.projects !== undefined && !projects) warnings.push(claudeWarning);
  const paths = await Promise.all(Object.keys(projects ?? {}).map(folder));
  for (const path of paths) {
    if (!path) continue;
    const existing = candidates.get(path);
    if (!existing) candidates.set(path, { path, name: basename(path), sources: ['claude'], recent: 0, worktree: worktree(path) });
    else if (!existing.sources.includes('claude')) existing.sources.push('claude');
  }

  return {
    candidates: [...candidates.values()].sort((a, b) => b.recent - a.recent || a.path.localeCompare(b.path)),
    warnings: warnings.map(message => tr(requestLocale(), message)),
  };
}
