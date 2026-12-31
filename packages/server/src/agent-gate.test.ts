import { confirmedFetch, fakeTouch } from './confirm.fixture.ts';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import WebSocket from 'ws';
import { normalizeNode, type AgentCommand, type FlowDoc, type FlowNode, type Op } from '@aflow/core';
import { createSubmarineApi, ownWindow, shownLayout, SubmarineError } from '../../web/src/submarineApi.ts';
import { MISSES, Submarine } from './agent-gate.ts';
import { createApp } from './app.ts';
import { Editing } from './editing.ts';
import { seed } from './seed.fixture.ts';
import { guestToken, screenAt } from './session.fixture.ts';
import { Store } from './store.ts';

const node = (id: string, kind: FlowNode['kind'], more: Partial<FlowNode> = {}) => normalizeNode({ id, kind, title: id, ...more });
function cake(id = 'f_cake', nodes = [node('take', 'draft', { title: '케이크 예약 받기' })], more: Partial<FlowDoc['flow']> = {}): FlowDoc {
  const at = '2026-12-26T00:00:00.000Z';
  return { flow: { id, title: '케이크 예약', layout: 'LR', rev: 0, created_at: at, updated_at: at, mode: 'concept', arrange: 'free', ...more }, nodes, edges: [] };
}

async function fixture(t: TestContext, { on = true, docs = [cake(), cake('f_other', [node('x', 'note')])], submarineCheckMs }: { on?: boolean; docs?: FlowDoc[]; submarineCheckMs?: number } = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'aflow-gate-'));
  seed(dataDir, ...docs);
  const open = (submarine = on) => createApp({ touch: fakeTouch, listModels: async () => [], dataDir, humanToken: 'test-token', submarine, submarineCheckMs });
  let app = open(), origin = await app.listen(0, '127.0.0.1');
  const token = guestToken(dataDir);
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  /** screen: the headers a browser sends for a page of this server in which somebody signed in. */
  async function request(path: string, body?: unknown, { screen = true, method = body === undefined ? 'GET' : 'POST', headers = {} as Record<string, string> } = {}) {
    const response = await confirmedFetch(origin + '/api' + path, { method, body: body === undefined ? undefined : JSON.stringify(body),
      headers: { 'content-type': 'application/json', ...(screen && { ...screenAt(origin), 'x-human-token': token }), ...headers } });
    return { status: response.status, json: await response.json() };
  }
  const f = {
    dataDir, token, request, get origin() { return origin; },
    async restart(submarine = on) { await app.close(); app = open(submarine); origin = await app.listen(0, '127.0.0.1'); },
    window(id = 'w1') {
      return createSubmarineApi({ actor: '나', token }, id, (url, init) => {
        const headers = new Headers(init?.headers);
        headers.set('origin', origin); headers.set('sec-fetch-site', 'same-origin');
        const { referrerPolicy: _, ...rest } = init!;
        return fetch(origin + String(url), { ...rest, headers });
      });
    },
    doc: async (id = 'f_cake'): Promise<FlowDoc> => (await request('/flows/' + id)).json.doc,
    /** An edit by hand, as the board sends it. */
    edit: async (...ops: Op[]) => { const { status, json } = await request('/flows/f_cake/ops', { ops }); assert.equal(status, 200, json.error); },
  };
  return f;
}
type Fixture = Awaited<ReturnType<typeof fixture>>;

const refused = (code: string, more: (error: SubmarineError) => boolean = () => true) => (error: unknown) => {
  assert.ok(error instanceof SubmarineError, String(error));
  assert.equal(error.code, code, error.message);
  return more(error);
};
async function started(f: Fixture) {
  const api = f.window();
  await api.start('f_cake');
  const propose = async (command: AgentCommand) => api.propose(command, (await f.doc()).flow.rev);
  return { api, propose, save: async (command: AgentCommand) => api.confirm(await propose(command)) };
}
const memo = (title = '입금 확인'): AgentCommand => ({ type: 'add', kind: 'note', title });

