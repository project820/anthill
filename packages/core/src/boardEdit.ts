import { AlreadyArranged, commandError, arrangement, crowded, currentPlanningLocale, divisible, evenAlready, joinedAt, jointsOf, jointWords, mayHang, newLine, problems, quotedLine, renaming, shownTitles, thought, toldApart,
  type AgentStep, type AgentTargets, type ArrangeOp, type BoardEdit, type LinePorts } from './agentCommand.ts';
import { placeStep, uncovered, type MadeSteps } from './agentPlaces.ts';
import { arrangeStored } from './arrange.ts';
import { autoArranged } from './boardLayout.ts';
import { boardCaptions } from './boardCaptions.ts';
import type { BrainTurn } from './brainstorm.ts';
import { isHidden, nodeIndex } from './hidden.ts';
import type { AppLocale } from './locale.ts';
import { tr } from './messages.ts';
import { olderGroups } from './legacyGroups.ts';
import { RANK_GAP, measure } from './nodeSize.ts';
import { applyOps, normalizeNode } from './ops.ts';
import type { FlowDoc, FlowEdge, FlowNode, LayoutDir, Op } from './types.ts';

/*
 * The one way in which a model edits a board, for the talk of Submarine and for the assistant beside the board. A model names what
 * there is to be and what leads where. The places follow from the board that this leads to, and never from the kind of the edit:
 * a step between two others goes into their line, one at the end stands behind the last, and a flow with a gap or a line that
 * runs back is evened out. What an edit changed is read from the two boards, so taking it back needs nothing of its own for any kind.
 */

/** What a step names the node and the line it makes. One for each step, whether it makes them or not. */
export interface StepIds { node: string; edge: string }
export interface PlannedEdit { ops: Op[]; summary: string; targets: AgentTargets; warnings: string[]; /** Only of an edit that does several things. */ steps?: AgentStep[]; whole?: true }

const invalid = (locale: AppLocale, source: string): never => { throw commandError('invalid', locale, source); };
const missing = (locale: AppLocale, source: string): never => { throw commandError('conflict', locale, source); };
const same = (a: unknown, b: unknown) => (a ?? null) === (b ?? null) || JSON.stringify(a) === JSON.stringify(b);

// ---------------- 두 보드의 차이 ----------------
type Values = Record<string, unknown>;
export interface Change { id: string; before: Values; after: Values }
/** What two versions of a board differ in, each value as it was and as it is. A place is one thing, even if it changes along one side only. */
export interface BoardDiff {
  nodes: FlowNode[]; edges: FlowEdge[]; changes: Change[]; lines: Change[];
  gone: { nodes: FlowNode[]; edges: FlowEdge[] };
  flow?: { before: LayoutDir; after: LayoutDir };
}
export function diffDocs(before: FlowDoc, after: FlowDoc): BoardDiff {
  const compare = <T extends { id: string }>(was: readonly T[], now: readonly T[]) => {
    const old = new Map(was.map((one) => [one.id, one])), kept = new Set(now.map(({ id }) => id));
    return { added: now.filter(({ id }) => !old.has(id)), gone: was.filter(({ id }) => !kept.has(id)), changed: now.flatMap((one): Change[] => {
      const a = old.get(one.id) as Values | undefined, b = one as Values;
      if (!a) return [];
      const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((key) => !same(a[key], b[key]));
      if (keys.includes('x') !== keys.includes('y')) keys.push(keys.includes('x') ? 'y' : 'x');
      const pick = (from: Values) => Object.fromEntries(keys.map((key) => [key, from[key] ?? null]));
      return keys.length ? [{ id: one.id, before: pick(a), after: pick(b) }] : [];
    }) };
  };
  const nodes = compare(before.nodes, after.nodes), edges = compare(before.edges, after.edges);
  return { nodes: nodes.added, edges: edges.added, changes: nodes.changed, lines: edges.changed, gone: { nodes: nodes.gone, edges: edges.gone },
    ...(before.flow.layout !== after.flow.layout && { flow: { before: before.flow.layout, after: after.flow.layout } }) };
}
/** The ops that make it so on this board. Removing a node also changes others, so only what is not as it should be by then is named. */
export function diffOps(doc: FlowDoc, { nodes, edges, changes, lines, gone, flow }: BoardDiff): Op[] {
  const depth = (node: FlowNode): number => { const outer = nodes.find(({ id }) => id === node.group); return outer ? depth(outer) + 1 : 0; };
  const on = new Set(doc.edges.map(({ id }) => id));
  const ops: Op[] = [
    ...(flow ? [{ op: 'flow.update', set: { layout: flow.after } } as Op] : []),
    ...[...nodes].sort((a, b) => depth(a) - depth(b)).map((node): Op => ({ op: 'node.add', node })),
    ...lines.map(({ id, after }): Op => ({ op: 'edge.update', id, set: after })),
    ...gone.edges.filter(({ id }) => on.has(id)).map(({ id }): Op => ({ op: 'edge.delete', id })), ...gone.nodes.map(({ id }): Op => ({ op: 'node.delete', id })),
    ...edges.map((edge): Op => ({ op: 'edge.add', edge })),
  ];
  const now = new Map(applyOps(doc, ops).nodes.map((node) => [node.id, node as unknown as Values]));
  return [...ops, ...changes.flatMap(({ id, after }): Op[] => {
    const differs = (key: string) => key in after && !same(now.get(id)![key], after[key]), moved = differs('x') || differs('y');
    const set = Object.fromEntries(Object.entries(after).filter(([key]) => key === 'x' || key === 'y' ? moved : differs(key)));
    return Object.keys(set).length ? [{ op: 'node.update', id, set }] : [];
  })];
}

