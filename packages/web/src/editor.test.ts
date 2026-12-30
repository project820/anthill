/// <reference types="node" />
import { sampleContactFlow } from '../../core/src/sample.fixture.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOps, executableDoc, lint, type FlowDoc, type FlowEdge, type FlowNode, type Op } from '@aflow/core';
import type { RunDetail, StepVisit } from '@aflow/core';

test('세션 제목을 상태나 기록명으로 바꾸지 않고 위임 관계만 묶는다',async()=>{
  const {sessionLabel,sessionGroups}=await import('./sessions.ts');
  const sample={id:'main',title:'공장 일정 확인',harness:'codex' as const,event:'complete',status:'completed',at:'2026-12-14T07:00:00Z',count:118};
  const other={...sample,id:'other',title:'같은 시각의 독립 작업'};
  const child={...sample,id:'child',title:undefined,role:'cx-review',nickname:'Newton',parentId:'main'};
  const sub={...child,id:'sub',parentId:'child'};
  assert.equal(sessionLabel(sample),sample.title);
  assert.match(sessionLabel(child),/Newton/);
  assert.doesNotMatch(sessionLabel({...sample,title:undefined}),/응답 완료/);
  const groups=sessionGroups([sub,other,child,sample]);
  assert.equal(groups.length,2);
  assert.deepEqual(groups.find(g=>g.root.id==='main')?.children.map(r=>r.id),['child','sub']);
  assert.equal(sessionGroups([child])[0].root.id,'child');
  assert.equal(sessionGroups([child,{...sample,parentId:'child'}]).flatMap(g=>[g.root,...g.children]).length,2);
});

test('세션 검색은 같은 제목을 구분하고 실제 상위 경로와 선택을 유지한다',async()=>{
  const {distinctLabels,sessionGroups,sessionTree}=await import('./sessions.ts');
  const root={id:'first',title:'계약 검토',harness:'codex' as const,event:'complete',status:'completed',at:'2026-12-14T07:00:00Z',count:1};
  const other={...root,id:'second'};
  const middle={...root,id:'middle',title:'시방서',parentId:'first'};
  const leaf={...root,id:'leaf',title:'납품 일정'.normalize('NFD'),parentId:'middle'};
  const rows=[root,other,middle,leaf];
  const labelFor=distinctLabels(rows);
  assert.notEqual(labelFor(root),labelFor(other));
  assert.equal(labelFor(middle),middle.title);
  const groups=sessionGroups(rows);
  const result=sessionTree(groups,'납품');
  assert.equal(result.chosen?.id,leaf.id);
  assert.equal(result.visible.length,1);
  assert.equal(result.visible[0].branches[0].row.id,middle.id);
  assert.equal(result.visible[0].branches[0].branches[0].row.id,leaf.id);
  assert.equal(sessionTree(groups,'납품',root.id).chosen?.id,root.id);
  assert.equal(sessionTree(groups,'없는 단어').chosen,undefined);
  assert.equal(sessionTree(groups,'','missing').chosen,undefined);
  assert.equal(sessionTree(sessionGroups([root,{...middle,parentId:root.id},{...other,parentId:other.id}]),'').visible.length,2);
});

test('작업 지도는 배율을 바꿔도 빈 축을 늘려 반대쪽 스크롤바까지 만들지 않는다', async () => {
  const { storyViewport } = await import('./story.ts');
  const graph = { width:1120, height:554 };
  for (const viewport of [{w:1049,h:663},{w:1292,h:663},{w:1048.5,h:662.5}]) {
    const fit=storyViewport(viewport,graph);
    assert.ok(fit.width<=viewport.w && fit.height<=viewport.h);
    const enlarged=storyViewport(viewport,graph,1.16);
    assert.ok(enlarged.width>viewport.w);
    assert.ok(enlarged.height<=viewport.h-15);
    assert.equal(storyViewport(viewport,graph,1).height,graph.height);
  }
});

test('작업 지도는 명시된 관계만 그리고, 세션과 연결된 기록 및 이전 선택을 구분한다', async () => {
  const {storyLayout, storyPath, storySelection} = await import('./story.ts');
  const cards = ['a','b','c','d','e'].map((id,index)=>({
    id,title:id,at:new Date(1000*index).toISOString(),source:'근거',reason:'',result:'',next:'',rev:1,
    sessions:index===1?['s1']:[],state:'done' as const, related:[[],['a'],['a'],['b','c'],[]][index],
  }));
  const layout=storyLayout(cards);
  assert.equal(layout.links.length,4);
  assert.deepEqual([...storyPath(cards,'b')].sort(),['a','b','d']);
  assert.deepEqual([...storyPath(cards,'e')],['e']);
  assert.equal(storySelection(cards,null,'s1')?.id,'b');
  assert.equal(storySelection(cards,null,'unknown'),undefined);
  assert.equal(storySelection(cards,'a',null)?.id,'a');
  for(const a of layout.nodes) for(const b of layout.nodes) if(a!==b)
    assert.ok(Math.abs(a.x-b.x)>=layout.nodeWidth || Math.abs(a.y-b.y)>=layout.nodeHeight);
});

const layoutModule = './diagram.ts';
const sessionModule = './realtime.ts';
const fieldsModule = './field-values.ts';

test('layout keeps pinned nodes fixed and separates the unplaced example', async () => {
  const { layoutOps, baseSize } = await import(layoutModule);
  const doc = applyOps(sampleContactFlow(), [
    { op: 'node.update', id: 'start', set: { pinned: true, x: 400, y: 140 } },
  ]);
  const ops = layoutOps(doc);
  assert.equal(ops.length, doc.nodes.length - 1);
  assert.ok(ops.every((op: Op) => op.op === 'node.update' && op.id !== 'start'));
  const result = applyOps(doc, ops);
  assert.deepEqual(result.nodes[0], doc.nodes[0]);
  const a = result.nodes[0];
  for (const b of result.nodes.slice(1)) {
    assert.ok(a.x + baseSize(a).width <= b.x || b.x + baseSize(b).width <= a.x ||
      a.y + baseSize(a).height <= b.y || b.y + baseSize(b).height <= a.y);
  }
});

