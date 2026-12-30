import assert from 'node:assert/strict';
import test from 'node:test';
import type { AgentCommand, AgentProposal } from '@aflow/core';
import { SubmarineError } from './submarineApi.ts';
import { createSubmarineSession, type SessionParts } from './submarineSession.ts';
import { createSubmarineVoice, type SpeechEvent, type VoiceTransport } from './submarineVoice.ts';

const settle = async () => { for (let i = 0; i < 60; i++) await Promise.resolve(); };

/** The real voice and the real session. Only the microphone, the recogniser and the clock are stand-ins. */
function made(api: object = {}) {
  const commands: AgentCommand[] = [], log: string[] = [], locks: string[] = [];
  let hear!: (samples: Float32Array) => void, clock = 0, next: SpeechEvent[] = [], hold: ((events: SpeechEvent[]) => void) | undefined, late = false;
  const transport: VoiceTransport = {
    state: async () => ({ ready: true }), start: async () => ({ id: 'v', sampleRate: 16000 }), cancel: () => { log.push('cancelled'); },
    send: async () => { const events = next; next = []; return late ? new Promise((done) => { hold = () => done(events); }) : events; },
  };
  const session = createSubmarineSession({
    api: { status: async () => ({ enabled: true, available: true }), start: async () => ({}), stop: async () => {}, withdraw: async () => {}, interrupt: async () => { log.push('interrupt'); return { saved: [] }; }, confirm: async () => { log.push('confirm'); return new Promise(() => {}); },
      propose: async (command: AgentCommand) => { commands.push(command); return { proposal_id: 'p' + commands.length, digest: 'd', tier: 'T1', reasons: [], summary: '미리보기', warnings: [], ops: [], targets: { nodes: [], edges: [] }, base_rev: 1 } as AgentProposal; }, ...api } as unknown as SessionParts['api'],
    voice: (events) => createSubmarineVoice({ ...events, transport, now: () => clock, openMicrophone: async (samples) => { log.push('opened'); hear = samples; return { mute: () => {}, release: () => { log.push('released'); } } as never; } }),
    lock: { set: (phase) => { locks.push(phase); return true; }, onStop: () => () => {} }, board: () => ({ id: 'b', rev: 1, ready: true, nodes: [{ id: 'a', title: '재고 확인', kind: 'draft' }] }),
    refresh: async () => { log.push('refresh'); return true; }, now: () => clock, wait: () => Promise.resolve(),
  });
  /** A tenth of a second of sound, and what the recogniser makes of it. */
  const piece = async (...events: SpeechEvent[]) => { next = events; clock += 100; hear(new Float32Array(1600).fill(.2)); await settle(); };
  const so = (utterance: number, rev: number, text: string): SpeechEvent => ({ type: 'partial', utterance, rev, text, words: [], settled: 0, from: 0, to: 100 });
  const heard = (utterance: number, text: string): SpeechEvent => ({ type: 'heard', utterance, text, words: [], from: 0, to: 100 });
  const begin = (utterance: number): SpeechEvent => ({ type: 'start', utterance, at: 0 }), end = (utterance: number): SpeechEvent => ({ type: 'end', utterance, at: 100 });
  return { session, commands, log, locks, view: () => session.view(), piece, so, heard, begin, end, delay: () => { late = true; }, arrive: async () => { late = false; hold?.([]); await settle(); } };
}

