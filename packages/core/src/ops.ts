import { checkedMakes } from './cards.ts';
import { checkedControl, checkedPresets, controlSays } from './controls.ts';
import { checkedFiles } from './files.ts';
import type { AppLocale } from './locale.ts';
import { tr } from './messages.ts';
import { LINK_STATES, type Flow, type FlowDoc, type FlowEdge, type FlowNode, type Op, type Port } from './types.ts';

export const DEFAULT_NODE: Omit<FlowNode, 'id'> = {
  kind: 'draft', title: '', body: '', parent: null, order: 0, x: 0, y: 0, pinned: false,
};

const optionalNodeFields = [
  'room', 'fixed', 'role', 'titleLiteral', 'roleLiteral', 'basis', 'stageRef', 'displayTitle', 'answer', 'files', 'control', 'color', 'style', 'inputs', 'outputs', 'gate', 'group', 'link', 'collapsed', 'w', 'h',
  'agent', 'model', 'effort', 'skills', 'output_schema', 'makes', 'each', 'part', 'promptResult', 'tools_allow', 'tools_deny', 'retry_max', 'timeout_s',
  'run', 'effects', 'rule', 'outcomes', 'savedOutputConditions', 'join', 'max_visits', 'show',
] as const satisfies readonly (keyof FlowNode)[];
const optionalEdgeText = ['source_port', 'target_port', 'when', 'type', 'description', 'relation'] as const;
const optionalEdgeFields = [...optionalEdgeText, 'style', 'source_inner', 'target_inner', 'bend', 'branchRef', 'labelLiteral', 'splice'] as const;

function conditionsForOutputs(saved: NonNullable<FlowNode['savedOutputConditions']>, outputs: FlowNode['outputs']) {
  const ids = new Set(Array.isArray(outputs) ? outputs.map(port => port?.id) : []);
  return Object.fromEntries(Object.entries(saved).map(([kind, ports]) =>
    [kind, ports.filter(port => ids.has(port.id)).map(({ id, when }) => ({ id, when }))]));
}

export function normalizeNode(n: Partial<FlowNode> & { id: string }): FlowNode {
  const node = { ...DEFAULT_NODE, ...n };
  if (node.room !== undefined) {
    if (!Array.isArray(node.room) || Array.from(node.room).some(item => !item || typeof item !== 'object' ||
        typeof item.id !== 'string' || !item.id.trim() || !Number.isFinite(item.x) || !Number.isFinite(item.y))) {
      throw new OpError('room에는 항목 ID와 유한한 x, y 좌표가 필요합니다.');
    }
    node.room = node.room.map(({ id, x, y }) => ({ id, x, y }));
  }
  if (node.makes !== undefined && node.makes !== null) {
    node.makes = checkedMakes(node.makes);
    if (!node.makes) throw new OpError('makes에는 kind가 필요하고, 이미지, 카드, 영상이면 ratio와 engine도 필요합니다. 이미지는 엔진 없이 만들 수 없습니다.');
  }
  if (node.files !== undefined && node.files !== null) {
    node.files = checkedFiles(node.files);
    if (!node.files) throw new OpError('files에는 이 서버가 받은 파일만 20개까지 넣을 수 있습니다.');
    if (!node.files.length) delete node.files;
  }
  if (node.control !== undefined && node.control !== null) {
    node.control = checkedControl(node.control);
    if (!node.control) throw new OpError('control은 pick(options), scale(min, max) 또는 file이어야 합니다.');
    if (node.answer !== undefined && (node.control.kind === 'pick' || node.control.kind === 'scale')) node.answer = controlSays(node.control);
  }
  if (node.link !== undefined && node.link !== null) {
    const { flow, state } = node.link;
    if (typeof flow !== 'string' || !flow.trim()) throw new OpError('link에는 링크할 보드의 ID가 flow로 필요합니다.');
    if (node.kind !== 'group') throw new OpError('보드 링크(link)는 그룹에만 둘 수 있습니다.');
    node.link = { flow, ...(LINK_STATES.includes(state!) && { state }) };
  }
  if (node.savedOutputConditions !== undefined && node.savedOutputConditions !== null) {
    const saved = node.savedOutputConditions;
    if (typeof saved !== 'object' || Array.isArray(saved) || Object.entries(saved).some(([kind, ports]) =>
      (kind !== 'approval' && kind !== 'decision') || !Array.isArray(ports) ||
      Array.from(ports).some(port => !port || typeof port.id !== 'string' || !port.id ||
        typeof port.when !== 'string' || !port.when) || new Set(ports.map(port => port.id)).size !== ports.length
    )) throw new OpError('저장된 출력 조건에는 고유한 포트 ID와 조건값이 필요합니다.');
    node.savedOutputConditions = conditionsForOutputs(saved, node.outputs);
  }
  if (typeof node.model === 'string') node.model = node.model.trim();
  if (typeof node.effort === 'string') node.effort = node.effort.trim();
  if (Array.isArray(node.skills)) node.skills = [...new Set(node.skills.map((name) =>
    typeof name === 'string' ? name.trim() : name))];
  return node;
}

