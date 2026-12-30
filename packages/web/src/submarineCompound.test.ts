import assert from 'node:assert/strict';
import test from 'node:test';
import type { AgentCommand, SubmarineContextEdit, SubmarineContextResult } from '@aflow/core';
import { withRo } from './submarineIntent.ts';
import { aimAt, idle, step, type BoardView, type Effect, type Pointing, type Turn, type TurnEvent } from './submarineTurn.ts';

/** Several things in one sentence: all of them in one card, or none. The boards and the sentences are made up. */
const node = (id: string, title: string, kind = 'draft') => ({ id, title, kind });
const line = (id: string, source: string, target: string, label = '') => ({ id, source, target, label });
const shop: BoardView = { id: 'shop', rev: 4, nodes: [node('a', '문의 받기'), node('b', '견적 보내기'), node('c', '계약하기'), node('d', '환불 처리'), node('t1', '검토'), node('t2', '검토')], edges: [line('e1', 'a', 'b'), line('e2', 'b', 'c'), line('e3', 'b', 'd')] };
const add = (title: string, after?: string): SubmarineContextEdit => ({ type: 'add', kind: 'draft', title, ...(after && { after }) });
const put = (title: string, edge: string, source: string, target: string): SubmarineContextEdit => ({ type: 'insert', edge, source, target, kind: 'draft', title });
const plan = (...steps: SubmarineContextEdit[]) => ({ type: 'plan' as const, steps });

function talk(luna = false, board = shop) {
  let state: Turn = idle, clock = 0;
  const effects: Effect[] = [], me = {
    board, get state() { return state; },
    send(event: TurnEvent) { const next = step(state, event, me.board); state = next.state; effects.push(...next.effects); return next.effects; },
    say(text: string, pointing: Pick<Pointing, 'kind' | 'nodes'>[] = []) {
      const from = clock += 4000;
      return me.send({ type: 'utterance', utterance: { text, board: me.board.id, from, to: from + 1000, pointing: pointing.map((item, i) => ({ ...item, board: me.board.id, from: from + i * 300, to: from + i * 300 + 250 })) } });
    },
    commands: () => effects.flatMap(effect => effect.type === 'propose' ? [effect.command] : []),
    asked: () => effects.filter(effect => effect.type === 'reason').length,
    reply(more: Partial<SubmarineContextResult>) { return me.send({ type: 'reasoned', ask: state.asks!, result: { kind: 'answer', text: '답', focus: [], model: 'gpt-6-luna', elapsedMs: 900, ...more } as SubmarineContextResult }); },
  };
  if (luna) me.send({ type: 'luna', on: true });
  return me;
}

test('several steps in one sentence become one plan, each on the board the one before left', () => {
  const said: [string, AgentCommand][] = [
    ['문의 받기와 견적 보내기 사이에 상담, 현장 방문을 순서대로 넣어 줘', plan(put('상담', 'e1', 'a', 'b'), put('현장 방문', '$1', '$1', 'b'))],
    ['상담과 현장 방문을 문의 받기와 견적 보내기 사이에 차례로 넣어 줘', plan(put('상담', 'e1', 'a', 'b'), put('현장 방문', '$1', '$1', 'b'))],
    ['계약하기 다음에 “착수금 받기”, “일정 잡기” 추가해 줘', plan(add('착수금 받기', 'c'), add('일정 잡기', '$1'))],
    ['계약하기 다음에 착수금 받기 추가하고 그 뒤에 일정 잡기 추가해 줘', plan(add('착수금 받기', 'c'), add('일정 잡기', '$1'))],
    ['계약하기 다음에 착수금 받기 넣은 다음 환불 처리 이름을 환불 접수로 바꿔 줘', plan(add('착수금 받기', 'c'), { type: 'rename', id: 'd', title: '환불 접수' })],
    ['계약하기 다음에 착수금 받기 추가하고 착수금 받기에서 환불 처리로 이어 줘', plan(add('착수금 받기', 'c'), { type: 'connect', source: '$1', target: 'd' })],
    ['문의 받기 다음에 상담 넣어 주고 상담 다음에 현장 방문 넣어 줘', plan(put('상담', 'e1', 'a', 'b'), put('현장 방문', '$1', '$1', 'b'))],
    ['상담, 현장 방문 추가하고 둘을 이어 줘', plan(add('상담'), add('현장 방문'), { type: 'connect', source: '$1', target: '$2' })],
    ['견적 보내기에 별도 갈래로 상담 추가하고 그 뒤에 현장 방문 추가해 줘', plan(add('상담', 'b'), add('현장 방문', '$1'))],
  ];
  for (const luna of [false, true]) for (const [text, command] of said) {
    const me = talk(luna);
    me.say(text);
    assert.deepEqual([me.commands(), me.asked()], [[command], 0], text);
    assert.ok(aimAt(me.state).every(id => shop.nodes.some(item => item.id === id)), 'only what is on the board can be pointed at');
  }
  const pointed = talk();
  pointed.say('여기 다음에 착수금 받기 추가하고 그 뒤에 일정 잡기 추가해 줘', [{ kind: 'select', nodes: ['c'] }]);
  assert.deepEqual(pointed.commands(), [plan(add('착수금 받기', 'c'), add('일정 잡기', '$1'))]);
});

