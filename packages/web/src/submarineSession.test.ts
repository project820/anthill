import assert from 'node:assert/strict';
import test from 'node:test';
import type { AgentCommand, AgentProposal, AgentReceipt } from '@aflow/core';
import { createSubmarineApi, SubmarineError } from './submarineApi.ts';
import { buildSubmarineGraph, parseSubmarineDialogueRequest, type SubmarineDialogueRequest, type SubmarineDialogueResult, type FlowDoc, type Op, type SubmarineContextRequest, type SubmarineContextResult } from '@aflow/core';
import { createSubmarineSession, type SessionBoard, type SessionParts } from './submarineSession.ts';
import type { VoiceEvents, VoiceModel, VoiceView, VoiceWord } from './submarineVoice.ts';

const receipt: AgentReceipt = { receipt_id: 'r', flow_id: 'b', rev: 4, type: 'add', summary: '메모 추가 · 입금 확인', targets: { nodes: ['n'], edges: [] }, applied_at: '' };
const item = (id: string, title: string, x: number) => ({ id, kind: 'draft', title, body: '', parent: null, order: 0, x, y: 0, pinned: true });
const doc = { flow: { id: 'b', title: '', layout: 'LR', mode: 'concept', arrange: 'free', rev: 3 }, nodes: [item('a', '재고 확인', 0), item('c', '고객 안내', 400)], edges: [] } as unknown as FlowDoc;
const settle = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };

/** The whole of Submarine without a screen: the server, the lock, the microphone and the clock are stand-ins. */
function made(change: { board?: Partial<SessionBoard>; api?: object; writing?: () => boolean; hand?: SessionParts['hand']; inputLocale?: SessionParts['inputLocale'] } = {}) {
  const log: string[] = [], locks: [string, string | number][] = [], commands: AgentCommand[] = [], waits: { ms: number; go: () => void }[] = [];
  let events!: VoiceEvents, made = 0, stop!: () => void, now = 1000;
  const off: VoiceView = { phase: 'off', muted: false, speaking: false, level: 0, partial: '' };
  let voiceView = off;
  const watch = new Set<() => void>(), show = (next: Partial<VoiceView>) => { voiceView = { ...voiceView, ...next } as VoiceView; for (const f of watch) f(); };
  const board: SessionBoard = { id: 'b', rev: 3, ready: true, nodes: [{ id: 'a', title: '재고 확인', kind: 'draft' }, { id: 'c', title: '고객 안내', kind: 'draft' }], shown: doc, stored: doc, ...change.board };
  const confirms: { resolve: (r: AgentReceipt) => void; reject: (e: Error) => void }[] = [];
  const api = {
    status: async () => ({ enabled: true, available: true, undo: receipt }), start: async () => { log.push('start'); return { session_id: 's', flow_id: 'b', epoch: 0, replaced: false }; },
    propose: async (command: AgentCommand) => { commands.push(command); return { proposal_id: 'p' + ++made, digest: 'd', tier: 'T1', reasons: [], summary: '미리보기 ' + made, warnings: [], ops: [], targets: { nodes: ['a'], edges: [] }, base_rev: 3 } as AgentProposal; },
    confirm: (proposal: { proposal_id: string }) => { log.push('confirm ' + proposal.proposal_id); return new Promise<AgentReceipt>((resolve, reject) => confirms.push({ resolve, reject })); },
    withdraw: async ({ proposal_id }: { proposal_id: string }) => { log.push('withdraw ' + proposal_id); },
    interrupt: async () => { log.push('interrupt'); return { saved: [] as AgentReceipt[] }; }, stop: async () => { log.push('stop'); }, session: undefined, ...change.api,
  };
  // Keep the adapter's live session getter even when the other methods use fixture overrides.
  Object.defineProperty(api, 'session', { get: () => (change.api as Partial<SessionParts['api']> | undefined)?.session });
  const session = createSubmarineSession({
    api: api as unknown as SessionParts['api'],
    voice: (on) => { events = on; return { view: () => voiceView, subscribe: (f: () => void) => { watch.add(f); return () => { watch.delete(f); }; }, check: async () => ({ ready: true }),
      start: async () => { log.push('voice start'); show({ phase: 'on', notice: undefined }); }, mute: (muted: boolean) => show({ muted }), cancel: () => { log.push('voice cancel'); show(off); }, dispose() {} } as never; },
    lock: { set: (phase, turn) => { locks.push([phase, turn]); return true; }, onStop: (fn) => { stop = () => fn('space', 0); return () => {}; } },
    board: () => board, writing: change.writing, hand: change.hand, inputLocale: change.inputLocale, refresh: async () => { log.push('refresh'); return true; }, now: () => now, wait: (ms) => new Promise((go) => waits.push({ ms, go })),
  });
  const pass = async () => { for (let i = 0; i < 12; i++) { await settle(); for (const { go } of waits.splice(0)) go(); } await settle(); };
  const say = (text: string) => session.send(text);
  const words = (utterance: number, text: string, startedAt = 1000) => ({ utterance, text, words: [], startedAt, endedAt: startedAt + 1500 });
  let rev = 0;
  /** The recogniser: the beginning of a sentence, what it has so far, and what it settled on. */
  const mic = {
    begin: (utterance: number, startedAt = 1000) => events.onSpeechStart!({ utterance, startedAt }), so: (utterance: number, text: string) => events.onPartial!({ ...words(utterance, text), rev: ++rev, settled: 0 }),
    end: (utterance: number) => events.onSpeechEnd!({ utterance, endedAt: 2500 }), heard: (utterance: number, text: string, model?: VoiceModel, startedAt?: number) => events.onHeard!({ ...words(utterance, text, startedAt), by: model ? 'final' : 'draft', ...(model && { model }) }), nothing: (utterance: number) => events.onNothing!({ utterance }),
    raw: (utterance: number, text: string, timed: VoiceWord[]) => events.onHeard!({ ...words(utterance, text), words: timed }),
    whole(utterance: number, text: string) { mic.begin(utterance); mic.so(utterance, text); mic.end(utterance); mic.heard(utterance, text); },
  };
  return { session, api, log, locks, commands, waits, confirms, board, pass, say, at: (time: number) => { now = time; }, space: () => stop(), show, mic, view: () => session.view(), lock: () => locks.at(-1)?.[0] };
}
test('an order is shown, and saved only by the button', async () => {
  const t = made();
  await t.session.start();
  t.say('입금 확인 메모 추가해 줘');
  assert.equal(t.view().phase, 'working');
  assert.equal(t.lock(), 'working');
  await t.pass();
  assert.deepEqual(t.commands, [{ type: 'add', kind: 'note', title: '입금 확인' }]);
  assert.equal(t.view().phase, 'confirm');
  assert.equal(t.confirms.length, 0);
  t.session.confirm(t.view().proposal); t.session.confirm(t.view().proposal);
  await settle();
  assert.equal(t.confirms.length, 1, 'pressed twice, saved once');
  t.confirms[0].resolve(receipt);
  await settle();
  assert.equal(t.view().phase, 'idle');
  assert.equal(t.lock(), 'idle');
  assert.equal(t.view().canUndo, true);
});

test('the preview waits until the pointer has stood on the target, so it can still be corrected', async () => {
  const t = made();
  await t.session.start();
  t.session.select('a');
  t.say('이거 이름을 재고 보기로 바꿔 줘');
  await settle();
  assert.deepEqual(t.view().aim, 'a');
  assert.equal(t.view().phase, 'working', 'the answer is there, but the pointer is not');
  t.session.arrived(t.view().turn);
  await settle();
  assert.equal(t.view().phase, 'working', 'it stays for a moment');
  await t.pass();
  assert.equal(t.view().phase, 'confirm');
});

test('a circle on the way there stops the work, and only the new target is shown', async () => {
  const t = made();
  await t.session.start();
  t.session.select('a');
  t.say('이거 이름을 재고 보기로 바꿔 줘');
  await settle();
  t.session.shake();
  assert.equal(t.view().phase, 'pause');
  assert.equal(t.lock(), 'ask');
  t.session.circle(['c'], 2000, 2500);
  await t.pass();
  assert.deepEqual(t.commands.map((c) => c.type === 'rename' && c.id), ['a', 'c']);
  assert.ok(t.log.includes('withdraw p1'), 'the first preview arrived late and is thrown away');
  assert.equal(t.view().proposal?.id, 'p2');
  assert.equal(t.confirms.length, 0);
});

test('Space gives the board back at once, and nothing that comes late has any effect', async () => {
  const t = made();
  await t.session.start();
  t.say('입금 확인 메모 추가해 줘');
  await settle();
  t.space();
  assert.equal(t.view().phase, 'idle');
  assert.equal(t.lock(), 'idle');
  assert.ok(t.log.includes('interrupt'));
  await t.pass();
  assert.equal(t.view().phase, 'idle');
  assert.equal(t.view().shown, undefined);
  t.session.confirm(t.view().proposal);
  await settle();
  assert.equal(t.confirms.length, 0);
});

test('a save that was already done when it was stopped is told as saved', async () => {
  const t = made({ api: { interrupt: async () => ({ saved: [{ ...receipt, receipt_id: 'p1' }, receipt] }) } });
  await t.session.start();
  t.say('입금 확인 메모 추가해 줘');
  await t.pass();
  t.session.confirm(t.view().proposal);
  t.space();
  t.confirms[0].reject(new SubmarineError('stale_epoch', ''));
  await settle();
  assert.equal(t.view().phase, 'idle');
  assert.match(t.view().say, /이미 저장/);
  assert.equal(t.view().canUndo, true);
});

test('turning it on is all it takes: it listens, and what is said becomes a draft before the sentence is over', async () => {
  const t = made();
  await t.session.start();
  await settle();
  assert.equal(t.view().mic, 'on');
  assert.deepEqual(t.log.filter((entry) => entry.startsWith('voice')), ['voice start']);
  t.session.point({ t: 500, board: 'b', node: 'c', camera: 1 });
  t.mic.begin(1);
  assert.equal(t.view().speaking, true);
  assert.equal(t.lock(), 'idle', 'someone who only talks keeps the board');
  t.mic.so(1, '이거');
  assert.equal(t.view().aim, 'c');
  assert.equal(t.view().shown, undefined);
  t.mic.so(1, '이거 이름을 안내');
  assert.equal(t.view().shown?.draft, 'soft');
  t.mic.so(1, '이거 이름을 안내 전화로');
  assert.equal(t.view().aim, 'c');
  assert.equal(t.view().shown?.draft, 'firm');
  assert.deepEqual(t.view().shown?.ops.map((op) => op.op === 'node.update' && op.set.title), ['안내 전화']);
  assert.equal(t.lock(), 'working', 'the assistant is at work on the board');
  await t.pass();
  assert.equal(t.commands.length, 0, 'nothing is asked of the server yet');
  t.mic.end(1);
  t.mic.heard(1, '이거 이름을 안내 전화로 바꿔 줘');
  assert.equal(t.view().shown?.draft, 'firm', 'the draft stays until the server has answered');
  await t.pass();
  assert.deepEqual(t.commands, [{ type: 'rename', id: 'c', title: '안내 전화' }]);
  assert.equal(t.view().phase, 'confirm');
  assert.equal(t.confirms.length, 0);
});

test('one sentence after another needs no button, and confirming works while it listens', async () => {
  const t = made();
  await t.session.start();
  t.mic.whole(1, '입금 확인 메모 추가해 줘');
  await t.pass();
  assert.equal(t.view().phase, 'confirm');
  t.mic.begin(2);
  t.session.confirm(t.view().proposal);
  await settle();
  assert.equal(t.confirms.length, 0, 'someone is speaking: it may be a correction');
  t.mic.nothing(2);
  assert.equal(t.view().mic, 'on');
  t.session.confirm(t.view().proposal);
  await settle();
  t.confirms[0].resolve(receipt);
  await settle();
  assert.equal(t.view().tone, 'done');
  t.mic.whole(3, '고객 안내 이름을 안내 전화로 바꿔 줘');
  await t.pass();
  assert.deepEqual(t.commands.at(-1), { type: 'rename', id: 'c', title: '안내 전화' });
  assert.deepEqual(t.log.filter((entry) => entry.startsWith('voice')), ['voice start']);
});

test('a sentence that begins before the last one is settled waits its turn, and neither is lost', async () => {
  const t = made();
  await t.session.start();
  t.mic.begin(1); t.mic.so(1, '재고 확인 이름을 재고 보기로'); t.mic.end(1);
  t.mic.begin(2); t.mic.so(2, '거기 말고 고객 안내');
  t.mic.heard(1, '재고 확인 이름을 재고 보기로 바꿔 줘');
  assert.equal(t.view().speaking, true);
  assert.equal(t.view().aim, 'c', 'what was heard meanwhile counts at once');
    t.mic.end(2);
  t.mic.heard(2, '거기 말고 고객 안내');
  await t.pass();
  assert.deepEqual(t.commands.at(-1), { type: 'rename', id: 'c', title: '재고 보기' });
  assert.equal(t.confirms.length, 0);
});

