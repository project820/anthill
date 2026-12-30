import assert from 'node:assert/strict';
import test from 'node:test';
import type { Identity } from './api.ts';

test('reconnecting after a failed offer lookup restores the Submarine entry point', async (t) => {
  let statusRequests = 0;
  const page = Object.assign(new EventTarget(), { nodeType: 9, hidden: false, activeElement: null });
  const host = Object.assign(new EventTarget(), { document: page, HTMLIFrameElement: class {} });
  const element = Object.assign(new EventTarget(), {
    nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: page, textContent: '',
  });
  const fakeGlobals = {
    window: host, document: page, IS_REACT_ACT_ENVIRONMENT: true,
    sessionStorage: { getItem: () => 'fixture-window' },
    fetch: async (url: string) => {
      assert.match(url, /\/api\/flows\/fixture\/submarine\?/);
      if (++statusRequests === 1) throw new Error('offline fixture');
      return Response.json({ enabled: true, available: true, talk: { model: 'fixture', name: 'Fixture', vendor: 'Fixture' } });
    },
  };
  for (const [key, value] of Object.entries(fakeGlobals)) {
    const before = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
    t.after(() => { if (before) Object.defineProperty(globalThis, key, before); else Reflect.deleteProperty(globalThis, key); });
  }
  const { act, createElement } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { useSubmarine } = await import('./useSubmarine.ts');
  const identity: Identity = { actor: 'fixture', token: '' };
  let result: ReturnType<typeof useSubmarine>;
  function Board({ online }: { online: boolean }) {
    result = useSubmarine({ flowId: 'fixture', identity, enabled: true, online, refresh: async () => true });
    return null;
  }
  const root = createRoot(element as unknown as HTMLElement);
  const show = (online: boolean) => act(async () => { root.render(createElement(Board, { online })); });
  try {
    await show(true);
    assert.equal(statusRequests, 1);
    assert.equal(result!.offer, undefined);
    await show(false);
    assert.equal(statusRequests, 1);
    await show(true);
    assert.equal(statusRequests, 2);
    assert.deepEqual(result!.offer, { reason: undefined });
    await show(false);
    await show(true);
    assert.equal(statusRequests, 2);
  } finally {
    await act(async () => { root.unmount(); });
  }
});
