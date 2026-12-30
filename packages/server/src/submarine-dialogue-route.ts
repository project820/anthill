import { createHmac, randomBytes } from 'node:crypto';
import {
  boardCaptions, CommandError, CONTEXT_LIMITS, DIALOGUE_LIMITS, isContextCommand, NOTE_LIMITS, parseSubmarineDialogueRequest, parseSubmarineDialogueResult, SUBMARINE_DIALOGUE_SCOPE, SUBMARINE_MEMORY_LIMITS,
  WINDOW_LIMITS, type AgentCommand, type BrainTurn, type DialogueNote, type FlowDoc,
  type SubmarineDialogueRequest, type SubmarineDialogueResult, type SubmarineMemoryEvent,
} from '@aflow/core';
import { dialogueText, correctsSubmarine, proposalTitleChange, submarineValidationText } from './submarine-language.ts';
import { Refusal, only, type Submarine } from './agent-gate.ts';
import type { AgentStore, SubmarineSession } from './agent-store.ts';
import { outline } from './submarine-context.ts';
import type { DialogueInput, DialogueAttestation, HeldEdit, OpenEdit } from './submarine-dialogue.ts';
import { orderSaid, partsOf } from './submarine-dialogue-reply.ts';
import { evidence, ordinals, requests } from './submarine-evidence.ts';
import { LunaError } from './submarine-luna.ts';

type Body = Record<string, unknown>;
type Read = (flowId: string) => { doc: FlowDoc; turns?: readonly BrainTurn[] };
export type Converse = (input: DialogueInput) => Promise<SubmarineDialogueResult>;
type Receipt = Extract<SubmarineMemoryEvent, { kind: 'saved' | 'undone' }>;
type CardEvent = Extract<SubmarineMemoryEvent, { proposal: string }>;
type ListEvent = Extract<SubmarineMemoryEvent, { kind: 'listed' }>;

const OPEN_PREVIEW = '확정을 기다리는 제안이 있습니다.';
const WHICH_RECENT = '확정을 기다리는 제안은 아직 보드에 없습니다. 이전에 저장한 단계라면 이름을 말해 주세요.';
const stopped = () => new Refusal('stale_epoch', dialogueText('중단했거나 더 새로운 말이 있어 이 답은 쓰지 않습니다.'));
const conflict = () => new Refusal('conflict', dialogueText('말하는 사이 보드가 바뀌었습니다. 최신 내용을 확인하세요.'));
const invalid = (message: string) => new Refusal('invalid', dialogueText(message), { status: 400 });
const failed = (message = '대화 모델의 답을 받지 못했습니다. 다시 말해 주세요.') => new Refusal('model', dialogueText(message), { status: 502 });

type Contract = 2 | 3;
type PinnedSeat = SubmarineSession & { contract?: Contract };

/** Both routes take this pin after the seat check. The current seat can survive a server restart. */
export class ContractPin {
  private readonly pinned = new Map<string, Contract>();

  constructor(private readonly seats?: Pick<AgentStore, 'session' | 'setSession'> | (() => Pick<AgentStore, 'session' | 'setSession'>)) {}

  take(session: string, contract: Contract): void {
    const seats = typeof this.seats === 'function' ? this.seats() : this.seats;
    const seat: PinnedSeat | undefined = seats?.session();
    const existing = seat?.id === session ? seat.contract : this.pinned.get(session);
    if (existing !== undefined && existing !== contract)
      throw new Refusal('conflict', dialogueText('서브마린을 껐다 켠 뒤 대화 방식을 바꿔 주세요.'));
    if (existing === SUBMARINE_DIALOGUE_SCOPE && !this.pinned.has(session))
      throw new Refusal('consent', dialogueText('서버가 다시 시작되었습니다. 서브마린을 껐다 켠 뒤 대화 전송에 다시 동의해 주세요.'), { status: 403 });
    if (existing !== undefined) return;
    if (seat?.id === session) {
      const pinned: PinnedSeat = { ...seat, contract };
      seats?.setSession(pinned);
    }
    this.pinned.set(session, contract);
  }

  release(session: string): void {
    this.pinned.delete(session);
  }
}

