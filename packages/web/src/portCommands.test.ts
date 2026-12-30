/// <reference types="node" />
import { sampleContactFlow } from '../../core/src/sample.fixture.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appLocales, templateDoc, templates, applyOps, executableDoc, normalizeEdge, normalizeNode, type FlowDoc, type FlowEdge, type FlowNode, type Op } from '@aflow/core';
import { edgePort, measure } from './diagram.ts';
import { borderPlaces } from './wirePaths.ts';
import {
  asWritten,
  canAddPort, changePort, editorPorts, portAttachments, type PortCommand,
} from './portCommands.ts';

type NodeData = Partial<FlowNode> & { id: string };
type EdgeData = Partial<FlowEdge> & Pick<FlowEdge, 'id' | 'source' | 'target'>;
const port = (id: string, when?: string) => ({ id, label: id, ...(when ? { when } : {}) });
function board(nodes: NodeData[], edges: EdgeData[] = []): FlowDoc {
  return { flow: { ...sampleContactFlow().flow, mode: 'concept' }, nodes: nodes.map(normalizeNode), edges: edges.map(normalizeEdge) };
}
function ops(result: PortCommand): Op[] {
  assert.ok(result.ops, result.error);
  return result.ops;
}

test('먼저 선언한 포트가 암묵 기본 포트를 이어받고 선과 원문을 그대로 둔다', () => {
  const doc = board([{ id: 'root', body: '원문 참조', pinned: true }, { id: 'peer' }], [
    { id: 'implicit', source: 'root', target: 'peer', label: '원래 연결', description: '설명' },
    { id: 'explicit', source: 'root', source_port: 'out', target: 'peer', when: '통과', style: { width: 3 } },
  ]);
  const saved = applyOps(doc, ops(changePort(doc, 'root', 'outputs', { kind: 'add' })));
  const next = saved.nodes[0].outputs![0].id;
  assert.equal(edgePort(saved, saved.edges[0], 'source').id, next);
  assert.deepEqual(saved.edges, [doc.edges[0], { ...doc.edges[1], source_port: next }]);
  assert.deepEqual(saved.nodes[0], { ...doc.nodes[0], outputs: saved.nodes[0].outputs });
  assert.equal(doc.nodes[0].outputs, undefined);
  assert.equal(doc.edges[1].source_port, 'out');
});

test('이름과 순서를 바꿔도 기존 암묵 선과 지정 선을 이전 포트에 둔다', () => {
  const doc = board([
    { id: 'g', kind: 'group', collapsed: true, inputs: [{ ...port('first'), required: true, schema: { type: 'string' } }, port('second')] },
    { id: 'outside' }, { id: 'child', group: 'g' },
  ], [
    { id: 'outside-implicit', source: 'outside', target: 'g', when: '승인' },
    { id: 'outside-explicit', source: 'outside', target: 'g', target_port: 'first' },
    { id: 'inside-implicit', source: 'g', target: 'child' },
    { id: 'different', source: 'g', source_port: 'second', target: 'child' },
  ]);
  const renamed = applyOps(doc, ops(changePort(doc, 'g', 'inputs', { kind: 'rename', id: 'first', label: '긴 한글 포트 이름' })));
  assert.deepEqual(renamed.edges, doc.edges);
  const saved = applyOps(renamed, ops(changePort(renamed, 'g', 'inputs', { kind: 'move', id: 'second', by: -1 })));
  assert.deepEqual(saved.nodes[0].inputs, [port('second'), { ...doc.nodes[0].inputs![0], label: '긴 한글 포트 이름' }]);
  assert.deepEqual(saved.edges, [
    { ...doc.edges[0], target_port: 'first' }, doc.edges[1], { ...doc.edges[2], source_port: 'first' }, doc.edges[3],
  ]);
  assert.deepEqual(portAttachments(saved, saved.nodes[0], 'inputs', 'first').map(({ edge, face }) => [edge.id, face]), [
    ['outside-implicit', 'outer'], ['outside-explicit', 'outer'], ['inside-implicit', 'inner'],
  ]);
});

