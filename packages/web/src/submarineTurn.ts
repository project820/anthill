import { ui } from './i18n.ts';
import { usesCommands } from './submarineCommands.ts';
import { SUBMARINE_MEMORY_LIMITS, applyNotes, cancelOpen, noteReceipt, recordAnswer, recordSaid, reopen, sendable, withdrawWithNotes, type SubmarineDialogueRequest, type SubmarineDialogueResult, type SubmarineContextCommand, type AgentCommand, type AgentProposal, type AgentReceipt, type Op, type SubmarineContextResult } from '@aflow/core';
import { ASK_OF_MEMO, ASKS_FOR_CARD, canRestoreWords, containsBody, controlText, dialogueQuestion, eligibleEdit, FOLLOW_MEMO, KEPT_MEMO, keptBodies, plainly, pointSources, protectedBodies, READ_MEMO, REFUSE_MEMO, RESTORE_WORDS, withholdAnswer } from './submarineDialogueFlow.ts';
import { checkSteps, compound } from './submarineCompound.ts';
import { answerBoard, relation, type Answer } from './submarineAnswer.ts';
import { correctsCard, disputesCard, oneMore, turnsDown } from './submarineClarify.ts';
import { PRE_CONSENT_NOTICE, beginTalk, bundle, dangles, directs, grounded, happened, listed, draftOf, inQuotes, objects, onlyTalks, pointedAt, question, recordFinal, remember, finishSpeech, speechHistory, standsAlone, type Ask, type GateWork, type SpeechPart, type Question, type Talk } from './submarineConversation.ts';
import { ANNOUNCED, ASKED_FOR, UNPLACED, branchWish, cite, citeRo, conversationControl, growingNameless, nameless, parseIntent, pointingWords, refusalLength, rejects, takesBack, titleIn, twoWays, type Intent, type Ref } from './submarineIntent.ts';
import { anticipate, describe, type Live } from './submarineLiveIntent.ts';
import type { LockPhase } from './submarineLock.ts';
import { placeChoice } from './submarinePlaceChoice.ts';
import { BRANCH, endsOf, exactly, lineOptions, pairOf, place, unplaced, unread } from './submarinePlace.ts';
import { onlyPlace, reading, readingSoFar, unnamed } from './submarineSlots.ts';
import { controlFollowUp, BEFORE, NAME_ONLY, beyondName, byName, commandOf, evidence, fill, findAll, graphOf, mentioned, options, overlap, plain, read, slots, type BoardView, type Draft, type Found, type Option, type Past, type Slot, type Utterance } from './submarineTarget.ts';

export type { Live } from './submarineLiveIntent.ts';
export { hovers, type BoardView, type Option, type Pointing, type PointerSample, type Slot, type Utterance } from './submarineTarget.ts';

/** The talk with Submarine, from the first syllable to the button that saves. What is still being said only moves pointers and draws guesses. Pure: the caller asks the server and hands the answers back.
 * All times are performance.now() milliseconds, the clock both the words and the wand use. */

export type Phase =
  | 'idle'
  /** The order is known but not what it is about. */
  | 'asking'
  /** Waiting for the server, and for the pointer of the AI to arrive. */
  | 'proposing'
  /** Shown, waiting for the button. */
  | 'preview'
  /** Halted by the user, waiting for another target. */
  | 'retarget'
  | 'applying';

/** One save: its words, and the receipt of the gate. */
export interface Done { from?: string[]; summary: string; nodes: string[]; localWork?: true; receipt?: { id: string; rev: number; undo: boolean; created: string[]; touched: AgentReceipt['targets'] } }

export interface Turn {
  phase: Phase;
  /** Goes up with every order, correction, cancel and stop. An answer to an older one changes nothing. */
  epoch: number;
  /** What to tell the user now. */
  say: string;
  options: Option[];
  board?: string;
  draft?: Draft;
  proposal?: AgentProposal;
  /** The active draft inherits work from before the current consent. */
  localWork?: true;
  /** Source turns for an edit in the current consent segment. */
  editFrom?: string[];
  /** A proven original card stays open for the server while its local confirmation is locked.
   * awaits: the epoch of the card that is still being made. What was said about it is asked once it is there. card: that wait is all of it. */
  correction?: { kind: 'name' | 'choice' | 'card'; from: string[]; awaits?: number };
  /** The list actually sent with the dialogue that produced this preview. */
  choiceList?: string;
  /** The number of the recording under way. Confirming waits for it, because it may hold a correction. */
  hearing?: number;
  recordings: number;
  /** What the sentence that is being said looks like so far. It never reaches the server. */
  live?: Live;
  /** The version of the words in live. */
  revision?: number;
  /** Said while a card was waiting. Each becomes a card of its own after that one. */
  queue?: Waiting[];
  /** Which waiting order the card came from. */
  mark?: string;
  waits?: number;
  /** The last thing said was put behind the card, so a correction is about that. */
  behind?: boolean;
  /** Words that ended in a pause before they came to anything: "포장 뒤에". The next ones may go on from there. */
  half?: Utterance;
  /** Speech was handled locally with consent off. Only its presence is needed on grant. */
  unsentSpeech?: true;
  /** An opinion question needs the consent guidance when the model is available. */
  contextHint?: true;
  /** The nodes the last answer speaks of. */
  point?: string[];
  /** What was saved since Submarine was turned on. */
  done?: Done[];
  /** What the question is about. line: which line a new step goes into. */
  slot?: Slot | 'title' | 'line';
  /** The new target of a line, while asking which end it is for. */
  picked?: string;
  /** The user has already turned the old target down, so a circle is the answer. */
  rejected?: boolean;
  /** When "잠깐" was said, before a pause: what comes next goes on from there, as if it had been said in one breath. */
  paused?: number;
  /** The answer to the button got lost. The preview stays, and it may have been saved. */
  unsure?: boolean;
  /** An edit that was left while it may have been saved. Until that is known no new order goes out, so nothing is added twice.
   * epoch: the interrupt that asks about it. unreached: the server did not answer, so the board has to tell. */
  doubt?: { from?: string[]; proposal: AgentProposal; board: string; epoch: number; unreached?: boolean; localWork?: true };
  /** What became of a stopped save, when something else is already under way. */
  notice?: string;
  /** The node the last edit was about: "거기". */
  last?: string;
  /** What the last answer or edit was about, when it was several nodes: "그 사이에". */
  near?: string[];
  /** The node a question about the lines was about and those that were the answer. It holds until something else is spoken of. */
  told?: string[];
  /** The nodes that were added since Submarine was turned on, the latest last. */
  made?: string[];
  /** When the last sentence ended. A node that was chosen after it is what the next one is about. */
  heard?: number;
  /** The last save, for as long as the board that is open is still the one from before it. */
  saved?: { board: string; rev: number; ops: Op[] };
  /** What was said and done since the user allowed the model for this board. Missing: it is off. */
  talk?: Talk;
  /** How many questions went to the model. */
  asks?: number;
}

export const idle: Turn = { phase: 'idle', epoch: 0, say: '', options: [], recordings: 0 };

export type TurnEvent =
  /** Someone began to speak. The new state holds the number of this utterance in hearing. */
  | { type: 'listen' }
  /** Everything recognised of the utterance so far, again and again. It changes live and nothing else. */
  | { type: 'partial'; hearing: number; revision: number; utterance: Utterance }
  /** The utterance ended without words, or failed. */
  | { type: 'unheard'; hearing: number; message?: string }
  /** What was said to the end, or typed. Speech gives its number, so words that arrive after a stop are dropped. */
  | { type: 'utterance'; utterance: Utterance; hearing?: number }
  | { type: 'shake' }
  | { type: 'circle'; nodes: string[] }
  | { type: 'choose'; id: string }
  /** Go on with the old target after a halt. */
  | { type: 'resume' }
  | { type: 'proposed'; epoch: number; proposal: AgentProposal; gate?: GateWork }
  | { type: 'proposeFailed'; epoch: number; code?: string; message: string }
  /** The button. The only way to an apply effect. */
  | { type: 'confirm'; proposalId: string }
  | { type: 'cancel' }
  | { type: 'applied'; epoch: number; receipt: AgentReceipt; gate?: GateWork }
  | { type: 'applyFailed'; epoch: number; code?: string; message: string }
  /** Space or the stop button. */
  | { type: 'stop' }
  /** The answer to an interrupt effect. unknown: the server could not be reached. */
  | { type: 'interrupted'; epoch: number; saved?: AgentReceipt; unknown?: boolean; gate?: GateWork }
  /** The answer to a reload effect: the board given with this event was read just now. */
  | { type: 'reloaded'; failed?: boolean }
  /** Another board was opened. */
  | { type: 'board' }
  /** The user allowed the model for this board, or no longer does. */
  | { type: 'luna'; on: boolean; at?: number; model?: string }
  /** Ask again about a bundle the user explicitly stopped. */
  | { type: 'restoreQuestion' }
  | { type: 'askAgain' }
  | { type: 'withdrawSaid'; id: string }
  | { type: 'forgetNote'; id: string }
  | { type: 'conversed'; ask: number; result: SubmarineDialogueResult; sentRev?: number; gate?: GateWork; list?: string }
  /** The answer to a reason effect. */
  | { type: 'reasoned'; ask: number; result: SubmarineContextResult }
  | { type: 'reasonFailed'; ask: number; code?: string; message: string };

export type Effect =
  | { type: 'propose'; epoch: number; command: AgentCommand }
  | { type: 'withdraw'; proposal: AgentProposal }
  | { type: 'apply'; epoch: number; proposal: AgentProposal }
  | { type: 'interrupt'; epoch: number }
  /** Read the board again and answer with reloaded: it is not known what was saved. */
  | { type: 'reload' }
  /** Ask the model, with the version of the board added. A question before it is given up. */
  | { type: 'reason'; ask: number; request: Question }
  | { type: 'converse'; ask: number; model: string; request: SubmarineDialogueRequest }
  /** No answer is wanted any more. */
  | { type: 'forget' };

export interface Step { state: Turn; effects: Effect[] }

/** What the input lock has to hold back. Only while an answer is awaited may a space be typed. */
export function lockPhase(state: Turn): LockPhase {
  if (state.phase === 'proposing' || state.phase === 'applying') return 'working';
  if (state.phase === 'preview') return 'confirm';
  return state.phase === 'idle' ? 'idle' : 'ask';
}
/** The nodes the pointer of the AI goes to, in order. */
export function aimAt(state: Turn): string[] {
  if (state.live && state.live.act !== 'listen') return state.live.aim;
  if (state.point) return state.point;
  const draft = state.draft;
  if (!draft || state.phase === 'idle') return [];
  if (draft.kind === 'undo' || draft.kind === 'redo') return state.proposal?.targets.nodes ?? [];
  return aimed(draft);
}
function aimed(draft: Draft): string[] {
  if ('line' in draft && draft.line) return [draft.line.source, draft.line.target];
  if (draft.kind === 'plan') return [...new Set(draft.steps.flatMap(edit => edit.type === 'add' ? [edit.after ?? edit.near ?? ''] : edit.type === 'rename' ? [edit.id] : [edit.source, edit.target]))].filter(id => id && !id.startsWith('$'));
  return slots(draft).flatMap(slot => read(draft, slot) ?? []);
}

// ---------------- the turn ----------------
const say = {
  press: '저장하려면 확정 단추를 눌러 주세요. 말로는 저장하지 않습니다.',
  halted: '멈췄습니다. 새 대상을 동그라미로 가리키거나 “거기 말고 여기”라고 말해 주세요.',
  modelOff: 'Luna 대화를 껐습니다. 이 Mac의 대화 기록을 비웠습니다.',
  moved: '말하는 사이 보드가 바뀌었습니다. 지금 보드에서 다시 말해 주세요.',
  stopped: '멈췄습니다. 조작을 돌려드렸습니다.',
  checking: '멈췄습니다. 저장됐는지 확인하고 있습니다.',
  unsure: '앞의 확정이 저장됐는지 아직 모릅니다. 확정을 다시 눌러도 한 번만 저장됩니다. 그만두려면 취소를 눌러 주세요.',
  unreached: '저장됐는지 확인하지 못했습니다. 보드를 다시 읽고 있습니다.',
  same: '미리보기는 바뀌지 않았습니다.',
  again: '정정하신 말을 정확히 알아듣지 못해 미리보기를 멈춰 두었습니다. 새 이름은 “…로 바꿔 줘”처럼, 대상은 가리키면서 다시 말해 주세요.',
};

const rest = (state: Turn, more: Partial<Turn> = {}): Turn => ({ phase: 'idle', epoch: state.epoch, say: '', options: [], recordings: state.recordings,
  ...(state.asks !== undefined && { asks: state.asks }),
  ...(state.hearing && { hearing: state.hearing }), ...(state.unsentSpeech && { unsentSpeech: true }), ...(state.doubt && { doubt: state.doubt }), ...(state.last && { last: state.last }),
  ...(state.near && { near: state.near }), ...(state.made && { made: state.made }), ...(state.heard !== undefined && { heard: state.heard }), ...(state.saved && { saved: state.saved }),
  ...(state.queue && { queue: state.queue }), ...(state.mark && { mark: state.mark }), ...(state.waits && { waits: state.waits }), ...(state.done && { done: state.done }), ...more });
const only = (state: Turn, effects: Effect[] = []): Step => ({ state, effects });
const tell = (state: Turn, text: string): Step => only({ ...state, say: text });
const withdraw = (state: Turn): Effect[] => state.proposal ? [{ type: 'withdraw', proposal: state.proposal }] : [];
const halted = (state: Turn) => state.phase === 'proposing' || state.phase === 'preview' || state.phase === 'retarget';
/** Leaving now would leave an edit behind that may be on the board. */
const mayBeSaved = (state: Turn) => state.phase === 'applying' || !!state.unsure;

/** Until it is known what became of the last save, nothing new begins: it could be added twice. */
const doubted = (state: Turn): Step => state.doubt!.unreached ? only({ ...state, say: say.unreached + ' 잠시 뒤 다시 말해 주세요.' }, [{ type: 'reload' }]) : tell(state, '앞의 저장을 확인하고 있습니다. 잠시 뒤 다시 말해 주세요.');

/** What a sentence may go back to. */
function past(state: Turn): Past {
  const draft = state.phase === 'idle' ? undefined : state.draft, prior = !draft ? undefined : draft.kind === 'after' ? draft.target : draft.kind === 'before' || draft.kind === 'insert' ? draft.line?.source : undefined;
  return { last: state.last, near: state.near, told: state.told, made: state.made, heard: state.heard, ...(prior && { prior }) };
}

function propose(state: Turn, given: Draft, board: BoardView): Step {
  if (state.doubt?.board === board.id) return doubted(state);
  const placed = place(along(given, board), board), { draft } = placed;
  if (placed.ask !== undefined) return ask(state, draft, 'line', placed, board, false);
  if (draft.kind === 'insert' && !draft.line) {
    const known = draft.from ?? draft.to, node = known && graphOf(board)?.nodes.get(known);
    const lines = node ? lineOptions(board, [...node.in, ...node.out].slice(0, 6)) : [];
    return ask(state, draft, lines.length ? 'line' : 'from', { ask: '어느 두 노드 사이인가요? ' + (lines.length ? '하나를 고르거나 다른 노드의 이름을 말해 주세요.' : '두 노드를 함께 동그라미로 묶거나 두 이름을 말해 주세요.'), options: lines }, board, false);
  }
  if (draft.kind === 'plan') { const wrong = checkSteps(draft.steps, board); if (wrong) return only(rest(state, { epoch: state.epoch + 1, say: wrong }), withdraw(state)); }
  const command = commandOf(draft);
  const open = draft.kind === 'insert' ? undefined : slots(draft).find(slot => slot !== 'near' && !read(draft, slot));
  if (!command && !open) return ask(state, draft, 'title', { ask: draft.kind === 'note' ? '메모에 무엇이라고 적을까요?' : draft.kind === 'rename' ? '무엇으로 바꿀까요? 새 이름을 말해 주세요.' : '새 노드의 이름을 무엇으로 할까요?', options: [] }, board, false);
  if (!command) return ask(state, draft, open!, { ask: '어느 노드인가요? 가리키거나 이름을 말해 주세요.', options: [] }, board, state.phase === 'retarget');
  if (command.type === 'connect' && command.source === command.target) {
    return ask(state, { kind: 'connect', from: command.source }, 'to', { ask: '시작과 끝이 같은 노드입니다. 어디로 이을까요?', options: [] }, board, state.phase === 'retarget');
  }
  const epoch = state.epoch + 1;
  return only(rest(state, { phase: 'proposing', epoch, board: board.id, draft, localWork: state.localWork, editFrom: state.editFrom, say: '미리보기를 만들고 있습니다.' }), [...withdraw(state), { type: 'propose', epoch, command }]);
}

/** A question about one target. halt: the work that was under way waits for the answer.
 * With the dialogue model the card that was shown keeps its proof with the server, so that what is said next can be about it. The button cannot save it. */
function ask(state: Turn, draft: Draft, slot: Slot | 'title' | 'line', found: { ask: string; options: Option[] }, board: BoardView, halt: boolean, more: Partial<Turn> = {}): Step {
  const { proposal, talk } = state, holds = halt && !!talk?.model && !!proposal && draft === state.draft && proposal.base_rev === board.rev;
  const latest = holds ? talk.events.findLast(event => event.kind !== 'said') : undefined;
  // The list it was chosen from still counts when nothing else has been said since.
  const choiceList = latest && (state.phase === 'retarget' || (latest.kind === 'proposed' && latest.proposal === proposal!.proposal_id)) ? state.choiceList : undefined;
  return only(rest(state, { phase: halt ? 'retarget' : 'asking', epoch: state.epoch + 1, board: board.id, draft, localWork: state.localWork, editFrom: state.editFrom, slot, say: found.ask, options: found.options, ...(holds && { proposal }), ...(choiceList && { choiceList }), ...more }), holds ? [] : withdraw(state));
}

function stop(state: Turn, text = say.stopped): Step {
  if (state.phase === 'idle' && !state.hearing) {
    if (!state.half && !state.point) return only(state);
    const next = { ...state, say: text };
    delete next.half;
    delete next.point;
    return only(next);
  }
  const epoch = state.epoch + 1, saving = mayBeSaved(state) && state.proposal;
  const next = rest(state, { epoch, say: saving ? say.checking : text, ...(saving && { doubt: { proposal: saving, board: state.board!, epoch, localWork: state.localWork, from: state.editFrom } }) });
  delete next.hearing;
  delete next.queue;
  delete next.mark;
  return only(next, [{ type: 'interrupt', epoch }]);
}

type Order = Extract<Intent, { kind: 'note' | 'step' | 'after' | 'before' | 'insert' | 'rename' | 'connect' }>;
type Open = NonNullable<Extract<Intent, { kind: 'ask' }>['open']>;
/** An order that waits. mark stands for the node it would make, which has no ID yet. */
interface Waiting { from?: string[]; mark: string; draft: Draft; localWork?: true }
/** The ID of a name that is offered. */
const NAME = 'name:';
const CARD = '$card';
const making = (draft?: Draft): draft is Extract<Draft, { title: string }> => draft?.kind === 'note' || draft?.kind === 'step' || draft?.kind === 'after' || draft?.kind === 'before' || draft?.kind === 'insert';
/** The node an order is about once it is done, or the mark of the one it would make. */
const outcome = ({ mark, draft }: Waiting) => making(draft) ? mark : read(draft, 'target') ?? read(draft, 'to');

/** How long a pause may be inside one sentence. */
const PAUSE = 8000;

/** The next thing that was said while a card was waiting. It becomes a card again: nothing of it is saved. made: the node of the card before. */
function advance(state: Turn, board: BoardView, made?: string): Step {
  const mark = state.mark ?? CARD, gone = new Set(made ? [] : [mark]), queue: Waiting[] = [];
  for (const item of state.queue ?? []) {
    // What hangs on a step that will not be there goes with it.
    if (slots(item.draft).some(slot => gone.has(read(item.draft, slot) ?? ''))) { gone.add(item.mark); continue; }
    queue.push({ ...item, draft: slots(item.draft).reduce((all, slot) => made && read(all, slot) === mark ? fill(all, slot, made) : all, item.draft) });
  }
  const [first, ...others] = queue, next = { ...state };
  delete next.queue;
  delete next.mark;
  if (!first) return only(next);
  const step = propose({ ...next, mark: first.mark, localWork: first.localWork, editFrom: first.from, ...(others.length && { queue: others }) }, first.draft, board);
  return only({ ...step.state, say: [state.say, step.state.phase === 'proposing' ? '이어서 다음 미리보기를 만들고 있습니다.' : step.state.say].join(' ') }, step.effects);
}

