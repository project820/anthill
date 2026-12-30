import assert from 'node:assert/strict';
import test from 'node:test';
import { applyOps, type AgentProposal, type AgentReceipt, type FlowDoc } from '@aflow/core';
import { parseIntent } from './submarineIntent.ts';
import { sketch } from './submarineLiveIntent.ts';
import { aimAt, idle, step, type BoardView, type Effect, type Pointing, type Turn, type TurnEvent } from './submarineTurn.ts';

const node = (id: string, title: string, kind = 'draft', more = {}) => ({ id, title, kind, ...more });
const board: BoardView = { id: 'flow',
  nodes: [node('cake', '케이크 예약 받기'), node('memo', '입금 확인', 'note', { body: '계좌 이체만 받는다' }), node('ship', '출고 지시'), node('pack', '포장'), node('alone', '고객 안내')],
  edges: [{ id: 'e1', source: 'cake', target: 'ship' }, { id: 'e2', source: 'ship', target: 'pack' }] };
const at = (id: string, from: number, to: number, kind: Pointing['kind'] = 'hover'): Pointing => ({ kind, board: 'flow', from, to, nodes: [id] });
const proposal = (id: string, nodes: string[] = []): AgentProposal => ({ proposal_id: id, digest: id, tier: 'T1', reasons: [], summary: '미리보기 ' + id, warnings: [], ops: [], targets: { nodes, edges: [] }, base_rev: 1 });
const receipt = (id: string, nodes: string[] = []): AgentReceipt => ({ receipt_id: id, flow_id: 'flow', rev: 2, type: 'add', summary: '메모 추가 · 입금 확인', targets: { nodes, edges: [] }, applied_at: '' });

/** Someone who keeps talking: the microphone stays on, and every utterance begins by itself. */
function talk(from: Turn = idle, on: BoardView = board) {
  let state = from, revision = 0;
  const effects: Effect[] = [];
  const me = {
    get state() { return state; }, effects,
    send(event: TurnEvent) { const next = step(state, event, on); state = next.state; effects.push(...next.effects); return next.effects; },
    /** What recognition has so far. */
    hear(text: string, pointing: Pointing[] = [], more = {}) {
      if (!state.hearing) me.send({ type: 'listen' });
      const made = me.send({ type: 'partial', hearing: state.hearing!, revision: ++revision, utterance: { text, board: on.id, from: 1000, to: 3000, pointing, ...more } });
      assert.deepEqual(made, [], 'words that are not finished ask nothing of the server');
      return state.live!;
    },
    end(text: string, pointing: Pointing[] = []) {
      if (!state.hearing) me.send({ type: 'listen' });
      return me.send({ type: 'utterance', hearing: state.hearing, utterance: { text, board: on.id, from: 1000, to: 3000, pointing } });
    },
    shown(id: string, nodes: string[] = []) { me.send({ type: 'proposed', epoch: state.epoch, proposal: proposal(id, nodes) }); assert.equal(state.phase, 'preview'); },
    save(id: string, nodes: string[] = []) { me.send({ type: 'confirm', proposalId: id }); assert.equal(state.phase, 'applying'); return me.send({ type: 'applied', epoch: state.epoch, receipt: receipt(id, nodes) }); },
    commands: () => effects.flatMap(effect => effect.type === 'propose' ? [effect.command] : []),
  };
  return me;
}

test('the target and the draft are there before the sentence is over', () => {
  const me = talk(), here = [at('memo', 900, 3000)];
  let live = me.hear('이거', here);
  assert.deepEqual([live.act, live.aim, aimAt(me.state)], ['point', ['memo'], ['memo']]);
  live = me.hear('이거 이름을', here);
  assert.deepEqual([live.act, live.aim, live.command], ['point', ['memo'], undefined]);
  live = me.hear('이거 이름을 예약금', here);
  assert.deepEqual([live.act, live.command, live.firm], ['draft', { type: 'rename', id: 'memo', title: '예약금' }, false]);
  live = me.hear('이거 이름을 예약금 확인으로', here);
  assert.deepEqual([live.command, live.firm], [{ type: 'rename', id: 'memo', title: '예약금 확인' }, true]);
  live = me.hear('이거 이름을 예약금 확인으로 바꿔', here);
  assert.deepEqual([live.command, live.firm], [{ type: 'rename', id: 'memo', title: '예약금 확인' }, true]);
  assert.equal(me.state.phase, 'idle');
  assert.deepEqual(me.commands(), []);
  me.end('이거 이름을 예약금 확인으로 바꿔 줘', here);
  assert.deepEqual(me.commands(), [{ type: 'rename', id: 'memo', title: '예약금 확인' }]);
  assert.equal(me.state.live, undefined);
});

