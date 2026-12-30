export const DIALOGUE_LIMITS = { bundle: 8, bundleChars: 1000, piece: 1000, kept: 200, keptChars: 40_000 } as const;

export type SaidState = 'open' | 'answered' | 'settled' | 'failed' | 'stopped' | 'withdrawn';

export interface SaidTurn {
  id: string;
  text: string;
  state: SaidState;
  nodes: string[];
  rev: number;
  allowed: boolean;
  cause?: 'stop' | 'cancel';
}

export interface AnswerTurn {
  id: string;
  to: string[];
  text: string;
  nodes: string[];
  rev: number;
  /** The answer is local-only when this field is present. */
  quoted?: string[];
}

export interface Dialogue {
  board: string;
  v: number;
  next: number;
  said: SaidTurn[];
  answers: AnswerTurn[];
  dropped: number;
  quoted: string[];
}

export function beginDialogue(board: string): Dialogue {
  return { board, v: 0, next: 1, said: [], answers: [], dropped: 0, quoted: [] };
}

export function sendable(turn: SaidTurn): boolean {
  return turn.allowed && turn.state !== 'stopped' && turn.state !== 'withdrawn';
}

function keepDialogue(d: Dialogue): Dialogue {
  const first = d.said.find(sendable);
  let count = d.said.length;
  let chars = d.said.reduce((sum, turn) => sum + turn.text.length, 0);
  if (count <= DIALOGUE_LIMITS.kept && chars <= DIALOGUE_LIMITS.keptChars) return d;

  const said = d.said.filter((turn) => {
    if (turn === first || turn.state === 'open') return true;
    if (count <= DIALOGUE_LIMITS.kept && chars <= DIALOGUE_LIMITS.keptChars) return true;
    count--;
    chars -= turn.text.length;
    return false;
  });
  return { ...d, said, dropped: d.dropped + d.said.length - count };
}

function splitSaid(text: string): string[] {
  const { piece } = DIALOGUE_LIMITS;
  if (text.length <= piece) return [text];

  const pieces: string[] = [];
  for (let start = 0; start < text.length;) {
    let end = Math.min(start + piece, text.length);
    // Budgets use string.length, but a valid surrogate pair must stay in one piece.
    if (text.codePointAt(end - 1)! > 0xffff) end--;
    pieces.push(text.slice(start, end));
    start = end;
  }
  return pieces;
}

export function recordSaid(
  d: Dialogue,
  given: { text: string; nodes?: readonly string[]; rev: number; allowed: boolean; state?: 'open' | 'settled' },
): Dialogue {
  const pieces = splitSaid(given.text);
  const said = pieces.map((text, index): SaidTurn => ({
    id: 'u' + (d.next + index),
    text,
    state: given.state ?? 'open',
    nodes: [...(given.nodes ?? [])],
    rev: given.rev,
    allowed: given.allowed,
  }));
  return keepDialogue({ ...d, v: d.v + 1, next: d.next + said.length, said: [...d.said, ...said] });
}

/** Takes an ordered prefix of pending turns. A turn that does not fit stays pending. */
export function openBundle(d: Dialogue, chars: number = DIALOGUE_LIMITS.bundleChars): { turns: SaidTurn[]; more: number } {
  const pending = d.said.filter((turn) => turn.state === 'open' && sendable(turn));
  const turns: SaidTurn[] = [];
  let remaining = chars;
  for (const turn of pending) {
    if (turns.length === DIALOGUE_LIMITS.bundle || turn.text.length > remaining) break;
    turns.push(turn);
    remaining -= turn.text.length;
  }
  return { turns, more: pending.length - turns.length };
}

/** The caller checks the request generation before handing an asynchronous answer to this ledger. */
export function recordAnswer(
  d: Dialogue,
  answer: { to: readonly string[]; text: string; nodes?: readonly string[]; rev: number; quoted?: readonly string[] },
): Dialogue {
  const targets = new Set(answer.to);
  if (targets.size === 0) return d;

  const matched = d.said.filter((turn) => targets.has(turn.id) && sendable(turn)
    && (turn.state === 'open' || turn.state === 'settled'));
  if (matched.length !== targets.size || d.answers.some((entry) => entry.to.some((id) => targets.has(id)))) return d;

  const id = 'a' + d.next;
  const quoted = answer.quoted === undefined ? undefined : [...new Set(answer.quoted)];
  const recorded: AnswerTurn = {
    id,
    to: [...targets],
    text: answer.text,
    nodes: [...(answer.nodes ?? [])],
    rev: answer.rev,
    ...(quoted !== undefined && { quoted }),
  };
  const said = d.said.map((turn): SaidTurn => (
    turn.state === 'open' && targets.has(turn.id) ? { ...turn, state: 'answered' } : turn
  ));
  return keepDialogue({
    ...d,
    v: d.v + 1,
    next: d.next + 1,
    said,
    answers: [...d.answers, recorded].slice(-DIALOGUE_LIMITS.kept),
    quoted: quoted === undefined ? d.quoted : [...new Set([...d.quoted, ...quoted])],
  });
}

export function quotedNodes(d: Dialogue): string[] {
  return [...d.quoted];
}

function changeSaid(d: Dialogue, update: (turn: SaidTurn) => SaidTurn): Dialogue {
  const said = d.said.map(update);
  if (said.every((turn, index) => turn === d.said[index])) return d;
  return keepDialogue({ ...d, v: d.v + 1, said });
}

export function cancelOpen(d: Dialogue, cause: 'stop' | 'cancel'): Dialogue {
  return changeSaid(d, (turn) => turn.state === 'open' ? { ...turn, state: 'stopped', cause } : turn);
}

export function failAnswer(d: Dialogue): Dialogue {
  return changeSaid(d, (turn) => turn.state === 'open' && sendable(turn) ? { ...turn, state: 'failed' } : turn);
}

export function withdraw(d: Dialogue, id: string): Dialogue {
  const said = changeSaid(d, (turn) => {
    if (turn.id !== id || turn.state === 'withdrawn') return turn;
    return { id, text: '', state: 'withdrawn', nodes: [], rev: turn.rev, allowed: turn.allowed };
  });
  if (said === d) return d;
  return { ...said, answers: d.answers.filter((answer) => !answer.to.includes(id)) };
}

export function reopen(d: Dialogue, ids: readonly string[]): Dialogue {
  const targets = new Set(ids);
  return changeSaid(d, (turn) => {
    if (turn.state !== 'stopped' || !turn.allowed || !targets.has(turn.id)) return turn;
    const { cause: _cause, ...rest } = turn;
    return { ...rest, state: 'open' };
  });
}

export function inTurn(d: Dialogue): (SaidTurn | AnswerTurn)[] {
  return [...d.said, ...d.answers].sort((left, right) => Number(left.id.slice(1)) - Number(right.id.slice(1)));
}
