import assert from 'node:assert/strict';
import test from 'node:test';
import type { SubmarineDialogueRequest, SubmarineDialogueResult } from '@aflow/core';
import { createSubmarineApi } from './submarineApi.ts';
import { DIALOGUE_SCOPE } from './submarineLuna.ts';

const model = 'synthetic-model';
const said = { id: 'u2', rev: 3, allowed: true, state: 'open', text: '  납기를 당길 수 있나요?  ', nodes: ['cut'] } as const;
const request: SubmarineDialogueRequest = {
  rev: 3, v: 5, now: [{ ...said, nodes: ['cut'] }], opening: { id: 'u1', text: '출하일을 논의합시다.' },
  before: [{ id: 'a1', rev: 2, to: ['u1'], text: '출하일은 금요일입니다.', nodes: ['cut'] }],
  hidden: 0,
  notes: [{ id: 'n1', kind: 'goal', state: 'open', text: '출하일 검토', quote: '출하일을 논의합시다.',
    from: ['u1'], nodes: ['cut'], v: 4 }],
  pairs: [{ turn: 'u2', said: '납기', nodes: ['cut'], how: 'hover', sure: true }], focus: ['cut'], withheld: ['local-note'],
  events: [
    { kind: 'listed', id: 'e1', rev: 2, epoch: 0, focus: ['cut'], items: [{ number: 1, title: '검사 일정', target: { kind: 'node', id: 'cut' } }] },
    { kind: 'held', id: 'e2', rev: 3, epoch: 0, focus: ['cut'], proposal: 'proposal-1', summary: '검사 준비 카드' },
    { kind: 'saved', id: 'e3', rev: 2, epoch: 0, focus: ['cut'], receipt: 'receipt-1', created: ['cut'], touched: { nodes: ['cut'], edges: [] } },
    { kind: 'undone', id: 'e4', rev: 3, epoch: 0, focus: ['cut'], receipt: 'receipt-2', created: [], touched: { nodes: ['cut'], edges: [] } },
  ],
  pending: '검사 준비 카드', stopped: { words: true, card: false },
};
const answer: SubmarineDialogueResult = {
  model, rev: request.rev, v: request.v, to: [said.id], acts: [],
  say: [{ kind: 'opinion', text: '검사 날짜를 검토해 보세요.', nodes: ['cut'] }], facts: [], elapsedMs: 5,
};
const context = { rev: 3, text: '어떻게 할까요?', history: [], events: [], focus: [] };
const legacy = { kind: 'answer', text: '검사를 검토해 보세요.', focus: ['cut'], model, elapsedMs: 5 };
const signal = () => new AbortController().signal;
const consent = { code: 'consent' };
const stale = { code: 'stale_epoch' };

function server() {
  let offered: string | undefined = model, sessionNo = 0;
  let reply = () => Promise.resolve(Response.json(answer));
  let statusReply = (value: object) => Promise.resolve(Response.json(value));
  const sent: { path: string; body: unknown; signal?: AbortSignal | null }[] = [];
  const api = createSubmarineApi({ actor: '합성', token: '' }, 'mock-window', async (url, init) => {
    const path = String(url), body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    if (path.includes('?')) return statusReply({ available: true, luna: true, ...(offered && { dialogue: { model: offered } }) });
    if (path.endsWith('/start')) return Response.json({ session_id: 'session-' + ++sessionNo, epoch: 0, replaced: false });
    if (path.endsWith('/stop') || path.endsWith('/interrupt')) return Response.json({ saved: [] });
    sent.push({ path, body, signal: init?.signal });
    return path.endsWith('/dialogue') ? reply() : Response.json(legacy);
  });
  return { api, sent, offer: (value?: string) => { offered = value; }, reply: (send: typeof reply) => { reply = send; },
    statusReply: (send: typeof statusReply) => { statusReply = send; } };
}

async function agreed() {
  const mock = server(), { api } = mock;
  await api.start('board');
  const status = await api.status('board');
  api.allowContext(true, status.dialogue?.model);
  return mock;
}

