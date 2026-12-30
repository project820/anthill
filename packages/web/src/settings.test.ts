/// <reference types="node" />
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { act, Children, createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { makeApi, type Api } from './api.ts';
import { getAppLocale, getSpeechChoice, getSpeechLocale, setAppLocale, setSpeechLocale } from './i18n.ts';
import { placePanel } from './popover.ts';

const styles = new Set<string>();
const hooks = registerHooks({ load(url, context, next) {
  if (!url.endsWith('.css')) return next(url, context);
  styles.add(url);
  return { format: 'module', source: '', shortCircuit: true };
} });
const [settings, { SpeechOffer }] = await Promise.all([
  import('./Settings.tsx'), import('./LanguageSettings.tsx'),
]).finally(() => hooks.deregister());

test('설정 모듈을 처음 불러올 때 스타일도 불러온다', () => {
  assert.ok(styles.has(new URL('./settings.css', import.meta.url).href));
  assert.ok(!styles.has(new URL('./assistant.css', import.meta.url).href));
});

const fixture = () => ({ api: makeApi({ actor: '테스트', token: '' }), human: true, close: () => {} });
test('설정은 누르기 전에는 단추만 있다', () => {
  const html = renderToStaticMarkup(createElement(settings.SettingsMenu, { api: fixture().api, human: true }));
  assert.match(html, /^<button[^>]+aria-label="설정"[^>]*aria-haspopup="dialog"[^>]*aria-expanded="false"/);
  assert.ok(!html.includes('<dialog'));
});

test('설정 창은 분류를 탭으로 나누고 고른 분류만 보인다', () => {
  const html = renderToStaticMarkup(createElement(settings.SettingsDialog, fixture()));
  assert.equal(html.match(/role="tab"/g)?.length, 5);
  assert.equal(html.match(/aria-selected="true"/g)?.length, 1);
  const panel = html.match(/role="tabpanel" aria-labelledby="([^"]+)"/)?.[1];
  assert.ok(panel && html.includes('id="' + panel + '"'));
  assert.ok(html.includes('aria-label="설정 닫기"'));
  assert.match(html, /role="tab"[^>]*aria-selected="true"[^>]*>.*?화면과 언어/);
  assert.equal(html.match(/aria-label="앱 언어"/g)?.length, 1);
  assert.match(html, /aria-label="음성 입력"/);
  assert.equal(html.match(/<option [^>]*lang=/g)?.length, 15);
});

test('로컬 설정에서는 계정이 있어도 화면과 언어만 바꿀 수 있다', () => {
  const html = renderToStaticMarkup(createElement(settings.SettingsDialog, {
    ...fixture(), localOnly: true, owner: true, account: { name: '봄 사용자', owner: true }, signOut() {}, first: 'account',
  }));
  assert.match(html, /aria-label="앱 언어"/);
  assert.match(html, /작업 중인 노드의 빛/);
  assert.doesNotMatch(html, /관리자|소유자 키|role="tab"|업데이트|설치 안내|봄 사용자|로그아웃/);
});

test('계정 분류에서 이름과 이메일을 보고 로그아웃할 수 있다', () => {
  const account={name:'봄 사용자',email:'spring@example.test',owner:true};
  const html=renderToStaticMarkup(createElement(settings.SettingsDialog,{...fixture(),account,signOut(){},first:'account'}));
  assert.match(html,/계정.*봄 사용자.*spring@example.test.*로그아웃/s);
});

test('화면과 언어가 첫 탭이고 계정과 닫기 접근성 이름도 번역된다', t => {
  const previous = getAppLocale();
  t.after(() => setAppLocale(previous));
  setAppLocale('ja');
  const html = renderToStaticMarkup(createElement(settings.SettingsDialog, fixture()));
  const first = html.match(/role="tab"[^>]*aria-selected="true"[^>]*>[^]*?<\/button>/)?.[0];
  assert.ok(first?.includes('表示と言語'));
  assert.match(html, /アカウント/);
  assert.match(html, /aria-label="設定を閉じる"/);
  assert.match(html, /aria-label="アプリの言語"/);
});

