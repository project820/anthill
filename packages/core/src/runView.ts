import { gatherPrompts } from './prompt.ts';
import type { BrainTurn } from './brainstorm.ts';
import { boardCaptions } from './boardCaptions.ts';
import { endpointPorts, executionEdges, isConditional } from './exec.ts';
import { cyclicNodes } from './lint.ts';
import type { AppLocale } from './locale.ts';
import { tr } from './messages.ts';
import { applyOps, normalizeEdge, normalizeNode } from './ops.ts';
import { copyIdeaText } from './references.ts';
import type { FlowDoc, FlowEdge, FlowNode, NodeKind, Port } from './types.ts';

/** Nodes that do something when a board runs. The rest are thoughts, notes and structure. */
export const isWork = (node?: { kind?: NodeKind }) => !!node?.kind && ['agent', 'task', 'decision', 'approval'].includes(node.kind);

function routes(edges: FlowEdge[]) {
  const incoming = new Map<string, string[]>(), outgoing = new Map<string, string[]>();
  const add = (map: Map<string, string[]>, key: string, value: string) => {
    const nodes = map.get(key);
    if (nodes) nodes.push(value);
    else map.set(key, [value]);
  };
  for (const { source, target } of edges) {
    add(incoming, target, source);
    add(outgoing, source, target);
  }
  return { incoming, outgoing };
}

/** The ways out of a step that nothing follows. An approval goes on once it is given, and a decision whatever it says. One without results yet is left for the check to report. */
const lastWays = (node: FlowNode): { when?: string; port?: string }[] => {
  const results = !isConditional(node) ? undefined : node.kind === 'approval' ? ['approved'] : node.outcomes?.length ? node.outcomes : undefined;
  return results?.map(when => { const port = node.outputs?.find(output => output.when === when); return { when, ...(port && { port: port.id }) }; }) ?? [{}];
};

