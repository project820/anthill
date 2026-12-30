import { usesCommands } from './submarineCommands.ts';
import { CONTEXT_LIMITS, SUBMARINE_MEMORY_LIMITS, appendSubmarineMemory, beginDialogue, failAnswer, openBundle, WINDOW_LIMITS, recordSaid, sendable, type NotedDialogue, type SaidTurn, type SubmarineDialogueRequest, matchesSubmarineContextEvidence, type SubmarineContextCommand, type SubmarineContextOption, type SubmarineContextRequest, type SubmarineContextResult, type SubmarineContextTurn, type SubmarineMemoryEvent } from '@aflow/core';
import { ANNOUNCED, cite, muddled, nameless, parseIntent, pointingWords, rejects } from './submarineIntent.ts';
import { checkSteps } from './submarineCompound.ts';
import { evidence, graphOf, type BoardView, type Draft, type Past, type Utterance } from './submarineTarget.ts';

/** What a talk with the model remembers, and what is made of it for the next question. Pure, and kept in memory only.
 * It begins empty when the user allows the model for the open board, and is gone when that ends. */

/** What the model is thinking about. An answer with another number changes nothing. */
export interface Ask {
  id: number;
  to: string[];
  began: number;
  anew: number;
  pending?: string;
  wire?: SubmarineDialogueRequest;
  cardAt?: string;
  supersededEdit?: true;
  /** What was said and has no answer yet. More may be said before the answer comes. */
  texts: string[];
  focus: string[];
  /** The last of it, for answering from the board alone when the model does not. */
  said: Utterance;
  /** Nothing in it asks for an edit, so no edit may come of it. */
  talkOnly: boolean;
  /** It objects to the card, which is held back until the answer is there. */
  objected: boolean;
  /** One thing more, next to the card. */
  more: boolean;
  /** It is about the order that waits behind the card, with this mark. */
  mark?: string;
  /** Read here as an order beside the card, but it may as well say what the card should be. The model tells which. */
  unsettled?: true;
  /** Read here as something that is never done. What is told unless the model finds a correction of the card in it. */
  refusal?: string;
  /** The work it was said about. */
  epoch: number;
  again?: boolean;
  /** The edit it came to. It is shown when the sentence that is being said is over. */
  ready?: SubmarineContextResult;
}
/** Edit and pointing context for an open piece. The original text lives in Dialogue. */
export interface SpeechPart extends Pick<Ask, 'said' | 'talkOnly' | 'objected' | 'more' | 'mark' | 'unsettled' | 'refusal' | 'epoch' | 'pending'> {
  id: string;
  join: string;
  pointed?: Utterance;
}

export interface Talk {
  board: string;
  /** Consent and speech share the session clock. */
  since?: number;
  history: (SubmarineContextTurn & { spokenFor?: readonly string[] })[];
  /** The same as what happened, with its kind and the IDs. Nobody has to read the words of history again. */
  events: RecordedEvent[];
  /** The version of the board and the work these are about, and how many events there were. */
  at: { rev: number; epoch: number; n: number };
  /** The card that is held back, by the ID it was proposed with. */
  held?: string;
  dialogue: NotedDialogue;
  model?: string;
  localTurns?: string[];
  localBodies?: string[];
  /** The active list used by the immediately preceding consultation. */
  discussedList?: { id: string; answer: string };
  facts?: string[];
  factsRev?: number;
  assumptions?: string[];
  stoppedCard?: { draft: Draft; rev: number; from?: string[] };
  /** The answer that asked whether to show that card again. */
  askedCard?: string;
  ask?: Ask;
  next?: Ask;
  parts?: SpeechPart[];
  halfTo?: string[];
  stoppedTo?: string[];
  /** The answer that was the last one when the person stopped. A yes after that is not a yes to it. */
  endedAnswer?: string;
  /** The model asked something back. */
  open?: boolean;
  /** Who spoke last. After the model "거기" means what it spoke of. */
  byModel?: boolean;
  /** What the model said about the card it proposed. */
  word?: { epoch: number; text: string };
  /** What gave the last answer, as the server named it. */
  by?: { model: string; tier?: string; elapsedMs: number };
}
export type Question = Omit<SubmarineContextRequest, 'rev'>;
export const PRE_CONSENT_NOTICE = '켜기 전에 하신 말은 보내지 않았습니다.';

