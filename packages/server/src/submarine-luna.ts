import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { toStrictSchema, tr, type JsonSchema } from '@aflow/core';
import { errorMessage } from './errors.ts';
import { checkSelection, openCodexUrl, unavailable } from './models.ts';
import type { AskModel } from './submarine-context.ts';
import { requestLocale } from './language.ts';
import { childEnvironment } from './process.ts';

/** What is asked for. Which tier really answered is not something this way can tell. */
export const LUNA = { model: 'gpt-6-luna', tier: 'priority', effort: 'low' } as const;

export interface ModelProfile {
  model: string;
  effort: 'low' | 'medium' | 'high';
  tier?: string;
  timeoutMs: number;
}

export const DIALOGUE_PROFILE: ModelProfile = Object.freeze({ ...LUNA, timeoutMs: 30_000 });

export type LunaReason = 'aborted' | 'timeout' | 'offline' | 'login' | 'limit' | 'model' | 'failed';
export class LunaError extends Error {
  constructor(readonly reason: LunaReason, message: string) { super(message); }
}

function lunaError(reason: LunaReason, source: string, ...values: (number | string)[]): LunaError {
  return new LunaError(reason, tr(requestLocale(), source, ...values));
}

export interface LunaOptions {
  /** The form the answer is held to. */
  schema?: JsonSchema;
  /** Overrides the timeout of the legacy askLuna entry point. */
  timeoutMs?: number;
  /** The folder Codex is signed in from. Only the login in it is used. */
  codexHome?: string;
  executable?: string;
  /** OpenCodex on this Mac. */
  proxyUrl?: string;
}
export interface LunaAnswer {
  text: string;
  /** The model Codex says it asked. An answer it says came from another one is thrown away. */
  model: string;
  /** Only a tier the answer itself confirms. Asking for one confirms nothing. */
  tier?: string;
  elapsedMs: number;
}

const MOST_ASKED = 32_000, MOST_HEARD = 1024 * 1024;
const stopped = () => lunaError('aborted', '새 말이 들어와 앞의 요청을 멈췄습니다.');

export function onThisMac(address: string): boolean {
  if (!URL.canParse(address)) return false;
  const { protocol, hostname, username, password, search, hash } = new URL(address);
  return protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(hostname) && !username && !password && !search && !hash;
}

export function checkedProfile(profile: ModelProfile): ModelProfile {
  if (!profile || typeof profile !== 'object') throw lunaError('model', '모델 프로필을 확인하지 못했습니다.');
  const { model, effort, tier, timeoutMs } = profile;
  if (typeof model !== 'string' || !model || model !== model.trim() || checkSelection({ model })) {
    throw lunaError('model', '모델 이름이 올바르지 않습니다.');
  }
  if (!['low', 'medium', 'high'].includes(effort)) throw lunaError('model', '추론 강도가 올바르지 않습니다.');
  if (tier !== undefined && tier !== 'priority') throw lunaError('model', '모델 등급이 올바르지 않습니다.');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647) {
    throw lunaError('model', '모델의 응답 제한 시간이 올바르지 않습니다.');
  }
  return { model, effort, tier, timeoutMs };
}

const modelName = (model: string): string => model === LUNA.model ? 'GPT-6 Luna' : model;

/** Read in place of the list Codex keeps, where models can come with tools and a place to run code. */
const catalog = ({ model, effort, tier }: ModelProfile) => JSON.stringify({ models: [{
  slug: model, display_name: modelName(model), description: '', base_instructions: '',
  default_reasoning_level: effort, supported_reasoning_levels: [{ effort, description: '' }], supports_reasoning_summaries: false,
  service_tiers: tier ? [{ id: tier, name: 'Fast', description: '' }] : [],
  shell_type: 'disabled', tool_mode: 'direct', experimental_supported_tools: [], supports_parallel_tool_calls: false,
  visibility: 'list', supported_in_api: true, priority: 1, input_modalities: ['text'],
  support_verbosity: true, default_verbosity: 'low', truncation_policy: { mode: 'tokens', limit: 10_000 }, context_window: 272_000,
}] });