/** The name still holds words of a place that could not be read, and no line that is there explains them. */
const vague = (draft: Draft, said: Utterance, board: BoardView) => (draft.kind === 'after' || draft.kind === 'before' || draft.kind === 'insert') && unread(draft.title, board) && !inQuotes(draft.title, said.text) && along(draft, board) === draft;
/** An order said while a card waits. The card stays as it is, so the button can only mean what it showed. */
function later(state: Turn, intent: Order, said: Utterance, board: BoardView): Step {
  const queue = state.queue ?? [], refs = refsOf(intent);
  if (queue.length >= 5) return tell(state, '이어서 할 일이 이미 5개입니다. 먼저 지금 미리보기를 확정하거나 취소해 주세요.');
  const all: Waiting[] = [...(state.draft ? [{ mark: state.mark ?? CARD, draft: state.draft, localWork: state.localWork }] : []), ...queue].reverse();
  const { strong } = evidence(said, past(state)), lost = '이어서 할 일의 대상을 정하지 못했습니다. 지금 미리보기를 확정하거나 취소한 뒤 다시 말해 주세요.';
  const found = intent.kind === 'insert' ? [] : findAll(refs.map(([, ref]) => ref), said, board, past(state));
  let draft = blank(intent);
  if (intent.kind === 'insert') {
    const ends = targets(intent, said, board, state);
    if ('ask' in ends) return tell(state, lost);
    for (const [slot, item] of ends) if ('id' in item) draft = fill(draft, slot, item.id); else return tell(state, lost);
  } else for (const [i, [slot, ref]] of refs.entries()) {
    const item = found[i];
    // "그 다음에" goes on from the last thing said, its name from the step that is called that. Neither need be on the board yet.
    const back = ref.type === 'name' ? all.find(({ draft }) => making(draft) && plain(draft.title) === plain(ref.text))?.mark :
      !strong && (ref.type === 'context' || ref.type === 'made' || (ref.type === 'point' && /^(?:거기|그)/.test(ref.word))) && all.length ? outcome(all[0]) : undefined;
    if (back) draft = fill(draft, slot, back);
    else if ('id' in item) draft = fill(draft, slot, item.id);
    else return tell(state, lost);
  }
  if (!usesCommands(said.locale) && vague(draft, said, board)) return tell(state, UNPLACED);
  if ('title' in draft && twoWays(draft.title) && !inQuotes(draft.title, said.text)) return tell(state, '‘다시’가 이름에 들어가는지 정하지 못했습니다. 이름을 따옴표로 묶어 적거나 이름만 다시 말해 주세요. 지금 미리보기는 그대로입니다.');
  const waits = (state.waits ?? 0) + 1;
  // A reference to an unfinished local edit can bring its description along when that edit is saved.
  const dependsOnLocal = slots(draft).some(slot => all.some(item => item.localWork && read(draft, slot) === item.mark));
  const waiting: Waiting = { mark: '$' + waits, draft, ...(dependsOnLocal && { localWork: true }) };
  return only({ ...state, waits, behind: true, queue: [...queue, waiting], say: '이어서 할 일로 적어 두었습니다. 지금 미리보기를 확정하거나 취소하면 이어서 보여 드립니다.' });
}

/** A correction right after an order that waits is about that order. The card is left alone. */
function amend(state: Turn, intent: Intent, said: Utterance, board: BoardView): Step | undefined {
  const last = state.queue?.at(-1);
  if (!state.behind || !last) return;
  const others = state.queue!.slice(0, -1), back = (text: string, draft?: Draft): Step => {
    const next: Turn = { ...state, queue: draft ? [...others, { ...last, draft }] : others, say: text };
    if (!next.queue!.length) delete next.queue;
    if (!draft) delete next.behind;
    return only(next);
  };
  if (intent.kind === 'wait') return mayBeSaved(state) ? undefined : only({ ...state, paused: said.to, say: '방금 말한 일을 어떻게 바꿀까요? 새로 말하거나 “취소”라고 말해 주세요. 지금 미리보기는 그대로입니다.' });
  if (intent.kind === 'cancel' || intent.kind === 'undo') return back('이어서 할 일에서 방금 말한 것만 지웠습니다. 지금 미리보기는 그대로입니다.');
  if (intent.kind === 'way') { const draft = rewayed(last.draft, intent.way); return draft && back('이어서 할 일을 고쳤습니다. 지금 미리보기는 그대로입니다.', draft); }
  const naming = intent.kind === 'rename' && intent.target.type === 'context' && 'title' in last.draft;
  const there = moving(intent, last.draft);
  // "아니 C 추가해 줘": C instead of B. When its target is not known B stays.
  if (isOrder(intent) && intent.instead && !naming) {
    const { queue: _, ...without } = state, made = later({ ...without, ...(others.length && { queue: others }) }, intent, said, board);
    return (made.state.queue?.length ?? 0) > others.length ? only({ ...made.state, say: '이어서 할 일을 방금 말한 것으로 바꿨습니다. 지금 미리보기는 그대로입니다.' }) :
      tell(state, '새로 말한 일의 대상을 정하지 못했습니다. 이어서 할 일은 그대로입니다. 다시 말해 주세요.');
  }
  if (intent.kind !== 'correct' && !naming && !there) return;
  const alone: Turn = { phase: 'preview', epoch: 0, say: '', options: [], recordings: 0, board: board.id, draft: last.draft };
  const next = there ? start(alone, there, said, board) : intent.kind === 'correct' ? correct(alone, intent, said, board) : propose(alone, { ...last.draft, title: (intent as Order & { title: string }).title } as Draft, board);
  return next.state.phase === 'proposing' ? back('이어서 할 일을 고쳤습니다. 지금 미리보기는 그대로입니다.', next.state.draft) : tell(state, next.state.say);
}

/** The same step in another way: a line of its own, or in between. */
function rewayed(draft: Draft | undefined, way: 'branch' | 'between'): Draft | undefined {
  if (!draft || !making(draft) || !draft.title) return;
  if (way === 'between') { if (draft.kind !== 'after') return; const { branch: _, ...kept } = unplaced(draft) as Extract<Draft, { kind: 'after' }>; return kept; }
  const target = draft.kind === 'after' ? draft.target : draft.kind === 'before' || draft.kind === 'insert' ? draft.line?.source : undefined;
  return target ? { kind: 'after', title: draft.title, target, branch: true } : undefined;
}
/** "아니 포장 뒤에 넣어 줘" says no name, so it is another place for what is shown. */
const moving = (intent: Intent, draft?: Draft): Order | undefined => intent.kind === 'ask' && intent.bare && intent.open && (intent.open.kind === 'after' || intent.open.kind === 'before' || intent.open.kind === 'insert') && making(draft) && draft.title ? { ...intent.open, title: draft.title } as Order : undefined;

const refsOf = (intent: Order | Open): [Slot, Ref][] => intent.kind === 'insert' ? intent.between.pair ? [] : [['from', intent.between.from], ...(intent.between.to ? [['to', intent.between.to] as [Slot, Ref]] : [])] : intent.kind === 'connect' ? [['from', intent.from], ['to', intent.to]] : intent.kind === 'note' ? (intent.near ? [['near', intent.near]] : []) : intent.kind === 'step' ? [] : [['target', intent.target]];
const blank = (intent: Order | Open): Draft => intent.kind === 'connect' ? { kind: 'connect' } : { kind: intent.kind, title: 'title' in intent ? intent.title : '', ...('branch' in intent && intent.branch !== undefined && { branch: intent.branch }), ...(intent.kind === 'insert' && !intent.between.pair && intent.between.directed && { directed: true }) } as Draft;
function targets(intent: Order | Open, said: Utterance, board: BoardView, state: Turn): [Slot, Found][] | { ask: string; options: Option[] } {
  if (intent.kind !== 'insert') { const refs = refsOf(intent), found = findAll(refs.map(([, ref]) => ref), said, board, past(state)); return refs.map(([slot], i) => [slot, found[i]]); }
  if (!intent.between.pair) return endsOf(intent.between, said, board, past(state));
  const pair = pairOf(said, board, past(state));
  return 'ids' in pair ? [['from', { id: pair.ids[0] }], ['to', { id: pair.ids[1] }]] : pair;
}

function start(state: Turn, intent: Order | Open, said: Utterance, board: BoardView, localWork?: true): Step {
  const work = { ...state, localWork };
  const found = targets(intent, said, board, state);
  let draft = blank(intent);
  // Which two is not known. The lines to choose from may be.
  if ('ask' in found) return ask(work, draft, found.options.length ? 'line' : 'from', found, board, false);
  let open: [Slot, { ask: string; options: Option[] }] | undefined;
  for (const [slot, item] of found) {
    if ('id' in item) draft = fill(draft, slot, item.id);
    else open ??= [slot, item];
  }
  // "이거 뒤에 포장 이어 줘", and 포장 is there already.
  if ('join' in intent && intent.join) {
    const there = exactly(intent.title, board), from = read(draft, 'target');
    if (there.length === 1) return from && !open ? propose(work, { kind: 'connect', from, to: there[0] }, board) : ask(work, { kind: 'connect', to: there[0] }, 'from', open![1], board, false);
    if (there.length > 1 && from) return ask(work, { kind: 'connect', from }, 'to', { ask: '‘' + intent.title + '’ 노드가 ' + there.length + '개입니다. 어느 것으로 이을까요?', options: options(board, there) }, board, false);
  }
  // A place that could not be read is no part of the name, unless it is a line that is really there.
  if (!usesCommands(said.locale) && vague(draft, said, board)) return tell(state, UNPLACED);
  const ways = 'title' in draft && !inQuotes(draft.title, said.text) ? twoWays(draft.title) : undefined;
  if (ways) return ask(work, { ...draft, title: '' } as Draft, 'title', { ask: '새 이름이 어느 것인가요?', options: ways.map(title => ({ id: NAME + title, title })) }, board, false);
  if (!open) return propose(work, draft, board);
  const [slot, question] = open;
  if (usesCommands(said.locale) && draft.kind === 'connect' && intent.kind === 'connect' && intent.from.type === 'point' && intent.to.type === 'point') {
    return ask(work, draft, slot, { ...question, ask: '어느 노드에서 어느 노드로 연결할까요? 방향을 말하거나 두 노드를 다시 가리켜 주세요.' }, board, false);
  }
  if ('loose' in intent) return tell(state, cite(intent.title, '을', '를') + ' 메모로 남길지, 어느 노드 뒤에 붙일지 알려 주세요.');
  return ask(work, draft, slot, draft.kind === 'connect' ? { ...question, ask: (slot === 'from' ? '시작: ' : '끝: ') + question.ask } : question, board, false);
}

const slotOf = (state: Turn): Slot | undefined => state.slot === 'title' || state.slot === 'line' ? undefined : state.slot;
/** Puts a new target in place of an old one and shows the result again. */
function retarget(state: Turn, id: string, board: BoardView, slot?: Slot): Step {
  const draft = state.draft!;
  const open = slots(draft);
  const end = slot ?? slotOf(state) ?? (open.length === 1 ? open[0] : undefined);
  if (!end || !open.includes(end)) {
    return ask(state, draft, 'to', draft.kind === 'insert' ? { ask: '어느 쪽 노드를 바꿀까요?', options: [{ id: 'from', title: '앞 노드' }, { id: 'to', title: '뒤 노드' }] } : { ask: '선의 어느 쪽을 바꿀까요?', options: [{ id: 'from', title: '시작' }, { id: 'to', title: '끝' }] }, board, true, { slot: undefined, picked: id });
  }
  return propose(state, fill(draft, end, id), board);
}

function correct(state: Turn, intent: { to?: Ref; not?: Ref; slot?: 'from' | 'to' }, said: Utterance, board: BoardView): Step {
  const draft = state.draft;
  if (!draft || !slots(draft).length) {
    // Several steps, or an undo: no target to change, but the button must not save what was just turned down.
    if (draft && !state.behind && (state.phase === 'preview' || state.phase === 'proposing')) return wait(state, true, said, board);
    return tell(state, state.phase === 'idle' ? '지금 고칠 미리보기가 없습니다. 이미 저장한 것은 “방금 것 되돌려 줘”라고 말해 주세요.' : '이 일은 대상을 바꿀 수 없습니다. 그만두려면 취소를 눌러 주세요.');
  }
  const halt = state.phase !== 'asking';
  const old = slots(draft).flatMap(slot => read(draft, slot) ?? []);
  // "예약금 확인 말고 계약금 확인으로": the name, when that is what was shown, or when no node is called that.
  if ('title' in draft && draft.title && intent.to?.type === 'name' && !intent.slot) {
    const about = intent.not?.type === 'name' ? plain(intent.not.text) === plain(draft.title) : !intent.not && !('id' in byName(intent.to.text, board, []));
    if (about) return propose(state, { ...draft, title: intent.to.text }, board);
  }
  let slot: Slot | undefined = draft.kind === 'connect' || draft.kind === 'insert' ? intent.slot : undefined;
  if (intent.not?.type === 'name') {
    const named = byName(intent.not.text, board, old);
    const at = 'id' in named ? slots(draft).find(item => read(draft, item) === named.id) : undefined;
    if (!at && state.phase !== 'asking') return ask(state, draft, slots(draft)[0], { ask: cite(intent.not.text, '은', '는') + ' 지금 대상이 아닙니다. 새 대상을 가리켜 주세요.', options: [] }, board, true, { rejected: true, ...(slots(draft).length > 1 && { slot: undefined }) });
    slot ??= at;
  }
  slot ??= slotOf(state);
  if (!intent.to) return ask(state, draft, slot ?? slots(draft)[0], { ask: '어디로 바꿀까요? 새 대상을 가리켜 주세요.', options: [] }, board, halt, { rejected: true, ...(!slot && slots(draft).length > 1 && { slot: undefined }) });
  const held = state.phase === 'retarget' ? state.options.map(option => option.id).filter(id => board.nodes.some(node => node.id === id)) : [];
  const [found] = findAll([intent.to], said, board, { near: state.near, made: state.made, heard: state.heard }, slot ? [read(draft, slot) ?? ''] : old, held);
  if (!('id' in found)) return ask(state, draft, slot ?? slots(draft)[0], found, board, halt, { rejected: true, ...(!slot && slots(draft).length > 1 && { slot: undefined }) });
  return retarget(state, found.id, board, slot);
}

const isOrder = (intent: Intent): intent is Order & { instead?: true } => ['note', 'step', 'after', 'before', 'insert', 'rename', 'connect'].includes(intent.kind);
const progress = (state: Turn) => ({ ...past(state), done: state.done ?? [], card: state.phase === 'preview' ? state.proposal?.summary : undefined, waiting: state.queue?.length ?? 0 });

const HALVES = new RegExp('(?<=\\s)(?:아니(?:야|다|요)?|잠깐만?요?|' + ANNOUNCED + ')(?=[\\s.,]|$)', 'g');
/** "… 바꿔 줘 아니 여기 거기 말고" in one breath: the order, and what takes it back. Each keeps the places that were pointed at while it was said. */
function takenBack(said: Utterance): [Utterance, Utterance] | undefined {
  if (usesCommands(said.locale)) return;
  for (const { index } of said.text.matchAll(HALVES)) {
    const text = said.text.slice(0, index).trim(), first = parseIntent(text);
    if (!isOrder(first) || 'loose' in first) continue;
    const count = (part: string) => part.trim().split(/\s+/).length;
    // Only a time that is known tells the places of the two halves apart.
    const cut = said.words?.length === count(said.text) && !said.words[count(text)].about ? count(text) : undefined;
    const at = cut === undefined ? undefined : said.words![cut].from;
    const part = (text: string, from: number, to: number, words: Utterance['words']): Utterance => ({ ...said, text, from, to, words, ...(at !== undefined && { pointing: said.pointing.filter(item => overlap(item, from - (from === said.from ? BEFORE : 0), to)) }) });
    return [part(text, said.from, at ?? said.to, cut === undefined ? undefined : said.words!.slice(0, cut)), part(said.text.slice(index), at ?? said.from, said.to, cut === undefined ? undefined : said.words!.slice(cut))];
  }
}

/** The second half as it may be heard after the first. Without a time, one of several places cannot be told to be the new one, so only the old one is turned down. */
function afterOrder(first: Turn, said: Utterance): Utterance {
  const intent = parseIntent(said.text, said.locale);
  if (said.words || intent.kind !== 'correct' || intent.to?.type !== 'point') return said;
  const draft = first.behind ? first.queue?.at(-1)?.draft : first.draft, old = draft ? slots(draft).map(slot => read(draft, slot)) : [];
  const strong = said.pointing.filter(item => item.kind !== 'hover'), places = new Set((strong.length ? strong : said.pointing).filter(item => !item.nodes.every(id => old.includes(id))).map(item => item.nodes.join()));
  return places.size === 1 ? said : { ...said, text: '거기 말고' };
}

/** Recognition writes "이어져" for "이어 줘". It is an order only when each name is on the board once and no line joins the two yet. It is still only a preview. */
function clear(said: Utterance, board: BoardView): Utterance {
  const heard = parseIntent(said.text, said.locale);
  if (heard.kind !== 'ask' || !heard.joined || !board.edges?.every(edge => edge.source && edge.target)) return said;
  const text = said.text.replace(/이어\s*져(?=[^가-힣]*$)/, '이어줘'), order = parseIntent(text);
  if (order.kind !== 'connect' || order.from.type !== 'name' || order.to.type !== 'name') return said;
  const [from, to] = [order.from.text, order.to.text].map(name => board.nodes.filter(node => plain(node.title) === plain(name)));
  if (from.length !== 1 || to.length !== 1 || from[0].id === to[0].id) return said;
  const ends = [from[0].id, to[0].id];
  return board.edges.some(edge => ends.includes(edge.source!) && ends.includes(edge.target!)) ? said : { ...said, text };
}

/** After "아니" and a pause the next words are read as if it stood right before them, unless they are clear by themselves. */
function resumed(state: Turn, said: Utterance): Utterance {
  if (usesCommands(said.locale) || state.paused === undefined || said.from - state.paused > PAUSE) return said;
  const alone = parseIntent(said.text, said.locale);
  return isOrder(alone) || ['pick', 'ask'].includes(alone.kind) || (alone.kind === 'talk' && alone.why === 'unknown') ? { ...said, text: '아니 ' + said.text, ...(said.words && { words: [{ text: '아니', from: said.from, to: said.from }, ...said.words] }) } : said;
}

function hear(state: Turn, spoken: Utterance, board: BoardView): Step {
  const now = clear(spoken, board);
  if (state.paused === undefined) return hearWhole(state, now, board);
  const fresh = { ...state }, said = resumed(state, now);
  delete fresh.paused;
  const next = hearWhole(fresh, said, board);
  // Talk in between, like a question, does not use the hesitation up.
  return next.state.paused === undefined && next.state.epoch === state.epoch && next.state.queue === state.queue ? only({ ...next.state, paused: state.paused }, next.effects) : next;
}

function hearWhole(state: Turn, said: Utterance, board: BoardView): Step {
  const parts = takenBack(said);
  if (parts) {
    const first = hearOne(state, parts[0], board);
    // Refused, so there is nothing to take back, and the rest must not change what was there before.
    if (first.state.epoch === state.epoch && first.state.queue === state.queue) return first;
    // Without times nothing tells the places of the two halves apart, so the question stands.
    if (first.state.phase === 'asking' && !parts[1].words && parseIntent(parts[1].text).kind === 'correct') return first;
    const then = hear(first.state, afterOrder(first.state, parts[1]), board);
    return only(then.state, [...first.effects.filter(effect => effect.type !== 'propose' || then.state.epoch === first.state.epoch), ...then.effects]);
  }
  return hearOne(state, said, board);
}

/** Whether the words are against what is shown: they begin by turning it down, or name something of it only to have it replaced. */
const against = (state: Turn, said: Utterance, board: BoardView) => usesCommands(said.locale) ? objects(said.text, said.locale) : takesBack(said.text) || !!state.draft && !!swapped([...titlesOf(state.draft), ...options(board, aimed(state.draft)).map(({ title }) => title)], said.text);
const titlesOf = (draft: Draft): string[] => draft.kind === 'plan' ? draft.steps.flatMap(edit => 'title' in edit ? [edit.title] : []) : 'title' in draft ? [draft.title] : [];
/** Which of these names the words want to have replaced: "포장 말고 배송". */
function swapped(names: string[], text: string): string | undefined {
  return names.find(name => name.trim() && !inQuotes(name, text) && new RegExp('(?:^|\\s)' + name.trim().split(/\s+/).map(word => word.replace(/[^0-9A-Za-z가-힣]/g, '\\$&')).join('\\s*') + '(?:은|는|을|를|이|가)?\\s*(?:말고|아니고|아니라)(?=[\\s,.]|$)').test(text));
}
/** Without the words that turn something down, before an order. The others keep their times. */
function unsaid(said: Utterance): Utterance {
  const gone = refusalLength(said.text), text = said.text.trim().split(/\s+/).slice(gone).join(' ');
  return { ...said, text, ...(said.words && { words: said.words.slice(gone) }) };
}
/** What several things come to. "아니" against a card only says that they take its place. */
const several = (state: Turn, said: Utterance, board: BoardView) => compound(!usesCommands(said.locale) && halted(state) && takesBack(said.text) ? unsaid(said) : said, board, past(state));
/** Several things at once become one card, or a question. Next to a card that waits they would have to be worked out anew, so that one comes first. */
function together(state: Turn, said: Utterance, board: BoardView): Step | undefined {
  if (said.board !== board.id) return;
  const instead = halted(state) && against(state, said, board), found = several(state, said, board);
  if (!found) return;
  if ('fail' in found) {
    if (!instead || state.phase === 'retarget' || state.behind || mayBeSaved(state)) return tell(state, found.fail);
    const held = wait(state, true, said, board);
    return only({ ...held.state, say: found.fail + ' 앞의 미리보기는 멈춰 두었습니다.' }, held.effects);
  }
  // Said against the card, or after it was turned down, it takes its place.
  if (mayBeSaved(state) || (halted(state) && (state.behind || !(instead || state.phase === 'retarget')))) return tell(state, '여러 가지를 한 번에 말씀하셨습니다. 먼저 지금 미리보기를 확정하거나 취소한 뒤 다시 말해 주세요.');
  const work = { ...state, localWork: undefined };
  return 'ask' in found ? ask(work, found.draft, 'line', found, board, false) : propose(work, found.draft, board);
}
/** What was chosen goes to where the question came up, and all of them are worked out again. */
function goOn(state: Turn, draft: Extract<Draft, { kind: 'many' }>, id: string, board: BoardView): Step {
  const found = compound(draft.said, board, draft.past, [...draft.picks, id]);
  if (!found || 'fail' in found) return only({ ...rest(state, { epoch: state.epoch + 1, say: found?.fail ?? say.moved }) });
  return 'ask' in found ? ask(state, found.draft, 'line', found, board, false) : propose(state, found.draft, board);
}

