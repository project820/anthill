import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { appLocales, catalogs, normalizeEdge, normalizeNode, tr, type FlowDoc, type Messages } from '@aflow/core';
import extra from '../../core/src/locales/author-extra.ts';
import { Assistant, boardOps } from './assistant.ts';
import { Brainstorm } from './brainstorm.ts';
import { Editing } from './editing.ts';
import { EvidenceLog, labState } from './evidence.ts';
import { askHelp } from './helper.ts';
import { requestLocale, withLocale } from './language.ts';
import { Store } from './store.ts';

const source = '원문 «Haneul» 4,000 USD';
const selection = { agent: 'codex', model: null, effort: null } as const;
const doc: FlowDoc = {
  flow: { id: 'f_author_edge', title: '모의 보드', rev: 0, mode: 'concept', brainstorm: true, layout: 'LR', created_at: '', updated_at: '' },
  nodes: [normalizeNode({ id: 'source', kind: 'draft', title: '연결선', body: source }),
    normalizeNode({ id: 'target', kind: 'draft', title: '원문' })],
  edges: [normalizeEdge({ id: 'edge', source: 'source', target: 'target', label: '근거', relation: '근거', description: source })],
};

function fixture(t: TestContext, board = doc) {
  const store = new Store(':memory:');
  store.saveDoc(board);
  const edit = new Editing(store, () => 0, () => {});
  t.after(() => store.close());
  return { id: board.flow.id, store, edit };
}

test('새 언어팩은 기존 카탈로그와 겹치지 않고 모든 표기의 치환자를 보존한다', () => {
  const pack: Messages = extra;
  const others = catalogs.filter(catalog => catalog !== pack);
  for (const [key, row] of Object.entries(pack)) {
    assert.ok(others.every(catalog => !Object.hasOwn(catalog, key)), key);
    assert.equal(row.length, appLocales.length - 1, key);
    const fields = (value: string) => [...value.matchAll(/\{\d+\}/gu)].map(match => match[0]).sort();
    for (const translation of row) {
      assert.ok(translation.trim());
      assert.deepEqual(fields(translation), fields(key), key);
    }
  }
});

test('근거 질문 캐시는 언어별 표시를 돌려주고 판본과 작성한 원문을 보존한다', t => {
  const { id, store, edit } = fixture(t);
  const log = new EvidenceLog(store, edit);
  const target = { type: 'edge', id: 'edge' };
  const row = withLocale('en', () => log.record(id, '작성자', { kind: 'defer', target, rev: 0, revision: 0 }));
  const en = withLocale('en', () => labState(store)), ja = withLocale('ja', () => labState(store));
  assert.equal(en.queue[0].label, 'Review 근거 again?');
  assert.equal(ja.queue[0].label, '「근거」を再確認しますか？');
  assert.equal(en.queue[0].key, ja.queue[0].key);
  assert.equal(en.boards[id].versions['edge:edge'], row.version);
  assert.equal(ja.boards[id].entries[0].summary, en.boards[id].entries[0].summary);
  assert.ok(row.summary.includes('Connection meaning: ' + source));
  assert.ok(row.summary.includes('연결선 · ' + source));
  assert.throws(() => withLocale('fr', () => log.source(id, 'f_missing', 'node')),
    { status: 404, message: 'Tableau source supprimé' });
  const reason = '판단 이유를 적어 주세요.';
  const request = withLocale('ja', () => log.record(id, '작성자', { kind: 'request', target, rev: 0, revision: 1, reason }));
  assert.equal(request.reason, reason);
  assert.equal(withLocale('fr', () => labState(store)).queue[0].label, reason);
  assert.equal(request.version, row.version);
});

test('가상 검토 답변은 예약 언어를 따르고 원문과 버전 식별자를 재사용한다', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { id, store, edit } = fixture(t);
  const log = new EvidenceLog(store, edit, true);
  t.after(() => log.close());
  const row = withLocale('es', () => log.record(id, '작성자', {
    kind: 'ask', target: { type: 'edge', id: 'edge' }, rev: 0, revision: 0, value: 'Codex', session: '1', reason: source,
  }));
  const thread = row.receipt!.thread!;
  withLocale('ja', () => t.mock.timers.tick(2500));
  const saved = store.thread(thread)!;
  assert.equal(saved.messages[0].body, source);
  assert.equal(saved.messages[1].body, tr('es', '요청 r{0} · {1}', row.rev, tr('es', '검토한 항목 · {0}', row.summary.slice(0, 180))));
  assert.equal(saved.proposal?.summary, tr('es', '요청한 조건을 선 설명에 남깁니다.'));
  assert.ok(saved.proposal?.ops.some(op => op.op === 'edge.update' && op.set.description?.includes(source)));
});

