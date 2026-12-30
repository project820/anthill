import assert from 'node:assert/strict';
import { createECDH, createPublicKey, verify } from 'node:crypto';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { localeTag } from '@aflow/core';
import { ApiError } from './errors.ts';
import { decrypt, receiver } from './push.fixture.ts';
import { encryptPush, Push } from './push.ts';

const base64 = (value: string) => Buffer.from(value.replace(/\s/g, ''), 'base64url');
const now = () => Date.parse('2026-12-26T02:00:00Z');
const subject = 'mailto:push@example.test';

function fixture(t: TestContext, fetch: typeof globalThis.fetch) {
  const folder = mkdtempSync(join(tmpdir(), 'anthill-push-'));
  const keyFile = join(folder, 'vapid.pem'), db = new DatabaseSync(':memory:');
  const push = new Push({ db, keyFile, now, subject, fetch });
  t.after(async () => {
    await push.close();
    db.close();
    rmSync(folder, { recursive: true, force: true });
  });
  return { db, keyFile, push, waiting: () => Number(db.prepare('SELECT count(*) AS n FROM push_waiting').get()!.n) };
}

test('RFC 8291 Appendix A matches every byte of the encrypted record', () => {
  const plaintext = base64('V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24');
  const sender = createECDH('prime256v1');
  sender.setPrivateKey(base64('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'));
  const user = base64('BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcx aOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4');
  const auth = base64('BTBZMqHH6r4Tts7J_aSIgg'), salt = base64('DGv6ra1nlYgDCS1FRnbzlw');
  const header = base64('DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z 9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml mlMoZIIgDll6e3vCYLocInmYWAmS6Tlz AC8wEqKK6PBru3jl7A8');
  const ciphertext = base64('8pfeW0KbunFT06SuDKoJH9Ql87S1QUrd irN6GcG7sFz1y1sqLgVi1VhjVkHsUoEs bI_0LpXMuGvnzQ');
  assert.deepEqual(encryptPush(plaintext, user, auth, sender, salt), Buffer.concat([header, ciphertext]));
});

test('records are authenticated, bounded and decrypt locally with VAPID and delivery headers', async t => {
  const endpoint = receiver('https://web.push.apple.com/test');
  let sent = 0;
  const { push, waiting } = fixture(t, async (address, request) => {
    sent++;
    assert.equal(address, endpoint.subscription.endpoint);
    assert.equal(request?.method, 'POST');
    assert.equal(request.redirect, 'error');
    assert.equal(request.signal?.aborted, false);
    const headers = new Headers(request.headers);
    assert.equal(headers.get('ttl'), '14400');
    assert.equal(headers.get('urgency'), 'high');
    assert.match(headers.get('topic')!, /^[A-Za-z0-9_-]{32}$/);
    assert.equal(headers.get('content-encoding'), 'aes128gcm');
    const authHeader = /^vapid t=([^,]+), k=(.+)$/.exec(headers.get('authorization')!)!;
    const [head, claims, signature] = authHeader[1].split('.');
    assert.deepEqual(JSON.parse(base64(head).toString()), { typ: 'JWT', alg: 'ES256' });
    assert.deepEqual(JSON.parse(base64(claims).toString()), { aud: new URL(String(address)).origin, exp: now() / 1000 + 43200, sub: subject });
    assert.equal(authHeader[2], push.state().key);
    const key = base64(authHeader[2]);
    const publicKey = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: key.subarray(1, 33).toString('base64url'), y: key.subarray(33).toString('base64url') } });
    assert.equal(verify('sha256', Buffer.from(head + '.' + claims), { key: publicKey, dsaEncoding: 'ieee-p1363' }, base64(signature)), true);

    const encrypted = Buffer.from(request.body as Uint8Array);
    assert.ok(encrypted.length <= 4096);
    const decoded = decrypt(encrypted, endpoint);
    assert.deepEqual(Object.keys(decoded), ['title', 'body', 'url', 'tag']);
    assert.equal(decoded.title, '합성 보드');
    assert.equal(decoded.url, '/?automation=demo');
    assert.equal(decoded.tag, 'demo');
    assert.match(decoded.body, /^승인 대기 (앵🐜)+앵?$/u);
    assert.ok(decoded.body.length < 10_000);
    return new Response(null, { status: 201 });
  });
  push.add({ subscription: endpoint.subscription, name: 'iPhone' });
  push.tell({ title: '합성 보드', body: '승인 대기\n' + '앵🐜'.repeat(10_000), url: '/?automation=demo', tag: 'demo' });
  await push.resume();
  assert.deepEqual([sent, waiting()], [1, 0]);
});

