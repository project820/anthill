import { confirmedFetch, fakeTouch } from './confirm.fixture.ts';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { CommandError, SUBMARINE_CONTEXT_SCOPE, normalizeNode, type FlowDoc, type Op, type SubmarineContextRequest, type SubmarineMemoryEvent } from '@aflow/core';
import { createSubmarineApi, SubmarineError } from '../../web/src/submarineApi.ts';
import { createApp } from './app.ts';
import { seed } from './seed.fixture.ts';
import { guestToken, screenAt } from './session.fixture.ts';
import type { Reason } from './submarine-context-route.ts';
import { LunaError } from './submarine-luna.ts';

/** The way to the model: who may ask, about what, and which answers still count. What it says has its own tests. */
function board(id: string): FlowDoc {
  const at = '2026-12-26T00:00:00.000Z';
  return { flow: { id, title: '케이크 예약', layout: 'LR', rev: 0, created_at: at, updated_at: at, mode: 'concept', arrange: 'free' }, nodes: [normalizeNode({ id: 'take', kind: 'draft', title: '예약 받기' })], edges: [] };
}
type Asked = Parameters<Reason>[0];
const says = (more: object = {}) => ({ kind: 'answer', text: '1. 입금 확인 2. 제작 일정', focus: ['take'], model: 'gpt-6-luna', elapsedMs: 5, ...more }) as Awaited<ReturnType<Reason>>;
const request = (more: Partial<SubmarineContextRequest> = {}): SubmarineContextRequest => ({ rev: 0, text: '어떤 단계가 빠졌어?', focus: ['take'], history: [], ...more });

async function fixture(t: TestContext, reason: Reason = async () => says(), { luna = true, submarine = true, mostMs = undefined as number | undefined } = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'aflow-context-')), asked: Asked[] = [];
  seed(dataDir, board('f_cake'), board('f_other'));
  const app = createApp({ touch: fakeTouch, listModels: async () => [], dataDir, humanToken: 'test-token', submarine, submarineLuna: luna, submarineContextMs: mostMs, submarineReason: (input) => { asked.push(input); return reason(input); } });
  const origin = await app.listen(0, '127.0.0.1');
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const token = guestToken(dataDir);
  const post = async (path: string, body: unknown, screen = true) => {
    const response = await fetch(origin + '/api/flows/' + path, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...(screen && { ...screenAt(origin), 'x-human-token': token }) } });
    return { status: response.status, json: await response.json() };
  };
  const window = (id = 'w1') => createSubmarineApi({ actor: '나', token }, id, (url, init) => {
    const headers = new Headers(init?.headers), { referrerPolicy: _, ...rest } = init!;
    headers.set('origin', origin); headers.set('sec-fetch-site', 'same-origin');
    return fetch(origin + String(url), { ...rest, headers });
  });
  const api = window(), rev = async () => (await (await fetch(origin + '/api/flows/f_cake', { headers: { 'x-human-token': 'test-token' } })).json()).doc.flow.rev as number;
  const edit = async (...ops: Op[]) => assert.equal((await post('f_cake/ops', { ops })).status, 200);
  return { app, api, asked, window, post, rev, edit, ask: (more = {}, signal = new AbortController().signal) => api.context(request(more), signal) };
}
const refused = (code: string) => (error: unknown) => { assert.ok(error instanceof SubmarineError, String(error)); assert.equal(error.code, code, error.message); return true; };
/** A model that answers when it is told to. It does not care about being stopped, as a bad one would. */
function slow() {
  const waiting: { input: Asked; answer: (result?: ReturnType<typeof says>) => void }[] = [];
  let came = () => {};
  return { waiting, reason: ((input) => new Promise((done) => { waiting.push({ input, answer: (result = says()) => done(result) }); came(); })) as Reason,
    async until(count: number) { while (waiting.length < count) await new Promise<void>((done) => { came = done; }); return waiting[count - 1]; } };
}

test('켜고 동의한 세션의 질문에 서버가 읽은 보드로 답하고 아무것도 저장하지 않는다', async (t) => {
  const f = await fixture(t);
  assert.equal((await f.api.status('f_cake')).luna, true);
  await f.api.start('f_cake');
  f.api.allowContext(true);
  const history = [{ role: 'user' as const, text: '케이크 예약 과정을 정리하고 싶어' }];
  assert.deepEqual(await f.ask({ history }), says());
  assert.deepEqual([f.asked.length, f.asked[0].doc.flow.id, f.asked[0].doc.nodes[0].title, f.asked[0].request], [1, 'f_cake', '예약 받기', request({ history })]);
  assert.equal(await f.rev(), 0);
});

