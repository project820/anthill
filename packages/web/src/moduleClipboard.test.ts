/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyOps, normalizeEdge, normalizeNode, type FlowDoc } from '@aflow/core';
import { boxes, edgePort } from './diagram.ts';
import { copyModule, hasModuleCopy, pasteModule } from './moduleClipboard.ts';

function board(id: string, brainstorm = false): FlowDoc {
  return {
    flow: { id, title: id, mode: 'concept', brainstorm, layout: 'TB', arrange: 'free', rev: 0, created_at: '', updated_at: '' },
    nodes: [], edges: [],
  };
}

test('빈 클립보드와 모듈이 아닌 선택에는 붙여넣을 연산이 없다', () => {
  const doc = board('empty');
  assert.equal(hasModuleCopy(), false);
  assert.equal(pasteModule(doc, { x: 0, y: 0 }), undefined);
  doc.nodes.push(normalizeNode({ id: 'note', title: '노트' }));
  assert.equal(copyModule(doc, 'note', new Set()), false);
  assert.equal(copyModule(doc, 'missing', new Set()), false);
});

test('다른 보드에 중첩된 모듈을 붙여넣으며 구조와 포트를 다시 매핑한다', () => {
  const source = board('source', true);
  source.flow.edge_types = [{ id: 'source-type', name: '범례', description: '비공개 설명', style: { pattern: 'long' }, exec: false }];
  source.nodes = [
    normalizeNode({ id: 'work', kind: 'task', group: 'module', parent: 'outside', title: '직접 편집', x: 100, y: 72, order: 3,
      body: '직접 작성\n<!-- anthill:source {"flowId":"foreign","nodeId":"hidden","rev":0,"title":"비공개"} -->',
      inputs: [{ id: 'p', label: '받기' }], outputs: [{ id: 'p', label: '보내기', when: '계속' }], run: ['private-command'] }),
    normalizeNode({ id: 'reference', group: 'nested', parent: 'work', title: '원문 카드', body: '원문 비공개', x: 90, y: 55 }),
    normalizeNode({ id: 'outside', kind: 'group', body: '외부 원문' }),
    normalizeNode({ id: 'nested', kind: 'group', group: 'module', parent: 'work', title: '접힌 하위 모듈', x: 200, y: 180, order: 4,
      collapsed: true, inputs: [{ id: 'p', label: '하위 입력' }] }),
    normalizeNode({ id: 'module', kind: 'group', group: 'outside', parent: 'outside', title: '실행과 회수', x: 34, y: 43, w: 560, h: 440,
      role: '실행기', basis: ['reference', 'outside'], stageRef: { map: 'private-map', step: 7 }, body: '비공개 논의',
      inputs: [{ id: 'p', label: '그룹 입력', assignee: 'work', candidate: 'outside', description: '비공개 포트 설명' },
        { id: 'other', label: '예비 입력', candidate: 'reference' }],
      outputs: [{ id: 'p', label: '그룹 출력', assignee: 'missing', when: '완료' }] }),
  ];
  source.edges = [
    normalizeEdge({ id: 'incoming', source: 'outside', target: 'module', target_port: 'p' }),
    normalizeEdge({ id: 'entry', source: 'module', target: 'work', source_port: 'p', target_port: 'p', label: '진입' }),
    normalizeEdge({ id: 'exit', source: 'work', target: 'module', source_port: 'p', target_port: 'p', label: '회수', when: '완료',
      branchRef: { map: 'private-branch', step: 7, link: 0 }, bend: { x: 21, y: -18 }, type: 'source-type',
      style: { color: '#112233' }, description: '비공개 간선 설명' }),
    normalizeEdge({ id: 'parallel', source: 'work', target: 'module' }),
    normalizeEdge({ id: 'next', source: 'work', target: 'nested', label: '계속', relation: '자유' }),
    normalizeEdge({ id: 'inner', source: 'nested', target: 'reference', source_port: 'p', target_port: 'in' }),
  ];
  const before = structuredClone(source);
  assert.equal(copyModule(source, 'module', new Set(['reference'])), true);
  assert.equal(hasModuleCopy(), true);
  const target = board('target');
  target.nodes.push(normalizeNode({ id: 'outside', title: '동일 ID의 다른 항목', order: 19 }));
  const center = { x: 900, y: 700 };
  const paste = pasteModule(target, center)!;
  const saved: FlowDoc = JSON.parse(JSON.stringify(applyOps(target, paste.ops)));
  const root = saved.nodes.find(node => node.id === paste.id)!;
  const node = (title: string) => saved.nodes.find(node => node.title === title)!;
  const work = node('직접 편집'), nested = node('접힌 하위 모듈'), reference = node('원문 카드');
  assert.deepEqual([root.group, root.parent, root.order, root.role, root.body], [undefined, null, 20, '실행기', '']);
  assert.deepEqual(root.basis, [reference.id]);
  assert.deepEqual([work.group, work.parent, work.order, work.x, work.y], [root.id, null, 3, 100, 72]);
  assert.deepEqual([nested.group, nested.parent, nested.collapsed], [root.id, work.id, true]);
  assert.deepEqual([reference.group, reference.parent, reference.body], [nested.id, work.id, '']);
  assert.equal(work.body, '직접 작성');
  const rootBox = boxes(saved).get(root.id)!;
  assert.deepEqual({ x: rootBox.x + rootBox.width / 2, y: rootBox.y + rootBox.height / 2 }, center);

  const [groupIn, spareIn] = root.inputs!;
  const groupOut = root.outputs![0], workIn = work.inputs![0], workOut = work.outputs![0], nestedIn = nested.inputs![0];
  assert.deepEqual([groupIn.label, groupIn.assignee, groupIn.candidate, spareIn.candidate, groupOut.assignee, workOut.when],
    ['그룹 입력', work.id, undefined, reference.id, undefined, '계속']);
  const ports = [groupIn, spareIn, groupOut, workIn, workOut, nestedIn].map(port => port.id);
  assert.equal(new Set(ports).size, 6);
  assert.ok(ports.every(id => id !== 'p' && id !== 'other'));

  const [entry, exit, parallel, next, inner] = saved.edges;
  assert.equal(saved.edges.length, 5);
  assert.deepEqual([entry.source, entry.target, entry.source_port, entry.target_port], [root.id, work.id, groupIn.id, workIn.id]);
  assert.deepEqual([exit.source, exit.target, exit.source_port, exit.target_port], [work.id, root.id, workOut.id, groupOut.id]);
  assert.deepEqual([exit.label, exit.when, exit.bend, exit.style], ['회수', '완료', { x: 21, y: -18 }, { color: '#112233', pattern: 'long' }]);
  assert.deepEqual([parallel.source_port, parallel.target_port], [undefined, undefined]);
  assert.equal(edgePort(saved, parallel, 'target').id, groupOut.id);
  assert.equal(next.relation, '자유');
  assert.deepEqual([inner.source_port, inner.target_port], [nestedIn.id, 'in']);

  const snapshot = JSON.stringify(paste.ops);
  assert.doesNotMatch(snapshot, /비공개|foreign|private-|stageRef|branchRef|source-type/);
  assert.ok(saved.nodes.slice(1).every(node => !source.nodes.some(original => original.id === node.id)));
  assert.ok(saved.edges.every(edge => !source.edges.some(original => original.id === edge.id)));
  assert.deepEqual(source, before);
  assert.deepEqual(saved.flow, target.flow);
});

