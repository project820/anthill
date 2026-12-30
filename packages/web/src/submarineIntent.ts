import type { AppLocale } from '@aflow/core';
import { commandWords, readCommand, usesCommands } from './submarineCommands.ts';

/** Reads one Korean sentence as an order to the board. Everyday ways of saying the things of the first demo are orders.
 * Everything else, and everything unclear, changes nothing. Nothing here writes: a command is still previewed and confirmed. */
import {hangulEnding as ending} from './labels.ts';
export {josa} from './labels.ts';

/** What the sentence points at. nth counts the pointing words of the sentence, so each can be matched with where the wand was. */
export type Ref =
  | { type: 'point'; word: string; nth: number; /** "이 검토": what the pointed node must be. */ noun?: string }
  | { type: 'name'; text: string }
  /** "그 다음 노드", "포장 앞 단계": found along the lines. text: it may also be a name. */
  | { type: 'next'; of: Ref; text: string } | { type: 'prev'; of: Ref; text: string }
  /** "방금 추가한 것", "직전 단계", "맨 끝". */
  | { type: 'made' } | { type: 'prior' } | { type: 'first' } | { type: 'end' }
  /** Not said: what the talk is about right now. */
  | { type: 'context' };

/** "A와 B 사이에". or: other ways to read the two names, as in "결과 확인과 포장". pair: "이 둘 사이에". */
export type Between = { from: Ref; to?: Ref; or?: [Ref, Ref][]; /** "A에서 B로": only a line that goes this way was meant. */ directed?: true; pair?: undefined } | { pair: true };
type Order =
  | { kind: 'note'; title: string; near?: Ref }
  | { kind: 'step'; title: string }
  /** loose: no place was said. branch: "별도 갈래로", or false when that was turned down. join: "뒤에 포장 이어 줘", where 포장 may be there already. */
  | { kind: 'after'; title: string; target: Ref; loose?: true; branch?: boolean; join?: true }
  | { kind: 'before'; title: string; target: Ref }
  | { kind: 'insert'; title: string; between: Between }
  | { kind: 'rename'; title: string; target: Ref }
  | { kind: 'connect'; from: Ref; to: Ref };
export type Intent =
  /** instead: it began with "아니", so it takes the place of what is shown. */
  | Order & { instead?: true }
  | { kind: 'undo' }
  | { kind: 'redo' }
  /** "거기 말고 여기". Without to, only the old target was turned down. A name may also be the new title. */
  | { kind: 'correct'; to?: Ref; not?: Ref; slot?: 'from' | 'to' }
  /** "별도 갈래로 해 줘", "사이에 넣어 줘": only how the shown step hangs together with the others. */
  | { kind: 'way'; way: 'branch' | 'between' }
  /** Only a target, as an answer to a question or to begin with. */
  | { kind: 'pick'; target: Ref }
  | { kind: 'cancel' }
  | { kind: 'stop' }
  /** Only a hesitation: more is to come. no: it turned something down. */
  | { kind: 'wait'; no?: true }
  /** Never an approval: approving takes the button. */
  | { kind: 'affirm'; explicit?: true }
  | { kind: 'refuse'; what: 'delete' | 'run' | 'external' | 'approve'; say: string }
  | { kind: 'talk'; why: 'question' | 'negated' | 'conditional' | 'unknown'; say: string; /** It turns down cancelling or stopping, so what is shown stays. */ keeps?: true }
  /** open: what is known already. Only the name is missing. joined: it ended in 이어져, which may be 이어 줘 or a description. */
  | { kind: 'ask'; say: string; joined?: true; /** No place was said either. */ loose?: true; /** Not even that there is a name to come: "아니 포장 뒤에 넣어 줘" may move what is shown. */ bare?: true; instead?: true;
      open?: { kind: 'note'; near?: Ref } | { kind: 'rename' | 'before'; target: Ref } | { kind: 'after'; target: Ref; branch?: boolean } | { kind: 'insert'; between: Between } };

const POINT = '이거|이것|이건|이걸|이게|요거|여기|요기|이쪽|저거|저것|저건|저걸|저기|저쪽|거기|그거|그것|그건|그걸|그쪽';
const pointing = new RegExp('(?<![가-힣])(?:(' + POINT + ')(?=$|[^가-힣]|서|에|로|으로|을|를|은|는|이|야|요|랑|하고|와|과|의|도|만|다)|(이|저|그|요)(?=\\s+[가-힣]))', 'g');

/** The pointing words of a sentence, in order. The words of speech recognition are matched with the same rule. */
export function pointingWords(text: string, locale?: AppLocale): string[] {
  if (usesCommands(locale)) return commandWords(text, locale);
  return [...mask(text).text.matchAll(pointing)].map(m => m[1] ?? m[2]);
}

const ABLE = '줄\\s*수\\s*(?:있어|있나|있을까)요?';
// Northpole writes 주어 for 줘. It counts only here, after a verb, and only at the end.
const END = '(?:\\s*(?:(?:놔|둬)\\s*(?:줘|주어)|주어[요라]?|줘라|줘요|줘봐요?|줘|주세요|주십시오|줄래요?|' + ABLE + '|주면\\s*(?:좋겠어|돼|고맙겠어)요?|주라|주자|봐|보자|버려|놔|둬|두자|야\\s*(?:해|돼|겠다|겠어)요?|라|요))?';
const tail = (verbs: string) => new RegExp('^(.*?)\\s*(?:' + verbs + ')' + END + '$');
const HOPE = '좋겠(?:어|다|네|는데)요?';
/** "배송이 있어야 해": what is wished for stands before it as the subject. */
const WISH = new RegExp('^(.*?)\\s*(?:있으면\\s*' + HOPE + '|필요해요?|(?:있어|와|들어가)야\\s*(?:해|돼|겠다|겠어)요?)$');
const ADD = tail('(?:이어(?:서)?\\s*)?(?:추가(?:해|하자|할게|하고\\s*싶어|하면\\s*' + HOPE + '|했으면\\s*(?:해|' + HOPE + '))?|넣(?:어|자|을게|고\\s*싶어|으면\\s*' + HOPE + ')|만들(?:어|자|고\\s*싶어)|생성(?:해|하자)|달(?:아|자)|남(?:겨|기자|기고\\s*싶어)|적(?:어|자)|써|붙(?:여|이자)|끼(?:워(?:\\s*넣(?:어|자))?|우자)|삽입(?:해|하자)|집어\\s*넣어)|(?<=메모)(?:해|하자)');
const RENAME = tail('바(?:꿔|꾸자|꿀래|꾸고\\s*싶어)|변경(?:해|하자)?|고(?:쳐|치자)|수정(?:해|하자)?');
/** "이름은 포장으로 하자", "포장이라고 부르자", and the same without its verb. */
const CALLED = new RegExp('^((?:.*\\s)?(?:이름|제목)(?:을|를|은|는|도|만)?\\s+.+(?:로|라고)|.+라고(?=\\s*(?:불러|부르자)))(?:\\s*(?:해|하자|할게|가자|불러|부르자)' + END + ')?$');
const CONNECT = tail('이어|잇자|연결(?:해|하자|시켜|하고\\s*싶어)?|그어|긋자|그려');
/** "A에서 B로 이어져", and nothing around it. */
const JOINED = /^.+서\s+.+로\s*이어\s*져$/;
const DELETE = tail('지워|삭제(?:해)?|없애|빼|제거(?:해)?|날려|치워');
const RUN = tail('실행(?:해|하자|시켜)?|(?<!되)돌려|가동해|시작해');
const EXTERNAL = tail('보내|올려|공유(?:해)?|전송(?:해)?|게시(?:해)?|배포(?:해)?|업로드(?:해)?|푸시(?:해)?|커밋(?:해)?|전달(?:해)?|(?<=라고\\s?)(?:해|시켜)');
const APPROVE = tail('승인(?:해)?|허가(?:해)?|결재(?:해)?');

const full = (body: string) => new RegExp('^(?:' + body + ')$', 'i');
const NO = '(?:(?:아니(?:야|다|요|에요|오)?\\s*)+)';
/** "정정할게", "다시 말할게": says that a correction comes. It means what "아니" means and is never part of a name. */
export const ANNOUNCED = '(?:정정할\\s*(?:게|거|것)\\s*있(?:어|는데|습니다)요?|(?:정정|수정)(?:을\\s)?\\s*(?:할\\s*[게께]|하겠습니다|합니다|하자면|할래)요?|정정해\\s*(?:줘|주세요|주어)요?|' +
  '(?:다시|고쳐|바꿔|정확히|제대로)\\s*말(?:할\\s*[게께]|하겠습니다|합니다|하자면|하면|할래|해\\s*볼\\s*게|씀드릴\\s*게|씀드리면|씀드리자면|씀드리겠습니다)요?|' +
  '(?:고칠|바꿀|바로잡을)\\s*게요?|(?:[내제]가\\s*)?잘못\\s*말(?:했\\S*|한\\s*거\\S*)|말(?:이|을)?\\s*(?:헛|잘못)\\s*(?:나왔|했)\\S*|말\\s*실수(?:했\\S*|야|네요?))';