test('a note, a step and a line appear while they are being said', () => {
  const said: [string, Pointing[], object | undefined][] = [
    ['예약금 안내', [], undefined], ['예약금 안내 메모', [], { type: 'add', kind: 'note', title: '예약금 안내' }], ['예약금 안내 메모 추가', [], { type: 'add', kind: 'note', title: '예약금 안내' }],
    ['포장 뒤에', [], undefined], ['포장 뒤에 배송', [], { type: 'add', kind: 'draft', title: '배송', after: 'pack' }], ['포장 뒤에 배송 기사 배정 추', [], { type: 'add', kind: 'draft', title: '배송 기사 배정', after: 'pack' }],
    ['여기서', [at('cake', 900, 1500)], undefined], ['여기서 저기로', [at('cake', 900, 1500), at('memo', 1900, 2500)], { type: 'connect', source: 'cake', target: 'memo' }],
    ['케이크 예약 받기에서 입금 확인으로 연', [], { type: 'connect', source: 'cake', target: 'memo' }],
  ];
  for (const [text, pointing, command] of said) assert.deepEqual(talk().hear(text, pointing).command, command, text);
  assert.deepEqual(talk().hear('포장 뒤에').aim, ['pack']);
  assert.deepEqual(talk().hear('여기서', [at('cake', 900, 1500)]).aim, ['cake']);
  // A name is pointed at as soon as it can be only one.
  assert.deepEqual(talk().hear('케이크 예약').aim, ['cake']);
  // The name of a memo that is there is that memo, until something else is said.
  const there = talk().hear('입금 확인 메모');
  assert.deepEqual([there.aim, there.command], [['memo'], undefined]);
});

test('the draft stands still while the end of the order is being said', () => {
  for (const [start, ends] of [['포장 이름을 선물 포장으로 바꿔', [' 주', ' 주어', '주어', ' 주세', ' 주세요']], ['포장 뒤에 배송 만들어', [' 주', ' 주어', ' 주십시']], ['예약금 안내 메모 추가해', [' 주', '주어', ' 주세']]] as [string, string[]][]) {
    const { command, firm } = talk().hear(start);
    assert.ok(command && firm, start);
    for (const end of ends) assert.deepEqual([talk().hear(start + end).command, talk().hear(start + end).firm], [command, true], start + end);
  }
  // A name that is still growing keeps its syllable.
  assert.deepEqual(talk().hear('포장 뒤에 고객 주').command, { type: 'add', kind: 'draft', title: '고객 주', after: 'pack' });
});

test('too little is waited for', () => {
  for (const text of ['', '음', '그', '저기요', '추가', '오늘 날씨가', '아 그러니까']) {
    const live = talk().hear(text);
    assert.deepEqual([live.act, live.aim, live.command], ['listen', [], undefined], text);
  }
});

test('a draft goes away when the sentence turns into something else', () => {
  const here = [at('memo', 900, 3000)];
  for (const [first, then] of [['예약금 안내 메모 추가', '예약금 안내 메모 추가하지 말고'], ['예약금 안내 메모 추가', '예약금 안내 메모 추가하면 어떨까'], ['예약금 안내 메모 추가', '예약금 안내 메모 추가했어'],
    ['이거 이름을 포장으로 바꾸', '이거 이름을 포장으로 바꾸지 마']]) {
    const me = talk();
    assert.ok(me.hear(first, here).command, first);
    assert.equal(me.hear(then, here).command, undefined, then);
  }
  // Recognition takes words back as well.
  const me = talk();
  assert.deepEqual(me.hear('포장 뒤에 반품 접수').command, { type: 'add', kind: 'draft', title: '반품 접수', after: 'pack' });
  assert.deepEqual(me.hear('포장 뒤에 반품 접수 말고 교환 접수').command, { type: 'add', kind: 'draft', title: '교환 접수', after: 'pack' });
  assert.deepEqual(me.commands(), []);
});

test('breaking in: the first "아니" halts, and the new target is aimed at before the sentence ends', () => {
  const me = talk();
  me.end('이거 이름을 예약금 확인으로 바꿔 줘', [at('cake', 900, 1900)]);
  me.shown('p1');
  assert.equal(me.hear('아니').act, 'halt');
  assert.deepEqual(aimAt(me.state), []);
  assert.deepEqual(me.send({ type: 'confirm', proposalId: 'p1' }), [], 'the old card cannot be confirmed meanwhile');
  const live = me.hear('아니 여기', [at('memo', 900, 3000)]);
  assert.deepEqual([live.act, live.aim, live.command], ['draft', ['memo'], { type: 'rename', id: 'memo', title: '예약금 확인' }]);
  const made = me.end('아니 여기, 거기 말고', [at('memo', 900, 3000)]);
  assert.deepEqual(made.map(effect => effect.type), ['withdraw', 'propose']);
  assert.deepEqual(me.commands().at(-1), { type: 'rename', id: 'memo', title: '예약금 확인' });
  assert.deepEqual(me.send({ type: 'confirm', proposalId: 'p1' }), []);
});

