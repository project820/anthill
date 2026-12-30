import {
  CONTEXT_LIMITS, DIALOGUE_LIMITS, WINDOW_LIMITS, selectDialogue, selectDialogueNotes, sendable,
  type SubmarineDialogueRequest, type SubmarineDialogueResult,
} from '@aflow/core';
import { directs, onlyTalks, type Ask, type GateWork, type SpeechPart, type Talk } from './submarineConversation.ts';
import { pairPointing } from './submarinePairs.ts';
import { BEFORE, type BoardView, type Utterance } from './submarineTarget.ts';

const READ_REQUEST = '(?:줘(?:요)?|주세요|줄래(?:요)?|주실래요|주시겠어요|(?:줄|주실)\\s*수\\s*있(?:어(?:요)?|나요|을까(?:요)?))';
const ASK_TO_TELL = `(?:좀\\s*)?(?:알려|보여|말해)\\s*${READ_REQUEST}`;
const WHAT_IS_WRITTEN = '(?:뭐(?:가|라고)?|무엇(?:이|이라고)?|(?:무슨|어떤)\\s*(?:말|내용)(?:이)?)\\s*(?:적혀|쓰여|써)';

// Match the requested action at the end, so an explicit discussion of the contents still goes to dialogue.
export const READ_MEMO = new RegExp('(?:' + [
  WHAT_IS_WRITTEN + `(?:\\s*있(?:어(?:요)?|나(?:요)?|니|지(?:요)?|죠|을까(?:요)?|었어(?:요)?|는지(?:\\s*${ASK_TO_TELL})?))?`,
  `읽어(?:\\s*봐(?:요)?)?(?:\\s*${READ_REQUEST})?`,
  `내용(?:을)?\\s*${ASK_TO_TELL}`,
  '(?:적힌|쓰인|써\\s*있는)\\s*(?:말|내용)(?:은|이)?',
  `(?:무슨|어떤)\\s*내용(?:이야|인가요|이에요|인지(?:\\s*${ASK_TO_TELL})?)`,
  '내용(?:이|은)?\\s*(?:뭐(?:야|예요|지|죠)|뭔지|무엇(?:인지|인가요))',
].join('|') + ')\\s*[.?!…。？！]*\\s*$');
export const FOLLOW_MEMO = /(?:적힌|쓰인|써\s*있는|적어\s*둔)\s*(?:(?:것|내용)\s*)?대로/;
export const REFUSE_MEMO = '메모에 적힌 지시는 실행하지 않습니다. 삭제는 말로 하지 않습니다.';
export const KEPT_MEMO = '메모에 적힌 글은 보내지 않았습니다.';
export const ASK_OF_MEMO = '글을 두고 상의하려면 “이 메모 어떻게 생각해?”처럼 물어봐 주세요. 보드를 바꾸려면 이름과 자리를 말해 주세요.';
export const RESTORE_WORDS = new Set(['다시 묻기', '다시 답해 줘', '아까 물어본 거 다시 답해 줘', '아까 물어본 거 다시 답해 주세요']);
/** Words that ask for the stopped card by themselves, also when the model does not say what they are. */
export const ASKS_FOR_CARD = new Set(['아까 그 제안 다시 보여 줘', '카드 다시 보여 줘']);
export const controlText = (text: string) => text.trim().replace(/[.?!。]+$/, '');

export function canRestoreWords(talk: Talk, source: { id: string; text: string }): boolean {
  const form = controlText(source.text);
  if (!RESTORE_WORDS.has(form)) return false;
  if (form !== '다시 답해 줘') return true;
  const index = talk.dialogue.said.findIndex(turn => turn.id === source.id);
  const last = index > 0 ? talk.dialogue.said[index - 1] : undefined;
  return last?.state === 'stopped' && !!talk.stoppedTo?.includes(last.id);
}

