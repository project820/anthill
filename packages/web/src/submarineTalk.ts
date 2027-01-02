import { buildSubmarineGraph, foldsAway, holdsBack, isHidden, mayAgree, parseAgentCommand, shared, stopsOnly, TALK_LIMITS, worded, type AppLocale, type AgentCommand, type AgentProposal, type FlowDoc, type TalkEvent, type TalkOffer, type TalkPoint } from '@aflow/core';
import { shownLayout, SubmarineError, type SubmarineApi, type SubmarineLayout, type SubmarineRequestLanguage } from './submarineApi.ts';
import { READ, type Card } from './submarineCard.ts';
import type { Consent } from './submarineConsent.ts';
import { PRE_CONSENT_NOTICE } from './submarineConversation.ts';
import { parseIntent, pointingWords } from './submarineIntent.ts';
import { proposedTitle, startsConnection, usesCommands, withdrawsSave } from './submarineCommands.ts';
import { getAppLocale, languageHeaders, ui } from './i18n.ts';
import { idle, step } from './submarineTurn.ts';
import { cardOf, CHANGED, lost, releaseBoard, type BarPhase, type Place, type SessionParts, type Sound, type SubmarineSession, type SubmarineView } from './submarineSession.ts';
import type { TalkLine } from './submarineSide.ts';
import { createTrail } from './submarineTrail.ts';
import { waysOf } from './submarineSteps.ts';
import { controlFollowUp, hovers, timedPointing, type PointerSample, type Pointing, type Utterance } from './submarineTarget.ts';
import type { Heard } from './submarineVoice.ts';

export type TalkParts = Omit<SessionParts, 'api'> & {
  api: Pick<SubmarineApi, 'status' | 'start' | 'propose' | 'confirm' | 'withdraw' | 'interrupt' | 'stop' | 'talkOpen' | 'talkSay' | 'talkAlive' | 'talkClose'>;
  consent: Consent;
};
/** How long the pointer may take to its place before the preview of an edit worked out here covers it, and how long the user's own work may take to be saved. */
const TRAVEL = 900, SAVING = 4000, POLL = 60, KEPT = 60;
/** How often the server hears that this window is still there, and how soon a consent that could not be taken back is tried again. */
const ALIVE = 10_000, AGAIN = 2000;
const WELCOME = '편하게 말해 보세요. 가리키면서 말해도 됩니다.';
const RESTING = '이어서 말하면 대화를 다시 엽니다.';
const WAITING = '말과 답이 끝난 뒤 확정해 주세요.';
const SOON = '답이 끝나면 저장합니다.', SWAPPED = '제안이 바뀌어 저장하지 않았습니다. 새 제안을 보고 다시 말해 주세요.', GONE = '제안이 내려가 저장하지 않았습니다.', POSTPONED = '이어서 하신 말이 있어 아직 저장하지 않았습니다. 저장하려면 다시 말해 주세요.';
const UNSEEN = '방금 뜬 제안이라 저장하지 않았습니다. 보고 나서 다시 말해 주세요.';
const NOTHING_BACK = '되돌릴 것이 없습니다.', NOT_BACK = '되돌리지 않았습니다.', MISHEARD = '‘저장해’라고 말해 주세요.', ASK_BACK = '확인할 것이 있어 바로 되돌리지 않았습니다. ‘저장해’라고 말하면 이대로 되돌립니다.';
const CLOSED = '동의를 거두고 서브마린을 껐습니다. 이제 말을 보내지 않습니다.';
const UNCLOSED = '이제 말을 보내지 않습니다. 다만 껐다는 알림이 서버에 닿지 않아 다시 보내고 있습니다.';
const CHANGED_MODEL = '대화 모델이 바뀌어 서브마린을 껐습니다. 다시 켜면 새 모델을 확인할 수 있습니다.';
const HANDS = '하시던 조작을 마치면 미리보기를 보여 드리겠습니다.';
const SAY = '다시 말해 주세요.';
const CUT = '말이 끝까지 들어오지 않아 떠 있던 제안을 내렸습니다. 다시 말해 주세요.';
const EMPTY = '답이 비어 있습니다. 다시 말해 주세요.';
const GOES_ON = '그사이 보드가 바뀌어 앞의 제안을 내렸습니다. 하신 말에는 이어서 답합니다.';
const UNSURE = '저장됐는지 확인하지 못했습니다. 보드를 보고 확인해 주세요.';
const FORGOT = '접힌 곳 이야기가 섞였을 수 있어 앞 대화는 이어받지 않습니다.';
const FOLDED = '접힌 곳이 생겨 앞 대화는 이어받지 않습니다.', LATE = '말하는 사이 접힌 곳이 생겨 보내지 않았습니다. 다시 말해 주세요.';
const FOLDED_CARD = '접힌 곳이 생겨 떠 있던 제안을 내렸습니다. 필요하면 다시 말해 주세요.', FOLDED_WORDS = '접힌 곳이 생겨 하던 답을 멈췄습니다. 앞 대화는 이어받지 않습니다. 다시 말해 주세요.';
const WIPED = '대화를 비웠습니다. 다음 말부터 새로 답합니다.', WIPED_CARD = '대화를 비워 떠 있던 제안을 내렸습니다. 필요하면 다시 말해 주세요.', WIPED_WORDS = '대화를 비워 답을 멈췄습니다. 다시 말해 주세요.';
const UNKNOWN = '언제 시작한 말인지 알 수 없어 보내지 않았습니다. 다시 말해 주세요.';
const MOVED = '다른 보드로 이동해 대화를 닫았습니다.';
const SPEECH_CHANGED = '음성 입력 언어가 바뀌었습니다. 다시 말해 주세요.';
const SAVE_REVOKED = '대기 중인 저장을 취소했습니다. 제안은 그대로입니다.';
const SAVE_PENDING = '이미 저장을 요청했습니다. 결과를 기다려 주세요.';
const NO_RENAME = '이름을 바꿀 제안이 없습니다.';
const RENAME_UNAVAILABLE = '제안에서 바꿀 이름을 하나로 정할 수 없습니다.';
const SAVE_HELD = '음성 입력 언어가 바뀌어 저장을 보류했습니다. 저장하려면 다시 말해 주세요.';
/** How long before the words a click still goes with them, and how much longer when they are typed. */
const CLICKED = 2500, TYPED = 20_000, AROUND = 300, CONNECTION_PAUSE = 2200;
/** How long it is remembered here what the board was. */
const REMEMBERED = 120_000;
/** All of a sentence asks to save what is shown and nothing else. A question about it or anything more is for the model. */
const SAVE = /^(?:응|네|예|어|그래요?|좋아요?|맞아요?|오케이|ok|자|음|그럼|그러면|이제|일단)*(?:(?:이거|그거|저거|이걸|그걸|이것|그것|이대로|그대로|이렇게|그렇게|지금|바로|당장|얼른|빨리|전부|모두|다|좀|그냥|방금거|방금것|이제안|그제안|제안|미리보기)(?:으로|로|을|를|은|는|도)?)*(?:(?:저장|확정|적용)(?:하고)?)+(?:을|를)?좀?(?:(?:해|부탁해|부탁드려|(?:(?:단추|버튼)(?:을|를)?)?좀?눌러)?(?:줘|주세요|주라|줄래|주실래요|주시겠어요|둬|놔|라)?요?|하자|합시다|하죠|할게요?|할래요?|하세요)$/i;
/** What says yes and nothing else. Someone who thanks may still want to look at it. */
const DO = '(?:진행)?(?:해요?|해줘요?|해주세요|하자)', YES = new RegExp('^(?:(?:응|네|예|그래요?|좋아요?|맞아요?|오케이|okay|ok|yes)+(?:(?:그렇게|그대로)?' + DO + ')?|(?:그렇게|그대로)' + DO + ')$', 'i');
/** Only the noun: it may as well be the name that was asked for. */
const NOUN = /^(?:응|네|예|그래요?|좋아요?|오케이)*(?:저장|확정|적용)+(?:으로|로|을|를)?(?:이?요)?$/;
const squeezed = (text: string) => text.replace(/[\s.,!~…]/g, '');
const agreesOnly = (text: string) => !text.includes('?') && (YES.test(squeezed(text)) || NOUN.test(squeezed(text)));
/** Sounds that people make while they listen or think. HUM: those that never mean yes. */
const MUMBLE = /^(?:응|네|예|넵|넹|엉|음|흠|어|아|으|오|에|okay|ok|yes|no)+$/i, HUM = /^(?:음|흠|아|으|오|에)+$/;
const bare = (text: string) => text.replace(/[^\p{L}\p{N}]/gu, '');
const mumbles = (text: string) => MUMBLE.test(bare(text));
/** What waits for the person to say something: a question, also when its sign is missing, or an offer. */
const ASKS = /\?|(?<!니)까요?(?![가-힣])|(?:나요|래요|[은는인던]가요|어때요?|어떠세요)(?![가-힣])|드릴|말씀(?:만|\s*주시|해\s*주[세시실십]|하시면)|원하시면|원하면|필요하시?면|괜찮으시?면|골라|(?:알려|정해|말해|선택해)\s*(?:줘|주[세시실십])|주시겠|주실래|볼게요?(?![가-힣])|좋겠(?:어|네|습니다)|시겠(?:어요|습니까)|으세요|수\s*(?:도\s*)?있(?:어요?|습니다)(?![가-힣])/;
/** All of a sentence asks whether what is shown is to be saved as it is. */
const ASKS_TO_SAVE = /^(?:네|자|그럼|그러면|이제|지금|바로|이대로|그대로|이걸로|그걸로|이렇게|그렇게|이걸|그걸|이거|그거|[이그]?제안(?:을|대로)?)*(?:저장|확정|적용)(?:할|해드릴|해둘|해도될|해도괜찮을|하면될)까요?\?*$|^(?:이대로|그대로|이걸로|그걸로|이렇게|그렇게|지금|바로)*(?:저장|확정|적용)하시겠어요\?*$/;
/** "아니 그냥 저장해" turns down what was asked, and saves. */
function savesOnly(text: string) {
  const said = squeezed(text).replace(/^(?:아니(?:야|요|에요)?|아뇨)+/, '').replace(/(줄래요?|주실래요|주시겠어요)\?$/, '$1');
  return !NOUN.test(said) && SAVE.test(said);
}
let sessions = 0, opens = 0;

