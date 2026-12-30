import type { AppLocale } from '@aflow/core';
import { getAppLocale } from './i18n.ts';
import type { Api } from './api.ts';

type Browser = { userAgent: string; platform: string; maxTouchPoints: number };
type Capability = {
  browser: Browser;
  secure: boolean;
  embedded: boolean;
  standalone: boolean;
  supported: boolean;
  permission?: NotificationPermission;
};

function appleMobile({ userAgent, platform, maxTouchPoints }: Browser): string | undefined {
  if (/iPhone/i.test(userAgent)) return 'iPhone';
  if (/iPad/i.test(userAgent) || (/^Mac/i.test(platform) && maxTouchPoints > 1)) return 'iPad';
}

export function pushDeviceName(browser: Browser, translate = (source: string) => source): string {
  const { userAgent, platform } = browser;
  const device = appleMobile(browser) ?? (/Android/i.test(userAgent) ? translate('안드로이드') :
    /Mac/i.test(platform || userAgent) ? 'Mac' : /Win/i.test(platform || userAgent) ? 'Windows' : translate('이 기기'));
  if (device === 'iPhone' || device === 'iPad') return device;
  const name = /Edg(?:e|A|iOS)?\//.test(userAgent) ? 'Edge' : /Firefox\/|FxiOS\//.test(userAgent) ? 'Firefox' :
    /Chrome\/|CriOS\//.test(userAgent) ? 'Chrome' : /Safari\//.test(userAgent) ? 'Safari' : '';
  return name ? device + ' · ' + name : device;
}

export function pushUnavailable({ browser, secure, embedded, standalone, supported, permission }: Capability, translate = (source: string) => source): string {
  if (embedded) return translate('내장 화면에서는 알림을 받을 수 없습니다. Safari, Chrome 또는 Firefox에서 Anthill 주소를 열어 주세요.');
  if (!secure) return translate('이 주소에서는 알림을 받을 수 없습니다. HTTPS Anthill 주소로 열어 주세요.');
  if (appleMobile(browser) && !standalone) return translate('Safari에서 공유 → 홈 화면에 추가를 누르세요. 홈 화면에서 Anthill을 다시 열어 주세요.');
  if (!supported) return appleMobile(browser)
    ? translate('이 기기는 웹 알림을 지원하지 않습니다. iOS 또는 iPadOS 16.4 이상에서 홈 화면의 Anthill을 열어 주세요.')
    : translate('이 브라우저에서는 웹 알림을 받을 수 없습니다. 최신 Safari, Chrome 또는 Firefox에서 Anthill을 열어 주세요.');
  if (permission === 'denied') return translate('알림이 차단됐습니다. 브라우저나 기기 설정에서 Anthill의 알림을 허용한 뒤 다시 열어 주세요.');
  return '';
}

export function browserPushCapability(): Capability {
  const browser = navigator as Navigator & { standalone?: boolean };
  return {
    browser, secure: window.isSecureContext, embedded: window.top !== window.self,
    standalone: !!browser.standalone || window.matchMedia('(display-mode: standalone)').matches,
    supported: 'serviceWorker' in browser && 'PushManager' in window && 'Notification' in window,
    permission: window.Notification?.permission,
  };
}

export async function registerPushWorker(workers: ServiceWorkerContainer): Promise<ServiceWorkerRegistration> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const waiting = new Promise<never>((_, reject) => {
    timeout = setTimeout(() => reject(new Error('알림을 준비하지 못했습니다. 이 화면을 새로 열어 주세요.')), 5000);
  });
  try {
    const registered = await Promise.race([workers.register('/sw.js', { scope: '/', updateViaCache: 'none' }), waiting]);
    return registered.active ? registered : await Promise.race([workers.ready, waiting]);
  } finally { clearTimeout(timeout); }
}

function decodeKey(key: string): Uint8Array<ArrayBuffer> {
  const bytes = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0));
  if (bytes.length !== 65 || bytes[0] !== 4) throw new Error('서버의 알림 키를 읽을 수 없습니다.');
  return bytes;
}

export function matchesPushKey(subscription: PushSubscription | null, key: string): boolean {
  const current = subscription?.options.applicationServerKey;
  if (!current || !key) return false;
  try {
    const expected = decodeKey(key), bytes = new Uint8Array(current);
    return bytes.length === expected.length && bytes.every((byte, index) => byte === expected[index]);
  } catch { return false; }
}

