import { createHash, randomUUID } from 'node:crypto';
import { AlreadyArranged, applyOps, boardCaptions, buildSubmarineGraph, byClaudeCode, CommandError, planCommand, shownTitles, SUBMARINE_TALK_SCOPE, TALK_LIMITS, type AgentCommand, type AgentProposal, type AgentReceipt, type SubmarineContextEdit, type AppLocale, type BrainTurn, type FlowDoc, type Op, type SpeechLocale, type TalkEdit, type TalkEvent, type TalkOffer, type TalkOpened, type TalkPoint, type TalkStep, type TalkWords, worded } from '@aflow/core';
import { Refusal, SUBMARINE_ACTOR, TALK_MADE, only, type Submarine } from './agent-gate.ts';
import { requestLocale, requestSpeechLocale, withLocale } from './language.ts';
import { currentIntents, dialogueText, explicitSubmarineApproval, inputLocales, koreanOnly } from './submarine-language.ts';
import { pointingWords } from '../../web/src/submarineIntent.ts';
import { POINT_DIRECTION, hasDirectNodePlacement, reviseTalkProposal, spokenConnection, spokenEdit, spokenProposalTitle } from './submarine-spoken-edit.ts';
import { renderSubmarineSummary } from '../../core/src/submarineContext.ts';
import { errorMessage, integer } from './errors.ts';
import { ClaudeLine, type ClaudeOptions } from './submarine-claude-line.ts';
import { LunaError, type LunaOptions, type LunaReason, type ModelProfile } from './submarine-luna.ts';
import { TalkLine, type LineEvents, type ToolAnswer } from './submarine-talk-line.ts';
import { besideOf, type TalkRecord } from './submarine-talk-record.ts';
import { commandOf, composed, CUT_IN, idsIn, LEFT, lineOf, Names, nodesOf, picture, plain, RULES, savedNews, showing, talkLanguageInstruction, Texts, TOOLS, uncovered, type Entry, type News } from './submarine-talk-words.ts';

type Body = Record<string, unknown>;
type Read = (flowId: string) => { doc: FlowDoc; turns?: readonly BrainTurn[] };
export const TALK_MODEL = 'anthropic/claude-sonnet-5-6';
/**
 * One answer may take so long, with all that was joined to it, use so many tools, miss with so many proposals and have so many
 * letters. A thread that heard so many is begun anew. A talk whose screen has not been heard of for so long is closed.
 */
// alive: a browser lets the timers of a tab that is not looked at go off only once a minute.
const MOST = { ms: 45_000, tools: 12, misses: 3, answer: 2000, heard: 80, alive: 150_000 };
export type TalkMost = Partial<typeof MOST>;
/** claude: how the Claude Code of this Mac is reached. The rest is for the models that OpenCodex asks. */
export type TalkOptions = LunaOptions & { claude?: ClaudeOptions };

const REASONS: Record<LunaReason, string> = {
  aborted: '대화를 닫았습니다.',
  timeout: '대화 모델의 답이 늦어 기다리지 않습니다. 다시 말해 주세요.',
  offline: 'OpenCodex에 연결하지 못했습니다. OpenCodex가 켜져 있는지 확인한 뒤 다시 말해 주세요.',
  login: 'Codex 로그인이 필요합니다. Codex에 로그인한 뒤 다시 말해 주세요.',
  limit: '대화 모델의 사용 한도에 닿았습니다. 잠시 뒤에 다시 말해 주세요.',
  model: '고른 대화 모델을 쓸 수 없습니다. 다른 모델로 바꾸지 않았습니다.',
  failed: '대화 모델의 답을 받지 못했습니다. 다시 말해 주세요.',
};
const failed = (message: string) => new Refusal('model', dialogueText(message), { status: 502 });
/** Said when something was folded away: to whom was waiting for an answer, for words that began before it, and for a card from before it. */
const HALTED = '접힌 곳이 생겨 답을 멈췄습니다. 앞 대화는 이어받지 않습니다. 다시 말해 주세요.', LATE = '말하는 사이 접힌 곳이 생겨 보내지 않았습니다. 다시 말해 주세요.', LOWERED = '접힌 곳이 생겨 이 제안을 내렸습니다. 필요하면 다시 말해 주세요.';
/** The same, said when what was said is wiped out. */
const WIPED = '대화를 비워 답을 멈췄습니다. 다시 말해 주세요.', WIPED_CARD = '대화를 비워 이 제안을 내렸습니다. 필요하면 다시 말해 주세요.';
/** Told to the model when the answer of a tool may not have got to it. */
const UNREAD = '앞의 답이 끊겨 마지막 도구 결과가 너에게 닿지 않았을 수 있다. 지금 보드와 떠 있는 제안은 여기 적힌 대로다.';
const stopped = () => new Refusal('stale_epoch', dialogueText('중단한 작업입니다.'));
const consent = () => new Refusal('consent', dialogueText('보내는 내용이나 대화 모델이 바뀌었습니다. 화면을 새로고침하고 서브마린을 다시 켜 주세요.'), { status: 403 });
/** The person has agreed, but this talk is over: nobody was heard of for long, or another one was opened. */
const over = () => new Refusal('consent', dialogueText('대화가 닫혀 있습니다. 이어서 말하면 다시 엽니다.'), { status: 403 });
/** What a person is told. What a program said may name folders of this Mac, so it stays here. */
function told(error: unknown, model: string): Refusal {
  if (error instanceof Refusal) return error;
  if (error instanceof LunaError && byClaudeCode(model)) {
    if (error.reason === 'login') return failed('Claude Code 로그인이 필요합니다. 터미널에서 claude를 열어 로그인한 뒤 다시 말해 주세요.');
    // Whether the program is missing or only the network. These words are our own.
    if (error.reason === 'offline') return failed(dialogueText('{0} 그런 뒤 다시 말해 주세요.', dialogueText(error.message)));
  }
  if (error instanceof LunaError) return failed(REASONS[error.reason]);
  console.error('서브마린 대화 오류:', errorMessage(error));
  return failed(REASONS.failed);
}

