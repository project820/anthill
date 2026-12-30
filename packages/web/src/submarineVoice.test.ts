import assert from 'node:assert/strict';
import test from 'node:test';
import type { SpeechLocale } from '@aflow/core';
import { getAppLocale, getSpeechChoice, setAppLocale, setSpeechLocale } from './i18n.ts';
import { openMicrophone, pcm16, type Microphone } from './submarineAudio.ts';
import { createSubmarineVoice, voiceTransport, VoiceError, type SpeechEvent, type VoiceTransport } from './submarineVoice.ts';

const tick = async (n = 4) => { for (let i = 0; i < n; i++) await new Promise((resolve) => setTimeout(resolve, 0)); };
const loud = (ms = 100) => new Float32Array(ms * 16).fill(0.25);

function setup(over: Partial<VoiceTransport> = {}, open?: () => Promise<void>) {
  const calls: string[] = [], said: [string, any][] = [], sizes: number[] = [];
  let feed!: (samples: Float32Array) => void, lose!: () => void, time = 1000, next: SpeechEvent[] = [], takes = 0;
  const transport: VoiceTransport = {
    state: async () => ({ ready: true }),
    start: async () => { calls.push('start'); return { id: 'v' + ++takes, sampleRate: 16000 }; },
    send: async (id, seq, pcm) => { calls.push('send ' + id + ' ' + seq); sizes.push(pcm.length); return next.splice(0); },
    cancel: (id) => { calls.push('cancel ' + id); }, ...over,
  };
  const note = (name: string) => (event: unknown) => { said.push([name, event]); };
  const voice = createSubmarineVoice({
    transport, now: () => time, onSpeechStart: note('start'), onPartial: note('partial'), onSpeechEnd: note('end'), onHeard: note('heard'), onNothing: note('nothing'),
    openMicrophone: async (onSamples, onLost): Promise<Microphone> => {
      calls.push('mic'); feed = onSamples; lose = onLost;
      await open?.();
      return { mute: (on) => { calls.push('mute ' + on); }, release: () => { calls.push('release'); } };
    },
  });
  return { voice, calls, said, sizes, feed: async (samples = loud()) => { time += samples.length / 16; feed(samples); await tick(); }, raw: (samples: Float32Array) => feed(samples),
    lose: () => lose(), at: (ms: number) => { time = ms; }, answer: (...events: SpeechEvent[]) => { next = events; }, names: () => said.map(([name]) => name) };
}
const partial = (utterance: number, text = '이거 이름'): SpeechEvent => ({ type: 'partial', utterance, rev: 1, text, words: [{ text: '이거', from: 20, to: 60 }], settled: 1, from: 20, to: 90 });
const heard = (utterance: number, text = '이거 이름을 바꿔줘.'): SpeechEvent => ({ type: 'heard', utterance, text, words: [{ text: '이거', from: 20, to: 60 }], from: 20, to: 90, by: 'draft' });

test('소리 값은 16비트로 바뀌고 범위를 넘지 않는다', () => {
  assert.deepEqual([...pcm16([new Float32Array([0, 1, -1]), new Float32Array([2, -2, 0.5])])], [0, 32767, -32768, 32767, -32768, 16384]);
});

test('한 번 켜면 단추 없이 말하는 도중의 글자와 확정 글자가 발화마다 온다', async () => {
  const s = setup();
  await s.voice.start();
  assert.deepEqual([s.voice.view().phase, s.voice.view().speaking], ['on', false]);
  s.answer({ type: 'start', utterance: 1, at: 10 }, partial(1));
  await s.feed();
  assert.deepEqual([s.voice.view().speaking, s.voice.view().partial], [true, '이거 이름']);
  assert.deepEqual(s.said[1], ['partial', { utterance: 1, rev: 1, text: '이거 이름', settled: 1, startedAt: 1020, endedAt: 1090, words: [{ text: '이거', from: 1020, to: 1060 }] }]);
  s.answer({ type: 'end', utterance: 1, at: 90 }, heard(1), { type: 'start', utterance: 2, at: 150 }, { type: 'nothing', utterance: 2 });
  await s.feed();
  assert.deepEqual(s.names(), ['start', 'partial', 'end', 'heard', 'start', 'nothing']);
  assert.equal(s.voice.view().phase, 'on');
  assert.deepEqual([s.voice.view().speaking, s.voice.view().partial], [false, '']);
  assert.deepEqual(s.calls, ['mic', 'start', 'send v1 0', 'send v1 1']);
});

