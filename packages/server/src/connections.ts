import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tr, type AgentConnection, type Connections, type ModelCatalog } from '@aflow/core';
import { authEnvironment, type AgentExecutables } from './adapters/index.ts';
import { ApiError } from './errors.ts';
import { requestLocale } from './language.ts';
import { engineState } from './images.ts';
import { askOpenCodex } from './models.ts';
import { childEnvironment, runProcess } from './process.ts';

const NAME = 'agentic-flow', USUAL = 'http://127.0.0.1:4848';
type Options = { root: string; address: string; /** Sharing was turned on: every door asks for a key. */ locked?: boolean; /** Where OpenCodex is looked for. */ proxyUrl: string; executables?: AgentExecutables; models: () => Promise<ModelCatalog> };
/** The programs whose own conversations can use a board. */
type Host = 'codex' | 'claude';

const ask = (agent: Host, executable: string, args: string[], timeoutMs = 10_000) =>
  runProcess([executable, ...args], { cwd: tmpdir(), timeoutMs, env: childEnvironment(authEnvironment[agent]) });
const plain = (url: string) => url.trim().replace(/\/+$/, '').replace('//localhost', '//127.0.0.1');

/** Whether a conversation in this program can reach this Anthill. What the program prints stays here: it may hold keys. */
async function tools(agent: Host, executable: string, address: string, locked = false): Promise<AgentConnection['tools']> {
  const result = await ask(agent, executable, ['mcp', 'get', NAME, ...(agent === 'codex' ? ['--json'] : [])]);
  const said = result.stdout + result.stderr;
  if (result.code !== 0) return /no mcp server|not found|does not exist/i.test(said) ? 'none' : 'unknown';
  let url: string | undefined, key: boolean;
  if (agent === 'codex') {
    try {
      const { enabled, transport } = JSON.parse(result.stdout);
      if (enabled === false) return 'off';
      url = transport?.env?.AFLOW_URL;
      key = !!transport?.env?.AFLOW_EDITOR_TOKEN;
    } catch { return 'unknown'; }
  } else {
    url = /AFLOW_URL=(\S+)/.exec(result.stdout)?.[1];
    key = /AFLOW_EDITOR_TOKEN=\S/.test(result.stdout);
  }
  if (plain(url ?? USUAL) !== plain(address)) return 'elsewhere';
  return locked === key ? 'ready' : key ? 'stale' : 'key';
}

async function signedIn(agent: Host, executable: string): Promise<boolean | null> {
  const result = await ask(agent, executable, agent === 'codex' ? ['login', 'status'] : ['auth', 'status']);
  const said = result.stdout + result.stderr;
  if (agent === 'codex') return result.code === 0 && /logged in/i.test(said) ? true : /not logged in/i.test(said) ? !!(process.env.CODEX_API_KEY) : null;
  try { const { loggedIn } = JSON.parse(result.stdout); return typeof loggedIn === 'boolean' ? loggedIn : null; } catch { return /not logged in/i.test(said) ? false : null; }
}

async function agentConnection(agent: Host, { executables, address, locked }: Options): Promise<AgentConnection> {
  const executable = executables?.[agent] ?? agent;
  const shown = await ask(agent, executable, ['--version']);
  if (!shown.started) return { installed: false, signedIn: null, tools: 'unknown' };
  const version = /\d+(?:\.\d+)+/.exec(shown.stdout)?.[0];
  const [login, reach] = await Promise.all([signedIn(agent, executable), tools(agent, executable, address, locked)]);
  return { installed: true, ...(version && { version }), signedIn: login, tools: reach };
}

const addArguments = (agent: Host, { root, address }: Options) => {
  const variables = ['AFLOW_ACTOR=' + agent, ...(plain(address) === USUAL ? [] : ['AFLOW_URL=' + plain(address)])];
  const program = join(root, 'scripts', 'aflow-mcp');
  return agent === 'codex'
    ? ['mcp', 'add', NAME, ...variables.flatMap((line) => ['--env', line]), '--', program]
    : ['mcp', 'add', '--scope', 'user', NAME, ...variables.flatMap((line) => ['-e', line]), '--', program];
};

const quoted = (word: string) => /^[\w@%+=:,./-]+$/.test(word) ? word : "'" + word.replaceAll("'", "'\\''") + "'";
/** For a terminal. The key goes where the words are, so that it never passes through here. */
function byHand(agent: Host, options: Options, state: AgentConnection['tools']) {
  const args = addArguments(agent, options), at = args.indexOf('--');
  const line = [...args.slice(0, at), agent === 'codex' ? '--env' : '-e', 'AFLOW_EDITOR_TOKEN=초대_키', ...args.slice(at)];
  return (state === 'key' ? agent + ' mcp remove ' + NAME + ' && ' : '') + [agent, ...line].map((word) => word.includes('초대_키') ? word : quoted(word)).join(' ');
}

/** What this computer has, asked from the programs themselves. No model is called. */
export async function connections(options: Options): Promise<Connections> {
  const [codex, claude, grok, catalog, found] = await Promise.all([
    agentConnection('codex', options), agentConnection('claude', options), engineState(options.executables?.grok), options.models(), askOpenCodex(options.proxyUrl),
  ]);
  const { harnesses } = catalog, offered = found.models ?? [];
  return { codex, claude, grok, ...(options.locked && { byHand: { codex: byHand('codex', options, codex.tools), claude: byHand('claude', options, claude.tools) } }), models: { codex: harnesses.codex.models.length, claude: harnesses.claude.models.length, grok: harnesses.grok.models.length },
    proxy: { ready: offered.length > 0, models: offered.length, grok: offered.some(({ id }) => /^xai\/|grok/i.test(id)), chosen: catalog.gateway === 'opencodex', address: new URL(options.proxyUrl).origin } };
}

const adding = new Set<Host>();
/** Lets conversations in Codex or Claude Code use this board. Only ever adds: an entry that is already there stays as it is. */
export async function register(agent: Host, options: Options): Promise<Connections> {
  const executable = options.executables?.[agent] ?? agent, name = agent === 'codex' ? 'Codex' : 'Claude Code';
  if (options.locked) throw new ApiError(409, '공유를 켠 뒤에는 초대 키가 필요합니다. 연결 점검에 나온 명령으로 등록하세요.');
  if (adding.has(agent)) throw new ApiError(409, tr(requestLocale(), '{0}에 등록하는 중입니다.', name));
  adding.add(agent);
  try {
    const before = await agentConnection(agent, options);
    if (!before.installed) throw new ApiError(409, tr(requestLocale(), '{0}가 설치되어 있지 않습니다.', name));
    if (before.tools !== 'none') throw new ApiError(409, before.tools === 'unknown' ? tr(requestLocale(), '{0}의 등록 상태를 확인하지 못해 바꾸지 않았습니다.', name) : '이미 등록되어 있어 바꾸지 않았습니다.');
    const result = await ask(agent, executable, addArguments(agent, options), 20_000);
    if (result.code !== 0) throw new ApiError(502, tr(requestLocale(), '{0}에 등록하지 못했습니다. 터미널에서 직접 등록해 주세요.', name));
  } finally { adding.delete(agent); }
  return connections(options);
}
