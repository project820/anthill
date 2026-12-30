import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appLocales, applyOps, executableDoc, lint, normalizeEdge, normalizeNode, runView, templateDoc, templates, type FlowDoc } from '@aflow/core';
import { prepareHistoryEdit } from './editHistory.ts';
import { resultPortOps } from './field-values.ts';
import { changePort } from './portCommands.ts';
import { setWork } from './work.ts';

const intake = templates.find(template => template.id === 'intake')!;
const nodeAt = (doc: FlowDoc, id: string) => doc.nodes.find(node => node.id === id)!;
const paths = (doc: FlowDoc, id: string) => executableDoc(runView(doc)).edges
  .filter(edge => edge.source === id && edge.id.startsWith('e_intake_'))
  .map(({ id, source_port, target, target_port, when }) => ({ id, source_port, target, target_port, when }));

for (const locale of appLocales) {
  for (const [kind, id] of [['approval', 'n_intake_approve'], ['decision', 'n_intake_fit']] as const) {
    test(kind + ' preserves the reordered ports and executable paths after restoring · ' + locale, () => {
      const original = templateDoc(intake, {}, locale);
      const move = changePort(original, id, 'outputs', { kind: 'move', id: 'out_2', by: -1 });
      assert.ok(move.ops);
      const reordered = applyOps(original, move.ops);
      const outputs = nodeAt(reordered, id).outputs!;
      assert.deepEqual(outputs.map(port => port.id), ['out_2', 'out_1']);
      const expected = paths(original, id);
      assert.equal(expected.length, 2);
      assert.ok(expected.every(edge => edge.when));
      assert.deepEqual(paths(reordered, id), expected);

      const draft = applyOps(reordered, setWork(reordered, id, 'draft', locale));
      const saved: FlowDoc = JSON.parse(JSON.stringify(draft));
      const restored = applyOps(saved, setWork(saved, id, kind, locale));
      assert.deepEqual(paths(restored, id), expected);
      assert.equal(nodeAt(executableDoc(runView(restored)), id).savedOutputConditions, undefined);
      const ownEdges = new Set(expected.map(edge => edge.id));
      assert.deepEqual(lint(runView(restored)).issues.filter(issue => issue.edge && ownEdges.has(issue.edge)), []);
      assert.deepEqual(nodeAt(restored, id).outputs, outputs);
      assert.deepEqual(restored.edges, reordered.edges);
    });
  }
}

test('a persisted legacy draft restores Korean approval and refusal labels in every locale', () => {
  const id = 'n_intake_approve';
  const original = templateDoc(intake);
  const node = nodeAt(original, id);
  // 1.5.0 removed the conditions when converting to draft, but kept the two port IDs and captions.
  const legacy: FlowDoc = JSON.parse(JSON.stringify({ ...original, nodes: original.nodes.map(n => n === node ? {
    ...n, kind: 'draft', outputs: [...n.outputs!].reverse().map(({ when, ...port }) => port),
  } : n) }));
  for (const locale of appLocales) {
    const restored = applyOps(legacy, setWork(legacy, id, 'approval', locale));
    assert.deepEqual(paths(restored, id), paths(original, id), locale);
    assert.deepEqual(nodeAt(restored, id).outputs?.map(port => port.id), ['out_2', 'out_1']);
    assert.deepEqual(restored.edges, legacy.edges);
  }
});

test('an approval leaves ambiguous connected legacy ports unassigned and lint blocks the run', () => {
  const id = 'n_intake_approve';
  const original = templateDoc(intake);
  const node = nodeAt(original, id);
  const legacy: FlowDoc = { ...original, nodes: original.nodes.map(n => n === node ? {
    ...n, kind: 'draft', outputs: [{ id: 'out_2', label: '외부 알림' }, { id: 'out_1', label: '저장' }],
  } : n) };
  for (const locale of appLocales) {
    const restored = applyOps(legacy, setWork(legacy, id, 'approval', locale));
    assert.deepEqual(paths(restored, id).map(({ when }) => when), [undefined, undefined]);
    const check = lint(runView(restored));
    assert.equal(check.ok, false);
    assert.ok(check.issues.some(issue => issue.code === 'approval_when' && issue.edge === 'e_intake_7'));
    assert.deepEqual(restored.edges, legacy.edges);
  }
});

