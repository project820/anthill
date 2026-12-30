import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appLocales, normalizeNode, tr, type AppLocale, type FlowDoc, type PointPair, type SubmarineContextCommand } from '@aflow/core';
import pack from '../../core/src/locales/dialogue.ts';
import { withLocale } from './language.ts';
import { converseSubmarine, type DialogueInput } from './submarine-dialogue.ts';
import { reasonSubmarine } from './submarine-context.ts';
import { explicitSubmarineApproval, restoresSubmarine } from './submarine-language.ts';

const doc: FlowDoc = {
  flow: { id: 'fixture', title: '원본 board', layout: 'LR', rev: 2, created_at: '', updated_at: '', mode: 'concept', arrange: 'free' },
  nodes: [
    normalizeNode({ id: 'a', title: 'Draft 原文', kind: 'draft' }),
    normalizeNode({ id: 'b', title: '公開 Publish', kind: 'draft', x: 240 }),
  ],
  edges: [],
};
const request = (text: string, pairs: PointPair[] = []): DialogueInput => ({
  doc, now: () => doc, signal: new AbortController().signal,
  request: {
    rev: 2, v: 1, now: [{ id: 'u1', rev: 2, state: 'open', allowed: true, text, nodes: [] }],
    before: [], hidden: 0, notes: [], events: [], pairs, focus: [], withheld: [],
  },
  consent: { scope: 3, model: 'mock', active: () => true },
});
const never = async () => assert.fail('A locally bound command must not call the model');

const direct: readonly [AppLocale, string, string, string][] = [
  ['en', 'Connect here to here', 'here', 'here'],
  ['ja', 'ここからあそこにつないで', 'ここ', 'あそこ'],
  ['zh-Hans', '把这里连到那里', '这里', '那里'],
  ['zh-Hant', '把這裡連到那裡', '這裡', '那裡'],
  ['es', 'Conecta aquí con allí', 'aquí', 'allí'],
  ['fr', 'Relie ici à là', 'ici', 'là'],
];
const pair = (said: string, id: string, sure = true): PointPair => ({ turn: 'u1', said, nodes: [id], sure, how: 'select' });

test('binds each directed point by its timing in all six non-Korean writing variants', async () => {
  for (const [locale, text, from, to] of direct) {
    const result = await withLocale(locale, () => converseSubmarine(request(text, [pair(from, 'b'), pair(to, 'a')]), never));
    assert.deepEqual(result.edit?.command, { type: 'connect', source: 'b', target: 'a' }, locale);
    assert.equal(result.edit?.evidence.quote, text, locale);
    assert.equal(result.edit?.text, tr(locale, '‘{0}’에서 ‘{1}’(으)로 선을 잇는 제안입니다.', '公開 Publish', 'Draft 原文'));
    assert.equal(doc.edges.length, 0, 'a preview never writes to the board');
  }
});

test('missing, ambiguous and stale anchors cannot produce a connection', async () => {
  const text = 'Connect here to there';
  for (const points of [
    [pair('here', 'a', false), pair('there', 'b')],
    [pair('there', 'b'), pair('here', 'a')],
    [{ ...pair('here', 'a'), nodes: ['a', 'b'] }, pair('there', 'b')],
    [pair('here', 'a'), pair('there', 'gap')],
  ]) {
    const result = await withLocale('en', () => converseSubmarine(request(text, points), never));
    assert.equal(result.edit, undefined);
    assert.match(result.ask?.text ?? '', /Which node.*direction/);
  }
});

test('the older context route can preview an independent step without reaching a model', async () => {
  const result = await withLocale('fr', () => reasonSubmarine({
    doc, signal: new AbortController().signal,
    request: { rev: doc.flow.rev, text: 'Crée une étape appelée «독립»', focus: ['a'], history: [] },
  }, never));
  assert.deepEqual(result.command, { type: 'add', kind: 'draft', title: '독립' });
  assert.equal(result.elapsedMs, 0);
  assert.equal(result.model, 'local');
  assert.match(result.text, /sans connexion/);
});

test('the fallback preserves literal names, blocks hidden targets, and checks consent first', async () => {
  const spoken = 'Rename “Draft 原文” to “최종 검토”';
  const input = request(spoken);
  const result = await withLocale('en', () => converseSubmarine(input, never), 'ko-KR');
  assert.deepEqual(result.edit?.command, { type: 'rename', id: 'a', title: '최종 검토' });
  assert.equal(result.edit?.evidence.quote, spoken);
  const withheld = await withLocale('en', () => converseSubmarine({ ...input, request: { ...input.request, withheld: ['a'] } }, never));
  assert.equal(withheld.edit, undefined);
  await assert.rejects(withLocale('en', () => converseSubmarine({ ...input, consent: undefined }, never)), /Allow conversation sharing/);
});

