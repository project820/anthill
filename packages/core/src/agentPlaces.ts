import { GROUP_PAD, RANK_GAP, frameInset, measure } from './nodeSize.ts';
import { applyOps } from './ops.ts';
import type { FlowDoc, FlowNode, Op } from './types.ts';

/*
 * Where the steps of an agent stand. A new one takes its place in the flow, and what comes after it moves on along the flow
 * as one, by as much as it takes. Nothing that leads to it and nothing beside it moves, and a fixed node (the pin icon) never does.
 * Where no room can be made, nothing moves and the step stands beside its line.
 */
interface Box { x: number; y: number; width: number; height: number }
interface Spot { x: number; y: number }
/** What the steps of one request made so far. */
export interface MadeSteps {
  /** Put into the flow. They may still shift along it to share the room. */
  fresh: Set<string>;
  /** Put where the person pointed. They stay there as if they were fixed. */
  held: Set<string>;
  /** The request was saved and taken back before. The places the person pointed at then may have been taken since. */
  again?: boolean;
}
const NONE: ReadonlySet<string> = new Set();

/** Free room beside a node that is passed, across the flow. */
const BESIDE = 36;
/** What comes after may step over something in its way, about two nodes far. Beyond that the new step stands beside the line. */
const LEAP = { LR: 496, TB: 256 };

/** One container as it is drawn: its boxes, and its lines with an end inside a group read as the group. */
function sceneOf(doc: FlowDoc, group: string | null, held = NONE) {
  const lr = doc.flow.layout !== 'TB', sizes = measure(doc), nodes = new Map(doc.nodes.map((node) => [node.id, node]));
  const boxes = new Map(doc.nodes.filter((node) => (node.group ?? null) === group).map(({ id, x, y }): [string, Box] => [id, { x, y, ...sizes.get(id)! }]));
  const lift = (id: string) => { for (let at: string | null | undefined = id, d = 0; at && d < 64; d++) { if (boxes.has(at)) return at; at = nodes.get(at)?.group; } };
  const outs = new Map<string, Set<string>>(), ins = new Map<string, Set<string>>();
  for (const line of doc.edges) {
    const source = lift(line.source), target = lift(line.target);
    if (!source || !target || source === target) continue;
    (outs.get(source) ?? outs.set(source, new Set()).get(source)!).add(target);
    (ins.get(target) ?? ins.set(target, new Set()).get(target)!).add(source);
  }
  const [main, cross, long, wide] = lr ? ['x', 'y', 'width', 'height'] as const : ['y', 'x', 'height', 'width'] as const;
  return {
    boxes, main, cross, long, wide, gap: RANK_GAP[lr ? 'LR' : 'TB'], leap: LEAP[lr ? 'LR' : 'TB'], inGroup: group !== null,
    after: (id: string) => [...outs.get(id) ?? []], before: (id: string) => [...ins.get(id) ?? []],
    fixed: (id: string) => !!nodes.get(id)?.fixed || held.has(id),
    /** May come back to the line: not moved by hand, with one line in and one out, counting those that leave the group. */
    loose: (id: string) => !nodes.get(id)?.pinned && !nodes.get(id)?.fixed && !held.has(id) && doc.edges.filter((line) => line.target === id).length === 1 && doc.edges.filter((line) => line.source === id).length === 1,
    start: (box: Box) => box[main], end: (box: Box) => box[main] + box[long], middle: (box: Box) => box[cross] + box[wide] / 2,
    /** In each other's way along the flow. */
    level: (a: Box, b: Box, by = 0) => a[cross] < b[cross] + b[wide] + by && b[cross] < a[cross] + a[wide] + by,
  };
}
type Scene = ReturnType<typeof sceneOf>;

const touch = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const near = (s: Scene, a: Box, b: Box) => s.level(a, b, GROUP_PAD / 2) && s.start(a) < s.end(b) + GROUP_PAD && s.start(b) < s.end(a) + GROUP_PAD;