test('a connected legacy caption that conflicts with the old approval order requires review', () => {
  const id = 'n_intake_approve';
  const original = templateDoc(intake);
  const legacy = applyOps(original, [
    { op: 'edge.delete', id: 'e_intake_7' },
    { op: 'node.update', id, set: { kind: 'draft', outputs: [
      { id: 'out_1', label: '보관' }, { id: 'out_2', label: '승인' },
    ] } },
  ]);
  const restored = applyOps(legacy, setWork(legacy, id, 'approval', 'ja'));
  assert.equal(paths(restored, id)[0].when, undefined);
  assert.ok(lint(runView(restored)).issues.some(issue => issue.code === 'approval_when' && issue.edge === 'e_intake_8'));
});

test('an explicit edge condition takes precedence over the legacy port caption', () => {
  const id = 'n_intake_approve';
  const original = templateDoc(intake);
  const node = nodeAt(original, id);
  const legacy = applyOps(original, [
    { op: 'node.update', id, set: { kind: 'draft', outputs: node.outputs!.map(({ id, label }) => ({ id, label })) } },
    { op: 'edge.update', id: 'e_intake_7', set: { when: 'rejected' } },
    { op: 'edge.update', id: 'e_intake_8', set: { when: 'approved' } },
  ]);
  const restored = applyOps(legacy, setWork(legacy, id, 'approval', 'fr'));
  assert.deepEqual(paths(restored, id).map(({ when }) => when), ['rejected', 'approved']);
  assert.deepEqual(restored.edges, legacy.edges);
});

test('legacy approvals preserve port defaults and individual line overrides on the same output', () => {
  const id = 'n_intake_approve';
  const original = templateDoc(intake);
  const mixed = applyOps(original, [
    { op: 'edge.add', edge: { id: 'e_intake_log', source: id, source_port: 'out_2', target: 'n_intake_welcome', when: 'approved' } },
    { op: 'edge.add', edge: { id: 'e_intake_rework', source: id, source_port: 'out_1', target: 'n_intake_sorry', when: 'rejected' } },
  ]);
  const node = nodeAt(mixed, id);
  const legacy: FlowDoc = JSON.parse(JSON.stringify({ ...mixed, nodes: mixed.nodes.map(n => n === node ? {
    ...n, kind: 'draft', outputs: [...n.outputs!].reverse().map(({ when, ...port }) => port),
  } : n) }));
  const expected = paths(mixed, id);
  assert.deepEqual(expected.map(edge => [edge.id, edge.when]), [
    ['e_intake_7', 'approved'], ['e_intake_8', 'rejected'], ['e_intake_log', 'approved'], ['e_intake_rework', 'rejected'],
  ]);
  for (const locale of appLocales) {
    const restored = applyOps(legacy, setWork(legacy, id, 'approval', locale));
    assert.deepEqual(paths(restored, id), expected, locale);
    assert.deepEqual(restored.edges, legacy.edges);
    const ownEdges = new Set(expected.map(edge => edge.id));
    assert.deepEqual(lint(runView(restored)).issues.filter(issue => issue.edge && ownEdges.has(issue.edge)), []);
  }
});

test('a line override on an unknown socket never assigns the other lines on that socket', () => {
  const id = 'n_intake_approve';
  const original = templateDoc(intake);
  const legacy = applyOps(original, [
    { op: 'node.update', id, set: { kind: 'draft', outputs: [{ id: 'out_1', label: '처리' }, { id: 'out_2', label: '유지' }] } },
    { op: 'edge.add', edge: { id: 'e_intake_override', source: id, source_port: 'out_1', target: 'n_intake_sorry', when: 'approved' } },
  ]);
  const restored = applyOps(legacy, setWork(legacy, id, 'approval'));
  assert.deepEqual(paths(restored, id).map(edge => [edge.id, edge.when]), [
    ['e_intake_7', undefined], ['e_intake_8', undefined], ['e_intake_override', 'approved'],
  ]);
  assert.ok(lint(runView(restored)).issues.some(issue => issue.code === 'approval_when' && issue.edge === 'e_intake_7'));
});

test('approval restores by ID after a caption change, a locale change, and a new port', () => {
  const id = 'n_intake_approve';
  const original = templateDoc(intake, {}, 'ja');
  const expected = paths(original, id);
  const draft = applyOps(original, setWork(original, id, 'draft', 'ja'));
  const outputs = nodeAt(draft, id).outputs!;
  const edited = applyOps(draft, [{ op: 'node.update', id, set: {
    outputs: [{ id: 'new', label: '承認' }, outputs[1], { ...outputs[0], label: '明示した名前' }],
  } }]);
  const restored = applyOps(edited, setWork(edited, id, 'approval', 'fr'));
  assert.deepEqual(nodeAt(restored, id).outputs?.map(({ id, label, when }) => [id, label, when]), [
    ['new', '承認', undefined], ['out_2', outputs[1].label, 'rejected'], ['out_1', '明示した名前', 'approved'],
  ]);
  assert.deepEqual(paths(restored, id), expected);
});