test('명시한 경계 면이 소속으로 추론한 면과 달라도 해당 포트에 연결한다', () => {
  const source = board('brain-source', true);
  source.nodes = [
    normalizeNode({ id: 'module', kind: 'group', inputs: [{ id: 'same', label: '입력' }], outputs: [{ id: 'same', label: '출력' }] }),
    normalizeNode({ id: 'member', group: 'module' }),
  ];
  source.edges = [
    normalizeEdge({ id: 'from', source: 'module', target: 'member', source_port: 'same', source_inner: false }),
    normalizeEdge({ id: 'to', source: 'member', target: 'module', target_port: 'same', target_inner: false }),
    normalizeEdge({ id: 'inside', source: 'module', target: 'member', source_port: 'same', source_inner: true }),
  ];
  const target = board('brain-target', true);
  assert.equal(copyModule(source, 'module', new Set()), true);
  const saved = applyOps(target, pasteModule(target, { x: 800, y: 300 })!.ops);
  const group = saved.nodes[0];
  const [from, to, inside] = saved.edges;
  assert.deepEqual(edgePort(saved, from, 'source'), { id: group.outputs![0].id, inner: false });
  assert.deepEqual(edgePort(saved, to, 'target'), { id: group.inputs![0].id, inner: false });
  assert.deepEqual(edgePort(saved, inside, 'source'), { id: group.inputs![0].id, inner: true });
});

