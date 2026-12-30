import {
  bindSubmarineInsert, CommandError, HIDDEN, planCommand, type AgentCommand, type BrainTurn, type FlowDoc,
  type SubmarineContextCommand, type SubmarineContextReply,
} from '@aflow/core';
import { bindSubmarinePointOrder, type SubmarinePointCue } from '../../core/src/submarineLanguage.ts';
import { proposedTitle } from '../../web/src/submarineCommands.ts';
import { pointingWords, type Ref } from '../../web/src/submarineIntent.ts';
import { requestLocale } from './language.ts';
import type { Outline } from './submarine-context.ts';
import { currentIntents, dialogueText, inputLocales, koreanOnly, proposalTitleChange } from './submarine-language.ts';
import type { HeldEdit, OpenEdit } from './submarine-dialogue.ts';

type Direct = Extract<SubmarineContextCommand, { type: 'add' | 'connect' | 'insert' | 'rename' }>;
type Grounding = { graph: Outline['graph']; allowed(id: string): boolean; title(id: string): string };
type PointerOrder = { from: string; to: string };
type NamedPreview = Extract<AgentCommand, { type: 'add' | 'insert' | 'edit' }>;

export const POINT_DIRECTION = '어느 노드에서 어느 노드로 연결할까요? 방향을 말하거나 두 노드를 다시 가리켜 주세요.';
const PLACE_QUESTION = '어느 노드를 말하는지 이름을 알려 주세요.';
const SAFE_TITLE = '이름을 하나로 정해 주세요.';
const FAILED_EDIT = '이 편집을 제안하지 못했습니다. 대상과 자리를 확인해 주세요.';
const NEW_TITLE = '새 이름을 무엇으로 할까요?';

function pointOrder(text: string, cues: readonly SubmarinePointCue[], locale: Parameters<typeof pointingWords>[1]) {
  return bindSubmarinePointOrder(pointingWords(text, locale), cues.filter(({ said }) => said !== undefined));
}

function signed(id: string | undefined, authority: Grounding): string | undefined {
  return id && authority.allowed(id) && authority.graph.nodes.has(id) ? id : undefined;
}

/** No model alias or approximate gesture can stand in for either endpoint of a spoken direction. */
export function spokenConnection(text: string, cues: readonly SubmarinePointCue[], authority: Grounding): PointerOrder | 'unclear' | undefined {
  for (const { locale, intent } of currentIntents(text)) {
    // Speaking and reading only Korean, a person leaves the direction to the model, which hears the particles.
    if (locale === 'ko' && koreanOnly() || intent.kind !== 'connect') continue;
    const references = [intent.from, intent.to].filter(({ type }) => type === 'point');
    if (!references.length) continue;
    if (pointingWords(text, locale).length !== references.length) return 'unclear';
    const words = pointOrder(text, cues, locale);
    const bind = (ref: Ref) => ref.type === 'point' ? signed(words?.[ref.nth], authority)
      : ref.type === 'name' ? named(ref.text, authority) : undefined;
    const from = bind(intent.from), to = bind(intent.to);
    return from && to && from !== to ? { from, to } : 'unclear';
  }
}

function named(name: string, { graph, allowed }: Grounding) {
  // Match punctuation and user spelling, without the Korean particle fallback of unquoted graph lookup.
  const ids = graph.lookupLiteral(name);
  return ids.length === 1 && allowed(ids[0]) ? ids[0] : undefined;
}

const unsafeTitle = /\$\d|[;；\r\n]|\s(?:and|or|then|if|et|ou|puis|si|y|o|luego)\s|(?:それから|または|ないで|そして|次に|然后|或者|并且|不要|然後|並且)/iu;
const quotes = [['"', '"'], ["'", "'"], ['“', '”'], ['‘', '’'], ['«', '»'], ['「', '」'], ['『', '』']];
function safeTitle(title: string, text: string): boolean {
  if (!title.trim() || title.includes(HIDDEN) || title.includes('○○') || /@[ne]\d/u.test(title)) return false;
  // A dollar amount inside a quoted name is literal; a bare $number can be a step reference.
  return !unsafeTitle.test(title) || quotes.some(([start, end]) => text.includes(start + title + end));
}