test('a word misheard as a correction leaves the card as it was', () => {
  const me = talk();
  me.end('예약금 안내 메모 추가해 줘');
  me.shown('p1');
  assert.equal(me.hear('아니').act, 'halt');
  me.send({ type: 'unheard', hearing: me.state.hearing! });
  assert.deepEqual([me.state.phase, me.state.live, me.state.proposal?.proposal_id], ['preview', undefined, 'p1']);
  assert.deepEqual(me.send({ type: 'confirm', proposalId: 'p1' }).map(effect => effect.type), ['apply']);
});

test('the name can be corrected as well as the target', () => {
  for (const text of ['아니 계약금 확인으로', '예약금 확인 말고 계약금 확인으로', '이름은 계약금 확인으로 해 줘', '아니 계약금 확인이야']) {
    const me = talk();
    me.end('이거 이름을 예약금 확인으로 바꿔 줘', [at('memo', 900, 1900)]);
    me.shown('p1');
    me.end(text);
    assert.deepEqual(me.commands().at(-1), { type: 'rename', id: 'memo', title: '계약금 확인' }, text);
  }
});

test('one thing after another: what was said while a card waits comes next, never on that card', () => {
  const me = talk();
  me.end('포장 뒤에 배송 추가해 줘');
  me.shown('p1');
  assert.deepEqual(me.end('그리고 그 다음에 수령 확인도 추가해 줘'), [], 'the card that is shown stays');
  assert.deepEqual([me.state.phase, me.state.proposal?.proposal_id, me.state.queue?.length], ['preview', 'p1', 1]);
  assert.match(me.state.say, /이어서/);
  me.end('예약금 안내 메모도 남겨 줘');
  assert.equal(me.state.queue?.length, 2);
  // Saved by the button. The next card is only a card again, about the node that was just made.
  assert.deepEqual(me.save('p1', ['pack', 'new']).map(effect => effect.type), ['propose']);
  assert.deepEqual(me.commands().at(-1), { type: 'add', kind: 'draft', title: '수령 확인', after: 'new' });
  me.shown('p2');
  // Without it, what hangs on it goes too. The rest goes on.
  assert.deepEqual(me.send({ type: 'cancel' }).map(effect => effect.type), ['withdraw', 'propose']);
  assert.deepEqual(me.commands().at(-1), { type: 'add', kind: 'note', title: '예약금 안내' });
});

test('dropping a card drops what was to follow the node it would have made', () => {
  const me = talk();
  me.end('포장 뒤에 배송 추가해 줘');
  me.shown('p1');
  me.end('그 다음에 수령 확인 추가해 줘');
  assert.deepEqual(me.send({ type: 'cancel' }).map(effect => effect.type), ['withdraw']);
  assert.equal(me.state.queue, undefined);
});

test('a stop ends the words, the card and everything that waits', () => {
  const me = talk();
  me.end('포장 뒤에 배송 추가해 줘');
  me.shown('p1');
  me.end('예약금 안내 메모도 남겨 줘');
  me.hear('그리고 이거', [at('memo', 900, 3000)]);
  const old = me.state.hearing!;
  assert.deepEqual(me.send({ type: 'stop' }).map(effect => effect.type), ['interrupt']);
  assert.deepEqual([me.state.phase, me.state.live, me.state.queue, me.state.hearing, aimAt(me.state)], ['idle', undefined, undefined, undefined, []]);
  for (const event of [{ type: 'partial', hearing: old, revision: 99, utterance: { text: '예약금 안내 메모 추가', board: 'flow', from: 0, to: 1, pointing: [] } },
    { type: 'utterance', hearing: old, utterance: { text: '예약금 안내 메모 추가해 줘', board: 'flow', from: 0, to: 1, pointing: [] } }, { type: 'confirm', proposalId: 'p1' }] as TurnEvent[]) assert.deepEqual(me.send(event), []);
  assert.deepEqual([me.state.phase, me.state.live], ['idle', undefined]);
});

