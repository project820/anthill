import {
  IMPLICIT_INPUT, IMPLICIT_OUTPUT, type FlowDoc, type FlowEdge, type FlowNode, type JoinMode,
} from './types.ts';

export function isConditional(node?: FlowNode): boolean {
  return node?.kind === 'decision' || node?.kind === 'approval';
}

/** 그룹 안쪽에서 입력은 출발점, 출력은 도착점이다. */
export function endpointPorts(node: FlowNode | undefined, other: FlowNode | undefined, side: 'source' | 'target', face?:boolean) {
  const inside = node?.kind === 'group' && (face ?? (other?.group === node.id));
  const output = (side === 'source') !== inside;
  return {
    inside,
    ports: output ? node?.outputs : node?.inputs,
    implicit: output ? IMPLICIT_OUTPUT : IMPLICIT_INPUT,
  };
}

function withPorts(edge: FlowEdge, nodes: ReadonlyMap<string, FlowNode>): FlowEdge {
  const source = nodes.get(edge.source);
  const target = nodes.get(edge.target);
  const from = endpointPorts(source, target, 'source');
  const to = endpointPorts(target, source, 'target');
  const source_port = edge.source_port ?? from.ports?.[0]?.id ?? from.implicit;
  const target_port = edge.target_port ?? to.ports?.[0]?.id ?? to.implicit;
  const when = edge.when || (isConditional(source) ? from.ports?.find((port) => port.id === source_port)?.when : undefined);
  return { ...edge, source_port, target_port, when };
}

export function executionEdges(doc: FlowDoc): FlowEdge[] {
  const notes = new Set(doc.nodes.filter((node) => node.kind === 'note').map((node) => node.id));
  const edgeTypes = new Map(doc.flow.edge_types?.map((type) => [type.id, type]));
  return doc.edges.filter((edge) =>
    !notes.has(edge.source) && !notes.has(edge.target) &&
    (edge.type === undefined || edgeTypes.get(edge.type)?.exec !== false));
}

interface ProjectedEdge {
  edge: FlowEdge;
  origin: string;
}

function connect(from: ProjectedEdge, to: ProjectedEdge): ProjectedEdge {
  return {
    origin: from.origin,
    edge: {
      ...from.edge,
      id: `${from.edge.id}~${to.edge.id}`,
      target: to.edge.target,
      target_port: to.edge.target_port,
    },
  };
}

function incomingCounts(edges: ProjectedEdge[]) {
  const counts = new Map<string, number>();
  for (const { edge } of edges) counts.set(edge.target, (counts.get(edge.target) ?? 0) + 1);
  return counts;
}

/** 실행용 그래프를 만들고 검사 메시지가 가리킬 원래 선도 추적한다. */
export function projectExecution(doc: FlowDoc) {
  const nodes = new Map(doc.nodes.map((node) => [node.id, node]));
  let edges: ProjectedEdge[] = executionEdges(doc)
    .map((edge) => ({ edge: withPorts(edge, nodes), origin: edge.id }));
  const groups = new Map(doc.nodes.filter((node) => node.kind === 'group').map((node) => [node.id, node]));
  const subgroups = new Map<string, FlowNode[]>();
  for (const group of groups.values()) {
    if (group.group == null) continue;
    const siblings = subgroups.get(group.group) ?? [];
    siblings.push(group);
    subgroups.set(group.group, siblings);
  }
  const visited = new Set<string>();
  const entryJoins = new Map<string, JoinMode>();
  const applyJoin = (id: string, join: JoinMode, counts: ReadonlyMap<string, number>) => {
    const node = nodes.get(id);
    if (node && !node.join && (counts.get(id) ?? 0) >= 2) nodes.set(id, { ...node, join });
  };

  function flatten(group: FlowNode) {
    if (visited.has(group.id)) return;
    visited.add(group.id);
    for (const child of subgroups.get(group.id) ?? []) flatten(child);

    const members = new Set([...nodes.values()].filter((node) => node.group === group.id).map((node) => node.id));
    const incoming: ProjectedEdge[] = [];
    const entry: ProjectedEdge[] = [];
    const exit: ProjectedEdge[] = [];
    const outgoing: ProjectedEdge[] = [];
    const next: ProjectedEdge[] = [];
    for (const item of edges) {
      const { source, target } = item.edge;
      if (target === group.id) (members.has(source) ? exit : incoming).push(item);
      if (source === group.id) (members.has(target) ? entry : outgoing).push(item);
      // Direct node-to-node edges remain executable across any folder boundary.
      if (source !== group.id && target !== group.id) next.push(item);
    }

    const entryTargets = new Set(entry.map(({ edge }) => edge.target));
    const redirected = new Map<ProjectedEdge, ProjectedEdge[]>();
    for (const from of incoming) {
      const matches = entry
        .filter((to) => from.edge.target_port === to.edge.source_port)
        .map((to) => connect(from, to));
      if (from.edge.source === group.id) redirected.set(from, matches);
      else next.push(...matches);
    }
    for (const to of outgoing) {
      for (const from of exit) {
        if (from.edge.target_port !== to.edge.source_port) continue;
        // A group-to-itself edge feeds the matching entry on its outgoing side.
        for (const destination of redirected.get(to) ?? [to]) next.push(connect(from, destination));
      }
    }
    edges = next;
    nodes.delete(group.id);
    for (const id of members) {
      const node = nodes.get(id);
      if (node) nodes.set(id, { ...node, group: group.group });
    }

    const counts = incomingCounts(edges);
    for (const id of entryTargets) {
      const join = group.join ?? 'any';
      entryJoins.set(id, join);
      applyJoin(id, join, counts);
    }
  }

  for (const group of groups.values()) flatten(group);
  const counts = incomingCounts(edges);
  for (const [id, join] of entryJoins) applyJoin(id, join, counts);
  return {
    doc: {
      flow: doc.flow,
      nodes: [...nodes.values()].map(({ room, savedOutputConditions, ...node }): FlowNode =>
        node.kind === 'gate' ? { ...node, join: node.gate === 'and' ? 'all' : 'any' } : node),
      edges: edges.map(({ edge }) => edge),
    },
    origins: new Map(edges.map(({ edge, origin }) => [edge, origin])),
  };
}

export function executableDoc(doc: FlowDoc): FlowDoc {
  return projectExecution(doc).doc;
}
