import { ui } from './i18n.ts';
import { newId, type FlowDoc, type FlowEdge, type FlowNode, type Op, type Port } from '@aflow/core';
import { edgePort, isNamed, nodeIndex, portsOf } from './diagram.ts';
import { endpointPortList, implicitPort, portListOps } from './field-values.ts';

export type PortList = 'inputs' | 'outputs';
type Endpoint = 'source' | 'target';
export type PortCommand = { ops: Op[]; id?: string; error?: never } | { error: string; ops?: never; id?: never };
export type PortChange =
  | { kind: 'add' }
  | { kind: 'rename'; id: string; label: string }
  | { kind: 'move'; id: string; by: number }
  | { kind: 'remove'; id: string; replacement?: string }
  /** Takes back a socket that was just added. */
  | { kind: 'cancel'; id: string };

const endpoints = ['source', 'target'] as const;
const portKey = (end: Endpoint) => end === 'source' ? 'source_port' : 'target_port';
const word = { inputs: '입력', outputs: '출력' };

export function editorPorts(node: FlowNode, list: PortList): Port[] {
  return node[list]?.length ? node[list] : [implicitPort(list)];
}

/** Line ends that use one socket, on either face of a group. */
export function portAttachments(doc: FlowDoc, node: FlowNode, list: PortList, portId: string): { edge: FlowEdge; end: Endpoint; face: 'inner' | 'outer' }[] {
  const nodes = nodeIndex(doc);
  return doc.edges.flatMap((edge) => endpoints.flatMap((end) => {
    if (edge[end] !== node.id) return [];
    const port = edgePort(doc, edge, end), peer = nodes.get(edge[end === 'source' ? 'target' : 'source']);
    return port.id === portId && endpointPortList(node, peer, end, port.inner) === list ? [{ edge, end, face: port.inner ? 'inner' : 'outer' }] : [];
  }));
}

const branching = (node: FlowNode, list: PortList) => list === 'outputs' && (node.kind === 'decision' || node.kind === 'approval');
const inheritedCondition = (node: FlowNode, port: Port) => branching(node, 'outputs') ? port.when || undefined : undefined;

/** A socket that says nothing the node would not have without it. */
const bare = ({ id, label, ...rest }: Port, list: PortList) => id === implicitPort(list).id && !isNamed({ label }) && Object.values(rest).every((value) => !value);

/** Nothing declared here, or only what the add button leaves behind when its socket gets no name. */
export const unstated = (node: FlowNode, list: PortList) => !node[list]?.length || (node[list].length === 1 && !!node[list][0].label && bare(node[list][0], list));

/** Whether the sockets, or one of them, are still as an edit left them. On a shared board someone else can change them meanwhile. */
export const asWritten = (doc: FlowDoc, nodeId: string, list: PortList, ops: readonly Op[], portId?: string) => {
  const written = ops.findLast((op) => op.op === 'node.update' && op.id === nodeId && list in op.set);
  const text = (ports?: Port[] | null) => JSON.stringify(portId === undefined ? ports : ports?.find(({ id }) => id === portId));
  return written?.op === 'node.update' && text(written.set[list]) === text(nodeIndex(doc).get(nodeId)?.[list]);
};