/** With both routes enabled, an aborted model call owns its place until it settles. */
export class SubmarineModelCalls {
  private settling: Promise<unknown> = Promise.resolve();

  run<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
    const call = this.settling.then(() => {
      signal.throwIfAborted();
      return work();
    });
    this.settling = call.then(() => {}, () => {});
    return call;
  }
}

interface Scope { session: string; flowId: string; epoch: number; rev: number }
/** Words of the person, kept as an ID and a fingerprint. */
interface Source { id: string; words: string }
interface Prior {
  scope: Scope;
  options?: string;
  /** The edit that the last answer asked about, with the words that it answered and the ways that the screen may tell it. */
  held?: { open: OpenEdit; card?: string; sources: Source[]; text: string[] };
  /** The card that the same answer took back. The question is about something else, so it outlives that card. */
  leaves?: string;
}
/** The list that the card of now was made from. A correction may choose from it again. */
interface ListSelection { scope: Scope; version: number; list: string; source: Source; command: string }

function sameWork(a: Scope, b: Scope): boolean {
  return a.session === b.session && a.flowId === b.flowId && a.epoch === b.epoch && a.rev === b.rev;
}

const sameSource = (a: Source, b: Source) => a.id === b.id && a.words === b.words;

/** The question comes back alone, or as the whole answer the screen kept: advice, facts, then the question. */
function answered({ say, facts, ask }: SubmarineDialogueResult): string[] {
  if (!ask) return [];
  const whole = [...new Set([...say, ...facts, ask].map(({ text }) => text))].join('\n');
  const limit = (whole.codePointAt(WINDOW_LIMITS.answer - 1) ?? 0) > 0xffff ? WINDOW_LIMITS.answer - 1 : WINDOW_LIMITS.answer;
  return [ask.text, whole.slice(0, limit)];
}

/** Keep only server fingerprints, identifiers and the one open edit between requests, in memory. The scope-3 body and answer are never written. */
export class SubmarineDialogue {
  private flight?: { abort: AbortController; epoch: number };
  private prior?: Prior;
  private selection?: ListSelection;
  /** The words of this session that the model route has answered. Any other answer was given by the screen itself. */
  private readonly told = new Set<string>();
  private cardVersion = 0;
  private openWork?: Pick<Scope, 'session' | 'flowId' | 'epoch'> & { proposal?: string };
  private withheld?: { session: string; nodes: Set<string> };
  private readonly proofKey = randomBytes(32);

  constructor(private readonly submarine: Submarine, private readonly read: Read, private readonly converse: Converse,
    private readonly model: string, private readonly mostMs = 30_000,
    private readonly pin = new ContractPin(), private readonly agents?: Pick<AgentStore, 'get' | 'saved' | 'save' | 'session'>,
    private readonly calls = new SubmarineModelCalls(),
    private readonly findOpenProposal?: (flowId: string, sessionId: string) => string | undefined) {}

  stop(): void {
    this.flight?.abort.abort();
    this.prior = undefined;
    this.withheld = undefined;
    this.selection = undefined;
    this.openWork = undefined;
    this.told.clear();
  }

  cardChanged(): void {
    const seen = this.openWork, active = seen && this.agents?.session();
    let left = false;
    if (seen && active?.id === seen.session && this.findOpenProposal) {
      const proposal = this.findOpenProposal(seen.flowId, seen.session);
      // The gate may call back after rejecting a previous button's request. Keep a live proof in that case.
      if (proposal === seen.proposal && active.epoch === seen.epoch) return;
      left = proposal === undefined && active.epoch === seen.epoch && seen.proposal !== undefined && seen.proposal === this.prior?.leaves;
      this.openWork = { ...seen, epoch: active.epoch, proposal };
    }
    this.cardVersion += 1;
    this.prior = left ? { ...this.prior!, leaves: undefined } : undefined;
    if (this.selection && this.cardVersion !== this.selection.version + 1) this.selection = undefined;
  }

  interrupt(epoch: number): void {
    this.selection = undefined;
    if (this.flight && this.flight.epoch < epoch) this.flight.abort.abort();
    if (this.prior && this.prior.scope.epoch < epoch) this.prior = undefined;
  }

