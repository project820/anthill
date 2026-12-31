import { confirmedFetch, fakeTouch } from './confirm.fixture.ts';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as tick } from 'node:timers/promises';
import { test, type TestContext } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { normalizeNode, tr, type AgentReceipt, type AppLocale, type FlowDoc, type SubmarineDialogueRequest } from '@aflow/core';
import { createApp } from './app.ts';
import { ContractPin } from './submarine-dialogue-route.ts';
import { Store } from './store.ts';
import { seed } from './seed.fixture.ts';
import type { Reason } from './submarine-context-route.ts';
import type { AskModel } from './submarine-context.ts';
import type { askModel } from './submarine-luna.ts';

const model = 'gpt-6-luna';
const date = '2026-12-26T00:00:00.000Z';
function board(id: string): FlowDoc {
  return {
    flow: { id, title: '케이크 예약', layout: 'LR', rev: 0, created_at: date, updated_at: date, mode: 'concept', arrange: 'free' },
    nodes: [
      normalizeNode({ id: 'date', kind: 'draft', title: '날짜 확인', body: '가상 비공개 본문' }),
      normalizeNode({ id: 'design', kind: 'draft', title: '디자인 상담' }),
    ],
    edges: [{ id: 'cake-line', source: 'date', target: 'design', label: '' }],
  };
}
const turn = (id: string, text: string, rev = 0) => ({ id, text, rev, nodes: [], state: 'open' as const, allowed: true });
const request = (more: Partial<SubmarineDialogueRequest> = {}): SubmarineDialogueRequest => ({
  rev: 0, v: 1, now: [turn('u1', '어떤 단계가 빠졌어?')], before: [], hidden: 0,
  notes: [], events: [], focus: ['date'], pairs: [], withheld: [], ...more,
});
const answer = (more: object = {}) => ({
  model, elapsedMs: 1, text: JSON.stringify({
    acts: [], say: [{ kind: 'opinion', text: '입금 절차도 고려하세요.', about: [] }],
    facts: [], options: [], edit: null, ask: null, restore: null, memory: [], ...more,
  }),
});
const auth = { 'x-human-token': 'synthetic-owner' };

type Flags = { submarine?: boolean; submarineLuna?: boolean; submarineDialogue?: boolean };
const enabled: Flags = { submarineLuna: true, submarineDialogue: true };
const legacyAnswer: Awaited<ReturnType<Reason>> = { kind: 'answer', text: '범위 2 모의 답', focus: [], model, elapsedMs: 1 };