/** All the ops from one version of a board to another. */
export function opsBetween(before: FlowDoc, after: FlowDoc, diff = diffDocs(before, after)): Op[] {
  const { arrange = 'auto', layout } = after.flow, set = { ...(diff.flow && { layout }), ...(arrange !== (before.flow.arrange ?? 'auto') && { arrange }) };
  return [...(Object.keys(set).length ? [{ op: 'flow.update', set } as Op] : []), ...diffOps(before, { ...diff, flow: undefined })];
}

// ---------------- 노드와 선 ----------------
interface Drawn { doc: FlowDoc; notes: string[]; /** What the edits name, and the ends of the lines they change. */ about: Set<string>; lines: Set<string> }

/** The board with these edits and without new places. They hold together, so their order does not matter. */
function drawn(doc: FlowDoc, edits: readonly Op[], turns: readonly BrainTurn[], locale: AppLocale): Drawn {
  const old = nodeIndex(doc), lineOf = new Map(doc.edges.map((edge) => [edge.id, edge])), notes: string[] = [];
  const of = <T extends Op['op']>(op: T) => edits.filter((one): one is Extract<Op, { op: T }> => one.op === op);
  const gone = new Set(of('node.delete').map(({ id }) => old.has(id) ? id : missing(locale, '지울 노드가 보드에 없습니다. 다시 골라 주세요.')));
  const fresh = new Map(of('node.add').map(({ node }) => [node.id, normalizeNode(node)]));
  const at = (id: string): FlowNode => gone.has(id) ? invalid(locale, '같은 제안에서 지우는 노드를 다시 가리켰습니다.') : fresh.get(id) ?? old.get(id) ?? missing(locale, '가리킨 노드가 보드에 없습니다. 다시 골라 주세요.');
  const cut = new Set(of('edge.delete').map(({ id }) => lineOf.has(id) ? id : missing(locale, '끊을 선이 보드에 없습니다. 다시 골라 주세요.')));
  const removed = doc.edges.filter(({ id, source, target }) => cut.has(id) || gone.has(source) || gone.has(target)), kept = doc.edges.filter((edge) => !removed.includes(edge));
  const adds = of('edge.add').map(({ edge }) => ({ ...edge, from: at(edge.source), to: at(edge.target) }));

  // A new step stands in the group of what it is joined to.
  for (let more = true; more;) {
    more = false;
    for (const { source, target } of adds) for (const [one, other] of [[source, target], [target, source]]) {
      const node = fresh.get(one), beside = fresh.get(other) ?? old.get(other)!;
      if (node && !node.group && beside.group) { node.group = beside.group; more = true; }
    }
  }

  // A line that leaves the same node as one that goes is that line, led elsewhere: its name, its condition and what was said about it stay.
  const outs = (id: string) => adds.filter(({ source }) => source === id);
  /** Where a line led to, past what is deleted. */
  const ends = (id: string, seen = new Set<string>()): Set<string> => {
    if (!gone.has(id)) return seen.add(id);
    for (const { source, target } of doc.edges) if (source === id && !seen.has(target)) { if (gone.has(target)) { seen.add(target); ends(target, seen); } else seen.add(target); }
    return seen;
  };
  const leads = (from: string, goal: ReadonlySet<string>) => { const seen = new Set([from]); for (const id of seen) { if (goal.has(id) && !gone.has(id)) return true; for (const { target } of outs(id)) seen.add(target); } return false; };
  const led = new Map<string, typeof adds[number]>(), taken = new Set<string>(), like = new Map<string, FlowEdge>(), between = new Set<string>();
  const plainLine = (line: FlowEdge) => !line.branchRef && !line.splice && !line.source_inner && !line.target_inner && !quotedLine(line.id, turns);
  // Lines that say which port they leave from go first, so that none takes the condition of another.
  const says = (line: FlowEdge, { source_port }: LinePorts) => source_port !== undefined && source_port === joinedAt(line, 'source', at(line.source));
  const goals = removed.filter(({ source }) => !gone.has(source)).map((line) => ({ line, goal: ends(line.target) }));
  const sure = new Map<FlowEdge, typeof adds[number]>();
  /** Whether a way that starts with this one comes in where the line did, and says so. */
  const enters = (line: FlowEdge, one: typeof adds[number]) => {
    const way = new Set([one]);
    for (const { target } of way) if (fresh.has(target)) outs(target).forEach((next) => way.add(next));
    return [...way].some(({ target, target_port }) => target === line.target && target_port !== undefined && target_port === joinedAt(line, 'target', old.get(line.target)));
  };
  for (const fits of [(line, one) => says(line, one) && enters(line, one), says, (line, one) => one.source_port === undefined && enters(line, one)] as ((line: FlowEdge, one: typeof adds[number]) => boolean)[])
    for (const { line, goal } of goals) if (!sure.has(line)) {
      const taken = new Set(sure.values()), next = outs(line.source).find((one) => !taken.has(one) && fits(line, one) && leads(one.target, goal));
      if (next) sure.set(line, next);
    }
  for (const { line, goal } of goals) {
    // What only counts for one result does not go over to the port of another.
    const bound = !!line.when || !!at(line.source).outputs?.some(({ when }) => when), kept = new Set(sure.values());
    const free = outs(line.source).filter((one) => !taken.has(one.id) && !kept.has(one) && !(bound && one.source_port !== undefined && !says(line, one)));
    const next = sure.get(line) ?? free.find(({ target }) => leads(target, goal)) ?? (free.length === 1 && removed.filter(({ source }) => source === line.source).length === 1 ? free[0] : undefined);
    if (!next) continue;
    const inside = fresh.has(next.target) && !gone.has(line.target) && leads(next.target, goal);
    if (inside) divisible(line, at(line.source), at(line.target), turns, true, locale);
    if (!plainLine(line)) continue;
    led.set(line.id, next);
    taken.add(next.id);
    if (!inside) continue;
    between.add(line.id);
  }
  // The last part of such a way comes in where the line did. Again what says so goes first.
  const lasts = [...between].map((id) => {
    const line = lineOf.get(id)!, behind = new Set([led.get(id)!.target]);
    for (const one of behind) for (const { target } of outs(one)) if (fresh.has(target)) behind.add(target);
    return { line, ways: adds.filter(({ source, target }) => behind.has(source) && target === line.target) };
  });
  const found = new Set<FlowEdge>();
  for (const fits of [(port, own) => port === own, (port) => port === undefined, () => true] as ((port: string | undefined, own: string) => boolean)[]) for (const { line, ways } of lasts) if (!found.has(line)) {
    const last = ways.find(({ id, target_port }) => !taken.has(id) && !like.has(id) && fits(target_port, joinedAt(line, 'target', old.get(line.target))));
    if (last) { like.set(last.id, line); found.add(line); }
  }

  /** Where a node that goes led into this one from the line that ended at it. Closing the gap leaves that end as it was. */
  const entered = (line: FlowEdge, target: string) => {
    if (!gone.has(line.target)) return undefined;
    const through = new Set([line.target]), ends = new Set<string>();
    for (const id of through) for (const edge of doc.edges) if (edge.source === id) { if (edge.target === target) ends.add(joinedAt(edge, 'target', old.get(target))); else if (gone.has(edge.target)) through.add(edge.target); }
    return ends.size === 1 ? [...ends][0] : undefined;
  };
  const work: FlowDoc = { ...doc, nodes: [...old.values(), ...fresh.values()], edges: [...kept] };
  const about = new Set<string>([...gone]), lines = new Set<string>();
  const updates = [...led].map(([id, next]): Op => {
    const line = lineOf.get(id)!, was = next.target === line.target ? joinedAt(line, 'target', next.to) : entered(line, next.target);
    const { source_port, target_port } = newLine(work, next.from, next.to, id, line, { source_port: next.source_port, target_port: next.target_port ?? was }, locale), set = { target: next.target, ...(next.source_port && { source_port }), ...(next.label && { label: next.label }), ...(next.description && { description: next.description }),
      ...((target_port ?? line.target_port) !== undefined && { target_port: target_port ?? null }), ...(line.bend && { bend: null }) };
    work.edges = [...work.edges, { ...line, ...set } as FlowEdge];
    if (!next.label && (line.label || line.when)) notes.push(tr(locale, '선에 적힌 ‘{0}’은(는) 앞쪽 선에 남습니다.', line.label || line.when!));
    if (between.has(id) && kept.some((edge) => edge.source === line.source && edge.target === line.target)) notes.push(tr(locale, '같은 두 노드를 잇는 다른 선은 그대로 둡니다.'));
    lines.add(id);
    return { op: 'edge.update', id, set };
  });
  const added = adds.filter(({ id }) => !taken.has(id)).map(({ from, to, ...given }): Op => {
    const line = like.get(given.id), text = { label: given.label ?? '', ...(given.description && { description: given.description }) };
    const into = line && given.target_port !== undefined ? newLine(work, from, to, given.id, undefined, { target_port: given.target_port }, locale).target_port : line?.target_port;
    const edge = line ? { ...text, id: given.id, source: given.source, target: given.target, ...(into !== undefined && { target_port: into }), ...(line.style && { style: line.style }), ...(line.type !== undefined && { type: line.type }), ...(line.relation && { relation: line.relation }) } :
      { ...newLine(work, from, to, given.id, undefined, given, locale), ...text };
    work.edges = [...work.edges, edge as FlowEdge];
    lines.add(given.id);
    return { op: 'edge.add', edge };
  });
  for (const line of removed) if (!led.has(line.id)) {
    lines.add(line.id);
    const far = [line.source, line.target].some((id) => isHidden(doc, old.get(id)!));
    if (far) notes.push(tr(locale, '접힌 곳으로 이어진 선도 함께 지워집니다.'));
    else {
      // What a new line says in the same words is not lost.
      const lost = [line.label && !adds.some(({ label }) => label === line.label) && tr(locale, '‘{0}’', line.label), line.when && tr(locale, '조건 ‘{0}’', line.when), line.description && !adds.some(({ description }) => description === line.description) && tr(locale, '설명')].filter(Boolean);
      if (lost.length) notes.push(tr(locale, '선에 적힌 {0}도 함께 지워집니다.', lost.join(', ')));
    }
  }

  // A node that lost the line it hangs from hangs from the next one that leads to it.
  const parents = new Map(work.nodes.map(({ id, parent }) => [id, parent])), hang = new Map<string, string | null>();
  for (const { id, parent } of work.nodes) {
    const into = work.edges.filter(({ target }) => target === id).map(({ source }) => source);
    if (gone.has(id) || !into.length || parent && into.includes(parent) || !fresh.has(id) && !(parent && removed.some((line) => line.source === parent && line.target === id) && mayHang(doc, id, turns))) continue;
    hang.set(id, into[0]);
  }
  // One that goes before a node which hangs from elsewhere hangs from nothing itself.
  for (const id of fresh.keys()) {
    const seen = new Set([id]), on: string[] = [];
    for (const one of seen) for (const { source, target } of work.edges) if (source === one) { if (fresh.has(target)) seen.add(target); else on.push(target); }
    if (on.length && !on.some((target) => hang.has(target))) hang.set(id, null);
  }
  for (const [id, parent] of hang) parents.set(id, parent);
  for (const id of hang.keys()) for (let up = parents.get(id), seen = new Set([id]); up; up = parents.get(up)) if (seen.has(up)) { hang.set(id, null); parents.set(id, null); break; } else seen.add(up);
  const last = (group: string | null) => Math.max(-1, ...work.nodes.filter((node) => (node.group ?? null) === group).map(({ order }) => order));
  // What comes in between takes the place among its siblings as well.
  const orders = new Map<string, number>();
  for (const id of hang.keys()) if (!fresh.has(id)) for (let up = hang.get(id); up && fresh.has(up) && !orders.has(up); up = hang.get(up)) orders.set(up, old.get(id)!.order);
  for (const node of fresh.values()) { node.parent = hang.get(node.id) ?? null; node.order = orders.get(node.id) ?? last(node.group ?? null) + 1; }

  const texts = [...of('node.update'), ...of('edge.update')].flatMap((op): Op[] => {
    if (op.op === 'node.update') {
      const node = at(op.id), { title, body, kind } = op.set, set: Extract<Op, { op: 'node.update' }>['set'] = {};
      about.add(node.id);
      if (title != null && (node.displayTitle ?? node.title) !== title) Object.assign(set, renaming(node, title, turns));
      if (body != null && body !== node.body) set.body = body;
      if (kind != null && kind !== node.kind) { if (thought(node.kind) && thought(kind)) set.kind = kind; else invalid(locale, '실행하는 단계의 종류는 보드에서 직접 바꿔 주세요.'); }
      return Object.keys(set).length ? [{ op: 'node.update', id: node.id, set }] : [];
    }
    const line = work.edges.find(({ id }) => id === op.id) ?? (removed.some(({ id }) => id === op.id) ? invalid(locale, '같은 제안에서 지우는 선을 다시 가리켰습니다.') : missing(locale, '고칠 선이 보드에 없습니다. 다시 골라 주세요.'));
    const { source = line.source, target = line.target, label, description } = op.set, set: Extract<Op, { op: 'edge.update' }>['set'] = {};
    if (source !== line.source || target !== line.target) {
      if (!plainLine(line)) invalid(locale, '원문에서 나온 선입니다. 보드에서 직접 고쳐 주세요.');
      const next = newLine({ ...work, edges: work.edges.filter((edge) => edge !== line) }, at(source!), at(target!), line.id, source === line.source ? line : undefined, target === line.target ? { target_port: joinedAt(line, 'target', at(target!)) } : {}, locale);
      Object.assign(set, { source, target, ...(line.bend && { bend: null }), ...((next.target_port ?? line.target_port) !== undefined && { target_port: next.target_port ?? null }), ...((next.source_port ?? line.source_port) !== undefined && source !== line.source && { source_port: next.source_port ?? null }) });
      work.edges = work.edges.map((edge) => edge === line ? { ...line, ...set } as FlowEdge : edge);
    }
    if (label != null && label !== line.label) set.label = label;
    if (description != null && description !== (line.description ?? '')) set.description = description || null;
    lines.add(line.id);
    return Object.keys(set).length ? [{ op: 'edge.update', id: line.id, set }] : [];
  });

  for (const id of gone) {
    const node = old.get(id)!;
    if (node.kind === 'group' && doc.nodes.some((one) => one.group === id)) {
      if (node.collapsed) invalid(locale, '접힌 그룹입니다. 펼쳐서 안을 확인한 뒤 지워 주세요.');
      notes.push(tr(locale, '그룹만 지우고 안의 노드는 남깁니다.'));
    }
    if (node.body.trim()) notes.push(tr(locale, '설명이 적힌 노드를 지웁니다.'));
    if (node.answer?.trim()) notes.push(tr(locale, '답이 적힌 노드를 지웁니다.'));
    if (!thought(node.kind) && node.kind !== 'group') notes.push(tr(locale, '실행 설정이 있는 노드를 지웁니다.'));
  }
  const after = applyOps(doc, [...[...fresh.values()].map((node): Op => ({ op: 'node.add', node })), ...updates,
    ...removed.filter(({ id, source, target }) => !led.has(id) && !gone.has(source) && !gone.has(target)).map(({ id }): Op => ({ op: 'edge.delete', id })), ...[...gone].map((id): Op => ({ op: 'node.delete', id })),
    ...added, ...[...hang].filter(([id]) => !fresh.has(id)).map(([id, parent]): Op => ({ op: 'node.update', id, set: { parent } })), ...texts]);
  for (const edge of [...doc.edges, ...after.edges]) if (lines.has(edge.id)) { about.add(edge.source); about.add(edge.target); }
  for (const id of fresh.keys()) about.add(id);
  return { doc: after, notes, about, lines };
}

