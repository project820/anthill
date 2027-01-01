import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AppSettings, StarAnswer } from '@aflow/core';
import { Star, type StarRun } from './star.ts';
import type { Store } from './store.ts';

const DAY = 24 * 60 * 60_000, STARRED = 'user/starred/project820/anthill';
const ok = (stdout = '') => ({ code: 0, stdout, stderr: '' }), no = (stderr: string) => ({ code: 1, stdout: '', stderr });

function fixture({ runs = 3, login = 'spring', starred = false }: { runs?: number; login?: string; starred?: boolean } = {}) {
  let kept: AppSettings['star'] | undefined, time = Date.parse('2027-01-05T00:00:00Z');
  const calls: string[] = [], at = { runs, login, starred };
  const store = { completedRuns: () => at.runs, setting: () => kept, setSetting: (_: 'star', value: AppSettings['star']) => { kept = value; } } as unknown as Store;
  const run: StarRun = async (args) => {
    calls.push(args.join(' '));
    if (args[0] === 'user') return at.login ? ok(at.login + '\n') : no('To get started with GitHub CLI, please run:  gh auth login');
    assert.equal(args.at(-1), STARRED);
    if (args.includes('PUT')) { at.starred = true; return ok(); }
    if (args.includes('DELETE')) { at.starred = false; return ok(); }
    return at.starred ? ok() : no('gh: Not Found (HTTP 404)');
  };
  return { star: new Star(store, () => time, run), at, calls, wait: (days: number) => { time += days * DAY; } };
}

test('세 번째 실행이 끝난 뒤에 묻고, 누르기 전에는 GitHub에 묻지 않는다', async () => {
  const { star, at, calls } = fixture({ runs: 2 });
  assert.deepEqual(star.state(), { ask: false });
  at.runs = 3;
  assert.deepEqual(star.state(), { ask: true });
  await star.answer('later');
  assert.deepEqual(calls, []);
});

test('나중에를 누르면 14일 뒤 한 번만 더 묻는다', async () => {
  const { star, wait } = fixture();
  await star.answer('later');
  wait(13); assert.equal(star.state().ask, false);
  wait(1); assert.equal(star.state().ask, true);
  await star.answer('later');
  wait(400); assert.equal(star.state().ask, false);
});

test('두 창에서 나중에를 눌러도 한 번으로 치고, 14일 뒤 다시 묻는다', async () => {
  const { star, wait } = fixture();
  await star.answer('later'); await star.answer('later');
  wait(14); assert.equal(star.state().ask, true);
});

for (const answer of ['never', 'opened'] as StarAnswer[]) test(answer + ' 뒤에는 다시 묻지 않는다', async () => {
  const { star, wait } = fixture();
  await star.answer(answer);
  wait(400); assert.equal(star.state().ask, false);
});

test('누르면 이 Mac의 GitHub 계정으로 스타를 주고, 바로 취소할 수 있다', async () => {
  const { star, at } = fixture();
  assert.deepEqual(await star.answer('star'), { starred: true, account: 'spring', already: false });
  assert.equal(at.starred, true);
  assert.equal(star.state().ask, false);
  assert.deepEqual(await star.answer('undo'), { starred: false });
  assert.equal(at.starred, false);
  assert.equal(star.state().ask, false);
});

test('여기서 준 스타는 다시 눌러도 취소할 수 있다', async () => {
  const { star, at } = fixture();
  await star.answer('star');
  assert.deepEqual(await star.answer('star'), { starred: true, account: 'spring', already: false });
  await star.answer('undo');
  assert.equal(at.starred, false);
});

test('이미 준 스타는 그대로 두고 취소하지 않는다', async () => {
  const { star, at, calls } = fixture({ starred: true });
  assert.deepEqual(await star.answer('star'), { starred: true, account: 'spring', already: true });
  await assert.rejects(star.answer('undo'), /여기서 누른 스타가 없습니다/);
  assert.equal(at.starred, true);
  assert.ok(!calls.some((call) => /PUT|DELETE/.test(call)));
});

test('계정이 바뀌었으면 취소하지 않는다', async () => {
  const { star, at } = fixture();
  await star.answer('star');
  at.login = 'autumn';
  await assert.rejects(star.answer('undo'), /취소하지 못했습니다/);
  assert.equal(at.starred, true);
});

test('GitHub 로그인이 없으면 바꾸지 않고, 화면이 GitHub 페이지를 권하게 한다', async () => {
  const { star, calls } = fixture({ login: '' });
  assert.deepEqual(await star.answer('star'), { starred: false });
  assert.equal(calls.length, 1);
  assert.equal(star.state().ask, true);
});
