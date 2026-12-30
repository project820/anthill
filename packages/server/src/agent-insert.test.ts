import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { applyOps, normalizeNode, type AgentCommand, type FlowDoc, type FlowEdge, type FlowNode, type Op } from '@aflow/core';
import { createSubmarineApi, SubmarineError } from '../../web/src/submarineApi.ts';
import { createApp } from './app.ts';
import { seed } from './seed.fixture.ts';
import { guestToken } from './session.fixture.ts';

/** Putting a step into a line of a real board: the one line becomes two, and goes back to what it was. */
const node = (id: string, x: number, more: Partial<FlowNode> = {}) => normalizeNode({ id, kind: 'draft', title: id, x, ...more });
const line = (id: string, source: string, target: string, more: Partial<FlowEdge> = {}): FlowEdge => ({ id, source, target, label: '', ...more });
const insert: AgentCommand = { type: 'insert', edge: 'e1', source: 'a', target: 'b', kind: 'draft', title: '입금 확인' };

async function fixture(t: TestContext, change: (doc: FlowDoc) => void = () => {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'aflow-insert-')), at = '2026-12-26T00:00:00.000Z';
  const start: FlowDoc = { flow: { id: 'f', title: '예약', layout: 'LR', rev: 0, created_at: at, updated_at: at, mode: 'concept', arrange: 'free' },
    nodes: [node('a', 0), node('b', 700, { parent: 'a' }), node('c', 700, { y: 300 })],
    edges: [line('e0', 'a', 'c'), line('e1', 'a', 'b', { label: '맞으면', bend: { x: 5, y: 6, mid: true } }), line('e2', 'c', 'b')] };
  change(start);
  seed(dataDir, start);
  const open = () => createApp({ listModels: async () => [], dataDir, humanToken: 'test-token', submarine: true });
  let app = open(), origin = await app.listen(0, '127.0.0.1');
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const ask = async (path: string, body?: object) => {
    const response = await fetch(origin + '/api/flows/f' + path, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { 'content-type': 'application/json', 'x-human-token': 'test-token' } });
    const json = await response.json();
    assert.equal(response.status, 200, json.error);
    return json;
  };
  const make = () => createSubmarineApi({ actor: '나', token: guestToken(dataDir) }, 'w', (url, init) => {
    const headers = new Headers(init?.headers), { referrerPolicy: _, ...rest } = init!;
    headers.set('origin', origin); headers.set('sec-fetch-site', 'same-origin');
    return fetch(origin + String(url), { ...rest, headers });
  });
  const api = make(), doc = async (): Promise<FlowDoc> => (await ask('')).doc;
  await api.start('f');
  const propose = async (command: AgentCommand = insert) => api.propose(command, (await doc()).flow.rev);
  return { api, ask, doc, propose, before: await doc(), save: async (command?: AgentCommand) => api.confirm(await propose(command)),
    edit: (...ops: Op[]) => ask('/ops', { ops }),
    async restart() { await app.close(); app = open(); origin = await app.listen(0, '127.0.0.1'); } };
}
const refused = (code: string, message = /./) => (error: unknown) => { assert.ok(error instanceof SubmarineError, String(error)); assert.equal(error.code, code, error.message); assert.match(error.message, message); return true; };
const content = ({ nodes, edges }: FlowDoc) => ({ nodes, edges });

test('확정해야만 한 번에 A→X→B가 되고, 되돌리면 처음과 똑같고, 다시 적용할 수 있다', async (t) => {
  const f = await fixture(t), shown = await f.propose();
  assert.deepEqual(content(await f.doc()), content(f.before), '제안은 보드를 바꾸지 않는다');
  await f.api.withdraw(shown);
  assert.deepEqual(content(await f.doc()), content(f.before), '취소해도 그대로다');
  const receipt = await f.save(), after = await f.doc(), x = receipt.targets.nodes.at(-1)!, added = receipt.targets.edges.at(-1)!;
  assert.deepEqual([after.flow.rev, receipt.targets.nodes.slice(0, 2)], [1, ['a', 'b']]);
  assert.deepEqual(after.edges, [f.before.edges[0], line('e1', 'a', x, { label: '맞으면' }), f.before.edges[2], line(added, x, 'b')]);
  assert.deepEqual(after.nodes.map(({ id, parent }) => [id, parent]), [['a', null], ['b', x], ['c', null], [x, 'a']]);
  await f.restart();
  const back = await f.propose({ type: 'undo' });
  assert.deepEqual(content(await f.doc()), content(after));
  await f.api.confirm(back);
  assert.deepEqual(content(await f.doc()), content(f.before));
  await f.save({ type: 'redo' });
  const again = await f.doc(), sorted = (doc: FlowDoc) => [...doc.edges].sort((one, other) => one.id.localeCompare(other.id));
  assert.deepEqual([sorted(again), again.nodes], [sorted(after), after.nodes]);
  await f.save({ type: 'undo' });
  assert.deepEqual(content(await f.doc()), content(f.before));
});