/** The name a person knows the model by, and who gets what is sent. */
export function offerOf(model: string): TalkOffer {
  const [, family, version] = /^anthropic\/claude-([a-z]+)-([\d-]+)$/.exec(model) ?? [];
  if (family) return { model, name: 'Claude ' + family[0].toUpperCase() + family.slice(1) + ' ' + version.replaceAll('-', '.'), vendor: 'Anthropic' };
  const [maker, bare] = model.includes('/') ? model.split('/', 2) : [/^gpt-/.test(model) ? 'openai' : '', model];
  return { model, name: bare, vendor: ({ openai: 'OpenAI', anthropic: 'Anthropic', google: 'Google', xai: 'xAI' } as Record<string, string>)[maker] ?? (maker || dialogueText('OpenCodex가 연결한 곳')) };
}

/** Lines that go out one by one, for as long as an answer takes. */
export class EventLines { constructor(readonly run: (emit: (event: TalkEvent) => void) => Promise<void>) {} }

interface Words extends TalkWords { points: TalkPoint[]; epoch: number; actor: string; locale: AppLocale; speech: SpeechLocale }

/** One utterance and the answer to it, from when it arrives until its stream ends. */
class Round {
  tools = 0; misses = 0; text = ''; item = ''; ended = false;
  /** A tool has answered, and nothing was heard from the model since. */
  unread = false;
  /** Its words went into the answer before. They are never sent twice. */
  joined = false;
  /** It was begun once more on a new connection after one broke. That is tried only once. */
  retried = false; again = false;
  /** How often it was begun. Only the last time counts: the connection may be lost again while one is being made. */
  starts = 0;
  /** The nodes it is about, the proposal it shows, and whether the answer is written down. */
  readonly nodes = new Set<string>(); edit?: TalkEdit; kept = false;
  /** The person has agreed to what is shown, and it is saved after this answer. */
  agreed = false;
  /** What was heard before it, and what happened meanwhile. Kept for a connection that has to be made anew. */
  entry?: Entry; news: News[] = [];
  readonly over: Promise<void>;
  private close!: () => void;
  private timer?: NodeJS.Timeout;
  private until = 0;
  constructor(private readonly turn: number, readonly words: Words, /** The boundary it was said after. */ readonly fold: number, readonly check: () => void, private readonly emit: (event: TalkEvent) => void, ms: number, private readonly late: (round: Round) => void) {
    this.over = new Promise((done) => { this.close = done; });
    this.last(performance.now() + ms);
  }
  private last(until: number) { this.until = until; clearTimeout(this.timer); this.timer = setTimeout(() => this.late(this), until - performance.now()); }
  /** The answer goes on here, and with it the time it has. */
  continues(before: Round) { this.joined = true; this.last(before.until); }
  send(step: TalkStep) { if (!this.ended) this.emit({ ...step, turn: this.turn }); }
  end(step?: TalkStep) {
    if (this.ended) return;
    if (step) this.send(step);
    this.ended = true;
    clearTimeout(this.timer);
    this.close();
  }
  fail({ code, message }: Refusal) { this.end({ type: 'error', code, message }); }
}

/** The talk of one session: one thread that goes on, and the board it is about. */
class Conversation {
  private readonly ending = new AbortController();
  private opening?: Promise<TalkLine | ClaudeLine>;
  private line?: TalkLine | ClaudeLine;
  /** What was said and is not over, and which of them is being answered. */
  private readonly rounds = new Set<Round>();
  private round?: Round;
  private count = 0;
  /** Words go to the model one after another. */
  private turnstile: Promise<void> = Promise.resolve();
  private names = new Names();
  private readonly texts = new Texts();
  /** The nodes that were talked about last, the latest first. Their texts go before others. */
  private topics: string[] = [];
  private entries: Entry[] = [];
  private news: News[] = [];
  /** What was said and decided beside the board, as far as the model knows of it. */
  private beside = new Set<string>();
  /** The board as the model saw it last, and the last version whose change it was told of. */
  private seen = { rev: -1, board: '' };
  private toldOf = -1;
  /** An answer was stopped before it was known that the model had read what a tool said last. */
  private unsure = false;
  private card?: { id: string; ops: readonly Op[]; epoch: number; rev: number; command: AgentCommand; layout?: TalkWords['layout'] };
  private readonly edits = new Map<string, TalkEdit>();
  /** The boundary that all of the above came after, and the card that went with the last thread that had to end. */
  private fold: number;
  private lowered?: { id: string; why: string };
  /** Something that was never written down went with it, so only this talk knows that there was more. */
  private omitted = false;
  private heard = 0;
  /** An answer is being begun once more on a new connection. */
  private retrying?: Promise<void>;
  private connecting?: Promise<boolean>;
  /** The programs of threads that had to end. */
  private gone: Promise<unknown> = Promise.resolve();

  constructor(readonly session: string, readonly flowId: string, readonly number: number, private readonly submarine: Submarine, private readonly read: Read,
    private readonly profile: ModelProfile, private readonly options: TalkOptions, private readonly most: typeof MOST, private readonly record: TalkRecord,
    private readonly locale: AppLocale, private readonly speech: SpeechLocale) {
    const { messages, turns } = record.past(flowId), past = besideOf(messages, turns);
    this.fold = record.fold(flowId).n;
    this.entries = past.map(({ entry }) => entry);
    this.beside = new Set(past.map(({ key }) => key));
  }

  private localized<T>(work: () => T, round = this.round): T {
    return withLocale(round?.words.locale ?? this.locale, work, round?.words.speech ?? this.speech);
  }

  /** Done when agreed to, so that the first words do not wait for the program. */
  async warm() { await this.connect(); }
  get closed() { return this.ending.signal.aborted; }
  get answering() { return [...this.rounds].some(({ ended }) => !ended); }

  async close() {
    this.ending.abort();
    for (const round of this.rounds) if (!round.ended) { this.keep(round, { cut: true }); this.localized(() => round.fail(stopped()), round); }
    this.round = undefined;
    this.down('withdrawn');
    await Promise.all([this.gone, this.opening?.then((line) => line.close(), () => {})]);
  }

  // ---------------- 말 ----------------
  async say(words: Words, check: () => void, window: AbortSignal, emit: (event: TalkEvent) => void) {
    this.folded();
    const round = new Round(++this.count, words, this.fold, check, emit, this.most.ms, (late) =>
      this.lost(late, failed(dialogueText('{0}초 안에 답을 마치지 못해 멈췄습니다. 다시 말해 주세요.', Math.round(this.most.ms / 1000)))));
    // They began on a board that showed more than this one.
    if (words.rev !== undefined && words.rev < this.record.fold(this.flowId).rev) return round.fail(new Refusal('conflict', dialogueText(LATE)));
    this.rounds.add(round);
    const left = () => this.unheard(round);
    window.addEventListener('abort', left, { once: true });
    if (window.aborted) left();
    this.turnstile = this.turnstile.then(() => this.localized(() => this.begin(round), round)).catch((error) => this.localized(() => this.lost(round, error), round));
    await round.over;
    this.rounds.delete(round);
    window.removeEventListener('abort', left);
  }