test('사용 중인 포트를 지우면 선택한 대체 포트로 양쪽 선을 함께 옮긴다', () => {
  const doc = board([
    { id: 'g', kind: 'group', outputs: [port('old'), port('next')], body: '원문과 기존 메시지', collapsed: true },
    { id: 'outside' }, { id: 'child', group: 'g' },
  ], [
    { id: 'outer', source: 'g', source_port: 'old', target: 'outside', label: '기존 선', relation: '근거' },
    { id: 'parallel', source: 'g', target: 'outside', when: '별도 조건' },
    { id: 'inner', source: 'child', target: 'g', target_port: 'old', description: '내부 설명' },
  ]);
  assert.match(changePort(doc, 'g', 'outputs', { kind: 'remove', id: 'old', replacement: 'in' }).error!, /이 방향/);
  const operations = ops(changePort(doc, 'g', 'outputs', { kind: 'remove', id: 'old', replacement: 'next' }));
  assert.ok(operations.every((op) => op.op === 'node.update' || op.op === 'edge.update'));
  const saved = applyOps(doc, operations);
  assert.deepEqual(saved.edges, [
    { ...doc.edges[0], source_port: 'next' }, doc.edges[1], { ...doc.edges[2], target_port: 'next' },
  ]);
  assert.deepEqual(saved.nodes[0], { ...doc.nodes[0], outputs: [port('next')] });
});

test('분기 포트에 상속된 조건은 마지막 포트를 기본 포트로 바꾼 뒤에도 유지한다', () => {
  const doc = board([{ id: 'd', kind: 'decision', outputs: [port('pass', '통과')] }, { id: 'peer' }], [
    { id: 'inherit', source: 'd', target: 'peer' }, { id: 'explicit', source: 'd', source_port: 'pass', target: 'peer', when: '별도' },
  ]);
  const saved = applyOps(doc, ops(changePort(doc, 'd', 'outputs', { kind: 'remove', id: 'pass', replacement: 'out' })));
  assert.deepEqual(editorPorts(saved.nodes[0], 'outputs'), [{ id: 'out', label: '기본 출력' }]);
  assert.deepEqual(saved.edges, [{ ...doc.edges[0], when: '통과' }, { ...doc.edges[1], source_port: 'out' }]);
  assert.deepEqual(executableDoc(saved).edges.map(({ id, when }) => [id, when]),
    executableDoc(doc).edges.map(({ id, when }) => [id, when]));
});

test('조건 없는 암묵 선을 조건이 생기는 포트로 옮기려면 삭제를 중단한다', () => {
  const doc = board([{ id: 'd', kind: 'approval', outputs: [port('all'), port('yes', 'approved')] }, { id: 'peer' }], [
    { id: 'open', source: 'd', target: 'peer' },
  ]);
  assert.match(changePort(doc, 'd', 'outputs', { kind: 'remove', id: 'all', replacement: 'yes' }).error!, /조건 없는 선/);
  const explicit = board(doc.nodes, [{ ...doc.edges[0], when: 'rejected' }]);
  const saved = applyOps(explicit, ops(changePort(explicit, 'd', 'outputs', { kind: 'remove', id: 'all', replacement: 'yes' })));
  assert.equal(saved.edges[0].when, 'rejected');
});

test('다른 연결에 영향 없이 빈 포트를 삭제하고 마지막에는 기본 포트를 표시한다', () => {
  const doc = board([{ id: 'a', inputs: [port('unused')] }, { id: 'b' }], [
    { id: 'other-side', source: 'a', target: 'b' },
  ]);
  const saved = applyOps(doc, ops(changePort(doc, 'a', 'inputs', { kind: 'remove', id: 'unused' })));
  assert.deepEqual(saved.edges, doc.edges);
  assert.deepEqual(editorPorts(saved.nodes[0], 'inputs'), [{ id: 'in', label: '기본 입력' }]);
});

