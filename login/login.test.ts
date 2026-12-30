import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answer, isOrigin } from './src/login.ts';
import { encode, random, Seal, sha256, type Purpose } from './src/seal.ts';

const ORIGIN = 'https://login.example', HOME = 'https://mac.tail1234.ts.net:8443', START = 1_800_000_000_000;
const KEY = crypto.getRandomValues(new Uint8Array(32));
const ENV = { GOOGLE_CLIENT_ID: '1-a.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'GOCSPX-hidden', LOGIN_SEAL_KEY: encode(KEY), LOGIN_ORIGIN: ORIGIN, LOGIN_CONTACT: 'help@example.com' };
const PERSON = { name: '김하나', email: 'hana@example.com', picture: 'https://lh3.example/hana.png' };

/** One login server, a Google that is not Google, and a browser with one cookie. */
function world(env: Record<string, string | undefined> = ENV) {
  const logs: string[] = [], asked: URLSearchParams[] = [];
  const it = {
    logs, asked, clock: START, cookie: '', nonce: '', claims: {} as Record<string, unknown>, reply: undefined as (() => Response) | undefined,
    async send(path: string, { cookie, headers = {}, ...init }: RequestInit & { cookie?: string; headers?: Record<string, string> } = {}): Promise<Response> {
      const response = await answer(new Request(ORIGIN + path, { ...init, headers: { ...headers, cookie: cookie ?? it.cookie } }), { env, now: () => it.clock, log: (line) => logs.push(line),
        fetch: async (url, init) => {
          assert.equal(String(url), 'https://oauth2.googleapis.com/token');
          asked.push(init!.body as URLSearchParams);
          if (it.reply) return it.reply();
          const claims = { iss: 'https://accounts.google.com', aud: ENV.GOOGLE_CLIENT_ID, exp: it.clock / 1000 + 3600, nonce: it.nonce, email_verified: true, ...PERSON, ...it.claims };
          return Response.json({ access_token: 'ya29.hidden', id_token: 'e30.' + encode(new TextEncoder().encode(JSON.stringify(claims))) + '.c2ln' });
        } });
      const set = response.headers.get('set-cookie');
      if (set) it.cookie = set.split(';')[0];
      return response;
    },
    get: (params: Record<string, string>) => it.send('/google?' + new URLSearchParams(params)),
    press: (params: Record<string, string>, headers: Record<string, string> = { origin: 'null', 'sec-fetch-site': 'same-origin' }) =>
      it.send('/google', { method: 'POST', headers, body: new URLSearchParams(params) }),
    /** Goes up to the point where Google sends the browser back. */
    async begin(back = HOME) {
      const verifier = random(), ask = { return: back, state: random(), challenge: encode(await sha256(verifier)) };
      const google = new URL((await it.press(ask)).headers.get('location')!);
      it.nonce = google.searchParams.get('nonce')!;
      return { ask, verifier, google, state: google.searchParams.get('state')! };
    },
    back: (state: string, more: Record<string, string> = { code: '4/hidden-code' }, cookie?: string) => it.send('/google/callback?' + new URLSearchParams({ ...more, state }), { cookie }),
    async ticket() {
      const begun = await it.begin(), url = new URL((await it.back(begun.state)).headers.get('location')!);
      return { ...begun, url, code: url.searchParams.get('code')! };
    },
    trade: (body: unknown) => it.send('/token', { method: 'POST', cookie: '', headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) }),
  };
  return it;
}
const ask = (back = HOME) => ({ return: back, state: random(), challenge: random() });
const seal = (now = START) => new Seal(KEY, () => now);

