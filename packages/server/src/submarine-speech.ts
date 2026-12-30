/*
 * Turns a microphone that stays open into utterances. Nobody presses anything between them.
 *
 * The recogniser of macOS gives results of a running stream only about once a second. Hearing the utterance so far
 * again from its start takes 30 to 50 ms, so that is done every 0.2 s: words show up while they are being spoken.
 *
 * A second model may have the last word on an utterance. It is asked during the silence that ends one, so it costs no
 * time, and it never holds up the words of the next. Where it cannot be asked the draft stands. Where it heard no word
 * there was none: the first recogniser makes words out of the noise of a room. A bare "stop" waits for nobody, and what was
 * said before it and is not settled yet comes to nothing.
 */
import { stopsOnly, type SpeechLocale } from '@aflow/core';

export interface VoiceWord {
  text: string; /** Milliseconds from the first sample. */ from: number; to: number;
  /** The time is a guess: good for the order of the words, not for what was pointed at. */
  about?: true;
}
export interface VoiceText { text: string; words: VoiceWord[] }
export interface VoiceModel { name: string; version: number | string }
/** words may be empty where the model does not know the times. */
export interface VoiceFinal extends VoiceText { model: VoiceModel }
/** Which words counted and how long that took. It never holds sound or words. nothing: it was a noise. */
export interface FinalRecord {
  by: 'final' | 'draft' | 'nothing'; model?: VoiceModel;
  /**
   * Why the draft was kept: no model, more words than can be said in that time, other pointing words, a "don't", "stop" or "no"
   * lost or made up, too late, an error, or a bare stop that did not wait. Why it was nothing: no letters, or a few foreign ones that the draft knows nothing of.
   */
  why?: 'none' | 'odd' | 'point' | 'brake' | 'late' | 'failed' | 'stop' | 'silent' | 'stray';
  soundMs: number; /** What the model took. */ ms: number; /** What was waited for it after the end of the utterance. */ waitMs: number;
}
export interface Settling {
  settle(pcm: Buffer, signal: AbortSignal): Promise<VoiceFinal | undefined>;
  onFinal?(record: FinalRecord): void;
  lateMs?: number;
}

/** Times are milliseconds of sound since the stream began. */
export type SpeechEvent =
  | { type: 'start'; utterance: number; at: number }
  /** Everything heard so far, and it may still change. settled: how many words from the front stayed the same since the last time. */
  | { type: 'partial'; utterance: number; rev: number; text: string; words: VoiceWord[]; settled: number; from: number; to: number }
  | { type: 'end'; utterance: number; at: number }
  /** instead: there is a second model, and the draft stands in for it this once. */
  | { type: 'heard'; utterance: number; text: string; words: VoiceWord[]; from: number; to: number; by: 'final' | 'draft'; model?: VoiceModel; instead?: true }
  /** It was a sound but not words. */
  | { type: 'nothing'; utterance: number };

export const SAMPLE_RATE = 16000;
const BYTES = SAMPLE_RATE * 2 / 1000, FRAME = 20;
/** Sound kept from before a voice was noticed, so that the first syllable is whole. */
const LEAD = 300;
const STEP = 200, FIRST = LEAD + 200, TAIL = 200;
/** Silence that ends an utterance: usually, when the words so far ask for more, and when it has gone on for long. */
const PAUSE = 650, OPEN_PAUSE = 1200, LONG_PAUSE = 250, LONG = 12_000, LONGEST = 25_000;
const NOT_WORDS = 1500, NO_NEWS = 2500;
/** The second model is asked after so much silence, and not waited for longer than LATE_MS. Nobody says more letters in a second. */
const THINK = 300, LATE_MS = 3000, MOST_LETTERS = 14;
const LEAST_LEVEL = 0.006, OVER_FLOOR = 3;
/**
 * How loud the room is. A voice falls back to it between syllables and a hum never leaves it, so the quietest moment of
 * the last second tells, also while somebody speaks. The first 0.3 s are kept and judged together: a room that hums from
 * the start is no voice. There the room counts for at most MOST_FLOOR, for somebody may be speaking already.
 */
