import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SubmarineContextResult } from '@aflow/core';
import { reading, slotsOf } from './submarineSlots.ts';
import type { BoardView, Pointing } from './submarineTarget.ts';
import { idle, step, type Effect, type Turn, type TurnEvent } from './submarineTurn.ts';

const node = (id: string, title: string, kind = 'draft') => ({ id, title, kind }), line = (id: string, source: string, target: string, label = '') => ({ id, source, target, label });
const board: BoardView = { id: 'b', rev: 1, nodes: [node('a', '신청서 접수'), node('b', '서류 심사'), node('c', '면접 안내'), node('d', '대면 면접'), node('e', '결과 정리'), node('f', '합격 통보'), node('g', '불합격 통보')],
  edges: [line('1', 'a', 'b'), line('2', 'b', 'c'), line('3', 'c', 'd'), line('4', 'd', 'e'), line('5', 'e', 'f', '합격'), line('6', 'e', 'g', '탈락')] };
const ring = (id: string, from = 1000): Pointing => ({ kind: 'circle', nodes: [id], board: 'b', from, to: from + 100 });
function talk(luna = false) {
  let state: Turn = luna ? step(idle, { type: 'luna', on: true }, board).state : idle, effects: Effect[] = [], at = 1000;
  const send = (event: TurnEvent) => { ({ state, effects } = step(state, event, board)); return effects; };
  return { send, say: (text: string, pointing: Pointing[] = []) => { at += 10_000; const by = at - 1000; return send({ type: 'utterance', utterance: { text, board: 'b', from: at, to: at + 900, pointing: pointing.map(item => ({ ...item, from: item.from + by, to: item.to + by })) } }); },
    get state() { return state; }, made: () => effects.flatMap(effect => effect.type === 'propose' ? [effect.command] : []).map(made => 'title' in made ? (made.type === 'insert' ? made.edge : made.type === 'add' ? '+' + (made.after ?? '') : made.type) + ' ' + made.title : made.type).join() };
}

const PLACES: [string, string][] = [['서류 심사 직후', '2'], ['서류 심사가 끝난 다음', '2'], ['서류 심사 마치고', '2'], ['서류 심사 다음 차례로', '2'], ['서류 심사 이후에', '2'], ['면접 안내 직전에', '2'], ['면접 안내로 넘어가기 전에', '2'], ['면접 안내보다 앞서', '2'],
  ['서류 심사와 면접 안내를 잇는 선에', '2'], ['서류 심사하고 면접 안내 사이쯤에', '2'], ['서류 심사 끝나고 면접 안내 가기 전에', '2'], ['결과 정리에서 합격 쪽에', '5'], ['결과 정리 다음 탈락 쪽으로 가는 길에', '6'], ['결과 정리에서 불합격 통보로 이어지는 갈래에', '6'],
  ['서류 심사에서 새 갈래를 내서', '+b'], ['서류 심사 끝나고 따로 빼서', '+b'], ['합격 통보 이후', '+f']];
const NAMES = ['경력 조회', '다음 일정 공유', '이전 기록 확인', '면접 자료 준비', '새로 온 지원자 안내', '사후 관리', '길 안내 문자', '지원자를 위한 안내', '3,000원 결제'];

test('a place is told apart from the name, however the two are put together', () => {
  for (const [place, at] of PLACES) for (const name of NAMES) {
    const object = name + ((name.charCodeAt(name.length - 1) - 0xac00) % 28 ? '을' : '를');
    for (const text of [place + ' ' + name + ' 추가해 줘', place + ' ' + name + ' 하나 끼워 줘', object + ' ' + place + ' 넣어 줘']) for (const luna of [false, true]) {
      const me = talk(luna);
      me.say(text);
      assert.equal(me.made(), at + ' ' + name, text);
    }
  }
});