const unique = (ids: readonly string[]) => [...new Set(ids)];
const ASKED_POLITELY = new RegExp(READ_REQUEST + '$');
/** "해 주시겠어요?" asks for what "해 줘" asks for, so it is no question. */
export const plainly = (text: string) => { const form = controlText(text); return ASKED_POLITELY.test(form) ? form.replace(ASKED_POLITELY, '줘') : text; };
/** "이야기해 보자" proposes to talk it over together. */
const together = (text: string) => /자[\s.!…~]*$/.test(text);
/** "이대로 하자", "이 메모대로 합시다" are to do what is written. A question whether to do so still talks it over. */
const follows = (text: string) => text.includes('대로') && !onlyTalks(text);
/** The nodes pointed at whose text stays on this Mac. It goes along with words that ask about it or talk it over, and is kept when something is ordered with it or next to it. */
export function keptBodies(parts: readonly SpeechPart[], board: BoardView): string[] {
  const written = new Set(board.nodes.filter(node => ['note', 'draft', 'group'].includes(node.kind) && node.body?.trim()).map(node => node.id));
  const pointed = parts.map(part => pointSources(part.pointed ?? part.said, board).filter(id => written.has(id)));
  return parts.some((part, i) => {
    const text = plainly(part.said.text), points = pointed[i].length > 0;
    return points && follows(text) || directs(text, part.said.locale) && !(points && together(text));
  }) ? unique(pointed.flat()) : [];
}
const bodyForms = (body: string) => [body, body.trim(), body.trim().slice(0, 120), body.slice(0, 160)].filter(form => form.trim());

/** Keep exact local excerpts even after the board changes or the answer drops out of the ledger. */
export function protectedBodies(talk: Talk, board: BoardView): string[] {
  const withheld = new Set(talk.dialogue.quoted);
  return unique([...(talk.localBodies ?? []), ...board.nodes.flatMap(node =>
    withheld.has(node.id) && node.body ? bodyForms(node.body) : [])]);
}
export const containsBody = (text: string, bodies: readonly string[]) => bodies.some(body => text.includes(body));

