import assert from 'node:assert/strict';
import test from 'node:test';
import { appLocales, type AgentCommand, type AgentProposal, type AgentReceipt, type AppLocale, type SpeechLocale, type SubmarineDialogueRequest } from '@aflow/core';
import speechChange from '../../core/src/locales/speech-change.ts';
import { createSubmarineSession, type SessionBoard, type SessionParts } from './submarineSession.ts';
import { getAppLocale, setAppLocale } from './i18n.ts';
import { lineOptions, placeOptionLabel } from './submarinePlace.ts';
import { createSubmarineVoice, voiceTransport, type Heard, type SpeechEvent, type SubmarineVoice, type VoiceEvents, type VoiceView } from './submarineVoice.ts';

const settle = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };
function deferred<T>() {
  let resolve!: (value: T) => void;
  const result = new Promise<T>(done => { resolve = done; });
  return { result, resolve };
}
const off: VoiceView = { phase: 'off', muted: false, speaking: false, level: 0, partial: '' };
const receipt: AgentReceipt = { receipt_id: 'p1', flow_id: 'fixture', rev: 2, type: 'add', summary: '메모 추가', targets: { nodes: [], edges: [] }, applied_at: '' };

function fixture({ holdProposal, talk, makeVoice }: {
  holdProposal?: (proposal: AgentProposal) => Promise<AgentProposal>;
  talk?: (request: SubmarineDialogueRequest) => void;
  makeVoice?: (events: VoiceEvents) => SubmarineVoice;
} = {}) {
  const log: string[] = [], commands: AgentCommand[] = [], watches = new Set<() => void>();
  const board: SessionBoard = { id: 'fixture', rev: 1, ready: true, nodes: [], edges: [] };
  const confirmed = deferred<AgentReceipt>();
  let events!: VoiceEvents;
  let mic = off, clock = 1000, locale: AppLocale = 'ko';
  const show = (view: VoiceView) => { mic = view; for (const draw of watches) draw(); };
  const voice: SubmarineVoice = {
    view: () => mic,
    subscribe: draw => { watches.add(draw); return () => { watches.delete(draw); }; },
    check: async () => ({ ready: true }),
    start: async () => { log.push('voice start'); show({ ...off, phase: 'on' }); },
    mute: muted => { show({ ...mic, muted }); },
    cancel: () => { log.push('voice cancel'); show(off); },
    dispose: () => {},
  };
  const api = {
    status: async () => ({ enabled: true, available: true, active: { here: true }, ...(talk && { dialogue: { model: 'fixture-model' } }) }),
    start: async () => { log.push('start'); return { session_id: 'seat', flow_id: board.id, epoch: 0, replaced: false }; },
    propose: async (command: AgentCommand) => {
      commands.push(command);
      const proposal = { proposal_id: 'p' + commands.length, digest: 'digest', tier: 'T1', reasons: [], summary: '원문 카드',
        warnings: [], ops: [], targets: { nodes: [], edges: [] }, base_rev: board.rev } as AgentProposal;
      return holdProposal ? holdProposal(proposal) : proposal;
    },
    confirm: ({ proposal_id }: AgentProposal) => { log.push('confirm ' + proposal_id); return confirmed.result; },
    withdraw: async ({ proposal_id }: AgentProposal) => { log.push('withdraw ' + proposal_id); },
    interrupt: async () => { log.push('interrupt'); return { saved: [] }; },
    stop: async () => { log.push('stop'); },
    allowContext: () => {},
    ...(talk && { dialogue: (request: SubmarineDialogueRequest) => { talk(request); return new Promise(() => {}); } }),
  };
  const session = createSubmarineSession({
    api: api as unknown as SessionParts['api'],
    voice: on => { events = on; return makeVoice?.(on) ?? voice; },
    lock: { set: () => true, onStop: () => () => {} },
    board: () => board,
    refresh: async () => true,
    inputLocale: () => locale,
    now: () => clock,
    wait: async () => {},
  });
  const view = () => session.view();
  const speech = (utterance: number, text: string, startedAt: number): Heard =>
    ({ utterance, text, startedAt, endedAt: startedAt + 400, words: [], by: 'draft' });
  return {
    session, view, board, log, commands, confirmed,
    change(to: AppLocale) { clock += 1000; locale = to; session.languageChanged(true); },
    begin(utterance: number, text: string, startedAt = clock) {
      const words = speech(utterance, text, startedAt);
      events.onSpeechStart?.({ utterance, startedAt });
      events.onPartial?.({ ...words, rev: 1, settled: 0 });
    },
    finish(utterance: number, text: string, startedAt = clock) { events.onHeard?.(speech(utterance, text, startedAt)); },
  };
}

