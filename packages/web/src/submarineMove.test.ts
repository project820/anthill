import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import type { FlowDoc } from '@aflow/core';
import type { Identity } from './api.ts';

/* The hook as React really runs it, in the order a board is left and the next one is shown. The page is only as much of
 * a page as an app without elements needs, and the server is a stand-in. */
const MODEL = 'synthetic-dialogue', MOVED = '다른 보드로 이동해 대화를 닫았습니다.';
const sent: { path: string; body: string }[] = [];
const reply = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
const page = Object.assign(new EventTarget(), { nodeType: 9, hidden: false, activeElement: null });
const box = Object.assign(new EventTarget(), { nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: page, textContent: '' });
const store = new Map<string, string>();
const host = Object.assign(new EventTarget(), { document: page, HTMLIFrameElement: class {} });
const stand: Record<string, unknown> = {
  window: host, document: page, IS_REACT_ACT_ENVIRONMENT: true,
  sessionStorage: { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); } },
  fetch: async (url: string, init?: RequestInit) => {
    const path = String(url);
    sent.push({ path, body: String(init?.body ?? '') });
    if (path.includes('/voice')) return reply({ error: '합성 시험에는 마이크가 없습니다.' }, 409);
    if (path.includes('/start')) return reply({ session_id: 'session-of-' + path.split('/')[3], epoch: 1, replaced: false });
    if (path.includes('/submarine?')) return reply({ available: true, active: { here: true }, luna: true, dialogue: { model: MODEL } });
    return reply({});
  },
};
const before = Object.keys(stand).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
for (const [key, value] of Object.entries(stand)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
after(() => { for (const [key, was] of before) { if (was) Object.defineProperty(globalThis, key, was); else Reflect.deleteProperty(globalThis, key); } });

const { act, createElement, StrictMode } = await import('react');
const { createRoot } = await import('react-dom/client');
const { useSubmarine } = await import('./useSubmarine.ts');

type Used = ReturnType<typeof useSubmarine>;
const doc = (id: string) => ({ flow: { id, title: '', layout: 'LR', mode: 'concept', arrange: 'free', rev: 3 }, nodes: [], edges: [] }) as unknown as FlowDoc;
const me: Identity = { actor: 'synthetic', token: '' } as Identity;

function app(strict = false) {
  let used: Used | undefined;
  const says: string[] = [];
  function Workspace({ flowId, identity }: { flowId: string; identity: Identity }) {
    const mine = used = useSubmarine({ flowId, identity, enabled: true, online: true, refresh: async () => true });
    mine.board.current = () => ({ id: flowId, rev: 3, ready: true, nodes: [{ id: 'memo', title: '작업 메모', kind: 'note', body: '비공개 합성 본문' }], shown: doc(flowId), stored: doc(flowId) });
    if (mine.view.say && says.at(-1) !== mine.view.say) says.push(mine.view.say);
    return null;
  }
  const root = createRoot(box as unknown as HTMLElement);
  const show = async (flowId: string | null, { identity = me, mount = '' } = {}) => {
    used = undefined; says.length = 0;
    const screen = flowId && createElement(Workspace, { key: flowId + mount, flowId, identity });
    await act(async () => { root.render(strict ? createElement(StrictMode, null, screen) : screen); });
  };
  const now = () => used!;
  const start = async () => { await act(async () => { await now().session.start(); }); assert.equal(now().view.on, true); };
  const talk = async () => {
    await start();
    await act(async () => { now().session.luna(true, MODEL); });
    assert.equal(now().view.luna?.on, true);
  };
  return { show, now, start, talk, says, end: () => act(async () => { root.unmount(); }) };
}

for (const strict of [false, true]) {
  test('leaving a board with an open talk is told on the next board, once' + (strict ? ', also in StrictMode' : ''), async () => {
    const t = app(strict);
    await t.show('first');
    await t.talk();
    await t.show('second');
    assert.equal(t.now().view.say, MOVED);
    assert.equal(t.now().view.tone, 'plain');
    assert.ok(t.now().offer, 'the bar is drawn from the offer and what it says');
    assert.deepEqual(t.says, [MOVED]);
    await act(async () => { t.now().session.leave(); });
    assert.equal(t.now().view.say, '', 'closing the notice closes it for good');
    await t.show('third');
    assert.deepEqual(t.says, []);
    await t.end();
  });
}

test('nothing but the notice goes to the next board: no session, consent, microphone, words, memo or card', async () => {
  const t = app();
  await t.show('first');
  await t.talk();
  await act(async () => { t.now().session.select('memo'); t.now().session.send('비공개 합성 발화는 어떨까?'); });
  assert.match(JSON.stringify(t.now().view), /비공개 합성 발화/);
  sent.length = 0;
  await t.show('second');
  const { view } = t.now();
  assert.deepEqual([view.on, view.starting, view.mic, view.phase, view.queued, view.canUndo], [false, false, 'off', 'idle', 0, false]);
  assert.deepEqual([view.luna, view.dialogue, view.proposal, view.shown, view.points], [undefined, undefined, undefined, undefined, []]);
  assert.doesNotMatch(JSON.stringify(view), /비공개/);
  assert.deepEqual(sent.filter(({ path }) => path.includes('/second/')).map(({ path }) => path.split('?')[0]), ['/api/flows/second/submarine']);
  assert.doesNotMatch(JSON.stringify(sent.filter(({ path }) => path.includes('/second/'))), /비공개|session-of-first/);
  assert.ok(sent.some(({ path }) => path === '/api/flows/first/submarine/stop'), 'the talk that was left is still ended on the server');
  await t.start();
  assert.equal(t.now().view.luna?.on, false, 'the new board asks for its own consent');
  assert.doesNotMatch(t.now().view.say, /다른 보드로/);
  await t.end();
});

test('leaving a board without an open talk says nothing', async () => {
  for (const state of ['off', 'on', 'revoked'] as const) {
    const t = app();
    await t.show('first');
    if (state === 'on') await t.start();
    if (state === 'revoked') { await t.talk(); await act(async () => { t.now().session.luna(false); }); assert.equal(t.now().view.luna?.on, false); }
    await t.show('second');
    assert.deepEqual(t.says, [], state);
    await t.end();
  }
});

test('the same board mounted anew, or used under another name, says nothing', async () => {
  for (const again of [{ mount: ' again' }, { identity: { ...me, actor: 'another' } }]) {
    const t = app();
    await t.show('first');
    await t.talk();
    await t.show('first', again);
    assert.equal(t.now().view.on, false);
    assert.deepEqual(t.says, []);
    await t.show('second');
    assert.deepEqual(t.says, [], 'nor does it on the board after that');
    await t.end();
  }
});

test('a notice that no board took at once is dropped, and nothing is stored for after a reload', async () => {
  const t = app();
  await t.show('first');
  await t.talk();
  await t.show(null);
  await t.show('second');
  assert.deepEqual(t.says, []);
  assert.deepEqual([...store.keys()], ['anthill.window']);
  await t.end();
});
