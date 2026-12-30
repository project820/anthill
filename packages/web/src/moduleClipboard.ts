import { copyIdeaText, linkNode, newId, quotedBoards, type FlowDoc, type FlowEdge, type FlowNode, type Op, type Port, type ReadBoard } from '@aflow/core';
import { measure } from './diagram.ts';
import { freePlace } from './islands.ts';
import { endpointPortList, implicitPort } from './field-values.ts';

let clipboard: Pick<FlowDoc, 'nodes' | 'edges'> | undefined;

const portLists = ['inputs', 'outputs'] as const;
const nodeStyleFields = ['shape', 'fill', 'border', 'border_width', 'text', 'font_size', 'bold', 'italic',
  'underline', 'strike', 'align', 'shadow', 'width'] as const;
const edgeStyleFields = ['color', 'width', 'pattern', 'arrow'] as const;

function pick<T, K extends keyof T>(value: T, keys: readonly K[]): Pick<T, K> {
  const result = {} as Pick<T, K>;
  for (const key of keys) if (value[key] !== undefined) result[key] = value[key];
  return result;
}

export function hasModuleCopy(): boolean {
  return clipboard !== undefined;
}

/** The boards that the copy links. They have to be read before it is pasted. */
export const copiedLinks = (): string[] => clipboard ? quotedBoards(clipboard as FlowDoc) : [];

export function copyModule(doc: FlowDoc, id: string, privateIds: ReadonlySet<string>): boolean {
  const root = doc.nodes.find(node => node.id === id);
  if (doc.flow.mode !== 'concept' || root?.kind !== 'group') return false;

  const children = new Map<string, FlowNode[]>();
  for (const node of doc.nodes) {
    if (!node.group) continue;
    const siblings = children.get(node.group) ?? [];
    if (!children.has(node.group)) children.set(node.group, siblings);
    siblings.push(node);
  }
  const ordered = [root];
  const members = new Set([id]);
  // Parent frames must be added before their members, irrespective of document ordering.
  for (const node of ordered) {
    // A linked board is copied as a link. What stands in it belongs to the original.
    if (node.kind !== 'group' || node.link) continue;
    for (const child of children.get(node.id) ?? []) {
      if (members.has(child.id)) continue;
      members.add(child.id);
      ordered.push(child);
    }
  }

  const localRef = (ref?: string | null) => ref && members.has(ref) ? ref : undefined;
  const copyPort = (port: Port, privateSource: boolean): Port => {
    const assignee = localRef(port.assignee), candidate = localRef(port.candidate), reference = localRef(port.reference);
    return {
      ...pick(port, ['id', 'label', 'when']),
      ...(!privateSource && pick(port, ['description', 'schema', 'required'])),
      ...(assignee && { assignee }), ...(candidate && { candidate }), ...(reference && { reference }),
    };
  };

  const nodes = ordered.map((node): FlowNode => {
    const group = node === root ? undefined : localRef(node.group);
    const basis = node.basis?.filter(ref => members.has(ref));
    const privateSource = !!node.stageRef || privateIds.has(node.id);
    return {
      ...pick(node, ['id', 'kind', 'title', 'order', 'x', 'y', 'color', 'collapsed', 'w', 'h', 'role']),
      ...(!privateSource && pick(node, ['answer', 'files', 'control'])),
      pinned: false,
      body: privateSource ? '' : copyIdeaText(node.body),
      parent: node === root ? null : localRef(node.parent) ?? null,
      ...(group && { group }), ...(basis?.length && { basis }), ...(node.link && { link: { flow: node.link.flow } }),
      ...(node.style && { style: pick(node.style, nodeStyleFields) }),
      ...(node.inputs && { inputs: node.inputs.map(port => copyPort(port, privateSource)) }),
      ...(node.outputs && { outputs: node.outputs.map(port => copyPort(port, privateSource)) }),
    };
  });

  const typeStyles = new Map(doc.flow.edge_types?.map(type => [type.id, type.style]));
  const edges = doc.edges.filter(edge => members.has(edge.source) && members.has(edge.target)).map((edge): FlowEdge => {
    const inherited = edge.type ? typeStyles.get(edge.type) : undefined;
    return {
      ...pick(edge, ['id', 'source', 'target', 'label', 'source_port', 'target_port', 'source_inner', 'target_inner', 'when', 'relation']),
      ...(!edge.branchRef && !privateIds.has(edge.source) && !privateIds.has(edge.target) &&
        { description: edge.description === undefined ? undefined : copyIdeaText(edge.description) }),
      ...(edge.bend && { bend: { ...edge.bend } }),
      ...(inherited || edge.style ? { style: pick({ ...inherited, ...edge.style }, edgeStyleFields) } : {}),
    };
  });
  clipboard = structuredClone({ nodes, edges });
  return true;
}