// ---------------- 자리 ----------------
/** The lines of a board on which these nodes do not stand yet: each way through them is one line. */
function joined({ edges }: FlowDoc, waiting: ReadonlySet<string>): FlowEdge[] {
  const direct = edges.filter(({ source, target }) => !waiting.has(source) && !waiting.has(target)), known = new Set(direct.map(({ source, target }) => source + '\n' + target)), all = [...direct];
  for (const { source, target } of edges) if (!waiting.has(source) && waiting.has(target)) {
    const seen = new Set([target]);
    for (const id of seen) for (const line of edges) if (line.source === id) {
      if (waiting.has(line.target)) seen.add(line.target);
      else if (line.target !== source && !known.has(source + '\n' + line.target)) { known.add(source + '\n' + line.target); all.push({ id: 'way:' + source + '>' + line.target, source, target: line.target, label: '' }); }
    }
  }
  return all;
}

/** Gives the new nodes their places one by one, each as if it were put into the board that is there by then. */
function seated(after: FlowDoc, fresh: readonly string[], locale: AppLocale): FlowDoc {
  const waiting = new Set(fresh), made: MadeSteps = { fresh: new Set(), held: new Set() };
  let work: FlowDoc = { ...after, nodes: after.nodes.filter(({ id }) => !waiting.has(id)), edges: [] };
  while (waiting.size) {
    const next = [...waiting].find((id) => after.edges.some(({ source, target }) => target === id && !waiting.has(source))) ?? [...waiting].find((id) => after.edges.some(({ source, target }) => source === id && !waiting.has(target))) ??
      [...waiting].find((id) => !after.edges.some(({ source, target }) => target === id && waiting.has(source))) ?? [...waiting][0];
    const base = { ...work, edges: joined(after, waiting) };
    waiting.delete(next);
    const edges = joined(after, waiting), key = ({ id, source, target }: FlowEdge) => [id, source, target].join('\n'), was = new Set(base.edges.map(key)), now = new Set(edges.map(key));
    const node = after.nodes.find(({ id }) => id === next)!, members = base.nodes.filter((one) => (one.group ?? null) === (node.group ?? null));
    const spot = members.length ? { x: Math.min(...members.map(({ x }) => x)), y: Math.max(...members.map(({ y }) => y)) + 110 } : { x: 0, y: 0 };
    while (crowded(members, spot)) spot.y += 110;
    work = applyOps(base, placeStep(base, [{ op: 'node.add', node: { ...node, parent: null, ...spot } }, ...base.edges.filter((edge) => !now.has(key(edge))).map(({ id }): Op => ({ op: 'edge.delete', id })),
      ...edges.filter((edge) => !was.has(key(edge))).map((edge): Op => ({ op: 'edge.add', edge }))], next, made) ?? invalid(locale, '그룹 안에 겹치지 않게 놓을 자리가 없습니다. 그룹 둘레를 비우거나 보드에서 직접 넣어 주세요.'));
    made.fresh.add(next);
  }
  const places = nodeIndex(work);
  return { ...after, nodes: after.nodes.map((node) => { const { x, y } = places.get(node.id)!; return x === node.x && y === node.y ? node : { ...node, x, y }; }) };
}

