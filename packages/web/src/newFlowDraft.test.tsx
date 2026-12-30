import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test, type TestContext } from 'node:test';
import { act, Children, createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { appLocales, applyOps, templateDoc, templates, tr, type Op } from '@aflow/core';
import { newFlowInput } from './newFlowInput.ts';
import { getAppLocale, setAppLocale, ui } from './i18n.ts';
import type { Api } from './api.ts';
import type * as Submarine from './useSubmarine.ts';
import { editRecovery, optimisticDocument, rejectPending } from './realtime.ts';

const hooks = registerHooks({ load(url, context, next) {
  return url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, context);
} });
const [handoff, { RunGoal }] = await Promise.all([
  import('./UnfoldStart.tsx'), import('./RunGoal.tsx'),
]).finally(() => hooks.deregister());
const { holdText, heldText, dropText } = handoff;

function install(t: TestContext, key: string, value: unknown) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { configurable: true, value });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, key, previous);
    else Reflect.deleteProperty(globalThis, key);
  });
}

function quotaStorage(t: TestContext) {
  const entries = new Map<string, string>();
  const quota = { maxUnits: Infinity, maxTotalUnits: Infinity };
  install(t, 'sessionStorage', {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, text: string) => {
      const used = [...entries].reduce((size, [name, value]) => name === key ? size : size + name.length + value.length, 0);
      if (text.length > quota.maxUnits || used + key.length + text.length > quota.maxTotalUnits) {
        throw new DOMException('Storage is full.', 'QuotaExceededError');
      }
      entries.set(key, text);
    },
    removeItem: (key: string) => entries.delete(key),
  });
  return { quota, entries };
}

function testRoot(t: TestContext) {
  const doc = Object.assign(new EventTarget(), { nodeType: 9, hidden: false, activeElement: null });
  const host = Object.assign(new EventTarget(), { document: doc, HTMLIFrameElement: class {} });
  const element = Object.assign(new EventTarget(), {
    nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, textContent: '',
  });
  const globals = { window: host, document: doc, IS_REACT_ACT_ENVIRONMENT: true };
  const previous = Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, value });
  const root = createRoot(element as unknown as HTMLElement);
  t.after(async () => {
    try { await act(() => root.unmount()); }
    finally {
      for (const [key, value] of previous) {
        if (value) Object.defineProperty(globalThis, key, value);
        else Reflect.deleteProperty(globalThis, key);
      }
    }
  });
  return (ui: ReactNode) => act(async () => { root.render(ui); });
}

const template = templates[0];
const original = '旅'.repeat(159) + '🗼Paris';

test('a failed session write leaves the full prompt recoverable for an already created board', async t => {
  const { quota } = quotaStorage(t);
  const board = { id: 'board-created-before-storage-filled' };
  let requests = 0;
  try {
    assert.equal(await handoff.createWithPrompt(original, async () => {
      requests++;
      quota.maxUnits = 0;
      return board;
    }), board);
    assert.equal(requests, 1);
    assert.equal(heldText(board.id), original);
  } finally { dropText(board.id); }
});

test('a full session blocks creation and the same prompt can be retried once', async t => {
  const { quota, entries } = quotaStorage(t);
  const previous = getAppLocale();
  t.after(() => setAppLocale(previous));
  setAppLocale('en');
  const createWithPrompt = handoff.createWithPrompt;
  const input = newFlowInput(original, template);
  const created = { id: 'board-after-retry' };
  let requests = 0;
  const create = async () => { requests++; return created; };

  quota.maxUnits = original.length - 1;
  await assert.rejects(() => createWithPrompt(input.prompt, create), /Couldn’t save the draft in this tab/);
  assert.equal(requests, 0);
  assert.equal(entries.size, 0);

  quota.maxUnits = original.length;
  assert.equal(await createWithPrompt(input.prompt, create), created);
  assert.equal(requests, 1);
  assert.equal(heldText(created.id), original);
  assert.deepEqual([...entries.values()], [original]);
});