test('첫 방문과 언어 변경 때 음성 모델을 확인하고 주인의 설치 동의를 기다린다', async t => {
  const previousLocale = getAppLocale(), previousSpeech = getSpeechChoice();
  const doc = Object.assign(new EventTarget(), { nodeType: 9, hidden: false, activeElement: null });
  const host = Object.assign(new EventTarget(), { document: doc, HTMLIFrameElement: class {} });
  const element = Object.assign(new EventTarget(), {
    nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, textContent: '',
  });
  for (const [key, value] of Object.entries({ window: host, document: doc, IS_REACT_ACT_ENVIRONMENT: true })) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key); });
  }

  const root = createRoot(element as unknown as HTMLElement);
  const calls: unknown[] = [];
  let shared = false, owner = true, tree: ReactNode;
  const api = {
    speechModel: async () => {
      const locale = getSpeechLocale();
      calls.push(['check', locale]);
      return shared ? { enabled: false } : { enabled: true, owner, target: 'Fixture Mac', locale, ready: false, code: 'model', reason: '' };
    },
    installSpeechModel: async (...args: unknown[]) => { calls.push(['install', ...args]); return { enabled: false }; },
  } as Api;

  // Run the actual React effects without mounting the rendered controls on a browser.
  type Control = ReactElement<{ children?: ReactNode; onClick?: () => void }>;
  function button(tree: ReactNode, text: string): Control | undefined {
    if (!isValidElement<Control['props']>(tree)) return;
    if (tree.type === 'button' && tree.props.children === text) return tree;
    return Children.toArray(tree.props.children).map(child => button(child, text)).find(Boolean);
  }
  type Offer = ReactElement<Record<string, unknown>, (props: Record<string, unknown>) => ReactNode>;
  function Observe({ offer }: { offer: Offer }) { tree = offer.type(offer.props); return null; }
  function Probe() {
    const offer = SpeechOffer({ api, compact: true, initialCheck: true }) as Offer | null;
    return offer ? createElement(Observe, { offer, key: offer.key }) : null;
  }
  try {
    setAppLocale('ko');
    setSpeechLocale();
    await act(() => root.render(createElement(Probe)));
    assert.deepEqual(calls.splice(0), [['check', 'ko-KR']]);
    await act(() => setSpeechLocale('ja-JP'));
    assert.deepEqual(calls.splice(0), [['check', 'ja-JP']]);
    await act(() => setAppLocale('es'));
    assert.deepEqual(calls.splice(0), [['check', 'ja-JP']]);
    await act(() => { setSpeechLocale(); setAppLocale('fr'); });
    assert.deepEqual(calls, [['check', 'fr-FR']]);
    assert.equal(button(tree, 'Installer'), undefined);

    await act(() => button(tree, 'Options d’installation')!.props.onClick!());
    assert.deepEqual(calls, [['check', 'fr-FR']]);
    await act(() => button(tree, 'Installer')!.props.onClick!());
    assert.deepEqual(calls, [['check', 'fr-FR'], ['install', 'fr-FR', 'Fixture Mac']]);

    owner = false;
    await act(() => setAppLocale('es'));
    assert.equal(button(tree, 'Revisar instalación'), undefined);
    shared = true;
    owner = true;
    await act(() => setAppLocale('en'));
    assert.equal(button(tree, 'Installation options'), undefined);
    assert.deepEqual(calls.slice(2), [['check', 'es-ES'], ['check', 'en-US']]);
  } finally {
    await act(() => root.unmount());
    setAppLocale(previousLocale);
    setSpeechLocale(previousSpeech);
  }
});

