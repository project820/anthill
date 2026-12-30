import type { ItemHistory, ItemHistoryEntry, Op } from '@aflow/core';
import type { Store } from './store.ts';

const MOST = 200;
/** Where a thing stands. Moving it about is counted, not told. */
const places = new Set(['x', 'y', 'w', 'h', 'room', 'pinned', 'fixed', 'order', 'collapsed']);

/** Who made one node or line, and what happened to it since. Read from the same log every edit is written to. */
export function itemHistory(store: Store, flowId: string, id: string, since = -1): ItemHistory {
  const entries: ItemHistoryEntry[] = [];
  let created: ItemHistory['created'], moves = 0, there = false;
  for (const { rev, actor, ts, ops } of store.oplog(flowId, -1)) {
    if (rev <= since) {
      // Not theirs to read. Only that it was already there, so that bringing it back is not taken for making it.
      there ||= (ops as Op[]).some((op) => (op.op === 'node.add' ? op.node.id : op.op === 'edge.add' ? op.edge.id : op.op === 'flow.update' ? undefined : op.id) === id);
      continue;
    }
    let what: ItemHistoryEntry['what'] | undefined, title: string | undefined;
    const fields = new Set<string>();
    for (const op of ops as Op[]) {
      if (op.op === 'flow.update') continue;
      const own = op.op === 'node.add' ? op.node.id : op.op === 'edge.add' ? op.edge.id : op.id;
      if (own !== id) continue;
      if (op.op === 'node.add' || op.op === 'edge.add') {
        what = created || there ? 'restored' : 'created';
        there = true;
        if (op.op === 'node.add') title = op.node.title;
      } else if (op.op === 'node.delete' || op.op === 'edge.delete') {
        what = 'deleted';
        there = true;
      } else {
        there = true;
        for (const key of Object.keys(op.set)) fields.add(key);
        const set = op.set as { title?: string; label?: string };
        title = set.title ?? set.label ?? title;
      }
    }
    if (!what && !fields.size) continue;
    if (what === 'created') created = { actor, ts, rev };
    const told = [...fields].filter((key) => !places.has(key));
    if (!what && !told.length) { moves++; continue; }
    entries.push({ rev, actor, ts, what: what ?? 'changed', fields: told, ...(title?.trim() && { title: title.slice(0, 120) }) });
  }
  return { ...(created && { created }), entries: entries.slice(-MOST).reverse(), more: Math.max(0, entries.length - MOST), moves, partial: since >= 0 };
}