test('a new address is confirmed once and goes straight to Google after that', async () => {
  const w = world(), wanted = ask(), first = await w.get(wanted), html = await first.text();
  assert.equal(first.status, 200);
  assert.match(html, /<h1 class="host">mac\.tail1234\.ts\.net:8443<\/h1>/);
  assert.match(html, /Google로 계속하기<\/button>/);
  assert.equal(first.headers.get('set-cookie'), null);

  const pressed = await w.press(wanted), google = new URL(pressed.headers.get('location')!);
  assert.equal(pressed.status, 303);
  assert.equal(google.origin + google.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  const { state, nonce, code_challenge, ...rest } = Object.fromEntries(google.searchParams);
  assert.deepEqual(rest, { client_id: ENV.GOOGLE_CLIENT_ID, redirect_uri: ORIGIN + '/google/callback', response_type: 'code', scope: 'openid email profile', code_challenge_method: 'S256', prompt: 'select_account' });
  assert.match(nonce, /^[\w-]{43}$/);
  assert.match(code_challenge, /^[\w-]{43}$/);
  assert.notEqual(state, wanted.state);

  const again = await w.get(ask());
  assert.equal(again.status, 303);
  assert.match(again.headers.get('location')!, /^https:\/\/accounts\.google\.com\//);
  assert.equal((await w.get(ask('https://mac.tail1234.ts.net'))).status, 200, 'another port is another address');
  await w.press(ask('http://localhost:4848'));
  assert.equal((await w.get(ask())).status, 303, 'the first address is still known');
});

test('the cookie stays small, however many addresses are confirmed', async () => {
  const w = world(), long = (n: number) => `https://${n}.${'a'.repeat(60)}.${'b'.repeat(60)}.example`;
  for (let n = 0; n < 40; n++) await w.press(ask(long(n)));
  assert.ok(w.cookie.length < 4000);
  assert.equal((await w.get(ask(long(39)))).status, 303);
  assert.equal((await w.get(ask(long(0)))).status, 200);
});

test('a press from anywhere else is refused', async () => {
  const w = world(), elsewhere: Record<string, string>[] = [{ origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }, { origin: 'null', 'sec-fetch-site': 'cross-site' }, { origin: 'https://other.login.example', 'sec-fetch-site': 'same-site' },
    { origin: 'https://evil.example' }, { origin: 'https://evil.example', 'sec-fetch-site': 'same-origin' }, { origin: 'null' }, {}];
  for (const headers of elsewhere) {
    const response = await w.press(ask(), headers);
    assert.equal(response.status, 403, JSON.stringify(headers));
    assert.equal(response.headers.get('set-cookie'), null);
  }
  assert.equal((await w.press(ask(), { origin: ORIGIN })).status, 303, 'a browser that sends no Sec-Fetch-Site');
});

test('only an exact origin may be gone back to', async () => {
  const w = world();
  for (const back of ['https://a.example', 'https://a.example:8443', 'http://localhost:4848', 'http://127.0.0.1:4848', 'http://[::1]:4848']) assert.ok(isOrigin(back), back);
  for (const back of ['', 'http://a.example', 'http://localhost.a.example', 'http://127.0.0.2:1', 'https://me@a.example', 'https://me:pw@a.example', 'https://a.example/', 'https://a.example/x', 'https://a.example?x', 'https://a.example#x',
    'https://A.example', 'https://a.example:443', ' https://a.example', 'https://a.example\\@b.example', 'javascript:alert(1)', 'data:text/html,x', 'null', '//a.example', 'https://한글.example', 'https://' + 'a.'.repeat(200) + 'example']) {
    assert.equal(isOrigin(back), false, back);
    assert.equal((await w.get(ask(back))).status, 400, back);
    const pressed = await w.press(ask(back));
    assert.equal(pressed.status, 400, back);
    assert.equal(pressed.headers.get('location'), null);
  }
  for (const wrong of [{ state: 'short' }, { challenge: '"><script>' }, { state: '' }]) assert.equal((await w.get({ ...ask(), ...wrong })).status, 400);
  assert.equal((await w.press({ ...ask(), more: 'x'.repeat(9000) })).status, 400, 'too long');
});

test('signing in ends at the Anthill that asked, with who it is', async () => {
  const w = world(), { ask: { return: back, state }, verifier, url, google, code } = await w.ticket();
  assert.equal(url.origin + url.pathname, HOME + '/signin/google');
  assert.equal(url.searchParams.get('state'), state);
  assert.deepEqual([...url.searchParams.keys()].sort(), ['code', 'state']);
  assert.ok(!decodeURIComponent(String(url)).includes(PERSON.email));
  const sent = Object.fromEntries(w.asked[0]);
  assert.equal(sent.redirect_uri, ORIGIN + '/google/callback');
  assert.equal(encode(await sha256(sent.code_verifier)), google.searchParams.get('code_challenge'));
  const answered = await w.trade({ code, verifier, return: back });
  assert.equal(answered.status, 200);
  assert.deepEqual(await answered.json(), PERSON);
});

test('a state from another browser, an old one or a changed one is refused', async () => {
  const w = world(), other = world(), { state } = await w.begin();
  await other.begin();
  const middle = state.length >> 1, changed = state.slice(0, middle) + (state[middle] === 'A' ? 'B' : 'A') + state.slice(middle + 1);
  for (const [name, given, cookie] of [['another browser', state, other.cookie], ['no cookie', state, ''], ['changed', changed, w.cookie], ['cut', state.slice(0, -4), w.cookie], ['empty', '', w.cookie], ['long', 'A'.repeat(5000), w.cookie]] as const) {
    const response = await w.back(given, undefined, cookie);
    assert.equal(response.status, 400, name);
    assert.equal(response.headers.get('location'), null);
  }
  assert.equal((await w.back(state, { error: 'access_denied' }, other.cookie)).status, 400);
  w.clock += 10 * 60_000 - 1;
  assert.equal((await w.back(state)).status, 303);
  w.clock += 1;
  assert.equal((await w.back(state)).status, 400);
  assert.equal(w.asked.length, 1, 'Google is asked only for the one that was right');
});

test('two tabs of one browser do not get in each other\'s way', async () => {
  const w = world(), one = await w.begin(), firstNonce = w.nonce, two = await w.begin('http://localhost:4848');
  assert.match((await w.back(two.state)).headers.get('location')!, /^http:\/\/localhost:4848\/signin\/google\?/);
  w.nonce = firstNonce;
  assert.ok((await w.back(one.state)).headers.get('location')!.startsWith(HOME + '/signin/google?'));
});

test('a ticket is good for a minute, for one Anthill and for who asked', async () => {
  const w = world(), { code, verifier } = await w.ticket(), good = { code, verifier, return: HOME };
  for (const wrong of [{ return: 'https://evil.example' }, { return: HOME + '/' }, { return: undefined }, { verifier: random() }, { verifier: 'x' }, { verifier: undefined }, { code: 'x' }, { code: code.slice(0, -4) }, { code: 1 }]) {
    const response = await w.trade({ ...good, ...wrong });
    assert.equal(response.status, 400, JSON.stringify(wrong));
    assert.deepEqual(Object.keys(await response.json() as object), ['error']);
  }
  for (const body of ['', 'null', '[]', '{', JSON.stringify({ ...good, more: 'x'.repeat(9000) })]) assert.equal((await w.trade(body)).status, 400);
  w.clock += 59_999;
  assert.equal((await w.trade(good)).status, 200);
  w.clock += 1;
  assert.equal((await w.trade(good)).status, 400);
});

test('what was sealed for one use does not open for another', async () => {
  const w = world(), { state, code, ask: { return: back }, verifier } = await w.ticket(), cookie = w.cookie.split('=')[1];
  assert.equal((await w.trade({ code: state, verifier, return: back })).status, 400, 'state as ticket');
  assert.equal((await w.trade({ code: cookie, verifier, return: back })).status, 400, 'cookie as ticket');
  assert.equal((await w.back(code)).status, 400, 'ticket as state');
  assert.equal((await w.back(state, undefined, '__Host-anthill-login=' + state)).status, 400, 'state as cookie');
  // The same contents in the wrong envelope, so that only the envelope can be what refuses it.
  const ticket = { back, challenge: encode(await sha256(verifier)), person: PERSON };
  for (const [purpose, status] of [['ticket', 200], ['state', 400], ['cookie', 400]] as [Purpose, number][]) assert.equal((await w.trade({ code: await seal().close(purpose, ticket, 1000), verifier, return: back })).status, status, purpose);
  assert.equal((await w.trade({ code: await new Seal(crypto.getRandomValues(new Uint8Array(32)), () => START).close('ticket', ticket, 1000), verifier, return: back })).status, 400, 'another key');
});

test('an answer from Google that does not fit is refused', async () => {
  const wrong: Record<string, unknown>[] = [{ iss: 'https://evil.example' }, { aud: 'another' }, { aud: [ENV.GOOGLE_CLIENT_ID] }, { exp: START / 1000 }, { exp: undefined }, { exp: '9999999999' }, { nonce: 'another' }, { nonce: undefined }];
  for (const claims of wrong) {
    const w = world(), { state } = await w.begin();
    w.claims = claims;
    const response = await w.back(state);
    assert.equal(response.status, 502, JSON.stringify(claims));
    assert.equal(response.headers.get('location'), null);
    assert.ok((await response.text()).includes(`href="${HOME}"`), 'there is a way back');
  }
  for (const claims of [{ email_verified: false }, { email_verified: 'true' }, { email_verified: undefined }, { email: undefined }, { email: 'hana' }, { email: 'a'.repeat(300) + '@example.com' }]) {
    const w = world(), { state } = await w.begin();
    w.claims = claims;
    assert.equal((await w.back(state)).status, 403, JSON.stringify(claims));
  }
  for (const reply of [() => new Response('no', { status: 401 }), () => Response.json({}), () => Response.json({ id_token: 'a.b.c' }), () => { throw new TypeError('offline'); }]) {
    const w = world(), { state } = await w.begin();
    w.reply = reply;
    assert.equal((await w.back(state)).status, 502);
  }
  const w = world(), { state } = await w.begin();
  assert.equal((await w.back(state, {})).status, 502, 'no code');
  assert.equal(w.asked.length, 0);
});

test('a name or picture that is missing or odd does not get in the way', async () => {
  const w = world();
  w.claims = { name: ' \u202e\n ', picture: 'http://a.example/x.png', iss: 'accounts.google.com' };
  const { code, verifier } = await w.ticket();
  assert.deepEqual(await (await w.trade({ code, verifier, return: HOME })).json(), { name: PERSON.email, email: PERSON.email });
});

test('cancelling goes back to the Anthill', async () => {
  const w = world(), { state, ask: { state: theirs } } = await w.begin(), response = await w.back(state, { error: 'access_denied' });
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), `${HOME}/signin/google?error=access_denied&state=${theirs}`);
  assert.equal(w.asked.length, 0);
});

