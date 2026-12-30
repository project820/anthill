import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appLocales, executableDoc, lint, templateDoc, templates, tr, type FlowDoc, type FlowNode, type Op, type Thread } from '@aflow/core';
import { catalogs, type Messages } from '../../core/src/messages.ts';
import { checkEditorOps } from './room-access.ts';
import { Editing } from './editing.ts';
import { withLocale } from './language.ts';
import type { Store } from './store.ts';

function fixture() {
  const docs = new Map<string, FlowDoc>(), threads = new Map<string, Thread>();
  const store = {
    setting: () => undefined,
    addOps: () => {},
    threads: () => [...threads.values()],
    transaction: <T>(save: () => T) => save(),
    doc: (id: string) => docs.get(id),
    saveDoc: (doc: FlowDoc) => docs.set(doc.flow.id, structuredClone(doc)),
    thread: (id: string) => threads.get(id),
    saveThread: (thread: Thread) => threads.set(thread.id, structuredClone(thread)),
  } as unknown as Store;
  return { editing: new Editing(store, () => 0, () => {}), store };
}

const graph = (doc: FlowDoc) => ({
  nodes: doc.nodes.map(({ title, body, inputs, outputs, ...node }) => ({
    ...node,
    inputs: inputs?.map(({ label, ...port }) => port),
    outputs: outputs?.map(({ label, ...port }) => port),
  })),
  edges: doc.edges,
  branches: executableDoc(doc).edges,
});
const templateMessages: Messages = Object.assign({}, ...catalogs);
const labels = (node: FlowNode) =>
  [node.title, node.body, ...node.inputs?.map(port => port.label) ?? [], ...node.outputs?.map(port => port.label) ?? []];

for (const [index, locale] of appLocales.entries()) test('실제 템플릿 보드의 문구와 실행 경로 · ' + locale, () => {
  const { editing } = fixture();
  const translated = (text: string) => {
    if (!text || index === 0) return text;
    const row = templateMessages[text];
    assert.ok(row?.[index - 1], text);
    return row[index - 1];
  };
  withLocale(locale, () => {
    for (const template of templates) {
      const original = templateDoc(template);
      const title = translated(template.title);
      const board = editing.create(title, 'concept', template.id);
      assert.deepEqual(editing.doc(board.flow.id), board);
      for (const key of [template.label, template.title, template.summary])
        assert.equal(tr(locale, key), translated(key));
      assert.equal(templateDoc(template, {}, locale).flow.title, title);
      assert.equal(board.flow.title, title);
      assert.deepEqual(graph(board), graph(original), template.id);
      assert.deepEqual(board.nodes.map(labels), original.nodes.map(node => labels(node).map(translated)), template.id);
    }
  });
});

test('기본 노드와 연습 보드는 요청 언어를 따르고 직접 붙인 제목을 보존한다', () => {
  const { editing } = fixture();
  for (const locale of appLocales) withLocale(locale, () => {
    const board = editing.create('새 보드', 'concept');
    assert.equal(board.flow.title, '새 보드');
    assert.equal(board.nodes[0].title, tr(locale, '주제'));
    for (const starter of ['topic', 'brainstorm']) {
      const custom = editing.create('우리 가족 여행', 'concept', starter);
      assert.equal(custom.flow.title, '우리 가족 여행');
      assert.equal(custom.nodes[0].title, custom.flow.title);
    }
    const blank = editing.create(tr(locale, '새 보드'), 'concept', 'blank');
    assert.deepEqual(blank.nodes, []);
    const practice = editing.create('연습', 'concept', 'practice');
    assert.deepEqual(practice.nodes.map(({ id, title }) => [id, title]), [['n_practice_topic', tr(locale, '동네 서점 소개 글')]]);
    const workflow = editing.create('실행', 'agentic');
    assert.deepEqual(workflow.nodes.map(({ title }) => title), ['시작', '끝'].map(source => tr(locale, source)));
    assert.deepEqual(workflow.edges.map(({ source, target }) => [source, target]), [workflow.nodes.map(n => n.id)]);
  });
  assert.notEqual(tr('en', '동네 서점 소개 글'), '동네 서점 소개 글');
});

