import assert from 'node:assert/strict';
import test from 'node:test';
import { planEdit, type AgentCommand, type AgentEdit, type AgentProposal, type FlowDoc, type Op, type SubmarineContextResult } from '@aflow/core';
import { aimAt, idle, step, type BoardView, type Effect, type Pointing, type Turn, type TurnEvent } from './submarineTurn.ts';

/** What Submarine knows of the lines: questions about them, and where a new step goes. The boards are those of graph/Checks.md. All of it is made up. */
const node = (id: string, title: string, kind = 'draft') => ({ id, title, kind });
const line = (id: string, source: string, target: string, label = '') => ({ id, source, target, label });
const orders: BoardView = { id: 'graph', nodes: [node('in', '주문 접수'), node('pay', '결제 확인'), node('make', '제작'), node('pack', '포장'), node('qc', '품질 검사'), node('pick', '픽업 안내'), node('rv1', '검토'), node('rv2', '검토'), node('blank', '')],
  edges: [line('e1', 'in', 'pay'), line('e2', 'pay', 'make'), line('e3', 'make', 'pack'), line('e4', 'make', 'qc'), line('e5', 'pack', 'pick'), line('e6', 'qc', 'pick'), line('e7', 'qc', 'rv1')] };
const forked: BoardView = { id: 'fork', nodes: [node('in', '주문 접수'), node('dec', '재고 있음?', 'decision'), node('yes', '제작'), node('no', '품절 안내')], edges: [line('be0', 'in', 'dec'), line('be1', 'dec', 'yes', '예'), line('be2', 'dec', 'no', '아니오')] };
const twice: BoardView = { id: 'par', nodes: [node('a', '접수'), node('b', '확인')], edges: [line('pe1', 'a', 'b'), line('pe2', 'a', 'b')] };
const long: BoardView = { id: 'long', nodes: Array.from({ length: 70 }, (_, i) => node('m' + (i + 1), '단계 ' + String(i + 1).padStart(2, '0'))), edges: Array.from({ length: 69 }, (_, i) => line('me' + (i + 1), 'm' + (i + 1), 'm' + (i + 2))) };
type Proposed = NonNullable<SubmarineContextResult['command']>;
const insert = (edge: string, source: string, target: string, title: string): Proposed => ({ type: 'insert', edge, source, target, kind: 'draft', title });
const after = (id: string, title: string): Proposed => ({ type: 'add', kind: 'draft', title, after: id });

/** Someone who talks about a board that is really edited: the ops of the plan are what gets saved. */
function talk(given: BoardView, luna = false) {
  let state: Turn = idle, clock = 0, cards = 0;
  const effects: Effect[] = [], me = {
    board: { rev: 5, ...given } as BoardView,
    /** The open board learns of a save a moment later. */
    late: false,
    get state() { return state; }, effects,
    send(event: TurnEvent) { const next = step(state, event, me.board); state = next.state; effects.push(...next.effects); return next.effects; },
    /** Every place is given in milliseconds before the sentence begins. A chosen node stays chosen until now. */
    say(text: string, pointing: (Pick<Pointing, 'kind' | 'nodes'> & { ago: number; lasts?: number })[] = [], gap = 3000) {
      const from = clock += gap, to = clock += 1000;
      return me.send({ type: 'utterance', utterance: { text, board: me.board.id, from, to, pointing: pointing.map(({ kind, nodes, ago, lasts }) => ({ kind, nodes, board: me.board.id, from: from - ago, to: kind === 'select' ? to : from - ago + (lasts ?? 600) })) } });
    },
    commands: () => effects.flatMap(effect => effect.type === 'propose' ? [effect.command] : []),
    asked: () => effects.filter(effect => effect.type === 'reason').length,
    get options() { return state.options.map(option => option.id); },
    /** Shows the card the server would make, and saves it with the button. */
    show() {
      const command = me.commands().at(-1)!, id = 'x' + ++cards;
      const doc = { flow: { id: me.board.id, mode: 'concept', layout: 'LR' }, nodes: me.board.nodes.map((item, i) => ({ x: i * 300, y: 0, body: '', order: i, parent: null, pinned: false, ...item })), edges: me.board.edges } as unknown as FlowDoc;
      const plan = command.type === 'undo' || command.type === 'redo' ? { ops: [] as Op[], summary: command.type, targets: { nodes: [], edges: [] } } : planEdit(doc, command as AgentEdit, { node: id, edge: 'n' + cards });
      me.send({ type: 'proposed', epoch: state.epoch, proposal: { proposal_id: 'p' + cards, digest: 'd', tier: 'T2', reasons: [], warnings: [], base_rev: 5, ...plan } satisfies AgentProposal });
      assert.equal(state.phase, 'preview');
      return { id, plan };
    },
    save() {
      const { id, plan } = me.show(), rev = me.board.rev! + 1, proposal = state.proposal!;
      me.send({ type: 'confirm', proposalId: proposal.proposal_id });
      const receipt = { receipt_id: proposal.proposal_id, flow_id: me.board.id, rev, type: 'add' as const, summary: plan.summary, targets: plan.targets, applied_at: '' };
      const next: BoardView = { ...me.board, rev, nodes: [...me.board.nodes], edges: me.board.edges!.map(edge => ({ ...edge })) };
      for (const op of plan.ops) {
        if (op.op === 'node.add') next.nodes.push(node(op.node.id, op.node.title!));
        if (op.op === 'edge.add') next.edges!.push(line(op.edge.id, op.edge.source, op.edge.target));
        if (op.op === 'edge.update') Object.assign(next.edges!.find(edge => edge.id === op.id)!, op.set);
      }
      if (me.late) { me.send({ type: 'applied', epoch: state.epoch, receipt }); return { id, settle: () => { me.board = next; } }; }
      me.board = next;
      me.send({ type: 'applied', epoch: state.epoch, receipt });
      return { id, settle: () => {} };
    },
    lines: () => me.board.edges!.map(edge => edge.id + ':' + edge.source + '>' + edge.target),
    reply(more: Partial<SubmarineContextResult>) { return me.send({ type: 'reasoned', ask: state.asks!, result: { kind: 'answer', text: '답', focus: [], model: 'gpt-6-luna', elapsedMs: 900, ...more } }); },
  };
  if (luna) me.send({ type: 'luna', on: true });
  return me;
}
const kinds = (effects: Effect[]) => effects.map(effect => effect.type);
const over = (id: string, ago = 500) => ({ kind: 'hover' as const, nodes: [id], ago });
const chosen = (id: string, ago: number) => ({ kind: 'select' as const, nodes: [id], ago });
const ring = (...nodes: string[]) => ({ kind: 'circle' as const, nodes, ago: 500 });

