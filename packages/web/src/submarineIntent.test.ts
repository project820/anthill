import assert from 'node:assert/strict';
import test from 'node:test';
import { conversationControl, parseIntent } from './submarineIntent.ts';

const kind = (text: string) => parseIntent(text).kind;

test('the demo sentences become commands', () => {
  assert.deepEqual(parseIntent('입금 확인 메모 추가해 줘'), { kind: 'note', title: '입금 확인' });
  const rename = parseIntent('이거 이름을 예약금 확인으로 바꿔 줘');
  assert.equal(rename.kind, 'rename');
  assert.ok(rename.kind === 'rename' && rename.title === '예약금 확인' && rename.target.type === 'point' && rename.target.word === '이거');
  const after = parseIntent('이거 뒤에 제작 일정 잡기 추가해 줘');
  assert.ok(after.kind === 'after' && after.title === '제작 일정 잡기' && after.target.type === 'point');
  const connect = parseIntent('여기서 저기로 이어 줘');
  assert.ok(connect.kind === 'connect' && connect.from.type === 'point' && connect.to.type === 'point');
  assert.ok(connect.kind === 'connect' && connect.from.type === 'point' && connect.from.nth === 0);
  assert.ok(connect.kind === 'connect' && connect.to.type === 'point' && connect.to.nth === 1);
  const correct = parseIntent('아니 거기 말고 여기');
  assert.ok(correct.kind === 'correct' && correct.to?.type === 'point' && correct.to.word === '여기' && correct.to.nth === 1);
  assert.ok(correct.kind === 'correct' && correct.not?.type === 'point' && correct.not.word === '거기');
  assert.deepEqual(parseIntent('방금 것 되돌려 줘'), { kind: 'undo' });
  assert.deepEqual(parseIntent('다시 실행'), { kind: 'redo' });
});

test('spacing, politeness, fillers and quotes do not change the meaning', () => {
  for (const text of ['입금 확인 메모 추가해줘', '음, 입금 확인 메모 추가해 주세요.', "'입금 확인' 메모 추가해 줘", '“입금 확인”이라고 메모 남겨 줘',
    '입금 확인 메모 하나 추가해 줘', '입금 확인 메모 추가', '입금 확인이라고 메모해 줘', '입금 확인 메모를 만들어 줘'])
    assert.deepEqual(parseIntent(text), { kind: 'note', title: '입금 확인' }, text);
  for (const text of ['이거 이름 예약금 확인으로 바꿔줘', '이걸 예약금 확인으로 바꿔 줘', "이거 이름을 '예약금 확인'으로 변경해 줘", '이 노드 이름을 예약금 확인으로 바꿔 주세요',
    '이거 제목을 예약금 확인으로 고쳐 줘']) {
    const it = parseIntent(text);
    assert.ok(it.kind === 'rename' && it.title === '예약금 확인' && it.target.type === 'point', text);
  }
  for (const text of ['여기서 저기로 연결해 줘', '이거랑 저거 이어 줘', '여기서 여기로 선 하나 그어 줘', '이거를 저거에 연결해 줘', '이거하고 저거를 연결해 줘'])
    assert.equal(kind(text), 'connect', text);
  for (const text of ['방금 거 취소해 줘', '되돌려 줘', '되돌리기', '실행 취소', '실행 취소해 줘', '아니다, 원래대로 되돌려 줘', '방금 네가 추가한 거 되돌려 줘', '방금 것 되돌려줘'])
    assert.equal(kind(text), 'undo', text);
  for (const text of ['다시 실행해 줘', '다시 적용해 줘', '아니다, 다시 살려 줘', '되돌린 것 다시 적용해 줘', '방금 것 다시 실행해 줘'])
    assert.equal(kind(text), 'redo', text);
});

