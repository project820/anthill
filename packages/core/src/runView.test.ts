import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lint, normalizeEdge, normalizeNode, runNodeTitle, runView, templateDoc, templates, type BrainTurn, type FlowDoc, type FlowEdge, type FlowNode, type RunViewDoc } from './index.ts';

const board = (nodes: (Partial<FlowNode> & { id: string })[], edges: (Partial<FlowEdge> & { id: string; source: string; target: string })[] = []): FlowDoc => ({
  flow: { id: 'f', title: '생각', layout: 'LR', rev: 4, created_at: '', updated_at: '', mode: 'concept', brainstorm: true, arrange: 'free' },
  nodes: nodes.map(n => normalizeNode(n)), edges: edges.map(e => normalizeEdge(e)),
});

test('그린 보드가 그대로 실행용 모습이 되고, 시작과 끝은 자동으로 붙는다', () => {
  const doc = board([{ id: 'g', kind: 'group', title: '묶음' }, { id: 'a', group: 'g', kind: 'agent', agent: 'manual' }, { id: 'b', kind: 'agent', agent: 'manual' },
    { id: 'idea', title: '따로 적은 생각' }], [{ id: 'ab', source: 'a', target: 'b' }]);
  const view = runView(doc);
  assert.deepEqual([view.flow.id, view.flow.rev, view.flow.mode, view.flow.brainstorm], ['f', 4, 'agentic', undefined]);
  assert.deepEqual(view.nodes.map(n => [n.id, n.kind]), [['run_start', 'start'], ['g', 'group'], ['a', 'agent'], ['b', 'agent'], ['idea', 'note'], ['run_end', 'end']]);
  assert.deepEqual(view.edges.map(e => e.id), ['ab', 'run_run_start_a', 'run_b_run_end']);
  assert.deepEqual(lint(view), { ok: true, issues: [] });
  assert.deepEqual(runView(doc), view);
  const restored: RunViewDoc = JSON.parse(JSON.stringify(view));
  const endpoints = restored.nodes.filter(({ kind }) => kind === 'start' || kind === 'end');
  assert.deepEqual(endpoints.map(node => node.title), ['시작', '끝']);
  assert.deepEqual(endpoints.map(node => runNodeTitle(restored, node, 'en')), ['Start', 'End']);
});

test('되돌아오는 선과 모이는 선은 규칙을 따로 적지 않아도 실행할 수 있다', () => {
  const work = (id: string) => ({ id, kind: 'agent' as const, agent: 'manual' as const });
  const doc = board([work('a'), work('b'), work('c'), work('d'), work('e'), { id: 'check', kind: 'approval', outputs: [{ id: 'y', label: '', when: 'approved' }, { id: 'n', label: '', when: 'rejected' }] }], [
    { id: '1', source: 'a', target: 'b' }, { id: '2', source: 'a', target: 'c' }, { id: '3', source: 'b', target: 'd' }, { id: '4', source: 'c', target: 'd' },
    { id: '5', source: 'd', target: 'check' }, { id: '6', source: 'check', source_port: 'n', target: 'd' }, { id: '7', source: 'check', source_port: 'y', target: 'e' }]);
  const view = runView(doc), node = (id: string) => view.nodes.find(n => n.id === id)!;
  assert.equal(node('d').join, 'all');
  assert.ok(node('d').max_visits! >= 2);
  assert.deepEqual(lint(view).issues.filter(i => i.level === 'error').map(i => i.code), []);
  const straight = runView({ ...doc, edges: doc.edges.slice(0, 4) });
  assert.equal(straight.nodes.find(n => n.id === 'd')!.join, 'all');
});

test('처음으로 되돌아오는 그림도 앞에서 시작하고 끝까지 닿는다', () => {
  const work = (id: string, order: number) => ({ id, order, kind: 'agent' as const, agent: 'manual' as const });
  const view = runView(board([work('a', 0), { ...work('b', 1), kind: 'approval' as const, outputs: [{ id: 'y', label: '', when: 'approved' }] }, work('c', 2)], [{ id: '1', source: 'a', target: 'b' }, { id: '2', source: 'b', target: 'c' }, { id: '3', source: 'c', target: 'a' }]));
  assert.deepEqual(view.edges.slice(3).map(e => [e.source, e.target]), [['run_start', 'a'], ['c', 'run_end']]);
  assert.deepEqual(lint(view).issues.filter(i => i.level === 'error'), []);
});

