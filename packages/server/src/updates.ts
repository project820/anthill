import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { constants, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, delimiter, dirname, join, resolve, sep } from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { tr, type AppLocale } from '@aflow/core';
import { ApiError } from './errors.ts';
import { cliLinkChange, installedRoots } from './hosts.ts';
import { requestLocale } from './language.ts';

/** The background service that bin/aflow-deploy sets up. Only it is brought up to date: launchd opens it again after it stops. */
export const SERVICE = 'com.local.agentic-flow';
const BRANCH = 'main', FIRST_MS = 60_000, EVERY_MS = 60 * 60_000, STAYS_MS = 30_000, MOST_TRIES = 3;

/** What bin/aflow-deploy and this file leave in the folder of a version. The origin may hold a login, so it never leaves this Mac. */
interface Release { commit: string; at: string; origin: string }
export interface UpdateState {
  /** custom: made from work that is not on main, so replacing it would lose that work. returned: a newer one did not open here. */
  state: 'off' | 'latest' | 'preparing' | 'ready' | 'custom' | 'failed' | 'returned';
  version?: { commit: string; at: string };
  ready?: { commit: string; at: string };
  checkedAt?: number;
  error?: string;
}
export type UpdateRun = (command: string, args: string[], options: { cwd?: string; env: NodeJS.ProcessEnv; signal: AbortSignal; timeoutMs: number }) => Promise<string>;
const isCommit = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const readJson = (path: string): Record<string, unknown> => { try { return JSON.parse(readFileSync(path, 'utf8')) ?? {}; } catch { return {}; } };

export function releaseAt(folder: string): Release | undefined {
  // Copied before there were updates, or by hand: there is none.
  const { commit, at, origin } = readJson(join(folder, '.release.json'));
  if (isCommit(commit) && typeof at === 'string' && !Number.isNaN(Date.parse(at)) && typeof origin === 'string' && origin && !origin.startsWith('-')) return { commit, at, origin };
}

class Failed extends Error { constructor(readonly code: number | null, readonly said: string) { super('exit ' + code); } }
/** An address may hold a login. */
const told = (error: unknown) => (error instanceof Failed ? error.said : error instanceof Error ? error.message : '').replace(/\/\/[^/\s@]+@/g, '//').trim().slice(-2000);

