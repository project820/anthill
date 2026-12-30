import assert from 'node:assert/strict';
import test from 'node:test';
import { speechLanguage, type AgentCommand, type AgentProposal, type AgentReceipt, type AppLocale, type SpeechLocale, type TalkEvent, type TalkWords } from '@aflow/core';
import { getAppLocale, getSpeechChoice, setAppLocale, setSpeechLocale } from './i18n.ts';
import { createSubmarineApi } from './submarineApi.ts';
import { proposedTitle, withdrawsSave } from './submarineCommands.ts';
import { keepConsent } from './submarineConsent.ts';
import type { SessionBoard } from './submarineSession.ts';
import { createTalkSession, type TalkParts } from './submarineTalk.ts';
import { createSubmarineVoice, voiceTransport, type Heard, type SpeechEvent, type SubmarineVoice, type VoiceEvents, type VoiceView, type VoiceWord } from './submarineVoice.ts';

const model = { model: 'fixture', name: 'Fixture', vendor: 'Fixture' };
const settle = async () => { for (let i = 0; i < 45; i++) await Promise.resolve(); };
function deferred<T>() {
  let resolve!: (value: T) => void;
  const result = new Promise<T>(done => { resolve = done; });
  return { result, resolve };
}
const receipt: AgentReceipt = { receipt_id: 'p1', flow_id: 'fixture', rev: 2, type: 'add', summary: '원본 {0}', targets: { nodes: [], edges: [] }, applied_at: '' };
const proposal = (id: string) => ({
  proposal_id: id, digest: 'digest', tier: 'T1', reasons: [], summary: '원본 {0}', warnings: [], ops: [],
  targets: { nodes: [], edges: [] }, base_rev: 1,
}) as AgentProposal;
const off: VoiceView = { phase: 'off', muted: false, speaking: false, level: 0, partial: '' };

function fixture({ speech = 'ko-KR', locale = 'en', holdProposal, holdStart, holdOpen, saved = [], connectedApi, makeVoice }: {
  speech?: SpeechLocale; locale?: AppLocale; holdProposal?: Promise<void>; saved?: AgentReceipt[]; connectedApi?: TalkParts['api'];
  holdStart?: Promise<void>; holdOpen?: Promise<void>;
  makeVoice?: (events: VoiceEvents, speech: () => SpeechLocale) => SubmarineVoice;
} = {}) {
  const log: string[] = [], commands: AgentCommand[] = [];
  const board: SessionBoard = { id: 'fixture', rev: 1, ready: true, nodes: [], edges: [] };
  const confirm = deferred<AgentReceipt>();
  const consentStorage = new Map<string, string>();
  const consentEvents = new EventTarget();
  const consent = keepConsent(() => ({
    getItem: key => consentStorage.get(key) ?? null,
    setItem: (key, value) => { consentStorage.set(key, value); },
    removeItem: key => { consentStorage.delete(key); },
  }), consentEvents);
  let events!: VoiceEvents, clock = 1000, mic = off;
  const watchers = new Set<() => void>();
  const show = (next: VoiceView) => { mic = next; for (const draw of watchers) draw(); };
  const voice: SubmarineVoice = {
    view: () => mic, subscribe: draw => { watchers.add(draw); return () => { watchers.delete(draw); }; },
    check: async () => ({ ready: true }),
    start: async () => { log.push('listen ' + speech); show({ ...off, phase: 'on' }); },
    reset: async () => { log.push('reset ' + speech); show({ ...off, phase: 'on', muted: mic.muted }); },
    mute: muted => { show({ ...mic, muted }); },
    cancel: () => { log.push('voice cancel'); show(off); },
    dispose: () => {},
  };
  const rounds: { words: TalkWords; event: (event: TalkEvent) => void; done: () => void }[] = [];
  const api = {
    status: async () => ({ enabled: true, available: true, active: { here: true }, talk: model, undo: saved[0] }),
    start: async () => { log.push('start'); await holdStart; },
    stop: async () => { log.push('stop'); },
    talkOpen: async () => { log.push('open'); await holdOpen; return {}; },
    talkAlive: async () => {},
    talkClose: async () => { log.push('close'); },
    talkSay(words: TalkWords, event: (event: TalkEvent) => void) {
      const request = deferred<void>();
      rounds.push({ words, event, done: request.resolve });
      return request.result;
    },
    async propose(command: AgentCommand) {
      commands.push(command);
      await holdProposal;
      return proposal('p' + commands.length);
    },
    confirm: ({ proposal_id }: AgentProposal) => { log.push('confirm ' + proposal_id); return confirm.result; },
    withdraw: async ({ proposal_id }: AgentProposal) => { log.push('withdraw ' + proposal_id); },
    interrupt: async () => { log.push('interrupt'); return { saved }; },
  };
  const session = createTalkSession({
    api: connectedApi ?? api as unknown as TalkParts['api'], consent,
    voice: on => { events = on; return makeVoice?.(on, () => speech) ?? voice; },
    lock: { set: () => true, onStop: () => () => {} },
    board: () => board, refresh: async () => true, now: () => clock,
    inputLocale: () => speechLanguage(speech), textLocale: () => locale,
    wait: async ms => { if (ms >= 10_000) await new Promise(() => {}); },
  });
  const words = (utterance: number, text: string, startedAt: number, timed: VoiceWord[] = []): Heard =>
    ({ utterance, text, words: timed, startedAt, endedAt: startedAt + 400, by: 'draft' });
  return {
    session, log, commands, rounds, confirm, consent,
    view: session.view,
    async start() { await session.start(); session.luna(true, model.model); await settle(); },
    display(to: AppLocale) { locale = to; session.languageChanged(false); },
    at(time: number) { clock = time; },
    revokeFromOtherWindow(notify = true) {
      const key = consentStorage.keys().next().value;
      assert.ok(key);
      consentStorage.delete(key);
      if (notify) consentEvents.dispatchEvent(Object.assign(new Event('storage'), { key, newValue: null }));
    },
    change(to: SpeechLocale) { clock += 1000; speech = to; session.languageChanged(true); },
    begin(id: number, text: string, at = clock) {
      events.onSpeechStart?.({ utterance: id, startedAt: at });
      events.onPartial?.({ ...words(id, text, at), rev: 1, settled: 0 });
    },
    finish(id: number, text: string, at = clock, timed?: VoiceWord[]) { events.onHeard?.(words(id, text, at, timed)); },
    event(index: number, value: object) { rounds[index].event({ turn: index + 1, ...value } as TalkEvent); },
  };
}

