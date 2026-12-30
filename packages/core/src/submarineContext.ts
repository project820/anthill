import { tr } from './messages.ts';
import { appLocales, type AppLocale } from './locale.ts';
import { CommandError, parseAgentCommand, type AgentCommand } from './agentCommand.ts';
import {
  SUBMARINE_MEMORY_LIMITS, parseSubmarineContextOptions, parseSubmarineContextTargets, parseSubmarineMemoryEvents,
  type SubmarineContextOption, type SubmarineContextTarget, type SubmarineMemoryEvent,
} from './submarineMemory.ts';

/** What was said before in the same session, oldest first. Only final words, answers, previews and saved results belong here. */
export interface SubmarineContextTurn { role: 'user' | 'assistant'; text: string; /** Node IDs that this turn was about, in the order they were named. */ focus?: string[] }
export interface SubmarineContextRequest {
  /** The board as the person saw it. */
  rev: number;
  /** The final words. Never a draft of the recognition. */
  text: string;
  /** Node IDs that were pointed at, oldest first. The last one is what "여기" means. */
  focus: string[];
  /** Older clients send text history. Prefer events for lists, targets and edit state whenever it is present. */
  history: SubmarineContextTurn[];
  /** Oldest first. This is a local session record, not an outbound model payload. */
  events?: SubmarineMemoryEvent[];
  /** The preview that waits for the button, as it is shown. */
  pending?: string;
}
export type SubmarineContextKind = 'answer' | 'clarify' | 'propose' | 'unsupported';
export interface SubmarineContextEvidence {
  /** The board revision used to decide. */
  rev: number;
  /** The relevant words from the final utterance. */
  quote: string;
  targets?: SubmarineContextTarget[];
}

export interface SubmarineContextReply {
  kind: SubmarineContextKind;
  text: string;
  focus: string[];
  /** Only with propose. The proposal still goes through the preview and the button. */
  command?: SubmarineContextCommand;
  /** The numbered choices in an answer or a clarification. */
  options?: SubmarineContextOption[];
  evidence?: SubmarineContextEvidence;
}
export interface SubmarineContextResult extends SubmarineContextReply {
  /** As the server of the model named it. */
  model: string;
  /** Missing when the answer did not say which tier was used. */
  tier?: string;
  elapsedMs: number;
}

export const CONTEXT_LIMITS = {
  text: 1000, focus: SUBMARINE_MEMORY_LIMITS.focus, history: SUBMARINE_MEMORY_LIMITS.events,
  turn: SUBMARINE_MEMORY_LIMITS.text, pending: 400, reply: 1200,
} as const;

type SubmarineActionPolicy =
  | { confirmation: false; model: 'reply' }
  | { confirmation: true; model: 'proposal' | 'local-only' | 'talk-only' };
/**
 * Shared allowlist for offline behavior and the model boundary. Every write stays behind a preview and confirmation,
 * including local undo and redo. The model may only return words, candidate choices or a proposal.
 */
export const SUBMARINE_ACTIONS = {
  answer: { confirmation: false, model: 'reply' },
  clarify: { confirmation: false, model: 'reply' },
  unsupported: { confirmation: false, model: 'reply' },
  add: { confirmation: true, model: 'proposal' },
  insert: { confirmation: true, model: 'proposal' },
  rename: { confirmation: true, model: 'proposal' },
  connect: { confirmation: true, model: 'proposal' },
  plan: { confirmation: true, model: 'proposal' },
  arrange: { confirmation: true, model: 'talk-only' },
  edit: { confirmation: true, model: 'talk-only' },
  undo: { confirmation: true, model: 'local-only' },
  redo: { confirmation: true, model: 'local-only' },
} as const satisfies Record<Exclude<SubmarineContextKind, 'propose'> | AgentCommand['type'], SubmarineActionPolicy>;

type ModelEditType = {
  [Type in AgentCommand['type']]: typeof SUBMARINE_ACTIONS[Type]['model'] extends 'proposal' ? Type : never;
}[AgentCommand['type']];

/** One edit that this model may propose. Evening the board out and the ops of the board belong to the talk. */
export type SubmarineContextEdit = Exclude<Extract<AgentCommand, { type: ModelEditType }>, { type: 'plan' }>;
/** An edit that may be proposed by the model. Undo and redo go through the local controls. */
export type SubmarineContextCommand = SubmarineContextEdit | { type: 'plan'; steps: SubmarineContextEdit[] };