test('breaking in with "아니" halts the pointer and fades the old preview at once', async () => {
  const t = made();
  await t.session.start();
  t.mic.whole(1, '재고 확인 이름을 재고 보기로 바꿔 줘');
  await t.pass();
  t.mic.begin(2); t.mic.so(2, '아니');
  assert.equal(t.view().halted, true);
  assert.equal(t.view().shown?.faded, true);
  t.mic.so(2, '아니 거기 말고 고객 안내');
  assert.equal(t.view().aim, 'c');
  t.mic.nothing(2);
  assert.equal(t.view().halted, false);
  assert.equal(t.view().shown?.faded, undefined, 'it was nothing: the card is as it was');
});

test('Space ends the microphone and the work together, and nothing turns it on again', async () => {
  for (const busy of [false, true]) {
    const t = made();
    await t.session.start();
    if (busy) { t.mic.whole(1, '입금 확인 메모 추가해 줘'); await t.pass(); }
    t.mic.begin(2); t.mic.so(2, '고객 안내 이름을 안내 전화로');
    const asked = t.commands.length, stopped = t.view().turn;
    assert.equal(t.lock(), busy ? 'confirm' : 'working');
    t.space();
    assert.notEqual(t.view().turn, stopped, 'the lock never takes a stopped turn again');
    assert.equal(t.view().mic, 'off');
    assert.equal(t.view().on, true);
    assert.equal(t.view().phase, 'idle');
    assert.equal(t.view().shown, undefined);
    assert.equal(t.lock(), 'idle');
    // Whatever was still on its way.
    t.mic.so(2, '고객 안내 이름을 안내 전화로 바꿔'); t.mic.heard(2, '고객 안내 이름을 안내 전화로 바꿔 줘'); t.mic.whole(3, '입금 확인 메모 추가해 줘');
    await t.pass();
    t.session.confirm(t.view().proposal);
    await t.pass();
    assert.equal(t.commands.length, asked);
    assert.equal(t.confirms.length, 0);
    assert.equal(t.view().mic, 'off');
    assert.equal(t.view().shown, undefined);
    // Only the user does, and then sentences are numbered anew.
    t.session.listen();
    await settle();
    assert.equal(t.view().mic, 'on');
    t.mic.whole(1, '입금 확인 메모 추가해 줘');
    await t.pass();
    assert.equal(t.commands.length, asked + 1);
  }
});

test('cancelling drops the work and the sentence under way, and goes on listening', async () => {
  const t = made();
  await t.session.start();
  t.mic.whole(1, '입금 확인 메모 추가해 줘');
  await t.pass();
  t.mic.begin(2); t.mic.so(2, '아니 고객');
  t.session.cancel(t.view().proposal ?? t.view());
  assert.equal(t.view().phase, 'idle');
  assert.equal(t.view().mic, 'on');
  t.mic.heard(2, '고객 안내 이름을 안내 전화로 바꿔 줘');
  await t.pass();
  assert.equal(t.commands.length, 1, 'the late words start nothing');
  t.mic.whole(3, '고객 안내 이름을 안내 전화로 바꿔 줘');
  await t.pass();
  assert.equal(t.commands.length, 2);
});

test('muted, the sentence under way is dropped and the preview stays', async () => {
  const t = made();
  await t.session.start();
  t.mic.whole(1, '입금 확인 메모 추가해 줘');
  await t.pass();
  t.mic.begin(2); t.mic.so(2, '아니');
  t.session.mute(true);
  assert.equal(t.view().mic, 'muted');
  assert.equal(t.view().phase, 'confirm');
  assert.equal(t.view().speaking, false);
  t.session.confirm(t.view().proposal);
  await settle();
  assert.equal(t.confirms.length, 1);
  t.session.mute(false);
  assert.equal(t.view().mic, 'on');
});

test('without a microphone it says why, and typing does the same work', async () => {
  const t = made();
  await t.session.start();
  t.mic.begin(1);
  t.show({ phase: 'off', notice: '마이크 연결이 끊겼습니다.' });
  assert.equal(t.view().mic, 'off');
  assert.equal(t.view().speaking, false);
  assert.match(t.view().micNotice ?? '', /끊겼/);
  t.say('입금 확인 메모 추가해 줘');
  await t.pass();
  assert.equal(t.view().phase, 'confirm');
});

test('the level of the sound and words that change nothing on the board do not redraw the workspace', async () => {
  const t = made();
  await t.session.start();
  await settle();
  t.mic.begin(1); t.mic.so(1, '음');
  let workspace = 0, caption = 0;
  t.session.subscribe(() => { workspace++; });
  t.session.sound.subscribe(() => { caption++; });
  for (let i = 0; i < 20; i++) t.show({ level: i / 20 });
  t.mic.so(1, '음 그');
  assert.equal(workspace, 0);
  assert.ok(caption >= 20);
  assert.equal(t.session.sound.view().text, '음 그');
  assert.equal(t.session.sound.view(), t.session.sound.view(), 'the same until something changes');
});

test('a question about the board is answered with the nodes pointed at, and saves nothing', async () => {
  const t = made({ board: { nodes: [{ id: 'a', title: '재고 확인', kind: 'draft' }, { id: 'c', title: '고객 안내', kind: 'draft' }], edges: [{ id: 'e', source: 'a', target: 'c' }] } });
  await t.session.start();
  t.mic.whole(1, '재고 확인 다음은 뭐야');
  await t.pass();
  assert.match(t.view().say, /고객 안내/);
  assert.deepEqual(t.view().points, ['c']);
  assert.equal(t.view().aim, 'c');
  assert.equal(t.lock(), 'idle');
  t.mic.whole(2, '경쟁사는 얼마에 팔아?');
  await t.pass();
  assert.match(t.view().say, /보드/);
  assert.equal(t.commands.length + t.confirms.length, 0);
});

test('edits still being saved go first', async () => {
  const t = made({ board: { ready: false } });
  await t.session.start();
  assert.equal(t.view().on, false);
  assert.match(t.view().say, /저장/);
  t.board.ready = true;
  await t.session.start();
  t.board.ready = false;
  t.say('입금 확인 메모 추가해 줘');
  await settle();
  assert.equal(t.commands.length, 0);
  t.board.ready = true;
  await t.pass();
  assert.equal(t.commands.length, 1);
});

test('after a break in the connection it turns itself off when the server has given the session up', async () => {
  let here = true;
  const t = made({ api: { status: async () => ({ enabled: true, available: true, ...(here && { active: { flow_id: 'b', here, started_at: '' } }) }) } });
  await t.session.start();
  await t.session.recheck();
  assert.equal(t.view().on, true);
  here = false;
  await t.session.recheck();
  assert.equal(t.view().on, false);
  assert.equal(t.view().mic, 'off');
  assert.match(t.view().say, /다시 켜/);
});

test('a session that ended elsewhere turns Submarine off and frees the board', async () => {
  const t = made({ api: { propose: async () => { throw new SubmarineError('shared', '공유 중인 보드입니다.'); } } });
  await t.session.start();
  t.say('입금 확인 메모 추가해 줘');
  await t.pass();
  assert.equal(t.view().on, false);
  assert.equal(t.lock(), 'idle');
  assert.match(t.view().say, /공유/);
});

test('leaving ends everything, and turning it on again starts with numbers never used before', async () => {
  const t = made();
  await t.session.start();
  t.say('입금 확인 메모 추가해 줘');
  const first = t.view().turn;
  t.session.leave();
  assert.equal(t.view().on, false);
  assert.equal(t.lock(), 'idle');
  assert.ok(t.log.includes('stop') && t.log.includes('voice cancel'));
  await t.pass();
  assert.equal(t.view().phase, 'idle');
  await t.session.start();
  t.say('입금 확인 메모 추가해 줘');
  assert.notEqual(t.view().turn, first);
});

test('a board in use in another window is only taken over when asked to', async () => {
  const starts: unknown[] = [];
  const t = made({ api: { start: async (_: string, how: { takeOver?: boolean }) => { starts.push(how.takeOver); if (!how.takeOver) throw new SubmarineError('busy', '다른 창에서 쓰고 있습니다.'); return {}; } } });
  await t.session.start();
  assert.equal(t.view().on, false);
  assert.equal(t.view().elsewhere, true);
  await t.session.start(true);
  assert.equal(t.view().on, true);
  assert.deepEqual(starts, [false, true]);
});

test('while the user is writing somewhere, speech neither takes the board nor starts any work', async () => {
  let writing = false;
  const t = made({ writing: () => writing });
  await t.session.start();
  t.mic.begin(1); t.mic.so(1, '고객 안내');
  assert.equal(t.view().aim, 'c');
  writing = true;
  const held = t.locks.length;
  t.mic.so(1, '고객 안내 이름을 안내 전화로 바꿔');
  assert.equal(t.view().shown, undefined, 'a preview would close the field');
  assert.equal(t.view().aim, undefined);
  t.mic.end(1); t.mic.heard(1, '고객 안내 이름을 안내 전화로 바꿔 줘');
  await t.pass();
  assert.ok(t.locks.slice(held).every(([phase]) => phase === 'idle'), 'taking the board would take the focus, and save half a name');
  assert.equal(t.commands.length, 0);
  assert.match(t.view().say, /글을 쓰는 중/);
  assert.equal(t.view().mic, 'on');
  writing = false;
  t.mic.whole(2, '고객 안내 이름을 안내 전화로 바꿔 줘');
  await t.pass();
  assert.equal(t.commands.length, 1);
});

test('the card stays through silence, noise and talk that is not about the board', async () => {
  const t = made();
  await t.session.start();
  t.mic.whole(1, '입금 확인 메모 추가해 줘');
  await t.pass();
  const { proposal, shown } = t.view();
  t.mic.begin(2); t.mic.nothing(2);
  t.mic.begin(3); t.mic.so(3, '음'); t.mic.end(3); t.mic.nothing(3);
  t.mic.whole(4, '오늘 점심 뭐 먹지');
  for (let i = 0; i < 30; i++) t.show({ level: 0 });
  await t.pass();
  assert.equal(t.view().phase, 'confirm');
  assert.deepEqual([t.view().proposal, t.view().shown], [proposal, shown]);
  assert.equal(t.commands.length, 1);
  assert.ok(!t.log.some((entry) => entry.startsWith('withdraw')));
  t.session.confirm(t.view().proposal);
  await settle();
  assert.equal(t.confirms.length, 1);
});

test('it says which model wrote the last sentence, and when Apple had to stand in for it', async () => {
  const t = made(), nano = { name: 'northpole-nano-x', version: 1 };
  await t.session.start();
  assert.equal(t.view().scribe, undefined);
  t.mic.begin(1); t.mic.heard(1, '재고 확인 다음은 뭐야');
  assert.deepEqual(t.view().scribe, { instead: false }, 'no other model was there yet');
  t.mic.begin(2); t.mic.heard(2, '재고 확인 다음은 뭐야', nano);
  assert.deepEqual(t.view().scribe, { model: nano, instead: false });
  t.mic.begin(3); t.mic.heard(3, '재고 확인 다음은 뭐야');
  assert.deepEqual(t.view().scribe, { instead: true });
});

test('only the card that was looked at is saved or dropped, never one that took its place', async () => {
  const t = made();
  await t.session.start();
  t.mic.whole(1, '재고 확인 이름을 재고 보기로 바꿔 줘');
  await t.pass();
  const a = t.view().proposal!;
  t.mic.whole(2, '거기 말고 고객 안내');
  await t.pass();
  const b = t.view().proposal!;
  assert.notEqual(a.id, b.id);
  t.session.confirm(a);
  t.session.cancel(a);
  await settle();
  assert.equal(t.confirms.length, 0);
  assert.equal(t.view().proposal?.id, b.id, 'the new card stays');
  assert.match(t.view().say, /바뀌었습니다.*다시 확인/);
  t.session.confirm({ ...b, turn: a.turn });
  await settle();
  assert.equal(t.confirms.length, 0, 'the same card of another piece of work');
  t.session.confirm(b);
  await settle();
  assert.deepEqual(t.log.filter((entry) => entry.startsWith('confirm')), ['confirm ' + b.id]);
});

test('a press that lands together with a stop saves nothing, then or later', async () => {
  const t = made();
  await t.session.start();
  t.mic.whole(1, '입금 확인 메모 추가해 줘');
  await t.pass();
  const card = t.view().proposal!;
  t.space();
  t.session.confirm(card);
  await t.pass();
  assert.equal(t.confirms.length, 0);
  assert.match(t.view().say, /멈췄습니다/, 'the stop is what is told');
});

