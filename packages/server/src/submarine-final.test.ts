import assert from 'node:assert/strict';
import test from 'node:test';
import { conflict, SpeechStream, timed, type FinalRecord, type SpeechEvent, type VoiceFinal, type VoiceText } from './submarine-speech.ts';

const RATE = 16, model = { name: 'nano', version: 1 };
const quiet = (ms: number) => Buffer.alloc(ms * RATE * 2);
/** Syllables with the sound of a quiet room between them. */
function voice(ms: number) {
  const pcm = quiet(ms);
  for (let i = 0; i < ms * RATE; i++) if (i / RATE % 240 < 180) pcm.writeInt16LE(Math.round(Math.sin(i * 0.7) * 6000), i * 2);
  return pcm;
}
const words = (text: string): VoiceText => ({ text, words: text.split(' ').filter(Boolean).map((one, i) => ({ text: one, from: 300 + i * 200, to: 500 + i * 200 })) });
const later = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
type Heard = Extract<SpeechEvent, { type: 'heard' }>;

function setup(draft: (ms: number) => string, settle: (pcm: Buffer, signal: AbortSignal) => Promise<VoiceFinal | undefined>, lateMs = 1500) {
  const events: SpeechEvent[] = [], records: FinalRecord[] = [], asked: number[] = [];
  const stream = new SpeechStream(async (pcm) => words(draft(pcm.length / 2 / RATE)), (event) => events.push(event),
    { settle: (pcm, signal) => { asked.push(pcm.length / 2 / RATE); return settle(pcm, signal); }, onFinal: (record) => records.push(record), lateMs });
  const push = async (...parts: Buffer[]) => { const all = Buffer.concat(parts); for (let at = 0; at < all.length; at += 3200) { stream.push(all.subarray(at, at + 3200)); await later(); } };
  return { stream, events, records, asked, push, feed: async (...parts: Buffer[]) => { await push(...parts); await stream.settled(); },
    heard: () => events.filter((event): event is Heard => event.type === 'heard') };
}
const final = (text: string): VoiceFinal => ({ text, words: [], model });

test('중간 글자는 빠른 초안으로, 확정 글자는 골라 둔 모델로 낸다', async () => {
  const s = setup(() => '요리 말고 저기', async () => final('여기 말고 저기.'));
  await s.feed(quiet(400), voice(1200), quiet(900));
  assert.ok(s.events.some((event) => event.type === 'partial' && event.text === '요리 말고 저기'));
  const [heard] = s.heard();
  assert.deepEqual([heard.text, heard.by, heard.model], ['여기 말고 저기.', 'final', model]);
  assert.equal(heard.words.length, 3);
  assert.equal(s.records.length, 1);
  assert.deepEqual([s.records[0].by, s.records[0].why, s.records[0].model], ['final', undefined, model]);
  assert.doesNotMatch(JSON.stringify(s.records), /여기|요리/);
});

test('침묵하는 동안 미리 확정해 두고, 말이 이어지면 그 결과를 버린다', async () => {
  const s = setup(() => '입금 확인 추가해줘', async (pcm) => final(pcm.length / 2 / RATE < 1600 ? '앞부분만' : '끝까지 다'));
  await s.push(quiet(400), voice(900), quiet(400));
  assert.equal(s.asked.length, 1);
  assert.deepEqual(s.heard(), []);
  await s.feed(voice(900), quiet(500));
  assert.equal(s.asked.length, 2);
  await s.feed(quiet(400));
  assert.deepEqual(s.heard().map((event) => event.text), ['끝까지 다']);
  assert.equal(s.asked.length, 2, '미리 해 둔 것을 다시 하지 않는다');
});