function connectGroupEndpoints(doc: FlowDoc) {
  const nodes = new Map(doc.nodes.map(node => [node.id, node]));
  const members = new Map<string, FlowNode[]>();
  const ancestors = new Map<string, Set<string>>();
  for (const node of doc.nodes) {
    const seen = new Set<string>();
    for (let id = node.group; id && !seen.has(id) && nodes.get(id)?.kind === 'group'; id = nodes.get(id)?.group) {
      seen.add(id);
      if (node.kind === 'group' || node.kind === 'note') continue;
      const list = members.get(id);
      if (list) list.push(node);
      else members.set(id, [node]);
    }
    ancestors.set(node.id, seen);
  }
  const active = executionEdges(doc);
  const { incoming, outgoing } = routes(active.filter(edge =>
    nodes.get(edge.source)?.kind !== 'group' && nodes.get(edge.target)?.kind !== 'group'));
  const inner = (group: string, peer: string, face?: boolean) => face ?? ancestors.get(peer)?.has(group) ?? false;
  type Side = 'source' | 'target';
  const boundaries = new Map<string, { entry: FlowEdge[]; exit: FlowEdge[] }>();
  const skip = new Set<string>();
  for (const edge of active) {
    const entry = nodes.get(edge.source)?.kind === 'group' && inner(edge.source, edge.target, edge.source_inner);
    const exit = nodes.get(edge.target)?.kind === 'group' && inner(edge.target, edge.source, edge.target_inner);
    for (const [group, side, applies] of [[edge.source, 'entry', entry], [edge.target, 'exit', exit]] as const) {
      if (!applies) continue;
      const links = boundaries.get(group) ?? { entry: [], exit: [] };
      links[side].push(edge);
      boundaries.set(group, links);
      skip.add(edge.id);
    }
  }
  function portOf(edge: FlowEdge, side: Side, face: boolean) {
    const { ports, implicit } = endpointPorts(nodes.get(edge[side]), undefined, side, face);
    return edge[side === 'source' ? 'source_port' : 'target_port'] ?? ports?.[0]?.id ?? implicit;
  }
  const leaving = new Map<string, FlowEdge[]>();
  for (const edge of active) leaving.set(edge.source, [...leaving.get(edge.source) ?? [], edge]);
  type End = { id: string; port?: string; when?: string; via: string[] };
  /** Every step a line to or from a group stands for. Each inner line of the socket carries it on. */
  function endpoints(edge: FlowEdge, side: Side, seen: ReadonlySet<string> = new Set(), given = edge.when): End[] {
    const id = edge[side];
    const port = side === 'source' ? edge.source_port : edge.target_port;
    if (nodes.get(id)?.kind !== 'group') return [{ id, port, when: side === 'source' ? edge.when : undefined, via: [] }];
    if (seen.has(id)) return [];
    const inside = new Set([...seen, id]);
    const reverse = side === 'source' ? 'target' : 'source';
    const routed = (boundaries.get(id)?.[side === 'source' ? 'exit' : 'entry'] ?? [])
      .filter(link => portOf(link, reverse, true) === portOf(edge, side, false))
      .flatMap(link => endpoints(link, side, inside, given ?? link.when).map(end => ({ ...end, via: [link.id, ...end.via] })));
    if (routed.length) return routed;

    const list = members.get(id);
    if (!list?.length) return [];
    // Without a socket the line means the group as a whole: all its first steps, or all its last ones.
    const internal = new Set(list.map(node => node.id));
    const linksByNode = side === 'source' ? outgoing : incoming;
    const terminal = list.filter(node => !linksByNode.get(node.id)?.some(peer => internal.has(peer)));
    const steps = terminal.filter(node => isWork(node) || side === 'source' && node.answer !== undefined || incoming.has(node.id) || outgoing.has(node.id));
    if (steps.length) return steps.flatMap((node): End[] => side === 'source' ? waysOn(node, edge, given) : [{ id: node.id, via: [] }]);
    const candidates = terminal.length ? terminal : list;
    return [{ id: (side === 'source' ? candidates.at(-1) : candidates[0])!.id, via: [] }];
  }
  /** How a last step of a group goes on along a line: by the result the line names, or else by every result that no other line from there names. */
  function waysOn(node: FlowNode, edge: FlowEdge, given?: string): End[] {
    const plain = { id: node.id, via: [] };
    if (given) return [plain];
    const named = node.kind === 'decision' ? new Set((leaving.get(edge.source) ?? []).map(line => line.when)) : undefined;
    const ways = lastWays(node).filter(({ when }) => !when || !named?.has(when));
    return ways.length ? ways.map(way => ({ ...plain, ...way })) : [plain];
  }
  // Which steps come first and last in a group also depends on the lines to the groups in it, so the innermost are followed first.
  const depth = (edge: FlowEdge) => Math.min(...[edge.source, edge.target].filter(id => nodes.get(id)?.kind === 'group').map(id => ancestors.get(id)!.size));
  for (const edge of active.filter(edge => !skip.has(edge.id) && Number.isFinite(depth(edge))).sort((a, b) => depth(b) - depth(a))) {
    const from = endpoints(edge, 'source'), to = endpoints(edge, 'target');
    for (const { id } of from) if (to.length) outgoing.set(id, [...outgoing.get(id) ?? [], ...to.map(end => end.id)]);
    for (const { id } of to) if (from.length) incoming.set(id, [...incoming.get(id) ?? [], ...from.map(end => end.id)]);
  }
  const taken = new Set(doc.edges.filter(edge => !skip.has(edge.id)).map(edge => edge.id));
  /** The first path keeps the line's ID. The others are known by the inner line they run along. */
  const last = new Map<string, number>();
  const nameOf = (edge: FlowEdge, first: boolean, via: string[]) => {
    if (first) return edge.id;
    let id = via.find(name => !taken.has(name)), n = last.get(edge.id) ?? 2;
    while (!id || taken.has(id)) id = edge.id + '~' + n++;
    last.set(edge.id, n);
    taken.add(id);
    return id;
  };
  return doc.edges.flatMap((edge): FlowEdge[] => {
    if (skip.has(edge.id)) return [];
    if (nodes.get(edge.source)?.kind !== 'group' && nodes.get(edge.target)?.kind !== 'group') return [edge];
    const { source_port, target_port, source_inner, target_inner, when, ...rest } = edge;
    const ends = endpoints(edge, 'target');
    return endpoints(edge, 'source').flatMap((from, i) => ends.map((to, j): FlowEdge => {
      const condition = when || from.when;
      const via = [...to.via, ...from.via];
      return {
        ...rest, id: nameOf(edge, !i && !j, via), ...(via.length || i || j ? { path: [edge.id, ...via] } : {}), source: from.id, target: to.id, ...(condition && { when: condition }),
        ...(from.port && { source_port: from.port }), ...(to.port && { target_port: to.port }),
      };
    }));
  });
}

