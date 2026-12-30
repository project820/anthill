import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { CommandError, PLACE_FIELDS, applyOps, autoArranged, narrowFrames, clearStep, diffDocs, olderGroups, covers, gradeOps, edgePort, newId, portsOf, parseAgentCommand, planCommand, readStored, shownTitles, tr, withPlanningLocale,
  type AgentBlock, type AgentCommand, type AgentProposal, type AgentReceipt, type AtomicEdit, type BoardEdit, type FlowDoc, type FlowEdge, type FlowNode, type LayoutDir, type Op, type PlannedEdit, type StepIds, type SubmarineCode, type SubmarineMemoryEvent, type SubmarineStatus, type Thread } from '@aflow/core';
import type { AgentRow, AgentTrace, SubmarineSession } from './agent-store.ts';
import { previewOps, type Editing } from './editing.ts';
import { ApiError, integer, object, text } from './errors.ts';
import { requestLocale } from './language.ts';
import type { EditEffect, Store } from './store.ts';

type Body = Record<string, unknown>;
const say = (source: string, ...values: (string | number)[]) => tr(requestLocale(), source, ...values);
export const SUBMARINE_ACTOR = '서브마린';
/** How often the screen is looked for, and how often in a row it may be missing. A reload, a restart or a hidden tab takes less. */
export const CHECK_MS = 15_000, MISSES = 4;
/** How the number of a request begins that a talk made, so that this is still known after a restart. */
export const TALK_MADE = 'talk:';

export class Refusal extends ApiError {
  /** after: written even though the request itself is rolled back. */
  constructor(readonly code: SubmarineCode, message: string, { status = 409, after, sourceMessage = message, ...more }: { status?: number; after?: () => void; blocked?: AgentBlock[]; step?: number; sourceMessage?: string } = {}) {
    super(status, message, { code, ...more });
    this.after = after;
    this.sourceMessage = sourceMessage;
  }
  readonly after?: () => void;
  readonly sourceMessage: string;
}
/** Names the step of a plan that could not be done. The person said several things and has to know which one it was. */
const refusal = ({ message, sourceMessage, step }: CommandError, code: SubmarineCode, status = 409, after?: () => void) =>
  new Refusal(code, step ? say('{0}번째 일: {1}', step, say(message)) : say(message), { status, step, after, sourceMessage });
const invalid = (message: string, status = 400) => new Refusal('invalid', message, { status });
const conflict = (message: string) => new Refusal('conflict', message);
const changedConflict = (source: string) => new Refusal('conflict', say(source), { sourceMessage: source });
type ChangedTarget = 'node' | 'edited_edge' | 'insert_edge';
const SPOKEN_CHANGE = {
  node: '말하는 사이 가리킨 노드가 바뀌었습니다. 다시 확인해 주세요.',
  edited_edge: '말하는 사이 고칠 선이 바뀌었습니다. 다시 확인해 주세요.',
  insert_edge: '말하는 사이 끼울 선이 바뀌었습니다. 다시 확인해 주세요.',
} as const;
const PREVIEW_CHANGE = {
  node: '미리보기 뒤에 가리킨 노드가 바뀌었습니다. 다시 확인해 주세요.',
  edited_edge: '미리보기 뒤에 고칠 선이 바뀌었습니다. 다시 확인해 주세요.',
  insert_edge: '미리보기 뒤에 끼울 선이 바뀌었습니다. 다시 확인해 주세요.',
} as const;
function undoRefusal(undo: boolean, reason: string, blocked?: AgentBlock[]) {
  const source = undo ? '{0} 지우지 않고 그대로 두었습니다.' : '{0} 다시 적용하지 않았습니다.';
  return new Refusal('undo_blocked', say(source, say(reason)), {
    sourceMessage: tr('ko', source, reason),
    ...(blocked && { blocked: blocked.map((item) => ({ ...item, message: say(item.message) })) }),
  });
}
const digestOf = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
/** The same as it will read back from the database. */
const stored = <T>(value: T): T => JSON.parse(JSON.stringify(value));

/** Takes the named fields and nothing else: a word like "approved" in a request must not pass unnoticed. */
export function only(body: Body, fields: readonly string[]) {
  const unknown = Object.keys(body).find((key) => !fields.includes(key));
  if (unknown) throw invalid(say('요청에 쓸 수 없는 항목입니다: {0}', unknown));
}
function word(value: unknown, name: string) {
  const said = text(value, name);
  if (said.length > 200) throw invalid(say('{0} 값이 너무 깁니다.', name));
  return said;
}

/** What makes a node the one that was pointed at. Its text and its place may change meanwhile. */
const IDENTITY = ['title', 'displayTitle', 'kind', 'group'];

/**
 * The one way for an agent onto a board: a person's own board, one session at a time, and only what was shown and
 * confirmed with the button. Its state is in the database, so a restart neither opens the board nor forgets a receipt.
 */
export class Submarine {
  constructor(private readonly store: Store, private readonly editing: Editing, private readonly now: () => number,
    /** The session ended: whatever else belongs to it ends too. */
    private readonly onEnd: (sessionId: string) => void = () => {},
    /** Whether a screen of this person has the board open. */
    private readonly watched: (flowId: string) => boolean = () => true) {}
  private misses = 0;

  private get log() { return this.store.agents; }
  private time() { return new Date(this.now()).toISOString(); }

  private atomically<T>(work: () => T): T {
    try { return this.store.transaction(work); }
    catch (error) {
      if (error instanceof CommandError) throw refusal(error, error.code, error.code === 'invalid' ? 400 : 409);
      if (error instanceof Refusal && error.after) this.store.transaction(error.after);
      throw error;
    }
  }

  // ---------------- 세션 ----------------
  private end(session = this.log.session()) {
    if (!session) return;
    this.log.close('interrupted');
    this.log.setSession(undefined);
    this.onEnd(session.id);
  }
  /** The board is shared from now on, or gone. */
  leave(flowId: string) {
    if (this.log.session()?.flow_id === flowId) this.store.transaction(() => this.end());
  }
  /**
   * Called on a clock. A window that crashed cannot turn Submarine off, and the board would stay closed to other programs.
   * Once no screen has had the board open for a while the session is over for good: a window that comes back starts anew,
   * is checked anew, and nothing it had shown before can be saved. A request of the session counts as the screen being there.
   */
  check() {
    const session = this.log.session();
    if (!session || this.watched(session.flow_id)) this.misses = 0;
    else if (++this.misses >= MISSES) this.store.transaction(() => this.end());
  }