test('a speech switch preserves consent and the current card and rejects an old cancellation', async () => {
  const f = fixture();
  await f.start();
  f.session.send('Add a node called “원본 {0}”');
  await settle();
  const card = f.view().proposal;
  assert.ok(card);
  f.begin(1, '취소해');
  f.change('ja-JP');
  f.finish(1, '취소해', 1000);
  await settle();
  assert.equal(f.view().on, true);
  assert.equal(f.view().luna?.on, true);
  assert.deepEqual(f.view().proposal, card);
  assert.equal(f.view().speaking, false);
  assert.deepEqual(f.log, ['start', 'open', 'listen ko-KR', 'reset ja-JP']);
});

test('a working draft and a confirmation in flight survive speech and display changes once', async () => {
  const hold = deferred<void>(), f = fixture({ holdProposal: hold.result, speech: 'en-US' });
  await f.start();
  f.session.send('Add a node called “원본 {0}”');
  await settle();
  const turn = f.view().turn;
  f.session.languageChanged(false);
  f.change('zh-TW');
  assert.deepEqual([f.view().phase, f.view().turn, f.commands.length], ['working', turn, 1]);

  hold.resolve();
  await settle();
  const card = f.view().proposal!;
  assert.equal(card.turn, turn);
  f.session.confirm(card);
  f.change('zh-HK');
  f.session.languageChanged(false);
  f.session.confirm(card);
  await settle();
  assert.equal(f.view().phase, 'saving');
  assert.deepEqual(f.log.filter(line => line.startsWith('confirm ')), ['confirm p1']);
  f.confirm.resolve(receipt);
  await settle();
  assert.equal(f.view().phase, 'idle');
  assert.equal(f.view().tone, 'done');
  assert.equal(f.commands.length, 1);
  assert.deepEqual(f.log.filter(line => /^(start|open|stop|close|interrupt)$/.test(line)), ['start', 'open']);
});

for (const confirmBeforeChange of [false, true]) {
  test('an old spoken approval from the model cannot save after a switch (' + confirmBeforeChange + ')', async () => {
    const previous = getAppLocale();
    setAppLocale('ko');
    try {
      const f = fixture();
      await f.start();
      f.session.send('Add a node called “원본 {0}”');
      await settle();
      const card = f.view().proposal;

      f.begin(1, '그걸로 가자');
      f.finish(1, '그걸로 가자');
      await settle();
      assert.equal(f.rounds[0].words.card, 'p1');
      if (confirmBeforeChange) f.event(0, { type: 'confirm', proposal_id: 'p1' });
      f.change('en-US');
      if (!confirmBeforeChange) f.event(0, { type: 'confirm', proposal_id: 'p1' });
      f.event(0, { type: 'delta', text: '원본 {0}' });
      f.rounds[0].done();
      await settle();
      assert.deepEqual(f.view().proposal, card);
      assert.equal(f.view().talk?.answer, '원본 {0}');
      assert.ok(!f.log.includes('confirm p1'));

      f.begin(2, 'Save the proposal');
      f.finish(2, 'Save the proposal');
      await settle();
      assert.deepEqual(f.log.filter(line => line.startsWith('confirm ')), ['confirm p1']);
    } finally {
      setAppLocale(previous);
    }
  });
}

test('an interrupted utterance holds an explicit save and asks for confirmation in the display language', async () => {
  const previous = getAppLocale();
  setAppLocale('fr');
  try {
    const f = fixture({ speech: 'en-US' });
    await f.start();
    f.session.send('Add a node called “원본 {0}”');
    await settle();
    const card = f.view().proposal;
    f.session.send('What else is on the board?');
    await settle();
    f.begin(1, 'Save');
    f.finish(1, 'Save');
    f.begin(2, 'Cancel');
    f.change('es-ES');
    f.finish(2, 'Cancel', 1000);
    f.rounds[0].done();
    await settle();
    assert.deepEqual(f.view().proposal, card);
    assert.match(f.view().micNotice ?? '', /enregistrement a été suspendu/);
    assert.ok(!f.log.includes('confirm p1') && !f.log.includes('withdraw p1'));

    setAppLocale('en');
    f.session.languageChanged(false);
    assert.match(f.view().micNotice ?? '', /Saving was paused/);
    assert.deepEqual(f.view().proposal, card);
  } finally {
    setAppLocale(previous);
  }
});

test('a queued old-locale transcript is dropped while sent and new requests finish in order', async () => {
  const f = fixture({ speech: 'en-US' });
  await f.start();
  f.session.send('What is first?');
  await settle();
  f.begin(1, 'What was the old request?');
  f.finish(1, 'What was the old request?');
  await settle();
  assert.equal(f.rounds.length, 1);
  f.change('ja-JP');
  f.session.send('What is next?');
  await settle();
  f.event(0, { type: 'heard' });
  f.event(0, { type: 'delta', text: '보존할 원문' });
  f.rounds[0].done();
  await settle();
  assert.deepEqual(f.rounds.map(({ words }) => words.text), ['What is first?', 'What is next?']);
  assert.deepEqual(f.view().luna?.lines.map(({ text }) => text), ['What is first?', 'What is next?', '보존할 원문']);
  assert.ok(!f.log.includes('interrupt'));
  f.rounds[1].done();
});

test('switching between Traditional Chinese regions drops an unfinished connection', async () => {
  const f = fixture({ speech: 'zh-TW' });
  await f.start();
  f.begin(1, '把這裡連接到');
  f.finish(1, '把這裡連接到');
  assert.equal(f.rounds.length, 0);
  f.change('zh-HK');
  f.begin(2, '那裡');
  f.finish(2, '那裡');
  await settle();
  assert.deepEqual(f.commands, []);
  assert.equal(f.rounds.length, 0);
  assert.ok(f.log.includes('reset zh-HK'));
  assert.equal(f.view().on, true);
});

