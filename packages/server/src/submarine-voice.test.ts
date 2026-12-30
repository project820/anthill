import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { appLocales, speechLocales, tr, type SpeechLocale } from '@aflow/core';
import speechMessages from '../../core/src/locales/speech.ts';
import { ApiError } from './errors.ts';
import type { SpeechEvent, VoiceText } from './submarine-speech.ts';
import { appleVoice, MOST_PIECE_BYTES, SubmarineVoice, submarineVoiceRoutes, type VoiceEngine } from './submarine-voice.ts';

const said: VoiceText = { text: '입금 확인 메모 추가해 줘', words: [{ text: '입금', from: 300, to: 600 }] };
function fake(over: Partial<VoiceEngine> = {}, hear: (pcm: Buffer) => Promise<VoiceText> = async () => said) {
  const readers = { open: 0, closed: 0 };
  const engine: VoiceEngine = { state: async () => ({ ready: true }), open: () => { readers.open++; return { hear, close: () => { readers.closed++; } }; }, ...over };
  return { engine, readers };
}
async function* body(...parts: Buffer[]) { yield* parts; }
function loud(ms: number) { const pcm = Buffer.alloc(ms * 32); for (let i = 0; i < pcm.length; i += 2) pcm.writeInt16LE((i % 4 ? 1 : -1) * (i / 32 % 240 < 180 ? 6000 : 30), i); return pcm; }
const status = (code: number) => (error: unknown) => error instanceof ApiError && error.status === code;
const never = new AbortController().signal;

test('한 번 시작하면 발화가 끝나도 계속 듣고 조각의 응답에 사건을 싣는다', async () => {
  const { engine, readers } = fake(), voice = new SubmarineVoice(engine), { id, sampleRate } = await voice.start('세션1');
  assert.equal(sampleRate, 16000);
  const events: SpeechEvent[] = [];
  let seq = 0;
  for (let round = 0; round < 2; round++) for (const part of [loud(1000), Buffer.alloc(32000)])
    for (let at = 0; at < part.length; at += 3200) events.push(...await voice.push(id, '세션1', seq++, body(part.subarray(at, at + 3200)), never));
  assert.deepEqual(events.map((event) => event.type), ['start', 'partial', 'end', 'heard', 'start', 'partial', 'end', 'heard']);
  assert.deepEqual(readers, { open: 1, closed: 0 });
  voice.close();
  assert.equal(readers.closed, 1);
});

test('다른 세션, 건너뛴 순서, 겹친 요청은 받지 않는다', async () => {
  const voice = new SubmarineVoice(fake().engine), { id } = await voice.start('세션1');
  await assert.rejects(voice.push(id, '세션2', 0, body(Buffer.alloc(3200)), never), status(409));
  await assert.rejects(voice.push('없는번호', '세션1', 0, body(Buffer.alloc(3200)), never), status(409));
  await assert.rejects(voice.push(id, '세션1', 1, body(Buffer.alloc(3200)), never), status(409));
  let go!: () => void;
  const slow = (async function* () { await new Promise<void>((resolve) => { go = resolve; }); yield Buffer.alloc(3200); })();
  const first = voice.push(id, '세션1', 0, slow, never);
  await assert.rejects(voice.push(id, '세션1', 1, body(Buffer.alloc(3200)), never), status(409));
  go();
  assert.deepEqual(await first, []);
  await voice.push(id, '세션1', 1, body(Buffer.alloc(3200)), never);
  voice.close();
});

test('크기, 형식, 실제 시간보다 많은 소리를 막는다', async () => {
  for (const [parts, code] of [[[Buffer.alloc(MOST_PIECE_BYTES), Buffer.alloc(2)], 413], [[Buffer.alloc(3201)], 400], [[], 400]] as [Buffer[], number][]) {
    const voice = new SubmarineVoice(fake().engine), { id } = await voice.start('세션1');
    await assert.rejects(voice.push(id, '세션1', 0, body(...parts), never), status(code));
    voice.close();
  }
  let clock = 0, seq = 0;
  const voice = new SubmarineVoice(fake().engine, { now: () => clock }), { id } = await voice.start('세션1');
  const flood = async () => { for (let i = 0; i < 20; i++) await voice.push(id, '세션1', seq++, body(Buffer.alloc(32000)), never); };
  await assert.rejects(flood(), status(429));
  const again = await voice.start('세션1');
  seq = 0;
  for (let i = 0; i < 60; i++) { clock += 1000; await voice.push(again.id, '세션1', seq++, body(Buffer.alloc(32000)), never); }
  voice.close();
});

