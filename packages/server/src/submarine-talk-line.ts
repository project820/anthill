import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { errorMessage } from './errors.ts';
import { openGate, type TalkGate } from './submarine-talk-gate.ts';
import { checkedProfile, failure, lendCodex, LunaError, onThisMac, type LunaOptions, type ModelProfile } from './submarine-luna.ts';

type Turn = { status: string; error?: { message?: string } | null };
type Message = { id?: number; method?: string; params?: any; result?: any; error?: { message?: string } };
export interface ToolAnswer { ok: boolean; text: string }
/** What the program tells about the answer that is going on. */
export interface LineEvents {
  /** Whether the thread may still ask the model anything. Asked before every request. */
  open(): boolean;
  delta(text: string, item: string): void;
  tool(name: string, given: Record<string, any>): ToolAnswer;
  /** The model goes on with a summary of what it knew, so it no longer has the texts themselves. */
  compacted(): void;
  /** The answer ended. With an error the line is dead and has to be opened anew. */
  over(error?: LunaError): void;
}

const ASKED_MS = 15_000, SETTLE_MS = 3000, MOST_HEARD = 1024 * 1024;
const ITEMS = ['userMessage', 'agentMessage', 'reasoning', 'dynamicToolCall', 'contextCompaction'];

/** One Codex app-server with one thread, for as long as the talk goes on. It has no tools but the ones given here. */
export class TalkLine {
  live = true;
  private child!: ChildProcessWithoutNullStreams;
  private next = 1;
  private readonly waiting = new Map<number, { ok(value: any): void; no(error: Error, refused?: boolean): void }>();
  private thread = '';
  /** '?' until Codex has named the turn that was asked for. */
  private turn = '';
  private stopping = false;
  /** Called once Codex is known to have taken the words that began the turn. */
  private taken?: () => void;
  /** Words are on their way to the answer that is going on. Its end waits until it is known whether they made it. */
  private steering = false;
  private ended?: Turn;
  private settled: (() => void)[] = [];
  private complaint = '';

  private constructor(private readonly profile: ModelProfile, private readonly lent: Awaited<ReturnType<typeof lendCodex>>, private readonly gate: TalkGate, private readonly events: LineEvents) {}

  static async open(given: ModelProfile, { codexHome, executable, proxyUrl }: LunaOptions, rules: string, tools: readonly { name: string }[], events: LineEvents, ending: AbortSignal): Promise<TalkLine> {
    const profile = checkedProfile(given);
    if (!executable || !codexHome || !proxyUrl) throw new LunaError('offline', '모델 실행 환경을 지정하지 않아 묻지 않았습니다.');
    if (!onThisMac(proxyUrl)) throw new LunaError('offline', '이 Mac의 OpenCodex 주소가 아니어서 묻지 않았습니다.');
    const gate = await openGate({ to: proxyUrl, model: profile.model, tools: tools.map(({ name }) => name), open: () => events.open() });
    const lent = await lendCodex(profile, { codexHome, proxyUrl: gate.url }).catch((error) => { gate.close(); throw error; });
    const line = new TalkLine(profile, lent, gate, events);
    ending.addEventListener('abort', () => void line.close(), { once: true });
    try {
      if (ending.aborted) throw new LunaError('aborted', '대화를 닫았습니다.');
      line.run(executable);
      await line.ask('initialize', { clientInfo: { name: 'anthill', title: null, version: '0' }, capabilities: { experimentalApi: true, requestAttestation: false } });
      line.send({ method: 'initialized', params: {} });
      const { model, thread } = await line.ask('thread/start', {
        model: profile.model, serviceTier: profile.tier, cwd: line.lent.cwd, ephemeral: true, sandbox: 'read-only', approvalPolicy: 'never',
        environments: [], baseInstructions: rules, developerInstructions: '', dynamicTools: tools,
      });
      if (model !== profile.model) throw new LunaError('model', '고른 모델과 다른 모델이 골라졌습니다.');
      if (typeof thread?.id !== 'string' || !thread.id) throw new LunaError('failed', 'Codex의 대화 식별자를 확인하지 못했습니다.');
      line.thread = thread.id;
      return line;
    } catch (error) {
      await line.close();
      throw error instanceof LunaError ? error : line.failure(errorMessage(error));
    }
  }

