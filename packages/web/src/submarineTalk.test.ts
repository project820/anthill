import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { createElement, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { mayAgree, speechLanguage, type SpeechLocale, normalizeNode, type AgentCommand, type AgentProposal, type AgentReceipt, type AssistantMessage, type FlowDoc, type TalkEvent, type TalkWords } from '@aflow/core';
import { getAppLocale, getSpeechChoice, getSpeechLocale, setAppLocale, setSpeechLocale } from './i18n.ts';
import { watchSubmarineLanguage } from './useSubmarine.ts';
import { SubmarineError } from './submarineApi.ts';
import { READ } from './submarineCard.ts';
import { keepConsent } from './submarineConsent.ts';
import type { SessionBoard } from './submarineSession.ts';
import { besideOf, wipedOut } from './submarineSide.ts';
import { wholeView } from './submarineSteps.ts';
import { createTalkSession, pointsOf, type TalkParts } from './submarineTalk.ts';
import { parseIntent } from './submarineIntent.ts';
import { findAll, type Pointing, type Utterance } from './submarineTarget.ts';
import type { Heard, VoiceEvents, VoiceView, VoiceWord } from './submarineVoice.ts';

const hooks = registerHooks({ load: (url, context, next) => url.endsWith('.css') ? { format: 'module', shortCircuit: true, source: '' } : next(url, context) });
const { Assistant } = await import('./Assistant.tsx'), { SubmarineBar } = await import('./SubmarineBar.tsx'), { scribeName } = await import('./SubmarineParts.tsx');
hooks.deregister();

const model = 'anthropic/claude-sonnet-5-6', talk = { model, name: 'Claude Sonnet 5.6', vendor: 'Anthropic' };
const receipt: AgentReceipt = { receipt_id: 'p1', flow_id: 'b', rev: 4, type: 'add', summary: '메모 추가', targets: { nodes: ['a'], edges: [] }, applied_at: '' };
const doc = { flow: { id: 'b', title: '', layout: 'LR', mode: 'concept', arrange: 'free', rev: 3 }, nodes: [], edges: [] } as unknown as FlowDoc;
const settle = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };
const proposal = (id: string, base_rev = 3) => ({ proposal_id: id, digest: 'd', tier: 'T1', reasons: [], summary: '미리보기 ' + id, warnings: [], ops: [], targets: { nodes: ['a'], edges: [] }, base_rev, binding: 'x' }) as unknown as AgentProposal & { binding: string };

/** The server, the lock, the microphone and the clock are stand-ins. Each utterance is answered by hand. */
function made({ board: change, writing, hand, inputLocale, textLocale, api: other, kept = new Map<string, string>() }: { /** What this browser remembers. */ kept?: Map<string, string>; board?: Partial<SessionBoard>; writing?: () => boolean; hand?: TalkParts['hand']; inputLocale?: TalkParts['inputLocale']; textLocale?: TalkParts['textLocale']; api?: object } = {}) {
  const log: string[] = [], waits: (() => void)[] = [], locks: string[] = [];
  let events!: VoiceEvents, stop!: () => void, clock = 1000, status: object = { enabled: true, available: true, active: { here: true }, talk };
  const none: VoiceView = { phase: 'off', muted: false, speaking: false, level: 0, partial: '' };
  let voiceView = none;
  const watch = new Set<() => void>(), show = (next: Partial<VoiceView>) => { voiceView = { ...voiceView, ...next }; for (const f of watch) f(); };
  const board: SessionBoard = { id: 'b', rev: 3, ready: true, nodes: [{ id: 'a', title: '재고 확인', kind: 'draft' }, { id: 'c', title: '고객 안내', kind: 'draft' }], shown: doc, stored: doc, ...change };
  /** The number of the utterance comes along by itself. */
  type Told = TalkEvent extends infer Event ? Event extends TalkEvent ? Omit<Event, 'turn'> & { turn?: number } : never : never;
  interface Said extends TalkWords { on: (event: Told) => void; done: () => void; fail: (error: Error) => void }
  const said: Said[] = [], commands: AgentCommand[] = [];
  let confirming: { resolve: (r: AgentReceipt) => void; reject: (e: Error) => void } | undefined;
  /** As the api does: once interrupted, what is on its way comes to nothing. */
  const cut = () => { for (const one of said) one.fail(new SubmarineError('stale_epoch', '중단한 작업입니다.')); };
  const api = {
    status: async () => status, start: async () => { log.push('start'); return {}; }, stop: async () => { log.push('stop'); cut(); },
    talkOpen: async (which: string): Promise<object> => { log.push('open ' + which); return {}; }, talkClose: async () => { log.push('close'); },
    talkAlive: async () => {},
    talkSay: (words: TalkWords, on: (event: TalkEvent) => void) => new Promise<void>((done, fail) => { log.push('say ' + words.text); const turn = said.length + 1; said.push({ ...words, on: (event) => on({ turn, ...event } as TalkEvent), done, fail }); }),
    propose: async (command: AgentCommand) => { commands.push(command); return proposal('u'); },
    confirm: (one: AgentProposal) => { log.push('confirm ' + one.proposal_id); return new Promise<AgentReceipt>((resolve, reject) => { confirming = { resolve, reject }; }); },
    withdraw: async (one: AgentProposal) => { log.push('withdraw ' + one.proposal_id); }, interrupt: async () => { log.push('interrupt'); cut(); return { saved: [] as AgentReceipt[] }; }, ...other,
  };
  const session = createTalkSession({
    api: api as unknown as TalkParts['api'],
    consent: keepConsent(() => ({ getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, value); }, removeItem: (key) => { kept.delete(key); } })),
    voice: (on) => { events = on; return { view: () => voiceView, subscribe: (f: () => void) => { watch.add(f); return () => { watch.delete(f); }; },
      start: async () => { log.push('listen'); show({ phase: 'on' }); }, mute: (muted: boolean) => { show({ muted }); if (muted) lose(); }, cancel: () => { log.push('deaf'); show(none); }, dispose() {} } as never; },
    lock: { set: (phase) => { locks.push(phase); return true; }, onStop: (fn) => { stop = () => fn('space', 0); return () => {}; } },
    board: () => board, refresh: async () => { log.push('refresh'); return true; }, writing, hand, inputLocale, textLocale, now: () => clock, wait: () => new Promise((go) => waits.push(go)),
  });
  /** As the microphone does: what was being said is given up. */
  const going = new Set<number>(), lose = () => { for (const utterance of going) { going.delete(utterance); events.onNothing!({ utterance }); } };
  const pass = async (rounds = 12) => { for (let i = 0; i < rounds; i++) { await settle(); for (const go of waits.splice(0)) go(); } await settle(); };
  const heard = (utterance: number, text: string, words: VoiceWord[] = [], startedAt = clock) => ({ utterance, text, words, startedAt, endedAt: startedAt + 1000 });
  const mic = {
    begin: (id: number, startedAt = clock) => { going.add(id); events.onSpeechStart!({ utterance: id, startedAt }); }, lose, so: (id: number, text: string) => events.onPartial!({ ...heard(id, text), rev: 1, settled: 0 }),
    end: (id: number) => events.onSpeechEnd!({ utterance: id, endedAt: clock }), heard: (id: number, text: string, words?: VoiceWord[], startedAt?: number, by: Partial<Heard> = {}) => events.onHeard!({ ...heard(id, text, words, startedAt), ...by }), nothing: (id: number) => events.onNothing!({ utterance: id }),
    async whole(id: number, text: string) { mic.begin(id); mic.so(id, text); mic.end(id); mic.heard(id, text); await settle(); },
  };
  return {
    session, kept, log, said, commands, board, pass, mic, locks, show, space: () => stop(), view: () => session.view(), at: (time: number) => { clock = time; }, status: (next: object) => { status = { ...status, ...next }; },
    confirming: () => confirming!, lines: () => session.view().luna!.lines.map(({ role, text }) => (role === 'user' ? '나: ' : '너: ') + text),
    async on() { await session.start(); await settle(); session.luna(true, model); await settle(); },
    /** The model shows an edit. */
    async card(id: string, i = said.length - 1) { said[i].on({ type: 'working', nodes: ['a'] }); said[i].on({ type: 'proposal', request: {}, proposal: proposal(id) }); await pass(); clock += READ; },
    async done(i = said.length - 1) { said[i].on({ type: 'done' }); said[i].done(); await settle(); },
  };
}

test('처음에는 묻기만 하고 아무것도 열지 않으며, 동의하면 듣기와 대화가 함께 켜진다', async () => {
  const t = made();
  await t.session.start();
  await settle();
  assert.deepEqual([t.view().asking, t.view().on, t.view().mic, t.log], [talk, false, 'off', []], 'neither the microphone nor the talk');
  t.session.send('흐름이 어떻게 되지');
  await t.mic.whole(1, '들리나');
  t.session.luna(true, 'gpt-6-luna');
  await settle();
  assert.deepEqual([t.view().on, t.log, t.said.length, t.kept.size], [false, [], 0, 0], 'only the model that was shown');
  t.at(3000);
  t.session.luna(true, model);
  await settle();
  assert.deepEqual([t.view().asking, t.view().on, t.view().luna?.on, t.view().mic, t.log], [undefined, true, true, 'on', ['start', 'open ' + model, 'listen']]);
  t.mic.heard(2, '켜기 전에 시작한 말', [], 1000);
  assert.match(t.view().say, /켜기 전에/);
  assert.equal(t.said.length, 0);
  await t.mic.whole(3, '이제 들려');
  assert.deepEqual([t.said[0].text, t.log.filter((one) => one.startsWith('open'))], ['이제 들려', ['open ' + model]]);
});

test('문장을 확정한 모델을 보이고, Apple이 대신한 말은 그렇게 밝힌다', async () => {
  const t = made(), nano = { name: 'northpole-nano-x', version: 1 };
  await t.on();
  t.mic.begin(1); t.mic.heard(1, '들려', undefined, undefined, { instead: true });
  assert.deepEqual([t.view().scribe, scribeName(t.view().scribe!)], [{ instead: true }, 'Apple 음성 인식(대체)']);
  t.mic.begin(2); t.mic.heard(2, '들려', undefined, undefined, { model: nano });
  assert.equal(scribeName(t.view().scribe!), 'Northpole Nano v1');
  t.mic.begin(3); t.mic.heard(3, '들려', undefined, undefined, { instead: true });
  assert.equal(scribeName(t.view().scribe!), 'Northpole Nano v1 · 이번 말은 Apple이 대신함');
});

test('한 번 동의한 브라우저에서는 다른 보드에서도 한 번에 켜지고, 모델이나 보내는 것이 바뀌면 다시 묻는다', async () => {
  const kept = new Map<string, string>(), first = made({ kept });
  await first.on();
  first.session.leave();
  const next = made({ kept, board: { id: 'other' } });
  assert.deepEqual([next.view().on, next.log], [false, []], 'never by itself');
  await next.session.start();
  await settle();
  assert.deepEqual([next.view().asking, next.view().luna?.on, next.log], [undefined, true, ['start', 'open ' + model, 'listen']]);
  next.space();
  next.session.listen();
  await next.mic.whole(1, '들려');
  assert.deepEqual([next.said.length, next.log.filter((one) => one.startsWith('open')).length], [1, 1], 'listening again needs no other step');
  const changed = made({ kept });
  changed.status({ talk: { ...talk, model: 'other' } });
  await changed.session.start();
  assert.deepEqual([changed.view().asking?.model, changed.log], ['other', []]);
  for (const [key, value] of [...kept]) kept.set(key, value.replace(/^\d+/, (scope) => String(+scope - 1)));
  const older = made({ kept });
  await older.session.start();
  assert.deepEqual([older.view().asking, older.log], [talk, []], 'less was agreed to');
});

test('동의를 거두면 기억이 지워져 다시 묻고, 다른 창에서 거둬도 다음 말부터 나가지 않는다', async () => {
  const t = made();
  await t.on();
  t.session.luna(false);
  await settle();
  assert.deepEqual([t.kept.size, t.view().on, t.view().mic], [0, false, 'off']);
  assert.match(t.view().say, /동의를 거두고/);
  await t.session.start();
  assert.deepEqual(t.view().asking, talk);
  t.session.leave();
  assert.equal(t.view().asking, undefined);
  await t.on();
  t.kept.clear();
  await t.mic.whole(1, '이 말은 안 돼');
  assert.deepEqual([t.said.length, t.view().on], [0, false]);
});

test('아무것도 기억하지 못하는 브라우저에서도 이번에는 켜지고, 거두면 다시 묻는다', () => {
  const none = keepConsent(() => { throw new Error('없음'); });
  assert.equal(none.given(model), false);
  none.give(model);
  assert.deepEqual([none.given(model), none.given('other')], [true, false]);
  none.drop();
  assert.equal(none.given(model), false);
});

test('다른 창에서 쓰는 중이면 동의한 뒤에도 그렇게 알리고, 이 창으로 옮길 때 다시 묻지 않는다', async () => {
  const overs: boolean[] = [], t = made({ api: { start: async (_: string, { takeOver }: { takeOver: boolean }) => { overs.push(takeOver); if (!takeOver) throw new SubmarineError('busy', '다른 창에서 서브마린을 쓰고 있습니다.', 409); return {}; } } });
  await t.on();
  assert.deepEqual([t.view().elsewhere, t.view().on, t.log], [true, false, []]);
  await t.session.start(true);
  await settle();
  assert.deepEqual([overs, t.view().on, t.view().luna?.on], [[false, true], true, true]);
});

test('서버가 대화를 닫았어도 이어서 말하면 다시 열어 그 말을 보내고, 받지 않겠다고 하면 끄고 다시 묻는다', async () => {
  let refuse = false;
  const t = made({ api: { talkOpen: async () => { t.log.push('open'); if (refuse) throw new SubmarineError('consent', '보내는 내용이나 대화 모델이 바뀌었습니다.'); return {}; } } });
  await t.on();
  await t.mic.whole(1, '하나');
  t.said[0].fail(new SubmarineError('consent', '대화가 닫혀 있습니다. 이어서 말하면 다시 엽니다.'));
  await settle();
  assert.deepEqual([t.view().on, t.view().mic, t.view().luna?.on, t.view().say], [true, 'on', false, '대화가 닫혀 있습니다. 이어서 말하면 다시 엽니다.']);
  await t.mic.whole(2, '둘');
  await t.pass();
  assert.deepEqual([t.said[1].text, t.view().luna?.on, t.log.filter((one) => one === 'open').length], ['둘', true, 2]);
  t.said[1].fail(new SubmarineError('consent', '대화가 닫혀 있습니다.'));
  await settle();
  refuse = true;
  await t.mic.whole(3, '셋');
  await t.pass();
  assert.deepEqual([t.said.length, t.view().on, t.kept.size, t.log.includes('stop')], [2, false, 0, true]);
  assert.match(t.view().say, /모델이 바뀌었습니다/);
});

