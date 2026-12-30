import type { DatabaseSync } from 'node:sqlite';
import type { Automation, AutomationPast, AutomationProgress } from '@aflow/core';
import type { Allowed } from './automation-gates.ts';

/** allowed: what was allowed beforehand, by step, as the digests of what the step did when the owner said so. folder_on: the other Mac whose folder it waits for. */
export interface AutomationRow extends Automation { allowed: Record<string, Allowed>; folder_on?: string }

/** What a run comes with: files, or the result of another board. */
export interface Came { given?: unknown; inputs?: Record<string, unknown> }
/** One start, or the reason there was none. told: what a person was already notified of. came: kept here only while there is no run that holds it. */
export interface PastRow extends AutomationPast { automation_id: string; slot: string; told?: string; came?: Came; progress?: Omit<AutomationProgress, 'run_id' | 'started_at'> }

/** new: not had its run yet, and as it is now since then. seen: was there before, or has had its run, and as it is now. gone: seen, and taken away since. */
export interface WatchedFile { name: string; sig: string; state: 'new' | 'seen' | 'gone'; at: number }

export class AutomationStore {
  constructor(private readonly db: DatabaseSync) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS automations (
        id TEXT PRIMARY KEY, flow_id TEXT NOT NULL REFERENCES flows(id) ON DELETE CASCADE, json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS automation_past (
        id INTEGER PRIMARY KEY AUTOINCREMENT, automation_id TEXT NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
        slot TEXT NOT NULL, run_id TEXT REFERENCES runs(id) ON DELETE SET NULL, at TEXT NOT NULL, json TEXT NOT NULL, UNIQUE(automation_id, slot)
      );
      CREATE INDEX IF NOT EXISTS automation_past_runs ON automation_past(run_id);
      CREATE TABLE IF NOT EXISTS automation_files (
        automation_id TEXT NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
        name TEXT NOT NULL, sig TEXT NOT NULL, state TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(automation_id, name)
      );
    `);
  }

  all(): AutomationRow[] {
    return this.db.prepare('SELECT json FROM automations ORDER BY rowid DESC').all().map((row) => JSON.parse(String(row.json)));
  }
  get(id: string): AutomationRow | undefined {
    const row = this.db.prepare('SELECT json FROM automations WHERE id = ?').get(id);
    return row && JSON.parse(String(row.json));
  }
  save(row: AutomationRow) {
    this.db.prepare('INSERT INTO automations VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET json = excluded.json').run(row.id, row.flow_id, JSON.stringify(row));
  }
  remove(id: string) { this.db.prepare('DELETE FROM automations WHERE id = ?').run(id); }

  /** Each start has a slot of its own, so the same one never happens twice. */
  has(id: string, slot: string) { return !!this.db.prepare('SELECT 1 FROM automation_past WHERE automation_id = ? AND slot = ?').get(id, slot); }
  add(slot: string, { automation_id, run_id, at, ...past }: Omit<PastRow, 'id' | 'slot'>) {
    this.db.prepare('INSERT INTO automation_past (automation_id, slot, run_id, at, json) VALUES (?, ?, ?, ?, ?)').run(automation_id, slot, run_id ?? null, at, JSON.stringify(past));
  }
  update({ id, automation_id, slot, run_id, at, ...past }: PastRow) { this.db.prepare('UPDATE automation_past SET json = ? WHERE id = ?').run(JSON.stringify(past), id); }
  past(id: string, most: number): PastRow[] {
    return this.db.prepare('SELECT * FROM automation_past WHERE automation_id = ? ORDER BY id DESC LIMIT ?').all(id, most).map(pastFrom);
  }
  one(id: string, pastId: number): PastRow | undefined {
    const row = this.db.prepare('SELECT * FROM automation_past WHERE automation_id = ? AND id = ?').get(id, pastId);
    return row && pastFrom(row);
  }
  ofRun(runId: string): PastRow | undefined {
    const row = this.db.prepare('SELECT * FROM automation_past WHERE run_id = ?').get(runId);
    return row && pastFrom(row);
  }
  /** Starts that nobody asked for by hand, since then. */
  starts(id: string, since: string): number {
    return Number(this.db.prepare("SELECT count(*) AS n FROM automation_past WHERE automation_id = ? AND run_id IS NOT NULL AND at > ? AND slot NOT LIKE 'now:%' AND slot NOT LIKE 'again:%'").get(id, since)!.n);
  }
  /** Runs that automations started and that are not over, on one board or on all. */
  going(flowId?: string): PastRow[] {
    return this.db.prepare(`SELECT automation_past.* FROM automation_past JOIN runs ON runs.id = run_id
      WHERE runs.status IN ('running', 'waiting')${flowId === undefined ? '' : ' AND runs.flow_id = ?'} ORDER BY automation_past.id`).all(...(flowId === undefined ? [] : [flowId])).map(pastFrom);
  }
  /** Runs whose last word here was that they go on. */
  unsettled(): string[] {
    return this.db.prepare("SELECT run_id FROM automation_past WHERE run_id IS NOT NULL AND json_extract(json, '$.state') IN ('running', 'waiting')").all().map((row) => String(row.run_id));
  }
  /** Runs of a board that came to their end and have started nothing here yet, the latest first. What had ended before is kept like the files that were there before: a clock can be set back. */
  finished(id: string, flowId: string): string[] {
    const rows = this.db.prepare(`SELECT runs.id, machine_id, ended, max(run_events.rowid) AS nth FROM runs LEFT JOIN runs_away ON runs_away.run_id = runs.id JOIN run_events ON run_events.run_id = runs.id AND json_extract(run_events.json, '$.type') = 'run_completed'
      WHERE flow_id = ? AND status = 'completed'
        AND NOT EXISTS (SELECT 1 FROM automation_past WHERE automation_id = ? AND slot = 'run:' || runs.id)
        AND NOT EXISTS (SELECT 1 FROM automation_files WHERE automation_id = ? AND name = runs.id)
      GROUP BY runs.id`).all(flowId, id, id) as unknown as { id: string; machine_id: string | null; ended: number | null; nth: number }[];
    // Another Mac counts the ends of its runs itself: news of them may come in any order. A board moves only when none of its runs is under way.
    return rows.sort((a, b) => a.machine_id && a.machine_id === b.machine_id ? b.ended! - a.ended! : b.nth - a.nth).map((row) => row.id);
  }

  files(id: string): WatchedFile[] {
    return this.db.prepare('SELECT name, sig, state, at FROM automation_files WHERE automation_id = ? ORDER BY rowid').all(id) as unknown as WatchedFile[];
  }
  saveFile(id: string, { name, sig, state, at }: WatchedFile) {
    this.db.prepare('INSERT INTO automation_files VALUES (?, ?, ?, ?, ?) ON CONFLICT(automation_id, name) DO UPDATE SET sig = excluded.sig, state = excluded.state, at = excluded.at').run(id, name, sig, state, at);
  }
  forgetFile(id: string, name: string) { this.db.prepare('DELETE FROM automation_files WHERE automation_id = ? AND name = ?').run(id, name); }
  forgetFiles(id: string) { this.db.prepare('DELETE FROM automation_files WHERE automation_id = ?').run(id); }
}

function pastFrom(row: Record<string, unknown>): PastRow {
  return { ...JSON.parse(String(row.json)), id: Number(row.id), automation_id: String(row.automation_id), slot: String(row.slot), at: String(row.at), ...(row.run_id !== null && { run_id: String(row.run_id) }) };
}
