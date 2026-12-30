import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { boardCaptions, applyOps, lint, type BrainInput, type BrainOutput, type FlowDoc, type Op } from '@aflow/core';
import { basisEdit, basisUsage } from '../../web/src/basisUsage.ts';
import { boxes, edgePort, isHidden, readPlaces } from '../../web/src/diagram.ts';
import { editableMap } from '../../web/src/editableMap.ts';
import { moveNodes, newGroup, wireEdit } from '../../web/src/groupEdit.ts';
import { settle } from '../../web/src/islands.ts';
import { foldedLines } from '../../web/src/wirePaths.ts';
import { changePort, portAttachments } from '../../web/src/portCommands.ts';
import { boardSource } from '../../web/src/unifiedPlan.ts';
import { Brainstorm } from './brainstorm.ts';
import { Editing } from './editing.ts';
import { Store } from './store.ts';

const outline: NonNullable<BrainOutput['outline']> = {
  title: '가상 전시회 준비',
  parts: [
    { title: '신청 자료', quote: 'SYNTHETIC_RAW_01', parent: -1, mark: 'none', comment: '' },
    { title: '심사 자료', quote: 'SYNTHETIC_RAW_02', parent: -1, mark: 'risk', comment: '일정을 확인합니다.' },
    { title: '평가 기준', quote: 'SYNTHETIC_RAW_03', parent: 1, mark: 'none', comment: '' },
  ],
};
const graph: NonNullable<BrainOutput['graph']> = {
  steps: [
    { actor: '운영팀', title: '접수처', parts: [0] },
    { actor: '검토팀', title: '심사실', parts: [1, 2] },
  ],
  links: [{ from: 0, to: 1, label: '심사 요청', basis: 0 }],
};
const originalText = outline.parts.map(part => part.quote).join('\n');
const plan: BrainOutput = { reply: '구조 초안', understanding: '가상 전시회', ideas: [], outline, graph };
const proposal: BrainOutput = {
  reply: '일정 확인 답변', understanding: '가상 검토',
  ideas: [{ kind: 'idea', title: '확인 창구', why: '문의 위치를 명시합니다.' }],
};

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'anthill-studio-persistence-'));
  const db = join(dir, 'fixture.sqlite');
  const pending: Array<{ input: BrainInput; finish: (result: BrainOutput) => void }> = [];
  let clock = Date.UTC(2026, 0, 1);
  const now = () => ++clock;
  let store!: Store, editing!: Editing, brain!: Brainstorm;
  let open = false;
  function close() {
    if (!open) return;
    brain.close();
    store.close();
    open = false;
  }
  function reopen() {
    close();
    store = new Store(db);
    open = true;
    editing = new Editing(store, now, () => {});
    brain = new Brainstorm(store, editing, input => new Promise(resolve => {
      pending.push({ input, finish: resolve });
    }), now, () => {});
  }
  t.after(() => {
    close();
    rmSync(dir, { recursive: true, force: true });
  });
  reopen();
  const created = editing.create('첫 생각', 'concept', 'brainstorm');
  const id = created.flow.id, root = created.nodes[0].id;
  const doc = () => editing.doc(id);
  const read = () => brain.read(id);
  const edit = (...ops: Op[]) => editing.edit(id, ops, '테스트 소유자', doc().flow.rev).doc;
  const command = (body: Record<string, unknown>) =>
    brain.command(id, '테스트 소유자', { ...body, rev: doc().flow.rev, version: read().version });
  let requests = 0;
  async function ask(output: BrainOutput, fields: Record<string, unknown> = {}) {
    const requestId = 'studio-request-' + ++requests;
    command({ action: 'ask', requestId, targetId: root, text: originalText, lens: 'explore', structure: true, ...fields });
    assert.equal(pending.length, 1);
    const { input, finish } = pending.shift()!;
    finish(output);
    await setImmediate();
    const turn = read().turns.find(item => item.id === requestId);
    assert.ok(turn);
    assert.equal(turn.status, 'done', turn.error);
    return { input, turn };
  }
  return { doc, read, edit, command, ask, reopen, root, id, get store() { return store; }, get editing() { return editing; } };
}

