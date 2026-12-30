import { speechLanguage } from '@aflow/core';
import { getAppLocale, getSpeechLocale, ui } from './i18n.ts';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { Identity } from './api.ts';
import { createSubmarineApi } from './submarineApi.ts';
import { keepConsent } from './submarineConsent.ts';
import { submarineLock } from './submarineLock.ts';
import { watchHand } from './submarineHand.ts';
import { silenceKey, watchWriting } from './submarineKeys.ts';
import { createSubmarineSession, type SessionBoard } from './submarineSession.ts';
import { createTalkSession } from './submarineTalk.ts';
import { createSubmarineVoice, voiceTransport } from './submarineVoice.ts';

let windowName: string | undefined;
/** One name for this window, kept over a reload when session storage is available. */
function windowId() {
  if (windowName) return windowName;
  try { windowName = sessionStorage.getItem('anthill.window') ?? undefined; }
  catch { /* A window can start without access to storage. */ }
  if (windowName) return windowName;
  windowName = crypto.randomUUID();
  try { sessionStorage.setItem('anthill.window', windowName); }
  catch { /* Keep this window's own UUID in memory until it closes. */ }
  return windowName;
}

/** For every board that is opened in this browser. */
const consent = keepConsent(() => localStorage, typeof window === 'undefined' ? undefined : window);

let cleaned = false;
/** Once, on a page that was just loaded again. */
function reloaded() {
  const again = !cleaned && (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type === 'reload';
  cleaned = true;
  return again;
}

/** The board whose open talk was closed just now. The board that takes its place reads it once, in the same turn or never. */
let closed: string | undefined;

/** Display updates redraw the view. An effective speech locale change also updates the recognizer. */
export function watchSubmarineLanguage(host: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>, change: (speechChanged: boolean) => void) {
  let speech = getSpeechLocale();
  const changed = () => {
    const next = getSpeechLocale(), was = speech;
    speech = next;
    change(was !== next);
  };
  host.addEventListener('anthill-language', changed);
  return () => host.removeEventListener('anthill-language', changed);
}

/** Submarine for the open board. board is read when it is needed, so it is always the board of now. */
export function useSubmarine({ flowId, identity, enabled, online, refresh, send }: { flowId: string; identity: Identity; enabled: boolean; online: boolean; refresh: () => Promise<boolean>; send?: typeof fetch }) {
  const board = useRef<() => SessionBoard>(() => ({ id: flowId, rev: 0, nodes: [], ready: false }));
  const reread = useRef(refresh);
  reread.current = refresh;
  const sending = useRef(send);
  sending.current = send;
  const [offer, setOffer] = useState<{ reason?: string }>();
  const { actor, token, editor, desktop } = identity;
  const pen = useRef<ReturnType<typeof watchWriting>>(undefined), hand = useRef<ReturnType<typeof watchHand>>(undefined);
  /** The server offers the talk that goes on. Kept from board to board, so that only the first answer of a page changes the session. */
  const [talk, setTalk] = useState(false);
  const ask = useCallback<typeof fetch>((...given) => (sending.current ?? fetch)(...given), []);
  const api = useMemo(() => createSubmarineApi({ actor, token, editor, desktop }, windowId(), ask), [flowId, actor, token, editor, desktop]);
  const session = useMemo(() => {
    const who = { actor, token, editor, desktop }, create = talk ? createTalkSession : createSubmarineSession;
    return create({ api, consent, inputLocale: () => speechLanguage(getSpeechLocale()), textLocale: getAppLocale, lock: submarineLock, board: () => board.current(), refresh: () => reread.current(), writing: () => pen.current?.writing() ?? false,
      hand: { held: () => hand.current?.held() ?? false, during: (from, to) => hand.current?.during(from, to) ?? false },
      voice: (events) => createSubmarineVoice({ ...events, transport: voiceTransport(who, () => api.session?.session_id, ask) }) });
  }, [api, talk]);
  const latest = useRef(session);
  latest.current = session;
  const view = useSyncExternalStore(session.subscribe, session.view);
  const discovery = useRef<{ api: typeof api; complete: boolean; online: boolean }>(undefined);
  useEffect(() => {
    if (!enabled) {
      discovery.current = undefined;
      setOffer(undefined);
      return;
    }
    const previous = discovery.current;
    const check = previous?.api === api ? previous : { api, complete: false, online };
    discovery.current = check;
    if (check !== previous) setOffer(undefined);
    const wentOffline = check.online && !online;
    check.online = online;
    if (check.complete || wentOffline) return;

    let live = true;
    const idle = () => { const { on, starting } = latest.current.view(); return !on && !starting; };
    void api.status(flowId).then((status) => {
      if (!live) return;
      check.complete = true;
      // Left over from before a reload, when turning it off did not get through. A tab that was copied has nothing to clean up.
      if (reloaded() && status.active?.here && idle()) void api.start(flowId).then(() => { if (idle()) return api.stop(); }).catch(() => {});
      setTalk(!!status.talk);
      if (status.enabled) setOffer({ reason: status.available || status.reason === 'busy' ? undefined : status.message ?? ui('이 보드에서는 쓸 수 없습니다.') });
    }, () => {});
    return () => { live = false; };
  }, [api, flowId, enabled, online]);
  useEffect(() => {
    pen.current = watchWriting(window); hand.current = watchHand(window);
    return () => { pen.current?.off(); hand.current?.off(); };
  }, []);
  const listening = view.on && (view.mic !== 'off' || !!view.luna?.thinking);
  useEffect(() => listening ? silenceKey(window, () => session.view().mic !== 'off' || !!session.view().luna?.thinking, session.stop) : undefined, [listening, session]);
  // Nobody is listened to on a page that cannot be seen. It is turned on again by hand.
  useEffect(() => {
    const hide = () => { if (document.hidden) session.hush(); };
    document.addEventListener('visibilitychange', hide);
    return () => document.removeEventListener('visibilitychange', hide);
  }, [session]);
  useEffect(() => watchSubmarineLanguage(window, session.languageChanged), [session]);
  // After a break in the connection the server may have ended the session.
  useEffect(() => { if (online) void session.recheck(); }, [online, session]);
  const told = useRef<typeof api>(undefined);
  useEffect(() => {
    // React cleans up the board before ahead of this, but after drawing: while drawing it would be too early to ask.
    const from = closed;
    closed = undefined;
    if (from !== undefined && from !== flowId) told.current = api;
    // StrictMode disposes of the new session once and runs this again, and the talk may take its place, so it is the board that remembers being told.
    if (told.current === api) session.moved();
    const leave = () => session.leave();
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      if (!session.dispose()) return;
      closed = flowId;
      queueMicrotask(() => { closed = undefined; });
    };
  }, [session]);
  return { offer, session, view, board };
}