for (const nextEdit of ['none', 'ambiguous', 'unfinished', 'continued'] as const) {
  test('Korean cancel after a save (intervening edit: ' + nextEdit + ')', async () => {
    const f = fixture({ speech: nextEdit === 'none' || nextEdit === 'ambiguous' ? 'ko-KR' : 'en-US', saved: [receipt] });
    await f.start();
    f.session.send('Add a node called “Packing”');
    await settle();
    f.session.confirm(f.view().proposal);
    f.confirm.resolve(receipt);
    await settle();
    assert.deepEqual(f.log.filter(line => line.startsWith('confirm ')), ['confirm p1']);

    if (nextEdit === 'ambiguous') f.session.send('Connect this to that');
    if (nextEdit === 'unfinished' || nextEdit === 'continued') {
      f.finish(1, 'Connect this to', 1000, []);
      if (nextEdit === 'continued') {
        const lead = f.view().say;
        f.finish(2, 'that', 1400, []);
        assert.notEqual(f.view().say, lead);
      }
      // A Korean display command does not require a speech change to cancel an English lead.
    }
    if (nextEdit === 'none' || nextEdit === 'ambiguous') {
      f.finish(1, '취소');
    } else {
      f.display('ko');
      f.session.send('취소');
    }
    await settle();
    const undone = nextEdit === 'none';
    assert.equal(f.commands.some(command => command.type === 'undo'), undone);
    assert.deepEqual(f.log.filter(line => line.startsWith('confirm ')), undone ? ['confirm p1', 'confirm p2'] : ['confirm p1']);
    assert.equal(f.rounds.length, 0);
  });
}

test('other-window withdrawal closes Talk before a speech change can reset the recognizer', async () => {
  const f = fixture({ speech: 'en-US' });
  await f.start();
  f.begin(1, 'Add a node called Packing');
  f.revokeFromOtherWindow();
  assert.equal(f.view().mic, 'off');
  f.change('ja-JP');
  f.session.listen();
  f.finish(1, 'Add a node called Packing', 1000);
  await settle();
  assert.equal(f.view().on, false);
  assert.ok(f.log.includes('voice cancel'));
  assert.deepEqual(f.log.filter(line => line !== 'voice cancel'), ['start', 'open', 'listen en-US', 'close', 'stop']);
  assert.deepEqual(f.commands, []);
  assert.deepEqual(f.rounds, []);
});

for (const restart of [false, true]) {
  test('withdrawal while taking the seat blocks the old startup (restart: ' + restart + ')', async () => {
    const gate = deferred<void>(), f = fixture({ holdStart: gate.result });
    await f.start();
    assert.deepEqual(f.log, ['start']);
    f.session.luna(false);
    assert.equal(f.view().starting, false);
    if (restart) await f.start();
    gate.resolve();
    await settle();
    assert.deepEqual(f.log.filter(line => /^(start|stop|open|listen)/.test(line)),
      restart ? ['start', 'stop', 'start', 'open', 'listen ko-KR'] : ['start', 'stop']);
    assert.equal(f.view().on, restart);
  });
}

test('a seat arriving before the withdrawal event is released without Talk or microphone startup', async () => {
  const gate = deferred<void>(), f = fixture({ holdStart: gate.result });
  await f.start();
  f.revokeFromOtherWindow(false);
  gate.resolve();
  await settle();
  assert.deepEqual(f.log.filter(line => line !== 'voice cancel'), ['start', 'stop']);
  assert.deepEqual([f.view().on, f.view().starting, f.view().mic], [false, false, 'off']);
});

test('withdrawal drops a queued transcript and a pending save while a sent reply is finishing', async () => {
  const f = fixture({ speech: 'en-US' });
  await f.start();
  f.session.send('Add a node called “Packing”');
  await settle();
  f.session.send('What else fits here?');
  await settle();
  f.finish(1, 'What was my queued request?');
  f.finish(2, 'Save');
  assert.equal(f.rounds.length, 1);

  f.revokeFromOtherWindow();
  f.event(0, { type: 'heard' });
  f.event(0, { type: 'delta', text: 'Late answer' });
  f.rounds[0].done();
  await settle();

  assert.deepEqual(f.rounds.map(({ words }) => words.text), ['What else fits here?']);
  assert.ok(!f.log.some(line => line.startsWith('confirm ')));
  assert.equal(f.view().on, false);
  assert.equal(f.view().talk, undefined);
});

for (const invalidation of ['consent event', 'consent recheck', 'speech switch', 'display change'] as const) {
  test('a voice edit waiting for Talk respects a ' + invalidation, async () => {
    const gate = deferred<void>(), f = fixture({ speech: 'en-US', holdOpen: gate.result });
    await f.start();
    f.finish(1, 'Add a node called “Packing”');
    assert.equal(f.view().phase, 'working');
    switch (invalidation) {
      case 'consent event': f.revokeFromOtherWindow(); break;
      case 'consent recheck': f.revokeFromOtherWindow(false); break;
      case 'speech switch': f.change('ja-JP'); break;
      case 'display change': f.session.languageChanged(false); break;
    }
    gate.resolve();
    await settle();
    assert.equal(f.view().on, !invalidation.startsWith('consent'));
    assert.deepEqual(f.commands, invalidation === 'display change' ? [{ type: 'add', kind: 'draft', title: 'Packing' }] : []);
    assert.equal(f.view().phase, invalidation === 'display change' ? 'confirm' : 'idle');
  });
}

test('a typed edit waiting for Talk survives a speech switch', async () => {
  const gate = deferred<void>(), f = fixture({ speech: 'en-US', holdOpen: gate.result });
  await f.start();
  f.session.send('Add a node called “Packing”');
  f.change('ja-JP');
  gate.resolve();
  await settle();
  assert.deepEqual(f.commands, [{ type: 'add', kind: 'draft', title: 'Packing' }]);
  assert.equal(f.view().phase, 'confirm');
});

test('a spoken edit already sent to propose survives a speech switch', async () => {
  const gate = deferred<void>(), f = fixture({ speech: 'en-US', holdProposal: gate.result });
  await f.start();
  f.finish(1, 'Add a node called “Packing”');
  await settle();
  assert.deepEqual(f.commands, [{ type: 'add', kind: 'draft', title: 'Packing' }]);
  f.change('ja-JP');
  assert.equal(f.view().phase, 'working');
  gate.resolve();
  await settle();
  assert.equal(f.view().proposal?.id, 'p1');
  assert.ok(!f.log.some(line => line.startsWith('confirm ')));
});

