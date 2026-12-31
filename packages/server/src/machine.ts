import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { homedir, hostname } from 'node:os';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { setTimeout as pause } from 'node:timers/promises';
import { requestLocale, withLocale } from './language.ts';
import { tr, isAutomationMessage, isAppLocale, MACHINE_PROTOCOL, deckIn, filesIn, type AgentName, type FileRef, type FlowDoc, type FromMachine, type MachineBoard, type RunDetail, type RunOrder, type ToMachine } from '@aflow/core';
import { WebSocket } from 'ws';
import { Touch, type TouchHelper } from './touch.ts';
import { Activity } from './activity.ts';
import { commandOf, type AgentExecutables, type AutomaticAgent } from './adapters/index.ts';
import { allowedNow, gatesOf, type Allowed } from './automation-gates.ts';
import { DailyBackup } from './backup.ts';
import { discoverProjects } from './catalog.ts';
import { cliModels } from './cli-models.ts';
import { lockDataDirectory } from './data-lock.ts';
import { ApiError, errorMessage } from './errors.ts';
import { FileStore } from './files.ts';
import { pickFolder, projectFolder, readFolder, realFolder, takeFiles, type TakenFile } from './folders.ts';
import { programHomes } from './homes.ts';
import { SMALL, type Painters } from './images.ts';
import { computerForm } from './machines.ts';
import { modelCatalog, onThisMac, openCodexUrl, type ListModels } from './models.ts';
import { rulesOf } from './projects.ts';
import { Runner } from './runner.ts';
import { SkillCatalog } from './skills.ts';
import { Store } from './store.ts';

/*
 * A Mac that runs boards for a server. It opens one line to the server and listens on none itself.
 * What it was given to run it writes down here first, and the server writes down that it has it, before the first step begins.
 * So it goes on while the line is broken, tells of it when the line is back, and nothing is done twice when one of the two lost what it knew.
 */
export interface MachineOptions {
  touch?: TouchHelper;
  server: string;
  key: string;
  dataDir: string;
  now?: () => number;
  executables?: AgentExecutables;
  painters?: Painters;
  listModels?: ListModels;
  openCodexUrl?: string;
  activityHome?: string;
  /** What tells this Mac from another that has a copy of its folder. */
  hardware?: string;
  /** How long it waits for the server before it goes on with its runs alone. */
  aloneMs?: number;
  /** The first and the longest pause before it tries the server again. */
  againMs?: [number, number];
  /** How often it looks for steps that an agent from outside took and never brought back. */
  tendMs?: number;
  log?: (line: string) => void;
}
interface Line { socket: WebSocket; told: Map<string, string> }
interface Who { id: string; hardware: string; copied?: boolean }
type Ask = (args: never) => unknown;

const HELLO_MS = 10_000, QUIET_MS = 35_000, HAS_MS = 10 * 60_000, TEND_MS = 30_000, STEADY_MS = 60_000, LAST_WORDS_MS = 3000, MOST_SAID = 256 * 1024 * 1024;
const isActive = ({ run }: Pick<RunDetail, 'run'>) => run.status === 'running' || run.status === 'waiting';

/** fetch throws a TypeError when the line breaks. What stands before a server that is not there answers with 502. */
const lostOnTheWay = (error: unknown) => error instanceof ApiError ? error.status >= 500 : error instanceof TypeError;

export function hardwareId(): string {
  try { return /"IOPlatformUUID" = "([^"]+)"/.exec(execFileSync('/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'], { encoding: 'utf8', timeout: 5000 }))?.[1] ?? ''; } catch { return ''; }
}

