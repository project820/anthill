import { createHash, randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { SignedIn } from '@aflow/core';
import { SessionStore } from './session-store.ts';

/** What a browser at this Mac sends with a request of the app. */
export const screenAt = (origin: string) => ({ 'x-anthill-desktop': '1', 'sec-fetch-site': 'same-origin', origin });

/** The headers of a window at this Mac in which its person signed in. That is the owner. */
export async function ownerAt(origin: string): Promise<Record<string, string>> {
  const response = await fetch(origin + '/api/session', { method: 'POST', headers: screenAt(origin), body: '{}' });
  if (!response.ok) throw new Error('로그인하지 못했습니다: ' + response.status);
  return { ...screenAt(origin), 'x-human-token': (await response.json() as SignedIn).token };
}

/** A login of somebody who does not own this Anthill, put right into the boards of a test. */
export function guestToken(dataDir: string, email = 'guest@example.com', used_at = Date.now()): string {
  const token = 's_' + randomBytes(32).toString('base64url'), db = new DatabaseSync(join(dataDir, 'aflow.db'));
  db.exec('PRAGMA busy_timeout = 5000');
  try { new SessionStore(db).add({ id: createHash('sha256').update(token).digest('hex'), name: '손님', email, picture: null, way: 'tailnet', used_at }); }
  finally { db.close(); }
  return token;
}
/** The headers of a window in which that person signed in. */
export const guestAt = (origin: string, dataDir: string): Record<string, string> => ({ ...screenAt(origin), 'x-human-token': guestToken(dataDir) });
