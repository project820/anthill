import type { SpeechLocale } from '@aflow/core';
import type { Identity } from './api.ts';
import { getAppLocale, getSpeechLocale, ui } from './i18n.ts';
import { openMicrophone as openReal, pcm16, SAMPLE_RATE, type Microphone, type OpenMicrophone } from './submarineAudio.ts';

/*
 * Speech for Submarine. It is turned on once and then listens on and on: words arrive while they are being
 * spoken and nobody presses anything between two sentences. They are recognised on this Mac by the Anthill server.
 * It never falls back to another recogniser. When it does not work, the notice says why and typing goes on.
 */
/** about: the time is a guess, good for the order of the words and not for what was pointed at. */
export interface VoiceWord { text: string; from: number; to: number; about?: true }
export interface VoiceModel { name: string; version: number | string }
/** Times are on the clock of performance.now(), so that words can be matched with where the wand was. */
interface Spoken { utterance: number; text: string; startedAt: number; endedAt: number; words: VoiceWord[] }
/** by: whether the chosen model had the last word, and which one, or the draft was kept. */
export interface Heard extends Spoken { by?: 'final' | 'draft'; model?: VoiceModel; /** The recogniser of macOS stood in for the chosen model this once. */ instead?: true }
/** All that was said so far. It may still change: good for pointing and for showing, never for saving. */
export interface VoicePartial extends Spoken { rev: number; /** How many words from the front stayed the same since the last time. */ settled: number }
export type VoicePhase = 'off' | 'starting' | 'on';
export interface VoiceView { phase: VoicePhase; muted: boolean; speaking: boolean; /** 0 to 1, in steps. */ level: number; partial: string; notice?: string; code?: string; /** What the last sentence was heard by. Nothing: the recogniser of macOS. */ model?: VoiceModel }
export type VoiceState = { ready: true } | { ready: false; code: string; reason: string };

/** What the server says. Times are milliseconds of sound since the start. */
export type SpeechEvent =
  | { type: 'start'; utterance: number; at: number }
  | { type: 'partial'; utterance: number; rev: number; text: string; words: VoiceWord[]; settled: number; from: number; to: number }
  | { type: 'end'; utterance: number; at: number }
  | { type: 'heard'; utterance: number; text: string; words: VoiceWord[]; from: number; to: number; by?: 'final' | 'draft'; model?: VoiceModel; instead?: true }
  | { type: 'nothing'; utterance: number };

export class VoiceError extends Error { constructor(message: string, readonly status = 0, readonly code?: string) { super(message); } }
export interface VoiceTransport {
  state(): Promise<VoiceState>;
  start(signal: AbortSignal): Promise<{ id: string; sampleRate: number }>;
  /** One at a time, seq counting from 0. */
  send(id: string, seq: number, pcm: Int16Array, signal: AbortSignal): Promise<SpeechEvent[]>;
  cancel(id: string): void;
  /** Bind a microphone to the preferences and Submarine seat that were current when it opened. */
  capture?(): { transport: VoiceTransport; current: () => boolean };
}
export interface VoiceEvents {
  /** When provided, checked at every capture and transmission boundary. */
  canListen?(): boolean;
  onSpeechStart?(event: { utterance: number; startedAt: number }): void;
  onPartial?(event: VoicePartial): void;
  onSpeechEnd?(event: { utterance: number; endedAt: number }): void;
  /** At most once for an utterance. */
  onHeard?(event: Heard): void;
  /** What had started came to nothing: a noise, a mute, a break. */
  onNothing?(event: { utterance: number }): void;
}
export interface SubmarineVoice {
  view(): VoiceView;
  subscribe(listener: () => void): () => void;
  /** Whether this Mac can do it. Never touches the microphone. */
  check(): Promise<VoiceState>;
  /** Once, when Submarine is turned on: this is what opens the microphone. */
  start(): Promise<void>;
  /** Rebinds an open microphone, or refreshes a readiness notice without opening it. */
  reset?(): Promise<void>;
  /** After reconnecting, retry a failed readiness check without opening the microphone. */
  recheckReadiness?(): Promise<void>;
  /** Drops what is being said and hears nothing until it is taken back. */
  mute(on: boolean): void;
  /** Space, stop, leaving. The microphone closes now, nothing arrives afterwards and it does not come back by itself. */
  cancel(): void;
  dispose(): void;
}