function validPush(subscription: PushSubscription | null, key: string, at = Date.now()): boolean {
  const expires = subscription?.expirationTime;
  return !!subscription && (expires == null || expires > at) && matchesPushKey(subscription, key);
}

/** Renewal starts a day early. Until it expires, the current subscription can still receive notifications. */
export function usablePush(subscription: PushSubscription | null, key: string, now = Date.now()): boolean {
  return validPush(subscription, key, now + 86400000);
}

export async function subscribeForPush(manager: PushManager, key: string): Promise<PushSubscription> {
  const applicationServerKey = decodeKey(key);
  const before = await manager.getSubscription();
  if (before && usablePush(before, key)) return before;
  if (before && !await before.unsubscribe() && await manager.getSubscription()) {
    throw new Error('이 기기의 지난 알림 구독을 지우지 못했습니다. 다시 시도해 주세요.');
  }
  return manager.subscribe({ userVisibleOnly: true, applicationServerKey });
}

export type PushRegistration = { id: string; endpoint?: string };

export function readPushRegistration(stored: string | null): PushRegistration | null {
  if (!stored) return null;
  try {
    const saved = JSON.parse(stored);
    if (typeof saved?.id === 'string' && typeof saved.endpoint === 'string') return saved;
  } catch { /* Old pages stored just the device id. */ }
  return { id: stored };
}

export function registeredPush(own: PushRegistration | null, subscription: PushSubscription | null, key: string): boolean {
  return !!own?.endpoint && own.endpoint === subscription?.endpoint && validPush(subscription, key);
}

export async function renewPushDevice(api: Pick<Api, 'addPushDevice' | 'removePushDevice'>, manager: PushManager, key: string, name: string, previous?: string, locale?: AppLocale) {
  const subscribed = await subscribeForPush(manager, key);
  const { device } = await api.addPushDevice(subscribed.toJSON(), name, locale);
  // Keep the old id until cleanup succeeds, so a retry can finish it.
  if (previous && previous !== device.id) await api.removePushDevice(previous);
  return { device, subscribed };
}

const deviceKey = 'anthill.push.device';
export function ownPushRegistration(storage?: Pick<Storage, 'getItem'>): PushRegistration | null {
  try { return readPushRegistration((storage ?? globalThis.localStorage)?.getItem(deviceKey) ?? null); } catch { return null; }
}

export function rememberPushRegistration(device: PushRegistration | null) {
  try {
    if (device) localStorage.setItem(deviceKey, JSON.stringify(device));
    else localStorage.removeItem(deviceKey);
  } catch { /* This browser may restrict storage. */ }
}

export async function updateOwnPushLocale(
  api: Pick<Api, 'pushState' | 'addPushDevice'>, locale: AppLocale, own: PushRegistration,
  subscription: PushSubscription | null,
) {
  if (!subscription || own.endpoint && own.endpoint !== subscription.endpoint) return;
  const state = await api.pushState(), current = state.devices.find(device => device.id === own.id);
  if (current && (current.locale ?? 'ko') !== locale && validPush(subscription, state.key)) {
    return (await api.addPushDevice(subscription.toJSON(), current.name, locale, own.id)).device;
  }
}

let localeUpdate = Promise.resolve();
/** Called when the app's display language changes. It can run with the settings panel closed. */
export function syncOwnPushLocale(api: Pick<Api, 'pushState' | 'addPushDevice'>): Promise<void> {
  const update = localeUpdate.then(async () => {
    if (typeof navigator === 'undefined' || !navigator.serviceWorker) return;
    const own = ownPushRegistration();
    if (!own) return;
    const worker = await navigator.serviceWorker.getRegistration('/');
    const subscription = await worker?.pushManager.getSubscription();
    if (subscription) await updateOwnPushLocale(api, getAppLocale(), own, subscription);
  });
  localeUpdate = update.catch(() => { /* A later app refresh can try again. */ });
  return update;
}

/** A server restart need not fire a browser 'online' event. Reuse successful board and automation
 * refreshes to retry a failed sync, without polling or touching other devices. */
export function watchPushLanguage(sync: () => Promise<void>, host: EventTarget = window) {
  let active = true;
  const attempt = () => {
    host.removeEventListener('anthill-server-available', attempt);
    void sync().catch(() => {
      if (active) host.addEventListener('anthill-server-available', attempt, { once: true });
    });
  };
  host.addEventListener('online', attempt);
  attempt();
  return () => {
    active = false;
    host.removeEventListener('online', attempt);
    host.removeEventListener('anthill-server-available', attempt);
  };
}