test('되돌려도 그 뒤에 사람이 고친 다른 내용은 남는다', async (t) => {
  const f = await fixture(t);
  await f.save();
  await f.edit({ op: 'node.update', id: 'b', set: { title: '예약 확정', body: '문자로 알린다', x: 900 } }, { op: 'edge.update', id: 'e1', set: { label: '입금되면' } }, { op: 'node.add', node: { id: 'd', title: 'd', x: 1200 } }, { op: 'edge.add', edge: line('e9', 'b', 'd') });
  await f.save({ type: 'undo' });
  const doc = await f.doc();
  assert.deepEqual(doc.edges, [f.before.edges[0], { ...f.before.edges[1], label: '입금되면' }, f.before.edges[2], line('e9', 'b', 'd')]);
  assert.deepEqual(doc.nodes.map(({ id, title, x, parent }) => [id, title, x, parent]), [['a', 'a', 0, null], ['b', '예약 확정', 900, 'a'], ['c', 'c', 700, null], ['d', 'd', 1200, null]]);
});

test('사람이 바꾼 선이나 노드를 잃게 되는 되돌리기는 거절하고 그대로 둔다', async (t) => {
  await t.test('그사이 A에서 B로 새로 그은 선은 막지 않고 함께 남긴다', async (t) => {
    const f = await fixture(t);
    await f.save();
    await f.edit({ op: 'edge.add', edge: line('e9', 'a', 'b', { label: '바로' }) }, { op: 'edge.update', id: 'e1', set: { bend: { x: 1, y: 2, mid: true } } });
    await f.save({ type: 'undo' });
    // The line is as it was, but for the way in which the person has bent it since.
    assert.deepEqual((await f.doc()).edges, [f.before.edges[0], { ...f.before.edges[1], bend: { x: 1, y: 2, mid: true } }, f.before.edges[2], line('e9', 'a', 'b', { label: '바로' })]);
  });
  const tries: [string, (x: string, added: string) => Op[], RegExp][] = [
    ['앞 선을 다른 곳으로 옮김', () => [{ op: 'edge.update', id: 'e1', set: { target: 'c' } }], /선/],
    ['앞 선을 지움', () => [{ op: 'edge.delete', id: 'e1' }], /선/],
    ['뒤 선에 이름을 적음', (_, added) => [{ op: 'edge.update', id: added, set: { label: '바로' } }], /선/],
    ['X에 글을 적음', (x) => [{ op: 'node.update', id: x, set: { body: '계좌 확인' } }], /글/],
    ['X에서 새 선을 이음', (x) => [{ op: 'edge.add', edge: line('e9', x, 'c') }], /선/],
    ['B를 지움', () => [{ op: 'node.delete', id: 'b' }], /선|노드/],
    ['X 아래에 다른 노드를 둠', (x) => [{ op: 'node.update', id: 'c', set: { parent: x } }], /딸린/],
  ];
  for (const [name, change, message] of tries) await t.test(name, async (t) => {
    const f = await fixture(t), { targets } = await f.save();
    await f.edit(...change(targets.nodes.at(-1)!, targets.edges.at(-1)!));
    const now = await f.doc();
    await assert.rejects(f.propose({ type: 'undo' }), refused('undo_blocked', message));
    assert.deepEqual(await f.doc(), now);
  });
});