test('sound alone, sentence after sentence, reaches the session: words first, then one order each', async () => {
  const t = made();
  await t.session.start();
  await settle();
  assert.equal(t.view().mic, 'on');
  await t.piece(t.begin(1));
  assert.equal(t.view().speaking, true);
  await t.piece(t.so(1, 1, '입금 확인'));
  assert.equal(t.session.sound.view().text, '입금 확인');
  await t.piece(t.so(1, 2, '입금 확인 메모 추가'));
  assert.equal(t.commands.length, 0);
  await t.piece(t.end(1));
  assert.equal(t.session.sound.view().settling, true);
  await t.piece(t.heard(1, '입금 확인 메모 추가해 줘.'));
  assert.deepEqual(t.commands, [{ type: 'add', kind: 'note', title: '입금 확인' }]);
  assert.equal(t.view().phase, 'confirm');
  await t.piece(t.begin(2), t.so(2, 1, '취소'), t.end(2), t.heard(2, '취소해 줘'));
  assert.equal(t.view().phase, 'idle');
  await t.piece(t.begin(3), t.so(3, 1, '재고 확인 이름을'), t.end(3), t.heard(3, '재고 확인 이름을 재고 보기로 바꿔 줘'));
  assert.equal(t.commands.length, 2);
  assert.ok(!t.log.includes('confirm'));
  assert.equal(t.log.filter((entry) => entry === 'opened').length, 1, 'the microphone was opened once');
});

test('stopped while an answer of the recogniser is on its way: it brings nothing, and the microphone is let go', async () => {
  const t = made();
  await t.session.start();
  await settle();
  await t.piece(t.begin(1), t.so(1, 1, '입금 확인 메모'));
  t.delay();
  await t.piece(t.heard(1, '입금 확인 메모 추가해 줘'), t.begin(2));
  t.session.stop();
  assert.ok(t.log.includes('released') && t.log.includes('interrupt'));
  await t.arrive();
  assert.equal(t.commands.length, 0);
  assert.equal(t.view().mic, 'off');
  assert.equal(t.view().speaking, false);
  assert.equal(t.view().phase, 'idle');
});

test('the first question about a target holds the board, like every later one', async () => {
  const t = made();
  await t.session.start();
  t.session.send('이거 이름을 예약금 확인으로 바꿔 줘');
  assert.equal(t.view().phase, 'ask');
  assert.equal(t.locks.at(-1), 'ask');
  t.session.stop();
  await settle();
  assert.equal(t.view().phase, 'idle');
  assert.equal(t.locks.at(-1), 'idle');
});

test('leaving before the server answered does not leave a session behind', async () => {
  const calls: string[] = [];
  let answer!: (value: object) => void;
  const t = made({ start: () => { calls.push('start'); return new Promise((done) => { answer = done; }); }, stop: async () => { calls.push('stop'); } });
  const starting = t.session.start();
  await settle();
  t.session.leave();
  await settle();
  assert.deepEqual(calls, ['start'], 'there is no session to end yet');
  answer({});
  await starting;
  await settle();
  assert.deepEqual(calls, ['start', 'stop']);
  assert.equal(t.view().on, false);
});

test('when neither the save nor the stop got an answer, the board is read again and nothing is claimed before', async () => {
  const lost = async () => { throw new SubmarineError('offline', '서버에 연결할 수 없습니다.'); };
  const t = made({ confirm: lost, interrupt: lost });
  await t.session.start();
  t.session.send('입금 확인 메모 추가해 줘');
  await settle();
  t.session.confirm(t.view().proposal);
  await settle();
  assert.equal(t.view().phase, 'confirm', 'it may be sent again: the server saves it once');
  t.session.cancel(t.view().proposal ?? t.view());
  await settle();
  assert.ok(t.log.includes('refresh'));
  assert.equal(t.view().phase, 'idle');
  assert.doesNotMatch(t.view().say, /그대로입니다|저장했습니다/);
});

test('turning it off reaches the server later when the first try was lost', async () => {
  const calls: string[] = [];
  let lost = 2;
  const t = made({
    start: async () => { calls.push('start'); return {}; },
    stop: async () => { calls.push('stop'); if (lost-- > 0) throw new SubmarineError('offline', ''); },
    status: async () => { calls.push('status'); return { enabled: true, available: true, active: { flow_id: 'b', here: true, started_at: '' } }; },
  });
  await t.session.start();
  await settle();
  calls.length = 0;
  t.session.leave();
  await settle();
  assert.equal(t.view().on, false);
  assert.deepEqual(calls, ['stop', 'status', 'start', 'stop', 'status', 'start', 'stop']);
});
