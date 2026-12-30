import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOps, normalizeEdge, normalizeNode } from './ops.ts';
import { blanksOf, compilePrompt, gatherPrompts, readPrompt, writePrompt, type PromptPiece } from './prompt.ts';
import { runView } from './runView.ts';
import type { FlowDoc, Op } from './types.ts';

const outline = (list: PromptPiece[]): unknown[] => list.map((piece) => piece.kids ? [piece.title, outline(piece.kids)] : piece.title + '=' + piece.text);
const back = (text: string) => assert.equal(writePrompt(readPrompt(text)), text);
/** The text as a board, without places. */
function board(text: string, more: Op[] = []): FlowDoc {
  const read = readPrompt(text), ops: Op[] = [{ op: 'node.add', node: { id: 'all', kind: 'group', title: '글', part: { at: 0, lead: '', tail: read.tail, ...(read.form === 'json' && { json: 'value' as const }) } } }];
  let n = 0;
  const walk = (list: PromptPiece[], group: string) => list.forEach((piece, order) => { const id = 'p' + n++; ops.push({ op: 'node.add', node: { id, group, order, title: piece.title, part: piece.part, ...(piece.kids ? { kind: 'group' as const } : { kind: 'note' as const, answer: piece.text }) } }); if (piece.kids) walk(piece.kids, id); });
  walk(read.pieces, 'all');
  return applyOps({ flow: { id: 'f', title: 't', layout: 'LR', rev: 1, mode: 'concept', brainstorm: true, created_at: '', updated_at: '' }, nodes: [], edges: [] }, [...ops, ...more]);
}