test('모델이 없거나 이상하거나 늦거나 실패하면 초안을 쓰고 까닭을 남긴다', async () => {
  const cases: [string, () => Promise<VoiceFinal | undefined>][] = [
    ['none', async () => undefined], ['odd', async () => final('네 '.repeat(60))],
    ['late', () => new Promise(() => {})], ['failed', async () => { throw new Error('비밀 글자'); }],
  ];
  for (const [why, settle] of cases) {
    const s = setup(() => '입금 확인 추가해줘.', settle, 30);
    await s.feed(quiet(400), voice(1000), quiet(900));
    assert.deepEqual(s.heard().map((event) => [event.text, event.by, event.model]), [['입금 확인 추가해줘.', 'draft', undefined]], why);
    assert.deepEqual(s.records.map((record) => [record.by, record.why]), [['draft', why]]);
    assert.doesNotMatch(JSON.stringify(s.records), /비밀|입금/);
  }
});

test('모델이 글자를 듣지 못했거나 초안과 겹치지 않는 외국 글자 몇 개만 적으면 말로 치지 않는다', async () => {
  for (const [draft, text, why] of [
    ['어', '.', 'silent'], ['감사합니다', ' ', 'silent'], ['여기', '…', 'silent'], ['추가해줘', '. .', 'silent'], ['응', 'S.', 'stray'], ['그거', 'Than.', 'stray'], ['네 네', 'you', 'stray'],
    ['어', 'Yes.', 'stray'], ['감사합니다', 'Okay.', 'stray'], ['응', 'OK', 'stray'], ['네', 'Yes.', 'stray'], ['예', 'yes', 'stray'], ['노드', 'No.', 'stray'],
  ] as const) {
    const s = setup(() => draft, async () => final(text));
    await s.feed(quiet(400), voice(1000), quiet(1400));
    assert.deepEqual([s.heard(), s.events.at(-1)?.type], [[], 'nothing'], draft + ' → ' + text);
    assert.deepEqual(s.records.map((record) => [record.by, record.why]), [['nothing', why]]);
    assert.doesNotMatch(JSON.stringify(s.records), /감사|Than/);
  }
});

test('멈추라는 초안은 모델이 듣지 못해도 살고, 두 인식기가 같게 들은 짧은 외국 글자도 산다', async () => {
  for (const [draft, text, heard, by] of [
    ['멈춰', '.', '멈춰', 'draft'], ['취소해줘', '', '취소해줘', 'draft'], ['하지 마', 'Hm.', '하지 마', 'draft'], ['방금 거 되돌려줘', '.', '방금 거 되돌려줘', 'draft'],
    ['OK', 'OK.', 'OK.', 'final'], ['오케이', 'OK', 'OK', 'final'], ['에이아이', 'AI', 'AI', 'final'], ['3번', '3.', '3.', 'final'], ['은', '응.', '응.', 'final'], ['오케', 'OK', 'OK', 'final'], ['오케이', 'Okay', 'Okay', 'final'], ['예스', 'Yes.', 'Yes.', 'final'], ['노', 'No', 'No', 'final'], ['노 노', 'No.', 'No.', 'final'], ['옛스', 'Yes', 'Yes', 'final'], ['오케 좋아', 'Okay', 'Okay', 'final'],
    ['잠깐', '', '잠깐', 'draft'], ['잠깐만', '.', '잠깐만', 'draft'], ['기다려', 'S.', '기다려', 'draft'], ['아니', '.', '아니', 'draft'], ['피알 올려', 'PR 올려', 'PR 올려', 'final'],
  ] as const) {
    const s = setup(() => draft, async () => final(text));
    await s.feed(quiet(400), voice(1000), quiet(1400));
    assert.deepEqual(s.heard().map((event) => [event.text, event.by]), [[heard, by]], draft + ' → ' + text);
  }
});