/** All that leads to these, however far, with the groups it stands in. A line at a group is one of everything inside. */
function leading(doc: FlowDoc, first: string): Set<string> {
  const groups = new Map(doc.nodes.map(({ id, group }) => [id, group])), sources = new Map<string, string[]>();
  const around = new Map(doc.nodes.map(({ id }) => { const all = [id]; for (let at = groups.get(id); at && !all.includes(at); at = groups.get(at)) all.push(at); return [id, all]; }));
  const inside = (id: string) => doc.nodes.flatMap((node) => around.get(node.id)!.includes(id) ? [node.id] : []);
  for (const { source, target } of doc.edges) (sources.get(target) ?? sources.set(target, []).get(target)!).push(source);
  const found = new Set(inside(first));
  for (const id of found) for (const at of around.get(id)!) for (const source of sources.get(at) ?? []) if (!found.has(source)) for (const one of inside(source)) found.add(one);
  return new Set([...found].flatMap((id) => around.get(id)!));
}

/** These and all that follows them. It ends at what does not move: a fixed node, one that leads here, and one that stands before the first of them. */
function following(s: Scene, first: string[], upstream: ReadonlySet<string>): Set<string> {
  const begin = Math.min(...first.map((id) => s.start(s.boxes.get(id)!)));
  const free = (id: string) => !s.fixed(id) && !upstream.has(id) && s.boxes.has(id) && s.start(s.boxes.get(id)!) >= begin;
  const found = new Set(first.filter(free));
  for (const id of found) for (const one of s.after(id)) if (free(one)) found.add(one);
  return found;
}

/** The smallest move along the flow, at least `least`, that brings `moving` onto nothing, and none of it past a fixed node it leads to, or further past one. */
function onward(s: Scene, moving: ReadonlySet<string>, least: number, added: Box[] = []): number | undefined {
  const still = [...s.boxes].filter(([id]) => !moving.has(id)).map(([, box]) => box), tries = [least];
  const met = [...moving].flatMap((id) => {
    const box = s.boxes.get(id)!;
    return [...still.filter((other) => !touch(box, other)), ...added].filter((other) => s.level(box, other)).map((other) => [box, other] as const);
  });
  for (const [box, other] of met) tries.push(s.end(other) + GROUP_PAD - s.start(box));
  const held = Math.min(Infinity, ...[...moving].flatMap((id) => s.after(id).filter((one) => !moving.has(one) && s.fixed(one)).map((one) =>
    Math.max(0, s.start(s.boxes.get(one)!) - s.end(s.boxes.get(id)!) - GROUP_PAD))));
  return tries.filter((by) => by >= least && by <= Math.min(held, least + s.leap)).sort((a, b) => a - b)
    .find((by) => !met.some(([box, other]) => s.start(box) + by < s.end(other) + GROUP_PAD && s.start(other) < s.end(box) + by + GROUP_PAD));
}

/** The nearest free place across the flow, or along it between the two ends of `along`. Infinity: there is none between them. onwards: only down or to the right. */
function aside(s: Scene, moving: Box[], still: Box[], onwards: boolean, along?: [number, number]): number {
  const [axis, size] = along ? [s.main, s.long] : [s.cross, s.wide];
  const free = (by: number) => !moving.some((box) => still.some((other) => near(s, { ...box, [axis]: box[axis] + by }, other)));
  if (free(0)) return 0;
  return moving.flatMap((box) => still.flatMap((other) => [other[axis] + other[size] + BESIDE - box[axis], other[axis] - BESIDE - box[size] - box[axis]]))
    .filter((by) => (by > 0 || !onwards) && (!along || moving.every((box) => s.start(box) + by >= along[0] && s.end(box) + by <= along[1])))
    .sort((a, b) => Math.abs(a) - Math.abs(b) || b - a).find(free) ?? (along ? Infinity : 0);
}