/** read: the boards that are linked, so that each link gets the size it will be drawn in. */
export function pasteModule(doc: FlowDoc, center: { x: number; y: number }, read: ReadBoard = () => undefined): { id: string; ops: Op[] } | undefined {
  if (doc.flow.mode !== 'concept' || !clipboard || !Number.isFinite(center.x) || !Number.isFinite(center.y)) return;

  const { nodes, edges } = structuredClone(clipboard);
  for (const node of nodes) if (node.link && read(node.link.flow)) {
    const { title, w, h } = linkNode(doc, node, node.link.flow, read);
    Object.assign(node, { title, w, h });
  }
  const root = nodes[0];
  const size = measure({ flow: doc.flow, nodes, edges }).get(root.id)!;
  const { x, y } = freePlace(doc, null, { x: center.x - size.width / 2, y: center.y - size.height / 2 }, size);
  const originals = new Map(nodes.map(node => [node.id, node]));
  const used = new Set([doc.flow.id, ...doc.edges.map(edge => edge.id), ...edges.map(edge => edge.id)]);
  for (const node of [...doc.nodes, ...nodes]) {
    used.add(node.id);
    for (const list of portLists) for (const port of node[list] ?? []) used.add(port.id);
  }
  function fresh(prefix: string) {
    let id: string;
    do { id = newId(prefix); } while (used.has(id));
    used.add(id);
    return id;
  }
  const ids = new Map(nodes.map(node => [node.id, fresh(node.kind === 'group' ? 'g' : 'n')]));
  const ports = new Map<string, Record<(typeof portLists)[number], Map<string, string>>>();
  const order = doc.nodes.reduce((max, node) => Math.max(max, node.order), -1) + 1;
  const ops = nodes.map((node): Op => {
    const portIds = { inputs: new Map<string, string>(), outputs: new Map<string, string>() };
    ports.set(node.id, portIds);
    const copy = {
      ...node, id: ids.get(node.id)!, parent: ids.get(node.parent ?? '') ?? null,
      ...(node.group && { group: ids.get(node.group)! }),
      ...(node.basis && { basis: node.basis.map(ref => ids.get(ref)!) }),
    };
    if (node === root) Object.assign(copy, { x, y, order });
    for (const list of portLists) {
      const originalPorts = node[list];
      if (!originalPorts) continue;
      copy[list] = originalPorts.map(({ id, assignee, candidate, reference, ...port }) => {
        const next = fresh('p');
        portIds[list].set(id, next);
        return {
          ...port, id: next,
          ...(assignee && { assignee: ids.get(assignee)! }),
          ...(candidate && { candidate: ids.get(candidate)! }),
          ...(reference && { reference: ids.get(reference)! }),
        };
      });
    }
    return { op: 'node.add', node: copy };
  });

  function endpoint(node: string, peer: string, end: 'source' | 'target', port?: string, face?: boolean) {
    if (port === undefined) return;
    const list = endpointPortList(originals.get(node), originals.get(peer), end, face);
    const choices = ports.get(node)![list];
    if (!choices.size && port === implicitPort(list).id) return port;
    return choices.get(port);
  }
  for (const { source, target, source_port, target_port, ...edge } of edges) {
    const from = endpoint(source, target, 'source', source_port, edge.source_inner);
    const to = endpoint(target, source, 'target', target_port, edge.target_inner);
    ops.push({ op: 'edge.add', edge: {
      ...edge, id: fresh('e'), source: ids.get(source)!, target: ids.get(target)!,
      ...(from && { source_port: from }), ...(to && { target_port: to }),
    } });
  }
  return { id: ids.get(root.id)!, ops };
}
