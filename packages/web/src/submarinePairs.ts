import { CONTEXT_LIMITS, type PointPair } from '@aflow/core';
import { parseIntent, pointingWords } from './submarineIntent.ts';
import { BEFORE, overlap, timedPointing, type Pointing, type Utterance } from './submarineTarget.ts';

// Match the speech windows in submarineTarget.ts.
const AFTER = 1500, AROUND = 300;

type Word = NonNullable<Utterance['words']>[number];

function mentions(text: string, locale?: Utterance['locale']): string[] {
  if (locale && locale !== 'ko') return pointingWords(text, locale);
  if (!text.includes('이것들')) return pointingWords(text);
  // Pass the plural through the existing lexer twice. Only unquoted plurals
  // change between passes, so an ordinary 이것 still keeps its own position.
  const first = pointingWords(text.replaceAll('이것들', '이것도'));
  const second = pointingWords(text.replaceAll('이것들', '저것도'));
  return first.map((mention, i) => mention === second[i] ? mention : '이것들');
}

const determiner = ['이', '저', '그', '요'];
const explicit = (item: Pointing) => item.kind !== 'hover';
const sameTarget = (a: Pointing, b: Pointing) =>
  a.nodes.length === b.nodes.length && a.nodes.every(node => b.nodes.includes(node));
const duration = (item: Pointing, word: Word) => Math.min(item.to, word.to) - Math.max(item.from, word.from);
const direct = (item: Pointing, word: Word) => item.from === item.to
  ? overlap(item, word.from, word.to)
  : duration(item, word) > 0;
const preferred = (items: Pointing[]) => {
  const gestures = items.filter(explicit);
  return gestures.length ? gestures : items;
};

function timedPoint(items: Pointing[], word: Word, timings: (Word | undefined)[]): { item: Pointing; sure: boolean } | undefined {
  const wide = items.filter(item => overlap(item, word.from - BEFORE, word.to + AFTER));
  const fresh = (item: Pointing) => item.kind !== 'select' || item.from >= word.from - BEFORE;
  // An early or late gesture may beat a resting hover, unless another timed mention fits it better.
  const gestures = wide.filter(item => explicit(item) && fresh(item) && (direct(item, word)
    || !timings.some(other => other && duration(item, other) > duration(item, word))));
  const eligible = gestures.length ? gestures : wide.filter(item => !explicit(item) || !fresh(item));
  const actual = eligible.filter(item => fresh(item) && direct(item, word));
  const near = eligible.filter(item => overlap(item, word.from - AROUND, word.to + AROUND));
  const options = actual.length ? actual : near.length ? near : eligible;
  const item = options.reduce<Pointing | undefined>((best, next) =>
    !best || duration(next, word) > duration(best, word) ? next : best, undefined);
  if (item) return { item, sure: actual.includes(item) && options.every(other => sameTarget(item, other)) };
}

function tentativePoints(items: Pointing[], count: number, alone: boolean): Pointing[] {
  const ordered: Pointing[] = [];
  for (const item of items) {
    const last = ordered.at(-1);
    if (!last || !sameTarget(last, item)) ordered.push(item);
    else if (explicit(item) && !explicit(last)) ordered[ordered.length - 1] = item;
  }
  const gestures = preferred(ordered);
  if (count === 1) return gestures.slice(-1);
  if (gestures.length === count) return gestures;
  // One node cannot fill several places, but it is still what the talk is about. The first mention keeps it.
  if (alone && ordered.length === 1 && ordered[0].nodes.length === 1) return ordered;
  return ordered.length === count ? ordered : [];
}

/** A local hint for the current turn. Pairs with sure=false cannot alone ground an edit.
 * talkOnly: no edit may come of these words, so a single node is kept for several pointing words without a known time. */
export function pairPointing(said: Utterance, turn: string, talkOnly = false): PointPair[] {
  const text = said.spoken ?? said.text;
  const normalized = text.normalize('NFC');
  const words = mentions(normalized, said.locale);
  if (!words.length) return [];

  const items = said.pointing
    .filter(item => item.board === said.board && item.nodes.length && Number.isFinite(item.from) && Number.isFinite(item.to)
      && item.from <= item.to && overlap(item, said.from - BEFORE, said.to + AFTER))
    .map(item => ({ ...item, nodes: [...new Set(item.nodes)] }))
    .sort((a, b) => a.from - b.from || a.to - b.to);

  const pair = (mention: string, item: Pointing, sure: boolean): PointPair[] => {
    const raw = text.includes(mention) ? mention : mention.normalize('NFD');
    return text.includes(raw) ? [{ turn, said: raw, nodes: item.nodes, how: item.kind, sure }] : [];
  };

  const intent = said.locale && said.locale !== 'ko' ? parseIntent(normalized, said.locale) : undefined;
  const references = intent?.kind === 'connect' ? [intent.from, intent.to].filter(({ type }) => type === 'point') : [];
  if (references.length) {
    const eligible = preferred(items.filter(item => item.kind !== 'select' || item.from >= said.from - BEFORE));
    const matched = references.length === words.length ? timedPointing({ ...said, text: normalized }, eligible) : undefined;
    if (matched) return matched.flatMap(({ item }, i) => pair(words[i], item, true));

    // For a connection, certainty is all or nothing. Keep unresolved gestures available for clarification.
    const hints = tentativePoints(items, words.length, false);
    if (hints.length > 1) return hints.flatMap((item, i) => pair(words[i], item, false));
    const [first] = preferred(items);
    const nodes = [...new Set(items.flatMap(item => item.nodes))].slice(0, CONTEXT_LIMITS.focus);
    return first ? pair(words[0], { ...first, nodes }, false) : [];
  }

  const recognised = (said.words ?? []).flatMap(word => {
    const found = (!said.locale || said.locale === 'ko') && determiner.includes(word.text) ? [word.text] : mentions(word.text, said.locale);
    const exact = found.length === 1 && !word.about && word.from < word.to && word.from >= said.from && word.to <= said.to;
    return found.map(mention => ({ mention, time: exact ? word : undefined }));
  });
  const aligned = recognised.length === words.length && recognised.every(({ mention }, i) => mention.toLowerCase() === words[i].toLowerCase());
  const timings = aligned ? recognised.map(({ time }) => time) : [];
  const tentative = tentativePoints(items, words.length, talkOnly && !timings.some(Boolean));
  return words.flatMap((mention, i) => {
    const word = timings[i];
    const match = word ? timedPoint(items, word, timings) : undefined;
    const item = word ? match?.item : tentative[i];
    return item ? pair(mention, item, match?.sure ?? false) : [];
  });
}