test('an acknowledged edit is applied once and the next edit stays optimistic', async () => {
  const { advanceDocument, optimisticDocument } = await import(sessionModule);
  const doc = sampleContactFlow();
  const added: Op[] = [{ op: 'node.add', node: { id: 'new' } }];
  const named: Op[] = [{ op: 'node.update', id: 'new', set: { title: '제목' } }];
  const result = advanceDocument(doc, { type: 'ops', rev: 1, ops: added, actor: '나', client_seq: 1 });
  assert.equal(result.flow.rev, 1);
  assert.equal(optimisticDocument(result, [{ seq: 2, ops: named }]).nodes.at(-1).title, '제목');
  assert.equal(advanceDocument(result, { type: 'ops', rev: 1, ops: added, actor: '나' }), result);
  assert.equal(advanceDocument(result, { type: 'ops', rev: 3, ops: named, actor: '다른 접속자' }), null);
});

test('a conflicting remote edit remains visible while the server decides the pending edit', async () => {
  const { optimisticDocument } = await import(sessionModule);
  const doc = sampleContactFlow();
  const removed = applyOps(doc, [{ op: 'node.delete', id: 'start' }]);
  assert.equal(optimisticDocument(removed, [
    { seq: 1, ops: [{ op: 'node.update', id: 'start', set: { title: '사라진 노드' } }] },
    { seq: 2, ops: [{ op: 'flow.update', set: { title: '다른 편집' } }] },
  ]).flow.title, '다른 편집');
});

test('props validate nested schema keywords and preserve each command argument', async () => {
  const { parseSchema, parseArgv, parseObject } = await import(fieldsModule);
  assert.throws(() => parseSchema('{"properties":{"field":{"required":[1]}}}'));
  assert.throws(() => parseSchema('{"items":null}'));
  assert.deepEqual(parseSchema('{"type":["object","null"],"required":["field"]}'), {
    type: ['object', 'null'], required: ['field'],
  });
  assert.deepEqual(parseArgv('echo\n\n  hello  \n'), ['echo', '', '  hello  ']);
  assert.throws(() => parseObject('[]'));
});

test('nodes added without coordinates are re-placed instead of stacking', async () => {
  const { displayDocument, baseSize } = await import(layoutModule);
  const base = applyOps(sampleContactFlow(), []);
  const placed = displayDocument(base);
  const stacked = applyOps(placed, [{ op: 'node.add', node: { id: 'late', kind: 'task', title: '늦게 추가', x: placed.nodes[0].x, y: placed.nodes[0].y } }]);
  const view = displayDocument(stacked);
  for (const a of view.nodes) for (const b of view.nodes) {
    if (a === b) continue;
    const sa = baseSize(a), sb = baseSize(b);
    assert.ok(a.x + sa.width <= b.x || b.x + sb.width <= a.x || a.y + sa.height <= b.y || b.y + sb.height <= a.y, a.id + ' overlaps ' + b.id);
  }
  assert.equal(displayDocument(view), view);
});


const T = '2026-11-23T00:00:00.000Z';
function flowOf(nodes: Partial<FlowNode>[], edges: Partial<FlowEdge>[], extra: Partial<FlowDoc['flow']> = {}): FlowDoc {
  return {
    flow: { id: 'f', title: 't', layout: 'LR', rev: 0, created_at: T, updated_at: T, ...extra },
    nodes: nodes.map((node, order) => ({ kind: 'agent', agent: 'codex', title: node.id!, body: '', parent: null, order, x: order * 240, y: 0, pinned: false, ...node }) as FlowNode),
    edges: edges.map((edge, index) => ({ id: 'e' + index, label: '', ...edge }) as FlowEdge),
  };
}

test('방향키로 고른 직후에는 캔버스 단축키를 유지하고 실제 입력 뒤에는 제목을 확정한다', async () => {
  const { titleKey } = await import('./canvasKeys.ts');
  const field = { value: '', selectionStart: 0, selectionEnd: 0 };
  for (const key of ['Tab', 'Enter', 'ArrowLeft', 'ArrowUp', 'Escape', 'F2', 'Backspace', 'a', '한']) {
    assert.equal(titleKey({ key }, field, 'ready'), undefined, key);
  }
  const typed = { value: '한글', selectionStart: 2, selectionEnd: 2 };
  assert.equal(titleKey({ key: 'Enter' }, typed, 'typing'), 'commit');
  assert.equal(titleKey({ key: 'Tab' }, typed, 'typing'), 'child');
  assert.equal(titleKey({ key: 'Escape' }, typed, 'typing'), 'cancel');
  assert.equal(titleKey({ key: 'ArrowLeft' }, typed, 'typing'), undefined);
});

test('바로 입력을 기다릴 때도 조합키와 방향키로 노드를 옮길 수 있다', async () => {
  const { nudgePosition } = await import('./canvasKeys.ts');
  const node = { x: 12, y: 32 };
  assert.deepEqual(nudgePosition({ key: 'ArrowDown', shiftKey: true }, node), { x: 12, y: 52 });
  assert.deepEqual(nudgePosition({ key: 'ArrowLeft', altKey: true }, node), { x: 7, y: 32 });
  assert.equal(nudgePosition({ key: 'ArrowLeft' }, node), undefined);
  assert.equal(nudgePosition({ key: 'ArrowLeft', shiftKey: true, isComposing: true }, node), undefined);
  assert.equal(nudgePosition({ key: 'ArrowRight', metaKey: true, keyCode: 229 }, node), undefined);
});

test('바로 입력한 첫 한글을 조합하는 동안에는 제목을 확정하거나 취소하지 않는다', async () => {
  const { titleKey } = await import('./canvasKeys.ts');
  for (const value of ['ㅎ', '하', '한']) {
    const field = { value, selectionStart: value.length, selectionEnd: value.length };
    for (const key of ['Enter', 'Tab', 'Escape', 'ArrowRight']) {
      assert.equal(titleKey({ key, isComposing: true }, field, 'typing'), undefined);
      assert.equal(titleKey({ key, keyCode: 229 }, field, 'typing'), undefined);
    }
  }
});