const { text: TEXT, focus: FOCUS, history: HISTORY, turn: TURN, pending: PENDING } = CONTEXT_LIMITS;
/** The same node counts where it was named last. The last one is what "여기" means. */
const latest = (ids: string[]) => ids.filter((id, i) => ids.indexOf(id, i + 1) < 0).slice(-FOCUS);

export interface GateWork { session: string; epoch: number }
type RecordedEvent = SubmarineMemoryEvent & { spokenFor?: readonly string[]; gate?: GateWork };
type Stamp = 'id' | 'rev' | 'epoch' | 'focus';
/** What happened, without the stamp that every event has. */
export type Happened = SubmarineMemoryEvent extends infer E ? E extends SubmarineMemoryEvent ? Omit<E, Stamp> : never : never;
export const beginTalk = (board: BoardView, epoch: number, since?: number, model?: string): Talk => ({ board: board.id, ...(since !== undefined && { since }), history: [], events: [], dialogue: { ...beginDialogue(board.id), notes: [] }, ...(model && { model }), at: { rev: board.rev ?? 0, epoch, n: 0 } });
export function happened(talk: Talk, event: Happened, focus: string[] = [], rev = talk.at.rev, spokenFor?: readonly string[]): Talk {
  const n = talk.at.n + 1;
  const stamped = { ...event, id: 'e' + n, rev, epoch: talk.at.epoch, focus: latest(focus), ...(spokenFor && { spokenFor }) } as RecordedEvent;
  return { ...talk, at: { ...talk.at, n }, events: appendSubmarineMemory(talk.events, stamped) };
}
/** as: what it was, when it was more than words. */
export function remember(talk: Talk, role: SubmarineContextTurn['role'], text: string, focus: string[] = [], as?: Happened, rev?: number, spokenFor?: readonly string[]): Talk {
  const line = text.trim().slice(0, TURN).trim();
  if (!line) return talk;
  return happened({ ...talk, history: [...talk.history, { role, text: line, ...(focus.length && { focus: latest(focus) }), ...(spokenFor && { spokenFor }) }].slice(-HISTORY) }, as ?? { kind: role === 'user' ? 'said' : 'answered', text: line }, focus, rev, spokenFor);
}
/** What was offered, by number. */
export const listed = (talk: Talk, items: SubmarineContextOption[], focus: string[] = [], spokenFor?: readonly string[]) =>
  items.length ? happened(talk, { kind: 'listed', items: items.slice(0, SUBMARINE_MEMORY_LIMITS.options) }, focus, undefined, spokenFor) : talk;

/** bundle accounts for the separators before a request is made. */
const wording = (ask: Ask) => ask.texts.join('\n');
/** Preserves the separator at a word boundary and keeps a surrogate pair in one piece. */
export function recordFinal(d: NotedDialogue, text: string, nodes: string[], rev: number, state?: 'settled'): { dialogue: NotedDialogue; to: string[] } {
  const start = d.next;
  for (let from = 0; from < text.length;) {
    let end = Math.min(from + TEXT, text.length);
    if (end < text.length) {
      if (text.codePointAt(end - 1)! > 0xffff) end--;
      const space = text.slice(from, end + 1).search(/\s(?=\S*$)/);
      if (space > TEXT / 2) end = from + space;
    }
    d = { ...recordSaid(d, { text: text.slice(from, end), nodes, rev, allowed: true, state }), notes: d.notes };
    from = end;
  }
  return { dialogue: d, to: Array.from({ length: d.next - start }, (_, i) => 'u' + (start + i)) };
}