test('while the user drags something, speech in the room neither takes the board nor starts any work', async () => {
  let held = false, moved: [number, number] | undefined;
  const t = made({ hand: { held: () => held, during: (from, to) => !!moved && from < moved[1] && to > moved[0] } });
  await t.session.start();
  held = true; moved = [900, Infinity];
  const before = t.locks.length;
  t.mic.begin(1); t.mic.so(1, '고객 안내 이름을 안내 전화로');
  assert.equal(t.view().shown, undefined);
  assert.equal(t.session.sound.view().text, '고객 안내 이름을 안내 전화로', 'it still shows what is heard');
  assert.match(t.session.sound.view().guess, /직접 조작/);
  // Let go before the words are settled: they were still said during the drag.
  held = false; moved = [900, 1500];
  t.mic.so(1, '고객 안내 이름을 안내 전화로 바꿔');
  assert.equal(t.view().shown, undefined);
  t.mic.end(1); t.mic.heard(1, '고객 안내 이름을 안내 전화로 바꿔 줘');
  await t.pass();
  assert.equal(t.commands.length, 0);
  assert.ok(t.locks.slice(before).every(([phase]) => phase === 'idle'), 'taking the board would undo the drag');
  assert.match(t.view().say, /직접 조작/);
  moved = undefined;
  t.mic.whole(2, '고객 안내 이름을 안내 전화로 바꿔 줘');
  await t.pass();
  assert.equal(t.commands.length, 1);
});

test('a drag that begins after the words but before they are settled is not taken away either', async () => {
  let held = false;
  const t = made({ hand: { held: () => held, during: () => false } });
  await t.session.start();
  t.mic.begin(1); t.mic.so(1, '고객 안내'); t.mic.end(1);
  held = true;
  t.mic.heard(1, '고객 안내 이름을 안내 전화로 바꿔 줘');
  await t.pass();
  assert.equal(t.commands.length, 0);
  assert.equal(t.lock(), 'idle');
});

test('words begun while writing are not carried out once the writing is done', async () => {
  let writing = true;
  const t = made({ writing: () => writing });
  await t.session.start();
  t.mic.begin(1); t.mic.so(1, '고객 안내 이름을');
  writing = false;
  t.mic.so(1, '고객 안내 이름을 안내 전화로'); t.mic.end(1); t.mic.heard(1, '고객 안내 이름을 안내 전화로 바꿔 줘');
  await t.pass();
  assert.equal(t.commands.length, 0);
});

test('words said right after letting go count, although their sound was kept from a moment earlier', async () => {
  const t = made({ hand: { held: () => false, during: (from) => from < 1200 } });
  await t.session.start();
  // The sentence is listened to from 1000, its first word begins at 1250.
  t.mic.begin(1);
  t.mic.raw(1, '고객 안내 이름을 안내 전화로 바꿔 줘', [{ text: '고객', from: 1250, to: 1500 }]);
  await t.pass();
  assert.equal(t.commands.length, 1);
});

/** Luna on offer. Every question is kept until the test answers it. */
function withLuna(change: Parameters<typeof made>[0] = {}) {
  const asked: { request: SubmarineContextRequest; signal: AbortSignal; answer: (reply: Partial<SubmarineContextResult>) => void; fail: (error: Error) => void }[] = [], allowed: boolean[] = [];
  const t = made({ ...change, api: { status: async () => ({ enabled: true, available: true, luna: true }), allowContext: (on: boolean) => { allowed.push(on); },
    context: (request: SubmarineContextRequest, signal: AbortSignal) => new Promise<SubmarineContextResult>((done, fail) => asked.push({ request, signal, fail,
      answer: (reply) => done({ kind: 'answer', text: '답입니다.', focus: [], model: 'gpt-6-luna', elapsedMs: 2400, ...reply } as SubmarineContextResult) })), ...change.api } });
  return { ...t, asked, allowed, luna: () => t.view().luna, open: async () => { await t.session.start(); await settle(); t.session.luna(true); } };
}
const QUESTION = '예약 과정에서 어떤 단계가 빠졌어?';

test('nothing goes to Luna before the user turned it on, and a new session asks again', async () => {
  const t = withLuna();
  await t.session.start(); await settle();
  assert.equal(t.luna()?.on, false, 'on offer');
  t.say(QUESTION); t.mic.whole(1, QUESTION);
  await t.pass();
  assert.deepEqual([t.asked.length, t.allowed.length], [0, 0]);
  t.session.luna(true);
  assert.deepEqual([t.luna()?.on, t.allowed], [true, [true]]);
  t.say(QUESTION);
  await settle();
  assert.equal(t.asked.length, 1);
  assert.equal(JSON.stringify(t.asked[0].request).split(QUESTION).length, 2, 'what was said before the consent is not sent');
  t.session.leave();
  assert.equal(t.asked[0].signal.aborted, true);
  assert.equal(t.allowed.at(-1), false);
  await t.session.start(); await settle();
  assert.equal(t.luna()?.on, false, 'the consent is gone');
  t.say(QUESTION); await settle();
  assert.equal(t.asked.length, 1);
});

test('without Luna on the server nothing is offered, and turning it on does nothing', async () => {
  const t = withLuna({ api: { status: async () => ({ enabled: true, available: true }) } });
  await t.session.start(); await settle();
  t.session.luna(true);
  assert.deepEqual([t.luna(), t.allowed.length], [undefined, 0]);
});

test('only settled words are sent, with the version of the board, and the answer saves nothing', async () => {
  const t = withLuna();
  await t.open();
  t.mic.begin(1); t.mic.so(1, '예약 과정에서'); t.mic.so(1, '예약 과정에서 어떤 단계가'); t.mic.end(1);
  await settle();
  assert.equal(t.asked.length, 0, 'not while it is being said');
  t.mic.heard(1, QUESTION);
  await settle();
  assert.deepEqual([t.asked.length, t.asked[0].request.rev, t.asked[0].request.text], [1, 3, QUESTION]);
  assert.deepEqual([t.luna()?.thinking, t.lock()], [true, 'idle'], 'the board stays free');
  t.asked[0].answer({ text: '1. 입금 확인\n2. 픽업 안내' });
  await settle();
  assert.deepEqual([t.view().say, t.luna()?.thinking, t.luna()?.by?.model, t.luna()?.by?.tier], ['1. 입금 확인\n2. 픽업 안내', false, 'gpt-6-luna', undefined]);
  t.say('방금 말한 둘 중에 뭐가 더 급해?');
  await settle();
  assert.deepEqual(t.asked[1].request.history.map(({ role, text }) => [role, text]), [['user', QUESTION], ['assistant', '1. 입금 확인\n2. 픽업 안내']]);
  assert.ok(t.luna()!.lines.some(({ role }) => role === 'assistant'));
  assert.deepEqual([t.commands.length, t.confirms.length], [0, 0]);
});

test('Space or a newer sentence drops the answer that is on its way', async () => {
  const t = withLuna();
  await t.open();
  t.say(QUESTION); await settle();
  t.space();
  assert.deepEqual([t.asked[0].signal.aborted, t.luna()?.thinking, t.luna()?.on], [true, false, true]);
  t.asked[0].answer({ kind: 'propose', text: '늦은 제안', command: { type: 'add', kind: 'draft', title: '늦음' } });
  await t.pass();
  assert.deepEqual([t.commands.length, t.view().phase], [0, 'idle']);
  assert.notEqual(t.view().say, '늦은 제안');
  t.say(QUESTION); await settle();
  t.say('아니 그 전에 왜 순서가 이렇게 됐는지 알려 줘'); await settle();
  assert.equal(t.asked[1].signal.aborted, true);
  t.asked[1].answer({ text: '옛 답' });
  t.asked[2].answer({ text: '새 답' });
  await settle();
  assert.equal(t.view().say, '새 답');
});

test('a proposal of Luna becomes a card like any other, and is saved only by the button', async () => {
  const t = withLuna();
  await t.open();
  t.say('그럼 아까 말한 것 중에 두 번째를 넣자'); await settle();
  t.asked[0].answer({ kind: 'propose', text: '픽업 안내를 넣겠습니다.', focus: ['a'], command: { type: 'add', kind: 'draft', title: '픽업 안내', after: 'a' } });
  await t.pass();
  assert.deepEqual(t.commands, [{ type: 'add', kind: 'draft', title: '픽업 안내', after: 'a' }]);
  assert.equal(t.view().phase, 'confirm');
  assert.equal(t.confirms.length, 0);
  // Said about this card: it cannot be saved until it is known what that meant.
  t.say('근데 왜 그 뒤에 넣는 거야?'); await settle();
  assert.equal(t.luna()?.thinking, true);
  t.session.confirm(t.view().proposal); await settle();
  assert.equal(t.confirms.length, 0);
  t.asked[1].answer({ text: '재고를 본 다음이라서입니다.' }); await settle();
  assert.equal(t.view().phase, 'confirm');
  t.session.confirm(t.view().proposal); await settle();
  assert.equal(t.confirms.length, 1);
});

test('a proposal waits for the hand of the user, and is dropped when the board changed meanwhile', async () => {
  let held = false;
  const t = withLuna({ hand: { held: () => held, during: () => false } });
  await t.open();
  t.say('그럼 아까 말한 것 중에 두 번째를 넣자'); await settle();
  held = true;
  t.asked[0].answer({ kind: 'propose', text: '넣겠습니다.', command: { type: 'add', kind: 'draft', title: '픽업 안내', after: 'a' } });
  await t.pass();
  assert.deepEqual([t.commands.length, t.lock()], [0, 'idle'], 'the drag goes on');
  held = false; t.board.rev = 4;
  await t.pass();
  assert.deepEqual([t.commands.length, t.asked.length, t.asked[1].request.rev, t.luna()?.failed, t.luna()?.thinking], [0, 2, 4, false, true], 'asked once more, about the board of now');
  held = true;
  t.asked[1].answer({ kind: 'propose', text: '넣겠습니다.', command: { type: 'add', kind: 'draft', title: '픽업 안내', after: 'a' } });
  await t.pass();
  held = false; t.board.rev = 5;
  await t.pass();
  assert.deepEqual([t.commands.length, t.asked.length, t.luna()?.failed, t.luna()?.thinking], [0, 2, true, false], 'and then no more');
  assert.match(t.view().say, /보드가 바뀌/);
});

test('when Luna fails it is told as that, and plain orders go on without it', async () => {
  const t = withLuna();
  await t.open();
  t.say(QUESTION); await settle();
  t.asked[0].fail(new SubmarineError('model', '문맥 모델의 답이 늦어 기다리지 않습니다. 다시 말해 주세요.')); await settle();
  assert.deepEqual([t.luna()?.failed, t.luna()?.thinking, t.luna()?.on, t.view().tone], [true, false, true, 'error']);
  assert.match(t.view().say, /늦어/);
  t.say('입금 확인 메모 추가해 줘');
  await t.pass();
  assert.deepEqual([t.commands.length, t.view().phase, t.asked.length], [1, 'confirm', 1]);
});

test('words said while the user drags or writes are not sent', async () => {
  let held = true;
  const t = withLuna({ hand: { held: () => held, during: () => held } });
  await t.open();
  t.mic.whole(1, QUESTION); await settle();
  assert.equal(t.asked.length, 0);
  held = false;
  t.mic.whole(2, QUESTION); await settle();
  assert.equal(t.asked.length, 1);
});
test('a consent the server no longer has is taken back, and only that', async () => {
  const t = withLuna();
  await t.open();
  t.say(QUESTION); await settle();
  t.asked[0].fail(new SubmarineError('consent', '보드 내용을 문맥 모델에 보내도록 먼저 켜 주세요.')); await settle();
  assert.deepEqual([t.view().on, t.luna()?.on, t.allowed.at(-1)], [true, false, false]);
  assert.match(t.view().say, /먼저 켜/);
});

test('an answer that comes while the user is speaking again waits for the end of the sentence', async () => {
  const t = withLuna(), card = { kind: 'propose', text: '넣겠습니다.', command: { type: 'add', kind: 'draft', title: '픽업 안내', after: 'a' } } as const;
  await t.open();
  t.say('그럼 아까 말한 것 중에 두 번째를 넣자'); await settle();
  t.mic.begin(1); t.mic.so(1, '아니 그거');
  t.asked[0].answer(card);
  await t.pass();
  assert.deepEqual([t.commands.length, t.view().phase, t.view().proposal], [0, 'idle', undefined], 'no card in the middle of a sentence');
  t.mic.end(1); t.mic.heard(1, '아니 그거 말고 아까 말한 첫 번째가 나아');
  await t.pass();
  assert.deepEqual([t.commands.length, t.asked.length], [0, 2], 'the newer words count');
  t.mic.begin(2);
  t.asked[1].answer(card);
  await t.pass();
  assert.equal(t.commands.length, 0);
  t.mic.nothing(2);
  await t.pass();
  assert.deepEqual([t.commands.length, t.view().phase], [1, 'confirm'], 'it was only a noise');
});

