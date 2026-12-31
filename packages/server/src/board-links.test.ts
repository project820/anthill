import { confirmedFetch, fakeTouch } from './confirm.fixture.ts';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import WebSocket from 'ws';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { applyOps, arrangeStored, measure, SUBMARINE_CONTEXT_SCOPE, normalizeEdge, normalizeNode, type BrainTurn, type FlowDoc, type FlowNode, type Op, type RunDetail, type ServerMsg } from '@aflow/core';
import { createApp } from './app.ts';
import { boardOps } from './assistant.ts';
import { assistantDoc } from './assistant-prompt.ts';
import { BoardLinks } from './board-links.ts';
import { Store } from './store.ts';
import { seedSample } from './labSample.ts';
import { seed } from './seed.fixture.ts';
import { guestToken } from './session.fixture.ts';
import { outline } from './submarine-context.ts';
import { Names, picture, Texts } from './submarine-talk-words.ts';

const owner = 'synthetic-owner';
const desktop = { 'x-anthill-desktop': '1', 'sec-fetch-site': 'same-origin' };
const mark = 'SYNTHETIC_ORIGINAL_ONLY';
const body = 'SYNTHETIC_ORIGINAL_BODY';
const link = (id: string, flow: string, fields: Partial<FlowNode> = {}): Op =>
  ({ op: 'node.add', node: { id, title: mark, kind: 'group', link: { flow }, ...fields } });
const board = (id: string, nodes: (Partial<FlowNode> & { id: string })[] = [], title = id): FlowDoc => ({
  flow: { id, title, mode: 'concept', layout: 'LR', arrange: 'free', rev: 0, created_at: '', updated_at: '' },
  nodes: nodes.map(normalizeNode), edges: [],
});

async function fixture(t: TestContext, docs: FlowDoc[] = [], settings: Parameters<typeof createApp>[0] = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'aflow-board-links-'));
  if (docs.length) seed(dataDir, ...docs);
  else if (settings?.lab) {
    const store = new Store(join(dataDir, 'aflow.db'));
    try { seedSample(store, dataDir); } finally { store.close(); }
  }
  const app = createApp({ touch: fakeTouch,
    listModels: async () => [], ...settings, dataDir, activityHome: dataDir, projectDir: dataDir, cwd: dataDir, humanToken: owner,
  });
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const origin = await app.listen(0, '127.0.0.1');
  async function request(path: string, json?: unknown, token = owner, method = json === undefined ? 'GET' : 'POST', headers: Record<string, string> = {}) {
    const reply = await confirmedFetch(origin + '/api' + path, {
      method, headers: { ...(token && { 'x-human-token': token }), 'content-type': 'application/json', ...headers }, body: JSON.stringify(json),
    });
    return { status: reply.status, json: await reply.json() };
  }
  async function edit(id: string, ops: Op[], token = owner, base_rev?: number) {
    return request('/flows/' + id + '/ops', { ops, base_rev }, token);
  }
  async function socket(id: string, token = owner) {
    const ws = new WebSocket(origin.replace('http', 'ws') + '/ws');
    const next = () => once(ws, 'message', { signal: AbortSignal.timeout(3000) })
      .then(([raw]) => JSON.parse(String(raw)) as ServerMsg);
    await once(ws, 'open');
    const opening = next();
    ws.send(JSON.stringify({ type: 'hello', flow_id: id, actor: 'test', token }));
    const snapshot = await opening;
    assert.equal(snapshot.type, 'snapshot');
    return { snapshot, next, ws };
  }
  return { app, dataDir, origin, guest: guestToken(dataDir), request, edit, socket };
}

test('링크 저장은 자기 보드·없는 보드·여러 겹 순환·예전 형식·화면 상태를 거절한다', async t => {
  const f = await fixture(t, [board('a'), board('b'), board('c'), { ...board('legacy'), flow: { ...board('legacy').flow, mode: 'agentic' } }]);
  for (const [host, op, message] of [
    ['a', link('q', 'a'), /같은 보드/],
    ['a', link('q', 'absent'), /찾을 수 없습니다/],
    ['legacy', link('q', 'a'), /개념 보드/],
    ['a', link('q', 'b', { link: { flow: 'b', state: 'shown' } }), /원본 보드 ID만/],
  ] as const) {
    const failed = await f.edit(host, [op]);
    assert.equal(failed.status, 400);
    assert.match(failed.json.error, message);
  }
  assert.equal((await f.edit('a', [link('q', 'b')])).status, 200);
  assert.equal((await f.edit('b', [link('nested', 'c')])).status, 200);
  assert.match((await f.edit('c', [link('back', 'a')])).json.error, /되돌아오는/);
  assert.match((await f.edit('b', [{ op: 'node.update', id: 'nested', set: { link: { flow: 'a' } } }])).json.error, /되돌아오는/);
  const { json } = await f.request('/flows/a');
  assert.equal(json.doc.nodes.length, 1);
  assert.deepEqual(json.doc.nodes[0].link, { flow: 'b' });
  assert.equal(json.doc.flow.rev, 1);
  assert.equal((await f.edit('a', [{ op: 'flow.update', set: { mode: 'agentic' } }])).status, 400);
});

