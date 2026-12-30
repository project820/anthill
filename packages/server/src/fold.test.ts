import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { normalizeNode, type FlowDoc } from '@aflow/core';
import { createApp } from './app.ts';
import { seed } from './seed.fixture.ts';
import { Store, type StoredAssistantMessage } from './store.ts';

const date = '2026-12-27T00:00:00.000Z', auth = { 'x-human-token': 'synthetic-owner', 'content-type': 'application/json' };
const board = (rev = 0, collapsed = false, id = 'f'): FlowDoc => ({
  flow: { id, title: '가게', layout: 'LR', rev, created_at: date, updated_at: date, mode: 'concept', arrange: 'free' },
  nodes: [normalizeNode({ id: 'out', kind: 'draft', title: '밖' }), normalizeNode({ id: 'g', kind: 'group', title: '묶음', collapsed }), normalizeNode({ id: 'in', kind: 'draft', title: '안', group: 'g' })], edges: [],
});
const said = (id: string, fold?: number, submarine = true): StoredAssistantMessage => ({ id, flow_id: 'f', role: 'user', actor: '나', body: id, intent: 'chat', questions: [], proposal: null, ...(submarine && { submarine: {} }), agent: null, model: null, effort: null, status: 'done', error: null, created_at: date, updated_at: date, fold });
async function opened(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'fold-')), path = join(dir, 'aflow.db');
  let store = new Store(path);
  t.after(async () => { store.close(); await rm(dir, { recursive: true, force: true }); });
  return { get store() { return store; }, again() { store.close(); store = new Store(path); return store; }, raw(sql: string) { const db = new DatabaseSync(path); try { db.exec(sql); } finally { db.close(); } } };
}
const ids = (store: Store, submarine = true) => store.saidSince('f', store.fold('f'), submarine, 20).map(({ id }) => id);

test('접는 저장마다 순번이 하나 오르고, 펼치거나 다시 열어도 물러나지 않는다', async (t) => {
  const f = await opened(t), at = () => { const { n, rev } = f.store.fold('f'); return [n, rev]; };
  f.store.saveDoc(board());
  assert.deepEqual(f.store.fold('f'), { n: 0, rev: 0, aside: false, thoughts: false });
  f.store.saveDoc({ ...board(1), nodes: board().nodes.slice(0, 2) });
  f.store.saveDoc({ ...board(2, true), nodes: board(2, true).nodes.slice(0, 2) });
  assert.deepEqual(at(), [0, 0], 'an empty group hides nothing');
  f.store.saveDoc(board(3)); f.store.saveDoc(board(4, true));
  assert.deepEqual(at(), [1, 4]);
  f.store.saveDoc(board(5));
  assert.deepEqual(at(), [1, 4]);
  f.again();
  assert.deepEqual(at(), [1, 4]);
  f.store.saveDoc(board(6, true)); f.store.saveDoc(board(7, true));
  assert.deepEqual(at(), [2, 6], 'folded already');
  assert.deepEqual([f.store.fold('f').aside, f.store.fold('f').thoughts], [true, true]);
});

test('경계는 편집과 같은 거래에 있다: 편집이 되돌려지면 경계도 없다', async (t) => {
  const f = await opened(t);
  f.store.saveDoc(board());
  assert.throws(() => f.store.transaction(() => { f.store.saveDoc(board(1, true)); assert.equal(f.store.fold('f').n, 1); throw new Error('멈춤'); }), /멈춤/);
  assert.deepEqual([f.store.fold('f').n, f.store.doc('f')?.flow.rev], [0, 0]);
});

test('같은 밀리초에 한 말도 순번으로 갈리고, 순번이 없는 말은 앞의 것이다', async (t) => {
  const f = await opened(t);
  f.store.saveDoc(board());
  for (const one of [said('앞', 0), said('순번 없음')]) f.store.saveAssistantMessage(one);
  assert.deepEqual(ids(f.store), ['앞']);
  f.store.saveDoc(board(1, true));
  f.store.saveAssistantMessage(said('뒤', 1));
  // Asked before and answered after: it keeps the number it was asked under.
  f.store.saveAssistantMessage(said('걸친 답', 0));
  assert.deepEqual(ids(f.store), ['뒤']);
  assert.equal(f.store.saidBefore('f', f.store.fold('f')), true);
});