const PIECE = SAMPLE_RATE / 10, MOST_WAITING = SAMPLE_RATE * 4, AGAIN_MS = 10_000;
type Notice = () => string;
type CaptureView = Omit<VoiceView, 'notice'> & { notice?: Notice };
const typeInstead = (message: string): Notice => () => ui('{0} 글로 입력해 주세요.', ui(message));
function why(error: unknown): Notice {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return typeInstead('마이크 사용이 허용되지 않았습니다.');
  if (name === 'NotFoundError') return typeInstead('마이크를 찾지 못했습니다.');
  if (name === 'NotReadableError') return typeInstead('마이크를 열지 못했습니다. 다른 앱이 마이크를 쓰고 있는지 확인해 주세요.');
  if (name === 'NotSupportedError') return typeInstead('이 화면에서는 마이크를 쓸 수 없습니다.');
  return typeInstead(error instanceof VoiceError && error.message || '음성 입력을 하지 못했습니다.');
}
const off: CaptureView = { phase: 'off', muted: false, speaking: false, level: 0, partial: '' };

export function createSubmarineVoice({ transport, openMicrophone = openReal, now = () => performance.now(), ...on }: VoiceEvents & {
  transport: VoiceTransport; openMicrophone?: OpenMicrophone; now?: () => number;
}): SubmarineVoice {
  /** One listening of the server. A mute or a break ends it, while the microphone stays. */
  interface Capture { transport: VoiceTransport; current?: () => boolean; ready?: true }
  interface Take { stop: AbortController; capture: Capture; id?: string; seq: number; sending: boolean; parts: Float32Array[]; size: number; got: number; marks: { end: number; at: number }[]; first: number }
  interface Open { take?: Take; microphone?: Microphone; opening?: Promise<Microphone>; broke: number; capture: Capture }
  const bind = (): Capture => ({ transport, ...transport.capture?.() });
  const authorized = () => on.canListen?.() !== false;
  let view = off, open: Open | undefined, count = 0;
  // After a readiness failure, keep checking locale changes even once the notice clears.
  let readiness: 'idle' | 'failed' | 'ready' = 'idle';
  let checking: { result: ReturnType<typeof checkReadiness>; retry?: boolean } | undefined;
  /** Utterances that have started and not come to an end. */
  const going = new Set<number>(), listeners = new Set<() => void>();
  const show = (next: Partial<CaptureView>) => {
    const changed = { ...view, ...next };
    if ((Object.keys(changed) as (keyof CaptureView)[]).every((key) => changed[key] === view[key])) return;
    view = changed;
    for (const listener of listeners) listener();
  };

  function drop(mine: Open) {
    const { take } = mine;
    mine.take = undefined;
    if (!take) return;
    take.stop.abort(); take.parts = [];
    if (take.id) take.capture.transport.cancel(take.id);
  }
  /** Tells that what was being said will not be finished. */
  function forget() {
    const lost = [...going];
    going.clear();
    show({ speaking: false, level: 0, partial: '' });
    for (const utterance of lost) on.onNothing?.({ utterance });
  }
  function end(notice?: Notice, code?: string, fromReadiness = false) {
    const old = open;
    open = undefined;
    checking = undefined;
    readiness = fromReadiness ? 'failed' : 'idle';
    going.clear();
    if (old) { old.microphone?.release(); drop(old); }
    if (old || notice || view.notice) show({ ...off, notice, code, model: undefined });
  }
  function current(mine: Open, capture = mine.capture) {
    if (open !== mine || mine.capture !== capture) return false;
    if (!authorized()) {
      if (open === mine) end();
      return false;
    }
    if (capture.current?.() === false) {
      end(() => ui('음성 입력 지역이나 세션이 바뀌었습니다. 다시 켜 주세요.'), 'speech_locale_changed');
      return false;
    }
    return true;
  }
  function failed(mine: Open, capture: Capture, error: unknown) {
    if (current(mine, capture)) end(why(error), error instanceof VoiceError ? error.code : undefined);
  }

  async function listen(mine: Open, capture: Capture) {
    if (!current(mine, capture) || !capture.ready || view.muted || mine.take) return;
    const take: Take = mine.take = { stop: new AbortController(), capture, seq: 0, sending: false, parts: [], size: 0, got: 0, marks: [], first: count };
    let opened: Awaited<ReturnType<VoiceTransport['start']>>;
    try { opened = await capture.transport.start(take.stop.signal); }
    catch (error) { if (mine.take !== take) return; throw error; }
    if (mine.take !== take || !current(mine, capture)) return capture.transport.cancel(opened.id);
    take.id = opened.id;
    if (opened.sampleRate !== SAMPLE_RATE) throw new DOMException('', 'NotSupportedError');
    void pump(mine, take);
  }

  function hear(mine: Open, samples: Float32Array) {
    const { take } = mine;
    if (!current(mine) || !take || view.muted) return;
    take.parts.push(samples); take.size += samples.length; take.got += samples.length;
    take.marks.push({ end: take.got / SAMPLE_RATE * 1000, at: now() });
    if (take.marks.length > 1200) take.marks.shift();
    show({ level: Math.ceil(Math.min(1, samples.reduce((most, value) => Math.max(most, Math.abs(value)), 0) * 2) * 5) / 5 });
    if (take.size > MOST_WAITING) return again(mine, take, new VoiceError('음성 인식이 밀리고 있습니다.', 409));
    void pump(mine, take);
  }

  async function pump(mine: Open, take: Take) {
    if (mine.take !== take || !current(mine, take.capture) || take.sending || !take.id || take.size < PIECE) return;
    take.sending = true;
    const pcm = pcm16(take.parts);
    take.parts = []; take.size = 0;
    try {
      const events = await take.capture.transport.send(take.id, take.seq++, pcm, take.stop.signal);
      for (const event of events) {
        if (mine.take !== take || !current(mine, take.capture)) return;
        tell(mine, take, event);
      }
    } catch (error) { return again(mine, take, error); }
    take.sending = false;
    void pump(mine, take);
  }

  /** Begins anew after a break, with the same microphone. One that breaks again at once is turned off. */
  function again(mine: Open, take: Take, error: unknown) {
    const { capture } = take;
    if (mine.take !== take || !current(mine, capture)) return;
    const { status, code } = error instanceof VoiceError ? error : { status: 0, code: undefined };
    if (status === 403 || status === 404 || status === 503 || code === 'shared' || code === 'stale_session' || code === 'speech_locale_changed' || now() - mine.broke < AGAIN_MS) return failed(mine, capture, error);
    mine.broke = now();
    drop(mine);
    forget();
    if (open !== mine) return;
    show({ notice: () => ui('방금 한 말을 놓쳤습니다. 다시 말해 주세요.') });
    listen(mine, capture).catch((error) => failed(mine, capture, error));
  }

  function tell(mine: Open, take: Take, event: SpeechEvent) {
    const active = () => mine.take === take && current(mine, take.capture);
    const utterance = take.first + event.utterance;
    // The clock of the sound and the clock of the screen drift apart, so each time goes by the piece it was in.
    const clock = (ms: number) => { const mark = take.marks.find((one) => one.end >= ms) ?? take.marks.at(-1); return mark ? mark.at - (mark.end - ms) : now(); };
    const spoken = (one: Extract<SpeechEvent, { type: 'partial' | 'heard' }>): Spoken => ({ utterance, text: one.text.trim(), startedAt: clock(one.from), endedAt: clock(one.to),
      words: one.words.map((word) => ({ ...word, from: clock(word.from), to: clock(word.to) })) });
    const newest = utterance === count;
    if (event.type === 'start') {
      count = utterance; going.add(utterance);
      show({ speaking: true, partial: '', notice: undefined });
      if (active()) on.onSpeechStart?.({ utterance, startedAt: clock(event.at) });
    } else if (event.type === 'partial') {
      if (newest) show({ partial: event.text });
      if (active()) on.onPartial?.({ ...spoken(event), rev: event.rev, settled: event.settled });
    } else if (event.type === 'end') {
      if (newest) show({ speaking: false });
      if (active()) on.onSpeechEnd?.({ utterance, endedAt: clock(event.at) });
    } else {
      going.delete(utterance);
      if (newest) show({ speaking: false, partial: '' });
      if (event.type === 'nothing') { if (active()) on.onNothing?.({ utterance }); return; }
      if (!active()) return;
      show({ model: event.model });
      if (active()) on.onHeard?.({ ...spoken(event), by: event.by ?? 'draft', ...(event.model && { model: event.model }), ...(event.instead && { instead: event.instead }) });
    }
  }

  async function checkReadiness(capture: Capture) {
    try {
      const state = await capture.transport.state();
      if (!state.ready) throw new VoiceError(state.reason, 503, state.code);
    } catch (error) {
      return { notice: why(error), code: error instanceof VoiceError ? error.code : undefined };
    }
  }

  async function prepare(mine: Open, capture: Capture) {
    if (!current(mine, capture)) return;
    const check = checking = { result: checkReadiness(capture) };
    const problem = await check.result;
    if (checking === check) checking = undefined;
    if (!current(mine, capture)) return;
    if (problem) return end(problem.notice, problem.code, true);
    capture.ready = true;
    try {
      // A changing recognizer shares the current device or the pending permission request.
      mine.opening ??= openMicrophone((samples) => hear(mine, samples), () => {
        if (current(mine)) end(typeInstead('마이크 연결이 끊겼습니다.'));
      }).then((microphone) => {
        if (open !== mine) microphone.release();
        else mine.microphone = microphone;
        return microphone;
      });
      const microphone = await mine.opening;
      if (!current(mine, capture)) return;
      if (view.muted) microphone.mute(true); else await listen(mine, capture);
      if (current(mine, capture)) show({ phase: 'on' });
    } catch (error) { failed(mine, capture, error); }
  }

  async function start() {
    if (open || !authorized()) return;
    checking = undefined;
    readiness = 'idle';
    const capture = bind(), mine: Open = open = { broke: -Infinity, capture };
    show({ ...off, phase: 'starting', notice: undefined, code: undefined, model: undefined });
    await prepare(mine, capture);
  }

  async function refreshReadiness(retry = false) {
    if ((readiness === 'idle' && !checking) || !authorized()) return;
    const capture = bind();
    const check = checking = { result: checkReadiness(capture), retry };
    show({ notice: undefined, code: undefined, model: undefined });
    const problem = await check.result;
    if (checking !== check) return;
    checking = undefined;
    if (!authorized() || capture.current?.() === false) return;
    readiness = problem ? 'failed' : 'ready';
    if (problem) show(problem);
  }

  async function recheckReadiness() {
    const check = checking;
    // Let a request from before the reconnect finish, and share any retry already in flight.
    if (check) {
      await check.result;
      if (check.retry || checking) return;
    }
    if (!open && readiness === 'failed') await refreshReadiness(true);
  }

  async function reset() {
    const mine = open;
    if (!mine) return refreshReadiness();
    const capture = mine.capture = bind();
    mine.broke = -Infinity;
    drop(mine);
    show({ phase: 'starting', notice: undefined, code: undefined, model: undefined });
    forget();
    if (current(mine, capture)) await prepare(mine, capture);
  }

  function mute(quiet: boolean) {
    const mine = open;
    if (!mine || !current(mine) || view.muted === quiet) return;
    const { capture } = mine;
    mine.microphone?.mute(quiet);
    show({ muted: quiet, notice: undefined });
    if (quiet) { drop(mine); forget(); }
    // Before the permission there is nothing to listen to yet.
    else if (mine.microphone) listen(mine, capture).catch((error) => failed(mine, capture, error));
  }

  return {
    view: () => ({ ...view, notice: view.notice?.() }),
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    check: async () => {
      const state = await transport.state();
      return state.ready ? state : { ...state, reason: ui(state.reason) };
    },
    start, reset, recheckReadiness, mute, cancel: () => end(),
    dispose() { end(); listeners.clear(); },
  };
}