test('"A와 B 사이에 X" goes into the one line that joins them, whichever is named first', () => {
  for (const luna of [false, true]) for (const text of ['주문 접수와 결제 확인 사이에 쿠폰 확인을 넣어 줘', '결제 확인이랑 주문 접수 사이에 쿠폰 확인 추가해 줘', '주문 접수와 결제 확인 중간에 쿠폰 확인 넣어 줘', '주문 접수랑 결제 확인 사이 쿠폰 확인 끼워줘', '주문 접수에서 결제 확인으로 가는 사이에 쿠폰 확인 끼워 넣어 줘', '쿠폰 확인을 주문 접수와 결제 확인 사이에 넣어 줘']) {
    const me = talk(orders, luna);
    assert.deepEqual(kinds(me.say(text)), ['propose'], text);
    assert.deepEqual([me.commands(), aimAt(me.state)], [[insert('e1', 'in', 'pay', '쿠폰 확인')], ['in', 'pay']], text);
  }
  const me = talk(orders);
  me.say('주문 접수와 결제 확인 사이에 쿠폰 확인을 넣어 줘');
  me.save();
  assert.deepEqual(me.lines(), ['e1:in>x1', 'e2:pay>make', 'e3:make>pack', 'e4:make>qc', 'e5:pack>pick', 'e6:qc>pick', 'e7:qc>rv1', 'n1:x1>pay']);
  // The word that joins the names may be inside one of them.
  const named = talk({ id: 'n', nodes: [node('a', '결과 확인'), node('b', '회의와 보고'), node('c', '포장')], edges: [line('l1', 'a', 'b'), line('l2', 'b', 'c')] });
  named.say('결과 확인과 회의와 보고 사이에 배송 넣어 줘');
  named.say('취소');
  named.say('회의와 보고랑 포장 사이에 배송 넣어 줘');
  assert.deepEqual(named.commands(), [insert('l1', 'a', 'b', '배송'), insert('l2', 'b', 'c', '배송')]);
});

test('what cannot go between two nodes is asked about, and no line is made up', () => {
  const me = talk(orders);
  me.say('주문 접수와 제작 사이에 쿠폰 확인 넣어 줘');
  assert.deepEqual([me.commands(), me.state.phase, me.options], [[], 'asking', ['e1', 'e2']]);
  me.send({ type: 'choose', id: 'e2' });
  assert.deepEqual(me.commands(), [insert('e2', 'pay', 'make', '쿠폰 확인')]);
  const apart = talk(orders);
  apart.say('포장과 품질 검사 사이에 검수 넣어 줘');
  assert.deepEqual([apart.commands(), apart.options], [[], []]);
  assert.match(apart.state.say, /이어져 있지 않/);
  apart.say('포장이랑 픽업 안내');
  assert.deepEqual(apart.commands(), [insert('e5', 'pack', 'pick', '검수')], 'the name is kept');
  const both = talk(twice);
  both.say('접수와 확인 사이에 서명 넣어 줘');
  assert.deepEqual([both.commands(), both.options], [[], ['pe1', 'pe2']]);
  assert.equal(new Set(both.state.options.map(option => option.title)).size, 2, 'told apart');
  both.say('두 번째');
  assert.deepEqual(both.commands(), [insert('pe2', 'a', 'b', '서명')]);
  // One of two nodes with the same name is joined to the other end.
  const twins = talk(orders);
  twins.say('품질 검사와 검토 사이에 재검 넣어 줘');
  assert.deepEqual(twins.commands(), [insert('e7', 'qc', 'rv1', '재검')]);
  const neither = talk(orders);
  neither.say('검토와 픽업 안내 사이에 서명 넣어 줘');
  assert.deepEqual([neither.commands(), neither.state.phase], [[], 'asking']);
  // Lines the server does not let anything into.
  const group: BoardView = { id: 'g', nodes: [node('a', '접수'), { ...node('b', '확인'), group: 'box' }, node('box', '묶음', 'group')], edges: [line('l1', 'a', 'b')] };
  for (const text of ['접수와 확인 사이에 서명 넣어 줘', '접수 다음에 서명 넣어 줘']) {
    const blocked = talk(group);
    blocked.say(text);
    assert.deepEqual([blocked.commands(), blocked.state.phase], [[], 'asking'], text);
    assert.match(blocked.state.say, /그룹/, text);
  }
});

test('"A 다음에 X": into the only line, on at the end, and asked when there are several', () => {
  for (const luna of [false, true]) {
    const me = talk(orders, luna);
    me.say('결제 확인 다음에 영수증 발행 추가해 줘');
    assert.deepEqual([me.commands(), aimAt(me.state)], [[insert('e2', 'pay', 'make', '영수증 발행')], ['pay', 'make']]);
    me.save();
    assert.deepEqual(me.board.edges!.filter(edge => edge.source === 'pay').map(edge => edge.target), ['x1']);
    for (const text of ['픽업 안내 다음에 후기 요청 추가해 줘', '픽업 안내에 후기 요청 이어 붙여 줘', '픽업 안내 뒤에 후기 요청 이어 줘']) {
      const end = talk(orders, luna);
      end.say(text);
      assert.deepEqual(end.commands(), [after('pick', '후기 요청')], text);
    }
    for (const [answer, command] of [['포장 쪽', insert('e3', 'make', 'pack', '냉각')], ['두 번째', insert('e4', 'make', 'qc', '냉각')], ['품질 검사 앞으로', insert('e4', 'make', 'qc', '냉각')], ['새 갈래로', after('make', '냉각')], ['따로 해 줘', after('make', '냉각')]] as [string, AgentCommand][]) {
      const fork = talk(orders, luna);
      assert.deepEqual(fork.say('제작 다음에 냉각 추가해 줘'), [], 'nothing until it is clear');
      assert.deepEqual([fork.state.phase, fork.options], ['asking', ['e3', 'e4', 'branch']]);
      assert.deepEqual(fork.say('응'), luna ? fork.effects.slice(-1) : [], 'a yes chooses none of three');
      assert.deepEqual(fork.commands(), []);
      const plain = talk(orders, luna);
      plain.say('제작 다음에 냉각 추가해 줘');
      plain.say(answer);
      assert.deepEqual(plain.commands(), [command], answer);
    }
  }
  const ends = talk(orders);
  ends.say('맨 끝에 후기 요청 이어 붙여 줘');
  assert.deepEqual([ends.commands(), ends.options], [[], ['pick', 'rv1']], 'nodes without a line are no end');
  ends.send({ type: 'choose', id: 'pick' });
  assert.deepEqual(ends.commands(), [after('pick', '후기 요청')]);
  for (const text of ['맨 끝에 후기 요청 이어 붙여 줘', '맨 끝 단계 다음에 후기 요청 추가해 줘', '마지막 단계 뒤에 후기 요청 추가해 줘']) {
    const me = talk(long);
    me.say(text);
    assert.deepEqual(me.commands(), [after('m70', '후기 요청')], text);
  }
  // A line out of a decision needs a condition, so a branch of its own is not offered.
  const fork = talk(forked);
  fork.say('재고 있음? 다음에 재고 차감 추가해 줘');
  assert.deepEqual([fork.commands(), fork.options], [[], ['be1', 'be2']]);
});

test('"별도 갈래로" leaves the lines that are there, and can be said afterwards', () => {
  for (const text of ['결제 확인 다음에 별도 갈래로 환불 안내 추가해 줘', '결제 확인에서 별도 갈래로 환불 안내 추가해 줘', '결제 확인 뒤에 새 가지로 환불 안내 넣어 줘', '결제 확인 뒤에 따로 환불 안내 추가해 줘', '별도 갈래로 결제 확인 뒤에 환불 안내 추가해 줘']) {
    const me = talk(orders);
    me.say(text);
    assert.deepEqual(me.commands(), [after('pay', '환불 안내')], text);
    me.save();
    assert.deepEqual(me.lines().slice(0, 7), talk(orders).lines(), text);
  }
  const me = talk(orders);
  me.say('결제 확인 다음에 환불 안내 추가해 줘');
  me.show();
  assert.deepEqual(kinds(me.say('아니 별도 갈래로')), ['withdraw', 'propose']);
  me.show();
  me.say('아니 사이에 넣어 줘');
  assert.deepEqual(me.commands(), [insert('e2', 'pay', 'make', '환불 안내'), after('pay', '환불 안내'), insert('e2', 'pay', 'make', '환불 안내')]);
  // A number of kinds is no branch, and neither is a name.
  for (const title of ['두 가지 맛 선택', '새 경로 안내', '중간 점검', '가지 손질']) {
    const plain = talk(orders);
    plain.say('픽업 안내 뒤에 ' + title + ' 추가해 줘');
    assert.deepEqual(plain.commands(), [after('pick', title)]);
  }
});