test('when one of several cannot be worked out nothing is proposed: the model gets the whole sentence once, or it is asked', () => {
  for (const text of ['계약하기 다음에 착수금 받기 추가하고 어디 적당한 데로 보내 두고 정리해 줘', '계약하기 다음에 착수금 받기 추가하고 배송팀 다음에 일정 잡기 추가해 줘', '상담 추가하고 현장 방문 추가해 줘', '계약하기 다음에 착수금 받기 추가하고 화면을 확대해 줘']) {
    const off = talk();
    off.say(text);
    assert.deepEqual(off.commands(), [], text);
    assert.ok(off.state.say, text);
    const on = talk(true), effects = on.say(text);
    assert.deepEqual(on.commands(), [], text);
    assert.deepEqual(effects.map(effect => effect.type === 'reason' ? effect.request.text : effect.type), [text]);
  }
  // Something that is never done makes the rest wait as well.
  for (const luna of [false, true]) for (const text of ['환불 처리 지우고 계약하기 다음에 착수금 받기 추가해 줘', '계약하기 다음에 착수금 받기 추가하고 실행해 줘']) {
    const me = talk(luna);
    me.say(text);
    assert.deepEqual([me.commands(), me.asked()], [[], 0], text);
    assert.match(me.state.say, /나머지도/);
  }
  const many = talk();
  many.say('계약하기 다음에 상담, 견적, 방문, 계측, 서명, 입금을 순서대로 넣어 줘');
  assert.deepEqual(many.commands(), []);
  assert.match(many.state.say, /다섯/);
  // A question about it does nothing either.
  for (const text of ['계약하기 다음에 착수금 받기 추가하고 그 뒤에 일정 잡기 추가하면 어떨까?', '상담 추가하고 현장 방문 추가했어?']) { const me = talk(); me.say(text); assert.deepEqual(me.commands(), [], text); }
});

test('what is unclear in one of several is asked with what could be meant, and the answer goes on with all of them', () => {
  for (const luna of [false, true]) {
    const me = talk(luna);
    me.say('견적 보내기 다음에 상담 추가하고 그 뒤에 현장 방문 추가해 줘');
    assert.deepEqual([me.commands(), me.state.phase, me.state.options.map(option => option.id)], [[], 'asking', ['e2', 'e3', 'branch']]);
    me.send({ type: 'choose', id: 'e3' });
    assert.deepEqual(me.commands(), [plan(put('상담', 'e3', 'b', 'd'), put('현장 방문', '$1', '$1', 'd'))]);
    const twins = talk(luna);
    twins.say('검토 이름을 1차 검토로 바꾸고 계약하기 다음에 착수금 받기 추가해 줘');
    assert.deepEqual([twins.commands(), twins.state.options.map(option => option.id)], [[], ['t1', 't2']]);
    twins.say('두 번째');
    assert.deepEqual(twins.commands(), [plan({ type: 'rename', id: 't2', title: '1차 검토' }, add('착수금 받기', 'c'))]);
    // Not said whether it is one name or two.
    const names = talk(luna);
    names.say('계약하기 다음에 착수금과 일정표 추가해 줘');
    assert.deepEqual([names.commands(), names.state.options.length], [[], 2]);
    names.send({ type: 'choose', id: names.state.options[0].id });
    assert.deepEqual(names.commands(), [add('착수금과 일정표', 'c')]);
    const two = talk(luna);
    two.say('계약하기 다음에 착수금과 일정표 추가해 줘');
    two.say('두 번째');
    assert.deepEqual(two.commands(), [plan(add('착수금', 'c'), add('일정표', '$1'))]);
  }
});

