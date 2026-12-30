import {boxLinks,linkHosts,placeLinks} from './boardLinks.ts';
import {nodeIndex} from './hidden.ts';
import {adopt} from './islands.ts';
import {readLegacyGroups} from './legacyGroups.ts';
import {GROUP_HEAD,GROUP_ROOM,GROUP_SIDE,RANK_GAP,lineOf,measure,portsOf} from './nodeSize.ts';
import {applyOps} from './ops.ts';
import {isBrainCanvas,type FlowDoc,type FlowEdge,type FlowNode,type LayoutDir,type Op} from './types.ts';

export type Box = { x: number; y: number; width: number; height: number };

/** Port an edge leaves from or enters, with the group rule: a group's inputs face inward on the inner side and outputs face outward. */
export function edgePort(doc: FlowDoc, edge: FlowEdge, end: 'source' | 'target'): { id: string; inner: boolean } {
  const id = end === 'source' ? edge.source : edge.target;
  const other = end === 'source' ? edge.target : edge.source;
  const byId = nodeIndex(doc);
  const node = byId.get(id);
  // Same rule as core: only a direct child sits on the inner side of a group's ports.
  const face=isBrainCanvas(doc)?edge[end==='source'?'source_inner':'target_inner']:undefined;
  const inner = !!node && node.kind === 'group' && (face??(byId.get(other)?.group === id));
  const side: 'in' | 'out' = end === 'source' ? (inner ? 'in' : 'out') : (inner ? 'out' : 'in');
  const given = end === 'source' ? edge.source_port : edge.target_port;
  return { id: given ?? (node ? portsOf(node, side)[0].id : side), inner };
}

/**
 * Lays out every container (top level and each group) as a tidy tree, innermost groups first so group sizes are known.
 * all=false keeps pinned nodes where the user put them (free arrangement); all=true places every node.
 */
export function layoutOps(doc: FlowDoc, direction: LayoutDir = doc.flow.layout, all = false): Op[] {
  let work = doc.flow.layout === direction ? doc : { ...doc, flow: { ...doc.flow, layout: direction } };
  const byId = new Map(doc.nodes.map((node) => [node.id, node]));
  const depth = (node: FlowNode) => { let d = 0, at = node.group; while (at && d < 64) { d++; at = byId.get(at)?.group; } return d; };
  const containers = [...new Set(doc.nodes.filter((node) => node.kind === 'group').map((node) => node.id))]
    .sort((a, b) => depth(byId.get(b)!) - depth(byId.get(a)!));
  const all_: Op[] = [];
  for (const container of [...containers, null]) {
    const ops = layoutContainer(work, container, direction, all);
    if (ops.length) { work = applyOps(work, ops); all_.push(...ops); }
  }
  return all_;
}

export type Tree = {
  /** The one parent each node hangs from in the tree; null for a root. */
  parentOf: Map<string, string | null>;
  /** Children in their sibling order; the key null holds the roots. */
  children: Map<string | null, string[]>;
  /** Column of each node: one step right of its parent. */
  rank: Map<string, number>;
  /** The parent's output each node hangs from; siblings only reorder within one output. */
  port: Map<string, number>;
};

/**
 * Reads one container as a tree. Lines and parent hints both connect nodes; lines that close a loop are left out.
 * A node with several incoming lines hangs from its parent hint when that is one of them, otherwise from the deepest one.
 */
