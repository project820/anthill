import { confirmedFetch, fakeTouch } from './confirm.fixture.ts';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { normalizeNode, type AgentCommand, type AtomicEdit, type FlowDoc, type FlowEdge, type FlowNode, type Op } from '@aflow/core';
import { createSubmarineApi, SubmarineError } from '../../web/src/submarineApi.ts';
import { createApp } from './app.ts';
import { seed } from './seed.fixture.ts';
import { guestToken } from './session.fixture.ts';

/** Several edits said at once on a real board: one card, one save, one way back. */
const node = (id: string, x: number, more: Partial<FlowNode> = {}) => normalizeNode({ id, kind: 'draft', title: id, x, ...more });
const line = (id: string, source: string, target: string, more: Partial<FlowEdge> = {}): FlowEdge => ({ id, source, target, label: '', ...more });
const plan = (...steps: AtomicEdit[]): AgentCommand => ({ type: 'plan', steps });
const insert = (title: string, edge: string, source: string, target: string): AtomicEdit => ({ type: 'insert', edge, source, target, kind: 'draft', title });
const add = (title: string, after?: string): AtomicEdit => ({ type: 'add', kind: 'draft', title, ...(after && { after }) });
const rename = (id: string, title: string): AtomicEdit => ({ type: 'rename', id, title });
const connect = (source: string, target: string): AtomicEdit => ({ type: 'connect', source, target });
const between = plan(insert('X', 'e1', 'a', 'b'), insert('Y', '$1', '$1', 'b'));

async function fixture(t: TestContext, change: (doc: FlowDoc) => void = () => {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'aflow-plan-')), at = '2026-12-26T00:00:00.000Z';
  const start: FlowDoc = { flow: { id: 'f', title: '예약', layout: 'LR', rev: 0, created_at: at, updated_at: at, mode: 'concept', arrange: 'free' },
    nodes: [node('a', 0), node('b', 900, { parent: 'a' }), node('c', 900, { y: 400 })], edges: [line('e0', 'a', 'c'), line('e1', 'a', 'b', { label: '맞으면' })] };
  change(start);
  seed(dataDir, start);
  const open = () => createApp({ touch: fakeTouch, listModels: async () => [], dataDir, humanToken: 'test-token', submarine: true });
  let app = open(), origin = await app.listen(0, '127.0.0.1');
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const ask = async (path: string, body?: object) => {
    const response = await confirmedFetch(origin + '/api/flows/f' + path, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { 'content-type': 'application/json', 'x-human-token': 'test-token' } });
    const json = await response.json();
    assert.equal(response.status, 200, json.error);
    return json;
  };
  let lose = false;
  const api = createSubmarineApi({ actor: '나', token: guestToken(dataDir) }, 'w', async (url, init) => {
    const headers = new Headers(init?.headers), { referrerPolicy: _, ...rest } = init!;
    headers.set('origin', origin); headers.set('sec-fetch-site', 'same-origin');
    const response = await fetch(origin + String(url), { ...rest, headers });
    if (lose) { lose = false; await response.text(); throw new TypeError('fetch failed'); }
    return response;
  });
  const doc = async (): Promise<FlowDoc> => (await ask('')).doc;
  await api.start('f');
  const propose = async (command: AgentCommand) => api.propose(command, (await doc()).flow.rev);
  return { api, ask, doc, propose, before: await doc(), save: async (command: AgentCommand) => api.confirm(await propose(command)),
    edit: (...ops: Op[]) => ask('/ops', { ops }), loseNext: () => { lose = true; },
    async restart(offline: (db: DatabaseSync) => void = () => {}) {
      await app.close();
      const db = new DatabaseSync(join(dataDir, 'aflow.db'));
      try { offline(db); } finally { db.close(); }
      app = open(); origin = await app.listen(0, '127.0.0.1');
    } };
}
const refused = (code: string, message = /./) => (error: unknown) => { assert.ok(error instanceof SubmarineError, String(error)); assert.equal(error.code, code, error.message); assert.match(error.message, message); return true; };
const content = ({ nodes, edges }: FlowDoc) => ({ nodes: [...nodes].sort((a, b) => a.id.localeCompare(b.id)), edges: [...edges].sort((a, b) => a.id.localeCompare(b.id)) });
/** The lines by the names of their ends. */
const links = ({ nodes, edges }: FlowDoc) => edges.map((edge) => [edge.source, edge.target].map((id) => nodes.find((item) => item.id === id)!.title).join('→')).sort();

