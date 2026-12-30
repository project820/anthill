import { accessSync, constants, existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { tr, type Gateway, type ModelCatalog, type ModelOption, type ModelSelection } from '@aflow/core';
import { requestLocale } from './language.ts';
import type { AutomaticAgent } from './adapters/index.ts';

const claudeModels = ['opus', 'sonnet', 'haiku', 'fable'].map((id) => ({ id, label: id }));
const efforts = ['low', 'medium', 'high', 'xhigh', 'max'];

export function openCodexUrl() {
  return (process.env.AFLOW_OPENCODEX_URL ?? 'http://127.0.0.1:10100/v1').replace(/\/+$/, '');
}

/** Where OpenCodex answers. Asked each time a program is started, because it can be opened and closed while Anthill runs. A plain address is taken as it is. */
export type Proxy = string | (() => Promise<string | undefined>);
export const proxyNow = async (proxy: Proxy) => typeof proxy === 'string' ? proxy : proxy();
export const PROXY_OFF = 'OpenCodex에 연결할 수 없어 ';
/** Whether a program can be started by this name. Read from the folders a step would look in, without running anything. */
export function onThisMac(command: string): boolean {
  const runs = (path: string) => { try { accessSync(path, constants.X_OK); return statSync(path).isFile(); } catch { return false; } };
  return command.includes('/') ? runs(command) : (process.env.PATH ?? '').split(delimiter).some((folder) => !!folder && runs(join(folder, command)));
}

const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,127}$/;
/** Model ids and efforts go to CLIs as arguments: a value starting with '-' or carrying odd characters is refused. */
export function checkSelection({ model, effort }: ModelSelection): string | null {
  if (model && !MODEL_ID.test(model)) return tr(requestLocale(), '모델 이름이 올바르지 않습니다: {0}', model.slice(0, 40));
  if (effort && !efforts.includes(effort)) return tr(requestLocale(), '추론 강도가 올바르지 않습니다: {0}', effort.slice(0, 20));
  return null;
}

/** Its installer puts it in a folder of its own, which a server started from the Dock does not look in. */
export const grokCommand = () => { const own = join(homedir(), '.grok', 'bin', 'grok'); return existsSync(own) ? own : 'grok'; };

/** Models Codex reaches with its own login. */
const own = (model: string) => /^(?:gpt-|codex-|o\d)[\w.-]*$/.test(model) && !model.endsWith('--fast');
/** Whether a choice was made for OpenCodex: only there can it be answered. */
export const needsOpenCodex = ({ agent, model }: { agent?: string | null; model?: string | null }) => agent === 'codex' && !!model && !own(model);
export function modelFlags(agent: AutomaticAgent, { model, effort }: ModelSelection, proxyUrl: string | undefined): string[] {
  const problem = checkSelection({ model, effort });
  if (problem) throw new Error(problem);
  const flags: string[] = [];
  if (model) {
    flags.push('--model', model);
    if (agent === 'codex' && !proxyUrl && !own(model)) throw new Error(PROXY_OFF + model + ' 모델을 쓰지 못했습니다. 설정의 ‘Codex 연결’에서 OpenCodex를 고르고 켜거나, 다른 모델을 고르세요.');
    // A step with skills reads the person's own settings, and those may name another provider.
    if (agent === 'codex' && !proxyUrl) flags.push('-c', 'model_provider="openai"');
    if (agent === 'codex' && proxyUrl) {
      flags.push('-c', 'model_provider="opencodex"',
        '-c', 'model_providers.opencodex.name="OpenCodex Proxy"',
        '-c', `model_providers.opencodex.base_url=${JSON.stringify(proxyUrl)}`,
        '-c', 'model_providers.opencodex.wire_api="responses"',
        '-c', 'model_providers.opencodex.requires_openai_auth=true');
      const catalog = resolve(process.env.CODEX_HOME || resolve(homedir(), '.codex'), 'opencodex-catalog.json');
      if (existsSync(catalog)) flags.push('-c', `model_catalog_json=${JSON.stringify(catalog)}`);
    }
  }
  if (effort) {
    if (agent === 'codex') flags.push('-c', `model_reasoning_effort=${JSON.stringify(effort)}`);
    else flags.push(agent === 'grok' ? '--reasoning-effort' : '--effort', effort);
  }
  return flags;
}

type FromProxy = { here: boolean; models?: ModelOption[] };
/** What OpenCodex offers, and whether it is there at all. One that is slow or answers with an error is still there: what was meant for it must not go by another login unnoticed. */
export async function askOpenCodex(url: string, again = true): Promise<FromProxy> {
  try {
    const response = await fetch(url + '/models', { signal: AbortSignal.timeout(3000), redirect: 'error' });
    if (response.ok) {
      const { data } = await response.json() as { data?: { id?: unknown }[] };
      if (Array.isArray(data)) return { here: true, models: [...new Set(data.flatMap((item) => typeof item?.id === 'string' && item.id.trim() ? [item.id] : []))].map((id) => ({ id, label: id })) };
    }
    return { here: true };
  } catch (error) {
    // Only when nobody listens there is it not running. Whatever else goes wrong is an answer of some kind.
    const { name, cause } = error as Error & { cause?: { code?: string; message?: string } };
    // A connection kept from before breaks once when it is closed. A new one tells what is there now.
    if (again && /^(?:UND_ERR_SOCKET|ECONNRESET|EPIPE)$/.test(cause?.code ?? '')) return askOpenCodex(url, false);
    return { here: name !== 'TypeError' || !/^(?:ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|ENETUNREACH|EAI_AGAIN)$/.test(cause?.code ?? '') && cause?.message !== 'bad port' };
  }
}