test('"A 앞에 X" goes into the line that comes in', () => {
  const me = talk(orders);
  me.say('결제 확인 앞에 쿠폰 확인 넣어 줘');
  assert.deepEqual(me.commands(), [insert('e1', 'in', 'pay', '쿠폰 확인')]);
  const two = talk(orders);
  two.say('픽업 안내 앞에 검수 넣어 줘');
  assert.deepEqual([two.commands(), two.options], [[], ['e5', 'e6']]);
  const first = talk(orders);
  first.say('주문 접수 앞에 예약 넣어 줘');
  assert.deepEqual([first.commands(), first.options], [[], []]);
  assert.match(first.state.say, /앞에 이어진 노드가 없/);
});

test('"여기" and "이 둘 사이": what is pointed at, and a chosen node stays meant for as long as it is chosen', () => {
  const run = (text: string, pointing: Parameters<ReturnType<typeof talk>['say']>[1], on = orders) => { const me = talk(on); me.say(text, pointing); return me; };
  const paid = insert('e2', 'pay', 'make', '영수증 발행'), coupon = insert('e1', 'in', 'pay', '쿠폰 확인');
  assert.deepEqual(run('여기 다음에 영수증 발행 넣어 줘', [over('pay')]).commands(), [paid]);
  for (const ago of [5000, 30_000]) assert.deepEqual(run('여기 다음에 영수증 발행 넣어 줘', [chosen('pay', ago)]).commands(), [paid], 'chosen ' + ago);
  // Newer and clear beats what was chosen long ago. A wand that has only come to rest does not.
  assert.deepEqual(run('여기 다음에 영수증 발행 넣어 줘', [chosen('pick', 30_000), ring('pay')]).commands(), [paid]);
  const both = talk(orders);
  both.say('어디까지 했지', [], 60_000);
  both.say('여기 다음에 영수증 발행 넣어 줘', [chosen('pick', 30_000), over('pay')], 20_000);
  assert.deepEqual(both.commands(), [paid]);
  const rested = talk(orders);
  rested.say('어디까지 했지', [], 60_000);
  rested.say('여기 다음에 영수증 발행 넣어 줘', [chosen('pay', 40_000), { ...over('pick', 15_000), lasts: 16_000 }], 20_000);
  assert.deepEqual(rested.commands(), [paid]);
  assert.deepEqual(run('이 둘 사이에 쿠폰 확인 넣어 줘', [over('in', 1800), over('pay', 700)]).commands(), [coupon]);
  assert.deepEqual(run('이 둘 사이에 쿠폰 확인 넣어 줘', [ring('pay', 'in')]).commands(), [coupon]);
  assert.deepEqual(run('여기랑 여기 사이에 쿠폰 확인 넣어 줘', [over('pay', 1800), over('in', 700)]).commands(), [coupon]);
  assert.deepEqual(run('이 둘 사이에 검수 넣어 줘', [over('pack', 1800), over('qc', 700)]).commands(), []);
  const one = run('이 사이에 쿠폰 확인 넣어 줘', [over('pay')]);
  assert.deepEqual([one.commands(), one.options], [[], ['e1', 'e2']]);
  one.say('주문 접수');
  assert.deepEqual(one.commands(), [coupon]);
  assert.deepEqual(run('여기 다음에 후기 요청 넣어 줘', [over('pick', 8000)]).commands(), [], 'passed over long ago');
  // Circled while nothing was being said.
  const quiet = talk(orders);
  quiet.send({ type: 'circle', nodes: ['in', 'pay'] });
  quiet.say('그 사이에 쿠폰 확인 넣어 줘', [], 9000);
  assert.deepEqual(quiet.commands(), [coupon]);
});

test('a talk goes on from what was just added, answered and shown', () => {
  const me = talk(orders);
  me.say('픽업 안내 다음에 후기 요청 추가해 줘');
  const { id: review } = me.save();
  me.say('그 다음에 문자 발송 추가해 줘');
  assert.deepEqual(me.commands().at(-1), after(review, '문자 발송'));
  me.show();
  // Moves the card, and the old one is gone.
  const old = me.state.proposal!.proposal_id;
  assert.deepEqual(kinds(me.say('아니 직전 단계 앞에 넣어 줘')), ['withdraw', 'propose']);
  assert.deepEqual([me.commands().at(-1), me.send({ type: 'confirm', proposalId: old })], [insert('n1', 'pick', review, '문자 발송'), []]);
  const { id: message } = me.save();
  assert.deepEqual(me.lines().slice(7), ['n1:pick>' + message, 'n3:' + message + '>' + review]);
  me.say('방금 넣은 거 이름을 알림 문자로 바꿔');
  assert.deepEqual(me.commands().at(-1), { type: 'rename', id: message, title: '알림 문자' });
  me.say('취소');
  me.say('방금 추가한 것 다음에 쿠폰 추가해 줘');
  assert.deepEqual(me.commands().at(-1), insert('n3', message, review, '쿠폰'));
  me.say('취소');
  // It was taken away: which one is meant is asked.
  me.board = { ...me.board, rev: 9, nodes: me.board.nodes.filter(item => item.id !== message), edges: [...orders.edges!, line('n1', 'pick', review)] };
  const before = me.commands().length;
  me.say('방금 넣은 거 다음에 쿠폰 추가해 줘');
  assert.deepEqual([me.commands().length, me.state.phase, me.options], [before, 'asking', [review]]);
});

test('right after a save the lines are those of the new board, also before it has been read again', () => {
  const me = talk(orders);
  me.late = true;
  me.say('결제 확인 다음에 영수증 발행 추가해 줘');
  const { id, settle } = me.save();
  me.say('영수증 발행 다음 단계가 뭐야?');
  assert.match(me.state.say, /제작/);
  me.say('방금 것 다음은 뭐야?');
  assert.match(me.state.say, /^‘영수증 발행’ 다음에는 ‘제작’이/, 'not what follows the answer before');
  me.say('방금 추가한 것 다음에 서류 확인 추가해 줘');
  assert.deepEqual(me.commands().at(-1), insert('n1', id, 'make', '서류 확인'));
  settle();
  me.say('취소');
  me.say('결제 확인 다음은?');
  assert.match(me.state.say, /영수증 발행/);
  // The board is newer than the save: the user took the step away.
  me.board = { ...orders, rev: 7 };
  me.say('결제 확인 다음은?');
  assert.match(me.state.say, /제작/);
  // What waits behind a card is worked out on the board as it is then.
  const chain = talk(orders);
  chain.late = true;
  chain.say('결제 확인 다음에 영수증 발행 추가해 줘');
  chain.show();
  chain.say('그 다음에 서류 확인 추가해 줘');
  chain.state.proposal!.ops.length;
  const card = chain.state.proposal!;
  chain.send({ type: 'confirm', proposalId: card.proposal_id });
  chain.send({ type: 'applied', epoch: chain.state.epoch, receipt: { receipt_id: card.proposal_id, flow_id: 'graph', rev: 6, type: 'insert', summary: '', targets: card.targets, applied_at: '' } });
  assert.deepEqual(chain.commands().at(-1), insert('n1', 'x1', 'make', '서류 확인'));
});