  private personal(flowId: string) {
    this.exists(flowId);
    if (this.store.rooms.enabled(flowId)) {
      throw new Refusal('shared', '공유 중인 보드에서는 서브마린을 쓸 수 없습니다.', { after: () => { if (this.log.session()?.flow_id === flowId) this.end(); } });
    }
  }
  private exists(flowId: string) {
    try { this.store.flowHeader(flowId); }
    catch { throw invalid('보드를 찾을 수 없습니다.', 404); }
  }
  private enter(flowId: string, body: Body): SubmarineSession {
    this.personal(flowId);
    const session = this.log.session();
    if (!session || session.id !== body.session_id || session.flow_id !== flowId) throw new Refusal('stale_session', '서브마린이 꺼졌거나 다른 창으로 옮겨졌습니다.');
    this.misses = 0;
    return session;
  }
  /** A window that stopped its work counts on at once. A higher number therefore ends the work before, even if the stop itself got lost. */
  private work(session: SubmarineSession, value: unknown) {
    const epoch = integer(value, 'epoch');
    if (epoch < 1 || epoch > session.epoch + 1000) throw invalid('작업 번호가 올바르지 않습니다.');
    if (epoch < session.epoch) throw new Refusal('stale_epoch', '중단한 작업입니다.');
    if (epoch > session.epoch) this.log.close('interrupted');
    if (epoch !== session.epoch) this.log.setSession({ ...session, epoch });
    return epoch;
  }

  status(flowId: string, windowId?: string): SubmarineStatus {
    this.exists(flowId);
    const session = this.log.session();
    const active = session && { flow_id: session.flow_id, here: session.window_id === windowId, started_at: session.started_at };
    if (this.store.rooms.enabled(flowId)) return { available: false, reason: 'shared', message: say('공유 중인 보드에서는 서브마린을 쓸 수 없습니다.') };
    return { available: true, ...(active && { active }), undo: this.last(flowId)?.receipt, redo: this.lastUndone(flowId)?.receipt };
  }

  start(flowId: string, body: Body) {
    only(body, ['window_id', 'take_over']);
    return this.atomically(() => {
      this.personal(flowId);
      const window_id = word(body.window_id, 'window_id'), before = this.log.session(), elsewhere = !!before && before.window_id !== window_id;
      if (elsewhere && body.take_over !== true && !this.store.rooms.enabled(before.flow_id))
        throw new Refusal('busy', '다른 창에서 서브마린을 쓰고 있습니다. 이 창으로 옮길 수 있습니다.');
      this.end(before);
      const session: SubmarineSession = { id: randomUUID(), flow_id: flowId, window_id, epoch: 1, started_at: this.time() };
      this.log.setSession(session);
      this.misses = 0;
      return { session_id: session.id, epoch: session.epoch, replaced: elsewhere };
    });
  }

  stop(flowId: string, body: Body) {
    only(body, ['session_id']);
    return this.atomically(() => { this.end(this.enter(flowId, body)); return { ok: true }; });
  }

  /** epoch: the work to stop. Asked twice it does not touch the work that came after. */
  interrupt(flowId: string, body: Body) {
    only(body, ['session_id', 'epoch']);
    return this.atomically(() => {
      const session = this.enter(flowId, body), stopped = integer(body.epoch, 'epoch');
      const epoch = stopped < session.epoch ? session.epoch : this.work(session, stopped + 1);
      const saved = this.log.saved(flowId).filter((row) => row.session_id === session.id && row.epoch === stopped).map((row) => row.receipt!);
      return { epoch, saved };
    });
  }

  /** Throws unless this is the session that is on. */
  seat(sessionId: string) {
    const session = this.log.session();
    if (session?.id !== sessionId) throw new Refusal('stale_session', '서브마린이 꺼졌거나 다른 창으로 옮겨졌습니다.');
    return this.atomically(() => this.enter(session.flow_id, { session_id: sessionId }).id);
  }

  /**
   * For a question about the board. Neither the number of the work nor a preview changes by it. What comes back is asked
   * again before the answer is given: it throws once the work was stopped, the session ended or the board was shared.
   */
  reading(flowId: string, { session_id, epoch: given }: Body): () => void {
    const epoch = integer(given, 'epoch');
    const check = () => this.atomically(() => {
      const session = this.enter(flowId, { session_id });
      if (epoch < 1 || epoch > session.epoch + 1000) throw invalid('작업 번호가 올바르지 않습니다.');
      if (epoch < session.epoch) throw new Refusal('stale_epoch', '중단한 작업입니다.');
    });
    check();
    return check;
  }

  /** What a screen says was saved or taken back, as it is written down here. Without a receipt of this session it is left out. */
  attested(flowId: string, sessionId: string, events: readonly SubmarineMemoryEvent[]): SubmarineMemoryEvent[] {
    return events.flatMap((event) => {
      if (event.kind !== 'saved' && event.kind !== 'undone') return [event];
      const row = this.log.get(flowId, event.receipt);
      if (row?.state !== 'saved' || row.session_id !== sessionId || (row.command.type === 'undo') !== (event.kind === 'undone')) return [];
      const { command, receipt } = row, edit = command.type === 'undo' || command.type === 'redo' ? this.log.get(flowId, command.receipt_id!)! : row;
      return [{ ...event, rev: receipt!.rev, created: edit.trace!.nodes.map(({ id }) => id), touched: receipt!.targets }];
    });
  }

  /** Programs and other agents may read a board where Submarine is on. They may neither change it nor start it. */
  refuseOutside(flowId: string | undefined) {
    if (flowId !== undefined && this.log.session()?.flow_id === flowId && !this.store.rooms.enabled(flowId))
      throw new Refusal('busy', '서브마린을 쓰고 있는 보드입니다. 다른 프로그램은 읽기만 할 수 있습니다. 서브마린을 끄면 다시 편집할 수 있습니다.');
  }

