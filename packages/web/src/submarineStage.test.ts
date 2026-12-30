import assert from 'node:assert/strict';
import test from 'node:test';
import { allInView, intoView, ringed } from './submarineRing.ts';

const box = (x: number, y: number) => ({ x: x - 50, y: y - 20, width: 100, height: 40 });
const none = () => false;

test('a flat circle takes everything it goes around, and nothing above or below it', () => {
  const placed = new Map([['left', box(-150, 0)], ['middle', box(0, 0)], ['right', box(150, 0)], ['above', box(0, -100)], ['below', box(0, 100)]]);
  assert.deepEqual(ringed(placed, { x: 0, y: 0 }, { rx: 210, ry: 60 }, none), ['left', 'middle', 'right']);
  // The same line of nodes, standing up.
  const upright = new Map([['top', box(0, -150)], ['middle', box(0, 0)], ['bottom', box(0, 150)], ['beside', box(100, 0)]]);
  assert.deepEqual(ringed(upright, { x: 0, y: 0 }, { rx: 60, ry: 210 }, none), ['top', 'middle', 'bottom']);
});

test('groups are left out, and a circle without a size takes nothing', () => {
  const placed = new Map([['group', box(0, 0)], ['node', box(10, 0)]]);
  assert.deepEqual(ringed(placed, { x: 0, y: 0 }, { rx: 80, ry: 80 }, (id) => id === 'group'), ['node']);
  assert.deepEqual(ringed(placed, { x: 0, y: 0 }, { rx: 0, ry: 0 }, none), []);
});

test('the view moves only as far as it takes to show a node above the panel', () => {
  const frame = { width: 1000, height: 800 }, size = { width: 200, height: 80 };
  assert.deepEqual(intoView({ x: 300, y: 300, ...size }, frame, 260), { x: 0, y: 0 });
  assert.deepEqual(intoView({ x: 900, y: 500, ...size }, frame, 260), { x: -124, y: -40 });
  assert.deepEqual(intoView({ x: -50, y: 10, ...size }, frame, 260), { x: 74, y: 54 });
  // Too large to fit: its start is shown.
  assert.equal(intoView({ x: 100, y: 300, width: 1200, height: 80 }, frame, 260).x, -76);
});

test('a preview and both of its neighbours fit above the bar, however low the window', () => {
  const size = { width: 170, height: 100 }, boxes = [0, 250, 500].map((x) => ({ x, y: 40, ...size }));
  const still = { x: 100, y: 100, zoom: 1 };
  assert.deepEqual(allInView(boxes, still, { width: 1200, height: 800 }, 300, .35), still, 'nothing moves when all is in sight');
  for (const [frame, below] of [[{ width: 1280, height: 640 }, 420], [{ width: 1280, height: 440 }, 300], [{ width: 600, height: 700 }, 400]] as const) {
    const { x, y, zoom } = allInView(boxes, { x: 700, y: 300, zoom: 1.2 }, frame, below, .35);
    for (const box of boxes) assert.ok(x + box.x * zoom >= 23.9 && x + (box.x + box.width) * zoom <= frame.width - 23.9 && y + box.y * zoom >= 63.9 && y + (box.y + box.height) * zoom <= frame.height - below + .1, JSON.stringify({ frame, x, y, zoom }));
  }
  assert.equal(allInView(boxes, still, { width: 200, height: 200 }, 100, .35).zoom, .35, 'never too small to read');
});
