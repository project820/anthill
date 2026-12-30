import { demoContactFlow, sampleContactFlow } from './sample.fixture.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOps, OpError, content, evidence, executableDoc, lint, validate, evalRule, checkRule, renderTemplate, toStrictSchema, THEMES, contrast, hsl, normalizeNode, normalizeEdge, resolveNodeStyle, type EdgeType, type FlowDoc, type NodeKind, type ThemeRoles } from './index.ts';

test('sample flow passes lint', () => {
  const r = lint(sampleContactFlow());
  assert.equal(r.ok, true, JSON.stringify(r.issues));
});

test('체험 플로우는 검사에 통과하고 내장 가상 명함만 등록 단계에 전달한다', () => {
  const doc = demoContactFlow('f_demo_test');
  const result = lint(doc);
  assert.equal(result.ok, true, JSON.stringify(result.issues));
  const card = doc.nodes.find(({ id }) => id === 'read_card')!;
  assert.equal(card.agent, 'manual');
  const contact = { name: '이바다', company: '바다문구(가상)', phone: '000-0000-0000', email: 'bada@example.invalid' };
  assert.deepEqual(validate(card.output_schema, { contact }), []);
  assert.ok(validate(card.output_schema, { contact: { ...contact, email: 'other@example.invalid' } }).length);
  assert.ok(validate(card.output_schema, { contact: { name: '이바다' } }).length);
});

test('normalize and clear the model, effort, and skill names for a node', () => {
  const doc = sampleContactFlow();
  const id = 'check_contact';
  const updated = applyOps(doc, [{ op: 'node.update', id, set: { model: ' terra ', effort: ' ', skills: [' abc ', 'abc', ' '] } }]);
  const { model, effort, skills } = updated.nodes.find((node) => node.id === id)!;
  assert.deepEqual({ model, effort, skills }, { model: 'terra', effort: '', skills: ['abc', ''] });
  assert.deepEqual(lint(updated).issues.filter((issue) => issue.node === id).map((issue) => issue.code), ['empty_effort', 'empty_skill']);
  const cleared = applyOps(updated, [{ op: 'node.update', id, set: { model: null, effort: null, skills: null } }]);
  assert.deepEqual(cleared, doc);
});

test('applyOps is atomic and cascades node delete', () => {
  const d = sampleContactFlow();
  assert.throws(() => applyOps(d, [{ op: 'node.update', id: 'start', set: { title: 'x' } }, { op: 'edge.delete', id: 'nope' }]), OpError);
  assert.equal(d.nodes[0].title, '시작');
  const d2 = applyOps(d, [{ op: 'node.delete', id: 'approve' }]);
  assert.equal(d2.edges.some((e) => e.source === 'approve' || e.target === 'approve'), false);
  assert.equal(d2.nodes.find((n) => n.id === 'register')!.parent, 'read_card');
});

test('lint catches draft, missing join, unbounded cycle, bad when', () => {
  const d = applyOps(sampleContactFlow(), [
    { op: 'node.add', node: { id: 'x', kind: 'draft', title: '미정' } },
    { op: 'edge.add', edge: { id: 'ex1', source: 'read_card', target: 'x' } },
    { op: 'edge.add', edge: { id: 'ex2', source: 'x', target: 'read_card' } },
    { op: 'edge.update', id: 'e5', set: { when: 'oops' } },
  ]);
  const codes = lint(d).issues.map((i) => i.code);
  for (const c of ['draft_node', 'missing_join', 'unbounded_cycle', 'when_not_allowed']) assert.ok(codes.includes(c), c + ' in ' + codes);
});

test('schema validate and strict', () => {
  const s = { type: 'object', required: ['a'], properties: { a: { type: 'integer' }, b: { type: ['string', 'null'] } } };
  assert.deepEqual(validate(s, { a: 1, b: null }), []);
  assert.equal(validate(s, { a: 1.5 }).length, 1);
  assert.equal(validate(s, {}).length, 1);
  assert.deepEqual((toStrictSchema(s) as any).required, ['a', 'b']);
});

