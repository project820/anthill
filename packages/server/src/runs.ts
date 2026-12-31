import type { AppLocale, AgentName, AutomationGate, FileRef, FlowDoc, RunDetail, TrustedCommand } from '@aflow/core';
import { gatesOf, type Allowed } from './automation-gates.ts';
import { ApiError } from './errors.ts';
import type { FileStore } from './files.ts';
import { readFolder, realFolder, takeFiles, type Seen, type TakenFile } from './folders.ts';
import type { Machines } from './machines.ts';
import type { Runner, RunStart } from './runner.ts';
import type { Store, Verdict } from './store.ts';

const TAKE_MS = 15 * 60_000;
/** lend: files that commands are given a path to. allowed: the digests of what an automation may do by itself. */
export interface Start extends RunStart { lend?: FileRef[]; allowed?: Record<string, string> }

/** Every run, whether this server has it or another Mac. Whoever has it does the work, and here is where the two are told apart. */
export class Runs {
  constructor(private readonly store: Store, private readonly here: Runner, private readonly away: Machines, private readonly files: FileStore) {}

  workplace(flowId: string) { return this.here.workplace(flowId); }
  check(snapshot: FlowDoc, locale?: AppLocale) { this.here.check(snapshot, locale); }
  isCommand(id: string, node: string) { return this.here.isCommand(id, node); }
  get(id: string): RunDetail { return this.away.shown(this.here.get(id)); }
  /** The other Mac that runs a board, where there is one. */
  machineOf(flowId: string) { return this.away.machineOf(flowId); }
  /** Whether an automation can begin on it now. */
  automates(flowId: string) { return this.away.automates(flowId); }
  /** Whether the Mac that runs it has to be updated before an automation can begin. */
  older(flowId: string) { return this.away.older(flowId); }
  /** Whether more is known of its runs elsewhere, and on its way. */
  behind(flowId: string) { return this.away.behind(flowId); }

  create(snapshot: FlowDoc, inputs: Record<string, unknown>, actor: string, expectedRev?: number, { lend, allowed, ...start }: Start = {}): RunDetail {
    if (!this.away.placeOf(snapshot.flow.id)) {
      // Commands get the very files the other steps read. The original may be another by the time they are run.
      const files = lend?.length ? this.files.lend(lend) : [];
      return this.here.create(snapshot, { ...inputs, ...(files.length && { file: files[0], files }) }, actor, expectedRev, start);
    }
    if (expectedRev !== undefined && snapshot.flow.rev !== expectedRev) throw new ApiError(409, '보드가 변경됐습니다. 최신 내용을 확인한 뒤 실행하세요.');
    this.here.check(snapshot, start.locale);
    return this.away.create(snapshot, inputs, actor, { ...start, lend, allowed });
  }

  async next(id: string, actor: string, agent?: AgentName): Promise<unknown> {
    return this.away.has(id) ? this.away.askRun(id, 'next', { actor, agent }) : this.here.next(id, actor, agent);
  }
  async submit(id: string, node: string, actor: string, submission: Parameters<Runner['submit']>[3]): Promise<Verdict & { run: RunDetail }> {
    if (!this.away.has(id)) return this.here.submit(id, node, actor, submission);
    return { ...await this.away.askRun<Verdict>(id, 'submit', { node, actor, submission }), run: this.get(id) };
  }
  async decide(id: string, ...how: Parameters<Runner['decide']> extends [string, ...infer Rest] ? Rest : never): Promise<RunDetail> {
    if (!this.away.has(id)) return this.here.decide(id, ...how);
    if (how[7]) this.away.checkGuest(id);
    await this.away.askRun(id, 'decide', { how });
    return this.get(id);
  }
  async confirm(id: string, ...how: Parameters<Runner['confirm']> extends [string, ...infer Rest] ? Rest : never): Promise<RunDetail> {
    if (!this.away.has(id)) return this.here.confirm(id, ...how);
    await this.away.askRun(id, 'confirm', { how });
    return this.get(id);
  }
  async startAuto(id: string, agents: AgentName[]): Promise<void> {
    if (this.away.has(id)) await this.away.askRun(id, 'auto', { agents });
    else this.here.startAuto(id, agents);
  }
  cancel(id: string, actor: string): RunDetail { return this.away.has(id) ? this.away.stop(id, actor) : this.here.cancel(id, actor); }
  tend(id: string) { if (!this.away.has(id)) this.here.tend(id); }
  /** What the automation of a run may do by itself is another now. */
  allow(id: string, allowed: Record<string, string>) { this.away.allow(id, allowed); }

  deleteFlow(id: string) {
    const machine = this.away.placeOf(id);
    this.here.deleteFlow(id);
    this.away.forget(id, machine);
  }

  /** The steps of a board that stop for a person, as they are on the Mac that runs it. */
  async gates(snapshot: FlowDoc, allowed: Record<string, Allowed>, locale: AppLocale = 'ko'): Promise<(AutomationGate & { of?: Allowed['of'] })[]> {
    const { id } = snapshot.flow, machine = this.away.placeOf(id);
    return machine ? this.away.ask(machine, 'gates', { snapshot, allowed, locale }) : gatesOf(snapshot, this.workplace(id), allowed, (node, hash) => this.store.isTrusted(id, node, hash), locale);
  }
  async trusted(flowId: string): Promise<TrustedCommand[]> {
    const machine = this.away.placeOf(flowId);
    return machine ? this.away.ask(machine, 'trusted', { flow_id: flowId }) : this.store.trustedCommands(flowId);
  }
  async revoke(flowId: string, node: string, hash: string): Promise<void> {
    const machine = this.away.placeOf(flowId);
    if (machine) await this.away.ask(machine, 'revoke', { flow_id: flowId, node, hash });
    else this.store.revokeTrust(flowId, node, hash);
  }

  // A folder is on the Mac it was chosen on, wherever its board is by now. No Mac is this server.
  async folder(machine: string | undefined, path: string): Promise<string | undefined> {
    return machine ? await this.away.ask<string | null>(machine, 'folder', { path }) ?? undefined : realFolder(path);
  }
  async readFolder(machine: string | undefined, path: string): Promise<Seen[] | undefined> {
    return machine ? await this.away.ask<Seen[] | null>(machine, 'read', { path }) ?? undefined : readFolder(path);
  }
  async takeFiles(machine: string | undefined, path: string, names: string[]): Promise<TakenFile[]> {
    return machine ? this.away.ask(machine, 'take', { path, names }, TAKE_MS) : takeFiles(this.files, path, names);
  }

  recover() { this.here.recover(); }
  close() { return this.here.close(); }
}