  async ask(flowId: string, body: Body, window: AbortSignal): Promise<SubmarineDialogueResult> {
    only(body, ['session_id', 'epoch', 'consent', 'model', 'request']);
    if (body.consent !== SUBMARINE_DIALOGUE_SCOPE || body.model !== this.model)
      throw new Refusal('consent', dialogueText('이 보드와 대화 모델의 전송에 다시 동의해 주세요.'), { status: 403 });
    if (window.aborted) throw stopped();
    const check = this.submarine.reading(flowId, body);
    const given = this.parsed(body.request), { doc, turns } = this.read(flowId);
    const scope = { flowId, session: body.session_id as string, epoch: body.epoch as number, rev: doc.flow.rev };
    check();
    if (doc.flow.id !== flowId || given.rev !== scope.rev) throw conflict();
    const ids = new Set(doc.nodes.map(({ id }) => id));
    if (given.withheld.some((id) => !ids.has(id))) throw invalid('현재 보드에 없는 노드는 가릴 수 없습니다.');
    const localOnly = new Set(this.withheld?.session === scope.session ? this.withheld.nodes : []);
    if ([...localOnly].some((id) => !ids.has(id)))
      throw new Refusal('conflict', dialogueText('가린 본문이 있던 보드가 바뀌었습니다. 새로 동의한 뒤 다시 물어 주세요.'));
    for (const id of given.withheld) localOnly.add(id);
    if (localOnly.size > DIALOGUE_LIMITS.kept) throw invalid('가린 노드가 너무 많습니다. 새로 동의한 뒤 다시 물어 주세요.');
    this.pin.take(scope.session, SUBMARINE_DIALOGUE_SCOPE);
    const active = this.agents?.session();
    if (active?.id === scope.session && this.openWork?.session !== scope.session && this.findOpenProposal) {
      this.openWork = {
        flowId, session: scope.session, epoch: active.epoch, proposal: this.findOpenProposal(flowId, scope.session),
      };
    }
    this.holdForCorrection(scope, given);

    this.flight?.abort.abort();
    const flight = this.flight = { abort: new AbortController(), epoch: scope.epoch };
    const timeout = AbortSignal.timeout(this.mostMs);
    const signal = AbortSignal.any([flight.abort.signal, window, timeout]);
    // What was asked stays open until another answer is shown. Words that come in two parts replace the first request.
    const version = this.cardVersion;
    // A stop or a cancel on the screen ends what was asked, also when no work was under way that the gate would hear of.
    const prior = this.prior && !given.stopped?.open && sameWork(this.prior.scope, scope) ? this.prior : undefined;
    const selection = this.selection;
    this.selection = undefined;
    this.withheld = { session: scope.session, nodes: localOnly };
    const request = { ...given, withheld: [...localOnly] };
    let viewedRev = scope.rev;

    function still() {
      if (window.aborted || flight.abort.signal.aborted) throw stopped();
      check();
      if (timeout.aborted) throw failed('대화 모델의 답이 늦어 기다리지 않습니다. 다시 말해 주세요.');
    }
    const readCurrent = () => {
      still();
      const { doc: current } = this.read(flowId);
      still();
      if (current.flow.id !== flowId) throw conflict();
      viewedRev = current.flow.rev;
      return current;
    };

    let onAbort: () => void = () => {};
    try {
      still();
      const ended = new Promise<never>((_, reject) => {
        onAbort = () => reject(signal.reason);
        signal.addEventListener('abort', onAbort, { once: true });
      });
      const call = this.calls.run(signal, async () => {
        if (readCurrent().flow.rev !== scope.rev) throw conflict();
        const { trusted, card, open, attestation, listed } =
          this.attest(scope, request, version === this.cardVersion ? prior : undefined, version, boardCaptions(doc, turns ?? []), selection);
        let kept: OpenEdit | undefined;
        still();
        const reply = await this.converse({
          doc, turns, request: trusted, signal, now: readCurrent,
          consent: { scope: SUBMARINE_DIALOGUE_SCOPE, model: this.model, active: () => { still(); return true; } },
          attestation: { ...attestation, keep: (open) => { kept = open; } },
        });
        return { trusted, card, open, reply, listed, kept };
      });
      const { trusted, card, open, reply, listed, kept } = await Promise.race([call, ended]);
      const result = parseSubmarineDialogueResult(reply);
      const revisionUsed = viewedRev;
      const current = readCurrent();
      if (result.model !== this.model || result.rev !== request.rev || result.v !== request.v ||
          result.to.length !== request.now.length || result.to.some((id, i) => id !== request.now[i].id)) throw failed();
      this.prior = undefined;
      for (const { id } of request.now) this.told.add(scope.session + ' ' + id);
      const moved = current.flow.rev !== scope.rev;
      const cardChanged = version !== this.cardVersion;
      if (moved || cardChanged) {
        const { edit, notes, options, ask, restore, withdraw, ...consultation } = result;
        const live = new Set(current.nodes.map(({ id }) => id));
        return {
          ...consultation,
          ...(moved && {
            moved: true as const,
            facts: revisionUsed === current.flow.rev && result.moved ? result.facts : [],
          }),
          ...(notes && { notes: { ...notes, ops: notes.ops.map((op) =>
            'nodes' in op ? { ...op, nodes: op.nodes.filter((id) => live.has(id)) } : op) } }),
          ...(edit || ask || restore ? {
            ask: { text: dialogueText(moved ? '보드가 바뀌어 제안을 넣지 않았습니다.' : '카드가 바뀌어 제안을 넣지 않았습니다.') },
          } : {}),
        };
      }
      if (open && request.now.some(({ text }) => {
        const { just, made } = evidence(text);
        return just && made;
      })) {
        const { edit, restore, options, ...consultation } = result;
        return { ...consultation, ask: { text: dialogueText(WHICH_RECENT) } };
      }
      const [source] = trusted.now;
      if (listed && result.edit && trusted.now.length === 1) this.selection = {
        scope, version, list: this.fingerprint([listed.id, listed.items]), source: this.source(source), command: this.fingerprint(result.edit.command),
      };
      const items = result.ask?.options ?? result.options;
      this.prior = { scope, options: items?.length ? this.fingerprint(items) : undefined,
        ...(kept && result.ask && !result.edit && trusted.now.every(({ rev }) => rev === scope.rev) && { held: {
          open: kept, ...(kept.about === 'card' && { card }), sources: trusted.now.map((turn) => this.source(turn)),
          text: answered(result).map((text) => this.fingerprint(text)),
        }, ...(result.withdraw && kept.about !== 'card' && { leaves: card }) }) };
      return result;
    } catch (error) {
      still();
      if (error instanceof Refusal) throw error;
      if (error instanceof CommandError && error.code === 'conflict') throw conflict();
      if (error instanceof LunaError && error.reason === 'timeout')
        throw failed('대화 모델의 답이 늦어 기다리지 않습니다. 다시 말해 주세요.');
      throw failed();
    } finally {
      signal.removeEventListener('abort', onAbort);
      if (this.flight === flight) this.flight = undefined;
    }
  }