test('an approval with explicit edge conditions keeps the original sockets and conditions', () => {
  const id = 'n_intake_approve';
  const original = templateDoc(intake);
  const explicit = applyOps(original, [
    { op: 'node.update', id, set: { outputs: nodeAt(original, id).outputs!.map(({ when, ...port }) => port) } },
    { op: 'edge.update', id: 'e_intake_7', set: { when: 'approved' } },
    { op: 'edge.update', id: 'e_intake_8', set: { when: 'rejected' } },
  ]);
  const draft = applyOps(explicit, setWork(explicit, id, 'draft'));
  const restored = applyOps(draft, setWork(draft, id, 'approval'));
  assert.deepEqual(nodeAt(restored, id).outputs, nodeAt(explicit, id).outputs);
  assert.deepEqual(paths(restored, id), paths(explicit, id));
});

test('editing a list of outcomes keeps explicit socket attachments and edge conditions', () => {
  const id = 'n_intake_fit';
  const original = templateDoc(intake, {}, 'fr');
  const explicit = applyOps(original, [{ op: 'edge.update', id: 'e_intake_3', set: { when: '안 맞음' } }]);
  const outcomes = [...nodeAt(explicit, id).outcomes!, '검토 필요'];
  const next = applyOps(explicit, resultPortOps(explicit, nodeAt(explicit, id), outcomes));
  assert.deepEqual(next.edges, explicit.edges);
  assert.deepEqual(paths(next, id), paths(explicit, id));
});

test('condition snapshots are validated and cloned by core normalization', () => {
  const condition = { id: 'output', when: 'approved' };
  const node = normalizeNode({
    id: 'draft', outputs: [{ id: 'output', label: '任意' }],
    savedOutputConditions: { approval: [condition] },
  });
  condition.when = 'rejected';
  assert.deepEqual(node.savedOutputConditions?.approval, [{ id: 'output', when: 'approved' }]);
  assert.throws(() => normalizeNode({
    id: 'bad', savedOutputConditions: { approval: [{ id: 'a', when: 'approved' }, { id: 'a', when: 'rejected' }] },
  }), /고유한 포트 ID/);
  const doc: FlowDoc = { ...templateDoc(intake), nodes: [node], edges: [] };
  assert.equal(applyOps(doc, [{
    op: 'node.update', id: node.id, set: { savedOutputConditions: null },
  }]).nodes[0].savedOutputConditions, undefined);
});

test('a removed approval port is not replaced by assigning its condition to a different socket', () => {
  const id = 'n_intake_approve';
  const original = templateDoc(intake, {}, 'es');
  const draft = applyOps(original, setWork(original, id, 'draft', 'es'));
  const rejected = nodeAt(draft, id).outputs!.find(port => port.id === 'out_2')!;
  const edited = applyOps(draft, [
    { op: 'edge.delete', id: 'e_intake_7' },
    { op: 'node.update', id, set: { outputs: [{ id: 'other', label: 'Aprobar' }, rejected] } },
  ]);
  const restored = applyOps(edited, setWork(edited, id, 'approval', 'es'));
  assert.deepEqual(nodeAt(restored, id).outputs?.map(port => [port.id, port.when]), [
    ['other', undefined], ['out_2', 'rejected'],
  ]);
  assert.equal(paths(restored, id).find(edge => edge.when === 'approved'), undefined);
  assert.ok(lint(runView(restored)).issues.some(issue => issue.code === 'approval_no_approved' && issue.node === id));
});

test('undoing and redoing the conversion preserves both archived and executable conditions', () => {
  const id = 'n_intake_fit';
  const original = templateDoc(intake, {}, 'fr');
  const preparation = prepareHistoryEdit(original, setWork(original, id, 'draft', 'fr'));
  assert.ok(preparation.entry);
  const draft = applyOps(original, preparation.submitted);
  const undone = applyOps(draft, preparation.entry.undo);
  assert.deepEqual(undone, original);
  assert.deepEqual(applyOps(undone, preparation.entry.redo), draft);
  const restored = applyOps(draft, setWork(draft, id, 'decision', 'fr'));
  assert.deepEqual(paths(restored, id), paths(original, id));
});