test('every answer carries the headers, and the cookie stays with this server', async () => {
  const w = world(), { state, code, verifier } = await w.ticket();
  const all = { home: await w.send('/'), privacy: await w.send('/privacy'), confirm: await w.get(ask('https://new.example')), pressed: await w.press(ask()), callback: await w.back(state), token: await w.trade({ code, verifier, return: HOME }),
    refused: await w.trade({}), wrong: await w.back('x'), missing: await w.send('/nowhere'), object: await w.send('/constructor'), method: await w.send('/token'), unset: await world({}).get(ask()) };
  for (const [name, { headers }] of Object.entries(all)) {
    const csp = headers.get('content-security-policy')!;
    assert.match(csp, /default-src 'none'/, name);
    assert.match(csp, /frame-ancestors 'none'/, name);
    assert.doesNotMatch(csp, /unsafe|\*/, name);
    assert.equal(headers.get('cache-control'), 'no-store', name);
    assert.equal(headers.get('referrer-policy'), 'no-referrer', name);
    assert.equal(headers.get('x-content-type-options'), 'nosniff', name);
    assert.equal(headers.get('access-control-allow-origin'), null, name);
  }
  assert.equal(all.missing.status, 404);
  assert.equal(all.object.status, 404);
  assert.equal(all.method.status, 405);
  assert.equal(all.method.headers.get('allow'), 'POST');
  assert.match(all.confirm.headers.get('content-security-policy')!, /form-action 'self' https:\/\/accounts\.google\.com;/);
  assert.match(all.pressed.headers.get('set-cookie')!, /^__Host-anthill-login=[\w-]+; Path=\/; Max-Age=31536000; Secure; HttpOnly; SameSite=Lax$/);
  // The one style is the one the header names, and nothing is loaded from elsewhere.
  for (const name of ['home', 'privacy', 'confirm', 'missing'] as const) {
    const html = await all[name].text(), style = html.match(/<style>([^]*)<\/style>/)![1];
    assert.ok(all[name].headers.get('content-security-policy')!.includes(`'sha256-${btoa(String.fromCharCode(...await sha256(style)))}'`), name);
    assert.doesNotMatch(html, /<script|<link rel="stylesheet|\sstyle=|(src|srcset)="(?!data:)/, name);
  }
});

