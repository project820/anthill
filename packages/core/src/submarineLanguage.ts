/** A gesture and its exact, timed transcript span. Untimed or ambiguous gestures are consultation only. */
export interface SubmarinePointCue {
  said?: string;
  nodes: readonly string[];
  sure: boolean;
}

const comparable = (word: string) => word.normalize('NFC').toLowerCase();

/** Bind pointing references in spoken order, including repeated words such as "here to here". */
export function bindSubmarinePointOrder(words: readonly string[], cues: readonly SubmarinePointCue[]): string[] | undefined {
  if (!words.length || words.length !== cues.length) return;
  if (cues.some(({ said, nodes, sure }, index) =>
    !sure || nodes.length !== 1 || !said || comparable(said) !== comparable(words[index]))) return;
  return cues.map(({ nodes }) => nodes[0]);
}

interface SpokenToken {
  text: string;
  from: number;
  to: number;
  about?: true;
}

/** Locate the parts of the transcript covered by each recognizer token. A reference can cover several tokens or part of one. */
export function timedSubmarinePointWords(raw: string, tokens: readonly SpokenToken[], from: number, to: number,
  read: (text: string) => string[]): { said: string; from: number; to: number }[] | undefined {
  const text = comparable(raw), words = read(text);
  if (!words.length || !Number.isFinite(from) || !Number.isFinite(to) || from >= to) return;
  const tokensInText: { start: number; end: number; token: SpokenToken }[] = [];
  let at = 0;
  for (const token of [...tokens].sort((a, b) => a.from - b.from)) {
    const part = comparable(token.text.trim());
    if (!part) continue;
    const start = text.indexOf(part, at);
    if (start < 0) return;
    at = start + part.length;
    tokensInText.push({ start, end: at, token });
  }

  const timed: { said: string; from: number; to: number }[] = [];
  let next = 0;
  for (const [index, word] of words.entries()) {
    const otherWords = words.filter((_, i) => i !== index);
    let start = text.indexOf(word, next);
    while (start !== -1) {
      // Ask the same lexer whether this literal occurrence is a reference. A name in quotes can contain the same letters.
      const remainder = read(text.slice(0, start) + '□' + text.slice(start + word.length));
      if (remainder.length === otherWords.length && remainder.every((other, i) => other === otherWords[i])) break;
      start = text.indexOf(word, start + 1);
    }
    if (start < 0) return;
    next = start + word.length;
    const covering = tokensInText.filter(part => part.start < next && part.end > start);
    if (!covering.length) return;
    let covered = start, previousTime = timed.at(-1)?.to ?? from;
    for (const { start: tokenStart, end: tokenEnd, token } of covering) {
      // Separators such as the hyphen in celui-là may have no recognizer token.
      if (/[\p{L}\p{M}\p{N}]/u.test(text.slice(covered, tokenStart)) || token.about ||
          !Number.isFinite(token.from) || !Number.isFinite(token.to) ||
          token.from < previousTime || token.from >= token.to || token.to > to) return;
      covered = tokenEnd;
      previousTime = token.to;
    }
    if (covered < next && /[\p{L}\p{M}\p{N}]/u.test(text.slice(covered, next))) return;
    timed.push({ said: word, from: covering[0].token.from, to: previousTime });
  }
  return timed;
}