test('a rejected create leaves no temporary prompt in session storage', async t => {
  const { entries } = quotaStorage(t);
  const unavailable = new Error('Server unavailable');
  await assert.rejects(() => handoff.createWithPrompt(original, async () => { throw unavailable; }), unavailable);
  assert.equal(entries.size, 0);
});

test('a new board without a title leaves the request empty in every app language, and a written title is offered as the request', t => {
  quotaStorage(t);
  const offered = (title: string) => {
    const doc = applyOps({ flow: { id: 'fresh-' + title, title, layout: 'LR', mode: 'concept', rev: 1, created_at: '', updated_at: '' }, nodes: [], edges: [] },
      [{ op: 'node.add', node: { id: 'root', kind: 'draft', title } }]);
    return renderToStaticMarkup(createElement(RunGoal, {
      api: {} as Api, doc, view: doc, edit: () => assert.fail('Opening a board is not an edit.'),
      unscope() {}, ready: false, needsInput: false, busy: false, run() {},
    })).match(/<textarea[^>]*>([^]*?)<\/textarea>/)?.[1];
  };
  for (const locale of appLocales) assert.equal(offered(tr(locale, '새 보드')), '', locale);
  assert.equal(offered('가을 신제품'), '가을 신제품');
});

test('a wired template offers to unfold a local one-line prompt of 161–499 code units', t => {
  quotaStorage(t);
  const previous = getAppLocale();
  t.after(() => setAppLocale(previous));
  setAppLocale('en');
  for (const text of ['旅'.repeat(161), original, '旅'.repeat(499)]) {
    const input = newFlowInput(text, template);
    const doc = templateDoc(template, { id: 'wired-template', title: input.title }, 'en');
    assert.ok(doc.edges.length > 0);
    holdText(doc.flow.id, input.prompt!);
    const markup = renderToStaticMarkup(createElement(RunGoal, {
      api: {} as Api, doc, view: doc, edit: () => assert.fail('The prompt was sent as an edit.'),
      unscope() {}, ready: false, needsInput: false, busy: false, run() {},
      unfolder: { begin() {}, stop() {}, dismiss() {} },
    }));
    assert.match(markup, /Map as a structure/);
    assert.ok(markup.includes(text));
  }
});


test('the first 166-unit draft opens at quota with a stable window ID distinct from another tab', async t => {
  const [{ useSubmarine }, { useSubmarine: useOtherTab }] = await Promise.all([
    import('./useSubmarine.ts'),
    import(new URL('./useSubmarine.ts?quota-tab', import.meta.url).href) as Promise<typeof Submarine>,
  ]);
  const { quota, entries } = quotaStorage(t);
  quota.maxTotalUnits = 203;
  assert.equal(original.length, 166);
  const board = await handoff.createWithPrompt(original, async () => ({ id: 'first' }));
  assert.equal(heldText(board.id), original);

  const windowIds: (string | null)[] = [];
  const send: typeof fetch = async url => {
    windowIds.push(new URL(String(url), 'http://fixture.invalid').searchParams.get('window_id'));
    return Response.json({ enabled: true, available: true });
  };
  function Probe({ flowId, useWindow }: { flowId: string; useWindow: typeof useSubmarine }) {
    useWindow({ flowId, identity: { actor: 'fixture', token: '' }, enabled: true, online: true, refresh: async () => true, send });
    return null;
  }
  const show = testRoot(t);
  await show(createElement(Probe, { key: 'first', flowId: board.id, useWindow: useSubmarine }));
  await show(createElement(Probe, { key: 'second', flowId: 'second', useWindow: useSubmarine }));
  await show(createElement(Probe, { key: 'other-tab', flowId: board.id, useWindow: useOtherTab }));
  assert.equal(windowIds.length, 3);
  assert.match(windowIds[0]!, /^[a-f0-9-]{36}$/);
  assert.equal(windowIds[0], windowIds[1]);
  assert.match(windowIds[2]!, /^[a-f0-9-]{36}$/);
  assert.notEqual(windowIds[0], windowIds[2]);
  assert.equal(entries.has('anthill.window'), false);
});

type GoalElement = ReactElement<{
  children?: ReactNode;
  text?: string;
  value?: string;
  onChange?: (event: { target: { value: string } }) => void;
  onBlur?: () => void;
  onClick?: () => void;
  ref?: { current: HTMLElement | null };
}>;

