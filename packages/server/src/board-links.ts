import { expandLinks, isWork, linkHost, linkNode, quotedBoards, quotes, readStored, runSource, runView, type FlowDoc, type FlowNode, type Op } from '@aflow/core';
import { ApiError, BoardDataError } from './errors.ts';
import type { Store } from './store.ts';

type Board = { title: string; rev: number; version: number; doc: FlowDoc; runDoc?: FlowDoc };
const inside = '링크한 보드 안의 항목은 원본 보드에서 고쳐 주세요.';
const changedDuringRun = '링크한 보드가 방금 바뀌었습니다. 바뀐 내용을 확인한 뒤 다시 실행하세요.';

export function checkLinks(store: Store, doc: FlowDoc, before?: FlowDoc, blocked: ReadonlySet<string> = new Set(), status = 400) {
  const links = doc.nodes.filter(node => node.link);
  if (!links.length) return [];
  const reject = (message: string): never => { throw new ApiError(status, message); };
  if (doc.flow.mode !== 'concept') reject('보드 링크는 개념 보드에만 넣을 수 있습니다.');
  const old = new Map(before?.nodes.filter(node => node.link).map(node => [node.id, node.link!.flow]));
  const changed = links.filter(node => old.get(node.id) !== node.link!.flow);
  // Undoing a deletion puts back a link whose original is gone by now. Refusing it would hold back everything deleted with it.
  const back = (flow: string) => {
    const ids = new Set(changed.filter(node => node.link!.flow === flow).map(node => node.id));
    for (const { ops } of store.oplog(doc.flow.id, -1)) for (const op of ops) if (op.op === 'node.delete') ids.delete(op.id);
    return !ids.size;
  };
  const targets = (flow: string) => store.quotedLinks(flow).map(row => row.target);
  for (const target of new Set(changed.map(node => node.link!.flow))) {
    if (target === doc.flow.id) reject('같은 보드를 링크할 수 없습니다.');
    if (blocked.has(target) || !store.findFlowHeader(target) && !back(target)) reject('링크할 보드를 찾을 수 없습니다.');
    if (quotes(target, doc.flow.id, targets)) reject('서로 되돌아오는 보드 링크는 만들 수 없습니다.');
  }
  return changed;
}

export class BoardLinks {
  private readonly outgoing = new Map<string, Map<string, string>>();
  private readonly incoming = new Map<string, Set<string>>();
  private readonly cache = new Map<string, Board>();
  constructor(private readonly store: Store) {
    for (const { host, node, target } of store.quotedLinks()) this.add(host, node, target);
  }

  private add(host: string, node: string, target: string) {
    const outgoing = this.outgoing.get(host) ?? new Map<string, string>();
    const incoming = this.incoming.get(target) ?? new Set<string>();
    outgoing.set(node, target);
    incoming.add(host);
    this.outgoing.set(host, outgoing);
    this.incoming.set(target, incoming);
  }

  record(id: string, ops?: Op[]) {
    if (ops && !ops.some(op => op.op === 'node.add' && op.node.link || op.op === 'node.update' && 'link' in op.set ||
        op.op === 'node.delete' && this.outgoing.get(id)?.has(op.id))) return;
    for (const target of new Set(this.outgoing.get(id)?.values())) {
      const hosts = this.incoming.get(target)!;
      hosts.delete(id);
      if (!hosts.size) this.incoming.delete(target);
    }
    this.outgoing.delete(id);
    this.cache.delete(id);
    for (const { node, target } of this.store.quotedLinks(id)) this.add(id, node, target);
  }

  hosts(id: string, blocked: ReadonlySet<string> = new Set()) {
    const found = new Set([id]);
    for (const at of found) for (const host of this.incoming.get(at) ?? [])
      if (!blocked.has(host)) found.add(host);
    found.delete(id);
    return [...found];
  }

  private board(id: string, blocked: ReadonlySet<string>): Board | null {
    if (blocked.has(id)) return null;
    const header = this.store.findFlowHeader(id);
    if (!header) return null;
    const state = this.store.setting(`brain:${id}`), version = state?.version ?? 0;
    const known = this.cache.get(id);
    if (known?.rev === header.rev && known.version === version) return known;
    let stored: FlowDoc | undefined;
    try { stored = this.store.doc(id); }
    catch (error) { if (error instanceof BoardDataError) return null; throw error; }
    if (!stored) return null;
    const doc = readStored(stored, state?.turns).shown, runDoc = runSource(stored, state?.turns);
    const board = { ...header, version, doc, ...(JSON.stringify(doc) !== JSON.stringify(runDoc) && { runDoc }) };
    this.cache.set(id, board);
    return board;
  }

