import { ui } from './i18n.ts';
import {isBrainCanvas} from '@aflow/core';
import { IMPLICIT_INPUT, IMPLICIT_OUTPUT, newId, type FlowDoc, type FlowEdge, type FlowNode, type JsonSchema, type Op, type Port } from '@aflow/core';

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseObject(value: string): Record<string, unknown> {
  let parsed: unknown;
  try { parsed = JSON.parse(value); }
  catch { throw new Error(ui('JSON 형식을 확인해 주세요.')); }
  if (!isObject(parsed)) throw new Error(ui('중괄호로 감싼 JSON 객체를 입력해 주세요.'));
  return parsed;
}

const schemaTypes = new Set(['object', 'array', 'string', 'number', 'integer', 'boolean', 'null']);

function verifySchema(value: unknown, path: string): asserts value is JsonSchema {
  if (!isObject(value)) throw new Error(ui('{0}에는 JSON 객체가 필요합니다.', path));
  const { type, required, properties, items, description } = value;
  if (type !== undefined) {
    const types = Array.isArray(type) ? type : [type];
    if (!types.length || types.some((name) => typeof name !== 'string' || !schemaTypes.has(name))) {
      throw new Error(ui('{0}.type에 유효한 자료형을 입력해 주세요.', path));
    }
  }
  if (required !== undefined && (!Array.isArray(required) || required.some((entry) => typeof entry !== 'string'))) {
    throw new Error(ui('{0}.required에는 이름 목록이 필요합니다.', path));
  }
  if (properties !== undefined) {
    if (!isObject(properties)) throw new Error(ui('{0}.properties에는 JSON 객체가 필요합니다.', path));
    for (const [key, child] of Object.entries(properties)) verifySchema(child, `${path}.properties.${key}`);
  }
  if (items !== undefined) verifySchema(items, `${path}.items`);
  if (value.enum !== undefined && !Array.isArray(value.enum)) throw new Error(ui('{0}.enum에는 값 목록이 필요합니다.', path));
  if (description !== undefined && typeof description !== 'string') throw new Error(ui('{0}.description에는 문자열이 필요합니다.', path));
}

export function parseSchema(value: string): JsonSchema {
  const schema: unknown = value.trim() ? parseObject(value) : {};
  verifySchema(schema, '$');
  return schema;
}

export function parseArgv(value: string) {
  if (!value.trim()) return [];
  const args = value.replace(/\r\n/g, '\n').split('\n');
  if (args.at(-1) === '') args.pop();
  return args;
}

export const parseLines = (value: string) => value.split('\n').map((line) => line.trim()).filter(Boolean);
export const json = (value: unknown) => JSON.stringify(value, null, 2) ?? '';

type PortList = 'inputs' | 'outputs';
type Endpoint = 'source' | 'target';

export function endpointPortList(node: FlowNode | undefined, other: FlowNode | undefined, endpoint: Endpoint, face?:boolean): PortList {
  const inside = node?.kind === 'group' && (face??(other?.group === node.id));
  return (endpoint === 'source') === inside ? 'inputs' : 'outputs';
}

export function implicitPort(list: PortList): Port {
  return list === 'inputs' ? { id: IMPLICIT_INPUT, label: '기본 입력' } : { id: IMPLICIT_OUTPUT, label: '기본 출력' };
}

export function portListOps(
  doc: FlowDoc,
  node: FlowNode,
  list: PortList,
  next: Port[],
  resultPorts?: ReadonlyMap<string, string>,
): Op[] {
  const previous = node[list] ?? [];
  const implicit = implicitPort(list).id;
  const previousDefault = previous[0]?.id ?? implicit;
  const nextDefault = next[0]?.id ?? implicit;
  const nextIds = new Set(next.map((port) => port.id));
  const previousIds = new Set(previous.map(port => port.id));
  const removed = new Set([...previousIds].filter(id => !nextIds.has(id)));
  const ops: Op[] = next === previous ? [] : [{ op: 'node.update', id: node.id, set: { [list]: next } }];
  const nodes = new Map(doc.nodes.map((item) => [item.id, item]));

  for (const edge of doc.edges) {
    const set: Partial<FlowEdge> = {};
    let deleteEdge = false;
    for (const endpoint of ['source', 'target'] as const) {
      if (edge[endpoint] !== node.id) continue;
      const other = nodes.get(endpoint === 'source' ? edge.target : edge.source);
      if (endpointPortList(node, other, endpoint,isBrainCanvas(doc)?edge[endpoint==='source'?'source_inner':'target_inner']:undefined) !== list) continue;
      const key = endpoint === 'source' ? 'source_port' : 'target_port';
      const attached = edge[key] ?? previousDefault;
      // An explicit socket attachment survives outcome edits while its socket still exists.
      const explicit = edge[key] !== undefined && previousIds.has(attached) && !removed.has(attached);
      const resultPort = endpoint === 'source' && edge.when && !explicit ? resultPorts?.get(edge.when) : undefined;
      let nextPort = attached;
      if (resultPort) nextPort = resultPort;
      else if (removed.has(attached)) deleteEdge = true;
      // Materialize the implicit port when the first explicit port is added.
      else if (!previous.length && attached === implicit) nextPort = nextDefault;

      const current = resultPort ? edge[key] : (edge[key] ?? nextDefault);
      if (nextPort !== current) set[key] = nextPort;
    }
    if (deleteEdge && isBrainCanvas(doc)) return [];
    if (deleteEdge) ops.push({ op: 'edge.delete', id: edge.id });
    else if (Object.keys(set).length) ops.push({ op: 'edge.update', id: edge.id, set });
  }
  return ops;
}

export function resultPortOps(doc: FlowDoc, node: FlowNode, outcomes: readonly string[]): Op[] {
  const previous = node.outputs ?? [];
  const next = [...previous];
  const resultPorts = new Map<string, string>();
  for (const when of new Set(outcomes.filter(Boolean))) {
    const port = previous.find((item) => item.when === when);
    if (port) {
      resultPorts.set(when, port.id);
    } else {
      const label = node.kind === 'approval' ? (when === 'approved' ? ui('승인') : ui('거절')) : when;
      const id = newId('p');
      next.push({ id, label, when });
      resultPorts.set(when, id);
    }
  }
  if (!resultPorts.size) return [];
  return portListOps(doc, node, 'outputs', next.length === previous.length ? previous : next, resultPorts);
}

export function deleteEdgeTypeOps(doc: FlowDoc, typeId: string): Op[] {
  const ops: Op[] = [{
    op: 'flow.update',
    set: { edge_types: doc.flow.edge_types?.filter(({ id }) => id !== typeId) ?? [] },
  }];
  // Edge patches use an empty string for the untyped selection, which survives JSON transport.
  for (const edge of doc.edges) {
    if (edge.type === typeId) ops.push({ op: 'edge.update', id: edge.id, set: { type: '' } });
  }
  return ops;
}