test('registering twice keeps the ID, allows only trusted HTTPS hosts and never exposes subscriptions', async t => {
  const { push, keyFile, db } = fixture(t, async () => assert.fail('Unexpected fetch'));
  const { subscription } = receiver();
  const first = push.add({ subscription, name: 'iPhone' }).device;
  const second = push.add({ subscription, name: 'Mac · Safari' }).device;
  assert.deepEqual(second, { ...first, name: 'Mac · Safari' });
  assert.deepEqual(push.state().devices, [second]);
  assert.equal(statSync(keyFile).mode & 0o777, 0o600);
  const reopened = new Push({ keyFile, db, fetch: async () => assert.fail('Unexpected fetch') });
  assert.equal(reopened.state().key, push.state().key);

  for (const endpoint of [
    'https://updates.push.services.mozilla.com/wpush/demo', 'https://wns2-staging.notify.windows.com/channel/demo',
    'https://web.push.apple.com/demo',
  ]) assert.doesNotThrow(() => push.add({ subscription: { ...subscription, endpoint }, name: '합성 기기' }));
  for (const endpoint of [
    'http://fcm.googleapis.com/demo', 'https://fcm.googleapis.com.evil.example/demo', 'https://push.apple.com/demo',
    'https://alice@fcm.googleapis.com/demo', 'https://fcm.googleapis.com:444/demo', 'https://127.0.0.1/demo',
    'https://evil.example\\@fcm.googleapis.com/demo', 'https://fcm.googleapis.com/demo#fragment',
  ]) assert.throws(() => push.add({ subscription: { ...subscription, endpoint }, name: '기기' }), { status: 400 });
  const keys = { ...subscription.keys, p256dh: Buffer.concat([Buffer.of(4), Buffer.alloc(64)]).toString('base64url') };
  assert.throws(() => push.add({ subscription: { ...subscription, keys }, name: '기기' }), { status: 400 });
  push.remove(first.id);
  assert.equal(push.state().devices.some(device => device.id === first.id), false);
  await reopened.close();
});

test('a broken key disables only push and is left intact', async t => {
  const { db, keyFile } = fixture(t, async () => assert.fail('Unexpected fetch'));
  writeFileSync(keyFile, 'broken');
  const warnings = t.mock.method(console, 'warn', () => {});
  const disabled = new Push({ db, keyFile, fetch: async () => assert.fail('Unexpected fetch') });
  assert.equal(warnings.mock.callCount(), 1);
  assert.equal(disabled.state().key, '');
  disabled.tell({ title: '합성', body: '완료', tag: 'demo', url: '/' });
  await disabled.resume();
  await assert.rejects(disabled.test(), (error: unknown) => error instanceof ApiError && error.status === 503);
  await disabled.close();
});

