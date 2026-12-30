import { sendable, type AgentProposal, type SaidTurn, type SubmarineContextCommand, type SubmarineContextOption } from '@aflow/core';
import { standsAlone } from './submarineConversation.ts';
import { controlText, pointSources } from './submarineDialogueFlow.ts';
import { BEFORE, overlap, type BoardView, type Line, type Utterance } from './submarineTarget.ts';
import type { Turn } from './submarineTurn.ts';

type Insert = Extract<SubmarineContextCommand, { type: 'insert' }>;
type Choice = { command: Insert; from: string[] };

const CHOICE_WINDOW_MS = 12_000;
const questionMark = /[?？]/u;
const numbered = /^(?:(첫|두|세|네|다섯|여섯)\s*번\s*째|([1-9]|1[0-2])\s*번(?:\s*째)?)(?:\s*(?:거|것|걸))?(?:요)?$/u;
const above = /^아니[,]?\s+그\s*(?:거|것)\s*말고[,]?\s+그\s*위에\s*(?:거|것)(?:요)?$/u;

function ordinal(text: string): number | undefined {
  if (questionMark.test(text)) return;
  const found = numbered.exec(controlText(text));
  if (found) return found[1] ? ['첫', '두', '세', '네', '다섯', '여섯'].indexOf(found[1]) + 1 : Number(found[2]);
}