const TAKING_BACK = new RegExp('^(?:(?:아니(?:야|다|요|에요|오)?\\s*|(?:잠깐만?요?|잠시만?요?|아|어|음+|그게|그럼|미안(?:해|합니다)?요?|죄송(?:해|합니다)요?)\\s+)*' + ANNOUNCED + '(?:\\s+|$))+');
/** What a name was corrected from in the same breath. */
const BEFORE_IT = new RegExp('^.*\\s(?:말고|아니|' + ANNOUNCED + ')\\s+');
/** Talk around a name: "미안 …", "내 말은 …", "틀렸어 …". */
const AROUND = /^(?:다시|그냥|그게|정확히(?:는)?)\s|(?:^|\s)(?:(?:정정|바꾸|바꿔|바꿀|고치|고쳐|고칠|틀리|틀렸|틀린|잘못|미안|죄송|취소[하해])\S*|말(?:은|을|이|하\S*|한|해\S*|했\S*)|(?:이름|제목)[은는을를])\s|\S*(?:줘|주세요|한다|했다|이다|된다|할게|할께|을게|했어|었어|았어|렸어|됐어|겠어|네|거든|잖아|이야|니까|아니라|아니고|습니다|자면|취소하고|됐고)요?\s/;
const signs = /[\s.,!?…~]+/g;
/** What is shown, as it is spoken of: "그거", "방금 건", "그 제안", "그렇게". */
const SHOWN = '(?:[그이저](?:거|것|건|걸|게)|(?:방금|아까)\\s*(?:(?:말한|한|그)\\s*)?(?:거|것|건|걸)|[그이저]\\s*(?:제안|안|미리보기|카드|방식)|(?:제안|미리보기|카드)|[그이저]렇게)(?:은|는|이|가|을|를)?';
/** Said of it, that it is wrong. Only whole predicates, so "틀린 그림 찾기" and "잘못된 배송 처리" stay names. */
const SEEMS = '(?:거|것)\\s*같(?:아|은데|네)';
const WRONG = '(?:아니(?:야|고|라|에요|네|잖아)|아닌(?:데|\\s*' + SEEMS + ')|틀(?:렸(?:어|다|네|는데|잖아|습니다)|린(?:데|\\s*' + SEEMS + '))|잘못\\s*(?:(?:됐|했)(?:어|다|네|는데|잖아|습니다)|된\\s*' + SEEMS + ')|별로(?:야|예|에|네|다|인데|입니다)|싫(?:어|은데|다|네)|이상(?:해|한데|하네|하다)|(?:마음|맘)에\\s*안\\s*(?:들어|든다|드네|드는데))요?';
/** A sentence that begins by turning down what is shown, however that is put. What it goes on to say is told apart from it. */
const REFUSAL = new RegExp('^(?:[아어음]\\s+)?(?:(?:(?:' + SHOWN + '\\s*)?' + WRONG + '|' + SHOWN + '\\s*(?:말고(?:요|는)?|빼고|취소하고|버리고|관두고|접고))(?:\\s+|$))+');
/** Whether a sentence begins by taking back what was before it. */
export const takesBack = (text: string) => { const plain = text.replace(signs, ' ').trim(); return /^(?:[아어]\s+)?아니/.test(plain) || TAKING_BACK.test(plain) || REFUSAL.test(plain); };
/** The same at the end of a remark: "이름이 틀렸어". */
export const rejects = (text: string) => takesBack(text) || new RegExp('(?:^|\\s)' + WRONG + '$').test(text.replace(signs, ' ').trim());
/** How many words of it do so. */
export function refusalLength(text: string): number {
  let plain = text.replace(signs, ' ').trim(), all = 0;
  for (;;) {
    const head = (plain.match(REFUSAL) ?? plain.match(TAKING_BACK) ?? plain.match(new RegExp('^(?:[아어]\\s+)?' + NO + '(?:말고\\s+)?(?=\\s*\\S)')))?.[0].trim();
    if (!head) return all;
    all += head.split(' ').length;
    plain = plain.slice(head.length).trim();
  }
}
/** Whether more than the name may be in this title, because the sentence corrects something. */
export const muddled = (title: string, said: string) => new RegExp('(?:^|\\s)' + ANNOUNCED + '(?=\\s|$)').test(title) || (takesBack(said) && AROUND.test(title));
const DROP = '(?:취소(?:해)?' + END + '|됐어요?|됐고|그만\\s?(?:둬|두고)|(?:지금은\\s*)?(?:그냥|그대로)\\s*둬|하지\\s*마|필요\\s*없어)';
/** "아니 됐어, 취소해": said in more than one way at once. What is dropped may be named, but only as what is shown. */
const CANCEL = full('(?:아\\s+)?(?:잠깐만?\\s*)?' + NO + '?(?:(?:그거|그건|이거|이건|(?:[이그]\\s+)?(?:제안|미리보기|카드))(?:은|는|을|를)?\\s+)?' + DROP + '(?:\\s*(?:그냥\\s*)?' + DROP + ')*');
/** Sounds before the sentence. "잠깐" is one only right before a pointing word: it may also begin a title. */
const HESITATION = new RegExp('^(?:음+|어+|아|자|아무튼|암튼|어쨌든|여하튼|하여튼|그나저나|오케이|좋아요?(?=\\s)|저기요|그럼|그러면|그러니까|그니까|있잖아|근데|그런데|그리고|이제|대신|좀|또|잠깐만?요?(?=\\s+(?:' + POINT + '|[이저그]\\s)))\\s+');
/** What was said before the order as a sentence of its own: "다시 할게", "잠깐 딴 데 봤어", "아 맞다". Told by how Korean ends a sentence, not by what it says. */
const closed = (consonant: number) => '[' + Array.from({ length: 399 }, (_, i) => String.fromCharCode(0xac00 + i * 28 + consonant)).join('') + ']';
const ENDED = '\\S*(?:(?![있겠밌])' + closed(20) + '(?:어|다|지|네|는데|거든|습니다)|' + closed(8) + '(?:게|께)|(?!빨|갈)' + closed(8) + '래|' + closed(17) + '니다|\\S하자|(?<=(?:다시|이어서|계속|마저)\\s)하자|맞(?:다|아)|거든|잖아)요?';
const PREFACE = new RegExp('^((?:.*\\s)?' + ENDED + ')\\s+(?=\\S)');
/** How something is done, which is never part of what it is called. */
const MANNER = '(?:새로|새로이|추가로|다시|또|얼른|빨리|바로|지금|좀|한\\s?번|더)', ONE = '(?:하나|한\\s*개|한\\s*장)(?:만|를|가|이)?';
/** The same words where they stand right before the verb. */
const HOW = new RegExp('(?:\\s+(?:' + MANNER + '|(?:하나|한\\s*개)(?=\\s+' + MANNER + ')|(?<=' + MANNER + '\\s+)(?:하나|한\\s*개)))+$');
/** "새로 온 손님", "새로 고침": there it belongs to the name. */
const NEWLY = new RegExp('^새로\\s+(?:고침|(?!권한|제한|기한)[가-힣]*(?:[온긴뀐든된한린운은]|는|하기|[해워어아]진))(?:\\s|$)');
const LEADING = new RegExp('^(?:(?:하나|추가로|또|얼른|빨리|새로)\\s+)+(?=\\S)');
/** The object of the sentence and what stands between it and the verb: "후기 요청을 | 예쁘게". */
function object(part: string): { name: string; rest: string } | undefined {
  for (const { index } of part.matchAll(/(?<=\S)[을를](?=\s+\S)/g)) {
    const name = part.slice(0, index), last = ending(name);
    if (last !== undefined && (part[index] === '을') === last > 0) return { name, rest: part.slice(index + 1).trim() };
  }
}
/** "다시 후기 요청": it may be done again, or be called so. The two ways to read it. With one word after it, as in "다시 확인", it is a name. */
export function twoWays(title: string): [string, string] | undefined { const rest = title.match(/^다시\s+(\S+\s+\S.*)$/)?.[1]; return rest ? [rest, title] : undefined; }
const FILLER = /\s(?:음+|어+|그러니까|그니까|있잖아|뭐지|뭐냐|좀)(?=\s)/g;
const URGING = /\s+(?:빨리|제발|부탁해요?|고마워요?|알겠지|응|지금|바로)$/;
const PAUSING = '(?:(?:아니(?:야|다|요|에요|오)?|잠깐만?요?|잠시만?요?)\\s*)';
const STOP = full('(?:아\\s+)?' + PAUSING + '*(?:멈춰|스톱|스탑|정지|중지(?:해)?|그만(?:해)?)' + END);
const WAIT = full('(?:[아어]\\s+)?(?:' + PAUSING + '+(?:기다려' + END + ')?|기다려' + END + ')');
const YES = '(?:응|네|예|그래|좋아|맞아|오케이|ok|고마워)요?';
const AFFIRM = full('(?:' + YES + '\\s*)+(?:(?:그렇게|그대로)\\s*)?(?:(?:해|진행해|적용해|확정해|저장해)' + END + ')?|(?:그렇게|그대로)\\s*해' + END + '|(?:확정|적용|저장|진행)(?:해)?' + END);
const LAST = '(?:(?:방금|아까|마지막|직전|조금\\s*전)(?:에)?\\s*)?(?:(?:네가|한|추가한|바꾼|만든|이은|연결한|적용한|되돌린|취소한)\\s*)*(?:(?:것|거|건|걸|편집|작업|변경|수정)(?:을|를|만)?\\s*)?';
const UNDO = full(NO + '?' + LAST + '(?:원래대로\\s*)?(?:되돌려' + END + '|되돌리기|되돌리자|(?:실행\\s*)?취소(?:해)?' + END + '|원래대로(?:\\s*해' + END + ')?)');
const REDO = full(NO + '?' + LAST + '다시\\s*(?:실행|적용|살려|복원|해)(?:해)?' + END + '|' + LAST + '복원해' + END);

