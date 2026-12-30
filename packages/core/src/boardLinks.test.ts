import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOps, boxLinks, expandLinks, frameInset, hiddenIn, isHidden, lint, linkHost, linkNode, makeRoom, measure, normalizeEdge, normalizeNode, ownOps, quotes, readPlaces, runSource, runView, settle, tidy, LINK_NODES, type BrainTurn, type FlowDoc, type FlowEdge, type FlowNode, type LinkedBoard, type Op } from './index.ts';

const board = (id: string, nodes: (Partial<FlowNode> & { id: string })[], edges: (Partial<FlowEdge> & { id: string; source: string; target: string })[] = [], flow: Partial<FlowDoc['flow']> = {}): FlowDoc => ({
  flow: { id, title: id + ' 보드', layout: 'LR', rev: 4, created_at: '', updated_at: '', mode: 'concept', brainstorm: true, arrange: 'free', ...flow },
  nodes: nodes.map(n => normalizeNode(n)), edges: edges.map(e => normalizeEdge(e)),
});
const reader = (...docs: FlowDoc[]) => { const all = new Map(docs.map((doc): [string, LinkedBoard] => [doc.flow.id, { title: doc.flow.title, doc }])); return (id: string) => all.get(id) ?? null; };
const recipe = board('recipe', [
  { id: 'look', kind: 'agent', agent: 'manual', title: '찾기', x: 40, y: 60 },
  { id: 'pick', kind: 'decision', title: '고르기', x: 300, y: 60, parent: 'look', rule: 'steps.look.output.found == true', outcomes: ['true', 'false'] },
  { id: 'write', kind: 'agent', agent: 'manual', title: '쓰기', x: 560, y: 60, parent: 'pick', body: '{{ steps.look.output }}를 읽고 steps.look이라는 말은 그대로 둔다' },
], [{ id: 'a', source: 'look', target: 'pick' }, { id: 'b', source: 'pick', target: 'write', when: 'true' }], { goal: '한 장으로' });
const host = (more: Partial<FlowNode> = {}) => board('host', [{ id: 'before', kind: 'agent', agent: 'manual', x: 0, y: 100 }, { id: 'q', kind: 'group', title: '옛 이름', x: 300, y: 40, link: { flow: 'recipe' }, w: 900, h: 900, ...more }, { id: 'after', kind: 'agent', agent: 'manual', x: 1500, y: 100 }],
  [{ id: 'in', source: 'before', target: 'q' }, { id: 'out', source: 'q', target: 'after' }]);

test('링크한 보드는 그룹 안에 그대로 펼쳐지고 저장된 보드는 바뀌지 않는다', () => {
  const doc = host(), before = JSON.stringify(doc), view = expandLinks(doc, reader(recipe)), group = view.nodes.find(n => n.id === 'q')!;
  assert.equal(JSON.stringify(doc), before);
  assert.deepEqual([group.title, group.link], ['recipe 보드', { flow: 'recipe', state: 'shown' }]);
  const inside = view.nodes.filter(n => n.group === 'q'), inset = frameInset(group, 'LR');
  assert.deepEqual(inside.map(n => [n.id, n.parent, n.x - inset.x, n.y - inset.y]), [['q--look', null, 0, 0], ['q--pick', 'q--look', 260, 0], ['q--write', 'q--pick', 520, 0]]);
  assert.ok(measure(view).get('q')!.height < 900, '저장해 둔 크기가 남지 않는다');
  assert.equal(inside[1].rule, 'steps.q--look.output.found == true');
  assert.equal(inside[2].body, '{{ steps.q--look.output }}를 읽고 steps.look이라는 말은 그대로 둔다');
  assert.deepEqual(readPlaces(view).ops, [], '화면이 자리를 고칠 것이 없다');
});

