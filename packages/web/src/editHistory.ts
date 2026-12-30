import { ui } from './i18n.ts';
import { applyOps, type Flow, type FlowDoc, type FlowEdge, type FlowNode, type Op } from '@aflow/core';

export type HistoryEdit = (ops: Op[], baseRev?: number, onFailure?: () => void) => boolean;

/** Undoing a step makes a new entry with the same root, so a refused edit takes all of them along. */
type Entry = { undo: Op[]; redo: Op[]; root: { refused?: boolean }; /** Edits that arrive one after another but are one thing to the user. */ whole?: string };

const failed = '편집을 저장하지 못했습니다. 연결을 확인하고 다시 시도하세요.';
const changed = '다른 곳에서 바뀐 항목이라 이 편집은 되돌리지 못했습니다.';
const invalid = '이 편집을 적용할 수 없습니다. 대상이 바뀌었는지 확인하세요.';

const flowFields = ['title', 'layout', 'theme', 'canvas', 'styles', 'edge_types', 'arrange', 'mode', 'boardMaps'] as const;

function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((item, i) => equal(item, b[i]));
  if (Array.isArray(b)) return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  return [...keys].every(key => equal(left[key], right[key]));
}

function index<T extends { id: string }>(items: T[]) {
  return new Map(items.map(item => [item.id, item]));
}

function sameContent(a: FlowDoc, b: FlowDoc) {
  // Snapshots may refresh timestamps. Deletion followed by restoration appends rows.
  const sameItems = <T extends FlowNode | FlowEdge>(left: T[], right: T[], same: (a: T, b: T) => boolean) => {
    if (left.length !== right.length) return false;
    const byId = index(right);
    return left.every(item => {
      const other = byId.get(item.id);
      return other !== undefined && same(item, other);
    });
  };
  return flowFields.every(key => equal(a.flow[key], b.flow[key])) &&
    sameItems(a.nodes, b.nodes, (left, right) =>
      equal({ ...left, group: left.group ?? undefined }, { ...right, group: right.group ?? undefined })) &&
    sameItems(a.edges, b.edges, equal);
}

function patch<T extends FlowNode | FlowEdge | Flow>(
  from: T,
  to: T,
  fields: readonly string[] = [...new Set([...Object.keys(from), ...Object.keys(to)])],
) {
  const old = from as unknown as Record<string, unknown>;
  const desired = to as unknown as Record<string, unknown>;
  return Object.fromEntries(fields
    .filter(key => key !== 'id' && !equal(old[key], desired[key]))
    .filter(key => key !== 'group' || old[key] != null || desired[key] != null)
    .map(key => [key, desired[key] ?? null]));
}

function orderedNodes(nodes: FlowNode[]) {
  const byId = index(nodes);
  const seen = new Set<string>();
  const ordered: FlowNode[] = [];
  for (const node of nodes) {
    const chain: FlowNode[] = [];
    for (let current: FlowNode | undefined = node; current && !seen.has(current.id); ) {
      seen.add(current.id);
      chain.push(current);
      current = current.group ? byId.get(current.group) : undefined;
    }
    ordered.push(...chain.reverse());
  }
  return ordered;
}