test('rule and template', () => {
  const ctx = { inputs: { p: 'Kim' }, steps: { c: { output: { found: false, n: { k: 2 } } } }, visit: 2 };
  assert.equal(evalRule('steps.c.output.found', ctx), 'false');
  assert.equal(evalRule('steps.c.output.n.k == 2', ctx), 'true');
  assert.equal(checkRule('process.env == 1'), 'rule path must start with inputs. or steps.');
  assert.equal(renderTemplate('{{inputs.p}}-{{visit}}-{{steps.c.output.n}}', ctx), 'Kim-2-{"k":2}');
  assert.throws(() => renderTemplate('{{steps.zz.output}}', ctx));
});
test('테마 30개의 분류와 노드 색을 검사한다', () => {
  assert.equal(THEMES.length, 30);
  assert.equal(new Set(THEMES.map(({ id }) => id)).size, 30);
  for (const group of ['light', 'dark', 'library']) {
    assert.equal(THEMES.filter((theme) => theme.group === group).length, 10);
  }
  const kinds: Record<keyof ThemeRoles, NodeKind> = {
    primary: 'agent', secondary: 'task', positive: 'start', warning: 'decision',
    danger: 'approval', dark: 'end', neutral: 'note',
  };
  const failures: string[] = [];
  for (const theme of THEMES) {
    assert.equal(Object.keys(theme.roles).length, 7);
    for (const role of Object.keys(kinds) as (keyof ThemeRoles)[]) {
      for (const style of [undefined, { fill: theme.roles[role] }]) {
        const { text, fill } = resolveNodeStyle({ kind: kinds[role], style }, theme);
        const ratio = contrast(text, fill);
        if (ratio < 4.5) failures.push(`${theme.id}.${role} ${fill}: ${ratio.toFixed(2)}`);
      }
      const [hue, saturation] = hsl(theme.roles[role]);
      if (saturation > 0.25 && hue >= 250 && hue <= 320) {
        failures.push(`${theme.id}.${role} ${theme.roles[role]}: purple`);
      }
    }
  }
  assert.deepEqual(failures, []);
});

const explanation: EdgeType = { id: 'comment', name: '설명', description: '', style: {}, exec: false };

function groupedDecision(): FlowDoc {
  return {
    flow: { ...sampleContactFlow().flow, edge_types: [explanation] },
    nodes: ([
      { id: 'start', kind: 'start' },
      { id: 'end', kind: 'end' },
      { id: 'other', kind: 'end' },
      {
        id: 'box', kind: 'group', inputs: [{ id: 'enter', label: '입구', required: true }],
        outputs: [{ id: 'yes', label: '예' }, { id: 'no', label: '아니오' }],
      },
      {
        id: 'decide', kind: 'decision', group: 'box', rule: 'inputs.pass', outcomes: ['true', 'false'],
        outputs: [{ id: 'pass', label: '통과', when: 'true' }, { id: 'stop', label: '중지', when: 'unused' }],
      },
    ] satisfies Parameters<typeof normalizeNode>[0][]).map(normalizeNode),
    edges: [
      { id: 's', source: 'start', target: 'box' },
      { id: 'entry', source: 'box', target: 'decide' },
      { id: 'yes', source: 'decide', target: 'box' },
      { id: 'no', source: 'decide', source_port: 'stop', target: 'box', target_port: 'no', when: 'false' },
      { id: 'e', source: 'box', target: 'end' },
      { id: 'o', source: 'box', source_port: 'no', target: 'other' },
      { id: 'explain', source: 'start', target: 'end', type: 'comment' },
    ].map(normalizeEdge),
  };
}

test('실행 문서가 그룹 포트별로 연결하고 조건을 상속한다', () => {
  const original = groupedDecision();
  const saved = structuredClone(original);
  const doc = executableDoc(original);
  assert.deepEqual(original, saved);
  assert.deepEqual(doc.nodes.map(({ id }) => id), ['start', 'end', 'other', 'decide']);
  assert.deepEqual(doc.edges.map(({ id, source, source_port, target, target_port, when }) =>
    [id, source, source_port, target, target_port, when]).sort(), [
    ['s~entry', 'start', 'out', 'decide', 'in', undefined],
    ['yes~e', 'decide', 'pass', 'end', 'in', 'true'],
    ['no~o', 'decide', 'stop', 'other', 'in', 'false'],
  ].sort());
});

