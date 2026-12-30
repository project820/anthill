import assert from 'node:assert/strict';
import test from 'node:test';
import { watchHand } from './submarineHand.ts';
import { createSubmarineLock } from './submarineLock.ts';

function made() {
  const host = new EventTarget(), panel = { closest: () => ({}) }, board = { closest: () => null };
  const hand = watchHand(host as unknown as Window);
  const send = (type: string, at: number, more: object = {}, on: object = board) => {
    const event = Object.assign(new Event(type), { pointerId: 1, clientX: 0, clientY: 0, buttons: type === 'pointerup' ? 0 : 1, composedPath: () => [on], ...more });
    Object.defineProperty(event, 'timeStamp', { value: at });
    host.dispatchEvent(event);
  };
  return { hand, send, panel };
}

test('a drag is known while it lasts, and which words fell into it afterwards', () => {
  const t = made();
  assert.equal(t.hand.held(), false);
  t.send('pointerdown', 1000);
  assert.equal(t.hand.held(), true, 'it may become a drag any moment');
  t.send('pointermove', 1200, { clientX: 40 });
  t.send('pointerup', 3000, { clientX: 90 });
  assert.equal(t.hand.held(), false);
  assert.equal(t.hand.during(500, 900), false);
  assert.equal(t.hand.during(500, 1500), true, 'begun before the drag and ended in it');
  assert.equal(t.hand.during(1500, 2000), true);
  assert.equal(t.hand.during(2900, 4000), true, 'begun in it');
  assert.equal(t.hand.during(3100, 4000), false);
});

test('clicking a node or moving the mouse over it is pointing', () => {
  const t = made();
  t.send('pointermove', 500, { clientX: 300, buttons: 0 });
  t.send('pointerdown', 1000); t.send('pointermove', 1020, { clientX: 2, clientY: 1 }); t.send('pointerup', 1080);
  assert.equal(t.hand.held(), false);
  assert.equal(t.hand.during(0, 2000), false);
});

test('the panel of Submarine is no part of the board', () => {
  const t = made();
  t.send('pointerdown', 1000, {}, t.panel); t.send('pointermove', 1100, { clientX: 90 });
  assert.equal(t.hand.held(), false);
  assert.equal(t.hand.during(900, 2000), false);
});

test('a drag whose end went by unseen does not last for ever', () => {
  const t = made();
  t.send('pointerdown', 1000); t.send('pointermove', 1100, { clientX: 90 });
  t.send('pointermove', 5000, { clientX: 200, buttons: 0 });
  assert.equal(t.hand.held(), false);
  assert.equal(t.hand.during(1500, 2000), true);
  t.send('pointerdown', 6000); t.send('pointermove', 6100, { clientX: 90 }); t.send('blur', 6200);
  assert.equal(t.hand.held(), false);
});

test('something dragged out of a list goes on after the browser has taken the pointer', () => {
  const t = made();
  t.send('pointerdown', 1000); t.send('dragstart', 1100); t.send('pointercancel', 1110);
  assert.equal(t.hand.held(), true);
  t.send('dragend', 2000);
  assert.equal(t.hand.held(), false);
  assert.equal(t.hand.during(1500, 1600), true);
});

test('together with the real lock: a drag from before it counts, a press that it holds back does not', () => {
  const keys: string[] = [], host = Object.assign(new EventTarget(), { document: { activeElement: null, documentElement: { dataset: {} }, querySelector: () => null } });
  host.addEventListener('keydown', (event) => { keys.push((event as KeyboardEvent).code); });
  const lock = createSubmarineLock(host as unknown as Window), hand = watchHand(host as unknown as Window);
  const send = (type: string, more: object = {}) => host.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { pointerId: 1, clientX: 0, clientY: 0, buttons: 1, composedPath: () => [{ closest: () => null, parentElement: null }], ...more }));
  send('pointerdown'); send('pointermove', { clientX: 50 });
  assert.equal(hand.held(), true);
  assert.equal(lock.phase, 'idle');
  // What speech would do if it did not ask first: the drag is given up.
  lock.set('working', 't1');
  assert.deepEqual(keys, ['Escape']);
  lock.set('idle', '');
  send('pointerup', { buttons: 0 });
  assert.equal(hand.held(), false);
  lock.set('working', 't2');
  send('pointerdown');
  assert.equal(hand.held(), false, 'the board is not in the hand of the user');
  hand.off(); lock.destroy();
});