test('확정한 모델과 추정한 낱말 시각을 그대로 알린다', async () => {
  const s = setup(), model = { name: 'nano', version: 1 };
  await s.voice.start();
  assert.equal(s.voice.view().model, undefined);
  s.answer({ type: 'start', utterance: 1, at: 10 }, { ...heard(1), by: 'final', model, words: [{ text: '이거', from: 20, to: 60, about: true }] } as SpeechEvent);
  await s.feed();
  assert.deepEqual([s.said[1][1].by, s.said[1][1].model, s.said[1][1].words], ['final', model, [{ text: '이거', from: 1020, to: 1060, about: true }]]);
  assert.deepEqual(s.voice.view().model, model);
  s.answer({ type: 'start', utterance: 2, at: 60 }, heard(2)); await s.feed();
  assert.deepEqual([s.said.at(-1)![1].by, s.voice.view().model], ['draft', undefined]);
});

test('응답을 기다리는 동안의 소리는 모아서 순서대로 하나씩 보낸다', async () => {
  let go!: () => void;
  const s = setup({}), sent: [number, number][] = [];
  const slow = setup({ send: async (_, seq, pcm) => { sent.push([seq, pcm.length]); if (!seq) await new Promise<void>((resolve) => { go = resolve; }); return []; } });
  await slow.voice.start();
  await slow.feed(loud(50));
  assert.deepEqual(sent, []);
  await slow.feed(loud(50)); await slow.feed(); await slow.feed();
  assert.deepEqual(sent, [[0, 1600]]);
  go(); await tick();
  assert.deepEqual(sent, [[0, 1600], [1, 3200]]);
  s.voice.dispose(); slow.voice.dispose();
});

test('중지하면 바로 마이크를 놓고, 늦은 응답은 어떤 콜백도 부르지 않으며 저절로 켜지지 않는다', async () => {
  let answer!: (events: SpeechEvent[]) => void, signal: AbortSignal | undefined;
  const s = setup({ send: (_, __, ___, given) => { signal = given; return new Promise((resolve) => { answer = resolve; }); } });
  await s.voice.start(); await s.feed();
  s.voice.cancel();
  assert.equal(s.voice.view().phase, 'off');
  assert.equal(signal?.aborted, true);
  assert.deepEqual(s.calls.slice(-2), ['release', 'cancel v1']);
  answer([partial(1), heard(1)]); await tick();
  await s.feed();
  assert.deepEqual(s.said, []);
  assert.equal(s.calls.filter((call) => call === 'start').length, 1);
});

test('한 응답 안에서 중지하면 뒤따르는 사건도 버린다', async () => {
  const calls: string[] = [];
  let feed!: (samples: Float32Array) => void;
  const voice = createSubmarineVoice({
    transport: { state: async () => ({ ready: true }), start: async () => ({ id: 'v1', sampleRate: 16000 }), send: async () => [partial(1), heard(1)], cancel: () => {} },
    openMicrophone: async (onSamples) => { feed = onSamples; return { mute() {}, release() {} }; },
    onPartial: () => { calls.push('partial'); voice.cancel(); }, onHeard: () => { calls.push('heard'); },
  });
  await voice.start(); feed(loud()); await tick();
  assert.deepEqual(calls, ['partial']);
});

test('마이크 허용을 묻는 동안 중지하면 뒤늦게 열린 마이크를 놓는다', async () => {
  let allow!: () => void;
  const s = setup({}, () => new Promise((resolve) => { allow = resolve; }));
  const starting = s.voice.start(); await tick();
  s.voice.cancel(); allow(); await starting;
  assert.deepEqual(s.calls, ['mic', 'release']);
  assert.equal(s.voice.view().phase, 'off');
});