/** The new places as edits, each node in one. Both sides are named: what is saved has to be the place that was shown. */
function moves(doc: FlowDoc, places: ReadonlyMap<string, Spot>): Op[] {
  return doc.nodes.flatMap((node): Op[] => {
    const place = places.get(node.id);
    if (!place) return [];
    const x = Math.round(place.x), y = Math.round(place.y);
    return x === node.x && y === node.y ? [] : [{ op: 'node.update', id: node.id, set: { x, y } }];
  });
}
const shifted = (s: Scene, ids: Iterable<string>, by: number): [string, Spot][] => [...ids].map((id) => {
  const { x, y } = s.boxes.get(id)!;
  return [id, { x, y, [s.main]: s.boxes.get(id)![s.main] + by }];
});

/**
 * The steps next to a line that slipped off it, from both of its ends: the fewest that lie beside the line on which the two around
 * them stand, each with no room for one of its lines to run onwards. One that only leads onwards was put there on purpose.
 */
function slipped(s: Scene, from: string, to: string): [string[], string[]] | undefined {
  const walk = (first: string, next: (id: string) => string[]) => {
    const all = [first];
    for (let one = first; s.loose(one);) { [one] = next(one); if (!s.boxes.has(one) || all.includes(one)) break; all.push(one); }
    return all;
  };
  const lefts = walk(from, s.before), rights = walk(to, s.after), box = (id: string) => s.boxes.get(id)!;
  for (let count = 1; count <= lefts.length + rights.length - 2; count++) for (let i = Math.max(0, count - rights.length + 1); i <= Math.min(count, lefts.length - 1); i++) {
    const a = box(lefts[i]), b = box(rights[count - i]), off = (own: Box) => !s.level(own, a) && !s.level(own, b);
    if (!s.level(a, b) || i > 0 && !off(box(from)) || i < count && !off(box(to))) continue;
    const back = lefts.slice(0, i).reverse(), on = rights.slice(0, count - i), row = [a, ...[...back, ...on].map(box), b];
    if (row.slice(1, -1).every((own, k) => off(own) && (s.start(own) <= s.end(row[k]) || s.end(own) >= s.start(row[k + 2])))) return [back, on];
  }
}

/**
 * Puts a step that has just been drawn into a line between its two neighbours. fresh: steps that share the room with it. upstream: what leads to it.
 * back: neighbours that slipped off the line come back onto it, if there is room for all. On a loop none does.
 */
