import { ui } from './i18n.ts';
import { usesCommands } from './submarineCommands.ts';
import { type AppLocale, CommandError, planCommand, type AgentCommand, type FlowDoc, type Op } from '@aflow/core';
import { clauses, parseIntent, withRo, type Intent } from './submarineIntent.ts';
import type { Option } from './submarineTarget.ts';

/** What can be made of a sentence that is still being said. A guess: it is drawn, never sent. */
export interface Live {
  text: string;
  /** listen: too little so far. point: what it is about. draft: what would be made. halt: the user broke in. answer: a question about the board. */
  act: 'listen' | 'point' | 'draft' | 'halt' | 'answer';
  /** The nodes to point at now, in order. */
  aim: string[];
  say: string;
  command?: AgentCommand;
  /** The grammar has settled the name. Until then it is still growing. */
  firm: boolean;
  options: Option[];
}

const ORDERS: Intent['kind'][] = ['note', 'step', 'after', 'before', 'insert', 'rename', 'connect'];
/** The beginning of a verb: 추, 바꾸, 넣. */
const BEGUN = /\s+(?:추|추가|추가하|넣|끼|끼우|끼워|만|만들|이어\s*붙|남|남기|적|달|바|바꾸|변|변경|변경하|고치|수정|수정하|이으|잇|연|연결|연결하|그)$/;
/** A verb that went on to say something other than an order: 추가했, 바꾸지. */
const TURNED = /\s(?:추가|연결|변경|수정|바꾸|바꿨|넣었|넣으|넣지|만들었|만들지|남겼|남기지|이었|잇지|이으)[가-힣]+$/;
const place = /(?:뒤에다가|뒤에는|뒤에|뒤엔|다음에는|다음에|다음엔|다음\s*단계로|아래에|밑에)\s+\S/;
const within = /(?:사이|중간|가운데)에(?:다가?|는)?\s+\S/, front = /\S\s*(?:앞에|이전에)(?:다가?|는)?\s+\S/;
const named = /(?:이름|제목)(?:을|를|은|는)?\s+\S/;
/** "아니 여기, 거기 말고" on its way: the old target is being named, so the new one stands. */
const LEAVING = /^((?:아니(?:야|다|요)?|잠깐만?)[\s,]+(?:이거|이것|이쪽|여기|요기|저거|저것|저쪽|저기)(?:로|야|요)?)[\s,]+(?:거|거기|그|그거|그것|그쪽)(?:\s*말)?$/;