  // ---------------- 제안과 확정 ----------------
  propose(flowId: string, body: Body): AgentProposal {
    only(body, ['session_id', 'epoch', 'request_id', 'base_rev', 'command', 'layout']);
    const { command: given, base_rev, layout } = body, request_id = word(body.request_id, 'request_id'), request_hash = digestOf([given, base_rev, layout]);
    const ready = this.atomically(() => {
      const session = this.enter(flowId, body), known = this.log.requested(flowId, request_id);
      if (known && known.request_hash !== request_hash) throw invalid('같은 요청 번호로 다른 내용을 보냈습니다.', 409);
      if (known?.state === 'saved') return { ...known.proposal, receipt: known.receipt };
      const epoch = this.work(session, body.epoch);
      if (known?.state === 'open') return known.proposal;
      if (known) throw new Refusal('stale_proposal', '이미 취소한 요청입니다.');
      // From here on the person looks at something new. What was shown before cannot be confirmed any more, even if this fails.
      this.log.close('replaced');
      return { session, epoch };
    });
    if (!('session' in ready)) return ready;
    return this.atomically(() => {
      const doc = this.editing.doc(flowId), rev = integer(base_rev, 'base_rev');
      if (rev < 0 || rev > doc.flow.rev) throw conflict('보드 판본이 맞지 않습니다. 최신 내용을 확인하세요.');
      const command = this.resolved(flowId, parseAgentCommand(given, requestLocale())), id = newId('p');
      const stale = this.changed(flowId, rev, command);
      if (stale) throw changedConflict(SPOKEN_CHANGE[stale]);
      const ids = (command.type === 'edit' ? command.ops : editsOf(command)).map(() => ({ node: newId(), edge: newId('e') }));
      const places = !autoArranged(doc) || layout === undefined && (command.type === 'edit' || editsOf(command).some(({ type }) => type === 'arrange')) ? this.placesOf(doc) : layoutOps(doc, layout), laid = applyOps(doc, places), { ops, ...plan } = this.plan(laid, command, ids), { lost, kept } = this.remarks(laid, ops);
      if (command.type !== 'undo') plan.warnings.unshift(...lost.length ? [say('함께 지워지는 주석이 {0}개 있습니다.', lost.length)] : [], ...kept.length ? [say('선에 단 주석은 앞쪽 선에 남습니다.')] : []);
      const { tier, reasons } = gradeOps(doc, ops, undefined, command.type === 'undo' || command.type === 'redo', requestLocale());
      if (tier === 'T4') throw invalid('서브마린이 하지 않는 일입니다.');
      const all = [...places, ...ops];
      const proposal: AgentProposal = { proposal_id: id, digest: digestOf([command, all, doc.flow.rev]), tier, reasons, ...plan, ops: all, base_rev: doc.flow.rev };
      this.log.save({ id, flow_id: flowId, request_id, request_hash, session_id: ready.session.id, epoch: ready.epoch, state: 'open', command, ids, proposal, laid: places.length, remarks: saidIn([...lost, ...kept]) });
      return stored(proposal);
    });
  }

  /** Takes down what a talk shows, because it is over. What the buttons made stays. */
  clear() {
    if (this.log.session()) this.store.transaction(() => this.log.close('withdrawn', TALK_MADE));
  }

  withdraw(flowId: string, body: Body) {
    only(body, ['session_id', 'epoch', 'proposal_id']);
    return this.atomically(() => {
      this.work(this.enter(flowId, body), body.epoch);
      const row = this.log.get(flowId, text(body.proposal_id, 'proposal_id'));
      if (row?.state === 'open') this.log.save({ ...row, state: 'withdrawn' });
      return { ok: true };
    });
  }

  confirm(flowId: string, body: Body): AgentReceipt {
    only(body, ['session_id', 'epoch', 'proposal_id', 'digest']);
    const done = this.atomically(() => {
      this.personal(flowId);
      const row = this.log.get(flowId, text(body.proposal_id, 'proposal_id')), agreed = !!row && row.proposal.digest === body.digest;
      // Said again after the answer got lost.
      if (agreed && row.state === 'saved') return { receipt: row.receipt! };
      const session = this.enter(flowId, body);
      // An old click on a held card must not advance the epoch of its replacement.
      if (row?.confirmationHeld) throw new Refusal('stale_proposal', '정정을 기다리는 미리보기입니다. 새 카드를 확인해 주세요.');
      const epoch = this.work(session, body.epoch), after = () => { this.work(session, epoch); };
      if (!agreed || row.state !== 'open' || row.session_id !== session.id) {
        throw new Refusal('stale_proposal', '바뀌었거나 취소한 미리보기입니다. 다시 확인해 주세요.', { after });
      }
      if (epoch !== row.epoch) throw new Refusal('stale_epoch', '중단한 작업입니다.', { after });
      try { return this.write(row); }
      catch (error) {
        const known = error instanceof CommandError || error instanceof ApiError;
        if (!known) throw error;
        const code = error instanceof Refusal ? error.code : 'conflict';
        const source = error instanceof CommandError || error instanceof Refusal ? error.sourceMessage : error.message;
        const after = () => this.log.save({ ...row, state: 'refused', refusal: code + ': ' + source });
        if (error instanceof CommandError) throw refusal(error, code, 409, after);
        throw new Refusal(code, say(error.message), { blocked: error instanceof Refusal ? error.details.blocked as AgentBlock[] | undefined : undefined, after, sourceMessage: source });
      }
    });
    if ('ops' in done) this.editing.emitEdit(flowId, done.ops, SUBMARINE_ACTOR, done.receipt.rev, done.threadChanges);
    return done.receipt;
  }

  /** Inside the transaction that also checked the work number: board, log and receipt are saved together or not at all. */
  private write(row: AgentRow) {
    const { flow_id, command, proposal } = row, before = this.editing.doc(flow_id), own = this.own(row), places = proposal.ops.slice(0, proposal.ops.length - own.length);
    const stale = this.changed(flow_id, proposal.base_rev, command);
    if (stale) throw changedConflict(PREVIEW_CHANGE[stale]);
    // Works it out once more on the board of now. It has to come to what was shown, places included.
    const target = command.type === 'undo' || command.type === 'redo' ? this.log.get(flow_id, command.receipt_id!) : undefined;
    const laid = places.length ? previewOps(before, places, 409) : before;
    const again = this.plan(laid, command, idsOf(row));
    if (!isDeepStrictEqual(shownOf(stored(again.ops)), shownOf(own))) throw conflict('미리보기 뒤에 보드가 바뀌어 저장될 내용이나 자리가 달라졌습니다. 다시 확인해 주세요.');
    const { lost, kept } = this.remarks(laid, own);
    if (row.remarks && saidIn([...lost, ...kept]).some((id) => !row.remarks!.includes(id))) throw conflict('미리보기 뒤에 바뀔 곳에 주석이 달렸습니다. 다시 확인해 주세요.');

    const ops = structuredClone(proposal.ops), at = this.time();
    const { rev, threadChanges, doc } = this.editing.applyAndSave(flow_id, ops, SUBMARINE_ACTOR, at, { baseRev: proposal.base_rev, errorStatus: 409, rejectConflict: true, movable: !places.length });
    const receipt: AgentReceipt = { receipt_id: row.id, flow_id, rev, type: command.type, summary: proposal.summary, targets: proposal.targets, ...(proposal.steps && { steps: proposal.steps }), applied_at: at };
    const saved: AgentRow = { ...row, state: 'saved', receipt };
    if (command.type === 'undo') {
      // Kept as it was when it went, every node with the place it had then and the one it has now.
      const { nodes, edges, changes, lines, gone, flow } = target!.trace!, was = stored(laid), now = stored(doc), place = (board: FlowDoc, id: string, of: object) => placeOf(board.nodes.find((node) => node.id === id)!, of);
      const trace: AgentTrace = { nodes: nodes.map((node) => was.nodes.find((item) => item.id === node.id)!), edges: edges.map((edge) => was.edges.find((item) => item.id === edge.id)!),
        changes: changes.map(({ id, before, after }) => ({ id, before: { ...before, ...place(now, id, before) }, after: { ...after, ...place(was, id, after) } })), ...(lines && { lines }), ...(flow && { flow }),
        ...(gone && { gone: { nodes: gone.nodes.map((node) => now.nodes.find((item) => item.id === node.id)!), edges: gone.edges } }) };
      this.log.save({ ...target!, undone_rev: rev, trace: { ...trace, left: standing(now, trace) } });
    } else if (command.type === 'redo') this.log.save({ ...target!, undone_rev: undefined, live_rev: rev, trace: traceOf(laid, doc) });
    else Object.assign(saved, { live_rev: rev, trace: traceOf(laid, doc) });
    this.log.save(saved);
    return { receipt, ops, threadChanges };
  }

