/// <reference types="node" />
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { catalogChanged, makeApi, SESSION_KEY } from './api.ts';

const effects: (() => () => void)[] = [];
const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === 'react' && context.parentURL?.endsWith('/harness.tsx')) {
      return { url: 'test:harness-effects', shortCircuit: true };
    }
    return next(name, context);
  },
  load(url, context, next) {
    if (url !== 'test:harness-effects') return next(url, context);
    return { format: 'module', shortCircuit: true, source: `
      export * from ${JSON.stringify(import.meta.resolve('react'))};
      export function useEffect(effect) { globalThis.harnessEffects.push(effect); }
    ` };
  },
});
const { useCatalog, SkillPicker } = await import('./harness.tsx').finally(() => hooks.deregister());

test('모델 목록은 로그인한 계정으로 요청한다', async (t) => {
  const calls: { path: string; token: string | null }[] = [];
  const install = (key: string, value: unknown) => {
    const before = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (before) Object.defineProperty(globalThis, key, before);
      else Reflect.deleteProperty(globalThis, key);
    });
  };
  install('harnessEffects', effects);
  install('window', { location: { href: 'http://localhost/' }, setTimeout() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent() {} });
  install('sessionStorage', { getItem: () => null });
  install('localStorage', { getItem: (key: string) => key === SESSION_KEY ? 'owner-fixture' : null });
  t.mock.method(globalThis, 'fetch', async (path: string, init?: RequestInit) => {
    const token = new Headers(init?.headers).get('x-human-token');
    calls.push({ path, token });
    if (token !== 'owner-fixture') return Response.json({ error: 'forbidden' }, { status: 403 });
    return Response.json(path.endsWith('/skills') ? { skills: [] } : { harnesses: {}, efforts: [] });
  });

  async function load(content: ReturnType<typeof createElement>) {
    renderToStaticMarkup(content);
    const cleanup = effects.splice(0).map((effect) => effect());
    await new Promise((resolve) => setImmediate(resolve));
    cleanup.forEach((stop) => stop());
  }

  const picker = (api?: ReturnType<typeof makeApi>) => createElement(() => { useCatalog(api); return null; });
  await load(picker(makeApi({ actor: 'local', token: '' })));
  const owner = makeApi({ actor: 'owner', token: 'owner-fixture' });
  await load(picker(owner));
  await load(picker(owner));
  await load(picker());
  await load(picker());
  await load(createElement(SkillPicker, { value: [], save() {} }));
  assert.deepEqual(calls, [
    { path: '/api/models', token: null },
    { path: '/api/models', token: 'owner-fixture' },
    { path: '/api/models', token: 'owner-fixture' },
    { path: '/api/skills', token: 'owner-fixture' },
  ]);
  // Another way to the models was chosen: the list that was kept says nothing about it.
  calls.length = 0;
  await load(picker(owner));
  assert.equal(calls.length, 0);
  catalogChanged();
  await load(picker(owner));
  assert.deepEqual(calls, [{ path: '/api/models', token: 'owner-fixture' }]);
});