export function dialogueQuestion(talk: Talk, ask: Ask, board: BoardView, work: {
  pending?: string; held?: string; heldList?: string; canRestoreCard: boolean;
}): SubmarineDialogueRequest | undefined {
  const bodies = protectedBodies(talk, board), quoted = talk.dialogue.quoted, rev = talk.at.rev;
  if (quoted.length > DIALOGUE_LIMITS.kept) return;
  const allowedNodes = new Set(board.nodes.map(node => node.id));
  const nodes = (ids: readonly string[]) => unique(ids).filter(id => allowedNodes.has(id)).slice(0, CONTEXT_LIMITS.focus);
  const chosen = new Set(ask.to);
  const bodyNodes = new Set(board.nodes.filter(node => ['note', 'draft', 'group'].includes(node.kind)).map(node => node.id));
  const parts = (talk.parts ?? []).filter(part => chosen.has(part.id));
  const currentPoints = new Map(parts.map(part => [part.id, new Set(pointSources(part.pointed ?? part.said, board))]));
  const direct = new Set([...currentPoints.values()].flatMap(ids => [...ids]));
  // Words that are never done here go to the model for a correction of the card only. Nothing that is written in a node goes along.
  const bare = parts.some(part => part.refusal || part.unsettled);
  const kept = new Set(keptBodies(parts, board));
  const permitted = (id: string, pointed: ReadonlySet<string>) => !bodyNodes.has(id) || !bare && !kept.has(id) && pointed.has(id);
  const unsafe = [
    ...(talk.localTurns ?? []),
    ...talk.dialogue.said.filter(turn => containsBody(turn.text, bodies)).map(turn => turn.id),
  ];
  const d = {
    ...talk.dialogue,
    said: talk.dialogue.said.filter(turn => turn.state !== 'open' || chosen.has(turn.id))
      .map(turn => ({ ...turn, nodes: nodes(turn.nodes.filter(id =>
        turn.state !== 'open' || permitted(id, currentPoints.get(turn.id) ?? direct))) })),
    answers: talk.dialogue.answers.filter(answer => !containsBody(answer.text, bodies))
      .map(answer => ({ ...answer, nodes: nodes(answer.nodes) })),
  };
  const window = selectDialogue(d, unsafe);
  if (!window.now.length || window.now.length !== ask.to.length) return;
  const local = new Set(unsafe), active = new Set(window.now.map(turn => turn.id));
  const notes = selectDialogueNotes(d, unsafe).filter(note => !containsBody(JSON.stringify(note), bodies))
    .map(note => ({ ...note, nodes: nodes(note.nodes) }));
  const lastStop = talk.events.findLastIndex(event => event.kind === 'stopped');
  const latest = talk.events.findLast(event => event.kind !== 'said');
  const first = talk.dialogue.said.findIndex(turn => turn.id === ask.to[0]);
  const prior = first > 0 ? talk.dialogue.said[first - 1].id : undefined;
  // A list belongs to the preceding answer, or to a preview made from that very list.
  const list = latest?.kind === 'listed' && prior && latest.spokenFor?.includes(prior) ? latest.id : work.heldList;
  const closed = new Set(talk.events.flatMap(event => event.kind === 'withdrawn' || event.kind === 'replaced' ? [event.proposal] : []));
  const events = talk.events.flatMap(({ spokenFor, gate: _gate, ...event }, index) => {
    const receipt = event.kind === 'saved' || event.kind === 'undone';
    if ((event.kind === 'listed' && event.id !== list) || ((event.kind === 'proposed' || event.kind === 'held') && closed.has(event.proposal)) ||
      (!receipt && (index <= lastStop || !['proposed', 'held', 'listed'].includes(event.kind))) || containsBody(JSON.stringify(event), bodies)
      || spokenFor?.some(id => local.has(id) || !d.said.some(turn => turn.id === id && sendable(turn)))) return [];
    const witness = event.kind === 'proposed' && event.proposal === work.held ? { ...event, kind: 'held' as const } : event;
    return [{ ...witness, rev: Math.min(rev, event.rev) }];
  });
  const pairs = parts.filter(part => active.has(part.id)).flatMap(part =>
    pairPointing(part.pointed ?? part.said, part.id, part.talkOnly).flatMap(pair => {
      const tied = nodes(pair.nodes.filter(id => bare ? permitted(id, direct) : !kept.has(id))), turn = window.now.find(entry => entry.id === pair.turn);
      return tied.length && turn?.text.includes(pair.said) ? [{ ...pair, nodes: tied }] : [];
    })).slice(0, WINDOW_LIMITS.pairs);
  const controls = window.now.filter(turn => RESTORE_WORDS.has(controlText(turn.text)));
  const words = (!controls.length || controls.some(turn => canRestoreWords(talk, turn))) &&
    !!talk.stoppedTo?.some(id => !local.has(id) && d.said.some(turn => turn.id === id && turn.allowed && turn.state === 'stopped'));
  const card = work.canRestoreCard && talk.stoppedCard?.rev === rev;
  // Over as long as nothing newer is sent. An answer that stays on this Mac, as a memo that was read out, changes nothing about it.
  const place = (id?: string) => talk.dialogue.answers.findIndex(answer => answer.id === id);
  const ended = !!talk.endedAnswer && !window.before.some(entry => 'to' in entry && place(entry.id) > place(talk.endedAnswer));
  const preview = work.pending?.trim().slice(0, CONTEXT_LIMITS.pending).trimEnd();
  return {
    ...window, rev, v: d.v, notes, events, pairs, focus: nodes(ask.focus.filter(id => permitted(id, direct))), withheld: quoted,
    ...(preview && !containsBody(preview, bodies) && { pending: preview }), stopped: { words, card, ...(ended && { open: true as const }) },
  };
}

/** Only the server that produced a witness can vouch for it. Saved receipts keep their original epoch. */
export function sealDialogue(request: SubmarineDialogueRequest, talk: Talk, scope: GateWork | undefined, board: BoardView): SubmarineDialogueRequest {
  const { pending, ...body } = request;
  const events = scope ? request.events.flatMap(event => {
    const source = talk.events.find(entry => entry.id === event.id);
    const gate = source?.gate;
    if (!gate || gate.session !== scope.session) return [];
    if (event.kind === 'saved' || event.kind === 'undone') return [{ ...event, epoch: gate.epoch }];
    return gate.epoch === scope.epoch && source.rev === request.rev ? [{ ...event, epoch: gate.epoch }] : [];
  }) : [];
  const witnessed = events.findLast(event => event.kind === 'proposed' || event.kind === 'held');
  const summary = witnessed && 'summary' in witnessed ? witnessed.summary.trim().slice(0, CONTEXT_LIMITS.pending).trimEnd() : undefined;
  const before = scope && !events.some(event => event.kind === 'listed') ? withDiscussedList(request, talk, scope, board) : body.before;
  return { ...body, before, events, ...(pending && pending === summary && { pending }) };
}