test('expired devices are removed, errors retry twice, and success clears the device problem', async t => {
  const statuses = new Map([['gone', 410], ['missing', 404], ['retry', 503], ['ok', 201]]);
  const counts = new Map<string, number>();
  const { push } = fixture(t, async (address, request) => {
    assert.equal(request?.redirect, 'error');
    const id = new URL(String(address)).pathname.slice(1);
    counts.set(id, (counts.get(id) ?? 0) + 1);
    return new Response(null, { status: statuses.get(id)! });
  });
  const devices = [...statuses.keys()].map(name => push.add({ subscription: receiver('https://fcm.googleapis.com/' + name).subscription, name }).device);
  assert.deepEqual(await push.test(), { sent: 1 });
  assert.deepEqual(Object.fromEntries(counts), { gone: 1, missing: 1, retry: 3, ok: 1 });
  const state = push.state().devices;
  assert.deepEqual(state.map(device => device.name), ['retry', 'ok']);
  assert.match(state[0].problem!, /알림 서버가 받지 못했습니다/);
  statuses.set('retry', 201);
  assert.deepEqual(await push.test(devices[2].id), { sent: 1 });
  assert.equal(push.state().devices[0].problem, undefined);
  assert.equal(counts.get('ok'), 1);
});

test('an expired response for an old registration does not remove a replacement', async t => {
  let respond!: (response: Response) => void;
  const { push } = fixture(t, () => new Promise(resolve => { respond = resolve; }));
  const { subscription } = receiver();
  const device = push.add({ subscription, name: '기기' }).device;
  const delivery = push.test();
  const replacement = push.add({ subscription: { ...subscription, keys: receiver().subscription.keys }, name: '새 구독' }).device;
  respond(new Response(null, { status: 410 }));
  assert.deepEqual(await delivery, { sent: 0 });
  assert.equal(replacement.id, device.id);
  assert.deepEqual(push.state().devices, [replacement]);
});

test('news that went to the old address of a device still gets to its new one', async t => {
  const answers: ((status: number) => void)[] = [], { push, waiting } = fixture(t, () => new Promise(resolve => { answers.push(status => resolve(new Response(null, { status }))); }));
  const { subscription } = receiver(), turn = () => new Promise(done => setTimeout(done, 5));
  push.add({ subscription, name: '기기' });
  push.tell({ title: '합성', body: '승인 대기', url: '/', tag: 'demo' }); await turn();
  push.add({ subscription: { ...subscription, keys: receiver().subscription.keys }, name: '새 구독' });
  answers[0](410); await turn();
  assert.deepEqual([waiting(), push.state().devices.length], [1, 1]);
  const again = push.resume(); await turn();
  answers[1](201); await again;
  assert.deepEqual([answers.length, waiting()], [2, 0]);
});