/** "결제 확인에서 주소 확인 넣어 줘": no place was read, and a node that is there is named as one. Another node that is pointed at must not take its part. */
const elsewhere = (intent: Intent, said: Utterance, board: BoardView) => 'loose' in intent && 'title' in intent && !inQuotes(intent.title, said.text) &&
  board.nodes.some(({ title }) => { const at = plain(title).length > 1 ? intent.title.indexOf(title) : -1; return at >= 0 && /^\s*(?:에서|에다가?|에|쪽\S*|옆\S*|까지|으로|로)\s+\S/.test(intent.title.slice(at + title.length)); });

/** A whole sentence that asks for something, so nothing more of it is to come. */
const requests = (text: string) => /(?:줘요?|주세요|주어요?)[\s.!]*$/.test(text);

/** The one place that sees to it: a card that was turned down cannot be saved any more, whatever else was made of the words. */
function hearOne(state: Turn, said: Utterance, board: BoardView): Step {
  const step = hearWords(state, said, board), shown = (state.phase === 'preview' || state.phase === 'proposing') && !state.behind && !mayBeSaved(state);
  if (!shown || said.board !== board.id || step.state.epoch !== state.epoch) return step;
  const intent = parseIntent(said.text, said.locale), asks = intent.kind === 'talk' && (intent.why === 'question' || intent.why === 'conditional' || !!intent.keeps);
  if (asks || intent.kind === 'affirm' || !(against(state, said, board) || (intent.kind === 'talk' && rejects(said.text)))) return step;
  const held = wait(state, true, said, board);
  return only({ ...held.state, say: intent.kind === 'refuse' ? intent.say + ' 앞의 미리보기는 멈춰 두었습니다.' : say.again }, held.effects);
}
function hearWords(state: Turn, said: Utterance, board: BoardView): Step {
  const first = parseIntent(said.text, said.locale), bare = !usesCommands(said.locale) && first.kind === 'note' && !inQuotes(first.title, said.text) ? onlyPlace(first.title, board) : undefined;
  const parsed: Intent = bare ? { kind: 'ask', say: '메모에 무엇이라고 적을까요?', open: { kind: 'note', ...bare } } : first, heard: Intent = isOrder(parsed) && halted(state) && !parsed.instead && against(state, said, board) ? { ...parsed, instead: true } : parsed, intent: Intent = elsewhere(heard, said, board) || ('loose' in heard && 'title' in heard && unnamed(heard.title, said.text, board)) ? { kind: 'ask', say: UNPLACED } : beyondName(heard, said, board) ? { kind: 'ask', say: NAME_ONLY } : heard;
  if (intent.kind === 'stop') return state.phase === 'idle' ? tell(state, say.stopped) : stop(state);
  const told = asked(state, intent, said, board);
  if (told) return only(answered(state, told));
  const all = together(state, said, board);
  if (all) return all;
  const amended = amend(state, intent, said, board);
  if (amended) return amended;
  if (mayBeSaved(state)) {
    if (['cancel', 'correct', 'undo', 'wait'].includes(intent.kind) || (intent.kind === 'talk' && intent.why === 'unknown' && rejects(said.text)) || (intent.kind === 'talk' && intent.why === 'negated' && !intent.keeps)) return stop(state);
    if (!state.unsure && isOrder(intent)) return later(state, intent, said, board);
    return tell(state, state.unsure ? say.unsure : '저장하고 있습니다. 끝난 뒤 다시 말해 주세요.');
  }
  if (state.doubt?.board === board.id && (isOrder(intent) || ['undo', 'redo'].includes(intent.kind) || (intent.kind === 'ask' && intent.open))) return doubted(state);
  const busy = state.phase !== 'idle';
  if (said.board !== board.id || said.pointing.some(item => item.board !== board.id && overlap(item, said.from - BEFORE, said.to))) return tell(state, say.moved);
  if (state.slot === 'title' && state.options.length) { const way = chosenBy(state, intent, said, board); if (way) return way; }
  // Only the name was missing.
  if (state.phase === 'asking' && state.slot === 'title' && state.draft && 'title' in state.draft) {
    const title = intent.kind === 'rename' && intent.target.type === 'context' ? intent.title : (intent.kind === 'talk' && intent.why === 'unknown') || (intent.kind === 'correct' && intent.to?.type === 'name') || (intent.kind === 'refuse' && intent.what !== 'delete' && !/(?:줘|주세요|해|려)요?[\s.!]*$/.test(said.text)) ? titleIn(said.text) : undefined;
    if (making(state.draft) && intent.kind !== 'rename' && !/\?\s*$/.test(said.text) && (nameless(said.text.replace(/[\s.,!…~]+$/, '')) || (title && nameless(title) && !inQuotes(title, said.text)))) return tell(state, '무엇인지 알 수 있는 이름을 말해 주세요. 예: “포장”');
    if (/^(?:이름은?\s*)?(?:나중에|아직|글쎄|(?:잘\s*)?모르겠|생각\s*(?:중|해)|미정)/.test(said.text.trim())) return tell(state, '이름이 정해지면 말해 주세요. 그만두려면 “취소”라고 말해 주세요.');
    if (title) return propose(state, { ...state.draft, title }, board);
  }
  const chosen = chosenBy(state, intent, said, board);
  if (chosen) return chosen;
  switch (intent.kind) {
    case 'way': {
      const draft = halted(state) || state.phase === 'asking' ? rewayed(state.draft, intent.way) : undefined;
      if (draft) return propose(state, draft, board);
      if (halted(state) && takesBack(said.text)) return unclear(state, said, board);
      if (intent.way === 'between' && !halted(state)) return start(state, { kind: 'insert', between: { pair: true } }, said, board);
      return tell(state, intent.way === 'branch' ? '새 갈래로 바꿀 미리보기가 없습니다. 예: “포장 뒤에 별도 갈래로 환불 안내 추가해 줘”' : '사이에 넣을 노드가 없습니다. 예: “접수와 포장 사이에 확인 넣어 줘”');
    }
    case 'cancel': return busy ? cancel(state, board) : tell(state, '취소할 일이 없습니다. 저장한 것은 “방금 것 되돌려 줘”라고 말해 주세요.');
    case 'wait': return wait(state, !!intent.no, said, board);
    case 'affirm': {
      // A yes may settle which node was meant. It never saves.
      if ((state.phase === 'asking' || state.phase === 'retarget') && state.options.length === 1) return choose(state, state.options[0].id, board);
      return tell(state, state.phase === 'preview' ? say.press : busy ? state.say : '확정할 미리보기가 없습니다. 할 일을 말해 주세요.');
    }
    case 'talk': {
      if (intent.why === 'negated' && busy && !intent.keeps) return cancel(state, board);
      if (intent.why === 'unknown' && (state.phase === 'asking' || state.phase === 'retarget')) {
        const named = byName(said.text.trim(), board, [], said.locale);
        if ('id' in named) return answer(state, named.id, board);
      }
      if (intent.why === 'question' || intent.why === 'conditional') {
        const found = usesCommands(said.locale) ? undefined : answerBoard(said, board, progress(state));
        const local = found ? answered(state, found) : { ...state, say: intent.say };
        // Direct graph questions have already returned. A fallback may add facts but cannot offer an opinion.
        return only(state.talk ? local : { ...local, contextHint: true });
      }
      // Talk that is not for the board leaves a card and its words alone.
      if (intent.why !== 'unknown') return tell(state, intent.say);
      // It takes something back, and what is not clear. The button must not save what may just have been refused.
      if (halted(state) && takesBack(said.text)) return unclear(state, said, board);
      if (busy) return only(state);
      const { ids } = mentioned(said, board, past(state));
      if (requests(said.text)) return only({ ...state, ...(ids.length && { point: ids }), say: '그 일은 말로 하지 못해 보드를 그대로 두었습니다. 할 수 있는 일은 추가, 사이에 넣기, 이름 바꾸기, 연결, 되돌리기입니다.' });
      return ids.length ? only({ ...state, told: undefined, point: ids, say: '‘' + said.text.trim() + '’까지 들었습니다. 이어서 말해 주세요.' }) : tell(state, intent.say);
    }
    case 'refuse': return tell(state, intent.say);
    case 'ask': {
      const there = moving(intent, state.phase === 'idle' ? undefined : state.draft);
      if (there) return start(state, there, said, board, state.localWork);
      return halted(state) && takesBack(said.text) ? unclear(state, said, board) : intent.open && !halted(state) && !(intent.loose && !('id' in findAll([intent.open.kind === 'after' ? intent.open.target : { type: 'context' }], said, board, past(state))[0])) ? start(state, intent.open, said, board) : tell(state, intent.say);
    }
    case 'undo': return halted(state) ? cancel(state, board) : propose({ ...state, localWork: reversalIsLocal(state, board, false) }, { kind: 'undo' }, board);
    case 'redo': return halted(state) ? tell(state, '먼저 지금 미리보기를 확정하거나 취소해 주세요.') : propose({ ...state, localWork: reversalIsLocal(state, board, true) }, { kind: 'redo' }, board);
    case 'correct': return correct(state, intent, said, board);
    case 'pick': {
      if (!busy) {
        const [found] = findAll([intent.target], said, board, past(state));
        if (!('id' in found)) return tell(state, found.ask);
        const [{ title }] = options(board, [found.id]);
        return only({ ...state, last: found.id, told: undefined, point: [found.id], say: ui('‘{0}’입니다. 무엇을 할까요?', title) });
      }
      return correct(state, { to: intent.target }, said, board);
    }
    default: {
      const card = state.draft;
      if (halted(state) && card && intent.instead && 'title' in intent) {
        // "포장 말고 배송 추가해 줘" and "아니 이름은 배송으로 해 줘" say no place: only the name is another one. "이름을 배송으로 바꿔 줘" may mean a node as well, so that is asked.
        const old = 'loose' in intent ? swapped(titlesOf(card), said.text) : undefined, name = intent.title;
        if (old && card.kind === 'plan') return propose(state, { ...card, steps: card.steps.map(edit => 'title' in edit && edit.title === old ? { ...edit, title: name } : edit) }, board);
        if ('title' in card && (old || (intent.kind === 'rename' && intent.target.type === 'context' && !/바꿔|바꾸|변경|고쳐/.test(said.text)))) return propose(state, { ...card, title: name }, board);
      }
      if (!halted(state) || !card || intent.instead) return start(state, intent, said, board);
      // "이름은 계약금 확인으로 해 줘" and "그거 이름만 …" speak of the card.
      if (intent.kind === 'rename' && 'title' in card) {
        const back = intent.target.type === 'context' || (making(card) && !state.queue && intent.target.type === 'point' && /^(?:거기|그)/.test(intent.target.word) && !evidence(said, past(state)).strong);
        const [found] = back ? [] : findAll([intent.target], said, board, past(state));
        if (!found || (card.kind === 'rename' && 'id' in found && found.id === card.target)) return propose(state, { ...card, title: intent.title }, board);
      }
      return state.phase === 'retarget' ? start(state, intent, said, board) : later(state, intent, said, board);
    }
  }
}

/** A short question about the lines is answered here at once, whatever else is going on. */
const asked = (state: Turn, intent: Intent, said: Utterance, board: BoardView): Answer | undefined => said.board === board.id && !usesCommands(said.locale) && (intent.kind === 'talk' || intent.kind === 'pick') ? relation(said, board, progress(state)) : undefined;
/** Tells an answer. What it was about is what "그거" and "그 사이" mean next, unless a card is what the talk is about. */
function answered(state: Turn, { say, nodes, about = nodes, told }: Answer): Turn {
  const next = voiced(state, say, nodes);
  if (state.phase !== 'idle') return next;
  delete next.last;
  delete next.near;
  return { ...next, ...(told && told.length > 1 && { told }), ...(about.length === 1 ? { last: about[0] } : about.length ? { near: about } : state.last && { last: state.last }) };
}

const NTH = /^(?:아니\s*)?(?:(첫|두|세|네|다섯|여섯)\s*번\s*째|([1-6])\s*번(?:\s*째)?)(?:\s*(?:거|것|걸|선|노드|갈래|쪽))?(?:으로|로|에|이요|요|이야|야|이에요|예요)?(?:\s*(?:해|넣어|할게|하자)\s*(?:줘|주세요)?)?[\s.!]*$/;
/** "긴급 선에 검품": the line was named right away, so its name is no part of the title. Only a line that is really there and has that name counts. */
function along(draft: Draft, board: BoardView): Draft {
  if ((draft.kind !== 'after' && draft.kind !== 'before' && draft.kind !== 'insert') || draft.line) return draft;
  const [, name, title] = draft.title.match(/^(.+?)\s*(?:쪽|선|길)에(?:다가?)?\s+(\S.*)$/) ?? [], graph = graphOf(board);
  if (!name || !graph) return draft;
  const at = (id?: string) => id ? graph.nodes.get(id) : undefined, { from, to } = draft.kind === 'insert' ? draft : {};
  const lines = draft.kind === 'after' ? at(draft.target)?.out : draft.kind === 'before' ? at(draft.target)?.in : [...at(from)?.out.filter(line => line.target === to) ?? [], ...at(to)?.out.filter(line => line.target === from) ?? []];
  const named = namedLines(name + ' 선', lineOptions(board, lines ?? []), board), line = named.length === 1 ? graph.edges.get(named[0]) : undefined;
  return named.length ? { ...draft, title, ...(line && { line: { edge: line.id, source: line.source, target: line.target } }) } : draft;
}
/** The lines whose own name is the whole answer: "긴급", "긴급 쪽으로", "접수에서 배송 가는 긴급 선에 넣어 줘". A bare "예" may only be a yes. */
function namedLines(text: string, offered: Option[], board: BoardView): string[] {
  const graph = graphOf(board), words = (given: string) => given.trim().split(/\s+/).map(word => word.replace(/[^0-9A-Za-z가-힣]/g, '\\$&')).join('\\s*');
  return offered.filter(({ id }) => {
    const line = graph?.edges.get(id), label = line?.label?.trim();
    if (!line || !label) return false;
    const ends = [line.source, line.target].flatMap(end => { const title = graph!.nodes.get(end)?.title.trim(); return title ? [words(title)] : []; });
    const before = ends.length ? '(?:(?:' + ends.join('|') + ')(?:에서|으로|로|이랑|랑|하고|와|과|의)?\\s*(?:가는\\s*)?)*' : '', what = '\\s*(?:(?:이?라고\\s*)?(?:적힌|쓰인|써진|써\\s*있는|적혀\\s*있는|표시된|된)\\s*)?(?:쪽|선|길|거|것|걸|연결)', yes = /^(?:예|네|응|아니오|아니요|아니)$/.test(label);
    return new RegExp('^(?:(?:아니|음|그럼|그)\\s+)?' + before + words(label) + (yes ? what : '(?:' + what + ')?') + '(?:에다가?|에|으로|로|이요|요|이야|야|이에요|예요)?(?:\\s*(?:넣어|끼워(?:\\s*넣어)?|추가해|해|할게|하자)\\s*(?:줘|주세요|주어)?)?[\\s.!]*$').test(text.trim());
  }).map(({ id }) => id);
}
/** Words that choose one of what was offered: "두 번째", "포장 쪽", "새 갈래로", and the name of a line. */
function chosenBy(state: Turn, intent: Intent, given: Utterance, board: BoardView): Step | undefined {
  const { draft } = state;
  let said = given, offered = state.options;
  if ((state.phase !== 'asking' && state.phase !== 'retarget') || !draft) return;
  const nth = said.text.trim().match(NTH), one = nth && offered[nth[1] ? ['첫', '두', '세', '네', '다섯', '여섯'].indexOf(nth[1]) : Number(nth[2]) - 1];
  if (one) return choose(state, one.id, board);
  const open = state.slot === 'line' || (draft.kind === 'insert' && !draft.line && state.slot !== 'title');
  // "긴급 말고": what is turned down is no longer offered, and only what comes after it can choose.
  const turned = open && offered.length > 1 && !pointingWords(said.text, said.locale).length ? said.text.match(/^(.*\S)\s*말고(?:요)?(?=[\s.,!]|$)[\s.,!]*(.*)$/) : null;
  if (turned) {
    const graph = graphOf(board), { ids } = mentioned({ ...said, text: turned[1], pointing: [] }, board), named = namedLines(turned[1], offered, board);
    const hangs = (id: string, node: string) => { const line = graph?.edges.get(id); return line?.source === node || line?.target === node; };
    const out = named.length ? named : /갈래|별도|따로/.test(turned[1]) ? [BRANCH] : ids.length === 1 ? offered.filter(({ id }) => hangs(id, ids[0])).map(({ id }) => id) : [], left = offered.filter(({ id }) => !out.includes(id));
    if (left.length && left.length < offered.length) {
      if (!turned[2]) return only({ ...state, options: left, say: '그것은 뺐습니다. 어디에 넣을까요? 남은 것에서 골라 주세요.' });
      said = { ...said, text: turned[2] };
      offered = left;
    }
  }
  const named = open ? namedLines(said.text, offered, board) : [];
  if (named.length === 1) return choose(state, named[0], board);
  if (!open || !['way', 'pick', 'correct', 'talk'].includes(intent.kind) || (intent.kind === 'talk' && intent.why !== 'unknown')) return;
  if (offered.some(({ id }) => id === BRANCH) && (intent.kind === 'way' ? intent.way === 'branch' : /갈래|별도|따로/.test(said.text))) return choose(state, BRANCH, board);
  const { ids } = mentioned(said, board, past(state));
  if (draft.kind === 'insert' && ids.length === 2) return propose(state, { kind: 'insert', title: draft.title, from: ids[0], to: ids[1] }, board);
  if (ids.length !== 1) return;
  const graph = graphOf(board), lines = offered.filter(({ id }) => { const line = graph?.edges.get(id); return line && (line.source === ids[0] || line.target === ids[0]); });
  // The node they all hang on tells nothing.
  if (lines.length === 1) return choose(state, lines[0].id, board);
  if (draft.kind === 'insert' && !!draft.from !== !!draft.to) return propose(state, fill(draft, draft.from ? 'to' : 'from', ids[0]), board);
}
function chooseLine(state: Turn, id: string, board: BoardView): Step {
  const { draft } = state;
  if (!draft || !making(draft)) return only(state);
  const target = draft.kind === 'after' ? draft.target : undefined, line = graphOf(board)?.edges.get(id);
  if (id === BRANCH) return target ? propose(state, { kind: 'after', title: draft.title, target, branch: true }, board) : only(state);
  if (!line) return tell(state, '그 선이 지금 보드에 없습니다. 다시 말해 주세요.');
  const chosen = { edge: line.id, source: line.source, target: line.target };
  return propose(state, draft.kind === 'insert' || !('target' in draft) || ![line.source, line.target].includes(draft.target ?? '') ? { kind: 'insert', title: draft.title, from: line.source, to: line.target, line: chosen } : { ...unplaced(draft), line: chosen } as Draft, board);
}

/** "잠깐" or "아니" alone. The card is kept and waits for what comes next, so it is not thrown away for a breath. */
function wait(state: Turn, no: boolean, said: Utterance, board: BoardView): Step {
  const draft = state.draft, more = '새 대상을 가리키거나 말해 주세요. 그만두려면 “취소”라고 말해 주세요.';
  if (state.phase === 'idle' || !draft) return tell(state, '기다리고 있습니다. 할 일을 말해 주세요.');
  if (state.phase === 'asking' || state.phase === 'retarget') {
    // The one node that was offered is turned down. A choice of several still stands.
    return only({ ...state, paused: said.to, ...(no && state.options.length === 1 && { options: [], say: more }) });
  }
  // Without a target there is nothing to aim anew, so the card stays as it is.
  // Turned down, it is held all the same: the button must not save what was just refused.
  if (!no && !slots(draft).some(slot => read(draft, slot))) return only({ ...state, paused: said.to, say: '기다리고 있습니다. 바꿀 내용을 말해 주세요. 이대로 저장하려면 확정 단추를 눌러 주세요.' });
  const open = slots(draft);
  return ask(state, draft, open[0] ?? 'near', { ask: '멈췄습니다. ' + (open.some(slot => read(draft, slot)) ? more : '바꿀 내용을 말해 주세요. 그만두려면 “취소”라고 말해 주세요.'), options: [] }, board, true, { slot: open.length === 1 ? open[0] : undefined, rejected: true, paused: said.to });
}

/** A correction that is not understood: the card is held and it is asked again. What waits behind the card is what it was about, so then the card stays. */
const unclear = (state: Turn, said: Utterance, board: BoardView): Step => { if (state.behind) return tell(state, '이어서 할 일을 어떻게 바꿀지 알아듣지 못했습니다. 새 이름만 다시 말해 주세요. 지금 미리보기는 그대로입니다.'); const held = wait(state, true, said, board); return only({ ...held.state, say: say.again }, held.effects); };

function cancel(state: Turn, board: BoardView): Step {
  if (mayBeSaved(state)) return stop(state);
  const next = advance(rest(state, { epoch: state.epoch + 1, say: '취소했습니다. 보드는 그대로입니다.' }), board);
  return only(next.state, [...withdraw(state), ...next.effects]);
}

function answer(state: Turn, id: string, board: BoardView): Step {
  if (state.phase === 'asking') {
    // While a name is asked for, a node is what the name is for.
    const slot = state.slot === 'title' ? (['target'] as const).find(slot => slots(state.draft!).includes(slot)) : slotOf(state);
    return slot ? propose(state, fill(state.draft!, slot, id), board) : only(state);
  }
  return retarget(state, id, board);
}