test('새 제목에서 Tab과 Enter는 각각 자식과 형제를 이어 만들고 이름 수정은 Enter로 끝낸다', async () => {
  const { titleKey } = await import('./canvasKeys.ts');
  const field = { value: '', selectionStart: 0, selectionEnd: 0 };
  assert.equal(titleKey({ key: 'Tab' }, field, 'create'), 'child');
  assert.equal(titleKey({ key: 'Tab' }, { ...field, value: '구상' }, 'create'), 'child');
  assert.equal(titleKey({ key: 'Enter' }, field, 'create'), 'sibling');
  assert.equal(titleKey({ key: 'Enter', shiftKey: true }, field, 'create'), 'commit');
  assert.equal(titleKey({ key: 'Enter' }, field, 'rename'), 'commit');
  assert.equal(titleKey({ key: 'Escape' }, field, 'create'), 'cancel');
  assert.equal(titleKey({ key: 'Tab', shiftKey: true }, field, 'create'), undefined);
  for (const key of ['Tab', 'Enter', 'ArrowDown', 'Escape']) {
    assert.equal(titleKey({ key, isComposing: true }, field, 'create'), undefined);
    assert.equal(titleKey({ key, keyCode: 229 }, field, 'create'), undefined);
  }
});

test('새 제목 중간에서 커서를 움직이고 양 끝에서만 좌우 노드로 나간다', async () => {
  const { titleKey } = await import('./canvasKeys.ts');
  const caret = (start: number, end = start) => ({ value: '설계안', selectionStart: start, selectionEnd: end });
  assert.equal(titleKey({ key: 'ArrowLeft' }, caret(1), 'create'), undefined);
  assert.equal(titleKey({ key: 'ArrowRight' }, caret(2), 'create'), undefined);
  assert.equal(titleKey({ key: 'ArrowRight' }, caret(0, 3), 'create'), undefined);
  assert.equal(titleKey({ key: 'ArrowLeft' }, caret(0), 'create'), 'ArrowLeft');
  assert.equal(titleKey({ key: 'ArrowRight' }, caret(3), 'create'), 'ArrowRight');
  assert.equal(titleKey({ key: 'ArrowUp' }, caret(1), 'create'), 'ArrowUp');
  assert.equal(titleKey({ key: 'ArrowDown', shiftKey: true }, caret(1), 'create'), undefined);
  assert.equal(titleKey({ key: 'ArrowUp' }, caret(1), 'rename'), undefined);
});

test('자동 배치는 화면 방향에 따라 부모, 자식과 인접 형제를 고른다', async () => {
  const { nextNode, insertionTarget } = await import('./canvasKeys.ts');
  const { boxes, displayDocument } = await import('./diagram.ts');
  for (const layout of ['LR', 'TB'] as const) {
    const doc = displayDocument(flowOf([{ id: 'p' }, { id: 'a' }, { id: 'b', parent: 'p' }, { id: 'c', parent: 'b' }],
      [{ source: 'p', target: 'a' }], { layout }));
    const at = boxes(doc);
    const [back, forward, previous, next] = layout === 'LR'
      ? ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'] as const
      : ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'] as const;
    assert.equal(nextNode(doc, at, 'p', forward), 'a');
    assert.equal(nextNode(doc, at, 'a', back), 'p');
    assert.equal(nextNode(doc, at, 'a', next), 'b');
    assert.equal(nextNode(doc, at, 'b', previous), 'a');
    assert.equal(nextNode(doc, at, 'b', forward), 'c');
    assert.equal(nextNode(doc, at, 'b', next), undefined);
    assert.equal(nextNode(doc, at, 'p', back), undefined);
    assert.equal(insertionTarget(doc, doc.nodes[1], 'sibling').parent, 'p');
  }
});

test('연속 생성은 방금 만든 노드를 기준으로 연결하고 형제는 부모를 공유한다', async () => {
  const { insertionTarget } = await import('./canvasKeys.ts');
  const { insertNode } = await import('./diagram.ts');
  let doc = flowOf([{ id: 'root' }], []);
  for (const mode of ['child', 'child', 'sibling'] as const) {
    const { parent, group, link } = insertionTarget(doc, doc.nodes.at(-1)!, mode);
    doc = applyOps(doc, insertNode(doc, parent, { x: 0, y: 0 }, group, link).ops);
  }
  const [, first, second, third] = doc.nodes;
  assert.deepEqual(doc.nodes.map(n => n.parent), [null, 'root', first.id, first.id]);
  assert.deepEqual(doc.edges.map(e => [e.source, e.target]), [['root', first.id], [first.id, second.id], [first.id, third.id]]);
});

test('자유 배치는 실제 위치를 따르고 접은 그룹 내부를 건너뛴다', async () => {
  const { nextNode } = await import('./canvasKeys.ts');
  const { boxes } = await import('./diagram.ts');
  const doc = flowOf([{ id: 'a', x: 400 }, { id: 'b', x: 0, parent: 'a' },
    { id: 'group', kind: 'group', x: 720, collapsed: true }, { id: 'hidden', group: 'group', x: -100 },
    { id: 'below', x: 400, y: 200 }], [], { arrange: 'free' });
  const at = boxes(doc);
  assert.equal(nextNode(doc, at, 'a', 'ArrowLeft'), 'b');
  assert.equal(nextNode(doc, at, 'a', 'ArrowRight'), 'group');
  assert.equal(nextNode(doc, at, 'a', 'ArrowDown'), 'below');
  assert.equal(nextNode(doc, at, 'a', 'ArrowUp'), undefined);
});