test('화면이 이미 반응한 가리키는 말을 모델이 없애거나 바꾸면 초안을 쓴다', async () => {
  for (const [draft, model, text] of [
    ['거기 말고 여기.', '거기 말고 이야기.', '거기 말고 여기.'], ['거기 말고 여기', '여기 말고 거기', '거기 말고 여기'], ['이거 이름을 바꿔줘', '이것 이름을 바꿔 줘', '이것 이름을 바꿔 줘'],
    ['요리 말고 저기', '여기 말고 저기', '여기 말고 저기'], ['입금 확인 추가해줘', '여기 입금 확인 추가해 줘', '여기 입금 확인 추가해 줘'], ['아니 여기 거기 말고.', '아니, 여기 거기말고', '아니, 여기 거기말고'],
  ]) {
    const s = setup(() => draft, async () => final(model));
    await s.feed(quiet(400), voice(1000), quiet(1400));
    assert.deepEqual(s.heard().map((event) => [event.text, event.by]), [[text, text === model ? 'final' : 'draft']]);
    assert.equal(s.records[0].why, text === model ? undefined : 'point');
  }
});

test('초안이 말이 아니라고 한 소리는 모델이 글자를 지어내도 확정하지 않는다', async () => {
  const s = setup(() => '', async () => final('감사합니다'));
  await s.feed(quiet(400), voice(300), quiet(900));
  assert.deepEqual(s.events.map((event) => event.type), ['start', 'end', 'nothing']);
  assert.deepEqual(s.asked, []);
});

test('확정이 도는 동안에도 다음 발화의 중간 글자가 나오고, 확정은 말한 순서대로 온다', async () => {
  const go: ((value: VoiceFinal) => void)[] = [];
  const s = setup(() => '입금 확인 추가해줘', () => new Promise((resolve) => { go.push(resolve); }));
  await s.push(quiet(400), voice(1000), quiet(800), voice(1000));
  assert.deepEqual(s.heard(), []);
  assert.ok(s.events.some((event) => event.type === 'partial' && event.utterance === 2));
  await s.push(quiet(800));
  go[1]?.(final('둘째')); await later();
  assert.deepEqual(s.heard(), []);
  go[0](final('첫째')); await later(); go[1]?.(final('둘째')); await s.stream.settled();
  assert.deepEqual(s.heard().map((event) => [event.utterance, event.text]), [[1, '첫째'], [2, '둘째']]);
});

test('멈춤뿐인 초안은 모델을 기다리지 않고 앞말보다 먼저 확정되며, 앞말은 늦게 와도 나오지 않는다', async () => {
  for (const stop of ['멈춰', '멈춰 멈춰', '그만', '잠깐 멈춰', '스톱']) {
    const go: ((value: VoiceFinal) => void)[] = [];
    let said = '입금 확인 추가해줘';
    const s = setup(() => said, () => new Promise((resolve) => { go.push(resolve); }), 60_000);
    await s.push(quiet(400), voice(1000), quiet(800));
    assert.deepEqual([s.heard(), go.length], [[], 1]);
    said = stop;
    await s.push(voice(800), quiet(900)); await later(5);
    assert.deepEqual(s.heard().map((event) => [event.utterance, event.text, event.by, event.instead]), [[2, stop, 'draft', true]]);
    assert.deepEqual(s.events.flatMap((event) => event.type === 'nothing' ? [event.utterance] : []), [1], 'the screen does not wait for it any more');
    assert.equal(go.length, 1, 'the model is not asked about a stop');
    const before = s.events.length;
    go[0](final('입금 확인 추가해 줘')); await later(5);
    assert.equal(s.events.length, before);
    assert.deepEqual(s.records.map((record) => [record.by, record.why]), [['draft', 'stop']]);
    // What comes after goes on as before.
    said = '배송 추가해줘';
    await s.push(voice(1000), quiet(900)); go[1](final('배송 추가해 줘')); await s.stream.settled();
    assert.deepEqual(s.heard().map((event) => event.text), [stop, '배송 추가해 줘']);
  }
});

test('멈춤이 든 다른 말은 앞말과 모델을 기다린다', async () => {
  for (const said of ['멈춰 있는 노드 이름 바꿔줘', '중지 버튼 추가해줘', '멈추지 마', '그만둬']) {
    const s = setup(() => said, async () => final(said));
    await s.feed(quiet(400), voice(1000), quiet(1400));
    assert.deepEqual([s.asked.length, s.heard()[0].by], [1, 'final'], said);
  }
});

