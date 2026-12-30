import { createCipheriv, createECDH, createHash, createPrivateKey, createPublicKey, ECDH, generateKeyPairSync, hkdfSync, randomBytes, randomUUID, sign, type KeyObject } from 'node:crypto';
import { closeSync, constants, fstatSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { setTimeout as pause } from 'node:timers/promises';
import { automationMessageText, isAppLocale, legacyAutomationNote, localeTag, tr, type AppLocale, type AutomationMessage, type PushDevice } from '@aflow/core';
import type { AutomationNews } from './automations.ts';
import { ApiError, object } from './errors.ts';

type Message = AutomationNews;
type Subscription = { endpoint: string; keys: { p256dh: string; auth: string } };
type Registered = { device: PushDevice; subscription: Subscription; registration: string };
export type PushOptions = { db: DatabaseSync; keyFile: string; subject?: string; now?: () => number; fetch?: typeof fetch };
const curve = 'prime256v1';
const recordSize = 4096;
const headerSize = 16 + 4 + 1 + 65;
const payloadLimit = recordSize - headerSize - 1 - 16;
/** How long a message is worth hearing, for the push services and here. */
const MOST_AGE = 4 * 60 * 60_000, AGAIN_MS = 60_000;
const disabled = '서버의 알림 키를 읽을 수 없습니다. 서버 로그를 확인해 주세요.';

function loadKey(file: string): KeyObject {
  const read = () => {
    const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.size > 4096 || (stat.mode & 0o777) !== 0o600) throw new Error('알림 키 파일은 권한이 0600인 일반 파일이어야 합니다.');
      const key = createPrivateKey(readFileSync(fd));
      if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== curve) throw new Error('알림 키가 P-256 형식이 아닙니다.');
      return key;
    } finally { closeSync(fd); }
  };
  try { return read(); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const key = generateKeyPairSync('ec', { namedCurve: curve }).privateKey;
  try { writeFileSync(file, key.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx', flush: true }); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return read();
    throw error;
  }
  return key;
}

function checkedEndpoint(value: unknown): string {
  const error = () => new ApiError(400, '지원하는 HTTPS 알림 서버 주소를 써 주세요.');
  if (typeof value !== 'string' || value.length > 4096 || !/^https:\/\/[^/]+/i.test(value) || /[\s\x00-\x1f\x7f\\#]/.test(value)) throw error();
  const address = URL.parse(value);
  if (!address || address.protocol !== 'https:' || address.port || address.username || address.password) throw error();
  if (address.hostname !== 'fcm.googleapis.com' &&
      !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/.test(address.hostname)) throw error();
  return address.href;
}

function keyBytes(value: unknown, length: number): Buffer {
  if (typeof value !== 'string' || value.length !== Math.ceil(length * 4 / 3) || !/^[\w-]+$/.test(value)) throw new ApiError(400, '알림 구독 키가 올바르지 않습니다.');
  const bytes = Buffer.from(value, 'base64url');
  if (bytes.toString('base64url') !== value) throw new ApiError(400, '알림 구독 키가 올바르지 않습니다.');
  return bytes;
}

function checkedSubscription(value: unknown): Subscription {
  const data = object(value, '알림 구독'), keys = object(data.keys, '알림 구독 키');
  const endpoint = checkedEndpoint(data.endpoint), p256dh = keyBytes(keys.p256dh, 65), auth = keyBytes(keys.auth, 16);
  try {
    if (p256dh[0] !== 4) throw new Error();
    ECDH.convertKey(p256dh, curve);
  } catch { throw new ApiError(400, '알림 구독 공개키가 올바르지 않습니다.'); }
  return { endpoint, keys: { p256dh: p256dh.toString('base64url'), auth: auth.toString('base64url') } };
}

/** The RFC 8291 body is a single final aes128gcm record. */
export function encryptPush(payload: Buffer, receiver: Buffer, auth: Buffer, sender = createECDH(curve), salt = randomBytes(16)): Buffer {
  if (payload.length > payloadLimit) throw new RangeError('Web Push payload is too large');
  let publicKey: Buffer;
  try { publicKey = sender.getPublicKey(); } catch { publicKey = sender.generateKeys(); }
  const shared = sender.computeSecret(receiver);
  const info = Buffer.concat([Buffer.from('WebPush: info\0'), receiver, publicKey]);
  const ikm = Buffer.from(hkdfSync('sha256', shared, auth, info, 32));
  const key = Buffer.from(hkdfSync('sha256', ikm, salt, 'Content-Encoding: aes128gcm\0', 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, 'Content-Encoding: nonce\0', 12));
  const cipher = createCipheriv('aes-128-gcm', key, nonce);
  const header = Buffer.alloc(headerSize);
  salt.copy(header);
  header.writeUInt32BE(recordSize, 16);
  header[20] = publicKey.length;
  publicKey.copy(header, 21);
  return Buffer.concat([header, cipher.update(payload), cipher.update(Buffer.of(2)), cipher.final(), cipher.getAuthTag()]);
}

const line = (value: string) => value.replace(/[\s\p{Cc}]+/gu, ' ').trim();
const shorten = (value: string, length: number) => Array.from(value.slice(0, length * 2)).slice(0, length).join('');
function legacyBody(message: Message): AutomationMessage | undefined {
  if (!/^\/\?automation=[a-z0-9_-]+$/i.test(message.url)) return;
  const match = /^(확인을 기다립니다|문제가 생겼습니다|끝났습니다)(?: · (.*))?$/s.exec(message.body);
  if (!match) return;
  const [, source, note] = match, title = { source };
  if (!note) return title;
  const state = source === '확인을 기다립니다' ? 'waiting' : 'failed';
  return { source: '{0} · {1}', values: [title, legacyAutomationNote(note, state) ?? note] };
}

function pack(message: Message, locale: AppLocale): Buffer {
  const title = shorten(line(message.title), 180) || 'Anthill';
  const url = /^\/(?!\/)[^\\\s\p{Cc}]*$/u.test(message.url) && Buffer.byteLength(message.url) <= 1024 ? message.url : '/';
  const tag = shorten(line(message.tag), 128);
  const text = message.bodyText ?? legacyBody(message);
  const body = text ? automationMessageText(text, (source, ...values) => tr(locale, source, ...values)) : message.body;
  const chars = Array.from(line(body).slice(0, payloadLimit * 2));
  const encode = (length: number) => Buffer.from(JSON.stringify({ title, body: chars.slice(0, length).join(''), url, tag,
    ...(text && { lang: localeTag(locale) }) }));
  let low = 0, high = chars.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (encode(middle).length <= payloadLimit) low = middle;
    else high = middle - 1;
  }
  return encode(low);
}

export class Push {
  private readonly db: DatabaseSync;
  private readonly fetch: typeof fetch;
  private readonly now: () => number;
  private readonly subject: string;
  private readonly key?: KeyObject;
  private readonly publicKey: string = '';
  private readonly stopping = new AbortController();
  private readonly pending = new Set<Promise<unknown>>();
  /** What is under way, by device and tag. One at a time, so an older one never comes in after a newer one. */
  private readonly flying = new Map<string, { id: string; device: string; tag: string; stop: AbortController; done: Promise<void> }>();
  /** Did not get through. It waits for the next round, whatever else is told meanwhile. */
  private readonly late = new Set<string>();
  private timer?: NodeJS.Timeout;

  constructor(options: PushOptions) {
    this.db = options.db;
    this.fetch = options.fetch ?? globalThis.fetch;
    this.now = options.now ?? Date.now;
    // Whom a push service may write to about this program. Apple refuses an address on localhost.
    this.subject = options.subject ?? 'https://github.com/project820/anthill';
    this.db.exec(`CREATE TABLE IF NOT EXISTS push_devices (id TEXT PRIMARY KEY, endpoint TEXT NOT NULL UNIQUE, json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS push_waiting (id TEXT PRIMARY KEY, device_id TEXT NOT NULL REFERENCES push_devices(id) ON DELETE CASCADE,
        tag TEXT NOT NULL, at INTEGER NOT NULL, json TEXT NOT NULL, UNIQUE(device_id, tag))`);
    try {
      const subject = URL.parse(this.subject);
      if (!subject || !['mailto:', 'https:'].includes(subject.protocol)) throw new Error('알림 연락처는 mailto 또는 HTTPS 주소여야 합니다.');
      const key = loadKey(options.keyFile);
      const jwk = createPublicKey(key).export({ format: 'jwk' });
      this.publicKey = Buffer.concat([Buffer.of(4), Buffer.from(jwk.x!, 'base64url'), Buffer.from(jwk.y!, 'base64url')]).toString('base64url');
      this.key = key;
    } catch (error) {
      console.warn('웹 푸시를 껐습니다. 알림 키 또는 연락처를 확인해 주세요.', error instanceof Error ? error.message : String(error));
    }
  }

  private registrations(id?: string): Registered[] {
    const rows = id === undefined ? this.db.prepare('SELECT json FROM push_devices ORDER BY rowid').all() :
      this.db.prepare('SELECT json FROM push_devices WHERE id=?').all(id);
    return rows.map(row => JSON.parse(String(row.json)) as Registered);
  }

  state() {
    return { key: this.publicKey, devices: this.registrations().map(row => row.device) };
  }

  add(body: Record<string, unknown>): { device: PushDevice } {
    if (!this.key) throw new ApiError(503, disabled);
    const subscription = checkedSubscription(body.subscription);
    const name = typeof body.name === 'string' ? shorten(line(body.name), 80) : '';
    if (!name) throw new ApiError(400, '기기 이름을 적어 주세요.');
    const row = this.db.prepare('SELECT json FROM push_devices WHERE endpoint=?').get(subscription.endpoint);
    const previous = row && JSON.parse(String(row.json)) as Registered;
    const locale = body.locale === undefined ? previous?.device.locale ?? 'ko' : body.locale;
    if (!isAppLocale(locale)) throw new ApiError(400, '지원하는 알림 언어를 골라 주세요.');
    const same = previous && JSON.stringify(previous.subscription) === JSON.stringify(subscription);
    if (body.expected_id !== undefined) {
      if (!same || body.expected_id !== previous.device.id) throw new ApiError(409, '이 기기의 알림 등록이 바뀌었습니다. 알림 설정을 확인해 주세요.');
      const device = { ...previous.device, locale };
      this.db.prepare('UPDATE push_devices SET json=? WHERE id=?').run(JSON.stringify({ ...previous, device }), device.id);
      return { device };
    }
    const device: PushDevice = { id: previous?.device.id ?? randomUUID(), name, added_at: previous?.device.added_at ?? new Date(this.now()).toISOString(), locale };
    const stored: Registered = { device, subscription, registration: same ? previous.registration : randomUUID() };
    this.db.prepare('INSERT INTO push_devices VALUES (?,?,?) ON CONFLICT(endpoint) DO UPDATE SET json=excluded.json').run(device.id, subscription.endpoint, JSON.stringify(stored));
    return { device };
  }

  remove(id: string): void {
    this.db.prepare('DELETE FROM push_devices WHERE id=?').run(id);
    this.halt((one) => one.device === id);
  }

  private halt(which: (one: { device: string; tag: string }) => boolean) { for (const one of this.flying.values()) if (which(one)) one.stop.abort(); }

  test(id?: string): Promise<{ sent: number }> {
    if (!this.key) return Promise.reject(new ApiError(503, disabled));
    return this.deliver({ title: 'Anthill', body: '시험 알림입니다.', bodyText: { source: '시험 알림입니다.' }, url: '/', tag: 'anthill-test' }, id);
  }

  /** Kept for each device until it is there, so that neither a restart nor a Mac without a network loses it. The newest of a tag takes the place of the one before. */
  tell(message: Message): void {
    if (!this.key) return;
    const keep = this.db.prepare('INSERT INTO push_waiting VALUES (?,?,?,?,?) ON CONFLICT(device_id, tag) DO UPDATE SET id=excluded.id, at=excluded.at, json=excluded.json');
    for (const { device } of this.registrations()) keep.run(randomUUID(), device.id, message.tag, this.now(), JSON.stringify(message));
    this.halt((one) => one.tag === message.tag);
    // Sent only once whatever is being written down with it has been.
    queueMicrotask(() => void this.resume(true));
  }

  quiet(tag: string): void {
    this.db.prepare('DELETE FROM push_waiting WHERE tag=?').run(tag);
    this.halt((one) => one.tag === tag);
  }

  /** Sends what waits. What did not get through is tried again later. */
  async resume(fresh = false): Promise<void> {
    if (!fresh) { clearTimeout(this.timer); this.timer = undefined; }
    if (!this.key || this.stopping.signal.aborted) return;
    const rows = this.db.prepare('SELECT * FROM push_waiting ORDER BY at').all(), ids = new Set(rows.map(row => String(row.id)));
    for (const id of this.late) if (!ids.has(id)) this.late.delete(id);
    await this.track(Promise.all(rows.map(async row => {
      const id = String(row.id), device = String(row.device_id), tag = String(row.tag), lane = JSON.stringify([device, tag]);
      const over = () => this.db.prepare('DELETE FROM push_waiting WHERE id=?').run(id), wanted = () => !!this.db.prepare('SELECT 1 FROM push_waiting WHERE id=?').get(id);
      if (fresh && this.late.has(id)) return;
      if (Math.abs(this.now() - Number(row.at)) > MOST_AGE) return over();
      if (this.flying.get(lane)?.id !== id) await this.flying.get(lane)?.done;
      if (this.flying.has(lane) || this.stopping.signal.aborted || !wanted()) return;
      const stop = new AbortController(), message = JSON.parse(String(row.json)) as Message, to = this.registrations(device)[0];
      const done = (async () => {
        this.late.delete(id);
        const left = () => Math.min(MOST_AGE, MOST_AGE - (this.now() - Number(row.at)));
        if (await this.deliverOne(to, message, { wanted, stop: stop.signal, left }) !== 'later') over(); else if (wanted()) this.late.add(id);
      })().finally(() => this.flying.delete(lane));
      this.flying.set(lane, { id, device, tag, stop, done });
      await done;
    })));
    if (this.stopping.signal.aborted || this.timer || !this.db.prepare('SELECT 1 FROM push_waiting').get()) return;
    this.timer = setTimeout(() => void this.resume(), AGAIN_MS);
    this.timer.unref();
  }

  private track<T>(work: Promise<T>): Promise<T> {
    const done = work.finally(() => this.pending.delete(done));
    this.pending.add(done);
    return done;
  }

  private deliver(message: Message, id?: string): Promise<{ sent: number }> {
    if (!this.key || this.stopping.signal.aborted) return Promise.resolve({ sent: 0 });
    return this.track(Promise.all(this.registrations(id).map(row => this.deliverOne(row, message)))
      .then(results => ({ sent: results.filter(one => one === 'sent').length })));
  }

  private authorization(endpoint: string): string {
    const header = Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })).toString('base64url');
    const claims = Buffer.from(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(this.now() / 1000) + 12 * 60 * 60, sub: this.subject })).toString('base64url');
    const unsigned = header + '.' + claims;
    const signature = sign('sha256', Buffer.from(unsigned), { key: this.key!, dsaEncoding: 'ieee-p1363' }).toString('base64url');
    return 'vapid t=' + unsigned + '.' + signature + ', k=' + this.publicKey;
  }

  private current(row: Registered) {
    const current = this.registrations(row.device.id)[0];
    return current?.registration === row.registration ? current : undefined;
  }

  /** later: it may get through another time. over: it never will, or nobody waits for it. */
  private async deliverOne(row: Registered, message: Message, { wanted = () => true, stop, left = () => MOST_AGE }: { wanted?: () => boolean; stop?: AbortSignal; left?: () => number } = {}): Promise<'sent' | 'later' | 'over'> {
    const { endpoint, keys } = row.subscription;
    const stopped = stop ? AbortSignal.any([this.stopping.signal, stop]) : this.stopping.signal, topic = createHash('sha256').update(message.tag).digest('base64url').slice(0, 32);
    let later = false, problem = '알림 서버에 연결할 수 없습니다. 잠시 뒤 다시 시험해 주세요.';
    try {
      const address = checkedEndpoint(endpoint);
      let prepared: { locale: AppLocale; body: Uint8Array<ArrayBuffer> } | undefined;
      const headers = {
        Authorization: this.authorization(address), 'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream', Urgency: 'high', Topic: topic,
      };
      for (let attempt = 0; attempt < 3; attempt++) {
        if (stopped.aborted) return 'later';
        if (!wanted() || left() <= 0) return 'over';
        // Turned on anew meanwhile, it goes to the new address the next time.
        const registration = this.current(row);
        if (!registration) return 'later';
        const locale = registration.device.locale ?? 'ko';
        if (!prepared || prepared.locale !== locale) {
          const payload = pack(message, locale);
          const encrypted = encryptPush(payload, Buffer.from(keys.p256dh, 'base64url'), Buffer.from(keys.auth, 'base64url'));
          prepared = { locale, body: new Uint8Array(encrypted) };
        }
        try {
          const signal = AbortSignal.any([stopped, AbortSignal.timeout(3000)]);
          const response = await this.fetch(address, { method: 'POST', headers: { ...headers, TTL: String(Math.ceil(left() / 1000)) }, body: prepared.body, redirect: 'error', signal });
          void response.body?.cancel().catch(() => {});
          if (response.ok) {
            const current = this.current(row);
            if (current?.device.problem) {
              delete current.device.problem;
              this.db.prepare('UPDATE push_devices SET json=? WHERE id=?').run(JSON.stringify(current), current.device.id);
            }
            return 'sent';
          }
          if (response.status === 404 || response.status === 410) {
            if (!this.current(row)) return 'later';
            this.remove(row.device.id);
            return 'over';
          }
          later = response.status === 429 || response.status >= 500;
          problem = response.status === 401 || response.status === 403
            ? '알림 서버가 구독을 거절했습니다. 이 기기에서 알림을 다시 켜 주세요.'
            : '알림 서버가 받지 못했습니다. 잠시 뒤 다시 시험해 주세요.';
        } catch {
          later = true;
          problem = '알림 서버에 연결할 수 없습니다. 잠시 뒤 다시 시험해 주세요.';
        }
        if (attempt < 2) await pause(150 * (attempt + 1), undefined, { signal: stopped });
      }
    } catch {
      later = stopped.aborted;
      problem = '알림 구독을 읽을 수 없습니다. 이 기기에서 알림을 다시 켜 주세요.';
    }
    if (!stopped.aborted) {
      const current = this.current(row);
      if (current) {
        current.device.problem = problem;
        this.db.prepare('UPDATE push_devices SET json=? WHERE id=?').run(JSON.stringify(current), current.device.id);
      }
    }
    return later || !this.current(row) ? 'later' : 'over';
  }

  async close(): Promise<void> {
    this.stopping.abort();
    clearTimeout(this.timer);
    await Promise.all(this.pending);
  }
}