const SETTLE = 300, WINDOW = 1000, MOMENT = 60, MOST_FLOOR = 0.02;
function room(levels: number[]) {
  const size = MOMENT / FRAME;
  let least = Infinity;
  for (let i = size; i <= levels.length; i++) least = Math.min(least, levels.slice(i - size, i).reduce((sum, level) => sum + level, 0) / size);
  return least;
}

const open = /(?:[을를의에]|에서|으로|하고|이랑|말고|그리고|아니|그다음|다음)$/;
/** "Here, not there" names the new place first, so nothing more has to come. */
const turned = /(?:여기|이거|이걸|이쪽|저기|저거|저걸|저쪽)\S*\s.*\S\s*말고$/;
const unfinished = (text: string) => open.test(text) && !turned.test(text);
const bare = (text: string) => text.replace(/[\s.,!?…。]+$/u, '');

const letters = (text: string) => [...text.normalize('NFC').toLowerCase()].filter((one) => /[\p{L}\p{N}]/u.test(one));
/** How the letters a to z are called: "OK" may be written "오케이". */
const CALLED = '에이 비 씨 디 이 에프 지 에이치 아이 제이 케이 엘 엠 엔 오 피 큐 알 에스 티 유 브이 더블유 엑스 와이 제트'.split(' ');
/** What a model writes for a noise: nothing at all, or a short foreign word that the draft shares no letter with. ANSWERS: people do say these, and then the draft sounds like it. */
const STRAY = 4, ANSWERS: Record<string, RegExp> = { ok: /오케/, okay: /오케/, yes: /예스|옛스/, no: /(?<![가-힣])노+(?![가-힣])/ };
function noise(draft: string, text: string): 'silent' | 'stray' | undefined {
  const said = letters(text);
  if (!said.length) return 'silent';
  if (said.length > STRAY || ANSWERS[said.join('')]?.test(draft.normalize('NFC')) || said.some((one) => /[\p{Script=Hangul}\p{N}]/u.test(one))) return;
  const known = letters(draft);
  return said.some((one) => known.includes(one)) || known.join('').includes(said.map((one) => CALLED[one.charCodeAt(0) - 97] ?? one).join('')) ? undefined : 'stray';
}
/** What a node is pointed at with. Written another way it is still the same: "이거", "이것", "여기". The words are those the screen knows (POINT in submarineIntent.ts). */
const WHICH = [['이', '이거|이것|이건|이걸|이게|요거|여기|요기|이쪽'], ['그', '그거|그것|그건|그걸|거기|그쪽'], ['저', '저거|저것|저건|저걸|저기|저쪽']] as const;
const ANY = WHICH.map(([, all]) => all).join('|'), LINK = '(?:에서|에다|서|에|으로|로|을|를|은|는|이|가|야|요|랑|하고|와|과|의|도|만|다|나|들|까지|부터|보다){0,3}';
const POINTER = new RegExp('(?:(?<![가-힣])|(?<=(?<![가-힣])(?:' + ANY + ')' + LINK + ')|(?<=말고))(' + ANY + ')' + LINK + '(?=$|[^가-힣]|말고|아니|뒤에|옆에|다음에|이름|제목|' + ANY + ')'
  + '|(?<![가-힣])([이저요]|그(?!\\s+(?:다음|뒤|후|전|때|동안|중|외)))\\s+(?!만큼|정도)(?=[가-힣])', 'g');
/** "말고" that turns a thing down. After a verb it forbids instead, see NOT. */
const REJECT = '(?<![하우꾸넣들기달빼내치리적쓰두]지\\s*)(?:말고(?:는|요)?|아니(?:라|고|야))(?=$|[^가-힣]|' + ANY + ')';
const TURNED_DOWN = new RegExp('^(?:\\s*(?:노드|단계|카드|상자|항목|칸|거|것)' + LINK + ')?\\s*' + REJECT);
const NAMED_DOWN = new RegExp('^(?!' + ANY + ')[가-힣]+?(?:\\s+(?!' + ANY + ')[가-힣]+?)?\\s*' + REJECT);
const HALF_HEARD = /^\s*말(?!고)[가-힣]?(?![가-힣])/;

