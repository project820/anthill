import assert from 'node:assert/strict';
import test from 'node:test';
import { parseAgentCommand, findSubmarineMemoryOption, parseSubmarineContextRequest, withdraw, type AgentCommand, type AgentProposal, type AgentReceipt, type SubmarineContextRequest, type SubmarineContextResult } from '@aflow/core';
import { aimAt, idle, step, type BoardView, type Effect, type Pointing, type Turn, type TurnEvent } from './submarineTurn.ts';
import { question } from './submarineConversation.ts';

import { createSubmarineSession, type SessionBoard, type SessionParts } from './submarineSession.ts';
import type { VoiceEvents } from './submarineVoice.ts';

const node = (id: string, title: string, kind = 'draft') => ({ id, title, kind });
const cake: BoardView = { id: 'flow', nodes: [node('take', '예약 접수'), node('check', '예약 확인'), node('pay', '입금 확인'), node('bake', '케이크 제작'), node('twin1', '검토'), node('twin2', '검토')],
  // Nothing comes after 예약 확인, so a step after it needs no other line. What goes in between is tried in submarineRelation.test.ts.
  edges: [{ id: 'e1', source: 'take', target: 'check' }, { id: 'e2', source: 'twin1', target: 'bake' }] };
const at = (id: string, from: number, to: number, kind: Pointing['kind'] = 'hover'): Pointing => ({ kind, board: 'flow', from, to, nodes: [id] });
const proposal = (id: string, summary: string, nodes: string[] = []): AgentProposal => ({ proposal_id: id, digest: id, tier: 'T1', reasons: [], summary, warnings: [], ops: [], targets: { nodes, edges: [] }, base_rev: 1 });
type Reason = Extract<Effect, { type: 'reason' }>;

/** Someone who talks with Submarine while the model is on. What the model says is given by the test. */
function talk({ luna = true, board = cake } = {}) {
  let state: Turn = idle, clock = 0;
  const effects: Effect[] = [];
  const me = {
    board,
    get state() { return state; }, effects,
    send(event: TurnEvent) { const next = step(state, event, me.board); state = next.state; effects.push(...next.effects); return next.effects; },
    say(text: string, pointing: Pointing[] = [], gap = 1000) {
      const from = clock += gap, to = clock += 1500;
      me.send({ type: 'listen' });
      return me.send({ type: 'utterance', hearing: state.hearing, utterance: { text, board: me.board.id, from, to, pointing: pointing.map(item => ({ ...item, from: from + item.from, to: from + item.to })) } });
    },
    asked: () => effects.filter((effect): effect is Reason => effect.type === 'reason'),
    get request() { return me.asked().at(-1)!.request; },
    reply(more: Partial<SubmarineContextResult>, ask = me.asked().at(-1)!.ask) { return me.send({ type: 'reasoned', ask, result: { kind: 'answer', text: '답', focus: [], model: 'gpt-6-luna', elapsedMs: 900, ...more } }); },
    show(id: string, summary: string, nodes: string[] = []) { const made = me.send({ type: 'proposed', epoch: state.epoch, proposal: proposal(id, summary, nodes) }); assert.equal(state.phase, 'preview'); return made; },
    save(id: string, summary: string, nodes: string[] = []) {
      assert.deepEqual(me.send({ type: 'confirm', proposalId: id }).map(effect => effect.type), ['apply']);
      return me.send({ type: 'applied', epoch: state.epoch, receipt: { receipt_id: id, flow_id: 'flow', rev: 2, type: 'add', summary, targets: { nodes, edges: [] }, applied_at: '' } satisfies AgentReceipt });
    },
    commands: () => effects.flatMap(effect => effect.type === 'propose' ? [effect.command] : []),
    history: () => state.talk!.history.map(line => line.role[0] + ' ' + line.text),
  };
  if (luna) me.send({ type: 'luna', on: true });
  return me;
}
const kinds = (effects: Effect[]) => effects.map(effect => effect.type);
const LIST = '빠진 단계로 보이는 것은 둘입니다.\n1. 예약금 안내\n2. 픽업 시간 확인';

test('a talk of several turns: what was said, answered, shown and saved goes along each time', () => {
  const me = talk();
  assert.deepEqual(kinds(me.say('케이크 예약 과정을 정리하고 싶어')), ['reason']);
  assert.deepEqual([me.request.text, me.request.history, me.request.pending], ['케이크 예약 과정을 정리하고 싶어', [], undefined]);
  assert.ok(me.state.talk?.ask);
  me.reply({ text: '예약 접수, 예약 확인, 케이크 제작 순서로 보입니다.', focus: ['take', 'check', 'bake'] });
  assert.deepEqual([me.state.say, aimAt(me.state), me.state.phase, me.state.talk?.ask], ['예약 접수, 예약 확인, 케이크 제작 순서로 보입니다.', ['take', 'check', 'bake'], 'idle', undefined]);

  me.say('어떤 단계가 빠졌어?');
  assert.deepEqual(me.request.history.map(line => line.role), ['user', 'assistant']);
  me.reply({ text: LIST, focus: ['check'] });

  // The words are not an order the board could follow by itself, and no piece of the sentence becomes a title.
  assert.deepEqual(kinds(me.say('그럼 두 번째를 아까 말한 확인 뒤에 넣자')), ['reason']);
  assert.equal(me.request.history.at(-1)!.text, LIST);
  assert.deepEqual(me.reply({ kind: 'propose', text: '2번 픽업 시간 확인을 예약 확인 뒤에 넣겠습니다.', focus: ['check'], command: { type: 'add', kind: 'draft', title: '픽업 시간 확인', after: 'check' } }),
    [{ type: 'propose', epoch: me.state.epoch, command: { type: 'add', kind: 'draft', title: '픽업 시간 확인', after: 'check' } }]);
  me.show('p1', '예약 확인 뒤에 추가 · 픽업 시간 확인', ['check', 'new']);
  assert.match(me.state.say, /2번 픽업 시간 확인/);

  // Objecting takes the card off the button before anything is worked out.
  const made = me.say('아니 그건 그대로 두고 이름만 바꿔');
  assert.deepEqual(kinds(made), ['withdraw', 'reason']);
  assert.deepEqual([me.state.phase, me.send({ type: 'confirm', proposalId: 'p1' })], ['retarget', []]);
  assert.match(me.request.pending!, /픽업 시간 확인/);
  assert.ok(me.request.history.some(line => line.role === 'assistant' && /제안.*픽업 시간 확인/.test(line.text)));
  me.reply({ kind: 'clarify', text: '넣을 자리는 두고 새 단계의 이름을 바꿀까요, 아니면 예약 확인의 이름을 바꿀까요?', focus: ['check'] });
  assert.equal(me.state.phase, 'retarget');
  me.say('새 단계 이름을 픽업 예약으로');
  me.reply({ kind: 'propose', text: '이름을 픽업 예약으로 바꿨습니다.', focus: ['check'], command: { type: 'add', kind: 'draft', title: '픽업 예약', after: 'check' } });
  me.show('p2', '예약 확인 뒤에 추가 · 픽업 예약', ['check', 'new']);

  // A question about it leaves the card where it is.
  assert.deepEqual(kinds(me.say('왜 그렇게 했지?')), ['reason']);
  assert.deepEqual([me.state.phase, me.state.proposal?.proposal_id, me.request.pending], ['preview', 'p2', '예약 확인 뒤에 추가 · 픽업 예약']);
  me.reply({ text: '2번을 고르셨고 확인 뒤라고 하셨기 때문입니다.' });
  assert.deepEqual([me.state.phase, me.state.say], ['preview', '2번을 고르셨고 확인 뒤라고 하셨기 때문입니다.']);
  assert.deepEqual(kinds(me.save('p2', '예약 확인 뒤에 추가 · 픽업 예약', ['check', 'new'])), []);
  me.say('그다음은 뭘 하면 좋을까?');
  assert.ok(me.request.history.some(line => line.text === '저장함 · 예약 확인 뒤에 추가 · 픽업 예약'));
  assert.equal(me.effects.filter(effect => effect.type === 'apply').length, 1);
});

test('a plain order does not wait for the model, and is remembered for the next sentence', () => {
  const me = talk();
  assert.deepEqual(kinds(me.say('예약 확인 뒤에 포장 추가해 줘')), ['propose']);
  me.show('p1', '예약 확인 뒤에 추가 · 포장', ['check', 'new']);
  assert.deepEqual(kinds(me.say('이거 이름을 완성으로 바꿔 줘', [at('bake', 100, 1200)])), [], 'it waits behind the card');
  assert.equal(me.state.queue?.length, 1);
  me.send({ type: 'cancel' });
  me.say('방금 왜 그걸 넣으려고 했지?');
  assert.deepEqual(me.history().slice(0, 2), ['u 예약 확인 뒤에 포장 추가해 줘', 'a 제안 · 예약 확인 뒤에 추가 · 포장']);
  assert.ok(me.history().includes('a 취소함 · 예약 확인 뒤에 추가 · 포장'));
  // Two nodes of that name: the buttons ask, which is quicker and exact.
  const other = talk();
  assert.deepEqual(other.say('검토 뒤에 포장 추가해 줘'), []);
  assert.deepEqual([other.state.phase, other.state.options.length], ['asking', 2]);
});

test('words that lean on the talk never become a title', () => {
  for (const text of ['방금 네가 말한 것 중에 환불만 추가해 줘', '둘 다 넣어 줘', '예약 확인 뒤에 두 번째 추가해 줘', '예약 확인 뒤에 아까 말한 거 넣어 줘', '예약 확인 이름은 아까 내가 말한 걸로 해', '그 앞에 하나 더 넣자', '예약 확인 뒤에 그것도 넣어 줘', '예약 확인 뒤에 나머지 전부 추가해 줘']) {
    const me = talk();
    me.say('어떤 단계가 빠졌어?');
    me.reply({ text: LIST });
    me.send({ type: 'listen' });
    me.send({ type: 'partial', hearing: me.state.hearing!, revision: 1, utterance: { text, board: 'flow', from: 0, to: 1, pointing: [] } });
    assert.equal(me.state.live?.command, undefined, 'no picture of it either: ' + text);
    me.send({ type: 'unheard', hearing: me.state.hearing! });
    assert.deepEqual(kinds(me.say(text)), ['reason'], text);
  }
  // Said in quotes it is a title.
  assert.deepEqual(kinds(talk().say('예약 확인 뒤에 “둘 다” 추가해 줘')), ['propose']);
});

test('"거기" after an answer means what the answer was about, so the model says which', () => {
  const me = talk();
  me.say('이거 이름을 완성으로 바꿔 줘', [at('bake', 100, 1200)]);
  me.show('p1', '이름 변경 · 완성', ['bake']);
  me.save('p1', '이름 변경 · 완성', ['bake']);
  assert.deepEqual(kinds(me.say('그 다음에 포장 추가해 줘')), ['propose'], 'right after the edit it is that node');
  me.send({ type: 'cancel' });
  me.say('입금은 언제 확인해?');
  me.reply({ text: '예약 확인 다음이 좋습니다.', focus: ['check'] });
  assert.deepEqual(kinds(me.say('그 다음에 포장 추가해 줘')), ['reason']);
});

test('stops, cancels, taking back and refusals stay here', () => {
  for (const [text, effects] of [['중지', []], ['취소', []], ['방금 것 되돌려 줘', ['propose']], ['다시 실행해 줘', ['propose']], ['이거 지워 줘', []], ['이거 실행해 줘', []], ['메일로 보내 줘', []], ['잠깐', []]] as [string, string[]][]) assert.deepEqual(kinds(talk().say(text)), effects, text);
  const me = talk();
  me.say('예약 확인 뒤에 포장 추가해 줘');
  me.show('p1', '포장', []);
  assert.deepEqual(kinds(me.say('넣지 마')), ['withdraw']);
});

test('only finished sentences are asked about, and nothing while it is off', () => {
  const me = talk();
  me.send({ type: 'listen' });
  for (const [i, text] of ['어떤', '어떤 단계가', '어떤 단계가 빠졌어'].entries()) assert.deepEqual(me.send({ type: 'partial', hearing: me.state.hearing!, revision: i, utterance: { text, board: 'flow', from: 0, to: 1, pointing: [] } }), []);
  const off = talk({ luna: false });
  for (const text of ['어떤 단계가 빠졌어?', '케이크 예약 과정을 정리하고 싶어', '둘 다 넣어 줘']) assert.ok(!kinds(off.say(text)).includes('reason'), text);
  assert.equal(off.state.talk, undefined);
  // What was said before it was allowed is not sent along.
  off.send({ type: 'luna', on: true });
  off.say('왜 그렇게 했지?');
  assert.deepEqual(off.request.history, []);
});

test('turning it off or going to another board forgets the talk and the answer under way', () => {
  for (const leave of ['off', 'board'] as const) {
    const me = talk();
    me.say('어떤 단계가 빠졌어?');
    const { ask } = me.asked()[0];
    if (leave === 'board') me.board = { ...cake, id: 'other' };
    assert.deepEqual(kinds(me.send(leave === 'off' ? { type: 'luna', on: false } : { type: 'board' })), ['forget'], leave);
    assert.equal(me.state.talk, undefined);
    me.reply({ kind: 'propose', text: '넣겠습니다', command: { type: 'add', kind: 'note', title: '가' } }, ask);
    assert.deepEqual(me.commands(), []);
    // Allowed anew: nothing of before, and an old answer does not fit the new numbers.
    me.send({ type: 'luna', on: true });
    me.say('뭐가 있지?');
    assert.notEqual(me.asked().at(-1)!.ask, ask);
    assert.deepEqual(me.request.history, []);
  }
});

test('a stop ends the thinking, and what comes late does nothing', () => {
  for (const event of [{ type: 'stop' }, '중지', '취소'] as (TurnEvent | string)[]) {
    const me = talk();
    me.say('두 번째를 예약 확인 뒤에 넣자');
    const effects = typeof event === 'string' ? me.say(event) : me.send(event);
    assert.ok(kinds(effects).includes('forget'), JSON.stringify(event));
    assert.equal(me.state.talk?.ask, undefined);
    me.reply({ kind: 'propose', text: '넣겠습니다', command: { type: 'add', kind: 'draft', title: '가', after: 'check' } });
    assert.deepEqual([me.commands(), me.state.phase], [[], 'idle']);
    me.say('아까 그거 다시 해 줘');
    assert.doesNotMatch(JSON.stringify(me.request), /두 번째를 예약 확인 뒤에 넣자/);
  }
});

test('a question that was not answered yet goes along with the next one', () => {
  const me = talk();
  me.say('어떤 단계가 빠졌어?');
  const first = me.asked()[0].ask;
  me.say('그리고 입금은 언제 확인해?');
  assert.equal(me.request.text, '어떤 단계가 빠졌어?\n그리고 입금은 언제 확인해?');
  assert.deepEqual(me.request.history, []);
  me.reply({ text: '낡은 답' }, first);
  assert.notEqual(me.state.say, '낡은 답');
  me.reply({ text: '새 답' });
  assert.deepEqual([me.state.say, me.history()], ['새 답', ['u 어떤 단계가 빠졌어?\n그리고 입금은 언제 확인해?', 'a 새 답']]);
});

