import {
  appLocales, newId, tr, type FlowDoc, type Op,
  appendFlowSource, appendIdeaSource, ideaSources, maxIdeaTitle, sourceTitle, validFlowSource, validSource,
  type FlowSource, type IdeaSource,
} from '@aflow/core';
import { ApiError } from './api.ts';
import { ui } from './i18n.ts';
import { boxes, displayDocument } from './diagram.ts';

export {
  maxIdeaTitle, appendIdeaSource, sourceTitle, readIdeaSources, readFlowSource, ideaSources, ideaText, updateIdeaText,
  type FlowSource, type IdeaSource,
} from '@aflow/core';

export type FlowLoad =
  | { status: 'loading' | 'missing' | 'forbidden' | 'error' }
  | { status: 'ready'; source: FlowSource; references?: IdeaSource[] };

export async function loadFlowSource(
  getFlow: (id: string) => Promise<{ doc: FlowDoc }>, flowId: string, currentId: string, includeNodes = false,
): Promise<FlowLoad> {
  if (flowId === currentId) return { status: 'error' };
  try {
    const { doc } = await getFlow(flowId);
    if (doc.flow.id !== flowId) return { status: 'error' };
    const source = {
      flowId, rev: doc.flow.rev, title: sourceTitle(doc.flow.title),
      nodeCount: doc.nodes.length, edgeCount: doc.edges.length,
    };
    if (!validFlowSource(source)) return { status: 'error' };
    return { status: 'ready', source, ...(includeNodes ? { references: ideaSources(doc, flowId, currentId) } : {}) };
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return { status: 'missing' };
    if (error instanceof ApiError && error.status === 403) return { status: 'forbidden' };
    return { status: 'error' };
  }
}

export function flowSourceStatus(saved: FlowSource, load: FlowLoad) {
  if (load.status !== 'ready') return load.status;
  const current = load.source;
  if (current.flowId !== saved.flowId) return 'error';
  return current.rev !== saved.rev || current.title !== saved.title ||
    current.nodeCount !== saved.nodeCount || current.edgeCount !== saved.edgeCount ? 'updated' : 'current';
}

export function newFlowIdea(doc: FlowDoc, source: FlowSource) {
  if (doc.flow.mode !== 'concept' || !validFlowSource(source) || source.flowId === doc.flow.id) return null;
  const title = ui('보드 · {0}', sourceTitle(source.title)).slice(0, maxIdeaTitle);
  return placeIdea(doc, title, appendFlowSource('', source));
}

export function newIdea(doc: FlowDoc, name: string, source?: IdeaSource): { id: string; ops: Op[] } | null {
  if (doc.flow.mode !== 'concept' || (source && (!validSource(source) || source.flowId === doc.flow.id))) return null;
  const title = source ? sourceTitle(source.title) : name.trim();
  if (!title || title.length > maxIdeaTitle) return null;
  return placeIdea(doc, title, source ? appendIdeaSource('', source) : '');
}

function placeIdea(doc: FlowDoc, title: string, body: string): { id: string; ops: Op[] } {
  const view = displayDocument(doc);
  const placed = boxes(view);
  const horizontal = doc.flow.layout === 'LR';
  let x = 40, y = 40, order = -1;
  for (const node of view.nodes) {
    order = Math.max(order, node.order);
    if (node.group) continue;
    const box = placed.get(node.id)!;
    if (horizontal) y = Math.max(y, box.y + box.height + 48);
    else x = Math.max(x, box.x + box.width + 48);
  }
  const id = newId();
  return { id, ops: [{ op: 'node.add', node: {
    id, title, kind: 'draft', body, x, y, order: order + 1, pinned: true,
  } }] };
}

/** What a new board calls its only node before anything is written, in any app language. It says nothing about what the board is for. */
const starterTitles = new Set(['', ...['주제', '새 보드'].flatMap(source => appLocales.map(locale => tr(locale, source)))]);
export const isStarterTitle = (title: string) => starterTitles.has(title.trim());

const blankFields = new Set(['id', 'kind', 'title', 'body', 'parent', 'order', 'x', 'y', 'pinned']);

/** Only unconnected drafts with no saved content can be cleared automatically. */
export function blankTopics(doc: FlowDoc): string[] {
  const used = new Set([...doc.edges.flatMap(edge => [edge.source, edge.target]), ...doc.nodes.flatMap(node => [node.parent, node.group])]);
  return doc.nodes.filter(node =>
    node.kind === 'draft' && node.title === '' && node.body === '' && !node.parent && !node.pinned && !used.has(node.id) &&
    Object.entries(node).every(([field, value]) => value === undefined || blankFields.has(field))
  ).map(node => node.id);
}