  /** Without the places that came along for a board that used to arrange itself. */
  private own({ proposal: { ops }, laid }: AgentRow) {
    if (laid !== undefined) return ops.slice(laid);
    const free = ops.findIndex((op) => op.op === 'flow.update');
    return ops.slice(free + 1);
  }

  /**
   * What of the things that were pointed at became another one since. A node: renamed, regrouped, deleted or replaced.
   * A line that is changed: anything about it, for its name and its condition were agreed to as well. The same goes for
   * the text of a node that is deleted or written anew.
   */
  private changed(flowId: string, since: number, command: AgentCommand): ChangedTarget | undefined {
    const edits = editsOf(command), ops = command.type === 'edit' ? command.ops : [], named = ops.flatMap(namedIn);
    const nodes = [...edits.flatMap(targetsOf), ...named.filter(({ kind }) => kind === 'node').map(({ id }) => id)], whole = named.filter(({ whole }) => whole).map(({ id }) => id);
    const lines = [...edits.flatMap((edit) => edit.type === 'insert' ? [edit.edge] : []), ...named.filter(({ kind }) => kind === 'edge').map(({ id }) => id)];
    if (!nodes.length && !lines.length) return;
    const past = this.store.oplog(flowId, since, true).flatMap(({ ops, effects }) => [...effects ?? [], ...ops.flatMap(effectOf)]);
    if (past.some(({ kind, id, fields }) => kind === 'node' && nodes.includes(id) && (fields === null || fields.some((field) => IDENTITY.includes(field) || whole.includes(id) && !PLACE_FIELDS.includes(field))))) return 'node';
    if (past.some(({ kind, id }) => kind === 'edge' && lines.includes(id))) return command.type === 'edit' ? 'edited_edge' : 'insert_edge';
  }

  // ---------------- 되돌리기 ----------------
  private edits(flowId: string) { return this.log.saved(flowId).filter((row) => row.trace); }
  private last(flowId: string) {
    return this.edits(flowId).filter((row) => row.undone_rev === undefined).sort((a, b) => b.live_rev! - a.live_rev!)[0];
  }
  /** Nothing to apply again once the agent has done something new. */
  private lastUndone(flowId: string) {
    const rows = this.edits(flowId), newest = Math.max(0, ...rows.map((row) => row.receipt!.rev));
    return rows.filter((row) => row.undone_rev !== undefined && row.undone_rev > newest).sort((a, b) => b.undone_rev! - a.undone_rev!)[0];
  }
  /** Names the receipt, so that the button takes back what was shown and not what came last by then. */
  private resolved(flowId: string, command: AgentCommand): AgentCommand {
    if (command.type !== 'undo' && command.type !== 'redo') return command;
    const undo = command.type === 'undo';
    const row = command.receipt_id === undefined ? undo ? this.last(flowId) : this.lastUndone(flowId) : this.edits(flowId).find((item) => item.id === command.receipt_id);
    if (!row || (row.undone_rev === undefined) !== undo) throw invalid(undo ? '되돌릴 AI 편집이 없습니다.' : '다시 적용할 AI 편집이 없습니다.');
    return { type: command.type, receipt_id: row.id };
  }

  private turns(doc: FlowDoc) { return this.store.setting(`brain:${doc.flow.id}`)?.turns ?? []; }
  /** The places that the screen shows where they are not the stored ones: on a board that still arranges itself, when the window did not send them, and where groups are drawn wider than they were stored. */
  private placesOf(doc: FlowDoc): Op[] { return olderGroups(doc) || !autoArranged(doc) && !narrowFrames(doc).size ? [] : readStored(doc, this.turns(doc)).read; }

  /** The comments that go with what these ops delete, and those that stay on a line which leads elsewhere from then on. */
  private remarks(doc: FlowDoc, ops: Op[]): { lost: Thread[]; kept: Thread[] } {
    const { gone, lines } = diffDocs(doc, applyOps(doc, ops)), led = lines.filter(({ after }) => 'source' in after || 'target' in after);
    if (!gone.nodes.length && !gone.edges.length && !led.length) return { lost: [], kept: [] };
    const all = this.store.threads(doc.flow.id), on = (kind: Thread['target_type'], among: { id: string }[]) => all.filter((thread) => thread.target_type === kind && among.some(({ id }) => id === thread.target_id));
    return { lost: [...on('node', gone.nodes), ...on('edge', gone.edges)], kept: on('edge', led) };
  }

  /** Works an edit out. On the same board it comes to the same, so what was shown is not worked out again when it is confirmed. */
  private worked(doc: FlowDoc, command: AtomicEdit | Extract<AgentCommand, { type: 'plan' | 'edit' }>, ids: readonly StepIds[], turns: ReturnType<Submarine['turns']>, again?: boolean): PlannedEdit {
    const locale = requestLocale();
    const key = digestOf([doc, command, ids, turns, !!again, locale]);
    if (this.known?.key !== key) this.known = { key, plan: withPlanningLocale(locale, () => planCommand(doc, command, ids, turns, again)) };
    return structuredClone(this.known.plan);
  }
  private known?: { key: string; plan: PlannedEdit };

