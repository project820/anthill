import { CONTEXT_LIMITS } from './submarineContext.ts';
import { DIALOGUE_LIMITS, inTurn, openBundle, sendable, type AnswerTurn, type Dialogue, type SaidTurn } from './submarineDialogue.ts';
import type { DialogueNote, NotedDialogue } from './submarineDialogueNotes.ts';

export const WINDOW_LIMITS = {
  now: 3000, opening: 400, recentSaid: 2000, recalled: 1000, answers: 1000, answer: 400, notes: 4000, pairs: 6,
} as const;

export interface DialogueWindow {
  now: SaidTurn[];
  /** nodes are what the person pointed at with it. The first turn is not in before, so only this tells them. */
  opening?: { id: string; text: string; cut?: true; nodes?: string[] };
  before: (SaidTurn | AnswerTurn)[];
  hidden: number;
}

function prefix(text: string, limit: number): string {
  return text.slice(0, (text.codePointAt(limit - 1) ?? 0) > 0xffff ? limit - 1 : limit);
}

function localTurns(d: Dialogue, localOnly: readonly string[]): Set<string> {
  return new Set([...localOnly, ...d.answers.filter(({ quoted }) => quoted !== undefined).flatMap(({ to }) => to)]);
}

function recent<T extends { text: string }>(entries: readonly T[], budget: number): T[] {
  const chosen: T[] = [];
  for (const entry of [...entries].reverse()) {
    if (entry.text.length > budget) break;
    chosen.push(entry);
    budget -= entry.text.length;
  }
  return chosen.reverse();
}

function bigrams(text: string): Set<string> {
  const grams = new Set<string>();
  for (const word of text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
    const letters = Array.from(word);
    for (let i = 1; i < letters.length; i++) grams.add(letters[i - 1] + letters[i]);
  }
  return grams;
}

function recall(turns: SaidTurn[], excluded: Set<string>, now: SaidTurn[]): SaidTurn[] {
  const nodes = new Set(now.flatMap((turn) => turn.nodes));
  const wanted = bigrams(now.map(({ text }) => text).join(' '));
  const frequencies = new Map<string, number>();
  const indexed = turns.map((turn) => {
    const matching = [...bigrams(turn.text)].filter((gram) => wanted.has(gram));
    for (const gram of matching) frequencies.set(gram, (frequencies.get(gram) ?? 0) + 1);
    return { turn, matching };
  });
  const rare = Math.max(2, Math.floor(turns.length / 4));
  const ranked = indexed.flatMap(({ turn, matching }, index) => {
    if (excluded.has(turn.id)) return [];
    const sameNode = turn.nodes.some((id) => nodes.has(id));
    const score = matching.reduce((sum, gram) => {
      const frequency = frequencies.get(gram)!;
      return frequency <= rare ? sum + 1 / frequency : sum;
    }, 0);
    return sameNode || score > 0 ? [{ turn, sameNode, score, index }] : [];
  }).sort((a, b) => Number(b.sameNode) - Number(a.sameNode) || b.score - a.score || b.index - a.index);

  let left: number = WINDOW_LIMITS.recalled;
  const result: SaidTurn[] = [];
  for (const { turn } of ranked) {
    if (turn.text.length > left) continue;
    result.push(turn);
    left -= turn.text.length;
  }
  return result;
}

/**
 * Reads one active consent segment without consuming it. Pass the segment's local-only source IDs
 * even after the corresponding quoted answer ages out of the ledger.
 */