  list(doc: FlowDoc, withId: string | null, blocked: ReadonlySet<string>) {
    const id = doc.flow.id, found = new Map<string, Board | null>();
    const pending = new Set(quotedBoards(doc));
    if (withId) pending.add(withId);
    for (const at of pending) {
      if (at === id) continue;
      const board = this.board(at, blocked);
      found.set(at, board);
      if (board) for (const target of this.outgoing.get(at)?.values() ?? []) pending.add(target);
    }
    const quotedBy = this.hosts(id, blocked).map(host => ({
      id: host, title: this.store.flowHeader(host).title, direct: this.incoming.get(id)?.has(host) ?? false,
    }));
    return { boards: Object.fromEntries(found), quotedBy };
  }

  dimensions(doc: FlowDoc, node: FlowNode, blocked: ReadonlySet<string>) {
    const { w, h } = linkNode(doc, node, node.link!.flow, id => this.board(id, blocked));
    return { w, h };
  }

  shown(doc: FlowDoc, blocked: ReadonlySet<string>) {
    return expandLinks(doc, id => this.board(id, blocked));
  }

  /** The board as it runs, and every original read for it. */
  private expanded(doc: FlowDoc, blocked: ReadonlySet<string>) {
    const seen = new Map<string, Board | null>();
    const expanded = expandLinks(doc, id => {
      if (!seen.has(id)) seen.set(id, this.board(id, blocked));
      const board = seen.get(id);
      return board?.runDoc ? { title: board.title, doc: board.runDoc } : board;
    }, { run: true });
    return { expanded, seen };
  }

  /** Which version of every original a run would be made from. */
  versions(doc: FlowDoc, blocked: ReadonlySet<string>) {
    return Object.fromEntries([...this.expanded(doc, blocked).seen].map(([id, board]) => [id, board && { rev: board.rev, version: board.version }]));
  }

  run(doc: FlowDoc, blocked: ReadonlySet<string>, expected?: Record<string, unknown>) {
    const { expanded, seen } = this.expanded(doc, blocked);
    // Compare the exact sources used to build this snapshot before anything is saved.
    if (expected) {
      if (Object.keys(expected).length !== seen.size) throw new ApiError(409, changedDuringRun);
      for (const [id, board] of seen) {
        const given = Object.hasOwn(expected, id) ? expected[id] : undefined;
        const same = board === null ? given === null : given && typeof given === 'object' &&
          'rev' in given && given.rev === board.rev && 'version' in given && given.version === board.version;
        if (!same) throw new ApiError(409, changedDuringRun);
      }
    }
    return runView(expanded, this.store.setting(`brain:${doc.flow.id}`)?.turns);
  }

  /** Whether this board links any other. Known without reading the board. */
  has(id: string) { return this.outgoing.has(id); }
  /** Whether anything in the links is a step of a run. */
  work(doc: FlowDoc, blocked: ReadonlySet<string>) {
    const own = new Set(doc.nodes.map(node => node.id));
    return this.run(doc, blocked).nodes.some(node => isWork(node) && !own.has(node.id));
  }

  /** An agent can see the link group in its board, so point it to the original on an inner edit. */
  explainInnerEdit(doc: FlowDoc, ops: Op[], blocked: ReadonlySet<string>, error: unknown) {
    if (!this.outgoing.has(doc.flow.id) || !(error instanceof ApiError)) return;
    const shown = this.shown(doc, blocked);
    const quoted = (id?: string | null) => !!id && !!linkHost(shown, id);
    if (ops.some(op => {
      if (op.op === 'node.add') return quoted(op.node.group) || quoted(op.node.parent) || doc.nodes.some(n => n.id === op.node.group && n.link);
      if (op.op === 'edge.add') return quoted(op.edge.source) || quoted(op.edge.target);
      if (op.op === 'node.update') return quoted(op.id) || quoted(op.set.group) || quoted(op.set.parent);
      if (op.op === 'edge.update') return quoted(op.id) || quoted(op.set.source) || quoted(op.set.target);
      return (op.op === 'node.delete' || op.op === 'edge.delete') && quoted(op.id);
    })) throw new ApiError(error.status, inside);
  }
}
