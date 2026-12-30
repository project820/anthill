import { decode, encode, sha256 } from './seal.ts';

const ASK = 'https://accounts.google.com/o/oauth2/v2/auth', TOKEN = 'https://oauth2.googleapis.com/token';
const ISSUERS = ['https://accounts.google.com', 'accounts.google.com'], WAIT_MS = 10_000;

export interface Person { name: string; email: string; picture?: string }
interface Client { id: string; secret: string; back: string }

/** The address that asks Google who this is. */
export async function askUrl(client: Client, state: string, verifier: string, nonce: string): Promise<string> {
  return ASK + '?' + new URLSearchParams({ client_id: client.id, redirect_uri: client.back, response_type: 'code', scope: 'openid email profile', state, nonce,
    code_challenge: encode(await sha256(verifier)), code_challenge_method: 'S256', prompt: 'select_account' });
}

/** One line that is short enough to show. */
const line = (value: unknown) => typeof value === 'string' ? value.replace(/[\p{Cc}\p{Bidi_Control}]+/gu, ' ').trim().slice(0, 200) : '';

/** Asks Google whose code this is. Undefined means that Google has not confirmed the email. */
export async function whoIs(client: Client, code: string, verifier: string, nonce: string, now: number, fetch: typeof globalThis.fetch): Promise<Person | undefined> {
  const response = await fetch(TOKEN, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(WAIT_MS),
    body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: client.id, client_secret: client.secret, redirect_uri: client.back, code_verifier: verifier }) });
  if (!response.ok) throw new Refused('status ' + response.status);
  // It comes straight from Google over TLS, which stands in for its signature (OpenID Connect Core 3.1.3.7).
  const { id_token } = await response.json() as { id_token?: unknown };
  const claims = JSON.parse(new TextDecoder().decode(decode(String(id_token).split('.')[1] ?? ''))) as Record<string, unknown>;
  if (!ISSUERS.includes(claims.iss as string)) throw new Refused('iss');
  if (claims.aud !== client.id) throw new Refused('aud');
  if (typeof claims.exp !== 'number' || claims.exp * 1000 <= now) throw new Refused('exp');
  if (claims.nonce !== nonce) throw new Refused('nonce');
  const { email, picture } = claims;
  if (claims.email_verified !== true || typeof email !== 'string' || email.length > 254 || !/^[^\s@,\p{Cc}]+@[^\s@,\p{Cc}]+$/u.test(email)) return;
  return { name: line(claims.name) || email, email, ...(typeof picture === 'string' && picture.length <= 1000 && /^https:\/\/\S+$/.test(picture) && URL.canParse(picture) && { picture }) };
}

/** Why Google's answer was not taken. The message says which check it was and never what was in it. */
export class Refused extends Error {}