test('a name that only looks like several stays one', () => {
  for (const [text, title] of [['계약하기 다음에 결과 확인 추가해 줘', '결과 확인'], ['계약하기 다음에 “재료 넣고 섞기” 추가해 줘', '재료 넣고 섞기'], ['계약하기 다음에 재고 확인 추가해 줘', '재고 확인'], ['계약하기 다음에 “상담과 견적” 추가해 줘', '상담과 견적'], ['계약하기 다음에 1,000원 할인 추가해 줘', '1,000원 할인']]) {
    const me = talk();
    me.say(text);
    assert.deepEqual(me.commands(), [add(title, 'c')], text);
  }
});

test('a plan of the model is one card, checked step by step on the open board', () => {
  const ask = () => { const me = talk(true); me.say('상담이랑 방문도 들어가야 할 것 같은데 알아서 잡아 줘'); assert.equal(me.asked(), 1); return me; };
  const good = plan(put('상담', 'e1', 'a', 'b'), put('현장 방문', '$1', '$1', 'b'));
  const me = ask();
  me.reply({ kind: 'propose', text: '두 단계를 넣겠습니다.', command: good });
  assert.deepEqual([me.commands(), aimAt(me.state)], [[good], ['a', 'b']]);
  for (const steps of [
    [put('상담', 'e1', 'a', 'b'), put('현장 방문', 'e1', 'a', 'b')], [put('상담', 'gone', 'a', 'b'), add('현장 방문', '$1')], [add('상담', 'c'), add('현장 방문', '$2')], [add('상담', 'c'), add('', '$1')],
    [add('상담', 'c'), { type: 'connect', source: 'a', target: 'b' }], [add('상담', 'c'), { type: 'rename', id: 'nobody', title: '방문' }],
  ] as SubmarineContextEdit[][]) {
    const bad = ask();
    assert.deepEqual(bad.reply({ kind: 'propose', command: { type: 'plan', steps } }), [], JSON.stringify(steps));
    assert.ok(bad.state.say);
  }
});

test('a plan is confirmed, stopped and left as one', () => {
  const me = talk(true);
  me.say('계약하기 다음에 착수금 받기 추가하고 그 뒤에 일정 잡기 추가해 줘');
  const ops = [{ op: 'node.add' as const, node: { id: 'x1', title: '착수금 받기', kind: 'draft' as const } }, { op: 'node.add' as const, node: { id: 'x2', title: '일정 잡기', kind: 'draft' as const } }, { op: 'edge.add' as const, edge: line('k1', 'c', 'x1') }, { op: 'edge.add' as const, edge: line('k2', 'x1', 'x2') }];
  const targets = { nodes: ['c', 'x1', 'x2'], edges: ['k1', 'k2'] };
  me.send({ type: 'proposed', epoch: me.state.epoch, proposal: { proposal_id: 'p1', digest: 'd', tier: 'T2', reasons: ['many'], summary: '두 단계', warnings: [], ops, targets, base_rev: 4 } });
  assert.equal(me.state.phase, 'preview');
  const stopped = step(me.state, { type: 'stop' }, shop);
  assert.deepEqual(step(stopped.state, { type: 'confirm', proposalId: 'p1' }, shop).effects, []);
  me.send({ type: 'confirm', proposalId: 'p1' });
  me.send({ type: 'applied', epoch: me.state.epoch, receipt: { receipt_id: 'p1', flow_id: 'shop', rev: 5, type: 'plan', summary: '두 단계', targets, applied_at: '' } });
  assert.equal(me.state.phase, 'idle');
  me.say('방금 추가한 것 다음에 알림 추가해 줘');
  assert.deepEqual(me.commands().at(-1), add('알림', 'x2'), 'the last step that was made');
  me.say('취소');
  me.say('착수금 받기 다음은 뭐야?');
  assert.match(me.state.say, /일정 잡기/);
});

