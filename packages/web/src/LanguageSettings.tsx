import { useEffect, useRef, useState } from 'react';
import { appLocales, isAppLocale, isSpeechLocale, languageNames, speechLanguage, speechLocales, type AppLocale, type SpeechLocale } from '@aflow/core';
import { ApiError, type Api, type SpeechModel } from './api.ts';
import { getAppLocale, getSpeechChoice, getSpeechLocale, setAppLocale, setSpeechLocale, ui, useLanguage } from './i18n.ts';
import { SettingRow } from './SettingRow.tsx';

export function AppLanguage({ disabled, showLoadError }: { disabled?: boolean; showLoadError?: boolean }) {
  const locale = useLanguage();
  const [failedLocale, setFailedLocale] = useState<AppLocale>();
  useEffect(() => { setFailedLocale(undefined); }, [locale]);
  return <>
    <select className="app-language" aria-label={ui('앱 언어')} value={locale} disabled={disabled}
      onChange={({ currentTarget: { value } }) => {
        if (!isAppLocale(value)) return;
        setFailedLocale(undefined);
        const choice = setAppLocale(value);
        if (showLoadError && choice) void choice.then(loaded => { if (loaded === false) setFailedLocale(locale); });
      }}>
      {appLocales.map(code => <option value={code} lang={code} key={code}>{languageNames[code]}</option>)}
    </select>
    {showLoadError && failedLocale === locale && <p className="field-error" role="status">{ui('언어를 불러오지 못했습니다. 다시 선택해 주세요.')}</p>}
  </>;
}

const speechName = (code: SpeechLocale) => languageNames[speechLanguage(code)] + ' · ' + code.slice(-2);

// Use the language of the surrounding sentence in prose. The menus always show the native names.
const spokenLanguage = (code: SpeechLocale) => new Intl.DisplayNames(getAppLocale(), { type: 'language', languageDisplay: 'standard' }).of(code) ?? speechName(code);

export function LanguageSettings({ api, human }: { api: Api; human: boolean }) {
  useLanguage();
  return <>
    <SettingRow name={ui('앱 언어')} hint={ui('화면과 AI 답변, 새 노드에 적용합니다. 기존 글은 그대로 둡니다.')}>
      <AppLanguage showLoadError />
    </SettingRow>
    <SettingRow name={ui('음성 입력')} hint={ui('서브마린에서 말할 언어를 고릅니다.')}>
      <select aria-label={ui('음성 입력')} value={getSpeechChoice() ?? ''}
        onChange={({ currentTarget: { value } }) => { if (isSpeechLocale(value)) setSpeechLocale(value); else if (!value) setSpeechLocale(); }}>
        <option value="">{ui('앱 언어와 동일')}</option>
        {speechLocales.map(code => <option key={code} lang={code} value={code}>{speechName(code)}</option>)}
      </select>
    </SettingRow>
    {human && <SpeechOffer api={api} />}
  </>;
}

// Check on the first board and in settings. Later new boards only ask after a change.
export function SpeechOffer({ api, compact = false, initialCheck = !compact, onDismiss }: { api: Api; compact?: boolean; initialCheck?: boolean; onDismiss?: () => void }) {
  const language = useLanguage(), locale = getSpeechLocale();
  const [choice, remember] = useState({ language, locale, offer: initialCheck });
  if (choice.language !== language || choice.locale !== locale) {
    remember({ language, locale, offer: true });
    return null;
  }
  return choice.offer ? <ModelStatus key={language + ':' + locale} api={api} locale={locale} compact={compact} onDismiss={onDismiss} /> : null;
}