  private plan(doc: FlowDoc, command: AgentCommand, ids: readonly StepIds[]): PlannedEdit {
    const turns = this.turns(doc);
    if (command.type !== 'undo' && command.type !== 'redo') {
      return this.worked(doc, command, ids, turns);
    }
    const row = this.log.get(doc.flow.id, command.receipt_id!)!, { trace, receipt } = row, titles = shownTitles(doc, turns), undo = command.type === 'undo';
    const blocked: AgentBlock[] = [];
    const block = (kind: AgentBlock['kind'], id: string, message: string) => { blocked.push({ kind, id, title: titles.get(id) || say(kind === 'edge' ? '선' : '노드'), message }); };
    // What only evened the board out can be taken back as a whole or not at all.
    const edits = editsOf(row.command), arranged = edits.some(({ type }) => type === 'arrange') || row.command.type === 'edit' && row.command.ops.some(({ op }) => op === 'arrange');
    const { flow, gone } = trace!;
    // So can the members of a group that is gone: they stand by its place.
    const only = row.command.type !== 'edit' && edits.every(({ type }) => type === 'arrange') || row.command.type === 'edit' && row.command.ops.every(({ op }) => op === 'arrange') || !!gone?.nodes.some(({ kind }) => kind === 'group');
    const make = undo ? this.undoOps(doc, trace!, block, JSON.stringify(turns)) : redoOps(doc, trace!, block);
    if (blocked.length) throw undoRefusal(undo, blocked[0].message, blocked);
    let ops = make(true);
    const warnings: string[] = [];
    if (undo) {
      // The room that was made goes as a whole or not at all: a node that was fixed or moved since, or something in the way, keeps all of it as it is.
      const moved = trace!.changes.map(({ id, after }) => ({ id, place: placeOf(after) })).filter(({ place }) => Object.keys(place).length), hands = this.handled(row);
      const turned = !!flow && doc.flow.layout !== flow.after;
      if (turned || moved.some(({ id, place }) => { const now = doc.nodes.find((node) => node.id === id)!; return now.fixed && hands.fixed.has(id) || hands.regrouped.has(id) || !isDeepStrictEqual(place, placeOf(now, place)); }) || moved.length && covers(doc, ops, hands.placed)) {
        if (only) throw new Refusal('undo_blocked', '정리한 뒤에 자리나 방향을 바꾼 것이 있어 그대로 두었습니다.');
        ops = make(false);
        warnings.push(say('함께 옮겼던 노드의 자리는 지금 그대로 둡니다.'));
      }
      // What comes back finds the place next to what stands there by now. What lay there before as well is no reason to.
      if (gone?.nodes.length && covers(doc, ops, warnings.length ? undefined : hands.placed)) {
        warnings.push(say('원래 자리에 다른 것이 있어 옆에 되살립니다.'));
        for (const { id } of gone.nodes) ops = clearStep(doc, ops, id, { fresh: new Set(), held: new Set() }) ?? ops;
      }
    } else {
      const changed = !!flow && doc.flow.layout !== flow.before || !isDeepStrictEqual(standing(doc, trace!), trace!.left);
      if (changed || covers(doc, ops)) {
        // The old places only fit the board that was left. On any other one the same edit is worked out anew.
        const anew = this.worked(doc, sameJoints(row.command as AtomicEdit, idsOf(row), trace!), idsOf(row), turns, true).ops, spots = (all: Op[]) => new Map(applyOps(doc, all).nodes.map(({ id, x, y }) => [id, [x, y]]));
        if (changed && trace!.left || !isDeepStrictEqual(spots(anew), spots(ops))) warnings.push(say('지금 보드에 맞춰 자리를 새로 잡았습니다.'));
        ops = anew;
        // It has to lead where it led then. A choice that would come out otherwise by now is not made again.
        const there = applyOps(doc, ops), then = [...trace!.edges, ...back(doc, trace!.lines ?? [], 'after')];
        if (then.some((edge) => { const now = there.edges.find(({ id }) => id === edge.id); return now && jointKey(there, now) !== jointKey(there, edge); })) throw new Refusal('undo_blocked', '그사이 연결점이 달라져 같은 곳에 이을 수 없습니다. 다시 적용하지 않았습니다.');
      }
      const left = new Map(applyOps(doc, ops).edges.map(({ id, bend }) => [id, bend]));
      if ([...(trace!.lines ?? []).map(({ id, before }) => ({ id, bend: before.bend })), ...gone?.edges ?? []].some(({ id, bend }) => { const now = doc.edges.find((edge) => edge.id === id)?.bend; return now && !isDeepStrictEqual(now, bend) && !isDeepStrictEqual(now, left.get(id)); }))
        warnings.push(say('직접 굽힌 선의 모양이 사라집니다.'));
    }
    if (unjoined(doc, ops).length) throw undoRefusal(undo, '이어져 있던 연결점이 이제 없습니다.');
    return { ops, summary: say(undo ? '되돌리기 · {0}' : '다시 적용 · {0}', receipt!.summary), warnings, ...(row.proposal.whole && { whole: true as const }), targets: arranged ? receipt!.targets : {
      nodes: [...trace!.changes.filter(({ after }) => Object.keys(contentFields(after)).length), ...gone?.nodes ?? [], ...trace!.nodes].map(({ id }) => id), edges: [...trace!.lines ?? [], ...gone?.edges ?? [], ...trace!.edges].map(({ id }) => id) } };
  }

  /** The nodes that were placed, resized or moved to another group since an edit. Taking it back and applying it again does not count. */
  private handled({ flow_id, receipt, trace }: AgentRow) {
    const own = new Set([...trace!.nodes, ...trace!.gone?.nodes ?? [], ...trace!.changes].map(({ id }) => id));
    const past = this.store.oplog(flow_id, receipt!.rev, true).flatMap(({ ops, effects, actor }) => [...effects ?? [], ...ops.flatMap(effectOf)].filter(({ kind, id }) => kind === 'node' && !(actor === SUBMARINE_ACTOR && own.has(id))));
    const ids = (fields: readonly string[]) => new Set(past.filter((one) => one.fields === null || one.fields.some((field) => fields.includes(field))).map(({ id }) => id));
    return { placed: ids(SPACE), regrouped: ids(['group']), fixed: ids(['fixed']) };
  }