test('시작을 거듭 불러도 한 번만 연다', async () => {
  const s = setup();
  await Promise.all([s.voice.start(), s.voice.start()]); await s.voice.start();
  assert.deepEqual(s.calls, ['mic', 'start']);
});

test('음소거하면 하던 발화를 버리고 소리를 보내지 않으며, 풀면 발화 번호를 이어 간다', async () => {
  const s = setup();
  await s.voice.start();
  s.answer({ type: 'start', utterance: 1, at: 10 }, partial(1)); await s.feed();
  s.voice.mute(true);
  assert.deepEqual([s.voice.view().muted, s.voice.view().speaking, s.voice.view().partial, s.voice.view().phase], [true, false, '', 'on']);
  assert.deepEqual(s.said.at(-1), ['nothing', { utterance: 1 }]);
  await s.feed();
  assert.equal(s.calls.filter((call) => call.startsWith('send')).length, 1);
  assert.ok(s.calls.includes('mute true') && s.calls.includes('cancel v1') && !s.calls.includes('release'));
  s.voice.mute(false); await tick();
  s.answer({ type: 'start', utterance: 1, at: 10 }); await s.feed();
  assert.deepEqual(s.said.at(-1)![1].utterance, 2);
  assert.equal(s.voice.view().muted, false);
});

test('지원하지 않으면 마이크를 열지 않고, 거절·없음·끊김은 이유를 말한다', async () => {
  const none = setup({ state: async () => ({ ready: false, code: 'model', reason: '이 Mac에 한국어 음성 모델이 없습니다.' }) });
  await none.voice.start();
  assert.deepEqual(none.calls, []);
  assert.equal(none.voice.view().code, 'model');
  assert.match(none.voice.view().notice!, /한국어 음성 모델이 없습니다.*글로 입력/);
  for (const [name, words] of [['NotAllowedError', /마이크 사용이 허용되지/], ['NotFoundError', /마이크를 찾지/], ['NotReadableError', /다른 앱/]] as const) {
    const s = setup({}, async () => { throw new DOMException('x', name); });
    await s.voice.start();
    assert.match(s.voice.view().notice!, words);
    assert.deepEqual(s.calls, ['mic'], '동의를 기다리는 동안 서버에서 만료될 듣기를 먼저 열지 않는다');
  }
  const s = setup();
  await s.voice.start(); s.lose();
  assert.equal(s.voice.view().phase, 'off');
  assert.match(s.voice.view().notice!, /끊/);
});

test('인식이 끊기면 하던 발화만 버리고 한 번 다시 잇고, 곧바로 또 끊기면 끈다', async () => {
  let fail = false;
  const s = setup();
  const send = async () => { if (fail) { fail = false; throw new VoiceError('음성 듣기가 끝났습니다.', 409); } return [{ type: 'start', utterance: 1, at: 0 }] as SpeechEvent[]; };
  const t = setup({ send });
  await t.voice.start(); await t.feed();
  fail = true; await t.feed();
  assert.equal(t.voice.view().phase, 'on');
  assert.match(t.voice.view().notice!, /다시 말해/);
  assert.deepEqual(t.said.map(([name, event]) => name + event.utterance), ['start1', 'nothing1']);
  await t.feed();
  assert.deepEqual(t.said.at(-1)![1].utterance, 2);
  assert.equal(t.voice.view().notice, undefined);
  fail = true; await t.feed();
  assert.equal(t.voice.view().phase, 'off');
  assert.equal(t.calls.filter((call) => call === 'mic').length, 1);
  s.voice.dispose();
});

test('세션이 끝났거나 공유된 보드면 다시 잇지 않고 끈다', async () => {
  for (const [status, code] of [[403, undefined], [409, 'shared'], [409, 'stale_session']] as const) {
    const s = setup({ send: async () => { throw new VoiceError('음성 듣기가 끝났습니다.', status, code); } });
    await s.voice.start(); await s.feed();
    assert.equal(s.voice.view().phase, 'off', code);
    assert.equal(s.calls.filter((call) => call === 'start').length, 1);
  }
});