test('without a name it is asked, and the place is kept', () => {
  for (const [text, command] of [['결제 확인 다음에 하나 추가해 줘', insert('e2', 'pay', 'make', '영수증 발행')], ['주문 접수와 결제 확인 사이에 넣어 줘', insert('e1', 'in', 'pay', '영수증 발행')], ['주문 접수와 결제 확인 사이에 노드 하나 끼워 줘', insert('e1', 'in', 'pay', '영수증 발행')], ['결제 확인 앞에 하나 넣어 줘', insert('e1', 'in', 'pay', '영수증 발행')]] as [string, AgentCommand][]) {
    const me = talk(orders);
    assert.deepEqual([me.say(text), me.state.phase], [[], 'asking'], text);
    assert.match(me.state.say, /이름/, text);
    me.say('이름은 나중에 정할게');
    assert.deepEqual([me.commands(), me.state.phase], [[], 'asking'], text);
    me.say('영수증 발행');
    assert.deepEqual(me.commands(), [command], text);
  }
  const pair = talk(orders);
  pair.say('사이에 하나 끼워줘', [ring('in', 'pay')]);
  pair.say('영수증 발행');
  assert.deepEqual(pair.commands(), [insert('e1', 'in', 'pay', '영수증 발행')]);
  const blank = talk(orders);
  blank.say('이름 없는 노드 다음에 확인 추가해 줘');
  assert.deepEqual([blank.commands(), blank.options], [[], ['blank']]);
  // With the model it goes there, with the nodes it is about.
  const luna = talk(orders, true);
  luna.say('사이에 하나 끼워줘', [ring('in', 'pay')]);
  const asked = luna.effects.find(effect => effect.type === 'reason')!;
  assert.deepEqual([luna.commands(), [...asked.request.focus].sort()], [[], ['in', 'pay']]);
});

test('short questions about the lines are answered from the whole board at once, with the model or without', () => {
  const answers: [string, RegExp, string[]][] = [
    ['결제 확인 다음은 뭐야?', /제작/, ['make']], ['제작 다음 단계가 뭐야?', /포장.*품질 검사/, ['pack', 'qc']], ['픽업 안내 이전은?', /포장.*품질 검사/, ['pack', 'qc']], ['픽업 안내 다음엔 뭐가 있어', /이어진 노드가 없/, ['pick']],
    ['제작은 뭐랑 연결돼 있어?', /결제 확인.*포장.*품질 검사/, ['make', 'pay', 'pack', 'qc']], ['제작은 어디랑 이어져 있어', /결제 확인.*포장.*품질 검사/, ['make', 'pay', 'pack', 'qc']],
    ['주문 접수와 제작 사이에 뭐가 있어?', /결제 확인/, ['in', 'pay', 'make']], ['결제 확인이랑 제작 사이 뭐야', /사이에 다른 노드는 없/, ['pay', 'make']], ['포장이랑 품질 검사 사이에 뭐 있어', /이어져 있지 않/, ['pack', 'qc']],
  ];
  for (const luna of [false, true]) {
    for (const [text, words, nodes] of answers) {
      const me = talk(orders, luna);
      assert.deepEqual(me.say(text), [], text);
      assert.match(me.state.say, words, text);
      assert.deepEqual([me.state.phase, aimAt(me.state)], ['idle', nodes], text);
    }
    const far = talk(long, luna);
    for (const [text, words] of [['단계 65 다음에 뭐가 있어?', /단계 66/], ['처음이랑 끝이 뭐야?', /단계 01.*단계 70/], ['전체가 몇 단계야?', /70/], ['단계 01이랑 단계 70 사이에 뭐가 있어', /68개/]] as [string, RegExp][]) {
      assert.deepEqual(far.say(text), [], text);
      assert.match(far.state.say, words, text);
    }
    // One question after another.
    const me = talk(orders, luna);
    me.say('이 다음은 뭐야', [over('in')]);
    assert.match(me.state.say, /결제 확인/);
    me.say('그 다음은?');
    assert.match(me.state.say, /제작/);
    me.say('그 다음은?');
    assert.match(me.state.say, /포장.*품질 검사/);
    me.say('그 다음은?');
    assert.match(me.state.say, /포장.*픽업 안내.*품질 검사.*픽업 안내.*검토/, 'every branch is named');
    const back = talk(orders, luna);
    back.say('이거 이전은', [over('make')]);
    back.say('그거 다음에 영수증 발행 추가해 줘');
    assert.deepEqual(back.commands(), [insert('e2', 'pay', 'make', '영수증 발행')]);
    // Which of two that were pointed at is not guessed.
    const two = talk(orders, luna);
    two.say('검토 다음은 뭐야?');
    assert.deepEqual(two.commands(), []);
    assert.doesNotMatch(two.state.say, /제작|포장/);
  }
  // It asks for more than the lines tell, so it is the model that answers when there is one.
  for (const text of ['이 다음에 뭐가 와야 해?', '제작 다음에 뭘 하면 좋을까?', '왜 제작 다음이 포장이야?', '빠진 단계가 뭐야?', '제작 다음에는 어떤 단계가 어울려?']) assert.deepEqual(kinds(talk(orders, true).say(text, [over('pay')])), ['reason'], text);
  // Half a sentence is no question.
  const half = talk(orders);
  half.send({ type: 'listen' });
  half.send({ type: 'utterance', hearing: 1, utterance: { text: '결제 확인 다음에', board: 'graph', from: 1000, to: 2000, pointing: [] } });
  half.send({ type: 'listen' });
  half.send({ type: 'utterance', hearing: 2, utterance: { text: '영수증 발행 넣어 줘', board: 'graph', from: 3000, to: 4000, pointing: [] } });
  assert.deepEqual(half.commands(), [insert('e2', 'pay', 'make', '영수증 발행')]);
});

test('a question leaves the card, what is asked and the model alone', () => {
  const me = talk(orders);
  me.say('결제 확인 다음에 영수증 발행 추가해 줘');
  me.show();
  me.say('제작 다음은 뭐야?');
  assert.deepEqual([me.state.phase, me.state.proposal?.proposal_id], ['preview', 'p1']);
  const fork = talk(orders);
  fork.say('제작 다음에 냉각 추가해 줘');
  fork.say('포장 다음은 뭐야?');
  assert.deepEqual([fork.state.phase, fork.options], ['asking', ['e3', 'e4', 'branch']]);
  const luna = talk(orders, true);
  luna.say('빠진 단계가 뭐야?');
  assert.deepEqual(luna.say('제작 다음은 뭐야?'), []);
  assert.ok(luna.state.talk?.ask);
  assert.ok(luna.state.talk!.history.some(item => /포장.*품질 검사/.test(item.text)), 'the model knows what was answered');
});

