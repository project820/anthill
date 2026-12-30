import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { release } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { isSpeechLocale, type SpeechLocale } from '@aflow/core';
import { ApiError } from './errors.ts';
import { childEnvironment, runProcess } from './process.ts';
import { SAMPLE_RATE, SpeechStream, type FinalRecord, type SpeechEvent, type VoiceFinal, type VoiceText } from './submarine-speech.ts';

/*
 * Speech for Submarine, recognised by macOS on this Mac. There is no other recogniser to fall back to:
 * where it does not work the reason is said and the person types. Sound stays in memory and is never logged.
 */
export type VoiceStateCode = keyof typeof REASONS;
export type VoiceState =
  | { ready: true }
  | { ready: false; code: 'reservation'; reason: string; releasable?: SpeechLocale[] }
  | { ready: false; code: Exclude<VoiceStateCode, 'reservation'>; reason: string; releasable?: never };
export interface VoiceEngine {
  state(locale?: SpeechLocale): Promise<VoiceState>;
  install?(locale: SpeechLocale): Promise<VoiceState>;
  releaseReservation?(desired: SpeechLocale, selected: SpeechLocale, mayRelease?: () => boolean): Promise<boolean>;
  open(locale?: SpeechLocale): VoiceReader;
}
/** Hears one piece after another without starting anew for each. */
export interface VoiceReader {
  /** Signed 16-bit little-endian samples, mono, 16 kHz. */
  hear(pcm: Buffer): Promise<VoiceText>;
  close(): void;
}
/**
 * A model that has the last word on each utterance. What open gives keeps to one version until it is closed, and
 * answers undefined where there is none or it failed: then the words of the engine above count.
 */
export interface FinalReader { final(pcm: Buffer, signal?: AbortSignal): Promise<VoiceFinal | undefined>; close(): void }
export interface FinalSource { open(): FinalReader }

/** Five seconds: a window sends about a tenth of one, and more when it was held up. */
export const MOST_PIECE_BYTES = SAMPLE_RATE * 2 * 5;
const AHEAD_MS = 8000, WAIT_MS = 70, HEAR_MS = 10_000;

const REASONS = {
  system: '음성 입력은 macOS 26 이상에서만 됩니다.',
  tools: '음성 도우미를 만들 Xcode 명령줄 도구가 이 Mac에 없습니다.',
  device: '이 Mac에서는 선택한 언어의 음성 인식을 지원하지 않습니다.',
  model: '이 Mac에 선택한 음성 모델이 설치되어 있지 않습니다.',
  failed: '음성 도우미를 준비하지 못했습니다.',
  installing: '음성 모델을 설치 중입니다. 잠시 뒤 다시 확인해 주세요.',
  reservation: '이 Mac의 음성 모델 예약 한도에 도달했습니다.',
  releasing: '음성 모델 예약을 해제 중입니다. 잠시 뒤 다시 시도해 주세요.',
  install: '음성 모델을 설치하지 못했습니다. 다시 시도해 주세요.',
};
const no = (code: VoiceStateCode): VoiceState => ({ ready: false, code, reason: REASONS[code] });
const DEFAULT_LOCALE: SpeechLocale = 'ko-KR';
const SPEECH_HEADER = 'x-anthill-speech';
export function voiceLocale(value: unknown, fallback?: SpeechLocale): SpeechLocale {
  if (value === undefined && fallback !== undefined) return fallback;
  if (!isSpeechLocale(value)) throw new ApiError(400, '지원하지 않는 음성 입력 지역입니다.', { code: 'speech_locale' });
  return value;
}
const source = fileURLToPath(new URL('./submarine-voice.swift', import.meta.url));

/** The helper gives the exact BCP 47 tag that Apple reserved. Validate the region before keeping it. */
function reservationTag(value: unknown, locale: SpeechLocale): string | undefined {
  if (typeof value !== 'string') return;
  try {
    const { language, region } = new Intl.Locale(value);
    if (language + '-' + region === locale) return value;
  } catch { /* The helper did not return a locale. */ }
}

interface ReservationReceipt { tag: string }
interface BlockedInstallation { locale: SpeechLocale; offered: Map<SpeechLocale, ReservationReceipt> }