test('several things next to a card: the card stays, and a plan of the model waits behind it whole', () => {
  const card = (me: ReturnType<typeof talk>, command: AgentCommand) => me.send({ type: 'proposed', epoch: me.state.epoch, proposal: { proposal_id: 'p' + me.commands().length, digest: 'd', tier: 'T2', reasons: [], summary: JSON.stringify(command).slice(0, 40), warnings: [], ops: [], targets: { nodes: [], edges: [] }, base_rev: 4 } });
  const two = '계약하기 다음에 착수금 받기 추가하고 그 뒤에 일정 잡기 추가해 줘';
  const off = talk();
  off.say('환불 처리 이름을 환불 접수로 바꿔 줘');
  card(off, off.commands()[0]);
  const shown = off.state.proposal;
  off.say(two);
  assert.deepEqual([off.state.proposal, off.commands().length, off.state.queue], [shown, 1, undefined]);
  assert.match(off.state.say, /먼저 지금 미리보기/);

  for (const [steps, works] of [[[add('착수금 받기', 'c'), add('일정 잡기', '$1')], true], [[put('상담', 'gone', 'a', 'b'), add('일정 잡기', '$1')], false]] as [SubmarineContextEdit[], boolean][]) {
    const on = talk(true);
    on.say('환불 처리 이름을 환불 접수로 바꿔 줘');
    card(on, on.commands()[0]);
    const before = on.state.proposal!;
    on.say('그리고 ' + two);
    assert.equal(on.asked(), 1);
    assert.deepEqual(on.reply({ kind: 'propose', text: '두 단계를 넣겠습니다.', command: { type: 'plan', steps } as never }), []);
    assert.deepEqual([on.state.proposal, on.state.queue?.length], [before, works ? 1 : undefined]);
    on.send({ type: 'confirm', proposalId: before.proposal_id });
    on.send({ type: 'applied', epoch: on.state.epoch, receipt: { receipt_id: before.proposal_id, flow_id: 'shop', rev: 5, type: 'rename', summary: '이름', targets: { nodes: ['d'], edges: [] }, applied_at: '' } });
    assert.deepEqual(on.commands().slice(1), works ? [{ type: 'plan', steps }] : []);
  }
});

test('a stop while the model works on several things: its answer makes nothing', () => {
  const me = talk(true);
  me.say('상담이랑 방문도 들어가야 할 것 같은데 알아서 잡아 줘');
  const ask = me.state.asks!;
  me.send({ type: 'stop' });
  assert.deepEqual(me.send({ type: 'reasoned', ask, result: { kind: 'propose', text: '넣겠습니다.', focus: [], model: 'gpt-6-luna', elapsedMs: 9, command: { type: 'plan', steps: [add('상담', 'c'), add('방문', '$1')] } } as SubmarineContextResult }), []);
  assert.deepEqual([me.commands(), me.state.phase], [[], 'idle']);
});

test('while several things are being said the first of them is drawn, and nothing is proposed', () => {
  const me = talk(), text = '계약하기 다음에 착수금 받기 추가하고 그 뒤에 일정 잡기 추가해 줘', drawn: AgentCommand[] = [];
  me.send({ type: 'listen' });
  for (let i = 1; i <= text.length; i++) {
    assert.deepEqual(me.send({ type: 'partial', hearing: me.state.hearing!, revision: i, utterance: { text: text.slice(0, i), board: 'shop', from: 1000, to: 1000 + i * 50, pointing: [] } }), []);
    if (me.state.live?.command) drawn.push(me.state.live.command);
  }
  assert.ok(drawn.some(command => command.type === 'add' && command.title === '착수금 받기'), JSON.stringify(drawn.slice(0, 3)));
  assert.deepEqual(drawn.at(-1), plan(add('착수금 받기', 'c'), add('일정 잡기', '$1')));
  assert.deepEqual(me.commands(), []);
});