test('an order while it thinks is done at once, and the answer still comes', () => {
  const me = talk();
  me.say('어떤 단계가 빠졌어?');
  assert.deepEqual(kinds(me.say('예약 확인 뒤에 포장 추가해 줘')), ['propose']);
  me.reply({ text: LIST });
  me.show('p1', '포장');
  assert.deepEqual([me.state.phase, me.state.notice], ['preview', LIST]);
  // An edit from the model does not push the newer card away.
  const other = talk();
  other.say('두 번째를 입금 확인 뒤에 넣자');
  other.say('예약 확인 뒤에 포장 추가해 줘');
  other.show('p1', '포장');
  assert.deepEqual(other.reply({ kind: 'propose', text: '넣겠습니다', command: { type: 'add', kind: 'draft', title: '픽업', after: 'pay' } }), []);
  assert.deepEqual([other.state.proposal?.proposal_id, other.state.queue?.map(item => item.draft)], ['p1', [{ kind: 'after', title: '픽업', target: 'pay' }]]);
  // "아니" and a plain order takes the place of what it was thinking about.
  const third = talk();
  third.say('두 번째를 입금 확인 뒤에 넣자');
  assert.deepEqual(kinds(third.say('아니 예약 확인 뒤에 포장 추가해 줘')), ['propose', 'forget']);
  third.reply({ kind: 'propose', text: '넣겠습니다', command: { type: 'add', kind: 'draft', title: '픽업', after: 'pay' } });
  assert.equal(third.commands().length, 1);
});

test('an edit from the model takes the place of the card it was about, one more comes behind it', () => {
  const command = { type: 'add', kind: 'draft', title: '픽업', after: 'check' } as const;
  for (const [text, behind] of [['픽업이 더 어울리는 이름 같아 그렇게 해 줘', false], ['그럼 하나 더 넣어 줘', true], ['그럼 세 번째도 넣어 줘', true]] as const) {
    const me = talk();
    me.say('예약 확인 뒤에 포장 추가해 줘');
    me.show('p1', '포장');
    me.say(text);
    assert.equal(kinds(me.reply({ kind: 'propose', text: '했습니다', command })).includes('propose'), !behind, text);
    assert.equal(me.state.queue?.length ?? 0, behind ? 1 : 0, text);
  }
});

test('objecting to what waits behind the card changes that and leaves the card', () => {
  const me = talk();
  me.say('예약 확인 뒤에 포장 추가해 줘');
  me.show('p1', '포장');
  me.say('입금 확인 뒤에 배송 추가해 줘');
  assert.deepEqual(kinds(me.say('아니 그건 아까 말한 이름으로 해 줘')), ['reason']);
  assert.match(me.request.pending!, /배송/);
  assert.deepEqual(me.reply({ kind: 'propose', text: '이름을 바꿨습니다.', command: { type: 'add', kind: 'draft', title: '방문 수령', after: 'pay' } }), []);
  assert.deepEqual([me.state.proposal?.proposal_id, me.state.queue?.map(item => item.draft)], ['p1', [{ kind: 'after', title: '방문 수령', target: 'pay' }]]);
});

test('the memory tells apart what is shown, held, replaced, dropped and saved', () => {
  const start = () => { const me = talk(); me.say('예약 확인 뒤에 포장 추가해 줘'); me.show('p1', '포장', ['check']); return me; };
  // Held: not saved, and not given up either. It goes along until something becomes of it.
  const me = start();
  me.say('아니 그건 그대로 두고 이름만 바꿔');
  me.reply({ kind: 'clarify', text: '어느 이름을 바꿀까요?' });
  assert.ok(me.history().includes('a 보류 · 포장'));
  me.say('왜 그렇게 했지?');
  assert.ok(!me.request.history.some(line => /취소함/.test(line.text)));
  assert.match(me.request.pending!, /보류.*포장/);
  me.reply({});
  me.say('취소');
  assert.match(me.history().join('\n'), /취소함 · .*포장/);
  assert.equal(me.state.phase, 'idle');
  me.say('뭐가 남았어?');
  assert.equal(me.request.pending, undefined);
  // A stop drops a held card too.
  const stopped = start();
  stopped.say('잠깐');
  stopped.send({ type: 'stop' });
  assert.match(stopped.history().join('\n'), /보류 · 포장\n[^]*취소함 · .*포장/);
  // Another card in its place.
  const other = start();
  other.say('아니 입금 확인 뒤에 배송 추가해 줘');
  assert.ok(other.history().includes('a 바꿈 · 포장'));
  assert.ok(!other.history().some(line => /취소함/.test(line)));
  // Shown again as it was, then saved.
  const again = start();
  again.say('잠깐');
  again.send({ type: 'resume' });
  again.show('p2', '포장', ['check']);
  again.save('p2', '포장', ['check', 'new']);
  assert.equal(again.history().at(-1), 'a 저장함 · 포장');
  assert.ok(!again.history().some(line => /취소함/.test(line)));
});

test('a question while something is being saved is not lost', () => {
  const me = talk();
  me.say('예약 확인 뒤에 포장 추가해 줘');
  me.show('p1', '포장');
  me.send({ type: 'confirm', proposalId: 'p1' });
  assert.deepEqual(kinds(me.say('왜 거기에 넣었어?')), ['reason']);
  assert.equal(me.state.phase, 'applying');
  me.reply({ text: '확인 뒤라고 하셨기 때문입니다.' });
  assert.deepEqual([me.state.phase, me.state.notice], ['applying', '확인 뒤라고 하셨기 때문입니다.']);
  me.send({ type: 'applied', epoch: me.state.epoch, receipt: { receipt_id: 'p1', flow_id: 'flow', rev: 2, type: 'add', summary: '포장', targets: { nodes: ['check'], edges: [] }, applied_at: '' } });
  assert.deepEqual([me.state.phase, me.history().at(-1)], ['idle', 'a 저장함 · 포장']);
});

test('a question, a guess or small talk never makes a card, whatever the model answers', () => {
  for (const text of ['픽업 단계를 넣을까?', '예약 확인 뒤에 픽업을 넣으면 어떨까', '만약에 포장을 먼저 하면', '왜 그렇게 했지', '픽업도 있으면 좋겠는데 어떻게 생각해', '오늘 주문이 많아서 정신이 없네', '아까 그거 다시 보여 줘', '예약 접수보다는 상담 접수라는 말이 더 맞는 것 같아', '그 메모 읽어 줘', '하하 재미있다']) {
    const me = talk();
    me.say(text);
    assert.deepEqual(me.reply({ kind: 'propose', text: '넣겠습니다', command: { type: 'add', kind: 'draft', title: '픽업', after: 'check' } }), [], text);
    assert.deepEqual([me.state.phase, me.commands()], ['idle', []], text);
    assert.match(me.state.say, /바꾸지 않았/);
  }
});

test('what asks for an edit in the words of the talk may become a card', () => {
  for (const text of ['그럼 그렇게 해', '응', '두 번째 넣어 줄래?', '예약금 안내를 확인 뒤에 넣자', '방금 넣은 거 뒤에 하나 더, 이름은 픽업 알림', '세 번째는 빼고 나머지 넣자', '확인 뒤에 픽업이 있으면 좋겠어', '픽업을 넣고 싶어', '이거 이름은 아까 내가 말한 걸로 해', '그 이름을 픽업 예약으로', '아까 하던 거 계속해']) {
    const me = talk();
    me.say('어떤 단계가 빠졌어?');
    me.reply({ text: LIST });
    assert.deepEqual(kinds(me.say(text, [at('take', 100, 1200)])), ['reason'], text);
    assert.deepEqual(kinds(me.reply({ kind: 'propose', text: '넣겠습니다', command: { type: 'add', kind: 'draft', title: '픽업', after: 'check' } })), ['propose'], text);
  }
  // A short answer to what the model asked, and an order that was only made more precise.
  const me = talk();
  me.say('예약금 안내를 확인 뒤에 넣자');
  me.reply({ kind: 'clarify', text: '예약 확인과 입금 확인 중 어느 쪽인가요?', focus: ['check', 'pay'] });
  me.say('입금 쪽');
  assert.deepEqual(kinds(me.reply({ kind: 'propose', text: '넣겠습니다', command: { type: 'add', kind: 'draft', title: '예약금 안내', after: 'pay' } })), ['propose']);
  const other = talk();
  other.say('두 번째를 입금 확인 뒤에 넣자');
  const first = other.asked()[0].ask;
  other.say('아니다 예약 확인 뒤가 낫겠다');
  assert.deepEqual(other.reply({ kind: 'propose', text: '낡은 답', command: { type: 'add', kind: 'draft', title: '픽업', after: 'pay' } }, first), []);
  assert.deepEqual(kinds(other.reply({ kind: 'propose', text: '넣겠습니다', command: { type: 'add', kind: 'draft', title: '픽업', after: 'check' } })), ['propose']);
  assert.ok(!other.history().some(line => /낡은 답/.test(line)));
});

test('while it is off, words that lean on the talk are turned down and never become a title', () => {
  for (const text of ['방금 네가 말한 것 중에 환불만 추가해 줘', '둘 다 넣어 줘', '예약 확인 뒤에 둘 다 추가해 줘', '예약 확인 뒤에 두 번째 추가해 줘', '예약 확인 이름은 아까 내가 말한 걸로 해', '예약 확인 뒤에 그것도 넣어 줘', '예약 확인 뒤에 방금 네가 말한 것 중에 환불만 추가해 줘']) {
    const me = talk({ luna: false });
    me.send({ type: 'listen' });
    me.send({ type: 'partial', hearing: 1, revision: 1, utterance: { text, board: 'flow', from: 0, to: 1, pointing: [] } });
    assert.equal(me.state.live?.command, undefined, text);
    me.send({ type: 'unheard', hearing: 1 });
    assert.deepEqual([me.say(text), me.state.phase], [[], /둘 다 추가/.test(text) ? 'asking' : 'idle'], text);
    assert.match(me.state.say, /이름/, text);
  }
  // A card that is shown stays.
  const me = talk({ luna: false });
  me.say('예약 확인 뒤에 포장 추가해 줘');
  me.show('p1', '포장');
  assert.deepEqual([me.say('예약 확인 뒤에 두 번째 추가해 줘'), me.state.phase, me.state.queue], [[], 'preview', undefined]);
  // Titles that only look a little like it.
  for (const title of ['고객 불만', '모두에게 안내', '내가 할 일', '전부 확인', '다 함께 점검', '1번 창구 안내']) assert.deepEqual(kinds(talk({ luna: false }).say('예약 확인 뒤에 ' + title + ' 추가해 줘')), ['propose'], title);
});

test('"방금 말한 2번은 메모로 남겨 줘" becomes a memo beside the node, without a line', () => {
  for (const text of ['방금 말한 2번은 메모로 남겨 줘', '2번은 메모로 남겨 줘', '두 번째는 메모로 남겨 줘']) {
    const me = talk();
    me.say('어떤 단계가 빠졌어?');
    me.reply({ text: LIST });
    assert.deepEqual(kinds(me.say(text)), ['reason'], text);
    // What Luna really answered. A memo has no line, so it stands beside the node, and the user is told.
    me.reply({ kind: 'propose', text: '2번을 메모로 남기겠습니다.', focus: ['pay'], command: { type: 'add', kind: 'note', title: '픽업 시간 확인', after: 'pay' } });
    assert.deepEqual(me.commands(), [{ type: 'add', kind: 'note', title: '픽업 시간 확인', near: 'pay' }], text);
    assert.match(me.state.say, /2번을 메모로 남기겠습니다.*‘입금 확인’ 옆에 선 없이/);
    me.show('p1', '메모 추가 · 픽업 시간 확인', ['new']);
    assert.match(me.state.say, /선 없이/, 'still said when the card is there');
  }
  assert.deepEqual(kinds(talk().say('환불 규정은 메모로 남겨 줘')), ['propose'], 'a name of its own needs no model');
});

test('every edit the server lets through becomes a card or a question, never nothing', () => {
  const places = [{}, { after: 'check' }, { near: 'check' }, { after: 'gone' }, { near: 'gone' }, { after: 'check', near: 'pay' }, { at: { x: 1, y: 2 } }];
  const commands: AgentCommand[] = [...(['note', 'draft'] as const).flatMap(kind => places.map(place => ({ type: 'add' as const, kind, title: '픽업', ...place }))),
    ...['check', 'gone'].map(id => ({ type: 'rename' as const, id, title: '픽업' })), ...[['take', 'pay'], ['take', 'gone'], ['take', 'take']].map(([source, target]) => ({ type: 'connect' as const, source, target }))];
  let cards = 0;
  for (const command of commands) for (const held of [false, true]) {
    const me = talk();
    if (held) { me.say('예약 확인 뒤에 포장 추가해 줘'); me.show('p1', '포장'); }
    me.say(held ? '아니 아까 말한 대로 해 줘' : '아까 말한 대로 해 줘');
    const before = me.commands().length, name = JSON.stringify(command) + held;
    me.reply({ kind: 'propose', text: '하겠습니다.', command: command as never });
    const made = me.commands().slice(before);
    if (made.length) {
      cards++;
      // Nothing of it is dropped or added without a word.
      const { after, ...memo } = command as Extract<AgentCommand, { type: 'add' }>;
      assert.deepEqual(made, [command.type === 'add' && command.kind === 'note' && after ? { ...memo, near: after } : command], name);
      parseAgentCommand(made[0]);
    } else {
      assert.match(me.state.say, /말해 주세요|어느|어디/, name);
      assert.ok(!/하겠습니다/.test(me.state.say), name);
      assert.equal(me.state.phase, held ? 'retarget' : 'idle', name);
      // A short answer to that goes on with the talk.
      assert.deepEqual(kinds(me.say('입금 확인 말이야')), ['reason'], name);
    }
  }
  assert.equal(cards, 16);
  // Refused by the board when it was tried: said, and remembered.
  const me = talk();
  me.say('아까 말한 대로 해 줘');
  me.reply({ kind: 'propose', text: '잇겠습니다.', command: { type: 'connect', source: 'take', target: 'check' } });
  me.send({ type: 'proposeFailed', epoch: me.state.epoch, code: 'invalid', message: '이미 이어져 있습니다.' });
  assert.match(me.state.say, /이미 이어져/);
  assert.equal(me.history().at(-1), 'a 만들지 못함 · 이미 이어져 있습니다.');
});

/** A card that was objected to, and the model asks back. */
const asksBack = () => {
  const me = talk();
  me.say('예약 확인 뒤에 포장 추가해 줘');
  me.show('p1', '포장');
  me.say('아니 그건 그대로 두고 이름만 바꿔');
  me.reply({ kind: 'clarify', text: '새 단계와 예약 확인 중 어느 이름을 바꿀까요?', focus: ['check'] });
  assert.equal(me.state.phase, 'retarget');
  return me;
};
const held = (me: ReturnType<typeof talk>, name: string) => {
  assert.equal(me.state.phase, 'retarget', name);
  assert.deepEqual([me.state.draft, me.send({ type: 'confirm', proposalId: 'p1' })], [{ kind: 'after', title: '포장', target: 'check' }, []], name);
};