const off = ['apps', 'plugins', 'hooks', 'image_generation', 'multi_agent', 'multi_agent_v2', 'shell_tool', 'unified_exec', 'code_mode', 'code_mode_only', 'view_image', 'memories', 'goals'];
const settings = (proxyUrl: string, catalogFile: string) => [
  'web_search="disabled"', 'mcp_servers={}', 'project_doc_max_bytes=0', 'analytics.enabled=false',
  'include_permissions_instructions=false', 'include_environment_context=false', 'include_apps_instructions=false', 'include_collaboration_mode_instructions=false',
  'skills.bundled.enabled=false', 'skills.include_instructions=false', 'tools.experimental_request_user_input.enabled=false',
  'model_catalog_json=' + JSON.stringify(catalogFile),
  'model_provider="opencodex"',
  ...['name="OpenCodex Proxy"', 'base_url=' + JSON.stringify(proxyUrl), 'wire_api="responses"', 'requires_openai_auth=true', 'request_max_retries=0', 'stream_max_retries=0']
    .map((one) => 'model_providers.opencodex.' + one),
];

/** Why it failed, from what Codex said about it. */
export function failure(said: string): LunaError {
  const known = unavailable('codex', said);
  if (known?.includes('로그인')) return lunaError('login', known);
  if (known?.includes('사용 한도')) return lunaError('limit', known);
  if (known?.includes('고른 모델')) return lunaError('model', known);
  if (/error sending request|ECONNREFUSED|connection refused/i.test(said)) return lunaError('offline', 'OpenCodex에 연결하지 못했습니다.');
  return known ? lunaError('failed', known) : lunaError('failed', 'Luna가 답하지 못했습니다: {0}', said.trim().slice(0, 300));
}

/** Lends the login to a folder that holds nothing else of the person's. One renewed along the way goes back, unless a newer one is there by then. */
async function lendLogin(from: string, home: string) {
  const own = join(from, 'auth.json'), lent = join(home, 'auth.json');
  if (!existsSync(own)) throw lunaError('login', 'Codex 로그인을 찾지 못했습니다. 터미널에서 Codex에 로그인한 뒤 다시 시도하세요.');
  const before = await readFile(own, 'utf8');
  await symlink(own, lent);
  return async () => {
    if (!(await lstat(lent)).isFile() || await readFile(own, 'utf8') !== before) return;
    const target = await realpath(own), next = target + '.' + process.pid + '-' + home.split('/').at(-2)!.slice(-6);
    try { await copyFile(lent, next); await rename(next, target); } finally { await rm(next, { force: true }); }
  };
}

type Line = { id?: number; method?: string; result?: any; params?: any; error?: { message?: string } };

/** A folder for one Codex that holds the login and nothing else of the person's, with all it is started with. */
export async function lendCodex(selected: ModelProfile, { codexHome, proxyUrl }: { codexHome: string; proxyUrl: string }) {
  const folder = await mkdtemp(join(tmpdir(), 'aflow-luna-'));
  const remove = () => rm(folder, { recursive: true, force: true });
  try {
    const home = join(folder, 'home'), person = join(folder, 'person'), cwd = join(folder, 'work'), catalogFile = join(folder, 'models.json');
    await Promise.all([mkdir(home), mkdir(person), mkdir(cwd), writeFile(catalogFile, catalog(selected))]);
    const giveBack = await lendLogin(codexHome, home);
    const args = ['app-server', ...off.flatMap((name) => ['--disable', name]), '--enable', 'skip_host_skill_discovery', ...settings(proxyUrl, catalogFile).flatMap((one) => ['-c', one])];
    return { cwd, args, env: { ...childEnvironment(), HOME: person, CODEX_HOME: home } as NodeJS.ProcessEnv, giveBack, remove };
  } catch (error) {
    await remove();
    throw error;
  }
}