test('neither the log nor an error says who it was or what the secrets are', async () => {
  const w = world(), said: string[] = [], hidden = [PERSON.name, PERSON.email, PERSON.picture, '4/hidden-code', 'ya29.hidden', ENV.GOOGLE_CLIENT_ID, ENV.GOOGLE_CLIENT_SECRET, ENV.LOGIN_SEAL_KEY];
  for (const [claims, reply] of [[{ aud: 'another' }], [{ nonce: 'x' }], [{ email_verified: false }], [{}, () => new Response('GOCSPX-hidden 4/hidden-code', { status: 400 })], [{}, () => { throw new Error('4/hidden-code ' + PERSON.email); }]] as [Record<string, unknown>, (() => Response)?][]) {
    const { state } = await w.begin();
    Object.assign(w, { claims, reply });
    const response = await w.back(state);
    said.push(await response.text(), JSON.stringify([...response.headers]));
    hidden.push(state);
  }
  Object.assign(w, { claims: {}, reply: undefined });
  const { code, verifier } = await w.ticket();
  said.push(await (await w.trade({ code, verifier: random(), return: HOME })).text());
  assert.deepEqual(w.logs, ['Google 로그인 실패: aud', 'Google 로그인 실패: nonce', 'Google 로그인 실패: status 400', 'Google 로그인 실패: Error']);
  for (const secret of [...hidden, code, verifier]) assert.ok(![...said, ...w.logs].some((one) => one.includes(secret)), secret);
});

