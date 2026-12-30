import { usesCommands } from './submarineCommands.ts';
import type { SubmarineDialogueResult } from '@aflow/core';
import { adds, directs, onlyTalks } from './submarineConversation.ts';
import { parseIntent } from './submarineIntent.ts';
import { plain, type BoardView, type Utterance } from './submarineTarget.ts';

/** The card that waited while something was said: the names it gives, the nodes it is about, and the words it came from. */
export interface WaitingCard { titles: string[]; nodes: string[]; from?: string[] }
/** What came of the words. The model tells what kind of words they were. asks: it wants to know more. failed: there was no answer. */
export interface Reply { acts: SubmarineDialogueResult['acts']; asks: boolean; failed: boolean }

const names = (text: string, title: string) => plain(title).length > 1 && plain(text).includes(plain(title));

/** Whether the words ask for one thing more. "다음에" right behind the name of a node says where and not that. */
export function oneMore(text: string, board: BoardView): boolean {
  const titles = board.nodes.flatMap(({ title }) => [title.trim(), title.replaceAll(' ', '')]).filter(Boolean).sort((a, b) => b.length - a.length);
  return adds(titles.reduce((rest, title) => [' 바로 다음', ' 다음', '다음'].reduce((left, after) => left.replaceAll(title + after, title), rest), text));
}

/** Whether all of the words turn down what is shown, and nothing else is said: "음, 아니다. 그건 넣지 말자". As good as "취소", so it needs no model.
 * Each piece has to be read as a cancellation, a bare "아니" or a bare "그만" by itself. "넣지 말자" is one when "넣자" would order what the card does. */
export function turnsDown(text: string, kind: string, titles: string[], locale?: Utterance['locale']): boolean {
  const heard = parseIntent(text, locale);
  if (usesCommands(locale)) return heard.kind === 'cancel';
  if (['?', '"', "'", '“', '‘'].some(sign => text.includes(sign)) || heard.kind === 'talk' && heard.keeps) return false;
  const words = ['.', ',', '!', '…', '~', '\n'].reduce((line, sign) => line.replaceAll(sign, ' '), text).split(' ').filter(Boolean);
  const order = kind === 'rename' ? '이거 이름을 견본으로 ' : kind === 'connect' ? '여기서 저기로 ' : '이거 뒤에 견본 ', does = kind === 'rename' || kind === 'connect' ? kind : 'after';
  const cancels = (piece: string) => parseIntent(piece).kind === 'cancel';
  const drops = (piece: string): boolean => {
    if (cancels(piece)) return true;
    const no = Math.max(piece.lastIndexOf('지 마'), piece.lastIndexOf('지 말')), end = piece.slice(no + 3);
    // 말다 ends as 달다 does, and 마 as 주다 or 하다. So the ending asks for it when it would with one of those, and "말고" does not.
    if (no < 1 || !(piece[no + 2] === '말' ? ['달'] : ['추가해', '추가해 주']).some(verb => parseIntent('이거 뒤에 견본 ' + verb + end).kind === 'after')) return false;
    const said = titles.reduce((rest, title) => title ? rest.replace(title, '그거') : rest, piece.slice(0, no)), at = said.lastIndexOf(' ') + 1, verb = said.slice(at);
    return (verb === '하' || parseIntent(order + verb + '자').kind === does) && cancels(said.slice(0, at) + '하지 마');
  };
  const bare = (piece: string) => { const intent = parseIntent(piece); return intent.kind === 'stop' || intent.kind === 'wait' && !!intent.no; };
  const all = (from: number, dropped: boolean): boolean => from === words.length ? dropped : words.slice(from).some((_, i) => {
    const piece = words.slice(from, from + i + 1).join(' '), drop = drops(piece);
    return (drop || bare(piece)) && all(from + i + 1, dropped || drop);
  });
  return words.length <= 12 && all(0, false);
}

/** Whether the model took the words for a correction of the card, and not of something else that was said. */
export const correctsCard = (acts: Reply['acts'], from?: string[]) => acts.some(({ act, target }) => act === 'correct' && (!target || !from || from.includes(target)));

/** Whether the words may have been against the card, now that no new card came of them. Then the button must not save the old one.
 * The model saying so is enough. Where it says something else, or nothing, the words have to name what the card is about. */
export function disputesCard(said: Utterance, card: WaitingCard, { acts, asks, failed }: Reply, board: BoardView): boolean {
  const { text } = said, intent = parseIntent(text, said.locale);
  const named = board.nodes.filter(({ title }) => names(text, title)), titled = card.titles.some(title => names(text, title));
  const touches = titled || named.length > 0;
  const corrected = acts.filter(({ act }) => act === 'correct');
  // A correction of other words is one of the card only when it speaks of what is on the board or on the card.
  if (corrected.some(({ target }) => !target || !card.from || card.from.includes(target) || touches)) return true;
  // What is never done here may have been meant for the card when it names something of it or of the board.
  if (intent.kind === 'refuse') return touches;
  // One thing more, or an order of its own, leaves the card as it is.
  const own = !('instead' in intent && intent.instead) && (['note', 'step', 'after', 'before', 'insert', 'connect'].includes(intent.kind) || (intent.kind === 'ask' && !!intent.open));
  if (own || oneMore(text, board) && directs(text, said.locale)) return false;
  if (acts.some(({ act }) => act === 'command')) return true;
  if (!asks && !failed || /\?\s*$/.test(text) || onlyTalks(text, said.locale) || (intent.kind === 'talk' && (intent.why === 'question' || intent.why === 'conditional'))) return false;
  if (directs(text, said.locale)) return touches || (asks && !acts.length);
  return titled && named.some(({ id }) => !card.nodes.includes(id));
}
