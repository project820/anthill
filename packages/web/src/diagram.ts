import {GROUP_HEAD,applyOps,displayDocument,isHidden,localeTag,measure,newId,nodeIndex,titleLength,treeOf,type Box,type FlowDoc,type FlowEdge,type FlowNode,type Op,type Port} from '@aflow/core';
export { FRAME_CLEAR, GROUP_HEAD, GROUP_PAD, GROUP_SIDE, NAME_BAND, PORT_ROW, RANK_GAP, SIBLING_GAP, autoArranged, baseSize, displayDocument, edgePort, filesTall, foldedHead, foldedSize, frameInset, hasPortNames, isHidden, isNamed, labelledPorts, layoutOps, lineOf, measure, nodeIndex, portNames, portsOf, readPlaces, treeOf, treePositions, type Box, type Tree } from '@aflow/core';

import { getAppLocale, ui } from './i18n.ts';
import { topicId } from './guideSteps.ts';

export const canvasNumber = (n: number) => new Intl.NumberFormat(localeTag(getAppLocale())).format(n);

export const numberedPort = (list: 'inputs' | 'outputs', number: number) =>
  ui(list === 'inputs' ? '입력 {0}' : '출력 {0}', canvasNumber(number));

/** Locale-specific caption for a port that has no authored name. Older names are ambiguous and stay literal. */
export function portCaption(port: Pick<Port,'label'|'labelLiteral'>, list: 'inputs'|'outputs', position: number) {
  const auto = port.labelLiteral === false && /^(?:입력|출력) (\d+)$/u.exec(port.label);
  return auto ? numberedPort(list,Number(auto[1])) : port.label || numberedPort(list,position);
}

export type Target = { type: 'node' | 'edge'; id: string };
export type Change = 'added' | 'deleted' | 'updated';

/** The title in the head of an open group. Lines that enter through the head pass beside it. */
export function headTitle(node: FlowNode, box: Box): Box {
  return { x: box.x, y: box.y, width: Math.min(box.width - 72, 44 + titleLength(node) * 13 + 64), height: GROUP_HEAD };
}

/** True when node id sits somewhere inside group gid. */
export function isInside(doc: FlowDoc, id: string, gid: string): boolean {
  const byId = nodeIndex(doc);
  let at = byId.get(id)?.group ?? null;
  for (let guard = 0; at && guard < 64; guard++) {
    if (at === gid) return true;
    at = byId.get(at)?.group ?? null;
  }
  return false;
}

/** Absolute boxes of every node on the canvas. */
export function boxes(doc: FlowDoc, sizes = measure(doc)): Map<string, Box> {
  const byId = new Map(doc.nodes.map((node) => [node.id, node]));
  const out = new Map<string, Box>();
  const visit = (node: FlowNode, depth = 0): Box => {
    const known = out.get(node.id);
    if (known) return known;
    const parent = node.group && depth < 64 ? byId.get(node.group) : undefined;
    const origin = parent ? visit(parent, depth + 1) : { x: 0, y: 0 };
    const box = { x: origin.x + node.x, y: origin.y + node.y, ...sizes.get(node.id)! };
    out.set(node.id, box);
    return box;
  };
  for (const node of doc.nodes) visit(node);
  return out;
}

/** Every node that hangs below id in its container's tree. */
export function subtree(doc: FlowDoc, id: string): string[] {
  const node = doc.nodes.find((item) => item.id === id);
  if (!node) return [];
  const tree = treeOf(doc, node.group ?? null);
  const found: string[] = [];
  for (const stack = [...(tree.children.get(id) ?? [])].reverse(); stack.length; ) {
    const at = stack.pop()!;
    found.push(at);
    stack.push(...[...(tree.children.get(at) ?? [])].reverse());
  }
  return found;
}

export function moveNode(doc: FlowDoc, id: string, position: { x: number; y: number }): Op[] {
  if (!doc.nodes.some((node) => node.id === id)) return [];
  return [{ op: 'node.update', id, set: { x: Math.round(position.x), y: Math.round(position.y), pinned: true } }];
}