test('링크 조회는 주인과 로그인한 창에만 열리고 편집자는 이동·접기만 할 수 있다', async t => {
  const f = await fixture(t, [board('host'), board('original', [{ id: 'content', body }], mark)]);
  assert.equal((await f.edit('host', [link('q', 'original')])).status, 200);
  const path = '/flows/host';
  assert.equal((await f.request(path + '/links', undefined, '')).status, 403);
  const local = await f.request(path + '/links', undefined, f.guest, 'GET', desktop);
  assert.equal(local.status, 200);
  assert.equal(local.json.boards.original.title, mark);
  assert.equal((await f.request(path + '/room', {})).status, 200);
  const { token } = (await f.request(path + '/room/members', { name: '편집자' })).json;
  const guest = await f.request(path + '/links?with=original', undefined, token, 'GET', desktop);
  assert.equal(guest.status, 403);
  const view = await f.request(path, undefined, token);
  const socket = await f.socket('host', token);
  assert.doesNotMatch(JSON.stringify([guest.json, view.json, socket.snapshot]), /SYNTHETIC_ORIGINAL/);
  assert.deepEqual(view.json.doc.nodes.map(({ id }: FlowNode) => id), ['q']);
  for (const op of [link('more', 'original'), { op: 'node.update', id: 'q', set: { link: null } }, { op: 'node.delete', id: 'q' }] as const) {
    const denied = await f.edit('host', [op], token, 1);
    assert.equal(denied.status, 403);
  }
  const event = socket.next();
  const edited = await f.edit('host', [{ op: 'node.update', id: 'q', set: { x: 75, collapsed: true } }], token, 1);
  assert.equal(edited.status, 200);
  assert.equal((await event).type, 'ops');
  assert.deepEqual([edited.json.doc.nodes[0].x, edited.json.doc.nodes[0].collapsed], [75, true]);
  const changed = socket.next();
  await f.edit('original', [{ op: 'node.update', id: 'content', set: { title: '바꾼 제목' } }]);
  assert.deepEqual(await changed, { type: 'links_changed' });
  assert.equal((await f.edit('host', [{ op: 'node.add', node: { id: 'note', kind: 'note' } }], token, 2)).status, 200);
});

test('사라진 원본의 기존 링크는 로컬 메모와 함께 실행 취소로 복구한다', async t => {
  const f = await fixture(t, [board('host'), board('source')]);
  assert.equal((await f.edit('host', [link('q', 'source'), { op: 'node.add', node: { id: 'my-note', kind: 'note', body: '합성 메모' } }])).status, 200);
  assert.equal((await f.request('/flows/source', undefined, owner, 'DELETE')).status, 200);
  assert.equal((await f.edit('host', [
    { op: 'node.delete', id: 'q' }, { op: 'node.delete', id: 'my-note' },
  ])).status, 200);
  const undone = await f.edit('host', [link('q', 'source'), { op: 'node.add', node: { id: 'my-note', kind: 'note', body: '합성 메모' } }]);
  assert.equal(undone.status, 200, JSON.stringify(undone.json));
  assert.ok((undone.json.doc as FlowDoc).nodes.some(node => node.id === 'my-note'));
  await f.request('/flows/host/room', {});
  const { token } = (await f.request('/flows/host/room/members', { name: '편집자' })).json;
  assert.equal((await f.edit('host', [link('guest-link', 'source')], token, 3)).status, 403);
});

