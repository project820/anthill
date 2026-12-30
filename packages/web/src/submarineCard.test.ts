import assert from 'node:assert/strict';
import test from 'node:test';
import { cardButton, cardPress, READ } from './submarineCard.ts';

const a = { turn: '1:2', id: 'A' }, b = { turn: '1:3', id: 'B' };
function made() { let clock = 1000; const press = cardPress(() => clock); return { press, later: (ms: number) => { clock += ms; } }; }

test('a press counts for the card it began on', () => {
  const t = made();
  t.press.show(a); t.later(READ);
  t.press.down(a);
  assert.equal(t.press.up(a, true), true);
  assert.equal(t.press.up(a, true), false, 'let go twice, pressed once');
});

test('the card changed between pressing and letting go: neither the old one nor the new one is meant', () => {
  const t = made();
  t.press.show(a); t.later(5000);
  t.press.down(a);
  t.press.show(b); t.later(5000);
  assert.equal(t.press.up(b, true), false);
  t.press.down(b);
  assert.equal(t.press.up(b, true), true, 'pressed anew after looking');
});

test('a card that has only just come was not read yet, so a press on its way to the last one does not count', () => {
  const t = made();
  t.press.show(a); t.later(5000);
  t.press.show(b); t.later(READ - 1);
  for (const pointer of [true, false]) { t.press.down(b); assert.equal(t.press.up(b, pointer), false); }
  t.later(1);
  assert.equal(t.press.up(b, false), true, 'with the keyboard there is no pointer that went down');
});

test('a stop takes the card away, also under a finger that is still down', () => {
  const t = made();
  t.press.show(a); t.later(5000);
  t.press.down(a);
  t.press.show(undefined);
  assert.equal(t.press.up(a, true), false);
  assert.equal(t.press.up(a, false), false);
});

test('the same card after a stop is another one', () => {
  const t = made();
  t.press.show(a); t.later(5000);
  t.press.down(a);
  t.press.show({ ...a, turn: '1:9' }); t.later(5000);
  assert.equal(t.press.up({ ...a, turn: '1:9' }, true), false);
});

test('drawn anew under the finger, the button of the new card saves neither', () => {
  const t = made(), saved: (string | undefined)[] = [];
  let changed = 0;
  const button = (card: typeof a) => { t.press.show(card); return cardButton(t.press, card, ({ id }) => saved.push(id), () => { changed++; }); };
  const first = button(a);
  t.later(5000);
  first.onPointerDown();
  const second = button(b);
  t.later(5000);
  second.onClick({ detail: 1 });
  assert.deepEqual([saved, changed], [[], 1]);
  second.onPointerDown(); second.onClick({ detail: 1 });
  assert.deepEqual([saved, changed], [['B'], 1]);
  // A double click on one card does not run on into the one that follows it.
  const third = button({ turn: '1:4', id: 'C' });
  t.later(200);
  third.onPointerDown(); third.onClick({ detail: 2 });
  assert.deepEqual([saved, changed], [['B'], 2]);
});
