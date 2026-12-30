import { tr } from './messages.ts';
import type { AppLocale } from './locale.ts';
import type { SubmarineGraph, SubmarineGraphEdge } from './submarineGraph.ts';

type Direction = 'before' | 'after';
type Target = { kind: 'node' | 'edge'; id: string };

export type SubmarineRef = { expected?: string } & (
  | { kind: 'id'; id: string }
  | { kind: 'name'; name: string }
  | { kind: 'pointed' | 'previous' | 'last-created'; index?: number }
  | { kind: 'ordinal'; index: number }
  | { kind: 'neighbor'; of: SubmarineRef; direction: Direction; distance?: number }
  | { kind: 'group'; of: SubmarineRef }
  | { kind: 'start' | 'end' }
);

interface BoardStamp { board?: string; rev?: number }

export interface SubmarineBindingScope extends BoardStamp {
  /** Display language only. References and board values keep their original form. */
  locale?: AppLocale;
  /** The snapshot on which a choice, pointer or interpretation was made. */
  at?: BoardStamp;
  pointed?: readonly string[];
  previous?: readonly string[];
  lastCreated?: readonly string[] | string;
  near?: readonly string[];
  choices?: readonly { number: number; target?: Target }[];
}

type NodeOption = { kind: 'node'; id: string; title: string; hint?: string };
type EdgeOption = { kind: 'edge'; id: string; title: string; source: string; target: string; condition?: string };
export type SubmarineBindingOption = NodeOption | EdgeOption;
type Unresolved = { kind: 'clarify' | 'blocked'; reason: string; options: readonly SubmarineBindingOption[] };
export type SubmarineBinding<T> = { kind: 'resolved'; value: T } | Unresolved;

const clarify = (reason: string, options: readonly SubmarineBindingOption[] = []): Unresolved => ({ kind: 'clarify', reason, options });
const blocked = (reason: string): Unresolved => ({ kind: 'blocked', reason, options: [] });

function stale(scope: SubmarineBindingScope): Unresolved | undefined {
  const at = scope.at;
  if ((at?.board !== undefined && at.board !== scope.board) || (at?.rev !== undefined && at.rev !== scope.rev)) {
    return blocked('보드나 판본이 달라졌습니다. 현재 보드에서 대상을 다시 골라 주세요.');
  }
}

function titleOf(graph: SubmarineGraph, id: string, locale: AppLocale = 'ko') { return graph.nodes.get(id)?.title || tr(locale, '이름 없는 노드'); }

function nodeOption(graph: SubmarineGraph, id: string, locale: AppLocale): NodeOption {
  const point = graph.focus(id)!;
  const parts = [
    point.group && tr(locale, '그룹 {0}', titleOf(graph, point.group, locale)),
    point.before.length && tr(locale, '앞 {0}', titleOf(graph, point.before[0], locale)),
    point.after.length && tr(locale, '뒤 {0}', titleOf(graph, point.after[0], locale)),
  ].filter(Boolean);
  return { kind: 'node', id, title: titleOf(graph, id, locale), ...(parts.length && { hint: parts.join(' · ') }) };
}

function edgeOption(graph: SubmarineGraph, edge: SubmarineGraphEdge, locale: AppLocale): EdgeOption {
  const condition = graph.edgeCondition(edge.id);
  const hint = [edge.label, condition && tr(locale, '조건 {0}', condition)].filter(Boolean).join(' · ');
  const title = titleOf(graph, edge.source, locale) + ' → ' + titleOf(graph, edge.target, locale) + (hint ? ' · ' + hint : '');
  return { kind: 'edge', id: edge.id, source: edge.source, target: edge.target, title, ...(condition && { condition }) };
}

const SHOWN = 8;
const MOST_OPTIONS = 12;

function selectNode(graph: SubmarineGraph, ids: readonly string[], expected: string | undefined, locale: AppLocale): SubmarineBinding<NodeOption> {
  const unique = [...new Set(ids)];
  if (!unique.length) return clarify('현재 보드에서 대상을 가리키거나 이름을 말해 주세요.');
  if (unique.some(id => !graph.nodes.has(id))) return clarify('기억한 대상이 현재 보드에 없습니다. 다시 골라 주세요.');
  const options = unique.slice(0, MOST_OPTIONS).map(id => nodeOption(graph, id, locale));
  if (unique.length > 1) return clarify(tr(locale, '{0}개 중 어느 노드인가요?', unique.length), options);
  if (expected !== undefined && expected !== options[0].id) return clarify('말과 해석이 서로 다른 노드를 가리킵니다. 어느 노드인가요?', options);
  return { kind: 'resolved', value: options[0] };
}