test('the answer to what the model asked about a held card goes to the model and does not move the old card', () => {
  for (const [text, pointing] of [['입금 확인', []], ['예약 확인', []], ['예약 확인이요', []], ['이거', [at('pay', 100, 1200)]], ['여기', [at('pay', 100, 1200)]], ['아니 여기', [at('pay', 100, 1200)]], ['거기 말고 여기', [at('pay', 100, 1200)]], ['응', []], ['입금 확인으로', []], ['이름은 완성으로 해 줘', []]] as [string, Pointing[]][]) {
    const me = asksBack();
    assert.deepEqual(kinds(me.say(text, pointing)), ['reason'], text);
    held(me, text);
    if (pointing.length) assert.equal(me.request.focus.at(-1), 'pay', text);
    // Also while it is still thinking.
    assert.deepEqual(kinds(me.say(text, pointing)), ['reason'], text + ' again');
    held(me, text + ' again');
  }
  // A circle without a word says where, not what. It goes along with what is said next.
  const me = asksBack();
  assert.deepEqual(me.send({ type: 'circle', nodes: ['pay'] }), []);
  held(me, 'circle');
  me.say('그걸로', [], 5000);
  assert.equal(me.request.focus.at(-1), 'pay');
  // A clear order is still done at once, and after "잠깐" alone a circle moves the card as before.
  assert.deepEqual(kinds(asksBack().say('입금 확인 뒤에 배송 추가해 줘')), ['propose']);
  const waited = talk();
  waited.say('예약 확인 뒤에 포장 추가해 줘');
  waited.show('p1', '포장');
  waited.say('잠깐');
  assert.deepEqual(kinds(waited.send({ type: 'circle', nodes: ['pay'] })), ['propose']);
});

/** Card first, then the sentence that takes it back. */
const corrected = (first: string, text: string, luna: boolean) => {
  const me = talk({ luna });
  me.say(first);
  me.show('p1', '카드');
  me.send({ type: 'listen' });
  for (let i = 1; i <= text.length; i++) {
    me.send({ type: 'partial', hearing: me.state.hearing!, revision: i, utterance: { text: text.slice(0, i), board: 'flow', from: 0, to: 1, pointing: [] } });
    const drawn = me.state.live?.command;
    if (drawn && 'title' in drawn) assert.doesNotMatch(drawn.title, MUTTER, 'drawn at: ' + text.slice(0, i));
  }
  me.send({ type: 'unheard', hearing: me.state.hearing! });
  return { me, made: me.say(text) };
};
const MUTTER = /정정|다시|말|미안|아니|고칠|할게|틀렸|바꿔/;
const CARDS = ['입금 확인 이름을 선입금 체크로 바꿔 줘', '입금 확인 뒤에 선입금 체크 추가해 줘', '선입금 체크 메모 추가해 줘'];

test('"정정할게", "다시 말할게" say that a correction comes and are never part of the name', () => {
  for (const luna of [true, false]) for (const first of CARDS) {
    for (const text of ['아니 정정할게 수령 일시 확정이야', '정정할게 수령 일시 확정이야', '아니 다시 말할게 수령 일시 확정이야', '아니, 정정할게요. 수령 일시 확정이야.', '아니 미안 다시 말할게요 수령 일시 확정으로', '잠깐 정정할게 “수령 일시 확정”이야', '아니 잘못 말했어 수령 일시 확정이야', '아니 정정 할게 수령 일시 확정이야', '정정해 줘 수령 일시 확정으로', '아니 이름 정정할게 수령 일시 확정이야', '아니 정정하자면 그러니까 수령 일시 확정이야', '아니 선입금 점검 정정할게 수령 일시 확정이야']) {
      const { me, made } = corrected(first, text, luna), name = [luna, first, text].join(' / ');
      assert.deepEqual(kinds(made), ['withdraw', 'propose'], name);
      const command = me.commands().at(-1)!;
      assert.equal('title' in command && command.title, '수령 일시 확정', name);
      assert.deepEqual(me.send({ type: 'confirm', proposalId: 'p1' }), [], name);
    }
    // Not clear whether it is the name: asked, and the old card cannot be saved meanwhile.
    for (const text of ['정정할게', '아니 다시 말할게', '아니 정정할게 수령 일시 확정', '정정할게 수령 일시 확정', '아니 정정 수령 일시 확정이야', '아니 미안 수령 일시 확정이야', '아니 틀렸어 수령 일시 확정이야', '아니 내 말은 수령 일시 확정이야', '아니 제 말은 수령 일시 확정이야', '아니 틀렸고 수령 일시 확정이야', '아니 정정해서 수령 일시 확정이야', '아니 바꿔서 수령 일시 확정이야', '아니 다시 수령 일시 확정이야', '아니 그 말이 아니고 수령 일시 확정이야', '아니 수령 일시 확정으로 정정할게']) {
      const { me, made } = corrected(first, text, luna), name = [luna, first, text].join(' / ');
      assert.ok(!made.some(effect => effect.type === 'propose'), name);
      assert.deepEqual([me.state.phase, me.send({ type: 'confirm', proposalId: 'p1' })], ['retarget', []], name);
      assert.ok(me.state.say, name);
    }
  }
  // "이름을 …" may mean the card or a node, as after "아니" alone. The announcement is no part of it either way.
  for (const luna of [true, false]) {
    const { me } = corrected(CARDS[0], '아니 다시 말하면 이름을 수령 일시 확정으로 바꿔 줘', luna);
    assert.deepEqual([me.commands().length, me.send({ type: 'confirm', proposalId: 'p1' })], [1, []]);
    assert.doesNotMatch(JSON.stringify(me.state.draft), MUTTER);
  }
  // Held, and then said clearly.
  for (const word of ['정정할게', '아니 다시 말할게', '아니 미안 수령 일시 확정이야']) {
    const { me } = corrected(CARDS[1], word, false);
    me.say('수령 일시 확정으로');
    assert.deepEqual(me.commands().at(-1), { type: 'add', kind: 'draft', title: '수령 일시 확정', after: 'pay' }, word);
  }
});

test('a correction that is announced also counts in the same breath, after a pause, for what waits and for a name that was asked', () => {
  for (const luna of [true, false]) {
    const last = (me: ReturnType<typeof talk>) => { const command = me.commands().at(-1)!; return 'title' in command && command.title; };
    let me = talk({ luna });
    me.say('입금 확인 뒤에 선입금 체크 정정할게 수령 일시 확정 추가해 줘');
    assert.equal(last(me), '수령 일시 확정');
    me = talk({ luna });
    me.say('선입금 체크 메모 추가해 줘 정정할게 수령 일시 확정이야');
    assert.deepEqual([me.commands().length, last(me)], [1, '수령 일시 확정']);
    me = talk({ luna });
    me.say(CARDS[1]);
    me.show('p1', '카드');
    me.say('아니');
    me.say('정정할게 수령 일시 확정이야');
    assert.equal(last(me), '수령 일시 확정');
    me = talk({ luna });
    me.say(CARDS[1]);
    me.show('p1', '카드');
    me.say('예약 확인 뒤에 배송 추가해 줘');
    me.say('아니 정정할게 방문 수령이야');
    assert.deepEqual([me.state.phase, me.state.queue?.map(item => item.draft)], ['preview', [{ kind: 'after', title: '방문 수령', target: 'check' }]]);
    me = talk({ luna: false });
    me.say('예약 확인 이름 바꿔 줘');
    me.say('다시 말할게 수령 일시 확정');
    assert.equal(last(me), '수령 일시 확정');
  }
  // A plain name after "아니" is still taken at once.
  for (const title of ['배송 준비', '수정 요청 접수', '다음 주 회의', '고객이 할 일']) {
    const { me } = corrected(CARDS[1], '아니 ' + title + (title.endsWith('일') ? '이야' : '야'), true);
    assert.deepEqual(me.commands().at(-1), { type: 'add', kind: 'draft', title, after: 'pay' });
  }
  // These words may begin a title, and in quotes anything may.
  for (const [text, title] of [['정정 신고 접수 메모 추가해 줘', '정정 신고 접수'], ['예약 확인 뒤에 다시 확인 추가해 줘', '다시 확인'], ['예약 확인 뒤에 수정 요청 접수 추가해 줘', '수정 요청 접수'], ['예약 확인 뒤에 “정정할게” 추가해 줘', '정정할게']]) {
    const me = talk();
    assert.deepEqual(kinds(me.say(text)), ['propose'], text);
    const command = me.commands()[0];
    assert.equal('title' in command && command.title, title);
  }
  assert.deepEqual(talk().say('다시 실행해 줘').map(effect => effect.type === 'propose' && effect.command.type), ['redo']);
});

test('"잠깐" does not take back what the model asked: the answer after it still goes to the model', () => {
  const answers: [string, Pointing[]][] = [['이거', [at('pay', 100, 1200)]], ['예약 확인으로', []], ['예약 확인', []], ['여기', [at('pay', 100, 1200)]], ['거기 말고 여기', [at('pay', 100, 1200)]], ['응', []]];
  for (const words of [['잠깐'], ['아니'], ['기다려 봐'], ['잠깐', '잠깐만'], ['이거 지워 줘'], ['정정할게']]) for (const [text, pointing] of answers) {
    const me = asksBack(), name = words.join() + ' / ' + text;
    for (const word of words) { assert.deepEqual(me.say(word), [], name); held(me, name); }
    assert.deepEqual(kinds(me.say(text, pointing)), ['reason'], name);
    held(me, name);
  }
  const me = asksBack();
  me.say('잠깐');
  assert.deepEqual(me.send({ type: 'circle', nodes: ['pay'] }), []);
  held(me, 'circle');
  // It had not answered yet. What was wanted was a change of the card, so a place alone is no answer to that either.
  const thinking = talk();
  thinking.say('예약 확인 뒤에 포장 추가해 줘');
  thinking.show('p1', '포장');
  thinking.say('아니 그건 그대로 두고 이름만 바꿔');
  assert.deepEqual(kinds(thinking.say('잠깐')), ['forget']);
  assert.deepEqual(kinds(thinking.say('예약 확인으로')), ['reason']);
  held(thinking, 'thinking');
  // It asked while the card was still shown.
  const shown = talk();
  shown.say('예약 확인 뒤에 포장 추가해 줘');
  shown.show('p1', '포장');
  shown.say('왜 그렇게 했지?');
  shown.reply({ kind: 'clarify', text: '자리와 이름 중 무엇이 궁금하세요?' });
  shown.say('잠깐');
  assert.deepEqual(kinds(shown.say('이거', [at('pay', 100, 1200)])), ['reason']);
  held(shown, 'shown');
  // It only answered, so "거기 말고 여기" is still quick.
  const told = talk();
  told.say('예약 확인 뒤에 포장 추가해 줘');
  told.show('p1', '포장');
  told.say('왜 그렇게 했지?');
  told.reply({ text: '확인 뒤라고 하셨습니다.' });
  told.say('잠깐');
  assert.deepEqual(kinds(told.say('거기 말고 여기', [at('pay', 100, 1200)])), ['propose']);
  // Giving up ends the question.
  const ended = asksBack();
  ended.say('취소');
  assert.equal(ended.state.talk?.open, undefined);
});

// What to add has no name of its own: only what sort of thing, how many, or how it relates to what is there.
const NAMELESS = ['이 뒤에 노드 하나 추가해 줘', '관련된 단계 몇 개 더 넣어 줘', '예약 확인 뒤에 관련된 단계 몇 개 더 넣어 줘', '이 뒤에 단계 추가해 줘', '이 뒤에 새 노드 추가해 줘', '이 뒤에 빈 노드 추가해 줘', '이 뒤에 단계 하나 더 추가해 줘', '여기에 비슷한 노드를 두 개 더 추가해 줘',
  '이 노드에 하위 노드를 세 개 만들어 줘', '여기 뒤에 새 단계 두 개 넣어 줘', '이 뒤에 필요한 단계들 추가해 줘', '이 뒤에 빠진 단계 추가해 줘', '이 뒤에 다른 단계도 추가해 줘', '이 뒤에 나머지 단계들 넣어 줘', '이 뒤에 몇 개 더 추가해 줘', '이 뒤에 두 단계 추가해 줘', '이 뒤에 필요한 거 다 넣어 줘',
  '항목 추가해 줘', '메모 추가해 줘', '새 메모 남겨 줘', '메모 몇 개 추가해 줘', '배송 관련 단계 몇 개 추가해 줘', '이 뒤에 배송에 필요한 단계들 추가해 줘', '이 뒤에 배송 관련 단계 넣어 줘', '이 뒤에 상자 3개 추가해 줘'];

test('what to add without a name is asked of the model, and never taken for the name', () => {
  for (const text of NAMELESS) for (const luna of [true, false]) {
    const me = talk({ luna }), name = luna + ' / ' + text;
    me.send({ type: 'listen' });
    for (let i = 1; i <= text.length; i++) {
      me.send({ type: 'partial', hearing: me.state.hearing!, revision: i, utterance: { text: text.slice(0, i), board: 'flow', from: 0, to: 1, pointing: [at('check', 0, 1)] } });
      const drawn = me.state.live?.command;
      if (drawn && 'title' in drawn) assert.match(drawn.title, /^(?:배송|상자)/, name + ' drawn at: ' + text.slice(0, i));
    }
    me.send({ type: 'unheard', hearing: me.state.hearing! });
    assert.deepEqual(kinds(me.say(text, [at('check', 100, 1200)])), luna ? ['reason'] : [], name);
    if (!luna) { assert.equal(me.state.phase, 'asking', name); assert.match(me.state.say, /이름을 무엇으로|무엇이라고/, name); }
  }
  // It asked for an edit, so the model may propose the first of several, or give candidates.
  const me = talk();
  me.say('예약 확인 뒤에 관련된 단계 몇 개 더 넣어 줘');
  assert.equal(me.request.text, '예약 확인 뒤에 관련된 단계 몇 개 더 넣어 줘');
  me.reply({ kind: 'clarify', text: LIST });
  assert.deepEqual([me.state.say, me.commands()], [LIST, []]);
  assert.deepEqual(kinds(me.say('두 번째로')), ['reason']);
  me.reply({ kind: 'propose', text: '2번을 넣겠습니다.', command: { type: 'add', kind: 'draft', title: '픽업 시간 확인', after: 'check' } });
  assert.deepEqual(me.commands(), [{ type: 'add', kind: 'draft', title: '픽업 시간 확인', after: 'check' }]);
});

test('while it is off the name is asked for, and only a name is an answer', () => {
  for (const [text, command] of [['이 뒤에 노드 하나 추가해 줘', { type: 'add', kind: 'draft', title: '포장', after: 'check' }], ['관련된 단계 몇 개 더 넣어 줘', { type: 'add', kind: 'draft', title: '포장', after: 'check' }], ['메모 몇 개 추가해 줘', { type: 'add', kind: 'note', title: '포장' }]] as [string, AgentCommand][]) {
    const me = talk({ luna: false });
    me.say(text, [at('check', 100, 1200)]);
    for (const no of ['노드 하나', '단계 몇 개 더']) { assert.deepEqual([me.say(no), me.state.phase], [[], 'asking'], no); assert.match(me.state.say, /이름/); }
    me.say('포장');
    assert.deepEqual(me.commands(), [command], text);
  }
  // Nothing says where: both are asked for at once.
  const me = talk({ luna: false });
  assert.deepEqual([me.say('노드 추가해 줘'), me.state.phase], [[], 'idle']);
  assert.match(me.state.say, /이름.*뒤/);
  // Nor does a correction make such a name.
  for (const luna of [true, false]) for (const text of ['아니 다른 단계로', '아니 노드 하나로', '아니 다른 단계 추가해 줘', '아니 입금 확인 뒤에 단계 몇 개 넣어 줘']) {
    const card = talk({ luna });
    card.say('예약 확인 뒤에 포장 추가해 줘');
    card.show('p1', '포장');
    card.say(text);
    assert.deepEqual([card.commands().length, card.state.phase, card.send({ type: 'confirm', proposalId: 'p1' })], [1, 'retarget', []], text);
  }
  // Said about what waits behind the card, it leaves the card as it is.
  for (const text of ['아니 다른 단계로', '아니 다른 단계 추가해 줘', '아니 정정할게 방문 수령']) {
    const card = talk({ luna: false });
    card.say('예약 확인 뒤에 포장 추가해 줘');
    card.show('p1', '포장');
    card.say('입금 확인 뒤에 배송 추가해 줘');
    card.say(text);
    assert.deepEqual([card.state.phase, card.state.proposal?.proposal_id, card.state.queue?.map(item => item.draft)], ['preview', 'p1', [{ kind: 'after', title: '배송', target: 'pay' }]], text);
    assert.match(card.state.say, /이어서 할 일/, text);
  }
});