test('the fallback preserves quoted prices in a single add preview', async t => {
  for (const title of ['Price $25', '$25.50', 'Price $25 and $30']) {
    await t.test(title, async () => {
      const text = `Add a node named “${title}”`;
      const result = await withLocale('en', () => converseSubmarine(request(text), never));
      assert.deepEqual(result.edit?.command, { type: 'add', kind: 'draft', title }, result.ask?.text);
      assert.equal(result.edit?.evidence.quote, text);
      assert.equal(doc.nodes.length, 2);
    });
  }
});

test('a price in quotes does not turn negation or multiple commands into a local preview', async () => {
  const noEdit = async () => ({ model: 'mock', elapsedMs: 1, text: JSON.stringify({
    acts: [], say: [{ kind: 'opinion', text: 'I can help.', about: [] }], facts: [], options: [], edit: null,
    offer: [], ask: null, withdraw: null, restore: null, memory: [],
  }) });
  for (const text of ['Do not add a node named “Price $25”', 'Add a node named “Price $25” and add a note']) {
    const result = await withLocale('en', () => converseSubmarine(request(text), noEdit));
    assert.equal(result.edit, undefined, text);
    assert.equal(result.elapsedMs, 1, text);
  }
  for (const text of ['Add a node named $1', 'Add a node named “@n1”']) {
    const result = await withLocale('en', () => converseSubmarine(request(text), never));
    assert.equal(result.edit, undefined, text);
    assert.equal(result.ask?.text, 'Choose one name.', text);
  }
});

test('Korean voice uses the app language for standard step types and preserves an explicit name', async () => {
  const board: FlowDoc = {
    ...doc,
    nodes: [normalizeNode({ id: 'draft', title: 'Draft', kind: 'draft' }), normalizeNode({ id: 'pub', title: 'Publish', kind: 'draft' })],
    edges: [{ id: 'line', source: 'draft', target: 'pub', label: '' }],
  };
  for (const [text, title] of [
    ['발행 전에 검토 단계를 넣어 줘', 'Review'],
    ['발행 전에 “최종 검토” 단계를 넣어 줘', '최종 검토'],
  ]) {
    const input = { ...request(text), doc: board, now: () => board };
    const result = await withLocale('en', () => converseSubmarine(input, never), 'ko-KR');
    assert.deepEqual(result.edit?.command, { type: 'insert', edge: 'line', source: 'draft', target: 'pub', kind: 'draft', title });
    assert.equal(result.edit?.evidence.quote, text);
  }
});

test('a localized name correction only changes the attested open proposal', async () => {
  const command: SubmarineContextCommand = { type: 'add', kind: 'draft', title: 'Old', near: 'a' };
  const input = request('Rename this proposal to “新しい名前”');
  input.request.pending = 'preview';
  input.attestation = {
    event: () => true, note: () => true,
    open: () => ({ rev: 2, asked: true, open: { about: 'card', command, choices: [] } }),
  };
  const result = await withLocale('en', () => converseSubmarine(input, never));
  assert.deepEqual(result.edit?.command, { ...command, title: '新しい名前' });
  assert.equal(command.title, 'Old');

  const noMatch = await withLocale('en', () => converseSubmarine({ ...input, attestation: undefined }, never));
  assert.equal(noMatch.edit, undefined);
  assert.equal(doc.nodes.length, 2);
});

test('only a real cancel request withdraws a preview; restoring it remains a preview', async () => {
  const ask = async () => ({
    model: 'mock', elapsedMs: 1, text: JSON.stringify({
      acts: [], say: [{ kind: 'opinion', text: 'I can help.', about: [] }], facts: [], options: [], edit: null,
      offer: [], ask: null, withdraw: { quote: 'cancel' }, restore: null, memory: [],
    }),
  });
  const question = await withLocale('en', () => converseSubmarine(request('Why cancel?'), ask));
  assert.equal(question.withdraw, undefined);
  const cancel = await withLocale('en', () => converseSubmarine(request('Cancel this proposal'), ask));
  assert.equal(cancel.withdraw?.quote, 'Cancel this proposal');

  assert.equal(withLocale('ja', () => restoresSubmarine('この提案をもう一度見せてください', 'card')), true);
  assert.equal(withLocale('es', () => restoresSubmarine('Vuelve a mostrar la tarjeta', 'card')), true);
  assert.equal(withLocale('es', () => restoresSubmarine('¿Vuelve a mostrar la tarjeta?', 'card')), false);
});