test('제안은 그대로 저장되지 않고 기존 미리보기와 확정을 거친다', async (t) => {
  const command = { type: 'add', kind: 'draft', title: '입금 확인', after: 'take' } as const;
  const f = await fixture(t, async () => says({ kind: 'propose', command }));
  await f.api.start('f_cake'); f.api.allowContext(true);
  const result = await f.ask();
  assert.deepEqual([result.command, await f.rev()], [command, 0]);
  const proposal = await f.api.propose(result.command!, 0);
  assert.equal(await f.rev(), 0);
  await f.api.confirm(proposal);
  assert.equal(await f.rev(), 1);
});

test('두 설정 가운데 하나라도 없으면 주소도 표시도 없다', async (t) => {
  for (const more of [{ luna: false }, { submarine: false }]) {
    const f = await fixture(t, undefined, more);
    assert.equal((await f.api.status('f_cake')).luna, undefined);
    assert.equal((await f.post('f_cake/submarine/context', { consent: SUBMARINE_CONTEXT_SCOPE })).status, 404);
    assert.equal(f.asked.length, 0);
  }
});

test('동의가 없으면 화면도 서버도 모델에 묻지 않고, 동의는 다시 켠 세션으로 넘어가지 않는다', async (t) => {
  const f = await fixture(t);
  assert.throws(() => f.api.allowContext(true), refused('stale_session'));
  const { session_id, epoch } = await f.api.start('f_cake');
  await assert.rejects(f.ask(), refused('consent'));
  // true is what a tab from before sends: it was asked about less than what goes out now.
  for (const consent of [undefined, false, true, 'true', SUBMARINE_CONTEXT_SCOPE - 1, String(SUBMARINE_CONTEXT_SCOPE)]) {
    const answer = await f.post('f_cake/submarine/context', { session_id, epoch, consent, request: request() });
    assert.deepEqual([answer.status, answer.json.code], [403, 'consent']);
  }
  f.api.allowContext(true); await f.ask();
  f.api.allowContext(false); await assert.rejects(f.ask(), refused('consent'));
  f.api.allowContext(true); await f.api.start('f_cake');
  await assert.rejects(f.ask(), refused('consent'));
  assert.equal(f.asked.length, 1);
});

test('화면이 아니거나, 남의 세션이거나, 다른 보드이거나, 공유했거나, 형식이 틀린 요청은 모델에 닿지 않는다', async (t) => {
  const f = await fixture(t), { session_id, epoch } = await f.api.start('f_cake'), body = { session_id, epoch, consent: SUBMARINE_CONTEXT_SCOPE, request: request() };
  const tries: [string, unknown, boolean, number, string | undefined][] = [
    ['f_cake', body, false, 403, undefined],
    ['f_cake', { ...body, session_id: 'other' }, true, 409, 'stale_session'],
    ['f_other', body, true, 409, 'stale_session'],
    ['f_cake', { ...body, epoch: 0 }, true, 400, 'invalid'],
    ['f_cake', { ...body, url: 'http://example.com' }, true, 400, 'invalid'],
    ['f_cake', { ...body, request: { ...request(), doc: {} } }, true, 400, 'invalid'],
    ['f_cake', { ...body, request: { ...request(), text: '' } }, true, 400, 'invalid'],
    ['f_cake', { ...body, request: request({ rev: 3 }) }, true, 409, 'conflict'],
  ];
  for (const [id, given, screen, status, code] of tries) {
    const answer = await f.post(id + '/submarine/context', given, screen);
    assert.deepEqual([answer.status, answer.json.code], [status, code], JSON.stringify(given));
  }
  assert.equal((await f.post('f_cake/room', {})).status, 403);
  assert.equal(f.asked.length, 0);
});

test('중지, 중단, 동의 해제, 화면의 취소, 새 질문은 모델을 끊고 늦은 답을 버린다', async (t) => {
  const ends: [string, (f: Awaited<ReturnType<typeof fixture>>, own: AbortController) => unknown, string][] = [
    ['중단', (f) => f.api.interrupt(), 'stale_epoch'], ['끄기', (f) => f.api.stop(), 'stale_epoch'],
    ['해제', (f) => f.api.allowContext(false), 'stale_epoch'], ['취소', (_, own) => own.abort(), 'stale_epoch'],
    ['다시 켜기', (f) => f.api.start('f_cake'), 'stale_epoch'], ['다른 창', (f) => f.window('w2').start('f_cake', { takeOver: true }), 'stale_session'],
  ];
  for (const [name, end, code] of ends) await t.test(name, async (t) => {
    const model = slow(), f = await fixture(t, model.reason), own = new AbortController();
    await f.api.start('f_cake'); f.api.allowContext(true);
    const answer = assert.rejects(f.ask({}, own.signal), refused(code)), { input, answer: late } = await model.until(1);
    const stopped = new Promise<void>((done) => input.signal.addEventListener('abort', () => done(), { once: true }));
    await end(f, own);
    await answer; await stopped;
    late(says({ text: '늦은 답' }));
  });
  await t.test('새 질문', async (t) => {
    const model = slow(), f = await fixture(t, model.reason);
    await f.api.start('f_cake'); f.api.allowContext(true);
    const first = assert.rejects(f.ask(), refused('stale_epoch')), old = await model.until(1), second = f.ask({ text: '아니 그건 그대로 두고' });
    await first;
    if (!old.input.signal.aborted) await new Promise<void>((done) =>
      old.input.signal.addEventListener('abort', () => done(), { once: true }));
    // The mock ignores abort. Settle it before waiting for the next call to take the shared model slot.
    old.answer(says({ text: '늦은 답' }));
    const next = await model.until(2);
    assert.deepEqual([old.input.signal.aborted, next.input.signal.aborted], [true, false]);
    next.answer(says({ text: '새 답' }));
    assert.equal((await second).text, '새 답');
  });
});

