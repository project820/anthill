import { isPictureFile } from './files.ts';
import type { FlowDoc, FlowNode, LayoutDir, Port } from './types.ts';

// How large nodes are drawn. The canvas and whoever places nodes without one read the same sizes.

/** The room between a node and the one after it along the flow. */
export const RANK_GAP = { LR: 72, TB: 64 };
export const PORT_ROW = 20;
export const GROUP_HEAD = 40;
export const GROUP_PAD = 24;
/** Side margin inside a group: room for the inner sockets and their port labels. */
export const GROUP_SIDE = 88;
/** Between a card inside a group and the frame, and the least that a line inside leaves of it. */
export const GROUP_ROOM = 36, FRAME_CLEAR = 10;
export type Inset = { x: number; y: number; bottom: number };
/**
 * The margins around the contents of an open group: room for a line that turns back or passes a card, and at least
 * FRAME_CLEAR between that line and the frame or the title. Named ports need more, for their labels.
 */
export function frameInset(node: FlowNode, direction: LayoutDir): Inset {
  const ports = hasPortNames(node), lr = direction === 'LR', along = ports && !lr ? 64 : GROUP_ROOM;
  return { x: ports && lr ? GROUP_SIDE : GROUP_ROOM, y: GROUP_HEAD + along, bottom: along };
}
/** The margins groups had before. Boards drawn with them are widened when they are read. */
export function tightInset(node: FlowNode, direction: LayoutDir): Inset {
  const ports = hasPortNames(node), lr = direction === 'LR';
  return { x: ports && lr ? GROUP_SIDE : GROUP_PAD, y: GROUP_HEAD + (ports && !lr ? 64 : 16), bottom: ports && !lr ? 64 : GROUP_PAD };
}
/** How far across the flow the lines of a node run. Those of an open group stand below its title, at the middle of its floor. */
export function lineOf(node: Pick<FlowNode, 'kind' | 'collapsed'>, size: { width: number; height: number }, direction: LayoutDir) {
  if (direction !== 'LR') return size.width / 2;
  return (size.height + (node.kind === 'group' && !node.collapsed ? GROUP_HEAD : 0)) / 2;
}
/** A folded group: a card with its title and count, and a row for each named port below them. */
export const titleLength = (node: FlowNode) => [...node.title].reduce((n, c) => n + (c.charCodeAt(0) > 255 ? 1 : .55), 0);
/** An open group is at least as wide as a readable title. */
const openWidth = (node: FlowNode) => Math.round(Math.max(240, Math.min(400, titleLength(node) * 13 + 130)));
export function foldedHead(node: FlowNode) {
  const lines = Math.min(3, Math.max(1, Math.ceil(titleLength(node) / 11)));
  return 14 + lines * 20 + 22;
}
export function foldedSize(node: FlowNode, direction: LayoutDir) {
  const rows = nameRows(node);
  const lr = direction === 'LR';
  const bands = lr ? 0 : (portNames(node, 'in') ? NAME_BAND : 0) + (portNames(node, 'out') ? NAME_BAND : 0);
  return { width: Math.max(208, lr ? 0 : rows * 72 + 24), height: foldedHead(node) + 6 + (lr ? rows * PORT_ROW : bands) };
}

/** Ports a node shows on one side. A node without declared ports has one implicit port. */
export function portsOf(node: Pick<FlowNode, 'inputs' | 'outputs'>, side: 'in' | 'out'): Port[] {
  const list = side === 'in' ? node.inputs : node.outputs;
  return list?.length ? list : [{ id: side === 'in' ? 'in' : 'out', label: '' }];
}
export const labelledPorts = (node: FlowNode, side: 'in' | 'out') =>
  (side === 'in' ? node.inputs : node.outputs)?.length ? portsOf(node, side) : [];