test('"각각" gives each its own line from the node, and what is there already is joined', () => {
  for (const luna of [false, true]) {
    for (const text of ['계약하기 뒤에 후기 요청이랑 쿠폰 발송 각각 연결해 줘', '계약하기 다음에 후기 요청, 쿠폰 발송 각각 추가해 줘', '계약하기 뒤에 별도 갈래로 후기 요청이랑 쿠폰 발송 각각 추가해 줘']) {
      const me = talk(luna);
      me.say(text);
      assert.deepEqual([me.commands(), me.asked()], [[plan(add('후기 요청', 'c'), add('쿠폰 발송', 'c'))], 0], text);
    }
    const there = talk(luna);
    there.say('계약하기 뒤에 환불 처리랑 쿠폰 발송 각각 연결해 줘');
    assert.deepEqual(there.commands(), [plan({ type: 'connect', source: 'c', target: 'd' }, add('쿠폰 발송', 'c'))]);
    // It goes on somewhere already.
    const on = talk(luna);
    on.say('문의 받기 뒤에 후기 요청이랑 쿠폰 발송 각각 연결해 줘');
    assert.deepEqual([on.commands(), on.state.options.map(option => option.id)], [[], ['branch']]);
    on.send({ type: 'choose', id: 'branch' });
    assert.deepEqual(on.commands(), [plan(add('후기 요청', 'a'), add('쿠폰 발송', 'a'))]);
  }
});

test('a card of several steps that is turned down can no longer be saved, and what is said instead takes its place', () => {
  const shown = (luna: boolean) => {
    const me = talk(luna);
    me.say('문의 받기와 견적 보내기 사이에 상담, 현장 방문을 순서대로 넣어 줘');
    me.send({ type: 'proposed', epoch: me.state.epoch, proposal: { proposal_id: 'p1', digest: 'd', tier: 'T2', reasons: [], summary: '두 단계', warnings: [], ops: [], targets: { nodes: [], edges: [] }, base_rev: 4 } });
    assert.equal(me.state.phase, 'preview');
    return me;
  };
  for (const luna of [false, true]) {
    for (const text of ['아니 그거 말고', '아니 거기 말고 여기', '아니야', '아니 그거 아니야', '아니 별도 갈래로', '아니 계약하기 다음에 가 추가하고 어디 적당한 데로 보내 두고 정리해 줘']) {
      const me = shown(luna);
      me.say(text);
      assert.notEqual(me.state.phase, 'preview', text);
      assert.deepEqual(me.send({ type: 'confirm', proposalId: 'p1' }), [], text);
      assert.equal(me.commands().length, 1, text);
    }
    for (const [text, command] of [['아니 말고 계약하기 뒤에 후기 요청 추가해 줘', add('후기 요청', 'c')], ['아니 계약하기 다음에 후기 요청, 쿠폰 발송 차례로 추가해 줘', plan(add('후기 요청', 'c'), add('쿠폰 발송', '$1'))]] as [string, AgentCommand][]) {
      const me = shown(luna);
      me.say(text);
      assert.deepEqual([me.commands().at(-1), me.commands().length, me.asked(), me.state.queue], [command, 2, 0, undefined], text);
      assert.deepEqual(me.send({ type: 'confirm', proposalId: 'p1' }), [], text);
    }
  }
  const undo = talk();
  undo.say('방금 것 되돌려 줘');
  undo.send({ type: 'proposed', epoch: undo.state.epoch, proposal: { proposal_id: 'u1', digest: 'd', tier: 'T1', reasons: [], summary: '되돌리기', warnings: [], ops: [], targets: { nodes: [], edges: [] }, base_rev: 4 } });
  undo.say('아니 그거 말고');
  assert.deepEqual(undo.send({ type: 'confirm', proposalId: 'u1' }), []);
});

test('"갈래로 이어 줘" is a line of its own, for one as for several', () => {
  const one = talk(), two = talk();
  one.say('문의 받기에서 후기 요청을 별도 갈래로 연결해 줘');
  assert.deepEqual(one.commands(), [add('후기 요청', 'a')]);
  two.say('계약하기에서 후기 요청이랑 쿠폰 발송을 각각 갈래로 연결해 줘');
  assert.deepEqual(two.commands(), [plan(add('후기 요청', 'c'), add('쿠폰 발송', 'c'))]);
});

