import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as core from './index.ts';
import {
  beginDialogue, cancelOpen, DIALOGUE_LIMITS, failAnswer, inTurn, openBundle, quotedNodes,
  recordAnswer, recordSaid, reopen, sendable, withdraw, type Dialogue,
} from './submarineDialogue.ts';

const turn = (text: string) => ({ text, rev: 3, allowed: true });

function sayAll(texts: readonly string[], dialogue = beginDialogue('b')): Dialogue {
  return texts.reduce((now, text) => recordSaid(now, turn(text)), dialogue);
}

test('CF-A01: 답 전에 네 번 덧붙여도 첫 질문과 목적이 남는다', () => {
  const texts = ['납기를 이틀 줄이려고 해', '어디부터 봐야 할까', '검사는 줄이면 안 돼', '외주는 빼고', '그럼 뭐가 제일 먼저야'];
  const d = sayAll(texts);
  assert.deepEqual(openBundle(d).turns.map(({ text }) => text), texts);
  assert.deepEqual(d.said.map(({ text }) => text), texts);
  assert.equal(d.v, 5);
});

test('CF-A02: 열 마디 중 여덟에 답한 뒤 나머지 두 마디를 묶는다', () => {
  const texts = Array.from({ length: 10 }, (_, i) => '말 ' + (i + 1));
  const d = sayAll(texts);
  const { turns, more } = openBundle(d);
  assert.deepEqual(turns.map(({ text }) => text), texts.slice(0, 8));
  assert.equal(more, 2);

  const answered = recordAnswer(d, { to: turns.map(({ id }) => id), text: '앞 여덟 마디 답', rev: 3 });
  assert.deepEqual(openBundle(answered).turns.map(({ text }) => text), texts.slice(8));
  assert.equal(openBundle(answered).more, 0);
  assert.deepEqual(answered.said.map(({ text }) => text), texts);
});

test('CF-A06: 긴 한글과 숫자, 공백을 잘라 물어도 조각을 이어 붙이면 원문과 같다', () => {
  const prefix = '  납기 12.5일\t' + '가'.repeat(988);
  const text = prefix + '123,456  \n한글 확인?\u00a0 ';
  const nodes = ['절단', '검수'];
  let d = recordSaid(beginDialogue('b'), { ...turn(text), nodes });
  assert.ok(text.length > DIALOGUE_LIMITS.piece);
  assert.ok(d.said.length > 1);
  assert.equal(d.said.map((piece) => piece.text).join(''), text);
  assert.ok(d.said.every((piece) => piece.text.length <= DIALOGUE_LIMITS.piece));
  assert.ok(d.said.every((piece) => piece.rev === 3 && piece.allowed));
  assert.ok(d.said.every((piece) => piece.nodes.join(',') === nodes.join(',')));
  assert.deepEqual(openBundle(d, 3000).turns.map((piece) => piece.text).join(''), text);

  const sent: string[] = [];
  while (openBundle(d).turns.length > 0) {
    const bundle = openBundle(d);
    const bundleText = bundle.turns.map((piece) => piece.text).join('');
    assert.ok(bundleText.length <= DIALOGUE_LIMITS.bundleChars);
    sent.push(bundleText);
    const answered = recordAnswer(d, { to: bundle.turns.map(({ id }) => id), text: '답변', rev: 3 });
    assert.notEqual(answered, d);
    d = answered;
  }
  assert.equal(sent.join(''), text);
  assert.equal(openBundle(d).more, 0);
});