test('moving a port materializes the previous implicit attachment before restoring approval', () => {
  const id = 'n_intake_approve';
  const existing = templateDoc(intake, {}, 'zh-Hant');
  const original = applyOps(existing, [{ op: 'edge.update', id: 'e_intake_7', set: { source_port: null } }]);
  const moved = changePort(original, id, 'outputs', { kind: 'move', id: 'out_2', by: -1 });
  assert.ok(moved.ops);
  const reordered = applyOps(original, moved.ops);
  assert.equal(reordered.edges.find(edge => edge.id === 'e_intake_7')?.source_port, 'out_1');
  const draft = applyOps(reordered, setWork(reordered, id, 'draft', 'zh-Hant'));
  const restored = applyOps(draft, setWork(draft, id, 'approval', 'zh-Hant'));
  assert.deepEqual(paths(restored, id), paths(original, id));
});

test('restoring an approval with only implicit output leaves it implicit', () => {
  const id = 'n_intake_approve';
  const existing = templateDoc(intake);
  const original = applyOps(existing, [
    { op: 'node.update', id, set: { outputs: null } },
    { op: 'edge.update', id: 'e_intake_7', set: { when: 'approved', source_port: null } },
    { op: 'edge.update', id: 'e_intake_8', set: { when: 'rejected', source_port: null } },
  ]);
  const draft = applyOps(original, setWork(original, id, 'draft'));
  const restored = applyOps(draft, setWork(draft, id, 'approval'));
  assert.equal(nodeAt(restored, id).outputs, undefined);
  assert.deepEqual(paths(restored, id), paths(original, id));
});

test('deleting and reusing the implicit output ID cannot restore its old approval condition', () => {
  const id = 'approval';
  const state: FlowDoc = {
    flow: templateDoc(intake).flow,
    nodes: [normalizeNode({ id }), normalizeNode({ id: 'new-target', kind: 'end' })],
    edges: [],
  };
  const editPort = (doc: FlowDoc, change: Parameters<typeof changePort>[3]) => {
    const edit = changePort(doc, id, 'outputs', change);
    assert.ok(edit.ops);
    return applyOps(doc, edit.ops);
  };
  const first = editPort(state, { kind: 'add' });
  const named = editPort(first, { kind: 'rename', id: 'out', label: 'Approve' });
  const approved = applyOps(named, setWork(named, id, 'approval', 'en'));
  assert.equal(nodeAt(approved, id).outputs?.find(port => port.id === 'out')?.when, 'approved');
  const draft = applyOps(approved, setWork(approved, id, 'draft', 'fr'));

  const removeFirst = changePort(draft, id, 'outputs', { kind: 'remove', id: 'out' });
  assert.ok(removeFirst.ops);
  const prepared = prepareHistoryEdit(draft, removeFirst.ops);
  assert.ok(prepared.entry);
  const removedFirst = prepared.after;
  assert.deepEqual(applyOps(removedFirst, prepared.entry.undo), draft);
  assert.deepEqual(applyOps(draft, prepared.entry.redo), removedFirst);

  const empty = editPort(removedFirst, { kind: 'remove', id: nodeAt(removedFirst, id).outputs![0].id });
  assert.deepEqual(nodeAt(empty, id).savedOutputConditions?.approval, []);
  const replaced = editPort(editPort(empty, { kind: 'add' }), { kind: 'rename', id: 'out', label: 'Refuser' });
  const connected = { ...replaced, edges: [normalizeEdge({ id: 'new-route', source: id, source_port: 'out', target: 'new-target' })] };
  const restored = applyOps(connected, setWork(connected, id, 'approval', 'fr'));
  const route = executableDoc(runView(restored)).edges.find(edge => edge.id === 'new-route');
  assert.equal(route?.when, undefined);
  assert.equal(route?.target, 'new-target');
  assert.ok(lint(runView(restored)).issues.some(issue => issue.code === 'approval_when' && issue.edge === 'new-route'));
});

test('a previously saved stale ID is discarded when a new socket is materialized', () => {
  const id = 'approval';
  const original: FlowDoc = {
    flow: templateDoc(intake).flow,
    nodes: [{ ...normalizeNode({ id }), savedOutputConditions: { approval: [{ id: 'out', when: 'approved' }] } }],
    edges: [],
  };
  const added = changePort(original, id, 'outputs', { kind: 'add' });
  assert.ok(added.ops);
  const edited = applyOps(original, added.ops);
  assert.equal(added.id, 'out');
  assert.deepEqual(nodeAt(edited, id).savedOutputConditions, { approval: [] });
  const restored = applyOps(edited, setWork(edited, id, 'approval'));
  assert.equal(nodeAt(restored, id).outputs?.[0]?.when, undefined);
});