const NEGATED = /(?:하|우|꾸|넣|들|기|달|빼|내|치|이|리|적|쓰|두)지\s*(?:마|말|않)|(?:^|\s)안\s+(?:바|추가|지|넣|만들|해도|해\s|돼)/;
const CONDITION = /만약|만일|이라면|(?:하|되|으|꾸|우|내|치|추|주|리|기)면(?=\s|$)|좋겠/;
const QUESTION = /(?:까|까요|나요|니|냐|는가|인가|은가|나|거야|했어|됐어|했지|있지)$|뭐|뭘|무엇|무슨|어떤|왜|어떻게|어때|어떨|어디|언제|누구|누가|몇|얼마|수\s*있|있어$|설명해|알려|보여|요약/;
export const ASKED_FOR = /(?:^|\s)(?:뭐|뭘|뭔가|무엇|무슨|어떤|어디|누가|왜)/;
const SECOND_ORDER = /줘\s+\S|(?:추가해|넣어|만들어|남겨|적어|바꿔|이어|연결해|지워|실행해)\s*주어[요라]?\s+\S|(?:추가|삭제|실행|연결|변경|배포|전송)하고\s|(?:바꾸|지우|넣|만들|잇|옮기|보내|빼)고\s|그리고\s/;
/** "메모 추가해 줘, 입금 확인": the rest of the sentence came after its verb. */
const TURNED = /^(.*?(?:추가해|넣어|만들어|남겨|적어|바꿔|이어|연결해)\s*(?:줘|주어|주세요|둬|봐))\s+(.+)$/;
/** "별도 갈래로": the lines that are there stay. "두 가지 맛" is a number. */
const BRANCH = /(?:^|\s)(?:(?:별도의?|별개의?|다른|새|새로운|또\s*다른|옆)\s*(?:갈래|가지|분기|경로|길)(?:로|를|에)|(?<!(?:한|두|세|네|여러|몇)\s*)(?:갈래|가지|분기)로|별도로|별개로|갈라(?:서|지게|져서))(?:\s*(?:내서|만들어서?|나눠서?|나누어서?|빼서))?(?=\s|$)/;
/** 따로 is one only next to the place or the verb: "따로 포장" may be a name. */
const APART = /(뒤에|다음에|에서|아래에|밑에)\s*따로(?=\s)|\s따로$/;
/** "따로 빼지 말고", "갈래 말고", "사이에 끼우지 말고": how it is not to hang together. */
const NOT = '(?:말고|(?:[가-힣]+지)\\s*(?:말고|말아\\s*(?:줘|주세요)?|마(?:세요)?|않고|않게|말))(?:요)?(?=\\s|$)';
const NO_BRANCH = new RegExp('(?:^|\\s)(?:(?:(?:별도의?|별개의?|다른|새|새로운)\\s*)?(?<!(?:한|두|세|네|여러|몇)\\s*)(?:갈래|가지|분기)(?:로|를|는|은)?|따로|별도로|별개로|동시에)(?:\\s*따로)?\\s*' + NOT, 'g');
const NO_BETWEEN = new RegExp('(?:^|\\s)(?:(?:사이|중간)에(?:는)?\\s*' + NOT + '|(?:(?:사이|중간)에\\s*)?끼(?:우|워\\s*넣)지\\s*(?:말고|말아\\s*(?:줘|주세요)?|마(?:세요)?|않고)(?=\\s|$))', 'g');
function denied(text: string): { text: string; no?: 'branch' | 'between' } {
  const branch = text.replace(NO_BRANCH, ' '), left = branch.replace(NO_BETWEEN, ' '), no = branch !== text ? left !== branch ? undefined : 'branch' as const : left !== text ? 'between' as const : undefined;
  return no ? { text: left.replace(/\s+/g, ' ').trim(), no } : { text };
}
/** Words of a place that no rule above could read: "배송 쪽으로 가는 길에 주소 확인". They are no part of a name, and no other place may be taken for them. */
const UNREAD = /(?:^|\s)(?:길|선|데|곳|옆|곁|직전|직후|자리|근처|(?<!\d\s*(?:일|시간|분|주|달|개월|년)\s)(?:전|후))(?:에다가?|에는?|으로|로)\s+\S|(?:쪽|경로|갈래|방향|구간)(?:에다가?|에서|에는?|으로|로)\s+\S/;
const ON_THE_WAY = /(?:가는|이어지는|향하는)\s*(?:길|선|쪽|데|중간)(?:에다가?|에는?|으로|로)\s+\S/;
export const UNPLACED = '어느 자리인지 알아듣지 못했습니다. “접수와 포장 사이에 확인 넣어 줘”처럼 노드 이름으로 말해 주세요. 보드는 바꾸지 않았습니다.';
/** Whether a title that was not put in quotes still holds words of a place. */
export const misplaced = (title: string) => UNREAD.test(title);
/** Whether a branch of its own was asked for (true) or turned down (false). Only what was said for sure counts. */
export function branchWish(said: string): boolean | undefined {
  const { text, no } = denied(mask(said).text.replace(/[.,!?…~]/g, ' ').replace(/\s+/g, ' ').trim());
  if (no === 'branch') return false;
  return WAY[0][1].test(text.replace(new RegExp('^' + NO), '').trim()) || (BRANCH.test(text) && !/(?:갈래|가지|분기)로\s*(?:정리|통일|합)/.test(text)) || APART.test(text) || /(?:뒤에|다음에|에서)\s*따로\s/.test(text) ? true : undefined;
}
const BETWEEN = /^(.*?)\s*(?:사이|중간|가운데)(?:에다가?|에는?|엔|로)(?:\s+(.*))?$/;
/** "A랑 B 사이 X", with the particle swallowed. */
const CLIPPED = /^(.+(?:이랑|랑|하고|와|과)\s+.+?)\s+사이\s+(\S.*)$/;
const BEFORE = /^(.*?)\s*(?:바로\s*)?(?:앞에다가?|앞에는?|앞엔|앞쪽에|이전에)(?:\s+(.*))?$/;
const WAY = [
  ['branch', new RegExp('^(?:(?:그냥|이건|이거|그건)\\s*)?(?:(?:별도의?|별개의?|다른|새|새로운)\\s*)?(?:갈래|가지|분기)로(?:\\s*(?:추가해|추가|넣어|둬|두자|해|하자|빼|나눠|만들어|갈래)' + END + ')?$|^(?:별도로|별개로|따로)(?:\\s*(?:추가해|넣어|둬|해|빼|만들어)' + END + ')?$')],
  ['between', new RegExp('^(?:그\\s*)?(?:사이|중간|가운데)에(?:\\s*(?:추가해|넣어|끼워(?:\\s*넣어)?|해|둬)' + END + ')?$')],
] as const;
/** What was added last, by what was done with it. */
const ADDED = '(?:방금|아까|좀\\s*전에|조금\\s*전에|마지막에|마지막으로)\\s*(?:[내네]가\\s*)?(?:추가(?:한|된)|만든|넣은|끼운|끼워\\s*넣은|생긴|붙인)';
const MADE = new RegExp('^(?:' + ADDED + '\\s*(?:것|거|걸|노드|로드|단계|항목)?|방금\\s*(?:것|거|걸))$');
/** The same inside a sentence. The first group: it was said that it was added, so nothing else can be meant. */
export const MADE_SAID = new RegExp('(?<![가-힣])(?:(' + ADDED + ')\\s*(?:것|거|게|걸|건|노드|로드|단계|항목)|방금\\s*(?:것|거|게|걸|건))');
const NEXT = /^(.*?)\s*(?:바로\s*)?(다음|뒤|앞|이전)(?:에\s*있는|에\s*오는|의)?\s*(?:노드|로드|단계|항목|카드)$/;
const PLACE = /(?:^|\s*)(?:뒤에다가|뒤에다|뒤에는|뒤에|뒤엔|뒤쪽에|뒤로|다음\s*단계로|다음에는|다음에|다음엔|다음으로|아래에|밑에)(?:\s+|$)/;

const say = {
  empty: '들은 말이 없습니다. 다시 말하거나 글로 적어 주세요.',
  unknown: '보드에서 무엇을 할지 알아듣지 못해 그대로 두었습니다. 예: “입금 확인 메모 추가해 줘”',
  question: '보드에 적힌 것만 보고 답할 수 있습니다. 노드, 앞뒤 연결, 지울 때의 영향, 지금까지 한 일을 물어봐 주세요.',
  negated: '하지 말라는 말로 들어 보드를 바꾸지 않았습니다.',
  conditional: '조건이나 가정이 있어 보드를 바꾸지 않았습니다. 바꾸려면 “바꿔 줘”처럼 말해 주세요. 제목이면 따옴표로 묶어 글로 적어 주세요.',
  joined: '이어 달라는 말인지 확실하지 않아 그대로 두었습니다. 이으려면 두 노드의 이름을 넣어 “… 이어 줘”라고 말해 주세요.',
  two: '한 번에 하나씩 할 수 있습니다. 먼저 할 일 하나만 말해 주세요.',
  mixed: '하지 말라는 말과 시키는 말이 함께 있습니다. 할 일만 다시 말해 주세요.',
};
const refused = {
  delete: '서브마린은 말로 지우지 않습니다. 보드에서 직접 지워 주세요.',
  run: '서브마린은 말로 실행하지 않습니다. 실행 탭에서 직접 시작해 주세요.',
  external: '서브마린은 앤트힐 안의 보드만 다룹니다. 밖으로 보내거나 다른 곳에 시키지 않습니다.',
  approve: '승인은 사람이 직접 합니다. 서브마린이 대신하지 않습니다.',
} as const;

// Words that say what sort of thing, how many, or how it relates to what is there. A name has at least one word of its own.
const SORT = '(?:노드|로드|단계|스텝|메모|쪽지|항목|카드|칸|빈칸|박스|상자|블록|자리|빈자리|네모|공백|공간|틈|곳|데|쪽|가운데|요소|아이템|블럭|도형|사각형|포스트잇|태스크|액션|동작|순서|차례|기타|등등|거시기|할\\s*일|일|생각|아이디어|내용|과정|절차|작업|업무|것|거|걸)';
const COUNT = '(?:(?:한|두|세|네|다섯|여섯|한두|두어|두세|서너|너댓|몇|여러|\\d+)\\s*(?:개|가지|장|칸|줄|군데|놈)|하나|둘|셋|넷|몇몇)(?:정도|쯤|씩)?';
/** Lines and branches themselves: "갈래 하나", "이어지는 선". */
const LINKS = '(?:(?:이어지는|이어진|연결된|잇는|가는)\\s+)?(?:갈래|분기|선|길|연결선)';
const RELATED = '(?:관련\\s*있는|관련된?|관련한|비슷한|유사한|필요한|적당한|적절한|알맞은|어울리는|빠진|누락된|부족한|나머지|남은|다른|다음)';
const WITH = '(?:들)?(?:을|를|도|만|은|는|이|가)?';
const NAMELESS = new RegExp('^(?:(?:' + RELATED + '|한|딱|바로|정도|쯤|임시|(?:뭐|뭔가|무언가|무엇인가|이것저것|아무거나|아무\\s*거나|아무|뭐든|뭐라도)(?:를|을|도|만)?|새|새로|다시|새로운|빈|추가|추가로|추가적인|후속|하위|상위|세부|중간|그런|이런|저런|같은|똑같은|또|더|좀|전부|모두|모든|다|다양한|몇|여러|두|세|네|' + COUNT + WITH + '|' + SORT + WITH + '|' + LINKS + WITH + ')(?:\\s+|$))+$');
/** "배송 관련 단계", "배송 단계 몇 개": it says what they are about, but they are still to be thought of. */
const DESCRIBED = new RegExp('(?:^|\\s)(?:(?:' + RELATED + '|두|세|네|몇|여러)\\s+' + SORT + WITH + '|' + SORT + '들(?:을|도|만|은|이)?|(?!하나|한\\s)' + COUNT + WITH + '(?:\\s*더)?|\\S+(?:해서|어서|아서))$');
/** Whether nothing in this is a name: "노드 하나", "관련된 단계 몇 개 더". */
export const nameless = (title: string) => NAMELESS.test(title.trim()) || DESCRIBED.test(title.trim());
/** The same while it is still being said: "노드 하" may go on to 하나. */
export const growingNameless = (title: string) => {
  const words = title.trim().split(/\s+/), last = words.pop()!;
  return (!words.length || nameless(words.join(' '))) && (last.length < 2 || nameless(last) || /^(?:관련있|비슷|유사|필요|적당|적절|알맞|어울리?|누락|부족|나머|새로|추가적|다양|아이디?)$/.test(last));
};