test('화면이 끊지 않아도 서버는 중단된 작업의 답과 그사이 바뀌거나 공유된 보드의 답을 주지 않는다', async (t) => {
  const model = slow(), f = await fixture(t, model.reason), { session_id } = await f.api.start('f_cake');
  const ask = (epoch: number, rev = 0) => f.post('f_cake/submarine/context', { session_id, epoch, consent: SUBMARINE_CONTEXT_SCOPE, request: request({ rev }) });
  let answer = ask(1), wait = await model.until(1);
  await f.post('f_cake/submarine/interrupt', { session_id, epoch: 1 });
  wait.answer();
  assert.equal((await answer).json.code, 'stale_epoch');
  answer = ask(2); wait = await model.until(2);
  await f.edit({ op: 'node.update', id: 'take', set: { title: '예약 접수' } });
  wait.answer();
  assert.equal((await answer).json.code, 'conflict');
  answer = ask(2, 1); wait = await model.until(3);
  assert.equal((await fetchRoom(f)).status, 200);
  const { json } = await answer;
  assert.ok(['shared', 'stale_session'].includes(json.code), json.code);
  assert.equal(wait.input.signal.aborted, true, '답을 기다리지 않고 끊는다');
});
const fetchRoom = (f: Awaited<ReturnType<typeof fixture>>) => {
  const address = f.app.server.address() as { port: number };
  return confirmedFetch('http://127.0.0.1:' + address.port + '/api/flows/f_cake/room', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json', 'x-human-token': 'test-token' } });
};

test('질문은 중단 번호와 미리보기를 건드리지 않는다', async (t) => {
  const f = await fixture(t);
  await f.api.start('f_cake'); f.api.allowContext(true);
  const shown = await f.api.propose({ type: 'add', kind: 'note', title: '메모' }, 0);
  await f.ask({ pending: shown.summary });
  // A window that stopped counts on at once. Its question may be here before the stop itself.
  const { session_id } = f.api.session!;
  assert.equal((await f.post('f_cake/submarine/context', { session_id, epoch: 2, consent: SUBMARINE_CONTEXT_SCOPE, request: request() })).status, 200);
  await f.api.confirm(shown);
  assert.equal(await f.rev(), 1);
});

test('모델의 실패, 지연, 허용하지 않은 답은 이유만 알리고 속사정은 내보내지 않는다', async (t) => {
  const bad: [string, Reason, RegExp][] = [
    ['모르는 오류', async () => { throw new Error('/Users/me/key sk-secret'); }, /답을 받지 못했습니다/],
    ['로그인', async () => { throw new LunaError('login', '/Users/me/.codex sk-secret'); }, /로그인/],
    ['연결', async () => { throw new LunaError('offline', 'spawn /Users/me/codex'); }, /OpenCodex/],
    ['모델의 원문', async () => { throw new LunaError('failed', 'Luna가 답하지 못했습니다: /Users/me sk-secret'); }, /답을 받지 못했습니다/],
    ['못 알아들음', async () => { throw new CommandError('invalid', '조금 다르게 말해 주세요.'); }, /^조금 다르게 말해 주세요\.$/],
    ['지연', () => new Promise(() => {}), /늦어/],
    ['삭제', async () => says({ kind: 'propose', command: { type: 'delete', id: 'take' } }), /답을 받지 못했습니다/],
    ['되돌리기', async () => says({ kind: 'propose', command: { type: 'undo' } }), /답을 받지 못했습니다/],
    ['질문에 붙은 명령', async () => says({ command: { type: 'rename', id: 'take', title: 'x' } }), /답을 받지 못했습니다/],
    ['덧붙은 항목', async () => says({ raw: 'sk-secret' }), /답을 받지 못했습니다/],
  ];
  for (const [name, reason, message] of bad) await t.test(name, async (t) => {
    const f = await fixture(t, reason, { mostMs: name === '지연' ? 60 : 5000 }), { session_id, epoch } = await f.api.start('f_cake');
    const answer = await f.post('f_cake/submarine/context', { session_id, epoch, consent: SUBMARINE_CONTEXT_SCOPE, request: request() });
    assert.deepEqual([answer.status, answer.json.code], [502, 'model']);
    assert.match(answer.json.error, message);
    assert.doesNotMatch(JSON.stringify(answer.json), /secret|Users/);
    assert.equal(await f.rev(), 0);
  });
});

test('모델 연결 값을 따로 주지 않으면 막아 둔 프로그램과 주소를 그대로 따른다', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'aflow-context-')), none = join(dataDir, 'no-such-program');
  seed(dataDir, board('f_cake'));
  const app = createApp({ listModels: async () => [], dataDir, humanToken: 'test-token', submarine: true, submarineLuna: true, openCodexUrl: 'http://127.0.0.1:9', executables: { codex: none }, luna: { codexHome: dataDir } });
  const origin = await app.listen(0, '127.0.0.1');
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const post = async (path: string, body: unknown) => (await fetch(origin + '/api/flows/f_cake/submarine/' + path, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', 'x-human-token': 'test-token' } })).json();
  const { session_id, epoch } = await post('start', { window_id: 'w' });
  const answer = await post('context', { session_id, epoch, consent: SUBMARINE_CONTEXT_SCOPE, request: request() });
  assert.deepEqual([answer.code, /로그인/.test(answer.error)], ['model', true], '빈 폴더에는 로그인이 없다');
});