function choose(state: Turn, id: string, board: BoardView): Step {
  if ((state.phase !== 'asking' && state.phase !== 'retarget') || !state.options.some(option => option.id === id)) return only(state);
  if (state.draft?.kind === 'many') return goOn(state, state.draft, id, board);
  if (state.slot === 'title' && id.startsWith(NAME) && state.draft) return propose(state, { ...state.draft, title: id.slice(NAME.length) } as Draft, board);
  if (state.slot === 'line') return chooseLine(state, id, board);
  if (state.picked && (id === 'from' || id === 'to')) return retarget(state, state.picked, board, id);
  if (!board.nodes.some(node => node.id === id)) return tell(state, '그 노드가 보드에 없습니다. 다시 골라 주세요.');
  return answer(state, id, board);
}

function halt(state: Turn, board: BoardView, found: string[]): Step {
  if (mayBeSaved(state)) return found.length ? only(state) : stop(state);
  const draft = state.draft;
  if (state.phase === 'asking') return found.length === 1 ? answer(state, found[0], board) : found.length ? only({ ...state, options: options(board, found), say: '어느 것인가요?' }) : only(state);
  if (!draft || !halted(state)) return only(state);
  const open = slots(draft);
  if (!open.length) return found.length ? only(state) : cancel(state, board);
  // Already told that the old target is wrong: one circled node is the answer.
  if (found.length === 1 && state.phase === 'retarget' && state.rejected) return retarget(state, found[0], board);
  const more = { slot: slotOf(state) ?? (open.length === 1 ? open[0] : undefined), rejected: !found.length || state.rejected };
  if (!found.length) return ask(state, draft, open[0], { ask: say.halted, options: [] }, board, true, more);
  const list = options(board, found);
  return ask(state, draft, open[0], { ask: list.length === 1 ? '멈췄습니다. ' + citeRo(list[0].title) + ' 바꿀까요?' : '멈췄습니다. 노드가 ' + list.length + '개 들어 있습니다. 어느 것인가요?', options: list }, board, true, more);
}

const receiptOf = (receipt: AgentReceipt, ops: readonly Op[]): NonNullable<Done['receipt']> => ({ id: receipt.receipt_id, rev: receipt.rev, undo: receipt.type === 'undo', created: ops.flatMap(op => op.op === 'node.add' ? [op.node.id] : []), touched: receipt.targets });
function settle(state: Turn, saved: boolean | undefined, receipt?: AgentReceipt): Step {
  const { summary } = state.doubt!.proposal;
  const text = saved ? '멈추기 전에 이미 저장됐습니다(' + summary + '). 없애려면 “방금 것 되돌려 줘”라고 말해 주세요.' :
    saved === false ? '멈췄습니다. 저장하지 않았습니다.' :
    '저장됐는지 확인하지 못했습니다(' + summary + '). 보드에서 직접 확인한 뒤 다시 말해 주세요.';
  const next: Turn = state.phase === 'idle' ? { ...state, say: text } : { ...state, notice: text };
  delete next.doubt;
  if (saved) next.done = [...next.done ?? [], { summary, nodes: state.doubt!.proposal.targets.nodes, from: state.doubt!.from, localWork: state.doubt!.localWork, ...(receipt && { receipt: receiptOf(receipt, state.doubt!.proposal.ops) }) }].slice(-50);
  return only(next);
}

/** Whether an edit is on the board that was just read. undefined: the board does not tell. */
function landed(proposal: AgentProposal, board: BoardView): boolean | undefined {
  const found = proposal.ops.flatMap((op): (boolean | undefined)[] => {
    switch (op.op) {
      case 'node.add': return [board.nodes.some(node => node.id === op.node.id)];
      case 'node.delete': return [!board.nodes.some(node => node.id === op.id)];
      case 'node.update': {
        // Moves come along with other edits and say nothing by themselves.
        const title = op.set.displayTitle ?? op.set.title;
        return title == null ? [] : [board.nodes.some(node => node.id === op.id && node.title === title)];
      }
      case 'edge.add': return [board.edges?.some(edge => edge.id === op.edge.id)];
      // The end of a line that a step was put into.
      case 'edge.update': {
        const { source, target } = op.set, edge = board.edges?.find(edge => edge.id === op.id);
        return !source && !target ? [] : [board.edges && (!edge || (edge.source && edge.target)) ? !!edge && (!source || edge.source === source) && (!target || edge.target === target) : undefined];
      }
      case 'edge.delete': return [board.edges && !board.edges.some(edge => edge.id === op.id)];
      default: return [];
    }
  }).filter(item => item !== undefined);
  // Saved together or not at all, so the parts have to agree.
  return found.length && found.every(item => item === found[0]) ? found[0] : undefined;
}

type Doing = Exclude<TurnEvent, { type: 'luna' | 'reasoned' | 'reasonFailed' | 'restoreQuestion' | 'askAgain' | 'conversed' | 'withdrawSaid' | 'forgetNote' }>;
function act(state: Turn, event: Doing, board: BoardView): Step {
  // Work belongs to the board it began on.
  if (state.phase !== 'idle' && state.board !== undefined && state.board !== board.id && !['stop', 'interrupted', 'applied'].includes(event.type)) {
    return stop(state, '보드가 바뀌어 하던 일을 멈췄습니다.');
  }
  switch (event.type) {
    case 'listen': {
      const next = { ...state, hearing: state.recordings + 1, recordings: state.recordings + 1 };
      delete next.live;
      delete next.revision;
      return only(next);
    }
    case 'partial':
      if (event.hearing !== state.hearing || event.revision <= (state.revision ?? -1)) return only(state);
      return only({ ...state, revision: event.revision, live: foresee(state, event.utterance, board) });
    case 'unheard': case 'utterance': {
      if (event.hearing !== undefined && event.hearing !== state.hearing) return only(state);
      const next = { ...state };
      if (event.hearing !== undefined) { delete next.hearing; delete next.live; delete next.revision; }
      if (event.type === 'utterance') { delete next.point; delete next.half; delete next.contextHint; }
      delete next.notice;
      if (event.type === 'utterance') {
        const said = event.hearing === undefined ? event.utterance : whole(state, event.utterance, text => parseIntent(text, event.utterance.locale)), heard = hear(next, said, board), intent = parseIntent(said.text, said.locale);
        // Typed words are whole. Spoken ones may only have paused.
        const open = event.hearing !== undefined && (heard.state.phase === state.phase || (heard.state.phase === 'retarget' && heard.state.say === say.again)) && state.phase !== 'asking' && ((intent.kind === 'ask' && !intent.joined) || (intent.kind === 'talk' && intent.why === 'unknown' && !requests(said.text))) && heard.state.say !== NAME_ONLY;
        return open ? only({ ...heard.state, half: said }, heard.effects) : heard;
      }
      // It may have been a correction. What the button would save is still the old preview.
      // A noise that was no speech says nothing new.
      const text = [event.message, state.phase === 'preview' && (event.message || state.live) && say.same, state.unsure && say.unsure].filter(Boolean).join(' ');
      return text ? tell(next, text) : only(next);
    }
    case 'shake': return halt(state, board, []);
    case 'circle': {
      if (state.phase === 'idle') {
        // Nothing is asked of it yet. It is what the next words are about.
        const ids = event.nodes.filter(id => board.nodes.some(node => node.id === id)), next = { ...state };
        if (!ids.length) return only(state);
        delete next.last;
        delete next.near;
        delete next.told;
        return only({ ...next, ...(ids.length === 1 ? { last: ids[0] } : { near: ids }) });
      }
      const shown = halted(state) ? aimAt(state) : [];
      const found = event.nodes.filter(id => !shown.includes(id) && board.nodes.some(node => node.id === id));
      return found.length ? halt(state, board, found) : only(state);
    }
    case 'choose': return choose(state, event.id, board);
    case 'resume': return state.phase === 'retarget' && !state.correction && state.draft ? propose(state, state.draft, board) : only(state);
    case 'proposed': {
      // The same answer may arrive twice. Withdrawing it would take away the card that is shown here.
      if (event.proposal.proposal_id === state.proposal?.proposal_id) return only(state);
      if (state.correction?.awaits !== undefined && state.correction.awaits === event.epoch) {
        const { correction: { awaits: _, ...correction }, ...given } = state, kept: Turn = correction.kind === 'card' ? given : { ...given, correction };
        // It is held from the start. One of another board version proves nothing, so then only the draft is kept.
        return !event.proposal.receipt && event.proposal.base_rev === board.rev ? only({ ...kept, proposal: event.proposal }) : only(given, event.proposal.receipt ? [] : [{ type: 'withdraw', proposal: event.proposal }]);
      }
      if (event.epoch !== state.epoch || state.phase !== 'proposing') return only(state, event.proposal.receipt ? [] : [{ type: 'withdraw', proposal: event.proposal }]);
      if (event.proposal.receipt) return finished(state, event.proposal.receipt, board);
      return only({ ...state, phase: 'preview', proposal: event.proposal, say: event.proposal.summary });
    }
    case 'proposeFailed':
      if (state.correction?.awaits !== undefined && state.correction.awaits === event.epoch) { const { correction: _, ...kept } = state; return only(kept); }
      return event.epoch === state.epoch && state.phase === 'proposing' ? failed(state, event.message) : only(state);
    case 'confirm': {
      if (state.phase !== 'preview' || state.correction || state.proposal?.proposal_id !== event.proposalId) return only(state);
      if (state.hearing) return tell(state, '듣는 중에는 확정할 수 없습니다. 말을 마친 뒤 눌러 주세요.');
      return only({ ...state, phase: 'applying', say: '저장하고 있습니다.' }, [{ type: 'apply', epoch: state.epoch, proposal: state.proposal }]);
    }
    case 'cancel': return state.phase === 'idle' ? only(state) : cancel(state, board);
    case 'applied':
      if (event.epoch === state.epoch && state.phase === 'applying') return finished(state, event.receipt, board);
      return state.doubt?.proposal.proposal_id === event.receipt.receipt_id ? settle(state, true, event.receipt) : only(state);
    case 'applyFailed': {
      if (event.epoch !== state.epoch || state.phase !== 'applying') return only(state);
      // The same request saves once however often it is sent, so the preview can stay.
      if (event.code === 'offline') return only({ ...state, phase: 'preview', unsure: true, say: say.unsure });
      return failed({ ...state, epoch: state.epoch + 1 }, event.message);
    }
    case 'stop': return stop(state);
    case 'interrupted': {
      const { doubt } = state;
      if (!doubt) return only(state);
      // The server lists every save since the last stop, so an earlier edit may be among them.
      if (event.saved?.receipt_id === doubt.proposal.proposal_id) return settle(state, true, event.saved);
      if (doubt.epoch !== event.epoch) return only(state);
      return event.unknown ? only({ ...state, doubt: { ...doubt, unreached: true }, ...(state.phase === 'idle' && { say: say.unreached }) }, [{ type: 'reload' }]) : settle(state, false);
    }
    case 'reloaded':
      if (!state.doubt?.unreached || state.doubt.board !== board.id) return only(state);
      return event.failed ? tell(state, '저장됐는지 아직 확인하지 못했습니다. 연결을 확인한 뒤 다시 말해 주세요.') : settle(state, landed(state.doubt.proposal, board));
    case 'board': return state.correction && state.correction.awaits === undefined && state.proposal?.base_rev !== board.rev ? cancel(state, board) : only(state);
  }
}

/** What waited may have built on this, so it goes too. */
function failed(state: Turn, message: string): Step {
  const next = rest(state, { say: message + (state.queue ? ' 이어서 하려던 일 ' + state.queue.length + '개도 지웠습니다.' : '') });
  delete next.queue;
  delete next.mark;
  return only(next);
}

function finished(state: Turn, receipt: AgentReceipt, board: BoardView): Step {
  const ops = state.proposal?.ops ?? [], added = ops.flatMap(op => op.op === 'node.add' ? [op.node.id] : []), all = added.length ? added : making(state.draft) ? receipt.targets.nodes.slice(-1) : [], fresh = all.at(-1);
  const last = fresh ?? receipt.targets.nodes.at(-1), saved = { board: receipt.flow_id, rev: receipt.rev, ops }, joined = state.draft?.kind === 'connect' ? receipt.targets.nodes : undefined;
  board = upToDate(board, saved);
  return advance(rest(state, { say: '저장했습니다. ' + receipt.summary, saved, near: joined, ...(last && { last }), ...(fresh && { made: [...state.made ?? [], ...all].slice(-20) }), done: [...state.done ?? [], { summary: receipt.summary, nodes: receipt.targets.nodes, from: state.editFrom, localWork: state.localWork, receipt: receiptOf(receipt, ops) }].slice(-50) }), board, making(state.draft) ? last : undefined);
}

let patched: { nodes: BoardView['nodes']; edges: BoardView['edges']; saved: Turn['saved']; board: BoardView } | undefined;
/** The open board with the last save, which it learns of a moment later. Without that a step that was just added would seem to hang on nothing. */
function upToDate(board: BoardView, saved: Turn['saved']): BoardView {
  if (!saved?.ops.length || saved.board !== board.id || board.rev === undefined || board.rev >= saved.rev) return board;
  if (patched?.saved === saved && patched.nodes === board.nodes && patched.edges === board.edges) return patched.board;
  let nodes = board.nodes, edges = board.edges;
  for (const op of saved.ops) {
    if (op.op === 'node.add' && !nodes.some(node => node.id === op.node.id)) nodes = [...nodes, { id: op.node.id, title: op.node.title ?? '', kind: op.node.kind ?? 'draft', group: op.node.group }];
    else if (op.op === 'node.delete') { nodes = nodes.filter(node => node.id !== op.id); edges = edges?.filter(edge => edge.source !== op.id && edge.target !== op.id); }
    else if (op.op === 'node.update') { const title = op.set.displayTitle ?? op.set.title; if (title != null) nodes = nodes.map(node => node.id === op.id ? { ...node, title } : node); }
    else if (op.op === 'edge.add' && !edges?.some(edge => edge.id === op.edge.id)) edges = edges && [...edges, op.edge];
    else if (op.op === 'edge.update') edges = edges?.map(edge => edge.id === op.id ? { ...edge, ...op.set } as typeof edge : edge);
    else if (op.op === 'edge.delete') edges = edges?.filter(edge => edge.id !== op.id);
  }
  const { graph: _, ...kept } = board;
  patched = { nodes: board.nodes, edges: board.edges, saved, board: { ...kept, nodes, edges } };
  return patched.board;
}

/** Puts words back together that a pause took apart, but only when they make an order together and not alone. */
function whole(state: Turn, said: Utterance, read: (text: string) => Intent): Utterance {
  const half = state.half;
  if (!half || state.phase === 'asking' || half.board !== said.board || half.locale !== said.locale || said.from - half.to > PAUSE) return said;
  const unsaid = (intent: Intent) => 'loose' in intent || (isOrder(intent) && refsOf(intent).some(([, ref]) => ref.type === 'context'));
  const alone = read(said.text), text = half.text + ' ' + said.text, together = read(text);
  if ((isOrder(alone) && !unsaid(alone)) || !(isOrder(alone) || alone.kind === 'ask' || (alone.kind === 'talk' && alone.why === 'unknown'))) return said;
  if (!isOrder(together) || unsaid(together)) return said;
  return { text, locale: said.locale, board: said.board, from: half.from, to: said.to, pointing: [...half.pointing, ...said.pointing], ...(half.words && said.words && { words: [...half.words, ...said.words] }) };
}

/** Reads a sentence that is still being said by hearing out where it is most likely going, and throwing the result away.
 * What is drawn is therefore what the finished sentence would propose. The effects stay in here. */
function foresee(state: Turn, now: Utterance, board: BoardView): Live {
  const known = (name: string) => board.nodes.some(node => plain(node.title) === plain(name));
  const said = whole(state, resumed(state, clear({ ...now, text: usesCommands(now.locale) ? now.text : readingSoFar(now.text, board) }, board)), text => parseIntent(anticipate(text, known, now.locale)?.text ?? text, now.locale));
  const live = (more: Partial<Live>): Live => ({ text: now.text, act: 'listen', aim: [], say: '듣고 있습니다.', firm: false, options: [], ...more });
  const onBoard = (id: string) => board.nodes.some(node => node.id === id);
  const title = (id: string) => {
    const waiting = id === (state.mark ?? CARD) ? state.draft : state.queue?.find(item => item.mark === id)?.draft;
    return options(board, [id])[0]?.title ?? (waiting && 'title' in waiting ? waiting.title : '새 노드');
  };
  if (said.board !== board.id) return live({ say: say.moved });
  const busy = halted(state) || state.phase === 'asking', words = parseIntent(said.text, said.locale);
  const parts = takenBack(said);
  if (parts) {
    const { state: first } = hearOne({ ...state, hearing: undefined, live: undefined }, parts[0], board);
    return { ...foresee(first, afterOrder(first, parts[1]), board), text: now.text };
  }
  const guess = mayBeSaved(state) || state.doubt ? undefined : anticipate(said.text, known, said.locale);
  if (guess) {
    const { state: next, effects } = hear({ ...state, hearing: undefined, live: undefined }, { ...said, text: guess.text }, board);
    const queued = next.queue !== state.queue && next.epoch === state.epoch ? next.queue?.at(-1)?.draft : undefined;
    const command = queued ? commandOf(queued) : effects.flatMap(effect => effect.type === 'propose' ? [effect.command] : [])[0];
    const draft = queued ?? next.draft;
    // One syllable of a name that is still growing would only flicker.
    const early = !guess.firm && command && 'title' in command && (command.title.length < 2 || ((command.type === 'add' || command.type === 'insert') && growingNameless(command.title)) || (takesBack(said.text) && /^(?:(?:정정|수정)(?:하|할|해)?|(?:다시|잘못)(?:\s*말\S*)?|고쳐|고칠|바꿀|바로잡을|말\S?)$/.test(command.title)));
    const leaning = command && 'title' in command && (!standsAlone(command.title, said.text, said.locale) || generic(words, draft, said));
    // Two nodes that are joined already are not on their way to be joined: "A와 B 사이에" is.
    const joined = command?.type === 'connect' && graphOf(board)?.nodes.get(command.source)?.out.some(line => line.target === command.target);
    if (command && !early && !leaning && !joined) return live({ act: 'draft', command, firm: guess.firm, aim: draft ? aimed(draft).filter(onBoard) : [], say: describe(command, title) });
    if (words.kind === 'correct' && busy && !leaning) return live({ act: 'halt', say: next.say, options: next.options });
    if (next.phase === 'asking' && next.draft) {
      const aim = slots(next.draft).flatMap(slot => read(next.draft!, slot) ?? []);
      if (aim.length || next.options.length) return live({ act: 'point', aim, options: next.options });
    }
  }
  if (words.kind === 'cancel' || words.kind === 'stop' || words.kind === 'wait' || words.kind === 'correct' || (busy && (takesBack(said.text) || /^\s*(?:아니|잠깐|멈|그만|취소)/.test(said.text)))) return state.phase === 'idle' && words.kind !== 'stop' ? live({}) : live({ act: 'halt', say: '멈추고 듣고 있습니다.' });
  if (words.kind === 'talk' && (words.why === 'question' || words.why === 'conditional')) {
    const found = usesCommands(said.locale) ? undefined : answerBoard(said, board, progress(state), true);
    if (found?.nodes.length) return live({ act: 'answer', aim: found.nodes, say: found.say });
  }
  const { ids } = mentioned(said, board, past(state));
  return ids.length ? live({ act: 'point', aim: ids, say: words.kind === 'refuse' ? words.say : ids.map(id => '‘' + title(id) + '’').join(', ') }) : live({});
}

// ---------------- the talk with the model ----------------
const thinking = '앞뒤 맥락을 살펴보고 있습니다.';
/** The card as it is shown, or what it was before it was held back. */
function cardOf(state: Turn, board: BoardView): string | undefined {
  if (state.proposal) return state.proposal.summary;
  const command = state.phase === 'idle' || !state.draft ? undefined : commandOf(state.draft);
  if (!command && state.phase !== 'idle' && making(state.draft) && state.draft.title) return '이름은 ‘' + state.draft.title + '’, 넣을 자리는 아직 묻는 중';
  return command && (state.phase === 'retarget' ? '보류 중, 확정할 수 없음 · ' : '') + describe(command, id => options(board, [id])[0]?.title ?? '새 노드');
}
function pendingCard(state: Turn, board: BoardView, waiting?: Waiting): string | undefined {
  if (waiting?.localWork) return;
  const command = waiting && commandOf(waiting.draft);
  if (command) return '이어서 할 일: ' + describe(command, id => options(board, [id])[0]?.title ?? '새 노드');
  return state.localWork ? undefined : cardOf(state, board);
}

function reversalIsLocal(state: Turn, board: BoardView, redo: boolean): true | undefined {
  const receipt = state.done?.at(-1)?.receipt;
  const kind = redo ? 'undone' : 'saved';
  return !receipt || receipt.undo !== redo || receipt.rev !== board.rev ||
    !state.talk?.events.some(event => event.kind === kind && event.receipt === receipt.id) ? true : undefined;
}

const visible = (state: Turn) => ['proposing', 'preview', 'applying'].includes(state.phase);