/** dir: where the helper built from submarine-voice.swift is kept. */
export function appleVoice(dir: string, { run = runProcess, supported = process.platform === 'darwin' && Number(release().split('.')[0]) >= 25 } = {}): VoiceEngine {
  let compiling: Promise<{ path: string } | { code: VoiceStateCode }> | undefined, helper = '';
  const checking = new Map<SpeechLocale, Promise<VoiceState>>();
  const installing = new Map<SpeechLocale, Promise<VoiceState>>();
  // A locale tag cannot prove ownership across a restart. Keep only this server's successful reserve calls.
  const receipts = new Map<SpeechLocale, ReservationReceipt>();
  let latestInstall: symbol | undefined, blocked: BlockedInstallation | undefined, releasing = false;

  async function compile(): Promise<{ path: string } | { code: VoiceStateCode }> {
    if (!supported) return { code: 'system' };
    const code = await readFile(source);
    const path = join(dir, 'helper-' + createHash('sha256').update(code).update(release() + process.arch).digest('hex').slice(0, 16));
    if (!existsSync(path)) {
      // Asked first: calling swiftc without the tools makes macOS open an installer window.
      const tools = await run(['/usr/bin/xcode-select', '-p'], { cwd: '/', timeoutMs: 5000 });
      if (tools.code !== 0) return { code: 'tools' };
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const part = path + '-' + randomUUID();
      try {
        const built = await run(['/usr/bin/xcrun', 'swiftc', '-O', '-swift-version', '5', '-parse-as-library', source, '-o', part], { cwd: dir, timeoutMs: 120_000 });
        if (built.code !== 0) return { code: 'failed' };
        await rename(part, path);
      } finally { await rm(part, { force: true }); }
    }
    return { path };
  }

  const prepare = () => compiling ??= compile().catch(() => ({ code: 'failed' as const })).then((result) => {
    if ('code' in result) compiling = undefined; else helper = result.path;
    return result;
  });

  async function inventory(action: 'check' | 'install', locale: SpeechLocale): Promise<VoiceState> {
    const built = await prepare();
    if ('code' in built) return no(built.code);
    const fallback = action === 'install' ? 'install' : 'failed';
    try {
      const result = await run([built.path, action, locale], { cwd: dir, timeoutMs: action === 'install' ? 600_000 : 15_000 });
      if (result.code !== 0) return no(fallback);
      const said = JSON.parse(result.stdout) as { ready?: unknown; code?: unknown; acquired?: unknown };
      const tag = action === 'install' && reservationTag(said.acquired, locale);
      if (tag) receipts.set(locale, { tag });
      if (said.ready === true) return { ready: true };
      return no(typeof said.code === 'string' && Object.hasOwn(REASONS, said.code) ? said.code as VoiceStateCode : fallback);
    } catch { return no(fallback); }
  }

  /** null means the limit cleared. An unreadable reply cannot authorize a release. */
  async function candidates(failure: BlockedInstallation): Promise<Map<SpeechLocale, ReservationReceipt> | null | undefined> {
    const known = [...receipts], { locale } = failure;
    try {
      const result = await run([helper, 'reservations', locale, ...known.map(([, receipt]) => receipt.tag)], { cwd: dir, timeoutMs: 15_000 });
      if (result.code !== 0 || blocked !== failure) return;
      const response = JSON.parse(result.stdout) as { blocked?: unknown; reserved?: unknown; available?: unknown };
      const { reserved, available } = response;
      if (typeof response.blocked !== 'boolean' || !Array.isArray(reserved) || !Array.isArray(available)) return;
      const choices = new Map<SpeechLocale, ReservationReceipt>();
      for (const [selection, receipt] of known) {
        if (receipts.get(selection) !== receipt) continue;
        if (!reserved.includes(receipt.tag)) receipts.delete(selection);
        else if (selection !== locale && !installing.has(selection) && available.includes(receipt.tag)) choices.set(selection, receipt);
      }
      if (response.blocked) return choices;
      blocked = undefined;
      return null;
    } catch { return; }
  }

  async function offer(failure: BlockedInstallation, fallback: VoiceState): Promise<VoiceState> {
    if (releasing) return no('reservation');
    const choices = await candidates(failure);
    if (blocked !== failure || releasing) return fallback;
    failure.offered = choices ?? new Map();
    return { ready: false, code: 'reservation', reason: REASONS.reservation, releasable: [...failure.offered.keys()] };
  }

  return {
    state(locale = DEFAULT_LOCALE) {
      if (installing.has(locale)) return Promise.resolve(no('installing'));
      // Check again after each completed request: macOS can evict or install models independently.
      const pending = checking.get(locale);
      if (pending) return pending;
      const check = inventory('check', locale).then((state) => {
        const failure = blocked;
        if (failure?.locale !== locale) return state;
        if (!state.ready && state.code === 'model') return offer(failure, state);
        blocked = undefined;
        return state;
      }).finally(() => checking.delete(locale));
      checking.set(locale, check);
      return check;
    },
    install(locale) {
      const pending = installing.get(locale);
      if (pending) return pending;
      if (releasing) return Promise.resolve(no('releasing'));
      blocked = undefined;
      const attempt = latestInstall = Symbol();
      const installation = inventory('install', locale).then((state) => {
        if (latestInstall !== attempt || state.ready || state.code !== 'reservation') return state;
        return offer(blocked = { locale, offered: new Map() }, state);
      }).finally(() => installing.delete(locale));
      installing.set(locale, installation);
      return installation;
    },
    async releaseReservation(desired, selected, mayRelease = () => true) {
      const failure = blocked, proof = failure?.offered.get(selected);
      if (!failure || failure.locale !== desired || !proof || releasing || installing.has(desired) || installing.has(selected)) return false;
      releasing = true;
      try {
        const eligible = await candidates(failure);
        if (!mayRelease() || eligible?.get(selected) !== proof || blocked !== failure || installing.has(selected)) return false;
        // Consume the receipt before dispatch. A timeout cannot prove that macOS kept the reservation.
        receipts.delete(selected);
        blocked = undefined;
        const result = await run([helper, 'release', desired, proof.tag], { cwd: dir, timeoutMs: 15_000 });
        return result.code === 0 && JSON.parse(result.stdout) === true;
      } catch { return false; }
      finally { releasing = false; }
    },
    open: (locale = DEFAULT_LOCALE) => listen(helper, dir, locale),
  };
}