test('도움말은 앱 언어를 전달하고 질문과 인용을 그대로 전달한다', async () => {
  const before = [{ question: source, answer: '원래 답변' }];
  const question = '프랑스어 오류를 확인합니다. ' + source;
  await withLocale('fr', async () => {
    const reply = await askHelp(async (_request, prompt, schema) => {
      assert.equal(requestLocale(), 'fr');
      assert.ok(prompt.includes('output in French,'));
      assert.ok(prompt.includes('explicitly names an output language'));
      assert.ok(prompt.endsWith(JSON.stringify({ history: before, question })));
      assert.deepEqual(schema.required, ['answer', 'can', 'related']);
      return { output: { answer: source, can: 'partly', related: [] } };
    }, selection, question, before, '');
    assert.equal(reply.answer, source);
    await assert.rejects(askHelp(async () => ({ error: source }), selection, question, before, ''),
      { status: 502, message: /^Aucune réponse.*paramètres\.$/ });
  });
});

test('편집안 JSON 오류는 재시도 뒤 안전한 문구를 보여주고 보드를 편집하지 않는다', { timeout: 2000 }, async t => {
  const { id, store, edit } = fixture(t);
  let finish!: () => void;
  const done = new Promise<void>(resolve => { finish = resolve; });
  const locales: string[] = [];
  const assistant = new Assistant(store, edit, {
    now: () => 0,
    broadcast: (_id, event) => {
      if (event.type === 'assistant' && event.messages.some(message => message.status === 'error')) finish();
    },
    adapter: () => async () => {
      locales.push(requestLocale());
      return { output: { reply: '', summary: '', questions: [], ops_json: source } };
    },
  });
  const [, pending] = withLocale('fr', () => assistant.start(id, '작성자', selection, { body: source })).messages;
  await withLocale('ja', () => done);
  assert.deepEqual(locales, ['fr', 'fr']);
  assert.equal(store.assistantMessage(id, pending.id)?.error, tr('fr', '편집안의 JSON 형식이 올바르지 않습니다.'));
  assert.equal(edit.doc(id).flow.rev, 0);
  assert.throws(() => withLocale('en', () => boardOps(doc, [{ op: 'arrange', layout: 'XX' }])),
    { status: 400, message: tr('en', '방향은 가로나 세로만 고를 수 있습니다.') });
});

test('브레인스토밍 오류는 모의 모델 원문을 노출하지 않고 요청 언어에 고정한다', { timeout: 2000 }, async t => {
  const { id, store, edit } = fixture(t);
  let finish!: () => void;
  const done = new Promise<void>(resolve => { finish = resolve; });
  let sentLocale: string | undefined;
  const brain = new Brainstorm(store, edit, async () => {
    sentLocale = requestLocale();
    throw new Error(source);
  }, () => 0, () => {
    if (store.setting(`brain:${id}`)?.turns[0]?.status === 'error') finish();
  });
  const started = withLocale('es', () => brain.command(id, '작성자', {
    action: 'ask', version: 0, rev: 0, targetId: 'target', requestId: 'request-a', text: source, lens: 'explore',
  }));
  assert.equal(started.turns[0].status, 'pending');
  await withLocale('fr', () => done);
  const [turn] = withLocale('ja', () => brain.read(id)).turns;
  assert.equal(sentLocale, 'es');
  assert.equal(turn.error, tr('es', '이 설정으로 응답을 받지 못했습니다. 원문은 남아 있습니다. 다시 시도하거나 모델을 선택하세요.'));
  assert.equal(turn.text, source);
  assert.equal(turn.status, 'error');
  assert.equal(edit.doc(id).flow.rev, 0);
});

test('구조의 공개 문구만 요청 언어로 대체하고 원문 인용을 비공개로 보존한다', { timeout: 2000 }, async t => {
  const board: FlowDoc = {
    flow: { ...doc.flow, title: '첫 생각' },
    nodes: [normalizeNode({ id: 'target', kind: 'draft', title: '첫 생각' })],
    edges: [],
  };
  const { id, store, edit } = fixture(t, board);
  let finish!: () => void;
  const done = new Promise<void>(resolve => { finish = resolve; });
  const brain = new Brainstorm(store, edit, async () => ({
    reply: 'Voici une structure.', understanding: 'Une partie.', ideas: [],
    outline: { title: source, parts: [{ title: source, quote: source, parent: -1, mark: 'none', comment: '' }] },
  }), () => 0, () => {
    if (store.setting(`brain:${id}`)?.turns[0]?.status === 'done') finish();
  });
  withLocale('fr', () => brain.command(id, '작성자', {
    action: 'ask', version: 0, rev: 0, targetId: 'target', requestId: 'request-b', text: source, lens: 'explore', structure: true,
  }));
  await withLocale('en', () => done);
  const saved = edit.doc(id);
  assert.equal(saved.flow.title, tr('fr', '내 구상'));
  assert.equal(saved.nodes.find(node => node.id !== 'target')?.title, tr('fr', '항목 {0}', 1));
  assert.ok(!JSON.stringify(saved).includes(source));
  assert.equal(brain.read(id).turns[0].outline?.parts[0].quote, source);
});