test('같은 보드를 두 번 링크한 보드에서 링크를 하나씩 뺄 수 있다', async t => {
  const f = await fixture(t, [board('host'), board('source')]);
  assert.equal((await f.edit('host', [link('one', 'source'), link('two', 'source')])).status, 200);
  assert.equal((await f.edit('host', [{ op: 'node.delete', id: 'one' }])).status, 200);
  assert.deepEqual((await f.request('/flows/source/links')).json.quotedBy.map(({ id }: { id: string }) => id), ['host']);
  assert.equal((await f.edit('host', [{ op: 'node.delete', id: 'two' }])).status, 200);
  assert.deepEqual((await f.request('/flows/source/links')).json.quotedBy, []);
  assert.equal((await f.edit('host', [link('other', 'nowhere')])).status, 400, '지운 적 없는 링크는 원본이 있어야 한다');
});

test('보드를 읽으면 실행에 쓸 원본의 판을 함께 받고, 편집자는 받지 않는다', async t => {
  const f = await fixture(t, [board('host', [{ id: 'step', kind: 'agent', agent: 'manual' }]), board('source')]);
  assert.ok(!('expected_links' in (await f.request('/flows/host')).json));
  await f.edit('host', [link('q', 'source')]);
  const { expected_links } = (await f.request('/flows/host')).json;
  assert.deepEqual(Object.keys(expected_links), ['source']);
  await f.edit('source', [{ op: 'node.add', node: { id: 'late', kind: 'agent', agent: 'manual' } }]);
  assert.equal((await f.request('/flows/host/runs', { expected_links })).status, 409);
  assert.equal((await f.request('/flows/host/runs', { expected_links: (await f.request('/flows/host')).json.expected_links })).status, 200);
  await f.request('/flows/host/room', {});
  const { token } = (await f.request('/flows/host/room/members', { name: '편집자' })).json;
  assert.ok(!('expected_links' in (await f.request('/flows/host', undefined, token)).json));
});

test('초대 편집자에게 링크 안쪽 작업 잠금만 알리고 원본 변경을 반영한다', async t => {
  const f = await fixture(t, [board('host'), board('source')]);
  assert.equal((await f.edit('host', [link('q', 'source')])).status, 200);
  await f.request('/flows/host/room', {});
  const { token } = (await f.request('/flows/host/room/members', { name: '편집자' })).json;
  const path = '/flows/host/room';
  const before = await f.request(path, undefined, token);
  assert.equal(before.json.linked_work, false);
  assert.doesNotMatch(JSON.stringify(before.json), /source|SYNTHETIC_ORIGINAL/);
  assert.equal((await f.edit('source', [{ op: 'node.add', node: { id: 'work', kind: 'agent', agent: 'manual' } }])).status, 200);
  const after = await f.request(path, undefined, token);
  assert.equal(after.json.linked_work, true);
  assert.doesNotMatch(JSON.stringify(after.json), /source|SYNTHETIC_ORIGINAL/);
});

test('연쇄 인용의 원본 변경·대화 판 변경·삭제를 알리고 역방향 관계를 갱신한다', async t => {
  const origin = board('origin', [{ id: 'top' }]);
  origin.flow.brainstorm = true;
  const f = await fixture(t, [board('a'), board('b'), origin, board('other')]);
  await f.edit('a', [link('outer', 'b')]);
  await f.edit('b', [link('inner', 'origin')]);
  const b = await f.socket('b'), a = await f.socket('a');
  const labels = await f.request('/flows/origin/links');
  assert.deepEqual(labels.json.quotedBy.sort((a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id)),
    [{ id: 'a', title: 'a', direct: false }, { id: 'b', title: 'b', direct: true }]);
  const all = await f.request('/flows/a/links?with=other');
  assert.deepEqual(Object.keys(all.json.boards).sort(), ['b', 'origin', 'other']);
  const first = [a.next(), b.next()];
  await f.edit('origin', [{ op: 'flow.update', set: { title: '수정' } }]);
  assert.deepEqual(await Promise.all(first), [{ type: 'links_changed' }, { type: 'links_changed' }]);
  assert.equal((await f.request('/flows/a/links')).json.boards.origin.title, '수정');
  const turns = [a.next(), b.next()];
  assert.equal((await f.request('/flows/origin/brainstorm', { action: 'config', config: null, version: 0, rev: 1 })).status, 200);
  assert.deepEqual(await Promise.all(turns), [{ type: 'links_changed' }, { type: 'links_changed' }]);
  const removed = [a.next(), b.next()];
  assert.equal((await f.request('/flows/origin', undefined, owner, 'DELETE')).status, 200);
  assert.deepEqual(await Promise.all(removed), [{ type: 'links_changed' }, { type: 'links_changed' }]);
  assert.equal((await f.request('/flows/a/links')).json.boards.origin, null);
  const refused = await f.request('/flows/a/runs', {});
  assert.equal(refused.status, 400);
  assert.ok(refused.json.issues.some(({ code, node }: { code: string; node: string }) => code === 'link_missing' && node === 'outer--inner'));
  await f.edit('b', [{ op: 'node.delete', id: 'inner' }]);
  assert.deepEqual(Object.keys((await f.request('/flows/a/links')).json.boards), ['b']);
});

