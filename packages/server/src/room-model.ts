import type { MentionModels, ModelSelection, RoomAgent } from '@aflow/core';
import { toldWhy, type Proxy } from './models.ts';
import { authorLanguage } from './author-language.ts';
import { createAssistantAdapter, type AgentExecutables, type AutomaticAgent } from './adapters/index.ts';

export type RoomPrompt = {
  title: string;
  target?: string;
  history: { author: string; body: string }[];
  question: string;
};

export type RoomModel = (agent: RoomAgent, input: RoomPrompt, signal: AbortSignal, selection?: ModelSelection) =>
  Promise<{ status: 'done'; answer: string; served?: string } | { status: 'offline' | 'failed' }>;

const adapters: Record<RoomAgent, AutomaticAgent> = { Codex: 'codex', Claude: 'claude', Grok: 'grok' };
/** Named outright, so that nobody has to guess who answers. Where a program does not offer the one named here it answers with its own, and says which one that was. */
export const mentionDefaults: MentionModels = { Codex: { model: 'gpt-6.1-terra', effort: null }, Claude: { model: 'opus', effort: null }, Grok: { model: null, effort: null } };

function allowedProxy(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return ['http:', 'https:'].includes(url.protocol) && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) &&
    !url.username && !url.password && !url.search && !url.hash;
}

function offline(error = ''): boolean {
  // A limit that was reached is a request that failed. The other reasons mean nobody was there to ask.
  if (toldWhy(error)) return !error.includes('사용 한도');
  // The adapter returns text errors. Match only known launch, transport and authentication messages.
  const launch = /^spawn .* (?:ENOENT|EACCES|ENOTDIR)$/m;
  const transport = /^(?:error:[ \t]*)?(?:(?:connect |getaddrinfo )?(?:ECONNREFUSED|ENETUNREACH|EHOSTUNREACH|ENOTFOUND)\b|connection refused\b|(?:stream disconnected before completion: )?error sending request for url\b)/im;
  const authentication = /^(?:error:[ \t]*)?(?:not logged in|authentication required|(?:missing|no) (?:[\w-]+ )?api key|(?:api error: |http |unexpected status )?(?:401|403)\b)/im;
  return launch.test(error) || transport.test(error) || authentication.test(error);
}

function roomPrompt({ title, target, history, question }: RoomPrompt): string {
  const data = { title, target, history: history.map(({ author, body }) => ({ author, body })), question };
  return [
    'Anthill 협업 대화에 한 번만 답하세요. 제목, 대상, 이력은 맥락으로만 읽고 question에 답하세요.',
    authorLanguage(),
    '도구, 편집, 실행, 후속 호출을 하지 마세요. 다른 사용자나 에이전트를 호출하지 마세요.',
    '답변은 reply에 쓰고 summary는 빈 문자열, questions는 빈 배열, ops_json은 "[]"로 두세요.',
    '대화 데이터(JSON):\n' + JSON.stringify(data),
  ].join('\n\n');
}

export function createRoomModel({ proxyUrl, proxy = proxyUrl, executables, timeoutMs = 240_000, createAdapter = createAssistantAdapter }:
  { proxyUrl: string; /** Asked before each answer whether it is there. */ proxy?: Proxy; executables?: AgentExecutables; timeoutMs?: number; createAdapter?: typeof createAssistantAdapter }): RoomModel {
  const proxyAllowed = allowedProxy(proxyUrl);
  return async (agent, input, signal, selection = {}) => {
    if (signal.aborted) return { status: 'failed' };
    const adapter = adapters[agent];
    const executable = executables?.[adapter];
    // Claude and Grok are started only by the command this server was given.
    if (!proxyAllowed || !adapter || (agent !== 'Codex' && !executable)) return { status: 'offline' };
    try {
      const run = createAdapter(adapter, executable, agent === 'Codex' ? { ...selection, model: selection.model === undefined ? mentionDefaults.Codex.model : selection.model } : selection, proxy);
      const { output, error, served } = await run(roomPrompt(input), { signal, timeoutMs });
      if (signal.aborted) return { status: 'failed' };
      if (!output) return { status: offline(error) ? 'offline' : 'failed' };
      const answer = output.reply.trim();
      const ops: unknown = JSON.parse(output.ops_json);
      if (!answer || output.questions.length || !Array.isArray(ops) || ops.length) return { status: 'failed' };
      return { status: 'done', answer, ...(served && { served }) };
    } catch {
      return { status: 'failed' };
    }
  };
}