// Quoted titles and pointing words become single characters, so no rule below can read an order inside a title.
const QUOTE = 0xe000, WORD = 0xe100;
const Q = '[\\ue000-\\ue0ff]', P = '[\\ue100-\\ue1ff]';

function mask(raw: string) {
  const quotes: string[] = [];
  const text = raw.normalize('NFC')
    .replace(/["“”„]([^"“”„]+)["“”„]|['‘’]([^'‘’]+)['‘’]|[「『]([^」』]+)[」』]/g, (_, a, b, c) => {
      quotes.push((a ?? b ?? c).trim());
      return String.fromCharCode(QUOTE + quotes.length - 1);
    })
    // Recognition may leave the space out after a pointing word.
    .replace(new RegExp('(?<![가-힣])(' + POINT + ')(말고|뒤에|옆에|이름|제목)\\s*', 'g'), (_, word, next) => word + ' ' + next + (next === '말고' || next.endsWith('에') ? ' ' : ''))
    .replace(/(?<![가-힣])([이그저])(다음|뒤)(?=에|엔|은|으로|\s)/g, '$1 $2');
  return { text, quotes };
}

/** The same for a title in quotes. */
export const cite = (title: string, after: string, open: string) => '‘' + title + '’' + (ending(title) ? after : open);
/** Takes a particle off only where Korean would put it, so 가을 and 경로 stay whole. */
function without(text: string, after: string, open: string) {
  if (text.endsWith(after) && ending(text.slice(0, -after.length)) !== 0 && text.length > after.length) return text.slice(0, -after.length);
  if (text.endsWith(open) && !ending(text.slice(0, -open.length)) && text.length > open.length) return text.slice(0, -open.length);
  return text;
}
const RIEUL = 8;
function withoutRo(text: string) {
  if (text.endsWith('으로') && ending(text.slice(0, -2)) !== 0 && text.length > 2) return text.slice(0, -2);
  return text.endsWith('로') && text.length > 1 && [undefined, 0, RIEUL].includes(ending(text.slice(0, -1))) ? text.slice(0, -1) : undefined;
}
/** "으로" or "로", as the word before it asks for. */
export const withRo = (text: string) => text + ([undefined, 0, RIEUL].includes(ending(text)) ? '로' : '으로');
export const citeRo = (title: string) => '‘' + title + '’' + withRo(title).slice(title.length);

/** What is called so in the words between a place and a verb, without how many and how. Nothing when it cannot be told where the name ends: the whole of it must not become one. */
function named(part: string): string | undefined {
  part = part.replace(HOW, '').replace(new RegExp('(?:^|\\s+)' + ONE + '$'), '').replace(HOW, '').replace(/((?:이라|라)는)\s*(?:것|거|걸)(?:을|를)?$/, '$1');
  if (!NEWLY.test(part)) part = part.replace(LEADING, '');
  // A sentence of its own in the middle is no name.
  if (new RegExp('(?:^|\\s)' + ENDED + '\\s+\\S').test(part)) return;
  const split = object(part);
  if (!split) return part;
  const [first, ...others] = split.rest.split(/\s+/);
  // "고객을 위한 안내" and "재료를 섞기" are names. "파일을 업로드" may be anything, so the name is asked.
  if ([first, ...others].every(word => /[가-힣](?:게|히)$/.test(word))) return split.name;
  return (others.length && new RegExp('(?:는|' + closed(4) + '|' + closed(8) + ')$').test(first)) || new RegExp('(?:기|' + closed(16) + ')$').test(split.rest) ? part : undefined;
}

/** What an order to add says, and its verb. A memo hangs on nothing, so it is none of them. */
export function orderBody(text: string): { body: string; verb: string } | undefined {
  const said = text.trim().replace(/[.!?…~\s]+$/, ''), body = (said.match(ADD) ?? said.match(CONNECT))?.[1];
  return body?.trim() && !/(?:메모|쪽지)(?:를|로|만|도|가)?(?:\s*(?:하나|한\s*개|한\s*장)(?:만|를)?)?$|라고$/.test(body) ? { body: body.trim(), verb: said.slice(body.length).trim() } : undefined;
}

/** Only the name, as an answer: "예약금 확인으로 해 줘" is 예약금 확인. */
export function titleIn(raw: string): string | undefined {
  const { text, quotes } = mask(raw);
  if (quotes.length === 1) return quotes[0];
  let title = text.replace(/[.!?…~]+$/g, '').trim().replace(TAKING_BACK, '').replace(BEFORE_IT, '').replace(new RegExp('^' + NO), '').replace(new RegExp('\\s*(?:해|하자)' + END + '$'), '').trim();
  title = withoutRo(title) ?? without(without(title, '이라고', '라고'), '이야', '야');
  const bare = named(title);
  if (bare === undefined) return;
  title = without(bare, '을', '를');
  return title && title.length <= 80 ? title : undefined;
}