function node(doc: FlowDoc, id: string) {
  const found = doc.nodes.find(item => item.id === id);
  assert.ok(found, '저장된 노드 ' + id);
  return found;
}

function edge(doc: FlowDoc, id: string) {
  const found = doc.edges.find(item => item.id === id);
  assert.ok(found, '저장된 선 ' + id);
  return found;
}

function stage(doc: FlowDoc, map: string, step: number) {
  const found = doc.nodes.find(item => item.stageRef?.map === map && item.stageRef.step === step);
  assert.ok(found, '저장된 단계 ' + step);
  return found;
}

const fold = (doc: FlowDoc, id: string): Op[] => settle(doc, [{ op: 'node.update', id, set: { collapsed: !node(doc, id).collapsed } }]);
function wired(result: ReturnType<typeof wireEdit>) {
  if (result.error !== undefined) assert.fail(result.error);
  return result.ops;
}

test('원문과 생성 단계의 편집을 다음 응답 및 SQLite 재시작 뒤에도 복원한다', async t => {
  const f = fixture(t);
  const { turn: original } = await f.ask(plan);
  assert.ok(original.outline);
  const [submission, review, criteria] = original.outline.parts;
  f.command({ action: 'mark', turnId: original.id, nodeId: review.nodeId, decision: 'discuss' });
  f.command({ action: 'route', turnId: original.id, step: 0, link: 0, nodeId: submission.nodeId });
  f.command({ action: 'reference', turnId: original.id, from: submission.nodeId, to: review.nodeId, enabled: true });
  const ledger = f.read();
  const before = f.doc();
  const source = boardSource(ledger.turns);
  assert.ok(source);
  const draft = editableMap(before, source, ledger.routes);
  assert.ok(draft.ops.length);
  assert.deepEqual(f.doc(), before);

  // 단계는 자기 생각을 담은 폴더가 되고, 담당을 고른 선은 그 노드에서 바로 출발한다.
  const from = stage(draft.doc, original.createdAt, 0);
  const to = stage(draft.doc, original.createdAt, 1);
  assert.ok(from.kind === 'group' && from.collapsed && !from.inputs?.length && !from.outputs?.length);
  assert.deepEqual(draft.doc.nodes.filter(item => item.group === to.id).map(item => item.id).sort(), [review.nodeId, criteria.nodeId].sort());
  assert.ok(!draft.doc.nodes.some(item => item.stageRef?.step === -1));
  const generated = draft.doc.edges.find(item => item.branchRef?.map === original.createdAt);
  assert.ok(generated);
  assert.deepEqual([generated.source, generated.target], [submission.nodeId, to.id]);
  assert.deepEqual(readPlaces(draft.doc, new Set(original.outline.parts.map(part => part.edgeId))).ops, []);

  f.edit(...draft.ops, ...fold(draft.doc, from.id));
  const savedOutline = f.read().turns[0].outline;
  assert.deepEqual(savedOutline, { ...original.outline, parts: [submission, { ...review, decision: 'discuss' }, criteria] });
  assert.equal(edge(foldedLines(f.doc()), generated.id).source, submission.nodeId);
  f.edit(...fold(f.doc(), from.id));
  assert.equal(edge(foldedLines(f.doc()), generated.id).source, from.id);
  f.edit(...fold(f.doc(), from.id));
  f.edit(...settle(f.doc(), moveNodes(f.doc(), new Map([[from.id, { x: -1600, y: 140 }]]), undefined)));
  assert.equal(node(f.doc(), from.id).collapsed, false);
  assert.equal(node(f.doc(), from.id).x, -1600);
  assert.equal(node(f.doc(), from.id).pinned, true);

  const manual = newGroup(f.doc(), { x: 3900, y: 900 });
  f.edit(...manual.ops, { op: 'node.add', node: { id: 'manual_child', title: '첫 항목', group: manual.id, x: 24, y: 56 } },
    { op: 'node.update', id: manual.id, set: { title: '직접 추가한 그룹', role: '지원팀' } });
  f.edit(...fold(f.doc(), to.id));
  const opened = f.doc();
  assert.equal(isHidden(opened, node(opened, criteria.nodeId)), false);
  const box = boxes(opened).get(manual.id);
  assert.ok(box);
  f.edit(...settle(opened, moveNodes(opened, new Map([[criteria.nodeId, { x: box.x + 30, y: box.y + 160 }]]), manual.id)));
  assert.equal(node(f.doc(), criteria.nodeId).group, manual.id);
  assert.equal(node(f.doc(), criteria.nodeId).parent, review.nodeId);

  const add = changePort(f.doc(), manual.id, 'inputs', { kind: 'add' });
  assert.ok(add.ops, add.error);
  f.edit(...add.ops);
  // The first one names the socket the node already had. The next one is new.
  f.edit(...changePort(f.doc(), manual.id, 'inputs', { kind: 'add' }).ops!);
  const inputs = node(f.doc(), manual.id).inputs;
  assert.ok(inputs);
  assert.equal(inputs.length, 2);
  const [defaultInput, manualInput] = inputs;
  assert.equal(defaultInput.id, 'in');
  assert.notEqual(manualInput.id, defaultInput.id);
  const rename = changePort(f.doc(), manual.id, 'inputs', { kind: 'rename', id: manualInput.id, label: '검토 접수' });
  assert.ok(rename.ops, rename.error);
  f.edit(...rename.ops);
  f.edit(...wired(wireEdit(f.doc(), { source: submission.nodeId, sourceHandle: 'out', target: manual.id, targetHandle: manualInput.id },
    { ...generated, sourceHandle: 'out', targetHandle: 'in' })));
  const source2 = wired(wireEdit(f.doc(), { source: criteria.nodeId, sourceHandle: 'out', target: manual.id, targetHandle: manualInput.id },
    { ...edge(f.doc(), generated.id), sourceHandle: 'out', targetHandle: manualInput.id }));
  const outlineReconnect = wired(wireEdit(f.doc(), { source: f.root, sourceHandle: 'out', target: criteria.nodeId, targetHandle: 'in' },
    { id: criteria.edgeId, source: review.nodeId, sourceHandle: 'out', target: criteria.nodeId, targetHandle: 'in' }));
  const bend = { x: 27, y: -46 };
  f.edit(...source2, ...outlineReconnect, { op: 'edge.update', id: generated.id, set: { bend, description: '사용자가 옮긴 선' } },
    { op: 'node.update', id: from.id, set: { title: '신청 운영실', role: '신청 운영팀' } });
  f.edit(...basisEdit(f.doc(), from.id, { type: 'create', title: '직접 추가한 근거' }));
  const basis = node(f.doc(), from.id).basis?.find(id => id !== submission.nodeId);
  assert.ok(basis);
  f.edit(...basisEdit(f.doc(), manual.id, { type: 'link', id: basis }),
    ...basisEdit(f.doc(), to.id, { type: 'link', id: submission.nodeId }));
  assert.deepEqual(new Set(basisUsage(f.doc()).get(basis)), new Set([from.id, manual.id]));
  assert.deepEqual(new Set(basisUsage(f.doc()).get(submission.nodeId)), new Set([from.id, to.id]));

  const note = f.editing.createThread(f.id, '테스트 소유자',
    { target_type: 'node', target_id: review.nodeId, body: '@소유자 심사 근거 확인' }, true, true);
  f.editing.reply(note.id, '테스트 소유자', '확인했습니다.', true);
  const resolved = f.editing.resolve(note.id);
  const wireNote = f.editing.createThread(f.id, '테스트 소유자',
    { target_type: 'edge', target_id: generated.id, body: '옮긴 연결의 주석', anchor: { at: 0.4 } }, true, true);
  const edited = f.doc();
  assert.deepEqual(lint(edited).issues, []);
  assert.deepEqual(node(edited, from.id).stageRef, { map: original.createdAt, step: 0 });
  assert.equal(node(edited, from.id).title, '신청 운영실');
  assert.equal(node(edited, from.id).role, '신청 운영팀');
  assert.deepEqual(node(edited, manual.id).inputs, [defaultInput, { id: manualInput.id, label: '검토 접수' }]);
  // The raw graph and history cannot contain captions from the private turn.
  assert.doesNotMatch(JSON.stringify([edited,f.store.oplog(f.id,-1,true)]),/심사 요청/);
  const moved = edge(boardCaptions(edited, ledger.turns), generated.id);
  assert.deepEqual([moved.source, moved.target, moved.target_port, moved.label, moved.bend, moved.description, moved.branchRef],
    [criteria.nodeId, manual.id, manualInput.id, '심사 요청', bend, '사용자가 옮긴 선', generated.branchRef]);
  assert.equal(edge(edited, criteria.edgeId).source, f.root);
  assert.equal(edge(edited, criteria.edgeId).target, criteria.nodeId);
  assert.deepEqual(f.read().turns[0].outline, savedOutline);
  assert.doesNotMatch(JSON.stringify([edited, f.store.oplog(f.id, -1, true)]), /SYNTHETIC_RAW_/);

  const discussion = await f.ask(proposal, {
    text: '심사 일정을 어떻게 정할까요?', targetId: review.nodeId, structure: false, stage: { turnId: original.id, step: 1 },
  });
  assert.equal(discussion.input.stage?.basis, 1);
  assert.match(discussion.input.neighbors.join(' '), /신청 자료 → 심사 자료/);
  assert.deepEqual(f.doc(), edited);
  const updatedPlan: BrainOutput = {
    ...plan, outline: undefined,
    graph: { ...graph, steps: [{ ...graph.steps[0], title: '모델의 새 제목' }, graph.steps[1]] },
  };
  const { turn: revision } = await f.ask(updatedPlan, { sourceTurn: original.id });
  assert.equal(revision.graph?.steps[0].title, '모델의 새 제목');
  const newView = editableMap(f.doc(), boardSource(f.read().turns), f.read().routes);
  assert.deepEqual(newView.ops, []);
  assert.deepEqual(newView.doc, edited);

  const savedBrain = f.read();
  assert.deepEqual(savedBrain.turns[0].outline, savedOutline);
  assert.deepEqual(savedBrain.turns[0].graph, graph);
  assert.deepEqual(savedBrain.turns[1].stage, { turnId: original.id, step: 1 });
  assert.equal(savedBrain.turns[1].reply, proposal.reply);
  assert.deepEqual(savedBrain.references, [{ turnId: original.id, from: submission.nodeId, to: review.nodeId }]);
  assert.deepEqual(savedBrain.routes, [{ turnId: original.id, step: 0, link: 0, nodeId: submission.nodeId }]);
  f.reopen();
  assert.deepEqual(f.doc(), edited);
  assert.deepEqual(f.read(), savedBrain);
  assert.deepEqual(f.store.thread(resolved.id), resolved);
  assert.deepEqual(f.store.thread(wireNote.id), wireNote);
  assert.equal(node(f.doc(), 'manual_child').group, manual.id);
});

