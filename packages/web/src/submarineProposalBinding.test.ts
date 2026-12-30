import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import type { AgentCommand, AgentProposal, AgentReceipt } from '@aflow/core';
import { createSubmarineApi } from './submarineApi.ts';
import { createSubmarineSession, type SessionBoard } from './submarineSession.ts';

type Wire = { session_id: string; epoch: number; request_id: string; base_rev: number; command: AgentCommand; layout?: unknown };
type Reply = { flow: string; body: Wire; proposal: AgentProposal };

/** As the server signs it: over the board, the whole request it read and the proposal without this field. */
const bind = ({ flow, body, proposal }: Reply) =>
  createHash('sha256').update(JSON.stringify(['submarine-proposal-v1', flow, body, proposal])).digest('hex');
const bound = (reply: Reply): Record<string, unknown> => ({ ...reply.proposal, binding: bind(reply) });

const insert: AgentCommand = { type: 'insert', edge: 'line-3', source: 'P', target: 'M', kind: 'draft', title: '색상 설명 가림' };
const elsewhere: AgentCommand = { ...insert, edge: 'line-2', source: 'I', target: 'P' };
const plan: AgentCommand = { type: 'plan', steps: [insert, { type: 'rename', id: 'M', title: '따옴표 "둘"\n줄\u2028바꿈 🎂 \ud800' }] };
const layout = [{ id: 'P', x: -0, y: 12 }, { id: 'M', x: 300, y: 0 }];
const refused = { code: 'invalid', message: /미리보기.*확인하지 못/ };
const stale = { code: 'stale_epoch' };

function worked(command: AgentCommand, base_rev: number, id = 'p1'): AgentProposal {
  const steps = command.type === 'plan' ? command.steps : [command];
  const ends = steps.flatMap((step) => step.type === 'insert' ? [step] : []);
  return {
    proposal_id: id, digest: 'digest-' + id, tier: 'T2', reasons: ['many'], summary: '사이에 추가 · ' + ends.map(({ source, title, target }) => [source, title, target].join(' → ')).join(', '),
    warnings: ['선에 단 주석은 앞쪽 선에 남습니다.'], targets: { nodes: ends.flatMap(({ source, target }) => [source, target]), edges: ends.map(({ edge }) => edge) },
    ops: ends.flatMap(({ edge, target, title }, i) => [
      { op: 'node.add', node: { id: 'new' + i, kind: 'draft', title } }, { op: 'edge.update', id: edge, set: { target: 'new' + i } },
      { op: 'edge.add', edge: { id: 'e' + i, source: 'new' + i, target } }]) as AgentProposal['ops'],
    base_rev, ...(command.type === 'plan' && { steps: steps.map((step) => ({ type: step.type, summary: step.type }) as NonNullable<AgentProposal['steps']>[number]) }),
  };
}

function server() {
  let made = 0, sessions = 0;
  let answer = (reply: Reply): unknown => bound(reply);
  const sent: { path: string; body: Wire; headers: Headers }[] = [];
  const api = createSubmarineApi({ actor: '합성', token: '' }, 'binding', async (url, init) => {
    const path = String(url), body = init?.body === undefined ? undefined : JSON.parse(String(init.body));
    if (path.includes('?')) return Response.json({ available: true, active: { here: true } });
    sent.push({ path, body, headers: new Headers(init?.headers) });
    if (path.endsWith('/start')) return Response.json({ session_id: 'session-' + ++sessions, epoch: 4, replaced: false });
    if (path.endsWith('/interrupt')) return Response.json({ saved: [] });
    if (path.endsWith('/confirm')) return Response.json({ receipt_id: body.proposal_id });
    if (!path.endsWith('/propose')) return Response.json({ ok: true });
    const flow = decodeURIComponent(path.split('/')[3]);
    return new Response(JSON.stringify(await answer({ flow, body, proposal: worked(body.command, body.base_rev, 'p' + ++made) })));
  });
  return { api, sent, answer: (next: typeof answer) => { answer = next; }, paths: () => sent.map(({ path }) => path.split('/').at(-1)) };
}
async function opened(flow = 'SYN 보드/9') {
  const mock = server();
  await mock.api.start(flow);
  return mock;
}
/** Holds the check itself back, so that something else can happen while it runs. */
function slowCheck(t: TestContext) {
  const real = crypto.subtle.digest.bind(crypto.subtle);
  let release!: () => void, begun!: () => void;
  const gate = new Promise<void>((done) => { release = done; }), started = new Promise<void>((done) => { begun = done; });
  t.mock.method(crypto.subtle, 'digest', async (...given: Parameters<SubtleCrypto['digest']>) => { begun(); await gate; return real(...given); });
  return { started, release };
}