const pieces = (text: string) => [',', '.', '!', '。'].reduce((line, sign) => line.replaceAll(sign, '\n'), text).split('\n').map(part => part.trim()).filter(Boolean);
/** Whether the last clause says not to cancel or not to stop, and nothing else is said. What follows "취소하지 말고" is for what reads it. */
function turnsDownCancelling(text: string): boolean {
  const before = pieces(text), last = before.pop() ?? '', negation = NEGATED.exec(last);
  // "그만 넣지 마" is two things: to stop, and what not to do.
  if (!negation?.index || !negation[0].startsWith('하') || !before.every(part => parseIntent(part).kind === 'wait')) return false;
  // 말다 ends as 달다 does.
  const ending = last.slice(negation.index + negation[0].length);
  return (!ending.trim().includes(' ') || parseIntent('이거 뒤에 견본 달' + ending).kind === 'after') &&
    ['cancel', 'undo', 'stop'].includes(parseIntent(last.slice(0, negation.index).trim() + '해').kind);
}
const restoreQuotes = (part: string, quotes: string[]) => part.replace(new RegExp(Q, 'g'), c => '“' + quotes[c.charCodeAt(0) - QUOTE] + '”');
export function parseIntent(raw: string, locale?: AppLocale): Intent {
  if (usesCommands(locale)) return readCommand(raw, locale) ??
    (/[?？¿]/u.test(raw) ? { kind: 'talk', why: 'question', say: '말로 보드를 바꾸려면 대상과 할 일을 말해 주세요.' } :
      { kind: 'talk', why: 'unknown', say: '무엇을 할까요? 대상과 할 일을 말해 주세요.' });
  const masked = mask(raw);
  const asked = /\?\s*$/.test(masked.text);
  // Only the signs of the sentence go. 3,000, 1.5 and 9시~11시 are part of what was said.
  let text = masked.text.replace(/(\d),(?=\s*\d)|(\w)\.(?=\w)|(\S)~(?=[^\s.,!?…~])|[.,!?…~]/g, (sign, a, b, c) => a || b || c ? sign : ' ').replace(/\s+/g, ' ').trim();
  for (let before = ''; before !== text;) {
    before = text;
    text = text.replace(HESITATION, '').replace(FILLER, '').replace(URGING, '');
  }
  if (!text) return { kind: 'talk', why: 'unknown', say: say.empty };
  const announced = text.match(TAKING_BACK)?.[0];
  if (announced) {
    if (announced.length === text.length) return { kind: 'wait', no: true };
    text = '아니 ' + text.slice(announced.length);
  }
  // What is turned down is what is shown. What comes after it is read as if it had been said after "아니".
  const words: string[] = [], turnedDown = text.match(REFUSAL)?.[0];
  if (turnedDown && !(asked && !/\S\s*(?:줄래요?)$/.test(text))) {
    const rest = text.slice(turnedDown.length), only = !/말고(?:요|는)?\s*$/.test(turnedDown);
    if (!rest && only) return { kind: 'wait', no: true };
    if (rest && (only || !['correct', 'pick', 'talk'].includes(parseIntent(restoreQuotes(rest, masked.quotes)).kind))) { words.push(...pointingWords(turnedDown)); text = '아니 ' + rest; }
  }
  const preface = text.match(PREFACE)?.[1];
  if (preface && !PLACE.test(preface) && !new RegExp(ANNOUNCED).test(preface) && [ADD, RENAME, CONNECT].some(rule => rule.test(text.slice(preface.length).trim()))) {
    // An order of its own must not be dropped without a word.
    if (![ADD, RENAME, CONNECT, DELETE, RUN, EXTERNAL].some(rule => rule.test(preface))) {
      words.push(...pointingWords(preface.replace(new RegExp('^' + NO), '')));
      text = (new RegExp('^' + NO + '\\s').test(preface) ? '아니 ' : '') + text.slice(preface.length).trim();
    }
  }
  if (asked && !new RegExp('(?:줄래요?|' + ABLE + ')$').test(text)) return { kind: 'talk', why: 'question', say: say.question };
  // "취소하지 마" turns down the cancelling itself. "필요 없어 하지 마" and "취소, 하지 마" say the same thing twice.
  if (turnsDownCancelling(masked.text)) return { kind: 'talk', why: 'negated', say: '취소하거나 멈추지 않았습니다. 그대로 두었습니다.', keeps: true };
  if (CANCEL.test(text)) return { kind: 'cancel' };
  if (STOP.test(text)) return { kind: 'stop' };
  if (WAIT.test(text)) return { kind: 'wait', ...(/아니/.test(text) && { no: true as const }) };
  if (AFFIRM.test(text)) return { kind: 'affirm' };
  if (UNDO.test(text)) return { kind: 'undo' };
  if (REDO.test(text)) return { kind: 'redo' };

  text = text.replace(pointing, (_, whole, short) => {
    words.push(whole ?? short);
    return String.fromCharCode(WORD + words.length - 1);
  });
  const restore = (part: string) => part
    .replace(new RegExp(P, 'g'), c => words[c.charCodeAt(0) - WORD])
    .replace(new RegExp(Q, 'g'), c => masked.quotes[c.charCodeAt(0) - QUOTE]).trim();

  /** A target: a pointing word, one with a noun, or a name. */
  const ref = (part: string): Ref | undefined => {
    part = part.replace(BEFORE_IT, '').replace(/\s+바로$/, '').trim();
    const plain = restore(part);
    if (MADE.test(plain)) return { type: 'made' };
    if (/^(?:직전|바로\s*전)(?:의)?(?:\s*(?:노드|로드|단계|것|거))?$/.test(plain)) return { type: 'prior' };
    if (/^(?:맨\s*)?(?:끝|마지막)(?:\s*(?:노드|로드|단계))?$/.test(plain)) return { type: 'end' };
    if (/^맨\s*(?:앞|처음)(?:\s*(?:노드|로드|단계))?$|^(?:처음|첫)\s*(?:노드|로드|단계)$/.test(plain)) return { type: 'first' };
    const beside = part.match(NEXT), of = beside && (beside[1] ? ref(beside[1]) : context);
    if (beside && of) return { type: /다음|뒤/.test(beside[2]) ? 'next' : 'prev', of, text: plain };
    const point = part.match(new RegExp('^(' + P + ')\\s*(.*)$'));
    if (point) {
      const nth = point[1].charCodeAt(0) - WORD;
      // Recognition writes 로드 for 노드.
      const noun = restore(point[2]).replace(/^로드$|\s*(?:노드|카드|항목|단계|상자|것|거|부분)$/, '');
      return { type: 'point', word: words[nth], nth, ...(noun ? { noun } : {}) };
    }
    const name = restore(part).replace(/\s+(?:노드|카드|상자)$/, '');
    return name ? { type: 'name', text: name } : undefined;
  };
  /** A title: what was corrected in the same breath is dropped, then the words that only say what is being made. */
  const title = (part: string): string | undefined => {
    part = part.replace(BEFORE_IT, '').trim().replace(HOW, '');
    // Several names in quotes: each keeps its own, and joinedNames tells them apart.
    if (new RegExp('^' + Q + '(?:(?:와|과|이랑|랑|하고|,)?\\s*' + Q + ')+(?:을|를|도)?$').test(part)) return part.replace(/(?:을|를|도)$/, '').replace(new RegExp(Q, 'g'), c => '“' + masked.quotes[c.charCodeAt(0) - QUOTE] + '”');
    if (new RegExp(Q + '.*' + Q).test(part) || /(?:^|\s)(?:두|세|네|다섯|여러)\s*개$/.test(part)) return;
    const quoted = part.match(new RegExp('^(' + Q + ')(?:이?라(?:고|는))?(?:\\s*(?:노드|카드))?(?:을|를|이|가|도)?(?:\\s*(?:하나|한\\s*개)(?:만|를)?)?$'));
    if (quoted) return restore(quoted[1]) || undefined;
    const bare = named(part);
    if (bare === undefined) return;
    part = without(bare, '을', '를');
    part = part.replace(/\s+(?:노드|카드|칸)$/, '');
    part = without(without(part, '이라고', '라고'), '이라는', '라는');
    const out = restore(part);
    return !out || out.length > 80 || /^(?:뭐|뭐라도|뭐라|뭔가|새로운 거|새 거|아무거나|반대|거꾸|그렇게|이렇게|다른 거)$/.test(out) || new RegExp('^' + P + '$').test(part) ? undefined : out;
  };

  const turned = text.match(TURNED);
  if (turned && !/^(?:라고|라는|고|는|그리고)(?:\s|$)|줘|주세요/.test(turned[2]) && ![TAKING_BACK, ADD, RENAME, CONNECT, DELETE, RUN, EXTERNAL, CONDITION, QUESTION].some(rule => rule.test(turned[2]))) text = turned[2] + ' ' + turned[1];

  // "아니 말고 포장 뒤에 …": both say the same.
  text = text.replace(new RegExp('^(' + NO + ')말고\\s+(?=\\S)'), '$1');
  // What is said against a place is no part of the order, and does not take the order back.
  const against = denied(text);
  if (against.no) {
    const rest = against.text.replace(new RegExp('^' + NO), '').trim();
    if (!rest) return against.no === 'branch' ? { kind: 'way', way: 'between' } : { kind: 'wait', no: true };
    const made = parseIntent(restore(against.text)), plan = made.kind === 'ask' ? made.open : made;
    if (plan?.kind === 'after') {
      // "끼우지 말고" leaves only a branch.
      const branch = against.no === 'between';
      if (!branch && plan.branch) return { kind: 'ask', say: say.mixed };
      return (made.kind === 'ask' ? { ...made, open: { ...plan, branch } } : { ...plan, branch }) as Intent;
    }
    if (against.no === 'branch' ? made.kind !== 'talk' && !(made.kind === 'way' && made.way === 'branch') : made.kind === 'way' && made.way === 'branch') return made;
  }
  const verb = () => [ADD, RENAME, CONNECT].find(rule => rule.test(text));
  if (NEGATED.test(text)) return verb() ? { kind: 'ask', say: say.mixed } : { kind: 'talk', why: 'negated', say: say.negated };

  const bared = text.replace(new RegExp('^' + NO), '').trim();
  for (const [way, pattern] of WAY) if (pattern.test(bared)) return { kind: 'way', way };
  // "아니 A와 B 사이에": only where, for what is shown.
  if (bared !== text && !verb() && !/말고/.test(bared)) {
    const place = bared.match(BETWEEN) ?? bared.match(BEFORE);
    if (place?.[1] && !place[2]) return { ...readAdd(bared, ref, title, words), instead: true } as Intent;
  }
  // "아니 이름을 배송으로 해 줘": the name of what is shown, and no node that is called "이름을 배송".
  const renamed = bared !== text && /^(?:이름|제목)(?:을|를|은|는|도|만)?\s/.test(bared) ? bared.match(CALLED) : null;
  if (renamed && !ASKED_FOR.test(renamed[1]) && !CONDITION.test(renamed[1]) && !SECOND_ORDER.test(renamed[1])) return { ...readRename(renamed[1], ref, title), instead: true } as Intent;
  const correction = readCorrection(text, ref);
  if (correction) return correction;
  // "아니, 포장 뒤에 배송 추가해 줘": a new order in place of the one before.
  const instead = text.match(new RegExp('^' + NO + '(?=\\S)'))?.[0];
  if (instead) text = text.slice(instead.length);
  const order = (made: Intent): Intent => instead && ['note', 'after', 'before', 'insert', 'rename', 'connect', 'ask'].includes(made.kind) ? { ...made, instead: true } as Intent : made;
  const picked = text.match(new RegExp('^(' + P + '(?:\\s+(?!' + NO_NOUN + ')\\S+)??)(?:으로|로|이야|야|이요|요|이에요|예요|에|을|를|은|는|\\s말이야)?$'));
  if (picked) return { kind: 'pick', target: ref(picked[1])! };

  const called = /(?:한테|에게)\s/.test(text) ? null : text.match(CALLED);
  if (called && !ASKED_FOR.test(called[1]) && !CONDITION.test(called[1]) && !SECOND_ORDER.test(called[1])) return order(readRename(called[1], ref, title));
  for (const [what, pattern] of [['delete', DELETE], ['run', RUN], ['external', EXTERNAL], ['approve', APPROVE]] as const) {
    if (pattern.test(text)) return { kind: 'refuse', what, say: refused[what] };
  }
  if (/되돌려|취소(?:해)?(?:\s*(?:줘|주세요))?$/.test(text)) {
    return { kind: 'ask', say: '서브마린이 방금 한 편집 하나만 되돌립니다. “방금 것 되돌려 줘” 또는 “다시 적용해 줘”라고 말해 주세요.' };
  }
  if (JOINED.test(text)) return { kind: 'ask', say: say.joined, joined: true };
  const wish = text.match(WISH), rule = verb(), whole = wish?.[1] ?? (rule && text.match(rule)![1]), said = rule !== ADD || /(?:메모|쪽지)\S*(?:\s\S+){1,2}$/.test(whole ?? '') ? whole?.replace(HOW, '') : whole;
  // "포장에서 발송을 갈래로 이어 줘" is "포장 뒤에 별도 갈래로 발송 …".
  const body = rule === CONNECT ? said?.replace(/^(.+?)에서\s+(.+?)\s*(?:(?<=\s)(?:별도의?|새|새로운|다른)\s*)?(?:갈래|가지)로$/, '$1 뒤에 별도 갈래로 $2') : said;
  if (CONDITION.test(body ?? text)) return { kind: 'talk', why: 'conditional', say: say.conditional };
  if (body === undefined || (wish && ASKED_FOR.test(body))) {
    return QUESTION.test(text) ? { kind: 'talk', why: 'question', say: say.question } : { kind: 'talk', why: 'unknown', say: say.unknown };
  }
  if (SECOND_ORDER.test(body)) return { kind: 'ask', say: say.two };
  if (wish) return order(readAdd(without(without(body, '이', '가'), '은', '는'), ref, title, words));
  // "이거 뒤에 포장 이어 줘": a line to 포장, or 포장 as a new step when there is none.
  const joins = rule === CONNECT && PLACE.test(body) && body.split(PLACE).length === 2 && !/(?:로|까지)$/.test(body);
  const made = rule === RENAME ? readRename(body, ref, title) : rule === CONNECT && !joins ? readConnect(body, ref, words) : readAdd(body, ref, title, words, /이어(?:서)?\s*붙/.test(text));
  return order(joins && made.kind === 'after' ? { ...made, join: true } : made);
}