function between(scene: Scene, id: string, fresh: ReadonlySet<string>, upstream: ReadonlySet<string>, back = !upstream.has(scene.after(id)[0])): Map<string, Spot> {
  const s = { ...scene, boxes: new Map(scene.boxes) }, chain = [id], passing = (one: string) => fresh.has(one) && !chain.includes(one) && !s.fixed(one) && s.before(one).length === 1 && s.after(one).length === 1;
  let from = s.before(id)[0], to = s.after(id)[0];
  while (passing(from)) { chain.unshift(from); from = s.before(from)[0]; }
  while (passing(to)) { chain.push(to); to = s.after(to)[0]; }
  const returns = back ? slipped(s, from, to) : undefined;
  if (returns) {
    const [lefts, rights] = returns;
    if (lefts.length) from = s.before(lefts[0])[0];
    if (rights.length) to = s.after(rights.at(-1)!)[0];
    chain.unshift(...lefts);
    chain.push(...rights);
  }
  const a = s.boxes.get(from)!, b = s.boxes.get(to)!, own = chain.map((one) => s.boxes.get(one)!), length = own.reduce((sum, box) => sum + box[s.long], 0);
  chain.forEach((one) => s.boxes.delete(one));
  const row = (begin: number, gap: number, middle: number): Box[] => {
    let at = begin;
    return own.map((box) => { const place = { ...box, [s.main]: Math.round(at), [s.cross]: Math.round(middle - box[s.wide] / 2) }; at += box[s.long] + gap; return place; });
  };
  const slide = (boxes: Box[], by: number, along = false) => boxes.map((box) => { const axis = along ? s.main : s.cross; return { ...box, [axis]: box[axis] + by }; });
  const onLine = (boxes: Box[]) => boxes.some((box) => s.level(box, a) || s.level(box, b));
  const inPlace = (boxes: Box[], pushed: boolean) => onLine(boxes) && s.start(boxes[0]) >= s.end(a) && (pushed || s.end(boxes.at(-1)!) <= s.start(b));
  const placed = (boxes: Box[], pushed: [string, Spot][] = []) => returns && !inPlace(boxes, !!pushed.length) ? between(scene, id, fresh, upstream, false) : new Map<string, Spot>([...chain.map((one, i): [string, Spot] => [one, boxes[i]]), ...pushed]);

  const all = [...s.boxes.values()], room = s.start(b) - s.end(a), needed = length + (chain.length + 1) * s.gap;
  // One of several branches keeps the line of its branch, and one of several that join the line it came on.
  const middle = a[s.cross] === b[s.cross] ? s.middle(a) : s.after(from).length > 1 ? s.middle(b) : s.before(to).length > 1 ? s.middle(a) : (s.middle(a) + s.middle(b)) / 2;
  if (room >= needed) {
    const gap = (room - length) / (chain.length + 1), boxes = row(s.end(a) + gap, gap, middle);
    return placed(slide(boxes, aside(s, boxes, all, s.inGroup)));
  }
  const moving = following(s, [to], upstream);
  if ((room >= 0 || s.start(b) > s.start(a)) && moving.has(to)) {
    const still = [...s.boxes].filter(([one]) => !moving.has(one)).map(([, box]) => box);
    const wish = row(s.end(a) + s.gap, s.gap, middle), boxes = slide(wish, aside(s, wish, still, s.inGroup)), least = s.end(boxes.at(-1)!) + s.gap - s.start(b);
    const by = onLine(boxes) || boxes[0][s.cross] === wish[0][s.cross] ? onward(s, moving, least, boxes) : undefined;
    if (by !== undefined) return placed(boxes, shifted(s, moving, by));
  }
  // Nothing can make room, or the line leads back or across: a tight place on it, or the nearest one beside it.
  const tight = room >= length + (chain.length + 1) * GROUP_PAD;
  if (returns && !tight) return between(scene, id, fresh, upstream, false);
  // Too many to lie side by side: the others stay where they are.
  const span: [number, number] = [Math.min(s.start(a), s.start(b)), Math.max(s.end(a), s.end(b))];
  if (!tight && chain.length > 1 && length + (chain.length - 1) * GROUP_PAD > span[1] - span[0]) return between(scene, id, NONE, upstream, false);
  const gap = tight ? (room - length) / (chain.length + 1) : GROUP_PAD, half = (s.start(a) + s.end(a) + s.start(b) + s.end(b)) / 4, boxes = row(tight ? s.end(a) + gap : half - (length + (chain.length - 1) * gap) / 2, gap, tight ? middle : (s.middle(a) + s.middle(b)) / 2);
  const across = aside(s, boxes, all, s.inGroup), along = aside(s, boxes, all, s.inGroup, span);
  return placed(Math.abs(along) < Math.abs(across) ? slide(boxes, along, true) : slide(boxes, across));
}

/** Puts a step that has just been drawn after another one: on its line, or below the branches that are there. */
function behind(s: Scene, id: string): Map<string, Spot> {
  const from = s.before(id)[0], a = s.boxes.get(from)!, own = s.boxes.get(id)!;
  const others = s.after(from).filter((one) => one !== id).map((one) => s.boxes.get(one)!).filter((box) => s.start(box) >= s.end(a));
  s.boxes.delete(id);
  const box = { ...own, [s.main]: others.length ? Math.min(...others.map(s.start)) : s.end(a) + s.gap,
    [s.cross]: Math.round(others.length ? Math.max(...others.map((other) => other[s.cross] + other[s.wide])) + BESIDE : s.middle(a) - own[s.wide] / 2) };
  return new Map([[id, { ...box, [s.cross]: box[s.cross] + aside(s, [box], [...s.boxes.values()], true) }]]);
}

