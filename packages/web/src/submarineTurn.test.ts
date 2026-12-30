import assert from 'node:assert/strict';
import test from 'node:test';
import type { AgentProposal, AgentReceipt } from '@aflow/core';
import { createTrail } from './submarineTrail.ts';
import { aimAt, hovers, idle, lockPhase, step, type BoardView, type Effect, type Pointing, type Turn, type TurnEvent, type Utterance } from './submarineTurn.ts';

const node = (id: string, title: string, kind = 'draft') => ({ id, title, kind });
const board: BoardView = { id: 'flow', nodes: [node('cake', '케이크 예약 받기'), node('memo', '입금 확인', 'note'), node('ship', '출고 지시'), node('ra', '검토'), node('rb', '검토')] };
const at = (id: string, from: number, to: number, kind: Pointing['kind'] = 'hover'): Pointing => ({ kind, board: 'flow', from, to, nodes: [id] });
const said = (text: string, pointing: Pointing[] = [], more: Partial<Utterance> = {}): TurnEvent =>
  ({ type: 'utterance', utterance: { text, board: 'flow', from: 1000, to: 3000, pointing, ...more } });
const proposal = (id: string, nodes: string[] = []): AgentProposal =>
  ({ proposal_id: id, digest: 'd-' + id, tier: 'T1', reasons: [], summary: '미리보기 ' + id, warnings: [], ops: [], targets: { nodes, edges: [] }, base_rev: 1 });
const receipt = (id: string, nodes: string[] = []): AgentReceipt =>
  ({ receipt_id: id, flow_id: 'flow', rev: 2, type: 'add', summary: '메모 추가 · 입금 확인', targets: { nodes, edges: [] }, applied_at: '' });

/** Runs events one after another and keeps every effect. */
function play(events: (TurnEvent | ((state: Turn) => TurnEvent))[], from: Turn = idle, on: BoardView = board) {
  let state = from;
  const effects: Effect[] = [];
  for (const event of events) {
    const next = step(state, typeof event === 'function' ? event(state) : event, on);
    state = next.state;
    effects.push(...next.effects);
  }
  return { state, effects };
}
const proposed = (id: string, nodes?: string[]) => (state: Turn): TurnEvent => ({ type: 'proposed', epoch: state.epoch, proposal: proposal(id, nodes) });
const confirm = (id: string): TurnEvent => ({ type: 'confirm', proposalId: id });
const applied = (id: string, nodes?: string[]) => (state: Turn): TurnEvent => ({ type: 'applied', epoch: state.epoch, receipt: receipt(id, nodes) });
const commands = (effects: Effect[]) => effects.flatMap(effect => effect.type === 'propose' ? [effect.command] : []);

test('the first demo, one sentence after another', () => {
  let run = play([said('입금 확인 메모 추가해 줘')]);
  assert.deepEqual(commands(run.effects), [{ type: 'add', kind: 'note', title: '입금 확인' }]);
  assert.equal(run.state.phase, 'proposing');
  run = play([proposed('p1'), confirm('p1'), applied('r1', ['memo'])], run.state);
  assert.deepEqual(run.effects.map(effect => effect.type), ['apply']);
  assert.equal(run.state.phase, 'idle');

  run = play([said('이거 이름을 예약금 확인으로 바꿔 줘', [at('memo', 900, 1900)])], run.state);
  assert.deepEqual(commands(run.effects), [{ type: 'rename', id: 'memo', title: '예약금 확인' }]);
  run = play([proposed('p2'), confirm('p2'), applied('r2')], run.state);
  run = play([said('이거 뒤에 제작 일정 잡기 추가해 줘', [at('memo', 900, 1900)])], run.state);
  assert.deepEqual(commands(run.effects), [{ type: 'add', kind: 'draft', title: '제작 일정 잡기', after: 'memo' }]);
  run = play([proposed('p3'), confirm('p3'), applied('r3')], run.state);
  run = play([said('여기서 저기로 이어 줘', [at('cake', 900, 1500), at('memo', 1900, 2500)])], run.state);
  assert.deepEqual(commands(run.effects), [{ type: 'connect', source: 'cake', target: 'memo' }]);
  run = play([proposed('p4'), confirm('p4'), applied('r4')], run.state);
  run = play([said('방금 것 되돌려 줘')], run.state);
  assert.deepEqual(commands(run.effects), [{ type: 'undo' }]);
  run = play([proposed('p5'), confirm('p5'), applied('r5'), said('다시 실행')], run.state);
  assert.deepEqual(commands(run.effects), [{ type: 'redo' }]);
});

test('"거기 말고 여기" keeps the order and changes only its target', () => {
  const start = play([said('이거 이름을 예약금 확인으로 바꿔 줘', [at('cake', 900, 1900)])]);
  for (const before of [start, play([proposed('p1')], start.state)]) {
    const run = play([said('아니 거기 말고 여기', [at('memo', 5000, 5900, 'circle')], { from: 5000, to: 6500 })], before.state);
    assert.deepEqual(commands(run.effects), [{ type: 'rename', id: 'memo', title: '예약금 확인' }]);
    assert.ok(run.state.epoch > before.state.epoch);
    // The old preview is gone, and a late answer for it does not come back.
    const late = play([{ type: 'proposed', epoch: before.state.epoch, proposal: proposal('old') }, confirm('old')], run.state);
    assert.equal(late.state.phase, 'proposing');
    assert.ok(!late.effects.some(effect => effect.type === 'apply'));
  }
});

test('a shake or a circle stops first, and a circle alone changes no target', () => {
  const start = play([said('이거 이름을 예약금 확인으로 바꿔 줘', [at('cake', 900, 1900)]), proposed('p1')]);
  const shaken = play([{ type: 'shake' }], start.state);
  assert.equal(shaken.state.phase, 'retarget');
  assert.deepEqual(shaken.effects.map(effect => effect.type), ['withdraw']);
  assert.equal(play([confirm('p1')], shaken.state).effects.length, 0);
  // After a shake the question is where, so the circle answers it.
  assert.deepEqual(commands(play([{ type: 'circle', nodes: ['memo'] }], shaken.state).effects), [{ type: 'rename', id: 'memo', title: '예약금 확인' }]);

  const circled = play([{ type: 'circle', nodes: ['memo'] }], start.state);
  assert.equal(circled.state.phase, 'retarget');
  assert.deepEqual(commands(circled.effects), []);
  assert.deepEqual(circled.state.options.map(option => option.id), ['memo']);
  assert.deepEqual(commands(play([said('거기 말고 여기', [], { from: 9000, to: 9500 })], circled.state).effects), [{ type: 'rename', id: 'memo', title: '예약금 확인' }]);
  assert.deepEqual(commands(play([{ type: 'resume' }], circled.state).effects), [{ type: 'rename', id: 'cake', title: '예약금 확인' }]);
  // A circle around what is already aimed at, or around nothing, is no correction.
  for (const nodes of [['cake'], []]) assert.equal(play([{ type: 'circle', nodes }], start.state).state.phase, 'preview');
});

