import assert from 'node:assert/strict';
import test from 'node:test';
import type { AgentCommand, AgentProposal, AgentReceipt, SubmarineDialogueRequest, SubmarineDialogueResult } from '@aflow/core';
import { sealDialogue } from './submarineDialogueFlow.ts';
import { idle, step, type BoardView, type Effect, type Turn, type TurnEvent } from './submarineTurn.ts';

const node = (id: string, title: string) => ({ id, title, kind: 'draft' });
const line: BoardView = { id: 'flow', rev: 1, nodes: [node('cut', '절단'), node('weld', '용접'), node('dry', '건조'), node('ship', '출하')],
  edges: [{ id: 'e1', source: 'cut', target: 'weld' }, { id: 'e2', source: 'weld', target: 'dry' }, { id: 'e3', source: 'dry', target: 'ship' }] };
const GATE = { session: 'synthetic', epoch: 1 };
const card = (id: string, summary = id, rev = 1): AgentProposal => ({ proposal_id: id, digest: id, tier: 'T1', reasons: [], summary, warnings: [], ops: [], targets: { nodes: ['dry'], edges: [] }, base_rev: rev });
type Act = SubmarineDialogueResult['acts'][number]['act'];

/** Someone who talks while the dialogue model is on. The test plays the model and the server. */
function talk() {
  let state: Turn = idle, clock = 0;
  const effects: Effect[] = [];
  const me = {
    board: line, effects,
    get state() { return state; },
    wait(ms: number) { clock += ms; },
    send(event: TurnEvent) { const next = step(state, event, me.board); state = next.state; effects.push(...next.effects); return next.effects; },
    say(text: string) {
      const from = clock += 1000, to = clock += 1500;
      me.send({ type: 'listen' });
      return me.send({ type: 'utterance', hearing: state.hearing, utterance: { text, board: me.board.id, from, to, pointing: [] } });
    },
    asks: () => effects.filter((effect): effect is Extract<Effect, { type: 'converse' }> => effect.type === 'converse'),
    commands: (): AgentCommand[] => effects.flatMap(effect => effect.type === 'propose' ? [effect.command] : []),
    withdrawn: () => effects.flatMap(effect => effect.type === 'withdraw' ? [effect.proposal.proposal_id] : []),
    show(id: string, epoch = state.epoch) { return me.send({ type: 'proposed', epoch, proposal: card(id), gate: GATE }); },
    reply(act: Act | undefined, more: Partial<SubmarineDialogueResult> = { ask: { text: '어느 자리인가요?' } }, target?: string) {
      const ask = state.talk!.ask!, wire = ask.wire!, [source] = wire.now;
      return me.send({ type: 'conversed', ask: ask.id, gate: GATE, result: { rev: wire.rev, v: wire.v, to: wire.now.map(turn => turn.id),
        acts: act ? [{ id: source.id, act, quote: source.text, ...(target && { target }) }] : [], say: [], facts: [], model: 'fixture', elapsedMs: 1, ...more } });
    },
    edit(command: AgentCommand, quote = state.talk!.ask!.wire!.now[0].text) {
      return me.reply('command', { edit: { text: '바꾼 제안입니다.', command: command as never, evidence: { rev: 1, quote, targets: [] } } });
    },
    presses: (id: string) => me.send({ type: 'confirm', proposalId: id }).filter(effect => effect.type === 'apply').length,
  };
  me.send({ type: 'luna', on: true, at: 0, model: 'fixture' });
  return me;
}
/** 검사 after 건조 is on the screen. */
function shown() {
  const me = talk();
  me.say('건조 뒤에 검사 추가해 줘');
  me.show('p1');
  assert.equal(me.state.phase, 'preview');
  return me;
}
const kept = (me: ReturnType<typeof talk>, words: string) => {
  assert.equal(me.state.phase, 'preview', words);
  assert.deepEqual(me.withdrawn(), [], words);
  assert.equal(me.presses('p1'), 1, words);
};
const halted = (me: ReturnType<typeof talk>, words: string) => {
  assert.equal(me.state.phase, 'retarget', words);
  assert.equal(me.presses('p1'), 0, words);
  assert.match(me.state.say, /앞의 미리보기는 멈춰 두었습니다/, words);
};

// ---------------- a correction that the model asks back about ----------------
for (const words of ['용접 뒤 검사로 해 줘', '내가 말한 건 용접 뒤 검사였어', '용접과 건조 사이 검사로 해 줘']) {
  for (const act of ['correct', 'command', 'supplement', undefined] as const) {
    test('the old card cannot be confirmed once the model asks back: ' + words + ' · ' + act, () => {
      const me = shown();
      me.say(words);
      me.reply(act);
      halted(me, words);
      assert.match(me.state.say, /어느 자리인가요/);
      assert.deepEqual(me.commands().length, 1);
    });
  }
}

test('a correction that brought only words, or an edit without grounds, holds the card as well', () => {
  for (const more of [{ say: [{ kind: 'opinion' as const, text: '바꿨습니다.', nodes: [] }] },
    { edit: { text: '넣겠습니다.', command: { type: 'add' as const, kind: 'draft' as const, title: '검사', after: 'gone' }, evidence: { rev: 1, quote: '용접 뒤 검사로 해 줘', targets: [] } } }]) {
    const me = shown();
    me.say('용접 뒤 검사로 해 줘');
    me.reply('command', more);
    halted(me, JSON.stringify(more));
    assert.equal(me.commands().length, 1);
  }
});

test('a correction the model never answered does not leave the old card to the button', () => {
  for (const words of ['용접 뒤 검사로 해 줘', '내가 말한 건 용접 뒤 검사였어']) {
    const me = shown();
    me.say(words);
    me.send({ type: 'reasonFailed', ask: me.state.talk!.ask!.id, message: '답을 받지 못했습니다.' });
    halted(me, words);
  }
});

test('a correction while the card is still being made: neither the card nor its late answer can be confirmed', () => {
  const me = talk();
  me.say('건조 뒤에 검사 추가해 줘');
  const { epoch } = me.state;
  me.say('용접 뒤 검사로 해 줘');
  me.reply('correct');
  halted(me, 'proposing');
  me.show('p1', epoch);
  assert.equal(me.state.phase, 'retarget');
  assert.equal(me.presses('p1'), 0);
  assert.deepEqual(me.withdrawn(), ['p1']);
});

test('the held card keeps its proof with the server, so the next words are about it', () => {
  const me = shown();
  me.say('용접 뒤 검사로 해 줘');
  me.reply('correct');
  assert.deepEqual(me.withdrawn(), []);
  me.say('첫 번째 자리가 맞는 것 같아');
  const wire: SubmarineDialogueRequest = sealDialogue(me.asks().at(-1)!.request, me.state.talk!, GATE, line);
  assert.equal(wire.pending, 'p1');
  assert.deepEqual(wire.events.map(event => event.kind), ['held']);
});

test('a card from before the consent is held too, and nothing of it is sent', () => {
  const me = shown();
  me.send({ type: 'luna', on: false });
  me.send({ type: 'luna', on: true, at: 0, model: 'fixture' });
  assert.equal(me.state.localWork, true);
  me.say('내가 말한 건 용접 뒤 검사였어');
  me.reply('correct');
  halted(me, 'local');
  me.say('어느 쪽이 나을까?');
  const wire = sealDialogue(me.asks().at(-1)!.request, me.state.talk!, GATE, line);
  assert.equal(wire.pending, undefined);
  assert.deepEqual(wire.events, []);
  assert.doesNotMatch(JSON.stringify(wire), /p1/);
});

test('the correction said once more in full makes one new card, and only that one saves', () => {
  const me = shown();
  me.say('내가 말한 건 용접 뒤 검사였어');
  me.reply('correct');
  me.say('용접 뒤에 검사 넣어 줘');
  assert.deepEqual(me.commands().at(-1), { type: 'insert', edge: 'e2', source: 'weld', target: 'dry', kind: 'draft', title: '검사' });
  assert.deepEqual(me.withdrawn(), ['p1']);
  me.show('p2');
  assert.equal(me.presses('p1'), 0);
  assert.equal(me.presses('p2'), 1);
});

test('only the button brings a held card back, as a new one', () => {
  const me = shown();
  me.say('용접 뒤 검사로 해 줘');
  me.reply('correct');
  me.send({ type: 'resume' });
  assert.deepEqual(me.withdrawn(), ['p1']);
  assert.deepEqual(me.commands().at(-1), me.commands()[0]);
  me.show('p2');
  assert.equal(me.presses('p1'), 0);
  assert.equal(me.presses('p2'), 1);
});