test('the draft of a step in between grows while it is said, and nothing is sent', () => {
  const me = talk(orders), text = '주문 접수와 결제 확인 사이에 쿠폰 확인을 넣어 줘';
  me.send({ type: 'listen' });
  let first = 0;
  for (let i = 1; i <= text.length; i++) {
    assert.deepEqual(me.send({ type: 'partial', hearing: 1, revision: i, utterance: { text: text.slice(0, i), board: 'graph', from: 0, to: 1, pointing: [] } }), []);
    const command = me.state.live?.command;
    if (command) { first ||= i; assert.ok(command.type === 'insert' && command.edge === 'e1' && !/사이|중간/.test(command.title), text.slice(0, i) + JSON.stringify(command)); }
  }
  assert.ok(first && first < text.indexOf('을 넣어'), 'before the name is over: ' + first);
  assert.deepEqual(aimAt(me.state), ['in', 'pay']);
});

test('what the model proposes has to fit the lines that are there', () => {
  const ask = (text = '결제 확인 뒤쪽에 영수증 발행이 있으면 좋겠어 그렇게 해 줘') => { const me = talk(orders, true); me.say(text); assert.equal(me.asked(), 1); return me; };
  const good = ask();
  good.reply({ kind: 'propose', command: insert('e2', 'pay', 'make', '영수증 발행') });
  assert.deepEqual(good.commands(), [insert('e2', 'pay', 'make', '영수증 발행')]);
  for (const command of [insert('e2', 'in', 'make', '영수증 발행'), insert('gone', 'pay', 'make', '영수증 발행'), insert('e2', 'pay', 'make', ''), insert('e2', 'pay', 'make', '(이름 없음)'), insert('e2', 'pay', 'make', '노드 하나')]) {
    const me = ask();
    assert.deepEqual(me.reply({ kind: 'propose', command }), [], JSON.stringify(command));
    assert.ok(me.state.say);
  }
  // A line of its own next to the one that is there, and nobody spoke of a branch.
  const doubt = ask();
  assert.deepEqual(doubt.reply({ kind: 'propose', command: after('pay', '영수증 발행') }), []);
  assert.deepEqual([doubt.state.phase, doubt.options], ['asking', ['e2', 'branch']]);
  doubt.say('새 갈래로');
  assert.deepEqual(doubt.commands(), [after('pay', '영수증 발행')]);
  const branch = ask('그 안내는 결제 확인 뒤에 별도 갈래로 그렇게 해 줘');
  branch.reply({ kind: 'propose', command: after('pay', '환불 안내') });
  assert.deepEqual(branch.commands(), [after('pay', '환불 안내')]);
});

test('an answer that was lost: the end of the line tells whether the step was put in', () => {
  for (const [target, words] of [['x1', /이미 저장/], ['make', /저장하지 않았/]] as [string, RegExp][]) {
    const me = talk(orders);
    me.say('결제 확인 다음에 영수증 발행 추가해 줘');
    me.show();
    me.send({ type: 'confirm', proposalId: 'p1' });
    me.send({ type: 'stop' });
    me.send({ type: 'interrupted', epoch: me.state.epoch, unknown: true });
    const put = target === 'x1';
    me.board = { ...orders, rev: 6, nodes: put ? [...orders.nodes, node('x1', '영수증 발행')] : orders.nodes, edges: [...orders.edges!.map(edge => edge.id === 'e2' ? { ...edge, target } : edge), ...(put ? [line('n1', 'x1', 'make')] : [])] };
    me.send({ type: 'reloaded' });
    assert.match(me.state.say, words);
  }
});

test('a stop, another board and a changed line leave nothing behind', () => {
  const me = talk(orders);
  me.say('제작 다음에 냉각 추가해 줘');
  me.send({ type: 'stop' });
  assert.deepEqual([me.state.phase, me.options, me.send({ type: 'choose', id: 'e3' })], ['idle', [], []]);
  me.say('제작 다음에 냉각 추가해 줘');
  me.board = { ...orders, edges: orders.edges!.filter(edge => edge.id !== 'e3') };
  assert.deepEqual(me.send({ type: 'choose', id: 'e3' }), [], 'that line is gone');
  // The lines changed: what follows is worked out anew.
  me.say('취소');
  me.say('제작 다음에 냉각 추가해 줘');
  assert.deepEqual(me.commands(), [insert('e4', 'make', 'qc', '냉각')]);
  me.say('취소');
  me.board = { rev: 1, ...long };
  me.say('제작 다음은 뭐야?');
  assert.doesNotMatch(me.state.say, /포장|품질 검사/);
});

test('"방금 추가한 것" is the step that was added last, whatever was asked in between', () => {
  for (const luna of [false, true]) for (const between of ['', '제작 이전은 뭐야?', '방금 것 다음은 뭐야?', '픽업 안내 앞에는 뭐가 있어?']) {
    const after = (text: string) => {
      const me = talk(orders, luna);
      me.say('주문 접수와 결제 확인 사이에 쿠폰 확인을 넣어 줘');
      const { id } = me.save();
      if (between) me.say(between);
      me.say(text, [over('make')]);
      return { me, id };
    };
    for (const [text, words, ids] of [['방금 것 다음은 뭐야?', /^‘쿠폰 확인’ 다음에는 ‘결제 확인’이/, ['pay']], ['방금 추가한 거 다음은?', /^‘쿠폰 확인’ 다음에는 ‘결제 확인’이/, ['pay']], ['방금 넣은 거 앞에는?', /^‘쿠폰 확인’ 앞에는 ‘주문 접수’가/, ['in']], ['방금 끼운 노드는 어디랑 이어져 있어?', /^‘쿠폰 확인’은 앞의 ‘주문 접수’, 뒤의 ‘결제 확인’/, ['x1', 'in', 'pay']]] as [string, RegExp, string[]][]) {
      const { me } = after(text);
      assert.match(me.state.say, words, between + ' / ' + text);
      assert.deepEqual([me.state.point, me.asked()], [ids, 0]);
    }
    const { me, id } = after('방금 것 다음에 서류 확인 추가해 줘');
    assert.deepEqual(me.commands().at(-1), insert('n1', id, 'pay', '서류 확인'));
  }
  // Another board that happens to have a node with the same id knows nothing of it.
  const moved = talk(orders);
  moved.say('주문 접수와 결제 확인 사이에 쿠폰 확인을 넣어 줘');
  const { id } = moved.save();
  moved.board = { rev: 1, id: 'other', nodes: [node(id, '견적'), node('z', '계약')], edges: [line('o1', id, 'z')] };
  moved.send({ type: 'board' });
  moved.say('방금 추가한 것 다음은 뭐야?');
  assert.match(moved.state.say, /어느 노드/);
  // Nothing was added yet: it is asked, not guessed.
  const none = talk(orders);
  none.say('결제 확인 다음은 뭐야?');
  none.say('방금 추가한 것 다음은 뭐야?');
  assert.match(none.state.say, /어느 노드/);
});