function listen(helper: string, cwd: string, locale: SpeechLocale): VoiceReader {
  const child = spawn(helper, ['listen', locale], { cwd, env: childEnvironment(), stdio: ['pipe', 'pipe', 'ignore'] });
  const failed = () => new ApiError(502, '말을 글로 옮기지 못했습니다.');
  let waiting: { done: (text: VoiceText) => void; fail: (error: Error) => void; timer: NodeJS.Timeout }[] = [], dead = false;
  const end = () => {
    if (dead) return;
    dead = true;
    child.kill('SIGKILL');
    for (const one of waiting) { clearTimeout(one.timer); one.fail(failed()); }
    waiting = [];
  };
  child.on('error', end); child.on('close', end); child.stdin.on('error', end);
  createInterface({ input: child.stdout }).on('line', (line) => {
    const one = waiting.shift();
    if (!one) return;
    clearTimeout(one.timer);
    try { one.done(JSON.parse(line) as VoiceText); } catch { one.fail(failed()); end(); }
  });
  return {
    hear: (pcm) => new Promise((done, fail) => {
      if (dead) return fail(failed());
      waiting.push({ done, fail, timer: setTimeout(end, HEAR_MS) });
      child.stdin.write(pcm.toString('base64') + '\n');
    }),
    close: end,
  };
}

interface Live {
  id: string; seat: string; locale: SpeechLocale; seq: number; busy: boolean; began: number; ms: number;
  stream: SpeechStream; reader: VoiceReader; events: SpeechEvent[]; stop: AbortController; timer: NodeJS.Timeout;
}
const over = () => new ApiError(409, '음성 듣기가 끝났습니다.');

/**
 * One person, one open microphone. It is started once and goes on over any number of utterances.
 * A seat is the Submarine session that the sound belongs to.
 */
export class SubmarineVoice {
  private live?: Live;
  private pending?: { seat: string; locale: SpeechLocale };
  private installing = new Map<SpeechLocale, Promise<VoiceState>>();
  private releasing?: SpeechLocale;
  /** Kept over a mute, so that one session never changes its model. */
  private last?: { seat: string; reader: FinalReader };
  private readonly quietMs: number;
  private readonly now: () => number;
  constructor(private engine: VoiceEngine, private options: {
    /** A window that sends nothing for so long is gone. */ quietMs?: number; now?: () => number; final?: FinalSource; onFinal?: (record: FinalRecord) => void;
  } = {}) {
    this.quietMs = options.quietMs ?? 10_000; this.now = options.now ?? (() => performance.now());
  }

