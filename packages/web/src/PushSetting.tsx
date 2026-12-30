import { useEffect, useRef, useState } from 'react';
import type { Api } from './api.ts';
import { getAppLocale, ui } from './i18n.ts';
import { automationErrorText } from './automationText.ts';
import { SettingRow } from './SettingRow.tsx';
import { browserPushCapability, ownPushRegistration, pushDeviceName, pushUnavailable, registeredPush, registerPushWorker, rememberPushRegistration, renewPushDevice, syncOwnPushLocale, usablePush, type PushRegistration } from './push.ts';
import './push.css';

const message = (error: unknown, fallback: string) => error instanceof Error && !(error instanceof DOMException) ? error.message : fallback;

export function PushSetting({ api }: { api: Api }) {
  const [capability, setCapability] = useState(browserPushCapability);
  const [own, setOwn] = useState(() => ownPushRegistration());
  const ownId = own?.id;
  const [state, setState] = useState<Awaited<ReturnType<Api['pushState']>>>();
  const [registration, setRegistration] = useState<ServiceWorkerRegistration>();
  const [subscription, setSubscription] = useState<PushSubscription | null>(null);
  const [loadError, setLoadError] = useState(''), [workerError, setWorkerError] = useState('');
  const [note, setNote] = useState(''), [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false), [retry, setRetry] = useState(0);
  const supported = !pushUnavailable({ ...capability, permission: undefined });
  const unavailable = pushUnavailable(capability, ui);
  const current = state?.devices.find(device => device.id === ownId);
  const key = state?.key ?? '';
  const on = !!current && registeredPush(own, subscription, key);
  const needsRenewal = !on || !usablePush(subscription, key);
  const attempted = useRef('');

  useEffect(() => {
    const update = () => setCapability(browserPushCapability());
    window.addEventListener('focus', update);
    return () => window.removeEventListener('focus', update);
  }, []);

  useEffect(() => {
    let here = true;
    setLoadError('');
    void api.pushState().then(value => { if (here) setState(value); }, error => {
      if (here) setLoadError(message(error, '알림 설정을 불러오지 못했습니다.'));
    });
    return () => { here = false; };
  }, [api, retry]);

  useEffect(() => {
    if (!supported) return;
    let here = true;
    setWorkerError('');
    void (async () => {
      try {
        const worker = await registerPushWorker(navigator.serviceWorker);
        const subscribed = await worker.pushManager.getSubscription();
        if (here) { setRegistration(worker); setSubscription(subscribed); }
      } catch {
        if (here) setWorkerError('이 브라우저에서 알림을 준비하지 못했습니다. Anthill을 브라우저에서 직접 열거나 다시 시도해 주세요.');
      }
    })();
    return () => { here = false; };
  }, [supported, retry]);

  async function remove(id: string) {
    await api.removePushDevice(id);
    setState(value => value && { ...value, devices: value.devices.filter(device => device.id !== id) });
    if (ownId === id) {
      remember(null);
      const subscribed = await registration?.pushManager.getSubscription();
      if (subscribed && !await subscribed.unsubscribe() && await registration?.pushManager.getSubscription()) {
        throw new Error('이 기기에서 구독을 지우지 못했습니다. 브라우저의 알림 설정을 확인해 주세요.');
      }
      setSubscription(null);
    }
  }

  function remember(device: PushRegistration | null) {
    setOwn(device);
    rememberPushRegistration(device);
  }

  async function register(manager: PushManager, key: string, previous?: string) {
    const locale = getAppLocale();
    const { device, subscribed } = await renewPushDevice(api, manager, key, current?.name ?? pushDeviceName(navigator, ui), previous, locale)
      .catch(async error => {
        // A failed renewal can still have removed the previous browser subscription.
        const existing = await manager.getSubscription().catch(() => undefined);
        if (existing !== undefined) setSubscription(existing);
        throw error;
      });
    remember({ id: device.id, endpoint: subscribed.endpoint });
    setSubscription(subscribed);
    if (locale !== getAppLocale()) void syncOwnPushLocale(api).catch(() => {});
    setState(value => value && { ...value, devices: [...value.devices.filter(other => other.id !== device.id && other.id !== previous), device] });
  }

  useEffect(() => {
    if (busy || !needsRenewal || unavailable || loadError || !current || capability.permission !== 'granted' || !registration || !key) return;
    const attempt = JSON.stringify([current.id, subscription?.endpoint, subscription?.expirationTime, key, retry]);
    if (attempted.current === attempt) return;
    attempted.current = attempt;
    run(() => register(registration.pushManager, key, current.id));
  }, [busy, needsRenewal, unavailable, loadError, current, capability.permission, registration, key, subscription, retry]);

  async function enable() {
    if (!registration || !state?.key) return;
    // Ask from the click handler while the browser still has the gesture.
    const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    setCapability(browserPushCapability());
    if (permission === 'denied') return;
    if (permission !== 'granted') throw new Error('알림을 받으려면 브라우저에서 허용을 선택해 주세요.');
    await register(registration.pushManager, state.key, current?.id);
  }

  async function test(id: string) {
    const result = await api.testPush(id);
    setState(await api.pushState());
    setNote(result.sent ? '시험 알림을 보냈습니다. 기기의 알림을 확인해 주세요.' : '시험 알림을 보내지 못했습니다. 기기 상태를 확인해 주세요.');
  }

  function run(action: () => Promise<void>) {
    setBusy(true);
    setNote('');
    setProblem('');
    void action().catch(error => setProblem(message(error, '알림 설정을 바꾸지 못했습니다. 브라우저의 알림 권한을 확인해 주세요.')))
      .finally(() => setBusy(false));
  }

  const hint = unavailable || (workerError && ui(workerError)) || (state && !state.key ? ui('서버의 알림 키를 읽을 수 없습니다. 서버 로그를 확인해 주세요.') :
    !registration && !loadError ? ui('이 기기의 알림을 준비하고 있습니다.') :
    current && !on ? ui('이 기기의 구독이 바뀌었습니다. 알림을 다시 켜 주세요.') : ui('승인을 기다리거나 문제가 생기면 알립니다. 완료 알림은 자동화마다 켭니다.'));

  return <section className="push-settings" aria-label={ui('웹 알림')}>
    <SettingRow name={ui('이 기기에서 알림 받기')} hint={hint}>
      <button type="button" className="push-toggle" role="switch" aria-label={ui('이 기기에서 알림 받기')} aria-checked={on}
        disabled={busy || !!loadError || (!on && (!!unavailable || !registration || !state?.key))}
        onClick={() => run(on ? () => remove(current!.id) : enable)} />
    </SettingRow>
    {state && on && <SettingRow name={ui('시험 알림 보내기')}>
      <button type="button" disabled={busy || !!unavailable || !state.key} onClick={() => run(() => test(current!.id))}>{ui('이 기기로 보내기')}</button>
    </SettingRow>}
    {(loadError || workerError) && <p className="push-message">{loadError && <span role="alert">{automationErrorText(loadError)}</span>}
      <button type="button" className="link-button" disabled={busy} onClick={() => setRetry(count => count + 1)}>{ui('다시 불러오기')}</button>
    </p>}
    {note && <p className="push-message" role="status">{ui(note)}</p>}
    {problem && <p className="push-message field-error" role="alert">{automationErrorText(problem)}</p>}
    {!!state?.devices.length && <div className="push-devices">
      <h4>{ui('등록된 기기')}</h4>
      <ul>{state.devices.map(device => <li key={device.id}>
        <div><strong>{device.name}</strong>{device.id === ownId && <span className="muted">{' · '+ui('이 기기')}</span>}
          {device.problem && <p className="push-device-problem">{ui(device.problem)}</p>}
        </div>
        <button type="button" className="ghost" disabled={busy} aria-label={ui('{0} 알림 등록 지우기',device.name)} onClick={() => run(() => remove(device.id))}>{ui('지우기')}</button>
      </li>)}</ul>
    </div>}
  </section>;
}
