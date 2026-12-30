import { createContext, useContext, type ReactNode } from 'react';

type Scope = { flowId: string; nodeId?: string; edgeId?:string };
const Context = createContext<Scope | null>(null);
const SourceField = createContext<string | undefined>(undefined);

export function ConflictField({ source, children }: { source: string; children: ReactNode }) {
  return <SourceField.Provider value={source}>{children}</SourceField.Provider>;
}

export function TitleConflictScope({ flowId, nodeId, edgeId, children }: Scope & { children?: ReactNode }) {
  return <Context.Provider value={{ flowId, nodeId, edgeId }}>{children}</Context.Provider>;
}

// Only unresolved edits live here. The workspace is remounted on board changes.
export const fieldConflicts = new Map<string, string>();
export function fieldKey({ flowId, nodeId, edgeId }: Scope, label: string) {
  if (label === '보드 제목') return JSON.stringify([flowId, 'flow']);
  if (nodeId && ['지시문','설명','메모 내용'].includes(label)) return JSON.stringify([flowId,'body',nodeId]);
  // The inspector renamed this field in 1.6. Both captions use the original draft key.
  const edgeField=label==='선 이름'?'선 라벨':label;
  if (edgeId && ['선 라벨','조건','의미'].includes(edgeField)) return JSON.stringify([flowId,'edge',edgeId,edgeField]);
  if (nodeId && label==='역할') return JSON.stringify([flowId,'role',nodeId]);
  if (label === '제목' && nodeId) return JSON.stringify([flowId, 'node', nodeId]);
}

export function useFieldKey(label: string) {
  const scope = useContext(Context);
  const source = useContext(SourceField) ?? label;
  return scope && fieldKey(scope, source);
}

export type TitleConflict = { title: string; draft: string; id: string };
const boards = new Map<string, TitleConflict[]>();

export function pendingTitles(flowId: string) {
  return boards.get(flowId) ?? [];
}

export function keepTitle(flowId: string, item: TitleConflict) {
  const pending = pendingTitles(flowId);
  if (pending.some(old => old.id === item.id && old.draft === item.draft)) return pending;
  const next = [...pending, item];
  boards.set(flowId, next);
  return next;
}

export function resolveTitle(flowId: string, item: TitleConflict) {
  const next = pendingTitles(flowId).filter(old => old.id !== item.id || old.draft !== item.draft);
  if (next.length) boards.set(flowId, next);
  else boards.delete(flowId);
  return next;
}