test('연결점을 추가하면 이름을 받을 새 연결점이 생기고 기존 선은 그대로다', () => {
  const doc = board([{ id: 'a' }, { id: 'b' }], [{ id: 'e', source: 'a', target: 'b' }]);
  const added = changePort(doc, 'b', 'inputs', { kind: 'add' });
  const saved = applyOps(doc, ops(added));
  assert.deepEqual(saved.nodes[1].inputs!.map((item) => item.label), ['입력 1', '입력 2']);
  assert.equal(saved.nodes[1].inputs![1].id, added.id);
  assert.equal(edgePort(saved, saved.edges[0], 'target').id, saved.nodes[1].inputs![0].id);
  const first = applyOps(doc, ops(changePort(doc, 'a', 'inputs', { kind: 'add' })));
  assert.deepEqual(first.nodes[0].inputs, [{ id: 'in', label: '입력 1', labelLiteral: false }]);
  assert.deepEqual([canAddPort(doc.nodes[0], 'outputs'), canAddPort({ ...doc.nodes[0], kind: 'start' }, 'inputs')], [true, false]);
});

test('연결된 연결점을 지우면 선은 옆 연결점으로 옮겨가고, 겹치는 선만 하나로 합친다', () => {
  const doc = board([{ id: 'a' }, { id: 'b', inputs: [port('one'), port('two')] }, { id: 'c' }], [
    { id: 'ab1', source: 'a', target: 'b', target_port: 'one' }, { id: 'ab2', source: 'a', target: 'b', target_port: 'two' }, { id: 'cb', source: 'c', target: 'b', target_port: 'two' }]);
  const saved = applyOps(doc, ops(changePort(doc, 'b', 'inputs', { kind: 'remove', id: 'two' })));
  assert.deepEqual(saved.edges.map((edge) => [edge.id, edgePort(saved, edge, 'target').id]), [['ab1', 'one'], ['cb', 'one']]);
  const last = applyOps(saved, ops(changePort(saved, 'b', 'inputs', { kind: 'remove', id: 'one' })));
  assert.deepEqual([last.nodes[1].inputs, last.edges.length], [[], 2]);
});

test('분기의 출력은 결과값과 함께 늘고, 바뀌고, 사라진다', () => {
  const start = board([{ id: 'd', kind: 'decision', outcomes: ['예', '아니요'], outputs: [{ id: 'y', label: '예', when: '예' }, { id: 'n', label: '아니요', when: '아니요' }] }, { id: 'b' }],
    [{ id: 'e', source: 'd', source_port: 'n', target: 'b' }]);
  const added = applyOps(start, ops(changePort(start, 'd', 'outputs', { kind: 'add' })));
  assert.deepEqual(added.nodes[0].outcomes, ['예', '아니요', '결과 3']);
  const named = applyOps(added, ops(changePort(added, 'd', 'outputs', { kind: 'rename', id: 'n', label: '보류' })));
  assert.deepEqual([named.nodes[0].outcomes, named.nodes[0].outputs![1].when], [['예', '보류', '결과 3'], '보류']);
  const removed = applyOps(named, ops(changePort(named, 'd', 'outputs', { kind: 'remove', id: 'n' })));
  assert.deepEqual([removed.nodes[0].outcomes, removed.edges], [['예', '결과 3'], []]);
});

test('ID가 중복된 포트는 모호한 편집이나 연결을 거절한다', () => {
  const doc = board([{ id: 'a', outputs: [port('duplicate'), port('duplicate')] }, { id: 'b' }]);
  assert.match(changePort(doc, 'a', 'outputs', { kind: 'remove', id: 'duplicate' }).error!, /같은 ID/);
});

test('방금 추가한 연결점을 취소하면 추가하기 전으로 돌아간다', () => {
  const alone = board([{ id: 'a' }]), added = changePort(alone, 'a', 'inputs', { kind: 'add' }), now = applyOps(alone, ops(added));
  assert.deepEqual(applyOps(now, ops(changePort(now, 'a', 'inputs', { kind: 'cancel', id: added.id! }))).nodes[0].inputs, []);
  const doc = board([{ id: 'a' }, { id: 'b' }], [{ id: 'e', source: 'a', target: 'b' }]);
  const second = changePort(doc, 'b', 'inputs', { kind: 'add' }), two = applyOps(doc, ops(second)), back = applyOps(two, ops(changePort(two, 'b', 'inputs', { kind: 'cancel', id: second.id! })));
  assert.deepEqual([back.nodes[1].inputs, edgePort(back, back.edges[0], 'target').id], [[], 'in']);
  const named = board([{ id: 'a', inputs: [port('자료')] }]), more = changePort(named, 'a', 'inputs', { kind: 'add' }), both = applyOps(named, ops(more));
  assert.deepEqual(applyOps(both, ops(changePort(both, 'a', 'inputs', { kind: 'cancel', id: more.id! }))).nodes[0].inputs, [port('자료')]);
  const used = { ...both, edges: [normalizeEdge({ id: 'u', source: 'b', target: 'a', target_port: more.id })] };
  assert.deepEqual(changePort(used, 'a', 'inputs', { kind: 'cancel', id: more.id! }).ops, []);
});