test('취소, 세션 종료, 새 시작, 창 닫힘, 서버 종료 뒤에는 늦은 글자가 나오지 않는다', async () => {
  const ways: ((voice: SubmarineVoice, id: string, window: AbortController) => unknown)[] = [
    (voice, id) => voice.cancel(id, '세션1'), (voice) => voice.end('세션1'), (voice) => voice.start('세션1'),
    (_, __, window) => window.abort(), (voice) => voice.close(),
  ];
  for (const way of ways) {
    let late!: (value: VoiceText) => void, reached!: () => void;
    const working = new Promise<void>((resolve) => { reached = resolve; });
    const { engine, readers } = fake({}, () => { reached(); return new Promise((resolve) => { late = resolve; }); });
    const voice = new SubmarineVoice(engine), window = new AbortController(), { id } = await voice.start('세션1');
    const result = voice.push(id, '세션1', 0, body(loud(1000)), window.signal);
    result.catch(() => {});
    await working;
    await way(voice, id, window);
    late(said);
    await assert.rejects(result, status(409));
    await assert.rejects(voice.push(id, '세션1', 1, body(loud(100)), never), status(409));
    assert.equal(readers.closed, 1);
    voice.close();
  }
});

test('준비하는 동안 중지하면 뒤늦게 시작되지 않고, 다른 세션의 종료는 건드리지 않는다', async () => {
  let ready!: () => void;
  const { engine, readers } = fake({ state: () => new Promise((resolve) => { ready = () => resolve({ ready: true }); }) });
  const voice = new SubmarineVoice(engine), starting = voice.start('세션1');
  starting.catch(() => {});
  voice.end('세션1'); ready();
  await assert.rejects(starting, status(409));
  assert.equal(readers.open, 0);
  const following = voice.start('세션2', 'ja-JP');
  voice.end('세션1'); ready();
  assert.ok((await following).id);
  voice.close();
  const other = new SubmarineVoice(fake().engine), { id } = await other.start('세션1');
  other.end('세션2'); other.cancel(id, '세션2');
  await other.push(id, '세션1', 0, body(loud(100)), never);
  other.close();
});

test('소리가 끊긴 채로 두면 끝나고, 소리가 오는 동안은 끝나지 않는다', async () => {
  const { engine, readers } = fake(), voice = new SubmarineVoice(engine, { quietMs: 60 }), { id } = await voice.start('세션1');
  for (let seq = 0; seq < 5; seq++) { await new Promise((resolve) => setTimeout(resolve, 25)); await voice.push(id, '세션1', seq, body(Buffer.alloc(3200)), never); }
  assert.equal(readers.closed, 0);
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.equal(readers.closed, 1);
});

test('서브마린 세션 하나는 확정 모델을 한 번만 열고, 음소거를 풀어도 같은 것을 쓴다', async () => {
  const log: string[] = [], records: unknown[] = [];
  let opened = 0;
  const final = { open: () => { const version = ++opened; log.push('open ' + version); return { final: async () => ({ text: '입금 확인 메모 추가해 줘.', words: [], model: { name: 'nano', version } }), close: () => { log.push('close ' + version); } }; } };
  const voice = new SubmarineVoice(fake().engine, { final, onFinal: (record) => records.push(record) });
  const speak = async (id: string, seat: string) => {
    const events: SpeechEvent[] = [], all = Buffer.concat([Buffer.alloc(12800), loud(1000), Buffer.alloc(32000)]);
    for (let seq = 0; seq * 3200 < all.length; seq++) events.push(...await voice.push(id, seat, seq, body(all.subarray(seq * 3200, (seq + 1) * 3200)), never));
    return events.flatMap((event) => event.type === 'heard' ? [[event.text, event.by, event.model?.version]] : []);
  };
  const first = await voice.start('세션1');
  assert.deepEqual(await speak(first.id, '세션1'), [['입금 확인 메모 추가해 줘.', 'final', 1]]);
  voice.cancel(first.id, '세션1');
  assert.deepEqual(await speak((await voice.start('세션1')).id, '세션1'), [['입금 확인 메모 추가해 줘.', 'final', 1]]);
  assert.deepEqual(log, ['open 1']);
  voice.end('다른 세션');
  assert.deepEqual(log, ['open 1']);
  voice.end('세션1');
  assert.deepEqual(log, ['open 1', 'close 1']);
  assert.deepEqual(await speak((await voice.start('세션2')).id, '세션2'), [['입금 확인 메모 추가해 줘.', 'final', 2]]);
  await voice.start('세션3');
  assert.deepEqual(log, ['open 1', 'close 1', 'open 2', 'close 2', 'open 3']);
  voice.close(); voice.close();
  assert.deepEqual(log.at(-1), 'close 3');
  assert.equal(records.length, 3);
});