// Words used as step types can be localized. Names that the person deliberately chose stay verbatim.
const namedStagePlacement = /^(?<anchor>.+?)\s*(?<side>앞에|전에|이전에|직전에|뒤에|이후에|다음에|후에)\s*(?<stage>.+?)\s*(?:단계|노드)(?:를)?\s*(?:넣어|추가해|삽입해)\s*(?:줘|주세요|주십시오)?[.。!！]*$/u;
const standaloneKorean = /^(?<name>“[^”]+”|‘[^’]+’|"[^"]+"|'[^']+')\s*(?:(?:이?라는|이?라고 하는)\s*)?(?:독립\s*)?(?:노드|단계)\s*(?:하나\s*)?(?:를\s*)?(?:만들어|추가해)\s*(?:줘|주세요|주십시오)?[.!。！]*$/u;
const stageTitles: Readonly<Record<string, string>> = {
  검토: '검토 단계', 검수: '검수 단계', 확인: '확인 단계', 승인: '승인 단계', 발행: '발행 단계',
};
const stripQuote = (text: string) => {
  const pair = quotes.find(([start, end]) => text.length > start.length + end.length && text.startsWith(start) && text.endsWith(end));
  return pair ? { name: text.slice(pair[0].length, -pair[1].length), explicit: true } : { name: text, explicit: false };
};

/** Only these commands have a complete placement before the conversation model proposes tools. */
export function hasDirectNodePlacement(text: string): boolean {
  return currentIntents(text).some(({ intent }) => intent.kind === 'step') ||
    inputLocales().includes('ko') && (standaloneKorean.test(text.trim()) ||
      requestLocale() !== 'ko' && namedStagePlacement.test(text.trim()));
}

