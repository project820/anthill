import { CONTEXT_LIMITS, shortText } from '@aflow/core';
import type { Outline, Side } from './submarine-context.ts';
import { dialogueText } from './submarine-language.ts';
import { evidence } from './submarine-evidence.ts';

/** A relation that the code read from the board. The model only says which one an answer needs. */
export type Fact = { of: string; side: Side; hops: number } | { from: string; to: string };

const truncated = (names: readonly string[]) => names.slice(0, 5).join(', ') +
  (names.length > 5 ? dialogueText(' 외 {0}개', names.length - 5) : '');
/** Describe the graph using stored names and conditions as literal values. */
export function tell(fact: Fact, { graph, short }: Outline): string {
  if ('side' in fact) {
    let ids = [fact.of];
    for (let hop = 0; hop < fact.hops; hop++) ids = [...new Set(ids.flatMap((id) => graph.focus(id)![fact.side]))];
    const names = ids.map((id) => {
      const [from, to] = fact.side === 'after' ? [fact.of, id] : [id, fact.of];
      const conditions = fact.hops > 1 ? [] : graph.direct(from, to).flatMap((edge) => edge.label || graph.edgeCondition(edge.id) || []);
      const on = [...new Set(conditions)].join(', ');
      return '‘' + short(id) + '’' + (on ? ' (' + shortText(on, 40) + ')' : '');
    });
    const ref = short(fact.of);
    if (!names.length) {
      if (fact.hops > 1) return dialogueText(fact.side === 'before' ? '보드에서 ‘{0}’ {1}단계 앞에 이어진 단계는 없습니다.' : '보드에서 ‘{0}’ {1}단계 뒤에 이어진 단계는 없습니다.', ref, fact.hops);
      return dialogueText(fact.side === 'before' ? '보드에서 ‘{0}’ 앞에 이어진 단계는 없습니다.' : '보드에서 ‘{0}’ 다음에 이어진 단계는 없습니다.', ref);
    }
    const shown = truncated(names);
    if (fact.hops > 1) return dialogueText(fact.side === 'before' ? '보드에서 ‘{0}’ {1}단계 앞은 {2}입니다.' : '보드에서 ‘{0}’ {1}단계 뒤는 {2}입니다.', ref, fact.hops, shown);
    return dialogueText(fact.side === 'before' ? '보드에서 ‘{0}’ 앞은 {1}입니다.' : '보드에서 ‘{0}’ 다음은 {1}입니다.', ref, shown);
  }
  const way = (from: string, to: string) => graph.path(from, to), there = way(fact.from, fact.to), [from, to, route] = there ? [fact.from, fact.to, there] : [fact.to, fact.from, way(fact.to, fact.from)];
  if (!route?.length) return dialogueText('보드에서 ‘{0}’ 노드와 ‘{1}’ 노드를 잇는 길은 없습니다.', short(fact.from), short(fact.to));
  const over = route.slice(0, -1).map(({ target }) => '‘' + short(target) + '’');
  return over.length
    ? dialogueText('보드에서 ‘{0}’ → ‘{1}’ 길은 {2}을(를) 거칩니다.', short(from), short(to), truncated(over))
    : dialogueText('보드에서 ‘{0}’ → ‘{1}’ 선으로 바로 이어져 있습니다.', short(from), short(to));
}

const unique = <T>(items: Iterable<T>) => [...new Set(items)];