// ---------------- what is no correction of the card ----------------
test('talk beside a card leaves it as it is, also when the model asks something', () => {
  for (const [words, act] of [['그 검사에서는 뭘 봐?', 'question'], ['검사를 용접 뒤에 하면 어때?', 'question'], ['그 검사에서는 뭘 봐?', undefined], ['검사 인원은 두 명이야', 'supplement'],
    ['검사 인원은 두 명이야', undefined], ['납기가 이틀 늘었어', 'supplement'], ['좀 더 자세히 봐 줘', 'question'], ['점심은 뭐 먹지?', 'shift']] as const) {
    const me = shown();
    me.say(words);
    me.reply(act);
    kept(me, words + ' · ' + act);
  }
});

test('a failed answer to a question leaves the card as it is', () => {
  const me = shown();
  me.say('그 검사에서는 뭘 봐?');
  me.send({ type: 'reasonFailed', ask: me.state.talk!.ask!.id, message: '답을 받지 못했습니다.' });
  kept(me, 'failed question');
});

test('a corrected condition of the discussion is no correction of the card', () => {
  const measured = shown();
  measured.say('아니 대기 시간은 이 분 말고 오 분이야');
  measured.reply('correct');
  kept(measured, 'measured');
  const me = talk();
  me.say('납기는 사흘이야');
  const [earlier] = me.state.talk!.ask!.to;
  me.reply('supplement', { say: [{ kind: 'opinion', text: '알겠습니다.', nodes: [] }] });
  me.say('건조 뒤에 검사 추가해 줘');
  me.show('p1');
  me.say('납기는 닷새였어');
  me.reply('correct', undefined, earlier);
  kept(me, 'another turn');
});

test('one thing more beside the card does not hold it', () => {
  for (const words of ['그 앞에 하나 넣어 줘', '그리고 다른 것도 해 줘']) {
    const me = shown();
    me.say(words);
    me.reply('command');
    kept(me, words);
  }
  const waiting = shown();
  waiting.say('용접 뒤에 세척 넣어 줘');
  assert.equal(waiting.state.queue?.length, 1);
  kept(waiting, 'queue');
});

test('words the model calls a correction hold the card even when they sound like an order of their own', () => {
  const me = shown();
  me.say('그 앞에 하나 넣어 줘');
  me.reply('correct');
  halted(me, 'correct');
});

test('a place behind a node of the board is not one thing more', () => {
  const next = { type: 'insert', edge: 'e2', source: 'weld', target: 'dry', kind: 'draft', title: '검사' } as const;
  for (const words of ['용접 다음에 검사로 해 줘', '용접 다음 검사로 해 줘']) {
    const asked = shown();
    asked.say(words);
    asked.reply('command');
    halted(asked, words);
    const made = shown();
    made.say(words);
    made.edit(next);
    assert.deepEqual([made.state.queue, made.commands().at(-1), made.withdrawn()], [undefined, next, ['p1']], words);
    made.show('p2');
    assert.equal(made.presses('p1'), 0, words);
  }
  const more = shown();
  more.say('그 다음에 세척을 해 줘');
  more.reply('command');
  kept(more, 'after that');
});

test('two nodes with one name: the correction asks which, and the old card stays closed', () => {
  const me = shown();
  me.board = { ...line, nodes: [...line.nodes, node('weld2', '용접')] };
  me.say('내가 말한 건 용접 뒤 검사였어');
  me.reply('correct', { ask: { text: '어느 용접인가요?', options: [{ number: 1, title: '용접', target: { kind: 'node', id: 'weld' } }, { number: 2, title: '용접', target: { kind: 'node', id: 'weld2' } }] } });
  halted(me, 'twins');
  assert.equal(me.state.talk!.events.at(-1)?.kind, 'listed');
});

test('changing the mind twice never opens an older card', () => {
  const me = shown();
  me.say('용접 뒤 검사로 해 줘');
  me.reply('correct');
  me.say('아니 원래 건조 뒤가 맞아');
  me.reply('correct');
  assert.equal(me.state.phase, 'retarget');
  assert.equal(me.presses('p1'), 0);
  me.say('건조 뒤에 검사 넣어 줘');
  me.show('p2');
  assert.equal(me.presses('p1'), 0);
  assert.equal(me.presses('p2'), 1);
});

// ---------------- only the name, while the card is on its way ----------------
const NAME_ONLY = '아니 그건 그대로 두고 이름만 바꿔', NEW_NAME = '새로 넣는 거 이름을 치수 검사로';
const place = { type: 'insert', edge: 'e3', source: 'dry', target: 'ship', kind: 'draft' } as const;
/** The name is to change before the card is there. */
function early() {
  const me = talk();
  me.say('건조 뒤에 검사 추가해 줘');
  assert.deepEqual(me.commands(), [{ ...place, title: '검사' }]);
  const { epoch } = me.state;
  me.say(NAME_ONLY);
  return { me, epoch };
}

for (const when of ['before', 'after'] as const) {
  test('CF-G02: only the name changes, and the place stays, when it is said ' + when + ' the card is there', () => {
    const { me, epoch } = when === 'before' ? early() : (() => { const me = shown(), { epoch } = me.state; me.say(NAME_ONLY); return { me, epoch }; })();
    if (when === 'before') {
      assert.equal(me.state.phase, 'retarget');
      assert.equal(me.asks().length, 0, 'the question waits for the card it is about');
      me.show('p1', epoch);
    }
    assert.equal(me.presses('p1'), 0);
    assert.deepEqual(me.withdrawn(), []);
    assert.equal(me.asks().length, 1);
    const wire = sealDialogue(me.asks()[0].request, me.state.talk!, GATE, line);
    assert.deepEqual([wire.pending, wire.events.map(event => event.kind)], ['p1', ['held']]);
    me.reply('command', { ask: { text: '새 이름을 무엇으로 할까요?' } });
    assert.equal(me.state.phase, 'retarget');
    assert.match(me.state.say, /새 이름을 무엇으로/);
    me.say(NEW_NAME);
    assert.deepEqual(me.commands().length, 1);
    me.edit({ ...place, title: '치수 검사' }, '치수 검사');
    assert.equal(me.commands().length, 1, 'an act has to quote the words of the edit');
    assert.equal(me.presses('p1'), 0);
  });
}

test('CF-G02: the named card replaces the held one at the same place and saves once', () => {
  const { me, epoch } = early();
  me.show('p1', epoch);
  me.reply('command', { ask: { text: '새 이름을 무엇으로 할까요?' } });
  const first = me.state.editFrom!;
  me.say(NEW_NAME);
  const [source] = me.state.talk!.ask!.wire!.now;
  me.reply(undefined, { acts: [{ id: source.id, act: 'command', quote: '치수 검사' }],
    edit: { text: '이름만 바꿉니다.', command: { ...place, title: '치수 검사' }, evidence: { rev: 1, quote: '치수 검사', targets: [] } } });
  assert.deepEqual(me.commands().at(-1), { ...place, title: '치수 검사' });
  assert.deepEqual(me.withdrawn(), ['p1']);
  assert.ok(first.every(id => me.state.editFrom?.includes(id)) && me.state.editFrom?.includes(source.id));
  me.show('p2');
  assert.equal(me.presses('p1'), 0);
  assert.equal(me.presses('p2'), 1);
  assert.equal(me.presses('p2'), 0);
  const receipt: AgentReceipt = { receipt_id: 'p2', flow_id: 'flow', rev: 2, type: 'add', summary: 'p2', targets: { nodes: ['dry'], edges: [] }, applied_at: '' };
  me.send({ type: 'applied', epoch: me.state.epoch, receipt });
  assert.equal(me.state.done?.length, 1);
});

test('without a new name the held card stays closed', () => {
  const { me, epoch } = early();
  me.show('p1', epoch);
  me.reply('command', { ask: { text: '새 이름을 무엇으로 할까요?' } });
  me.say('음 뭐가 좋을까?');
  me.reply('question', { say: [{ kind: 'opinion', text: '치수 검사가 어떨까요.', nodes: [] }] });
  assert.equal(me.state.phase, 'retarget');
  assert.equal(me.presses('p1'), 0);
  assert.equal(me.commands().length, 1);
});

test('a card that waits for its new name does not come back after a stop, a cancel, or withdrawn words', () => {
  for (const event of [{ type: 'stop' }, { type: 'cancel' }, 'withdrawSaid'] as const) {
    const { me, epoch } = early();
    me.send(typeof event === 'string' ? { type: event, id: me.state.correction!.from[0] } : event);
    assert.equal(me.state.phase, 'idle');
    me.show('p1', epoch);
    assert.equal(me.state.phase, 'idle');
    assert.equal(me.state.proposal, undefined);
    assert.deepEqual(me.withdrawn(), ['p1']);
    assert.equal(me.presses('p1'), 0);
    assert.equal(me.asks().length, 0, 'what was given up is not sent');
  }
});