// ---------------- what is shown is turned down ----------------
const NEXT = '환불 처리 뒤에 후기 요청 추가해 줘', NEW = add('후기 요청', 'd');
const CARD_ORDERS = ['계약하기 다음에 포장 추가해 줘', '문의 받기와 견적 보내기 사이에 상담, 현장 방문을 순서대로 넣어 줘', '계약하기 이름을 계약 체결로 바꿔 줘', '계약하기에서 환불 처리로 이어 줘', '방금 것 되돌려 줘'];
function carded(order: string, luna = false) {
  const me = talk(luna);
  me.say(order);
  me.send({ type: 'proposed', epoch: me.state.epoch, proposal: { proposal_id: 'old', digest: 'd', tier: 'T2', reasons: [], summary: '옛 카드', warnings: [], ops: [], targets: { nodes: [], edges: [] }, base_rev: 4 } });
  assert.equal(me.state.phase, 'preview', order);
  return me;
}

test('whatever turns a card down, the button cannot save it, and a new order takes its place', () => {
  const why = ['그거 말고', '틀렸어', '그거 아니야', '그게 아니라', '방금 건 말고', '그 제안 말고', '그렇게 말고', '잘못됐어,', '별로야', '싫어', '이거 아닌데', '마음에 안 들어', '그거 빼고', '그거 취소하고', '아니 그거 말고', '아 틀렸어 그거 말고'];
  for (const luna of [false, true]) for (const order of CARD_ORDERS) for (const no of why) {
    const alone = carded(order, luna);
    alone.say(no);
    assert.notEqual(alone.state.phase, 'preview', order + ' / ' + no);
    assert.deepEqual(alone.send({ type: 'confirm', proposalId: 'old' }), [], order + ' / ' + no);
    // The new order comes after a pause.
    if (!luna) { alone.say(NEXT); assert.deepEqual([alone.commands().at(-1), alone.state.queue], [NEW, undefined], order + ' / ' + no + ' … '); }
    const both = carded(order, luna);
    both.say(no + ' ' + NEXT);
    assert.deepEqual([both.commands().at(-1), both.commands().length, both.asked(), both.state.queue], [NEW, 2, 0, undefined], order + ' / ' + no + ' ' + NEXT);
    assert.deepEqual(both.send({ type: 'confirm', proposalId: 'old' }), []);
  }
});

test('one thing more, a question and a remark leave the card as it is', () => {
  for (const order of CARD_ORDERS) for (const text of [NEXT, '그리고 ' + NEXT, '환불 처리 뒤에 잘못 배송 처리 추가해 줘', '환불 처리 뒤에 틀린 그림 찾기 추가해 줘', '환불 처리 뒤에 갈래 말고 후기 요청 추가해 줘', '그거 말고 뭐가 있어?', '날씨 좋다']) {
    const me = carded(order), shown = me.state.proposal;
    me.say(text);
    assert.deepEqual([me.state.phase, me.state.proposal], ['preview', shown], order + ' / ' + text);
  }
});

test('a name that is replaced replaces that name, in one step or among several', () => {
  const one = carded(CARD_ORDERS[0]);
  one.say('포장 말고 배송 추가해 줘');
  assert.deepEqual(one.commands().at(-1), add('배송', 'c'));
  const many = carded(CARD_ORDERS[1]);
  many.say('상담 말고 전화 상담 추가해 줘');
  assert.deepEqual(many.commands().at(-1), plan(put('전화 상담', 'e1', 'a', 'b'), put('현장 방문', '$1', '$1', 'b')));
  const place = carded(CARD_ORDERS[0]);
  place.say('계약하기 말고 환불 처리 뒤에 후기 요청 추가해 줘');
  assert.deepEqual([place.commands().at(-1), place.state.queue], [NEW, undefined]);
  const name = carded(CARD_ORDERS[0]);
  name.say('그거 말고 이름을 배송으로 해 줘');
  assert.deepEqual(name.commands().at(-1), add('배송', 'c'));
});

