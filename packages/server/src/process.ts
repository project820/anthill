import { spawn } from 'node:child_process';
import { tr, type AppLocale } from '@aflow/core';
import { errorMessage } from './errors.ts';
import { requestLocale } from './language.ts';

export interface ProcessResult {
  stdout: string;
  stderr: string;
  code: number | null;
  error?: string;
  started: boolean;
}

interface ProcessOptions {
  cwd: string;
  argv0?: string;
  timeoutMs: number;
  signal?: AbortSignal;
  stdin?: string;
  env?: NodeJS.ProcessEnv;
  /** Sees each finished line of a long report as it comes. Only the lines it returns true for are kept. */
  onLine?: (line: string) => boolean;
}

const BASE_ENV = ['PATH', 'HOME', 'LANG', 'TMPDIR', 'USER', 'SHELL'];

export function childEnvironment(extra: readonly string[] = []): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const name of [...BASE_ENV, ...extra]) {
    if (process.env[name] !== undefined) env[name] = process.env[name];
  }
  return env;
}

/** Keep process errors available in their original form for control flow and stored records. */
export function displayProcessError(error: string, locale: AppLocale = requestLocale()): string {
  switch (error) {
    case '실행이 취소되었습니다.':
    case '실행 제한 시간을 넘겼습니다.':
    case '프로세스 출력 한도를 넘겼습니다.':
      return tr(locale, error);
    default: {
      const signal = /^프로세스가 (SIG[A-Z0-9]+) 신호로 종료되었습니다\.$/.exec(error);
      return signal ? tr(locale, '프로세스가 {0} 신호로 종료되었습니다.', signal[1]) : error;
    }
  }
}

const MAX_OUTPUT = 4 * 1024 * 1024;

export function runProcess(argv: string[], opts: ProcessOptions): Promise<ProcessResult> {
  return new Promise((resolve) => {
    const result: ProcessResult = { stdout: '', stderr: '', code: null, started: false };
    if (opts.signal?.aborted) {
      resolve({ ...result, error: '실행이 취소되었습니다.' });
      return;
    }
    let child;
    try {
      child = spawn(argv[0], argv.slice(1), {
        cwd: opts.cwd, argv0: opts.argv0, env: opts.env ?? childEnvironment(), shell: false, stdio: ['pipe', 'pipe', 'pipe'], detached: true,
      });
    } catch (error) {
      resolve({ ...result, error: errorMessage(error) });
      return;
    }
    const stop = (error: string) => {
      if (result.error) return;
      result.error = error;
      if (child.pid !== undefined) {
        try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
      }
    };
    const abort = () => stop('실행이 취소되었습니다.');
    opts.signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(() => stop('실행 제한 시간을 넘겼습니다.'), opts.timeoutMs);
    let outputSize = 0;
    const append = (key: 'stdout' | 'stderr', chunk: string) => {
      outputSize += Buffer.byteLength(chunk);
      if (outputSize > MAX_OUTPUT) stop('프로세스 출력 한도를 넘겼습니다.');
      else result[key] += chunk;
    };
    let rest = '';
    const { onLine } = opts;
    const take = (line: string) => { if (onLine!(line)) append('stdout', line + '\n'); };
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      if (!onLine) return append('stdout', chunk);
      const lines = (rest + chunk).split('\n');
      rest = lines.pop()!;
      if (rest.length > MAX_OUTPUT) stop('프로세스 출력 한도를 넘겼습니다.');
      lines.forEach(take);
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => append('stderr', chunk));
    child.stdin.on('error', () => {}); // CLI가 먼저 종료하면 EPIPE가 날 수 있다.
    child.once('spawn', () => { result.started = true; });
    child.on('error', (error) => { result.error ??= errorMessage(error); });
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', abort);
      if (onLine && rest) take(rest);
      result.code = code;
      if (signal && !result.error) {
        result.error = `프로세스가 ${signal} 신호로 종료되었습니다.`;
      }
      resolve(result);
    });
    child.stdin.end(opts.stdin);
  });
}