  private inUse(locale: SpeechLocale): boolean {
    return this.live?.locale === locale || this.pending?.locale === locale || this.installing.has(locale);
  }

  private available(state: VoiceState): VoiceState {
    if (state.ready || state.code !== 'reservation' || !state.releasable) return state;
    return { ...state, releasable: state.releasable.filter((locale) => !this.inUse(locale) && this.releasing !== locale) };
  }

  async state(locale = DEFAULT_LOCALE): Promise<VoiceState> { return this.available(await this.engine.state(locale)); }

  /** The calling route must verify the owner's explicit consent for this locale. */
  install(locale: SpeechLocale): Promise<VoiceState> {
    voiceLocale(locale);
    const pending = this.installing.get(locale);
    if (pending) return pending;
    if (this.releasing) return Promise.resolve(no('releasing'));
    const installation = this.engine.install?.(locale);
    if (!installation) return Promise.resolve(no('install'));
    const result = installation.then((state) => this.available(state)).finally(() => this.installing.delete(locale));
    this.installing.set(locale, result);
    return result;
  }

  /** The calling route must verify consent for this exact pair. Recheck before letting the engine change it. */
  async releaseReservation(desired: SpeechLocale, selected: SpeechLocale, mayRelease: () => boolean = () => true): Promise<boolean> {
    if (!isSpeechLocale(desired) || !isSpeechLocale(selected) || desired === selected ||
      !this.engine.releaseReservation || this.releasing || this.inUse(selected) || this.installing.has(desired)) return false;
    this.releasing = selected;
    try {
      const latest = await this.engine.state(desired);
      if (!mayRelease() || latest.ready || latest.code !== 'reservation' || !latest.releasable?.includes(selected)) return false;
      return await this.engine.releaseReservation(desired, selected, mayRelease);
    } catch { return false; }
    finally { this.releasing = undefined; }
  }

  async start(seat: string, locale = DEFAULT_LOCALE, signal?: AbortSignal) {
    if (signal?.aborted) throw over();
    if (this.releasing === locale) throw new ApiError(409, REASONS.releasing, { code: 'releasing' });
    this.finish();
    if (this.last?.seat !== seat || locale !== DEFAULT_LOCALE) this.forget();
    const pending = this.pending = { seat, locale };
    try {
      const state = await this.state(locale);
      if (pending !== this.pending || signal?.aborted) throw over();
      if (!state.ready) throw new ApiError(503, state.reason, { code: state.code });
      // Northpole and the Korean speech heuristics are only used for Korean input.
      const { final, onFinal } = this.options;
      if (locale === DEFAULT_LOCALE && final && !this.last) this.last = { seat, reader: final.open() };
      const last = this.last;
      const reader = this.engine.open(locale), events: SpeechEvent[] = [];
      const live: Live = { id: randomUUID(), seat, locale, seq: 0, busy: false, began: this.now(), ms: 0, reader, events, stop: new AbortController(),
        stream: new SpeechStream((pcm) => reader.hear(pcm), (event) => events.push(event), last && { settle: (pcm, signal) => last.reader.final(pcm, signal), onFinal }, locale),
        timer: setTimeout(() => this.finish(live), this.quietMs) };
      live.timer.unref();
      this.live = live;
      return { id: live.id, sampleRate: SAMPLE_RATE };
    } finally {
      if (this.pending === pending) this.pending = undefined;
    }
  }

  /** The next piece of sound. Answers with what was made out since the last one. */
  async push(id: string, seat: string, seq: number, sound: AsyncIterable<Buffer>, window: AbortSignal, locale = DEFAULT_LOCALE): Promise<SpeechEvent[]> {
    const { live } = this;
    if (!live || live.id !== id || live.seat !== seat || live.busy || live.seq !== seq) throw over();
    if (live.locale !== locale) throw new ApiError(409, '음성 입력 지역이 바뀌었습니다. 다시 켜 주세요.', { code: 'speech_locale_changed' });
    live.busy = true; live.seq++;
    live.timer.refresh();
    const gone = () => this.finish(live), { signal } = live.stop;
    window.addEventListener('abort', gone, { once: true });
    let cut!: () => void;
    const stopped = new Promise<never>((_, reject) => { cut = () => reject(over()); });
    signal.addEventListener('abort', cut, { once: true });
    stopped.catch(() => {});
    try {
      if (window.aborted) throw over();
      const pcm = await Promise.race([this.read(sound, signal), stopped]);
      live.ms += pcm.length / 2 / SAMPLE_RATE * 1000;
      if (live.ms > this.now() - live.began + AHEAD_MS) throw new ApiError(429, '소리가 실제 시간보다 많이 들어왔습니다.');
      live.stream.push(pcm);
      // Words that are nearly there go with this answer, not with the next piece.
      await Promise.race([live.stream.settled(), new Promise((resolve) => setTimeout(resolve, WAIT_MS)), stopped]);
      if (signal.aborted) throw over();
      return live.events.splice(0);
    } catch (error) { this.finish(live); throw error; }
    finally {
      live.busy = false;
      window.removeEventListener('abort', gone);
      signal.removeEventListener('abort', cut);
    }
  }