const languages = [
  ['ko-KR', '“주문 취소” 메모 만들어 줘', '취소해', '주문 취소'],
  ['en-US', 'Add a node called “Cancel order”', 'Cancel the proposal', 'Cancel order'],
  ['ja-JP', '「注文取消」というノードを追加して', 'キャンセルして', '注文取消'],
  ['zh-CN', '添加一个名为“取消订单”的节点', '取消这个提案', '取消订单'],
  ['zh-TW', '新增一個名為「取消訂單」的節點', '取消這個提案', '取消訂單'],
  ['zh-HK', '新增一個名為「取消訂單」的節點', '取消呢個提案', '取消訂單'],
  ['es-ES', 'Crea un nodo llamado «Cancelar pedido»', 'Cancela la propuesta', 'Cancelar pedido'],
  ['fr-FR', 'Crée un nœud appelé «Annuler la commande»', 'Annule la proposition', 'Annuler la commande'],
] as const satisfies readonly [SpeechLocale, string, string, string][];


for (const locale of ['en', 'ja', 'zh-Hans', 'zh-Hant', 'es', 'fr'] as const) {
  test('a foreign cancellation consumes the immediate Korean undo shortcut (' + locale + ')', async () => {
    const previous = getAppLocale();
    setAppLocale(locale);
    try {
      const f = fixture({ saved: [receipt] });
      await f.start();
      f.session.send('Add a node called “Packing”');
      await settle();
      f.session.confirm(f.view().proposal);
      f.confirm.resolve(receipt);
      await settle();
      f.session.send('Cancel');
      f.finish(1, '취소');
      await settle();
      assert.deepEqual(f.commands, [{ type: 'add', kind: 'draft', title: 'Packing' }]);
      assert.deepEqual(f.log.filter(line => line.startsWith('confirm ')), ['confirm p1']);
    } finally { setAppLocale(previous); }
  });
}

for (const [speech, question, cancel] of [
  ['ko-KR', '입고 절차를 어떻게 정리해?', '취소해 줘'],
  ['en-US', 'How should I organize intake?', 'Cancel the proposal'],
] as const) {
  test('a late spoken request and its cancellation leave a newer typed request alone (' + speech + ')', async () => {
    const f = fixture({ speech });
    const newer = 'What else fits here?';
    await f.start();
    f.at(1200);
    f.begin(1, question);
    f.at(1700);
    f.begin(2, cancel);
    f.at(2400);
    f.session.send(newer);
    await settle();
    assert.equal(f.rounds[0].words.text, newer);
    f.event(0, { type: 'heard' });

    f.finish(1, question, 1200);
    await settle();
    f.finish(2, cancel, 1700);
    await settle();
    assert.deepEqual(f.log.filter(line => /^(interrupt|withdraw)/.test(line)), []);

    f.event(0, { type: 'proposal', request: {}, proposal: proposal('newer') });
    await settle();
    assert.equal(f.view().proposal?.id, 'newer');
    if (f.rounds[1]) {
      f.event(1, { type: 'working', nodes: [] });
      f.event(1, { type: 'proposal', request: {}, proposal: proposal('older') });
    }
    f.rounds.forEach(round => round.done());
    await settle();
    assert.equal(f.view().proposal?.id, 'newer');
    assert.deepEqual(f.rounds.map(round => round.words.text), [newer]);
  });
}

for (const [speech, , cancel] of languages) {
  for (const replyDone of [false, true]) {
    test('spoken ' + speech + ' cancellation follows its own late proposal (reply done: ' + replyDone + ')', async () => {
      const f = fixture({ speech });
      await f.start();
      f.session.send('What can I put on the board?');
      await settle();
      f.begin(1, cancel);
      f.at(1500);
      f.event(0, { type: 'working', nodes: [] });
      f.event(0, { type: 'proposal', request: {}, proposal: proposal('late') });
      if (replyDone) f.rounds[0].done();
      await settle();
      assert.equal(f.view().proposal?.id, 'late');
      f.finish(1, cancel);
      await settle();
      assert.equal(f.view().proposal, undefined);
      assert.deepEqual(f.log.filter(line => /^(interrupt|withdraw)/.test(line)), replyDone ? ['withdraw late'] : ['interrupt']);
      if (!replyDone) f.rounds[0].done();
    });
  }
}

test('an early cancel does not withdraw a newer proposal from a different request', async () => {
  const f = fixture({ speech: 'en-US' });
  await f.start();
  f.session.send('What fits here first?');
  await settle();
  f.begin(1, 'Cancel');
  f.at(1500);
  f.event(0, { type: 'heard' });
  f.rounds[0].done();
  f.session.send('What else fits here?');
  await settle();
  f.event(1, { type: 'working', nodes: [] });
  f.event(1, { type: 'proposal', request: {}, proposal: proposal('newer') });
  await settle();
  f.finish(1, 'Cancel');
  await settle();
  assert.equal(f.view().proposal?.id, 'newer');
  assert.ok(!f.log.some(line => /^(interrupt|withdraw)/.test(line)));
  f.rounds[1].done();
});


for (const next of ['answering', 'model draft', 'local draft'] as const) {
  test('a late Korean cancellation leaves a newer request alone (' + next + ')', async () => {
    const gate = deferred<void>();
    const f = fixture({ holdProposal: gate.result });
    await f.start();
    f.session.send('What fits here first?');
    await settle();
    f.begin(1, '취소');
    f.rounds[0].done();
    await settle();

    f.at(1500);
    f.session.send(next === 'local draft' ? 'Add a node called “Packing”' : 'What else fits here?');
    await settle();
    if (next === 'model draft') f.event(1, { type: 'working', nodes: [] });
    assert.equal(f.view().phase, next === 'answering' ? 'idle' : 'working');
    if (next !== 'local draft') assert.equal(f.view().luna?.thinking, true);
    f.finish(1, '취소');
    await settle();

    assert.ok(!f.log.some(line => /^(interrupt|withdraw)/.test(line)));
    if (next === 'local draft') {
      gate.resolve();
    } else {
      f.event(1, { type: 'proposal', request: {}, proposal: proposal('newer') });
      f.rounds[1].done();
    }
    await settle();
    const id = next === 'local draft' ? 'p1' : 'newer';
    assert.equal(f.view().proposal?.id, id);
    f.session.confirm(f.view().proposal);
    await settle();
    assert.deepEqual(f.log.filter(line => line.startsWith('confirm ')), ['confirm ' + id]);
    f.confirm.resolve({ ...receipt, receipt_id: id });
    await settle();
  });
}

