import { AsyncLocalStorage } from 'node:async_hooks';

type Program = 'codex' | 'claude' | 'grok';
type Talk = { program: Program; id: string };
const scope = new AsyncLocalStorage<Talk | undefined>();
export const currentTalk = () => scope.getStore();
export function talkName() {
  const talk = currentTalk();
  return talk ? talk.program + ':' + talk.id : '';
}
export const withTalk = <T>(talk: Talk | undefined, run: () => T): T => scope.run(talk, run);
export const programOf = (name: string): Program | undefined => /claude/i.test(name) ? 'claude' : /codex/i.test(name) ? 'codex' : /grok/i.test(name) ? 'grok' : undefined;
export function talkOf(program: Program | undefined, meta?: { threadId?: unknown; [key: string]: unknown }, env = process.env): Talk | undefined {
  if (!program) return;
  const id = program === 'codex' ? meta?.threadId : program === 'claude' ? env.CLAUDE_CODE_SESSION_ID : env.GROK_SESSION_ID;
  if (typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id)) return { program, id };
}
