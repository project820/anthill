import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { errorMessage } from './errors.ts';
import { unavailable } from './models.ts';
import { childEnvironment } from './process.ts';
import { openTools, type ToolServer } from './submarine-claude-tools.ts';
import { checkedProfile, failure, LunaError, onThisMac, type ModelProfile } from './submarine-luna.ts';
import type { LineEvents, ToolAnswer } from './submarine-talk-line.ts';

export interface ClaudeOptions {
  executable?: string;
  /** Whose login it is. The keychain is found by it. */
  home?: string;
  /** Only when Claude Code keeps its login anywhere but in its usual place. */
  configDir?: string;
  /** Stands in for Anthropic in tests. It has to be on this Mac, and no login is used. */
  fake?: { url: string; key: string };
}

const ASKED_MS = 15_000, SETTLE_MS = 3000, MOST_HEARD = 1024 * 1024;
const SERVER = 'board', OPENING = 'open', calledBy = (name: string) => 'mcp__' + SERVER + '__' + name;

/** One request for each step of an answer, and none for anything else. */
const QUIET = {
  CLAUDE_CODE_MAX_RETRIES: '0', CLAUDE_CODE_DISABLE_NONSTREAMING_FALLBACK: '1', CLAUDE_CODE_DISABLE_REFUSAL_RETRY: '1',
  CLAUDE_CODE_NO_MODEL_FALLBACK: '1', CLAUDE_CODE_DISABLE_MODEL_ACCESS_FALLBACK: '1', CLAUDE_CODE_DISABLE_REFUSAL_FALLBACK: '1',
  DISABLE_COMPACT: '1', DISABLE_AUTO_COMPACT: '1',
  ENABLE_TOOL_SEARCH: 'false', ENABLE_CLAUDEAI_MCP_SERVERS: 'false', CLAUDE_CODE_DISABLE_ADVISOR_TOOL: '1',
  CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', CLAUDE_CODE_DISABLE_FILE_MENTIONS: '1', CLAUDE_CODE_DISABLE_ENVIRONMENT_INFO: '1',
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', CLAUDE_CODE_DISABLE_TERMINAL_TITLE: '1', DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1', DISABLE_AUTOUPDATER: '1',
  CLAUDE_CODE_SKIP_PROMPT_HISTORY: '1',
};

/** One Claude Code with one conversation, for as long as the talk goes on. It asks Anthropic by its own login and has no tools but the ones given here. */
export class ClaudeLine {
  live = true;
  private child!: ChildProcessWithoutNullStreams;
  private readonly called: readonly string[];
  /** The name that the words of the turn went in by. */
  private turn = '';
  private stopping = false;
  /** Waits until the program is there, or until it has taken the words that begin a turn. */
  private waiting?: { yes(): void; no(error: LunaError): void };
  private taken?: () => void;
  private settled: (() => void)[] = [];
  /** The message that is being written. None when the turn never got to the model. */
  private message = '';
  /** Uses of tools that the answer has told of, and those that came in before that. */
  private readonly told = new Set<string>();
  private readonly early = new Map<string, () => void>();
  private complaint = '';

  private constructor(private readonly model: string, private readonly names: readonly string[], private readonly folder: string, private readonly events: LineEvents) { this.called = names.map(calledBy).sort(); }
  private tools!: ToolServer;

