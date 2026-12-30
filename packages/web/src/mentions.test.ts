/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RoomState } from '@aflow/core';
import {
  findMention, insertMentionTrigger, mentionOptions, mentionOnlyStatus, placeMentionPopup, replaceMention, mentionKeyAction, trackMentionBoundaries,
} from './mentions.ts';

const room: RoomState = {
  enabled: true,
  owner: false,
  self: { id: 'me', name: '다솜' },
  members: [{ id: 'owner', name: '소유자' }, { id: 'me', name: '다솜' }],
};

test('커서의 멘션은 이메일과 선택 범위를 제외하고 입력 중인 토큰만 읽는다', () => {
  assert.deepEqual(findMention('(@다솜) 확인', 3), { start: 1, end: 4, query: '다' });
  assert.deepEqual(findMention('😀 @Codex', 7), { start: 3, end: 9, query: 'Cod' });
  assert.deepEqual(findMention('다음 @', 4), { start: 3, end: 4, query: '' });
  assert.equal(findMention('다음 @다솜 확인', 6, 8), undefined);
  assert.equal(findMention('@다솜 확인', 5), undefined);
  for (const value of ['name@example.com', 'first.last+work@example.com', '한글@예시', '@@Codex']) {
    assert.equal(findMention(value, value.indexOf('@') + 2), undefined, value);
  }
});

test('공유 참여자와 AI는 각각 표시하고 검색은 대소문자와 한글 정규형을 구별하지 않는다', () => {
  assert.deepEqual(mentionOptions(room, '').map(({ name, kind }) => [name, kind]), [
    ['다솜', 'member'], ['소유자', 'member'], ['Codex', 'agent'], ['Claude', 'agent'], ['Grok', 'agent'],
  ]);
  assert.deepEqual(mentionOptions(room, '다'.normalize('NFD')).map(({ id }) => id), ['member:me']);
  assert.deepEqual(mentionOptions(room, 'DEX').map(({ id }) => id), ['agent:Codex']);
  assert.deepEqual(mentionOptions(room, 'agent'), []);
});

test('개인 보드에서는 서버가 확인한 본인과 에이전트 이름만 제시한다', () => {
  const privateRoom = { ...room, enabled: false };
  const agents = ['agent:Codex', 'agent:Claude', 'agent:Grok'];
  assert.deepEqual(mentionOptions(privateRoom, '').map(({ id }) => id), ['member:me', ...agents]);
  assert.deepEqual(mentionOptions({ ...privateRoom, paused: true }, '소유자'), []);
  assert.deepEqual(mentionOptions(undefined, '').map(({ id }) => id), agents);
  assert.equal(mentionOnlyStatus(privateRoom), '개인 보드 · 이름만 삽입');
  assert.equal(mentionOnlyStatus({ ...privateRoom, paused: true }), '공유 중지 · 이름만 삽입');
  assert.equal(mentionOnlyStatus(undefined), '공유 상태 미확인 · 이름만 삽입');
  assert.equal(mentionOnlyStatus(room), undefined);
});

test('로컬 보드에서 소유자와 모델은 실제 멘션 후보로 표시된다', () => {
  const owner = { id: 'owner', name: '소유자' };
  const local: RoomState = { enabled: true, local: true, locked: false, owner: true, self: owner, members: [owner] };
  assert.deepEqual(mentionOptions(local, '').map(({ id }) => id), ['member:owner', 'agent:Codex', 'agent:Claude', 'agent:Grok']);
  assert.equal(mentionOnlyStatus(local), undefined);
});

test('담당 후보 선택은 기존 값 전체를 교체하고 @agent는 담당에서만 제시한다', () => {
  const value = '기존 담당 @Cl';
  const match = findMention(value, value.length)!;
  assert.deepEqual(replaceMention(value, match, 'Claude', 'assignee'), { value: '@Claude', caret: 7 });
  assert.deepEqual(replaceMention(value, match, '다솜', 'assignee'), { value: '@다솜', caret: 3 });
  assert.deepEqual(mentionOptions(undefined, 'AGENT', 'assignee').map(({ name }) => name), ['agent']);
  assert.deepEqual(mentionOptions(room, 'AGENT'), []);
  assert.deepEqual(replaceMention(value, match, 'agent', 'assignee'), { value: '@agent', caret: 6 });
});

