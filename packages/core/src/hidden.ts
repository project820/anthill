import type { FlowDoc, FlowEdge, FlowNode, Port } from './types.ts';

const indexes = new WeakMap<FlowNode[], Map<string, FlowNode>>();
/** Nodes by id, built once per node list. Documents are replaced, never edited in place. */
export function nodeIndex(doc: FlowDoc): Map<string, FlowNode> {
  let index = indexes.get(doc.nodes);
  if (!index) { index = new Map(doc.nodes.map((node) => [node.id, node])); indexes.set(doc.nodes, index); }
  return index;
}

/** A node is hidden when any group around it is folded. */
export function isHidden(doc: FlowDoc, node: FlowNode): boolean {
  const byId = nodeIndex(doc);
  let at = node.group ? byId.get(node.group) : undefined;
  for (let guard = 0; at && guard < 64; guard++) {
    if (at.collapsed) return true;
    at = at.group ? byId.get(at.group) : undefined;
  }
  return false;
}

/** The nodes that the screen does not show, and the lines with an end at one of them. */
export function hiddenIn(doc: FlowDoc): Set<string> {
  const hidden = new Set(doc.nodes.filter((node) => isHidden(doc, node)).map(({ id }) => id));
  return new Set([...hidden, ...doc.edges.filter(({ source, target }) => hidden.has(source) || hidden.has(target)).map(({ id }) => id)]);
}

const said = (ports: readonly Port[] = []) => ports.map(({ label, description, assignee, candidate, reference }) => [label, description, assignee, candidate, reference]);
/** All that somebody wrote into a node or a line. Where it stands, how it looks and which model runs it say nothing. */
const wordsOf = (item: FlowNode | FlowEdge) => JSON.stringify(('title' in item
  ? [item.title, item.displayTitle, item.body, item.answer, item.role, said(item.inputs), said(item.outputs), item.control, item.files?.map(({ name, note }) => [name, note]), item.part, item.run, item.rule, item.outcomes, item.output_schema]
  : [item.label, item.when, item.description, item.relation]).map((words) => words || null));

/**
 * Whether what was said about the board until now may tell what is folded away in it. It may when something that showed is folded
 * away, and also when words come to stand where they are folded away: they may have shown elsewhere before, under any id. What an
 * edit also deleted counts where it would lie now.
 */
export function foldsAway(before: FlowDoc, after: FlowDoc): boolean {
  const there = new Set([...after.nodes, ...after.edges].map(({ id }) => id)), was = hiddenIn(before), old = new Map([...before.nodes, ...before.edges].map((item) => [item.id, item]));
  const nodes = [...after.nodes, ...before.nodes.filter(({ id }) => !there.has(id))], edges = [...after.edges, ...before.edges.filter(({ id }) => !there.has(id))], hidden = hiddenIn({ ...after, nodes, edges });
  return [...nodes, ...edges].some((item) => hidden.has(item.id) && (!was.has(item.id) || wordsOf(old.get(item.id)!) !== wordsOf(item)));
}