/** Local fallback for whole, direct requests. All resulting commands still require the ordinary preview and confirmation. */
export function spokenEdit(doc: FlowDoc, turns: readonly BrainTurn[], text: string, authority: Grounding,
  cues: readonly SubmarinePointCue[] = []): SubmarineContextReply | undefined {
  const propose = (command: Direct) => previewSpokenEdit(doc, turns, text, authority, command);
  const connection = spokenConnection(text, cues, authority);
  if (connection === 'unclear') return {
    ...ask(POINT_DIRECTION),
    focus: [...new Set(cues.flatMap(({ nodes }) => nodes))].filter(id => signed(id, authority)).slice(0, 8),
  };
  if (connection) return propose({ type: 'connect', source: connection.from, target: connection.to });

  if (inputLocales().includes('ko')) {
    const independent = standaloneKorean.exec(text.trim())?.groups?.name;
    if (independent) {
      const title = stripQuote(independent).name;
      return safeTitle(title, text) ? propose({ type: 'add', kind: 'draft', title }) : ask(SAFE_TITLE);
    }
  }
  if (requestLocale() !== 'ko' && inputLocales().includes('ko')) {
    const spoken = namedStagePlacement.exec(text.trim())?.groups;
    if (spoken) {
      const anchor = stripQuote(spoken.anchor.trim()), stage = stripQuote(spoken.stage.trim());
      if (!safeTitle(stage.name, text) || !stage.explicit && !Object.hasOwn(stageTitles, stage.name)) return;
      const exact = authority.graph.lookupLiteral(anchor.name);
      // Use a translated step type only if the exact text named no node at all.
      const alias = !anchor.explicit && exact.length === 0 && Object.hasOwn(stageTitles, anchor.name)
        ? dialogueText(stageTitles[anchor.name]) : anchor.name;
      const id = named(alias, authority);
      const title = stage.explicit ? stage.name : dialogueText(stageTitles[stage.name]);
      return id ? atPlace(id, title, /^(?:앞|전|이전|직전)/u.test(spoken.side) ? 'before' : 'after') : ask(PLACE_QUESTION);
    }
  }

  for (const { locale, intent } of currentIntents(text)) {
    // The existing Korean verifier covers compound commands, context and corrections. Use this path only for other languages.
    if (locale === 'ko') continue;
    const pointIds = pointOrder(text, cues, locale);
    const bind = (ref: Ref) => ref.type === 'point' ? signed(pointIds?.[ref.nth], authority)
      : ref.type === 'name' ? named(ref.text, authority) : undefined;
    if (intent.kind === 'connect') {
      const source = bind(intent.from), target = bind(intent.to);
      return source && target && source !== target ? propose({ type: 'connect', source, target }) : ask(POINT_DIRECTION);
    }
    if (intent.kind !== 'note' && intent.kind !== 'step' && intent.kind !== 'rename' && intent.kind !== 'after' && intent.kind !== 'before' && intent.kind !== 'insert') continue;
    if (!safeTitle(intent.title, text)) return ask(SAFE_TITLE);
    if (intent.kind === 'note' || intent.kind === 'step') return propose({ type: 'add', kind: intent.kind === 'step' ? 'draft' : 'note', title: intent.title });
    if (intent.kind === 'rename') {
      const id = bind(intent.target);
      return id ? propose({ type: 'rename', id, title: intent.title }) : ask(PLACE_QUESTION);
    }

    const between = intent.kind === 'insert' ? intent.between : undefined;
    const anchor = intent.kind !== 'insert' ? bind(intent.target) : between && !between.pair ? bind(between.from) : undefined;
    const other = between && !between.pair && between.to ? bind(between.to) : undefined;
    if (!anchor || (intent.kind === 'insert' && !other)) return ask(PLACE_QUESTION);
    return atPlace(anchor, intent.title, intent.kind === 'insert' ? undefined : intent.kind, other, !(between && !between.pair && between.directed));
  }

  function atPlace(anchor: string, title: string, direction?: 'before' | 'after', other?: string, eitherDirection = true): SubmarineContextReply {
    const placement = bindSubmarineInsert(authority.graph, {
      source: { kind: 'id', id: anchor }, direction,
      ...(other && { target: { kind: 'id', id: other }, eitherDirection }),
    }, { locale: requestLocale() });
    if (placement.kind !== 'resolved') {
      const available = placement.options.filter((option) => option.kind === 'node' ? authority.allowed(option.id)
        : authority.allowed(option.source) && authority.allowed(option.target));
      return {
        kind: 'clarify', text: placement.reason, focus: [anchor],
        ...(available.length && { options: available.slice(0, 5).map(({ kind, id, title }, index) =>
          ({ number: index + 1, title, target: { kind, id } })) }),
      };
    }
    const { value } = placement;
    return value.kind === 'insert'
      ? propose({ type: 'insert', source: value.source, target: value.target, edge: value.edge, kind: 'draft', title })
      : propose({ type: 'add', kind: 'draft', title, after: value.source });
  }

}

/** Accept the shared client grammar as well as server requests that omit the new name. */
export function spokenProposalTitle(text: string): ReturnType<typeof stripQuote> | null | undefined {
  const change = proposalTitleChange(text);
  if (change !== undefined) return change === null ? null : stripQuote(change);
  for (const locale of inputLocales()) {
    const name = proposedTitle(text, locale);
    if (name !== undefined) return { name, explicit: quotes.some(([start, end]) => text.includes(start + name + end)) };
  }
}

function correctedTitle(text: string, picked: NonNullable<ReturnType<typeof spokenProposalTitle>> | null): { title: string } | { question: string } {
  if (picked === null) return { question: NEW_TITLE };
  if (!safeTitle(picked.name, text) || (!picked.explicit && /[.!?。！？]/u.test(picked.name))) return { question: SAFE_TITLE };
  return { title: picked.name };
}