test('그래프 없는 최상위 원문에서 만든 두 모듈을 직접 잇고 원래 갈래를 보존한다', async t => {
  const f = fixture(t);
  const { turn } = await f.ask({ ...plan, graph: undefined });
  const before = f.doc();
  const source = boardSource(f.read().turns);
  assert.ok(source);
  assert.equal(source.graph, undefined);
  const draft = editableMap(before, source);
  assert.deepEqual(draft.doc.edges, before.edges);
  const a = stage(draft.doc, turn.createdAt, 0), b = stage(draft.doc, turn.createdAt, 1);
  assert.ok(a.collapsed && b.collapsed);
  const connect = wired(wireEdit(draft.doc, { source: a.id, sourceHandle: 'out', target: b.id, targetHandle: 'in' }));
  assert.equal(connect.length, 1);
  const attached = f.edit(...draft.ops, ...connect);
  assert.deepEqual(lint(attached).issues, []);
  const added = attached.edges.find(item => item.source === a.id && item.target === b.id);
  assert.ok(added);
  assert.deepEqual(edgePort(attached, added, 'source'), { id: 'out', inner: false });
  assert.deepEqual(edgePort(attached, added, 'target'), { id: 'in', inner: false });
  assert.deepEqual(attached.edges.filter(item => item.source === f.root), before.edges.filter(item => item.source === f.root));
  assert.deepEqual(foldedLines(attached).edges.filter(item => item.source === f.root).map(item => item.target), [a.id, b.id]);
  f.reopen();
  assert.deepEqual(f.doc(), attached);
  assert.ok(f.read().turns[0].outline?.parts.every(part => !part.detached));
});