test('음소거한 채 세션이 끝나도 확정 모델을 닫는다', async () => {
  let closed = 0;
  const voice = new SubmarineVoice(fake().engine, { final: { open: () => ({ final: async () => undefined, close: () => { closed++; } }) } }), { id } = await voice.start('세션1');
  voice.cancel(id, '세션1');
  assert.equal(closed, 0);
  voice.end('세션1');
  assert.equal(closed, 1);
});

test('지원하지 않으면 이유를 말하고, 인식기가 죽으면 듣기를 끝낸다', async () => {
  const voice = new SubmarineVoice(fake({ state: async () => ({ ready: false, code: 'model', reason: '한국어 모델이 없습니다.' }) }).engine);
  await assert.rejects(voice.start('세션1'), (error: unknown) => status(503)(error) && (error as Error).message === '한국어 모델이 없습니다.');
  const { engine, readers } = fake({}, async () => { throw new ApiError(502, '실패'); });
  const broken = new SubmarineVoice(engine), { id } = await broken.start('세션1');
  await assert.rejects(broken.push(id, '세션1', 0, body(loud(1000)), never), status(502));
  assert.equal(readers.closed, 1);
});

test('주소는 요청마다 세션을 확인하고 소리를 있는 그대로 넘긴다', async (t) => {
  type Context = Parameters<Parameters<typeof submarineVoiceRoutes>[2]>[0];
  const routes: { method: string; pattern: RegExp; handle: (context: Context) => unknown; human: string; raw?: boolean }[] = [];
  let shared = false;
  const checked: (SpeechLocale | undefined)[] = [], opened: (SpeechLocale | undefined)[] = [];
  const { engine } = fake();
  const voice = new SubmarineVoice({
    state: (locale) => { checked.push(locale); return engine.state(locale); },
    open: (locale) => { opened.push(locale); return engine.open(locale); },
  });
  submarineVoiceRoutes((method, pattern, handle, human, raw) => routes.push({ method, pattern, handle, human, raw }), voice, ({ request }) => {
    const seat = request.headers['x-seat'];
    if (shared || typeof seat !== 'string') throw new ApiError(403, '개인 보드의 서브마린에서만 쓸 수 있습니다.');
    return seat;
  });
  assert.ok(routes.every((one) => one.human === 'board'));
  const server = createServer(async (request, response) => {
    const url = new URL(request.url!, 'http://x'), found = routes.find((one) => one.method === request.method && one.pattern.test(url.pathname))!;
    try {
      const data = await found.handle({ params: found.pattern.exec(url.pathname)!.slice(1), query: url.searchParams, request, signal: never });
      response.end(JSON.stringify(data));
    } catch (error) { response.statusCode = (error as ApiError).status ?? 500; response.end(JSON.stringify({ error: (error as Error).message })); }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); voice.close(); });
  const ask = (path: string, method = 'POST', sound?: Uint8Array<ArrayBuffer>, headers: Record<string, string> = { 'x-seat': 'seat-1' }) =>
    fetch('http://127.0.0.1:' + (server.address() as AddressInfo).port + '/submarine/voice' + path, { method, headers, body: sound });
  for (const [path, method] of [['/state', 'GET'], ['/start', 'POST'], ['/x/audio?seq=0', 'POST'], ['/x/cancel', 'POST']])
    assert.equal((await ask(path, method, undefined, {})).status, 403);
  const begin = async (headers?: Record<string, string>) => (await (await ask('/start', 'POST', undefined, headers)).json() as { id: string }).id;
  const first = await begin(), sound = new Uint8Array(loud(1000));
  assert.equal((await ask('/' + first + '/audio', 'POST', sound)).status, 409);
  const { events } = await (await ask('/' + first + '/audio?seq=0', 'POST', sound)).json() as { events: SpeechEvent[] };
  assert.deepEqual(events.map((event) => event.type), ['start', 'partial']);
  // An answer given before the sound was read breaks the next request on the same connection.
  assert.equal((await ask('/' + first + '/audio?seq=1', 'POST', new Uint8Array(MOST_PIECE_BYTES + 200_000))).status, 413);
  assert.equal((await ask('/state', 'GET')).status, 200);
  const id = await begin();
  shared = true;
  assert.equal((await ask('/' + id + '/audio?seq=0', 'POST', sound)).status, 403);
  shared = false;
  assert.equal((await ask('/' + id + '/cancel')).status, 200);
  assert.equal((await ask('/' + id + '/audio?seq=0', 'POST', sound)).status, 409);
  assert.deepEqual(opened, ['ko-KR', 'ko-KR']);
  const hk = { 'x-seat': 'seat-1', 'x-anthill-speech': 'zh-HK' };
  assert.equal((await ask('/state', 'GET', undefined, hk)).status, 200);
  assert.equal((await ask('/state', 'GET', undefined, { ...hk, 'x-anthill-speech': 'zh-MO' })).status, 400);
  const regional = await begin(hk);
  assert.equal(checked.at(-1), 'zh-HK');
  assert.equal(opened.at(-1), 'zh-HK');
  assert.equal((await ask('/' + regional + '/audio?seq=0', 'POST', sound, { ...hk, 'x-anthill-speech': 'zh-TW' })).status, 409);
  assert.equal((await ask('/' + regional + '/audio?seq=0', 'POST', sound, hk)).status, 200);
});