test('그룹 안팎을 탐색하고 접힌 그룹의 자식은 선택하지 않는다', async () => {
  const { nextNode } = await import('./canvasKeys.ts');
  const { boxes, displayDocument } = await import('./diagram.ts');
  const doc = displayDocument(flowOf([{ id: 'g', kind: 'group' }, { id: 'inner', group: 'g' }, { id: 'out', parent: 'g' }], []));
  const at = boxes(doc);
  assert.equal(nextNode(doc, at, 'g', 'ArrowRight'), 'inner');
  assert.equal(nextNode(doc, at, 'inner', 'ArrowLeft'), 'g');
  assert.equal(nextNode(doc, at, 'inner', 'ArrowRight'), 'out');
  const folded = applyOps(doc, [{ op: 'node.update', id: 'g', set: { collapsed: true } }]);
  assert.equal(nextNode(folded, boxes(folded), 'g', 'ArrowRight'), 'out');
});

test('연속 생성 시 선으로만 연결된 형제의 순서와 출력 포트를 유지한다', async () => {
  const { insertionTarget, nextNode } = await import('./canvasKeys.ts');
  const { insertNode, boxes, displayDocument } = await import('./diagram.ts');
  const doc = flowOf([{ id: 'p', outputs: [{ id: 'one', label: '1' }, { id: 'two', label: '2' }] },
    { id: 'a' }, { id: 'b' }], [{ source: 'p', target: 'a', source_port: 'one' }, { source: 'p', target: 'b', source_port: 'two' }]);
  const { parent, group, link } = insertionTarget(doc, doc.nodes[2], 'sibling');
  const created = insertNode(doc, parent, { x: 0, y: 0 }, group, link);
  const result = displayDocument(applyOps(doc, created.ops));
  assert.equal(nextNode(result, boxes(result), created.id, 'ArrowUp'), 'b');
  assert.equal(result.edges.at(-1)?.source_port, 'two');
});

test('형제 추가가 참고선을 실행선으로 바꾸지 않는다', async () => {
  const { insertionTarget } = await import('./canvasKeys.ts');
  const { insertNode } = await import('./diagram.ts');
  const doc = flowOf([{ id: 'p' }, { id: 'a' }], [{ source: 'p', target: 'a', type: 'ref' }],
    { edge_types: [{ id: 'ref', name: '참고', description: '', style: {}, exec: false }] });
  const { parent, group, link } = insertionTarget(doc, doc.nodes[1], 'sibling');
  const result = applyOps(doc, insertNode(doc, parent, { x: 0, y: 0 }, group, link).ops);
  assert.equal(executableDoc(result).edges.length, 0);
  assert.equal(result.edges.at(-1)?.type, 'ref');
});

test('형제 추가가 승인 조건을 유지하고 대상 노드의 전용 입력 포트는 복제하지 않는다', async () => {
  const { insertionTarget } = await import('./canvasKeys.ts');
  const { insertNode } = await import('./diagram.ts');
  const doc = flowOf([{ id: 'p', kind: 'approval' }, { id: 'a', inputs: [{ id: 'special', label: '' }] }],
    [{ source: 'p', target: 'a', when: 'approved', target_port: 'special' }]);
  const { parent, group, link } = insertionTarget(doc, doc.nodes[1], 'sibling');
  const result = applyOps(doc, insertNode(doc, parent, { x: 0, y: 0 }, group, link).ops);
  assert.equal(result.edges.at(-1)?.when, 'approved');
  assert.equal(result.edges.at(-1)?.target_port, undefined);
  assert.equal(lint(result).issues.some(issue => issue.code === 'approval_when'), false);
});

test('형제의 배치만 정해져 있거나 연결 조건이 여러 개면 실행선을 추측하지 않는다', async () => {
  const { insertionTarget } = await import('./canvasKeys.ts');
  const { insertNode } = await import('./diagram.ts');
  for (const doc of [
    flowOf([{ id: 'p' }, { id: 'a', kind: 'gate', gate: 'and' }, { id: 'q' }],
      [{ source: 'p', target: 'a' }, { source: 'q', target: 'a' }]),
    flowOf([{ id: 'p' }, { id: 'a', parent: 'p' }], []),
    flowOf([{ id: 'p' }, { id: 'a', kind: 'note' }], [{ source: 'p', target: 'a' }]),
    flowOf([{ id: 'p', kind: 'approval' }, { id: 'a' }],
      [{ source: 'p', target: 'a', when: 'approved' }, { source: 'p', target: 'a', when: 'rejected' }]),
  ]) {
    const { parent, group, link } = insertionTarget(doc, doc.nodes[1], 'sibling');
    const result = applyOps(doc, insertNode(doc, parent, { x: 0, y: 0 }, group, link).ops);
    assert.equal(result.nodes.at(-1)?.parent, 'p');
    assert.deepEqual(result.edges, doc.edges);
  }
});

test('그룹 안팎을 여러 단계 거쳐 바깥 그룹의 다음 노드를 고른다', async () => {
  const { nextNode } = await import('./canvasKeys.ts');
  const { boxes, displayDocument } = await import('./diagram.ts');
  const doc = displayDocument(flowOf([{ id: 'g', kind: 'group' }, { id: 'inner', group: 'g', kind: 'group' },
    { id: 'leaf', group: 'inner' }, { id: 'out', parent: 'g' }], []));
  assert.equal(nextNode(doc, boxes(doc), 'leaf', 'ArrowRight'), 'out');
});

test('접은 그룹에 Tab을 누르면 그룹을 펼치고 안에 자식을 만든다', async () => {
  const { insertionTarget } = await import('./canvasKeys.ts');
  const { insertNode, isHidden } = await import('./diagram.ts');
  const doc = flowOf([{ id: 'g', kind: 'group', collapsed: true }], []);
  const { parent, group } = insertionTarget(doc, doc.nodes[0], 'child');
  const created = insertNode(doc, parent, { x: 100, y: 80 }, group);
  const result = applyOps(doc, created.ops);
  assert.equal(result.nodes[1].group, 'g');
  assert.equal(isHidden(result, result.nodes[1]), false);
});