/** which: '?' for "말고" after something else, such as a name. down: undefined where the word after it was only half heard. */
function pointing(said: string) {
  const text = said.normalize('NFC').replace(/^\s*저기요(?![가-힣])/, ''), out: { at: number; which: string; down?: boolean }[] = [];
  let used = 0;
  const all = [...text.matchAll(POINTER)].map((one) => {
    const end = one.index + one[0].length, rest = text.slice(end), down = rest.match(one[1] ? TURNED_DOWN : NAMED_DOWN);
    const which = WHICH.find(([short, words]) => one[1] ? words.split('|').includes(one[1]) : short === (one[2] === '요' ? '이' : one[2]))![0];
    return { at: one.index, which, down: down ? true : HALF_HEARD.test(rest) ? undefined : false, end: end + (down?.[0].length ?? 0) };
  });
  for (const one of [...text.matchAll(new RegExp(REJECT, 'g'))]) if (!all.some(({ at, end, down }) => down && one.index >= at && one.index < end)) out.push({ at: one.index, which: '?', down: true });
  return [...all, ...out].sort((a, b) => a.at - b.at);
}

/** Everything that keeps something from being done, and 'do' for what is clearly an order. The words have to stand on their own: "취소 확인" is a title. */
const LAST = '(?<![가-힣])(?:방금|아까|마지막|조금\\s*전|직전|실행)(?:에)?\\s*(?:한\\s*)?(?:거|것|건|걸)?(?:을|를)?\\s*';
const OVER = '(?=요?(?:[\\s.,!?…]+(?:취소|중지|정지|그만|스톱|스탑|멈춰|아니)[가-힣]*(?:\\s*[줘주][가-힣]*)?)*[\\s.,!?…]*$|요?[.,!?…])';
const DOING = '추가|생성|변경|수정|연결|삭제|제거|이동|저장|적용|확정';
const ACTS = new RegExp([
  '(?<no>(?<!이미|페이|메시|까)지\\s*(?:마(?:세요|요|라|시[가-힣]+)?(?![가-힣])|말(?:아|라|자|아요|아줘)|않|못)|(?<=[하우꾸넣들기달빼내치리적쓰두추]지\\s*)말고(?!기)|(?<![가-힣])안\\s*(?:바꿔|바꾸|추가|지우|지워|넣|만들|해|하|할|돼|되|이어|연결|옮|붙|빼|고치|고쳐|없애|삭제|취소|멈))',
  '(?<undo>' + LAST + '취소(?:\\s*좀)?\\s*(?:해|하자|하세|시켜)|' + LAST + '취소' + OVER + '|되돌(?:려|리기|리자|릴)|원래대로)',
  '(?<cancel>(?<![가-힣])(?:취소(?:\\s*좀)?\\s*(?:해|하자|하세|시켜)|취소' + OVER + '|그만\\s?둬|됐어요?(?![가-힣])|(?:그냥|그대로)\\s*둬|필요\\s*없(?:어|다|습)))',
  '(?<stop>(?<![가-힣])(?:멈춰|멈추(?!지)|멈출|(?:중지|정지)\\s*(?:해|하자|하세|시켜)|그만(?:해|하자|하세)?(?![가-힣])|(?:중지|정지|스톱|스탑)' + OVER + '))',
  '(?<but>(?<![가-힣])(?:아니(?:야|요|에요)?|아뇨)(?:[\\s,.]*아니)*(?![가-힣])|(?<![가-힣])아니아니(?:야)?)',
  '(?<do>(?:' + DOING + ')(?:\\s*좀)?\\s*(?:해|하자|하고|할게|시켜)|(?:' + DOING + ')(?=[\\s.!?…]*$)|(?:만들어|넣어|바꿔|지워|이어|붙여|옮겨|고쳐|없애|그려|빼)(?=\\s*(?:줘|주[가-힣]|놔|[.,!?…]|$)))',
].join('|'), 'g');
const WAITING = /^(?:[\s.,!?…]*(?:아|잠깐만?요?|잠시만?요?|기다려(?:\s*(?:줘|주세요|봐))?))+[\s.,!?…]*$/;
function acts(said: string) {
  const text = said.normalize('NFC');
  if (WAITING.test(text)) return ['wait'];
  return [...text.matchAll(ACTS)].map((one) => Object.keys(one.groups!).find((kind) => one.groups![kind] !== undefined)!).filter((kind, i, all) => kind !== all[i - 1]);
}