async function fixture(t: TestContext, ask: AskModel = async () => answer(), flags = enabled,
  existing?: string, legacyReason: Reason = async () => legacyAnswer) {
  const dir = existing ?? await mkdtemp(join(tmpdir(), 'dialogue-route-'));
  if (!existing) seed(dir, board('f_cake'), board('f_other'));
  const asked: Parameters<AskModel>[0][] = [], old: unknown[] = [];
  const profiles: Parameters<typeof askModel>[0][] = [], settings: Parameters<typeof askModel>[2][] = [];
  const app = createApp({ touch: fakeTouch,
    dataDir: dir, humanToken: auth['x-human-token'], submarine: true, ...flags,
    listModels: async () => [],
    luna: { executable: '/synthetic/codex', codexHome: dir, proxyUrl: 'http://127.0.0.1:9/v1' },
    speechModels: { prepare: async () => {}, open() { throw new Error('모의 시험은 음성을 열지 않는다'); }, close() {} },
    submarineContextMs: 1500, submarineDialogueMs: 1500,
    submarineReason: async (input) => {
      old.push(input.request);
      return legacyReason(input);
    },
    submarineDialogueAsk: (profile, input, options) => {
      asked.push(input);
      profiles.push(profile);
      settings.push(options);
      return ask(input, { schema: options.schema! });
    },
  });
  t.after(() => app.close());
  const origin = await app.listen(0, '127.0.0.1');
  const send = async (path: string, body?: unknown, signal?: AbortSignal) => {
    const response = await confirmedFetch(origin + '/api/flows/' + path, {
      method: body === undefined ? 'GET' : 'POST', signal,
      headers: { ...auth, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = await response.json();
    return { status: response.status, json };
  };
  const start = async (id = 'f_cake') => {
    const result = await send(id + '/submarine/start', { window_id: 'test-window' });
    assert.equal(result.status, 200);
    return { session_id: result.json.session_id as string, epoch: 1 };
  };
  const dialogue = (session: Awaited<ReturnType<typeof start>>, req = request(), more: object = {}, signal?: AbortSignal) =>
    send('f_cake/submarine/dialogue', { ...session, consent: 3, model, request: req, ...more }, signal);
  const legacy = (session: Awaited<ReturnType<typeof start>>) =>
    send('f_cake/submarine/context', { ...session, consent: 2, request: { rev: 0, text: '질문', focus: [], history: [] } });
  return { asked, old, profiles, settings, dir, app, send, start, dialogue, legacy, origin };
}

const localizedLifecycle: readonly [AppLocale, string, string, string, string][] = [
  ['ko', '날짜 확인 다음은?', '“원문 A / B”라는 노드를 추가해 줘', '제안 취소해 줘', '이 제안의 이름을 “최종 검토”로 바꿔 줘'],
  ['en', 'What comes after “날짜 확인”?', 'Add a step called “원문 A / B”', 'Cancel this proposal', 'Rename this proposal to “최종 검토”'],
  ['ja', '「날짜 확인」の次は何ですか？', '「원문 A / B」というステップを追加してください', 'この提案を取り消してください', 'この提案の名前を「최종 검토」に変更してください'],
  ['zh-Hans', '“날짜 확인”之后是什么？', '请添加一个名为“원문 A / B”的步骤', '请取消这个提案', '请把这个提案的名称改为“최종 검토”'],
  ['zh-Hant', '「날짜 확인」之後是什麼？', '請新增一個名為「원문 A / B」的步驟', '請取消這個提案', '請把這個提案的名稱改為「최종 검토」'],
  ['es', '¿Qué va después de «날짜 확인»?', 'Añade un paso llamado «원문 A / B»', 'Cancela la propuesta', 'Cambia el nombre de esta propuesta a «최종 검토»'],
  ['fr', 'Que vient-il après «날짜 확인» ?', 'Ajoute une étape intitulée «원문 A / B»', 'Annule la proposition', 'Renomme cette proposition en «최종 검토»'],
];

for (const [locale, query, adding, cancelling, renaming] of localizedLifecycle) {
  test('다국어 HTTP 서브마린 조회·수정·취소·확정 ' + locale, async (t) => {
    const f = await fixture(t, async ({ context }) => {
      const projected = JSON.parse(context);
      const text = projected.now[0].text;
      if (text === query) {
        const [{ id }] = projected.board.nodes.filter(({ title }: { title: string }) => title === '날짜 확인');
        return answer({ say: [], facts: [{ of: id, side: 'after', hops: 1 }] });
      }
      assert.equal(text, cancelling);
      return answer({ say: [], withdraw: { quote: cancelling } });
    });
    const seat = await f.start();
    const send = async (path: string, body?: object) => {
      const response = await fetch(f.origin + '/api/flows/f_cake' + path, {
        method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined,
        headers: { ...auth, 'content-type': 'application/json', 'x-anthill-locale': locale },
      });
      return { status: response.status, data: await response.json() };
    };
    const talk = (text: string, more: Partial<SubmarineDialogueRequest> = {}) => send('/submarine/dialogue', {
      ...seat, consent: 3, model, request: request({ now: [turn('u1', text)], ...more }),
    });
    // Invalid payloads get localized diagnostics before model invocation, even in the common server route.
    const malformed = await send('/submarine/dialogue', { ...seat, consent: 3, model, request: null });
    assert.equal(malformed.status, 400);
    assert.equal(malformed.data.error, tr(locale, '{0} 형식이 올바르지 않습니다.', tr(locale, '대화 요청')));
    assert.equal(f.asked.length, 0);

    const read = await talk(query);
    assert.equal(read.status, 200, read.data.error);
    assert.equal(read.data.facts[0].text, tr(locale, '보드에서 ‘{0}’ 다음은 {1}입니다.', '날짜 확인', '‘디자인 상담’'));

    const draft = await talk(adding);
    assert.equal(draft.status, 200, draft.data.error);
    assert.deepEqual(draft.data.edit.command, { type: 'add', kind: 'draft', title: '원문 A / B' });
    assert.equal(draft.data.edit.evidence.quote, adding);
    assert.equal(f.asked.length, 1, 'the literal isolated step did not require a model');

    const propose = (request_id: string, command = draft.data.edit.command) => send('/submarine/propose', {
      ...seat, request_id, base_rev: 0, command,
    });
    const first = await propose('discard');
    assert.equal(first.status, 200, first.data.error);
    const preview = (card: typeof first.data): Partial<SubmarineDialogueRequest> => ({ pending: card.summary, events: [{
      id: 'p1', kind: 'proposed', epoch: seat.epoch, rev: 0, focus: [], proposal: card.proposal_id, summary: card.summary,
    }] });
    const changed = await talk(renaming, preview(first.data));
    assert.equal(changed.status, 200, changed.data.error);
    assert.deepEqual(changed.data.edit.command, { type: 'add', kind: 'draft', title: '최종 검토' });
    const updated = await propose('revised', changed.data.edit.command);
    assert.equal(updated.status, 200, updated.data.error);
    const withdrew = await talk(cancelling, preview(updated.data));
    assert.equal(withdrew.status, 200, withdrew.data.error);
    assert.equal(withdrew.data.withdraw.quote, cancelling);
    assert.equal((await send('/submarine/withdraw', { ...seat, proposal_id: updated.data.proposal_id })).status, 200);
    const confirm = ({ proposal_id, digest }: { proposal_id: string; digest: string }) =>
      send('/submarine/confirm', { ...seat, proposal_id, digest });
    assert.equal((await confirm(first.data)).data.code, 'stale_proposal');
    assert.equal((await confirm(updated.data)).data.code, 'stale_proposal');
    assert.equal((await send('')).data.doc.flow.rev, 0);
    const second = await propose('keep');
    assert.equal(second.status, 200, second.data.error);
    const saved = await confirm(second.data);
    assert.equal(saved.status, 200, saved.data.error);
    assert.equal(saved.data.summary, tr(locale, '생각 추가 · {0}', '원문 A / B'));
    assert.equal((await confirm(second.data)).data.rev, 1);
    const stored = (await send('')).data.doc as FlowDoc;
    assert.equal(stored.flow.rev, 1);
    assert.equal(stored.nodes.filter(({ title }) => title === '원문 A / B').length, 1);
    assert.deepEqual(stored.edges, board('f_cake').edges);
  });
}

test('두 스위치가 모두 있어야 표시와 새 주소가 생긴다. 범위 2는 계속 사용할 수 있다', async (t) => {
  for (const flags of [{}, { submarineLuna: true }, { submarineDialogue: true }, { submarineLuna: true, submarineDialogue: true }]) {
    // Explicit false values isolate the test from the launching shell.
    const f = await fixture(t, undefined, { submarineLuna: false, submarineDialogue: false, ...flags });
    const enabled = 'submarineLuna' in flags && 'submarineDialogue' in flags;
    assert.deepEqual((await f.send('f_cake/submarine')).json.dialogue, enabled ? { model } : undefined);
    const seat = await f.start();
    assert.equal((await f.dialogue(seat)).status, enabled ? 200 : 404);
    if (!enabled && 'submarineLuna' in flags) assert.equal((await f.legacy(seat)).status, 200);
  }
});

test('동의, 모델, 보드 판본, 가림 목록, 세션을 모델 호출 전에 확인한다', async (t) => {
  const f = await fixture(t), seat = await f.start();
  for (const more of [{ consent: 2 }, { consent: undefined }, { model: 'different' }]) {
    const { status, json } = await f.dialogue(seat, request(), more);
    assert.deepEqual([status, json.code], [403, 'consent']);
  }
  assert.equal((await f.dialogue(seat, request({ withheld: ['elsewhere'] }))).status, 400);
  assert.deepEqual((await f.dialogue(seat, request({ rev: 1 }))).json.code, 'conflict');
  assert.deepEqual((await f.dialogue({ ...seat, session_id: 'unknown' })).json.code, 'stale_session');
  assert.equal(f.asked.length, 0);
  assert.equal((await f.dialogue(seat, request({ withheld: ['date'] }))).status, 200);
  assert.doesNotMatch(f.asked[0].context, /가상 비공개 본문/);
  const omitted = await f.dialogue(seat);
  assert.equal(omitted.status, 200);
  assert.doesNotMatch(f.asked[1].context, /가상 비공개 본문/);
});

test('한 세션에 한 경로만 묶고 양쪽 순서와 새 세션을 확인한다', async (t) => {
  const f = await fixture(t);
  let seat = await f.start();
  assert.equal((await f.legacy(seat)).status, 200);
  assert.equal((await f.dialogue(seat)).status, 409);
  assert.equal(f.asked.length, 0);
  seat = await f.start();
  assert.equal((await f.dialogue(seat)).status, 200);
  assert.equal((await f.legacy(seat)).status, 409);
  assert.equal(f.old.length, 1);
});

function delayed() {
  const queue: { signal: AbortSignal; finish: (value: ReturnType<typeof answer>) => void }[] = [];
  const ask: AskModel = (input) => new Promise((finish) => queue.push({ signal: input.signal, finish }));
  async function waiting(index: number) {
    while (!queue[index]) await tick(3);
    return queue[index];
  }
  return { ask, queue, waiting };
}

test('보드 판본 이동 뒤 상담을 살리고 새 사실을 읽으며 카드는 버린다', async (t) => {
  const mock = delayed(), f = await fixture(t, mock.ask), seat = await f.start();
  const text = '날짜 확인 다음에 「입금 확인」 넣어 줘';
  const pending = f.dialogue(seat, request({ now: [turn('u1', text)] }));
  const wait = await mock.waiting(0);
  assert.equal((await f.send('f_cake/ops', { ops: [{ op: 'node.update', id: 'design', set: { title: '디자인 확정' } }] })).status, 200);
  wait.finish(answer({
    facts: [{ of: '@n1', side: 'after', hops: 1 }],
    acts: [{ id: 'u1', act: 'command', quote: text }],
    edit: { refs: [{ as: 'r1', by: 'board', said: '날짜 확인', id: '@n1' }],
      steps: [{ do: 'add', kind: 'draft', title: '입금 확인', said: text, where: 'after', of: 'r1' }],
      excluded: [], evidence: { quote: text } },
  }));
  const { status, json } = await pending;
  assert.equal(status, 200);
  assert.equal(json.moved, true);
  assert.match(json.say[0].text, /입금 절차/);
  assert.match(json.facts[0].text, /디자인 확정/);
  assert.equal(json.edit, undefined);
});

test('새 요청은 이전 호출의 종료를 기다리고 늦은 답을 버린다', async (t) => {
  const mock = delayed(), f = await fixture(t, mock.ask), seat = await f.start();
  const first = f.dialogue(seat);
  const old = await mock.waiting(0);
  const second = f.dialogue(seat, request({ now: [turn('u2', '앞의 조언을 다시 설명해 줘')] }));
  assert.equal((await first).json.code, 'stale_epoch');
  assert.equal(old.signal.aborted, true);
  assert.equal(mock.queue.length, 1);
  old.finish(answer({ say: [{ kind: 'opinion', text: '늦은 답', about: [] }] }));
  const next = await mock.waiting(1);
  next.finish(answer());
  assert.equal((await second).json.say[0].text, '입금 절차도 고려하세요.');
});

test('중단, 세션 종료, 보드 전환, 공유 전환, 전송 취소가 늦은 답을 폐기한다', async (t) => {
  for (const transition of ['interrupt', 'stop', 'board', 'room', 'disconnect'] as const) await t.test(transition, async (t) => {
    const mock = delayed(), f = await fixture(t, mock.ask), seat = await f.start();
    const window = new AbortController();
    const pending = f.dialogue(seat, request(), {}, window.signal).catch((error: Error) => error);
    const old = await mock.waiting(0);
    if (transition === 'disconnect') window.abort();
    else if (transition === 'board') await f.start('f_other');
    else if (transition === 'room') assert.equal((await f.send('f_cake/room', {})).status, 200);
    else assert.equal((await f.send('f_cake/submarine/' + transition, transition === 'stop' ? { session_id: seat.session_id } : seat)).status, 200);
    const received = await pending;
    if (transition === 'disconnect') {
      assert.ok(received instanceof Error && received.name === 'AbortError');
      for (let i = 0; i < 25 && !old.signal.aborted; i++) await tick(4);
    } else {
      assert.ok(!(received instanceof Error));
      assert.equal(received.status, 409);
      assert.match(received.json.code, /^(stale_epoch|stale_session|shared)$/);
    }
    assert.equal(old.signal.aborted, true);
    old.finish(answer());
  });
});

const insert = { type: 'insert', edge: 'cake-line', source: 'date', target: 'design', title: '제작 일정 잡기', kind: 'draft' } as const;
const nameQuestion = '새 이름을 무엇으로 할까요?';
const commandAct = (id: string, quote: string) => ({ id, act: 'command', quote });
const stamp = { rev: 0, epoch: 1, focus: [] };

test('미리보기 응답은 원래 보드와 요청에 대응하며 확인·저장 형식을 바꾸지 않는다', async (t) => {
  for (const flags of [enabled, { submarineLuna: false, submarineDialogue: false }]) {
    const f = await fixture(t, undefined, flags);
    const seat = await f.start();
    const body = { ...seat, request_id: 'binding-test', base_rev: 0, command: insert };
    const path = 'f_cake/submarine/propose';
    const bound = async () => {
      const response = await fetch(f.origin + '/api/flows/' + path, {
        method: 'POST', headers: { ...auth, 'content-type': 'application/json', 'x-submarine-proposal': '1' },
        body: JSON.stringify(body),
      });
      assert.equal(response.status, 200);
      const { binding, ...proposal } = await response.json();
      const expected = createHash('sha256').update(JSON.stringify(['submarine-proposal-v1', 'f_cake', body, proposal])).digest('hex');
      assert.equal(binding, expected);
      return proposal;
    };
    const first = await bound();
    assert.deepEqual((await f.send(path, body)).json, first);
    const { proposal_id, digest } = first;
    const saved = await f.send('f_cake/submarine/confirm', { ...seat, proposal_id, digest });
    assert.equal(saved.status, 200);
    const replayed = await bound();
    assert.deepEqual(replayed, { ...first, receipt: saved.json });
    assert.equal(replayed.receipt.rev, 1);
  }
});

async function preview(f: Awaited<ReturnType<typeof fixture>>, seat: Awaited<ReturnType<typeof f.start>>) {
  const response = await f.send('f_cake/submarine/propose', { ...seat, request_id: 'preview', base_rev: 0, command: insert });
  assert.equal(response.status, 200, response.json.error);
  return response.json;
}

test('같은 세션의 실제 영수증과 일치하는 메모만 모의 모델에 전한다', async (t) => {
  const f = await fixture(t);
  const prior = await f.start();
  const open = await preview(f, prior);
  const confirmed = await f.send('f_cake/submarine/confirm', { ...prior, proposal_id: open.proposal_id, digest: open.digest });
  assert.equal(confirmed.status, 200);
  const seat = await f.start();

  const shown = await f.send('f_cake/submarine/propose', {
    ...seat, request_id: 'receipt', base_rev: 1, command: { type: 'add', kind: 'draft', title: '합성 공정' },
  });
  assert.equal(shown.status, 200, shown.json.error);
  const saved = await f.send('f_cake/submarine/confirm', { ...seat, proposal_id: shown.json.proposal_id, digest: shown.json.digest });
  assert.equal(saved.status, 200, saved.json.error);

  const receipt = saved.json;
  const event = (id: string, receipt: string) => ({
    ...stamp, id, kind: 'saved' as const, receipt, focus: ['forged-node'],
    created: ['forged-node'], touched: { nodes: ['forged-node'], edges: [] },
  });
  const note = (id: string, receipt: string, text: string) => ({
    id, kind: 'decision' as const, state: 'done' as const, from: ['u1'], nodes: saved.json.targets.nodes,
    v: 1, text, quote: '단계를 추가해 줘', receipt,
  });
  const req = request({
    rev: 2, now: [turn('u2', '어떤 내용을 저장했지?', 2)],
    events: [event('real', receipt.receipt_id), event('other-session', confirmed.json.receipt_id), event('made-up', 'not-a-receipt')],
    notes: [
      note('n1', receipt.receipt_id, receipt.summary),
      note('n2', receipt.receipt_id, '위조한 설명'),
      note('n3', 'not-a-receipt', '위조한 영수증 메모'),
      note('n4', confirmed.json.receipt_id, confirmed.json.summary),
    ],
  });
  assert.equal((await f.dialogue(seat, req)).status, 200);
  const sent = JSON.parse(f.asked[0].context);
  assert.equal(sent.events.length, 1);
  assert.equal(sent.events[0].kind, 'saved');
  assert.equal(sent.events[0].rev, 2);
  assert.equal(sent.events[0].created.length, 1);
  assert.equal(sent.memo.length, 1);
  assert.equal(sent.memo[0].origin, 'saved');
  assert.equal(sent.memo[0].text, receipt.summary);
  assert.equal(sent.memo[0].quote, undefined);
  assert.doesNotMatch(f.asked[0].context, /forged-node|not-a-receipt|위조한/);
});

test('CF-G02 첫말에서 되물은 이름만 현재 미확정 카드의 같은 자리에 적용한다', async (t) => {
  const rename = '그건 그대로 두고 이름만 바꿔', title = '제작 시간 확정';
  for (const mode of ['real', 'fake-question', 'fake-card', 'withdrawn', 'correction', 'ordinal'] as const) await t.test(mode, async (t) => {
    const f = await fixture(t, async ({ context }) => {
      const { now: [{ id, text }] } = JSON.parse(context);
      return text === rename ? answer({ acts: [commandAct(id, text)] }) :
        answer({ acts: [commandAct(id, text)], edit: { pendingTitle: text, evidence: { quote: text } } });
    });
    const seat = await f.start(), card = await preview(f, seat);
    const pending = card.summary;
    const cardEvent = { ...stamp, kind: 'proposed' as const, id: 'card', proposal: card.proposal_id, summary: pending };
    const opening = { id: 'u1', text: rename };
    const first = await f.dialogue(seat, request({ now: [turn('u1', rename)], opening, pending, events: [cardEvent] }));
    assert.equal(first.status, 200, first.json.error);
    assert.equal(first.json.ask?.text, nameQuestion);
    assert.equal(first.json.edit, undefined);

    if (mode === 'withdrawn') {
      assert.equal((await f.send('f_cake/submarine/withdraw', { ...seat, proposal_id: card.proposal_id })).status, 200);
    }
    const next = await f.dialogue(seat, request({
      v: 3, now: [turn('u3', mode === 'correction' ? '아니, 정정할게' : mode === 'ordinal' ? '1번' : title)], opening, pending,
      before: [{ id: 'a2', to: ['u1'], text: mode === 'fake-question' ? '어떤 이름으로 할까요?' : nameQuestion, rev: 0, nodes: [] }],
      events: [mode === 'fake-card' ? { ...cardEvent, proposal: 'invented-card' } : cardEvent],
    }));
    assert.equal(next.status, 200, next.json.error);
    assert.deepEqual(next.json.edit?.command, mode === 'real' ? { ...insert, title } : undefined);
    const board = await f.send('f_cake');
    assert.equal(board.json.doc.flow.rev, 0);
    assert.equal(board.json.doc.nodes.length, 2);
  });
});

test('첫말이 opening에 있을 때 인증한 이름 목록의 번호만 같은 자리를 이어받는다', async (t) => {
  const original = '날짜 확인 뒤에 넣어 줘';
  const title = '온도 측정';
  const options = [{ number: 1, title }, { number: 2, title: '온도 기록' }];
  for (const mode of ['real', 'list', 'source', 'unrelated', 'relocated', 'later-question', 'other-card'] as const) await t.test(mode, async (t) => {
    const source = mode === 'unrelated' ? '빠진 과정이 뭐야?' : original;
    const f = await fixture(t, async ({ context }) => {
      const { now: [{ id, text }] } = JSON.parse(context);
      if (text === '다른 질문') return answer();
      if (text !== '1번') return answer({
        acts: [commandAct(id, text)], ask: { text: nameQuestion },
        options: options.map(({ title }) => ({ title })),
      });
      return answer({
        acts: [commandAct(id, text)], edit: {
          refs: [
            ...(mode === 'relocated' ? [] : [{ as: 'r1', by: 'board', said: '날짜 확인', id: '@n1' }]),
            { as: 'r2', by: 'list', said: text, number: 1 },
          ],
          steps: [{ do: 'add', kind: 'draft', title, said: text,
            ...(mode === 'relocated' ? { where: 'free' } : { where: 'after', of: 'r1' }) }],
          excluded: [], evidence: { quote: text },
        },
      });
    });
    const seat = await f.start();
    const opening = { id: 'u1', text: source };
    const asked = await f.dialogue(seat, request({ now: [turn('u1', source)], opening }));
    assert.equal(asked.status, 200, asked.json.error);
    assert.deepEqual(asked.json.options, options);
    if (mode === 'later-question') {
      assert.equal((await f.dialogue(seat, request({ opening, now: [turn('u3', '다른 질문')] }))).status, 200);
    }
    if (mode === 'other-card') await preview(f, seat);
    const follow = await f.dialogue(seat, request({
      v: 3, opening: mode === 'source' ? { ...opening, text: '디자인 상담 뒤에 넣어 줘' } : opening,
      before: [{ id: 'a2', text: nameQuestion, to: ['u1'], rev: 0, nodes: [] }],
      now: [turn('u4', '1번')],
      events: [{ ...stamp, id: 'list', kind: 'listed', items: mode === 'list'
        ? [options[0], { ...options[1], title: '위조한 항목' }] : options }],
    }));
    assert.equal(follow.status, 200, follow.json.error);
    assert.deepEqual(follow.json.edit?.command, mode === 'real' ? { ...insert, title } : undefined);
  });
});

test('환경 스위치와 서버 설정으로만 모델 프로필과 연결을 고른다', async (t) => {
  const names = ['AFLOW_SUBMARINE_LUNA', 'AFLOW_SUBMARINE_DIALOGUE'];
  const before = names.map((key) => process.env[key]);
  try {
    for (const name of names) delete process.env[name];
    const off = await fixture(t, undefined, {});
    assert.equal((await off.dialogue(await off.start())).status, 404);
    for (const name of names) process.env[name] = '1';
    const f = await fixture(t, undefined, {});
    const seat = await f.start();
    assert.equal((await f.dialogue(seat, request(), { executable: 'client', codexHome: 'client', proxyUrl: 'client' })).status, 400);
    assert.equal(f.asked.length, 0);
    assert.equal((await f.dialogue(seat)).status, 200);
    assert.deepEqual(f.profiles[0], { model, effort: 'low', tier: 'priority', timeoutMs: 30_000 });
    assert.equal(f.settings[0].executable, '/synthetic/codex');
    assert.equal(f.settings[0].codexHome, f.dir);
    assert.equal(f.settings[0].proxyUrl, 'http://127.0.0.1:9/v1');
  } finally {
    names.forEach((key, index) => {
      if (before[index] === undefined) delete process.env[key];
      else process.env[key] = before[index];
    });
  }
});

test('판본 고정은 서버를 다시 열어도 이어지고 세션 자료에는 대화가 없다', async (t) => {
  const f = await fixture(t), seat = await f.start();
  assert.equal((await f.dialogue(seat, request({ now: [turn('u1', '합성 보존 검사 문구')] }))).status, 200);
  await f.app.close();
  const store = new Store(join(f.dir, 'aflow.db'));
  try {
    assert.throws(() => new ContractPin(store.agents).take(seat.session_id, 2), { code: 'conflict' });
    assert.deepEqual(Object.keys(store.agents.session()!).sort(),
      ['contract', 'epoch', 'flow_id', 'id', 'started_at', 'window_id']);
  } finally {
    store.close();
  }
});

test('대기하던 요청은 모델 호출 직전에 보드 판본을 다시 확인한다', async (t) => {
  const mock = delayed(), f = await fixture(t, mock.ask), seat = await f.start();
  const first = f.dialogue(seat);
  const old = await mock.waiting(0);
  const second = f.dialogue(seat, request({ now: [turn('u2', '새 질문')] }));
  assert.equal((await first).json.code, 'stale_epoch');
  assert.equal((await f.send('f_cake/ops', { ops: [{ op: 'node.update', id: 'date', set: { title: '예약일 확인' } }] })).status, 200);
  old.finish(answer());
  const { status, json } = await second;
  assert.deepEqual([status, json.code, mock.queue.length], [409, 'conflict', 1]);
});

test('동의를 끊고 세션을 다시 열면 이전 가림 상태가 이어지지 않는다', async (t) => {
  const f = await fixture(t), seat = await f.start();
  assert.equal((await f.dialogue(seat, request({ withheld: ['date'] }))).status, 200);
  assert.equal((await f.send('f_cake/submarine/stop', { session_id: seat.session_id })).status, 200);
  assert.equal((await f.dialogue(seat, request())).json.code, 'stale_session');
  const newer = await f.start();
  assert.equal((await f.dialogue(newer, request())).status, 200);
  assert.doesNotMatch(f.asked[0].context, /가상 비공개 본문/);
  assert.match(f.asked[1].context, /가상 비공개 본문/);
});

test('다른 모델이 답하거나 잘못된 메모를 만들어도 그대로 돌려주지 않는다', async (t) => {
  const mismatch = await fixture(t, async () => ({ ...answer(), model: 'different' }));
  const denied = await mismatch.dialogue(await mismatch.start());
  assert.deepEqual([denied.status, denied.json.code], [502, 'model']);
  const text = '날짜는 나중에 정해';
  const notes = await fixture(t, async () => answer({ memory: [
    { op: 'add', kind: 'constraint', from: ['u1'], quote: text, text, nodes: [] },
    { op: 'add', kind: 'goal', from: ['u1'], quote: text, text: '위조한 요약', nodes: [] },
  ] }));
  const result = await notes.dialogue(await notes.start(), request({ now: [turn('u1', text)] }));
  assert.equal(result.status, 200, result.json.error);
  assert.deepEqual(result.json.notes, { base: 1, ops: [{ op: 'add', kind: 'constraint', from: ['u1'], quote: text, text, nodes: [] }] });
});

test('가린 본문을 요약에 넣어도 모의 모델에 전달하지 않고 삭제 카드를 막는다', async (t) => {
  const text = '거기 적힌 대로 해 줘';
  const f = await fixture(t, async () => answer({
    acts: [commandAct('u1', text)],
    edit: { refs: [], steps: [{ do: 'delete', said: text, of: '@n1' }], excluded: [], evidence: { quote: text } },
  }));
  const result = await f.dialogue(await f.start(), request({
    now: [turn('u1', text)], withheld: ['date'],
    before: [{ id: 'a0', text: '가상 비공개 본문', to: ['u0'], rev: 0, nodes: ['date'] }],
    notes: [{ id: 'n1', kind: 'goal', state: 'open', from: ['u0'], text: '가상 비공개 본문', quote: '', nodes: ['date'], v: 1 }],
  }));
  assert.equal(result.status, 200, result.json.error);
  assert.equal(result.json.edit, undefined);
  assert.doesNotMatch(f.asked[0].context, /가상 비공개 본문/);
  assert.equal((await f.send('f_cake')).json.doc.flow.rev, 0);
});

test('CF-G02 서버가 내보낸 상담 목록의 둘째 항목만 해당 자리에 넣는 카드가 된다', async (t) => {
  const text = '두 번째를 아까 말한 확인 뒤에 넣자';
  const options = [{ title: '입금 확인' }, { title: insert.title }];
  const f = await fixture(t, async ({ context }) => {
    const { now: [{ id, text: words }] } = JSON.parse(context);
    if (words !== text) return answer({ options });
    return answer({
      acts: [commandAct(id, words)],
      edit: { refs: [{ as: 'r1', by: 'board', said: '확인', id: '@n1' }, { as: 'r2', by: 'list', said: '두 번째', number: 2 }],
        steps: [{ do: 'add', kind: 'draft', title: insert.title, said: words, where: 'after', of: 'r1' }],
        excluded: [], evidence: { quote: words } },
    });
  });
  const seat = await f.start();
  const claimed = { ...stamp, id: 'list', kind: 'listed' as const, items: options.map(({ title }, i) => ({ number: i + 1, title })) };
  const before = [
    { ...turn('u5', '날짜 확인은 전화로 한다'), state: 'answered' as const },
    { ...turn('u6', '어떤 단계가 빠졌어?'), state: 'answered' as const },
  ];
  const change = request({ now: [turn('u9', text)], before, events: [claimed] });
  const rejected = await f.dialogue(seat, change);
  assert.equal(rejected.status, 200, rejected.json.error);
  assert.equal(rejected.json.edit, undefined);

  const discussion = await f.dialogue(seat, request({ now: [turn('u6', before[1].text)], before: [before[0]] }));
  assert.equal(discussion.status, 200, discussion.json.error);
  assert.deepEqual(discussion.json.options, claimed.items);
  const result = await f.dialogue(seat, change);
  assert.equal(result.status, 200, result.json.error);
  assert.deepEqual(result.json.edit?.command, insert);
  assert.equal((await f.send('f_cake')).json.doc.flow.rev, 0);
});

test('재검토 8 재시작한 서버에서 이전 가림 구간을 다시 열 수 없다', async (t) => {
  const f = await fixture(t), seat = await f.start();
  assert.equal((await f.dialogue(seat, request({ withheld: ['date'] }))).status, 200);
  assert.doesNotMatch(f.asked[0].context, /가상 비공개 본문/);
  await f.app.close();

  const reopened = await fixture(t, undefined, enabled, f.dir);
  const refused = await reopened.dialogue(seat, request({ withheld: [] }));
  assert.deepEqual([refused.status, refused.json.code, reopened.asked.length], [403, 'consent', 0]);
  assert.equal((await reopened.legacy(seat)).status, 409);
  const newSeat = await reopened.start();
  assert.notEqual(newSeat.session_id, seat.session_id);
  assert.equal((await reopened.dialogue(newSeat)).status, 200);
  assert.match(reopened.asked[0].context, /가상 비공개 본문/);
});

test('재검토 8 비활성 앱과 범위 2 전용 앱은 시작만으로 영수증 테이블을 만들지 않는다', async (t) => {
  for (const flags of [
    { submarine: false, submarineLuna: false, submarineDialogue: false },
    { submarine: true, submarineLuna: true, submarineDialogue: false },
  ]) {
    const f = await fixture(t, undefined, flags);
    const db = new DatabaseSync(join(f.dir, 'aflow.db'), { readOnly: true });
    try {
      assert.equal(db.prepare("SELECT name FROM sqlite_schema WHERE name = 'agent_receipts'").get(), undefined);
    } finally {
      db.close();
    }
    if (flags.submarine) assert.equal((await f.legacy(await f.start())).status, 200);
  }
});

test('재검토 8 최근 저장 근거를 역순, 중복, 누락으로 바꾸지 못한다', async (t) => {
  const text = '방금 넣은 단계 다음에 알림 넣어 줘';
  const f = await fixture(t, async () => answer({
    acts: [commandAct('u1', text)],
    edit: { refs: [{ as: 'r1', by: 'saved', said: '방금 넣은 단계', nth: 1 }],
      steps: [{ do: 'add', kind: 'draft', title: '알림', said: text, where: 'after', of: 'r1' }],
      excluded: [], evidence: { quote: text } },
  }));
  const seat = await f.start();
  const save = async (title: string, rev: number): Promise<AgentReceipt> => {
    const shown = await f.send('f_cake/submarine/propose', {
      ...seat, request_id: 'save-' + rev, base_rev: rev, command: { type: 'add', kind: 'draft', title },
    });
    assert.equal(shown.status, 200, shown.json.error);
    const saved = await f.send('f_cake/submarine/confirm', { ...seat, proposal_id: shown.json.proposal_id, digest: shown.json.digest });
    assert.equal(saved.status, 200, saved.json.error);
    return saved.json;
  };
  const a = await save('처음 저장', 0), b = await save('최근 저장', 1);
  const events = (rows: readonly AgentReceipt[]) => rows.map((receipt, i) => ({
    ...stamp, id: 'event-' + i, kind: 'saved' as const, receipt: receipt.receipt_id,
    created: [], touched: { nodes: [], edges: [] },
  }));
  const ask = (rows: readonly AgentReceipt[]) => f.dialogue(seat, request({ rev: 2, now: [turn('u1', text, 2)], events: events(rows) }));
  const real = await ask([a, b]);
  assert.equal(real.status, 200, real.json.error);
  assert.equal(real.json.edit?.command.after, b.targets.nodes[0]);
  for (const [name, rows] of [['역순', [b, a]], ['중복', [b, b]], ['최근 누락', [a]]] as const) await t.test(name, async () => {
    const response = await ask(rows);
    assert.equal(response.status, 200, response.json.error);
    assert.equal(response.json.edit, undefined);
    assert.ok(JSON.parse(f.asked.at(-1)!.context).events === undefined);
  });
  assert.equal((await ask([b])).json.edit?.command.after, b.targets.nodes[0], '최근 영수증 일부만 남은 정상 사례');
});

test('재검토 8 보드 판본이 같아도 중간에 미리보기가 생기면 늦은 일반 편집을 폐기한다', async (t) => {
  const mock = delayed(), f = await fixture(t, mock.ask), seat = await f.start();
  const text = '날짜 확인 다음에 「입금 확인」 넣어 줘';
  const response = f.dialogue(seat, request({ now: [turn('u1', text)] }));
  const wait = await mock.waiting(0);
  await preview(f, seat);
  wait.finish(answer({
    acts: [commandAct('u1', text)],
    edit: { refs: [{ as: 'r1', by: 'board', said: '날짜 확인', id: '@n1' }],
      steps: [{ do: 'add', kind: 'draft', title: '입금 확인', said: text, where: 'after', of: 'r1' }],
      excluded: [], evidence: { quote: text } },
  }));
  const { status, json } = await response;
  assert.equal(status, 200, json.error);
  assert.equal((await f.send('f_cake')).json.doc.flow.rev, 0);
  assert.equal(json.edit, undefined);
  assert.match(json.say[0].text, /입금 절차/);
});

test('재검토 8 두 범위를 바꿀 때 취소된 모의 호출이 종료될 때까지 기다린다', async (t) => {
  for (const firstScope of [2, 3]) await t.test('범위 ' + firstScope + '에서 전환', async (t) => {
    const dialogue = delayed();
    const older: { signal: AbortSignal; finish: () => void }[] = [];
    const f = await fixture(t, dialogue.ask, enabled, undefined, ({ signal }) =>
      new Promise((resolve) => older.push({ signal, finish: () => resolve(legacyAnswer) })));
    const seat = await f.start(), first = firstScope === 2 ? f.legacy(seat) : f.dialogue(seat);
    try {
      while (older.length + dialogue.queue.length === 0) await tick(3);
      const newSeat = await f.start();
      const second = firstScope === 2 ? f.dialogue(newSeat) : f.legacy(newSeat);
      assert.equal((await first).status, 409);
      assert.equal((older[0]?.signal ?? dialogue.queue[0].signal).aborted, true);
      await tick(45);
      const running = older.length + dialogue.queue.length;
      if (firstScope === 2) older[0].finish();
      else dialogue.queue[0].finish(answer());
      while (older.length + dialogue.queue.length < 2) await tick(3);
      if (firstScope === 2) dialogue.queue[0].finish(answer());
      else older[0].finish();
      assert.equal((await second).status, 200);
      assert.equal(running, 1);
    } finally {
      for (const old of older) old.finish();
      for (const next of dialogue.queue) next.finish(answer());
    }
  });
});

test('재검토 8 보드 판본이 바뀐 뒤 유효한 메모만 최신 노드로 돌려준다', async (t) => {
  const mock = delayed(), f = await fixture(t, mock.ask), seat = await f.start();
  const text = '날짜는 나중에 정해';
  const pending = f.dialogue(seat, request({ now: [turn('u1', text)] }));
  const wait = await mock.waiting(0);
  // The document and its deleted node exist only in this synthetic server's temporary database.
  assert.equal((await f.send('f_cake/ops', { ops: [{ op: 'node.delete', id: 'design' }] })).status, 200);
  wait.finish(answer({ memory: [
    { op: 'add', kind: 'constraint', from: ['u1'], quote: text, text, nodes: ['@n1', '@n2'] },
    { op: 'add', kind: 'goal', from: ['u1'], quote: text, text: '위조한 요약', nodes: [] },
  ] }));
  const { status, json } = await pending;
  assert.equal(status, 200, json.error);
  assert.equal(json.moved, true);
  assert.deepEqual(json.notes, { base: 1, ops: [{ op: 'add', kind: 'constraint', from: ['u1'], quote: text, text, nodes: ['date'] }] });
});

test('재검토 8 범위 2 단독 세션은 재시작 후에도 이어진다', async (t) => {
  const flags = { submarineLuna: true, submarineDialogue: false };
  const first = await fixture(t, undefined, flags);
  const seat = await first.start();
  assert.equal((await first.legacy(seat)).status, 200);
  await first.app.close();
  const second = await fixture(t, undefined, flags, first.dir);
  assert.equal((await second.legacy(seat)).status, 200);
  assert.equal(second.old.length, 1);
});

test('카드 순서 재검토. 사건을 빠뜨리거나 바꿔도 실제로 열린 카드가 먼저 확인된다', async (t) => {
  const text = '방금 넣은 단계 다음에 알림 넣어 줘', named = '날짜 확인 다음에 알림 넣어 줘';
  const f = await fixture(t, async ({ context }) => {
    const { now: [{ text: said }] } = JSON.parse(context);
    return answer({
      acts: [commandAct('u1', said)],
      edit: {
        refs: said === named ? [{ as: 'r1', by: 'board', said: '날짜 확인', id: '@n1' }]
          : [{ as: 'r1', by: 'saved', said: '방금 넣은 단계', nth: 1 }],
        steps: [{ do: 'add', kind: 'draft', title: '알림', said, where: 'after', of: 'r1' }],
        excluded: [], evidence: { quote: said },
      },
    });
  });
  const seat = await f.start();
  const preview = async (request_id: string, base_rev: number) => {
    const response = await f.send('f_cake/submarine/propose', {
      ...seat, request_id, base_rev, command: { type: 'add', kind: 'draft', title: request_id },
    });
    assert.equal(response.status, 200, response.json.error);
    return response.json;
  };
  const first = await preview('저장한 단계', 0);
  const confirmed = await f.send('f_cake/submarine/confirm', {
    ...seat, proposal_id: first.proposal_id, digest: first.digest,
  });
  assert.equal(confirmed.status, 200, confirmed.json.error);
  const stored = confirmed.json;
  const saved = { ...stamp, rev: 1, id: 'saved', kind: 'saved' as const, receipt: stored.receipt_id,
    created: [], touched: { nodes: [], edges: [] } };
  const ask = (events: SubmarineDialogueRequest['events'], pending?: string) =>
    f.dialogue(seat, request({ rev: 1, now: [turn('u1', text, 1)], events, pending }));
  assert.equal((await ask([saved])).json.edit?.command.after, stored.targets.nodes[0]);

  const staged = await preview('미확정 단계', 1);
  const proposed = { ...stamp, rev: 1, id: 'card', kind: 'proposed' as const, proposal: staged.proposal_id, summary: staged.summary };
  const held = { ...proposed, kind: 'held' as const };
  const cases: [string, SubmarineDialogueRequest['events'], string?][] = [
    ['정상 제안', [saved, proposed], staged.summary],
    ['뒤바뀐 제안', [proposed, saved], staged.summary],
    ['정상 보류', [saved, held], staged.summary],
    ['뒤바뀐 보류', [held, saved], staged.summary],
    ['카드 정보 생략', [saved]],
    ['카드 ID와 요약 위조', [{ ...proposed, proposal: 'fake', summary: '위조한 카드' }, saved], '위조한 카드'],
    ['카드가 빠지고 영수증이 중복', [saved, { ...saved, id: 'same-receipt' }]],
    ['저장한 카드를 미확정이라고 주장', [saved, { ...proposed, proposal: stored.receipt_id, summary: stored.summary }], stored.summary],
  ];
  for (const [name, events, pending] of cases) await t.test(name, async () => {
    const result = await ask(events, pending);
    assert.equal(result.status, 200, result.json.error);
    assert.equal(result.json.edit, undefined);
    assert.match(result.json.ask?.text ?? '', /확정/);
  });
  const explicit = await f.dialogue(seat, request({ rev: 1, now: [turn('u1', named, 1)], events: [saved] }));
  assert.equal(explicit.status, 200, explicit.json.error);
  assert.deepEqual([explicit.json.edit?.command.source, explicit.json.edit?.command.target], ['date', 'design']);

  const withdrew = await f.send('f_cake/submarine/withdraw', { ...seat, proposal_id: staged.proposal_id });
  assert.equal(withdrew.status, 200, withdrew.json.error);
  const after = await ask([proposed, saved], staged.summary);
  assert.equal(after.json.edit?.command.after, stored.targets.nodes[0]);
  assert.equal((await f.send('f_cake')).json.doc.flow.rev, 1);

  const latest = await preview('두 번째 저장', 1);
  const accepted = await f.send('f_cake/submarine/confirm', {
    ...seat, proposal_id: latest.proposal_id, digest: latest.digest,
  });
  assert.equal(accepted.status, 200, accepted.json.error);
  const afterSave = await f.dialogue(seat, request({
    rev: 2, now: [turn('u1', text, 2)], events: [saved, { ...saved, id: 'latest', rev: 2, receipt: accepted.json.receipt_id }],
  }));
  assert.equal(afterSave.status, 200, afterSave.json.error);
  assert.equal(afterSave.json.edit?.command.after, accepted.json.targets.nodes[0]);
});

test('카드 순서 재검토. 범위 3 동의 전에 서버를 다시 열어도 기존 열린 카드를 확인한다', async (t) => {
  const first = await fixture(t), seat = await first.start();
  await preview(first, seat);
  await first.app.close();

  // This seat has never used either context route, so there is no older dialogue consent to revive.
  const reopened = await fixture(t, undefined, enabled, first.dir);
  const reply = await reopened.dialogue(seat, request({
    now: [turn('u1', '방금 넣은 단계 다음에 알림 넣어 줘')],
  }));
  assert.equal(reply.status, 200, reply.json.error);
  assert.equal(reply.json.edit, undefined);
  assert.match(reply.json.ask?.text ?? '', /확정/);
  const sent = JSON.parse(reopened.asked[0].context);
  assert.equal(sent.pending, '확정을 기다리는 제안이 있습니다.');
  assert.equal(sent.events.at(-1).kind, 'proposed');
  assert.doesNotMatch(reopened.asked[0].context, /제작 일정 잡기/);
});

test('작업 9 현재 카드의 보존 요청과 새 이름 원문을 따로 증명한다', async (t) => {
  const keep = '아니, 그건 그대로 두고 이름만 바꿔';
  const title = '출고 시간 확인';
  const explicit = '새로 넣는 거 이름을 ' + title + '으로';
  for (const mode of ['explicit', 'bare', 'wrong-title', 'whole-sentence', 'extra-action', 'wrong-object', 'wrong-first'] as const) await t.test(mode, async (t) => {
    const preserving = mode === 'wrong-first' ? '아니 그건 빼고 이름만 바꿔' : keep;
    const said = mode === 'bare' ? title : mode === 'extra-action' ? explicit + ' 하고 뒤에 포장 넣어 줘' :
      mode === 'wrong-object' ? '기존 단계 이름을 ' + title + '으로' : explicit;
    const quoted = mode === 'wrong-title' ? '시간 확인' : mode === 'whole-sentence' ? said : title;
    const f = await fixture(t, async ({ context }) => {
      const { now: [{ id, text }] } = JSON.parse(context);
      return text === preserving ? answer({ acts: [commandAct(id, text)], say: [], ask: { text: nameQuestion } }) :
        answer({ acts: [commandAct(id, quoted)], say: [], edit: { pendingTitle: quoted, evidence: { quote: quoted } } });
    });
    const seat = await f.start(), card = await preview(f, seat);
    const pending = card.summary;
    const events = [{ ...stamp, kind: 'proposed' as const, id: 'card', proposal: card.proposal_id, summary: pending }];
    const opening = { id: 'u1', text: preserving };
    const first = await f.dialogue(seat, request({ now: [turn('u1', preserving)], opening, pending, events }));
    assert.equal(first.status, 200, first.json.error);
    assert.equal(first.json.edit, undefined);

    const next = await f.dialogue(seat, request({
      v: 3, now: [turn('u3', said)], opening, pending, events,
      before: [{ id: 'a2', to: ['u1'], text: nameQuestion, rev: 0, nodes: [] }],
    }));
    assert.equal(next.status, 200, next.json.error);
    const accepted = mode === 'explicit' || mode === 'bare';
    assert.deepEqual(next.json.edit?.command, accepted ? { ...insert, title } : undefined);
    assert.equal(next.json.edit?.evidence.quote, accepted ? title : undefined);
    assert.equal(f.asked.map(({ context }) => JSON.parse(context).now[0].text).at(-1), said);
    assert.equal((await f.send('f_cake')).json.doc.flow.rev, 0);
  });
});

test('작업 9 방금 선택한 카드의 번호를 정정할 때만 같은 서버 목록을 쓴다', async (t) => {
  const ask = '어느 작업 자리부터 검토할까?';
  const title = '수량 점검';
  const picked = '두 번째 거 뒤에 ' + title + ' 넣어 줘';
  const corrected = '아니 첫 번째 거 뒤에 ' + title + ' 넣어 줘';
  const options = [{ title: '날짜 확인', node: '@n1' }, { title: '디자인 상담', node: '@n2' }];
  for (const mode of ['real', 'forged-list', 'forged-items', 'other-card', 'superseded-card',
    'intervening-dialogue', 'missing-origin', 'no-correction', 'wrong-title', 'wrong-epoch'] as const) await t.test(mode, async (t) => {
    const f = await fixture(t, async ({ context }) => {
      const { now: [{ id, text }] } = JSON.parse(context);
      if (text === ask) return answer({ options });
      if (text === '잠깐 다른 이야기를 하자') return answer();
      const number = text === picked ? 2 : 1;
      const said = number === 2 ? '두 번째 거' : '첫 번째 거';
      return answer({ acts: [commandAct(id, text)], edit: {
        refs: [{ as: 'r1', by: 'list', said, number }],
        steps: [{ do: 'add', kind: 'draft', title: mode === 'wrong-title' && number === 1 ? '검품' : title, said: text, where: 'after', of: 'r1' }],
        excluded: [], evidence: { quote: text },
      } });
    });
    const seat = await f.start();
    const discussion = await f.dialogue(seat, request({ now: [turn('u1', ask)] }));
    assert.equal(discussion.status, 200, discussion.json.error);
    const listed = { ...stamp, kind: 'listed' as const, id: 'list', items: discussion.json.options };
    const selection = await f.dialogue(seat, request({ now: [turn('u2', picked)], events: [listed] }));
    assert.equal(selection.status, 200, selection.json.error);
    assert.deepEqual(selection.json.edit?.command, { type: 'add', after: 'design', kind: 'draft', title });
    const first = await f.send('f_cake/submarine/propose', {
      ...seat, request_id: 'selected-from-list', base_rev: 0,
      command: mode === 'other-card' ? insert : selection.json.edit.command,
    });
    assert.equal(first.status, 200, first.json.error);
    const proposed = { ...stamp, kind: 'proposed' as const, id: 'proposal', proposal: first.json.proposal_id, summary: first.json.summary };
    if (mode === 'superseded-card') {
      assert.equal((await f.send('f_cake/submarine/propose', {
        ...seat, request_id: 'superseding-card', base_rev: 0, command: selection.json.edit.command,
      })).status, 200);
    }
    const events = [
      mode === 'forged-list' ? { ...listed, id: 'other-list' } :
        mode === 'forged-items' ? { ...listed, items: listed.items.slice(0, 1) } :
        mode === 'wrong-epoch' ? { ...listed, epoch: 0 } : listed,
      proposed,
    ];
    const origin = { ...turn('u2', picked), state: 'answered' as const };
    if (mode === 'intervening-dialogue') {
      assert.equal((await f.dialogue(seat, request({ now: [turn('u3', '잠깐 다른 이야기를 하자')], events, before: [origin] }))).status, 200);
    }
    const next = await f.dialogue(seat, request({
      now: [turn('u4', mode === 'no-correction' ? corrected.slice(3) : corrected)],
      events, pending: proposed.summary, before: mode === 'missing-origin' ? [] : [origin],
    }));
    assert.equal(next.status, 200, next.json.error);
    assert.deepEqual(next.json.edit?.command, mode === 'real' ? { ...insert, title } : undefined);
    const latest = JSON.parse(f.asked.at(-1)!.context);
    assert.equal(latest.events?.some(({ kind }: { kind: string }) => kind === 'listed') ?? false,
      mode === 'real' || mode === 'wrong-title');
    assert.equal((await f.send('f_cake')).json.doc.flow.rev, 0);
  });
});

const inspectionBoard: FlowDoc = {
  ...board('f_cake'),
  nodes: [['cut', '절단'], ['weld', '용접'], ['first-check', '검사'], ['dry', '건조'], ['second-check', '검사'], ['pack', '포장']]
    .map(([id, title]) => normalizeNode({ id, title, kind: 'draft' })),
  edges: [['cut-weld', 'cut', 'weld'], ['weld-check', 'weld', 'first-check'], ['check-dry', 'first-check', 'dry'],
    ['dry-check', 'dry', 'second-check'], ['check-pack', 'second-check', 'pack']]
    .map(([id, source, target]) => ({ id, source, target, label: '' })),
};

async function inspectionFixture(t: TestContext, ask: AskModel, doc = inspectionBoard) {
  const dir = await mkdtemp(join(tmpdir(), 'dialogue-inspection-'));
  seed(dir, doc);
  return fixture(t, ask, enabled, dir);
}

test('작업 9 표시한 노드와 목록의 대상을 그래프에서 대조한다', async (t) => {
  const query = '이 공정 전체에서 어느 단계를 확인할까요?';
  const pick = '두 번째 거 뒤에 치수 검사 넣어 줘';
  for (const mode of ['wrong-node', 'wrong-ask', 'wrong-described', 'ambiguous', 'swapped',
    'described', 'exact', 'old-revision'] as const) await t.test(mode, async (t) => {
    let offered: { title: string; node: string }[] = [];
    const f = await inspectionFixture(t, async ({ context }) => {
      const payload = JSON.parse(context), { id, text } = payload.now[0];
      if (text === query) {
        const [cut, weld, firstCheck, dry, secondCheck] = ['절단', '용접', '검사', '건조', '검사'].map((title, index) =>
          payload.board.nodes.filter((node: { title: string }) => node.title === title)[index === 4 ? 1 : 0]?.id);
        assert.ok(cut && weld && firstCheck && dry && secondCheck, '합성 선택에 필요한 모델 별칭');
        offered = mode === 'described' || mode === 'swapped' || mode === 'old-revision'
          ? [{ title: '용접 뒤 검사 (치수 검토)', node: firstCheck },
            { title: '검사 (건조 뒤, 표면 확인)', node: mode === 'swapped' ? firstCheck : secondCheck }]
          : [{ title: '건조 확인', node: dry }, {
            title: mode === 'ambiguous' ? '검사' : mode === 'wrong-described' ? '용접부터 확인' : '용접',
            node: mode === 'exact' ? weld : mode === 'ambiguous' ? firstCheck : cut,
          }];
        return mode === 'wrong-ask' ? answer({ ask: { text: '어느 항목을 고를까요?', options: offered } }) :
          answer({ options: offered });
      }
      return answer({ acts: [commandAct(id, text)], edit: {
        refs: [{ as: 'r1', by: 'list', said: '두 번째 거', number: 2 }],
        steps: [{ do: 'add', kind: 'draft', title: '치수 검사', said: text, where: 'after', of: 'r1' }],
        excluded: [], evidence: { quote: text },
      } });
    });
    const seat = await f.start();
    const first = await f.dialogue(seat, request({ now: [turn('u1', query)], focus: [] }));
    assert.equal(first.status, 200, first.json.error);
    const visible = first.json.ask?.options ?? first.json.options;
    const items = visible ?? [
      { number: 1, title: offered[0].title, target: { kind: 'node', id: 'dry' } },
      { number: 2, title: offered[1].title, target: { kind: 'node', id: 'cut' } },
    ];
    const rev = mode === 'old-revision' ? 1 : 0;
    if (rev) {
      const preview = await f.send('f_cake/submarine/propose', {
        ...seat, request_id: 'change-revision', base_rev: 0,
        command: { type: 'add', kind: 'draft', title: '출하 준비' },
      });
      assert.equal(preview.status, 200, preview.json.error);
      const changed = await f.send('f_cake/submarine/confirm', {
        ...seat, proposal_id: preview.json.proposal_id, digest: preview.json.digest,
      });
      assert.equal(changed.status, 200, changed.json.error);
    }
    const next = await f.dialogue(seat, request({
      rev, focus: [], now: [turn('u2', pick, rev)],
      events: [{ ...stamp, kind: 'listed', id: 'list', items }],
    }));
    assert.equal(next.status, 200, next.json.error);
    const edge = mode === 'described' ? 'check-pack' : mode === 'exact' ? 'weld-check' : undefined;
    assert.equal(next.json.edit?.command.edge, edge);
    if (!edge && !rev) assert.equal(visible, undefined);
    assert.equal((await f.send('f_cake')).json.doc.flow.rev, rev);
  });
});

test('작업 9 동명 노드의 상담 대상은 발화가 말한 이웃에서 확인한다', async (t) => {
  const rename = '그 검사 이름을 출하 검사로 바꾸자';
  for (const mode of ['wrong', 'right', 'contrast-board', 'contrast-right', 'contrast-parallel'] as const) await t.test(mode, async (t) => {
    const negative = mode === 'wrong' || mode === 'contrast-board';
    const accepted = mode === 'right' || mode === 'contrast-right';
    const target = negative ? 'first-check' : 'second-check';
    const name = mode.startsWith('contrast') ? '용접 뒤 검사 말고 건조 뒤에 있는 거' : '건조 뒤에 있는 거';
    const doc = mode === 'contrast-parallel' ? { ...inspectionBoard, edges: [
      ...inspectionBoard.edges, { id: 'parallel', source: 'dry', target: 'second-check', label: '추가 경로' },
    ] } : inspectionBoard;
    const f = await inspectionFixture(t, async ({ context }) => {
      const { now: [{ id, text }], board: { nodes } } = JSON.parse(context);
      const checks = nodes.filter((node: { title: string }) => node.title === '검사');
      const alias = checks[negative ? 0 : 1]?.id;
      assert.ok(alias);
      if (text === name) return answer({ say: [{ kind: 'opinion', text: '검사 기준을 확인하세요.', about: [alias] }] });
      const refs = mode === 'contrast-board' ? [
        { as: 'r2', by: 'board', said: '용접', id: nodes.find(({ title }: { title: string }) => title === '용접')?.id },
        { as: 'r1', by: 'board', said: '검사', id: alias, beside: 'r2' },
      ] : [{ as: 'r1', by: 'talk', said: '그 검사', id: alias }];
      return answer({ acts: [commandAct(id, text)], edit: {
        refs, steps: [{ do: 'rename', said: text, title: '출하 검사', of: 'r1' }], excluded: [], evidence: { quote: text },
      } });
    }, doc);
    const seat = await f.start();
    const scope = { focus: inspectionBoard.nodes.map(({ id }) => id) };
    const first = await f.dialogue(seat, request({ ...scope, now: [turn('u1', name)] }));
    assert.equal(first.status, 200, first.json.error);
    const next = await f.dialogue(seat, request({
      ...scope, now: [turn('u3', rename)], before: [
        { ...turn('u1', name), state: 'answered' },
        { id: 'a2', to: ['u1'], text: '검사 기준을 확인하세요.', nodes: [target], rev: 0 },
      ],
    }));
    assert.equal(next.status, 200, next.json.error);
    assert.equal(next.json.edit?.command.id, accepted ? target : undefined);
    assert.deepEqual(first.json.say[0].nodes, accepted ? [target] : []);
    assert.equal(first.json.say[0].text, '검사 기준을 확인하세요.');
  });
});

test('작업 9 보류한 원 카드의 직접 확정과 늦은 확정은 정정 근거를 건드리지 않는다', async (t) => {
  const keep = '아니 그건 그대로 두고 이름만 바꿔', title = '납품 계획 확인';
  let started!: () => void;
  const called = new Promise<void>((resolve) => { started = resolve; });
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => { release = resolve; });
  const f = await fixture(t, async ({ context }) => {
    const { now: [{ id, text }] } = JSON.parse(context);
    if (text === keep) {
      started();
      await waiting;
      return answer({ acts: [commandAct(id, text)], say: [], ask: { text: nameQuestion } });
    }
    return answer({ acts: [commandAct(id, text)], say: [], edit: { pendingTitle: title, evidence: { quote: title } } });
  });
  const seat = await f.start(), original = await preview(f, seat);
  const pending = original.summary;
  const events = [{ ...stamp, kind: 'held' as const, id: 'held', proposal: original.proposal_id, summary: pending }];
  const opening = { id: 'u1', text: keep };
  const asking = f.dialogue(seat, request({ now: [turn('u1', keep)], events, opening, pending }));
  await called;
  const confirm = (card: { proposal_id: string; digest: string }, epoch = seat.epoch) =>
    f.send('f_cake/submarine/confirm', { ...seat, epoch, proposal_id: card.proposal_id, digest: card.digest });
  const during = await confirm(original);
  release();
  const question = await asking;
  assert.equal(during.status, 409);
  assert.equal(during.json.code, 'stale_proposal');
  assert.equal(question.status, 200, question.json.error);
  assert.equal(question.json.ask?.text, nameQuestion);
  assert.equal((await confirm(original, seat.epoch + 1)).status, 409);
  const next = await f.dialogue(seat, request({
    now: [turn('u3', title)], events, opening, pending,
    before: [{ id: 'a2', to: ['u1'], text: nameQuestion, nodes: [], rev: 0 }],
  }));
  assert.equal(next.status, 200, next.json.error);
  assert.deepEqual(next.json.edit?.command, { ...insert, title });
  assert.equal((await f.send('f_cake')).json.doc.flow.rev, 0);
  const newCard = await f.send('f_cake/submarine/propose', {
    ...seat, request_id: 'renamed', base_rev: 0, command: next.json.edit.command,
  });
  assert.equal(newCard.status, 200, newCard.json.error);
  assert.equal((await confirm(original, seat.epoch + 1)).status, 409);
  assert.equal((await confirm(newCard.json)).status, 200);
  assert.equal((await f.send('f_cake')).json.doc.flow.rev, 1);
});

test('작업 9 현재 세션·판본·요약에서 확인한 정정만 기존 확정을 잠근다', async (t) => {
  const keep = '그건 그대로 두고 이름만 바꿔';
  for (const mode of ['wrong-summary', 'wrong-pending', 'wrong-card', 'wrong-epoch', 'not-correction',
    'wrong-revision', 'proposed', 'model-failure', 'stopped'] as const) await t.test(mode, async (t) => {
    const f = await fixture(t, async ({ context }) => {
      if (mode === 'model-failure') throw new Error('모의 응답 오류');
      const { now: [{ id, text }] } = JSON.parse(context);
      return answer({ acts: [commandAct(id, text)] });
    });
    const seat = await f.start(), original = await preview(f, seat);
    const events = [{
      ...stamp, kind: mode === 'proposed' ? 'proposed' as const : 'held' as const,
      id: 'card', epoch: mode === 'wrong-epoch' ? 0 : stamp.epoch,
      proposal: mode === 'wrong-card' ? 'invented-card' : original.proposal_id,
      summary: mode === 'wrong-summary' ? '다른 카드 설명' : original.summary,
    }];
    const reply = await f.dialogue(seat, request({
      now: [turn('u1', mode === 'not-correction' ? '어떤 단계인가요?' : keep)],
      rev: mode === 'wrong-revision' ? 1 : 0, events,
      pending: mode === 'wrong-pending' ? '잘못된 요약' : original.summary,
    }));
    if (mode === 'stopped') assert.equal((await f.send('f_cake/submarine/interrupt', seat)).status, 200);
    assert.equal(reply.status, mode === 'model-failure' ? 502 : mode === 'wrong-revision' ? 409 : 200);
    const confirmed = await f.send('f_cake/submarine/confirm', {
      ...seat, proposal_id: original.proposal_id, digest: original.digest,
    });
    assert.equal(confirmed.status, mode === 'model-failure' || mode === 'stopped' ? 409 : 200);
  });
});

test('작업 9 다른 세션에서 온 보류 요청과 옛 확정은 범위 2의 새 카드를 바꾸지 않는다', async (t) => {
  const keep = '아니 그건 그대로 두고 이름만 바꿔';
  const f = await fixture(t, async ({ context }) => {
    const { now: [{ id, text }] } = JSON.parse(context);
    return answer({ acts: [commandAct(id, text)] });
  });
  const old = await f.start(), original = await preview(f, old);
  const pending = original.summary;
  const events = [{ ...stamp, kind: 'held' as const, id: 'held', proposal: original.proposal_id, summary: pending }];
  assert.equal((await f.dialogue(old, request({ now: [turn('u1', keep)], pending, events }))).status, 200);
  const current = await f.start();
  assert.equal((await f.legacy(current)).status, 200);
  assert.equal((await f.dialogue(old, request({ now: [turn('u1', keep)], pending, events }))).status, 409);
  const proposal = await f.send('f_cake/submarine/propose', {
    ...current, request_id: 'scope-two-preview', base_rev: 0, command: insert,
  });
  assert.equal(proposal.status, 200, proposal.json.error);
  assert.equal((await f.send('f_cake/submarine/confirm', {
    ...current, epoch: current.epoch + 1, proposal_id: original.proposal_id, digest: original.digest,
  })).status, 409);
  assert.equal((await f.send('f_cake/submarine/confirm', {
    ...current, proposal_id: proposal.json.proposal_id, digest: proposal.json.digest,
  })).status, 200);
});

test('작업 9 묶음의 마지막 정정은 원 카드 확정만 막고 이름 근거는 만들지 않는다', async (t) => {
  const keep = '아니 그건 그대로 두고 이름만 바꿔', title = '납기 확인';
  const f = await fixture(t, async ({ context }) => {
    const { now } = JSON.parse(context), { id, text } = now.at(-1);
    return text === keep ? answer({ acts: [commandAct(id, text)], say: [], ask: { text: nameQuestion } }) :
      answer({ acts: [commandAct(id, text)], say: [], edit: { pendingTitle: text, evidence: { quote: text } } });
  });
  const seat = await f.start(), original = await preview(f, seat);
  const pending = original.summary;
  const events = [{ ...stamp, kind: 'held' as const, id: 'held', proposal: original.proposal_id, summary: pending }];
  const first = await f.dialogue(seat, request({
    now: [turn('u1', '이 공정을 어떻게 볼까?'), turn('u2', keep)], pending, events,
  }));
  assert.equal(first.status, 200, first.json.error);
  assert.equal(first.json.ask?.text, nameQuestion);
  const refused = await f.send('f_cake/submarine/confirm', {
    ...seat, proposal_id: original.proposal_id, digest: original.digest,
  });
  assert.deepEqual([refused.status, refused.json.code], [409, 'stale_proposal']);
  const next = await f.dialogue(seat, request({
    now: [turn('u4', title)], pending, events, before: [
      { ...turn('u2', keep), state: 'answered' },
      { id: 'a3', to: ['u2'], text: nameQuestion, rev: 0, nodes: [] },
    ],
  }));
  assert.equal(next.status, 200, next.json.error);
  assert.equal(next.json.edit, undefined);
  assert.equal((await f.send('f_cake')).json.doc.flow.rev, 0);
});

test('gServer / 멈춘 카드의 이름만 고치는 말은 정정으로 분류돼도, 상담 글과 함께 되물어도 같은 자리를 잇는다', async (t) => {
  const keep = '아니 그건 그대로 두고 이름만 바꿔', title = '수령 방법 확인', advice = '이름은 할 일이 드러나게 짓는 편이 좋습니다.';
  const long = '이름을 짓는 기준을 먼저 말씀드립니다. '.repeat(30).trim();
  for (const [mode, { act = 'correct', said = keep, say = advice, ask = nameQuestion, shown, accepted = true }] of Object.entries({
    'correct': {}, 'command': { act: 'command' }, 'own words': { ask: '그럼 뭐라고 부를까요?' }, 'long advice': { say: long },
    'not kept': { said: '아니 그건 빼고 이름만 바꿔', accepted: false }, 'only a question': { act: 'question', accepted: false },
    'other answer': { shown: () => '다른 의견입니다.\n' + nameQuestion, accepted: false },
  } as Record<string, { act?: string; said?: string; say?: string; ask?: string; shown?: () => string; accepted?: boolean }>)) await t.test(mode, async (t) => {
    const f = await fixture(t, async ({ context }) => {
      const { now: [{ id, text }] } = JSON.parse(context);
      return text === said ? answer({ acts: [{ id, act, quote: text }], say: [{ kind: 'opinion', text: say, about: [] }], ask: { text: ask } }) :
        answer({ acts: [commandAct(id, title)], edit: { pendingTitle: title, evidence: { quote: title } } });
    });
    const seat = await f.start(), card = await preview(f, seat), pending = card.summary;
    const events = [{ ...stamp, kind: 'held' as const, id: 'held', proposal: card.proposal_id, summary: pending }];
    const opening = { id: 'u1', text: said };
    const first = await f.dialogue(seat, request({ now: [turn('u1', said)], opening, pending, events }));
    assert.equal(first.status, 200, first.json.error);
    if (act !== 'question') assert.equal(first.json.ask?.text, nameQuestion);
    // The screen keeps what it showed: the advice, the facts and the question, up to 400 characters of it.
    const seen = shown?.() ?? [...first.json.say, ...first.json.facts, first.json.ask].map(({ text }: { text: string }) => text).join('\n').slice(0, 400);
    const next = await f.dialogue(seat, request({ v: 3, now: [turn('u3', '새로 넣는 거 이름을 ' + title + '으로')], opening, pending, events,
      before: [{ id: 'a2', to: ['u1'], text: seen, rev: 0, nodes: [] }] }));
    assert.equal(next.status, 200, next.json.error);
    assert.deepEqual(next.json.edit?.command, accepted ? { ...insert, title } : undefined);
    assert.equal((await f.send('f_cake')).json.doc.flow.rev, 0);
  });
});

const onward = (id: string, text: string, value: object, act = 'supplement') => answer({
  acts: [{ id, act, quote: text, target: '' }],
  edit: { refs: [], steps: [], excluded: [], evidence: { quote: text }, continue: { pick: null, accept: false, title: null, place: null, ...value } },
});
const advised = (title: string, where = 'after', id = '@n1') => ({
  refs: [{ as: 'r1', by: 'board', said: '날짜 확인', id, beside: null }],
  steps: [{ do: 'add', kind: 'draft', said: '권유', title, where, of: 'r1' }], excluded: [],
});
/** One question of the model side, then what the person says to it. */
async function openTalk(t: TestContext, first: object, value: object, act?: string) {
  const f = await fixture(t, async ({ context }) => {
    const { now } = JSON.parse(context), { id, text } = now.at(-1);
    return text === '뭐가 빠졌을까?' ? answer(first) : text === '다른 얘기인데' ? answer() : onward(id, text, value, act);
  });
  const seat = await f.start(), opening = { id: 'u1', text: '뭐가 빠졌을까?' };
  const asked = await f.dialogue(seat, request({ now: [turn('u1', opening.text)], opening }));
  assert.equal(asked.status, 200, asked.json.error);
  const shown = { id: 'a2', to: ['u1'], text: asked.json.ask?.text ?? asked.json.say[0].text, rev: 0, nodes: [] };
  const say = (text: string, more: Partial<SubmarineDialogueRequest> = {}) =>
    f.dialogue(seat, request({ v: 3, now: [turn('u3', text)], opening, before: [shown], ...more }));
  return { ...f, sent: () => f.asked.at(-1)!, seat, reply: asked.json, shown, opening, say };
}

test('gCarry / 앱이 권한 편집은 바로 다음 승낙에만 카드가 된다', async (t) => {
  const offer = [advised('재료 주문')], accept = { accept: true };
  const made = { ...insert, title: '재료 주문' };
  await t.test('승낙', async (t) => {
    const f = await openTalk(t, { offer }, accept);
    assert.match(f.reply.ask.text, /날짜 확인.*디자인 상담.*재료 주문.*넣을까요/);
    const next = await f.say('그러면 되겠네');
    assert.deepEqual(next.json.edit?.command, made);
    assert.equal(next.json.edit.evidence.quote, '그러면 되겠네');
    assert.equal(JSON.parse(f.sent().context).open.asked, 'consent');
    assert.equal((await f.send('f_cake')).json.doc.flow.rev, 0);
  });
  await t.test('이름을 바꿔 승낙', async (t) => {
    const f = await openTalk(t, { offer }, { accept: true, title: '초콜릿 주문' });
    assert.deepEqual((await f.say('초콜릿 주문이라고 하자')).json.edit?.command, { ...insert, title: '초콜릿 주문' });
  });
  for (const [name, value, text, act] of [
    ['말하지 않은 이름', { accept: true, title: '꾸민 이름' }, '그러자', 'supplement'],
    ['보내지 않은 자리', { accept: true, place: { where: 'after', node: '@n9', and: null } }, '그러자', 'supplement'],
    ['없는 번호', { pick: 4 }, '네 번째', 'supplement'],
    ['거절', accept, '아니 됐어', 'supplement'],
    ['질문', accept, '넣으면 뭐가 달라져?', 'question'],
  ] as const) await t.test(name, async (t) => {
    const f = await openTalk(t, { offer }, value, act);
    const next = await f.say(text);
    assert.equal(next.status, 200, next.json.error);
    assert.equal(next.json.edit, undefined);
  });
  await t.test('보드에 없는 별칭을 권하면 열지 않는다', async (t) => {
    const f = await openTalk(t, { offer: [advised('재료 주문', 'after', '@n9')] }, accept);
    assert.equal(f.reply.ask, undefined);
    assert.equal((await f.say('그러자')).json.edit, undefined);
  });
  await t.test('위조한 앞 답, 끼어든 이야기, 중지, 바뀐 카드', async (t) => {
    const forged = await openTalk(t, { offer }, accept);
    assert.equal((await forged.say('그러자', { before: [{ ...forged.shown, text: '다른 것을 넣을까요?' }] })).json.edit, undefined);
    const aside = await openTalk(t, { offer }, accept);
    assert.equal((await aside.dialogue(aside.seat, request({ now: [turn('u3', '다른 얘기인데')], opening: aside.opening, before: [aside.shown] }))).status, 200);
    assert.equal((await aside.say('그러자')).json.edit, undefined);
    const halted = await openTalk(t, { offer }, accept);
    assert.equal((await halted.send('f_cake/submarine/interrupt', { ...halted.seat, epoch: 2 })).status, 200);
    const later = await halted.dialogue({ ...halted.seat, epoch: 2 }, request({ v: 3, now: [turn('u3', '그러자')], opening: halted.opening, before: [halted.shown] }));
    assert.equal(later.json.edit, undefined);
    const carded = await openTalk(t, { offer }, accept);
    await preview(carded, carded.seat);
    assert.equal((await carded.say('그러자')).json.edit, undefined);
  });
  await t.test('두 권유에는 번호가 있어야 한다', async (t) => {
    const two = { offer: [advised('재료 주문'), advised('예산 확인')] };
    const vague = await openTalk(t, two, accept);
    assert.equal(vague.reply.ask.options.length, 2);
    assert.equal((await vague.say('그러자')).json.edit, undefined);
    const chosen = await openTalk(t, two, { pick: 2 });
    assert.deepEqual((await chosen.say('예산 쪽')).json.edit?.command, { ...insert, title: '예산 확인' });
  });
});

test('gCarry / 빠진 칸만 묻고 아는 칸은 이어받는다', async (t) => {
  const ask = { text: '이름은요?' };
  const f = await openTalk(t, { acts: [commandAct('u1', '뭐가 빠졌을까?')], ask, offer: [advised('')] }, { title: '시식' });
  assert.equal(f.reply.ask.text, ask.text);
  assert.deepEqual((await f.say('시식')).json.edit?.command, { ...insert, title: '시식' });
});

test('gCarry / 떠 있는 카드에서 이름이나 자리만 바꾸고 나머지는 그대로 둔다', async (t) => {
  for (const [name, text, value, command] of [
    ['이름', '제목은 견적 내기가 맞아', { title: '견적 내기' }, { ...insert, title: '견적 내기' }],
    ['자리', '디자인 상담 다음으로', { place: { where: 'after', node: '@n2', and: null } }, { type: 'add', kind: 'draft', title: insert.title, after: 'design' }],
    ['꾸민 이름', '좀 바꿔 볼까', { title: '꾸민 이름' }, undefined],
  ] as const) await t.test(name, async (t) => {
    const f = await fixture(t, async ({ context }) => { const { now: [{ id, text }] } = JSON.parse(context); return onward(id, text, value, 'correct'); });
    const seat = await f.start(), card = await preview(f, seat);
    const events = [{ ...stamp, kind: 'held' as const, id: 'held', proposal: card.proposal_id, summary: card.summary }];
    const next = await f.dialogue(seat, request({ now: [turn('u1', text)], pending: card.summary, events }));
    assert.equal(next.status, 200, next.json.error);
    assert.deepEqual(next.json.edit?.command, command);
    const forged = await f.dialogue(seat, request({ now: [turn('u2', text)], pending: card.summary, events: [{ ...events[0], proposal: 'invented' }] }));
    assert.equal(forged.json.edit, undefined);
  });
});

test('gCarry / 화면이 스스로 되물은 이름도 앞말과 보드에서 다시 세워 잇는다', async (t) => {
  const first = '검사 이름을 출하 검사로 바꿔 줘';
  const f = await inspectionFixture(t, async ({ context }) => { const { now: [{ id, text }] } = JSON.parse(context); return onward(id, text, { pick: 2 }); });
  const next = await f.dialogue(await f.start(), request({ focus: [], now: [turn('u3', '건조하고 나서 하는 거')], opening: { id: 'u1', text: first },
    before: [{ id: 'a2', to: ['u1'], text: '어느 것인가요?', rev: 0, nodes: [] }] }));
  assert.equal(next.status, 200, next.json.error);
  assert.deepEqual(next.json.edit?.command, { type: 'rename', id: 'second-check', title: '출하 검사' });
});

test('gCarry / 거두는 말은 지금 말의 인용일 때만 나가고 편집은 함께 나가지 않는다', async (t) => {
  for (const [quote, sent] of [['관둘래', true], ['없는 말', false]] as const) {
    const f = await fixture(t, async ({ context }) => {
      const { now: [{ id, text }] } = JSON.parse(context);
      return answer({ acts: [{ id, act: 'correct', quote: text }], withdraw: { quote }, ...(sent && { edit: { continue: { title: '관둘래' }, evidence: { quote: text } } }) });
    });
    const next = await f.dialogue(await f.start(), request({ now: [turn('u1', '이건 관둘래')] }));
    assert.equal(next.status, 200, next.json.error);
    assert.deepEqual(next.json.withdraw, sent ? { quote } : undefined);
    assert.equal(next.json.edit, undefined);
  }
});

test('gCarry / 열린 일이 없으면 보충과 정정의 편집은 카드가 되지 않고 시킨 말의 인용이 있어야 한다', async (t) => {
  const order = '날짜 확인 뒤에 시식 넣어 줘', hint = '참고로 날짜 확인 뒤에 시식을 하면 손님이 좋아하더라';
  const whole = (quote: string) => ({
    refs: [{ as: 'r1', said: '날짜 확인', by: 'board', id: '@n1' }],
    steps: [{ do: 'add', said: quote, kind: 'draft', title: '시식', where: 'after', of: 'r1' }], excluded: [], evidence: { quote },
  });
  const goesOn = (quote: string) => ({ refs: [], steps: [], excluded: [], evidence: { quote }, continue: { pick: null, accept: true, title: '시식', place: { where: 'after', node: '@n1', and: null } } });
  for (const [name, now, act, edit, made] of [
    ['시킨 말', [order], 'command', whole, true],
    ['보충', [hint], 'supplement', whole, false], ['정정', [hint], 'correct', whole, false],
    ['보충을 잇는 말로 적음', [hint], 'supplement', goesOn, false], ['정정을 잇는 말로 적음', [hint], 'correct', goesOn, false],
    ['시킨 말 곁의 보충을 인용함', ['이 흐름에 뭔가 넣어 줘', hint], 'supplement', whole, false],
  ] as const) await t.test(name, async (t) => {
    const f = await fixture(t, async ({ context }) => {
      const { now } = JSON.parse(context), { id, text } = now.at(-1);
      return answer({ acts: [...now.slice(0, -1).map((one: { id: string; text: string }) => commandAct(one.id, one.text)), { id, act, quote: text }], edit: edit(text) });
    });
    const next = await f.dialogue(await f.start(), request({ now: now.map((text, index) => turn('u' + (index + 1), text)) }));
    assert.equal(next.status, 200, next.json.error);
    assert.deepEqual(next.json.edit?.command, made ? { ...insert, title: '시식' } : undefined);
    assert.equal((await f.send('f_cake')).json.doc.flow.rev, 0);
  });
});

test('gCarry / 중지하거나 취소하면 앞의 권유와 되물음이 끝나고 그 뒤의 일은 막지 않는다', async (t) => {
  const offer = [advised('재료 주문')], accept = { accept: true }, ended = { words: false, card: false, open: true };
  await t.test('권유', async (t) => {
    const f = await openTalk(t, { offer }, accept);
    assert.equal((await f.say('그러자', { stopped: ended })).json.edit, undefined);
    assert.equal(JSON.parse(f.sent().context).open, undefined);
    // It does not come back with a later request that no longer tells of the stop.
    assert.equal((await f.say('그러자', { v: 4, now: [turn('u5', '그러자')] })).json.edit, undefined);
  });
  await t.test('되물음', async (t) => {
    const f = await openTalk(t, { acts: [commandAct('u1', '뭐가 빠졌을까?')], ask: { text: '이름은요?' }, offer: [advised('')] }, { title: '시식' });
    assert.equal((await f.say('시식', { stopped: ended })).json.edit, undefined);
  });
  await t.test('앞서 멈춘 것이 있다는 표시만으로는 끝나지 않는다', async (t) => {
    const f = await openTalk(t, { offer }, accept);
    assert.deepEqual((await f.say('그러자', { stopped: { words: true, card: true, open: false } })).json.edit?.command, { ...insert, title: '재료 주문' });
  });
  await t.test('중지 뒤에 새로 뜬 카드는 이어받는다', async (t) => {
    const f = await openTalk(t, { offer }, { title: '견적 내기' }), card = await preview(f, f.seat);
    const events = [{ ...stamp, kind: 'held' as const, id: 'held', proposal: card.proposal_id, summary: card.summary }];
    assert.deepEqual((await f.say('제목은 견적 내기가 맞아', { stopped: ended, pending: card.summary, events })).json.edit?.command, { ...insert, title: '견적 내기' });
  });
});

test('gCarry / 화면이 되물었다는 앞말은 증명되지 않으므로 모든 검사를 거친 미리보기까지만 간다', async (t) => {
  const first = '검사 이름을 출하 검사로 바꿔 줘', now = '건조하고 나서 하는 거';
  for (const [name, { said = first, value = { pick: 2 }, quote, act = 'supplement', more, made = false }] of Object.entries({
    '모든 검사를 거침': { made: true },
    '보드에 없는 노드': { said: '도장 이름을 출하 검사로 바꿔 줘', value: { accept: true } },
    '보드에 없는 노드로 꾸민 자리': { value: { place: { where: null, node: '@n99', and: null } } },
    '없는 번호': { value: { pick: 3 } },
    '승낙만으로는 고르지 못함': { value: { accept: true } },
    '지금 말에 없는 인용': { quote: '두 번째 검사로 하자' },
    '말하지 않은 이름': { value: { pick: 2, title: '꾸민 이름' } },
    '질문': { act: 'question' },
    '가린 노드': { more: { withheld: ['second-check'] } },
    '중지한 되물음': { more: { stopped: { words: false, card: false, open: true } } },
  } as Record<string, { said?: string; value?: object; quote?: string; act?: string; more?: Partial<SubmarineDialogueRequest>; made?: boolean }>)) await t.test(name, async (t) => {
    const f = await inspectionFixture(t, async ({ context }) => {
      const { now: [{ id, text }] } = JSON.parse(context);
      return answer({ acts: [{ id, act, quote: text }], edit: { refs: [], steps: [], excluded: [], evidence: { quote: quote ?? text }, continue: value } });
    });
    const next = await f.dialogue(await f.start(), request({ focus: [], now: [turn('u3', now)], opening: { id: 'u1', text: said },
      before: [{ id: 'a2', to: ['u1'], text: '어느 것인가요?', rev: 0, nodes: [] }], ...more }));
    assert.equal(next.status, 200, next.json.error);
    assert.deepEqual(next.json.edit?.command, made ? { type: 'rename', id: 'second-check', title: '출하 검사' } : undefined);
    // Nothing is written, and there is nothing to confirm until the person's screen asks the gate for a preview.
    const { doc } = (await f.send('f_cake')).json;
    assert.deepEqual([doc.flow.rev, doc.nodes.map(({ title }: { title: string }) => title)], [0, inspectionBoard.nodes.map(({ title }) => title)]);
  });
});

test('gCarry / 말한 번호와 모델이 고른 것이 다르면 되묻고, 옳게 고르면 잇는다', async (t) => {
  const first = '뒤쪽 검사를 출하 검사라고 바꿔 줘';
  const whole = (names: Map<string, string>, id: string, said: string) => ({ refs: [{ as: 'r1', said: '검사', by: 'board', id: names.get(id) }],
    steps: [{ do: 'rename', said, title: '출하 검사', of: 'r1' }], excluded: [], evidence: { quote: said } });
  const goesOn = (value: object, said: string) => ({ refs: [], steps: [], excluded: [], evidence: { quote: said }, continue: { pick: null, accept: false, title: null, place: null, ...value } });
  for (const [name, said, value, made] of [
    ['번호가 맞음', '2번', { pick: 2 }, 'second-check'], ['번호가 틀림', '2번', { pick: 1 }, undefined], ['말끝이 붙음', '두 번째 거로 가자', { pick: 1 }, undefined],
    ['온전한 편집이 틀림', '두 번째 거로 가자', 'first-check', undefined], ['온전한 편집이 맞음', '두 번째 거로 가자', 'second-check', 'second-check'],
    ['물린 번호를 고름', '첫 번째 말고 두 번째', { pick: 1 }, undefined], ['물린 번호는 세지 않음', '첫 번째 말고 두 번째', { pick: 2 }, 'second-check'],
    ['자리로 적음', '두 번째로 할게', { place: { where: null, node: 'first-check', and: null } }, undefined], ['번호를 말하지 않음', '포장 바로 앞에 있는 거', { pick: 2 }, 'second-check'],
  ] as const) await t.test(name, async (t) => {
    const f = await inspectionFixture(t, async ({ context }) => {
      const { now: [{ id, text }], board: { nodes } } = JSON.parse(context), aliases = nodes.filter(({ title }: { title: string }) => title === '검사').map((node: { id: string }) => node.id);
      const names = new Map([['first-check', aliases[0]], ['second-check', aliases[1]]]);
      const placed = typeof value === 'object' && 'place' in value ? { place: { ...value.place, node: names.get(value.place.node) } } : value;
      return answer({ acts: [{ id, act: 'command', quote: text }], edit: text === first ? whole(names, 'second-check', text) : typeof placed === 'string' ? whole(names, placed, text) : goesOn(placed, text) });
    });
    const seat = await f.start(), opening = { id: 'u1', text: first };
    const asked = await f.dialogue(seat, request({ focus: [], now: [turn('u1', first)], opening }));
    assert.deepEqual(asked.json.ask?.options?.map(({ number }: { number: number }) => number), [1, 2]);
    const next = await f.dialogue(seat, request({ v: 3, focus: [], now: [turn('u3', said)], opening, before: [{ id: 'a2', to: ['u1'], text: asked.json.ask.text, rev: 0, nodes: [] }] }));
    assert.equal(next.status, 200, next.json.error);
    assert.deepEqual(next.json.edit?.command, made ? { type: 'rename', id: made, title: '출하 검사' } : undefined);
    if (made) return;
    assert.deepEqual(next.json.ask.options.map(({ target }: { target: { id: string } }) => target.id), ['first-check', 'second-check']);
  });
  await t.test('이름 목록의 번호와 다른 이름', async (t) => {
    const two = { offer: [advised('재료 주문'), advised('예산 확인')] };
    assert.equal((await (await openTalk(t, two, { pick: 1 })).say('2번으로 가자')).json.edit, undefined);
    assert.equal((await (await openTalk(t, two, { title: '재료 주문' })).say('2번으로 가자')).json.edit, undefined);
    // A number that belongs to the new name is none that chooses.
    assert.deepEqual((await (await openTalk(t, two, { pick: 1, title: '2번 창고 주문' })).say('첫 번째인데 이름은 2번 창고 주문')).json.edit?.command, { ...insert, title: '2번 창고 주문' });
  });
});

test('gCarry / 거두면서 새로 시키면 둘 다 나가고, 거둔 편집은 그대로 돌아오지 않는다', async (t) => {
  const order = (said: string, title: string, id: string) => ({ refs: [{ as: 'r1', said: id === '@n1' ? '날짜 확인' : '디자인 상담', by: 'board', id }],
    steps: [{ do: 'add', said, kind: 'draft', title, where: 'after', of: 'r1' }], excluded: [], evidence: { quote: said } });
  const goesOn = (value: object, quote: string) => ({ refs: [], steps: [], excluded: [], evidence: { quote }, continue: { pick: null, accept: false, title: null, place: null, ...value } });
  for (const [name, text, quote, edit, made] of [
    ['새 편집', '그건 관두고 디자인 상담 뒤에 포장 확인 넣어 줘', '그건 관두고', (said: string) => order(said, '포장 확인', '@n2'), { type: 'add', kind: 'draft', title: '포장 확인', after: 'design' }],
    ['같은 편집', '그건 관두고 날짜 확인 뒤에 제작 일정 잡기 넣어 줘', '그건 관두고', (said: string) => order(said, insert.title, '@n1'), undefined],
    ['거둔 것을 승낙으로 채움', '그건 관둘래', '그건 관둘래', (said: string) => goesOn({ accept: true }, said), undefined],
    ['말하지 않은 이름', '그건 관둘래', '그건 관둘래', (said: string) => goesOn({ title: '꾸민 이름' }, said), undefined],
    ['거두는 말만', '그건 관둘래', '그건 관둘래', () => null, undefined],
  ] as const) await t.test(name, async (t) => {
    const f = await fixture(t, async ({ context }) => {
      const { now: [{ id, text }] } = JSON.parse(context);
      return answer({ acts: [{ id, act: 'command', quote: text }], withdraw: { quote }, edit: edit(text) });
    });
    const seat = await f.start(), card = await preview(f, seat);
    const events = [{ ...stamp, kind: 'proposed' as const, id: 'shown', proposal: card.proposal_id, summary: card.summary }];
    const next = await f.dialogue(seat, request({ now: [turn('u1', text)], pending: card.summary, events }));
    assert.equal(next.status, 200, next.json.error);
    assert.deepEqual(next.json.withdraw, { quote });
    assert.deepEqual(next.json.edit?.command, made);
    if (!made) assert.equal(next.json.ask, undefined);
    assert.equal((await f.send('f_cake')).json.doc.flow.rev, 0);
  });
  for (const [state, made] of [['열린 채', true], ['거둠', true], ['거둔 뒤 다른 카드', false], ['다른 카드로 바뀜', false]] as const) await t.test('새 편집의 빈칸은 거둔 카드 없이 잇는다 · ' + state, async (t) => {
    const text = '그건 관두고 디자인 상담 뒤에 하나 넣어 줘';
    const f = await fixture(t, async ({ context }) => {
      const { now: [{ id, text: said }] } = JSON.parse(context);
      return said === text ? answer({ acts: [commandAct(id, said)], withdraw: { quote: '그건 관두고' }, ask: { text: '이름은요?' }, offer: [advised('', 'after', '@n2')].map((one) => ({ ...one, refs: [{ ...one.refs[0], said: '디자인 상담' }] })) })
        : onward(id, said, { title: '포장 확인' });
    });
    const seat = await f.start(), card = await preview(f, seat), opening = { id: 'u1', text };
    const events = [{ ...stamp, kind: 'proposed' as const, id: 'shown', proposal: card.proposal_id, summary: card.summary }];
    const first = await f.dialogue(seat, request({ now: [turn('u1', text)], opening, pending: card.summary, events }));
    assert.deepEqual([first.json.withdraw, first.json.edit, first.json.ask?.text], [{ quote: '그건 관두고' }, undefined, '이름은요?']);
    // The screen takes the card back only after the answer that asks.
    if (state.startsWith('거')) assert.equal((await f.send('f_cake/submarine/withdraw', { ...seat, proposal_id: card.proposal_id })).status, 200);
    if (state.endsWith('다른 카드') || state.startsWith('다른')) assert.equal((await f.send('f_cake/submarine/propose', { ...seat, request_id: 'other', base_rev: 0, command: { ...insert, title: '다른 단계' } })).status, 200);
    const next = await f.dialogue(seat, request({ v: 3, now: [turn('u3', '포장 확인')], opening, before: [{ id: 'a2', to: ['u1'], text: first.json.ask.text, rev: 0, nodes: [] }], stopped: { words: false, card: true } }));
    assert.deepEqual(next.json.edit?.command, made ? { type: 'add', kind: 'draft', title: '포장 확인', after: 'design' } : undefined);
  });
});

test('gCarry / 시키거나 승낙했는데 편집이 없으면 한 번 다시 묻고, 그래도 없으면 제안이 없다고만 알린다', async (t) => {
  const claim = [{ kind: 'opinion', text: '넣었습니다.', about: [] }], offer = [advised('재료 주문')], made = { ...insert, title: '재료 주문' };
  /** What the model gives to the yes, one answer after the other. */
  const talk = async (t: TestContext, ...replies: ((id: string, text: string) => ReturnType<typeof answer>)[]) => {
    let at = 0;
    const f = await fixture(t, async ({ context }) => { const { now } = JSON.parse(context), { id, text } = now.at(-1); return text === '뭐가 빠졌을까?' ? answer({ offer }) : replies[Math.min(at++, replies.length - 1)](id, text); });
    const seat = await f.start(), opening = { id: 'u1', text: '뭐가 빠졌을까?' }, asked = await f.dialogue(seat, request({ now: [turn('u1', opening.text)], opening }));
    const say = (id: string, text: string, shown: string) => f.dialogue(seat, request({ v: 3, now: [turn(id, text)], opening, before: [{ id: 'a' + id, to: [id === 'u3' ? 'u1' : 'u3'], text: shown, rev: 0, nodes: [] }],
      ...(id !== 'u3' && { before: [{ ...turn('u3', '응 넣어 줘'), state: 'answered' as const }, { id: 'a' + id, to: ['u3'], text: shown, rev: 0, nodes: [] }] }) }));
    return { calls: f.asked, first: asked.json, say };
  };
  const nothing = (id: string, text: string) => answer({ acts: [commandAct(id, text)], say: claim }), yes = (id: string, text: string) => onward(id, text, { accept: true });
  await t.test('다시 물어 편집을 받음', async (t) => {
    const f = await talk(t, nothing, yes), next = await f.say('u3', '응 넣어 줘', f.first.ask.text);
    assert.deepEqual([next.json.edit?.command, f.calls.length, f.first.edit], [made, 3, undefined]);
  });
  await t.test('끝내 없음', async (t) => {
    const f = await talk(t, nothing, nothing, yes), next = await f.say('u3', '응 넣어 줘', f.first.ask.text);
    assert.equal(next.json.edit, undefined);
    assert.equal(next.json.say[0].text, '넣었습니다.');
    assert.match(next.json.ask.text, /아직 제안을 만들지 못했습니다.*말해 주세요/);
    assert.doesNotMatch(next.json.ask.text, /까요/);
    assert.equal((await f.say('u5', '응', next.json.ask.text)).json.edit, undefined, '무엇에 대한 응인지 다시 말해야 한다');
  });
  for (const [name, act, text, more] of [['보충', 'supplement', '그 재료는 비싸더라', {}], ['질문', 'question', '재료는 어디서 사?', {}], ['모델이 스스로 물음', 'command', '응 넣어 줘', { ask: { text: '어디에 넣을까요?' } }]] as const)
    await t.test('알리지 않음 · ' + name, async (t) => {
      const f = await talk(t, (id, said) => answer({ acts: [{ id, act, quote: said }], ...more })), next = await f.say('u3', text, f.first.ask.text);
      assert.equal(next.status, 200, next.json.error);
      assert.doesNotMatch(next.json.ask?.text ?? '', /만들지 못했습니다/);
    });
  await t.test('카드를 고치라는 말', async (t) => {
    let at = 0;
    const f = await fixture(t, async ({ context }) => { const { now: [{ id, text }] } = JSON.parse(context);
      return at++ < 2 ? answer({ acts: [{ id, act: 'correct', quote: text }], say: claim }) : onward(id, text, { title: '일정 상의' }); });
    const seat = await f.start(), card = await preview(f, seat), events = [{ ...stamp, kind: 'proposed' as const, id: 'shown', proposal: card.proposal_id, summary: card.summary }];
    const next = await f.dialogue(seat, request({ now: [turn('u1', '이름은 일정 상의가 낫겠어')], pending: card.summary, events }));
    // The screen may have stopped the card for these words, so nothing is said of its button.
    assert.deepEqual([next.json.edit, next.json.ask?.text], [undefined, '제안을 바꾸지 못했습니다. 바꿀 것이 있으면 새 이름이나 자리를 말해 주세요.']);
    const again = await f.dialogue(seat, request({ v: 3, now: [turn('u3', '일정 상의')], opening: { id: 'u1', text: '이름은 일정 상의가 낫겠어' }, before: [{ id: 'a2', to: ['u1'], text: next.json.ask.text, rev: 0, nodes: [] }], pending: card.summary, events }));
    assert.deepEqual(again.json.edit?.command, { ...insert, title: '일정 상의' });
  });
  await t.test('열린 일이 없는 명령은 말한 만큼 남긴다', async (t) => {
    const f = await fixture(t, async ({ context }) => { const { now: [{ id, text }] } = JSON.parse(context); return nothing(id, text); });
    const next = await f.dialogue(await f.start(), request({ now: [turn('u1', '날짜 확인 뒤에 시식 넣어 줘')] }));
    assert.match(next.json.ask.text, /아직 제안을 만들지 못했습니다.*날짜 확인.*시식.*넣을까요/);
    assert.equal(f.asked.length, 2);
    // A request for something else than an edit is none.
    const other = await f.dialogue(await f.start(), request({ now: [turn('u1', '세 줄로 요약해 줘')] }));
    assert.equal(other.json.ask, undefined);
  });
});

test('gCarry / 승낙은 그 말의 종류가 받쳐 줄 때만 카드가 된다', async (t) => {
  for (const [act, made] of [['command', true], ['supplement', true], ['correct', false], ['question', false], ['shift', false], [undefined, false]] as const) await t.test(act ?? '종류 없음', async (t) => {
    const f = await fixture(t, async ({ context }) => {
      const { now: [{ id, text }] } = JSON.parse(context);
      return text === '뭐가 빠졌을까?' ? answer({ offer: [advised('재료 주문')] }) : answer({ acts: act ? [{ id, act, quote: text }] : [], edit: { refs: [], steps: [], excluded: [], evidence: { quote: text }, continue: { pick: null, accept: true, title: null, place: null } } });
    });
    const seat = await f.start(), opening = { id: 'u1', text: '뭐가 빠졌을까?' }, asked = await f.dialogue(seat, request({ now: [turn('u1', opening.text)], opening }));
    const next = await f.dialogue(seat, request({ v: 3, now: [turn('u3', '그거 괜찮겠네')], opening, before: [{ id: 'a2', to: ['u1'], text: asked.json.ask.text, rev: 0, nodes: [] }] }));
    assert.deepEqual(next.json.edit?.command, made ? { ...insert, title: '재료 주문' } : undefined);
  });
});

test('gCarry / 물리친 권유는 다시 묻지 않고 뒤따른 응으로도 카드가 되지 않는다', async (t) => {
  const offer = [advised('재료 주문')];
  for (const act of ['correct', 'command', 'supplement']) for (const [text, told, calls] of [
    ['재료는 안 넣을래', false, 2], ['그건 넣지 마', false, 2], ['그 얘기는 접자', act !== 'supplement', act === 'supplement' ? 2 : 3],
  ] as const) await t.test(act + ' · ' + text, async (t) => {
    const f = await fixture(t, async ({ context }) => { const { now } = JSON.parse(context), { id, text: said } = now.at(-1);
      return said === '뭐가 빠졌을까?' ? answer({ offer }) : said === '응 고마워' ? onward(id, said, { accept: true }) : answer({ acts: [{ id, act, quote: said }], say: [{ kind: 'opinion', text: '알겠습니다.', about: [] }] }); });
    const seat = await f.start(), opening = { id: 'u1', text: '뭐가 빠졌을까?' }, asked = await f.dialogue(seat, request({ now: [turn('u1', opening.text)], opening }));
    const first = { id: 'a2', to: ['u1'], text: asked.json.ask.text, rev: 0, nodes: [] };
    const next = await f.dialogue(seat, request({ v: 3, now: [turn('u3', text)], opening, before: [first] }));
    assert.equal(next.status, 200, next.json.error);
    assert.equal(next.json.say[0].text, '알겠습니다.');
    assert.equal(/만들지 못했습니다/.test(next.json.ask?.text ?? ''), told);
    assert.doesNotMatch(next.json.ask?.text ?? '', /재료 주문|까요/);
    assert.equal(f.asked.length, calls);
    const shown = next.json.ask ? [next.json.say[0].text, next.json.ask.text].join('\n') : next.json.say[0].text;
    const thanks = await f.dialogue(seat, request({ v: 4, now: [turn('u5', '응 고마워')], opening, before: [first, { ...turn('u3', text), state: 'answered' }, { id: 'a4', to: ['u3'], text: shown, rev: 0, nodes: [] }] }));
    assert.equal(thanks.status, 200, thanks.json.error);
    assert.equal(thanks.json.edit, undefined);
    assert.equal(JSON.parse(f.asked.at(-1)!.context).open, undefined);
  });
});

test('gCarry / 편집을 시키지 않은 말에는 제안이 없다는 말을 붙이지 않는다', async (t) => {
  // Nothing is open here. Words that turn something down are no order, whatever the model calls them.
  for (const [text, told] of [['시식은 안 넣을래', false], ['그건 넣지 마', false], ['날짜 확인 말고 재료 준비 뒤에 시식 넣어 줘', true]] as const) await t.test('열린 일 없음 · ' + text, async (t) => {
    const f = await fixture(t, async ({ context }) => { const { now: [{ id, text: said }] } = JSON.parse(context); return answer({ acts: [commandAct(id, said)], say: [{ kind: 'opinion', text: '알겠습니다.', about: [] }] }); });
    const next = await f.dialogue(await f.start(), request({ now: [turn('u1', text)] }));
    assert.equal(next.status, 200, next.json.error);
    assert.deepEqual([next.json.edit, f.asked.length], [undefined, told ? 2 : 1]);
    assert.equal(/만들지 못했습니다|까요/.test(next.json.ask?.text ?? ''), told);
  });
  for (const [text, told] of [['둘 다 설명 좀 해 줘', false], ['둘을 비교해 줘', false], ['장단점도 정리해 줘', false], ['응 그걸로 해 주라', true], ['두 번째로 부탁해', true], ['응', true]] as const) await t.test(text, async (t) => {
    const f = await openTalk(t, { offer: [advised('재료 주문'), advised('시식')] }, {});
    assert.equal(f.reply.ask.options.length, 2);
    const g = await fixture(t, async ({ context }) => { const { now: [{ id, text: said }] } = JSON.parse(context);
      return said === '뭐가 빠졌을까?' ? answer({ offer: [advised('재료 주문'), advised('시식')] }) : answer({ acts: [commandAct(id, said)], say: [{ kind: 'opinion', text: '두 단계의 뜻입니다.', about: [] }] }); });
    const seat = await g.start(), asked = await g.dialogue(seat, request({ now: [turn('u1', f.opening.text)], opening: f.opening }));
    const next = await g.dialogue(seat, request({ v: 3, now: [turn('u3', text)], opening: f.opening, before: [{ id: 'a2', to: ['u1'], text: asked.json.ask.text, rev: 0, nodes: [] }] }));
    assert.equal(next.status, 200, next.json.error);
    assert.equal(next.json.edit, undefined);
    assert.equal(/만들지 못했습니다/.test(next.json.ask?.text ?? ''), told);
  });
});

test('gCarry / 이름과 자리를 스스로 말한 부탁의 숫자는 보기 번호로 읽지 않고, 같은 번호를 두 번 되묻지 않는다', async (t) => {
  const dry = { type: 'insert', edge: 'check-dry', source: 'first-check', target: 'dry', kind: 'draft', title: '습도 확인' };
  /** Two offers, then the same words as often as asked. The model always gives the edit at this place, or picks this number. */
  const talk = async (t: TestContext, texts: readonly string[], given: { of: string; nth?: number; title: string; where?: string } | number, first?: object) => {
    const put = (names: Map<string, string[]>, { of, nth = 0, title, where = 'before' }: { of: string; nth?: number; title: string; where?: string }, said: string) => ({
      refs: [{ as: 'r1', said: of, by: 'board', id: names.get(of)![nth], beside: null }], steps: [{ do: 'add', said, kind: 'draft', title, where, of: 'r1' }], excluded: [] });
    const f = await inspectionFixture(t, async ({ context }) => {
      const { now: [{ id, text }], board: { nodes } } = JSON.parse(context), names = new Map<string, string[]>();
      for (const { id, title } of nodes) names.set(title, [...names.get(title) ?? [], id]);
      if (text === '뭐가 빠졌을까?') return answer({ offer: [put(names, { of: '용접', title: '사진 찍기' }, '권유'), put(names, { of: '포장', title: '서명 받기' }, '권유')], ...first });
      return answer({ acts: [commandAct(id, text)], edit: typeof given === 'number' ? { refs: [], steps: [], excluded: [], evidence: { quote: text }, continue: { pick: given, accept: false, title: null, place: null } } : { ...put(names, given, text), evidence: { quote: text } } });
    });
    const seat = await f.start(), opening = { id: 'u1', text: '뭐가 빠졌을까?' }, before: SubmarineDialogueRequest['before'] = [], replies = [];
    for (const [index, text] of [opening.text, ...texts].entries()) {
      const id = 'u' + (index * 2 + 1), next = await f.dialogue(seat, request({ v: 2 + index, focus: [], now: [turn(id, text)], opening, before: [...before] }));
      assert.equal(next.status, 200, next.json.error);
      if (index) before.push({ ...turn(id, text), state: 'answered' });
      before.push({ id: 'a' + (index * 2 + 2), to: [id], text: next.json.ask?.text ?? next.json.say[0].text, rev: 0, nodes: [] });
      replies.push(next.json);
    }
    assert.equal(replies[0].ask.options.length, 2);
    return replies.slice(1);
  };
  for (const text of ['네 번째 단계인 건조 앞에 습도 확인 넣어 줘', '두 번째 손님부터는 건조 앞에 습도 확인 넣어 줘'])
    await t.test(text, async (t) => assert.deepEqual((await talk(t, [text], { of: '건조', title: '습도 확인' }))[0].edit?.command, dry));
  await t.test('이름이 같은 노드는 이름만으로 정해지지 않아 묻는다', async (t) => {
    const [next] = await talk(t, ['두 번째 검사 뒤에 습도 확인 넣어 줘'], { of: '검사', title: '습도 확인', where: 'after' });
    assert.equal(next.edit, undefined);
  });
  await t.test('말한 번호가 보기에 있고 편집이 다른 보기와 같으면 이름을 말해도 묻는다', async (t) => {
    const [next] = await talk(t, ['두 번째로 용접 앞에 사진 찍기 넣어 줘'], { of: '용접', title: '사진 찍기' });
    assert.equal(next.edit, undefined);
    assert.match(next.ask.text, /몇 번/);
  });
  await t.test('되풀이하지 않음', async (t) => {
    const [one, two, three] = await talk(t, ['두 번째로 부탁해', '두 번째', '두 번째'], 1);
    assert.deepEqual([one.edit, two.edit, three.edit], [undefined, undefined, undefined]);
    assert.match(one.ask.text, /몇 번/);
    assert.match(two.ask.text, /이름과 자리/);
    for (const next of [two, three]) assert.doesNotMatch(next.ask?.text ?? '', /몇 번/);
  });
  await t.test('보기에 없는 번호도 되풀이해 묻지 않음', async (t) => {
    const [one, two] = await talk(t, ['다섯 번째로 부탁해', '다섯 번째'], 5);
    assert.match(one.ask.text, /몇 번/);
    assert.match(two.ask.text, /이름과 자리/);
  });
  await t.test('번호를 바르게 말하면 이어진다', async (t) => {
    const [next] = await talk(t, ['첫 번째로 부탁해'], 1);
    assert.equal(next.edit?.command.title, '사진 찍기');
  });
});

test('gCarry / 물음표로 끝난 말의 승낙은 모델이 시킨 말로 보지 않으면 카드 대신 다시 묻고 권유를 남긴다', async (t) => {
  const made = { ...insert, title: '재료 주문' };
  for (const [act, card] of [['supplement', false], ['command', true]] as const) await t.test(act, async (t) => {
    const f = await fixture(t, async ({ context }) => { const { now: [{ id, text }] } = JSON.parse(context);
      return text === '뭐가 빠졌을까?' ? answer({ offer: [advised('재료 주문')] }) : onward(id, text, { accept: true }, text === '응' ? 'supplement' : act); });
    const seat = await f.start(), opening = { id: 'u1', text: '뭐가 빠졌을까?' }, asked = await f.dialogue(seat, request({ now: [turn('u1', opening.text)], opening }));
    const first = { id: 'a2', to: ['u1'], text: asked.json.ask.text, rev: 0, nodes: [] };
    const next = await f.dialogue(seat, request({ v: 3, now: [turn('u3', '그거 매번 해야 돼?')], opening, before: [first] }));
    assert.equal(next.status, 200, next.json.error);
    assert.deepEqual(next.json.edit?.command, card ? made : undefined);
    if (card) return;
    assert.match(next.json.ask.text, /재료 주문.*넣을까요/);
    const yes = await f.dialogue(seat, request({ v: 4, now: [turn('u5', '응')], opening, before: [first, { ...turn('u3', '그거 매번 해야 돼?'), state: 'answered' }, { id: 'a4', to: ['u3'], text: next.json.ask.text, rev: 0, nodes: [] }] }));
    assert.deepEqual(yes.json.edit?.command, made);
  });
});

test('gCarry / 멈춘 카드는 마지막 말이 시킨 말이고 그 말을 그대로 인용하면 되살리고, 멈춘 말은 정해진 말만 되살린다', async (t) => {
  const card = { words: false, card: true };
  for (const [name, now, quote, stopped, what, restored, act] of [
    ['제 말로 부탁함', ['아까 띄웠던 거 다시 올려 봐'], '아까 띄웠던 거 다시 올려 봐', card, 'card', true, 'command'],
    ['정정', ['아 취소한 건 물릴래'], '아 취소한 건 물릴래', card, 'card', false, 'correct'],
    ['다시 보여 주지 말라고 함', ['아까 그 카드 다시 보여 주지 마'], '아까 그 카드 다시 보여 주지 마', card, 'card', false, 'command'],
    ['꺼내지 말라고 함', ['그 카드 다시는 꺼내지 마'], '그 카드 다시', card, 'card', false, 'command'],
    ['질문', ['시식은 어디서 하는 게 좋아?'], '시식은 어디서 하는 게 좋아?', card, 'card', false, 'question'],
    ['종류 없음', ['두 번째'], '두 번째', card, 'card', false, undefined],
    ['정해진 말은 종류가 없어도 됨', ['카드 다시 보여 줘.'], '카드 다시 보여 줘', card, 'card', true, undefined],
    ['말의 일부를 인용함', ['어 그거 다시 올려 봐'], '다시 올려 봐', card, 'card', true, 'command'],
    ['지금 말에 없는 인용', ['어 그거 다시 올려 봐'], '카드 다시 보여 줘', card, 'card', false, 'command'],
    ['멈춘 카드가 없음', ['어 그거 다시 올려 봐'], '다시 올려 봐', { words: true, card: false }, 'card', false, 'command'],
    ['뒤에서 뒤집음', ['카드 다시 보여 줘', '아니다 새로 하자'], '카드 다시 보여 줘', card, 'card', false, 'command'],
    ['멈춘 말을 제 말로 부탁함', ['아까 그 질문 말이야'], '아까 그 질문 말이야', { words: true, card: false }, 'words', false, 'command'],
  ] as const) await t.test(name, async (t) => {
    const f = await fixture(t, async ({ context }) => { const { id, text } = JSON.parse(context).now.at(-1); return answer({ acts: act ? [{ id, act, quote: text }] : [], restore: { what, quote } }); });
    const next = await f.dialogue(await f.start(), request({ now: now.map((text, index) => turn('u' + (index + 1), text)), stopped }));
    assert.equal(next.status, 200, next.json.error);
    assert.deepEqual(next.json.restore, restored ? { what, quote } : undefined);
  });
});

test('gCarry / 규격대로 빈 답이면 다시 묻고, 카드는 마지막 말이 정해진 말일 때만 대신 되살린다', async (t) => {
  const empty = { say: [], offer: [], withdraw: null };
  for (const [name, now, calls, restored] of [
    ['상담', ['반죽은 왜 필요해?'], 2, false], ['마지막 말', ['카드 다시 보여 줘'], 1, true], ['뒤에서 뒤집음', ['카드 다시 보여 줘', '아니 그거 말고 새로 하자'], 2, false], ['정해지지 않은 말', ['아까 그거 올려 봐'], 2, false],
  ] as const) await t.test(name, async (t) => {
    let at = 0;
    const f = await fixture(t, async () => answer(at++ ? {} : empty));
    const next = await f.dialogue(await f.start(), request({ now: now.map((text, index) => turn('u' + (index + 1), text)), stopped: { words: false, card: true } }));
    assert.equal(next.status, 200, next.json.error);
    assert.equal(f.asked.length, calls);
    assert.deepEqual(next.json.restore, restored ? { what: 'card', quote: now[0] } : undefined);
    if (!restored) assert.equal(next.json.say[0].text, '입금 절차도 고려하세요.');
  });
});

test('gCarry / 지금 말한 새 이름을 두고 앞말의 이름을 내면 되묻는다', async (t) => {
  const earlier = { ...turn('u1', '사전 답사는 어떻게 하면 좋을까?'), state: 'answered' as const };
  for (const [name, text, title, made] of [
    ['앞말의 이름', '날짜 확인 뒤에 견본 제작 넣어 줘', '사전 답사', false], ['지금 이름', '날짜 확인 뒤에 견본 제작 넣어 줘', '견본 제작', true],
    ['앞말을 가리킴', '날짜 확인 뒤에 그거 넣어 줘', '사전 답사', undefined],
  ] as const) await t.test(name, async (t) => {
    const f = await fixture(t, async ({ context }) => { const { now: [{ id, text }] } = JSON.parse(context);
      return answer({ acts: [commandAct(id, text)], edit: { refs: [{ as: 'r1', said: '날짜 확인', by: 'board', id: '@n1' }], steps: [{ do: 'add', said: text, kind: 'draft', title, where: 'after', of: 'r1' }], excluded: [], evidence: { quote: text } } }); });
    const next = await f.dialogue(await f.start(), request({ v: 3, now: [turn('u3', text)], before: [earlier] }));
    assert.equal(next.status, 200, next.json.error);
    if (made !== undefined) assert.deepEqual(next.json.edit?.command, made ? { ...insert, title } : undefined);
    const names = next.json.ask?.options?.map(({ title }: { title: string }) => title);
    if (made === false) assert.deepEqual(names, ['견본 제작', '사전 답사']);
    else assert.notDeepEqual(names, ['그거', '사전 답사']);
  });
});

test('접힌 것이 있거나 있었던 보드에서는 모델에 묻지 않고 까닭을 말한다. 묻는 중에 접히면 그 답도 쓰지 않는다', async (t) => {
  const { queue, ask } = delayed(), f = await fixture(t, ask), seat = await f.start();
  const edit = async (...ops: object[]) => assert.equal((await f.send('f_cake/ops', { ops })).status, 200);
  await edit({ op: 'node.add', node: normalizeNode({ id: 'g', kind: 'group', title: '묶음' }) }, { op: 'node.update', id: 'design', set: { group: 'g' } });
  const going = f.dialogue(seat, request({ rev: 1 }));
  while (!queue.length) await new Promise((done) => setTimeout(done, 5));
  await edit({ op: 'node.update', id: 'g', set: { collapsed: true } });
  queue[0].finish(answer());
  const refused = [await going, await f.dialogue(seat, request({ rev: 2 }))];
  await edit({ op: 'node.update', id: 'g', set: { collapsed: false } });
  refused.push(await f.dialogue(seat, request({ rev: 3 })));
  // Wiping out what was said beside the board does not wipe out what the window of the old way remembers.
  assert.equal((await f.send('f_cake/assistant/clear', {})).status, 200);
  refused.push(await f.dialogue(seat, request({ rev: 3 })));
  for (const { status, json } of refused) assert.deepEqual([status, json.code, /접힌 곳/.test(json.error)], [409, 'model', true], JSON.stringify(json));
  assert.equal(f.asked.length, 1);
});