test('저장했다는 대화 기록은 이 세션의 영수증과 맞는 것만, 서버에 적힌 대로 모델 쪽에 넘긴다', async (t) => {
  const f = await fixture(t), save = async (...given: Parameters<typeof f.api.propose>) => f.api.confirm(await f.api.propose(...given));
  await f.api.start('f_cake');
  const before = await save({ type: 'rename', id: 'take', title: '예약' }, 0);
  await f.api.start('f_cake'); f.api.allowContext(true);
  const made = await save({ type: 'plan', steps: [{ type: 'add', kind: 'draft', title: '입금', after: 'take' }, { type: 'add', kind: 'draft', title: '제작', after: '$1' }] }, 1);
  const undone = await save({ type: 'undo' }, 2), again = await save({ type: 'redo' }, 3), created = made.steps!.map(({ node }) => node!);
  const shown = await f.api.propose({ type: 'rename', id: 'take', title: '접수' }, 4);
  const event = (id: string, kind: 'saved' | 'undone', receipt: string) => ({ id, kind, rev: 0, epoch: 1, focus: [], receipt, created: ['take'], touched: { nodes: ['take'], edges: [] } }) as SubmarineMemoryEvent;
  const said: SubmarineMemoryEvent = { id: 's', kind: 'said', rev: 1, epoch: 1, focus: [], text: '둘을 이어 줘' };
  await f.ask({ rev: 4, events: [event('old', 'saved', before.receipt_id), said, event('1', 'saved', made.receipt_id), event('2', 'undone', undone.receipt_id), event('3', 'saved', again.receipt_id),
    event('4', 'saved', undone.receipt_id), event('5', 'undone', made.receipt_id), event('6', 'saved', shown.proposal_id), event('7', 'saved', 'nothing')] });
  const real = (id: string, kind: string, receipt: typeof made) => ({ id, kind, rev: receipt.rev, epoch: 1, focus: [], receipt: receipt.receipt_id, created, touched: receipt.targets });
  assert.deepEqual(f.asked.at(-1)!.request.events, [said, real('1', 'saved', made), real('2', 'undone', undone), real('3', 'saved', again)]);
  await f.ask({ rev: 4 });
  assert.equal('events' in f.asked.at(-1)!.request, false);
});

test('접힌 것이 있거나 있었던 보드에서는 모델에 묻지 않고 까닭을 말하며, 다른 보드는 그대로다', async (t) => {
  const f = await fixture(t), group = normalizeNode({ id: 'g', kind: 'group', title: '묶음' });
  await f.edit({ op: 'node.add', node: group }, { op: 'node.add', node: normalizeNode({ id: 'in', kind: 'draft', title: '속', group: 'g' }) });
  await f.api.start('f_cake'); f.api.allowContext(true);
  assert.equal((await f.ask({ rev: 1 })).kind, 'answer', 'a group that was never folded');
  await f.edit({ op: 'node.update', id: 'g', set: { collapsed: true } });
  const refusal = (error: unknown) => { refused('model')(error); assert.match((error as Error).message, /접힌 곳/); return true; };
  await assert.rejects(f.ask({ rev: 2 }), refusal);
  await f.edit({ op: 'node.update', id: 'g', set: { collapsed: false } });
  await assert.rejects(f.ask({ rev: 3 }), refusal);
  assert.equal(f.asked.length, 1);
});