/** What happened to cards since before, for the memory. */
function record(before: Turn, after: Turn, talk: Talk, board: BoardView, failure = ''): Talk {
  const saved = after.done !== before.done ? after.done?.at(-1) : undefined;
  const withdrawn = before.proposal !== after.proposal && !after.doubt ? before.proposal : undefined;
  const resolved = !after.doubt ? before.doubt : undefined;
  const gone = withdrawn ?? resolved?.proposal;
  const goneLocal = withdrawn ? before.localWork : resolved?.localWork;
  if (saved && !saved.localWork) {
    if (talk.model && saved.receipt) talk = recordDecision(talk, before, saved);
    const { receipt } = saved, most = 32, nodes = receipt?.touched.nodes.slice(-most) ?? [];
    // Only what the gate gave a receipt for is called saved. The core takes 32 IDs of a kind.
    talk = remember(talk, 'assistant', '저장함 · ' + saved.summary, saved.nodes, receipt && { kind: receipt.undo ? 'undone' : 'saved', receipt: receipt.id, created: receipt.created.filter(id => nodes.includes(id)), touched: { nodes, edges: receipt.touched.edges.slice(-most) } }, receipt?.rev, talk.model ? saved.from : undefined);
  }
  // Held is not given up: it may still be shown again. The words tell the model which it is.
  else if (!saved && gone && !goneLocal) {
    const kind = after.phase === 'retarget' ? 'held' : after.phase === 'proposing' && !before.queue ? 'replaced' : 'withdrawn';
    talk = { ...remember(talk, 'assistant', { held: '보류 · ', replaced: '바꿈 · ', withdrawn: '취소함 · ' }[kind] + gone.summary, gone.targets.nodes, { kind, proposal: gone.proposal_id, summary: gone.summary.slice(0, SUBMARINE_MEMORY_LIMITS.text) }, undefined, talk.model ? before.editFrom : undefined), held: kind === 'held' ? gone.proposal_id : undefined };
  }
  else if (!saved && !before.localWork && before.phase === 'retarget' && after.phase === 'idle' && !after.doubt) {
    const summary = (cardOf(before, board) ?? '보류한 제안').replace(/^보류 중, 확정할 수 없음 · /, '');
    talk = { ...remember(talk, 'assistant', '취소함 · ' + summary, [], talk.held ? { kind: 'withdrawn', proposal: talk.held, summary } : undefined), held: undefined };
  }
  if (!before.localWork && before.phase === 'proposing' && !before.proposal && after.phase === 'idle' && failure) talk = remember(talk, 'assistant', '만들지 못함 · ' + failure);
  return !after.localWork && after.proposal && after.proposal !== before.proposal ? remember(talk, 'assistant', '제안 · ' + after.proposal.summary, after.proposal.targets.nodes, { kind: 'proposed', proposal: after.proposal.proposal_id, summary: after.proposal.summary.slice(0, SUBMARINE_MEMORY_LIMITS.text) }, undefined, talk.model ? after.editFrom : undefined) : talk;
}
function recordDecision(talk: Talk, before: Turn, saved: Done): Talk {
  const receipt = saved.receipt!;
  const undone = receipt.undo ? before.done?.findLast(edit => edit.receipt && !edit.localWork &&
    saved.summary === '되돌리기 · ' + edit.summary &&
    talk.dialogue.notes.some(note => note.receipt === edit.receipt!.id && note.state === 'done'))?.receipt : undefined;
  if (receipt.undo && !undone) return talk;
  return { ...talk, dialogue: noteReceipt(talk.dialogue, {
    receipt: undone?.id ?? receipt.id, summary: saved.summary, touched: receipt.touched, from: saved.from ?? [], undone: !!undone,
  }) };
}

function sourceEdit(before: Turn, after: Turn, to: string[]): Turn {
  const source = (older: string[] = []) => [...new Set([...older, ...to])];
  const queue = after.queue === before.queue ? after.queue : after.queue?.map(item => {
    const prior = before.queue?.find(entry => entry.mark === item.mark);
    return item === prior ? item : { ...item, from: source(prior?.from) };
  });
  const editFrom = after.draft && after.epoch !== before.epoch && after.mark === before.mark
    ? source(before.phase === 'asking' || before.phase === 'retarget' ? before.editFrom : undefined)
    : after.editFrom;
  return { ...after, queue, editFrom };
}

/** The choices on the screen with what they stand for. A new branch is no thing on the board. */
const offered = (options: Option[], board: BoardView) => options.map(({ id, title }, i) => ({ number: i + 1, title, ...(graphOf(board)?.edges.has(id) ? { target: { kind: 'edge' as const, id } } : board.nodes.some(node => node.id === id) && { target: { kind: 'node' as const, id } }) }));
/** Only explicit cancellation makes speech ineligible for later requests. */
function forget(talk: Talk, cause: 'stop' | 'cancel'): Talk {
  const { ask, next, parts, halfTo, ...kept } = talk;
  const dialogue = { ...cancelOpen(talk.dialogue, cause), notes: talk.dialogue.notes };
  const stopped = new Set(dialogue.said.filter(turn => turn.allowed && turn.state === 'stopped').map(turn => turn.id));
  const stoppedTo = talk.dialogue.said.filter(turn => turn.state === 'open' && stopped.has(turn.id)).map(turn => turn.id);
  const endedAnswer = dialogue.answers.at(-1)?.id;
  return { ...kept, dialogue, ...(stoppedTo.length && { stoppedTo }), ...(endedAnswer && { endedAnswer }) };
}

function nextAsk(talk: Talk): Talk {
  const active = new Set(talk.ask?.to);
  const half = new Set(talk.halfTo);
  const next = bundle(talk, (talk.parts ?? []).filter(part => !active.has(part.id) && !half.has(part.id)));
  return { ...talk, next };
}

function launch(state: Turn, talk: Talk, made: Ask, board: BoardView, effects: Effect[]): Step {
  const id = (state.asks ?? 0) + 1;
  const ask = { ...made, id };
  const updated = nextAsk({ ...talk, ask });
  const waiting = state.queue?.find(item => item.mark === ask.mark);
  // Held with its proof, a card is told just as it was shown.
  const proven = state.phase === 'retarget' ? state.proposal : undefined;
  const card = !proven && ask.epoch === state.epoch && (ask.objected || ask.mark) ? ask.pending : pendingCard(state, board, waiting);
  if (talk.model) {
    const wire = dialogueQuestion(updated, ask, board, {
      pending: card, held: proven?.proposal_id,
      heldList: proven && state.choiceList,
      canRestoreCard: state.phase === 'idle' && !state.doubt,
    });
    if (!wire) return only({ ...state, talk: nextAsk(answeredSpeech(updated, ask)), say: '이 말은 대화 모델에 보내지 않았습니다.' }, effects);
    return only({ ...state, asks: id, talk: { ...updated, ask: { ...ask, wire, cardAt: state.proposal?.proposal_id } } },
      [...effects, { type: 'converse', ask: id, model: talk.model, request: wire }]);
  }
  return only({ ...state, asks: id, talk: updated }, [
    ...effects, { type: 'reason', ask: id, request: question(updated, ask, board, card) },
  ]);
}

function answeredSpeech(talk: Talk, made: Ask, text?: string, nodes: string[] = [], local = false): Talk {
  const { ask: _, ...kept } = talk;
  const ids = new Set(made.to);
  const next = speechHistory({ ...kept, parts: kept.parts?.filter(part => !ids.has(part.id)) }, made.to, made.texts.join('\n'), made.focus);
  if (text === undefined) return finishSpeech(next, made.to, 'failed');
  return { ...next, dialogue: { ...recordAnswer(next.dialogue, { to: made.to, text, nodes, rev: next.at.rev, ...(local && { quoted: [] }) }), notes: next.dialogue.notes } };
}

function restoreQuestion(state: Turn, talk: Talk, board: BoardView, at: number): Step {
  const { stoppedTo, ...kept } = talk;
  const dialogue = reopen(talk.dialogue, stoppedTo ?? []);
  if (dialogue === talk.dialogue) return only(state);
  const reopened = new Set(stoppedTo);
  const parts: SpeechPart[] = dialogue.said.filter(turn => reopened.has(turn.id) && turn.state === 'open' && sendable(turn)).map(turn => ({
    id: turn.id, join: '\n', said: { text: turn.text, board: board.id, from: at, to: at, pointing: [] },
    talkOnly: true, objected: false, more: false, epoch: state.epoch,
  }));
  return only({ ...state, talk: nextAsk({ ...kept, dialogue: { ...dialogue, notes: talk.dialogue.notes }, parts: [...talk.parts ?? [], ...parts] }) });
}

/** "아니 단계 몇 개로" is no new name for what is to be added. */
const generic = (heard: Intent, made: Draft | undefined, said: Utterance) => heard.kind === 'correct' && heard.to?.type === 'name' && making(made) && made.title === heard.to.text && nameless(made.title) && !inQuotes(made.title, said.text);
/** Whether a piece of the sentence that means something said before became a title. */
function leans(state: Turn, done: Step, said: Utterance, board: BoardView): boolean {
  // Several things: each of them has been looked at by itself.
  if (several(state, said, board)) return false;
  const made = done.state.queue !== state.queue ? done.state.queue?.at(-1)?.draft : done.state.draft;
  const heard = parseIntent(said.text, said.locale);
  if ('title' in heard && !standsAlone(heard.title, said.text, said.locale)) return true;
  if (generic(heard, made, said)) return true;
  return !!made && 'title' in made && !!made.title && made.title !== (state.draft && 'title' in state.draft ? state.draft.title : undefined) && !standsAlone(made.title, said.text, said.locale);
}

/** Whether a finished sentence was dealt with here. Everything else needs what was said before, so it goes to the model.
 * Here: stopping and giving up, what is always refused, and an edit whose target and name stand by themselves. */
/** The model spoke last, about something newer than any card. Short words are an answer to it, and only it can tell what they mean. */
function answersModel(talk: Talk): boolean {
  const latest = talk.events.findLast(event => event.kind !== 'said');
  return !!talk.model && !!talk.byModel && (latest?.kind === 'listed' || latest?.kind === 'answered');
}
/** The model asked something, or works on what was held back. Names and places said now are for it, and must not move the old card. */
const conversing = (state: Turn, talk: Talk) => !!talk.open || (state.phase === 'retarget' && (!!talk.ask || !!talk.byModel));
function settledHere(state: Turn, said: Utterance, done: Step, talk: Talk, board: BoardView): boolean {
  if (said.board !== board.id || said.pointing.some(item => item.board !== board.id && overlap(item, said.from - BEFORE, said.to))) return true;
  if (asked(state, parseIntent(said.text, said.locale), said, board)) return true;
  // A question may be asked while something is being saved. Nothing else.
  if (mayBeSaved(state) || state.doubt?.board === board.id) return !(parseIntent(said.text, said.locale).kind === 'talk' && onlyTalks(said.text, said.locale));
  const many = several(state, said, board);
  // Several things: a part that is never done ends it here, one that is not understood goes to the model with all the others.
  if (many) return 'fail' in many ? !!many.never : done.state.epoch !== state.epoch && !('back' in many && (talk.byModel || conversing(state, talk)));
  const parts = takenBack(said), intent = parseIntent(parts ? parts[1].text : said.text, said.locale), replies = answersModel(talk);
  if (usesCommands(said.locale) && (isOrder(intent) || intent.kind === 'correct' || intent.kind === 'pick' || intent.kind === 'ask')) return true;
  // "아니" turns down what the model said, when there is no card it could be about. "빼 줘" may mean the card, unless it names something on the board.
  if (replies && state.phase === 'idle' && intent.kind === 'wait' && intent.no) return false;
  if (talk.model && halted(state) && intent.kind === 'refuse' && intent.what === 'delete' && !mentioned(said, board).ids.length && !showsContents(state, said, board)) return false;
  if (['stop', 'cancel', 'wait', 'undo', 'redo', 'refuse'].includes(intent.kind)) return true;
  const acted = done.effects.some(effect => effect.type === 'propose') || done.state.queue !== state.queue;
  if ((conversing(state, talk) || replies) && !isOrder(intent) && !(intent.kind === 'affirm' && state.phase === 'preview' && !(replies && talk.open))) return false;
  if (intent.kind === 'affirm') return acted || state.phase === 'preview' || !talk.history.some(line => line.role === 'assistant');
  if (intent.kind === 'talk' && intent.why === 'negated') return state.phase !== 'idle' && (!!intent.keeps || said.text.trim().split(/\s+/).length < 3);
  if (intent.kind === 'pick' && state.phase === 'idle') return true;
  if (leans(state, done, resumed(state, said), board)) return false;
  const refs = isOrder(intent) ? refsOf(intent).map(([, ref]) => ref) : intent.kind === 'correct' && intent.to ? [intent.to] : [];
  if (!acted) {
    // Which of the nodes that were pointed at, or have this very name: a button tells that quicker and for sure.
    const { phase, options: found, epoch } = done.state;
    return epoch !== state.epoch && (phase === 'asking' || phase === 'retarget') && (done.state.slot === 'line' ? found.length > 0 : found.length > 1 && refs.length > 0) && refs.every(ref => !['context', 'name'].includes(ref.type) || (ref.type === 'name' && board.nodes.some(node => plain(node.title) === plain(ref.text))));
  }
  // "그 다음에" and an order without a target go on from the last edit, unless the model has spoken since.
  const { strong } = evidence(said, past(state));
  const back = !strong && isOrder(intent) && !(!conversing(state, talk) && halted(state) && state.draft && 'title' in state.draft && intent.kind === 'rename') && refs.some(ref => ref.type === 'context' || (ref.type === 'point' && /^(?:거기|그)/.test(ref.word)));
  return !(back && (talk.byModel || conversing(state, talk)));
}

/** Past local work is visible here, but its description is not conversation context. */
function shareableAnswer(state: Turn, talk: Talk, text: string): boolean {
  if (state.localWork || state.doubt?.localWork) return false;
  const last = state.done?.at(-1);
  if (!last?.summary || !text.includes(last.summary)) return true;
  return !last.localWork && !!last.receipt && talk.events.some(event =>
    (event.kind === 'saved' || event.kind === 'undone') && event.receipt === last.receipt?.id);
}

/** Returns local-only excerpts. Legacy context cannot carry these answers. */
function localQuotes(text: string, nodes: readonly string[], board: BoardView): string[] {
  return board.nodes.filter(node => nodes.includes(node.id) && node.body?.trim() && text.includes('내용은 “' + node.body.trim().slice(0, 120))).map(node => node.id);
}

function stoppedTalk(state: Turn, talk: Talk, board: BoardView, cause: 'stop' | 'cancel'): Talk {
  const forgotten = forget(talk, cause);
  const next = talk.model ? happened(forgotten, { kind: 'stopped' }) : forgotten;
  const stoppedCard = talk.model && visible(state) && !state.correction ? cardToRestore(state, board) : undefined;
  // Whatever was given up now is what was given up last. A stop with nothing under way gives up nothing.
  const over = cause === 'cancel' || !!talk.ask || !!talk.next || !!talk.halfTo?.length || !!talk.open;
  return stoppedCard ? { ...next, stoppedCard } : over ? { ...next, stoppedCard: undefined } : next;
}
const cardToRestore = (state: Turn, board: BoardView): Talk['stoppedCard'] => state.draft && !state.localWork && !mayBeSaved(state) && !['undo', 'redo'].includes(state.draft.kind)
  ? { draft: state.draft, rev: board.rev ?? 0, from: state.editFrom } : undefined;

/** Whether the card that was stopped last can be shown again on the board of now. */
const restorable = (state: Turn, { stoppedCard, dialogue }: Talk, board: BoardView) => !!stoppedCard && stoppedCard.rev === (board.rev ?? 0) && state.phase === 'idle' && !state.doubt
  && !stoppedCard.from?.some(id => !dialogue.said.some(turn => turn.id === id && sendable(turn)));
/** Whether the last thing that was told is the question whether to show that card again. Any other words, a stop or another answer end it. */
function awaitsCard(state: Turn, talk: Talk, board: BoardView): boolean {
  const answer = talk.dialogue.answers.at(-1), said = talk.dialogue.said.at(-1);
  return !!answer && !!said && answer.id === talk.askedCard && answer.to.includes(said.id) && talk.endedAnswer !== answer.id
    && !talk.ask && !talk.next && !state.half && restorable(state, talk, board);
}
/** A yes to that question, by itself or with the end of the words that ask for the card: "응, 다시 보여 줘". */
function wantsCard(text: string): boolean {
  if (text.trim().endsWith('?')) return false;
  const words = controlText(text).replaceAll(',', ' ').split(' ').filter(Boolean), from = words.findIndex(word => parseIntent(word).kind !== 'affirm');
  return parseIntent(text).kind === 'affirm' || from >= 0 && [...ASKS_FOR_CARD].some(form => plain(form).endsWith(plain(words.slice(from).join(' '))));
}
function restoreCard(state: Turn, talk: Talk, board: BoardView): Step {
  const { stoppedCard, askedCard: _, ...kept } = talk;
  if (!stoppedCard || !restorable(state, talk, board)) return only(state);
  const restored = propose({ ...state, editFrom: stoppedCard.from }, stoppedCard.draft, board);
  return only({ ...restored.state, talk: kept }, restored.effects);
}

function withdrawSaid(state: Turn, talk: Talk, id: string, board: BoardView): Step {
  const dialogue = withdrawWithNotes(talk.dialogue, id);
  if (dialogue === talk.dialogue) return only(state);
  const active = talk.ask?.to.includes(id);
  const half = talk.halfTo?.includes(id);
  const excluded = new Set(half ? talk.halfTo : [id]);
  const keptDialogue = half ? finishSpeech({ ...talk, dialogue }, [...excluded], 'settled').dialogue : dialogue;
  const next = nextAsk({
    ...talk, dialogue: keptDialogue, ask: active ? undefined : talk.ask,
    parts: talk.parts?.filter(part => !excluded.has(part.id)), halfTo: half ? undefined : talk.halfTo,
    stoppedTo: talk.stoppedTo?.filter(source => source !== id),
    stoppedCard: talk.stoppedCard?.from?.includes(id) ? undefined : talk.stoppedCard,
    facts: [], assumptions: [],
  });
  const kept = { ...state, talk: next, half: half ? undefined : state.half,
    queue: state.queue?.filter(item => !item.from?.includes(id)), say: '선택한 말을 대화에서 뺐습니다.' };
  const affected = (state.editFrom?.includes(id) || state.correction?.from.includes(id)) && !mayBeSaved(state) && state.phase !== 'idle';
  const nextWork = affected ? cancel(kept, board) : only(kept);
  return only({ ...nextWork.state, talk: next }, active ? [{ type: 'forget' }, ...nextWork.effects] : nextWork.effects);
}

function localDialogue(state: Turn, event: Extract<TurnEvent, { type: 'utterance' }>, talk: Talk, board: BoardView, raw: Utterance): Step | undefined {
  const read = !usesCommands(raw.locale) && READ_MEMO.test(raw.text);
  const refuses = (!usesCommands(raw.locale) && FOLLOW_MEMO.test(raw.text) && directs(raw.text, raw.locale)) || containsBody(raw.text, protectedBodies(talk, board));
  if (!read && !refuses) return;
  const named = mentioned(raw, board, past(state));
  const direct = pointSources(raw, board);
  const hovered = evidence(raw, past(state)).items.filter(item => item.kind === 'hover').flatMap(item => item.nodes);
  const ids = named.ids.length ? named.ids : direct.length ? direct : [...new Set(hovered)];
  const memo = read && !refuses && !named.unsure.length && ids.length === 1
    ? board.nodes.find(node => node.id === ids[0]) : undefined;
  const quoted = memo ? [memo.id] : [];
  const body = memo?.body?.trim();
  const text = refuses ? REFUSE_MEMO : !memo ? '읽을 메모 하나를 가리키거나 이름을 말씀해 주세요.'
    : '‘' + (memo.title || '제목 없음') + '’의 ' + (body
      ? '내용은 “' + body.slice(0, 120) + (body.length > 120 ? '…' : '') + '”입니다.'
      : '적힌 내용은 없습니다.');
  let cancelled = talk.ask ? answeredSpeech(talk, talk.ask) : talk;
  if (cancelled.halfTo?.length) {
    const half = new Set(cancelled.halfTo);
    cancelled = finishSpeech(cancelled, cancelled.halfTo, 'settled');
    cancelled = { ...cancelled, halfTo: undefined, parts: cancelled.parts?.filter(part => !half.has(part.id)) };
  }
  const recorded = recordFinal(cancelled.dialogue, raw.text, [], board.rev ?? 0, 'settled');
  const secured = withholdAnswer(cancelled, quoted, board);
  const dialogue = { ...recordAnswer(recorded.dialogue, {
    to: recorded.to, text, nodes: quoted, rev: board.rev ?? 0, quoted,
  }), notes: recorded.dialogue.notes };
  const next = {
    ...secured, dialogue, localTurns: [...(talk.localTurns ?? []), ...recorded.to],
    facts: [], assumptions: [], byModel: false, next: undefined,
  };
  const base = { ...clean(state, event), half: undefined, ...(!state.proposal && { last: memo?.id ?? state.last }) };
  return only({ ...voiced(base, text, quoted), talk: next }, talk.ask ? [{ type: 'forget' }] : []);
}

