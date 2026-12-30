import { ui } from './i18n.ts';
import type { FlowDoc, Op } from '@aflow/core';
import type { SubmarineView } from './submarineSession.ts';

export { waysOf } from '@aflow/core';

/** What a card says about an edit of several steps. It is read from the ops, so it is what will be saved and not what someone wrote about it. */

/** The names as they will be: a new node has none on the board yet, and a renamed one still has the old one there. */
export function namesAfter(ops: readonly Op[], title: (id: string) => string): (id: string) => string {
  const names = new Map<string, string>();
  for (const op of ops) {
    const name = op.op === 'node.add' ? op.node.displayTitle ?? op.node.title : op.op === 'node.update' ? op.set.displayTitle ?? op.set.title : undefined;
    if (name && (op.op === 'node.add' || op.op === 'node.update')) names.set(op.op === 'node.add' ? op.node.id : op.id, name);
  }
  return (id) => names.get(id) ?? title(id);
}

/** How much changes, in few words. */
export function changesOf(ops: readonly Op[]): string {
  const added = new Set(ops.flatMap((op) => op.op === 'node.add' ? [op.node.id] : op.op === 'edge.add' ? [op.edge.id] : []));
  const ids = (found: (op: Op) => string | undefined) => new Set(ops.map(found).filter((id) => id !== undefined)).size;
  return ([
    ['새 노드 {0}', ids((op) => op.op === 'node.add' ? op.node.id : undefined)], ['새 연결 {0}', ids((op) => op.op === 'edge.add' ? op.edge.id : undefined)],
    ['바뀌는 연결 {0}', ids((op) => op.op === 'edge.update' && !added.has(op.id) && (op.set.source || op.set.target) ? op.id : undefined)],
    ['바뀌는 이름 {0}', ids((op) => op.op === 'node.update' && !added.has(op.id) && (op.set.title ?? op.set.displayTitle) != null ? op.id : undefined)],
    ['바뀌는 본문 {0}', ids((op) => op.op === 'node.update' && !added.has(op.id) && op.set.body !== undefined ? op.id : undefined)],
    ['바뀌는 선의 글 {0}', ids((op) => op.op === 'edge.update' && !added.has(op.id) && (op.set.label !== undefined || op.set.description !== undefined) ? op.id : undefined)],
    ['지우는 노드 {0}', ids((op) => op.op === 'node.delete' ? op.id : undefined)], ['끊는 연결 {0}', ids((op) => op.op === 'edge.delete' ? op.id : undefined)],
  ] as const).filter(([, count]) => count).map(([source, count]) => ui(source, count)).join(' · ');
}

/** Whether the preview of a whole board waits for the button. */
export const wholeView = ({ phase, shown }: Pick<SubmarineView, 'phase' | 'shown'>) => !!shown?.whole && (phase === 'confirm' || phase === 'saving');

/** One text as it changes. Of what stays the same around the change only the near part is kept. */
export interface TextChange { name: string; lead: string; was: string; now: string; tail: string }
const NEAR = 40;
function changed(name: string, before: string, after: string): TextChange {
  const a = [...before], b = [...after];
  let start = 0, end = 0;
  while (start < Math.min(a.length, b.length) && a[start] === b[start]) start += 1;
  // A word that changed is shown whole.
  while (start > 0 && start < Math.max(a.length, b.length) && !/\s/.test(a[start - 1])) start -= 1;
  while (end < Math.min(a.length, b.length) - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end += 1;
  while (end > 0 && !/\s/.test(a[a.length - end])) end -= 1;
  const lead = a.slice(0, start), tail = a.slice(a.length - end);
  return { name, was: a.slice(start, a.length - end).join(''), now: b.slice(start, b.length - end).join(''),
    lead: (lead.length > NEAR ? '…' : '') + lead.slice(-NEAR).join(''), tail: tail.slice(0, NEAR).join('') + (tail.length > NEAR ? '…' : '') };
}
/** How the texts of an edit change, for the card. */
export function textsOf(ops: readonly Op[], doc: Pick<FlowDoc, 'nodes' | 'edges'> | undefined, name: (id: string) => string): TextChange[] {
  return ops.flatMap((op): TextChange[] => {
    if (op.op === 'node.add' && op.node.body?.trim()) return [changed(ui('{0}의 본문', name(op.node.id)), '', op.node.body)];
    if (op.op === 'node.update' && op.set.body !== undefined) return [changed(ui('{0}의 본문', name(op.id)), doc?.nodes.find(({ id }) => id === op.id)?.body ?? '', op.set.body)];
    if (op.op === 'edge.add' && op.edge.description?.trim()) return [changed(ui('{0} 선의 설명', name(op.edge.source) + ' → ' + name(op.edge.target)), '', op.edge.description)];
    if (op.op === 'edge.update' && op.set.description !== undefined) {
      const line = doc?.edges.find(({ id }) => id === op.id), ends = { ...line, ...op.set };
      return [changed(ends.source && ends.target ? ui('{0} 선의 설명', name(ends.source) + ' → ' + name(ends.target)) : ui('선의 설명'), line?.description ?? '', op.set.description ?? '')];
    }
    return [];
  });
}
