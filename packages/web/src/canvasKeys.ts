import type { FlowDoc, FlowEdge, FlowNode } from '@aflow/core';
import { autoArranged, isHidden, isInside, nodeIndex, treeOf, type Box } from './diagram.ts';

type Key = Pick<KeyboardEvent, 'key'> & Partial<Pick<KeyboardEvent, 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey' | 'isComposing' | 'keyCode'>>;
type Caret = Pick<HTMLInputElement, 'value' | 'selectionStart' | 'selectionEnd'>;
export type Arrow = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight';
export type TitleMode = 'ready' | 'typing' | 'rename' | 'create';
export type TitleAction = 'child' | 'sibling' | 'commit' | 'cancel' | 'blur' | Arrow;

export function isArrow(key: string): key is Arrow {
  return key === 'ArrowLeft' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowDown';
}

// React Flow skips events from inputs. Keep its default 5px step and Shift multiplier while waiting for text.
export function nudgePosition(event: Key, { x, y }: Pick<FlowNode, 'x' | 'y'>) {
  if (event.isComposing || event.keyCode === 229 || !(event.shiftKey || event.metaKey || event.ctrlKey || event.altKey)) return;
  const step = event.shiftKey ? 20 : 5;
  switch (event.key) {
    case 'ArrowLeft': return { x: x - step, y };
    case 'ArrowRight': return { x: x + step, y };
    case 'ArrowUp': return { x, y: y - step };
    case 'ArrowDown': return { x, y: y + step };
  }
}

export function titleKey(event: Key, field: Caret, mode: TitleMode): TitleAction | undefined {
  const { key } = event;
  if (mode === 'ready' || event.isComposing || event.keyCode === 229) return;
  if (key === 'Escape') return 'cancel';
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return key === 'Enter' ? 'commit' : undefined;
  if (key === 'Tab') return 'child';
  if (key === 'Enter') return mode === 'create' ? 'sibling' : 'commit';
  // Editing an existing name keeps native caret motion. A new title can flow directly into navigation.
  if (mode !== 'create' || !isArrow(key) || field.selectionStart !== field.selectionEnd) return;
  if (key === 'ArrowLeft' && field.selectionStart !== 0) return;
  if (key === 'ArrowRight' && field.selectionEnd !== field.value.length) return;
  return key;
}

export function insertionTarget(doc: FlowDoc, anchor: FlowNode, mode: 'child' | 'sibling'): {
  parent: string | null; group: string | null; link?: Pick<FlowEdge, 'source_port' | 'when' | 'type'> | null;
} {
  const group = anchor.group ?? null;
  if (mode === 'sibling') {
    const parent = treeOf(doc, group).parentOf.get(anchor.id) ?? null;
    // A layout parent alone doesn't imply an execution path. Reuse only an unambiguous incoming branch.
    const incoming = doc.edges.filter(edge => edge.target === anchor.id);
    if (incoming.length !== 1 || incoming[0].source !== parent || anchor.kind === 'note') return { parent, group, link: null };
    const { source_port, when, type } = incoming[0];
    return { parent, group, link: { source_port, when, type } };
  }
  if (anchor.kind === 'group') return { parent: null, group: anchor.id };
  return { parent: anchor.id, group };
}

export function nextNode(doc: FlowDoc, placed: Map<string, Box>, id: string | undefined, arrow: Arrow): string | undefined {
  if (!id) return treeOf(doc, null).children.get(null)?.[0];
  const node = nodeIndex(doc).get(id);
  if (!node || isHidden(doc, node)) return;
  const horizontal = arrow === 'ArrowRight' || arrow === 'ArrowLeft';
  const forward = arrow === 'ArrowRight' || arrow === 'ArrowDown';
  if (!autoArranged(doc)) {
    if (node.kind === 'group' && !node.collapsed && forward) {
      const first = treeOf(doc, id).children.get(null)?.[0];
      if (first) return first;
    }
    const origin = placed.get(id)!;
    let best: string | undefined, score = Infinity;
    for (const candidate of doc.nodes) {
      if (candidate === node || isHidden(doc, candidate) || isInside(doc, id, candidate.id)) continue;
      const box = placed.get(candidate.id)!;
      const dx = box.x + box.width / 2 - origin.x - origin.width / 2;
      const dy = box.y + box.height / 2 - origin.y - origin.height / 2;
      const ahead = (forward ? 1 : -1) * (horizontal ? dx : dy);
      const across = Math.abs(horizontal ? dy : dx);
      // Prefer an aligned neighbour over a closer but nearly perpendicular one.
      // Something beside this card is not above or below it, whatever a few pixels say.
      if (ahead <= (horizontal ? origin.width : origin.height) / 2 || ahead + 2 * across >= score) continue;
      best = candidate.id;
      score = ahead + 2 * across;
    }
    return best ?? (forward ? undefined : node.group ?? undefined);
  }

  const group = node.group ?? null;
  const tree = treeOf(doc, group);
  const parent = tree.parentOf.get(id) ?? null;
  if (horizontal !== (doc.flow.layout === 'LR')) {
    const siblings = tree.children.get(parent) ?? [];
    return siblings[siblings.indexOf(id) + (forward ? 1 : -1)];
  }
  if (!forward) return parent ?? group ?? undefined;
  if (node.kind === 'group' && !node.collapsed) {
    const first = treeOf(doc, id).children.get(null)?.[0];
    if (first) return first;
  }
  let next = tree.children.get(id)?.[0];
  // Leaving a nested branch may cross several groups before reaching the next connection.
  let container = group;
  for (let depth = 0; !next && container && depth < 64; depth++) {
    const outer = nodeIndex(doc).get(container)?.group ?? null;
    next = treeOf(doc, outer).children.get(container)?.[0];
    container = outer;
  }
  return next;
}

// Value an inline edit would submit, including the no-input Tab case.
export function titleEdit(initial:string, current:string, draft:string):string|null|false {
  if(draft===initial || !draft.trim() || draft.trim()===current)return null;
  return current===initial?draft.trim():false;
}

// The editor can stay mounted behind a project or an automation.
export function boardAcceptsInput(frame:Pick<Element,'closest'>|null){
  return !!frame&&!frame.closest('[hidden],[inert]');
}