  static async open(given: ModelProfile, { executable, home, configDir, fake }: ClaudeOptions, rules: string, tools: readonly { name: string }[], events: LineEvents, ending: AbortSignal): Promise<ClaudeLine> {
    const { model: chosen, effort } = checkedProfile(given), model = chosen.replace(/^anthropic\//, '');
    if (!/^claude-[\w.-]+$/.test(model)) throw new LunaError('model', 'Claude 모델이 아니어서 묻지 않았습니다.');
    if (!executable || !home) throw new LunaError('offline', '모델 실행 환경을 지정하지 않아 묻지 않았습니다.');
    if (fake && !onThisMac(fake.url)) throw new LunaError('offline', '이 Mac의 시험 서버가 아니어서 묻지 않았습니다.');
    // The model may be told where it runs, so the path says nothing of the person or the board.
    const folder = await mkdtemp(join(tmpdir(), 'aflow-talk-')), line = new ClaudeLine(model, tools.map(({ name }) => name), folder, events);
    ending.addEventListener('abort', () => void line.close(), { once: true });
    try {
      const cwd = join(folder, 'work'), scratch = join(folder, 'tmp'), config = join(folder, 'tools.json');
      line.tools = await openTools({ tools, use: (name, input, id) => line.use(name, input, id) });
      await Promise.all([mkdir(cwd), mkdir(scratch), writeFile(config, JSON.stringify({ mcpServers: { [SERVER]: { type: 'http', url: line.tools.url, headers: { Authorization: 'Bearer ' + line.tools.key }, alwaysLoad: true } } }), { mode: 0o600 })]);
      if (ending.aborted || !line.live) throw closed();
      const env = { ...childEnvironment(), HOME: home, TMPDIR: scratch, CLAUDE_CODE_TMPDIR: scratch, ...QUIET, ...(configDir && { CLAUDE_CONFIG_DIR: configDir }), ...(fake && { ANTHROPIC_BASE_URL: fake.url, ANTHROPIC_API_KEY: fake.key }) };
      line.run(executable, [
        '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
        // Restricted: it reads no settings of the person, and other sessions on this Mac cannot send words to it.
        '--restricted', '--setting-sources', '', '--disable-slash-commands', '--no-session-persistence', '--no-chrome', '--prompt-suggestions', 'false',
        '--tools', '', '--strict-mcp-config', '--mcp-config', config, '--allowedTools', line.called.join(), '--permission-mode', 'dontAsk',
        '--system-prompt', rules, '--model', model, '--effort', effort,
      ], cwd, env);
      await line.wait(() => line.send({ type: 'control_request', request_id: OPENING, request: { subtype: 'initialize' } }));
      await Promise.race([line.tools.listed, new Promise<void>((_, no) => { setTimeout(() => no(late()), ASKED_MS).unref(); })]);
      if (!line.live) throw closed();
      return line;
    } catch (error) {
      await line.close();
      throw error instanceof LunaError ? error : reason(errorMessage(error));
    }
  }

  get answering() { return this.live && !!this.turn && !this.stopping; }

  /** taken: called as soon as the words are part of the conversation, before anything of the answer. Never for words that were stopped before that. */
  async start(text: string, taken: () => void): Promise<void> {
    if (!this.live) throw new LunaError('failed', '대화 연결이 끊겼습니다.');
    if (!this.permitted()) throw closed();
    this.turn = randomUUID();
    this.stopping = false;
    this.message = '';
    this.taken = taken;
    await this.wait(() => this.send({ type: 'user', uuid: this.turn, message: { role: 'user', content: [{ type: 'text', text }] } }));
  }
  private took() { const { taken, waiting } = this; this.taken = this.waiting = undefined; taken?.(); waiting?.yes(); }

  /**
   * Always refused. Claude Code takes words into a running answer only when a tool comes back after them. Otherwise it keeps
   * them for a turn of their own, and nobody can tell beforehand which it will be.
   */
  async steer(_text: string, _joined: () => void): Promise<boolean> { return false; }

  interrupt(): void {
    if (!this.live || !this.turn || this.stopping) return;
    this.stopping = true;
    this.send({ type: 'control_request', request_id: randomUUID(), request: { subtype: 'interrupt', cancel_queued: true } });
  }

  /** Waits for an answer that was stopped to come to its end. One that does not is ended with its program. */
  async quiet(): Promise<void> {
    if (!this.live || !this.turn) return;
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([this.settling(), new Promise<void>((done) => { timer = setTimeout(done, SETTLE_MS); })]);
    clearTimeout(timer);
    if (this.turn) await this.close();
  }

  private closing?: Promise<void>;
  /** The program is told to end before this returns. What it was told lives nowhere else. */
  close(): Promise<void> {
    return this.closing ??= (async () => {
      this.live = false;
      const { child } = this, runs = child?.pid !== undefined && child.exitCode === null && child.signalCode === null;
      const gone = runs && new Promise<void>((done) => child.once('close', () => done()));
      if (runs) try { process.kill(-child.pid!, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
      this.waiting?.no(closed());
      this.settle();
      this.tools?.close();
      await gone;
      await rm(this.folder, { recursive: true, force: true });
    })();
  }

  private settling() { return new Promise<void>((done) => this.settled.push(done)); }
  private settle() {
    this.taken = this.waiting = undefined;
    this.turn = '';
    this.stopping = false;
    for (const done of [...this.settled.splice(0), ...this.early.values()]) done();
    this.told.clear();
    this.early.clear();
  }

  /** Asked right before anything goes to the program: what it has, it sends on by itself. */
  private permitted(): boolean {
    try { if (this.events.open()) return true; } catch { /* Nobody can say. */ }
    this.fail(closed());
    return false;
  }

  /** What the model wants of a tool. Without an answer it cannot ask anything more. */
  private async use(name: string, given: Record<string, any>, id?: string): Promise<ToolAnswer | undefined> {
    // The answer up to here comes by another way. It is read first, and with it which model it is from.
    if (id && this.turn && !this.told.has(id)) await new Promise<void>((done) => this.early.set(id, done));
    if (!this.live || !this.turn) return;
    if (!this.names.includes(name)) return void this.fail(foreign());
    let answer: ToolAnswer | undefined;
    if (!this.stopping) {
      if (!this.permitted()) return;
      answer = this.events.tool(name, given);
      // The tool may have found that this conversation must not go on, or have ended the answer.
      if (!this.live || !this.stopping && !this.permitted()) return;
    }
    if (!this.stopping) return answer;
    // An answer now could overtake the stop and bring about one more question.
    await this.settling();
    return;
  }

  private run(executable: string, args: string[], cwd: string, env: NodeJS.ProcessEnv) {
    this.child = spawn(executable, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
    let rest = '';
    this.child.stdin.on('error', () => {}); // It may end before it has read everything.
    this.child.stderr.setEncoding('utf8').on('data', (chunk: string) => { this.complaint = (this.complaint + chunk).slice(-4000); });
    this.child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      const lines = (rest + chunk).split('\n');
      rest = lines.pop()!;
      if (rest.length > MOST_HEARD) return this.fail(new LunaError('failed', '모델의 답이 너무 깁니다.'));
      for (const line of lines) {
        if (!this.live) return;
        if (!line.trim()) continue;
        try { this.hear(JSON.parse(line)); } catch { this.fail(new LunaError('failed', 'Claude의 응답을 읽지 못했습니다.')); }
      }
    });
    this.child.once('error', (error) => this.fail(new LunaError('offline', unavailable('claude', error.message) ?? 'Claude를 시작하지 못했습니다. 설치 상태를 확인하세요.')));
    this.child.once('close', () => this.fail(reason(this.complaint || 'Claude가 답하기 전에 끝났습니다.')));
  }

  /** Whatever breaks ends the program too, so that nothing half done is talked on with. */
  private fail(error: LunaError) {
    if (!this.live) return;
    this.waiting?.no(error);
    void this.close();
    this.events.over(error);
  }

  private send(message: object) { this.child.stdin.write(JSON.stringify(message) + '\n'); }
  private wait(ask: () => void): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.fail(late()), ASKED_MS);
      this.waiting = { yes: () => { clearTimeout(timer); resolve(); }, no: (error) => { clearTimeout(timer); reject(error); } };
      ask();
    });
  }

  private hear(message: any) {
    const { type, subtype } = message;
    if (type === 'control_response') { if (message.response?.request_id === OPENING) this.took(); return; }
    // It only asks when something is to be allowed that is not.
    if (type === 'control_request') return this.fail(foreign());
    if (type === 'system') {
      if (subtype === 'init' && [...message.tools ?? []].sort().join() !== this.called.join()) return this.fail(foreign());
      if (/fallback/.test(subtype)) return this.fail(other());
      if (subtype === 'compact_boundary') this.events.compacted();
    }
    const from = type === 'stream_event' && message.event?.type === 'message_start' ? message.event.message?.model : type === 'assistant' ? message.message?.model : undefined;
    if (from !== undefined && from !== '<synthetic>' && !this.isMine(from)) return this.fail(other());
    const about = message.command_uuid ?? message.user_message_uuid ?? message.user_message_uuids?.[0];
    if (!this.turn || about !== undefined && about !== this.turn) return;
    if (type === 'command_lifecycle' && message.state === 'started' || type === 'stream_event' || type === 'result') this.took();
    // The stop came before the words were taken in. They are forgotten, and no result follows.
    if (type === 'command_lifecycle' && message.state === 'cancelled') { this.waiting?.yes(); return this.settle(); }
    if (type === 'stream_event') this.written(message.event);
    else if (type === 'result') this.finish(message);
  }
  /** Anthropic may answer with the full name of the model, which ends in a date. */
  private isMine(name: unknown) { return name === this.model || typeof name === 'string' && name.startsWith(this.model + '-') && /^\d{8}$/.test(name.slice(this.model.length + 1)); }

  private written({ type, message, index, content_block: block, delta }: any) {
    if (type === 'message_start') this.message = String(message.id);
    else if (type === 'content_block_start' && /tool/.test(block.type)) {
      if (block.type !== 'tool_use' || !this.called.includes(block.name)) return this.fail(foreign());
      this.told.add(block.id);
      this.early.get(block.id)?.();
      this.early.delete(block.id);
    } else if (type === 'content_block_delta' && delta.type === 'text_delta' && !this.stopping) this.events.delta(String(delta.text), this.message + ':' + index);
  }

  private finish(result: any) {
    const stopped = this.stopping;
    if (!stopped && (result.is_error || result.subtype !== 'success')) return this.fail(reason(String(result.result ?? result.subtype), result));
    // Claude Code answers some words by itself, such as those that begin with a slash.
    if (!stopped && !this.message) return this.fail(new LunaError('failed', '말이 모델에 닿지 않았습니다.'));
    this.settle();
    if (!stopped) this.events.over();
  }
}

const closed = () => new LunaError('aborted', '대화를 닫았습니다.');
const late = () => new LunaError('timeout', 'Claude가 제때 답하지 않았습니다.');
const other = () => new LunaError('model', '고른 모델 대신 다른 모델이 답했습니다.');
const foreign = () => new LunaError('failed', '모델이 허용하지 않은 도구를 쓰려고 했습니다.');

/** Why it failed. The digits of an address on this Mac mean nothing. */
function reason(said: string, { api_error: kind, api_error_status: status }: { api_error?: string; api_error_status?: number | null } = {}): LunaError {
  if (status === 404) return new LunaError('model', 'Claude에서 고른 모델을 쓸 수 없습니다. 다른 모델을 고르세요.');
  const words = said.replace(/(?:https?:\/\/)?(?:127\.0\.0\.1|localhost):\d+\S*/g, '(이 Mac)').trim(), all = status ? 'HTTP ' + status + ' ' + words : words;
  const why = failure(all).reason;
  if (kind === 'connection_failed' || why === 'offline') return new LunaError('offline', 'Anthropic에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요.');
  return new LunaError(why, unavailable('claude', all) ?? 'Claude가 답하지 못했습니다: ' + words.slice(0, 300));
}
