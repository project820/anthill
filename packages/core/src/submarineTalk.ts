import type { AssistantMessage } from './types.ts';
import type { AgentProposal, SubmarineCode, SubmarineStatus } from './agentCommand.ts';

/**
 * The talk that goes on between a person and one model. 7: what goes is the same as in 6, and it is told in full: also what was
 * written into a node, the names and texts of what goes in and out, the kind of a line, and that the AI beside the board is told
 * of the talk. 6: the way it goes to a Claude model, by the Claude Code of this Mac and no
 * longer over OpenCodex. What goes is the same as in 5: the titles and texts of the nodes, the names and the meaning of the
 * lines, and the order all of it stands in, what was said to the assistant beside the board lately, what is said once it is on,
 * what was pointed at or lay under the pointer meanwhile, and what a preview holds. Never what is folded away and never sound.
 */
export const SUBMARINE_TALK_SCOPE = 7;
/** body: how much of one text goes up by itself. bodies: of all that go up at a time. read: when more was asked for. */
export const TALK_LIMITS = { text: 2000, points: 8, said: 40, nodes: 60, lines: 100, body: 2000, bodies: 12_000, read: 20_000 } as const;

/** Whether the Claude Code of this Mac asks the model, by its own login. Every other model is asked over OpenCodex. */
export const byClaudeCode = (model: string) => model.startsWith('anthropic/');

/** Whether anything was said at all. A recogniser writes a dot for a noise. */
export const worded = (text: string) => /[\p{L}\p{N}]/u.test(text);
const lettersOf = (text: string) => text.normalize('NFC').replace(/[^\p{L}\p{N}]/gu, '');
/** "멈춰" and nothing else, however often. It never waits for anything. */
const STOPS = /^(?:아|아니(?:야|요)?|잠깐만?요?|잠시만?요?|이제|좀)*(?:(?:멈춰|스톱|스탑|stop|정지|중지|그만)(?:해)?(?:줘|주세요|주어)?요?)+$/i;
export const stopsOnly = (text: string) => STOPS.test(lettersOf(text));

const HOLDS = new RegExp([
  '(?<!까|나쁘)지\\s*(?:마(?![가-힣])|마[세요라]|말[고아자라]|않|못)', '(?<![가-힣])[안못]\\s+(?=[가-힣])|(?<![가-힣])(?:안|못)\\s?(?:해|할|하|돼|되)', '말고|빼고', '아직|나중|이따|잠깐|잠시|기다려|보류|미루|미뤄|멈춰|그만',
  '취소(?:해|하자|할|$)', '(?<![가-힣])(?:아니(?!면)|아뇨|싫|별로|글쎄|이상(?:해|한데|하네))|틀렸|잘못|모르겠|고민|생각(?:\\s*좀)?\\s*해\\s*볼', '(?<![a-z])(?:no|nope|not|wait)(?![a-z])',
].join('|'), 'i');
/** Turned down or put off: "하지 마", "그거 말고", "아직", "잠깐". */
export const holdsBack = (text: string) => HOLDS.test(text.normalize('NFC').trim().replace(/[\s.,!~…]+$/, ''));
const ASKS = new RegExp([
  '\\?', '(?<!니)까요?(?![가-힣])', '(?<![가-힣])(?:뭘|뭔|뭐(?:야|지|가|를|로|라|예|에|였|하|$|\\s*(?:있|하|더|해))|무엇|무슨|어떤|어떻게|어때|어디|언제|누구|누가|왜|몇|얼마)', '(?:나요|[은는인던]가요?|는지|냐)$', '(?:하|되|있|없|맞|했|됐|거|보이)니$', '(?:되|하|있|없|맞|했|됐|었|겠)나$',
  '(?:저장|확정|적용|반영)[은는이가]?\\s*(?:했|됐|된|되)\\S*$', '[한된간온는던]\\s*(?:거|건|것)(?:야|지|에요|예요|니)?$', '수\\s*(?:있|없)', '궁금',
].join('|')), TELLS = /(?:읽어|설명해|요약해|비교해|확인해|알려|가르쳐|보여|들려|말해|찾아)\s*(?:줘|주|달|봐(?!도|서|야|\s*(?:줬|주))|$)|(?<!해\s*)봐\s*(?:줘|주)|살펴|훑어|궁금/, HUMS = /^(?:음|흠|아|으|오|에)+$/;
/** "저장해 줄래?" asks for it and not about it. */
const POLITE = /줄래요?\s*\?*|주실래요?\s*\?*|주시겠(?:어요?|습니까)\s*\?*|줄\s*수\s*있(?:어|나|니|을까|는지)요?\s*\?*/g;
/** Put off or spoken against. Only a yes is measured by it: anything else may well be about tomorrow. */
const LATER = /있다가|(?:좀|조금)\s*있다(?![가-힣])|내일|더\s*(?:보고|볼게|봐야|보자)|금지|곤란/;
/** A plain order to save that ends the sentence. */
const ORDER = /(?<![가-힣])(?:저장|확정|적용)\s*(?:해(?:\s*(?:줘|주세요))?요?|하자)$/;
/** What may stand before such an order without speaking against it: "아니", "안 바꿔도 돼", "별로 고칠 거 없어", and "나중에 바꾸고" before "일단". Not when it is said of the saving. */
const EXCUSED = new RegExp('(?<![가-힣])(?<!(?:저장|확정|적용)[가-힣]{0,2}\\s*)(?:' + [
  '^(?:(?:아|어|음|응|네|아니(?:야|요|에요)?|아뇨)[\\s,.]+)*(?:아니(?:야|요|에요)?|아뇨)', '(?:안\\s*[가-힣]+|[가-힣]+지\\s*않아)도\\s*(?:돼요?|됩니다|되(?:니까|고))', '(?:별로\\s*)?(?:더\\s*)?[가-힣]+\\s*(?:거|것|게|건|데)[은는도]?\\s*없(?:어|네|다|고|으니까?|습니다)요?',
  '(?:나중에?|이따가?|있다가|내일)(?=\\s(?:.*\\s)?[가-힣]*(?:고|게요?|자)[\\s,.]+(?:일단|우선|지금|그냥|이대로|그대로)(?:은|은요)?\\s)',
].join('|') + ')(?![가-힣])', 'g');
/**
 * Whether these words may say yes to what is shown, along with whatever else they say. Not a question, not a "not yet", and
 * not when something is to be read out or explained. An order to save at the end counts for
 * more than a "아니" before it. The window sends the card only with such words, and the server takes the model's word for the
 * yes only then.
 */