  /** Joined to the answer that is going on, or begun anew when that takes no more words. Claude Code never takes any: there the answer ends where it is, and the thread goes on with what it was asked and has said. */
  private async begin(round: Round) {
    if (round.ended) return;
    round.check();
    // A window counts on at once when it stops its work, even if the stop itself got lost.
    this.interrupted(round.words.epoch);
    const titleChange = spokenProposalTitle(round.words.text);
    for (;;) {
      await this.settling();
      if (round.ended || this.folded()) return;
      const { round: running, line } = this;
      if (!running || running.ended) break;
      if (titleChange !== undefined) {
        await running.over;
        break;
      }
      if (line?.answering && (line instanceof ClaudeLine || running.words.locale !== round.words.locale || running.words.speech !== round.words.speech)) {
        this.halt(running);
        running.end({ type: 'done', continued: true });
        break;
      }
      if (line?.answering) {
        const { input, sent } = this.compose(round);
        try { if (await line.steer(input, () => { this.join(running, round); sent(); })) return; }
        // A thread that had to end took these words with it.
        catch (error) { if (this.line === line) throw error; }
        if (this.line !== line) continue;
      }
      await running.over;
      break;
    }
    if (titleChange !== undefined) {
      if (round.ended || this.folded()) return;
      round.check();
      this.renameCard(round, titleChange);
      return;
    }
    await this.start(round);
  }

  /** Waits until there is a thread that may be spoken to. Two that open one at the same time would leave a program behind. */
  private async settling() { for (let last; this.retrying !== last;) await (last = this.retrying); }
  /**
   * Whether something was folded away since the last look. A thread sends all that ever went into it with every question, and
   * nobody can tell in what words it speaks of it. So it ends here with all that was asked of it, and none of that is asked again.
   */
  folded(): boolean {
    if (this.closed) return false;
    const { n } = this.record.fold(this.flowId);
    if (n === this.fold) return false;
    this.omitted ||= !!(this.entries.length || this.news.length || this.card);
    this.fold = n;
    this.renew(HALTED, LOWERED);
    return true;
  }
  /** The person wiped out what was said. It ends in the same way, but is no boundary, and nothing is told of it. */
  forgotten() {
    if (this.closed) return;
    // What is cut off now was wiped out as well, so it is not written down after all.
    for (const round of this.rounds) round.kept = true;
    this.fold = this.record.fold(this.flowId).n;
    this.renew(WIPED, WIPED_CARD);
    this.omitted = false;
    this.beside = new Set(this.aside().map(({ key }) => key));
  }
  /** Ends the thread with all that was asked of it and what it showed, and opens one that knows nothing. */
  private renew(halted: string, lowered: string) {
    this.drop();
    this.round = undefined;
    for (const round of this.rounds) if (!round.ended) this.localized(() => {
      const message = dialogueText(halted);
      this.keep(round, { cut: true, error: message });
      round.fail(new Refusal('conflict', message));
    }, round);
    if (this.card) {
      this.lowered = { id: this.card.id, why: lowered };
      this.submarine.clear();
      this.down('withdrawn');
    }
    this.entries = []; this.news = []; this.topics = [];
    this.beside.clear(); this.edits.clear();
    this.names = new Names();
    this.seen = { rev: -1, board: '' }; this.toldOf = -1;
    this.retrying = this.connect().then(() => {}, () => {});
  }

  private drop() {
    const { line } = this;
    this.line = undefined;
    if (line) this.gone = Promise.all([this.gone, line.close()]);
  }

  /** The model has the words now, so what it says from here on goes to them. */
  private join(running: Round, round: Round) {
    if (round.ended) return;
    if (this.round !== running) return this.lost(round, failed('말을 전하는 사이 앞의 답이 멈췄습니다. 다시 말해 주세요.'));
    this.keep(running);
    for (const id of running.nodes) round.nodes.add(id);
    round.continues(running);
    running.end({ type: 'done', continued: true });
    this.round = round;
    round.send({ type: 'heard', joined: true });
  }

  private async start(round: Round) {
    const mine = ++round.starts;
    await this.line?.quiet();
    if (this.heard >= this.most.heard) this.drop();
    const anew = await this.connect(), { line } = this;
    if (mine !== round.starts) return;
    if (round.ended || this.closed) return round.fail(stopped());
    if (this.folded()) return;
    round.check();
    const { input, sent } = this.compose(round, anew);
    this.round = round;
    round.send({ type: 'heard', ...(round.again && { again: true }) });
    try { await line!.start(input, sent); }
    // A line that broke has told so itself, and may already be tried once more.
    catch (error) { if (line!.live) throw error; }
  }

  /** Says whether the thread is a new one, which knows nothing yet. */
  private async connect(): Promise<boolean> {
    if (this.line?.live) return !this.heard;
    return this.connecting ??= this.reach().finally(() => { this.connecting = undefined; });
  }
  private async reach(): Promise<boolean> {
    await this.gone;
    if (this.closed) throw stopped();
    let line: TalkLine | ClaudeLine | undefined;
    const { n } = this.record.fold(this.flowId), current = () => !this.closed && this.record.fold(this.flowId).n === n;
    const mine = () => !!line && line === this.line;
    const events: LineEvents = {
      open: current,
      delta: (text, item) => { if (mine()) this.delta(text, item); },
      tool: (name, given) => mine() ? this.localized(() => this.use(name, given)) : { ok: false, text: '끝난 대화다.' },
      compacted: () => { if (mine()) { this.texts.forget(); this.seen.board = ''; } },
      over: (error) => { if (mine()) this.localized(() => this.over(error)); },
    };
    const rules = RULES + '\n\nLanguage settings and their clarification and confirmation rules apply only to the current turn. Use the <output-language> block only when it starts the turn. If absent, use these defaults for this turn, even after a language change: ' + talkLanguageInstruction('ko', 'ko-KR');
    line = await (this.opening = byClaudeCode(this.profile.model) ? ClaudeLine.open(this.profile, this.options.claude ?? {}, rules + CUT_IN, TOOLS, events, this.ending.signal)
      : TalkLine.open(this.profile, this.options, rules, TOOLS, events, this.ending.signal));
    if (this.closed) throw stopped();
    // It never lets anything through, and has heard nothing yet.
    if (!current()) { await line.close(); return this.reach(); }
    this.line = line;
    this.heard = 0;
    this.unsure = false;
    this.texts.forget();
    return true;
  }