for (const [speech, , cancel] of languages) {
  test('a delayed speech start cannot stop a newer answer (' + speech + ')', async () => {
    const f = fixture({ speech });
    await f.start();
    f.session.send('What fits here first?');
    await settle();
    f.rounds[0].done();
    await settle();

    f.at(1800);
    f.session.send('What else fits here?');
    await settle();
    f.event(1, { type: 'working', nodes: [] });
    f.at(2300);
    f.begin(1, cancel, 1750);
    f.finish(1, cancel, 1500);
    await settle();

    assert.ok(!f.log.includes('interrupt'));
    assert.equal(f.view().luna?.thinking, true);
    f.event(1, { type: 'proposal', request: {}, proposal: proposal('newer') });
    f.rounds[1].done();
    await settle();
    assert.equal(f.view().proposal?.id, 'newer');
  });
}

for (const stage of ['preparing', 'shown', 'saving', 'saved'] as const) {
  test('late Korean speech start leaves a newer local edit alone (' + stage + ')', async () => {
    const draft = deferred<void>(), f = fixture({ holdProposal: draft.result, saved: [receipt] });
    await f.start();
    f.session.send('What fits here first?');
    await settle();
    f.rounds[0].done();
    await settle();

    f.at(1800);
    f.session.send('Add a node called “Packing”');
    await settle();
    if (stage !== 'preparing') {
      draft.resolve();
      await settle();
      if (stage !== 'shown') f.session.confirm(f.view().proposal);
      await settle();
    }
    if (stage === 'saved') {
      f.confirm.resolve(receipt);
      await settle();
    }
    f.at(2400);
    f.begin(1, '취소', 1700);
    f.finish(1, '취소', 1700);
    await settle();

    assert.deepEqual(f.log.filter(line => /^(interrupt|withdraw)/.test(line)), []);
    assert.deepEqual(f.commands, [{ type: 'add', kind: 'draft', title: 'Packing' }]);
    if (stage === 'preparing') {
      draft.resolve();
      await settle();
    }
    if (stage === 'preparing' || stage === 'shown') {
      assert.equal(f.view().proposal?.id, 'p1');
      f.session.confirm(f.view().proposal);
    }
    f.confirm.resolve(receipt);
    await settle();
    assert.deepEqual(f.log.filter(line => line.startsWith('confirm ')), ['confirm p1']);
    assert.equal(f.view().tone, 'done');
  });
}

test('a late start and early lead-in still cancel a proposal from the same request', async () => {
  const f = fixture({ speech: 'es-ES' });
  await f.start();
  f.at(1500);
  f.session.send('What fits here?');
  await settle();
  f.at(1900);
  f.event(0, { type: 'working', nodes: [] });
  f.event(0, { type: 'proposal', request: {}, proposal: proposal('late') });
  f.rounds[0].done();
  await settle();
  assert.equal(f.view().proposal?.id, 'late');

  f.at(2150);
  f.begin(1, 'Cancela la propuesta', 1600);
  f.finish(1, 'Cancela la propuesta', 1375);
  await settle();
  assert.equal(f.view().proposal, undefined);
  assert.ok(f.log.includes('withdraw late'));
});

for (const afterSave of [false, true]) {
  test('a delayed Korean cancellation uses microphone onset across an audio gap (after save: ' + afterSave + ')', async () => {
    const response = deferred<SpeechEvent[]>(), onsets: number[] = [];
    let feed!: (samples: Float32Array) => void, clock = 1000;
    const f = fixture({ saved: [receipt], makeVoice: events => createSubmarineVoice({
      ...events,
      now: () => clock,
      onSpeechStart(event) { onsets.push(event.startedAt); events.onSpeechStart?.(event); },
      transport: {
        state: async () => ({ ready: true }),
        start: async () => ({ id: 'mic', sampleRate: 16000 }),
        send: async (_id, seq) => seq === 0 ? response.result : [],
        cancel() {},
      },
      openMicrophone: async onSamples => { feed = onSamples; return { mute() {}, release() {} }; },
    }) });
    const at = (time: number) => { clock = time; f.at(time); };
    const sampleAt = (time: number) => { at(time); feed(new Float32Array(1600)); };

    await f.start();
    f.session.send('What fits here first?');
    await settle();
    f.rounds[0].done();
    await settle();
    sampleAt(1200);
    sampleAt(1300);

    at(1500);
    f.session.send('Add a node called “Packing”');
    await settle();
    at(1520);
    f.session.confirm(f.view().proposal);
    f.confirm.resolve(receipt);
    await settle();

    // There is a gap in the microphone callback clock before the third chunk.
    sampleAt(1550);
    sampleAt(1650);
    sampleAt(1750);
    at(2100);
    response.resolve([
      { type: 'start', utterance: 1, at: afterSave ? 285 : 215 },
      { type: 'heard', utterance: 1, text: '취소', words: [{ text: '취소', from: 85, to: 400 }], from: 85, to: 450, by: 'final' },
    ]);
    await settle();
    assert.deepEqual(onsets, [afterSave ? 1535 : 1465]);
    assert.deepEqual(f.commands.map(command => command.type), afterSave ? ['add', 'undo'] : ['add']);
    assert.deepEqual(f.log.filter(line => line.startsWith('confirm ')), afterSave ? ['confirm p1', 'confirm p2'] : ['confirm p1']);
  });
}