test('a branch that is turned down is not made', () => {
  for (const luna of [false, true]) {
    for (const text of ['주문 접수 다음에 쿠폰 확인 넣어 줘, 따로 빼지 말고', '주문 접수 다음에 쿠폰 확인 넣어 줘 갈래 만들지 말고', '주문 접수 다음에 따로 빼지 말고 쿠폰 확인 넣어 줘', '주문 접수 다음에 갈래 말고 쿠폰 확인 넣어 줘', '갈래 말고 주문 접수 다음에 쿠폰 확인 넣어 줘', '주문 접수 다음에 별도 갈래로 하지 말고 사이에 쿠폰 확인 넣어 줘', '주문 접수 다음에 동시에 말고 쿠폰 확인 넣어 줘']) {
      const me = talk(orders, luna);
      me.say(text);
      assert.deepEqual(me.commands(), [insert('e1', 'in', 'pay', '쿠폰 확인')], text);
    }
    for (const text of ['주문 접수 다음에 사이에 넣지 말고 별도 갈래로 쿠폰 확인 추가해 줘', '주문 접수 다음에 끼우지 말고 따로 쿠폰 확인 추가해 줘', '주문 접수 다음에 쿠폰 확인 넣어 줘 사이에 끼우지 말고']) {
      const me = talk(orders, luna);
      me.say(text);
      assert.deepEqual(me.commands(), [after('in', '쿠폰 확인')], text);
    }
    // Several lines go on from here: which one is asked, and a new branch is no longer among them.
    const fork = talk(orders, luna);
    fork.say('제작 다음에 갈래 말고 냉각 넣어 줘');
    assert.deepEqual([fork.commands(), fork.options], [[], ['e3', 'e4']]);
    // "한 가지로" is a number and no branch, and no part of a name.
    const one = talk(orders, luna);
    one.say('주문 접수 다음에 한 가지로 정리해서 넣어 줘');
    assert.deepEqual([one.commands(), one.asked()], [[], luna ? 1 : 0]);
    for (const [first, then, command] of [['별도 갈래로 ', '아니 갈래 말고', insert('e1', 'in', 'pay', '쿠폰 확인')], ['별도 갈래로 ', '아니 갈래로 빼지 말고', insert('e1', 'in', 'pay', '쿠폰 확인')], ['별도 갈래로 ', '따로 빼지 말고 사이에 넣어 줘', insert('e1', 'in', 'pay', '쿠폰 확인')], ['', '사이에 말고 별도 갈래로', after('in', '쿠폰 확인')]] as [string, string, AgentCommand][]) {
      const me = talk(orders, luna);
      me.say('주문 접수 다음에 ' + first + '쿠폰 확인 넣어 줘');
      me.show();
      assert.deepEqual(kinds(me.say(then)), ['withdraw', 'propose'], then);
      assert.deepEqual(me.commands().at(-1), command, then);
    }
  }
});

test('a place of the model that is not the one that was said is asked about, and neither is taken', () => {
  const wants = (text: string, command: Proposed, pointing: Parameters<ReturnType<typeof talk>['say']>[1] = []) => {
    const me = talk(orders, true);
    me.say('제작은 뭐야?', pointing);
    if (me.state.talk?.ask) me.reply({ text: '만드는 단계입니다.', focus: ['make'] });
    me.say(text);
    assert.ok(me.state.talk?.ask, text);
    me.reply({ kind: 'propose', text: '넣겠습니다.', command });
    return me;
  };
  const wish = ' 쿠폰 확인이 있으면 좋겠어 그렇게 해 줘';
  // Not neighbours: the lines on the way are offered, and the one the model took is not made a card.
  for (const command of [insert('e1', 'in', 'pay', '쿠폰 확인'), after('pick', '쿠폰 확인')]) {
    const far = wants('주문 접수와 제작 사이에' + wish, command);
    assert.deepEqual([far.commands(), far.options, far.state.phase], [[], ['e1', 'e2'], 'asking']);
  }
  const differs = (me: ReturnType<typeof talk>, offered: string[], text: string, command: Proposed) => {
    assert.deepEqual([me.commands(), me.options, me.state.phase], [[], offered, 'asking'], me.state.say);
    assert.deepEqual(me.state.talk!.events.at(-1)!.kind, 'listed');
    const asked = me.asked();
    me.say(text);
    assert.deepEqual([me.commands(), me.asked()], [[command], asked], text);
  };
  const said = insert('e1', 'in', 'pay', '쿠폰 확인'), other = insert('e3', 'make', 'pack', '쿠폰 확인');
  for (const text of ['주문 접수 다음에는', '주문 접수와 결제 확인 사이에', '결제 확인 앞에는']) {
    differs(wants(text + wish, other, [over('make')]), ['e1', 'e3'], '첫 번째', said);
    differs(wants(text + wish, other), ['e1', 'e3'], '두 번째', other);
    differs(wants(text + wish, after('pick', '쿠폰 확인')), ['e1'], '응', said);
  }
  differs(wants('픽업 안내 다음에는' + wish, other), ['branch', 'e3'], '첫 번째', after('pick', '쿠폰 확인'));
  assert.deepEqual(wants('주문 접수 다음에는' + wish + ' 따로 빼지 말고', after('in', '쿠폰 확인')).commands(), [insert('e1', 'in', 'pay', '쿠폰 확인')]);
  // What fits stays as it is.
  assert.deepEqual(wants('제작 다음에는' + wish, insert('e4', 'make', 'qc', '쿠폰 확인')).commands(), [insert('e4', 'make', 'qc', '쿠폰 확인')]);
});

test('a place that does not fit what was said next to a card leaves the card alone and adds nothing behind it', () => {
  const me = talk(orders, true);
  me.say('픽업 안내 다음에 후기 요청 추가해 줘');
  me.show();
  const card = me.state.proposal, sent = me.commands().length;
  me.say('그리고 주문 접수 다음에는 쿠폰 확인이 있으면 좋겠어 그렇게 해 줘');
  assert.ok(me.state.talk?.ask);
  const effects = me.reply({ kind: 'propose', text: '넣겠습니다.', command: insert('e3', 'make', 'pack', '쿠폰 확인') });
  assert.deepEqual([kinds(effects), me.state.proposal, me.commands().length, me.state.queue], [[], card, sent, undefined]);
  assert.match(me.state.say, /자리가 달라/);
  me.save();
  assert.equal(me.commands().length, sent);
});

test('an answer to the places the model asks about goes back to the model', () => {
  for (const text of ['첫 번째', '갈래로', '제작에서 별도 갈래', '제작 → 포장 사이', '포장 쪽으로']) {
    const me = talk(orders, true);
    me.say('제작 뒤쪽에 냉각이 있으면 좋겠어 그렇게 해 줘');
    me.reply({ kind: 'clarify', text: '1. 제작 → 포장 사이 2. 제작 → 품질 검사 사이 3. 제작에서 별도 갈래 가운데 어디인가요?', focus: ['make'] });
    me.say(text);
    assert.deepEqual([me.asked(), me.commands()], [2, []], text);
  }
});

