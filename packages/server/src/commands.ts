import { createHash } from 'node:crypto';
import { accessSync, closeSync, constants, fstatSync, openSync, readSync, realpathSync, statSync } from 'node:fs';
import { basename, delimiter, isAbsolute } from 'node:path';
import { tr, type AppLocale, type CommandArgs, type CommandFileIdentity, type CommandInvocation } from '@aflow/core';
import { requestLocale } from './language.ts';

function fromDirectory(cwd: string, path: string): string {
  return isAbsolute(path) ? path : cwd + '/' + path;
}

export function isFolder(path: string): boolean {
  try { return statSync(path).isDirectory(); } catch { return false; }
}
const commandErrors = {
  folder: '이 보드에 연결한 폴더를 찾을 수 없습니다: {0}',
  executable: '작업 실행 파일을 찾을 수 없습니다. ({0})',
  regularFile: '일반 파일이 아닙니다. ({0})',
  changed: '승인 대상 파일을 읽는 동안 변경되었습니다. ({0})',
  cwd: '작업 디렉터리를 사용할 수 없습니다. ({0})',
} as const;
export const goneFolder = (path: string) => tr('ko', commandErrors.folder, path);

/** Command error messages can be persisted and compared during reapproval. Localize only their display. */
export function displayCommandError(error: string, locale: AppLocale = requestLocale()): string {
  for (const source of Object.values(commandErrors)) {
    const [before, after] = source.split('{0}');
    if (error.startsWith(before) && error.endsWith(after) && error.length >= before.length + after.length) {
      return tr(locale, source, error.slice(before.length, error.length - after.length));
    }
  }
  return error;
}

export function resolveExecutable(command: string, cwd: string): string {
  if (command.includes('/')) return fromDirectory(cwd, command);
  for (const directory of (process.env.PATH ?? '/usr/bin:/bin').split(delimiter)) {
    const path = fromDirectory(cwd, directory ? directory + '/' + command : command);
    try {
      if (!statSync(path).isFile()) continue;
      accessSync(path, constants.X_OK);
      return path;
    } catch { /* Keep looking for the first executable PATH entry. */ }
  }
  throw new Error(tr('ko', commandErrors.executable, command));
}

function fileIdentity(path: string, executable = false): CommandFileIdentity {
  const realpath = realpathSync.native(path);
  if (executable) accessSync(realpath, constants.X_OK);
  const fd = openSync(realpath, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
  try {
    const before = fstatSync(fd, { bigint: true });
    if (!before.isFile()) throw new Error(tr('ko', commandErrors.regularFile, path));
    const hash = createHash('sha256');
    const buffer = Buffer.allocUnsafe(64 * 1024);
    let size = 0n;
    for (let read = readSync(fd, buffer); read > 0; read = readSync(fd, buffer)) {
      hash.update(buffer.subarray(0, read));
      size += BigInt(read);
    }
    const after = fstatSync(fd, { bigint: true });
    if (before.size !== size || before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs) {
      throw new Error(tr('ko', commandErrors.changed, path));
    }
    return { realpath, sha256: hash.digest('hex') };
  } finally {
    closeSync(fd);
  }
}

function directFile(path: string): boolean {
  try { return statSync(path).isFile(); }
  catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'ENAMETOOLONG' || code === 'ELOOP') return false;
    throw error;
  }
}

// Programs that run a script file given as an argument. Only that script joins the approval identity;
// other file arguments are often outputs the command itself rewrites (touch, cp, tee …).
const interpreters = /^(sh|bash|zsh|dash|ksh|fish|python(\d+(\.\d+)*)?|node|nodejs|deno|bun|tsx|ts-node|ruby|perl|php|lua|Rscript|osascript|pwsh)$/;

export function scriptIndex(argv: string[], executableRealpath: string): number | null {
  let program = 0;
  // /usr/bin/env [-opts] [NAME=value…] python3 x.py: judge the program env starts.
  if (basename(argv[0]) === 'env' || basename(executableRealpath) === 'env') {
    program = argv.findIndex((arg, at) => at > 0 && !!arg && !arg.startsWith('-') && !/^[A-Za-z_][A-Za-z0-9_]*=/.test(arg));
    if (program < 0) return null;
  }
  if (!interpreters.test(basename(argv[program])) && !(program === 0 && interpreters.test(basename(executableRealpath)))) return null;
  const index = argv.findIndex((arg, at) => at > program && !!arg && !arg.startsWith('-'));
  return index > 0 ? index : null;
}

/** Programs whose own arguments can name or hold what is run next. */
const runners = /^(env|sudo|doas|xargs|find|parallel|nohup|nice|time|timeout|gtimeout|caffeinate|arch|script|expect|watch|g?awk|mawk|nawk|g?sed|make|gmake|ssh|docker|podman|npm|npx|pnpm|yarn|bunx|uv|uvx|pipx|cargo|go|open|launchctl|crontab|at|eval|exec|vim?|nvim|emacs|tclsh|java|swift)$/;
/** Whether what is another word each time could be the code that runs: the program, a line for a shell, or anything before the script. */
export function codeVaries(argv: string[], varies: (at: number) => boolean, { executable, files }: CommandArgs['identity']): boolean {
  if (varies(0)) return true;
  const names = (test: RegExp, at: number) => [argv[at], ...(at ? [] : [executable.realpath])].some((path) => test.test(basename(path)));
  // Something else decides what its words mean, unless they come after a script that was looked at.
  const script = files[0]?.index;
  if (!argv.some((_, at) => (at === 0 && names(runners, at) || names(interpreters, at)) && (script === undefined || at < script))) return false;
  return argv.some((_, at) => (script === undefined || at <= script) && varies(at));
}

export function inspectCommand({ argv, cwd }: CommandInvocation): CommandArgs {
  const cwd_realpath = realpathSync.native(cwd);
  if (!statSync(cwd_realpath).isDirectory()) throw new Error(tr('ko', commandErrors.cwd, cwd));
  const executable = fileIdentity(argv[0], true);
  const files: CommandArgs['identity']['files'] = [];
  const index = scriptIndex(argv, executable.realpath);
  if (index !== null) {
    const path = fromDirectory(cwd_realpath, argv[index]);
    if (directFile(path)) files.push({ index, ...fileIdentity(path) });
  }
  return { argv, cwd, identity: { cwd_realpath, executable, files } };
}

export function invocationFrom(args: unknown): CommandInvocation | undefined {
  const value = args as Partial<CommandInvocation> | null | undefined;
  if (!value || typeof value.cwd !== 'string' || !isAbsolute(value.cwd) || !Array.isArray(value.argv) ||
      !value.argv.length || !value.argv.every((arg) => typeof arg === 'string' && !arg.includes('\0')) || !isAbsolute(value.argv[0])) {
    return undefined;
  }
  return { argv: value.argv, cwd: value.cwd };
}

export function commandFrom(args: unknown): CommandArgs | undefined {
  const invocation = invocationFrom(args);
  const identity = (args as Partial<CommandArgs> | null)?.identity;
  if (!invocation || !identity?.executable || typeof identity.cwd_realpath !== 'string' || !Array.isArray(identity.files)) return undefined;
  return { ...invocation, identity };
}

export function commandHash({ argv, cwd, identity }: CommandArgs): string {
  return createHash('sha256').update(JSON.stringify([argv, cwd, identity])).digest('hex');
}
