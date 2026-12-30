import type { AppLocale } from '@aflow/core';

/**
 * What a quote can prove. Korean has a closed set of words that point, count, tell a side or say how something came up.
 * They are read here once, for every check. Whatever else stands in a quote is content: it names something, and a name is
 * never settled by the talk, a finger or a saved edit. This is no list of ways to ask. Asking in new words adds nothing here.
 */
export interface Evidence {
  /** 여기, 이거 */ near: boolean; /** 그, 거기 */ far: boolean; /** 방금, 아까 */ just: boolean; /** 아까: not the last thing. */ earlier: boolean;
  /** 넣은, 만든 */ made: boolean; /** 바꾼 */ changed: boolean; /** 말한 */ told: boolean; /** 짚은 */ shown: boolean;
  /** 맨, 제일 */ most: boolean; first: boolean; last: boolean;
  before: boolean; after: boolean; between: boolean;
  /** 2번, 두 번째 */ numbers: number[];
  /** How far, when a side is told: 다음다음, 두 단계 앞. */ hops: number; /** It means the step on that side, as in 뒷 단계, and not only the side. */ step: boolean;
  /** From the first word of content on. Empty when the quote only points. */ content: string;
}
type Flag = 'near' | 'far' | 'just' | 'made' | 'changed' | 'told' | 'shown' | 'most' | 'first' | 'last' | 'before' | 'after' | 'between' | 'plain';

const STEMS: Record<Flag, string> = {
  near: '여기 요기 이것 이거 이건 이게 이걸 요것 요거 이쪽 이', far: '그것 그거 그건 그게 그걸 거기 저기 저것 저거 저건 저쪽 그쪽 그 저', just: '방금 아까 최근',
  made: '넣은 넣었던 만든 만들었던 추가한 추가했던 붙인 끼운 이은 저장한 생긴', changed: '바꾼 바꿨던 고친 변경한', told: '말한 말했던 말하던 얘기한 얘기했던 이야기한 이야기했던 언급한 설명한 설명했던 물어본 물어봤던',
  shown: '짚은 가리킨 고른 선택한 찍은', most: '맨 제일 가장', first: '첫 처음', last: '마지막 끝', before: '앞 이전 직전 전', after: '다음 뒤 뒷 이후 후 이어지는', between: '사이 중간 가운데',
  plain: '단계 노드 항목 메모 생각 것 거 건 걸 게 곳 자리 쪽 데 칸 둘 두 양쪽 내가 제가 우리가 네가 새로 바로 다시 또 중 있는 오는 이어진 음 어 아 그럼 그러면 이제 하나 한 좀 하고',
};
const CLASS = new Map((Object.entries(STEMS) as [Flag, string][]).flatMap(([flag, words]) => words.split(' ').map((word) => [word, flag] as const)));
const union = (words: string[]) => [...words].sort((a, b) => b.length - a.length).join('|'), all = [...CLASS.keys()];
/** After the first stem a single letter like "이" is a particle. */
const TOKEN = new RegExp('^(' + union(all) + ')((?:' + union(all.filter((word) => word.length > 1 || ['앞', '뒤', '거', '것', '칸'].includes(word))) + ')*)(?:은|는|이|가|을|를|의|에다가|에다|에서|서|에게|에|으로|로|와|과|이랑|랑|하고|도|만|들|쯤|부터|까지|이나|나|요|엔)*$');
const REST = new RegExp(union(all), 'g');

const NATIVE = ['', '한|첫|하나', '두|둘', '세|셋', '네|넷', '다섯', '여섯', '일곱', '여덟', '아홉', '열'], SINO = ['', '일', '이', '삼', '사', '오', '육', '칠', '팔', '구', '십'];
const digit = (word: string, names: string[]) => /^\d+$/.test(word) ? Number(word) : names.findIndex((forms) => forms && forms.split('|').includes(word));
const COUNT = '(\\d+|' + union(NATIVE.flatMap((forms) => forms ? forms.split('|') : [])) + ')';
const ORDINAL = new RegExp('(?<![가-힣\\d])(?:' + COUNT + '\\s*(?:번\\s*)?째|(\\d+|' + SINO.slice(1).join('|') + ')\\s*번(?!\\s*째)(?=\\s|$|[은는이가을를의에으로도만,.!?]|거|것|말고|뒤|앞|다음))', 'g');
const FAR = new RegExp(COUNT + '\\s*(?:단계|칸|개)\\s*(?:앞|뒤|다음|전|이전|이후)|(?:앞|뒤|다음)(?:으로|로)?\\s*' + COUNT + '\\s*(?:단계|칸)');