test('기존 데이터에 순환이 있어도 조회는 끝나고 실행 전 검사가 막는다', async t => {
  const a = applyOps(board('a'), [link('qa', 'b')]);
  const b = applyOps(board('b'), [link('qb', 'a')]);
  const f = await fixture(t, [a, b]);
  assert.deepEqual(Object.keys((await f.request('/flows/a/links')).json.boards), ['b']);
  for (const result of [await f.request('/flows/a/lint'), await f.request('/flows/a/runs', {})]) {
    assert.ok(result.json.issues.some(({ code }: { code: string }) => code === 'link_loop'));
  }
  assert.deepEqual((await f.request('/flows/a/runs')).json.runs, []);
});

test('인용된 작업의 확장 ID는 승인·계속 허용에 쓰이고 실행은 시작 시점의 원본을 보존한다', async t => {
  const step = 'child--' + 'long-id-'.repeat(36);
  const source = board('source', [
    { id: 'command--one', kind: 'task', run: [process.execPath, '-e', '0'], effects: 'none' },
    { id: step, kind: 'agent', agent: 'manual', title: '시작할 때 제목', body },
  ]);
  source.edges.push(normalizeEdge({ id: 'edge', source: 'command--one', target: step }));
  const f = await fixture(t, [board('host'), source]);
  const upload = await fetch(f.origin + '/api/flows/source/files?name=sample.txt', { method: 'POST', headers: { 'x-human-token': owner }, body: 'synthetic attachment' });
  assert.equal(upload.status, 200);
  const { file } = await upload.json();
  assert.equal((await f.edit('source', [{ op: 'node.update', id: step, set: { files: [file] } }])).status, 200);
  assert.equal((await f.edit('host', [link('q--group', 'source')])).status, 200);
  const attachment = await fetch(f.origin + '/api/flows/host/files/' + file.id, { headers: { 'x-human-token': owner } });
  assert.equal(attachment.status, 200);
  assert.equal(await attachment.text(), 'synthetic attachment');
  const created = await f.request('/flows/host/runs', {});
  assert.equal(created.status, 200, JSON.stringify(created.json));
  const first: RunDetail = created.json.run;
  const approval = first.approvals.find(a => a.status === 'pending')!;
  assert.equal(approval.node_id, 'q--group--command--one');
  const url = '/runs/' + first.run.id, decide = url + '/approvals/' + encodeURIComponent(approval.node_id) + '/decide';
  const decision = { visit: approval.visit, args_hash: approval.args_hash, decision: 'approved', always_allow: true };
  assert.equal((await f.request(decide, decision, f.guest, 'POST', { ...desktop, origin: f.origin })).status, 403);
  assert.equal((await f.request(decide, decision)).status, 200);
  await f.edit('source', [{ op: 'node.update', id: step, set: { title: '나중 제목', body: '새 본문' } }]);
  const saved = (await f.request(url)).json.run as RunDetail;
  assert.equal(saved.snapshot.nodes.find(n => n.id === 'q--group--' + step)?.title, '시작할 때 제목');
  const second = (await f.request('/flows/host/runs', {})).json.run as RunDetail;
  assert.equal(second.snapshot.nodes.find(n => n.id === 'q--group--' + step)?.title, '나중 제목');
  assert.equal(second.approvals.find(a => a.node_id === approval.node_id)?.status, 'approved');
  assert.equal((await f.request('/flows/source/trusted')).json.trusted.length, 0);
  let packet;
  for (let i = 0; i < 100 && !packet; i++) {
    if (i) await new Promise(resolve => setTimeout(resolve, 15));
    packet = (await f.request(url + '/next', {})).json.packet;
  }
  assert.equal(packet?.node_id, 'q--group--' + step);
  assert.equal(packet.instructions, body);
  assert.equal(await readFile(packet.files[0].path, 'utf8'), 'synthetic attachment');
  assert.ok(packet.files[0].path.endsWith('/files/' + file.id));
});