test('여러 단계를 카드 하나로 보이고 한 번에 저장하며, 한 번에 되돌리고 다시 적용한다', async (t) => {
  const cases: [string, AgentCommand, string[]][] = [
    ['A와 B 사이에 둘을 차례로', between, ['X→Y', 'Y→b', 'a→X', 'a→c']],
    ['새 단계 뒤에 새 단계', plan(add('X', 'b'), add('Y', '$1')), ['X→Y', 'a→b', 'a→c', 'b→X']],
    ['만들고 이름 바꾸기', plan(add('X', 'b'), rename('$1', '검수')), ['a→b', 'a→c', 'b→검수']],
    ['다섯 가지를 함께', plan(add('X', 'b'), add('Y', '$1'), connect('$2', 'c'), rename('c', '배송'), insert('Z', '$3', '$2', 'c')), ['X→Y', 'Y→Z', 'Z→배송', 'a→b', 'a→배송', 'b→X']],
    ['끼운 뒤 바로 가는 선을 새로 잇기', plan(insert('X', 'e1', 'a', 'b'), connect('a', 'b')), ['X→b', 'a→X', 'a→b', 'a→c']],
    ['이은 선에 끼우기', plan(connect('b', 'c'), insert('X', '$1', 'b', 'c')), ['X→c', 'a→b', 'a→c', 'b→X']],
  ];
  for (const [name, command, expected] of cases) await t.test(name, async (t) => {
    const f = await fixture(t), shown = await f.propose(command), count = command.type === 'plan' ? command.steps.length : 0;
    assert.deepEqual(await f.doc(), f.before, '미리보기는 보드를 바꾸지 않는다');
    assert.equal(shown.steps?.length, count);
    const receipt = await f.api.confirm(shown), after = await f.doc();
    assert.deepEqual(links(after), expected);
    assert.deepEqual([after.flow.rev, receipt.type, receipt.steps], [1, 'plan', shown.steps], '판본은 한 번만 오른다');
    const made = receipt.steps!.flatMap(({ node }) => node ?? []);
    assert.deepEqual(receipt.targets.nodes.slice(receipt.targets.nodes.length - made.length), made, '새 노드는 만든 순서로 마지막에 온다');
    await f.restart();
    for (let round = 0; round < 2; round++) {
      await f.save({ type: 'undo' });
      assert.deepEqual(content(await f.doc()), content(f.before));
      await f.save({ type: 'redo' });
      assert.deepEqual(content(await f.doc()), content(after));
    }
    await f.save({ type: 'undo' });
    assert.deepEqual(content(await f.doc()), content(f.before));
    assert.equal((await f.api.status('f')).undo, undefined);
  });
});