const SIDE = '(?:앞|뒤|뒷|다음|이전|직전|이후)', STEP = '(?:단계|노드|항목|거|것)', THERE = '(?:(?:있는|오는|이어지는|이어진)\\s*)?';
const ON_SIDE = new RegExp(SIDE + '\\S{0,2}\\s*' + THERE + STEP + '\\S{0,2}\\s*$');
const WALK = new RegExp('(?:다음\\s*다음|앞\\s*앞|뒤\\s*뒤|' + COUNT + '\\s*(?:단계|칸)\\s*' + SIDE + '|' + SIDE + '\\S{0,2}\\s*' + THERE + '(?:단계|노드|항목)\\S{0,2}\\s*' + SIDE + ')');
const ONWARD = new RegExp('^\\S{0,2}\\s*(?:바로\\s*)?' + SIDE + '\\S{0,2}\\s*' + THERE + STEP);
/** Whether these words go on from a node to another one: 다음다음, 뒷 단계 앞. */
export const walks = (text: string) => WALK.test(text);
/** Whether what stands behind a name means the step beside it: "제작 다음 단계 이름". */
export const onward = (after: string) => ONWARD.test(after);

/** The numbers that pick from a list, in the order they were said. */
type OtherLocale = Exclude<AppLocale, 'ko'>;
type Ordinal = { number: number; said: string; at: number };
const numerals = '1 2 3 4 5 6 7 8 9 10 11 12'.split(' ');
const han = '一 二 三 四 五 六 七 八 九 十 十一 十二'.split(' ');
const digitToken = '[0-9０-９]+';
const hanToken = digitToken + '|十二|十一|[一二三四五六七八九十]';
const westernChoices = {
  en: { words: 'one two three four five six seven eight nine ten eleven twelve', ordinals: 'first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth', label: '(?:option|number)' },
  es: { words: 'uno dos tres cuatro cinco seis siete ocho nueve diez once doce', ordinals: 'primero segundo tercero cuarto quinto sexto séptimo octavo noveno décimo undécimo duodécimo', label: '(?:opción|número)' },
  fr: { words: 'un deux trois quatre cinq six sept huit neuf dix onze douze', ordinals: 'premier deuxième troisième quatrième cinquième sixième septième huitième neuvième dixième onzième douzième', label: '(?:option|numéro)' },
};
const boundary = '[\\p{L}\\p{N}_]';
const surround = (pattern: string) => new RegExp('(?<!' + boundary + ')(?:' + pattern + ')(?!' + boundary + ')', 'giu');
const western = (locale: keyof typeof westernChoices) => {
  const { words, ordinals, label } = westernChoices[locale];
  const alternate = locale === 'es' ? '|primera|segunda|tercera|cuarta|quinta|sexta|séptima|octava|novena|décima|undécima|duodécima'
    : locale === 'fr' ? '|première' : '';
  const suffix = locale === 'en' ? 'st|nd|rd|th' : locale === 'es' ? '\\.?[ºª]' : '(?:er|re|e|ème)';
  return surround(label + '\\s*(?:n[º°]\\s*)?(?<number>' + digitToken + '|' + words.replaceAll(' ', '|') + ')'
    + '|(?<digits>' + digitToken + ')(?:' + suffix + ')'
    + '|(?<rank>' + ordinals.replaceAll(' ', '|') + alternate + ')(?:\\s+' + label + ')?');
};
const ordered: Record<OtherLocale, RegExp> = {
  en: western('en'), es: western('es'), fr: western('fr'),
  ja: new RegExp('(?:第\\s*(?<number>' + hanToken + ')\\s*(?:番(?:目)?|項|候補)|(?<digits>' + hanToken + ')\\s*番(?:目)?)', 'gu'),
  'zh-Hans': new RegExp('(?:第\\s*(?<number>' + hanToken + ')\\s*(?:个选项|项|个)|(?:选项\\s*(?<digits>' + hanToken + ')|(?<rank>' + hanToken + ')\\s*号(?:选项)?))', 'gu'),
  'zh-Hant': new RegExp('(?:第\\s*(?<number>' + hanToken + ')\\s*(?:個選項|項|個)|(?:選項\\s*(?<digits>' + hanToken + ')|(?<rank>' + hanToken + ')\\s*號(?:選項)?))', 'gu'),
};