const even = (doc: FlowDoc, only: Iterable<string>, turns: readonly BrainTurn[]) => olderGroups(doc) ? doc : applyOps(doc, arrangeStored(doc, { only }, turns).ops);
/** All that hangs together with a node. */
function flowOf({ edges }: FlowDoc, id: string): Set<string> {
  const found = new Set([id]);
  for (const one of found) for (const { source, target } of edges) { if (source === one) found.add(target); if (target === one) found.add(source); }
  return found;
}

/** The places that follow from what changed. A board that arranges itself needs none. skip: nodes that the canvas places. */
function settled(before: FlowDoc, after: FlowDoc, turns: readonly BrainTurn[], skip: ReadonlySet<string> = new Set(), locale: AppLocale = 'ko'): FlowDoc {
  if (autoArranged(after)) return after;
  const old = nodeIndex(before), fresh = after.nodes.filter(({ id }) => !old.has(id) && !skip.has(id)).map(({ id }) => id);
  let work = seated(after, fresh, locale);
  // Several steps that make a flow of their own are drawn as one.
  for (const left = new Set(fresh); left.size;) {
    const [id] = left, flow = flowOf(work, id);
    if (flow.size > 2 && [...flow].every((one) => left.has(one))) work = even(work, [id], turns);
    for (const one of flow) left.delete(one);
    left.delete(id);
  }
  // Where something was taken out of a line, the two ends stand apart or the wrong way round.
  const were = new Set(before.edges.map(({ source, target }) => source + '\n' + target)), are = new Set(after.edges.map(({ source, target }) => source + '\n' + target));
  if ([...were].every((line) => are.has(line))) return work;
  const sizes = measure(work), [main, long] = work.flow.layout === 'TB' ? ['y', 'height'] as const : ['x', 'width'] as const, wide = RANK_GAP[work.flow.layout === 'TB' ? 'TB' : 'LR'] * 2.5;
  const apart = work.edges.filter(({ source, target }) => {
    const a = old.has(source) && nodeIndex(work).get(source), b = old.has(target) && nodeIndex(work).get(target);
    if (!a || !b || were.has(source + '\n' + target) || (a.group ?? null) !== (b.group ?? null)) return false;
    const gap = b[main] - a[main] - sizes.get(source)![long];
    return gap < 0 || gap > wide;
  });
  return apart.length ? even(work, apart.map(({ source }) => source), turns) : work;
}