test('words from an earlier utterance or an older version change nothing', () => {
  const me = talk();
  me.hear('포장 뒤에 배송');
  const now = me.state.live, hearing = me.state.hearing!;
  const say = (more: object): TurnEvent => ({ type: 'partial', hearing, revision: 50, utterance: { text: '예약금 안내 메모', board: 'flow', from: 0, to: 1, pointing: [] }, ...more }) as TurnEvent;
  me.send(say({ revision: 0 }));
  assert.equal(me.state.live, now);
  me.send(say({ hearing: hearing - 1 }));
  assert.equal(me.state.live, now);
  me.send(say({}));
  assert.notEqual(me.state.live, now);
});

test('what was just talked about is still meant in the next sentence', () => {
  const me = talk();
  me.end('이거', [at('memo', 900, 1900)]);
  assert.match(me.state.say, /입금 확인/);
  assert.deepEqual(me.hear('이름을 예약금 확인으로').command, { type: 'rename', id: 'memo', title: '예약금 확인' });
  me.end('예약금 확인으로 바꿔 줘');
  assert.deepEqual(me.commands(), [{ type: 'rename', id: 'memo', title: '예약금 확인' }]);
  // A missing name is asked for, and the answer is only the name.
  const other = talk();
  other.end('이거 이름 좀 바꿔 줘', [at('memo', 900, 1900)]);
  assert.deepEqual([other.state.phase, other.commands()], ['asking', []]);
  other.end('예약금 확인으로');
  assert.deepEqual(other.commands(), [{ type: 'rename', id: 'memo', title: '예약금 확인' }]);
  // Nothing was talked about yet.
  assert.deepEqual(talk().end('예약금 확인으로 바꿔 줘'), []);
});

test('everyday ways of saying it', () => {
  const note = { kind: 'note', title: '예약금 안내' }, name = (text: string) => ({ type: 'name', text });
  const said: [string, object][] = [
    ['예약금 안내 메모 하나 만들자', note], ['예약금 안내라고 메모 좀 남겨 줄래', note], ['예약금 안내라고 적어 둬', note], ['메모 추가해 줘 예약금 안내', note], ['음 예약금 안내 메모 어 추가해 줘', note],
    ['예약금 안내 메모 추가해 줄 수 있어?', note], ['예약금 안내 메모가 있으면 좋겠어', note], ['예약금 안내 메모 추가하고 싶어', note],
    ['포장 다음 단계로 배송 넣어 줘', { kind: 'after', title: '배송', target: name('포장') }], ['포장 뒤에 배송이 있어야 해', { kind: 'after', title: '배송', target: name('포장') }],
    ['포장 다음에는 배송이 와야 해', { kind: 'after', title: '배송', target: name('포장') }], ['포장 뒤에다가 배송 하나 넣자', { kind: 'after', title: '배송', target: name('포장') }],
    ['포장 이름을 선물 포장으로 하자', { kind: 'rename', title: '선물 포장', target: name('포장') }], ['포장을 선물 포장이라고 바꾸자', { kind: 'rename', title: '선물 포장', target: name('포장') }],
    ['포장 이름을 선물 포장이라고 해 줘', { kind: 'rename', title: '선물 포장', target: name('포장') }], ['포장이랑 고객 안내 연결하자', { kind: 'connect', from: name('포장'), to: name('고객 안내') }],
    ['포장에서 고객 안내로 선 좀 그어 봐', { kind: 'connect', from: name('포장'), to: name('고객 안내') }],
  ];
  for (const [text, intent] of said) assert.deepEqual(parseIntent(text), intent, text);
});

test('questions are answered from the board, and the nodes are pointed at', () => {
  const ask = (text: string, pointing: Pointing[] = [], me = talk()) => { assert.deepEqual(me.end(text, pointing), [], text); return me.state; };
  let state = ask('이 다음엔 뭐가 있어', [at('cake', 900, 1900)]);
  assert.match(state.say, /출고 지시/);
  assert.deepEqual(aimAt(state), ['ship']);
  assert.match(ask('포장 다음은 뭐야?').say, /없/);
  assert.match(ask('출고 지시 앞에는 뭐가 있지').say, /케이크 예약 받기/);
  state = ask('어떤 노드가 있지');
  for (const { title } of board.nodes) assert.ok(state.say.includes(title), title);
  assert.match(state.say, /5개/);
  state = ask('이거 지우면 어떻게 돼?', [at('ship', 900, 1900)]);
  assert.match(state.say, /선 2개/);
  assert.match(state.say, /케이크 예약 받기/);
  assert.match(state.say, /포장/);
  assert.deepEqual(aimAt(state), ['ship', 'cake', 'pack']);
  state = ask('입금 확인은 뭐야?');
  assert.match(state.say, /계좌 이체만 받는다/);
  assert.match(ask('연결 안 된 노드 있어?').say, /입금 확인.*고객 안내|고객 안내.*입금 확인/);
  assert.match(ask('케이크 예약 받기랑 포장 이어져 있어?').say, /출고 지시/);
  assert.match(ask('포장 어디 있어').say, /포장/);
  // What the board does not hold is not made up.
  assert.match(ask('경쟁사는 얼마에 팔아?').say, /보드/);
});