test('추가한 뒤 다른 사람이 연결점을 바꿨으면 그대로 되돌릴 수 없다고 알린다', () => {
  const doc = board([{ id: 'a', inputs: [port('자료'), port('견적')] }]), added = ops(changePort(doc, 'a', 'inputs', { kind: 'add' })), now = applyOps(doc, added);
  assert.equal(asWritten(now, 'a', 'inputs', added), true);
  const renamed = applyOps(now, ops(changePort(now, 'a', 'inputs', { kind: 'rename', id: '자료', label: '원본' })));
  assert.equal(asWritten(renamed, 'a', 'inputs', added), false);
  const own = now.nodes[0].inputs![2].id;
  assert.equal(asWritten(renamed, 'a', 'inputs', added, own), true);
  const described = applyOps(now, [{ op: 'node.update', id: 'a', set: { inputs: now.nodes[0].inputs!.map((item) => item.id === own ? { ...item, description: '남이 쓴 설명' } : item) } }]);
  assert.equal(asWritten(described, 'a', 'inputs', added, own), false);
});

test('이름 없는 연결점 하나는 노드의 크기와 자리를 바꾸지 않는다', () => {
  const sole = { inputs: [{ id: 'in', label: '입력 1' }] };
  for (const extra of [{}, { kind: 'group' as const }, { kind: 'group' as const, collapsed: true }]) for (const layout of ['LR', 'TB'] as const) {
    const make = (more: object) => { const doc = board([{ id: 'g', title: '공장', ...extra, ...more }]); return { ...doc, flow: { ...doc.flow, layout } }; };
    const plain = make({}), lone = make(sole);
    assert.deepEqual(measure(lone).get('g'), measure(plain).get('g'));
    if (extra.kind) assert.deepEqual(borderPlaces(lone, lone.nodes[0]), borderPlaces(plain, plain.nodes[0]));
  }
});

test('renaming a localized template outcome updates its condition, never a separate rule value', () => {
  for (const locale of appLocales) {
    const doc = templates.map(t => templateDoc(t, {}, locale)).find(d => d.nodes.some(n => n.kind === 'decision'))!;
    const node = doc.nodes.find(n => n.kind === 'decision')!;
    const port = node.outputs![0], label = '검토 {0} • 取消訂單';
    const before = JSON.stringify(doc);
    assert.deepEqual(changePort(doc, node.id, 'outputs', { kind:'rename', id:port.id, label:port.label }).ops, []);
    const after = applyOps(doc, ops(changePort(doc, node.id, 'outputs', { kind:'rename', id:port.id, label })));
    const updated = after.nodes.find(n => n.id === node.id)!;
    assert.equal(updated.outputs![0].when, label);
    assert.equal(updated.outputs![0].label, label);
    assert.ok(updated.outcomes!.includes(label));
    assert.equal(updated.outcomes!.includes(port.when!),false);
    assert.deepEqual(after.edges.map(e=>[e.id,e.source,e.target]), doc.edges.map(e=>[e.id,e.source,e.target]));
    assert.equal(JSON.stringify(doc),before);
    const custom = board([{id:'d',kind:'decision',outcomes:['machine'], outputs:[{id:'p',when:'machine',label:'custom'}]}]);
    const edited = applyOps(custom, ops(changePort(custom,'d','outputs',{kind:'rename',id:'p',label})));
    assert.equal(edited.nodes[0].outputs![0].when,'machine');
    assert.deepEqual(edited.nodes[0].outcomes,['machine']);
  }
});
