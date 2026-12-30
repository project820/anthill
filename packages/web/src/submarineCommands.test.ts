import assert from 'node:assert/strict';
import test from 'node:test';
import messages from '../../core/src/locales/intent.ts';
import { appLocales, tr, speechLanguage, type SpeechLocale } from '@aflow/core';
import { parseIntent, pointingWords } from './submarineIntent.ts';
import { pairPointing } from './submarinePairs.ts';
import { idle, step, type Utterance } from './submarineTurn.ts';

const board = {
  id: 'fixture', rev: 4,
  nodes: [{ id: 'a', title: 'Intake', kind: 'draft' }, { id: 'b', title: 'Packing', kind: 'draft' }],
  edges: [],
};
const pairs = [
  { kind: 'hover', board: board.id, from: 100, to: 360, nodes: ['a'] },
  { kind: 'hover', board: board.id, from: 630, to: 890, nodes: ['b'] },
] as const;
const after = (utterance: Utterance, state = idle) => step(state, { type: 'utterance', utterance }, board);
const spoken = (text: string, speech: SpeechLocale, more: Partial<Utterance> = {}): Utterance => ({
  text, locale: speechLanguage(speech), board: board.id, from: 0, to: 1000, pointing: [], ...more,
});

const languages = [
  ['ko-KR', '저장해', '취소해', '멈춰', '되돌려 줘', '다시 적용해 줘', '아니', '‘주문 취소’ 메모 만들어 줘', '주문 취소', '여기서 저기로 이어 줘', '여기서', '저기로'],
  ['en-US', 'Save the proposal', 'Cancel this proposal', 'Stop', 'Undo the last change', 'Redo', 'No', 'Add a node named “Cancel order”', 'Cancel order', 'Connect this to that', 'this', 'that'],
  ['ja-JP', 'この提案を保存してください', 'この提案をキャンセルして', '止めて', '元に戻して', '再適用して', '違います', '「注文をキャンセル」というノードを追加して', '注文をキャンセル', 'ここからそこへつないで', 'ここから', 'そこへ'],
  ['zh-CN', '确认这个提案', '取消这个提案', '停止', '撤销刚才的修改', '重做', '不对', '添加一个名为“取消订单”的节点', '取消订单', '把这里连接到那里', '把这里', '那里'],
  ['zh-TW', '儲存這個提案', '取消這個提案', '停止', '復原剛才的修改', '重做', '不對', '新增一個名為「取消訂單」的節點', '取消訂單', '把這裡連接到那裡', '把這裡', '那裡'],
  ['zh-HK', '儲存呢個提案', '取消呢個提案', '唔好繼續', '復原', '重做', '唔啱', '新增一個名為「取消訂單」的節點', '取消訂單', '由呢度連去嗰度', '由呢度', '嗰度'],
  ['es-ES', 'Guarda la propuesta', 'Cancela esta propuesta', 'Detente', 'Deshaz el último cambio', 'Rehazlo', 'No es eso', 'Crea un nodo llamado «Cancelar pedido»', 'Cancelar pedido', 'Conecta este nodo con ese nodo', 'este nodo', 'ese nodo'],
  ['fr-FR', 'Enregistre la proposition', 'Annule cette proposition', 'Arrête', 'Annule la dernière modification', 'Rétablis', 'Non', 'Crée un nœud appelé « Annuler la commande »', ' Annuler la commande ', 'Relie celui-ci à celui-là', 'celui-ci', 'celui-là'],
] as const;

for (const [speech, save, cancel, stop, undo, redo, no, make, title, connect, first, last] of languages) {
  const locale = speechLanguage(speech);
  test(speech + ' recognises complete controls and retains an explicit cancellation title', () => {
    assert.equal(parseIntent(save, locale).kind, 'affirm');
    assert.equal(parseIntent(cancel, locale).kind, 'cancel');
    assert.equal(parseIntent(stop, locale).kind, 'stop');
    assert.equal(parseIntent(undo, locale).kind, 'undo');
    assert.equal(parseIntent(redo, locale).kind, 'redo');
    assert.deepEqual(parseIntent(no, locale), { kind: 'wait', no: true });
    const seen = after(spoken(make, speech));
    assert.deepEqual(seen.effects.map(effect => effect.type), ['propose']);
    assert.deepEqual(seen.effects[0], {
      type: 'propose', epoch: 1, command: { type: 'add', kind: speech === 'ko-KR' ? 'note' : 'draft', title },
    });
    if (speech !== 'ko-KR') {
      assert.equal(parseIntent(title, locale).kind, 'talk');
      assert.equal(parseIntent('“' + cancel + '”', locale).kind, 'talk');
      assert.equal(parseIntent(save + (locale.startsWith('zh-') || locale === 'ja' ? '？' : '?'), locale).kind, 'talk');
    }
  });
  test(speech + ' connects pointed targets in the indicated direction', () => {
    const word = [{ text: first, from: 150, to: 300 }, { text: last, from: 660, to: 830 }];
    const pointing = pairs.map(item => ({ ...item, nodes: [...item.nodes] })).reverse();
    const said = spoken(connect, speech, { pointing, words: word });
    assert.deepEqual(after(said).effects, [{ type: 'propose', epoch: 1, command: { type: 'connect', source: 'a', target: 'b' } }]);
    if (speech !== 'ko-KR') {
      assert.equal(pointingWords(connect, locale).length, 2);
      assert.deepEqual(pairPointing(said, 'u1').map(({ nodes, sure }) => [nodes, sure]), [[['a'], true], [['b'], true]]);
      for (const words of [[{ text: connect, from: 140, to: 880 }], [{ ...word[0], about: true as const }, word[1]],
        [word[0], { ...word[1], from: 200 }], []]) {
        const result = after({ ...said, words });
        assert.equal(result.state.phase, 'asking');
        assert.equal(result.effects.length, 0);
      }
    }
  });
}

