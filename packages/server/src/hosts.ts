import { lstat, mkdir, readFile, readlink, realpath, rename, symlink, unlink } from 'node:fs/promises';
import { existsSync as exists } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join } from 'node:path';
import type { AgentConnection } from '@aflow/core';
import { childEnvironment, runProcess } from './process.ts';

export const hosts = ['codex', 'claude', 'grok'] as const;
export type Host = typeof hosts[number];
export const hostNames = { codex: 'Codex', claude: 'Claude Code', grok: 'Grok Build' };
export const usual = 'http://127.0.0.1:4848';
const name = 'agentic-flow';
export const plain = (url: string) => url.trim().replace(/\/+$/, '').replace(/^(https?:\/\/)localhost(?=[:/]|$)/i, (_, prefix: string) => prefix + '127.0.0.1');
export type HostOptions = { root: string; address: string; defaultAddress?: string; locked?: boolean; executables?: Partial<Record<Host, string>> };
type LinkState = NonNullable<AgentConnection['skill']>;
type Entry = { command?: string; env?: Record<string, string>; off?: boolean; borrowed?: boolean; foreign?: boolean };
export type Probe = { installed: boolean; version?: string; entry: Entry | null | undefined; launcher?: 'ready' | 'missing' | 'other' };
const settings = { codex: 'CODEX_HOME', claude: 'CLAUDE_CONFIG_DIR', grok: 'GROK_HOME' };
const grokHome = () => process.env.GROK_HOME || join(homedir(), '.grok');
const executable = (host: Host, options: HostOptions) => options.executables?.[host] ??
  (host === 'grok' && exists(join(grokHome(), 'bin', 'grok')) ? join(grokHome(), 'bin', 'grok') : host);

const ask = (host: Host, options: HostOptions, args: string[], timeoutMs = 10_000) =>
  runProcess([executable(host, options), ...args], { cwd: tmpdir(), timeoutMs, env: childEnvironment([settings[host]]) });
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT';

function aflowEnv(value: unknown): Record<string, string> | undefined {
  if (typeof value !== 'object' || !value || Array.isArray(value)) return undefined;
  return Object.fromEntries(Object.entries(value).filter(([k, v]) => /^AFLOW_[A-Za-z0-9_]*$/.test(k) && typeof v === 'string'));
}

const tomlString = /"(?:[^"\\\r\n]|\\.)*"|'[^'\r\n]*'/;
const tomlValue = (raw: string): string => raw.startsWith("'") ? raw.slice(1, -1) : JSON.parse(raw);
/** Where a key gets its value. TOML allows either quote around a key. */
const tomlKey = (key: string, value: string) => new RegExp('^[ \\t]*(?:' + key + '|"' + key + '"|\'' + key + '\')[ \\t]*=[ \\t]*' + value, 'm');
const grokTable = /^mcp_servers[ \t]*\.[ \t]*(?:agentic-flow|"agentic-flow"|'agentic-flow')$/;
const grokEnvTable = /^mcp_servers[ \t]*\.[ \t]*(?:agentic-flow|"agentic-flow"|'agentic-flow')[ \t]*\.[ \t]*(?:env|"env"|'env')$/;