test('an unclear new target is asked for once and nothing is saved', () => {
  const start = play([said('이거 뒤에 포장 추가해 줘', [at('cake', 900, 1900)]), proposed('p1')]);
  const where = play([said('거기 말고')], start.state);
  assert.equal(where.state.phase, 'retarget');
  assert.deepEqual(commands(where.effects), []);
  const two = play([{ type: 'circle', nodes: ['memo', 'ship'] }], start.state);
  assert.deepEqual(two.state.options.map(option => option.id), ['memo', 'ship']);
  assert.deepEqual(commands(two.effects), []);
  assert.deepEqual(commands(play([{ type: 'choose', id: 'ship' }], two.state).effects), [{ type: 'add', kind: 'draft', title: '포장', after: 'ship' }]);
  assert.deepEqual(commands(play([said('아니, 케이크 예약 받기 말고 출고 지시 뒤에')], start.state).effects), [{ type: 'add', kind: 'draft', title: '포장', after: 'ship' }]);
});

test('a line asks which end to move unless it was said', () => {
  const start = play([said('여기서 저기로 이어 줘', [at('cake', 900, 1500), at('memo', 1900, 2500)]), proposed('p1')]);
  const asked = play([said('거기 말고 여기', [at('ship', 5000, 5900, 'circle')], { from: 5000, to: 6500 })], start.state);
  assert.deepEqual(asked.state.options.map(option => option.id), ['from', 'to']);
  assert.deepEqual(commands(play([{ type: 'choose', id: 'to' }], asked.state).effects), [{ type: 'connect', source: 'cake', target: 'ship' }]);
  const told = play([said('아니 시작은 여기', [at('ship', 5000, 5900, 'circle')], { from: 5000, to: 6500 })], start.state);
  assert.deepEqual(commands(told.effects), [{ type: 'connect', source: 'ship', target: 'memo' }]);
});

test('pointing is matched by the time of each word', () => {
  const words = [{ text: '이거', from: 4000, to: 4300 }, { text: '이름을', from: 4300, to: 4600 }, { text: '예약금', from: 4600, to: 5000 }, { text: '확인으로', from: 5000, to: 5400 }, { text: '바꿔', from: 5400, to: 5600 }, { text: '줘', from: 5600, to: 5700 }];
  const run = play([said('이거 이름을 예약금 확인으로 바꿔 줘', [at('ship', 500, 1200), at('memo', 3800, 4600), at('cake', 5300, 6500)], { from: 4000, to: 6500, words })]);
  assert.deepEqual(commands(run.effects), [{ type: 'rename', id: 'memo', title: '예약금 확인' }]);
  // Without the times, the same three places are a question.
  const blind = play([said('이거 이름을 예약금 확인으로 바꿔 줘', [at('memo', 3800, 4600), at('cake', 5300, 6500)], { from: 4000, to: 6500 })]);
  assert.equal(blind.state.phase, 'asking');
  assert.deepEqual(blind.state.options.map(option => option.id), ['memo', 'cake']);
  // A circle or a click says more than passing by.
  const strong = play([said('이거 이름을 예약금 확인으로 바꿔 줘', [at('memo', 3800, 4600, 'select'), at('cake', 5300, 6500)], { from: 4000, to: 6500 })]);
  assert.deepEqual(commands(strong.effects), [{ type: 'rename', id: 'memo', title: '예약금 확인' }]);
});

test('names: exact ones are taken, twins and near misses are asked about', () => {
  assert.deepEqual(commands(play([said("출고 지시를 '출고 요청'으로 바꿔 줘")]).effects), [{ type: 'rename', id: 'ship', title: '출고 요청' }]);
  const twins = play([said("검토 노드 이름을 '법무 검토'로 바꿔 줘")]);
  assert.equal(twins.state.phase, 'asking');
  assert.deepEqual(twins.state.options.map(option => option.id), ['ra', 'rb']);
  assert.deepEqual(commands(play([said('이쪽', [at('rb', 5000, 5600)], { from: 5000, to: 5800 })], twins.state).effects), [{ type: 'rename', id: 'rb', title: '법무 검토' }]);
  assert.deepEqual(commands(play([said("이 검토를 '법무 검토'로 바꿔 줘", [at('ra', 900, 1900)])]).effects), [{ type: 'rename', id: 'ra', title: '법무 검토' }]);
  // Pointing at one thing and naming another is not guessed at.
  assert.deepEqual(commands(play([said("이 검토를 '법무 검토'로 바꿔 줘", [at('ship', 900, 1900)])]).effects), []);
  const near = play([said("출구 지시를 '출고 요청'으로 바꿔 줘")]);
  assert.deepEqual(near.state.options.map(option => option.id), ['ship']);
  assert.deepEqual(commands(near.effects), []);
  assert.deepEqual(commands(play([said('응, 맞아')], near.state).effects), [{ type: 'rename', id: 'ship', title: '출고 요청' }]);
});

test('nothing pointed at, a removed node and another board are asked about', () => {
  for (const event of [
    said('이거 이름을 예약금 확인으로 바꿔 줘'),
    said('이거 이름을 예약금 확인으로 바꿔 줘', [at('gone', 900, 1900)]),
    said('이거 이름을 예약금 확인으로 바꿔 줘', [{ ...at('memo', 900, 1900), board: 'other' }]),
    said('이거 이름을 예약금 확인으로 바꿔 줘', [at('memo', 900, 1900)], { board: 'other' }),
    said('여기서 저기로 이어 줘', [at('memo', 900, 1900)]),
  ]) {
    const run = play([event]);
    assert.deepEqual(run.effects, []);
    assert.ok(['asking', 'idle'].includes(run.state.phase) && run.state.say);
  }
});

test('questions, refusals and a spoken yes never write', () => {
  for (const text of ['이거 지워 줘', '실행해 줘', '이거 이름을 바꾸면 어떨까?', '추가하지 마', '응', '저장해', '오늘 날씨가 좋네', '거기 말고 여기']) {
    const run = play([said(text, [at('memo', 900, 1900)])]);
    assert.deepEqual(run.effects, [], text);
    assert.equal(run.state.phase, 'idle', text);
  }
  const waiting = play([said('입금 확인 메모 추가해 줘'), proposed('p1'), said('응, 그렇게 해 줘')]);
  assert.equal(waiting.state.phase, 'preview');
  assert.match(waiting.state.say, /확정/);
  assert.ok(!waiting.effects.some(effect => effect.type === 'apply'));
});

test('a stop from any state ends everything that was under way', () => {
  const made = (events: Parameters<typeof play>[0]) => play(events).state;
  const point = said('이거 뒤에 포장 추가해 줘', [at('cake', 900, 1900)]);
  const states = {
    listening: made([{ type: 'listen' }]), asking: made([said('이거 뒤에 포장 추가해 줘')]), proposing: made([point]), preview: made([point, proposed('p1')]),
    retarget: made([point, proposed('p1'), { type: 'shake' }]), applying: made([point, proposed('p1'), confirm('p1')]),
  };
  for (const [name, before] of Object.entries(states)) {
    const stopped = play([{ type: 'stop' }], before);
    assert.equal(stopped.state.phase, 'idle', name);
    assert.equal(lockPhase(stopped.state), 'idle', name);
    assert.ok(stopped.state.epoch > before.epoch, name);
    assert.ok(stopped.effects.some(effect => effect.type === 'interrupt'), name);
    const late = play([
      { type: 'proposed', epoch: before.epoch, proposal: proposal('late') }, { type: 'proposeFailed', epoch: before.epoch, message: '늦음' },
      { type: 'applyFailed', epoch: before.epoch, code: 'offline', message: '늦음' }, confirm('p1'), confirm('late'), { type: 'resume' }, { type: 'choose', id: 'memo' },
      ...(before.hearing ? [{ type: 'utterance', hearing: before.hearing, utterance: { text: '입금 확인 메모 추가해 줘', board: 'flow', from: 0, to: 1, pointing: [] } } as TurnEvent] : []),
    ], stopped.state);
    assert.equal(late.state.phase, 'idle', name);
    assert.ok(!late.effects.some(effect => effect.type === 'apply' || effect.type === 'propose'), name);
  }
  // A new order works as usual afterwards.
  assert.equal(commands(play([{ type: 'stop' }, state => ({ type: 'interrupted', epoch: state.epoch }), said('입금 확인 메모 추가해 줘')], states.applying).effects).length, 1);
});