export function changePort(doc: FlowDoc, nodeId: string, list: PortList, change: PortChange): PortCommand {
  const node = nodeIndex(doc).get(nodeId);
  if (!node) return { error: '이 항목이 보드에 없습니다.' };
  const ports = editorPorts(node, list);
  if (new Set(ports.map(({ id }) => id)).size !== ports.length) return { error: '이 방향에 같은 ID의 연결점이 있습니다.' };
  const decision = node.kind === 'decision' && list === 'outputs';
  const outcomes = (next: string[]): Op[] => decision ? [{ op: 'node.update', id: node.id, set: { outcomes: next } }] : [];

  if (change.kind === 'add') {
    // The first one names the socket the node already has, unless a line is using it.
    const spare = !node[list]?.length && !portAttachments(doc, node, list, ports[0].id).length;
    const kept = spare ? [] : node[list]?.length ? ports : [{ ...ports[0], label: word[list] + ' 1', labelLiteral:false }];
    let number = kept.length + 1;
    const caption = (n:number) => decision ? ui('결과 {0}', n) : word[list] + ' ' + n;
    while (kept.some(({ label }) => label === caption(number)) || (decision && node.outcomes?.includes(caption(number)))) number += 1;
    const label = caption(number), port = { id: spare ? ports[0].id : newId('p'), label, ...(decision ? { when: label } : { labelLiteral:false }) };
    return { id: port.id, ops: [...portListOps(doc, node, list, [...kept, port]), ...outcomes([...node.outcomes ?? [], label])] };
  }

  const index = ports.findIndex(({ id }) => id === change.id);
  if (index < 0) return { error: '편집할 연결점이 없습니다.' };
  const port = ports[index], next = [...ports];
  if (change.kind === 'rename') {
    if (change.label === port.label && port.labelLiteral !== false) return { ops: [] };
    // The result of a decision is called what its socket says.
    const result = decision && !!change.label && !!port.when && (port.when === port.label || port.outcomeLabel);
    const literal = !!change.label.trim() && !isNamed({ label:change.label });
    const { labelLiteral, outcomeLabel, ...fields } = port;
    next[index] = { ...fields, label: change.label, ...(literal && { labelLiteral:true }), ...(result && { when: change.label }) };
    return { ops: [{ op: 'node.update', id: node.id, set: { [list]: next } }, ...(result ? [
      ...outcomes((node.outcomes ?? []).map((value) => value === port.when ? change.label : value)),
      ...doc.edges.flatMap((edge): Op[] => edge.source === node.id && edge.when === port.when ? [{ op: 'edge.update', id: edge.id, set: { when: change.label } }] : []),
    ] : [])] };
  }
  if (change.kind === 'move') {
    const to = index + change.by;
    if (to < 0 || to >= next.length) return { error: '이 방향으로 더 이동할 수 없습니다.' };
    next.splice(index, 1);
    next.splice(to, 0, port);
    return { ops: portListOps(doc, node, list, next) };
  }

  if (!node[list]?.length) return { ops: [] };
  if (change.kind === 'cancel') {
    if (portAttachments(doc, node, list, change.id).length) return { ops: [] };
    const taken = changePort(doc, nodeId, list, { kind: 'remove', id: change.id });
    const left = ports.filter(({ id }) => id !== change.id);
    // The socket that was there before goes back to being undeclared.
    return taken.ops && left.length === 1 && bare(left[0], list) ? { ops: [...taken.ops, { op: 'node.update', id: node.id, set: { [list]: [] } }] } : taken;
  }
  next.splice(index, 1);
  const attached = portAttachments(doc, node, list, port.id);
  if (change.replacement === undefined && inheritedCondition(node, port)) {
    // A result that no longer exists has nowhere to lead.
    return { ops: [...attached.map(({ edge }): Op => ({ op: 'edge.delete', id: edge.id })),
      ...(next.length || !attached.length ? portListOps({ ...doc, edges: doc.edges.filter((edge) => !attached.some((item) => item.edge === edge)) }, node, list, next)
        : [{ op: 'node.update' as const, id: node.id, set: { [list]: next } }]),
      ...outcomes((node.outcomes ?? []).filter((value) => value !== port.when))] };
  }
  if (!attached.length) return { ops: portListOps(doc, node, list, next) };

  // Lines move on to the socket beside it, so removing one never loses a connection.
  const remaining = next.length ? next : [implicitPort(list)];
  const replacement = change.replacement === undefined ? remaining[Math.max(0, index - 1)] : remaining.find(({ id }) => id === change.replacement);
  if (!replacement) return { error: '이 방향에서 선을 옮길 수 있는 연결점을 선택하세요.' };

  const ops: Op[] = [{ op: 'node.update', id: node.id, set: { [list]: next } }];
  const nextDefault = remaining[0].id;
  const route = (edge: FlowEdge, moved: readonly Endpoint[]) => JSON.stringify(endpoints.map((end) => {
    const at = edgePort(doc, edge, end);
    return [edge[end], moved.includes(end) ? replacement.id : at.id, at.inner];
  }).concat([[edge.when ?? '', edge.type ?? '', edge.relation ?? '']]));
  const taken = new Set(doc.edges.filter((edge) => !attached.some((item) => item.edge === edge)).map((edge) => route(edge, [])));
  for (const { edge, end } of attached) {
    const path = route(edge, [end]);
    if (taken.has(path)) { ops.push({ op: 'edge.delete', id: edge.id }); continue; }
    taken.add(path);
    const key = portKey(end);
    const set: Partial<FlowEdge> = {};
    if ((edge[key] ?? nextDefault) !== replacement.id) set[key] = replacement.id;
    if (end === 'source' && !edge.when) {
      const previousCondition = inheritedCondition(node, port);
      const nextCondition = inheritedCondition(node, replacement);
      if (previousCondition && previousCondition !== nextCondition) set.when = previousCondition;
      if (!previousCondition && nextCondition) {
        return { error: '조건 없는 선은 조건 없는 연결점으로 옮겨야 합니다.' };
      }
    }
    if (Object.keys(set).length) ops.push({ op: 'edge.update', id: edge.id, set });
  }
  return { ops };
}

/** Sockets a user may add on the canvas. Results of an approval are always the same two. */
export const canAddPort = (node: FlowNode, list: PortList) =>
  !['start', 'end', 'gate', 'note'].includes(node.kind) && !(node.kind === 'approval' && list === 'outputs' && portsOf(node, 'out').length > 1);