for (const list of ['inputs', 'outputs'] as const) {
  test('마지막 자식을 다른 모듈로 옮겨도 기존 면과 포트가 남는다 ' + list, t => {
    const f = fixture(t);
    const ticket = { id: 'ticket', label: '전달' };
    const alternate = { id: 'alternate', label: '다른 접점' };
    const from = list === 'outputs';
    const side = from ? 'target' : 'source';
    const otherSide = from ? 'source' : 'target';
    const key = from ? 'target_port' : 'source_port';
    const otherKey = from ? 'source_port' : 'target_port';
    const before = f.edit(
      { op: 'flow.update', set: { arrange: 'free' } },
      { op: 'node.add', node: { id: 'box', kind: 'group', title: '기존 틀', [list]: [ticket, alternate], x: 800, y: 0 } },
      { op: 'node.add', node: { id: 'other', kind: 'group', title: '옮길 틀', [list]: [ticket], x: 2500, y: 0 } },
      { op: 'node.add', node: { id: 'item', kind: 'draft', title: '마지막 자식', group: 'box', x: 250, y: 110 } },
      { op: 'node.add', node: { id: 'next', kind: 'draft', title: '외부 항목', x: 1800, y: 0 } },
      { op: 'edge.add', edge: { id: 'inner', source: from ? 'item' : 'box', target: from ? 'box' : 'item', [key]: ticket.id } },
      { op: 'edge.add', edge: { id: 'outer', source: from ? 'box' : 'next', target: from ? 'next' : 'box', [otherKey]: ticket.id } },
      { op: 'edge.add', edge: { id: 'incoming', source: from ? 'other' : 'item', target: from ? 'item' : 'other', [otherKey]: ticket.id } },
    );
    assert.deepEqual(lint(before).issues, []);
    const leave = moveNodes(before, new Map([['item', { x: -3400, y: -800 }]]), null);
    assert.ok(leave.length);
    const outside = f.edit(...leave);
    assert.equal(node(outside, 'item').group ?? undefined, undefined);
    const destination = boxes(outside).get('other');
    assert.ok(destination);
    const enter = moveNodes(outside, new Map([['item', { x: destination.x + 40, y: destination.y + 60 }]]), 'other');
    assert.ok(enter.length);
    const moved = f.edit(...enter);
    assert.equal(node(moved, 'item').group, 'other');
    assert.ok(!moved.nodes.some(item => item.group === 'box'));
    assert.equal(node(moved, 'box').kind, 'group');
    assert.deepEqual(edgePort(moved, edge(moved, 'inner'), side), { id: ticket.id, inner: true });
    assert.deepEqual(edgePort(moved, edge(moved, 'outer'), otherSide), { id: ticket.id, inner: false });
    assert.deepEqual(edgePort(moved, edge(moved, 'incoming'), otherSide), { id: ticket.id, inner: false });
    assert.deepEqual(lint(moved).issues, []);
    const attachments = portAttachments(moved, node(moved, 'box'), list, ticket.id);
    assert.deepEqual(attachments.map(item => [item.edge.id, item.face]), [['inner', 'inner'], ['outer', 'outer']]);
    const replace = changePort(moved, 'box', list, { kind: 'remove', id: ticket.id, replacement: alternate.id });
    assert.ok(replace.ops, replace.error);
    const saved = f.edit(...replace.ops);
    f.reopen();
    assert.deepEqual(f.doc(), saved);
    assert.equal(saved.edges.length, before.edges.length);
    assert.deepEqual(edgePort(saved, edge(saved, 'inner'), side), { id: alternate.id, inner: true });
    assert.deepEqual(edgePort(saved, edge(saved, 'outer'), otherSide), { id: alternate.id, inner: false });
    assert.deepEqual(lint(saved).issues, []);
  });
}