test('볼 수만 있는 창에서는 그렇다고 알린다', () => {
  assert.ok(renderToStaticMarkup(createElement(settings.SettingsDialog, { ...fixture(), human: false, first: 'model' })).includes('볼 수만 있습니다'));
});

test('패널 배치는 공용 함수에서 계산한다', () => {
  assert.deepEqual(placePanel(
    { right: 820, top: 18, bottom: 46 }, { left: 0, top: 0, width: 900, height: 640 },
  ), { left: 480, top: 52, width: 340, maxHeight: 580, above: false });
});

test('좁은 시각적 뷰포트에서는 패널 너비와 양쪽 여백을 맞춘다', () => {
  assert.deepEqual(placePanel(
    { right: 400, top: 80, bottom: 108 }, { left: 100, top: 70, width: 250, height: 290 },
  ), { left: 108, top: 114, width: 234, maxHeight: 238, above: false });
});

test('버튼 아래 공간이 더 작으면 패널을 버튼 위에 놓는다', () => {
  assert.deepEqual(placePanel(
    { right: 28, top: 170, bottom: 198 }, { left: 0, top: 0, width: 480, height: 214 },
  ), { left: 8, top: 164, width: 340, maxHeight: 156, above: true });
});

for (const firstSucceeds of [true, false]) {
  test(`설정 저장의 첫 요청이 ${firstSucceeds ? '성공' : '실패'}한 뒤 다음 요청과 다시 읽기를 처리한다`, async (t) => {
    const firstChoice = { agent: 'codex', model: 'first', effort: null };
    const lastChoice = { agent: 'codex', model: 'last', effort: null };
    let stored = { ...firstChoice, model: 'initial' };
    const calls: string[] = [];
    let releaseFirst = () => {};
    const firstDone = new Promise<void>((resolve) => { releaseFirst = resolve; });
    t.mock.method(globalThis, 'fetch', async (_path: string, init: RequestInit) => {
      if (init.method === 'GET') {
        calls.push('GET');
        return Response.json({ assistant: stored });
      }
      const { assistant } = JSON.parse(String(init.body)) as { assistant: typeof firstChoice };
      calls.push(`PUT ${assistant.model}`);
      if (assistant.model === firstChoice.model) {
        await firstDone;
        if (!firstSucceeds) return Response.json({ error: '첫 저장 실패' }, { status: 400 });
      }
      stored = assistant;
      return Response.json({ assistant: stored });
    });

    const api = makeApi({ actor: 'owner', token: 'owner-fixture' });
    const first = api.putSettings({ assistant: firstChoice }).catch((error: Error) => error.message);
    const last = api.putSettings({ assistant: lastChoice });
    const reread = api.getSettings();
    await new Promise((resolve) => setImmediate(resolve));
    const beforeFirstResponse = calls.slice();
    releaseFirst();

    assert.deepEqual(await first, firstSucceeds ? { assistant: firstChoice } : '첫 저장 실패');
    assert.deepEqual(await last, { assistant: lastChoice });
    assert.deepEqual(beforeFirstResponse, ['PUT first']);
    assert.deepEqual(await reread, { assistant: lastChoice });
    assert.deepEqual(stored, lastChoice);
    assert.deepEqual(calls, ['PUT first', 'PUT last', 'GET']);
  });
}

const question = { body: '이 보드를 검토해 주세요.', intent: 'chat' } as const;
const codexSettings = { assistant: { agent: 'codex', model: 'fixture-model', effort: null } };
const manualSettings = { assistant: { agent: 'manual', model: null, effort: null } };

const defaultSendCases = [
  { name: '전송 전에 요청한 수동 설정 저장까지 기다린다', manualQueuedBeforeSend: true, firstSaveFails: false },
  { name: '전송 대기 중에 요청한 수동 설정 저장까지 기다린다', manualQueuedBeforeSend: false, firstSaveFails: false },
  { name: '이전 저장이 실패해도 최신 수동 설정 저장에 성공하면 보낸다', manualQueuedBeforeSend: false, firstSaveFails: true },
];