/** Keep the old wire format, with pending text selected from the consent ledger. */
export function bundle(talk: Talk, parts: SpeechPart[]): Ask | undefined {
  if (!parts.length) return;
  const byId = new Map(parts.map(part => [part.id, part]));
  const dialogue = { ...talk.dialogue, said: talk.dialogue.said.filter(turn => byId.has(turn.id)) };
  const limit = talk.model ? WINDOW_LIMITS.now : TEXT;
  const { turns } = openBundle(dialogue, limit);
  const texts: string[] = [], selected: SpeechPart[] = [], focus: string[] = [];
  let size = 0;
  for (const turn of turns) {
    const part = byId.get(turn.id)!;
    const join = selected.length ? part.join : '';
    if (size + (talk.model ? 0 : join.length) + turn.text.length > limit) break;
    if (join === '\n' || !texts.length) texts.push(turn.text);
    else texts[texts.length - 1] += join + turn.text;
    size += (talk.model ? 0 : join.length) + turn.text.length;
    selected.push(part);
    focus.push(...turn.nodes);
  }
  const last = selected.at(-1);
  if (!last) return;
  const edit = selected.findLast(part => !part.talkOnly), refusal = selected.findLast(part => part.refusal)?.refusal;
  return {
    id: 0, to: selected.map(part => part.id), texts, focus, said: last.said, began: last.said.to, anew: 0,
    talkOnly: !edit, epoch: last.epoch, more: selected.some(part => part.more), objected: selected.some(part => part.objected),
    ...(edit?.mark && { mark: edit.mark }), ...(last.unsettled && { unsettled: true as const }), ...(refusal && { refusal }), pending: (edit ?? last).pending,
  };
}

export function speechHistory(talk: Talk, to: readonly string[], text?: string, focus?: string[]): Talk {
  const ids = new Set(to);
  const turns = talk.dialogue.said.filter(turn => ids.has(turn.id) && sendable(turn));
  if (!turns.length || ids.size !== turns.length) return talk;
  return remember(talk, 'user', text ?? turns.map(turn => turn.text).join(''), focus ?? turns.flatMap(turn => turn.nodes), undefined, undefined, to);
}

export function finishSpeech(talk: Talk, to: readonly string[], state: 'settled' | 'failed'): Talk {
  const ids = new Set(to);
  const d = talk.dialogue;
  if (state === 'failed') {
    // failAnswer acts on every open turn. Mask other bundles but keep them open for retention.
    const scoped = { ...d, said: d.said.map(turn => turn.state === 'open' && !ids.has(turn.id) ? { ...turn, allowed: false } : turn) };
    const original = new Map(d.said.map(turn => [turn.id, turn]));
    const failed = failAnswer(scoped);
    return { ...talk, dialogue: { ...failed, notes: d.notes, said: failed.said.map(turn => ids.has(turn.id) ? turn : original.get(turn.id)!) } };
  }
  const said = d.said.map((turn): SaidTurn => ids.has(turn.id) && turn.state === 'open' && sendable(turn) ? { ...turn, state } : turn);
  return said.some((turn, i) => turn !== d.said[i]) ? { ...talk, dialogue: { ...d, v: d.v + 1, said } } : talk;
}

/** Whether an edit rests on these words and on the board of now. An older server gives no ground for it. */
export function grounded({ evidence }: SubmarineContextResult, ask: Ask, board: BoardView): 'yes' | 'moved' | 'no' {
  if (!evidence) return 'yes';
  if (board.rev !== undefined && evidence.rev !== board.rev) return 'moved';
  return matchesSubmarineContextEvidence(evidence, { rev: evidence.rev, text: wording(ask) }) ? 'yes' : 'no';
}

export function question(talk: Talk, ask: Ask, board: BoardView, pending?: string): Question {
  const there = (ids: string[]) => ids.filter(id => board.nodes.some(node => node.id === id));
  const allowed = new Set(talk.dialogue.said.filter(sendable).map(turn => turn.id));
  const supported = ({ spokenFor }: { spokenFor?: readonly string[] }) => !spokenFor || spokenFor.every(id => allowed.has(id));
  return {
    text: wording(ask), focus: latest(there(ask.focus)),
    // The open board may not know of the last save yet.
    events: talk.events.filter(supported).map(({ spokenFor: _, gate: _gate, ...event }) => ({ ...event, rev: Math.min(event.rev, board.rev ?? event.rev) })),
    history: talk.history.filter(supported).map(({ focus, spokenFor: _, ...line }) => { const known = there(focus ?? []); return { ...line, ...(known.length && { focus: known }) }; }),
    ...(pending?.trim() && { pending: pending.trim().slice(0, PENDING) }),
  };
}