// ---------------- 답 글의 관계 ----------------
const NAME = '⟦(\\d+)⟧', NAMES = '(⟦\\d+⟧(?:\\s*(?:이?나|와|과|이?랑|하고|또는|및|그리고|,|·)\\s*⟦\\d+⟧)*)';
const WAY = '(바로\\s*)?(다음|뒤|뒷|이후|앞|이전|직전)', STAND = '(?:에는|엔|에|의|은|는|이|으로)?\\s*(?:바로\\s*)?(단계)?(?:에는|는|은|인|로|가)?\\s*(?:(?:있는|오는|이어진|이어지는)\\s*)?';
const CLAIM = {
  /** "‘A’ 다음은 ‘B’", "‘A’의 앞 단계인 ‘B’" */
  beside: new RegExp(NAME + '(?:의|에서)?\\s*(?:단계\\S?\\s*)?' + WAY + STAND + NAMES, 'g'),
  /** "앞의 ‘B’" where the node that is talked about is left out. */
  alone: new RegExp('(?:^|,\\s*|(?:그|이|여기)\\s*)' + WAY + STAND + NAMES, 'g'),
  /** "‘B’는 ‘A’ 다음에 있습니다" */
  stands: new RegExp(NAME + '(?:은|는|이|가)\\s*(?:(?:여기|이 단계|' + NAME + ')(?:의)?\\s*)?' + WAY + '(?:에\\s*(?:있|오|옵)|입니다|\\s*(단계))', 'g'),
  /** "‘B’로 이어집니다" */
  leads: new RegExp(NAMES + '(?:으로|로)\\s*(?:(?:바로|곧)\\s*)?(?:이어(?:지|져|집)|넘어|연결(?:되|돼|됩))(?!\\S*\\s*(?:있지\\s*)?않)', 'g'),
  /** "‘A’에서 이어집니다" */
  comes: new RegExp(NAME + '에서\\s*(?:바로\\s*)?(?:이어(?:지|져|집)|넘어)(?!\\S*\\s*(?:있지\\s*)?않)', 'g'),
  arrow: new RegExp(NAME + '\\s*(?:→|->)\\s*(?=' + NAME + ')', 'g'),
  between: new RegExp(NAME + '(?:\\s*단계)?\\s*(?:와|과|이?랑|하고)\\s*' + NAME + '(?:\\s*단계)?(?:의)?\\s*사이', 'g'),
  apart: /(?:이어(?:져|지)|연결(?:되|돼))\S*\s*(?:있지\s*)?않/g,
  none: new RegExp('(?:' + NAME + '(?:의)?\\s*|^)' + WAY + '(?:에는|엔|에|은|는)?\\s*(?:(?:바로\\s*)?(?:이어진|이어지는|오는|있는)\\s*)?(?:단계|노드|선)?\\S?\\s*(?:더\\s*)?없', 'g'),
};
const sideOf = (word: string): Side => /앞|전/.test(word) ? 'before' : 'after';

// ---------------- 이름이 있을 자리 ----------------
/** What calls a thing a step of the flow. Without one of these words or quotes nothing is taken for the name of a step. */
const STEP = '(?:단계|공정|절차|노드)', LIKE_STEP = '(?:단계|공정|절차|노드|작업|과정)';
/** These point at a step or count some, and name none. */
const NO_NAME = new Set(['현재', '지금', '해당', '각', '여러', '모든', '몇', '새', '후속', '추가', '별도', '주요', '핵심']);
/** Whether a word may describe the next one, as 중요한 and 확인할 do. They end in ㄴ (4) or ㄹ (8), and so do some nouns. 확인 and 승인 are nouns. */
const describes = (word: string) => [4, 8].includes((word.charCodeAt(word.length - 1) - 0xAC00) % 28) && !/[^적]인$/.test(word) || word.endsWith('의');
const SLOT = '(?<!\\S)(⟦\\d+⟧|[^⟦⟧,]+?\\s' + STEP + ')(?:\\s*' + LIKE_STEP + ')?', FROM = '^(?:(?:현재|지금)\\s)?(?:보드에서?는?\\s)?';
const IS = '(?:[이가]\\s(?:(?:있습|옵|이어집)니다|(?:있|오|이어지)고)|\\s?(?:입니다|이고))$';
/** Whole statements of what stands where. What is only a part of a sentence may be an idea, a condition or a report. */
const STATED = {
  beside: new RegExp(FROM + '(?:' + SLOT + '(?:의|에서)?|그)\\s*' + WAY + '(?:에는|엔|에|의)?\\s*(?:바로\\s*)?(' + LIKE_STEP + ')?(?:는|은|인|이|가)?\\s*(?:(?:있는|오는|이어지는)\\s*)?' + SLOT + IS),
  stands: new RegExp(FROM + SLOT + '[은는이가]\\s' + SLOT + '의?\\s*' + WAY + '(?:에\\s(?:있습니다|옵니다|있고|오고)|\\s*(' + STEP + ')?\\s?(?:입니다|이고))$'),
  leads: new RegExp(FROM + SLOT + '(?:[이가]\\s끝나면|에서|[은는])\\s(?:바로\\s)?' + SLOT + '(?:으로|로)\\s(?:바로\\s)?(?:(?:넘어갑|이어집|연결됩)니다|(?:넘어가|이어지|연결되)고)$'),
  between: new RegExp(FROM + SLOT + '[와과]\\s*' + SLOT + '\\s*사이에(?:는)?\\s' + SLOT + IS),
};
const tight = (text: string) => text.normalize('NFC').replace(/\s+/g, '').toLowerCase();
const linking = (graph: Outline['graph']) => (from: readonly string[], to: readonly string[], direct: boolean) => from.some((a) => to.some((b) => graph.nodes.get(a)!.out.some(({ target }) => target === b)
  || (!direct && a !== b && !!graph.path(a, b))));