test('switching speech language preserves the card and discards its old spoken cancellation', async () => {
  const f = fixture();
  await f.session.start();
  f.session.send('“초안 {0}” 메모 만들어 줘');
  await settle();
  assert.equal(f.view().phase, 'confirm');
  const card = f.view().proposal!;
  f.begin(1, '취소해');
  assert.equal(f.view().speaking, true);

  f.change('ja');
  f.finish(1, '취소해', 1000);
  f.finish(2, 'Add a node named “Late result”', 1100);
  await settle();
  assert.equal(f.view().on, true);
  assert.equal(f.view().phase, 'confirm');
  assert.equal(f.view().speaking, false);
  assert.deepEqual(f.view().proposal, card);
  assert.deepEqual(f.commands, [{ type: 'add', kind: 'note', title: '초안 {0}' }]);
  assert.ok(!f.log.includes('stop') && !f.log.includes('interrupt') && !f.log.includes('withdraw p1'));

  f.begin(3, 'キャンセル');
  f.finish(3, 'キャンセル');
  await settle();
  assert.equal(f.view().phase, 'idle');
  assert.deepEqual(f.log.filter(line => line.startsWith('withdraw ')), ['withdraw p1']);
});


test('a pending proposal and an in-flight confirmation each survive language changes once', async () => {
  const pending = deferred<void>();
  const f = fixture({ holdProposal: async proposal => { await pending.result; return proposal; } });
  await f.session.start();
  f.session.send('“검토” 메모 만들어 줘');
  await settle();
  const turn = f.view().turn;
  assert.equal(f.view().phase, 'working');

  f.session.languageChanged(false);
  f.change('zh-Hant');
  assert.equal(f.view().phase, 'working');
  assert.equal(f.view().turn, turn);
  assert.equal(f.commands.length, 1);
  pending.resolve();
  await settle();
  const card = f.view().proposal!;
  assert.equal(card.turn, turn);
  f.session.confirm(card);
  f.change('en');
  f.session.languageChanged(false);
  f.session.confirm(card);
  assert.equal(f.view().phase, 'saving');
  assert.deepEqual(f.log.filter(line => line.startsWith('confirm ')), ['confirm p1']);

  f.confirmed.resolve(receipt);
  await settle();
  assert.equal(f.view().phase, 'idle');
  assert.equal(f.view().tone, 'done');
  assert.equal(f.commands.length, 1);
  assert.equal(f.log.filter(line => line === 'start').length, 1);
  assert.ok(!f.log.includes('stop') && !f.log.includes('interrupt'));
});

test('line option metadata and the chosen draft survive a recognizer reset', async () => {
  const f = fixture();
  f.board.nodes = [{ id: 'a', title: '접수', kind: 'draft' }, { id: 'b', title: '포장', kind: 'draft' }];
  const edges = [{ id: 'e1', source: 'a', target: 'b', label: '원문 {0}' }, { id: 'e2', source: 'a', target: 'b', label: '원문 {0}' }];
  f.board.edges = edges;
  await f.session.start();
  f.session.send('접수와 포장 사이에 검토 넣어 줘');
  assert.equal(f.view().phase, 'ask');
  const turn = f.view().turn;
  assert.deepEqual(f.view().choices, lineOptions(f.board, edges));

  const previous = getAppLocale();
  try {
    setAppLocale('en');
    f.session.languageChanged(false);
    f.change('zh-Hant');
    assert.equal(f.view().phase, 'ask');
    assert.equal(f.view().turn, turn);
    assert.deepEqual(f.view().choices, lineOptions(f.board, edges));
    const display = placeOptionLabel(f.view().choices[1]);
    assert.match(display, /접수.*포장.*원문 \{0\}/);
    assert.notEqual(display, f.view().choices[1].title);
    assert.deepEqual(f.commands, []);
    f.session.choose('e2');
    await settle();
    assert.deepEqual(f.commands, [{ type: 'insert', edge: 'e2', source: 'a', target: 'b', kind: 'draft', title: '검토' }]);
    assert.equal(f.view().phase, 'confirm');
  } finally {
    setAppLocale(previous);
  }
});

test('an unfinished conversation fragment is not forwarded after a language change', async () => {
  const requests: SubmarineDialogueRequest[] = [];
  const f = fixture({ talk: request => { requests.push(request); } });
  f.board.nodes = [{ id: 'b', title: '포장', kind: 'draft' }];
  await f.session.start();
  await settle();
  f.session.luna(true, 'fixture-model');
  f.begin(1, '포장 뒤에');
  f.finish(1, '포장 뒤에');
  assert.deepEqual(f.view().dialogue?.pending.map(({ text }) => text), ['포장 뒤에']);
  assert.equal(requests.length, 0);

  f.change('en');
  assert.deepEqual(f.view().dialogue?.pending, []);
  f.session.send('What is next?');
  await settle();
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].now.map(({ text }) => text), ['What is next?']);
  assert.ok(!JSON.stringify(requests[0]).includes('포장 뒤에'));
});

