import { once } from 'node:events';
import { mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import type { FlowDoc } from '@aflow/core';
import { sampleContactFlow } from '../../core/src/sample.fixture.ts';
import { Store } from './store.ts';

/** Puts boards into an empty data folder before a server opens it. For tests only: a new Anthill starts without any. */
export function seed(dataDir: string, ...docs: FlowDoc[]) {
  mkdirSync(dataDir, { recursive: true });
  const store = new Store(join(dataDir, 'aflow.db'));
  try { store.transaction(() => { for (const doc of docs.length ? docs : [sampleContactFlow()]) store.saveDoc(doc); }); }
  finally { store.close(); }
}

/** Stands in for OpenCodex: it lists these models and does nothing else. */
export async function fakeProxy(...models: string[]) {
  const server = createServer((_request, response) => response.end(JSON.stringify({ data: models.map((id) => ({ id })) })));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { url: 'http://127.0.0.1:' + (server.address() as { port: number }).port + '/v1', close: () => new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); }) };
}