const poster = '# Poster\n\nA calm harbor at dawn. Shot on 50mm, f/2.8.\n\n## Light\n- Key: warm side light\n- Fill:\n  - soft, low\n  - no neon\n\n[Colors]\nmuted blue, sand, cream, one red accent\n\nLIGHTING NOTES\nKeep it natural.\n\n---\nNegative: text, logos\n';
test('글의 제목과 목록, 이름표대로 나누고, 다시 합치면 한 글자도 다르지 않다', () => {
  back(poster);
  assert.deepEqual(outline(readPrompt(poster).pieces), [['Poster', ['A calm harbor at dawn=A calm harbor at dawn.', 'Shot on 50mm, f/2.8=Shot on 50mm, f/2.8.',
    ['Light', ['Key=warm side light', ['Fill', ['soft, low=soft, low', 'no neon=no neon']], ['Colors', [['muted blue, sand, cream…', ['muted blue=muted blue,', 'sand=sand,', 'cream=cream,', 'one red accent=one red accent']]]], ['Lighting notes', ['Keep it natural=Keep it natural.', 'Negative=text, logos']]]]]]]);
  for (const text of ['', 'one', '\n\n  spaced\n\n', '1. A: b\n2. C\n   more', '<role>\nYou are kind.\n<rule>Be brief.</rule>\n</role>\n', '\x60\x60\x60js\nlet a = 1;\n\x60\x60\x60\nafter', '【구도】정면, 가깝게\n【색】따뜻하게', 'a\n\n***\n\nb', 'Say 3.5 or 1,000. Then e.g. this one. Done!']) back(text);
});
test('JSON은 열쇠대로 나누고, 고친 값과 끈 값이 있어도 바른 JSON으로 돌아온다', () => {
  const text = '{\n  "camera": { "lens": "85mm", "f": 1.4 },\n  "tags": ["a \\"b\\"", "c"],\n  "note": "One thing. Another thing."\n}\n';
  back(text);
  const doc = board(text), by = (title: string) => doc.nodes.find((node) => node.title === title)!;
  assert.deepEqual(JSON.parse(compilePrompt(doc, 'all')), JSON.parse(text));
  const next = applyOps(doc, [{ op: 'node.update', id: by('Lens').id, set: { answer: '35mm "wide"' } }, { op: 'node.update', id: by('Tags').id, set: { part: { ...by('Tags').part!, off: true } } }, { op: 'node.update', id: by('F').id, set: { answer: 'wide open' } },
    { op: 'node.add', node: { id: 'new', kind: 'note', title: 'Film', answer: 'Portra', group: by('Camera').id, order: 9 } }]);
  assert.deepEqual(JSON.parse(compilePrompt(next, 'all')), { camera: { lens: '35mm "wide"', f: 'wide open', Film: 'Portra' }, note: 'One thing. Another thing.' });
  back('{"a": "{argument name="mood" default="calm"} sea", "n": [1, true, null]}');
});
test('고치고, 끄고, 더한 것이 글에 그대로 담기고 다른 묶음으로 옮겨도 글의 순서는 남는다', () => {
  const doc = board(poster), by = (title: string) => doc.nodes.find((node) => node.title === title)!;
  assert.equal(compilePrompt(doc, 'all'), poster.trim());
  const next = applyOps(doc, [{ op: 'node.update', id: by('Key').id, set: { answer: 'cold top light', group: by('Colors').id } }, { op: 'node.update', id: by('no neon').id, set: { part: { ...by('no neon').part!, off: true } } }, { op: 'node.add', node: { id: 'x', kind: 'note', title: 'Haze', answer: 'thin', group: by('Light').id, order: 99 } }]);
  assert.equal(compilePrompt(next, 'all'), poster.trim().replace('warm side light', 'cold top light').replace('\n  - no neon', '').replace('Negative: text, logos', 'Negative: text, logos\n- Haze: thin'));
});
test('빈칸은 여러 표기를 알아보고, 채운 값이 쓰인 곳마다 들어간다', () => {
  assert.deepEqual(blanksOf('{argument name="city name" default="Seoul"} {{ mood }} \x24{size} [SUBJECT] {x y} [insert logo here] f(x) [1]').map((b) => [b.name, b.value]), [['City name', 'Seoul'], ['Mood', ''], ['Size', ''], ['Subject', ''], ['X y', ''], ['Insert logo here', '']]);
  const doc = board('A map of [CITY]. Label it [CITY].', [{ op: 'node.add', node: { id: 'v', kind: 'note', title: 'City', answer: 'Busan', group: 'all', part: { at: -1, lead: '', fills: 'City', marks: ['[CITY]'] } } }]);
  assert.equal(compilePrompt(doc, 'all'), 'A map of Busan. Label it Busan.');
});
test('실행할 때는 묶음 하나가 글 전체를 넘기고, 밖으로 이어진 조각은 제 값만 넘긴다', () => {
  const doc = board(poster), piece = doc.nodes.find((node) => node.title === 'Key')!;
  const wired = { ...doc, flow: { ...doc.flow, edge_types: [{ id: 'match', name: '', description: '', exec: false, style: {} }] },
    nodes: [...doc.nodes, normalizeNode({ id: 'out', kind: 'agent', agent: 'codex', title: '만들기' }), normalizeNode({ id: 'light', kind: 'agent', agent: 'codex', title: '빛' })],
    edges: [normalizeEdge({ id: 'a', source: 'all', target: 'out' }), normalizeEdge({ id: 'b', source: piece.id, target: 'light' }), normalizeEdge({ id: 'c', source: piece.id, target: 'p1', type: 'match' })] };
  const view = runView(wired);
  assert.deepEqual(view.nodes.filter((node) => node.kind === 'gate').map((node) => [node.id, node.answer]), [['all', poster.trim()], [piece.id, 'warm side light']]);
  assert.deepEqual(view.nodes.filter((node) => !['start', 'end'].includes(node.kind)).length, 4);
  assert.equal(gatherPrompts({ ...wired, nodes: wired.nodes.filter((node) => !node.part) }).nodes.length, 2);
});
test('20만 자가 넘는 글도 바로 읽고 그대로 되돌린다', () => {
  const text = '# Spec\n' + Array.from({ length: 3000 }, (_, i) => '## Part ' + i + '\n\n- Rule: value ' + i + '\n  - sub a\n  - sub b\n\nSome prose here. And more.\n').join(''), at = performance.now();
  back(text);
  assert.ok(performance.now() - at < 2000);
});