test('메모, 이름, 단계, 연결, 되돌리기가 확정 뒤에만 실제 보드에 저장된다', async (t) => {
  const f = await fixture(t), { api, propose, save } = await started(f);
  const socket = new WebSocket(f.origin.replace('http', 'ws') + '/ws', { origin: f.origin });
  t.after(() => socket.terminate());
  await once(socket, 'open');
  const heard: any[] = [];
  socket.on('message', (data) => heard.push(JSON.parse(String(data))));
  socket.send(JSON.stringify({ type: 'hello', flow_id: 'f_cake', actor: '나', token: f.token }));

  const first = await propose(memo());
  assert.deepEqual([(await f.doc()).flow.rev, first.tier], [0, 'T1'], 'G-12 확정 전에는 T1도 저장하지 않는다');
  const added = await api.confirm(first);
  assert.equal(added.rev, 1);
  const id = first.targets.nodes[0];
  await save({ type: 'rename', id, title: '예약금 확인' });
  const step = await save({ type: 'add', kind: 'draft', title: '제작 일정 잡기', after: id });
  await save({ type: 'connect', source: 'take', target: id });
  const doc = await f.doc();
  assert.deepEqual(doc.nodes.map((n) => n.title), ['케이크 예약 받기', '예약금 확인', '제작 일정 잡기']);
  assert.deepEqual(doc.edges.map((e) => [e.source, e.target]), [[id, step.targets.nodes.at(-1)], ['take', id]]);
  assert.equal(doc.flow.rev, 4);
  while (heard.filter((m) => m.type === 'ops').length < 4) await once(socket, 'message');
  assert.deepEqual(heard.filter((m) => m.type === 'ops').map((m) => [m.rev, m.actor]), [1, 2, 3, 4].map((rev) => [rev, '서브마린']));

  const back = await propose({ type: 'undo' });
  assert.match(back.summary, /되돌리기 · 연결/);
  assert.equal((await f.doc()).edges.length, 2, '되돌리기도 확정을 거친다');
  await api.confirm(back);
  assert.deepEqual((await f.doc()).edges.map((e) => e.target), [step.targets.nodes.at(-1)]);
});

test('G-02 확정 없이는 어떤 등급도 저장되지 않고 요청 값으로 열 수 없다', async (t) => {
  const f = await fixture(t, { docs: [cake('f_cake', [node('w', 'agent', { agent: 'manual' }), node('n', 'note')])] }), { api, propose } = await started(f);
  assert.deepEqual((await propose({ type: 'rename', id: 'w', title: '새 일' })).reasons, ['C1']);
  assert.equal((await propose({ type: 'connect', source: 'w', target: 'n' })).tier, 'T2');
  const { session_id } = api.session!;
  const body = { session_id, epoch: 1, request_id: 'r', base_rev: 0, command: memo() };
  for (const extra of [{ approved: true }, { auto: true }, { tier: 'T1' }, { command: { ...memo(), confirmed: true } }]) {
    const answer = await f.request('/flows/f_cake/submarine/propose', { ...body, ...extra });
    assert.deepEqual([answer.status, answer.json.code], [400, 'invalid']);
  }
  const proposal = await propose(memo());
  await assert.rejects(api.confirm({ ...proposal, digest: 'other' }), refused('stale_proposal'));
  assert.equal((await f.doc()).flow.rev, 0);
});

test('G-03 G-09 같은 요청과 확정은 서버를 다시 켜도 한 번만 저장된다', async (t) => {
  const f = await fixture(t), { api } = await started(f);
  const proposal = await api.propose(memo(), 0, { requestId: 'same' });
  assert.deepEqual(await api.propose(memo(), 0, { requestId: 'same' }), proposal);
  await assert.rejects(api.propose(memo('다른 메모'), 0, { requestId: 'same' }), refused('invalid'));
  const [one, two] = await Promise.all([api.confirm(proposal), api.confirm(proposal)]);
  assert.deepEqual(one, two);
  await f.restart();
  assert.deepEqual(await api.confirm(proposal), one);
  assert.deepEqual((await api.propose(memo(), 0, { requestId: 'same' })).receipt, one);
  assert.deepEqual([(await f.doc()).flow.rev, (await f.doc()).nodes.length], [1, 2]);
  assert.equal((await api.status('f_cake')).undo?.receipt_id, one.receipt_id);
  await api.confirm(await api.propose({ type: 'undo' }, 1));
  assert.equal((await f.doc()).nodes.length, 1);
});

test('G-04 중단하면 이전 미리보기와 늦은 요청이 모두 무효가 되고 저장된 것은 알려 준다', async (t) => {
  const f = await fixture(t), { api, propose } = await started(f);
  const old = await propose(memo()), { session_id } = api.session!;
  const late = api.propose(memo('늦은 답'), 0);
  const stop = api.interrupt();
  await assert.rejects(late, refused('stale_epoch'));
  assert.deepEqual(await stop, { epoch: 2, saved: [] });
  await assert.rejects(api.confirm(old), refused('stale_proposal'));
  for (const [path, body] of [['confirm', { proposal_id: old.proposal_id, digest: old.digest }], ['propose', { request_id: 'late', base_rev: 0, command: memo() }]] as const) {
    const answer = await f.request('/flows/f_cake/submarine/' + path, { session_id, epoch: 1, ...body });
    assert.deepEqual([answer.status, answer.json.code], [409, 'stale_epoch']);
  }
  // Told again, a stop does not end the work that came after it.
  const next = await propose(memo('새 명령'));
  assert.equal((await f.request('/flows/f_cake/submarine/interrupt', { session_id, epoch: 1 })).json.epoch, 2);
  const saved = await api.confirm(next);
  assert.deepEqual((await api.interrupt()).saved, [saved]);
  assert.deepEqual((await f.doc()).nodes.map((n) => n.title), ['케이크 예약 받기', '새 명령']);
});