test('직접 그린 시작과 끝은 그대로 쓴다', () => {
  const doc = board([{ id: 's', kind: 'start' }, { id: 'a', kind: 'agent', agent: 'manual' }, { id: 'e', kind: 'end' }], [{ id: '1', source: 's', target: 'a' }, { id: '2', source: 'a', target: 'e' }]);
  const view = runView(doc);
  assert.deepEqual([view.nodes.map(n => n.id), view.edges.map(e => e.id)], [['s', 'a', 'e'], ['1', '2']]);
  const agentic = { ...doc, flow: { ...doc.flow, mode: 'agentic' as const } };
  assert.equal(runView(agentic), agentic);
});

test('explicit endpoint titles stay literal even when their IDs and titles match generated defaults', () => {
  const doc = board([{ id: 'run_start', kind: 'start', title: '시작' }, { id: 'work', kind: 'agent', agent: 'manual' },
    { id: 'run_end', kind: 'end', title: '끝' }], [
    { id: 'a', source: 'run_start', target: 'work' }, { id: 'b', source: 'work', target: 'run_end' },
  ]);
  const view = runView(doc), endpoints = view.nodes.filter(({ kind }) => kind === 'start' || kind === 'end');
  assert.deepEqual(endpoints.map(node => runNodeTitle(view, node, 'en')), ['시작', '끝']);
});

test('그룹 입출력을 지나는 선은 안쪽 노드로 이어지고 선 ID는 남는다', () => {
  const view = runView(board([{ id: 'before', kind: 'gate' }, { id: 'group', kind: 'group', inputs: [{ id: 'in1', label: '받기' }], outputs: [{ id: 'out1', label: '보내기' }] },
    { id: 'inside', kind: 'gate', group: 'group' }, { id: 'after', kind: 'gate' }], [
    { id: 'incoming', source: 'before', target: 'group', target_port: 'in1' }, { id: 'enter', source: 'group', source_port: 'in1', target: 'inside', source_inner: true },
    { id: 'leave', source: 'inside', target: 'group', target_port: 'out1', target_inner: true }, { id: 'outgoing', source: 'group', source_port: 'out1', target: 'after' }]));
  assert.deepEqual(lint(view), { ok: true, issues: [] });
  assert.deepEqual(view.edges.slice(0, 2).map(e => [e.id, e.source, e.target]), [['incoming', 'before', 'inside'], ['outgoing', 'inside', 'after']]);
});

test('원문에서 나온 항목과 원문은 실행으로 나가지 않는다', () => {
  const doc = board([{ id: 'topic', title: '주제', body: 'PRIVATE_BODY' }, { id: 'a', kind: 'agent', agent: 'manual' }, { id: 'private', title: 'PRIVATE_TITLE' }],
    [{ id: 'ta', source: 'topic', target: 'a' }, { id: 'source', source: 'topic', target: 'private' }]);
  const turns = [{ targetId: 'topic', outline: { parts: [{ nodeId: 'private', edgeId: 'source' }] } }] as unknown as BrainTurn[];
  assert.doesNotMatch(JSON.stringify(runView(doc, turns)), /PRIVATE/);
});

test('템플릿은 모두 이어져 있고, 입출력 이름이 맞고, 검사 오류가 없다', () => {
  assert.equal(new Set(templates.map(t => t.id)).size, templates.length);
  for (const template of templates) {
    const doc = templateDoc(template), ids = new Set(doc.nodes.map(n => n.id));
    assert.deepEqual(lint(doc), { ok: true, issues: [] }, template.id);
    assert.ok(doc.nodes.some(n => n.kind === 'group'), template.id);
    assert.ok(doc.nodes.some(n => (n.inputs?.length ?? 0) > 1) && doc.nodes.some(n => (n.outputs?.length ?? 0) > 1), template.id);
    for (const n of doc.nodes) if (n.kind !== 'group') assert.ok(doc.edges.some(e => e.source === n.id || e.target === n.id), template.id + ' ' + n.id);
    assert.ok(doc.edges.every(e => ids.has(e.source) && ids.has(e.target)));
  }
  const meeting = templateDoc(templates.find(t => t.id === 'meeting')!);
  // Before it runs it asks for the notes, and for nothing else.
  assert.deepEqual(lint(runView(meeting)).issues.filter(i => i.level === 'error').map(i => [i.code, i.node]), [['empty_answer', 'n_meeting_notes']]);
  meeting.nodes.find(n => n.id === 'n_meeting_notes')!.answer = '다음 주에 연다';
  assert.deepEqual(lint(runView(meeting)).issues.filter(i => i.level === 'error'), []);
});