type Line = TalkLine;
type Notice = string | (() => string);
const renderNotice = (notice: Notice) => typeof notice === 'string' ? ui(notice) : notice();
/** The board that the person knew from then on. saving: an edit of their own was on its way. */
interface Known { at: number; folds: number; rev: number; saving: boolean }
interface Back { now: boolean; request: TalkRequest }
interface TalkRequest { at: number; utterance?: number }
interface Input { language: SubmarineRequestLanguage; voice?: number; speech?: { request: TalkRequest; at: number; utterance: number }; draft?: string; pending?: ReadonlySet<Round> }
interface ShownCard { proposal: AgentProposal; seen: boolean; at: number; request: TalkRequest; command?: AgentCommand; layout?: SubmarineLayout; round?: Round }
interface Approval { card: ShownCard; input: Input; or?: () => void; held?: boolean }
interface Saving { sent: boolean }

/** One utterance, from when it is said until its answer is over. */
interface Round {
  /** What was on the screen for these words to say yes to. */ card?: string;
  user: Line; input: Input; request: TalkRequest; sent: boolean; answer?: Line; layout?: SubmarineLayout;
  /** The number its events carry. */ turn?: number;
}

/** The words of about then, cut out of the sentence as it goes out itself. Nothing when their places in it are not sure. */
function saidAbout(text: string, words: NonNullable<Utterance['words']>, then: (word: { from: number; to: number }) => boolean): string {
  const whole = shared(text), near: number[] = [];
  let end = 0;
  for (const word of words) {
    const part = shared(word.text), start = whole.indexOf(part, end);
    if (start < 0) return '';
    end = start + part.length;
    if (then(word)) near.push(start, end);
  }
  const said = near.length ? whole.slice(near[0], near.at(-1)).trim() : '';
  return said.length > TALK_LIMITS.said ? said.slice(0, TALK_LIMITS.said - 1) + '…' : said;
}

/** Where the pointer was, in that order, with the words of about then. What it means is for the model to say. */
export function pointsOf(utterance: Utterance): TalkPoint[] {
  const { text, board, from: began, words, pointing, locale } = utterance;
  const since = began - (words ? CLICKED : TYPED);
  const seen = pointing.filter((one) => one.board === board && one.nodes.length).map((one) => ({ ...one, sure: one.kind === 'circle' || one.kind === 'select' && one.from >= since }));
  const signs = seen.filter(({ sure }) => sure);
  // Drawing a circle also passes over nodes, and a click comes with a stay.
  const stays = seen.filter((one) => !one.sure && !signs.some((sign) => sign.nodes.includes(one.nodes[0]) || sign.from <= one.from && one.to <= sign.to));
  const kept = [...signs.slice(-TALK_LIMITS.points), ...stays.sort((a, b) => b.to - b.from - (a.to - a.from))].slice(0, TALK_LIMITS.points);
  const foreign = usesCommands(locale), intent = foreign ? parseIntent(text, locale) : undefined;
  const references = intent?.kind === 'connect' ? [intent.from, intent.to].filter(({ type }) => type === 'point') : [];
  const directed = references.length > 0;
  const matched = directed && pointingWords(shared(text), locale).length === references.length ? timedPointing(utterance, signs) : undefined;
  const complete = matched?.length === references.length && matched.every(({ item }) => kept.includes(item));
  return kept.sort((a, b) => a.from - b.from).map((item) => {
    const { sure, from, to, nodes } = item;
    const near = sure ? AROUND : 0;
    // In the existing wire contract, an omitted "said" means that the time is unknown.
    // Keep the gestures as consultation hints even when they cannot ground an edit.
    const said = directed ? (complete ? matched?.find(match => match.item === item)?.said : undefined)
      : saidAbout(text, words ?? [], (word) => (!foreign || !('about' in word && word.about)) && word.from < to + near && word.to > from - near);
    return { how: sure ? 'sure' : 'rest', ...(said && { said }), nodes: nodes.slice(0, TALK_LIMITS.nodes) };
  });
}

function renamedProposal(command: AgentCommand | undefined, title: string): AgentCommand | undefined {
  if (!command) return;
  if ('title' in command) return { ...command, title };
  if (command.type === 'plan') {
    if (command.steps.filter(step => 'title' in step).length !== 1) return;
    return { ...command, steps: command.steps.map(step => 'title' in step ? { ...step, title } : step) };
  }
  if (command.type !== 'edit') return;
  const hasName = (op: typeof command.ops[number]) => op.op === 'node.add' ||
    op.op === 'node.update' && (typeof op.set.title === 'string' || typeof op.set.displayTitle === 'string');
  if (command.ops.filter(hasName).length !== 1) return;
  return { ...command, ops: command.ops.map(op => {
    if (op.op === 'node.add') return { ...op, node: { ...op.node, title, ...(op.node.displayTitle !== undefined && { displayTitle: title }) } };
    if (op.op === 'node.update' && hasName(op)) return { ...op, set: { ...op.set,
      ...(op.set.title !== undefined && { title }), ...(op.set.displayTitle !== undefined && { displayTitle: title }) } };
    return op;
  }) };
}

/**
 * Submarine as a talk that goes on. The model reads the words and works the edits out. Here are the microphone, the lock,
 * the card and the buttons, and of the words only those that mean nothing else: stop, and for a card that is seen, to save or
 * to cancel it, and to take back what was just saved. A noise is no word.
 */