test('미리보기 뒤에 선이나 양 끝이 바뀌면 저장하지 않고, 관계없는 편집은 괜찮다', async (t) => {
  const tries: [string, Op[], boolean][] = [
    ['선을 지움', [{ op: 'edge.delete', id: 'e1' }], false],
    ['선의 끝을 옮김', [{ op: 'edge.update', id: 'e1', set: { target: 'c' } }], false],
    ['선을 같은 번호로 다시 그림', [{ op: 'edge.delete', id: 'e1' }, { op: 'edge.add', edge: line('e1', 'a', 'b') }], false],
    ['선의 모양을 바꿈', [{ op: 'edge.update', id: 'e1', set: { style: { pattern: 'dashed' } } }], false],
    ['선에 설명을 적음', [{ op: 'edge.update', id: 'e1', set: { description: '넘길 것' } }], false],
    ['선의 이름만 바꿈', [{ op: 'edge.update', id: 'e1', set: { label: '아니면' } }], false],
    ['선의 이름을 지움', [{ op: 'edge.update', id: 'e1', set: { label: '' } }], false],
    ['선의 조건만 바꿈', [{ op: 'edge.update', id: 'e1', set: { when: '예' } }], false],
    ['다른 선의 이름을 바꿈', [{ op: 'edge.update', id: 'e2', set: { label: '다시' } }], true],
    ['B의 이름을 바꿈', [{ op: 'node.update', id: 'b', set: { title: '다른 일' } }], false],
    ['B를 옮겨 놓일 자리가 달라짐', [{ op: 'node.update', id: 'b', set: { x: 800 } }], false],
    ['다른 선을 지움', [{ op: 'edge.delete', id: 'e0' }], true],
  ];
  for (const [name, ops, fine] of tries) await t.test(name, async (t) => {
    const f = await fixture(t), shown = await f.propose();
    await f.edit(...ops);
    const now = await f.doc();
    if (fine) {
      await f.api.confirm(shown);
      const after = await f.doc();
      assert.equal(after.nodes.length, 4);
      for (const edge of now.edges.filter(({ id }) => id !== 'e1')) assert.deepEqual(after.edges.find(({ id }) => id === edge.id), edge, '독립된 변경은 남는다');
      return;
    }
    await assert.rejects(f.api.confirm(shown), refused('conflict'));
    assert.deepEqual(await f.doc(), now, '일부만 저장되지 않는다');
    await assert.rejects(f.api.confirm(shown), refused('stale_proposal'));
  });
  await t.test('말하는 사이 선이 바뀜', async (t) => {
    const f = await fixture(t);
    await f.edit({ op: 'edge.update', id: 'e1', set: { target: 'c' } });
    await assert.rejects(f.api.propose(insert, 0), refused('conflict'));
  });
  await t.test('이름이 바뀐 선은 다시 미리보기를 보고서야 저장된다', async (t) => {
    const f = await fixture(t), shown = await f.propose();
    await f.edit({ op: 'edge.update', id: 'e1', set: { label: '아니면' } });
    await assert.rejects(f.api.confirm(shown), refused('conflict', /선/));
    await assert.rejects(f.api.propose(insert, 0), refused('conflict', /선/), '말한 뒤에 바뀐 선도 마찬가지다');
    const again = await f.propose();
    assert.match(again.warnings.join(), /아니면/);
    await f.api.confirm(again);
    assert.equal((await f.doc()).edges.find(({ id }) => id === 'e1')!.label, '아니면');
  });
  await t.test('중단함', async (t) => {
    const f = await fixture(t), shown = await f.propose();
    await f.api.interrupt();
    await assert.rejects(f.api.confirm(shown));
    assert.deepEqual(content(await f.doc()), content(f.before));
  });
});

test('선에 단 주석은 앞 선에 남고 미리 알리며, 되돌리면 원래 선에 있다', async (t) => {
  const f = await fixture(t);
  await f.ask('/threads', { target_type: 'edge', target_id: 'e1', body: '확인 필요' });
  const shown = await f.propose();
  assert.match(shown.warnings.join(), /주석/);
  await f.api.confirm(shown);
  const threads = async () => (await f.ask('/threads')).threads.map((thread: { target_id: string; status: string }) => [thread.target_id, thread.status]);
  assert.deepEqual(await threads(), [['e1', 'open']]);
  await f.save({ type: 'undo' });
  assert.deepEqual(await threads(), [['e1', 'open']]);
});

const narrow = (doc: FlowDoc) => {
  doc.nodes = [node('a', 0), node('b', 248, { parent: 'a' }), node('c', 496), node('d', 744)].map((item) => ({ ...item, pinned: true }));
  doc.edges = [line('e1', 'a', 'b'), line('e2', 'b', 'c'), line('e3', 'c', 'd')];
};
const spots = (doc: FlowDoc) => Object.fromEntries(doc.nodes.map(({ id, title, x, y }) => [id.length > 1 ? title : id, y ? [x, y] : x]));
const pushed = { a: 0, b: 496, c: 744, d: 992 }, apart = { a: 0, b: 248, c: 496, d: 744 }, name = '입금 확인';