function goalElement(node: ReactNode, type: GoalElement['type'], label?: string): GoalElement | undefined {
  if (!isValidElement<GoalElement['props']>(node)) return;
  const children = Children.toArray(node.props.children);
  if (node.type === type && (label === undefined || children.includes(label))) return node;
  return children.map(child => goalElement(child, type, label)).find(Boolean);
}

for (const accepted of [false, true]) {
  test('an edited template prompt still unfolds after ' + (accepted ? 'saving' : 'a rejected save'), async t => {
    const { quota } = quotaStorage(t);
    const show = testRoot(t);
    const id = 'edited-template-' + accepted;
    const changed = '道' + original.slice(1);
    const saved: unknown[] = [];
    let doc = templateDoc(template, { id, title: newFlowInput(original, template).title });
    holdText(id, original);
    const api = { getSettings: async () => ({}) } as Api;
    let tree: ReactNode;
    function Probe() {
      tree = RunGoal({
        api, doc, view: doc, edit: ops => { saved.push(ops); return accepted; },
        unscope() {}, ready: false, needsInput: false, busy: false, run() {},
        unfolder: { begin() {}, stop() {}, dismiss() {} },
      });
      return null;
    }
    await show(createElement(Probe));
    await act(() => goalElement(tree, 'textarea')!.props.onChange!({ target: { value: changed } }));
    if (!accepted) quota.maxUnits = 0;
    await act(() => goalElement(tree, 'textarea')!.props.onBlur!());
    assert.deepEqual(saved, [[{ op: 'flow.update', set: { goal: changed } }]]);
    assert.equal(heldText(id), changed);
    if (accepted) doc = { ...doc, flow: { ...doc.flow, goal: changed } };
    await show(createElement(Probe, { key: 'reopen' }));
    assert.equal(heldText(id), accepted ? undefined : changed);
    assert.equal(handoff.heldOnlyInMemory(id), !accepted);
    assert.equal(goalElement(tree, 'textarea')?.props.value, changed);
    assert.equal(goalElement(tree, handoff.UnfoldStart)?.props.text, changed);
  });
}

for (const polished of ['Préparer le voyage en famille.', '道' + original.slice(1)]) {
  test('a saved AI refinement survives reopening and Undo restores the original (' + polished.length + ' units)', async t => {
    quotaStorage(t);
    const show = testRoot(t);
    const id = 'polished-template-' + polished.length;
    let doc = templateDoc(template, { id, title: newFlowInput(original, template).title });
    holdText(id, original);
    let confirmedGoal: string | null = null;
    let polishInput: string | undefined;
    const api = {
      getSettings: async () => ({}),
      polishGoal: async (flow: string, text: string) => {
        assert.equal(flow, id);
        polishInput = text;
        return { goal: polished, asks: [] };
      },
    } as unknown as Api;
    let tree: ReactNode;
    function Probe() {
      tree = RunGoal({
        api, doc, view: doc, confirmedGoal, edit: ops => {
          const [op] = ops;
          assert.equal(op.op, 'flow.update');
          const goal = op.set.goal;
          assert.ok(typeof goal === 'string');
          doc = { ...doc, flow: { ...doc.flow, goal } };
          return true;
        },
        unscope() {}, ready: false, needsInput: false, busy: false, run() {},
        unfolder: { begin() {}, stop() {}, dismiss() {} },
      });
      return null;
    }

    await show(createElement(Probe));
    await act(async () => { goalElement(tree, 'button', ui('AI 다듬기'))!.props.onClick!(); });
    assert.equal(polishInput, original);
    assert.equal(doc.flow.goal, polished);
    assert.equal(goalElement(tree, 'textarea')?.props.value, polished);

    assert.equal(heldText(id), polished);
    confirmedGoal = polished;
    await show(createElement(Probe, { key: 'reopen' }));
    assert.equal(heldText(id), undefined);
    assert.equal(goalElement(tree, 'textarea')?.props.value, polished);
    if (polished.length > 160) assert.equal(goalElement(tree, handoff.UnfoldStart)?.props.text, polished);

    await act(async () => { goalElement(tree, 'button', ui('되돌리기'))!.props.onClick!(); });
    assert.equal(doc.flow.goal, original);
    assert.equal(goalElement(tree, 'textarea')?.props.value, original);
  });
}

