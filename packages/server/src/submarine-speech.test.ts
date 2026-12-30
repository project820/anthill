import assert from 'node:assert/strict';
import test from 'node:test';
import type { SpeechLocale } from '@aflow/core';
import { SpeechStream, type SpeechEvent, type VoiceText } from './submarine-speech.ts';

const RATE = 16;
function sound(ms: number, level: (ms: number) => number) {
  const pcm = Buffer.alloc(ms * RATE * 2);
  for (let i = 0; i < pcm.length; i += 2) pcm.writeInt16LE(Math.round(Math.sin(i * 0.37) * level(i / 2 / RATE) * 32767), i);
  return pcm;
}
/** A hum that never changes. room is the one behind everything else. */
const hum = (ms: number, level: number) => sound(ms, () => level), quiet = (ms: number) => hum(ms, 0.001);
/** Syllables: a voice falls to the sound of the room between them, a hum does not. */
const voice = (ms: number, room = 0.001) => sound(ms, (at) => at % 240 < 180 ? 0.2 : room);
const words = (text: string): VoiceText => ({ text, words: text.split(' ').filter(Boolean).map((one, i) => ({ text: one, from: 300 + i * 200, to: 500 + i * 200 })) });

/** say: what the recogniser makes of so many milliseconds of sound. */
function setup(say: (ms: number, call: number) => string | Promise<string>, locale?: SpeechLocale) {
  const events: SpeechEvent[] = [];
  let calls = 0;
  const stream = new SpeechStream(async (pcm) => words(await say(pcm.length / 2 / RATE, calls++)), (event) => events.push(event), undefined, locale);
  const feed = async (...parts: Buffer[]) => {
    const all = Buffer.concat(parts);
    for (let at = 0; at < all.length; at += 3200) { stream.push(all.subarray(at, at + 3200)); await stream.settled(); }
  };
  return { stream, events, feed, types: () => events.map((event) => event.type), calls: () => calls };
}

test('말이 끝나기 전에 중간 글자를 내고, 침묵 뒤 확정하고, 다음 발화를 이어서 듣는다', async () => {
  const s = setup((ms) => ms < 1100 ? '이거.' : '이거 이름을 바꿔줘.');
  await s.feed(quiet(500), voice(700));
  assert.deepEqual(s.types(), ['start', 'partial']);
  const [start, partial] = s.events as [Extract<SpeechEvent, { type: 'start' }>, Extract<SpeechEvent, { type: 'partial' }>];
  assert.ok(Math.abs(start.at - 500) <= 60, String(start.at));
  assert.equal(partial.text, '이거');
  assert.equal(partial.words[0].text, '이거');
  await s.feed(voice(800), quiet(900));
  const heard = s.events.at(-1)!;
  assert.ok(heard.type === 'heard' && heard.text === '이거 이름을 바꿔줘.');
  assert.deepEqual(s.types().slice(-2), ['end', 'heard']);
  await s.feed(voice(1000), quiet(900));
  assert.deepEqual([...new Set(s.events.map((event) => event.utterance))], [1, 2]);
  assert.equal(s.types().filter((type) => type === 'heard').length, 2);
});

test('중간 글자는 바뀔 때만 번호를 올려 보내고 굳은 낱말 수를 알린다', async () => {
  const s = setup((ms) => ms < 700 ? '이건' : ms < 1100 ? '이거 이름' : '이거 이름을 바꿔');
  await s.feed(voice(2000));
  const partials = s.events.filter((event) => event.type === 'partial');
  assert.deepEqual(partials.map(({ rev, text, settled }) => [rev, text, settled]), [[1, '이건', 0], [2, '이거 이름', 0], [3, '이거 이름을 바꿔', 1]]);
});

test('짧은 쉼은 발화를 끊지 않고, 덜 끝난 말은 더 기다린다', async () => {
  const s = setup(() => '입금 확인 추가해줘');
  await s.feed(voice(600), quiet(400), voice(600));
  assert.ok(!s.types().includes('end'));
  const open = setup(() => '입금 확인 뒤에');
  await open.feed(voice(800), quiet(900));
  assert.ok(!open.types().includes('end'));
  await open.feed(quiet(500));
  assert.equal(open.types().at(-1), 'heard');
});

test('새 대상을 이미 말한 "거기 말고"는 더 기다리지 않는다', async () => {
  for (const [text, done] of [['아니 여기, 거기 말고.', true], ['이걸로 저거 말고', true], ['아니 거기 말고', false], ['저거 말고', false]] as const) {
    const s = setup(() => text);
    await s.feed(voice(800), quiet(900));
    assert.equal(s.types().includes('heard'), done, text);
  }
});

test('한국어가 섞여 들려도 외국어 음성 입력의 구간 길이는 한국어 문법을 따르지 않는다', async () => {
  const other = setup(() => 'Rename the node 뒤에', 'en-US');
  await other.feed(voice(800), quiet(900));
  assert.equal(other.types().at(-1), 'heard');
  const heard = other.events.at(-1);
  assert.ok(heard?.type === 'heard' && heard.text === 'Rename the node 뒤에');
});