test('a card made on another version of the board is not taken for the one to rename', () => {
  const { me, epoch } = early();
  me.board = { ...line, rev: 2 };
  me.send({ type: 'board' });
  assert.equal(me.state.phase, 'retarget');
  me.show('p1', epoch);
  assert.deepEqual(me.withdrawn(), ['p1']);
  assert.equal(me.state.proposal, undefined);
  assert.equal(me.presses('p1'), 0);
  assert.equal(me.asks().length, 1);
  assert.equal(sealDialogue(me.asks()[0].request, me.state.talk!, GATE, me.board).pending, undefined);
});

test('a card that could not be made does not keep the question waiting', () => {
  const { me, epoch } = early();
  me.send({ type: 'proposeFailed', epoch, message: '만들지 못했습니다.' });
  assert.equal(me.state.phase, 'retarget');
  assert.equal(me.state.correction, undefined);
  assert.equal(me.asks().length, 1);
});

test('words that go on while the card is on its way are asked about once, together', () => {
  const { me, epoch } = early();
  me.say('그 앞에는 뭐가 있어야 할까?');
  assert.equal(me.asks().length, 0);
  me.show('p1', epoch);
  assert.equal(me.asks().length, 1);
  assert.equal(me.asks()[0].request.now.length, 2);
  assert.equal(me.presses('p1'), 0);
});

test('the new name said in full before the card is there needs no model', () => {
  const { me, epoch } = early();
  me.say('이름은 치수 검사로 해 줘');
  assert.deepEqual(me.commands().at(-1), { ...place, title: '치수 검사' });
  me.show('p1', epoch);
  assert.deepEqual(me.withdrawn(), ['p1']);
  me.show('p2');
  assert.equal(me.presses('p1'), 0);
  assert.equal(me.presses('p2'), 1);
});

test('only the name may still be changed on a card that is already held', () => {
  const me = shown();
  me.say('용접 뒤 검사로 해 줘');
  me.reply('correct');
  me.say(NAME_ONLY);
  assert.equal(me.state.correction?.kind, 'name');
  assert.deepEqual(me.withdrawn(), []);
  assert.equal(me.presses('p1'), 0);
});

// ---------------- what the model reads in the words about a card ----------------
const inserted = (edge: string, source: string, target: string, title: string) => ({ type: 'insert', edge, source, target, kind: 'draft', title }) as const;
const opinion = (text: string) => ({ say: [{ kind: 'opinion' as const, text, nodes: [] }] });

test('words the model reads as giving the card up take it away, and nothing of it is sent again', () => {
  for (const [words, quote] of [['굳이 안 만들어도 되겠어', '안 만들어도 되겠어'], ['음 접어 두자', '접어 두자'], ['그거 빼 줘', '빼 줘'], ['아니 그 얘긴 못 들은 걸로 합시다', '못 들은 걸로']] as const) {
    const me = shown();
    me.say(words);
    assert.equal(sealDialogue(me.asks().at(-1)!.request, me.state.talk!, GATE, line).pending, 'p1', words);
    me.reply('correct', { ...opinion('알겠습니다.'), withdraw: { quote } });
    assert.equal(me.state.phase, 'idle', words);
    assert.deepEqual([me.withdrawn(), me.presses('p1')], [['p1'], 0], words);
    assert.equal(me.state.say, '알겠습니다. 취소했습니다. 보드는 그대로입니다.', words);
    me.say('어디가 제일 오래 걸려?');
    const wire = sealDialogue(me.asks().at(-1)!.request, me.state.talk!, GATE, line);
    assert.deepEqual([wire.pending, wire.events], [undefined, []], words);
  }
});

test('a withdrawal needs words that were said, brings no edit along, and can be taken back', () => {
  const made = shown();
  made.say('아니 그게 좀 그래');
  made.reply('correct', { ...opinion('네.'), withdraw: { quote: '취소해' } });
  assert.equal(made.state.phase, 'retarget');
  assert.match(made.state.say, /그만두려면 “취소”라고 말해 주세요/);
  assert.equal(made.presses('p1'), 0);
  const me = shown();
  me.say('아니 안 만들래');
  me.reply('command', { ...opinion('네.'), withdraw: { quote: '안 만들래' },
    edit: { text: '넣겠습니다.', command: inserted('e2', 'weld', 'dry', '검사'), evidence: { rev: 1, quote: '아니 안 만들래', targets: [] } } });
  assert.deepEqual([me.state.phase, me.commands().length], ['idle', 1]);
  me.say('그 제안 다시 보여 줘');
  assert.deepEqual(me.commands().at(-1), me.commands()[0]);
  me.show('p2');
  assert.deepEqual([me.presses('p1'), me.presses('p2')], [0, 1]);
});

test('a withdrawal takes only what waits behind the card, and comes too late for one that is being saved', () => {
  const waiting = shown();
  waiting.say('용접 뒤에 세척 넣어 줘');
  waiting.say('방금 건 관두는 편이 낫겠네');
  waiting.reply('correct', { ...opinion('네.'), withdraw: { quote: '관두는 편이' } });
  assert.equal(waiting.state.queue, undefined);
  kept(waiting, 'queue');
  const saving = shown();
  saving.say('필요 없겠다 싶네');
  assert.equal(saving.presses('p1'), 1);
  saving.reply('correct', { ...opinion('네.'), withdraw: { quote: '필요 없겠다' } });
  assert.equal(saving.state.phase, 'applying');
  assert.match(saving.state.notice ?? '', /이미 저장하고 있어 취소하지 못했습니다/);
});

test('a card that was turned down keeps its proof for the words that follow', () => {
  for (const first of ['아니', '그건 아닌 것 같아', '이름이 별로야']) {
    const me = shown();
    me.say(first);
    if (me.state.talk!.ask) me.reply('correct', opinion('무엇이 걸리십니까?'));
    assert.deepEqual([me.state.phase, me.withdrawn(), me.presses('p1')], ['retarget', [], 0], first);
    me.say('용접 쪽이 맞겠네');
    const wire = sealDialogue(me.asks().at(-1)!.request, me.state.talk!, GATE, line);
    assert.deepEqual([wire.pending, wire.events.map(event => event.kind)], ['p1', ['held']], first);
    me.reply('correct', { edit: { text: '옮깁니다.', command: inserted('e2', 'weld', 'dry', '검사'), evidence: { rev: 1, quote: '용접 쪽이 맞겠네', targets: [] } } });
    assert.deepEqual([me.commands().at(-1), me.withdrawn()], [inserted('e2', 'weld', 'dry', '검사'), ['p1']], first);
  }
  const early = talk();
  early.say('건조 뒤에 검사 추가해 줘');
  const { epoch } = early.state;
  early.say('아니다 관둡시다');
  assert.equal(early.asks().length, 0, 'the question waits for the card it is about');
  early.show('p1', epoch);
  assert.deepEqual([early.asks().length, early.presses('p1'), early.state.correction], [1, 0, undefined]);
});

test('an edit of the shown card may come of words that do not sound like an order, but no other edit and none of a question', () => {
  const place = inserted('e2', 'weld', 'dry', '검사'), name = inserted('e3', 'dry', 'ship', '치수 재기');
  for (const [words, command, act, taken] of [['용접 쪽 자리가 맞아', place, 'correct', true], ['이름은 치수 재기가 좋겠네', name, 'command', true], ['치수 재기', name, 'supplement', true],
    ['용접 쪽 자리가 맞아', place, 'question', false], ['용접 쪽 자리가 맞아', { type: 'rename', id: 'weld', title: '검사' }, 'command', false]] as const) {
    const me = shown();
    me.say(words);
    me.reply(act, { edit: { text: '바꿉니다.', command, evidence: { rev: 1, quote: words, targets: [] } } });
    assert.equal(me.commands().length, taken ? 2 : 1, words + ' ' + act);
    if (taken) assert.deepEqual([me.commands().at(-1), me.presses('p1')], [command, 0], words);
  }
});

// ---------------- short words after the model ----------------
test('a short answer goes to the model with what it said, and may bring an edit', () => {
  const asked = { ask: { text: '어디에 둘까요?' } }, list = { ...opinion('두 가지가 있습니다.'), options: [{ number: 1, title: '치수 재기' }, { number: 2, title: '외관 보기' }] };
  for (const [answer, before, words] of [[asked, '어디에 둘까요?', ['용접 뒤에', '건조 앞에', '용접', '맨 끝']], [list, '두 가지가 있습니다.', ['두 번째', '2번', '둘째 걸로', '아래 거']],
    [opinion('출하 앞에 ‘외관 보기’를 넣을까요?'), '출하 앞에 ‘외관 보기’를 넣을까요?', ['응', '그래 그렇게 하자', '아니', '그게 낫겠네']]] as const) for (const said of words) {
    const me = talk();
    me.say('확인할 게 더 있을 것 같은데');
    me.reply('question', answer as Partial<SubmarineDialogueResult>);
    me.say(said);
    assert.equal(me.asks().length, 2, said + ': ' + me.state.say);
    const wire = sealDialogue(me.asks()[1].request, me.state.talk!, GATE, line);
    assert.deepEqual([wire.before.at(-1)?.text, wire.events.map(event => event.kind)], [before, answer === list ? ['listed'] : []], said);
    if (said === '아니' || answer === asked) continue;
    me.reply('supplement', { edit: { text: '넣겠습니다.', command: inserted('e3', 'dry', 'ship', '외관 보기'), evidence: { rev: 1, quote: said, targets: [] } } });
    assert.equal(me.commands().length, 1, said);
  }
});