/**
 * Whether a model wrote something that is not safe to believe over the draft. The screen has followed the draft while it
 * was said, so what a model adds has to come after the draft's own pointing words, and those keep their order and whether
 * they were turned down. No "don't", "stop" or "no" may get lost or change, nor appear where the draft was a clear order.
 */
export function conflict(draft: string, text: string): 'point' | 'brake' | undefined {
  const before = acts(draft), after = acts(text), order = (kind: string) => kind === 'do' || kind === 'undo';
  let kept = 0;
  for (const kind of after) if (kind === before[kept]) kept++;
  if (before.some((kind) => kind !== 'do') && kept < before.length) return 'brake';
  if (before.some(order) && after.some((kind) => kind !== 'do' && !before.includes(kind))) return 'brake';
  if (!before.some(order) && before.some((kind) => kind !== 'but') && after.some(order)) return 'brake';
  const was = pointing(draft), is = pointing(text);
  if (was.some((one, i) => !is[i] || one.which !== '?' && one.which !== is[i].which || one.down !== undefined && one.down !== is[i].down)) return 'point';
  return !was.length && is.some((one) => one.down) ? 'point' : undefined;
}
/** The words that hold something back count even if the second model heard nothing. */
const holds = (draft: string) => acts(draft).some((kind) => kind !== 'do');
const tokens = (text: string) => text.split(/\s+/).filter(Boolean);

/** Times that go forward and stay inside what was said. */
function inside(words: VoiceWord[], from: number, to: number): VoiceWord[] {
  let last = from;
  return words.map((word) => {
    const start = Math.min(to, Math.max(last, word.from)), end = Math.min(to, Math.max(start, word.to));
    last = start;
    return { ...word, from: start, to: end };
  });
}

/**
 * When the words of one text were said, by the words of another that has times: both are lined up letter by letter, for
 * they part words differently. A word that is mostly another one there gets the room between its neighbours and says so.
 */
export function timed(text: string, known: VoiceWord[], from: number, to: number): VoiceWord[] {
  const out = tokens(text), a = known.flatMap((word) => { const all = letters(word.text), one = (word.to - word.from) / all.length; return all.map((letter, i) => ({ letter, from: word.from + one * i, to: word.from + one * (i + 1) })); });
  const b = out.flatMap((word, token) => letters(word).map((letter) => ({ letter, token })));
  // The longest run of letters that both have in the same order.
  const best = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--)
    best[i][j] = a[i].letter === b[j].letter ? best[i + 1][j + 1] + 1 : Math.max(best[i + 1][j], best[i][j + 1]);
  const found = out.map(() => ({ count: 0, from: 0, to: 0 }));
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (a[i].letter === b[j].letter) { const one = found[b[j].token]; if (!one.count++) one.from = a[i].from; one.to = a[i].to; i++; j++; }
    else if (best[i + 1][j] >= best[i][j + 1]) i++; else j++;
  }
  const words: (VoiceWord | undefined)[] = out.map((word, i) => found[i].count && found[i].count * 3 >= letters(word).length * 2 ? { text: word, from: Math.round(found[i].from), to: Math.round(found[i].to) } : undefined);
  for (let i = 0; i < out.length; i++) {
    if (words[i]) continue;
    let end = i;
    while (end < out.length && !words[end]) end++;
    const start = words[i - 1]?.to ?? from, one = Math.max(0, (words[end]?.from ?? to) - start) / (end - i);
    for (let k = i; k < end; k++) words[k] = { text: out[k], from: Math.round(start + one * (k - i)), to: Math.round(start + one * (k - i + 1)), about: true };
    i = end;
  }
  return inside(words as VoiceWord[], from, to);
}