/** "반려되면 ‘포장’으로" is wrong when that line is the one for 통과. */
const misbranched = (graph: Outline['graph'], from: readonly string[], to: readonly string[], sentence: string) => {
  if (from.length !== 1 || to.length !== 1) return false;
  const words = (edges: readonly { id: string; label?: string }[]) => edges.flatMap((edge) => [edge.label, graph.edgeCondition(edge.id)]).filter((word): word is string => !!word && word.length > 1);
  const own = words(graph.direct(from[0], to[0])), rest = words(graph.nodes.get(from[0])!.out).filter((word) => !own.includes(word));
  return own.length > 0 && !own.some((word) => sentence.includes(word)) && rest.some((word) => sentence.includes(word));
};

/** What a sentence names. Without ids it is a step that is not on the board. */
type Slot = { ids: readonly string[]; name: string };
/** Whether these words are only a part of a name on the board, and so may be short for it. */
const partOfName = (name: string, { graph, title }: Outline) => [...graph.nodes.keys()].some((id) => tight(title(id)).includes(tight(name)));

/** The sentence with ⟦0⟧ and so on in place of the names of the board and of what stands in quotes. The particles stay outside. */
function marking(told: string, sent: Outline) {
  // The graph does not take "입니다" off a name.
  const sentence = told.replace(/(?<=\S)(?=(?:입니다|이고)(?:[.,。!]|$))/g, ' ');
  const named: Slot[] = [], add = (slot: Slot) => '⟦' + (named.push(slot) - 1) + '⟧';
  const quotes = (text: string) => text.replace(/[‘“'"]([^‘’“”'"]+)[’”'"]/g, (raw, name: string) => partOfName(name, sent) || !evidence(name).content ? raw : add({ ids: [], name: name.trim() }));
  let marked = '', from = 0;
  for (const { name, ids } of sent.graph.mentions(sentence)) {
    const at = sentence.indexOf(name, from);
    if (at < 0) continue;
    const own = ids.map(sent.title).filter((full) => name.startsWith(full)).sort((a, b) => b.length - a.length)[0] ?? name;
    marked += quotes(sentence.slice(from, at)) + add({ ids, name: own });
    from = at + own.length;
  }
  return { marked: marked + quotes(sentence.slice(from)), named };
}

/** The nodes of the board that a text names. */
export const nodesIn = (text: string, sent: Outline) => unique(marking(text, sent).named.flatMap(({ ids }) => ids));