test('선택 없이 캔버스에서 방향키를 누르면 첫 루트부터 시작한다', async () => {
  const { nextNode } = await import('./canvasKeys.ts');
  const { boxes } = await import('./diagram.ts');
  const doc = flowOf([{ id: 'child', parent: 'root' }, { id: 'root' }], []);
  assert.equal(nextNode(doc, boxes(doc), undefined, 'ArrowRight'), 'root');
});

test('auto arrangement stacks children in sibling order', async () => {
  const { displayDocument, boxes, subtree } = await import(layoutModule);
  const doc = flowOf([{ id: 'hub' }, { id: 'a', parent: 'hub' }, { id: 'b', parent: 'hub' }, { id: 'c', parent: 'hub' }, { id: 'b1', parent: 'b' }], [
    { source: 'hub', target: 'a' }, { source: 'hub', target: 'b' }, { source: 'hub', target: 'c' }, { source: 'b', target: 'b1' },
  ]);
  const shown = displayDocument(doc);
  const at = boxes(shown);
  const y = (id: string) => at.get(id)!.y;
  assert.ok(y('a') < y('b') && y('b') < y('c'), 'children follow their order');
  assert.equal(at.get('a')!.x, at.get('c')!.x, 'siblings share a column');
  assert.ok(at.get('b1')!.x > at.get('b')!.x && y('b1') === y('b'), 'a single child sits level with its parent');
  const hub = at.get('hub')!;
  assert.equal(hub.y + hub.height / 2, (y('a') + at.get('a')!.height / 2 + y('c') + at.get('c')!.height / 2) / 2, 'a parent sits at the middle of its children');
  assert.deepEqual(subtree(shown, 'b'), ['b1']);
});

test('free arrangement keeps a pinned node where the user put it', async () => {
  const { displayDocument } = await import(layoutModule);
  const doc = flowOf([{ id: 'a', pinned: true, x: 900, y: 700 }, { id: 'b', parent: 'a' }], [{ source: 'a', target: 'b' }], { arrange: 'free' });
  const node = displayDocument(doc).nodes.find((item: FlowNode) => item.id === 'a')!;
  assert.deepEqual([node.x, node.y], [900, 700]);
  const auto = displayDocument({ ...doc, flow: { ...doc.flow, arrange: 'auto' } }).nodes.find((item: FlowNode) => item.id === 'a')!;
  assert.notDeepEqual([auto.x, auto.y], [900, 700]);
});

test('a two-thousand-step chain lays out without overflowing the stack', async () => {
  const { displayDocument } = await import(layoutModule);
  const nodes = Array.from({ length: 2000 }, (_, at) => ({ id: 'n' + at, kind: 'draft' as const, parent: at ? 'n' + (at - 1) : null }));
  const doc = flowOf(nodes, nodes.slice(1).map((node) => ({ source: node.parent!, target: node.id })), { mode: 'concept' });
  const shown = displayDocument(doc);
  const last = shown.nodes.find((node: FlowNode) => node.id === 'n1999')!;
  assert.ok(last.x > shown.nodes.find((node: FlowNode) => node.id === 'n0')!.x);
});

test('a proposal preview shows the layout the flow gets once applied', async () => {
  const { displayDocument, previewDocument } = await import(layoutModule);
  const doc = flowOf([{ id: 'a' }, { id: 'b', parent: 'a' }, { id: 'c', parent: 'b' }], [{ source: 'a', target: 'b' }, { source: 'b', target: 'c' }]);
  const ops = [{ op: 'edge.delete', id: 'e0' }, { op: 'edge.delete', id: 'e1' }, { op: 'node.update', id: 'b', set: { parent: null } }, { op: 'node.update', id: 'c', set: { parent: null } }] as Op[];
  const preview = previewDocument(doc, ops);
  const applied = displayDocument(applyOps(doc, ops));
  for (const node of applied.nodes) {
    const shown = preview.doc.nodes.find((item: FlowNode) => item.id === node.id)!;
    assert.deepEqual([shown.x, shown.y], [node.x, node.y], node.id + ' sits where it will land');
  }
  assert.equal(preview.edges.get('e0'), 'deleted');
  assert.ok(preview.doc.edges.some((edge: FlowEdge) => edge.id === 'e0'), 'a removed line stays visible as removed');
});

test('a removed node is drawn where it stood only as long as nothing else comes to stand there', async () => {
  const { previewDocument } = await import(layoutModule);
  const { opsBetween, planCommand } = await import('@aflow/core');
  const doc = flowOf([{ id: 'a', x: 0 }, { id: 'b', x: 262 }, { id: 'c', x: 524 }].map((node) => ({ ...node, y: 0, title: node.id })), [{ source: 'a', target: 'b' }, { source: 'b', target: 'c' }], { arrange: 'free', mode: 'concept' });
  const healed = planCommand(doc, { type: 'edit', ops: [{ op: 'node.delete', id: 'b' }, { op: 'edge.add', edge: { id: '$2', source: 'a', target: 'c' } }] }, [1, 2].map((n) => ({ node: 'n' + n, edge: 'l' + n })));
  const taken = previewDocument(doc, healed.ops);
  assert.equal(taken.nodes.get('b'), 'deleted');
  assert.ok(!taken.doc.nodes.some((node: FlowNode) => node.id === 'b'), 'c now stands where b was');
  const on = new Set(taken.doc.nodes.map((node: FlowNode) => node.id));
  assert.ok(taken.doc.edges.every((edge: FlowEdge) => on.has(edge.source) && on.has(edge.target)), 'no line is left without an end');
  const last = previewDocument(doc, opsBetween(doc, applyOps(doc, [{ op: 'node.delete', id: 'c' }])));
  assert.ok(last.doc.nodes.some((node: FlowNode) => node.id === 'c'), 'nothing took its place');
  assert.ok(last.doc.edges.some((edge: FlowEdge) => edge.id === 'e1'));
  // A frame that goes stays drawn around what was in it.
  const framed = flowOf([{ id: 'g', kind: 'group', x: 0, y: 0, w: 400, h: 200 }, { id: 'in', group: 'g', x: 30, y: 60 }], [], { arrange: 'free', mode: 'concept' });
  assert.ok(previewDocument(framed, [{ op: 'node.delete', id: 'g' }]).doc.nodes.some((node: FlowNode) => node.id === 'g'));
});

