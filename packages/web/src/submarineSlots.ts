import { clauses, joinedNames, josa, nameless, orderBody, parseIntent, pointingWords, refusalLength, type Intent, type Ref } from './submarineIntent.ts';
import { unread } from './submarinePlace.ts';
import { graphOf, plain, type BoardView } from './submarineTarget.ts';

/** Takes a sentence that puts something somewhere apart: the nodes it hangs on, how it hangs on them, and what is left for the name.
 * The nodes are known from the board, and the ways to say an order are a small grammar, so what is left is a name because everything before it is accounted for.
 * What cannot be accounted for is no name: then nothing is returned, and the sentence is asked about. */
export interface Slots { at: 'after' | 'before' | 'between'; anchors: string[]; branch: boolean; /** The words say which way the line goes. */ directed?: true; /** As it was said, with how many and the particle. */ name: string }

const GAP = '[\\s,]*', STOP = '(?=[\\s,]|$)';
const AT = '(?:에다가?|에는|에서|에|엔|으로는|으로|로는|로|의)', SPOT = '(?:\\s*(?:순서|차례|순번|단계|자리))?(?:\\s*(?:쯤|즈음|정도))?';
/** "다음 순서로", "다음". Without its particle 자리 may begin the name: "다음 자리 배치". */
const THEN = '(?:' + SPOT + AT + '|(?:\\s*(?:쯤|즈음|정도))?)';
const SUBJECT = '(?:이|가|을|를|은|는)?\\s*(?:(?:다|모두|전부|완전히)\\s+)?';
const LATER = '(?:다음|뒤|이후|직후)', SOONER = '(?:앞|이전|직전)';
/** What is over: "끝나고", "마친 뒤", "하고 나서". */
const DONE = '(?:끝나|끝내|마치|마무리하|마무리되|완료하|완료되|지나|거치|통과하)', PAST = '(?:끝난|끝낸|마친|마무리한|마무리된|완료한|완료된|지난|거친|통과한|한|된|(?:끝나|끝내|마치|완료하|완료되|하|되)고\\s*난)';
const AFTER = [
  '\\s*(?:의\\s*)?(?:바로\\s*)?' + LATER + '(?:쪽|편)?' + THEN,
  '\\s*(?:의\\s*)?(?:바로\\s*)?(?:후|아래|밑)(?:쪽|편)?' + SPOT + AT,
  GAP + SUBJECT + '(?:' + DONE + '(?:고(?:\\s*(?:나서|나면))?|면|자마자)|(?:하고|되고)\\s*(?:나서|나면)|(?:끝나|마치)는\\s*대로|지나서|거쳐서?)',
  GAP + SUBJECT + PAST + '\\s*(?:바로\\s*)?(?:다음|뒤|후|이후|직후)' + THEN,
  '\\s*에\\s*(?:바로\\s*)?(?:이어서?|뒤이어|잇따라)', '\\s*보다\\s*(?:나중에|뒤에|늦게)',
];
const BEFORE = [
  '\\s*(?:의\\s*)?(?:바로\\s*)?' + SOONER + '(?:쪽|편)?' + THEN,
  '\\s*(?:의\\s*)?(?:바로\\s*)?전' + SPOT + AT,
  GAP + '(?:에|으로|로)?' + SUBJECT + '(?:시작하|시작되|들어가|넘어가|가|하|되|진행하)기\\s*(?:바로\\s*)?(?:직전|전|이전|앞)' + AT + '?',
  '\\s*보다\\s*(?:먼저|앞서|앞에|일찍)',
];
/** What is on the way: "로 가는 길에", "이어지는 선 중간쯤", "쪽". */
const MOVES = '(?:가는|오는|넘어가는|넘어오는|향하는|빠지는|들어가는|통하는|내려가는)', TIES = '(?:이어지는|이어진|이어져\\s*있는|연결된|연결되는|연결돼\\s*있는|연결하는|잇는|이은)';
const WAY = '(?:길목|길|선|줄|화살표|연결선|연결|쪽|갈래|가지|분기|부분|구간|데|곳|자리|사이|중간|가운데|경로|방향|도중|틈)', MIDDLE = '(?:\\s*(?:중간|가운데|사이|도중|위))?(?:\\s*쯤)?';
const LINK = [
  '\\s*(?:(?:쪽|방향|갈래|가지)?(?:으로|로|까지|에|을|를|이|가)?)\\s*(?:서로\\s*|바로\\s*)?(?:' + MOVES + '|' + TIES + ')\\s*' + WAY + MIDDLE + AT + '?',
  '\\s*(?:쪽|방향)?(?:으로|로)?\\s*(?:넘어갈|갈|이어질)\\s*때(?:에)?',
  '\\s*(?:쪽|갈래|가지)' + MIDDLE + AT + '?', '\\s*(?:방향|길|경로|선|분기|구간)' + MIDDLE + AT,
];
const LEAVES = '\\s*(?:에서)?\\s*(?:나가는|나오는)\\s*' + WAY + MIDDLE + AT + '?';
const BETWEEN = '\\s*(?:의\\s*)?(?:사이|중간|가운데|틈)(?:\\s*쯤)?' + AT + '?';
const JOINT = '\\s*(?:이랑|랑|하고|와|과|및)', FROM = '\\s*(?:에서부터|에서|부터|서)';
const FORK = '(?:갈래|가지|분기|줄기)', MADE = '(?:내서|내어|쳐서|파서|빼서|빼내서|만들어서?|나눠서?|나누어서?|뻗어서?|열어서?|둬서|두고|떼어서?|갈라서?)';
const BRANCH = [
  '(?:또\\s*)?(?:새로운|새|별도의?|별개의?|다른|추가)\\s*(?:' + FORK + '(?:를|로|에)?|(?:길|경로)(?:을|를|로|에))(?:\\s*(?:하나|한\\s*개)(?:를|로)?)?(?:\\s*(?:더|따로))?(?:\\s*' + MADE + ')?',
  FORK + '(?:를|을)?(?:\\s*(?:하나|한\\s*개)(?:를)?)?(?:\\s*(?:더|따로))?\\s*' + MADE, FORK + '(?:로|으로)(?:\\s*따로)?(?:\\s*' + MADE + ')?',
  '(?:따로|별도로|별개로|옆으로)(?:\\s*' + MADE + ')?', '갈라(?:져서|서|지게)|분기해서',
];
const NOUN = '(?:\\s*(?:단계|노드|항목|작업|과정|카드))?';
const POINTED = '(?:이거|이것|요거|여기|요기|이쪽|저거|저것|저기|저쪽|거기|그거|그것|그쪽)' + '(?:\\s*(?:노드|단계|항목|카드))?|[이그저]\\s+(?:노드|단계|항목|카드|것|거)|(?:방금|아까)\\s*(?:(?:만든|넣은|추가한|말한)\\s*)?(?:거|것|노드|단계)';
const HOW = '(?:(?:바로|곧바로|하나|한\\s*개|좀|새로|추가로|따로)(?:\\s+|$))*';