test('같은 보드를 두 번 인용해도 ID가 겹치지 않는다', () => {
  const doc = applyOps(host(), [{ op: 'node.add', node: { id: 'q2', kind: 'group', link: { flow: 'recipe' }, x: 0, y: 900 } }, { op: 'node.add', node: { id: 'q--look', title: '직접 그린 노드' } }]);
  const ids = expandLinks(doc, reader(recipe)).nodes.map(n => n.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(ids.length, 11);
});

test('안쪽 노드는 고칠 수 없고 바깥 선은 링크한 보드 전체에 이어진다', () => {
  const doc = host(), view = expandLinks(doc, reader(recipe));
  assert.deepEqual(['q--look', 'q--a', 'q', 'before', 'in', 'none'].map(id => linkHost(view, id)), ['q', 'q', undefined, undefined, undefined, undefined]);
  const ops: Op[] = [{ op: 'node.update', id: 'q--look', set: { title: 'x' } }, { op: 'node.delete', id: 'q--pick' }, { op: 'node.add', node: { id: 'n', group: 'q' } }, { op: 'edge.delete', id: 'q--a' },
    { op: 'edge.add', edge: { id: 'inner', source: 'q--look', target: 'q--write' } }, { op: 'edge.add', edge: { id: 'line', source: 'before', target: 'q--write', target_port: 'p' } },
    { op: 'node.update', id: 'after', set: { parent: 'q--write', x: 5 } }, { op: 'node.update', id: 'q', set: { x: 9 } }];
  const own = ownOps(view, ops);
  assert.deepEqual(own, [{ op: 'edge.add', edge: { id: 'line', source: 'before', target: 'q' } }, { op: 'node.update', id: 'after', set: { x: 5 } }, { op: 'node.update', id: 'q', set: { x: 9 } }]);
  applyOps(doc, own);
  assert.equal(ownOps(recipe, ops), ops);
  assert.throws(() => applyOps(doc, [{ op: 'node.update', id: 'q--look', set: { title: 'x' } }]));
  assert.throws(() => applyOps(doc, [{ op: 'node.update', id: 'after', set: { group: 'q' } }]), /takes no nodes/);
  assert.throws(() => applyOps(doc, [{ op: 'node.update', id: 'after', set: { link: { flow: 'recipe' } } }]), /그룹에만/);
  assert.throws(() => applyOps(board('x', [{ id: 'g', kind: 'group' }, { id: 'n', group: 'g' }]), [{ op: 'node.update', id: 'g', set: { link: { flow: 'recipe' } } }]), /holds nodes/);
});

test('옮기고 접고 정리하고 지워도 안쪽은 원본 그대로이고 저장할 것만 남는다', () => {
  const doc = host(), read = reader(recipe), view = expandLinks(doc, read);
  for (const edit of [[{ op: 'node.update', id: 'q', set: { x: 700, y: 400 } }], [{ op: 'node.update', id: 'q', set: { collapsed: true } }], [{ op: 'node.update', id: 'q', set: { inputs: [{ id: 'i', label: '재료' }] } }], tidy(view), [{ op: 'node.delete', id: 'q' }]] as Op[][]) {
    const done = settle(view, edit), next = expandLinks(applyOps(doc, ownOps(view, done)), read);
    assert.deepEqual(readPlaces(next).ops, [], JSON.stringify(edit));
    const shown = applyOps(view, done), at = (d: FlowDoc) => d.nodes.map(n => [n.id, n.x, n.y]).sort();
    assert.deepEqual(at(next), at(shown), '보이던 자리와 저장한 뒤의 자리가 같다 ' + JSON.stringify(edit));
  }
  const folded = expandLinks(host({ collapsed: true }), read);
  assert.ok(isHidden(folded, folded.nodes.find(n => n.id === 'q--look')!) && hiddenIn(folded).has('q--a'));
  assert.deepEqual(applyOps(view, [{ op: 'node.delete', id: 'q' }]).nodes.map(n => n.id), ['before', 'after']);
});

test('방향이 다른 보드는 인용한 쪽의 방향으로 놓는다', () => {
  const view = expandLinks(applyOps(host(), [{ op: 'flow.update', set: { layout: 'TB' } }]), reader(recipe)), y = view.nodes.filter(n => n.group === 'q').map(n => n.y);
  assert.ok(y[0] < y[1] && y[1] < y[2]);
});

test('여러 겹으로 인용하고, 되돌아오는 인용과 없는 보드는 이유를 남긴다', () => {
  const middle = board('middle', [{ id: 'm', kind: 'group', link: { flow: 'recipe' } }, { id: 'back', kind: 'group', link: { flow: 'host' }, y: 900 }, { id: 'gone', kind: 'group', link: { flow: 'nowhere' }, y: 1300 }]);
  const doc = board('host', [{ id: 'q', kind: 'group', link: { flow: 'middle' } }]), all = reader(recipe, middle, doc), view = expandLinks(doc, all);
  const state = (id: string) => view.nodes.find(n => n.id === id)!.link!.state;
  assert.deepEqual(['q', 'q--m', 'q--back', 'q--gone'].map(state), ['shown', 'shown', 'loop', 'missing']);
  assert.equal(linkHost(view, 'q--m--look'), 'q');
  assert.equal(expandLinks(doc, () => undefined).nodes[0].link!.state, undefined);
  assert.deepEqual(lint(runView(expandLinks(doc, all, { run: true }))).issues.filter(i => i.level === 'error').map(i => [i.code, i.node]), [['link_loop', 'q--back'], ['link_missing', 'q--gone']]);
  const of = (id: string) => ({ host: ['middle'], middle: ['recipe', 'host'] } as Record<string, string[]>)[id] ?? [];
  assert.deepEqual([quotes('host', 'recipe', of), quotes('recipe', 'host', of), quotes('host', 'host', of)], [true, false, true]);
  const many = board('many', Array.from({ length: LINK_NODES }, (_, i) => ({ id: 'n' + i })));
  const two = expandLinks(board('host', [{ id: 'a', kind: 'group', link: { flow: 'many' } }, { id: 'b', kind: 'group', link: { flow: 'recipe' } }]), reader(many, recipe));
  assert.deepEqual(two.nodes.slice(0, 2).map(n => n.link!.state), ['shown', 'large']);
});

test('링크한 보드의 단계가 앞뒤 단계와 이어져 실행된다', () => {
  const view = runView(expandLinks(host(), reader(recipe), { run: true })), pairs = view.edges.map(e => [e.source, e.target].join('>'));
  for (const pair of ['before>q--look', 'q--look>q--pick', 'q--pick>q--write', 'q--write>after']) assert.ok(pairs.includes(pair), pair);
  assert.deepEqual(lint(view).issues.filter(i => i.level === 'error'), []);
  assert.match(view.nodes.find(n => n.id === 'q--look')!.body, /한 장으로/);
  assert.doesNotMatch(view.nodes.find(n => n.id === 'before')!.body, /한 장으로/);
});

test('예전 실행 보드의 시작과 끝은 지나가는 자리가 되고 설명용 선은 빠진다', () => {
  const old = board('recipe', [{ id: 's', kind: 'start' }, { id: 'a', kind: 'agent', agent: 'manual', x: 200 }, { id: 'e', kind: 'end', x: 500 }], [{ id: '1', source: 's', target: 'a' }, { id: '2', source: 'a', target: 'e' }, { id: '3', source: 'e', target: 's', type: 't' }],
    { mode: 'agentic', brainstorm: undefined, edge_types: [{ id: 't', name: '참고', description: '', exec: false, style: { pattern: 'dotted' } }] });
  const view = runView(expandLinks(host(), reader(old), { run: true }));
  assert.deepEqual([view.nodes.filter(n => n.kind === 'start').map(n => n.id), view.nodes.filter(n => n.kind === 'end').map(n => n.id)], [['run_start'], ['run_end']]);
  assert.deepEqual(lint(view).issues.filter(i => i.level === 'error'), []);
  assert.equal(expandLinks(host(), reader(old)).edges.find(e => e.id === 'q--3')!.style!.pattern, 'dotted');
});

test('원문에서 나온 항목은 인용해서 실행해도 나가지 않는다', () => {
  const doc = board('recipe', [{ id: 'topic', title: '주제', body: 'PRIVATE_BODY' }, { id: 'a', kind: 'agent', agent: 'manual' }, { id: 'private', title: 'PRIVATE_TITLE' }], [{ id: 'ta', source: 'topic', target: 'a' }, { id: 'source', source: 'topic', target: 'private' }]);
  const turns = [{ targetId: 'topic', outline: { parts: [{ nodeId: 'private', edgeId: 'source' }] } }] as unknown as BrainTurn[];
  const said = JSON.stringify(runView(expandLinks(host(), reader(runSource(doc, turns)), { run: true })));
  assert.doesNotMatch(said, /PRIVATE/);
  assert.match(said, /q--a/);
});

test('넣을 때 적는 크기는 그려지는 크기와 같다', () => {
  const doc = board('host', [{ id: 'one' }]), read = reader(recipe), node = linkNode(doc, { id: 'q', x: 10, y: 20 }, 'recipe', read);
  assert.deepEqual([node.kind, node.title, node.link, node.order], ['group', 'recipe 보드', { flow: 'recipe' }, 1]);
  const stored = applyOps(doc, [{ op: 'node.add', node }]);
  assert.deepEqual(measure(stored).get('q'), measure(expandLinks(stored, read)).get('q'));
});

test('자리를 스스로 정하는 보드에서도 링크 안쪽의 배치는 그대로다', () => {
  for (const flow of [{ arrange: undefined }, { arrange: undefined, layout: 'TB' as const }]) {
    const doc = host(), auto: FlowDoc = { ...doc, flow: { ...doc.flow, ...flow } }, view = expandLinks(auto, reader(recipe)), size = measure(view).get('q')!;
    const placed = readPlaces(view), inner = (board: FlowDoc) => board.nodes.filter(n => n.id.startsWith('q--')).map(n => [n.id, n.x, n.y]);
    assert.deepEqual(inner(placed.doc), inner(view));
    assert.deepEqual(measure(placed.doc).get('q'), size);
    assert.equal(placed.doc.flow.arrange, 'free');
    assert.ok(placed.ops.every(op => !('id' in op) || !op.id.startsWith('q--')));
    const sizes = measure(placed.doc), at = new Map(placed.doc.nodes.map(n => [n.id, n])), q = at.get('q')!;
    for (const id of ['before', 'after']) {
      const n = at.get(id)!, s = sizes.get(id)!;
      assert.ok(n.x >= q.x + size.width || q.x >= n.x + s.width || n.y >= q.y + size.height || q.y >= n.y + s.height, id + '이 링크와 겹치지 않는다');
    }
    // Without the original at hand, the saved size keeps its room.
    const alone = readPlaces(auto).doc.nodes.find(n => n.id === 'q')!;
    assert.deepEqual([alone.w, alone.h], [900, 900]);
  }
});

test('여러 겹 안쪽에서도 커진 보드가 옆 노드를 덮지 않는다', () => {
  const middle = host({ w: 320, h: 200 }), near: FlowDoc = { ...middle, nodes: middle.nodes.map(n => n.id === 'after' ? { ...n, x: 700 } : n) };
  const top = board('top', [{ id: 'm', kind: 'group', link: { flow: 'host' }, x: 0, y: 0 }]), read = reader(recipe, near), kept = JSON.stringify(near);
  const view = expandLinks(top, read), sizes = measure(view), at = (id: string) => view.nodes.find(n => n.id === id)!, q = at('m--q'), after = at('m--after');
  assert.ok(after.x >= q.x + sizes.get('m--q')!.width);
  assert.equal(JSON.stringify(near), kept, '원본은 그대로다');
  assert.deepEqual(expandLinks(top, read, { run: true }).nodes.map(n => n.id), view.nodes.map(n => n.id));
});

test('입력 이름과 따옴표 안의 글은 단계 이름처럼 보여도 그대로 둔다', () => {
  const rule = 'inputs.steps.look == "steps.look" && steps.look.output.found == true';
  const doc = board('recipe', [{ id: 'look', kind: 'agent', agent: 'manual' }, { id: 'pick', kind: 'decision', rule }]);
  assert.equal(expandLinks(host(), reader(doc)).nodes.find(n => n.id === 'q--pick')!.rule, 'inputs.steps.look == "steps.look" && steps.q--look.output.found == true');
});

test('여러 겹 안쪽의 노드는 한 번만 센다', () => {
  const inner = board('inner', Array.from({ length: LINK_NODES / 2 }, (_, i) => ({ id: 'n' + i }))), middle = board('recipe', [{ id: 'l', kind: 'group', link: { flow: 'inner' } }]);
  assert.equal(expandLinks(host(), reader(middle, inner), { run: true }).nodes.length, 4 + LINK_NODES / 2);
});

test('승인이나 분기로 끝나는 보드 다음에도 단계를 이을 수 있다', () => {
  for (const [last, when] of [[{ id: 'ok', kind: 'approval' as const, title: '확인' }, ['approved']], [{ id: 'ok', kind: 'decision' as const, title: '확인', rule: 'inputs.allow', outcomes: ['true', 'false'] }, ['true', 'false']]] as const) {
    const run = runView(expandLinks(host(), reader(board('recipe', [last as Partial<FlowNode> & { id: string }])), { run: true }));
    assert.deepEqual(lint(run).issues.filter(issue => issue.level === 'error'), []);
    assert.deepEqual(run.edges.filter(e => e.source === 'q--ok' && e.target === 'after').map(e => e.when), when);
  }
});

test('안쪽 그룹에 든 단계도 앞 단계를 마친 뒤에 시작한다', () => {
  const doc = board('recipe', [{ id: 'first', kind: 'agent', agent: 'manual' }, { id: 'g', kind: 'group' }, { id: 'second', kind: 'agent', agent: 'manual', group: 'g' }], [{ id: 'one', source: 'first', target: 'g' }]);
  const run = runView(expandLinks(host(), reader(doc), { run: true })), pairs = run.edges.map(e => e.source + '>' + e.target);
  assert.ok(pairs.includes('before>q--first') && pairs.includes('q--first>q--second') && pairs.includes('q--second>after'));
  assert.ok(!pairs.includes('before>q--second') && !pairs.includes('q--first>after'));
});

test('그룹 이름이 다른 그룹 이름으로 시작해도 안쪽 ID가 겹치지 않는다', () => {
  const doc = board('host', [{ id: 'q', kind: 'group', link: { flow: 'recipe' } }, { id: 'q-', kind: 'group', link: { flow: 'recipe' } }, { id: 'q--kept', kind: 'note' }]);
  const { nodes, edges } = expandLinks(doc, reader(recipe)), ids = [...nodes, ...edges].map(({ id }) => id);
  assert.equal(nodes.length, 3 + 2 * recipe.nodes.length);
  assert.equal(new Set(ids).size, ids.length);
});

test('안쪽에 접어 둔 링크는 접힌 크기로 재고 옆 노드를 밀지 않는다', () => {
  const middle = host({ collapsed: true }), top = board('top', [{ id: 'near', kind: 'note', x: 900, y: 0, pinned: true }]);
  top.nodes.push(normalizeNode({ ...linkNode(top, { id: 'm', x: 0, y: 0 }, 'host', reader(recipe, middle)), pinned: true }));
  const view = expandLinks(top, reader(recipe, middle));
  assert.deepEqual(measure(boxLinks(view)).get('m'), measure(view).get('m'));
  assert.deepEqual(makeRoom(top, view).ops, []);
});

test('줄어든 원본의 크기도 저장해 두어서 다시 커지면 옆 노드가 비켜 선다', () => {
  const wide = (x: number) => reader(board('recipe', [{ id: 'one', x: 0, y: 0 }, { id: 'two', x, y: 0 }]));
  const doc = board('host', []);
  doc.nodes.push(normalizeNode({ ...linkNode(doc, { id: 'q', x: 0, y: 0 }, 'recipe', wide(1000)), pinned: true }));
  const size = makeRoom(doc, expandLinks(doc, wide(30))), set = size.ops.map(op => op.op === 'node.update' && [op.id, Object.keys(op.set)]);
  assert.deepEqual(set, [['q', ['w', 'h']]], '크기만 저장하고 아무것도 옮기지 않는다');
  const kept = applyOps(doc, [...size.ops, { op: 'node.add', node: { id: 'near', kind: 'note', x: 700, y: 60 } }]);
  assert.deepEqual(makeRoom(kept, expandLinks(kept, wide(30))).ops, []);
  const again = makeRoom(kept, expandLinks(kept, wide(900))).doc, sizes = measure(again), near = again.nodes.find(n => n.id === 'near')!, box = sizes.get('q')!;
  assert.ok(near.x >= box.width || near.y >= box.height || near.y + sizes.get('near')!.height <= 0, '겹치지 않는다');
});

test('그룹에서 나가는 선에 결과를 적었으면 그 결과로만 가고, 적지 않은 선은 남은 결과로 간다', () => {
  const doc = (yes?: string) => board('host', [{ id: 'g', kind: 'group' }, { id: 'pick', kind: 'decision', group: 'g', rule: 'inputs.allow', outcomes: ['true', 'false'] }, { id: 'yes', kind: 'agent', agent: 'manual' }, { id: 'no', kind: 'agent', agent: 'manual' }],
    [{ id: 'y', source: 'g', target: 'yes', ...(yes && { when: yes }) }, { id: 'n', source: 'g', target: 'no', when: 'false' }]);
  for (const yes of ['true', undefined]) {
    const run = runView(doc(yes));
    assert.deepEqual(lint(run).issues.filter(issue => issue.level === 'error'), []);
    assert.deepEqual(run.edges.filter(e => e.source === 'pick').map(e => [e.target, e.when]), [['yes', 'true'], ['no', 'false']]);
  }
});
