import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { setTimeout as tick } from 'node:timers/promises';
import type { TestContext } from 'node:test';

export const claude = [process.env.AFLOW_TEST_CLAUDE, ...(process.env.PATH ?? '').split(delimiter).map((at) => join(at, 'claude')), join(homedir(), '.local/bin/claude')].find((at) => at && existsSync(at));
export const real = { skip: claude ? false : 'Claude Code가 없다' };
export const MODEL = 'claude-sonnet-5-6';

export interface Asked { url: string; body: any; text: string; cut?: boolean; done?: boolean }
/** One answer of the stand-in for Anthropic, written step by step. */
export class Reply {
  private index = -1;
  constructor(readonly response: ServerResponse, private readonly n: number) {}
  put(type: string, more: object = {}) { this.response.write('event: ' + type + '\ndata: ' + JSON.stringify({ type, ...more }) + '\n\n'); }
  begin({ model = MODEL, used = 1 } = {}) {
    this.response.writeHead(200, { 'content-type': 'text/event-stream' });
    this.put('message_start', { message: { id: 'msg_' + this.n, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: used, output_tokens: 1 } } });
    return this;
  }
  open() { this.put('content_block_start', { index: ++this.index, content_block: { type: 'text', text: '' } }); return this; }
  write(text: string) { this.put('content_block_delta', { index: this.index, delta: { type: 'text_delta', text } }); return this; }
  shut() { this.put('content_block_stop', { index: this.index }); return this; }
  say(...parts: string[]) { this.open(); for (const part of parts) this.write(part); return this.shut(); }
  /** The rest of the use follows a little later, as it does from a model. */
  async call(name: string, given: object = {}) {
    this.put('content_block_start', { index: ++this.index, content_block: { type: 'tool_use', id: 'toolu_' + this.n + '_' + this.index, name, input: {} } });
    this.put('content_block_delta', { index: this.index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(given) } });
    await tick(50);
    return this.shut();
  }
  end(why = 'end_turn') { this.put('message_delta', { delta: { stop_reason: why, stop_sequence: null }, usage: { output_tokens: 3 } }); this.put('message_stop'); this.response.end(); }
}

/** Stands in for Anthropic on this Mac, and writes down in asked what it was asked. */
export async function anthropic(t: TestContext, asked: Asked[], answer: (reply: Reply, asked: Asked) => unknown) {
  const server = createServer(async (request, response) => {
    const parts: Buffer[] = [];
    try { for await (const part of request) parts.push(part as Buffer); } catch { return; }
    const text = Buffer.concat(parts).toString('utf8'), one: Asked = { url: request.method + ' ' + request.url, body: text && JSON.parse(text), text };
    asked.push(one);
    response.on('close', () => { one.done = response.writableFinished; one.cut = !one.done; });
    await answer(new Reply(response, asked.length), one);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { url: 'http://127.0.0.1:' + (server.address() as { port: number }).port };
}

/** Whether the program is gone, or only waits to be counted out. */
export const ended = (id: number) => { try { return /^Z/.test(execFileSync('/bin/ps', ['-o', 'stat=', '-p', String(id)], { encoding: 'utf8' }).trim()); } catch { return true; } };
export const said = ({ body }: Asked) => body.messages.filter(({ role }: { role: string }) => role !== 'system').map(({ role, content }: { role: string; content: any }) => role + ':' + (typeof content === 'string' ? content : content.map((one: any) => one.text ?? one.type).join('|')));