function restoreOps(from: FlowDoc, to: FlowDoc): Op[] {
  const previousNodes = index(from.nodes);
  const previousEdges = index(from.edges);
  const nextNodes = index(to.nodes);
  const nextEdges = index(to.edges);
  const operations: Op[] = [];
  const kindChanges: Op[] = [];

  // Establish the requested containment before removing any groups. Otherwise
  // applyOps lifts members and adjusts their positions as an implicit side effect.
  for (const node of orderedNodes(to.nodes)) {
    const previous = previousNodes.get(node.id);
    if (!previous) {
      operations.push({ op: 'node.add', node });
      continue;
    }
    const set = patch(previous, node);
    if (previous.kind === 'group' && node.kind !== 'group') {
      delete set.kind;
      kindChanges.push({ op: 'node.update', id: node.id, set: { kind: node.kind } });
    }
    if (Object.keys(set).length) operations.push({ op: 'node.update', id: node.id, set });
  }
  operations.push(...kindChanges);

  // Keep every surviving line ID as its endpoints move off nodes being removed.
  for (const edge of to.edges) {
    const previous = previousEdges.get(edge.id);
    if (!previous) {
      operations.push({ op: 'edge.add', edge });
      continue;
    }
    const set = patch(previous, edge);
    if (Object.keys(set).length) operations.push({ op: 'edge.update', id: edge.id, set });
  }
  for (const edge of from.edges) {
    if (!nextEdges.has(edge.id)) operations.push({ op: 'edge.delete', id: edge.id });
  }
  for (const node of from.nodes) {
    if (!nextNodes.has(node.id)) operations.push({ op: 'node.delete', id: node.id });
  }
  const set = patch(from.flow, to.flow, flowFields);
  if (Object.keys(set).length) operations.push({ op: 'flow.update', set });
  return operations;
}

export function prepareHistoryEdit(doc: FlowDoc, ops: Op[], prefix: Op[] = []) {
  const submitted = structuredClone([...prefix, ...ops]);
  const baseline = prefix.length ? applyOps(doc, submitted.slice(0, prefix.length)) : doc;
  const after = applyOps(doc, submitted);
  const undo = restoreOps(after, baseline);
  if (!undo.length) return { submitted, after };

  const restored = applyOps(after, undo);
  const redo = restoreOps(restored, after);
  if (!sameContent(restored, baseline) || !sameContent(applyOps(restored, redo), after)) {
    throw new Error('The edit cannot be represented as reversible operations.');
  }
  return { submitted, after, entry: structuredClone({ undo, redo }) };
}

/** Leaves out whatever someone else changed since. other holds the values this step wrote. */
function stillMine(doc: FlowDoc, ops: Op[], other: Op[]): Op[] {
  const nodes = index(doc.nodes), edges = index(doc.edges);
  const written = new Map(other.flatMap(op => op.op === 'node.update' || op.op === 'edge.update' ? [[op.op + op.id, op.set] as const] : []));
  return ops.flatMap((op): Op[] => {
    if (op.op === 'node.add') return nodes.has(op.node.id) ? [] : [op];
    if (op.op === 'edge.add') return edges.has(op.edge.id) ? [] : [op];
    if (op.op === 'flow.update') return [op];
    const item = (op.op.startsWith('node') ? nodes : edges).get(op.id);
    if (op.op === 'node.delete' || op.op === 'edge.delete') return item ? [op] : [];
    if (!('set' in op)) return [op];
    // Records added earlier in this same step are not in the document yet.
    if (!item) return ops.some(o => o.op === 'node.add' && o.node.id === op.id || o.op === 'edge.add' && o.edge.id === op.id) ? [op] : [];
    const mine = written.get(op.op + op.id) as Record<string, unknown> | undefined;
    if (!mine) return [op];
    const now = item as unknown as Record<string, unknown>;
    const untouched = (key: string) => !(key in mine) || equal(now[key] ?? null, mine[key] ?? null);
    // A place only means something inside its group. If either one changed since, leave both.
    const place = ['group', 'x', 'y'], moved = 'group' in op.set && !place.every(untouched);
    const set = Object.fromEntries(Object.entries(op.set).filter(([key]) => untouched(key) && !(moved && place.includes(key))));
    return Object.keys(set).length ? [{ ...op, set } as Op] : [];
  });
}

/** Only moving nodes around is safe to repeat. Anything else a reading adds must land exactly once. */
const placesOnly = (ops: Op[]) => ops.every(op => op.op === 'node.update' && Object.keys(op.set).every(key => ['x', 'y', 'pinned', 'room'].includes(key)));

/**
 * Edits are sent as they are made; the document handed to observe already shows
 * the ones still being saved. A refused edit leaves the history again.
 */
