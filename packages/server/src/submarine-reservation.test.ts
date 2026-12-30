import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { SpeechLocale } from '@aflow/core';
import extra from '../../core/src/locales/speech-extra.ts';
import type { runProcess } from './process.ts';
import { appleVoice, SubmarineVoice, type VoiceState } from './submarine-voice.ts';

const missing: VoiceState = { ready: false, code: 'model', reason: 'fixture' };
const ready: VoiceState = { ready: true };
const candidates = (state: VoiceState) => !state.ready && state.code === 'reservation' ? state.releasable : undefined;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const result = new Promise<T>((done) => { resolve = done; });
  return { result, resolve };
}

test('Swift는 설치에서만 예약하고 해제 경로에서만 한 건의 예약을 푼다', async () => {
  const swift = await readFile(new URL('./submarine-voice.swift', import.meta.url), 'utf8');
  const install = swift.slice(swift.indexOf('static func install('), swift.indexOf('static func available('));
  const release = swift.slice(swift.indexOf('static func release('), swift.indexOf('static func hear('));
  assert.match(install, /guard before.code == "model"[\s\S]+AssetInventory\.reserve\(locale:/);
  assert.match(release, /guard snapshot.blocked, snapshot.available.contains\(selected\)[\s\S]+AssetInventory\.release\(reservedLocale: chosen\)/);
  assert.doesNotMatch(swift.replace(install, ''), /AssetInventory\.reserve\(|downloadAndInstall\(/);
  assert.doesNotMatch(swift.replace(release, ''), /AssetInventory\.release\(/);
});

async function inventory() {
  const dir = await mkdtemp(join(tmpdir(), 'anthill-mock-reservations-'));
  const reserved = new Map([['ko-KR', 'ko-KR'], ['en-US', 'en-US'], ['de-DE', 'de-DE']]);
  const installed = new Set(['ko-KR']), downloading = new Set<string>();
  const installs: string[] = [], releases: [string, string][] = [];
  const state = (locale: string) => installed.has(locale) ? ready : missing;
  const full = (locale: string) => reserved.size >= 5 && !reserved.has(locale) && !installed.has(locale);
  const run: typeof runProcess = async ([program, action, locale, ...tags]) => {
    const done = (value: unknown) => ({ code: 0, started: true, stdout: JSON.stringify(value), stderr: '' });
    if (program.endsWith('/xcode-select')) return done(true);
    if (program.endsWith('/xcrun')) { await writeFile(tags.at(-1)!, 'fixture'); return done(true); }
    switch (action) {
      case 'check': return done(state(locale));
      case 'install': {
        installs.push(locale);
        if (installed.has(locale)) return done(ready);
        if (full(locale)) return done({ ready: false, code: 'reservation' });
        const acquired = reserved.has(locale) ? undefined : locale === 'ja-JP' ? 'ja-Jpan-JP' : locale;
        if (acquired) reserved.set(locale, acquired);
        installed.add(locale);
        return done({ ready: true, acquired });
      }
      case 'reservations': {
        const available = [...reserved].filter(([locale, tag]) => tags.includes(tag) && !downloading.has(locale));
        return done({ blocked: full(locale), reserved: [...reserved.values()], available: available.map(([, tag]) => tag) });
      }
      case 'release': {
        const selection = [...reserved].find(([, tag]) => tag === tags[0]);
        if (!full(locale) || !selection || downloading.has(selection[0])) return done(false);
        releases.push([locale, selection[1]]);
        reserved.delete(selection[0]);
        return done(true);
      }
      default: throw new Error('Unexpected mock action ' + action);
    }
  };
  return { reserved, installed, downloading, installs, releases, make: () => new SubmarineVoice(appleVoice(dir, { supported: true, run })) };
}

test('한도 실패 이후 조회와 해제에는 이번 실행에서 새로 확보한 예약만 사용한다', async () => {
  const { make, reserved, installed, downloading, installs, releases } = await inventory();
  const voice = make();
  await voice.install('ko-KR');  // Already installed before Anthill.
  await voice.install('en-US');  // An existing reservation, although the asset was missing.
  await voice.install('ja-JP');
  await voice.install('es-ES');
  assert.equal((await voice.state('fr-FR') as { code: string }).code, 'model');
  assert.equal(await voice.releaseReservation('fr-FR', 'ja-JP'), false);
  assert.deepEqual(candidates(await voice.install('fr-FR')), ['ja-JP', 'es-ES']);
  downloading.add('es-ES');
  assert.deepEqual(candidates(await voice.state('fr-FR')), ['ja-JP']);
  for (const selected of ['ko-KR', 'en-US', 'es-ES', 'fr-FR'] as const) {
    assert.equal(await voice.releaseReservation('fr-FR', selected), false);
  }
  assert.equal(await voice.releaseReservation('zh-TW', 'ja-JP'), false);
  assert.equal(await voice.releaseReservation('fr-FR', 'ja-JP'), true);
  assert.equal(await voice.releaseReservation('fr-FR', 'ja-JP'), false);
  assert.deepEqual(releases, [['fr-FR', 'ja-Jpan-JP']]);
  assert.deepEqual([...reserved.keys()], ['ko-KR', 'en-US', 'de-DE', 'es-ES']);
  assert.equal(installed.has('ja-JP'), true);
  assert.equal(installs.filter((locale) => locale === 'fr-FR').length, 1);
  assert.equal((await voice.state('fr-FR') as { code: string }).code, 'model');
});

test('새 설치 대상, 바뀐 Apple 예약, 서버 재시작에서는 이전 해제 근거를 사용하지 않는다', async () => {
  const { make, reserved, releases } = await inventory();
  const voice = make();
  await voice.install('ja-JP');
  await voice.install('es-ES');
  assert.deepEqual(candidates(await voice.install('fr-FR')), ['ja-JP', 'es-ES']);
  assert.deepEqual(candidates(await voice.install('zh-HK')), ['ja-JP', 'es-ES']);
  assert.equal(await voice.releaseReservation('fr-FR', 'ja-JP'), false);
  reserved.set('ja-JP', 'ja-JP');
  assert.equal(await voice.releaseReservation('zh-HK', 'ja-JP'), false);
  reserved.set('ja-JP', 'ja-Jpan-JP');
  assert.deepEqual(candidates(await voice.state('zh-HK')), ['es-ES']);
  const restarted = make();
  assert.deepEqual(candidates(await restarted.install('zh-HK')), []);
  assert.equal(await restarted.releaseReservation('zh-HK', 'es-ES'), false);
  assert.deepEqual(releases, []);
});

test('듣기를 준비하거나 사용 중인 지역과 설치 중인 지역은 해제 후보에서 빠진다', async () => {
  const preparing = deferred<VoiceState>(), downloading = deferred<VoiceState>();
  const offer: VoiceState = { ready: false, code: 'reservation', reason: 'fixture', releasable: ['ja-JP', 'es-ES'] };
  const voice = new SubmarineVoice({
    state: (locale) => locale === 'ja-JP' ? preparing.result : Promise.resolve(offer),
    open: () => ({ hear: async () => ({ text: '', words: [] }), close() {} }),
    install: (locale) => locale === 'es-ES' ? downloading.result : Promise.resolve(offer),
    releaseReservation: async () => { assert.fail('A resource in use reached the release operation'); },
  });
  const listen = voice.start('fixture-seat', 'ja-JP'), install = voice.install('es-ES');
  assert.deepEqual(candidates(await voice.state('fr-FR')), []);
  assert.equal(await voice.releaseReservation('fr-FR', 'ja-JP'), false);
  preparing.resolve(ready);
  await listen;
  assert.deepEqual(candidates(await voice.state('fr-FR')), []);
  assert.equal(await voice.releaseReservation('fr-FR', 'ja-JP'), false);
  assert.equal(await voice.releaseReservation('fr-FR', 'es-ES'), false);
  voice.end('fixture-seat');
  downloading.resolve(ready);
  await install;
  assert.deepEqual(candidates(await voice.state('fr-FR')), ['ja-JP', 'es-ES']);
});

test('해제 중에는 중복 해제와 같은 지역의 듣기 또는 설치를 시작하지 않는다', async () => {
  const done = deferred<boolean>(), entered = deferred<void>();
  const calls: [SpeechLocale, SpeechLocale][] = [];
  const voice = new SubmarineVoice({
    state: async () => ({ ready: false, code: 'reservation', reason: 'fixture', releasable: ['ja-JP'] }),
    open: () => assert.fail('A release region reached the microphone'),
    install: async () => assert.fail('An overlapping installation reached the engine'),
    releaseReservation: async (desired, selected) => { calls.push([desired, selected]); entered.resolve(); return done.result; },
  });
  const first = voice.releaseReservation('fr-FR', 'ja-JP');
  await entered.result;
  assert.equal(await voice.releaseReservation('fr-FR', 'ja-JP'), false);
  await assert.rejects(voice.start('fixture-seat', 'ja-JP'), { message: Object.keys(extra)[0] });
  assert.equal((await voice.install('ja-JP') as { code: string }).code, 'releasing');
  done.resolve(true);
  assert.equal(await first, true);
  assert.deepEqual(calls, [['fr-FR', 'ja-JP']]);
});

test('예약 해제 직전 요청 권한이 사라지면 설치와 예약 상태를 모두 유지한다', async () => {
  const { make, releases, reserved, installs } = await inventory();
  const voice = make();
  await voice.install('ja-JP');
  await voice.install('es-ES');
  assert.deepEqual(candidates(await voice.install('fr-FR')), ['ja-JP', 'es-ES']);
  const planned = [...installs];
  let checks = 0;
  assert.equal(await voice.releaseReservation('fr-FR', 'ja-JP', () => ++checks < 2), false);
  assert.ok(checks >= 2);
  assert.deepEqual(releases, []);
  assert.deepEqual(installs, planned);
  assert.ok(reserved.has('ja-JP'));
});