test('중단 요청이 서버에 닿지 못해도 다음 작업이 이전 작업을 끝낸다', async (t) => {
  const f = await fixture(t), { api, propose } = await started(f);
  const old = await propose(memo()), { session_id } = api.session!;
  const next = await f.request('/flows/f_cake/submarine/propose', { session_id, epoch: 2, request_id: 'n', base_rev: 0, command: memo('다음') });
  assert.equal(next.status, 200);
  assert.equal((await f.request('/flows/f_cake/submarine/confirm', { session_id, epoch: 1, proposal_id: old.proposal_id, digest: old.digest })).json.code, 'stale_epoch');
  // The number of the new work on a preview of the old one: refused, and the old work stays over.
  const again = await f.request('/flows/f_cake/submarine/propose', { session_id, epoch: 2, request_id: 'm', base_rev: 0, command: memo() });
  const { proposal_id, digest } = again.json;
  assert.equal((await f.request('/flows/f_cake/submarine/confirm', { session_id, epoch: 3, proposal_id, digest })).json.code, 'stale_epoch');
  assert.equal((await f.request('/flows/f_cake/submarine/confirm', { session_id, epoch: 2, proposal_id, digest })).json.code, 'stale_epoch');
  assert.equal((await f.doc()).flow.rev, 0);
});

test('새 미리보기와 버리기는 이전 미리보기를 무효로 만든다', async (t) => {
  const f = await fixture(t), { api, propose } = await started(f);
  const wrong = await propose({ type: 'rename', id: 'take', title: '거기' }), right = await propose(memo('여기'));
  await assert.rejects(api.confirm(wrong), refused('stale_proposal'));
  await api.withdraw(right);
  await assert.rejects(api.confirm(right), refused('stale_proposal'));
  const kept = await propose(memo());
  await assert.rejects(propose({ type: 'rename', id: 'gone', title: 'x' }), refused('conflict'));
  await assert.rejects(api.confirm(kept), refused('stale_proposal'), '새 명령이 실패해도 옛 미리보기는 열려 있지 않다');
  assert.equal((await f.doc()).flow.rev, 0);
});

test('G-05 그사이 손으로 바꾼 대상은 덮어쓰지 않는다', async (t) => {
  const f = await fixture(t), { api, propose } = await started(f);
  const rename = await propose({ type: 'rename', id: 'take', title: 'AI 이름' });
  await f.edit({ op: 'node.update', id: 'take', set: { title: '내 이름' } });
  await assert.rejects(api.confirm(rename), refused('conflict'));
  await assert.rejects(api.propose({ type: 'rename', id: 'take', title: 'AI 이름' }, 0), refused('conflict'), '말하는 사이 바뀐 대상');
  await assert.rejects(api.propose({ type: 'rename', id: 'take', title: 'AI 이름' }, 9), refused('conflict'));
  const step = await propose({ type: 'add', kind: 'draft', title: '다음', after: 'take' });
  await f.edit({ op: 'node.delete', id: 'take' });
  await assert.rejects(api.confirm(step), refused('conflict'));
  assert.deepEqual((await f.doc()).nodes, []);
});

test('관계없는 편집이 있어도 확정할 수 있고 위치만 바뀐 대상도 괜찮다', async (t) => {
  const f = await fixture(t), { api, propose } = await started(f);
  const rename = await propose({ type: 'rename', id: 'take', title: '주문 받기' });
  await f.edit({ op: 'node.update', id: 'take', set: { body: '전화와 카톡', x: 40 } }, { op: 'node.add', node: { id: 'mine', kind: 'note', title: '내 메모' } });
  await api.confirm(rename);
  const [take] = (await f.doc()).nodes;
  assert.deepEqual([take.title, take.body, take.x], ['주문 받기', '전화와 카톡', 40]);
});

