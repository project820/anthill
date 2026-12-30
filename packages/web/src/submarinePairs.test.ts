import assert from 'node:assert/strict';
import test from 'node:test';
import { parseSubmarineDialogueRequest } from '@aflow/core';
import { pairPointing } from './submarinePairs.ts';
import type { Pointing, Utterance } from './submarineTarget.ts';

type Word = NonNullable<Utterance['words']>[number];
const word = (text: string, from: number, to: number, about?: true): Word => ({ text, from, to, about });
const hover = (node: string, from: number, to: number): Pointing => ({
  kind: 'hover', board: 'fixture', from, to, nodes: [node],
});
const utterance = (text: string, pointing: Pointing[], words?: Word[]): Utterance => ({
  text, board: 'fixture', from: 1000, to: 2600, pointing, words,
});
const pair = (said: string, nodes: string[], sure: boolean, how: Pointing['kind'] = 'hover') => ({
  turn: 'u1', said, nodes, sure, how,
});

test('RP-21: exact word times pair each pointing word with its own node', () => {
  const said = utterance('여기랑 저기를 볼까?', [hover('paint', 1700, 2200), hover('cut', 900, 1550)],
    [word('여기랑', 1100, 1400), word('저기를', 1750, 2050), word('볼까', 2200, 2400)]);
  assert.deepEqual(pairPointing(said, 'u1'), [pair('여기', ['cut'], true), pair('저기', ['paint'], true)]);
});

test('CF-D07: two instances of 이거 remain in mention order, even inside adjacent timing margins', () => {
  const said = utterance('이거랑 이거 순서를 바꾸면 어때?',
    [hover('n_grind', 1000, 1550), hover('n_paint', 1650, 2300)],
    [word('이거랑', 1100, 1500), word('이거', 1700, 2000), word('순서를', 2000, 2250),
      word('바꾸면', 2250, 2450), word('어때', 2450, 2600)]);
  const pairs = pairPointing(said, 'u1');
  const request = parseSubmarineDialogueRequest({
    rev: 7, v: 1, now: [{ id: 'u1', rev: 7, allowed: true, state: 'open', text: said.text, nodes: [] }],
    before: [], hidden: 0, notes: [], events: [], pairs, focus: [], withheld: [], stopped: { words: false, card: false },
  });
  assert.deepEqual(request.pairs, [pair('이거', ['n_grind'], true), pair('이거', ['n_paint'], true)]);
});

test('estimated times preserve gesture order and never make a pair certain', () => {
  const said = utterance('여기랑 저기', [hover('paint', 1700, 2200), hover('cut', 1000, 1450)],
    [word('여기랑', 1800, 2000, true), word('저기', 2100, 2400, true)]);
  assert.deepEqual(pairPointing(said, 'u1'), [pair('여기', ['cut'], false), pair('저기', ['paint'], false)]);
});

test('the strongest overlap wins among two hovers, and the pair stays uncertain', () => {
  const point = [hover('cut', 1000, 1350), hover('paint', 1350, 1850)];
  const said = utterance('여기', point, [word('여기', 1200, 1690)]);
  assert.deepEqual(pairPointing(said, 'u1'), [pair('여기', ['paint'], false)]);
  assert.deepEqual(pairPointing({ ...said, words: [word('여기', 1200, 1500)] }, 'u1'),
    [pair('여기', ['cut'], false)]);
});

test('a hover without a pointing word or with only a quoted pointing word produces no pair', () => {
  const point = [hover('cut', 1000, 1900)];
  for (const text of ['절단을 볼까?', '“이것들”이라는 이름이야', '“여기”라는 이름이야']) {
    assert.deepEqual(pairPointing(utterance(text, point), 'u1'), []);
  }
});

test('이것들 keeps the entire circled group in one pair and takes priority over a hover', () => {
  const circle: Pointing = { ...hover('weld', 1300, 1800), kind: 'circle', nodes: ['weld', 'grind', 'paint'] };
  const said = utterance('이것들도 볼까?', [hover('cut', 1100, 2000), circle],
    [word('이것들도', 1250, 1700), word('볼까', 1900, 2100)]);
  assert.deepEqual(pairPointing(said, 'u1'), [pair('이것들', ['weld', 'grind', 'paint'], true, 'circle')]);
});

test('a click takes priority over a simultaneous hover, while an older active selection is a hint', () => {
  const select: Pointing = { ...hover('weld', 1490, 1490), kind: 'select' };
  const said = utterance('여기', [hover('cut', 1200, 2000), select], [word('여기', 1300, 1700)]);
  assert.deepEqual(pairPointing(said, 'u1'), [pair('여기', ['weld'], true, 'select')]);
  const old = { ...select, from: -9000, to: said.to };
  assert.deepEqual(pairPointing({ ...said, pointing: [old] }, 'u1'), [pair('여기', ['weld'], false, 'select')]);
});

test('foreign or out-of-window pointers cannot supply a pair', () => {
  const said = utterance('이 노드는?', [{ ...hover('other', 1100, 1800), board: 'other' },
    hover('too-late', 4101, 4600), hover('too-early', -2100, -1501)], [word('이', 1150, 1450)]);
  assert.deepEqual(pairPointing(said, 'u1'), []);
});

test('the established timing margins offer a tentative pair for an early or late gesture', () => {
  for (const point of [hover('cut', -1500, -1400), hover('cut', 3990, 5000)]) {
    const said = utterance('여기', [point], [word('여기', 1100, 2500)]);
    assert.deepEqual(pairPointing(said, 'u1'), [pair('여기', ['cut'], false)]);
  }
});