for (const [speech, cancel, earlyPartial] of [
  ['ko-KR', '취소해', false],
  ['en-US', 'Cancel the proposal', false],
  ['en-US', 'Cancel the proposal', true],
] as const) {
  for (const end of ['mute', 'microphone loss', 'transport break', 'nothing'] as const) {
    test('an old cancellation partial leaves the newer typed proposal alone on ' + end + ' (' + speech + ', early: ' + earlyPartial + ')', async () => {
      const first = deferred<SpeechEvent[]>(), last = deferred<SpeechEvent[] | Error>();
      let feed!: (samples: Float32Array) => void, disconnect!: () => void, clock = 1000;
      const f = fixture({ speech, makeVoice: events => createSubmarineVoice({
        ...events,
        now: () => clock,
        transport: {
          state: async () => ({ ready: true }),
          start: async () => ({ id: 'mic', sampleRate: 16000 }),
          async send(_id, seq) {
            const events = await (seq === 0 ? first.result : last.result);
            if (events instanceof Error) throw events;
            return events;
          },
          cancel() {},
        },
        openMicrophone: async (onSamples, onLost) => {
          feed = onSamples;
          disconnect = onLost;
          return { mute() {}, release() {} };
        },
      }) });
      const at = (time: number) => { clock = time; f.at(time); };
      const partial: SpeechEvent[] = [
        { type: 'start', utterance: 1, at: 10 },
        { type: 'partial', utterance: 1, text: cancel, words: [], from: 10, to: 90, rev: 1, settled: 0 },
      ];
      await f.start();
      at(1200);
      feed(new Float32Array(1600));
      if (earlyPartial) { first.resolve(partial); await settle(); }

      at(1500);
      f.session.send('Add a node called “Packing”');
      await settle();
      if (!earlyPartial) { first.resolve(partial); await settle(); }
      assert.equal(f.view().proposal?.id, 'p1');
      assert.equal(f.session.sound.view().text, '');

      at(1600);
      feed(new Float32Array(1600));
      if (end === 'mute') f.session.mute(true);
      if (end === 'microphone loss') disconnect();
      if (end === 'nothing') f.session.send('Save');
      last.resolve(end === 'transport break' ? new Error('offline fixture')
        : end === 'nothing' ? [{ type: 'nothing', utterance: 1 }] : []);
      await settle();
      assert.equal(f.view().proposal?.id, 'p1');
      assert.deepEqual(f.log.filter(line => /^(withdraw|interrupt|confirm)/.test(line)), end === 'nothing' ? ['confirm p1'] : []);
      if (end === 'nothing') f.confirm.resolve(receipt);
    });
  }
}

for (const moment of ['initial state', 'new locale state', 'next audio packet', 'automatic reconnect'] as const) {
  test('live storage withdrawal blocks voice during ' + moment + ' before the storage event', async () => {
    const gate = deferred<Response>();
    const sent: string[] = [], microphones: string[] = [];
    let feed!: (samples: Float32Array) => void, starts = 0;
    const f = fixture({ speech: 'en-US', makeVoice: (events, speech) => createSubmarineVoice({
      ...events,
      transport: voiceTransport({ actor: 'fixture', token: '' }, () => 'fixture-seat', async (request, init) => {
        const path = String(request).split('/voice')[1], region = new Headers(init?.headers).get('x-anthill-speech');
        sent.push(region + ' ' + path);
        if (path === '/state') {
          if (moment === 'initial state' || region === 'ja-JP') return gate.result;
          return Response.json({ ready: true });
        }
        if (path === '/start') return Response.json({ id: 'v' + ++starts, sampleRate: 16000 });
        if (path.includes('/audio') && moment === 'automatic reconnect') return gate.result;
        return Response.json({ events: [] });
      }, speech),
      openMicrophone: async onSamples => {
        microphones.push('open');
        feed = onSamples;
        return { mute() {}, release() { microphones.push('release'); } };
      },
    }) });
    await f.start();
    if (moment === 'new locale state') f.change('ja-JP');
    if (moment === 'automatic reconnect') feed(new Float32Array(1600));
    await settle();
    const attempts = [...sent];
    f.revokeFromOtherWindow(false);
    gate.resolve(moment === 'automatic reconnect'
      ? Response.json({ code: 'ended', error: '음성 듣기가 끝났습니다.' }, { status: 409 })
      : Response.json({ ready: true }));
    await settle();
    feed?.(new Float32Array(1600));
    await settle();

    assert.deepEqual(sent.filter(item => !item.endsWith('/cancel')), attempts.filter(item => !item.endsWith('/cancel')));
    assert.equal(f.view().on, false);
    assert.equal(f.view().mic, 'off');
    assert.ok(f.log.includes('close'));
    assert.deepEqual(microphones, moment === 'initial state' ? [] : ['open', 'release']);
  });
}

for (const offlineAtChange of [false, true]) {
  test('a new voice region refreshes its notice with the microphone off (offline: ' + offlineAtChange + ')', async () => {
    const sent: string[] = [];
    let offline = offlineAtChange;
    const f = fixture({ speech: 'en-US', makeVoice: (events, speech) => createSubmarineVoice({
      ...events,
      transport: voiceTransport({ actor: 'fixture', token: '' }, () => 'fixture-seat', async (request, init) => {
        const path = String(request).split('/voice')[1], region = new Headers(init?.headers).get('x-anthill-speech');
        sent.push(region + ' ' + path);
        if (region === 'en-US') return Response.json({ ready: false, code: 'model', reason: '이 Mac에 선택한 음성 모델이 설치되어 있지 않습니다.' });
        if (offline) throw new Error('offline fixture');
        return Response.json({ ready: true });
      }, speech),
      openMicrophone: async () => { assert.fail('changing a region may not start a stopped microphone'); },
    }) });
    await f.start();
    const oldNotice = f.view().micNotice;
    assert.ok(oldNotice);
    f.change('ja-JP');
    await settle();
    assert.deepEqual(sent, ['en-US /state', 'ja-JP /state']);
    assert.notEqual(f.view().micNotice, oldNotice);
    if (offlineAtChange) {
      assert.ok(f.view().micNotice);
      offline = false;
      await f.session.recheck();
      await settle();
      assert.deepEqual(sent, ['en-US /state', 'ja-JP /state', 'ja-JP /state']);
    }
    assert.deepEqual([f.view().mic, f.view().micNotice], ['off', undefined]);

    f.change('en-US');
    await settle();
    assert.deepEqual(sent, ['en-US /state', 'ja-JP /state', ...(offlineAtChange ? ['ja-JP /state'] : []), 'en-US /state']);
    assert.deepEqual([f.view().mic, f.view().micNotice], ['off', oldNotice]);
  });
}