test('language changes keep a muted microphone muted and a stopped microphone off', async () => {
  const f = fixture();
  await f.session.start();
  f.session.mute(true);
  f.change('en');
  assert.equal(f.view().mic, 'muted');
  f.session.hush();
  assert.equal(f.view().mic, 'off');
  const log = [...f.log];
  f.change('ja');
  assert.equal(f.view().on, true);
  assert.equal(f.view().mic, 'off');
  assert.deepEqual(f.log, log);
});

const json = (value: unknown) => new Response(JSON.stringify(value));

for (const offlineAtChange of [false, true]) {
  test('without Talk, a stopped mic refreshes its readiness in the new language (offline: ' + offlineAtChange + ')', async () => {
    let language: SpeechLocale = 'en-US', offline = offlineAtChange, opens = 0;
    const checks: (string | null)[] = [];
    const f = fixture({ makeVoice: events => createSubmarineVoice({
      ...events,
      transport: voiceTransport({ actor: 'fixture', token: '' }, () => 'seat', async (request, init) => {
        assert.ok(String(request).endsWith('/state'));
        const region = new Headers(init?.headers).get('x-anthill-speech');
        checks.push(region);
        if (region === 'en-US') return json({ ready: false, code: 'model', reason: '이 Mac에 선택한 음성 모델이 설치되어 있지 않습니다.' });
        if (offline) throw new Error('offline fixture');
        return json({ ready: true });
      }, () => language),
      openMicrophone: async () => { opens++; return { mute() {}, release() {} }; },
    }) });
    await f.session.start();
    await settle();
    const oldNotice = f.view().micNotice;
    assert.ok(oldNotice);
    assert.equal(f.view().mic, 'off');

    language = 'ja-JP';
    f.change('ja');
    await settle();
    assert.deepEqual(checks, ['en-US', 'ja-JP']);
    assert.notEqual(f.view().micNotice, oldNotice);
    if (offlineAtChange) assert.ok(f.view().micNotice);

    offline = false;
    await f.session.recheck();
    assert.deepEqual(checks, offlineAtChange ? ['en-US', 'ja-JP', 'ja-JP'] : ['en-US', 'ja-JP']);
    assert.deepEqual([f.view().on, f.view().mic, f.view().micNotice, opens], [true, 'off', undefined, 0]);

    language = 'en-US';
    f.change('en');
    await settle();
    assert.deepEqual(checks, ['en-US', 'ja-JP', ...(offlineAtChange ? ['ja-JP'] : []), 'en-US']);
    assert.deepEqual([f.view().on, f.view().mic, f.view().micNotice, opens], [true, 'off', oldNotice, 0]);
  });
}

const utterance = (text: string): SpeechEvent[] => [
  { type: 'start', utterance: 1, at: 10 },
  { type: 'heard', utterance: 1, text, words: [], from: 10, to: 90 },
];

test('the real recognizer client reuses the microphone and ignores delayed old-locale audio', async () => {
  let language: SpeechLocale = 'ko-KR', clock = 1000, opens = 0, releases = 0;
  let samples!: (pcm: Float32Array) => void, oldSignal: AbortSignal | null | undefined;
  const sent: string[] = [], heard: string[] = [], old = deferred<Response>();
  const transport = voiceTransport({ actor: 'fixture', token: '' }, () => 'seat', async (request, init) => {
    const path = String(request), headers = new Headers(init?.headers), locale = headers.get('x-anthill-speech');
    assert.equal(headers.get('x-submarine-session'), 'seat');
    sent.push(locale + ' ' + path);
    if (path.endsWith('/state')) return json({ ready: true });
    if (path.endsWith('/start')) return json({ id: locale, sampleRate: 16000 });
    if (path.endsWith('/cancel')) return json({ cancelled: true });
    if (locale === 'ko-KR') { oldSignal = init?.signal; return old.result; }
    return json({ events: utterance('新的节点') });
  }, () => language);
  const voice = createSubmarineVoice({
    transport, now: () => clock, onHeard: result => { heard.push(result.text); },
    openMicrophone: async feed => { opens++; samples = feed; return { mute() {}, release() { releases++; } }; },
  });
  try {
    await voice.start();
    clock += 100;
    samples(new Float32Array(1600));
    assert.ok(oldSignal);
    language = 'zh-CN';
    await voice.reset!();
    assert.equal(oldSignal.aborted, true);
    assert.deepEqual([opens, releases, voice.view().phase], [1, 0, 'on']);
    assert.ok(sent.includes('ko-KR /api/submarine/voice/ko-KR/cancel'));
    assert.ok(sent.includes('zh-CN /api/submarine/voice/start'));
    old.resolve(json({ events: utterance('취소해') }));
    clock += 100;
    samples(new Float32Array(1600));
    await settle();
    assert.deepEqual(heard, ['新的节点']);
  } finally {
    voice.dispose();
  }
  assert.equal(releases, 1);
});