test('빠른 추가와 서버 정리는 저장된 인용 그룹의 크기를 사용한다', async t => {
  const source = board('origin', [{ id: 'one' }, { id: 'far', x: 650, y: 350 }]);
  const f = await fixture(t, [board('host'), source]);
  const { json } = await f.edit('host', [link('q', 'origin')]);
  const saved = json.doc as FlowDoc;
  const q = saved.nodes.find(node => node.id === 'q')!;
  assert.ok(q.w! > 700 && q.h! > 400);
  const added = await f.request('/node-add', { flow_id: 'host', anchor: 'root', title: '빠른 추가' });
  assert.equal(added.status, 200);
  const { doc } = (await f.request('/flows/host')).json as { doc: FlowDoc };
  assert.ok(doc.nodes.find(n => n.id === added.json.id)!.y >= q.y + q.h!);
  const crowded = applyOps(doc, [{ op: 'node.update', id: added.json.id, set: { x: 10, y: 100 } }]);
  const layout = arrangeStored(crowded, {});
  const arranged = layout.ops.length ? applyOps(crowded, layout.ops) : layout.shown;
  const a = arranged.nodes.find(node => node.id === added.json.id)!, g = arranged.nodes.find(node => node.id === 'q')!, sizes = measure(arranged);
  const size = sizes.get(a.id)!;
  assert.ok(a.x >= g.x + q.w! || g.x >= a.x + size.width || a.y >= g.y + q.h! || g.y >= a.y + size.height, JSON.stringify({ a, g, ops: arrangeStored(crowded, {}).ops, sizes: [...sizes] }));
});

test('에이전트 편집과 어시스턴트 조회에는 링크 표지만 보이고 안쪽 편집은 원본을 안내한다', async t => {
  const f = await fixture(t, [board('host'), board('source', [{ id: 'private', title: mark, body }], mark)]);
  assert.equal((await f.request('/flows/host/ops', { ops: [link('q', 'source')], base_rev: 0, require_current: true }, '')).status, 200);
  const invalid = await f.request('/flows/host/ops', {
    ops: [{ op: 'node.update', id: 'q--private', set: { body: '수정' } }], base_rev: 1, require_current: true,
  }, '');
  assert.equal(invalid.status, 400);
  assert.match(invalid.json.error, /원본 보드에서 고쳐/);
  await f.request('/flows/host/assistant', { agent: 'manual', body: '무엇이 보이나요?' });
  const pending = await f.request('/assistant/pending?flow_id=host');
  assert.equal(pending.json.requests.length, 1);
  assert.deepEqual(pending.json.requests[0].doc.nodes[0].link, { flow: 'source' });
  assert.doesNotMatch(JSON.stringify(pending.json), /SYNTHETIC_ORIGINAL|q--private/);
  const saved = (await f.request('/flows/host')).json.doc as FlowDoc;
  const expanded = applyOps(saved, [{ op: 'node.update', id: 'q', set: { link: null } },
    { op: 'node.add', node: { id: 'q--private', group: 'q', title: mark, body } },
    { op: 'node.update', id: 'q', set: { body: '호스트 설명' } }]);
  expanded.nodes[0].link = { flow: 'source' };
  assert.doesNotMatch(JSON.stringify(assistantDoc(expanded)), /SYNTHETIC_ORIGINAL|q--private/);
  const names = new Names(), drawn = picture(expanded, names), text = new Texts().next(expanded, names).text;
  assert.match(drawn, /보드 링크/);
  assert.match(text!, /호스트 설명/);
  assert.doesNotMatch(drawn + text, /SYNTHETIC_ORIGINAL|q--private/);
});

test('인용 조회는 원본 rev와 대화 version이 같으면 펼칠 문서를 다시 읽지 않는다', t => {
  const store = new Store(':memory:');
  t.after(() => store.close());
  const host = applyOps(board('host'), [link('q', 'source')]);
  const source = board('source', [{ id: 'stage', title: '단계 1', stageRef: { map: 'date', step: 0 } }]);
  source.flow.brainstorm = true;
  store.transaction(() => { store.saveDoc(host); store.saveDoc(source); });
  const links = new BoardLinks(store), doc = store.doc.bind(store);
  let loads = 0;
  store.doc = (id) => { if (id === 'source') loads++; return doc(id); };
  const first = links.list(host, null, new Set()).boards.source;
  assert.equal(links.list(host, null, new Set()).boards.source, first);
  assert.equal(loads, 1);
  const turn: BrainTurn = {
    id: 'turn', targetId: 'stage', targetTitle: '합성 단계', rev: 0, text: '', lens: 'explore',
    status: 'done', reply: '', understanding: '', ideas: [], createdAt: 'date',
    graph: { steps: [{ title: '표시 제목', actor: '사람', parts: [] }], links: [] },
  };
  store.setSetting('brain:source', { version: 1, turns: [turn] });
  const changed = links.list(host, null, new Set()).boards.source;
  assert.notEqual(changed, first);
  assert.equal(changed?.doc.nodes[0].title, '표시 제목');
  assert.equal(loads, 2);
  assert.equal(links.list(host, null, new Set(['source'])).boards.source, null);
  assert.equal(loads, 2);
});