export function selectDialogue(d: Dialogue, localOnly: readonly string[] = []): DialogueWindow {
  const local = localTurns(d, localOnly);
  const eligible = d.said.filter((turn) => sendable(turn) && !local.has(turn.id) && turn.text.length > 0);
  const { turns: now } = openBundle({ ...d, said: eligible }, WINDOW_LIMITS.now);
  const first = eligible[0];
  const opening = first && {
    id: first.id, text: prefix(first.text, WINDOW_LIMITS.opening),
    ...(first.text.length > WINDOW_LIMITS.opening && { cut: true as const }),
    ...(first.nodes.length > 0 && { nodes: [...first.nodes] }),
  };

  const firstPending = now.length ? eligible.indexOf(now[0]) : eligible.length;
  const past = eligible.slice(0, firstPending).filter((turn) => turn.state !== 'open');
  const pastById = new Map(past.map((turn) => [turn.id, turn]));
  const recentSaid = recent(past.filter((turn) => turn !== first), WINDOW_LIMITS.recentSaid);
  const selected = new Set(recentSaid.map(({ id }) => id));
  if (first) selected.add(first.id);
  for (const turn of recall(past, selected, now)) selected.add(turn.id);

  const answers = recent(d.answers.filter((answer) => answer.quoted === undefined
    && answer.text.trim() && answer.to.length > 0 && answer.to.every((id) => {
      const turn = pastById.get(id);
      return turn !== undefined && turn.rev <= answer.rev;
    })).map((answer) => ({
      ...answer,
      text: prefix(answer.text, WINDOW_LIMITS.answer),
      nodes: [...new Set(answer.nodes)].slice(0, CONTEXT_LIMITS.focus),
    }))
    .filter(({ text }) => text.trim()), WINDOW_LIMITS.answers);
  const before = inTurn({
    ...d, answers, said: past.filter((turn) => turn !== first && selected.has(turn.id)),
  });
  const hidden = d.dropped + past.filter(({ id }) => !selected.has(id)).length;
  return { now, ...(opening && { opening }), before, hidden };
}

function active(note: DialogueNote): boolean {
  return note.state === 'open' || note.state === 'done';
}

/**
 * Projects only notes recorded by the local ledger APIs. Use withdrawWithNotes to erase a source
 * before it can age out. An aged-out source may still support a locally verified note.
 */
export function selectDialogueNotes(d: NotedDialogue, localOnly: readonly string[] = []): DialogueNote[] {
  const local = localTurns(d, localOnly);
  const pending = d.said.filter(({ id, text }) => !local.has(id) && text.length > 0);
  const { turns: now } = openBundle({ ...d, said: pending }, WINDOW_LIMITS.now);
  const byId = new Map(d.said.map((turn) => [turn.id, turn]));
  const answersById = new Map(d.answers.map((answer) => [answer.id, answer]));
  const oldId = (id: string, prefix: string) => {
    const sequence = Number(id.slice(1));
    return Number.isSafeInteger(sequence) && sequence > 0 && sequence < d.next && id === prefix + sequence;
  };
  const grounded = (id: string) => {
    if (local.has(id)) return false;
    const turn = byId.get(id);
    return turn ? sendable(turn) && turn.state !== 'open' : d.dropped > 0 && oldId(id, 'u');
  };
  const usableBasis = (id: string) => {
    const answer = answersById.get(id);
    return answer ? answer.quoted === undefined && answer.to.length > 0 && answer.to.every(grounded)
      : (d.dropped > 0 || d.answers.length >= DIALOGUE_LIMITS.kept) && oldId(id, 'a');
  };
  const nowNodes = new Set(now.flatMap(({ nodes }) => nodes));
  const nowGrams = bigrams(now.map(({ text }) => text).join(' '));
  const relevance = (note: DialogueNote) => Number(note.nodes.some((id) => nowNodes.has(id))) * 2
    + Number([...bigrams(note.accepted?.selection ?? note.text)].some((gram) => nowGrams.has(gram)));
  const ranked = d.notes
    .filter((note) => note.text.trim() && note.v <= d.v && note.from.length > 0 && note.from.every(grounded)
      && (note.basis === undefined || usableBasis(note.basis))
      && (!note.accepted || note.from.includes(note.accepted.said) && grounded(note.accepted.said)))
    .map((note) => ({ note, relevant: relevance(note) }))
    .sort((a, b) => Number(active(b.note)) - Number(active(a.note)) || b.relevant - a.relevant || b.note.v - a.note.v)
    .map(({ note }) => note);

  const projected = new Map<DialogueNote, DialogueNote>();
  let left: number = WINDOW_LIMITS.notes;
  const take = (text: string): boolean => {
    if (text.length > left) return false;
    left -= text.length;
    return true;
  };
  for (const note of ranked) {
    // The adoption's selection is the decision body. Its user's assent is a separate verbatim field.
    if (!take(note.accepted?.selection ?? note.text)) continue;
    const { why: _why, ...body } = note;
    projected.set(note, { ...body, text: note.accepted ? '' : note.text, quote: '' });
  }
  for (const [note, wire] of projected) {
    if (note.accepted && take(note.text)) wire.text = note.text;
    if (take(note.quote)) wire.quote = note.quote;
    if (note.why !== undefined && take(note.why)) wire.why = note.why;
  }
  return [...projected.values()];
}