test('stopping while saving tells what really happened', () => {
  const applying = play([said('입금 확인 메모 추가해 줘'), proposed('p1'), confirm('p1')]).state;
  const stopped = play([{ type: 'stop' }], applying).state;
  assert.match(stopped.say, /확인/);
  const saved = play([{ type: 'interrupted', epoch: stopped.epoch, saved: receipt('p1') }], stopped).state;
  assert.match(saved.say, /이미 저장/);
  const not = play([{ type: 'interrupted', epoch: stopped.epoch }], stopped).state;
  assert.match(not.say, /저장하지 않았/);
  const unknown = play([{ type: 'interrupted', epoch: stopped.epoch, unknown: true }], stopped);
  assert.match(unknown.state.say, /확인하지 못/);
  assert.deepEqual(unknown.effects.map(effect => effect.type), ['reload']);
  // The save itself may answer after the stop. That is told, and nothing resumes.
  const raced = play([{ type: 'applied', epoch: applying.epoch, receipt: receipt('p1') }], stopped);
  assert.match(raced.state.say, /이미 저장/);
  assert.equal(raced.state.phase, 'idle');
});

test('confirming works once, only for what is shown, and not while someone is speaking', () => {
  const shown = play([said('입금 확인 메모 추가해 줘'), proposed('p1')]).state;
  assert.equal(play([confirm('p1'), confirm('p1')], shown).effects.filter(effect => effect.type === 'apply').length, 1);
  assert.equal(play([confirm('other')], shown).effects.length, 0);
  const speaking = play([{ type: 'listen' }, confirm('p1')], shown);
  assert.equal(speaking.effects.length, 0);
  assert.equal(play([{ type: 'unheard', hearing: speaking.state.hearing! }, confirm('p1')], speaking.state).effects.length, 1);
  // An answer that got lost leaves the same preview, so the same request can be sent again.
  const lost = play([confirm('p1'), state => ({ type: 'applyFailed', epoch: state.epoch, code: 'offline', message: '연결이 끊겼습니다.' })], shown);
  assert.equal(lost.state.phase, 'preview');
  assert.deepEqual(play([{ type: 'cancel' }], shown).effects.map(effect => effect.type), ['withdraw']);
});

test('changing the board stops the work on the old one', () => {
  const shown = play([said('입금 확인 메모 추가해 줘'), proposed('p1')]).state;
  const moved = play([{ type: 'board' }], shown, { id: 'other', nodes: [] });
  assert.equal(moved.state.phase, 'idle');
  assert.ok(moved.effects.some(effect => effect.type === 'interrupt'));
  assert.equal(play([confirm('p1')], shown, { id: 'other', nodes: [] }).effects.some(effect => effect.type === 'apply'), false);
});

test('the lock and the pointer follow the state', () => {
  const start = play([said('여기서 저기로 이어 줘', [at('cake', 900, 1500), at('memo', 1900, 2500)])]).state;
  assert.equal(lockPhase(start), 'working');
  assert.deepEqual(aimAt(start), ['cake', 'memo']);
  assert.equal(lockPhase(play([proposed('p1')], start).state), 'confirm');
  assert.equal(lockPhase(play([{ type: 'shake' }], start).state), 'ask');
  assert.equal(lockPhase(play([said('이거 이름을 가로 바꿔 줘')]).state), 'ask');
  assert.equal(lockPhase(idle), 'idle');
});

test('a hover is a stay, not a pass or a node that slid under the pointer', () => {
  const s = (t: number, id: string | null, camera = 1, panning = false) => ({ t, board: 'flow', node: id, camera, panning });
  const found = hovers([s(0, null), s(100, 'cake'), s(180, 'memo'), s(900, 'memo'), s(1000, null), s(1100, 'ship', 2), s(1900, null, 2), s(2000, 'ra', 2, true), s(2900, null, 2)], 3000);
  assert.deepEqual(found.map(item => [item.nodes[0], item.from, item.to]), [['memo', 180, 1000]]);
  // A pointer at rest sends nothing, so the last stay runs until now.
  assert.deepEqual(hovers([s(0, 'cake')], 700).map(item => item.to), [700]);
});

// ---------------- times that are only guessed ----------------
/** One word every 400 ms. about: the places of the words whose time is a guess. */
const timed = (text: string, about: number[] = []) => text.split(' ').map((word, i) => ({ text: word, from: 1000 + i * 400, to: 1350 + i * 400, ...(about.includes(i) && { about: true as const }) }));
const heard = (text: string, pointing: Pointing[], about: number[] = []) => { const words = timed(text, about); return said(text, pointing, { words, from: 1000, to: words.at(-1)!.to }); };

test('a guessed time never settles which node was pointed at', () => {
  // Two places and one pointing word: only its time tells which.
  const text = '이거 이름을 예약금 확인으로 바꿔 주어', two = [at('cake', 900, 1360), at('memo', 2700, 3400)], far = [at('cake', 900, 1360), at('memo', 3000, 3400)];
  assert.deepEqual(commands(play([heard(text, far)]).effects), [{ type: 'rename', id: 'cake', title: '예약금 확인' }]);
  for (const pointing of [two, far]) {
    const asked = play([heard(text, pointing, [0])]);
    assert.deepEqual([asked.effects, asked.state.phase, asked.state.options.map(option => option.id)], [[], 'asking', ['cake', 'memo']]);
    // The user says which.
    assert.deepEqual(commands(play([{ type: 'choose', id: 'memo' }], asked.state).effects), [{ type: 'rename', id: 'memo', title: '예약금 확인' }]);
  }
  // Other guessed words do not matter, and neither does the time when there is one place or one was circled.
  assert.equal(commands(play([heard(text, far, [1, 2, 3, 4, 5])]).effects).length, 1);
  assert.deepEqual(commands(play([heard(text, [at('memo', 900, 3000)], [0])]).effects), [{ type: 'rename', id: 'memo', title: '예약금 확인' }]);
  assert.deepEqual(commands(play([heard(text, [at('cake', 900, 1360), at('memo', 2700, 3400, 'circle')], [0])]).effects), [{ type: 'rename', id: 'memo', title: '예약금 확인' }]);
});

test('for a line the order of pointing is enough, a guessed time between more places is not', () => {
  const text = '여기서 저기로 이어 주어', three = [at('cake', 900, 1500), at('ship', 2000, 2400), at('memo', 2800, 3500)];
  const run = (pointing: Pointing[], about: number[] = []) => {
    const words = [[1000, 1300], [3000, 3300], [3400, 3600], [3600, 3800]].map(([from, to], i) => ({ text: text.split(' ')[i], from, to, ...(about.includes(i) && { about: true as const }) }));
    return play([said(text, pointing, { words, from: 1000, to: 3800 })]);
  };
  const line = [{ type: 'connect', source: 'cake', target: 'memo' }];
  assert.deepEqual(commands(run(three).effects), line);
  assert.deepEqual(commands(run([three[0], three[2]], [0, 1]).effects), line);
  for (const about of [[0], [1], [0, 1]]) assert.deepEqual([run(three, about).effects, run(three, about).state.phase], [[], 'asking'], about.join());
});