/** Inspect doesn't always show the native entry's environment or disabled state. Read only its documented tables. */
async function grokNative(): Promise<Entry | null | undefined> {
  try {
    const text = await readFile(join(grokHome(), 'config.toml'), 'utf8');
    const tables = [...text.matchAll(/^[ \t]*\[([^\]\r\n]+)\][ \t]*(?:#[^\r\n]*)?\r?$/gm)];
    const at = tables.findIndex(([, heading]) => grokTable.test(heading.trim()));
    if (at < 0) return /\bagentic-flow\b/.test(text.replace(/^[ \t]*#.*$/gm, '')) ? undefined : null;
    const body = (i: number) => text.slice(tables[i].index! + tables[i][0].length, tables[i + 1]?.index);
    const fields = body(at);
    const command = tomlKey('command', '(' + tomlString.source + ')[ \\t]*(?:#.*)?$').exec(fields)?.[1];
    const off = tomlKey('enabled', 'false\\b').test(fields) ||
      tomlKey('disabled_mcp_servers', '\\[[^\\]]*["\']agentic-flow["\'][^\\]]*\\]').test(text);
    const base = { ...(command && { command: tomlValue(command) }), off };
    const envAt = tables.findIndex(([, heading]) => grokEnvTable.test(heading.trim()));
    const inline = tomlKey('env', '(.*)$').exec(fields)?.[1];
    const assignment = '(?:([A-Za-z0-9_-]+)|(' + tomlString.source + '))[ \\t]*=[ \\t]*(' + tomlString.source + ')';
    const pairs: [string, string][] = [];
    if (inline !== undefined) {
      // Consume the whole table so an unrecognized value cannot quietly be dropped during repair.
      let rest = inline.trim();
      if (!rest.startsWith('{') || envAt !== -1) return base;
      rest = rest.slice(1).trimStart();
      const pair = new RegExp('^' + assignment + '[ \\t]*(,|(?=\\}))');
      while (!/^\}[ \t]*(?:#.*)?$/.test(rest)) {
        const value = pair.exec(rest);
        if (!value) return base;
        pairs.push([value[1] ?? tomlValue(value[2]), tomlValue(value[3])]);
        rest = rest.slice(value[0].length).trimStart();
      }
    } else if (envAt !== -1) {
      const pair = new RegExp('^' + assignment + '[ \\t]*(?:#.*)?$');
      for (const line of body(envAt).split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'))) {
        const value = pair.exec(line);
        if (!value) return base;
        pairs.push([value[1] ?? tomlValue(value[2]), tomlValue(value[3])]);
      }
    } else if (/^[ \t]*["']?env["']?(?:[ \t.]*[.=])/m.test(fields)) return base;
    return { ...base, env: aflowEnv(Object.fromEntries(pairs)) };
  } catch (error) { return missing(error) ? null : undefined; }
}

async function registration(host: Host, options: HostOptions): Promise<Probe['entry']> {
  const result = await ask(host, options, host === 'grok' ? ['inspect', '--json'] : ['mcp', 'get', name, ...(host === 'codex' ? ['--json'] : [])]);
  if (result.code !== 0) return host !== 'grok' && /no mcp server|not found|does not exist/i.test(result.stdout + result.stderr) ? null : undefined;
  if (host === 'claude') {
    const command = /^\s*Command:[ \t]*(.+)$/m.exec(result.stdout)?.[1].trim();
    const scope = /^\s*Scope:[ \t]*(.+)$/m.exec(result.stdout)?.[1].trim();
    const env = Object.fromEntries([...result.stdout.matchAll(/^[ \t]*(AFLOW_[A-Za-z0-9_]*)=(.*)$/gm)].map(([, key, value]) => [key, value]));
    return { command, env, off: /^\s*(?:Status|Enabled):[ \t]*(?:disabled|false)\s*$/mi.test(result.stdout), foreign: !!scope && !/^user\b/i.test(scope) };
  }
  try {
    const read = JSON.parse(result.stdout);
    if (host === 'codex') {
      if (!read || (!read.transport && read.enabled !== false)) return undefined;
      return { command: read.transport?.type && read.transport.type !== 'stdio' ? undefined : read.transport?.command, env: aflowEnv(read.transport?.env) ?? {}, off: read.enabled === false };
    }
    if (!Array.isArray(read?.mcpServers)) return undefined;
    const native = await grokNative();
    const found = read.mcpServers.find((server: { name?: string }) => server?.name === name);
    if (!found) return native ? { ...native, off: true } : native;
    // Grok reports resolved paths, while a home or settings file may be a symbolic link.
    const real = (path: string) => realpath(path).catch(() => path);
    const claudeHome = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
    const [source, claudeFolder, grokConfig, ...claudeFiles] = await Promise.all([
      typeof found.source?.path === 'string' ? found.source.path : '', claudeHome, join(grokHome(), 'config.toml'),
      join(homedir(), '.claude.json'), join(claudeHome, '.claude.json'),
    ].map(real));
    const borrowed = claudeFiles.includes(source) || source.startsWith(claudeFolder + '/');
    if (borrowed && native !== null) return native && { ...native, off: true };
    const own = !borrowed && found.source?.type === 'configToml' && source === grokConfig;
    return {
      // The file is read last, and can have been changed since inspect read it.
      command: own && native ? native.command : found.transport === 'stdio' && typeof found.target === 'string' ? found.target : undefined,
      env: (own ? native?.env : undefined) ?? aflowEnv(found.env), borrowed, off: found.enabled === false || (own && native?.off),
      foreign: !borrowed && !own,
    };
  } catch { return undefined; }
}

export async function probe(host: Host, options: HostOptions): Promise<Probe> {
  const shown = await ask(host, options, ['--version']);
  const version = /\d+(?:\.\d+)+/.exec(shown.stdout)?.[0];
  const entry = shown.started ? await registration(host, options) : undefined;
  return { installed: shown.started, ...(version && { version }), entry, launcher: entry ? await launcherOf(entry.command) : undefined };
}

/** Whether a registration runs the launcher of an Anthill folder. A file of the same name elsewhere is somebody's own. */
async function launcherOf(command = ''): Promise<Probe['launcher']> {
  if (basename(command) !== 'aflow-mcp') return 'other';
  const paths = (command.includes('/') ? [command] : (process.env.PATH ?? '').split(':').map(dir => (dir || '.') + '/' + command))
    .map(path => isAbsolute(path) ? path : tmpdir() + '/' + path);
  for (const path of paths) {
    try { return await ownRoot(rootOf(await realpath(path))) ? 'ready' : 'other'; }
    catch (error) { if (!missing(error)) return 'other'; }
  }
  // What is gone says nothing itself, and neither does a folder that is gone: it can be on a disk that is not plugged in.
  return await ownRoot(rootOf(await place(paths[0])), false) ? 'missing' : 'other';
}
const rootOf = (launcher = '') => /^(.+)\/(?:bin|scripts)\/aflow-mcp$/.exec(launcher)?.[1] ?? '';
/** Where a path leads, also when its end is gone. As it is written, for only the system knows where '..' leads from behind a link. */
async function place(path: string): Promise<string | undefined> {
  try { return await realpath(path); }
  catch (error) {
    if (!missing(error) || basename(path) === '..') return undefined;
    const folder = await place(dirname(path));
    return folder && join(folder, basename(path));
  }
}

function elsewhere(entry: Entry, options: HostOptions) {
  return plain(entry.env?.AFLOW_URL ?? options.defaultAddress ?? usual) !== plain(options.address);
}
export function toolState({ entry, launcher }: Pick<Probe, 'entry' | 'launcher'>, options: HostOptions): AgentConnection['tools'] {
  if (entry === undefined) return 'unknown';
  if (entry === null || entry.borrowed) return 'none';
  if (entry.off) return 'off';
  if (entry.env?.AFLOW_URL && elsewhere(entry, options)) return 'elsewhere';
  if (entry.foreign || launcher === 'other') return 'other';
  // A registration that starts nothing is as good as none, and can be made anew.
  if (launcher === 'missing') return 'none';
  if (entry.env === undefined) return 'unknown';
  if (elsewhere(entry, options)) return 'elsewhere';
  const key = !!entry.env?.AFLOW_EDITOR_TOKEN;
  return !!options.locked === key ? 'ready' : key ? 'stale' : 'key';
}

export function removeArgs(host: Host) {
  return ['mcp', 'remove', ...(host === 'codex' ? [] : ['--scope', 'user']), name];
}
export function addArgs(host: Host, options: HostOptions, saved: Record<string, string> = {}, command = join(options.root, 'scripts', 'aflow-mcp')) {
  const { AFLOW_ACTOR = host, AFLOW_URL, ...rest } = saved;
  const url = AFLOW_URL ?? (plain(options.address) === plain(options.defaultAddress ?? usual) ? undefined : plain(options.address));
  const env = { AFLOW_ACTOR, ...(url !== undefined && { AFLOW_URL: url }), ...rest };
  const variables = Object.entries(env).flatMap(([k, v]) => [host === 'codex' ? '--env' : '-e', k + '=' + v]);
  if (host === 'codex') return ['mcp', 'add', name, ...variables, '--', command];
  return ['mcp', 'add', '--scope', 'user', ...(host === 'grok' ? [...variables, name] : [name, ...variables]), '--', command];
}

export const installedRoots = () => [join(homedir(), '.local/share/agentic-flow/app'), join(homedir(), '.local/share/agentic-flow-machine/app')];
/** The same place below the home folder and below the app. */
const skillFolder = (host: Host) => (host === 'claude' ? '.claude' : '.agents') + '/skills/agentic-flow';
export const skillPath = (host: Host) => join(homedir(), skillFolder(host));
export const cliPath = () => join(homedir(), '.local/bin/anthill');

/** root: a real path, as place() gives it. */
async function ownRoot(root: string, launcher = true) {
  if (!root) return false;
  const [versions, ...installed] = await Promise.all([join(dirname(installedRoots()[0]), 'update/versions'), ...installedRoots()].map(place));
  if (installed.includes(root) || (dirname(root) === versions && /^[a-f0-9]+$/.test(basename(root)))) return true;
  try { return JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).name === name && (!launcher || exists(join(root, 'scripts/aflow-mcp'))); }
  catch { return false; }
}

async function linked(path: string, target: string, match: RegExp): Promise<{ state: LinkState; link?: string }> {
  try {
    if (!(await lstat(path)).isSymbolicLink()) return { state: 'other' };
    const link = await readlink(path), real = await realpath(path).catch(error => { if (!missing(error)) throw error; });
    if (link === target || (real && real === await realpath(target).catch(() => undefined))) return { state: 'ready', link };
    // The folder that holds the link can be a link itself.
    const old = match.exec(real ?? await place(isAbsolute(link) ? link : await realpath(dirname(path)) + '/' + link) ?? '');
    return { state: old && await ownRoot(old[1]) ? 'old' : 'other', link };
  } catch (error) {
    if (missing(error)) return { state: 'none' };
    throw error;
  }
}

const skillLink = (host: Host, root: string) => {
  const target = join(root, skillFolder(host));
  return { path: skillPath(host), target, match: /^(.*)\/\.(?:agents|claude)\/skills\/agentic-flow$/ };
};
const cliLink = (root: string) => ({ path: cliPath(), target: join(root, 'bin/anthill'), match: /^(.*)\/bin\/anthill$/ });
export async function skillState(host: Host, root: string) {
  const { path, target, match } = skillLink(host, root);
  return (await linked(path, target, match)).state;
}

type Change = 'add' | 'replace' | 'remove' | 'keep' | 'other';
async function linkChange({ path, target, match }: ReturnType<typeof skillLink>, dryRun: boolean, remove: boolean, replace: boolean): Promise<Change> {
  const { state, link } = await linked(path, target, match);
  const action = state === 'other' || (state === 'old' && !replace && !remove) ? 'other' :
    remove ? link === undefined ? 'keep' : 'remove' : state === 'none' ? 'add' : state === 'old' ? 'replace' : 'keep';
  if (dryRun || action === 'keep' || action === 'other') return action;
  if (action === 'add') {
    await mkdir(dirname(path), { recursive: true });
    await symlink(target, path);
  } else if (action === 'remove') {
    if (await readlink(path) !== link) return 'other';
    await unlink(path);
  } else {
    const draft = join(dirname(path), '.anthill-' + randomUUID());
    await symlink(target, draft);
    try {
      if (await readlink(path) !== link) return 'other';
      await rename(draft, path);
    } finally { await unlink(draft).catch(error => { if (!missing(error)) throw error; }); }
  }
  return action;
}
export const cliLinkChange = (root: string, dryRun = false, remove = false) => linkChange(cliLink(root), dryRun, remove, false);

type ToolsChange = Change | 'missing' | 'unknown' | 'off' | 'elsewhere' | 'failed';
export async function setupHost(host: Host, options: HostOptions, dryRun = false, remove = false): Promise<{ tools: ToolsChange; skill: Change }> {
  const before = await probe(host, options), entry = before.entry;
  let tools: ToolsChange;
  if (!before.installed) tools = 'missing';
  else if (entry === undefined) tools = 'unknown';
  else if (remove) tools = entry && !entry.foreign && !entry.borrowed && before.launcher !== 'other' ? 'remove' : entry ? 'other' : 'keep';
  else if (!entry || entry.borrowed) tools = 'add';
  else if (entry.off) tools = 'off';
  else if (entry.env?.AFLOW_URL && elsewhere(entry, options)) tools = 'elsewhere';
  else if (entry.foreign || before.launcher === 'other') tools = 'other';
  else if (before.launcher !== 'missing') tools = elsewhere(entry, options) ? 'elsewhere' : 'keep';
  else tools = entry.env === undefined ? 'unknown' : 'replace';

  if (!dryRun && (tools === 'add' || tools === 'replace' || tools === 'remove')) {
    // Codex and Grok overwrite what is there, so the look at it comes right before. Claude refuses, and the old one has to go first.
    const current = await registration(host, options), saved = tools === 'replace' ? entry : undefined;
    const makeRoom = tools === 'remove' || (saved && host === 'claude');
    if (current === undefined) tools = 'unknown';
    else if (tools === 'add' ? current && !current.borrowed : JSON.stringify(current) !== JSON.stringify(entry)) tools = 'other';
    else if (makeRoom && (await ask(host, options, removeArgs(host), 20_000)).code !== 0) tools = 'failed';
    else if (tools !== 'remove' && (await ask(host, options, addArgs(host, options, saved?.env), 20_000)).code !== 0) {
      tools = 'failed';
      // The old one starts nothing, but it holds what the person had set.
      if (makeRoom && saved?.command) await ask(host, options, addArgs(host, options, saved.env, saved.command), 20_000);
    }
  }
  const skill = before.installed || remove ? await linkChange(skillLink(host, options.root), dryRun, remove, true) : 'keep';
  return { tools, skill };
}