/** What evening out one flow brought onto another gives way: a new node first, then one that was moved. */
function clear(before: FlowDoc, after: FlowDoc, held: ReadonlySet<string> = new Set()): FlowDoc {
  if (autoArranged(after)) return after;
  const old = nodeIndex(before), free = after.nodes.filter(({ id, fixed, x, y }) => { const was = old.get(id); return !fixed && !held.has(id) && (!was || was.x !== x || was.y !== y); }).map(({ id }) => id);
  return free.length ? uncovered(before, after, [...free.filter((id) => !old.has(id)).reverse(), ...free.filter((id) => old.has(id))]) : after;
}

// ---------------- 말로 적기 ----------------
type Line = { source: string; target: string };
/** The lines that are new or lead somewhere else, put together to the ways they make: A → X → Y → B. */
export function waysOf(ops: readonly Op[], line: (id: string) => Line | undefined): string[][] {
  const changed = new Map<string, Line>();
  for (const op of ops) {
    if (op.op === 'edge.add') changed.set(op.edge.id, { source: op.edge.source, target: op.edge.target });
    else if (op.op === 'edge.delete') changed.delete(op.id);
    else if (op.op === 'edge.update' && (op.set.source || op.set.target)) {
      const before = changed.get(op.id) ?? line(op.id);
      if (before) changed.set(op.id, { source: op.set.source ?? before.source, target: op.set.target ?? before.target });
    }
  }
  const left = new Set(changed.values()), all = [...left];
  const out = (id: string) => all.filter((item) => item.source === id), into = (id: string) => all.filter((item) => item.target === id);
  const through = (id: string) => out(id).length === 1 && into(id).length === 1;
  function follow(first: Line) {
    const way = [first.source, first.target];
    left.delete(first);
    for (let at = first.target; through(at);) {
      const [next] = out(at);
      if (!left.delete(next)) break;
      way.push(at = next.target);
    }
    return way;
  }
  const ways = all.filter((item) => !through(item.source)).map(follow);
  // What remains goes round in a circle.
  for (const item of all) if (left.has(item)) ways.push(follow(item));
  return ways;
}