test('글자가 없는 소리는 적지도 보내지도 않고, 듣는 중이라는 표시나 제안이나 답을 바꾸지 않는다', async () => {
  const t = made(), sound = () => { const { text, speaking } = t.session.sound.view(); return [text, speaking, t.view().speaking]; };
  await t.on();
  const before = JSON.stringify(t.view());
  t.mic.begin(1); t.mic.so(1, '.');
  assert.deepEqual(sound(), ['', false, false]);
  t.mic.end(1); t.mic.heard(1, '.');
  await settle();
  t.session.send(' … ');
  await t.mic.whole(2, '. ?');
  assert.deepEqual([t.said.length, JSON.stringify({ ...t.view(), fresh: true, scribe: undefined }) === JSON.stringify({ ...JSON.parse(before), scribe: undefined })], [0, true]);
  await t.mic.whole(3, '넣어 줘');
  await t.card('p1');
  t.said[0].on({ type: 'delta', text: '넣었어요.' });
  await t.mic.whole(4, '.');
  t.mic.begin(5); t.mic.so(5, '음'); t.mic.nothing(5);
  t.mic.begin(6); t.session.mute(true); t.session.mute(false);
  assert.deepEqual([t.view().proposal?.id, t.view().luna?.thinking, t.said.length, t.log.filter((one) => /interrupt|withdraw/.test(one))], ['p1', true, 1, []]);
  await t.done();
  assert.deepEqual([t.view().proposal?.id, t.lines()], ['p1', ['나: 넣어 줘', '너: 넣었어요.']]);
});

test('맞장구만 한 말은 물은 것도 카드도 없으면 보내지 않고, 물었으면 보낸다', async () => {
  const t = made();
  await t.on();
  for (const [i, text] of ['응', '네.', '음…', '어', '아', '네네', '어 어'].entries()) await t.mic.whole(i + 1, text);
  assert.deepEqual([t.said.length, t.lines(), t.session.sound.view().text], [0, [], '']);
  await t.mic.whole(20, '흐름 좀 봐 줘');
  t.said[0].on({ type: 'delta', text: '재고부터' });
  await t.mic.whole(21, '응');
  assert.equal(t.said.length, 1, 'an answer that goes on is not cut');
  t.said[0].on({ type: 'delta', text: ' 볼까요?' });
  await t.done();
  await t.mic.whole(22, '응');
  assert.equal(t.said[1].text, '응');
  await t.done();
  await t.mic.whole(23, '네');
  assert.equal(t.said.length, 2, 'that was answered already');
  t.session.send('네');
  await settle();
  assert.equal(t.said.length, 3, 'what is typed is meant');
  await t.done();
  await t.mic.whole(24, '네 알겠어요');
  assert.equal(t.said.length, 4);
});

test('답은 글자가 오는 대로 이어지고, 다시 연결되면 처음부터 쌓는다', async () => {
  const t = made();
  await t.on();
  await t.mic.whole(1, '흐름이 어떻게 돼');
  const [one] = t.said;
  assert.equal(t.view().luna?.thinking, true);
  assert.equal(t.view().lock, 'idle', 'thinking does not take the board');
  one.on({ type: 'heard' }); one.on({ type: 'delta', text: '재고를 ' });
  assert.deepEqual(t.lines(), ['나: 흐름이 어떻게 돼', '너: 재고를 ']);
  one.on({ type: 'heard', again: true });
  assert.deepEqual(t.lines(), ['나: 흐름이 어떻게 돼']);
  one.on({ type: 'delta', text: '확인하고 ' }); one.on({ type: 'point', nodes: ['c', 'gone'] }); one.on({ type: 'delta', text: '안내해요.' });
  assert.deepEqual([t.lines().at(-1), t.view().points], ['너: 확인하고 안내해요.', ['c']]);
  await t.done();
  assert.deepEqual([t.view().luna?.thinking, t.view().mic], [false, 'on']);
  await t.mic.whole(2, '그 다음은');
  t.said[1].on({ type: 'delta', text: '끝이에요.' });
  assert.equal(t.lines().length, 4, 'what was said before stays');
});

test('모델의 제안은 커서를 기다리지 않고 뜨고, 새 제안이 앞 제안을 바꾼다', async () => {
  const t = made();
  await t.on();
  await t.mic.whole(1, '넣어 줘');
  t.said[0].on({ type: 'heard' }); t.said[0].on({ type: 'working', nodes: ['c'] });
  assert.deepEqual([t.view().phase, t.view().aim, t.locks.at(-1)], ['working', 'c', 'working']);
  t.said[0].on({ type: 'proposal', request: {}, proposal: proposal('p1') });
  await settle();
  const before = t.view();
  assert.deepEqual([before.phase, before.proposal?.id, before.shown?.rev, t.locks.at(-1)], ['confirm', 'p1', 3, 'ask']);
  t.session.arrived(before.turn);
  await settle();
  assert.deepEqual(t.view(), before, 'a pointer that arrives later changes nothing');
  await t.done();
  const old = t.view().proposal!;
  await t.mic.whole(2, '아니 그거 말고 포장 뒤에');
  assert.equal(t.said[1].text, '아니 그거 말고 포장 뒤에', 'a correction goes to the model');
  assert.equal(t.view().proposal?.id, 'p1');
  await t.card('p2');
  await t.done();
  assert.equal(t.view().proposal?.id, 'p2');
  t.session.confirm(old);
  await settle();
  assert.ok(!t.log.some((one) => one.startsWith('confirm')), 'the button of the old card saves nothing');
});

test('말하는 중이거나 답을 기다리는 동안에는 저장되지 않고, 단추로도 말로도 한 번만 저장된다', async () => {
  const t = made(), confirms = () => t.log.filter((one) => one.startsWith('confirm')).length;
  await t.on();
  await t.mic.whole(1, '넣어 줘');
  await t.card('p1');
  t.session.confirm(t.view().proposal);
  await settle();
  assert.equal(confirms(), 0, 'the answer is not over');
  await t.done();
  t.mic.begin(2);
  t.session.confirm(t.view().proposal);
  await settle();
  assert.equal(confirms(), 0, 'someone is speaking');
  t.mic.so(2, '이름은');
  t.session.confirm(t.view().proposal);
  t.mic.nothing(2);
  await settle();
  assert.equal(confirms(), 1, 'it was no word after all');
  t.confirming().reject(new SubmarineError('busy', '말과 답이 끝난 뒤 확정해 주세요.', 409));
  await settle();
  await t.mic.whole(3, '확정해 줘');
  assert.deepEqual([confirms(), t.said.length, t.view().phase], [2, 1, 'saving'], 'the model is not asked');
  t.session.confirm(t.view().proposal); t.session.send('저장해');
  await settle();
  assert.equal(confirms(), 2, 'pressed and said, saved once');
  await t.mic.whole(4, '다음은');
  assert.equal(t.said.length, 1, 'words wait for the save');
  t.confirming().resolve(receipt);
  await t.pass();
  assert.deepEqual([t.said[1].text, t.view().phase, t.view().proposal], ['다음은', 'idle', undefined]);
});

test('저장 결과를 알리고, 보드가 따라올 때까지 그림을 남긴다', async () => {
  const t = made();
  await t.on();
  await t.mic.whole(1, '넣어 줘');
  await t.card('p1'); await t.done();
  t.session.confirm(t.view().proposal);
  await settle();
  t.confirming().resolve(receipt);
  await settle();
  assert.deepEqual([t.view().tone, t.view().say, t.view().shown?.rev, t.locks.at(-1)], ['done', '저장했습니다.', 3, 'idle']);
  t.board.rev = 4;
  t.session.changed();
  assert.equal(t.view().shown, undefined);
});

test('짧은 취소는 제안을 내리고, 맞장구와 뒷말이 있는 말은 모델에게 간다', async () => {
  const t = made();
  await t.on();
  await t.mic.whole(1, '넣어 줘');
  await t.card('p1'); await t.done();
  await t.mic.whole(2, '어 맞아 그거야');
  assert.equal(t.said.length, 2);
  await t.done();
  await t.mic.whole(3, '취소해 줘');
  assert.deepEqual([t.said.length, t.view().proposal, t.view().phase], [2, undefined, 'idle']);
  await settle();
  assert.ok(t.log.includes('withdraw p1'));
  await t.mic.whole(4, '취소해 줘');
  assert.equal(t.said.length, 3, 'without a card the model hears it');
  await t.card('p2');
  t.session.cancel(t.view().proposal!);
  await settle();
  assert.deepEqual([t.view().proposal, t.view().luna?.thinking, t.log.at(-1)], [undefined, false, 'interrupt'], 'an answer that goes on could bring it back');
});

test('답하는 중에 한 말은 순서대로 이어지고 앞 답을 버리지 않는다', async () => {
  const t = made();
  await t.on();
  await t.mic.whole(1, '포장하고 배송 사이에');
  await new Promise((done) => setTimeout(done, 3));
  await t.mic.whole(2, '사진 촬영 넣어 줘');
  assert.equal(t.said.length, 1, 'the first has not reached the model yet');
  t.said[0].on({ type: 'heard' }); t.said[0].on({ type: 'delta', text: '네, 듣고 있어요.' });
  await settle();
  assert.equal(t.said[1].text, '사진 촬영 넣어 줘');
  t.said[0].on({ type: 'done', continued: true }); t.said[0].done();
  t.said[1].on({ type: 'heard', joined: true }); t.said[1].on({ type: 'delta', text: '넣었어요.' });
  await settle();
  assert.deepEqual(t.lines(), ['나: 포장하고 배송 사이에', '나: 사진 촬영 넣어 줘', '너: 네, 듣고 있어요.', '너: 넣었어요.']);
  const [first, second, ...answers] = t.view().luna!.lines;
  assert.ok(second.at! > first.at!);
  assert.deepEqual(answers.map(({ since }) => since), [first.at, second.at], 'each answer knows when it was asked for');
  assert.equal(t.view().luna?.thinking, true);
  assert.ok(!t.log.includes('interrupt'));
});

test('새 말이 앞 답을 끊어도 한 말과 떠 있는 제안은 그대로 남고, 새 답은 제 줄에 온다', async () => {
  const t = made();
  await t.on();
  await t.mic.whole(1, '넣어 줘');
  t.said[0].on({ type: 'heard' }); t.said[0].on({ type: 'delta', text: '띄웠는데 ' });
  await t.card('p1', 0);
  await new Promise((done) => setTimeout(done, 3));
  await t.mic.whole(2, '이름도 봐 줘');
  t.said[0].on({ type: 'done', continued: true }); t.said[0].done();
  t.said[1].on({ type: 'heard' }); t.said[1].on({ type: 'delta', text: '이름도 볼게요.' });
  await t.done(1);
  assert.deepEqual(t.lines(), ['나: 넣어 줘', '너: 띄웠는데 ', '나: 이름도 봐 줘', '너: 이름도 볼게요.']);
  assert.deepEqual([t.view().proposal?.id, t.view().phase, t.view().luna?.thinking], ['p1', 'confirm', false]);
  assert.ok(!t.log.some((one) => /withdraw|interrupt/.test(one)));
});

test('말로 멈추면 마이크는 남고, 스페이스바는 마이크도 닫으며, 늦은 것은 쓰지 않는다', async () => {
  const t = made();
  await t.on();
  await t.mic.whole(1, '넣어 줘');
  t.said[0].on({ type: 'delta', text: '음' });
  await t.mic.whole(2, '멈춰');
  assert.deepEqual([t.log.includes('interrupt'), t.view().mic, t.view().luna?.thinking, t.said.length], [true, 'on', false, 1]);
  t.said[0].on({ type: 'delta', text: ' 늦은 말' });
  await t.card('late', 0);
  assert.deepEqual([t.view().proposal, t.lines().at(-1)], [undefined, '너: 음']);
  await t.mic.whole(3, '다시 넣어 줘');
  await t.card('p2');
  t.space();
  await settle();
  assert.deepEqual([t.view().phase, t.view().mic, t.view().proposal, t.log.filter((one) => one === 'interrupt').length], ['idle', 'off', undefined, 2]);
  t.mic.heard(3, '늦게 온 말');
  assert.equal(t.said.length, 2);
  t.session.listen();
  await t.mic.whole(4, '이어서 말할게');
  assert.equal(t.said.length, 3, 'the talk goes on');
});

test('저장하는 중에 멈추면 이미 저장됐는지 서버에 물어 알린다', async () => {
  for (const [interrupt, expected] of [[async () => ({ saved: [receipt] }), /이미 저장/], [async () => ({ saved: [] }), /저장되지 않았고/], [async () => { throw new SubmarineError('offline', ''); }, /확인하지 못했습니다/]] as const) {
    const t = made({ api: { interrupt } });
    await t.on();
    await t.mic.whole(1, '넣어 줘');
    await t.card('p1'); await t.done();
    t.session.confirm(t.view().proposal);
    await settle();
    t.space();
    t.confirming().reject(new SubmarineError('stale_epoch', ''));
    await settle();
    assert.match(t.view().say, expected);
    assert.equal(t.view().phase, 'idle');
  }
});

test('오류는 까닭을 보이고 대화는 이어진다. 세션이 없어졌을 때만 꺼진다', async () => {
  const t = made();
  await t.on();
  await t.mic.whole(1, '첫 말');
  t.said[0].on({ type: 'delta', text: '반쯤' });
  t.said[0].fail(new SubmarineError('model', '대화 모델의 답이 늦어 기다리지 않습니다. 다시 말해 주세요.'));
  await settle();
  assert.deepEqual([t.view().tone, t.view().on, t.view().luna?.on, t.view().mic], ['error', true, true, 'on']);
  assert.match(t.view().say, /다시 말해/);
  await t.mic.whole(2, '다시');
  assert.deepEqual([t.said[1].text, t.view().tone, t.lines().length], ['다시', 'plain', 3]);
  t.said[1].fail(new SubmarineError('consent', '다시 동의해 주세요.'));
  await settle();
  assert.deepEqual([t.view().on, t.view().luna?.on], [true, false]);
  t.session.luna(true, model);
  await t.mic.whole(3, '또');
  t.said[2].fail(new SubmarineError('stale_session', '다른 창에서 켰습니다.'));
  await settle();
  assert.deepEqual([t.view().on, t.view().say], [false, '다른 창에서 켰습니다.']);
});

test('일부러 짚은 곳과 커서가 놓여 있던 곳을 나눠, 그 무렵의 말과 함께 보낸다', async () => {
  const t = made();
  await t.on();
  const word = (text: string, from: number): VoiceWord => ({ text, from, to: from + 300 });
  t.session.point({ t: 1000, board: 'b', node: 'c', camera: 1 });
  t.at(2500);
  t.mic.heard(1, '이거 이름 바꿔 줘', [word('이거', 1100), word('이름', 1500), word('바꿔', 1800), word('줘', 2000)], 1000);
  await settle();
  assert.deepEqual(t.said[0].points, [{ how: 'rest', said: '이거 이름 바꿔 줘', nodes: ['c'] }]);
  t.said[0].on({ type: 'heard' });
  t.mic.heard(2, '그 다음에 하나 더', [word('그', 2100), word('다음에', 2300)], 2000);
  await settle();
  assert.deepEqual(t.said[1].points, [{ how: 'rest', said: '그 다음에', nodes: ['c'] }], 'what it means is for the model to say');
  t.said[1].on({ type: 'heard' });
  t.session.circle(['a'], 2600, 2900);
  t.at(3000);
  t.session.send('점검 하나 넣어 줘');
  await settle();
  assert.deepEqual(t.said[2].points, [{ how: 'sure', nodes: ['a'] }]);
  t.said[2].on({ type: 'heard' });
  t.session.shake('c', 3100, 3300);
  t.at(3400);
  t.session.send('여기');
  await settle();
  assert.deepEqual([t.said[3].points!.at(-1), t.view().say], [{ how: 'sure', nodes: ['c'] }, '생각하고 있습니다. 이어서 말해도 됩니다.'], 'a shake points too');
});