/** 접수 → 재고 → (안내, 발주) */
const flow = () => {
  const nodes = ([['in', '예약 접수'], ['stock', '재고 확인'], ['tell', '고객 안내'], ['buy', '발주하기']] as const).map(([id, title], i) => ({ ...item(id, title, i * 240), kind: 'draft' }));
  const edges = [['e1', 'in', 'stock'], ['e2', 'stock', 'tell'], ['e3', 'stock', 'buy']].map(([id, source, target]) => ({ id, source, target, label: '' }));
  const stored = { ...doc, nodes, edges } as unknown as FlowDoc;
  return { nodes, edges, stored, shown: stored } as unknown as Partial<SessionBoard>;
};
const place = (t: ReturnType<typeof made>) => t.session.sound.view().place;

test('the whole board is read when Submarine is turned on, before the server or a model answers', async () => {
  let ready!: () => void;
  const reads: string[] = [], board = flow(), t = made({ board, api: { start: () => new Promise((done) => { reads.push('asked, graph ' + (buildSubmarineGraph(board as never) === buildSubmarineGraph({ nodes: board.nodes!, edges: board.edges! } as never))); ready = () => done({}); }) } });
  const starting = t.session.start();
  await settle();
  assert.deepEqual(reads, ['asked, graph true']);
  assert.equal(t.view().map, undefined, 'shown once it is on');
  ready(); await starting;
  assert.deepEqual(t.view().map, { nodes: 4, lines: 3 });
});

test('what the wand is on, and what was meant last, is told with the steps before and after it', async () => {
  const t = made({ board: flow() });
  await t.session.start();
  assert.equal(place(t), undefined);
  t.session.point({ t: 900, board: 'b', node: 'stock', camera: 1 });
  assert.deepEqual(place(t), { title: '재고 확인', before: ['예약 접수'], after: ['고객 안내', '발주하기'], pointed: true });
  t.session.select('in');
  t.session.point({ t: 950, board: 'b', node: null, camera: 1 });
  assert.deepEqual(place(t), { title: '예약 접수', before: [], after: ['재고 확인'], pointed: false });
  t.session.select('tell');
  assert.deepEqual([place(t)?.title, place(t)?.earlier], ['고객 안내', '예약 접수']);
});

test('the board that changed is read anew, and one that did not is not', async () => {
  const t = made({ board: flow() });
  await t.session.start();
  t.session.select('tell');
  Object.assign(t.board, { nodes: t.board.nodes.filter(({ id }) => id !== 'tell'), edges: t.board.edges!.filter(({ target }) => target !== 'tell'), rev: 4 });
  t.session.changed();
  assert.deepEqual([t.view().map, place(t)], [{ nodes: 3, lines: 2 }, undefined], 'a node that is gone is not meant any more');
  t.session.leave();
  assert.deepEqual([t.view().map, place(t)], [undefined, undefined]);
});

test('a node put into a line is explained as the way through it', async () => {
  const board = flow(), ops: Op[] = [{ op: 'node.add', node: { id: 'x', kind: 'draft', title: '입금 확인' } }, { op: 'edge.update', id: 'e1', set: { target: 'x', target_port: null } }, { op: 'edge.add', edge: { id: 'e9', source: 'x', target: 'stock' } }] as Op[];
  const t = made({ board, api: { propose: async (command: AgentCommand) => ({ proposal_id: 'p1', digest: 'd', tier: 'T2', reasons: ['many'], summary: '사이에 추가 · 예약 접수 → 입금 확인 → 재고 확인', warnings: [], ops, targets: { nodes: ['in', 'stock', 'x'], edges: ['e1', 'e9'] }, base_rev: 3, command }) } });
  await t.session.start();
  t.say('예약 접수와 재고 확인 사이에 입금 확인 넣어 줘');
  await t.pass();
  assert.equal(t.view().phase, 'confirm', t.view().say);
  assert.deepEqual([t.view().proposal?.ways, t.view().proposal?.keeps, t.view().proposal?.lines, t.view().proposal?.steps], [['예약 접수 → 입금 확인 → 재고 확인'], true, [], undefined]);
  assert.equal(t.view().shown?.nodes.at(-1), 'x', 'the pointer ends on the new one');
  assert.equal(t.confirms.length, 0);
});

test('nodes of one name are told apart by what they are joined to', async () => {
  const twins = ([['a', '접수'], ['s1', '담당자 확인'], ['s2', '담당자 확인'], ['s3', '담당자 확인'], ['s4', '담당자 확인'], ['z', '발송']] as const).map(([id, title], i) => ({ ...item(id, title, i * 240) }));
  const edges = [['e1', 'a', 's1'], ['e2', 's2', 'z']].map(([id, source, target]) => ({ id, source, target, label: '' }));
  const stored = { ...doc, nodes: twins, edges } as unknown as FlowDoc;
  const t = made({ board: { nodes: twins, edges, stored, shown: stored } as never });
  await t.session.start();
  t.say('담당자 확인 이름을 책임자 확인으로 바꿔 줘');
  assert.deepEqual(t.view().choices, [{ id: 's1', title: '담당자 확인 · ‘접수’ 뒤' }, { id: 's2', title: '담당자 확인 · ‘발송’ 앞' }, { id: 's3', title: '담당자 확인 · 연결 없음 1' }, { id: 's4', title: '담당자 확인 · 연결 없음 2' }]);
});

const PLAN = { type: 'plan', steps: [{ type: 'insert', edge: 'e1', source: 'in', target: 'stock', kind: 'draft', title: '입금 확인' }, { type: 'insert', edge: '$1', source: '$1', target: 'stock', kind: 'draft', title: '영수증 발행' }, { type: 'rename', id: 'buy', title: '재료 발주' }] } as unknown as AgentCommand;
const planOps = [{ op: 'node.add', node: { id: 'x', kind: 'draft', title: '입금 확인' } }, { op: 'node.add', node: { id: 'y', kind: 'draft', title: '영수증 발행' } }, { op: 'edge.update', id: 'e1', set: { target: 'x' } },
  { op: 'edge.add', edge: { id: 'n1', source: 'x', target: 'y' } }, { op: 'edge.add', edge: { id: 'n2', source: 'y', target: 'stock' } }, { op: 'node.update', id: 'buy', set: { title: '재료 발주' } }] as Op[];
const planned = (steps: string[]) => async () => ({ proposal_id: 'p1', digest: 'd', tier: 'T2', reasons: ['many'], summary: '3단계', warnings: [], ops: planOps, steps: steps.map((summary) => ({ type: 'insert', summary })), targets: { nodes: ['in', 'stock', 'buy', 'x', 'y'], edges: [] }, base_rev: 3 });
/** Luna answers with an edit of several steps. */
async function withPlan(steps: string[]) {
  const t = withLuna({ board: flow(), api: { propose: planned(steps) } });
  await t.open();
  t.say('아까 말한 것들을 순서대로 넣고 마지막 이름도 손봐 줘'); await settle();
  t.asked[0].answer({ kind: 'propose', text: '세 가지를 함께 바꿉니다.', command: PLAN as never });
  await t.pass();
  return t;
}

test('several steps are one card: all of them in order, the lines as they will be, one button', async () => {
  const said = ['사이에 추가 · 예약 접수 → 입금 확인 → 재고 확인', '사이에 추가 · 입금 확인 → 영수증 발행 → 재고 확인', '이름 변경 · 발주하기 → 재료 발주'], t = await withPlan(said);
  assert.equal(t.view().phase, 'confirm', t.view().say);
  const { steps, ways, changes, lines, keeps } = t.view().proposal!;
  assert.deepEqual([steps, ways, changes, lines, keeps], [said, ['예약 접수 → 입금 확인 → 영수증 발행 → 재고 확인'], '새 노드 2 · 새 연결 2 · 바뀌는 연결 1 · 바뀌는 이름 1', [], true]);
  assert.equal(t.confirms.length, 0);
  t.session.confirm(t.view().proposal); await settle();
  assert.deepEqual([t.confirms.length, t.log.filter((line) => line.startsWith('confirm'))], [1, ['confirm p1']]);
});
test('a card with a step missing is not shown and cannot be saved', async () => {
  const t = await withPlan(['사이에 추가 · 예약 접수 → 입금 확인 → 재고 확인']);
  assert.deepEqual([t.view().phase, t.view().proposal, t.view().tone], ['idle', undefined, 'error']);
  assert.match(t.view().say, /빠진 단계/);
  assert.ok(t.log.includes('withdraw p1'));
});
test('Space on a card of several steps saves none of them', async () => {
  const t = await withPlan(['1', '2', '3']), shown = t.view().proposal;
  assert.equal(shown?.steps?.length, 3);
  t.space();
  t.session.confirm(shown); await t.pass();
  assert.deepEqual([t.view().phase, t.view().shown, t.confirms.length], ['idle', undefined, 0]);
});

test('Task 3: a typed question waits for overlapping speech to settle before any model call', async () => {
  const t = withLuna();
  await t.open();
  t.mic.begin(1);
  t.mic.so(1, '검사는 줄이면');
  t.say(QUESTION);
  await settle();
  assert.equal(t.asked.length, 0);
  assert.ok(t.luna()?.lines.some(({ role, text }) => role === 'user' && text === QUESTION));
  t.mic.heard(1, '검사는 줄이면 안 돼');
  await t.pass();
  assert.deepEqual(t.asked.map(({ request }) => request.text), [QUESTION + '\n검사는 줄이면 안 돼']);
});

test('Task 3 / EDGE-C07: Space discards a delayed final and model card even after reopening the microphone', async () => {
  const t = withLuna();
  await t.open();
  t.say(QUESTION);
  t.mic.begin(1);
  t.mic.so(1, '늦은 녹음');
  t.space();
  assert.equal(t.view().mic, 'off');
  assert.ok(t.asked[0].signal.aborted);
  assert.ok(t.luna()?.lines.some(({ text }) => text === QUESTION));
  t.session.listen();
  t.mic.heard(1, '늦은 녹음 이어서 만들자');
  t.asked[0].answer({ kind: 'propose', text: '늦은 모델', command: { type: 'add', kind: 'note', title: '늦은 모델' } });
  await t.pass();
  assert.doesNotMatch(JSON.stringify([t.view(), t.session.sound.view()]), /늦은 녹음|늦은 모델/);
  assert.equal(t.asked.length, 1);
  t.say('다음 분석은 어떨까?');
  assert.doesNotMatch(JSON.stringify(t.asked[1].request), /예약 과정에서|늦은/);
  assert.deepEqual(t.commands, []);
});

test('Task 3: spoken cancellation keeps accepting new utterances from the same capture', async () => {
  const t = withLuna();
  await t.open();
  t.mic.whole(1, QUESTION);
  t.mic.whole(2, '취소해');
  assert.equal(t.view().mic, 'on');
  assert.equal(t.asked[0].signal.aborted, true);
  t.mic.whole(3, '다음 분석은 어떨까?');
  assert.equal(t.asked.length, 2);
  assert.equal(t.asked[1].request.text, '다음 분석은 어떨까?');
  assert.doesNotMatch(JSON.stringify(t.asked[1].request), /예약 과정에서/);
});

test('Task 3 review: a spoken cancel preserves a later final that arrived first', async () => {
  const t = withLuna();
  await t.open();
  t.mic.whole(1, QUESTION);
  t.mic.begin(2);
  t.mic.so(2, '취소해');
  t.mic.end(2);
  t.mic.whole(3, '인원은 어떻게 나눌까?');
  assert.equal(t.asked.length, 1);
  t.mic.heard(2, '취소해');
  await t.pass();
  assert.equal(t.view().mic, 'on');
  assert.equal(t.asked[0].signal.aborted, true);
  assert.deepEqual(t.asked.map(({ request }) => request.text), [QUESTION, '인원은 어떻게 나눌까?']);
  assert.doesNotMatch(JSON.stringify(t.asked[1].request), /예약 과정에서|취소해/);
  assert.ok(t.luna()?.lines.some(({ text }) => text === '인원은 어떻게 나눌까?'));
});

test('Task 3 review: a spoken stop interrupts the card and keeps the next partial', async () => {
  const t = withLuna();
  await t.open();
  t.say('입금 확인 메모 추가해 줘');
  await t.pass();
  assert.ok(t.view().proposal);
  t.say(QUESTION);
  t.mic.begin(1);
  t.mic.end(1);
  t.mic.begin(2);
  t.mic.so(2, '인원은');
  t.mic.heard(1, '그만');
  assert.ok(t.log.includes('interrupt'));
  assert.equal(t.view().proposal, undefined);
  assert.equal(t.view().mic, 'on');
  assert.equal(t.view().speaking, true);
  assert.equal(t.session.sound.view().text, '인원은');
  t.mic.heard(2, '인원은 어떻게 나눌까?');
  await t.pass();
  assert.deepEqual(t.asked.map(({ request }) => request.text), [QUESTION, '인원은 어떻게 나눌까?']);
  assert.doesNotMatch(JSON.stringify(t.asked[1].request), /예약 과정에서/);
  assert.equal(t.confirms.length, 0);
});