test('"어디까지 했지" tells what was really saved and what is waiting', () => {
  const me = talk();
  assert.deepEqual(me.end('어디까지 했지'), []);
  assert.match(me.state.say, /아직.*없/);
  me.end('예약금 안내 메모 추가해 줘');
  me.shown('p1');
  me.end('어디까지 했지?');
  assert.equal(me.state.phase, 'preview');
  assert.match(me.state.say, /확정/);
  me.save('p1', ['memo']);
  me.end('지금까지 뭐 했지');
  assert.match(me.state.say, /1가지/);
  assert.match(me.state.say, /메모 추가 · 입금 확인/);
});

test('a question shows its answer on the board while it is still being asked', () => {
  const live = talk().hear('이 다음엔 뭐가', [at('cake', 900, 3000)]);
  assert.deepEqual([live.act, live.aim], ['answer', ['ship']]);
  assert.equal(talk().hear('이거 지우면', [at('ship', 900, 3000)]).command, undefined);
});

test('a draft can be drawn on the board without the server, and draws nothing it cannot', () => {
  const doc = { flow: { id: 'flow', title: '', layout: 'LR', mode: 'concept', rev: 1 }, nodes: [{ id: 'pack', kind: 'draft', title: '포장', body: '', parent: null, order: 0, x: 0, y: 0, pinned: false }], edges: [] } as unknown as FlowDoc;
  const ops = sketch(doc, { type: 'add', kind: 'draft', title: '배송', after: 'pack' });
  assert.deepEqual(applyOps(doc, ops).nodes.map(item => item.title), ['포장', '배송']);
  assert.deepEqual(ops.map(op => op.op), ['node.add', 'edge.add']);
  assert.deepEqual(sketch(doc, { type: 'rename', id: 'gone', title: '가' }), []);
  assert.deepEqual(sketch(doc, { type: 'undo' }), []);
});

test('no stream of unfinished words ever leaves an effect or moves a card', () => {
  const sentence = '아니 그리고 이거 이름을 예약금 확인으로 바꿔 줘 여기서 저기로 이어 줘 취소 멈춰 방금 것 되돌려 줘 확정해 줘 포장 뒤에 배송 추가해 줘 지워 줘 실행해 줘';
  for (const shown of [false, true]) {
    const me = talk();
    if (shown) { me.end('예약금 안내 메모 추가해 줘'); me.shown('p1'); }
    const { epoch, phase, proposal: card } = me.state;
    for (let from = 0; from < sentence.length; from += 3) for (let to = from + 1; to <= sentence.length; to += 2) {
      me.hear(sentence.slice(from, to), [at('memo', 900, 1500), at('ship', 1900, 2500)]);
      assert.deepEqual([me.state.epoch, me.state.phase, me.state.proposal], [epoch, phase, card]);
    }
  }
});

test('a chain of steps said in one go hangs together', () => {
  const me = talk();
  me.end('포장 뒤에 배송 추가해 줘');
  me.shown('p1');
  me.end('그 다음에 수령 확인 추가해 줘');
  me.end('그 다음에 후기 요청도 추가해 줘');
  me.end('수령 확인 뒤에 재구매 안내 추가해 줘');
  me.save('p1', ['pack', 'n1']);
  assert.deepEqual(me.commands().at(-1), { type: 'add', kind: 'draft', title: '수령 확인', after: 'n1' });
  me.shown('p2');
  me.save('p2', ['n1', 'n2']);
  assert.deepEqual(me.commands().at(-1), { type: 'add', kind: 'draft', title: '후기 요청', after: 'n2' });
  me.shown('p3');
  me.save('p3', ['n2', 'n3']);
  assert.deepEqual(me.commands().at(-1), { type: 'add', kind: 'draft', title: '재구매 안내', after: 'n2' });
  // After a renaming "그 다음에" is after the node that is renamed.
  const other = talk();
  other.end('이거 이름을 상자 포장으로 바꿔 줘', [at('pack', 900, 1900)]);
  other.shown('p1');
  other.end('그리고 그 다음에 배송 넣어 줘');
  other.save('p1', ['pack']);
  assert.deepEqual(other.commands().at(-1), { type: 'add', kind: 'draft', title: '배송', after: 'pack' });
});