test('what is left of a place is no name: it is asked about, and the place is kept', () => {
  for (const text of ['서류 심사 직후 하나 추가해 줘', '서류 심사 끝나고 노드 하나 넣어 줘', '서류 심사 뒤에 이어지는 갈래 하나 만들어 줘']) {
    const me = talk();
    me.say(text);
    assert.deepEqual([me.made(), me.state.phase, me.state.slot], ['', 'asking', 'title'], text);
    me.say('경력 조회');
    assert.equal(me.made(), (/갈래/.test(text) ? '+b' : '2') + ' 경력 조회', text);
  }
  // Not all of it can be accounted for, so no card is made of it. With the model allowed it is asked.
  for (const text of ['서류 심사 뒤에 그 갈래 경력 조회 추가해 줘', '서류 심사하고 면접 안내 경력 조회 추가해 줘', '서류 심사 뒤에 온라인 갈래 경력 조회 넣어 줘', '면접 안내 전 확인 추가해 줘']) {
    const off = talk(), on = talk(true);
    off.say(text);
    assert.equal(off.made(), '', text);
    assert.deepEqual(on.say(text).map(effect => effect.type), ['reason'], text);
    // The model gets what was said, not how it could be read.
    assert.ok(on.state.talk!.ask!.texts.at(-1) === text);
  }
});

test('a place next to words that order nothing makes no card', () => {
  for (const [place] of PLACES) for (const rest of ['경력 조회 추가하지 마', '경력 조회 추가하면 어떻게 돼?', '경력 조회 추가했어?', '경력 조회 지워 줘', '뭐가 있어?']) {
    const me = talk();
    me.say(place + ' ' + rest);
    assert.equal(me.made(), '', place + ' ' + rest);
  }
});

test('the place that is pointed at is kept, however it is said to hang together', () => {
  for (const [text, nodes, at] of [['이거 직후 경력 조회 추가해 줘', ['b'], '2'], ['이거 끝나고 경력 조회 넣어 줘', ['b'], '2'], ['이거 하기 전에 경력 조회 넣어 줘', ['c'], '2'], ['여기랑 저기 이어지는 데 경력 조회 넣어 줘', ['b', 'c'], '2'], ['여기서 저기로 넘어가는 길에 경력 조회 넣어 줘', ['e', 'g'], '6'], ['이거에서 갈래 쳐서 경력 조회 넣어 줘', ['b'], '+b']] as [string, string[], string][]) {
    const me = talk();
    me.say(text, nodes.map((id, i) => ring(id, 1000 + i * 400)));
    assert.equal(me.made(), at + ' 경력 조회', text);
  }
});

test('the slots are used for several things, after a refusal, and while it is still being said', () => {
  const many = talk();
  many.send({ type: 'utterance', utterance: { text: '서류 심사 끝나고 경력 조회 넣고 합격 통보 이후 입사 안내 추가해 줘', board: 'b', from: 1, to: 9, pointing: [] } });
  assert.deepEqual(many.state.draft, { kind: 'plan', steps: [{ type: 'insert', edge: '2', source: 'b', target: 'c', kind: 'draft', title: '경력 조회' }, { type: 'add', kind: 'draft', title: '입사 안내', after: 'f' }] });
  const card = talk();
  card.say('합격 통보 다음에 입사 안내 추가해 줘');
  card.say('그거 말고 서류 심사 끝나고 경력 조회 넣어 줘');
  assert.equal(card.made(), '2 경력 조회');
  const live = talk();
  live.send({ type: 'listen' });
  live.send({ type: 'partial', hearing: live.state.hearing!, revision: 1, utterance: { text: '서류 심사 끝나고 경력 조회', board: 'b', from: 1, to: 9, pointing: [] } });
  assert.deepEqual([live.state.live?.act, live.state.live?.command], ['draft', { type: 'insert', edge: '2', source: 'b', target: 'c', kind: 'draft', title: '경력 조회' }]);
});

test('a sentence that is read well already is left as it was said', () => {
  for (const text of ['서류 심사 뒤에 경력 조회 추가해 줘', '서류 심사와 면접 안내 사이에 경력 조회 넣어 줘', '서류 심사에서 면접 안내로 이어 줘', '서류 심사 이름을 자격 심사로 바꿔 줘', '서류 심사 옆에 확인 메모 남겨 줘', '방금 것 되돌려 줘', '서류 심사 다음은 뭐야?']) assert.equal(reading(text, board), text);
  assert.deepEqual(slotsOf('서류 심사 뒤에 “면접 안내 전에 할 일”', board), { at: 'after', anchors: ['서류 심사'], branch: false, name: '“면접 안내 전에 할 일”' });
});