function conversed(state: Turn, event: Extract<TurnEvent, { type: 'conversed' }>, talk: Talk, board: BoardView): Step {
  const { result } = event, made = talk.ask!, wire = made.wire;
  const rev = event.sentRev ?? wire?.rev;
  if (!wire || result.model !== talk.model || result.rev !== rev || result.v !== wire.v ||
    result.to.length !== wire.now.length || !result.to.every((id, i) => id === wire.now[i].id)) {
    return unanswered(state, { type: 'reasonFailed', ask: made.id, message: '대화 모델의 답을 확인하지 못했습니다.' }, talk, board);
  }

  const moved = result.moved || result.rev !== (board.rev ?? 0);
  const sameCard = state.epoch === made.epoch && state.proposal?.proposal_id === made.cardAt;
  const bodies = protectedBodies(talk, board);
  const safe = (text: string) => !containsBody(text, bodies);
  const now = new Set(wire.now.map(turn => turn.id));
  const known = (id: string) => board.nodes.some(node => node.id === id);
  const answers = result.say.filter(part => safe(part.text));
  const facts = moved ? [] : result.facts.filter(fact => safe(fact.text) && fact.nodes.every(known));
  const clarification = result.ask && safe(result.ask.text) ? result.ask : undefined;
  const options = !moved && sameCard ? clarification?.options ?? result.options : undefined;
  const presented = options?.every(item => safe(item.title) && (item.target === undefined ||
    (item.target.kind === 'node' ? known(item.target.id) : board.edges?.some(edge => edge.id === item.target?.id)))) ? options : undefined;
  const assumptions = answers.filter(part => part.kind === 'assumption').map(part => part.text);
  const told = answers.filter(part => part.kind !== 'assumption' && !facts.some(fact => fact.text === part.text)).map(part => part.text.trim());
  // The question may be told in the answer already.
  const reply = [...new Set([...told, ...(clarification && !told.some(part => part.endsWith(clarification.text.trim())) ? [clarification.text.trim()] : [])])].filter(Boolean).join('\n');
  const text = reply || (facts.length || assumptions.length ? '아래 근거를 확인해 주세요.' : '대화의 근거에서 답을 확인하지 못했습니다.');
  const ledgerText = [...new Set([...answers.map(part => part.text), ...facts.map(fact => fact.text), ...(clarification ? [clarification.text] : [])])].join('\n') || text;
  const focus = [...new Set([...answers, ...facts].flatMap(part => part.nodes))].filter(known).slice(0, 12);

  const latest = wire.now.at(-1)!, ordered = result.acts.some(({ id, act }) => id === latest.id && act === 'command');
  const restore = !moved && sameCard && !made.supersededEdit && result.restore;
  if (restore) {
    const form = controlText(restore.quote);
    const current = wire.now.find(turn => controlText(turn.text) === form);
    // The fixed words ask for it by themselves. Any others may as well turn it down, so there it is asked first. The card only comes back as a preview of the board of now.
    const fixed = ASKS_FOR_CARD.has(controlText(latest.text));
    if (restore.what === 'card' && form && latest.text.includes(form) && (fixed || ordered && !objects(latest.text)) && wire.stopped?.card) {
      if (fixed) {
        const again = restoreCard(state, answeredSpeech(talk, made, text, focus), board);
        if (again.state !== state) return again;
      } else if (restorable(state, talk, board)) {
        const { state: next, effects } = reasoned(state, { kind: 'answer', text: SHOW_AGAIN, focus: [], model: result.model, tier: result.tier, elapsedMs: result.elapsedMs }, talk, board, SHOW_AGAIN);
        return only({ ...next, talk: { ...next.talk!, askedCard: next.talk!.dialogue.answers.at(-1)?.id } }, effects);
      }
    }
    if (current && restore.what === 'words' && canRestoreWords(talk, current) && wire.stopped?.words && talk.stoppedTo?.length) {
      const { ask: _, ...kept } = talk;
      return restoreQuestion(state, kept, board, made.said.to);
    }
  }

  const quote = result.withdraw?.quote.trim();
  const givesUp = !!quote && sameCard && state.phase !== 'idle' && wire.now.some(turn => turn.text.includes(quote));
  const olderWords = wire.now.some(turn => turn.rev !== result.rev);
  // Words that do not sound like an order may still say what the shown card should be. The edit itself tells whether it is that card.
  const revised = made.talkOnly && wire.now.length === 1 && !correctsConsultation(state, made.said, board) && revises(result.edit?.command, state);
  const offered = wire.now.length === 1 && takesUp(result.edit?.command, wire, board);
  // Giving up the card says as well that what comes with it is asked for.
  const instead = givesUp && brings(result.edit?.command, state, made.said, board);
  // What ends like a question asks for it only when the model took it for a request. A plain yes to what was offered is one.
  const wonders = !ordered && made.said.text.trim().endsWith('?');
  const asked = !wonders && (revised || instead && wire.now.length === 1) || made.talkOnly && offered && (ordered || parseIntent(made.said.text, made.said.locale).kind === 'affirm');
  const discussion = new Set(asked ? [] : talk.parts?.filter(part => part.talkOnly).map(part => part.id));
  const corrects = correctsCard(result.acts, state.editFrom), reworked = !!made.unsettled && revises(result.edit?.command, state);
  const edit = !(givesUp && !instead) && !moved && !olderWords && sameCard && !state.hearing && (asked || !made.talkOnly && !wonders) && !made.supersededEdit &&
    !(made.refusal && wire.now.length === 1 && !givesUp && !corrects && !revises(result.edit?.command, state)) &&
    eligibleEdit(result, { ...wire, rev: result.rev, now: wire.now.filter(turn => !discussion.has(turn.id)) });
  const valid = edit && safe(JSON.stringify(edit)) && (edit.evidence.targets ?? []).every(target =>
    target.kind === 'node' ? known(target.id) : board.edges?.some(edge => edge.id === target.id));
  // Whatever the model says of it then, it is not done. What it says to a remark is told all the same.
  const remark = result.acts.length > 0 && result.acts.every(({ act }) => act !== 'command' && act !== 'correct');
  const refused = made.refusal && !valid && !givesUp && !(clarification && corrects) && wire.now.length === 1 ? [remark && reply, made.refusal].filter(Boolean).join(' ') : undefined;
  const keptMemo = keptBodies(talk.parts?.filter(part => now.has(part.id)) ?? [], board).length > 0;
  const answer: SubmarineContextResult = {
    kind: valid ? 'propose' : clarification && !refused ? 'clarify' : 'answer',
    text: refused ?? [
      text, ...(presented?.map(option => option.number + '. ' + option.title) ?? []),
      keptMemo ? valid ? KEPT_MEMO : KEPT_MEMO + ' ' + ASK_OF_MEMO : undefined,
      (moved || olderWords) && result.edit ? '보드가 바뀌어 제안을 넣지 않았습니다.' : undefined,
      // The model may say that it changed something. The card that waits is still the old one.
      !givesUp && !moved && !olderWords && result.edit && !valid && state.phase === 'preview' && (wonders || wire.now.some(turn => discussion.has(turn.id)))
        ? '지금 미리보기는 바꾸지 않았습니다. 바꾸려면 대상과 이름을 넣어 다시 말해 주세요.' : undefined,
      // The model may say that it is about to put it there. Without a card that has to be told.
      !givesUp && !moved && !olderWords && result.edit && !valid && !clarification && (made.talkOnly || wonders) && state.phase === 'idle' ? offered && safe(JSON.stringify(result.edit)) ? onlyAsked(result.edit.command, board) : ONLY_ASKED : undefined,
      givesUp && result.edit && !valid && !clarification ? '새로 말한 것은 넣지 않았습니다. 넣으려면 대상과 이름을 넣어 다시 말해 주세요.' : undefined,
      wire.now.length > 1 && !givesUp ? talk.parts?.find(part => part.refusal && now.has(part.id) && !result.acts.some(({ id, act }) => id === part.id && act === 'correct'))?.refusal : undefined,
      givesUp && valid && mayBeSaved(state) ? '앞의 것은 이미 저장하고 있어 취소하지 못했습니다.' : undefined,
      // Turned down before it was asked about. The model saw neither a cancellation nor what to change.
      !givesUp && !valid && !clarification && made.objected && !made.mark && state.phase === 'retarget' ? HOW_ON : undefined,
    ].filter(Boolean).join('\n'),
    focus, model: result.model, tier: result.tier, elapsedMs: result.elapsedMs,
    ...(valid && edit && { command: edit.command, evidence: edit.evidence }), ...(presented?.length && !refused && { options: presented }),
  };
  // "그리고" may join a name and a place of the same card. When the model calls it a correction, it is not one thing more.
  const more = made.more && !givesUp && !(state.phase === 'preview' && (corrects || reworked));
  // What was asked for last is what goes, and what comes instead takes its place.
  const mark = made.mark ?? (givesUp && state.behind ? state.queue?.at(-1)?.mark : undefined);
  const answeredTurn = reasoned(state, answer, valid ? { ...talk, ask: { ...made, talkOnly: false, more, ...(mark && { mark }) } } : talk, board, refused ?? ledgerText);
  const replaced = !!valid && (answeredTurn.state.epoch !== state.epoch || answeredTurn.state.queue !== state.queue);
  const next = givesUp && !replaced ? givenUp(answeredTurn, valid ? answeredTurn.state.say : answer.text, made.mark, board, !!answeredTurn.state.talk?.open) : answeredTurn;
  const kept = next.state.talk;
  if (!kept) return next;
  let d = kept.dialogue;
  if (result.notes?.base === wire.v) {
    const fresh = (id?: string) => id === undefined
      ? !talk.dialogue.notes.some(note => note.v > wire.v)
      : talk.dialogue.notes.some(note => note.id === id && note.v <= wire.v);
    const ops = result.notes.ops.filter(op => fresh('note' in op ? op.note : undefined)
      && op.from.every(id => now.has(id)) && safe(JSON.stringify(op))).map(op =>
      'nodes' in op ? { ...op, nodes: op.nodes.filter(known) } : op);
    d = applyNotes(d, { base: d.v, ops }).dialogue;
  }
  const preview = next.effects.some(effect => effect.type === 'propose');
  const lastAnswer = d.answers.at(-1);
  const discussedList = !moved && !olderWords && sameCard && !made.objected && !made.supersededEdit && event.list && lastAnswer &&
    !result.ask && !result.edit && !result.restore && !presented?.length && lastAnswer.to.some(id => made.to.includes(id))
    ? { id: event.list, answer: lastAnswer.id } : undefined;
  return only({
    ...next.state, ...(preview && { choiceList: event.list }),
    talk: { ...kept, dialogue: d, discussedList, facts: facts.map(fact => fact.text), factsRev: board.rev ?? 0, assumptions },
  }, next.effects);
}

/** Whether the words that gave up the card also told of something else: a name or a node that the card does not have. */
function brings(command: SubmarineContextCommand | undefined, state: Turn, said: Utterance, board: BoardView): boolean {
  const found = command && draftOf(command, board);
  if (!found || !('draft' in found)) return false;
  const old = state.draft, had = (names: string[], name: string) => names.some(item => plain(item) === plain(name));
  const titles = titlesOf(found.draft).filter(title => !old || !had(titlesOf(old), title));
  const nodes = aimed(found.draft).filter(id => !old || !aimed(old).includes(id));
  return [...titles, ...nodes.map(id => board.nodes.find(node => node.id === id)?.title ?? '')].some(name => !!plain(name) && plain(said.text).includes(plain(name))) ||
    nodes.some(id => pointSources(said, board).includes(id));
}

/** Whether the edit is the very one that the last answer offered: every name in it was told there. A question about the offer that asks what or why is no yes. */
function takesUp(command: AgentCommand | undefined, wire: SubmarineDialogueRequest, board: BoardView): boolean {
  const last = wire.before.at(-1);
  if (!command || !last || !('to' in last) || last.rev !== wire.rev || wire.stopped?.open || ASKED_FOR.test(wire.now[0].text)) return false;
  const title = (id: string) => board.nodes.find(node => node.id === id)?.title ?? '';
  const names = command.type === 'plan' ? command.steps.flatMap(edit => 'title' in edit ? [edit.title] : []) :
    command.type === 'connect' ? [title(command.source), title(command.target)] : 'title' in command ? [command.title] : [];
  return names.length > 0 && names.every(name => !!plain(name) && plain(last.text).includes(plain(name)));
}

const ONLY_ASKED = '물어보신 말이라 보드는 바꾸지 않았습니다. 하려면 “그렇게 해 줘”라고 말해 주세요.';
const SHOW_AGAIN = '멈춘 제안을 다시 보여 드릴까요? 보려면 “응”이나 “그 제안 다시 보여 줘”라고 말해 주세요.';
/** The same, and the yes is asked for by what would be shown. */
const onlyAsked = (command: AgentCommand, board: BoardView) => '물어보신 말이라 보드는 바꾸지 않았습니다. 제안은 ' + describe(command, id => options(board, [id])[0]?.title ?? '새 노드') + '입니다. 보여 드릴까요? 그러려면 “그렇게 해 줘”라고 말해 주세요.';
const HOW_ON = '앞의 미리보기는 멈춰 두었습니다. 바꿀 대상과 이름을 넣어 다시 말하거나, 그만두려면 “취소”라고 말해 주세요.';
/** The model read in the words that the proposal is given up, and quoted them. What was asked for last is what goes, as with "취소". */
function givenUp(done: Step, text: string, mark: string | undefined, board: BoardView, asks: boolean): Step {
  const { state } = done, talk = state.talk!;
  const waiting = state.queue?.find(item => item.mark === mark) ?? (state.behind ? state.queue?.at(-1) : undefined);
  if (waiting) {
    const queue = state.queue!.filter(item => item !== waiting), next: Turn = { ...voiced(state, text + ' 이어서 할 일에서 지웠습니다. 지금 미리보기는 그대로입니다.', []), queue };
    if (!queue.length) delete next.queue;
    delete next.behind;
    return only(next, done.effects);
  }
  if (mayBeSaved(state)) return only(voiced(state, text + ' 이미 저장하고 있어 취소하지 못했습니다. 저장된 뒤에는 “방금 것 되돌려 줘”라고 말해 주세요.', []), done.effects);
  // What is asked along with it is about what comes instead, so the answer to that still counts.
  const next = cancel(state, board), kept = { ...record(state, next.state, talk, board), open: asks };
  // Should it have been read wrongly, the same card can be asked for again.
  const stoppedCard = next.state.phase === 'idle' && (visible(state) || heldBack(state)) ? cardToRestore(state, board) : undefined;
  return only({ ...next.state, talk: { ...kept, ...(stoppedCard && { stoppedCard }) }, say: (asks ? [next.state.say, text] : [text, next.state.say]).join(' ') }, [...done.effects, ...next.effects]);
}

/** Whether an edit answers what was asked here, or is the shown one at another place or with another name. */
function revises(command: AgentCommand | undefined, { phase, draft, behind }: Turn): boolean {
  if (behind || !command) return false;
  // Asked here which one, or where: what the model made of the answer is the answer.
  if (phase === 'asking') return true;
  if (phase === 'preview' && draft?.kind === 'rename') return command.type === 'rename' && command.id === draft.target;
  if (phase !== 'preview' || !making(draft) || !draft.title || (command.type !== 'add' && command.type !== 'insert')) return false;
  const shown = commandOf(draft);
  if (plain(command.title) === plain(draft.title)) return true;
  return command.type === 'insert' ? shown?.type === 'insert' && shown.edge === command.edge
    : shown?.type === 'add' && shown.kind === command.kind && shown.after === command.after && shown.near === command.near;
}

/** The card that was shown and held afterwards, without the button being able to save it. */
const heldBack = (state: Turn) => state.phase === 'retarget' && !state.correction && !!state.proposal;
/** After an answer that brought no new card: what the words may have been against waits for a clear one. The proof stays with the server, so the next words can still be about it. */
function holdDisputed(before: Turn, done: Step, reply: Extract<TurnEvent, { type: 'conversed' | 'reasoned' | 'reasonFailed' }>, board: BoardView): Step {
  const { state } = done, made = before.talk?.ask, { draft } = state;
  // It was not sure that this was one thing more. Without an answer, or with a new step and no word on what becomes of the card, the button must not save it.
  const added = state.queue !== before.queue ? state.queue?.at(-1) : undefined, doubtful = !!made?.unsettled && (reply.type === 'reasonFailed' || !!added && added.draft.kind !== 'note');
  if (!made || state.talk?.ask || made.mark || made.more && !doubtful && !(reply.type === 'conversed' && correctsCard(reply.result.acts, state.editFrom)) || made.epoch !== state.epoch || before.epoch !== state.epoch || !draft || state.behind && !doubtful || state.unsure
    || (state.phase !== 'preview' && state.phase !== 'proposing') || state.queue !== before.queue && !doubtful || state.proposal !== before.proposal || correctsConsultation(before, made.said, board)) return done;
  const result = reply.type === 'conversed' ? reply.result : undefined;
  const asks = reply.type === 'conversed' ? !!reply.result.ask : reply.type === 'reasoned' && reply.result.kind === 'clarify';
  if (!doubtful && !(result && asksForAnother(result, made.said, draft, board)) && !disputesCard(made.said, { titles: titlesOf(draft), nodes: aimed(draft), from: state.editFrom },
    { acts: result?.acts ?? [], asks, failed: reply.type === 'reasonFailed' }, board)) return done;
  const text = [state.phase === 'proposing' ? state.notice : state.say, asks || result?.edit ? '앞의 미리보기는 멈춰 두었습니다.' : HOW_ON].filter(Boolean).join(' ');
  const held = ask(state, draft, 'near', { ask: text, options: [] }, board, true, { slot: undefined, rejected: true, proposal: state.proposal, talk: state.talk, point: state.point });
  return only(held.state, done.effects);
}

/** Whether words that end like a question got an edit that is not the shown card, or asked for one politely and got a question about another. Until the yes to it, the button must not save the old one. */
function asksForAnother({ acts, ask, edit }: SubmarineDialogueResult, said: Utterance, draft: Draft, board: BoardView): boolean {
  if (!said.text.trim().endsWith('?') || !acts.some(({ act }) => act === 'supplement' || act === 'correct')) return false;
  const names = [...titlesOf(draft), ...aimed(draft).map(id => board.nodes.find(node => node.id === id)?.title ?? '')].map(plain);
  if (ask && directs(plainly(said.text))) return !names.every(name => plain(ask.text).includes(name));
  const found = edit && draftOf(edit.command, board);
  return !!found && 'draft' in found && JSON.stringify(commandOf(found.draft)) !== JSON.stringify(commandOf(draft));
}

function cardCorrection(state: Turn, talk: Talk, board: BoardView, text: string): 'name' | 'choice' | undefined {
  if (!talk.model || state.localWork || state.behind || state.unsure || !directs(text)) return;
  const shown = state.phase === 'preview' && !!state.proposal && board.rev === state.proposal.base_rev;
  const named = shown || (heldBack(state) && board.rev === state.proposal!.base_rev) || (state.phase === 'proposing' && making(state.draft));
  if (named && /(?:이름|제목)\s*만\s*(?:바꿔|바꾸|고쳐|고치|수정|변경)/u.test(text)) return 'name';
  if (shown && objects(text) && /(?:[첫두세네]\s*번째|[1-9]\d?\s*번)/u.test(text)) return 'choice';
}

function localPlacement(state: Turn, event: Extract<TurnEvent, { type: 'utterance' }>, talk: Talk, board: BoardView, raw: Utterance): Step | undefined {
  const choice = placeChoice(state, raw, board);
  if (!choice) return;
  const made = draftOf(choice.command, board);
  if (!('draft' in made) || made.draft.kind !== 'insert') return;
  const nodes = [choice.command.source, choice.command.target];
  const recorded = recordFinal(talk.dialogue, raw.text, nodes, board.rev ?? 0, 'settled');
  const noted = speechHistory({ ...talk, dialogue: recorded.dialogue }, recorded.to);
  const from = [...new Set([...choice.from, ...recorded.to])];
  const prepared = propose({ ...clean(state, event), editFrom: from, localWork: undefined }, made.draft, board);
  return only({ ...prepared.state, talk: record(state, prepared.state, noted, board) }, prepared.effects);
}

const sentences = new Intl.Segmenter('ko', { granularity: 'sentence' });
const numberWords = new Set('한 하나 두 둘 세 셋 네 넷 다섯 여섯 일곱 여덟 아홉 열 스무 스물 일 이 삼 사 오 육 칠 팔 구 십 백 천 만'.split(' '));
const numeric = (word: string) => numberWords.has(word) || (word !== '' && Number.isFinite(Number(word)));

const measuredTopics = new Set(['수량', '인원', '배송', '배송 기간', '납기', '기간', '시간',
  '대기 시간', '작업 시간', '두께', '길이', '비용', '예산']
  .flatMap(topic => ['은', '는', '이', '가'].map(particle => topic + particle)));

function digitPrefix(word: string): string {
  let end = 0;
  for (const character of word) {
    if (character < '0' || character > '9') break;
    end++;
  }
  return word.slice(0, end);
}

/** Require an explicit condition topic and two values measured in the same unit. */
function measuredCorrection(text: string): string[] | undefined {
  const words = controlText(text.trim()).split(' ').filter(Boolean);
  const change = words.indexOf('말고');
  if (change < 2) return;
  const oldToken = words[change - 1], oldPrefix = digitPrefix(oldToken);
  const attached = !!oldPrefix && ['명', '분', '시간', '일', '개'].includes(oldToken.slice(oldPrefix.length));
  const labelEnd = change - (attached ? 1 : 2);
  if (!measuredTopics.has(words.slice(refusalLength(text), labelEnd).join(' '))) return;
  const old = attached ? oldPrefix : words[change - 2];
  const unit = attached ? oldToken.slice(oldPrefix.length) : oldToken;
  if (!numeric(old) || unit === '번') return;
  const nextToken = words[change + 1];
  if (!nextToken) return;
  const nextPrefix = digitPrefix(nextToken);
  const nextAttached = !!nextPrefix && nextPrefix !== nextToken;
  const next = nextAttached ? nextPrefix : nextToken;
  const measurement = nextAttached ? nextToken.slice(nextPrefix.length) : words[change + 2];
  if (numeric(next) && ['', '야', '이야', '예요', '이에요', '로', '으로'].some(ending => measurement === unit + ending)) {
    return [old, next, old + unit, next + unit];
  }
}

/** An announced correction of a discussion can restate a need without asking for a node. */
function restatesNeed(said: Utterance, intent: Intent): boolean {
  if (intent.kind !== 'after' || !intent.loose || intent.target.type !== 'context') return false;
  const clauses = [...sentences.segment(said.text)].map(({ segment }) => segment.trim());
  return clauses.length > 1 && objects(clauses[0]) && parseIntent(clauses[0]).kind === 'talk'
    && ['필요해', '필요해요', '필요합니다', '필요하다'].includes(controlText(clauses.at(-1)!).split(' ').at(-1) ?? '');
}

