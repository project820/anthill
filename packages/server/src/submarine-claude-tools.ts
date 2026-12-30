import { randomBytes, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type IncomingMessage } from 'node:http';
import type { ToolAnswer } from './submarine-talk-line.ts';

export interface ToolRules {
  tools: readonly { name: string; description?: string; inputSchema?: object }[];
  /** id: what the model calls this use of the tool. No answer: the connection is cut without a word. */
  use(name: string, given: Record<string, any>, id?: string): Promise<ToolAnswer | undefined>;
}
export interface ToolServer { url: string; key: string; /** Done once somebody with the key has read the list. */ listed: Promise<void>; close(): void }

const MOST_ASKED = 1024 * 1024;
/** Longer answers would be put in a file, which the model cannot read. */
const MOST_ANSWERED = 500_000;

/** The tools of one talk, for the one program that has the key. Speaks as much MCP as Claude Code needs. */
export async function openTools({ tools, use }: ToolRules): Promise<ToolServer> {
  const key = randomBytes(32).toString('hex'), wanted = Buffer.from('Bearer ' + key);
  const known = ({ headers: { authorization = '' } }: IncomingMessage) => { const given = Buffer.from(authorization); return given.length === wanted.length && timingSafeEqual(given, wanted); };
  let read = () => {};
  const listed = new Promise<void>((done) => { read = done; });
  const list = tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema, _meta: { 'anthropic/maxResultSizeChars': MOST_ANSWERED } }));

  const answer = async (method: unknown, params: any): Promise<object | undefined> => {
    if (method === 'initialize') return { result: { protocolVersion: params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'anthill', version: '0' } } };
    if (method === 'ping') return { result: {} };
    if (method === 'tools/list') { read(); return { result: { tools: list } }; }
    if (method !== 'tools/call') return { error: { code: -32601, message: 'Method not found' } };
    const said = await use(String(params?.name), params?.arguments ?? {}, params?._meta?.['claudecode/toolUseId']);
    // Claude Code writes what a tool gives as an error to a file that stays, and it may hold the board. The text itself says what went wrong.
    return said && { result: { content: [{ type: 'text', text: said.text }], isError: false } };
  };

  const server = createServer(async (request, response) => {
    const refuse = (status: number) => { response.writeHead(status, { connection: 'close' }).end(); };
    try {
      if (!known(request)) return refuse(401);
      if (request.method !== 'POST') return refuse(405);
      const parts: Buffer[] = [];
      let size = 0;
      for await (const part of request) { if ((size += part.length) > MOST_ASKED) return refuse(413); parts.push(part as Buffer); }
      let asked: any;
      try { asked = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { return refuse(400); }
      if (!asked || typeof asked !== 'object' || Array.isArray(asked)) return refuse(400);
      if (asked.id === undefined) return void response.writeHead(202).end();
      const said = await answer(asked.method, asked.params);
      if (!said) return void response.destroy();
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: asked.id, ...said }));
    } catch { response.destroy(); }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    url: 'http://127.0.0.1:' + (server.address() as { port: number }).port + '/', key, listed,
    close() { server.closeAllConnections(); server.close(); },
  };
}