export function normalizeEdge(e: Partial<FlowEdge> & { id: string; source: string; target: string }): FlowEdge {
  return { label: '', ...e } as FlowEdge;
}

function clearEmptyEdgeText(edge: FlowEdge) {
  for (const field of optionalEdgeText) if (edge[field] === '') delete edge[field];
  return edge;
}

export class OpError extends Error {
  readonly #source: string;
  readonly #values: (string | number)[];

  constructor(message?: string, options?: ErrorOptions);
  constructor(message: string, source: string, ...values: (string | number)[]);
  constructor(message?: string, sourceOrOptions?: string | ErrorOptions, ...values: (string | number)[]) {
    super(message, typeof sourceOrOptions === 'object' ? sourceOrOptions : undefined);
    this.#source = typeof sourceOrOptions === 'string' ? sourceOrOptions : this.message;
    this.#values = values;
  }

  /** Translate when displaying the error, keeping the original message for existing consumers. */
  messageFor(locale: AppLocale): string {
    return tr(locale, this.#source, ...this.#values);
  }
}

function checkGroup(nodes: Map<string, FlowNode>, node: FlowNode, where: string) {
  const seen = new Set([node.id]);
  let id = node.group;
  while (id != null) {
    if (seen.has(id)) throw new OpError(`${where}: group cycle at ${id}`, '{0}: 그룹 {1}에서 소속 관계가 순환합니다.', where, id);
    seen.add(id);
    const group = nodes.get(id);
    if (group?.kind !== 'group') throw new OpError(`${where}: group ${id} must be a group node`, '{0}: {1}은 그룹 노드여야 합니다.', where, id);
    if (group.link) throw new OpError(`${where}: group ${id} quotes another board and takes no nodes`, '{0}: 다른 보드를 링크한 그룹 {1}에는 노드를 넣을 수 없습니다.', where, id);
    id = group.group;
  }
}

function clearPortReferences(ports: Port[] | undefined, id: string) {
  if (!ports?.some(port => port.assignee === id || port.candidate === id || port.reference === id)) return ports;
  return ports.map(port => {
    const next = { ...port };
    for (const key of ['assignee', 'candidate', 'reference'] as const) {
      if (next[key] === id) delete next[key];
    }
    return next;
  });
}

function liftGroupMembers(nodes: Map<string, FlowNode>, group: FlowNode) {
  for (const node of nodes.values()) {
    if (node.group !== group.id) continue;
    if (group.group == null) delete node.group;
    else node.group = group.group;
    node.x += group.x;
    node.y += group.y;
  }
}

function dropMembers(nodes: Map<string, FlowNode>, edges: Map<string, FlowEdge>, id: string) {
  const gone = new Set([id]);
  for (const at of gone) for (const node of nodes.values()) if (node.group === at) gone.add(node.id);
  for (const at of gone) nodes.delete(at);
  for (const [key, edge] of edges) if (gone.has(edge.source) || gone.has(edge.target)) edges.delete(key);
}

/**
 * 연산 목록을 문서에 적용한 새 문서를 돌려준다(입력은 바꾸지 않는다).
 * 실패하면 OpError를 던지고 아무것도 적용하지 않는다.
 * - node.delete는 그 노드에 닿은 선을 함께 지우고, 자식의 parent를 지운 노드의 parent로 올린다.
 * - 존재하지 않는 대상, 중복 ID, 끊어진 선은 오류다.
 */
export function applyOps(doc: FlowDoc, ops: Op[]): FlowDoc {
  const nodes = new Map(doc.nodes.map((n) => [n.id, { ...n }]));
  const edges = new Map(doc.edges.map((e) => [e.id, { ...e }]));
  const flow: Flow = { ...doc.flow };
  for (const [i, o] of ops.entries()) {
    const where = `op[${i}] ${o.op}`;
    switch (o.op) {
      case 'node.add': {
        if (!o.node?.id) throw new OpError(`${where}: node.id required`, '{0}: node.id가 필요합니다.', where);
        if (nodes.has(o.node.id)) throw new OpError(`${where}: node ${o.node.id} exists`, '{0}: 노드 {1}이 이미 있습니다.', where, o.node.id);
        const node = normalizeNode(o.node);
        checkGroup(nodes, node, where);
        nodes.set(node.id, node);
        break;
      }
      case 'node.update': {
        const n = nodes.get(o.id);
        if (!n) throw new OpError(`${where}: node ${o.id} not found`, '{0}: 노드 {1}을 찾을 수 없습니다.', where, o.id);
        const patch = { ...n, ...o.set, id: n.id } as FlowNode;
        for (const field of optionalNodeFields) if (o.set[field] === null) delete patch[field];
        if (n.titleLiteral === false && !n.stageRef && 'title' in o.set && !('titleLiteral' in o.set)) patch.titleLiteral = true;
        // Once the user authors any content, removing the source must leave the result alone.
        if (n.promptResult && Object.keys(o.set).some(key => !['x','y','w','h','pinned','fixed','order','promptResult'].includes(key))) delete patch.promptResult;
        const next = normalizeNode(patch);
        // A reused port ID must not inherit an archive from before that socket existed.
        // Undo supplies the original archive explicitly together with the restored sockets.
        if ('outputs' in o.set && !('savedOutputConditions' in o.set) && next.savedOutputConditions)
          next.savedOutputConditions = conditionsForOutputs(next.savedOutputConditions, n.outputs);
        if (next.group !== n.group) checkGroup(nodes, next, where);
        if (next.link && next.link.flow !== n.link?.flow && [...nodes.values()].some((m) => m.group === n.id)) throw new OpError(`${where}: group ${o.id} holds nodes and cannot quote a board`, '{0}: 노드가 들어 있는 그룹 {1}에는 보드를 링크할 수 없습니다.', where, o.id);
        if (n.kind === 'group' && next.kind !== 'group') liftGroupMembers(nodes, n);
        nodes.set(o.id, next);
        break;
      }
      case 'node.delete': {
        const n = nodes.get(o.id);
        if (!n) throw new OpError(`${where}: node ${o.id} not found`, '{0}: 노드 {1}을 찾을 수 없습니다.', where, o.id);
        nodes.delete(o.id);
        // What a quotation shows goes with it. It belongs to the other board.
        if (n.link) dropMembers(nodes, edges, n.id);
        else if (n.kind === 'group') liftGroupMembers(nodes, n);
        for (const m of nodes.values()) {
          if (m.parent === o.id) m.parent = n.parent;
          if (m.basis?.includes(o.id)) m.basis = m.basis.filter(id => id !== o.id);
          for (const side of ['inputs', 'outputs'] as const) {
            const ports = clearPortReferences(m[side], o.id);
            if (ports !== m[side]) m[side] = ports;
          }
        }
        for (const [eid, e] of edges) if (e.source === o.id || e.target === o.id) edges.delete(eid);
        break;
      }
      case 'edge.add': {
        const e = o.edge;
        if (!e?.id) throw new OpError(`${where}: edge.id required`, '{0}: edge.id가 필요합니다.', where);
        if (edges.has(e.id)) throw new OpError(`${where}: edge ${e.id} exists`, '{0}: 연결선 {1}이 이미 있습니다.', where, e.id);
        if (!nodes.has(e.source) || !nodes.has(e.target)) throw new OpError(`${where}: edge endpoints must exist`, '{0}: 연결선 양 끝의 노드가 모두 필요합니다.', where);
        edges.set(e.id, clearEmptyEdgeText(normalizeEdge(e)));
        break;
      }
      case 'edge.update': {
        const e = edges.get(o.id);
        if (!e) throw new OpError(`${where}: edge ${o.id} not found`, '{0}: 연결선 {1}을 찾을 수 없습니다.', where, o.id);
        const next = { ...e, ...o.set, id: e.id } as FlowEdge;
        for (const field of optionalEdgeFields) if (o.set[field] === null) delete next[field];
        if (!nodes.has(next.source) || !nodes.has(next.target)) throw new OpError(`${where}: edge endpoints must exist`, '{0}: 연결선 양 끝의 노드가 모두 필요합니다.', where);
        edges.set(o.id, clearEmptyEdgeText(next));
        break;
      }
      case 'edge.delete': {
        if (!edges.delete(o.id)) throw new OpError(`${where}: edge ${o.id} not found`, '{0}: 연결선 {1}을 찾을 수 없습니다.', where, o.id);
        break;
      }
      case 'flow.update': {
        if (o.set.title !== undefined) flow.title = String(o.set.title);
        if (o.set.layout !== undefined) flow.layout = o.set.layout;
        const update = <K extends 'theme' | 'canvas' | 'goal' | 'styles' | 'edge_types' | 'arrange' | 'mode' | 'boardMaps'>(key: K, value: Flow[K] | null) => {
          if (value === null) delete flow[key];
          else if (value !== undefined) flow[key] = value;
        };
        if (o.set.presets === null) delete flow.presets;
        else if (o.set.presets !== undefined) { const presets = checkedPresets(o.set.presets); if (!presets) throw new OpError('presets에는 이름과 값이 필요합니다.'); flow.presets = presets; }
        for (const key of ['theme', 'canvas', 'goal', 'styles', 'edge_types', 'arrange', 'mode', 'boardMaps'] as const) update(key, o.set[key]);
        if (o.set.mode === 'concept') flow.brainstorm = true;
        else if (o.set.mode !== undefined) delete flow.brainstorm;
        break;
      }
      default:
        throw new OpError(`${where}: unknown op`, '{0}: 알 수 없는 연산입니다.', where);
    }
  }
  for (const n of nodes.values()) if (n.parent && !nodes.has(n.parent)) n.parent = null;
  return { flow, nodes: [...nodes.values()], edges: [...edges.values()] };
}

/** 짧은 무작위 ID. 서버·웹·에이전트 모두 쓴다. */
export function newId(prefix = 'n'): string {
  const a = new Uint8Array(6);
  globalThis.crypto.getRandomValues(a);
  return prefix + '_' + Array.from(a, (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 9);
}