test('a correction in one breath is taken apart only at a time that is known', () => {
  const text = '이거 이름을 예약금 확인으로 바꿔 주어 아니 여기 거기 말고', pointing = [at('cake', 900, 3300), at('memo', 3410, 5000)];
  const memo = { type: 'rename', id: 'memo', title: '예약금 확인' };
  assert.deepEqual(commands(play([heard(text, pointing)]).effects), [memo]);
  // 아니 is where the sentence is cut.
  const run = play([heard(text, pointing, [6])]);
  assert.deepEqual([commands(run.effects), run.state.phase], [[], 'asking']);
  // The order was about a name, so only the new target is open: what was passed on the way is not taken for it.
  const named = '출고 지시 이름을 예약금 확인으로 바꿔 주어 아니 여기 거기 말고';
  const open = play([heard(named, pointing, [7, 8, 9])]);
  assert.deepEqual([commands(open.effects), open.state.phase, open.state.draft], [[], 'retarget', { kind: 'rename', title: '예약금 확인', target: 'ship' }]);
  assert.deepEqual(commands(play([said('여기', [at('memo', 900, 1900)])], open.state).effects), [memo]);
  // One place only: there is nothing to mix up.
  assert.deepEqual(commands(play([heard(named, [at('memo', 3800, 5000)], [7, 8, 9])]).effects), [memo]);
});

// ---------------- "이어 줘" heard as "이어져" ----------------
const stock: BoardView = { id: 'flow', nodes: [node('stock', '재고 확인'), node('order', '발주하기'), node('pack', '포장'), node('twin1', '검토'), node('twin2', '검토')], edges: [{ id: 'e1', source: 'order', target: 'pack' }] };
const line = { type: 'connect', source: 'stock', target: 'order' };

test('"이어져" is taken for "이어 줘" when both names are on the board once, and is only a preview', () => {
  for (const text of ['재고 확인해서 발주하기로 이어져.', '재고 확인에서 발주하기로 이어져', '재고 확인에서 발주하기로 이어 져.']) {
    const run = play([said(text)], idle, stock);
    assert.deepEqual([run.effects.map(effect => effect.type), commands(run.effects)], [['propose'], [line]], text);
    const shown = play([proposed('p1')], run.state, stock);
    assert.deepEqual([shown.state.phase, shown.effects], ['preview', []], text);
  }
  // While it is being said the draft stays, and it goes when the sentence turns into talk about a line.
  const live = (text: string) => play([{ type: 'listen' }, { type: 'partial', hearing: 1, revision: 1, utterance: { text, board: 'flow', from: 1000, to: 2000, pointing: [] } }], idle, stock).state.live?.command;
  assert.deepEqual([live('재고 확인해서 발주하기로'), live('재고 확인해서 발주하기로 이어져')], [line, line]);
  assert.equal(live('재고 확인해서 발주하기로 이어져 있'), undefined);
  // Behind a card it waits like any other order.
  const waiting = play([said('가나 메모 추가해 줘'), proposed('p1'), said('재고 확인해서 발주하기로 이어져.')], idle, stock);
  assert.deepEqual([waiting.state.proposal?.proposal_id, waiting.state.queue?.map(item => item.draft)], ['p1', [{ kind: 'connect', from: 'stock', to: 'order' }]]);
});

test('"이어져" that may be a question or a description changes nothing', () => {
  const texts = ['재고 확인에서 발주하기로 이어져?', '재고 확인에서 발주하기로 이어져 있어?', '재고 확인에서 발주하기로 이어져 있어', '재고 확인에서 발주하기로 이어져 있다', '재고 확인에서 발주하기로 이어져요', '재고 확인에서 발주하기로 이어졌어', '재고 확인이 발주하기로 이어져',
    '지금 재고 확인에서 발주하기로 이어져', '재고 확인에서 발주하기로 잘 이어져', '재고 확인에서 발주하기로 안 이어져', '재고 확인에서 발주하기로 이어져야 해', '재고 확인에서 발주하기로 이어지지 마', '재고 확인에서 발주하기로 이어져서 좋다', '어디서 발주하기로 이어져', '발주하기로 이어져', '이어져'];
  // Already joined, the same name twice, no such name, one node, a pointing word.
  texts.push('발주하기에서 포장으로 이어져', '포장에서 발주하기로 이어져', '재고 확인에서 검토로 이어져', '재고에서 발주하기로 이어져', '재고 확인에서 배송으로 이어져', '포장에서 포장으로 이어져', '여기서 저기로 이어져');
  const pointing = [at('stock', 900, 1500), at('order', 1900, 2500)];
  for (const text of texts) {
    const run = play([said(text, pointing)], idle, stock);
    assert.deepEqual([run.effects, run.state.phase, run.state.draft], [[], 'idle', undefined], text);
    const over = play([said('가나 메모 추가해 줘'), proposed('p1'), said(text, pointing)], idle, stock);
    assert.deepEqual([over.effects.length, over.state.phase, over.state.queue], [1, 'preview', undefined], text);
  }
  // It asks, and the clear order that follows is done.
  const asked = play([said('재고 확인에서 검토로 이어져')], idle, stock).state;
  assert.match(asked.say, /이어 줘/);
  // Without the ends of the lines it is not known whether they are joined already.
  assert.deepEqual(play([said('재고 확인에서 발주하기로 이어져')], idle, { ...stock, edges: undefined }).effects, []);
  // What was only asked about is not put in front of the next sentence.
  const next = play([...spoken('여기서 저기로 이어져'), ...spoken('재고 확인에서 발주하기로 이어 줘')], idle, stock);
  assert.deepEqual(commands(next.effects), [line]);
});

// ---------------- breaking off and going on ----------------
const spoken = (text: string, pointing: Pointing[] = []) => [{ type: 'listen' } as TurnEvent, (state: Turn): TurnEvent => ({ type: 'utterance', hearing: state.hearing, utterance: { text, board: 'flow', from: 1000, to: 3000, pointing } })];
const card = () => play([...spoken('이거 이름을 예약금 확인으로 바꿔 줘', [at('cake', 900, 1900)]), proposed('p1')]).state;

