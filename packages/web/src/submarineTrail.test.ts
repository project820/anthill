import assert from 'node:assert/strict';
import test from 'node:test';
import { createTrail } from './submarineTrail.ts';
import { hovers } from './submarineTurn.ts';

const spot = (t: number, node: string | null, more = {}) => ({ t, node, board: 'b', camera: 1, ...more });
const marks = (samples: { node: string | null; t: number }[]) => samples.filter((s) => s.node).map((s) => ({ kind: 'hover' as const, board: 'b', from: s.t, to: s.t, nodes: [s.node!] }));

test('what was said is matched with where the wand was while it was said, and little more', () => {
  const trail = createTrail(marks);
  trail.move(spot(1000, 'old'));
  trail.move(spot(9000, 'before'));
  trail.move(spot(10500, 'during'));
  trail.move(spot(13400, 'after'));
  trail.move(spot(20000, 'late'));
  assert.deepEqual(trail.spoken(10000, 12000).map((p) => p.nodes[0]), ['before', 'during', 'after']);
});

test('a node picked long ago counts for speech only when nothing was pointed at', () => {
  const trail = createTrail(marks);
  trail.select('b', 'picked', 100);
  assert.deepEqual(trail.spoken(10000, 11000).map((p) => [p.kind, p.nodes[0]]), [['select', 'picked']]);
  trail.move(spot(10500, 'other'));
  assert.deepEqual(trail.spoken(10000, 11000).map((p) => [p.kind, p.nodes[0]]), [['hover', 'other']]);
});

test('typed words mean the picked node, whatever the mouse crossed on its way to the field', () => {
  const trail = createTrail(marks);
  trail.select('b', 'picked', 1000);
  trail.move(spot(1500, 'crossed'));
  assert.deepEqual(trail.typed(3000).map((p) => [p.kind, p.nodes[0]]), [['select', 'picked']]);
  trail.select('b', null, 3500);
  assert.deepEqual(trail.typed(4000).map((p) => p.nodes[0]), ['crossed'], 'without a picked node the last one rested on');
});

test('a node only crossed while leaving the board is not what typed words mean', () => {
  const trail = createTrail((samples) => hovers(samples, 9000));
  trail.move(spot(1000, 'meant'));
  trail.move(spot(1800, null));
  trail.move(spot(1900, 'crossed'));
  trail.move(spot(2000, null));
  assert.deepEqual(trail.typed(9000).map((p) => p.nodes[0]), ['meant']);
});

test('a circle drawn after picking a node is the newer answer', () => {
  const trail = createTrail(marks);
  trail.select('b', 'picked', 1000);
  trail.circle({ kind: 'circle', board: 'b', from: 2000, to: 2500, nodes: ['ringed'] });
  assert.deepEqual(trail.typed(3000).map((p) => [p.kind, p.nodes[0]]), [['circle', 'ringed']]);
});

test('nothing is kept once the trail is cleared, and the memory has an end', () => {
  const trail = createTrail(marks);
  for (let t = 0; t < 400_000; t += 16) trail.move(spot(t, 'n'));
  assert.ok(trail.size() < 4000);
  trail.clear();
  assert.equal(trail.size(), 0);
  assert.deepEqual(trail.typed(400_000), []);
});

test('a node that is still picked is meant however long ago it was clicked', () => {
  const trail = createTrail(() => []);
  trail.select('b', 'a', 1000);
  assert.deepEqual(trail.spoken(60_000, 62_000).map(({ kind, nodes, to }) => [kind, nodes[0], to]), [['select', 'a', 62_000]]);
  trail.select('b', null, 63_000);
  assert.deepEqual(trail.spoken(64_000, 65_000), []);
});
