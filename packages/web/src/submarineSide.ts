import { appLocales, renderSubmarineSummary, tr, type AssistantMessage, type TalkEdit } from '@aflow/core';
import { getAppLocale, ui } from './i18n.ts';
import type { SubmarineSession, SubmarineView } from './submarineSession.ts';

const historySources = ['되돌리기 · {0}', '다시 적용 · {0}'] as const;
const historyPrefixes = historySources.flatMap(source => appLocales.map(locale => ({ source, prefix: tr(locale, source, '') })));

/** Formats an edit label at display time. Free text in a receipt or earlier proposal remains literal. */
export function submarineSummary(summary: string, steps?: readonly string[]): string {
  const locale = getAppLocale();
  const action = historyPrefixes.find(({ prefix }) => prefix && summary.startsWith(prefix));
  if (action) return tr(locale, action.source, submarineSummary(summary.slice(action.prefix.length), steps));
  // A slash can also be part of an operand. Use supplied step boundaries only when they account for this summary.
  const stepSeparator = ' / ';
  if (steps && steps.length > 1 && steps.join(stepSeparator) === summary)
    return steps.map(step => submarineSummary(step, [step])).join(stepSeparator);
  const separator = ' · ';
  const end = summary.indexOf(separator);
  if (end < 0) return summary;
  // Ask the core formatter about the operation prefix alone. The marker defeats its catalog-key fallback.
  const offset = end + separator.length;
  const probe = summary.slice(0, offset) + '\0';
  if (!appLocales.some(language => renderSubmarineSummary(language, probe) !== probe)) return summary;
  if (summary.includes(stepSeparator) && !(steps?.length === 1 && steps[0] === summary)) {
    // A trailing kind name might actually be an operand of a later step in a legacy string.
    return renderSubmarineSummary(locale, probe).slice(0, -1) + summary.slice(offset);
  }
  return renderSubmarineSummary(locale, summary);
}

/** A line of the talk as it comes in. at: when it began, by the clock of this Mac. since: when the words that an answer is for were said. */
export interface TalkLine { role: 'user' | 'assistant'; text: string; at: number; since?: number }

/** The talk of Submarine for the tab beside the board, which shares its list and its field with it. */
export interface Beside extends Pick<SubmarineView, 'map' | 'scribe' | 'canUndo'> {
  name: string; lines: TalkLine[]; thinking: boolean; opening: boolean;
  /** Something is being worked out or saved, so nothing is typed. */
  held: boolean;
  card?: { proposal: NonNullable<SubmarineView['proposal']>; queued: number };
  sound: SubmarineSession['sound'];
  send: (text: string) => void; undo: () => void; /** Turns Submarine off. */ close: () => void; /** Takes the consent back, which turns it off as well. */ revoke: () => void;
}
export function besideOf({ on, talk, luna, phase, proposal, queued, map, scribe, canUndo }: SubmarineView, session: Pick<SubmarineSession, 'sound' | 'send' | 'undo' | 'luna' | 'leave'>): Beside | undefined {
  // Also while the talk rests: what is typed opens it again, and never goes to the other one.
  if (!on || !talk || !luna) return;
  return { name: talk.name, lines: luna.lines.map((line) => ({ at: Date.now(), ...line })), thinking: luna.thinking, opening: talk.opening, held: phase === 'working' || phase === 'saving', map, scribe, canUndo: canUndo && phase === 'idle',
    ...(phase === 'confirm' && proposal && { card: { proposal, queued } }), sound: session.sound, send: session.send, undo: () => session.undo(), close: () => session.leave(), revoke: () => session.luna(false) };
}

export type Logged = { message: AssistantMessage; line?: undefined } | { line: TalkLine; message?: undefined };
/** One list of what is written down and of what is still on its way. A line is gone from the second once the first has it. */
export function logOf(messages: readonly AssistantMessage[], lines: readonly TalkLine[]): Logged[] {
  const stored = messages.filter(({ submarine }) => submarine).map(({ role, body, created_at }) => ({ role, body: body.trim(), at: Date.parse(created_at) }));
  const taken = new Set<number>();
  const left = lines.filter(({ role, text, at, since = at }) => {
    const said = text.trim();
    // An answer may be written down before its first letters are here, but never before its question was asked.
    // The server may have heard more of an answer that was stopped.
    const found = stored.findIndex((one, i) => !taken.has(i) && one.role === role && one.at >= since && (one.body === said || role === 'assistant' && one.body.startsWith(said)));
    if (found >= 0) taken.add(found);
    return found < 0;
  });
  const all: Logged[] = [];
  for (const message of messages) {
    while (left.length && left[0].at < Date.parse(message.created_at)) all.push({ line: left.shift()! });
    all.push({ message });
  }
  return [...all, ...left.map((line) => ({ line }))];
}

/** Whether what was written down is wiped out: nothing of it is there any more. What came after may be there already. */
export function wipedOut(before: readonly AssistantMessage[], after: readonly AssistantMessage[]): boolean {
  const there = new Set(after.map(({ id }) => id));
  return before.length > 0 && !before.some(({ id }) => there.has(id));
}

export const editStates: Readonly<Record<TalkEdit['state'], string>> = {
  get open() { return ui('확정을 기다림'); },
  get saved() { return ui('저장함'); },
  get withdrawn() { return ui('저장하지 않음'); },
  get replaced() { return ui('다른 제안으로 바뀜'); },
  get undone() { return ui('변경 되돌림'); },
};

/** Presentation for a saved assistant message. Its body, edit state and proposal ID stay in the original record. */
export function submarineEditDisplay({ summary, state }: TalkEdit) {
  return { summary: submarineSummary(summary), status: editStates[state] };
}