for (const first of ['offline', 'ready', 'withdrawn'] as const) {
  test('reconnect during a pending readiness lookup retries only a failed authorized check (' + first + ')', async () => {
    const gate = deferred<Response>(), requests: string[] = [];
    let japanese = 0;
    const f = fixture({ speech: 'en-US', makeVoice: (events, speech) => createSubmarineVoice({
      ...events,
      transport: voiceTransport({ actor: 'fixture', token: '' }, () => 'fixture-seat', async (request, init) => {
        const path = String(request).split('/voice')[1], region = new Headers(init?.headers).get('x-anthill-speech');
        assert.equal(path, '/state');
        requests.push(region!);
        if (region === 'en-US') return Response.json({ ready: false, code: 'model', reason: '이 Mac에 선택한 음성 모델이 설치되어 있지 않습니다.' });
        if (++japanese === 1) return gate.result;
        return Response.json({ ready: true });
      }, speech),
      openMicrophone: async () => { assert.fail('rechecking readiness may not open the microphone'); },
    }) });
    await f.start();
    f.change('ja-JP');
    const reconnect = Promise.all([f.session.recheck(), f.session.recheck()]);
    await settle();
    assert.deepEqual(requests, ['en-US', 'ja-JP']);
    if (first === 'withdrawn') f.revokeFromOtherWindow(false);
    gate.resolve(first === 'ready' ? Response.json({ ready: true })
      : Response.json({ error: '서버에 연결할 수 없습니다.' }, { status: 502 }));
    await reconnect;
    await settle();
    assert.deepEqual(requests, first === 'offline' ? ['en-US', 'ja-JP', 'ja-JP'] : ['en-US', 'ja-JP']);
    assert.deepEqual([f.view().mic, f.view().micNotice, f.view().on], ['off', undefined, first !== 'withdrawn']);
  });
}

for (const [speech, edit, cancel, title] of languages) {
  test(speech + ' requires model consent and cancels the same card without forwarding the command', async () => {
    const previous = getAppLocale(), locale = speechLanguage(speech);
    setAppLocale(locale);
    try {
      const f = fixture({ speech, locale });
      await f.session.start();
      assert.equal(f.view().asking?.model, model.model);
      f.session.send(edit);
      f.finish(1, cancel);
      f.session.luna(true, 'another-model');
      assert.equal(f.log.length, 0);
      f.session.luna(true, model.model);
      await settle();

      if (locale === 'ko') {
        // The Korean conversation delegates the draft. The callback is a fixture, not a model call.
        f.session.send(edit);
        await settle();
        assert.equal(f.rounds[0].words.text, edit);
        f.event(0, { type: 'proposal', request: {}, proposal: proposal('p1') });
        f.rounds[0].done();
      } else {
        f.session.send(edit);
        await settle();
        assert.deepEqual(f.commands, [{ type: 'add', kind: 'draft', title }]);
      }
      await settle();
      assert.equal(f.view().proposal?.id, 'p1');
      f.session.languageChanged(false);
      const sent = f.rounds.length;
      f.begin(2, cancel);
      f.finish(2, cancel);
      await settle();
      assert.deepEqual(f.log.filter(line => line.startsWith('withdraw ')), ['withdraw p1']);
      assert.equal(f.view().phase, 'idle');
      assert.equal(f.rounds.length, sent);
      assert.equal(f.view().luna?.on, true);
      if (locale !== 'ko') assert.doesNotMatch(f.view().say, /[가-힣]/);
      f.session.luna(false);
      await settle();
      f.finish(3, edit);
      assert.ok(f.log.includes('close'));
      assert.equal(f.rounds.length, sent);
    } finally {
      setAppLocale(previous);
    }
  });
}

test('a pre-stop receipt shows localized framing without translating the receipt summary', async () => {
  const previous = getAppLocale();
  setAppLocale('en');
  try {
    const f = fixture({ speech: 'en-US', saved: [receipt] });
    await f.start();
    f.session.send('Add a node called “원본 {0}”');
    await settle();
    f.session.confirm(f.view().proposal);
    await settle();
    f.session.stop();
    await settle();
    assert.equal(f.view().say, 'Saved before the stop. 원본 {0}');
    setAppLocale('fr');
    f.session.languageChanged(false);
    assert.equal(f.view().say, 'Enregistré avant l’arrêt. 원본 {0}');
    assert.deepEqual(f.log.filter(line => line.startsWith('confirm ')), ['confirm p1']);
  } finally {
    setAppLocale(previous);
  }
});

test('do not save revokes a pending explicit save before the reply finishes', async () => {
  const f = fixture({ speech: 'en-US' });
  await f.start();
  f.session.send('Add a node called “Packing”');
  await settle();
  f.session.send('What is next?');
  await settle();
  f.session.send('Save');
  f.session.send('Do not save');
  f.rounds[0].done();
  await settle();
  assert.ok(!f.log.includes('confirm p1'));
  assert.equal(f.view().proposal?.id, 'p1');
});

test('switching speech language revokes an unsent direct voice approval even without a second utterance', async () => {
  const f = fixture({ speech: 'en-US' });
  await f.start();
  f.session.send('Add a node called “Packing”');
  await settle();
  f.session.send('What is next?');
  await settle();
  f.begin(1, 'Save');
  f.finish(1, 'Save');
  f.change('ja-JP');
  f.rounds[0].done();
  await settle();
  assert.ok(!f.log.includes('confirm p1'));
  assert.equal(f.view().proposal?.id, 'p1');
});

test('Korean cancellation stops a preparing draft in an English application', async () => {
  const held = deferred<void>(), f = fixture({ holdProposal: held.result });
  await f.start();
  f.session.send('Add a node called “Packing”');
  await settle();
  f.begin(1, '취소해');
  f.finish(1, '취소해');
  held.resolve();
  await settle();
  assert.ok(f.log.includes('interrupt'));
  assert.equal(f.rounds.length, 0);
  assert.equal(f.view().proposal, undefined);
});

test('rename this proposal revises only the title', async () => {
  const f = fixture({ speech: 'en-US' });
  await f.start();
  f.session.send('Add a node called “Packing”');
  await settle();
  f.session.send('Rename this proposal to “Packing now”');
  await settle();
  assert.deepEqual(f.commands, [{ type: 'add', kind: 'draft', title: 'Packing' }, { type: 'add', kind: 'draft', title: 'Packing now' }]);
  assert.equal(f.view().proposal?.id, 'p2');
  assert.ok(!f.log.includes('confirm p1'));
});