test('"아니 C" right after B was put behind A takes the place of B alone', () => {
  const waiting = play([...spoken('가나 메모 추가해 줘'), proposed('p1'), ...spoken('다라 메모 추가해 줘'), ...spoken('출고 지시 뒤에 배송 추가해 줘')]).state;
  const drafts = (state: Turn) => state.queue?.map(item => item.draft);
  const kept = { kind: 'note', title: '다라' };
  for (const [texts, draft] of [[['아니 케이크 예약 받기 뒤에 반품 추가해 줘'], { kind: 'after', title: '반품', target: 'cake' }], [['아니 마바 메모 추가해 줘'], { kind: 'note', title: '마바' }],
    [['아니', '마바 메모 추가해 줘'], { kind: 'note', title: '마바' }], [['잠깐', '입금 확인 뒤에'], { kind: 'after', title: '배송', target: 'memo' }], [['아니 그 다음에 반품 추가해 줘'], { kind: 'after', title: '반품', target: '$1' }]] as [string[], object][]) {
    const run = play(texts.flatMap(text => spoken(text)), waiting);
    assert.deepEqual(run.effects, [], texts.join());
    assert.deepEqual([run.state.phase, run.state.proposal?.proposal_id, run.state.draft], ['preview', 'p1', { kind: 'note', title: '가나' }], texts.join());
    assert.deepEqual(drafts(run.state), [kept, draft], texts.join());
  }
  // The new one is corrected like the one before it.
  assert.deepEqual(drafts(play([...spoken('아니 마바 메모 추가해 줘'), ...spoken('아니 사아 메모 추가해 줘')], waiting).state), [kept, { kind: 'note', title: '사아' }]);
  // Its target is not known: nothing is lost.
  const lost = play(spoken('아니 없는 노드 뒤에 반품 추가해 줘'), waiting);
  assert.deepEqual([lost.effects, drafts(lost.state)], [[], drafts(waiting)]);
  assert.match(lost.state.say, /그대로/);
  // Nothing waits: the card itself is replaced.
  assert.deepEqual(play([...spoken('아니 마바 메모 추가해 줘')], card()).effects.map(effect => effect.type), ['withdraw', 'propose']);
});

test('while it is being said the replacement of what waits is drawn, and the card stays', () => {
  const waiting = play([...spoken('가나 메모 추가해 줘'), proposed('p1'), ...spoken('다라 메모 추가해 줘'), { type: 'listen' }]).state;
  const partial = play([state => ({ type: 'partial', hearing: state.hearing!, revision: 1, utterance: { text: '아니 마바 메모 추가', board: 'flow', from: 1000, to: 2000, pointing: [] } })], waiting);
  assert.deepEqual([partial.state.live?.command, partial.state.proposal, partial.state.queue, partial.effects], [{ type: 'add', kind: 'note', title: '마바' }, waiting.proposal, waiting.queue, []]);
});

test('"잠깐" or "아니" and a pause holds the card for the new target', () => {
  for (const word of ['잠깐', '잠깐만', '아니', '아니야', '아니 잠깐']) {
    for (const [then, command] of [['거기 말고 여기', { type: 'rename', id: 'memo', title: '예약금 확인' }], ['여기', { type: 'rename', id: 'memo', title: '예약금 확인' }], ['계약금 확인으로', { type: 'rename', id: 'cake', title: '계약금 확인' }]] as [string, object][]) {
      const held = play(spoken(word), card());
      assert.deepEqual([held.state.phase, held.state.draft, held.effects.map(effect => effect.type)], ['retarget', { kind: 'rename', title: '예약금 확인', target: 'cake' }, ['withdraw']], word);
      assert.deepEqual(play([confirm('p1')], held.state).effects, [], 'the card that was halted cannot be confirmed');
      assert.deepEqual(commands(play(spoken(then, [at('memo', 900, 1900)]), held.state).effects), [command], word + ' / ' + then);
    }
  }
  // Before the preview has arrived: the late answer is not shown.
  const early = play([...spoken('이거 이름을 예약금 확인으로 바꿔 줘', [at('cake', 900, 1900)]), ...spoken('잠깐')]);
  assert.equal(early.state.phase, 'retarget');
  const late = play([{ type: 'proposed', epoch: 1, proposal: proposal('p1') }], early.state);
  assert.deepEqual([late.state.phase, late.effects.map(effect => effect.type)], ['retarget', ['withdraw']]);
  // The same card again, one circled node, or an order in its place.
  const held = play(spoken('잠깐'), card()).state;
  assert.deepEqual(commands(play([{ type: 'resume' }], held).effects), [{ type: 'rename', id: 'cake', title: '예약금 확인' }]);
  assert.deepEqual(commands(play([{ type: 'circle', nodes: ['ship'] }], held).effects), [{ type: 'rename', id: 'ship', title: '예약금 확인' }]);
  assert.deepEqual(commands(play(spoken('마바 메모 추가해 줘'), held).effects), [{ type: 'add', kind: 'note', title: '마바' }]);
  // Said twice it still waits.
  assert.equal(play([...spoken('아니'), ...spoken('잠깐')], held).state.phase, 'retarget');
  // A line: which end is asked, as after "거기 말고 여기" in one breath.
  const line = play([...spoken('케이크 예약 받기에서 출고 지시로 이어 줘'), proposed('p1'), ...spoken('잠깐'), ...spoken('여기', [at('memo', 900, 1900)])]);
  assert.deepEqual([line.state.phase, line.state.options.map(option => option.id)], ['retarget', ['from', 'to']]);
  // A card without a target has nothing to aim anew. After "잠깐" it stays, and only the button saves it.
  for (const text of ['방금 것 되돌려 줘', '예약금 안내 메모 추가해 줘']) {
    const down = play([...spoken(text), proposed('p1'), ...spoken('아니')]);
    assert.deepEqual([down.state.phase, play([confirm('p1')], down.state).effects], ['retarget', []], text);
    assert.deepEqual(commands(play([{ type: 'resume' }], down.state).effects), commands(play(spoken(text)).effects), text);
    const kept = play([...spoken(text), proposed('p1'), ...spoken('잠깐')]);
    assert.deepEqual([kept.state.phase, kept.state.proposal?.proposal_id, kept.effects.map(effect => effect.type)], ['preview', 'p1', ['propose']], text);
    assert.deepEqual(play([confirm('p1')], kept.state).effects.map(effect => effect.type), ['apply'], text);
  }
  const note = play([...spoken('예약금 안내 메모 추가해 줘'), proposed('p1'), ...spoken('아니'), ...spoken('계약금 안내로')]);
  assert.deepEqual(commands(note.effects).at(-1), { type: 'add', kind: 'note', title: '계약금 안내' });
});

test('what waits behind a card outlives a hesitation', () => {
  const waiting = play([...spoken('가나 메모 추가해 줘'), proposed('p1'), ...spoken('다라 메모 추가해 줘')]).state;
  const held = play(spoken('아니'), waiting);
  assert.deepEqual([held.effects, held.state.phase, held.state.queue], [[], 'preview', waiting.queue]);
  // The hesitation was about the one that waits, so that is what "취소" means.
  const dropped = play(spoken('취소'), held.state);
  assert.deepEqual([dropped.effects, dropped.state.phase, dropped.state.queue], [[], 'preview', undefined]);
});

test('a hesitation is used up by what follows it, and by time', () => {
  const waiting = play([...spoken('가나 메모 추가해 줘'), proposed('p1'), ...spoken('출고 지시 뒤에 배송 추가해 줘'), ...spoken('아니'), ...spoken('입금 확인 뒤에')]).state;
  assert.deepEqual(waiting.queue?.map(item => item.draft), [{ kind: 'after', title: '배송', target: 'memo' }]);
  assert.deepEqual(play(spoken('마바 메모 추가해 줘'), waiting).state.queue?.map(item => 'title' in item.draft && item.draft.title), ['배송', '마바']);
  // Talk in between is not what was waited for.
  const talked = play([...spoken('예약금 안내 메모 추가해 줘'), proposed('p1'), ...spoken('아니'), ...spoken('어디까지 했지'), ...spoken('계약금 안내로')]);
  assert.deepEqual(commands(talked.effects).at(-1), { type: 'add', kind: 'note', title: '계약금 안내' });
  // Much later a new order is a new order: it does not throw the card away.
  const note = play([...spoken('예약금 안내 메모 추가해 줘'), proposed('p1'), ...spoken('잠깐')]).state;
  const much = play([said('마바 메모 추가해 줘', [], { from: 60_000, to: 62_000 })], note);
  assert.deepEqual([much.effects, much.state.proposal?.proposal_id, much.state.queue?.length], [[], 'p1', 1]);
});