test('a line that was asked about is chosen by its own name, and never by being turned down', () => {
  const lanes: BoardView = { id: 'lanes', nodes: [node('a', '접수'), node('b', '배송'), node('q', '재고 있음?', 'decision'), node('y', '제작'), node('z', '품절 안내')],
    edges: [line('e12', 'a', 'b', '일반'), line('e13', 'a', 'b', '긴급'), line('f1', 'q', 'y', '예'), line('f2', 'q', 'z', '아니오')] };
  for (const luna of [false, true]) {
    const asked = (first: string, then: string) => { const me = talk(lanes, luna); me.say(first); assert.equal(me.options.length, 2); me.say(then); return me; };
    const order = '접수와 배송 사이에 검품 넣어 줘', fork = '재고 있음? 다음에 검품 넣어 줘';
    for (const text of ['긴급이라고 적힌 선', '긴급이라고 적힌 선에 넣어 줘', '긴급', '긴급이요', '긴급 쪽', '긴급 선에', '긴급으로 해 줘', '긴급 쪽에 넣어 줘', '아니 긴급', '일반 말고 긴급', '접수에서 배송 가는 긴급 선']) assert.deepEqual(asked(order, text).commands(), [insert('e13', 'a', 'b', '검품')], text);
    assert.deepEqual(asked(order, '긴급 말고 일반').commands(), [insert('e12', 'a', 'b', '검품')]);
    assert.deepEqual(asked(fork, '아니오 쪽으로').commands(), [insert('f2', 'q', 'z', '검품')]);
    // Not the name alone, a bare yes or no, or only a refusal: nothing is chosen.
    for (const [first, text] of [[order, '긴급 연락'], [order, '일반적으로'], [order, '긴급 말고'], [fork, '예'], [fork, '아니오'], [fork, '품절 안내 말고']]) assert.deepEqual(asked(first, text).commands(), [], text);
  }
  // Named right away: that line, and its name stays out of the title. A name no line has is asked about, and is no part of the title.
  for (const text of ['접수와 배송 사이 긴급 선에 검품 넣어 줘', '접수 다음에 긴급 쪽에 검품 넣어 줘', '배송 앞에 긴급 선에 검품 넣어 줘']) { const me = talk(lanes); me.say(text); assert.deepEqual(me.commands(), [insert('e13', 'a', 'b', '검품')], text); }
  const none = talk(lanes);
  none.say('접수 다음에 특급 쪽에 검품 넣어 줘');
  assert.deepEqual([none.commands(), none.state.phase], [[], 'idle']);
  const left = talk(lanes);
  left.say('접수와 배송 사이에 검품 넣어 줘');
  left.say('긴급 말고');
  assert.deepEqual([left.state.phase, left.options], ['asking', ['e12']]);
});

test('"방금 설명한 그 두 단계 사이" is the line between what was asked about and the answer', () => {
  for (const luna of [false, true]) {
    for (const [question, edge, from, to] of [['주문 접수 다음은?', 'e1', 'in', 'pay'], ['결제 확인 앞에는 뭐가 있어?', 'e1', 'in', 'pay'], ['주문 접수는 뭐랑 연결돼 있어?', 'e1', 'in', 'pay'], ['픽업 안내 다음은?', '', '', '']]) for (const text of ['방금 설명한 그 두 단계 사이에 쿠폰 확인을 하나 끼워 줘', '그 두 단계 사이에 쿠폰 확인 넣어 줘']) {
      const me = talk(orders, luna);
      me.say(question);
      // The wand is somewhere else. It says nothing about what was told.
      me.say(text, [over('make', 900), over('pack', 200)]);
      if (edge) assert.deepEqual([me.commands(), me.asked()], [[insert(edge, from, to, '쿠폰 확인')], 0], question + ' / ' + text);
      else assert.deepEqual(me.commands().filter(command => command.type === 'insert' && command.edge === 'e5'), [], question);
    }
    // Two steps follow: which line is asked, and only the lines that were told are offered.
    const fork = talk(orders, luna);
    fork.say('제작 다음은?');
    fork.say('방금 설명한 그 두 단계 사이에 냉각을 끼워 줘');
    assert.deepEqual([fork.commands(), fork.state.phase, fork.options], [[], 'asking', ['e3', 'e4']]);
    fork.say('두 번째');
    assert.deepEqual(fork.commands(), [insert('e4', 'make', 'qc', '냉각')]);
    // Something else was spoken of since, or a circle was drawn: the pair from before is gone.
    for (const change of [(me: ReturnType<typeof talk>) => me.say('제작'), (me: ReturnType<typeof talk>) => me.send({ type: 'circle', nodes: ['make'] })]) {
      const me = talk(orders, luna);
      me.say('주문 접수 다음은?');
      change(me);
      me.say('방금 설명한 그 두 단계 사이에 쿠폰 확인을 끼워 줘');
      assert.deepEqual(me.commands(), []);
    }
  }
  // The line was taken away in the meantime: no line is made up.
  const cut = talk(orders);
  cut.say('주문 접수 다음은?');
  cut.board = { ...orders, rev: 6, edges: orders.edges!.slice(1) };
  cut.say('방금 설명한 그 두 단계 사이에 쿠폰 확인을 끼워 줘');
  assert.deepEqual(cut.commands(), []);
});

test('a place that was said and could not be read is asked about: no other node takes its part, and it is no name', () => {
  const ways: BoardView = { id: 'ways', nodes: [node('way', '수령 방식 분기', 'decision'), node('car', '배송 기사 배정'), node('shop', '픽업 안내'), node('hand', '매장 인도'), node('end', '주문 종료')],
    edges: [line('w1', 'way', 'car', '배송'), line('w2', 'way', 'shop', '픽업'), line('w3', 'shop', 'hand'), line('w4', 'hand', 'end')] };
  for (const luna of [false, true]) for (const pointing of [[], [chosen('hand', 9000)], [ring('hand')], [over('hand')]]) {
    // The line is called 배송, so this place can be read, wherever the wand is.
    const read = talk(ways, luna);
    read.say('수령 방식 분기에서 배송 쪽으로 가는 길에 주소 확인 하나 끼워 줘', pointing);
    assert.deepEqual(read.commands(), [insert('w1', 'way', 'car', '주소 확인')]);
    for (const text of ['픽업 쪽으로 가는 길에 신분 확인 하나 끼워 줘', '배송 경로에서 문 앞 전달하기 직전에 수령인 통화를 끼워 넣어 줘', '픽업 안내에서 신분 확인 추가해 줘', '픽업 안내 옆에 신분 확인 추가해 줘', '배송 쪽으로 가는 길에 주소 확인 메모 남겨 줘', '매장 인도 다음에 특급 쪽에 신분 확인 넣어 줘']) {
      const me = talk(ways, luna);
      const effects = me.say(text, pointing);
      assert.deepEqual([me.commands(), kinds(effects)], [[], luna ? ['reason'] : []], text);
      if (!luna) assert.match(me.state.say, /어느 자리인지/);
      // What was spoken of before does not take its part either.
      const later = talk(ways, luna);
      later.say('매장 인도 다음은?');
      later.say(text);
      assert.deepEqual(later.commands(), [], text);
      // Nor does it become what follows a card.
      const card = talk(ways, luna);
      card.say('주문 종료 다음에 후기 요청 추가해 줘');
      card.show();
      card.say('그리고 ' + text, pointing);
      assert.deepEqual([card.commands().length, card.state.queue?.length ?? 0], [1, 0], text);
    }
    // A name that was put in quotes is a name, whatever it says.
    if (pointing.length) { const me = talk(ways, luna); me.say('“배송 가는 길에 확인” 추가해 줘', pointing); assert.deepEqual(me.commands(), [insert('w4', 'hand', 'end', '배송 가는 길에 확인')]); }
  }
  // While it is being said nothing is drawn on the node under the wand.
  const live = talk(ways);
  live.send({ type: 'listen' });
  live.send({ type: 'partial', hearing: live.state.hearing!, revision: 1, utterance: { text: '배송 쪽으로 가는 길에 주소 확인 하나 끼워 줘', board: 'ways', from: 1000, to: 3000, pointing: [{ kind: 'select', nodes: ['hand'], board: 'ways', from: 500, to: 3000 }] } });
  assert.equal(live.state.live?.command, undefined);
});