test('옛 DB는 한 번만 표시되고, 대화가 있던 보드만 앞의 것을 넘기지 않는다', async (t) => {
  const f = await opened(t);
  f.store.saveDoc(board()); f.store.saveDoc(board(0, false, 'quiet'));
  f.store.saveAssistantMessage(said('옛말'));
  f.raw('DELETE FROM fold_boundaries');
  f.again().markFolds();
  const old = f.store.fold('f');
  assert.equal(old.aside, true);
  assert.deepEqual(ids(f.store), []);
  assert.equal(f.store.saidBefore('f', old), true);
  const quiet = f.store.fold('quiet');
  assert.deepEqual([quiet.aside, quiet.thoughts, f.store.saidBefore('quiet', quiet)], [false, false, false]);
  f.store.saveAssistantMessage(said('새말', old.n));
  f.again().markFolds();
  assert.deepEqual([f.store.fold('f'), ids(f.store)], [old, ['새말']]);
});

test('이 기록을 모르는 판이 그사이 고친 보드는 확인할 수 없어 경계로 본다', async (t) => {
  const f = await opened(t);
  f.store.saveDoc(board());
  f.store.saveAssistantMessage(said('앞', 0));
  f.raw("UPDATE flows SET rev = 3 WHERE id = 'f'");
  f.again();
  assert.deepEqual([f.store.fold('f').n, f.store.fold('f').rev, ids(f.store)], [1, 3, []]);
  assert.equal(f.store.fold('f').n, 1, 'once');
});

test('비우면 가려진 것이 없을 때만 오른쪽 AI의 대화를 다시 넘기고, 생각 펼치기가 남아 있으면 그것은 넘기지 않는다', async (t) => {
  const f = await opened(t), brain = { version: 1, turns: [{ id: 'b' }] } as never;
  f.store.saveDoc(board()); f.store.saveDoc(board(1, true));
  f.store.clearAssistantMessages('f');
  assert.equal(f.store.fold('f').aside, true, 'still folded');
  f.store.saveDoc(board(2));
  assert.equal(f.store.fold('f').aside, true, 'not wiped out since');
  f.store.setSetting('brain:f', brain);
  f.store.clearAssistantMessages('f');
  assert.deepEqual([f.store.fold('f').aside, f.store.fold('f').thoughts], [false, true]);
  f.store.setSetting('brain:f', { version: 1, turns: [] } as never);
  f.store.clearAssistantMessages('f');
  assert.equal(f.store.fold('f').thoughts, false);
  f.store.saveDoc(board(3, true));
  assert.deepEqual([f.store.fold('f').aside, f.store.fold('f').thoughts], [true, true]);
});