/** The sentence this one is most likely on its way to be. The end is guessed, the rest is as it was said. known: whether a node has this name. */
export function anticipate(said: string, known: (title: string) => boolean, locale?: AppLocale): { text: string; firm: boolean } | undefined {
  if (usesCommands(locale)) {
    const intent = parseIntent(said, locale);
    if (ORDERS.includes(intent.kind) || (intent.kind === 'correct' && intent.to)) return { text: said, firm: true };
    return;
  }
  let text = said.replace(/[.,!…~\s]+$/, '').trim();
  // "추가해 주" is on its way to 주세요 or 주어. The order has been said.
  const short = text.replace(/\s*주(?:세|시|십|십시)?$/, '');
  if (short !== text && ORDERS.includes(parseIntent(short).kind)) text = short;
  const leaving = text.match(LEAVING);
  if (leaving) return { text: leaving[1] + ' 거기 말고', firm: true };
  const now = parseIntent(text);
  // Several things: drawn once the last of them has been said.
  const parts = clauses(text);
  if (parts.length > 1) return ORDERS.includes(parseIntent(parts.at(-1)!.text).kind) ? { text, firm: true } : undefined;
  // "포장 뒤에 반품 말고 교환" is still about to say what to do with it.
  const making = [place, within, front].some(rule => rule.test(text.split('말고')[0]));
  if (now.kind === 'correct' && !making) return now.to && { text, firm: true };
  if (ORDERS.includes(now.kind)) return 'loose' in now && !BEGUN.test(text) && !/[가-힣]{2,}\s*(?:줘|주어|주세요|하자|넣자)$/.test(text) ? undefined : { text, firm: true };
  // What to add has been said to its end, and it has no name.
  if (now.kind === 'ask' && now.open && now.open.kind !== 'rename') return;
  if ((now.kind === 'talk' && now.why !== 'unknown') || (!['talk', 'ask', 'correct'].includes(now.kind)) || TURNED.test(text)) return;
  const whole = text.replace(BEGUN, ''), begun = whole !== text;
  // "포장 새" may go on to 새로, and after "포장을 예쁘" only the name is sure.
  for (const stem of begun ? [whole] : new Set([whole.replace(/(\S)\s+(?:하|한|새|다|또|추|얼|빨|바|지|좀|더)$/, '$1'), whole, whole.replace(/([을를])\s+\S+$/, '$1')])) {
    const made = unfinished(stem, begun, known);
    if (made) return made;
  }
}
function unfinished(stem: string, begun: boolean, known: (title: string) => boolean): { text: string; firm: boolean } | undefined {
  const guess = (kind: Intent['kind'], whole: string, firm: boolean) => {
    const made = parseIntent(whole);
    return made.kind === kind && !('loose' in made) ? { text: whole, firm } : undefined;
  };
  if (named.test(stem) || (begun && /로$/.test(stem))) {
    const settled = /(?:로|라고)$/.test(stem);
    const rename = guess('rename', (settled ? stem : withRo(stem)) + ' 바꿔 줘', settled);
    if (rename && !/(?:서|랑|하고)\s/.test(stem.replace(/^.*(?:이름|제목)/, ''))) return rename;
  }
  if (within.test(stem)) return guess('insert', stem + ' 추가해 줘', begun);
  if (front.test(stem) && !place.test(stem)) return guess('before', stem + ' 추가해 줘', begun);
  if (place.test(stem)) return guess('after', stem + ' 추가해 줘', begun);
  const memo = stem.match(/^(.+?)\s*메모(?:를|도|하나|\s하나)?$/);
  // The name of a memo that is there most likely means that memo.
  if (memo) return !begun && known(memo[1]) ? undefined : guess('note', stem + ' 추가해 줘', begun);
  if (/(?:서|랑|하고|와|과)\s+\S/.test(stem)) return guess('connect', stem + ' 이어 줘', begun);
}

/** A short word on what is being heard. */
export function describe(command: AgentCommand, title: (id: string) => string): string {
  switch (command.type) {
    case 'add': return command.kind === 'note' ? ui('메모 ‘{0}’', command.title) : command.after ? ui('‘{0}’ 뒤에 ‘{1}’', title(command.after), command.title) : ui('‘{0}’ 노드 추가', command.title);
    case 'insert': return '‘' + title(command.source) + '’ → ‘' + command.title + '’ → ‘' + title(command.target) + '’';
    case 'rename': return '‘' + title(command.id) + '’ → ‘' + command.title + '’';
    case 'plan': return command.steps.map((step, i) => i + 1 + '. ' + describe(step, id => { const made = /^\$(\d)$/.exec(id), from = made && command.steps[Number(made[1]) - 1]; return from && 'title' in from ? from.title : title(id); })).join(' / ');
    case 'connect': return ui('‘{0}’ → ‘{1}’ 잇기', title(command.source), title(command.target));
    case 'arrange': return ui('가지런히 정리');
    case 'edit': return ui('보드 고치기');
    default: return ui(command.type === 'undo' ? '방금 편집 되돌리기' : '되돌린 편집 다시 적용');
  }
}

/** Draws a guess without the server. Nothing when it could not be made like this. */
export function sketch(doc: FlowDoc, command: AgentCommand): Op[] {
  if (command.type === 'undo' || command.type === 'redo') return [];
  const own = (n: number) => ({ node: 'submarine-live-node' + (n || ''), edge: 'submarine-live-edge' + (n || '') });
  try { return planCommand(doc, command, command.type === 'plan' ? command.steps.map((_, i) => own(i)) : command.type === 'edit' ? command.ops.map((_, i) => own(i)) : [own(0)]).ops; }
  catch (error) { if (error instanceof CommandError) return []; throw error; }
}