test('a place that answers the model takes the edit for that place, and no other place', () => {
  for (const [edge, taken] of [['e2', 2], ['e3', 1]] as const) {
    const me = talk();
    me.say('확인할 게 더 있을 것 같은데');
    me.reply('question', { ask: { text: '어디에 둘까요?' } });
    me.say('용접 뒤에');
    const command = edge === 'e2' ? inserted('e2', 'weld', 'dry', '외관 보기') : inserted('e3', 'dry', 'ship', '외관 보기');
    me.reply('supplement', { edit: { text: '넣겠습니다.', command, evidence: { rev: 1, quote: '용접 뒤에', targets: [] } } });
    assert.deepEqual([me.commands().length, me.presses('p1')], [taken - 1, 0], edge);
  }
});

test('a yes beside a card never saves it, and an answer that holds its question tells it once', () => {
  const me = shown();
  me.say('응');
  assert.deepEqual([me.asks().length, me.effects.some(effect => effect.type === 'apply')], [0, false]);
  assert.match(me.state.say, /확정 단추를 눌러/);
  for (const text of ['어디에 둘까요?', '하나 더 필요합니다. 어디에 둘까요?']) {
    const next = talk();
    next.say('확인할 게 더 있을 것 같은데');
    next.reply('question', { ...opinion(text), ask: { text: '어디에 둘까요?' } });
    assert.equal(next.state.say, text);
  }
});

test('only the name of the card is changed by "이름만", also when the card is pointed back to', () => {
  for (const words of ['이름만 치수 재기로 바꿔 줘', '제목만 치수 재기로 고쳐 줘', '그거 이름만 치수 재기로 바꿔 줘', '이름만 치수 재기로 해 줘']) {
    const me = shown();
    me.say(words);
    assert.deepEqual([me.commands().at(-1), me.presses('p1'), me.state.queue], [inserted('e3', 'dry', 'ship', '치수 재기'), 0, undefined], words);
  }
});

// ---------------- what the server makes of the next words ----------------
test('words after a question of this screen may bring the edit, unless the model calls them a question', () => {
  for (const [act, taken] of [['supplement', 1], ['command', 1], ['question', 0]] as const) {
    const me = talk();
    me.board = { ...line, nodes: [...line.nodes, node('dry2', '건조')], edges: [...line.edges!, { id: 'e4', source: 'ship', target: 'dry2' }] };
    me.say('건조 이름을 말리기로 바꿔 줘');
    assert.deepEqual([me.state.phase, me.commands().length], ['asking', 0]);
    me.say('출하하고 나서 하는 쪽이지');
    assert.equal(me.asks().length, 1);
    me.reply(act, { edit: { text: '바꾸겠습니다.', command: { type: 'rename', id: 'dry2', title: '말리기' }, evidence: { rev: 1, quote: '출하하고 나서 하는 쪽이지', targets: [] } } });
    assert.equal(me.commands().length, taken, act);
  }
});

test('another name for the node of a rename card replaces the card, and another node does not', () => {
  for (const [id, commands] of [['weld', 2], ['cut', 1]] as const) {
    const me = talk();
    me.say('용접 이름을 이어 붙이기로 바꿔 줘');
    me.show('p1');
    me.say('음 접합이 낫겠네');
    me.reply('supplement', { edit: { text: '바꾸겠습니다.', command: { type: 'rename', id, title: '접합' }, evidence: { rev: 1, quote: '음 접합이 낫겠네', targets: [] } } });
    assert.equal(me.commands().length, commands, id);
    if (id === 'weld') assert.deepEqual([me.commands().at(-1), me.presses('p1')], [{ type: 'rename', id: 'weld', title: '접합' }, 0]);
  }
});

test('a name said together with a place is for the model, and a name that only sounds like one is not', () => {
  for (const [words, asked] of [['이름은 치수 재기, 자리는 절단 뒤로', 1], ['제목은 치수 재기 위치는 절단과 용접 사이로', 1], ['이름은 용접 뒤 점검으로', 0], ['이름은 절단 확인으로', 0]] as const) {
    const me = shown();
    me.say(words);
    assert.deepEqual([me.asks().length, me.commands().length, me.presses('p1')], [asked, 2 - asked, 0], words);
  }
});

test('stopping ends what the last answer offered, until there is another answer', () => {
  const stops: ((me: ReturnType<typeof talk>) => unknown)[] = [me => me.send({ type: 'stop' }), me => me.say('멈춰'), me => me.say('취소')];
  const open = (me: ReturnType<typeof talk>) => sealDialogue(me.asks().at(-1)!.request, me.state.talk!, GATE, line).stopped?.open;
  for (const stop of stops) {
    const me = talk();
    me.say('확인할 게 더 있을 것 같은데');
    me.reply('question', opinion('출하 앞에 ‘외관 보기’를 넣을까요?'));
    stop(me);
    me.say('응');
    assert.deepEqual([me.asks().length, open(me)], [2, true]);
    me.reply('question', opinion('무엇을 할까요?'));
    me.say('그래 그렇게 하자');
    assert.deepEqual([me.asks().length, open(me)], [3, undefined]);
  }
});

test('words that do nothing but turn the card down take it away at once, without the model', () => {
  for (const words of ['그건 넣지 말자', '음, 아니다. 그건 추가하지 말자', '아니 됐어, 그건 하지 말자', '아니야 넣지 말아 줘', '검사는 넣지 말자']) {
    const me = shown();
    me.say(words);
    assert.deepEqual([me.state.phase, me.withdrawn(), me.asks().length, me.presses('p1')], ['idle', ['p1'], 0, 0], words);
    assert.match(me.state.say, /취소했습니다/);
    assert.ok(me.state.talk!.history.some(line => line.role === 'user' && line.text === words), words);
    assert.ok(me.state.talk!.dialogue.said.some(turn => turn.text === words && turn.state === 'settled'), words);
  }
  for (const words of ['안 할래, 뒤가 낫겠다', '그건 넣지 말고 맨 끝에', '그건 넣지 말자. 용접 앞이 낫겠어', '용접 뒤에는 넣지 말자', '그건 빼지 말자']) {
    const me = shown();
    me.say(words);
    assert.deepEqual([me.state.phase, me.withdrawn(), me.asks().length, me.presses('p1')], ['retarget', [], 1, 0], words);
  }
});

test('"그리고" in a correction of the card does not leave the old one to the button, one thing more does', () => {
  const words = '제목을 치수 재기 그리고 절단 다음으로';
  const edit = { text: '바꾸겠습니다.', command: inserted('e1', 'cut', 'weld', '치수 재기'), evidence: { rev: 1, quote: words, targets: [] } };
  const taken = shown();
  taken.say(words);
  taken.reply('correct', { edit });
  assert.deepEqual([taken.commands().at(-1), taken.state.queue, taken.presses('p1')], [edit.command, undefined, 0]);
  const empty = shown();
  empty.say(words);
  empty.reply('correct', opinion('그렇게 하겠습니다.'));
  halted(empty, words);
  const more = shown();
  more.say('그리고 절단 뒤에 치수 재기도 있으면 좋겠는데 넣어 줄래');
  more.reply('command', { edit: { ...edit, evidence: { ...edit.evidence, quote: '그리고 절단 뒤에 치수 재기도 있으면 좋겠는데 넣어 줄래' } } });
  assert.deepEqual([more.state.phase, more.withdrawn(), more.presses('p1')], ['preview', [], 1]);
});

// ---------------- what the review of round two found ----------------
const offer = (text: string): Partial<SubmarineDialogueResult> => ({ say: [{ kind: 'opinion', text, nodes: [] }] });
const added = (title: string, after: string): AgentCommand => ({ type: 'add', kind: 'draft', title, after });
const edited = (command: AgentCommand, quote: string): Partial<SubmarineDialogueResult> => ({ edit: { text: '제안입니다.', command: command as never, evidence: { rev: 1, quote, targets: [] } } });

