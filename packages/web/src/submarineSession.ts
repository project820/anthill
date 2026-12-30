import { applyOps, buildSubmarineGraph, inTurn, isWork, sendable, withdrawWithNotes, type AppLocale, type AgentCommand, type AgentProposal, type FlowDoc, type Op, type TalkOffer } from '@aflow/core';
import { shownLayout, SubmarineError, type SubmarineApi } from './submarineApi.ts';
import { PRE_CONSENT_NOTICE, type GateWork } from './submarineConversation.ts';
import { sealDialogue } from './submarineDialogueFlow.ts';
import { usesCommands } from './submarineCommands.ts';
import { parseIntent } from './submarineIntent.ts';
import { ui } from './i18n.ts';
import { LUNA } from './submarineLuna.ts';
import type { LockPhase, StopReason, SubmarineLock } from './submarineLock.ts';
import type { Card } from './submarineCard.ts';
import type { Hand } from './submarineHand.ts';
import { changesOf, namesAfter, textsOf, waysOf, type TextChange } from './submarineSteps.ts';
import { sketch } from './submarineLiveIntent.ts';
import { controlFollowUp } from './submarineTarget.ts';
import { createTrail } from './submarineTrail.ts';
import { aimAt, hovers, idle, step, type BoardView, type Effect, type Option, type PointerSample, type Turn, type TurnEvent } from './submarineTurn.ts';
import type { Heard, SubmarineVoice, VoiceEvents, VoiceModel, VoicePartial } from './submarineVoice.ts';

/** The board as it is right now. ready: nothing of the user's own is left unsaved. saving: an edit of theirs is on its way to the server. */
export interface SessionBoard extends BoardView { rev: number; ready: boolean; saving?: boolean; stored?: FlowDoc; shown?: FlowDoc }

export type BarPhase = 'idle' | 'ask' | 'working' | 'saving' | 'pause' | 'confirm';
export interface SubmarineView {
  on: boolean; starting: boolean; phase: BarPhase; say: string; tone: 'plain' | 'done' | 'error';
  choices: Option[]; /** The old target can still be kept. */ resumable: boolean;
  /** turn: the piece of work it belongs to. The buttons hand both back. */
  proposal?: {
    id: string; turn: string; summary: string; lines: string[];
    /** The lines as they will be, each a way over the names: A → X → B. */ ways: string[]; /** A line of the board leads somewhere else. */ keeps: boolean;
    /** Every step of an edit that has several, in the order it was said. They are saved together or not at all. */ steps?: string[]; changes?: string;
    /** The texts of nodes and lines that change, as they are and as they will be. */ texts?: TextChange[];
  };
  /** What the board shows of an edit that is not saved, and the version it was worked out on. */
  shown?: Shown;
  /** The node the pointer of the AI goes to now. */
  aim?: string;
  /** All the nodes an answer is about. */
  points: string[];
  /** What the input lock holds back. */
  lock: LockPhase;
  /** The words of now already say what is meant. */
  live: boolean;
  /** "아니" was just heard: the pointer stands still until the sentence goes on. */
  halted: boolean;
  /** Never used twice, also not after Submarine was turned off and on. */
  turn: string;
  mic: 'off' | 'starting' | 'on' | 'muted'; micNotice?: string;
  /** A sentence is being said, or is being settled. Nothing can be confirmed until it is known what it was. */
  speaking: boolean;
  /** What wrote the last sentence down. No model: the recogniser of macOS. instead: it stood in for one that was used before. */
  scribe?: { model?: VoiceModel; instead: boolean };
  /** Said while a card waits. They come after it, one by one. */
  queued: number;
  /** The whole board as it was read on this Mac. */
  map?: { nodes: number; lines: number };
  /** The talk with a model outside this Mac. Missing when the server does not offer it. */
  luna?: { on: boolean; thinking: boolean; /** The last question got no answer. */ failed: boolean; by?: Talk['by']; lines: (Pick<Talk['history'][number], 'role' | 'text'> & { /** When it began, and when the words that an answer is for were said. Only in a talk that goes on. */ at?: number; since?: number })[] };
  /** The model of the talk that goes on. With it luna holds the lines of that talk. */
  /** Not on yet: the person is asked whether the board and the talk may go to this model. */
  asking?: TalkOffer;
  talk?: TalkOffer & { opening: boolean; /** The last answer, unless there is something else to be told. */ answer?: string };
  dialogue?: { model: string; pending: { id: string; text: string }[]; notes: { id: string; kind: string; text: string }[]; canRetry: boolean; count: number; facts: string[]; assumptions: string[] };
  canUndo: boolean; fresh: boolean; /** On in another window. */ elsewhere: boolean;
}
type Talk = NonNullable<Turn['talk']>;
export interface Shown {
  ops: Op[]; rev: number; nodes: string[];
  /** These and the nodes on both ends of what changes, to be seen together. */
  around?: string[];
  /** The whole board stands anew, so all of it is to be seen. */
  whole?: true;
  /** Worked out here from words that may still change. soft: the title or the target is not settled. */
  draft?: 'soft' | 'firm';
  /** The user has just begun to object to it. */
  faded?: boolean;
}
/** The node that is meant now, and what the lines of the board say about it. */
export interface Place { title: string; before: string[]; after: string[]; /** The wand is on it. Otherwise it was the last one spoken of. */ pointed: boolean; /** The one spoken of before. */ earlier?: string }
/** What changes many times a second while someone speaks. Apart from the rest, so that the workspace is not drawn anew each time. */
export interface Sound { level: number; /** The sentence so far, or the last one. */ text: string; /** What is made of it. */ guess: string; speaking: boolean; /** Silence: the sentence is being settled. */ settling: boolean; place?: Place }

export interface SessionParts {
  api: Pick<SubmarineApi, 'status' | 'start' | 'propose' | 'confirm' | 'withdraw' | 'interrupt' | 'stop' | 'allowContext' | 'context'> & Partial<Pick<SubmarineApi, 'dialogue' | 'session'>>;
  voice: (events: VoiceEvents) => SubmarineVoice;
  lock: Pick<SubmarineLock, 'set' | 'onStop'>;
  board: () => SessionBoard;
  /** Reads the board anew from the server. False when that could not be done. */
  refresh: () => Promise<boolean>;
  /** The user is in the middle of writing in some field. */
  writing?: () => boolean;
  /** Whether the user is dragging something. */
  hand?: Hand;
  inputLocale?: () => AppLocale;
  textLocale?: () => AppLocale;
  now?: () => number; wait?: (ms: number) => Promise<void>;
}