test('"중지", Space and a cancel still end the work, also after a hesitation', () => {
  for (const from of [card(), play(spoken('잠깐'), card()).state]) {
    for (const event of [spoken('중지'), spoken('멈춰'), spoken('아니 멈춰'), [{ type: 'stop' } as TurnEvent]]) {
      const run = play(event, from);
      assert.deepEqual([run.state.phase, run.state.draft, run.effects.map(effect => effect.type)], ['idle', undefined, ['interrupt']]);
      assert.deepEqual(play(spoken('거기 말고 여기', [at('memo', 900, 1900)]), run.state).effects, []);
      assert.deepEqual(commands(play(spoken('여기', [at('memo', 900, 1900)]), run.state).effects), []);
    }
    assert.equal(play(spoken('취소'), from).state.phase, 'idle');
  }
});

test('a hesitation when nothing is shown, or while a node is asked for, changes nothing', () => {
  for (const word of ['잠깐', '아니']) assert.deepEqual([play(spoken(word)).effects, play(spoken(word)).state.phase], [[], 'idle']);
  const asking = play(spoken('이거 이름을 예약금 확인으로 바꿔 줘')).state;
  const held = play(spoken('아니'), asking);
  assert.deepEqual([held.state.phase, held.effects], ['asking', []]);
  assert.deepEqual(commands(play(spoken('여기', [at('memo', 900, 1900)]), held.state).effects), [{ type: 'rename', id: 'memo', title: '예약금 확인' }]);
  // "아니" turns down the only node that was offered. "응" after it means nothing.
  const offered = play([...spoken('이거 이름을 예약금 확인으로 바꿔 줘', [at('cake', 900, 1900)]), proposed('p1'), { type: 'circle', nodes: ['memo'] }]).state;
  assert.equal(offered.options.length, 1);
  assert.deepEqual(play([...spoken('아니'), ...spoken('응')], offered).effects, []);
});

test('a hesitation while saving asks what became of the save', () => {
  const saving = play([confirm('p1')], card()).state;
  const run = play(spoken('잠깐'), saving);
  assert.deepEqual([run.state.phase, run.effects.map(effect => effect.type), !!run.state.doubt], ['idle', ['interrupt'], true]);
});

test('no order of events saves without the button', () => {
  let seed = 7;
  // The high bits: the low ones repeat after a few steps and would walk the same few paths.
  const random = (n: number) => Math.floor((seed = Number((BigInt(seed) * 1103515245n + 12345n) & 0x7fffffffn)) / 0x80000000 * n);
  const texts = ['입금 확인 메모 추가해 줘', '이거 이름을 예약금 확인으로 바꿔 줘', '거기 말고 여기', '응', '저장해', '취소', '멈춰', '방금 것 되돌려 줘', '다시 실행', '이거 지워 줘', '이쪽', '여기서 저기로 이어 줘', '뭐야?', '그 다음에 포장 추가해 줘', '아니 검토 뒤에', '이름은 포장으로 해 줘', '이거 뒤에', '배송도 추가해 줘', '어디까지 했지', '이거 이름 바꿔 줘', '이거 이름을 포장으로 바꿔 줘 아니 여기 거기 말고', '검토 뒤에 배송 추가해 줘 아니 취소', '배송 메모 추가해 줘 아니 멈춰', '잠깐', '아니', '아니 포장 메모 추가해 줘', '배송 메모 추가해 줘 잠깐'];
  const ids = board.nodes.map(item => item.id);
  let applies = 0;
  const reached = new Set<string>();
  for (let round = 0; round < 1500; round++) {
    let state = idle;
    for (let i = 0; i < 25; i++) {
      const epoch = Math.max(0, state.epoch - random(3)), id = state.proposal && random(3) ? state.proposal.proposal_id : 'p' + random(4), who = ids[random(ids.length)];
      const events: TurnEvent[] = [
        said(texts[random(texts.length)], [at(who, 900, 1500), at(ids[random(ids.length)], 1900, 2500, random(2) ? 'circle' : 'hover')]), { type: 'listen' }, { type: 'shake' }, { type: 'circle', nodes: [who] },
        { type: 'partial', hearing: state.hearing ?? 0, revision: (state.revision ?? 0) + 1, utterance: { text: texts[random(texts.length)].slice(0, 3 + random(18)), board: 'flow', from: 1000, to: 3000, pointing: [at(who, 900, 2500)] } },
        { type: 'choose', id: who }, { type: 'resume' }, { type: 'proposed', epoch, proposal: proposal(id) }, { type: 'proposeFailed', epoch, message: '' }, confirm(id), { type: 'cancel' }, { type: 'stop' },
        { type: 'applied', epoch, receipt: receipt(id) }, { type: 'applyFailed', epoch, code: 'offline', message: '' }, { type: 'interrupted', epoch }, { type: 'interrupted', epoch, unknown: true }, { type: 'reloaded' }, { type: 'reloaded', failed: true },
      ];
      // Half of the time what usually comes next, so that the late states are reached as well.
      const now = state.epoch, shown = state.proposal?.proposal_id ?? id;
      const usual: TurnEvent[] = state.phase === 'proposing' ? [{ type: 'proposed', epoch: now, proposal: proposal(id) }] : state.phase === 'preview' ? [confirm(shown)] :
        state.phase === 'applying' ? [{ type: 'applied', epoch: now, receipt: receipt(shown) }, { type: 'applyFailed', epoch: now, code: 'offline', message: '' }, { type: 'applyFailed', epoch: now, code: 'conflict', message: '' }, { type: 'stop' }] :
        state.doubt ? [{ type: 'interrupted', epoch: now }, { type: 'interrupted', epoch: now, unknown: true }, { type: 'reloaded' }] : [said(texts[0])];
      const event = random(2) ? usual[random(usual.length)] : events[random(events.length)], next = step(state, event, board);
      if (event.type === 'partial') assert.deepEqual([next.effects, next.state.epoch, next.state.phase, next.state.proposal], [[], state.epoch, state.phase, state.proposal]);
      // A step that is not on the board yet never reaches the server by its mark.
      for (const command of commands(next.effects)) assert.ok(!JSON.stringify(command).includes('$'), JSON.stringify(command));
      for (const effect of next.effects) if (effect.type === 'apply') {
        applies++;
        assert.ok(event.type === 'confirm' && state.phase === 'preview' && state.proposal?.proposal_id === event.proposalId && !state.hearing);
      }
      if (state.doubt) assert.ok(!next.effects.some(effect => effect.type === 'propose' || effect.type === 'apply'), event.type);
      assert.ok(next.state.epoch >= state.epoch);
      state = next.state;
      reached.add(state.phase + (state.unsure ? ' unsure' : '') + (state.doubt ? state.doubt.unreached ? ' unreached' : ' doubt' : ''));
    }
  }
  assert.ok(applies > 200, String(applies));
  for (const place of ['idle', 'asking', 'proposing', 'preview', 'retarget', 'applying', 'preview unsure', 'idle doubt', 'idle unreached']) assert.ok(reached.has(place), place);
});