test('한 단계라도 안 되면 아무것도 저장하지 않고 몇 번째인지 알린다', async (t) => {
  const f = await fixture(t, (doc) => { doc.nodes.push(node('g', 1500, { kind: 'group' }), node('in', 0, { group: 'g' }), node('d', 1200, { kind: 'decision', outcomes: ['예'] })); });
  const tries: [AgentCommand, string, RegExp][] = [
    [plan(add('X', 'b'), add('Y', '$1'), rename('gone', 'z')), 'conflict', /^3번째/],
    [plan(insert('X', 'e1', 'a', 'b'), insert('Y', 'e1', 'a', 'b')), 'conflict', /^2번째/],
    [plan(add('X', 'in'), connect('$1', 'c')), 'invalid', /^2번째.*그룹/],
    [plan(add('X'), connect('d', '$1')), 'invalid', /^2번째.*조건/],
    [plan(add('X'), add('Y', '$2')), 'invalid', /^2번째/],
    [plan(), 'invalid', /./],
    [plan(...Array.from({ length: 6 }, () => add('x'))), 'invalid', /5개/],
    [{ type: 'plan', steps: [add('X'), { type: 'undo' }] } as unknown as AgentCommand, 'invalid', /^2번째/],
    [{ type: 'plan', steps: [add('X'), { type: 'delete', id: 'a' }] } as unknown as AgentCommand, 'invalid', /^2번째/],
  ];
  for (const [command, code, message] of tries) await assert.rejects(f.propose(command), refused(code, message), JSON.stringify(command));
  assert.deepEqual(await f.doc(), f.before);
  assert.equal((await f.api.status('f')).undo, undefined);
});

test('미리보기 뒤에 어느 단계의 대상이든 바뀌면 전부 보류하고, 관계없는 편집은 남긴다', async (t) => {
  const both = plan(insert('X', 'e1', 'a', 'b'), add('Y', '$1'), rename('c', '배송'));
  const tries: [string, AgentCommand, Op[], boolean][] = [
    ['셋째 단계 노드의 이름', both, [{ op: 'node.update', id: 'c', set: { title: '포장' } }], false],
    ['셋째 단계 노드를 지움', both, [{ op: 'node.delete', id: 'c' }], false],
    ['첫 단계 선의 이름', both, [{ op: 'edge.update', id: 'e1', set: { label: '아니면' } }], false],
    ['첫 단계 선을 같은 번호로 다시 그림', both, [{ op: 'edge.delete', id: 'e1' }, { op: 'edge.add', edge: line('e1', 'a', 'b', { label: '맞으면' }) }], false],
    ['둘째 단계가 끼울 선', plan(add('X'), insert('Y', 'e0', 'a', 'c')), [{ op: 'edge.update', id: 'e0', set: { when: '예' } }], false],
    ['둘째 단계가 이을 선을 사람이 먼저 이음', plan(add('X'), connect('b', 'c')), [{ op: 'edge.add', edge: line('e9', 'b', 'c') }], false],
    ['끼운 자리의 위아래 관계', both, [{ op: 'node.update', id: 'b', set: { parent: 'c' } }], false],
    ['둘째 단계가 이을 자리의 연결점', plan(add('X'), connect('b', 'c')), [{ op: 'node.update', id: 'b', set: { outputs: [{ id: 'out', label: '나감' }] } }], false],
    ['묶지 않은 연결의 연결점', connect('b', 'c'), [{ op: 'node.update', id: 'b', set: { outputs: [{ id: 'out', label: '나감' }] } }], false],
    ['다른 노드와 선', both, [{ op: 'node.add', node: { id: 'd', title: 'd', x: 2000 } }, { op: 'edge.update', id: 'e0', set: { label: '따로' } }], true],
    ['대상의 자리와 글', both, [{ op: 'node.update', id: 'c', set: { x: 1000, body: '상자' } }], true],
  ];
  for (const [name, command, ops, fine] of tries) await t.test(name, async (t) => {
    const f = await fixture(t), shown = await f.propose(command);
    await f.edit(...ops);
    const now = await f.doc();
    if (!fine) {
      await assert.rejects(f.api.confirm(shown), refused('conflict'));
      assert.deepEqual(await f.doc(), now, '일부만 저장되지 않는다');
      await assert.rejects(f.api.confirm(shown), refused('stale_proposal'));
      return;
    }
    await f.api.confirm(shown);
    assert.equal((await f.doc()).nodes.length, now.nodes.length + 2);
    await f.save({ type: 'undo' });
    assert.deepEqual(content(await f.doc()), content(now), '되돌려도 사람이 한 편집은 남는다');
  });
  await t.test('말하는 사이 둘째 단계의 대상이 바뀜', async (t) => {
    const f = await fixture(t);
    await f.edit({ op: 'node.update', id: 'c', set: { title: '포장' } });
    await assert.rejects(f.api.propose(plan(add('X'), rename('c', '배송')), 0), refused('conflict'));
  });
});