/** Runs a program in a group of its own, so that what it started ends with it. */
export const runProgram: UpdateRun = (command, args, { cwd, env, signal, timeoutMs }) => new Promise((done, fail) => {
  signal.throwIfAborted();
  const child = spawn(command, args, { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', said = '';
  const end = () => { try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* Gone already. */ } };
  const timer = setTimeout(end, timeoutMs);
  signal.addEventListener('abort', end, { once: true });
  const over = () => { clearTimeout(timer); signal.removeEventListener('abort', end); };
  child.stdout.on('data', (part) => { out = (out + part).slice(-20_000); });
  child.stderr.on('data', (part) => { said = (said + part).slice(-4000); });
  child.once('error', (error) => { over(); fail(error); });
  child.once('close', (code) => { over(); if (code === 0) done(out); else fail(new Failed(code, said || out.slice(-4000))); });
});

const TRIAL = 'anthill-update-';
/** What people and their conversations reach by the folder that bin/aflow-deploy filled. It would stay as old as that folder. */
const HANDY = ['bin/anthill', 'scripts/aflow-mcp', '.agents/skills/agentic-flow/SKILL.md', '.claude/skills/agentic-flow/SKILL.md'];
/** Whether these are the boards that tryOut copied. A version before 1.5 copies the automations with them, and what is due is for the boards themselves to do. So the name of the folder stays. Only a folder made just like that is one: people name theirs as they like. */
export const isTrial = (data: string) => { const home = dirname(resolve(data)); return basename(data) === 'data' && basename(home).startsWith(TRIAL) && dirname(home) === resolve(tmpdir()); };

/** Opens a version once in a folder of its own, with a copy of the boards when that is given. One that does not open is never put in place. */
export async function tryOut(app: string, env: NodeJS.ProcessEnv, signal: AbortSignal, boards?: (folder: string) => void, timeoutMs = 60_000) {
  const home = await mkdtemp(join(tmpdir(), TRIAL)), data = join(home, 'data'), key = randomBytes(24).toString('base64url');
  try {
    mkdirSync(data);
    boards?.(data);
    signal.throwIfAborted();
    const child = spawn(join(app, 'scripts', 'aflow-server'), [], { cwd: app, detached: true, stdio: ['ignore', 'pipe', 'ignore'], env: {
      ...env, HOME: home, AFLOW_DATA: data, AFLOW_PORT: '0', AFLOW_HUMAN_TOKEN: key, AFLOW_UPDATE: '0', AFLOW_OPENCODEX_URL: 'http://127.0.0.1:1/v1' } });
    const gone = new Promise<void>((done) => { child.once('close', () => done()); child.once('error', () => done()); });
    const limit = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
    try {
      const origin = await new Promise<string>((done, fail) => {
        let said = '';
        child.stdout.on('data', (part) => { said += part; const at = /http:\/\/127\.0\.0\.1:\d+/.exec(said); if (at && said.includes('\n')) done(at[0]); });
        void gone.then(() => fail(new Error('새 버전이 켜지지 않았습니다.')));
        limit.addEventListener('abort', () => fail(limit.reason), { once: true });
      });
      const page = await fetch(origin + '/', { signal: limit }), asset = /assets\/[^"]+\.js/.exec(await page.text());
      if (!page.ok || !asset || !(await fetch(origin + '/' + asset[0], { signal: limit })).ok) throw new Error('새 버전의 화면이 열리지 않았습니다.');
      if (!(await fetch(origin + '/api/flows', { headers: { 'x-human-token': key }, signal: limit })).ok) throw new Error('새 버전이 보드 목록을 읽지 못했습니다.');
    } finally {
      const end = (how: NodeJS.Signals) => { try { process.kill(-child.pid!, how); } catch { /* Gone already. */ } };
      end('SIGTERM');
      const late = setTimeout(() => end('SIGKILL'), 5000);
      await gone;
      clearTimeout(late);
    }
  } finally { await rm(home, { recursive: true, force: true }); }
}

/**
 * Makes the newest version of main ready beside the running one: fetched, installed, built and opened once.
 * Nothing changes until a person asks for the restart. It then has to open a copy of the boards, the boards are backed up,
 * and one small file is replaced, which bin/aflow-server reads. The boards themselves are never moved.
 */
export class Updates {
  /** The folder bin/aflow-deploy fills. It stays in its place, so what refers to the app names this one. */
  readonly home: string;
  private readonly folder: string;
  private readonly now: Release | undefined;
  private readonly stop = new AbortController();
  private readonly timers: NodeJS.Timeout[] = [];
  private working: Promise<void> | undefined;
  private at: Pick<UpdateState, 'state' | 'error' | 'checkedAt'> = { state: 'latest' };
  private tries = { commit: '', n: 0 };
  private leaving: string | undefined;
  private readonly off: boolean;
  /** Set by main.ts: closes the server, calls putInPlace and ends the process. */
  onRestart: () => void = () => {};

  constructor(service: string, private readonly app: string, private readonly env: NodeJS.ProcessEnv = process.env,
    private readonly run: UpdateRun = runProgram, private readonly check = tryOut) {
    this.home = join(service, 'app');
    this.folder = join(service, 'update');
    this.off = env.AFLOW_UPDATE === '0';
    // Turned off, the version that was opened goes on. Only looking for others ends.
    this.now = this.off ? undefined : releaseAt(app);
    if (this.off) this.at = { state: 'off' };
    else if (!this.now) this.at = { state: 'custom' };
    else if (this.returned()) this.at = { state: 'returned' };
  }

  /** The server answers. Looking for the next version begins, and this one stays once it has been open for a while. */
  opened(firstMs = FIRST_MS, staysMs = STAYS_MS) {
    if (this.stop.signal.aborted) return;
    // Housekeeping. Nothing here may stop a server that opened.
    try {
      mkdirSync(join(this.folder, 'versions'), { recursive: true, mode: 0o700 });
      const kept = [this.now?.commit, this.ready()?.commit, ...this.current()];
      for (const left of readdirSync(this.folder)) if (left.startsWith('part-')) this.drop(join(this.folder, left));
      for (const left of readdirSync(join(this.folder, 'versions'))) if (isCommit(left) && !kept.includes(left)) this.drop(join(this.folder, 'versions', left));
    } catch (error) { console.error('업데이트 폴더 정리 실패: ' + told(error)); }
    this.later(staysMs, () => {
      try { rmSync(join(this.folder, 'trying'), { force: true }); } catch (error) { console.error('업데이트 확인 표시 실패: ' + told(error)); }
      try { this.keepHandy(); } catch (error) { console.error('명령과 스킬 맞추기 실패: ' + told(error)); }
    });
    const again = () => void this.look().finally(() => this.later(EVERY_MS, again));
    if (this.now) this.later(firstMs, again);
  }

  read(locale: AppLocale = 'ko'): UpdateState {
    const { now } = this, ready = this.ready();
    return {
      ...this.at, ...(this.at.error && { error: tr(locale, this.at.error) }), state: ready ? 'ready' : this.at.state === 'ready' ? 'latest' : this.at.state,
      ...(now && { version: { commit: now.commit, at: now.at } }), ...(ready && { ready: { commit: ready.commit, at: ready.at } }),
    };
  }

  /** One look at a time. A person who asks also gets another try at a version that could not be made. */
  look(asked = false): Promise<void> {
    if (asked) this.tries.n = 0;
    return this.working ??= this.prepare().catch((error) => {
      if (this.stop.signal.aborted) return;
      this.at = { state: 'failed', error: error instanceof ApiError ? error.message : '새 버전을 준비하지 못했습니다. 이유는 ~/Library/Logs/agentic-flow.log에 있습니다.', checkedAt: Date.now() };
      console.error('업데이트 준비 실패: ' + told(error));
    }).finally(() => { this.working = undefined; });
  }

  /** Whether the version somebody saw and pressed for opens the boards of now. They are copied for that and nothing else is touched. */
  async prove(commit: unknown, boards: (folder: string) => void, locale: AppLocale = requestLocale()) {
    const ready = this.offered(commit, locale);
    let copied = false;
    try { await this.check(this.version(ready.commit), this.toolEnv(), this.stop.signal, (folder) => { boards(folder); copied = true; }); }
    catch (error) {
      if (this.stop.signal.aborted) throw error;
      console.error('새 버전 시험 실패: ' + told(error));
      // Neither says anything about the version, so it stays on offer.
      if (!copied) throw new ApiError(409, tr(locale, '보드 사본을 만들지 못해 바꾸지 않았습니다. 디스크의 남은 공간을 확인하세요. 보드는 그대로입니다.'));
      if (error instanceof Error && error.name === 'TimeoutError') throw new ApiError(409, tr(locale, '새 버전이 제때 켜지지 않아 바꾸지 않았습니다. 잠시 뒤 다시 눌러 주세요. 보드는 그대로입니다.'));
      this.refuse(ready.commit);
      throw new ApiError(409, tr(locale, '새 버전이 지금 보드를 열지 못해 바꾸지 않았습니다. 보드는 그대로입니다.'));
    }
  }

  restart(commit: unknown, locale: AppLocale = requestLocale()) {
    const ready = this.offered(commit, locale);
    if (this.leaving) return;
    this.leaving = ready.commit;
    setTimeout(() => this.onRestart(), 300);
  }

  /** After the server closed. A failure or a cut anywhere in here leaves the version that ran in place. */
  putInPlace(dataDir: string) {
    if (!this.leaving) return;
    const part = mkdtempSync(join(this.folder, 'part-')), backup = join(this.folder, 'data-before');
    cpSync(realpathSync(dataDir), join(part, 'data'), { recursive: true, preserveTimestamps: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE });
    if (existsSync(backup)) renameSync(backup, join(part, 'older'));
    renameSync(join(part, 'data'), backup);
    // bin/aflow-deploy put another one there meanwhile. That one is opened.
    if (this.ready()?.commit !== this.leaving) throw new Error('그사이 다른 버전이 배포되었습니다.');
    const [running = 'app'] = this.current();
    this.write('trying', '0\n');
    rmSync(join(this.folder, 'returned'), { force: true });
    this.write('current', this.leaving + ' ' + running + '\n');
    this.drop(part);
  }

  close() { this.stop.abort(); for (const timer of this.timers) clearTimeout(timer); return this.working ?? Promise.resolve(); }

  private later(ms: number, act: () => void) { if (!this.stop.signal.aborted) this.timers.push(setTimeout(act, ms).unref()); }
  private keepHandy() {
    if (resolve(this.app) === resolve(this.home)) return;
    for (const name of HANDY) {
      const from = join(this.app, name), to = join(this.home, name), part = to + '.part';
      if (existsSync(to) && readFileSync(from).equals(readFileSync(to))) continue;
      mkdirSync(dirname(to), { recursive: true });
      copyFileSync(from, part);
      renameSync(part, to);
    }
    // bin/aflow-deploy puts the command where a terminal finds it. Whoever came by an update has not run that.
    if (this.home === installedRoots()[0]) void cliLinkChange(this.home).catch((error) => { console.error('명령과 스킬 맞추기 실패: ' + told(error)); });
  }
  private drop(path: string) { try { rmSync(path, { recursive: true, force: true, maxRetries: 3 }); } catch (error) { console.error('업데이트 폴더 정리 실패: ' + told(error)); } }
  /** Whole or not at all, also when the power goes: an empty file would open another version. */
  private write(name: string, text: string) {
    const part = join(this.folder, 'part-' + name);
    writeFileSync(part, text, { flush: true });
    renameSync(part, join(this.folder, name));
  }
  private version(commit: string) { return join(this.folder, 'versions', commit); }
  /** The version that is opened and the one before it. Empty while the deployed folder is. */
  private current(): string[] { try { return readFileSync(join(this.folder, 'current'), 'utf8').trim().split(' ').filter(isCommit); } catch { return []; } }
  private returned() { try { return readFileSync(join(this.folder, 'returned'), 'utf8').trim(); } catch { return ''; } }
  /** Counts only beside the version it was made for. After another was deployed by hand it may be the older one. */
  private ready(): Release | undefined {
    const { commit, from } = readJson(join(this.folder, 'ready.json'));
    if (!this.now || from !== this.now.commit || !isCommit(commit) || commit === this.returned()) return;
    const release = releaseAt(this.version(commit));
    return release?.commit === commit ? release : undefined;
  }
  private offered(commit: unknown, locale: AppLocale): Release {
    const ready = this.ready();
    if (!ready) throw new ApiError(409, tr(locale, '받아 둔 새 버전이 없습니다.'));
    if (ready.commit !== commit) throw new ApiError(409, tr(locale, '그사이 더 새로운 버전을 받았습니다. 다시 확인해 주세요.'));
    return ready;
  }
  /** Not again here. The next version gets its chance. */
  private refuse(commit: string) {
    this.write('returned', commit + '\n');
    this.at = { state: 'returned', checkedAt: Date.now() };
  }

  /** Only what the tools need. The settings and keys of the server are not theirs. */
  private toolEnv(): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = { GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes', AFLOW_NODE: process.execPath };
    for (const name of ['HOME', 'TMPDIR', 'USER', 'LOGNAME', 'LANG', 'SSH_AUTH_SOCK', 'HTTPS_PROXY', 'https_proxy', 'NO_PROXY', 'no_proxy']) if (this.env[name]) env[name] = this.env[name];
    // The node that runs this server works. The first one on the way may not.
    env.PATH = [dirname(process.execPath), this.env.PATH].filter(Boolean).join(delimiter);
    return env;
  }

  private async prepare() {
    const now = this.now;
    if (!now || this.leaving) return;
    const repo = join(this.folder, 'repo'), { signal } = this.stop, env = this.toolEnv();
    const git = (...args: string[]) => this.run('git', ['--git-dir', repo, ...args], { env, signal, timeoutMs: 120_000 });
    mkdirSync(join(this.folder, 'versions'), { recursive: true, mode: 0o700 });
    if (!existsSync(join(repo, 'HEAD'))) await this.run('git', ['init', '-q', '--bare', repo], { env, signal, timeoutMs: 30_000 });
    try { await git('fetch', '-q', '--no-tags', now.origin, '+refs/heads/' + BRANCH + ':refs/heads/' + BRANCH); }
    catch (error) {
      if (!signal.aborted) console.error('새 버전 확인 실패: ' + told(error));
      throw new ApiError(502, '새 버전이 있는지 확인하지 못했습니다. 네트워크와 GitHub 로그인을 확인하세요.');
    }
    const [head, at] = (await git('show', '-s', '--format=%H %cI', 'refs/heads/' + BRANCH)).trim().split(' ');
    const before = async (one: string, other: string) => {
      try { await git('merge-base', '--is-ancestor', one, other); return true; }
      catch (error) { if (error instanceof Failed && !signal.aborted) return false; throw error; }
    };
    const settle = (state: UpdateState['state']) => { this.at = { state, checkedAt: Date.now() }; };
    const nothing = (state: UpdateState['state']) => { if (!this.leaving) { rmSync(join(this.folder, 'ready.json'), { force: true }); settle(state); } };
    if (head === now.commit || await before(head, now.commit)) return nothing('latest');
    if (!await before(now.commit, head)) return nothing('custom');
    if (this.returned() === head) return nothing('returned');
    if (this.ready()?.commit === head) return settle('ready');
    if (this.tries.commit !== head) this.tries = { commit: head, n: 0 };
    if (this.tries.n >= MOST_TRIES) return;
    this.tries.n++;
    this.at = { state: 'preparing', checkedAt: Date.now() };
    const part = mkdtempSync(join(this.folder, 'part-')), build = join(part, 'app'), pack = join(part, 'app.tar');
    try {
      mkdirSync(build);
      await git('archive', '--format=tar', '-o', pack, head);
      await this.run('tar', ['-xf', pack, '-C', build], { env, signal, timeoutMs: 60_000 });
      await this.run('npm', ['ci', '--no-audit', '--no-fund'], { cwd: build, env, signal, timeoutMs: 600_000 });
      await this.run('npm', ['run', 'build'], { cwd: build, env, signal, timeoutMs: 600_000 });
      await this.check(build, env, signal);
      signal.throwIfAborted();
      // The one that was pressed for is on its way in.
      if (this.leaving) return;
      writeFileSync(join(build, '.release.json'), JSON.stringify({ commit: head, at, origin: now.origin } satisfies Release), { mode: 0o600 });
      if (existsSync(this.version(head))) renameSync(this.version(head), join(part, 'older'));
      renameSync(build, this.version(head));
      this.write('ready.json', JSON.stringify({ commit: head, from: now.commit }));
      settle('ready');
    } finally { this.drop(part); }
  }
}

/** Updates for the background service. Anthill opened from a terminal or for a test is left as it is. */
export function serviceUpdates(app: string, env: NodeJS.ProcessEnv = process.env, home = homedir()): Updates | undefined {
  const service = join(home, '.local', 'share', 'agentic-flow'), here = resolve(app), data = env.AFLOW_DATA && resolve(env.AFLOW_DATA);
  if (env.XPC_SERVICE_NAME !== SERVICE) return;
  if (here !== join(service, 'app') && !(dirname(here) === join(service, 'update', 'versions') && isCommit(here.slice(-40)))) return;
  // Boards inside a folder that is replaced or tidied would go away with it.
  if (!data || ['app', 'update'].some((name) => (data + sep).startsWith(join(service, name) + sep))) return;
  return new Updates(service, here, env);
}
