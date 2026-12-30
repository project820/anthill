import { nodeIndex } from './hidden.ts';
import { settle, turnFlow, type Ignored } from './islands.ts';
import { frameInset, measure } from './nodeSize.ts';
import { applyOps } from './ops.ts';
import type { AppLocale } from './locale.ts';
import { tr } from './messages.ts';
import type { FlowDoc, FlowEdge, FlowNode, LayoutDir, LinkState, Op, Port } from './types.ts';

/*
 * A board quoted on another board.
 *
 * Only a group with the id of the quoted board is stored. What stands in it is
 * read from that board each time it is shown or run, so there is one original
 * and every quotation follows it. The nodes put in here are never saved: an
 * edit that names one finds nothing on the stored board, and ownOps() leaves
 * such edits out before they are sent.
 */

/** A board to quote. The same object until it changes: what is worked out from it is kept as long. */
export interface LinkedBoard { title: string; doc: FlowDoc }
/** null: there is no such board, or this person may not see it. undefined: it has not been fetched yet. */
export type ReadBoard = (flow: string) => LinkedBoard | null | undefined;
/** Quotations within quotations, and how many nodes they may bring all together. */
export const LINK_DEPTH = 6, LINK_NODES = 5000;

const linkedNodes = (doc: FlowDoc) => doc.nodes.filter((node) => node.kind === 'group' && node.link);
/** The boards that a board quotes itself. */
export const quotedBoards = (doc: FlowDoc): string[] => [...new Set(linkedNodes(doc).map((node) => node.link!.flow))];

/** Whether one board quotes another, directly or through the boards it quotes. */
export function quotes(from: string, to: string, quoted: (flow: string) => readonly string[]): boolean {
  const seen = new Set([from]);
  for (const flow of seen) for (const next of quoted(flow)) { if (next === to) return true; seen.add(next); }
  return false;
}

const turned = new WeakMap<FlowDoc, Map<LayoutDir, FlowDoc>>();
/** The board running the way of the one it is quoted on. */
function towards(doc: FlowDoc, layout: LayoutDir): FlowDoc {
  if (doc.flow.layout === layout) return doc;
  const known = turned.get(doc) ?? turned.set(doc, new Map()).get(doc)!;
  if (!known.has(layout)) {
    const loose = { ...doc, nodes: doc.nodes.map((node) => node.fixed || node.pinned ? { ...node, fixed: undefined, pinned: false } : node) };
    known.set(layout, applyOps(loose, turnFlow(loose, layout)));
  }
  return known.get(layout)!;
}

function renamed(ports: Port[] | undefined, name: (id: string) => string) {
  return ports?.map((port) => ({
    ...port, ...(port.assignee && { assignee: name(port.assignee) }), ...(port.candidate && { candidate: name(port.candidate) }), ...(port.reference && { reference: name(port.reference) }),
  }));
}

/**
 * The board with the contents of every board it quotes. run: for the runner, which needs no lines that only explain
 * and has one beginning and one end, those of the board that is run.
 */
