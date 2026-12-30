import assert from 'node:assert/strict';
import { test } from 'node:test';
import { boardComposer, composerEnter, focusCaption, quickDestination } from './assistantComposer.ts';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AskModes } from './AskModes.tsx';
import { appLocales, tr } from '@aflow/core';
import { getAppLocale, setAppLocale } from './i18n.ts';
import { quickNodeInput, quickNodeRequest } from './quickInput.ts';

const flow = { id: 'virtual', rev: 3 };
const request = { type: 'node', id: 'A', flow_id: flow.id, rev: 3 } as const;
const pin = { request, focus: { ...request, kind: 'draft', title: '원문 {0}', body: '원문' } } as const;
const initial = { draft: '', intent: 'chat', pin, reviewingHere: false } as const;

test('다른 노드 B를 보더라도 고정한 A에만 추가하고 해제하면 B를 따른다', () => {
  const add = quickNodeInput('검토 노드 추가', 'chat');
  assert.ok(add?.kind === 'add');
  assert.equal(quickNodeRequest(flow, add, quickDestination(flow, pin.request, 'B').anchor).anchor, 'A');
  assert.equal(quickDestination(flow, undefined, 'B').anchor, 'B');
});

test('다른 보드·판본과 선·예약어는 빠른 추가 위치로 쓰지 않는다', () => {
  for (const request of [{ ...pin.request, rev: 2 }, { ...pin.request, flow_id: 'other' },
    { ...pin.request, type: 'edge' as const }, { ...pin.request, id: 'root' }, { ...pin.request, id: '@start' }]) {
    const result = quickDestination(flow, request, 'B');
    assert.ok(result.error);
    assert.equal(result.anchor, undefined);
  }
});

test('탭을 다시 열면 보드별 초안과 대상이 남고 전송 성공 뒤에도 핀이 유지된다', () => {
  const a = boardComposer('virtual', initial);
  a.change({ draft: '다음 질문' });
  a.setSending('message');
  const restored = boardComposer('virtual', { ...initial, pin: undefined });
  assert.equal(restored.sending(), 'message');
  a.setSending(null);
  assert.equal(restored.read().draft, '다음 질문');
  assert.equal(restored.read().pin?.request.id, 'A');
  assert.equal(boardComposer('other', { ...initial, pin: undefined }).read().draft, '');
  restored.complete(restored.read());
  assert.equal(a.read().draft, '');
  assert.equal(a.read().pin?.request.id, 'A');
  a.change({ pin: undefined });
  assert.equal(restored.read().pin, undefined);
});

test('전송 뒤 수정했다가 같은 내용으로 돌아와도 늦은 성공 응답이 초안을 지우지 않는다', () => {
  const a = boardComposer('delayed', { ...initial, draft: '처음', pin: undefined });
  const submitted = a.read();
  a.change({ draft: '변경' });
  a.change({ draft: '처음' });
  assert.equal(a.complete(submitted), false);
  assert.equal(a.read().draft, '처음');
});

test('직접 한 단계 추가한 결과만 고정 대상의 판본에 반영한다',()=>{
  const a=boardComposer('virtual',{...initial,draft:'검토 노드 추가'},true);
  a.complete(a.read(),4);
  assert.equal(a.read().pin?.request.rev,4);
  a.complete(a.read(),6);
  assert.equal(a.read().pin?.request.rev,4);
  a.complete(a.read());
  assert.equal(a.read().pin?.request.id,'A');
});

test('언어를 바꾸면 고정 표기만 바뀌고 초안·대상·전송 토큰은 유지된다', (t) => {
  const previous = getAppLocale();
  t.after(() => setAppLocale(previous));
  const composer = boardComposer('locale', { ...initial, draft: '最初の下書き' }, true);
  const before = composer.read();
  const captions = appLocales.map(locale => {
    setAppLocale(locale);
    assert.equal(composer.read(), before);
    assert.equal(quickDestination(flow, before.pin?.request).anchor, 'A');
    const caption = focusCaption(pin.focus);
    assert.ok(caption.endsWith(pin.focus.title));
    return caption;
  });
  assert.equal(captions[0], '노드 · 원문 {0}');
  assert.equal(captions[1], 'Node · 원문 {0}');
  assert.equal(captions[4], '節點 · 원문 {0}');
  assert.ok(composer.complete(before, 4));
  assert.equal(composer.read().pin?.request.rev, 4);
});

test('IME 조합 중 Enter와 Shift Enter는 전송으로 처리하지 않는다', () => {
  const enter = { key: 'Enter', shiftKey: false, nativeEvent: { isComposing: false, keyCode: 13 } };
  assert.equal(composerEnter(enter, false), true);
  assert.equal(composerEnter(enter, true), false);
  assert.equal(composerEnter({ ...enter, shiftKey: true }, false), false);
  assert.equal(composerEnter({ ...enter, nativeEvent: { ...enter.nativeEvent, isComposing: true } }, false), false);
  assert.equal(composerEnter({ ...enter, nativeEvent: { ...enter.nativeEvent, keyCode: 229 } }, false), false);
});

test('모드 행은 7개 표기의 접근성 이름을 렌더하고 선택 값은 보존한다', t => {
  const previous = getAppLocale();
  t.after(() => setAppLocale(previous));
  for (const locale of appLocales) {
    setAppLocale(locale);
    const html = renderToStaticMarkup(createElement(AskModes, { value: 'narrow', pick: () => {} }));
    const group = tr(locale, '무엇을 할까요');
    const selected = tr(locale, '좁히기');
    if (locale !== 'ko') assert.notEqual(group, '무엇을 할까요');
    assert.ok(html.includes(`aria-label="${group}"`));
    assert.ok(html.includes(`aria-pressed="true">${selected}</button>`));
  }
});