test('멘션 선택은 커서 뒤의 토큰까지 교체하고 본문의 공백과 문장 부호를 보존한다', () => {
  const value = '첫 줄 @Codx  기존 본문';
  const match = findMention(value, 7)!;
  assert.deepEqual(replaceMention(value, match, 'Codex'), { value: '첫 줄 @Codex  기존 본문', caret: 11 });
  const punctuated = '(@다만), 확인';
  assert.deepEqual(replaceMention(punctuated, findMention(punctuated, 3)!, '다솜'), {
    value: '(@다솜), 확인', caret: 4,
  });
  assert.deepEqual(replaceMention('@Co', findMention('@Co', 3)!, 'Codex'), { value: '@Codex ', caret: 7 });
});

test('본문 앞에서 새 @를 선택하면 기존 글자가 그대로 남는다', () => {
  const value = '@검토해주세요';
  const boundaries = trackMentionBoundaries({ value: '검토해주세요', start: 0, end: 0 }, value, 1);
  const match = findMention(value, 1, 1, boundaries)!;
  assert.deepEqual(replaceMention(value, match, 'Codex'), { value: '@Codex 검토해주세요', caret: 7 });
  assert.equal(findMention(value, 2, 2, boundaries), undefined);
});

test('새 @ 뒤에서 영문 검색어를 입력하거나 커서를 옮겨도 기존 본문을 교체하지 않는다', () => {
  const tail = 'Co는 기존 본문';
  let value = '@' + tail;
  let boundaries = trackMentionBoundaries({ value: tail, start: 0, end: 0 }, value, 1);
  for (const [offset, letter] of ['C', 'o', 'd'].entries()) {
    const start = offset + 1;
    const next = value.slice(0, start) + letter + value.slice(start);
    boundaries = trackMentionBoundaries({ value, start, end: start }, next, start + 1, boundaries);
    value = next;
  }
  assert.deepEqual(findMention(value, 4, 4, boundaries), { start: 0, end: 4, query: 'Cod' });
  const match = findMention(value, 2, 2, boundaries)!;
  assert.deepEqual(replaceMention(value, match, 'Codex'), { value: '@Codex Co는 기존 본문', caret: 7 });
});

test('붙여넣기로 넣은 멘션은 선택한 범위만 덮고 붙여넣기 전 뒷부분은 그대로 둔다', () => {
  const value = '앞 @Co확인';
  const boundaries = trackMentionBoundaries({ value: '앞 삭제확인', start: 2, end: 4 }, value, 5);
  assert.deepEqual(replaceMention(value, findMention(value, 5, 5, boundaries)!, 'Codex'), {
    value: '앞 @Codex 확인', caret: 9,
  });
});

test('앞쪽 멘션을 교체한 뒤에도 뒤에서 새로 연 멘션의 본문이 보존된다', () => {
  const original = '검토 및 확인';
  const first = '@' + original;
  let boundaries = trackMentionBoundaries({ value: original, start: 0, end: 0 }, first, 1);
  const start = first.indexOf('확인');
  const second = first.slice(0, start) + '@' + first.slice(start);
  boundaries = trackMentionBoundaries({ value: first, start, end: start }, second, start + 1, boundaries);
  const match = findMention(second, 1, 1, boundaries)!;
  const chosen = replaceMention(second, match, 'Codex');
  boundaries = trackMentionBoundaries({ value: second, ...match }, chosen.value, chosen.caret, boundaries);
  const nextCaret = chosen.value.indexOf('@확인') + 1;
  const next = findMention(chosen.value, nextCaret, nextCaret, boundaries)!;
  assert.deepEqual(replaceMention(chosen.value, next, '다솜'), { value: '@Codex 검토 및 @다솜 확인', caret: 16 });
});

test('한글 IME가 검색어를 교체하거나 취소해도 본문과 검색어의 경계를 지킨다', () => {
  const tail = '검토해주세요';
  const at = '@' + tail;
  let boundaries = trackMentionBoundaries({ value: tail, start: 0, end: 0 }, at, 1);
  const interim = '@ㄷ' + tail;
  boundaries = trackMentionBoundaries({ value: at, start: 1, end: 1 }, interim, 2, boundaries);
  const committed = '@다' + tail;
  boundaries = trackMentionBoundaries({ value: interim, start: 2, end: 2 }, committed, 2, boundaries);
  assert.deepEqual(findMention(committed, 2, 2, boundaries), { start: 0, end: 2, query: '다' });
  assert.deepEqual(replaceMention(committed, findMention(committed, 2, 2, boundaries)!, '다솜'), {
    value: '@다솜 검토해주세요', caret: 4,
  });
  boundaries = trackMentionBoundaries({ value: committed, start: 2, end: 2 }, at, 1, boundaries);
  assert.deepEqual(findMention(at, 1, 1, boundaries), { start: 0, end: 1, query: '' });
});

