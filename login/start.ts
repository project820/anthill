import { createServer } from 'node:http';
import { answer } from './src/login.ts';

const port = Number(process.env.PORT || 4860), MOST_BYTES = 64 * 1024;
const world = { env: process.env, now: Date.now, fetch, log: console.error };

/** Runs the same login on this computer. Only this computer reaches it, so a server puts HTTPS in front. */
createServer(async (from, to) => {
  try {
    const parts: Buffer[] = [];
    let size = 0;
    for await (const part of from) {
      size += (part as Buffer).length;
      if (size > MOST_BYTES) { to.writeHead(413, { connection: 'close' }).end(); return; }
      parts.push(part as Buffer);
    }
    const headers = new Headers();
    for (const [name, value] of Object.entries(from.headers)) headers.set(name, Array.isArray(value) ? value.join(', ') : value ?? '');
    const body = from.method === 'GET' || from.method === 'HEAD' ? undefined : Buffer.concat(parts);
    const response = await answer(new Request(new URL('http://localhost' + from.url), { method: from.method, headers, body }), world);
    to.writeHead(response.status, Object.fromEntries(response.headers)).end(Buffer.from(await response.arrayBuffer()));
  } catch {
    if (!to.headersSent) to.writeHead(400);
    to.end();
  }
}).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}`));