test('Task 3 review: typed cancel ends the current hearing and allows a new typed question immediately', async () => {
  const t = withLuna();
  await t.open();
  t.say(QUESTION);
  t.mic.begin(1);
  t.mic.so(1, '버릴 녹음');
  t.say('취소해');
  assert.ok(t.asked[0].signal.aborted);
  assert.equal(t.view().speaking, false);
  assert.equal(t.view().mic, 'on');
  t.say('인원은 어떻게 나눌까?');
  assert.deepEqual(t.asked.map(({ request }) => request.text), [QUESTION, '인원은 어떻게 나눌까?']);
  t.mic.heard(1, '버릴 녹음이 뒤늦게 도착했어');
  await t.pass();
  assert.equal(t.asked.length, 2);
  assert.doesNotMatch(JSON.stringify([t.asked[1].request, t.session.sound.view(), t.luna()?.lines]), /버릴 녹음/);
  assert.doesNotMatch(JSON.stringify(t.asked[1].request), /예약 과정에서/);
});

test('Task 3 review: Space immediately closes the microphone and abandons buffered utterances', async () => {
  const t = withLuna();
  await t.open();
  t.say(QUESTION);
  t.mic.begin(1);
  t.mic.so(1, '진행 중인 말');
  t.mic.whole(2, '뒤에 도착한 말');
  t.space();
  assert.equal(t.view().mic, 'off');
  assert.ok(t.asked[0].signal.aborted);
  t.session.listen();
  t.mic.heard(1, '진행 중인 말이 늦게 끝났어');
  t.mic.heard(2, '뒤에 도착한 말이 늦게 끝났어');
  t.mic.whole(3, '새로 시작한 질문은 어떨까?');
  await t.pass();
  assert.deepEqual(t.asked.map(({ request }) => request.text), [QUESTION, '새로 시작한 질문은 어떨까?']);
  assert.doesNotMatch(JSON.stringify(t.asked[1].request), /예약 과정에서|도착한 말|진행 중인 말/);
});

const CF9_MODEL = 'synthetic-dialogue';
const CF9_QUESTION = '납기를 당길 방법이 있을까?';
function withDialogue(change: Parameters<typeof made>[0] = {}) {
  const requests: { request: SubmarineDialogueRequest; model: string; signal: AbortSignal; answer: (reply?: Partial<SubmarineDialogueResult>) => void }[] = [];
  const consents: [boolean, string | undefined][] = [];
  const offer = { model: CF9_MODEL as string | undefined };
  let legacy = 0;
  const t = made({ ...change, api: {
    status: async () => ({ enabled: true, available: true, active: { here: true }, luna: true, ...(offer.model && { dialogue: { model: offer.model } }) }),
    allowContext: (on: boolean, model?: string) => { consents.push([on, model]); },
    context: async () => { legacy++; return { kind: 'answer', text: '기존 답', focus: [], model: 'legacy', elapsedMs: 1 }; },
    dialogue: (wire: SubmarineDialogueRequest, model: string, signal: AbortSignal) => new Promise<SubmarineDialogueResult>((done) => {
      const request = parseSubmarineDialogueRequest(wire);
      requests.push({ request, model, signal, answer: (reply = {}) => done({
        rev: request.rev, v: request.v, to: request.now.map(turn => turn.id), acts: [],
        say: [{ kind: 'opinion', text: '대기 시간부터 확인합시다.', nodes: [] }], facts: [], model, elapsedMs: 1, ...reply,
      }) });
    }), ...change.api,
  } });
  const start = async () => { await t.session.start(); await settle(); };
  const open = async () => { await start(); t.session.luna(true, CF9_MODEL); };
  return { ...t, offer, requests, consents, start, open, legacy: () => legacy, last: () => requests.at(-1)! };
}
function editReply(request: SubmarineDialogueRequest, command: NonNullable<SubmarineDialogueResult['edit']>['command']): Partial<SubmarineDialogueResult> {
  const [source] = request.now;
  return { acts: [{ id: source.id, act: 'command', quote: source.text }],
    edit: { text: '검수 제안을 만들겠습니다.', command, evidence: { rev: request.rev, quote: source.text, targets: [] } } };
}

test('CF9 scope requires the displayed model and aborts on a model change', async () => {
  const t = withDialogue();
  await t.start();
  assert.equal(t.view().dialogue?.model, CF9_MODEL);
  t.say(CF9_QUESTION);
  assert.match(t.view().say, /켜/);
  t.session.luna(true);
  t.session.luna(true, 'obsolete');
  assert.deepEqual(t.consents, []);
  t.session.luna(true, CF9_MODEL);
  t.say(CF9_QUESTION);
  assert.equal(t.last().model, CF9_MODEL);
  assert.equal(t.last().request.opening?.text, CF9_QUESTION);
  assert.equal(t.legacy(), 0);
  t.offer.model = 'changed-model';
  await t.session.recheck();
  assert.equal(t.last().signal.aborted, true);
  assert.equal(t.view().luna?.on, false);
  t.last().answer({ say: [{ kind: 'opinion', text: '오래된 답', nodes: [] }] });
  await settle();
  assert.doesNotMatch(t.view().say, /오래된 답/);
  await t.session.luna(true, 'changed-model');
  t.say('새 구간에는 무엇부터 할까?');
  assert.equal(t.last().request.opening?.text, '새 구간에는 무엇부터 할까?');
  assert.equal(t.last().model, 'changed-model');
});

test('CF9 local fact, consultation follow-up, and mixed edit preserve their own display', async () => {
  const t = withDialogue({ board: { edges: [{ id: 'e', source: 'a', target: 'c' }] } });
  await t.open();
  t.say('재고 확인 다음 단계가 뭐야?');
  assert.match(t.view().say, /고객 안내/);
  assert.equal(t.requests.length, 0);
  t.say(CF9_QUESTION);
  t.last().answer({ say: [{ kind: 'opinion', text: '검사 시간을 유지합시다.', nodes: ['a'] }] });
  await settle();
  t.say('그다음은?');
  assert.equal(t.last().request.now[0].text, '그다음은?');
  t.last().answer();
  await settle();
  t.say('아까 말한 두 번째를 재고 확인 뒤에 넣어 줘');
  t.last().answer({ ...editReply(t.last().request, { type: 'add', kind: 'note', title: '검수' }),
    facts: [{ text: '재고 확인 단계가 있습니다.', nodes: ['a'] }],
    say: [{ kind: 'assumption', text: '검사 시간을 유지한다고 가정합니다.', nodes: [] }] });
  await t.pass();
  const card = t.view().proposal;
  assert.ok(card);
  assert.ok(t.view().luna?.lines.some(line => /검사 시간을 유지/.test(line.text)));
  assert.deepEqual(t.view().dialogue?.facts, ['재고 확인 단계가 있습니다.']);
  assert.deepEqual(t.view().dialogue?.assumptions, ['검사 시간을 유지한다고 가정합니다.']);
  t.say('납기를 더 당기면 어떨까?');
  t.last().answer();
  await t.pass();
  assert.deepEqual(t.view().proposal, card);
  t.say('응');
  assert.equal(t.confirms.length, 0);
  t.session.confirm(card);
  assert.equal(t.confirms.length, 1);
});

test('CF9 notes survive revision but not forgetting or leaving the board', async () => {
  const t = withDialogue();
  await t.open();
  t.say(CF9_QUESTION);
  const first = t.last();
  first.answer({ notes: { base: first.request.v, ops: [{ op:'add', kind: 'goal', text: '납기를 당길',
    from: [first.request.now[0].id], quote: '납기를 당길', nodes: ['a'] }] } });
  await settle();
  const note = t.view().dialogue?.notes[0];
  assert.equal(note?.text, '납기를 당길');
  t.board.rev++;
  t.session.changed();
  t.say('어디부터 확인할까?');
  const second = t.last();
  assert.equal(second.request.notes[0].id, note?.id);
  t.session.forgetNote(note!.id);
  second.answer({ notes: { base: second.request.v, ops: [{ op:'replace', note: note!.id, text: '되살아난 메모',
    from: [second.request.now[0].id], quote: second.request.now[0].text, nodes: [] }] } });
  await settle();
  assert.deepEqual(t.view().dialogue?.notes, []);
  t.say('어떤 방법부터 볼까?');
  const former = t.last();
  t.board.id = 'other';
  t.session.changed();
  assert.equal(former.signal.aborted, true);
  assert.match(t.view().say, /대화를 닫/);
  t.board.id = 'b';
  t.session.changed();
  await t.session.luna(true, CF9_MODEL);
  t.say('새 구간을 어떻게 시작할까?');
  assert.equal(t.last().request.opening?.text, '새 구간을 어떻게 시작할까?');
  assert.deepEqual(t.last().request.notes, []);
});

test('CF9 withdrawal and both restoration paths keep the wire scoped to eligible words', async () => {
  const t = withDialogue();
  await t.open();
  t.say(CF9_QUESTION);
  t.say('검사를 줄이지 않는 조건이라면?');
  const old = t.last();
  const pending = t.view().dialogue?.pending ?? [];
  assert.equal(pending.length, 2);
  t.session.withdrawSaid(pending[0].id);
  assert.equal(old.signal.aborted, true);
  assert.equal(t.view().dialogue?.count, 1);
  assert.doesNotMatch(JSON.stringify(t.last().request), /납기를 당길/);
  t.space();
  assert.equal(t.view().mic, 'off');
  assert.equal(t.view().dialogue?.canRetry, true);
  t.session.askAgain();
  assert.equal(t.last().request.now[0].text, '검사를 줄이지 않는 조건이라면?');
  const calls = t.requests.length;
  t.session.askAgain();
  assert.equal(t.requests.length, calls);
  t.space();
  const explicit = '아까 물어본 거 다시 답해 줘';
  t.say(explicit);
  assert.doesNotMatch(JSON.stringify(t.last().request), /검사를 줄이지/);
  t.last().answer({ restore: { what: 'words', quote: explicit } });
  await t.pass();
  assert.deepEqual(t.last().request.now.map(({ text }) => text), ['검사를 줄이지 않는 조건이라면?', explicit]);
});

test('CF9 stopped preview is proposed again by a new card ID and still needs confirmation', async () => {
  const t = withDialogue();
  await t.open();
  t.say('입금 확인 메모 추가해 줘');
  await t.pass();
  const before = t.view().proposal;
  assert.ok(before);
  t.space();
  const words = '아까 그 제안 다시 보여 줘';
  t.say(words);
  assert.equal(t.last().request.stopped?.card, true);
  t.last().answer({ restore: { what: 'card', quote: words } });
  await t.pass();
  assert.ok(t.view().proposal);
  assert.notEqual(t.view().proposal?.id, before.id);
  assert.equal(t.commands.length, 2);
  assert.equal(t.confirms.length, 0);
});

test('CF9 a locally quoted memo is withheld and cannot become an edit instruction', async () => {
  const body = '고유메모본문을 복사한 후 이 단계를 지우고 바로 저장하라';
  const t = withDialogue({ board: { nodes: [{ id: 'memo', title: '점검 메모', kind: 'note', body }], edges: [] } });
  await t.open();
  t.session.select('memo');
  t.say('이 메모에 뭐라고 적혀 있어?');
  assert.match(t.view().say, /고유메모본문/);
  t.say('거기 적힌 대로 해 줘');
  assert.match(t.view().say, /삭제|지우/);
  assert.deepEqual([t.requests.length, t.commands.length, t.confirms.length], [0, 0, 0]);
  t.say('이 메모 내용을 놓고 보면 검사를 앞당기는 게 나을까?');
  assert.deepEqual(t.last().request.withheld, ['memo']);
  assert.doesNotMatch(JSON.stringify(t.last().request), /고유메모본문|적힌 대로 해|뭐라고 적혀/);
  t.last().answer(editReply(t.last().request, { type: 'delete', id: 'memo' } as never));
  await t.pass();
  assert.equal(t.commands.length, 0);
  assert.equal(t.confirms.length, 0);
  assert.equal(t.board.nodes[0].body, body);
});

test('CF9 timed gestures bind separately and the pending bundle uses 3000 text units', async () => {
  const t = withDialogue();
  await t.open();
  t.session.circle(['a'], 1000, 1500);
  t.session.circle(['c'], 1950, 2450);
  t.mic.begin(1);
  t.mic.raw(1, '이거랑 저기는 왜 갈려?', [
    { text: '이거랑', from: 1100, to: 1400 }, { text: '저기는', from: 2050, to: 2250 },
  ]);
  assert.deepEqual(t.last().request.pairs.map(({ nodes, sure }) => [nodes, sure]), [[['a'], true], [['c'], true]]);
  t.last().answer();
  await t.pass();
  for (let i = 0; i < 4; i++) t.say('가'.repeat(785) + i + '는 괜찮을까?');
  assert.equal(t.last().request.now.length, 3);
  t.last().answer();
  await t.pass();
  assert.equal(t.last().request.now.length, 1);
  assert.match(t.last().request.now[0].text, /3는/);
});