test('CF-A06: 1,000자 경계 앞뒤의 이모지를 전송 조각 안에 보존한다', () => {
  const emoji = '😀';
  const tail = ' 이어지는 말';
  const cases = [
    { korean: '한'.repeat(998), firstEndsWithEmoji: true },
    { korean: '한'.repeat(999), firstEndsWithEmoji: false },
    { korean: '한'.repeat(1000), firstEndsWithEmoji: false },
  ];
  for (const { korean, firstEndsWithEmoji } of cases) {
    const text = korean + emoji + tail;
    const expected = firstEndsWithEmoji ? [korean + emoji, tail] : [korean, emoji + tail];
    const d = sayAll([text]);
    const pieces = d.said.map((piece) => piece.text);
    assert.deepEqual(pieces, expected);
    assert.equal(pieces.join(''), text);
    for (const piece of pieces) {
      assert.ok(piece.length <= DIALOGUE_LIMITS.piece);
      assert.equal(Buffer.from(piece, 'utf8').toString('utf8'), piece);
    }
    assert.deepEqual(openBundle(d).turns.map((piece) => piece.text), [expected[0]]);
    assert.deepEqual(openBundle(d, 3000).turns.map((piece) => piece.text), expected);
  }

  const exact = '한'.repeat(999) + ' ';
  assert.deepEqual(sayAll([exact]).said.map(({ text }) => text), [exact]);
  const exactNewLimit = sayAll(['한'.repeat(3000), '다음']);
  assert.deepEqual(openBundle(exactNewLimit, 3000).turns.map(({ text }) => text.length), [1000, 1000, 1000]);
  assert.equal(openBundle(exactNewLimit, 3000).more, 1);
});

test('CF-A06: 단독 서로게이트가 조각 경계나 끝에 있어도 원문을 모두 기록한다', () => {
  const beforeBoundary = '한'.repeat(999);
  const atBoundary = beforeBoundary + '한';
  const tail = ' 이어지는 말';
  for (const unit of ['\uD83D', '\uDE00']) {
    const cases = [
      [unit],
      [beforeBoundary + unit, tail],
      [atBoundary, unit + tail],
      [atBoundary, unit],
    ];
    for (const expected of cases) {
      const original = expected.join('');
      const pieces = sayAll([original]).said.map(({ text }) => text);
      assert.deepEqual(pieces, expected);
      assert.equal(pieces.join(''), original);
    }
  }
});

test('CF-B01/CF-B03: 사용자가 멈춘 말을 되살리고 사용자가 지운 말은 되살리지 않는다', () => {
  const d = sayAll(['연마를 도장 뒤로 옮기면 어떤 문제가 생길까?', '검사 순서는 유지한다']);
  const stopped = cancelOpen(d, 'stop');
  assert.deepEqual(stopped.said.map(({ state, cause, text }) => [state, cause, text]),
    d.said.map(({ text }) => ['stopped', 'stop', text]));
  assert.deepEqual(openBundle(stopped), { turns: [], more: 0 });

  const withdrawn = withdraw(stopped, 'u2');
  const reopened = reopen(withdrawn, ['u2', 'u1', 'u1']);
  assert.deepEqual(reopened.said.map(({ state, cause }) => [state, cause]), [['open', undefined], ['withdrawn', undefined]]);
  assert.deepEqual(openBundle(reopened).turns.map(({ text }) => text), [d.said[0].text]);
  assert.equal(reopen(reopened, ['u2']), reopened);
});

test('CF-B03/CF-F09: 명시 취소는 보낼 수 없고 실패한 말은 맥락으로 보낼 수 있다', () => {
  const d = sayAll(['포장을 출하 앞에서 빼면 어떨까?']);
  const cancelled = cancelOpen(d, 'cancel');
  const failed = failAnswer(d);
  assert.equal(cancelled.said[0].cause, 'cancel');
  assert.equal(sendable(cancelled.said[0]), false);
  assert.equal(sendable(failed.said[0]), true);
  assert.equal(failed.said[0].text, d.said[0].text);
  assert.deepEqual(openBundle(failed), { turns: [], more: 0 });
  assert.equal(failed.answers.length, 0);
});

test('CF-F09: 실패한 말은 이미 맥락에 있으므로 다시 묻기 동작에서 그대로 둔다', () => {
  const d = failAnswer(sayAll(['검사를 한 번으로 줄이면 어떤 위험이 있어?']));
  assert.equal(reopen(d, ['u1']), d);
  const again = recordSaid(d, turn('다시 물어봐 줘'));
  assert.equal(again.said[0].state, 'failed');
  assert.deepEqual(again.said.filter(sendable).map(({ id }) => id), ['u1', 'u2']);
  assert.deepEqual(openBundle(again).turns.map(({ id }) => id), ['u2']);
});

test('동의 전 발화는 중지 뒤 명시적으로 되살려도 제외한다', () => {
  const d = recordSaid(beginDialogue('b'), { ...turn('동의 전 말'), allowed: false });
  const stopped = cancelOpen(d, 'stop');
  assert.equal(reopen(stopped, [d.said[0].id]), stopped);
  assert.equal(sendable(stopped.said[0]), false);
  assert.deepEqual(openBundle(stopped), { turns: [], more: 0 });
});

