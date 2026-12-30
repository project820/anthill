import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { SubmarineDialogueRequest } from '@aflow/core';
import { createSubmarineApi } from './submarineApi.ts';
import { createSubmarineSession, type SessionBoard } from './submarineSession.ts';
import { voiceTransport, type VoiceView } from './submarineVoice.ts';

const model = 'synthetic-dialogue';
const question = '검수 시간을 줄일 다른 방법은 어떨까요?';
const replyText = '모의 대화 응답';
const offer = { available: true, active: { here: true }, dialogue: { model } };
const json = (value: unknown) => Response.json(value);
const settle = async () => { for (let count = 0; count < 60; count++) await Promise.resolve(); };

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

function fixture(body = '합성 메모 본문') {
  const board: SessionBoard = { id: 'board', rev: 1, ready: true, nodes: [
    { id: 'memo', title: '점검 메모', kind: 'note', body },
    { id: 'next', title: '최종 검수', kind: 'draft' },
  ], edges: [] };
  const requests: { wire: SubmarineDialogueRequest; session: string; signal?: AbortSignal | null; response: ReturnType<typeof deferred<Response>> }[] = [];
  const events: string[] = [];
  const waits: (() => void)[] = [];
  let starts = 0;
  let startGate: Promise<void> | undefined;
  let statusGate: Promise<void> | undefined;
  let stopGate: Promise<void> | undefined;
  const api = createSubmarineApi({ actor: 'synthetic', token: '' }, 'guard-test', async (url, init) => {
    const path = String(url);
    if (path.includes('?')) {
      events.push('status');
      await statusGate;
      return json(offer);
    }
    if (path.endsWith('/start')) {
      const session_id = 'session-' + ++starts;
      events.push('start:' + session_id);
      await startGate;
      return json({ session_id, epoch: 0, replaced: false });
    }
    const input = JSON.parse(String(init?.body));
    if (path.endsWith('/stop')) {
      events.push('stop:' + input.session_id);
      await stopGate;
      return json({});
    }
    if (path.endsWith('/interrupt')) return json({ saved: [] });
    if (path.endsWith('/propose')) {
      events.push('propose:' + input.session_id);
      const proposal = { proposal_id: 'local-card', digest: 'preview', tier: 'T1', reasons: [], warnings: [], ops: [],
        summary: '합성 미리보기', targets: { nodes: [], edges: [] }, base_rev: board.rev };
      if (new Headers(init?.headers).get('x-submarine-proposal') !== '1') return json(proposal);
      const flow = decodeURIComponent(path.split('/')[3]);
      return json({ ...proposal, binding: createHash('sha256').update(JSON.stringify(['submarine-proposal-v1', flow, input, proposal])).digest('hex') });
    }
    assert.match(path, /\/dialogue$/);
    const response = deferred<Response>();
    requests.push({ wire: input.request, session: input.session_id, signal: init?.signal, response });
    return response.promise;
  });
  const voice = voiceTransport({ actor: 'synthetic', token: '' }, () => api.session?.session_id, async (url, init) => {
    assert.match(String(url), /\/voice\/start$/);
    const header = new Headers(init?.headers).get('x-submarine-session') ?? '';
    events.push('voice:' + header);
    return header ? json({ id: 'synthetic-capture', sampleRate: 16000 }) : Response.json({ error: '세션 없음' }, { status: 403 });
  });
  let voiceView: VoiceView = { phase: 'off', muted: false, speaking: false, level: 0, partial: '' };
  const showVoice = (phase: VoiceView['phase']) => {
    voiceView = { ...voiceView, phase };
  };
  const session = createSubmarineSession({
    api, board: () => board, refresh: async () => true,
    lock: { set: () => true, onStop: () => () => {} },
    voice: () => ({
      view: () => voiceView, subscribe: () => () => {}, check: async () => ({ ready: true }),
      start: async () => {
        const capture = await voice.start(new AbortController().signal);
        if (capture.id) showVoice('on');
      },
      mute: () => {}, cancel: () => { showVoice('off'); }, dispose: () => {},
    }),
    now: () => 1000, wait: () => new Promise<void>(done => waits.push(done)),
  });
  const pass = async () => {
    for (let count = 0; count < 8; count++) {
      await settle();
      await new Promise(done => setTimeout(done, 5));
      for (const done of waits.splice(0)) done();
    }
    await settle();
  };
  return {
    board, events, requests, api, session, pass,
    delayStart: (gate: Promise<void>) => { startGate = gate; },
    delayStatus: (gate: Promise<void>) => { statusGate = gate; },
    delayStop: (gate: Promise<void>) => { stopGate = gate; },
    async open() {
      await session.start();
      await settle();
      session.luna(true, model);
      assert.equal(session.view().luna?.on, true);
    },
    answer(index: number, extra: object = {}) {
      const { wire, response } = requests[index];
      response.resolve(json({
        model, rev: wire.rev, v: wire.v, to: wire.now.map(turn => turn.id), acts: [], facts: [], elapsedMs: 1,
        say: [{ kind: 'opinion', text: replyText, nodes: [] }], ...extra,
      }));
    },
  };
}