  get answering() { return this.live && !!this.turn && !this.stopping; }

  /** taken: called as soon as the model has the words, whatever comes first. */
  async start(text: string, taken: () => void): Promise<void> {
    this.turn = '?';
    this.stopping = false;
    this.taken = taken;
    await this.ask('turn/start', { threadId: this.thread, effort: this.profile.effort, environments: [], input: input(text) }, {
      yes: ({ turn }) => {
        this.took();
        if (this.turn !== '?') return;
        this.turn = turn.id;
        if (this.stopping) this.interrupt();
      },
      no: () => this.settle(),
    });
  }
  private took() { const { taken } = this; this.taken = undefined; taken?.(); }

  /**
   * Joins words to the answer that is going on. joined: called as soon as they are, before anything more of the answer is
   * read. False when they were refused. Throws when nobody can say, and then they must not be sent again either.
   */
  async steer(text: string, joined: () => void): Promise<boolean> {
    if (!this.answering || this.turn === '?') return false;
    let refused = false;
    this.steering = true;
    try {
      await this.ask('turn/steer', { threadId: this.thread, expectedTurnId: this.turn, input: input(text) }, { yes: () => { joined(); this.steered(); }, no: () => { refused = true; } });
      return true;
    } catch (error) {
      if (refused) return false;
      throw error;
    } finally { this.steered(); }
  }
  private steered() { const { ended } = this; this.steering = false; this.ended = undefined; if (ended) this.finish(ended); }

  interrupt(): void {
    if (!this.live || !this.turn) return;
    this.stopping = true;
    if (this.turn !== '?') void this.ask('turn/interrupt', { threadId: this.thread, turnId: this.turn }).catch(() => {});
  }

  /** Waits for an answer that was stopped to come to its end. One that does not is ended with its program. */
  async quiet(): Promise<void> {
    if (!this.live || !this.turn) return;
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([new Promise<void>((done) => this.settled.push(done)), new Promise<void>((done) => { timer = setTimeout(done, SETTLE_MS); })]);
    clearTimeout(timer);
    if (this.turn) await this.close();
  }

  /** What Codex says about its failure names the gate that it asked. */
  private failure(said: string) { return failure(this.gate.hide(said)); }

  private closing?: Promise<void>;
  close(): Promise<void> {
    return this.closing ??= (async () => {
      this.live = false;
      this.gate.close();
      this.settle();
      for (const { no } of this.waiting.values()) no(new LunaError('aborted', '대화를 닫았습니다.'));
      this.waiting.clear();
      if (this.child?.pid !== undefined && this.child.exitCode === null && this.child.signalCode === null) {
        const gone = new Promise<void>((done) => this.child.once('close', () => done()));
        try { process.kill(-this.child.pid, 'SIGKILL'); } catch { this.child.kill('SIGKILL'); }
        await gone;
      }
      await this.returnLogin();
      await this.lent.remove();
    })();
  }

  private returnLogin() { return this.lent.giveBack().catch((error) => console.error('Codex 로그인을 되돌려 쓰지 못했습니다:', errorMessage(error))); }
  private settle() { this.taken = this.ended = undefined; this.turn = ''; this.stopping = false; for (const done of this.settled.splice(0)) done(); }