const KINDS: readonly SubmarineContextKind[] = ['answer', 'clarify', 'propose', 'unsupported'];
const REPLY_FIELDS = ['kind', 'text', 'focus', 'command', 'options', 'evidence'] as const;

export class SubmarineValidationError extends CommandError {
  constructor(readonly source: string, readonly values: readonly string[] = [], readonly label?: string) {
    super('invalid', tr('ko', source, ...(label ? [label, ...values] : values)));
  }

  display(locale: AppLocale): string {
    return tr(locale, this.source, ...(this.label ? [tr(locale, this.label), ...this.values] : this.values));
  }
}

function wrong(source: string, label?: string, ...values: string[]): never {
  throw new SubmarineValidationError(source, values, label);
}
function fields(value: unknown, known: readonly string[], name: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return wrong('{0} 형식이 올바르지 않습니다.', name);
  const extra = Object.keys(value).find((key) => !known.includes(key));
  return extra === undefined ? value as Record<string, unknown> : wrong('{0}에 쓸 수 없는 항목입니다: {1}', name, extra.slice(0, 40));
}
function words(value: unknown, most: number, name: string) {
  if (typeof value !== 'string' || !value.trim()) return wrong('{0} 값이 필요합니다.', name);
  return value.trim().length > most ? wrong('{0} 값이 너무 깁니다.', name) : value.trim();
}
function ids(value: unknown, name: string) {
  if (!Array.isArray(value) || value.length > CONTEXT_LIMITS.focus) return wrong('{0} 목록이 올바르지 않습니다.', name);
  return value.map((id) => words(id, 200, name));
}

export function parseSubmarineContextRequest(value: unknown): SubmarineContextRequest {
  const { rev, text, focus, history, events, pending } = fields(value, ['rev', 'text', 'focus', 'history', 'events', 'pending'], '문맥 요청');
  const boardRev = revision(rev);
  if (!Array.isArray(history) || history.length > CONTEXT_LIMITS.history) return wrong('대화 기록은 12개까지 보낼 수 있습니다.');
  return {
    rev: boardRev, text: words(text, CONTEXT_LIMITS.text, '말'), focus: ids(focus, '가리킨 대상'),
    history: history.map((item) => {
      const turn = fields(item, ['role', 'text', 'focus'], '대화 기록');
      if (turn.role !== 'user' && turn.role !== 'assistant') return wrong('대화 기록의 말한 쪽이 올바르지 않습니다.');
      return { role: turn.role, text: words(turn.text, CONTEXT_LIMITS.turn, '대화 기록'), ...(turn.focus !== undefined && { focus: ids(turn.focus, '대화 기록의 대상') }) };
    }),
    ...(events !== undefined && { events: parseSubmarineMemoryEvents(events, boardRev) }),
    ...(pending !== undefined && { pending: words(pending, CONTEXT_LIMITS.pending, '미리보기') }),
  };
}

function revision(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) return wrong('보드 판본이 올바르지 않습니다.');
  return value;
}

function parseEvidence(value: unknown): SubmarineContextEvidence {
  const { rev, quote, targets } = fields(value, ['rev', 'quote', 'targets'], '답의 근거');
  return {
    rev: revision(rev), quote: words(quote, CONTEXT_LIMITS.text, '발화 근거'),
    ...(targets !== undefined && { targets: parseSubmarineContextTargets(targets) }),
  };
}

/** Checks the quote and revision. The binder checks the named targets against the graph. */
export function matchesSubmarineContextEvidence(
  evidence: SubmarineContextEvidence, request: Pick<SubmarineContextRequest, 'rev' | 'text'>,
): boolean {
  return evidence.rev === request.rev && evidence.quote.trim().length > 0 && request.text.includes(evidence.quote);
}

/** Whether this model may have proposed it, and may go on with it. */
export function isContextCommand(command: AgentCommand): command is SubmarineContextCommand {
  return SUBMARINE_ACTIONS[command.type].model === 'proposal' && (command.type !== 'plan' || command.steps.every(isContextCommand));
}

