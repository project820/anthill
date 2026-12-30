import { randomBytes } from 'node:crypto';
import { createServer, request as ask, type ClientRequest, type IncomingMessage, type ServerResponse } from 'node:http';
import { errorMessage } from './errors.ts';

const PATHS = ['/responses', '/responses/compact'], MOST = 32 * 1024 * 1024;
/** These belong to one connection only, or are written anew. */
const OWN = ['host', 'connection', 'keep-alive', 'transfer-encoding', 'content-length', 'expect', 'te', 'trailer', 'upgrade'];
const kept = (headers: IncomingMessage['headers']) => Object.fromEntries(Object.entries(headers).filter(([name, value]) => value !== undefined && !OWN.includes(name)));

export interface GateRules {
  /** OpenCodex on this Mac. */
  to: string;
  model: string;
  /** The only tools that may go along. */
  tools: readonly string[];
  /** Asked right before a request is passed on. */
  open(): boolean;
}
export interface TalkGate { url: string; /** The words without any address here. Its digits mean nothing, and nobody needs to know it. */ hide(text: string): string; close(): void }

/**
 * What stands between the Codex of one thread and OpenCodex. A request that Codex already holds is still stopped here once the
 * thread may say nothing more. The tools are named one by one, because OpenCodex adds one that asks another model otherwise.
 * Nothing of what passes is kept or logged.
 */
export async function openGate({ to, model, tools, open }: GateRules): Promise<TalkGate> {
  const target = new URL(to), base = target.pathname.replace(/\/+$/, ''), secret = '/' + randomBytes(32).toString('hex') + '/v1', wanted = [...tools].sort().join(), going = new Set<ClientRequest>();
  let closed = false;
  const mayPass = () => { try { return !closed && open(); } catch { return false; } };

  /** The body as it may go on. Throws when it asks for anything that was not agreed on. */
  function checked(raw: Buffer): Buffer {
    const body = JSON.parse(raw.toString('utf8'));
    if (body?.model !== model) throw new Error('another model was asked for');
    // A summary comes without tools, and OpenCodex adds its own to that as well.
    if (body.tools === undefined || Array.isArray(body.tools) && !body.tools.length) return Buffer.from(JSON.stringify({ ...body, tool_choice: 'none' }));
    if (!Array.isArray(body.tools) || body.tools.some((tool: any) => tool?.type !== 'function') || body.tools.map(({ name }: any) => name).sort().join() !== wanted) throw new Error('other tools were given');
    return Buffer.from(JSON.stringify({ ...body, tool_choice: { type: 'allowed_tools', mode: 'auto', tools: tools.map((name) => ({ type: 'function', name })) } }));
  }

  async function pass(request: IncomingMessage, response: ServerResponse) {
    let answered = false;
    const refuse = (status: number, message: string) => {
      if (answered) return void response.destroy();
      answered = true;
      response.writeHead(status, { 'content-type': 'application/json', connection: 'close' }).end(JSON.stringify({ error: { message } }));
    };
    const path = request.url?.startsWith(secret) ? request.url.slice(secret.length) : '';
    if (request.method !== 'POST' || !PATHS.includes(path)) return refuse(404, 'not found');
    if (request.headers['content-encoding']) return refuse(415, 'refused: the body cannot be read');
    const parts: Buffer[] = [];
    let size = 0, body: Buffer;
    for await (const part of request) { if ((size += part.length) > MOST) return refuse(413, 'refused: too long'); parts.push(part); }
    try { body = checked(Buffer.concat(parts)); } catch (error) { return refuse(400, 'refused: ' + (error instanceof SyntaxError ? 'the body cannot be read' : errorMessage(error))); }
    if (!mayPass() || response.destroyed) return refuse(409, 'refused: this talk is over');

    const up = ask({ host: target.hostname.replace(/^\[|\]$/g, ''), port: target.port || 80, method: 'POST', path: base + path, headers: { ...kept(request.headers), 'content-length': body.length }, agent: false });
    going.add(up);
    up.once('close', () => going.delete(up));
    response.once('close', () => up.destroy());
    up.on('error', (error) => refuse(502, errorMessage(error)));
    up.once('response', (from) => {
      if (answered) return void from.destroy();
      answered = true;
      response.writeHead(from.statusCode!, kept(from.headers));
      from.on('error', () => response.destroy());
      from.pipe(response);
    });
    // Connecting takes a moment, and the board may change in it. From here to the socket nothing else runs.
    up.once('socket', (socket) => {
      const go = () => { if (mayPass()) return void up.end(body); refuse(409, 'refused: this talk is over'); up.destroy(); };
      if (socket.connecting) socket.once('connect', go); else go();
    });
  }

  const server = createServer((request, response) => { response.on('error', () => {}); void pass(request, response).catch(() => response.destroy()); });
  await new Promise<void>((done, failed) => { server.once('error', failed); server.listen(0, '127.0.0.1', done); });
  const origin = '127.0.0.1:' + (server.address() as { port: number }).port, address = new RegExp('(?:https?://)?' + origin.replaceAll('.', '\\.') + '(?!\\d)[^\\s"\'<>()]*|' + secret + '[^\\s"\'<>()]*', 'g');
  return {
    url: 'http://' + origin + secret,
    hide: (text) => text.replace(address, '(관문)'),
    close() {
      if (closed) return;
      closed = true;
      for (const up of going) up.destroy();
      server.closeAllConnections();
      server.close();
    },
  };
}