test('what was circled is kept while the pointer passes over something else', () => {
  const circled = play([said('이거 이름을 예약금 확인으로 바꿔 줘', [at('cake', 900, 1900)]), proposed('p1'), { type: 'circle', nodes: ['memo'] }]).state;
  const words = said('거기 말고 여기', [at('ship', 9000, 9600)], { from: 9000, to: 9700 });
  assert.deepEqual(commands(play([words], circled).effects), [{ type: 'rename', id: 'memo', title: '예약금 확인' }]);
  // Of two that were circled, the one stayed over is meant.
  const both = play([{ type: 'circle', nodes: ['memo', 'ship'] }], play([said('이거 이름을 예약금 확인으로 바꿔 줘', [at('cake', 900, 1900)]), proposed('p1')]).state).state;
  assert.deepEqual(commands(play([words], both).effects), [{ type: 'rename', id: 'ship', title: '예약금 확인' }]);
});

test('"다시 실행" while a preview waits keeps the preview', () => {
  const shown = play([said('입금 확인 메모 추가해 줘'), proposed('p1'), said('다시 실행')]);
  assert.equal(shown.state.phase, 'preview');
  assert.equal(shown.effects.length, 1);
});

// ---------------- a save nobody has heard back from ----------------
const adding = (id: string, more: Partial<AgentProposal> = {}): AgentProposal => ({ ...proposal(id, ['new']), ops: [{ op: 'node.add', node: { id: 'new', kind: 'note', title: '입금 확인' } }], ...more });
const lost = (state: Turn): TurnEvent => ({ type: 'applyFailed', epoch: state.epoch, code: 'offline', message: '연결이 끊겼습니다.' });
const unsure = () => play([said('입금 확인 메모 추가해 줘'), state => ({ type: 'proposed', epoch: state.epoch, proposal: adding('p1') }), confirm('p1'), lost]).state;
const withNew: BoardView = { ...board, nodes: [...board.nodes, node('new', '입금 확인', 'note')] };

test('leaving a save of unknown outcome asks the server and never says nothing changed', () => {
  const ways: [string, TurnEvent][] = [['cancel', { type: 'cancel' }], ['stop', { type: 'stop' }], ['shake', { type: 'shake' }],
    ['취소', said('취소')], ['거기 말고 여기', said('거기 말고 여기', [at('memo', 900, 1900)])], ['방금 것 되돌려 줘', said('방금 것 되돌려 줘')]];
  for (const [name, event] of ways) {
    const left = play([event], unsure());
    assert.equal(left.state.phase, 'idle', name);
    assert.deepEqual(left.effects.map(effect => effect.type), ['interrupt'], name);
    assert.doesNotMatch(left.state.say, /그대로|취소했/, name);
    const saved = play([{ type: 'interrupted', epoch: left.state.epoch, saved: receipt('p1') }], left.state).state;
    assert.match(saved.say, /이미 저장/, name);
    assert.equal(saved.doubt, undefined, name);
    assert.match(play([{ type: 'interrupted', epoch: left.state.epoch }], left.state).state.say, /저장하지 않았/, name);
  }
});

test('an earlier save of the same session is not taken for the one that was stopped', () => {
  const left = play([{ type: 'stop' }], unsure()).state;
  assert.match(play([{ type: 'interrupted', epoch: left.epoch, saved: receipt('earlier') }], left).state.say, /저장하지 않았/);
});

test('while the outcome is unknown the same words add nothing twice', () => {
  // Still shown: the button may be pressed again, new orders wait.
  const shown = play([said('입금 확인 메모 추가해 줘')], unsure());
  assert.equal(shown.state.phase, 'preview');
  assert.deepEqual(shown.effects, []);
  assert.deepEqual(play([confirm('p1')], shown.state).effects.map(effect => effect.type), ['apply']);
  // Left, and the server has not answered yet.
  const left = play([{ type: 'stop' }], unsure()).state;
  assert.deepEqual(play([said('입금 확인 메모 추가해 줘')], left).effects, []);
  // Left, and the server could not be reached: the board is read again, also on every new try.
  const blind = play([{ type: 'interrupted', epoch: left.epoch, unknown: true }], left);
  assert.deepEqual(blind.effects.map(effect => effect.type), ['reload']);
  assert.ok(blind.state.doubt);
  assert.deepEqual(play([said('입금 확인 메모 추가해 줘')], blind.state).effects.map(effect => effect.type), ['reload']);
  assert.ok(play([{ type: 'reloaded', failed: true }], blind.state).state.doubt);
  // The board that was read settles it.
  const saved = play([{ type: 'reloaded' }], blind.state, withNew).state;
  assert.match(saved.say, /이미 저장/);
  const not = play([{ type: 'reloaded' }], blind.state).state;
  assert.match(not.say, /저장하지 않았/);
  assert.equal(commands(play([said('입금 확인 메모 추가해 줘')], not).effects).length, 1);
});

test('while the outcome is unknown an order without its name asks for nothing yet', () => {
  const left = play([{ type: 'stop' }], unsure()).state;
  const run = play([said('이거 이름 바꿔 줘', [at('memo', 900, 1900)]), { type: 'circle', nodes: ['cake'] }, said('예약금 확인으로')], left);
  assert.equal(run.state.phase, 'idle');
  assert.ok(run.state.doubt);
  assert.deepEqual(run.effects, []);
});

test('the board that was read tells about every kind of edit, or that it cannot tell', () => {
  const after = (more: Partial<AgentProposal>, on: BoardView) => {
    const blind = play([said('입금 확인 메모 추가해 줘'), state => ({ type: 'proposed', epoch: state.epoch, proposal: adding('p1', more) }), confirm('p1'), { type: 'stop' },
      state => ({ type: 'interrupted', epoch: state.epoch, unknown: true })]).state;
    return play([{ type: 'reloaded' }], blind, on).state.say;
  };
  const rename = { ops: [{ op: 'node.update' as const, id: 'memo', set: { title: '예약금 확인' } }] };
  assert.match(after(rename, board), /저장하지 않았/);
  assert.match(after(rename, { ...board, nodes: [node('memo', '예약금 확인', 'note')] }), /이미 저장/);
  const line = { ops: [{ op: 'edge.add' as const, edge: { id: 'e1', source: 'cake', target: 'memo' } }] };
  assert.match(after(line, { ...board, edges: [{ id: 'e1' }] }), /이미 저장/);
  assert.match(after(line, { ...board, edges: [] }), /저장하지 않았/);
  assert.match(after(line, board), /확인하지 못/);
  const undo = { ops: [{ op: 'node.delete' as const, id: 'memo' }] };
  assert.match(after(undo, board), /저장하지 않았/);
  assert.match(after(undo, { ...board, nodes: [] }), /이미 저장/);
});

test('a recording that failed says that the preview is still the old one', () => {
  const spoken = play([said('입금 확인 메모 추가해 줘'), proposed('p1'), { type: 'listen' }]).state;
  const shown = play([{ type: 'partial', hearing: spoken.hearing!, revision: 1, utterance: { text: '아니', board: 'flow', from: 0, to: 1, pointing: [] } }], spoken).state;
  // A noise is no speech: what was said before stays.
  assert.equal(play([{ type: 'unheard', hearing: spoken.hearing! }], spoken).state.say, spoken.say);
  for (const message of ['말을 알아듣지 못했습니다.', undefined]) {
    const after = play([{ type: 'unheard', hearing: shown.hearing!, message }], shown).state;
    assert.equal(after.phase, 'preview');
    assert.match(after.say, /미리보기는 바뀌지 않았습니다/);
    if (message) assert.ok(after.say.startsWith(message));
  }
});