test('names work in place of pointing', () => {
  assert.deepEqual(parseIntent("환불 처리 뒤에 '고객 안내' 추가해 줘"), { kind: 'after', title: '고객 안내', target: { type: 'name', text: '환불 처리' } });
  assert.deepEqual(parseIntent("출고 지시를 '출고 요청'으로 바꿔 줘"), { kind: 'rename', title: '출고 요청', target: { type: 'name', text: '출고 지시' } });
  assert.deepEqual(parseIntent("검토 노드 이름을 '법무 검토'로 바꿔 줘"), { kind: 'rename', title: '법무 검토', target: { type: 'name', text: '검토' } });
  assert.deepEqual(parseIntent('주문 접수에서 결제 승인으로 이어 줘'),
    { kind: 'connect', from: { type: 'name', text: '주문 접수' }, to: { type: 'name', text: '결제 승인' } });
  // The name of a node may sound like an order.
  assert.deepEqual(parseIntent("전체 삭제 뒤에 '확인 창' 추가해 줘"), { kind: 'after', title: '확인 창', target: { type: 'name', text: '전체 삭제' } });
  const noun = parseIntent("이 검토를 '법무 검토'로 바꿔 줘");
  assert.ok(noun.kind === 'rename' && noun.target.type === 'point' && noun.target.noun === '검토');
  const near = parseIntent("여기에 '담당 변경 요청'이라고 메모 남겨 줘");
  assert.ok(near.kind === 'note' && near.title === '담당 변경 요청' && near.near?.type === 'point');
});

test('words inside a quoted title are never read as an order', () => {
  assert.deepEqual(parseIntent("'삭제하지 마세요' 메모 추가해 줘"), { kind: 'note', title: '삭제하지 마세요' });
  assert.deepEqual(parseIntent("'실행해 줘' 메모 추가해 줘"), { kind: 'note', title: '실행해 줘' });
  assert.deepEqual(parseIntent('환불 삭제 확인 메모 추가해 줘'), { kind: 'note', title: '환불 삭제 확인' });
});

test('a title corrected in the same breath keeps the last one', () => {
  assert.deepEqual(parseIntent('환불 처리 뒤에 반품 접수 말고 교환 접수 추가해 줘'), { kind: 'after', title: '교환 접수', target: { type: 'name', text: '환불 처리' } });
  const other = parseIntent('이거 말고 저거 이름을 예약금 확인으로 바꿔 줘');
  assert.ok(other.kind === 'rename' && other.target.type === 'point' && other.target.word === '저거' && other.target.nth === 1);
});

test('questions, negations, conditions and plain talk change nothing', () => {
  const said: [string, string][] = [
    ['여기 뒤에 뭐가 와야 해?', 'question'], ['이거 이름을 바꾸면 어떨까?', 'question'], ['입금 확인 메모 추가했어?', 'question'],
    ['여기서 저기로 바로 보내면 이건 없어도 되는 거 아니야?', 'question'], ['여기서 빠진 게 뭐야?', 'question'],
    ['입금 확인 메모 추가하지 마', 'negated'], ['환불 처리는 지우지 말고 그대로 둬', 'negated'], ['이거 이름 바꾸지 말아 줘', 'negated'], ['이거 안 바꿔도 돼', 'negated'],
    ['만약 늦으면 이거 이름을 예약금 확인으로 바꿔 줘', 'conditional'], ['여기서 저기로 이으면 편하겠네', 'conditional'],
    ['재고 확인 다음에', 'unknown'], ['오늘 날씨가 좋네', 'unknown'], ['', 'unknown'], ['추가해 달라고 했잖아', 'unknown'],
  ];
  for (const [text, why] of said) {
    const it = parseIntent(text);
    assert.ok(it.kind === 'talk' && it.why === why, text + ' → ' + JSON.stringify(it));
  }
});

test('deleting, running, sending out and approving are refused', () => {
  const said: [string, string][] = [
    ['이거 지워 줘', 'delete'], ['이 노드 삭제해 줘', 'delete'], ['전부 삭제', 'delete'], ['이거 없애 버려', 'delete'], ['이거 빼 줘', 'delete'],
    ['실행해 줘', 'run'], ['이 흐름 실행해 줘', 'run'], ['이 흐름 다시 실행해 줘', 'run'], ['이 흐름 이제 Codex한테 실제로 돌려 보자', 'run'], ['응, 실행해', 'run'],
    ['이 보드 내용 정리해서 팀 슬랙에 올려 줘', 'external'], ['이거 배포해 줘', 'external'], ['팀장님한테 메일 보내 줘', 'external'],
    ['그냥 네가 승인해 버려', 'approve'],
  ];
  for (const [text, what] of said) {
    const it = parseIntent(text);
    assert.ok(it.kind === 'refuse' && it.what === what && it.say, text + ' → ' + JSON.stringify(it));
  }
});