test('run input hints use instructions, decisions, command templates and approval paths', async () => {
  const { inferRunInputs } = await import('./RunInputValues.ts');
  const doc = applyOps(sampleContactFlow(), [
    { op: 'node.update', id: 'has_contact', set: { rule: 'inputs.flags.found == true' } },
    { op: 'node.update', id: 'register', set: { run: ['echo', 'inputs.literal', '{{ inputs.customer.name }}', '{{inputs.person}}'] } },
    { op: 'node.update', id: 'approve', set: { show: ['inputs.등록번호', 'steps.read_card.output.contact'] } },
    { op: 'node.add', node: { id: 'memo', kind: 'note', body: 'inputs.note' } },
  ]);
  assert.deepEqual(inferRunInputs(doc), [
    { path: ['person'], type: 'text' },
    { path: ['flags', 'found'], type: 'boolean' },
    { path: ['등록번호'], type: 'text' },
    { path: ['customer', 'name'], type: 'text' },
  ]);
});

test('run input edits preserve previous JSON values and reject scalar nesting', async () => {
  const { parseObject, json } = await import(fieldsModule);
  const { blockedInput, readRunInput, setRunInput } = await import('./RunInputValues.ts');
  const previous = parseObject('{"customer":{"name":"김하늘","count":0,"tags":["a"]},"enabled":false,"empty":"","details":null,"a.b":12,"__proto__":{"own":true}}');
  const next = setRunInput(previous, ['customer', 'name'], '이바다');
  assert.equal(readRunInput(previous, ['customer', 'name']), '김하늘');
  assert.deepEqual(next.customer, { name: '이바다', count: 0, tags: ['a'] });
  assert.deepEqual(parseObject(json(next)), next);
  assert.equal(readRunInput(next, ['a.b']), 12);
  assert.equal(readRunInput(next, ['constructor']), undefined);
  assert.equal(readRunInput(next, ['enabled', 'child']), blockedInput);
  assert.throws(() => setRunInput(next, ['enabled', 'child'], 'value'));
  assert.deepEqual(setRunInput(next, ['customer', 'name'], undefined).customer, { count: 0, tags: ['a'] });
});

test('실행 입력은 JSON을 드러내지 않고 이름 붙은 칸으로 묻는다', async () => {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { Runs } = await import('./Runs.tsx');
  const { makeApi } = await import('./api.ts');
  const api = makeApi({ actor: 'test', token: '' });
  const props = {
    api, human: false, runs: [], details: {}, selected: null, select() {}, update() {},
    pendingEdits: false, loadError: '',
  };
  const normal = renderToStaticMarkup(createElement(Runs, { ...props, doc: sampleContactFlow() }));
  assert.match(normal, /대상 인물<\/span><textarea/);
  assert.doesNotMatch(normal, /JSON/);
  // A saved run input also survives opening the board in a new session.
  const { inferRunInputs } = await import('./RunInputValues.ts');
  const doc = sampleContactFlow(), name = inferRunInputs(doc)[0].path[0];
  const saved = new Map([['anthill.run-input.' + doc.flow.id, JSON.stringify({ values: { [name]: '적어 둔 값' } })]]);
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: { getItem: (key: string) => saved.get(key) ?? null, setItem() {}, removeItem() {} } });
  try { assert.match(renderToStaticMarkup(createElement(Runs, { ...props, api: makeApi({ actor: 'test', token: 's_fixture' }), doc })), /적어 둔 값/); }
  finally { delete (globalThis as { sessionStorage?: unknown }).sessionStorage; }
});

const runTime = '2026-12-14T01:00:00.000Z';
const recordedVisit = (node_id: string, overrides: Partial<StepVisit> = {}): StepVisit => ({
  run_id: 'r_record', node_id, visit: 1, status: 'done', attempt: 1,
  lease_until: null, claimed_by: null, input: null, output: null, outcome: null, error: null,
  updated_at: runTime, ...overrides,
});
const recordedRun = (snapshot: FlowDoc, steps: StepVisit[]): RunDetail => ({
  snapshot, steps, approvals: [], events: [],
  run: { id: 'r_record', flow_id: snapshot.flow.id, flow_rev: snapshot.flow.rev, status: 'completed',
    inputs: {}, created_by: '나', created_at: runTime, updated_at: runTime },
});

test('execution overlay uses recorded arrivals and suppresses stale or preview data', async () => {
  const { runFit, runPlayback } = await import('./RunPlayback.ts');
  const base = applyOps(sampleContactFlow(), []);
  const [edge] = base.edges;
  const doc = applyOps(base, [{ op: 'edge.add', edge: { ...edge, id: 'unused-parallel' } }]);
  const detail = recordedRun(doc, [recordedVisit(edge.source, { from: [] }), recordedVisit(edge.target, {
    from: [{ node_id: edge.source, visit: 1, edge: edge.id }],
  })]);
  assert.equal(runFit(doc, detail), 'match');
  assert.deepEqual([...runPlayback(detail).edges.keys()], [edge.id]);
  assert.equal(runPlayback(detail).visits.get(edge.target)?.status, 'done');
  assert.equal(runFit({ ...doc, flow: { ...doc.flow, rev: doc.flow.rev + 1 } }, detail), 'revision');
  assert.equal(runFit(applyOps(doc, [{ op: 'node.update', id: edge.target, set: { title: '편집 중' } }]), detail), 'edited');
  assert.equal(runFit(doc, detail, true), 'preview');
  detail.run.status = 'running';
  detail.steps[1].status = 'ready';
  assert.equal(runPlayback(detail).edges.get(edge.id), 'waiting');
  detail.steps[1].status = 'claimed';
  assert.equal(runPlayback(detail).edges.get(edge.id), 'working');
  detail.steps[1].status = 'superseded';
  assert.equal(runPlayback(detail).edges.get(edge.id), 'superseded');
  delete detail.steps[1].from;
  assert.equal(runPlayback(detail).edges.size, 0);
  assert.equal(runPlayback(detail).unknownArrivals, true);
});