test('중첩 그룹을 안쪽부터 연결하고 여러 유입선에 그룹 합류 방식을 적용한다', () => {
  const doc = applyOps(groupedDecision(), [
    { op: 'node.add', node: { id: 'outer', kind: 'group', join: 'all' } },
    { op: 'node.update', id: 'box', set: { group: 'outer' } },
    { op: 'edge.update', id: 's', set: { target: 'outer' } },
    { op: 'edge.add', edge: { id: 's2', source: 'start', target: 'outer' } },
    { op: 'edge.add', edge: { id: 'nested-in', source: 'outer', target: 'box' } },
    { op: 'edge.update', id: 'e', set: { target: 'outer' } },
    { op: 'edge.update', id: 'o', set: { target: 'outer' } },
    { op: 'edge.add', edge: { id: 'nested-out', source: 'outer', target: 'end' } },
    { op: 'node.delete', id: 'other' },
  ]);
  const flat = executableDoc(doc);
  assert.deepEqual(flat.edges.map((e) => e.id).sort(), [
    'no~o~nested-out', 's2~nested-in~entry', 's~nested-in~entry', 'yes~e~nested-out',
  ]);
  assert.equal(flat.nodes.find((n) => n.id === 'decide')?.join, 'all');
  assert.deepEqual(lint(doc), { ok: true, issues: [] });
});

test('lint가 그룹 구조와 원래 선 ID를 검사한다', () => {
  const doc = groupedDecision();
  assert.deepEqual(lint(doc), { ok: true, issues: [] });
  const invalid = applyOps(doc, [
    { op: 'edge.add', edge: { id: 'bypass', source: 'start', target: 'decide' } },
    { op: 'edge.update', id: 'o', set: { source_port: 'missing' } },
    { op: 'edge.update', id: 'yes', set: { when: 'unknown' } },
  ]);
  const issues = lint(invalid).issues;
  assert.ok(!issues.some((i) => i.code === 'group_boundary' && i.edge === 'bypass'));
  assert.ok(issues.some((i) => i.code === 'unknown_port' && i.edge === 'o'));
  assert.ok(issues.some((i) => i.code === 'group_port_open' && i.node === 'box'));
  assert.ok(issues.some((i) => i.code === 'when_unknown' && i.edge === 'yes'));

  const cyclic = structuredClone(doc);
  cyclic.nodes.find((n) => n.id === 'box')!.group = 'box';
  assert.ok(lint(cyclic).issues.some((i) => i.code === 'group_cycle' && i.node === 'box'));
});

test('note에 닿는 선만으로는 끝에 도달할 수 없다', () => {
  const doc: FlowDoc = {
    flow: { ...sampleContactFlow().flow, edge_types: [explanation] },
    nodes: [
      normalizeNode({ id: 'start', kind: 'start' }),
      normalizeNode({ id: 'note', kind: 'note' }),
      normalizeNode({ id: 'end', kind: 'end' }),
    ],
    edges: [
      normalizeEdge({ id: 's', source: 'start', target: 'note' }),
      normalizeEdge({ id: 'e', source: 'note', target: 'end', type: 'comment' }),
      normalizeEdge({ id: 'also-e', source: 'note', target: 'end' }),
      normalizeEdge({ id: 'direct', source: 'start', target: 'end', type: 'comment' }),
    ],
  };
  const result = lint(doc);
  assert.equal(result.ok, false);
  assert.deepEqual(result.issues.map(({ code, node }) => [code, node]).sort(), [
    ['dead_end', 'start'], ['no_outgoing', 'start'], ['note_edges', 'note'], ['unreachable', 'end'],
  ]);
  assert.deepEqual(executableDoc(doc).edges, []);
});