export function treeOf(doc: FlowDoc, container: string | null): Tree {
  const members = doc.nodes.filter((node) => (node.group ?? null) === container).sort((a, b) => a.order - b.order);
  const ids = new Set(members.map((node) => node.id));
  const index = new Map(members.map((node, at) => [node.id, at]));
  const byId = new Map(doc.nodes.map((node) => [node.id, node]));
  const lift = (id: string) => { let at: string | null | undefined = id; for (let d = 0; at && d < 64; d++) { if (ids.has(at)) return at; at = byId.get(at)?.group; } return null; };
  const out = new Map<string, string[]>(), into = new Map<string, string[]>();
  const link = (a: string | null, b: string | null) => {
    if (!a || !b || a === b || out.get(a)?.includes(b)) return;
    (out.get(a) ?? out.set(a, []).get(a)!).push(b);
    (into.get(b) ?? into.set(b, []).get(b)!).push(a);
  };
  // Which output a line leaves from: children of one parent stack in its output order, so lines do not cross.
  const outlet = new Map<string, number>();
  for (const node of members) if (node.parent && ids.has(node.parent)) link(node.parent, node.id);
  for (const edge of doc.edges) {
    const a = lift(edge.source), b = lift(edge.target);
    link(a, b);
    const outputs = byId.get(edge.source)?.outputs ?? [];
    const at = edge.source_port ? outputs.findIndex((port) => port.id === edge.source_port) : -1;
    if (a && b && a === edge.source && at >= 0 && !outlet.has(a + '\u0000' + b)) outlet.set(a + '\u0000' + b, at);
  }
  const byIndex = (a: string, b: string) => index.get(a)! - index.get(b)!;
  for (const list of out.values()) list.sort(byIndex);
  // Depth-first from the roots: a line into a node still on the stack closes a loop.
  const back = new Set<string>();
  const state = new Map<string, 1 | 2>();
  const roots = members.filter((node) => !into.get(node.id)?.length)
    .sort((a, b) => Number(b.kind === 'start') - Number(a.kind === 'start') || index.get(a.id)! - index.get(b.id)!);
  for (const root of [...roots, ...members]) {
    if (state.has(root.id)) continue;
    const stack: { id: string; next: number }[] = [{ id: root.id, next: 0 }];
    state.set(root.id, 1);
    while (stack.length) {
      const top = stack[stack.length - 1];
      const targets = out.get(top.id) ?? [];
      if (top.next >= targets.length) { state.set(top.id, 2); stack.pop(); continue; }
      const target = targets[top.next++];
      const seen = state.get(target);
      if (seen === 1) back.add(top.id + '\u0000' + target);
      else if (!seen) { state.set(target, 1); stack.push({ id: target, next: 0 }); }
    }
  }
  const forward = (a: string, b: string) => !back.has(a + '\u0000' + b);
  // Longest path over forward lines gives the column.
  const rank = new Map<string, number>();
  const waiting = new Map(members.map((node) => [node.id, (into.get(node.id) ?? []).filter((from) => forward(from, node.id)).length]));
  const queue = members.filter((node) => !waiting.get(node.id)).map((node) => node.id);
  for (const id of queue) rank.set(id, 0);
  for (let at = 0; at < queue.length; at++) {
    const id = queue[at];
    for (const target of out.get(id) ?? []) {
      if (!forward(id, target)) continue;
      rank.set(target, Math.max(rank.get(target) ?? 0, rank.get(id)! + 1));
      const left = waiting.get(target)! - 1;
      waiting.set(target, left);
      if (!left) queue.push(target);
    }
  }
  for (const node of members) if (!rank.has(node.id)) rank.set(node.id, 0);
  const parentOf = new Map<string, string | null>();
  const children = new Map<string | null, string[]>();
  for (const node of members) {
    const from = (into.get(node.id) ?? []).filter((id) => forward(id, node.id) && rank.get(id)! < rank.get(node.id)!);
    // Joins (gates, the end) wait for their latest input; other nodes hang from the parent they were drawn from.
    const joins = (node.kind === 'gate' || node.kind === 'end') && from.length > 1;
    const parent = !joins && node.parent && from.includes(node.parent) ? node.parent
      : from.sort((a, b) => rank.get(b)! - rank.get(a)! || byIndex(a, b))[0] ?? null;
    parentOf.set(node.id, parent);
    (children.get(parent) ?? children.set(parent, []).get(parent)!).push(node.id);
  }
  for (const [parent, list] of children) {
    const port = (child: string) => parent ? outlet.get(parent + '\u0000' + child) ?? 0 : 0;
    list.sort((a, b) => port(a) - port(b) || byIndex(a, b));
  }
  // The column follows the tree: one step right of the parent. Cross links between branches do not push nodes away.
  const column = new Map<string, number>();
  const levels: [string, number][] = (children.get(null) ?? []).map((id) => [id, 0]);
  for (let at = 0; at < levels.length; at++) {
    const [id, depth] = levels[at];
    column.set(id, depth);
    for (const child of children.get(id) ?? []) levels.push([child, depth + 1]);
  }
  const port = new Map<string, number>();
  for (const [id, parent] of parentOf) port.set(id, parent ? outlet.get(parent + '\u0000' + id) ?? 0 : 0);
  return { parentOf, children, rank: column, port };
}