const escape = (text: string) => text.replace(/[^0-9A-Za-z가-힣\s]/g, '\\$&');
const spaced = (title: string) => escape(title.trim().replace(/[.?!]+$/, '')).split(/\s+/).join('\\s*') + '[.?!]*';

/** Reads from the front. A rule matches only up to the end of a word. */
class Reader {
  constructor(public text: string, public at = 0) {}
  eat(rules: string | readonly string[], whole = true): string | undefined {
    let best: string | undefined;
    for (const rule of typeof rules === 'string' ? [rules] : rules) {
      const found = new RegExp('(?:' + rule + ')' + (whole ? STOP : ''), 'y');
      found.lastIndex = this.at;
      const [hit] = found.exec(this.text) ?? [];
      if (hit && hit.length > (best?.length ?? 0)) best = hit;
    }
    if (best) this.at += best.length;
    return best;
  }
  gap() { return this.eat('[\\s,]+', false); }
}
type Anchor = { said: string; id?: string };
type How = 'after' | 'before' | 'between' | 'way' | 'moves' | 'ties' | 'leaves';

function anchorAt(read: Reader, board: BoardView): Anchor | undefined {
  const from = read.at, titles = board.nodes.filter(node => plain(node.title).length > 1).sort((a, b) => b.title.length - a.title.length);
  read.eat('[이그저]\\s+(?=' + (titles.map(({ title }) => spaced(title)).join('|') || '$') + ')', false);
  for (const { title } of titles) {
    if (!read.eat('(?:["“\'‘「『]' + spaced(title) + '["”\'’」』]|' + spaced(title) + ')' + NOUN, false)) continue;
    const same = board.nodes.filter(node => plain(node.title) === plain(title));
    return { said: title.trim(), ...(same.length === 1 && { id: same[0].id }) };
  }
  read.at = from;
  const pointed = read.eat(POINTED, false);
  return pointed ? { said: pointed } : undefined;
}
function howAt(read: Reader): How | undefined {
  const from = read.at, found: [How, number][] = [];
  for (const [how, rules] of [['after', AFTER], ['before', BEFORE], ['between', BETWEEN], ['leaves', LEAVES], ['way', LINK]] as const) {
    read.at = from;
    const hit = read.eat(rules);
    if (hit) found.push([how !== 'way' ? how : new RegExp(TIES).test(hit) ? 'ties' : new RegExp(MOVES + '|때').test(hit) ? 'moves' : 'way', read.at]);
  }
  const best = found.sort((a, b) => b[1] - a[1])[0];
  read.at = best?.[1] ?? from;
  return best?.[0];
}