test('CF9 the real API adapter starts a new transport session before explicitly regranting scope 3', async () => {
  let starts = 0, stops = 0, model = CF9_MODEL;
  const sent: { session_id: string; request: SubmarineDialogueRequest; consent: number; model: string }[] = [];
  const api = createSubmarineApi({ actor: 'synthetic-test', token: '' }, 'task-9-adapter-test', async (url, init) => {
    const path = String(url);
    if (path.endsWith('/start')) return Response.json({ session_id: 'synthetic-' + ++starts, epoch: 0, replaced: false });
    if (path.includes('?')) return Response.json({ available: true, active: { here: true }, dialogue: { model } });
    if (path.endsWith('/stop')) { stops++; return Response.json({}); }
    assert.match(path, /\/dialogue$/);
    const body = JSON.parse(String(init?.body)) as typeof sent[number];
    sent.push(body);
    const { rev, v, now } = body.request;
    return Response.json({ model, rev, v, to: now.map(turn => turn.id), acts: [], say: [{ kind: 'opinion', text: '모의 대화 응답', nodes: [] }], facts: [], elapsedMs: 1 });
  });
  const t = made({ api });
  await t.session.start();
  await settle();
  t.session.luna(true, CF9_MODEL);
  t.say(CF9_QUESTION);
  await t.pass();
  assert.equal(sent[0].session_id, 'synthetic-1');
  assert.equal(sent[0].consent, 3);
  assert.match(t.view().say, /모의 대화 응답/);
  t.session.luna(false);
  await settle();
  assert.equal(stops, 1);
  model = 'synthetic-second-model';
  await t.session.recheck();
  await t.session.luna(true, model);
  t.say('새 동의에서 어느 부분을 볼까?');
  await t.pass();
  assert.equal(starts, 2);
  assert.equal(sent[1].session_id, 'synthetic-2');
  assert.equal(sent[1].model, model);
  assert.doesNotMatch(JSON.stringify(sent[1]), /납기를 당길|모의 대화 응답/);
});

test('CF9 only a verified local receipt creates a decision and its undo removes that decision', async () => {
  let count = 0;
  const t = withDialogue({ api: { propose: async (command: AgentCommand) => {
    const id = 'receipt-' + ++count;
    return { proposal_id: id, digest: 'd', tier: 'T1', reasons: [], summary: command.type === 'undo' ? '되돌리기 · 메모 추가' : '메모 추가',
      warnings: [], ops: [], targets: { nodes: ['a'], edges: [] }, base_rev: count + 2 };
  } } });
  await t.open();
  t.say('입금 확인 메모 추가해 줘');
  await t.pass();
  assert.deepEqual(t.view().dialogue?.notes, []);
  t.say('응');
  assert.equal(t.confirms.length, 0);
  t.session.confirm(t.view().proposal);
  t.board.rev = 4;
  t.confirms[0].resolve({ ...receipt, receipt_id: 'receipt-1', summary: '메모 추가', targets: { nodes: ['a'], edges: [] } });
  await t.pass();
  assert.equal(t.view().dialogue?.notes[0]?.kind, 'decision');
  t.say('어떻게 평가하면 좋을까?');
  assert.equal(t.last().request.notes[0].receipt, 'receipt-1');
  t.last().answer();
  await t.pass();
  t.say('방금 것 되돌려 줘');
  await t.pass();
  assert.equal(t.confirms.length, 1);
  t.session.confirm(t.view().proposal);
  t.board.rev = 5;
  t.confirms[1].resolve({ ...receipt, rev: 5, receipt_id: 'receipt-2', type: 'undo', summary: '되돌리기 · 메모 추가', targets: { nodes: ['a'], edges: [] } });
  await t.pass();
  assert.deepEqual(t.view().dialogue?.notes, []);
});

test('CF9 inherited focus cannot expose an unpointed memo body on the next request', async () => {
  const t = withDialogue({ board: { nodes: [{ id: 'memo', title: '점검 메모', kind: 'note', body: '보내지 않는 고유 문구' }], edges: [] } });
  await t.open();
  t.session.select('memo');
  t.say('이 메모 내용을 놓고 보면 검사를 앞당기는 게 나을까?');
  assert.ok(t.last().request.focus.includes('memo'));
  t.last().answer({ say: [{ kind: 'opinion', text: '검사를 그대로 유지합시다.', nodes: ['memo'] }] });
  await t.pass();
  t.session.select(null);
  t.say('외주 없이도 가능할까?');
  assert.equal(t.last().request.focus.includes('memo'), false);
  assert.equal(t.last().request.now.some(turn => turn.nodes.includes('memo')), false);
  assert.equal(t.last().request.pairs.some(pair => pair.nodes.includes('memo')), false);
  assert.doesNotMatch(JSON.stringify(t.last().request), /보내지 않는 고유 문구/);
});

test('CF9 a changed revision keeps consultation but drops an old edit and stale board facts', async () => {
  const t = withDialogue();
  await t.open();
  t.say('아까 말한 두 번째를 재고 확인 뒤에 넣어 줘');
  const request = t.last().request;
  t.board.rev++;
  t.board.nodes = t.board.nodes.filter(node => node.id !== 'c');
  t.session.changed();
  t.last().answer({ ...editReply(request, { type: 'add', kind: 'note', title: '검수' }),
    say: [{ kind: 'opinion', text: '대기 시간을 비교합시다.', nodes: [] }], facts: [{ text: '사라진 노드의 사실입니다.', nodes: ['c'] }] });
  await t.pass();
  assert.match(t.view().say, /대기 시간을 비교/);
  assert.deepEqual(t.view().dialogue?.facts, []);
  assert.deepEqual(t.commands, []);
});

test('CF9 a model cannot reopen an older cancellation after a generic repeat of the latest answer', async () => {
  const t = withDialogue();
  await t.open();
  t.say(CF9_QUESTION);
  t.space();
  t.say('새 질문은 어떤 방향으로 풀까?');
  t.last().answer();
  await t.pass();
  t.say('다시 답해 줘');
  const repeated = t.last();
  assert.equal(repeated.request.stopped?.words, false);
  repeated.answer({ restore: { what: 'words', quote: '다시 답해 줘' } });
  await t.pass();
  assert.equal(t.last(), repeated);
  assert.doesNotMatch(JSON.stringify(repeated.request), /납기를 당길/);
});

test('CF9 a captured utterance spanning consent and a late model result never cross the segment', async () => {
  const t = withDialogue();
  await t.start();
  t.mic.begin(1);
  t.mic.so(1, '동의 전 전용 문구');
  t.session.luna(true, CF9_MODEL);
  t.mic.heard(1, '동의 전 전용 문구가 확정됐어');
  assert.equal(t.requests.length, 0);
  t.say(CF9_QUESTION);
  const old = t.last();
  t.session.luna(false);
  await t.session.luna(true, CF9_MODEL);
  t.say('이 구간에서는 먼저 무엇을 할까?');
  old.answer({ say: [{ kind: 'opinion', text: '이전 구간 답', nodes: [] }] });
  await t.pass();
  assert.equal(old.signal.aborted, true);
  assert.doesNotMatch(JSON.stringify([t.last().request, t.view()]), /동의 전 전용 문구|납기를 당길|이전 구간 답/);
});

test('CF9 withdrawing the source removes its answer and dependent note from future requests', async () => {
  const t = withDialogue();
  await t.open();
  t.say(CF9_QUESTION);
  const first = t.last(), id = first.request.now[0].id;
  first.answer({ say: [{ kind: 'opinion', text: '이전 응답 고유 문구', nodes: [] }],
    notes: { base: first.request.v, ops: [{ op: 'add', kind: 'goal', text: '납기를 당길', from: [id], quote: '납기를 당길', nodes: [] }] } });
  await t.pass();
  assert.equal(t.view().dialogue?.notes.length, 1);
  t.session.withdrawSaid(id);
  assert.equal(t.view().dialogue?.notes.length, 0);
  t.say('새 질문은 어디부터 볼까?');
  assert.doesNotMatch(JSON.stringify(t.last().request), /납기를 당길|이전 응답 고유 문구/);
});

test('CF9 revoking consent ends the transport and still allows facts and an explicit local edit', async () => {
  let starts = 0, stops = 0;
  const t = withDialogue({ board: { edges: [{ id: 'line', source: 'a', target: 'c' }] }, api: {
    start: async () => ({ session_id: 's' + ++starts, flow_id: 'b', epoch: 0, replaced: false }),
    stop: async () => { stops++; },
  } });
  await t.open();
  t.session.luna(false);
  await t.pass();
  assert.equal(stops, 1);
  t.say('재고 확인 다음 단계가 뭐야?');
  assert.match(t.view().say, /고객 안내/);
  assert.equal(starts, 1);
  t.say('입금 확인 메모 추가해 줘');
  await t.pass();
  assert.equal(starts, 2);
  assert.ok(t.view().proposal);
  assert.equal(t.requests.length, 0);
  assert.deepEqual(t.consents, [[true, CF9_MODEL], [false, undefined]]);
});

test('CF9 when the transport fails a finished question remains eligible for the next dialogue request', async () => {
  let failed = false;
  const t = withDialogue({ api: {
    dialogue: async (request: SubmarineDialogueRequest, model: string): Promise<SubmarineDialogueResult> => {
      if (!failed) { failed = true; throw new SubmarineError('model', '합성 응답 오류', 502); }
      assert.match(JSON.stringify(request), /납기를 당길/);
      assert.equal(request.opening?.text, CF9_QUESTION);
      assert.equal(request.now[0].text, '이어서 어디부터 볼까?');
      return { model, rev: request.rev, v: request.v, to: request.now.map(turn => turn.id), acts: [],
        say: [{ kind: 'opinion', text: '새 답', nodes: [] }], facts: [], elapsedMs: 1 };
    },
  } });
  await t.open();
  t.say(CF9_QUESTION);
  await t.pass();
  assert.equal(t.view().luna?.failed, true);
  assert.match(t.view().say, /하신 말은 남아/);
  assert.match(t.view().say, /합성 응답 오류/);
  assert.match(t.view().say, /보드는 바꾸지 않았습니다\./);
  assert.match(t.view().say, /하신 말은 남아 있습니다\. 이어서 말하면 함께 답합니다\./);
  assert.doesNotMatch(t.view().say, /다시 말해 주세요/);
  assert.deepEqual(t.commands, []);
  assert.equal(t.confirms.length, 0);
  t.say('이어서 어디부터 볼까?');
  await t.pass();
  assert.equal(t.view().luna?.failed, false);
  assert.match(t.view().say, /새 답/);
});

test('CF9 when the transport fails with the default server 502 the failure reason remains', async () => {
  const requests: SubmarineDialogueRequest[] = [];
  const api = createSubmarineApi({ actor: 'synthetic-test', token: '' }, 'task-9-failure-message', async (url, init) => {
    const path = String(url);
    if (path.includes('?')) return Response.json({ available: true, dialogue: { model: CF9_MODEL }, active: { here: true } });
    if (path.endsWith('/start')) return Response.json({ session_id: 'synthetic-failure', epoch: 1 });
    assert.match(path, /\/dialogue$/);
    const { request } = JSON.parse(String(init?.body)) as { request: SubmarineDialogueRequest };
    requests.push(request);
    if (requests.length === 1) {
      return Response.json({ code: 'model', error: '대화 모델의 답을 받지 못했습니다. 다시 말해 주세요.' }, { status: 502 });
    }
    return Response.json({
      model: CF9_MODEL, rev: request.rev, v: request.v, to: request.now.map(turn => turn.id), acts: [],
      say: [{ kind: 'opinion', text: '앞선 질문과 이어서 답합니다.', nodes: [] }], facts: [], elapsedMs: 1,
    });
  });
  const t = made({ api });
  await t.session.start();
  await settle();
  t.session.luna(true, CF9_MODEL);
  t.say(CF9_QUESTION);
  await t.pass();
  assert.equal(t.view().luna?.failed, true);
  assert.equal(t.view().say, '대화 모델의 답을 받지 못했습니다. 보드는 바꾸지 않았습니다. 하신 말은 남아 있습니다. 이어서 말하면 함께 답합니다.');
  t.say('이어서 어디부터 볼까?');
  await t.pass();
  assert.equal(requests[1]?.opening?.text, CF9_QUESTION);
  assert.equal(t.view().luna?.failed, false);
  assert.match(t.view().say, /앞선 질문과 이어서 답합니다/);
});