test('missing or mismatched word timings are hints, and the original wording is kept', () => {
  const said = utterance('이 노드는?', [hover('cut', 1100, 1800)]);
  assert.deepEqual(pairPointing(said, 'u1'), [pair('이', ['cut'], false)]);
  assert.deepEqual(pairPointing({ ...said, text: '절단', spoken: '이 노드는?', words: [word('이', 1150, 1450)] }, 'u1'),
    [pair('이', ['cut'], true)]);
  assert.deepEqual(pairPointing({ ...said, words: [word('저기', 1150, 1450)] }, 'u1'),
    [pair('이', ['cut'], false)]);
});

test('duplicate observations of the same node do not make exact timing ambiguous', () => {
  const said = utterance('여기', [hover('cut', 1100, 1600), hover('cut', 1200, 1700)], [word('여기', 1300, 1500)]);
  assert.deepEqual(pairPointing(said, 'u1'), [pair('여기', ['cut'], true)]);
});

test('an explicit gesture in the speech window takes priority over a resting hover and stays tentative', () => {
  const circle: Pointing = { ...hover('weld', 250, 780), kind: 'circle' };
  const said = utterance('여기', [hover('cut', 1000, 1800), circle], [word('여기', 1200, 1600)]);
  assert.deepEqual(pairPointing(said, 'u1'), [pair('여기', ['weld'], false, 'circle')]);
});

test('an explicit gesture closer to the first mention does not take the next mention from its hover', () => {
  const circle: Pointing = { ...hover('cut', 1050, 1550), kind: 'circle' };
  const said = utterance('여기랑 저기', [hover('paint', 1640, 2400), circle],
    [word('여기랑', 1100, 1450), word('저기', 1700, 2000)]);
  assert.deepEqual(pairPointing(said, 'u1'), [pair('여기', ['cut'], true, 'circle'), pair('저기', ['paint'], true)]);
});

test('a known word time cannot fall back to a gesture outside its own timing window', () => {
  const said: Utterance = {
    ...utterance('여기 저기', [hover('cut', 1000, 1650), hover('paint', 4200, 4900)]),
    to: 9500,
    words: [word('여기', 1100, 1450), word('저기', 8400, 8800)],
  };
  assert.deepEqual(pairPointing(said, 'u1'), [pair('여기', ['cut'], true)]);
});

test('one node pointed at stays a hint for talk with several pointing words, and only for talk', () => {
  const said = utterance('이 공정은 왜 여기 있어?', [hover('weld', 1100, 2500)]);
  assert.deepEqual(pairPointing(said, 'u1', true), [pair('이', ['weld'], false)]);
  assert.deepEqual(pairPointing(said, 'u1'), [], 'a command and the search for its target get nothing new');

  const estimated = [word('이', 1000, 1100, true), word('공정은', 1100, 1500, true), word('왜', 1500, 1700, true),
    word('여기', 1700, 2000, true), word('있어', 2000, 2600, true)];
  assert.deepEqual(pairPointing({ ...said, words: estimated }, 'u1', true), [pair('이', ['weld'], false)]);

  const circle: Pointing = { ...hover('weld', 1300, 1800), kind: 'circle' };
  assert.deepEqual(pairPointing({ ...said, pointing: [hover('weld', 1000, 1200), circle, hover('weld', 1900, 2400)] }, 'u1', true),
    [pair('이', ['weld'], false, 'circle')], 'looking at the same node again is still one node');
});

test('several nodes with an unknown order leave talk without a pair, as before', () => {
  const circle = (...nodes: string[]): Pointing => ({ ...hover('weld', 1300, 1800), kind: 'circle', nodes });
  const said = utterance('이거랑 저거랑 여기는 뭐가 달라?', []);
  for (const pointing of [
    [hover('weld', 1000, 1400), hover('paint', 1500, 2400)],
    [hover('paint', 1000, 1200), circle('weld')],
    [circle('weld', 'paint')],
    [{ ...hover('weld', 1100, 1800), board: 'other' }],
    [hover('weld', 4200, 4900)],
    [],
  ]) assert.deepEqual(pairPointing({ ...said, pointing }, 'u1', true), []);
  const two = utterance('이 공정은 왜 여기 있어?', [hover('weld', 1000, 1300), hover('paint', 1400, 1900), hover('weld', 2000, 2400)]);
  assert.deepEqual(pairPointing(two, 'u1', true), [], 'two nodes seen in turns are not one node');
});

test('a word time that is known decides alone, and one pointing word is read as before', () => {
  const said: Utterance = { ...utterance('이 공정은 왜 여기 있어?', [hover('weld', 1000, 1400)]), to: 9500,
    words: [word('이', 1050, 1200), word('공정은', 1200, 1500), word('왜', 8000, 8200), word('여기', 8400, 8800), word('있어', 8800, 9400)] };
  assert.deepEqual(pairPointing(said, 'u1', true), pairPointing(said, 'u1'));
  assert.deepEqual(pairPointing(said, 'u1', true), [pair('이', ['weld'], true)]);
  const elsewhere = { ...said, pointing: [hover('weld', 5000, 5400)] };
  assert.deepEqual(pairPointing(elsewhere, 'u1', true), [], 'a time that fits no gesture is not replaced by a guess');
  const single = utterance('이 노드는?', [hover('cut', 1100, 1800)]);
  assert.deepEqual(pairPointing(single, 'u1', true), pairPointing(single, 'u1'));
});