/** What a person reads about it, one line for each thing that is done. It is read from the two boards. */
function told(before: FlowDoc, after: FlowDoc, { nodes, edges, changes, lines, gone }: BoardDiff, turns: readonly BrainTurn[], locale: AppLocale): AgentStep[] {
  const shown = boardCaptions(after, turns), titles = [shownTitles(before, turns), shownTitles(after, turns)], old = nodeIndex(before), steps: AgentStep[] = [];
  const on = (id: string) => { const doc = old.has(id) ? before : after; return !isHidden(doc, nodeIndex(doc).get(id)!); };
  const name = (id: string) => !on(id) ? tr(locale, '접힌 곳') : old.has(id) ? toldApart(before, titles[0], id, locale) : titles[1].get(id) || tr(locale, '이름 없는 노드'), way = (...ids: string[]) => ids.map(name).join(' → ');
  const fresh = new Set(nodes.map(({ id }) => id)), lost = new Set(gone.nodes.map(({ id }) => id));
  const led = lines.filter(({ after }) => 'source' in after || 'target' in after).map(({ id }) => id), now = new Map(after.edges.map((edge) => [edge.id, edge]));
  // What joins two nodes that were there before.
  const drawn = [...led.map((id) => now.get(id)!), ...edges].filter(({ source, target }) => !fresh.has(source) && !fresh.has(target));
  const cuts = [...gone.edges, ...led.map((id) => before.edges.find((edge) => edge.id === id)!)].filter(({ source, target }) => !lost.has(source) && !lost.has(target));
  const healed = new Set<FlowEdge>();
  for (const { id } of gone.nodes) {
    const ends = (from: 'source' | 'target') => {
      const seen = new Set([id]), found = new Set<string>(), to = from === 'source' ? 'target' : 'source';
      for (const one of seen) for (const edge of before.edges) if (edge[from] === one) (lost.has(edge[to]) ? seen : found).add(edge[to]);
      return found;
    };
    const into = ends('target'), out = ends('source'), over = drawn.filter((edge) => !healed.has(edge) && into.has(edge.source) && out.has(edge.target));
    over.forEach((edge) => healed.add(edge));
    const reconnected = over.length ? tr(locale, ' (앞뒤 연결 · {0})', over.map(({ source, target }) => way(source, target)).join(', ')) : '';
    const ports = over.flatMap((edge) => on(edge.source) && on(edge.target) ? jointsOf(shown, edge, name, locale) : []);
    steps.push({ type: 'delete', summary: tr(locale, '지우기 · {0}', name(id)) + reconnected + jointWords(ports, locale) });
  }
  // Named here so that it is seen before it is saved. New nodes have no ports, so only what was there before is named.
  const joints = (lines: readonly FlowEdge[]) => jointWords(lines.flatMap((edge) => on(edge.source) && on(edge.target) ? jointsOf(shown, edge, name, locale) : []), locale), moved = [...led.map((id) => now.get(id)!), ...edges];
  const beside = (id: string, end: 'source' | 'target') => after.edges.find((edge) => edge[end === 'source' ? 'target' : 'source'] === id)?.[end];
  for (const { id, kind } of nodes) {
    const from = beside(id, 'source'), to = beside(id, 'target'), edge = edges.find((one) => one.source === id || one.target === id)?.id;
    const source = from && to ? '사이에 추가 · {0}' : from ? '뒤에 추가 · {0}' : to ? '앞에 추가 · {0}' : kind === 'note' ? '메모 추가 · {0}' : '생각 추가 · {0}';
    const path = way(...[from, id, to].filter((one): one is string => !!one));
    steps.push({ type: from && to ? 'insert' : 'add', node: id, ...(edge && { edge }),
      summary: tr(locale, source, path) + joints(moved.filter((one) => one.source === id || one.target === id)) });
  }
  const other = drawn.filter((edge) => !healed.has(edge)), split = (edge: FlowEdge) => nodes.length > 0 && edges.some(({ target }) => target === edge.target) && [...led.map((id) => now.get(id)!), ...edges].some(({ source, target }) => source === edge.source && fresh.has(target));
  const alone = cuts.filter((edge) => !split(edge) && !drawn.some(({ source, target }) => source === edge.source || target === edge.target));
  if (other.length) steps.push({ type: 'connect', edge: other[0].id, summary: tr(locale, cuts.length > alone.length ? '연결 변경 · {0}' : '연결 · {0}', waysOf(other.map((edge): Op => ({ op: 'edge.add', edge })), () => undefined).map((ids) => way(...ids)).join(', ')) + joints(other) });
  for (const { source, target } of alone) steps.push({ type: 'change', summary: tr(locale, '선 끊기 · {0}', way(source, target)) });
  for (const { id, before: was, after: is } of changes) {
    if ('title' in is || 'displayTitle' in is) steps.push({ type: 'rename', summary: tr(locale, '이름 변경 · {0} → {1}', name(id), titles[1].get(id)!) });
    if ('kind' in is) steps.push({ type: 'change', summary: tr(locale, '종류 변경 · {0} → {1}', name(id), tr(locale, is.kind === 'note' ? '메모' : '생각')) });
    if ('body' in is) steps.push({ type: 'change', summary: tr(locale, !was.body ? '본문 쓰기 · {0}' : !is.body ? '본문 비우기 · {0}' : '본문 고치기 · {0}', name(id)) });
  }
  for (const { id, before: was, after: is } of lines) {
    const { source, target, label } = now.get(id)!, had = on(source) && on(target) && was.label;
    if ('label' in is) steps.push({ type: 'change', summary: label ? tr(locale, '선 이름 · {0}: {1}', way(source, target), (had ? had + ' → ' : '') + label) : tr(locale, '선 이름 지우기 · {0}', way(source, target) + (had ? ': ' + had : '')) });
    if (!led.includes(id) && ('source_port' in is || 'target_port' in is)) steps.push({ type: 'change', summary: tr(locale, '연결점 변경 · {0}', way(source, target)) + joints([now.get(id)!]) });
    if ('description' in is) steps.push({ type: 'change', summary: tr(locale, is.description ? '선 설명 고치기 · {0}' : '선 설명 지우기 · {0}', way(source, target)) });
  }
  return steps;
}