/** A name for what is shown that ends in a place next to a node of the board: "상태 기록, 자리는 정리 뒤로". Which words are the name is for the model to say. */
function placeInName(intent: Intent, board: BoardView): boolean {
  if (intent.kind !== 'rename' || intent.target.type !== 'context') return false;
  const words = intent.title.split(' ');
  return words.some((_, at) => {
    const place = at > 0 && parseIntent('아니 ' + words.slice(at).join(' ') + '에');
    const refs = !place ? [] : place.kind === 'correct' && place.to ? [place.to] : place.kind === 'ask' && place.bare && place.open ? refsOf(place.open).map(([, ref]) => ref) : [];
    return refs.length > 0 && refs.every(ref => ref.type === 'name' && board.nodes.some(node => plain(node.title) === plain(ref.text)));
  });
}

/** Resolve card and board references before treating a correction as consultation. */
function correctsConsultation(state: Turn, said: Utterance, board: BoardView): boolean {
  const intent = parseIntent(said.text, said.locale);
  if (state.phase === 'idle' && restatesNeed(said, intent) && !pointSources(said, board).length) return true;
  if (intent.kind !== 'correct' || intent.slot || intent.to?.type !== 'name' || pointSources(said, board).length) return false;
  const old = intent.not;
  if (old && old.type !== 'name') return false;
  const measured = state.phase === 'idle' ? [] : measuredCorrection(said.text);
  if (!measured || (state.phase !== 'idle' && !old)) return false;
  const titles = state.draft ? titlesOf(state.draft) : [];
  if (swapped(titles, said.text)) return false;
  const names = new Set([...titles, ...state.options.map(option => option.title)].map(plain));
  const refs = [intent.to.text, ...(old ? [old.text] : []), ...measured];
  return refs.every(text => {
    const found = byName(text, board, []);
    return !('id' in found) && !found.options.length && !names.has(plain(text)) && !inQuotes(text, said.text);
  });
}

/** The whole sentence turns down the one card there is. More to say, another node or a list of work is not that clear. */
const refusesCard = (state: Turn, said: Utterance, board: BoardView): boolean => !!state.draft && (['preview', 'proposing'].includes(state.phase) || heldBack(state)) && !state.queue && !state.behind && !mayBeSaved(state) &&
  said.board === board.id && !pointSources(said, board).length && turnsDown(said.text, state.draft.kind, titlesOf(state.draft).filter(title => !board.nodes.some(node => plain(node.title) === plain(title))), said.locale);

/** Whether the words turn down what was said before them. "잠깐" only waits. */
const declines = (intent: Intent, text: string, locale?: Utterance['locale']) => intent.kind === 'wait' ? !!intent.no : intent.kind === 'talk' && intent.why === 'negated' && !intent.keeps || (usesCommands(locale) ? objects(text, locale) : rejects(text));

function spoken(state: Turn, event: Extract<TurnEvent, { type: 'utterance' }>, talk: Talk, board: BoardView): Step {
  const { half } = state, now = event.utterance, typed = event.hearing === undefined;
  const raw: Utterance = { ...now, text: now.spoken ?? now.text };
  const intent = parseIntent(now.text, now.locale);
  const hasWaitingSpeech = !!talk.ask || !!talk.next || !!talk.halfTo?.length;
  const speechControl = conversationControl(raw.text, raw.locale);
  const stopConsultation = speechControl === 'stop' && (hasWaitingSpeech || intent.kind !== 'stop');
  const canCancelWords = hasWaitingSpeech && state.phase === 'idle' && !state.doubt;
  const combined = stopConsultation || canCancelWords ? speechControl : undefined;
  const refused = !!talk.model && !half && refusesCard(state, raw, board);
  if (hasWaitingSpeech && speechControl === 'clarify' && !refused) {
    const text = '취소할 질문인지, 답을 멈출지만 확인해 주세요.';
    const kept = clean(state, event);
    return state.phase === 'idle' ? tell(kept, text) : only({ ...kept, notice: text });
  }
  const controlIntent = refused ? 'cancel' : combined ?? intent.kind;
  if (controlIntent === 'stop' || controlIntent === 'cancel') {
    // A consultation stop can leave an edit waiting. A literal board stop still interrupts it.
    const consultationOnly = !refused && combined && (intent.kind !== 'stop' || state.phase === 'idle');
    // With no answer to stop it was said of the card, and so it was when it turns something down. Then the button must not save it.
    const opposed = consultationOnly && (state.phase === 'preview' || state.phase === 'proposing') && !mayBeSaved(state) && (!hasWaitingSpeech || objects(raw.text, raw.locale));
    const done = opposed ? wait(clean(state, event), true, now, board) : consultationOnly ? only(clean(state, event)) : refused ? cancel(clean(state, event), board) : act(state, event, board);
    // What was turned down in a sentence of its own is part of the talk.
    const heard = refused ? recordFinal(talk.dialogue, raw.text, [], board.rev ?? 0, 'settled') : undefined;
    const told = heard ? speechHistory({ ...talk, dialogue: heard.dialogue }, heard.to) : talk;
    const memory = consultationOnly && state.phase !== 'idle' ? forget(talk, controlIntent) : stoppedTalk(state, told, board, controlIntent);
    const next = record(state, done.state, memory, board);
    if (speechControl === 'stop' && intent.kind !== 'stop' && !hasWaitingSpeech
      && [...sentences.segment(raw.text)].length === 1 && !raw.text.includes(',') && !raw.text.includes('\n')) {
      next.dialogue = { ...recordSaid(next.dialogue, {
        text: raw.text, rev: board.rev ?? 0, allowed: false, state: 'settled',
      }), notes: next.dialogue.notes };
    }
    delete next.open;
    delete next.byModel;
    const closed = { ...done.state, talk: next };
    delete closed.half;
    if (consultationOnly || (hasWaitingSpeech && state.phase === 'idle')) {
      const text = '답을 멈췄습니다. 취소한 말은 보내지 않습니다.';
      if (state.phase === 'idle') closed.say = text;
      else {
        if (!opposed) closed.notice = text;
        if (closed.say === thinking) closed.say = closed.proposal?.summary ?? '';
      }
      delete closed.point;
    }
    return only(closed, talk.ask ? [...done.effects, { type: 'forget' }] : done.effects);
  }

  const control = controlText(raw.text);
  const last = talk.dialogue.said.at(-1);
  const lastWasStopped = last?.state === 'stopped' && talk.stoppedTo?.includes(last.id);
  if (!talk.model && talk.stoppedTo?.length && RESTORE_WORDS.has(control) && (control !== '다시 답해 줘' || lastWasStopped)) {
    return restoreQuestion(clean(state, event), talk, board, now.to);
  }
  if (talk.model && talk.stoppedCard && (control === '그 제안 다시 보여 줘' || awaitsCard(state, talk, board) && wantsCard(raw.text))) return restoreCard(clean(state, event), talk, board);
  if (talk.model) {
    const local = localDialogue(state, event, talk, board, raw);
    if (local) return local;
    if (!usesCommands(raw.locale)) {
      const placed = localPlacement(state, event, talk, board, raw);
      if (placed) return placed;
    }
  }
  const merged = typed ? now : whole(state, now, text => parseIntent(text, now.locale));
  const correcting = cardCorrection(state, talk, board, raw.text);
  const condition = !!talk.model && !correcting && correctsConsultation(state, merged, board);
  const crowded = !!talk.model && placeInName(parseIntent(merged.text, merged.locale), board);
  let done = condition || crowded ? only(clean(state, event)) : act(state, event, board);
  const stands = (id: string) => board.nodes.some(node => node.id === id);
  const focus = pointedAt(now, past(state)).filter(stands);
  const followUp = talk.model && talk.byModel && /^(?:그\s*다음(?:은|엔)?|그럼\s*다음은|그\s*뒤에는)$/u.test(control);
  const naming = state.correction?.kind === 'name' && talk.open && !onlyTalks(raw.text, raw.locale) &&
    (intent.kind === 'rename' || intent.kind === 'correct' || (intent.kind === 'talk' && intent.why === 'unknown'));
  const restoring = talk.model && RESTORE_WORDS.has(control) && talk.stoppedTo?.length;
  const { refusal, unsettled } = besideCard(state, talk, intent, merged, done, board);
  const kept = !followUp && !restoring && !refusal && !unsettled && !correcting && !naming && !condition && !crowded && (settledHere(state, merged, done, talk, board) ||
    (!talk.model && localQuotes(done.state.say, done.state.point ?? [], board).length > 0));
  const joins = !!half && !typed && half.board === now.board && now.from - half.to <= PAUSE && (!kept || merged !== now);
  const halfTo = talk.halfTo ?? [];
  const oldIds = new Set(halfTo);
  if (halfTo.length && !joins) {
    talk = speechHistory(finishSpeech(talk, halfTo, 'settled'), halfTo, half?.text);
    talk = { ...talk, halfTo: undefined, parts: talk.parts?.filter(part => !oldIds.has(part.id)) };
  }
  const joined: Utterance = joins ? { ...raw, text: half.text + ' ' + raw.text, from: half.from, pointing: [...half.pointing, ...now.pointing] } : raw;
  const pairsFocus = talk.model ? pointSources(raw, board).filter(stands) : [];
  const recorded = recordFinal(talk.dialogue, raw.text, [...new Set([...focus, ...pairsFocus])], board.rev ?? 0, kept ? 'settled' : undefined);
  talk = { ...talk, dialogue: recorded.dialogue };
  const to = joins ? [...halfTo, ...recorded.to] : recorded.to;
  if (kept) {
    if (talk.model) done = only(sourceEdit(state, done.state, to), done.effects);
    const over = !!talk.ask && ((intent.kind === 'wait' && !talk.ask.talkOnly) || (objects(now.text, now.locale) && done.state.epoch !== state.epoch && intent.kind !== 'wait'));
    // The words of an answer to an earlier question may still come. An edit in it was turned down before it was there.
    const late = !!talk.ask && !over && declines(intent, now.text, now.locale);
    let next = over ? answeredSpeech(talk, talk.ask!) : late ? { ...talk, ask: { ...talk.ask!, supersededEdit: true as const } } : talk;
    next = speechHistory(finishSpeech(next, to, 'settled'), to, joined.text, focus);
    next = { ...next, halfTo: undefined, parts: next.parts?.filter(part => !oldIds.has(part.id)) };
    const lines = next.history;
    next = record(state, done.state, next, board);
    if (next.history === lines && done.state.phase !== 'proposing' && done.state.say) {
      const quoted = localQuotes(done.state.say, done.state.point ?? [], board);
      const share = !quoted.length && shareableAnswer(state, talk, done.state.say);
      if (share || quoted.length || talk.model) {
        next = { ...next, dialogue: { ...recordAnswer(next.dialogue, { to, text: done.state.say, nodes: done.state.point, rev: board.rev ?? 0, ...(!share && { quoted }) }), notes: next.dialogue.notes } };
      }
      if (share) {
        next = remember(next, 'assistant', done.state.say, done.state.point, undefined, undefined, to);
        if (done.state.phase === 'asking' || done.state.phase === 'retarget') next = listed(next, offered(done.state.options, board), done.state.point, to);
      }
    }
    // A breath, or something that is refused, does not answer what the model asked.
    const same = done.state.epoch === state.epoch && done.state.queue === state.queue;
    if (intent.kind === 'wait' && over && talk.ask?.objected) next.open = true;
    if (!same && intent.kind !== 'wait') delete next.open;
    if (!same || (talk.model && asked(state, intent, merged, board))) delete next.byModel;
    const effects = over ? [...done.effects, { type: 'forget' } as Effect] : done.effects;
    return only({ ...done.state, talk: nextAsk(next), ...(over && !done.state.say && { say: say.stopped }) }, effects);
  }
  const base = clean(state, event);
  delete base.half;
  delete base.paused;
  delete base.told;
  const about = parseIntent(joined.text, joined.locale);
  // Whether an answer to the model, or words about a held card, ask for an edit is for the model to say.
  const asks = onlyTalks(joined.text, joined.locale), talkOnly = (condition && !answersModel(talk)) || recorded.to.length > 1 || (!refusal && !unsettled && !directs(joined.text, joined.locale) && (answersModel(talk) || heldBack(state) ? joined.text.trim().endsWith('?') : asks || !(talk.open || about.kind === 'affirm' || objects(joined.text, joined.locale))));
  const objected = !!correcting || !talkOnly && !asks && !state.behind && (state.phase === 'preview' || state.phase === 'proposing') &&
    (crowded || objects(joined.text, joined.locale) || about.kind === 'correct' || (about.kind === 'talk' && about.why === 'negated') || (['ask', 'rename'].includes(about.kind) && /바꿔|바꾸|고쳐|고치|수정|변경/.test(joined.text)));
  // Before anything is worked out: what was objected to can no longer be confirmed.
  const waiting = !condition && state.behind && objects(joined.text, joined.locale) ? state.queue?.at(-1) : undefined;
  const pending = pendingCard(state, board, waiting);
  const held = objected ? ask(base, state.draft!, 'near', { ask: thinking, options: [] }, board, true, { slot: undefined, rejected: true }) : only(base);
  if (correcting) {
    held.state = { ...held.state, correction: { kind: correcting, from: to, ...(!state.proposal && { awaits: state.epoch }) } };
  } else if (naming && state.correction) {
    held.state = { ...held.state, correction: { ...state.correction, from: [...state.correction.from, ...to] } };
  } else if (objected && talk.model && state.phase === 'proposing' && making(state.draft) && !state.localWork) {
    held.state = { ...held.state, correction: { kind: 'card', from: to, awaits: state.epoch } };
  }
  const meta = { said: joined, talkOnly, objected, more: !condition && (!!unsettled || oneMore(joined.text, board)), unsettled, refusal, ...(waiting && { mark: waiting.mark }), epoch: held.state.epoch, pending };
  const parts = [
    ...talk.parts?.map(part => joins && oldIds.has(part.id) ? { ...part, ...meta } : part) ?? [],
    ...recorded.to.map((id, index): SpeechPart => ({ ...meta, id, ...(talk.model && { pointed: raw }), join: index ? '' : joins ? ' ' : '\n' })),
  ];
  const next = record(state, held.state, { ...talk, parts, halfTo: undefined }, board);
  // "배식 앞에" is all of an answer to where. Read after "아니", it is only a place.
  const place = answersModel(talk) ? parseIntent('아니 ' + joined.text, joined.locale) : undefined;
  if (!typed && dangles(joined.text, joined.locale) && !(place?.kind === 'correct' && place.to || place?.kind === 'ask' && place.bare)) {
    const found = nextAsk({ ...next, halfTo: to });
    return only({ ...held.state, talk: found, half: joined, say: '‘' + joined.text.trim() + '’까지 들었습니다. 이어서 말해 주세요.' }, held.effects);
  }
  const before = talk.ask, all = bundle(next, parts);
  const working = { ...held.state, ...(talkOnly && held.state.phase !== 'idle' ? { notice: thinking } : { say: thinking }) };
  if (before && all && !talk.next && held.state.correction?.awaits === undefined && now.to - before.began < 12_000 && before.anew < 4 && all.to.includes(to.at(-1) ?? '')) return launch(working, next, { ...all, began: before.began, anew: before.anew + 1 }, board, held.effects);
  const correctsEdit = !talkOnly && !asks && (about.kind === 'correct' || objects(joined.text, joined.locale));
  if (before && (objected || waiting || (before.talkOnly ? !asks && declines(about, joined.text) : correctsEdit))) next.ask = { ...before, supersededEdit: true };
  const aim = focus.length ? focus : offeredNear(state, talk, joined, board) ?? mentioned(joined, board).ids;
  return only({ ...working, talk: nextAsk(next), ...(aim.length && { point: aim }) }, held.effects);
}

/** Whether something is pointed at while it is said, or a memo is spoken of. Then it may be about what is written there, and that is never followed. */
const showsContents = (state: Turn, said: Utterance, board: BoardView) => pointSources(said, board).length > 0 || pointedAt(said, { heard: past(state).heard }).length > 0 || FOLLOW_MEMO.test(said.text) ||
  mentioned(said, board).ids.some(id => { const node = board.nodes.find(item => item.id === id); return node?.kind === 'note' && !!node.body?.trim(); });

/** Words next to a card that were read here in one way, and may as well be a correction of that card: a verb of running, sending or deleting may only move it, and a name to write down need not be a memo.
 * With the model of the conversation allowed it tells which. Nothing is run, sent or deleted either way. */
function besideCard(state: Turn, talk: Talk, intent: Intent, said: Utterance, done: Step, board: BoardView): Pick<Ask, 'refusal' | 'unsettled'> {
  if (!talk.model || !state.draft || state.localWork || state.behind || mayBeSaved(state) || said.board !== board.id) return {};
  if (!['preview', 'proposing'].includes(state.phase) && !heldBack(state) || showsContents(state, said, board)) return {};
  // What sounds like a deletion may give up the card and say what comes instead.
  const many = several(state, said, board);
  if (many) return 'fail' in many && many.never ? { refusal: many.fail } : {};
  if (intent.kind === 'refuse') return intent.what === 'approve' ? {} : { refusal: intent.say };
  if (!isOrder(intent) || done.state.queue === state.queue) return {};
  // The order was taken for one thing more. It is not sure when it turns something down, when no memo was spoken of, or when more than the name of a node stands where one belongs.
  const loose = refsOf(intent).some(([, ref]) => ref.type === 'point' && !!ref.noun && !board.nodes.some(node => plain(node.title) === plain(ref.noun!)));
  const memo = intent.kind === 'note' && !['메모', '쪽지'].some(word => said.text.includes(word));
  return objects(said.text, said.locale) || memo || loose ? { unsettled: true } : {};
}

/** The one node of the choices just asked about that the board has next to the node that was named: "건조 뒤에 있는 거". Only shown while the model answers. */
function offeredNear(state: Turn, talk: Talk, said: Utterance, board: BoardView): string[] | undefined {
  const latest = talk.open ? talk.events.findLast(event => event.kind !== 'said') : undefined;
  if (latest?.kind !== 'listed') return;
  const choices = new Set(latest.items.flatMap(({ target }) => target?.kind === 'node' ? [target.id] : []));
  const { ids } = mentioned(said, board);
  if (choices.size < 2 || ids.length !== 1 || choices.has(ids[0])) return;
  const next = answerBoard(said, board, progress(state))?.nodes.filter(id => choices.has(id));
  return next?.length === 1 ? next : undefined;
}

/** Without the words that were just dealt with. */
function clean(state: Turn, event: Extract<TurnEvent, { type: 'utterance' }>): Turn {
  const next = { ...state };
  if (event.hearing !== undefined) { delete next.hearing; delete next.live; delete next.revision; }
  delete next.point;
  delete next.notice;
  delete next.contextHint;
  return next;
}

/** Puts an answer next to a card that is on its way, or in place of the last words. */
function voiced(state: Turn, text: string, nodes: string[]): Turn {
  const { told: _, ...next } = state;
  return { ...next, ...(state.phase === 'proposing' || state.phase === 'applying' || state.unsure ? { notice: text } : { say: text }), ...(state.phase !== 'proposing' && state.phase !== 'applying' && nodes.length && { point: nodes }),
    ...(state.phase === 'idle' && nodes.length === 1 && { last: nodes[0] }) };
}

/** The place the words say, when the model put the step somewhere else: at the other side, on another line, or on another node than the one that was named, pointed at or spoken of last. Neither is taken: the user is asked. */
function strayed(draft: Extract<Draft, { kind: 'insert' | 'after' }>, said: Utterance, board: BoardView, past: Past): Draft | undefined {
  const { title } = draft, [start, end] = draft.kind === 'insert' ? [draft.line!.source, draft.line!.target] : [draft.target], intent = parseIntent(usesCommands(said.locale) ? said.text : reading(said.text, board), said.locale), order = intent.kind === 'ask' ? intent.open : intent;
  const wish = branchWish(said.text), branch = wish !== undefined && { branch: wish };
  if (order && (order.kind === 'after' || order.kind === 'before' || order.kind === 'insert') && !('loose' in order)) {
    const ends = order.kind === 'insert' ? order.between.pair ? [] : endsOf(order.between, said, board, past).map(([, found]) => found) : order.target.type === 'context' ? [] : findAll([order.target], said, board, past);
    const [a, b] = ends.map(found => 'id' in found ? found.id : undefined);
    if (order.kind === 'insert' && a && b) {
      const directed = !order.between.pair && order.between.directed;
      return (directed ? start === a && end === b : [a, b].every(id => id === start || id === end)) ? undefined : { kind: 'insert', title, from: a, to: b, ...(directed && { directed }) };
    }
    if (order.kind !== 'insert' && a) {
      const meant: Draft = order.kind === 'after' ? { kind: 'after', title, target: a, ...branch } : { kind: 'before', title, target: a }, at = graphOf(board)?.nodes.get(a), others = (order.kind === 'after' ? at?.out : at?.in) ?? [];
      if ((order.kind === 'after' ? start : end) !== a) return meant;
      // One of several lines: which one has to have been said.
      const line = draft.kind === 'insert' ? others.find(item => item.id === draft.line!.edge) : undefined, name = line && options(board, [order.kind === 'after' ? line.target : line.source])[0]?.title.trim();
      return line && others.length > 1 && ![name, line.label?.trim()].some(word => word && plain(said.text).includes(plain(word))) ? meant : undefined;
    }
  }
  // Not read as an order here, but a node was named, and the model took none of it.
  const named = (title: string) => board.nodes.filter(node => plain(node.title) === plain(title)).length === 1;
  const ids = mentioned({ ...said, pointing: [] }, board).ids.filter(id => { const { title: name } = board.nodes.find(node => node.id === id)!; return named(name) && said.text.includes(name) && plain(name) !== plain(title); });
  if (/사이|중간|가운데/.test(said.text) && ids.length === 2) return ids.every(id => id === start || id === end) ? undefined : { kind: 'insert', title, from: ids[0], to: ids[1] };
  if (ids.length !== 1) return;
  const [id] = ids, name = board.nodes.find(node => node.id === id)!.title, rest = said.text.slice(said.text.indexOf(name) + name.length);
  if (/^\s*(?:노드|단계)?\s*(?:바로\s*)?(?:다음|뒤)에/.test(rest) && start !== id) return { kind: 'after', title, target: id, ...branch };
  if (/^\s*(?:노드|단계)?\s*(?:바로\s*)?앞에/.test(rest) && end !== id) return { kind: 'before', title, target: id };
}