function optionNumber(token: string, locale: OtherLocale): number {
  const shaped = token.normalize('NFKC').toLowerCase();
  const found = numerals.indexOf(shaped);
  if (found >= 0) return found + 1;
  if (locale === 'ja' || locale.startsWith('zh-')) return han.indexOf(shaped) + 1;
  const words = westernChoices[locale as keyof typeof westernChoices];
  const ordinal = locale === 'es' ? shaped.replace(/a$/u, 'o') : shaped === 'première' ? 'premier' : shaped;
  const index = words.ordinals.split(' ').indexOf(ordinal);
  return index >= 0 ? index + 1 : words.words.split(' ').indexOf(shaped) + 1;
}

/** Numbered options retain the exact source span; plain numerals count only when they are the whole reply. */
export function ordinals(text: string, locale: AppLocale = 'ko'): Ordinal[] {
  if (locale === 'ko') return [...text.matchAll(ORDINAL)].map((found) => ({
    number: found[1] !== undefined ? digit(found[1], NATIVE) : digit(found[2], SINO), said: found[0], at: found.index,
  }));
  return [...text.matchAll(ordered[locale])].flatMap((found) => {
    const g = found.groups!;
    const number = optionNumber(g.number ?? g.digits ?? g.rank, locale);
    return number ? [{ number, said: found[0], at: found.index }] : [];
  });
}