function gate() {
  let release!: (response: Response) => void;
  const wait = new Promise<Response>((resolve) => { release = resolve; });
  return { wait, release };
}

test('dialogue is off by default and the advertised model needs explicit consent on this board', async () => {
  const { api, sent } = server();
  await api.start('board');
  await assert.rejects(api.dialogue(request, model, signal()), consent);
  assert.throws(() => api.allowContext(true, model), consent);
  await api.status('other-board');
  assert.throws(() => api.allowContext(true, model), consent);
  const status = await api.status('board');
  assert.deepEqual(status.dialogue, { model });
  assert.throws(() => api.allowContext(true, 'other-model'), consent);
  assert.equal(sent.length, 0);
});

test('scope 3 uses the approved model and sends only the exact approved request fields', async () => {
  const { api, sent } = await agreed();
  await assert.rejects(api.context(context, signal()), consent);
  await assert.rejects(api.dialogue(request, 'other-model', signal()), consent);
  const invalid = { ...request, partial: '보내지 않을 임시 자막' };
  await assert.rejects(api.dialogue(invalid, model, signal()), { code: 'invalid' });
  assert.equal(sent.length, 0);
  assert.deepEqual(await api.dialogue(request, model, signal()), answer);
  assert.deepEqual(sent.map(({ path, body }) => ({ path, body })), [{
    path: '/api/flows/board/submarine/dialogue',
    body: { session_id: 'session-1', epoch: 0, consent: 3, model, request },
  }]);
  const wire = (sent[0].body as { request: SubmarineDialogueRequest }).request;
  const [words, notes, targets, options, receipts] = DIALOGUE_SCOPE.items;
  const columns = {
    [words]: ['before', 'now', 'opening'],
    [notes]: ['notes'],
    [targets]: ['focus', 'pairs'],
    [options]: ['events', 'pending'],
    [receipts]: ['events'],
  };
  const metadata = ['hidden', 'rev', 'stopped', 'v', 'withheld'];
  assert.deepEqual(Object.keys(wire).sort(), [...new Set([...Object.values(columns).flat(), ...metadata])].sort());
  assert.deepEqual(wire.events.map(({ kind }) => kind), ['listed', 'held', 'saved', 'undone']);
  assert.equal(wire.now[0].text, said.text);
});

test('an older server has no dialogue offer and the single-argument consent still uses scope 2', async () => {
  const { api, offer, sent } = server();
  offer();
  await api.start('board');
  assert.equal((await api.status('board')).dialogue, undefined);
  await assert.rejects(api.context(context, signal()), consent);
  api.allowContext(true);
  assert.deepEqual(await api.context(context, signal()), legacy);
  assert.throws(() => api.allowContext(true, model), consent);
  assert.deepEqual(sent.map(({ path, body }) => ({ path, body })), [{
    path: '/api/flows/board/submarine/context',
    body: { session_id: 'session-1', epoch: 0, consent: 2, request: context },
  }]);
});

test('the effective model, board revision, dialogue revision and addressed words must match', async () => {
  const { api, reply } = await agreed();
  for (const changed of [{ model: 'other' }, { rev: 4 }, { v: 6 }, { to: ['u3'] }, { to: ['u2', 'u3'] }, { facts: 'invalid' }]) {
    reply(async () => Response.json({ ...answer, ...changed }));
    await assert.rejects(api.dialogue(request, model, signal()), { code: 'model' });
  }
  reply(async () => Response.json({ ...answer, moved: true }));
  assert.equal((await api.dialogue(request, model, signal())).moved, true);
});

test('an already aborted request cannot reach even a transport that ignores abort signals', async () => {
  const { api, sent } = await agreed();
  await assert.rejects(api.dialogue(request, model, AbortSignal.abort()), stale);
  assert.equal(sent.length, 0);
});