test('a line between two nodes is told apart from a way over others', () => {
  const me = talk(orders);
  me.say('주문 접수랑 결제 확인 이어져 있어?');
  assert.match(me.state.say, /바로 이어져 있습니다/);
  me.say('주문 접수랑 제작 이어져 있어?');
  assert.match(me.state.say, /바로 이어져 있지 않습니다.*‘주문 접수’ → ‘결제 확인’ → ‘제작’/);
  me.say('제작이랑 주문 접수 연결돼 있어?');
  assert.match(me.state.say, /‘주문 접수’ → ‘결제 확인’ → ‘제작’/, 'the lines keep their direction');
});

test('what Submarine cannot do never ends up as a name or a new step', () => {
  const others = ['이거 색을 빨강으로 바꿔 줘', '결제 확인 색을 빨간색으로 바꿔 줘', '결제 확인을 빨간색으로 바꿔 줘', '결제 확인을 승인 노드로 바꿔 줘', '결제 확인 담당자를 민수로 바꿔 줘', '이거 크기를 크게 바꿔 줘', '이거 위치를 왼쪽으로 바꿔 줘', '이거 왼쪽으로 옮겨 줘', '화면 확대해 줘', '보드를 세로로 정렬해 줘', '레이아웃을 세로 방향으로 바꿔 줘', '선을 점선으로 바꿔 줘', '결제 확인과 제작 연결 끊어 줘', '결제 확인 복제해 줘', '결제 확인 배경을 노란색으로 해 줘', '결제 확인에 그림 추가해 줘'];
  const never = ['결제 확인 지워 줘', '결제 확인 실행해 줘', '결제 확인 다음에 쿠폰 확인 넣고 실행해 줘', '결제 확인 삭제하고 쿠폰 확인 추가해 줘'];
  for (const text of [...others, ...never]) {
    const me = talk(orders);
    me.say(text, [chosen('pay', 300)]);
    assert.deepEqual([me.commands(), me.state.phase, me.state.half], [[], 'idle', undefined], text);
    assert.match(me.state.say, /이름|못|않습니다|알아듣지/, text);
    // Naming a node next does not finish it as something else.
    me.say('제작');
    assert.deepEqual(me.commands(), [], text);
  }
  for (const text of others) { const me = talk(orders, true); me.say(text, [chosen('pay', 300)]); assert.deepEqual([me.commands(), me.asked()], [[], 1], text); }
  for (const text of never) { const me = talk(orders, true); me.say(text, [chosen('pay', 300)]); assert.deepEqual([me.commands(), me.asked()], [[], 0], text); }
  for (const text of ['이거 색을 빨강으로 바꿔 줘', '결제 확인 담당자를 민수로 바꿔 줘']) {
    const me = talk(orders, true);
    me.say(text, [chosen('pay', 300)]);
    assert.deepEqual(me.reply({ kind: 'propose', text: '바꾸겠습니다.', command: { type: 'rename', id: 'pay', title: '빨강' } }), [], 'nor by way of the model');
    assert.match(me.state.say, /이름뿐/);
  }
  for (const [text, title] of [['결제 확인 이름을 빨강으로 바꿔 줘', '빨강'], ['이거 제목을 승인으로 바꿔 줘', '승인'], ['결제 확인을 입금 확인으로 바꿔 줘', '입금 확인'], ['결제 확인 노드를 입금 확인으로 바꿔 줘', '입금 확인'], ['결제 확인 단계를 입금 확인으로 바꿔 줘', '입금 확인']]) {
    const me = talk(orders);
    me.say(text, [chosen('pay', 300)]);
    assert.deepEqual(me.commands(), [{ type: 'rename', id: 'pay', title }], text);
  }
});

test('an edit of the model rests on words that were said and on the board of now', () => {
  const ask = () => { const me = talk(orders, true); me.say('결제 확인 뒤쪽에 영수증 발행이 있으면 좋겠어 그렇게 해 줘'); return me; }, command = insert('e2', 'pay', 'make', '영수증 발행');
  const good = ask();
  good.reply({ kind: 'propose', command, evidence: { rev: 5, quote: '영수증 발행이 있으면' } });
  assert.deepEqual(good.commands(), [command]);
  const made = ask();
  assert.deepEqual(made.reply({ kind: 'propose', command, evidence: { rev: 5, quote: '환불을 넣어 줘' } }), []);
  assert.deepEqual([made.state.phase, made.asked()], ['idle', 1]);
  assert.match(made.state.say, /근거/);
  // The board moved on: asked once more, and then it is told.
  const old = ask();
  old.board = { ...old.board, rev: 6 };
  assert.deepEqual(kinds(old.reply({ kind: 'propose', command, evidence: { rev: 5, quote: '영수증 발행이 있으면' } })), ['reason']);
  assert.deepEqual(old.reply({ kind: 'propose', command, evidence: { rev: 5, quote: '영수증 발행이 있으면' } }), []);
  assert.deepEqual([old.commands(), old.asked(), old.state.talk!.ask], [[], 2, undefined]);
});

test('words of a place that could not be read never become a name: the model gets them, or it is asked', () => {
  const told = ['제작 뒤에 배달 갈래 쿠폰 확인 넣어 줘', '결제 확인하고 제작 쿠폰 확인 넣어 줘', '제작 뒤에 그 갈래 쿠폰 확인 넣어 줘', '결제 확인 쪽 갈래에 쿠폰 확인 넣어 줘'];
  for (const text of told) {
    const off = talk(orders), on = talk(orders, true);
    off.say(text, [chosen('pack', 300)]);
    assert.deepEqual([off.commands(), off.state.draft && 'title' in off.state.draft && off.state.draft.title, off.options], [[], undefined, []], text);
    on.say(text, [chosen('pack', 300)]);
    assert.deepEqual([on.commands(), on.asked()], [[], 1], text);
  }
  // One step after 제작 has this word in its name, so the line is known.
  const part = talk(orders);
  part.say('제작 뒤에 검사 갈래 쿠폰 확인 넣어 줘');
  assert.deepEqual(part.commands(), [insert('e4', 'make', 'qc', '쿠폰 확인')]);
  // Only that there is to be a branch: its name is asked, and the line that is there stays.
  const branch = talk(orders);
  branch.say('결제 확인 뒤에 새 갈래 하나 만들어 줘');
  assert.deepEqual([branch.commands(), branch.state.phase], [[], 'asking']);
  branch.say('환불 안내');
  assert.deepEqual(branch.commands(), [after('pay', '환불 안내')]);
  for (const text of ['결제 확인 뒤에 이어지는 선 하나 추가해 줘', '결제 확인 뒤에 분기 하나 넣어 줘']) { const me = talk(orders); me.say(text); assert.deepEqual([me.commands(), me.state.phase], [[], 'asking'], text); }
  // Names that only sound like a place.
  for (const title of ['배송 경로 확인', '다음 방문 예약', '이전 고객 안내', '사후 관리', '선결제 안내', '앞면 인쇄', '검수 끝 알림', '포장 상태 확인', '양쪽 서명']) { const me = talk(orders); me.say('결제 확인 다음에 ' + title + ' 추가해 줘'); assert.deepEqual(me.commands(), [insert('e2', 'pay', 'make', title)], title + me.state.say); }
  const quoted = talk(orders);
  quoted.say('결제 확인 다음에 “포장 갈래 안내” 추가해 줘');
  assert.deepEqual(quoted.commands(), [insert('e2', 'pay', 'make', '포장 갈래 안내')]);
});