test('링크 조회의 실행용 문서에는 원문과 조각이 없고 화면과 같은 문서는 한 번만 보낸다', async t => {
  const source = applyOps(board('source', [
    { id: 'stage', kind: 'agent', agent: 'manual', body },
    { id: 'piece', kind: 'draft', title: mark },
  ]), [{ op: 'edge.add', edge: { id: 'part', source: 'stage', target: 'piece' } }]);
  const host = applyOps(board('host'), [link('q', 'source'), link('plain', 'plain')]);
  const f = await fixture(t, [host, source, board('plain', [{ id: 'step', kind: 'agent', agent: 'manual' }])]);
  const store = new Store(join(f.dataDir, 'aflow.db'));
  store.setSetting('brain:source', { version: 1, turns: [{
    id: 'turn', targetId: 'stage', targetTitle: '합성 단계', rev: 0, text: mark, lens: 'explore',
    status: 'done', reply: '', understanding: '', ideas: [], createdAt: 'date',
    outline: { title: mark, appliedRev: 0, parts: [{ nodeId: 'piece', edgeId: 'part', title: mark, quote: mark, parent: -1, mark: 'none', comment: '' }] },
  }] });
  store.close();
  const { source: quoted, plain } = (await f.request('/flows/host/links')).json.boards;
  assert.equal(quoted.version, 1);
  assert.equal(quoted.doc.nodes.find(({ id }: FlowNode) => id === 'stage').body, body);
  assert.deepEqual(quoted.runDoc.nodes.map(({ id, body }: FlowNode) => ({ id, body })), [{ id: 'stage', body: '' }]);
  assert.deepEqual(quoted.runDoc.edges, []);
  assert.doesNotMatch(JSON.stringify(quoted.runDoc), /SYNTHETIC_ORIGINAL/);
  assert.equal('turns' in quoted, false);
  assert.equal('runDoc' in plain, false);
});

test('실행은 여러 겹 원본의 rev와 대화 version을 대조하고 예전 요청 형식도 받는다', async t => {
  const host = applyOps(board('host'), [link('outer', 'middle')]);
  const middle = applyOps(board('middle'), [link('inner', 'source')]);
  const source = board('source', [{ id: 'step', kind: 'agent', agent: 'manual', title: '바뀌기 전' }]);
  source.flow.brainstorm = true;
  const f = await fixture(t, [host, middle, source]);
  const path = '/flows/host';
  async function versions() {
    const { boards } = (await f.request(path + '/links')).json;
    return Object.fromEntries(Object.entries(boards).map(([id, info]) => {
      const { rev, version } = info as { rev: number; version: number };
      return [id, { rev, version }];
    }));
  }
  const start = (expected_links?: object) => f.request(path + '/runs', { expected_rev: 0, expected_links });
  const changed = async (expected: object) => {
    const reply = await start(expected);
    assert.equal(reply.status, 409, JSON.stringify(reply.json));
    assert.equal(reply.json.error, '링크한 보드가 방금 바뀌었습니다. 바뀐 내용을 확인한 뒤 다시 실행하세요.');
    assert.deepEqual((await f.request(path + '/runs')).json.runs, []);
  };
  const before = await versions();
  assert.equal((await f.edit('source', [{ op: 'node.update', id: 'step', set: { title: '원본 수정' } }])).status, 200);
  await changed(before);
  const edited = await versions();
  assert.equal((await f.request('/flows/source/brainstorm', { action: 'config', config: null, rev: 1, version: 0 })).status, 200);
  await changed(edited);
  await changed({ middle: edited.middle });
  const current = await versions();
  const pinned = await start(current);
  assert.equal(pinned.status, 200, JSON.stringify(pinned.json));
  assert.equal(pinned.json.run.snapshot.nodes.find(({ id }: FlowNode) => id === 'outer--inner--step').title, '원본 수정');
  assert.equal((await start()).status, 200);
  assert.equal((await f.request('/flows/source', undefined, owner, 'DELETE')).status, 200);
  assert.equal((await start(current)).status, 409);
  assert.equal((await f.request(path + '/runs')).json.runs.length, 2);
});

