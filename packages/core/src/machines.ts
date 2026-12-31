import type { AutomationMessage } from './automations.ts';
import type { AppLocale } from './locale.ts';
import type { AgentName, Approval, FlowDoc, Run, RunEvent, SkillInfo, StepDoing, StepVisit } from './types.ts';
import type { FileRef } from './files.ts';

/*
 * One server keeps the boards. Each run belongs to exactly one computer from its first step to its last:
 * the server itself, or another Mac that this person added. Whoever has a run is the only one that changes it,
 * so a line that breaks, or an answer that gets lost, never makes a step happen twice.
 */
export const MACHINE_PROTOCOL = 1;
/** The place of a board that nobody gave to another Mac. */
export const SERVER = 'server';

export type MachineForm = 'laptop' | 'desktop' | 'cloud';

export const machineProblemSources = {
  removed: '서버에서 이 Mac을 뺐습니다.',
  newerVersion: '이 Mac의 Anthill이 서버보다 새 버전입니다. 서버를 업데이트해 주세요.',
  olderVersion: '이 Mac의 Anthill이 오래됐습니다. 이 Mac에서 업데이트해 주세요.',
  otherInstance: '이 연결은 다른 Mac이나 다른 자료 폴더에서 이미 쓰고 있습니다. bin/aflow-machine join <서버 주소> --new를 실행해 주세요.',
} as const;
type MachineProblemSource = typeof machineProblemSources[keyof typeof machineProblemSources];

/** A computer that runs boards, the way a person sees it. */
export interface MachineView {
  id: string;
  name: string;
  /** The computer that keeps the boards. It is always the first. */
  server?: boolean;
  form?: MachineForm;
  online: boolean;
  added_at?: string;
  /** When it was last heard of. */
  seen_at?: string;
  /** Why it cannot work although it answers. */
  problem?: string;
  /** Original message key for a connection refusal authored by Anthill. */
  problemSource?: MachineProblemSource;
  /** How many boards run there. */
  boards: number;
}
/** boards: the Mac of every board that does not run on the server. address: where other Macs reach the server. Without one only this Mac does. */
export interface MachinesReply { machines: MachineView[]; boards: Record<string, string>; address?: string; here?: string }

/** Where a run is when it is not on the server. waiting: it has not begun there yet. stopping: a person stopped it, and the Mac has not heard. */
export interface RunPlace { machine: string; name: string; online: boolean; waiting?: boolean; stopping?: boolean }

// ---------------- what the two say to each other ----------------

/** Everything a Mac needs to run a board without asking again. allowed: the digests of what an automation may do by itself, by step. */
export interface RunOrder {
  run: Run;
  snapshot: FlowDoc;
  given?: unknown;
  agents: AgentName[];
  /** Files that commands are given a path to. */
  lend?: FileRef[];
  allowed?: Record<string, string>;
}
/** v: the number of the last event. It only goes up, and it is stored together with what it counts. events: those the server has not kept yet. */
export interface RunNews { id: string; v: number; run: Run; steps: StepVisit[]; approvals: Approval[]; events: RunEvent[]; /** Which end of a run on that Mac it was. Its clock can be set back. */ ended?: number }

/** A board that runs on this Mac, with the folder it works in. */
export interface MachineBoard { flow_id: string; folder?: string }

export type FromMachine =
  /** runs: those that go on there, and those whose end the server has not kept. */
  | { type: 'hello'; protocol: number; runLanguage?: true; touch?: true; instance: string; host: string; form?: MachineForm; runs: { id: string; v: number }[] }
  /** What it can work with. Asking the programs takes a while, so it comes after the hello. */
  | { type: 'has'; skills: SkillInfo[]; models: unknown }
  | { type: 'news'; news: RunNews }
  /** It never began there: it cannot, or it was stopped before. */
  | { type: 'declined'; id: string; error: string; errorText?: AutomationMessage }
  | { type: 'doing'; flow_id: string; run_id: string; node_id: string; visit: number; doing: StepDoing }
  | { type: 'activity'; path: string; rows: unknown[] }
  | { type: 'answer'; n: number; value?: unknown; error?: string; status?: number; details?: Record<string, unknown> };

export type ToMachine =
  | { type: 'welcome'; id: string; name: string; boards: MachineBoard[]; opencodex: boolean }
  /** Nothing is to be done for this server until it says welcome. */
  | { type: 'refused'; reason: string }
  | { type: 'boards'; boards: MachineBoard[]; opencodex: boolean }
  | { type: 'start'; order: RunOrder }
  /** kept: the news up to here is stored. over: the server gave the run up, so nothing more is to be done for it. */
  | { type: 'kept'; id: string; v: number; over?: boolean }
  | { type: 'stop'; id: string; actor: string }
  | { type: 'allowed'; id: string; allowed: Record<string, string> }
  | { type: 'forget'; flow_id: string }
  | { type: 'ask'; n: number; what: string; args: unknown; locale?: AppLocale };