/** A place, from the first node to the last word that says how things hang together. */
function placeAt(read: Reader, board: BoardView): Omit<Slots, 'name'> | undefined {
  const first = anchorAt(read, board);
  if (!first) return;
  let branch = false;
  const fork = () => { const from = read.at; read.gap(); if (read.eat(BRANCH)) branch = true; else read.at = from; };
  const start = read.at, how = howAt(read);
  const one = (at: 'after' | 'before', anchor = first) => { fork(); return branch && at === 'before' ? undefined : { at, anchors: [anchor.said], branch }; };
  // ---- a second node ----
  const second = (joint: 'joint' | 'from' | 'after' | 'before' | 'none') => {
    const from = read.at;
    read.gap();
    const other = anchorAt(read, board), then = other && howAt(read);
    const fits = other && then && (then === 'between' ? joint !== 'after' && joint !== 'before' : then === 'ties' ? joint !== 'before' : then === 'moves' || then === 'way' ? joint !== 'before' && joint !== 'none' :
      then === 'before' ? joint === 'from' || joint === 'after' : then === 'after' && joint === 'before');
    if (fits && other.said !== first.said) {
      // "B 전에 A 뒤에" runs from A to B. Pointing words must keep the order they were said in.
      if (joint === 'before') return new RegExp('^(?:' + POINTED + '|[이그저]\\s)').test(first.said + ' ' ) || new RegExp('^(?:' + POINTED + ')$').test(other.said) ? undefined : { at: 'between' as const, anchors: [other.said, first.said], branch: false, directed: true as const };
      return { at: 'between' as const, anchors: [first.said, other.said], branch: false, ...((joint === 'from' || joint === 'after' || then === 'moves') && { directed: true as const }) };
    }
    // "포장 뒤에 택배 갈래": only a part of the name of what comes next, or what the line is called.
    read.at = from;
    read.gap();
    const graph = first.id && (joint === 'from' || joint === 'after') ? graphOf(board) : undefined, begin = read.at;
    for (const count of graph && first.id ? [3, 2, 1] : []) {
      read.at = begin;
      const word = read.eat('[^\\s"“”]+?(?:\\s+[^\\s"“”]+?){' + (count - 1) + '}(?=\\s*(?:' + LINK.map(rule => rule.slice(3)).join('|') + ')' + STOP + ')', false), way = word && howAt(read);
      if (!word || !way || !['way', 'moves', 'ties'].includes(way) || /^(?:새|새로운|다른|별도|[이그저])$/.test(word)) continue;
      const lines = graph!.nodes.get(first.id!)?.out ?? [], title = (id: string) => board.nodes.find(node => node.id === id)?.title ?? '';
      const named = lines.filter(line => plain(line.label ?? '') === plain(word)), next = named.length ? named : lines.filter(line => (' ' + title(line.target)).includes(' ' + word));
      if (next.length === 1 && lines.filter(line => line.target === next[0].target).length === 1) return { at: 'between' as const, anchors: [first.said, title(next[0].target).trim()], branch: false, directed: true as const };
    }
    read.at = from;
  };
  if (how === 'after' || how === 'before') return second(how) ?? one(how);
  if (how === 'leaves') return one('after');
  if (how === 'moves') return one('before');
  if (how) return;
  read.at = start;
  if (read.eat(JOINT)) return second('joint');
  if (read.eat(FROM)) {
    const pair = second('from');
    if (pair) return pair;
    fork();
    return branch ? { at: 'after', anchors: [first.said], branch } : undefined;
  }
  return second('none');
}