// ---------------- 부르는 곳 ----------------
/** The edits with the IDs that "$1" stands for. */
function real(edits: readonly BoardEdit[], ids: readonly StepIds[]): BoardEdit[] {
  const to = (id: string, slot: keyof StepIds) => id.startsWith('$') ? ids[Number(id.slice(1)) - 1]?.[slot] ?? id : id;
  return edits.map((edit): BoardEdit => {
    switch (edit.op) {
      case 'node.add': return { ...edit, node: { ...edit.node, id: to(edit.node.id, 'node') } };
      case 'node.update': case 'node.delete': return { ...edit, id: to(edit.id, 'node') };
      case 'edge.add': return { ...edit, edge: { ...edit.edge, id: to(edit.edge.id, 'edge'), source: to(edit.edge.source, 'node'), target: to(edit.edge.target, 'node') } };
      case 'edge.update': return { ...edit, id: to(edit.id, 'edge'), set: { ...edit.set, ...(edit.set.source && { source: to(edit.set.source, 'node') }), ...(edit.set.target && { target: to(edit.set.target, 'node') }) } };
      case 'edge.delete': return { ...edit, id: to(edit.id, 'edge') };
      case 'arrange': return { ...edit, ...(edit.nodes && { nodes: edit.nodes.map((id) => to(id, 'node')) }) };
      default: return edit;
    }
  });
}
const arranges = (edit: BoardEdit): edit is ArrangeOp => edit.op === 'arrange';
const draws = (edit: BoardEdit): edit is Op => !arranges(edit);