test('첫 마디에 늦게 답해도 뒤에 이은 마디는 계속 기다린다', () => {
  const d = sayAll(['첫 질문', '후속 질문']);
  const answered = recordAnswer(d, { to: ['u1'], text: '첫 질문에 대한 답', rev: 3 });
  assert.deepEqual(answered.said.map(({ state }) => state), ['answered', 'open']);
  assert.deepEqual(openBundle(answered).turns.map(({ id }) => id), ['u2']);
  assert.deepEqual(inTurn(answered).map(({ id }) => id), ['u1', 'u2', 'a3']);
});

test('동의 전 발화는 순서를 지켜 기록하고 전송 묶음과 나머지 수에서 제외한다', () => {
  const initial = recordSaid(beginDialogue('b'), { ...turn('동의 전  '), allowed: false });
  const d = recordSaid(initial, turn('동의 후'));
  assert.deepEqual(d.said.map(({ text }) => text), ['동의 전  ', '동의 후']);
  assert.equal(sendable(d.said[0]), false);
  assert.deepEqual(openBundle(d).turns.map(({ id }) => id), ['u2']);
  assert.equal(openBundle(d).more, 0);
  assert.equal(recordAnswer(d, { to: ['u1'], text: '동의 전 발화에 대한 답', rev: 3 }), d);
});

test('보관 상한을 넘긴 뒤 첫 유효한 말과 답을 기다리는 말을 남긴다', () => {
  const preConsent = recordSaid(beginDialogue('b'), { ...turn('동의 전'), allowed: false, state: 'settled' });
  const first = recordSaid(preConsent, { ...turn('첫 유효한 말'), state: 'settled' });
  let d = recordSaid(first, turn('답을 기다리는 말'));
  for (let i = 0; i < 220; i++) {
    d = recordSaid(d, { ...turn('처리한 말 ' + i), state: 'settled' });
  }
  assert.equal(d.said.length, DIALOGUE_LIMITS.kept);
  assert.equal(d.dropped, 23);
  assert.deepEqual(d.said.slice(0, 3).map(({ id }) => id), ['u2', 'u3', 'u26']);
  assert.equal(d.said.at(-1)?.text, '처리한 말 219');
});

test('CF-F04: 본문 인용 답이 보관 상한을 넘어도 인용 노드 ID를 남긴다', () => {
  let d = recordSaid(beginDialogue('b'), { ...turn('이 메모에 뭐라고 적혀 있어?'), state: 'settled' });
  const local = { to: ['u1'], text: '로컬에서만 보이는 메모', rev: 3, quoted: ['메모', '메모'] };
  d = recordAnswer(d, local);
  assert.equal(d.said[0].state, 'settled');
  assert.deepEqual(d.answers[0].quoted, ['메모']);
  assert.deepEqual(quotedNodes(d), ['메모']);

  for (let i = 0; i < 220; i++) {
    d = recordSaid(d, turn('질문 ' + i));
    d = recordAnswer(d, { to: [d.said.at(-1)!.id], text: '답 ' + i, rev: 3 });
  }
  assert.equal(d.answers.length, 200);
  assert.equal(d.answers[0].text, '답 20');
  assert.ok(d.answers.every((answer) => answer.quoted === undefined));
  assert.deepEqual(quotedNodes(d), ['메모']);
  assert.deepEqual(quotedNodes(beginDialogue('b')), []);
});

test('말의 글자 한도를 넘기면 보관할 수 있는 것 중 오래된 말부터 뺀다', () => {
  const first = '첫'.repeat(1000);
  const pending = '열'.repeat(1000);
  const finished = '닫'.repeat(1000);
  let d = sayAll([first, pending]);
  d = recordAnswer(d, { to: ['u1'], text: '첫 답', rev: 3 });
  for (let i = 0; i < 45; i++) {
    d = recordSaid(d, { ...turn(finished), state: 'settled' });
  }
  assert.equal(d.said.reduce((sum, { text }) => sum + text.length, 0), DIALOGUE_LIMITS.keptChars);
  assert.equal(d.said.length, 40);
  assert.equal(d.dropped, 7);
  assert.deepEqual(d.said.slice(0, 3).map(({ id }) => id), ['u1', 'u2', 'u11']);
});