/** The room between two nodes that hang from the same one. */
export const SIBLING_GAP = { LR: 20, TB: 32 };
const ROOT_GAP = 40;

/** Tidy tree coordinates for the members of one container. */
export function treePositions(doc: FlowDoc, container: string | null, sizes: Map<string, { width: number; height: number }>, direction: LayoutDir, /** Level by the middle of each card, as boards had it before open groups stood level by their lines. */ byMiddle = false) {
  const members = doc.nodes.filter((node) => (node.group ?? null) === container).sort((a, b) => a.order - b.order);
  const tree = treeOf(doc, container);
  const lr = direction === 'LR';
  const along = (id: string) => lr ? sizes.get(id)!.width : sizes.get(id)!.height;
  const across = (id: string) => lr ? sizes.get(id)!.height : sizes.get(id)!.width;
  const nodes = new Map(members.map((node) => [node.id, node]));
  const line = (id: string) => byMiddle ? across(id) / 2 : lineOf(nodes.get(id)!, sizes.get(id)!, direction);
  const margin = container ? { x: GROUP_SIDE, y: GROUP_HEAD + GROUP_ROOM } : { x: 40, y: 40 };
  const mainStart = lr ? margin.x : margin.y, crossStart = lr ? margin.y : margin.x;
  // Columns (rows when vertical): each as wide as its widest node.
  const columns: number[] = [];
  for (const node of members) {
    const r = tree.rank.get(node.id)!;
    columns[r] = Math.max(columns[r] ?? 0, along(node.id));
  }
  const offsets: number[] = [];
  let run = mainStart;
  for (let r = 0; r < columns.length; r++) { offsets[r] = run; run += (columns[r] ?? 0) + (columns[r] === undefined ? 0 : RANK_GAP[direction]); }
  // Across the flow: children stack in sibling order and the lines of their parent run at the middle of theirs.
  const top = new Map<string, number>();
  // Loops with explicit stacks: a long chain of nodes must not overflow the call stack.
  const shift = (id: string, by: number) => {
    for (const stack = [id]; stack.length; ) {
      const at = stack.pop()!;
      top.set(at, top.get(at)! + by);
      stack.push(...(tree.children.get(at) ?? []));
    }
  };
  /** Stacks a subtree from start across the flow and returns where it ends. */
  const place = (id: string, start: number): number => {
    const frames = [{ id, start, at: start, next: 0 }];
    let end = start;
    while (frames.length) {
      const frame = frames[frames.length - 1];
      const kids = tree.children.get(frame.id) ?? [];
      if (frame.next < kids.length) {
        const childStart = frame.next ? frame.at + SIBLING_GAP[direction] : frame.at;
        frames.push({ id: kids[frame.next++], start: childStart, at: childStart, next: 0 });
        continue;
      }
      const size = across(frame.id);
      if (!kids.length) { top.set(frame.id, frame.start); end = frame.start + size; }
      else {
        const first = top.get(kids[0])! + line(kids[0]);
        const last = top.get(kids[kids.length - 1])! + line(kids[kids.length - 1]);
        let mine = (first + last) / 2 - line(frame.id);
        let at = frame.at;
        if (mine < frame.start) { for (const kid of kids) shift(kid, frame.start - mine); at += frame.start - mine; mine = frame.start; }
        top.set(frame.id, mine);
        end = Math.max(at, mine + size);
      }
      frames.pop();
      if (frames.length) frames[frames.length - 1].at = end;
    }
    return end;
  };
  let cursor = crossStart;
  for (const [n, root] of (tree.children.get(null) ?? []).entries()) cursor = place(root, cursor + (n ? ROOT_GAP : 0));
  return new Map(members.map(({ id }) => {
    const r = tree.rank.get(id)!;
    const main = Math.round(offsets[r] + (columns[r] - along(id)) / 2), cross = Math.round(top.get(id)!);
    return [id, lr ? { x: main, y: cross } : { x: cross, y: main }];
  }));
}

