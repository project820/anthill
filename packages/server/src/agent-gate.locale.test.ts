import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import { appLocales, normalizeNode, tr, type AgentCommand, type FlowDoc } from '@aflow/core';
import { Refusal, SUBMARINE_ACTOR, Submarine } from './agent-gate.ts';
import { Editing } from './editing.ts';
import { withLocale } from './language.ts';
import { Store } from './store.ts';

function fixture(t: TestContext) {
  const store = new Store(':memory:');
  t.after(() => store.close());
  const date = '2026-12-26T00:00:00.000Z', now = () => Date.parse(date);
  const doc: FlowDoc = {
    flow: { id: 'f_locale', title: '원문 보드', layout: 'LR', rev: 0, mode: 'concept', arrange: 'free', created_at: date, updated_at: date },
    nodes: [normalizeNode({ id: 'target', kind: 'draft', title: '원문' })],
    edges: [],
  };
  store.saveDoc(doc);
  const sent: unknown[] = [];
  const editing = new Editing(store, now, (_id, message) => sent.push(message));
  const gate = new Submarine(store, editing, now);
  const id = doc.flow.id;
  return { doc, sent, store, editing, gate, id, ...gate.start(id, { window_id: 'window' }) };
}

test('표기를 바꿔도 이전 미리보기, 해시와 확정 조건이 유지된다', (t) => {
  const { sent, store, gate, id, session_id, epoch } = fixture(t);
  const title = '수정 {0} / 文';
  const command: AgentCommand = { type: 'rename', id: 'target', title };
  const body = { session_id, epoch, request_id: 'rename', base_rev: 0, command };
  const proposal = withLocale('en', () => gate.propose(id, body));
  assert.equal(proposal.summary, 'Rename · 원문 → ' + title);
  assert.equal(proposal.digest, createHash('sha256').update(JSON.stringify([command, proposal.ops, 0])).digest('hex'));
  for (const locale of appLocales) assert.deepEqual(withLocale(locale, () => gate.propose(id, body)), proposal);

  const confirm = { session_id, epoch, proposal_id: proposal.proposal_id };
  assert.throws(() => withLocale('ja', () => gate.confirm(id, { ...confirm, digest: 'invalid' })), (error) => error instanceof Refusal && error.code === 'stale_proposal');
  assert.equal(store.doc(id)!.flow.rev, 0);
  assert.equal(sent.length, 0);

  const receipt = withLocale('fr', () => gate.confirm(id, { ...confirm, digest: proposal.digest }));
  assert.equal(receipt.summary, proposal.summary);
  assert.equal(store.doc(id)!.nodes[0].title, title);
  assert.equal(store.oplog(id, 0)[0].actor, SUBMARINE_ACTOR);
  assert.equal(sent.length, 1);
});

test('권한 우회와 취소된 제안은 모든 표기에서 거절한다', (t) => {
  const { sent, store, gate, id, session_id, epoch } = fixture(t);
  const command = { type: 'rename', id: 'target', title: 'New' };
  const body = { session_id, epoch, request_id: 'rename', base_rev: 0, command };
  const proposal = gate.propose(id, body);
  gate.withdraw(id, { session_id, epoch, proposal_id: proposal.proposal_id });
  for (const locale of appLocales) withLocale(locale, () => {
    assert.throws(() => gate.propose(id, { ...body, approved: true }), (error) => error instanceof Refusal && error.code === 'invalid' &&
      error.message === tr(locale, '요청에 쓸 수 없는 항목입니다: {0}', 'approved'));
    assert.throws(() => gate.confirm(id, { session_id, epoch, proposal_id: proposal.proposal_id, digest: proposal.digest }),
      (error) => error instanceof Refusal && error.code === 'stale_proposal');
  });
  assert.equal(store.doc(id)!.flow.rev, 0);
  assert.equal(sent.length, 0);
});

test('다른 언어로 확정하다 충돌하면 원래 형식으로 거절을 기록한다', (t) => {
  const { store, editing, gate, id, session_id, epoch } = fixture(t);
  const command = { type: 'rename', id: 'target', title: 'New' };
  const proposal = withLocale('fr', () => gate.propose(id, { session_id, epoch, request_id: 'rename', base_rev: 0, command }));
  editing.edit(id, [{ op: 'node.update', id: 'target', set: { title: '직접 수정한 원문' } }], 'owner', 0);
  const source = '미리보기 뒤에 가리킨 노드가 바뀌었습니다. 다시 확인해 주세요.';
  assert.throws(() => withLocale('es', () => gate.confirm(id, { session_id, epoch, proposal_id: proposal.proposal_id, digest: proposal.digest })),
    (error) => error instanceof Refusal && error.code === 'conflict' && error.message === tr('es', source));
  assert.notEqual(tr('es', source), source);
  const row = store.agents.get(id, proposal.proposal_id)!;
  assert.equal(row.state, 'refused');
  assert.equal(row.refusal, 'conflict: ' + source);
  assert.equal(store.doc(id)!.nodes[0].title, '직접 수정한 원문');
});