// ---------------- from the wand to the order ----------------
const walk = (stops: [number, string | null][], now: number) => {
  const trail = createTrail(samples => hovers(samples, now));
  for (const [t, id] of stops) trail.move({ t, board: 'flow', node: id, camera: 1 });
  return trail;
};

test('a node crossed on the way out to the text field is not what was meant', () => {
  // As submarineSession sends typed words: what was pointed at before typing counts until then.
  const typing = (trail: ReturnType<typeof walk>) => said('이거 이름을 예약금 확인으로 바꿔 줘', trail.typed(9000).map(item => ({ ...item, to: 9000 })), { from: 9000, to: 9000 });
  const trail = walk([[1000, 'cake'], [1900, null], [2000, 'memo'], [2120, null]], 9000);
  const typed = play([typing(trail)]);
  assert.deepEqual(commands(typed.effects), [{ type: 'rename', id: 'cake', title: '예약금 확인' }]);
  // Crossed straight from one node to the next, and out.
  const straight = walk([[1000, 'cake'], [1900, 'memo'], [2050, null]], 9000);
  assert.deepEqual(straight.typed(9000).flatMap(item => item.nodes), ['cake']);
  // Never stayed anywhere: that is a question.
  const passed = walk([[1000, 'cake'], [1100, 'memo'], [1250, null]], 9000);
  assert.equal(play([typing(passed)]).state.phase, 'asking');
});

test('a node crossed while leaving to press the voice button is not what was meant either', () => {
  const trail = walk([[1000, 'cake'], [2400, 'memo'], [2500, null]], 9000);
  const spoken = play([said('이거 이름을 예약금 확인으로 바꿔 줘', trail.spoken(2000, 4000), { from: 2000, to: 4000 })]);
  assert.deepEqual(commands(spoken.effects), [{ type: 'rename', id: 'cake', title: '예약금 확인' }]);
});

// ---------------- the same answer twice ----------------
const again = (id: string, epoch: number): TurnEvent => ({ type: 'proposed', epoch, proposal: proposal(id) });

test('CF-H04: the card that is shown is not withdrawn when its own answer arrives again', () => {
  const shown = play([said('입금 확인 메모 추가해 줘'), proposed('p1')]).state;
  for (const epoch of [shown.epoch, shown.epoch - 1]) {
    const twice = play([again('p1', epoch)], shown);
    assert.deepEqual(twice.effects, []);
    assert.equal(twice.state.phase, 'preview');
    assert.equal(twice.state.proposal?.proposal_id, 'p1');
    const saved = play([confirm('p1'), again('p1', epoch), confirm('p1')], twice.state);
    assert.deepEqual(saved.effects.map(effect => effect.type), ['apply']);
    assert.equal(saved.state.phase, 'applying');
  }
});

test('CF-H04: a card that is kept while it is corrected or checked stays with the server', () => {
  const shown = play([said('입금 확인 메모 추가해 줘'), proposed('p1')]).state;
  const held: Turn[] = [
    { ...shown, phase: 'retarget', epoch: shown.epoch + 1, correction: { kind: 'name', from: [] } },
    { ...shown, unsure: true },
  ];
  for (const state of held) {
    const twice = play([again('p1', shown.epoch)], state);
    assert.deepEqual(twice.effects, []);
    assert.equal(twice.state.proposal?.proposal_id, 'p1');
    assert.equal(twice.state.phase, state.phase);
  }
});

test('CF-H04: another answer, or one for a card that was given up, is still withdrawn', () => {
  const shown = play([said('입금 확인 메모 추가해 줘'), proposed('p1')]).state;
  const other = play([again('p2', shown.epoch)], shown);
  assert.deepEqual(other.effects, [{ type: 'withdraw', proposal: proposal('p2') }]);
  assert.equal(other.state.proposal?.proposal_id, 'p1');
  for (const gone of [play([{ type: 'cancel' }], shown).state, play([{ type: 'stop' }], shown).state]) {
    const late = play([again('p1', shown.epoch), confirm('p1')], gone);
    assert.deepEqual(late.effects, [{ type: 'withdraw', proposal: proposal('p1') }]);
    assert.equal(late.state.proposal, undefined);
  }
});

test('CF-H04: an answer that arrives again does not put the words of the card over a newer answer', () => {
  const consulting = play([{ type: 'luna', on: true, at: 0, model: 'fixture' }, said('입금 확인 메모 추가해 줘')]).state;
  const shown = play([proposed('p1')], { ...consulting, phase: 'proposing', board: board.id }).state;
  const answered: Turn = { ...shown, say: '새 답', talk: { ...shown.talk!, word: { epoch: shown.epoch, text: '카드를 만든 답' } } };
  const twice = play([again('p1', shown.epoch)], answered);
  assert.equal(twice.state.say, '새 답');
  assert.deepEqual(twice.effects, []);
  assert.deepEqual(twice.state.talk?.events, answered.talk!.events);
});

// ---------------- words about a card that waits ----------------
/** A card is shown while the model may be asked, then these words are said. */
function besideCard(words: string) {
  const consulting = play([{ type: 'luna', on: true, at: 0, model: 'fixture' }, said('입금 확인 메모 추가해 줘')]).state;
  const shown = play([proposed('p1')], { ...consulting, talk: { ...consulting.talk!, ask: undefined, next: undefined, parts: undefined }, phase: 'proposing', board: board.id }).state;
  return play([said(words)], shown);
}
const replied = (state: Turn): TurnEvent => {
  const ask = state.talk!.ask!, wire = ask.wire!;
  return { type: 'conversed', ask: ask.id, result: { rev: wire.rev, v: wire.v, to: wire.now.map(turn => turn.id), acts: [],
    say: [{ kind: 'opinion', text: '답입니다.', nodes: [] }], facts: [], model: 'fixture', elapsedMs: 1 } };
};

test('once the answer about a waiting card is in, the screen no longer says it is being looked at', () => {
  for (const words of ['입금 확인은 언제 해?', '내가 말한 건 출고 지시였어']) {
    const asking = besideCard(words).state;
    assert.equal(asking.notice, '앞뒤 맥락을 살펴보고 있습니다.', words);
    const answered = play([replied], asking).state;
    assert.equal(answered.notice, undefined, words);
    assert.match(answered.say, /답입니다/, words);
    assert.equal(answered.proposal?.proposal_id, 'p1', words);
  }
});

test('an edit that is not taken from talk is told beside the waiting card, so it is not mistaken for a new one', () => {
  const asking = besideCard('내가 말한 건 출고 지시였어').state;
  const plain = replied(asking) as Extract<TurnEvent, { type: 'conversed' }>;
  const [source] = asking.talk!.ask!.wire!.now;
  const edit = { text: '출고 지시로 바꾸겠습니다.', command: { type: 'rename' as const, id: 'ship', title: '입금 확인' },
    evidence: { rev: plain.result.rev, quote: source.text, targets: [] } };
  const run = play([{ ...plain, result: { ...plain.result, acts: [{ id: source.id, act: 'command', quote: source.text }], edit } }], asking);
  assert.deepEqual(commands(run.effects), []);
  assert.equal(run.state.proposal?.proposal_id, 'p1');
  assert.match(run.state.say, /지금 미리보기는 바꾸지 않았습니다/);
  // An answer that brought no edit says nothing about the card.
  assert.doesNotMatch(play([replied], asking).state.say, /미리보기/);
});