test('공유 오류 안내는 화면 언어로 표시하고 요청은 설정한 음성 지역을 보낸다', async (t) => {
  const before = getAppLocale(), speech = getSpeechChoice();
  t.after(() => { setAppLocale(before); setSpeechLocale(speech); });
  setAppLocale('fr');
  setSpeechLocale('zh-HK');
  const transport = voiceTransport({ actor: '나', token: 'key' }, () => 's1', async (url, init) => {
    const headers = new Headers(init?.headers);
    assert.equal(headers.get('x-anthill-locale'), 'fr');
    assert.equal(headers.get('x-anthill-speech'), 'zh-HK');
    if (String(url).endsWith('/state')) return Response.json({ ready: true });
    if (String(url).endsWith('/start')) return Response.json({ id: 'v1', sampleRate: 16000 });
    return Response.json({ code: 'shared', error: '공유 중인 보드에서는 서브마린을 쓸 수 없습니다.' }, { status: 409 });
  });
  const s = setup(transport);
  await s.voice.start(); await s.feed();
  assert.equal(s.voice.view().code, 'shared');
  assert.equal(s.voice.view().notice, 'Submarine est indisponible sur les tableaux partagés. Saisissez votre texte au clavier.');
});

test('a failed voice readiness notice follows display changes without a new capture', async (t) => {
  const previous = getAppLocale();
  t.after(() => setAppLocale(previous));
  setAppLocale('en');
  let checks = 0;
  const transport = voiceTransport({ actor: 'fixture', token: '' }, () => 's1', async () => {
    checks++;
    return Response.json({ ready: false, code: 'model', reason: '이 Mac에 선택한 음성 모델이 설치되어 있지 않습니다.' });
  }, () => 'en-US');
  const s = setup(transport);
  await s.voice.start();
  const english = s.voice.view().notice;
  assert.equal(english, 'The selected speech model is not installed on this Mac. Type instead.');
  setAppLocale('fr');
  const french = s.voice.view().notice;
  assert.equal(french, 'Le modèle de reconnaissance vocale choisi n’est pas installé sur ce Mac. Saisissez votre texte au clavier.');
  assert.equal(checks, 1);
  assert.deepEqual(s.calls, []);
});

for (const phase of ['initial start', 'locale change'] as const) {
  test('reconnect rechecks pending readiness once after a 502 during ' + phase, async () => {
    let locale: SpeechLocale = 'ko-KR', checks = 0;
    let respond!: (response: Response) => void, finishRetry!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => { respond = resolve; });
    const retry = new Promise<Response>((resolve) => { finishRetry = resolve; });
    const stateLocales: string[] = [], started: string[] = [];
    const transport = voiceTransport({ actor: 'fixture', token: '' }, () => 's1', async (url, init) => {
      const path = String(url), region = new Headers(init?.headers).get('x-anthill-speech')!;
      if (path.endsWith('/state')) {
        stateLocales.push(region);
        if (phase === 'locale change' && region === 'ko-KR') return Response.json({ ready: true });
        if (++checks === 1) return pending;
        return retry;
      }
      if (path.endsWith('/start')) {
        started.push(region);
        return Response.json({ id: 'v1', sampleRate: 16000 });
      }
      return Response.json({ cancelled: true });
    }, () => locale);
    const s = setup(transport);
    if (phase === 'locale change') {
      await s.voice.start();
      locale = 'ja-JP';
    }
    const opening = phase === 'initial start' ? s.voice.start() : s.voice.reset!();
    const reconnect = [s.voice.recheckReadiness!(), s.voice.recheckReadiness!()];
    const before = phase === 'initial start' ? ['ko-KR'] : ['ko-KR', 'ja-JP'];
    assert.deepEqual(stateLocales, before);
    respond(Response.json({ error: '서버에 연결할 수 없습니다.' }, { status: 502 }));
    await opening;
    assert.deepEqual(stateLocales, [...before, locale]);

    reconnect.push(s.voice.recheckReadiness!());
    finishRetry(Response.json(phase === 'initial start' ? { ready: true } : {
      ready: false, code: 'model', reason: '이 Mac에 선택한 음성 모델이 설치되어 있지 않습니다.',
    }));
    await Promise.all(reconnect);
    assert.deepEqual(stateLocales, [...before, locale]);
    assert.deepEqual([s.voice.view().phase, s.voice.view().code], ['off', phase === 'initial start' ? undefined : 'model']);
    assert.deepEqual(started, phase === 'initial start' ? [] : ['ko-KR']);
    assert.deepEqual(s.calls, phase === 'initial start' ? [] : ['mic', 'release']);
  });
}