test('without its settings it refuses to sign anyone in and does not say their values', async () => {
  const wrong: Record<string, string | undefined>[] = [{ GOOGLE_CLIENT_ID: undefined }, { GOOGLE_CLIENT_ID: 'GOCSPX-swapped' }, { GOOGLE_CLIENT_SECRET: '' }, { GOOGLE_CLIENT_SECRET: 'a b' }, { LOGIN_SEAL_KEY: 'c2hvcnQ' }, { LOGIN_SEAL_KEY: ENV.LOGIN_SEAL_KEY + '=' }, { LOGIN_SEAL_KEY: undefined },
    { LOGIN_ORIGIN: 'http://login.example' }, { LOGIN_ORIGIN: ORIGIN + '/' }, { LOGIN_ORIGIN: undefined }];
  for (const env of wrong) {
    const w = world({ ...ENV, ...env }), [name, value] = Object.entries(env)[0];
    for (const response of [await w.get(ask()), await w.press(ask()), await w.back('x'), await w.trade({})]) {
      assert.equal(response.status, 503, name);
      if (value) assert.ok(!(await response.text()).includes(value));
    }
    assert.deepEqual([...new Set(w.logs)], ['설정을 확인해 주세요: ' + name]);
    assert.equal((await w.send('/')).status, 200);
    assert.equal((await w.send('/privacy')).status, 200);
  }
});