  /** Takes back exactly what the agent wrote. Anything a person did to it since keeps the whole edit in place. */
  private undoOps(doc: FlowDoc, { nodes, edges, changes, lines = [], gone = NOTHING, flow }: AgentTrace, block: (kind: AgentBlock['kind'], id: string, message: string) => void, sources: string): (room: boolean) => Op[] {
    const own = new Set([...edges, ...lines, ...nodes].map(({ id }) => id)), threads = this.store.threads(doc.flow.id);
    const noted = (kind: AgentBlock['kind'], id: string) => {
      if (threads.some((thread) => thread.target_type === kind && thread.target_id === id)) block(kind, id, '뒤에 단 주석이 있습니다.');
    };
    for (const edge of edges) {
      const now = doc.edges.find((item) => item.id === edge.id);
      if (!now) block('edge', edge.id, 'AI가 이은 선이 이미 바뀌었거나 없습니다.');
      else if (!isDeepStrictEqual(now, edge)) block('edge', edge.id, 'AI가 이은 선을 뒤에 고쳤습니다.');
      noted('edge', edge.id);
      if (sources.includes(JSON.stringify(edge.id))) block('edge', edge.id, '원문과 이어진 선입니다.');
    }
    for (const node of nodes) {
      const now = doc.nodes.find((item) => item.id === node.id), name = JSON.stringify(node.id);
      if (!now) { block('node', node.id, 'AI가 추가한 노드가 이미 없습니다.'); continue; }
      const mine = contentFields(node), theirs = contentFields(now);
      const field = [...new Set([...Object.keys(mine), ...Object.keys(theirs)])].find((key) => !isDeepStrictEqual(mine[key], theirs[key]));
      if (field) block('node', node.id, field === 'body' || field === 'answer' ? '뒤에 직접 쓴 글이 있습니다.' : field === 'title' || field === 'displayTitle' ? '뒤에 이름을 고쳤습니다.' : '뒤에 고친 내용이 있습니다.');
      if (doc.edges.some((edge) => !own.has(edge.id) && (edge.source === node.id || edge.target === node.id))) block('node', node.id, '뒤에 이은 선이 있습니다.');
      // Children, members, sources of an answer and assignments all name the node. What came with it goes with it, and is compared itself.
      if (doc.nodes.some((other) => !own.has(other.id) && JSON.stringify(contentFields({ ...other, ...changes.find(({ id }) => id === other.id)?.before })).includes(name))) block('node', node.id, '뒤에 이 노드에 딸린 노드가 있습니다.');
      if (sources.includes(name)) block('node', node.id, '뒤에 나눈 대화나 원문과 이어져 있습니다.');
      noted('node', node.id);
    }
    for (const { id, after } of changes) still(doc, id, after, block);
    for (const { id, after } of lines) stillLine(doc, id, after, block);
    const on = new Set([...doc.nodes, ...gone.nodes].map(({ id }) => id)), led = doc.edges.filter(({ id }) => !own.has(id));
    for (const { id, group } of gone.nodes) {
      if (doc.nodes.some((item) => item.id === id)) block('node', id, '지운 노드가 이미 다시 있습니다.');
      if (group && !on.has(group)) block('node', id, '들어 있던 그룹이 이제 없습니다.');
    }
    for (const { id, source, target } of gone.edges) {
      if (!on.has(source) || !on.has(target)) block('edge', id, '이어질 노드가 이제 없습니다.');
      if (led.some((item) => item.id === id)) block('edge', id, '지운 선이 이미 다시 있습니다.');
    }
    const added = new Set(nodes.map(({ id }) => id)), board = { ...doc, nodes: [...doc.nodes.filter(({ id }) => !added.has(id)), ...gone.nodes] };
    joinable(board, gone.edges, led, '뒤에 같은 두 노드를 이은 선이 있습니다.', block);
    joinable(board, back(doc, lines, 'before'), [], '', block);
    // A person who has bent a line anew keeps it that way.
    lines = lines.map((line) => !('bend' in line.before) || isDeepStrictEqual(doc.edges.find(({ id }) => id === line.id)?.bend ?? null, line.after.bend ?? null) ? line : { ...line, before: Object.fromEntries(Object.entries(line.before).filter(([key]) => key !== 'bend')) }).filter(({ before }) => Object.keys(before).length);
    // A line that was only straightened belongs to the places.
    return (room) => [...turn(flow?.before, room), ...outerFirst(gone.nodes).map((node): Op => ({ op: 'node.add', node })), ...lines.filter(({ before }) => room || Object.keys(before).some((key) => key !== 'bend')).map(({ id, before }): Op => ({ op: 'edge.update', id, set: before })), ...changes.flatMap(({ id, before }) => changeOf(id, before, room)),
      ...edges.map(({ id }): Op => ({ op: 'edge.delete', id })), ...nodes.map(({ id }): Op => ({ op: 'node.delete', id })), ...gone.edges.map((edge): Op => ({ op: 'edge.add', edge }))];
  }
}

function effectOf(op: Op): Pick<EditEffect, 'kind' | 'id' | 'fields'>[] {
  switch (op.op) {
    case 'node.add': return [{ kind: 'node', id: op.node.id, fields: null }];
    case 'edge.add': return [{ kind: 'edge', id: op.edge.id, fields: null }];
    case 'node.delete': return [{ kind: 'node', id: op.id, fields: null }];
    case 'edge.delete': return [{ kind: 'edge', id: op.id, fields: null }];
    case 'node.update': return [{ kind: 'node', id: op.id, fields: Object.keys(op.set) }];
    case 'edge.update': return [{ kind: 'edge', id: op.id, fields: Object.keys(op.set) }];
    default: return [];
  }
}

/** The steps a command consists of. Undo and redo have none: they compare everything they touch with what was saved. An edit in the ops of the board is read by namedIn. */
function editsOf(command: AgentCommand): readonly AtomicEdit[] {
  return command.type === 'plan' ? command.steps : command.type === 'edit' || command.type === 'undo' || command.type === 'redo' ? [] : [command];
}

/** "$1" is not among the changes since: nobody else has seen it yet. */
function targetsOf(edit: AtomicEdit): string[] {
  switch (edit.type) {
    case 'add': return [edit.after ?? edit.near ?? []].flat();
    case 'rename': return [edit.id];
    case 'connect': case 'insert': return [edit.source, edit.target];
    case 'arrange': return edit.nodes ?? [];
  }
}