for (const words of [
  '이 메모에 뭐가 적혀 있어?', '내용 알려 줘', '읽어 줘', '이 메모 내용이 뭐야?',
  '이 메모에 뭐 적혀 있어?', '이 메모에 무슨 내용이 적혀 있어?', '이 메모에 무엇 쓰여 있나요?',
  '이 메모에 적힌 내용은?', '이 메모를 읽어 봐 줘.', '이 메모 내용 좀 알려 주세요.',
  '이 메모가 무슨 내용인지 알려 줘.', '이 메모 내용 보여 줄 수 있어?',
]) {
  test('a pointed memo reading stays local: ' + words, async () => {
    const t = fixture();
    await t.open();
    t.session.select('memo');
    t.session.send(words);
    await settle();
    assert.equal(t.requests.length, 0);
    assert.match(t.session.view().say, /합성 메모 본문/);
    t.session.send(question);
    await settle();
    assert.deepEqual(t.requests[0].wire.withheld, ['memo']);
    assert.doesNotMatch(JSON.stringify(t.requests[0].wire), /합성 메모 본문/);
  });
}

test('a plain read command can use the current pointer stay', async () => {
  const t = fixture();
  await t.open();
  t.session.point({ node: 'memo', t: 100, board: 'board', camera: 0 });
  t.session.point({ node: 'memo', t: 1000, board: 'board', camera: 0 });
  t.session.send('읽어 줘');
  await settle();
  assert.equal(t.requests.length, 0);
  assert.match(t.session.view().say, /합성 메모 본문/);
});

test('a read command with two possible targets stays local and asks which one', async () => {
  const t = fixture();
  await t.open();
  t.session.circle(['memo', 'next'], 500, 1000);
  t.session.send('무슨 내용이 적혀 있어?');
  await settle();
  assert.equal(t.requests.length, 0);
  assert.match(t.session.view().say, /메모 하나/);
  assert.doesNotMatch(t.session.view().say, /합성 메모 본문/);
});

for (const words of ['메모 내용 알려 줘', '무슨 내용 적혀 있어?']) {
  test('a memo reading without a target asks locally: ' + words, async () => {
    const t = fixture();
    await t.open();
    t.session.send(words);
    await settle();
    assert.equal(t.requests.length, 0);
    assert.match(t.session.view().say, /가리키|이름/);
  });
}

for (const words of [
  '이 메모 내용으로 검수를 당길 방법을 토론해 보자',
  '이 메모에 뭐가 적혀 있는지를 놓고 토론해 보자',
]) {
  test('an explicit discussion remains a dialogue request: ' + words, async () => {
    const t = fixture();
    await t.open();
    t.session.select('memo');
    t.session.send(words);
    await settle();
    assert.equal(t.requests.length, 1);
    assert.equal(t.requests[0].wire.now[0].text, words);
    assert.deepEqual(t.requests[0].wire.focus, ['memo']);
    assert.deepEqual(t.requests[0].wire.withheld, []);
  });
}