for (const editKind of ['body', 'title', 'delete'] as const) {
  test('원문 항목의 내용 변경이나 삭제에 기존 안전장치를 적용한다 ' + editKind, async t => {
    const f = fixture(t);
    const { turn: source } = await f.ask(plan);
    assert.ok(source.outline);
    const [submission, review, criteria] = source.outline.parts;
    f.command({ action: 'mark', turnId: source.id, nodeId: review.nodeId, decision: 'keep' });
    const draft = editableMap(f.doc(), boardSource(f.read().turns));
    assert.ok(draft.ops.length);
    f.edit(...draft.ops);
    assert.ok(f.read().turns[0].outline?.parts.every(part => !part.detached));
    const note = f.editing.createThread(f.id, '테스트 소유자',
      { target_type: 'node', target_id: review.nodeId, body: '편집 전에 남긴 주석' }, true, true);
    const question = { targetId: review.nodeId, stage: { turnId: source.id, step: 1 }, text: '근거 확인', structure: false };
    const { turn: suggestion } = await f.ask(proposal, question);
    const mutation: Op = editKind === 'delete'
      ? { op: 'node.delete', id: review.nodeId }
      : { op: 'node.update', id: review.nodeId, set: { [editKind]: '소유자가 바꾼 내용' } };
    const protectedDoc = f.doc();
    assert.throws(() => f.editing.edit(f.id, [mutation], '공유 편집자', protectedDoc.flow.rev, undefined, true), { status: 409 });
    assert.deepEqual(f.doc(), protectedDoc);

    f.edit(mutation);
    const saved = f.read();
    const [original, previousQuestion] = saved.turns;
    assert.deepEqual(original.outline?.parts, [submission,
      { ...review, detached: true, ...(editKind === 'delete' && { detachedDecision: 'keep' }) },
      { ...criteria, detached: true }]);
    assert.equal(original.status, 'done');
    assert.equal(original.text, originalText);
    assert.equal(original.graph, undefined);
    assert.deepEqual(original.previousGraph, editKind === 'delete' ? undefined : graph);
    assert.equal(previousQuestion.status, 'stale');
    assert.throws(() => f.command({ action: 'adopt', turnId: suggestion.id, ideaId: suggestion.ideas[0].id }), { status: 409 });
    assert.throws(() => f.command({ action: 'mark', turnId: source.id, nodeId: review.nodeId, decision: 'discuss' }), { status: 409 });
    assert.throws(() => f.command({ action: 'undoOutline', turnId: source.id }), { status: 409 });
    f.reopen();
    assert.deepEqual(f.read(), saved);
    const stored = f.store.thread(note.id);
    assert.equal(stored?.status, editKind === 'delete' ? 'orphaned' : 'open');
    assert.deepEqual(stored?.messages, note.messages);
    assert.deepEqual(stored?.anchor, note.anchor);
  });
}

test('새 발상 보드에서 만든 입출력 관계와 실제 선을 SQLite 재접속 후에도 구별한다',t=>{
  const f=fixture(t);
  const frame=newGroup(f.doc(),{x:400,y:200}),child={id:'child'};
  f.edit(...frame.ops,{op:'node.add',node:{id:child.id,title:'안쪽',group:frame.id,x:24,y:56}});
  const ports=[
    {id:'in',label:'신청서',assignee:child.id},
    {id:'maybe',label:'추가 요청',candidate:child.id},
    {id:'ref',label:'원본',reference:f.root},
    {id:'empty',label:'미정'},
  ];
  f.edit({op:'node.update',id:frame.id,set:{inputs:ports}},
    {op:'edge.add',edge:{id:'actual',source:f.root,target:frame.id,target_port:'ref'}});
  f.reopen();
  assert.deepEqual(node(f.doc(),frame.id).inputs,ports);
  assert.equal(edge(f.doc(),'actual').target_port,'ref');
  assert.equal(f.read().turns.length,0);
});