  /** What goes up with an utterance. Only sent, called once the model has it, notes that it was seen and told. */
  private compose(round: Round, anew = false): { input: string; sent: () => void } {
    const { doc, turns } = this.board(round), { rev } = doc.flow, { text } = round.words, clear = uncovered(doc, turns, this.names), past = this.record.past(this.flowId), beside = this.aside(past).filter(({ key }) => !this.beside.has(key));
    const points = round.words.points.map((point) => ({ ...point, nodes: point.nodes.filter((id) => showing(doc, id)) }));
    this.about(round, [...points.flatMap(({ nodes }) => nodes), ...called(doc, turns, text)]);
    const board = picture(doc, this.names, { turns, first: this.topics }), changed = board !== this.seen.board, texts = this.texts.next(doc, this.names, this.topics);
    const waiting = this.news.length, news = [...round.news, ...this.news, ...((changed || texts.text) && this.toldOf >= 0 && rev > this.toldOf ? ['사람이 보드를 직접 고쳤다.'] : [])];
    const { unsure } = this;
    const before = anew ? [...this.entries.slice(0, round.entry ? this.entries.indexOf(round.entry) : undefined), ...beside.map(({ entry }) => entry)].map(lineOf) : [];
    const lately = news.map((one) => typeof one === 'string' ? one : one(doc)).map(clear);
    let card: string | undefined;
    if ((anew || unsure) && this.card) try { card = this.preview(doc, turns, this.card.ops); } catch { /* The board has moved on, and it can no longer be confirmed. */ }
    return {
      input: (koreanOnly(round.words.locale, round.words.speech) ? '' :
        '<output-language>' + talkLanguageInstruction(round.words.locale, round.words.speech) + '</output-language>\n') + composed({ before, points, text, news: [...anew && (past.left || this.omitted) ? [LEFT] : [], ...unsure ? [UNREAD + (this.card ? '' : ' 지금 떠 있는 제안은 없다.')] : [], ...lately, ...anew ? [] : beside.map(({ entry }) => lineOf(entry))], ...((anew || changed) && { board }), texts: texts.text, ...(card && { card }) }, this.names),
      sent: () => {
        this.heard += 1;
        this.unsure = false;
        texts.sent();
        this.seen = { rev, board };
        this.toldOf = Math.max(this.toldOf, rev);
        this.news.splice(0, waiting);
        round.news = news;
        for (const { key, entry } of beside) if (!this.beside.has(key)) { this.beside.add(key); this.entries.push(entry); }
        this.said(round);
        if (this.entries.length > 200) this.entries.splice(0, 100);
      },
    };
  }

  /** What was said and decided at the assistant beside the board, without what was said here. */
  private aside({ messages, turns } = this.record.past(this.flowId)) { return besideOf(messages.filter(({ submarine }) => !submarine), turns); }
  private about(round: Round, nodes: readonly string[]) { for (const id of nodes) round.nodes.add(id); this.topics = [...new Set([...nodes, ...this.topics])].slice(0, 12); }

  /** The board of now, with its nodes where the screen shows them. */
  private board({ words: { layout } }: Round) {
    const { doc, turns } = this.read(this.flowId), at = new Map(doc.flow.arrange === 'free' ? [] : layout?.map((place) => [place.id, place]));
    return { doc: at.size ? { ...doc, flow: { ...doc.flow, arrange: 'free' as const }, nodes: doc.nodes.map((one) => ({ ...one, x: at.get(one.id)?.x ?? one.x, y: at.get(one.id)?.y ?? one.y })) } : doc, turns };
  }
  /** The board as it would be with an edit, and what will be gone from it. */
  private preview(doc: FlowDoc, turns: readonly BrainTurn[] | undefined, ops: readonly Op[]) {
    const fresh = ops.flatMap((op) => op.op === 'node.add' ? [op.node.id] : []), after = applyOps(doc, [...ops]), on = new Set(after.nodes.map(({ id }) => id)), titles = shownTitles(doc, turns);
    const named = (ids: readonly string[]) => ids.filter((id) => showing(doc, id)).map((id) => (this.names.of(id) ?? '') + '[' + plain(titles.get(id)!) + ']').join(', ');
    const gone = named(doc.nodes.flatMap(({ id }) => on.has(id) ? [] : [id])), written = named(ops.flatMap((op) => op.op === 'node.update' && op.set.body !== undefined && on.has(op.id) ? [op.id] : []));
    return picture(after, this.names, { turns, fresh, first: fresh }) + (gone && '\n지울 노드: ' + gone) + (written && '\n본문을 고칠 노드: ' + written);
  }

  // ---------------- 답 ----------------
  private delta(text: string, item: string) {
    const { round } = this;
    if (!round || round.ended) return;
    if (round.item && round.item !== item && round.text) text = '\n' + text;
    round.item = item;
    round.unread = false;
    round.text += text;
    round.send({ type: 'delta', text });
    if (round.text.length > this.most.answer) { this.halt(round); round.end({ type: 'done' }); }
  }

  private over(error?: LunaError) {
    if (this.folded()) return;
    const { round } = this;
    if (!round || round.ended) return;
    if (error && !round.joined && !round.retried && ['offline', 'failed'].includes(error.reason)) {
      round.retried = round.again = true;
      round.text = round.item = '';
      this.retrying = this.start(round).catch((again) => this.lost(round, again));
      return;
    }
    if (error) return this.lost(round, error);
    this.round = undefined;
    this.keep(round);
    // What answers joined words may have come before it was known that they were joined.
    round.end({ type: 'done', ...(!round.text.trim() && !round.tools && !round.joined && { empty: true }) });
  }