/** How long the pointer stands on a target before the preview covers it, and how long it is waited for at most. */
const STAND = 480, TRAVEL = 1500, SAVING = 4000, POLL = 60, AGAIN = 2000, TRIES = 5;
const WELCOME = '노드를 가리키면서 말해 보세요. 말하는 동안 바로 짚고 그려 보입니다.';
/** The user's own work comes first: words said meanwhile are shown and nothing more, also when they are settled only afterwards. */
const OWN = {
  writing: '글을 쓰는 중이라 이 말은 실행하지 않았습니다. 다 쓴 뒤 다시 말해 주세요.',
  hand: '직접 조작하는 중에 한 말이라 실행하지 않았습니다. 손을 뗀 뒤 다시 말해 주세요.',
};
export const CHANGED = '카드가 방금 바뀌었습니다. 내용을 다시 확인하고 눌러 주세요.';
const CONSENT_GUIDANCE = 'Luna를 켜면 이 보드의 정보와 켠 뒤 대화, 미리보기를 ' + LUNA.model + '에 보냅니다. ‘Luna 대화 켜기’에서 범위를 확인해 주세요.';
const WAITING = 'Luna의 답을 기다리고 있습니다. 답이 온 뒤 확정해 주세요.';
const MOVED = '다른 보드로 이동해 대화를 닫았습니다.';
const SPEECH_CHANGED = '음성 입력 언어가 바뀌었습니다. 다시 말해 주세요.';
const phases: Record<Turn['phase'], BarPhase> = { idle: 'idle', asking: 'ask', proposing: 'working', applying: 'saving', preview: 'confirm', retarget: 'pause' };
export const lockOf = { idle: 'idle', ask: 'ask', working: 'working', saving: 'working', confirm: 'confirm', pause: 'ask' } as const;
const reasons = { C1: '실행할 때 하는 일이 달라집니다.', C2: '보드에서 지워지는 것이 있습니다.', many: '여러 항목이 함께 바뀝니다.' } as const;
const NO_LINES: NonNullable<BoardView['edges']> = [];
let sessions = 0;

/** Nothing on this board is ever run, before the edit or after it. */
const idleBoard = (stored: FlowDoc, ops: readonly Op[]) => !stored.nodes.some(isWork) && !ops.some((op) => op.op === 'node.add' && isWork(op.node) || op.op === 'node.update' && isWork(op.set));
/** The card: every step in the order it was said, and the lines as they will be. */
export function cardOf({ proposal_id: id, summary, ops, steps, reasons: why, warnings }: AgentProposal, turn: string, lines: ReturnType<typeof buildSubmarineGraph>['edges'], titled: (id: string) => string, stored?: FlowDoc): NonNullable<SubmarineView['proposal']> {
  const name = namesAfter(ops, titled), ways = waysOf(ops, (id) => lines.get(id)).map((way) => way.map(name).join(' → '));
  const turned = ops.some((op) => op.op === 'edge.update' && !!op.set.target && lines.has(op.id)), texts = textsOf(ops, stored, name);
  return {
    id, turn, summary, ...(steps && { steps: steps.map((step) => step.summary), changes: changesOf(ops) }),
    ways: steps || turned ? ways : [], keeps: turned && !ops.some(({ op }) => op === 'node.delete' || op === 'edge.delete'), ...(texts.length && { texts }),
    // That several things change is what the card already shows.
    lines: [...why.filter((reason) => reason === 'many' ? !steps && !turned : reason !== 'C1' || !stored || !idleBoard(stored, ops)).map((reason) => ui(reasons[reason])), ...warnings],
  };
}

/** The server no longer has this session. Nothing is asked of it again. */
export const lost = (error: unknown) => error instanceof SubmarineError && ['stale_session', 'shared', 'forbidden', 'disabled'].includes(error.code);

/** Off here is off for the server too, or other programs would stay locked out of the board. free: it was not turned on again. */
export async function releaseBoard(api: Pick<SubmarineApi, 'status' | 'start' | 'stop'>, id: string, free: () => boolean, wait: (ms: number) => Promise<void>) {
  try { return await api.stop(); } catch { /* It is asked again below. */ }
  for (let i = 0; i < TRIES; i++) {
    await wait(AGAIN);
    if (!free()) return;
    try {
      // The number of the old session is gone. The same window may replace it, and end that one.
      if (!(await api.status(id)).active?.here || !free()) return;
      await api.start(id);
      return await api.stop();
    } catch { /* Next time. */ }
  }
}