test('멈추면 확정 요청에 알리고, 늦게 온 확정은 사건도 기록도 되지 않는다', async () => {
  let answer!: (value: VoiceFinal) => void, signal!: AbortSignal;
  const s = setup(() => '입금 확인 추가해줘', (_, given) => { signal = given; return new Promise((resolve) => { answer = resolve; }); });
  await s.push(quiet(400), voice(1000), quiet(900));
  const before = s.events.length;
  s.stream.stop();
  assert.equal(signal.aborted, true);
  answer(final('늦은 말')); await later(5);
  assert.equal(s.events.length, before);
  assert.deepEqual(s.records, []);
});

test('낱말 시각은 초안과 글자를 맞춰 정하고, 맞지 않는 낱말은 추정이라고 밝힌다', () => {
  const draft = [{ text: '이거', from: 100, to: 300 }, { text: '이름을', from: 300, to: 700 }, { text: '예약금', from: 700, to: 1100 }, { text: '확인으로', from: 1100, to: 1600 }, { text: '바꿔줘.', from: 1600, to: 2100 }];
  // Spaces fall elsewhere: every token still has its own time.
  const spaced = timed('이거 이름을 예약금확인으로 바꿔 줘', draft, 100, 2000);
  assert.deepEqual(spaced.map((word) => word.text), ['이거', '이름을', '예약금확인으로', '바꿔', '줘']);
  assert.deepEqual([spaced[0].from, spaced[0].to, spaced[2].from, spaced[2].to], [100, 300, 700, 1600]);
  assert.ok(spaced.every((word) => !word.about));
  const wrong = timed('여기 말고 저기', [{ text: '요리', from: 0, to: 300 }, { text: '말고', from: 300, to: 600 }, { text: '소리', from: 600, to: 900 }], 0, 900);
  assert.deepEqual(wrong.map((word) => [word.from, word.to, word.about ?? false]), [[0, 300, true], [300, 600, false], [600, 900, true]]);
  assert.deepEqual(timed('네 — 좋아요', [], 0, 900).map((word) => [word.from, word.to, word.about]), [[0, 300, true], [300, 600, true], [600, 900, true]]);
  assert.deepEqual(timed('', draft, 0, 900), []);
});

test('모델이 준 낱말 시각은 글자와 수가 맞고 순서가 바를 때만 쓴다', async () => {
  const good = [{ text: '여기', from: 400, to: 700 }, { text: '추가', from: 700, to: 1000 }];
  for (const [given, used] of [[good, true], [good.slice(1), false], [[good[1], good[0]], false], [[good[0], { ...good[1], to: 99999 }], false]] as const) {
    const s = setup(() => '여기 추가', async () => ({ text: '여기 추가', words: [...given], model }));
    await s.feed(voice(1200), quiet(900));
    const [heard] = s.heard();
    assert.equal(JSON.stringify(heard.words) === JSON.stringify(good), used);
    assert.ok(heard.words.length === 2);
  }
});

test('확정의 끝은 시작보다 빠르지 않고 낱말 시각은 그 안에서 앞으로만 간다', async () => {
  // A hum that sounds like words to the recogniser is judged to be the room only afterwards.
  const hum = Buffer.alloc(6000 * RATE * 2);
  for (let i = 0; i < hum.length / 2; i++) hum.writeInt16LE(Math.round(Math.sin(i * 0.7) * 9000), i * 2);
  const events: SpeechEvent[] = [];
  const stream = new SpeechStream(async (pcm) => { const ms = pcm.length / 2 / RATE; return { text: '감사합니다 네', words: [{ text: '감사합니다', from: ms - 20, to: ms }, { text: '네', from: 10, to: 5 }] }; }, (event) => events.push(event));
  for (const pcm of [Buffer.concat([quiet(500), hum]), Buffer.concat([quiet(500), voice(900), quiet(900)])])
    for (let at = 0; at < pcm.length; at += 3200) { stream.push(pcm.subarray(at, at + 3200)); await stream.settled(); }
  const spans = events.filter((event) => event.type === 'heard' || event.type === 'partial'), starts = new Map(events.flatMap((event) => event.type === 'start' ? [[event.utterance, event.at]] : []));
  assert.ok(spans.length > 1);
  for (const { from, to, words: all } of spans) {
    assert.ok(from <= to, from + ' > ' + to);
    let last = from;
    for (const word of all) { assert.ok(word.from >= last && word.to >= word.from && word.to <= to, JSON.stringify({ from, to, all })); last = word.from; }
  }
  for (const event of events) if (event.type === 'end') assert.ok(event.at >= starts.get(event.utterance)!);
});