/** Puts a step that has just been drawn before the one it leads to. */
function ahead(s: Scene, id: string): Map<string, Spot> {
  const b = s.boxes.get(s.after(id)[0])!, own = s.boxes.get(id)!;
  s.boxes.delete(id);
  const box = { ...own, [s.main]: s.start(b) - s.gap - own[s.long], [s.cross]: Math.round(s.middle(b) - own[s.wide] / 2) };
  return new Map([[id, { ...box, [s.cross]: box[s.cross] + aside(s, [box], [...s.boxes.values()], true) }]]);
}

/** Leaves a step where it was put, or moves it to the nearest free place, along the flow or across. */
function beside(s: Scene, id: string): Map<string, Spot> {
  const own = s.boxes.get(id)!;
  s.boxes.delete(id);
  const still = [...s.boxes.values()], across = aside(s, [own], still, s.inGroup), along = aside(s, [own], still, s.inGroup, [-Infinity, Infinity]);
  return new Map([[id, Math.abs(along) < Math.abs(across) ? { ...own, [s.main]: own[s.main] + along } : { ...own, [s.cross]: own[s.cross] + across }]]);
}

/** A group that grew around its contents pushes what it leads to, up to the board. undefined: it runs into something that does not make room. */
function outside(before: FlowDoc, after: FlowDoc, group: string | null, held: ReadonlySet<string>): Op[] | undefined {
  const ops: Op[] = [], outerOf = (id: string) => before.nodes.find((node) => node.id === id)!.group ?? null;
  let work = after;
  for (let id = group; id; id = outerOf(id)) {
    const outer = outerOf(id), was = sceneOf(before, outer).boxes.get(id)!;
    let s = sceneOf(work, outer, held);
    const now = s.boxes.get(id)!, next = s.after(id).filter((one) => !s.fixed(one) && s.start(s.boxes.get(one)!) >= s.end(was));
    if (now.width <= was.width && now.height <= was.height) break;
    // What the group leads to keeps its distance, up to the usual one.
    const least = Math.max(0, ...next.map((one) => { const at = s.start(s.boxes.get(one)!); return s.end(now) + Math.min(s.gap, at - s.end(was)) - at; }));
    const moving = following(s, next, leading(work, id)), by = least > 0 ? onward(s, moving, least) : undefined;
    if (by !== undefined) {
      const list = moves(work, new Map(shifted(s, moving, by)));
      work = applyOps(work, list);
      ops.push(...list);
      s = sceneOf(work, outer, held);
    }
    if ([...s.boxes].some(([one, box]) => one !== id && touch(box, now) && !touch(box, was))) return;
  }
  return ops;
}