export class Machine {
  private readonly touch: Touch;
  private readonly windows = new Map<string, AbortController>();
  private readonly lock: ReturnType<typeof lockDataDirectory>;
  private readonly store: Store;
  private readonly runner: Runner;
  private readonly files: FileStore;
  private readonly activity: Activity;
  private readonly backup: DailyBackup;
  private readonly skills: SkillCatalog;
  private readonly models: ReturnType<typeof modelCatalog>;
  private readonly imagesDir: string;
  private readonly now: () => number;
  private readonly log: (line: string) => void;
  /** Runs whose files are being fetched. done: when it has begun, or will not. allowed: what its automation may do by itself, as it is by now. */
  private readonly starting = new Map<string, { stop: AbortController; done: Promise<void>; flow: string; allowed: Record<string, string> }>();
  /** Runs whose news is on its way. What happens meanwhile goes with the next. */
  private readonly telling = new Set<string>();
  private readonly brought = new Set<string>();
  /** Runs the server has yet to speak of before this Mac goes on with any. */
  private greeting?: Set<string>;
  private line?: Line;
  private socket?: WebSocket;
  private boards = new Map<string, string | undefined>();
  private opencodex = false;
  private begun = false;
  private closing = false;
  private closed = false;
  private tries = 0;
  private slow = false;
  private said = '';
  private hardware = '';
  private alone?: NodeJS.Timeout;
  private again?: NodeJS.Timeout;
  private has?: NodeJS.Timeout;
  private tends?: NodeJS.Timeout;

  constructor(private readonly options: MachineOptions) {
    const dataDir = resolve(options.dataDir), work = join(dataDir, 'work'), proxyUrl = options.openCodexUrl ?? openCodexUrl();
    mkdirSync(work, { recursive: true, mode: 0o700 });
    this.now = options.now ?? Date.now;
    this.log = options.log ?? (() => {});
    this.lock = lockDataDirectory(dataDir);
    try { this.store = new Store(join(dataDir, 'aflow.db')); } catch (error) { this.lock.close(); throw error; }
    this.touch = new Touch(dataDir, { now: this.now, helper: options.touch });
    this.imagesDir = join(dataDir, 'images');
    this.files = new FileStore(join(dataDir, 'files'));
    this.skills = new SkillCatalog(work, this.now);
    const gateway = () => this.opencodex ? 'opencodex' : 'cli', installed = (agent: AutomaticAgent) => onThisMac(options.executables?.[agent] ?? commandOf(agent));
    const models = this.models = modelCatalog(proxyUrl, this.now, { installed, gateway, list: options.listModels ?? cliModels(options.executables) });
    this.runner = new Runner(this.store, {
      now: this.now, cwd: work, executables: options.executables, skills: this.skills, imagesDir: this.imagesDir, files: this.files, painters: options.painters,
      proxyUrl: async () => { if (!this.opencodex) return; await models.ready(); return models.here ? proxyUrl : undefined; },
      smallModel: () => !models.codex || models.codex.some(({ id }) => id === SMALL) ? SMALL : undefined,
      folderOf: (id) => this.boards.get(id),
      passes: (run, snapshot, node, command) => { const hash = this.taken.allowed(run.id)[node.id]; return !!hash && allowedNow(snapshot, node, this.runner.workplace(run.flow_id), hash, command, run.locale); },
      held: (id) => this.taken.has(id) && !this.taken.kept(id),
      onChange: (detail) => { if (!isActive(detail)) this.taken.end(detail.run.id); void this.tell(detail.run.id); },
      onDoing: (flow_id, step) => this.send({ type: 'doing', flow_id, ...step }),
    });
    this.activity = new Activity(dataDir, (path) => this.tellActivity(path), options.activityHome);
    this.backup = new DailyBackup({ dir: join(dataDir, 'backup'), now: this.now, log: (line) => this.log('백업: ' + line), get: (path, signal) => this.fetch(path, { signal }) });
    const known = this.taken.self<{ boards: MachineBoard[]; opencodex: boolean }>('boards');
    if (known) this.settle(known);
  }

  private get taken() { return this.store.taken; }

  /** The name of this folder on this Mac. A copy of it on another Mac is another, and begins nothing before the server has spoken. */
  private who(): Who {
    const hardware = this.hardware ||= this.options.hardware ?? hardwareId(), kept = this.taken.self<Who>('instance');
    // One that could not be read just now says nothing about the folder.
    if (kept && (!hardware || kept.hardware === hardware)) return kept;
    const made: Who = kept && !kept.hardware ? { ...kept, hardware } : { id: randomUUID(), hardware, ...(kept && { copied: true }) };
    this.taken.setSelf('instance', made);
    return made;
  }

  start() {
    // Without the server it goes on with what it had begun. The server may have given a run up meanwhile, so it is asked first.
    if (!this.who().copied) this.waitAlone();
    this.has = setInterval(() => void this.tellHas(), HAS_MS);
    this.tends = setInterval(() => { if (this.begun) for (const { id } of this.taken.unsettled()) this.runner.tend(id); }, this.options.tendMs ?? TEND_MS);
    this.connect();
  }