/** These words ask where to put an explicitly named, single step. */
function askedTitle(text: string): string | undefined {
  const name = /^(.+?)(?:을|를)\s+(?:어디에|어느\s+(?:자리|위치)에)\s+(?:넣으면|끼우면|추가하면)\s+(?:좋을까|좋을까요|좋겠어|좋겠어요|될까|될까요)$/u.exec(controlText(text))?.[1].trim();
  if (!name) return;
  const quoted = /^(?:“([^”]+)”|"([^"]+)"|'([^']+)'|‘([^’]+)’)$/u.exec(name);
  const title = (quoted?.slice(1).find(Boolean) ?? name).trim();
  if (!title || title.length > 80) return;
  if (quoted) return title;
  if (/(?:^|\s)(?:[2-9]|[1-9]\d+)\s*(?:개|단계|가지)(?=\s|$)/u.test(title)) return;
  if (/[,.;!?“”"'‘’/&]|(?:와|과|랑|하고|넣고|옮기고|바꾸고|말고|라면|으면|이면)\s|(?:^|\s)(?:및|또는|그리고|두|둘|각각|모두|여러|그|이것|그것|저것|뭘|무엇|어떤|만약)(?=\s|$)/u.test(title)) return;
  if (standsAlone(title, text)) return title;
}

const sameSources = (have: readonly string[] | undefined, want: readonly string[]) =>
  have?.length === want.length && have.every((id, i) => id === want[i]);

function usable(turn: SaidTurn | undefined, rev: number, status: SaidTurn['state']): turn is SaidTurn {
  return !!turn && turn.state === status && turn.rev === rev && sendable(turn);
}

const exact = (text: string) => text.normalize('NFC').trim();

function atOption(option: SubmarineContextOption | undefined, board: BoardView): Line | undefined {
  if (!option || !board.edges) return;
  const title = exact(option.title);
  const byId = new Map(board.nodes.map(node => [node.id, exact(node.title)]));
  const matches = board.edges.flatMap(({ id, source, target }) => {
    if (!source || !target || source === target) return [];
    const start = byId.get(source), end = byId.get(target);
    if (!start || !end) return [];
    if ([start + ' → ' + end, start + '과 ' + end + ' 사이', start + '와 ' + end + ' 사이'].includes(title))
      return [{ edge: id, source, target }];
    return [];
  });
  if (matches.length !== 1) return;
  const line = matches[0];
  if (board.edges.filter(edge => edge.id === line.edge).length !== 1) return;
  const start = byId.get(line.source), end = byId.get(line.target);
  if (board.edges.some(edge => edge.id !== line.edge && edge.source && edge.target
    && byId.get(edge.source) === end && byId.get(edge.target) === start)) return;
  if (option.target && option.target.id !== (option.target.kind === 'edge' ? line.edge : line.source)) return;
  return line;
}

/** The preview actually inserts the same titled step into the selected line. */
function shows(proposal: AgentProposal, line: Line, title: string): boolean {
  const added = proposal.ops.filter(op => op.op === 'node.add');
  if (added.length !== 1 || added[0].node.kind !== 'draft' || added[0].node.title !== title) return false;
  const id = added[0].node.id;
  return proposal.ops.some(op => op.op === 'edge.update' && op.id === line.edge && op.set.target === id)
    && proposal.ops.some(op => op.op === 'edge.add' && op.edge.source === id && op.edge.target === line.target);
}

/** Resolves one place from this consent segment. The caller records the current words and requests a preview. */
export function placeChoice(state: Turn, said: Utterance, board: BoardView): Choice | undefined {
  const { talk, heard } = state, { rev } = board;
  if (!talk?.model || talk.by?.model !== talk.model || talk.board !== board.id || talk.dialogue.board !== board.id
    || said.board !== board.id || (state.board !== undefined && state.board !== board.id) || rev === undefined
    || talk.at.rev !== rev || talk.at.epoch !== state.epoch || talk.ask || talk.next || talk.halfTo?.length
    || state.half || state.queue?.length || state.localWork || state.unsure || state.doubt) return;
  if (heard === undefined || ![heard, said.from, said.to].every(Number.isFinite)
    || said.from < heard || said.to < said.from || said.to - heard > CHOICE_WINDOW_MS
    || (talk.since !== undefined && heard < talk.since)
    || said.pointing.some(point => point.board !== board.id && overlap(point, said.from - BEFORE, said.to))) return;

  const text = said.spoken ?? said.text;
  if (questionMark.test(text) || questionMark.test(said.text)) return;
  const correcting = state.phase === 'preview' && above.test(controlText(text));
  if (!correcting && (state.phase !== 'idle' || state.proposal || state.draft || !talk.byModel)) return;
  const choice = correcting ? talk.dialogue.said.at(-1) : undefined;
  if (correcting && !usable(choice, rev, 'settled')) return;
  const number = ordinal(choice?.text ?? text);
  if (number === undefined || (correcting && number < 2)) return;

  const question = talk.dialogue.said.at(correcting ? -2 : -1);
  if (!usable(question, rev, 'answered') || talk.localTurns?.includes(question.id)) return;
  const title = askedTitle(question.text);
  if (!title) return;
  const from = choice ? [question.id, choice.id] : [question.id];

  const listIndex = talk.events.findLastIndex(event => event.kind === 'listed');
  if (listIndex < 1) return;
  const list = talk.events[listIndex], response = talk.events[listIndex - 1], answer = talk.dialogue.answers.at(-1);
  const source = [question.id], epoch = state.epoch - Number(correcting);
  if (list.kind !== 'listed' || list.rev !== rev || list.epoch !== epoch || !sameSources(list.spokenFor, source)
    || response.kind !== 'answered' || response.rev !== rev || response.epoch !== epoch || !sameSources(response.spokenFor, source)
    || !answer || answer.rev !== rev || answer.quoted !== undefined || !sameSources(answer.to, source)
    || !list.items.every(({ number }, i) => number === i + 1)) return;

  const later = talk.events.slice(listIndex + 1);
  if (choice) {
    const { proposal, draft } = state, card = later.at(-1);
    const chosen = atOption(list.items[number - 1], board);
    if (!proposal || proposal.base_rev !== rev || !chosen || draft?.kind !== 'insert' || draft.title !== title
      || draft.line?.edge !== chosen.edge || draft.line.source !== chosen.source || draft.line.target !== chosen.target
      || !sameSources(state.editFrom, from) || card?.kind !== 'proposed' || card.proposal !== proposal.proposal_id
      || card.rev !== rev || card.epoch !== state.epoch || !sameSources(card.spokenFor, from)
      || later.length > 2 || later.slice(0, -1).some(event => event.kind !== 'said' || event.rev !== rev || !sameSources(event.spokenFor, [choice.id]))
      || !shows(proposal, chosen, title)) return;
  } else if (later.length) return;

  const line = atOption(list.items[number - (correcting ? 2 : 1)], board);
  if (!line || [...question.nodes, ...pointSources({ ...said, text }, board)].some(id => id !== line.source && id !== line.target)) return;
  if (choice && state.draft?.kind === 'insert' && state.draft.line?.edge === line.edge) return;
  return { command: { type: 'insert', kind: 'draft', title, ...line }, from };
}