test('dropping one step of a chain drops all that hang on it', () => {
  const me = talk();
  me.end('포장 뒤에 배송 추가해 줘');
  me.shown('p1');
  for (const text of ['그 다음에 수령 확인 추가해 줘', '그 다음에 후기 요청 추가해 줘', '예약금 안내 메모 남겨 줘']) me.end(text);
  me.send({ type: 'cancel' });
  assert.deepEqual(me.commands().at(-1), { type: 'add', kind: 'note', title: '예약금 안내' });
  assert.equal(me.state.queue, undefined);
});

test('a correction is about what was said last, not about the card that waits', () => {
  const me = talk();
  me.end('이거 이름을 예약금 확인으로 바꿔 줘', [at('memo', 900, 1900)]);
  me.shown('p1');
  me.end('포장 뒤에 배송 추가해 줘');
  const live = me.hear('아니 출고 지시 뒤에');
  assert.deepEqual([live.aim, live.command], [['ship', 'pack'], { type: 'insert', edge: 'e2', source: 'ship', target: 'pack', kind: 'draft', title: '배송' }]);
  assert.deepEqual(me.end('아니 출고 지시 뒤에'), []);
  assert.deepEqual([me.state.phase, me.state.proposal?.proposal_id], ['preview', 'p1']);
  me.save('p1', ['memo']);
  assert.deepEqual(me.commands().at(-1), { type: 'insert', edge: 'e2', source: 'ship', target: 'pack', kind: 'draft', title: '배송' });
  // The same for taking it back.
  const other = talk();
  other.end('예약금 안내 메모 추가해 줘');
  other.shown('p1');
  other.end('포장 뒤에 배송 추가해 줘');
  assert.deepEqual(other.end('아니 취소'), []);
  assert.deepEqual([other.state.phase, other.state.queue], ['preview', undefined]);
  assert.deepEqual(other.end('취소해 줘').map(effect => effect.type), ['withdraw']);
});

test('half a sentence is not taken for a question or a name', () => {
  assert.equal(talk().hear('포장 뒤').act, 'point');
  const live = talk().hear('포장 뒤에 배');
  assert.deepEqual([live.act, live.aim, live.command], ['point', ['pack'], undefined]);
  const me = talk();
  assert.deepEqual(me.end('재고 확인 다음에'), []);
  assert.equal(me.state.point, undefined);
});

test('a pause in the middle of a sentence does not lose its first half', () => {
  const two = (first: string, then: string, pointing: Pointing[] = [], gap = 2000) => {
    const me = talk();
    assert.deepEqual(me.end(first, pointing), []);
    const hearing = () => { if (!me.state.hearing) me.send({ type: 'listen' }); return me.state.hearing!; };
    const utterance = { text: then, board: 'flow', from: 3000 + gap, to: 5000 + gap, pointing: [] };
    me.send({ type: 'partial', hearing: hearing(), revision: 1, utterance });
    const live = me.state.live!;
    me.send({ type: 'utterance', hearing: hearing(), utterance });
    return { me, live };
  };
  const step = { type: 'add', kind: 'draft', title: '배송', after: 'pack' };
  let { me, live } = two('포장 뒤에', '배송 추가해 줘');
  assert.deepEqual([live.command, me.commands()], [step, [step]]);
  ({ me, live } = two('이거 이름을', '예약금 확인으로', [at('memo', 900, 1900)]));
  assert.deepEqual([live.command, me.commands()], [{ type: 'rename', id: 'memo', title: '예약금 확인' }, [{ type: 'rename', id: 'memo', title: '예약금 확인' }]]);
  ({ me } = two('예약금 안내', '메모 추가해 줘'));
  assert.deepEqual(me.commands(), [{ type: 'add', kind: 'note', title: '예약금 안내' }]);
  // A whole order needs nothing from before, and what was said long ago is over.
  ({ me } = two('포장 뒤에', '예약금 안내 메모 추가해 줘'));
  assert.deepEqual(me.commands(), [{ type: 'add', kind: 'note', title: '예약금 안내' }]);
  ({ me } = two('출고 지시 뒤에', '예약금 확인으로', [], 60_000));
  assert.deepEqual(me.commands(), []);
  // A stop forgets it.
  const other = talk();
  other.end('포장 뒤에');
  other.send({ type: 'listen' });
  other.send({ type: 'stop' });
  other.end('배송 추가해 줘');
  assert.deepEqual(other.commands(), []);
});

test('the first half of a sentence is waited for, not called wrong', () => {
  for (const [text, pointing] of [['포장 뒤에', []], ['이거 이름을', [at('pack', 900, 1900)]], ['이거 뒤에', [at('pack', 900, 1900)]]] as [string, Pointing[]][]) {
    const me = talk();
    me.end(text, pointing);
    assert.match(me.state.say, /이어서 말해/, text);
    assert.deepEqual(aimAt(me.state), ['pack'], text);
  }
});