test('a reconnect preserves the microphone permission denial', async () => {
  let checks = 0;
  const s = setup({ state: async () => { checks++; return { ready: true }; } }, async () => {
    throw new DOMException('', 'NotAllowedError');
  });
  await s.voice.start();
  const notice = s.voice.view().notice;
  assert.match(notice!, /마이크 사용이 허용되지/);

  await s.voice.recheckReadiness!();

  assert.equal(s.voice.view().notice, notice);
  assert.equal(checks, 1);
  assert.deepEqual(s.calls, ['mic']);
});

test('인식이 오래 밀리면 쌓지 않고 다시 잇는다', async () => {
  const s = setup({ send: () => new Promise(() => {}) });
  await s.voice.start();
  for (let i = 0; i < 60; i++) s.raw(loud());
  await tick();
  assert.deepEqual(s.calls, ['mic', 'start', 'cancel v1', 'start']);
  assert.equal(s.voice.view().phase, 'on');
});

test('음량 표시는 눈에 띄게 바뀔 때만 다시 그린다', async () => {
  const s = setup();
  await s.voice.start();
  let drawn = 0;
  s.voice.subscribe(() => { drawn++; });
  for (let i = 0; i < 10; i++) await s.feed();
  assert.equal(drawn, 1);
  assert.ok(s.voice.view().level > 0);
});

test('요청은 앤트힐 서버로만 가고 신원, 세션, 순서를 담는다', async () => {
  const sent: { url: string; init: RequestInit }[] = [];
  let answer: Response = Response.json({ ready: true }), session: string | undefined = 's1';
  const transport = voiceTransport({ actor: '나', token: 'key' }, () => session, async (url, init) => { sent.push({ url: String(url), init: init! }); return answer; }, () => 'ja-JP');
  assert.deepEqual(await transport.state(), { ready: true });
  answer = Response.json({ events: [heard(1)] });
  const pcm = new Int16Array([1, -2]);
  assert.deepEqual(await transport.send('v/1', 3, pcm, new AbortController().signal), [heard(1)]);
  assert.deepEqual(sent.map((one) => one.url), ['/api/submarine/voice/state', '/api/submarine/voice/v%2F1/audio?seq=3']);
  const headers = sent[1].init.headers as Headers;
  assert.deepEqual(['x-submarine-session', 'x-anthill-desktop', 'x-human-token', 'content-type', 'x-anthill-speech'].map((name) => headers.get(name)), ['s1', '1', 'key', 'application/octet-stream', 'ja-JP']);
  assert.equal(sent[1].init.body, pcm);
  answer = Response.json({ error: '이 Mac에 한국어 음성 모델이 없습니다.' }, { status: 503 }); session = undefined;
  await assert.rejects(transport.start(new AbortController().signal), (error: unknown) => error instanceof VoiceError && error.status === 503 && /한국어 음성 모델/.test(error.message));
});

