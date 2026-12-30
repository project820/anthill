import type { FlowEdge, Port } from './types.ts';

export interface SubmarineGraphNodeInput {
  id: string;
  title: string;
  kind: string;
  group?: string | null;
  body?: string;
  displayTitle?: string;
  aliases?: readonly string[];
  each?: boolean;
  inputs?: readonly Pick<Port, 'id' | 'schema' | 'when'>[];
  outputs?: readonly Pick<Port, 'id' | 'schema' | 'when'>[];
}

type LineFields = Pick<FlowEdge, 'label' | 'when' | 'source_port' | 'target_port' | 'branchRef' | 'description' | 'splice' | 'relation' | 'type' | 'source_inner' | 'target_inner' | 'path'>;
export type SubmarineGraphEdge = Pick<FlowEdge, 'id' | 'source' | 'target'> & Partial<LineFields>;
type EdgeInput = Pick<SubmarineGraphEdge, 'id'> & Partial<SubmarineGraphEdge>;
type NodeDetails = Pick<SubmarineGraphNodeInput, 'id' | 'title' | 'kind' | 'group' | 'body'>;

export interface SubmarineGraphNode extends NodeDetails {
  readonly in: readonly SubmarineGraphEdge[];
  readonly out: readonly SubmarineGraphEdge[];
}

interface GraphInput {
  nodes: readonly SubmarineGraphNodeInput[];
  edges?: readonly EdgeInput[];
}

export interface SubmarineGraphFocus {
  node: SubmarineGraphNode;
  before: readonly string[];
  after: readonly string[];
  group?: string;
  members: readonly string[];
  branch: boolean;
  merge: boolean;
  isolated: boolean;
  cyclic: boolean;
}

export type SubmarineInsert =
  | { kind: 'append' | 'insert' | 'choose'; edges: readonly SubmarineGraphEdge[] }
  | { kind: 'blocked'; edges: readonly SubmarineGraphEdge[]; reason: string };

interface NameHints { selected?: readonly string[]; near?: readonly string[] }
interface Mention { name: string; ids: readonly string[] }
interface Neighborhood {
  nodes: readonly NodeDetails[];
  edges: readonly SubmarineGraphEdge[];
  truncated: boolean;
}

export interface SubmarineGraph {
  readonly nodes: ReadonlyMap<string, SubmarineGraphNode>;
  readonly edges: ReadonlyMap<string, SubmarineGraphEdge>;
  readonly groups: ReadonlyMap<string, readonly string[]>;
  readonly order: readonly string[];
  readonly starts: readonly string[];
  readonly ends: readonly string[];
  readonly isolated: readonly string[];
  readonly branches: readonly string[];
  readonly merges: readonly string[];
  lookup(name: string, hints?: NameHints): readonly string[];
  /** Literal name or alias, without punctuation or Korean particle elision. */
  lookupLiteral(name: string): readonly string[];
  mentions(text: string): readonly Mention[];
  focus(id: string): SubmarineGraphFocus | undefined;
  direct(from: string, to: string): readonly SubmarineGraphEdge[];
  edgeCondition(id: string): string | undefined;
  path(from: string, to: string, options?: { nonEmpty?: boolean }): readonly SubmarineGraphEdge[] | null;
  neighborhood(ids: readonly string[], options?: { limit?: number; depth?: number }): Neighborhood;
  insertBetween(source: string, target: string, edgeId?: string): SubmarineInsert;
  insertAfter(source: string, options?: { branch?: boolean }): SubmarineInsert;
}