  /** The words are with the model. */
  private said(round: Round) {
    if (round.entry) return;
    this.entries.push(round.entry = { who: '사람', text: round.words.text });
    this.noted(round);
  }
  private noted({ words, fold }: Round) { this.record.note(this.flowId, { role: 'user', actor: words.actor, body: words.text, model: this.profile.model, submarine: {}, fold }); }
  /** What there is of the answer, for the model and for the person. */
  private keep(round: Round, { cut = false, error }: { cut?: boolean; error?: string } = {}) {
    if (round.kept) return;
    round.kept = true;
    const text = round.text.trim(), { edit } = round, nodes = [...round.nodes];
    if (text) this.entries.push({ who: '서브마린', text: text + (cut ? ' (여기서 멈춤)' : ''), edit });
    if (!text && !edit && !error) return;
    if (!round.entry) this.noted(round);
    this.record.note(this.flowId, { role: 'assistant', actor: SUBMARINE_ACTOR, body: text, model: this.profile.model, status: error ? 'error' : cut ? 'canceled' : 'done', error: error ?? null, fold: round.fold, submarine: { nodes, ...(edit && { edit: { ...edit } }) } });
  }
  /** The card is no longer up. */
  private down(state: TalkEdit['state']) {
    const { card } = this;
    this.card = undefined;
    if (card) this.decided(card.id, state);
  }
  /** What came of a proposal, also of one that was saved long before. */
  decided(proposal: string, state: TalkEdit['state']) {
    const edit = this.edits.get(proposal);
    if (edit) edit.state = state;
    this.record.settled(this.flowId, proposal, state);
  }
  private halt(round: Round, error?: string) {
    if (this.round !== round) { if (error) this.keep(round, { cut: true, error }); return; }
    this.round = undefined;
    this.line?.interrupt();
    if (round.unread && this.line instanceof ClaudeLine) { this.unsure = true; this.texts.forget(); this.seen.board = ''; }
    this.keep(round, { cut: true, error });
  }
  /** Words that come to no answer may have been about what is shown, so that does not hold any more. No error: nobody is there to read one. */
  private lost(round: Round, error?: unknown) {
    if (round.ended) return;
    const refusal = error === undefined ? undefined : told(error, this.profile.model);
    this.halt(round, refusal && refusal.code !== 'stale_epoch' ? refusal.message : undefined);
    if (this.card) {
      this.submarine.clear();
      this.down('withdrawn');
      this.news.push('새 말에 답을 마치지 못해 떠 있던 제안을 내렸다. 저장되지 않았다.');
    }
    if (refusal) round.fail(refusal); else round.end();
  }

  // ---------------- 도구 ----------------
  private use(name: string, given: Body): ToolAnswer {
    const { round } = this, no = (text: string): ToolAnswer => ({ ok: false, text });
    if (!round || round.ended) return no('사람이 멈췄다. 더 하지 않는다.');
    try { round.check(); } catch (error) { this.lost(round, error); return no('사람이 멈췄다. 더 하지 않는다.'); }
    // The board may have changed without a word of it. What the tool would say must not go to a thread that has to end.
    if (this.folded()) return no('여기서 끝난 대화다.');
    round.unread = true;
    if (++round.tools > this.most.tools) {
      if (round.tools > this.most.tools + 3) this.lost(round, failed('답을 정하지 못해 멈췄습니다. 조금 나눠서 다시 말해 주세요.'));
      return no('도구를 너무 많이 썼다. 더 부르지 말고 지금까지 된 일을 사람에게 말한다.');
    }
    if (name === 'point') {
      const nodes = (Array.isArray(given.nodes) ? given.nodes : []).slice(0, 8).flatMap((one) => this.names.id(one) ?? []).filter((id) => showing(this.board(round).doc, id));
      if (!nodes.length) return no('보드에 없는 기호다.');
      this.about(round, nodes);
      round.send({ type: 'point', nodes });
      return { ok: true, text: '짚었다.' };
    }
    if (name === 'withdraw') {
      if (round.words.locale !== 'ko' && !currentIntents(round.words.text).some(({ intent }) =>
        intent.kind === 'cancel' || ('instead' in intent && intent.instead))) {
        return no(dialogueText('이 제안을 취소하라는 요청을 확인하지 못했습니다.'));
      }
      if (this.card) this.submarine.withdraw(this.flowId, { session_id: this.session, epoch: round.words.epoch, proposal_id: this.card.id });
      this.down('withdrawn');
      round.send({ type: 'withdrawn' });
      return { ok: true, text: '제안을 거뒀다. 보드는 처음 그대로다.' };
    }
    if (name === 'read') {
      const { doc } = this.board(round), asked = (Array.isArray(given.nodes) ? given.nodes : []).flatMap((one) => this.names.id(one) ?? []).filter((id) => showing(doc, id)), nodes = asked.slice(0, 8), left = asked.slice(8);
      if (!nodes.length) return no('보드에 없는 기호다.');
      this.about(round, nodes);
      return { ok: true, text: this.texts.read(doc, this.names, nodes) + (left.length ? '\n한 번에 8개까지 읽는다. 아직 읽지 않은 것: ' + left.map((id) => this.names.of(id)).join(', ') : '') };
    }
    if (name === 'confirm') {
      const { card } = this;
      if (!card) return no('떠 있는 제안이 없다. 저장할 것이 없다.');
      // Nobody has agreed yet to what came up after these words, least of all to what this answer has made itself.
      if (card.id !== round.words.card) return no('이 제안은 사람이 이번 말보다 먼저 본 것이 아니다. 저장하지 않는다. 사람이 보고 나서 저장하자고 하면 그때 부른다.');
      if (!explicitSubmarineApproval(round.words.text)) return no('이번 말은 저장하자는 말이 아니다. 저장하지 않는다. 그 말에만 답한다.');
      if (!round.agreed) round.send({ type: 'confirm', proposal_id: card.id });
      round.agreed = true;
      return { ok: true, text: '받았다. 이 답이 끝나면 화면이 저장한다. 저장됐는지는 다음 <그사이>에 온다. 이번 답에서는 더 고치지 않는다.' };
    }
    if (name !== 'propose') return no('없는 도구다.');
    if (round.agreed) return no('사람이 저장하자고 한 제안을 바꾸게 되므로 이번 답에서는 더 제안하지 않는다. 더 고칠 것은 저장된 뒤에 한다고 말한다.');
    if (round.misses >= this.most.misses) return no('이번 말에서는 더 제안하지 않는다. 무엇이 안 되는지 사람에게 솔직히 말한다.');
    return this.propose(round, given.ops);
  }