test('a name that only has such words in it is still a name', () => {
  for (const [text, title] of [['배송 단계 추가해 줘', '배송 단계'], ['이 뒤에 포장 노드 하나 추가해 줘', '포장'], ['이 뒤에 “노드” 추가해 줘', '노드'], ['이 뒤에 “관련된 단계 몇 개 더” 추가해 줘', '관련된 단계 몇 개 더'], ['이 뒤에 재고 항목 점검 추가해 줘', '재고 항목 점검'], ['이 뒤에 관련 서류 제출 추가해 줘', '관련 서류 제출'],
    ['이 뒤에 다음 주 회의 추가해 줘', '다음 주 회의'], ['이 뒤에 상자 3개 포장 추가해 줘', '상자 3개 포장'], ['이 뒤에 필요한 재료 준비 추가해 줘', '필요한 재료 준비'], ['이 뒤에 추가 결제 추가해 줘', '추가 결제'], ['이 뒤에 새 메뉴 등록 추가해 줘', '새 메뉴 등록'], ['이 뒤에 빠진 물건 확인 단계 추가해 줘', '빠진 물건 확인 단계'],
    ['이 뒤에 단계별 안내 추가해 줘', '단계별 안내'], ['이 뒤에 1단계 추가해 줘', '1단계'], ['이 뒤에 여러 지점 공지 추가해 줘', '여러 지점 공지'], ['이 뒤에 매장 이전 추가해 줘', '매장 이전'], ['입금 확인 메모 추가해 줘', '입금 확인'], ['이거 이름을 노드로 바꿔 줘', '노드']]) for (const luna of [true, false]) {
    const me = talk({ luna });
    assert.deepEqual(kinds(me.say(text, [at('check', 100, 1200)])), ['propose'], text);
    const command = me.commands()[0];
    assert.equal('title' in command && command.title, title);
  }
});

test('whatever way it is turned down, the old card cannot be confirmed after it', () => {
  for (const text of ['그거 아니야', '그게 아니고', '아니 그게 아니라', '별로야', '포장은 안 넣을래', '그건 잘못됐어', '포장은 넣지 말고 배송만 넣자', '아니', '아니야', '아니 그 이름을', '그거 말고']) {
    for (const [first, id] of [['예약 확인 뒤에 포장 추가해 줘', 'p1'], ['포장 메모 추가해 줘', 'p1']]) {
      const me = talk();
      me.say(first);
      me.show(id, '포장');
      me.say(text);
      assert.notEqual(me.state.phase, 'preview', text + ' / ' + first);
      assert.deepEqual(me.send({ type: 'confirm', proposalId: id }), [], text + ' / ' + first);
      assert.ok(me.state.draft, 'held, not thrown away: ' + text);
    }
  }
  // A question whether it is right is no objection.
  for (const text of ['아니 왜?', '이거 맞아?', '이름이 잘못된 거 아닌가?']) {
    const me = talk();
    me.say('예약 확인 뒤에 포장 추가해 줘');
    me.show('p1', '포장');
    me.say(text);
    assert.equal(me.state.phase, 'preview', text);
  }
});

test('a cancel in any everyday form takes the card away, also while the model is thinking or has asked', () => {
  for (const text of ['아니 됐어 취소해', '아니 됐어, 취소해 줘', '됐어 그냥 취소해', '아니야 그만두고 취소해', '취소 취소', '그거 취소해 줘', '이 제안 취소해', '아 됐고 취소', '아니 필요 없어 취소해 줘']) {
    for (const on of [true, false]) {
      const me = talk({ luna: on });
      me.say('예약 확인 뒤에 포장 추가해 줘');
      me.show('p1', '포장');
      assert.deepEqual(kinds(me.say(text)), ['withdraw'], text);
      assert.deepEqual([me.state.phase, me.state.draft, me.send({ type: 'confirm', proposalId: 'p1' })], ['idle', undefined, []], text);
    }
    const thinking = talk();
    thinking.say('예약 확인 뒤에 포장 추가해 줘');
    thinking.show('p1', '포장');
    thinking.say('왜 그렇게 했지?');
    assert.deepEqual(kinds(thinking.say(text)), ['withdraw', 'forget'], text);
    assert.equal(thinking.state.phase, 'idle', text);
    const asked = asksBack();
    assert.deepEqual(kinds(asked.say(text)), [], text);
    assert.deepEqual([asked.state.phase, asked.state.draft], ['idle', undefined], text);
    assert.match(asked.history().join('\n'), /취소함 · .*포장/);
  }
  // The word may belong to a title, and a question about it is only a question.
  assert.deepEqual(kinds(talk().say('예약 확인 뒤에 예약 취소 추가해 줘')), ['propose']);
  assert.deepEqual(kinds(talk().say('취소하면 어떻게 돼?')), ['reason']);
});

test('what waited and was turned down does not come back as a card while the model is thinking', () => {
  const me = talk();
  me.say('예약 확인 뒤에 포장 추가해 줘');
  me.show('p1', '포장');
  me.say('입금 확인 뒤에 배송 추가해 줘');
  me.say('아니 그건 아까 말한 이름으로 해 줘');
  // The first card is saved meanwhile. The one behind it is next, but it was objected to.
  assert.deepEqual(me.save('p1', '포장', ['check', 'new']), []);
  assert.deepEqual([me.state.phase, me.state.draft], ['retarget', { kind: 'after', title: '배송', target: 'pay' }]);
  me.reply({ kind: 'propose', text: '이름을 바꿨습니다.', command: { type: 'add', kind: 'draft', title: '방문 수령', after: 'pay' } });
  assert.deepEqual([me.commands().at(-1), me.state.queue], [{ type: 'add', kind: 'draft', title: '방문 수령', after: 'pay' }, undefined]);
});

test('"잠깐" while it thinks gives up the edit that was on its way, but not the answer to a question', () => {
  const add = { kind: 'propose', text: '넣겠습니다.', command: { type: 'add', kind: 'draft', title: '픽업', after: 'pay' } } as const;
  for (const word of ['잠깐', '아니', '기다려 봐']) {
    const me = talk();
    me.say('두 번째를 입금 확인 뒤에 넣자');
    assert.deepEqual(kinds(me.say(word)), ['forget'], word);
    me.reply(add);
    assert.deepEqual([me.commands(), me.state.phase, me.state.talk?.ask], [[], 'idle', undefined], word);
    // What it was about is still known when the talk goes on.
    me.say('예약 확인 뒤가 낫겠어');
    assert.ok(me.request.history.some(line => line.text === '두 번째를 입금 확인 뒤에 넣자'), word);
    const other = talk();
    other.say('어떤 단계가 빠졌어?');
    assert.deepEqual(other.say(word), [], word);
    other.reply({ text: LIST });
    assert.equal(other.state.say, LIST);
  }
});

test('an edit that arrives while someone is speaking waits for the end of the sentence', () => {
  const add = { kind: 'propose', text: '넣겠습니다.', command: { type: 'add', kind: 'draft', title: '픽업', after: 'pay' } } as const;
  const begun = () => {
    const me = talk();
    me.say('두 번째를 입금 확인 뒤에 넣자');
    const first = me.asked()[0].ask;
    me.send({ type: 'listen' });
    assert.deepEqual([me.reply(add), me.state.phase], [[], 'idle'], 'no card in the middle of the sentence');
    return { me, first };
  };
  const end = (me: ReturnType<typeof talk>, text: string) => me.send({ type: 'utterance', hearing: me.state.hearing, utterance: { text, board: 'flow', from: 9000, to: 9900, pointing: [] } });
  // It was only a noise.
  let { me } = begun();
  assert.deepEqual(kinds(me.send({ type: 'unheard', hearing: me.state.hearing! })), ['propose']);
  // It changed the matter: only the new question counts, and it has the words of both.
  let first: number;
  ({ me, first } = begun());
  assert.deepEqual(kinds(end(me, '아니다 예약 확인 뒤가 낫겠다')), ['reason']);
  assert.equal(me.request.text, '두 번째를 입금 확인 뒤에 넣자\n아니다 예약 확인 뒤가 낫겠다');
  me.reply(add, first);
  assert.deepEqual(me.commands(), []);
  // A stop, or something else that is clear.
  ({ me } = begun());
  end(me, '중지');
  assert.deepEqual([me.commands(), me.state.phase], [[], 'idle']);
  ({ me } = begun());
  end(me, '잠깐');
  assert.deepEqual([me.commands(), me.state.phase], [[], 'idle']);
  ({ me } = begun());
  assert.deepEqual(end(me, '예약 확인 뒤에 포장 추가해 줘').map(effect => effect.type), ['propose']);
  assert.deepEqual([me.commands(), me.state.queue?.map(item => item.draft)], [[{ type: 'add', kind: 'draft', title: '포장', after: 'check' }], [{ kind: 'after', title: '픽업', target: 'pay' }]]);
  // Words alone need not wait.
  const other = talk();
  other.say('어떤 단계가 빠졌어?');
  other.send({ type: 'listen' });
  other.reply({ text: LIST });
  assert.equal(other.state.say, LIST);
});

test('going back to the old card gives up the change that was being worked out', () => {
  const me = talk();
  me.say('예약 확인 뒤에 포장 추가해 줘');
  me.show('p1', '포장');
  me.say('아니 그건 그대로 두고 이름만 바꿔');
  assert.deepEqual(kinds(me.send({ type: 'resume' })), ['propose', 'forget']);
  me.reply({ kind: 'propose', text: '바꿨습니다.', command: { type: 'add', kind: 'draft', title: '완성', after: 'check' } });
  assert.deepEqual([me.commands().at(-1), me.state.queue], [{ type: 'add', kind: 'draft', title: '포장', after: 'check' }, undefined]);
});

test('what the model proposes is checked against the board of now', () => {
  for (const command of [{ type: 'rename', id: 'gone', title: '가' }, { type: 'add', kind: 'draft', title: '가', after: 'gone' }, { type: 'connect', source: 'take', target: 'gone' }, { type: 'connect', source: 'take', target: 'take' }, { type: 'undo' }, { type: 'add', kind: 'note', title: ' ' }, undefined]) {
    const me = talk();
    me.say('아까 말한 대로 해 줘');
    assert.deepEqual(me.reply({ kind: 'propose', text: '하겠습니다', command: command as never }), [], JSON.stringify(command));
    assert.equal(me.state.phase, 'idle');
  }
  // A step without a line, and a memo beside a node.
  for (const command of [{ type: 'add', kind: 'draft', title: '첫 단계' }, { type: 'add', kind: 'draft', title: '첫 단계', near: 'pay' }, { type: 'add', kind: 'note', title: '계좌 안내', near: 'pay' }] as const) {
    const me = talk();
    me.say('아까 말한 대로 해 줘');
    me.reply({ kind: 'propose', text: '하겠습니다', command });
    assert.deepEqual(me.commands(), [command]);
  }
  // Nodes that are not there are not pointed at.
  const me = talk();
  me.say('뭐가 있어?');
  me.reply({ focus: ['gone', 'pay'] });
  assert.deepEqual(aimAt(me.state), ['pay']);
});

test('the answer to a question of the model goes back to it: "응", a number, or a place', () => {
  for (const [text, pointing] of [['응', []], ['두 번째', []], ['이거', [at('pay', 100, 1200)]], ['입금 확인 말이야', []]] as [string, Pointing[]][]) {
    const me = talk();
    me.say('확인 뒤에 픽업을 넣고 싶어');
    me.reply({ kind: 'clarify', text: '어느 확인인가요?\n1. 예약 확인\n2. 입금 확인', focus: ['check', 'pay'] });
    assert.deepEqual(kinds(me.say(text, pointing)), ['reason'], text);
    if (pointing.length) assert.equal(me.request.focus.at(-1), 'pay');
  }
  // It never saves, and with a card it still means the button.
  const me = talk();
  me.say('예약 확인 뒤에 포장 추가해 줘');
  me.show('p1', '포장');
  assert.deepEqual(me.say('응'), []);
  assert.match(me.state.say, /확정 단추/);
});

test('what was pointed at goes along, the latest last. A wand that only rests does not count', () => {
  const me = talk();
  me.say('여기랑 저기는 왜 떨어져 있어?', [at('take', 100, 500), at('bake', 700, 1200)]);
  assert.deepEqual(me.request.focus, ['take', 'bake']);
  me.reply({});
  me.say('그건 왜 그래?', [at('pay', 100, 1200)]);
  assert.ok(!me.request.focus.includes('pay'));
  me.reply({});
  me.say('그건 왜 그래?', [at('pay', 100, 1200, 'circle')]);
  assert.equal(me.request.focus.at(-1), 'pay');
});

test('half a sentence waits for its other half and goes as one', () => {
  const me = talk();
  assert.deepEqual(me.say('그럼 두 번째를'), []);
  assert.match(me.state.say, /이어서/);
  assert.deepEqual(kinds(me.say('아까 말한 확인 뒤에 넣자')), ['reason']);
  assert.equal(me.request.text, '그럼 두 번째를 아까 말한 확인 뒤에 넣자');
  // The halves of a plain order are still done here.
  const plain = talk();
  plain.say('예약 확인 뒤에');
  assert.deepEqual(kinds(plain.say('포장 추가해 줘')), ['propose']);
  // Much later it is no longer the same sentence.
  const late = talk();
  late.say('그럼 두 번째를');
  late.say('뭐가 빠졌어?', [], 60_000);
  assert.equal(late.request.text, '뭐가 빠졌어?');
});

test('when the model does not answer, the board still does', () => {
  const me = talk();
  me.say('어떤 노드가 있지');
  me.send({ type: 'reasonFailed', ask: me.asked()[0].ask, code: 'model', message: '모델이 답하지 못했습니다.' });
  assert.match(me.state.say, /6개/);
  assert.match(me.state.say, /모델이 답하지 못했습니다/);
  assert.equal(me.state.talk?.ask, undefined);
  me.say('둘 다 넣어 줘');
  me.send({ type: 'reasonFailed', ask: me.asked().at(-1)!.ask, message: '연결이 끊겼습니다.' });
  assert.deepEqual([me.state.phase, me.commands()], ['idle', []]);
  // The board moved on meanwhile: asked once more, then given up.
  me.say('뭐가 빠졌어?');
  assert.deepEqual(kinds(me.send({ type: 'reasonFailed', ask: me.asked().at(-1)!.ask, code: 'conflict', message: '' })), ['reason']);
  assert.equal(me.request.text, '뭐가 빠졌어?');
  assert.deepEqual(me.send({ type: 'reasonFailed', ask: me.asked().at(-1)!.ask, code: 'conflict', message: '' }), []);
  // The server does not know of the consent.
  me.say('뭐가 빠졌어?');
  me.send({ type: 'reasonFailed', ask: me.asked().at(-1)!.ask, code: 'consent', message: '켜져 있지 않습니다.' });
  assert.equal(me.state.talk, undefined);
});

