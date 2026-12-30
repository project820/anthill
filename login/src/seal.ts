/** What a sealed text is for. One made for one use does not open for another. */
export type Purpose = 'state' | 'ticket' | 'cookie';
type Bytes = Uint8Array<ArrayBuffer>;

const LONGEST = 4096, IV = 12;
const text = new TextEncoder();

export const encode = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
/** Only the one way of writing the bytes is taken. */
export function decode(value: string): Bytes | undefined {
  if (!/^[\w-]+$/.test(value)) return;
  try {
    const bytes = Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), (letter) => letter.charCodeAt(0));
    return encode(bytes) === value ? bytes : undefined;
  } catch { return undefined; }
}
export const random = () => encode(crypto.getRandomValues(new Uint8Array(32)));
export const sha256 = async (value: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', text.encode(value)));

/** Keeps what this server must remember with the browser instead, where nobody can read or change it. */
export class Seal {
  private readonly key: Promise<CryptoKey>;
  private readonly now: () => number;

  constructor(key: Bytes, now: () => number) {
    this.key = crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt', 'decrypt']);
    this.now = now;
  }
  private how(purpose: Purpose, iv: Bytes) { return { name: 'AES-GCM', iv, additionalData: text.encode('anthill-login/1/' + purpose) }; }

  async close(purpose: Purpose, value: object, forMs: number): Promise<string> {
    const iv = crypto.getRandomValues(new Uint8Array(IV));
    const closed = await crypto.subtle.encrypt(this.how(purpose, iv), await this.key, text.encode(JSON.stringify({ value, until: this.now() + forMs })));
    return encode(new Uint8Array([...iv, ...new Uint8Array(closed)]));
  }

  async open<T>(purpose: Purpose, sealed: string | null | undefined): Promise<T | undefined> {
    const bytes = sealed && sealed.length <= LONGEST ? decode(sealed) : undefined;
    if (!bytes || bytes.length <= IV) return;
    try {
      const opened = await crypto.subtle.decrypt(this.how(purpose, bytes.slice(0, IV)), await this.key, bytes.slice(IV));
      const { value, until } = JSON.parse(new TextDecoder().decode(opened)) as { value: T; until: number };
      return this.now() < until ? value : undefined;
    } catch { return undefined; }
  }
}