test('abort, interrupt and a newer request each invalidate a late response', async () => {
  const { api, reply, sent } = await agreed();
  for (const drop of ['abort', 'interrupt', 'newer']) {
    const delayed = gate(), caller = new AbortController();
    reply(() => delayed.wait);
    const older = api.dialogue(request, model, caller.signal);
    const rejected = assert.rejects(older, stale);
    const original = sent.at(-1);
    if (drop === 'abort') caller.abort();
    if (drop === 'interrupt') await api.interrupt();
    if (drop === 'newer') {
      reply(async () => Response.json(answer));
      assert.deepEqual(await api.dialogue(request, model, signal()), answer);
    }
    assert.equal(original?.signal?.aborted, true, drop);
    delayed.release(Response.json(answer));
    await rejected;
  }
});

test('revocation drops in-flight answers and a new session requires fresh consent', async () => {
  const { api, reply, sent } = await agreed();
  const delayed = gate();
  reply(() => delayed.wait);
  const pending = assert.rejects(api.dialogue(request, model, signal()), stale);
  api.allowContext(false);
  assert.equal(sent[0].signal?.aborted, true);
  await assert.rejects(api.dialogue(request, model, signal()), consent);
  await api.stop();
  await api.start('board');
  await assert.rejects(api.dialogue(request, model, signal()), consent);
  await assert.rejects(api.context(context, signal()), consent);
  delayed.release(Response.json(answer));
  await pending;
  assert.equal(sent.length, 1);
});

test('an updated offer revokes the previous model even if the old offer returns', async () => {
  const { api, reply, offer, sent } = await agreed();
  const delayed = gate();
  reply(() => delayed.wait);
  const pending = assert.rejects(api.dialogue(request, model, signal()), stale);
  offer('new-model');
  await api.status('board');
  assert.equal(sent[0].signal?.aborted, true);
  await assert.rejects(api.dialogue(request, model, signal()), consent);
  assert.throws(() => api.allowContext(true, 'new-model'), consent);
  offer(model);
  await api.status('board');
  await assert.rejects(api.dialogue(request, model, signal()), consent);
  delayed.release(Response.json(answer));
  await pending;
  assert.equal(sent.length, 1);
});

test('a slow status reply cannot resurrect an obsolete offer', async () => {
  const { api, offer, statusReply, sent } = await agreed();
  const delayed = gate();
  let arrived!: () => void;
  const started = new Promise<void>((resolve) => { arrived = resolve; });
  statusReply(() => { arrived(); return delayed.wait; });
  const outdated = api.status('board');
  await started;
  statusReply(async (value) => Response.json(value));
  offer('new-model');
  await api.status('board');
  delayed.release(Response.json({ available: true, luna: true, dialogue: { model } }));
  assert.equal((await outdated).dialogue?.model, 'new-model');
  await assert.rejects(api.dialogue(request, model, signal()), consent);
  assert.equal(sent.length, 0);
});

test('a server-side consent refusal never retries on the legacy endpoint or silently reenables consent', async () => {
  const { api, reply, sent } = await agreed();
  reply(async () => Response.json({ code: 'consent' }, { status: 403 }));
  await assert.rejects(api.dialogue(request, model, signal()), consent);
  await assert.rejects(api.dialogue(request, model, signal()), consent);
  await assert.rejects(api.context(context, signal()), consent);
  assert.throws(() => api.allowContext(true, model), consent);
  assert.equal(sent.length, 1);
  assert.match(sent[0].path, /\/dialogue$/);
});

test('a stale HTTP refusal from a superseded request cannot clear the current session', async () => {
  const { api, reply } = await agreed();
  const delayed = gate();
  reply(() => delayed.wait);
  const earlier = assert.rejects(api.dialogue(request, model, signal()), stale);
  reply(async () => Response.json(answer));
  assert.deepEqual(await api.dialogue(request, model, signal()), answer);
  delayed.release(Response.json({ code: 'stale_session' }, { status: 409 }));
  await earlier;
  assert.equal(api.session?.session_id, 'session-1');
  assert.deepEqual(await api.dialogue(request, model, signal()), answer);
});