test('좁은 줄에 끼우면 하류가 함께 밀리고, 한 번에 되돌리고 다시 적용한다', async (t) => {
  const f = await fixture(t, narrow), wide = await fixture(t);
  const shown = await f.propose(), roomy = await wide.propose();
  assert.deepEqual([shown.tier, shown.reasons, shown.summary], [roomy.tier, roomy.reasons, roomy.summary], '밀린 자리는 등급과 말을 바꾸지 않는다');
  assert.deepEqual(shown.targets.nodes.slice(0, -1), ['a', 'b']);
  await f.api.confirm(shown);
  const after = await f.doc();
  assert.deepEqual(spots(after), { ...pushed, [name]: 248 });
  await f.restart();
  const back = await f.propose({ type: 'undo' });
  assert.deepEqual([back.targets.nodes, back.tier, back.warnings], [['b', shown.targets.nodes.at(-1)], 'T2', []]);
  await f.api.confirm(back);
  assert.deepEqual(content(await f.doc()), content(f.before));
  await f.save({ type: 'redo' });
  assert.deepEqual((await f.doc()).nodes, after.nodes);

  // Two edits that push the same nodes come back one after the other.
  await f.save({ ...insert, edge: 'e2', source: 'b', target: 'c', title: '둘째' } as AgentCommand);
  assert.deepEqual(spots(await f.doc()), { a: 0, b: 496, c: 992, d: 1240, [name]: 248, 둘째: 744 });
  await f.save({ type: 'undo' });
  assert.deepEqual((await f.doc()).nodes, after.nodes);
  await f.save({ type: 'undo' });
  assert.deepEqual(content(await f.doc()), content(f.before));
});

test('확정할 때 놓일 자리가 보여 준 것과 다르면 저장하지 않고, 같으면 저장한다', async (t) => {
  const tries: [string, Op[], boolean][] = [
    ['하류를 옮김', [{ op: 'node.update', id: 'd', set: { x: 900 } }], false],
    ['뒤 노드를 옮김', [{ op: 'node.update', id: 'b', set: { x: 300 } }], false],
    ['하류를 흐름을 가로질러 옮김', [{ op: 'node.update', id: 'c', set: { y: 160 } }], false],
    ['하류를 고정함', [{ op: 'node.update', id: 'c', set: { fixed: true } }], false],
    ['하류가 늘어남', [{ op: 'node.add', node: node('z', 992) }, { op: 'edge.add', edge: line('e9', 'd', 'z') }], false],
    ['길에 노드를 둠', [{ op: 'node.add', node: node('z', 1000, { pinned: true }) }], false],
    ['먼 곳에 노드를 둠', [{ op: 'node.add', node: node('z', 0, { y: 600 }) }], true],
    ['하류를 옮겼다가 제자리에 둠', [{ op: 'node.update', id: 'c', set: { x: 600 } }, { op: 'node.update', id: 'c', set: { x: 496 } }], true],
  ];
  for (const [name, ops, fine] of tries) await t.test(name, async (t) => {
    const f = await fixture(t, narrow), rev = f.before.flow.rev, shown = await f.api.propose(insert, rev, { requestId: 'same' });
    for (const op of ops) await f.edit(op);
    const now = await f.doc();
    if (!fine) {
      await assert.rejects(f.api.confirm(shown), refused('conflict'));
      assert.deepEqual(await f.doc(), now);
      const next = await f.propose(), saved = applyOps(now, next.ops);
      await f.api.confirm(next);
      assert.deepEqual((await f.doc()).nodes, saved.nodes, '새 미리보기에서 본 그대로 저장된다');
      return;
    }
    await f.api.confirm(shown);
    assert.deepEqual((await f.doc()).nodes, applyOps(now, shown.ops).nodes);
    const again = await f.api.propose(insert, rev, { requestId: 'same' });
    assert.ok(again.receipt);
    assert.deepEqual([again.ops, again.digest], [shown.ops, shown.digest], '같은 요청에는 보여 준 것을 그대로 답한다');
  });
});