/** The nodes this sentence points at, the latest last. A wand always rests somewhere, so a stay counts only with a word like "여기". */
export function pointedAt(said: Utterance, past: Past = {}): string[] {
  const { items, strong } = evidence(said, past), here = pointingWords(said.text, said.locale).some(word => !/^(?:거기|그)/.test(word));
  const now = (strong || here ? [...items].sort((a, b) => a.from - b.from || a.to - b.to) : []).flatMap(item => item.nodes);
  return latest([...(past.last ? [past.last] : []), ...(/사이|중간|둘/.test(said.text) ? past.near ?? [] : []), ...now]);
}

// What follows only decides who answers. A sentence that is wrongly kept from the quick way costs a second, never a wrong card.
const LEANING = /(?:^|\s)(?:아까|방금|말한|말했던|얘기한|중에|중에서|하나\s*더)(?=\s|$)|^(?:(?:나머지|전부|모두|다|둘|셋|넷)\s*)+$|번째|^(?:[첫두세네]|\d+)\s*번(?:은|는|을|이|도|만)?$|(?:것|거|걸|대로|처럼|(?<!불)만)$/;
export const inQuotes = (title: string, said: string) => ['“”', '""', "''", '‘’', '「」', '『』', '«»'].some(([open, close]) => said.includes(open + title + close));
/** Whether a title stands by itself. "둘 다" and "아까 말한 것" mean something that was said before, and a correction may have more in it than the name. */
export const standsAlone = (title: string, said: string, locale?: Utterance['locale']) => usesCommands(locale) || inQuotes(title, said) || (!LEANING.test(title) && !pointingWords(title).length && !muddled(title, said));

/** Ends like a question or a guess. "넣어 줄 수 있어?" asks for the edit. */
const CONDITIONAL_END = /(?:으면|[하되꾸우리내치]면)$/;
export function onlyTalks(text: string, locale?: Utterance['locale']): boolean {
  if (usesCommands(locale)) {
    const intent = parseIntent(text, locale);
    return intent.kind === 'talk' && (intent.why === 'question' || intent.why === 'conditional' || !!intent.keeps);
  }
  if (/(?:보여|알려|설명해|말해|읽어|얘기해|요약해)\s*(?:줘|주세요|주어|봐|줄래요?)$|생각해요?$/.test(text.trim().replace(/[\s.?!…~]+$/, ''))) return true;
  const end = text.trim().replace(/[\s.!…~]+$/, '');
  if (/(?:줄래요?|줄\s*수\s*(?:있어|있나|있을까)요?)\??$/.test(end)) return false;
  return /\?$|(?:까요?|나요?|니|냐|지요?|죠|어때요?|맞아요?|[은는인닌]가요?|뭐야|뭐예요|있어요?)$/.test(end) || CONDITIONAL_END.test(end);
}
/** Asks for an edit. Only then may a card come of it: a remark, a wish to see something or a guess gets words alone. */
export function directs(text: string, locale?: Utterance['locale']): boolean {
  if (usesCommands(locale)) return ['note', 'step', 'after', 'before', 'insert', 'rename', 'connect'].includes(parseIntent(text, locale).kind);
  if (onlyTalks(text)) return false;
  const end = text.trim().replace(/[\s.?!…~]+$/, '');
  return /(?:줘요?|주세요|주어요?|줄래요?|줄\s*수\s*(?:있어|있나|있을까)요?|[가-힣]자|[해둬놔]|해요|할게요?|계속해|싶어요?|좋겠(?:어|다|네)요?|부탁해요?|바꿔|넣어|만들어|추가|이어|붙여|옮겨|(?:이름|제목)\S*\s.*로)$|하나\s*더|이름은\s/.test(end);
}
/** Something is wrong with what is shown. */
export const objects = (text: string, locale?: Utterance['locale']) => {
  if (usesCommands(locale)) {
    const intent = parseIntent(text, locale);
    return intent.kind === 'correct' || (intent.kind === 'wait' && !!intent.no) || 'instead' in intent && !!intent.instead;
  }
  return rejects(text) || new RegExp('(?:^|\\s)' + ANNOUNCED + '(?=[\\s.,!]|$)').test(text) || /^\s*(?:아\s+|어\s+)?(?:아니|잠깐|잠시)|말고(?=[\s.,!]|$)|그대로|대신|아니(?:야|고|라|다|에요)(?=[\s.,!]|$)|틀렸|잘못|별로|싫|(?:^|\s)안\s+[가-힣]|지\s*(?:마|말|않)/.test(text);
};
/** One more, next to what is there. */
export const adds = (text: string) => /[가-힣]도(?=\s|$)|(?:^|\s)(?:또|그리고|이어서|추가로|하나\s*더|더(?=\s*(?:넣|추가|만들))|다음에?)(?=\s|$)/.test(text);
/** Broken off where Korean cannot end. */
export const dangles = (text: string, locale?: Utterance['locale']) => !usesCommands(locale) && ((text.trim().endsWith('면') && !text.trim().endsWith('라면') && text.trim().includes(' ') && !text.trim().startsWith('만약') && !text.trim().startsWith('만일')) || /(?:[가-힣](?:을|를|에서|한테|에게|하고|이랑)|뒤에|앞에|옆에|다음에|사이에|중간에|(?:^|\s)(?:그리고|그럼|그러면|근데|그래서|그러니까))[\s.,…]*$/.test(text));

