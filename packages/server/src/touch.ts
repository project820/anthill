import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { readFile, rename, rm } from 'node:fs/promises';
import { release } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { confirmReason, type ConfirmCode, type ConfirmText } from '@aflow/core';
import { checkSignature } from './webauthn.ts';
import { ApiError } from './errors.ts';
import { requestLocale } from './language.ts';
import { childEnvironment, runProcess } from './process.ts';

type Failure = { code: ConfirmCode };
type Ready = { ready: true } | Failure;
type Key = { key: string; public: string };
export interface TouchHelper {
  create(): Promise<Key | Failure>;
  sign(ask: { key: string; text: string; reason: string; seconds: number }, signal: AbortSignal): Promise<{ signature: string } | Failure>;
}

const errors: Record<ConfirmCode, [number, string]> = {
  busy: [409, '이미 확인 창이 열려 있습니다.'], paused: [429, '1분 뒤에 다시 확인해 주세요.'],
  cancelled: [409, '확인을 취소했습니다.'], timeout: [408, '확인 시간이 지났습니다.'],
  tools: [409, '이 Mac에 명령줄 도구를 설치해 주세요.'], enclave: [409, '이 Mac에는 승인에 필요한 보안 칩이 없습니다.'],
  old: [409, '이 Mac의 Anthill을 업데이트해 주세요.'], missing: [409, '확인할 요청이나 기기를 찾지 못했습니다.'],
  failed: [502, '본인 확인에 실패했습니다.'],
};
export function confirmationError(value: unknown) {
  const code = typeof value === 'string' && Object.hasOwn(errors, value) ? value as ConfirmCode : 'failed';
  return new ApiError(...errors[code], { code });
}

const source = fileURLToPath(new URL('./touch.swift', import.meta.url));
async function compile(dir: string): Promise<TouchHelper | Failure> {
  const hash = createHash('sha256').update(await readFile(source)).update(release() + process.arch).digest('hex');
  const folder = join(dir, hash.slice(0, 16)), path = join(folder, 'Anthill');
  if (!existsSync(path)) {
    if (process.platform !== 'darwin' || (await runProcess(['/usr/bin/xcode-select', '-p'], { cwd: '/', timeoutMs: 5000 })).code !== 0) return { code: 'tools' };
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const part = path + '-' + randomUUID();
    try {
      const built = await runProcess(['/usr/bin/xcrun', 'swiftc', '-O', '-swift-version', '5', '-parse-as-library', source, '-o', part], { cwd: folder, timeoutMs: 120_000 });
      if (built.code !== 0) return { code: 'failed' };
      await rename(part, path);
    } finally { await rm(part, { force: true }); }
  }
  function call<T>(action: string, data: object, signal?: AbortSignal): Promise<T | Failure> {
    return new Promise(resolve => {
      const child = spawn(path, [action], { cwd: dir, env: childEnvironment(), stdio: ['pipe', 'pipe', 'ignore'] });
      const stop = () => { child.stdin.end(); child.kill(); };
      const timer = setTimeout(stop, 65_000);
      signal?.addEventListener('abort', stop, { once: true });
      let output = '';
      child.stdin.on('error', () => {});
      child.on('error', () => resolve({ code: 'failed' }));
      child.stdout.on('data', part => { output += part; });
      child.once('close', () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', stop);
        try { resolve(JSON.parse(output)); } catch { resolve({ code: 'failed' }); }
      });
      child.stdin.write(JSON.stringify(data) + '\n');
    });
  }
  return { create: () => call('create', {}), sign: (ask, signal) => call('sign', ask, signal) };
}

export class Touch {
  private readonly dir: string;
  private readonly file: string;
  private readonly now: () => number;
  private helper?: TouchHelper;
  private preparing?: Promise<Ready>;
  private busy = false;
  private cancelled = 0;
  private paused = 0;

  constructor(dir: string, options: { now?: () => number; helper?: TouchHelper } = {}) {
    this.dir = join(dir, 'touch');
    this.file = join(this.dir, 'key.json');
    this.now = options.now ?? Date.now;
    this.helper = options.helper;
    if (existsSync(this.file)) void this.ready();
  }

  async ready(): Promise<Ready> {
    if (this.helper) return { ready: true };
    return this.preparing ??= compile(this.dir).then((built): Ready => {
      if ('code' in built) return built;
      this.helper = built;
      return { ready: true };
    }).catch((): Failure => ({ code: 'failed' })).finally(() => { this.preparing = undefined; });
  }

  /** trusted: what the server goes by until it takes the new one. It may still refuse that. */
  async enroll(text: string, signal: AbortSignal, trusted?: string) {
    const { public: made, signature } = await this.window(text, signal, true, trusted);
    return { public: made, signature };
  }
  async sign(text: string, signal: AbortSignal, trusted: string) {
    const { signature } = await this.window(text, signal, false, trusted);
    return { signature };
  }

  private kept(trusted?: string): Key | undefined {
    if (!trusted) return;
    try { return (JSON.parse(readFileSync(this.file, 'utf8')) as Key[]).find(key => key.public === trusted); }
    catch { /* A Mac whose file is gone or broken registers again. */ }
  }
  private async window(text: string, signal: AbortSignal, make: boolean, trusted?: string) {
    if (this.busy) throw confirmationError('busy');
    if (this.now() < this.paused) throw confirmationError('paused');
    this.busy = true;
    try {
      let reason: string;
      try {
        const value: ConfirmText = JSON.parse(text);
        if (value.v !== 1 || value.app !== 'anthill' || make && value.about.kind !== 'device.add') throw confirmationError('old');
        reason = confirmReason(value.about, requestLocale());
      } catch { throw confirmationError('old'); }
      const ready = await this.ready();
      if ('code' in ready) throw confirmationError(ready.code);
      if (signal.aborted) throw confirmationError('cancelled');
      const kept = this.kept(trusted), key = make ? await this.helper!.create() : kept;
      if (!key) throw confirmationError('missing');
      if ('code' in key) throw confirmationError(key.code);
      if (signal.aborted) throw confirmationError('cancelled');
      const stop = new AbortController(), window = AbortSignal.any([signal, stop.signal]);
      const timer = setTimeout(() => stop.abort(), 60_000);
      try {
        const reply = await Promise.race([
          this.helper!.sign({ key: key.key, text, reason, seconds: 60 }, window),
          new Promise<Failure>(resolve => window.addEventListener('abort', () => resolve({ code: 'timeout' }), { once: true })),
        ]);
        if (signal.aborted) throw confirmationError('cancelled');
        const result = stop.signal.aborted ? { code: 'timeout' as const } : reply;
        if ('code' in result) {
          const { code } = result;
          if ((code === 'cancelled' || code === 'timeout') && ++this.cancelled >= 3) {
            this.cancelled = 0;
            this.paused = this.now() + 60_000;
          }
          throw confirmationError(code);
        }
        if (make) {
          checkSignature(text, key.public, result.signature);
          mkdirSync(this.dir, { mode: 0o700, recursive: true });
          chmodSync(this.dir, 0o700);
          const part = this.file + '-' + randomUUID();
          writeFileSync(part, JSON.stringify(kept ? [key, kept] : [key]), { mode: 0o600, flag: 'wx' });
          renameSync(part, this.file);
        }
        this.cancelled = 0;
        return { public: key.public, signature: result.signature };
      } finally { clearTimeout(timer); }
    } catch (error) {
      throw confirmationError(error instanceof ApiError ? error.details.code : 'failed');
    } finally { this.busy = false; }
  }
}