test('G-06 뒤에 더한 글, 선, 하위 노드, 주석이 있으면 되돌리지 않고 이유를 알린다', async (t) => {
  const f = await fixture(t), { api, propose, save } = await started(f);
  const cases: [string, (id: string, edge: string) => Promise<unknown>][] = [
    ['본문', (id) => f.edit({ op: 'node.update', id, set: { body: '금요일 마감' } })],
    ['이름', (id) => f.edit({ op: 'node.update', id, set: { title: '내가 고친 이름' } })],
    ['색', (id) => f.edit({ op: 'node.update', id, set: { color: '#ff0000' } })],
    ['선', (id) => f.edit({ op: 'edge.add', edge: { id: 'e_' + id, source: id, target: 'take', label: '' } })],
    ['하위 노드', (id) => f.edit({ op: 'node.add', node: { id: 'child_' + id, kind: 'note', title: '하위', parent: id } })],
    ['주석', async (id) => assert.equal((await f.request('/flows/f_cake/threads', { target_type: 'node', target_id: id, body: '확인' })).status, 200)],
    ['선 이름', (_, edge) => f.edit({ op: 'edge.update', id: edge, set: { label: '입금되면' } })],
    ['선 주석', async (_, edge) => assert.equal((await f.request('/flows/f_cake/threads', { target_type: 'edge', target_id: edge, body: '확인' })).status, 200)],
  ];
  for (const [name, touch] of cases) {
    const step = await save({ type: 'add', kind: 'draft', title: name, after: 'take' });
    const shown = await propose({ type: 'undo' });
    await touch(step.targets.nodes.at(-1)!, step.targets.edges[0]);
    const before = await f.doc();
    await assert.rejects(api.confirm(shown), refused('undo_blocked', (e) => e.blocked.length > 0), name + ': 미리보기 뒤에 더함');
    await assert.rejects(propose({ type: 'undo' }), refused('undo_blocked', (e) => e.blocked.every((b) => !!b.message && !!b.title)), name);
    assert.deepEqual(await f.doc(), before, name + ': 아무것도 지우지 않는다');
  }
});

test('G-07 관계없는 편집과 옮긴 자리는 남기고 AI 편집만 되돌렸다가 다시 적용한다', async (t) => {
  const f = await fixture(t), { api, propose, save } = await started(f);
  const step = await save({ type: 'add', kind: 'draft', title: '제작 일정 잡기', after: 'take' }), id = step.targets.nodes.at(-1)!;
  await save({ type: 'rename', id: 'take', title: '주문 받기' });
  await f.edit({ op: 'node.update', id: 'take', set: { body: '내 글' } }, { op: 'node.update', id, set: { x: 777, pinned: true } }, { op: 'node.add', node: { id: 'mine', kind: 'note', title: '내 메모' } });

  await save({ type: 'undo' });
  await save({ type: 'undo', receipt_id: step.receipt_id });
  let doc = await f.doc();
  assert.deepEqual(doc.nodes.map((n) => [n.id, n.title, n.body]), [['take', '케이크 예약 받기', '내 글'], ['mine', '내 메모', '']]);
  assert.deepEqual(doc.edges, []);
  await assert.rejects(propose({ type: 'undo' }), refused('invalid'), '되돌릴 것이 없다');

  await save({ type: 'redo' });
  await save({ type: 'redo' });
  doc = await f.doc();
  assert.deepEqual([doc.nodes.find((n) => n.id === id)?.x, doc.nodes.find((n) => n.id === 'take')?.title, doc.edges.length], [777, '주문 받기', 1]);
  await save({ type: 'undo' });
  await f.edit({ op: 'node.update', id: 'take', set: { title: '손으로 고침' } });
  const status = await api.status('f_cake');
  if (status.redo?.type === 'rename') await assert.rejects(propose({ type: 'redo' }), refused('undo_blocked'));
  await save(memo('새 편집'));
  assert.equal((await api.status('f_cake')).redo, undefined, '새 편집 뒤에는 다시 적용을 권하지 않는다');
});

