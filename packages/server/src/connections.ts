import { tmpdir } from 'node:os';
import { tr, type AgentConnection, type Connections, type ModelCatalog } from '@aflow/core';
import { authEnvironment } from './adapters/index.ts';
import { ApiError } from './errors.ts';
import { addArgs, cliLinkChange, hostNames, probe, removeArgs, setupHost, skillState, toolState, type Host, type HostOptions, type Probe } from './hosts.ts';
import { requestLocale } from './language.ts';
import { engineState } from './images.ts';
import { askOpenCodex } from './models.ts';
import { childEnvironment, runProcess } from './process.ts';

type Options = HostOptions & { proxyUrl: string; models: () => Promise<ModelCatalog> };

async function signedIn(agent: 'codex' | 'claude', executable: string): Promise<boolean | null> {
  const result = await runProcess([executable, ...(agent === 'codex' ? ['login', 'status'] : ['auth', 'status'])], { cwd: tmpdir(), timeoutMs: 10_000, env: childEnvironment(authEnvironment[agent]) });
  const said = result.stdout + result.stderr;
  if (agent === 'codex') return result.code === 0 && /logged in/i.test(said) ? true : /not logged in/i.test(said) ? !!(process.env.CODEX_API_KEY) : null;
  try { const { loggedIn } = JSON.parse(result.stdout); return typeof loggedIn === 'boolean' ? loggedIn : null; } catch { return /not logged in/i.test(said) ? false : null; }
}

async function agentConnection(agent: 'codex' | 'claude', options: Options): Promise<AgentConnection & { line: string }> {
  const [found, skill] = await Promise.all([probe(agent, options), skillState(agent, options.root)]), { installed, version } = found;
  return { installed, ...(version && { version }), signedIn: installed ? await signedIn(agent, options.executables?.[agent] ?? agent) : null, tools: toolState(found, options), skill, line: byHand(agent, options, found) };
}

const quoted = (word: string) => /^[\w@%+=:,./-]+$/.test(word) ? word : "'" + word.replaceAll("'", "'\\''") + "'";
/** For a terminal. The key goes where the words are, so that it never passes through here. */
function byHand(agent: Host, options: Options, found: Probe) {
  const line = [agent, ...addArgs(agent, options, { AFLOW_EDITOR_TOKEN: 'YOUR_KEY' })].map(quoted).join(' ');
  const replaces = toolState(found, options) === 'key' || (found.launcher === 'missing' && !found.entry?.borrowed);
  return (replaces ? [agent, ...removeArgs(agent)].join(' ') + ' && ' : '') + line;
}

/** What this computer has, asked from the programs themselves. No model is called. */
export async function connections(options: Options): Promise<Connections> {
  const [{ line: codexLine, ...codex }, { line: claudeLine, ...claude }, engine, grokMcp, skill, catalog, found] = await Promise.all([
    agentConnection('codex', options), agentConnection('claude', options), engineState(options.executables?.grok), probe('grok', options), skillState('grok', options.root), options.models(), askOpenCodex(options.proxyUrl),
  ]);
  const { harnesses } = catalog, offered = found.models ?? [];
  const grok = { ...engine, tools: toolState(grokMcp, options), skill };
  return { codex, claude, grok, ...(options.locked && { byHand: { codex: codexLine, claude: claudeLine, grok: byHand('grok', options, grokMcp) } }), models: { codex: harnesses.codex.models.length, claude: harnesses.claude.models.length, grok: harnesses.grok.models.length },
    proxy: { ready: offered.length > 0, models: offered.length, grok: offered.some(({ id }) => /^xai\/|grok/i.test(id)), chosen: catalog.gateway === 'opencodex', address: new URL(options.proxyUrl).origin } };
}

const adding = new Set<Host>();
export async function register(agent: Host, options: Options): Promise<Connections> {
  const name = hostNames[agent];
  if (options.locked) throw new ApiError(409, '공유를 켠 뒤에는 초대 키가 필요합니다. 연결 점검에 나온 명령으로 등록하세요.');
  if (adding.has(agent)) throw new ApiError(409, tr(requestLocale(), '{0}에 등록하는 중입니다.', name));
  adding.add(agent);
  try {
    const { tools, skill } = await setupHost(agent, options);
    if (tools === 'missing') throw new ApiError(409, tr(requestLocale(), '{0}가 설치되어 있지 않습니다.', name));
    if (tools === 'unknown') throw new ApiError(409, tr(requestLocale(), '{0}의 등록 상태를 확인하지 못해 바꾸지 않았습니다.', name));
    if (tools === 'failed') throw new ApiError(502, tr(requestLocale(), '{0}에 등록하지 못했습니다. 터미널에서 직접 등록해 주세요.', name));
    // Without the command, everything else still works.
    await cliLinkChange(options.root).catch(() => {});
    if (tools !== 'add' && tools !== 'replace' && !(tools === 'keep' && (skill === 'add' || skill === 'replace'))) throw new ApiError(409, '이미 등록되어 있어 바꾸지 않았습니다.');
  } finally { adding.delete(agent); }
  return connections(options);
}