/** What is wrong in a finished statement: a step that is not there, or two that do not stand like that. facts are what the board really has. */
type Unfounded = { name?: string; facts: Fact[]; /** What the sentence goes on to say after it. */ rest?: string };
function unfounded(sentence: string, sent: Outline): Unfounded | undefined {
  const { graph } = sent, linked = linking(graph), { marked, named } = marking(sentence, sent);
  const slot = (text: string): Slot | undefined => {
    const mark = /^⟦(\d+)⟧$/.exec(text);
    if (mark) return named[Number(mark[1])];
    const words = text.trim().split(/\s+/).slice(0, -1), name = words.join(' ');
    // "중요한 공정" and "다음 단계" are no names, and more than two words tell what is done there.
    if (words.length > 2 || /^\d/.test(name) || !evidence(name).content || words.some((word) => NO_NAME.has(word)) || describes(words.at(-1)!) || partOfName(name, sent)) return;
    return { ids: [], name };
  };
  const near = ({ ids }: Slot, side: Side): Fact[] => ids.length === 1 ? [{ of: ids[0], side, hops: 1 }] : [];
  /** B is said to stand on that side of A. Nothing comes back when that is so, or when the board cannot tell. */
  const judge = (a: Slot, side: Side, b: Slot, direct: boolean): Unfounded | undefined => {
    const known = a.ids.length && b.ids.length;
    if (known && (side === 'after' ? linked(a.ids, b.ids, direct) : linked(b.ids, a.ids, direct))) return;
    const facts = [...near(a, side), ...near(b, side === 'after' ? 'before' : 'after')].sort((x, y) => Number('of' in y && y.of === sent.subject) - Number('of' in x && x.of === sent.subject)), name = [a, b].find(({ ids, name }) => !ids.length && name)?.name;
    return known && !facts.length ? undefined : { ...(name && { name }), facts };
  };
  const strict = (near: string | undefined, word: string, step: string | undefined) => !!near || !!step || /다음|뒷|직전/.test(word);
  /** False for words that state nothing of this kind. */
  const read = (clause: string): Unfounded | undefined | false => {
    const body = clause.trim().replace(/[.。!]+$/, '');
    let found = STATED.between.exec(body);
    if (found) {
      const [a, b, c] = found.slice(1).map(slot);
      if (!a?.ids.length || !b?.ids.length || !c) return false;
      if (c.ids.length && [[a, b], [b, a]].some(([from, to]) => linked(from.ids, c.ids, false) && linked(c.ids, to.ids, false))) return;
      const facts: Fact[] = a.ids.length === 1 && b.ids.length === 1 ? [{ from: a.ids[0], to: b.ids[0] }] : [];
      return c.ids.length ? facts.length ? { facts } : undefined : { name: c.name, facts };
    }
    if ((found = STATED.beside.exec(body))) {
      const a = found[1] === undefined ? { ids: [], name: '' } : slot(found[1]), b = slot(found[5]);
      return !!a && !!b && !(b.ids.length && found[1] === undefined) && judge(a, sideOf(found[3]), b, strict(found[2], found[3], found[4]));
    }
    if ((found = STATED.stands.exec(body))) {
      const b = slot(found[1]), a = slot(found[2]);
      return !!a && !!b && judge(a, sideOf(found[4]), b, strict(found[3], found[4], found[5]));
    }
    if ((found = STATED.leads.exec(body))) {
      const a = slot(found[1]), b = slot(found[2]);
      return !!a && !!b && judge(a, 'after', b, true);
    }
    return false;
  };
  // What follows "세척을 추가하고," may stand only in that idea.
  const clauses = marked.split(/(?<=고),\s*/);
  for (const [index, clause] of clauses.entries()) {
    const found = read(clause);
    if (found === false) return;
    if (!found) continue;
    const rest = clauses.slice(index + 1).join(', ').replace(/⟦(\d+)⟧/g, (_, at) => named[Number(at)].name).replace(/ (?=입니다|이고)/g, '').trim(), { near, far } = evidence(rest.split(' ')[0]);
    // "이 공정은 중요합니다" would point at another step once the first one is gone.
    return { ...found, ...(rest && !near && !far && { rest }) };
  }
}

/** Whether a sentence tells where one of the nodes that are asked for stands. Advice that only shares a word with its name does not. */
export function placed(sentence: string, sent: Outline, asked: (ids: readonly string[]) => boolean): boolean {
  const { marked, named } = marking(sentence, sent), body = marked.trim().replace(/[.。!]+$/, '');
  const names = (text: string) => [...text.matchAll(/⟦(\d+)⟧/g)].some(([, index]) => { const { ids } = named[Number(index)]; return ids.length > 0 && asked(ids); });
  if (!names(body)) return false;
  return Object.values(STATED).some((form) => form.test(body)) || CLAIM.apart[Symbol.matchAll](body).next().value !== undefined
    || [CLAIM.beside, CLAIM.stands, CLAIM.leads, CLAIM.comes, CLAIM.arrow].some((form) => [...body.matchAll(form)].some((found) => !/^[을를]/.test(body.slice(found.index + found[0].length))));
}