test('an offer that was ended stays ended after a memo was read out here', () => {
  for (const end of ['cancel', 'stop'] as const) {
    const me = talk();
    me.board = { ...line, nodes: [...line.nodes, { id: 'memo', title: '온도 기록', kind: 'note', body: '매일 아침에 잰다' } as never] };
    me.say('건조 다음에 뭘 챙기면 좋을까?');
    me.reply('question', offer('‘건조’ 뒤에 ‘검사’ 단계를 넣을까요?'));
    me.send({ type: end });
    me.say('온도 기록에 뭐라고 적혀 있어?');
    assert.match(me.state.say, /매일 아침에 잰다/);
    me.say('응, 그렇게 해 줘');
    assert.deepEqual(me.asks().at(-1)!.request.stopped, { words: false, card: false, open: true }, end);
    // What the model says after that can be answered again.
    me.reply('command', offer('‘건조’ 뒤에 ‘포장’ 단계를 넣을까요?'));
    me.say('응, 그렇게 해 줘');
    assert.equal(me.asks().at(-1)!.request.stopped?.open, undefined, end);
  }
});

test('words that give up the card and ask for something else bring the new card, and the old button stays dead', () => {
  const me = shown();
  me.say('그건 관두고 용접 다음에 세척 넣는 걸로 하자');
  me.reply('command', { ...opinion('바꿔 넣겠습니다.'), withdraw: { quote: '그건 관두고' }, ...edited(inserted('e2', 'weld', 'dry', '세척'), '그건 관두고 용접 다음에 세척 넣는 걸로 하자') });
  assert.deepEqual([me.state.phase, me.withdrawn(), me.state.queue], ['proposing', ['p1'], undefined]);
  assert.deepEqual(me.commands().at(-1), inserted('e2', 'weld', 'dry', '세척'));
  me.show('p2');
  assert.deepEqual([me.presses('p1'), me.presses('p2')], [0, 1]);
});

test('an order that turns the card down is not taken for one thing more', () => {
  const words = '아 그건 됐고 용접 앞에 세척이나 넣자', me = shown();
  me.say(words);
  assert.deepEqual([me.state.queue, me.asks().length], [undefined, 1]);
  me.reply('command', { ...opinion('바꿔 넣겠습니다.'), withdraw: { quote: '그건 됐고' }, ...edited(inserted('e1', 'cut', 'weld', '세척'), words) });
  me.show('p2');
  assert.deepEqual([me.presses('p1'), me.presses('p2')], [0, 1]);
});

test('what is asked along with a withdrawal can still be answered', () => {
  const me = shown();
  me.say('이건 없던 걸로 하고 다른 데 세척을 두고 싶네');
  me.reply('command', { withdraw: { quote: '이건 없던 걸로 하고' }, ask: { text: '세척을 어디에 넣을까요?' } });
  assert.deepEqual([me.state.phase, me.withdrawn(), me.state.talk!.open], ['idle', ['p1'], true]);
  assert.match(me.state.say, /어디에 넣을까요\?$/);
  me.say('용접 뒤');
  assert.equal(me.asks().length, 2);
  assert.equal(me.asks().at(-1)!.request.stopped?.open, undefined);
});

test('a yes that ends like a question brings the card that was offered, and a question about it does not', () => {
  const after = (words: string, title = '검사') => {
    const me = talk();
    me.say('건조 다음에 뭘 챙기면 좋을까?');
    me.reply('question', offer('‘건조’ 뒤에 ‘검사’ 단계를 넣을까요?'));
    me.say(words);
    me.edit(inserted('e3', 'dry', 'ship', title));
    return me;
  };
  for (const words of ['오 괜찮은데?', '그럼 그렇게 가 볼까?', '넣어 보는 게 낫겠지?']) assert.equal(after(words).state.phase, 'proposing', words);
  for (const words of ['검사는 왜 필요해?', '그건 누가 하는 거야?', '뭐가 좋아지는데?']) {
    const me = after(words);
    assert.deepEqual([me.state.phase, me.commands().length], ['idle', 0], words);
    // Words alone must not leave the impression that something was put there.
    assert.match(me.state.say, /보드는 바꾸지 않았습니다/, words);
  }
  assert.equal(after('오 괜찮은데?', '세척').commands().length, 0);
});

test('a node that was talked about after the last save comes before the one that was saved', () => {
  const saved = () => {
    const me = shown(), receipt: AgentReceipt = { receipt_id: 'r1', flow_id: 'flow', rev: 2, type: 'insert', summary: '검사 추가', targets: { nodes: ['new'], edges: [] }, created: ['new'] } as never;
    assert.equal(me.presses('p1'), 1);
    me.board = { ...line, rev: 2, nodes: [...line.nodes, node('new', '검사')], edges: [line.edges![0], line.edges![1], { id: 'e4', source: 'dry', target: 'new' }, { id: 'e5', source: 'new', target: 'ship' }] };
    me.send({ type: 'applied', epoch: me.state.epoch, receipt, gate: GATE } as never);
    assert.equal(me.state.phase, 'idle');
    return me;
  };
  const place = (me: ReturnType<typeof talk>) => {
    me.say('그 뒤에 세척 하나 넣어 주라');
    const quote = me.state.talk!.ask!.wire!.now[0].text;
    me.reply('command', { edit: { text: '용접 다음에 넣겠습니다.', command: inserted('e2', 'weld', 'dry', '세척') as never, evidence: { rev: 2, quote, targets: [] } } });
    return me;
  };
  const me = saved();
  me.say('용접이 너무 오래 걸려');
  me.reply('supplement', opinion('사람을 더 두면 줄어듭니다.'));
  assert.deepEqual(place(me).commands().at(-1), inserted('e2', 'weld', 'dry', '세척'));
  // Nobody spoke of 용접 here, so the place is asked for.
  const other = saved();
  other.say('요즘 일이 너무 많아');
  other.reply('supplement', opinion('사람을 더 두면 줄어듭니다.'));
  assert.equal(place(other).commands().length, 1);
  assert.match(other.state.say, /말씀하신 자리와 찾은 자리가 다릅니다/);
});

test('a correction that sounds like something that is never done goes to the model, and nothing of it is ever done', () => {
  for (const words of ['용접 앞으로 돌려 놔', '용접 앞으로 보내', '용접 앞으로 빼 줘']) {
    const refusal = /말로 실행하지 않습니다|밖으로 보내거나|말로 지우지 않습니다/;
    const me = shown();
    me.say(words);
    assert.equal(me.asks().length, 1, words);
    me.reply('correct', edited(inserted('e1', 'cut', 'weld', '검사'), words));
    assert.deepEqual(me.commands().at(-1), inserted('e1', 'cut', 'weld', '검사'), words);
    assert.equal(me.presses('p1'), 0, words);
    for (const failed of [false, true]) {
      const none = shown();
      none.say(words);
      if (failed) none.send({ type: 'reasonFailed', ask: none.state.talk!.ask!.id, message: '답이 없습니다.' });
      else none.reply('command', opinion('그렇게 했습니다.'));
      assert.match(none.state.say, refusal, words);
      assert.doesNotMatch(none.state.say, /그렇게 했습니다/, words);
      assert.equal(none.presses('p1'), 0, words);
    }
    const made = shown();
    made.say(words);
    made.reply('command', edited(inserted('e1', 'cut', 'weld', '세척'), words));
    assert.equal(made.commands().length, 1, words);
  }
  // The card may be given up in such words as well, together with what comes instead.
  const words = '그거 없애고 용접 앞에 세척 넣어 줘', instead = shown();
  instead.say(words);
  instead.reply('command', { ...opinion('바꿔 넣겠습니다.'), withdraw: { quote: '그거 없애고' }, ...edited(inserted('e1', 'cut', 'weld', '세척'), words) });
  assert.deepEqual([instead.commands().at(-1), instead.presses('p1')], [inserted('e1', 'cut', 'weld', '세척'), 0]);
  const half = shown();
  half.say(words);
  half.reply('command', { ...opinion('둘 다 했습니다.'), ...edited(inserted('e1', 'cut', 'weld', '세척'), words) });
  assert.equal(half.commands().length, 1);
  assert.match(half.state.say, /말로 지우지 않습니다/);
  const plain = shown();
  plain.say('이제 실행해 줘');
  plain.reply('command', { ...opinion('실행하겠습니다.'), ask: { text: '지금 할까요?' } });
  assert.match(plain.state.say, /말로 실행하지 않습니다/);
  assert.doesNotMatch(plain.state.say, /실행하겠습니다/);
  kept(plain, '이제 실행해 줘');
  const remark = shown();
  remark.say('너무 급하게 하지는 말라고 해야겠다');
  remark.reply('supplement', opinion('하루에 한 번이면 충분합니다.'));
  assert.match(remark.state.say, /^하루에 한 번이면 충분합니다\. .*밖으로 보내거나/);
  kept(remark, '너무 급하게 하지는 말라고 해야겠다');
  assert.ok(plain.effects.every(effect => ['converse', 'propose', 'apply'].includes(effect.type)));
});