/** Adds a draft node. position is absolute; it is stored relative to the group when one is given. */
export function insertNode(doc: FlowDoc, parent: string | null, position: { x: number; y: number },
  group: string | null = null, link: Pick<FlowEdge, 'source_port' | 'when' | 'type'> | null = {}) {
  const view = doc;
  // Siblings may be connected by edges alone. Append after all orders in this container.
  const members = doc.nodes.filter((node) => (node.group ?? null) === group);
  const id = newId();
  const ops: Op[] = [];
  const origin = group ? boxes(view).get(group) : undefined;
  if (group && nodeIndex(view).get(group)?.collapsed) ops.push({ op: 'node.update', id: group, set: { collapsed: false } });
  ops.push({ op: 'node.add', node: {
    id, kind: 'draft', title: ui('새 노드'),
    // The guide may discard its own untouched placeholders. An old or imported name is never sufficient.
    ...(nodeIndex(doc).has(topicId) && { titleLiteral: false }), parent, x: Math.round(position.x - (origin?.x ?? 0)), y: Math.round(position.y - (origin?.y ?? 0)),
    order: Math.max(-1, ...members.map((node) => node.order)) + 1, ...(group ? { group } : {}),
  } });
  if (parent && link) ops.push({ op: 'edge.add', edge: { ...link, id: newId('e'), source: parent, target: id } });
  return { id, ops };
}

function changedItems<Item extends { id: string }>(before: Item[], after: Item[]) {
  const originals = new Map(before.map((item) => [item.id, item]));
  const edits = new Map<string, Change>();
  for (const item of after) {
    const original = originals.get(item.id);
    if (!original) edits.set(item.id, 'added');
    else if (JSON.stringify(original) !== JSON.stringify(item)) edits.set(item.id, 'updated');
    originals.delete(item.id);
  }
  for (const id of originals.keys()) edits.set(id, 'deleted');
  return { items: [...after, ...originals.values()], edits };
}

/** The removed nodes that nothing comes to stand on. A frame may lie around others, removed or not. */
function clearOf(after: FlowDoc, gone: FlowNode[], before: FlowDoc): FlowNode[] {
  const now = boxes(after), then = boxes({ ...before, nodes: before.nodes.map((node) => gone.find(({ id }) => id === node.id) ?? node) });
  const cards = after.nodes.filter((node) => node.kind !== 'group' && !isHidden(after, node)).map(({ id }) => now.get(id)!);
  return gone.filter(({ id, kind }) => {
    const a = then.get(id)!;
    return kind === 'group' || !cards.some((b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height);
  });
}

/**
 * The canvas overlay for a proposal: the layout the document will have once applied,
 * with removed items kept where they are now so they can be shown as removed.
 * One whose place is taken then would only blur what stands there, so it is left to the words beside the board.
 * open: puts the boards that are linked in place.
 */
export function previewDocument(board: FlowDoc, ops: Op[], open = (doc: FlowDoc) => doc) {
  const doc = open(board), before = displayDocument(doc);
  const stored = open(applyOps(board, ops));
  const after = displayDocument(stored);
  const nodes = changedItems(doc.nodes, stored.nodes);
  const edges = changedItems(doc.edges, stored.edges);
  const shownBefore = nodeIndex(before);
  const gone = doc.nodes.filter((node) => nodes.edits.get(node.id) === 'deleted').map((node) => shownBefore.get(node.id) ?? node);
  const removedNodes = gone.length ? clearOf(after, gone, doc) : gone, on = new Set([...after.nodes, ...removedNodes].map(({ id }) => id));
  const removedEdges = doc.edges.filter((edge) => edges.edits.get(edge.id) === 'deleted' && on.has(edge.source) && on.has(edge.target));
  return {
    doc: { ...after, nodes: [...after.nodes, ...removedNodes], edges: [...after.edges, ...removedEdges] },
    nodes: nodes.edits, edges: edges.edits,
  };
}