test('설명 선은 합류나 에이전트의 유입선 검사에 포함하지 않는다', () => {
  const doc = applyOps(groupedDecision(), [
    { op: 'node.add', node: { id: 'work', kind: 'agent', agent: 'manual' } },
    { op: 'node.add', node: { id: 'note', kind: 'note' } },
    { op: 'edge.update', id: 'e', set: { target: 'work' } },
    { op: 'edge.add', edge: { id: 'finish', source: 'work', target: 'end' } },
    { op: 'edge.add', edge: { id: 'explanation', source: 'note', target: 'work' } },
  ]);
  assert.equal(lint(doc).ok, true);
  const disconnected = applyOps(doc, [{ op: 'edge.update', id: 'e', set: { type: 'comment' } }]);
  assert.ok(lint(disconnected).issues.some(({ code, node }) => code === 'no_incoming' && node === 'work'));
});

test('exec=false 선은 그룹 포트의 실행 연결을 채울 수 없다', () => {
  const doc = applyOps(groupedDecision(), [
    { op: 'edge.update', id: 'yes', set: { type: 'comment' } },
  ]);
  const issues = lint(doc).issues;
  assert.ok(issues.some(({ code, node }) => code === 'group_port_open' && node === 'box'));
});

test('설명용 선은 그룹 경계를 넘거나 실행 포트 없이 연결할 수 있다', () => {
  const doc = applyOps(groupedDecision(), [
    { op: 'node.add', node: { id: 'note', kind: 'note' } },
    { op: 'node.update', id: 'box', set: { outputs: [
      { id: 'yes', label: '예' }, { id: 'no', label: '아니오' }, { id: 'unused', label: '설명' },
    ] } },
    { op: 'edge.add', edge: { id: 'note-cross', source: 'note', target: 'decide', target_port: 'unknown' } },
    { op: 'edge.add', edge: { id: 'type-cross', source: 'start', target: 'decide', type: 'comment' } },
    { op: 'edge.add', edge: { id: 'type-open', source: 'box', source_port: 'unused', target: 'end', type: 'comment' } },
  ]);
  assert.deepEqual(lint(doc).issues.map(({ code }) => code), ['note_edges']);
});

test('저장된 승인 선의 빈 when은 출력 포트의 조건을 상속한다', () => {
  const doc = applyOps(sampleContactFlow(), [
    { op: 'node.update', id: 'approve', set: {
      outputs: [{ id: 'yes', label: '승인', when: 'approved' }, { id: 'no', label: '거절', when: 'rejected' }],
    } },
  ]);
  for (const edge of doc.edges) {
    if (edge.source !== 'approve') continue;
    edge.source_port = edge.when === 'approved' ? 'yes' : 'no';
    edge.when = '';
  }
  const result = lint(doc);
  assert.equal(result.ok, true, JSON.stringify(result.issues));
  assert.deepEqual(executableDoc(doc).edges.filter((edge) => edge.source === 'approve').map((edge) => edge.when).sort(),
    ['approved', 'rejected']);
});

test('edge.add와 edge.update는 선택 문자열이 비어 있으면 키를 저장하지 않는다', () => {
  const original = groupedDecision();
  const empty = { source_port: '', target_port: '', when: '', type: '', description: '' };
  const doc = applyOps(original, [
    { op: 'edge.add', edge: { id: 'empty', source: 'start', target: 'end', ...empty } },
    { op: 'edge.update', id: 'yes', set: {
      source_port: 'pass', target_port: 'yes', when: 'true', type: 'comment', description: '조건',
    } },
    { op: 'edge.update', id: 'yes', set: empty },
  ]);
  for (const id of ['empty', 'yes']) {
    const edge = doc.edges.find((edge) => edge.id === id)!;
    assert.deepEqual(Object.keys(edge).filter((key) => Object.hasOwn(empty, key)), []);
    assert.equal(edge.label, '');
  }
});