test('G-08 저장하다 실패하면 보드, 기록, 영수증이 모두 그대로다', async (t) => {
  const f = await fixture(t);
  await f.restart(false);
  const dataDir = await mkdtemp(join(tmpdir(), 'aflow-gate-unit-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  seed(dataDir, cake());
  const store = new Store(join(dataDir, 'aflow.db'));
  t.after(() => store.close());
  const sent: unknown[] = [];
  const gate = new Submarine(store, new Editing(store, Date.now, (_, message) => sent.push(message)), Date.now);
  const { session_id } = gate.start('f_cake', { window_id: 'w' });
  const seat = { session_id, epoch: 1 };
  const { proposal_id, digest } = gate.propose('f_cake', { ...seat, request_id: 'r', base_rev: 0, command: memo() });
  const save = store.agents.save;
  store.agents.save = () => { throw new Error('disk'); };
  assert.throws(() => gate.confirm('f_cake', { ...seat, proposal_id, digest }), /disk/);
  store.agents.save = save;
  assert.deepEqual([store.doc('f_cake')!.flow.rev, store.doc('f_cake')!.nodes.length, store.oplog('f_cake', -1).length, sent.length], [0, 1, 0, 0]);
  assert.equal(gate.status('f_cake', 'w').undo, undefined);
  assert.equal(gate.confirm('f_cake', { ...seat, proposal_id, digest }).rev, 1, '같은 확정을 다시 할 수 있다');
});

test('G-10 꺼져 있으면 새 주소가 없고 자료도 만들지 않으며 켰던 차단도 풀린다', async (t) => {
  const f = await fixture(t, { on: false }), api = f.window();
  assert.deepEqual(await api.status('f_cake'), { enabled: false, available: false, reason: 'disabled' });
  await assert.rejects(api.start('f_cake'), refused('disabled'));
  const db = new DatabaseSync(join(f.dataDir, 'aflow.db'), { readOnly: true });
  assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name='agent_receipts'").get()!.n, 0);
  db.close();
  await f.restart(true);
  await api.start('f_cake');
  await f.restart(false);
  assert.equal((await f.request('/flows/f_cake/ops', { ops: [{ op: 'node.update', id: 'take', set: { title: 'MCP' } }] }, { screen: false })).status, 200);
});

test('G-13 N-01 공유 중인 보드와 화면이 아닌 요청을 거절하고 도중에 공유하면 끝난다', async (t) => {
  const f = await fixture(t), { api, propose } = await started(f), owner = { 'x-human-token': 'test-token' };
  for (const [path, body] of [['', undefined], ['/start', { window_id: 'mcp' }], ['/propose', {}], ['/confirm', {}], ['/interrupt', {}], ['/stop', {}]] as const)
    assert.equal((await f.request('/flows/f_cake/submarine' + path, body, { screen: false })).status, 403, path);
  const proposal = await propose(memo());
  assert.equal((await f.request('/flows/f_cake/room', {}, { headers: owner })).status, 200);
  const member = (await f.request('/flows/f_cake/room/members', { name: '손님' }, { headers: owner })).json.token;
  const keyed = (path: string, body?: unknown, headers: Record<string, string> = owner) => f.request('/flows/f_cake/submarine' + path, body, { headers });
  const { session_id } = api.session!;
  assert.equal((await keyed('/confirm', { session_id, epoch: 1, proposal_id: proposal.proposal_id, digest: proposal.digest })).json.code, 'shared');
  assert.equal((await keyed('/start', { window_id: 'w1' })).json.code, 'shared');
  assert.deepEqual([(await keyed('')).json.available, (await keyed('')).json.reason], [false, 'shared']);
  assert.equal((await keyed('/start', { window_id: 'w1' }, { 'x-editor-token': member })).status, 403);
  assert.equal((await f.request('/flows/f_cake', undefined, { headers: owner })).json.doc.flow.rev, 0);
  // Sharing that was stopped leaves a personal board, and the session does not come back by itself.
  assert.equal((await f.request('/flows/f_cake/room', undefined, { method: 'DELETE', headers: owner })).status, 200);
  assert.equal((await keyed('/confirm', { session_id, epoch: 1, proposal_id: proposal.proposal_id, digest: proposal.digest })).json.code, 'stale_session');
  assert.equal((await keyed('/start', { window_id: 'w1' })).status, 200);
});

test('N-03 한 창에서만 켜지고 옮기거나 새로 고치면 이전 요청은 거절된다', async (t) => {
  const f = await fixture(t), { api, propose } = await started(f), other = f.window('w2');
  const proposal = await propose(memo());
  await assert.rejects(other.start('f_cake'), refused('busy'));
  await assert.rejects(other.start('f_other'), refused('busy'), '보드가 달라도 하나만 켜진다');
  assert.equal((await other.status('f_cake')).active?.here, false);
  assert.equal((await other.start('f_cake', { takeOver: true })).replaced, true);
  await assert.rejects(api.confirm(proposal), refused('stale_session'));
  assert.equal(api.session, undefined);
  // The same window after a reload.
  const mine = await other.propose(memo(), 0), reloaded = f.window('w2');
  assert.equal((await reloaded.start('f_cake')).replaced, false);
  await assert.rejects(other.confirm(mine), refused('stale_session'));
  await assert.rejects(reloaded.confirm(mine), refused('stale_proposal'));
  assert.equal((await f.doc()).flow.rev, 0);
});

test('N-05 세션은 켠 보드에만 쓴다', async (t) => {
  const f = await fixture(t), { api } = await started(f);
  const { session_id } = api.session!;
  const answer = await f.request('/flows/f_other/submarine/propose', { session_id, epoch: 1, request_id: 'r', base_rev: 0, command: memo() });
  assert.deepEqual([answer.status, answer.json.code], [409, 'stale_session']);
});

test('N-04 N-06 B-01 켜져 있는 동안 화면 밖의 쓰기와 실행을 막고 끄면 풀린다', async (t) => {
  const f = await fixture(t), { api, save } = await started(f), outside = { screen: false };
  const thread = (await f.request('/flows/f_cake/threads', { target_type: 'node', target_id: 'take', body: '주석' })).json.thread;
  const ops = [{ op: 'node.update', id: 'take', set: { title: 'MCP' } }];
  const writes: [string, unknown][] = [
    ['/flows/f_cake/ops', { ops }], ['/node-add', { flow_id: 'f_cake', anchor: 'take', title: 'MCP' }], ['/quick-edit', { flow_id: 'f_cake', target: 'take', rename: 'MCP' }],
    ['/flows/f_cake/runs', {}], ['/threads/' + thread.id + '/proposal', { ops, summary: 'MCP' }], ['/threads/' + thread.id + '/claim', {}],
  ];
  const blocked = async (when: string) => {
    for (const [path, body] of writes) {
      const answer = await f.request(path, body, outside);
      assert.deepEqual([answer.status, answer.json.code], [409, 'busy'], when + path);
    }
    const socket = new WebSocket(f.origin.replace('http', 'ws') + '/ws');
    await once(socket, 'open');
    socket.send(JSON.stringify({ type: 'hello', flow_id: 'f_cake', actor: 'mcp' }));
    await once(socket, 'message');
    socket.send(JSON.stringify({ type: 'ops', client_seq: 1, ops }));
    assert.equal(JSON.parse(String((await once(socket, 'message'))[0])).type, 'ops_rejected');
    socket.terminate();
  };
  await blocked('켠 뒤 ');
  assert.equal((await f.request('/flows/f_cake', undefined, outside)).status, 200, '읽기는 된다');
  assert.equal((await f.request('/flows/f_other/ops', { ops: [{ op: 'node.update', id: 'x', set: { title: '다른 보드' } }] }, outside)).status, 200);
  await f.restart();
  await blocked('다시 켠 뒤 ');
  await f.edit({ op: 'node.update', id: 'take', set: { body: '내 화면' } });
  await save(memo());
  await api.stop();
  assert.equal((await f.request('/flows/f_cake/ops', { ops }, outside)).status, 200);
});

test('보드를 지우면 세션도 끝난다', async (t) => {
  const f = await fixture(t), { api } = await started(f);
  assert.equal((await f.request('/flows/f_cake', undefined, { method: 'DELETE' })).status, 200);
  await assert.rejects(api.propose(memo(), 0), refused('invalid', (e) => e.status === 404));
  await f.window('w2').start('f_other');
});

test('확정 직후 중단해도 저장은 0건이거나 1건이고 화면이 어느 쪽인지 안다', async (t) => {
  const f = await fixture(t), { api, propose } = await started(f);
  for (const wait of [0, 0, 1, 2, 3, 5, 8, 20]) {
    const before = await f.doc(), proposal = await propose({ type: 'add', kind: 'draft', title: '단계 ' + wait, after: 'take' });
    const confirmed = api.confirm(proposal).catch((error: SubmarineError) => error);
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    const { saved } = await api.interrupt();
    await confirmed;
    const after = await f.doc(), more = [after.nodes.length - before.nodes.length, after.edges.length - before.edges.length, after.flow.rev - before.flow.rev];
    assert.deepEqual(more, saved.length ? [1, 1, 1] : [0, 0, 0]);
  }
});

test('원문에서 나온 노드는 보이는 이름만 바꾸고 되돌리면 저장된 모습으로 돌아온다', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'aflow-gate-brain-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  seed(dataDir, cake('f_cake', [node('topic', 'draft'), node('part', 'draft', { title: '원문 문장' }), node('stage', 'draft', { title: '단계 1', stageRef: { map: 'm1', step: 0 } })], { brainstorm: true }));
  const store = new Store(join(dataDir, 'aflow.db'));
  t.after(() => store.close());
  store.setSetting('brain:f_cake', { version: 1, turns: [{ createdAt: 'm1', targetId: 'topic', outline: { parts: [{ nodeId: 'part', edgeId: 'e_part' }] }, graph: { steps: [{ title: '접수', actor: '직원' }], links: [] } }] } as any);
  const gate = new Submarine(store, new Editing(store, Date.now, () => {}), Date.now), { session_id } = gate.start('f_cake', { window_id: 'w' });
  const before = store.doc('f_cake')!;
  let n = 0;
  const save = (command: AgentCommand) => {
    const proposal = gate.propose('f_cake', { session_id, epoch: 1, request_id: 'r' + n++, base_rev: store.doc('f_cake')!.flow.rev, command });
    gate.confirm('f_cake', { session_id, epoch: 1, proposal_id: proposal.proposal_id, digest: proposal.digest });
    return proposal;
  };
  save({ type: 'rename', id: 'part', title: '보이는 이름' });
  assert.deepEqual([store.doc('f_cake')!.nodes[1].title, store.doc('f_cake')!.nodes[1].displayTitle], ['원문 문장', '보이는 이름']);
  assert.match(save({ type: 'rename', id: 'stage', title: '주문 접수' }).summary, /접수 → 주문 접수/);
  save({ type: 'undo' });
  save({ type: 'undo' });
  assert.deepEqual(store.doc('f_cake')!.nodes.map((item) => [item.title, item.displayTitle]), before.nodes.map((item) => [item.title, item.displayTitle]));
  save({ type: 'redo' });
  assert.equal(store.doc('f_cake')!.nodes[1].displayTitle, '보이는 이름');
});

test('스스로 정렬하던 보드는 보이던 자리를 첫 편집과 함께 저장한다', async (t) => {
  const stored = cake('f_cake', [node('a', 'draft'), node('b', 'draft')], { arrange: 'auto' });
  const f = await fixture(t, { docs: [stored] }), { api } = await started(f);
  const layout = shownLayout(stored, { ...stored, nodes: [{ ...stored.nodes[0], x: 10.2 }, { ...stored.nodes[1], x: 300 }] })!;
  await assert.rejects(api.propose(memo(), 0, { layout: layout.slice(1) }), refused('conflict'));
  const proposal = await api.propose({ type: 'add', kind: 'note', title: '메모', at: { x: 5, y: 200 } }, 0, { layout });
  assert.deepEqual(proposal.reasons, []);
  await api.confirm(proposal);
  let doc = await f.doc();
  assert.deepEqual([doc.flow.arrange, ...doc.nodes.map((n) => [n.x, n.y])], ['free', [10, 0], [300, 0], [5, 200]]);
  assert.equal(shownLayout(doc, doc), undefined);
  await api.confirm(await api.propose({ type: 'undo' }, 1));
  doc = await f.doc();
  assert.deepEqual([doc.flow.arrange, ...doc.nodes.map((n) => n.x)], ['free', 10, 300], '보이는 자리는 그대로 둔다');
});

test('음성 자리는 켜진 세션에만 주고 세션이 끝나면 놓는다', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'aflow-gate-seat-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  seed(dataDir, cake());
  const store = new Store(join(dataDir, 'aflow.db'));
  t.after(() => store.close());
  const released: string[] = [];
  const gate = new Submarine(store, new Editing(store, Date.now, () => {}), Date.now, (id) => released.push(id));
  const { session_id } = gate.start('f_cake', { window_id: 'w' });
  assert.equal(gate.seat(session_id), session_id);
  assert.throws(() => gate.seat('other'), { status: 409 });
  gate.interrupt('f_cake', { session_id, epoch: 1 });
  assert.deepEqual(released, [], '흔들어 멈춘 뒤 이어서 말할 수 있다');
  store.transaction(() => store.rooms.enable('f_cake'));
  assert.throws(() => gate.seat(session_id), (error: any) => error.details.code === 'shared');
  assert.deepEqual(released, [session_id]);
});
test('화면이 계속 없을 때만 세션을 끝내고, 돌아온 창의 이전 요청은 되살아나지 않는다', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'aflow-gate-away-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  seed(dataDir, cake());
  const store = new Store(join(dataDir, 'aflow.db'));
  t.after(() => store.close());
  let watched = true;
  const ended: string[] = [], gate = new Submarine(store, new Editing(store, Date.now, () => {}), Date.now, (id) => ended.push(id), () => watched);
  const checks = (count: number) => { for (let i = 0; i < count; i++) gate.check(); };
  const code = (expected: string) => (error: any) => error.details.code === expected;
  checks(MISSES);
  const { session_id } = gate.start('f_cake', { window_id: 'w' }), seat = { session_id, epoch: 1 };
  const { proposal_id, digest } = gate.propose('f_cake', { ...seat, request_id: 'r', base_rev: 0, command: memo() });
  checks(1000);
  watched = false;
  checks(MISSES - 1);
  watched = true;
  checks(1);
  watched = false;
  // A person goes on speaking though the board's own connection is down: every piece of sound asks for the seat.
  for (let i = 0; i < 20; i++) { checks(MISSES - 1); gate.seat(session_id); }
  assert.throws(() => gate.refuseOutside('f_cake'), code('busy'));
  assert.deepEqual(ended, []);

  checks(MISSES);
  assert.deepEqual(ended, [session_id]);
  gate.refuseOutside('f_cake');
  watched = true;
  const old = { proposal_id, digest };
  assert.throws(() => gate.seat(session_id), code('stale_session'));
  assert.throws(() => gate.confirm('f_cake', { ...seat, ...old }), code('stale_session'));
  assert.throws(() => gate.interrupt('f_cake', seat), code('stale_session'));
  const next = gate.start('f_cake', { window_id: 'w' });
  assert.notEqual(next.session_id, session_id);
  assert.throws(() => gate.confirm('f_cake', { session_id: next.session_id, epoch: 1, ...old }), code('stale_proposal'));
  assert.throws(() => gate.propose('f_cake', { session_id: next.session_id, epoch: 1, request_id: 'r', base_rev: 0, command: memo() }), code('stale_proposal'));
  assert.equal(store.doc('f_cake')!.flow.rev, 0);

  // Shared while the window was away: it does not get in again.
  watched = false;
  checks(MISSES);
  store.transaction(() => store.rooms.enable('f_cake'));
  assert.throws(() => gate.start('f_cake', { window_id: 'w' }), code('shared'));
});