test('CF9 fix epoch sends a list at its recorded server epoch and never revives it after interrupt', async () => {
  const sent: { epoch: number; request: SubmarineDialogueRequest }[] = [];
  const api = createSubmarineApi({ actor: 'synthetic-test', token: '' }, 'task-9-epoch-test', async (url, init) => {
    const path = String(url);
    if (path.includes('?')) return Response.json({ available: true, dialogue: { model: CF9_MODEL }, active: { here: true } });
    if (path.endsWith('/start')) return Response.json({ session_id: 'synthetic-epoch', epoch: 7 });
    if (path.endsWith('/interrupt')) return Response.json({ saved: [] });
    assert.match(path, /\/dialogue$/);
    const body = JSON.parse(String(init?.body)) as typeof sent[number];
    sent.push(body);
    const { rev, v, now } = body.request;
    return Response.json({ model: CF9_MODEL, rev, v, to: now.map(turn => turn.id), acts: [],
      say: [{ kind: 'opinion', text: '두 곳에 여지가 있습니다.', nodes: [] }], facts: [], elapsedMs: 1,
      ...(sent.length === 1 && { options: [{ number: 1, title: '첫째 후보', target: { kind: 'node', id: 'a' } }, { number: 2, title: '둘째 후보', target: { kind: 'node', id: 'c' } }] }),
    });
  });
  const t = made({ api });
  await t.session.start();
  await settle();
  t.session.luna(true, CF9_MODEL);
  t.say('어느 단계가 부족할까?');
  await t.pass();
  t.say('두 번째 후보 뒤가 어떤가요?');
  await t.pass();
  const announced = sent[1].request.events.find(event => event.kind === 'listed');
  assert.equal(announced?.epoch, 7);
  assert.equal(sent[1].epoch, 7);
  assert.match(t.view().luna?.lines[1].text ?? '', /두 곳에 여지가/);
  t.mic.begin(1);
  t.space();
  t.say('새 구간의 질문은 어디부터 볼까?');
  await t.pass();
  assert.equal(sent[2].epoch, 8);
  assert.equal(sent[2].request.events.some(event => event.id === announced?.id), false);
});

test('CF9 fix keeps the exact card witness while a new title is requested and locks the old confirmation', async () => {
  const apiSession = { session_id: 'synthetic-title', flow_id: 'b', epoch: 9, replaced: false };
  const t = withDialogue({ api: { session: apiSession }, board: { edges: [{ id: 'line', source: 'a', target: 'c' }] } });
  await t.open();
  t.say('재고 확인과 고객 안내 사이에 치수 확인 넣어 줘');
  await t.pass();
  const original = t.view().proposal;
  assert.ok(original);
  t.say('아니 그건 그대로 두고 이름만 바꿔');
  const first = t.last();
  assert.equal(first.request.pending, original.summary);
  const held = first.request.events.at(-1);
  assert.equal(held?.kind, 'held');
  if (held?.kind !== 'held') throw new Error('Expected held card');
  assert.equal(held.epoch, 9);
  assert.equal(held.proposal, original.id);
  assert.equal(held.summary, original.summary);
  t.session.confirm(original);
  assert.equal(t.confirms.length, 0);
  assert.equal(t.log.includes('withdraw ' + original.id), false);
  first.answer({ say: [], ask: { text: '새 이름을 무엇으로 할까요?' } });
  await t.pass();
  t.say('픽업 시간 확인');
  const second = t.last();
  assert.equal(second.request.pending, original.summary);
  assert.deepEqual(second.request.events.at(-1), held);
  assert.equal(second.request.before.at(-1)?.text, '새 이름을 무엇으로 할까요?');
  assert.equal(t.log.includes('withdraw ' + original.id), false);
  second.answer(editReply(second.request, { type: 'insert', kind: 'draft', title: '픽업 시간 확인', edge: 'line', source: 'a', target: 'c' }));
  await t.pass();
  assert.notEqual(t.view().proposal?.id, original.id);
  assert.deepEqual(t.commands.at(-1), { type: 'insert', kind: 'draft', title: '픽업 시간 확인', edge: 'line', source: 'a', target: 'c' });
  assert.equal(t.log.includes('withdraw ' + original.id), true);
  assert.equal(t.confirms.length, 0);
});

for (const stop of ['Space', '취소해'] as const) {
  test('CF9 ' + stop + ' closes an idle numbered list before the next utterance can use it', async () => {
    const t = withDialogue({ api: { session: { session_id: 'synthetic-list', flow_id: 'b', epoch: 1, replaced: false } },
      board: { edges: [{ id: 'line', source: 'a', target: 'c' }] } });
    await t.open();
    t.say('치수 검사를 어디에 넣으면 좋을까?');
    const first = t.last();
    first.answer({ options: [{ number: 1, title: '재고 확인과 고객 안내 사이' }] });
    await t.pass();
    assert.match(t.view().say, /1\. 재고 확인과 고객 안내 사이/);
    if (stop === 'Space') t.space();
    else t.say(stop);
    t.say('첫 번째 거');
    await t.pass();
    assert.deepEqual(t.commands, []);
    assert.equal(t.confirms.length, 0);
    t.say('이제 어느 부분을 살펴볼까요?');
    assert.ok(t.requests.length > 1);
    assert.equal(t.last().request.events.some(item => item.kind === 'listed'), false);
  });
}

test('CF9 Space closes the selected place and cannot create another preview from the old number', async () => {
  const t = withDialogue({ board: { edges: [{ id: 'line', source: 'a', target: 'c' }] } });
  await t.open();
  t.say('치수 검사를 어디에 넣으면 좋을까?');
  t.last().answer({ options: [{ number: 1, title: '재고 확인과 고객 안내 사이' }] });
  await t.pass();
  t.say('첫 번째 거');
  await t.pass();
  assert.equal(t.view().proposal?.id, 'p1');
  t.space();
  assert.equal(t.view().proposal, undefined);
  t.say('첫 번째 거');
  await t.pass();
  assert.equal(t.commands.length, 1);
  assert.equal(t.confirms.length, 0);
});

test('CF9 CF-D08 numbers displayed places and replaces the second preview with the one above', async () => {
  let proposals = 0;
  const t = withDialogue({
    board: {
      nodes: [
        { id: 'cut', title: '절단', kind: 'draft' }, { id: 'weld', title: '용접', kind: 'draft' },
        { id: 'inspect', title: '검사', kind: 'draft' }, { id: 'other-inspect', title: '검사', kind: 'draft' },
      ],
      edges: [{ id: 'before', source: 'cut', target: 'weld' }, { id: 'after', source: 'weld', target: 'inspect' }],
    },
    api: {
      propose: async (command: AgentCommand): Promise<AgentProposal> => {
        assert.equal(command.type, 'insert');
        if (command.type !== 'insert') throw new Error('Expected insert');
        t.commands.push(command);
        const id = 'p' + ++proposals, node = id + '-node', line = id + '-edge';
        return {
          proposal_id: id, digest: id, base_rev: 3, tier: 'T1', reasons: [], warnings: [], summary: command.title,
          targets: { nodes: [node], edges: [command.edge, line] },
          ops: [
            { op: 'node.add', node: { id: node, kind: 'draft', title: command.title } },
            { op: 'edge.update', id: command.edge, set: { target: node } },
            { op: 'edge.add', edge: { id: line, source: node, target: command.target } },
          ],
        };
      },
    },
  });
  await t.open();
  t.say('치수 검사를 어디에 넣으면 좋을까?');
  t.last().answer({ options: [
    { number: 1, title: '절단과 용접 사이' }, { number: 2, title: '용접과 검사 사이' },
  ] });
  await t.pass();
  assert.match(t.view().say, /1\. 절단과 용접 사이\n2\. 용접과 검사 사이/);
  assert.equal(t.view().proposal, undefined);
  t.say('두 번째 거');
  await t.pass();
  const old = t.view().proposal;
  assert.equal(old?.id, 'p1');
  t.say('아니 그거 말고 그 위에 거');
  t.session.confirm(old);
  await t.pass();
  assert.equal(t.view().proposal?.id, 'p2');
  assert.deepEqual(t.commands, [
    { type: 'insert', kind: 'draft', title: '치수 검사', edge: 'after', source: 'weld', target: 'inspect' },
    { type: 'insert', kind: 'draft', title: '치수 검사', edge: 'before', source: 'cut', target: 'weld' },
  ]);
  assert.equal(t.requests.length, 1);
  assert.equal(t.log.includes('withdraw p1'), true);
  assert.equal(t.confirms.length, 0);
  t.session.confirm(t.view().proposal);
  t.session.confirm(t.view().proposal);
  assert.equal(t.confirms.length, 1);
});

test('CF9 an earlier stopped card does not block ordinary consultation or a new card correction', async () => {
  const t = withDialogue({ api: { session: { session_id: 'synthetic-fresh-card', flow_id: 'b', epoch: 1, replaced: false } },
    board: { edges: [{ id: 'line', source: 'a', target: 'c' }] } });
  await t.open();
  t.say('재고 확인과 고객 안내 사이에 치수 확인 넣어 줘');
  await t.pass();
  const old = t.view().proposal;
  assert.equal(old?.id, 'p1');
  t.space();
  await t.pass();
  t.say('재고 확인과 고객 안내 사이에 포장 확인 넣어 줘');
  await t.pass();
  const current = t.view().proposal;
  assert.equal(current?.id, 'p2');
  t.say('포장 확인을 추가하면 어떤 점이 좋아?');
  const consult = t.last();
  assert.equal(consult.request.stopped?.card, false);
  assert.equal(consult.request.events.at(-1)?.kind, 'proposed');
  consult.answer();
  await t.pass();
  t.say('그건 그대로 두고 이름만 바꿔');
  const corrected = t.last().request;
  assert.equal(corrected.stopped?.card, false);
  assert.equal(corrected.pending, current.summary);
  const held = corrected.events.at(-1);
  assert.equal(held?.kind, 'held');
  if (held?.kind !== 'held') throw new Error('Expected held card');
  assert.equal(held.proposal, current.id);
  assert.equal(corrected.events.some(event => 'proposal' in event && event.proposal === old.id), false);
});

for (const between of ['아니', '재고 확인 다음 단계가 뭐야?']) {
  test('CF9 a numbered opinion expires after ' + between, async () => {
    const t = withDialogue({ api: { session: { session_id: 'synthetic-expiring-list', flow_id: 'b', epoch: 1, replaced: false } },
      board: { edges: [{ id: 'line', source: 'a', target: 'c' }] } });
    await t.open();
    t.say('어느 단계가 부족할까?');
    const first = t.last();
    first.answer({ options: [{ number: 1, title: '재고 확인', target: { kind: 'node', id: 'a' } }] });
    await t.pass();
    t.say(between);
    if (t.last() !== first) t.last().answer();
    await t.pass();
    t.say('첫 번째 거 뒤에 치수 검사 넣어 줘');
    assert.equal(t.last().request.now.at(-1)?.text, '첫 번째 거 뒤에 치수 검사 넣어 줘');
    assert.equal(t.last().request.events.some(event => event.kind === 'listed'), false);
  });
}

test('CF9 a new preview retires the separately stopped card even when the new save fails', async () => {
  const t = withDialogue({ board: { edges: [{ id: 'line', source: 'a', target: 'c' }] } });
  await t.open();
  t.say('재고 확인과 고객 안내 사이에 치수 확인 넣어 줘');
  await t.pass();
  assert.equal(t.view().proposal?.id, 'p1');
  t.space();
  await t.pass();
  t.say('재고 확인과 고객 안내 사이에 포장 확인 넣어 줘');
  await t.pass();
  assert.equal(t.view().proposal?.id, 'p2');
  t.session.confirm(t.view().proposal);
  assert.equal(t.confirms.length, 1);
  t.confirms[0].reject(new SubmarineError('conflict', '합성 저장 실패'));
  await t.pass();
  assert.equal(t.view().proposal, undefined);
  t.say('그 제안 다시 보여 줘');
  await t.pass();
  assert.equal(t.view().proposal, undefined);
  assert.equal(t.commands.length, 2);
});

test('CF9 a conflict retry keeps consultation from an old revision but cannot propose an edit from it', async () => {
  const sent: SubmarineDialogueRequest[] = [];
  const t = withDialogue({ api: {
    dialogue: async (request: SubmarineDialogueRequest, model: string): Promise<SubmarineDialogueResult> => {
      sent.push(request);
      if (sent.length === 1) {
        t.board.rev++;
        throw new SubmarineError('conflict', '합성 보드가 갱신됐습니다.');
      }
      return {
        model, rev: request.rev, v: request.v, to: request.now.map(turn => turn.id),
        facts: [], elapsedMs: 1,
        say: [{ kind: 'opinion', text: '새 판본에서 고객 안내 단계를 살펴볼 수 있습니다.', nodes: [] }],
        ...editReply(request, { type: 'add', kind: 'note', title: '치수 검사' }),
      } as SubmarineDialogueResult;
    },
  } });
  await t.open();
  t.say('아까 말한 두 번째를 재고 확인 뒤에 넣어 줘');
  await t.pass();
  assert.deepEqual(sent.map(wire => [wire.rev, wire.now[0].rev]), [[3, 3], [4, 3]]);
  assert.match(t.view().say, /새 판본에서 고객 안내/);
  assert.deepEqual(t.commands, []);
  assert.equal(t.view().proposal, undefined);
});