test('화면과 다른 프로그램의 편집, 옆 제안의 적용, 주석 제안의 수락, 지운 것을 접힌 곳에 되살리기가 모두 경계를 남긴다', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'fold-app-'));
  const names = ['a', 'b', 'c', 'd', 'e', 'h', 'i', 'j'];
  seed(dir, ...names.map((id) => { const doc = board(0, id === 'd', id); return id === 'e' ? { ...doc, nodes: doc.nodes.map((node) => node.id === 'in' ? { ...node, group: undefined } : node) } as FlowDoc : doc; }));
  const app = createApp({ dataDir: dir, humanToken: auth['x-human-token'], listModels: async () => [] }), origin = await app.listen(0, '127.0.0.1');
  t.after(async () => { await app.close(); await rm(dir, { recursive: true, force: true }); });
  const post = async (path: string, body: object) => { const response = await fetch(origin + '/api' + path, { method: 'POST', headers: auth, body: JSON.stringify(body) }), json = await response.json() as any; assert.equal(response.status, 200, path + JSON.stringify(json)); return json; };
  const at = (id: string) => { const db = new DatabaseSync(join(dir, 'aflow.db'), { readOnly: true }); try { return Number(db.prepare('SELECT n FROM fold_boundaries WHERE flow_id = ?').get(id)!.n); } finally { db.close(); } };
  const fold = { op: 'node.update', id: 'g', set: { collapsed: true } }, was = Object.fromEntries(names.map((id) => [id, at(id)])), grew = (id: string) => at(id) - was[id];
  await post('/flows/a/ops', { ops: [fold] });
  assert.equal(grew('a'), 1);
  const { messages } = await post('/flows/b/assistant', { body: '접어 줘', agent: 'manual' }), id = messages[1].id;
  await post('/flows/b/assistant/' + id + '/reply', { body: '접을게요', summary: '접기', ops: [fold], base_rev: 0 });
  assert.equal(grew('b'), 0);
  const answer = (await (await fetch(origin + '/api/flows/b/assistant', { headers: auth })).json() as any).messages.at(-1);
  await post('/flows/b/assistant/' + id + '/apply', { proposal_id: answer.proposal.proposal_id });
  assert.equal(grew('b'), 1);
  await post('/flows/c/ops', { ops: [{ op: 'node.update', id: 'out', set: { title: '새 이름' } }] });
  await post('/flows/c/ops', { ops: [{ ...fold }, { ...fold, set: { collapsed: false } }] });
  assert.equal(grew('c'), 0, 'folded and unfolded in one saving');
  await post('/flows/d/ops', { ops: [{ op: 'node.update', id: 'out', set: { group: 'g' } }] });
  assert.equal(grew('d'), 1, 'moved into a folded group');
  await post('/flows/e/ops', { ops: [fold] });
  assert.equal(grew('e'), 0, 'an empty group');
  const { thread } = await post('/flows/h/threads', { target_type: 'node', target_id: 'out', body: '접어 주세요' }), made = await post('/threads/' + thread.id + '/proposal', { ops: [fold], summary: '접기' });
  await post('/threads/' + thread.id + '/accept', { proposal_id: made.thread.proposal.proposal_id });
  assert.equal(grew('h'), 1);
  // It was talked about while it showed. Folding the emptied group hides nothing, and then it comes back into it.
  await post('/flows/i/ops', { ops: [{ op: 'node.delete', id: 'in' }] });
  await post('/flows/i/ops', { ops: [fold] });
  assert.equal(grew('i'), 0);
  await post('/flows/i/ops', { ops: [{ op: 'node.add', node: board().nodes[2] }] });
  assert.equal(grew('i'), 1);
  await post('/flows/j/ops', { ops: [fold] });
  await post('/flows/j/ops', { ops: [{ op: 'node.add', node: { ...board().nodes[2], id: 'never seen' } }] });
  assert.equal(grew('j'), 2, 'nobody can say where its words come from');
  await post('/flows/j/ops', { ops: [{ op: 'node.update', id: 'never seen', set: { x: 400, pinned: true } }] });
  assert.equal(grew('j'), 2, 'only moved');
  await post('/flows/j/ops', { ops: [{ op: 'node.update', id: 'never seen', set: { body: '합친 글' } }] });
  assert.equal(grew('j'), 3);
});

test('글이 가려진 곳으로 옮겨지면 저장이 몇 번으로 나뉘든 경계이고, 새 보드의 첫 저장은 아니다', async (t) => {
  const f = await opened(t), at = () => { const { n, rev } = f.store.fold('f'); return [n, rev]; }, [out, , inside] = board().nodes, shut = { ...board(0, true).nodes[1] };
  const save = (rev: number, ...nodes: FlowDoc['nodes']) => f.store.saveDoc({ ...board(rev), nodes });
  save(0, { ...out, body: '비밀' }, shut, inside);
  assert.deepEqual([at(), f.store.fold('f').aside], [[0, 0], true], 'brought in folded');
  save(1, out, shut, inside);
  assert.deepEqual(at(), [0, 0]);
  f.again();
  save(2, out, shut, { ...inside, body: '비밀' });
  assert.deepEqual(at(), [1, 2], 'joined to a node that was folded away already');
  save(3, out, shut, { ...inside, body: '비밀', x: 700, order: 3 });
  save(4, shut, { ...inside, body: '비밀' });
  assert.deepEqual(at(), [1, 2]);
  save(5, shut, { ...inside, body: '비밀' }, { ...out, id: 'renewed', group: 'g' });
  assert.deepEqual(at(), [2, 5], 'under a new id');
  save(6, shut); save(7, shut, inside);
  assert.deepEqual(at(), [3, 7], 'brought back');
});
