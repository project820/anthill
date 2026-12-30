import { CommandError, applyOps, bindSubmarineInsert, bindSubmarineRef, buildSubmarineGraph, parseAgentCommand, planCommand, planEdit, shortText, shownTitles,
  type BrainTurn, type FlowDoc, type JsonSchema, type SubmarineContextEdit, type SubmarineContextOption, type SubmarineContextReply, type SubmarineContextTarget, type SubmarineGraph } from '@aflow/core';
import { HIDDEN, LIMITS, UNSENT, compact, shared, unique, type Outline, type Side } from './submarine-context.ts';
import { aside, denied, evidence, onward, ordinals, orphan, requests, spared, walks, type Evidence } from './submarine-evidence.ts';
import { requestLocale } from './language.ts';
import { dialogueText } from './submarine-language.ts';
import { describeSpokenEdit } from './submarine-spoken-edit.ts';
import { tell, truthful, type Fact } from './submarine-relations.ts';

/**
 * What the model understood, read against the board. The model says once what each word stands for and by what; which node
 * and which line that is comes from the board. Nothing here puts another place in for the one that was said. What does
 * not fit is asked again once, and then the person is asked.
 */
export class Mismatch extends CommandError { constructor(message: string, readonly question?: SubmarineContextReply) { super('invalid', message); } }
/** The words that were quoted do not prove what was taken for them. */
class Unfit extends Mismatch {}
/** Only the person can settle this. */
class Question extends Error { constructor(readonly reply: SubmarineContextReply) { super(reply.text); } }
/** A name that is not on the board. */
class Lost extends Question { constructor(readonly name: string, reply: SubmarineContextReply) { super(reply); } }

/** What a question about an edit asks for: which node is meant, where the new step goes, or its name. Empty when it is about the order as a whole. */
export interface Asking { part?: 'target' | 'place' | 'title' }

// ---------------- 답의 형식 ----------------
type Form = JsonSchema & { properties?: Record<string, Form>; items?: Form; anyOf?: Form[]; additionalProperties?: false };
const word: Form = { type: 'string' }, count: Form = { type: 'integer' };
const form = (properties: Record<string, Form>): Form => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const one = (...choices: string[]): Form => ({ type: 'string', enum: choices });
const MOST_REFS = 8, MOST_STEPS = 5;
const REFS = Array.from({ length: MOST_REFS }, (_, index) => 'r' + (index + 1)), MADE = Array.from({ length: MOST_STEPS - 1 }, (_, index) => '$' + (index + 1));

/** The board IDs are only in the references. Each kind of place is a form of its own: with two places in one form Luna wrote broken IDs. */
export function understandingForm({ names, lines }: Outline): Form {
  const ids = [...names.keys()], as = one(...REFS), known = one(...REFS), node = one(...REFS, ...MADE), side = one('before', 'after');
  const ref = (by: string, more: Record<string, Form> = {}) => form({ as, said: word, by: one(by), ...more });
  const add = (where: Form, more: Record<string, Form> = {}, kind = one('draft', 'note')) => form({ do: one('add'), said: word, kind, title: word, where, ...more });
  return form({
    act: one('answer', 'ask', 'edit', 'cannot'),
    refs: { type: 'array', items: { anyOf: [
      ...(ids.length ? [ref('board', { id: one(...ids), beside: { anyOf: [known, { type: 'null' }] } }), ref('talk', { id: one(...ids) })] : []),
      ref('missing'), ref('pointed', { nth: count }), ref('saved', { nth: count }), ref('list', { number: count }),
      ref('neighbor', { of: { anyOf: [known, { type: 'null' }] }, side, hops: count }), ref('end', { end: one('first', 'last') }),
      ...(lines.size ? [ref('line', { line: one(...lines.keys()) })] : []),
    ] } },
    steps: { type: 'array', items: { anyOf: [
      add(one('after', 'before', 'beside'), { of: node }), add(one('branch'), { of: node, cue: word }, one('draft')), add(one('line'), { of: known }, one('draft')),
      add(one('between'), { of: node, and: node }, one('draft')), add(one('free')),
      form({ do: one('rename'), said: word, of: node, title: word }), form({ do: one('connect'), said: word, from: node, to: node }),
    ] } },
    excluded: { type: 'array', items: word },
    facts: { type: 'array', items: { anyOf: [form({ of: known, side, hops: count }), form({ from: known, to: known })] } },
    options: { type: 'array', items: form({ name: word, why: word, of: { anyOf: [known, { type: 'null' }] } }) },
    text: word,
  });
}

type Ref = { as: string; said: string } & (
  | { by: 'board'; id: string; beside?: string } | { by: 'talk'; id: string } | { by: 'missing' } | { by: 'pointed' | 'saved'; nth: number } | { by: 'list'; number: number }
  | { by: 'neighbor'; /** Left out: of what the talk is about. */ of?: string; side: Side; hops: number } | { by: 'end'; end: 'first' | 'last' } | { by: 'line'; line: string });
type Where = 'after' | 'before' | 'beside' | 'branch' | 'line' | 'between' | 'free';
type Step = { said: string } & (
  | { do: 'add'; kind: 'draft' | 'note'; title: string; where: Where; of?: string; and?: string; /** The words that asked for a branch. */ cue?: string } | { do: 'rename'; of: string; title: string } | { do: 'connect'; from: string; to: string });
type Asked = { of: string; side: Side; hops: number } | { from: string; to: string };
interface Understanding { act: 'answer' | 'ask' | 'edit' | 'cannot'; refs: Ref[]; steps: Step[]; excluded: string[]; facts: Asked[]; options: { name: string; why: string; of?: string }[]; text: string }

