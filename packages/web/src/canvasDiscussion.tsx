import { createContext, useContext } from 'react';
import type { BrainMark } from '@aflow/core';
import { IssueBadge, issueLabels } from './IssueBadge.tsx';

export type Marker = {
  kind: Exclude<BrainMark, 'none'>;
  decision?: 'keep' | 'discuss';
  comment: string;
};
export type Discussion = {
  markers: Map<string, Marker>;
  onPick: (id: string) => void;
  fitKey?: string;
  fitNodeIds?: string[];
};

export const DiscussionContext = createContext<Discussion | undefined>(undefined);
const stop = (event: { stopPropagation(): void }) => event.stopPropagation();

export function markerActions(id: string, pick: Discussion['onPick']) {
  return {
    onPointerDown(event: Pick<Event, 'stopPropagation' | 'preventDefault'>) { stop(event); event.preventDefault(); },
    onMouseDown: stop, onDoubleClick: stop, onKeyDown: stop, onKeyUp: stop,
    onClick(event: Pick<Event, 'stopPropagation'>) { stop(event); pick(id); },
  };
}

export function DiscussionMarker({ id, title, portGap }: { id: string; title: string; portGap?: number }) {
  const discussion = useContext(DiscussionContext);
  const marker = discussion?.markers.get(id);
  if (!discussion || !marker) return null;
  const kind = marker.decision ?? marker.kind;
  const label = issueLabels[kind];
  // Keep the edge nearest a socket fixed when zoom enlarges the badge.
  // Crowded bottom ports leave no room beside the last socket, so move below them.
  const position = portGap === undefined ? { right: 11, transformOrigin: 'right 55%' }
    : portGap < 76 ? { right: 0, top: 'calc(100% + 11px)', bottom: 'auto', transformOrigin: 'right top' }
    : { left: `max(50%, calc(100% - ${portGap - 11}px))`, transformOrigin: 'left 55%' };
  return <button type="button" className="discussion-marker nodrag nopan" data-issue={kind} style={position}
    title={marker.comment || label} aria-label={label + ' · ' + title} aria-description={marker.comment}
    {...markerActions(id, discussion.onPick)}>
    <IssueBadge kind={kind} />
  </button>;
}

type Part = { id: string; parent: string | null };

// A turn and its document may arrive in either order. The initial snapshot
// belongs to history, and only the turn's explicit node IDs identify its batch.
export function createDiscussionFit() {
  let initial: Set<string> | undefined;
  const seen = new Set<string>();
  return (nodes: Part[], discussion: Discussion | undefined, busy: boolean, selectedId?: string) => {
    const key = discussion?.fitKey;
    if (!initial) {
      if (nodes.length) initial = new Set(nodes.map(node => node.id));
      if (key) seen.add(key);
      return;
    }
    if (!key || seen.has(key)) return;
    if (busy) { seen.add(key); return; }
    const batch = discussion?.fitNodeIds;
    if (!batch?.length) return;
    for (const id of batch) {
      if (initial.has(id)) { seen.add(key); return; }
    }
    const byId = new Map(nodes.map(node => [node.id, node]));
    const targets = new Set(batch);
    for (const id of batch) {
      const node = byId.get(id);
      if (!node) return;
      if (node.parent) targets.add(node.parent);
    }
    seen.add(key);
    if (selectedId && !targets.has(selectedId)) return;
    return targets;
  };
}
