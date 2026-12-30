import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { SessionTitles } from './session-titles.ts';

test('loads Codex state immediately and coalesces WAL writes independently of index updates', async () => {
  const home = await mkdtemp(join(tmpdir(), 'anthill-codex-wal-'));
  const codex = join(home, '.codex');
  const path = join(codex, 'sessions', 'fallback.jsonl');
  const file = { path, harness: 'codex' } as const;
  const index = join(codex, 'session_index.jsonl');
  let db: DatabaseSync | undefined;
  let now = 0;
  const titles = new SessionTitles(join(home, '.codex'), () => now);
  try {
    await mkdir(codex);
    db = new DatabaseSync(join(codex, 'state_5.sqlite'));
    db.exec('PRAGMA journal_mode = WAL; CREATE TABLE threads (id TEXT, cwd TEXT, rollout_path TEXT, agent_role TEXT)');
    db.prepare('INSERT INTO threads VALUES (?, ?, ?, ?)').run('fixture', home, path, 'first');
    assert.equal(await titles.refresh([]), true);
    assert.equal(titles.resolve(file).fields.role, 'first');
    const next = titles.nextStateRefreshAt;
    const update = db.prepare('UPDATE threads SET agent_role = ?');
    for (const role of ['intermediate', 'latest']) {
      update.run(role);
      now += 100;
      assert.equal(await titles.refresh([]), false);
      assert.equal(titles.resolve(file).fields.role, 'first');
      assert.equal(titles.nextStateRefreshAt, next);
    }
    await writeFile(index, JSON.stringify({ id: 'fixture', thread_name: 'Indexed fixture' }) + '\n');
    assert.equal(await titles.refresh([]), true);
    assert.equal(titles.resolve(file).fields.titleSource, 'codex');
    assert.equal(titles.resolve(file).fields.role, 'first');

    now = next;
    assert.equal(await titles.refresh([]), true);
    assert.equal(titles.resolve(file).fields.role, 'latest');
  } finally {
    db?.close();
    await rm(home, { recursive: true, force: true });
  }
});