const invalid = (message: string): never => { throw new Mismatch(message); };
/** Strict, because the form is only asked for. An ID or a field nobody knows refuses the whole answer. */
function read(raw: string, { names, lines }: Outline): Understanding {
  let value: unknown;
  try { value = JSON.parse(raw.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/, '$1')); } catch { return invalid('JSON 객체 하나가 아닙니다.'); }
  const object = (given: unknown, keys: readonly string[], name: string) => {
    if (!given || typeof given !== 'object' || Array.isArray(given)) return invalid(name + '은(는) 객체여야 합니다.');
    // null stands for a field that is left out.
    const entries = Object.entries(given).filter(([, item]) => item !== null), extra = entries.find(([key]) => !keys.includes(key));
    return extra ? invalid(name + '에 쓸 수 없는 항목입니다: ' + extra[0].slice(0, 40)) : Object.fromEntries(entries) as Record<string, unknown>;
  };
  const list = <T>(given: unknown, most: number, name: string, item: (value: unknown) => T): T[] => !Array.isArray(given) || given.length > most ? invalid(name + '은(는) ' + most + '개까지의 목록입니다.') : given.map(item);
  const text = (given: unknown, name: string, most = 400) => typeof given === 'string' && given.trim() && given.trim().length <= most ? given.trim() : invalid(name + ' 글이 없거나 너무 깁니다.');
  const pick = <T extends string>(given: unknown, choices: readonly T[], name: string): T => choices.includes(given as T) ? given as T : invalid(name + ' 값이 올바르지 않습니다: ' + String(given).slice(0, 40));
  const number = (given: unknown, most: number, name: string) => Number.isSafeInteger(given) && (given as number) > 0 && (given as number) <= most ? given as number : invalid(name + ' 값이 올바르지 않습니다.');
  const given = object(value, ['act', 'refs', 'steps', 'excluded', 'facts', 'options', 'text'], '답'), known: string[] = [];
  // One that is not declared is settled where it is used: there the board can offer what is really there.
  const ref = (item: unknown) => pick(item, REFS, '참조'), side = (item: unknown) => pick(item, ['before', 'after'] as const, 'side');
  const refs = list(given.refs ?? [], MOST_REFS, 'refs', (item): Ref => {
    const by = pick((item as Ref | null)?.by, ['board', 'talk', 'missing', 'pointed', 'saved', 'list', 'neighbor', 'end', 'line'] as const, 'by');
    const fields = object(item, ['as', 'said', 'by', ...{ board: ['id', 'beside'], talk: ['id'], missing: [], pointed: ['nth'], saved: ['nth'], list: ['number'], neighbor: ['of', 'side', 'hops'], end: ['end'], line: ['line'] }[by]], 'refs');
    const as = pick(fields.as, REFS.filter((name) => !known.includes(name)), 'as'), base = { as, said: text(fields.said, 'said') };
    const node = () => names.get(fields.id as string)?.id ?? invalid('board.nodes에 없는 id입니다.');
    const read = (): Ref => {
      switch (by) {
        case 'board': return { ...base, by, id: node(), ...(fields.beside !== undefined && { beside: ref(fields.beside) }) };
        case 'talk': return { ...base, by, id: node() };
        case 'missing': return { ...base, by };
        case 'pointed': case 'saved': return { ...base, by, nth: number(fields.nth ?? 1, 12, 'nth') };
        case 'list': return { ...base, by, number: number(fields.number, 12, 'number') };
        // "뒷 단계는?" names no node to start from. Luna then wrote the reference itself there.
        case 'neighbor': return { ...base, by, ...(fields.of !== undefined && fields.of !== as && { of: ref(fields.of) }), side: side(fields.side), hops: number(fields.hops ?? 1, 20, 'hops') };
        case 'end': return { ...base, by, end: pick(fields.end, ['first', 'last'] as const, 'end') };
        case 'line': return { ...base, by, line: lines.get(fields.line as string)?.id ?? invalid('board.lines에 없는 선 id입니다.') };
      }
    };
    const made = read();
    known.push(as);
    return made;
  });
  let at = 0;
  const steps = list(given.steps ?? [], MOST_STEPS, 'steps', (item): Step => {
    const making = steps_(item);
    at += 1;
    return making;
  });
  function steps_(item: unknown): Step {
    const node = (id: unknown) => pick(id, [...REFS, ...MADE.slice(0, at)], '참조. 앞 단계가 만든 것만 $1처럼 씁니다'), kind = pick((item as Step | null)?.do, ['add', 'rename', 'connect'] as const, 'do');
    const said = (fields: Record<string, unknown>) => text(fields.said, 'said', 1000), title = (fields: Record<string, unknown>) => text(fields.title, 'title', 160);
    if (kind === 'rename') { const fields = object(item, ['do', 'said', 'of', 'title'], 'rename'); return { do: kind, said: said(fields), of: node(fields.of), title: title(fields) }; }
    if (kind === 'connect') { const fields = object(item, ['do', 'said', 'from', 'to'], 'connect'); return { do: kind, said: said(fields), from: node(fields.from), to: node(fields.to) }; }
    const where = pick((item as { where?: unknown }).where, ['after', 'before', 'beside', 'branch', 'line', 'between', 'free'] as const, 'where');
    const fields = object(item, ['do', 'said', 'kind', 'title', 'where', ...(where === 'free' ? [] : where === 'between' ? ['of', 'and'] : where === 'branch' ? ['of', 'cue'] : ['of'])], 'add');
    return { do: kind, said: said(fields), kind: pick(fields.kind, ['draft', 'note'] as const, 'kind'), title: title(fields), where, ...(where !== 'free' && { of: node(fields.of) }), ...(where === 'between' && { and: node(fields.and) }), ...(typeof fields.cue === 'string' && fields.cue.trim() && { cue: fields.cue.trim() }) };
  }
  const act = pick(given.act, ['answer', 'ask', 'edit', 'cannot'] as const, 'act');
  if ((act === 'edit') !== steps.length > 0) return invalid('steps는 act가 edit일 때만, 그리고 그때는 반드시 채웁니다.');
  return {
    act, refs, steps, excluded: list(given.excluded ?? [], 12, 'excluded', (item) => text(item, 'excluded')),
    facts: list(given.facts ?? [], 4, 'facts', (item): Asked => {
      const fields = object(item, ['of', 'side', 'hops', 'from', 'to'], 'facts');
      return fields.of !== undefined ? { of: ref(fields.of), side: side(fields.side), hops: number(fields.hops ?? 1, 20, 'hops') } : { from: ref(fields.from), to: ref(fields.to) };
    }),
    options: list(given.options ?? [], 6, 'options', (item) => {
      const fields = object(item, ['name', 'why', 'of'], 'options'), line = (said: unknown) => typeof said === 'string' ? said.replace(/\s+/g, ' ').trim() : '';
      return { name: text(line(fields.name).replace(/^\d+[.)]\s*/, ''), 'options의 name'), why: line(fields.why).slice(0, 300), ...(fields.of !== undefined && { of: ref(fields.of) }) };
    }),
    text: act === 'edit' && !given.text ? '' : text(given.text, 'text', 1200),
  };
}

// ---------------- 말과 답의 대조 ----------------
/** Talk about what would be, or about what was done. Words that ask for the edit, like "넣어 줄래?", are not among these. */
const ONLY_TALK = [/면\s*(?:어떨|어때|어떻|어떤|무슨|뭐|뭘|괜찮|좋을까)\S*(?:\s+\S+)?$/, /^(?:근데\s+|그런데\s+)?왜\s.*(?:했|한|됐|된)(?:\s*거)?\S*$/];
/** The words that asked for the edit. They have to be in what was just said, and more than a question or a "what if". */
function asked(part: string, now: string) {
  const plain = (text: string) => compact(text).replace(/[.?!。？！]/g, ''), sentences = now.split(/[.?!。？！\n]+/).map((text) => text.trim()).filter(Boolean), said = plain(part), from = plain(now).indexOf(said);
  if (!said || from < 0) return false;
  let at = 0;
  return sentences.some((text) => {
    const start = at;
    at += plain(text).length;
    return start < from + said.length && at > from && !ONLY_TALK.some((form) => form.test(text));
  });
}

/**
 * The few words for a side. They never choose a place. They only tell that an answer with another side was misread,
 * and new ways of saying it do not belong here: those are for the model.
 */
const SIDES: Record<'after' | 'before' | 'between', RegExp> = {
  after: /(?:다음|뒤|이후)(?!\s*(?:주|달|번|날|해)(?:\s|에|$))/, before: /앞(?!으로|서)|이전|직전|(?<=\s)전에/, between: /사이(?=에|로|를|\s|$)|중간에/,
};
const APART = '(?:(?:별도|별개|새로운|새|다른|옆)\\s*(?:의\\s*)?(?:갈래|가지|분기|경로|길)|별도|따로|갈래|갈라|분기|병렬|별개|동시|나란히|가지)';
const NO_BRANCH = new RegExp('(?:' + APART + '\\S{0,3}\\s*){1,3}(?:(?:새로|하나|또|더|떼어|나눠|나누어|빼)\\s*){0,3}(?:\\S{1,6}지[는도]?\\s*)?(?:말고|말아|마세요|마라|않|없이|아니)', 'g');
const BRANCH = /(?:별도|별개|새|새로운|다른|옆)\s*(?:의\s*)?(?:갈래|가지|분기|경로|길)|(?<!(?:한|두|세|네|여러|몇)\s*)갈래(?:로(?!\s*(?:정리|통일|합))|를\s*(?:하나\s*)?(?:내|만들|나누|추가))|갈라(?:서|지게|져서)|별도(?:로|의)|따로|별개로|병렬로?|분기(?:로|해|시)|가지를\s*(?:내|치)|나란히|동시에\s*(?:하|진행|처리)/g;
/** Whether these words ask for a branch or refuse one. unsaid: they do not speak of it in words known here, so the answer stands. */
function branching(text: string): 'yes' | 'no' | 'unclear' | 'unsaid' {
  const rest = text.replace(NO_BRANCH, ' ').replace(/한\s*(?:갈래|가지)(?:로)?/g, ' '), found = [...rest.matchAll(BRANCH)];
  const plain = found.some((word) => {
    for (const next of rest.slice(word.index + word[0].length).split(/\s+/).slice(0, 6)) {
      if (/^(?:말고|말아|마세요|마라|않|없이)/.test(next)) return false;
      if (/(?:고|줘|요|자|서)[.,!]*$/.test(next)) return true;
    }
    return true;
  });
  return plain ? 'yes' : found.length || /갈래|분기|동시에/.test(rest) ? 'unclear' : rest !== text ? 'no' : 'unsaid';
}
/** Words that stand where a name is missing, or for one that was said before. */
const NAMELESS = /^(?:(?:새로운|새|관련된|관련|필요한|적당한|비슷한|다른|다음|이런|그런|빠진|중간|몇|여러|한|두|세)\s*)*(?:노드|단계|항목|생각|메모|무언가|뭔가|하나|거|것)들?(?:\s+(?:하나|몇\s*개|여러\s*개|두\s*개|세\s*개|더))*$|^(?:아까|방금)\s|번째$/;
const GENERIC = /\s*(?:단계|노드|항목|메모)들?$/;

/** A step that is joined to a new one without a verb of its own: "제작이랑 포장". */
const JOINED = [/■+\s*(?:이랑|랑|하고|와|과|및|그리고|,)\s*([^\s■□,]+)/g, /([^\s■□,]+?)(?:이랑|랑|와|과)\s*■/g];
/** "예약 확인하고 나서", "예약 확인 끝나면": what comes then comes after. */
const THEN = /□\s*[^\s■□]{0,6}(?:고|면|(?<!에)서|자마자)(?=\s|$)/;
const EACH = /각각|각자|따로따로/;

/** How much two names sound alike, by the letters inside the syllables: "포창" is one letter away from "포장". */
function alikeness(said: string, title: string) {
  const [a, b] = [said, title].map((text) => [...compact(text).normalize('NFD')]);
  if (Math.min(a.length, b.length) < 4 || Math.abs(a.length - b.length) > Math.max(a.length, b.length) / 4) return 0;
  let row = b.map((_, index) => index + 1);
  for (const [i, letter] of a.entries()) {
    let corner = i, left = i + 1;
    row = row.map((up, j) => { const best = Math.min(up + 1, left + 1, corner + (letter === b[j] ? 0 : 1)); corner = up; return left = best; });
  }
  return 1 - row.at(-1)! / Math.max(a.length, b.length);
}