const NO_EDGES: readonly SubmarineGraphEdge[] = [];
const NO_IDS: readonly string[] = [];
const cache = new WeakMap<GraphInput['nodes'], WeakMap<NonNullable<GraphInput['edges']>, SubmarineGraph>>();
const nameKey = (text: string) => text.normalize('NFC').toLowerCase().replace(/[\s'"“”‘’,!?]|(?<!\d)\.|\.(?!\d)/g, '');
const literalKey = (text: string) => text.normalize('NFC').trim().toLowerCase();
const particle = /(?:으로부터|에게서|으로는|에서는|이라고|이랑|에서|에게|한테|으로|부터|까지|처럼|하고|보다|이며|이고|라고|은|는|이|가|을|를|에|도|만|와|과|랑|로)$/u;
const quotedName = /^(?:"([^"]+)"|'([^']+)'|“([^”]+)”|‘([^’]+)’)$/u;

function particleBase(key: string): string {
  const suffix = particle.exec(key)?.[0];
  if (!suffix) return key;
  const base = key.slice(0, -suffix.length);
  const last = base.charCodeAt(base.length - 1) - 0xAC00;
  // Use the final consonant only where Korean spelling determines the form.
  if (last < 0 || last > 0xD7A3 - 0xAC00) return base;
  const final = last % 28;
  if (['은', '이', '을', '과', '이랑', '이라고'].includes(suffix) && !final) return key;
  if (['는', '가', '를', '와', '랑', '라고'].includes(suffix) && final) return key;
  if (suffix === '으로' && (final === 0 || final === 8)) return key;
  if (suffix === '로' && final !== 0 && final !== 8) return key;
  return base;
}

/** Keep the paths that belong to a strongly connected component, including self-loops. */
function cyclicNodes(nodes: ReadonlyMap<string, SubmarineGraphNode>): ReadonlySet<string> {
  const seen = new Set<string>();
  const finished: string[] = [];
  for (const start of nodes.values()) {
    if (seen.has(start.id)) continue;
    seen.add(start.id);
    const stack = [{ node: start, next: 0 }];
    while (stack.length) {
      const item = stack[stack.length - 1];
      const edge = item.node.out[item.next++];
      if (!edge) {
        finished.push(item.node.id);
        stack.pop();
      } else if (!seen.has(edge.target)) {
        seen.add(edge.target);
        stack.push({ node: nodes.get(edge.target)!, next: 0 });
      }
    }
  }
  seen.clear();
  const result = new Set<string>();
  for (let i = finished.length - 1; i >= 0; i--) {
    const start = finished[i];
    if (seen.has(start)) continue;
    seen.add(start);
    const component = [start];
    for (const id of component) {
      for (const edge of nodes.get(id)!.in) {
        if (!seen.has(edge.source)) {
          seen.add(edge.source);
          component.push(edge.source);
        }
      }
    }
    if (component.length > 1 || nodes.get(start)!.out.some(edge => edge.target === start)) {
      for (const id of component) result.add(id);
    }
  }
  return result;
}

/** Input arrays are immutable board snapshots. Two stable arrays reuse the same local index. */
export function buildSubmarineGraph({ nodes, edges = NO_EDGES }: GraphInput): SubmarineGraph {
  let variants = cache.get(nodes);
  if (!variants) cache.set(nodes, variants = new WeakMap());
  const known = variants.get(edges);
  if (known) return known;
  const graph = indexBoard(nodes, edges);
  variants.set(edges, graph);
  return graph;
}

function indexBoard(inputNodes: GraphInput['nodes'], inputEdges: NonNullable<GraphInput['edges']>): SubmarineGraph {
  const details = new Map<string, NodeDetails>();
  const nodeInputs = new Map<string, SubmarineGraphNodeInput>();
  const nodes = new Map<string, NodeDetails & { in: SubmarineGraphEdge[]; out: SubmarineGraphEdge[] }>();
  const edges = new Map<string, SubmarineGraphEdge>();
  const groups = new Map<string, string[]>();
  const names = new Map<string, string[]>();
  const literals = new Map<string, string[]>();
  const forward = new Map<string, Map<string, SubmarineGraphEdge[]>>();
  const backward = new Map<string, Set<string>>();
  const broken = new Set<string>();
  let longest = 0;

  for (const input of inputNodes) {
    if (nodes.has(input.id)) continue;
    const { id, kind, group, body } = input;
    const title = input.displayTitle ?? input.title;
    const detail = { id, title, kind, ...(group != null && { group }), ...(body !== undefined && { body }) };
    details.set(id, detail);
    nodeInputs.set(id, input);
    nodes.set(id, { ...detail, in: [], out: [] });
    if (kind === 'group') groups.set(id, []);
    const labels = [title, ...(input.aliases ?? [])];
    for (const key of new Set(labels.map(literalKey).filter(Boolean))) {
      const ids = literals.get(key) ?? [];
      ids.push(id);
      literals.set(key, ids);
    }
    const keys = new Set(labels.map(nameKey));
    for (const key of keys) {
      if (!key) continue;
      const ids = names.get(key) ?? [];
      ids.push(id);
      names.set(key, ids);
      longest = Math.max(longest, key.length);
    }
  }
  for (const node of nodes.values()) {
    if (node.group != null) groups.get(node.group)?.push(node.id);
  }

  for (const input of inputEdges) {
    const { id, source, target } = input;
    if (!source || !target || !id || edges.has(id)) {
      if (source) broken.add(source);
      const prior = edges.get(id);
      if (prior) broken.add(prior.source);
      continue;
    }
    const edge = { ...input, source, target };
    edges.set(id, edge);
    const from = nodes.get(source), to = nodes.get(target);
    if (!from || !to) {
      if (from) broken.add(source);
      continue;
    }
    from.out.push(edge);
    to.in.push(edge);
    const successors = forward.get(source) ?? new Map<string, SubmarineGraphEdge[]>();
    const between = successors.get(target) ?? [];
    between.push(edge);
    successors.set(target, between);
    forward.set(source, successors);
    const predecessors = backward.get(target) ?? new Set<string>();
    predecessors.add(source);
    backward.set(target, predecessors);
  }

  const order = [...nodes.keys()];
  const rank = new Map(order.map((id, index) => [id, index]));
  const starts: string[] = [], ends: string[] = [], isolated: string[] = [];
  const branches: string[] = [], merges: string[] = [];
  for (const node of nodes.values()) {
    if (!node.in.length && !node.out.length) isolated.push(node.id);
    else if (!node.in.length) starts.push(node.id);
    else if (!node.out.length) ends.push(node.id);
    if (node.out.length > 1) branches.push(node.id);
    if (node.in.length > 1) merges.push(node.id);
  }
  const cyclic = cyclicNodes(nodes);
  const focused = new Map<string, SubmarineGraphFocus>();

  function named(key: string, exact = false): readonly string[] {
    const direct = names.get(key);
    const base = exact ? key : particleBase(key);
    const withParticle = base === key ? undefined : names.get(base);
    if (!direct) return withParticle ?? NO_IDS;
    if (!withParticle) return direct;
    return [...new Set([...direct, ...withParticle])].sort((a, b) => rank.get(a)! - rank.get(b)!);
  }

  function lookup(text: string, hints: NameHints = {}): readonly string[] {
    const quoted = quotedName.test(text.trim());
    let ids = named(nameKey(text), quoted);
    if (!ids.length && !quoted) ids = named(nameKey(text.replace(/\s+(?:메모|단계|항목)\s*$/u, '')));
    if (ids.length < 2) return ids;
    const selected = new Set(hints.selected);
    const chosen = ids.filter(id => selected.has(id));
    if (chosen.length) return chosen.length === 1 ? chosen : ids;
    const adjacent = new Set<string>();
    for (const id of hints.near ?? NO_IDS) {
      for (const neighbor of backward.get(id) ?? NO_IDS) adjacent.add(neighbor);
      for (const neighbor of forward.get(id)?.keys() ?? NO_IDS) adjacent.add(neighbor);
    }
    const neighbors = ids.filter(id => adjacent.has(id));
    return neighbors.length === 1 ? neighbors : ids;
  }

  function mentions(text: string): readonly Mention[] {
    const words = [...text.matchAll(/"[^"]+"|'[^']+'|“[^”]+”|‘[^’]+’|[^\s'"“”‘’,!?;:()[\]{}]+/gu)];
    const found: Mention[] = [];
    for (let i = 0; i < words.length; i++) {
      let key = '', best = i;
      let ids: readonly string[] = NO_IDS;
      for (let j = i; j < words.length; j++) {
        const word = words[j];
        const quoted = quotedName.test(word[0]);
        if (j > i && (quoted || !/^[\t\p{Zs}]+$/u.test(textBetween(words[j - 1], word, text)))) break;
        key += nameKey(word[0]);
        // Korean particles are at most four characters.
        if (key.length > longest + 4) break;
        const matches = named(key, quoted);
        if (matches.length) { ids = matches; best = j; }
        if (quoted) break;
      }
      if (ids.length) {
        const end = words[best];
        found.push({ name: text.slice(words[i].index, end.index! + end[0].length), ids });
        i = best;
      }
    }
    return found;
  }

  function focus(id: string): SubmarineGraphFocus | undefined {
    const prior = focused.get(id);
    if (prior) return prior;
    const node = nodes.get(id);
    if (!node) return;
    const before = [...(backward.get(id) ?? NO_IDS)];
    const after = [...(forward.get(id)?.keys() ?? NO_IDS)];
    const result: SubmarineGraphFocus = {
      node, before, after, ...(node.group != null && { group: node.group }), members: groups.get(id) ?? NO_IDS,
      branch: node.out.length > 1, merge: node.in.length > 1,
      isolated: !node.in.length && !node.out.length, cyclic: cyclic.has(id),
    };
    focused.set(id, result);
    return result;
  }

  function direct(from: string, to: string) { return forward.get(from)?.get(to) ?? NO_EDGES; }

  function edgeCondition(id: string): string | undefined {
    const edge = edges.get(id);
    if (!edge) return;
    if (edge.when) return edge.when;
    const source = nodeInputs.get(edge.source);
    if (source?.kind !== 'decision' && source?.kind !== 'approval') return;
    return (edge.source_port === undefined ? source.outputs?.[0] : source.outputs?.find(port => port.id === edge.source_port))?.when;
  }

  function path(from: string, to: string, options?: { nonEmpty?: boolean }): readonly SubmarineGraphEdge[] | null {
    if (!nodes.has(from) || !nodes.has(to)) return null;
    if (from === to && !options?.nonEmpty) return [];
    const previous = new Map<string, SubmarineGraphEdge | null>([[from, null]]);
    const pending = [from];
    for (const current of pending) {
      for (const [next, lines] of forward.get(current) ?? []) {
        if (next === to) {
          const route: SubmarineGraphEdge[] = [];
          for (let edge: SubmarineGraphEdge | null | undefined = lines[0]; edge; edge = previous.get(edge.source)) route.push(edge);
          return route.reverse();
        }
        if (previous.has(next)) continue;
        previous.set(next, lines[0]);
        pending.push(next);
      }
    }
    return null;
  }

  function neighborhood(ids: readonly string[], options?: { limit?: number; depth?: number }): Neighborhood {
    const limit = bounded(options?.limit, 60, 60);
    const depth = bounded(options?.depth, 2, 60);
    const pending: { id: string; distance: number }[] = [];
    const included = new Set<string>();
    let truncated = false;
    function visit(id: string, distance: number) {
      if (!nodes.has(id) || included.has(id)) return true;
      if (included.size >= limit || distance > depth) { truncated = true; return false; }
      included.add(id);
      pending.push({ id, distance });
      return true;
    }
    for (const id of ids) if (!visit(id, 0)) break;
    for (const { id, distance } of pending) {
      for (const prev of backward.get(id) ?? NO_IDS) if (!visit(prev, distance + 1)) break;
      for (const next of forward.get(id)?.keys() ?? NO_IDS) if (!visit(next, distance + 1)) break;
    }

    const lines: SubmarineGraphEdge[] = [];
    // Only edges between selected nodes belong to this summary, including parallel lines.
    for (const source of included) {
      const successors = forward.get(source);
      if (!successors) continue;
      for (const target of included) {
        const between = successors.get(target) ?? NO_EDGES;
        for (const edge of between) {
          if (lines.length === 120) return { nodes: [...included].map(id => details.get(id)!), edges: lines, truncated: true };
          lines.push(edge);
        }
      }
    }
    return { nodes: [...included].map(id => details.get(id)!), edges: lines, truncated };
  }

  function inspectLine(edge: SubmarineGraphEdge): SubmarineInsert {
    const source = nodes.get(edge.source)!, target = nodes.get(edge.target)!;
    if (source.id === target.id) return blocked('자기 자신으로 도는 선은 보드에서 직접 편집해 주세요.');
    if (source.kind === 'group' || target.kind === 'group' || (source.group ?? null) !== (target.group ?? null)) {
      return blocked('그룹을 통과하는 선은 보드에서 직접 편집해 주세요.');
    }
    if (nodeInputs.get(target.id)?.each) return blocked('목록을 받는 단계 앞은 보드에서 직접 편집해 주세요.');
    if (typedPort(nodeInputs.get(source.id)?.outputs, edge.source_port) || typedPort(nodeInputs.get(target.id)?.inputs, edge.target_port)) {
      return blocked('값 형식이 있는 연결점은 보드에서 직접 편집해 주세요.');
    }
    if (edge.when && source.kind !== 'decision' && source.kind !== 'approval') return blocked('조건이 붙은 선을 확인해 주세요.');
    if (edge.branchRef !== undefined || edge.description !== undefined || edge.splice !== undefined || edge.path !== undefined
      || edge.source_inner !== undefined || edge.target_inner !== undefined || (edge.relation !== undefined && edge.relation !== '자유')) {
      return blocked('의미가 지정된 선은 보드에서 직접 편집해 주세요.');
    }
    return { kind: 'insert', edges: [edge] };
  }

  function insertBetween(source: string, target: string, edgeId?: string): SubmarineInsert {
    const lines = direct(source, target);
    if (broken.has(source)) return blocked('끝점이 없는 선이 있습니다. 보드에서 연결을 확인해 주세요.');
    if (!lines.length) return blocked('두 노드를 그 방향으로 바로 잇는 선이 없습니다.');
    if (edgeId === undefined) return lines.length === 1 ? inspectLine(lines[0]) : { kind: 'choose', edges: lines };
    const edge = edges.get(edgeId);
    if (!edge || edge.source !== source || edge.target !== target) return blocked('고른 선의 방향이나 끝점이 바뀌었습니다. 다시 골라 주세요.');
    return inspectLine(edge);
  }

  function insertAfter(id: string, options?: { branch?: boolean }): SubmarineInsert {
    const node = nodes.get(id);
    if (!node) return blocked('보드에서 노드를 다시 골라 주세요.');
    if (broken.has(id)) return blocked('끝점이 없는 선이 있습니다. 보드에서 연결을 확인해 주세요.');
    if (node.kind === 'group') return blocked('그룹 안의 노드를 골라 주세요.');
    if (!options?.branch) {
      if (node.out.length > 1) return { kind: 'choose', edges: node.out };
      if (node.out.length === 1) return inspectLine(node.out[0]);
    }
    if (node.kind === 'decision' || node.kind === 'approval') return blocked('조건을 정할 선은 보드에서 직접 이어 주세요.');
    if (node.kind === 'end') return blocked('끝 노드 다음에는 선을 이을 수 없습니다.');
    if ((nodeInputs.get(id)?.outputs?.length ?? 0) > 1) return blocked('연결점이 여러 개입니다. 보드에서 직접 이어 주세요.');
    return { kind: 'append', edges: NO_EDGES };
  }

  return { nodes, edges, groups, order, starts, ends, isolated, branches, merges, lookup, lookupLiteral: (name) => literals.get(literalKey(name)) ?? NO_IDS, mentions, focus, direct, edgeCondition, path, neighborhood, insertBetween, insertAfter };
}

function textBetween(left: RegExpMatchArray, right: RegExpMatchArray, text: string) {
  return text.slice(left.index! + left[0].length, right.index);
}

function bounded(value: number | undefined, fallback: number, maximum: number) {
  return value !== undefined && Number.isFinite(value) ? Math.min(maximum, Math.max(0, Math.floor(value))) : fallback;
}

function typedPort(ports: SubmarineGraphNodeInput['inputs'], id?: string) {
  return (ports?.find(port => port.id === id) ?? ports?.[0])?.schema !== undefined;
}

function blocked(reason: string): SubmarineInsert { return { kind: 'blocked', edges: NO_EDGES, reason }; }