/** Whether a sentence speaks of a name as a step: in quotes, called one, or alone. */
export function callsStep(sentence: string, name: string): boolean {
  const word = name.replace(/^[‘“'"]|[’”'"]$/g, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp('[‘“\'"]' + word + '|^\\s*' + word + '\\s*$|' + word + '\\s*' + STEP).test(sentence);
}

/**
 * Compares what a text of the model says about lines with the whole board, sentence by sentence. A sentence that puts a node
 * next to one it is not next to, turns a line around, or denies a line that is there is left out. The numbers of a list stay.
 * Only these forms are read. A relation told in other words passes, which is why the real one is also told by the server.
 */
function checked(text: string, sent: Outline) {
  const { graph, title, subject } = sent;
  const wrong = new Set<string>(), about: { id: string; side: Side }[] = [];
  const byTitle = new Map<string, string[]>();
  for (const id of graph.nodes.keys()) { const name = title(id); if (name.length > 1 && text.includes(name)) byTitle.set(name, [...byTitle.get(name) ?? [], id]); }
  const titles = [...byTitle].sort(([a], [b]) => b.length - a.length).map(([name, ids]) => {
    // One word may be a plain noun, like "포장 상태". Without quotes it is a node only right before what makes it one.
    const plain = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), loose = /\s/.test(name) ? '(?![가-힣]{3})' : '(?=입니다|으?로\\s*(?:바로\\s*)?(?:이어|넘어|연결)|\\s*(?:의\\s*)?(?:단계|바로|다음|뒤|이후|앞|이전|직전|→|->))';
    return { form: new RegExp('[‘\'“"]' + plain + '[’\'”"]|(?<![가-힣\\w])' + plain + loose, 'g'), ids: subject !== undefined && ids.includes(subject) ? [subject] : ids };
  });
  const linked = linking(graph), other = misbranched.bind(undefined, graph);
  const here = subject === undefined ? [] : [subject], before: string[] = [];

  /** The nodes that are told wrongly in this sentence. */
  const lies = (sentence: string): boolean => {
    const names: string[][] = [];
    let marked = sentence;
    for (const { form, ids } of titles) marked = marked.replace(form, () => '⟦' + (names.push([...ids]) - 1) + '⟧');
    const all = [...marked.matchAll(/⟦(\d+)⟧(은|는|이|가|에서)?/g)].map((found) => ({ ids: names[Number(found[1])], at: found.index, marks: !!found[2] }));
    const of = (part: string) => [...part.matchAll(/⟦(\d+)⟧/g)].map(([, index]) => names[Number(index)]), rest = (found: RegExpExecArray | RegExpMatchArray) => marked.slice(found.index! + found[0].length);
    const known = () => [...here, ...before, ...all.flatMap(({ ids }) => ids)];
    let bad = false;
    const deny = (ids: readonly string[], side: Side, others: readonly string[] = []) => { bad = true; if (ids.length === 1) about.push({ id: ids[0], side }); for (const id of others) if (!here.includes(id)) wrong.add(id); };
    /** Each of these stands on that side of one of those. In "A 다음은 B, C" the one before in the list counts too. */
    const stand = (from: readonly string[], run: string[][], side: Side, direct: boolean) => run.forEach((ids, index) => {
      const near = [...from, ...run[index - 1] ?? []];
      if (near.length && !(side === 'after' ? linked(near, ids, direct) : linked(ids, near, direct))) deny(from, side, ids);
    });
    const strict = (near: string | undefined, word: string, step: string | undefined) => !!near || !!step || /다음|뒷|직전/.test(word);
    // "‘B’를 ‘A’ 뒤에 두면" is an idea and says nothing about the board.
    for (const found of marked.matchAll(CLAIM.beside)) if (!/^[을를]/.test(rest(found))) stand(names[Number(found[1])], of(found[5]), sideOf(found[3]), strict(found[2], found[3], found[4]));
    for (const found of marked.matchAll(CLAIM.alone)) if (!/^[을를]/.test(rest(found)) && here.length) stand(unique([...here, ...before]), of(found[4]), sideOf(found[2]), strict(found[1], found[2], found[3]));
    for (const found of marked.matchAll(CLAIM.stands)) {
      const from = found[2] === undefined ? here : names[Number(found[2])];
      if (from.length) stand(from, [names[Number(found[1])]], sideOf(found[4]), strict(found[3], found[4], found[5]));
    }
    for (const found of marked.matchAll(CLAIM.leads)) {
      const source = all.findLast(({ at, marks }) => marks && at < found.index), from = source ? all.filter(({ at }) => at >= source.at && at < found.index).flatMap(({ ids }) => ids) : unique([...here, ...before, ...all.filter(({ at }) => at < found.index).flatMap(({ ids }) => ids)]);
      if (from.length) of(found[1]).forEach((ids) => { if (!linked(from, ids, !/결국|거쳐|마지막|최종/.test(marked)) || other(source?.ids ?? here, ids, sentence)) deny(source?.ids ?? here, 'after', ids); });
    }
    for (const found of marked.matchAll(CLAIM.comes)) { const from = names[Number(found[1])], to = known().filter((id) => !from.includes(id)); if (to.length && !linked(from, to, true)) deny(from, 'after', from); }
    for (const found of marked.matchAll(CLAIM.arrow)) { const [from, to] = [names[Number(found[1])], names[Number(found[2])]]; if (!linked(from, to, true)) deny(from, 'after', to); }
    for (const found of marked.matchAll(CLAIM.between)) { const [one, two] = [names[Number(found[1])], names[Number(found[2])]]; if (!linked(one, two, false) && !linked(two, one, false)) deny(one, 'after', two); }
    for (const found of marked.matchAll(CLAIM.apart)) {
      const told = all.filter(({ at }) => at < found.index), one = told.at(-1), self = /여기|이 단계/.test(marked.slice(one?.at ?? 0, found.index));
      const other = !one ? undefined : told.length === 1 || self ? here : (told.slice(0, -1).findLast(({ marks }) => marks) ?? told.at(-2)!).ids;
      if (one && other?.length && (linked(other, one.ids, true) || linked(one.ids, other, true))) deny(other, linked(other, one.ids, true) ? 'after' : 'before');
    }
    for (const found of marked.matchAll(CLAIM.none)) { const ids = found[1] === undefined ? here : names[Number(found[1])], side = sideOf(found[3]); if (ids.length && ids.every((id) => graph.focus(id)![side].length)) deny(ids, side); }
    before.push(...all.flatMap(({ ids }) => ids));
    return bad;
  };
  /** A step that is nowhere on the board, told as if it stood beside one. */
  const invents = (sentence: string) => {
    const found = unfounded(sentence, sent);
    if (found?.name === undefined) return false;
    for (const fact of found.facts) if ('of' in fact) about.push({ id: fact.of, side: fact.side });
    return true;
  };
  let left = false;
  const keep = (part: string) => { const sentences = part.split(/(?<=[.?!。])\s+/), kept = sentences.filter((sentence) => !lies(sentence) && !invents(sentence)); if (kept.length < sentences.length) left = true; return kept.length < sentences.length ? kept.join(' ') : part; };
  const lines = text.split('\n').map((line) => {
    // The name of a choice is found again by its number, so only the reason may go.
    const [, name, why] = /^(\d+\. .*?)(?: - (.*))?$/.exec(line) ?? [];
    if (name === undefined) return keep(line);
    const reason = why && keep(why);
    return reason ? name + ' - ' + reason : name;
  });
  return { text: left ? lines.filter((line) => line.trim()).join('\n') : text, left, wrong, about };
}

