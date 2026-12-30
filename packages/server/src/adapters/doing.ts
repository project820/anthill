import type { StepDoing } from '@aflow/core';
import type { AutomaticAgent } from './index.ts';

export type OnDoing = (doing: StepDoing) => void;
type Said = Record<string, any>;

const MOST_ABOUT = 12;
const host = (url: unknown) => { try { return new URL(String(url)).host.replace(/^www\./, ''); } catch { return ''; } };
const file = (path: unknown) => typeof path === 'string' ? path.split('/').at(-1)! : '';

/** Reads the report a CLI writes while it works and tells what it is doing. Returns true for the lines worth keeping. */
export function follow(agent: AutomaticAgent, tell: OnDoing) {
  let phase: StepDoing['phase'] | undefined, about: string[] = [];
  const say = (next: StepDoing['phase'], looked = '') => {
    const seen = looked.trim().replace(/\s+/g, ' ').slice(0, 120), more = !!seen && !about.includes(seen);
    if (next === phase && !more) return;
    phase = next;
    if (more) about = [...about, seen].slice(-MOST_ABOUT);
    tell({ phase, about });
  };
  // Grok reports in the same form, with its own names for the tools.
  const claude = (event: Said) => {
    if (event.parent_tool_use_id) return;
    if (event.type === 'stream_event') {
      const block = event.event?.type === 'content_block_start' ? event.event.content_block : undefined;
      if (block?.type === 'tool_use' ? block.name === 'StructuredOutput' : false) say('writing');
      else if (agent === 'grok' && block?.type === 'text') say('writing');
      else if (block?.type === 'thinking' || block?.type === 'text') say('thinking');
    } else if (event.type === 'assistant') for (const { type, name, input } of event.message?.content ?? []) {
      if (type !== 'tool_use' && type !== 'server_tool_use') continue;
      if (name === 'WebSearch' || name === 'web_search') say('searching', String(input?.query ?? ''));
      else if (name === 'WebFetch') say('searching', host(input?.url));
      else if (['Read', 'Grep', 'Glob', 'read_file', 'grep', 'list_dir'].includes(name)) say('reading', file(input?.file_path ?? input?.target_file));
    } else if (event.type === 'user' && phase !== 'writing') say('thinking');
  };
  const codex = ({ type, item }: Said) => {
    if (type === 'turn.started') return say('thinking');
    const over = type === 'item.completed';
    if (!over && type !== 'item.started') return;
    if (item?.type === 'web_search') {
      if (!over) return say('searching');
      const { action, query } = item;
      for (const one of action?.queries ?? [query || host(action?.url)]) say('searching', String(one ?? ''));
      say('thinking');
    } else if (item?.type === 'command_execution') say(over ? 'thinking' : 'reading');
    else if (item?.type === 'agent_message') say('writing');
  };
  return (line: string) => {
    let event: Said;
    try { event = JSON.parse(line); } catch { return !!line.trim(); }
    if (!event || typeof event !== 'object') return true;
    // A report that changes shape one day must not take the answer down with it.
    try { (agent === 'codex' ? codex : claude)(event); } catch { /* Only what is shown is lost. */ }
    return agent !== 'codex' ? event.type === undefined || event.type === 'result' || agent === 'grok' && event.type === 'error' : event.type === 'error' || event.type === 'turn.failed';
  };
}
