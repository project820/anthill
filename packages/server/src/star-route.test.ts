import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from './app.ts';
import { confirmedFetch, fakeTouch } from './confirm.fixture.ts';

test('스타 요청은 주인에게만 묻고, 모르는 대답은 받지 않는다', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'anthill-star-')), calls: string[] = [];
  const app = createApp({ touch: fakeTouch, dataDir, humanToken: 'fixture-owner', activityHome: dataDir, projectDir: dataDir, cwd: dataDir, openCodexUrl: 'http://127.0.0.1:1/v1',
    listModels: async () => [], starRun: async (args) => { calls.push(args.join(' ')); return { code: 1, stdout: '', stderr: 'no login' }; } });
  const origin = await app.listen(0);
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const owner = { 'x-human-token': 'fixture-owner' };
  const ask = async (path: string, body?: object, headers: Record<string, string> = owner) => {
    const res = await confirmedFetch(origin + '/api' + path, { method: body ? 'POST' : 'GET', headers, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() as any };
  };
  const board = '/flows/' + (await ask('/flows', { title: '공유', mode: 'concept', starter: 'practice' })).body.doc.flow.id;
  await ask(board + '/room', {});
  const guest = { 'x-editor-token': (await ask(board + '/room/members', { name: '여름' })).body.token as string };

  assert.deepEqual(await ask('/star'), { status: 200, body: { ask: false } });
  assert.equal((await ask('/star', undefined, guest)).status, 403);
  assert.equal((await ask('/star', { answer: 'star' }, guest)).status, 403);
  for (const answer of ['', 'yes', undefined, 1]) assert.equal((await ask('/star', { answer })).status, 400);
  assert.deepEqual(calls, []);
  assert.deepEqual(await ask('/star', { answer: 'star' }), { status: 200, body: { starred: false } });
  assert.deepEqual(calls, ['user --jq .login']);
});