  private parsed(value: unknown) {
    try { return parseSubmarineDialogueRequest(value); }
    catch (error) {
      if (error instanceof CommandError) throw invalid(submarineValidationText(error, '대화 요청 형식을 확인해 주세요.'));
      throw error;
    }
  }

  private fingerprint(value: unknown) {
    return createHmac('sha256', this.proofKey).update(JSON.stringify(value)).digest('hex');
  }

  private source({ id, text }: { id: string; text: string }): Source {
    return { id, words: this.fingerprint(text) };
  }

  private card(scope: Scope, proposal: string) {
    const row = this.agents?.get(scope.flowId, proposal);
    if (row?.state === 'open' && row.session_id === scope.session && row.epoch === scope.epoch &&
        row.proposal.base_rev === scope.rev && row.command.type !== 'undo' && row.command.type !== 'redo') return row;
  }

  private preview(scope: Scope, request: SubmarineDialogueRequest) {
    const live = request.events.findLast((event): event is CardEvent => 'proposal' in event);
    const card = (live?.kind === 'proposed' || live?.kind === 'held') && live.rev === scope.rev &&
      live.epoch === scope.epoch ? this.card(scope, live.proposal) : undefined;
    const summary = card?.proposal.summary.trim().slice(0, CONTEXT_LIMITS.pending).trimEnd();
    const pending = request.pending && request.pending === summary && !request.stopped?.card ? request.pending : undefined;
    return { live, card, pending };
  }