test('되돌리면 밀린 자리는 함께 돌아가거나 함께 남고, 다시 적용하면 옛 자리로 가거나 지금 보드에서 새로 잡는다', async (t) => {
  const far = (doc: FlowDoc) => { narrow(doc); doc.nodes[3].x = 900; };
  const mess: [string, Op[], Op[], object, object, typeof narrow?][] = [
    // What a person did after the edit or after it was taken back, and where the four stand then.
    ['고정함', [{ op: 'node.update', id: 'c', set: { fixed: true } }], [{ op: 'node.update', id: 'c', set: { fixed: true } }], pushed, apart],
    ['돌아갈 곳에 새 노드를 둠', [{ op: 'node.add', node: node('z', 930) }], [{ op: 'node.add', node: node('z', 1100) }], { ...pushed, d: 1148, z: 930 }, { a: 0, b: 648, c: 896, d: 1300, z: 1100 }, far],
    ['밀린 노드를 옮김', [{ op: 'node.update', id: 'd', set: { x: 1100 } }], [{ op: 'node.update', id: 'd', set: { x: 800 } }], { ...pushed, d: 1100 }, { ...pushed, d: 1048 }],
    ['흐름을 가로질러 옮김', [{ op: 'node.update', id: 'c', set: { y: 100 } }], [{ op: 'node.update', id: 'c', set: { y: 100 } }], { ...pushed, c: [744, 100] }, { ...pushed, c: [744, 100] }],
    ['뒤 노드를 옮김', [{ op: 'node.update', id: 'b', set: { x: 500 } }], [{ op: 'node.update', id: 'b', set: { x: 260 } }], { ...pushed, b: 500 }, { a: 0, b: 496, c: 732, d: 980 }],
  ];
  for (const [title, later, afterUndo, left, redone, start = narrow] of mess) await t.test(title, async (t) => {
    const f = await fixture(t, start);
    await f.save();
    await f.edit(...later);
    const back = await f.propose({ type: 'undo' });
    assert.match(back.warnings.join(), /자리/);
    await f.api.confirm(back);
    const undone = await f.doc();
    assert.deepEqual([undone.edges, undone.nodes.find(({ id }) => id === 'b')!.parent], [f.before.edges, 'a'], '내용은 되돌린다');
    assert.deepEqual(spots(undone), left);

    const g = await fixture(t, start);
    await g.save(); await g.save({ type: 'undo' });
    await g.edit(...afterUndo);
    const next = await g.propose({ type: 'redo' });
    assert.match(next.warnings.join(), /새로 잡았습니다/);
    await g.api.confirm(next);
    const again = await g.doc(), { [name]: own, ...rest } = spots(again);
    assert.deepEqual(rest, redone);
    assert.equal(again.edges.length, 4, '내용은 다시 적용한다');
    const x = again.nodes.find(({ title }) => title === name)!;
    assert.ok(again.nodes.every((other) => other === x || Math.abs(other.x - x.x) >= 176 || Math.abs(other.y - x.y) >= 64), '다시 넣은 노드도 겹치지 않는다 ' + JSON.stringify([own, rest]));
  });
  await t.test('밀렸던 노드를 지웠거나 새 노드에 글을 쓰면 전처럼 막는다', async (t) => {
    const f = await fixture(t, narrow), receipt = await f.save();
    await f.edit({ op: 'node.update', id: receipt.targets.nodes.at(-1)!, set: { body: '글' } }, { op: 'node.update', id: 'd', set: { x: 1100 } });
    await assert.rejects(f.propose({ type: 'undo' }), refused('undo_blocked', /글/));
    const g = await fixture(t, narrow);
    await g.save();
    await g.edit({ op: 'node.delete', id: 'd' });
    await assert.rejects(g.propose({ type: 'undo' }), refused('undo_blocked', /없/));
  });
  await t.test('다시 적용하기 전에 놓은 노드도 덮지 않는다', async (t) => {
    const f = await fixture(t, far);
    await f.save(); await f.save({ type: 'undo' });
    await f.edit({ op: 'node.add', node: node('z', 940) });
    await f.save({ type: 'redo' });
    assert.deepEqual(spots(await f.doc()), { ...pushed, d: 1148, z: 940, [name]: 248 });
    await f.save({ type: 'undo' });
    assert.deepEqual(spots(await f.doc()), { ...pushed, d: 1148, z: 940 });
  });
  await t.test('자리를 남긴 되돌리기 뒤에 다시 적용하면 그 자리에 다시 들어간다', async (t) => {
    const f = await fixture(t, narrow);
    await f.save();
    await f.edit({ op: 'node.update', id: 'd', set: { x: 1100 } });
    const moved = await f.doc();
    await f.save({ type: 'undo' });
    await f.save({ type: 'redo' });
    assert.deepEqual(spots(await f.doc()), spots(moved));
  });
});