/** Parses shape and the edit allowlist. Binding and preview still have to check the board. */
export function parseSubmarineContextReply(value: unknown): SubmarineContextReply {
  const { kind, text, focus, command, options, evidence } = fields(value, REPLY_FIELDS, '답');
  if (!KINDS.includes(kind as SubmarineContextKind)) return wrong('답의 종류가 올바르지 않습니다.');
  if (options !== undefined && kind !== 'answer' && kind !== 'clarify') return wrong('선택 목록은 설명이나 질문에만 넣을 수 있습니다.');
  const reply = {
    kind: kind as SubmarineContextKind, text: words(text, CONTEXT_LIMITS.reply, '답'), focus: [...new Set(ids(focus, '답의 대상'))],
    ...(options !== undefined && { options: parseSubmarineContextOptions(options) }),
    ...(evidence !== undefined && { evidence: parseEvidence(evidence) }),
  };
  if (kind !== 'propose') return command === undefined ? reply : wrong('제안이 아닌 답에는 명령을 넣을 수 없습니다.');
  const edit = parseAgentCommand(command);
  if (!isContextCommand(edit)) return wrong('문맥 답으로는 추가, 끼워 넣기, 이름 변경, 연결만 제안할 수 있습니다.');
  const steps = edit.type === 'plan' ? edit.steps : [edit];
  if (steps.some((step) => step.type === 'add' && step.at !== undefined)) return wrong('문맥 답으로는 자리를 좌표로 정할 수 없습니다.');
  return { ...reply, command: edit };
}

/** What the server sent back, read once more in the browser. */
export function parseSubmarineContextResult(value: unknown): SubmarineContextResult {
  const { model, tier, elapsedMs, ...reply } = fields(value, [...REPLY_FIELDS, 'model', 'tier', 'elapsedMs'], '답');
  if (typeof elapsedMs !== 'number' || !Number.isFinite(elapsedMs) || elapsedMs < 0) return wrong('걸린 시간이 올바르지 않습니다.');
  return { ...parseSubmarineContextReply(reply), model: words(model, 200, '모델'), ...(tier !== undefined && { tier: words(tier, 100, '등급') }), elapsedMs };
}

/** The original summary is the receipt's evidence. Localize only authored labels on display. */
const summaryLabels = [
  '이름 변경', '연결', '사이에 추가', '뒤에 추가', '앞에 추가', '메모 추가', '생각 추가', '지우기',
  '연결 변경', '선 끊기', '종류 변경', '본문 쓰기', '본문 비우기', '본문 고치기', '선 이름',
  '선 이름 지우기', '연결점 변경', '선 설명 고치기', '선 설명 지우기', '되돌리기', '다시 적용',
] as const;
type SummaryLabel = typeof summaryLabels[number];

function summaryPrefix(locale: AppLocale, label: SummaryLabel): string {
  const template = label === '이름 변경' || label === '종류 변경' ? label + ' · {0} → {1}'
    : label === '선 이름' ? '선 이름 · {0}: {1}' : label + ' · {0}';
  // Use the planner's wording without splitting the stored operand or trying to translate user content.
  return tr(locale, template, '\0', '').split('\0', 1)[0];
}

const summaryPrefixes = summaryLabels.flatMap((label) => appLocales.map((locale) =>
  ({ label, prefix: summaryPrefix(locale, label), locale }))).sort((a, b) => b.prefix.length - a.prefix.length);

export function renderSubmarineSummary(locale: AppLocale, summary: string, steps?: readonly { summary: string }[]): string {
  const matched = summaryPrefixes.find(({ prefix }) => prefix && summary.startsWith(prefix));
  if (steps?.length && matched?.label !== '되돌리기' && matched?.label !== '다시 적용')
    return steps.map((step) => renderSubmarineSummary(locale, step.summary)).join(' / ');
  if (!matched) return tr(locale, summary);
  const { label, prefix } = matched;
  const raw = summary.slice(prefix.length);
  if (label === '되돌리기' || label === '다시 적용')
    return summaryPrefix(locale, label) + renderSubmarineSummary(locale, raw, steps);
  if (label === '종류 변경') {
    for (const source of ['메모', '생각']) {
      const tail = ' → ' + tr(matched.locale, source);
      if (raw.endsWith(tail)) return summaryPrefix(locale, label) + raw.slice(0, -tail.length) + ' → ' + tr(locale, source);
    }
  }
  return summaryPrefix(locale, label) + raw;
}