  private run(executable: string) {
    const { args, cwd, env } = this.lent;
    this.child = spawn(executable, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
    let rest = '';
    this.child.stdin.on('error', () => {}); // It may end before it has read everything.
    this.child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      const all = this.complaint + chunk;
      // Nobody could tell what half an address was.
      this.complaint = all.length > 4000 ? all.slice(-4000).replace(/^\S+/, '') : all;
    });
    this.child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      const lines = (rest + chunk).split('\n');
      rest = lines.pop()!;
      if (rest.length > MOST_HEARD) return this.fail(new LunaError('failed', '모델의 답이 너무 깁니다.'));
      for (const line of lines) {
        if (!this.live) return;
        if (!line.trim()) continue;
        try { this.hear(JSON.parse(line)); } catch { this.fail(new LunaError('failed', 'Codex의 응답을 읽지 못했습니다.')); }
      }
    });
    this.child.once('error', (error) => this.fail(new LunaError('offline', this.gate.hide(error.message))));
    this.child.once('close', () => this.fail(this.failure(this.complaint || 'Codex가 답하기 전에 끝났습니다.')));
  }

  /** Whatever breaks ends the program too, so that nothing half done is talked on with. */
  private fail(error: LunaError) {
    if (!this.live) return;
    for (const { no } of this.waiting.values()) no(error);
    this.waiting.clear();
    void this.close();
    this.events.over(error);
  }

  private send(message: Message) { this.child.stdin.write(JSON.stringify(message) + '\n'); }
  /** yes and no: seen to at once when Codex answers, before the next line is read. */
  private ask(method: string, params: object, { yes, no }: { yes?: (result: any) => void; no?: () => void } = {}): Promise<any> {
    if (!this.live) return Promise.reject(new LunaError('failed', '대화 연결이 끊겼습니다.'));
    const id = this.next++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.waiting.delete(id); reject(new LunaError('timeout', 'Codex가 제때 답하지 않았습니다.')); }, ASKED_MS);
      this.waiting.set(id, { ok: (value) => { clearTimeout(timer); yes?.(value); resolve(value); }, no: (error, refused) => { clearTimeout(timer); if (refused) no?.(); reject(error); } });
      this.send({ id, method, params });
    });
  }

  private hear({ id, method, params, result, error }: Message) {
    if (!method) {
      const one = this.waiting.get(id!);
      this.waiting.delete(id!);
      if (error) one?.no(this.failure(error.message ?? ''), true); else one?.ok(result);
      return;
    }
    const turn = params?.turnId ?? params?.turn?.id, mine = !!this.turn && (this.turn === '?' || turn === this.turn);
    if (id !== undefined) {
      if (mine) this.took();
      if (method !== 'item/tool/call') return this.fail(new LunaError('failed', '모델이 허용하지 않은 도구를 쓰려고 했습니다.'));
      const { ok, text } = mine && !this.stopping ? this.events.tool(String(params.tool), params.arguments ?? {}) : { ok: false, text: '사람이 멈췄다. 더 하지 않는다.' };
      // The tool found that this thread must not go on.
      if (!this.live) return;
      return this.send({ id, result: { success: ok, contentItems: [{ type: 'inputText', text }] } });
    }
    if (method === 'model/rerouted') return this.fail(new LunaError('model', '고른 모델 대신 다른 모델이 답했습니다.'));
    if (method === 'item/started' && !ITEMS.includes(params.item?.type)) return this.fail(new LunaError('failed', '모델이 허용하지 않은 도구를 쓰려고 했습니다.'));
    if (method === 'thread/compacted' || method === 'item/completed' && params.item?.type === 'contextCompaction') this.events.compacted();
    if (!mine) return;
    this.took();
    if (method === 'item/agentMessage/delta') { if (!this.stopping) this.events.delta(String(params.delta), String(params.itemId)); }
    // Codex may go on trying by itself. Somebody is waiting, so the first failure counts.
    else if (method === 'error') this.fail(this.failure([params.error?.message, params.error?.additionalDetails].filter(Boolean).join(' ')));
    else if (method === 'turn/completed') { if (this.steering) this.ended = params.turn; else this.finish(params.turn); }
  }

  private finish({ status, error }: Turn) {
    const stopped = this.stopping;
    if (status !== 'completed' && !stopped) return this.fail(this.failure(error?.message ?? String(status)));
    this.settle();
    void this.returnLogin();
    if (!stopped) this.events.over();
  }
}

const input = (text: string) => [{ type: 'text', text, text_elements: [] }];
