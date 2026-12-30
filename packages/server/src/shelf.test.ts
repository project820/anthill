import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeEdge, normalizeNode, type FlowDoc } from '@aflow/core';
import { Shelf } from './shelf.ts';
import { Store } from './store.ts';

function fixture(t: TestContext) {
  const store = new Store(':memory:');
  t.after(() => store.close());
  let changes = 0;
  const shelf = new Shelf(store, () => { changes++; });
  const board = (id: string, title: string, nodes: Parameters<typeof normalizeNode>[0][] = [], at = 0) => {
    const time = new Date(1_700_000_000_000 + at).toISOString();
    const doc: FlowDoc = { flow: { id, title, layout: 'TB', rev: 0, mode: 'concept', created_at: time, updated_at: time }, nodes: nodes.map((node) => normalizeNode(node)), edges: [] };
    store.transaction(() => store.saveDoc(doc));
    return doc;
  };
  return { store, shelf, board, changes: () => changes };
}

test('프로젝트를 만들고 보드를 옮기고 묶음을 풀어도 보드는 남는다', (t) => {
  const { store, shelf, board, changes } = fixture(t);
  board('a', '전투'); board('b', '지도');
  const { created } = shelf.command({ action: 'create', name: ' 게임 ', flow_id: 'a' });
  shelf.command({ action: 'move', flow_id: 'b', project_id: created });
  shelf.command({ action: 'pin', flow_id: 'b', pinned: true });
  assert.deepEqual(shelf.read(), { projects: [{ id: created, name: '게임' }], boards: { a: created, b: created }, pinned: ['b'] });
  shelf.command({ action: 'move', flow_id: 'a', project_id: null });
  assert.deepEqual(shelf.read().boards, { b: created });
  shelf.forget('b');
  assert.deepEqual([shelf.read().boards, shelf.read().pinned], [{}, []]);
  shelf.command({ action: 'move', flow_id: 'a', project_id: created });
  shelf.command({ action: 'remove', project_id: created });
  assert.deepEqual(shelf.read(), { projects: [], boards: {}, pinned: [] });
  assert.equal(store.flows().length, 2);
  assert.equal(changes(), 7);
  assert.throws(() => shelf.command({ action: 'move', flow_id: 'a', project_id: 'p_none' }), { status: 404 });
  assert.throws(() => shelf.command({ action: 'move', flow_id: 'none', project_id: null }), { status: 404 });
  assert.throws(() => shelf.command({ action: 'create', name: ' ' }), { status: 400 });
});

test('보드 여러 개를 한 번에 묶고, 하나라도 없으면 아무것도 바꾸지 않는다', (t) => {
  const { shelf, board, changes } = fixture(t);
  for (const id of ['a', 'b', 'c']) board(id, id);
  const { created } = shelf.command({ action: 'create', name: '공장', flow_ids: ['a', 'b', 'a'] });
  assert.deepEqual(shelf.read().boards, { a: created, b: created });
  const { created: other } = shelf.command({ action: 'create', name: '여행', flow_ids: [] });
  shelf.command({ action: 'move', flow_ids: ['b', 'c'], project_id: other });
  assert.deepEqual(shelf.read().boards, { a: created, b: other, c: other });
  shelf.command({ action: 'move', flow_ids: ['a', 'c'], project_id: null });
  const before = shelf.read(), count = changes();
  assert.deepEqual(before.boards, { b: other });
  assert.throws(() => shelf.command({ action: 'move', flow_ids: ['a', 'none'], project_id: created }), { status: 404 });
  assert.throws(() => shelf.command({ action: 'create', name: '새것', flow_ids: ['a', 'none'] }), { status: 404 });
  assert.throws(() => shelf.command({ action: 'move', flow_ids: [], project_id: created }), { status: 400 });
  assert.throws(() => shelf.command({ action: 'move', project_id: created }), { status: 400 });
  assert.throws(() => shelf.command({ action: 'move', flow_ids: 'a', project_id: created }), { status: 400 });
  assert.throws(() => shelf.command({ action: 'move', flow_ids: [1], project_id: created }), { status: 400 });
  assert.throws(() => shelf.command({ action: 'move', flow_ids: Array.from({ length: 1001 }, () => 'a'), project_id: created }), { status: 400 });
  assert.deepEqual([shelf.read(), changes()], [before, count]);
});

test('제목, 프로젝트, 노드에 적은 말을 함께 찾고 노드 위치까지 알려 준다', (t) => {
  const { shelf, board } = fixture(t);
  board('a', '우리 가족 여행', [{ id: 'n1', title: '숙소', body: '강릉에서 바다가 보이는 방을 찾는다' }, { id: 'n2', title: '교통편' }], 1);
  board('b', '회사 워크숍', [{ id: 'n1', title: '강릉 답사' }], 2);
  board('c', '강릉', [], 3);
  assert.deepEqual(shelf.search('강릉').boards.map((hit) => hit.id), ['c', 'b', 'a']);
  const [hit] = shelf.search('가족 바다').boards;
  assert.deepEqual([hit.id, hit.nodes.map((node) => node.id)], ['a', ['n1']]);
  assert.match(hit.nodes[0].text!, /바다가 보이는/);
  shelf.command({ action: 'create', name: '가을 출장', flow_id: 'b' });
  assert.deepEqual(shelf.search('출장 답사').boards.map((item) => item.id), ['b']);
  assert.deepEqual(shelf.search('강릉', new Set(['a', 'c'])).boards.map((item) => item.id), ['b']);
  assert.deepEqual(shelf.search('  ').boards, []);
});

test('저장 형식의 낱말이나 와일드카드는 찾은 것으로 치지 않는다', (t) => {
  const { shelf, board } = fixture(t);
  board('a', '첫째', [{ id: 'n1', title: '할인 50% 적용', body: '"따옴표"와 \\ 기호' }]);
  board('b', '둘째', [{ id: 'n2', title: '할인 500원' }]);
  for (const word of ['parent', 'draft', 'pinned', '_', 'title']) assert.deepEqual(shelf.search(word).boards, [], word);
  assert.deepEqual(shelf.search('50%').boards.map((hit) => hit.id), ['a']);
  assert.deepEqual(shelf.search('"따옴표"').boards.map((hit) => hit.id), ['a']);
  assert.deepEqual(shelf.search('\\').boards.map((hit) => hit.id), ['a']);
});

test('보드 1,000개에서도 바로 찾는다', (t) => {
  const { shelf, board, store } = fixture(t);
  store.transaction(() => { /* one write per board below */ });
  for (let i = 0; i < 1000; i++) board('f' + i, '플로우 ' + i, Array.from({ length: 20 }, (_, k) => ({ id: 'n' + k, title: '단계 ' + k, body: i === 777 && k === 3 ? '숨은 보물 상자' : '몬스터가 나오는 구간을 점검한다' })), i);
  const start = performance.now(), found = shelf.search('보물 상자').boards;
  assert.deepEqual(found.map((hit) => [hit.id, hit.nodes[0].id]), [['f777', 'n3']]);
  assert.ok(performance.now() - start < 1500, String(performance.now() - start));
  const many = shelf.search('몬스터');
  assert.equal(many.boards.length, 40);
  assert.equal(many.more, true);
});