for (const control of ['취소', '그만']) {
  test('a quoted memo equal to a stop word cannot shadow the control: ' + control, async () => {
    const t = fixture(control);
    await t.open();
    t.session.select('memo');
    t.session.send('이 메모에 뭐라고 적혀 있어?');
    assert.match(t.session.view().say, new RegExp('“' + control + '”'));
    t.session.select(null);
    t.session.send('입금 확인 메모 추가해 줘');
    await t.pass();
    assert.equal(t.session.view().proposal?.id, 'local-card');
    t.session.send(question);
    await settle();
    assert.equal(t.requests.length, 1);
    const old = t.requests[0];
    t.session.send(control);
    assert.equal(old.signal?.aborted, true);
    assert.equal(t.session.view().proposal, undefined);
    t.answer(0);
    t.session.send('다른 질문은 어디부터 풀어 볼까요?');
    await t.pass();
    assert.equal(t.requests.length, 2);
    assert.equal([...t.requests[1].wire.now, ...t.requests[1].wire.before].some(turn => turn.text === question), false);
    assert.doesNotMatch(t.session.view().say, new RegExp(replyText));
  });
}

test('the consent refusal button signals refusal', () => {
  const bar = readFileSync(new URL('./SubmarineBar.tsx', import.meta.url), 'utf8');
  const button = bar.match(/<button\b[^>]*onClick=\{([^\n]*?)\}>\{model === undefined \? ui\('켜지 않기'\) : ui\(DIALOGUE_SCOPE\.close\)\}<\/button>/);
  assert.ok(button?.[1]);
  assert.match(button[1], /act\.luna\(false\)/);
});

for (const delay of ['start', 'status'] as const) {
  test('refusing renewed consent wins over pending ' + delay, async () => {
    const t = fixture();
    await t.open();
    t.session.luna(false);
    await settle();
    const gate = deferred<void>();
    if (delay === 'start') t.delayStart(gate.promise);
    else t.delayStatus(gate.promise);
    const renewing = t.session.luna(true, model);
    await settle();
    t.session.luna(false);
    gate.resolve();
    await renewing;
    assert.equal(t.session.view().luna?.on, false);
    t.session.send(question);
    await settle();
    assert.equal(t.requests.length, 0);
    await t.session.luna(true, model);
    t.session.send(question);
    await settle();
    assert.equal(t.requests[0].session, 'session-2');
  });
}

test('a note erased while the board saves never leaves through a waiting request', async () => {
  const t = fixture();
  await t.open();
  const source = '납기를 열흘 당길 수 있을까요?';
  t.session.send(source);
  await settle();
  const [first] = t.requests;
  const noteText = '납기를 열흘 당길';
  t.answer(0, { notes: { base: first.wire.v, ops: [
    { op: 'add', kind: 'goal', text: noteText, from: [first.wire.now[0].id], quote: noteText, nodes: [] },
  ] } });
  await t.pass();
  const note = t.session.view().dialogue?.notes[0];
  assert.equal(note?.text, noteText);
  t.board.ready = false;
  t.session.send(question);
  await settle();
  assert.equal(t.requests.length, 1);
  t.session.forgetNote(note.id);
  t.board.ready = true;
  await t.pass();
  assert.equal(t.requests.length, 1);
  assert.match(t.session.view().say, /보내기 전에 대화 기억이 바뀌어/);
  assert.deepEqual(t.session.view().dialogue?.notes, []);
  t.session.send('다음 검수는 어떤 방식이 좋을까요?');
  await settle();
  assert.equal(t.requests.length, 2);
  assert.equal(t.requests[1].wire.notes.some(entry => entry.id === note.id), false);
});

test('listen-again and a local edit use one fresh voice header after revocation', async () => {
  const t = fixture();
  await t.open();
  t.session.send(question);
  await settle();
  const old = t.requests[0], stop = deferred<void>();
  t.delayStop(stop.promise);
  t.session.luna(false);
  assert.equal(old.signal?.aborted, true);
  t.session.listen();
  t.session.listen();
  t.session.send('입금 확인 메모 추가해 줘');
  await settle();
  assert.ok(t.events.includes('stop:session-1'));
  assert.equal(t.events.includes('start:session-2'), false);
  stop.resolve();
  await t.pass();
  assert.deepEqual(t.events.filter(event => /^(?:start|stop|voice|propose):/.test(event)), [
    'start:session-1', 'voice:session-1', 'stop:session-1', 'start:session-2', 'voice:session-2', 'propose:session-2',
  ]);
  assert.equal(t.session.view().luna?.on, false);
  assert.equal(t.session.view().mic, 'on');
  t.answer(0);
  await t.pass();
  assert.equal(t.requests.length, 1);
  assert.doesNotMatch(t.session.view().say, new RegExp(replyText));
});