  private holdForCorrection(scope: Scope, request: SubmarineDialogueRequest) {
    const { live, card, pending } = this.preview(scope, request);
    const source = request.now.at(-1);
    if (live?.kind !== 'held' || !card || !pending || card.confirmationHeld ||
      source?.rev !== scope.rev || live.summary !== card.proposal.summary.slice(0, SUBMARINE_MEMORY_LIMITS.text)) return;
    const name = proposalTitleChange(source.text) !== undefined || /(?:이름|제목)\s*만\s*(?:바꿔|바꾸|고쳐|고치|수정|변경)/u.test(source.text);
    const number = ordinals(source.text).length === 1 && requests(source.text).some(({ does }) => does === 'add');
    if (!name && !number) return;
    this.agents?.save({ ...card, confirmationHeld: true });
  }

  private receiptNote(scope: Scope, note: DialogueNote): boolean {
    if (!note.receipt) return false;
    const row = this.agents?.get(scope.flowId, note.receipt);
    const receipt = row?.receipt;
    if (!row || row.session_id !== scope.session || row.state !== 'saved' || !receipt ||
        row.command.type === 'undo' || note.state !== (row.undone_rev === undefined ? 'done' : 'dropped') ||
        note.basis || note.why || note.replaces) return false;
    const summary = receipt.summary.trim();
    const limit = (summary.codePointAt(NOTE_LIMITS.text - 1) ?? 0) > 0xffff ? NOTE_LIMITS.text - 1 : NOTE_LIMITS.text;
    return note.text === summary.slice(0, limit).trimEnd() &&
      this.fingerprint(note.nodes) === this.fingerprint([...new Set(receipt.targets.nodes)].slice(0, NOTE_LIMITS.nodes));
  }

  private receipts(scope: Scope, events: readonly SubmarineMemoryEvent[]): Receipt[] {
    const attested = this.submarine.attested(scope.flowId, scope.session, events)
      .filter((event): event is Receipt => event.kind === 'saved' || event.kind === 'undone');
    if (!attested.length) return [];
    // The client may drop older events to fit its window. Its retained receipts must be the latest in server order.
    const tail = this.agents?.saved(scope.flowId)
      .filter((row) => row.session_id === scope.session && row.receipt && row.receipt.rev <= scope.rev)
      .sort((a, b) => a.receipt!.rev - b.receipt!.rev)
      .slice(-attested.length);
    if (tail?.length !== attested.length || tail.some((row, i) => row.id !== attested[i].receipt)) return [];
    return attested.map((event, i) => ({ ...event, focus: [], epoch: tail[i].epoch }));
  }