  /** While the line is there the server is about to say what may go on, however long that takes. */
  private waitAlone() { this.alone = setTimeout(() => this.line ? this.waitAlone() : this.begin(), this.options.aloneMs ?? 60_000); }

  private begin() {
    clearTimeout(this.alone);
    if (this.begun || this.closing) return;
    this.begun = true;
    this.runner.recover();
  }

  // ---------------- the line ----------------

  private note(line: string) { if (line !== this.said) this.log(this.said = line); }

  private connect() {
    if (this.closing) return;
    const socket = new WebSocket(this.options.server.replace(/^http/, 'ws') + '/machine', { headers: { authorization: 'Bearer ' + this.options.key }, handshakeTimeout: HELLO_MS, maxPayload: MOST_SAID });
    const line: Line = { socket, told: new Map() };
    this.socket = socket;
    let quiet: NodeJS.Timeout | undefined, opened = Infinity;
    // The server knocks every ten seconds. A Mac that slept, or changed its network, may never hear that the line is gone.
    const heard = () => { clearTimeout(quiet); quiet = setTimeout(() => socket.terminate(), QUIET_MS); };
    socket.on('ping', heard);
    socket.on('open', () => {
      heard();
      if (this.closing) return socket.terminate();
      opened = Date.now();
      const runs = this.taken.unsettled().map(({ id, v }) => ({ id, v }));
      this.line = line;
      this.telling.clear();
      this.greeting = new Set(runs.map(({ id }) => id));
      this.send({ type: 'hello', protocol: MACHINE_PROTOCOL, runLanguage: true, touch: true, instance: this.who().id, host: hostname(), form: computerForm(), runs });
    });
    socket.on('message', (data) => {
      heard();
      if (this.line !== line || this.closed) return;
      try { this.hear(JSON.parse(data.toString()) as ToMachine); }
      catch (error) { this.log('서버의 말을 처리하지 못했습니다: ' + errorMessage(error)); socket.terminate(); }
    });
    socket.on('error', (error) => {
      if (this.closing) return;
      if (/: 401$/.test(error.message)) return this.unknown();
      this.note(/: 403$/.test(error.message) ? '서버가 이 Mac의 접속을 허용하지 않습니다. 같은 사람으로 Tailscale에 로그인되어 있는지, 주소가 서버에 정해 둔 tailnet 주소(AFLOW_TAILNET_ORIGIN)와 같은지 확인해 주세요.' : '서버에 연결하지 못했습니다. 계속 다시 연결합니다. (' + errorMessage(error) + ')');
    });
    socket.on('close', () => {
      clearTimeout(quiet);
      if (this.line === line) {
        this.line = undefined;
        for (const stop of this.windows.values()) stop.abort();
        // The server gives them again when the line is back.
        for (const { stop } of this.starting.values()) stop.abort();
        this.starting.clear();
        if (!this.closing && !this.slow) this.note('서버와 연결이 끊겼습니다. 하던 실행은 계속하고 다시 연결합니다.');
      }
      if (this.closing) return;
      // One that breaks soon after it opened is tried less and less often.
      if (Date.now() - opened > STEADY_MS) this.tries = 0;
      const [first, most] = this.options.againMs ?? [1000, 30_000], wait = this.slow ? most * 4 : Math.min(most, first * 2 ** Math.min(this.tries++, 10));
      this.again = setTimeout(() => this.connect(), wait * (0.8 + Math.random() * 0.4));
    });
  }

