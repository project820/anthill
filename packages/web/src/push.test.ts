import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { makeApi } from './api.ts';
import { matchesPushKey, pushDeviceName, pushUnavailable, readPushRegistration, registeredPush, registerPushWorker, renewPushDevice, subscribeForPush, updateOwnPushLocale } from './push.ts';

const iPhone = { userAgent: 'Mozilla/5.0 (iPhone) Mobile/15E148 Safari/604.1', platform: 'iPhone', maxTouchPoints: 5 };
const mac = { userAgent: 'Mozilla/5.0 (Macintosh) Version/18.0 Safari/605.1.15', platform: 'MacIntel', maxTouchPoints: 0 };
const browser = mac;

test('iPhone installation, permissions, insecure addresses and embedded screens explain what to do', () => {
  const basic = { browser, secure: true, embedded: false, supported: true, standalone: false, permission: 'default' as const };
  assert.match(pushUnavailable({ ...basic, browser: iPhone }), /공유 → 홈 화면에 추가/);
  assert.match(pushUnavailable({ ...basic, browser: iPhone, standalone: true, supported: false }), /16\.4 이상/);
  assert.equal(pushUnavailable({ ...basic, browser: iPhone, standalone: true }), '');
  assert.match(pushUnavailable({ ...basic, permission: 'denied' }), /설정.*알림을 허용/);
  assert.match(pushUnavailable({ ...basic, secure: false }), /HTTPS/);
  assert.match(pushUnavailable({ ...basic, embedded: true }), /내장 화면/);
  assert.match(pushUnavailable({ ...basic, supported: false }), /지원|최신/);
  assert.equal(pushDeviceName(iPhone), 'iPhone');
  assert.equal(pushDeviceName(mac), 'Mac · Safari');
  assert.equal(pushDeviceName({ ...mac, userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile Safari/537.36', platform: 'Linux armv8l' }), '안드로이드 · Chrome');
});

test('registering the worker explicitly bypasses the HTTP cache and waits for activation', async () => {
  const active = { active: {} };
  const calls: unknown[] = [];
  const workers = {
    register: async (...args: unknown[]) => { calls.push(args); return { active: null }; },
    ready: Promise.resolve(active),
  } as unknown as ServiceWorkerContainer;
  assert.equal(await registerPushWorker(workers), active);
  assert.deepEqual(calls, [['/sw.js', { scope: '/', updateViaCache: 'none' }]]);
});

test('a new VAPID key replaces the old browser subscription while a matching one is reused', async () => {
  const older = new Uint8Array(65), current = new Uint8Array(65);
  older[0] = 4;
  current[0] = 4;
  current[1] = 255;
  const key = Buffer.from(current).toString('base64url'), actions: string[] = [];
  const before = {
    options: { applicationServerKey: older.buffer },
    unsubscribe: async () => { actions.push('unsubscribe'); return true; },
  } as unknown as PushSubscription;
  const after = { options: { applicationServerKey: current.buffer } } as PushSubscription;
  let value = before;
  const manager = {
    getSubscription: async () => value,
    subscribe: async (options: PushSubscriptionOptionsInit) => {
      actions.push('subscribe');
      assert.equal(options.userVisibleOnly, true);
      assert.deepEqual(options.applicationServerKey, current);
      return value = after;
    },
  } as unknown as PushManager;
  assert.equal(matchesPushKey(before, key), false);
  assert.equal(await subscribeForPush(manager, key), after);
  assert.equal(await subscribeForPush(manager, key), after);
  assert.deepEqual(actions, ['unsubscribe', 'subscribe']);
});

test('the four push API calls use the existing same-origin credentials and exact contract', async t => {
  const calls: unknown[] = [];
  t.mock.method(globalThis, 'fetch', async (path: string, init: RequestInit) => {
    calls.push([path, init.method, new Headers(init.headers).get('x-human-token'), init.body]);
    return Response.json({});
  });
  const api = makeApi({ actor: 'test', token: 'local-stub' });
  await api.pushState();
  await api.addPushDevice({ endpoint: 'https://fcm.googleapis.com/demo' }, 'iPhone', 'ja');
  await api.addPushDevice({ endpoint: 'https://fcm.googleapis.com/demo' }, 'iPhone', 'fr', 'one');
  await api.removePushDevice('id with spaces');
  await api.testPush('one');
  await api.testPush();
  assert.deepEqual(calls, [
    ['/api/push', 'GET', 'local-stub', undefined],
    ['/api/push/devices', 'POST', 'local-stub', '{"subscription":{"endpoint":"https://fcm.googleapis.com/demo"},"name":"iPhone","locale":"ja"}'],
    ['/api/push/devices', 'POST', 'local-stub', '{"subscription":{"endpoint":"https://fcm.googleapis.com/demo"},"name":"iPhone","locale":"fr","expected_id":"one"}'],
    ['/api/push/devices/id%20with%20spaces', 'DELETE', 'local-stub', undefined],
    ['/api/push/test', 'POST', 'local-stub', '{"id":"one"}'],
    ['/api/push/test', 'POST', 'local-stub', '{}'],
  ]);
});

type StubWindow = { url: string; focus: () => Promise<unknown>; postMessage: (data: unknown, ports: MessagePort[]) => void };
function worker(windows: StubWindow[] = []) {
  const origin = 'https://anthill.example.test';
  const handlers = new Map<string, (event: Record<string, unknown>) => void>();
  const notifications: { title: string; url: string; lang?: string }[] = [], opened: string[] = [], changes: string[] = [];
  const self = {
    location: { origin },
    skipWaiting: async () => { changes.push('skip'); },
    addEventListener: (name: string, handler: (event: Record<string, unknown>) => void) => handlers.set(name, handler),
    registration: { showNotification: async (title: string, options: { data: { url: string }; lang?: string }) => { notifications.push({ title, url: options.data.url, ...(options.lang && { lang: options.lang }) }); } },
    clients: {
      claim: async () => { changes.push('claim'); },
      matchAll: async () => windows,
      openWindow: async (url: string) => { opened.push(url); },
    },
  };
  runInNewContext(readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), { self, URL, MessageChannel, setTimeout, clearTimeout });
  const fire = async (name: string, rest: Record<string, unknown> = {}) => {
    let result: Promise<unknown> | undefined;
    handlers.get(name)!({ ...rest, waitUntil: (pending: Promise<unknown>) => { result = pending; } });
    assert.ok(result);
    await result;
  };
  return { origin, notifications, opened, changes, fire };
}

test('the worker always shows a notification and takes over immediately', async () => {
  const { fire, changes, notifications } = worker();
  await fire('install');
  await fire('activate');
  assert.deepEqual(changes, ['skip', 'claim']);
  await fire('push', { data: { json: () => { throw new SyntaxError('invalid'); } } });
  await fire('push');
  await fire('push', { data: { json: () => ({ title: '합성 보드', body: 'Terminé', lang: 'fr-FR', url: '/?automation=demo' }) } });
  assert.deepEqual(notifications, [
    { title: 'Anthill', url: '/' }, { title: 'Anthill', url: '/' }, { title: '합성 보드', url: '/?automation=demo', lang: 'fr-FR' },
  ]);
});

test('notification clicks use an existing Anthill window or open one, with only relative same-origin targets', async () => {
  const events: string[] = [];
  const existing: StubWindow = {
    url: 'https://anthill.example.test/',
    focus: async () => { events.push('focus'); },
    postMessage: (data: unknown, [port]: MessagePort[]) => { events.push(JSON.stringify(data)); port.postMessage(true); port.close(); },
  };
  const { origin, opened, fire } = worker([existing]);
  await fire('notificationclick', { notification: { close: () => events.push('close'), data: { url: '/?automation=demo' } } });
  assert.deepEqual(events, ['close', 'focus', JSON.stringify({ type: 'anthill-open', url: '/?automation=demo' })]);
  assert.deepEqual(opened, []);
  const empty = worker([{ ...existing, url: 'https://example.test/' }]);
  for (const url of ['//outside.test', '/\\outside.test', origin + '/admin', 'javascript:alert(1)', '/?automation=demo']) {
    await empty.fire('notificationclick', { notification: { close() {}, data: { url } } });
  }
  assert.deepEqual(empty.opened, Array(4).fill(origin + '/').concat(origin + '/?automation=demo'));
});

test('turning on replaces a matching subscription that expires within a day', async () => {
  const bytes = new Uint8Array(65); bytes[0] = 4;
  const key = Buffer.from(bytes).toString('base64url');
  const fresh = { options: { applicationServerKey: bytes.buffer }, expirationTime: null } as PushSubscription;
  for (const offset of [-1, 3600000]) {
    let removed = false;
    const expires = { ...fresh, expirationTime: Date.now() + offset, unsubscribe: async () => { removed = true; return true; } };
    const manager = { getSubscription: async () => expires, subscribe: async () => fresh } as unknown as PushManager;
    assert.equal(await subscribeForPush(manager, key), fresh);
    assert.equal(removed, true);
  }
});

test('notification clicks fall back after a refusal, a failed focus, or an old page with no listener', async () => {
  const origin = 'https://anthill.example.test', url = '/?automation=demo';
  const click = { notification: { close() {}, data: { url } } };
  const refuse = { url: origin + '/', focus: async () => {}, postMessage: (_: unknown, [port]: MessagePort[]) => { port.postMessage(false); port.close(); } };
  const closed = { ...refuse, focus: async () => { throw new Error('closed'); } };
  const old = { ...refuse, postMessage: (_: unknown, [port]: MessagePort[]) => port.close() };
  const fallback = worker([closed, refuse, old]);
  await fallback.fire('notificationclick', click);
  assert.deepEqual(fallback.opened, [origin + url]);
  let asked = 0;
  const accept = { ...refuse, postMessage: (_: unknown, [port]: MessagePort[]) => { asked++; port.postMessage(true); port.close(); } };
  const other = worker([closed, refuse, accept, accept]);
  await other.fire('notificationclick', click);
  assert.equal(asked, 1);
  assert.deepEqual(other.opened, []);
  const exact = worker([{ ...refuse, url: origin + url, postMessage: () => assert.fail('already there') }]);
  await exact.fire('notificationclick', click);
  assert.deepEqual(exact.opened, []);
});

test('new browser endpoints are registered once and the old device is removed only after success', async () => {
  const bytes = new Uint8Array(65); bytes[0] = 4;
  const key = Buffer.from(bytes).toString('base64url'), endpoint = 'https://push.test/new';
  const subscribed = { endpoint, expirationTime: null, options: { applicationServerKey: bytes.buffer }, toJSON: () => ({ endpoint }) } as PushSubscription;
  const manager = { getSubscription: async () => subscribed } as PushManager;
  const device = { id: 'new', name: 'iPhone', added_at: '' }, calls: string[] = [];
  const api = {
    addPushDevice: async (data: PushSubscriptionJSON) => { calls.push('add'); assert.equal(data.endpoint, endpoint); return { device }; },
    removePushDevice: async (id: string) => { calls.push('remove:' + id); return { ok: true as const }; },
  };
  assert.deepEqual(readPushRegistration('old'), { id: 'old' });
  const before = readPushRegistration('{"id":"old","endpoint":"https://push.test/old"}');
  assert.equal(registeredPush(before, subscribed, key), false);
  await assert.rejects(renewPushDevice({ ...api, addPushDevice: async () => { throw Error('offline'); } }, manager, key, 'iPhone', 'old'), /offline/);
  assert.deepEqual(calls, []);
  assert.deepEqual(await renewPushDevice(api, manager, key, 'iPhone', 'old'), { device, subscribed });
  assert.deepEqual(calls.splice(0), ['add', 'remove:old']);
  assert.equal(registeredPush({ id: device.id, endpoint }, subscribed, key), true);
  await renewPushDevice(api, manager, key, 'iPhone', 'new');
  assert.deepEqual(calls, ['add']);
});

test('the first push row uses the card padding on both sides', () => {
  const style = readFileSync(new URL('./push.css', import.meta.url), 'utf8');
  assert.match(style, /\.ah-push \.push-settings \.setting-row:first-child \{ min-height: 0; padding-block: 0; \}/);
});

test('language sync updates only the known device without replacing the subscription', async () => {
  const endpoint = 'https://fcm.googleapis.com/demo';
  const bytes = new Uint8Array(65); bytes[0] = 4;
  const key = Buffer.from(bytes).toString('base64url');
  const device = { id: 'one', name: '장치 {0}', added_at: '' };
  const other = { id: 'two', name: 'Other', added_at: '', locale: 'es' as const };
  const calls: unknown[][] = [];
  const subscription = {
    endpoint, options: { applicationServerKey: bytes.buffer }, expirationTime: null, toJSON: () => ({ endpoint }),
  } as PushSubscription;
  const api = {
    pushState: async () => ({ key, devices: [device, other] }),
    addPushDevice: async (...args: Parameters<ReturnType<typeof makeApi>['addPushDevice']>) => {
      calls.push(args);
      return { device: { ...device, locale: args[2] } };
    },
  };
  await updateOwnPushLocale(api, 'ko', { id: 'one' }, subscription);
  await updateOwnPushLocale(api, 'ja', { id: 'missing' }, subscription);
  await updateOwnPushLocale(api, 'ja', { id: 'one', endpoint: 'https://fcm.googleapis.com/stale' }, subscription);
  await updateOwnPushLocale(api, 'fr', { id: 'one' }, null);
  assert.deepEqual(calls, []);
  assert.equal((await updateOwnPushLocale(api, 'fr', { id: 'one' }, subscription))?.locale, 'fr');
  assert.deepEqual(calls, [[{ endpoint }, '장치 {0}', 'fr', 'one']]);
});

test('a valid subscription that expires within a day can still update its language', async t => {
  const now = Date.parse('2026-12-30T00:00:00Z');
  t.mock.method(Date, 'now', () => now);
  const keyBytes = new Uint8Array(65); keyBytes[0] = 4;
  const key = Buffer.from(keyBytes).toString('base64url');
  const endpoint = 'https://push.example.test/near-expiry';
  const current = { id: 'this-device', name: '기기 원문', added_at: '', locale: 'ko' as const };
  let updates = 0;
  const api = {
    pushState: async () => ({ key, devices: [current] }),
    addPushDevice: async (...args: Parameters<ReturnType<typeof makeApi>['addPushDevice']>) => {
      updates++;
      assert.deepEqual(args, [{ endpoint }, current.name, 'fr', current.id]);
      return { device: { ...current, locale: args[2] } };
    },
  };
  const subscription = (expirationTime: number) => ({
    endpoint, expirationTime, options: { applicationServerKey: keyBytes.buffer }, toJSON: () => ({ endpoint }),
    unsubscribe: () => assert.fail('Changing language cannot unsubscribe the device'),
  } as unknown as PushSubscription);
  const own = { id: current.id, endpoint };
  const nearExpiry = subscription(now + 12 * 60 * 60 * 1000);
  assert.equal((await updateOwnPushLocale(api, 'fr', own, nearExpiry))?.locale, 'fr');
  assert.equal(registeredPush(own, nearExpiry, key), true);
  assert.equal(await updateOwnPushLocale(api, 'fr', own, subscription(now)), undefined);
  assert.equal(updates, 1);
});

test('the app can update a near-expiry device language while settings are closed', async t => {
  const { syncOwnPushLocale } = await import('./push.ts');
  const { getAppLocale, setAppLocale } = await import('./i18n.ts');
  const previousLocale = getAppLocale();
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  t.after(() => {
    setAppLocale(previousLocale);
    if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage);
    else Reflect.deleteProperty(globalThis, 'localStorage');
    if (previousNavigator) Object.defineProperty(globalThis, 'navigator', previousNavigator);
    else Reflect.deleteProperty(globalThis, 'navigator');
  });
  const keyBytes = new Uint8Array(65); keyBytes[0] = 4;
  const key = Buffer.from(keyBytes).toString('base64url'), endpoint = 'https://push.example.test/settings-closed';
  const device = { id: 'current', name: '기기 그대로', added_at: '', locale: 'ja' as const };
  const own = { id: device.id, endpoint }, writes: unknown[][] = [];
  const subscribed = {
    endpoint, expirationTime: Date.now() + 12 * 60 * 60 * 1000,
    options: { applicationServerKey: keyBytes.buffer }, toJSON: () => ({ endpoint }),
  };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (name: string) => name === 'anthill.push.device' ? JSON.stringify(own) : null,
    setItem() {},
  } });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { serviceWorker: {
    getRegistration: async (scope: string) => {
      assert.equal(scope, '/');
      return { pushManager: { getSubscription: async () => subscribed } };
    },
  } } });
  setAppLocale('es');
  await syncOwnPushLocale({
    pushState: async () => ({ key, devices: [device] }),
    addPushDevice: async (...args: Parameters<ReturnType<typeof makeApi>['addPushDevice']>) => {
      writes.push(args);
      return { device: { ...device, locale: args[2] } };
    },
  });
  assert.deepEqual(writes, [[{ endpoint }, device.name, 'es', device.id]]);
});

test('언어 갱신이 실패했을 때만 서버 재연결로 다시 시도하고, 화면을 떠나면 멈춘다', async () => {
  const { watchPushLanguage } = await import('./push.ts');
  const host = new EventTarget();
  const connected = () => host.dispatchEvent(new Event('anthill-server-available'));
  let count = 0;
  const close = watchPushLanguage(async () => {
    count++;
    if (count !== 2) throw new Error('server offline');
  }, host);
  await Promise.resolve();
  connected();
  await Promise.resolve();
  connected();
  assert.equal(count, 2);
  host.dispatchEvent(new Event('online'));
  close();
  await Promise.resolve();
  connected();
  host.dispatchEvent(new Event('online'));
  assert.equal(count, 3);
});