/** A closing clause can name the conversation or mark where it ends. Consume the entire predicate. */
function closesConversation(part: string, allowBareBoundary: boolean): boolean {
  const words = part.replace(signs, ' ').trim().split(' ');
  if (['지금은', '오늘은', '이제'].includes(words[0])) words.shift();
  const namesConversation = ['대화', '대화는', '대화를'].includes(words[0]);
  if (namesConversation) words.shift();
  const boundary = ['여기서', '여기까지'].includes(words[0]) ? words.shift() : undefined;
  const predicate = words.join(' ');
  const plain = predicate.endsWith('요') ? predicate.slice(0, -1) : predicate;
  if (['그만하자', '그만할게', '그만하겠습니다'].includes(plain)) return true;
  if (CONDITION.test(predicate)) return false;
  if (parseIntent(predicate).kind === 'stop') return true;
  if (!namesConversation && !boundary) return false;
  if (!predicate) return boundary === '여기까지' && allowBareBoundary;
  if (boundary === '여기까지' && ['해', '하자', '할게', '하겠습니다'].includes(plain)) return true;
  return ['끝내', '끝내자', '끝낼게', '끝내겠습니다', '마쳐', '마치자', '마칠게', '마치겠습니다',
    '마무리해', '마무리하자', '마무리할게', '마무리하겠습니다', '끊자', '끊을게'].includes(plain);
}

/** ASR can put sentence punctuation before an ending that still attaches to the previous clause. */
function closingContinuation(next = ''): 'attached' | 'repair' | undefined {
  const plain = next.replace(signs, ' ').trim();
  const [head, predicate] = plain.split(' ');
  const word = head.endsWith('요') ? head.slice(0, -1) : head;
  const quotation = ['라고', '이라고', '라는', '이라는', '라며', '이라며', '라던', '이라던', '란', '이란'];
  const linkage = ['고', '하고', '지만', '는데', '면', '으면', '라면', '이라면', '하면', '하면서',
    '니까', '으니까', '해서', '하지', '지', '지마', '지말고', '말고'];
  if ([...quotation, ...linkage].some(ending =>
    word.startsWith(ending) && ['', '도', '만', '는', '까지'].includes(word.slice(ending.length)))) return 'attached';
  const repair = ['아', '어', '음'].includes(head) ? predicate : head;
  if (['아니', '아니야', '아니다', '아니요', '아니에요', '아니오'].some(word => word === repair) ||
    TAKING_BACK.test(plain) || REFUSAL.test(plain)) return 'repair';
  // A demonstrative with a wording predicate refers back to the closing words as text.
  if (['그건', '이건', '저건', '그거는', '이거는', '그것은', '이것은'].includes(head) &&
    ['문구', '문장', '표현', '예시', '인용', '제목', '노드명'].some(noun =>
      predicate?.startsWith(noun) &&
      ['야', '이야', '예요', '이에요', '입니다', '로', '으로', '로만', '으로만'].includes(predicate.slice(noun.length)))) {
    return 'attached';
  }
}

/** Read closed control clauses without treating quoted or customer-facing words as a command. */
export function conversationControl(raw: string, locale?: AppLocale): 'cancel' | 'stop' | 'clarify' | undefined {
  if (usesCommands(locale)) {
    const kind = readCommand(raw, locale)?.kind;
    return kind === 'stop' || kind === 'cancel' ? kind : undefined;
  }
  const { text, quotes } = mask(raw);
  if (quotes.length || text.includes('?')) return;
  const parts = pieces(text);
  if (parts.some(part => {
    const negation = NEGATED.exec(part);
    return !!negation?.index && ['cancel', 'undo', 'stop'].includes(parseIntent(part.slice(0, negation.index)).kind);
  })) return 'clarify';
  const [first, next] = parts;
  if (first) {
    // A bare endpoint before a comma may still modify a task in the next clause.
    const comma = text.slice(text.indexOf(first) + first.length).trimStart().startsWith(',');
    if (closesConversation(first, !comma || !next) && !closingContinuation(next)) return 'stop';
  }
  if (parts.length > 1) {
    const intents = parts.map((part, index) => {
      const kind = parseIntent(part).kind;
      const [at, ...words] = part.replace(signs, ' ').trim().split(' ');
      const stop = kind === 'stop' || (['지금은', '오늘은'].includes(at) && parseIntent(words.join(' ')).kind === 'stop');
      if (!stop) return kind;
      const continuation = closingContinuation(parts[index + 1]);
      if (continuation === 'repair') return 'wait';
      return continuation === 'attached' ? 'talk' : 'stop';
    });
    // An independent opening stop takes precedence over the rest of the utterance.
    if (intents[0] === 'stop') return 'stop';
    if (intents.includes('stop')) {
      return intents.every(kind => kind === 'stop' || kind === 'cancel' || kind === 'wait') ? 'stop' : 'clarify';
    }
  }
  const words = parts[0]?.replace(signs, ' ').trim().replace(HESITATION, '').split(' ') ?? [];
  const [when, spokenTarget] = words;
  const target = ['거', '건', '것', '걸'].find(noun =>
    ['', '은', '는', '을', '를'].some(particle => spokenTarget === noun + particle));
  if (!['방금', '아까', '직전'].includes(when) || !target) return;
  // The old grammar accepts a bare cancellation of "the last thing" as Undo. Only an explicit
  // dismissal of heard speech resolves that ambiguity in favor of the waiting utterance.
  let end = Math.min(words.length, 8);
  for (; end > 2; end--) {
    const action = words.slice(2, end).join(' ');
    if (parseIntent(action).kind === 'cancel' && parseIntent([when, target, action].join(' ')).kind === 'undo') break;
  }
  if (end === 2) return;
  const [negative, heard, nominal, ...directive] = [...words.slice(end), ...parts.slice(1).join(' ').replace(signs, ' ').trim().split(' ')].filter(Boolean);
  const dismissesSpeech = ['못', '안'].includes(negative) && ['들은', '들었던'].includes(heard) &&
    ['걸로', '것으로', '거로'].includes(nominal) &&
    ['해', '해 줘', '해줘', '해 주세요', '해주세요', '해요', '하자', '해 주어'].includes(directive.join(' '));
  return dismissesSpeech ? 'cancel' : 'clarify';
}

type ReadRef = (part: string) => Ref | undefined;
type ReadTitle = (part: string) => string | undefined;
const context: Ref = { type: 'context' };
/** After "이거" these begin the rest of a sentence, or are an order like "지워줘". They do not say what kind of node it is. */
const NO_NOUN = '(?:(?:이름|제목)(?:을|를|은|는|도|만|이)?$|(?:뒤|옆|앞|아래|밑|다음|사이)(?:에\\S*|엔|은|는|으로)?$|뭐|뭘|뭔|무엇|무슨|어디|어떤|어때|어떻|누구|왜$|언제|얼마|몇|\\S+(?:줘|주어|주세요)[요라]?$)';

function readCorrection(text: string, ref: ReadRef): Intent | undefined {
  let rest = text;
  // "잠깐, 아니 거기 말고 여기": any number of hesitations may come first.
  const before = rest.match(new RegExp('^(?:' + NO + '|(?:잠깐만?요?|아|어)\\s+)+'))?.[0] ?? '';
  const no = /아니|잠깐/.test(before);
  rest = rest.slice(before.length);
  const side = rest.match(/^(시작|출발|끝|도착)(?:점|하는 곳)?(?:은|는|을|를)?\s+/);
  const slot = side ? (/시작|출발/.test(side[1]) ? 'from' as const : 'to' as const) : undefined;
  if (side) rest = rest.slice(side[0].length);
  const marks = '(?:\\s*(?:뒤에|다음에|아래에|밑에))?(?:으로|로|에|이야|야|이요|요|이에요|예요|을|를)?(?:\\s*(?:해|바꿔|옮겨)' + END + ')?';
  // "여기, 거기 말고": the new one first.
  const first = rest.match(new RegExp('^(' + P + ')' + marks + '\\s+(' + P + '|.+?)\\s*말고(?:요)?$'));
  if (first) return { kind: 'correct', to: ref(first[1])!, not: ref(first[2])!, ...(slot ? { slot } : {}) };
  const swap = rest.match(/^(.+?)(?:\s*뒤에)?\s*말고(?:\s+(.*))?$/) ?? rest.match(new RegExp('^(' + P + ')\\s*말고\\s*(.*)$'));
  const target = (swap ? swap[2] ?? '' : rest).trim();
  const old = swap ? ref(swap[1]) : undefined;
  if (swap && !target) return { kind: 'correct', ...(old ? { not: old } : {}), ...(slot ? { slot } : {}) };
  const point = target.match(new RegExp('^(' + P + ')' + marks + '$'));
  // "저기로 바꿔 줘" can only mean the place.
  if (!swap && !no && !slot) return point && /로\s*(?:해|바꿔|옮겨)/.test(target) ? { kind: 'correct', to: ref(point[1])! } : undefined;
  const line = swap && ref(swap[1])?.type === 'point' && new RegExp('^' + P + '\\s*말고').test(rest) ? target.match(new RegExp('^(' + P + ')(?:으로|로|에)\\s*(?:이어|연결(?:해)?)' + END + '$')) : undefined;
  if (line) return { kind: 'correct', to: ref(line[1])!, not: old!, slot: 'to' };
  if (point) return { kind: 'correct', to: ref(point[1])!, ...(old ? { not: old } : {}), ...(slot ? { slot } : {}) };
  // A name is taken only when nothing else is being ordered: "반품 말고 교환 추가해 줘" corrects a title.
  if ([ADD, RENAME, CONNECT, DELETE, RUN, EXTERNAL, WISH].some(rule => rule.test(target)) || QUESTION.test(target) || CONDITION.test(target)) return;
  const bare = target.replace(new RegExp('\\s*(?:해|하자)' + END + '$'), '').trim();
  const placed = bare.replace(/\s*(?:뒤에|다음에|아래에|밑에)$/, '');
  const named = placed !== bare ? placed : withoutRo(bare) ?? without(without(bare, '이라고', '라고'), '이야', '야');
  if (!swap && !slot && named === bare) return;
  const to = ref(named);
  return to && { kind: 'correct', to, ...(old ? { not: old } : {}), ...(slot ? { slot } : {}) };
}