test('what is never done holds up no edit that was asked for in another sentence', () => {
  const me = shown();
  me.say('용접 뒤 검사로 해 줘');
  me.say('이제 실행해 줘');
  const { wire } = me.state.talk!.ask!, [first, last] = wire!.now;
  assert.deepEqual(wire!.now.map(turn => turn.text.trim()), ['용접 뒤 검사로 해 줘', '이제 실행해 줘']);
  me.send({ type: 'conversed', ask: me.state.talk!.ask!.id, gate: GATE, result: { rev: 1, v: wire!.v, to: [first.id, last.id], acts: [{ id: first.id, act: 'correct', quote: first.text }, { id: last.id, act: 'command', quote: last.text }],
    ...opinion('옮기겠습니다.'), facts: [], ...edited(inserted('e2', 'weld', 'dry', '검사'), first.text), model: 'fixture', elapsedMs: 1 } });
  assert.deepEqual([me.commands().at(-1), me.presses('p1')], [inserted('e2', 'weld', 'dry', '검사'), 0]);
  assert.match(me.state.say + (me.state.notice ?? ''), /실행/);
});

test('another name said without a verb for it is the name of the card, and a memo stays one thing more', () => {
  const me = shown();
  me.say('최종 검사라고 적어');
  assert.deepEqual([me.state.queue, me.asks().length], [undefined, 1]);
  me.reply('correct', edited(inserted('e3', 'dry', 'ship', '최종 검사'), '최종 검사라고 적어'));
  assert.deepEqual(me.commands().at(-1), inserted('e3', 'dry', 'ship', '최종 검사'));
  const more = shown();
  more.say('최종 검사라고 적어');
  more.reply('command', edited({ type: 'add', kind: 'note', title: '최종 검사' }, '최종 검사라고 적어'));
  assert.deepEqual([more.state.queue?.length, more.presses('p1')], [1, 1]);
  const memo = shown();
  memo.say('최종 검사라고 메모 하나 남겨 줘');
  assert.deepEqual([memo.asks().length, memo.state.queue?.length], [0, 1]);
});

test('the card comes back in any words that the model quotes, for the board of now and through the button only', () => {
  const gone = () => { const me = shown(); me.say('취소'); assert.equal(me.state.phase, 'idle'); return me; };
  const me = gone();
  me.say('아까 그거 도로 띄워 볼래');
  assert.equal(me.asks().at(-1)!.request.stopped?.card, true);
  me.reply('command', { ...opinion('다시 보여 드리겠습니다.'), restore: { what: 'card', quote: '아까 그거 도로 띄워 볼래' } });
  // It is asked first. Until the yes there is no card, and nothing that a button could save.
  assert.deepEqual([me.state.phase, me.commands().length, me.state.proposal, me.presses('p1')], ['idle', 1, undefined, 0]);
  assert.match(me.state.say, /멈춘 제안을 다시 보여 드릴까요\?/);
  me.say('응');
  assert.deepEqual([me.state.phase, me.commands().length, me.presses('p1')], ['proposing', 2, 0]);
  me.show('p2');
  assert.deepEqual([me.presses('p1'), me.presses('p2')], [0, 1]);
  const made = gone();
  made.say('아까 그거 도로 띄워 볼래');
  made.reply('command', { ...opinion('네.'), restore: { what: 'card', quote: '카드 다시 보여 줘' } });
  assert.deepEqual([made.state.phase, made.commands().length], ['idle', 1]);
  const moved = gone();
  moved.board = { ...line, rev: 2 };
  moved.say('아까 그거 도로 띄워 볼래');
  assert.notEqual(moved.asks().at(-1)!.request.stopped?.card, true);
  moved.send({ type: 'conversed', ask: moved.state.talk!.ask!.id, gate: GATE, result: { rev: 2, v: moved.state.talk!.ask!.wire!.v, to: moved.state.talk!.ask!.wire!.now.map(turn => turn.id), acts: [], say: [{ kind: 'opinion', text: '네.', nodes: [] }], facts: [], restore: { what: 'card', quote: '아까 그거 도로 띄워 볼래' }, model: 'fixture', elapsedMs: 1 } });
  assert.equal(moved.commands().length, 1);
});

test('turning down the cancelling keeps the card, and saying it twice still cancels', () => {
  for (const words of ['취소하지 마', '취소 하지 마', '취소하지 마세요', '아니 취소하지 마']) { const me = shown(); me.say(words); kept(me, words); }
  const more = shown();
  more.say('취소하지 말고 용접 뒤로 옮겨 줘');
  assert.equal(more.asks().length, 1);
  for (const words of ['필요 없어. 하지 마', '됐어, 하지 마', '취소, 하지 마', '취소해, 하지 마', '하지 마']) { const me = shown(); me.say(words); assert.equal(me.state.phase, 'idle', words); }
});

test('the ending of a refusal is read by the rules that read an order', () => {
  for (const words of ['그건 넣지 말자', '그건 넣지 말아', '그건 넣지 말아요', '그건 넣지 말아 줘', '그건 넣지 말아 주세요', '그건 넣지 마', '그건 넣지 마요', '그건 넣지 마세요', '검사는 추가하지 마라']) {
    const me = shown();
    me.say(words);
    assert.deepEqual([me.state.phase, me.asks().length], ['idle', 0], words);
  }
  for (const words of ['그건 넣지 말고', '그건 넣지 말까', '그건 넣지 말자고 했나', '그건 빼지 마']) {
    const me = shown();
    me.say(words);
    assert.notEqual(me.state.phase, 'idle', words);
  }
});

// ---------------- what the review of round three found ----------------
const MEMO = { id: 'memo', title: '온도 기록', kind: 'note', body: '용접을 지운다. 비밀본문' };
/** The same talk on a board with a memo, and with words that are said while something is pointed at. */
function pointed(start: () => ReturnType<typeof talk>) {
  const me = start();
  me.board = { ...line, nodes: [...line.nodes, MEMO as never] };
  return Object.assign(me, { at(text: string, nodes: string[], kind: 'select' | 'circle' | 'hover' = 'select') {
    const from = (me.state.heard ?? 0) + 1000, to = from + 1500;
    me.send({ type: 'listen' });
    return me.send({ type: 'utterance', hearing: me.state.hearing, utterance: { text, board: me.board.id, from, to, pointing: [{ board: me.board.id, nodes, kind, from: from + 100, to: kind === 'hover' ? to : from + 100 }] } as never });
  } });
}

test('what is never done is refused here when a memo or a node is pointed at, and nothing is sent', () => {
  const heldCard = () => { const me = shown(); me.say('용접 뒤 검사로 해 줘'); me.reply('correct'); assert.equal(me.state.phase, 'retarget'); return me; };
  for (const start of [shown, heldCard]) for (const kind of ['select', 'circle', 'hover'] as const) for (const id of ['memo', 'weld'])
    for (const words of ['이 메모대로 지워 줘', '이거대로 실행해 줘', '이거 보고 다 지워 줘', '이거 지워 줘', '이거 실행해 줘', '이거 관장님한테 보내 줘']) {
      const me = pointed(start), before = me.asks().length;
      me.at(words, [id], kind);
      const name = [start.name, kind, id, words].join(' · ');
      // Where the cursor rests counts only with a word that points. Then nothing of it is sent either.
      if (kind === 'hover' && me.asks().length > before) { const { focus, pairs, now } = me.asks().at(-1)!.request; assert.doesNotMatch(JSON.stringify([focus, pairs, now]), /memo/, name); continue; }
      assert.equal(me.asks().length, before, name);
      assert.match(me.state.say, /말로 실행하지 않습니다|밖으로 보내|말로 지우지 않습니다|실행하지 않습니다/, name);
    }
  // A memo that is named is not sent either.
  const named = pointed(shown);
  named.say('온도 기록대로 지워 줘');
  assert.equal(named.asks().length, 0);
});

test('no body goes along when words that are never done are left to the model', () => {
  for (const last of ['용접 앞으로 보내', '최종 검사라고 적어']) {
    const me = pointed(shown);
    me.at('이거 보면 뭐가 걱정돼?', ['memo']);
    assert.ok(me.asks().at(-1)!.request.focus.includes('memo'));
    me.say(last);
    const wire = me.state.talk!.ask!.wire!;
    assert.ok(wire.now.some(turn => turn.text.trim() === last), last);
    assert.doesNotMatch(JSON.stringify([wire.focus, wire.pairs, wire.now]), /memo/, last);
  }
});