/** An explicit correction addresses the attested preview, even if its name also happens to be on the board. */
export function reviseSpokenProposal(doc: FlowDoc, turns: readonly BrainTurn[], text: string, authority: Grounding,
  held: HeldEdit | undefined): { result: SubmarineContextReply; keep?: OpenEdit } | undefined {
  const change = spokenProposalTitle(text);
  const unavailable = () => change === undefined ? undefined : { result: ask(FAILED_EDIT) };
  if (!held || held.rev !== doc.flow.rev) return unavailable();
  const command = (change !== undefined ? held.card : undefined) ?? (held.open.about === 'card' ? held.open.command : undefined);
  if (command?.type !== 'add' && command?.type !== 'insert') return unavailable();
  const chosen = stripQuote(text.trim());
  const answer = held.open.about === 'card' && held.asked && held.open.blank === 'title' && chosen.explicit ? chosen : undefined;
  const correction = change === undefined ? answer : change;
  if (correction === undefined) return;
  const picked = correctedTitle(text, correction);
  if ('question' in picked) return {
    result: ask(picked.question),
    ...(correction === null && { keep: { about: 'card', command, blank: 'title', choices: [] } }),
  };
  return { result: previewSpokenEdit(doc, turns, text, authority, { ...command, title: picked.title }) };
}

/** The stream can also preview raw board operations. A title correction changes only their single new node. */
export function reviseTalkProposal(command: AgentCommand | undefined, text: string,
  correction: NonNullable<ReturnType<typeof spokenProposalTitle>> | null): { command: NamedPreview } | { question: string } {
  const missing = { question: dialogueText(FAILED_EDIT) };
  if (!command) return missing;
  const picked = correctedTitle(text, correction);
  if ('question' in picked) return { question: dialogueText(picked.question) };
  if (command.type === 'add' || command.type === 'insert') return { command: { ...command, title: picked.title } };
  if (command.type !== 'edit' || command.ops.filter(({ op }) => op === 'node.add').length !== 1 ||
      command.ops.some(({ op }) => op !== 'node.add' && op !== 'edge.add' && op !== 'edge.delete')) return missing;
  return { command: { ...command, ops: command.ops.map(op => op.op === 'node.add'
    ? { ...op, node: { ...op.node, title: picked.title } } : op) } };
}

const ask = (source: string): SubmarineContextReply => ({ kind: 'clarify', text: dialogueText(source), focus: [] });

function previewSpokenEdit(doc: FlowDoc, turns: readonly BrainTurn[], text: string, authority: Grounding, command: Direct): SubmarineContextReply {
  try {
    // Use the normal planner on the original snapshot to check ports, insertion rules and valid node types.
    const planned = planCommand(doc, command, [{ node: '$spoken_node', edge: '$spoken_edge' }], turns);
    const targets = planned.targets.nodes.filter((id) => authority.graph.nodes.has(id));
    if (targets.some((id) => !authority.allowed(id))) return ask(PLACE_QUESTION);
    return {
      kind: 'propose', text: describeSpokenEdit(command, authority.title), focus: targets,
      command, evidence: { rev: doc.flow.rev, quote: text, targets: targets.map((id) => ({ kind: 'node', id })) },
    };
  } catch (error) {
    if (!(error instanceof CommandError)) throw error;
    return ask(FAILED_EDIT);
  }
}

export function describeSpokenEdit(command: Direct, title: (id: string) => string, branch = false): string {
  switch (command.type) {
    case 'connect': return dialogueText('‘{0}’에서 ‘{1}’(으)로 선을 잇는 제안입니다.', title(command.source), title(command.target));
    case 'rename': return dialogueText('‘{0}’ 이름을 ‘{1}’(으)로 바꾸는 제안입니다.', title(command.id), command.title);
    case 'insert': return dialogueText('‘{0}’와 ‘{1}’ 사이에 ‘{2}’ 단계를 넣는 제안입니다.', title(command.source), title(command.target), command.title);
    case 'add':
      if (command.after) return dialogueText(branch ? '‘{0}’에서 별도 갈래로 ‘{1}’ 단계를 잇는 제안입니다.' : '‘{0}’ 뒤에 ‘{1}’ 단계를 이어 붙이는 제안입니다.', title(command.after), command.title);
      if (command.near) return dialogueText(command.kind === 'note' ? '‘{0}’ 곁에 ‘{1}’ 메모를 두는 제안입니다.' : '‘{0}’ 곁에 ‘{1}’ 단계를 두는 제안입니다.', title(command.near), command.title);
      return dialogueText(command.kind === 'note' ? '‘{0}’ 메모를 두는 제안입니다.' : '‘{0}’ 단계를 선 없이 두는 제안입니다.', command.title);
  }
}