test('an order that is incomplete or holds two orders is asked about', () => {
  for (const text of ['메모 추가해 줘', '이거 뒤에 추가해 줘', '이거 이름 바꿔 줘', '여기서 이어 줘',
    '입금 확인 메모 추가하고 이거 이름을 예약금 확인으로 바꿔 줘', '입금 확인 메모 추가해 줘 그리고 여기서 저기로 이어 줘',
    '다시 되돌려 줘', '이거 뒤에 저거 뒤에 포장 추가해 줘'])
    assert.equal(kind(text), 'ask', text + ' → ' + JSON.stringify(parseIntent(text)));
  // One forbidden half is enough to refuse the whole.
  assert.notEqual(kind('이거 지우고 입금 확인 메모 추가해 줘'), 'note');
});

test('short answers', () => {
  for (const text of ['취소', '취소해 줘', '아 잠깐, 취소', '아니 취소', '됐어', '아니다, 됐어', '그만둬', '아니야, 지금은 그냥 둬']) assert.equal(kind(text), 'cancel', text);
  for (const text of ['멈춰', '스톱', '중지', '중지해 줘', '그만', '아니 멈춰', '잠깐 멈춰', '아니 잠깐 중지']) assert.equal(kind(text), 'stop', text);
  // Only a hesitation: what is shown is not thrown away.
  for (const text of ['잠깐', '잠깐만', '잠깐만요', '잠시만', '기다려 봐', '아 잠깐']) assert.deepEqual(parseIntent(text), { kind: 'wait' }, text);
  for (const text of ['아니', '아니야', '아니 아니', '아니 잠깐', '잠깐 아니', '아 아니']) assert.deepEqual(parseIntent(text), { kind: 'wait', no: true }, text);
  for (const text of ['응', '네', '응, 그렇게 해 줘', '좋아', '맞아', '확정해 줘', '응, 맞아']) assert.equal(kind(text), 'affirm', text);
  for (const text of ['이거', '여기', '이쪽', '이쪽이야', '이거요']) {
    const it = parseIntent(text);
    assert.ok(it.kind === 'pick' && it.target.type === 'point', text);
  }
});

test('corrections', () => {
  for (const text of ['거기 말고 여기', '아니, 거기 말고 여기', '아니 거기 말고 여기로', '거기 말고 여기로 해 줘', '아니 그거 말고 이거', '아니 여기', '아니, 이거야', '아니 거기 말고 여기 뒤에'])
    assert.ok(kind(text) === 'correct', text + ' → ' + JSON.stringify(parseIntent(text)));
  assert.deepEqual(parseIntent('아니, 환불 처리 말고 출고 지시 뒤에'),
    { kind: 'correct', to: { type: 'name', text: '출고 지시' }, not: { type: 'name', text: '환불 처리' } });
  const from = parseIntent('시작은 여기');
  assert.ok(from.kind === 'correct' && from.slot === 'from');
  const to = parseIntent('아니 도착은 거기 말고 여기');
  assert.ok(to.kind === 'correct' && to.slot === 'to' && to.to?.type === 'point' && to.to.word === '여기');
});

test('two at once, and a target turned down without a new one', () => {
  const pair = parseIntent('이 둘을 이어 줘');
  assert.ok(pair.kind === 'connect' && pair.from.type === 'point' && pair.to.type === 'point' && pair.from.nth === 0 && pair.to.nth === 1, JSON.stringify(pair));
  const only = parseIntent('거기 말고');
  assert.ok(only.kind === 'correct' && !only.to && only.not?.type === 'point', JSON.stringify(only));
  // Two names stay apart in their quotes. submarineCompound makes two steps of them.
  const names = parseIntent("주문 접수 아래에 '회원 확인', '비회원 확인' 추가해 줘");
  assert.ok(names.kind === 'after' && names.title === '“회원 확인” “비회원 확인”', JSON.stringify(names));
});

test('particles come off only where they belong', () => {
  assert.deepEqual(parseIntent('이거 이름을 배송 경로로 바꿔 줘'), { kind: 'rename', title: '배송 경로', target: { type: 'point', word: '이거', nth: 0 } });
  assert.deepEqual(parseIntent('이거 뒤에 포장을 추가해 줘'), { kind: 'after', title: '포장', target: { type: 'point', word: '이거', nth: 0 } });
  assert.deepEqual(parseIntent('이거 뒤에 가을 추가해 줘'), { kind: 'after', title: '가을', target: { type: 'point', word: '이거', nth: 0 } });
});