/** What a text was taken apart into stays out of a run, and so does the text itself. */
function withoutSource(source: FlowDoc, turns: readonly BrainTurn[]): FlowDoc {
  const parts = turns.flatMap(turn => turn.outline?.parts ?? []), privateNodes = new Set(parts.map(part => part.nodeId)), privateEdges = new Set(parts.map(part => part.edgeId));
  const sourceTargets = new Set(turns.filter(turn => turn.outline).map(turn => turn.targetId));
  const publicDoc = boardCaptions({ ...source, flow: { ...source.flow, brainstorm: true } }, turns, false);
  const active = applyOps(publicDoc, publicDoc.nodes.filter(n => privateNodes.has(n.id)).map(n => ({ op: 'node.delete', id: n.id })));
  return { ...active, nodes: active.nodes.map(node => node.stageRef || sourceTargets.has(node.id) ? { ...node, body: '' } : node), edges: active.edges.filter(edge => !privateEdges.has(edge.id)) };
}
/** A board as it may be quoted in a run of another one. */
export const runSource = (doc: FlowDoc, turns: readonly BrainTurn[] = []): FlowDoc => doc.flow.mode === 'concept' ? { ...withoutSource(doc, turns), flow: doc.flow } : doc;

const endpointTitles = { start: '시작', end: '끝' } as const;

/** Snapshot metadata for endpoints added by the run projection. */
export type RunViewDoc = FlowDoc & { generatedEndpoints?: readonly string[] };

export function runNodeTitle({ generatedEndpoints }: RunViewDoc, node: FlowNode, locale: AppLocale): string {
  const { id, kind, title } = node;
  return (kind === 'start' || kind === 'end') && title === endpointTitles[kind] && generatedEndpoints?.includes(id)
    ? tr(locale, title) : title;
}

/**
 * A board as the runner sees it. There is one kind of board: what the user
 * drew is what runs. Node and line IDs stay the same, so a run shows up on the
 * drawing itself. Beginning, end and the way through group sockets follow
 * from the lines. Private source text and discussion stay out.
 */