/** What one of the ops names on the board. whole: it is deleted or its text is replaced, so all of it counts. */
function namedIn(edit: BoardEdit): { kind: 'node' | 'edge'; id: string; whole?: boolean }[] {
  const nodes = (...ids: (string | undefined)[]) => ids.flatMap((id) => id === undefined || id.startsWith('$') ? [] : [{ kind: 'node' as const, id }]);
  switch (edit.op) {
    case 'node.delete': return [{ kind: 'node', id: edit.id, whole: true }];
    case 'node.update': return nodes(edit.id).map((one) => ({ ...one, whole: edit.set.body !== undefined }));
    case 'edge.add': return nodes(edit.edge.source, edit.edge.target);
    case 'edge.update': return [{ kind: 'edge', id: edit.id }, ...nodes(edit.set.source, edit.set.target)];
    case 'edge.delete': return [{ kind: 'edge', id: edit.id }];
    case 'arrange': return nodes(...edit.nodes ?? []);
    default: return [];
  }
}

const NOTHING: NonNullable<AgentTrace['gone']> = { nodes: [], edges: [] };
/** A group has to be there before what is in it. */
function outerFirst(nodes: readonly FlowNode[]): FlowNode[] {
  const depth = (node: FlowNode): number => { const outer = nodes.find(({ id }) => id === node.group); return outer ? depth(outer) + 1 : 0; };
  return [...nodes].sort((a, b) => depth(a) - depth(b));
}
const turn = (layout: LayoutDir | undefined, room = true): Op[] => layout && room ? [{ op: 'flow.update', set: { layout } }] : [];
const contentFields = (node: object) => Object.fromEntries(Object.entries(node).filter(([key]) => !PLACE_FIELDS.includes(key)));
/** Only the part of these values that says where a node stands. of: just the fields that are in it. */
const placeOf = (values: object, of: object = values) => Object.fromEntries(Object.keys(of).filter((key) => PLACE_FIELDS.includes(key)).map((key) => [key, (values as Record<string, unknown>)[key] ?? null]));
/** One change of a node, with or without the place that goes with it. */
const changeOf = (id: string, values: Record<string, unknown>, room: boolean): Op[] => {
  const set = room ? values : contentFields(values);
  return Object.keys(set).length ? [{ op: 'node.update', id, set }] : [];
};
/** What says where a node stands and how large it is. */
const SPACE = ['x', 'y', 'w', 'h', 'group', 'collapsed', 'kind', 'title', 'style', 'inputs', 'outputs', 'files'];
const saidIn = (threads: readonly Thread[]) => threads.flatMap(({ messages }) => messages.map(({ id }) => id));
/** What each edit of a request names its node and its line. Before there were plans it was only among the targets. */
const idsOf = ({ ids, proposal: { targets } }: AgentRow): StepIds[] => ids ?? [{ node: targets.nodes.at(-1)!, edge: targets.edges.at(-1) ?? '' }];
/** Where the nodes around an edit stand: the ones it moved, the ends of its lines, and the groups they are in. */
function standing(doc: FlowDoc, { nodes, edges, changes, lines = [], gone = NOTHING }: AgentTrace): AgentTrace['left'] {
  const ends = [...edges, ...gone.edges, ...doc.edges.filter((edge) => lines.some(({ id }) => id === edge.id))].flatMap(({ source, target }) => [source, target]);
  const ids = new Set([...[...changes, ...gone.nodes].map(({ id }) => id), ...nodes.flatMap(({ parent, group }) => [parent, group]), ...ends]), all = new Map(doc.nodes.map((node) => [node.id, node]));
  for (const id of ids) if (id) ids.add(all.get(id)?.group);
  return [...all.values()].filter(({ id }) => ids.has(id)).map(({ id, x, y, fixed, group }) => ({ id, x, y, fixed: !!fixed, group: group ?? null })).sort((a, b) => a.id < b.id ? -1 : 1);
}
/** The number that keeps nodes in order is not on the screen, and any other node that was added takes the next one. */
const shownOf = (ops: Op[]) => ops.map((op) => op.op === 'node.add' ? { ...op, node: { ...op.node, order: undefined } } : op);

/** Where the node stands is not looked at: room that cannot go back stays as it is. */
function still(doc: FlowDoc, id: string, values: Record<string, unknown>, block: (kind: AgentBlock['kind'], id: string, message: string) => void) {
  const now = doc.nodes.find((item) => item.id === id) as unknown as Record<string, unknown> | undefined;
  if (!now) block('node', id, 'AI가 고친 노드가 이미 없습니다.');
  else if (Object.entries(contentFields(values)).some(([key, value]) => !isDeepStrictEqual(now[key] ?? null, value))) block('node', id, '뒤에 같은 내용을 직접 고쳤습니다.');
}

/** How far a line bends is not looked at: that is only how it is drawn. */
function stillLine(doc: FlowDoc, id: string, { bend: _, ...values }: Record<string, unknown>, block: (kind: AgentBlock['kind'], id: string, message: string) => void) {
  const now = doc.edges.find((item) => item.id === id) as unknown as Record<string, unknown> | undefined;
  if (!now) block('edge', id, 'AI가 옮겨 이은 선이 이미 없습니다.');
  else if (Object.entries(values).some(([key, value]) => !isDeepStrictEqual(now[key] ?? null, value))) block('edge', id, '뒤에 이 선을 다른 곳으로 이었습니다.');
}