test('편집 검증 오류의 문구는 요청 언어를 따르고 필드 경로와 상태를 유지한다', () => {
  const { editing } = fixture();
  const draft = editing.create('사용자 보드', 'concept');
  const id = draft.nodes[0].id;
  const invalid = [{
    op: 'node.update', id, set: { output_schema: { properties: { amount: { required: 3 } } } },
  }] as unknown as Op[];
  withLocale('ja', () => {
    const invalidField = 'node.' + id + '.output_schema.properties.amount.required';
    assert.throws(() => editing.edit(draft.flow.id, invalid, 'test'), {
      status: 400,
      message: tr('ja', '{0}: 기대한 타입은 {1}이고 실제 타입은 {2}입니다.', invalidField, 'array', 'integer'),
    });
    assert.throws(() => editing.edit(draft.flow.id, [{ op: 'node.delete', id: 'none' }], 'test'), {
      status: 400,
      message: tr('ja', '{0}: 노드 {1}을 찾을 수 없습니다.', 'op[0] node.delete', 'none'),
    });
  });
  assert.deepEqual(editing.doc(draft.flow.id), draft);
});

test('제안의 checks는 요청 언어가 바뀌어도 한국어로 저장한다', () => {
  const { editing, store } = fixture();
  const board = editing.create('검토');
  const thread = {
    id: 'thread', flow_id: board.flow.id, status: 'open', applied_rev: null,
  } as Thread;
  store.saveThread(thread);
  const first = board.nodes[0].id;
  const ops: Op[] = [{ op: 'node.update', id: first, set: { kind: 'draft' } }];
  const proposed = withLocale('fr', () => editing.propose(thread.id, 'test', ops, '검토'));
  const saved = store.thread(thread.id)?.proposal?.checks;
  assert.deepEqual(saved, proposed.proposal?.checks);
  assert.deepEqual(saved, lint({ ...board, nodes: board.nodes.map(n => n.id === first ? { ...n, kind: 'draft' } : n) }, 'ko'));
  assert.match(saved!.issues.find(i => i.code === 'start_count')!.message, /시작 노드/);
});

test('저장한 분기 조건은 소유자가 수정한다. 잘못된 형식과 편집자 쓰기는 거부한다', () => {
  const { editing, store } = fixture();
  const doc = editing.create('분기', 'concept');
  const id = doc.nodes[0].id;
  const savedOutputConditions = { approval: [{ id: 'ok', when: 'approved' }], decision: [{ id: 'x', when: '別の値' }] };
  for (const set of [{ savedOutputConditions }, { promptResult: { source: 'file', title: '결과' } }]) {
    for (const op of [
      { op: 'node.update', id, set }, { op: 'node.add', node: { id: 'another', kind: 'draft', ...set } },
    ] as Op[]) assert.throws(() => checkEditorOps([op], doc, store), { status: 403 });
  }
  const set = { outputs: [{ id: 'ok', label: 'A' }, { id: 'x', label: 'B' }], savedOutputConditions };
  editing.edit(doc.flow.id, [{ op: 'node.update', id, set }], 'test');
  assert.deepEqual(editing.doc(doc.flow.id).nodes[0].savedOutputConditions, savedOutputConditions);
  for (const malformed of [{ approval: [{ id: 'a' }] }, { decision: [null] }, { other: [] }, 12]) {
    const bad = { op: 'node.update', id, set: { savedOutputConditions: malformed } } as unknown as Op;
    assert.throws(() => editing.edit(doc.flow.id, [bad], 'test'), { status: 400 });
  }
  assert.deepEqual(editing.doc(doc.flow.id).nodes[0].savedOutputConditions, savedOutputConditions);
});