test('the model may not put a step on another side, line or node than the one that was said', () => {
  const answer = (command: SubmarineContextResult['command']): SubmarineContextResult => ({ kind: 'propose', text: '제안합니다.', focus: [], command, model: 'test', elapsedMs: 1 });
  const put = (edge: string, source: string, target: string) => answer({ type: 'insert', edge, source, target, kind: 'draft', title: '경력 조회' });
  // Said with words that have to go to the model.
  const ask = (text: string, result: SubmarineContextResult, pointing: Pointing[] = [], before?: string) => {
    const me = talk(true);
    if (before) me.say(before);
    const [effect] = me.say(text, pointing);
    assert.equal(effect?.type, 'reason', text);
    me.send({ type: 'reasoned', ask: me.state.talk!.ask!.id, result });
    return me;
  };
  const step1 = '아까 말한 확인 단계를 ';
  assert.equal(ask(step1 + '면접 안내 앞에 넣어 줘', put('2', 'b', 'c')).made(), '2 경력 조회');
  for (const [text, result] of [['면접 안내 앞에 넣어 줘', put('3', 'c', 'd')], ['면접 안내 뒤에 넣어 줘', put('2', 'b', 'c')], ['결과 정리 뒤에 넣어 줘', put('5', 'e', 'f')]] as const) {
    const me = ask(step1 + text, result);
    assert.deepEqual([me.made(), me.state.phase, me.state.options.length > 0], ['', 'asking', true], text);
  }
  const pointed = ask(step1 + '이거 뒤에 넣어 줘', put('3', 'c', 'd'), [ring('b')]);
  assert.deepEqual([pointed.made(), pointed.state.phase], ['', 'asking']);
});

test('only the side that was asked about is told', () => {
  for (const [text, nodes] of [['서류 심사 뒤로 뭐가 이어져 있어?', ['c']], ['서류 심사는 어디로 이어져?', ['c']], ['서류 심사 앞에는 뭐가 연결돼 있어?', ['a']], ['면접 안내 다음에 연결된 건 뭐야?', ['d']], ['서류 심사는 어디랑 이어져 있어?', ['b', 'a', 'c']]] as const) {
    const me = talk();
    me.say(text);
    assert.deepEqual(me.state.point, [...nodes], text + ' ' + me.state.say);
  }
});

test('a way that was said is not turned around: only when both nodes are named without one, either line will do', () => {
  for (const text of ['면접 안내에서 서류 심사로 가는 길에 경력 조회 넣어 줘', '면접 안내에서 서류 심사 사이에 경력 조회 넣어 줘', '면접 안내 다음 서류 심사 전에 경력 조회 넣어 줘', '서류 심사 전에 면접 안내 뒤에 경력 조회 넣어 줘']) for (const luna of [false, true]) {
    const me = talk(luna);
    me.say(text);
    assert.deepEqual([me.made(), me.state.phase, me.state.options.map(({ id }) => id)], ['', 'asking', ['2']], text);
    assert.match(me.state.say, /가는 선은 없습니다/);
  }
  // Lines both ways: which one is asked, however it was said.
  const loop: BoardView = { ...board, edges: [...board.edges!, line('7', 'c', 'b')] as BoardView['edges'] }, both = step(idle, { type: 'utterance', utterance: { text: '면접 안내에서 서류 심사로 가는 길에 경력 조회 넣어 줘', board: 'b', from: 1, to: 9, pointing: [] } }, loop);
  assert.deepEqual([both.effects, both.state.options.map(({ id }) => id)], [[], ['7', '2']]);
  // Nothing leads there at all. A step before it is no way to it.
  const far = talk();
  far.say('결과 정리에서 서류 심사로 가는 길에 경력 조회 넣어 줘');
  assert.deepEqual([far.made(), far.state.options], ['', []]);
  // Several things are read by the same rule.
  const many = talk();
  many.say('면접 안내에서 서류 심사로 가는 길에 경력 조회 넣고 합격 통보 다음에 입사 안내 추가해 줘');
  assert.equal(many.made(), '');
  for (const text of ['면접 안내랑 서류 심사 사이에 경력 조회 넣어 줘', '서류 심사에서 면접 안내로 가는 길에 경력 조회 넣어 줘']) { const me = talk(); me.say(text); assert.equal(me.made(), '2 경력 조회', text); }
  // Nor by the model.
  const model = talk(true);
  model.say('결과 정리에서 서류 심사로 가는 길에 경력 조회 넣어 줘');
  assert.equal(model.state.talk!.ask!.texts.at(-1), '결과 정리에서 서류 심사로 가는 길에 경력 조회 넣어 줘');
  model.send({ type: 'reasoned', ask: model.state.talk!.ask!.id, result: { kind: 'propose', text: '제안합니다.', focus: [], command: { type: 'insert', edge: '4', source: 'd', target: 'e', kind: 'draft', title: '경력 조회' }, model: 'test', elapsedMs: 1 } });
  assert.deepEqual([model.made(), model.state.phase], ['', 'asking']);
});