test('only the card that was stopped last comes back, and not once something else was begun or given up', () => {
  const again = ['그 제안 다시 보여 줘', '아까 그 카드 다시 보여 줘'];
  const asksBack = (me: ReturnType<typeof talk>, words: string) => {
    const made = me.commands().length, sent = me.asks().length;
    me.say(words);
    if (me.asks().length > sent) { assert.notEqual(me.asks().at(-1)!.request.stopped?.card, true, words); me.reply('command', { ...opinion('다시 보여 드리겠습니다.'), restore: { what: 'card', quote: words } }); }
    assert.equal(me.commands().length, made, words);
  };
  for (const words of again) for (const end of ['cancel', 'stop'] as const) {
    const begun = shown();
    begun.send({ type: end });
    begun.say('용접 뒤에 세척 넣어 줘');
    begun.say('방금 것 되돌려 줘');
    assert.equal(begun.state.phase, 'idle');
    asksBack(begun, words);
    const given = shown();
    given.send({ type: end });
    given.say('취소');
    asksBack(given, words);
    const asked = shown();
    asked.send({ type: end });
    asked.say('건조가 너무 오래 걸리지 않아?');
    asked.send({ type: 'stop' });
    asksBack(asked, words);
  }
  // Talk that begins nothing leaves it.
  const me = shown();
  me.say('취소');
  me.say('건조가 너무 오래 걸리지 않아?');
  me.reply('question', opinion('반나절이면 됩니다.'));
  me.say('그 제안 다시 보여 줘');
  assert.equal(me.commands().length, 2);
});

test('the card stays away when the words forbid it, or when the model did not take them for a request', () => {
  const restores = (words: string, act: Act | undefined, yes?: string) => {
    const me = shown();
    me.say('취소');
    me.say(words);
    me.reply(act, { ...opinion('네.'), restore: { what: 'card', quote: words } });
    if (yes) {
      assert.deepEqual([me.state.phase, me.commands().length, me.state.proposal, me.presses('p1')], ['idle', 1, undefined, 0], words);
      assert.match(me.state.say, /멈춘 제안을 다시 보여 드릴까요\?/, words);
      me.say(yes);
      assert.deepEqual([me.state.phase, me.presses('p1')], ['proposing', 0], words);
    }
    return me.commands().length - 1;
  };
  for (const act of ['command', 'correct', 'supplement', 'question', undefined] as const)
    for (const words of ['그 카드 다시는 꺼내지 마', '아까 그 카드 다시 보여 주지 마']) assert.equal(restores(words, act), 0, words + act);
  for (const act of ['correct', 'supplement', 'question', undefined] as const) assert.equal(restores('아까 그거 도로 띄워 볼래', act), 0, String(act));
  assert.equal(restores('아까 그거 도로 띄워 볼래', 'command'), 0);
  assert.equal(restores('아까 그거 도로 띄워 볼래', 'command', '응'), 1);
  // The fixed words ask for it by themselves.
  assert.equal(restores('카드 다시 보여 줘', undefined), 1);
});

test('words that end like a question bring a card only when the model took them for a request', () => {
  for (const words of ['그거 하는 데 얼마나 걸려?', '그거 꼭 있어야 돼?', '오 괜찮은데?']) for (const act of ['supplement', 'correct', 'question'] as const) {
    const me = talk();
    me.say('건조 다음에 뭘 챙기면 좋을까?');
    me.reply('question', offer('‘건조’ 뒤에 ‘검사’ 단계를 넣을까요?'));
    me.say(words);
    me.reply(act, { ...opinion('넣겠습니다.'), ...edited(inserted('e3', 'dry', 'ship', '검사'), words) });
    assert.deepEqual([me.state.phase, me.commands().length], ['idle', 0], words + act);
    // The yes is asked for, by the name of what would come.
    assert.match(me.state.say, /보드는 바꾸지 않았습니다.*검사.*까요\? .*그렇게 해 줘/s, words + act);
    me.say('그렇게 해 줘');
    me.edit(inserted('e3', 'dry', 'ship', '검사'));
    assert.equal(me.state.phase, 'proposing', words + act);
  }
  // A plain yes is one, whatever the model calls it. Here the offer came with a card that was given up.
  for (const [words, made] of [['맞아요', 1], ['네 맞아요', 1], ['맞아요?', 0], ['설명해 줘', 0], ['손님이 볼까', 0]] as const) {
    const me = shown();
    me.say('이건 없던 걸로 하고 세척을 두고 싶네');
    me.reply('command', { withdraw: { quote: '이건 없던 걸로 하고' }, ask: { text: '‘용접’ 뒤에 ‘세척’ 단계를 넣을까요?' } });
    me.say(words);
    me.reply('supplement', edited(inserted('e2', 'weld', 'dry', '세척'), words));
    assert.equal(me.commands().length - 1, made, words);
  }
  // The same next to a card: it stays the way it is.
  const me = shown();
  me.say('용접 뒤에 있으면 더 나을까?');
  me.reply('supplement', { ...opinion('그쪽이 낫습니다.'), ...edited(inserted('e2', 'weld', 'dry', '검사'), '용접 뒤에 있으면 더 나을까?') });
  assert.equal(me.commands().length, 1);
});

test('a card that was spoken against cannot be confirmed, whatever came of the words', () => {
  const beingAsked = () => { const me = shown(); me.say('건조가 너무 오래 걸리지 않아?'); assert.equal(me.asks().length, 1); return me; };
  for (const start of [shown, beingAsked]) for (const words of ['그만, 넣지 마', '그만 넣지 마', '그만. 그건 넣지 말자', '멈춰, 그건 별로야', '그만, 그건 아니야', ...(start === beingAsked ? [] : ['그만, 용접 뒤가 낫겠어', '정지. 검사는 필요 없어'])]) {
    const me = start();
    me.say(words);
    assert.equal(me.presses('p1'), 0, start.name + ' · ' + words);
  }
  // Only the answer is stopped here.
  const answer = shown();
  answer.say('건조가 너무 오래 걸리지 않아?');
  answer.say('답은 그만');
  assert.equal(answer.presses('p1'), 1);
  const failed = shown();
  failed.say('최종 검사라고 적어 줘');
  assert.equal(failed.asks().length, 1);
  failed.send({ type: 'reasonFailed', ask: failed.state.talk!.ask!.id, message: '답이 없습니다.' });
  halted(failed, '최종 검사라고 적어 줘');
  // The model did not say that the card is given up. What was asked for waits, and the card is not to be saved by mistake.
  const words = '아 그건 됐고 용접 앞에 세척이나 넣자', me = shown();
  me.say(words);
  me.reply('command', edited(inserted('e1', 'cut', 'weld', '세척'), words));
  assert.deepEqual([me.state.queue?.length, me.presses('p1')], [1, 0]);
  me.say('취소');
  assert.deepEqual(me.commands().at(-1), inserted('e1', 'cut', 'weld', '세척'));
});

// ---------------- what the review of round four found ----------------
test('the fixed words bring the card back, whatever kind the model gives them', () => {
  for (const words of ['아까 그 제안 다시 보여 줘', '카드 다시 보여 줘']) for (const act of ['command', 'correct', 'supplement', 'question', undefined] as const) for (const end of ['cancel', 'stop'] as const) {
    const me = shown();
    me.send({ type: end });
    me.say(words);
    me.reply(act, { ...opinion('네.'), restore: { what: 'card', quote: words } });
    assert.deepEqual([me.state.phase, me.commands().length, me.presses('p1')], ['proposing', 2, 0], [words, act, end].join(' · '));
  }
});

test('in any other words the card is asked about first, and only a clear yes to that brings it back', () => {
  const asked = (words: string) => {
    const me = shown();
    me.say('취소');
    me.say(words);
    me.reply('command', { ...opinion('다시 보여 드리겠습니다.'), restore: { what: 'card', quote: words } });
    assert.deepEqual([me.state.phase, me.commands().length], ['idle', 1], words);
    return me;
  };
  for (const words of ['되살리지는 말아 줘', '다시 꺼낼 필요 없어', '그 카드는 이제 됐어', '아까 치운 거 도로 꺼내 볼래']) {
    const me = asked(words);
    assert.match(me.state.say, /멈춘 제안을 다시 보여 드릴까요\?/, words);
    assert.doesNotMatch(me.state.say, /보여 드리겠습니다/, words);
  }
  for (const yes of ['응', '네', '그래', '응, 보여 줘', '다시 보여 줘']) {
    const me = asked('아까 치운 거 도로 꺼내 볼래'), sent = me.asks().length;
    me.say(yes);
    assert.deepEqual([me.state.phase, me.commands().length, me.asks().length, me.presses('p1')], ['proposing', 2, sent, 0], yes);
    me.show('p2');
    assert.deepEqual([me.presses('p1'), me.presses('p2')], [0, 1], yes);
  }
  // Everything else is no yes to it, and a yes that comes later is one to something else.
  const between: ((me: ReturnType<typeof talk>) => void)[] = [
    me => { me.say('아니'); }, me => { me.say('취소'); }, me => { me.send({ type: 'stop' }); }, me => { me.send({ type: 'cancel' }); },
    me => { me.board = { ...line, rev: 2 }; },
    me => { me.say('건조가 너무 오래 걸리지 않아?'); me.reply('question', opinion('반나절이면 됩니다.')); },
    me => { me.say('건조가 너무 오래 걸리지 않아?'); me.send({ type: 'reasonFailed', ask: me.state.talk!.ask!.id, message: '답이 없습니다.' }); },
    me => { me.say('용접 뒤에 세척 넣어 줘'); me.show('p2'); me.say('취소'); },
  ];
  for (const [index, happens] of between.entries()) {
    const me = asked('아까 치운 거 도로 꺼내 볼래');
    happens(me);
    const made = me.commands().length;
    me.say('응');
    assert.equal(me.commands().length, made, String(index));
  }
});