export function expandLinks(doc: FlowDoc, read: ReadBoard, how: { run?: boolean; locale?: AppLocale } = {}): FlowDoc {
  let room = LINK_NODES;
  const visit = (doc: FlowDoc, path: readonly string[]): FlowDoc => {
    const links = linkedNodes(doc);
    if (!links.length) return doc;
    const taken = [...doc.nodes, ...doc.edges].map(({ id }) => id), nodes: FlowNode[] = [], edges: FlowEdge[] = [], shown = new Map<string, FlowNode>();
    for (const group of links) {
      const { w, h, ...frame } = group, flow = group.link!.flow;
      const say = (state?: LinkState, title = group.title) => { shown.set(group.id, { ...(state === 'shown' ? frame : group), title, link: { flow, ...(state && { state }) } }); };
      const board = path.includes(flow) ? undefined : read(flow);
      if (path.includes(flow)) { say('loop'); continue; }
      if (!board) { say(board === null ? 'missing' : undefined); continue; }
      if (path.length > LINK_DEPTH) { say('deep', board.title); continue; }
      if (board.doc.nodes.length > room) { say('large', board.title); continue; }
      room -= board.doc.nodes.length;
      const inner = towards(visit(board.doc, [...path, flow]), doc.flow.layout);
      say('shown', board.title);
      let mark = group.id + '--';
      while (taken.some((id) => id.startsWith(mark))) mark += '-';
      const ids = new Set(inner.nodes.map(({ id }) => id)), name = (id: string) => ids.has(id) ? mark + id : id;
      // Only where a path begins: not in a quoted text, and not in a name further along another path.
      const paths = (text: string) => text.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|(?<![\w.-])steps\.([\w-]+)/g, (all, id?: string) => id && ids.has(id) ? 'steps.' + mark + id : all);
      const slots = (text: string) => text.replace(/\{\{[^{}]*\}\}/g, paths);
      const top = inner.nodes.filter((node) => !node.group), inset = frameInset(frame, doc.flow.layout);
      const dx = inset.x - Math.min(...top.map(({ x }) => x)), dy = inset.y - Math.min(...top.map(({ y }) => y));
      const goal = how.run && inner.flow.goal?.trim();
      nodes.push(...inner.nodes.map(({ room, stageRef, displayTitle, ...node }): FlowNode => ({
        ...node, id: mark + node.id, title: displayTitle ?? node.title, parent: node.parent && ids.has(node.parent) ? mark + node.parent : null,
        ...(node.group ? { group: mark + node.group } : { group: group.id, x: node.x + dx, y: node.y + dy }),
        // Nothing in here is moved by the board around it.
        pinned: true, fixed: true,
        body: slots(node.body) + (goal && (node.kind === 'agent' || node.kind === 'decision' && !node.rule) ? (node.body ? '\n\n' : '') + tr(how.locale ?? 'ko', '이 단계가 든 보드의 목표: {0}', goal) : ''),
        ...(node.basis && { basis: node.basis.map(name) }), ...(node.inputs && { inputs: renamed(node.inputs, name) }), ...(node.outputs && { outputs: renamed(node.outputs, name) }),
        ...(node.rule && { rule: paths(node.rule) }), ...(node.run && { run: node.run.map(slots) }), ...(node.show && { show: node.show.map(paths) }),
        // There is one beginning and one end, those of the board around it. The ones in here are passed through.
        ...(how.run && node.kind === 'start' && { kind: 'gate' as const, gate: 'and' as const }), ...(how.run && node.kind === 'end' && { kind: 'gate' as const, gate: 'or' as const }),
      })));
      const types = new Map(inner.flow.edge_types?.map((type) => [type.id, type]));
      edges.push(...inner.edges.flatMap(({ type: id, branchRef, splice, ...edge }): FlowEdge[] => {
        const type = id ? types.get(id) : undefined;
        if (how.run && type?.exec === false) return [];
        // The kinds of lines belong to their own board. Only what they look like comes along.
        const style = type ? { ...type.style, ...edge.style } : edge.style;
        return [{ ...edge, id: mark + edge.id, source: mark + edge.source, target: mark + edge.target, ...(style && { style }) }];
      }));
      // The next link keeps clear of these as well: one group's ID may be the beginning of another's.
      for (const { id } of [...inner.nodes, ...inner.edges]) taken.push(mark + id);
    }
    const view = { ...doc, nodes: [...doc.nodes.map((node) => shown.get(node.id) ?? node), ...nodes], edges: [...doc.edges, ...edges] };
    // On the board itself this is an edit to be saved, so whoever shows it does that part.
    return how.run || path.length < 2 ? view : makeRoom(doc, view).doc;
  };
  return visit(doc, [doc.flow.id]);
}

const hosts = new WeakMap<FlowNode[], Map<string, string>>();
/** Every node that was brought in, with the group on this very board that it stands in. */
export function linkHosts(doc: FlowDoc): ReadonlyMap<string, string> {
  let known = hosts.get(doc.nodes);
  if (known) return known;
  known = new Map();
  if (doc.nodes.some((node) => node.link)) {
    const byId = nodeIndex(doc);
    for (const node of doc.nodes) {
      let host: string | undefined;
      for (let at = node.group ? byId.get(node.group) : undefined, d = 0; at && d < 64; d++, at = at.group ? byId.get(at.group) : undefined) if (at.link) host = at.id;
      if (host) known.set(node.id, host);
    }
  }
  hosts.set(doc.nodes, known);
  return known;
}
/** The group on this board that a node or a line was brought in with. Nothing for what belongs to the board itself. */
export function linkHost(doc: FlowDoc, id: string): string | undefined {
  const found = linkHosts(doc);
  if (!found.size) return undefined;
  if (nodeIndex(doc).has(id)) return found.get(id);
  const edge = doc.edges.find((edge) => edge.id === id);
  return edge && (found.get(edge.source) ?? found.get(edge.target));
}

/** The board with every link as one closed box of the size it is drawn in. Places are worked out on this, so nothing inside a link is ever moved. */
export function boxLinks(shown: FlowDoc): FlowDoc {
  const inside = linkHosts(shown), links = new Set(linkedNodes(shown).filter(({ id }) => !inside.has(id)).map(({ id }) => id));
  if (!links.size) return shown;
  const sizes = measure({ ...shown, nodes: shown.nodes.map((node) => links.has(node.id) && node.collapsed ? { ...node, collapsed: false } : node) });
  return {
    ...shown, edges: shown.edges.filter((edge) => !inside.has(edge.source) && !inside.has(edge.target)),
    nodes: shown.nodes.filter((node) => !inside.has(node.id)).map((node) => {
      if (node.link?.state !== 'shown') return node;
      const { width: w, height: h } = sizes.get(node.id)!;
      return { ...node, w, h };
    }),
  };
}
/** Puts places that were worked out on the boxes on the board as it is shown. A link is drawn by what stands in it, so only its saved size changes. */
export function placeLinks(shown: FlowDoc, ops: Op[]): FlowDoc {
  const boxed = applyOps(boxLinks(shown), ops), at = nodeIndex(boxed);
  return {
    ...shown, flow: boxed.flow, nodes: shown.nodes.map((node) => {
      const next = at.get(node.id);
      return !next ? node : node.link ? { ...next, w: node.w, h: node.h, link: node.link } : next;
    }),
  };
}