test('가리킨 곳은 순서대로 가고, 오래된 클릭은 약하게 보며, 너무 많으면 짚은 곳부터 남긴다', () => {
  const at = (kind: Pointing['kind'], node: string, from: number, to = from): Pointing => ({ kind, board: 'b', from, to, nodes: [node] });
  const words = ['여기랑', '저기', '사이에'].map((text, i) => ({ text, from: 5000 + i * 500, to: 5400 + i * 500 }));
  const points = (...pointing: Pointing[]) => pointsOf({ text: '여기랑 저기 사이에', board: 'b', from: 5000, to: 6400, words, pointing });
  assert.deepEqual(points(at('hover', 'c', 5450, 5950), at('hover', 'a', 4000, 5420)), [{ how: 'rest', said: '여기랑', nodes: ['a'] }, { how: 'rest', said: '저기', nodes: ['c'] }]);
  assert.deepEqual(points(at('hover', 'a', 4900, 5600), at('select', 'a', 5200)), [{ how: 'sure', said: '여기랑', nodes: ['a'] }], 'a click comes with a stay');
  assert.deepEqual(points(at('circle', 'a', 5500, 6000), at('hover', 'c', 5600, 5950)), [{ how: 'sure', said: '여기랑 저기 사이에', nodes: ['a'] }], 'drawing passes over others');
  assert.deepEqual(points(at('hover', 'a', 3000, 4000)), [{ how: 'rest', nodes: ['a'] }], 'before the words');
  assert.equal(points(at('select', 'a', 100, 6400))[0].how, 'rest', 'clicked long ago');
  assert.deepEqual(points({ ...at('hover', 'a', 5000, 5400), board: 'other' }), []);
  const many = points(at('select', 'x', 5100), ...Array.from({ length: 12 }, (_, i) => at('hover', 'n' + i, 5000 + i * 100, 5300 + i * 110)));
  assert.deepEqual([many.length, many.filter(({ how }) => how === 'sure').length, many.at(-1)!.nodes], [8, 1, ['n11']]);
});

test('손이 보드에 있으면 기다렸다 보이고, 그사이 보드가 바뀌면 제안을 내린다', async () => {
  let held = true;
  const t = made({ hand: { held: () => held, during: () => held } });
  await t.on();
  await t.mic.whole(1, '넣어 줘');
  await t.card('p1');
  assert.deepEqual([t.view().phase, t.view().lock], ['idle', 'idle'], 'the drag goes on');
  assert.match(t.view().say, /조작을 마치면/);
  held = false;
  await t.pass();
  assert.equal(t.view().proposal?.id, 'p1');
  await t.done();
  held = true;
  await t.mic.whole(2, '하나 더');
  await t.card('p2');
  t.board.rev = 4; held = false;
  await t.pass();
  assert.equal(t.view().proposal, undefined);
  assert.match(t.view().say, /보드가 바뀌어/);
});

test('고친 것이 저장되기를 기다렸다 보내고, 너무 늦으면 알린다', async () => {
  const t = made();
  await t.on();
  t.board.ready = false;
  await t.mic.whole(1, '안녕');
  await t.pass(3);
  assert.equal(t.said.length, 0);
  t.board.ready = true;
  await t.pass(3);
  assert.equal(t.said.length, 1);
  await t.done();
  t.board.ready = false;
  await t.mic.whole(2, '또');
  await t.pass(80);
  assert.match(t.view().say, /아직 저장하고 있습니다/);
  assert.equal(t.view().luna?.thinking, false);
});

test('되돌리기 단추는 모델 없이 카드로 뜨고 확정해야 저장된다', async () => {
  const t = made();
  await t.on();
  t.session.undo();
  await t.pass();
  assert.deepEqual([t.commands, t.view().proposal?.id, t.said.length], [[{ type: 'undo' }], 'u', 0]);
  assert.ok(!t.log.some((one) => one.startsWith('confirm')));
});

test('끄기, 동의 철회, 보드 이동, 모델 변경이 대화를 닫는다', async () => {
  const t = made();
  await t.on();
  await t.mic.whole(1, '안녕');
  t.session.luna(false);
  await settle();
  assert.deepEqual([t.view().luna, t.view().on, t.log.filter((one) => /interrupt|close|stop/.test(one))], [undefined, false, ['interrupt', 'close', 'stop']]);
  await t.mic.whole(2, '들려');
  assert.equal(t.said.length, 1);
  await t.on();
  t.status({ talk: { ...talk, model: 'other' } });
  await t.session.recheck();
  await settle();
  assert.deepEqual([t.view().on, t.log.filter((one) => one === 'close').length], [false, 2]);
  assert.match(t.view().say, /모델이 바뀌어/);
  t.status({ talk });
  await t.on();
  t.board.id = 'other';
  t.session.changed();
  assert.deepEqual([t.view().on, t.locks.at(-1), t.log.includes('stop')], [false, 'idle', true]);
  const left = made();
  await left.on();
  assert.equal(left.session.dispose(), true);
  assert.ok(left.log.includes('stop'));
});

// ---------------- 독립 검토에서 나온 것 ----------------
test('동의한 뒤의 가리킴만 보내고, 끄면 그때까지의 자취를 버린다', async () => {
  const t = made(), pointed = () => t.said.at(-1)!.points;
  await t.session.start();
  await settle();
  assert.deepEqual(t.view().asking, talk);
  t.session.select('a');
  t.session.circle(['a'], 1100, 1200);
  t.session.shake('a', 1250, 1300);
  t.session.point({ t: 1350, board: 'b', node: 'a', camera: 1 });
  t.at(1400);
  t.session.luna(true, model);
  await settle();
  t.session.circle(['a'], 1390, 1450);
  t.at(1500);
  t.session.send('어때');
  await settle();
  assert.deepEqual(pointed(), [], 'begun before it, too');
  await t.done();
  t.session.circle(['c'], 1600, 1700);
  t.session.select('c');
  t.session.luna(false);
  await settle();
  t.at(1800);
  await t.on();
  t.session.send('다시');
  await settle();
  assert.deepEqual(pointed(), []);
  await t.done();
  t.session.circle(['a'], 1900, 1950);
  t.at(2000);
  t.session.send('여기');
  await settle();
  assert.deepEqual(pointed(), [{ how: 'sure', nodes: ['a'] }]);
  t.said.at(-1)!.fail(new SubmarineError('consent', '다시 동의해 주세요.'));
  await settle();
  t.session.luna(true, model);
  await settle();
  t.session.send('또');
  await settle();
  assert.deepEqual(pointed(), []);
});

test('가리킨 무렵의 말은 전체 문장에서 숨길 값을 가린 뒤 자른다', () => {
  const at = (from: number, to: number): Pointing => ({ kind: 'circle', board: 'b', from, to, nodes: ['a'] });
  const said = (text: string, parts: string[], from = 1000, to = 1000 + parts.length * 1000) =>
    pointsOf({ text, board: 'b', from: 1000, to: 9000, words: parts.map((part, i) => ({ text: part, from: 1000 + i * 1000, to: 1900 + i * 1000 })), pointing: [at(from, to)] })[0].said;
  const long = '가'.repeat(29) + ' 010-1234-5678 로';
  assert.doesNotMatch(said(long, [long])!, /010|1234/);
  assert.ok(said(long, [long])!.length <= 40);
  // Only the middle of the number falls into the time of the circle.
  for (const parts of [['번호는', '010-1234', '-5678', '이야'], ['번호는', '010', '1234', '5678', '이야']]) {
    const text = '번호는 010-1234-5678 이야';
    assert.doesNotMatch(said(text, parts, 3400, 3500) ?? '', /\d/, parts.join('|'));
  }
  assert.doesNotMatch(said('비밀번호: 바나나 맞지', ['비밀번호:', '바나나', '맞지'], 2400, 2500) ?? '', /바나나/);
  assert.equal(said('여기 하나 넣어', ['여기', '하나', '넣어'], 2400, 2500), '하나');
});

test('서버가 아직 답하는 중이라고 하면 카드를 남기고 기다리라고 한다', async () => {
  const t = made();
  await t.on();
  await t.mic.whole(1, '넣어 줘');
  await t.card('p1'); await t.done();
  t.session.confirm(t.view().proposal);
  await settle();
  t.confirming().reject(new SubmarineError('busy', '말과 답이 끝난 뒤 확정해 주세요.', 409));
  await settle();
  assert.deepEqual([t.view().proposal?.id, t.view().phase, t.view().say], ['p1', 'confirm', '말과 답이 끝난 뒤 확정해 주세요.']);
  t.session.confirm(t.view().proposal);
  await settle();
  assert.equal(t.log.filter((one) => one.startsWith('confirm')).length, 2);
});

test('철회가 닿지 않으면 알리고, 닿을 때까지 다시 보낸다', async () => {
  let broken = true;
  const closed: unknown[] = [], t = made({ api: { talkClose: async (open: number) => { closed.push(open); if (broken) throw new SubmarineError(closed.length === 2 ? 'stale_epoch' : 'offline', '끊김'); } } });
  await t.on();
  t.session.luna(false);
  await settle();
  assert.deepEqual([t.view().tone, t.view().luna?.on], ['error', false]);
  assert.match(t.view().say, /서버에 닿지 않/);
  await t.pass(3);
  assert.ok(closed.length >= 3);
  broken = false;
  await t.pass(3);
  const { length } = closed;
  assert.match(t.view().say, /서브마린을 껐습니다/);
  assert.equal(t.view().on, false);
  await t.pass(5);
  assert.deepEqual([closed.length, new Set(closed).size], [length, 1], 'always the same talk');
});

test('늦게 온 열기 응답은 새로 켠 대화를 닫지 않는다', async () => {
  const opens: { open: number; done: () => void }[] = [], closes: number[] = [];
  const t = made({ api: { talkOpen: (_: string, open: number) => new Promise<void>((done) => opens.push({ open, done })), talkClose: async (open: number) => { closes.push(open); } } });
  await t.session.start();
  await settle();
  t.session.luna(true, model);
  await settle();
  t.session.luna(false);
  await settle();
  await t.on();
  opens[1].done();
  await settle();
  opens[0].done();
  await settle();
  assert.ok(opens[1].open > opens[0].open);
  assert.deepEqual(closes, [opens[0].open]);
  await t.mic.whole(1, '들려');
  assert.equal(t.said.length, 1);
});

test('옛 차례의 늦은 이벤트는 새 카드를 덮지 못한다', async () => {
  const t = made();
  await t.on();
  await t.mic.whole(1, '하나');
  t.said[0].on({ type: 'heard' });
  await t.mic.whole(2, '둘');
  t.said[1].on({ type: 'heard', joined: true });
  await t.card('new', 1);
  await t.card('old', 0);
  t.said[0].on({ type: 'withdrawn' }); t.said[0].on({ type: 'point', nodes: ['c'] });
  assert.deepEqual([t.view().proposal?.id, t.view().points], ['new', []]);
  await t.done(0); await t.done(1);
  t.session.luna(false);
  await settle();
  await t.on();
  await t.mic.whole(3, '셋');
  t.said[2].on({ type: 'heard', turn: 1 });
  t.said[2].on({ type: 'working', nodes: ['a'], turn: 1 }); t.said[2].on({ type: 'proposal', request: {}, proposal: proposal('again'), turn: 1 });
  await t.pass();
  assert.equal(t.view().proposal?.id, 'again', 'a new talk counts anew');
});

test('저장만 부탁하는 말은 모델 없이 바로 저장하고, 다른 뜻이 섞이면 떠 있던 카드와 함께 모델에게 보낸다', async () => {
  const t = made();
  await t.on();
  for (const [text, own] of [['그대로 저장해 줘', true], ['지금 확정해 줘', true], ['이대로 확정', true], ['이걸로 확정해 주세요.', true], ['네, 그대로 적용해 줘', true], ['그거 저장해 줘', true], ['확정하자', true], ['저장해', true], ['응', true], ['네네', true], ['좋아', true], ['그래, 그렇게 해', true], ['오케이', true], ['OK.', true],
    ['응 좋네 그걸로 가자', false], ['오케이 그리고 하나 더', false], ['고마워', false], ['좋아?', false], ['어', false], ['그대로', false], ['저장해 줄래?', true], ['확정 버튼 눌러 줘', true],
    ['확정하지 말고 보류해 줘', false], ['저장하고 포장 뒤에 하나 더 넣어 줘', false], ['저장했어?', false], ['저장 노드 넣어 줘', false], ['확정하면 어떻게 돼', false], ['그대로 저장하면 안 돼', false], ['재고 저장해 줘', false]] as const) {
    const asks = ['좋아?', '확정하지 말고 보류해 줘', '저장했어?', '확정하면 어떻게 돼', '그대로 저장하면 안 돼'].includes(text);
    t.session.send('카드');
    await settle();
    await t.card('p'); await t.done();
    const count = t.said.length;
    t.session.send(text);
    await settle();
    assert.deepEqual([t.said.length - count, t.view().phase], own ? [0, 'saving'] : [1, 'confirm'], text);
    if (own) t.confirming().resolve(receipt); else { assert.equal(t.said.at(-1)!.card, asks ? undefined : 'p', text); await t.done(); }
    await settle();
    if (own) assert.deepEqual([t.view().say, t.view().tone], ['저장했습니다.', 'done']);
    t.session.stop();
    await settle();
  }
});

const saves = (t: ReturnType<typeof made>) => t.log.filter((one) => one.startsWith('confirm'));

test('모델의 카드는 뜬 지 500 ms 뒤에 시작한 말로만 저장된다', async () => {
  for (const after of [0, READ - 1, READ]) for (const text of ['저장해', '네', '좋네 그걸로 가자']) {
    const t = made(), read = after >= READ;
    await t.on();
    await t.mic.whole(1, '넣어 줘');
    t.at(2000);
    await t.card('p1'); await t.done();
    t.at(2000 + after);
    await t.mic.whole(2, text);
    const mixed = text === '좋네 그걸로 가자';
    assert.deepEqual(saves(t), read && !mixed ? ['confirm p1'] : [], after + ' ' + text);
    if (mixed) assert.equal(t.said[1].card, read ? 'p1' : undefined);
    if (text === '저장해' && !read) assert.match(t.view().say, /방금 뜬 제안/);
  }
});

test('앞 카드를 보고 시작한 저장 말은 막 바뀐 카드를 저장하지 않는다', async () => {
  for (const startedAt of [2900, 3200]) {
    const t = await shown(), onOldCard = startedAt < 3000;
    await t.mic.whole(2, '아니 그거 말고 포장 뒤에');
    if (onOldCard) {
      t.at(startedAt);
      assert.equal(t.view().proposal?.id, 'p1');
      t.mic.begin(3); t.mic.so(3, '저장');
    }
    t.at(3000);
    await t.card('p2'); await t.done();
    if (onOldCard) {
      t.at(3300);
      t.mic.end(3);
      t.at(3000 + READ + 1);
      t.mic.heard(3, '저장해', [], startedAt, { endedAt: 3300 });
      await settle();
    } else {
      t.at(startedAt);
      await t.mic.whole(3, '저장해');
    }
    assert.deepEqual([saves(t), t.view().proposal?.id], [[], 'p2'], String(startedAt));
    assert.match(t.view().say, /방금 뜬 제안/);
    if (!onOldCard) t.at(3000 + READ);
    await t.mic.whole(4, '저장해');
    assert.deepEqual(saves(t), ['confirm p2']);
  }
});

