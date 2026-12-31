import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { isIP } from 'node:net';
import { hostname, networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { isAutomationMessage, tr, machineProblemSources, type AppLocale, type AutomationMessage, MACHINE_PROTOCOL, MOST_FILE_BYTES, SERVER, newId, type AgentName, type FileRef, type FlowDoc, type FromMachine, type MachineBoard, type MachineForm, type MachinesReply, type MachineView, type Run, type RunDetail,
  type RunEvent, type RunNews, type RunOrder, type RunPlace, type StepDoing, type ToMachine } from '@aflow/core';
import { runProblemText } from './run-language.ts';
import { requestLocale } from './language.ts';
import { WebSocket, WebSocketServer } from 'ws';
import { ApiError, errorMessage, object, text } from './errors.ts';
import type { FileStore } from './files.ts';
import type { MachineRow, RunAway } from './machine-store.ts';
import { guestLooked, type Store } from './store.ts';

/*
 * The other Macs of this person that run boards for this server. Each opens one line from its side and keeps it.
 * A run that was handed over is only written here from what its Mac tells. What this server wants of it, it asks for.
 */
interface Line {
  id: string;
  socket: WebSocket;
  ip?: string;
  runLanguage?: boolean;
  touch?: boolean;
  alive: boolean;
  told: string;
  asks: Map<number, { locale: AppLocale; done: (value: unknown) => void; fail: (error: Error) => void }>;
  reportAgain: Set<string>;
}
interface Options {
  now: () => number;
  joins?: (request: IncomingMessage) => { ok: true; } | { ok: false, reason: string; };
  /** Stands in for the network addresses of this Mac. */
  addresses?: () => string[];
  files: FileStore;
  imagesDir: string;
  /** Whether Codex goes through OpenCodex. Each Mac has its own. */
  opencodex: () => boolean;
  onRun: (run: RunDetail) => void;
  onDoing: (flowId: string, step: { run_id: string; node_id: string; visit: number; doing: StepDoing }) => void;
  /** One came, went, or is another than before. */
  changed: () => void;
  /** One came, and told what it did meanwhile: what waited for it can begin. */
  came: () => void;
  onActivity: () => void;
  /** What the automation of a run may do by itself now. */
  allowedOf: (runId: string) => Record<string, string> | undefined;
  /** Answers what a Mac asks for its daily copy. */
  backup?: (path: string, query: URLSearchParams, response: ServerResponse) => Promise<boolean>;
}
export interface AwayStart { locale?: Run['locale']; automated?: boolean; agents?: AgentName[]; given?: unknown; record?: (run: Run) => void; lend?: FileRef[]; allowed?: Record<string, string> }

type Ending = { stopped: string } | { reason: AutomationMessage };
type ReplayOrder = RunAway & { legacyAutomation: boolean };

const needsRunLanguage = (run: Pick<Run, 'locale' | 'automated'>) => !!run.automated || !!run.locale && run.locale !== 'ko';
const updateMac = machineProblemSources.olderVersion;
const machineProblemSource = (value: unknown) => Object.values(machineProblemSources).find(source => source === value);
const BEAT_MS = 10_000, HELLO_MS = 10_000, ASK_MS = 20_000, MOST_SAID = 64 * 1024 * 1024;
const JOIN_BYTES = 4096;
const machineKey = /^Bearer (mac_[\w-]{20,100})$/;
const tidyName = (name: string) => name.replace(/[\s\p{Cc}\p{Bidi_Control}]+/gu, ' ').trim();
const shortName = (name: string, size = 40) => Array.from(name).slice(0, size).join('').trimEnd();
const formOf = (value: unknown): MachineForm | undefined =>
  value === 'laptop' || value === 'desktop' || value === 'cloud' ? value : undefined;

let called: string | undefined;
/** What this Mac is called in its settings, as for the Macs that join. */
function computerName(): string {
  if (called === undefined) {
    try { called = execFileSync('/usr/sbin/scutil', ['--get', 'ComputerName'], { encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { called = ''; }
    called ||= hostname().replace(/\.(?:local|lan)$/, '');
  }
  return called;
}

let thisForm: MachineForm | undefined;
export function computerForm(): MachineForm {
  if (thisForm) return thisForm;
  if (process.platform !== 'darwin') return thisForm = 'cloud';
  try {
    const power = execFileSync('/usr/bin/pmset', ['-g', 'batt'], { encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] });
    return thisForm = /InternalBattery/.test(power) ? 'laptop' : 'desktop';
  } catch { return thisForm = 'desktop'; }
}

const addressOf = (ip: string) => ip.replace(/^::ffff:(?=\d+\.)/i, '');
function tailnetIp(value: string | string[] | undefined) {
  if (typeof value !== 'string') return;
  const ip = addressOf(value.trim());
  const family = isIP(ip);
  if (family === 4) {
    const [first, second] = ip.split('.').map(Number);
    if (first === 100 && second >= 64 && second <= 127) return ip;
  }
  // A single address is enough; a forwarded chain does not identify a device here.
  if (family === 6 && /^fd7a:115c:a1e0:/i.test(ip) && !ip.includes('%')) return new URL('http://[' + ip + ']').hostname;
}
const ownAddresses = () => Object.values(networkInterfaces()).flatMap((all) => all!.map(({ address }) => address));

async function joinBody(request: IncomingMessage) {
  const parts: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > JOIN_BYTES) {
      request.resume();
      throw new ApiError(413, '요청 본문이 너무 큽니다.');
    }
    parts.push(chunk);
  }
  let parsed: unknown;
  try { parsed = JSON.parse(Buffer.concat(parts).toString('utf8')); }
  catch { throw new ApiError(400, '요청 본문이 올바른 JSON이 아닙니다.'); }
  return object(parsed, '요청 본문');
}

const live = new Set(['ready', 'claimed', 'waiting_approval', 'approved', 'running', 'needs_check']);
const isActive = (run: Pick<Run, 'status'>) => run.status === 'running' || run.status === 'waiting';
const digest = (key: string) => createHash('sha256').update(key).digest('hex');
function machineError(status: number, problemText: AutomationMessage, locale = requestLocale()) {
  return new ApiError(status, runProblemText(problemText, locale), { problemText });
}

export class Machines {
  private readonly ws = new WebSocketServer({ noServer: true, maxPayload: MOST_SAID });
  private readonly lines = new Map<string, Line>();
  private readonly form = computerForm();
  /**
   * What each Mac has yet to tell: runs that went on while it was away, and up to where. Nothing is decided by how they stood before.
   * A line that breaks in the middle, or a server that stops, changes nothing of that.
   */
  private readonly owes = new Map<string, Map<string, number>>();
  private readonly doing = new Map<string, StepDoing>();
  private readonly activity = new Map<string, unknown[]>();
  private readonly beat: NodeJS.Timeout;
  private asked = 0;
  private closed = false;

  constructor(private readonly store: Store, private readonly options: Options) {
    for (const { id, said } of this.rows.all()) this.owes.set(id, new Map(said.owes as [string, number][] | undefined));
    this.beat = setInterval(() => {
      for (const line of this.lines.values()) {
        // One that sleeps leaves its line open. Nothing is heard on it any more.
        if (!line.alive) { line.socket.terminate(); continue; }
        line.alive = false;
        line.socket.ping();
        for (const id of line.reportAgain) {
          line.reportAgain.delete(id);
          if (this.mine(line, id)) this.send(line, { type: 'kept', id, v: 0 });
        }
      }
    }, BEAT_MS);
    this.beat.unref();
  }

  private get rows() { return this.store.machines; }
  private stamp() { return new Date(this.options.now()).toISOString(); }
  private row(id: string): MachineRow {
    const row = this.rows.get(id);
    if (!row) throw new ApiError(404, 'Mac을 찾을 수 없습니다. 이미 뺐을 수 있습니다.');
    return row;
  }
  private nameOf(id: string) { return this.rows.get(id)?.name ?? tr(requestLocale(), '뺀 Mac'); }
  touchLine(id: string) {
    const line = this.lines.get(id);
    return line?.touch && line.socket.readyState === WebSocket.OPEN ? line : undefined;
  }
  online(id: string) { return this.lines.has(id); }

  // ---------------- which board runs where ----------------

  private link(flowId: string) { return this.store.setting('projects')?.find((link) => link.flow_id === flowId); }
  /** The Mac that runs a board. Undefined is this server. A folder is where it is, so its board runs there. */
  placeOf(flowId: string): string | undefined { const link = this.link(flowId); return link ? link.machine : this.rows.placeOf(flowId); }
  awake(flowId: string) { const id = this.placeOf(flowId); return !id || this.online(id) && !this.behind(flowId); }
  /** Whether an automation can begin there. An older Mac still does what a person starts, but not this. */
  automates(flowId: string) { return this.awake(flowId) && !this.older(flowId); }
  /** Its Mac is here, and has yet to be updated. */
  older(flowId: string) { const line = this.lines.get(this.placeOf(flowId) ?? ''); return !!line && !line.runLanguage; }
  /** Its Mac was here again, and has yet to tell how its runs went on. */
  behind(flowId: string) { const id = this.placeOf(flowId); return !!id && !!this.owes.get(id)?.size; }
  /** What a screen shows of it. */
  machineOf(flowId: string) { const id = this.placeOf(flowId); return id ? { id, name: this.nameOf(id), online: this.online(id) } : undefined; }
  info(id: string) { return { id, name: this.nameOf(id), online: this.online(id) }; }

  private boardsOf(id: string): MachineBoard[] {
    const links = this.store.setting('projects') ?? [], linked = new Set(links.map((link) => link.flow_id));
    return [...links.filter((link) => link.machine === id).map(({ flow_id, path }) => ({ flow_id, folder: path })),
      ...Object.entries(this.rows.places()).filter(([flow, machine]) => machine === id && !linked.has(flow)).map(([flow_id]) => ({ flow_id }))];
  }

  /** mayGive: whether who asks may let agents work on another Mac. */
  setPlace(flowId: string, to: unknown, mayGive: boolean) {
    this.store.flowHeader(flowId);
    const id = text(to, 'machine');
    if (id !== SERVER && !mayGive) throw new ApiError(403, '이 Anthill의 주인만 다른 Mac을 고를 수 있습니다.');
    if (id !== SERVER) this.row(id);
    if ((this.placeOf(flowId) ?? SERVER) === id) return;
    if (this.store.runs(flowId).some(isActive)) throw new ApiError(409, '실행 중인 보드는 옮길 수 없습니다. 끝나거나 멈춘 뒤에 다시 골라 주세요.');
    const link = this.link(flowId);
    if (link) throw machineError(409, { source: '‘{0}’의 폴더에 연결된 보드라 그 Mac에서 실행합니다. 옮기려면 폴더 연결을 먼저 풀어 주세요.', values: [link.machine ? this.nameOf(link.machine) : this.serverName()] });
    this.rows.put(flowId, id === SERVER ? undefined : id);
    this.boardsChanged();
  }

  /** Boards, folders or the way to the models are others now. */
  boardsChanged() {
    for (const line of this.lines.values()) this.tellBoards(line);
    this.options.changed();
  }
  private tellBoards(line: Line) {
    const boards = this.boardsOf(line.id), opencodex = this.options.opencodex(), told = JSON.stringify([boards, opencodex]);
    if (told === line.told) return;
    line.told = told;
    this.send(line, { type: 'boards', boards, opencodex });
  }

  // ---------------- the Macs themselves ----------------

  serverName() { return shortName(tidyName(process.env.AFLOW_NAME || computerName())); }
  private view({ id, name, added_at, seen_at, said }: MachineRow, boards: Record<string, string>): MachineView {
    const form = formOf(said.form);
    const line = this.lines.get(id), problemSource = line && !line.runLanguage ? updateMac : machineProblemSource(said.problem);
    const problem = problemSource ? tr(requestLocale(), problemSource) : typeof said.problem === 'string' ? said.problem : undefined;
    return { id, name, online: this.online(id), ...(form && { form }), added_at, ...(seen_at && { seen_at }),
      ...(problem !== undefined && { problem }), ...(problemSource && { problemSource }), boards: Object.values(boards).filter((machine) => machine === id).length };
  }
  private here(request?: IncomingMessage) {
    if (!request) return;
    const forwarded = request.headers['x-forwarded-for'];
    if (forwarded === undefined && addressOf(request.socket.remoteAddress ?? '') === '127.0.0.1') return SERVER;
    const ip = tailnetIp(forwarded);
    if (!ip) return;
    if ((this.options.addresses ?? ownAddresses)().some((address) => tailnetIp(address) === ip)) return SERVER;
    const matches = [...this.lines.values()].filter((line) => line.ip === ip);
    if (matches.length === 1) return matches[0].id;
  }
  list(request?: IncomingMessage): MachinesReply {
    const here = this.here(request);
    const boards: Record<string, string> = {}, flows = this.store.flows();
    for (const { id } of flows) { const machine = this.placeOf(id); if (machine) boards[id] = machine; }
    return { boards, ...(here && { here }), machines: [{ id: SERVER, name: this.serverName(), form: this.form, server: true, online: true, boards: flows.length - Object.keys(boards).length }, ...this.rows.all().map((row) => this.view(row, boards))] };
  }
  private one(id: string): MachineView { return this.list().machines.find((machine) => machine.id === id)!; }

  private named(value: unknown, id?: string): string {
    const name = text(tidyName(text(value, 'Mac 이름')), 'Mac 이름');
    if (Array.from(name).length > 40) throw new ApiError(400, 'Mac 이름은 40자까지 적을 수 있습니다.');
    if (name === this.serverName() || this.rows.all().some((row) => row.name === name && row.id !== id)) throw new ApiError(409, '이미 있는 이름입니다. 다른 이름을 적어 주세요.');
    return name;
  }
  private async join(request: IncomingMessage) {
    if (request.headers.origin !== undefined) throw new ApiError(403, '이 화면에서는 Mac을 연결할 수 없습니다.');
    const allowed = this.options.joins?.(request);
    if (!allowed?.ok) throw new ApiError(403, allowed?.reason ?? '이 Anthill의 주인만 Mac을 연결할 수 있습니다.');
    const { name: value, form: kind } = await joinBody(request);
    const base = shortName(text(tidyName(text(value, 'Mac 이름')), 'Mac 이름'));
    const previous = machineKey.exec(request.headers.authorization ?? '')?.[1];
    const known = previous && this.rows.byKey(digest(previous));
    if (known) return { id: known.id, name: known.name, key: previous };
    const names = new Set([this.serverName(), ...this.rows.all().map(({ name }) => name)]);
    let name = base;
    for (let n = 2; names.has(name); n++) {
      const suffix = ' ' + n;
      name = shortName(base, 40 - suffix.length) + suffix;
    }
    const key = 'mac_' + randomBytes(32).toString('base64url'), id = newId('m'), form = formOf(kind);
    this.rows.save({ id, name, key_hash: digest(key), instance: null, added_at: this.stamp(), seen_at: null, said: form ? { form } : {} });
    this.options.changed();
    return { id, name, key };
  }
  rename(id: string, name: unknown) {
    const row = this.row(id);
    row.name = this.named(name, id);
    this.rows.save(row);
    this.options.changed();
    return { machine: this.one(id) };
  }
  /** Its boards stay and are run here. Whatever it still had to do ends. */
  remove(id: string) {
    const row = this.row(id), going = this.rows.going(id), line = this.lines.get(id);
    // One that is away cannot be stopped from here.
    const reason: AutomationMessage = {
      source: line ? '서버에서 ‘{0}’ Mac을 빼서 이 실행을 끝냈습니다.' :
        '서버에서 ‘{0}’ Mac을 빼서 이 실행을 끝냈습니다. 그 Mac은 서버에 다시 연결될 때까지 남은 단계를 계속할 수 있습니다.',
      values: [row.name],
    };
    this.store.transaction(() => {
      this.store.setSetting('projects', (this.store.setting('projects') ?? []).filter((link) => link.machine !== id));
      for (const { run_id } of going) this.write(run_id, { reason });
      this.rows.remove(id);
    });
    this.owes.delete(id);
    for (const { run_id } of going) {
      this.ended(run_id);
      if (line) this.send(line, { type: 'kept', id: run_id, v: this.rows.version(run_id), over: true });
    }
    if (line) { this.send(line, { type: 'refused', reason: '서버에서 이 Mac을 뺐습니다.' }); this.drop(line, 4001); }
    this.options.changed();
  }

  // ---------------- runs that are elsewhere ----------------

  has(runId: string) { return this.rows.isAway(runId); }
  private place(runId: string): RunPlace | undefined {
    const away = this.rows.away(runId);
    if (!away || away.over) return;
    return { machine: away.machine_id, name: this.nameOf(away.machine_id), online: this.online(away.machine_id), ...(!this.rows.version(runId) && { waiting: true }), ...(away.stop_by && { stopping: true }) };
  }
  /** A run as it is known here, and where it is. */
  shown(detail: RunDetail): RunDetail {
    const place = isActive(detail.run) ? this.place(detail.run.id) : undefined;
    if (!place) return detail;
    return { ...detail, place, steps: detail.steps.map((step) => { const doing = step.status === 'claimed' && this.doing.get(stepKey(step)); return doing ? { ...step, doing } : step; }) };
  }
  private get(runId: string): RunDetail { return this.shown(this.store.run(runId)!); }

  create(snapshot: FlowDoc, inputs: Record<string, unknown>, actor: string, { agents = [], given, record, lend, allowed, locale = requestLocale(), automated }: AwayStart): RunDetail {
    const machine = this.placeOf(snapshot.flow.id)!, ts = this.stamp();
    const line = this.lines.get(machine);
    if (!line) throw this.away(machine);
    // Older Macs can still finish existing runs and accept manual Korean work.
    if (!line.runLanguage && (automated || allowed !== undefined || locale !== 'ko')) throw machineError(409, { source: updateMac });
    const run: Run = { id: newId('r'), flow_id: snapshot.flow.id, flow_rev: snapshot.flow.rev, status: 'running', inputs, locale, ...(automated && { automated: true }), created_by: actor, created_at: ts, updated_at: ts };
    const order: RunOrder = { run, snapshot, given, agents, ...(lend?.length && { lend }), ...(allowed && { allowed }) };
    this.store.transaction(() => {
      this.store.saveRun({ run, snapshot, steps: [], approvals: [], events: [] }, [], 0);
      this.rows.send(order, machine);
      record?.(run);
    });
    this.to(machine, { type: 'start', order });
    const detail = this.get(run.id);
    queueMicrotask(() => this.options.onRun(detail));
    return detail;
  }

  /** Kept until its Mac has heard it. One that its Mac has not told of has not begun, and does not begin before it is kept here, so it is over at once. */
  stop(runId: string, actor: string): RunDetail {
    const away = this.rows.away(runId)!, { run } = this.store.run(runId)!;
    if (run.status === 'cancelled') return this.get(runId);
    if (!isActive(run) || away.over) throw new ApiError(409, '이미 끝난 실행입니다.');
    this.to(away.machine_id, { type: 'stop', id: runId, actor });
    if (!this.rows.version(runId)) return this.end(runId, { stopped: actor });
    this.rows.stop(runId, actor);
    const line = this.lines.get(away.machine_id);
    // Release the Mac's pending report so it can tell of the cancellation, with the run still held.
    if (line && this.reportOnly(line, away)) this.send(line, { type: 'kept', id: runId, v: 0 });
    const detail = this.get(runId);
    this.options.onRun(detail);
    return detail;
  }

  /** The server ends it without its Mac. From here on nothing more is taken for it. */
  private end(runId: string, how: Ending): RunDetail {
    this.store.transaction(() => this.write(runId, how));
    return this.ended(runId);
  }
  private ended(runId: string): RunDetail {
    // Whatever its Mac still tells of it is not taken, so nothing waits for that.
    const shown = this.get(runId), last = this.paid(this.rows.away(runId)!.machine_id, runId, Infinity);
    queueMicrotask(() => { this.options.onRun(shown); if (last) this.options.came(); });
    return shown;
  }
  private write(runId: string, how: Ending) {
    const detail = this.store.run(runId)!, ts = this.stamp(), stopped = 'stopped' in how, sent = detail.steps.some(({ status }) => status === 'running');
    const event = (type: string, step: { node_id: string; visit: number } | undefined, payload: unknown): RunEvent => ({ run_id: runId, seq: ++seq, type, node_id: step?.node_id ?? null, visit: step?.visit ?? null, actor: stopped ? how.stopped : 'system', payload, ts });
    let seq = this.rows.version(runId);
    const events = detail.steps.flatMap((step) => {
      if (!live.has(step.status)) return [];
      step.status = 'skipped';
      step.updated_at = ts;
      return [event('step_skipped', step, null)];
    });
    if (stopped) events.push(event('run_cancelled', undefined, null));
    else {
      const reasonText = sent ? { source: '{0} 돌던 명령은 이미 끝까지 실행됐을 수 있으니 확인해 주세요.', values: [how.reason] } : how.reason;
      events.push(event('run_failed', undefined, { reasonText, reason: runProblemText(reasonText, detail.run.locale ?? 'ko') }));
    }
    detail.run.status = stopped ? 'cancelled' : 'failed';
    detail.run.updated_at = ts;
    this.store.saveRun({ ...detail, events }, [], 0);
    this.rows.over(runId);
  }

  /** What an automation may do by itself is another now. */
  allow(runId: string, allowed: Record<string, string>) {
    const away = this.rows.away(runId);
    const line = away && this.lines.get(away.machine_id);
    if (away && !away.over && line) this.send(line, { type: 'allowed', id: runId, allowed: this.reportOnly(line, away) ? {} : this.stillAllowed(runId, allowed)! });
  }
  /** After a guest looked, what was allowed ahead asks again. A Mac before 1.9 does not know that, so every Mac hears that nothing is allowed. */
  private stillAllowed(runId: string, allowed?: Record<string, string>) {
    return allowed && guestLooked(this.store.run(runId)) ? {} : allowed;
  }

  /** The board is gone, and so is what its Mac kept of it. One that is away learns it from the list of its boards. */
  forget(flowId: string, id?: string) {
    if (id) { this.to(id, { type: 'forget', flow_id: flowId }); this.boardsChanged(); }
    // Nobody will tell of its runs any more, whichever Mac had them.
    for (const [machine, owes] of this.owes) for (const run of [...owes.keys()]) if (!this.has(run) && this.paid(machine, run, Infinity)) this.options.came();
  }

  checkRun(runId: string) {
    const away = this.rows.away(runId);
    if (!away) return;
    if (away.over) throw new ApiError(409, '이미 끝난 실행입니다.');
    const line = this.lines.get(away.machine_id);
    if (!line || line.socket.readyState !== WebSocket.OPEN) throw this.away(away.machine_id);
    if (this.reportOnly(line, away)) throw machineError(409, { source: updateMac });
  }

  /** A Mac before 1.9 goes on as soon as a guest approved, before it could hear anything. So there a guest cannot approve in an automation. */
  checkGuest(runId: string) {
    const away = this.rows.away(runId), line = away && this.lines.get(away.machine_id);
    if (line && !line.touch && (this.store.run(runId)?.run.automated || this.options.allowedOf(runId))) throw machineError(409, { source: updateMac });
  }

  /** Asks the Mac that has the run. Its news of what came of it is here before the answer. */
  async askRun<T>(runId: string, what: string, args: object): Promise<T> {
    const away = this.rows.away(runId)!;
    if (away.over) throw new ApiError(409, '이미 끝난 실행입니다.');
    const line = this.lines.get(away.machine_id);
    if (line && this.reportOnly(line, away)) throw machineError(409, { source: updateMac });
    const answer = await this.ask<T>(away.machine_id, what, { ...args, id: runId });
    // It was ended here before its Mac had heard of that. Work that was handed out meanwhile goes to nobody.
    const now = this.rows.away(runId);
    if (!now || now.over) throw new ApiError(409, '이미 끝난 실행입니다.');
    if (what === 'next' && now.stop_by && isActive(this.store.run(runId)!.run)) throw new ApiError(409, '멈추는 중인 실행입니다.');
    return answer;
  }

  // ---------------- the line ----------------

  private away(id: string, locale = requestLocale()) {
    const problem = this.rows.get(id)?.said.problem;
    const source = machineProblemSource(problem);
    const reason = source ? { source } : typeof problem === 'string' ? problem : { source: '그 Mac이 켜져 있고 인터넷에 연결되어 있는지 확인해 주세요.' };
    return machineError(409, { source: '‘{0}’에 연결되어 있지 않습니다. {1}', values: [this.nameOf(id), reason] }, locale);
  }

  ask<T>(id: string, what: string, args: unknown = {}, ms = ASK_MS): Promise<T> {
    const line = this.lines.get(id);
    if (!line) return Promise.reject(this.away(id));
    if (!line.runLanguage && what === 'gates') return Promise.reject(machineError(409, { source: updateMac }));
    const n = ++this.asked;
    return new Promise<T>((done, fail) => {
      const over = () => { clearTimeout(timer); line.asks.delete(n); };
      const timer = setTimeout(() => { over(); fail(machineError(504, { source: '‘{0}’에서 답이 오지 않습니다. 잠시 뒤에 지금 상태를 확인해 주세요.', values: [this.nameOf(id)] })); }, ms);
      line.asks.set(n, { locale: requestLocale(), done: (value) => { over(); done(value as T); }, fail: (error) => { over(); fail(error); } });
      this.send(line, { type: 'ask', n, what, args, locale: requestLocale() });
    });
  }
  private to(id: string, message: ToMachine) { const line = this.lines.get(id); if (line) this.send(line, message); }
  private send({ socket }: Pick<Line, 'socket'>, message: ToMachine) { if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message)); }

  /** The Mac whose key came with the request. */
  private known({ headers }: IncomingMessage): MachineRow {
    const key = machineKey.exec(headers.authorization ?? '')?.[1], row = key && this.rows.byKey(digest(key));
    if (!row) throw new ApiError(401, '이 Mac을 확인할 수 없습니다. bin/aflow-machine join <서버 주소>를 다시 실행해 주세요.');
    return row;
  }

  attach(server: Server, allowed: (request: IncomingMessage) => boolean) {
    server.on('upgrade', (request, socket, head) => {
      if (request.url?.split('?')[0] !== '/machine') return;
      const refuse = (status: string) => { socket.end('HTTP/1.1 ' + status + '\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'); };
      // Pages of other sites open lines too, and those name where they come from.
      if (this.closed || request.headers.origin !== undefined || !allowed(request)) return refuse('403 Forbidden');
      let row: MachineRow;
      // Only a key that is not known here is answered with 401: its Mac was taken out, and gives up what it had.
      try { row = this.known(request); } catch (error) { return refuse(error instanceof ApiError ? '401 Unauthorized' : '503 Service Unavailable'); }
      this.ws.handleUpgrade(request, socket, head, (opened) => this.open(opened, row.id, tailnetIp(request.headers['x-forwarded-for'] ?? request.socket.remoteAddress)));
    });
  }

  private open(socket: WebSocket, id: string, ip?: string) {
    const line: Line = { id, socket, ip, alive: true, told: '', asks: new Map(), reportAgain: new Set() };
    const late = setTimeout(() => socket.terminate(), HELLO_MS);
    socket.on('error', () => socket.terminate());
    socket.on('pong', () => { line.alive = true; });
    socket.on('message', (data, binary) => {
      line.alive = true;
      try {
        if (binary) throw new Error('JSON 텍스트가 필요합니다.');
        const message = JSON.parse(data.toString()) as FromMachine;
        if (this.lines.get(id) === line) this.hear(line, message);
        else if (message.type === 'hello' && socket.readyState === WebSocket.OPEN) { clearTimeout(late); this.greet(line, message); }
      } catch (error) {
        console.error('실행하는 Mac의 말을 처리하지 못했습니다:', errorMessage(error));
        socket.close(1008, 'Invalid message');
      }
    });
    socket.on('close', () => { clearTimeout(late); this.drop(line); });
  }

  private drop(line: Line, code?: number) {
    if (code !== undefined) line.socket.close(code);
    if (this.lines.get(line.id) !== line) return;
    this.lines.delete(line.id);
    for (const { fail, locale } of [...line.asks.values()]) fail(machineError(409, {
      source: '‘{0}’에 이어진 연결이 끊겼습니다. 다시 연결된 뒤에 지금 상태를 확인해 주세요.', values: [this.nameOf(line.id)],
    }, locale));
    if (this.closed) return;
    this.rows.seen(line.id, this.stamp());
    this.options.changed();
    for (const { run_id } of this.rows.going(line.id)) this.options.onRun(this.get(run_id));
  }

  private greet(line: Line, hello: Extract<FromMachine, { type: 'hello' }>) {
    const row = this.rows.get(line.id);
    const refuse = (reason: string) => {
      if (row && this.lines.get(line.id) === undefined) { this.rows.save({ ...row, seen_at: this.stamp(), said: { ...row.said, problem: reason } }); this.options.changed(); }
      this.send(line, { type: 'refused', reason });
      line.socket.close(4001);
    };
    if (!row) return refuse(machineProblemSources.removed);
    if (hello.protocol !== MACHINE_PROTOCOL) return refuse(hello.protocol > MACHINE_PROTOCOL ? machineProblemSources.newerVersion : updateMac);
    // What was begun is written down in one folder. Another one with the same key knows nothing of it, and would begin it again.
    if (row.instance && row.instance !== hello.instance) return refuse(machineProblemSources.otherInstance);
    line.runLanguage = hello.runLanguage === true;
    line.touch = hello.touch === true;
    const has = new Map(hello.runs.map(({ id, v }) => [id, v]));
    const going = new Map<string, ReplayOrder>(this.rows.going(line.id).map(away => {
      const { run_id, order } = away;
      const allowed = this.stillAllowed(run_id, this.options.allowedOf(run_id));
      // Before there was an automated flag, only automation orders carried allowed, even when it was empty.
      const legacyAutomation = !order.run.automated && (order.allowed !== undefined || allowed !== undefined);
      return [run_id, { ...away, order: { ...order, allowed }, legacyAutomation }];
    }));
    if (!line.runLanguage) {
      const orders = [...going.values()];
      const requiresUpdate = orders.some(({ order, legacyAutomation }) => legacyAutomation || needsRunLanguage(order.run));
      const hasManual = orders.some(({ order, legacyAutomation }) => !legacyAutomation && !needsRunLanguage(order.run));
      const hasTaken = [...has].some(([id, v]) => v > 0 && this.mine(line, id));
      if (requiresUpdate && !hasManual && !hasTaken) return refuse(updateMac);
    }
    const old = this.lines.get(line.id);
    if (old) { this.lines.delete(line.id); for (const { fail, locale } of [...old.asks.values()]) fail(this.away(line.id, locale)); old.socket.close(4000); }
    this.rows.save({ ...row, instance: hello.instance, seen_at: this.stamp(), said: { ...row.said, host: hello.host, form: formOf(hello.form) ?? row.said.form, problem: undefined } });
    this.lines.set(line.id, line);
    const boards = this.boardsOf(line.id), opencodex = this.options.opencodex();
    line.told = JSON.stringify([boards, opencodex]);
    this.send(line, { type: 'welcome', id: line.id, name: row.name, boards, opencodex });

    const owes = new Map<string, number>();
    const replay = ({ order, legacyAutomation }: ReplayOrder) => {
      let { run } = order;
      if (legacyAutomation) {
        const locale = run.locale ?? 'ko';
        this.store.markAutomatedRun(run.id, locale);
        run = { ...run, locale, automated: true };
      }
      this.send(line, { type: 'start', order: { ...order, run } });
    };
    for (const [id, v] of has) {
      // One that is over may have more to tell too: how a command that was cut off ended.
      const owned = this.mine(line, id), known = owned ? this.rows.version(id) : Infinity, away = going.get(id);
      if (owned && v >= known && this.reportOnly(line, owned)) {
        this.allow(id, {});
        if (owned.stop_by) this.send(line, { type: 'stop', id, actor: owned.stop_by });
        // Zero asks for the journal without granting permission to run, even when the server has seen it before.
        this.send(line, { type: 'kept', id, v: 0 });
        if (v > known) owes.set(id, v);
        continue;
      }
      if (v < known && away) this.end(id, { reason: { source: '‘{0}’의 자료가 예전으로 되돌아가 이 실행을 이어 갈 수 없습니다.', values: [row.name] } });
      if (v > known) owes.set(id, v);
      // Hearing that it is kept, its Mac goes on with it. What it may not do any more it hears before that.
      if (away && v >= known) {
        this.allow(id, away.order.allowed ?? {});
        // Repair a run this Mac already took before kept lets it continue.
        if (line.runLanguage && away.legacyAutomation && v > 0) replay(away);
      }
      if (away?.stop_by) this.send(line, { type: 'stop', id, actor: away.stop_by });
      // It is told how far this server knows, so it can say the rest again.
      this.send(line, v >= known ? { type: 'kept', id, v: known } : { type: 'kept', id, v, over: true });
    }
    this.owe(line.id, owes);
    for (const [id, away] of going) {
      if (has.has(id) || !line.runLanguage && (away.legacyAutomation || needsRunLanguage(away.order.run))) continue;
      if (this.rows.version(id)) this.end(id, { reason: { source: '‘{0}’에 이 실행의 기록이 없어 이어 갈 수 없습니다.', values: [row.name] } });
      else replay(away);
    }
    this.options.changed();
    for (const { run_id } of this.rows.going(line.id)) this.options.onRun(this.get(run_id));
    if (!owes.size) this.options.came();
  }
  private owe(id: string, owes: Map<string, number>) {
    this.owes.set(id, owes);
    const row = this.rows.get(id);
    if (row) this.rows.save({ ...row, said: { ...row.said, owes: owes.size ? [...owes] : undefined } });
  }
  /** Tells whether that was the last it owed. */
  private paid(id: string, run: string, v: number) {
    const owes = this.owes.get(id);
    if (!owes?.has(run) || v < owes.get(run)!) return false;
    owes.delete(run);
    this.owe(id, owes);
    return !owes.size;
  }

  private hear(line: Line, message: FromMachine) {
    if (message.type === 'news') return this.news(line, message.news);
    if (message.type === 'answer') {
      const ask = line.asks.get(message.n);
      if (message.error === undefined) ask?.done(message.value);
      else ask?.fail(new ApiError(message.status ?? 500, message.error, message.details));
      return;
    }
    if (message.type === 'has') {
      const row = this.rows.get(line.id);
      if (row) this.rows.save({ ...row, said: { ...row.said, skills: message.skills, models: message.models } });
      return this.options.changed();
    }
    if (message.type === 'activity') {
      if (!this.store.setting('projects')?.some((link) => link.machine === line.id && link.path === message.path)) return;
      this.activity.set(line.id + ':' + message.path, message.rows);
      return this.options.onActivity();
    }
    if (message.type === 'declined') {
      if (this.mine(line, message.id) && !this.rows.version(message.id)) this.end(message.id, { reason: { source: '시작하지 못했습니다. {0}', values: [isAutomationMessage(message.errorText) ? message.errorText : message.error] } });
      return;
    }
    if (message.type === 'doing') {
      const { flow_id, run_id, node_id, visit, doing } = message;
      if (!this.mine(line, run_id) || this.store.run(run_id)?.run.flow_id !== flow_id) return;
      this.doing.set(stepKey(message), doing);
      this.options.onDoing(flow_id, { run_id, node_id, visit, doing });
    }
  }

  private mine(line: Line, runId: string) { const away = this.rows.away(runId); return away?.machine_id === line.id && !away.over ? away : undefined; }

  private reportOnly(line: Line, { order, run_id }: RunAway) {
    return !line.runLanguage && (needsRunLanguage(order.run) || order.allowed !== undefined || this.options.allowedOf(run_id) !== undefined);
  }

  private news(line: Line, { id, v, run, steps, approvals, events, ended }: RunNews) {
    const away = this.mine(line, id);
    if (!away) {
      this.send(line, { type: 'kept', id, v, over: true });
      if (this.paid(line.id, id, v)) this.options.came();
      return;
    }
    const known = this.rows.version(id), fresh = events.filter(({ seq }) => seq > known);
    const reportOnly = this.reportOnly(line, away);
    const detail = reportOnly ? this.store.run(id)! : undefined;
    if (detail && !isActive(detail.run) && (isActive(run) || v <= known)) {
      this.send(line, { type: 'kept', id, v: known, over: true });
      if (this.paid(line.id, id, Infinity)) this.options.came();
      return;
    }
    const addsNews = v > known && fresh[0]?.seq === known + 1 && fresh.at(-1)!.seq === v && fresh.length === v - known;
    if (detail && (addsNews || v === known)) {
      const latest = addsNews ? { run, steps } : detail;
      // Old Macs send one report per kept. Ask again on the next beat while an in-flight step can finish.
      if (isActive(latest.run) && latest.steps.some(({ status }) => status === 'claimed' || status === 'running')) line.reportAgain.add(id);
      else line.reportAgain.delete(id);
    }
    // A positive acknowledgement without over would let an older Mac begin any still-held work.
    if (!addsNews) {
      if (!reportOnly) this.send(line, { type: 'kept', id, v: known });
      return;
    }
    const saved = detail ?? this.store.run(id)!;
    this.store.transaction(() => {
      this.store.saveRun({
        run: { ...saved.run, status: run.status, updated_at: run.updated_at }, snapshot: saved.snapshot,
        steps: steps.map(({ doing, ...step }) => ({ ...step, run_id: id, lease_token: null })), approvals: approvals.map((approval) => ({ ...approval, run_id: id })), events: fresh.map((event) => ({ ...event, run_id: id })),
      }, [], 0);
      if (ended) this.rows.ended(id, ended);
    });
    for (const step of steps) if (step.status !== 'claimed') this.doing.delete(stepKey(step));
    // Keep active runs held. A terminal report can be acknowledged without releasing work.
    if (!reportOnly || !isActive(run)) this.send(line, { type: 'kept', id, v, ...(reportOnly && { over: true }) });
    const came = this.paid(line.id, id, v);
    this.options.onRun(this.get(id));
    if (came) this.options.came();
  }

  // ---------------- what a Mac fetches and brings ----------------

  async serve(request: IncomingMessage, response: ServerResponse, path: string, query: URLSearchParams): Promise<void> {
    const { method } = request;
    const reply = (data: unknown) => { response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); response.end(JSON.stringify(data)); };
    if (path === '/machine/join') {
      if (method !== 'POST') {
        response.setHeader('Allow', 'POST');
        throw new ApiError(405, 'POST 요청만 받을 수 있습니다.');
      }
      return reply(await this.join(request));
    }
    const { id } = this.known(request);
    const file = /^\/machine\/files\/([a-f0-9]{64})$/.exec(path);
    if (method === 'GET' && file) {
      const from = this.options.files.path(file[1]), size = (await stat(from).catch(() => undefined))?.size;
      if (size === undefined) throw machineError(404, { source: '파일을 찾을 수 없습니다.' });
      response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': size, 'Cache-Control': 'no-store' });
      return pipeline(createReadStream(from), response);
    }
    if (method === 'POST' && path === '/machine/files') return reply({ file: await this.options.files.take(request, query.get('name')) });
    const image = /^\/machine\/images\/([\w-]+)\/([\w-]+\.(?:png|jpg|webp|mp4))$/.exec(path);
    if (method === 'PUT' && image) {
      const [, run, name] = image, away = this.rows.away(run);
      if (away?.machine_id !== id || away.over) throw new ApiError(404, '실행을 찾을 수 없습니다.');
      const folder = join(this.options.imagesDir, run), part = join(folder, 'in-' + randomUUID());
      await mkdir(folder, { recursive: true });
      try {
        let size = 0;
        await pipeline(request, async function* (parts: AsyncIterable<Buffer>) {
          for await (const one of parts) { size += one.length; if (size > MOST_FILE_BYTES) throw new ApiError(413, '그림이 너무 큽니다.'); yield one; }
        }, createWriteStream(part, { mode: 0o600 }));
        await rename(part, join(folder, name));
      } finally { await rm(part, { force: true }); }
      return reply({ ok: true });
    }
    if (method === 'GET' && await this.options.backup?.(path, query, response)) return;
    throw new ApiError(404, 'API 주소를 찾을 수 없습니다.');
  }

  // ---------------- what is on a Mac ----------------

  /** The skills and models that one last told of. */
  saidOf(id: string, what: 'skills' | 'models'): unknown { return this.row(id).said[what]; }
  activityOf(id: string, path: string): unknown[] { return this.activity.get(id + ':' + path) ?? []; }

  close() {
    this.closed = true;
    clearInterval(this.beat);
    for (const line of [...this.lines.values()]) { this.drop(line); line.socket.close(1001); }
    for (const socket of this.ws.clients) socket.terminate();
    this.ws.close();
  }
}

const stepKey = ({ run_id, node_id, visit }: { run_id: string; node_id: string; visit: number }) => [run_id, node_id, visit].join(':');
