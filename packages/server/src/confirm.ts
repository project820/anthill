import { randomBytes, randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { SERVER, confirmLabel, type ConfirmAbout, type ConfirmAsk, type ConfirmDevice, type ConfirmState, type ConfirmText, type RunDetail } from '@aflow/core';
import { invocationFrom } from './commands.ts';
import { ConfirmStore, type Device } from './confirm-store.ts';
import { ApiError, text } from './errors.ts';
import { isActive } from './execution.ts';
import type { Machines } from './machines.ts';
import { Touch, confirmationError, type TouchHelper } from './touch.ts';
import { checkPasskey, checkSignature, sha } from './webauthn.ts';

type Body = Record<string, unknown>;
type Ticket = { session: string; until: number };
type Question = Ticket & { text: string; about: string; scope?: string; answered?: string; window?: AbortController };
type Creation = Ticket & { origin: string; name: string; challenge: string };
export type Sure = (about: ConfirmAbout, scope?: string) => void;
export interface Confirmation {
  session: string;
  request: IncomingMessage;
  origin?: URL;
  signal: AbortSignal;
  owner: () => void;
  header: (name: string, value: string) => void;
}

const random = () => randomBytes(32).toString('base64url');
const digest = (s: string) => sha(s).toString('base64url');
const missing = () => confirmationError('missing');
const need = () => new ApiError(403, '먼저 승인 기기를 등록해 주세요.', { confirm: { needs: 'device' } });
const refused = () => new ApiError(403, '본인 확인에 실패했습니다.');
const changed = () => new ApiError(409, '승인 방문 또는 인자 해시가 일치하지 않습니다.');

export class Confirm {
  private readonly store: ConfirmStore;
  private readonly touch: Touch;
  private readonly asks = new Map<string, Question>();
  private readonly creations = new Map<string, Creation>();
  private readonly passes = new Map<string, Ticket>();
  private readonly enrolling = new Map<AbortController, string>();
  private revision = 0;
  constructor(dir: string, private readonly now: () => number, private readonly machines: Machines,
      private readonly notify: (name: string, added: boolean) => void, helper?: TouchHelper) {
    this.store = new ConfirmStore(dir, now);
    this.touch = new Touch(dir, { now, helper });
  }

  close() {
    for (const ask of this.asks.values()) ask.window?.abort();
    for (const stop of this.enrolling.keys()) stop.abort();
    this.asks.clear();
    this.store.close();
  }
  forget(session: string) {
    for (const [stop, owner] of this.enrolling) if (owner === session) stop.abort();
    for (const [id, ask] of this.asks) if (ask.session === session) this.drop(id);
    for (const all of [this.creations, this.passes]) for (const [id, entry] of all) if (entry.session === session) all.delete(id);
  }
  private drop(id: string) {
    this.asks.get(id)?.window?.abort();
    this.asks.delete(id);
  }
  private prune() {
    const now = this.now();
    for (const [id, ask] of this.asks) if (ask.until <= now) this.drop(id);
    for (const all of [this.creations, this.passes]) for (const [id, entry] of all) if (entry.until <= now) all.delete(id);
  }
  private here(ctx: Confirmation) {
    const { here, machines } = this.machines.list(ctx.request);
    // The tailnet always says which address asked. Only its word makes a page there this Mac.
    const machine = machines.find(m => m.id === here && (m.id !== SERVER || !ctx.origin || 'x-forwarded-for' in ctx.request.headers));
    if (machine) return { machine: machine.id, name: confirmLabel(machine.name), can: machine.id === SERVER || !!this.machines.touchLine(machine.id),
      added: Date.parse(machine.added_at ?? '') };
  }
  private view(device: Device, ctx: Confirmation, here?: string): ConfirmDevice {
    const { id, kind, name, machine, added_at, used_at } = device;
    const online = machine ? machine === SERVER || !!this.machines.touchLine(machine) : device.host === ctx.origin?.hostname;
    return { id, kind, name, online, ...(machine && here === machine && { here: true }),
      added_at: new Date(added_at).toISOString(), ...(used_at != null && { used_at: new Date(used_at).toISOString() }) };
  }
  state(ctx: Confirmation): ConfirmState {
    const here = this.here(ctx), devices = this.store.devices().map(d => this.view(d, ctx, here?.machine));
    const open = this.store.opened()?.end;
    const first = !devices.length && here && here.machine !== SERVER ? this.store.first(here.added) : undefined;
    return { devices, add: open ? 'first' : devices.length ? 'known' : here?.machine === SERVER || first ? 'first' : 'closed',
      ...((open || first) && { open_until: open ?? first }), ...(here && { here: { name: here.name, machine: here.machine, can: here.can } }),
      passkey: !!ctx.origin };
  }
  private question(about: ConfirmAbout) {
    const id = 'q_' + randomBytes(24).toString('base64url'), until = this.now() + 360_000;
    const value: ConfirmText = { v: 1, app: 'anthill', server: this.store.server, id, until, about };
    return { id, until, text: JSON.stringify(value) };
  }
  private room(session: string) {
    const own = [...this.asks].filter(([, ask]) => ask.session === session);
    if (own.length < 10 && this.asks.size < 100) return;
    const oldest = (own.length >= 10 ? own : [...this.asks]).find(([, ask]) => !ask.window);
    if (!oldest) throw confirmationError('paused');
    this.drop(oldest[0]);
  }

  sure(ctx: Confirmation, about: ConfirmAbout, scope?: string) {
    ctx.owner();
    this.prune();
    const { session, request } = ctx, all = this.store.devices();
    if (scope) scope = digest(scope);
    if (about.kind === 'pass') {
      const pass = request.headers['x-anthill-pass'];
      if (!all.length || typeof pass === 'string' && this.passes.get(digest(pass))?.session === session) return;
    }
    if (!all.length) throw need();
    const id = request.headers['x-anthill-confirm'], serialized = JSON.stringify(about);
    if (typeof id === 'string') {
      const ask = this.asks.get(id);
      if (ask?.answered && ask.session === session && ask.about === serialized && ask.scope === scope && all.some(d => d.id === ask.answered)) {
        this.drop(id);
        if (about.kind === 'pass') {
          const value = 'c_' + random();
          this.passes.set(digest(value), { session, until: this.now() + 43_200_000 });
          ctx.header('x-anthill-pass', value);
        }
        return;
      }
    }
    this.room(session);
    const q = this.question(about);
    this.asks.set(q.id, { session, until: q.until, text: q.text, about: serialized, scope });
    const local = this.here(ctx)?.machine;
    const ways = all.map(d => {
      const { id, name, kind, here, online } = this.view(d, ctx, local);
      return { device: id, name, kind, here, online: !!online, ...(d.credential && { credential: d.credential }) };
    });
    const confirm: ConfirmAsk = { id: q.id, about, until: q.until, challenge: digest(q.text), ways };
    throw new ApiError(403, '승인 기기에서 확인해 주세요.', { confirm });
  }

  private ask(ctx: Confirmation, id: string) {
    const ask = this.asks.get(id);
    if (!ask || ask.session !== ctx.session) throw missing();
    if (this.now() >= ask.until) { this.drop(id); throw confirmationError('timeout'); }
    return ask;
  }
  withdraw(ctx: Confirmation, id: string) {
    this.ask(ctx, id);
    this.drop(id);
    return { ok: true };
  }
  private async mac(machine: string, id: string, value: string, make: boolean, signal: AbortSignal, before: () => void) {
    const trusted = this.store.devices().find(d => d.machine === machine)?.public;
    try {
      if (machine === SERVER) {
        const result = await this.touch.ready();
        if ('code' in result) throw confirmationError(result.code);
        before();
        return await (make ? this.touch.enroll(value, signal, trusted) : this.touch.sign(value, signal, trusted!));
      }
      if (!this.machines.online(machine)) throw missing();
      const line = this.machines.touchLine(machine);
      if (!line) throw confirmationError('old');
      const ready = await this.machines.ask<{ ready?: true; code?: string }>(machine, 'touch.ready', {}, 130_000);
      if (!ready.ready) throw confirmationError(ready.code);
      if (this.machines.touchLine(machine) !== line) throw missing();
      before();
      const close = () => { void this.machines.ask(machine, 'touch.close', { id }).catch(() => {}); };
      signal.addEventListener('abort', close, { once: true });
      try {
        const answer = await this.machines.ask<{ public?: string; signature: string }>(machine, 'touch', { id, text: value, make, trusted }, 75_000);
        if (this.machines.touchLine(machine) !== line) throw missing();
        return answer;
      } finally { signal.removeEventListener('abort', close); }
    } catch (error) {
      if (!(error instanceof ApiError)) throw confirmationError('failed');
      const fallback = error.status === 409 ? 'missing' : error.status === 504 ? 'timeout' : 'failed';
      throw confirmationError(error.details.code ?? fallback);
    }
  }
  async answer(ctx: Confirmation, id: string, kind: string, body: Body) {
    const ask = this.ask(ctx, id);
    if (ask.answered) throw missing();
    if (ask.window) throw confirmationError('busy');
    const device = this.store.devices().find(d => d.kind === kind && (kind === 'mac' ? d.id === body.device : d.credential === body.credential));
    if (!device) throw missing();
    if (kind === 'mac') {
      const stop = ask.window = new AbortController(), signal = AbortSignal.any([ctx.signal, stop.signal]);
      const current = () => {
        if (signal.aborted || this.ask(ctx, id) !== ask) throw confirmationError('cancelled');
        ctx.owner();
      };
      try {
        const reply = await this.mac(device.machine!, id, ask.text, false, signal, current);
        current();
        checkSignature(ask.text, device.public, reply.signature);
      } finally { delete ask.window; }
    } else {
      if (!ctx.origin || device.host !== ctx.origin.hostname) throw missing();
      checkPasskey(ctx.origin, digest(ask.text), body, device.public);
    }
    this.store.used(device.id);
    ask.answered = device.id;
    return { ok: true };
  }

  invited(flow: string, name: string) { return this.store.invited(flow, name); }

  private changed(device: Device, added: boolean) {
    this.revision++;
    for (const id of this.asks.keys()) this.drop(id);
    this.passes.clear();
    try { this.notify(device.name, added); } catch { /* A notification cannot undo enrollment. */ }
  }
  remove(ctx: Confirmation, id: string) {
    const device = this.store.devices().find(d => d.id === id);
    if (!device) throw missing();
    this.sure(ctx, { kind: 'device.remove', id, name: device.name });
    this.store.remove(id);
    this.changed(device, false);
    return { ok: true };
  }
  private save(ctx: Confirmation, row: Device, permit?: number) {
    this.store.add(row, permit);
    this.changed(row, true);
    return { device: this.view(row, ctx, this.here(ctx)?.machine) };
  }
  async add(ctx: Confirmation, body: Body) {
    this.prune();
    if (body.kind === 'passkey') {
      if (!ctx.origin) throw refused();
      const all = this.store.devices(), session = ctx.session;
      if (!all.length && !this.store.opened()) throw need();
      const name = confirmLabel(text(body.name, 'name').trim()), id = random(), challenge = random();
      const own = [...this.creations].filter(([, c]) => c.session === session);
      if (own.length >= 3) this.creations.delete(own[0][0]);
      this.creations.set(id, { session, name, challenge, origin: ctx.origin.origin, until: this.now() + 300_000 });
      return { creation: { id, challenge, rp: { id: ctx.origin.hostname, name: 'Anthill' },
        user: { id: digest(this.store.server), name: 'Anthill', displayName: 'Anthill' },
        exclude: all.filter(d => d.host === ctx.origin!.hostname).map(d => d.credential!) } };
    }
    const here = this.here(ctx);
    if (body.kind !== 'mac' || !here) throw missing();
    if (!here.can) throw confirmationError('old');
    const { machine, name } = here, revision = this.revision, state = this.state(ctx), permit = this.store.opened()?.end;
    const about: ConfirmAbout = { kind: 'device.add', device: 'mac', machine, name };
    if (state.add === 'closed') throw need();
    if (state.add === 'known') this.sure(ctx, about);
    const q = this.question(about), stop = new AbortController(), signal = AbortSignal.any([ctx.signal, stop.signal]);
    this.enrolling.set(stop, ctx.session);
    const current = () => {
      if (signal.aborted) throw confirmationError('cancelled');
      ctx.owner();
      const next = this.state(ctx);
      if (this.now() >= q.until || revision !== this.revision || next.add !== state.add || next.open_until !== state.open_until ||
          !next.here?.can || next.here.machine !== machine || next.here.name !== name) throw missing();
    };
    try {
      const reply = await this.mac(machine, q.id, q.text, true, signal, current);
      if (!('public' in reply) || typeof reply.public !== 'string') throw missing();
      checkSignature(q.text, reply.public, reply.signature);
      current();
      return this.save(ctx, { id: randomUUID(), name, kind: 'mac', machine, public: reply.public, added_at: this.now() }, permit);
    } finally { this.enrolling.delete(stop); }
  }
  finish(ctx: Confirmation, body: Body) {
    const id = text(body.id, 'id'), c = this.creations.get(id);
    if (!ctx.origin || !c || ctx.origin.origin !== c.origin || c.session !== ctx.session || this.now() >= c.until) throw missing();
    this.creations.delete(id);
    checkPasskey(ctx.origin, c.challenge, body);
    const all = this.store.devices(), credential = body.credential as string, key = body.publicKey as string;
    if (all.some(d => d.credential === credential)) throw missing();
    const permit = this.store.opened()?.end;
    if (!permit) {
      if (!all.length) throw need();
      try { this.sure(ctx, { kind: 'device.add', device: 'passkey', name: c.name, credential, key: digest(key) }, id); }
      catch (error) {
        if (error instanceof ApiError && error.status === 403) this.creations.set(id, c);
        throw error;
      }
    }
    return this.save(ctx, { id: randomUUID(), name: c.name, kind: 'passkey', credential, host: ctx.origin.hostname, public: key, added_at: this.now() }, permit);
  }
}

function latest(detail: RunDetail, node: string) {
  return detail.steps.filter(s => s.node_id === node).sort((a, b) => b.visit - a.visit)[0];
}

/** Check the server's copy before asking. The runner checks the file identity again when it receives the decision. */
export function decision(detail: RunDetail, node: string, visit: number, hash: string, approved: boolean, always: boolean, machines: Machines, sure: Sure) {
  const { run, snapshot, place } = detail;
  machines.checkRun(run.id);
  if (!isActive(detail)) throw new ApiError(409, '이미 끝난 실행입니다.');
  const step = latest(detail, node), approval = detail.approvals.find(a => a.node_id === node && a.visit === step?.visit);
  if (step?.status !== 'waiting_approval' || approval?.status !== 'pending') throw new ApiError(409, '결정할 승인이 없습니다.');
  if (step.visit !== visit || approval.args_hash !== hash || place && sha(JSON.stringify(approval.args)).toString('hex') !== hash) throw changed();
  const target = snapshot.nodes.find(n => n.id === node);
  if (!target) throw changed();
  if (always && (!approved || target.kind !== 'task' || target.effects === 'external'))
    throw new ApiError(400, '외부 작업이 아닌 명령을 승인할 때만 항상 허용할 수 있습니다.');
  if (target.kind !== 'task') return sure({ kind: 'pass' });
  if (!approved) return;
  const args = invocationFrom(approval.args);
  if (!args) throw changed();
  const line = args.argv.map(s => /[\s"'\\]/.test(s) || !s ? '"' + s.replace(/["\\]/g, '\\$&') + '"' : s).join(' ');
  sure({ kind: 'command', flow: run.flow_id, board: confirmLabel(snapshot.flow.title), run: run.id, rev: run.flow_rev, node,
    step: confirmLabel(target.title), visit, hash, line: confirmLabel(line), folder: confirmLabel(args.cwd), machine: place?.machine ?? SERVER,
    mac: confirmLabel(place?.name ?? machines.serverName()), always }, machines.placeOf(run.flow_id) ?? SERVER);
}

export function checkStep(detail: RunDetail, node: string, visit: number, machines: Machines, sure: Sure) {
  machines.checkRun(detail.run.id);
  const step = latest(detail, node);
  if (step?.status !== 'needs_check') throw new ApiError(409, '확인할 단계가 없습니다.');
  if (step.visit !== visit) throw new ApiError(409, '확인할 단계의 방문 번호가 바뀌었습니다.');
  sure({ kind: 'pass' });
}
