import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeNode, speechLanguage, type FlowDoc, type SpeechLocale } from '@aflow/core';
import { withLocale } from '../../server/src/language.ts';
import { converseSubmarine } from '../../server/src/submarine-dialogue.ts';
import { beginTalk, bundle, recordFinal } from './submarineConversation.ts';
import { dialogueQuestion, sealDialogue } from './submarineDialogueFlow.ts';
import { pairPointing } from './submarinePairs.ts';
import type { Pointing, Utterance } from './submarineTarget.ts';

const doc: FlowDoc = {
  flow: { id: 'board', title: 'Fixture', layout: 'LR', rev: 3, created_at: '', updated_at: '', mode: 'concept', arrange: 'free' },
  nodes: [
    normalizeNode({ id: 'a', kind: 'draft', title: 'First' }),
    normalizeNode({ id: 'b', kind: 'draft', title: 'Second', x: 250 }),
    normalizeNode({ id: 'c', kind: 'draft', title: 'Third', x: 500 }),
  ],
  edges: [],
};

const examples = [
  ['ko-KR', '여기서 저기로 이어 줘', ['여기서'], ['저기로'], '여기', '저기'],
  ['en-US', 'Connect This One to That One', ['This', 'One'], ['That', 'One'], 'This One', 'That One'],
  ['ja-JP', 'ここからあそこにつないで', ['こ', 'こから'], ['あそこに'], 'ここ', 'あそこ'],
  ['zh-CN', '把这个节点连到那个节点', ['把这个', '节点'], ['那个', '节点'], '这个节点', '那个节点'],
  ['zh-TW', '把這個節點連到那個節點', ['把這個', '節點'], ['那個', '節點'], '這個節點', '那個節點'],
  ['es-ES', 'Conecta este nodo con ese nodo', ['este', 'nodo'], ['ese', 'nodo'], 'este nodo', 'ese nodo'],
  ['fr-FR', 'Relie celui-ci à celui-là', ['celui', 'ci'], ['celui', 'là'], 'celui-ci', 'celui-là'],
] as const satisfies readonly [SpeechLocale, string, readonly string[], readonly string[], string, string][];

function utterance([speech, text, first, second]: typeof examples[number]): Utterance {
  const timed = (parts: readonly string[], start: number) => parts.map((text, i) => ({
    text, from: start + i * 100, to: start + i * 100 + 80,
  }));
  return {
    text, locale: speechLanguage(speech), board: doc.flow.id, from: 0, to: 1000,
    words: [...timed(first, 130), ...timed(second, 650)],
    pointing: [point('b', 610, 860), point('a', 110, 330)],
  };
}

function point(id: string, from: number, to: number): Pointing {
  return { kind: 'circle', board: doc.flow.id, nodes: [id], from, to };
}

async function dialogue(said: Utterance, speech: SpeechLocale) {
  const board = { id: doc.flow.id, rev: doc.flow.rev, nodes: doc.nodes, edges: doc.edges };
  const talk = beginTalk(board, 1, 0, 'fixture');
  const { dialogue, to: [id] } = recordFinal(talk.dialogue, said.spoken ?? said.text, [], board.rev);
  const part = { id, join: '', said, talkOnly: false, objected: false, more: false, epoch: 1 };
  const state = { ...talk, dialogue, parts: [part] };
  const ask = bundle(state, [part]);
  assert.ok(ask);
  const request = dialogueQuestion(state, ask, board, { canRestoreCard: false });
  assert.ok(request);

  return withLocale('en', () => converseSubmarine({
    doc, now: () => doc, signal: new AbortController().signal,
    request: sealDialogue(request, state, { session: 'fixture', epoch: 1 }, board),
    consent: { scope: 3, model: 'fixture', active: () => true },
  }, async () => assert.fail('The pointed direction must be resolved without a model')), speech);
}