test('a saved template draft yields to a newer remote goal before and after reopening', async t => {
  quotaStorage(t);
  const show = testRoot(t);
  const id = 'template-remote-goal';
  const first = '旅'.repeat(161);
  const local = '道' + first.slice(1);
  const remote = '舟' + first.slice(1);
  let confirmedGoal = 'Objectif précédent';
  let doc = templateDoc(template, { id, title: newFlowInput(first, template).title, goal: confirmedGoal });
  holdText(id, first);
  const api = { getSettings: async () => ({}) } as Api;
  let submitted: string | undefined;
  let tree: ReactNode;
  function Probe() {
    tree = RunGoal({
      api, doc, view: doc, confirmedGoal, edit: ([op]) => {
        assert.equal(op.op, 'flow.update');
        const goal = op.set.goal;
        assert.ok(typeof goal === 'string');
        submitted = goal;
        return true;
      },
      unscope() {}, ready: false, needsInput: false, busy: false, run() {},
      unfolder: { begin() {}, stop() {}, dismiss() {} },
    });
    return null;
  }
  await show(createElement(Probe));
  await act(() => goalElement(tree, 'textarea')!.props.onChange!({ target: { value: local } }));
  await act(() => goalElement(tree, 'textarea')!.props.onBlur!());
  assert.equal(submitted, local);

  doc = { ...doc, flow: { ...doc.flow, goal: local } };
  await show(createElement(Probe));
  assert.equal(heldText(id), local);
  confirmedGoal = local;
  await show(createElement(Probe));
  assert.equal(heldText(id), undefined);
  assert.equal(goalElement(tree, handoff.UnfoldStart)?.props.text, local);

  confirmedGoal = remote;
  doc = { ...doc, flow: { ...doc.flow, goal: remote } };
  await show(createElement(Probe));
  assert.equal(goalElement(tree, 'textarea')?.props.value, remote);
  await show(createElement(Probe, { key: 'reopen' }));
  assert.equal(goalElement(tree, 'textarea')?.props.value, remote);
  assert.equal(goalElement(tree, handoff.UnfoldStart)?.props.text, remote);
  assert.equal(heldText(id), undefined);
});

for (const stored of [false, true]) {
  test('switching accounts isolates ' + (stored ? 'a held prompt' : 'an unsent goal edit') + ' on the same board', async t => {
    quotaStorage(t);
    const show = testRoot(t);
    const id = 'account-shared-board-' + stored;
    const accountA = 'fixture-account-a';
    const accountB = 'fixture-account-b';
    const saved = 'Objectif partagé';
    const doc = templateDoc(template, { id, title: 'Shared template', goal: saved });
    if (stored) await handoff.createWithPrompt(original, async () => doc.flow, accountA);
    const api = { getSettings: async () => ({}) } as Api;
    let tree: ReactNode;
    function Probe() {
      tree = RunGoal({
        api, doc, view: doc, edit: () => assert.fail('The account switch must not send a draft.'),
        unscope() {}, ready: false, needsInput: false, busy: false, run() {},
      });
      return null;
    }
    const openAs = (account: string) => show(createElement(handoff.PromptScope.Provider,
      { value: account, key: account }, createElement(Probe)));

    await openAs(accountA);
    if (stored) assert.equal(goalElement(tree, 'textarea')?.props.value, original);
    const edited = '道' + original.slice(1);
    await act(() => goalElement(tree, 'textarea')!.props.onChange!({ target: { value: edited } }));
    await openAs(accountB);
    assert.equal(goalElement(tree, 'textarea')?.props.value, saved);
    await openAs(accountA);
    assert.equal(goalElement(tree, 'textarea')?.props.value, edited);
  });
}