test('말이 아닌 소리는 확정하지 않고, 계속되는 소음에는 다시 반응하지 않는다', async () => {
  const s = setup(() => '');
  await s.feed(quiet(300), voice(100), quiet(1000));
  assert.deepEqual(s.types(), ['start', 'end', 'nothing']);
  await s.feed(hum(8000, 0.03));
  assert.ok(s.types().filter((type) => type === 'start').length <= 3, s.types().join());
  assert.ok(!s.types().includes('heard'));
});

test('말 뒤에 소음이 이어져도 확정한다', async () => {
  const s = setup(() => '거기 말고 여기.');
  await s.feed(voice(1000), hum(1100, 0.05));
  assert.equal(s.types().at(-1), 'heard');
});

test('켜자마자 배경 소음이 있어도 두 문장을 나누고 제때 확정한다', async () => {
  // 20 and 10 dB below the voice.
  for (const room of [0.02, 0.063]) {
    const s = setup(() => '입금 확인 추가해줘');
    await s.feed(hum(1000, room), voice(1200, room), hum(800, room));
    assert.deepEqual([s.types().filter((type) => type !== 'partial'), room], [['start', 'end', 'heard'], room]);
    await s.feed(hum(200, room), voice(1200, room), hum(800, room));
    assert.equal(s.types().filter((type) => type === 'heard').length, 2);
    assert.ok(s.events.every((event) => event.type !== 'start' || Math.abs(event.at - (event.utterance === 1 ? 1000 : 3200)) <= 60), JSON.stringify(s.events));
  }
});

test('소음 속에서 켜자마자 말해도 듣고, 소음만으로는 발화를 만들지 않는다', async () => {
  const s = setup(() => '입금 확인 추가해줘');
  await s.feed(voice(1200, 0.02), hum(800, 0.02));
  assert.equal(s.types().at(-1), 'heard');
  for (const room of [0.004, 0.02, 0.04]) {
    const only = setup(() => '없는 말');
    await only.feed(hum(6000, room));
    assert.deepEqual(only.types(), [], String(room));
  }
});

test('조용할 때 켜자마자 한 말도 첫 소리부터 넘긴다', async () => {
  const sizes: number[] = [];
  const s = setup((ms) => { sizes.push(ms); return '거기 말고 여기'; });
  await s.feed(voice(900));
  const start = s.events[0];
  assert.ok(start.type === 'start' && start.at === 0, JSON.stringify(start));
  assert.ok(s.types().includes('partial'));
  assert.equal(sizes.at(-1)! % 100, 0);
  assert.ok(sizes[0] <= 500 && sizes.at(-1)! >= 800, sizes.join());
});

test('쉬지 않고 말해도 한 발화가 끝없이 길어지지 않는다', async () => {
  let longest = 0;
  const s = setup((ms, call) => { longest = Math.max(longest, ms); return '말 ' + call; });
  await s.feed(voice(40000));
  assert.ok(longest <= 25500, String(longest));
  assert.ok(s.types().includes('heard'));
});

test('인식이 밀리면 중간 글자를 건너뛰고 최신 소리로 한 번에 하나만 한다', async () => {
  let running = 0, most = 0;
  const release: (() => void)[] = [], events: SpeechEvent[] = [], sizes: number[] = [];
  const stream = new SpeechStream(async (pcm) => {
    most = Math.max(most, ++running); sizes.push(pcm.length);
    await new Promise<void>((resolve) => release.push(resolve));
    running--; return words('말');
  }, (event) => events.push(event));
  const long = voice(3000);
  for (let i = 0; i < 30; i++) stream.push(long.subarray(i * 3200, (i + 1) * 3200));
  assert.equal(sizes.length, 1);
  release.shift()!(); await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(sizes.length, 2);
  assert.equal(sizes[1], 3000 * RATE * 2);
  assert.equal(most, 1);
});

test('멈춘 뒤에는 늦은 인식 결과도 사건이 되지 않는다', async () => {
  let answer!: (text: string) => void;
  const s = setup(() => new Promise<string>((resolve) => { answer = resolve; }));
  for (let i = 0; i < 8; i++) s.stream.push(voice(100));
  const before = s.events.length;
  s.stream.stop(); answer('늦은 말'); await new Promise((resolve) => setTimeout(resolve, 0));
  s.stream.push(voice(1000));
  assert.equal(s.events.length, before);
});

test('인식기가 실패하면 다음 소리에서 알린다', async () => {
  const s = setup(() => { throw new Error('실패'); });
  await assert.rejects(async () => { await s.feed(voice(1000)); }, /실패/);
});

test('글자가 없는 초안은 중간에도 끝에도 말이 아니다', async () => {
  const s = setup((ms) => ms < 1100 ? '.' : ' … ');
  await s.feed(quiet(500), voice(1000), quiet(900));
  assert.deepEqual(s.types(), ['start', 'end', 'nothing']);
});