for (const [name, command, more] of [
  ['one insertion', insert, {}], ['a plan with places and unusual characters', plan, { layout, requestId: 'mine' }], ['undo', { type: 'undo' }, {}],
] as [string, AgentCommand, object][]) test('an answer to this very request is handed on without its binding: ' + name, async () => {
  const { api, sent } = await opened();
  const proposal = await api.propose(command, 7, more);
  const { body, headers } = sent.at(-1)!;
  assert.deepEqual(proposal, JSON.parse(JSON.stringify(worked(body.command, 7))));
  assert.equal('binding' in proposal, false);
  assert.equal(headers.get('x-submarine-proposal'), '1');
  assert.deepEqual(Object.keys(body), ['session_id', 'epoch', 'request_id', 'base_rev', 'command', ...('layout' in more ? ['layout'] : [])]);
});

test('only a proposal asks for a binding, and the button sends nothing new', async () => {
  const { api, sent } = await opened();
  const proposal = await api.propose(insert, 7);
  await api.confirm(proposal);
  await api.withdraw(proposal);
  await api.interrupt();
  await api.stop();
  assert.deepEqual(sent.map(({ path, headers }) => [path.split('/').at(-1), headers.get('x-submarine-proposal')]),
    [['start', null], ['propose', '1'], ['confirm', null], ['withdraw', null], ['interrupt', null], ['stop', null]]);
  assert.deepEqual(sent[2].body, { session_id: 'session-1', epoch: 4, proposal_id: 'p1', digest: 'digest-p1' });
});

test('an answer that already was saved is checked like any other', async () => {
  const { api, answer } = await opened();
  const receipt: AgentReceipt = { receipt_id: 'p1', flow_id: 'f', rev: 8, type: 'insert', summary: '저장됨', targets: { nodes: [], edges: [] }, applied_at: 'now' };
  answer(({ proposal, ...asked }) => bound({ ...asked, proposal: { ...proposal, receipt } }));
  assert.deepEqual((await api.propose(insert, 7)).receipt, receipt);
  answer((reply) => ({ ...bound(reply), receipt }));
  await assert.rejects(api.propose(insert, 7), refused);
});

for (const [name, other] of Object.entries<(reply: Reply) => Reply>({
  'another board': (reply) => ({ ...reply, flow: 'SYN-copy' }),
  'another session': (reply) => ({ ...reply, body: { ...reply.body, session_id: 'session-0' } }),
  'work that was stopped': (reply) => ({ ...reply, body: { ...reply.body, epoch: 3 } }),
  'another request': (reply) => ({ ...reply, body: { ...reply.body, request_id: 'other' } }),
  'another revision': (reply) => ({ ...reply, body: { ...reply.body, base_rev: 6 } }),
  'another line': (reply) => ({ ...reply, body: { ...reply.body, command: elsewhere }, proposal: worked(elsewhere, 7) }),
  'a turned line': (reply) => ({ ...reply, body: { ...reply.body, command: { ...insert, source: 'M', target: 'P' } as AgentCommand } }),
  'other places': (reply) => ({ ...reply, body: { ...reply.body, layout: [{ id: 'P', x: 1, y: 12 }] } }),
  'no places': ({ body: { layout: _, ...body }, ...reply }) => ({ ...reply, body }),
})) test('a properly bound answer to something else is refused: ' + name, async () => {
  const { api, answer, paths } = await opened();
  answer((reply) => bound(other(reply)));
  await assert.rejects(api.propose(insert, 7, { layout }), refused);
  assert.deepEqual(paths(), ['start', 'propose'], 'nothing is withdrawn by an ID that is not trusted');
});