test('the pages say what this is and what happens to the data', async () => {
  const w = world(), home = await (await w.send('/')).text(), privacy = await (await w.send('/privacy')).text();
  assert.match(home, /href="\/privacy"/);
  assert.ok(!privacy.includes('github.com/project820/anthill'));
  for (const said of ['이름, 이메일, 프로필 사진 주소', '저장하지 않습니다', '쿠키', 'Vercel', 'help@example.com', 'lang="en"']) assert.ok(privacy.includes(said), said);
  const head = await w.send('/', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
});

test('without a mail address the pages lead to the project, and nothing else gets into the link', async () => {
  for (const said of [undefined, '', 'help', 'a b@example.com', '"><script>@example.com x']) {
    const w = world({ ...ENV, LOGIN_CONTACT: said });
    for (const path of ['/', '/privacy']) {
      const html = await (await w.send(path)).text();
      assert.ok(html.includes('href="https://github.com/project820"'), path);
      assert.ok(!html.includes('mailto:') && !html.includes('<script'), path);
    }
  }
  const html = await (await world({ ...ENV, LOGIN_CONTACT: '"><i>@example.com' }).send('/privacy')).text();
  assert.ok(!html.includes('<i>'));
});

test('home, privacy and confirmation pages speak the selected browser language', async () => {
  const w = world(), confirmation = '/google?' + new URLSearchParams(ask());
  for (const [preference, lang, brand, privacy, year, button, get] of [
    ['ko-KR', 'ko', 'Anthill 로그인', '개인정보 안내', '1년 동안', 'Google로 계속하기', 'Anthill 받기'],
    ['en-GB', 'en', 'Anthill sign-in', 'Privacy', 'for one year', 'Continue with Google', 'Get Anthill'],
    ['ja-JP', 'ja', 'Anthill ログイン', 'プライバシーについて', '1年間', 'Google で続行', 'Anthill を入手'],
    ['zh-CN', 'zh-Hans', 'Anthill 登录', '隐私说明', '一年', '使用 Google 继续', '获取 Anthill'],
    ['zh-HK', 'zh-Hant', 'Anthill 登入', '隱私權說明', '一年', '使用 Google 繼續', '取得 Anthill'],
    ['es-MX', 'es', 'Inicio de sesión en Anthill', 'Aviso de privacidad', 'durante un año', 'Continuar con Google', 'Obtener Anthill'],
    ['fr-CA', 'fr', 'Connexion à Anthill', 'Avis de confidentialité', 'pendant un an', 'Continuer avec Google', 'Obtenir Anthill'],
  ]) {
    const headers = { 'accept-language': preference };
    for (const [path, fragments] of [
      ['/', [`<title>${brand}</title>`, `<a href="/privacy">${privacy}</a>`, `<a class="button" href="https://github.com/project820/anthill">${get}</a>`]],
      ['/privacy', [`<h1>${privacy}</h1>`, year, 'mailto:help@example.com', 'Vercel']],
      [confirmation, [`${button}</button>`, `<h1 class="host">${new URL(HOME).host}</h1>`, 'height="20" alt=""']],
    ] as const) {
      const response = await w.send(path, { headers });
      assert.equal(response.status, 200, path);
      const html = await response.text();
      assert.ok(html.includes(`<html lang="${lang}">`), `${preference} did not select ${lang}`);
      for (const fragment of fragments) assert.ok(html.includes(fragment), `${lang}: ${fragment}`);
    }
  }
});

test('a valid app language takes precedence over weighted browser preferences', async () => {
  const w = world(), confirmation = '/google?' + new URLSearchParams(ask());
  for (const [query, preference, lang] of [
    ['&lang=zh-Hant', 'ja-JP', 'zh-Hant'],
    ['&lang=es', undefined, 'es'],
    ['&lang=constructor', 'ja;q=0.2, de;q=1, fr-CA;q=0.9', 'fr'],
    ['', 'ko;q=0, es;q=0.5, ja;q=0.5', 'es'],
    ['', 'zh-Hant-CN', 'zh-Hant'],
    ['', 'zh-Hans-TW', 'zh-Hans'],
    ['', 'de-DE, *;q=0.5', 'en'],
    ['', '', 'en'],
    ['', undefined, 'ko'],
  ] as const) {
    const options = preference === undefined ? {} : { headers: { 'accept-language': preference } };
    const response = await w.send(confirmation + query, options);
    const html = await response.text();
    assert.ok(html.includes(`<html lang="${lang}">`), `query ${query}, browser ${preference}: expected ${lang}`);
  }
});

test('HTML errors use the request language without changing the token error response', async () => {
  const w = world(), headers = { 'accept-language': 'fr-FR' };
  const { state } = await w.begin();
  w.claims = { email_verified: false };
  for (const [response, status, title] of [
    [await w.send('/google', { headers }), 400, 'L’adresse de connexion est incorrecte.'],
    [await w.send('/google', { method: 'POST', headers }), 403, 'Seules les demandes envoyées depuis cette page sont acceptées.'],
    [await w.send('/google/callback?state=x', { headers }), 400, 'Impossible de poursuivre la connexion.'],
    [await w.send(`/google/callback?state=${state}`, { headers }), 502, 'Impossible de vérifier la connexion avec Google.'],
    [await w.send(`/google/callback?state=${state}&code=fake`, { headers }), 403, 'Un compte Google avec une adresse e-mail vérifiée est nécessaire.'],
    [await w.send('/unknown', { headers }), 404, 'Page introuvable.'],
    [await w.send('/', { method: 'POST', headers }), 405, 'Cette requête n’est pas acceptée.'],
    [await world({}).send('/google', { headers }), 503, 'La connexion n’est pas encore disponible.'],
  ] as const) {
    assert.equal(response.status, status);
    const html = await response.text();
    assert.match(html, /<html lang="fr">/);
    assert.ok(html.includes(`<h1>${title}</h1>`), title);
  }
  const token = await w.send('/token?lang=fr', { headers });
  assert.equal(token.status, 405);
  assert.deepEqual(await token.json(), { error: '받지 않는 요청입니다.' });
});

test('internal page links keep the explicit language instead of switching to the browser language', async () => {
  const w = world(), headers = { 'accept-language': 'ja-JP' };
  const home = await (await w.send('/?lang=fr', { headers })).text();
  const privacyPath = home.match(/href="(\/privacy[^\"]*)"/)?.[1];
  assert.ok(privacyPath);
  const privacy = await (await w.send(privacyPath, { headers })).text();
  assert.equal(privacy.match(/<html lang="([^"]+)"/)?.[1], 'fr');
  assert.match(privacy, /href="\/\?lang=fr"/);
  const missing = await (await w.send('/missing?lang=fr', { headers })).text();
  assert.match(missing, /href="\/\?lang=fr"/);
});

test('confirmation form errors retain its explicit language', async () => {
  const w = world(), headers = { 'accept-language': 'ja-JP', origin: ORIGIN };
  const html = await (await w.send('/google?' + new URLSearchParams({ ...ask(), lang: 'fr' }), { headers })).text();
  const action = html.match(/<form method="post" action="([^"]+)"/)?.[1];
  assert.ok(action);
  assert.deepEqual([...html.matchAll(/type="hidden" name="([^"]+)"/g)].map((match) => match[1]), ['return', 'state', 'challenge']);
  const malformed = await w.send(action, { method: 'POST', headers, body: new URLSearchParams({ ...ask(), state: 'short' }) });
  assert.equal(malformed.status, 400);
  assert.equal((await malformed.text()).match(/<html lang="([^"]+)"/)?.[1], 'fr');
  const refused = await w.send(action, { method: 'POST', headers: { 'accept-language': 'ja-JP' } });
  assert.equal(refused.status, 403);
  assert.equal((await refused.text()).match(/<html lang="([^"]+)"/)?.[1], 'fr');
});

test('the Google round trip retains the explicit language for local errors', async () => {
  const w = world(), headers = { 'accept-language': 'ja-JP', origin: ORIGIN }, wanted = ask();
  const path = '/google?' + new URLSearchParams({ ...wanted, lang: 'fr' });
  const html = await (await w.send(path, { headers })).text();
  const action = html.match(/<form method="post" action="([^"]+)"/)?.[1];
  assert.ok(action);
  const pressed = await w.send(action, { method: 'POST', headers, body: new URLSearchParams(wanted) });
  for (const redirected of [pressed, await w.send(path, { headers })]) {
    assert.equal(redirected.status, 303);
    const google = new URL(redirected.headers.get('location')!);
    assert.equal(google.origin, 'https://accounts.google.com');
    assert.equal(google.searchParams.get('redirect_uri'), ORIGIN + '/google/callback');
    assert.equal(google.searchParams.has('lang'), false);
    assert.equal(google.searchParams.has('hl'), false);
    const state = google.searchParams.get('state')!;
    const failed = await w.send('/google/callback?' + new URLSearchParams({ state }), { headers });
    assert.equal(failed.status, 502);
    const failure = await failed.text();
    assert.equal(failure.match(/<html lang="([^"]+)"/)?.[1], 'fr');
    assert.match(failure, /Impossible de vérifier la connexion avec Google\./);
    assert.ok(failure.includes(`href="${HOME}"`));
    const cancelled = await w.send('/google/callback?' + new URLSearchParams({ state, error: 'access_denied' }), { headers });
    assert.equal(cancelled.status, 303);
    assert.equal(cancelled.headers.get('location'), `${HOME}/signin/google?error=access_denied&state=${wanted.state}`);
  }
  assert.equal(w.asked.length, 0);
});