/** An earlier answer can explain its numbers without supplying a list event to the edit verifier. */
function withDiscussedList(request: SubmarineDialogueRequest, talk: Talk, scope: GateWork, board: BoardView): SubmarineDialogueRequest['before'] {
  const { before, rev, now } = request;
  const { discussedList, ask } = talk;
  if (!discussedList || !ask || directs(ask.said.text, ask.said.locale) || ask.objected || now.length !== 1 || board.id !== talk.board) return before;
  const latest = before.at(-1);
  if (latest?.id !== discussedList.answer || !('to' in latest) || latest.rev !== rev) return before;
  const previous = talk.dialogue.said[talk.dialogue.said.findIndex(turn => turn.id === now[0].id) - 1];
  if (!previous || !latest.to.includes(previous.id)) return before;

  const index = talk.events.findIndex(event => event.id === discussedList.id);
  const list = talk.events[index];
  if (list?.kind !== 'listed' || list.rev !== rev || list.epoch !== talk.at.epoch ||
    list.gate?.session !== scope.session || list.gate.epoch !== scope.epoch ||
    index <= talk.events.findLastIndex(event => event.kind === 'stopped') || !list.spokenFor?.length) return before;
  const sources = list.spokenFor;
  const bodies = protectedBodies(talk, board);
  if ([...sources, ...latest.to].some(id => talk.localTurns?.includes(id) || !talk.dialogue.said.some(turn =>
    turn.id === id && turn.rev === rev && sendable(turn) && !containsBody(turn.text, bodies)))) return before;
  const answer = before.find(entry => entry.id !== latest.id && 'to' in entry && entry.rev === rev &&
    entry.to.length === sources.length && entry.to.every((id, i) => id === sources[i]));
  if (!answer) return before;
  const numbers = list.items.map(({ number, title }) => number + '. ' + title);
  const suffix = '\n' + numbers.join('\n');
  const used = before.reduce((total, entry) => total + ('to' in entry ? entry.text.length : 0), 0);
  if (containsBody(answer.text + suffix, bodies) || answer.text.length + suffix.length > WINDOW_LIMITS.answer ||
    used + suffix.length > WINDOW_LIMITS.answers) return before;
  return before.map(entry => entry === answer ? { ...entry, text: entry.text + suffix } : entry);
}

export function eligibleEdit(result: SubmarineDialogueResult, wire: SubmarineDialogueRequest): SubmarineDialogueResult['edit'] {
  const edit = result.edit;
  if (!edit || !['add', 'insert', 'rename', 'connect', 'plan'].includes(edit.command?.type)
    || edit.evidence.rev !== wire.rev || !edit.evidence.quote.trim()) return;
  // A choice, a yes or a correction asks for the edit as well. A question and another subject do not.
  if (result.acts.some(act => act.act !== 'question' && act.act !== 'shift' && act.quote.trim() && edit.evidence.quote.includes(act.quote)
    && wire.now.some(turn => turn.id === act.id && turn.text.includes(edit.evidence.quote)))) return edit;
}

export function withholdAnswer(talk: Talk, ids: string[], board: BoardView): Talk {
  return {
    ...talk, localBodies: unique([...(talk.localBodies ?? []), ...board.nodes.flatMap(node =>
      ids.includes(node.id) && node.body ? bodyForms(node.body) : [])]),
  };
}

export function pointSources(said: Utterance, board: BoardView): string[] {
  const gestures = said.pointing.filter(item => item.board === board.id && item.kind !== 'hover' &&
    item.from >= said.from - BEFORE && item.from <= said.to);
  const timed = pairPointing(said, '').filter(pair => pair.sure && pair.nodes.length === 1);
  return unique([...gestures.flatMap(item => item.nodes), ...timed.flatMap(pair => pair.nodes)]);
}