function indexed(ids: readonly string[], index?: number): readonly string[] {
  if (index === undefined) return ids;
  return Number.isSafeInteger(index) && index > 0 && index <= ids.length ? [ids[index - 1]] : [];
}

function numberedChoice(scope: SubmarineBindingScope, number: number): Target | undefined {
  if (!Number.isSafeInteger(number) || number < 1) return;
  const matches = scope.choices?.filter(choice => choice.number === number);
  return matches?.length === 1 ? matches[0].target : undefined;
}

export function bindSubmarineRef(graph: SubmarineGraph, ref: SubmarineRef, scope: SubmarineBindingScope = {}): SubmarineBinding<NodeOption> {
  return localize(stale(scope) ?? bindRef(graph, ref, scope, 0), scope.locale ?? 'ko');
}

function bindRef(graph: SubmarineGraph, ref: SubmarineRef, scope: SubmarineBindingScope, depth: number): SubmarineBinding<NodeOption> {
  const locale = scope.locale ?? 'ko';
  if (depth >= 12) return clarify('기준이 되는 노드를 직접 가리켜 주세요.');
  let ids: readonly string[];
  switch (ref.kind) {
    case 'id': ids = [ref.id]; break;
    case 'name': {
      const matches = graph.lookup(ref.name);
      const pointed = matches.filter(id => scope.pointed?.includes(id));
      const near = graph.lookup(ref.name, { near: scope.near });
      if (pointed.length === 1 && (near.length !== 1 || near[0] === pointed[0])) ids = pointed;
      else if (pointed.length === 0) ids = near;
      else ids = matches;
      break;
    }
    case 'pointed': ids = indexed(scope.pointed ?? [], ref.index); break;
    case 'previous': ids = indexed(scope.previous ?? [], ref.index); break;
    case 'last-created': ids = indexed(typeof scope.lastCreated === 'string' ? [scope.lastCreated] : scope.lastCreated ?? [], ref.index); break;
    case 'ordinal': {
      const target = numberedChoice(scope, ref.index);
      if (target?.kind !== 'node') return clarify('현재 선택지에서 노드를 다시 골라 주세요.');
      ids = [target.id];
      break;
    }
    case 'start': ids = graph.starts; break;
    case 'end': ids = graph.ends; break;
    case 'group':
    case 'neighbor': {
      const anchor = bindRef(graph, ref.of, scope, depth + 1);
      if (anchor.kind !== 'resolved') return anchor;
      const id = anchor.value.id;
      if (ref.kind === 'group') {
        const group = graph.groups.has(id) ? id : graph.focus(id)?.group;
        if (group === undefined || !graph.groups.has(group)) return clarify('그 노드가 속한 그룹을 찾지 못했습니다.');
        ids = [group];
      } else {
        const distance = ref.distance ?? 1;
        if (!Number.isSafeInteger(distance) || distance < 1) return clarify('몇 단계 앞이나 뒤인지 다시 말해 주세요.');
        let current = id;
        const visited = new Set([current]);
        for (let hop = 0; hop < distance; hop++) {
          const point = graph.focus(current)!;
          const neighbors = point[ref.direction];
          if (!neighbors.length) return clarify('그 방향에는 더 이어진 노드가 없습니다.');
          if (neighbors.length > 1) return clarify('연결이 여러 갈래입니다. 어느 노드로 갈까요?', neighbors.slice(0, MOST_OPTIONS).map(value => nodeOption(graph, value, locale)));
          current = neighbors[0];
          if (visited.has(current)) return clarify('연결이 순환합니다. 대상 노드를 직접 골라 주세요.');
          visited.add(current);
        }
        ids = [current];
      }
      break;
    }
  }
  return selectNode(graph, ids, ref.expected, locale);
}

interface SubmarineInsertion {
  source: SubmarineRef;
  target?: SubmarineRef;
  /** Set by an explicit user choice of the line; an inferred model ID is insufficient. */
  edge?: string | { kind: 'ordinal'; index: number };
  branch?: boolean;
  eitherDirection?: boolean;
  /** With a single anchor, which side of that anchor is meant. */
  direction?: Direction;
}

export type SubmarinePlacement =
  | { kind: 'append' | 'branch'; source: string }
  | { kind: 'insert'; source: string; target: string; edge: string };

export function bindSubmarineInsert(graph: SubmarineGraph, request: SubmarineInsertion, scope: SubmarineBindingScope = {}): SubmarineBinding<SubmarinePlacement> {
  return localize(bindInsertion(graph, request, scope), scope.locale ?? 'ko');
}

