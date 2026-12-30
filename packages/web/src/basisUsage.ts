import { newId, type FlowDoc, type Op } from '@aflow/core';
import { GROUP_HEAD, GROUP_PAD, GROUP_SIDE, measure, nodeIndex } from './diagram.ts';

export function basisUsage(doc: FlowDoc): Map<string, string[]> {
  const nodes = nodeIndex(doc);
  const usage = new Map<string, string[]>();
  for (const group of doc.nodes) {
    if (group.kind !== 'group' || !group.basis?.length) continue;
    for (const id of new Set(group.basis)) {
      if (id === group.id || !nodes.has(id)) continue;
      const groups = usage.get(id);
      if (groups) groups.push(group.id);
      else usage.set(id, [group.id]);
    }
  }
  return usage;
}

type BasisChange =
  | { type: 'link' | 'unlink'; id: string }
  | { type: 'create'; title: string };

export function basisEdit(doc: FlowDoc, groupId: string, change: BasisChange): Op[] {
  const nodes = nodeIndex(doc);
  const group = nodes.get(groupId);
  if (group?.kind !== 'group') return [];
  const basis = group.basis ?? [];

  if (change.type !== 'create') {
    const linked = basis.includes(change.id);
    if (change.type === 'unlink') {
      return linked ? [{ op: 'node.update', id: groupId, set: { basis: basis.filter(id => id !== change.id) } }] : [];
    }
    if (linked || change.id === groupId || !nodes.has(change.id)) return [];
    return [{ op: 'node.update', id: groupId, set: { basis: [...basis, change.id] } }];
  }

  const title = change.title.trim();
  if (!title) return [];
  const sizes = measure(doc);
  let y = doc.flow.brainstorm?94:GROUP_HEAD + GROUP_PAD;
  let order = 0;
  for (const node of doc.nodes) {
    if (node.group !== groupId) continue;
    y = Math.max(y, node.y + (sizes.get(node.id)?.height ?? 0) + GROUP_PAD);
    order = Math.max(order, node.order + 1);
  }
  const id = newId();
  return [
    { op: 'node.add', node: { id, kind: 'note', title, group: groupId, x: doc.flow.brainstorm?210:GROUP_SIDE, y, order } },
    { op: 'node.update', id: groupId, set: { basis: [...basis, id] } },
  ];
}