for (const [name, change] of Object.entries<(proposal: AgentProposal) => object>({
  'the summary alone': () => ({ summary: '사이에 추가 · I → 색상 설명 가림 → P' }),
  'the targets': () => ({ targets: { nodes: ['I', 'P'], edges: ['line-2'] } }),
  'the order of the targets': ({ targets }) => ({ targets: { ...targets, nodes: [...targets.nodes].reverse() } }),
  'one operation': ({ ops }) => ({ ops: ops.map((op) => op.op === 'edge.update' ? { ...op, id: 'line-2' } : op) }),
  'a missing operation': ({ ops }) => ({ ops: ops.slice(1) }),
  'a step of the plan': ({ steps }) => ({ steps: steps!.map((step, i) => i ? { ...step, summary: '다른 일' } : step) }),
  'a missing step': ({ steps }) => ({ steps: steps!.slice(1) }),
  'the ID': () => ({ proposal_id: 'p-other' }), 'the digest': () => ({ digest: 'other' }), 'the tier': () => ({ tier: 'T1' }),
  'the reasons': () => ({ reasons: [] }), 'the warnings': () => ({ warnings: [] }), 'the revision': () => ({ base_rev: 6 }), 'a field that was added': () => ({ note: '덧붙임' }),
})) test('an answer that was changed on its way is refused: ' + name, async () => {
  const { api, answer, paths } = await opened();
  answer((reply) => ({ ...bound(reply), ...change(reply.proposal) }));
  await assert.rejects(api.propose(plan, 7), refused);
  assert.deepEqual(paths(), ['start', 'propose']);
});

test('an answer without a readable binding is refused', async () => {
  const { api, answer } = await opened();
  for (const wrong of [undefined, null, '', 1, true, [], {}, 'f'.repeat(64), 'f'.repeat(63)]) {
    answer(({ proposal }) => ({ ...proposal, binding: wrong }));
    await assert.rejects(api.propose(insert, 7), refused, String(wrong));
  }
  answer((reply) => ({ ...reply.proposal, binding: [bind(reply)] }));
  await assert.rejects(api.propose(insert, 7), refused);
  for (const whole of [null, [], 'p1', 3]) {
    answer(() => whole);
    await assert.rejects(api.propose(insert, 7), refused, JSON.stringify(whole));
  }
  answer(bound);
  assert.equal((await api.propose(insert, 7)).summary, worked(insert, 7).summary, 'the next one is judged on its own');
});

test('two answers that changed places are both refused', async () => {
  const { api, answer } = await opened();
  const waiting: { reply: Reply; done: (value: unknown) => void }[] = [];
  answer((reply) => new Promise((done) => {
    waiting.push({ reply, done });
    if (waiting.length === 2) waiting.forEach((one, i) => one.done(bound(waiting[1 - i].reply)));
  }));
  const both = await Promise.allSettled([api.propose(insert, 7), api.propose(elsewhere, 7)]);
  assert.deepEqual(both.map((one) => one.status === 'rejected' && one.reason.code), ['invalid', 'invalid']);
});

test('what counts is the request as it went out, whatever happens to the command later', async () => {
  const { api, answer } = await opened(), command = { ...insert }, places = structuredClone(layout);
  answer(async (reply) => { Object.assign(command, elsewhere); places[0].x = 99; return bound(reply); });
  assert.deepEqual((await api.propose(command, 7, { layout: places })).targets.edges, ['line-3']);
  const changed = { ...insert };
  answer((reply) => { Object.assign(changed, elsewhere); return bound({ ...reply, body: { ...reply.body, command: elsewhere } }); });
  await assert.rejects(api.propose(changed, 7), refused);
});