/** Free places for one step in its group, the nearest to the middle of its neighbours, or to where it was put, first. Those that leave the group as it is come before all others, and on the line before the one neighbour or behind the other is only for when nothing else is left. */
function* within(doc: FlowDoc, s: Scene, id: string, group: string): Generator<Spot> {
  const own = s.boxes.get(id)!, ends = [...s.before(id).slice(0, 1), ...s.after(id).slice(0, 1)].map((one) => s.boxes.get(one)!), around = ends.length ? ends : [own];
  s.boxes.delete(id);
  const others = [...s.boxes.values()], node = doc.nodes.find((item) => item.id === group)!, size = measure(doc).get(group)!, inset = frameInset(node, doc.flow.layout);
  const right = size.width - inset.x - own.width, bottom = size.height - inset.bottom - own.height;
  const spots = (axis: 'x' | 'y', long: 'width' | 'height', first: number, last: number) => {
    const wish = around.reduce((sum, box) => sum + box[axis] + box[long] / 2, 0) / around.length - own[long] / 2;
    const all = [wish, first, last, ...others.flatMap((box) => [box[axis], box[axis] + box[long] + BESIDE, box[axis] - BESIDE - own[long], box[axis] + box[long] + GROUP_PAD, box[axis] - GROUP_PAD - own[long]])];
    return [...new Set(all.map(Math.round))].filter((at) => at >= first).map((at) => ({ at, off: Math.abs(at - wish) }));
  };
  const past = (spot: Spot) => { const [a, b] = ends, box = { ...own, x: spot.x, y: spot.y }; return !!b && s.start(a) < s.start(b) && (s.level(box, a) && s.start(box) < s.start(a) || s.level(box, b) && s.end(box) > s.end(b)); };
  const down = spots('y', 'height', inset.y, bottom);
  const free = spots('x', 'width', inset.x, right).flatMap((x) => down.map((y) => ({ x: x.at, y: y.at, off: x.off + y.off })))
    .sort((a, b) => a.off - b.off).filter(({ x, y }) => !others.some((box) => near(s, { ...own, x, y }, box)));
  for (const some of [free.filter((spot) => !past(spot)), free.filter(past)]) {
    for (const { x, y } of some) if (x <= right && y <= bottom) yield { x, y };
    // Only how far the group would grow counts from here on.
    const tried = new Set<string>();
    for (const { x, y } of some) {
      const grown = Math.max(x, right) + ',' + Math.max(y, bottom);
      if ((x > right || y > bottom) && !tried.has(grown)) { tried.add(grown); yield { x, y }; }
    }
  }
}

/** Written without coordinates. The canvas gives these a place when it reads the board. */
const unplaced = (doc: FlowDoc, id: string) => {
  const { x, y, pinned, parent, group } = doc.nodes.find((node) => node.id === id)!;
  return !pinned && (!x && !y && !!parent || doc.nodes.some((node) => node.id !== id && !node.pinned && node.x === x && node.y === y && (node.group ?? null) === (group ?? null)));
};

/** The first places for a step, as edits, that run into nothing. undefined: its group is hemmed in and has no place for it. */
function seated(doc: FlowDoc, drawn: FlowDoc, id: string, held: ReadonlySet<string>, wish: (s: Scene) => ReadonlyMap<string, Spot>): Op[] | undefined {
  const group = drawn.nodes.find((node) => node.id === id)!.group ?? null, scene = () => sceneOf(drawn, group, held);
  const fits = (places: ReadonlyMap<string, Spot>) => { const own = moves(drawn, places), rest = outside(doc, applyOps(drawn, own), group, held); return rest && [...own, ...rest]; };
  const at = scene(), first = group && !at.before(id).length && at.after(id).length ? undefined : fits(wish(at));
  if (first || !group) return first;
  for (const spot of within(doc, scene(), id, group)) { const found = fits(new Map([[id, spot]])); if (found) return found; }
}

/**
 * The places that go with a step which `ops` add, after a node or into a line. The step in `ops` gets its own place, and what
 * gives way to it comes back as edits of places alone. undefined: there is no place for it that runs into nothing.
 */
export function placeStep(doc: FlowDoc, ops: Op[], id: string, made: MadeSteps = { fresh: new Set(), held: new Set() }): Op[] | undefined {
  const drawn = applyOps(doc, ops), around = drawn.edges.flatMap(({ source, target }) => source === id ? [target] : target === id ? [source] : []);
  // Beside one without a place of its own it is left without one too, so that the canvas lays them out together.
  const loose = around.find((one) => !made.fresh.has(one) && !made.held.has(one) && unplaced(doc, one));
  if (loose !== undefined) { const { x, y } = doc.nodes.find((node) => node.id === loose)!; return ops.map((op) => op.op === 'node.add' && op.node.id === id ? { ...op, node: { ...op.node, x, y } } : op); }
  const all = seated(doc, drawn, id, made.held, (s) => {
    const [from, to] = [s.before(id).length, s.after(id).length];
    return from && to ? between(s, id, made.fresh, leading(drawn, id)) : from ? behind(s, id) : to ? ahead(s, id) : beside(s, id);
  });
  return all && merged(ops, all);
}

