import {
  SUBMARINE_CONTEXT_SCOPE, SUBMARINE_DIALOGUE_SCOPE, SUBMARINE_TALK_SCOPE, parseSubmarineContextResult, parseSubmarineDialogueRequest, parseSubmarineDialogueResult,
  type AgentBlock, type AgentCommand, type AgentProposal, type AgentReceipt, type FlowDoc, type SubmarineCode,
  type SubmarineContextRequest, type SubmarineContextResult, type SubmarineDialogueRequest, type SubmarineDialogueResult, type SubmarineStatus, type TalkEvent, type TalkOpened, type TalkStatus, type TalkWords,
} from '@aflow/core';
import { languageHeaders, ui } from './i18n.ts';
import type { Identity } from './api.ts';

export class SubmarineError extends Error {
  constructor(readonly code: SubmarineCode, message: string, readonly status = 0, /** Why an edit stays: what was added to it later. */ readonly blocked: AgentBlock[] = []) { super(message); }
}
export type SubmarineRequestLanguage = ReturnType<typeof languageHeaders>;
export type SubmarineLayout = { id: string; x: number; y: number }[];
export interface SubmarineSession { session_id: string; flow_id: string; epoch: number; replaced: boolean }
export type SubmarineApi = ReturnType<typeof createSubmarineApi>;

type Status = TalkStatus & { enabled: boolean };
const stopped = () => new SubmarineError('stale_epoch', ui('중단한 작업입니다.'));
const consent = () => new SubmarineError('consent', ui('이 보드와 대화 모델의 전송에 다시 동의해 주세요.'));

/**
 * The proposal, once it is known to answer this very request: the server binds the board, the request it read and what it
 * worked out. This finds answers that were mixed up or changed. It does not prove who the server is.
 */
async function boundProposal(flowId: string, wire: string, answer: unknown): Promise<AgentProposal> {
  try {
    const { binding, ...proposal } = answer as AgentProposal & { binding?: unknown };
    if (typeof binding === 'string') {
      const bytes = new TextEncoder().encode(JSON.stringify(['submarine-proposal-v1', flowId, JSON.parse(wire), proposal]));
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      if (binding === Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')) return proposal;
    }
  } catch { /* What cannot be checked is not shown either. */ }
  throw new SubmarineError('invalid', ui('받은 미리보기가 요청한 내용과 맞는지 확인하지 못해 보이지 않습니다. 보드는 그대로입니다. 다시 말해 주세요.'));
}

/**
 * The places on screen, for a board that still arranges itself: they are saved with the next edit so that nothing jumps.
 * Boards with groups are read differently by the canvas and go without.
 */
export function shownLayout(stored: FlowDoc, shown: FlowDoc): SubmarineLayout | undefined {
  if (stored.flow.arrange === 'free' || stored.nodes.some((node) => node.kind === 'group')) return;
  const places = new Map(shown.nodes.map((node) => [node.id, node]));
  const layout = stored.nodes.map(({ id }) => ({ id, x: Math.round(places.get(id)?.x ?? NaN), y: Math.round(places.get(id)?.y ?? NaN) }));
  return layout.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y)) ? layout : undefined;
}

/** Reads JSON lines as they come. on says whether that was the last one: nobody waits for the connection to end as well. */
async function eachLine(response: Response, on: (event: TalkEvent) => Promise<boolean>): Promise<void> {
  const reader = response.body!.getReader(), decoder = new TextDecoder();
  let rest = '';
  try {
    for (;;) {
      const { value, done } = await reader.read(), lines = (rest + decoder.decode(value, { stream: !done })).split('\n');
      rest = done ? '' : lines.pop()!;
      for (const line of lines) if (line.trim() && await on(JSON.parse(line))) return;
      if (done) return;
    }
  } finally { void reader.cancel().catch(() => {}); }
}

const names = new Map<string, Promise<string>>();
/**
 * A copied tab starts with the window name of the first, and would end its session. The name belongs to the page that holds
 * its lock, which the browser takes back however the page ends. wait: a page that is just being reloaded still holds it.
 */
export function ownWindow(id: string, locks: Pick<LockManager, 'request'> | undefined = globalThis.navigator?.locks, wait = 1000): Promise<string> {
  const known = names.get(id);
  if (known || !locks) return known ?? Promise.resolve(id);
  const own = new Promise<string>((done) => {
    const late = new AbortController(), timer = setTimeout(() => late.abort(), wait);
    locks.request('anthill-window-' + id, { signal: late.signal }, () => { clearTimeout(timer); done(id); return new Promise<void>(() => {}); }).catch(() => done(crypto.randomUUID()));
  });
  names.set(id, own);
  return own;
}