export function createEditHistory(notify: () => void) {
  let current: FlowDoc | undefined;
  let send: HistoryEdit | undefined;
  let reason = '';
  let past: Entry[] = [];
  let future: Entry[] = [];

  const status = () => ({ canUndo: !!current && past.length > 0, canRedo: !!current && future.length > 0, reason: reason ? ui(reason) : '' });

  function observe(doc: FlowDoc | undefined, edit: HistoryEdit) {
    const before = status();
    if (current?.flow.id !== doc?.flow.id) {
      past = [];
      future = [];
      reason = '';
    }
    current = doc;
    send = edit;
    const after = status();
    if (before.canUndo !== after.canUndo || before.canRedo !== after.canRedo || before.reason !== after.reason) notify();
  }

  function transmit(doc: FlowDoc, ops: Op[], after: FlowDoc, exact: boolean, refused: () => void) {
    const board = doc.flow.id;
    let sent = false;
    try {
      sent = !!send?.(ops, exact ? doc.flow.rev : undefined, () => {
        if (current?.flow.id !== board) return;
        refused();
        reason = failed;
        notify();
      });
    } catch { /* A refused edit is reported below. */ }
    reason = sent ? '' : failed;
    // A second key can arrive before the screen has drawn this edit.
    if (sent) current = after;
    return sent;
  }

  function apply(ops: Op[], prefix: Op[] = [], whole?: string): boolean {
    if (!current || (!ops.length && !prefix.length)) return false;
    let prepared: ReturnType<typeof prepareHistoryEdit>;
    try {
      prepared = prepareHistoryEdit(current, ops, prefix);
    } catch {
      reason = invalid;
      notify();
      return false;
    }
    const last = past.at(-1), onto = whole && last?.whole === whole ? last : undefined, root: Entry['root'] = onto?.root ?? {};
    // Reading an older board writes many places at once. Two windows must not both do it.
    const sent = transmit(current, prepared.submitted, prepared.after, !placesOnly(prefix), () => {
      root.refused = true;
      past = past.filter(entry => !entry.root.refused);
      future = future.filter(entry => !entry.root.refused);
    });
    if (sent) {
      if (prepared.entry && onto) { onto.undo = [...prepared.entry.undo, ...onto.undo]; onto.redo = [...onto.redo, ...prepared.entry.redo]; }
      else if (prepared.entry) past.push({ ...prepared.entry, root, ...(whole && { whole }) });
      // What arrives by itself does not take away what the user just took back.
      if (!whole) future = [];
    }
    notify();
    return sent;
  }

  function step(mode: 'undo' | 'redo'): boolean {
    if (!current) return false;
    const doc = current, entry = (mode === 'undo' ? past : future).at(-1);
    if (!entry) return false;
    const take = (from: Entry[], item: Entry) => from.filter(other => other !== item);
    let ops: Op[], restore: Op[] = [], after = doc;
    try {
      ops = structuredClone(stillMine(doc, entry[mode], entry[mode === 'undo' ? 'redo' : 'undo']));
      if (ops.length) restore = restoreOps(after = applyOps(doc, ops), doc);
    } catch {
      ops = [];
    }
    if (!ops.length || !restore.length) {
      if (mode === 'undo') past = take(past, entry); else future = take(future, entry);
      reason = changed;
      notify();
      return false;
    }
    const inverse: Entry = structuredClone(mode === 'undo' ? { undo: ops, redo: restore, root: {} } : { undo: restore, redo: ops, root: {} });
    inverse.root = entry.root;
    const swap = (from: Entry, to: Entry, undoing: boolean) => {
      if (undoing) { past = take(past, from); if (!to.root.refused) future.push(to); }
      else { future = take(future, from); if (!to.root.refused) past.push(to); }
    };
    const sent = transmit(doc, ops, after, false, () => swap(inverse, entry, mode !== 'undo'));
    if (sent) swap(entry, inverse, mode === 'undo');
    notify();
    return sent;
  }

  /** Tells whether the step made earlier is still the one that undo takes back. */
  const latest = (): object | undefined => past.at(-1);

  return { apply, undo: () => step('undo'), redo: () => step('redo'), latest, status, observe };
}