/** Asks a program for the models its own login offers. Empty when it cannot tell. */
export type ListModels = (agent: 'codex' | 'grok') => Promise<ModelOption[]>;
interface CatalogOptions { installed?: (agent: AutomaticAgent) => boolean; gateway?: () => Gateway; list?: ListModels }

/** What this Mac can answer with. codex and grok are the last lists, for places that cannot wait for new ones. here tells whether OpenCodex was chosen and running then. */
export function modelCatalog(proxyUrl: string, now: () => number, { installed = () => true, gateway = () => 'cli', list = async () => [] }: CatalogOptions = {}) {
  let proxied: { until: number; found: Promise<FromProxy> } | undefined;
  const own = new Map<'codex' | 'grok', { until: number; found: Promise<ModelOption[]> }>();
  const proxy = () => {
    if (!proxied || now() >= proxied.until) proxied = { until: now() + 5000, found: askOpenCodex(proxyUrl) };
    return proxied.found;
  };
  // Starting a program takes a while and its list changes seldom. One that gave nothing may just have been set up.
  const listOf = (agent: 'codex' | 'grok') => {
    const kept = own.get(agent);
    if (kept && now() < kept.until) return kept.found;
    const entry = { until: Infinity, found: !installed(agent) ? Promise.resolve([]) : list(agent).catch(() => []) };
    own.set(agent, entry);
    void entry.found.then((models) => { entry.until = now() + (models.length ? 600_000 : 15_000); });
    return entry.found;
  };
  let last: Gateway | undefined;
  const codex = async (way = gateway()): Promise<Omit<ModelCatalog['harnesses']['codex'], 'installed'>> => {
    last = way;
    // An answer that comes after another way was chosen says nothing about it.
    const keep = (here: boolean, models: ModelOption[]) => { if (last === way) { catalog.here = here; catalog.codex = models; } return models; };
    const found = way === 'opencodex' ? await proxy() : { here: false };
    if (found.here) return { source: found.models ? 'opencodex' : 'default', models: keep(true, found.models ?? []) };
    const models = keep(false, await listOf('codex'));
    return { source: models.length ? 'cli' : 'default', models };
  };
  const catalog = Object.assign(async (): Promise<ModelCatalog> => {
    const way = gateway(), [mine, grok] = await Promise.all([codex(way), listOf('grok')]);
    catalog.grok = grok;
    return { harnesses: { codex: { ...mine, installed: installed('codex') }, claude: { models: claudeModels, installed: installed('claude') }, grok: { models: grok, installed: installed('grok') } }, efforts, gateway: way };
  }, {
    /** Only what Codex offers, which is all that most requests wait for. */
    ready: async () => { await codex(); },
    /** Somebody may have installed or signed in to a program just now. */
    forget: () => { proxied = undefined; own.clear(); },
    codex: undefined as ModelOption[] | undefined, grok: undefined as ModelOption[] | undefined, here: false,
  });
  return catalog;
}

/** Why a program gave no answer, in words of our own. undefined when it is something else. */
/** With the ending each name takes. */
export const names = { codex: { name: 'Codex', them: 'Codex를', it: 'Codex가' }, claude: { name: 'Claude', them: 'Claude를', it: 'Claude가' }, grok: { name: 'Grok', them: 'Grok을', it: 'Grok이' } };
/** What this function itself says. It is not read a second time. */
const told = /^(?:이 Mac에서 )?(?:Codex|Claude|Grok)(?:[를을] 찾지 못했습니다|에 로그인되어 있지| 계정이 요청을| 사용 한도에|에서 고른 모델을)/;
/** A reason that was already put in our words. What a model wrote or got wrong is not one. */
export const toldWhy = (log: string) => log.startsWith(PROXY_OFF) || told.test(log) ? log : undefined;
/** For what a program printed when it failed. Never for an answer: that may speak of quotas itself. */
export function unavailable(agent: AutomaticAgent, log: string): string | undefined {
  const { name, them } = names[agent];
  if (toldWhy(log)) return log;
  if (/^spawn .*ENOENT/m.test(log)) return '이 Mac에서 ' + them + ' 찾지 못했습니다. 설치되어 있는지 확인하세요.';
  // A number alone can be a line, column, or offset in an opaque diagnostic.
  const status = /\b(?:http(?:\/\d+(?:\.\d+)?)?(?:[ \t]+status(?:[ \t]+code)?)?|status(?:[ \t]+code)?|api[ \t]+error)(?:["']?[ \t]*[:=][ \t]*|[ \t]+)(401|403|429)\b(?![.,]\d)/i.exec(log)?.[1]
    ?? /\bAPI Error:\s*Request rejected\s*\((401|403|429)\)/i.exec(log)?.[1];
  if (status === '401' || /not (?:logged|signed) in|please (?:run \/login|log ?in|sign in)|authentication (?:required|failed)|\b401[ \t]+unauthorized\b/i.test(log)) return name + '에 로그인되어 있지 않습니다. 터미널에서 로그인한 뒤 다시 시도하세요.';
  if (status === '403' || /PERMISSION_DENIED|disabled in this account|account .*(?:disabled|suspended)|\b403[ \t]+forbidden\b/i.test(log)) return name + ' 계정이 요청을 막았습니다. 터미널에서 계정 상태를 확인하거나 다른 모델을 고르세요.';
  if (status === '429' || /usage limit|rate limit|quota|\b429[ \t]+too many requests\b/i.test(log)) return name + ' 사용 한도에 닿았습니다. 잠시 뒤에 다시 시도하거나 다른 모델을 고르세요.';
  if (/unknown model id|\bmodel\b[^\n]{0,80}\bnot supported\b/i.test(log)) return name + '에서 고른 모델을 쓸 수 없습니다. 다른 모델을 고르세요.';
}