test('지역 또는 좌석이 바뀌면 이전 캡처를 닫고 늦게 돌아온 발화를 버린다', async () => {
  for (const change of ['locale', 'seat']) {
    let locale: SpeechLocale = 'zh-HK', seat = 's1';
    let late!: (response: Response) => void;
    const awaiting = new Promise<Response>((resolve) => { late = resolve; });
    const sent: [string, string | null, string | null][] = [];
    let starts = 0;
    const transport = voiceTransport({ actor: '나', token: 'key' }, () => seat, async (url, init) => {
      const path = String(url), headers = new Headers(init?.headers);
      sent.push([path.split('/voice')[1], headers.get('x-submarine-session'), headers.get('x-anthill-speech')]);
      if (path.endsWith('/state')) return Response.json({ ready: true });
      if (path.endsWith('/start')) return Response.json({ id: 'v' + ++starts, sampleRate: 16000 });
      if (path.includes('/v1/audio')) return awaiting;
      return Response.json({ events: [] });
    }, () => locale);
    const s = setup(transport);
    await s.voice.start();
    await s.feed();
    if (change === 'locale') locale = 'zh-TW'; else seat = 's2';
    late(Response.json({ events: [{ type: 'start', utterance: 1, at: 0 }, heard(1, '前一次的發言')] }));
    await tick();
    assert.deepEqual(s.said, []);
    assert.equal(s.voice.view().phase, 'off');
    assert.equal(s.voice.view().code, 'speech_locale_changed');
    assert.ok(s.calls.includes('release'));
    await s.voice.start();
    await s.feed();
    assert.deepEqual(sent, [
      ['/state', 's1', 'zh-HK'], ['/start', 's1', 'zh-HK'], ['/v1/audio?seq=0', 's1', 'zh-HK'], ['/v1/cancel', 's1', 'zh-HK'],
      ['/state', seat, locale], ['/start', seat, locale], ['/v2/audio?seq=0', seat, locale],
    ]);
    s.voice.dispose();
  }
});

test('녹음은 소리만 요청하고, 음소거는 소리를 끊고, 놓으면 장치를 닫는다', async (t) => {
  type Processor = { process(inputs: Float32Array[][]): boolean };
  const track = { stopped: 0, enabled: true, onended: null as (() => void) | null, stop() { this.stopped++; } };
  let asked: MediaStreamConstraints | undefined, Made: (new () => Processor) | undefined, processor!: Processor, rate = 16000, closed = 0, resumed = 0;
  let context!: { state: string; onstatechange: (() => void) | null };
  const main: { onmessage?: (event: { data: unknown }) => void } = {};
  const target = { connect: () => target };
  const fakes: Record<string, unknown> = {
    navigator: { mediaDevices: { getUserMedia: async (given: MediaStreamConstraints) => { asked = given; return { getTracks: () => [track], getAudioTracks: () => [track] }; } } },
    AudioContext: class {
      sampleRate = rate; state = 'running'; destination = {}; onstatechange = null;
      constructor() { context = this; }
      audioWorklet = { addModule: async (url: string) => {
        const code = await (await fetch(url)).text();
        class Base { port = { postMessage: (data: unknown) => main.onmessage?.({ data }) }; }
        new Function('AudioWorkletProcessor', 'registerProcessor', code)(Base, (_: string, given: typeof Made) => { Made = given; });
      } };
      resume = async () => { resumed++; this.state = 'running'; }; close = async () => { closed++; this.state = 'closed'; }; createMediaStreamSource = () => target;
    },
    AudioWorkletNode: class { port = main; connect = () => target; constructor() { processor = new Made!(); } },
  };
  const before = Object.keys(fakes).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
  t.after(() => { for (const [name, old] of before) old ? Object.defineProperty(globalThis, name, old) : delete (globalThis as Record<string, unknown>)[name]; });
  for (const [name, value] of Object.entries(fakes)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });

  let size = 0, lost = 0;
  const microphone = await openMicrophone((samples) => { size += samples.length; }, () => { lost++; });
  assert.equal(asked?.video, false);
  for (let i = 0; i < 13; i++) assert.equal(processor.process([[new Float32Array(128).fill(0.1)]]), true);
  assert.equal(processor.process([[]]), true);
  assert.equal(size, 1600);
  microphone.mute(true); assert.equal(track.enabled, false);
  microphone.mute(false); assert.equal(track.enabled, true);
  context.state = 'suspended'; context.onstatechange!(); await tick();
  assert.deepEqual([resumed, lost], [2, 0]);
  microphone.release();
  assert.deepEqual([track.stopped, closed, lost, track.onended, context.onstatechange], [1, 1, 0, null, null]);

  rate = 48000;
  await assert.rejects(openMicrophone(() => {}, () => {}), { name: 'NotSupportedError' });
  assert.deepEqual([track.stopped, closed], [2, 2]);
});