/** Joins what was said and pointed at with the server, the lock and the screen. It holds no rules of its own: those are in submarineTurn and on the server. */
export function createSubmarineSession({ api, voice: openVoice, lock, board, refresh, writing = () => false, hand, inputLocale = () => 'ko', textLocale = inputLocale, now = () => performance.now(), wait = (ms) => new Promise((done) => setTimeout(done, ms)) }: SessionParts) {
  let turn: Turn = idle, serial = ++sessions, on = false, starting = false, elsewhere = false, fresh = true, undo = false;
  let note = '', tone: SubmarineView['tone'] = 'plain', leg = 0, shown: SubmarineView['shown'];
  let arrive: { turn: string; done: () => void } | undefined, proposing: Promise<unknown> = Promise.resolve(), view: SubmarineView, hint = '', scribe: SubmarineView['scribe'];
  // The board as it looks with the draft, for one command on one version of the board.
  let drawn: { key: string; shown?: Shown } = { key: '' }, planned: AgentCommand | undefined, followed: string | undefined;
  // offered: the server can ask Luna. Whether it may is up to the user, anew in every session.
  let offeredModel: string | undefined, scope: 2 | 3 | undefined, renewDialogue = false;
  let renewing: symbol | undefined, openingVoice: symbol | undefined;
  /** Closing the talk closed the microphone as well, and the user has not let go of it since. */
  let resumesListening = false;
  let closingDialogue: Promise<void> | undefined, openingTransport: Promise<void> | undefined, interrupting: Promise<void> | undefined;
  let speechInterrupt: Promise<void> | undefined;
  let offered = false, consentExplained = false, thinking: AbortController | undefined, failed = false;
  let boardId = board().id, boardSince = -Infinity, speechSince = -Infinity;
  let afterLanguage = -Infinity, speechNotice = false;
  // The nodes that were meant: by the words, by a click, and by the wand right now.
  let spoken: string | undefined, earlier: string | undefined, under: string | undefined;
  const trail = createTrail((samples) => hovers(samples, now())), listeners = new Set<() => void>(), hearers = new Set<() => void>();
  /** Every node and line of the open board. It is worked out anew only when the board hands over other nodes or lines. */
  const graph = () => { const { nodes, edges = NO_LINES } = board(); return buildSubmarineGraph({ nodes, edges }); };
  const titled = (id: string) => graph().nodes.get(id)?.title.trim() || ui('이름 없는 노드');
  function meantNow(id: string | undefined) { if (id && id !== spoken) { earlier = spoken; spoken = id; } }
  function place(): Place | undefined {
    const live = turn.live && turn.live.act !== 'listen' ? turn.live.aim.at(-1) : undefined, id = [live, under, spoken].find((one) => one && graph().nodes.has(one));
    const found = id ? graph().focus(id) : undefined;
    if (!found || !id) return;
    const before = id === spoken ? earlier : spoken;
    return { title: titled(id), before: found.before.map(titled), after: found.after.map(titled), pointed: !live && id === under, ...(before && graph().nodes.has(before) && { earlier: titled(before) }) };
  }
  const lockTurn = () => serial + ':' + turn.epoch;

  /**
   * Sentences as they come. The first is the one the turn is hearing. The next can begin before the first is settled,
   * so it waits here for that moment, which is a fraction of a second.
   */
  interface Said {
    id: number; board: string; locale: AppLocale; startedAt: number; hearing?: number; revision: number; quiet?: boolean;
    /** It was in progress when Luna was allowed. */
    beforeLuna?: true;
    /** What the user was doing while it was said. */
    own?: keyof typeof OWN;
    so?: VoicePartial; end?: { heard?: Heard };
  }
  let said: Said[] = [], newest = 0, dropped = 0, previousCapture = 0, deaf = true, caption = '', sound: Sound;
  const voice = openVoice({
    onSpeechStart: ({ utterance, startedAt }) => { open(utterance, startedAt, true); },
    onPartial(words) {
      const item = open(words.utterance, words.startedAt);
      if (!item || item.end) return;
      item.so = words;
      if (item === said[0]) follow(item);
    },
    onSpeechEnd({ utterance }) { const item = said.find(({ id }) => id === utterance); if (item) { item.quiet = true; hum(); } },
    onHeard(heard) { settle(heard.utterance, heard); },
    onNothing({ utterance }) { settle(utterance); },
  });
  /** The sentence with this number, or nothing when it belongs to what was stopped. */
  function open(id: number, startedAt: number, start = false): Said | undefined {
    if (startedAt < afterLanguage) return;
    const known = said.find((item) => item.id === id);
    if (known) {
      known.startedAt = Math.min(known.startedAt, startedAt);
      return known;
    }
    if (!on || deaf || id <= dropped || id <= newest || (!start && id <= previousCapture) || startedAt < Math.max(boardSince, speechSince)) return;
    const item: Said = { id, board: board().id, locale: inputLocale(), startedAt, revision: 0 };
    newest = id;
    speechNotice = false;
    fresh = false;
    said.push(item);
    if (item === said[0]) begin(item);
    return item;
  }
  function begin(item: Said) {
    take({ type: 'listen' });
    item.hearing = turn.hearing;
    if (item.so) follow(item);
    if (item.end) finish(item);
  }
  function words(item: Said, { text, words, startedAt }: Heard, until: number) {
    const from = Math.min(item.startedAt, startedAt), to = Math.max(from, until);
    return { text, words, locale: item.locale, board: item.board, from, to,
      pointing: trail.spoken(from, to).filter(point => point.kind === 'select' || point.from >= afterLanguage) };
  }
  /** The sound kept from before the first word is not yet speech. */
  const begun = ({ words, startedAt }: Heard) => words[0] && !words[0].about ? words[0].from : startedAt;
  const working = (from: number, to: number): keyof typeof OWN | undefined => writing() ? 'writing' : hand?.during(from, to) ? 'hand' : undefined;
  function follow(item: Said) {
    caption = item.so!.text;
    // These words only show in the caption then: a draft would take the board, and the focus or the drag with it.
    item.own ??= working(begun(item.so!), now());
    const heard = item.own || hand?.held() ? { ...item.so!, text: '', words: [] } : item.so!;
    if (item.hearing !== undefined) take({ type: 'partial', hearing: item.hearing, revision: ++item.revision, utterance: words(item, heard, now()) });
    followed = turn.live ? look().aim : undefined;
  }
  function settle(id: number, heard?: Heard) {
    if (heard && heard.startedAt < afterLanguage) return;
    const item = said.find((one) => one.id === id) ?? (heard && open(id, heard.startedAt));
    if (!item || item.end) return;
    item.end = { heard };
    if (heard) scribe = { ...(heard.model && { model: { name: heard.model.name, version: heard.model.version } }), instead: !heard.model && !!(scribe?.model || scribe?.instead) };
    if (item === said[0]) finish(item);
  }
  function finish(item: Said) {
    said.shift();
    const heard = item.end?.heard, { hearing } = item;
    if (hearing !== undefined) {
      // A button that is still down may be the beginning of a drag.
      const own = heard && (item.own ?? working(begun(heard), heard.endedAt) ?? (hand?.held() ? 'hand' : undefined));
      if (own) { caption = heard.text; take({ type: 'unheard', hearing, message: OWN[own] }); }
      else if (heard && item.beforeLuna && turn.talk) {
        caption = heard.text;
        take({ type: 'unheard', hearing, message: PRE_CONSENT_NOTICE });
      } else if (heard) { caption = heard.text; take({ type: 'utterance', hearing, utterance: words(item, heard, heard.endedAt) }); }
      else { caption = ''; take({ type: 'unheard', hearing }); }
    }
    followed = undefined;
    hum();
    if (said[0] && said[0].hearing === undefined) begin(said[0]);
  }
  /** What is being said counts for nothing any more. The microphone is left as it is. */
  function unsay() {
    dropped = newest; said = []; caption = ''; followed = undefined;
    if (turn.hearing) take({ type: 'unheard', hearing: turn.hearing });
    hum();
  }
  /** The microphone is let go, and only the user turns it on again. */
  function hush() {
    openingVoice = undefined;
    speechNotice = false;
    deaf = true;
    voice.cancel();
    unsay();
  }
  const offVoice = voice.subscribe(() => {
    if (!deaf && voice.view().phase === 'off') { deaf = true; unsay(); }
    draw();
  });

  function hum() {
    const { level } = voice.view(), speaking = said.length > 0, next: Sound = { level, text: caption, guess: ui(said[0]?.own ? OWN[said[0].own] : on && turn.live?.say || ''), speaking, settling: speaking && said.every((item) => item.quiet), ...(on && { place: place() }) };
    if (sound && JSON.stringify(next) === JSON.stringify(sound)) return;
    sound = next;
    for (const hearer of hearers) hearer();
  }
  const offLock = lock.onStop((_reason: StopReason) => halt());

  /** The edit as it would look, without asking the server. It is only a picture: what gets saved is the proposal. */
  function sketched(command: AgentCommand, draft: 'soft' | 'firm'): Shown | undefined {
    const { stored, shown: seen, rev } = board(), key = rev + JSON.stringify(command);
    if (!stored) return;
    if (drawn.key !== key) {
      // A board that arranges itself is drawn on the places it shows now, as the server will do.
      const layout = seen && shownLayout(stored, seen);
      const places: Op[] = layout ? [...layout.map(({ id, x, y }): Op => ({ op: 'node.update', id, set: { x, y } })), { op: 'flow.update', set: { arrange: 'free' } }] : [];
      const edits = sketch(places.length ? applyOps(stored, places) : stored, command), ops = edits.length ? [...places, ...edits] : [];
      drawn = { key, shown: ops.length ? { ops, rev, nodes: [...edits.flatMap((op) => op.op === 'node.update' ? [op.id] : []), ...edits.flatMap((op) => op.op === 'node.add' ? [op.node.id] : [])] } : undefined };
    }
    return drawn.shown && { ...drawn.shown, draft };
  }
  function picture(event?: TurnEvent): Shown | undefined {
    const live = turn.live;
    if (live?.command) return sketched(live.command, live.firm ? 'firm' : 'soft');
    if (turn.phase === 'preview' && turn.proposal) {
      const { ops, base_rev: rev, targets: { nodes } } = turn.proposal;
      return { ops, rev, nodes, ...(live?.act === 'halt' && { faded: true }) };
    }
    if (turn.phase === 'proposing' && planned) return sketched(planned, 'firm');
    // After saving, the picture stays until the board itself has moved on to the next version.
    return turn.phase === 'applying' || event?.type === 'applied' ? shown : undefined;
  }
  const held = (): LockPhase => on ? turn.phase === 'idle' && turn.live?.command ? 'working' : lockOf[phases[turn.phase]] : 'idle';

  /** Buttons with one and the same name say what each node is joined to. */
  function apart(options: Option[]): Option[] {
    const alone = new Map<string, number>();
    return options.map(option => {
      const { id, title } = option;
      if (options.filter(item => item.title === title).length < 2 || !graph().nodes.has(id)) return option;
      const { before = [], after = [] } = graph().focus(id) ?? {}, count = (alone.get(title) ?? 0) + (before.length || after.length ? 0 : 1);
      alone.set(title, count);
      return { ...option, title: title + ' · ' + (before.length ? '‘' + titled(before[0]) + '’ 뒤' : after.length ? '‘' + titled(after[0]) + '’ 앞' : '연결 없음 ' + count) };
    });
  }
  function look(): SubmarineView {
    const phase = on ? phases[turn.phase] : 'idle', proposal = turn.phase === 'preview' || turn.phase === 'applying' ? turn.proposal : undefined;
    const aims = on ? aimAt(turn) : [], live = on ? turn.live : undefined, mic = voice.view();
    const talk = turn.talk;
    const lines = talk ? inTurn(talk.dialogue).flatMap<Talk['history'][number]>((entry) => {
      if ('to' in entry) return [{ role: 'assistant' as const, text: entry.text }];
      return entry.state === 'withdrawn' ? [] : [{ role: 'user' as const, text: entry.text }];
    }) : [];
    const dialogue = talk?.model ? talk.dialogue : undefined;
    const pending = dialogue?.said.filter(turn => turn.allowed && (turn.state === 'open' || turn.state === 'stopped')) ?? [];
    const model = talk?.model ?? (scope === 2 ? undefined : offeredModel);
    return {
      on, starting, phase, tone, elsewhere, fresh, choices: on ? apart(turn.options) : [], resumable: turn.phase === 'retarget' && !!turn.draft && !turn.correction,
      say: hint ? ui(hint) : [turn.notice, on ? turn.say || note || WELCOME : note].filter((line): line is string => !!line).map(line => line === proposal?.summary ? line : ui(line)).join(' '),
      ...(proposal && { proposal: cardOf(proposal, lockTurn(), graph().edges, titled) }),
      // While it is being said, the last one named is the one meant right now.
      ...(on && shown && { shown }), aim: live ? aims.at(-1) : aims[Math.min(leg, aims.length - 1)], points: on && turn.phase === 'idle' && !live?.command ? aims : [],
      turn: lockTurn(), lock: held(), halted: live?.act === 'halt', live: !!live && aims.length > 0, speaking: on && !!turn.hearing, queued: turn.queue?.length ?? 0, ...(on && { map: { nodes: graph().nodes.size, lines: graph().edges.size } }),
      mic: openingVoice ? 'starting' : mic.phase === 'on' && mic.muted ? 'muted' : mic.phase, micNotice: mic.notice ?? (speechNotice ? ui(SPEECH_CHANGED) : undefined), ...(on && scribe && { scribe }), ...(on && offered && { luna: { on: !!turn.talk, thinking: !!(talk?.ask || talk?.next), failed, by: talk?.by, lines } }),
      ...(on && model && { dialogue: {
        model, pending: pending.map(({ id, text }) => ({ id, text })),
        notes: (dialogue?.notes ?? []).filter(note => note.state === 'open' || note.state === 'done').map(({ id, kind, text }) => ({ id, kind, text })),
        canRetry: !!talk?.stoppedTo?.some(id => pending.some(turn => turn.id === id && turn.state === 'stopped')),
        count: pending.filter(sendable).length, facts: talk?.factsRev === board().rev ? talk?.facts ?? [] : [], assumptions: talk?.assumptions ?? [],
      } }), canUndo: undo,
    };
  }
  function draw() {
    hum();
    const next = look();
    if (JSON.stringify(next) === JSON.stringify(view)) return;
    view = next;
    for (const listener of listeners) listener();
  }

  function take(event: TurnEvent) {
    if (!on || (renewing && event.type === 'utterance' && !['cancel', 'stop'].includes(parseIntent(event.utterance.text, event.utterance.locale).kind))) {
      if (renewing && event.type === 'utterance' && event.hearing !== undefined) take({ type: 'unheard', hearing: event.hearing });
      return;
    }
    hint = '';
    const before = turn, next = step(turn, event, { ...board(), graph: graph() });
    turn = next.state;
    let keepSpeech = false;
    if (event.type === 'utterance' && (event.hearing === undefined || event.hearing === before.hearing)
      && (turn !== before || event.hearing === undefined)) {
      const intent = parseIntent(controlFollowUp(event.utterance)?.[0].text ?? event.utterance.text, event.utterance.locale);
      if (intent.kind === 'cancel' || intent.kind === 'stop') {
        if (event.hearing === undefined) {
          speechSince = Math.max(speechSince, event.utterance.to);
          if (said.length || turn.hearing) unsay();
        } else {
          // finish has removed this utterance. Everything still queued was spoken after it.
          keepSpeech = true;
        }
      }
    }
    if (before.talk?.ask && turn.talk?.ask?.id !== before.talk.ask.id) drop();
    // Another board takes the consent away as well.
    const closeDialogue = !!before.talk?.model && !turn.talk;
    if (before.talk && !turn.talk) {
      if (before.talk.model) {
        renewDialogue = true;
        consentExplained = false;
      }
      quiet();
    }
    if (event.type === 'utterance' && offered && !turn.talk && turn.contextHint && !consentExplained) {
      consentExplained = true;
      hint = offeredModel && scope !== 2 ? '이어지는 상의는 Luna 대화를 켜야 합니다.' : CONSENT_GUIDANCE;
    }
    meantNow(aimAt(turn).at(-1) ?? (turn.last !== before.last ? turn.last : undefined));
    if (turn.epoch !== before.epoch) { leg = 0; arrive?.done(); arrive = undefined; }
    tone = turn.phase !== 'idle' ? 'plain' : event.type === 'applied' && before.phase === 'applying' ? 'done' : event.type.endsWith('Failed') ? 'error' : 'plain';
    const asked = next.effects.find((effect) => effect.type === 'propose');
    if (asked) planned = asked.command;
    shown = picture(event);
    // The board is held, or given back, before anything is asked of the server.
    lock.set(held(), lockTurn());
    draw();
    for (const effect of next.effects) run(effect, keepSpeech, event.type === 'utterance' && usesCommands(event.utterance.locale));
    if (closeDialogue) endDialogueTransport();
  }

  function gateWork(): GateWork | undefined {
    const session = api.session;
    return session && { session: session.session_id, epoch: session.epoch };
  }

  function run(effect: Effect, keepSpeech: boolean, localized: boolean) {
    switch (effect.type) {
      case 'propose': void propose(effect.epoch, effect.command); break;
      case 'withdraw': void api.withdraw(effect.proposal).catch(() => {}); break;
      case 'apply': void apply(effect.epoch, effect.proposal); break;
      case 'interrupt': {
        if (!keepSpeech) unsay();
        const own = serial, gate = gateWork();
        interrupting = api.interrupt().then(({ saved }) => {
          if (serial !== own) return;
          take({ type: 'interrupted', epoch: effect.epoch, saved: saved.find((item) => item.receipt_id === turn.doubt?.proposal.proposal_id), gate });
          if (saved.length) mayUndo();
        }, () => { if (serial === own) take({ type: 'interrupted', epoch: effect.epoch, unknown: true }); });
        if (localized) {
          const pending = speechInterrupt = interrupting;
          void pending.then(() => { if (speechInterrupt === pending) speechInterrupt = undefined; });
        }
        break;
      }
      case 'reload': void reread(); break;
      case 'reason': case 'converse': void reason(effect); break;
      case 'forget': drop(); break;
    }
  }

  /** Off, because the server no longer has this session. */
  function gone(error: unknown) {
    if (!lost(error)) return false;
    if (on) off((error as Error).message, 'error');
    return true;
  }

  async function propose(epoch: number, command: AgentCommand) {
    const own = serial, before = followed, current = () => on && serial === own && turn.epoch === epoch;
    // One at a time: the server keeps the last one it hears of, which has to be the newest.
    const asked = proposing.then(async () => {
      if (speechInterrupt) await speechInterrupt;
      for (let spent = 0; current() && !board().ready; spent += POLL) {
        if (spent > SAVING) throw new Error('내가 고친 내용을 아직 저장하고 있습니다. 잠시 뒤 다시 시도해 주세요.');
        await wait(POLL);
      }
      if (!current()) return;
      if (closingDialogue) await reopenTransport(board().id);
      if (!current()) return;
      const { rev, stored, shown } = board();
      const gate = gateWork();
      const proposal = await api.propose(command, rev, { layout: stored && shown && shownLayout(stored, shown) });
      return { proposal, gate };
    });
    proposing = asked.catch(() => {});
    asked.catch(() => {});
    try {
      for (let i = 0, stops = Math.max(1, aimAt(turn).length); i < stops && current(); i++) {
        if (aimAt(turn).length) {
          leg = i;
          const there = new Promise<void>((done) => { arrive = { turn: lockTurn(), done }; });
          draw();
          await Promise.race([there, wait(TRAVEL)]);
        }
        // It already stood there while the sentence was still being said.
        if (current() && !(before && aimAt(turn)[i] === before)) await wait(STAND);
      }
      const { proposal, gate } = await asked ?? {};
      // A card must show all that was asked for. One with a step missing is none.
      if (proposal && !proposal.receipt && command.type === 'plan' && proposal.steps?.length !== command.steps.length) {
        void api.withdraw(proposal).catch(() => {});
        throw new Error('말한 일 가운데 빠진 단계가 있어 미리보기를 보이지 않습니다. 보드는 그대로입니다. 다시 말해 주세요.');
      }
      if (proposal && serial === own) take({ type: 'proposed', epoch, proposal, gate });
      // It was left before the server was asked, and words about it still wait for it.
      else if (!proposal && serial === own && turn.correction?.awaits === epoch) take({ type: 'proposeFailed', epoch, message: '' });
    } catch (error) {
      if (serial === own && !(current() && gone(error))) take({ type: 'proposeFailed', epoch, code: (error as SubmarineError).code, message: (error as Error).message });
    }
  }

  async function apply(epoch: number, proposal: AgentProposal) {
    const own = serial, gate = gateWork();
    try {
      const receipt = await api.confirm(proposal);
      if (serial !== own) return;
      take({ type: 'applied', epoch, receipt, gate });
      mayUndo();
    } catch (error) {
      if (serial === own && !(turn.epoch === epoch && gone(error))) take({ type: 'applyFailed', epoch, code: (error as SubmarineError).code, message: (error as Error).message });
    }
  }

  /** An answer that is still on its way counts for nothing. */
  function drop() { thinking?.abort(); thinking = undefined; }
  function quiet() { drop(); failed = false; api.allowContext(false); }

  /** Asks the model outside. The answer is words, or an edit that goes the same way as any other: preview first, then the button. */
  async function reason(effect: Extract<Effect, { type: 'reason' | 'converse' }>) {
    const { ask } = effect;
    drop();
    const mine = thinking = new AbortController(), requestedBoard = turn.talk?.board;
    const current = () => on && thinking === mine && turn.talk?.ask?.id === ask && requestedBoard === board().id;
    failed = false; draw();
    try {
      for (let spent = 0; current() && (said.length || turn.hearing || !board().ready);) {
        if (!board().ready) spent += POLL;
        if (spent > SAVING) throw new Error('내가 고친 내용을 아직 저장하고 있습니다. 잠시 뒤 다시 말해 주세요.');
        await wait(POLL);
      }
      if (!current()) return;
      if (speechInterrupt) await speechInterrupt;
      if (!current()) return;
      const { rev } = board();
      if (effect.type === 'converse') {
        const { model } = effect, talk = turn.talk;
        if (!api.dialogue || talk?.model !== model || offeredModel !== model) throw new SubmarineError('consent', '표시된 모델로 새 동의가 필요합니다.');
        if (effect.request.notes.some(sent => !talk.dialogue.notes.some(note => note.id === sent.id && note.v === sent.v))) {
          throw new Error('보내기 전에 대화 기억이 바뀌어 질문을 보류했습니다.');
        }
        const gate = gateWork();
        const request = sealDialogue({ ...effect.request, rev }, talk, gate, board());
        const result = await api.dialogue(request, model, mine.signal);
        while (current() && (said.length || turn.hearing)) await wait(POLL);
        if (result.edit) while (current() && (writing() || hand?.held() || !board().ready)) await wait(POLL);
        const list = request.events.findLast(event => event.kind === 'listed')?.id;
        if (current()) take({ type: 'conversed', ask, result, sentRev: rev, gate, list });
        return;
      }
      const result = await api.context({ ...effect.request, rev }, mine.signal);
      // Someone who is speaking again may be taking it back. What the sentence turns out to be decides first.
      while (current() && said.length) await wait(POLL);
      // A preview takes the board, and what the user is doing there with it. It waits, and is dropped if that changed the board.
      if (result.kind === 'propose') {
        while (current() && (said.length || writing() || hand?.held() || !board().ready)) await wait(POLL);
        if (current() && board().rev !== rev) throw new SubmarineError('conflict', '답을 기다리는 사이 보드가 바뀌어 제안을 넣지 않았습니다. 다시 말해 주세요.');
      }
      if (current()) take({ type: 'reasoned', ask, result });
    } catch (error) {
      while (current() && (said.length || turn.hearing)) await wait(POLL);
      if (!current()) return;
      const { code, message } = error as SubmarineError;
      // Only this talk is not to be had. The rest of Submarine goes on.
      if (code !== 'disabled' && (code !== 'stale_session' || effect.type !== 'converse') && gone(error)) return;
      const consent = effect.type === 'converse' && code === 'stale_session' ? 'consent' : code;
      take({ type: 'reasonFailed', ask, code: consent, message });
      // On a board that changed it is asked once more by itself.
      failed = !turn.talk?.ask;
      if (consent === 'consent' || consent === 'disabled') {
        offered = consent !== 'disabled';
        take({ type: 'luna', on: false });
        hint = message;
        if (effect.type === 'converse') mayUndo();
      }
      draw();
    } finally { if (thinking === mine) thinking = undefined; }
  }

  /** Whether the last edit made here can still be asked back, and whether Luna can be asked. */
  function mayUndo() {
    const own = serial, id = board().id;
    void api.status(id).then((status) => { if (serial === own && on && id === board().id) showOffer(status); }, () => {});
  }

  function showOffer(status: Awaited<ReturnType<SessionParts['api']['status']>>) {
    undo = !!status.undo;
    offeredModel = api.dialogue ? status.dialogue?.model : undefined;
    offered = scope === 3 ? !!offeredModel : !!status.luna || (scope !== 2 && !!offeredModel);
    if (turn.talk?.model && turn.talk.model !== offeredModel) {
      take({ type: 'luna', on: false });
      hint = '대화 모델이 바뀌어 대화를 닫았습니다. 모델을 확인한 뒤 다시 켜 주세요.';
    }
    draw();
  }

  function endDialogueTransport() {
    if (closingDialogue) return;
    const message = turn.say, mic = voice.view(), listening = !!openingVoice || (mic.phase !== 'off' && !mic.muted);
    if (turn.phase !== 'idle' || turn.hearing) take({ type: 'stop' });
    hush();
    resumesListening = listening;
    const ended = turn.doubt && interrupting ? interrupting.then(() => api.stop()) : api.stop();
    closingDialogue = ended.catch(() => {
      if (on) { hint = '대화 전송을 중단했습니다. 서버 세션 종료는 확인하지 못했습니다.'; draw(); }
    });
    turn = { ...turn, say: message };
    draw();
  }

  function reopenTransport(id: string): Promise<void> | undefined {
    const ending = closingDialogue, own = serial;
    const current = () => on && serial === own && board().id === id;
    if (!ending) return;
    // Listening, an edit and renewed consent can all wait for the same local session.
    if (openingTransport) return openingTransport.then(() => {
      if (current() && closingDialogue) return reopenTransport(id);
    });
    const opening = openingTransport = (async () => {
      await ending;
      if (!current()) return;
      await api.start(id);
      if (!on) return void release(id);
      if (current()) closingDialogue = undefined;
      else if (serial === own) await api.stop();
    })().finally(() => {
      if (openingTransport === opening) openingTransport = undefined;
    });
    return opening;
  }

  function grant(model?: string) {
    api.allowContext(true, model);
    scope = model ? 3 : 2;
    renewDialogue = false;
    for (const item of said) item.beforeLuna = true;
    take({ type: 'luna', on: true, at: now(), model });
  }

  async function renew(model: string) {
    if (turn.phase !== 'idle' || turn.doubt) {
      hint = '미리보기와 저장을 마친 뒤 대화를 다시 켜 주세요.';
      return draw();
    }
    const request = renewing = Symbol(), own = serial, id = board().id;
    const current = () => renewing === request && on && serial === own && board().id === id;
    unsay();
    try {
      await reopenTransport(id);
      if (!current()) return;
      const status = await api.status(id);
      if (!current()) return;
      showOffer(status);
      if (!current()) return;
      if (offeredModel !== model) {
        hint = '표시된 모델이 바뀌었습니다. 모델을 확인한 뒤 다시 켜 주세요.';
        return;
      }
      grant(model);
      // Capture starts anew behind the consent, so nothing from before it can be in there.
      if (resumesListening) listen();
    } catch (error) {
      if (current()) hint = (error as Error).message;
    } finally {
      if (renewing === request) { renewing = undefined; draw(); }
    }
  }

  /** What was saved is not known. The board of now tells, once it has been read again. */
  async function reread() {
    const own = serial;
    let read = await refresh().catch(() => false);
    for (let spent = 0; read && serial === own && !board().ready; spent += POLL) { if (spent > SAVING) read = false; else await wait(POLL); }
    if (serial !== own) return;
    take({ type: 'reloaded', ...(!read && { failed: true }) });
    if (read) mayUndo();
  }

  function again() { if (on && turn.phase !== 'idle') { hint = CHANGED; draw(); } }
  /** Whether a button was pressed for what is there now. Anything else changes nothing. */
  function meant({ turn: of, id }: Card) {
    const ok = on && of === lockTurn() && id === (turn.phase === 'preview' ? turn.proposal?.proposal_id : undefined);
    if (!ok) again();
    return ok;
  }

  /** Space, or the stop button: the microphone and the work, together. */
  function halt() {
    if (!on) return;
    openingVoice = undefined;
    resumesListening = false;
    speechNotice = false;
    deaf = true;
    speechSince = Math.max(speechSince, now());
    // Stop the work before a capture callback can release a waiting request.
    take({ type: 'stop' });
    voice.cancel();
    unsay();
    draw();
  }

  const release = (id: string) => releaseBoard(api, id, () => !on && !starting, wait);

  function listen() {
    if (!on || openingVoice || voice.view().phase !== 'off') return;
    const id = board().id, own = serial, opening = reopenTransport(id);
    if (!opening) return beginListening();
    const request = openingVoice = Symbol();
    const current = () => openingVoice === request && on && serial === own && board().id === id;
    draw();
    void opening.then(() => {
      if (current()) {
        openingVoice = undefined;
        beginListening();
      }
    }, (error: Error) => {
      if (current()) { hint = error.message; draw(); }
    }).finally(() => {
      if (openingVoice === request) { openingVoice = undefined; draw(); }
    });
  }

  function beginListening(muted = false) {
    resumesListening = false;
    previousCapture = Math.max(previousCapture, newest);
    said = []; newest = dropped = 0; caption = '';
    const opening = voice.start();
    if (muted) voice.mute(true);
    deaf = false;
    void opening.then(draw);
  }

  function changeSpeech() {
    afterLanguage = now();
    speechNotice = !!(said.length || turn.half || turn.hearing);
    previousCapture = Math.max(previousCapture, newest);
    dropped = newest; said = []; caption = ''; followed = scribe = undefined;
    const { hearing: _, live, revision: _revision, half: _half, paused: _pause, ...kept } = turn;
    turn = kept;
    // This fragment had never been sent. Keep completed turns and their pending requests intact.
    const talk = turn.talk;
    if (talk?.halfTo?.length) {
      const { halfTo, ...complete } = talk, ids = new Set(halfTo);
      const dialogue = halfTo.reduce(withdrawWithNotes, talk.dialogue);
      turn.talk = { ...complete, dialogue, parts: talk.parts?.filter(part => !ids.has(part.id)) };
    }
    if (live) {
      shown = picture();
      lock.set(held(), lockTurn());
    }

    const mic = voice.view();
    if (voice.reset) void voice.reset().then(draw);
    else if (mic.phase !== 'off') {
      deaf = true;
      voice.cancel();
      beginListening(mic.muted);
    }
    draw();
  }

  function off(say = '', how: SubmarineView['tone'] = 'plain') {
    lock.set('idle', lockTurn());
    serial = ++sessions;
    if (turn.talk) quiet();
    offeredModel = scope = renewing = undefined; renewDialogue = false; closingDialogue = openingTransport = interrupting = speechInterrupt = undefined;
    on = starting = offered = consentExplained = speechNotice = false; turn = idle; spoken = earlier = under = undefined; shown = scribe = undefined; hint = ''; note = say; tone = how; leg = 0;
    arrive?.done(); arrive = undefined;
    trail.clear(); hush(); resumesListening = false; draw();
  }

  view = look();
  hum();
  return {
    view: () => view,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },

    async start(takeOver = false) {
      if (on || starting) return;
      if (!board().ready) { note = '내가 고친 내용을 저장한 뒤 다시 켜 주세요.'; tone = 'error'; return draw(); }
      starting = true; elsewhere = false; note = ''; tone = 'plain'; draw();
      const own = serial, { id } = board();
      // The board is read here and now. It waits for no server and no model.
      graph();
      try {
        await api.start(id, { takeOver });
        // Left meanwhile. Only now is there a session to end.
        if (serial !== own) return void release(id);
        on = true; turn = idle; fresh = true; boardId = id; boardSince = speechSince = -Infinity;
        mayUndo();
        listen();
      } catch (error) {
        if (serial !== own) return;
        note = (error as Error).message; tone = 'error'; elsewhere = error instanceof SubmarineError && error.code === 'busy';
      } finally { if (serial === own) { starting = false; draw(); } }
    },
    leave() {
      if (!on && !starting) { note = ''; elsewhere = false; return draw(); }
      const { id } = board(), was = on;
      off();
      // While it is still starting, start() ends what it gets.
      if (was) void release(id);
    },
    /** The server ends a session when this window was gone for a while. */
    async recheck() {
      if (!on) return;
      const own = serial, id = board().id, status = await api.status(id).catch(() => undefined);
      if (!on || serial !== own || board().id !== id || !status) return;
      if (!status.active?.here && !closingDialogue) return off('연결이 끊긴 사이 서브마린이 꺼졌습니다. 다시 켜 주세요.', 'error');
      showOffer(status);
      if (!closingDialogue) await voice.recheckReadiness?.();
    },
    /** Whether a talk with the model was open until now. */
    dispose(): boolean {
      const was = on, talked = on && !!turn.talk?.model, { id } = board();
      off(); offVoice(); offLock(); voice.dispose(); listeners.clear(); hearers.clear();
      if (was) void release(id);
      return talked;
    },
    /** This board was opened out of a talk on another one. Only that is told: the session stays off and knows nothing of the talk. */
    moved() { if (!on && !starting) { note = MOVED; tone = 'plain'; draw(); } },

    send(text: string) {
      fresh = false;
      const at = now(), { id } = board();
      take({ type: 'utterance', utterance: { text, locale: textLocale(), board: id, from: at, to: at, pointing: trail.typed(at).map((item) => ({ ...item, from: Math.min(item.from, at), to: at })) } });
    },
    undo() {
      const at = now();
      take({ type: 'utterance', utterance: { text: '방금 것 되돌려 줘', locale: 'ko', board: board().id, from: at, to: at, pointing: [] } });
    },
    languageChanged(speech: boolean) {
      if (speech && (on || starting)) changeSpeech();
      else draw();
    },
    /** Goes on after a stop. Only from a button. */
    listen,
    mute(quiet: boolean) { voice.mute(quiet); if (quiet) unsay(); draw(); },
    /** The microphone alone. The work stays. */
    hush() { resumesListening = false; if (openingVoice || voice.view().phase !== 'off') { hush(); draw(); } },
    /** What changes with every sound, for whoever shows it. */
    sound: { view: () => sound, subscribe(hearer: () => void) { hearers.add(hearer); return () => { hearers.delete(hearer); }; } },
    /** Only after the user has read what is sent, and to whom. It holds for this board and until Submarine is turned off. */
    luna(agreed: boolean, model?: string) {
      if (!on) return;
      if (!agreed) {
        renewing = undefined;
        if (turn.talk) return take({ type: 'luna', on: false });
        return draw();
      }
      if (renewing || turn.talk) return;
      if (!offered || (scope !== 2 && offeredModel !== model) || (scope === 3 && !model) || (scope === 2 && model)) return;
      if (model && renewDialogue) return renew(model);
      try { grant(model); }
      catch (error) { hint = (error as Error).message; draw(); }
    },
    withdrawSaid(id: string) { take({ type: 'withdrawSaid', id }); },
    forgetNote(id: string) { take({ type: 'forgetNote', id }); },
    askAgain() { take({ type: 'askAgain' }); },
    choose(id: string) { take({ type: 'choose', id }); },
    resume() { take({ type: 'resume' }); },
    retryQuestion() { take({ type: 'restoreQuestion' }); },
    /** card: what the button was drawn for. */
    confirm(card: Card | undefined) {
      if (!card?.id || !meant(card)) return;
      // What was just said may be about this card.
      if (turn.talk?.ask) { hint = WAITING; return draw(); }
      take({ type: 'confirm', proposalId: card.id });
    },
    /** The press was meant for a card that is no longer the one that is shown. */
    again,
    /** Also what is being said right now: it belongs to the work that is given up. */
    cancel(card: Card) { if (meant(card)) { unsay(); take({ type: 'cancel' }); } },
    stop: halt,

    point(sample: PointerSample) {
      if (!on) return;
      trail.move(sample);
      if (!sample.panning && under !== (sample.node ?? undefined)) { under = sample.node ?? undefined; hum(); }
    },
    select(node: string | null) { trail.select(board().id, node, now()); if (on) { meantNow(node ?? undefined); hum(); } },
    /** The board has other nodes, names or lines than before. */
    changed() {
      if (!on && !starting) return;
      const id = board().id;
      if (on && id !== boardId) {
        renewing = openingVoice = undefined;
        boardId = id;
        boardSince = now();
        consentExplained = false;
        spoken = earlier = under = undefined;
        trail.clear();
        take({ type: 'board' });
        unsay();
        if (scope === 3 || (scope === undefined && offeredModel)) renewDialogue = true;
        if (offeredModel) mayUndo();
      } else {
        graph();
        if (turn.correction && turn.proposal?.base_rev !== board().rev) take({ type: 'board' });
        else draw();
      }
    },
    shake(_node?: string | null, _from?: number, _to?: number) { take({ type: 'shake' }); },
    circle(nodes: string[], from: number, to: number) {
      if (!on || !nodes.length) return;
      trail.circle({ kind: 'circle', board: board().id, from, to, nodes });
      // While someone is speaking the circle belongs to the sentence. It still halts what is under way.
      take({ type: 'circle', nodes });
    },
    /** What was written down of the talk was wiped out. This way keeps its own talk and writes nothing down. */
    forgotten() {},
    arrived(at: string) { if (arrive?.turn === at) { arrive.done(); arrive = undefined; } },
  };
}
export type SubmarineSession = ReturnType<typeof createSubmarineSession>;