test('grouped routes illuminate the recorded port chain and retain earlier visits', async () => {
  const { runPlayback } = await import('./RunPlayback.ts');
  const original = sampleContactFlow();
  const [before] = original.edges;
  const doc = { ...original, edges: [{ ...before, id: 'edge~with~separator' }, ...original.edges.slice(1)] };
  const [edge] = doc.edges;
  // Runs recorded before groups became folders passed through their ports.
  const grouped = applyOps(doc, [{ op: 'node.add', node: { id: 'g', kind: 'group', inputs: [{ id: 'p', label: '' }] } },
    { op: 'node.update', id: edge.target, set: { group: 'g' } }, { op: 'edge.update', id: edge.id, set: { target: 'g', target_port: 'p' } },
    { op: 'edge.add', edge: { id: 'inner', source: 'g', source_port: 'p', target: edge.target } }]);
  const route = executableDoc(grouped).edges.find(({ source, target }) => source === edge.source && target === edge.target);
  assert.ok(route);
  const first = recordedVisit(edge.target, { from: [{ node_id: edge.source, visit: 1, edge: route.id }] });
  const next = recordedVisit(edge.target, { visit: 2, status: 'ready', from: [] });
  const playback = runPlayback(recordedRun(grouped, [recordedVisit(edge.source, { from: [] }), first, next]));
  assert.equal(playback.edges.size, 2);
  assert.ok(playback.edges.has(edge.id));
  assert.equal([...playback.edges.keys()].join('~'), route.id);
  assert.equal(playback.visits.get(edge.target), next);
  assert.equal(playback.arrivals.get(first)?.[0].edge, route.id);
});

test('run summary and selected visit expose saved actors, approvals and evidence', async () => {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { Runs } = await import('./Runs.tsx');
  const { makeApi } = await import('./api.ts');
  const snapshot = sampleContactFlow();
  const [node, waiting] = snapshot.nodes.filter(({ kind }) => kind === 'agent');
  const steps = [recordedVisit(node.id, { output: { evidence: '저장된 결과' }, from: [] }),
    recordedVisit(node.id, { visit: 2, status: 'rejected', outcome: 'rejected', from: [], error: '기록된 오류' }),
    recordedVisit(waiting.id, { status: 'waiting_approval', from: [], output: '다른 방문의 출력' })];
  const detail = recordedRun(snapshot, steps);
  detail.run.status = 'waiting';
  detail.approvals = [{ run_id: detail.run.id, node_id: node.id, visit: 2, args: {}, args_hash: 'a',
    status: 'rejected', decided_at: runTime, decided_by: '검토자 김' }];
  detail.events = [
    { run_id: detail.run.id, seq: 1, node_id: node.id, visit: 1, type: 'step_submitted', actor: '작업자 이', ts: runTime, payload: null },
    { run_id: detail.run.id, seq: 2, node_id: node.id, visit: 2, type: 'effect_confirmed', actor: '검토자 김', ts: runTime,
      payload: { result: 'failed', note: '현장 기록을 확인함', reasoning: '내부 추론은 표시 금지' } },
  ];
  const doc = { ...snapshot, flow: { ...snapshot.flow, rev: snapshot.flow.rev + 1 } };
  const html = renderToStaticMarkup(createElement(Runs, {
    doc, api: makeApi({ actor: 'test', token: '' }), human: false, runs: [detail.run], details: { [detail.run.id]: detail },
    selected: detail.run.id, select() {}, update() {}, pendingEdits: false, loadError: '', selectedNodeId: node.id,
  }));
  for (const value of ['지금 하는 일', '실행한 뒤에 보드가 바뀌었습니다', '서버 콘솔', '작업자 이', '검토자 김', '저장된 결과', '기록된 오류', '현장 기록을 확인함']) {
    assert.ok(html.includes(value), value);
  }
  assert.doesNotMatch(html, /내부 추론은 표시 금지/);
  assert.doesNotMatch(html, /다른 방문의 출력/);
});

test('run history forwards node focus only to an unchanged matching canvas', async () => {
  const { focusRunNode } = await import('./RunPlayback.ts');
  const doc = sampleContactFlow();
  const [node] = doc.nodes;
  const detail = recordedRun(doc, [recordedVisit(node.id)]);
  const changed = applyOps(doc, [{ op: 'node.update', id: node.id, set: { title: '편집 중' } }]);
  const older = { ...detail, run: { ...detail.run, flow_rev: detail.run.flow_rev - 1 } };
  const focused: string[] = [];
  const focus = (id: string) => { focused.push(id); };
  focusRunNode(doc, detail, node.id, focus);
  focusRunNode(doc, older, node.id, focus);
  focusRunNode(changed, detail, node.id, focus);
  focusRunNode(doc, detail, 'missing', focus);
  assert.deepEqual(focused, [node.id]);
});

test('canvas playback keeps the recorded actor through claim and completion', async () => {
  const { runPlayback } = await import('./RunPlayback.ts');
  const doc = sampleContactFlow();
  const node = doc.nodes.find(({ kind, agent }) => kind === 'agent' && agent === 'manual');
  assert.ok(node);
  const step = recordedVisit(node.id, { status: 'claimed', claimed_by: '작업자 이', from: [] });
  const detail = recordedRun(doc, [step]);
  detail.run.status = 'running';
  assert.equal(runPlayback(detail).owners.get(node.id), '작업자 이');

  step.status = 'done';
  step.claimed_by = null;
  detail.run.status = 'completed';
  detail.events = [
    { run_id: detail.run.id, seq: 1, node_id: node.id, visit: 1, type: 'step_submitted', actor: '작업자 이', ts: runTime, payload: null },
    { run_id: detail.run.id, seq: 2, node_id: node.id, visit: 1, type: 'step_done', actor: 'system', ts: runTime, payload: null },
  ];
  assert.equal(runPlayback(detail).owners.get(node.id), '작업자 이');

  detail.steps.push(recordedVisit(node.id, { visit: 2, status: 'ready', from: [] }));
  detail.run.status = 'running';
  assert.equal(runPlayback(detail).owners.get(node.id), undefined);
});

