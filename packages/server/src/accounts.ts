import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { userInfo } from 'node:os';
import type { Account } from '@aflow/core';
import type { SessionRow, SessionStore } from './session-store.ts';

export const SESSION_MS = 90 * 24 * 60 * 60_000;
const HOUR = 60 * 60_000, SCREEN_WAITS_MS = 600;

export interface Person { name: string; email?: string; picture?: string }
export type Way = SessionRow['way'];
/** Asks this Mac who uses it. Tests bring their own. */
export interface AsksMac { tailscale: () => Promise<unknown[]>; person: () => Promise<string> }
interface Options {
  now: () => number;
  /** The emails that were set as owners. */
  owners?: Set<string>;
  /** The name of this computer in the tailnet. */
  host?: string;
  mac?: Partial<AsksMac>;
}

const run = (command: string, args: string[]) => new Promise<string>((done, fail) => {
  execFile(command, args, { timeout: 3000, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, TAILSCALE_BE_CLI: '1' } }, (error, out) => error ? fail(error) : done(out));
});
/** A Mac may run several Tailscales, each signed in on its own. */
const askTailscale = async () => (await Promise.all(['/Applications/Tailscale.app/Contents/MacOS/Tailscale', 'tailscale'].map(async (command) => {
  try { return JSON.parse(await run(command, ['status', '--json', '--peers=false'])) as unknown; } catch { return undefined; }
}))).filter(Boolean);
const askName = async () => (process.platform === 'darwin' && (await run('/usr/bin/id', ['-F']).catch(() => '')).trim()) || userInfo().username;

const digest = (token: string) => createHash('sha256').update(token).digest('hex');
/** One line that is short enough to show. */
const line = (value: unknown) => typeof value === 'string' ? value.replace(/[\p{Cc}\p{Bidi_Control}]+/gu, ' ').trim().slice(0, 200) : '';
export function personOf(email: unknown, name: unknown, picture: unknown): Person & { email: string } | undefined {
  const login = line(email).toLowerCase();
  // One that is cut off would be somebody else's.
  if (typeof email !== 'string' || email.length > 200 || !/^[^\s@,]+@[^\s@,]+$/.test(login)) return;
  const face = line(picture);
  return { name: line(name) || login, email: login, ...(typeof picture === 'string' && picture === face && /^https:\/\//.test(face) && URL.canParse(face) && { picture: face }) };
}

/** A header holds plain letters only, so Tailscale writes other names the way mail does (RFC 2047). */
export function headerText(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/(\?=)\s+(?==\?)/g, '$1').replace(/=\?utf-8\?([bq])\?([^?]*)\?=/gi, (_, way: string, text: string) =>
    (way.toLowerCase() === 'b' ? Buffer.from(text, 'base64') : Buffer.from(text.replace(/_/g, ' ').replace(/=([\da-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))), 'latin1')).toString('utf8'));
}
/** Who Tailscale says is signed in on the device a request came from. */
export const tailnetPerson = ({ headers }: IncomingMessage) => personOf(headers['tailscale-user-login'], headerText(headers['tailscale-user-name']), headers['tailscale-user-profile-pic']);

/** Who uses this Mac, who owns this Anthill and who is signed in. */
export class Accounts {
  private self?: Person;
  private asking?: Promise<void>;
  private name?: Promise<string>;

  constructor(private readonly sessions: SessionStore, private readonly options: Options) { sessions.sweep(options.now() - SESSION_MS); }

  /** Learns whose device this Mac is. It is asked again as long as there was no answer. */
  look(): Promise<void> {
    const { host, mac } = this.options;
    if (!host || this.self) return Promise.resolve();
    return this.asking ??= (mac?.tailscale ?? askTailscale)().then((all) => {
      for (const status of all as { Self?: { DNSName?: string; UserID?: number }; User?: Record<string, { LoginName?: string; DisplayName?: string; ProfilePicURL?: string }> }[]) {
        if (status.Self?.DNSName?.replace(/\.$/, '').toLowerCase() !== host) continue;
        const { LoginName, DisplayName, ProfilePicURL } = status.User?.[String(status.Self.UserID)] ?? {}, person = personOf(LoginName, DisplayName, ProfilePicURL);
        if (!person) continue;
        this.self = person;
        const kept = this.sessions.owner();
        if (kept?.by !== 'tailscale' || kept.email !== person.email) this.sessions.setOwner({ email: person.email, by: 'tailscale' });
        return;
      }
    }).catch(() => { /* Asked again when it is needed. */ }).finally(() => { this.asking = undefined; });
  }

  /** Looks, but does not keep a screen waiting when Tailscale is slow. */
  async glance(): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([this.look(), new Promise<void>((done) => { timer = setTimeout(done, SCREEN_WAITS_MS); })]);
    clearTimeout(timer);
  }

  /** The person at this Mac. A screen is shown the name of the macOS user when Tailscale is slow. */
  async here(): Promise<Person> {
    await this.glance();
    return this.self ?? { name: line(await (this.name ??= (this.options.mac?.person ?? askName)())) || 'Mac' };
  }

  private owner(): string | undefined {
    const kept = this.sessions.owner();
    // What Tailscale said counts as long as this computer is reached through it.
    return kept && (kept.by === 'google' || this.options.host) ? kept.email : undefined;
  }
  ownerKnown() { return !!(this.options.owners || this.owner()); }
  owns(email?: string) { return !!email && (this.options.owners ? this.options.owners.has(email) : this.owner() === email); }
  /** Nobody else is known to own it, so the first who came at this Mac does. */
  keepOwner(email: string) { if (!this.ownerKnown()) this.sessions.setOwner({ email, by: 'google' }); }

  account({ name, email, picture }: Person, way: Way): Account { return { name, ...(email && { email }), ...(picture && { picture }), owner: way === 'here' || this.owns(email) }; }

  signIn(person: Person, way: Way): { token: string; account: Account } {
    const token = 's_' + randomBytes(32).toString('base64url'), now = this.options.now();
    this.sessions.sweep(now - SESSION_MS);
    this.sessions.add({ id: digest(token), name: person.name, email: person.email ?? null, picture: person.picture ?? null, way, used_at: now });
    return { token, account: this.account(person, way) };
  }

  of(token: string): { session: string; account: Account } | undefined {
    const session = digest(token), row = this.sessions.get(session), now = this.options.now();
    if (!row || row.used_at <= now - SESSION_MS) return;
    if (now - row.used_at > HOUR) this.sessions.used(session, now);
    return { session, account: this.account({ name: row.name, email: row.email ?? undefined, picture: row.picture ?? undefined }, row.way) };
  }

  /** Ends one, and says which it was. */
  signOut(token: string): string { const session = digest(token); this.sessions.remove(session); return session; }
}
