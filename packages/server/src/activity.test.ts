import assert from 'node:assert/strict';
import { appendFile, mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { Activity, type ActivityRow } from './activity.ts';

const at = '2026-12-14T00:00:00.000Z';
const later = '2026-12-14T00:01:00Z';
const line = (value: unknown) => JSON.stringify(value) + '\n';

async function until(check: () => boolean) {
  for (let tries = 0; tries < 100; tries++) {
    if (check()) return;
    await delay(25);
  }
  assert.ok(check(), 'activity did not reach the expected state');
}

test('collects only matching projects, checkpoints complete records and resumes without duplicate counts', async () => {
  const home = await mkdtemp(join(tmpdir(), 'anthill-activity-'));
  const parent = join(home, 'private-project');
  const child = join(parent, 'child');
  const outside = parent + '-other';
  const data = join(home, 'data');
  const codex = join(home, '.codex', 'sessions', '2026', '12', '14');
  const claudeRoot = join(home, '.claude', 'projects');
  const claude = join(claudeRoot, parent.replace(/[^a-zA-Z0-9]/g, '-'));
  const unmatched = join(claudeRoot, 'unrelated-slug');
  let activity: Activity | undefined;
  const changes: string[] = [];
  try {
    await mkdir(codex, { recursive: true });
    await mkdir(claude, { recursive: true });
    await mkdir(unmatched, { recursive: true });
    await writeFile(join(unmatched, 'ignored.jsonl'), line({ timestamp: at, cwd: child, type: 'user' }));
    const source = join(codex, 'session.jsonl');
    const meta = (cwd: string) => line({ type: 'session_meta', payload: { cwd } });
    const start = line({ timestamp: at, type: 'event_msg', payload: { type: 'task_started' } }) + line({type:'turn_context',payload:{cwd:child}});
    const call = line({
      timestamp: later, type: 'response_item',
      payload: { type: 'function_call', name: 'exec_command', arguments: 'secret command' },
    });
    await writeFile(source, meta(join(child, 'subdir')) + start + call.slice(0, -1));
    await writeFile(join(codex, 'outside.jsonl'), meta(outside) + call);
    await writeFile(join(claude, 'session.jsonl'),
      line({ timestamp: at, cwd: outside, type: 'user', message: { content: 'outside prompt' } }) +
      line({ timestamp: at, cwd: parent, type: 'user', message: { content: 'private prompt' } }) +
      line({ timestamp: later, cwd: parent, type: 'assistant', message: { content: [
        { type: 'tool_use', name: 'mcp__private_server__private_tool', input: { path: 'private argument' } },
      ] } }));
    activity = new Activity(data, project => changes.push(project), home);
    activity.configure([parent, child]);
    await until(() => activity!.list(child)[0]?.count === 1 && activity!.list(parent)[0]?.count === 2 && new Set(changes).size === 2);
    assert.deepEqual(activity.list(parent).map(({ harness, status, event, count }) =>
      ({ harness, status, event, count })), [{ harness: 'claude', status: 'active', event: 'mcp', count: 2 }]);
    assert.equal(activity.list(child).length, 1);
    assert.deepEqual(activity.list(outside), []);
    assert.deepEqual(new Set(changes), new Set([parent, child]));
    activity.close();

    activity = new Activity(data, () => {}, home);
    activity.configure([parent, child]);
    const row = activity.list(child)[0];
    assert.equal(row.count, 1);
    await appendFile(source, '\n');
    await until(() => activity!.list(child)[0]?.count === 2);
    assert.deepEqual(activity.list(child), [{
      ...row, event: 'shell', at: '2026-12-14T00:01:00.000Z', count: 2,
      trail: [{ event: 'start', at }, { event: 'shell', at: '2026-12-14T00:01:00.000Z' }],
    }]);
    const saved = await readFile(join(data, 'activity-v1.db'), 'utf8');
    assert.doesNotMatch(saved, /private-project|secret command|private prompt|private_server|private argument|outside prompt|session\.jsonl/);

    activity.configure([parent]);
    assert.deepEqual(activity.list(child), []);
    await until(() => activity!.list(parent).length === 2);
    activity.configure([parent, child]);
    assert.equal(activity.list(parent).some(item => item.harness === 'codex'), false);
    await until(() => activity!.list(child)[0]?.count === 2);

    const completion = line({
      timestamp: '2026-12-14T00:02:00Z', type: 'event_msg',
      payload: { type: 'task_complete', body: 'secret'.repeat(32_000) },
    });
    await appendFile(source, completion);
    await until(() => activity!.list(child)[0]?.count === 3);
    assert.equal(activity.list(child)[0].status, 'completed');
    await appendFile(source,line({ timestamp:at,type:'event_msg',payload:{type:'task_started'}})+line({type:'turn_context',payload:{cwd:outside}})+call+
      line({type:'turn_context',payload:{cwd:child}}));
    await delay(350);
    assert.equal(activity.list(child)[0].count,3);

    const disabledChanges: string[] = [];
    activity.close();
    activity = new Activity(data, project => disabledChanges.push(project), home);
    activity.configure([parent, child]);
    await delay(100);
    activity.configure([]);
    await appendFile(source, start);
    await appendFile(join(unmatched, 'ignored.jsonl'), line({ timestamp: later, cwd: child, type: 'user' }));
    await delay(200);
    assert.deepEqual(disabledChanges, []);
    assert.deepEqual(activity.list(child), []);
    activity.configure([parent, child]);
    await until(() => activity!.list(child)[0]?.count === 4);
    assert.equal(activity.list(child).length, 1);
    activity.close();
    await rm(source);
    activity = new Activity(data, () => {}, home);
    activity.configure([parent, child]);
    assert.equal(activity.list(child)[0].count, 4);
    await appendFile(join(codex,'outside.jsonl'),line({type:'turn_context',payload:{cwd:child}})+call);
    await until(()=>activity!.list(child).length===2);
    assert.deepEqual(activity.list(child).map(item=>item.count).sort(),[1,4]);
  } finally {
    activity?.close();
    await rm(home, { recursive: true, force: true });
  }
});

test('backfills recent files before older files', async () => {
  const home = await mkdtemp(join(tmpdir(), 'anthill-order-'));
  const cwd = join(home, 'project');
  const codex = join(home, '.codex', 'sessions', '2026', '12', '14');
  const batches: ActivityRow[][] = [];
  const activity = new Activity(join(home, 'data'), () => batches.push(activity.list(cwd)), home);
  try {
    await mkdir(codex, { recursive: true });
    for (let index = 0; index < 12; index++) {
      const path = join(codex, `session-${index}.jsonl`);
      const timestamp = new Date(Date.parse(at) + index * 1000);
      await writeFile(path, line({ type: 'session_meta', payload: { cwd } }) +
        line({ timestamp, type: 'event_msg', payload: { type: 'task_started' } })+line({type:'turn_context',payload:{cwd}}));
      await utimes(path, timestamp, timestamp);
    }
    activity.configure([cwd]);
    await until(() => batches.length >= 1);
    assert.equal(batches[0].length, 8);
    assert.equal(batches[0][0].at, '2026-12-14T00:00:11.000Z');
    assert.equal(batches[0][7].at, '2026-12-14T00:00:04.000Z');
    await until(() => activity.list(cwd).length === 12);
  } finally {
    activity.close();
    await rm(home, { recursive: true, force: true });
  }
});

test('retains the latest twelve sanitized activity events in time order across restart', async () => {
  const home = await mkdtemp(join(tmpdir(), 'anthill-trail-'));
  const cwd = join(home, 'project');
  const dir = join(home, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
  const data = join(home, 'data');
  let activity = new Activity(data, () => {}, home);
  const timestamp = (second: number) => new Date(Date.parse(at) + second * 1000).toISOString();
  try {
    await mkdir(dir, { recursive: true });
    const events = Array.from({ length: 16 }, (_, second) => line({
      cwd,
      timestamp: timestamp(second),
      type: 'assistant',
      message: { content: [{
        type: 'tool_use',
        name: second % 2 ? 'Read' : 'mcp__secret_server__secret_tool',
        input: { path: '/private/file', command: 'secret argument' },
      }] },
    })).reverse();
    await writeFile(join(dir, 'session.jsonl'), events.join(''));
    activity.configure([cwd]);
    await until(() => activity.list(cwd)[0]?.count === 16);

    const expected = Array.from({ length: 12 }, (_, index) => ({
      event: index % 2 ? 'read' : 'mcp',
      at: timestamp(index + 4),
    }));
    const row = activity.list(cwd)[0];
    assert.deepEqual(row.trail, expected);
    assert.equal(row.at, timestamp(15));
    row.trail![0].event = 'mutated';
    assert.deepEqual(activity.list(cwd)[0].trail, expected);
    assert.doesNotMatch(await readFile(join(data, 'activity-v1.db'), 'utf8'), /secret|private\/file/);

    activity.close();
    activity = new Activity(data, () => {}, home);
    activity.configure([cwd]);
    assert.deepEqual(activity.list(cwd)[0].trail, expected);
    assert.equal(activity.list(cwd)[0].count, 16);
  } finally {
    activity.close();
    await rm(home, { recursive: true, force: true });
  }
});

test('joins Codex titles and parent rows onto existing checkpoints and publishes renames', async () => {
  const home = await mkdtemp(join(tmpdir(), 'anthill-codex-titles-'));
  const data = join(home, 'data');
  const project = join(home, 'project');
  const nested = join(project, 'nested');
  const codex = join(home, '.codex');
  const dir = join(codex, 'sessions', '2026', '12', '14');
  const id = (n: number) => `019b0000-0000-7000-8000-${String(n).padStart(12, '0')}`;
  const main = join(dir, 'nonstandard-main.jsonl');
  const agent = join(dir, `rollout-${id(2)}.jsonl`);
  const side = join(dir, `rollout-${id(1)}-side-${id(3)}.jsonl`);
  const other = join(dir, `rollout-${id(4)}.jsonl`);
  const headerOnly = join(dir, 'nonstandard-header.jsonl');
  const duplicateMain = join(dir, `copy-${id(1)}.jsonl`);
  const duplicateAgent = join(dir, `copy-${id(2)}.jsonl`);
  const dbPath = join(data, 'activity-v1.db');
  const index = join(codex, 'session_index.jsonl');
  const start = '2026-12-13T23:58:00.000Z';
  const rollout = (cwd: string, threadId: string | undefined, time: string) =>
    line({ type: 'session_meta', timestamp: start, payload: { cwd, id: threadId } }) +
    line({ type: 'event_msg', timestamp: time, payload: { type: 'user_message', body: 'private fixture prompt' } });
  const changes: string[] = [];
  let activity = new Activity(data, path => changes.push(path), home);
  try {
    await mkdir(dir, { recursive: true });
    await writeFile(main, rollout(project, id(1), at));
    await writeFile(agent, rollout(project, id(2), later));
    await writeFile(side, rollout(project, id(1), '2026-12-14T00:03:00Z'));
    await writeFile(other, rollout(nested, id(4), at));
    const longHeader = line({ type: 'session_meta', timestamp: start, payload: {
      ignored: 'x'.repeat(300_000), cwd: project, id: id(5),
    } });
    await writeFile(headerOnly, longHeader + line({
      type: 'event_msg', timestamp: '2026-12-14T00:04:00Z', payload: { type: 'user_message' },
    }));
    await writeFile(duplicateMain, rollout(project, undefined, '2026-12-14T00:05:00Z'));
    await writeFile(duplicateAgent, rollout(project, undefined, '2026-12-14T00:06:00Z'));
    activity.configure([project, nested]);
    await until(() => activity.list(project).length === 6 && activity.list(nested).length === 1);
    const before = activity.list(project);
    activity.close();
    const checkpoint = await readFile(dbPath);

    const unsupported = new DatabaseSync(join(codex, 'state_7.sqlite'));
    unsupported.exec('CREATE TABLE threads (id TEXT PRIMARY KEY, title TEXT)');
    unsupported.close();
    const state = new DatabaseSync(join(codex, 'state_6.sqlite'));
    try {
      state.exec(`
        CREATE TABLE threads (
          id TEXT PRIMARY KEY, cwd TEXT, rollout_path TEXT, title TEXT, first_user_message TEXT,
          agent_role TEXT, agent_nickname TEXT, attached_thread_parent_id TEXT, created_at_ms INTEGER
        );
        CREATE TABLE thread_spawn_edges (child_thread_id TEXT, parent_thread_id TEXT, status TEXT);
      `);
      const thread = state.prepare('INSERT INTO threads VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
      thread.run(id(1), project, main, 'private fallback title', 'private first message', null, null, null, Date.parse(start));
      thread.run(id(2), project, agent, 'private fallback title', 'private first message', 'reviewer', 'Juniper', null, null);
      thread.run(id(3), project, join(dir, 'previous-name.jsonl'), 'private fallback title', '', null, null, id(1), null);
      thread.run(id(4), nested, other, 'private fallback title', '', null, null, null, null);
      const edge = state.prepare('INSERT INTO thread_spawn_edges VALUES (?, ?, ?)');
      edge.run(id(2), id(1), 'closed');
      edge.run(id(4), id(1), 'open');
    } finally {
      state.close();
    }
    const title = (id: string, name: string, updated_at = later) => line({ id, thread_name: name, updated_at });
    await writeFile(index, title(id(1), 'Main latest') + title(id(1), 'Main stale', at) +
      title(id(3), 'Side explicit') + title(id(5), 'Header explicit'));
    changes.length = 0;
    activity = new Activity(data, path => changes.push(path), home);
    activity.configure([project, nested]);
    await until(() => activity.list(project).some(row => row.title === 'Main latest') &&
      activity.list(project).some(row => row.title === 'Side explicit') &&
      activity.list(project).some(row => row.title === 'Header explicit'));
    const rows = activity.list(project);
    const parent = rows.find(row => row.title === 'Main latest')!;
    assert.deepEqual(parent, { ...before[5], title: 'Main latest', titleSource: 'codex', startedAt: start });
    assert.deepEqual(rows.find(row => row.title === 'Juniper'), {
      ...before[4], title: 'Juniper', titleSource: 'agent', role: 'reviewer', nickname: 'Juniper',
      startedAt: start, parentId: parent.id,
    });
    assert.deepEqual(rows.slice(0, 2).map(({ startedAt, ...row }) => row),
      before.slice(0, 2).map(({ startedAt, ...row }) => row));
    assert.equal(rows.filter(row => row.parentId === parent.id).length, 2);
    assert.equal(rows.find(row => row.title === 'Side explicit')?.parentId, parent.id);
    assert.equal(rows.find(row => row.title === 'Header explicit')?.id, before[2].id);
    assert.equal(activity.list(nested)[0].parentId, undefined);
    assert.equal(activity.list(nested)[0].title, undefined);
    assert.doesNotMatch(JSON.stringify(rows), /private|nonstandard|019b0000/);
    assert.deepEqual(await readFile(dbPath), checkpoint);
    assert.ok(changes.includes(project));

    changes.length = 0;
    await appendFile(index, title(id(1), 'Main renamed', '2026-12-14T00:05:00Z'));
    await until(() => activity.list(project).some(row => row.title === 'Main renamed'));
    assert.deepEqual(changes, [project]);
    assert.equal(activity.list(project).find(row => row.title === 'Main renamed')?.id, parent.id);
    assert.deepEqual(await readFile(dbPath), checkpoint);

    const liveState = new DatabaseSync(join(codex, 'state_6.sqlite'));
    try {
      liveState.exec('PRAGMA journal_mode = WAL');
      liveState.prepare('UPDATE threads SET agent_role = ? WHERE id = ?').run('updated reviewer', id(2));
      await appendFile(index, title(id(1), 'Later rename', '2026-12-14T00:07:00Z'));
      await until(() => activity.list(project).some(row => row.title === 'Later rename'));
      await until(() => activity.list(project).some(row => row.role === 'updated reviewer'));
      assert.deepEqual(await readFile(dbPath), checkpoint);
    } finally {
      liveState.close();
    }
  } finally {
    activity.close();
    await rm(home, { recursive: true, force: true });
  }
});

test('enriches fifteen cached rows in the first notification ahead of newer unrelated rollouts', async () => {
  const home = await mkdtemp(join(tmpdir(), 'anthill-title-priority-'));
  const project = join(home, 'project');
  const data = join(home, 'data');
  const codex = join(home, '.codex');
  const dir = join(codex, 'sessions', '2026', '12', '14');
  const rollout = (cwd: string, id: string) => line({ type: 'session_meta', payload: { cwd, id } }) +
    line({ type: 'event_msg', timestamp: at, payload: { type: 'user_message' } });
  const indexed: string[] = [];
  const notifications: number[] = [];
  let activity = new Activity(data, () => {}, home);
  try {
    await mkdir(dir, { recursive: true });
    const db = new DatabaseSync(join(codex, 'state_5.sqlite'));
    try {
      db.exec('CREATE TABLE threads (id TEXT PRIMARY KEY, cwd TEXT, rollout_path TEXT, created_at_ms INTEGER)');
      const insert = db.prepare('INSERT INTO threads VALUES (?, ?, ?, ?)');
      for (let i = 0; i < 15; i++) {
        const id = `fixture-${i}`;
        const path = join(dir, id + '.jsonl');
        await writeFile(path, rollout(project, id));
        await utimes(path, new Date(at), new Date(at));
        insert.run(id, project, path, Date.parse(at));
        indexed.push(line({ id, thread_name: `Fixture ${i}` }));
      }
    } finally {
      db.close();
    }
    activity.configure([project]);
    await until(() => activity.list(project).length === 15);
    activity.close();
    const checkpoint = await readFile(join(data, 'activity-v1.db'));
    for (let i = 0; i < 42; i++) {
      await writeFile(join(dir, `unrelated-${i}.jsonl`), rollout(join(home, 'outside'), `outside-${i}`));
    }
    await writeFile(join(codex, 'session_index.jsonl'), indexed.join(''));
    activity = new Activity(data, () => notifications.push(activity.list(project).filter(row => row.title).length), home);
    activity.configure([project]);
    assert.equal(activity.list(project).length, 15);
    await until(() => notifications.length > 0);
    assert.equal(notifications[0], 15);
    assert.deepEqual(await readFile(join(data, 'activity-v1.db')), checkpoint);
    activity.close();

    // A first connection also indexes the known project ahead of newer unrelated files.
    activity = new Activity(join(home, 'fresh-data'), () => {}, home);
    activity.configure([project]);
    await until(() => activity.list(project).filter(row => row.title).length === 15);
  } finally {
    activity.close();
    await rm(home, { recursive: true, force: true });
  }
});

test('backfills explicit Claude titles without changing existing rows or using prompts', async () => {
  const home = await mkdtemp(join(tmpdir(), 'anthill-claude-titles-'));
  const cwd = join(home, 'project');
  const other = join(home, 'other');
  const data = join(home, 'data');
  const dir = join(home, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
  const tail = join(dir, 'explicit.jsonl');
  const indexed = join(dir, 'indexed.jsonl');
  const opaque = join(dir, 'opaque.jsonl');
  const shared = join(dir, 'shared.jsonl');
  const conflict = join(dir, 'conflict.jsonl');
  const index = join(dir, 'sessions-index.json');
  const event = (timestamp: string, project = cwd) =>
    line({ type: 'user', timestamp, cwd: project, message: { content: 'private fixture prompt' } });
  const changed: string[] = [];
  let activity = new Activity(data, path => changed.push(path), home);
  try {
    await mkdir(dir, { recursive: true });
    await writeFile(tail, event(at) + line({ type: 'ignored', data: 'x'.repeat(150_000) }) +
      line({ type: 'ai-title', sessionId: 'explicit', aiTitle: 'Generated fixture title' }));
    await writeFile(indexed, event(later));
    await writeFile(opaque, event('2026-12-14T00:02:00Z') +
      line({ type: 'user', title: 'private generic name', customTitle: 'private generic title' }));
    await writeFile(conflict, event('2026-12-14T00:04:00Z'));
    await writeFile(shared, event(at, other) + event(at) +
      line({ type: 'custom-title', sessionId: 'shared', customTitle: 'Other project title' }));
    activity.configure([cwd, other]);
    await until(() => activity.list(cwd).length === 5 && activity.list(cwd).some(row => row.title === 'Generated fixture title'));
    activity.close();
    const dbPath = join(data, 'activity-v1.db');
    const checkpoint = await readFile(dbPath);
    await writeFile(index, JSON.stringify({ originalPath: cwd, entries: [
      { sessionId: 'indexed', fullPath: indexed, customTitle: 'Indexed fixture title', created: at },
      { sessionId: 'opaque', firstPrompt: 'private index prompt', summary: 'private index summary' },
      { sessionId: 'conflict', fullPath: conflict, projectPath: other, customTitle: 'Wrong project index title', created: at },
      { sessionId: 'shared', fullPath: shared, projectPath: cwd, customTitle: 'Wrong first folder index title', created: at },
    ] }));

    changed.length = 0;
    activity = new Activity(data, path => changed.push(path), home);
    activity.configure([cwd, other]);
    await until(() => activity.list(cwd).some(row => row.title === 'Indexed fixture title') &&
      activity.list(cwd).some(row => row.title === 'Generated fixture title'));
    const rows = activity.list(cwd);
    assert.deepEqual(rows.map(row => row.count), [1, 1, 1, 1, 1]);
    assert.equal(rows[0].title, undefined);
    assert.equal(rows[0].startedAt, undefined);
    assert.equal(rows.find(row => row.title === 'Indexed fixture title')?.startedAt, at);
    assert.equal(rows.find(row => row.title === 'Generated fixture title')?.startedAt, undefined);
    assert.equal(rows.filter(row => row.titleSource === 'claude').length, 2);
    assert.equal(activity.list(other)[0].title, 'Other project title');
    assert.equal(activity.list(other)[0].startedAt, undefined);
    assert.deepEqual(await readFile(dbPath), checkpoint);
    assert.ok(changed.includes(cwd));
    assert.doesNotMatch(JSON.stringify(rows), /private|Other project title/);

    await appendFile(tail, line({ type: 'custom-title', sessionId: 'explicit', customTitle: 'Custom fixture title' }) +
      line({ type: 'custom-title', sessionId: 'different', customTitle: 'Wrong fixture title' }));
    await until(() => activity.list(cwd).some(row => row.title === 'Custom fixture title'));
    assert.equal(activity.list(cwd).find(row => row.title === 'Custom fixture title')?.count, 1);
    assert.doesNotMatch(await readFile(dbPath, 'utf8'), /fixture title|private|\.jsonl/);
  } finally {
    activity.close();
    await rm(home, { recursive: true, force: true });
  }
});

test('tails new Claude activity before recovering a title from a large existing checkpoint', async () => {
  const home = await mkdtemp(join(tmpdir(), 'anthill-claude-live-'));
  const cwd = join(home, 'project');
  const data = join(home, 'data');
  const dir = join(home, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
  const path = join(dir, 'session.jsonl');
  const event = (timestamp: string) => line({ type: 'user', cwd, timestamp });
  const observed: ActivityRow[] = [];
  let activity = new Activity(data, () => {}, home);
  try {
    await mkdir(dir, { recursive: true });
    await writeFile(path, event(at) + line({ type: 'ignored', data: 'x'.repeat(390_000) }) +
      line({ type: 'custom-title', customTitle: 'Historical fixture title' }));
    activity.configure([cwd]);
    await until(() => activity.list(cwd)[0]?.title === 'Historical fixture title');
    const previous = activity.list(cwd)[0];
    activity.close();

    await appendFile(path, event(later));
    activity = new Activity(data, () => observed.push(activity.list(cwd)[0]), home);
    activity.configure([cwd]);
    await until(() => observed.some(row => row.count === 2));
    const live = observed.find(row => row.count === 2)!;
    assert.equal(live.id, previous.id);
    assert.equal(live.title, undefined);
    // Live activity and historical metadata share an ID but not an offset.
    await appendFile(path, event(later));
    await until(() => activity.list(cwd)[0]?.title === 'Historical fixture title' && activity.list(cwd)[0]?.count === 3);
    assert.ok(observed.every(row=>row.id===previous.id));
  } finally {
    activity.close();
    await rm(home, { recursive: true, force: true });
  }
});