/** session: the number of the Submarine session this window holds now. Sound has no room for it in the body, so it goes in a header. */
export function voiceTransport(identity: Identity, session: () => string | undefined, send: typeof fetch = (...given) => fetch(...given), speechLocale: () => SpeechLocale = getSpeechLocale): VoiceTransport {
  const one = (id: string) => '/' + encodeURIComponent(id);

  function requests(seat: () => string | undefined, locale: () => SpeechLocale): VoiceTransport {
    async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
      const all = new Headers({ 'x-submarine-session': seat() ?? '', 'x-anthill-speech': locale(), 'x-anthill-locale': getAppLocale() });
      if (!identity.editor) all.set('x-anthill-desktop', '1');
      if (identity.token) all.set(identity.editor ? 'x-editor-token' : 'x-human-token', identity.token);
      if (init.body) all.set('content-type', 'application/octet-stream');
      let response: Response;
      try { response = await send('/api/submarine/voice' + path, { ...init, headers: all, redirect: 'error', referrerPolicy: 'same-origin' }); }
      catch (error) { if (init.signal?.aborted) throw error; throw new VoiceError('서버에 연결할 수 없습니다.'); }
      const result = await response.json().catch(() => null);
      if (!response.ok || result === null) throw new VoiceError(
        typeof result?.error === 'string' ? result.error : '음성 입력을 하지 못했습니다.', response.status,
        typeof result?.code === 'string' ? result.code : undefined,
      );
      return result as T;
    }
    return {
      state: () => call<VoiceState>('/state'),
      start: (signal) => call('/start', { method: 'POST', signal }),
      send: async (id, seq, pcm, signal) => (await call<{ events: SpeechEvent[] }>(one(id) + '/audio?seq=' + seq, { method: 'POST', body: pcm as Int16Array<ArrayBuffer>, signal })).events,
      // keepalive: it is also sent while the page is closing.
      cancel: (id) => { void call(one(id) + '/cancel', { method: 'POST', keepalive: true }).catch(() => {}); },
    };
  }

  return {
    ...requests(session, speechLocale),
    capture() {
      const seat = session(), locale = speechLocale();
      return { transport: requests(() => seat, () => locale), current: () => session() === seat && speechLocale() === locale };
    },
  };
}