test('그룹 입출력에서 갈라지고 모이는 선은 모두 실행 경로가 된다', () => {
  const work = (id: string, group?: string) => ({ id, group, kind: 'agent' as const, agent: 'manual' as const });
  const view = runView(board([work('a'), { id: 'g', kind: 'group', inputs: [{ id: 'i', label: '받기' }], outputs: [{ id: 'o', label: '보내기' }] }, work('b', 'g'), work('c', 'g'), work('d')], [
    { id: 'in', source: 'a', target: 'g', target_port: 'i' }, { id: 'ib', source: 'g', source_port: 'i', target: 'b' }, { id: 'ic', source: 'g', source_port: 'i', target: 'c' },
    { id: 'bo', source: 'b', target: 'g', target_port: 'o' }, { id: 'co', source: 'c', target: 'g', target_port: 'o' }, { id: 'out', source: 'g', source_port: 'o', target: 'd' }]));
  assert.deepEqual(view.edges.map(e => e.source + '>' + e.target).sort(), ['a>b', 'a>c', 'b>d', 'c>d', 'd>run_end', 'run_start>a']);
  assert.equal(new Set(view.edges.map(e => e.id)).size, view.edges.length);
  assert.deepEqual(view.edges.slice(0, 4).map(e => [e.id, e.path]), [['in', ['in', 'ib']], ['ic', ['in', 'ic']], ['out', ['out', 'bo']], ['co', ['out', 'co']]]);
  assert.equal(view.nodes.find(n => n.id === 'd')!.join, 'all');
  assert.deepEqual(lint(view).issues, []);
});

test('연결점 없이 그룹에 닿은 선은 안의 첫 단계와 끝 단계 모두를 뜻하고, 이어지지 않은 생각은 부르지 않는다', () => {
  const work = (id: string, group?: string) => ({ id, group, kind: 'agent' as const, agent: 'manual' as const });
  const view = runView(board([work('a'), { id: 'g', kind: 'group' }, work('b', 'g'), work('c', 'g'), { id: 'idea', group: 'g' }, work('d')],
    [{ id: 'in', source: 'a', target: 'g' }, { id: 'out', source: 'g', target: 'd' }]));
  assert.deepEqual(view.edges.map(e => e.source + '>' + e.target).sort(), ['a>b', 'a>c', 'b>d', 'c>d', 'd>run_end', 'run_start>a']);
  assert.equal(view.nodes.find(n => n.id === 'idea')!.kind, 'note');
});

test('맡긴 단계는 선이 없어도 실행하고, 아무도 맡지 않은 생각만 빠진다', () => {
  const alone = runView(board([{ id: 'a', kind: 'agent', agent: 'codex' }, { id: 'idea' }]));
  assert.equal(alone.nodes.find(n => n.id === 'a')!.kind, 'agent');
  assert.equal(alone.nodes.find(n => n.id === 'idea')!.kind, 'note');
  assert.deepEqual(alone.edges.map(e => e.source + '>' + e.target), ['run_start>a', 'a>run_end']);
  assert.deepEqual(lint(alone), { ok: true, issues: [] });
  const beside = runView(board([{ id: 'a', kind: 'agent', agent: 'codex' }, { id: 'b', kind: 'agent', agent: 'codex' }, { id: 'c', kind: 'approval' }], [{ id: 'ab', source: 'a', target: 'b' }]));
  assert.deepEqual(beside.edges.map(e => e.source + '>' + e.target).sort(), ['a>b', 'b>run_end', 'c>run_end', 'run_start>a', 'run_start>c']);
});