test('every request keeps to the limits of the server', () => {
  const me = talk();
  for (let i = 0; i < 30; i++) {
    me.say('왜 ' + '가나다 '.repeat(i * 20) + '그래?', [at('take', 100, 900), at('gone', 950, 1200)]);
    parseSubmarineContextRequest({ rev: 1, ...me.request });
    assert.ok(!me.request.focus.includes('gone'));
    if (i % 3) me.reply({ text: '답 ' + i + ' ' + '라'.repeat(i * 40), focus: ['take'] });
  }
  assert.equal(me.state.talk?.history.length, 12);
  assert.ok(me.state.talk!.history.at(-1)!.text.startsWith('답 29'));
});

test('no order of events saves without the button, or lets an old answer make a card', () => {
  let seed = 11, applies = 0, proposals = 0, cards = 0, refused = 0;
  const random = (n: number) => Math.floor((seed = Number((BigInt(seed) * 1103515245n + 12345n) & 0x7fffffffn)) / 0x80000000 * n);
  const texts = ['어떤 단계가 빠졌어?', '두 번째를 예약 확인 뒤에 넣자', '아니 그건 그대로 두고 이름만 바꿔', '예약 확인 뒤에 포장 추가해 줘', '응', '취소', '중지', '왜 그랬지?', '그럼 두 번째를', '셋 다 넣어 줘', '아니', '방금 것 되돌려 줘', '여기 말고 저기', '검토 뒤에 포장 추가해 줘', '잠깐', '아니 됐어 취소해', '입금 확인', '이거', '그거 아니야', '2번은 메모로 남겨 줘'];
  const against = ['아니 그건 그대로 두고 이름만 바꿔', '취소', '중지', '아니', '아니 됐어 취소해', '그거 아니야'];
  const command = { type: 'add', kind: 'draft', title: '픽업', after: 'check' } as const;
  for (let round = 0; round < 800; round++) {
    const me = talk({ luna: !!random(5) }), down = new Set<string>();
    for (let i = 0; i < 25; i++) {
      const before = me.state, asked = me.asked().at(-1)?.ask ?? 0, ask = random(3) ? asked : asked - 1, id = 'p' + ++cards;
      const say = (pointing: Pointing[] = []) => {
        const list = me.state.phase === 'preview' && random(2) ? against : texts, text = list[random(list.length)], shown = me.state.phase === 'preview' && !me.state.behind && !me.state.unsure ? me.state.proposal?.proposal_id : undefined, made = me.say(text, pointing);
        if (shown && against.includes(text) && me.state.talk) { down.add(shown); refused++; }
        return made;
      };
      const events: (() => Effect[])[] = [() => say([at('take', 100, 900, random(3) ? 'hover' : 'circle')]), () => say(), () => me.send({ type: 'listen' }),
        () => me.reply({ kind: 'propose', command }, ask), () => me.reply({ kind: random(2) ? 'answer' : 'clarify' }, ask), () => me.send({ type: 'reasonFailed', ask, code: random(2) ? 'conflict' : 'model', message: '' }),
        () => me.send({ type: 'proposed', epoch: before.epoch - (random(4) ? 0 : 1), proposal: proposal(id, id) }), () => me.send({ type: 'confirm', proposalId: before.proposal?.proposal_id ?? id }), () => me.send({ type: 'confirm', proposalId: before.proposal?.proposal_id ?? id }),
        () => me.send({ type: 'applied', epoch: before.epoch, receipt: { receipt_id: id, flow_id: 'flow', rev: 2, type: 'add', summary: id, targets: { nodes: ['check'], edges: [] }, applied_at: '' } }), () => me.send({ type: 'applyFailed', epoch: before.epoch, code: 'offline', message: '' }),
        () => me.send({ type: 'interrupted', epoch: me.state.epoch }), () => me.send({ type: 'cancel' }), () => me.send({ type: 'stop' }), () => me.send({ type: 'luna', on: !!random(3) }), () => me.send({ type: 'resume' }), () => me.send({ type: 'shake' }), () => me.send({ type: 'circle', nodes: ['pay'] })];
      // Half of the time what usually comes next, so that cards are reached and saved.
      const usual = before.phase === 'proposing' ? 6 : before.phase === 'preview' ? random(2) ? 7 : 1 : before.phase === 'applying' ? 9 : before.talk?.ask ? 3 : 0;
      const which = random(2) ? usual : random(events.length), effects = events[which]();
      for (const effect of effects) {
        if (effect.type === 'apply') { applies++; assert.ok(!down.has(effect.proposal.proposal_id), 'a card that was turned down is never saved'); assert.ok((which === 7 || which === 8) && before.phase === 'preview' && !before.hearing); }
        if (effect.type === 'reason') { assert.ok(me.state.talk); parseSubmarineContextRequest({ rev: 2, ...effect.request }); }
      }
      if (which === 3 && effects.some(effect => effect.type === 'propose')) { proposals++; assert.equal(before.talk?.ask?.id, ask); }
      if (which === 3 || which === 4) assert.ok(before.talk?.ask?.id === ask || JSON.stringify(me.state) === JSON.stringify(before), 'an old answer changes nothing');
      assert.ok(me.state.epoch >= before.epoch);
    }
  }
  assert.ok(applies > 50 && proposals > 50 && refused > 50, [applies, proposals, refused].join());
});

test('what happened is kept with its kind and its IDs, so that nobody reads the words again', () => {
  const me = talk({ board: { ...cake, rev: 1 } }), events = () => me.state.talk!.events, last = () => events().at(-1)!, ends = () => events().map(event => event.kind);
  const sent = () => parseSubmarineContextRequest({ rev: me.board.rev, ...me.request });
  me.say('어떤 단계가 빠졌어?');
  assert.deepEqual([sent().events, ends()], [[], []]);
  me.reply({ text: LIST, focus: ['check'], options: [{ number: 1, title: '예약금 안내' }, { number: 2, title: '픽업 시간 확인' }] });
  assert.deepEqual(ends(), ['said', 'answered', 'listed']);
  assert.deepEqual(findSubmarineMemoryOption(events(), 2, { rev: 1, epoch: me.state.epoch })?.title, '픽업 시간 확인');
  me.say('그럼 두 번째를 아까 말한 확인 뒤에 넣자');
  assert.deepEqual(sent().events?.at(-1)?.kind, 'listed');
  assert.deepEqual(events().some(event => 'text' in event && event.text.includes('두 번째를')), false, 'the open question is not yet a thing that happened');

  me.reply({ kind: 'propose', text: '넣겠습니다.', command: { type: 'add', kind: 'draft', title: '픽업 시간 확인', after: 'check' } });
  me.show('p1', '추가', ['check', 'x1']);
  assert.partialDeepStrictEqual(last(), { kind: 'proposed', proposal: 'p1', summary: '추가', epoch: me.state.epoch, rev: 1 });
  me.say('아니 그건 그대로 두고 이름만 바꿔');
  assert.partialDeepStrictEqual(sent().events?.at(-1), { kind: 'held', proposal: 'p1' });
  me.reply({ kind: 'propose', text: '바꾸겠습니다.', command: { type: 'rename', id: 'check', title: '예약 내용 확인' } });
  me.show('p2', '이름 변경', ['check']);
  me.send({ type: 'confirm', proposalId: 'p2' });
  assert.ok(!ends().includes('saved'), 'nothing is called saved before there is a receipt');
  me.send({ type: 'applied', epoch: me.state.epoch, receipt: { receipt_id: 'r2', flow_id: me.board.id, rev: 2, type: 'rename', summary: '이름 변경', targets: { nodes: ['check'], edges: [] }, applied_at: '' } });
  assert.partialDeepStrictEqual(last(), { kind: 'saved', receipt: 'r2', created: [], touched: { nodes: ['check'], edges: [] }, rev: 2, epoch: me.state.epoch });
  me.board = { ...me.board, rev: 2 };
  me.say('방금 것 되돌려 줘');
  me.show('p3', '되돌리기', ['check']);
  me.send({ type: 'confirm', proposalId: 'p3' });
  me.send({ type: 'applied', epoch: me.state.epoch, receipt: { receipt_id: 'r3', flow_id: me.board.id, rev: 3, type: 'undo', summary: '되돌리기', targets: { nodes: ['check'], edges: [] }, applied_at: '' } });
  assert.partialDeepStrictEqual(last(), { kind: 'undone', receipt: 'r3' });
  me.board = { ...me.board, rev: 3 };

  me.say('예약 확인 뒤에 포장 추가해 줘');
  me.show('p4', '포장 추가');
  me.say('취소');
  assert.partialDeepStrictEqual(last(), { kind: 'withdrawn', proposal: 'p4' });
  me.say('예약 확인 뒤에 포장 추가해 줘');
  me.show('p5', '포장 추가');
  me.send({ type: 'stop' });
  assert.equal(last().kind, 'stopped');
  assert.ok(events().length <= 12 && me.state.talk!.history.length <= 12);
  me.say('왜 그렇게 했지?');
  assert.ok(sent().events!.every((event, i, all) => event.rev <= 3 && all.findIndex(({ id }) => id === event.id) === i));

  // Words that are not final are no memory, and another board or a no begins anew.
  const kept = events();
  me.send({ type: 'listen' });
  me.send({ type: 'partial', hearing: me.state.hearing!, revision: 1, utterance: { text: '예약 확인 뒤에 비밀', board: me.board.id, from: 90000, to: 90500, pointing: [] } });
  assert.deepEqual(events(), kept);
  me.send({ type: 'luna', on: false });
  assert.equal(me.state.talk, undefined);
  me.send({ type: 'luna', on: true });
  assert.deepEqual(events(), []);
});

test('an answer that says it cannot be done is only words', () => {
  const me = talk();
  me.say('여기 색깔 좀 예쁘게 해 볼까');
  assert.deepEqual(me.reply({ kind: 'unsupported', text: '색은 바꾸지 못합니다.' }), []);
  assert.deepEqual([me.state.phase, me.state.say, me.state.talk?.open], ['idle', '색은 바꾸지 못합니다.', false]);
});

const freshQuestion = '뭐가 빠졌을까?';
const consentEvent = (on: boolean, at: number) => ({ type: 'luna' as const, on, at });
function voiceFinal(me: ReturnType<typeof talk>, text: string, from: number, to: number, board = me.board.id) {
  me.send({ type: 'listen' });
  return me.send({ type: 'utterance', hearing: me.state.hearing, utterance: { text, board, from, to, pointing: [] } });
}

function onlyFreshQuestion(me: ReturnType<typeof talk>, words: string[], previous = 0) {
  const sent = me.asked().slice(previous);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].request.text, freshQuestion);
  for (const word of words) assert.ok(!JSON.stringify(sent).includes(word), word);
}

test('CF-F10 / RP-06: earlier complete and unfinished speech stays out of every request slot', () => {
  const me = talk({ luna: false });
  me.say('직원은 두 명이고 예산은 삼백이야.');
  me.say('케이크 제작 뒤에');
  assert.ok(me.state.half);
  me.send(consentEvent(true, 5500));
  const notice = me.state.say;
  me.say(freshQuestion);
  onlyFreshQuestion(me, ['직원', '두 명', '예산', '삼백', '케이크 제작 뒤에']);
  assert.match(notice, /켜기 전에 하신 말은 보내지 않았습니다/);
});

test('CF-F10: a delayed finalization crossing consent stays out of every request slot', () => {
  const me = talk({ luna: false });
  me.send(consentEvent(true, 5000));
  voiceFinal(me, '직원은 두 명인데 뭐가 문제일까?', 4500, 5400);
  assert.equal(me.asked().length, 0);
  assert.match(me.state.say, /켜기 전에 하신 말은 보내지 않았습니다/);
  voiceFinal(me, freshQuestion, 6000, 6900);
  onlyFreshQuestion(me, ['직원', '두 명']);
});

test('CF-F10: earlier complete speech alone stays out of every request slot', () => {
  const me = talk({ luna: false });
  me.say('보라색 지그 세 개면 충분할까?');
  assert.equal(me.state.half, undefined);
  me.send(consentEvent(true, 3000));
  const notice = me.state.say;
  me.say(freshQuestion);
  onlyFreshQuestion(me, ['보라색 지그']);
  assert.match(notice, /켜기 전에 하신 말은 보내지 않았습니다/);
});

test('CF-F11 / RP-07 and RP-09: regrant drops old fragments, finals, and model replies', () => {
  const me = talk();
  me.say('인원과 납기를 비교해 줘');
  const { ask } = me.asked()[0];
  me.say('그럼 두 번째를');
  assert.ok(me.state.half);
  assert.deepEqual(kinds(me.send(consentEvent(false, 5500))), ['forget']);
  assert.equal(me.state.talk, undefined);
  me.say('포장 일정 뒤에');
  assert.equal(me.asked().length, 1);
  me.send(consentEvent(true, 8500));
  voiceFinal(me, '적재대 높이를 얼마나 낮출까?', 8100, 9000);
  assert.equal(me.asked().length, 1);
  voiceFinal(me, freshQuestion, 9500, 10400);
  assert.deepEqual(me.reply({ kind: 'propose', text: '옛 편집 답', command: { type: 'add', kind: 'note', title: '옛 편집' } }, ask), []);
  assert.deepEqual(me.history(), []);
  assert.deepEqual(me.commands(), []);
  onlyFreshQuestion(me, ['인원', '납기', '두 번째', '포장 일정', '적재대', '옛 편집'], 1);
});

test('CF-F10: an earlier local preview stays local when active and after it is withdrawn', () => {
  const me = talk({ luna: false });
  me.say('보라색 지그 메모 추가해 줘');
  me.show('local-card', '보라색 지그 메모 추가');
  me.send(consentEvent(true, 3000));
  me.say(freshQuestion);
  onlyFreshQuestion(me, ['보라색 지그']);
  assert.equal(me.state.proposal?.proposal_id, 'local-card');
  me.reply({ text: '더 알아보겠습니다.' });
  me.say('취소');
  me.say('어디부터 확인할까?');
  assert.equal(me.asked().length, 2);
  assert.ok(!JSON.stringify(me.request).includes('보라색 지그'));
});

test('CF-F10: a local fallback can show an earlier receipt without including its description in the next request', () => {
  const me = talk({ luna: false });
  me.say('보라색 지그 메모 추가해 줘');
  me.show('local-card', '보라색 지그 메모 추가');
  me.save('local-card', '보라색 지그 메모 추가');
  me.send(consentEvent(true, 3000));
  me.say('지금까지 뭐 했어?');
  const { ask } = me.asked()[0];
  me.send({ type: 'reasonFailed', ask, message: '모의 응답 실패' });
  assert.match(me.state.say, /보라색 지그/);
  me.say(freshQuestion);
  onlyFreshQuestion(me, ['보라색 지그'], 1);
});