test('보관 상한보다 많은 말이 기다려도 버리지 않고 처리된 뒤 한도를 회복한다', () => {
  const text = '한'.repeat(DIALOGUE_LIMITS.keptChars + 1000);
  const d = sayAll([text]);
  assert.equal(d.said.map((piece) => piece.text).join(''), text);
  assert.equal(d.dropped, 0);
  const a = recordAnswer(d, { to: d.said.slice(0, 3).map(({ id }) => id), text: '답변', rev: 3 });
  assert.equal(a.dropped, 1);
  assert.equal(a.said.length, 40);
  assert.equal(a.said[0].id, 'u1');
});

test('취소·실패·철회 뒤의 답과 대상 일부가 무효인 답은 기록하지 않는다', () => {
  const d = sayAll(['취소할 질문', '두 번째 질문']);
  const answer = { to: ['u1'], text: '늦은 답', rev: 3, quoted: ['인용'] };
  const stopped = cancelOpen(d, 'cancel');
  const failed = failAnswer(d);
  const withdrawn = withdraw(d, 'u1');
  for (const current of [stopped, failed, withdrawn]) {
    assert.equal(recordAnswer(current, answer), current);
    assert.deepEqual(quotedNodes(current), []);
  }
  assert.equal(recordAnswer(withdrawn, { ...answer, to: ['u1', 'u2'] }), withdrawn);
  assert.equal(recordAnswer(d, { ...answer, to: ['unknown'] }), d);
  assert.equal(recordAnswer(d, { ...answer, to: [] }), d);
});

test('사용자가 말을 빼면 해당 답을 빼고 그동안 보호한 본문은 계속 보호한다', () => {
  const d = sayAll(['메모에 무엇이 적혀 있어?', '다른 질문']);
  const local = recordAnswer(d, { to: ['u1'], text: '로컬 인용', rev: 3, quoted: ['메모'] });
  const answered = recordAnswer(local, { to: ['u2'], text: '별개 답', rev: 3 });
  const withdrawn = withdraw(answered, 'u1');
  assert.equal(withdrawn.said[0].state, 'withdrawn');
  assert.equal(withdrawn.said[0].text, '');
  assert.equal(sendable(withdrawn.said[0]), false);
  assert.equal(withdrawn.v, answered.v + 1);
  assert.deepEqual(withdrawn.answers.map(({ id }) => id), ['a4']);
  assert.deepEqual(quotedNodes(withdrawn), ['메모']);
  assert.equal(withdraw(withdrawn, 'u1'), withdrawn);
});

test('공유 순번과 판본을 보존하며 입력 배열과 이전 상태를 바꾸지 않는다', () => {
  assert.equal(core.beginDialogue, beginDialogue);
  const begin = beginDialogue('b');
  assert.deepEqual(begin, { board: 'b', v: 0, next: 1, said: [], answers: [], dropped: 0, quoted: [] });
  const nodes = ['노드-1'];
  const d = recordSaid(begin, { ...turn('  한글\t42  '), nodes });
  const ids = ['u1'];
  const quoted = ['메모-1'];
  Object.freeze(d.said[0]);
  Object.freeze(d.said);
  Object.freeze(d.answers);
  Object.freeze(d.quoted);
  Object.freeze(d);
  const answered = recordAnswer(d, { to: ids, text: '답', nodes, rev: 4, quoted });
  nodes.push('노드-2');
  ids.push('u2');
  quoted.push('메모-2');
  quotedNodes(answered).push('메모-3');

  assert.deepEqual(d.said[0], { id: 'u1', state: 'open', text: '  한글\t42  ', nodes: ['노드-1'], rev: 3, allowed: true });
  assert.deepEqual(answered.answers[0], { id: 'a2', to: ['u1'], text: '답', nodes: ['노드-1'], rev: 4, quoted: ['메모-1'] });
  assert.deepEqual(quotedNodes(answered), ['메모-1']);
  assert.equal(answered.v, 2);
  const later = recordSaid(answered, turn('후속 질문'));
  assert.deepEqual(inTurn(later).map(({ id }) => id), ['u1', 'a2', 'u3']);
  assert.equal(later.next, 4);
  assert.equal(recordAnswer(later, { to: ['u1'], text: '중복 답', rev: 4 }), later);
});