test('a stale recognizer start is canceled using its own locale after a rapid change', async () => {
  let language: SpeechLocale = 'ko-KR', opens = 0;
  const sent: string[] = [], delayed = deferred<Response>();
  const transport = voiceTransport({ actor: 'fixture', token: '' }, () => 'seat', async (request, init) => {
    const path = String(request), locale = new Headers(init?.headers).get('x-anthill-speech');
    sent.push(locale + ' ' + path);
    if (path.endsWith('/state')) return json({ ready: true });
    if (path.endsWith('/cancel')) return json({ cancelled: true });
    if (locale === 'ko-KR') return delayed.result;
    return json({ id: locale, sampleRate: 16000 });
  }, () => language);
  const voice = createSubmarineVoice({
    transport, openMicrophone: async () => { opens++; return { mute() {}, release() {} }; },
  });
  try {
    const starting = voice.start();
    await settle();
    assert.ok(sent.includes('ko-KR /api/submarine/voice/start'));
    language = 'zh-TW';
    const taiwan = voice.reset!();
    language = 'zh-HK';
    const hongKong = voice.reset!();
    await Promise.all([taiwan, hongKong]);
    delayed.resolve(json({ id: 'old', sampleRate: 16000 }));
    await starting;
    assert.equal(opens, 1);
    assert.equal(voice.view().phase, 'on');
    assert.ok(sent.includes('ko-KR /api/submarine/voice/old/cancel'));
    assert.ok(sent.includes('zh-HK /api/submarine/voice/start'));
    assert.ok(!sent.includes('zh-TW /api/submarine/voice/start'));
  } finally {
    voice.dispose();
  }
});


test('the new locale reuses a pending microphone permission request', async () => {
  let language: SpeechLocale = 'ko-KR', opens = 0, releases = 0;
  const allowed = deferred<void>(), started: string[] = [];
  const transport = voiceTransport({ actor: 'fixture', token: '' }, () => 'seat', async (request, init) => {
    const path = String(request), locale = new Headers(init?.headers).get('x-anthill-speech')!;
    if (path.endsWith('/state')) return json({ ready: true });
    if (path.endsWith('/cancel')) return json({ cancelled: true });
    started.push(locale);
    return json({ id: locale, sampleRate: 16000 });
  }, () => language);
  const voice = createSubmarineVoice({
    transport, openMicrophone: async () => {
      opens++;
      await allowed.result;
      return { mute() {}, release() { releases++; } };
    },
  });
  try {
    const original = voice.start();
    await settle();
    assert.equal(opens, 1);
    language = 'fr-FR';
    const reset = voice.reset!();
    await settle();
    assert.deepEqual(started, []);
    assert.equal(opens, 1);
    allowed.resolve();
    await Promise.all([original, reset]);
    assert.deepEqual(started, ['fr-FR']);
    assert.deepEqual([opens, releases, voice.view().phase], [1, 0, 'on']);
  } finally {
    voice.dispose();
  }
  assert.equal(releases, 1);
});

test('a muted recognizer opens in the new locale only when unmuted', async () => {
  let language: SpeechLocale = 'ko-KR';
  const started: string[] = [], muted: boolean[] = [];
  const transport = voiceTransport({ actor: 'fixture', token: '' }, () => 'seat', async (request, init) => {
    const path = String(request), locale = new Headers(init?.headers).get('x-anthill-speech')!;
    if (path.endsWith('/state')) return json({ ready: true });
    if (path.endsWith('/cancel')) return json({ cancelled: true });
    started.push(locale);
    return json({ id: locale, sampleRate: 16000 });
  }, () => language);
  const voice = createSubmarineVoice({
    transport, openMicrophone: async () => ({ mute: quiet => { muted.push(quiet); }, release() {} }),
  });
  try {
    await voice.start();
    voice.mute(true);
    language = 'ja-JP';
    await voice.reset!();
    assert.equal(voice.view().muted, true);
    assert.deepEqual(started, ['ko-KR']);
    voice.mute(false);
    await settle();
    assert.deepEqual(started, ['ko-KR', 'ja-JP']);
    assert.equal(muted.at(-1), false);
  } finally {
    voice.dispose();
  }
});

test('the speech-change catalog contains all six translations', () => {
  for (const [source, translations] of Object.entries(speechChange)) {
    assert.equal(translations.length, appLocales.length - 1);
    for (const text of translations) {
      assert.ok(text.trim());
      assert.notEqual(text, source);
      assert.deepEqual(text.match(/\{\d+\}/g), source.match(/\{\d+\}/g));
    }
  }
});