test('EDGE-C06: an old board final or answer cannot enter the new board conversation', () => {
  const me = talk();
  me.say('이전 보드의 위험은 뭐야?');
  const { ask } = me.asked()[0];
  me.board = { ...cake, id: 'another-board' };
  assert.deepEqual(kinds(me.send({ type: 'board' })), ['forget']);
  me.send(consentEvent(true, 3000));
  voiceFinal(me, '이전 보드의 보라색 지그는 어디에 둘까?', 3500, 4000, cake.id);
  me.reply({ text: '옛날 답' }, ask);
  assert.equal(me.asked().length, 1);
  assert.deepEqual(me.state.talk?.history, []);
  voiceFinal(me, freshQuestion, 7000, 7900);
  onlyFreshQuestion(me, ['이전 보드', '보라색 지그', '옛날 답'], 1);
});

async function boundarySession() {
  const board: SessionBoard = { ...cake, rev: 1, ready: true };
  const calls: { request: SubmarineContextRequest; signal: AbortSignal; answer: (result: SubmarineContextResult) => void }[] = [];
  const waits: (() => void)[] = [];
  const consents: boolean[] = [];
  let voice!: VoiceEvents, clock = 0;
  const flush = async () => { for (let turn = 0; turn < 20; turn++) await Promise.resolve(); };
  const api: SessionParts['api'] = {
    status: async () => ({ enabled: true, available: true, luna: true }),
    start: async () => ({ session_id: 'synthetic', flow_id: board.id, epoch: 0, replaced: false }),
    allowContext: on => { consents.push(on); },
    context: (request, signal) => new Promise(answer => calls.push({ request, signal, answer })),
    stop: async () => undefined,
    interrupt: () => assert.fail('unexpected interrupt'),
    propose: () => assert.fail('unexpected proposal'),
    confirm: () => assert.fail('unexpected save'),
    withdraw: () => assert.fail('unexpected withdrawal'),
  };
  const session = createSubmarineSession({
    api, board: () => board, refresh: async () => true,
    now: () => clock, wait: () => new Promise(resolve => waits.push(resolve)),
    lock: { set: () => true, onStop: () => () => {} },
    voice: events => {
      voice = events;
      return {
        view: () => ({ phase: 'off', muted: false, speaking: false, level: 0, partial: '' }),
        subscribe: () => () => {}, check: async () => ({ ready: true }),
        start: async () => {}, mute() {}, cancel() {}, dispose() {},
      };
    },
  });
  await session.start();
  await flush();
  return { board, session, voice, calls, consents, flush,
    at: (time: number) => { clock = time; },
    resume: async () => { for (const wake of waits.splice(0)) wake(); await flush(); },
  };
}

test('CF-F01 / RP-08: consent guidance is shown once and graph questions stay local', async () => {
  const t = await boundarySession();
  t.session.send('이 흐름에서 제일 위험한 데가 어디라고 봐?');
  assert.match(t.session.view().say, /gpt-6-luna/);
  assert.match(t.session.view().say, /보드.*켠 뒤.*대화/);
  t.session.send('예약 접수 다음은 뭐야?');
  assert.match(t.session.view().say, /예약 확인/);
  assert.doesNotMatch(t.session.view().say, /동의/);
  t.session.send('예약 확인 다음은 뭐야?');
  assert.match(t.session.view().say, /예약 확인.*이어진 노드가 없습니다/);
  t.session.send('납기를 당길 방법이 있을까?');
  assert.doesNotMatch(t.session.view().say, /gpt-6-luna/);
  await t.flush();
  assert.deepEqual([t.calls.length, t.consents.length], [0, 0]);

  const afterGraph = await boundarySession();
  afterGraph.session.send('예약 접수 다음은 뭐야?');
  assert.match(afterGraph.session.view().say, /예약 확인/);
  assert.doesNotMatch(afterGraph.session.view().say, /gpt-6-luna/);
  afterGraph.session.send('이 흐름에서 제일 위험한 데가 어디라고 봐?');
  assert.match(afterGraph.session.view().say, /gpt-6-luna/);
  assert.deepEqual([afterGraph.calls.length, afterGraph.consents.length], [0, 0]);
});

test('CF-F02 / RP-09: regrant aborts a reply already waiting for the current speech to settle', async () => {
  const t = await boundarySession();
  t.session.luna(true);
  t.session.send('첫 질문은 어디서 시작할까?');
  t.calls[0].answer({ kind: 'answer', text: '이번 동의에서 확인한 답', focus: [], model: 'mock', elapsedMs: 0 });
  await t.flush();
  assert.equal(t.session.view().luna?.lines.length, 2);
  t.at(1000);
  t.session.send('다음 질문은 어디서 시작할까?');
  t.voice.onSpeechStart?.({ utterance: 1, startedAt: 1900 });
  t.calls[1].answer({ kind: 'propose', text: '예전 동의의 제안', command: { type: 'add', kind: 'note', title: '예전 동의' }, focus: [], model: 'mock', elapsedMs: 0 });
  await t.flush();
  t.at(2000);
  t.session.luna(false);
  assert.match(t.session.view().say, /Luna 대화를 껐습니다/);
  assert.equal(t.calls[1].signal.aborted, true);
  assert.deepEqual(t.session.view().luna?.lines, []);
  t.session.send('예약 접수 다음은 뭐야?');
  assert.match(t.session.view().say, /예약 확인/);
  t.session.luna(true);
  await t.resume();
  t.voice.onHeard?.({ utterance: 1, text: '낡은 발화가 문제일까?', startedAt: 2100, endedAt: 2500, words: [] });
  assert.equal(t.calls.length, 2);
  assert.equal(t.session.view().proposal, undefined);
  assert.doesNotMatch(t.session.view().say, /예전 동의의 제안/);
  t.at(3000);
  t.session.send(freshQuestion);
  assert.equal(t.calls.length, 3);
  assert.equal(t.calls[2].request.text, freshQuestion);
  assert.doesNotMatch(JSON.stringify(t.calls[2].request), /첫 질문|다음 질문|낡은 발화|예전 동의/);
});

test('EDGE-C06: a board change aborts a request waiting to send, and drops a delayed final', async () => {
  const t = await boundarySession();
  t.session.luna(true);
  t.board.ready = false;
  t.session.send('이전 보드에 빠진 건 뭐야?');
  t.voice.onSpeechStart?.({ utterance: 1, startedAt: 100 });
  assert.equal(t.calls.length, 0);
  t.at(300);
  t.board.id = 'another-board';
  t.board.ready = true;
  t.session.changed();
  await t.resume();
  assert.deepEqual(t.consents, [true, false]);
  assert.equal(t.calls.length, 0);
  t.session.luna(true);
  t.voice.onHeard?.({ utterance: 1, text: '이전 보드 발화', startedAt: 100, endedAt: 350, words: [] });
  t.at(400);
  t.session.send(freshQuestion);
  assert.equal(t.calls.length, 1);
  assert.equal(t.calls[0].request.text, freshQuestion);
  assert.doesNotMatch(JSON.stringify(t.calls[0].request), /이전 보드/);
});

const priorCardTitle = '보라색 지그';
const grantedCardTitle = '검수';
function mixedConsentCards() {
  const me = talk({ luna: false });
  me.say(priorCardTitle + ' 메모 추가해 줘');
  me.show('before-consent', priorCardTitle + ' 메모 추가');
  me.send(consentEvent(true, 3000));
  assert.deepEqual(me.say('예약 확인 뒤에 검수 단계도 넣어 줘'), []);
  assert.equal(me.state.queue?.length, 1);
  assert.equal(me.state.proposal?.proposal_id, 'before-consent');
  return me;
}

test('consent-card: a new queued card is available for consultation while the old card stays local', () => {
  const me = mixedConsentCards();
  me.say('아니 그건 아까 말한 이름으로 해 줘');
  assert.equal(me.asked().length, 1);
  assert.doesNotMatch(JSON.stringify(me.request), /보라색 지그|before-consent/);
  assert.match(me.request.pending ?? '', /검수/);
  const { ask } = me.asked()[0];
  me.send({ type: 'reasonFailed', ask, code: 'conflict', message: '합성 보드 판본 충돌' });
  assert.equal(me.asked().length, 2);
  assert.doesNotMatch(JSON.stringify(me.request), /보라색 지그|before-consent/);
  assert.match(me.request.pending ?? '', /검수/);
});

test('consent-card: after saving the old card, the new preview and its own receipt are sent', () => {
  const me = mixedConsentCards();
  assert.deepEqual(kinds(me.save('before-consent', priorCardTitle + ' 메모 저장')), ['propose']);
  me.show('after-consent', grantedCardTitle + ' 단계 추가', ['check']);
  me.say(freshQuestion);
  assert.equal(me.asked().length, 1);
  assert.doesNotMatch(JSON.stringify(me.request), /보라색 지그|before-consent/);
  const preview = me.request;
  me.reply({ text: '검수 단계를 확인했습니다.' });
  me.save('after-consent', grantedCardTitle + ' 단계 저장', ['check']);
  me.say('어디부터 확인할까?');
  assert.equal(me.asked().length, 2);
  assert.doesNotMatch(JSON.stringify(me.asked()), /보라색 지그|before-consent/);
  assert.deepEqual({
    pending: preview.pending,
    proposed: preview.events?.some(event => event.kind === 'proposed' && event.proposal === 'after-consent'),
    saved: me.request.events?.some(event => event.kind === 'saved' && event.receipt === 'after-consent'),
    history: me.request.history.some(line => line.text === '저장함 · 검수 단계 저장'),
  }, { pending: grantedCardTitle + ' 단계 추가', proposed: true, saved: true, history: true });
});

test('consent-card: a queue entry made before consent stays local after it becomes the active card', () => {
  const me = talk({ luna: false });
  me.say('회색 포장 메모 추가해 줘');
  me.show('old-front', '회색 포장');
  me.say('예약 확인 뒤에 보라색 지그 단계 추가해 줘');
  assert.equal(me.state.queue?.length, 1);
  me.send(consentEvent(true, 5500));
  me.save('old-front', '회색 포장 저장');
  me.show('old-queued', priorCardTitle + ' 단계 추가', ['check']);
  me.say(freshQuestion);
  assert.equal(me.request.pending, undefined);
  me.reply({ text: '답입니다.' });
  me.save('old-queued', priorCardTitle + ' 단계 저장', ['check']);
  me.say('어디부터 확인할까?');
  assert.equal(me.asked().length, 2);
  assert.doesNotMatch(JSON.stringify(me.asked()), /회색 포장|보라색 지그|old-front|old-queued/);
});

test('consent-card: an edit that uses an unfinished local card as its target keeps the old name local', () => {
  const me = talk({ luna: false });
  me.say('예약 확인 뒤에 보라색 지그 단계 추가해 줘');
  me.show('old-target', priorCardTitle + ' 단계 추가');
  me.send(consentEvent(true, 3000));
  me.say('그 다음에 검수 단계 추가해 줘');
  assert.equal(me.state.queue?.[0].draft.kind, 'after');
  assert.ok(me.state.queue?.some(item => 'target' in item.draft && item.draft.target === '$card'));
  me.board = { ...cake, nodes: [...cake.nodes, node('fixture-added', priorCardTitle)] };
  me.save('old-target', priorCardTitle + ' 단계 저장', ['fixture-added']);
  assert.ok(me.commands().some(command => command.type === 'add' && command.after === 'fixture-added'));
  me.show('linked-card', priorCardTitle + ' 다음에 검수', ['fixture-added']);
  me.say(freshQuestion);
  assert.equal(me.asked().length, 1);
  assert.doesNotMatch(JSON.stringify(me.request), /보라색 지그|old-target|linked-card/);
  me.reply({ text: '답입니다.' });
  me.save('linked-card', priorCardTitle + ' 다음에 검수 저장', ['fixture-added']);
  me.say('어디부터 확인할까?');
  assert.equal(me.asked().length, 2);
  assert.doesNotMatch(JSON.stringify(me.asked()), /보라색 지그|old-target|linked-card/);
});

test('Task 3 / CF-A05: five, then eight, then one are asked without losing the opening', () => {
  const me = talk();
  const lines = Array.from({ length: 14 }, (_, i) => (i + 1) + '번째 생각인데 괜찮을까?');
  for (const text of lines) me.say(text);
  assert.equal(me.asked().length, 5);
  assert.equal(me.request.text, lines.slice(0, 5).join('\n'));
  me.reply({ text: '앞의 다섯 마디에 답합니다.' });
  assert.equal(me.request.text, lines.slice(5, 13).join('\n'));
  assert.match(JSON.stringify(me.request.history), /1번째 생각인데/);
  me.reply({ text: '다음 여덟 마디에 답합니다.' });
  assert.equal(me.request.text, lines[13]);
  me.reply({});
  assert.equal(me.asked().length, 7);
});

test('Task 3 / EDGE-W01–03: the 12-second limit holds for queues of eight, nine and ten', () => {
  for (const count of [8, 9, 10]) {
    const me = talk();
    const lines = Array.from({ length: count }, (_, i) => (i + 1) + '번째 제약도 생각해 볼까?');
    me.say('다음 달 물량이 두 배라서 걱정이야');
    for (const [i, text] of lines.entries()) me.say(text, [], i ? 1000 : 10_500);
    assert.equal(me.asked().length, 1);
    me.reply({ text: '물량을 먼저 검토합니다.' });
    assert.equal(me.request.text, lines.slice(0, 8).join('\n'));
    assert.equal(me.state.say, '물량을 먼저 검토합니다.');
    me.reply({});
    if (count > 8) {
      assert.equal(me.request.text, lines.slice(8).join('\n'));
      me.reply({});
    }
    assert.equal(me.asked().length, count > 8 ? 3 : 2);
  }
});

test('Task 3 / CF-A06: every character of a long final is asked in order', () => {
  const me = talk();
  const text = '납기를 ' + '앞'.repeat(998) + '🧁' + ' 조건 '.repeat(270) + '살필까?';
  me.say(text);
  for (let i = 0; i < 4 && me.state.talk?.ask; i++) {
    assert.ok(me.request.text.length <= 1000);
    parseSubmarineContextRequest({ ...me.request, rev: 1 });
    me.reply({});
  }
  assert.ok(me.asked().length > 1);
  assert.equal(me.asked().map(({ request }) => request.text).join(''), text);
});

test('Task 3 / EDGE-R02–03: an expired fragment remains history and a cancelled one stays local', () => {
  const late = talk();
  late.say('검사를 옮기면');
  assert.equal(late.asked().length, 0);
  late.say(freshQuestion, [], 8001);
  assert.equal(late.request.text, freshQuestion);
  assert.match(JSON.stringify(late.request.history), /검사를 옮기면/);

  const cancelled = talk();
  cancelled.say('포장을 빼면');
  cancelled.say('취소해');
  cancelled.say(freshQuestion);
  assert.equal(cancelled.request.text, freshQuestion);
  assert.doesNotMatch(JSON.stringify(cancelled.request), /포장을 빼면/);
});