test('막 뜬 모델 카드도 취소는 바로 된다', async () => {
  const t = made();
  await t.on();
  await t.mic.whole(1, '넣어 줘');
  t.at(2000);
  await t.card('p1'); await t.done();
  t.at(2100);
  await t.mic.whole(2, '취소해 줘');
  assert.deepEqual([t.view().proposal, t.log.includes('withdraw p1')], [undefined, true]);
});

test('되돌리기 카드는 지금처럼 커서가 도착한 뒤 뜨고 바로 저장할 수 있다', async () => {
  const t = made();
  await t.on();
  t.session.undo();
  await settle();
  assert.deepEqual([t.view().phase, t.view().proposal], ['working', undefined]);
  t.session.arrived(t.view().turn);
  await settle();
  assert.equal(t.view().proposal?.id, 'u');
  t.session.send('저장해');
  await settle();
  assert.deepEqual(saves(t), ['confirm u']);
});

test('마지막 답이 다른 것을 물었으면 맞장구는 그 물음의 답이고, 저장할지를 물었으면 저장이다', async () => {
  for (const [answer, text, own] of [['넣었어요. 이름도 바꿀까요?', '응', false], ['넣었어요. 이름도 바꿀까요', '네', false], ['넣었어요. 이름도 바꿀까요?', '저장해', true], ['넣었어요. 이대로 저장할까요?', '응', true], ['이름을 바꿀까요? 우선 넣었어요.', '응', false]] as const) {
    const t = made();
    await t.on();
    await t.mic.whole(1, '넣어 줘');
    await t.card('p1');
    t.said[0].on({ type: 'delta', text: answer });
    await t.done();
    await t.mic.whole(2, text);
    assert.deepEqual([saves(t).length, t.said.length], own ? [1, 1] : [0, 2], answer + ' / ' + text);
  }
});

test('답이 다른 것을 묻거나 하겠다고 했으면 맞장구와 명사뿐인 말은 모델에게 가고, 저장하라는 말은 그대로 저장한다', async () => {
  const begun = async (answer: string) => { const t = made(); await t.on(); await t.mic.whole(1, '넣어 줘'); await t.card('p1'); t.said[0].on({ type: 'delta', text: answer }); await t.done(); return t; };
  for (const [answer, text, own] of [
    ['넣었어요. 저장하기 전에 이름도 바꿀까요?', '응', false], ['넣었어요. 뒤에 확정 단계도 넣을까요?', '응', false], ['넣었어요. 이대로 두고 포장 노드만 지울까요?', '네', false], ['넣었어요. 그대로 둘까요, 아니면 이름을 바꿀까요?', '응', false],
    ['넣었어요. 이름도 바꿀까요? 말씀만 주세요.', '응', false], ['넣었어요. 원하시면 이름도 바꿔 드릴게요.', '응', false], ['새 노드 이름은 저장과 보관 중 무엇으로 할까요?', '저장', false], ['새 노드 이름은 확정과 승인 중 무엇으로 할까요?', '확정', false],
    ['이름도 바꿀까요? 이대로 저장할까요?', '응', false], ['이대로 저장하고 이름도 바꿀까요?', '네', false], ['저장할까요, 고칠까요?', '응', false], ['이름은 확정이 좋을까요', '네, 확정', false],
    ['넣었어요. 이대로 저장할까요?', '응', true], ['그대로 확정할까요?', '확정', true], ['이 제안대로 적용할까요', '네', true], ['넣었어요.', '응', true], ['말씀하신 대로 넣었어요.', '저장', true], ['바빠지니까 앞에 넣었어요.', '좋아', true],
    ['넣었어요. 이름도 바꿔 볼게요.', '응', false], ['넣었어요. 이름도 바꾸는 게 좋겠어요.', '응', false], ['넣었어요. 이름도 바꾸시겠어요.', '네', false], ['넣었어요. 이름은 어떤 게 좋으세요.', '응', false], ['넣었어요. 이름도 바꿀 수 있어요.', '좋아', false], ['넣었어요. 이름도 바꿀 수도 있습니다.', '응', false],
    ['저장할게요.', '응', true], ['저장했어요.', '응', true], ['이대로 저장하시겠어요?', '응', true], ['이대로 저장하시겠어요.', '네', true],
    ['이름도 바꿀까요?', '아니 그냥 저장해', true], ['이름도 바꿀까요?', '아니요 저장해 주세요', true], ['이름도 바꿀까요?', '아니야 이대로 저장해', true], ['이름도 바꿀까요?', '아뇨, 그대로 확정해 줘', true], ['넣었어요.', '아니 저장하자', true],
    ['이름도 바꿀까요?', '안 바꿔도 돼 저장해', false], ['넣었어요.', '별로 고칠 거 없어 저장해', false],
    ['이름도 바꿀까요?', '저장해', true], ['원하시면 이름도 바꿔 드릴게요.', '확정해 줘', true], ['이름도 바꿀까요?', '응 저장해 줘', true],
  ] as const) {
    const t = await begun(answer);
    await t.mic.whole(2, text);
    assert.deepEqual([saves(t).length, t.said.length, t.said[1]?.card], own ? [1, 1, undefined] : [0, 2, 'p1'], answer + ' / ' + text);
  }
});

test('카드가 없어도 답이 묻거나 하겠다고 했으면 맞장구를 모델에게 보낸다', async () => {
  for (const [answer, text, sent] of [['재고 확인이 빠졌어요. 원하시면 넣어 드릴게요.', '응', true], ['재고 확인을 넣을까요? 말씀만 주세요.', '네', true], ['1번과 2번 중에 골라 주세요.', '어', true], ['재고 확인을 넣으면 좋겠는데, 어때요.', '네', true],
    ['둘 중 어느 쪽인지 말씀해 주시겠어요.', '응', true], ['재고 확인도 넣을까요 :)', '네', true], ['재고부터 봐요.', '응', false], ['말씀하신 대로 했어요.', '네', false], ['재고부터 봐요.', 'OK', false], ['재고도 볼까요?', 'No', true]] as const) {
    const t = made();
    await t.on();
    await t.mic.whole(1, '봐 줘'); t.said[0].on({ type: 'delta', text: answer }); await t.done();
    await t.mic.whole(2, text);
    assert.equal(t.said.length, sent ? 2 : 1, answer + ' / ' + text);
  }
});

test('저장한 뒤 그만두라는 말은 저장을 되돌리지 않고, 취소라고 해야 되돌린다', async () => {
  for (const [text, back] of [['됐어', false], ['됐어요', false], ['아니 됐어', false], ['필요 없어', false], ['그냥 둬', false], ['그대로 둬', false], ['하지 마', false], ['그만둬', false], ['아니야', false], ['취소', true], ['취소해 줘', true], ['그거 취소해', true]] as const) {
    const t = await saved();
    await t.mic.whole(9, text);
    await t.pass();
    assert.deepEqual(saves(t), back ? ['confirm p1', 'confirm u'] : ['confirm p1'], text);
  }
});

test('되돌리기 카드가 뜨기 전에 거두면 되돌리지 않고, 다른 말을 하면 카드로 묻는다', async () => {
  for (const text of ['취소', '취소해 줘', '아니 됐어', '하지 마', '멈춰', '잠깐만', '아니', '되돌리지 마', '아니 잠깐 그거 말고']) for (const early of [true, false]) {
    const t = await saved();
    if (early) t.session.send('되돌려 줘'); else await t.mic.whole(10, '되돌려 줘');
    assert.equal(t.view().proposal, undefined);
    await t.mic.whole(11, text);
    await t.pass();
    if (t.said.length > 1) { t.said.at(-1)!.on({ type: 'delta', text: '네, 그대로 둘게요.' }); await t.done(); await t.pass(); }
    assert.deepEqual([saves(t), t.view().proposal, t.view().phase], [['confirm p1'], undefined, 'idle'], text);
  }
  for (const early of [true, false]) {
    const t = await saved();
    t.session.send('되돌려 줘');
    if (!early) await settle();
    t.session.send('이름은 뭐가 좋지');
    await t.pass(); t.said.at(-1)!.on({ type: 'heard' }); t.said.at(-1)!.on({ type: 'delta', text: '지금 이름이 좋아요.' }); await t.done(); await t.pass();
    assert.deepEqual([saves(t), t.view().proposal?.id, t.said.at(-1)!.text], [['confirm p1'], 'u', '이름은 뭐가 좋지']);
    t.session.send('저장해'); await settle();
    assert.deepEqual(saves(t), ['confirm p1', 'confirm u']);
  }
  // Begun before the card, finished after it.
  const t = await saved();
  t.mic.begin(10, 5000); t.mic.begin(11, 6500); t.mic.so(11, '아니 되돌리지 마');
  t.mic.heard(10, '되돌려 줘', undefined, 5000); await t.pass();
  assert.deepEqual(saves(t), ['confirm p1']);
  t.mic.heard(11, '아니 되돌리지 마', undefined, 6500);
  await t.pass(); t.said.at(-1)!.on({ type: 'delta', text: '네.' }); await t.done(); await t.pass();
  assert.deepEqual(saves(t), ['confirm p1']);
});

test('저장하라는 뜻일 수 없는 말과 답하는 중에 한 말에는 카드를 싣지 않는다', async () => {
  for (const text of ['이 노드 본문 읽어 줘', '아직 저장하지 마', '왜 이렇게 했어?', '아니 잠깐']) { const t = await shown(); await t.mic.whole(2, text); assert.equal(t.said[1].card, undefined, text); }
  for (const text of ['응 그걸로 하자', '좋네 그렇게 가자']) { const t = await shown(); await t.mic.whole(2, text); assert.equal(t.said[1].card, 'p1', text); }
  const t = await shown();
  await t.mic.whole(2, '이름이 뭐야'); t.said[1].on({ type: 'heard' });
  await t.mic.whole(3, '좋네 그걸로 가자');
  assert.deepEqual([t.said[2].text, t.said[2].card], ['좋네 그걸로 가자', undefined]);
});

test('승낙일 수 있는 말과 아닌 말을 가른다', () => {
  for (const text of ['응', '네', '어', '좋네', '응 그걸로 하자', '좋네 그렇게 가자', '어 맞아 그거야', '바로 그거지', '오케이 그대로 가', '그걸로 가요', '마음에 들어 저장해', '나쁘지 않네 그걸로 하자', '괜찮으니까 그걸로 해', '좋아 보여 그걸로 하자', '안내 노드 좋네 그걸로 하자',
    '여기까지 마무리하자', '그렇게 저장해 줄래?', '저장해 줄 수 있어?', '저장해도 돼', '뭐 좋아 그걸로 해', '읽어 봤는데 좋네 그걸로 가자', '취소 노드 좋네 그걸로 하자', '설명도 좋네 그대로 하자', 'okay',
    '아니 그냥 저장해', '아니요 저장해 주세요', '아니야, 그대로 저장해.', '아뇨 그대로 확정해 줘', '아니 됐고 저장해', '아니 저장해 줄래?', '음 아니 아니 그냥 저장해', '안 바꿔도 돼 저장해', '안 바꿔도 돼요 그대로 저장해 줘', '바꾸지 않아도 돼 적용해 줘', '고칠 거 없어 저장해', '별로 고칠 거 없어 저장해', '잘못된 거 없네 저장하자',
    '더 볼 거 없어 저장해', '문제없어 그대로 가자', '됐다 저장해', '나중에 바꾸고 일단 저장해', '이름은 나중에 바꿀게 우선 저장해 줘', '내일 고치고 지금은 저장해']) assert.equal(mayAgree(text), true, text);
  for (const text of ['이 노드 본문 읽어 줘', '아직 저장하지 마', '왜 이렇게 했어?', '왜 이렇게 했어', '아니 잠깐 그거 말고', '잠깐만', '기다려', '나중에 저장하자', '저장은 아직', '저장 안 해', '확정 안 해도 돼', '적용하지 말고', '보류해 줘', '싫어', '별로야', '글쎄', '그거 빼고 저장해',
    '제목이 뭐야', '이거 저장됐어', '저장한 거야', '저장할까', '설명해 줘', '설명해 줄래?', '다시 보여 줘', '한번 봐 줘', '요약해 줘', '뭐가 바뀌었는지 알려 줘', '이게 맞나', '취소해', '음', '흠 음', 'no', '못 하겠어', '좀 더 생각해 볼게',
    '저장하지 마', '아니 저장하지 마', '아니 저장 안 해', '저장해도 될까?', '아니 저장해도 될까', '아니 저장해?', '아니 안 저장해', '안 바꿔도 돼', '별로 고칠 거 없어', '아니 저장', '아니 그거 말고 저장해', '아니 잠깐 저장해', '이건 아니야 다른 걸로 적용해', '저장 안 해도 돼 이름만 적용해',
    '나중에 저장해', '나중에 바꾸고 저장해', '나중에 보고 저장해', '아직 저장해 달라고 안 했어', '저장은 나중에 하고 일단 적용해', '이따가 저장해', '있다가 저장해', '저장은 조금 있다가', '저장은 좀 있다 하자', '내일 저장해', '확정은 내일 하자', '더 보고 저장할게', '좀 더 보고 저장할게', '더 보고 저장해',
    '저장 금지', '저장하면 곤란해']) assert.equal(mayAgree(text), false, text);
});

test('모델의 확정은 가장 최근 말의 답에서 온 것만 받고, 그 뒤에 말이 시작됐으면 버린다', async () => {
  const t = await shown();
  await t.mic.whole(2, '응 좋네 그걸로 가자'); t.said[1].on({ type: 'heard' });
  await t.mic.whole(3, '아니 잠깐 아직 저장하지 마');
  t.said[1].on({ type: 'confirm', proposal_id: 'p1' }); t.said[1].on({ type: 'done', continued: true }); t.said[1].done(); await settle();
  t.said[2].on({ type: 'heard' }); t.said[2].on({ type: 'delta', text: '네, 저장하지 않을게요.' }); await t.done(2); await t.pass();
  assert.deepEqual([saves(t), t.view().proposal?.id], [[], 'p1']);
  const speaking = await shown();
  await speaking.mic.whole(2, '그걸로 가자');
  speaking.mic.begin(3); speaking.mic.so(3, '아 그런데');
  speaking.said[1].on({ type: 'confirm', proposal_id: 'p1' }); await speaking.done();
  assert.deepEqual(saves(speaking), []);
  speaking.mic.heard(3, '아 그런데 이름은 뭐가 좋지'); await speaking.pass();
  assert.deepEqual([saves(speaking), speaking.view().proposal?.id, speaking.said[2].text], [[], 'p1', '아 그런데 이름은 뭐가 좋지']);
  // A sound that is no word does not count.
  const noise = await shown();
  await noise.mic.whole(2, '그걸로 가자');
  noise.mic.begin(3); noise.said[1].on({ type: 'confirm', proposal_id: 'p1' }); await noise.done();
  noise.mic.nothing(3); await noise.pass();
  assert.deepEqual(saves(noise), ['confirm p1']);
  // Nor does a card go that these words were not said about.
  const other = await shown();
  await other.mic.whole(2, '본문 읽어 줘'); other.said[1].on({ type: 'confirm', proposal_id: 'p1' }); await other.done(); await other.pass();
  assert.deepEqual(saves(other), []);
});