/** [draft, what the model wrote, why the draft stands, or nothing where the model has the last word] */
const same = (pairs: [string, string, ('point' | 'brake')?][]) => { for (const [draft, text, why] of pairs) assert.equal(conflict(draft, text), why, draft + ' → ' + text); };

test('모델이 가리키는 말의 순서나 버린 대상을 바꾸면, 개수가 늘어도 초안을 쓴다', () => same([
  ['거기 말고 여기', '여기 거기 말고 저기', 'point'], ['아니 여기 거기 말고', '아니 거기 여기 말고 거기', 'point'], ['여기 말고 저기', '여기 말고 거기 저기', 'point'],
  ['거기 말고 여기', '거기 저기 말고 여기', 'point'], ['이거 저거 이어줘', '저거 이거 저기 이어 줘', 'point'], ['이 노드 말고 저 노드', '저 노드 말고 이 노드 여기', 'point'],
  // Words that the screen does not know would lose the target there.
  ['그거 이름 바꿔줘', '그게 이름 바꿔 줘', 'point'], ['거기 말고 여기', '거긴 말고 여기', 'point'], ['거기 노드 말고 여기', '여기 노드 말고 거기', 'point'],
  // One of two equal words is one of two targets.
  ['이거랑 이거 이어줘', '이거 이어 줘', 'point'], ['거기 말고 거기 말고 여기', '거기 말고 여기', 'point'], ['여기 여기 말고 저기', '여기 말고 여기 저기', 'point'],
  // "Here" turned into "not here".
  ['여기', '여기 말고', 'point'], ['여기 추가해줘', '여기 말고 추가해 줘', 'point'], ['입금 확인 추가해줘', '여기 말고 추가해 줘', 'point'],
]));

test('초안이 놓친 가리키는 말을 더하거나 달리 적은 것은 모델을 따른다', () => same([
  ['요리 말고 저기', '여기 말고 저기'], ['거기 말로 여기', '거기 말고 여기'], ['거기 말고', '거기 말고 여기'], ['이거랑 이어줘', '이거랑 이거 이어 줘'], ['여기 여기 말고 저기', '여기 여기 말고 저기.'],
  ['이거 이름을 바꿔줘', '이것 이름을 바꿔 줘'], ['여기거기 말고', '여기, 거기말고'], ['이쪽 말고 저쪽', '여기 말고 저기'], ['입금 확인 뒤에 추가해줘', '이거 뒤에 추가해 줘'],
]));

test('멈춤, 취소, 부정, 아니가 사라져 명령이 되면 초안을 쓴다', () => same([
  ['추가하지 마', '추가해 줘', 'brake'], ['이거 지우지 말아줘', '이거 지워 줘', 'brake'], ['그거 안 바꿔도 돼', '그거 바꿔도 돼', 'brake'], ['취소해줘', '추가해 줘', 'brake'], ['멈춰', '맞춰', 'brake'],
  ['중지', '중지 메모 추가해 줘', 'brake'], ['취소', '방금 거 취소해 줘', 'brake'], ['취소하지 마', '취소해 줘', 'brake'], ['멈춰 멈춰', '뭐 줘 뭐 줘', 'brake'], ['그만', '그만큼 추가해 줘', 'brake'],
  ['아니 배송 추가해줘', '배송 추가해 줘', 'brake'], ['입금 확인 추가해줘 아니 취소', '입금 확인 추가해 줘', 'brake'], ['입금 확인 추가해줘 멈춰', '입금 확인 추가해 줘 맞춰', 'brake'],
  ['추가하지 말고 이름만 바꿔줘', '추가하고 이름만 바꿔 줘', 'brake'], ['잠깐 멈춰', '잠깐 취소해', 'brake'], ['방금 것 취소해줘', '방금 것 추가해 줘', 'brake'],
]));