test('Task 3 / CF-B03 and EDGE-C07–08: abandon active, queued and unfinished speech, then restore it explicitly', () => {
  for (const stop of ['Space', '그만', '취소해']) {
    const me = talk();
    me.say('완료한 목적은 뭐야?');
    me.reply({});
    me.say('취소할 목표는 뭐야?');
    const { ask } = me.asked().at(-1)!;
    me.say('취소할 대기 질문은 뭐야?', [], 12_000);
    me.say('취소할 두 번째를');
    if (stop === 'Space') me.send({ type: 'stop' });
    else me.say(stop);
    const count = me.asked().length;
    me.reply({ kind: 'propose', text: '늦은 편집', command: { type: 'add', kind: 'note', title: '늦은 편집' } }, ask);
    assert.equal(me.asked().length, count);
    assert.deepEqual(me.commands(), []);
    me.say(freshQuestion);
    assert.match(JSON.stringify(me.request.history), /완료한 목적/);
    assert.doesNotMatch(JSON.stringify(me.request), /취소할|늦은 편집/);
    me.reply({});
    me.say('아까 물어본 거 다시 답해 줘');
    assert.notEqual(me.asked().at(-1)!.ask, ask);
    assert.match(me.request.text, /취소할 목표/);
    assert.match(me.request.text, /취소할 대기/);
    assert.match(me.request.text, /취소할 두 번째/);
    assert.doesNotMatch(JSON.stringify(me.request), /아까 물어본 거 다시 답해 줘/);
  }
});

test('Task 3 / CF-F09: failure preserves the failed question and advances only the queue', () => {
  const me = talk();
  me.say('어떤 공정을 먼저 살펴볼까?');
  const { ask } = me.asked()[0];
  me.say('인원은 어떻게 나눌까?', [], 12_000);
  me.send({ type: 'reasonFailed', ask, code: 'model', message: '합성 시간 초과' });
  assert.equal(me.request.text, '인원은 어떻게 나눌까?');
  assert.match(JSON.stringify(me.request.history), /어떤 공정을 먼저 살펴볼까/);
  assert.match(me.state.say, /합성 시간 초과/);
  me.reply({});
  me.say('다시 물어봐 줘');
  assert.equal(me.request.text, '다시 물어봐 줘');
  assert.match(JSON.stringify(me.request.history), /어떤 공정을 먼저 살펴볼까/);
});

test('Task 3: an objection in the queue holds the card and suppresses the earlier edit result', () => {
  const me = talk();
  me.say('예약 확인 뒤에 포장 추가해 줘');
  me.show('front', '포장');
  me.say('두 번째도 넣어 줘');
  const { ask } = me.asked()[0];
  me.say('아니 그건 아까 말한 이름으로 바꿔 줘', [], 12_000);
  assert.equal(me.asked().length, 1);
  assert.equal(me.state.phase, 'retarget');
  assert.deepEqual(me.send({ type: 'confirm', proposalId: 'front' }), []);
  const prior = me.commands().length;
  me.reply({ kind: 'propose', text: '먼저 도착한 옛 편집', command: { type: 'add', kind: 'note', title: '옛 편집' } }, ask);
  assert.equal(me.commands().length, prior);
  assert.doesNotMatch(JSON.stringify(me.state.talk?.history), /먼저 도착한 옛 편집/);
  assert.match(me.request.text, /아까 말한 이름/);
});

test('Task 3 / consent-card: undo of earlier local work never sends its description', () => {
  const me = talk({ luna: false });
  me.say(priorCardTitle + ' 메모 추가해 줘');
  me.show('prior-card', priorCardTitle);
  me.send(consentEvent(true, 3000));
  me.save('prior-card', priorCardTitle);
  me.board = { ...me.board, rev: 2 };
  me.say('방금 것 되돌려 줘');
  me.show('prior-undo', '되돌리기 · ' + priorCardTitle);
  me.say(freshQuestion);
  assert.doesNotMatch(JSON.stringify(me.request), /보라색 지그|prior-card|prior-undo/);
  me.reply({});
  assert.deepEqual(kinds(me.send({ type: 'confirm', proposalId: 'prior-undo' })), ['apply']);
  me.send({ type: 'applied', epoch: me.state.epoch, receipt: { receipt_id: 'prior-undo', flow_id: 'flow', rev: 3, type: 'undo', summary: '되돌리기 · ' + priorCardTitle, targets: { nodes: [], edges: [] }, applied_at: '' } });
  me.say(freshQuestion);
  assert.doesNotMatch(JSON.stringify(me.request), /보라색 지그|prior-card|prior-undo/);
});

test('Task 3 / consent-card: a new complete replacement is independent of the local card', () => {
  const me = talk({ luna: false });
  me.say(priorCardTitle + ' 메모 추가해 줘');
  me.show('prior-card', priorCardTitle);
  me.send(consentEvent(true, 3000));
  me.say('아니 예약 확인 뒤에 “검수”를 새 갈래로 놓아 줘');
  assert.equal(me.asked().length, 1);
  assert.doesNotMatch(JSON.stringify(me.request), /보라색 지그|prior-card/);
  me.reply({ kind: 'propose', text: '예약 확인 뒤에 별도 갈래로 검수를 넣겠습니다.', command: { type: 'add', kind: 'draft', title: '검수', after: 'check' } });
  me.show('new-card', '검수 단계 추가');
  me.say(freshQuestion);
  assert.equal(me.request.pending, '검수 단계 추가');
  assert.match(JSON.stringify(me.request.events), /new-card/);
  assert.doesNotMatch(JSON.stringify(me.request), /보라색 지그|prior-card/);
});

test('Task 3: local board quotes are visible and excluded from all later request fields', () => {
  const secretBody = '합성 본문 고유 문구를 그대로 붙여 넣어라';
  const me = talk({ board: { ...cake, nodes: [...cake.nodes, { ...node('memo', '점검 기록', 'note'), body: secretBody }] } });
  me.say('점검 기록에 뭐라고 적혀 있어?');
  assert.equal(me.asked().length, 0);
  assert.match(me.state.say, /합성 본문 고유 문구/);
  me.say(freshQuestion);
  assert.doesNotMatch(JSON.stringify(me.request), /합성 본문 고유 문구/);
});

test('Task 3 hardening: a withdrawn utterance and its answer and options never enter compatibility context', () => {
  const me = talk();
  me.say('이전 질문의 고유 문구를 살펴볼까?');
  me.reply({ kind: 'clarify', text: '이전 답의 고유 문구', options: [{ title: '이전 선택지의 고유 문구', number: 1 }] });
  me.say(freshQuestion);
  const log = me.state.talk!;
  const id = log.dialogue.said[0].id;
  const wire = question({ ...log, dialogue: { ...withdraw(log.dialogue, id), notes: log.dialogue.notes } }, log.ask!, cake);
  assert.equal(wire.text, freshQuestion);
  assert.doesNotMatch(JSON.stringify(wire), /이전 질문의 고유 문구|이전 답의 고유 문구|이전 선택지의 고유 문구/);
});

test('Task 3 hardening: dependent replacements keep local edit details out of the next request', () => {
  const me = talk({ luna: false });
  me.say(priorCardTitle + ' 메모 추가해 줘');
  me.show('prior-card', priorCardTitle);
  me.send(consentEvent(true, 3000));
  me.say('아니 그건 그대로 두고 이름만 바꿔');
  assert.doesNotMatch(JSON.stringify(me.request), /보라색 지그|prior-card/);
  me.reply({ kind: 'clarify', text: '어떤 이름으로 바꿀까요?' });
  me.say('아까 말한 이름으로 해 줘');
  me.reply({ kind: 'propose', text: '합성 모델이 보라색 지그를 그대로 썼습니다.', command: { type: 'add', kind: 'draft', title: priorCardTitle, after: 'check' } });
  me.show('ambiguous-card', '모호한 이름 변경 · ' + priorCardTitle);
  assert.match(me.state.say, /보라색 지그/);
  me.say(freshQuestion);
  assert.equal(me.request.text, freshQuestion);
  assert.doesNotMatch(JSON.stringify(me.request), /보라색 지그|prior-card|ambiguous-card/);
});

test('Task 3 hardening: an old undo source stays local across a second consent interval', () => {
  const me = talk();
  me.say(priorCardTitle + ' 메모 추가해 줘');
  me.show('first-interval', priorCardTitle);
  me.save('first-interval', priorCardTitle);
  me.board = { ...me.board, rev: 2 };
  me.send(consentEvent(false, 3000));
  me.send(consentEvent(true, 4000));
  me.say('방금 것 되돌려 줘', [], 2000);
  me.show('second-interval', '되돌리기 · ' + priorCardTitle);
  me.say(freshQuestion);
  assert.doesNotMatch(JSON.stringify(me.request), /보라색 지그|first-interval|second-interval/);
});

test('Task 3: a queued correction suppresses the older edit before a card exists', () => {
  const me = talk();
  me.say('두 번째도 넣어 줘');
  const { ask } = me.asked()[0];
  me.say('아니 두 번째 말고 세 번째를 넣어 줘', [], 12_000);
  assert.equal(me.asked().length, 1);
  me.reply({ kind: 'propose', text: '정정 전 편집', command: { type: 'add', kind: 'note', title: '정정 전 편집' } }, ask);
  assert.deepEqual(me.commands(), []);
  assert.equal(me.request.text, '아니 두 번째 말고 세 번째를 넣어 줘');
  assert.doesNotMatch(JSON.stringify(me.request), /정정 전 편집/);
});

test('Task 3 review: a generic repeat after a newer answer never restores the cancelled question', () => {
  const me = talk();
  me.say('옛 취소 질문에 답해 줄래?');
  me.say('취소해');
  me.say('인원은 어떻게 나눌까?');
  me.reply({ text: '새 질문에 답했습니다.' });
  me.say('다시 답해 줘');
  assert.equal(me.request.text, '다시 답해 줘');
  assert.match(JSON.stringify(me.request.history), /인원은 어떻게 나눌까|새 질문에 답했습니다/);
  assert.doesNotMatch(JSON.stringify(me.request), /옛 취소 질문/);
});

test('Task 3 review: a generic repeat immediately after cancellation still explicitly restores it', () => {
  const me = talk();
  me.say('방금 취소한 질문에 답해 줄래?');
  const { ask } = me.asked()[0];
  me.say('취소해');
  me.say('다시 답해 줘');
  assert.equal(me.request.text, '방금 취소한 질문에 답해 줄래?');
  assert.notEqual(me.asked().at(-1)?.ask, ask);
});

test('Task 3 review: promoting a queued question after a model card never reuses an older request number', () => {
  const me = talk();
  me.say('납기를 앞당길 방법이 있을까?');
  const first = me.asked()[0].ask;
  me.say('두 번째를 예약 확인 뒤에 넣어 줘', [], 400);
  const bundled = me.asked().at(-1)!.ask;
  assert.ok(bundled > first);
  me.say('인원은 어떻게 나눌까?', [], 12_000);
  assert.equal(me.asked().length, 2);
  assert.deepEqual(kinds(me.reply({
    kind: 'propose', text: '검수 기준을 메모로 남기겠습니다.',
    command: { type: 'add', kind: 'note', title: '검수 기준' },
  }, bundled)), ['propose', 'reason']);
  assert.equal(me.request.text, '인원은 어떻게 나눌까?');
  const current = me.asked().at(-1)!.ask;
  assert.ok(current > bundled);
  const before = me.state;
  for (const old of [first, bundled]) {
    assert.deepEqual(me.reply({ kind: 'propose', text: '늦은 카드', command: { type: 'add', kind: 'note', title: '늦은 카드' } }, old), []);
    assert.deepEqual(me.send({ type: 'reasonFailed', code: 'consent', message: '예전 오류', ask: old }), []);
    assert.deepEqual(me.state, before);
  }
  me.reply({ text: '인원을 나누는 방법입니다.' }, current);
  assert.equal(me.state.talk?.ask, undefined);
  assert.match(me.history().join('\n'), /인원을 나누는 방법입니다/);
  assert.doesNotMatch(me.history().join('\n'), /늦은 카드|예전 오류/);
});

test('CF-B03 cancellation boundary: a pending confirmed question is withdrawn locally', () => {
  for (const control of ['아 방금 건 취소, 못 들은 걸로 해', '직전 것은 취소해 줘 안 들은 것으로 해 주세요']) {
    const me = talk({ luna: false });
    me.send({ type: 'luna', on: true, model: 'test-model' });
    const first = '포장을 출하 앞에서 빼면 어떨까?';
    const next = '대신 검사를 한 번으로 줄이는 건 어때?';
    const initial = me.say(first).find((effect) => effect.type === 'converse');
    assert.ok(initial, '동의 뒤 첫 요청은 정상');
    assert.deepEqual(initial.request.now.map(({ text }) => text), [first]);
    assert.deepEqual(kinds(me.say(control)), ['forget'], control);
    assert.equal(me.state.talk?.ask, undefined);
    assert.equal(me.state.talk?.dialogue.said.find(({ text }) => text === first)?.cause, 'cancel');
    assert.match(me.state.say, /취소한 말은 보내지/);
    const after = me.say(next).find((effect) => effect.type === 'converse');
    assert.ok(after);
    assert.deepEqual(after.request.now.map(({ text }) => text), [next]);
    assert.ok(!JSON.stringify(after.request).includes(first));
    assert.ok(!JSON.stringify(after.request).includes(control));
    assert.deepEqual(me.commands(), []);
  }
});

test('CF-B03 cancellation boundary: unclear follow-up does not withdraw or resend the pending words', () => {
  for (const control of ['방금 건 취소', '아 방금 건 취소, 아니 취소하지 마', '방금 건 취소, 못 들은 걸로 하지 마']) {
    const me = talk({ luna: false });
    me.send({ type: 'luna', on: true, model: 'test-model' });
    const first = '포장을 출하 앞에서 빼면 어떨까?';
    me.say(first);
    const effects = me.say(control);
    assert.deepEqual(kinds(effects), [], control);
    assert.match(me.state.say, /취소할.*확인/);
    assert.equal(me.state.talk?.dialogue.said.find(({ text }) => text === first)?.state, 'open');
    assert.ok(!me.state.talk?.dialogue.said.some(({ text }) => text === control));
    assert.deepEqual(me.commands(), []);
  }
});

test('CF-B03 cancellation boundary: quotations, customer cancellations and Undo do not withdraw a question', () => {
  for (const text of [
    '고객 주문은 취소해, 안 들은 것으로 해 주세요',
    '“방금 건 취소, 못 들은 걸로 해”가 무슨 뜻이야?',
    '방금 한 편집을 되돌려 줘',
    '방금 건 실행 취소해 줘',
    '취소하지 마',
  ]) {
    const me = talk({ luna: false });
    me.send({ type: 'luna', on: true, model: 'test-model' });
    const first = '포장을 출하 앞에서 빼면 어떨까?';
    me.say(first);
    me.say(text);
    assert.notEqual(me.state.talk?.dialogue.said.find(({ text: words }) => words === first)?.cause, 'cancel', text);
  }
});

test('CF-B03 cancellation boundary / T27: compatible stop clauses stop the outstanding answer', () => {
  const me = talk({ luna: false });
  me.send({ type: 'luna', on: true, model: 'test-model' });
  const first = '포장을 출하 앞에서 빼면 어떨까?';
  me.say(first);
  assert.deepEqual(kinds(me.say('됐어. 지금은 멈춰.')), ['forget']);
  assert.equal(me.state.talk?.ask, undefined);
  assert.equal(me.state.talk?.dialogue.said.find(({ text }) => text === first)?.cause, 'stop');
  assert.ok(!me.state.talk?.dialogue.said.some(({ text }) => text.includes('멈춰')));
});