  private grounding(doc: FlowDoc, turns: readonly BrainTurn[] = []) {
    const graph = buildSubmarineGraph(boardCaptions(doc, turns));
    return { graph, title: (id: string) => graph.nodes.get(id)?.title ?? '', allowed: (id: string) => showing(doc, id) };
  }

  private presentProposal(proposal: AgentProposal, locale: AppLocale): AgentProposal {
    if (locale === 'ko') return proposal;
    const { summary, steps, warnings, receipt } = proposal;
    const translate = (item: string) => dialogueText(item);
    const localizedSteps = (items: NonNullable<AgentProposal['steps']>) =>
      items.map((item) => ({ ...item, summary: renderSubmarineSummary(locale, item.summary) }));
    return {
      ...proposal, summary: renderSubmarineSummary(locale, summary, steps), warnings: warnings.map(translate),
      ...(steps && { steps: localizedSteps(steps) }),
      ...(receipt && { receipt: {
        ...receipt, summary: renderSubmarineSummary(locale, receipt.summary, receipt.steps),
        ...(receipt.steps && { steps: localizedSteps(receipt.steps) }),
      } }),
    };
  }

  private renameCard(round: Round, change: Parameters<typeof reviseTalkProposal>[2]) {
    const { doc, turns = [] } = this.board(round), card = this.card;
    const { text, rev } = round.words;
    this.said(round);
    round.send({ type: 'heard' });
    const finish = (text: string) => {
      round.text = text;
      round.send({ type: 'delta', text });
      this.keep(round);
      round.end({ type: 'done' });
    };
    const current = card && card.id === round.words.card && card.rev === doc.flow.rev && (rev === undefined || rev === card.rev);
    const changed = reviseTalkProposal(current ? card.command : undefined, text, change);
    if ('question' in changed) return finish(changed.question);
    const { command } = changed;
    try {
      const count = command.type === 'edit' ? command.ops.length : 1;
      const { targets } = planCommand(doc, command, Array.from({ length: count }, (_, i) => ({ node: 'try_n' + i, edge: 'try_e' + i })), turns);
      const nodes = targets.nodes.filter(id => doc.nodes.some(node => node.id === id));
      if (nodes.some(id => !showing(doc, id))) return finish(dialogueText('이 편집을 제안하지 못했습니다. 대상과 자리를 확인해 주세요.'));
      this.working(round, nodes);
      const { visible } = this.publishProposal(round, doc, command, card?.layout);
      this.unsure = true;
      finish(visible.summary);
    } catch (error) {
      if (!(error instanceof CommandError || error instanceof Refusal)) throw error;
      finish(dialogueText('이 편집을 제안하지 못했습니다. 대상과 자리를 확인해 주세요.'));
    }
  }

  private propose(round: Round, ops: unknown): ToolAnswer {
    const { doc, turns } = this.board(round), clear = uncovered(doc, turns, this.names);
    if (doc.flow.rev !== this.seen.rev) {
      this.seen = { rev: doc.flow.rev, board: picture(doc, this.names, { turns }) };
      this.toldOf = doc.flow.rev;
      const { text, sent } = this.texts.next(doc, this.names, this.topics);
      sent();
      return { ok: false, text: '그사이 보드가 바뀌어 이 제안은 띄우지 않았다. 새 보드를 보고 다시 정한다.\n' + this.seen.board + (text ? '\n바뀐 글:\n' + text : '') };
    }
    const miss = (error: unknown): ToolAnswer => { round.misses += 1; return { ok: false, text: '제안하지 못했다: ' + (error instanceof CommandError && error.step ? error.step + '번째 단계: ' : '') + plain(clear(errorMessage(error)), 400) + (this.card ? ' 앞의 제안은 그대로 떠 있다.' : '') }; };
    let command: ReturnType<typeof commandOf> | SubmarineContextEdit;
    let nodes: string[];
    const cues = round.words.points.map(({ how, said, nodes }) => ({ sure: how === 'sure', said, nodes }));
    const authority = this.grounding(doc, turns);
    const ends = spokenConnection(round.words.text, cues, authority);
    if (ends === 'unclear') return { ok: false, text: dialogueText(POINT_DIRECTION) };
    const direct = hasDirectNodePlacement(round.words.text) ? spokenEdit(doc, turns ?? [], round.words.text, authority, cues) : undefined;
    if (direct?.kind === 'clarify') return { ok: false, text: direct.text };
    if (direct?.command?.type === 'add' || direct?.command?.type === 'insert') {
      // The transcript fixed this exact edit. The model's spelling or chosen placement cannot override it.
      command = direct.command;
      nodes = direct.focus;
    } else try {
      command = commandOf(doc, this.names, ops, this.texts, turns);
      const connected = command.ops.flatMap((op) => op.op === 'edge.add' && !op.edge.source.startsWith('$') && !op.edge.target.startsWith('$') ? [op] : []);
      if (ends && (command.ops.length !== 1 || connected[0]?.edge.source !== ends.from || connected[0]?.edge.target !== ends.to) ||
          !ends && connected.length && cues.length && !koreanOnly() && inputLocales().some((locale) => pointingWords(round.words.text, locale).length > 1)) {
        return { ok: false, text: dialogueText(POINT_DIRECTION) };
      }
      const addressed = currentIntents(round.words.text).find(({ locale, intent }) => locale !== 'ko' && 'title' in intent)?.intent;
      if (addressed && 'title' in addressed) {
        const titles = command.ops.flatMap((op) => op.op === 'node.add' ? [op.node.title] : op.op === 'node.update' && op.set.title !== undefined ? [op.set.title] : []);
        if (titles.length !== 1 || titles[0] !== addressed.title) return { ok: false, text: dialogueText('사용자가 정한 이름을 그대로 써 주세요.') };
      }
      // The gate takes the card down before it looks at a new edit. One that cannot be done must not cost the person the old one.
      planCommand(doc, command, command.ops.map((_, i) => ({ node: 'try_n' + i, edge: 'try_e' + i })), turns);
      nodes = nodesOf(doc, command);
    } catch (error) {
      // Nothing went wrong, and nothing has to be shown.
      if (error instanceof AlreadyArranged) return { ok: true, text: error.message + ' 바뀔 것이 없어 제안은 띄우지 않았다. 사람에게 그대로 말한다.' + (this.card ? ' 앞의 제안은 그대로 떠 있다.' : '') };
      return miss(error);
    }
    this.working(round, nodes);
    // A check of a board that runs names its nodes, whether they show or not.
    const told = (warnings: readonly string[]) => doc.flow.mode !== 'concept' && doc.nodes.some(({ id }) => !showing(doc, id)) ? '실행하기 전에 손볼 곳이 있다. 접힌 곳이 있어 자세히 적지 않는다.' : plain(clear(warnings.join(' ')), 600);
    try {
      const { proposal } = this.publishProposal(round, doc, command, round.words.layout);
      return { ok: true, text: '제안이 보드에 떴다. 아직 저장 전이다.\n' + this.preview(doc, turns, proposal.ops) + (proposal.warnings.length ? '\n주의: ' + told(proposal.warnings) : '') };
    } catch (error) {
      return miss(error);
    }
  }