test('저장한 뒤 사람이 더한 것이 있으면 묶음 전체를 그대로 두고 이유를 알린다', async (t) => {
  const tries: [string, (x: string, y: string) => Op[], RegExp][] = [
    ['둘째 새 노드에 글', (_, y) => [{ op: 'node.update', id: y, set: { body: '계좌 확인' } }], /글/],
    ['첫 새 노드에서 새 선', (x) => [{ op: 'edge.add', edge: line('e9', x, 'c') }], /선/],
    ['새 노드 아래에 다른 노드', (x) => [{ op: 'node.update', id: 'c', set: { parent: x } }], /딸린/],
    ['새 노드 아래에 새 노드', (_, y) => [{ op: 'node.add', node: { id: 'd', title: 'd', parent: y } }], /딸린/],
    ['새 노드끼리의 자리 관계', (_, y) => [{ op: 'node.update', id: y, set: { parent: null } }], /고친/],
    ['새 노드를 지움', (x) => [{ op: 'node.delete', id: x }], /./],
    ['앞 선을 옮김', () => [{ op: 'edge.update', id: 'e1', set: { target: 'c' } }], /선/],
  ];
  for (const [name, change, message] of tries) await t.test(name, async (t) => {
    const f = await fixture(t), { steps } = await f.save(between);
    await f.edit(...change(steps![0].node!, steps![1].node!));
    const now = await f.doc();
    await assert.rejects(f.propose({ type: 'undo' }), refused('undo_blocked', message));
    assert.deepEqual(await f.doc(), now);
  });
  await t.test('둘째 새 노드에 단 주석', async (t) => {
    const f = await fixture(t), { steps } = await f.save(between);
    await f.ask('/threads', { target_type: 'node', target_id: steps![1].node!, body: '확인 필요' });
    await assert.rejects(f.propose({ type: 'undo' }), refused('undo_blocked', /주석/));
  });
  await t.test('뒤에 한 AI 편집이 이어져 있으면 앞 묶음만 되돌리지 않는다', async (t) => {
    const f = await fixture(t), first = await f.save(between);
    await f.save(plan(add('Z', first.steps![1].node!), rename('$1', 'Z2')));
    const now = await f.doc();
    await assert.rejects(f.propose({ type: 'undo', receipt_id: first.receipt_id }), refused('undo_blocked'));
    assert.deepEqual(await f.doc(), now);
    await f.save({ type: 'undo' });
    await f.save({ type: 'undo' });
    assert.deepEqual(content(await f.doc()), content(f.before));
  });
  await t.test('되돌린 뒤 이을 노드가 없어지면 다시 적용하지 않는다', async (t) => {
    const f = await fixture(t);
    await f.save(between);
    await f.save({ type: 'undo' });
    await f.edit({ op: 'node.delete', id: 'b' });
    const now = await f.doc();
    await assert.rejects(f.propose({ type: 'redo' }), refused('undo_blocked'));
    assert.deepEqual(await f.doc(), now);
  });
});

test('답을 못 받거나 서버를 다시 켜도 한 번만 저장된다', async (t) => {
  const f = await fixture(t), shown = await f.propose(between);
  await f.restart();
  f.loseNext();
  const receipt = await f.api.confirm(shown).catch(async () => { await f.restart(); return f.api.confirm(shown); });
  assert.deepEqual(await f.api.confirm(shown), receipt);
  assert.deepEqual([(await f.doc()).flow.rev, (await f.doc()).nodes.length], [1, 5]);
});