for (const [name, end] of Object.entries<(api: ReturnType<typeof server>['api']) => Promise<unknown>>({
  interrupt: (api) => api.interrupt(), stop: (api) => api.stop(), 'a new session': (api) => api.start('SYN 보드/9'), 'another board': (api) => api.start('SYN-copy'),
})) for (const right of [true, false]) test('work that ends during the check counts for nothing: ' + name + (right ? '' : ', wrong answer'), async (t) => {
  const { api, answer, paths } = await opened(), check = slowCheck(t);
  if (!right) answer((reply) => ({ ...bound(reply), summary: '다른 요약' }));
  const asked = assert.rejects(api.propose(insert, 7), stale);
  await check.started;
  const ending = end(api);
  check.release();
  await Promise.all([asked, ending]);
  assert.equal(paths().includes('withdraw'), false);
});

test('a browser that cannot check shows nothing', async (t) => {
  const { api } = await opened();
  t.mock.method(crypto.subtle, 'digest', async () => { throw new Error('unavailable'); });
  await assert.rejects(api.propose(insert, 7), refused);
  t.mock.restoreAll();
  const known = Object.getOwnPropertyDescriptor(globalThis, 'crypto')!;
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: { randomUUID: () => 'r' } });
  try { await assert.rejects(api.propose(insert, 7), refused); }
  finally { Object.defineProperty(globalThis, 'crypto', known); }
});

test('a refusal of the server keeps its own reason', async () => {
  const api = createSubmarineApi({ actor: '합성', token: '' }, 'binding-refusal', async (url) => String(url).endsWith('/start')
    ? Response.json({ session_id: 's', epoch: 0, replaced: false }) : Response.json({ code: 'conflict', error: '끼울 선이 바뀌었습니다.' }, { status: 409 }));
  await api.start('f');
  await assert.rejects(api.propose(insert, 7), { code: 'conflict', message: '끼울 선이 바뀌었습니다.' });
});

for (const wrong of [true, false]) test(wrong ? 'the answer for another line never becomes a card, so no button can save it' : 'the right answer becomes the card and only the button saves it', async () => {
  const { api, answer, sent, paths } = server();
  if (wrong) answer(({ flow, body }) => { const other = { ...body, command: elsewhere }; return bound({ flow, body: other, proposal: worked(elsewhere, body.base_rev, 'p-other') }); });
  const board: SessionBoard = { id: 'SYN-LONG-09', rev: 7, ready: true, nodes: [['I', '습득물 접수'], ['P', '사진 등록'], ['M', '문의 대조']].map(([id, title]) => ({ id, title, kind: 'draft' })),
    edges: [{ id: 'line-2', source: 'I', target: 'P' }, { id: 'line-3', source: 'P', target: 'M' }] };
  const session = createSubmarineSession({
    api, board: () => board, refresh: async () => true, lock: { set: () => true, onStop: () => () => {} }, wait: () => Promise.resolve(),
    voice: () => ({ view: () => ({ phase: 'off', muted: false, speaking: false, level: 0, partial: '' }), subscribe: () => () => {}, check: async () => ({ ready: true }), start: async () => {}, mute() {}, cancel() {}, dispose() {} }),
  });
  const cards: string[] = [];
  session.subscribe(() => { const id = session.view().proposal?.id; if (id && cards.at(-1) !== id) cards.push(id); });
  const turn = async (ok: () => boolean) => { for (let i = 0; i < 200 && !ok(); i++) await new Promise((done) => setImmediate(done)); assert.ok(ok(), JSON.stringify(session.view())); };
  await session.start();
  session.send('사진 등록과 문의 대조 사이에 색상 설명 가림 넣어 줘');
  await turn(() => paths().includes('propose') && (wrong ? /확인하지 못/.test(session.view().say) : !!session.view().proposal));
  assert.deepEqual(sent.at(-1)!.body.command, insert);
  assert.deepEqual(cards, wrong ? [] : ['p1']);
  session.confirm(session.view().proposal ?? { id: 'p-other' } as never);
  await turn(() => wrong || paths().includes('confirm'));
  await new Promise((done) => setImmediate(done));
  assert.deepEqual(paths(), wrong ? ['start', 'propose'] : ['start', 'propose', 'confirm']);
});