function layoutContainer(doc: FlowDoc, container: string | null, direction: LayoutDir, all: boolean): Op[] {
  const members = doc.nodes.filter((node) => (node.group ?? null) === container).sort((a, b) => a.order - b.order);
  if (!members.length) return [];
  const sizes = measure(doc), byId = nodeIndex(doc), lr = direction === 'LR';
  const at = treePositions(doc, container, sizes, direction);
  const target = (id: string) => at.get(id)!;
  const fixed = all ? [] : members.filter((node) => node.pinned).map((node) => ({ x: node.x, y: node.y, ...sizes.get(node.id)! }));
  const placed = members.filter((node) => all || !node.pinned).map((node) => ({ id: node.id, ...sizes.get(node.id)!, ...target(node.id) }));
  const gap = 24;
  if (fixed.length) {
    for (const box of placed) {
      for (let round = 0; round < 200; round++) {
        const overlaps = fixed.filter((other) => box.x < other.x + other.width + gap && box.x + box.width + gap > other.x &&
          box.y < other.y + other.height + gap && box.y + box.height + gap > other.y);
        if (!overlaps.length) break;
        if (lr) box.y = Math.max(...overlaps.map((other) => other.y + other.height + gap));
        else box.x = Math.max(...overlaps.map((other) => other.x + other.width + gap));
      }
      fixed.push(box);
    }
  }
  return placed.filter(({ id, x, y }) => byId.get(id)!.x !== x || byId.get(id)!.y !== y)
    .map(({ id, x, y }) => ({ op: 'node.update', id, set: { x, y } }));
}

/** True when the flow places nodes itself (the default). */
export const autoArranged = (doc: FlowDoc) => (doc.flow.arrange ?? 'auto') === 'auto';

/**
 * The edits that turn stored coordinates into the ones on screen. Boards made
 * by this canvas need none. Everything else is read once and saved with the
 * next edit.
 */
const readings = new WeakMap<FlowDoc, { ops: Op[]; doc: FlowDoc }>();
export function readPlaces(doc: FlowDoc, ignored?: ReadonlySet<string>): { ops: Op[]; doc: FlowDoc } {
  const known = ignored ? undefined : readings.get(doc);
  if (known) return known;
  if (linkHosts(doc).size) {
    // What came with a linked board already has its places.
    const { ops } = readPlaces(boxLinks(doc), ignored), result = { ops, doc: ops.length ? placeLinks(doc, ops) : doc };
    if (!ignored) readings.set(doc, result);
    return result;
  }
  const ops: Op[] = [];
  let work = doc;
  const run = (list: Op[]) => { if (list.length) { work = applyOps(work, list); ops.push(...list); } };
  if (autoArranged(doc)) {
    if (doc.flow.mode === 'concept' && doc.nodes.some((node) => node.kind === 'group')) run(readLegacyGroups(doc, ignored));
    else run([...layoutOps(doc, doc.flow.layout, true), { op: 'flow.update', set: { arrange: 'free' } }]);
  }
  run(adopt(work, ignored));
  const result = { ops, doc: work };
  if (!ignored) readings.set(doc, result);
  return result;
}
export const displayDocument = (doc: FlowDoc, ignored?: ReadonlySet<string>) => readPlaces(doc, ignored).doc;