  private async read(sound: AsyncIterable<Buffer>, signal: AbortSignal): Promise<Buffer> {
    const parts: Buffer[] = [];
    let size = 0;
    // What is too long is let through unkept: leaving it unread would break the next request on the same connection.
    for await (const part of sound) {
      if (signal.aborted) throw over();
      size += part.length;
      if (size > MOST_PIECE_BYTES) parts.length = 0; else parts.push(part);
    }
    if (size > MOST_PIECE_BYTES) throw new ApiError(413, '한 번에 보낸 소리가 너무 깁니다.');
    if (!size || size % 2) throw new ApiError(400, '소리의 형식이 올바르지 않습니다.');
    return Buffer.concat(parts);
  }

  cancel(id: string, seat: string, locale = DEFAULT_LOCALE) {
    if (this.live?.id === id && this.live.seat === seat && this.live.locale === locale) this.finish();
  }
  /** The session was stopped, closed or shared. A start that is still getting ready ends too. */
  end(seat: string) {
    if (this.pending?.seat === seat) this.pending = undefined;
    if (this.live?.seat === seat) this.finish();
    if (this.last?.seat === seat) this.forget();
  }
  close() { this.pending = undefined; this.finish(); this.forget(); }

  private forget() { const { last } = this; this.last = undefined; last?.reader.close(); }

  private finish(live = this.live) {
    if (live !== this.live) return;
    this.live = undefined;
    if (!live) return;
    clearTimeout(live.timer);
    live.stream.stop();
    live.events.length = 0;
    live.reader.close();
    live.stop.abort();
  }
}

interface VoiceContext { params: string[]; query: URLSearchParams; request: IncomingMessage; signal: AbortSignal }
/** seat: throws unless the request comes from the open Submarine session of a personal board, and names that session. */
export function submarineVoiceRoutes<C extends VoiceContext>(
  route: (method: string, pattern: RegExp, handle: (context: C) => unknown, human: 'board', raw?: boolean) => void,
  voice: SubmarineVoice, seat: (context: C) => string,
) {
  const localeOf = ({ request }: C) => voiceLocale(request.headers[SPEECH_HEADER], DEFAULT_LOCALE);
  const stillSeated = (context: C, mine: string) => { if (seat(context) !== mine) throw over(); };
  route('GET', /^\/submarine\/voice\/state$/, async (context) => {
    const mine = seat(context), state = await voice.state(localeOf(context));
    stillSeated(context, mine);
    return state;
  }, 'board');
  route('POST', /^\/submarine\/voice\/start$/, async (context) => {
    const mine = seat(context), locale = localeOf(context), capture = await voice.start(mine, locale, context.signal);
    try { stillSeated(context, mine); }
    catch (error) { voice.cancel(capture.id, mine, locale); throw error; }
    return capture;
  }, 'board');
  route('POST', /^\/submarine\/voice\/([^/]+)\/audio$/, async (context) => {
    const { params: [id], query, request, signal } = context, mine = seat(context), seq = /^\d+$/.test(query.get('seq') ?? '') ? Number(query.get('seq')) : -1;
    const events = await voice.push(id, mine, seq, request.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>, signal, localeOf(context));
    // The board may have been shared or the session replaced meanwhile.
    stillSeated(context, mine);
    return { events };
  }, 'board', true);
  route('POST', /^\/submarine\/voice\/([^/]+)\/cancel$/, (context) => { voice.cancel(context.params[0], seat(context), localeOf(context)); return { cancelled: true }; }, 'board');
}