test('queued talk requests use the input-time app and speech headers', async () => {
  const previous = getAppLocale(), previousSpeech = getSpeechChoice();
  const requests: { text: string; app: string | null; speech: string | null }[] = [];
  const enc = new TextEncoder();
  let first!: ReadableStreamDefaultController<Uint8Array>;
  let sent = 0;
  const adapter = createSubmarineApi({ actor: 'fixture', token: '' }, 'fixture-window', async (request, init) => {
    const path = String(request), headers = new Headers(init?.headers);
    if (path.includes('?')) return Response.json({ available: true, talk: model });
    if (path.endsWith('/start')) return Response.json({ session_id: 'seat', epoch: 0, replaced: false });
    if (path.endsWith('/talk/open')) return Response.json(model);
    assert.match(path, /\/talk\/say$/);
    const { text } = JSON.parse(String(init?.body));
    const turn = ++sent;
    requests.push({ text, app: headers.get('x-anthill-locale'), speech: headers.get('x-anthill-speech') });
    if (turn === 1) return new Response(new ReadableStream({ start(controller) { first = controller; } }));
    return new Response(JSON.stringify({ type: 'done', turn }) + '\n');
  });
  setAppLocale('en');
  setSpeechLocale('ko-KR');
  try {
    const f = fixture({ connectedApi: adapter });
    await f.start();
    f.session.send('What is first?');
    await settle();
    f.session.send('What is queued?');
    await settle();
    assert.equal(requests.length, 1);
    setAppLocale('fr');
    f.session.languageChanged(false);
    first.enqueue(enc.encode('{"type":"heard","turn":1}\n{"type":"done","turn":1}\n'));
    first.close();
    await settle();
    f.session.send('What is new?');
    await settle();
    assert.deepEqual(requests, [
      { text: 'What is first?', app: 'en', speech: 'ko-KR' },
      { text: 'What is queued?', app: 'en', speech: 'ko-KR' },
      { text: 'What is new?', app: 'fr', speech: 'ko-KR' },
    ]);
  } finally {
    setAppLocale(previous);
    setSpeechLocale(previousSpeech);
  }
});

const reviewSpeech = [
  ['ko-KR', '저장해', '확정하지 마', '취소하지 마', '이 제안 이름을 “다음 {0}”으로 바꿔 줘', '다음 {0}'],
  ['en-US', 'Save', 'Do not save', 'Do not cancel', 'Rename this proposal to “Next {0}”', 'Next {0}'],
  ['ja-JP', '保存して', '確定しないでください', 'キャンセルしないで', 'この提案の名前を「次 {0}」に変えて', '次 {0}'],
  ['zh-CN', '保存', '不要保存', '不要取消', '把这个提案改名为“下一步 {0}”', '下一步 {0}'],
  ['zh-TW', '儲存', '不要確認', '不要取消', '把這個提案改名為「下一步 {0}」', '下一步 {0}'],
  ['zh-HK', '儲存', '唔好儲存', '唔好取消', '把呢個提案改名為「下一步 {0}」', '下一步 {0}'],
  ['es-ES', 'Guarda', 'No guardes', 'No canceles', 'Renombra esta propuesta a «Siguiente {0}»', 'Siguiente {0}'],
  ['fr-FR', 'Enregistre', 'N’enregistre pas', 'N’annule pas', 'Renomme cette proposition en «Suite {0}»', 'Suite {0}'],
] as const satisfies readonly [SpeechLocale, string, string, string, string, string][];

for (const [speech, save, negative, keep, rename, title] of reviewSpeech) {
  test(speech + ' distinguishes withdrawal, keep, and proposal names', async () => {
    const locale = speechLanguage(speech), f = fixture({ speech });
    assert.equal(withdrawsSave(negative, locale), true);
    assert.equal(withdrawsSave(keep, locale), false);
    assert.equal(withdrawsSave('“' + negative + '”', locale), false);
    assert.equal(withdrawsSave(negative + '？', locale), false);
    assert.equal(proposedTitle(rename, locale), title);
    await f.start();
    f.session.send('Add a node called “' + negative + '”');
    await settle();
    assert.equal(f.commands[0].type === 'add' && f.commands[0].title, negative);
    f.session.send('What is next?');
    await settle();
    f.begin(1, save);
    f.finish(1, save);
    f.begin(2, keep);
    f.finish(2, keep);
    f.begin(3, negative);
    f.finish(3, negative);
    f.rounds[0].done();
    await settle();
    assert.ok(!f.log.includes('confirm p1'));
    assert.equal(f.view().proposal?.id, 'p1');
    f.begin(4, rename);
    f.finish(4, rename);
    await settle();
    assert.deepEqual(f.commands[1], { type: 'add', kind: 'draft', title });
    assert.equal(f.view().proposal?.id, 'p2');
  });
}

test('a withdrawal blocks the still-unsent confirmation and leaves a sent receipt alone', async () => {
  const f = fixture({ speech: 'en-US' });
  await f.start();
  f.session.send('Add a node called “Packing”');
  await settle();
  f.session.send('Save');
  f.session.send('Do not save');
  await settle();
  assert.ok(!f.log.includes('confirm p1'));
  assert.equal(f.view().phase, 'confirm');
  f.session.send('Save');
  await settle();
  assert.deepEqual(f.log.filter(line => line.startsWith('confirm ')), ['confirm p1']);
  f.session.send('Do not apply');
  f.change('ja-JP');
  f.confirm.resolve(receipt);
  await settle();
  assert.equal(f.view().tone, 'done');
  f.begin(1, 'キャンセル');
  f.finish(1, 'キャンセル');
  await settle();
  assert.deepEqual(f.commands, [{ type: 'add', kind: 'draft', title: 'Packing' }]);
  assert.ok(!f.log.includes('interrupt'));
});


test('renaming an attested model proposal preserves its edge and placement', async () => {
  const f = fixture({ speech: 'en-US' });
  await f.start();
  f.session.send('What would you add?');
  await settle();
  const command = { type: 'insert', edge: 'existing-line', source: 'start', target: 'end', kind: 'draft', title: 'Packing' };
  f.event(0, { type: 'proposal', request: { command }, proposal: proposal('p1') });
  f.rounds[0].done();
  await settle();
  f.session.send('Rename this proposal to “Packing v2.1”');
  await settle();
  assert.deepEqual(f.commands, [{ ...command, title: 'Packing v2.1' }]);
  assert.ok(!f.log.includes('confirm p1'));
  assert.equal(proposedTitle('Rename “this proposal” to “Packing v2.1”', 'en'), undefined);
});


test('an explicit do-not-cancel final preserves the approval after an ambiguous partial', async () => {
  const f = fixture({ speech: 'en-US' });
  await f.start();
  f.session.send('Add a node called “Packing”');
  await settle();
  f.session.send('What is next?');
  await settle();
  f.session.send('Save');
  f.begin(1, 'Cancel');
  f.rounds[0].done();
  await settle();
  assert.ok(!f.log.includes('confirm p1'));
  f.finish(1, 'Do not cancel');
  await settle();
  assert.deepEqual(f.log.filter(line => line.startsWith('confirm ')), ['confirm p1']);
});