test('parallel model requests keep independent display and voice locales', async () => {
  const replies = await Promise.all([
    withLocale('en', () => consult('이 보드는 어때요?', 'Start with the outline.', /in English/, /ko-KR/), 'ko-KR'),
    withLocale('es', () => consult('What is your advice?', 'Empieza con el esquema.', /in Spanish/, /en-US/), 'en-US'),
  ]);
  assert.deepEqual(replies, ['Start with the outline.', 'Empieza con el esquema.']);

  async function consult(text: string, memo: string, writing: RegExp, speech: RegExp) {
    const answer = await converseSubmarine(request(text), async ({ instructions, context }) => {
      await new Promise<void>((done) => setImmediate(done));
      assert.match(instructions, writing);
      assert.match(instructions, speech);
      assert.equal(JSON.parse(context).now[0].text, text);
      return { model: 'mock', elapsedMs: 1, text: JSON.stringify({
        acts: [], say: [{ kind: 'opinion', text: memo, about: [] }], facts: [], options: [], edit: null,
        offer: [], ask: null, withdraw: null, restore: null, memory: [],
      }) };
    });
    return answer.say[0].text;
  }
});

test('only an explicit save request can authorize the already shown card', () => {
  const cases: readonly [AppLocale, string, string[]][] = [
    ['en', 'Save this proposal', ['yes', 'don’t save', 'save?', 'Add a note called "Save"']],
    ['ja', 'この提案を確定してください', ['はい', '保存しないで', '「確定」']],
    ['zh-Hans', '请保存这个提案', ['好的', '不要保存', '取消订单']],
    ['zh-Hant', '請儲存這個提案', ['係', '不要儲存', '取消訂單']],
    ['es', 'Confirma la propuesta', ['sí', 'no guardes', '¿confirmar?']],
    ['fr', 'Valide la proposition', ['oui', 'n’enregistre pas', '« valide »']],
  ];
  for (const [locale, affirmative, others] of cases) {
    withLocale(locale, () => {
      assert.equal(explicitSubmarineApproval(affirmative), true, affirmative);
      for (const text of others) assert.equal(explicitSubmarineApproval(text), false, text);
    });
  }
  withLocale('en', () => {
    assert.equal(explicitSubmarineApproval('좋네 그걸로 가자'), true);
    assert.equal(explicitSubmarineApproval('저장해'), true);
    for (const text of ['좋네', '아직 저장하지 마', '“저장해”']) assert.equal(explicitSubmarineApproval(text), false, text);
  }, 'ko-KR');
});

test('all dialogue catalog rows have six translations and retain their placeholders', () => {
  const tokens = (text: string) => [...text.matchAll(/\{\d+\}/gu)].map(([token]) => token).sort();
  for (const [source, translations] of Object.entries(pack)) {
    assert.equal(translations.length, appLocales.length - 1, source);
    for (const translation of translations) {
      assert.ok(translation.trim() && translation.trim() !== source.trim(), source);
      assert.deepEqual(tokens(translation), tokens(source), source);
    }
  }
});

test('ko-only approval keeps 1.7.0 acknowledgements and mixed languages keep explicit approval', () => {
  withLocale('ko', () => {
    for (const text of ['좋네', '응 그렇게 해', '확정 부탁해']) assert.equal(explicitSubmarineApproval(text), true, text);
    for (const text of ['아직 저장하지 마', '저장해도 될까?', '저장 전에 읽어 줘']) assert.equal(explicitSubmarineApproval(text), false, text);
  }, 'ko-KR');
  for (const [locale, speech] of [['ko', 'en-US'], ['en', 'ko-KR']] as const) {
    withLocale(locale, () => {
      for (const text of ['좋네', 'no, don’t save', "no, don't save"]) assert.equal(explicitSubmarineApproval(text), false, text);
      assert.equal(explicitSubmarineApproval('저장해'), true);
    }, speech);
  }
});

test('ko pointing commands reach the existing context and dialogue models without timed cues', async () => {
  const reached = new Error('fixture model reached');
  const stub = async () => { throw reached; };
  for (const text of ['여기서 저기로 이어 줘', '이거 공개로 연결해 줘']) {
    await assert.rejects(withLocale('ko', () => reasonSubmarine({
      doc, request: { rev: 2, text, focus: [], history: [] }, signal: new AbortController().signal,
    }, stub), 'ko-KR'), reached);
    await assert.rejects(withLocale('ko', () => converseSubmarine(request(text), stub), 'ko-KR'), reached);
  }
});