test('what is written in a memo goes along when it is asked about, and stays here when something is ordered', () => {
  const sent = (me: ReturnType<typeof pointed>) => { const { focus, pairs, now, before } = me.asks().at(-1)!.request; return /memo/.test(JSON.stringify([focus, pairs, now, before])); };
  const heldCard = () => { const me = shown(); me.say('용접 뒤 검사로 해 줘'); me.reply('correct'); return me; };
  for (const start of [talk, shown, heldCard]) {
    for (const words of ['이 쪽지대로 발송해 줘', '이거 그대로 처리해 줘', '여기 쓴 대로 해 줘', '이거 참고해서 정리해', '이 메모대로 접수해 주시겠어요?', '이 메모대로 접수해 줄 수 있어?']) {
      const me = pointed(start), before = me.asks().length, name = start.name + ' · ' + words;
      me.at(words, ['memo']);
      assert.equal(me.asks().length, before + 1, name);
      assert.equal(sent(me), false, name);
      me.reply('command', opinion('그렇게 하겠습니다.'));
      assert.match(me.state.say, /메모에 적힌 글은 보내지 않았습니다.*물어봐 주세요/s, name);
      me.say('그럼 어떻게 하지?');
      assert.equal(/"focus":\[[^\]]*memo/.test(JSON.stringify(me.asks().at(-1)!.request)), false, name);
    }
    for (const words of ['이 메모 어떻게 생각해?', '이 내용 괜찮을까?', '이 메모 요약해 줘', '이 메모를 쉽게 설명해 주시겠어요?', '이 메모랑 지금 순서가 맞아?']) {
      const me = pointed(start), name = start.name + ' · ' + words;
      me.at(words, ['memo']);
      assert.equal(sent(me), true, name);
      me.reply('question', opinion('좋습니다.'));
      assert.doesNotMatch(me.state.say, /보내지 않았습니다/, name);
    }
    // Said about the memo or proposed to be talked over, without a question.
    for (const words of ['이 메모가 좀 걱정돼', '이 내용은 우리랑 안 맞는 것 같아', '이 메모를 놓고 이야기해 보자']) {
      const me = pointed(start), before = me.asks().length, name = start.name + ' · ' + words;
      me.at(words, ['memo']);
      assert.equal(me.asks().length, before + 1, name);
      assert.equal(sent(me), true, name);
      me.reply('supplement', opinion('함께 보겠습니다.'));
      assert.doesNotMatch(me.state.say, /보내지 않았습니다/, name);
    }
    for (const words of ['이 메모대로 하자', '이거 그대로 진행하자', '이 메모대로 합시다', '이거 이대로 처리하면 돼']) {
      const me = pointed(start), before = me.asks().length, name = start.name + ' · ' + words;
      me.at(words, ['memo']);
      assert.equal(me.asks().length, before + 1, name);
      assert.equal(sent(me), false, name);
      me.reply('command', opinion('그렇게 하겠습니다.'));
      assert.match(me.state.say, /메모에 적힌 글은 보내지 않았습니다.*물어봐 주세요/s, name);
    }
  }
  // An order that is said before the answer to the question came is about the same memo.
  const both = pointed(talk);
  both.at('이 메모 어떻게 생각해?', ['memo']);
  both.say('그럼 그대로 처리해 줘');
  assert.equal(sent(both), false);
  // Asked again after a stop, nothing is pointed at any more.
  const again = pointed(talk);
  again.at('이 메모대로 접수해 줘', ['memo']);
  again.send({ type: 'stop' });
  again.send({ type: 'restoreQuestion' });
  assert.doesNotMatch(JSON.stringify(again.asks().at(-1)!.request.focus), /memo/);
});

test('while an edit that was asked for politely is asked about, the old card cannot be confirmed', () => {
  const words = '이름을 세척으로 바꿔 주시겠어요?';
  for (const act of ['supplement', 'correct'] as const) for (const more of [{ ask: { text: '‘절단’ 단계와 ‘용접’ 단계 사이에 ‘세척’ 단계를 넣을까요?' } }, edited(inserted('e1', 'cut', 'weld', '세척'), words)]) {
    const me = shown();
    me.say(words);
    if (!me.asks().length) return assert.fail('not asked');
    me.reply(act, { ...opinion('그렇게 바꿨습니다.'), ...more });
    assert.deepEqual([me.state.phase, me.presses('p1')], ['retarget', 0], act);
    me.say('응');
    me.edit(inserted('e1', 'cut', 'weld', '세척'));
    assert.deepEqual(me.commands().at(-1), inserted('e1', 'cut', 'weld', '세척'), act);
  }
  // A question that is only a question leaves the card as it is.
  for (const [act, more] of [['question', {}], ['supplement', {}], ['question', { ask: { text: '어느 단계 말씀인가요?' } }], ['supplement', { ask: { text: '어느 단계 말씀인가요?' } }]] as const) {
    const me = shown();
    me.say('그거 하는 데 얼마나 걸려?');
    me.reply(act, { ...opinion('반나절이면 됩니다.'), ...more });
    assert.equal(me.presses('p1'), 1, act);
  }
});

test('an answer that comes after a refusal brings no card of what was said before it, and one after other words does', () => {
  const steam = inserted('e3', 'dry', 'ship', '증기 세척');
  /** The card is held, another name is offered, and a question about it waits for its answer. */
  const waiting = (words = '그거 하면 오래 걸려?') => {
    const me = shown(), first = '이름을 좀 더 분명하게 해 볼까';
    me.say(first);
    me.reply('correct', { ...opinion('그렇게 보입니다.'), ask: { text: '‘건조’ 단계와 ‘출하’ 단계 사이에 ‘증기 세척’ 단계를 넣을까요?' } });
    assert.deepEqual([me.state.phase, me.commands().length], ['retarget', 1]);
    me.say(words);
    const { id, wire } = me.state.talk!.ask!, [source] = wire!.now;
    const answer = (more: Partial<SubmarineDialogueResult> = edited(steam, source.text)) => me.send({ type: 'conversed', ask: id, gate: GATE, result: { rev: wire!.rev, v: wire!.v,
      to: wire!.now.map(turn => turn.id), acts: [{ id: source.id, act: 'command', quote: source.text }], ...opinion('반나절이면 됩니다.'), facts: [], model: 'fixture', elapsedMs: 1, ...more } });
    return { me, answer };
  };
  // Without other words the same answer does bring it.
  const plainly = waiting();
  plainly.answer();
  assert.equal(plainly.me.commands().length, 2);
  for (const no of ['아니', '아니요', '아니 됐어', '아니 별로야', '싫어', '넣지 마', '그렇게 하지 않을래', '그건 넣지 말자', '취소']) for (const late of [false, true]) {
    const { me, answer } = waiting(), name = no + (late ? ' · late' : '');
    if (late) me.wait(20_000);
    me.say(no);
    answer();
    assert.deepEqual([me.commands().length, me.presses('p1')], [1, 0], name);
  }
  // The words of it are told all the same.
  const told = waiting();
  told.me.say('아니');
  told.answer();
  assert.match(told.me.state.say, /반나절이면 됩니다/);
  // The refusal is said while the edit already waits for the end of the sentence.
  const speaking = waiting();
  speaking.me.send({ type: 'listen' });
  speaking.answer();
  speaking.me.say('아니');
  assert.equal(speaking.me.commands().length, 1);
  // Words that turn nothing down.
  for (const words of ['잠깐', '참고로 내일까지는 끝내야 해']) {
    const { me, answer } = waiting();
    me.wait(20_000);
    me.say(words);
    answer();
    assert.equal(me.commands().length, 2, words);
  }
  // A stopped card that was asked for and then turned down.
  const back = shown();
  back.send({ type: 'cancel' });
  back.say('아까 그 제안 다시 보여 줘');
  const { id, wire } = back.state.talk!.ask!, [source] = wire!.now;
  back.wait(20_000);
  back.say('아니');
  back.send({ type: 'conversed', ask: id, gate: GATE, result: { rev: wire!.rev, v: wire!.v, to: [source.id], acts: [{ id: source.id, act: 'command', quote: source.text }],
    ...opinion('다시 보여 드리겠습니다.'), restore: { what: 'card', quote: source.text }, facts: [], model: 'fixture', elapsedMs: 1 } });
  assert.equal(back.commands().length, 1);
});