/** One question and one answer. The program is started for it and ends with it, so nothing is remembered and stopping stops it. */
function converse(
  executable: string, args: string[], cwd: string, env: NodeJS.ProcessEnv,
  { instructions, context, signal }: Parameters<AskModel>[0], schema: JsonSchema | undefined,
  { model: selected, effort, tier, timeoutMs }: ModelProfile,
): Promise<{ text: string; model: string }> {
  const name = modelName(selected);
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
    let result: { text: string; model: string } | undefined, problem: LunaError | undefined, ended = false;
    let text = '', rest = '', complaint = '';
    let phase: 'initialize' | 'thread' | 'turn' = 'initialize';
    const kill = () => {
      if (child.pid === undefined) return;
      try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
    };
    const finish = (error?: LunaError) => {
      if (ended) return;
      ended = true;
      if (error) problem = error; else result = { text, model: selected };
      // An answer lets it put its things away. Anything else ends it where it is.
      if (error) kill(); else { child.stdin.end(); setTimeout(kill, 1000).unref(); }
    };
    const abort = () => finish(stopped());
    const timer = setTimeout(() => finish(lunaError('timeout', 'Luna의 답이 제때 오지 않았습니다.')), timeoutMs);
    signal.addEventListener('abort', abort, { once: true });
    const send = (line: Line) => child.stdin.write(JSON.stringify(line) + '\n');

    const hear = ({ id, method, params, result: given, error }: Line) => {
      if (method && id !== undefined) return finish(lunaError('failed', 'Luna가 허용하지 않은 도구를 쓰려고 해 답을 버렸습니다.'));
      if (error) return finish(failure(error.message ?? ''));
      if (id === 1) {
        if (phase !== 'initialize') return finish(lunaError('failed', 'Codex의 응답 순서가 올바르지 않습니다.'));
        phase = 'thread';
        send({ method: 'initialized', params: {} });
        send({ id: 2, method: 'thread/start', params: {
          model: selected, serviceTier: tier, cwd, ephemeral: true, sandbox: 'read-only', approvalPolicy: 'never',
          environments: [], baseInstructions: instructions, developerInstructions: '',
        } });
      } else if (id === 2) {
        if (phase !== 'thread') return finish(lunaError('failed', 'Codex의 응답 순서가 올바르지 않습니다.'));
        const model = given?.model, threadId = given?.thread?.id;
        if (model !== selected) return finish(lunaError('model', '{0} 대신 {1}이(가) 골라져 묻지 않았습니다.', name, typeof model === 'string' && model || tr(requestLocale(), '모르는 모델')));
        if ((given.serviceTier ?? undefined) !== tier) {
          return finish(lunaError('model', tier ? '{0}의 빠른 등급을 고르지 못해 묻지 않았습니다.' : '{0}의 요청 등급과 다른 등급이 골라져 묻지 않았습니다.', name));
        }
        if (typeof threadId !== 'string' || !threadId) return finish(lunaError('failed', 'Codex의 대화 식별자를 확인하지 못했습니다.'));
        phase = 'turn';
        send({ id: 3, method: 'turn/start', params: {
          threadId, effort, environments: [], input: [{ type: 'text', text: context, text_elements: [] }], ...(schema && { outputSchema: toStrictSchema(schema) }),
        } });
      } else if (method === 'error') {
        // Codex goes on trying by itself. Somebody is talking, so the first failure is the answer.
        finish(failure([params.error.message, params.error.additionalDetails].filter(Boolean).join(' ')));
      } else if (method === 'model/rerouted') {
        finish(lunaError('model', '{0} 대신 {1}이(가) 답해 버렸습니다.', name, String(params?.toModel)));
      } else if (method === 'item/started' || method === 'item/completed') {
        const { type, text: words } = params.item;
        if (!['userMessage', 'agentMessage', 'reasoning'].includes(type)) finish(lunaError('failed', 'Luna가 허용하지 않은 도구를 쓰려고 해 답을 버렸습니다.'));
        else if (phase === 'turn' && type === 'agentMessage' && method === 'item/completed') text = String(words ?? '').trim();
      } else if (method === 'turn/completed') {
        if (phase !== 'turn') return finish(lunaError('failed', 'Codex의 대화가 확인되기 전에 답이 왔습니다.'));
        const { status, error: why } = params.turn;
        if (status !== 'completed') finish(failure(why?.message ?? String(status)));
        else finish(text ? undefined : lunaError('failed', 'Luna가 빈 답을 보냈습니다.'));
      }
    };

    child.stdin.on('error', () => {}); // It may end before it has read everything.
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => { complaint = (complaint + chunk).slice(-4000); });
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      const lines = (rest + chunk).split('\n');
      rest = lines.pop()!;
      if (rest.length > MOST_HEARD) finish(lunaError('failed', 'Luna의 답이 너무 깁니다.'));
      for (const line of lines) {
        if (ended) return;
        if (!line.trim()) continue;
        try { hear(JSON.parse(line)); } catch { finish(lunaError('failed', 'Codex의 응답을 읽지 못했습니다.')); }
      }
    });
    child.once('error', (error) => { ended = true; problem ??= lunaError('offline', unavailable('codex', error.message) ?? error.message); });
    child.once('close', (code) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      if (result) resolve(result);
      else {
        const exited = tr(requestLocale(), 'Codex가 답하기 전에 끝났습니다. 종료 코드: {0}', String(code));
        reject(problem ?? (complaint ? failure(complaint) : lunaError('failed', 'Luna가 답하지 못했습니다: {0}', exited)));
      }
    });
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'anthill', title: null, version: '0' }, capabilities: { experimentalApi: true, requestAttestation: false } } });
  });
}