export function createTalkSession({ api, consent, voice: openVoice, lock, board, refresh, writing = () => false, hand, inputLocale = () => 'ko', textLocale = inputLocale, now = () => performance.now(), wait = (ms) => new Promise((done) => setTimeout(done, ms)) }: TalkParts): SubmarineSession {
  let serial = 'talk' + ++sessions, epoch = 0, on = false, starting = false, elsewhere = false, fresh = true, undo = false;
  let boardId = board().id;
  let note: Notice = '', tone: SubmarineView['tone'] = 'plain', view: SubmarineView, sound: Sound, locked = '';
  let offer: TalkOffer | undefined, agreed: { model: string; number: number; open: boolean } | undefined;
  /** The person is asked before anything is opened. closing: the consent was taken back, and the server does not know yet. */
  let asking: { offer: TalkOffer; takeOver: boolean } | undefined, closing = false;
  let unwatchConsent: (() => void) | undefined, takingSeat: Promise<void> | undefined;
  /** Since when this session is on. Nobody was listened to before, and what was pointed at before is not sent. */
  let since = 0;
  let pendingConnection: { words: Utterance; from: Known; input: Input } | undefined;
  let afterLanguage = -Infinity, generation = 0, speechNotice: string | undefined;
  let lines: Line[] = [], points: string[] = [], scribe: SubmarineView['scribe'];
  /** Where an edit is being worked out. free: the user's hands are off the board, so it may be taken. */
  let work: { nodes: string[]; free: boolean; queuedVoice?: number } | undefined;
  /** The last utterance whose answer changed the card. What an earlier one still brings is out of date. */
  let latest = 0;
  /** A new request changes this, while updates to its reply leave it alone. */
  let request: TalkRequest = { at: -Infinity };
  const outdatedBy = (turn = Infinity) => turn < latest;
  // A cancellation may start before the preceding utterance is recognized as a request.
  const followsRequest = ({ speech }: Input, origin: TalkRequest) => !!speech && speech.at >= origin.at &&
    (speech.request === origin || origin.utterance !== undefined && origin.utterance < speech.utterance);
  const olderRequest = (input: Input) => !!input.speech && !followsRequest(input, request);
  function nextRequest(input: Input) {
    const { speech } = input, origin: TalkRequest = { at: speech?.at ?? now(), utterance: speech?.utterance };
    // Late recognition keeps its own origin without replacing a more recent request.
    if (origin.at > request.at || origin.at === request.at && (!speech || followsRequest(input, request))) request = origin;
    return origin;
  }
  /** Taken down here, and not known to the server yet. */
  let down: AgentProposal | undefined;
  let withdrawing: { proposal: AgentProposal; done: Promise<void> } | undefined;
  let card: ShownCard | undefined, saving = false, saved: SubmarineView['shown'];
  /** The card on the screen, unless it is being saved. */
  const up = () => card?.seen && !saving ? card : undefined;
  /** A card that the person has agreed to while something was still being said or answered. or: what to do when it turns out that they meant something else. held: "잠깐" was made out after it. */
  let approved: Approval | undefined, applying: Saving | undefined;
  /** The last edit that was saved since Submarine is on, and whether nothing was said since. */
  let made: { id: string; last: boolean } | undefined;
  /** What was just saved is about to be taken back, and no card shows it yet. now: without asking. */
  let back: Back | undefined;
  /** The words that were said last. */
  let newest: Round | undefined;
  /** Words that waited for the saving are not sent any more. */
  let cutWords = false;
  let arrive: (() => void) | undefined, under: string | undefined, picked: string | undefined;
  const rounds = new Set<Round>();
  /** What goes to the server goes one after another, in the order it was said and pressed. */
  let road: Promise<unknown> = Promise.resolve();
  const trail = createTrail((samples) => hovers(samples, now())), listeners = new Set<() => void>(), hearers = new Set<() => void>();
  /** How often something was folded away here, and the board that was looked at last. Words from before that are not sent. */
  let folds = 0, looked: FlowDoc | undefined = board().stored;
  const lately: Known[] = [];
  function remember() {
    const { saving = false, rev } = board(), at = now(), last = lately.at(-1);
    if (last?.folds !== folds || last.rev !== rev || last.saving !== saving) lately.push({ at, folds, rev, saving });
    while (lately[1]?.at < at - REMEMBERED) lately.shift();
  }
  /** What was known then. The start of a sound is told late, and the board may have changed in between. Nothing when that is not remembered. */
  function known(then: number) { remember(); return lately.findLast(({ at }) => at <= then); }
  /** The version that goes up with words. What the person was saving when they began is theirs, as long as nothing else was saved with it. */
  const revOf = ({ rev, saving }: Known) => saving && board().rev === rev + 1 ? rev + 1 : rev;
  const graph = () => { const { nodes, edges = [] } = board(); return buildSubmarineGraph({ nodes, edges }); };
  const titled = (id: string) => graph().nodes.get(id)?.title.trim() || ui('이름 없는 노드');
  const turn = () => serial + ':' + epoch, busyHands = () => writing() || !!hand?.held();

  // ---------------- 듣기 ----------------
  /** Sentences that began and are not settled. */
  const said = new Map<number, { /** With the sound that is kept from before it was noticed: a quiet first word may lie in it. */ startedAt: number; locale: AppLocale; input: Input; /** What was known by then. */ known?: Known; quiet?: true; /** Words were made out in the sound, and more than a sound of listening. */ words?: true; /** "잠깐" was among them, which counts even if nothing is made of it in the end. */ held?: boolean }>();
  const currentWords = (item?: { words?: true; input: Input }) => !!item?.words && !olderRequest(item.input);
  const speaking = () => [...said.values()].some(currentWords);
  function settled(id: number) {
    const item = said.get(id);
    if (approved && item?.held && !olderRequest(item.input)) approved.held = true;
    return said.delete(id);
  }
  let deaf = true, missed = false, latestSound = 0, dropped = 0, caption = '';
  const voice = openVoice({
    canListen: () => on && !closing && permitted(),
    onSpeechStart: ({ utterance, startedAt }) => { open(utterance, startedAt); draw(); },
    onPartial({ utterance, startedAt, text }) {
      const item = open(utterance, startedAt);
      if (!item || olderRequest(item.input) || !worded(text) || !item.words && mumbles(text)) return;
      item.words = true;
      const kind = parseIntent(text, item.locale).kind;
      item.held ||= usesCommands(item.locale) ? kind === 'wait' || kind === 'stop' || kind === 'cancel' || withdrawsSave(text, item.locale) : holdsBack(text) || withdrawsSave(text, item.locale);
      caption = text;
      draw();
    },
    onSpeechEnd({ utterance }) { const item = said.get(utterance); if (item) { item.quiet = true; draw(); } },
    onHeard(heard) {
      const item = open(heard.utterance, heard.startedAt);
      if (!item) return;
      const stale = olderRequest(item.input), intent = parseIntent(heard.text, item.locale);
      if (intent.kind === 'talk' && intent.keeps && !withdrawsSave(heard.text, item.locale)) item.held = false;
      settled(heard.utterance);
      caption = '';
      if (!worded(heard.text)) { saveNext(); return draw(); }
      if (!stale) scribe = heard.model ? { model: { name: heard.model.name, version: heard.model.version }, instead: false } : { ...(heard.instead && scribe?.model && { model: scribe.model }), instead: !!heard.instead };
      hear(spoken(heard, item.startedAt, item.locale), item.known, item.input, heard.instead);
    },
    onNothing({ utterance }) {
      // The same word for a noise and for a break. A break says so in the notice that comes right after.
      if (currentWords(said.get(utterance))) {
        const language = afterLanguage;
        missed = true;
        queueMicrotask(() => { if (afterLanguage === language) { missed = false; saveNext(); } });
      }
      if (settled(utterance)) { if (!speaking()) caption = ''; if (!missed) saveNext(); draw(); }
    },
  });
  /** Nothing when it belongs to what was stopped. */
  function open(id: number, startedAt: number) {
    if (!on || closing || deaf || id <= dropped || startedAt < afterLanguage) return;
    const item = said.get(id) ?? {
      startedAt, locale: inputLocale(), known: known(startedAt),
      // Keep the detected onset for cancellation even if recognition later reports words in the lead-in.
      input: { language: languageHeaders(), voice: generation, speech: { request, at: startedAt, utterance: id },
        ...(work && { draft: turn() }), ...(rounds.size && { pending: new Set(rounds) }) },
    };
    if (startedAt < item.startedAt) { item.startedAt = startedAt; item.known = known(startedAt); }
    said.set(id, item);
    latestSound = Math.max(latestSound, id);
    speechNotice = undefined;
    fresh = false;
    return item;
  }
  function spoken({ text, words, startedAt, endedAt }: Heard, since: number, locale: AppLocale): Utterance {
    const from = Math.min(startedAt, since), to = Math.max(from, endedAt);
    return { text, words, locale, board: board().id, from, to,
      pointing: trail.spoken(from, to).filter(point => point.kind === 'select' || point.from >= afterLanguage) };
  }
  function unsay() { dropped = latestSound; said.clear(); caption = ''; }
  /** Words that are cut off may have been about the card, so it does not hold any more. A sound without words leaves it. */
  function cutOff(close: () => void, words = speaking()) { close(); if (words && card && !saving) lower(CUT); else saveNext(); }
  const offVoice = voice.subscribe(() => {
    const { phase, notice } = voice.view();
    if (!deaf && phase === 'off') cutOff(() => { deaf = true; unsay(); });
    else if (missed && notice) cutOff(() => {}, true);
    draw();
  });
  function listen() {
    if (on && !closing && voice.view().phase === 'off') startListening();
  }
  function startListening(muted = false) {
    if (!permitted()) return;
    unsay();
    deaf = false;
    const opening = voice.start();
    if (muted && !deaf) voice.mute(true);
    void opening.then(draw);
  }
  function hush() { deaf = true; pendingConnection = speechNotice = undefined; voice.cancel(); unsay(); }

  /** Only a confirmation that has not been sent can still be withdrawn here. */
  function revokeSave(): boolean {
    const held = !!approved || !!applying && !applying.sent || [...rounds].some(round => !!round.card);
    approved = undefined;
    if (applying && !applying.sent) {
      applying = undefined;
      saving = false;
    }
    for (const round of rounds) round.card = undefined;
    if (note === SOON) note = '';
    return held;
  }

  function changeSpeech() {
    if (!permitted()) return;
    afterLanguage = now();
    generation++;
    if (made) made.last = false;
    const unsent = [...rounds].filter(round => round.input.voice !== undefined && !round.sent);
    const queuedEdit = work?.queuedVoice !== undefined;
    const discarded = !!(said.size || pendingConnection || missed || unsent.length || queuedEdit);
    pendingConnection = scribe = undefined;
    missed = false;
    unsay();

    // Sent rounds can finish their replies, but no older round can authorize a save after the change.
    const held = revokeSave();
    if (queuedEdit) clear();
    const unsentLines = new Set(unsent.map(round => round.user));
    if (unsentLines.size) lines = lines.filter(line => !unsentLines.has(line));
    for (const round of unsent) {
      rounds.delete(round);
      if (newest === round) newest = undefined;
    }
    if (back) back.now = false;
    speechNotice = held ? SAVE_HELD : discarded ? SPEECH_CHANGED : undefined;

    const mic = voice.view();
    if (voice.reset) void voice.reset().then(draw);
    else if (mic.phase !== 'off') {
      deaf = true;
      voice.cancel();
      startListening(mic.muted);
    }
    draw();
  }

  /** What the last answer waits for, when nobody has said anything since: only whether to save what is shown, or something else, to which a "네" is the answer. */
  function asked(): 'save' | 'else' | undefined {
    const last = lines.findLast(({ text }) => text.trim()), all = last?.role === 'assistant' ? last.text.trim().split(/(?<=[.!?…])\s+|\n+/) : [], asking = all.filter((one) => ASKS.test(one));
    return !asking.length ? undefined : asking.length === 1 && asking[0] === all.at(-1) && ASKS_TO_SAVE.test(squeezed(asking[0])) ? 'save' : 'else';
  }

  /** One finished sentence, spoken or typed. instead: the better model did not hear it, so only a clear order saves. */
  function hear(words: Utterance, from: Known | undefined, input: Input, instead = false) {
    const { text, locale } = words, intent = parseIntent(text, locale), { kind } = intent, shown = up(), seen = shown && words.from >= shown.at;
    /** As with the button, a card of the model has to be there for a moment before words can agree to it. */
    const read = shown && words.from >= shown.at + (shown.round ? READ : 0);
    if (!on || closing || input.voice !== undefined && input.voice !== generation || !permitted()) return;
    if (words.from < since) { approved = undefined; return tell(PRE_CONSENT_NOTICE); }
    if (olderRequest(input)) { saveNext(); return draw(); }
    const foreign = usesCommands(locale);
    // A sound of listening is not a command and does not consume the shortcut.
    const mumble = !foreign && words.words && mumbles(text) && !asked() && (HUM.test(bare(text)) || !card);
    const justSaved = made?.last;
    if (made && !mumble) made.last = false;
    if (withdrawsSave(text, locale ?? 'ko')) {
      const held = revokeSave();
      if (back) back.now = false;
      return held ? tell(SAVE_REVOKED) : saving ? tell(SAVE_PENDING) : draw();
    }
    const name = proposedTitle(text, locale ?? 'ko');
    if (name !== undefined) {
      revokeSave();
      if (saving) return tell(SAVE_PENDING);
      const proposal = up();
      if (!proposal || words.from < proposal.at) return tell(NO_RENAME);
      if (!from || from.rev !== board().rev || proposal.proposal.base_rev !== from.rev || !board().ready) return tell('말하는 사이 보드가 바뀌었습니다. 지금 보드에서 다시 말해 주세요.');
      const command = renamedProposal(proposal.command, name);
      if (!command) return tell(RENAME_UNAVAILABLE);
      drop('제안을 취소했습니다. 보드는 그대로입니다.');
      return void local(command, undefined, { id: words.board, rev: from.rev }, input, proposal.layout);
    }
    if (foreign) {
      if (from?.folds !== folds) return tell(from ? LATE : UNKNOWN);
      const previous = pendingConnection;
      pendingConnection = undefined;
      const parts = controlFollowUp(words);
      if (parts) {
        hear(parts[0], from, input, instead);
        if (on && !closing) hear(parts[1], from, input, instead);
        return;
      }
      if (words.words && previous && previous.words.locale === locale && previous.words.board === words.board &&
        words.from >= previous.words.from && words.from - previous.words.to <= CONNECTION_PAUSE &&
        (kind === 'pick' || kind === 'talk' && intent.why === 'unknown')) {
        const joined = previous.words.text + ' ' + text;
        if (parseIntent(joined, locale).kind === 'connect') {
          if (!from || from.rev !== previous.from.rev || from.folds !== previous.from.folds) return tell('말하는 사이 보드가 바뀌었습니다. 지금 보드에서 다시 말해 주세요.');
          const beginning = previous.words;
          return hear({
            ...words, text: joined, from: beginning.from, words: [...beginning.words ?? [], ...words.words],
            pointing: [...beginning.pointing, ...words.pointing],
          }, previous.from, previous.input, instead);
        }
      }
      if (words.words && from && kind === 'talk' && intent.why === 'unknown' && startsConnection(text, locale)) {
        pendingConnection = { words, from, input };
        approved = undefined;
        return tell('이어서 연결할 노드를 말하거나 가리켜 주세요.');
      }
    } else {
      pendingConnection = undefined;
    }
    if (mumble) { saveNext(); return draw(); }
    caption = words.words ? text : '';
    if (kind === 'stop' || !foreign && stopsOnly(text)) return halt(false, '멈췄습니다.');
    if (back) {
      const no = kind === 'cancel' || kind === 'wait';
      if (no || !foreign && holdsBack(text)) notBack();
      if (no) return;
      if (back && kind !== 'undo') back.now = false;
    }
    if (intent.kind === 'talk' && intent.keeps) { tell(intent.say); return saveNext(); }
    const cancelReply = kind === 'cancel' && shown &&
      (input.speech?.request === shown.request || shown.request === request && followsRequest(input, request) ||
        shown.round && input.pending?.has(shown.round));
    if (shown && (kind === 'cancel' || kind === 'undo') && (seen || input.draft === turn() || cancelReply)) return drop('제안을 취소했습니다. 보드는 그대로입니다.');
    if (kind === 'cancel') {
      if (saving) return halt(false);
      if (!card?.seen && (rounds.size || work)) return halt(false, '제안을 취소했습니다. 보드는 그대로입니다.');
      // Preserve the Korean shortcut for the edit just saved in this session.
      // A cancel about a new proposal or a different voice session cannot undo it.
      if (!foreign && justSaved && !card && !work && !rounds.size && text.includes('취소')) return void takeBack(input);
      if (!card && !made && !foreign) return send(words, from, input);
      return tell(card ? '방금 뜬 제안을 보고 다시 말해 주세요.' : '취소할 제안이 없습니다.');
    }
    if (foreign && kind === 'wait') {
      if (intent.no && seen) return drop('제안을 취소했습니다. 보드는 그대로입니다.');
      if (approved || intent.no) { approved = undefined; draw(); }
      return;
    }
    if (foreign && kind === 'redo') {
      if (card || work || rounds.size) return tell('먼저 지금 미리보기를 확정하거나 취소해 주세요.');
      return void local({ type: 'redo' }, undefined, undefined, input);
    }
    // Undo is a separate instruction about an edit that was already saved.
    if (kind === 'undo') return void takeBack(input);
    const agrees = foreign ? kind === 'affirm' && !intent.explicit : agreesOnly(text);
    const saves = foreign ? kind === 'affirm' && !!intent.explicit : savesOnly(text) || !agrees && kind === 'affirm' && /확정|적용|저장/.test(text);
    // It is being saved already.
    if (saving && saves) return draw();
    if (card && !read && saves) return tell(UNSEEN);
    if (read && (saves || agrees && (!foreign && getAppLocale() === 'ko' && asked() !== 'else'))) {
      if (instead && !saves) return tell(MISHEARD);
      const chosen: Approval = { card: shown, input };
      if (!saves) chosen.or = () => { if (asked() === 'else') send(words, from, input); else void store(chosen); };
      approved = chosen;
      if (rounds.size) tell(SOON);
      return saveNext();
    }
    if (foreign) {
      if (kind === 'affirm' && saves) return tell('저장할 제안이 없습니다.');
      const replaces = 'instead' in intent && intent.instead;
      if (kind === 'correct') {
        if (seen) drop('제안을 취소했습니다. 보드는 그대로입니다.');
        return tell('새 대상과 할 일을 함께 말해 주세요.');
      }
      if (['note', 'step', 'after', 'before', 'insert', 'rename', 'connect', 'pick'].includes(kind)) {
        if (!from || from.rev !== board().rev || !board().ready) return tell('말하는 사이 보드가 바뀌었습니다. 지금 보드에서 다시 말해 주세요.');
        const result = step(idle, { type: 'utterance', utterance: words }, board());
        const proposed = result.effects.find(effect => effect.type === 'propose');
        if (proposed) {
          if (replaces && seen) drop('제안을 취소했습니다. 보드는 그대로입니다.');
          if (card || work || rounds.size) return tell('먼저 지금 미리보기를 확정하거나 취소해 주세요.');
          return void local(proposed.command, undefined, { id: words.board, rev: from.rev }, input);
        }
        if (replaces && seen) drop('제안을 취소했습니다. 보드는 그대로입니다.');
        if (kind === 'pick') points = result.state.point ?? [];
        return tell(result.state.say);
      }
      if (pointingWords(text, locale).length > 1) return tell('어디서 어디로 이을지 두 노드의 이름을 말해 주세요.');
    }
    // A free-form utterance can only stand in for approval in the legacy Korean grammar.
    send(words, from, input, !foreign && getAppLocale() === 'ko' && read && !instead && !rounds.size && mayAgree(text) ? shown.proposal.proposal_id : undefined);
  }
  function send(words: Utterance, from: Known | undefined, input: Input, shown?: string) {
    if (!on || closing || input.voice !== undefined && input.voice !== generation) return;
    const postponed = !!approved;
    approved = undefined;
    // Also when it was taken back in another window.
    const model = offer?.model;
    if (!permitted(model)) return;
    if (words.from < since) return tell(PRE_CONSENT_NOTICE);
    if (from?.folds !== folds) return tell(from ? LATE : UNKNOWN);
    // The server closes a talk that it has not heard of for long.
    if (!agreed && model) void openTalk(model);
    caption = '';
    ask(words.text, pointsOf(words), from, shown, postponed, input);
  }

  // ---------------- 대화 ----------------
  function write(role: Line['role'], text: string, since?: number) { const line: Line = { role, text, at: Date.now(), ...(since !== undefined && { since }) }; lines = [...lines, line].slice(-KEPT); return line; }
  function tell(text: Notice, how: SubmarineView['tone'] = 'plain') { note = text; tone = how; draw(); }

  /** Waits for its turn on the road, and until the board is the one the server knows. */
  async function ready(current: () => boolean): Promise<boolean> {
    for (let spent = 0; current() && (saving || agreed && !agreed.open || !board().ready); await wait(POLL)) {
      if (!board().ready && (spent += POLL) > SAVING) throw new Error('내가 고친 내용을 아직 저장하고 있습니다. 잠시 뒤 다시 말해 주세요.');
    }
    return current();
  }

  /** card: what was on the screen before these words began, if they may say yes to it. postponed: it was about to be saved. */
  function ask(text: string, pointed: TalkPoint[], from: Known, card: string | undefined, postponed: boolean, input: Input) {
    const origin = nextRequest(input);
    const round: Round = newest = { user: write('user', text), input, request: origin, sent: false, card }, ahead = road, current = () => rounds.has(round);
    let pass!: () => void;
    road = new Promise<void>((done) => { pass = done; });
    rounds.add(round);
    note = postponed ? POSTPONED : ''; tone = 'plain'; points = []; saved = undefined;
    draw();
    void (async () => {
      try {
        await ahead;
        if (!await ready(current)) return;
        if (down) {
          if (!permitted()) return;
          await takeDown();
        }
        if (!current() || input.voice !== undefined && input.voice !== generation) return;
        if (!permitted()) return;
        round.sent = true;
        const { stored, shown } = board();
        round.layout = stored && shown && shownLayout(stored, shown);
        // The next words follow as soon as these are heard. They join the same answer.
        await api.talkSay({ text, points: pointed, layout: round.layout, rev: revOf(from), ...(round.card && { card: round.card }) }, (event) => { if (event.type === 'heard') pass(); if (current()) answer(round, event); }, new AbortController().signal, input.language);
      } catch (error) { if (current()) failed(error, round.turn); }
      finally { pass(); if (rounds.delete(round)) { if (note === WAITING || note === GOES_ON || note === FORGOT || note === POSTPONED) note = ''; saveNext(); draw(); } }
    })();
  }

  function answer(round: Round, event: TalkEvent) {
    round.turn = event.turn;
    if (event.type === 'heard' && event.again && round.answer) round.answer.text = '';
    if (event.type === 'delta') (round.answer ??= write('assistant', '', round.user.at)).text += event.text;
    if (event.type === 'working' || event.type === 'proposal' || event.type === 'withdrawn' || event.type === 'point' || event.type === 'confirm') {
      if (outdatedBy(event.turn)) return;
      if (event.type !== 'point' && event.type !== 'confirm') latest = event.turn;
    }
    // Saved the way the button does it, and only what is on the screen now. What is still being said may be about it, and is waited for.
    if (event.type === 'confirm') { const shown = up(); if (shown?.proposal.proposal_id === event.proposal_id && round.card === event.proposal_id && round === newest) approved ??= { card: shown, input: round.input }; }
    if (event.type === 'point') points = event.nodes.filter((id) => graph().nodes.has(id));
    if (event.type === 'withdrawn') { if (approved) note = GONE; card = work = approved = undefined; points = []; }
    if (event.type === 'working') begin(event.nodes);
    if (event.type === 'proposal') {
      let command: AgentCommand | undefined;
      if (event.request.command !== undefined) {
        try { command = parseAgentCommand(event.request.command); } catch { /* The preview can still be read. */ }
      }
      void show(event.proposal, round.request, command, round.layout, round);
    }
    // Newer words are waiting for an answer of their own.
    if (event.type === 'done' && event.empty && rounds.size === 1) return tell(EMPTY);
    draw();
  }

  /** What went wrong and what to do now. The talk goes on. */
  function failed(error: unknown, turn?: number) {
    const { code, message } = error as SubmarineError;
    if (left(error) || code !== 'consent' && outdatedBy(turn)) return;
    if (code === 'consent') forget();
    // What is on its way to be saved is told by its own answer.
    if (saving) return tell(message, 'error');
    if (card) return lower(() => ui('떠 있던 제안을 내렸습니다. {0}', [ui(message), ...(/다시 (?:말해|켜|엽니다)/.test(message) ? [] : [ui(SAY)])].join(' ')), 'error');
    work = undefined;
    tell(message, 'error');
  }
  /** Off, because the server no longer has this session. */
  function left(error: unknown) { if (lost(error) && on) { off((error as Error).message, 'error'); return true; } return lost(error); }

  // ---------------- 제안 ----------------
  function begin(nodes: string[]) {
    epoch += 1;
    // What was told before is about something else.
    note = approved ? SWAPPED : ''; tone = 'plain';
    card = approved = undefined; points = []; saved = undefined;
    work = { nodes: nodes.filter((id) => graph().nodes.has(id)), free: !busyHands() };
  }

  /** The preview of a model opens at once, while the pointer is on its way. For an edit worked out here the pointer goes first. */
  async function show(proposal: AgentProposal, origin: TalkRequest, command?: AgentCommand, layout?: SubmarineLayout, round?: Round) {
    const mine: ShownCard = card = { proposal, command, layout, round, request: origin, seen: false, at: Infinity }, current = () => on && card === mine;
    const there = new Promise<void>((done) => { arrive = done; });
    if (busyHands()) { if (work) work.free = false; tell(HANDS); }
    while (current() && busyHands()) await wait(POLL);
    if (!current()) return;
    if (note === HANDS) note = '';
    if (work) work.free = true;
    draw();
    if (!round && work?.nodes.length) await Promise.race([there, wait(TRAVEL)]);
    if (!current()) return;
    if (board().rev > proposal.base_rev) return outdated();
    work = undefined;
    mine.seen = true;
    mine.at = now();
    draw();
  }
  function outdated() { lower(rounds.size ? GOES_ON : '그사이 보드가 바뀌어 제안을 내렸습니다. 필요하면 다시 말해 주세요.'); }

  /**
   * Something was folded away. The model knows it, so its thread ends on the server, and with it every answer, every card and
   * all that waits here. A card that is being saved is told of by its own answer.
   */
  function foldedAway() {
    trail.clear();
    if (!agreed) return;
    const asked = rounds.size > 0;
    rounds.clear();
    if (saving) { cutWords ||= asked; return; }
    if (card) return lower(asked ? () => ui('떠 있던 제안을 내렸습니다. {0}', ui(FOLDED_WORDS)) : FOLDED_CARD);
    if (asked) clear();
    points = [];
    // What was just saved is still told.
    if (tone === 'done') {
      const previous = note;
      tell(() => renderNotice(previous) + ' ' + ui(FOLDED), 'done');
    } else if (typeof note !== 'string' || !note.includes('접힌 곳')) tell(asked ? FOLDED_WORDS : FOLDED);
  }

  /** What was said was wiped out, here or in another window. The server has ended its thread, and the next words begin a new one. */
  function forgotten() {
    if (!on || closing) return;
    lines = [];
    trail.clear();
    if (rounds.size) return halt(false, WIPED_WORDS);
    if (card || work) return halt(false, WIPED_CARD);
    if (typeof note !== 'string' || !note.includes('대화를 비워')) tell(WIPED); else draw();
  }

  /** Takes the card down. An answer that is still going on goes on. */
  function lower(say: Notice, how?: SubmarineView['tone']) {
    down = card!.proposal;
    clear();
    void takeDown();
    tell(say, how);
  }
  /** Tried again before the next words when it does not get through, so that the model does not answer them with the card in mind. */
  async function takeDown() {
    const one = down;
    if (!one) return;
    if (withdrawing?.proposal === one) return withdrawing.done;
    const done = api.withdraw(one).then(() => {
      if (down === one) down = undefined;
    }, error => {
      if (!left(error) && (error as SubmarineError).code !== 'offline' && down === one) down = undefined;
    }).finally(() => {
      if (withdrawing?.proposal === one) withdrawing = undefined;
    });
    withdrawing = { proposal: one, done };
    await done;
  }

  /** The person does not want it. An answer that is still going on could bring it back, so it stops as well. */
  function drop(say: string) { if (rounds.size) halt(false, say); else lower(say); }
  function clear() { card = work = saved = approved = applying = undefined; points = []; saving = cutWords = false; epoch += 1; arrive = undefined; }

  /** The button. It waits for a sound to end that may still become a word. */
  function confirm(given: Card | undefined) {
    if (!given?.id || !meant(given)) return;
    if (rounds.size || speaking()) return tell(WAITING);
    approved = { card: card!, input: { language: languageHeaders() } };
    saveNext();
  }
  /** Saves what was agreed to as soon as nothing is said or answered any more, and only if it is still what is shown. */
  function saveNext() {
    if (!approved || said.size || rounds.size || saving) return;
    const choice = approved, { card: mine, or, held, input } = choice;
    approved = undefined;
    if (note === SOON) note = '';
    if (card !== mine || input.voice !== undefined && input.voice !== generation) return;
    if (held) return tell(POSTPONED);
    if (or) or(); else void store(choice);
  }

  async function store(choice: Approval) {
    const { card: mine, input } = choice, attempt: Saving = applying = { sent: false };
    const current = () => on && !closing && card === mine && applying === attempt, talking = !!agreed;
    saving = true; note = ''; draw();
    try {
      await road;
      if (!current()) return;
      if (!permitted()) return;
      if (input.voice !== undefined && input.voice !== generation) { revokeSave(); return draw(); }
      attempt.sent = true;
      const receipt = await api.confirm(mine.proposal, input.language);
      if (!current()) return;
      const shown = shownOf(mine.proposal), cut = cutWords;
      clear();
      // The picture stays until the board itself has moved on.
      if (board().rev < receipt.rev) saved = shown;
      made = receipt.type === 'undo' ? undefined : { id: receipt.receipt_id, last: !rounds.size };
      const result = receipt.type === 'undo' ? '되돌렸습니다.' : '저장했습니다.', closed = talking && !agreed;
      tell(() => [ui(result), ...(closed ? [ui('그사이 대화가 닫혔습니다.'), ui(RESTING)] : []), ...(cut ? [ui(LATE)] : [])].join(' '), 'done');
      mayUndo();
    } catch (error) {
      if (!current() || left(error)) return;
      if ((error as SubmarineError).code === 'offline') return halt(false, '연결이 잠시 끊겼습니다.');
      // The server is still at an answer. The card holds.
      if ((error as SubmarineError).code === 'busy') { saving = cutWords = false; return tell(WAITING); }
      const cut = cutWords, message = (error as Error).message;
      clear();
      tell(cut ? () => ui(message) + ' ' + ui(LATE) : message, 'error');
    } finally { if (applying === attempt) applying = undefined; }
  }

  /** "되돌려 줘". What was saved last goes back at once when it was saved here, and nothing speaks against it. Otherwise the card asks. */
  async function takeBack(input: Input) {
    // Said while an answer goes on, it is about that.
    if (rounds.size) return halt(false, '하던 답을 멈췄습니다.');
    if (back) return;
    const mine: Back = back = { now: true, request: nextRequest(input) }, current = () =>
      on && !closing && back === mine && (input.voice === undefined || input.voice === generation);
    try {
      // Other words may come in between, and are answered first.
      const free = async () => { while (current() && (saving || rounds.size)) await wait(POLL); return current() && !card && !work; };
      if (!await free() || !permitted()) return;
      const status = await api.status(board().id).catch(() => undefined);
      if (!await free() || !permitted()) return;
      if (status) offered(status);
      if (!current()) return;
      if (!undo) return tell(NOTHING_BACK);
      if (!made || status?.undo?.receipt_id !== made.id) mine.now = false;
      await local({ type: 'undo' }, mine, undefined, input);
    } finally { if (back === mine) back = undefined; }
  }
  /** "아니 됐어", before the card is up. */
  function notBack() {
    back = undefined;
    if (saving || !work) tell(NOT_BACK); else halt(false, NOT_BACK);
  }

  /** An edit that needs no model. said: the person has asked for just this, so it is saved unless there is something to look out for. */
  async function local(command: AgentCommand, said?: Back, basis?: { id: string; rev: number }, input: Input = { language: languageHeaders() }, originalLayout?: SubmarineLayout) {
    if (made && command.type !== 'undo') made.last = false;
    if (!on || closing || rounds.size || card || work || input.voice !== undefined && input.voice !== generation || !permitted()) return;
    const origin = said?.request ?? nextRequest(input);
    const own = serial;
    begin([]);
    const mine = work!;
    mine.queuedVoice = input.voice;
    draw();
    const current = () => on && !closing && serial === own && work === mine;
    try {
      await road;
      if (!await ready(current)) return;
      if (down) {
        if (!permitted()) return;
        await takeDown();
        if (!current()) return;
      }
      const { id, rev, stored, shown } = board();
      if (basis && (basis.id !== id || basis.rev !== rev)) {
        work = undefined;
        return tell('말하는 사이 보드가 바뀌었습니다. 지금 보드에서 다시 말해 주세요.');
      }
      const layout = originalLayout ?? (stored && shown && shownLayout(stored, shown));
      if (!permitted()) return;
      mine.queuedVoice = undefined;
      const proposal = await api.propose(command, rev, { layout, language: input.language });
      if (!current()) return;
      work = { nodes: proposal.targets.nodes.filter((id) => graph().nodes.has(id)), free: true };
      await show(proposal, origin, command, layout);
      const onScreen = up();
      if (!said || onScreen?.proposal !== proposal) return;
      if (said.now && !proposal.warnings.length) { approved = { card: onScreen, input }; saveNext(); } else tell(ASK_BACK);
    } catch (error) { if (current()) failed(error); }
  }

  function meant({ turn: of, id }: Card) {
    const ok = on && !closing && of === turn() && id === (card?.seen && !saving ? card.proposal.proposal_id : undefined);
    if (!ok) again();
    return ok;
  }
  function again() { if (on && card) tell(CHANGED); }

  // ---------------- 멈추기 ----------------
  /** mic: Space and the stop button close the microphone as well. A spoken "멈춰" leaves it open. */
  function halt(mic: boolean, say = '멈췄습니다.') {
    if (!on) return;
    pendingConnection = undefined;
    const doubt = saving ? card?.proposal : undefined, busy = !!card || !!work || [...rounds].some(({ sent }) => sent), own = serial;
    if (mic) hush();
    back = undefined;
    rounds.clear();
    clear();
    tell(say);
    if (!busy) return;
    const stopped = api.interrupt().then(({ saved: receipts }) => {
      if (serial !== own) return;
      const kept = receipts.find((one) => one.receipt_id === doubt?.proposal_id);
      if (kept) tell(() => ui('멈추기 전에 이미 저장됐습니다. {0}', kept.summary));
      else if (doubt) tell(() => ui('{0} 저장되지 않았고 보드는 그대로입니다.', ui(say)));
      if (receipts.length && !closing) mayUndo();
    }, (error) => {
      if (serial !== own || left(error) || !doubt) return;
      void refresh().catch(() => false);
      tell(UNSURE, 'error');
    });
    road = Promise.all([road, stopped]);
  }

  function off(say = '', how: SubmarineView['tone'] = 'plain') {
    unwatchConsent?.();
    unwatchConsent = undefined;
    lock.set('idle', turn());
    serial = 'talk' + ++sessions;
    on = false; starting = false; undo = false; closing = false; down = made = asking = back = newest = undefined;
    rounds.clear(); clear(); lines = []; road = Promise.resolve(); withdrawing = undefined;
    forget(); scribe = under = picked = undefined;
    hush();
    tell(say, how);
  }
  /** Off, and the server gets to know it. */
  function quit(say: string, how?: SubmarineView['tone']) { off(say, how); void release(boardId); }
  const release = (id: string) => releaseBoard(api, id, () => !on && !starting, wait);

  function mayUndo() {
    const own = serial;
    void api.status(board().id).then((status) => { if (serial === own && on) offered(status); }, () => {});
  }
  function offered(status: Awaited<ReturnType<TalkParts['api']['status']>>) {
    undo = !!status.undo; offer = status.talk;
    if (agreed && offer?.model !== agreed.model) close(CHANGED_MODEL);
    draw();
  }

  // ---------------- 동의 ----------------
  /** Checks again at the point of use, including while a storage event is still pending. */
  function permitted(model = offer?.model) {
    if (closing) return false;
    if (model && consent.given(model)) return true;
    close(CLOSED);
    return false;
  }

  /** Only for a model that the person has agreed to. */
  async function openTalk(model: string) {
    if (!permitted(model)) return;
    const mine: NonNullable<typeof agreed> = agreed = { model, number: ++opens, open: false };
    latest = 0;
    note = ''; draw();
    try {
      const { left: forgot } = await api.talkOpen(model, mine.number) ?? {};
      if (agreed !== mine || !permitted(model)) return;
      mine.open = true;
      if (forgot && !note) note = FORGOT;
      void stay(mine);
      draw();
    } catch (error) {
      if (agreed !== mine) return;
      const asked = rounds.size;
      forget();
      rounds.clear();
      // What was agreed to is not what the server would send, so it is asked anew.
      if ((error as SubmarineError).code === 'consent') {
        quit((error as Error).message, 'error');
        consent.drop();
        return;
      }
      if (asked) failed(error); else if (!left(error)) tell((error as Error).message, 'error');
    }
  }
  /** What was pointed at belongs to the consent it was given under. */
  function forget() { agreed = undefined; pendingConnection = undefined; trail.clear(); }
  /** Pointing is only kept since Submarine is on. A talk that the server has closed is opened again by the words that go with it. */
  const minding = (from: number) => on && !closing && from >= since;

  /** The server closes a talk that no window is at. */
  async function stay(mine: NonNullable<typeof agreed>) {
    while (await wait(ALIVE), agreed === mine) {
      if (!permitted(mine.model)) return;
      try { await api.talkAlive(mine.number); }
      catch (error) { if (agreed === mine && (lost(error) || (error as SubmarineError).code === 'consent')) failed(error); }
    }
  }

  /** Ends the talk for good, and then Submarine: without a talk there is nothing it could do. */
  function close(say: string) {
    if (closing) return;
    if (!on) return off(say);
    closing = true;
    const number = agreed?.number;
    halt(true, say);
    forget(); lines = [];
    if (number === undefined) return quit(say);
    void closeTalk(number, say);
    draw();
  }
  /** Nothing more is sent from here. The program on the other side has to end too, so it is asked until it says so. */
  async function closeTalk(number: number, say: string) {
    const own = serial;
    for (let told = false; serial === own; await wait(AGAIN)) {
      try { await api.talkClose(number); if (serial === own) quit(say); return; }
      catch (error) { if (serial !== own || left(error)) return; }
      if (!told) tell(UNCLOSED, 'error');
      told = true;
    }
  }

  // ---------------- 보이는 것 ----------------
  const phase = (): BarPhase => saving ? 'saving' : card?.seen ? 'confirm' : work?.free ? 'working' : 'idle';
  /** What an edit only puts elsewhere, unless it is folded away. When something is added, what gives way to it need not be seen. */
  function movedBy(ops: AgentProposal['ops'], steps: AgentProposal['steps']) {
    const { shown } = board(), at = new Map(shown?.nodes.map((node) => [node.id, node]));
    if (!steps?.some(({ type }) => type === 'arrange') && ops.some(({ op }) => op !== 'node.update' && op !== 'edge.update' && op !== 'flow.update')) return [];
    return ops.flatMap((op) => {
      const node = op.op === 'node.update' ? at.get(op.id) : undefined;
      return node && op.op === 'node.update' && ((op.set.x ?? node.x) !== node.x || (op.set.y ?? node.y) !== node.y) && !isHidden(shown!, node) ? [node.id] : [];
    });
  }
  const shownOf = ({ ops, base_rev: rev, targets: { nodes }, steps, whole }: AgentProposal) => whole ? { ops, rev, nodes, whole } :
    { ops, rev, nodes, around: [...new Set([...nodes, ...waysOf(ops, (id) => graph().edges.get(id)).flat(), ...movedBy(ops, steps)])] };
  function place(): Place | undefined {
    const id = [under, picked].find((one) => one && graph().nodes.has(one)), found = id && graph().focus(id);
    return found ? { title: titled(id), before: found.before.map(titled), after: found.after.map(titled), pointed: id === under } : undefined;
  }
  function look(): SubmarineView {
    const last = lines.findLast(({ text }) => text.trim()), answer = !note && last?.role === 'assistant' ? last.text.trim() : undefined;
    const now = on ? phase() : 'idle', mic = voice.view(), proposal = card?.seen ? card.proposal : undefined, thinking = rounds.size > 0;
    return {
      on, starting, ...(asking && { asking: asking.offer }), phase: now, tone, elsewhere, fresh, choices: [], resumable: false,
      say: note ? renderNotice(note) : (!on ? '' : agreed && !agreed.open ? ui('대화를 여는 중입니다.') : now === 'working' ? ui('보드에 그려 보고 있습니다.') : proposal ? proposal.summary : thinking ? ui('생각하고 있습니다. 이어서 말해도 됩니다.') : agreed ? ui(WELCOME) : closing ? '' : ui(RESTING)),
      ...(proposal && { proposal: cardOf(proposal, turn(), graph().edges, titled, board().stored) }),
      ...(proposal ? { shown: shownOf(proposal) } : saved && { shown: saved }),
      aim: work?.nodes.at(-1), points, turn: turn(),
      // Typing goes on beside a card, as talking does. The board is held back all the same.
      lock: now === 'confirm' ? 'ask' : now === 'idle' ? 'idle' : 'working',
      // What is being pointed out comes before the preview.
      live: points.length > 0, halted: false, speaking: speaking(), queued: 0, canUndo: undo,
      mic: mic.phase === 'on' && mic.muted ? 'muted' : mic.phase, micNotice: mic.notice ?? (speechNotice && ui(speechNotice)), ...(on && scribe && { scribe }),
      ...(on && { map: { nodes: graph().nodes.size, lines: graph().edges.size } }),
      ...(on && offer && { talk: { ...offer, opening: !!agreed && !agreed.open, ...(answer && { answer }) }, luna: { on: !!agreed, thinking, failed: false, lines: lines.filter(({ text }) => text.trim()).map((line) => ({ ...line })) } }),
    };
  }
  function draw() {
    const { level } = voice.view(), talking = speaking();
    const heard: Sound = { level, text: caption, guess: '', speaking: talking, settling: talking && [...said.values()].every(({ quiet }) => quiet), ...(on && { place: place() }) };
    if (JSON.stringify(heard) !== JSON.stringify(sound)) { sound = heard; for (const hearer of hearers) hearer(); }
    const next = look(), hold = next.lock + ' ' + next.turn;
    if (hold !== locked) { locked = hold; if (on) lock.set(next.lock, next.turn); }
    if (JSON.stringify(next) === JSON.stringify(view)) return;
    view = next;
    for (const listener of listeners) listener();
  }
  const offLock = lock.onStop(() => halt(true));
  remember();
  draw();

  async function takeSeat(own: string, id: string, model: string, takeOver: boolean) {
    await api.start(id, { takeOver });
    if (serial !== own || !permitted(model)) return release(id);
    on = true; fresh = true; boardId = id; since = now();
    remember();
    trail.clear();
    void openTalk(model);
    if (!on || closing) return;
    mayUndo();
    listen();
  }

  const session: SubmarineSession = {
    view: () => view,
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    sound: { view: () => sound, subscribe(hearer) { hearers.add(hearer); return () => { hearers.delete(hearer); }; } },

    async start(takeOver = false) {
      if (on || starting) return;
      if (!board().ready) return tell('내가 고친 내용을 저장한 뒤 다시 켜 주세요.', 'error');
      starting = true; elsewhere = false; asking = undefined;
      tell('');
      const own = serial, { id } = board();
      try {
        // This asks the server of this Mac who would listen. Nothing is opened and nobody is heard before the person has agreed to that.
        const status = await api.status(id);
        if (serial !== own) return;
        offer = status.talk;
        if (!offer) throw new Error((status.available ? undefined : status.message) ?? '지금은 대화 모델을 쓸 수 없습니다. 잠시 뒤 다시 켜 주세요.');
        const { model } = offer;
        if (!consent.given(model)) { asking = { offer, takeOver }; return; }
        unwatchConsent = consent.watch(model, () => { if (serial === own) close(CLOSED); });
        // An old startup releases its seat before another startup can claim one on this API.
        if (takingSeat) await takingSeat.catch(() => {});
        if (serial !== own || !permitted(model)) return;
        const seat = takingSeat = takeSeat(own, id, model, takeOver);
        try { await seat; } finally { if (takingSeat === seat) takingSeat = undefined; }
      } catch (error) {
        if (serial !== own) return;
        elsewhere = error instanceof SubmarineError && error.code === 'busy';
        tell((error as Error).message, 'error');
      } finally {
        if (serial === own) {
          if (!on) { unwatchConsent?.(); unwatchConsent = undefined; }
          starting = false;
          draw();
        }
      }
    },
    leave() {
      const was = on, { id } = board();
      elsewhere = false;
      off();
      if (was) void release(id);
    },
    async recheck() {
      if (!on || closing || !permitted()) return;
      const own = serial, status = await api.status(board().id).catch(() => undefined);
      if (!status || !on || serial !== own || !permitted()) return;
      if (!status.active?.here) return off('연결이 끊긴 사이 서브마린이 꺼졌습니다. 다시 켜 주세요.', 'error');
      offered(status);
      if (!closing) await voice.recheckReadiness?.();
    },
    dispose() {
      const was = on, talked = on && !!agreed, { id } = board();
      off(); offVoice(); offLock(); voice.dispose(); listeners.clear(); hearers.clear();
      if (was) void release(id);
      return talked;
    },
    moved() { if (!on && !starting) tell(MOVED); },
    languageChanged(speech) {
      if (speech && on && !closing) changeSpeech();
      else draw();
    },

    send(text) {
      if (!on || !worded(text)) return;
      fresh = false;
      const at = now(), pointing = trail.typed(at).map((item): Pointing => ({ ...item, from: Math.min(item.from, at), to: at }));
      hear({ text: text.trim(), locale: textLocale(), board: board().id, from: at, to: at, pointing }, known(at), { language: languageHeaders() });
    },
    listen,
    mute(quiet) {
      if (!on || closing || !permitted()) return;
      if (quiet) cutOff(() => { voice.mute(true); unsay(); }); else voice.mute(false);
      draw();
    },
    hush() { if (voice.view().phase !== 'off') { cutOff(hush); draw(); } },
    luna(yes, model) {
      if (!yes) { consent.drop(); if (on || starting) close(CLOSED); return; }
      if (!asking || asking.offer.model !== model) return;
      const { takeOver } = asking;
      consent.give(model);
      void session.start(takeOver);
    },
    confirm,
    cancel(given) { if (meant(given)) { unsay(); drop('제안을 취소했습니다. 보드는 그대로입니다.'); } },
    again,
    stop() { halt(true); },
    undo() { void local({ type: 'undo' }); },

    point(sample: PointerSample) {
      if (!on) return;
      if (minding(sample.t)) trail.move(sample);
      if (!sample.panning && under !== (sample.node ?? undefined)) { under = sample.node ?? undefined; draw(); }
    },
    select(node) { const at = now(); if (!node || minding(at)) trail.select(board().id, node, at); picked = node ?? undefined; if (on) draw(); },
    circle(nodes, from, to) { if (minding(from) && nodes.length) trail.circle({ kind: 'circle', board: board().id, from, to, nodes }); },
    /** Here it is one more way to point. */
    shake(node, from = now(), to = from) { if (node && minding(from)) trail.circle({ kind: 'circle', board: board().id, from, to, nodes: [node] }); },
    changed() {
      const { id, rev, stored } = board(), before = looked;
      looked = stored;
      const folded = on && id === boardId && !!before && !!stored && before !== stored && foldsAway(before, stored);
      if (folded) folds += 1;
      remember();
      if (!on) return;
      if (id !== boardId) { const was = boardId; off(MOVED); return void release(was); }
      if (saved && rev > saved.rev) saved = undefined;
      if (folded) { foldedAway(); return draw(); }
      if (card?.seen && !saving && rev > card.proposal.base_rev) return outdated();
      draw();
    },
    forgotten,
    arrived(at) { if (at === turn()) arrive?.(); },

    // Questions with buttons and notes belong to the way without a talk.
    withdrawSaid() {}, forgetNote() {}, askAgain() {}, choose() {}, resume() {}, retryQuestion() {},
  };
  return session;
}
