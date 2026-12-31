import { AsyncLocalStorage } from 'node:async_hooks';
import type { TalkView } from '@aflow/core';
import type { Principal } from './room-access.ts';

export type Source = { from: 'screen' | 'guest' | 'program'; talk?: string };
const source = new AsyncLocalStorage<Source>();
export const requestFrom = () => source.getStore();
export const talkId = (value: unknown) => typeof value === 'string' && /^(codex|claude|grok):[\w-]{1,128}$/.test(value) ? value : undefined;
export const programOf = (talk:string) => talk.split(':')[0] as TalkView['program'];

export function withSource<T>(user: Principal, screen: boolean, header: unknown, handle: () => T): T {
  const talk = talkId(header);
  const who: Source = user.role === 'editor' || user.role === 'local' && user.session ? { from:'guest' } :
    talk ? { from:'program', talk } : { from:screen ? 'screen' : 'program' };
  return source.run(who, handle);
}
