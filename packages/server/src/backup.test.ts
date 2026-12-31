import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { appLocales, tr } from '@aflow/core';
import { backupList, backupPath, boardsCopy, DailyBackup } from './backup.ts';

const day = 24 * 60 * 60_000;
const first = new Date(2026, 0, 8, 12).getTime();
const dbName = 'aflow.db', clip = 'images/r1/card.mp4', image = 'images/r1/card.png';
const bytes = Buffer.from('synthetic board file');
const original = 'files/' + createHash('sha256').update(bytes).digest('hex');

async function temp(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'aflow-backup-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function database(path: string, count: number) {
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA journal_mode = WAL;
    CREATE TABLE flows (id INTEGER PRIMARY KEY);
    CREATE TABLE automations (id TEXT PRIMARY KEY, flow_id TEXT, json TEXT);
    CREATE TABLE runs (id INTEGER PRIMARY KEY, status TEXT);
    CREATE TABLE push_devices (id TEXT PRIMARY KEY);
    INSERT INTO push_devices VALUES ('phone');
    CREATE TABLE runs_away (run_id INTEGER, over INTEGER DEFAULT 0, order_json TEXT DEFAULT 'order');`);
  for (let i = 0; i < count; i++) db.exec('INSERT INTO flows DEFAULT VALUES');
  const old = { flow_id: '1', enabled: true, zone: 'Asia/Seoul', next_at: '2026-01-01T23:00:00.000Z' }, schedule = { every: 'week', days: [0, 1, 2, 3, 4, 5, 6], at: '08:00' };
  for (const one of [{ ...old, id: 'time', trigger: { kind: 'time', schedule } }, { ...old, id: 'folder', next_at: null, trigger: { kind: 'folder', path: '/tmp' } }])
    db.prepare('INSERT INTO automations VALUES (?, ?, ?)').run(one.id, '1', JSON.stringify(one));
  db.exec("INSERT INTO runs (status) VALUES ('running'), ('waiting'), ('completed'); INSERT INTO runs_away (run_id) VALUES (1), (2), (3)");
  return db;
}

async function httpBackup(t: TestContext, root: string, keep = 14) {
  const path = join(root, 'source.db'), src = database(path, 4), dir = join(root, 'backups');
  t.after(() => src.close());
  const assets = new Map([[original, bytes], [image, Buffer.from('png')], [clip, Buffer.from('mp4')]]);
  const seen: string[] = [];
  let now = first, mode: 'normal' | 'break' | 'corrupt' | 'hash' | 'stop' = 'normal';
  let atStop: () => void = () => {};
  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, 'http://127.0.0.1');
    const name = url.searchParams.get('path') ?? '';
    seen.push(name || url.pathname);
    try {
      if (url.pathname === '/backup') {
        if (mode === 'corrupt') { res.end('not sqlite'); return; }
        const copy = await boardsCopy({ copyTo: (to) => { src.prepare('VACUUM INTO ?').run(to); } }, root);
        try { res.end(await readFile(copy.path)); } finally { await copy.done(); }
      } else if (url.pathname === '/backup/files') {
        res.end(JSON.stringify([...assets].map(([path, content]) => ({ path, size: content.length }))));
      } else {
        const content = assets.get(name)!;
        res.setHeader('content-length', content.length);
        if (mode === 'break' || mode === 'stop') {
          res.write(content.subarray(0, 1));
          if (mode === 'stop') { atStop(); return; }
          setImmediate(() => res.destroy());
        } else res.end(mode === 'hash' ? Buffer.alloc(content.length) : content);
      }
    } catch { res.destroy(); }
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  const get = (path: string, signal: AbortSignal) => fetch('http://127.0.0.1:' + addr.port + path, { signal });
  const backup = new DailyBackup({ dir, keep, now: () => now, get });
  t.after(async () => {
    await backup.close();
    server.closeAllConnections();
    await new Promise<void>((ok, fail) => server.close((error) => error ? fail(error) : ok()));
  });
  return {
    dir, src, backup, get, seen, next: () => { now += day; },
    mode: (to: typeof mode) => { mode = to; },
    stopping: new Promise<void>((ok) => { atStop = ok; }),
  };
}

test('copies a live WAL database without copying journal files and cleans the draft', async (t) => {
  const root = await temp(t), db = database(join(root, dbName), 1);
  t.after(() => db.close());
  const copy = await boardsCopy({ copyTo: (path) => { db.prepare('VACUUM INTO ?').run(path); } }, root);
  db.exec('INSERT INTO flows DEFAULT VALUES');
  const read = new DatabaseSync(copy.path, { readOnly: true });
  try { assert.equal(read.prepare('SELECT count(*) AS n FROM flows').get()?.n, 1); } finally { read.close(); }
  assert.deepEqual(await readdir(dirname(copy.path)), [dbName]);
  await copy.done();
  await copy.done();
  await assert.rejects(readFile(copy.path), { code: 'ENOENT' });
  await assert.rejects(boardsCopy({ copyTo: () => { throw new Error('copy failed'); } }, root), /copy failed/);
  assert(!(await readdir(root)).some((name) => name.startsWith('.boards-')));
});

test('only lists original files and pictures and rejects escape paths and symlinks', async (t) => {
  const root = await temp(t), dir = join(root, 'data');
  await mkdir(join(dir, 'files', 'cache'), { recursive: true });
  await mkdir(join(dir, 'images', 'r1'), { recursive: true });
  await mkdir(join(dir, 'images', 'r1', '.draft'));
  for (const name of [original, image, 'push-key.pem', 'files/in-temp', 'files/cache/text.txt', 'images/r1/.draft/secret.png', 'images/r1/push-key.pem'])
    await writeFile(join(dir, name), bytes);
  await symlink(join(dir, 'push-key.pem'), join(dir, 'files', 'a'.repeat(64)));
  await symlink(join(dir, 'files'), join(dir, 'images', 'linked'));
  await symlink(dir, join(root, 'alias'));
  assert.deepEqual((await backupList(dir)).map(({ path }) => path), [original, image]);
  for (const path of ['/etc/passwd', '../data/' + original, 'files/../push-key.pem', 'files/' + 'a'.repeat(64),
    'images/linked/' + original.slice(6) + '.png', 'images/r1\\card.png', 'images/r1/.draft/secret.png', 'push-key.pem'])
    assert.equal(backupPath(dir, path), undefined, path);
  assert.equal(backupPath(dir, original), join(dir, original));
  assert.equal(backupPath(join(root, 'alias'), original), undefined);
});

test('downloads once per day across restart, reuses media, and retains the newest databases', async (t) => {
  const f = await httpBackup(t, await temp(t), 2);
  const running = f.backup.run();
  assert.equal(running, f.backup.run());
  const one = await running;
  assert.deepEqual(one, { path: join(f.dir, '2026-01-08', dbName), boards: 4 });
  assert.deepEqual(await readFile(join(f.dir, original)), bytes);
  assert.deepEqual(f.seen, ['/backup', '/backup/files', original, image, clip]);
  const restarted = new DailyBackup({ dir: f.dir, now: () => first, get: f.get });
  assert.equal(await restarted.run(), undefined);
  assert.equal(restarted.state().boards, 4);
  await restarted.close();
  f.next();
  assert.equal((await f.backup.run())?.boards, 4);
  f.next();
  assert.equal((await f.backup.run())?.boards, 4);
  assert.deepEqual(f.seen.slice(5), ['/backup', '/backup/files', '/backup', '/backup/files']);
  assert.deepEqual((await readdir(f.dir)).sort(), ['2026-01-09', '2026-01-10', 'files', 'images']);
});

test('start checks immediately and notices a day passed on its next tick', async (t) => {
  const f = await httpBackup(t, await temp(t));
  t.mock.timers.enable({ apis: ['setInterval'] });
  f.backup.start();
  assert.equal((await f.backup.run())?.boards, 4);
  f.next();
  t.mock.timers.tick(60_000);
  assert.equal((await f.backup.run())?.path, join(f.dir, '2026-01-09', dbName));
});

test('discards interrupted downloads, mismatched originals, and damaged SQLite files', async (t) => {
  const f = await httpBackup(t, await temp(t));
  f.mode('break');
  assert.equal(await f.backup.run(), undefined);
  assert(f.backup.state().problem);
  assert.deepEqual(await readdir(join(f.dir, 'files')), []);
  f.mode('hash');
  assert.equal(await f.backup.run(), undefined);
  assert.match(f.backup.state().problem!, /SHA-256/);
  assert.deepEqual(await readdir(join(f.dir, 'files')), []);
  f.mode('corrupt');
  assert.equal(await f.backup.run(), undefined);
  assert(f.backup.state().problem);
  assert.deepEqual(await readdir(f.dir), ['files']);
  f.mode('normal');
  assert.equal((await f.backup.run())?.boards, 4);
  assert.equal(f.backup.state().problem, undefined);
});

test('closing aborts a response in progress before publishing any partial files', async (t) => {
  const f = await httpBackup(t, await temp(t));
  f.mode('stop');
  const run = f.backup.run();
  await f.stopping;
  await f.backup.close();
  assert.equal(await run, undefined);
  assert.deepEqual(await readdir(f.dir), ['files']);
  assert.deepEqual(await readdir(join(f.dir, 'files')), []);
  assert.equal(await f.backup.run(), undefined);
});

test('keeps older copies after a drop below half even across more empty days', async (t) => {
  const f = await httpBackup(t, await temp(t), 1);
  const good = await f.backup.run();
  f.src.exec('DELETE FROM flows');
  f.next();
  const empty = await f.backup.run();
  assert.equal(empty?.boards, 0);
  assert.match(f.backup.state().problem!, /절반/);
  f.next();
  assert.equal((await f.backup.run())?.boards, 0);
  assert.equal(f.backup.state().boards, 0);
  await readFile(good!.path);
  await readFile(empty!.path);
});

test('rejects remote traversal and destination symlinks without writing outside backup', async (t) => {
  const root = await temp(t), dir = join(root, 'backups'), outside = join(root, 'outside');
  const source = join(root, dbName);
  database(source, 1).close();
  await mkdir(dir);
  await mkdir(outside);
  await symlink(outside, join(dir, 'files'));
  let path = 'files/../../escape';
  const get = async (asked: string) => asked === '/backup' ? new Response(await readFile(source)) :
    Response.json([{ path, size: bytes.length }]);
  const backup = new DailyBackup({ dir, get, now: () => first });
  assert.equal(await backup.run(), undefined);
  assert.match(backup.state().problem!, /잘못된 항목/);
  path = original;
  assert.equal(await backup.run(), undefined);
  assert.match(backup.state().problem!, /경로/);
  assert.deepEqual(await readdir(outside), []);
});

test('restores into a new or empty directory and cancels unfinished runs with either automation option', async (t) => {
  const root = await temp(t), f = await httpBackup(t, root), backup = await f.backup.run();
  const bin = fileURLToPath(new URL('../../../bin/aflow-restore', import.meta.url));
  const home = join(root, 'home');
  await mkdir(home);
  const run = (to: string, args: string[] = [], locale = 'ko') => spawnSync(bin, [dirname(backup!.path), to, ...args], {
    env: { ...process.env, HOME: home, AFLOW_NODE: process.execPath, AFLOW_LOCALE: locale }, encoding: 'utf8',
  });
  for (const keep of [false, true]) {
    const dest = join(root, keep ? 'empty folder' : 'new folder');
    if (keep) await mkdir(dest);
    const result = run(dest, keep ? ['--keep-automations'] : []);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, keep ? /밀린 예약은 건너뜁니다/ : /자동화를 모두 껐습니다/);
    assert.match(result.stdout, /보드 4개/);
    assert(result.stdout.includes('AFLOW_DATA') && result.stdout.includes(dest));
    const db = new DatabaseSync(join(dest, dbName), { readOnly: true });
    try {
      const [time, folder] = db.prepare('SELECT json FROM automations ORDER BY rowid').all().map((row) => JSON.parse(String(row.json)));
      // What was due since the copy was made may have been done already. What is in a folder too.
      assert.deepEqual([time.enabled, folder.enabled, Date.parse(time.next_at) > Date.now()], [keep, false, keep]);
      if (keep) assert.match(folder.problem, /폴더를 확인한 뒤/);
      assert.deepEqual(db.prepare('SELECT status FROM runs ORDER BY rowid').all().map((row) => row.status), ['cancelled', 'cancelled', 'completed']);
      assert.deepEqual(db.prepare('SELECT over, order_json FROM runs_away ORDER BY run_id').all().map((row) => [row.over, row.order_json]),
        [[1, '{}'], [1, '{}'], [0, 'order']]);
      // The key they were signed up with stays on the old server.
      assert.equal(db.prepare('SELECT count(*) AS n FROM push_devices').get()!.n, 0);
    } finally { db.close(); }
    assert.deepEqual(await readFile(join(dest, original)), bytes);
    assert.equal((await readFile(join(dest, image))).toString(), 'png');
    assert.equal(run(dest).status, 1);
  }
  for (const locale of appLocales) {
    const to = join(root, '恢复 · 최종 검토 ' + locale);
    const restored = run(to, ['--keep-automations'], locale);
    assert.equal(restored.status, 0, restored.stderr);
    assert.ok(restored.stdout.includes(tr(locale, '보드 {0}개를 복원했습니다.', 4)));
    assert.ok(restored.stdout.includes(tr(locale, '시각이나 다른 보드로 시작하는 자동화는 켜 두었습니다. 지금까지 밀린 예약은 건너뜁니다. 폴더로 시작하는 자동화는 껐으니 폴더를 확인한 뒤 켜 주세요.')));
    assert.ok(restored.stdout.includes(tr(locale, '백업 당시 실행 중이거나 대기 중이던 실행은 취소했습니다.')));
    assert.ok(restored.stdout.includes(tr(locale, '휴대폰과 Mac 알림은 기기마다 다시 켜 주세요.')));
    assert.ok(restored.stdout.includes('AFLOW_DATA') && restored.stdout.includes(to));
    const occupied = run(to, [], locale);
    assert.equal(occupied.status, 1);
    assert.ok(occupied.stderr.includes(tr(locale, '복원하지 못했습니다. {0}', tr(locale, '새 자료 폴더는 비어 있거나 없어야 합니다.'))), occupied.stderr);
    assert.deepEqual(await readFile(join(to, original)), bytes);
  }
  const broken = join(f.dir, '2026-01-11'), dest = join(root, 'unfinished');
  await mkdir(broken);
  await writeFile(join(broken, dbName), 'damaged');
  await chmod(join(broken, dbName), 0o400);
  const failed = spawnSync(bin, [broken, dest], { env: { ...process.env, HOME: home }, encoding: 'utf8' });
  assert.equal(failed.status, 1);
  await assert.rejects(readdir(dest), { code: 'ENOENT' });
  assert(!(await readdir(root)).some((name) => name.startsWith('.restore-')));
});

test('A25 restore closes first registration even for legacy backups and keeps only non-server devices', async t => {
  const { restoreBackup } = await import('./backup.ts');
  const { ConfirmStore } = await import('./confirm-store.ts');
  for (const legacy of [true, false]) {
    const dir = await temp(t), source = join(dir, '2026-12-25'), dest = join(dir, 'restored');
    await mkdir(source);
    database(join(source, dbName), 1).close();
    if (!legacy) {
      const devices = new ConfirmStore(source, Date.now);
      for (const [id, machine] of [['here', 'server'], ['away', 'another'], ['phone', undefined]]) {
        devices.add({ id: id!, kind: machine ? 'mac' : 'passkey', name: 'test', public: 'test', added_at: Date.now(), machine });
      }
      devices.close();
    }
    await restoreBackup(source, dest, false);
    const result = new ConfirmStore(dest, Date.now);
    assert.equal(result.first(1), undefined);
    assert.deepEqual(result.devices().map(d => d.id), legacy ? [] : ['away', 'phone']);
    result.close();
  }
});