function readRename(body: string, ref: ReadRef, title: ReadTitle): Intent {
  const missing = (target?: Ref): Intent => target ? { kind: 'ask', say: '무엇으로 바꿀까요? 새 이름을 말해 주세요.', open: { kind: 'rename', target } } :
    { kind: 'ask', say: '어느 노드의 이름을 무엇으로 바꿀지 함께 말해 주세요. 예: “이거 이름을 예약금 확인으로 바꿔 줘”' };
  // The verb has been said, so whatever 로 stands before it is the particle.
  const said = body.endsWith('라고') ? body : withoutRo(body) ?? (/\S로$/.test(body) ? body.slice(0, -1) : undefined);
  if (said === undefined) {
    const only = body.match(/^(.*?)(?:의)?\s*(?:이름|제목)(?:을|를|도|만)?$/) ?? body.match(new RegExp('^(' + P + ')(?:을|를|도)?$'));
    return only ? missing(only[1] ? ref(only[1]) : context) : missing();
  }
  const own = said.match(/^(?:이름|제목)(?:을|를|은|는|도|만)?\s+(.+)$/);
  const split = own ? null : said.match(/^(.+?)(?:의)?\s*(?:이름|제목)(?:을|를|은|는|도|만)?\s+(.+)$/) ??
    said.match(new RegExp('^(' + P + ')(?:을|를|은|는)?\\s+(' + Q + '|(?!\\S+(?:을|를)\\s).+)$')) ??
    said.match(/^(.+?)(?:을|를)\s+(.+)$/);
  const to = title(split ? split[2] : own ? own[1] : said), target = split ? ref(split[1]) : context;
  return target && to ? { kind: 'rename', title: to, target } : missing(split ? target : undefined);
}

function readConnect(body: string, ref: ReadRef, words: string[]): Intent {
  const missing: Intent = { kind: 'ask', say: '어디서 어디로 이을지 둘 다 알려 주세요. 두 노드를 차례로 가리키며 “여기서 저기로 이어 줘”라고 말해 주세요.' };
  body = body.replace(/(?:^|\s*)(?:선|화살표|연결선)(?:을|를)?(?:\s*하나)?(?:를|만)?$/, '').replace(/\s+(?:서로|바로)$/, '').trim();
  const pair = body.match(new RegExp('^(' + P + ')\\s*(?:둘|두\\s*(?:개|노드|항목|카드))(?:을|를)?$'));
  if (pair) {
    const first = ref(pair[1]);
    if (first?.type !== 'point') return missing;
    // One word for two nodes: the second place takes the next number, and only the order of pointing tells them apart.
    return { kind: 'connect', from: { type: 'point', word: words[first.nth], nth: first.nth }, to: { type: 'point', word: words[first.nth], nth: first.nth + 1 } };
  }
  const split = body.match(new RegExp('^(' + P + '(?:\\s+\\S+?)?)(?:에서|서|이랑|랑|하고|와|과|을|를)?\\s+(.+)$')) ??
    // "재고 확인에서" is often recognised as "재고 확인해서".
    body.match(/^(.+?)에서\s+(.+)$/) ?? body.match(/^(.+?)해서\s+(.+(?:로|까지|에|이랑|랑|하고))$/) ?? body.match(/^(.+?)(?:이랑|랑|하고)\s+(.+)$/) ??
    body.match(/^(.+?)(?:을|를)\s+(.+)$/) ?? body.match(/^(.+?)(?:와|과)\s+(.+)$/);
  if (!split) {
    // "저기로 이어 줘": from what the talk is about.
    const only = withoutRo(body) ?? (body.endsWith('까지') ? body.slice(0, -2) : undefined), to = only && ref(only);
    return to ? { kind: 'connect', from: context, to } : missing;
  }
  let end = split[2].trim();
  end = end.replace(/(?:까지|이랑|랑|하고|에)$/, '');
  end = withoutRo(end) ?? without(without(end, '을', '를'), '과', '와');
  const from = ref(split[1]), to = ref(end);
  return from && to ? { kind: 'connect', from, to } : missing;
}

/** The two names before 사이에. A name may hold the word that joins them, so all ways to part them are given, the last ones first. */
function readBetween(head: string, ref: ReadRef, words: string[]): Between {
  head = head.replace(/\s*(?:(?:으로|로)\s*(?:가는|이어지는|이어진|연결된)(?:\s*(?:길|선))?|의)$/, '').trim();
  head = head.replace(/^(?:방금|아까|좀\s*전에)?\s*(?:(?:[내네]가\s*)?(?:말한|설명한|얘기한|물어본|답한))\s+/, '');
  if (!head || new RegExp('^(?:(?:' + P + '|그|이)\\s*)?(?:(?:둘|두\\s*(?:개|노드|로드|단계|항목|카드))(?:의)?)?$').test(head)) return { pair: true };
  const ways: [Ref, Ref][] = [];
  let directed = false;
  for (const joint of head.matchAll(new RegExp('(?:이랑|랑|하고|와|과|에서|(?<=' + P + ')서|및|,)\\s+', 'g'))) {
    const end = joint.index + joint[0].length;
    if (/^[과와]/.test(joint[0]) && (joint[0][0] === '과') !== !!ending(head.slice(0, joint.index)) && !new RegExp(P + '$').test(head.slice(0, joint.index))) continue;
    const from = ref(head.slice(0, joint.index)), to = ref(head.slice(end));
    if (from && to) { directed ||= /서\s+$/.test(joint[0]); ways.push([from, to]); }
  }
  // "여기 저기 사이에"
  const two = head.match(new RegExp('^(' + P + ')\\s*(' + P + ')$'));
  if (!ways.length && two) ways.push([ref(two[1])!, ref(two[2])!]);
  if (!ways.length) return { from: ref(head) ?? context };
  return { from: ways[0][0], to: ways[0][1], ...(directed && { directed: true as const }), ...(ways.length > 1 && { or: ways.slice(1) }) };
}