const choiceWords: Record<OtherLocale, RegExp> = {
  en: /^(?:please\s+)?(?:choose|pick|select|use)\s+|^the\s+|(?:\s+one)?(?:,?\s+please)?$/giu,
  es: /^(?:(?:por favor,?\s+)?(?:elige|escoge|selecciona)\s+|(?:el|la)\s+)|,?\s+por favor$/giu,
  fr: /^(?:(?:choisis|choisissez|prends|sélectionne)\s+|(?:l['’]|la\s+|le\s+))|,?\s+s['’]il (?:te|vous) plaît$/giu,
  ja: /(?:を(?:選んで|選択して)|にして)(?:ください)?$|でお願いします$/gu,
  'zh-Hans': /^(?:请)?(?:选择|选|用)\s*/gu,
  'zh-Hant': /^(?:請)?(?:選擇|選|揀|用)\s*/gu,
};

/** A positive whole-turn response to the open list, never a question or a negated choice. */
export function spokenOptionNumber(text: string, locale: AppLocale): number | undefined {
  if (locale === 'ko' || /[?？¿]/u.test(text)) return;
  let plain = text.trim().replace(/[.!。！]+$/u, '').trimEnd();
  for (let previous = ''; previous !== plain;) {
    previous = plain;
    plain = plain.replace(choiceWords[locale], '').trim();
  }
  if (/^[\d０-９]+$/u.test(plain)) return optionNumber(plain, locale) || undefined;
  const [number, extra] = ordinals(plain, locale);
  return number?.said === plain && !extra ? number.number : undefined;
}


export function evidence(said: string): Evidence {
  const flags = new Set<Flag>(), found = ordinals(said), content: string[] = [];
  let sides = 0;
  for (const word of said.replace(ORDINAL, ' ').split(/[\s.,!?“”‘’"']+/).filter(Boolean)) {
    const token = TOKEN.exec(word);
    if (!token) { content.push(word); continue; }
    const stems = [token[1], ...token[2].match(REST) ?? []];
    // Inside a name such a word is a part of it: "배송 시작 다음".
    if (content.length) content.push(word);
    for (const stem of stems) { const flag = CLASS.get(stem)!; flags.add(flag); if (flag === 'before' || flag === 'after') sides += 1; }
  }
  const has = (flag: Flag) => flags.has(flag), far = FAR.exec(said);
  return { near: has('near'), far: has('far'), just: has('just'), earlier: /아까|전에\s*(?:말|얘기|이야기)/.test(said), made: has('made'), changed: has('changed'), told: has('told'), shown: has('shown'), most: has('most'), first: has('first'), last: has('last'),
    before: has('before'), after: has('after'), between: has('between'), numbers: found.map(({ number }) => number), hops: far ? digit(far[1] ?? far[2], NATIVE) : Math.max(1, sides), step: ON_SIDE.test(said), content: content.join(' ') };
}

const PLACED = /(?<!\S)(?:다음|뒤|뒷|이후|앞(?!으로|서)|이전|직전|전에|사이|중간|가운데)/g, CLOSED = /(?:하고|되고|넣고|두고|바꾸고|붙이고|만들고|으면|하면|되면|나면|니까|는데|은데|해서|어서|아서|어요|해요|니다|줘|하자|[,.?!])$/;
/**
 * A name that stands right before a side and that nobody took up: "배송 시작 다음에" with only "다음에" quoted. □ stands for the names that were.
 * "□ 끝난 다음에" still speaks of □, and "□이랑 배송 시작 사이" does not.
 */
export function orphan(text: string): string | undefined {
  for (const side of text.matchAll(PLACED)) {
    const name: string[] = [];
    let known = false;
    for (const word of text.slice(0, side.index).split(/\s+/).filter(Boolean).reverse()) {
      if (/[□■]/.test(word)) { known = !/[□■](?:이랑|랑|와|과|하고)$/.test(word); break; }
      if (CLOSED.test(word)) break;
      // "넘어가기 전에" tells when, and names nothing.
      if (!name.length && /\S\S기$/.test(word) && /전/.test(side[0])) break;
      if (evidence(word).content) name.unshift(word);
      else if (!name.length) break;
    }
    if (name.length && !known) return name.join(' ');
  }
}

// ---------------- 시킨 일 ----------------
/** What asks for an edit. A noun like "추가" or "변경" only does with "하다". */
const DO = '(?=\\s*(?:를\\s*)?(?:해|하|시켜|시키|좀|부탁|$))';
const VERB = new RegExp('(넣|추가' + DO + '|끼우|끼워|붙이|붙여|만들)|(잇|이어(?!지|진|져)|연결' + DO + ')|(바꾸|바꿔|고치|고쳐|변경' + DO + ')|(지우|지워|삭제' + DO + '|옮기|옮겨|실행' + DO + '|복사' + DO + '|되돌)', 'g');
/** "넣은", "넣어서" and "넣지 말고" ask for none. */
const DONE = /^(?:은|는|던|한|된|했던|하는|할|을|으면|하면|면)(?=\s|$)|^\S*서(?=\s|$)|^\S*지[는도]?\s*(?:말|마|않)/;
/** The rest of the verb, "어 주고" or "해 줘", belongs to it. */
const TAIL = /^\S*(?:\s*(?:주(?=고|세|시|면|라|자|겠|실|\s|$)|줘|줄|달라)\S*)?/;
const ADD_COMPLEMENTS = ['녹여'];
const POLITE_REQUESTS = ['줘', '주세요', '줄래', '줄래요'];
const JOINED_ADD_REQUESTS = new Set(ADD_COMPLEMENTS.flatMap((verb) => POLITE_REQUESTS.map((ending) => verb + ending)));

export interface Asked {
  does: 'add' | 'connect' | 'rename' | 'other';
  /** The words that lead up to it. */ clause: string;
  from: number;
  to: number;
  /** A lexical addition needs a direct request cited in full. */ fullTurn?: true;
}
/** What the words ask to be done, one after the other. */
export function requests(text: string): Asked[] {
  const asked: Asked[] = [];
  let from = 0;
  for (const found of text.matchAll(VERB)) {
    const end = found.index + found[0].length;
    if (found.index < from || DONE.test(text.slice(end))) continue;
    const to = end + TAIL.exec(text.slice(end))![0].length;
    asked.push({ does: found[1] ? 'add' : found[2] ? 'connect' : found[3] ? 'rename' : 'other', clause: text.slice(from, found.index), from, to });
    from = to;
  }

  // A metaphorical addition needs a positive request auxiliary at the end of the utterance.
  const rest = text.slice(from);
  const tokens = [...rest.matchAll(/\S+/g)];
  const ending = tokens.at(-1);
  const complement = tokens.at(-2);
  if (!ending) return asked;
  const word = ending[0].replace(/[.!?。]+$/u, '');
  const separate = complement && ADD_COMPLEMENTS.includes(complement[0]) && POLITE_REQUESTS.includes(word);
  const verb = separate ? complement : JOINED_ADD_REQUESTS.has(word) ? ending : undefined;
  if (verb) asked.push({ does: 'add', clause: rest.slice(0, verb.index), from,
    to: from + ending.index + ending[0].length, fullTurn: true });
  return asked;
}
const INSERT_SIDES = new Map<string, 'before' | 'after'>([
  ['앞에', 'before'], ['직전에', 'before'], ['이전에', 'before'],
  ['뒤에', 'after'], ['뒤꽁무니에', 'after'], ['다음에', 'after'], ['이후에', 'after'],
  ['뒤에다', 'after'], ['뒤에다가', 'after'], ['다음에다', 'after'], ['다음에다가', 'after'],
]);
const JOINERS = ['이랑', '랑', '하고', '및', '그리고', '과', '와'];
const ALTERNATIVES = new Set(['또는', '혹은', '아니면']);
const LIST_OPERATORS = new Set([...JOINERS, ...ALTERNATIVES, '중', '하나만']);
const TITLE_OPERATORS = new Set([
  ...LIST_OPERATORS, '만약', '가령', '조건부', '예를', '때', '경우', '이상', '이하',
  '말고', '빼고', '대신', '제외', '제외하고', '안', '못', '않고', '없이', '아니', '아니고', '아니라', '아닌',
  '하나로', '단계로', '묶어', '묶어서', '합쳐', '합쳐서', '따로', '별도로',
  ...INSERT_SIDES.keys(),
]);
const TITLE_OPERATOR_TAILS = ['다면', '라면', '으면', '하면', '되면', '나면', '이면', '때만', '에만', '로만'];
const CLEAR_BOUND_JOINERS = ['이랑', '랑', '하고', '이나'];
const SHORT_BOUND_JOINERS = new Map([['과', true], ['와', false], ['나', false]]);

function embeddedJoiner(word: string, checkBoundCoordination: boolean): boolean {
  if (CLEAR_BOUND_JOINERS.some((ending) => word.length > Math.max(2, ending.length) && word.endsWith(ending))) return true;
  const last = word.slice(-1);
  const coda = checkBoundCoordination || last === '나' ? SHORT_BOUND_JOINERS.get(last) : undefined;
  // A one-syllable ending can belong to a noun rather than to a list.
  if (coda === undefined || word.length < 3) return false;
  const syllable = word.charCodeAt(word.length - 2) - 0xAC00;
  return syllable >= 0 && syllable <= 0xD7A3 - 0xAC00 && (syllable % 28 !== 0) === coda;
}

/** Look for clear list syntax in the unquoted objects of a named insertion. */
export function insertionHasList(clause: string, anchor: string): boolean {
  const placement = namedInsertion(clause, anchor);
  return placement !== undefined && titleHasListOperator(placement.objects);
}

export function titleHasListOperator(title: string): boolean {
  const tokens = title.split(/\s+/);
  return tokens.some((token, at) => LIST_OPERATORS.has(token) ||
    (at < tokens.length - 1 && embeddedJoiner(token, false)));
}

function namedInsertion(clause: string, anchor: string) {
  const text = clause.trim();
  if (!text.startsWith(anchor) || text.slice(anchor.length).trimStart() === text.slice(anchor.length)) return;
  const place = text.slice(anchor.length).trimStart();
  const [side] = place.split(/\s+/);
  const direction = INSERT_SIDES.get(side);
  if (direction) return { direction, objects: place.slice(side.length).trimStart() };
}

/** Refuse undecided insertions even when placement did not parse. Ignore only verified names used as addresses. */
export function hasInsertionAlternative(text: string, anchors: readonly string[]): boolean {
  let unaddressed = text;
  for (const anchor of anchors) {
    for (let at = unaddressed.indexOf(anchor); at >= 0; at = unaddressed.indexOf(anchor, at + anchor.length)) {
      if (at > 0 && !/[\s\p{P}]/u.test(unaddressed[at - 1])) continue;
      if (!namedInsertion(unaddressed.slice(at), anchor)) continue;
      unaddressed = unaddressed.slice(0, at) + ' ' + unaddressed.slice(at + anchor.length);
      break;
    }
  }
  return unaddressed.split(/[\s\p{P}]+/u).some((token) => ALTERNATIVES.has(token));
}

/** Match a named placement and its literal list. A clause marker inside an unquoted title is ambiguous. */
export function insertionList(clause: string, anchor: string, titles: readonly string[]): 'before' | 'after' | undefined {
  const placement = namedInsertion(clause, anchor);
  if (!placement || new Set(titles.map((title) => title.normalize('NFC').replace(/\s+/g, ' ').toLowerCase())).size !== titles.length) return;

  const { direction } = placement;
  let rest = placement.objects;
  for (const [index, title] of titles.entries()) {
    const tokens = title.split(/\s+/);
    if (!rest.startsWith(title) || /[\p{P}\p{S}]/u.test(title) || tokens.some((token, at) =>
      TITLE_OPERATORS.has(token) || TITLE_OPERATOR_TAILS.some((ending) => token.endsWith(ending)) ||
      // In an explicit list, its matched separators give stronger evidence than a noun ending in 과 or 와.
      (at < tokens.length - 1 && embeddedJoiner(token, titles.length === 1)))) return;
    rest = rest.slice(title.length).trimStart();
    if (index === titles.length - 1) return ['', '을', '를'].includes(rest) ? direction : undefined;
    const joiner = JOINERS.find((part) => rest.startsWith(part) && rest.slice(part.length).trimStart() !== rest.slice(part.length));
    if (!joiner) return;
    rest = rest.slice(joiner.length).trimStart();
  }
}

/** The words without the verbs that ask and without lone particles. What is left was said about how or where. */
export const aside = (text: string) => evidence(text.replace(/\S*(?:넣|추가|끼우|끼워|붙이|붙여|만들|이어|연결|바꾸|바꿔)\S*/g, ' ').replace(/(?<!\S)(?:줘|주세요|줄래|주고|해|하자|할래|좀|에|에다|에다가|에서|은|는|이|가|을|를|의|도|랑|이랑|와|과|로|으로)(?!\S)/g, ' ')).content;

const PLACE = '^\\S{0,3}\\s*(?:다음|뒤|앞|사이|쪽)?\\S{0,3}\\s*', REFUSED = new RegExp(PLACE + '(?:말고|아니고|빼고)'), SPARED = new RegExp(PLACE + '(?:말고|아니|빼고|제외|그대로|놔두|놔둬|건드리|두고)');
const everywhere = (form: RegExp) => (text: string, said: string) => {
  let at = said ? text.indexOf(said) : -1;
  if (at < 0) return false;
  for (; at >= 0; at = text.indexOf(said, at + said.length)) if (!form.test(text.slice(at + said.length))) return false;
  return true;
};
/** Whether every place where this was said refuses it: "배송 다음 말고". */
export const denied = everywhere(REFUSED);
/** The same, or it is left as it is: "그건 그대로 두고". */
export const spared = everywhere(SPARED);