/**
 * An answer whose lines are real: first the relations it needs, told by the code, then the reasons of the model.
 * Where a wrong line was left out, or the step that was asked for is not named, the server tells the real one.
 */
export function truthful(text: string, sent: Outline, answer: boolean, facts: readonly Fact[] = []) {
  const { graph, subject, sides, title, short } = sent, { text: kept, left, wrong, about } = checked(text, sent);
  const near = (id: string, side: Side): Fact => ({ of: id, side, hops: 1 });
  const missing = answer && subject !== undefined && !facts.length ? sides.filter((side) => { const ids = graph.focus(subject)![side]; return ids.length ? !ids.some((id) => kept.includes(title(id)) || kept.includes(short(id))) : !/없/.test(kept); }) : [];
  const instead: Fact[] = facts.length || !left ? [] : subject !== undefined ? (sides.length ? sides : ['before', 'after'] as Side[]).map((side) => near(subject, side)) : about.slice(0, 2).map(({ id, side }) => near(id, side));
  const told = [...new Set([...facts, ...(left ? instead : missing.map((side) => near(subject!, side)))].map((fact) => tell(fact, sent)))].filter((line) => !kept.includes(line));
  if (!left && !told.length) return { text, wrong };
  const [head = '', ...more] = kept.split('\n'), listed = /^\d+\. /.test(head);
  const whole = ([told.join(' '), listed ? '\n' + head : head && (told.length ? ' ' : '') + head].join('') + more.map((line) => '\n' + line).join('')).trim() || dialogueText('보드의 연결과 맞지 않는 설명이라 뺐습니다. 어느 단계를 말하는지 이름으로 알려 주세요.');
  return { text: whole.length > CONTEXT_LIMITS.reply ? whole.slice(0, CONTEXT_LIMITS.reply - 1) + '…' : whole, wrong };
}

/**
 * Scope 3 only checks explicit endpoints. A point or the subject of the question cannot supply a missing endpoint.
 * What is told as an assumption may name a step that is not there. proofs are the relations that may stand for a wrong sentence alone.
 * told are the relations in real, and kept is what it still has of the sentence.
 */