/** Keeps a step which `ops` add where it was put, or takes it to the nearest free place when something lies there. undefined: as above. */
export function clearStep(doc: FlowDoc, ops: Op[], id: string, { held }: MadeSteps): Op[] | undefined {
  if (!covers(doc, ops)) return ops;
  const all = seated(doc, applyOps(doc, ops), id, held, (s) => beside(s, id));
  return all && merged(ops, all);
}

/** The places written into the edits of the same nodes, and the rest behind them. */
function merged(ops: Op[], places: Op[]): Op[] {
  const sets = new Map<string, Extract<Op, { op: 'node.update' }>['set']>();
  for (const op of places) if (op.op === 'node.update') sets.set(op.id, { ...sets.get(op.id), ...op.set });
  const placed = ops.map((op): Op => {
    if (op.op !== 'node.add' && op.op !== 'node.update') return op;
    const id = op.op === 'node.add' ? op.node.id : op.id, set = sets.get(id);
    if (!set) return op;
    sets.delete(id);
    return op.op === 'node.add' ? { ...op, node: { ...op.node, ...set as Partial<FlowNode> } } : { ...op, set: { ...op.set, ...set } };
  });
  return [...placed, ...[...sets].map(([id, set]): Op => ({ op: 'node.update', id, set }))];
}

/** The nodes of each container that lie on one another, as pairs. Where those lie that the canvas gives a place is not known here. */
function piles(doc: FlowDoc): Map<string, [string, string]> {
  const sizes = measure(doc), found = new Map<string, [string, string]>(), rooms = new Map<string | null, [string, Box][]>();
  for (const { id, group, x, y } of doc.nodes) if (!unplaced(doc, id)) (rooms.get(group ?? null) ?? rooms.set(group ?? null, []).get(group ?? null)!).push([id, { x, y, ...sizes.get(id)! }]);
  for (const room of rooms.values()) room.forEach(([one, a], i) => { for (const [other, b] of room.slice(i + 1)) if (touch(a, b)) found.set(JSON.stringify([one, other].sort()), [one, other]); });
  return found;
}

/** Takes what an edit brought onto something else to the nearest free place. free: the nodes it may move, those before others that it should. What lay on one another before stays. */
export function uncovered(before: FlowDoc, after: FlowDoc, free: readonly string[]): FlowDoc {
  const left = new Set(piles(before).keys()), rank = new Map(free.map((id, i) => [id, i]));
  for (;;) {
    const pair = [...piles(after)].find(([key]) => !left.has(key));
    if (!pair) return after;
    left.add(pair[0]);
    const [id] = pair[1].filter((one) => rank.has(one)).sort((a, b) => rank.get(a)! - rank.get(b)!);
    if (id !== undefined) after = applyOps(after, seated(after, after, id, NONE, (s) => beside(s, id)) ?? []);
  }
}

/** Whether edits bring nodes onto one another. hands: only what these nodes, placed by a person, have a part in. */
export function covers(doc: FlowDoc, ops: Op[], hands?: ReadonlySet<string>): boolean {
  if (hands?.size === 0) return false;
  const after = applyOps(doc, ops), now = piles(doc), groups = new Map(after.nodes.map(({ id, group }) => [id, group])), touched = new Set(hands);
  // A group is as large as what was put into it.
  for (const id of touched) { const group = groups.get(id); if (group) touched.add(group); }
  return [...piles(after)].some(([key, pair]) => !now.has(key) && (!hands || pair.some((id) => touched.has(id))));
}