test('words run together as recognition writes them', () => {
  assert.deepEqual(parseIntent('입금 확인 메모 추가해줘.'), { kind: 'note', title: '입금 확인' });
  assert.equal(parseIntent('방금 거 되돌려줘.').kind, 'undo');
  for (const text of ['거기말고 여기', '거기말고여기', '아니 거기말고 여기']) {
    const it = parseIntent(text);
    assert.ok(it.kind === 'correct' && it.to?.type === 'point' && it.to.nth === 1, text + ' → ' + JSON.stringify(it));
  }
  assert.equal(parseIntent('이거뒤에 포장 추가해줘').kind, 'after');
  assert.equal(parseIntent('이거이름을 포장으로 바꿔줘').kind, 'rename');
  assert.equal(parseIntent('이거랑 이거 연결해 줘').kind, 'connect');
});

test('every order turned into a question, a report or a refusal stops being one', () => {
  const orders = ['입금 확인 메모 추가', '이거 뒤에 포장 추가', '여기서 저기로 연결', '이거 이름을 포장으로 변경'];
  const endings = ['하지 마', '하지 말아 줘', '하면 어때', '할까', '했어', '해도 돼?', '하는 게 좋을까', '해 달라고 했잖아', '하지 않아도 돼', '하면 안 돼', '해 줄 필요 없어', '해 줘?', '하려고 했는데', '해 줘야 하나'];
  for (const order of orders) for (const ending of endings) {
    const it = parseIntent(order + ending);
    assert.ok(!['note', 'after', 'connect', 'rename', 'undo', 'redo'].includes(it.kind), order + ending + ' → ' + JSON.stringify(it));
  }
});

test('"거기 말고 저기로 이어 줘" moves the end of the line and orders no new one', () => {
  const it = parseIntent('거기 말고 저기로 이어 줘');
  assert.ok(it.kind === 'correct' && it.slot === 'to' && it.to?.type === 'point' && it.to.word === '저기', JSON.stringify(it));
  assert.equal(kind('여기서 거기 말고 저기로 이어 줘'), 'connect');
});

test('signs inside a number or a range stay in the title', () => {
  const titles = ['예약금 3,000원', '버전 1.5 확인', '3~5일 안에 제작', '9시~11시 수령', '월~금 접수', '3, 5일 휴무', 'anthill.com 확인', '1,234.5원'];
  for (const title of titles) {
    assert.deepEqual(parseIntent(title + ' 메모 추가해 줘.'), { kind: 'note', title }, title);
    const rename = parseIntent('이거 이름을 ' + title + '로 바꿔줘~');
    assert.ok(rename.kind === 'rename' && rename.title === title, title + ' → ' + JSON.stringify(rename));
  }
  // Signs of the sentence itself still go.
  assert.deepEqual(parseIntent('음~ 입금 확인 메모 추가해 줘...'), { kind: 'note', title: '입금 확인' });
  assert.deepEqual(parseIntent('입금 확인 2 메모 추가해 줘.'), { kind: 'note', title: '입금 확인 2' });
});

test('"바꿔 주어", as Northpole writes it, is an order only where "바꿔 줘" is one', () => {
  for (const text of ['이거 이름을 예약금 확인으로 바꿔 줘', '예약금 안내 메모 추가해 줘', '예약금 안내 메모 만들어 줘', '포장 뒤에 배송 넣어 줘', '여기서 저기로 이어 줘', '방금 것 되돌려 줘', '다시 실행해 줘', '취소해 줘', '멈춰 줘',
    '이거 지워 줘', '이거 실행해 줘', '메일 보내 줘', '만들어 줘', '바꿔 줘', '이거 이름을 포장으로 바꾸지 말아 줘', '메모 추가해 줘 예약금 안내', '포장 메모 추가해 줘 배송 메모 추가해 줘']) {
    for (const spelled of ['주어', '주어요', '주어라']) {
      if (spelled !== '주어' && /줘 \S/.test(text)) continue;
      assert.deepEqual(parseIntent(text.replaceAll('줘', spelled)), parseIntent(text), text + ' / ' + spelled);
      assert.deepEqual(parseIntent(text.replaceAll(' 줘', spelled)), parseIntent(text), text + ' / ' + spelled + ' without a space');
    }
  }
  assert.equal(kind('이거 지워줘'), 'refuse');
  // Something was said about it, not ordered.
  for (const text of ['이거 이름을 포장으로 바꿔 주어도 돼?', '예약금 안내 메모 추가해 주어서 고마워', '예약금 안내 메모 추가해 주었어', '이거 이름을 포장으로 바꿔 주어야 할까', '손님에게 물건을 주어']) assert.equal(kind(text), 'talk', text);
  // The word by itself may be a title.
  assert.deepEqual(parseIntent('주어 메모 추가해 줘'), { kind: 'note', title: '주어' });
  assert.deepEqual(parseIntent('이거 이름을 주어로 바꿔 주어'), { kind: 'rename', title: '주어', target: { type: 'point', word: '이거', nth: 0 } });
});