test('중단, 취소, 새 미리보기, 공유 뒤에는 늦은 확정이 저장되지 않는다', async (t) => {
  const ends: [string, (f: Awaited<ReturnType<typeof fixture>>, shown: Awaited<ReturnType<Awaited<ReturnType<typeof fixture>>['propose']>>) => Promise<unknown>][] = [
    ['중단', (f) => f.api.interrupt()], ['취소', (f, shown) => f.api.withdraw(shown)], ['새 미리보기', (f) => f.propose(plan(add('Z'), add('W', '$1')))],
    ['공유', (f) => f.ask('/room', { enabled: true })],
  ];
  for (const [name, end] of ends) await t.test(name, async (t) => {
    const f = await fixture(t), shown = await f.propose(between);
    await end(f, shown);
    await assert.rejects(f.api.confirm(shown), SubmarineError);
    assert.deepEqual(content(await f.doc()), content(f.before));
  });
});

test('조건, 주석, 스스로 정렬하던 보드에서도 한 묶음으로 저장되고 되돌아온다', async (t) => {
  await t.test('갈림길의 조건 선', async (t) => {
    const f = await fixture(t, (doc) => { doc.nodes.push(node('d', 1300, { kind: 'decision', outcomes: ['예', '아니오'] })); doc.edges.push(line('e2', 'd', 'c', { when: '예' })); });
    await f.ask('/threads', { target_type: 'edge', target_id: 'e2', body: '확인 필요' });
    const shown = await f.propose(plan(rename('b', '예약 확정'), insert('X', 'e2', 'd', 'c'), insert('Y', '$2', '$2', 'c')));
    assert.match(shown.warnings.join(), /주석.*예/);
    const { steps } = await f.api.confirm(shown), after = await f.doc();
    assert.deepEqual(after.edges.filter(({ when }) => when), [line('e2', 'd', steps![1].node!, { when: '예' })]);
    await f.save({ type: 'undo' });
    assert.deepEqual(content(await f.doc()), content(f.before));
  });
  await t.test('스스로 정렬하던 보드', async (t) => {
    const f = await fixture(t, (doc) => { delete doc.flow.arrange; }), places = f.before.nodes.map(({ id }, i) => ({ id, x: 50 + i * 300, y: 10 }));
    await f.api.confirm(await f.api.propose(between, 0, { layout: places }));
    const spots = (await f.doc()).nodes.slice(0, 3).map(({ id, x, y }) => ({ id, x, y }));
    assert.deepEqual([spots[0], spots[2]], [places[0], places[2]]);
    assert.ok(spots[1].x > places[1].x && spots[1].y === places[1].y, '두 단계가 들어갈 만큼만 뒤로 간다');
    await f.save({ type: 'undo' });
    const back = await f.doc();
    assert.deepEqual([links(back), back.nodes.map(({ id, x, y }) => ({ id, x, y }))], [links(f.before), places]);
  });
});

test('단계별 번호가 없는 이전 기록도 확정하고 되돌릴 수 있다', async (t) => {
  const f = await fixture(t), shown = await f.propose(insert('X', 'e1', 'a', 'b'));
  await f.restart((db) => {
    const row = JSON.parse(String(db.prepare('SELECT json FROM agent_receipts WHERE id = ?').get(shown.proposal_id)!.json));
    assert.equal(row.ids.length, 1);
    delete row.ids;
    db.prepare('UPDATE agent_receipts SET json = ? WHERE id = ?').run(JSON.stringify(row), shown.proposal_id);
  });
  await f.api.confirm(shown);
  assert.deepEqual(links(await f.doc()), ['X→b', 'a→X', 'a→c']);
  await f.save({ type: 'undo' });
  assert.deepEqual(content(await f.doc()), content(f.before));
});