test('보드를 연 화면이 있는 동안 차단을 유지하고 탭이 비정상 종료되면 세션이 끝난다', async (t) => {
  const f = await fixture(t, { submarineCheckMs: 15 }), ops = [{ op: 'node.update', id: 'take', set: { body: 'MCP' } }];
  const outside = async () => (await f.request('/flows/f_cake/ops', { ops }, { screen: false })).status;
  const sockets: WebSocket[] = [];
  t.after(() => { for (const socket of sockets) socket.terminate(); });
  const open = async (hello: object, headers: Record<string, string>) => {
    const socket = new WebSocket(f.origin.replace('http', 'ws') + '/ws', { headers });
    sockets.push(socket);
    await once(socket, 'open');
    socket.send(JSON.stringify({ type: 'hello', flow_id: 'f_cake', actor: 'x', ...(headers.origin && { token: f.token }), ...hello }));
    await once(socket, 'message');
    return socket;
  };
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const screen = await open({}, { origin: f.origin }), { api, propose } = await started(f), shown = await propose(memo());
  await wait(15 * MISSES * 4);
  assert.equal(await outside(), 409);
  // Programs that watch the board, and a screen on another board, do not stand in for the window.
  await open({}, {});
  await open({ observer: true }, { origin: f.origin });
  await open({ flow_id: 'f_other' }, { origin: f.origin });
  screen.terminate();
  await wait(15 * MISSES * 4);
  assert.equal(await outside(), 200);
  await assert.rejects(api.confirm(shown), refused('stale_session'));
  assert.equal((await f.window('w2').status('f_cake')).active, undefined);
  await f.window('w2').start('f_cake');
});

