import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { discoverProjects } from './catalog.ts';

async function fixture(t: TestContext) {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'anthill-catalog-')));
  t.after(() => rm(home, { recursive: true, force: true }));
  await mkdir(join(home, '.codex'));
  return {
    home,
    async folder(name: string) {
      const path = join(home, name);
      await mkdir(path, { recursive: true });
      return path;
    },
    legacy(projects: object) {
      return writeFile(join(home, '.codex', '.codex-global-state.json'), JSON.stringify({ 'local-projects': projects }));
    },
    claude(projects: object) {
      return writeFile(join(home, '.claude.json'), JSON.stringify({ projects }));
    },
  };
}

function createCatalog(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT, position INTEGER, updated_at_ms INTEGER);
    CREATE TABLE project_roots (project_id TEXT, path TEXT, position INTEGER);
  `);
  return db;
}

test('uses the latest versioned Codex catalog and ranks only activity at its registered roots', async t => {
  const f = await fixture(t);
  const alpha = await f.folder('alpha');
  const worktree = await f.folder('.codex/worktrees/task/alpha');
  const beta = await f.folder('beta');
  const claudeOnly = await f.folder('claude-only');
  const unregistered = await f.folder('unregistered');
  const alias = join(f.home, 'alias');
  const file = join(f.home, 'file');
  await symlink(alpha, alias, 'dir');
  await writeFile(file, '');
  await f.legacy({ old: { name: 'Legacy', rootPaths: [unregistered] } });
  await f.claude({ [alpha]: {}, [claudeOnly]: {}, [join(f.home, 'missing')]: {}, [file]: {}, [f.home]: {}, '/': {} });
  const transcript = await f.folder('.claude/projects/unregistered');
  await writeFile(join(transcript, 'session.jsonl'), JSON.stringify({ cwd: unregistered, message: 'private text' }));

  const stale = createCatalog(join(f.home, '.codex', 'state_9.sqlite'));
  stale.close();
  const db = createCatalog(join(f.home, '.codex', 'state_12.sqlite'));
  try {
    db.exec(`
      CREATE TABLE threads (project_id TEXT, cwd TEXT, updated_at_ms INTEGER, content TEXT);
      INSERT INTO projects VALUES ('a', 'Alpha', 0, 900), ('b', 'Beta', 1, 100);
    `);
    const root = db.prepare('INSERT INTO project_roots VALUES (?, ?, ?)');
    root.run('a', alias, 0);
    root.run('a', worktree, 1);
    root.run('b', beta, 0);
    const thread = db.prepare("INSERT INTO threads VALUES (?, ?, ?, 'private text')");
    thread.run(null, alpha, 300);
    thread.run('a', alias, 200);
    thread.run('a', worktree, 200);
    thread.run('a', unregistered, 8000);
    thread.run('a', beta, 9000);
    thread.run(null, join(alpha, 'child'), 7000);
  } finally { db.close(); }

  assert.deepEqual(await discoverProjects(f.home), {
    candidates: [
      { path: alpha, name: `Alpha · ${alpha}`, sources: ['codex', 'claude'], recent: 300, worktree: false },
      { path: worktree, name: `Alpha · ${worktree}`, sources: ['codex'], recent: 200, worktree: true },
      { path: beta, name: 'Beta', sources: ['codex'], recent: 100, worktree: false },
      { path: claudeOnly, name: 'claude-only', sources: ['claude'], recent: 0, worktree: false },
    ],
    warnings: [],
  });
});

test('reads legacy project rootPaths only when the modern project schema is absent', async t => {
  const f = await fixture(t);
  const first = await f.folder('first');
  const second = await f.folder('second');
  await f.legacy({ old: { name: 'Legacy', rootPaths: [first, second, join(f.home, 'missing')] } });
  const path = join(f.home, '.codex', 'state_5.sqlite');
  const db = new DatabaseSync(path);
  db.exec('CREATE TABLE threads (cwd TEXT);');
  db.close();

  assert.deepEqual((await discoverProjects(f.home)).candidates, [
    { path: first, name: 'Legacy · first', sources: ['codex'], recent: 0, worktree: false },
    { path: second, name: 'Legacy · second', sources: ['codex'], recent: 0, worktree: false },
  ]);

  createCatalog(path).close();
  assert.deepEqual(await discoverProjects(f.home), { candidates: [], warnings: [] });
});

test('keeps Claude results and redacts errors when the Codex database cannot be read', async t => {
  const f = await fixture(t);
  const old = await f.folder('old');
  const claude = await f.folder('claude');
  await f.legacy({ old: { rootPaths: [old] } });
  await f.claude({ [claude]: {} });
  await writeFile(join(f.home, '.codex', 'state_5.sqlite'), 'private invalid database');

  const result = await discoverProjects(f.home);
  assert.deepEqual(result.candidates, [{ path: claude, name: 'claude', sources: ['claude'], recent: 0, worktree: false }]);
  assert.equal(result.warnings.length, 1);
  assert.doesNotMatch(result.warnings[0], /private|anthill-catalog-/);
});

test('reads uncheckpointed Codex projects without writing the database or its WAL files', async t => {
  const f = await fixture(t);
  const project = await f.folder('project');
  const directory = join(f.home, '.codex');
  const path = join(directory, 'state_5.sqlite');
  const db = createCatalog(path);
  try {
    db.exec("PRAGMA journal_mode = WAL; INSERT INTO projects VALUES ('id', 'Project', 0, 100);");
    db.prepare("INSERT INTO project_roots VALUES ('id', ?, 0)").run(project);
    const files = (await readdir(directory)).sort();
    const before = await Promise.all(files.map(name => readFile(join(directory, name))));
    const catalogUrl = new URL('./catalog.ts', import.meta.url).href;
    const output = execFileSync(process.execPath, [
      '--disable-warning=ExperimentalWarning', '--import', 'tsx', '--input-type=module', '-e',
      `const { discoverProjects } = await import(process.argv[1]);
      process.stdout.write(JSON.stringify(await discoverProjects(process.argv[2])));`, catalogUrl, f.home,
    ], { encoding: 'utf8' });

    assert.deepEqual(JSON.parse(output), {
      candidates: [{ path: project, name: 'Project', sources: ['codex'], recent: 100, worktree: false }],
      warnings: [],
    });
    assert.deepEqual((await readdir(directory)).sort(), files);
    assert.deepEqual(await Promise.all(files.map(name => readFile(join(directory, name)))), before);
  } finally { db.close(); }
});