test('노드와 선의 수정에서 null은 선택 필드만 지운다', () => {
  const original = applyOps(groupedDecision(), [
    { op: 'node.update', id: 'decide', set: {
      parent: 'box', style: { shape: 'diamond' }, collapsed: false, w: 400, h: 100, join: 'any', agent: 'manual',
    } },
    { op: 'edge.update', id: 'yes', set: {
      source_port: 'pass', target_port: 'yes', when: 'true', style: { width: 2 }, type: 'comment', description: '조건',
    } },
  ]);
  const clearNode = {
    group: null, outputs: null, style: null, collapsed: null, w: null, h: null, join: null, agent: null, parent: null,
  };
  const clearEdge = { source_port: null, target_port: null, when: null, style: null, type: null, description: null };
  const doc = applyOps(original, [
    { op: 'node.update', id: 'decide', set: clearNode },
    { op: 'edge.update', id: 'yes', set: clearEdge },
  ]);
  const node = doc.nodes.find((node) => node.id === 'decide')!;
  const edge = doc.edges.find((edge) => edge.id === 'yes')!;
  assert.deepEqual(Object.keys(node).filter((key) => Object.hasOwn(clearNode, key)), ['parent']);
  assert.equal(node.parent, null);
  assert.deepEqual(Object.keys(edge).filter((key) => Object.hasOwn(clearEdge, key)), []);
});

test('조건 노드가 아닌 곳의 출력 포트 when은 경고하고 실행에서 무시한다', () => {
  const doc = applyOps(groupedDecision(), [
    { op: 'node.update', id: 'start', set: { outputs: [{ id: 'go', label: '시작', when: 'unused' }] } },
  ]);
  const result = lint(doc);
  assert.equal(result.ok, true, JSON.stringify(result.issues));
  assert.ok(result.issues.some((i) => i.code === 'port_when_ignored' && i.level === 'warning' && i.node === 'start'));
  assert.equal(executableDoc(doc).edges.find((e) => e.id === 's~entry')?.when, undefined);
});

test('플로우 설정은 정의된 키만 바꾸고 null로 지운다', () => {
  const original = sampleContactFlow();
  const config = { theme: 'paper', canvas: { grid: 'dots' as const }, styles: [], edge_types: [explanation] };
  const changed = applyOps(original, [{ op: 'flow.update', set: config }]);
  assert.deepEqual(changed.flow, { ...original.flow, ...config });
  const cleared = applyOps(changed, [{ op: 'flow.update', set: {
    theme: null, canvas: null, styles: undefined, edge_types: null,
  } }]);
  assert.deepEqual(cleared.flow, { ...original.flow, styles: [] });
});

test('그룹 추가·수정은 대상 그룹과 순환을 확인한다', () => {
  const doc = applyOps(groupedDecision(), [{ op: 'node.add', node: { id: 'child', kind: 'group', group: 'box' } }]);
  for (const group of ['child', 'box', 'missing', 'decide']) {
    assert.throws(() => applyOps(doc, [{ op: 'node.update', id: 'box', set: { group } }]), OpError);
  }
  assert.throws(() => applyOps(doc, [{ op: 'node.add', node: { id: 'new', group: 'new' } }]), OpError);
  assert.throws(() => applyOps(doc, [
    { op: 'node.add', node: { id: 'new', group: 'later' } },
    { op: 'node.add', node: { id: 'later', kind: 'group' } },
  ]), OpError);
});

test('그룹 삭제와 종류 변경은 내부 노드를 화면 위치 그대로 상위 그룹으로 올린다', () => {
  const doc = applyOps(groupedDecision(), [
    { op: 'node.add', node: { id: 'outer', kind: 'group', x: 50, y: 100 } },
    { op: 'node.update', id: 'box', set: { group: 'outer', x: 120, y: -40 } },
    { op: 'node.update', id: 'decide', set: { x: -10, y: 25 } },
  ]);
  for (const op of [
    { op: 'node.delete', id: 'box' },
    { op: 'node.update', id: 'box', set: { kind: 'note' } },
  ] as const) {
    const changed = applyOps(doc, [op]);
    const child = changed.nodes.find((n) => n.id === 'decide')!;
    assert.deepEqual([child.group, child.x, child.y], ['outer', 110, -15]);
    const original = doc.nodes.find((n) => n.id === 'decide')!;
    assert.deepEqual([original.group, original.x, original.y], ['box', -10, 25]);
  }
});

