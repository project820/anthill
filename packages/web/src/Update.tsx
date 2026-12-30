import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { Api, UpdateState } from './api.ts';
import { localeTag } from '@aflow/core';
import { getAppLocale, ui, useLanguage } from './i18n.ts';
import { anchorPanel, useAnchoredPanel } from './popover.ts';
import { SettingRow } from './SettingRow.tsx';
import './update.css';

/** The settings looked just now: the button does not wait for its next turn. */
const LOOKED = 'anthill-update';
const EVERY_MS = 5 * 60_000, GIVE_UP_MS = 120_000;
const UNSAVED = '저장하거나 보내지 않은 글이 화면에 있습니다. 먼저 확인한 뒤 다시 눌러 주세요.';
/** The page is not taken away from somebody who is writing. */
const writing = () => {
  const at = document.activeElement;
  return (at instanceof HTMLInputElement || at instanceof HTMLTextAreaElement) && !!at.value || at instanceof HTMLElement && at.isContentEditable;
};
const when = (at: string | number) => new Date(at).toLocaleString(localeTag(getAppLocale()), { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** What to say about updates, for the settings. */
export function updateLine({ state, ready, error }: UpdateState): string {
  if (state === 'ready') return ready ? ui('{0} 버전을 받아 두었습니다. 위쪽의 ‘새 버전’을 누르면 다시 시작합니다.', when(ready.at)) : ui('새 버전을 받아 두었습니다.');
  if (state === 'preparing') return ui('새 버전을 받아 준비하고 있습니다. 그동안 그대로 쓰면 됩니다.');
  if (state === 'custom') return ui('직접 고치거나 아직 합치지 않은 버전이라 자동으로 바꾸지 않습니다.');
  if (state === 'returned') return ui('새 버전이 이 Mac에서 열리지 않아 이전 버전을 그대로 씁니다. 다음 버전이 나오면 다시 받습니다.');
  if (state === 'failed') return ui(error ?? '새 버전을 준비하지 못했습니다.');
  return ui('최신 버전입니다. 새 버전은 자동으로 받아 둡니다.');
}

/** Says that a new version waits. It is put in place only when somebody presses. Nothing shows until then. */
export function UpdateNote({ api, saving, mayLeave }: { api: Api; saving: boolean; /** Says on the board what is not saved yet, and then no. */ mayLeave: () => boolean }) {
  useLanguage();
  const [update, setUpdate] = useState<UpdateState>();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<'' | 'asked' | 'leaving'>('');
  const [note, setNote] = useState('');
  const leave = useRef(mayLeave); leave.current = mayLeave;
  const first = useRef<string | undefined>(undefined), trigger = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null), id = useId();
  useAnchoredPanel(open, trigger, panel, 300);
  const look = useCallback(async () => {
    const next = await api.update();
    first.current ??= next.version?.commit;
    setUpdate(next);
    return next;
  }, [api]);
  useEffect(() => {
    let timer = 0, over = false;
    const again = async () => {
      clearTimeout(timer);
      // An older server, or one that is starting, is asked again later.
      const next = document.hidden ? undefined : await look().catch(() => undefined);
      if (!over && next?.state !== 'off') timer = window.setTimeout(again, EVERY_MS);
    };
    const seen = () => { if (!document.hidden) void again(); };
    void again();
    document.addEventListener('visibilitychange', seen);
    window.addEventListener(LOOKED, seen);
    return () => { over = true; clearTimeout(timer); document.removeEventListener('visibilitychange', seen); window.removeEventListener(LOOKED, seen); };
  }, [look]);

  async function restart() {
    const from = update?.version?.commit, until = Date.now() + GIVE_UP_MS;
    if (!update?.ready) return;
    if (writing() || !leave.current()) { setNote(UNSAVED); return; }
    setStep('asked'); setNote('');
    try { await api.restartForUpdate(update.ready.commit, !!update.running); }
    catch (error) { setStep(''); setNote((error as Error).message); void look().catch(() => {}); return; }
    setStep('leaving');
    let away = false;
    while (Date.now() < until) {
      await new Promise((done) => setTimeout(done, 1000));
      const next = await api.update().catch(() => undefined);
      if (!next) { away = true; continue; }
      if (next.version?.commit !== from) { setUpdate(next); setStep(''); if (!writing() && leave.current()) window.location.reload(); return; }
      // It came back as it was.
      if (away) { setUpdate(next); setStep(''); setNote(next.state === 'returned' ? '새 버전이 이 Mac에서 열리지 않아 이전 버전을 그대로 씁니다. 다음 버전이 나오면 다시 받습니다.' : '새 버전으로 바꾸지 못해 이전 버전으로 다시 켰습니다. 보드는 그대로입니다.'); return; }
    }
    setStep(''); setNote('아직 다시 켜지지 않았습니다. 잠시 뒤 이 화면을 새로고침해 주세요.');
  }

  // Another window or device restarted it: this page is still the old one.
  const changed = !!first.current && !!update?.version && update.version.commit !== first.current;
  if (changed && !step) return <button type="button" className="update-note" title={ui('Anthill이 새 버전으로 바뀌었습니다. 이 화면만 새로 열면 됩니다.')} onClick={() => { if (leave.current()) window.location.reload(); }}>{ui('새 버전 · 새로고침')}</button>;
  if (update?.state !== 'ready' && !step && !note) return null;
  const running = update?.running ?? 0;
  return <>
    <button ref={trigger} type="button" className="update-note" aria-expanded={open} aria-haspopup="dialog" aria-controls={id} popoverTarget={id}>{ui(step ? '다시 시작하는 중' : '새 버전')}</button>
    <div ref={panel} id={id} className="update-popover update-panel" popover="auto" role={open ? 'dialog' : undefined} aria-label={ui('새 버전')}
      onBeforeToggle={(event) => { if (event.newState === 'open') { anchorPanel(trigger.current, panel.current, 300); void look().catch(() => {}); } }}
      onToggle={(event) => { setOpen(event.newState === 'open'); if (event.newState !== 'open' && !step) setNote(''); }}>
      {step ? <p role="status">{ui('새 버전으로 보드를 한 번 열어 본 뒤 다시 켭니다. 켜지면 이 화면이 저절로 새로 열립니다. 글을 쓰고 있으면 새로 열지 않고 단추로 알립니다.')}</p> : <>
        {update?.state === 'ready' && <>
          <p>{update.ready ? ui('{0} 버전을 받아 두었습니다.',when(update.ready.at)) : ui('새 버전을 받아 두었습니다.')} {ui('다시 시작하는 동안 잠시 끊기고, 저장된 보드는 그대로 남습니다.')}</p>
          {running > 0 && <p className="warning-text">{ui('실행 중인 보드 수: {0}. 지금 다시 시작하면 하던 단계가 끊깁니다. AI가 하던 단계는 켜진 뒤 처음부터 다시 합니다. 명령을 실행하던 단계는 결과를 직접 확인해야 이어집니다.',running)}</p>}
          {saving && <p className="muted" role="status">{ui('고친 내용을 저장하고 있습니다.')}</p>}
        </>}
        {note && <p className={update?.state === 'ready' ? 'field-error' : ''} role="alert">{ui(note)}</p>}
        <div className="update-buttons">
          <button type="button" popoverTarget={id} popoverTargetAction="hide">{ui(update?.state === 'ready' ? '나중에' : '닫기')}</button>
          {update?.state === 'ready' && <button type="button" className="primary" disabled={saving} onClick={() => void restart()}>{ui(running ? '끊고 다시 시작' : '지금 다시 시작')}</button>}
        </div>
      </>}
    </div>
  </>;
}

/** Which version runs, and a way to look for a newer one now. */
export function UpdateSetting({ api }: { api: Api }) {
  useLanguage();
  const [update, setUpdate] = useState<UpdateState>(), [busy, setBusy] = useState(true), [note, setNote] = useState('');
  const ask = useCallback((what: () => Promise<UpdateState>) => {
    setBusy(true); setNote('');
    return what().then(setUpdate, (error: Error) => setNote(error.message)).finally(() => { setBusy(false); window.dispatchEvent(new Event(LOOKED)); });
  }, []);
  useEffect(() => { void ask(api.update); }, [api, ask]);
  const words = !update ? ui(note || '확인하는 중입니다.') : update.state === 'off'
    ? ui('이렇게 켠 Anthill은 새 버전을 확인하지 않습니다. 자동 실행으로 켜면 새 버전을 받아 둡니다.')
    : busy && update.state !== 'preparing' ? ui('확인하는 중입니다.') : updateLine(update);
  return <>
    {update?.version && <SettingRow name={ui('지금 버전')} hint={when(update.version.at) + ' · ' + update.version.commit.slice(0, 7)} />}
    <SettingRow name={ui('새 버전')} hint={<span role="status">{words}</span>}>
      {update && !['off', 'custom'].includes(update.state) && <button type="button" disabled={busy} onClick={() => void ask(api.checkUpdate)}>{ui('지금 확인')}</button>}
    </SettingRow>
    {update && note && <p className="setting-note field-error" role="alert">{ui(note)}</p>}
  </>;
}
