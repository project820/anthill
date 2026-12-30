import { seed } from './seed.fixture.ts';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import WebSocket from 'ws';
import { createApp } from './app.ts';

const entry = {
  at: '2026-12-14T09:00:00.000Z', title: '작업 기록', reason: '판단 근거', result: '', next: '',
  state: 'open', source: '커밋 0375949', related: [], sessions: [],
};

async function fixture(t: TestContext, withActivity = false) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'anthill-recap-')));
  const [path, other] = [join(root, 'project'), join(root, 'other')];
  const sessions = join(root, '.codex', 'sessions');
  let app: ReturnType<typeof createApp> | undefined;
  t.after(async () => {
    try { await app?.close(); }
    finally { await rm(root, { recursive: true, force: true }); }
  });
  await Promise.all([mkdir(path), mkdir(other)]);
  if (withActivity) {
    const logDir = join(sessions, '2026', '12', '14');
    await mkdir(logDir, { recursive: true });
    for (const [name, cwd] of [['first', path], ['second', other]]) {
      await writeFile(join(logDir, `${name}.jsonl`),
        JSON.stringify({ type: 'session_meta', payload: { cwd } }) + '\n' +
        JSON.stringify({ type: 'event_msg', timestamp: entry.at, payload: { type: 'task_complete' } }) + '\n');
    }
  }
  let origin: string;
  seed(join(root, 'data'));
  const start = async () => {
    app = createApp({listModels:async()=>[], dataDir: join(root, 'data'), activityHome: root, humanToken: 'recap-test-token' });
    origin = await app.listen(0, '127.0.0.1');
  };
  await start();
  async function request(route: string, body?: unknown, human = true) {
    const response = await fetch(origin + '/api/' + route, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'content-type': 'application/json', ...(human && { 'x-human-token': 'recap-test-token' }) },
      body: JSON.stringify(body),
    });
    return { status: response.status, json: await response.json() };
  }
  const otherFlow = (await request('flows', { title: '다른 프로젝트' })).json.doc.flow.id as string;
  const link = (folder: string | null, flow_id = 'f_sample') => request('projects', { path: folder, flow_id });
  assert.equal((await link(path)).status, 200);
  assert.equal((await link(other, otherFlow)).status, 200);
  return {
    get origin() { return origin; }, path, other, request, link, otherFlow,
    save: (fields: Record<string, unknown> = {}, folder = path) => request('recap', { path: folder, entry: { ...entry, ...fields } }),
    async restart() { await app?.close(); await start(); },
    hideActivity: () => rename(sessions, sessions + '-inactive'),
  };
}

test('recap requires human authorization and survives unlinking and restarting', async t => {
  const f = await fixture(t);
  assert.equal((await f.request('projects', undefined, false)).status, 403);
  assert.equal((await f.request('recap', { path: f.path, entry }, false)).status, 403);
  assert.deepEqual((await f.request('projects')).json.projects.map((project: { recap: unknown }) => project.recap), [[], []]);
  const created = await f.save();
  assert.equal(created.status, 200);
  const { id, rev, ...fields } = created.json.entry;
  assert.equal(typeof id, 'string');
  assert.ok(id);
  assert.equal(rev, 0);
  assert.deepEqual(fields, entry);
  assert.equal((await f.link(null)).status, 200);
  assert.equal((await f.save({}, f.path)).status, 404);
  await f.restart();
  assert.equal((await f.link(f.path)).status, 200);
  const { projects } = (await f.request('projects')).json;
  assert.deepEqual(projects.find((project: { path: string }) => project.path === f.path).recap, [created.json.entry]);
  assert.deepEqual(projects.find((project: { path: string }) => project.path === f.other).recap, []);
});

test('recap rejects stale concurrent edits and unknown or foreign IDs', async t => {
  const f = await fixture(t);
  const created = await f.save();
  assert.equal(created.status, 200);
  const { id, rev } = created.json.entry;
  assert.equal((await f.save({ id })).status, 409);
  assert.equal((await f.save({ id: 'made-up', rev })).status, 404);
  assert.equal((await f.save({ id, rev }, f.other)).status, 404);
  const edits = await Promise.all([f.save({ id, rev, title: '첫 수정' }), f.save({ id, rev, title: '둘째 수정' })]);
  assert.deepEqual(edits.map(edit => edit.status).sort(), [200, 409]);
  const winner = edits.find(edit => edit.status === 200)!.json.entry;
  assert.equal(winner.id, id);
  assert.equal(winner.rev, rev + 1);
  assert.deepEqual((await f.request('projects')).json.projects[0].recap, [winner]);
});