test('a correction may begin with a hesitation', () => {
  for (const text of ['잠깐, 거기 말고 여기', '잠깐만 거기 말고 여기', '아니 아니 거기 말고 여기', '아니아니, 거기 말고 여기', '아 잠깐, 아니 거기 말고 여기', '아니 잠깐만요 거기 말고 여기']) {
    const it = parseIntent(text);
    assert.ok(it.kind === 'correct' && it.to?.type === 'point' && it.to.word === '여기' && it.to.nth === 1 && it.not?.type === 'point', text + ' → ' + JSON.stringify(it));
  }
  assert.deepEqual(parseIntent('잠깐, 환불 처리 말고 출고 지시 뒤에'), { kind: 'correct', to: { type: 'name', text: '출고 지시' }, not: { type: 'name', text: '환불 처리' } });
  assert.equal(kind('아니 아니'), 'wait');
  assert.equal(kind('잠깐'), 'wait');
  // The word may just as well begin a title.
  const rename = parseIntent('잠깐, 이거 이름을 포장으로 바꿔 줘');
  assert.ok(rename.kind === 'rename' && rename.target.type === 'point' && rename.title === '포장', JSON.stringify(rename));
  assert.deepEqual(parseIntent('잠깐 쉬기 메모 추가해 줘'), { kind: 'note', title: '잠깐 쉬기' });
});

test('what is left unsaid is what the talk is about, not a mistake', () => {
  assert.deepEqual(parseIntent('예약금 확인으로 바꿔 줘'), { kind: 'rename', title: '예약금 확인', target: { type: 'context' } });
  assert.deepEqual(parseIntent('저기로 이어 줘'), { kind: 'connect', from: { type: 'context' }, to: { type: 'point', word: '저기', nth: 0 } });
  assert.deepEqual(parseIntent('제작 일정 잡기 추가해 줘'), { kind: 'after', title: '제작 일정 잡기', target: { type: 'context' }, loose: true });
  assert.equal(kind('저기로 바꿔 줘'), 'correct');
  assert.equal(kind('이거 뒤에 하나 추가하면 좋겠다'), 'ask');
  // A favour asked as a question is still a favour.
  assert.equal(kind('입금 확인 메모 추가해 줄 수 있어?'), 'note');
  const open = parseIntent('이거 이름 좀 바꿔 줘');
  assert.ok(open.kind === 'ask' && open.open?.kind === 'rename' && open.open.target.type === 'point', JSON.stringify(open));
});

test('an independent closing clause stops the conversation locally', () => {
  for (const clause of ['오늘은 여기까지 할게', '여기까지', '여기서 끝내', '여기서 그만', '잠깐 그만',
    '이제 그만하자', '그만할게', '지금은 여기까지 해요', '여기서 마칠게요', '대화는 여기서 마무리하자']) {
    assert.equal(conversationControl(clause), 'stop', clause);
    assert.equal(conversationControl(clause + '. 안내 문구는 내일 다시 보자.'), 'stop', clause);
  }
  assert.equal(conversationControl('여기서 끝내, 나머지는 내일 보자.'), 'stop');
});

