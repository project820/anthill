import assert from 'node:assert/strict';
import test from 'node:test';
import { silenceKey, watchWriting } from './submarineKeys.ts';

function made() {
  const host = new EventTarget(), heard: string[] = [];
  let busy = true, cancels = 0;
  const off = silenceKey(host as unknown as Window, () => busy, () => { cancels++; busy = false; });
  for (const type of ['keydown', 'keyup', 'beforeinput']) host.addEventListener(type, () => heard.push(type), true);
  const send = (type: string, more: object = {}) => { const event = Object.assign(new Event(type, { cancelable: true }), { code: 'Space', ...more }); host.dispatchEvent(event); return event.defaultPrevented; };
  return { send, heard, off, cancels: () => cancels, busy: (value: boolean) => { busy = value; } };
}

test('Space while it listens turns the microphone off and never presses the button that has the focus', () => {
  const t = made();
  assert.equal(t.send('keydown'), true);
  assert.equal(t.cancels(), 1);
  // Held down, and let go: a button is pressed by the release.
  assert.equal(t.send('keydown', { repeat: true }), true);
  assert.equal(t.send('beforeinput', { code: undefined, data: ' ' }), true);
  assert.equal(t.send('keyup'), true);
  assert.equal(t.cancels(), 1);
  assert.deepEqual(t.heard, []);
});

test('Space means what it always did once the microphone is off', () => {
  const t = made();
  t.busy(false);
  assert.equal(t.send('keydown'), false);
  assert.equal(t.send('keyup'), false);
  t.busy(true);
  for (const more of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }, { code: 'KeyA' }]) assert.equal(t.send('keydown', more), false);
  t.off();
  assert.equal(t.send('keydown'), false);
  assert.equal(t.cancels(), 0);
});

test('in a text field Space writes a space, because the microphone is on all the time', () => {
  const t = made(), field = { closest: (selector: string) => /textarea/.test(selector) ? field : null };
  assert.equal(t.send('keydown', { composedPath: () => [field] }), false);
  assert.equal(t.cancels(), 0);
  assert.equal(t.send('keydown', { composedPath: () => [{ closest: () => null }] }), true);
  assert.equal(t.cancels(), 1);
});

test('a picked node waits for its new name in a hidden field, and there Space still turns the microphone off', () => {
  const t = made(), waiting = { closest: (selector: string) => /textarea/.test(selector) ? waiting : null, matches: (selector: string) => selector === '[data-title-ready]' };
  assert.equal(t.send('keydown', { composedPath: () => [waiting] }), true);
  assert.equal(t.cancels(), 1);
});

test('a field counts as being written in from the first letter until it is left, sent or saved', () => {
  const host = new EventTarget(), page = { activeElement: undefined as unknown };
  const field = (canvas: boolean) => {
    const el = { value: '', ready: false, closest: (selector: string) => selector === '.canvas' ? canvas ? el : null : /textarea/.test(selector) ? el : null, matches: () => el.ready };
    return el;
  };
  const { writing, off } = watchWriting(Object.assign(host, { document: page }) as unknown as Window);
  const input = (el: object) => host.dispatchEvent(Object.assign(new Event('input'), { composedPath: () => [el] }));
  const chat = field(false), title = field(true);
  page.activeElement = chat; chat.value = '어제 쓴 글';
  assert.equal(writing(), false, 'only looked at');
  chat.value = '어제 쓴 글과'; input(chat);
  assert.equal(writing(), true);
  chat.value = '';
  assert.equal(writing(), false, 'sent');
  page.activeElement = title; title.value = '예'; input(title);
  assert.equal(writing(), true);
  title.value = '';
  assert.equal(writing(), true, 'a name that was cleared to be written anew');
  title.ready = true;
  assert.equal(writing(), false, 'saved');
  title.ready = false; page.activeElement = null;
  assert.equal(writing(), false);
  off();
});