test('without a name that is certain there is no card: the name is asked, and its place is kept', () => {
  const vague = ['경력 조회 꼼꼼하게', '경력 조회 빠지지 않도록', '경력 조회 붙여서', '경력 조회 신경 써서', '경력 조회 순서로', '경력 조회하는 단계', '경력 조회 단계 하나', '출고 직후 경력 조회', '하나 살짝', '하나만 더', '자리 하나', '빈칸 하나', '한 단계 더', '뭐 하나', '무언가 하나', '딱 하나', '한두 개', '한 군데', '빈 네모 하나', '임시 노드 하나', '살짝 하나', '일단 하나', '그냥 하나', '할 일 하나', '이름 없는 노드 하나'];
  for (const place of ['서류 심사 뒤에', '서류 심사 끝나고', '서류 심사와 면접 안내 사이에']) for (const rest of vague) {
    const me = talk(), text = place + ' ' + rest + ' 넣어 줘';
    me.say(text);
    assert.deepEqual([me.made(), me.state.phase, me.state.slot], ['', 'asking', 'title'], text);
    me.say('자격 조회');
    assert.equal(me.made(), '2 자격 조회', text);
    const on = talk(true);
    assert.deepEqual(on.say(text).map(effect => effect.type), ['reason'], text);
  }
  // A place that could not be read is no name either, wherever the wand is and whatever the talk was about.
  for (const text of ['서류 심사 완료 후 하나 추가해 줘', '서류 심사 끝날 때 하나 추가해 줘', '서류 심사 하고서 뭔가 하나 넣어 줘', '서류 심사 완료 후 경력 조회 넣어 줘']) for (const pointing of [[], [ring('e')]]) {
    const me = talk();
    me.say('결과 정리 다음은 뭐야?');
    me.say(text, pointing);
    assert.equal(me.made(), '', text);
  }
  // Nor is it what a memo says.
  const memo = talk();
  memo.say('서류 심사 끝나면 메모 하나 추가해 줘');
  assert.deepEqual([memo.made(), memo.state.slot, memo.state.draft], ['', 'title', { kind: 'note', title: '', near: 'b' }]);
  const seat = talk();
  seat.say('서류 심사 끝난 다음 자리 배치 추가해 줘');
  assert.equal(seat.made(), '2 자리 배치');
  const named = talk();
  named.say('경력 조회 추가해 줘', [ring('b')]);
  assert.equal(named.made(), '2 경력 조회');
  // With no place either, a node that is pointed at does not make a name of it.
  for (const text of ['출고 직후 경력 조회 넣어 줘', '경력 조회 꼼꼼하게 넣어 줘']) { const me = talk(); me.say(text, [ring('b')]); assert.equal(me.made(), '', text); }
  // What says how is no part of a name that ends with its particle. Names that only look like such words stay.
  for (const [said, name] of [['경력 조회를 꼼꼼하게', '경력 조회'], ...['발송 전 확인', '배송 단계', '두 가지 맛 선택', '내가 할 일', '입사 평가서', '이용 안내서', '세금계산서 발행', '재고 보고', '하자 신고', '우리 가게', '산책 경로', '참고 문서', '회의 순서', '부서 이동', '지원자 메시지', '중간 점검', '고객 불만', '사진 보내기', '서류 무게', '문의 회신'].map(name => [name, name])]) {
    const me = talk();
    me.say('서류 심사 뒤에 ' + said + ' 추가해 줘');
    assert.equal(me.made(), '2 ' + name, said);
  }
});