export function contradictions(text: string, sent: Outline, assumed = false): { sentence: string; real: string; proofs: Fact[]; told: Fact[]; kept: string }[] {
  const { graph } = sent;
  return text.split(/(?<=[.?!。])\s+|\n/).flatMap((sentence) => {
    const named: string[][] = [];
    let marked = '', from = 0;
    const mark = (ids: readonly string[]) => '⟦' + (named.push([...ids]) - 1) + '⟧';
    const literal = /‘([^’]+)’|“([^”]+)”|'([^']+)'|"([^"]+)"/g;
    const plain = (part: string) => {
      let out = '', at = 0;
      for (const { name, ids } of graph.mentions(part)) {
        const start = part.indexOf(name, at);
        if (start < 0) continue;
        out += part.slice(at, start) + mark(ids);
        at = start + name.length;
      }
      return out + part.slice(at);
    };
    for (const quote of sentence.matchAll(literal)) {
      marked += plain(sentence.slice(from, quote.index)) + mark([...graph.lookup(quote.slice(1).find(Boolean)!)]);
      from = quote.index + quote[0].length;
    }
    marked += plain(sentence.slice(from));
    if (sentence.trimEnd().endsWith('?')) return [];
    const scan = (words: string) => [...words.matchAll(/⟦(\d+)⟧/g)].map(([, index]) => named[Number(index)] ?? []);
    const fixes = new Set<string>(), proofs: Fact[] = [];
    function check(anchor: string[], others: string[][], side: Side, path = false) {
      if (anchor.length > 1 || others.some((ids) => ids.length > 1)) return;
      const [id] = anchor;
      if (id === undefined) {
        if (others.some((ids) => ids.length)) fixes.add('보드에서 그 연결의 한쪽 단계를 찾지 못했습니다.');
        return;
      }
      const wrong = others.some(([other]) => {
        if (other === undefined) return true;
        const [a, b] = side === 'after' ? [id, other] : [other, id];
        return !graph.direct(a, b).length && !(path && a !== b && graph.path(a, b)?.length);
      });
      if (!wrong) return;
      const fact: Fact = { of: id, side, hops: 1 };
      proofs.push(fact);
      fixes.add(tell(fact, sent));
    }
    for (const found of marked.matchAll(CLAIM.beside)) {
      const after = marked.slice(found.index + found[0].length);
      // Only a finished assertion. The same phrase may set up an idea or a reason.
      if (['', '.', '。', '입니다', '입니다.', '입니다。'].includes(after.trim())) {
        check(named[Number(found[1])] ?? [], scan(found[5]), sideOf(found[3]), !(found[2] || found[4] || /다음|뒷|직전/.test(found[3])));
      }
    }
    for (const found of marked.matchAll(CLAIM.stands)) {
      if (found[2] === undefined) continue;
      const after = marked.slice(found.index + found[0].length).trim();
      if (['', '.', '。', '습니다.', '습니다。'].includes(after)) {
        check(named[Number(found[2])] ?? [], [named[Number(found[1])] ?? []], sideOf(found[4]),
          !(found[3] || found[5] || /다음|뒷|직전/.test(found[4])));
      }
    }
    for (const found of marked.matchAll(CLAIM.arrow)) {
      if (/^⟦\d+⟧\s*(?:(?:→|->)\s*⟦\d+⟧\s*)+[.。]?$/.test(marked.trim())) {
        check(named[Number(found[1])] ?? [], [named[Number(found[2])] ?? []], 'after');
      }
    }
    if (fixes.size) return [{ sentence, real: [...fixes].join(' '), proofs, told: proofs, kept: '' }];
    const found = assumed ? undefined : unfounded(sentence, sent);
    if (!found) return [];
    const { name, facts, rest } = found, real = [...name === undefined ? [] : ['‘' + name.slice(0, 40) + '’ 단계는 보드에 없습니다.'], ...facts.slice(0, 1).map((fact) => tell(fact, sent))].join(' ');
    const next = rest ? contradictions(rest, sent)[0] : undefined;
    return [{ sentence, real: real + (rest ? ' ' + (next?.real ?? rest) : ''), proofs: name === undefined ? facts : [],
      told: [...facts.slice(0, 1), ...next?.told ?? []], kept: next ? next.kept : rest ?? '' }];
  });
}