for (const { name, manualQueuedBeforeSend, firstSaveFails } of defaultSendCases) {
  test(`기본 질문은 ${name}`, async (t) => {
    const calls: string[] = [];
    let stored = codexSettings;
    let releaseCodex = () => {};
    const codexDone = new Promise<void>((resolve) => { releaseCodex = resolve; });
    t.mock.method(globalThis, 'fetch', async (_path: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      if (init.method === 'PUT') {
        calls.push(`PUT ${body.assistant.agent}`);
        if (body.assistant.agent === 'codex') {
          await codexDone;
          if (firstSaveFails) return Response.json({ error: '이전 설정 저장 실패' }, { status: 400 });
        }
        stored = body;
        return Response.json(stored);
      }
      calls.push(`POST ${body.agent ?? stored.assistant.agent}`);
      return Response.json({ messages: [] });
    });

    const api = makeApi({ actor: 'owner', token: 'owner-fixture' });
    const codex = api.putSettings(codexSettings);
    const firstResult = firstSaveFails ? assert.rejects(codex, /이전 설정 저장 실패/) : codex;
    const queued = manualQueuedBeforeSend ? api.putSettings(manualSettings) : undefined;
    await new Promise((resolve) => setImmediate(resolve));
    const send = api.assistantSend('board', question);
    const manual = queued ?? api.putSettings(manualSettings);
    await new Promise((resolve) => setImmediate(resolve));
    releaseCodex();

    await Promise.all([firstResult, manual, send]);
    assert.deepEqual(calls, ['PUT codex', 'PUT manual', 'POST manual']);
  });
}

test('최신 저장이 실패하면 기본 질문을 막고 명시 선택과 저장 재시도를 허용한다', async (t) => {
  let stored = codexSettings;
  let fail = true;
  let releaseFailure = () => {};
  const failureDone = new Promise<void>((resolve) => { releaseFailure = resolve; });
  const calls: string[] = [];
  const payloads: unknown[] = [];
  t.mock.method(globalThis, 'fetch', async (_path: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    if (init.method === 'PUT') {
      calls.push(`PUT ${body.assistant.agent}`);
      if (fail) {
        await failureDone;
        return Response.json({ error: '수동 설정 저장 실패' }, { status: 400 });
      }
      stored = body;
      return Response.json(stored);
    }
    calls.push(`POST ${body.agent ?? stored.assistant.agent}`);
    payloads.push(body);
    return Response.json({ messages: [] });
  });

  const api = makeApi({ actor: 'owner', token: 'owner-fixture' });
  const failedSave = api.putSettings(manualSettings);
  const saveResult = Promise.allSettled([failedSave]);
  await new Promise((resolve) => setImmediate(resolve));
  const blockedSend = api.assistantSend('board', question);
  const sendResult = Promise.allSettled([blockedSend]);
  const explicit = { ...question, agent: 'claude', model: 'explicit-model', effort: 'high' } as const;
  const explicitSend = api.assistantSend('board', explicit);
  await new Promise((resolve) => setImmediate(resolve));
  const whileSaving = calls.slice();
  releaseFailure();

  assert.deepEqual(await explicitSend, { messages: [] });
  assert.deepEqual(whileSaving, ['PUT manual', 'POST claude']);
  for (const result of [...await saveResult, ...await sendResult]) {
    assert.equal(result.status, 'rejected');
    assert.match(result.reason.message, /수동 설정 저장 실패/);
  }
  await assert.rejects(api.assistantSend('board', question), /수동 설정 저장 실패/);

  fail = false;
  await api.putSettings(manualSettings);
  await api.assistantSend('board', question);
  assert.deepEqual(calls, ['PUT manual', 'POST claude', 'PUT manual', 'POST manual']);
  assert.deepEqual(payloads, [explicit, question]);
});