test('기존 멘션을 편집하면 커서 뒤에 남은 기존 멘션 글자도 함께 교체한다', () => {
  const value = '@Coddx 답변';
  const boundaries = trackMentionBoundaries({ value: '@Codx 답변', start: 3, end: 3 }, value, 4);
  assert.deepEqual(replaceMention(value, findMention(value, 4, 4, boundaries)!, 'Codex'), {
    value: '@Codex 답변', caret: 7,
  });
});

test('트리거를 커서에 삽입할 때 앞 단어와 선택되지 않은 본문을 보존한다', () => {
  assert.deepEqual(insertMentionTrigger('앞뒤', 1), { value: '앞 @ 뒤', caret: 3 });
  assert.deepEqual(insertMentionTrigger('앞 버림 뒤', 2, 4), { value: '앞 @ 뒤', caret: 3 });
  assert.deepEqual(insertMentionTrigger('확인', 2), { value: '확인 @', caret: 4 });
  assert.deepEqual(insertMentionTrigger('확인 @', 4), { value: '확인 @', caret: 4 });
});

test('열린 멘션 목록은 방향키로 이동하고 전송보다 먼저 후보를 선택한다', () => {
  assert.equal(mentionKeyAction({ key: 'ArrowDown' }, 'results', true), 'next');
  assert.equal(mentionKeyAction({ key: 'ArrowUp' }, 'results', true), 'previous');
  assert.equal(mentionKeyAction({ key: 'Enter' }, 'results', true), 'select');
  assert.equal(mentionKeyAction({ key: 'Enter', repeat: true }, 'results', true), 'consume');
  assert.equal(mentionKeyAction({ key: 'Enter', shiftKey: true }, 'results', true), undefined);
  assert.equal(mentionKeyAction({ key: 'ArrowDown' }, 'empty', true), undefined);
  assert.equal(mentionKeyAction({ key: 'Escape' }, 'empty', true), 'dismiss');
  assert.equal(mentionKeyAction({ key: 'Escape' }, 'closed', true), undefined);
});

test('Enter는 채팅과 한 줄 답글에서, Ctrl 또는 Command+Enter는 여러 줄 주석에서 전송한다', () => {
  assert.equal(mentionKeyAction({ key: 'Enter' }, 'closed', true), 'submit');
  assert.equal(mentionKeyAction({ key: 'Enter' }, 'closed', false), undefined);
  assert.equal(mentionKeyAction({ key: 'Enter', ctrlKey: true }, 'results', false), 'submit');
  assert.equal(mentionKeyAction({ key: 'Enter', metaKey: true }, 'closed', false), 'submit');
  assert.equal(mentionKeyAction({ key: 'Enter', ctrlKey: true }, 'closed', true), undefined);
  for (const patch of [{ repeat: true }, { shiftKey: true }, { altKey: true }]) {
    assert.equal(mentionKeyAction({ key: 'Enter', ...patch }, 'closed', true), undefined);
    assert.equal(mentionKeyAction({ key: 'Enter', ctrlKey: true, ...patch }, 'closed', false), undefined);
  }
});

test('IME Enter와 Escape는 선택이나 전송을 실행하지 않고 조합에 맡긴다', () => {
  for (const patch of [{ isComposing: true }, { keyCode: 229 }]) {
    assert.equal(mentionKeyAction({ key: 'Enter', ...patch }, 'results', true), 'composition');
    assert.equal(mentionKeyAction({ key: 'Enter', ctrlKey: true, ...patch }, 'closed', false), 'composition');
    assert.equal(mentionKeyAction({ key: 'Escape', ...patch }, 'results', true), 'composition');
    assert.equal(mentionKeyAction({ key: 'ArrowDown', ...patch }, 'results', true), undefined);
  }
});

test('팝업은 공간이 부족하면 입력창 위로 이동하며 뷰포트 여백을 지킨다', () => {
  assert.deepEqual(placeMentionPopup({ left: 100, right: 350, top: 50, bottom: 110 }, 400, 600), {
    left: 100, top: 116, width: 250, maxHeight: 216,
  });
  assert.deepEqual(placeMentionPopup({ left: 350, right: 600, top: 510, bottom: 570 }, 400, 600), {
    left: 142, bottom: 96, width: 250, maxHeight: 216,
  });
  assert.deepEqual(placeMentionPopup({ left: 4, right: 105, top: 85, bottom: 115 }, 150, 190), {
    left: 8, bottom: 111, width: 134, maxHeight: 71,
  });
});