/**
 * An original that grew since this board was saved needs more room here. The nodes around it step aside, and are saved with the next edit.
 * One that shrank moves nothing, but its size is saved as well: what is put in the room it left has to step aside when it grows again.
 */
export function makeRoom(stored: FlowDoc, shown: FlowDoc, ignored?: Ignored): { ops: Op[]; doc: FlowDoc } {
  const boxed = boxLinks(shown), was = nodeIndex(stored);
  const changed = boxed === shown ? [] : boxed.nodes.filter(({ id, w, h, link, collapsed }) => {
    const old = was.get(id);
    return link?.state === 'shown' && !collapsed && old?.w !== undefined && old.h !== undefined && (w !== old.w || h !== old.h);
  });
  const grown = changed.filter(({ id, w, h }) => w! > was.get(id)!.w! || h! > was.get(id)!.h!);
  const shrunk = changed.filter((node) => !grown.includes(node)).map(({ id, w, h }): Op => ({ op: 'node.update', id, set: { w, h } }));
  if (!grown.length) return { ops: shrunk, doc: shown };
  const ids = new Set(grown.map(({ id }) => id)), before = { ...boxed, nodes: boxed.nodes.map((node) => ids.has(node.id) ? { ...node, w: was.get(node.id)!.w, h: was.get(node.id)!.h } : node) };
  // The title is the one it has. Naming it is what tells settle() to look at the size.
  const ops = settle(before, grown.map(({ id, w, h, title }) => ({ op: 'node.update', id, set: { title, w, h } })), ignored).map((op): Op => {
    if (op.op !== 'node.update' || !ids.has(op.id)) return op;
    const { title, ...set } = op.set;
    return { ...op, set };
  });
  return { ops: [...shrunk, ...ops], doc: placeLinks(shown, ops) };
}

/** The part of an edit that is about this board. A line drawn to something quoted goes to the quotation as a whole. */
export function ownOps(shown: FlowDoc, ops: Op[]): Op[] {
  const inside = linkHosts(shown), links = new Set(linkedNodes(shown).map(({ id }) => id));
  if (!links.size) return ops;
  const lines = new Map(shown.edges.map((edge) => [edge.id, edge])), quoted = (id: string) => { const edge = lines.get(id); return !!edge && (inside.has(edge.source) || inside.has(edge.target)); };
  const ends = <T extends { source?: string; target?: string }>(set: T): T => {
    const next = { ...set } as T & Record<string, unknown>;
    for (const end of ['source', 'target'] as const) {
      const host = set[end] && inside.get(set[end]!);
      if (host) { next[end] = host as T[typeof end]; delete next[end + '_port']; delete next[end + '_inner']; }
    }
    return next;
  };
  return ops.flatMap((op): Op[] => {
    switch (op.op) {
      case 'node.add': return op.node.group && (inside.has(op.node.group) || links.has(op.node.group)) ? [] : [op.node.link ? { ...op, node: { ...op.node, link: { flow: op.node.link.flow } } } : op];
      case 'node.update': {
        if (inside.has(op.id)) return [];
        const { parent, ...rest } = op.set;
        return parent && inside.has(parent) ? Object.keys(rest).length ? [{ ...op, set: rest }] : [] : [op];
      }
      case 'node.delete': return inside.has(op.id) ? [] : [op];
      case 'edge.add': { const edge = ends(op.edge); return edge.source === edge.target && op.edge.source !== op.edge.target ? [] : [{ ...op, edge }]; }
      case 'edge.update': return quoted(op.id) ? [] : [{ ...op, set: ends(op.set as { source?: string; target?: string }) as typeof op.set }];
      case 'edge.delete': return quoted(op.id) ? [] : [op];
      default: return [op];
    }
  });
}

/** A group that quotes a board, as large as it will be drawn. Whoever makes room for it without reading the board goes by w and h. */
export function linkNode(doc: FlowDoc, node: { id: string; x: number; y: number; group?: string | null }, flow: string, read: ReadBoard): Partial<FlowNode> & { id: string } {
  const group = { ...node, kind: 'group' as const, title: read(flow)?.title ?? '보드', link: { flow }, order: Math.max(-1, ...doc.nodes.filter((other) => (other.group ?? null) === (node.group ?? null)).map(({ order }) => order)) + 1 };
  const alone = expandLinks(applyOps({ flow: doc.flow, nodes: [], edges: [] }, [{ op: 'node.add', node: { ...group, group: null } }]), read), size = measure(alone).get(node.id)!;
  return { ...group, w: size.width, h: size.height };
}