/** What says between which ports a line runs. */
const JOINS = ['source', 'target', 'source_port', 'target_port', 'source_inner', 'target_inner'];
const jointKey = (doc: FlowDoc, edge: FlowEdge) => JSON.stringify([edge.source, edgePort(doc, edge, 'source'), edge.target, edgePort(doc, edge, 'target')]);
/** The lines that an edit led elsewhere, as they are to run again. */
const back = (doc: FlowDoc, lines: NonNullable<AgentTrace['lines']>, to: 'before' | 'after') => lines.filter((line) => JOINS.some((key) => key in line[to])).flatMap((line) => {
  const now = doc.edges.find(({ id }) => id === line.id);
  return now ? [Object.fromEntries(Object.entries({ ...now, ...line[to] }).filter(([, value]) => value != null)) as unknown as FlowEdge] : [];
});
/** Refuses lines whose ends are not there any more, or between whose ports another one runs. A line that was only led elsewhere goes back beside one that a person has drawn since. */
function joinable(board: FlowDoc, edges: readonly FlowEdge[], others: readonly FlowEdge[], taken: string, block: (kind: AgentBlock['kind'], id: string, message: string) => void) {
  const nodes = new Set(board.nodes.map(({ id }) => id)), there = new Set(others.map((edge) => jointKey(board, edge)));
  for (const edge of edges) {
    if (!nodes.has(edge.source) || !nodes.has(edge.target)) block('edge', edge.id, '이어질 노드가 이제 없습니다.');
    else if (there.has(jointKey(board, edge))) block('edge', edge.id, taken);
  }
}
/** Lines that these ops would join to a port that is not there any more. A line at a note counts as well. */
function unjoined(doc: FlowDoc, ops: readonly Op[]): string[] {
  const loose = (board: FlowDoc) => {
    const nodes = new Map(board.nodes.map((node) => [node.id, node]));
    return board.edges.filter((edge) => (['source', 'target'] as const).some((end) => { const { id, inner } = edgePort(board, edge, end); return !portsOf(nodes.get(edge[end])!, (end === 'source') !== inner ? 'out' : 'in').some((port) => port.id === id); })).map(({ id }) => id);
  }, before = new Set(loose(doc));
  return loose(applyOps(doc, [...ops])).filter((id) => !before.has(id));
}
/** The same command, but each line it makes is told to run between the ports it was joined to then. */
function sameJoints<T extends AtomicEdit | Extract<AgentCommand, { type: 'plan' | 'edit' }>>(command: T, ids: readonly StepIds[], { edges }: AgentTrace): T {
  if (command.type !== 'edit') return command;
  return { ...command, ops: command.ops.map((op, i) => {
    const made = op.op === 'edge.add' && edges.find(({ id }) => id === ids[i]?.edge);
    return made ? { ...op, edge: { ...(op as Extract<Op, { op: 'edge.add' }>).edge, ...(made.source_port && { source_port: made.source_port }), ...(made.target_port && { target_port: made.target_port }) } } : op;
  }) };
}

function redoOps(doc: FlowDoc, { nodes, edges, changes, lines = [], gone = NOTHING, flow }: AgentTrace, block: (kind: AgentBlock['kind'], id: string, message: string) => void): () => Op[] {
  const known = new Set([...doc.nodes, ...nodes].map(({ id }) => id)), cut = new Set(gone.edges.map(({ id }) => id));
  // Where a line has been led away, a new one may stand in its place.
  const led = doc.edges.filter(({ id }) => !cut.has(id)).map((edge) => ({ ...edge, ...lines.find(({ id }) => id === edge.id)?.after }));
  for (const node of nodes) {
    if (doc.nodes.some(({ id }) => id === node.id)) block('node', node.id, '같은 노드가 이미 있습니다.');
    if ([node.parent, node.group].some((id) => id && !known.has(id))) block('node', node.id, '이어질 노드가 이제 없습니다.');
  }
  for (const edge of edges) {
    if (!known.has(edge.source) || !known.has(edge.target)) block('edge', edge.id, '이어질 노드가 이제 없습니다.');
    if (led.some((item) => item.id === edge.id)) block('edge', edge.id, '이미 이어져 있습니다.');
  }
  const lost = new Set(gone.nodes.map(({ id }) => id)), board = { ...doc, nodes: [...doc.nodes.filter(({ id }) => !lost.has(id)), ...nodes] };
  joinable(board, edges, led, '이미 이어져 있습니다.', block);
  joinable(board, back(doc, lines, 'after'), [], '', block);
  // Only what is still as it came back is taken away again.
  for (const node of gone.nodes) {
    const now = doc.nodes.find(({ id }) => id === node.id);
    if (!now) block('node', node.id, '다시 지울 노드가 이미 없습니다.');
    else if (!isDeepStrictEqual(contentFields(now), contentFields(node))) block('node', node.id, '되돌린 뒤에 고친 내용이 있습니다.');
    else if (led.some(({ source, target }) => source === node.id || target === node.id)) block('node', node.id, '뒤에 이은 선이 있습니다.');
    else if (node.kind === 'group' && doc.nodes.some((one) => one.group === node.id && ![...changes, ...gone.nodes].some(({ id }) => id === one.id))) block('node', node.id, '뒤에 그룹에 넣은 노드가 있습니다.');
  }
  for (const { id, bend: _, ...edge } of gone.edges) {
    const { id: __, bend: ___, ...now } = doc.edges.find((item) => item.id === id) ?? { id };
    if (!isDeepStrictEqual(now, edge)) block('edge', id, 'source' in now ? '되돌린 뒤에 고친 선이 있습니다.' : '다시 지울 선이 이미 없습니다.');
  }
  for (const { id, before } of changes) still(doc, id, before, block);
  for (const { id, before } of lines) stillLine(doc, id, before, block);
  return () => [...turn(flow?.after), ...nodes.map((node): Op => ({ op: 'node.add', node })), ...lines.map(({ id, after }): Op => ({ op: 'edge.update', id, set: after })),
    ...gone.edges.map(({ id }): Op => ({ op: 'edge.delete', id })), ...gone.nodes.map(({ id }): Op => ({ op: 'node.delete', id })), ...edges.map((edge): Op => ({ op: 'edge.add', edge })),
    ...changes.map(({ id, after }): Op => ({ op: 'node.update', id, set: after }))];
}

/** Whatever an edit was, taking it back needs only what differs. */
function traceOf(before: FlowDoc, after: FlowDoc): AgentTrace {
  const { lines, gone, ...diff } = diffDocs(before, after);
  return stored({ ...diff, ...(lines.length && { lines }), ...((gone.nodes.length || gone.edges.length) && { gone }) });
}

/** The places a window shows on a board that still arranges itself. Saved along, or the first edit would move everything. */
function layoutOps(doc: FlowDoc, value: unknown): Op[] {
  if (value === undefined || doc.flow.arrange === 'free') return [];
  if (!Array.isArray(value)) throw invalid('layout은 배열이어야 합니다.');
  if (doc.nodes.some((node) => node.kind === 'group')) throw invalid('그룹이 있는 보드의 배치는 보드에서 직접 저장해 주세요.');
  const places = new Map(value.map((raw) => {
    const place = object(raw, 'layout');
    only(place, ['id', 'x', 'y']);
    if (!Number.isFinite(place.x) || !Number.isFinite(place.y)) throw invalid('layout의 좌표가 올바르지 않습니다.');
    return [text(place.id, 'layout.id'), { x: Math.round(place.x as number), y: Math.round(place.y as number) }];
  }));
  if (places.size !== doc.nodes.length || doc.nodes.some((node) => !places.has(node.id))) throw conflict('보드의 노드가 바뀌었습니다. 최신 내용을 확인하세요.');
  return [...doc.nodes.flatMap((node): Op[] => {
    const place = places.get(node.id)!;
    return place.x === node.x && place.y === node.y ? [] : [{ op: 'node.update', id: node.id, set: place }];
  }), { op: 'flow.update', set: { arrange: 'free' } }];
}