/** Evens out what is asked for after all else, which led here from the board before. A board that is even already is no mistake then. */
function evened(before: FlowDoc, doc: FlowDoc, hows: readonly ArrangeOp[], turns: readonly BrainTurn[], alone: boolean, locale: AppLocale = 'ko') {
  const steps: AgentStep[] = [], picked = new Set<string>();
  let whole = false;
  for (const how of hows) try {
    const made = arrangement(doc, how, turns, locale);
    doc = applyOps(doc, made.ops);
    steps.push({ type: 'arrange', summary: made.summary });
    if (made.picked) made.picked.forEach((id) => picked.add(id)); else whole = true;
  } catch (error) {
    if (!(error instanceof AlreadyArranged) || alone) throw error;
    const so = evenAlready(error, before, doc, how, turns, locale);
    steps.push({ type: 'arrange', summary: so.summary });
    whole ||= !!so.whole;
  }
  return { doc, steps, picked, whole };
}

/** Edits as one: what the board comes to, what a person reads about it, and what to look out for. Nothing of it is done when a part cannot be. */
export function planEdits(doc: FlowDoc, edits: readonly BoardEdit[], ids: readonly StepIds[], turns: readonly BrainTurn[] = [], locale: AppLocale = currentPlanningLocale()): PlannedEdit {
  if (ids.length < edits.length) throw new Error('planEdits needs IDs for each edit');
  const all = real(edits, ids), others = all.filter(draws), made = others.length ? drawn(doc, others, turns, locale) : { doc, notes: [], about: new Set<string>(), lines: new Set<string>() };
  const placed = others.length ? settled(doc, made.doc, turns, undefined, locale) : doc, last = evened(doc, placed, all.filter(arranges), turns, !others.length, locale);
  // Where all of it was evened out, it stands as the button would have it.
  if (others.length && !last.whole) last.doc = clear(doc, last.doc);
  const diff = diffDocs(doc, last.doc), ops = opsBetween(doc, last.doc, diff), steps = [...told(doc, last.doc, diff, turns, locale), ...last.steps];
  if (!ops.length) invalid(locale, '이미 그렇게 되어 있어 바뀌는 것이 없습니다.');
  const fresh = new Set([...diff.nodes, ...diff.edges].map(({ id }) => id)), madeLast = (found: Iterable<string>) => [...new Set(found)].sort((a, b) => Number(fresh.has(a)) - Number(fresh.has(b)));
  return { ops, summary: steps.map(({ summary }) => summary).join(' / '), targets: { nodes: madeLast([...made.about, ...last.picked]), edges: madeLast(made.lines) },
    warnings: [...new Set([...made.notes, ...problems(doc, last.doc, locale)])], ...(steps.length > 1 && { steps }), ...(last.whole && { whole: true as const }) };
}

/**
 * The ops of an assistant that may use the whole language, as ops of the board: what it gave in its order, then what follows from it.
 * They may be looked at and taken one by one, so none is put together with another.
 */
export function expandEdits(doc: FlowDoc, edits: readonly BoardEdit[], turns: readonly BrainTurn[] = []): Op[] {
  const given = edits.filter(draws), after = applyOps(doc, given), old = nodeIndex(doc);
  // What comes in a new group of its own, or stands where it was told to, is left to the canvas.
  const skip = new Set(after.nodes.filter(({ id, group, kind, x, y }) => !old.has(id) && (kind === 'group' || !!group && !old.has(group) || !!x || !!y)).map(({ id }) => id));
  // Nor does anything move what was given a place.
  const put = new Set(given.flatMap((op) => op.op === 'node.add' ? op.node.x || op.node.y ? [op.node.id] : [] : op.op === 'node.update' && (op.set.x !== undefined || op.set.y !== undefined) ? [op.id] : []));
  const pin = (board: FlowDoc, to: (node: FlowNode) => FlowNode): FlowDoc => put.size ? { ...board, nodes: board.nodes.map((node) => put.has(node.id) ? to(node) : node) } : board, now = nodeIndex(after);
  const { doc: laid, whole } = evened(doc, settled(doc, pin(after, (node) => ({ ...node, fixed: true })), turns, skip), edits.filter(arranges), turns, false);
  const back = pin(laid, ({ fixed: _, ...node }) => { const was = now.get(node.id)!; return { ...node, ...('fixed' in was && { fixed: was.fixed }) }; }), done = given.length && !whole ? clear(doc, back, new Set([...skip, ...put])) : back, places = nodeIndex(done);
  const ops = given.map((op): Op => {
    const at = op.op === 'node.add' ? places.get(op.node.id) : undefined;
    return op.op === 'node.add' && at && (at.x || at.y) ? { ...op, node: { ...op.node, x: at.x, y: at.y } } : op;
  });
  return [...ops, ...opsBetween(applyOps(doc, ops), done)];
}