  private attest(scope: Scope, request: SubmarineDialogueRequest, prior: Prior | undefined, version: number,
    doc: FlowDoc, selection?: ListSelection) {
    const { live, card, pending } = this.preview(scope, request);
    const openId = this.findOpenProposal?.(scope.flowId, scope.session);
    const row = openId === undefined ? undefined : this.agents?.get(scope.flowId, openId);
    const open = row?.state === 'open' && row.session_id === scope.session && row.epoch <= scope.epoch ? row : undefined;
    const currentList = request.events.at(-1);
    const listed = currentList?.kind === 'listed' && currentList.rev === scope.rev && currentList.epoch === scope.epoch &&
      prior?.options === this.fingerprint(currentList.items) ? currentList : undefined;
    // Words that take the choice back choose again from the same list. It has to sit directly before the card that it led to.
    const source = selection && request.before.findLast((entry) => !('to' in entry));
    const before = request.events.at(-2);
    const chosen = live && currentList === live && pending && card && selection && source && version === selection.version + 1 &&
      sameWork(selection.scope, scope) && selection.command === this.fingerprint(card.command) && request.now.length === 1 &&
      correctsSubmarine(request.now[0].text) && sameSource(selection.source, this.source(source)) && source.rev === scope.rev &&
      before?.kind === 'listed' && before.epoch === live.epoch && before.rev === live.rev &&
      this.fingerprint([before.id, before.items]) === selection.list ? before : undefined;

    const receipts = this.receipts(scope, request.events);
    const used = new Set<string>();
    const notes = request.notes.flatMap((note) => {
      if (!note.receipt) return [note];
      if (used.has(note.receipt) || !this.receiptNote(scope, note)) return [];
      used.add(note.receipt);
      // The receipt proves the board edit, but provides no proof of the client's quoted words.
      return [{ ...note, quote: '' }];
    });
    const waiting = open ?? (pending ? card : undefined);
    const waitingSummary = waiting ? pending ?? OPEN_PREVIEW : undefined;
    const events: SubmarineMemoryEvent[] = [...receipts];
    // The open gate row comes after the saved receipts regardless of the screen's event order.
    // Keep a separately verified choice list last, where the reply verifier expects it.
    if (waiting && waitingSummary) events.push({
      id: this.fingerprint(['open-preview', waiting.id]),
      kind: 'proposed', proposal: waiting.id, summary: waitingSummary,
      rev: scope.rev, epoch: scope.epoch, focus: [],
    });
    const verifiedList = listed ?? chosen;
    if (verifiedList) events.push({ ...verifiedList, focus: [] });
    const trusted = { ...request, pending: waitingSummary, notes, events: events.slice(-SUBMARINE_MEMORY_LIMITS.events) };

    const shown = pending && card && isContextCommand(card.command) ? card.command : undefined;
    const about = this.held(scope, trusted, prior, pending ? card : undefined, currentList, doc), held = about && { ...about, ...(shown && { card: shown }) };
    const attestation: DialogueAttestation = {
      event: (event) => receipts.some(({ id, receipt, kind }) => id === event.id && receipt === event.receipt && kind === event.kind),
      note: (note) => notes.some(({ id }) => id === note.id),
      open: () => version === this.cardVersion ? held : undefined,
    };
    return { trusted, card: pending ? card?.id : undefined, open: waiting !== undefined, attestation, listed };
  }

  /** The edit of the question that was just asked, or else the card that waits. Neither is read from the request. */
  private held(scope: Scope, request: SubmarineDialogueRequest, prior: Prior | undefined, card: { id: string; command: AgentCommand } | undefined,
    event: SubmarineMemoryEvent | undefined, doc: FlowDoc): HeldEdit | undefined {
    const kept = prior?.held, last = request.before.at(-1);
    const words = (id: string) => request.before.find((entry) => entry.id === id && !('to' in entry) && entry.rev === scope.rev) ??
      (request.opening?.id === id ? request.opening : undefined);
    if (kept && last && 'to' in last && last.rev === scope.rev && kept.text.includes(this.fingerprint(last.text)) && kept.card === (kept.card && card?.id) &&
      last.to.length === kept.sources.length && kept.sources.every((source, index) => {
        const said = last.to[index] === source.id ? words(source.id) : undefined;
        return said && (('cut' in said && said.cut) || sameSource(source, this.source(said)));
      }) &&
      // A list that the screen shows has to be the one that the numbers were given for.
      (event?.kind !== 'listed' || prior?.options === this.fingerprint(event.items))) return { rev: scope.rev, open: kept.open, asked: true };
    // The screen asks some questions by itself. What they are about is worked out again from the words, and never taken from the request.
    // The server cannot prove that the screen asked them. They lead to a preview at most, and it is checked like any other.
    const [source, more] = last && 'to' in last && last.rev === scope.rev && !request.stopped?.open ? last.to : [], said = source && !more && !this.told.has(scope.session + ' ' + source) ? words(source) : undefined;
    const open = said && !card && !('cut' in said && said.cut) && !request.pairs.length ? orderSaid(said.text,
      outline(doc, { rev: scope.rev, text: '', focus: [], history: [] }, { neighbour: false }), request.withheld) : undefined;
    if (open) return { rev: scope.rev, open, asked: true };
    if (!card || !isContextCommand(card.command)) return;
    const partial = partsOf(card.command);
    return { rev: scope.rev, asked: false, open: { about: 'card', command: card.command, ...(partial && { partial }), choices: [] } };
  }
}