/** The edit the model proposes, as a draft like any other. When it cannot be shown just as it is meant, a question instead: nothing of it is dropped without a word.
 * note: what is different from the words of the model. */
export function draftOf(command: SubmarineContextCommand | undefined, board: BoardView): { draft: Draft; note?: string } | { ask: string } {
  const gone = { ask: '말한 노드가 지금 보드에 없습니다. 어느 노드인지 이름을 말하거나 가리키면서 말해 주세요.' }, unnamed = { ask: '이름을 정하지 못했습니다. 무엇으로 할지 말해 주세요.' };
  const known = (id?: string) => id === undefined || board.nodes.some(node => node.id === id);
  const named = (title: string) => typeof title === 'string' && !!title.trim() && title.trim().length <= 160 && !/^\(?(?:이름|제목)\s*없음\)?$|^무제$/.test(title.trim()) && !nameless(title);
  switch (command?.type) {
    case 'add': {
      const { kind, title, after, near } = command;
      if (!named(title)) return unnamed;
      if (command.at || (after && near)) return { ask: '놓을 자리를 정하지 못했습니다. 어느 노드 뒤나 옆인지 말해 주세요.' };
      if (!known(after) || !known(near)) return gone;
      const name = title.trim(), beside = near ?? after;
      // A memo is no step, so it gets no line. It stands beside the node, and that is said.
      if (kind === 'note') return { draft: { kind, title: name, ...(beside && { near: beside }) }, ...(after && { note: '메모라서 ' + cite(board.nodes.find(node => node.id === after)!.title || '제목 없음', '', '') + ' 옆에 선 없이 둡니다.' }) };
      return { draft: after ? { kind: 'after', title: name, target: after } : { kind: 'step', title: name, ...(near && { near }) } };
    }
    case 'insert': {
      if (!named(command.title)) return unnamed;
      const line = graphOf(board)?.edges.get(command.edge);
      if (!line || line.source !== command.source || line.target !== command.target) return { ask: '넣으려던 선이 지금 보드와 다릅니다. 어느 두 노드 사이인지 다시 말해 주세요.' };
      return { draft: { kind: 'insert', title: command.title.trim(), from: line.source, to: line.target, line: { edge: line.id, source: line.source, target: line.target } } };
    }
    case 'rename': return !named(command.title) ? unnamed : known(command.id) ? { draft: { kind: 'rename', title: command.title.trim(), target: command.id } } : gone;
    case 'plan': { const wrong = checkSteps(command.steps, board); return wrong ? { ask: wrong } : { draft: { kind: 'plan', steps: command.steps } }; }
    case 'connect': return !known(command.source) || !known(command.target) ? gone : command.source === command.target ? { ask: '시작과 끝이 같은 노드입니다. 어디서 어디로 이을지 말해 주세요.' } : { draft: { kind: 'connect', from: command.source, to: command.target } };
    default: return { ask: '그 일은 제안으로 만들 수 없습니다. 추가, 이름 바꾸기, 연결 가운데 하나로 말해 주세요.' };
  }
}
