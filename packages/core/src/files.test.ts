import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyOps, checkedControl, checkedFiles, checkedPresets, controlSays, itemsOf, lint, normalizeEdge, normalizeNode, runView, type FlowDoc, type FileRef } from './index.ts';

const file = (n: number, name = n + '.png'): FileRef => ({ id: String(n).repeat(64).slice(0, 64), name, type: 'image/png', size: 10, reads: 'picture' });
const board = (nodes: Parameters<typeof normalizeNode>[0][], lines: [string, string][]): FlowDoc => ({
  flow: { id: 'f', title: '', layout: 'LR', rev: 1, mode: 'concept', brainstorm: true, arrange: 'free', created_at: '', updated_at: '' },
  nodes: nodes.map(normalizeNode), edges: lines.map(([source, target]) => normalizeEdge({ id: source + target, source, target })) });

test('파일은 이 서버가 받은 것만 노드에 붙고, 이름에 경로나 방향 문자가 남지 않는다', () => {
  assert.equal(checkedFiles([{ ...file(1), id: '../etc/passwd' }]), undefined);
  assert.equal(checkedFiles([{ ...file(1), reads: 'run' }]), undefined);
  assert.equal(checkedFiles([{ ...file(1), name: '../a/\u202egnp.exe' }])![0].name, '.. a gnp.exe');
  const doc = applyOps(board([{ id: 'a', kind: 'note', answer: '' }], []), [{ op: 'node.update', id: 'a', set: { files: [file(1)] } }]);
  assert.equal(doc.nodes[0].files!.length, 1);
  assert.throws(() => applyOps(doc, [{ op: 'node.update', id: 'a', set: { files: [{ id: 'x' }] as never } }]));
  assert.equal(applyOps(doc, [{ op: 'node.update', id: 'a', set: { files: null } }]).nodes[0].files, undefined);
});
test('파일만 여럿이면 그 파일들이 항목이고, 글이 있으면 글이 먼저다', () => {
  assert.deepEqual(itemsOf({ answer: '', files: [file(1), file(2)] }).map((one) => [one.title, one.file?.[0]]), [['1.png', '1'], ['2.png', '2']]);
  assert.equal(itemsOf({ answer: '1. 가\n2. 나\n3. 다', files: [file(1), file(2)] }).length, 3);
});
test('고르기와 정도는 정해진 문장으로 말한다', () => {
  const pick = checkedControl({ kind: 'pick', options: [{ name: '밤', text: 'at night' }, { name: '낮' }, { name: '' }], picked: [0, 1, 9] })!;
  assert.equal(controlSays(pick), 'at night');
  assert.equal(controlSays(checkedControl({ ...pick, each: true, picked: [1, 0] })!), '1. 낮\n2. at night');
  const scale = checkedControl({ kind: 'scale', min: 0, max: 100, step: 5, value: 87, levels: [{ from: 80, text: 'heavy' }, { from: 0, text: 'none' }] })!;
  assert.equal(controlSays(scale), 'heavy');
  assert.equal(scale.kind === 'scale' && scale.value, 85);
  assert.equal(checkedControl({ kind: 'scale', min: 5, max: 5 }), undefined);
  assert.deepEqual(checkedPresets([{ id: 'p', name: '옛것', values: { a: { picked: [0, 1] }, b: { picked: [] } } }])![0].values, { a: {}, b: { picked: [] } });
  assert.deepEqual(checkedPresets([{ id: 'p', name: '밤', values: { a: { picked: ['낮', 1], run: ['rm'] } } }, { name: '이름만' }]), [{ id: 'p', name: '밤', values: { a: { picked: ['낮'] } } }]);
});
test('그룹에서 나가는 선 하나로 그 안에 적은 것이 모두 넘어간다', () => {
  const doc = board([{ id: 'g', kind: 'group' }, { id: 'a', kind: 'note', answer: '가', group: 'g' }, { id: 'b', kind: 'note', answer: '', group: 'g', control: { kind: 'text', optional: true } }, { id: 'c', kind: 'note', answer: '다', group: 'g' }, { id: 'memo', kind: 'note', group: 'g' }, { id: 'do', kind: 'agent', agent: 'codex' }, { id: 'also', kind: 'agent', agent: 'codex' }], [['g', 'do'], ['a', 'also']]);
  const view = runView(doc);
  assert.deepEqual(view.edges.filter((edge) => edge.target === 'do').map((edge) => edge.source).sort(), ['a', 'b', 'c']);
  assert.deepEqual(view.edges.filter((edge) => edge.target === 'also').map((edge) => edge.source), ['a']);
  assert.deepEqual(lint(view).issues.filter((issue) => issue.level === 'error'), []);
  // 비워 두면 안 되는 자리는 실행 전에 알린다.
  assert.ok(lint(runView(applyOps(doc, [{ op: 'node.update', id: 'b', set: { control: { kind: 'file' } } }]))).issues.some((issue) => issue.code === 'empty_answer'));
});
test('고른 것과 하는 말은 서버에서도 늘 같고, 보기가 바뀌어도 프리셋은 이름으로 찾는다', () => {
  const doc = applyOps(board([{ id: 'a', kind: 'note', answer: '50' }], []), [{ op: 'node.update', id: 'a', set: { answer: '50', control: { kind: 'scale', min: 60, max: 100, step: 5, value: 50 } } }]);
  assert.equal(doc.nodes[0].answer, '60');
});
test('입력이 없는 예전 그룹의 메모는 실행에 끼어들지 않는다', () => {
  const view = runView(board([{ id: 'g', kind: 'group' }, { id: 'memo', kind: 'note', answer: '메모', group: 'g' }, { id: 'a', kind: 'agent', agent: 'codex', group: 'g' }, { id: 'b', kind: 'agent', agent: 'codex' }], [['g', 'b']]));
  assert.deepEqual(view.edges.filter((edge) => edge.target === 'b').map((edge) => edge.source), ['a']);
});