/**
 * Asks GPT-6 Luna once, through OpenCodex on this Mac. It gets the words given here and no tools, files, web or earlier talk.
 * OpenCodex answers only to a signed-in caller, so Codex, which holds the login, does the asking. Every failure is a LunaError and no other model steps in.
 */
export async function askLuna(
  input: Parameters<AskModel>[0],
  { schema, timeoutMs = 15_000, codexHome = process.env.CODEX_HOME || join(homedir(), '.codex'), executable = 'codex', proxyUrl = openCodexUrl() }: LunaOptions = {},
): Promise<LunaAnswer> {
  return askModel({ ...LUNA, timeoutMs }, input, { schema, codexHome, executable, proxyUrl });
}

/** Asks once using caller-supplied connection settings. The caller owns model selection and consent. */
export async function askModel(
  profile: ModelProfile, input: Parameters<AskModel>[0], { schema, codexHome, executable, proxyUrl }: LunaOptions,
): Promise<LunaAnswer> {
  const began = performance.now(), { instructions, context, signal } = input;
  if (signal.aborted) throw stopped();
  const selected = checkedProfile(profile);
  if (!executable || !codexHome || !proxyUrl) throw lunaError('offline', '모델 실행 환경을 지정하지 않아 묻지 않았습니다.');
  if (!onThisMac(proxyUrl)) throw lunaError('offline', '이 Mac의 OpenCodex 주소가 아니어서 묻지 않았습니다.');
  if (!instructions.trim() || !context.trim()) throw lunaError('failed', 'Luna에게 물을 말이 없습니다.');
  if (instructions.length + context.length > MOST_ASKED) throw lunaError('failed', 'Luna에게 보낼 맥락이 너무 깁니다.');
  const { cwd, args, env, giveBack, remove } = await lendCodex(selected, { codexHome, proxyUrl });
  try {
    if (signal.aborted) throw stopped();
    try {
      const answer = await converse(executable, args, cwd, env, input, schema, selected);
      // An answer to words that were taken back while the program ended is not one.
      if (signal.aborted) throw stopped();
      return { ...answer, elapsedMs: Math.round(performance.now() - began) };
    } finally {
      await giveBack().catch((error) => console.error('Codex 로그인을 되돌려 쓰지 못했습니다:', errorMessage(error)));
    }
  } finally {
    await remove();
  }
}