test('a card that was turned down does not come back: not from the server, not from the model, not from a sentence that is cut off', () => {
  for (const luna of [false, true]) {
    const early = talk(luna);
    early.say(CARD_ORDERS[1]);
    const epoch = early.state.epoch;
    early.say('틀렸어');
    const late = early.send({ type: 'proposed', epoch, proposal: { proposal_id: 'old', digest: 'd', tier: 'T2', reasons: [], summary: '늦은 카드', warnings: [], ops: [], targets: { nodes: [], edges: [] }, base_rev: 4 } });
    assert.deepEqual([late.map(effect => effect.type), early.state.phase === 'preview'], [['withdraw'], false]);
    assert.deepEqual(early.send({ type: 'confirm', proposalId: 'old' }), []);
  }
  // The words of the model about what was asked before.
  const model = talk(true);
  model.say('상담이랑 방문도 들어가야 할 것 같은데 알아서 잡아 줘');
  const ask = model.state.asks!;
  model.say('틀렸어 ' + NEXT);
  model.send({ type: 'reasoned', ask, result: { kind: 'propose', text: '넣겠습니다.', focus: [], model: 'gpt-6-luna', elapsedMs: 9, command: { type: 'plan', steps: [add('상담', 'c'), add('방문', '$1')] } } as SubmarineContextResult });
  assert.deepEqual(model.commands(), [NEW]);
  // While it is being said nothing can be saved, and what is heard is not drawn as the old card.
  const live = carded(CARD_ORDERS[1]);
  live.send({ type: 'listen' });
  live.send({ type: 'partial', hearing: live.state.hearing!, revision: 1, utterance: { text: '그거 말고', board: 'shop', from: 90000, to: 90400, pointing: [] } });
  assert.equal(live.state.live?.act, 'halt');
  assert.ok(!live.send({ type: 'confirm', proposalId: 'old' }).some(effect => effect.type === 'apply'));
  live.send({ type: 'utterance', hearing: live.state.hearing, utterance: { text: '그거 말고', board: 'shop', from: 90000, to: 90400, pointing: [] } });
  assert.deepEqual(live.send({ type: 'confirm', proposalId: 'old' }), []);
});

test('the place that is pointed at after a refusal is the one that counts', () => {
  const me = carded(CARD_ORDERS[1]);
  me.send({ type: 'utterance', utterance: { text: '그거 말고 여기 뒤에 후기 요청 추가해 줘', board: 'shop', from: 90000, to: 93000,
    words: [['그거', 90000], ['말고', 90300], ['여기', 91000], ['뒤에', 91400], ['후기', 91700], ['요청', 92000], ['추가해', 92300], ['줘', 92700]].map(([text, from]) => ({ text: text as string, from: from as number, to: from as number + 250 })),
    pointing: [{ kind: 'hover', nodes: ['a'], board: 'shop', from: 89900, to: 90300 }, { kind: 'hover', nodes: ['d'], board: 'shop', from: 90900, to: 91500 }] } });
  assert.deepEqual(me.commands().at(-1), NEW);
});

