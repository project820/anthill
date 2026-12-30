import type { AppLocale } from '@aflow/core';
import { createHash, randomBytes } from 'node:crypto';
import { personOf, type Person } from './accounts.ts';
import { ApiError, object } from './errors.ts';

/** Google knows one address for every Anthill. It asks Google who somebody is, and tells only the Anthill that began it. */
const USUAL = 'https://anthill-login.vercel.app';
const STATE_MS = 10 * 60_000, MOST_STATES = 100, ANSWER_MS = 10_000, MOST_ANSWER = 16 * 1024, MOST_CODE = 8 * 1024;

interface Begun { verifier: string; origin: string; at: number }
const random = () => randomBytes(32).toString('base64url');

/** The address of that service. 0 leaves Google out. */
function loginOrigin(given: string): string | undefined {
  if (given === '0') return;
  const url = URL.canParse(given) ? new URL(given) : undefined;
  if (!url || url.origin !== given.replace(/\/$/, '') || url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)))
    throw new Error('AFLOW_LOGIN_URL에는 https://로 시작하는 주소나 0을 적어 주세요.');
  return url.origin;
}

/** What it says is read as anything from outside is: only so much of it, and nothing it points to. */
async function answerOf(response: Response): Promise<Record<string, unknown>> {
  const parts: Uint8Array[] = [];
  let bytes = 0;
  for await (const part of response.body ?? []) {
    if ((bytes += part.length) > MOST_ANSWER) throw new Error('too long');
    parts.push(part);
  }
  return object(JSON.parse(Buffer.concat(parts).toString('utf8')), 'answer');
}

/** Signs in with Google. */
export class Google {
  private readonly begun = new Map<string, Begun>();
  private readonly service?: string;

  constructor(private readonly now: () => number, url = process.env.AFLOW_LOGIN_URL || USUAL) { this.service = loginOrigin(url); }

  get on() { return !!this.service; }
  private get address(): string {
    if (!this.service) throw new ApiError(409, '이 Anthill에서는 Google 로그인을 쓰지 않습니다.');
    return this.service;
  }

  start(origin: string, locale?: AppLocale): { url: string; state: string } {
    const url = new URL('/google', this.address), state = random(), verifier = random();
    for (const [old, { at }] of this.begun) if (at <= this.now() - STATE_MS || this.begun.size >= MOST_STATES) this.begun.delete(old);
    this.begun.set(state, { verifier, origin, at: this.now() });
    url.search = String(new URLSearchParams({ return: origin, state, challenge: createHash('sha256').update(verifier).digest('base64url') }));
    if (locale) url.searchParams.set('lang', locale);
    return { url: url.href, state };
  }

  async finish(origin: string, code: string, state: string, signal: AbortSignal): Promise<Person & { email: string }> {
    const address = this.address, begun = this.begun.get(state);
    this.begun.delete(state);
    if (!begun || begun.origin !== origin || begun.at <= this.now() - STATE_MS) throw new ApiError(400, '로그인 시간이 지났습니다. 다시 시도해 주세요.');
    let status = 0;
    try {
      if (code.length > MOST_CODE) throw new Error('too long');
      const response = await fetch(address + '/token', { method: 'POST', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(ANSWER_MS)]),
        headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, verifier: begun.verifier, return: origin }) });
      status = response.status;
      if (status !== 200) { await response.body?.cancel(); throw new Error('refused'); }
      const { name, email, picture } = await answerOf(response), person = personOf(email, name, picture);
      if (!person) throw new Error('nobody');
      return person;
    } catch {
      // What was sent and what came back stay out of the log.
      console.error('Google 로그인을 마치지 못했습니다.' + (status ? ' 답: ' + status : ''));
      throw new ApiError(502, status && status < 500 ? 'Google 로그인을 확인하지 못했습니다. 다시 시도해 주세요.' : '로그인 서비스가 답하지 않습니다. 잠시 뒤 다시 시도해 주세요.');
    }
  }
}