test('모델의 확정이 왔을 때 나던 소리가 말이 아닌 것으로 끝나면 저장하고, 말이면 저장하지 않았다고 알린다', async () => {
  const begun = async (partial: string) => {
    const t = await shown();
    await t.mic.whole(2, '좋네 그걸로 가자'); t.said[1].on({ type: 'heard' });
    t.mic.begin(3); t.mic.so(3, partial);
    t.said[1].on({ type: 'confirm', proposal_id: 'p1' }); t.said[1].on({ type: 'delta', text: '저장할게요.' }); await t.done();
    assert.deepEqual(saves(t), [], 'not while it goes on');
    t.mic.end(3);
    return t;
  };
  for (const partial of ['감사합니다', '음']) for (const end of ['nothing', '.']) {
    const t = await begun(partial);
    if (end === 'nothing') t.mic.nothing(3); else t.mic.heard(3, end);
    await t.pass();
    assert.deepEqual([saves(t), t.said.length], [['confirm p1'], 2], partial + ' ' + end);
  }
  const words = await begun('그런데');
  words.mic.heard(3, '그런데 이름은 뭐가 좋지'); await settle();
  assert.deepEqual([saves(words), words.view().proposal?.id, words.said.length], [[], 'p1', 3]);
  assert.match(words.view().say, /아직 저장하지 않았습니다/);
  await words.done(); await words.pass();
  assert.deepEqual(saves(words), []);
  // Put off, even when nothing is made of it in the end.
  for (const partial of ['아직', '나중에']) {
    const t = await begun(partial);
    t.mic.nothing(3); await t.pass();
    assert.deepEqual([saves(t), t.view().proposal?.id], [[], 'p1'], partial);
    assert.match(t.view().say, /아직 저장하지 않았습니다/);
  }
});

test('저장하라는 말이 확정되기 전에 들린 미루는 말도 센다', async () => {
  for (const text of ['아직', '나중에', '잠깐']) {
    const t = await shown();
    t.mic.begin(2); t.mic.so(2, '저장해'); t.mic.end(2);
    t.mic.begin(3); t.mic.so(3, text); t.mic.end(3);
    t.mic.heard(2, '저장해'); await settle();
    t.mic.nothing(3); await t.pass();
    assert.deepEqual([saves(t), t.view().proposal?.id], [[], 'p1'], text);
  }
  // Also when the model says yes after it.
  const t = await shown();
  await t.mic.whole(2, '좋네 그걸로 가자'); t.said[1].on({ type: 'heard' });
  await t.mic.whole(3, '저장해');
  t.mic.begin(4); t.mic.so(4, '아직'); t.mic.end(4); t.mic.nothing(4);
  t.said[1].on({ type: 'confirm', proposal_id: 'p1' }); await t.done(); await t.pass();
  assert.deepEqual(saves(t), []);
});

test('저장을 기다리는 중에 잠깐이라고 하면, 그 말이 끝내 잡히지 않아도 저장하지 않는다', async () => {
  const t = await shown();
  await t.mic.whole(2, '이름이 뭐야'); t.said[1].on({ type: 'heard' });
  await t.mic.whole(3, '저장해');
  t.mic.begin(4); t.mic.so(4, '잠깐'); t.mic.end(4); t.mic.nothing(4);
  await t.done(); await t.pass();
  assert.deepEqual([saves(t), t.view().proposal?.id], [[], 'p1']);
});

test('Apple이 대신 확정한 말은 분명한 명령일 때만 저장하고, 맞장구면 ‘저장해’라고 말해 달라고 한다', async () => {
  const hear = async (text: string) => { const t = await shown(); t.mic.begin(2); t.mic.so(2, text); t.mic.end(2); t.mic.heard(2, text, undefined, undefined, { instead: true, by: 'draft' }); await settle(); return t; };
  for (const text of ['네', '응', '네네', '좋아', '확정']) { const t = await hear(text); assert.deepEqual([saves(t), t.said.length, t.view().proposal?.id, t.view().say], [[], 1, 'p1', '‘저장해’라고 말해 주세요.'], text); }
  for (const text of ['저장해', '확정해 줘', '응 저장해 줘']) assert.deepEqual(saves(await hear(text)), ['confirm p1'], text);
  const mixed = await hear('좋네 그걸로 가자');
  assert.deepEqual([mixed.said[1].text, mixed.said[1].card], ['좋네 그걸로 가자', undefined]);
});

test('여러 번 이어 말한 멈춤도 모델에 보내지 않고 멈춘다', async () => {
  for (const text of ['멈춰 멈춰', '그만 그만', '아니 멈춰', '스톱']) { const t = await shown(); await t.mic.whole(2, '이름이 뭐야'); await t.mic.whole(3, text); assert.deepEqual([t.said.length, t.view().luna?.thinking, t.view().say], [2, false, '멈췄습니다.'], text); }
});

test('답하는 중에 저장하라고 하면 끝난 뒤 그 카드를 저장하고, 카드가 바뀌거나 내려가면 저장하지 않고 알린다', async () => {
  const begun = async () => { const t = made(); await t.on(); await t.mic.whole(1, '넣어 줘'); await t.card('p1'); return t; };
  const t = await begun();
  await t.mic.whole(2, '저장해 줘');
  assert.deepEqual([saves(t), t.said.length, t.view().say], [[], 1, '답이 끝나면 저장합니다.']);
  await t.done();
  assert.deepEqual([saves(t), t.view().phase], [['confirm p1'], 'saving']);
  const swapped = await begun();
  await swapped.mic.whole(2, '저장해 줘');
  await swapped.card('p2', 0);
  await swapped.done();
  assert.deepEqual([saves(swapped), swapped.view().proposal?.id], [[], 'p2']);
  assert.match(swapped.view().say, /제안이 바뀌어 저장하지 않았습니다/);
  for (const [name, end] of [['stopped', (t: ReturnType<typeof made>) => t.mic.whole(3, '멈춰')], ['cancelled', (t: ReturnType<typeof made>) => t.mic.whole(3, '취소해 줘')], ['space', async (t: ReturnType<typeof made>) => t.space()],
    ['failed', async (t: ReturnType<typeof made>) => t.said[0].fail(new SubmarineError('model', '답을 받지 못했습니다.'))], ['wiped', async (t: ReturnType<typeof made>) => t.session.forgotten()], ['off', async (t: ReturnType<typeof made>) => t.session.leave()]] as const) {
    const one = await begun();
    await one.mic.whole(2, '저장해 줘');
    await end(one);
    one.said[0].done();
    await one.pass();
    assert.deepEqual([saves(one), one.view().proposal], [[], undefined], name);
  }
  // More was said: it may be "아니 잠깐".
  const more = await begun();
  await more.mic.whole(2, '저장해 줘');
  await more.mic.whole(3, '아니 하지 말고 이름부터 봐');
  assert.match(more.view().say, /아직 저장하지 않았습니다/);
  more.said[0].on({ type: 'heard' });
  await more.done(0);
  await settle();
  more.said[1].on({ type: 'delta', text: '이름은 좋아요.' });
  await more.done(1);
  assert.deepEqual([saves(more), more.view().proposal?.id, more.view().talk?.answer], [[], 'p1', '이름은 좋아요.']);
  // A "네" that came before the question it seems to answer goes to the model after all.
  const asked = await begun();
  await asked.mic.whole(2, '네');
  asked.said[0].on({ type: 'delta', text: '넣었어요. 이름도 바꿀까요?' });
  await asked.done();
  assert.deepEqual([saves(asked), asked.said[1]?.text], [[], '네']);
});

test('저장을 기다리다 카드가 내려가면 알리고, 다른 말이 오거나 말이 끊기면 나중의 소리로 저장되지 않는다', async () => {
  const waiting = async () => { const t = made(); await t.on(); await t.mic.whole(1, '넣어 줘'); await t.card('p1'); await t.mic.whole(2, '저장해 줘'); return t; };
  const lowered = await waiting();
  lowered.said[0].on({ type: 'withdrawn' });
  await lowered.done();
  assert.deepEqual([saves(lowered), lowered.view().proposal], [[], undefined]);
  assert.match(lowered.view().say, /제안이 내려가 저장하지 않았습니다/);
  // Not sent, as it began before Submarine was on. The person hears so, and what waited does not go on without them.
  const other = await waiting();
  other.mic.heard(3, '아니 그거 말고', [], 0);
  assert.match(other.view().say, /켜기 전에 하신 말/);
  await other.done();
  assert.deepEqual([saves(other), other.view().proposal?.id], [[], 'p1']);
  // Cut off in the middle, with words and without.
  for (const words of [true, false]) for (const cut of [(t: ReturnType<typeof made>) => t.session.mute(true), (t: ReturnType<typeof made>) => t.session.hush()]) {
    const t = await waiting();
    t.mic.begin(3);
    if (words) t.mic.so(3, '아니 잠깐');
    await t.done();
    assert.deepEqual(saves(t), [], 'a sound may still become a word');
    cut(t);
    await settle();
    assert.deepEqual([saves(t), t.view().proposal?.id], words ? [[], undefined] : [['confirm p1'], 'p1']);
  }
});

test('카드가 뜨기 전에 시작한 말은 그 카드를 저장하지 못한다', async () => {
  const t = made();
  await t.on();
  await t.mic.whole(1, '넣어 줘');
  t.at(2000);
  t.mic.begin(2, 1500); t.mic.so(2, '저장');
  await t.card('p1'); await t.done();
  t.mic.heard(2, '저장해 줘', [], 1500);
  await settle();
  assert.deepEqual([saves(t), t.said.length, t.view().proposal?.id], [[], 1, 'p1']);
  assert.match(t.view().say, /방금 뜬 제안/);
  t.mic.heard(3, '좋네 그걸로 하지', [], 1900);
  await settle();
  assert.deepEqual([t.said[1].text, t.said[1].card], ['좋네 그걸로 하지', undefined], 'the model may not save it either');
});

test('모델이 받아들인 확정은 답이 끝난 뒤, 그 카드가 아직 떠 있을 때만 저장한다', async () => {
  const t = await shown();
  await t.mic.whole(2, '응 좋네 그걸로 가자');
  assert.equal(t.said[1].card, 'p1');
  t.said[1].on({ type: 'confirm', proposal_id: 'p1' });
  t.said[1].on({ type: 'delta', text: '저장할게요.' });
  await settle();
  assert.deepEqual(saves(t), []);
  await t.done();
  assert.deepEqual(saves(t), ['confirm p1']);
  t.confirming().resolve(receipt);
  await settle();
  assert.equal(t.view().say, '저장했습니다.');
  for (const spoil of [
    (one: ReturnType<typeof made>) => one.said[1].on({ type: 'confirm', proposal_id: 'other' }),
    (one: ReturnType<typeof made>) => { one.said[1].on({ type: 'confirm', proposal_id: 'p1' }); one.said[1].on({ type: 'withdrawn' }); },
    (one: ReturnType<typeof made>) => { one.said[1].on({ type: 'confirm', proposal_id: 'p1' }); one.session.cancel(one.view().proposal!); },
    (one: ReturnType<typeof made>) => { one.said[1].on({ type: 'confirm', proposal_id: 'p1' }); one.board.rev = 4; one.session.changed(); },
  ]) {
    const one = await shown();
    await one.mic.whole(2, '그걸로 가자');
    spoil(one);
    one.said[1].on({ type: 'done' }); one.said[1].done();
    await one.pass();
    assert.deepEqual(saves(one), []);
  }
});

test('방금 저장한 것은 말로 바로 되돌리고, 살필 것이 있거나 다른 때 저장한 것이면 카드로 묻는다', async () => {
  const back = async (text: string, { warnings = [] as string[], last = 'p1', save = true } = {}) => {
    const t = await shown({ api: { propose: async () => ({ ...proposal('u', 4), warnings }) } });
    if (save) { t.session.send('저장해'); await settle(); t.confirming().resolve(receipt); await settle(); t.board.rev = 4; t.session.changed(); } else { t.session.send('취소'); await settle(); }
    t.status({ undo: { ...receipt, receipt_id: last } });
    t.session.send(text);
    await t.pass();
    return t;
  };
  for (const text of ['되돌려 줘', '방금 거 취소', '방금 거 취소해 줘', '취소']) {
    const t = await back(text);
    assert.deepEqual([saves(t), t.said.length], [['confirm p1', 'confirm u'], 1], text);
    t.confirming().resolve({ ...receipt, receipt_id: 'u', type: 'undo' });
    await settle();
    assert.deepEqual([t.view().say, t.view().tone], ['되돌렸습니다.', 'done']);
  }
  for (const given of [{ warnings: ['실행 전에 손볼 곳'] }, { last: 'older' }, { save: false }]) {
    const t = await back('되돌려 줘', given);
    assert.deepEqual([saves(t).includes('confirm u'), t.view().proposal?.id], [false, 'u'], JSON.stringify(given));
    assert.match(t.view().say, /바로 되돌리지 않았습니다/);
    t.session.send('저장해');
    await settle();
    assert.ok(saves(t).includes('confirm u'));
  }
  const none = made();
  await none.on();
  none.session.send('되돌려 줘');
  await settle();
  assert.deepEqual([none.view().say, none.said.length, none.commands], ['되돌릴 것이 없습니다.', 0, []]);
  // With a card up it is about the card, and during an answer about that.
  const card = await shown();
  card.session.send('방금 거 취소');
  await settle();
  assert.deepEqual([card.view().proposal, card.commands, card.log.includes('withdraw p1')], [undefined, [], true]);
  card.session.send('다시 봐 줘');
  await settle();
  card.session.send('방금 거 취소');
  await settle();
  assert.deepEqual([card.view().luna?.thinking, card.commands, card.log.at(-1)], [false, [], 'interrupt']);
});

test('서버가 대화를 닫은 뒤에도 말로 되돌리고, 그때 가리킨 것은 다시 여는 말과 함께 간다', async () => {
  let gone = false;
  const closed = async () => { gone = false; const t = await shown({ api: { propose: async () => proposal('u', 4), talkAlive: async () => { if (gone) throw new SubmarineError('consent', '대화가 닫혀 있습니다. 이어서 말하면 다시 엽니다.'); } } });
    t.session.send('저장해'); await settle(); t.confirming().resolve(receipt); await settle(); t.board.rev = 4; t.session.changed();
    t.status({ undo: receipt }); gone = true; await t.pass(3); gone = false; assert.equal(t.view().luna?.on, false); return t; };
  const back = await closed();
  back.session.send('되돌려 줘');
  await back.pass();
  assert.deepEqual([saves(back), back.view().on], [['confirm p1', 'confirm u'], true]);
  const again = await closed();
  again.at(2000);
  again.session.circle(['a'], 1900, 1950);
  again.session.send('여기는 뭐야');
  await settle();
  assert.deepEqual([again.said.at(-1)!.text, again.said.at(-1)!.points], ['여기는 뭐야', [{ how: 'sure', nodes: ['a'] }]]);
  const wiped = await closed();
  wiped.session.forgotten();
  assert.deepEqual(wiped.lines(), []);
  assert.match(wiped.view().say, /대화를 비웠습니다/);
});

test('켜져 있는 동안 살아 있다고 알리고, 서버가 닫았으면 바로 알린다', async () => {
  let gone = false;
  const beats: number[] = [], t = made({ api: { talkAlive: async (open: number) => { beats.push(open); if (gone) throw new SubmarineError('consent', '다시 동의해 주세요.'); } } });
  await t.on();
  await t.pass(3);
  assert.ok(beats.length >= 2);
  gone = true;
  await t.pass(3);
  assert.deepEqual([t.view().luna?.on, t.view().say, t.view().tone], [false, '다시 동의해 주세요.', 'error']);
  const { length } = beats;
  await t.pass(3);
  assert.equal(beats.length, length);
});