const located = (text: string, part: string) => {
  const spots = [...text].flatMap((letter, index) => /\s/.test(letter) ? [] : [index]), letters = [...text], from = spots.map((index) => letters[index]).join('').indexOf(part.replace(/\s+/g, ''));
  const size = [...part.replace(/\s+/g, '')].length;
  return from < 0 || !size ? undefined : letters.slice(spots[from], spots[from + size - 1] + 1).join('');
};

// ---------------- 대상과 자리 ----------------
const holds = (name: string, token: string) => { for (let size = token.length; size >= Math.max(2, token.length - 2); size--) if (name.includes(token.slice(0, size))) return true; return false; };
/** Whether every word is found in the name. Particles are at most two or three letters, so a word may be longer than what it shares with it. */
const within = (words: string, name: string) => { const tokens = words.split(/\s+/).map(compact).filter(Boolean); return tokens.length > 0 && tokens.every((token) => holds(compact(name), token)); };
/** The same text with these words covered, letter for letter, so that a place in it stays a place in the text. */
const covered = (text: string, words: readonly string[], sign: '■' | '□') => [...words].sort((a, b) => b.length - a.length).reduce((rest, word) => { const found = located(rest, word); return found ? rest.replaceAll(found, sign.repeat(found.length)) : rest; }, text);
const titlesOf = (steps: readonly Step[]) => steps.flatMap((step) => 'title' in step ? [step.title] : []);
type Choice = { title: string; target?: SubmarineContextTarget };
const node = (id: string): SubmarineContextTarget => ({ kind: 'node', id });
type Edit = SubmarineContextEdit;