test('related records must exist in the same project and cannot form a cycle', async t => {
  const f = await fixture(t);
  const first = await f.save();
  assert.equal(first.status, 200);
  const { id, rev } = first.json.entry;
  const second = await f.save({ related: [id] });
  assert.equal(second.status, 200);
  const third = await f.save({ related: [second.json.entry.id] });
  assert.equal(third.status, 200);
  assert.equal((await f.save({ related: [id] }, f.other)).status, 400);
  assert.equal((await f.save({ related: ['missing'] })).status, 400);
  assert.equal((await f.save({ id, rev, related: [id] })).status, 400);
  assert.equal((await f.save({ id, rev, related: [third.json.entry.id] })).status, 400);
  const { recap } = (await f.request('projects')).json.projects[0];
  assert.deepEqual(recap.find((record: { id: string }) => record.id === id), first.json.entry);
  assert.equal(recap.length, 3);
});

test('malformed and oversized recap fields are rejected', async t => {
  const f = await fixture(t);
  const invalid = [
    { at: 'yesterday' }, { at: '2026-02-30T00:00:00Z' }, { title: '  ' }, { title: 'x'.repeat(5000) },
    { reason: 'x'.repeat(10_000) }, { result: null }, { next: undefined }, { state: 'pending' },
    { source: 'first\nsecond' }, { source: ' ' }, { related: {} }, { sessions: [123] },
    { related: Array(1000).fill('id') }, { rev: 0 }, { id: '' }, { id: 'x', rev: -1 },
  ];
  for (const fields of invalid) assert.equal((await f.save(fields)).status, 400, Object.keys(fields).join(', '));
  assert.equal((await f.request('recap', { path: 'x'.repeat(5000), entry })).status, 400);
  assert.deepEqual((await f.request('projects')).json.projects[0].recap, []);
});

test('the returned ISO timestamp can be sent back on an edit', async t => {
  const f = await fixture(t);
  const created = await f.save({ at: '9999-12-31T23:00:00-01:00' });
  assert.equal(created.status, 200);
  assert.equal(created.json.entry.at, '+010000-01-01T00:00:00.000Z');
  assert.equal((await f.save(created.json.entry)).status, 200);
});

test('session links are project scoped and a saved link can outlive activity indexing', { timeout: 8000 }, async t => {
  const f = await fixture(t, true);
  let firstSession: string | undefined;
  let otherSession: string | undefined;
  for (let tries = 0; tries < 100 && (!firstSession || !otherSession); tries++) {
    const { projects } = (await f.request('projects')).json;
    firstSession = projects[0].activity[0]?.id;
    otherSession = projects[1].activity[0]?.id;
    if (!firstSession || !otherSession) await delay(25);
  }
  assert.ok(firstSession && otherSession);
  const created = await f.save({ sessions: [firstSession] });
  assert.equal(created.status, 200);
  assert.equal((await f.save({ sessions: [otherSession] })).status, 400);
  await f.hideActivity();
  assert.equal((await f.link(null, f.otherFlow)).status, 200);
  assert.deepEqual((await f.request('projects')).json.projects[0].activity, []);
  assert.equal((await f.save({ sessions: [firstSession] })).status, 400);
  const { id, rev } = created.json.entry;
  const edited = await f.save({ id, rev, title: '다시 정리', sessions: [firstSession] });
  assert.equal(edited.status, 200);
  assert.deepEqual(edited.json.entry.sessions, [firstSession]);
});

test('successful recap writes notify connected project viewers', { timeout: 4000 }, async t => {
  const f = await fixture(t);
  const socket = new WebSocket(f.origin.replace('http:', 'ws:') + '/ws');
  t.after(() => socket.terminate());
  await once(socket, 'open');
  const snapshot = once(socket, 'message');
  socket.send(JSON.stringify({ type: 'hello', flow_id: 'f_sample', actor: 'recap-test' }));
  await snapshot;
  const changed = once(socket, 'message');
  assert.equal((await f.save()).status, 200);
  const [message] = await changed;
  assert.deepEqual(JSON.parse(String(message)), { type: 'projects_changed' });
});