test('무렵의 말은 가린 글에 있는 것만 나가고, 자리를 맞출 수 없으면 빠진다', () => {
  const said = (text: string, parts: string[], from: number, to: number) => pointsOf({ text, board: 'b', from: 1000, to: 9000,
    words: parts.map((part, i) => ({ text: part, from: 1000 + i * 1000, to: 1900 + i * 1000 })), pointing: [{ kind: 'circle', board: 'b', from, to, nodes: ['a'] }] })[0].said;
  const url = 'https://example.invalid/보고서?invite=TEST_ONLY_VALUE 보기';
  assert.equal(said(url, ['https://example.invalid/', '보고서', '보기'], 2400, 3500), '보고서 보기');
  assert.equal(said(url, ['https://example.invalid/', '보고서?invite=TEST_ONLY_VALUE', '보기'], 2400, 3500), undefined);
  assert.equal(said('여기 하나 넣어', ['저기', '하나', '넣어'], 2400, 2500), undefined, 'written down another way');
});

test('옛 차례의 오류와 끊김은 새 카드를 지우지 못한다', async () => {
  for (const code of ['offline', 'model'] as const) {
    const t = made();
    await t.on();
    await t.mic.whole(1, '하나');
    t.said[0].on({ type: 'heard' });
    await t.mic.whole(2, '둘');
    t.said[1].on({ type: 'heard', joined: true });
    t.said[1].on({ type: 'working', nodes: ['a'] });
    t.said[0].fail(new SubmarineError(code, '옛 오류'));
    await settle();
    assert.equal(t.view().phase, 'working', 'nor what is being worked out');
    t.said[1].on({ type: 'proposal', request: {}, proposal: proposal('new') });
    await t.pass();
    await t.done(1);
    assert.deepEqual([t.view().proposal?.id, t.view().tone, t.view().say], ['new', 'plain', '미리보기 new']);
    await t.mic.whole(3, '셋');
    t.said[2].on({ type: 'heard' });
    t.said[2].fail(new SubmarineError(code, '지금 오류'));
    await settle();
    assert.deepEqual([t.view().tone, t.view().proposal, t.view().phase], ['error', undefined, 'idle'], 'the words of now count');
    assert.match(t.view().say, /제안을 내렸습니다.*지금 오류.*다시 말해 주세요/);
  }
  const t = made();
  await t.on();
  await t.mic.whole(1, '하나');
  t.said[0].on({ type: 'heard' });
  await t.mic.whole(2, '둘');
  t.said[1].on({ type: 'heard', joined: true });
  await t.card('new', 1);
  t.said[0].fail(new SubmarineError('offline', '옛 끊김'));
  await settle();
  assert.equal(t.view().proposal?.id, 'new');
  t.said[1].fail(new SubmarineError('stale_session', '꺼짐'));
  await settle();
  assert.equal(t.view().on, false, 'a session that is gone always counts');
});

const shown = async (change?: Parameters<typeof made>[0]) => { const t = made(change); await t.on(); await t.mic.whole(1, '넣어 줘'); await t.card('p1'); await t.done(); assert.equal(t.view().proposal?.id, 'p1'); return t; };
/** Saved just now, and nothing speaks against taking it back. */
const saved = async () => { const t = await shown({ api: { propose: async () => proposal('u', 4) } }); t.session.send('저장해'); await settle(); t.confirming().resolve(receipt); await settle(); t.board.rev = 4; t.session.changed(); t.status({ undo: receipt }); t.at(5000); return t; };
const withdrawn = (t: ReturnType<typeof made>) => t.log.filter((one) => one.startsWith('withdraw')).length;

test('새 말이 답으로 끝나지 못하면 떠 있던 제안을 내리고, 다시 말하면 된다고 알린다', async () => {
  for (const [code, message] of [['model', '45초 안에 답을 마치지 못해 멈췄습니다. 다시 말해 주세요.'], ['offline', '답을 받는 중에 연결이 끊겼습니다.']] as const) for (const heard of [true, false]) {
    const t = await shown(), old = t.view().proposal;
    await t.mic.whole(2, '아니 그거 말고 배송 뒤에');
    if (heard) t.said[1].on({ type: 'heard' });
    t.said[1].fail(new SubmarineError(code, message));
    await settle();
    assert.deepEqual([t.view().proposal, t.view().phase, t.view().tone, t.view().luna?.on, withdrawn(t)], [undefined, 'idle', 'error', true, 1]);
    assert.match(t.view().say, /제안을 내렸습니다/);
    assert.equal(t.view().say.match(/다시 말해 주세요/g)?.length, 1);
    t.session.confirm(old);
    await settle();
    assert.ok(!t.log.some((one) => one.startsWith('confirm')));
  }
  // It never got as far as the server.
  const t = await shown();
  t.board.ready = false;
  await t.mic.whole(2, '아니 그거 말고');
  await t.pass(80);
  assert.deepEqual([t.said.length, t.view().proposal, withdrawn(t)], [1, undefined, 1]);
});

test('말하는 도중 마이크가 꺼지면 제안을 내리고, 소리뿐이었으면 그대로 둔다', async () => {
  const ways: [string, (t: ReturnType<typeof made>) => void][] = [['숨김', (t) => t.session.hush()], ['음소거', (t) => t.session.mute(true)], ['끊김', (t) => t.show({ phase: 'off', notice: '마이크 연결이 끊겼습니다.' })],
    ['놓침', (t) => { t.mic.lose(); t.show({ notice: '방금 한 말을 놓쳤습니다. 다시 말해 주세요.' }); }]];
  for (const [name, cut] of ways) {
    const t = await shown();
    t.mic.begin(2);
    cut(t);
    await settle();
    assert.deepEqual([t.view().proposal?.id, withdrawn(t)], ['p1', 0], name + ': a sound');
    t.show({ phase: 'on', muted: false, notice: undefined });
    t.session.listen();
    const words = await shown();
    words.mic.begin(2); words.mic.so(2, '아니 그거 말고');
    cut(words);
    await settle();
    assert.deepEqual([words.view().proposal, words.view().phase, withdrawn(words)], [undefined, 'idle', 1], name);
    assert.match(words.view().say, /제안을 내렸습니다.*다시 말해 주세요/, name);
  }
  const t = await shown();
  t.mic.begin(2); t.mic.so(2, '음'); t.mic.nothing(2);
  await settle();
  t.mic.begin(3); t.mic.so(3, ' ');
  t.session.hush();
  await settle();
  assert.equal(t.view().proposal?.id, 'p1', 'no words after all');
});

test('내린 것을 서버에 알리지 못했으면 다음 말보다 먼저 다시 알린다', async () => {
  let broken = true;
  const sent: string[] = [], t = await shown({ api: { withdraw: async ({ proposal_id }: AgentProposal) => { sent.push(proposal_id); if (broken) throw new SubmarineError('offline', '끊김'); } } });
  await t.mic.whole(2, '아니 그거 말고');
  t.said[1].fail(new SubmarineError('offline', '끊김'));
  await settle();
  broken = false;
  await t.mic.whole(3, '다시');
  assert.deepEqual([sent, t.said.length], [['p1', 'p1'], 3]);
  await t.done();
  await t.mic.whole(4, '또');
  assert.equal(sent.length, 2);
});

test('확정하는 중에 서버가 대화를 닫아도 저장 결과를 알리고 풀린다', async () => {
  for (const [settled, expected, tone] of [
    [(t: ReturnType<typeof made>) => t.confirming().resolve(receipt), /^저장했습니다\. 그사이 대화가 닫혔습니다/, 'done'],
    [(t: ReturnType<typeof made>) => t.confirming().reject(new SubmarineError('stale_proposal', '바뀌었거나 취소한 미리보기입니다.')), /취소한 미리보기/, 'error'],
    [(t: ReturnType<typeof made>) => t.confirming().reject(new SubmarineError('offline', '끊김')), /저장됐는지 확인하지 못했습니다/, 'error'],
  ] as const) {
    let gone = false;
    const t = await shown({ api: { talkAlive: async () => { if (gone) throw new SubmarineError('consent', '다시 동의해 주세요.'); }, interrupt: async () => { throw new SubmarineError('offline', '끊김'); } } });
    t.session.confirm(t.view().proposal);
    await settle();
    gone = true;
    await t.pass(2);
    assert.deepEqual([t.view().luna?.on, t.view().phase], [false, 'saving']);
    settled(t);
    await settle();
    assert.deepEqual([t.view().phase, t.view().lock, t.view().proposal, t.view().tone], ['idle', 'idle', undefined, tone]);
    assert.match(t.view().say, expected);
    gone = false;
    t.session.send('다시 말할게');
    await settle();
    assert.equal(t.said.at(-1)!.text, '다시 말할게');
  }
});

test('카드가 뜬 채 보드가 바뀌면 옛 카드만 내리고 새 말은 이어 간다', async () => {
  const t = await shown();
  await t.mic.whole(2, '이름도 바꿔 줘');
  t.said[1].on({ type: 'heard' });
  t.board.rev = 4;
  t.session.changed();
  await settle();
  assert.deepEqual([t.view().proposal, t.view().luna?.thinking, withdrawn(t), t.log.includes('interrupt')], [undefined, true, 1, false]);
  assert.match(t.view().say, /보드가 바뀌어.*이어서 답합니다/);
  t.said[1].on({ type: 'delta', text: '바꿨어요.' });
  t.said[1].on({ type: 'working', nodes: ['a'] }); t.said[1].on({ type: 'proposal', request: {}, proposal: proposal('p2', 4) });
  await t.pass();
  await t.done();
  assert.deepEqual([t.view().proposal?.id, t.lines().at(-1), t.view().say], ['p2', '너: 바꿨어요.', '미리보기 p2']);
});

test('빈 답은 제안을 그대로 두고 다시 말해 달라고만 하며, 도구만 쓴 답에는 아무 안내도 없다', async () => {
  const t = await shown();
  await t.mic.whole(2, '글쎄');
  t.said[1].on({ type: 'heard' });
  t.said[1].on({ type: 'done', empty: true }); t.said[1].done();
  await settle();
  assert.deepEqual([t.view().proposal?.id, t.view().phase, t.view().tone, t.view().say, withdrawn(t)], ['p1', 'confirm', 'plain', '답이 비어 있습니다. 다시 말해 주세요.', 0]);
  await t.mic.whole(3, '그 노드 짚어 줘');
  t.said[2].on({ type: 'point', nodes: ['c'] });
  await t.done();
  assert.deepEqual([t.view().proposal?.id, t.view().say, t.view().points], ['p1', '미리보기 p1', ['c']]);
  t.session.confirm(t.view().proposal);
  await settle();
  assert.ok(t.log.includes('confirm p1'));
});

test('저장하는 중에 한 말로 새 카드가 뜨면 앞의 저장 안내는 남지 않는다', async () => {
  const t = await shown();
  t.session.confirm(t.view().proposal);
  await settle();
  await t.mic.whole(2, '하나 더 적어 줘');
  t.confirming().resolve(receipt);
  await t.pass();
  assert.match(t.view().say, /^저장했습니다/, 'until then it is told');
  await t.card('p2');
  await t.done();
  assert.deepEqual([t.view().proposal?.id, t.view().say, t.view().tone], ['p2', '미리보기 p2', 'plain']);
});

test('보드 전체를 정리하는 미리보기는 전체를, 일부를 정리하면 새 자리로 가는 노드를 함께 보인다', async () => {
  const nodes = ['a', 'c', 'g', 'in'].map((id) => normalizeNode({ id, kind: id === 'g' ? 'group' : 'draft', title: id, ...(id === 'g' && { collapsed: true }), ...(id === 'in' && { group: 'g' }) }));
  const moves = nodes.map(({ id }, i) => ({ op: 'node.update' as const, id, set: { x: 0, y: i && 40 } })), t = made({ board: { shown: { ...doc, nodes } } });
  await t.on();
  const show = async (more: Partial<AgentProposal>) => {
    t.session.send('정리해 줘');
    await t.pass();
    t.said.at(-1)!.on({ type: 'working', nodes: [] });
    t.said.at(-1)!.on({ type: 'proposal', request: {}, proposal: { ...proposal('p' + t.said.length), ops: moves, ...more } });
    await t.pass();
    await t.done();
    return t.view();
  };
  const whole = await show({ whole: true, targets: { nodes: [], edges: [] } });
  assert.deepEqual([whole.phase, whole.shown?.whole, whole.shown?.around, wholeView(whole)], ['confirm', true, undefined, true]);
  // What stays where it is and what is folded away need not be seen.
  const part = await show({ targets: { nodes: ['a'], edges: [] } });
  assert.deepEqual([part.shown?.around, wholeView(part)], [['a', 'c', 'g'], false]);
  const added = await show({ ops: [{ op: 'node.add', node: normalizeNode({ id: 'n', title: 'n' }) }, ...moves], targets: { nodes: ['n'], edges: [] } });
  assert.deepEqual(added.shown?.around, ['n']);
  const both = await show({ ops: [{ op: 'node.add', node: normalizeNode({ id: 'n', title: 'n' }) }, ...moves], targets: { nodes: ['n'], edges: [] }, steps: [{ type: 'add', summary: '' }, { type: 'arrange', summary: '' }] });
  assert.deepEqual(both.shown?.around, ['n', 'c', 'g']);
});

test('막대의 한 줄은 방금 한 답이고, 알릴 것이 생기면 그것이 먼저다', async () => {
  const t = made();
  await t.on();
  assert.equal(t.view().talk!.answer, undefined);
  t.session.send('흐름을 설명해 줘');
  await settle();
  assert.equal(t.view().talk!.answer, undefined, 'words of the user are no answer');
  t.said[0].on({ type: 'heard' });
  t.said[0].on({ type: 'delta', text: '재고를 ' });
  assert.equal(t.view().talk!.answer, '재고를');
  t.said[0].on({ type: 'delta', text: '확인합니다.' });
  await t.card('p1');
  await t.done();
  assert.equal(t.view().talk!.answer, '재고를 확인합니다.');
  assert.ok(t.view().luna!.lines.every(({ at }) => Math.abs(at! - Date.now()) < 5000), 'each line knows when it began');
  t.session.cancel({ turn: t.view().turn, id: 'p1' });
  assert.equal(t.view().talk!.answer, undefined);
  assert.match(t.view().say, /취소했습니다/);
});

// ---------------- 접힘 경계 ----------------
/** The board with a group, folded or not. */
const boxed = (collapsed: boolean, rev = 3) => ({ ...doc, flow: { ...doc.flow, rev }, nodes: [normalizeNode({ id: 'a', kind: 'draft', title: '재고 확인' }), normalizeNode({ id: 'c', kind: 'draft', title: '고객 안내' }), normalizeNode({ id: 'g', kind: 'group', title: '묶음', collapsed }), normalizeNode({ id: 'in', kind: 'draft', title: '속', group: 'g' })] });
const openBox = (more: Parameters<typeof made>[0] = {}) => made({ ...more, board: { stored: boxed(false), ...more.board } });
/** As this window shows it at once, and as the server has it a little later. */
const fold = (t: ReturnType<typeof made>, collapsed = true) => { t.board.stored = boxed(collapsed); t.board.ready = false; t.board.saving = true; t.session.changed(); };
const kept = (t: ReturnType<typeof made>, collapsed = true) => { t.board.rev += 1; t.board.stored = boxed(collapsed, t.board.rev); t.board.ready = true; t.board.saving = false; t.session.changed(); };