test('서브마린의 로컬 모의 문맥 요청에는 인용 안쪽의 제목과 본문이 없다', async t => {
  const outgoing: string[] = [];
  const host = board('host', [{ id: 'owned', title: '합성 호스트 노드' }]);
  const f = await fixture(t, [host, board('source', [{ id: 'private', title: mark, body }], mark)], {
    submarine: true, submarineTalk: false, submarineLuna: true, submarineDialogue: false,
    speechModels: { prepare: async () => {}, open() { throw new Error('마이크는 쓰지 않는다'); }, close() {} },
    submarineReason: async ({ doc, request }) => {
      outgoing.push(outline(doc, request).context);
      return { kind: 'answer', text: '합성 응답', focus: ['owned'], model: 'stub', elapsedMs: 1 };
    },
  });
  assert.equal((await f.edit('host', [link('q', 'source')])).status, 200);
  const { json: { session_id, epoch } } = await f.request('/flows/host/submarine/start', { window_id: 'w' });
  const given = { session_id, epoch, request: { rev: 1, text: '이 보드를 보여 줘', focus: ['owned', 'q'], history: [] } };
  assert.equal((await f.request('/flows/host/submarine/context', given)).status, 403);
  assert.equal((await f.request('/flows/host/submarine/context', { ...given, consent: SUBMARINE_CONTEXT_SCOPE })).status, 200);
  assert.equal(outgoing.length, 1);
  assert.match(outgoing[0], /합성 호스트 노드/);
  assert.doesNotMatch(outgoing[0], /SYNTHETIC_ORIGINAL|q--private/);
});

test('실험실 접근을 제한하면 다른 보드의 인용 조회도 원본 내용을 돌려주지 않는다', async t => {
  const f = await fixture(t, [], { lab: true });
  assert.equal((await f.edit('quote', [link('q', 'source')])).status, 200);
  const path = '/flows/quote/links';
  assert.equal((await f.request(path)).json.boards.source.doc.flow.id, 'source');
  const { rev, revision } = (await f.request('/lab')).json.boards.quote;
  const quoted = await f.socket('quote');
  const event = quoted.next();
  const restricted = await f.request('/lab/quote', {
    target: { type: 'node', id: 'order' }, kind: 'access', value: '제한',
    source: { flowId: 'source', nodeId: 'freight' }, rev, revision,
  });
  assert.equal(restricted.status, 200, JSON.stringify(restricted.json));
  assert.deepEqual(await event, { type: 'links_changed' });
  assert.equal((await f.request('/flows/source/links')).status, 403);
  assert.equal((await f.request('/flows/source')).status, 403);
  assert.deepEqual((await f.request(path + '?with=source')).json.boards, { source: null });
  assert.match((await f.edit('quote', [link('more', 'source')])).json.error, /찾을 수 없습니다/);
});