test('"이거 뭐야" asks about the node, and is no name', () => {
  for (const text of ['이거 뭐야', '이거 뭐야?', '이건 무엇이야']) {
    const me = talk();
    assert.deepEqual(me.end(text, [at('memo', 900, 1900)]), []);
    assert.match(me.state.say, /‘입금 확인’은 메모입니다.*계좌 이체만 받는다/, text);
    assert.deepEqual(aimAt(me.state), ['memo']);
  }
});

test('the new target stays aimed at while the old one is being turned down', () => {
  const me = talk(), here = [at('memo', 900, 3000)];
  me.end('이거 이름을 예약금 확인으로 바꿔 줘', [at('cake', 900, 1900)]);
  me.shown('p1');
  for (const text of ['아니 여기', '아니 여기 거', '아니 여기 거기', '아니 여기 거기 말', '아니 여기 거기 말고']) {
    const live = me.hear(text, here);
    assert.deepEqual([live.act, live.aim, live.command], ['draft', ['memo'], { type: 'rename', id: 'memo', title: '예약금 확인' }], text);
  }
  // The other way round the new target is still to come or has just been said.
  assert.equal(me.hear('아니 거기 말', here).act, 'halt');
  assert.deepEqual(me.hear('아니 거기 말고 여기', here).aim, ['memo']);
});

test('what recognition writes for words that sound alike', () => {
  const me = talk();
  assert.deepEqual(me.hear('출고 지시해서 고객 안내로').command, { type: 'connect', source: 'ship', target: 'alone' });
  me.end('출고 지시해서 고객 안내로 이어줘');
  assert.deepEqual(me.commands(), [{ type: 'connect', source: 'ship', target: 'alone' }]);
  const other = talk();
  other.end('어떤 로드가 있지');
  assert.match(other.state.say, /5개/);
  other.end('이 로드 이름을 상자 포장으로 바꿔 줘', [at('pack', 900, 1900)]);
  assert.deepEqual(other.commands(), [{ type: 'rename', id: 'pack', title: '상자 포장' }]);
  // A title keeps the word.
  assert.deepEqual(parseIntent('로드 테스트 메모 추가해 줘'), { kind: 'note', title: '로드 테스트' });
});

test('the answers use the particle that fits the title', () => {
  const on: BoardView = { id: 'flow', nodes: [node('a', '발주하기'), node('b', '포장'), node('c', '배달')], edges: [{ id: 'e1', source: 'a', target: 'b' }, { id: 'e2', source: 'b', target: 'c' }] };
  const ask = (text: string) => { const me = talk(idle, on); me.end(text); return me.state.say; };
  assert.match(ask('발주하기는 뭐야?'), /‘발주하기’는 /);
  assert.match(ask('포장은 뭐야?'), /‘포장’은 /);
  assert.match(ask('포장 지우면 어떻게 돼?'), /‘배달’로 가는/);
  for (const text of ['발주하기는 뭐야?', '포장 지우면 어떻게 돼?', '배송 추가해 줘']) assert.doesNotMatch(ask(text), /\((?:는|를|로)\)|\(으\)/, text);
});

test('while a name is asked for, a circled node is the target and never the name', () => {
  const me = talk();
  me.end('이거 이름 바꿔 줘', [at('memo', 900, 1900)]);
  assert.equal(me.state.slot, 'title');
  assert.deepEqual(me.send({ type: 'circle', nodes: ['pack'] }), []);
  assert.deepEqual([me.state.phase, me.state.slot, me.state.draft], ['asking', 'title', { kind: 'rename', title: '', target: 'pack' }]);
  me.send({ type: 'circle', nodes: ['ship', 'alone'] });
  assert.deepEqual(me.send({ type: 'choose', id: 'ship' }), []);
  me.end('상자 포장으로');
  assert.deepEqual(me.commands(), [{ type: 'rename', id: 'ship', title: '상자 포장' }]);
  // A memo without words has no target to change.
  const other = talk();
  other.end('메모 추가해 줘');
  assert.deepEqual(other.send({ type: 'circle', nodes: ['pack'] }), []);
  assert.deepEqual([other.state.slot, other.state.draft], ['title', { kind: 'note', title: '' }]);
});

const run = (text: string, at: [number, number][] = []) => text.split(' ').map((word, i) => ({ text: word, from: at[i]?.[0] ?? 1000 + i * 300, to: at[i]?.[1] ?? 1250 + i * 300 }));