/** What "그" may mean. The focus of what was said holds the last node in any case, so there only the words count. A node that was talked about after the last save comes before the one that was saved, so the model may take it. */
function spokenOf(state: Turn, talk: Talk, draft: Extract<Draft, { kind: 'insert' | 'after' }>, board: BoardView): Past {
  const all = past(state), saved = talk.events.findLastIndex(event => event.kind === 'saved' || event.kind === 'undone');
  const about = new Set(talk.events.slice(saved + 1).flatMap(event => event.kind !== 'said' && event.kind !== 'answered' ? [] : [...(event.kind === 'answered' ? event.focus : []), ...mentioned({ text: event.text, board: board.id, from: 0, to: 0, pointing: [] }, board).ids]));
  const ends = draft.kind === 'insert' ? [draft.line!.source, draft.line!.target] : [draft.target];
  if (!all.last || about.has(all.last) || !ends.some(id => id && about.has(id))) return all;
  const { last: _, near: _near, told: _told, ...rest } = all;
  return rest;
}

/** Both places to choose from: the one that was said first, then the one the model took. */
function places(meant: Draft, other: Draft, board: BoardView): { draft: Draft; ask: string; options: Option[] } {
  const at = place(meant, board), said: Option[] = at.options ?? ('line' in at.draft && at.draft.line ? lineOptions(board, [graphOf(board)!.edges.get(at.draft.line.edge)!]) :
    meant.kind === 'after' && meant.target ? [{ id: BRANCH, title: cite(options(board, [meant.target])[0].title, '', '') + ' 뒤에 이어 붙이기' }] : []);
  const line = 'line' in other && other.line ? graphOf(board)?.edges.get(other.line.edge) : undefined, all = [...said, ...(line && !said.some(({ id }) => id === line.id) ? lineOptions(board, [line]) : [])];
  return { draft: unplaced(meant), ask: '말씀하신 자리와 찾은 자리가 다릅니다. ' + (at.ask && !at.options?.length ? at.ask : all.length > 1 ? '어디에 넣을까요?' : '여기에 넣을까요?'), options: all };
}

function independentEdit(command: AgentCommand | undefined, made: Ask, board: BoardView): boolean {
  if (!command || !directs(made.said.text, made.said.locale)) return false;
  const text = made.said.text;
  const named = (id: string | undefined) => {
    const title = board.nodes.find(node => node.id === id)?.title;
    return !!title && board.nodes.filter(node => node.title === title).length === 1 && text.includes(title);
  };
  const newTitle = (title: string) => text.includes(title) && standsAlone(title, text);
  switch (command.type) {
    case 'add': return newTitle(command.title) && named(command.after ?? command.near);
    case 'insert': return newTitle(command.title) && named(command.source) && named(command.target);
    case 'rename': return newTitle(command.title) && named(command.id);
    case 'connect': return named(command.source) && named(command.target);
    default: return false;
  }
}

function reasoned(state: Turn, result: SubmarineContextResult, talk: Talk, board: BoardView, ledgerText?: string): Step {
  const made = talk.ask!, nodes = result.focus.filter(id => board.nodes.some(node => node.id === id));
  const base = { ...state };
  delete base.point;
  const memory = (text: string, local = false): Talk => {
    const answered = answeredSpeech(talk, made, ledgerText ?? text, nodes, local);
    const context = local ? answered : listed(remember(answered, 'assistant', text, nodes, undefined, undefined, made.to),
      result.kind === 'propose' ? [] : result.options ?? [], nodes, made.to);
    return { ...context, byModel: true, open: result.kind === 'clarify', by: { model: result.model, ...(result.tier && { tier: result.tier }), elapsedMs: result.elapsedMs } };
  };
  const speak = (text: string) => only({ ...voiced(base, text, nodes), talk: memory(text) });
  if (result.kind !== 'propose') return speak(result.text);
  if (made.supersededEdit) return only({ ...base, talk: answeredSpeech(talk, made) });
  if (made.talkOnly) return speak(result.text + ' ' + ONLY_ASKED);
  if (state.hearing) return only({ ...state, talk: { ...talk, ask: { ...made, ready: result } } });
  const ground = grounded(result, made, board);
  if (ground === 'moved') return unanswered(state, { type: 'reasonFailed', ask: made.id, code: 'conflict', message: say.moved }, talk, board);
  if (ground === 'no') return speak('답의 근거가 방금 하신 말과 달라 제안을 만들지 않았습니다. 대상과 이름을 넣어 다시 말해 주세요.');
  const found = draftOf(result.command, board);
  // The answer to this belongs to the talk as well.
  if ('ask' in found) { const next = speak(found.ask); return only({ ...next.state, talk: { ...next.state.talk!, open: true } }); }
  if (found.draft.kind === 'rename' && beyondName(parseIntent(made.said.text, made.said.locale), made.said, board, true)) return speak(NAME_ONLY);
  const after = found.draft.kind === 'after' && found.draft.target;
  // A line of its own next to one that is there has to be what the user asked for.
  const wish = made.texts.map(branchWish).filter(item => item !== undefined).at(-1), apart = after && wish, chosen: Draft = after && wish !== undefined ? { ...found.draft, branch: wish } as Draft : found.draft;
  // What was said by name and what the model made of it do not agree. Next to a card that waits it can only be told.
  const draft = chosen, meant = draft.kind === 'insert' || draft.kind === 'after' ? strayed(draft, made.said, board, spokenOf(state, talk, draft, board)) : undefined, beside = !!made.mark || (visible(state) && (state.epoch !== made.epoch || made.more));
  if (meant && beside) return speak('말씀하신 자리와 찾은 자리가 달라 넣지 않았습니다. 지금 미리보기를 확정하거나 취소한 뒤 다시 말해 주세요.');
  const told = after && wish === false ? '말씀하신 자리에 맞췄습니다.' : [result.text, found.note].filter(Boolean).join(' ');
  const previous = made.mark === undefined ? state.localWork : state.queue?.find(item => item.mark === made.mark)?.localWork ?? (made.mark === state.mark ? state.localWork : undefined);
  const revises = made.objected || made.mark !== undefined || state.phase === 'retarget' && state.epoch === made.epoch;
  const localWork: true | undefined = revises && previous && !independentEdit(result.command, made, board) ? true : undefined;
  const editFrom = state.correction || heldBack(state) ? [...new Set([...state.editFrom ?? [], ...state.correction?.from ?? [], ...made.to])] : made.to;
  const work = { ...base, localWork, ...(talk.model && { editFrom }) };
  if (meant || (after && !apart && !beside)) {
    const placed = meant ? places(meant, draft, board) : place(draft, board, wish === undefined);
    if (placed.ask !== undefined) { const step = ask(work, placed.draft, 'line', placed, board, false); return only({ ...step.state, talk: { ...listed(record(state, step.state, memory(placed.ask, localWork), board), localWork ? [] : offered(placed.options, board), [], made.to), open: false } }, step.effects); }
  }
  if (made.mark && state.queue?.some(item => item.mark === made.mark)) {
    return only({ ...voiced(base, told + ' 이어서 할 일을 고쳤습니다. 지금 미리보기는 그대로입니다.', []), queue: state.queue.map(item => item.mark === made.mark ? { ...item, draft, localWork, ...(talk.model && { from: made.to }) } : item), talk: memory(told, localWork) });
  }
  // Something newer is shown, or this is one thing more: it comes after the card.
  if (visible(state) && (state.epoch !== made.epoch || made.more || state.phase === 'applying' || state.unsure)) {
    const queue = state.queue ?? [];
    if (queue.length >= 5) return speak('이어서 할 일이 이미 5개입니다. 먼저 지금 미리보기를 확정하거나 취소해 주세요.');
    const waits = (state.waits ?? 0) + 1, text = told + ' 지금 미리보기 다음에 보여 드립니다.';
    return only({ ...voiced(base, text, []), waits, behind: true, queue: [...queue, { mark: '$' + waits, draft, localWork, ...(talk.model && { from: made.to }) }], talk: memory(told, localWork) });
  }
  const step = propose(work, draft, board), epoch = step.state.epoch;
  return only({ ...step.state, ...(epoch !== state.epoch && { say: told }), talk: { ...record(state, step.state, memory(told, localWork), board), word: { epoch, text: told } } }, step.effects);
}

function unanswered(state: Turn, event: Extract<TurnEvent, { type: 'reasonFailed' }>, talk: Talk, board: BoardView): Step {
  const made = talk.ask!;
  if (event.code === 'conflict' && !made.again && !made.supersededEdit) {
    // The board moved on while it was thinking. Asked once more about the board of now.
    if (talk.model) return launch(state, talk, { ...made, again: true }, board, []);
    const asks = (state.asks ?? 0) + 1, ask = { ...made, id: asks, again: true };
    return only({ ...state, asks, talk: { ...talk, ask } }, [{ type: 'reason', ask: asks, request: question(talk, ask, board, pendingCard(state, board, state.queue?.find(item => item.mark === made.mark))) }]);
  }
  const intent = parseIntent(made.said.text, made.said.locale), found = !talk.model && intent.kind === 'talk' && (intent.why === 'question' || intent.why === 'conditional') ? answerBoard(made.said, board, progress(state)) : undefined;
  const dialogueFailed = !!talk.model && event.code !== 'consent' && event.code !== 'disabled';
  const retained = dialogueFailed && talk.dialogue.said.some(turn => made.to.includes(turn.id) && sendable(turn));
  const reason = event.message || '문맥 모델이 답하지 못했습니다.';
  const text = made.refusal && made.to.length === 1 ? made.refusal : [
    found?.say, retained ? reason.replace(/\. 다시 말해 주세요\.$/u, '.') : reason,
    !found && '보드는 바꾸지 않았습니다.',
    !found && !dialogueFailed && '대상과 이름을 넣어 다시 말해 주세요.',
    !dialogueFailed && '하신 말은 남아 있습니다.',
    retained && '하신 말은 남아 있습니다. 이어서 말하면 함께 답합니다.',
  ].filter(Boolean).join(' '), base = { ...state };
  delete base.point;
  const next = voiced(base, text, found?.nodes ?? []);
  if (event.code === 'consent') delete next.talk;
  else {
    const quoted = found ? localQuotes(found.say, found.nodes, board) : [];
    const answer = found?.say && !quoted.length && shareableAnswer(state, talk, found.say) ? found.say : '답하지 못했습니다.';
    next.talk = remember(answeredSpeech(talk, made), 'assistant', answer, quoted.length ? [] : found?.nodes, undefined, undefined, made.to);
  }
  return only(next);
}

/** What waited behind a card and was objected to does not become a card by itself. It is held until the answer is there. */
function turnedDown(done: Step, talk: Talk, board: BoardView): Step {
  const { state } = done;
  if (!state.mark || (state.mark !== talk.ask?.mark && !talk.parts?.some(part => part.mark === state.mark)) || state.phase !== 'proposing' || !state.draft) return done;
  return only(ask(state, state.draft, 'near', { ask: thinking, options: [] }, board, true, { slot: undefined, rejected: true }).state, done.effects.filter(effect => effect.type !== 'propose'));
}

function withoutSpeechContext(state: Turn): Turn {
  const next = { ...state };
  for (const key of ['half', 'paused', 'last', 'near', 'told', 'point', 'heard', 'contextHint', 'unsentSpeech'] as const) delete next[key];
  return next;
}

/** What happens next is about this version of the board and this piece of work. */
function stamped(state: Turn, board: BoardView): Turn {
  const { talk } = state, rev = Math.max(board.rev ?? 0, state.saved?.board === board.id ? state.saved.rev : 0);
  if (!talk || (talk.at.rev === rev && talk.at.epoch === state.epoch)) return state;
  return { ...state, talk: { ...talk, at: { ...talk.at, rev, epoch: state.epoch } } };
}

/** A sentence is read by its places. The model still gets it as it was said. */
export function step(given: Turn, event: TurnEvent, open: BoardView): Step {
  if (event.type === 'utterance' && event.utterance.board === open.id &&
    (event.hearing === undefined || event.hearing === given.hearing) &&
    !(given.talk?.since !== undefined && event.utterance.from < given.talk.since) &&
    !event.utterance.pointing.some(item => item.board !== open.id && overlap(item, event.utterance.from - BEFORE, event.utterance.to))) {
    const parts = controlFollowUp(event.utterance);
    if (parts) {
      const first = happen(given, { ...event, utterance: parts[0] }, open);
      const next = step(first.state, { type: 'utterance', utterance: parts[1] }, open);
      return only(next.state, [...first.effects, ...next.effects]);
    }
  }
  if (event.type !== 'utterance' || event.utterance.board !== open.id || usesCommands(event.utterance.locale)) return happen(given, event, open);
  const { utterance } = event, text = reading(utterance.text, upToDate(open, given.saved));
  return happen(given, text === utterance.text ? event : { ...event, utterance: { ...utterance, text, spoken: utterance.text } }, open);
}
/** One event. With the model allowed, whatever is not settled here is asked of it with the talk so far. Without, everything is settled here. */
function happen(given: Turn, event: TurnEvent, open: BoardView): Step {
  let state = given;
  const board = upToDate(open, given.saved);
  const left: Effect[] = [];
  const leftDialogue = !!state.talk?.model && state.talk.board !== board.id;
  // What was added and spoken of belongs to the board it was on.
  if (state.saved && state.saved.board !== board.id) {
    state = { ...state };
    for (const key of ['saved', 'made', 'last', 'near', 'told', 'done'] as const) delete state[key];
  }
  // It was allowed for one board and one interval.
  if (state.talk && (state.talk.board !== board.id || (event.type === 'luna' && !event.on))) {
    if (state.talk.ask) left.push({ type: 'forget' });
    state = { ...withoutSpeechContext(state), say: event.type === 'luna' ? say.modelOff : state.talk.model ? '다른 보드로 이동해 대화를 닫았습니다.' : '' };
    delete state.talk;
  }
  if (event.type === 'luna') {
    if (!event.on) return only(withoutSpeechContext(state), left);
    if (state.talk) return only(state, left);
    const unsent = !!state.unsentSpeech || !!state.half || !!state.hearing;
    return only({
      ...withoutSpeechContext(state), say: unsent ? PRE_CONSENT_NOTICE : '',
      talk: beginTalk(board, state.epoch, event.at, event.model), editFrom: undefined,
      ...(state.draft && { localWork: true }),
      ...(state.queue && { queue: state.queue.map(item => ({ ...item, localWork: true, from: undefined })) }),
      ...(state.doubt && { doubt: { ...state.doubt, localWork: true, from: undefined } }),
    }, left);
  }
  state = stamped(state, board);
  const { talk, asks } = state;
  const currentFinal = event.type === 'utterance' && (event.hearing === undefined || event.hearing === state.hearing);
  const moved = currentFinal && (event.utterance.board !== board.id ||
    event.utterance.pointing.some(item => item.board !== board.id && overlap(item, event.utterance.from - BEFORE, event.utterance.to)));
  const beforeConsent = currentFinal && talk?.since !== undefined && event.utterance.from < talk.since;
  const answering = event.type === 'conversed' || event.type === 'reasoned' || event.type === 'reasonFailed' ? event : undefined;
  const settled = ((): Step => {
    if (event.type === 'conversed') return talk?.model && talk.ask?.id === event.ask
      ? conversed(state, event, talk, board) : only(state);
    if (event.type === 'withdrawSaid') return talk?.model ? withdrawSaid(state, talk, event.id, board) : only(state);
    if (event.type === 'forgetNote') {
      if (!talk?.model || !talk.dialogue.notes.some(note => note.id === event.id)) return only(state);
      const v = talk.dialogue.v + 1;
      return only({ ...state, talk: { ...talk, dialogue: { ...talk.dialogue, v, notes: talk.dialogue.notes.map(note =>
        note.id === event.id ? { id: note.id, kind: note.kind, state: 'dropped', text: '', quote: '', from: [], nodes: [], v } : note) } } });
    }
    if (event.type === 'reasoned' || event.type === 'reasonFailed') {
      if (!talk?.ask || talk.ask.id !== event.ask || (talk.model && event.type === 'reasoned')) return only(state);
      return event.type === 'reasoned' ? reasoned(state, event.result, talk, board) : unanswered(state, event, talk, board);
    }
    if (event.type === 'utterance' && (moved || beforeConsent)) {
      return tell(clean(state, event), moved ? say.moved : PRE_CONSENT_NOTICE);
    }
    if (event.type === 'restoreQuestion' || event.type === 'askAgain') return talk ? restoreQuestion(state, talk, board, state.heard ?? 0) : only(state);
    if (event.type === 'utterance' && !currentFinal) return only(state);
    if (!talk) {
      const done = act(state, event, board);
      if (event.type !== 'utterance' || !currentFinal) return done;
      const said = resumed(state, event.utterance);
      if (!leans(state, done, said, board)) return only({ ...done.state, unsentSpeech: true }, done.effects);
      const kept = { ...clean(state, event), unsentSpeech: true as const };
      delete kept.half;
      if (takesBack(said.text) && (state.phase === 'proposing' || state.phase === 'preview' || state.phase === 'retarget') && !mayBeSaved(state)) return unclear(kept, said, board);
      return only({ ...kept, say: '앞에서 한 말은 잇지 못합니다. 대상과 새 이름을 그대로 넣어 말해 주세요. 보드는 바꾸지 않았습니다.' });
    }
    if (event.type === 'utterance' && currentFinal) return spoken(state, event, talk, board);
    if (event.type === 'circle' && conversing(state, talk)) {
      // It says where and not what. The next words are about it.
      const nodes = event.nodes.filter(id => board.nodes.some(node => node.id === id));
      return only(nodes.length ? { ...state, told: undefined, point: nodes, ...(nodes.length === 1 && { last: nodes[0] }) } : state);
    }
    const stopped = event.type === 'stop' || event.type === 'cancel';
    const over = !!talk.ask && (stopped || (event.type === 'resume' && talk.ask.objected));
    const done = turnedDown(act(state, event, board), stopped ? { ...talk, ask: undefined, parts: undefined } : talk, board);
    const memory = stopped ? stoppedTalk(state, talk, board, event.type) : over ? answeredSpeech(talk, talk.ask!) : talk;
    const kept = record(state, done.state, memory, board, event.type === 'proposeFailed' ? event.message : ''), word = event.type === 'proposed' && done.state.proposal !== state.proposal && done.state.phase === 'preview' && talk.word?.epoch === done.state.epoch ? talk.word.text : undefined;
    return only({ ...done.state, talk: kept, ...(word && { say: word }), ...(over && done.state.phase === 'idle' && (done.state.say === thinking || !done.state.say) && { say: say.stopped, point: undefined }) }, over ? [...done.effects, { type: 'forget' }] : done.effects);
  })();
  const once = answering ? holdDisputed(state, settled, answering, board) : settled;
  // An edit that waited for the end of the sentence, unless the sentence made it void.
  const { ready } = once.state.talk?.ask ?? {}, shown = ready && !once.state.hearing && (event.type === 'utterance' || event.type === 'unheard') ? reasoned(once.state, ready, once.state.talk!, board) : undefined;
  let next = shown ? only(shown.state, [...once.effects, ...shown.effects]) : once;
  if (next.state.talk && !next.state.talk.ask && next.state.talk.next && !next.state.hearing && next.state.correction?.awaits === undefined) {
    // Promotion follows the previous answer, so its text stays visible during the new request.
    next = launch(next.state, next.state.talk, next.state.talk.next, board, next.effects);
  }
  // The talk outlives every piece of work, and the numbers are never used twice.
  const number = next.state.asks ?? asks, ended = event.type === 'reasonFailed' && event.code === 'consent';
  let held = next.state.talk ?? (ended ? undefined : talk);
  // Only what was stopped last can come back. Once other work is under way, the card before it is gone for good.
  if (held?.stoppedCard && held.stoppedCard === talk?.stoppedCard && (state.draft || next.state.draft)) held = { ...held, stoppedCard: undefined };
  if (held && !held.model && event.type === 'stop' && next.effects.length) held = happened(held, { kind: 'stopped' });
  // What this event led to belongs to the work it left.
  if (held && talk && held !== talk) held = { ...held, events: held.events.map(item => {
    if (Number(item.id.slice(1)) <= talk.at.n) return item;
    const gate = talk.model && (event.type === 'conversed' && item.kind === 'listed' ||
      event.type === 'proposed' && (item.kind === 'proposed' || item.kind === 'saved' || item.kind === 'undone') ||
      (event.type === 'applied' || event.type === 'interrupted') && (item.kind === 'saved' || item.kind === 'undone'))
      ? event.gate : undefined;
    return { ...item, epoch: next.state.epoch, ...(gate && { gate }) };
  }) };
  const out = { ...next.state, ...(number && { asks: number }), ...(currentFinal && !moved && !beforeConsent && { heard: event.utterance.to }), ...(held && { talk: held }), ...(leftDialogue && { say: '다른 보드로 이동해 대화를 닫았습니다.' }) };
  // Beside a card the look at the words is told on its own. It ends with the answer.
  if (out.notice === thinking && !held?.ask && !held?.next) delete out.notice;
  return only(stamped(out, board), [...left, ...next.effects]);
}