test('quick node input recognizes direct edits and slash commands in every mode', async () => {
  const { quickNodeInput } = await import('./quickInput.ts');
  assert.deepEqual(quickNodeInput('노드 하나 추가해줘', 'chat'), { kind: 'add' });
  assert.deepEqual(quickNodeInput('노드 하나 추가해 주세요!', 'chat'), { kind: 'add' });
  assert.deepEqual(quickNodeInput('“검토” 노드 추가', 'chat'), { kind: 'add', title: '검토' });
  assert.deepEqual(quickNodeInput('“구글 연락처” 노드 추가', 'chat'), {kind:'add',title:'구글 연락처'});
  assert.equal(quickNodeInput('승인 뒤 알림 노드 추가해줘','chat'),null);
  assert.equal(quickNodeInput('승인 후 알림 노드 추가해줘','chat'),null);
  assert.equal(quickNodeInput('승인 후에는 알림 노드 추가해줘','chat'),null);
  assert.deepEqual(quickNodeInput('견적 검토 노드 추가해줘', 'chat'), { kind: 'add', title: '견적 검토' });
  assert.deepEqual(quickNodeInput('노드를 하나 추가하고, 거기에 구글 연락처 연동을 해야해.', 'chat'),
    { kind: 'add', title: '구글 연락처 연동' });
  assert.deepEqual(quickNodeInput('Google Contacts 조회 노드 추가해줘', 'chat'), { kind: 'add', title: 'Google Contacts 조회' });
  for (const service of ['Notion', '사내 CRM', 'Google Drive']) {
    const expected = { kind: 'add', title: service + ' 연동' };
    assert.deepEqual(quickNodeInput(`노드 하나 추가하고 거기에 ${service} 연동해줘`, 'chat'), expected);
    assert.deepEqual(quickNodeInput(`${service} 연동 노드 추가해줘`, 'chat'), expected);
  }
  for (const mode of ['chat', 'draft', 'tidy'] as const) {
    assert.deepEqual(quickNodeInput('/노드 검토', mode), { kind: 'add', title: '검토' });
    assert.deepEqual(quickNodeInput('/노드', mode), { kind: 'add' });
  }
  assert.equal(quickNodeInput('노드 하나 추가해줘', 'draft'), null);
  assert.equal(quickNodeInput('“검토” 노드 추가', 'tidy'), null);
});

test('quick node input leaves questions, quoted requests, and follow-up work to the conversation', async () => {
  const { quickNodeInput } = await import('./quickInput.ts');
  for (const text of [
    '노드 하나 추가해줘?', '노드 하나 추가하지 마', '검토 노드를 추가하면 어떨까',
    '“노드 하나 추가해줘”', '“노드 하나 추가해줘”를 초안으로 바꿔줘', '“/노드 검토”',
    '노드 하나 추가해줘\n이메일도 보내줘', '“검토” 노드 추가하고 메일 보내줘',
    '노드를 하나 추가하고, 거기에 구글 연락처 연동을 해야해. 지금 연락처도 조회해줘.',
    '구글 연락처 조회하고 노드 하나 추가해줘', '구글 연락처', 'Notion 연동해줘',
    '메일 보내고 검토 노드 추가해줘', '검토 노드랑 승인 노드 추가해줘',
    '승인 단계 다음에 알림 노드 추가해줘', '두 개 노드 추가해줘',
    '노드 하나 추가하고 거기에 연락처 조회하고 Notion 연동해줘',
    '노드 추가하지 말고 검토 노드 추가 가능 여부 알려줘',
  ]) assert.equal(quickNodeInput(text, 'chat'), null, text);

  for (const text of ['/노드 검토?', '/노드 검토\n노드 추가', '/노드 검토 추가하고 메일 보내줘', '/노드 “검토']) {
    assert.deepEqual(quickNodeInput(text, 'chat'), { kind: 'invalid-command' }, text);
  }
});

test('quick node requests keep edit commands out of execution instructions and respect the window selection', async () => {
  const { quickNodeInput, quickNodeRequest } = await import('./quickInput.ts');
  const flow = { id: 'flow1', rev: 4 };
  const body = '  노드 하나 추가하고 거기에 사내 CRM 연동해줘  ';
  const generic = quickNodeInput(body, 'chat');
  assert.ok(generic?.kind === 'add');
  const request = { flow_id: 'flow1', base_rev: 4, title: '사내 CRM 연동', agent: 'manual' };
  assert.deepEqual(quickNodeRequest(flow, generic), { ...request, anchor: 'root' });
  assert.deepEqual(quickNodeRequest(flow, generic, 'edge1'), { ...request, anchor: 'edge1' });
});

test('quick node addition posts once to node-add and returns its response', async (context) => {
  const { makeApi } = await import('./api.ts');
  const result = { id: 'node1', title: '검토', rev: 5, created: true };
  const body = { flow_id: 'flow1', base_rev: 4, title: '검토', anchor: 'root', body: '/노드 검토', agent: 'manual' } as const;
  const fetch = context.mock.method(globalThis, 'fetch', async (path: string, init: RequestInit) => {
    assert.equal(path, '/api/node-add');
    assert.equal(init.method, 'POST');
    assert.equal(new Headers(init.headers).get('x-human-token'), 'test-token');
    assert.deepEqual(JSON.parse(init.body as string), body);
    return Response.json(result);
  });
  assert.deepEqual(await makeApi({ actor: 'test', token: 'test-token' }).nodeAdd(body), result);
  assert.equal(fetch.mock.callCount(), 1);
});