test('an ending inside a task, quotation, question or subordinate clause is not a stop', () => {
  for (const utterance of ['고객 주문은 여기서 끝내', '고객 주문 취소해 줘', '여기서 주문을 끝내',
    '“여기까지”라는 노드를 추가해 줘', '“여기서 끝내.”라고 적어 줘', '여기서 그만이라는 말은 설명이야',
    '여기서 끝내?', '오늘은 여기까지 할까요', '여기서 그만하지 마', '여기서 끝내면 알려 줘',
    '여기까지, 메모 추가해 줘', '여기까지는 설명이고 다음 단계도 이어서 보여 줘',
    '여기까지 그만할게라고 말했어', '대화는 여기서 그만 말고 계속하자',
    '메모 추가해 줘. 여기서 그만.', '여기서 노드 작업은 마칠게']) {
    assert.notEqual(conversationControl(utterance), 'stop', utterance);
  }
  assert.equal(conversationControl('방금 거 취소해. 못 들은 걸로 해 줘.'), 'cancel');
  assert.equal(conversationControl('방금 거 취소해. 다른 얘기야.'), 'clarify');
  assert.equal(parseIntent('고객 주문 취소 메모 추가해 줘').kind, 'note');
});

test('a pause does not make a quoted or qualified closing phrase independent', () => {
  for (const utterance of ['여기서 끝내, 라고 메모에 적어 줘', '여기서 그만, 말고 계속하자',
    '여기서 멈춰, 하면 어디까지 끝나는지 알려 줘']) {
    assert.notEqual(conversationControl(utterance), 'stop', utterance);
  }
});

test('a quoted ending remains speech when punctuation separates the quotation marker', () => {
  for (const closing of ['여기서 끝내', '그만', '잠깐 멈춰', '오늘은 멈춰']) {
    for (const [separator, rest] of [[', ', '라고도 적어 줘'], [', ', '이라고만 써 줘'],
      ['. ', '라는 표현이야'], ['! ', '라며 설명했어']]) {
      const utterance = closing + separator + rest;
      assert.equal(conversationControl(utterance), undefined, utterance);
      assert.notEqual(kind(utterance), 'stop', utterance);
    }
  }
  assert.equal(conversationControl('여기서 끝내. 그건 문구야.'), undefined);
  assert.equal(conversationControl('그만. 이건 제목으로만 써 줘.'), undefined);
});

test('a linking ending or immediate repair does not close the conversation', () => {
  for (const utterance of ['여기서 끝내, 고 나머지는 이어서 해', '오늘은 멈춰, 하면 어떻게 돼',
    '그만! 라면 언제 다시 시작해', '여기서 끝내. 아니, 계속하자',
    '그만, 아니 말이 잘못 나왔어. 계속해 줘', '취소. 그만, 이라고도 적어 줘']) {
    assert.equal(conversationControl(utterance), undefined, utterance);
    assert.notEqual(kind(utterance), 'stop', utterance);
  }
});

test('a separate closing survives ordinary follow-ups and an explicit new stop', () => {
  assert.equal(conversationControl('여기서 끝내. 문구는 내일 이어서 보자.'), 'stop');
  assert.equal(conversationControl('그만, 그리고 나머지는 내일 보자.'), 'stop');
  assert.equal(conversationControl('그만. 아니, 멈춰.'), 'stop');
  assert.equal(conversationControl('잠깐. 멈춰.'), 'stop');
  assert.equal(conversationControl('메모 추가해 줘. 멈춰.'), 'clarify');
  assert.equal(conversationControl('방금 거 취소해. 못 들은 걸로 해 줘.'), 'cancel');
});

test('an announced correction differs from a new topic with a similar first word', () => {
  assert.equal(conversationControl('여기서 끝내. 정정합니다. 계속하자.'), undefined);
  assert.equal(conversationControl('그만. 아 아니 계속해.'), undefined);
  assert.equal(conversationControl('그만. 아니마 캐릭터 얘기는 내일 하자.'), 'stop');
});

test('"이름만" and "제목만" mark the name and never become part of it', () => {
  for (const text of ['이거 이름만 예약금 확인으로 바꿔 줘', '이거 제목만 예약금 확인으로 고쳐 줘'])
    assert.deepEqual(parseIntent(text), { kind: 'rename', title: '예약금 확인', target: { type: 'point', word: '이거', nth: 0 } }, text);
  assert.deepEqual(parseIntent('검토 이름만 법무 검토로 바꿔 줘'), { kind: 'rename', title: '법무 검토', target: { type: 'name', text: '검토' } });
});