test('MCP flow_edit로 인용을 저장하고 board_sync에는 원본의 안쪽을 표시하지 않는다', async t => {
  const f = await fixture(t, [board('host'), board('source', [{ id: 'private', title: mark, body }], mark)]);
  const cwd = fileURLToPath(new URL('.', import.meta.url));
  const transport = new StdioClientTransport({
    command: process.execPath, args: ['--disable-warning=ExperimentalWarning', '--import', 'tsx', '../../mcp/src/main.ts'],
    cwd, env: { AFLOW_URL: f.origin },
  });
  const client = new Client({ name: 'board-links-test', version: '1' });
  t.after(() => client.close());
  await client.connect(transport);
  const edit = (ops: Op[], base_rev: number) => client.callTool({ name: 'flow_edit', arguments: { flow_id: 'host', ops, base_rev } });
  assert.equal((await edit([link('q', 'source')], 0)).isError, undefined);
  const read = await client.callTool({ name: 'board_sync', arguments: { flow_id: 'host' } });
  assert.equal(read.isError, undefined, JSON.stringify(read));
  assert.ok(Array.isArray(read.content));
  const [item] = read.content;
  assert.equal(item.type, 'text');
  assert.match(item.text, /"link":\s*\{\s*"flow":\s*"source"/);
  assert.doesNotMatch(JSON.stringify(read), /SYNTHETIC_ORIGINAL|q--private/);
  const invalid = await edit([{ op: 'node.update', id: 'q--private', set: { title: '고치기' } }], 1);
  assert.equal(invalid.isError, true);
  assert.match(JSON.stringify(invalid), /원본 보드에서 고쳐/);
});

test('MCP flow_get은 링크 원본 판을 같이 읽고 run_start가 그 판을 고정한다', async t => {
  const host = applyOps(board('host'), [link('q', 'source')]);
  const f = await fixture(t, [host, board('source', [{ id: 'step', kind: 'agent', agent: 'manual', title: 'ORIGINAL_PRIVATE_DATA' }], 'ORIGINAL_PRIVATE_DATA')]);
  const cwd = fileURLToPath(new URL('.', import.meta.url));
  const transport = new StdioClientTransport({
    command: process.execPath, args: ['--disable-warning=ExperimentalWarning', '--import', 'tsx', '../../mcp/src/main.ts'],
    cwd, env: { AFLOW_URL: f.origin },
  });
  const client = new Client({ name: 'board-links-run-test', version: '1' });
  t.after(() => client.close());
  await client.connect(transport);
  const unconfirmed = await client.callTool({ name: 'run_start', arguments: { flow_id: 'host' } });
  assert.equal(unconfirmed.isError, true);
  assert.match(JSON.stringify(unconfirmed), /먼저 flow_get/);
  const read = await client.callTool({ name: 'flow_get', arguments: { flow_id: 'host' } });
  assert.equal(read.isError, undefined, JSON.stringify(read));
  assert.match(JSON.stringify(read), /expected_links/);
  assert.doesNotMatch(JSON.stringify(read), /ORIGINAL_PRIVATE_DATA/);
  const started = await client.callTool({ name: 'run_start', arguments: { flow_id: 'host', expected_rev: 0 } });
  assert.equal(started.isError, undefined, JSON.stringify(started));
  assert.equal((await f.edit('source', [{ op: 'node.update', id: 'step', set: { title: '새 판' } }])).status, 200);
  const stale = await client.callTool({ name: 'run_start', arguments: { flow_id: 'host', expected_rev: 0 } });
  assert.equal(stale.isError, true);
  assert.match(JSON.stringify(stale), /링크한 보드가 방금 바뀌었습니다/);
});

test('채팅 에이전트와 서브마린 정리는 인용의 저장 크기만으로 연결된 노드를 배치한다', async t => {
  const host = board('host', [{ id: 'next', x: 280, y: 0 }]);
  const f = await fixture(t, [host, board('source', [{ id: 'inner' }])], {
    submarine: true, submarineTalk: false, submarineLuna: false,
    speechModels: { prepare: async () => {}, open() { throw new Error('마이크는 쓰지 않는다'); }, close() {} },
  });
  const added = await f.edit('host', [
    link('q', 'source', { w: 900, h: 700 }),
    { op: 'edge.add', edge: { id: 'from-link', source: 'q', target: 'next' } },
  ]);
  assert.equal(added.status, 200);
  const before = added.json.doc as FlowDoc;
  const chat = applyOps(before, boardOps(before, [{ op: 'arrange', layout: 'TB' }]));
  const path = '/flows/host/submarine';
  const { json: seat } = await f.request(path + '/start', { window_id: 'w' });
  const status = await f.request(path + '/propose', {
    session_id: seat.session_id, epoch: seat.epoch, request_id: 'arrange', base_rev: 1, command: { type: 'arrange', layout: 'TB' },
  });
  assert.equal(status.status, 200, JSON.stringify(status.json));
  const { proposal_id, digest } = status.json;
  const saved = await f.request(path + '/confirm', { session_id: seat.session_id, epoch: seat.epoch, proposal_id, digest });
  assert.equal(saved.status, 200, JSON.stringify(saved.json));
  const { json: { doc } } = await f.request('/flows/host');
  for (const placed of [chat, doc as FlowDoc]) {
    const group = placed.nodes.find(n => n.id === 'q')!, next = placed.nodes.find(n => n.id === 'next')!;
    assert.equal(placed.flow.layout, 'TB');
    assert.ok(next.y >= group.y + group.h!);
    assert.deepEqual(placed.nodes.map(n => n.id).sort(), ['next', 'q']);
  }
});