test('someone who corrects without a pause is followed within the same breath', () => {
  const say = (text: string, pointing: Pointing[] = [], me = talk(), timed = true) => {
    const words = run(text), utterance = { text, board: 'flow', from: 1000, to: words.at(-1)!.to, pointing, ...(timed && { words }) };
    me.send({ type: 'listen' });
    me.send({ type: 'partial', hearing: me.state.hearing!, revision: 1, utterance });
    const live = me.state.live!;
    return { me, live, made: me.send({ type: 'utterance', hearing: me.state.hearing, utterance }) };
  };
  // 바꿔 줘 ends at 2450, 아니 begins at 2500.
  const moving = [at('cake', 900, 2300), at('memo', 2480, 4000)];
  const other = { type: 'rename', id: 'memo', title: '예약금 확인' };
  for (const [text, pointing] of [['이거 이름을 예약금 확인으로 바꿔 줘 아니 여기 거기 말고', moving], ['이거 이름을 예약금 확인으로 바꿔 줘 아니 거기 말고 여기', moving], ['포장 이름을 예약금 확인으로 바꿔 줘 아니 입금 확인이야', []]] as [string, Pointing[]][]) {
    const { me, live, made } = say(text, pointing);
    assert.deepEqual([live.act, live.command, live.aim], ['draft', other, ['memo']], text);
    assert.deepEqual(made, [{ type: 'propose', epoch: me.state.epoch, command: other }], 'only the corrected order goes out: ' + text);
  }
  assert.deepEqual(say('예약금 안내 메모 추가해 줘 아니 계약금 안내로').me.commands(), [{ type: 'add', kind: 'note', title: '계약금 안내' }]);
  assert.deepEqual(say('예약금 안내 메모 추가해 줘 아니 포장 뒤에 배송 추가해 줘').me.commands(), [{ type: 'add', kind: 'draft', title: '배송', after: 'pack' }]);
  // Broken off, or taken back.
  assert.equal(talk().hear('예약금 안내 메모 추가해 줘 아니').act, 'halt');
  for (const text of ['예약금 안내 메모 추가해 줘 아니 취소', '예약금 안내 메모 추가해 줘 아니 하지 마']) {
    const { me, live } = say(text);
    assert.deepEqual([live.command, me.commands(), me.state.phase], [undefined, [], 'idle'], text);
  }
  // Without times it is not known which place belongs to which word.
  assert.deepEqual(say('이거 이름을 예약금 확인으로 바꿔 줘 아니 여기 거기 말고', moving, talk(), false).me.commands(), []);
  // Five are waiting: the sixth is refused, and what follows it leaves the fifth alone.
  const full = talk();
  full.end('예약금 안내 메모 추가해 줘');
  full.shown('p1');
  for (const title of ['가나', '다라', '마바', '사아', '자차']) full.end('포장 뒤에 ' + title + ' 추가해 줘');
  const { queue } = full.state;
  say('포장 뒤에 배송 추가해 줘 아니 출고 지시 뒤에', [], full);
  assert.deepEqual(full.state.queue, queue);
  // The card that waits is left alone here as well.
  const me = talk();
  me.end('예약금 안내 메모 추가해 줘');
  me.shown('p1');
  assert.deepEqual(say('포장 뒤에 배송 추가해 줘 아니 출고 지시 뒤에', [], me).made, []);
  assert.deepEqual([me.state.phase, me.state.proposal?.proposal_id, me.state.queue?.map(item => item.draft)], ['preview', 'p1', [{ kind: 'after', title: '배송', target: 'ship', line: { edge: 'e2', source: 'ship', target: 'pack' } }]]);
});

test('a word that is taken back before the order is over is not part of the name', () => {
  assert.deepEqual(parseIntent('이거 이름을 예약금 아니 계약금 확인으로 바꿔 줘'), { kind: 'rename', title: '계약금 확인', target: { type: 'point', word: '이거', nth: 0 } });
  assert.deepEqual(parseIntent('포장 아니 출고 지시 뒤에 배송 추가해 줘'), { kind: 'after', title: '배송', target: { type: 'name', text: '출고 지시' } });
  assert.deepEqual(parseIntent('“예약금 아니 계약금” 메모 추가해 줘'), { kind: 'note', title: '예약금 아니 계약금' });
});

test('a stop between two sentences forgets the first half as well', () => {
  const me = talk();
  me.end('포장 뒤에');
  assert.equal(me.state.hearing, undefined);
  assert.deepEqual(me.send({ type: 'stop' }), []);
  assert.deepEqual([me.state.half, me.state.point, aimAt(me.state)], [undefined, undefined, []]);
  me.end('배송 추가해 줘');
  assert.deepEqual(me.commands(), []);
});