function localize<T>(result: SubmarineBinding<T>, locale: AppLocale): SubmarineBinding<T> {
  return result.kind === 'resolved' ? result : { ...result, reason: tr(locale, result.reason) };
}

function bindInsertion(graph: SubmarineGraph, request: SubmarineInsertion, scope: SubmarineBindingScope): SubmarineBinding<SubmarinePlacement> {
  const locale = scope.locale ?? 'ko';
  const source = bindSubmarineRef(graph, request.source, scope);
  if (source.kind !== 'resolved') return source;
  const anchor = source.value.id;
  const before = request.direction === 'before';
  const askLines = (lines: readonly SubmarineGraphEdge[], reason = '어느 선에 끼워 넣을까요?') =>
    clarify(reason, lines.slice(0, MOST_OPTIONS).map(edge => edgeOption(graph, edge, locale)));

  if (request.branch) {
    if (request.target || request.edge !== undefined || before) return clarify('별도 갈래를 만들지, 기존 선에 끼울지 골라 주세요.');
    const branch = graph.insertAfter(anchor, { branch: true });
    if (branch.kind === 'blocked') return blocked(branch.reason);
    return { kind: 'resolved', value: { kind: 'branch', source: anchor } };
  }

  const point = graph.nodes.get(anchor)!;
  let candidates = before ? point.in : point.out;
  if (request.target) {
    const target = bindSubmarineRef(graph, request.target, scope);
    if (target.kind !== 'resolved') return target;
    const other = target.value.id;
    candidates = request.eitherDirection && anchor !== other
      ? [...graph.direct(anchor, other), ...graph.direct(other, anchor)]
      : graph.direct(anchor, other);
  }

  let chosen: string | undefined;
  if (typeof request.edge === 'string') chosen = request.edge;
  else if (request.edge !== undefined) {
    const choice = numberedChoice(scope, request.edge.index);
    if (choice?.kind !== 'edge') return askLines(candidates, '현재 선택지에서 선을 다시 골라 주세요.');
    chosen = choice.id;
  }
  if (chosen !== undefined && !candidates.some(edge => edge.id === chosen)) {
    return askLines(candidates, '고른 선이 지정한 끝점이나 방향과 다릅니다. 선을 다시 골라 주세요.');
  }
  if (!request.target && chosen === undefined && !before) {
    const next = graph.insertAfter(anchor);
    if (next.kind === 'blocked') return blocked(next.reason);
    if (next.kind === 'append') return { kind: 'resolved', value: { kind: 'append', source: anchor } };
    if (next.kind === 'choose') return askLines(next.edges);
  }
  if (!candidates.length) return clarify('지정한 방향에 끼워 넣을 선이 없습니다. 끝점이나 선을 다시 골라 주세요.');
  if (chosen === undefined && candidates.length > 1) return askLines(candidates);
  const edge = chosen === undefined ? candidates[0] : graph.edges.get(chosen)!;
  const planned = graph.insertBetween(edge.source, edge.target, edge.id);
  if (planned.kind === 'blocked') return blocked(planned.reason);
  return { kind: 'resolved', value: { kind: 'insert', source: edge.source, target: edge.target, edge: edge.id } };
}

type FactNode = { id: string; title: string };
type FactLine = Readonly<Pick<SubmarineGraphEdge, 'id' | 'source' | 'target' | 'label' | 'type' | 'source_port' | 'target_port'>> &
  { sourceTitle: string; targetTitle: string; condition?: string };

export type SubmarineFacts =
  | { kind: 'missing' }
  | { kind: 'overview'; starts: readonly FactNode[]; ends: readonly FactNode[]; branches: readonly FactNode[]; merges: readonly FactNode[]; isolated: readonly FactNode[] }
  | { kind: 'node'; node: FactNode; in: readonly FactLine[]; out: readonly FactLine[]; group?: FactNode; members: readonly FactNode[]; branch: boolean; merge: boolean; isolated: boolean; cyclic: boolean }
  | { kind: 'relation'; source: FactNode; target: FactNode; direct: readonly FactLine[]; reverse: readonly FactLine[]; path: readonly FactLine[] | null; reversePath: readonly FactLine[] | null };