export function mayAgree(text: string): boolean {
  const all = text.normalize('NFC').replace(POLITE, '줘').trim().replace(/[\s.,!~…]+$/, ''), said = ORDER.test(all) ? all.replace(EXCUSED, ' ') : all;
  return worded(said) && !HUMS.test(lettersOf(said)) && !holdsBack(said) && !LATER.test(said) && !ASKS.test(said) && !TELLS.test(said);
}

/**
 * What was written down, without the noises that were once taken for words and without what was answered to them. An answer that
 * showed an edit stays, and so does one that real words before the noise were still waiting for. Nothing is deleted by this.
 */
export function withoutNoise<Message extends Pick<AssistantMessage, 'role' | 'body' | 'submarine'>>(messages: readonly Message[]): Message[] {
  let noise = false, waiting = false;
  return messages.filter(({ role, body, submarine }) => {
    if (!submarine) return true;
    const answers = noise && !waiting && role === 'assistant' && !submarine.edit;
    noise = role === 'user' && !worded(body);
    waiting = role === 'user' && (waiting || !noise);
    return !noise && !answers;
  });
}

/** The model that listens, by the names the person is asked with. */
export interface TalkOffer { model: string; name: string; vendor: string }
/** left: something was said before that this talk is not told of, because it may be about what is folded away. */
export type TalkOpened = TalkOffer & { left?: true };
export type TalkStatus = SubmarineStatus & { talk?: TalkOffer };
/**
 * sure: clicked, circled or shaken at. rest: the pointer was there, meant or not. Also a node that was clicked long before.
 * said: the words that were being said about then. Without it nothing was, or the time is not known.
 */
export interface TalkPoint { how: 'sure' | 'rest'; said?: string; nodes: string[] }
export interface TalkWords { text: string; points?: TalkPoint[]; /** The places on screen, for a board that still arranges itself. */ layout?: { id: string; x: number; y: number }[]; /** The version of the board that the person knew when these words began. */ rev?: number;
  /** The proposal that was on the screen before these words began. Only that one can be meant by "그걸로 하자". */ card?: string }

/** A proposal that was shown in the talk, and what came of it. */
export interface TalkEdit { proposal_id: string; summary: string; state: 'open' | 'saved' | 'withdrawn' | 'replaced' | 'undone' }

/** What comes back while the model answers. The last one is done or error. */
export type TalkStep =
  /** again: the connection was made anew, and the answer begins from the start. */
  | { type: 'heard'; joined?: true; again?: true }
  | { type: 'delta'; text: string }
  | { type: 'point'; nodes: string[] }
  /** An edit is being worked out at these nodes. What was shown before no longer holds. */
  | { type: 'working'; nodes: string[] }
  /** request: what the preview was worked out from. The binding inside the proposal covers both. */
  | { type: 'proposal'; request: Record<string, unknown>; proposal: AgentProposal & { binding: string } }
  | { type: 'withdrawn' }
  /** The person has agreed to the proposal that is shown. The screen saves it once the answer is over, as its button does. */
  | { type: 'confirm'; proposal_id: string }
  /** continued: newer words were joined to this answer, which goes on in their stream. empty: nothing was said and nothing done. What is shown stays. */
  | { type: 'done'; continued?: true; empty?: true }
  /** The words came to no answer. What was shown before them is taken down as well. */
  | { type: 'error'; code: SubmarineCode; message: string };
/** One JSON line each. turn: the number of the words it answers. Streams may overtake each other, and older ones no longer change what is shown. */
export type TalkEvent = TalkStep & { turn: number };