test('도우미는 명시적 설치에서만 모델을 받으며 설치와 조회 중에는 예약을 해제하지 않는다', () => {
  const source = readFileSync(new URL('./submarine-voice.swift', import.meta.url), 'utf8');
  const release = source.slice(source.indexOf('static func release('), source.indexOf('static func hear('));
  assert.doesNotMatch(source.replace(release, ''), /AssetInventory\.release/);
  assert.doesNotMatch(source, /requestAuthorization|requestAccess|AVCapture|AVAudioEngine|URLSession|SFSpeechRecognizer|import Network/);
  const installation = source.slice(source.indexOf('static func install'), source.indexOf('static func available'));
  assert.match(installation, /assetInstallationRequest[\s\S]+downloadAndInstall/);
  assert.doesNotMatch(source.replace(installation, ''), /assetInstallationRequest|downloadAndInstall/);
});

test('음성 안내는 한국어 원문과 6개 번역을 등록하고 치환자 번호를 보존한다', () => {
  for (const [key, translations] of Object.entries(speechMessages)) {
    assert.equal(tr('ko', key), key);
    assert.equal(translations.length, appLocales.length - 1, key);
    const placeholders = key.match(/\{\d+\}/g)?.sort();
    for (const [index, locale] of appLocales.slice(1).entries()) {
      const message = translations[index];
      assert.ok(message && message !== key, key + ' ' + locale);
      assert.deepEqual(message.match(/\{\d+\}/g)?.sort(), placeholders, key + ' ' + locale);
      assert.equal(tr(locale, key), message, key + ' ' + locale);
    }
  }
});

test('모델 상태와 설치는 지역별로 확인하며 설치 전에는 모델을 받지 않는다', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'submarine-inventory-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const installed = new Set<SpeechLocale>(['ko-KR']), calls: [string, SpeechLocale][] = [];
  let builds = 0, accept!: () => void;
  const downloaded = new Promise<void>((resolve) => { accept = resolve; });
  const voice = new SubmarineVoice(appleVoice(dir, {
    supported: true,
    run: async ([command, action, locale, ...args]) => {
      const done = (stdout = '') => ({ code: 0, stdout, stderr: '', started: true });
      if (command.endsWith('/xcode-select')) return done();
      if (command.endsWith('/xcrun')) { builds++; writeFileSync(args.at(-1)!, 'fixture'); return done(); }
      const region = locale as SpeechLocale;
      calls.push([action, region]);
      if (action === 'install') {
        if (region === 'zh-TW') return done(JSON.stringify({ ready: false, code: 'reservation' }));
        await downloaded;
        installed.add(region);
      }
      return done(JSON.stringify(installed.has(region) ? { ready: true } : { ready: false, code: 'model' }));
    },
  }));
  const [old, ...rest] = await Promise.all([voice.state(), ...speechLocales.slice(1).map((locale) => voice.state(locale))]);
  assert.deepEqual(old, { ready: true });
  assert.ok(rest.every((state) => !state.ready && state.code === 'model'));
  assert.deepEqual(calls, speechLocales.map((locale) => ['check', locale]));
  assert.equal(builds, 1);
  const installing = voice.install('zh-HK');
  assert.equal(voice.install('zh-HK'), installing);
  assert.equal((await voice.state('zh-HK') as { code: string }).code, 'installing');
  assert.equal((await voice.state('zh-TW') as { code: string }).code, 'model');
  accept();
  assert.deepEqual(await installing, { ready: true });
  assert.deepEqual(await voice.state('zh-HK'), { ready: true });
  assert.equal((await voice.install('zh-TW') as { code: string }).code, 'reservation');
  assert.deepEqual(calls.filter(([action]) => action === 'install'), [['install', 'zh-HK'], ['install', 'zh-TW']]);
  installed.delete('zh-HK');
  assert.equal((await voice.state('zh-HK') as { code: string }).code, 'model');
});