/** Reads the answer, settles it on the whole board and works the edits out. Nothing is saved by it. */
export function settle(raw: string, sent: Outline, { doc, turns, rev, text: request, asking = {} }: { doc: FlowDoc; turns: readonly BrainTurn[]; rev: number; text: string; asking?: Asking }): SubmarineContextReply {
  const { graph, title, short, lineName, branchName, placeName, names } = sent, given = read(raw, sent), byAs = new Map(given.refs.map((ref) => [ref.as, ref]));
  const real = (id: string) => !id.startsWith('$');
  const question = (said: string, choices: Choice[] = [], focus: string[] = []): SubmarineContextReply => {
    const clear = new Set(choices.map((choice) => choice.title)).size === choices.length, shown = clear ? choices : [];
    return { kind: 'clarify', text: [dialogueText(said) + (clear ? '' : ' ' + dialogueText('이름으로 구별되지 않으니 보드에서 짚어 주세요.')), ...shown.map((choice, index) => (index + 1) + '. ' + choice.title)].join('\n'),
      focus: unique([...focus, ...choices.flatMap(({ target }) => target?.kind === 'node' ? target.id : [])].filter(real)).slice(0, 12),
      ...(shown.length && { options: shown.map((choice, index): SubmarineContextOption => ({ number: index + 1, title: choice.title, ...(choice.target && real(choice.target.id) && { target: choice.target }) })) }) };
  };
  const ask = (said: string, choices?: Choice[], focus?: string[]): never => { throw new Question(question(said, choices, focus)); };
  const mismatch = (reason: string, said: string, choices?: Choice[], focus?: string[]): never => { throw new Mismatch(reason, question(said, choices, focus)); };
  const nodeChoices = (ids: readonly string[]): Choice[] => {
    const same = new Set(ids.map((id) => compact(title(id)))).size < ids.length;
    return ids.length > 5 ? [] : ids.map((id) => ({ title: same ? placeName(id) : short(id), target: node(id) }));
  };
  const which = (ids: readonly string[]): never => {
    const same = ids.length > 1 && ids.every((id) => compact(title(id)) === compact(title(ids[0])));
    return ask(same ? dialogueText('이름이 ‘{0}’인 노드가 {1}개입니다.', short(ids[0]), ids.length) + ' ' +
      dialogueText(ids.length > 5 ? '보드에서 하나를 짚어 주세요.' : '어느 것입니까?') : '어느 노드를 말합니까?', nodeChoices(ids), [...ids]);
  };
  const lost = (name: string, guess: string[] = []): never => { throw new Lost(name, question(dialogueText('보드에서 ‘{0}’ 노드를 찾지 못했습니다.', name) + ' ' + dialogueText(guess.length ? '혹시 이 노드입니까?' : '어느 노드인지 다시 말해 주세요.'), nodeChoices(guess))); };
  /** What the conversation route shows as said before these words, when no later turn of the user is there. Otherwise nothing. */
  const opening = (): string => {
    try {
      const shown: { opening?: { text?: unknown; cut?: boolean }; before?: { to?: unknown }[]; hidden?: number } = JSON.parse(sent.context);
      const { text } = shown.opening ?? {};
      return shown.hidden === 0 && !shown.opening?.cut && !shown.before?.some(({ to }) => !to) && typeof text === 'string' ? text : '';
    } catch { return ''; }
  };
  /**
   * The lines of the one place that the user's own words name by both its steps. Words that name no step go back to what was said
   * just before. A step that was refused does not count, and a line that only the model chose is not one of them.
   */
  const placed = () => {
    const titles = titlesOf(given.steps), heard = (text: string) => {
      const shown = covered(text, titles, '■');
      return graph.mentions(shown).map(({ name, ids }) => ({ ids: spared(shown, name) ? [] : ids }));
    };
    let named = heard(sent.now);
    if (!named.length) named = heard(sent.asking.at(-1) ?? opening());
    const found = [...graph.edges.values()].filter(({ source, target }) =>
      named.some((from, at) => from.ids.includes(source) && named.some((to, other) => other !== at && to.ids.includes(target))));
    return found.length <= 5 && new Set(found.map(({ source, target }) => JSON.stringify([source, target]))).size === 1 ? found : [];
  };

  // ---- What each word stands for ----
  const notes: string[] = [], pool = compact([sent.now, ...sent.open].join('\n')), guessed: { said: string; id: string }[] = [], bound = new Map<string, SubmarineContextTarget | { kind: 'idea'; title: string }>();
  const said = (ref: Ref) => {
    if (pool.includes(compact(ref.said))) return;
    const reason = 'refs의 said ‘' + ref.said.slice(0, 40) + '’은(는) 사용자가 한 말에 없습니다. 말에 있는 글자를 그대로 옮기세요.';
    return ref.by === 'board' || ref.by === 'line' ? invalid(reason) : mismatch(reason, '어느 노드를 말합니까?');
  };
  /**
   * A node that a reading rests on, though nobody called it: its name and its ID are those of one node of the board. That proves a fact
   * and no wish, so it never holds for an edit, and what the person did say is still held against the words.
   */
  const uttered = compact([sent.now, ...sent.own].join('\n'));
  const grounded = (ref: Ref): boolean => given.act !== 'edit' && ref.by === 'board' && !uttered.includes(compact(ref.said)) && [title(ref.id), shared(title(ref.id), LIMITS.title)].some((name) => compact(name) === compact(ref.said));
  /** The nodes that these words name: the whole name, a part of it, or one that sounds like it. */
  const named = (words: string): { ids: string[]; how: 'whole' | 'part' | 'sound' | 'none' } => {
    const plain = words.replace(GENERIC, '').trim(), whole = graph.lookup(plain);
    if (whole.length) return { ids: [...whole], how: 'whole' };
    const all = [...graph.nodes.keys()], part = all.filter((id) => within(plain, title(id)));
    if (part.length) return { ids: part, how: 'part' };
    const sound = all.filter((id) => [0, 1, 2].some((cut) => alikeness(plain.slice(0, plain.length - cut), title(id)) >= 0.75));
    return { ids: sound, how: sound.length ? 'sound' : 'none' };
  };
  const refNode = (as: string): string => {
    const target = resolve(as);
    if (target.kind === 'node') return target.id;
    if (target.kind === 'idea') return ask(dialogueText('‘{0}’은(는) 아직 보드에 없는 제안입니다. 보드에 있는 어느 단계를 기준으로 할까요?', target.title));
    return invalid('선은 노드 자리에 쓸 수 없습니다.');
  };
  const taken = (binding: ReturnType<typeof bindSubmarineRef>): string => binding.kind === 'resolved' ? binding.value.id : ask(binding.reason, binding.options.length > 5 ? [] : nodeChoices(binding.options.map(({ id }) => id)));
  const scope = { near: [] as string[], pointed: sent.fresh }, editing = given.act === 'edit';
  /** What is meant where nothing was named: in an edit the one that was just pointed at or talked about, in an answer what the question is about. */
  const basis = (): string | undefined => editing ? sent.fresh.at(-1) ?? (sent.spoken.length === 1 ? sent.spoken[0] : sent.last_pointed) : sent.subject;
  /** Names that were used for the node the talk is about, without saying so. */
  const assumed = new Set<string>();
  const start = (ref: Ref & { by: 'neighbor' }): string => {
    if (ref.of !== undefined && byAs.has(ref.of)) return refNode(ref.of);
    if (ref.of !== undefined) assumed.add(ref.of);
    return basis() ?? ask(dialogueText(ref.side === 'after' ? '어느 단계의 다음을 말합니까?' : '어느 단계의 앞을 말합니까?'));
  };
  const undeclared = (as: string): never => mismatch('refs에 없는 ' + as + '을(를) 썼습니다. 지금 refs에는 ' + (given.refs.map((ref) => ref.as + '(‘' + ref.said.slice(0, 30) + '’)').join(', ') || '아무것도') + '만 있습니다. ' + as + '이(가) 뜻하는 말을 사용자의 말에서 찾아 refs에 먼저 적으세요. @n번호와 r번호는 다릅니다.', '어느 노드를 말합니까?');
  function resolve(as: string): SubmarineContextTarget | { kind: 'idea'; title: string } {
    const before = bound.get(as);
    if (before) return before;
    const ref = byAs.get(as), about = ref ? undefined : assumed.has(as) ? basis() : undeclared(as), target = ref ? find(ref) : node(about!);
    bound.set(as, target);
    return target;
  }
  /** The one step beside it, if there is one. */
  const beside = (id: string | undefined, side: Side, hops: number) => { const found = id === undefined ? undefined : bindSubmarineRef(graph, { kind: 'neighbor', of: { kind: 'id', id }, direction: side, distance: hops }); return found?.kind === 'resolved' ? found.value.id : undefined; };
  const sideOf = (heard: Evidence): Side | undefined => heard.before === heard.after ? undefined : heard.before ? 'before' : 'after';
  const unfit = (ref: Ref, reason: string, ids: readonly string[] = []): never => {
    const name = evidence(ref.said).content.replace(GENERIC, '').trim();
    throw new Unfit('refs의 said ‘' + ref.said.slice(0, 40) + '’은(는) ' + ref.by + '의 근거가 아닙니다. ' + reason, question(name && !ids.length ? '보드에서 ‘' + name.slice(0, 60) + '’ 노드를 찾지 못했습니다. 어느 노드인지 다시 말해 주세요.' : '어느 노드를 말합니까?', nodeChoices(ids)));
  };
  const POINTS = { talk: '“그거”, “아까 말한 것”처럼 대화를 가리킨 말에만 씁니다.', pointed: '“여기”, “이거”처럼 짚은 말에만 씁니다.', saved: '“방금 넣은 것”처럼 저장한 일을 가리킨 말에만 씁니다.', end: '“맨 앞”, “첫 단계”, “맨 뒤”, “마지막 단계”에만 쓰고 end를 그 말과 맞춥니다.' };
  /**
   * The quote has to be a word of that kind. One that names something is a name, whatever the model took it for: the talk, a finger
   * or a saved edit never stand in for a name that is not on the board.
   */
  function proved(ref: Ref & { by: keyof typeof POINTS }, id: string): string {
    const heard = evidence(ref.said), { near, far, just, made, changed, told, shown, most, first, last, numbers } = heard, pointer = near || far || just || told;
    if (heard.content) {
      const { ids, how } = named(heard.content);
      if (!ids.includes(id)) return unfit(ref, '이름을 부른 말입니다. 보드에 있으면 board, 없으면 missing으로 적으세요.', ids);
      if (editing && ids.length > 1 && !pointer && !sent.fresh.includes(id)) return which(ids);
      if (how === 'sound') guessed.push({ said: heard.content.replace(GENERIC, '').trim(), id });
      return id;
    }
    // "다음에" and "뒷 단계" name nobody. The first stands on what the talk is about, the second is the step beside it.
    const side = sideOf(heard);
    if (side && ref.by !== 'end' && (heard.step || !(pointer || made || changed || shown || most || first || last || numbers.length))) {
      const on = basis();
      if (id === (heard.step ? beside(on, side, heard.hops) : on) || (!editing && id === on)) return id;
      return unfit(ref, heard.step ? '앞이나 뒤의 단계는 neighbor로 적으세요.' : '무엇의 앞이나 뒤인지 말하지 않았습니다.');
    }
    const other = most || first || last || numbers.length > 0, fits = {
      talk: !(made || changed || shown || other) && (heard.earlier || ((told || just || far) && sent.lately.has(id)) || (near && (id === sent.last_pointed || (!sent.pointed.length && sent.lately.has(id))))),
      pointed: !(made || changed || told || other) && (near || shown || far),
      saved: !(told || shown || most) && (made || changed || just),
      end: ref.by === 'end' && !(made || changed || told || shown || numbers.length) && !(first && last) && ref.end === (first || (most && heard.before && !last) ? 'first' : last || (most && heard.after) ? 'last' : undefined),
    }[ref.by];
    return fits ? id : unfit(ref, POINTS[ref.by]);
  }
  function find(ref: Ref): SubmarineContextTarget | { kind: 'idea'; title: string } {
    if (ref.by === 'board' && grounded(ref)) return node(ref.id);
    said(ref);
    switch (ref.by) {
      case 'board': {
        const { ids, how } = named(ref.said);
        if (!ids.length) return lost(ref.said.replace(GENERIC, '').trim(), [ref.id]);
        // The neighbour that was named with it, or the other end of the same place, tells twins apart.
        const beside = unique([...(ref.beside ? [refNode(ref.beside)] : []), ...scope.near]), touching = ids.filter((id) => [...graph.focus(id)!.before, ...graph.focus(id)!.after].some((other) => beside.includes(other)));
        const left = how === 'whole' ? undefined : ids.length === 1 ? ids[0] : touching.length === 1 ? touching[0] : undefined;
        const id = how === 'whole' ? (() => { const found = bindSubmarineRef(graph, { kind: 'name', name: ref.said.replace(GENERIC, '').trim() }, { near: beside, pointed: scope.pointed }); return found.kind === 'resolved' ? found.value.id : which(ids); })() : left ?? which(ids);
        if (id !== ref.id) return mismatch('refs의 said ‘' + ref.said.slice(0, 40) + '’과 id가 서로 다른 노드입니다.', '어느 노드를 말합니까?', nodeChoices(unique([id, ref.id])));
        // "입금 확인" of which only "확인" was quoted is told as it was said.
        const front = editing && how === 'part' ? sent.now.slice(0, Math.max(0, sent.now.indexOf(ref.said))).split(/\s+/).filter(Boolean).at(-1) ?? '' : '', full = front + ' ' + ref.said.replace(GENERIC, '').trim();
        const cut = !!evidence(front).content && !/(?:은|는|이|가|을|를|의|에|서|로|와|과|랑|도|고|면|까|데|한|할|된|난|친|[,.?!])$/.test(front) && !named(full).ids.includes(id);
        if (how === 'sound' || cut) guessed.push({ said: cut ? full : ref.said.replace(GENERIC, '').trim(), id });
        return node(id);
      }
      case 'missing': {
        const { ids } = named(ref.said);
        if (!evidence(ref.said).content) return mismatch('‘' + ref.said.slice(0, 40) + '’은(는) 이름이 아니라 가리키는 말입니다. pointed, talk, saved, list, neighbor, end 가운데 맞는 것으로 적으세요.', '어느 노드를 말합니까?');
        return ids.length ? mismatch('‘' + ref.said.slice(0, 40) + '’은(는) 보드에 있는 이름과 맞습니다. by를 board로 하고 id를 적으세요.', '어느 노드를 말합니까?', nodeChoices(ids), ids) : lost(ref.said.replace(GENERIC, '').trim());
      }
      case 'talk': return sent.talked.has(ref.id) ? node(proved(ref, ref.id)) : mismatch('talk의 id는 앞선 대화에서 다룬 노드가 아닙니다.', '어느 노드를 말합니까?', nodeChoices([...sent.talked].slice(0, 5)));
      case 'pointed': {
        // "이 둘" is the last two. The one before the last alone was not pointed at with "여기".
        const both = given.refs.flatMap((other) => other.by === 'pointed' ? other.nth : []);
        if (editing && both.some((nth) => nth > 1 && !both.includes(nth - 1))) return unfit(ref, '가장 최근에 짚은 것이 1입니다.');
        return node(proved(ref, taken(bindSubmarineRef(graph, { kind: 'pointed', index: ref.nth }, { pointed: [...sent.pointed].reverse() }))));
      }
      case 'saved': {
        const heard = evidence(ref.said), only = heard.changed && !heard.made, from = only ? sent.changed : sent.saved;
        if (heard.content) return node(proved(ref, from.at(-1) ?? ''));
        if (sent.waits) return ask('확정을 기다리는 제안은 아직 보드에 없습니다. 먼저 확정하거나, 보드에 있는 단계를 이름으로 말해 주세요.');
        if (!from.length) return ask(only ? '방금 바꾼 단계를 찾지 못했습니다. 어느 단계를 말합니까?' : '방금 넣은 단계를 찾지 못했습니다. 어느 단계를 말합니까?');
        // "두 번째" counts in the order they were made, "그 앞에 넣은 것" from the newest.
        if (ref.nth > 1 && !heard.before && !heard.numbers.length) return unfit(ref, '마지막에 저장한 것이 1입니다.');
        const id = heard.numbers.length ? from[heard.numbers.at(-1)! - 1] : heard.first ? from[0] : from.at(-ref.nth);
        return id === undefined ? ask(dialogueText('방금 저장한 것은 {0}개입니다. 어느 단계를 말합니까?', from.length), nodeChoices(from)) : node(proved(ref, id));
      }
      case 'list': {
        const { listed } = sent, item = listed.find(({ number }) => number === ref.number), { numbers, first, last, content } = evidence(ref.said);
        if (!listed.length) return ask('지금 고를 번호 목록이 없습니다. 무엇을 말하는지 이름으로 알려 주세요.');
        if (!item) return ask(dialogueText('{0}번 항목이 없습니다. 몇 번입니까?', ref.number));
        const picked = numbers.length ? numbers.includes(ref.number) : first ? item === listed[0] : last ? item === listed.at(-1) : within(content.replace(GENERIC, ''), item.title);
        if (!picked) throw new Unfit('list의 number ' + ref.number + '이(가) 말한 번호나 항목 이름 ‘' + ref.said.slice(0, 40) + '’와 다릅니다.', question('몇 번을 말합니까?', listed.length > 5 ? [] : listed.map(({ title: name, target }) => ({ title: name, ...(target && { target }) }))));
        if (!item.target) return { kind: 'idea', title: item.title };
        return (item.target.kind === 'node' ? graph.nodes : graph.edges).has(item.target.id) ? item.target : ask(dialogueText('‘{0}’은(는) 이제 보드에 없습니다. 자리를 다시 말해 주세요.', shortText(item.title, 60)));
      }
      case 'neighbor': {
        const from = ref.of === undefined ? undefined : byAs.get(ref.of), rest = evidence(from ? ref.said.replace(from.said, ' ') : ref.said), heard = sideOf(rest) || !from ? rest : evidence(ref.said), side = sideOf(heard);
        if (heard.content && (!from || !named(heard.content.replace(/\s*\S*(?:앞|뒤|뒷|다음|이전)[\s\S]*$/, '')).ids.includes(refNode(from.as)))) return unfit(ref, '이름을 부른 기준은 따로 ref로 적고 of에 넣으세요.');
        if (side ? side !== ref.side || heard.hops !== ref.hops : editing) return mismatch('neighbor의 side와 hops가 ‘' + ref.said.slice(0, 40) + '’와 다릅니다. 말한 방향과 칸수를 그대로 적으세요.', '어느 단계를 말합니까?', nodeChoices([start(ref)]));
        return node(taken(bindSubmarineRef(graph, { kind: 'neighbor', of: { kind: 'id', id: start(ref) }, direction: ref.side, distance: ref.hops })));
      }
      case 'end': {
        const ids = ref.end === 'first' ? graph.starts : graph.ends, alone = ids.length ? ids : graph.isolated;
        proved(ref, alone[0] ?? '');
        return alone.length === 1 ? node(alone[0]) : alone.length ? which(alone) : ask('이 보드에는 ' + (ref.end === 'first' ? '첫' : '마지막') + ' 단계가 분명하지 않습니다. 어느 단계입니까?');
      }
      case 'line': {
        const edge = graph.edges.get(ref.line)!, words = (item: typeof edge) => [item.label, graph.edgeCondition(item.id)].filter((name): name is string => !!name).map(compact);
        const heard = compact(ref.said), told = (item: typeof edge) => words(item).some((name) => heard.includes(name) || pool.includes(name));
        // A line is only taken by its own name or condition. Its ends are said as a place.
        if (!told(edge)) {
          const at = placed();
          return mismatch('선은 이름이나 조건을 말한 때만 line으로 가리킵니다. 두 노드나 “다음”으로 말했으면 between, after, before를 쓰세요.', at.length ? '어느 선에 넣을까요?' : '어느 자리에 넣을까요? 앞뒤 단계 이름으로 말해 주세요.', at.map((item) => ({ title: lineName(item), target: { kind: 'edge', id: item.id } })), at.length ? [at[0].source, at[0].target] : []);
        }
        const others = [...graph.edges.values()].filter((item) => item.id !== edge.id && told(item) && (item.source === edge.source || words(item).join() === words(edge).join()));
        const ends = (item: typeof edge) => [item.source, item.target].filter((id) => sent.mentioned.includes(id)).length, rivals = others.filter((item) => ends(item) >= ends(edge));
        return rivals.length ? ask('같은 이름의 선이 여럿입니다. 어느 선입니까?', [edge, ...rivals].slice(0, 5).map((item) => ({ title: lineName(item), target: { kind: 'edge', id: item.id } }))) : { kind: 'edge', id: edge.id };
      }
    }
  }

  const aliased = (said: string) => {
    const shown = said.replace(/@n\d+/g, (alias) => '‘' + (names.get(alias)?.title ?? invalid('text에 board.nodes에 없는 id가 있습니다.')) + '’');
    if (shown.includes(UNSENT)) return invalid('○○은 싣지 않은 노드의 이름입니다. 답에 쓰지 마세요.');
    return /@e\d+|(?<![\w$])(?:r[1-8]|\$[1-4])(?!\w)/.test(shown) ? invalid('text에 선 id나 r1, $1 같은 표시를 쓰지 마세요.') : shown;
  };
  // Checked before anything is looked up: what a reference leans on has to end somewhere.
  const leans = ({ as }: Ref, over: readonly string[] = []): readonly string[] | undefined => {
    if (over.includes(as)) return over.slice(over.indexOf(as));
    const ref = byAs.get(as)!, on = byAs.get((ref.by === 'board' ? ref.beside : ref.by === 'neighbor' ? ref.of : undefined) ?? '');
    return on && leans(on, [...over, as]);
  };
  const round = given.refs.map((ref) => leans(ref)).find((found) => found);
  if (round) mismatch('refs의 ' + round.join(', ') + '이(가) beside나 of로 서로를 기준으로 삼아 정할 수 없습니다. 한쪽만 다른 쪽을 가리키게 하고, 필요 없으면 null로 적으세요.', '말한 노드들을 서로 구별하지 못했습니다. 어느 노드를 기준으로 할까요?', nodeChoices(unique(round.flatMap((as) => byAs.get(as)!.by === 'board' ? named(byAs.get(as)!.said).ids : []))));

  try {
    if (editing) return edit();
    // ---- An answer or a question ----
    const nodes: string[] = [], facts: Fact[] = [], grounds: string[] = [];
    for (const ref of given.refs) {
      const { as, by } = ref;
      if (by === 'missing' && given.act !== 'answer') continue;
      let target: ReturnType<typeof resolve>;
      // Words that prove nothing are no part of an answer. They would only be remembered as what was talked about.
      try { target = resolve(as); } catch (error) { if (error instanceof Unfit && by !== 'neighbor') continue; throw error; }
      if (target.kind === 'node') (grounded(ref) ? grounds : nodes).push(target.id);
      else if (target.kind === 'edge') { const { source, target: to } = graph.edges.get(target.id)!; nodes.push(source, to); }
    }
    if (given.act === 'answer') strayed(given.text);
    for (const fact of given.facts) facts.push('of' in fact ? { of: refNode(fact.of), side: fact.side, hops: fact.hops } : { from: refNode(fact.from), to: refNode(fact.to) });
    const choices = given.options.map(({ name, why, of }): Choice & { why: string } => { const target = of === undefined ? undefined : resolve(of); return { title: name, why, ...(target && target.kind !== 'idea' && { target }) }; });
    // A second list with other numbers would make them mean two things.
    const plain = aliased(given.text), alone = choices.length ? plain.replace(/(?:^|\s)1[.)]\s[\s\S]*?\s2[.)]\s[\s\S]*$/, '').trim() : plain;
    const whole = [alone, ...choices.map(({ title: name, why }, index) => (index + 1) + '. ' + aliased(name) + (why && ' - ' + aliased(why)))].filter(Boolean).join('\n');
    // The step that was asked for is told with where it stands, unless the answer names it.
    const wanted = given.refs.flatMap((ref): Fact[] => ref.by === 'neighbor' && !facts.length && !whole.includes(title(refNode(ref.as))) ? [{ of: start(ref), side: ref.side, hops: ref.hops }] : []), [first] = given.refs;
    const subject = first?.by === 'neighbor' ? start(first) : nodes[0] ?? (sent.overall && grounds.length > 1 ? undefined : sent.subject);
    const { text } = truthful(whole, { ...sent, subject }, given.act === 'answer', [...facts, ...wanted]);
    const about = graph.mentions(text).flatMap(({ ids }) => ids.length === 1 ? ids : ids.filter((id) => nodes.includes(id) || grounds.includes(id)));
    return { kind: given.act === 'answer' ? 'answer' : given.act === 'ask' ? 'clarify' : 'unsupported', text, focus: unique([...nodes, ...facts.flatMap((fact) => 'of' in fact ? [fact.of] : [fact.from, fact.to]), ...grounds, ...about]).slice(0, 12),
      ...(choices.length && given.act !== 'cannot' && { options: choices.map(({ title: name, target }, index) => ({ number: index + 1, title: aliased(name), ...(target && { target }) })) }) };
  } catch (error) {
    if (error instanceof Question) return error.reply;
    throw error;
  }

  /** "뒷 단계는 왜 필요해?" is answered with the step beside it. An answer about the one after that is about something else. */
  function strayed(text: string) {
    if (!sent.asks.length) return;
    const right = new Set(sent.asks.flatMap(({ of, steps }) => [of, ...steps])), said = aliased(text);
    const [first] = said.split(/(?<=[.?!。])\s+|\n/).filter((sentence) => graph.mentions(sentence).length);
    let from = 0;
    for (const { name, ids } of first ? graph.mentions(first) : []) {
      const at = first.indexOf(name, from);
      if (at < 0) continue;
      from = at + name.length;
      if (!/^[’'”"]?\s*(?:단계|노드)?(?:은|는|이|가)(?=\s|$)/.test(first.slice(from))) continue;
      if (ids.some((id) => right.has(id))) return;
      const real = sent.asks.map(({ of, side }) => tell({ of, side, hops: 1 }, sent)).join(' ');
      invalid('묻지 않은 ‘' + name.slice(0, 40) + '’을(를) 설명했습니다. ' + real + ' 그 단계를 설명하세요.');
    }
  }

  // ---- Edits, each on the board that the ones before it lead to ----
  function edit(): SubmarineContextReply {
    const { steps } = given, single = steps.length === 1;
    for (const { said } of steps) if (!asked(said, sent.now)) invalid('now에서 사용자가 이 편집을 시키지 않았습니다. said가 now의 글자와 다르거나, 질문과 가정에서 나온 제안입니다. 시킨 일이 아니면 answer나 ask로 답하세요.');
    asking.part = 'title';
    for (const step of steps) if ('title' in step) {
      if (step.title.includes(HIDDEN) || step.title.includes(UNSENT) || /@[ne]\d|\$\d/.test(step.title)) invalid('title에 쓸 수 없는 글이 있습니다.');
      if (NAMELESS.test(step.title)) mismatch('title이 새 이름이 아닙니다. 이름을 알 수 없으면 ask로 이름을 물으세요.', '이름을 무엇으로 할까요?');
    }
    let now = doc, here: SubmarineGraph = graph;
    notes.length = 0;
    const edits: Edit[] = [];
    for (const [index, step] of steps.entries()) {
      asking.part = 'place';
      const mine = '$' + (index + 1), made = place(step, single ? sent.now : wordsOf(step), here);
      try {
        const { ops } = planEdit(now, made, { node: mine, edge: mine }, turns);
        now = applyOps(now, ops);
      } catch (error) {
        if (!(error instanceof CommandError)) throw error;
        mismatch((single ? '' : index + 1 + '번째 step: ') + error.message, (single ? '' : index + 1 + '번째 일을 할 수 없어 모두 멈췄습니다. ') + error.message);
      }
      edits.push(made);
      const titles = shownTitles(now, turns);
      here = buildSubmarineGraph({ nodes: now.nodes.map(({ displayTitle: _, ...item }) => ({ ...item, title: titles.get(item.id) ?? item.title, group: item.group ?? undefined })), edges: now.edges });
    }
    asking.part = undefined;
    accounted(steps);
    asking.part = 'title';
    // A name that nobody said is an idea of the model. It may be offered, and the person says yes to it.
    for (const name of titlesOf(steps)) if (!heardName(name)) ask('이름을 무엇으로 할까요? 이런 이름은 어떻습니까?', [{ title: name }], [...bound.values()].flatMap((target) => target.kind === 'node' ? target.id : []));
    asking.part = undefined;
    if (guessed.length > 1) ask(dialogueText('잘 듣지 못한 이름이 둘 이상입니다. 이렇게 이해했는데 맞습니까?') + ' ' + guessed.map(({ said, id }) => '‘' + said + '’ → ‘' + short(id) + '’').join(', '), [], guessed.map(({ id }) => id));

    const command = parseAgentCommand(single ? edits[0] : { type: 'plan', steps: edits }) as Edit | { type: 'plan'; steps: Edit[] };
    // Tried as a whole on the board of now, and thrown away. The preview works it out again.
    planCommand(doc, command, edits.map((_, index) => ({ node: 'n_context_check_' + index, edge: 'e_context_check_' + index })), turns);
    const named = (id: string) => real(id) ? short(id) : (() => { const maker = edits[Number(id.slice(1)) - 1]; return 'title' in maker ? maker.title : '새 선'; })();
    const heard = guessed.map(({ said, id }) => '‘' + said + '’을(를) ‘' + short(id) + '’(으)로 이해했습니다. ').join('');
    const about = unique(edits.flatMap((edit) => edit.type === 'rename' ? [edit.id] : edit.type === 'add' ? [edit.after ?? edit.near].filter((id) => id !== undefined) : [edit.source, edit.target]).filter(real));
    const quote = single ? located(request, steps[0].said) : request.trim();
    // Told from the edits, so that the card never says more or less than what the button does.
    const told = edits.map((edit, index) => (single ? '' : index + 1 + '. ') + describe(edit, named, now)).join('\n') + (single ? ' ' : '\n') + dialogueText('확정하면 저장됩니다.');
    return { kind: 'propose', text: [...notes, heard].join('') + ((heard || notes.length) && !single ? '\n' : '') + told,
      focus: unique([...about, ...[...bound.values()].flatMap((target) => target.kind === 'node' ? target.id : [])]).slice(0, 12), command,
      ...(quote && { evidence: { rev, quote, targets: about.slice(0, 12).map(node) } }) };
  }
  /** The name was said, in the words of now or of the talk that is still open. It may be a letter off, or stand with a particle. */
  function heardName(name: string) {
    if (pool.includes(compact(name))) return true;
    const words = [sent.now, ...sent.open].join('\n').split(/[\s.,!?“”‘’"']+/).filter(Boolean);
    return name.split(/\s+/).filter(Boolean).every((part) => pool.includes(compact(part)) || words.some((word) => [0, 1, 2].some((cut) => alikeness(word.slice(0, word.length - cut), part) >= 0.75)));
  }
  /** The part of the sentence that asked for this step. What the model cut out may leave the side away. */
  function wordsOf(step: Step) {
    if (!('title' in step)) return step.said;
    const text = covered(sent.now, titlesOf(given.steps), '■'), found = located(sent.now, step.title), at = found ? sent.now.indexOf(found) : -1, clause = at < 0 ? undefined : requests(text).find(({ from, to }) => at >= from && at < to);
    return clause ? sent.now.slice(clause.from, clause.to) : step.said;
  }

  /**
   * The whole of what was said has to be in the edits: every reference and every name, every number and every thing that was asked for.
   * A proposal that does a part of it would be taken for all of it.
   */
  function accounted(steps: readonly Step[]) {
    const used = new Set<string>(), ids = new Set<string>(), titles = titlesOf(steps), again = ' 무엇을 어디에 할지 한 번 더 말해 주세요.';
    const use = (as?: string): void => {
      const ref = as === undefined || used.has(as) ? undefined : byAs.get(as);
      if (!ref) return;
      used.add(ref.as);
      if (ref.by === 'neighbor') { if (ref.of !== undefined) use(ref.of); ids.add(start(ref)); }
      if (ref.by === 'board') use(ref.beside);
      const target = resolve(ref.as);
      if (target.kind === 'node') ids.add(target.id);
      else if (target.kind === 'edge') { const { source, target: to } = graph.edges.get(target.id)!; ids.add(source).add(to); }
    };
    for (const step of steps) for (const as of step.do === 'connect' ? [step.from, step.to] : step.do === 'rename' ? [step.of] : [step.of, step.and]) use(as);
    const out = given.excluded.map(compact), let_go = (name: string) => spared(sent.now, name) || out.some((other) => compact(name).startsWith(other) || other.startsWith(compact(name)));
    /** The item whose name the new step has. */
    const named_ = (ref: Ref) => ref.by === 'list' && titles.some((name) => compact(name) === compact(sent.listed.find(({ number }) => number === ref.number)?.title ?? ''));
    for (const ref of given.refs) {
      if (used.has(ref.as) || named_(ref) || let_go(ref.said) || titles.some((name) => compact(name).includes(compact(ref.said)))) continue;
      let same = false;
      try { const target = resolve(ref.as); same = target.kind === 'node' && ids.has(target.id); } catch (error) { if (!(error instanceof CommandError || error instanceof Question)) throw error; }
      if (!same) mismatch('refs의 ‘' + ref.said.slice(0, 40) + '’이(가) 어느 step에도 쓰이지 않았습니다. 시킨 일이면 steps에 모두 넣고, 필요 없으면 refs에서 빼세요.', '‘' + ref.said.slice(0, 40) + '’은(는) 어떻게 할까요?' + again);
    }
    const bare = covered(sent.now, titles, '■');
    for (const { name, ids: these } of graph.mentions(bare)) {
      if (these.some((id) => ids.has(id)) || let_go(name)) continue;
      mismatch('사용자가 말한 ‘' + name.slice(0, 40) + '’이(가) 답에 쓰이지 않았습니다. 대상이면 refs와 steps에 넣고, 빼라고 한 것이면 excluded에 적으세요.', '‘' + short(these[0]) + '’은(는) 어떻게 할까요?' + again, [], [...these]);
    }
    const quotes = given.refs.filter((ref) => used.has(ref.as) || named_(ref)), rest = covered(covered(bare, quotes.filter(named_).map(({ said }) => said), '■'), [...quotes.map(({ said }) => said), ...graph.mentions(bare).map(({ name }) => name)], '□');
    const number = ordinals(rest).find(({ said }) => !denied(rest, said) && sent.listed.length);
    if (number) mismatch('사용자가 말한 ‘' + number.said + '’이(가) 답에 쓰이지 않았습니다. list로 refs에 넣고 steps에서 쓰세요.', '‘' + number.said + '’은(는) 어떻게 할까요?' + again);
    // Words that only point stay in sight here: they prove nothing when a name stands beside them.
    const left = orphan(covered(bare, [...quotes.filter(({ said }) => { const { content, numbers } = evidence(said); return content || numbers.length; }).map(({ said }) => said), ...graph.mentions(bare).map(({ name }) => name)], '□'));
    if (left && !let_go(left)) mismatch('자리 앞에서 부른 ‘' + left.slice(0, 40) + '’이(가) refs에 없습니다. 보드에 있으면 board, 없으면 missing으로 적으세요.', '보드에서 ‘' + left.slice(0, 60) + '’ 노드를 찾지 못했습니다. 넣을 자리를 다시 말해 주세요.');
    if (walks(rest)) mismatch('“다음다음”이나 “뒷 단계 앞”처럼 옮겨 간 자리를 빠뜨렸습니다. neighbor로 적고 of와 where에 쓰세요.', '어느 단계의 앞이나 뒤입니까? 이름으로 말해 주세요.');

    // ---- What was asked to be done ----
    const wanted = requests(rest), has = (kind: Step['do']) => steps.some((step) => step.do === kind), named_step = wanted.some(({ does, clause }) => does === 'add' && clause.includes('■'));
    if (wanted.some(({ does }) => does === 'other')) mismatch('할 수 없는 일이 섞여 있습니다. 일부만 하지 말고 act를 cannot으로 하고 무엇을 뺄지 말하세요.', '지우기, 옮기기, 실행, 되돌리기는 여기서 할 수 없어 모두 멈췄습니다. 그 일을 빼고 다시 말해 주세요.');
    const missed = wanted.find(({ does, clause }) => does === 'add' && named_step && !clause.includes('■') && aside(clause.replace(/□+/g, ' ')))
      // While a proposal waits, "바꿔 줘" may be about the proposal.
      ?? (sent.waiting ? undefined : wanted.find(({ does }) => does === 'rename' ? !has('rename') : does === 'add' ? !has('add') : does === 'connect' && !has('connect') && !has('add')));
    const joined = JOINED.flatMap((form) => [...bare.matchAll(form)]).map(([, word]) => word).find((word) => evidence(word).content && !graph.mentions(word).length && !quotes.some(({ said }) => compact(said).includes(compact(word)) || compact(word).includes(compact(said))));
    if (missed || joined) mismatch('시킨 일의 일부만 steps에 있습니다. ' + (joined ? '‘' + joined + '’도 넣으세요.' : '‘' + sent.now.slice(missed!.from, missed!.to).trim() + '’도 넣으세요.'), '한 번에 말한 일 가운데 일부를 알아듣지 못해 모두 멈췄습니다.' + again);
  }

  function place(step: Step, words: string, here: SubmarineGraph): Edit {
    const quoted = (as?: string) => as === undefined ? undefined : byAs.get(as);
    const at = (as: string) => {
      const ref = quoted(as);
      if (ref && step.do !== 'rename' && denied(sent.now, ref.said)) return mismatch('‘' + ref.said.slice(0, 40) + '’은(는) 사용자가 빼라고 한 것입니다. 남은 대상을 쓰세요.', '어느 단계를 기준으로 할까요?');
      if (ref && step.do !== 'add' && ref.by !== 'neighbor' && onward(sent.now.slice(sent.now.indexOf(ref.said) + ref.said.length)) && sent.now.includes(ref.said)) return mismatch('‘' + ref.said.slice(0, 40) + '’이(가) 아니라 그 앞이나 뒤의 단계를 말했습니다. neighbor로 적으세요.', '어느 단계를 말합니까?');
      if (as.startsWith('$')) return as;
      asking.part = 'target';
      const id = refNode(as);
      asking.part = 'place';
      return id;
    };
    const called = (id: string) => real(id) ? short(id) : here.nodes.get(id)?.title ?? id;
    if (step.do === 'rename') return { type: 'rename', id: at(step.of), title: step.title };
    if (step.do === 'connect') return { type: 'connect', source: at(step.from), target: at(step.to) };
    const { title: name, where } = step, put = { kind: 'draft' as const, title: name };
    // What was said without the names, which may hold any word. □ stands for a node and ■ for the new name.
    const titles = titlesOf(given.steps), signs = (text: string) => { const rest = covered(text, titles, '■'); return covered(covered(rest, graph.mentions(rest).map(({ name: other, ids }) => located(other, title(ids[0])) ?? other), '□'), [step.of, step.and].flatMap((as) => { const ref = quoted(as); return ref?.by === 'board' || ref?.by === 'missing' ? [ref.said] : []; }), '□'); };
    const marked = signs(words), plain = marked.replace(/[■□]+/g, ' '), before = signs(sent.own.join('\n')).replace(/[■□]+/g, ' ');
    const says = (side: keyof typeof SIDES) => SIDES[side].test(plain), told = (Object.keys(SIDES) as (keyof typeof SIDES)[]).filter(says);
    // "1번" or a name alone answers the question and says no place. The place is then the one that was said last while the question was open,
    // and only for the nodes that were named with it there. Words of now with a place of their own never come here.
    const sidesIn = (text: string) => { const rest = signs(text).replace(/[■□]+/g, ' '); return (Object.keys(SIDES) as (keyof typeof SIDES)[]).filter((side) => SIDES[side].test(rest)); };
    const placed = (text: string) => sidesIn(text).length > 0 || graph.mentions(covered(text, titles, '■')).length > 0;
    const earlier = placed(sent.now) ? undefined : sent.asking.findLast(placed), orders = earlier === undefined ? [] : requests(signs(earlier));
    const kept = (...refs: (string | undefined)[]) => earlier === undefined ? undefined : (orders.length ? [...orders.map(({ from, to }) => earlier.slice(from, to)), earlier.slice(orders.at(-1)!.to)] : [earlier])
      .find((part) => refs.every((as) => { const ref = quoted(as); return ref?.by === 'board' && !!located(part, ref.said) && !denied(earlier, ref.said); }));
    const chained = !!step.of?.startsWith('$'), picked = quoted(step.of)?.by === 'list';
    const lineChoice = (edge: { id: string; source: string; target: string; label?: string }): Choice => ({ title: real(edge.source) && real(edge.target) && graph.edges.get(edge.id)?.target === edge.target ? lineName(edge) : called(edge.source) + ' → ' + called(edge.target) + ' 사이', target: { kind: 'edge', id: edge.id } });
    const choose = (said: string, edges: readonly { id: string; source: string; target: string; label?: string }[], from?: string) => {
      const shown = edges.slice(0, from ? 4 : 5);
      return ask(said + ' 어디에 넣을까요?', [...shown.map(lineChoice), ...(from ? [{ title: real(from) ? branchName(from) : called(from) + '에서 별도 갈래', target: node(from) }] : [])], [...(from ? [from] : []), ...shown.flatMap(({ source, target }) => [source, target])]);
    };
    const settled = (binding: ReturnType<typeof bindSubmarineInsert>): Edit => {
      if (binding.kind !== 'resolved') return ask(binding.reason, binding.options.length > 5 ? [] : binding.options.map((option) => option.kind === 'edge' ? lineChoice(option) : { title: short(option.id), target: node(option.id) }));
      const { value } = binding;
      return value.kind === 'insert' ? { type: 'insert', edge: value.edge, source: value.source, target: value.target, ...put } : { type: 'add', ...put, after: value.source };
    };
    // A step after a new one may quote the whole sentence, with the place of the first in it.
    if (!chained && (where === 'after' || where === 'before') && told.length && !told.includes(where)) mismatch('where는 ' + where + '인데 사용자는 다른 쪽을 말했습니다.', '앞과 뒤 가운데 어디에 넣을까요?');
    if ((where === 'free' || where === 'beside') && step.kind === 'draft' && told.length) mismatch('사용자가 이어질 자리를 말했습니다. free나 beside로 바꾸지 말고 after, before, between으로 답하세요.', '‘' + name + '’ 단계를 어느 단계의 앞이나 뒤에 넣을까요?');
    const follows = (text: string) => THEN.test(text) || /이어(?!지|진)|잇|연결|붙[이여]/.test(text.replace(/[■□]+/g, ' '));
    const resumed = () => { const part = kept(step.of); return part !== undefined && !sidesIn(part).length && follows(covered(part, [quoted(step.of)!.said], '□')); };
    // A place that nobody spoke of is no place. The words may be those that a question went back to.
    if (!chained && step.kind === 'draft' && (where === 'after' || where === 'before') && !told.length && !SIDES[where].test(before) && !(where === 'after' && (follows(marked) || resumed())))
      mismatch('사용자가 앞이나 뒤를 말하지 않았습니다. 정할 수 없으면 ask로 물으세요.', '‘' + name + '’ 단계를 어느 단계의 앞이나 뒤에 넣을까요?');
    if (where === 'free') return { type: 'add', kind: step.kind, title: name };
    if (where === 'line') {
      const target = resolve(step.of!);
      if (target.kind !== 'edge') return invalid('where가 line이면 of는 선을 가리켜야 합니다.');
      const { id, source, target: to } = here.edges.get(target.id)!;
      return settled(bindSubmarineInsert(here, { source: { kind: 'id', id: source }, target: { kind: 'id', id: to }, edge: id }));
    }
    if (where === 'between') {
      const ends = pair(step.of!, step.and!), [one, two] = ends;
      if (one === two) return invalid('between의 두 노드가 같습니다.');
      // Either the words say between, or both sides, or they name both ends.
      const resumedBetween = () => { const part = kept(step.of, step.and), sides = part === undefined ? [] : sidesIn(part); return part !== undefined && (!sides.length || sides.includes('between') || sides.length === 2); };
      const both = [step.of, step.and].every((as) => { const ref = quoted(as); return as!.startsWith('$') || (!!ref && !!(ref.by === 'board' || ref.by === 'list' ? located(words, ref.said) : undefined)); });
      if (!says('between') && !(says('after') && says('before')) && !SIDES.between.test(before) && !both && !resumedBetween()) mismatch('사용자가 두 노드 사이라고 말하지 않았습니다. 한 노드의 다음이면 after, 앞이면 before로 답하세요.', '‘' + name + '’ 단계를 어느 단계의 앞이나 뒤에 넣을까요?');
      const lines = [...here.direct(one, two), ...here.direct(two, one)];
      if (!lines.length) {
        const route = here.path(one, two) ?? here.path(two, one) ?? [], apart = '‘' + called(one) + '’ 노드와 ‘' + called(two) + '’ 노드는 바로 이어져 있지 않습니다.';
        return route.length && route.length <= 5 ? choose(apart, route) : ask(apart + ' 넣을 자리를 다시 말해 주세요.', [], ends);
      }
      if (lines.length > 1) return parallel(lines);
      return settled(bindSubmarineInsert(here, { source: { kind: 'id', id: one }, target: { kind: 'id', id: two }, eitherDirection: true }));
    }
    const id = (() => {
      try { return at(step.of!); } catch (error) {
        if (!(error instanceof Lost)) throw error;
        return ask('보드에서 ‘' + error.name + '’ 노드를 찾지 못했습니다. ' + (error.reply.options ? '혹시 이 노드입니까?' : '넣을 자리를 다시 말해 주세요.'), error.reply.options);
      }
    })();
    // No line goes to a note. It stands beside what it is about.
    if (where === 'beside' || step.kind === 'note') return { type: 'add', kind: step.kind, title: name, near: id };
    const { out, in: into } = here.nodes.get(id)!, apart = branching(plain), anchor = { source: { kind: 'id' as const, id } };
    const both = () => choose('흐름 안에 넣을지 새로 나눌지 정해 주세요.', out, id);
    if (where === 'branch') {
      if (!out.length) return settled(bindSubmarineInsert(here, { ...anchor, branch: true }));
      // Known words, the choice that offered it, or words from before the question. Other words count when they say something of their own, and then they are shown.
      const item = picked ? sent.listed.find(({ number }) => number === (quoted(step.of) as Ref & { by: 'list' }).number) : undefined;
      const meant = apart === 'yes' || (apart === 'unsaid' && (EACH.test(plain) || item?.title === (real(id) ? branchName(id) : '') || branching(before) === 'yes'));
      const cue = !meant && apart === 'unsaid' && step.cue && pool.includes(compact(step.cue)) && aside(signs(step.cue).replace(/[■□]+/g, ' ')) ? step.cue : undefined;
      if (cue) notes.push('‘' + cue.slice(0, 60) + '’을(를) 별도 갈래로 이해했습니다. ');
      return meant || cue ? settled(bindSubmarineInsert(here, { ...anchor, branch: true })) : both();
    }
    if (where === 'before') {
      if (!into.length) return ask('‘' + called(id) + '’ 앞에는 이어진 선이 없어 끼울 자리가 없습니다. 첫 단계는 보드에서 직접 추가해 이어 주세요.', [], [id]);
      if (into.length > 1) return new Set(into.map(({ source }) => source)).size === 1 ? parallel(into) : choose('‘' + called(id) + '’ 앞에 이어진 선이 ' + into.length + '개입니다.', into);
      return settled(bindSubmarineInsert(here, { ...anchor, direction: 'before' }));
    }
    if (out.length > 1) return new Set(out.map(({ target }) => target)).size === 1 ? parallel(out) : choose('‘' + called(id) + '’ 다음에 이어진 선이 ' + out.length + '개입니다.', out, id);
    if (out.length && (apart === 'yes' || apart === 'unclear')) return both();
    // Two new steps after the same one: in a row and side by side are not the same, and the first would move away unasked.
    if (real(id) && out.length && !real(out[0].target)) mismatch('앞 step이 이미 같은 노드 다음에 단계를 넣었습니다. 차례로 이으면 of를 $1로, 각각 따로 이으면 where를 branch로 쓰세요.', '‘' + called(id) + '’ 다음에 차례로 이을까요, 각각 따로 이을까요?', [], [id]);
    return settled(bindSubmarineInsert(here, anchor));

    function parallel(lines: readonly { id: string; source: string; target: string; label?: string }[]) {
      const shown = lines.length <= 5 && lines.every((edge) => edge.label || here.edgeCondition(edge.id));
      return ask('두 노드 사이에 같은 방향의 선이 ' + lines.length + '개입니다. ' + (shown ? '어느 선에 넣을까요?' : '보드에서 선을 골라 직접 끼워 주세요.'), shown ? lines.map(lineChoice) : [], [lines[0].source, lines[0].target]);
    }
    /** Both ends. The one that is certain tells which of several like names is meant by the other. */
    function pair(first: string, second: string): [string, string] {
      const end = (as: string, other?: string): string | Question | Mismatch => {
        const near = scope.near;
        scope.near = other === undefined || !real(other) ? [] : [other];
        try { return at(as); } catch (error) { if (error instanceof Question || (error instanceof Mismatch && !as.startsWith('$') && !byAs.has(as))) return error; throw error; } finally { scope.near = near; }
      };
      let one = end(first), two = end(second, typeof one === 'string' ? one : undefined);
      if (typeof one !== 'string' && typeof two === 'string') one = end(first, two);
      const [bad, good] = typeof one !== 'string' ? [one, two] : [two, one];
      if (typeof bad === 'string') return [one as string, two as string];
      if (typeof good !== 'string' || !(bad instanceof Lost || bad instanceof Mismatch)) throw bad;
      if (bad instanceof Mismatch) { const lines = [...here.nodes.get(good)!.out, ...here.nodes.get(good)!.in]; return mismatch(bad.message, '‘' + called(good) + '’의 어느 쪽인지 정하지 못했습니다.' + (lines.length && lines.length <= 5 ? ' 어디에 넣을까요?' : ' 다른 쪽 단계의 이름을 말해 주세요.'), lines.length <= 5 ? lines.map(lineChoice) : [], [good]); }
      const edges = [...here.nodes.get(good)!.out, ...here.nodes.get(good)!.in], missing = '보드에서 ‘' + bad.name + '’ 노드를 찾지 못했습니다.';
      return edges.length ? choose(missing, edges) : ask(missing + ' 넣을 자리를 다시 말해 주세요.', [], [good]);
    }
  }
  function describe(edit: Edit, named: (id: string) => string, after: FlowDoc) {
    if (requestLocale() !== 'ko') return describeSpokenEdit(edit, named, edit.type === 'add' && after.edges.filter(({ source }) => source === edit.after).length > 1);
    const name = 'title' in edit ? '‘' + edit.title + '’' : '', by = (id: string) => '‘' + named(id) + '’';
    return edit.type === 'insert' ? by(edit.source) + ' 단계와 ' + by(edit.target) + ' 단계 사이에 ' + name + ' 단계를 넣는 제안입니다. 다른 연결은 그대로 둡니다.'
      : edit.type === 'rename' ? by(edit.id) + ' 이름을 ' + name + '(으)로 바꾸는 제안입니다.'
      : edit.type === 'connect' ? by(edit.source) + '에서 ' + by(edit.target) + '(으)로 선을 잇는 제안입니다.'
      : edit.after !== undefined ? after.edges.filter(({ source }) => source === edit.after).length > 1 ? by(edit.after) + '에서 별도 갈래로 ' + name + ' 단계를 잇는 제안입니다. 기존 연결은 그대로 둡니다.' : by(edit.after) + ' 뒤에 ' + name + ' 단계를 이어 붙이는 제안입니다.'
      : (edit.near !== undefined ? by(edit.near) + ' 곁에 ' : '') + name + (edit.kind === 'note' ? ' 메모를 두는 제안입니다.' : ' 단계를 선 없이 두는 제안입니다.');
  }
}