const automatic = /^(?:(?:기본 )?(?:입력|출력)\s*\d*)?$/;
export const isNamed = (port?: Pick<Port, 'label' | 'labelLiteral'>) => !!port && (port.labelLiteral === true && !!port.label.trim() || !automatic.test(port.label.trim()));
/** The words beside the sockets of one side. A single socket nobody named needs none. */
export function portNames(node: FlowNode, side: 'in' | 'out'): string[] | undefined {
  const ports = labelledPorts(node, side);
  if (!(ports.length > 1 || ports.some(isNamed))) return undefined;
  return ports.map((port, i) => (port.labelLiteral ? port.label : port.label.trim().replace(/^기본 /, '')) || (side === 'in' ? '입력 ' : '출력 ') + (i + 1));
}
/** What to call each port of a side when one of them has to be named. No two are called the same. Nothing where a node has none of its own. */
export function portCalls(node: Pick<FlowNode, 'inputs' | 'outputs'>, side: 'in' | 'out'): { id: string; name: string }[] {
  const list = (side === 'in' ? node.inputs : node.outputs) ?? [], names = list.map(({ label }, i) => label.trim() || (side === 'in' ? '입력 ' : '출력 ') + (i + 1));
  const taken = new Set(names);
  return list.map(({ id }, i) => {
    let name = names[i];
    if (names.filter((one) => one === name).length > 1) for (name += ' (' + (i + 1) + '번째)'; taken.has(name);) name += '*';
    taken.add(name);
    return { id, name };
  });
}
export const hasPortNames = (node: FlowNode) => !!(portNames(node, 'in') || portNames(node, 'out'));
/** How many rows of names a node needs. A single socket nobody named takes no more room than one that was never declared. */
const nameRows = (node: FlowNode) => Math.max(portNames(node, 'in')?.length ?? 0, portNames(node, 'out')?.length ?? 0);
/** Height of a row of names along the top or bottom edge when the flow runs downwards. */
export const NAME_BAND = 16;

/** Room for what is attached: small pictures, or the name of a file. */
export const filesTall = (node: Pick<FlowNode, 'files'>) => !node.files?.length ? 0 : node.files.some(isPictureFile) ? node.files.length === 1 ? 118 : 66 : 24;
/** Size of a plain (non-group) node from its kind, shape, fixed width, font size and labelled ports. */
export function baseSize(node: FlowNode, direction: LayoutDir = 'LR'): { width: number; height: number } {
  const shape = node.style?.shape;
  let width = 176, height = 64;
  if (node.kind === 'start' || node.kind === 'end') { width = 128; height = 48; }
  if (node.kind === 'gate') {
    const gw = typeof node.style?.width === 'number' ? Math.max(48, Math.min(240, node.style.width)) : 80;
    return { width: gw, height: Math.max(Math.round(gw * 0.75), portsOf(node, 'in').length * PORT_ROW + 16) };
  }
  if (shape === 'circle') { width = 96; height = 96; }
  if (shape === 'diamond') { width = 184; height = 96; }
  if (typeof node.style?.width === 'number') width = Math.max(64, Math.min(640, node.style.width));
  height += Math.max(0, (node.style?.font_size ?? 13) - 13) * 2;
  const rows = nameRows(node);
  if (rows && direction === 'LR') height = Math.max(height, 40 + rows * PORT_ROW + 8);
  if (rows && direction === 'TB') {
    width = Math.max(width, rows * 72 + 24);
    height += (portNames(node, 'in') ? NAME_BAND : 0) + (portNames(node, 'out') ? NAME_BAND : 0);
  }
  height += filesTall(node);
  return { width, height };
}

/**
 * Sizes of every node. Groups wrap their children (child positions are relative to the group).
 * A size kept with a group is the room it has with everything inside open. While a group inside is folded that room would
 * stand empty, so the outer one closes around what is seen and grows again when the inner one opens.
 */
export function measure(doc: FlowDoc, insetOf = frameInset): Map<string, { width: number; height: number }> {
  const sizes = new Map<string, { width: number; height: number }>();
  const children = new Map<string, FlowNode[]>();
  for (const node of doc.nodes) if (node.group) (children.get(node.group) ?? children.set(node.group, []).get(node.group)!).push(node);
  /** Groups that are folded or hold a folded one. */
  const slack = new Set<string>();
  const visit = (node: FlowNode, depth = 0): { width: number; height: number } => {
    const known = sizes.get(node.id);
    if (known) return known;
    let size = baseSize(node, doc.flow.layout);
    if (node.kind === 'group') {
      const rows = nameRows(node);
      if (node.collapsed) { size = foldedSize(node, doc.flow.layout); slack.add(node.id); }
      else {
        const inset = insetOf(node, doc.flow.layout);
        let right = openWidth(node), bottom = GROUP_HEAD + 96;
        for (const child of depth < 32 ? children.get(node.id) ?? [] : []) {
          const inner = visit(child, depth + 1);
          if (slack.has(child.id) && !node.link) slack.add(node.id);
          right = Math.max(right, child.x + inner.width + inset.x);
          bottom = Math.max(bottom, child.y + inner.height + inset.bottom);
        }
        const kept = slack.has(node.id) ? undefined : node;
        size = { width: Math.max(right, kept?.w ?? 0), height: Math.max(bottom, kept?.h ?? 0, GROUP_HEAD + rows * PORT_ROW + GROUP_PAD) };
      }
    }
    sizes.set(node.id, size);
    return size;
  };
  for (const node of doc.nodes) visit(node);
  return sizes;
}