/** The times a model gives itself, where there is one for every word and none is impossible. */
function own({ text, words }: VoiceText, ms: number) {
  return words.length > 0 && words.length === tokens(text).length && words.every((word, i) => word.from >= (words[i - 1]?.from ?? 0) && word.to >= word.from && word.to <= ms);
}

interface Turn {
  id: number; from: number; at: number; parts: Buffer[]; size: number;
  /** End of the last sound loud enough to be a voice. */
  voiced: number; loud: number; frames: number;
  /** How loud each frame of the last second was. */
  levels: number[];
  heard: VoiceText; /** How far that was heard. */ upTo: number;
  /** settled: see the partial event. news: until where the words last changed. */
  rev: number; settled: number; news: number;
  /** What the second model was asked, with the sound until upTo. */
  asked?: Asked;
}
type Answer = { said?: VoiceFinal; why?: 'none' | 'failed'; ms: number };
interface Asked { upTo: number; answer: Promise<Answer> }

export class SpeechStream {
  private at = 0;
  private rest: Buffer = Buffer.alloc(0);
  private lead: { sound: Buffer; level: number }[] = [];
  /** The beginning, until the room is known. */
  private first?: { sound: Buffer; level: number }[] = [];
  private floor = 0;
  private run = 0;
  private count = 0;
  private turn?: Turn;
  private ended: Turn[] = [];
  private busy = false;
  private working?: Promise<void>;
  private failure?: { error: unknown };
  private stopped = false;
  private asking = false;
  private finals = Promise.resolve();
  /** Ended and not settled yet. cut: up to here a stop came after them. */
  private readonly waiting = new Set<number>();
  private cut = 0;
  private readonly halt = new AbortController();
  constructor(private hear: (pcm: Buffer) => Promise<VoiceText>, private emit: (event: SpeechEvent) => void, private last?: Settling, private locale: SpeechLocale = 'ko-KR') {}

  push(pcm: Buffer) {
    if (this.stopped) return;
    if (this.failure) throw this.failure.error;
    const all = this.rest.length ? Buffer.concat([this.rest, pcm]) : pcm, size = FRAME * BYTES;
    let used = 0;
    for (; used + size <= all.length; used += size) this.frame(all.subarray(used, used + size));
    this.rest = Buffer.from(all.subarray(used));
    this.work();
  }

  /** Once what can be heard now has been heard. */
  async settled() { await this.working; await this.finals; if (this.failure) throw this.failure.error; }
  stop() { this.stopped = true; this.halt.abort(); this.turn = undefined; this.ended = []; this.lead = []; this.first = undefined; this.rest = Buffer.alloc(0); }

  private frame(frame: Buffer) {
    let sum = 0;
    for (let i = 0; i < frame.length; i += 2) sum += (frame.readInt16LE(i) / 32768) ** 2;
    const level = Math.sqrt(sum / (frame.length / 2)), now = { sound: frame, level };
    if (this.first) {
      this.first.push(now);
      if (this.first.length < SETTLE / FRAME) return;
      const { first } = this;
      this.first = undefined;
      this.floor = Math.min(MOST_FLOOR, room(first.map((one) => one.level)));
      for (const one of first) this.take(one);
    } else this.take(now);
  }

  private take({ sound, level }: { sound: Buffer; level: number }) {
    this.at += FRAME;
    const { turn } = this;
    if (!turn) {
      this.lead.push({ sound, level });
      if (this.lead.length > LEAD / FRAME) this.lead.shift();
      if (level <= Math.max(LEAST_LEVEL, this.floor * OVER_FLOOR)) { this.run = 0; this.floor += (level - this.floor) * (level < this.floor ? 0.2 : 0.02); return; }
      if (++this.run >= 3) this.begin(level);
      return;
    }
    turn.parts.push(sound); turn.size += sound.length; turn.loud += level; turn.frames++;
    turn.levels.push(level);
    if (turn.levels.length > WINDOW / FRAME) turn.levels.shift();
    this.floor = room(turn.levels);
    // A voice trails off more softly than it begins. What was taken for one is judged again as the room gets known.
    const last = turn.levels.findLastIndex((one) => one > Math.max(LEAST_LEVEL, this.floor * OVER_FLOOR) * 0.6), start = this.at - turn.levels.length * FRAME;
    turn.voiced = Math.max(turn.at, last < 0 ? Math.min(turn.voiced, start) : start + (last + 1) * FRAME);
    this.close(turn);
  }