  private send(message: FromMachine) { const { socket } = this.line ?? {}; if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message)); }
  /** Something went wrong on the way. The server says everything again on a new line. */
  private broken(line: Line | undefined, error: unknown) {
    if (!line || this.line !== line) return;
    this.log('서버와 주고받지 못해 다시 연결합니다: ' + errorMessage(error));
    line.socket.terminate();
  }

  /** The server does not know this Mac: it was taken out, and its runs were ended there. */
  private unknown() {
    clearTimeout(this.alone);
    this.slow = true;
    this.note('서버가 이 Mac을 확인할 수 없습니다. bin/aflow-machine join <서버 주소>를 다시 실행해 주세요.');
    for (const { id } of this.taken.unsettled()) this.giveUp(id);
  }

  private hear(message: ToMachine) {
    switch (message.type) {
      case 'welcome': return this.welcome(message);
      case 'refused':
        // It may be another Mac that goes on with these runs now.
        clearTimeout(this.alone);
        this.slow = true;
        return this.note('서버가 연결을 거절했습니다. ' + message.reason);
      case 'boards': this.settle(message); this.tidy(); return void this.tellHas();
      case 'start': return withLocale(isAppLocale(message.order.run.locale) ? message.order.run.locale : 'ko', () => this.take(message.order));
      case 'kept': return this.kept(message);
      case 'stop': return this.stop(message.id, message.actor);
      case 'allowed': {
        const starting = this.starting.get(message.id);
        if (starting) starting.allowed = message.allowed;
        return this.taken.allow(message.id, message.allowed);
      }
      case 'forget':
        for (const [id, { stop, flow }] of this.starting) if (flow === message.flow_id) { stop.abort(); this.starting.delete(id); }
        return this.runner.deleteFlow(message.flow_id);
      case 'ask': return void withLocale(isAppLocale(message.locale) ? message.locale : 'ko', () => this.answer(message));
    }
  }

  private welcome(message: Extract<ToMachine, { type: 'welcome' }>) {
    const { copied, ...who } = this.who();
    if (copied) this.taken.setSelf('instance', who);
    this.slow = false;
    this.note('서버에 연결했습니다. 이 Mac의 이름은 ‘' + message.name + '’입니다.');
    this.settle(message);
    void this.tellHas();
    for (const path of this.boards.values()) if (path) this.tellActivity(path);
    this.backup.start();
    this.greeted();
  }
  private greeted() {
    if (!this.greeting || this.greeting.size) return;
    this.greeting = undefined;
    this.begin();
    this.tidy();
  }

  /** The boards that run here, and where. */
  private settle({ boards, opencodex }: { boards: MachineBoard[]; opencodex: boolean }) {
    this.boards = new Map(boards.map(({ flow_id, folder }) => [flow_id, folder]));
    if (this.opencodex !== opencodex) this.models.forget();
    this.opencodex = opencodex;
    this.taken.setSelf('boards', { boards, opencodex });
    this.activity.configure([...new Set(boards.flatMap(({ folder }) => folder ?? []))]);
  }
  /** What is left of boards that are not run here any more. */
  private tidy() {
    if (!this.begun || this.greeting) return;
    const busy = new Set(this.taken.unsettled().map(({ flow_id }) => flow_id));
    for (const { id } of this.store.flows()) if (!this.boards.has(id) && !busy.has(id)) this.runner.deleteFlow(id);
  }

  private async tellHas() {
    const { line } = this;
    if (!line) return;
    try {
      const models = await this.models(), skills = this.skills.list();
      if (this.line === line) this.once(line, 'has', { type: 'has', skills, models });
    } catch (error) { this.log('이 Mac의 모델을 확인하지 못했습니다: ' + errorMessage(error)); }
  }
  private tellActivity(path: string) { if (this.line) this.once(this.line, path, { type: 'activity', path, rows: this.activity.list(path) }); }
  /** Says it only when it is another than what was said last on this line. */
  private once(line: Line, about: string, message: FromMachine) {
    const now = JSON.stringify(message);
    if (line.told.get(about) === now) return;
    line.told.set(about, now);
    this.send(message);
  }

  // ---------------- runs ----------------

  private version(id: string) { return this.store.machines.version(id); }

  private take(order: RunOrder) {
    if (this.closing) return;
    const { id, automated = order.allowed !== undefined } = order.run;
    const locale = isAppLocale(order.run.locale) ? order.run.locale : 'ko';
    if (this.taken.has(id)) {
      if (automated) this.store.markAutomatedRun(id, locale);
      // During hello the server will say how much it has already kept.
      if (this.greeting?.has(id)) return;
      // Given before, and the server has heard nothing of it. It hears everything from the beginning, and until then nothing more begins.
      this.taken.keep(id, 0);
      return void this.tell(id);
    }
    const run: RunOrder['run'] = { ...order.run, locale, ...(automated && { automated: true }) };
    this.starting.get(id)?.stop.abort();
    const stop = new AbortController(), starting = { stop, flow: order.run.flow_id, allowed: order.allowed ?? {}, done: Promise.resolve() };
    this.starting.set(id, starting);
    starting.done = this.begins({ ...order, run }, stop.signal, () => starting.allowed).finally(() => { if (this.starting.get(id) === starting) this.starting.delete(id); });
  }
  private async begins({ run, snapshot, given, agents, lend = [] }: RunOrder, signal: AbortSignal, allowed: () => Record<string, string>) {
    const { id } = run, { line } = this;
    const wanted = new Map([...snapshot.nodes.flatMap(filesIn), ...filesIn(given), ...lend].map((file) => [file.id, file]));
    let away = true;
    try {
      for (const file of wanted.values()) await this.fetchFile(file, signal);
      if (signal.aborted) return;
      away = false;
      // Its runs belong to a board. The board itself stays with the server.
      this.store.saveDoc({ flow: snapshot.flow, nodes: [], edges: [] });
      const files = lend.length ? this.files.lend(lend) : [];
      this.runner.create(snapshot, { ...run.inputs, ...(files.length && { file: files[0], files }) }, run.created_by, undefined, { run, given, agents, record: () => this.taken.add(id, allowed()) });
    } catch (error) {
      if (signal.aborted || this.closing) return;
      // Trouble on the way to the server is no reason: it gives the run again. Everything else is.
      if (away && lostOnTheWay(error)) this.broken(line, error);
      else {
        const problem = error instanceof ApiError && error.details.problemText;
        const errorText = isAutomationMessage(problem) ? problem : error instanceof ApiError ? { source: error.message } : undefined;
        this.send({ type: 'declined', id, error: errorMessage(error), errorText });
      }
    }
  }

  /** Tells what came of a run since the server last kept it. now: an answer that counts on it follows. */
  private async tell(id: string, now = false): Promise<void> {
    const { line } = this;
    if (!line || this.greeting?.has(id) || !this.taken.has(id) || this.telling.has(id) && !now) return;
    const { run, steps, approvals, events } = this.runner.get(id), v = events.at(-1)?.seq ?? 0, kept = this.taken.kept(id);
    if (v <= kept) return;
    this.telling.add(id);
    try {
      // The pictures are there before anything speaks of them.
      for (const step of steps) for (const { image } of deckIn(step.output)?.items ?? []) if (image) await this.bringImage(id, image);
    } catch (error) { return this.broken(line, error); }
    if (this.line === line) this.send({ type: 'news', news: { id, v, run, steps, approvals, events: events.filter(({ seq }) => seq > kept), ...(!isActive({ run }) && { ended: this.taken.end(id) }) } });
  }

  private kept({ id, v, over }: Extract<ToMachine, { type: 'kept' }>) {
    this.telling.delete(id);
    if (this.taken.has(id)) {
      if (over) this.giveUp(id);
      else {
        const held = !this.taken.kept(id);
        this.taken.keep(id, v);
        // The server has it too now. Before it has looked through what it had begun, this Mac begins nothing.
        if (held && v && this.begun) this.runner.go(id);
        if (this.version(id) <= v && !isActive(this.runner.get(id))) void rm(join(this.imagesDir, id), { recursive: true, force: true }).catch(() => {});
      }
    }
    const first = this.greeting?.delete(id);
    if (!over) void this.tell(id);
    if (first) this.greeted();
  }
  /** The server ended it. Whatever still goes on here for it stops. */
  private giveUp(id: string) {
    if (isActive(this.runner.get(id))) this.runner.cancel(id, 'system');
    this.taken.keep(id, this.version(id));
  }

  private stop(id: string, actor: string) {
    const starting = this.starting.get(id);
    if (!this.taken.has(id)) {
      starting?.stop.abort();
      this.starting.delete(id);
      const source = '시작하기 전에 멈췄습니다.';
      return this.send({ type: 'declined', id, error: source, errorText: { source } });
    }
    // One that came to its end first stays as it ended.
    if (isActive(this.runner.get(id))) this.runner.cancel(id, actor);
    void this.tell(id);
  }

  // ---------------- what the server asks ----------------

  private async answer({ n, what, args }: Extract<ToMachine, { type: 'ask' }>) {
    const { line } = this, ask = Object.hasOwn(this.asks, what) ? this.asks[what] : undefined;
    const id = what.startsWith('touch') ? undefined : (args as { id?: string }).id;
    let answer: Omit<Extract<FromMachine, { type: 'answer' }>, 'type' | 'n'>;
    try {
      if (!ask) throw new ApiError(400, '이 Mac의 Anthill이 할 수 없는 일입니다. 이 Mac에서 업데이트해 주세요.');
      if (id !== undefined) await this.starting.get(id)?.done;
      answer = { value: await ask(args as never) };
    } catch (error) {
      if (!(error instanceof ApiError)) console.error('서버의 물음에 답하지 못했습니다:', error);
      answer = { error: errorMessage(error), ...(error instanceof ApiError && { status: error.status, details: error.details }) };
    }
    if (id !== undefined && !this.closed) await this.tell(id, true);
    if (this.line === line) this.send({ type: 'answer', n, ...answer });
  }
  private mine(id: string) { if (!this.taken.has(id)) throw new ApiError(404, '실행을 찾을 수 없습니다.'); return id; }
  /** Nothing is handed out before the server has the run too. Right after the start its word is a moment away. */
  private async held(id: string) {
    const { line } = this;
    this.mine(id);
    for (let i = 0; i < 40 && this.line === line && !this.closing && !this.taken.kept(id); i++) await pause(50);
    // Whoever asked has been told by now that this Mac is away, so a step would go to nobody.
    if (this.line !== line || this.closing) throw new ApiError(409, '연결이 끊겨 단계를 넘기지 못했습니다. 다시 요청해 주세요.');
  }

  private readonly asks: Record<string, Ask> = {
    'touch.ready': () => this.touch.ready(),
    'touch.close': ({ id }: { id: string }) => this.windows.get(id)?.abort(),
    touch: async ({ id, text, make, trusted }: { id: string; text: string; make: boolean; trusted?: string }) => {
      const stop = new AbortController();
      this.windows.set(id, stop);
      try { return await (make ? this.touch.enroll(text, stop.signal, trusted) : this.touch.sign(text, stop.signal, trusted!)); }
      finally { this.windows.delete(id); }
    },
    next: async ({ id, actor, agent }: { id: string; actor: string; agent?: AgentName }) => { await this.held(id); return this.runner.next(id, actor, agent); },
    submit: ({ id, node, actor, submission }: { id: string; node: string; actor: string; submission: Parameters<Runner['submit']>[3] }) => { const { run, ...verdict } = this.runner.submit(this.mine(id), node, actor, submission); return verdict; },
    decide: ({ id, how }: { id: string; how: Parameters<Runner['decide']> extends [string, ...infer Rest] ? Rest : never }) => {
      this.runner.decide(this.mine(id), ...how);
      // The runner asks again by itself. A version before 1.9 that opens this folder reads only what is written here.
      if (how[7]) this.taken.allow(id, {});
    },
    confirm: ({ id, how }: { id: string; how: Parameters<Runner['confirm']> extends [string, ...infer Rest] ? Rest : never }) => { this.runner.confirm(this.mine(id), ...how); },
    auto: ({ id, agents }: { id: string; agents: AgentName[] }) => { this.runner.startAuto(this.mine(id), agents); },
    gates: ({ snapshot, allowed, locale }: { snapshot: FlowDoc; allowed: Record<string, Allowed>; locale?: unknown }) => gatesOf(snapshot, this.runner.workplace(snapshot.flow.id), allowed, (node, hash) => this.store.isTrusted(snapshot.flow.id, node, hash), isAppLocale(locale) ? locale : 'ko'),
    trusted: ({ flow_id }: { flow_id: string }) => this.store.trustedCommands(flow_id),
    revoke: ({ flow_id, node, hash }: { flow_id: string; node: string; hash: string }) => { this.store.revokeTrust(flow_id, node, hash); },
    folder: ({ path }: { path: string }) => realFolder(path) ?? null,
    read: async ({ path }: { path: string }) => await readFolder(path) ?? null,
    take: async ({ path, names }: { path: string; names: string[] }) => {
      const taken: TakenFile[] = [];
      for (const file of await takeFiles(this.files, path, names)) taken.push({ ...file, ref: typeof file.ref === 'string' ? file.ref : await this.bringFile(file.ref) });
      return taken;
    },
    project: ({ path }: { path: string }) => projectFolder(path) ?? null,
    pick: () => pickFolder(),
    catalog: () => discoverProjects(this.options.activityHome ?? homedir(), programHomes(this.options.activityHome)),
    rules: ({ path, harness, session }: { path: string; harness: 'codex' | 'claude'; session: string | null }) =>
      rulesOf(this.activity, path, harness, session, () => [...this.boards.values()].includes(path) && projectFolder(path) === path, this.options.activityHome),
  };

  // ---------------- files ----------------

  private fetch(path: string, init: RequestInit = {}) { return fetch(this.options.server + '/api/machine' + path, { ...init, redirect: 'error', headers: { authorization: 'Bearer ' + this.options.key, 'x-anthill-locale': requestLocale() } }); }
  private async ask(path: string, init?: RequestInit) {
    const response = await this.fetch(path, init);
    if (response.ok) return response;
    const { error, problemText } = await response.json().catch(() => ({})) as { error?: unknown; problemText?: unknown };
    if (typeof error === 'string') throw new ApiError(response.status, error, isAutomationMessage(problemText) ? { problemText } : {});
    const source = '서버가 HTTP {0}로 답했습니다.';
    throw new ApiError(response.status, tr(requestLocale(), source, response.status), { problemText: { source, values: [response.status] } });
  }

  private async fetchFile({ id, name }: FileRef, signal: AbortSignal) {
    if (existsSync(this.files.path(id))) return;
    const { body } = await this.ask('/files/' + id, { signal }), got = body && await this.files.take(Readable.fromWeb(body as Parameters<typeof Readable.fromWeb>[0]), name);
    if (got?.id !== id) {
      const source = '파일이 온전히 오지 않았습니다: {0}';
      throw new ApiError(502, tr(requestLocale(), source, name), { problemText: { source, values: [name] } });
    }
  }
  private from(path: string, method: string): RequestInit { return { method, body: Readable.toWeb(createReadStream(path)) as ReadableStream, duplex: 'half' } as RequestInit; }
  /** The server keeps a copy too: the steps on the board show it. */
  private async bringFile(ref: FileRef): Promise<FileRef | string> {
    try { return (await (await this.ask('/files?name=' + encodeURIComponent(ref.name), this.from(this.files.path(ref.id), 'POST'))).json() as { file: FileRef }).file; }
    catch (error) { if (error instanceof ApiError && error.status < 500) return ref.name + ' (' + error.message + ')'; throw error; }
  }
  private async bringImage(run: string, name: string) {
    const path = join(this.imagesDir, run, name), known = run + '/' + name;
    if (this.brought.has(known) || !existsSync(path)) return;
    try { await this.ask('/images/' + run + '/' + name, this.from(path, 'PUT')); }
    // The run is told of without a picture that the server does not take.
    catch (error) { if (!(error instanceof ApiError) || error.status >= 500) throw error; this.log('그림을 서버로 보내지 못했습니다: ' + error.message); }
    this.brought.add(known);
  }

  // ---------------- the end ----------------

  /** Stops what goes on here, and says so while the line is still there. The rest is told when it opens again. */
  close() { return this.over ??= this.end(); }
  private over?: Promise<void>;
  private async end() {
    this.closing = true;
    for (const stop of this.windows.values()) stop.abort();
    clearTimeout(this.alone);
    clearTimeout(this.again);
    clearInterval(this.has);
    clearInterval(this.tends);
    for (const { stop } of this.starting.values()) stop.abort();
    try {
      await Promise.all([this.runner.close(), this.backup.close()]);
      if (this.line && !this.greeting) await Promise.race([Promise.all(this.taken.unsettled().map(({ id }) => this.tell(id, true))), new Promise((done) => setTimeout(done, LAST_WORDS_MS).unref())]);
    } finally {
      this.closed = true;
      const { line, socket } = this;
      this.line = undefined;
      line?.socket.close(1001);
      // One that is still being opened is given up at once.
      if (socket !== line?.socket) socket?.terminate();
      setTimeout(() => line?.socket.terminate(), 1000).unref();
      this.activity.close();
      try { this.store.close(); } finally { this.lock.close(); }
    }
  }
}