/** Only words of a place, how many, or pointing words: nothing that could be a name. */
const EMPTY = new RegExp('^(?:(?:' + [WAY, FORK, MOVES, TIES, LATER, SOONER, '새', '새로운', '별도의?', '다른', '또', '하나', '한\\s*개', '더', '[이그저]', '그거', '이거', '거', '것'].join('|') + ')(?:에|로|으로|를|을|의|만)?(?:\\s+|$))+$');
/** "아까 말한 단계": it has a name, and it is not said here. */
const CITED = /^(?:방금|아까)\s*(?:만든|넣은|추가한|말한)?\s*(?:거|것|걸|노드|단계)(?:을|를)?$/;
export const hollow = (name: string) => EMPTY.test(name.trim()) || CITED.test(name.trim());
/** A place that goes on where the name should begin. */
const GOES_ON = new RegExp('^(?:(?:' + POINTED + '|[이그저])' + STOP + '|(?:' + MOVES + '|' + TIES + ')\\s|(?:' + WAY + '|' + FORK + ')' + AT + '\\s|(?:쪽|선|데|구간|부분|' + FORK + ')\\s|(?:' + LATER + '|' + SOONER + '|후|전)' + AT + '\\s)');

/** body: the sentence without its verb and without what it turns down. */
export function slotsOf(body: string, board: BoardView): Slots | undefined {
  const front = new Reader(body), place = placeAt(front, board);
  if (place) {
    front.gap();
    const name = body.slice(front.at).replace(/^(?:바로|곧바로)\s+/, '').trim();
    if (hollow(name)) return { ...place, name: '', branch: place.branch || (place.at === 'after' && new RegExp(FORK).test(name)) };
    return GOES_ON.test(name + ' ') ? undefined : { ...place, name };
  }
  // "검품을 제작 끝나고": the name came first, and nothing but the place comes after it.
  for (const { index, 0: sign } of body.matchAll(/(?<=[가-힣0-9A-Za-z"”'’」』])(?:을|를|은|는|도|\s+하나를?|\s+한\s*개를?)(?=[\s,])/g)) {
    const name = body.slice(0, index).trim(), read = new Reader(body, index + sign.length);
    if (/^[을를은는]$/.test(sign) && josa(name, '1', '0').endsWith('1') !== /[을은]/.test(sign)) continue;
    // A particle inside a name in quotes is a part of the name.
    if ((name.match(/["“”]/g)?.length ?? 0) % 2) continue;
    read.gap();
    const late = placeAt(read, board);
    if (!late || (hollow(name) && !CITED.test(name)) || (!CITED.test(name) && GOES_ON.test(name + ' '))) continue;
    read.gap();
    read.eat(HOW, false);
    if (read.at >= body.length) return { ...late, name: CITED.test(name) ? '' : name };
  }
}

/** Why what was left may not be only a name. tail: it runs on into how it is to be done. place: words of a place are in it. sort: it says what kind of thing it is. adverb: something in it is no noun. near: it may be a place, or a name like "발송 전 확인".
 * A name is made of nouns, so this looks at how the words end and not at what they say. */
export function doubt(name: string, said = name): 'tail' | 'place' | 'adverb' | 'sort' | 'near' | undefined {
  const own = clauses(name)[0], words = own.text.trim().split(/\s+/), last = words.at(-1)!;
  // "검수, 촬영 순서로" is a list. With one name the word only trails it.
  if (own.mark && (joinedNames(own.text, said, own.mark)?.items.length ?? 1) < 2) return 'tail';
  if (ADVERBIAL.test(last) || joins(last) || LOOSE_END.test(last) || (words.length > 1 && (/는$/.test(last) || SEVERAL.test(name) || (KIND.test(last) && /(?:는|할|될|한|된)$/.test(words.at(-2)!))))) return 'tail';
  if (PLACED.test(' ' + words.join(' ') + ' ')) return 'place';
  if (words.some(word => ADVERBIAL.test(word) || joins(word))) return 'adverb';
  if (words.length > 1 && KIND.test(last)) return 'sort';
  return words.slice(1).some(word => /^(?:다음|뒤|앞|전|후|때|이전|사이|중간|가운데|길|선|방향|경로|구간|자리)$/.test(word)) ? 'near' : undefined;
}
/** How Korean ends a word that belongs to the verb: "꼼꼼하게", "빠지지 않도록", "붙여서", "이어지고", "꼼꼼히", "순서로". */
const ADVERBIAL = /^(?!(?:가게|무게|집게|지게|번개|경로|진로|도로|통로|선로|항로|회로|새로)$)\S*(?:게|게끔|도록|히|려고|(?:면|러)서|스레|(?:하|되|이|우|기|않|두|놓|넣|만들)고|(?:하|되|으|이|우|기)면|(?:하|되|이|우)며|(?:하|되|이|우)면서|(?:하|되|나|치)고서|뒤이어|이어|채로|대로|으로|[가-힣]로|에서?|에다가?|까지|부터|처럼|만큼|보다)$/;
/** "붙여서", "신경 써서": the 서 of a verb stands after an open ㅏ, ㅐ, ㅓ, ㅕ, ㅘ or ㅝ. The one of "계약서", "부서" does not, "안내서" and "평가서" are known. */
const joins = (word: string) => { const code = word.charCodeAt(word.length - 2) - 0xac00; return word.length > 1 && word.endsWith('서') && !/(?:안내|[평허인]가)서$/.test(word) && code >= 0 && code % 28 === 0 && [0, 1, 4, 6, 9, 14].includes(Math.floor(code / 28) % 21); };
/** "두 개 활동": how many there are to be, before what they are. */
const SEVERAL = /^(?:두|세|네|다섯|여섯|한두|두어|두세|서너|몇|여러)\s*(?:개|칸)\s+\S+$/;
/** Words that say how or how many, where the name should have ended. Alone they are what is left when there was no name. */
const LOOSE_END = /^(?:이제|막|아무튼|그러면|그때|그사이|그동안|계속|연달아|연이어|같이|함께|살짝|얼른|빨리|잘|꼭|좀|먼저|일단|우선|그냥|잠깐|조금|많이|미리|따로|새로|바로|다시|또|더|덜|제발|당장|곧장|마저|대충|얼추|슬쩍|살포시|약간|정도|쯤|하나만|하나|거|것|걸|거를|것을|데|곳|자리)$/;
const PLACED = new RegExp('\\s(?:' + MOVES + '|' + TIES + '|갈라지는|갈라져|직후|직전|이후)\\s|\\S(?<!\\s(?:한|두|세|네|여러|몇|\\d))\\s+(?:쪽|' + FORK + ')\\s');
const KIND = /^(?:노드|단계|스텝|항목|카드|칸|박스|상자|블록|과정|절차|작업|업무|부분)(?:들)?$/;

/** Whether all of this is a place: "서류 심사 끝나면" before 메모 is not what the memo says. */
export function onlyPlace(title: string, board: BoardView): { near?: Ref } | undefined {
  const read = new Reader(title), place = placeAt(read, board);
  if (!place || read.at < title.trimEnd().length) return;
  const known = board.nodes.some(node => plain(node.title) === plain(place.anchors[0]));
  return known ? { near: { type: 'name', text: place.anchors[0] } } : {};
}
/** The same check for an order that says no place that could be read, before it is put where the wand is or where the talk was.
 * A name that begins with a node of the board has to stand every test: "서류 심사 완료 후 하나" says where, and has no name. */
export function unnamed(title: string, said: string, board: BoardView): boolean {
  if (['“' + title, '"' + title, "'" + title, '‘' + title].some(part => said.includes(part))) return false;
  const why = doubt(title, said), node = board.nodes.map(({ title: name }) => name.trim()).filter(name => plain(name).length > 1 && title.startsWith(name + ' ')).sort((a, b) => b.length - a.length)[0];
  return why === 'tail' || why === 'place' || (!!node && (!!why || nameless(title.slice(node.length))));
}

/** The same order in the words that are read everywhere else. Everything but the place stays as it was said. */
function restate(text: string, board: BoardView): { made: string; placeOnly: string; slots: Slots } | undefined {
  const words = text.trim().split(/\s+/), gone = refusalLength(text), lead = words.slice(0, gone).join(' '), own = words.slice(gone).join(' ').replace(/^(?:그럼|그러면|그리고|이제|음+|어|자)[\s,]+/, '');
  const order = orderBody(own), slots = order && slotsOf(order.body, board);
  if (!slots) return;
  const [a, b] = slots.anchors, place = slots.at === 'between' ? (slots.directed ? a + '에서' : josa(a, '이랑', '랑')) + ' ' + b + ' 사이에' : a + (slots.at === 'after' ? ' 뒤에' + (slots.branch ? ' 별도 갈래로' : '') : ' 앞에');
  const put = (name: string) => [lead, place, name, order.verb].filter(Boolean).join(' '), made = put(slots.name);
  // Every pointing word must still stand for the place it was said with.
  return pointingWords(made).length === pointingWords(text).length ? { made, placeOnly: put(''), slots } : undefined;
}

const isAdding = (intent: Intent): intent is Extract<Intent, { kind: 'after' | 'before' | 'insert' }> => intent.kind === 'after' || intent.kind === 'before' || intent.kind === 'insert';
const PLAIN_TALK = ['talk', 'ask', 'note', 'after', 'before', 'insert', 'correct'];
const inQuotes = (name: string) => /["“”'‘’「」『』]/.test(name);
/** The sentence as it should be read on this board. It stays as it is when it is read well already, and when the slots do not explain all of it.
 * Where the name is not certain only the place is kept, so that the name is asked. */
export function reading(text: string, board: BoardView): string {
  const old = parseIntent(text);
  if (!PLAIN_TALK.includes(old.kind) || (old.kind === 'talk' && (old.why === 'question' || old.why === 'negated')) || clauses(text).length > 1) return text;
  const found = restate(text, board);
  if (!found) return text;
  const { made, placeOnly, slots } = found, next = parseIntent(made), nameOnly = !inQuotes(slots.name);
  // How many comes before what is only said of it: "하나 살짝". "경력 조회 단계 하나" counts steps, so 단계 may be no part of the name.
  const parts = slots.name.replace(/\s+(?:하나|한\s*개)(?:만|를)?$/, '').split(/\s+/), counted = nameOnly && (parts.join(' ') !== slots.name && parts.length > 1 && KIND.test(parts.at(-1)!) && !/^(?:노드|카드|칸)$/.test(parts.at(-1)!)) || nameOnly && /^(?:하나|한\s*개|뭐|뭔가|뭐라도|아무거나)(?:만|를|라도)?\s+\S+$/.test(slots.name);
  const there = (ref?: Ref) => !ref || ref.type !== 'name' || board.nodes.some(node => plain(node.title) === plain(ref.text));
  const clean = isAdding(old) && !('loose' in old) && (!nameOnly || !unread(old.title, board)) && (old.kind !== 'insert' ? there(old.target) : old.between.pair || [[old.between.from, old.between.to], ...old.between.or ?? []].some(ends => ends.every(there)));
  if (!isAdding(next)) return next.kind === 'ask' && next.open && !(clean && isAdding(old) && !hollow(old.title)) && old.kind !== 'note' ? made : text;
  // What was read before stands when it hangs on nodes that are there and its name holds nothing the slots took for a place.
  const stands = clean && isAdding(old) && old.title.length <= next.title.length, why = nameOnly ? doubt(next.title, text) : undefined;
  // What still holds a place that is not known here is not taken for a missing name.
  if (nameOnly && unread(next.title, board)) return text;
  if (counted || (stands ? why === 'tail' || why === 'place' : why || nameless(next.title))) return placeOnly;
  return stands ? text : made;
}
/** The same while it is still being said, without the verb that has not come yet. */
export function readingSoFar(text: string, board: BoardView): string {
  const whole = reading(text, board), verb = ' 추가해 줘';
  if (whole !== text || orderBody(text)) return whole;
  const guess = reading(text.trim() + verb, board);
  return guess !== text.trim() + verb && guess.endsWith(verb) ? guess.slice(0, -verb.length) : text;
}