  private begin(level: number) {
    const parts = this.lead.map((one) => one.sound), size = parts.reduce((sum, part) => sum + part.length, 0), at = this.at - this.run * FRAME;
    this.turn = { id: ++this.count, from: this.at - size / BYTES, at, parts, size, voiced: this.at, loud: level, frames: 1, levels: this.lead.map((one) => one.level), heard: { text: '', words: [] }, upTo: 0, rev: 0, settled: 0, news: this.at };
    this.lead = []; this.run = 0;
    this.emit({ type: 'start', utterance: this.count, at });
  }

  private close(turn: Turn) {
    const silent = this.at - turn.voiced, length = this.at - turn.from, { text } = turn.heard;
    const pause = length > LONG ? LONG_PAUSE : this.locale === 'ko-KR' && unfinished(bare(text)) ? OPEN_PAUSE : PAUSE;
    const noise = !text && turn.upTo - turn.at >= NOT_WORDS, over = !!text && turn.upTo - turn.news >= NO_NEWS;
    if (silent < pause && length < LONGEST && !noise && !over) {
      // Most pauses this long are the end, so the last word on it is worked out before that is certain.
      if (this.last && text && !stopsOnly(text) && !this.asking && silent >= THINK && turn.upTo >= turn.voiced && !this.covers(turn)) this.ask(turn);
      return;
    }
    this.turn = undefined;
    // A sound that goes on without words is the room. It falls again as soon as it gets quieter.
    if (noise || over) this.floor = Math.max(this.floor, turn.loud / turn.frames * 0.8);
    this.emit({ type: 'end', utterance: turn.id, at: turn.voiced });
    this.ended.push(turn);
  }

  private covers = (turn: Turn) => !!turn.asked && turn.asked.upTo >= turn.voiced + TAIL / 2;
  private ask(turn: Turn): Asked {
    const upTo = Math.min(turn.from + turn.size / BYTES, turn.voiced + THINK), began = performance.now();
    const pcm = Buffer.concat(turn.parts, turn.size).subarray(0, Math.max(0, upTo - turn.from) * BYTES), took = () => Math.round(performance.now() - began);
    this.asking = true;
    const answer = (async () => this.last!.settle(pcm, this.halt.signal))().then((said): Answer => ({ said, why: said ? undefined : 'none', ms: took() }), (): Answer => ({ why: 'failed', ms: took() }))
      .finally(() => { this.asking = false; });
    return turn.asked = { upTo, answer };
  }

  /** A stop does not wait for what was said before it, and that must not be done after it. */
  private overtake(turn: Turn) {
    this.cut = turn.id - 1;
    this.finals = Promise.resolve();
    for (const utterance of this.waiting) this.emit({ type: 'nothing', utterance });
    this.waiting.clear();
  }

