import { askUrl, Refused, whoIs, type Person } from './google.ts';
import { isLoginLocale, loginText, selectBrowserLocale, type LoginLocale } from './locale.ts';
import { confirmPage, contactOf, homePage, loginPagePath, messagePage, pageHeaders, privacyPage } from './pages.ts';
import { decode, encode, random, Seal, sha256 } from './seal.ts';

const STATE_MS = 10 * 60_000, TICKET_MS = 60_000, COOKIE_S = 365 * 24 * 60 * 60;
const COOKIE = '__Host-anthill-login', MOST_BODY = 8192, MOST_KNOWN = 2000;
const TOKEN = /^[\w-]{43}$/;

export interface World { env: Record<string, string | undefined>; now: () => number; fetch: typeof fetch; log: (line: string) => void }
/** What an Anthill asks for: where to come back, its own state, and the hash of the verifier it keeps. */
interface Ask { back: string; state: string; challenge: string }
interface Begun extends Ask { browser: string; verifier: string; nonce: string; locale?: LoginLocale }
interface Ticket { back: string; challenge: string; person: Person }
/** The browser this is and the addresses that were confirmed on it, the latest first. */
interface Browser { id: string; known: string[] }
interface Setup { origin: string; seal: Seal; client: { id: string; secret: string; back: string } }
interface PageLanguage { locale: LoginLocale; explicit?: LoginLocale }