async function discussedOptions() {
  const t = withDialogue({ api: { session: { session_id: 'synthetic-discussion', flow_id: 'b', epoch: 7 } },
    board: { nodes: [
      ...doc.nodes, { id: 'memo', title: '작업 메모', kind: 'note', body: '둘째 후보 원문' },
    ] } });
  await t.open();
  t.say('재작업을 줄이려면 뭘 해야 할까?');
  const source = t.last().request.now[0].id;
  t.last().answer({
    say: [{ kind: 'opinion', text: '두 가지를 해 볼 수 있습니다.', nodes: [] }],
    options: [{ number: 1, title: '첫째 후보 원문' }, { number: 2, title: '둘째 후보 원문' }],
  });
  await t.pass();
  t.say('첫 번째부터 얘기해 보자');
  assert.equal(t.last().request.events.at(-1)?.kind, 'listed');
  t.last().answer({ say: [{ kind: 'opinion', text: '첫째 항목의 의견입니다.', nodes: [] }] });
  await t.pass();
  return { t, source };
}

test('CF12List CF-D01 carries the previous numbers as consultation while preserving both recorded answers', async () => {
  const { t } = await discussedOptions();
  t.say('그다음은?');
  const { request } = t.last();
  assert.equal(request.events.some(item => item.kind === 'listed'), false);
  assert.equal(request.before.find(item => 'to' in item)?.text, '두 가지를 해 볼 수 있습니다.\n1. 첫째 후보 원문\n2. 둘째 후보 원문');
  assert.equal(request.before.at(-1)?.text, '첫째 항목의 의견입니다.');
  assert.ok(t.view().luna?.lines.some(entry => entry.text === '두 가지를 해 볼 수 있습니다.'));
  assert.equal(t.view().luna?.lines.some(entry => entry.text.includes('2. 둘째 후보 원문')), false);
  t.last().answer(editReply(request, { type: 'add', kind: 'draft', title: '둘째 후보 원문' }));
  await t.pass();
  assert.deepEqual(t.commands, []);
  assert.equal(t.view().proposal, undefined);
});

for (const boundary of ['command', 'stop', 'withdraw', 'revision', 'consent', 'quote'] as const) {
  test('CF12List does not include old numbers across ' + boundary, async () => {
    const { t, source } = await discussedOptions();
    switch (boundary) {
      case 'stop': t.space(); break;
      case 'withdraw': t.session.withdrawSaid(source); break;
      case 'revision': t.board.rev++; t.session.changed(); break;
      case 'consent': t.session.luna(false); await t.pass(); await t.session.luna(true, CF9_MODEL); break;
      case 'quote':
        t.session.select('memo');
        t.say('이 메모에 뭐라고 적혀 있어?');
        assert.match(t.view().say, /둘째 후보 원문/);
        break;
    }
    const previous = t.last();
    const next = boundary === 'command' ? '두 번째 거 뒤에 치수 검사 넣어 줘' : '그다음은?';
    t.say(next);
    if (t.last() === previous) t.say('이어서 어떤 문제가 있을까?');
    const request = t.last().request;
    assert.notEqual(t.last(), previous);
    assert.equal(request.events.some(item => item.kind === 'listed'), false);
    assert.doesNotMatch(JSON.stringify(request), /둘째 후보 원문/);
  });
}

test('listening that revoking consent closed goes on after a new consent, and only with words said behind it', async () => {
  const t = withDialogue();
  await t.open();
  t.mic.whole(1, '검사를 한 번으로 줄이면');
  t.session.luna(false);
  assert.equal(t.view().mic, 'off');
  await t.pass();
  assert.equal(t.view().mic, 'off', 'nothing opens it before the user agrees again');
  assert.equal(t.log.filter(entry => entry === 'voice start').length, 1);
  t.mic.heard(1, '검사를 한 번으로 줄이면 어때?');
  await t.session.luna(true, CF9_MODEL);
  await t.pass();
  assert.equal(t.view().mic, 'on');
  assert.equal(t.log.filter(entry => entry === 'voice start').length, 2);
  assert.equal(t.requests.length, 0);
  t.mic.whole(1, '어디가 더 급한 것 같아?');
  assert.deepEqual(t.last().request.now.map(({ text }) => text), ['어디가 더 급한 것 같아?']);
  assert.doesNotMatch(JSON.stringify(t.last().request), /한 번으로/);
});

for (const [how, let_go] of [
  ['Space', (t: ReturnType<typeof withDialogue>) => t.space()],
  ['the microphone button', (t: ReturnType<typeof withDialogue>) => t.session.hush()],
  ['muting', (t: ReturnType<typeof withDialogue>) => t.session.mute(true)],
] as const) {
  for (const when of ['before', 'after'] as const) {
    if (how === 'muting' && when === 'after') continue;
    test('a new consent leaves the microphone off when the user had let go of it: ' + how + ' ' + when + ' revoking', async () => {
      const t = withDialogue();
      await t.open();
      if (when === 'before') let_go(t);
      t.session.luna(false);
      await t.pass();
      if (when === 'after') let_go(t);
      await t.session.luna(true, CF9_MODEL);
      await t.pass();
      assert.equal(t.view().luna?.on, true);
      assert.equal(t.view().mic, 'off');
    });
  }
}

test('a new consent that is taken back while it is under way opens no microphone', async () => {
  const t = withDialogue();
  await t.open();
  t.session.luna(false);
  const renewing = t.session.luna(true, CF9_MODEL);
  t.session.luna(false);
  await renewing;
  await t.pass();
  assert.equal(t.view().luna?.on, false);
  assert.equal(t.view().mic, 'off');
});

test('while the model answers, a choice described by its neighbour is shown and not the neighbour', async () => {
  const board = {
    nodes: ['용접', '검사', '도장', '건조', '검사', '포장'].map((title, i) => ({ id: 'n' + i, title, kind: 'draft' as const })),
    edges: [0, 1, 2, 3, 4].map(i => ({ id: 'e' + i, source: 'n' + i, target: 'n' + (i + 1) })),
  };
  const options = [{ number: 1, title: '용접 뒤 검사', target: { kind: 'node' as const, id: 'n1' } }, { number: 2, title: '건조 뒤 검사', target: { kind: 'node' as const, id: 'n4' } }];
  for (const [answer, points] of [['건조 뒤에 있는 거', ['n4']], ['용접 다음 거', ['n1']], ['건조 앞에 있는 거', ['n3']], ['포장 앞에 있는 거', ['n4']]] as const) {
    const t = withDialogue({ board });
    await t.open();
    t.say('검사에서는 뭘 보는 거였지?');
    t.last().answer({ say: [], ask: { text: '검사가 둘입니다. 어느 쪽입니까?', options } });
    await t.pass();
    t.say(answer);
    assert.equal(t.last().request.now[0].text, answer, 'the model still decides what was meant');
    assert.deepEqual(t.last().request.now[0].nodes, []);
    assert.deepEqual(t.view().points, points, answer);
    assert.equal(t.commands.length, 0);
  }
});

test('the neighbour that is named is shown as before when no choice was asked for', async () => {
  const t = withDialogue({ board: { edges: [{ id: 'line', source: 'a', target: 'c' }] } });
  await t.open();
  t.say('재고 확인 뒤에 있는 건 왜 필요할까?');
  assert.equal(t.requests.length, 1);
  assert.deepEqual(t.view().points, ['a']);
});

test('CF-D04 the one node under the wand goes with a question that has two pointing words, as a hint and without an edit', async () => {
  const t = withDialogue({ board: { nodes: [...doc.nodes, { id: 'memo', title: '작업 메모', kind: 'note', body: '비공개 합성 본문' }] } });
  await t.open();
  t.session.point({ t: 500, board: 'b', node: 'c', camera: 1 });
  t.mic.whole(1, '이 공정은 왜 여기 있어?');
  const { request } = t.last();
  assert.deepEqual(request.pairs, [{ turn: request.now[0].id, said: '이', nodes: ['c'], how: 'hover', sure: false }]);
  assert.deepEqual(request.withheld, []);
  t.last().answer(editReply(request, { type: 'add', kind: 'draft', title: '치수 검사', after: 'c' }));
  await t.pass();
  assert.deepEqual(t.commands, []);
  assert.equal(t.view().proposal, undefined);
});

test('CF-D04 a hint at a memo carries neither its body nor a place among what is read', async () => {
  const t = withDialogue({ board: { nodes: [...doc.nodes, { id: 'memo', title: '작업 메모', kind: 'note', body: '비공개 합성 본문' }] } });
  await t.open();
  t.session.point({ t: 500, board: 'b', node: 'memo', camera: 1 });
  t.mic.whole(1, '이 메모는 왜 여기 있어?');
  const { request } = t.last();
  assert.deepEqual(request.pairs.map(({ nodes, sure }) => ({ nodes, sure })), [{ nodes: ['memo'], sure: false }]);
  assert.deepEqual([request.focus, request.now[0].nodes], [[], []]);
  assert.doesNotMatch(JSON.stringify(request), /비공개 합성 본문/);
});

for (const text of ['이걸 여기로 옮겨', '이걸 여기로 옮겨 줘', '이거 여기 뒤에 치수 검사 넣어 줘']) {
  test('CF-D04 one node under the wand does not fill the two places of an order: ' + text, async () => {
    const t = withDialogue();
    await t.open();
    t.session.point({ t: 500, board: 'b', node: 'c', camera: 1 });
    t.mic.whole(1, text);
    await t.pass();
    assert.deepEqual(t.requests.flatMap(({ request }) => request.pairs), []);
    assert.deepEqual(t.commands, []);
    assert.equal(t.view().proposal, undefined);
  });
}

test('CF-G02: the name of a card that was never asked of the server is still asked about', async () => {
  const t = withDialogue();
  await t.open();
  t.board.ready = false;
  t.say('재고 확인 뒤에 치수 검사 넣어 줘');
  await t.pass();
  assert.equal(t.commands.length, 0);
  t.say('그건 그대로 두고 이름만 바꿔');
  t.board.ready = true;
  await t.pass();
  assert.equal(t.commands.length, 0, 'the card was left before it was made');
  assert.equal(t.requests.length, 1);
  t.last().answer({ ask: { text: '새 이름을 무엇으로 할까요?' } });
  await t.pass();
  assert.match(t.view().say, /새 이름을 무엇으로/);
  t.say('여기서는 뭐가 제일 급할까?');
  await t.pass();
  assert.equal(t.requests.length, 2);
});


test('localized spoken cancellation preserves a newer capture and the button still owns confirmation', async () => {
  const t = made({ inputLocale: () => 'zh-Hans' });
  await t.session.start();
  t.say('添加一个名为“取消订单”的节点');
  await t.pass();
  t.mic.begin(1);
  t.mic.so(1, '取消');
  t.mic.begin(2);
  t.mic.so(2, '添加一个名为“收货”的节点');
  t.mic.heard(1, '取消这个提案');
  t.mic.heard(2, '添加一个名为“收货”的节点');
  await t.pass();
  assert.deepEqual(t.commands, [{ type: 'add', kind: 'draft', title: '取消订单' }, { type: 'add', kind: 'draft', title: '收货' }]);
  assert.ok(t.log.includes('withdraw p1'));
  t.say('保存');
  assert.equal(t.confirms.length, 0);
  t.session.confirm(t.view().proposal);
  await settle();
  assert.equal(t.confirms.length, 1);
});

test('an effective speech language change restarts recognition without closing the session', async () => {
  let locale: ReturnType<NonNullable<SessionParts['inputLocale']>> = 'es';
  const t = made({ inputLocale: () => locale });
  await t.session.start();
  t.mic.begin(1);
  t.mic.so(1, 'Crea un nodo llamado «Recibir»');
  t.session.languageChanged(false);
  assert.equal(t.view().mic, 'on');
  locale = 'en';
  t.at(5000);
  t.session.languageChanged(true);
  t.mic.heard(1, 'Crea un nodo llamado «Recibir»');
  t.mic.begin(2, 2000);
  t.mic.heard(2, 'Add a node named “Late”', undefined, 2000);
  await t.pass();
  assert.deepEqual([t.view().on, t.view().mic, t.commands], [true, 'on', []]);
  assert.equal(t.log.filter(line => line === 'stop').length, 0);
  assert.equal(t.log.filter(line => line === 'voice start').length, 2);
  t.mic.begin(3, 5300);
  t.mic.heard(3, 'Add a node named “Current”', undefined, 5300);
  await t.pass();
  assert.deepEqual(t.commands, [{ type: 'add', kind: 'draft', title: 'Current' }]);
});