test('an optimistic goal rejected on reconnect leaves the edited draft recoverable', async t => {
  quotaStorage(t);
  const show = testRoot(t);
  const id = 'rejected-optimistic-goal';
  const base = templateDoc(template, { id, title: 'Template' });
  const first = '旅'.repeat(161);
  const edited = '道' + first.slice(1);
  holdText(id, first);
  let pending: { seq: number; ops: Op[] }[] = [];
  const api = { getSettings: async () => ({}) } as Api;
  let tree: ReactNode;
  function Probe() {
    const doc = optimisticDocument(base, pending);
    tree = RunGoal({
      api, doc, view: doc, confirmedGoal: null, edit: ops => {
        pending = [{ seq: 1, ops }];
        return true;
      },
      unscope() {}, ready: false, needsInput: false, busy: false, run() {},
      unfolder: { begin() {}, stop() {}, dismiss() {} },
    });
    return null;
  }
  await show(createElement(Probe));
  await act(() => goalElement(tree, 'textarea')!.props.onChange!({ target: { value: edited } }));
  await act(() => goalElement(tree, 'textarea')!.props.onBlur!());
  const optimistic = optimisticDocument(base, pending);
  assert.equal(optimistic.flow.goal, edited);
  await show(createElement(Probe));
  assert.deepEqual(editRecovery(base, pending[0].ops, false).drafts, []);
  pending = rejectPending(pending, 1, false);
  await show(createElement(Probe, { key: 'reconnected' }));
  assert.equal(heldText(id), edited);
  assert.equal(goalElement(tree, 'textarea')?.props.value, edited);
  assert.equal(goalElement(tree, handoff.UnfoldStart)?.props.text, edited);
});

test('an explicit board paste replaces the current edit whether the run panel is open or closed', async t => {
  quotaStorage(t);
  const show = testRoot(t);
  const id = 'explicit-paste-after-edit';
  const doc = templateDoc(template, { id, title: 'Template' });
  const api = { getSettings: async () => ({}) } as Api;
  holdText(id, original);
  let tree: ReactNode;
  function Probe() {
    tree = RunGoal({
      api, doc, view: doc, confirmedGoal: null,
      edit: () => assert.fail('Pasting a prompt must not send an edit.'),
      unscope() {}, ready: false, needsInput: false, busy: false, run() {},
    });
    return null;
  }

  await show(createElement(Probe));
  await show(createElement(Probe, { key: 'reopen' }));
  goalElement(tree, 'section')!.props.ref!.current = { closest: () => null } as unknown as HTMLElement;
  const local = '道' + original.slice(1);
  await act(() => goalElement(tree, 'textarea')!.props.onChange!({ target: { value: local } }));
  await act(() => { holdText(id, original); window.dispatchEvent(new Event('anthill-long')); });
  assert.equal(goalElement(tree, 'textarea')?.props.value, original);

  await act(() => goalElement(tree, 'textarea')!.props.onChange!({ target: { value: local } }));
  await show(null);
  const pasted = '舟' + original.slice(1);
  holdText(id, pasted);
  window.dispatchEvent(new Event('anthill-long'));
  await show(createElement(Probe));
  assert.equal(goalElement(tree, 'textarea')?.props.value, pasted);
});

test('text pasted before the update is still there, once, for whoever opens the board first', t => {
  quotaStorage(t);
  const board = 'board-from-1.7.0', mine = JSON.stringify([JSON.stringify(['a@example.com']), board]), theirs = JSON.stringify([JSON.stringify(['b@example.com']), board]);
  sessionStorage.setItem('anthill.long.' + board, original);
  assert.equal(heldText(mine), original);
  assert.equal(heldText(mine), original);
  assert.equal(heldText(theirs), undefined);
  assert.equal(heldText(board), undefined);
  // What was written since stands.
  sessionStorage.setItem('anthill.long.' + board, 'older');
  holdText(mine, 'newer');
  assert.equal(heldText(mine), 'newer');
  dropText(mine);
  assert.equal(heldText(mine), undefined);
});

test('an invited person keeps unsent text through a reload of the tab', t => {
  quotaStorage(t);
  const first = handoff.guestScope();
  assert.match(first, /^guest/);
  assert.equal(handoff.guestScope(), first);
});