const page = async (status: number, html: string) => new Response(html, { status, headers: await pageHeaders(html) });
const say = (status: number, locale: LoginLocale, title: string, text = '', back?: { href: string; label: string }) => page(status, messagePage(locale, title, text, back));
const json = (status: number, value: object) => new Response(JSON.stringify(value), { status, headers: {
  'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; frame-ancestors 'none'" } });
const go = async (location: string, cookie?: string) => new Response(null, { status: 303, headers: { ...await pageHeaders(''), location, ...(cookie && { 'set-cookie': cookie }) } });

/** An address people may go back to: HTTPS, or this computer. It must be written exactly like an origin. */
export function isOrigin(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 300 || !URL.canParse(value)) return false;
  const { origin, protocol, hostname } = new URL(value);
  return origin === value && (protocol === 'https:' || protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(hostname));
}

function setup({ env, now, log }: World): Setup | undefined {
  const id = env.GOOGLE_CLIENT_ID ?? '', secret = env.GOOGLE_CLIENT_SECRET ?? '', origin = env.LOGIN_ORIGIN, key = decode(env.LOGIN_SEAL_KEY ?? '');
  const wrong = [!/^[\w.-]+\.apps\.googleusercontent\.com$/.test(id) && 'GOOGLE_CLIENT_ID', !/^[!-~]+$/.test(secret) && 'GOOGLE_CLIENT_SECRET',
    key?.length !== 32 && 'LOGIN_SEAL_KEY', !isOrigin(origin) && 'LOGIN_ORIGIN'].filter(Boolean);
  if (key && isOrigin(origin) && !wrong.length) return { origin, seal: new Seal(key, now), client: { id, secret, back: origin + '/google/callback' } };
  log('설정을 확인해 주세요: ' + wrong.join(', '));
}

function askOf(from: URLSearchParams): Ask | undefined {
  const back = from.get('return'), state = from.get('state') ?? '', challenge = from.get('challenge') ?? '';
  if (isOrigin(back) && TOKEN.test(state) && TOKEN.test(challenge)) return { back, state, challenge };
}

/** Reads a short body and gives up on a long one. */
async function read(request: Request): Promise<string> {
  let text = '', size = 0;
  const words = new TextDecoder();
  if (request.body) for await (const part of request.body as unknown as AsyncIterable<Uint8Array>) {
    if ((size += part.length) > MOST_BODY) return '';
    text += words.decode(part, { stream: true });
  }
  return text;
}

/** Pages ask for no referrer, which makes browsers send "Origin: null". Sec-Fetch-Site still tells where a press came from. */
function fromHere({ headers }: Request, origin: string): boolean {
  const site = headers.get('sec-fetch-site'), from = headers.get('origin');
  return from === origin ? !site || site === 'same-origin' : site === 'same-origin' && (!from || from === 'null');
}

const browserOf = ({ headers }: Request, seal: Seal) =>
  seal.open<Browser>('cookie', headers.get('cookie')?.split(';').map((one) => one.trim()).find((one) => one.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1));

async function start({ client, seal }: Setup, ask: Ask, browser: string, explicit?: LoginLocale, cookie?: string): Promise<Response> {
  const verifier = random(), nonce = random();
  const state = await seal.close('state', { ...ask, browser, verifier, nonce, locale: explicit } satisfies Begun, STATE_MS);
  return go(await askUrl(client, state, verifier, nonce), cookie);
}

async function ask(request: Request, url: URL, set: Setup, { locale, explicit }: PageLanguage): Promise<Response> {
  const { errors } = loginText[locale];
  if (request.method === 'POST' && !fromHere(request, set.origin)) return say(403, locale, errors.wrongPage, errors.retryFromAnthill);
  const wanted = askOf(request.method === 'POST' ? new URLSearchParams(await read(request)) : url.searchParams);
  if (!wanted) return say(400, locale, errors.badAddress, errors.retryFromAnthill);
  const browser = await browserOf(request, set.seal);
  if (request.method !== 'POST') return browser?.known.includes(wanted.back) ? start(set, wanted, browser.id, explicit) : page(200, confirmPage(locale, wanted, explicit));
  const id = browser?.id ?? random(), known = [wanted.back, ...(browser?.known ?? []).filter((one) => one !== wanted.back)];
  // A cookie has room for 4 KB.
  while (known.join().length > MOST_KNOWN) known.pop();
  const cookie = await set.seal.close('cookie', { id, known } satisfies Browser, COOKIE_S * 1000);
  return start(set, wanted, id, explicit, `${COOKIE}=${cookie}; Path=/; Max-Age=${COOKIE_S}; Secure; HttpOnly; SameSite=Lax`);
}

async function callback(request: Request, { searchParams }: URL, { client, seal }: Setup, { now, fetch, log }: World, { locale, explicit }: PageLanguage): Promise<Response> {
  const begun = await seal.open<Begun>('state', searchParams.get('state'));
  if (!begun || (await browserOf(request, seal))?.id !== begun.browser) {
    const { errors } = loginText[locale];
    return say(400, locale, errors.expired, errors.expiredDetail);
  }
  const callbackLocale = explicit ?? (isLoginLocale(begun.locale) ? begun.locale : locale);
  const { errors, returnToAnthill } = loginText[callbackLocale];
  const home = { href: begun.back, label: returnToAnthill };
  const back = (answer: Record<string, string>) => go(begun.back + '/signin/google?' + new URLSearchParams({ ...answer, state: begun.state }));
  if (searchParams.get('error') === 'access_denied') return back({ error: 'access_denied' });
  let person: Person | undefined;
  try {
    const code = searchParams.get('code');
    if (!code) throw new Refused('code');
    person = await whoIs(client, code, begun.verifier, begun.nonce, now(), fetch);
  } catch (error) {
    log('Google 로그인 실패: ' + (error instanceof Refused ? error.message : (error as Error).name));
    return say(502, callbackLocale, errors.googleFailed, errors.retryLater, home);
  }
  if (!person) return say(403, callbackLocale, errors.unverifiedEmail, errors.tryAnotherAccount, home);
  return back({ code: await seal.close('ticket', { back: begun.back, challenge: begun.challenge, person } satisfies Ticket, TICKET_MS) });
}

async function trade(request: Request, { seal }: Setup): Promise<Response> {
  const refuse = () => json(400, { error: '로그인 시간이 지났거나 요청이 올바르지 않습니다. 다시 로그인해 주세요.' });
  let sent: Record<string, unknown> | null;
  try { sent = JSON.parse(await read(request)); } catch { return refuse(); }
  const { code, verifier, return: back } = sent ?? {};
  if (typeof code !== 'string' || typeof verifier !== 'string' || !TOKEN.test(verifier)) return refuse();
  const ticket = await seal.open<Ticket>('ticket', code);
  return ticket && ticket.back === back && ticket.challenge === encode(await sha256(verifier)) ? json(200, ticket.person) : refuse();
}

const METHODS: Record<string, string> = { '/': 'GET, HEAD', '/privacy': 'GET, HEAD', '/google': 'GET, POST', '/google/callback': 'GET', '/token': 'POST' };

async function route(request: Request, url: URL, world: World, language: PageLanguage): Promise<Response> {
  const { locale, explicit } = language;
  const { errors, homeLink } = loginText[locale];
  const path = url.pathname, allowed = Object.hasOwn(METHODS, path) ? METHODS[path] : undefined;
  if (!allowed) return say(404, locale, errors.notFound, '', { href: loginPagePath('/', explicit), label: homeLink });
  if (!allowed.split(', ').includes(request.method)) {
    const response = await (path === '/token' ? json(405, { error: '받지 않는 요청입니다.' }) : say(405, locale, errors.method));
    response.headers.set('allow', allowed);
    return response;
  }
  // These two say what this is, also before it is set up.
  if (path === '/') return page(200, homePage(locale, contactOf(world.env.LOGIN_CONTACT), explicit));
  if (path === '/privacy') return page(200, privacyPage(locale, contactOf(world.env.LOGIN_CONTACT), explicit));
  const set = setup(world);
  if (!set) return path === '/token' ? json(503, { error: '로그인이 아직 준비되지 않았습니다.' }) : say(503, locale, errors.unavailable);
  return path === '/google' ? ask(request, url, set, language) : path === '/token' ? trade(request, set) : callback(request, url, set, world, language);
}

/** The whole login. It stores nothing, and the log says what went wrong without saying with whose data. */
export async function answer(request: Request, world: World): Promise<Response> {
  let locale: LoginLocale = 'ko';
  try {
    const url = new URL(request.url);
    const requested = url.searchParams.get('lang');
    const explicit = isLoginLocale(requested) ? requested : undefined;
    locale = explicit ?? selectBrowserLocale(request.headers.get('accept-language'));
    const response = await route(request, url, world, { locale, explicit });
    return request.method === 'HEAD' ? new Response(null, response) : response;
  } catch (error) {
    world.log('로그인 오류: ' + (error as Error).name);
    const { errors } = loginText[locale];
    return say(500, locale, errors.unexpected, errors.retryLater);
  }
}