for (const example of examples.slice(1)) {
  const [speech, , first, , fromWord, toWord] = example;
  test(speech + ' keeps exact, distinct reference spans in dialogue order', async () => {
    const said = utterance(example);
    assert.deepEqual(pairPointing(said, 'u1'), [
      { turn: 'u1', said: fromWord, nodes: ['a'], how: 'circle', sure: true },
      { turn: 'u1', said: toWord, nodes: ['b'], how: 'circle', sure: true },
    ]);
    const result = await dialogue(said, speech);
    assert.deepEqual(result.edit?.command, { type: 'connect', source: 'a', target: 'b' });
    assert.equal(result.edit?.evidence.quote, said.text);
    const reverse = { ...said, pointing: [point('a', 610, 860), point('b', 110, 330)] };
    assert.deepEqual((await dialogue(reverse, speech)).edit?.command, { type: 'connect', source: 'b', target: 'a' });
  });

  test(speech + ' withholds direction for missing, guessed, merged or overlapping times', async () => {
    const said = utterance(example);
    const words = said.words!;
    for (const uncertain of [
      { ...said, words: words.map((word, i) => i === first.length - 1 ? { ...word, about: true as const } : word) },
      { ...said, words: words.map((word, i) => i === first.length ? { ...word, about: true as const } : word) },
      { ...said, words: undefined },
      { ...said, words: [{ text: said.text, from: 100, to: 900 }] },
      { ...said, words: words.map((word, i) => i === first.length ? { ...word, from: words[i - 1].to - 10 } : word) },
    ]) {
      const pairs = pairPointing(uncertain, 'u1');
      assert.deepEqual(pairs.map(({ nodes }) => nodes), [['a'], ['b']]);
      assert.ok(pairs.every(({ sure }) => !sure));
      const result = await dialogue(uncertain, speech);
      assert.equal(result.edit, undefined);
      assert.match(result.ask?.text ?? '', /direction/);
    }
  });
}

test('conflicting gestures keep their candidate nodes without attesting either endpoint', async () => {
  const said = utterance(examples[1]);
  said.pointing.push(point('c', 200, 330));
  const pairs = pairPointing(said, 'u1');
  assert.ok(pairs.every(({ sure }) => !sure));
  assert.deepEqual([...new Set(pairs.flatMap(({ nodes }) => nodes))].sort(), ['a', 'b', 'c']);
  const result = await dialogue(said, 'en-US');
  assert.equal(result.edit, undefined);
  assert.deepEqual([...result.say[0].nodes].sort(), ['a', 'b', 'c']);
});

test('a spoken reference keeps the transcript spelling when the displayed text differs', () => {
  const said = utterance(examples[5]);
  const spoken = 'Conecta este nodo con ese nodo';
  assert.deepEqual(pairPointing({ ...said, text: 'Connect these nodes', spoken }, 'u1').map(({ said }) => said),
    ['este nodo', 'ese nodo']);
});

test('a pointing word inside a node title cannot furnish connection timing', async () => {
  const said = {
    ...utterance(examples[1]),
    text: 'Connect Here Warehouse to there',
    words: [{ text: 'Here', from: 130, to: 210 }, { text: 'there', from: 650, to: 730 }],
  };
  assert.ok(pairPointing(said, 'u1').every(({ sure }) => !sure));
  assert.equal((await dialogue(said, 'en-US')).edit, undefined);
});

test('adjacent timed spans can bind two different clicks at their actual positions', async () => {
  const said: Utterance = {
    ...utterance(examples[1]), text: 'Connect this to that',
    words: [
      { text: 'Connect', from: 0, to: 80, about: true },
      { text: 'this', from: 100, to: 200 },
      { text: 'that', from: 200, to: 300 },
    ],
    pointing: [
      { ...point('b', 200, 200), kind: 'select' },
      { ...point('a', 150, 150), kind: 'select' },
    ],
  };
  assert.deepEqual((await dialogue(said, 'en-US')).edit?.command, { type: 'connect', source: 'a', target: 'b' });
  const repeated = { ...said, pointing: said.pointing.map(item => ({ ...item, nodes: ['a'] })) };
  assert.ok(pairPointing(repeated, 'u1').every(({ sure }) => !sure));
  assert.equal((await dialogue(repeated, 'en-US')).edit, undefined);
});

test('ko keeps independently grounded dialogue hints when only one word time is known', () => {
  const said = utterance(examples[0]);
  const [first, second] = said.words!;
  assert.deepEqual(pairPointing({ ...said, words: [first, { ...second, about: true }] }, 'u1'), [
    { turn: 'u1', said: '여기', nodes: ['a'], how: 'circle', sure: true },
    { turn: 'u1', said: '저기', nodes: ['b'], how: 'circle', sure: false },
  ]);
});