test('같은 보드에 반복해서 붙여넣어도 이전 복사본과 원본을 독립 편집한다', () => {
  const doc = board('same');
  doc.nodes = [normalizeNode({ id: 'module', kind: 'group', title: '빈 모듈', collapsed: true, style: { bold: true },
    inputs: [{ id: 'p', label: '실행 결과' }] })];
  assert.equal(copyModule(doc, 'module', new Set()), true);
  doc.nodes[0].title = '수정한 원본';
  doc.nodes[0].inputs![0].label = '원본 입력 변경';
  const first = pasteModule(doc, { x: 400, y: 300 })!;
  const once = applyOps(doc, first.ops);
  once.nodes[1].inputs![0].label = '첫 복사본 입력 변경';
  once.nodes[1].style!.bold = false;
  const second = pasteModule(once, { x: 800, y: 300 })!;
  const twice = applyOps(once, second.ops);
  assert.equal(new Set(twice.nodes.map(node => node.id)).size, 3);
  assert.equal(new Set(twice.nodes.map(node => node.inputs![0].id)).size, 3);
  assert.deepEqual(twice.nodes.map(node => node.title), ['수정한 원본', '빈 모듈', '빈 모듈']);
  assert.deepEqual(twice.nodes.map(node => node.inputs![0].label), ['원본 입력 변경', '첫 복사본 입력 변경', '실행 결과']);
  assert.deepEqual(twice.nodes.map(node => node.style!.bold), [true, false, true]);
  const blocked = board('execution');
  blocked.flow.mode = 'agentic';
  assert.equal(pasteModule(blocked, { x: 0, y: 0 }), undefined);
});

test('복사본의 카드 참조는 안쪽 노드로 다시 연결하고 보드 밖 주소는 제외한다',()=>{
  const source=board('from',true);
  source.nodes=[normalizeNode({id:'g',kind:'group',title:'심사',inputs:[
    {id:'i',label:'내부',reference:'work'},{id:'x',label:'외부',reference:'outside'}]}),
    normalizeNode({id:'work',group:'g',title:'작품'}),normalizeNode({id:'outside',title:'기획안'})];
  assert.ok(copyModule(source,'g',new Set()));
  const target=board('to',true);
  const copy=pasteModule(target,{x:300,y:300})!;
  const [group,child]=applyOps(target,copy.ops).nodes;
  assert.equal(group.inputs![0].reference,child.id);
  assert.equal(group.inputs![1].reference,undefined);
});

test('user descriptions and port contracts survive copying while private bodies stay excluded', () => {
  const doc = board('metadata', true);
  const schema = { type: 'object', properties: { count: { type: 'number' } } };
  doc.nodes = [
    normalizeNode({ id: 'g', kind: 'group', body: '그룹 설명', inputs: [{ id: 'i', label: '입력', description: '입력 명세', required: true, schema }] }),
    normalizeNode({ id: 'p', group: 'g', body: 'PRIVATE_BODY', inputs: [{ id: 'q', label: '입력', description: 'PRIVATE_PORT' }] }),
    normalizeNode({ id: 'm', group: 'g', body: '직접 작성' }),
  ];
  doc.edges = [normalizeEdge({ id: 'e', source: 'g', target: 'm', description: '직접 쓴 연결 설명' })];
  assert.ok(copyModule(doc, 'g', new Set(['p'])));
  const copy = pasteModule(board('dest'), { x: 400, y: 300 })!;
  const { nodes, edges } = applyOps(board('dest'), copy.ops);
  assert.equal(nodes[0].body, '그룹 설명');
  assert.deepEqual(nodes[0].inputs?.map(({ description, required, schema }) => ({ description, required, schema })),
    [{ description: '입력 명세', required: true, schema }]);
  assert.equal(edges[0].description, '직접 쓴 연결 설명');
  assert.doesNotMatch(JSON.stringify(copy.ops), /PRIVATE_BODY|PRIVATE_PORT/);
});

test('repeated free placement at the same center leaves nonoverlapping unpinned copies', () => {
  const source = board('source');
  source.nodes = [normalizeNode({ id: 'module', kind: 'group', pinned: true })];
  assert.ok(copyModule(source, 'module', new Set()));
  const doc = board('dest'), center = { x: 500, y: 500 };
  const first = pasteModule(doc, center)!;
  const once = applyOps(doc, first.ops);
  const second = pasteModule(once, center)!;
  const twice = applyOps(once, second.ops);
  const bounds = boxes(twice);
  const a = bounds.get(first.id)!, b = bounds.get(second.id)!;
  assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y);
  assert.ok(twice.nodes.every(n => !n.pinned));
});