test('답하는 중에 접히면 답과 줄 선 말을 버리고 다시 보내지 않으며, 다음 말은 그대로 간다', async () => {
  const t = openBox();
  await t.on();
  await t.mic.whole(1, '묶음에 뭐가 있어');
  t.said[0].on({ type: 'heard' }); t.said[0].on({ type: 'delta', text: '속에는' });
  await t.mic.whole(2, '줄 선 말');
  await t.mic.whole(3, '더 줄 선 말');
  const sent = t.said.length;
  fold(t);
  assert.deepEqual([t.view().luna?.thinking, t.view().phase, t.view().luna?.on], [false, 'idle', true]);
  assert.match(t.view().say, /접힌 곳이 생겨 하던 답을 멈췄습니다.*다시 말해 주세요/);
  t.said[0].on({ type: 'delta', text: ' 늦은 글' });
  kept(t);
  for (const one of t.said) one.done();
  await t.pass();
  assert.equal(t.said.length, sent, 'nothing is asked again');
  assert.ok(!t.lines().some((line) => line.includes('늦은 글')));
  await t.mic.whole(4, '이제 뭐 하지');
  assert.deepEqual([t.said.at(-1)!.text, t.said.at(-1)!.rev, t.log.filter((one) => one.startsWith('open')).length], ['이제 뭐 하지', 4, 1], 'the same consent and the same talk');
});

test('답하는 중이 아닐 때 접히면 카드가 바로 내려가고 까닭을 말한다. 카드가 없으면 이어받지 않는다고만 한다', async () => {
  for (const mine of [true, false]) {
    const t = openBox();
    await t.on(); await t.mic.whole(1, '넣어 줘'); await t.card('p1'); await t.done();
    assert.equal(t.view().proposal?.id, 'p1');
    if (mine) fold(t); else kept(t);
    assert.deepEqual([t.view().proposal, t.view().phase, t.view().shown], [undefined, 'idle', undefined]);
    assert.match(t.view().say, /^접힌 곳이 생겨 떠 있던 제안을 내렸습니다/);
    if (mine) kept(t);
    assert.match(t.view().say, /^접힌 곳이 생겨 떠 있던 제안을 내렸습니다/, 'it is told once');
  }
  const t = openBox();
  await t.on(); await t.mic.whole(1, '안녕'); t.said[0].on({ type: 'delta', text: '네' }); await t.done();
  kept(t);
  assert.equal(t.view().say, '접힌 곳이 생겨 앞 대화는 이어받지 않습니다.');
  assert.equal(t.lines().length, 2, 'what was said stays on the screen');
  const off = openBox();
  await off.session.start(); await settle();
  const before = off.view().say;
  kept(off);
  assert.equal(off.view().say, before, 'no talk, nothing to tell');
});

test('가려진 것이 없는 편집, 펼치기, 빈 묶음 접기에는 대화가 끊기지 않는다', async () => {
  const t = openBox();
  await t.on(); await t.mic.whole(1, '묶음에 뭐가 있어');
  t.said[0].on({ type: 'heard' });
  const next = (stored: FlowDoc) => { t.board.stored = stored; t.board.rev += 1; t.session.changed(); assert.equal(t.view().luna?.thinking, true); };
  next({ ...boxed(false), nodes: boxed(false).nodes.filter(({ id }) => id !== 'c') });
  next({ ...boxed(false), nodes: boxed(false).nodes.map((node) => node.id === 'in' ? { ...node, group: undefined } : node) } as FlowDoc);
  next({ ...boxed(true), nodes: boxed(true).nodes.map((node) => node.id === 'in' ? { ...node, group: undefined } : node) } as FlowDoc);
  const shut = openBox({ board: { stored: boxed(true) } });
  await shut.on(); await shut.mic.whole(1, '뭐 하지');
  kept(shut, false);
  assert.equal(shut.view().luna?.thinking, true);
});

test('접기 전에 시작한 음성은 접은 뒤에 끝나도 보내지 않고, 글은 보내기를 누른 때를 본다', async () => {
  const t = openBox();
  await t.on();
  t.mic.begin(1); t.mic.so(1, '묶음 안에');
  kept(t);
  t.mic.heard(1, '묶음 안에 그거 말이야');
  await settle();
  assert.equal(t.said.length, 0);
  assert.equal(t.view().say, '말하는 사이 접힌 곳이 생겨 보내지 않았습니다. 다시 말해 주세요.');
  // Folded and unfolded again: it was folded all the same.
  t.mic.begin(2); kept(t, false); kept(t); kept(t, false); t.mic.heard(2, '다시 펼쳤어도');
  await settle();
  assert.equal(t.said.length, 0);
  t.mic.begin(3); kept(t);
  t.session.send('접은 뒤에 보낸 글');
  await settle();
  assert.deepEqual([t.said[0].text, t.said[0].rev], ['접은 뒤에 보낸 글', t.board.rev]);
});

test('음성은 시작할 때 알던 판본을, 내 편집을 저장하는 중에 시작했으면 저장된 뒤의 판본을 싣는다', async () => {
  const t = openBox();
  await t.on();
  t.mic.begin(1);
  t.board.rev = 7; t.session.changed();
  t.mic.heard(1, '판본 셋에서 시작');
  await settle();
  assert.equal(t.said[0].rev, 3, 'a fold that this window never saw is for the server to find');
  await t.done();
  fold(t);
  t.mic.begin(2); t.mic.heard(2, '접고 바로 한 말');
  await settle();
  assert.equal(t.said.length, 1, 'waits for the fold to be saved');
  kept(t);
  await t.pass();
  assert.deepEqual([t.said[1].text, t.said[1].rev], ['접고 바로 한 말', 8]);
});

test('접히면 그때까지 가리킨 자취를 버린다', async () => {
  const t = openBox();
  await t.on();
  t.at(1500); t.session.select('in');
  kept(t);
  t.at(1600);
  t.session.send('이거 어때');
  await settle();
  assert.deepEqual(t.said[0].points, []);
});

test('저장 중에 접히면 카드는 저장 결과를 따르고, 기다리던 말은 보내지 않았다고 알린다', async () => {
  for (const saved of [true, false]) {
    const t = openBox();
    await t.on(); await t.mic.whole(1, '넣어 줘'); await t.card('p1'); await t.done();
    t.session.confirm(t.view().proposal);
    await settle();
    await t.mic.whole(2, '기다리는 말');
    kept(t);
    assert.equal(t.view().phase, 'saving');
    if (saved) t.confirming().resolve(receipt); else t.confirming().reject(new SubmarineError('stale_proposal', '접힌 곳이 생겨 이 제안을 내렸습니다. 필요하면 다시 말해 주세요.'));
    await t.pass();
    assert.deepEqual([t.said.length, t.view().phase, t.view().proposal], [1, 'idle', undefined]);
    assert.match(t.view().say, saved ? /^저장했습니다\. 말하는 사이.*보내지 않았습니다/ : /^접힌 곳이 생겨 이 제안을 내렸습니다.*보내지 않았습니다/);
  }
});

test('저장한 것이 되돌리기라 다시 접혀도 저장했다는 말은 남는다', async () => {
  const t = openBox();
  await t.on(); await t.mic.whole(1, '앞의 것 물러 줘'); await t.card('p1'); await t.done();
  t.session.confirm(t.view().proposal);
  await settle();
  t.confirming().resolve(receipt);
  await settle();
  kept(t);
  assert.equal(t.view().say, '저장했습니다. 접힌 곳이 생겨 앞 대화는 이어받지 않습니다.');
});

test('앞 대화를 이어받지 않고 열리면 까닭을 한 줄로 보인다', async () => {
  const t = openBox({ api: { talkOpen: async () => ({ left: true }) } });
  await t.on();
  assert.match(t.view().say, /접힌 곳.*앞 대화는 이어받지 않습니다/);
  await t.mic.whole(1, '안녕');
  assert.doesNotMatch(t.view().say, /이어받지/);
});

test('접기 전에 시작한 소리는 시작했다는 알림이 접은 뒤에 닿아도 보내지 않고, 앞에 붙은 소리도 말의 시작으로 친다', async () => {
  const late = /말하는 사이 접힌 곳이 생겨 보내지 않았습니다/;
  for (const mine of [true, false]) {
    const t = openBox();
    await t.on();
    t.at(2000);
    if (mine) fold(t);
    kept(t);
    t.at(2200);
    // A quiet first sound may lie in what is kept from before the sound was noticed.
    for (const [id, began, from] of [[1, 1900, 1600], [2, 2010, 1710], [3, 2290, 1999]]) {
      t.mic.begin(id, began); t.mic.so(id, '묶음'); t.mic.heard(id, '묶음 안에 그거 말이야', [], from);
      await t.pass();
      assert.deepEqual([t.said.length, late.test(t.view().say)], [0, true], mine + ' ' + from);
    }
    t.mic.begin(4, 2310); t.mic.so(4, '이제'); t.mic.heard(4, '이제 뭐 하지', [], 2010);
    await t.pass();
    assert.deepEqual(t.said.map(({ text, rev }) => [text, rev]), [['이제 뭐 하지', 4]], 'mine ' + mine);
  }
});

test('시작 알림 없이 문장만 오거나 시작이 나중에 앞당겨져도 그 말이 시작된 때를 본다', async () => {
  for (const [begin, from, goes] of [[undefined, 1710, false], [undefined, 2010, true], [2310, 1999, false], [2310, 2010, true]] as const) {
    const t = openBox();
    await t.on();
    t.at(2000); kept(t); t.at(2400);
    if (begin) t.mic.begin(1, begin);
    t.mic.heard(1, '묶음 안에 그거 말이야', [], from);
    await t.pass();
    assert.equal(t.said.length, Number(goes), begin + ' ' + from);
  }
});

test('너무 오래전에 시작해 그때를 기억하지 못하는 말은 보내지 않고 그렇다고 한다', async () => {
  const t = openBox();
  await t.on();
  const next = (at: number) => { t.at(at); t.board.rev += 1; t.session.changed(); };
  next(2000); next(500_000); next(500_100);
  t.mic.begin(1, 1500); t.mic.heard(1, '언제 한 말이지', [], 1200);
  await t.pass();
  assert.equal(t.said.length, 0);
  assert.match(t.view().say, /언제 시작한 말인지.*보내지 않았습니다.*다시 말해 주세요/);
  t.mic.begin(2, 499_000); t.mic.heard(2, '방금 한 말', [], 498_700);
  await t.pass();
  assert.deepEqual([t.said[0]?.text, t.said[0]?.rev], ['방금 한 말', 4], 'nothing had changed for long, and that is known');
});

test('내 편집을 저장하는 중에 시작한 말은 그 저장 하나만 있었을 때 새 판본을 싣고, 다른 저장이 끼었으면 시작 때의 판본을 싣는다', async () => {
  const saving = async () => { const t = openBox(); await t.on(); t.board.ready = false; t.board.saving = true; t.board.stored = boxed(false); t.session.changed(); return t; };
  const saved = (t: ReturnType<typeof made>, rev: number, collapsed = false) => { t.board.rev = rev; t.board.stored = boxed(collapsed, rev); t.board.ready = true; t.board.saving = false; t.session.changed(); };
  for (const [rev, sent] of [[4, 4], [6, 3]]) {
    const t = await saving();
    t.mic.begin(1); t.mic.heard(1, '고치고 바로 한 말');
    saved(t, rev);
    await t.pass();
    assert.deepEqual(t.said.map((one) => one.rev), [sent], 'saved as ' + rev);
  }
  // The one saving that came is a fold of another window.
  const t = await saving();
  t.mic.begin(1); saved(t, 4, true); t.mic.heard(1, '묶음 안에 그거 말이야');
  await t.pass();
  assert.equal(t.said.length, 0);
});

test('제목 초안이 열려 있을 뿐 저장하는 것이 없을 때 시작한 말은, 다른 창의 저장 하나를 내 것으로 치지 않는다', async () => {
  const t = openBox();
  await t.on();
  t.board.ready = false; t.session.changed();
  t.mic.begin(1); t.mic.heard(1, '그거 말이야');
  t.board.rev = 4; t.board.stored = boxed(false, 4); t.board.ready = true; t.session.changed();
  await t.pass();
  assert.deepEqual(t.said.map(({ rev }) => rev), [3]);
});

test('접힌 노드의 글이 바뀐 저장도 접힌 것과 같이, 그 전에 한 말을 보내지 않는다', async () => {
  const t = openBox({ board: { stored: boxed(true) } });
  await t.on();
  t.mic.begin(1);
  const next = boxed(true, 4);
  t.board.rev = 4; t.board.stored = { ...next, nodes: next.nodes.map((node) => node.id === 'in' ? { ...node, body: '옮겨 온 글' } : node) }; t.session.changed();
  t.mic.heard(1, '아까 그 글 말이야');
  await t.pass();
  assert.equal(t.said.length, 0);
  assert.match(t.view().say, /접힌 곳/);
});

// ---------------- 대화 비우기 ----------------
test('제안이 떠 있을 때 오른쪽 칸의 대화 비우기를 누르면 제안이 내려가고, 까닭이 막대에 보이며, 확정할 것이 없다', async () => {
  const t = made();
  await t.on(); await t.mic.whole(1, '넣어 줘'); await t.card('p1'); await t.done();
  const one = (id: string, role: 'user' | 'assistant') => ({ id, flow_id: 'b', role, actor: 'x', body: id, intent: 'chat', questions: [], proposal: null, submarine: {}, agent: null, model: null, effort: null, status: 'done', error: null, created_at: '', updated_at: '' }) as unknown as AssistantMessage;
  let messages = [one('m1', 'user'), one('m2', 'assistant')], cleared = 0, press: (() => void) | undefined;
  const props = () => ({ api: { assistantClear: async () => { cleared += 1; } } as never, doc: { ...doc, flow: { ...doc.flow, id: 'wiping' } }, messages, human: true, preview: null, setPreview() {}, pendingEdits: false, submarine: besideOf(t.view(), t.session),
    // As the window does with what it hears.
    update(next: AssistantMessage[]) { const before = messages; messages = next; if (wipedOut(before, messages)) t.session.forgotten(); } });
  const find = (at: ReactNode): void => {
    if (Array.isArray(at)) return at.forEach(find);
    if (!isValidElement<{ children?: ReactNode; onClick?: () => void; disabled?: boolean }>(at)) return;
    if (at.props.children === '대화 비우기' && !at.props.disabled) press = at.props.onClick;
    find(at.props.children);
  };
  const Probe = () => { const drawn = Assistant(props()); find(drawn); return drawn; };
  const bar = () => renderToStaticMarkup(createElement(SubmarineBar, { view: t.view(), sound: t.session.sound, act: {} as never, aside: true, openAside() {} }));
  assert.ok(bar().includes('확정'));
  renderToStaticMarkup(createElement(Probe));
  press!();
  await settle();
  assert.deepEqual([cleared, messages, t.view().proposal, t.view().phase, t.lines()], [1, [], undefined, 'idle', []]);
  assert.ok(t.log.includes('interrupt'), 'the server takes it down as well');
  assert.ok(bar().includes('대화를 비워 떠 있던 제안을 내렸습니다') && !bar().includes('확정'), bar());
});