export function runView(drawn: FlowDoc, turns: readonly BrainTurn[] = []): RunViewDoc {
  const source = gatherPrompts(drawn);
  if (source.flow.mode !== 'concept') {
    // Older boards run as they are drawn. A note that holds an answer still hands it on.
    if (!source.nodes.some(node => node.kind === 'note' && node.answer !== undefined)) return source;
    const linked = new Set(source.edges.flatMap(edge => [edge.source, edge.target]));
    return { ...source, nodes: source.nodes.map((node): FlowNode => node.kind === 'note' && node.answer !== undefined && linked.has(node.id) ? { ...node, kind: 'gate', gate: 'and' } : node) };
  }
  const active = withoutSource(source, turns), ids = new Set(active.nodes.map(n => n.id));
  const edges = active.edges.filter(edge => ids.has(edge.source) && ids.has(edge.target));
  const ports = (side?: Port[]) => side?.map(({ labelLiteral, description, ...port }) =>
    ({ ...port, ...(description !== undefined && { description: copyIdeaText(description) }) }));
  // A note a line runs through is a stop with nothing to do. The steps around it still follow each other.
  const annotations = new Set(source.flow.edge_types?.filter(type => !type.exec).map(type => type.id));
  const lines = edges.filter(edge => !edge.type || !annotations.has(edge.type));
  // One that holds an answer hands it on, so it takes part wherever it stands.
  const homes = new Map(active.nodes.map(node => [node.id, node.group])), sends = new Set(lines.map(edge => edge.source));
  // A line out of a group hands on what is written anywhere in it.
  const asks = new Set(active.nodes.filter(node => node.group && (node.control || node.files?.length)).map(node => node.group!));
  // Only in groups that hold things to fill in. A note kept in any other group stays a note.
  const inSending = (node: FlowNode) => { if (node.answer === undefined || !node.group || !asks.has(node.group)) return false; const seen = new Set<string>(); for (let at: string | null | undefined = node.group; at && !seen.has(at); at = homes.get(at)) { if (sends.has(at)) return true; seen.add(at); } return false; };
  const between = new Set(active.nodes.filter(node => {
    if (node.kind !== 'note') return false;
    const into = lines.some(edge => edge.target === node.id), out = lines.some(edge => edge.source === node.id);
    return node.answer === undefined ? into && out : into || out || inSending(node);
  }).map(node => node.id));
  const nodes = active.nodes.map((node): FlowNode => {
    const { room, fixed, stageRef, displayTitle, titleLiteral, roleLiteral, ...rest } = node;
    return {
      ...rest, ...(between.has(node.id) && { kind: 'gate' as const, gate: 'and' as const }),
      title: displayTitle ?? node.title,
      body: copyIdeaText(node.body),
      ...(node.inputs && { inputs: ports(node.inputs) }),
      ...(node.outputs && { outputs: ports(node.outputs) }),
    };
  });
  const { brainstorm, boardMaps, ...flow } = source.flow;
  const doc: FlowDoc = {
    flow: { ...flow, mode: 'agentic' },
    nodes,
    edges: edges.map(({ branchRef, labelLiteral, splice, description, ...edge }) => ({
      ...edge, ...(!branchRef && description !== undefined && { description: copyIdeaText(description) }),
    })),
  };
  doc.edges = connectGroupEndpoints(doc);
  const connected = new Set(doc.edges.flatMap(edge => [edge.source, edge.target]));
  // A thought off to the side is not part of a run. A step somebody was asked to do is, with or without a line.
  doc.nodes = doc.nodes.map(node => node.kind !== 'group' && !isWork(node) && !connected.has(node.id) ? { ...node, kind: 'note' } : node);
  const { incoming, outgoing } = routes(executionEdges(doc));
  const executable = doc.nodes.filter(n => n.kind !== 'group' && n.kind !== 'note');
  const next = (id: string) => outgoing.get(id) ?? [];
  const loops = new Set(cyclicNodes(executable.map(n => n.id), next).flat());
  // A loop without a decision or an approval on it never ends. Leave that for the check to report.
  const plain = new Set(executable.filter(n => !isConditional(n)).map(n => n.id));
  const closed = new Set(cyclicNodes([...plain], id => next(id).filter(to => plain.has(to))).flat());
  // The check looks at a loop as a whole, so one endless part leaves all of it to be reported.
  const endless = new Set(cyclicNodes(executable.map(n => n.id), next).filter(loop => loop.some(id => closed.has(id))).flat());
  const only = (kind: NodeKind) => doc.nodes.find(node => node.kind === kind);
  const drawnStart = only('start'), drawnEnd = only('end');
  const start = drawnStart ?? normalizeNode({ id: 'run_start', kind: 'start', title: endpointTitles.start });
  const end = drawnEnd ?? normalizeNode({ id: 'run_end', kind: 'end', title: endpointTitles.end });
  const generatedEndpoints = [...(drawnStart ? [] : [start.id]), ...(drawnEnd ? [] : [end.id])];
  const connect = (from: string, to: string) => normalizeEdge({ id: 'run_' + from + '_' + to, source: from, target: to });
  const inner = executable.filter(n => n.kind !== 'start' && n.kind !== 'end');
  const finish = (node: FlowNode) => lastWays(node).map(({ when, port }, i) => ({
    ...connect(node.id, end.id), ...(i && { id: 'run_' + node.id + '_' + end.id + '_' + i }), ...(when && { when }), ...(port && { source_port: port }),
  }));
  const linked: FlowEdge[] = [
    ...inner.filter(n => !incoming.has(n.id)).map(n => connect(start.id, n.id)),
    ...inner.filter(n => !outgoing.has(n.id)).flatMap(finish),
    ...(!inner.length && !outgoing.has(start.id) ? [connect(start.id, end.id)] : []),
  ];
  // A diagram that comes back to its first step has no loose end to start from or to finish at.
  const lost = (from: string, forward: boolean) => {
    const next = routes([...executionEdges(doc), ...linked]), seen = new Set([from]);
    for (const id of seen) for (const to of (forward ? next.outgoing : next.incoming).get(id) ?? []) seen.add(to);
    return inner.filter(n => !seen.has(n.id));
  };
  for (let left = lost(start.id, true); left.length; left = lost(start.id, true))
    linked.push(connect(start.id, left[0].id));
  for (let left = lost(end.id, false).filter(n => !isConditional(n)); left.length; left = lost(end.id, false).filter(n => !isConditional(n)))
    linked.push(connect(left.at(-1)!.id, end.id));
  const arriving = routes([...executionEdges(doc), ...linked]).incoming;
  return {
    ...doc,
    ...(generatedEndpoints.length && { generatedEndpoints }),
    nodes: [...(drawnStart ? [] : [start]), ...doc.nodes.map(node => {
      const several = (arriving.get(node.id)?.length ?? 0) > 1;
      return {
        ...node,
        ...(loops.has(node.id) && !endless.has(node.id) && (node.max_visits ?? 0) < 2 && { max_visits: 5 }),
        // Several lines into a step wait for each other. The runner does not wait for one that can only come back around.
        ...(several && !node.join && inner.includes(node) && { join: 'all' as const }),
      };
    }), ...(drawnEnd ? [] : [end])],
    edges: [...doc.edges, ...linked],
  };
}
