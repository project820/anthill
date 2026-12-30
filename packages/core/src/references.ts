import type {FlowDoc} from './types.ts';
export type IdeaSource = { flowId: string; nodeId: string; rev: number; title: string };
export type FlowSource = Omit<IdeaSource, 'nodeId'> & { nodeCount: number; edgeCount: number };
const sourceLine = '<!-- anthill:source ';
const flowLine = '<!-- anthill:source-flow ';
const sourceEnd = ' -->';
const safeId = /^[\p{L}\p{N}_][\p{L}\p{M}\p{N}_.:-]{0,127}$/u;
export const maxIdeaTitle = 160;

export function sourceTitle(title: string): string {
  const clean = title.replace(/[\x00-\x1f\x7f]/g, ' ').trim();
  // Titles can contain pasted paths or credentials too. Keep those out of the reference and picker.
  const pathCandidate=clean.replace(/(^|\s)[A-Z]\/[A-Z](?=\s|$)/g,'$1AB');
  const privateText = /\/\//.test(clean) || /(?:^|[\s("'=:])(?:[~.]?\/|[A-Za-z]:[\\/])|[^\s/]\/[\w.~-]|\\/.test(pathCandidate)
    || /\b(?:bearer\s+\S+|(?:api[ _-]?key|token|secret|password)\s*[:=]|[\w.+-]+@[\w.-]+\.[a-z]{2,}|sk-[\w-]{8,}|gh[pousr]_[\w]{8,})/i.test(clean);
  return privateText ? '제목 숨김' : clean.slice(0, maxIdeaTitle) || '제목 없음';
}

function validIndex(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function validBase(value: unknown): value is Omit<IdeaSource, 'nodeId'> {
  if (value === null || typeof value !== 'object') return false;
  const { flowId, title, rev } = value as Partial<IdeaSource>;
  return typeof flowId === 'string' && safeId.test(flowId) && typeof title === 'string' && validIndex(rev);
}

export function validSource(value: unknown): value is IdeaSource {
  return validBase(value) && 'nodeId' in value && typeof value.nodeId === 'string' && safeId.test(value.nodeId);
}

export function validFlowSource(value: unknown): value is FlowSource {
  return validBase(value) && !('nodeId' in value) && 'nodeCount' in value && validIndex(value.nodeCount) &&
    'edgeCount' in value && validIndex(value.edgeCount);
}

export function ideaSources(doc: FlowDoc, requestedId: string, currentId: string): IdeaSource[] {
  if (doc.flow.id !== requestedId || requestedId === currentId) return [];
  return doc.nodes.flatMap((node) => {
    const reference = { flowId: requestedId, nodeId: node.id, rev: doc.flow.rev, title: node.title };
    return validSource(reference) ? [{ ...reference, title: sourceTitle(reference.title) }] : [];
  });
}

function readMarker(line: string): IdeaSource | FlowSource | undefined {
  const prefix = line.startsWith(sourceLine) ? sourceLine : line.startsWith(flowLine) ? flowLine : null;
  if (!prefix || !line.endsWith(sourceEnd)) return;
  try {
    const value: unknown = JSON.parse(line.slice(prefix.length, -sourceEnd.length));
    if (prefix === sourceLine && validSource(value)) {
      const { flowId, nodeId, rev, title } = value;
      return { flowId, nodeId, rev, title: sourceTitle(title) };
    }
    if (prefix === flowLine && validFlowSource(value)) {
      const { flowId, rev, title, nodeCount, edgeCount } = value;
      return { flowId, rev, title: sourceTitle(title), nodeCount, edgeCount };
    }
  } catch {
    // Hand-edited or invalid markers stay in the editable text.
  }
}

export function readIdeaSources(body: string): IdeaSource[] {
  return body.split(/\r?\n/).map(readMarker).filter(validSource);
}

export function readFlowSource(body: string): FlowSource | undefined {
  if (!body.includes(flowLine)) return;
  return body.split(/\r?\n/).map(readMarker).find(validFlowSource);
}

function appendMarker(body: string, prefix: string, source: IdeaSource | FlowSource): string {
  const json = JSON.stringify(source).replace(/[<>]/g, (char) => char === '<' ? '\\u003c' : '\\u003e');
  return body + (body ? '\n\n' : '') + prefix + json + sourceEnd;
}

export function appendIdeaSource(body: string, source: IdeaSource): string {
  if (!validSource(source) || readIdeaSources(body).some(({ flowId, nodeId, rev }) =>
    flowId === source.flowId && nodeId === source.nodeId && rev === source.rev)) return body;
  const { flowId, nodeId, rev, title } = source;
  return appendMarker(body, sourceLine, { flowId, nodeId, rev, title: sourceTitle(title) });
}

export function appendFlowSource(body: string, source: FlowSource): string {
  if (!validFlowSource(source) || readFlowSource(body)) return body;
  const { flowId, rev, title, nodeCount, edgeCount } = source;
  return appendMarker(body, flowLine, { flowId, rev, title: sourceTitle(title), nodeCount, edgeCount });
}

// Keep source metadata out of the editable note. Unknown lines belong to the user.
export function ideaText(body: string) {
  if (!body.includes('<!-- anthill:source')) return body;
  return body.replace(/(?:\n\n|^)(<!-- anthill:source(?:-flow)? [^\r\n]* -->)\r?$/gm,
    (match, line) => readMarker(line) ? '' : match);
}

export function updateIdeaText(body: string, text: string, omit?: number) {
  const flow = readFlowSource(body);
  // Pasted metadata must not replace the flow linked to this node.
  const next = flow ? appendFlowSource(ideaText(text), flow) : text;
  return readIdeaSources(body).reduce((body, ref, i) => i === omit ? body : appendIdeaSource(body, ref), next);
}

/** Copies do not carry private source markers, including partial hand-edited markers. */
export function copyIdeaText(body: string) {
  return body.replace(/(?:\r?\n){0,2}<!-- anthill:source(?:-flow)?(?=[\s>])[\s\S]*?(?:-->|$)/g, '');
}