  /** The last word on an utterance that has ended. */
  private async finish(turn: Turn) {
    const { id: utterance, heard: draft, at } = turn, over = () => this.stopped || utterance <= this.cut;
    if (over()) return;
    const settled = (event: SpeechEvent) => { this.waiting.delete(utterance); this.emit(event); };
    if (!draft.text) return settled({ type: 'nothing', utterance });
    const from = Math.min(turn.voiced, Math.max(at, draft.words[0]?.from ?? at)), to = turn.voiced, soundMs = to - at;
    let said: VoiceFinal | undefined;
    if (this.last && stopsOnly(draft.text)) this.last.onFinal?.({ by: 'draft', why: 'stop', soundMs, ms: 0, waitMs: 0 });
    else if (this.last) {
      const began = performance.now(), { answer } = this.covers(turn) ? turn.asked! : this.ask(turn);
      let timer: NodeJS.Timeout | undefined;
      const late = new Promise<undefined>((resolve) => { timer = setTimeout(() => resolve(undefined), this.last!.lateMs ?? LATE_MS); });
      const got = await Promise.race([answer, late]);
      clearTimeout(timer);
      if (over()) return;
      const waitMs = Math.round(performance.now() - began), text = got?.said?.text.trim() ?? '';
      const nothing = got?.said && !holds(draft.text) ? noise(draft.text, text) : undefined;
      const why = nothing ?? (!got ? 'late' : got.why ?? (letters(text).length > soundMs / 1000 * MOST_LETTERS + 8 ? 'odd' : conflict(draft.text, text)));
      if (!why) said = { ...got!.said!, text };
      this.last.onFinal?.({ by: nothing ? 'nothing' : said ? 'final' : 'draft', ...(got?.said && { model: got.said.model }), ...(why && { why }), soundMs, ms: got?.ms ?? waitMs, waitMs });
      if (nothing) return settled({ type: 'nothing', utterance });
    }
    if (!said) return settled({ type: 'heard', utterance, text: draft.text, words: inside(draft.words, from, to), from, to, by: 'draft', ...(this.last && { instead: true }) });
    const words = own(said, turn.asked!.upTo - turn.from) ? inside(said.words.map((word) => ({ ...word, from: turn.from + word.from, to: turn.from + word.to })), Math.min(from, turn.from + said.words[0].from), to)
      : timed(said.text, draft.words, from, to);
    settled({ type: 'heard', utterance, text: said.text, words, from: Math.min(from, words[0]?.from ?? from), to, by: 'final', model: said.model });
  }

  /** Hears a turn from its start. Says whether the words changed. */
  private async listen(turn: Turn): Promise<boolean> {
    const upTo = turn.from + turn.size / BYTES, said = await this.hear(Buffer.concat(turn.parts, turn.size)), { text, words } = letters(said.text).length ? said : { text: '', words: [] };
    const before = turn.heard, changed = bare(text) !== bare(before.text);
    turn.heard = { text, words: words.map((word) => ({ text: word.text, from: turn.from + word.from, to: turn.from + word.to })) };
    turn.upTo = upTo;
    if (!changed) return false;
    turn.news = upTo;
    const same = words.findIndex((word, i) => bare(word.text) !== bare(before.words[i]?.text ?? ''));
    turn.settled = same < 0 ? words.length : same;
    return true;
  }

  private work() {
    if (this.busy) return;
    this.busy = true;
    this.working = this.loop().catch((error) => { this.failure = { error }; this.busy = false; });
  }

  private async loop() {
    // busy is cleared together with the decision that nothing is left, so that no sound falls in between.
    while (!this.stopped) {
      const ended = this.ended[0];
      if (ended) {
        // During the silence the whole of it was usually heard already.
        if (ended.upTo < ended.voiced + TAIL / 2) await this.listen(ended);
        if (this.stopped) return;
        this.ended.shift();
        if (this.last && stopsOnly(ended.heard.text)) this.overtake(ended);
        this.waiting.add(ended.id);
        // In the order they were said, while the next one is already being heard.
        this.finals = this.finals.then(() => this.finish(ended));
        continue;
      }
      const { turn } = this;
      if (!turn || this.at - turn.from < FIRST || this.at - turn.upTo < STEP || turn.upTo >= turn.voiced + TAIL) break;
      const changed = await this.listen(turn);
      if (this.stopped) return;
      // One that ended meanwhile goes out whole.
      if (this.turn !== turn || !changed || !turn.heard.text) continue;
      const text = bare(turn.heard.text), words = turn.heard.words.map((word, i, all) => i < all.length - 1 ? word : { ...word, text: bare(word.text) });
      const from = Math.min(turn.upTo, words[0]?.from ?? turn.at);
      this.emit({ type: 'partial', utterance: turn.id, rev: ++turn.rev, text, words: inside(words, from, turn.upTo), settled: turn.settled, from, to: turn.upTo });
    }
    this.busy = false;
  }
}