/** One window's way to the server. It keeps the session and the number of the work that is going on. */
export function createSubmarineApi(identity: Identity, windowId: string, send: typeof fetch = (...given) => fetch(...given)) {
  const name = ownWindow(windowId);
  let session: SubmarineSession | undefined;
  let running = new AbortController();
  let scope: { session: SubmarineSession; chosen?: { model?: string } } | undefined;
  let allowed: { model?: string } | undefined, asking: AbortController | undefined;
  let statusOrder = 0;
  /** The session and the model that the person agreed to talk with. number: tells one opening from the next. */
  type Talk = { session: SubmarineSession; model: string; number?: number };
  let talking: Talk | undefined, opening: Talk | undefined;
  const offers = new Map<string, { order: number; value: Status }>();

  function revoke() {
    allowed = undefined;
    asking?.abort();
  }

  function question(signal: AbortSignal) {
    const previous = asking, mine = asking = new AbortController();
    const ended = AbortSignal.any([running.signal, mine.signal, signal]);
    previous?.abort();
    return ended;
  }

  function offeredModel(flowId: string) {
    const status = offers.get(flowId)?.value;
    return status?.enabled && status.available ? status.dialogue?.model : undefined;
  }

  async function call<T>(flowId: string, path: string, body?: unknown, { signal, keepalive, bound, language = languageHeaders(), lines }: { signal?: AbortSignal; keepalive?: boolean; bound?: boolean; language?: SubmarineRequestLanguage; lines?: (event: TalkEvent) => Promise<boolean> } = {}): Promise<T> {
    const headers = new Headers({ ...language, 'x-actor': /^[\x20-\x7e]+$/.test(identity.actor) ? identity.actor : encodeURIComponent(identity.actor) });
    if (!identity.editor) headers.set('x-anthill-desktop', '1');
    if (identity.token) headers.set(identity.editor ? 'x-editor-token' : 'x-human-token', identity.token);
    if (body !== undefined) headers.set('content-type', 'application/json');
    if (bound) headers.set('x-submarine-proposal', '1');
    // As it goes out: whoever holds the command may change it before the answer comes.
    const wire = body === undefined ? undefined : JSON.stringify(body);
    let response: Response, result: any;
    try {
      response = await send('/api/flows/' + encodeURIComponent(flowId) + '/submarine' + path, { method: body === undefined ? 'GET' : 'POST', headers, signal, keepalive,
        redirect: 'error', referrerPolicy: 'same-origin', body: wire });
      if (response.ok && lines) { await eachLine(response, lines); return undefined as T; }
      result = await response.json();
    } catch (error) {
      if (error instanceof SubmarineError && !signal?.aborted) throw error;
      throw signal?.aborted ? stopped() : new SubmarineError('offline', ui('서버에 연결할 수 없습니다. 서버가 켜져 있는지 확인해 주세요.'));
    }
    if (response.ok) {
      if (!bound) return result as T;
      try { return await boundProposal(flowId, wire!, result) as T; }
      finally { if (signal?.aborted) throw stopped(); }
    }
    const code: SubmarineCode = result?.code ?? (response.status === 403 ? 'forbidden' : response.status === 404 ? 'disabled' : 'invalid');
    if (!signal?.aborted && (code === 'stale_session' || code === 'shared') &&
        session?.session_id === (body as { session_id?: string } | undefined)?.session_id) session = undefined;
    throw new SubmarineError(code, result?.error ?? ui('요청을 처리하지 못했습니다.'), response.status, result?.blocked);
  }

  /** A request that belongs to the work of now. Once that is interrupted its answer counts for nothing, however late it comes. */
  async function during<T>(path: string, body: object, signal = running.signal, bound = false, language?: SubmarineRequestLanguage): Promise<T> {
    if (!session) throw new SubmarineError('stale_session', ui('서브마린이 꺼져 있습니다.'));
    const own = session, { epoch } = own;
    const current = () => session === own && own.epoch === epoch;
    try {
      const result = await call<T>(own.flow_id, path, { session_id: own.session_id, epoch, ...body }, { signal, bound, language });
      if (!current()) throw stopped();
      return result;
    } catch (error) {
      throw own.epoch === epoch ? error : stopped();
    }
  }

  /** An event counts only for the work it was asked for. A preview has to answer the very request it names. */
  async function talkSay({ text, points, layout, rev, card }: TalkWords, on: (event: TalkEvent) => void, signal: AbortSignal, language?: SubmarineRequestLanguage): Promise<void> {
    const own = session, agreed = talking;
    if (!own) throw new SubmarineError('stale_session', ui('서브마린이 꺼져 있습니다.'));
    if (agreed?.session !== own) throw consent();
    const { epoch, session_id, flow_id } = own, current = () => session === own && own.epoch === epoch && talking === agreed;
    const ended = AbortSignal.any([running.signal, signal]);
    let over = false;
    try {
      await call(flow_id, '/talk/say', { session_id, epoch, consent: SUBMARINE_TALK_SCOPE, model: agreed.model, open: agreed.number, text, ...(points && { points }), ...(layout && { layout }), ...(rev !== undefined && { rev }), ...(card && { card }) }, { signal: ended, language, lines: async (event) => {
        if (event.type === 'proposal') {
          const { request } = event;
          if (request.session_id !== session_id || request.epoch !== epoch) throw stopped();
          event = { ...event, proposal: { ...await boundProposal(flow_id, JSON.stringify(request), event.proposal), binding: event.proposal.binding } };
        }
        if (!current() || ended.aborted) throw stopped();
        if (event.type === 'error') throw new SubmarineError(event.code, event.message);
        if (event.type === 'done') over = true;
        on(event);
        return over;
      } });
    } catch (error) {
      if (!current() || ended.aborted) throw stopped();
      if (error instanceof SubmarineError && error.code === 'consent') talking = undefined;
      throw error;
    }
    if (!over) throw new SubmarineError('offline', ui('답을 받는 중에 연결이 끊겼습니다. 다시 말해 주세요.'));
  }

  return {
    get session(): Readonly<SubmarineSession> | undefined { return session; },

    /**
     * Whether the board and the final words may go to the model of the conversation. Call it with true only after the
     * person chose so, knowing what is sent and to which model. It holds for the session that is on and no longer.
     */
    allowContext(on: boolean, model?: string): void {
      if (!on) return revoke();
      if (!session || scope?.session !== session) throw new SubmarineError('stale_session', ui('서브마린이 꺼져 있습니다.'));
      if (model !== undefined && (!model.trim() || offeredModel(session.flow_id) !== model)) throw consent();
      if (scope.chosen && (scope.chosen.model !== model || (model !== undefined && !allowed))) throw consent();
      scope.chosen ??= { model };
      allowed = scope.chosen;
    },

    /** Opens the talk with the model. Call it only after the person agreed to what is sent and to whom. */
    async talkOpen(model: string, number?: number): Promise<TalkOpened> {
      const own = session, mine = opening = own && { session: own, model, number };
      talking = undefined;
      if (own && offers.get(own.flow_id)?.value.talk?.model !== model) throw consent();
      const opened = await during<TalkOpened>('/talk/open', { consent: SUBMARINE_TALK_SCOPE, model, open: number });
      if (mine && opening === mine && session === own) talking = mine;
      return opened;
    },
    /** Tells the server that this window is still there. It closes a talk that nobody is at. */
    async talkAlive(number?: number): Promise<void> { await during('/talk/alive', { open: number }); },
    /** Says something. Resolves when the answer is over. Every event goes to on in its order. */
    talkSay,
    /** Takes the consent back. Here it holds at once. Asked again it asks the server again, and never closes a later talk. */
    async talkClose(number?: number): Promise<void> {
      if (number === undefined || opening?.number === number) opening = talking = undefined;
      if (session) await call(session.flow_id, '/talk/close', { session_id: session.session_id, epoch: session.epoch, open: number }, { keepalive: true });
    },

    /** Asks what was meant. Nothing is saved: an edit in the answer goes to propose like any other. A new question drops the one before. */
    async context(request: SubmarineContextRequest, signal: AbortSignal): Promise<SubmarineContextResult> {
      if (session && (!allowed || scope?.session !== session || allowed.model !== undefined))
        throw new SubmarineError('consent', ui('보드 내용을 문맥 모델에 보내도록 먼저 켜 주세요.'));
      const ended = question(signal);
      const result = await during<unknown>('/context', { consent: SUBMARINE_CONTEXT_SCOPE, request }, ended);
      if (ended.aborted) throw stopped();
      try { return parseSubmarineContextResult(result); }
      catch { throw new SubmarineError('model', ui('문맥 모델의 답을 읽지 못했습니다. 다시 말해 주세요.')); }
    },

    /** Only the agreed session and model can send a dialogue request. Its response must answer the same bundle. */
    async dialogue(request: SubmarineDialogueRequest, model: string, signal: AbortSignal): Promise<SubmarineDialogueResult> {
      const own = session, agreement = allowed;
      if (!own || scope?.session !== own) throw new SubmarineError('stale_session', ui('서브마린이 꺼져 있습니다.'));
      const { epoch } = own;
      const current = () => session === own && own.epoch === epoch && allowed === agreement && offeredModel(own.flow_id) === model;
      if (agreement?.model !== model || !current()) throw consent();
      if (signal.aborted) throw stopped();
      let sent: SubmarineDialogueRequest;
      try { sent = parseSubmarineDialogueRequest(request); }
      catch { throw new SubmarineError('invalid', ui('보낼 대화의 형식이 올바르지 않습니다.')); }
      const ended = question(signal);
      if (ended.aborted || !current()) throw stopped();
      let raw: unknown;
      try {
        raw = await during('/dialogue', { consent: SUBMARINE_DIALOGUE_SCOPE, model, request: sent }, ended);
      } catch (error) {
        if (ended.aborted || allowed !== agreement) throw stopped();
        if (error instanceof SubmarineError && (error.code === 'consent' || error.code === 'disabled')) revoke();
        throw error;
      }
      if (ended.aborted || !current()) throw stopped();
      try {
        const result = parseSubmarineDialogueResult(raw);
        if (result.model === model && result.rev === sent.rev && result.v === sent.v &&
            result.to.length === sent.now.length && result.to.every((id, i) => id === sent.now[i].id)) return result;
      } catch { /* Treat malformed and unrelated replies alike. */ }
      throw new SubmarineError('model', ui('대화 모델의 답을 확인하지 못했습니다. 다시 말해 주세요.'));
    },

    /** Whether this board can be used. A server without Submarine says enabled: false and nothing is drawn. */
    async status(flowId: string): Promise<Status> {
      const order = ++statusOrder;
      let value: Status;
      try { value = { enabled: true, ...await call<SubmarineStatus>(flowId, '?' + new URLSearchParams({ window_id: await name })) }; }
      catch (error) {
        if (!(error instanceof SubmarineError)) throw error;
        if (error.code === 'disabled') value = { enabled: false, available: false, reason: 'disabled' };
        else if (error.code === 'forbidden') value = { enabled: true, available: false, reason: 'forbidden', message: error.message };
        else throw error;
      }
      const seen = offers.get(flowId);
      if (seen && seen.order > order) return seen.value;
      offers.set(flowId, { order, value });
      if (session?.flow_id === flowId && allowed?.model !== undefined && offeredModel(flowId) !== allowed.model) revoke();
      return value;
    },

    /** Turns Submarine on for a board. After a reload this is called again: work from before the reload is dropped. */
    async start(flowId: string, { takeOver = false } = {}): Promise<SubmarineSession> {
      revoke();
      scope = undefined;
      running.abort();
      running = new AbortController();
      const { signal } = running;
      const window_id = await name;
      const started = await call<Omit<SubmarineSession, 'flow_id'>>(flowId, '/start', { window_id, take_over: takeOver }, { signal });
      if (signal.aborted) throw stopped();
      session = { ...started, flow_id: flowId };
      scope = { session };
      return session;
    },

    /** Works an edit out and shows it. Nothing is saved. A new proposal replaces the one before. An answer to anything else is refused. */
    propose(command: AgentCommand, baseRev: number, { layout, requestId = crypto.randomUUID(), language }: { layout?: SubmarineLayout; requestId?: string; language?: SubmarineRequestLanguage } = {}) {
      return during<AgentProposal>('/propose', { request_id: requestId, base_rev: baseRev, command, ...(layout && { layout }) }, undefined, true, language);
    },

    /** Saves what was shown, once the person has agreed to it by the button or by saying so. Calling it again for the same proposal saves nothing twice. */
    confirm({ proposal_id, digest }: Pick<AgentProposal, 'proposal_id' | 'digest'>, language?: SubmarineRequestLanguage) {
      return during<AgentReceipt>('/confirm', { proposal_id, digest }, undefined, false, language);
    },

    /** Drops a proposal and goes on with the same work, as when another target was pointed at. */
    async withdraw({ proposal_id }: Pick<AgentProposal, 'proposal_id'>): Promise<void> {
      await during('/withdraw', { proposal_id });
    },

    /**
     * Stops the work at once. Here everything counts as stopped before the server answers.
     * saved holds what had already reached the board.
     */
    async interrupt(): Promise<{ saved: AgentReceipt[] }> {
      running.abort();
      running = new AbortController();
      if (!session) return { saved: [] };
      const { flow_id, session_id } = session, epoch = session.epoch++;
      return call(flow_id, '/interrupt', { session_id, epoch }, { keepalive: true });
    },

    /** Turns Submarine off and gives the board back to other programs. */
    async stop(): Promise<void> {
      revoke();
      scope = undefined;
      running.abort();
      running = new AbortController();
      const ended = session;
      session = undefined;
      if (ended) await call(ended.flow_id, '/stop', { session_id: ended.session_id }, { keepalive: true });
    },
  };
}