test('개념 모드는 실행 제약을 생략하고 끊어진 선과 노드·그룹 참조를 검사한다', () => {
  const doc = applyOps(sampleContactFlow(), [
    { op: 'flow.update', set: { mode: 'concept' } },
    { op: 'node.add', node: { id: 'draft', title: '주제', inputs: [{ id: 'in', label: '입력', required: true }], outputs: [{ id: 'out', label: '출력', when: 'yes' }] } },
    { op: 'node.add', node: { id: 'agent', kind: 'agent' } },
    { op: 'node.add', node: { id: 'decision', kind: 'decision' } },
    { op: 'node.add', node: { id: 'approval', kind: 'approval' } },
    { op: 'edge.add', edge: { id: 'loop', source: 'draft', target: 'draft' } },
  ]);
  doc.nodes = doc.nodes.filter((n) => ['draft', 'agent', 'decision', 'approval'].includes(n.id));
  doc.edges = doc.edges.filter((e) => e.id === 'loop');
  assert.deepEqual(lint(doc), { ok: true, issues: [] });

  doc.nodes[0].group = 'missing_group';
  doc.nodes[0].parent = 'missing_parent';
  doc.edges.push({ id: 'broken', source: 'draft', target: 'missing', label: '' });
  assert.deepEqual(lint(doc).issues.map(({ code }) => code).sort(), ['bad_group', 'bad_parent', 'dangling_edge']);
});

test('lint warns about every node still limited to one visit on a repeated route', () => {
  const doc = applyOps(sampleContactFlow(), [
    { op: 'node.add', node: { id: 'a', kind: 'gate', max_visits: 3 } },
    { op: 'node.add', node: { id: 'b', kind: 'gate', max_visits: 1 } },
    { op: 'node.add', node: { id: 'c', kind: 'gate' } },
    { op: 'edge.add', edge: { id: 'ab', source: 'a', target: 'b' } },
    { op: 'edge.add', edge: { id: 'bc', source: 'b', target: 'c' } },
    { op: 'edge.add', edge: { id: 'ca', source: 'c', target: 'a' } },
  ]);
  assert.deepEqual(lint(doc).issues.filter(i => i.level === 'warning' && i.code === 'cycle_max_visits').map(i => i.node).sort(), ['b', 'c']);
});

test('room is nullable layout metadata and never affects execution or evidence', () => {
  const doc = sampleContactFlow(), room = [{ id: 'read_card', x: 12, y: -40 }];
  const arranged = applyOps(doc, [{ op: 'node.update', id: 'start', set: { room } }]);
  assert.deepEqual(arranged.nodes.find(node => node.id === 'start')?.room, room);
  assert.deepEqual(executableDoc(arranged), executableDoc(doc));
  assert.deepEqual(lint(arranged), lint(doc));
  const comparison = (value: FlowDoc) => {
    const basis = evidence(value, { type: 'node', id: 'start' });
    return { ...basis, items: basis.items.map(content) };
  };
  assert.deepEqual(comparison(arranged), comparison(doc));
  assert.deepEqual(applyOps(arranged, [{ op: 'node.update', id: 'start', set: { room: null } }]), doc);
  assert.throws(() => applyOps(doc, [{ op: 'node.update', id: 'start', set: { room: [{ id: '', x: Infinity, y: 0 }] } }]), OpError);
});

test('direct execution paths are identical through folders and nested folders', () => {
  const doc = sampleContactFlow();
  const grouped = applyOps(doc, [
    { op: 'node.add', node: { id: 'folder', kind: 'group' } },
    { op: 'node.add', node: { id: 'empty', kind: 'group' } },
    { op: 'node.update', id: 'start', set: { group: 'folder' } },
    { op: 'node.update', id: 'has_contact', set: { group: 'folder' } },
  ]);
  const nested = applyOps(grouped, [
    { op: 'node.add', node: { id: 'nested', kind: 'group', group: 'folder' } },
    { op: 'node.update', id: 'has_contact', set: { group: 'nested' } },
  ]);
  for (const variant of [grouped, nested]) {
    assert.deepEqual(executableDoc(variant).edges, executableDoc(doc).edges);
    assert.deepEqual(lint(variant), lint(doc));
  }
});