test('지역과 좌석이 바뀌면 늦게 온 원음 인식 결과와 한국어 확정 모델을 폐기한다', async () => {
  let finish!: (text: VoiceText) => void, entered!: () => void, opened = 0, closed = 0;
  const receiving = new Promise<void>((resolve) => { entered = resolve; });
  const recognised: SpeechLocale[] = [];
  const voice = new SubmarineVoice({
    state: async () => ({ ready: true }),
    open: (locale = 'ko-KR') => {
      recognised.push(locale);
      return {
        close() {},
        hear: () => locale === 'ko-KR' ? new Promise((resolve) => { finish = resolve; entered(); }) : Promise.resolve({ text: 'Bonjour', words: [] }),
      };
    },
  }, { final: { open: () => { opened++; return { final: async () => undefined, close: () => { closed++; } }; } } });
  const old = await voice.start('old');
  const late = voice.push(old.id, 'old', 0, body(loud(1000)), never);
  const dropped = assert.rejects(late, status(409));
  await receiving;
  const newer = await voice.start('new', 'fr-FR');
  finish(said);
  await dropped;
  await assert.rejects(voice.push(newer.id, 'old', 0, body(loud(1000)), never, 'fr-FR'), status(409));
  const events = await voice.push(newer.id, 'new', 0, body(loud(1000)), never, 'fr-FR');
  assert.deepEqual(events.filter((event) => event.type === 'partial').map((event) => event.text), ['Bonjour']);
  assert.deepEqual([recognised, opened, closed], [['ko-KR', 'fr-FR'], 1, 1]);
  voice.close();
});

test('이 Mac에서 실제 속도로 흘린 두 문장을 말하는 도중부터 받아 적고 이어서 듣는다', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'submarine-voice-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const real = appleVoice(join(dir, 'helper')), state = await real.state();
  if (!state.ready) return t.skip(state.reason);
  const speak = (words: string) => {
    const file = join(dir, 'said.wav');
    execFileSync('/usr/bin/say', ['-v', 'Yuna', '-o', file, '--data-format=LEI16@16000', words]);
    const wav = readFileSync(file), at = wav.indexOf('data') + 8;
    return wav.subarray(at, at + Math.floor((wav.length - at) / 2) * 2);
  };
  let first: Buffer, second: Buffer;
  try { first = speak('입금 확인 메모 추가해 줘'); second = speak('아니 거기 말고 여기'); } catch { return t.skip('한국어 합성 음성이 없습니다.'); }
  const all = Buffer.concat([Buffer.alloc(16000), first, Buffer.alloc(48000), second, Buffer.alloc(48000)]);
  const voice = new SubmarineVoice(real), { id } = await voice.start('세션1'), began = performance.now();
  const seen: { event: SpeechEvent; at: number }[] = [];
  for (let seq = 0; seq * 3200 < all.length; seq++) {
    const wait = began + (seq + 1) * 100 - performance.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    for (const event of await voice.push(id, '세션1', seq, body(all.subarray(seq * 3200, (seq + 1) * 3200)), never)) seen.push({ event, at: performance.now() - began });
  }
  voice.close();
  const heard = seen.flatMap(({ event }) => event.type === 'heard' ? [event.text.replace(/[\s.]/g, '')] : []);
  assert.deepEqual(heard, ['입금확인메모추가해줘', '아니거기말고여기']);
  const partial = seen.find(({ event }) => event.type === 'partial')!;
  assert.ok(partial.at < 500 + first.length / 32 - 500, '첫 중간 글자 ' + partial.at);
  const correction = seen.find(({ event }) => event.type === 'partial' && event.utterance === 2 && /거기/.test(event.text))!;
  assert.ok(correction.at < (all.length - 48000) / 32, '둘째 발화의 중간 글자 ' + correction.at);
  assert.deepEqual(readdirSync(join(dir, 'helper')).filter((name) => !name.startsWith('helper-')), [], '도우미 말고는 남기지 않는다');
});