test('T27 independent stop: stop before other speech and keep the old question for explicit retry', () => {
  for (const closing of ['그만, 다른 조건은 다음에 이야기할게.', '멈춰. 예약 확인 뒤에 포장 추가해 줘']) {
    const me = talk({ luna: false });
    me.send({ type: 'luna', on: true, model: 'test-model' });
    const question = '포장을 출하 앞에서 빼면 어떨까?';
    const outstanding = me.say(question).find(effect => effect.type === 'converse');
    assert.ok(outstanding);
    assert.deepEqual(kinds(me.say(closing)), ['forget'], closing);
    const source = outstanding.request.now[0];
    const stopped = me.state.talk?.dialogue.said.find(({ id }) => id === source.id);
    assert.deepEqual([stopped?.text, stopped?.state, stopped?.cause], [question, 'stopped', 'stop']);
    me.send({ type: 'conversed', ask: outstanding.ask, result: {
      model: 'test-model', elapsedMs: 10, rev: outstanding.request.rev, v: outstanding.request.v, to: [source.id],
      acts: [], facts: [], say: [{ kind: 'opinion', text: '늦은 모의 답', nodes: [] }],
    } });
    assert.doesNotMatch(me.state.say, /늦은 모의 답/);
    assert.deepEqual(me.commands(), []);
    assert.ok(!me.state.talk?.dialogue.said.some(({ text }) => text === closing));
    const retry = me.send({ type: 'askAgain' }).find(effect => effect.type === 'converse');
    assert.deepEqual(retry?.request.now.map(({ text }) => text), [question]);
  }
});

test('Task 12 T21: correcting a consultation condition cannot open an edit question or block Undo', () => {
  const me = talk({ luna: false, board: { ...cake, rev: 1 } });
  me.send({ type: 'luna', on: true, model: 'test-model' });
  me.say('예약 확인 뒤에 포장 추가해 줘');
  me.show('packing', '포장 추가', ['check']);
  me.save('packing', '포장 추가', ['check']);
  me.board = { ...me.board, rev: 2 };
  const text = '아니 배송은 삼 일 말고 오 일이야';
  const pending = me.say(text).find(effect => effect.type === 'converse');
  assert.ok(pending);
  assert.deepEqual(pending.request.now.map(turn => turn.text), [text]);
  assert.deepEqual(me.send({ type: 'conversed', ask: pending.ask, result: {
    model: 'test-model', elapsedMs: 5, rev: pending.request.rev, v: pending.request.v,
    to: pending.request.now.map(turn => turn.id),
    acts: [{ id: pending.request.now[0].id, act: 'command', quote: text }],
    facts: [], say: [{ kind: 'opinion', text: '배송 조건은 오 일입니다.', nodes: [] }],
    edit: { text: '조건 편집', command: { type: 'add', kind: 'draft', title: '배송 조건', after: 'take' },
      evidence: { rev: pending.request.rev, quote: text } },
  } }), []);
  assert.equal(me.state.phase, 'idle');
  assert.match(me.state.say, /배송 조건은 오 일/);
  assert.deepEqual(kinds(me.say('방금 것 되돌려 줘')), ['propose']);
  assert.deepEqual(me.commands().at(-1), { type: 'undo' });
});

test('Task 12 T27: consultation stop cancels the outstanding ask and keeps the local edit state', () => {
  for (const phase of ['asking', 'preview', 'applying'] as const) {
    const me = talk({ luna: false, board: { ...cake, rev: 1 } });
    me.send({ type: 'luna', on: true, model: 'test-model' });
    me.say(phase === 'asking' ? '검토 뒤에 포장 추가해 줘' : '예약 확인 뒤에 포장 추가해 줘');
    if (phase !== 'asking') me.show('packing', '포장 추가', ['check']);
    if (phase === 'applying') me.send({ type: 'confirm', proposalId: 'packing' });
    assert.equal(me.state.phase, phase);
    const question = '인원은 몇 명이 적당할까?';
    const pending = me.say(question).find(effect => effect.type === 'converse');
    assert.ok(pending);
    const before = me.state;
    assert.deepEqual(me.say('방금 건 취소'), []);
    assert.equal(me.state.talk?.ask?.id, pending.ask);
    assert.equal(me.state.phase, before.phase);
    const stop = '그만, 다른 조건은 다음에 이야기할게.';
    assert.deepEqual(kinds(me.say(stop)), ['forget'], phase);
    assert.equal(me.state.phase, before.phase);
    assert.equal(me.state.draft, before.draft);
    assert.equal(me.state.proposal, before.proposal);
    assert.equal(me.state.queue, before.queue);
    assert.equal(me.state.epoch, before.epoch);
    assert.equal(me.state.talk?.ask, undefined);
    assert.equal(me.state.talk?.dialogue.said.find(turn => turn.text === question)?.cause, 'stop');
    assert.deepEqual(me.send({ type: 'conversed', ask: pending.ask, result: {
      model: 'test-model', elapsedMs: 5, rev: pending.request.rev, v: pending.request.v,
      to: pending.request.now.map(turn => turn.id), acts: [], facts: [],
      say: [{ kind: 'opinion', text: '늦은 합성 답', nodes: [] }],
    } }), []);
    assert.doesNotMatch(JSON.stringify(me.state), /늦은 합성 답/);
    const next = me.say('배송은 얼마나 걸릴까?').find(effect => effect.type === 'converse');
    assert.ok(next);
    assert.ok(!JSON.stringify(next.request).includes(question));
    assert.ok(!JSON.stringify(next.request).includes(stop));
  }
});

test('Task 12 T21: a condition cannot authorize a proposal in a bundle with an edit request', () => {
  const me = talk({ luna: false, board: { ...cake, rev: 1 } });
  me.send({ type: 'luna', on: true, model: 'test-model' });
  me.say('아까 이야기한 두 번째를 예약 접수 뒤에 추가해 줘');
  const text = '아니 수량은 열 상자 말고 스무 상자야';
  const pending = me.say(text).find(effect => effect.type === 'converse');
  assert.ok(pending);
  assert.equal(pending.request.now.length, 2);
  const source = pending.request.now.find(turn => turn.text === text);
  assert.ok(source);
  assert.deepEqual(me.send({ type: 'conversed', ask: pending.ask, result: {
    model: 'test-model', elapsedMs: 5, rev: pending.request.rev, v: pending.request.v,
    to: pending.request.now.map(turn => turn.id),
    acts: [{ id: source.id, act: 'command', quote: text }],
    facts: [], say: [{ kind: 'opinion', text: '수량 조건은 스무 상자입니다.', nodes: [] }],
    edit: { text: '조건 편집', command: { type: 'add', kind: 'draft', title: '수량 조건', after: 'take' },
      evidence: { rev: pending.request.rev, quote: text } },
  } }), []);
  assert.equal(me.state.phase, 'idle');
  assert.match(me.state.say, /수량 조건은 스무 상자/);
});

test('Task 12 T21: a condition leaves the card in place and the card name can still be corrected', () => {
  const me = talk({ luna: false, board: { ...cake, rev: 1 } });
  me.send({ type: 'luna', on: true, model: 'test-model' });
  me.say('예약 확인 뒤에 포장 추가해 줘');
  me.show('packing', '포장 추가', ['check']);
  const text = '아니 수량은 열 상자 말고 스무 상자야';
  const pending = me.say(text).find(effect => effect.type === 'converse');
  assert.ok(pending);
  assert.deepEqual(pending.request.now.map(turn => turn.text), [text]);
  assert.equal(me.state.proposal?.proposal_id, 'packing');
  assert.equal(me.state.phase, 'preview');
  assert.ok(kinds(me.say('포장 말고 발송으로 해 줘')).includes('propose'));
  assert.deepEqual(me.commands().at(-1), { type: 'add', kind: 'draft', title: '발송', after: 'check' });
  assert.deepEqual(me.send({ type: 'confirm', proposalId: 'packing' }), []);
});

test('Task 12 safety: a target or name correction disables the old confirm button', () => {
  for (const text of [
    '예약 확인 단계 말고 입금 확인 단계로 해 줘',
    '아니 이름은 포장 말고 발송이야',
    '아니 포장은 말고 발송이야',
    '아니 확인 말고 접수 뒤에',
    '아니 포장 검토 말고 발송 검토야',
    '아니 이름은 삼 말고 사야',
  ]) {
    const me = talk({ luna: false, board: { ...cake, rev: 1 } });
    me.send({ type: 'luna', on: true, model: 'test-model' });
    me.say('예약 확인 뒤에 포장 추가해 줘');
    me.show('packing', '포장 추가', ['check']);
    me.say(text);
    assert.deepEqual(me.send({ type: 'confirm', proposalId: 'packing' }), [], text);
    assert.notEqual(me.state.phase, 'preview', text);
  }
});

test('Task 12 H07 T21: a corrected discussion need does not open an add-node question', () => {
  const me = talk({ luna: false, board: { ...cake, rev: 1 } });
  me.send({ type: 'luna', on: true, model: 'test-model' });
  me.say('예약 확인 뒤에 포장 추가해 줘');
  me.show('packing', '포장 추가', ['check']);
  me.save('packing', '포장 추가', ['check']);
  me.board = { ...me.board, rev: 2 };
  const text = '봉투 얘기 정정할게. 긴 나사랑 짧은 나사뿐 아니라 여분 부품은 별도 칸이 필요해.';
  const pending = me.say(text).find(effect => effect.type === 'converse');
  assert.ok(pending);
  assert.equal(me.state.phase, 'idle');
  assert.equal(me.state.talk?.ask?.talkOnly, true);
  assert.deepEqual(pending.request.now.map(turn => turn.text), [text]);
  assert.deepEqual(kinds(me.say('방금 것 되돌려 줘')), ['propose']);
  assert.deepEqual(me.commands().at(-1), { type: 'undo' });
});

test('Task 12 T27: a stopped consultation leaves the local placement prompt visible', () => {
  const me = talk({ luna: false, board: { ...cake, rev: 1 } });
  me.send({ type: 'luna', on: true, model: 'test-model' });
  me.say('검토 뒤에 포장 추가해 줘');
  const prompt = me.state.say;
  assert.equal(me.state.phase, 'asking');
  assert.deepEqual(kinds(me.say('인원은 몇 명이 적당할까?')), ['converse']);
  assert.deepEqual(kinds(me.say('잠깐 그만, 다음에 이어서')), ['forget']);
  assert.equal(me.state.phase, 'asking');
  assert.equal(me.state.say, prompt);
  assert.match(me.state.notice ?? '', /답을 멈췄습니다/);
});

test('Task 12 T21: a measured condition does not take over the queued card', () => {
  const me = talk({ luna: false, board: { ...cake, rev: 1 } });
  me.send({ type: 'luna', on: true, model: 'test-model' });
  me.say('예약 확인 뒤에 포장 추가해 줘');
  me.show('packing', '포장 추가', ['check']);
  me.say('입금 확인 뒤에 영수증 추가해 줘');
  const queue = me.state.queue;
  assert.equal(queue?.length, 1);
  assert.deepEqual(kinds(me.say('아니 대기 시간은 이 분 말고 오 분이야')), ['converse']);
  assert.equal(me.state.talk?.ask?.talkOnly, true);
  assert.equal(me.state.talk?.ask?.mark, undefined);
  assert.equal(me.state.queue, queue);
  assert.equal(me.state.proposal?.proposal_id, 'packing');
});

test('Task 12 T21: attached and spaced measure units leave an unrelated card in preview', () => {
  for (const text of [
    '아니 배송은 3일 말고 5일이야',
    '아니 배송은 3 일 말고 5 일이야',
    '아니 수량은 10개 말고 20개야',
    '아니 인원은 2명 말고 3명이야',
    '아니 인원은 2 명 말고 3 명이야',
    '아니 대기 시간은 2분 말고 5분이야',
    '아니 대기 시간은 2 분 말고 5 분이야',
    '아니 작업 시간은 2시간 말고 4시간이야',
    '아니 작업 시간은 2 시간 말고 4 시간이야',
    '아니 작업 시간은 2시간 말고 4 시간이야',
    '아니 작업 시간은 2 시간 말고 4시간이야',
  ]) {
    const me = talk({ luna: false, board: { ...cake, rev: 1 } });
    me.send({ type: 'luna', on: true, model: 'test-model' });
    me.say('예약 확인 뒤에 포장 추가해 줘');
    me.show('packing', '포장 추가', ['check']);
    assert.deepEqual(kinds(me.say(text)), ['converse'], text);
    assert.equal(me.state.talk?.ask?.talkOnly, true, text);
    assert.equal(me.state.proposal?.proposal_id, 'packing', text);
    assert.equal(me.state.phase, 'preview', text);
  }
});

test('Task 12 safety: attached numeric units do not mask names, targets or different units', () => {
  for (const [title, nodes, text] of [
    ['포장', cake.nodes, '아니 이름은 3일 말고 5일이야'],
    ['3일', cake.nodes, '아니 배송은 3일 말고 5일이야'],
    ['포장', [...cake.nodes, node('day', '3일')], '아니 배송은 3일 말고 5일이야'],
    ['포장', cake.nodes, '아니 배송은 3일 말고 5개야'],
    ['2개', cake.nodes, '아니 제목은 2 개 말고 3 개야'],
    ['2', cake.nodes, '아니 제목은 2 번 말고 3 번이야'],
    ['2명', cake.nodes, '아니 인원은 2명 말고 3명이야'],
    ['포장', [...cake.nodes, node('timing', '2분')], '아니 대기 시간은 2분 말고 5분이야'],
    ['포장', cake.nodes, '아니 작업 시간은 2시간 말고 4분이야'],
    ['포장', cake.nodes, '아니 이름은 2시간 말고 4시간이야'],
    ['포장', cake.nodes, '아니 작업 시간은 2시간 말고 네시간이야'],
  ] as const) {
    const me = talk({ luna: false, board: { ...cake, nodes: [...nodes], rev: 1 } });
    me.send({ type: 'luna', on: true, model: 'test-model' });
    me.say('예약 확인 뒤에 “' + title + '” 추가해 줘');
    me.show('packing', title + ' 추가', ['check']);
    me.say(text);
    assert.deepEqual(me.send({ type: 'confirm', proposalId: 'packing' }), [], text);
  }
});

test('Task 12 H00: a standalone sign-off stays in the local transcript and cannot be retried or sent', () => {
  for (const model of ['test-model', undefined]) {
    const me = talk({ luna: false });
    me.send({ type: 'luna', on: true, model });
    const text = '오늘은 여기까지 하자';
    assert.deepEqual(me.say(text), []);
    const said = me.state.talk?.dialogue.said.at(-1);
    assert.ok(said);
    assert.deepEqual([said.text, said.allowed, said.state], [text, false, 'settled']);
    assert.deepEqual(me.send({ type: 'askAgain' }), []);
    assert.deepEqual(me.send({ type: 'restoreQuestion' }), []);
    assert.deepEqual(me.say('그만'), []);
    assert.deepEqual(me.state.talk?.dialogue.said.map(turn => turn.text), [text]);
    const next = me.say('인원은 몇 명이 적당할까?').find(effect => effect.type === 'converse' || effect.type === 'reason');
    assert.ok(next);
    assert.ok(!JSON.stringify(next.request).includes(text));
    assert.ok(!JSON.stringify(next.request).includes(JSON.stringify(said.id)));
  }
});