test('분명한 명령을 모델이 멈춤이나 부정으로 바꿔도 하던 일을 멈추지 않는다', () => same([
  ['추가해줘', '취소해 줘', 'brake'], ['입금 확인 추가해줘', '입금 확인 추가하지 마', 'brake'], ['이거 이름을 예약금으로 바꿔줘', '이거 이름을 예약금으로 안 바꿔 줘', 'brake'],
  ['배송 추가해줘', '아니 배송 추가해 줘', 'brake'], ['방금 것 되돌려줘', '취소', 'brake'], ['재고에서 배송으로 이어줘', '그만', 'brake'],
]));

test('초안이 알아듣지 못한 멈춤과 교정은 모델을 따른다', () => same([['뭐 줘', '멈춰'], ['치소', '취소해.'], ['여기', '아니 여기'], ['하지 많아', '하지 마']]));

test('같은 뜻을 달리 적거나 되풀이한 멈춤과 부정은 충돌이 아니다', () => same([
  ['취소해줘.', '취소해 주어'], ['멈춰 멈춰', '멈춰'], ['취소 취소', '취소해'], ['추가하지마', '추가하지 마세요.'], ['하지 마 하지 마', '하지 말아 줘'], ['아니아니 거기 말고 여기', '아니, 거기 말고 여기'], ['안바꿔도 돼', '안 바꿔도 돼'],
  ['방금 거 취소해줘', '방금 것 취소해 줘'], ['그만해', '그만'],
]));

test('다른 낱말 속의 글자는 멈춤, 부정, 가리키는 말로 보지 않는다', () => same([
  ['주문 최소 확인 추가해줘', '주문 취소 확인 추가해 줘'], ['취소 확인 추가해줘', '최소 확인 추가해 줘'], ['중지 버튼 이름을 정지로 바꿔줘', '중기 버튼 이름을 전지로 바꿔 줘'], ['안내 문자 추가해줘', '아내 문자 추가해 줘'], ['안전 점검 추가해줘', '완전 점검 추가해 줘'],
  ['페이지 마지막에 추가해줘', '페이지 맨 끝에 추가해 줘'], ['이미지 말리기 추가해줘', '이미지 올리기 추가해 줘'], ['아니면 배송 추가해줘', '안이면 배송 추가해 줘'], ['그만큼 추가해줘', '그 만큼 추가해 줘'], ['말고기 메모 추가해줘', '말 고기 메모 추가해 줘'],
  ['고객이 거절 추가해줘', '고객 거절 추가해 줘'], ['회의 저기압 추가해줘', '회의 기압 추가해 줘'], ['그 다음에 배송 추가해줘', '다음에 배송 추가해 줘'], ['정지선 추가해줘', '전지선 추가해 줘'],
]));

test('충돌한 확정은 초안으로 나가고 까닭만 기록된다', async () => {
  for (const [draft, text, why] of [['추가하지 마', '추가해 줘', 'brake'], ['거기 말고 여기', '여기 거기 말고 저기', 'point']] as const) {
    const s = setup(() => draft, async () => final(text));
    await s.feed(quiet(400), voice(1000), quiet(1400));
    assert.deepEqual(s.heard().map((event) => [event.text, event.by, event.model]), [[draft, 'draft', undefined]]);
    assert.deepEqual(s.records.map((record) => [record.by, record.why]), [['draft', why]]);
    assert.doesNotMatch(JSON.stringify(s.records), /추가|여기/);
  }
});
