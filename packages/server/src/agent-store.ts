import type { DatabaseSync } from 'node:sqlite';
import type { AgentCommand, AgentProposal, AgentReceipt, FlowEdge, FlowNode, LayoutDir, StepIds } from '@aflow/core';

export interface SubmarineSession { id: string; flow_id: string; window_id: string; epoch: number; started_at: string }
/** What an edit of the agent left on the board, as it was stored. Undo compares the board of now with this. */
export interface AgentTrace {
  nodes: FlowNode[];
  edges: FlowEdge[];
  changes: { id: string; before: Record<string, unknown>; after: Record<string, unknown> }[];
  /** Lines that were there before and were led elsewhere. Missing in what was saved before there was such an edit. */
  lines?: { id: string; before: Record<string, unknown>; after: Record<string, unknown> }[];
  /** What it took away, whole. Missing in what was saved before anything could be. */
  gone?: { nodes: FlowNode[]; edges: FlowEdge[] };
  /** Which way the board ran, when the edit turned it. */
  flow?: { before: LayoutDir; after: LayoutDir };
  /** Where the nodes around it stood when it had been taken back. Missing while it is on the board, and in what was taken back before this was kept. */
  left?: { id: string; x: number; y: number; fixed: boolean; group: string | null }[];
}
/** One request: what was proposed, what was decided and what was saved. */
export interface AgentRow {
  id: string;
  flow_id: string;
  request_id: string;
  request_hash: string;
  session_id: string;
  epoch: number;
  state: 'open' | 'saved' | 'replaced' | 'withdrawn' | 'interrupted' | 'refused';
  /** undo and redo name their receipt here. */
  command: AgentCommand;
  /** An open card held for correction supplies context only. */
  confirmationHeld?: true;
  /** What each edit of it names the node and the line it makes. Missing in what was saved before there were plans. */
  ids?: StepIds[];
  proposal: AgentProposal;
  /** How many of its ops only save the places that the screen shows. Missing in what was proposed before a board could be turned. */
  laid?: number;
  /** The comments on what it deletes or divides, by the time it was shown. Missing in what was proposed before this was kept. */
  remarks?: string[];
  /** Why it was refused after it had been shown. */
  refusal?: string;
  receipt?: AgentReceipt;
  trace?: AgentTrace;
  /** The revision that took it back. Gone once it is applied again. */
  undone_rev?: number;
  /** The revision that put it on the board last. */
  live_rev?: number;
}
const read = (row: unknown) => JSON.parse((row as { json: string }).json) as AgentRow;

/** Proposals and receipts of Submarine. Made on first use, so a server without it keeps its data as it was. */
export class AgentStore {
  constructor(private readonly db: DatabaseSync) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS agent_receipts (
        seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, flow_id TEXT NOT NULL REFERENCES flows(id) ON DELETE CASCADE,
        request_id TEXT NOT NULL, state TEXT NOT NULL, json TEXT NOT NULL, UNIQUE(flow_id, request_id)
      );
      CREATE INDEX IF NOT EXISTS agent_receipts_state ON agent_receipts(flow_id, state);
    `);
  }

  session(): SubmarineSession | undefined {
    const row = this.db.prepare("SELECT json FROM settings WHERE key = 'submarine'").get();
    return row && JSON.parse(String(row.json));
  }
  setSession(session: SubmarineSession | undefined) {
    if (!session) this.db.prepare("DELETE FROM settings WHERE key = 'submarine'").run();
    else this.db.prepare("INSERT INTO settings VALUES ('submarine', ?) ON CONFLICT(key) DO UPDATE SET json = excluded.json").run(JSON.stringify(session));
  }

  get(flowId: string, id: string) {
    const row = this.db.prepare('SELECT json FROM agent_receipts WHERE flow_id = ? AND id = ?').get(flowId, id);
    return row && read(row);
  }
  requested(flowId: string, requestId: string) {
    const row = this.db.prepare('SELECT json FROM agent_receipts WHERE flow_id = ? AND request_id = ?').get(flowId, requestId);
    return row && read(row);
  }
  saved(flowId: string) {
    return this.db.prepare("SELECT json FROM agent_receipts WHERE flow_id = ? AND state = 'saved' ORDER BY seq").all(flowId).map(read);
  }
  save(row: AgentRow) {
    this.db.prepare(`
      INSERT INTO agent_receipts(id, flow_id, request_id, state, json) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET state = excluded.state, json = excluded.json
    `).run(row.id, row.flow_id, row.request_id, row.state, JSON.stringify(row));
  }
  /** Whatever was shown and not saved can no longer be saved. made: only requests whose number begins so. */
  close(state: Exclude<AgentRow['state'], 'open' | 'saved'>, made = '') {
    for (const row of this.db.prepare("SELECT json FROM agent_receipts WHERE state = 'open'").all().map(read)) if (row.request_id.startsWith(made)) this.save({ ...row, state });
  }
}