test('replacing a proposal still uses the approval path, while cancelling drops it', () => {
  const before = after(spoken('Add a node named “Draft”', 'en-US')).state;
  const next = after(spoken('No, add a node named “Review”', 'en-US'), before);
  assert.deepEqual(next.effects, [{ type: 'propose', epoch: 2, command: { type: 'add', kind: 'draft', title: 'Review' } }]);
  assert.equal(after(spoken('Save', 'en-US'), next.state).effects.length, 0, 'a spoken save cannot bypass the local turn’s button');
  const cancelled = after(spoken('Cancel this proposal', 'en-US'), next.state);
  assert.equal(cancelled.state.phase, 'idle');
  assert.equal(after(spoken('Add a node named “Packing ✓”', 'en-US'), cancelled.state).state.phase, 'proposing');
});

test('an unspaced Japanese connection continues across separately timed finals', () => {
  const first = spoken('ここから', 'ja-JP', { to: 500, pointing: [{ ...pairs[0], nodes: ['a'] }], words: [{ text: 'ここから', from: 150, to: 300 }] });
  const next = spoken('そこへつないで', 'ja-JP', { from: 500, pointing: [{ ...pairs[1], nodes: ['b'] }], words: [{ text: 'そこへ', from: 650, to: 830 }] });
  const listening = step(idle, { type: 'listen' }, board).state;
  const paused = step(listening, { type: 'utterance', hearing: listening.hearing, utterance: first }, board).state;
  assert.ok(paused.half);
  const resumed = step(paused, { type: 'listen' }, board).state;
  const finished = step(resumed, { type: 'utterance', hearing: resumed.hearing, utterance: next }, board);
  assert.deepEqual(finished.effects, [{ type: 'propose', epoch: 1, command: { type: 'connect', source: 'a', target: 'b' } }]);
});

test('quoted references and titles retain the user’s punctuation and accents', () => {
  assert.deepEqual(parseIntent('Relie «ici» à «Contrôle: A/B»', 'fr'), {
    kind: 'connect', from: { type: 'name', text: 'ici' }, to: { type: 'name', text: 'Contrôle: A/B' },
  });
  assert.equal(parseIntent('Don’t cancel the proposal', 'en').kind, 'talk');
  assert.equal(parseIntent('No pending orders', 'en').kind, 'talk');
});


test('a separate stop or cancel keeps the next instruction in the same recognition result', () => {
  const before = after(spoken('Add a node named “Old”', 'en-US')).state;
  const result = after(spoken('Cancel. Add a node named “New”', 'en-US'), before);
  assert.deepEqual(result.effects, [{ type: 'propose', epoch: 3, command: { type: 'add', kind: 'draft', title: 'New' } }]);

  const unsupported = after(spoken('キャンセル。ここからそこへつないで', 'ja-JP', {
    pointing: pairs.map(item => ({ ...item, nodes: [...item.nodes] })),
    words: [{ text: 'ここから', from: 150, to: 300 }, { text: 'そこへ', from: 660, to: 830 }],
  }), before);
  assert.equal(unsupported.state.phase, 'asking', 'unpartitioned timings cannot borrow the canceled turn’s gestures');
  assert.equal(unsupported.effects.length, 0);
});

test('a late clause cannot cross the user’s conversation consent boundary', () => {
  const talk = step(idle, { type: 'luna', on: true, at: 500, model: 'mock' }, board).state;
  const result = after(spoken('Cancel. Add a node named “Private”', 'en-US', {
    words: [{ text: 'Cancel', from: 100, to: 300 }, { text: 'Add a node named “Private”', from: 550, to: 890 }],
  }), talk);
  assert.equal(result.effects.length, 0);
  assert.equal(result.state.talk?.dialogue.said.length, 0);
});

test('the intent language pack has six translations and preserves every substitution', () => {
  const fields = (text: string) => Array.from(text.matchAll(/\{\d+\}/g), match => match[0]).sort();
  for (const [source, translations] of Object.entries(messages)) {
    assert.equal(translations.length, appLocales.length - 1, source);
    assert.equal(tr('ko', source), source);
    for (const [index, value] of translations.entries()) {
      assert.equal(tr(appLocales[index + 1], source), value, source);
      assert.ok(value.trim() && value !== source, source);
      assert.deepEqual(fields(value), fields(source), source);
    }
  }
});


test('a pointing word inside an unquoted name cannot give another node its time', () => {
  const named = { ...board, nodes: [{ id: 'a', title: 'Over Here Warehouse', kind: 'draft' }, board.nodes[1]] };
  const utterance = spoken('Connect Over Here Warehouse to there', 'en-US', {
    pointing: pairs.map(item => ({ ...item, nodes: [...item.nodes] })),
    words: [{ text: 'Over Here Warehouse', from: 140, to: 290 }, { text: 'there', from: 660, to: 830 }],
  });
  const unknown = step(idle, { type: 'utterance', utterance }, named);
  assert.equal(unknown.state.phase, 'asking');
  assert.deepEqual(unknown.effects, []);
});


test('a local note excerpt remains private with a non-Korean input locale', () => {
  const enabled = step(idle, { type: 'luna', on: true, at: 0, model: 'mock' }, board).state;
  const guarded = { ...enabled, talk: { ...enabled.talk!, localBodies: ['Private note excerpt'] } };
  const result = after(spoken('Add a node named “Private note excerpt”', 'en-US'), guarded);
  assert.equal(result.state.phase, 'idle');
  assert.deepEqual(result.effects, []);
  assert.equal(result.state.talk?.ask, undefined);
});