function readAdd(body: string, ref: ReadRef, title: ReadTitle, words: string[] = [], joined = false): Intent {
  let branch = false;
  const quiet = body.replace(new RegExp(Q, 'g'), '·');
  if (BRANCH.test(quiet)) { branch = true; body = body.replace(BRANCH, ' ').replace(/\s+/g, ' ').trim(); }
  // "새 갈래 하나 만들어 줘": what it is called is still to be said, but the lines that are there stay.
  else if (/(?:^|\s)갈래(?:를)?(?:\s*(?:하나|한\s*개)(?:를|만)?)?$/.test(body.replace(HOW, '')) && PLACE.test(body)) branch = true;
  else if (APART.test(body)) { branch = true; body = body.replace(APART, '$1').trim(); }
  // In between and on a line of its own at once cannot be.
  if (branch && !PLACE.test(body) && BETWEEN.test(body)) return { kind: 'ask', say: '두 노드 사이에 끼울까요, 새 갈래로 둘까요? 하나만 말해 주세요. 예: “포장 뒤에 별도 갈래로 환불 안내 추가해 줘”' };
  if (branch && !PLACE.test(body)) body = body.replace(/^(.+?)(?:에서|에)(?:\s+|$)/, '$1 뒤에 ').trim();
  // "맨 끝에 포장 이어 붙여 줘", "포장에 배송 이어 붙여 줘"
  if (!PLACE.test(body)) body = body.replace(/^(맨\s*(?:끝|마지막)|(?:마지막|끝))에(?:다가?)?(?=\s|$)/, '$1 뒤에');
  if (joined && !PLACE.test(body)) body = body.replace(/^(.+?)에(?:다가?)?\s+(?=\S)/, '$1 뒤에 ');
  // "포장을 이거 뒤에 넣어 줘": the name came first.
  const turned = body.match(new RegExp('^(.+?)(?:을|를)\\s+(.+?\\s*(?:(?:사이|중간|가운데|앞|뒤|다음|아래|밑)에))$'));
  if (turned && without(turned[1] + (body[turned[1].length]), '을', '를') === turned[1]) {
    if (new RegExp('^' + P).test(turned[1])) return { kind: 'ask', say: '있는 노드를 옮기는 일은 아직 못 합니다. 보드에서 직접 옮겨 주세요.' };
    body = turned[2].replace(new RegExp('^(?:(?:' + MANNER + '|' + ONE + ')\\s+)+'), '') + ' ' + turned[1];
  }
  const naming = (what: string) => nameless(what) ? undefined : title(what);
  const spot = /(?:메모|쪽지)(?:를|로|만|도|가)?(?:\s*(?:하나|한\s*개|한\s*장)(?:만|를)?)?$/.test(body) ? undefined : body.match(BETWEEN) ?? body.match(CLIPPED);
  // "포장 다음에 사이에 배송": after it, and in between.
  if (spot && /(?:뒤|다음)에$/.test(spot[1])) return readAdd(spot[1] + ' ' + (spot[2] ?? ''), ref, title, words);
  if (spot) {
    const between = readBetween(spot[1], ref, words), what = spot[2]?.trim() ?? '', text = naming(what);
    return text ? { kind: 'insert', title: text, between } : { kind: 'ask', say: '사이에 넣을 노드의 이름을 무엇으로 할까요?', open: { kind: 'insert', between }, ...(!what && { bare: true as const }) };
  }
  const front = PLACE.test(body) || /(?:메모|쪽지)(?:를|로|만|도|가)?$/.test(body) ? undefined : body.match(BEFORE);
  if (front?.[1]) {
    const target = ref(front[1]) ?? context, what = front[2]?.trim() ?? '', text = naming(what);
    return text ? { kind: 'before', title: text, target } : { kind: 'ask', say: '앞에 넣을 노드의 이름을 무엇으로 할까요?', open: { kind: 'before', target }, ...(!what && { bare: true as const }) };
  }
  if (/(?:설명|본문|내용)에(?:다가?)?\s/.test(body)) return { kind: 'ask', say: '설명 쓰기는 아직 못 합니다. 메모로 남기려면 “… 메모 추가해 줘”라고 말해 주세요.' };
  // "배송도": as well. A word like 지도 keeps its last syllable.
  body = body.replace(/([가-힣]{2,})도(?=(?:\s*(?:하나|한\s*개))?$)/, '$1');
  const memo = body.match(/^(.*?)\s*(?:메모|쪽지)(?:를|로|만|도|가)?(?:\s*(?:하나|한\s*개|한\s*장)(?:만|를)?)?$/) ??
    (PLACE.test(body) ? null : body.match(/^(.+라고)$/));
  if (memo) {
    let what = memo[1], near: Ref | undefined;
    const beside = what.match(new RegExp('^(.*?)\\s*(?:옆에|뒤에|아래에|밑에)(?:다가?)?\\s+(.+)$')) ??
      what.match(new RegExp('^(' + P + '(?:\\s+\\S+?)?)에(?:다가?)?\\s+(.+)$')) ??
      what.match(new RegExp('^(.+?)에(?:다가?)?\\s+(' + Q + '.*|.+라고)$'));
    if (beside) {
      what = beside[2];
      near = ref(beside[1]);
    }
    // "환불 규정은 메모로 남겨 줘"
    if (/(?:메모|쪽지)로\s*$/.test(body)) what = without(what, '은', '는');
    const text = nameless(what) ? undefined : title(what), at = near ? { near } : {};
    if (!text) return { kind: 'ask', say: '메모에 무엇이라고 적을까요?', open: { kind: 'note', ...at } };
    if (ON_THE_WAY.test(what)) return { kind: 'ask', say: UNPLACED };
    return { kind: 'note', title: text, ...at };
  }
  const parts = body.split(PLACE);
  if (parts.length > 2) return { kind: 'ask', say: '어느 노드 뒤인지 하나만 말해 주세요.' };
  const target = parts.length < 2 ? context : parts[0].trim() ? ref(parts[0]) : context, what = parts.at(-1)!, open = nameless(what), text = open ? undefined : title(what);
  // "메모 몇 개": what is written on them is asked, and a memo needs no place.
  if (open && /(?:^|\s)(?:메모|쪽지)/.test(what)) return { kind: 'ask', say: '메모에 무엇이라고 적을까요?', open: { kind: 'note', ...(target && parts.length > 1 && { near: target }) } };
  if (open && parts.length < 2) return { kind: 'ask', say: '새 노드의 이름과 놓을 자리를 함께 말해 주세요. 예: “이거 뒤에 포장 추가해 줘”', loose: true, open: { kind: 'after', target: context } };
  if (parts.length < 2 && UNREAD.test(what)) return { kind: 'ask', say: UNPLACED };
  if (!text || !target) return { kind: 'ask', say: '새 노드의 이름을 무엇으로 할까요?', ...(!what.trim() && { bare: true as const }), ...(target && parts.length > 1 && { open: { kind: 'after', target, ...(branch && { branch: true as const }) } }) };
  return { kind: 'after', title: text, target, ...(parts.length < 2 && { loose: true }), ...(branch && { branch: true }) };
}


// ---------------- several things in one sentence ----------------
/** What a verb of an order is before 고 and before 다음, and how it ends an order. Only the verbs, so a new way to say the rest needs nothing here. 빼고 is not one of them: it mostly means "except". */
const VERBS: [string, string, string][] = [['추가하', '추가한', '추가해'], ['넣', '넣은', '넣어'], ['만들', '만든', '만들어'], ['생성하', '생성한', '생성해'], ['삽입하', '삽입한', '삽입해'], ['붙이', '붙인', '붙여'], ['끼우', '끼운', '끼워'], ['달', '단', '달아'], ['잇', '이은', '이어'], ['연결하', '연결한', '연결해'],
  ['바꾸', '바꾼', '바꿔'], ['변경하', '변경한', '변경해'], ['고치', '고친', '고쳐'], ['수정하', '수정한', '수정해'], ['적', '적은', '적어'], ['남기', '남긴', '남겨'], ['지우', '지운', '지워'], ['삭제하', '삭제한', '삭제해'], ['없애', '없앤', '없애'], ['제거하', '제거한', '제거해'],
  ['실행하', '실행한', '실행해'], ['보내', '보낸', '보내'], ['옮기', '옮긴', '옮겨'], ['공유하', '공유한', '공유해'], ['배포하', '배포한', '배포해'], ['승인하', '승인한', '승인해']];
const CUT = new RegExp('(?<=^|[\\s' + '\\ue000-\\ue0ff' + '])(?:(' + VERBS.map(([stem]) => stem).join('|') + ')고(?!\\s*(?:싶|있[어는다지나을]|보[니자면]))(?:\\s*(?:나서|그리고))?|(?<!(?:방금|아까|전에)\\s)(' + VERBS.map(([, past]) => past).join('|') + ')\\s*(?:다음|뒤|후)에?|(' + VERBS.map(([, , end]) => end).join('|') + ')\\s*(?:주고|(?:줘|주세요|주어)[요라]?))[\\s,.]+(?=\\S)', 'g');
/** Words that only say that the names come one after the other, or each for itself. */
const ORDERLY = /(?:^|\s)(순서대로|차례대로|차례로|순서로|순으로|각각|하나씩)(?=\s|[,.!?]|$)/;
export type NameMark = 'series' | 'each';
/** The parts of a sentence that are orders of their own, each as if it had been said alone. said: as it was. Quoted names stay whole. */
export function clauses(raw: string): { text: string; said: string; mark?: NameMark }[] {
  const { text, quotes } = mask(raw), back = (part: string) => part.replace(new RegExp(Q, 'g'), c => '“' + quotes[c.charCodeAt(0) - QUOTE] + '”').trim();
  const cuts: { from: number; to: number; end: string }[] = [];
  for (const cut of text.matchAll(CUT)) {
    const rest = text.slice(cut.index + cut[0].length);
    // "추가해 줘, 입금 확인": what follows is no order of its own.
    if (cut[3] && ![ADD, RENAME, CONNECT, DELETE, RUN, EXTERNAL].some(rule => rule.test(rest.replace(/[\s.,!?…~]+$/, '')))) continue;
    cuts.push({ from: cut.index, to: cut.index + cut[0].length, end: VERBS.find(verb => verb.includes(cut[1] ?? cut[2] ?? cut[3]))![2] + ' 줘' });
  }
  let at = 0;
  const parts = [...cuts, { from: text.length, to: text.length, end: '' }].map(({ from, to, end }) => { const said = text.slice(at, from), own = said.replace(/^\s*(?:그리고|또|이어서|그런\s*다음|그러고\s*나서|마지막으로)\s+/, ''); at = to; return { text: own + end, said: said + end }; });
  return parts.map(part => {
    const mark = part.text.match(ORDERLY);
    return { text: back(mark ? part.text.replace(ORDERLY, ' ').replace(/\s+/g, ' ') : part.text), said: back(part.said), ...(mark && { mark: /각각|하나씩/.test(mark[1]) ? 'each' as const : 'series' as const }) };
  });
}
/** The names in what was read as one. sure: commas, quotes or a word like 차례로 say so. Without them "착수금과 일정표" may be one name. */
export function joinedNames(title: string, raw: string, mark?: NameMark): { items: string[]; each?: boolean; sure: boolean } | undefined {
  const each = mark === 'each' ? { each: true } : {}, clean = (items: string[]) => items.map(item => without(item.trim().replace(new RegExp('\\s+' + ONE + '$'), ''), '을', '를').trim()).filter(Boolean);
  if (/“[^”]*”.*“/.test(title)) return { items: clean([...title.matchAll(/“([^”]*)”/g)].map(found => found[1])), sure: true, ...each };
  if (['“”', '""', "''", '‘’', '「」', '『』'].some(([open, close]) => raw.includes(open + title + close))) return;
  // The commas were taken off before the sentence was read.
  const spoken = raw.match(new RegExp(title.trim().split(/\s+/).map(word => word.replace(/[^0-9A-Za-z가-힣]/g, '\\$&')).join('\\s*[,·/]?\\s+')))?.[0] ?? title;
  const listed = spoken.split(/\s*(?:[·/]|(?<!\d),|,(?!\d))\s+/).filter(Boolean);
  const joints = (part: string) => {
    const out: string[] = [];
    let rest = part;
    for (;;) {
      const joint = [...rest.matchAll(/(이랑|랑|하고|와|과)\s+/g)].find(found => { const word = rest.slice(0, found.index); return word.trim().length > 1 && ({ 이랑: !!ending(word), 랑: !ending(word), 하고: true, 와: !ending(word), 과: !!ending(word) } as Record<string, boolean>)[found[1]]; });
      if (!joint) return [...out, rest];
      out.push(rest.slice(0, joint.index));
      rest = rest.slice(joint.index + joint[0].length);
    }
  };
  if (listed.length > 1) return { items: clean(listed), sure: true, ...each };
  const found = joints(spoken), parts = clean(found);
  // "포장 하나랑 배송 하나": counted one by one.
  return parts.length > 1 ? { items: parts, sure: !!mark || found.some(item => new RegExp('\\s' + ONE + '$').test(item.trim())), ...each } : undefined;
}
