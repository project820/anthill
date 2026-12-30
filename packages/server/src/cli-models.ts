import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ModelOption } from '@aflow/core';
import { authEnvironment, bareGrok, bareHome, commandOf, type AgentExecutables } from './adapters/index.ts';
import { errorMessage } from './errors.ts';
import { checkSelection, names, type ListModels } from './models.ts';
import { childEnvironment, runProcess } from './process.ts';

const known = (id: unknown): id is string => typeof id === 'string' && !!id && !checkSelection({ model: id });

/** Codex describes every model it knows. The ones it would show in its own menu are the ones to choose from. */
export function readCodexModels(said: string): ModelOption[] {
  const { models } = JSON.parse(said) as { models?: { slug?: unknown; display_name?: unknown; visibility?: unknown; priority?: unknown }[] };
  return (Array.isArray(models) ? models : []).filter((model) => model?.visibility === 'list')
    .sort((a, b) => (Number(a.priority) || 0) - (Number(b.priority) || 0))
    .flatMap(({ slug, display_name: name }) => known(slug) ? [{ id: slug, label: typeof name === 'string' && name ? name : slug }] : []);
}

/** Grok prints a list for people, with a star at the model it takes by itself. That one goes first. */
export function readGrokModels(said: string): ModelOption[] {
  const rows = [...said.matchAll(/^\s*([*-])\s+(\S+)/gm)].filter(([, , id]) => known(id));
  return rows.sort((a, b) => Number(b[1] === '*') - Number(a[1] === '*')).map(([, , id]) => ({ id, label: id }));
}

/** Asks Codex and Grok themselves. Only their login goes along: settings can point them to a proxy, and then the list would be the proxy's. */
export const cliModels = (executables: AgentExecutables = {}): ListModels => async (agent) => {
  const folder = await mkdtemp(join(tmpdir(), 'aflow-models-'));
  try {
    const { env, keep } = agent === 'codex' ? await bareHome(folder, false) : await bareGrok(folder);
    const result = await runProcess([executables[agent] ?? commandOf(agent), ...(agent === 'codex' ? ['debug', 'models'] : ['models'])],
      { cwd: folder, timeoutMs: 15_000, env: { ...childEnvironment(authEnvironment[agent]), ...env } })
      .finally(() => keep().catch((error) => console.error(names[agent].name + ' 로그인을 되돌려 쓰지 못했습니다:', errorMessage(error))));
    if (result.error || result.code !== 0) return [];
    return (agent === 'codex' ? readCodexModels : readGrokModels)(result.stdout);
  } finally { await rm(folder, { recursive: true, force: true }); }
};