test('끝낼 방법이 없는 되돌림은 실행 전에 알린다', () => {
  const work = (id: string) => ({ id, kind: 'agent' as const, agent: 'manual' as const });
  const issues = lint(runView(board([work('a'), work('b')], [{ id: '1', source: 'a', target: 'b' }, { id: '2', source: 'b', target: 'a' }]))).issues;
  assert.ok(issues.some(i => i.code === 'unbounded_cycle' && i.level === 'error'));
  // An approval elsewhere on the loop does not end the part that never passes it.
  const mixed = lint(runView(board([work('a'), work('b'), { id: 'd', kind: 'approval', outputs: [{ id: 'y', label: '', when: 'approved' }, { id: 'n', label: '', when: 'rejected' }] }, work('e')],
    [{ id: '1', source: 'a', target: 'b' }, { id: '2', source: 'b', target: 'a' }, { id: '3', source: 'b', target: 'd' }, { id: '4', source: 'd', source_port: 'n', target: 'a' }, { id: '5', source: 'd', source_port: 'y', target: 'e' }]))).issues;
  assert.ok(mixed.some(i => i.code === 'unbounded_cycle' && i.level === 'error'));
});

test('길 가운데 둔 메모는 건너뛰어도 앞뒤 순서를 지키고, 곁에 붙인 메모는 실행과 무관하다', () => {
  const work = (id: string) => ({ id, kind: 'agent' as const, agent: 'manual' as const });
  const view = runView(board([work('a'), { id: 'memo', kind: 'note' }, work('c'), { id: 'side', kind: 'note' }],
    [{ id: '1', source: 'a', target: 'memo' }, { id: '2', source: 'memo', target: 'c' }, { id: '3', source: 'side', target: 'c' }]));
  assert.equal(view.nodes.find(n => n.id === 'memo')!.kind, 'gate');
  assert.equal(view.nodes.find(n => n.id === 'side')!.kind, 'note');
  assert.deepEqual(view.edges.filter(e => e.id.startsWith('run_')).map(e => e.source + '>' + e.target), ['run_start>a', 'c>run_end']);
  assert.deepEqual(lint(view).issues.filter(i => i.level === 'error'), []);
});

test('설명용 선만 닿은 메모는 실행 단계가 되지 않는다', () => {
  const work = (id: string) => ({ id, kind: 'agent' as const, agent: 'manual' as const });
  const doc = board([work('a'), { id: 'memo', kind: 'note' }, work('c')], [{ id: '1', source: 'a', target: 'memo', type: 'info' }, { id: '2', source: 'memo', target: 'c', type: 'info' }, { id: '3', source: 'a', target: 'c' }]);
  const view = runView({ ...doc, flow: { ...doc.flow, edge_types: [{ id: 'info', name: '설명', description: '', style: {}, exec: false }] } });
  assert.equal(view.nodes.find(n => n.id === 'memo')!.kind, 'note');
});

test('마지막에 둔 확인과 분기는 어떤 결과로도 끝에 닿고, 빠진 설정은 그 단계에 알린다', () => {
  const run = (set: Partial<FlowNode>) => runView({ flow: { id: 'f', title: '', rev: 1, mode: 'concept' } as FlowDoc['flow'], nodes: [normalizeNode({ id: 'last', title: '마지막', ...set })], edges: [] });
  const ways = (doc: FlowDoc) => doc.edges.filter(edge => edge.source === 'last').map(edge => [edge.when, edge.target]);
  const approval = run({ kind: 'approval', outputs: [{ id: 'no', label: '거절', when: 'rejected' }, { id: 'yes', label: '승인', when: 'approved' }] });
  assert.deepEqual(ways(approval), [['approved', 'run_end']]);
  assert.ok(lint(approval).ok);
  const decision = run({ kind: 'decision', agent: 'codex', outcomes: ['예', '아니요'] });
  assert.deepEqual(ways(decision), [['예', 'run_end'], ['아니요', 'run_end']]);
  assert.deepEqual(lint(decision).issues, []);
  const empty = lint(run({ kind: 'decision' })).issues.filter(issue => issue.level === 'error');
  assert.deepEqual(empty.filter(issue => issue.node === 'last').map(issue => issue.code), ['no_outcomes', 'decision_no_rule']);
});