// ---------------- only the name becomes the name ----------------
test('how many, how and what was said before the order are no part of a name: typed, spoken, half said, alone or among several', () => {
  const place = '계약하기 다음에 ';
  const said: [string, AgentCommand][] = [
    ...['후기 요청을 새로 만들어 줘', '후기 요청 하나 새로 추가해 줘', '새로 후기 요청 추가해 줘', '후기 요청을 하나 새로 만들어 줘', '후기 요청을 새로 하나 만들어 줘', '후기 요청을 하나 더 넣어 줘', '후기 요청을 추가로 넣어 줘', '후기 요청을 예쁘게 넣어 줘', '새로 하나 후기 요청 넣어 줘', '후기 요청이라는 걸 새로 넣어 줘', '후기 요청이라고 새로 하나 넣어 줘', '“후기 요청”을 새로 하나 넣어 줘'].map((text): [string, AgentCommand] => [place + text, add('후기 요청', 'c')]),
    ['후기 요청을 새로 하나 계약하기 다음에 넣어 줘', add('후기 요청', 'c')], ['후기 요청 메모 새로 만들어 줘', { type: 'add', kind: 'note', title: '후기 요청' }],
    ['문의 받기와 견적 보내기 사이에 후기 요청을 새로 하나 끼워 줘', put('후기 요청', 'e1', 'a', 'b')], ['계약하기 이름을 계약 체결로 새로 바꿔 줘', { type: 'rename', id: 'c', title: '계약 체결' }], ['계약하기를 새로 계약 체결로 다시 바꿔 줘', { type: 'rename', id: 'c', title: '계약 체결' }],
    [place + '후기 요청 하나랑 쿠폰 발송 하나 새로 추가해 줘', plan(add('후기 요청', 'c'), add('쿠폰 발송', '$1'))], [place + '후기 요청이랑 쿠폰 발송을 새로 순서대로 넣어 줘', plan(add('후기 요청', 'c'), add('쿠폰 발송', '$1'))],
    ...['다시 할게', '아까 하던 거 계속하자', '미안 잠깐 딴 데 봤어', '아무튼', '이제 됐다', '아 맞다'].map((before): [string, AgentCommand] => [before + ' ' + place + '후기 요청을 새로 만들어 줘', add('후기 요청', 'c')]), ['돌아왔어 후기 요청 메모 추가해 줘', { type: 'add', kind: 'note', title: '후기 요청' }],
  ];
  for (const luna of [false, true]) for (const [text, command] of said) {
    const typed = talk(luna), spoken = talk(luna);
    typed.say(text);
    assert.deepEqual([typed.commands(), typed.asked()], [[command], 0], text);
    spoken.send({ type: 'listen' });
    for (let i = 1; i <= text.length; i++) {
      spoken.send({ type: 'partial', hearing: spoken.state.hearing!, revision: i, utterance: { text: text.slice(0, i), board: 'shop', from: 1000, to: 1000 + i * 50, pointing: [] } });
      const drawn = spoken.state.live?.command, names = !drawn ? [] : drawn.type === 'plan' ? drawn.steps.flatMap(edit => 'title' in edit ? [edit.title] : []) : 'title' in drawn ? [drawn.title] : [];
      for (const name of names) assert.doesNotMatch(name, /새로|하나 |[을를] |다시|됐|봤|할게/, text.slice(0, i));
    }
    spoken.send({ type: 'utterance', hearing: spoken.state.hearing, utterance: { text, board: 'shop', from: 1000, to: 5000, pointing: [] } });
    assert.deepEqual(spoken.commands(), [command], text);
  }
});

test('a name that needs such a word keeps it, and quotes keep everything', () => {
  for (const title of ['새로 고침 안내', '새로 온 손님 안내', '새로운 후기 요청', '다시 확인', '고객을 위한 안내', '재고를 세는 사람', '재료를 섞기', '가을 신메뉴', '마을 회관 연락', '하나은행 입금 확인', '두 개 묶음 포장', '동네 가게 연락', '참석자 확인', '빨래 접수', '갈래 정리표', '사용 안내']) for (const text of ['계약하기 다음에 ' + title + ' 추가해 줘', '계약하기 이름을 ' + withRo(title) + ' 바꿔 줘']) {
    const me = talk();
    me.say(text);
    const command = me.commands()[0];
    assert.equal(command && 'title' in command && command.title, title, text + ' ' + me.state.say);
  }
  for (const title of ['후기 요청을 새로', '새로 하나', '다시 할게 메모', '파일을 업로드', '다시 후기 요청', '틀렸어 모음']) {
    const me = talk();
    me.say('계약하기 다음에 “' + title + '” 추가해 줘');
    assert.deepEqual(me.commands(), [add(title, 'c')], title);
  }
});

test('when it cannot be told where the name ends it is asked, and the words are not taken whole', () => {
  const me = talk();
  me.say('계약하기 다음에 파일을 업로드 추가해 줘');
  assert.deepEqual([me.commands(), me.state.phase], [[], 'asking']);
  me.say('파일 업로드');
  assert.deepEqual(me.commands(), [add('파일 업로드', 'c')]);
  for (const [answer, title] of [['첫 번째', '후기 요청'], ['두 번째', '다시 후기 요청'], ['후기 요청', '후기 요청'], ['다시 후기 요청', '다시 후기 요청']]) {
    const two = talk();
    two.say('계약하기 다음에 다시 후기 요청 추가해 줘');
    assert.deepEqual([two.commands(), two.state.options.map(option => option.title)], [[], ['후기 요청', '다시 후기 요청']]);
    two.say(answer);
    assert.deepEqual(two.commands(), [add(title, 'c')], answer);
  }
});