  private working(round: Round, nodes: string[]) {
    this.about(round, nodes);
    round.send({ type: 'working', nodes });
  }

  private publishProposal(round: Round, doc: FlowDoc, command: AgentCommand, layout: TalkWords['layout']) {
    const { epoch } = round.words;
    const request = { session_id: this.session, epoch, request_id: TALK_MADE + randomUUID(), base_rev: doc.flow.rev, command, ...(layout && { layout }) };
    try {
      const proposal = this.submarine.propose(this.flowId, request);
      this.down('replaced');
      const visible = this.presentProposal(proposal, round.words.locale);
      round.send({ type: 'proposal', request, proposal: { ...visible, binding: bindingOf(this.flowId, request, visible) } });
      const edit = round.edit = { proposal_id: proposal.proposal_id, summary: proposal.summary, state: 'open' as const };
      this.edits.set(proposal.proposal_id, edit);
      this.card = { id: proposal.proposal_id, ops: proposal.ops, epoch, rev: proposal.base_rev, command, layout };
      const after = applyOps(doc, [...proposal.ops]);
      for (const id of idsIn(proposal.ops)) if (after.nodes.some((node) => node.id === id)) round.nodes.add(id);
      return { proposal, visible };
    } catch (error) {
      this.down('withdrawn');
      round.send({ type: 'withdrawn' });
      throw error;
    }
  }

  // ---------------- 화면에서 일어난 일 ----------------
  /** The board that a confirmation is about to change. Throws while something is being said or answered: what is shown may be about to change. */
  settled(proposal: unknown): FlowDoc {
    this.folded();
    if (this.lowered?.id === proposal) throw new Refusal('stale_proposal', dialogueText(this.lowered!.why));
    if (this.answering) throw new Refusal('busy', dialogueText('말과 답이 끝난 뒤 확정해 주세요.'));
    return this.read(this.flowId).doc;
  }
  interrupted(epoch: number) {
    const cut = [...this.rounds].filter((one) => !one.ended && one.words.epoch < epoch), down = !!this.card && this.card.epoch < epoch;
    if (!cut.length && !down) return;
    this.news.push('사람이 하던 일을 멈췄다.' + (down ? ' 떠 있던 제안도 내려갔다.' : ''));
    if (down) this.down('withdrawn');
    for (const round of cut) { this.halt(round); round.fail(stopped()); }
  }
  /** made: the version that first made what this took back or made again. */
  saved(receipt: AgentReceipt, before: FlowDoc, made = receipt.rev) {
    const { rev, receipt_id } = receipt, boundary = this.record.fold(this.flowId);
    this.down('saved');
    // Saving it folded something away, and then the card was taken down as if nobody had wanted it.
    if (this.lowered?.id === receipt_id) this.decided(receipt_id, 'saved');
    this.news.push(savedNews(receipt, [before, this.read(this.flowId).doc], made <= Math.max(boundary.rev, this.record.wiped(this.flowId))));
    // This change is told in words of its own. Only what comes after it was done by hand.
    if (this.toldOf === rev - 1) this.toldOf = rev;
  }
  refused(message: string) { this.down('withdrawn'); this.news.push('사람이 확정하려 했지만 저장되지 않았다: ' + message); }
  /** The screen takes a card down by itself, too. */
  cancelled(proposal: unknown) { if (this.card?.id === proposal) { this.down('withdrawn'); this.news.push('떠 있던 제안이 저장되지 않고 내려갔다. 사람이 취소했거나, 새 말이 끊겼거나, 보드가 바뀌어서다.'); } }
  replaced() { if (this.card) { this.down('withdrawn'); this.news.push('사람이 되돌리기를 눌러 떠 있던 제안이 내려갔다.'); } }

  /** The window went away before the answer was over. */
  private unheard(round: Round) {
    if (round.ended) return;
    if (this.round === round) this.news.push('앞의 답은 화면에 끝까지 닿지 않았다.');
    this.lost(round);
  }
}

/** The nodes that words call by their name. Speech does not keep the spaces of a name. */
function called(doc: FlowDoc, turns: readonly BrainTurn[] | undefined, text: string): string[] {
  const bare = (words: string) => words.replace(/\s/g, ''), said = bare(text);
  return [...shownTitles(doc, turns)].filter(([id, title]) => bare(title).length > 1 && said.includes(bare(title)) && showing(doc, id)).map(([id]) => id);
}

/** Binds a preview, with all that is shown of it, to the one request it answers. */
export const bindingOf = (flowId: string, request: object, proposal: object) =>
  createHash('sha256').update(JSON.stringify(['submarine-proposal-v1', flowId, request, proposal])).digest('hex');

/** Joins the talk of the session that is on with its model. What the person agreed to is known here only, so a restart asks again. */
export class SubmarineTalk {
  get offer(): TalkOffer { return offerOf(this.profile.model); }
  private now?: Conversation;
  /** The highest number of an opening that came or was taken back. Requests may overtake each other. */
  private last = { session: '', open: 0 };
  private clock?: NodeJS.Timeout;
  private readonly closing = new Set<Promise<void>>();
  private readonly profile: ModelProfile;
  private readonly most: typeof MOST;

  constructor(private readonly submarine: Submarine, private readonly read: Read, private readonly record: TalkRecord, private readonly options: TalkOptions, model = TALK_MODEL, most: TalkMost = {}) {
    this.most = { ...MOST, ...most };
    this.profile = { model, effort: 'low', timeoutMs: this.most.ms };
    // What a talk showed before the server ended belongs to no talk now.
    submarine.clear();
  }