test('복제한 탭은 자기 이름을 새로 얻어 원래 창의 세션을 끊지 않는다', async (t) => {
  const f = await fixture(t);
  /** The browser's locks: held by a page until it is gone, seen by every tab. */
  const held = new Map<string, (() => void)[]>();
  const locks = { request: (name: string, { signal }: LockOptions, work: () => Promise<void>) => new Promise<void>((resolve, reject) => {
    const take = () => { void work().then(resolve); };
    signal!.addEventListener('abort', () => reject(signal!.reason));
    const queue = held.get(name);
    if (queue) queue.push(take); else { held.set(name, []); take(); }
  }) } as unknown as LockManager;
  /** Every tab has its own copy of the program, so its own memory of names. */
  const tab = async () => (await import('../../web/src/submarineApi.ts?tab=' + Math.random())).ownWindow as typeof ownWindow;
  const first = await (await tab())('tab', locks, 50), copy = await (await tab())('tab', locks, 50);
  assert.equal(first, 'tab');
  assert.notEqual(copy, 'tab');
  await f.window(first).start('f_cake');
  assert.equal((await f.window(copy).status('f_cake')).active?.here, false);
  await assert.rejects(f.window(copy).start('f_cake'), refused('busy'));
  // A reload: the page before it lets go a little later.
  const reloaded = (await tab())('tab', locks, 500);
  setTimeout(() => held.get('anthill-window-tab')!.pop()!(), 20);
  assert.equal(await reloaded, 'tab');
  const same = await tab();
  assert.equal(same('again', locks), same('again', locks), '한 화면 안에서는 이름을 함께 쓴다');
});