function ModelStatus({ api, locale, compact, onDismiss }: { api: Api; locale: SpeechLocale; compact: boolean; onDismiss?: () => void }) {
  const [model, setModel] = useState<SpeechModel>();
  const [again, refresh] = useState(0);
  const [confirming, confirm] = useState(false), [dismissed, dismiss] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [selected, choose] = useState<SpeechLocale>(), [released, setReleased] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null), decline = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (confirming) decline.current?.focus();
  }, [confirming]);
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    void api.speechModel(controller.signal).then(state => {
      if (!controller.signal.aborted && (!state.enabled || state.locale === locale)) {
        setModel(state); choose(undefined); confirm(false);
      }
    }, (e: Error) => {
      if (!controller.signal.aborted && !(e instanceof ApiError && e.status === 403)) setError(e.message);
    });
    return () => controller.abort();
  }, [api, locale, again]);
  useEffect(() => {
    if (!model?.enabled || !model.owner || model.ready || model.code !== 'installing' || dismissed) return;
    const timer = window.setTimeout(() => refresh(n => n + 1), 5000);
    return () => clearTimeout(timer);
  }, [model, dismissed]);
  const retry = <button type="button" className="link-button" onClick={() => refresh(n => n + 1)}>{ui('다시 확인')}</button>;
  if (dismissed || !model?.enabled || !model.owner) return !dismissed && error ? <p role="status">{error} {retry}</p> : null;
  if (model.ready) return compact && !confirming ? null :
    <p className="speech-offer" role="status">{ui('{0} 음성 입력을 사용할 수 있습니다.', spokenLanguage(locale))}</p>;
  const { target, code } = model;
  const candidates = code === 'reservation' ? model.releasable?.filter(value => value !== locale && isSpeechLocale(value)) : undefined;
  const release = code === 'reservation' && selected && candidates?.includes(selected) ? selected : undefined;
  async function accept() {
    if (!confirming || busy || locale !== getSpeechLocale() || (!release && code !== 'model')) return;
    setBusy(true); setError(''); setReleased(false);
    try {
      if (release) {
        await api.releaseSpeechReservation(locale, release, target);
        choose(undefined); confirm(false); setReleased(true); setModel(undefined); refresh(n => n + 1);
        return;
      }
      const result = await api.installSpeechModel(locale, target);
      setModel(result);
      if (result.enabled && !result.ready) confirm(false);
    } catch (e) {
      setError(e instanceof ApiError && e.status === 403 ? ui('이 창에서 사용할 수 없는 기능입니다.') : (e as Error).message);
      if (release && e instanceof ApiError && e.status === 409) confirm(false);
    } finally { setBusy(false); }
  }
  const cancel = () => { confirm(false); setError(''); requestAnimationFrame(() => trigger.current?.focus()); };
  return <div className="speech-offer" onKeyDown={event => {
    if (confirming && !busy && event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); cancel();
    }
  }}>
    {released && <p role="status">{ui('예약을 해제했습니다. 설치하려면 다시 확인하세요.')}</p>}
    {code === 'model' || !!candidates?.length ? <>
      {code === 'model' ? <p role="status">{busy ? ui('음성 모델을 설치하고 있습니다. 글로 계속할 수 있습니다.') :
        confirming ? ui('{0} 음성 모델을 {1}에 설치합니다.', spokenLanguage(locale), target) :
        ui('{0} 음성 입력에는 모델이 필요합니다.', spokenLanguage(locale))}</p>
      : confirming && release ? <p role="status">{busy ? ui('예약을 해제하고 있습니다.') :
        ui('{0}에서 {1} 모델의 유지 예약을 해제합니다. 나중에 다시 받아야 할 수 있습니다.', target, spokenLanguage(release))}</p>
      : <><p role="status">{model.reason} {ui('글로 계속할 수 있습니다.')} {retry}</p>
        <label className="speech-release">{ui('해제할 Anthill 예약')}
          <select value={release ?? ''} onChange={({currentTarget:{value}}) => { choose(isSpeechLocale(value) ? value : undefined); setError(''); }}>
            <option value="">{ui('음성 모델 선택')}</option>
            {candidates?.map(value => <option key={value} value={value} lang={value}>{speechName(value)}</option>)}
          </select>
        </label></>}
      {!busy && (confirming ? <>
        <div className="speech-actions">
          <button type="button" ref={decline} onClick={cancel}>{ui('취소')}</button>
          <button type="button" className="primary" onClick={() => void accept()}>{ui(release ? '예약 해제' : '설치')}</button>
        </div>
      </> : <div className="speech-actions">
        <button type="button" ref={trigger} className="link-button" disabled={code !== 'model' && !release} onClick={() => { setReleased(false); confirm(true); }}>{ui(code === 'model' ? '설치 안내' : '예약 해제 확인')}</button>
        {compact && <button type="button" className="link-button" onClick={() => { dismiss(true); onDismiss?.(); }}>{ui('나중에')}</button>}
      </div>)}
    </> : <p role="status">{model.reason} {ui('글로 계속할 수 있습니다.')} {retry}</p>}
    {error && <p className="field-error" role="alert">{error}</p>}
  </div>;
}