  private agreed(body: Body) { if (body.consent !== SUBMARINE_TALK_SCOPE || body.model !== this.offer.model) throw consent(); }

  /** The number of an opening, or what stands for it when the window gives none. */
  private numbered(session: unknown, given: unknown, otherwise: (last: number) => number) {
    const last = this.last.session === session ? this.last.open : 0, open = given === undefined ? otherwise(last) : integer(given, 'open');
    this.last = { session: String(session), open: Math.max(last, open) };
    return { open, late: open <= last };
  }

  /** window: aborted when the window no longer waits for this. Nobody would close the talk then. */
  async open(flowId: string, body: Body, window: AbortSignal): Promise<TalkOpened> {
    only(body, ['session_id', 'epoch', 'consent', 'model', 'open']);
    const check = this.submarine.reading(flowId, body);
    this.agreed(body);
    const { open, late } = this.numbered(body.session_id, body.open, (last) => last + 1);
    if (late) throw stopped();
    this.close();
    const mine = this.now = new Conversation(body.session_id as string, flowId, open, this.submarine, this.read, this.profile, this.options, this.most, this.record, requestLocale(), requestSpeechLocale());
    const left = () => { if (this.now === mine) this.close(); };
    window.addEventListener('abort', left, { once: true });
    try {
      if (window.aborted) throw stopped();
      await mine.warm();
      check();
      if (this.now !== mine) throw stopped();
    } catch (error) { const { closed } = mine; left(); throw closed ? stopped() : told(error, this.offer.model); }
    finally { window.removeEventListener('abort', left); }
    this.watch(mine);
    return { ...this.offer, ...(this.record.past(flowId).left && { left: true }) };
  }

  /** The screen is still there. */
  alive(flowId: string, body: Body) {
    only(body, ['session_id', 'epoch', 'open']);
    this.submarine.reading(flowId, body);
    this.watch(this.meant(body));
    return { ok: true };
  }
  /** The talk that a request belongs to. One that was closed meanwhile is not replaced by the next. */
  private meant({ session_id, open }: Body): Conversation {
    const now = this.of(session_id);
    if (!now || open !== undefined && open !== now.number) throw over();
    return now;
  }
  /** Closes a talk that nobody is at. An answer that is being read shows that somebody is. */
  private watch(mine: Conversation) {
    if (this.now !== mine) return;
    clearTimeout(this.clock);
    this.clock = setTimeout(() => { if (mine.answering) this.watch(mine); else this.close(); }, this.most.alive);
    this.clock.unref();
  }

  say(flowId: string, actor: string, body: Body, window: AbortSignal): EventLines {
    only(body, ['session_id', 'epoch', 'consent', 'model', 'open', 'text', 'points', 'layout', 'rev', 'card']);
    const check = this.submarine.reading(flowId, body);
    this.agreed(body);
    const now = this.meant(body);
    const words = { ...wordsOf(body), epoch: body.epoch as number, actor, locale: requestLocale(), speech: requestSpeechLocale() };
    return new EventLines((emit) => withLocale(words.locale, () => now.say(words, check, window, emit), words.speech).finally(() => this.watch(now)));
  }

  /** The person takes the consent back. */
  leave(body: Body) {
    only(body, ['session_id', 'epoch', 'open']);
    // Whatever was stopped meanwhile: taking it back always counts.
    this.submarine.seat(String(body.session_id));
    const { open } = this.numbered(body.session_id, body.open, (last) => last), now = this.of(body.session_id);
    if (now && now.number <= open) this.close();
    return { ok: true };
  }

  /** A board was changed by anybody, or what was said beside it was wiped out. */
  edited(flowId: string) { if (this.now?.flowId === flowId) this.now.folded(); }
  forget(flowId: string) { if (this.now?.flowId === flowId) this.now.forgotten(); }

  /** What the buttons did, told to the model with the next words. */
  of(session: unknown): Conversation | undefined { return this.now?.session === session ? this.now : undefined; }

  close(): void {
    const { now } = this;
    this.now = undefined;
    clearTimeout(this.clock);
    if (!now) return;
    this.submarine.clear();
    const gone: Promise<void> = now.close().catch((error) => console.error('서브마린 대화를 닫지 못했습니다:', errorMessage(error))).finally(() => this.closing.delete(gone));
    this.closing.add(gone);
  }
  /** Waits until no program and no folder of it is left. */
  async end(): Promise<void> { this.close(); await Promise.all(this.closing); }
}

function wordsOf({ text, points = [], layout, rev, card }: Body): Omit<Words, 'epoch' | 'actor' | 'locale' | 'speech'> {
  const invalid = (message: string) => new Refusal('invalid', dialogueText(message), { status: 400 });
  // Refused before it gets to the talk, so it neither ends an answer nor takes a card down.
  if (typeof text !== 'string' || !worded(text)) throw invalid('들은 말이 없습니다.');
  if (text.length > TALK_LIMITS.text) throw invalid(dialogueText('한 번에 {0}자까지 말할 수 있습니다. 나눠서 말해 주세요.', TALK_LIMITS.text));
  if (!Array.isArray(points) || points.length > TALK_LIMITS.points) throw invalid('가리킨 대상이 올바르지 않습니다.');
  if (layout !== undefined && !Array.isArray(layout)) throw invalid('layout은 배열이어야 합니다.');
  if (card !== undefined && typeof card !== 'string') throw invalid('떠 있던 제안이 올바르지 않습니다.');
  return { text: text.trim(), ...(card && { card }), ...(rev !== undefined && { rev: integer(rev, 'rev') }), ...(layout && { layout: layout as TalkWords['layout'] }), points: points.map((point) => {
    const { how, said, nodes } = (point ?? {}) as Partial<TalkPoint>;
    if (how !== 'sure' && how !== 'rest') throw invalid('가리킨 방법이 올바르지 않습니다.');
    if (said !== undefined && (typeof said !== 'string' || said.length > TALK_LIMITS.said)) throw invalid('가리킨 말이 올바르지 않습니다.');
    if (!Array.isArray(nodes) || nodes.length > TALK_LIMITS.nodes || nodes.some((id) => typeof id !== 'string')) throw invalid('가리킨 노드가 올바르지 않습니다.');
    return { how, ...(said && { said }), nodes };
  }) };
}