export function submarineFacts(graph: SubmarineGraph, from?: string, to?: string): SubmarineFacts {
  const named = (id: string) => ({ id, title: titleOf(graph, id) });
  const lines = (edges: readonly SubmarineGraphEdge[]) => edges.map(({ id, source, target, label, type, source_port, target_port }) => ({
    id, source, target, label, type, source_port, target_port,
    sourceTitle: titleOf(graph, source), targetTitle: titleOf(graph, target), condition: graph.edgeCondition(id),
  }));
  if (from === undefined && to === undefined) {
    return { kind: 'overview', starts: graph.starts.map(named), ends: graph.ends.map(named),
      branches: graph.branches.map(named), merges: graph.merges.map(named), isolated: graph.isolated.map(named) };
  }
  const point = from === undefined ? undefined : graph.focus(from);
  if (!point || from === undefined) return { kind: 'missing' };
  if (to === undefined) {
    const { node, group, members, branch, merge, isolated, cyclic } = point;
    return { kind: 'node', node: named(from), in: lines(node.in), out: lines(node.out),
      ...(group && graph.groups.has(group) && { group: named(group) }), members: members.map(named), branch, merge, isolated, cyclic };
  }
  if (!graph.nodes.has(to)) return { kind: 'missing' };
  const path = (a: string, b: string) => {
    const route = graph.path(a, b, { nonEmpty: true });
    return route && lines(route);
  };
  return {
    kind: 'relation', source: named(from), target: named(to), direct: lines(graph.direct(from, to)),
    reverse: from === to ? [] : lines(graph.direct(to, from)), path: path(from, to), reversePath: from === to ? null : path(to, from),
  };
}

const quote = (title: string) => '‘' + title + '’';

export function renderSubmarineFacts(fact: SubmarineFacts, locale: AppLocale = 'ko'): string {
  const text = (source: string, ...values: (string | number)[]) => tr(locale, source, ...values);
  const notExecution = text('실행 여부는 연결만으로 알 수 없습니다.');
  const displayed = <T>(items: readonly T[], format: (item: T) => string) =>
    items.slice(0, SHOWN).map(format).join(', ') + (items.length > SHOWN ? text(' 외 {0}개', items.length - SHOWN) : '');
  const shownNodes = (items: readonly FactNode[]) => displayed(items, item => quote(item.title));
  const renderedLine = (edge: FactLine) => {
    const note = [edge.label, edge.condition && text('조건 {0}', edge.condition)].filter(Boolean).join(', ');
    return quote(edge.sourceTitle) + ' → ' + quote(edge.targetTitle) + (note ? '(' + note + ')' : '');
  };
  switch (fact.kind) {
    case 'missing': return text('현재 보드에서 해당 노드를 찾지 못했습니다.');
    case 'overview': {
      const categories = [
        ['시작은 {0}입니다.', fact.starts], ['끝은 {0}입니다.', fact.ends], ['분기은 {0}입니다.', fact.branches],
        ['합류은 {0}입니다.', fact.merges], ['고립은 {0}입니다.', fact.isolated],
      ] as const;
      const rows = categories.filter(([, nodes]) => nodes.length).map(([label, nodes]) =>
        text(label, shownNodes(nodes)));
      return rows.join(' ') || text('시작·끝·분기·합류·고립에 해당하는 노드가 없습니다.');
    }
    case 'node': {
      const title = quote(fact.node.title);
      const rows = [
        fact.isolated && text('{0}에 연결된 선이 없습니다.', title),
        fact.in.length && text('들어오는 선은 {0}입니다.', displayed(fact.in, renderedLine)),
        fact.out.length && text('나가는 선은 {0}입니다.', displayed(fact.out, renderedLine)),
        fact.branch && text('{0}에서 선이 갈라집니다.', title),
        fact.merge && text('{0}에서 선이 합쳐집니다.', title),
        fact.cyclic && text('{0}로 돌아오는 경로가 있습니다.', title),
        fact.group && text('{0}은 {1}에 속합니다.', title, quote(fact.group.title)),
        fact.members.length && text('그룹에는 {0}이 있습니다.', shownNodes(fact.members)),
      ];
      return [...rows.filter(Boolean), notExecution].join(' ');
    }
    case 'relation': {
      const direction = (source: FactNode, target: FactNode, direct: readonly FactLine[], route: readonly FactLine[] | null) => {
        if (direct.length) return text('직접 연결은 {0}입니다.', displayed(direct, renderedLine));
        if (route?.length) return text('{0}에서 {1}까지 {2}을 거치는 경로가 있습니다.', quote(source.title), quote(target.title), displayed(route, renderedLine));
        return text('{0}에서 {1}까지 이어지는 경로가 없습니다.', quote(source.title), quote(target.title));
      };
      return [direction(fact.source, fact.target, fact.direct, fact.path),
        fact.source.id !== fact.target.id && direction(fact.target, fact.source, fact.reverse, fact.reversePath), notExecution].filter(Boolean).join(' ');
    }
  }
}