test('대화를 비우면 화면의 줄과 카드가 사라지고, 같은 동의로 다음 말이 간다', async () => {
  const t = made();
  await t.on(); await t.mic.whole(1, '넣어 줘'); t.said[0].on({ type: 'delta', text: '넣었어요.' }); await t.card('p1'); await t.done();
  t.session.forgotten();
  assert.deepEqual([t.lines(), t.view().proposal, t.view().phase, t.view().shown, t.view().talk!.answer, t.view().luna?.on], [[], undefined, 'idle', undefined, undefined, true]);
  assert.match(t.view().say, /^대화를 비워 떠 있던 제안을 내렸습니다/);
  await settle();
  await t.mic.whole(2, '이제 뭐 하지');
  await t.pass();
  assert.deepEqual([t.said.at(-1)!.text, t.lines(), t.log.filter((one) => one.startsWith('open')).length], ['이제 뭐 하지', ['나: 이제 뭐 하지'], 1]);
  await t.done();
  t.session.forgotten();
  assert.equal(t.view().say, '대화를 비웠습니다. 다음 말부터 새로 답합니다.');
  // Nothing to tell where no talk is on.
  const off = made();
  await off.session.start(); await settle();
  const { say } = off.view();
  off.session.forgotten();
  assert.equal(off.view().say, say);
});

test('답하는 중에 비우면 답과 줄 선 말을 멈추고, 늦게 온 글은 다시 보이지 않는다', async () => {
  for (const told of [true, false]) {
    const t = made();
    await t.on(); await t.mic.whole(1, '흐름이 어떻게 돼');
    t.said[0].on({ type: 'heard' }); t.said[0].on({ type: 'delta', text: '재고를' });
    await t.mic.whole(2, '줄 선 말'); await t.mic.whole(3, '더 줄 선 말');
    const sent = t.said.length;
    // The server may say so first.
    if (told) { for (const one of t.said) one.fail(new SubmarineError('conflict', '대화를 비워 답을 멈췄습니다. 다시 말해 주세요.')); await Promise.resolve(); }
    t.session.forgotten();
    t.said[0].on({ type: 'delta', text: ' 늦은 글' });
    await t.pass();
    assert.deepEqual([t.said.length, t.lines(), t.view().luna?.thinking, t.view().luna?.on], [sent, [], false, true], 'told ' + told);
    assert.match(t.view().say, /대화를 비워 답을 멈췄습니다.*다시 말해 주세요/);
  }
});

test('저장하는 중에 비워도 저장 결과는 알린다', async () => {
  const t = made({ api: { interrupt: async () => ({ saved: [receipt] }) } });
  await t.on(); await t.mic.whole(1, '넣어 줘'); await t.card('p1'); await t.done();
  t.session.confirm(t.view().proposal);
  await settle();
  t.session.forgotten();
  await t.pass();
  assert.deepEqual([t.view().phase, t.lines()], ['idle', []]);
  assert.match(t.view().say, /이미 저장됐습니다\. 메모 추가/);
});


test('localized controls preserve the consent and proposal-binding checks', async () => {
  const t = made({ inputLocale: () => 'zh-Hant' });
  await t.session.start();
  t.session.send('新增一個名為「取消訂單」的節點');
  assert.deepEqual([t.commands.length, t.said.length], [0, 0]);
  await t.on();
  t.session.send('新增一個名為「取消訂單」的節點');
  await t.pass();
  assert.deepEqual(t.commands, [{ type: 'add', kind: 'draft', title: '取消訂單' }]);
  assert.equal(t.view().phase, 'confirm');
  await t.mic.whole(1, '取消訂單');
  assert.equal(t.view().phase, 'confirm', 'the title does not withdraw the card');
  assert.equal(t.said[0].card, undefined, 'ordinary words cannot give the model approval authority');
  await t.done();
  await t.mic.whole(2, '儲存這個提案？');
  assert.equal(t.said[1].card, undefined);
  await t.done();
  assert.ok(!t.log.includes('confirm u'));
  await t.mic.whole(3, '儲存這個提案');
  assert.equal(t.log.filter(line => line === 'confirm u').length, 1);
});

for (const [locale, edit, cancel, route] of [
  ['ko', '입고 절차를 정리해 줘', '취소해 줘', 'model'],
  ['en', 'How should I organize intake?', 'Cancel the proposal', 'model'],
  ['en', 'Add a node called “Packing”', 'Cancel the proposal', 'local'],
] as const) {
  test('an immediate spoken cancellation withdraws its late ' + locale + ' ' + route + ' proposal', async () => {
    const t = made({ inputLocale: () => locale });
    await t.on();
    t.at(1200);
    t.mic.begin(1);
    t.at(1800);
    t.mic.begin(2);
    t.mic.so(2, cancel);
    t.at(2000);
    t.mic.heard(1, edit, [], 1200, { endedAt: 1650 });
    await t.pass();
    if (route === 'model') { await t.card('p1'); await t.done(); }
    assert.equal(t.view().phase, 'confirm');
    const id = t.view().proposal!.id;

    t.at(2900);
    t.mic.heard(2, cancel, [], 1800, { endedAt: 2100 });
    await t.pass();
    assert.equal(t.view().phase, 'idle');
    assert.deepEqual(t.log.filter(line => /^(withdraw|interrupt|confirm)\b/.test(line)), ['withdraw ' + id]);
  });
}

test('a late cancellation cannot withdraw a newer spoken request when its start notification is delayed', async () => {
  const t = made({ inputLocale: () => 'en' });
  await t.on();
  t.session.send('How should I organize intake?');
  await t.pass();
  await t.done();
  t.at(2100);
  t.mic.begin(2);
  t.at(2600);
  t.mic.heard(2, 'Add a node called “Packing”', [], 2100, { endedAt: 2500 });
  await t.pass();
  assert.equal(t.view().proposal?.id, 'u');

  t.at(3000);
  t.mic.begin(1, 1800);
  t.mic.heard(1, 'Cancel', [], 1750, { endedAt: 2050 });
  await t.pass();
  assert.equal(t.view().proposal?.id, 'u');
  assert.deepEqual(t.log.filter(line => /^(withdraw|interrupt|confirm)\b/.test(line)), []);
});

test('a cancellation clears only the old answer and preserves the next utterance', async () => {
  const t = made({ inputLocale: () => 'fr' });
  await t.on();
  await t.mic.whole(1, 'Comment organiser la réception ?');
  assert.equal(t.said.length, 1);
  t.mic.begin(2);
  t.mic.so(2, 'Annule');
  t.mic.begin(3);
  t.mic.so(3, 'Une autre question');
  t.mic.heard(2, 'Annule');
  t.mic.heard(3, 'Une autre question');
  await t.pass();
  assert.equal(t.log.filter(line => line === 'interrupt').length, 1);
  assert.deepEqual(t.said.map(({ text }) => text), ['Comment organiser la réception ?', 'Une autre question']);
  assert.equal(t.view().mic, 'on');
});

test('a speech change replaces recognition and ignores late audio without closing the conversation', async () => {
  let locale: ReturnType<NonNullable<TalkParts['inputLocale']>> = 'es';
  const t = made({ inputLocale: () => locale });
  await t.on();
  t.mic.begin(1);
  t.mic.so(1, 'Confirma');
  t.session.languageChanged(false);
  assert.equal(t.view().mic, 'on');
  t.at(4000);
  locale = 'ja';
  t.session.languageChanged(true);
  t.mic.heard(1, 'Confirma', [], 1000);
  await t.pass();
  assert.deepEqual([t.view().on, t.view().mic, t.said.length], [true, 'on', 0]);
  assert.equal(t.log.filter(line => line === 'stop').length, 0);
  assert.deepEqual(t.log.filter(line => line === 'deaf' || line === 'listen'), ['listen', 'deaf', 'listen']);
  t.mic.heard(2, '接続して', [], 2000);
  await t.pass();
  assert.deepEqual([t.view().on, t.said.length], [true, 0], 'no late result after restarting the microphone');
});


test('an English typed edit and Japanese speech use their respective grammars', async () => {
  const t = made({ inputLocale: () => 'ja', textLocale: () => 'en' });
  await t.on();
  t.session.send('Add a node named “Packing”');
  await t.pass();
  assert.deepEqual(t.commands, [{ type: 'add', kind: 'draft', title: 'Packing' }]);
  await t.mic.whole(1, 'この提案をキャンセルして');
  assert.ok(t.log.includes('withdraw u'));
  assert.equal(t.said.length, 0);
});

test('a punctuation-delimited cancellation does not discard or forward the next clause with the old request', async () => {
  const t = made({ inputLocale: () => 'en' });
  await t.on();
  await t.mic.whole(1, 'What does the old request mean?');
  await t.mic.whole(2, 'Cancel. What is the next step?');
  await t.pass();
  assert.deepEqual(t.said.map(({ text }) => text), ['What does the old request mean?', 'What is the next step?']);
});


const splitConnections = [
  ['en-US', 'Connect this to', 'that', 'this', 'that'],
  ['ja-JP', 'ここから', 'そこへつないで', 'ここから', 'そこへ'],
  ['zh-CN', '把这里连接到', '那里', '这里', '那里'],
  ['zh-TW', '把這裡連接到', '那裡', '這裡', '那裡'],
  ['zh-HK', '由呢度連去', '嗰度', '呢度', '嗰度'],
  ['es-ES', 'Conecta este nodo con', 'ese nodo', 'este nodo', 'ese nodo'],
  ['fr-FR', 'Relie celui-ci à', 'celui-là', 'celui-ci', 'celui-là'],
] as const satisfies readonly [SpeechLocale, string, string, string, string][];

for (const [locale, lead, tail, source, target] of splitConnections) {
  test(locale + ' holds an unfinished connection and uses timed gestures from both finals', async () => {
    const t = made({ inputLocale: () => speechLanguage(locale) });
    await t.on();
    t.mic.begin(1);
    t.session.circle(['a'], 1250, 1500);
    t.mic.heard(1, lead, [{ text: source, from: 1290, to: 1430 }]);
    assert.deepEqual([t.said.length, t.commands.length], [0, 0]);
    t.at(2150);
    t.mic.begin(2);
    t.session.circle(['c'], 2290, 2530);
    t.mic.heard(2, tail, [{ text: target, from: 2340, to: 2490 }]);
    await t.pass();
    assert.deepEqual(t.commands, [{ type: 'connect', source: 'a', target: 'c' }]);
    assert.equal(t.said.length, 0);
    assert.equal(t.view().phase, 'confirm');
  });
}

test('a cancel in the next final is a control, even when Cancel is a node name', async () => {
  const t = made({ inputLocale: () => 'en', board: { nodes: [
    { id: 'a', title: 'Intake', kind: 'draft' }, { id: 'b', title: 'Cancel', kind: 'draft' },
  ] } });
  await t.on();
  await t.mic.whole(1, 'Connect Intake to');
  t.at(2150);
  await t.mic.whole(2, 'Cancel');
  await t.pass();
  assert.deepEqual(t.commands, []);
  assert.equal(t.said.length, 0);
  assert.equal(t.view().say, '취소할 제안이 없습니다.');
});

test('a language event follows the exact voice region and redraws display-only changes', async () => {
  const oldApp = getAppLocale(), oldSpeech = getSpeechChoice();
  const host = new EventTarget();
  const changed = () => host.dispatchEvent(new CustomEvent('anthill-language', { detail: { locale: getAppLocale(), speech: getSpeechLocale() } }));
  setAppLocale('ko');
  setSpeechLocale('ko-KR');
  const t = made({ inputLocale: () => speechLanguage(getSpeechLocale()), textLocale: getAppLocale });
  const unwatch = watchSubmarineLanguage(host, t.session.languageChanged);
  try {
    await t.on();
    assert.equal(t.view().say, '편하게 말해 보세요. 가리키면서 말해도 됩니다.');
    setAppLocale('en');
    changed();
    assert.equal(t.view().mic, 'on');
    assert.equal(t.view().say, 'Speak naturally. You can also point as you speak.');
    t.session.send('Add a node named “Intake”');
    await t.pass();
    await t.mic.whole(1, '취소해');
    assert.ok(t.log.includes('withdraw u'));
    assert.equal(t.view().say, 'Proposal canceled. The board is unchanged.');
    t.session.send('Add a node named “Packing”');
    await t.pass();
    await t.mic.whole(2, '저장해');
    assert.equal(t.log.filter(line => line === 'confirm u').length, 1);
    t.confirming().resolve(receipt);
    await settle();
    assert.equal(t.view().say, 'Saved.');
    t.mic.begin(3);
    t.mic.so(3, '저장해');
    t.at(5000);
    setSpeechLocale('zh-TW');
    changed();
    t.mic.heard(3, '저장해', [], 1000);
    assert.deepEqual([t.view().on, t.view().mic, t.said.length], [true, 'on', 0]);
    assert.match(t.view().micNotice ?? '', /speech input language changed/);
    assert.equal(t.view().say, 'Saved.', 'the microphone notice does not replace the last receipt');
    const listening = () => t.log.filter(line => line === 'listen').length;
    const beforeHongKong = listening();
    setSpeechLocale('zh-HK');
    changed();
    assert.equal(listening(), beforeHongKong + 1, 'Taiwan and Hong Kong require different speech sessions');
    assert.equal(t.log.filter(line => line === 'stop').length, 0);
  } finally {
    unwatch();
    setAppLocale(oldApp);
    setSpeechLocale(oldSpeech);
  }
});

test('ko keeps the 1.7.0 pointing window and captions for spoken connections', () => {
  const board = { id: 'b', nodes: [normalizeNode({ id: 'a', title: '접수' }), normalizeNode({ id: 'b', title: '포장' })] };
  const click = (id: string, at: number): Pointing => ({ kind: 'select', board: board.id, from: at, to: at, nodes: [id] });
  const word = (text: string, from: number, to: number) => ({ text, from, to });
  const words = [word('여기서', 300, 500), word('저기로', 1000, 1200), word('이어', 1250, 1350), word('줘', 1360, 1450)];
  const said: Utterance = { locale: 'ko', text: '여기서 저기로 이어 줘', board: board.id, from: 0, to: 1600, words, pointing: [] };
  const subjects = (utterance: Utterance) => {
    const intent = parseIntent(utterance.text, utterance.locale);
    assert.equal(intent.kind, 'connect');
    return findAll([intent.from, intent.to], utterance, board, {});
  };
  for (const [from, to, captions] of [
    [400, 1100, ['여기서', '저기로 이어 줘']],
    [50, 750, ['여기서', '여기서 저기로']],
    [700, 1400, ['여기서', '저기로 이어 줘']],
    [-1500, -700, [undefined, undefined]],
  ] as const) {
    const input = { ...said, pointing: [click('a', from), click('b', to)] };
    assert.deepEqual(subjects(input), [{ id: 'a' }, { id: 'b' }], String(from));
    assert.deepEqual(pointsOf(input).map(({ said }) => said), captions, String(from));
  }
  const estimated = { ...said, words: words.map(word => ({ ...word, about: true as const })), pointing: [click('a', 400), click('b', 1100)] };
  assert.deepEqual(subjects(estimated), [{ id: 'a' }, { id: 'b' }]);
  assert.deepEqual(pointsOf(estimated).map(({ said }) => said), ['여기서', '저기로 이어 줘']);

  const named = { ...said, text: '이거 포장에 연결해 줘', words: [
    word('이거', 300, 450), word('포장에', 500, 800), word('연결해', 850, 1100), word('줘', 1110, 1200),
  ], pointing: [click('a', -1500)] };
  assert.deepEqual(subjects(named), [{ id: 'a' }, { id: 'b' }]);
  assert.deepEqual(subjects({ ...named, to: 0, words: undefined }), [{ id: 'a' }, { id: 'b' }]);
});