test('an unresponsive push server is timed out before retrying', async t => {
  let attempts = 0;
  const { push } = fixture(t, async (_address, request) => {
    if (++attempts > 1) return new Response(null, { status: 201 });
    return new Promise((_resolve, reject) => {
      const signal = request!.signal!;
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  });
  push.add({ subscription: receiver().subscription, name: '기기' });
  // AbortSignal.timeout does not keep the test process alive.
  const keepAlive = setTimeout(() => {}, 5000);
  try {
    assert.deepEqual(await push.test(), { sent: 1 });
    assert.equal(attempts, 2);
  } finally { clearTimeout(keepAlive); }
});

test('close aborts pending delivery before the database can close', async t => {
  const { push } = fixture(t, async (_address, request) => new Promise((_resolve, reject) => {
    const signal = request!.signal!;
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }));
  push.add({ subscription: receiver().subscription, name: '기기' });
  const sending = push.test();
  await push.close();
  assert.deepEqual(await sending, { sent: 0 });
  assert.equal(push.state().devices[0].problem, undefined);
  assert.deepEqual(await push.test(), { sent: 0 });
});

test('a message that did not get through waits for the next try or the next start, and is given up once nobody needs it', async t => {
  let answer: () => Promise<Response> = async () => { throw new TypeError('offline'); };
  const out: string[] = [], phone = receiver();
  const { push, db, keyFile, waiting } = fixture(t, async (_address, request) => { const response = await answer(); out.push(decrypt(Buffer.from(request!.body as Uint8Array), phone).body); return response; });
  const device = push.add({ subscription: phone.subscription, name: '기기' }).device, news = (body: string, tag = 'demo') => ({ title: '합성', body, url: '/', tag });
  push.tell(news('첫 번째'));
  await push.resume();
  assert.deepEqual([out, waiting()], [[], 1]);
  assert.match(push.state().devices[0].problem!, /연결할 수 없습니다/);
  // Closed in the middle of a try, it is still there for the server that opens next.
  answer = () => new Promise(() => {});
  const stuck = new Push({ db, keyFile, now, subject, fetch: (_address, request) => new Promise((_resolve, reject) => request!.signal!.addEventListener('abort', () => reject(request!.signal!.reason), { once: true })) });
  stuck.tell(news('두 번째'));
  await new Promise(done => setImmediate(done));
  await stuck.close();
  assert.equal(waiting(), 1);
  answer = async () => new Response(null, { status: 201 });
  await push.resume();
  assert.deepEqual([out, waiting(), push.state().devices[0].problem], [['두 번째'], 0, undefined]);
  // Settled meanwhile, or hours old, it is not sent any more.
  answer = async () => { throw new TypeError('offline'); };
  push.tell(news('지난 일')); push.tell(news('오래된 일', 'old'));
  await push.resume();
  push.quiet('demo');
  db.prepare('UPDATE push_waiting SET at=at-?').run(5 * 3_600_000);
  answer = async () => new Response(null, { status: 201 });
  await push.resume();
  assert.deepEqual([out.length, waiting()], [1, 0]);
  answer = async () => { throw new TypeError('offline'); };
  push.tell(news('지울 기기'));
  await push.resume();
  push.remove(device.id);
  assert.equal(waiting(), 0);
});

test('one message at a time goes to a device, the newest last, and none after it is no longer wanted', async t => {
  const phone = receiver(), answers: (() => void)[] = [], out: string[] = [], ttl: string[] = [];
  const { push, db, waiting } = fixture(t, (_address, request) => new Promise((resolve, reject) => {
    const words = decrypt(Buffer.from(request!.body as Uint8Array), phone).body;
    ttl.push(new Headers(request!.headers).get('ttl')!);
    request!.signal!.addEventListener('abort', () => reject(request!.signal!.reason), { once: true });
    answers.push(() => { if (!request!.signal!.aborted) out.push(words); resolve(new Response(null, { status: 201 })); });
  }));
  const news = (body: string) => ({ title: '합성', body, url: '/', tag: 'demo' }), turn = () => new Promise(done => setTimeout(done, 5));
  const { device } = push.add({ subscription: phone.subscription, name: '기기' });
  push.tell(news('첫 번째')); await turn();
  push.tell(news('두 번째')); await turn();
  assert.equal(answers.length, 2);
  // The first answers too late: the second has taken its place.
  for (const answer of answers) answer();
  await turn();
  assert.deepEqual([out, waiting()], [['두 번째'], 0]);
  // Turned on once more with the same subscription while it is sent, it still gets there.
  push.tell(news('세 번째')); await turn();
  push.add({ subscription: phone.subscription, name: '새 이름' });
  answers.at(-1)!(); await turn();
  assert.deepEqual([out.at(-1), waiting(), push.state().devices[0].name], ['세 번째', 0, '새 이름']);
  // It is worth hearing only as long as it is not too old, wherever it waits.
  push.tell(news('네 번째'));
  db.prepare('UPDATE push_waiting SET at=at-?').run(3 * 3_600_000);
  await turn();
  answers.at(-1)!(); await turn();
  assert.deepEqual([ttl[0], ttl.at(-1)], ['14400', '3600']);
  push.tell(news('다섯 번째')); await turn();
  const tries = answers.length;
  push.remove(device.id);
  await new Promise(done => setTimeout(done, 500));
  assert.deepEqual([answers.length, waiting(), out.length], [tries, 0, 3]);
});

test('news of one automation does not hurry what did not get through of another', async t => {
  const phone = receiver(), tries: string[] = [];
  const { push, waiting } = fixture(t, async (_address, request) => { const { tag } = decrypt(Buffer.from(request!.body as Uint8Array), phone); tries.push(tag); return new Response(null, { status: tag === 'stuck' ? 503 : 201 }); });
  const news = (tag: string) => ({ title: '합성', body: '승인 대기', url: '/', tag }), until = async (done: () => boolean) => { for (let i = 0; i < 100 && !done(); i++) await new Promise(next => setTimeout(next, 20)); };
  push.add({ subscription: phone.subscription, name: '기기' });
  push.tell(news('stuck'));
  await until(() => tries.length === 3);
  await new Promise(done => setTimeout(done, 50));
  push.tell(news('other'));
  await until(() => tries.includes('other'));
  await new Promise(done => setTimeout(done, 500));
  assert.deepEqual([tries, waiting()], [['stuck', 'stuck', 'stuck', 'other'], 1]);
  await push.resume();
  assert.equal(tries.length, 7);
});

test('legacy and updated device locales stay independent through retry and restart', async t => {
  const legacy = receiver('https://fcm.googleapis.com/legacy'), other = receiver('https://fcm.googleapis.com/other');
  const delivered: { url: string; body: string; title: string; target: string; tag: string; lang: string }[] = [];
  let fail = true;
  const fetch: typeof globalThis.fetch = async (address, request) => {
    const url = String(address);
    if (fail && url === legacy.subscription.endpoint) return new Response(null, { status: 503 });
    const data = decrypt(Buffer.from(request!.body as Uint8Array), url === legacy.subscription.endpoint ? legacy : other);
    delivered.push({ url, body: data.body, title: data.title, target: data.url, tag: data.tag, lang: data.lang });
    return new Response(null, { status: 201 });
  };
  const { push, db, keyFile, waiting } = fixture(t, fetch);
  const one = push.add({ subscription: legacy.subscription, name: '완료 {0}' }).device;
  const two = push.add({ subscription: other.subscription, name: 'Second', locale: 'en' }).device;
  db.prepare("UPDATE push_devices SET json=json_remove(json,'$.device.locale') WHERE id=?").run(one.id);
  const message = { title: '원본 보드 {0}', body: '확인을 기다립니다 · ‘단계 {0}’ 단계', tag: 'auto', url: '/?automation=auto' };
  assert.deepEqual(await push.test(one.id), { sent: 0 });
  fail = false;
  assert.deepEqual(await push.test(one.id), { sent: 1 });
  assert.deepEqual(delivered.shift(), { url: legacy.subscription.endpoint, body: '시험 알림입니다.', title: 'Anthill', target: '/', tag: 'anthill-test', lang: localeTag('ko') });

  fail = true;
  push.tell(message);
  await push.resume();
  assert.equal(waiting(), 1);
  assert.throws(() => push.add({ subscription: legacy.subscription, name: 'Wrong', locale: 'fr', expected_id: two.id }), /등록이 바뀌었습니다/);
  assert.throws(() => push.add({ subscription: receiver('https://fcm.googleapis.com/unknown').subscription, name: 'Wrong', locale: 'fr', expected_id: one.id }), /등록이 바뀌었습니다/);
  assert.throws(() => push.add({ subscription: legacy.subscription, name: 'Wrong', locale: 'de' }), /알림 언어/);
  const { device } = push.add({ subscription: legacy.subscription, name: 'Ignored', locale: 'fr', expected_id: one.id });
  assert.deepEqual([device.id, device.name, device.added_at, device.locale], [one.id, one.name, one.added_at, 'fr']);
  assert.equal(push.state().devices.find(device => device.id === two.id)?.locale, 'en');
  await push.close();

  fail = false;
  const reopened = new Push({ db, keyFile, now, subject, fetch });
  try {
    await Promise.all([reopened.resume(), reopened.resume()]);
    assert.equal(waiting(), 0);
    const common = { title: message.title, target: message.url, tag: message.tag };
    assert.deepEqual(delivered, [
      { ...common, url: other.subscription.endpoint, body: 'Action required · Step “단계 {0}”', lang: localeTag('en') },
      { ...common, url: legacy.subscription.endpoint, body: 'Vérification requise · Étape « 단계 {0} »', lang: localeTag('fr') },
    ]);
  } finally { await reopened.close(); }
});
