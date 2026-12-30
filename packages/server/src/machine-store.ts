import type { DatabaseSync } from 'node:sqlite';
import type { RunOrder } from '@aflow/core';

/** said: what the Mac last told of itself, for a screen that is opened while it is away. */
export interface MachineRow { id: string; name: string; key_hash: string; instance: string | null; added_at: string; seen_at: string | null; said: Record<string, unknown> }
/** A run that another Mac has. stop_by: who stopped it, until that Mac has. over: the server ended it here, and takes nothing more for it. ended: which end of a run on that Mac it was. */
export interface RunAway { run_id: string; machine_id: string; order: RunOrder; stop_by: string | null; over: boolean; ended: number | null }

const machineFrom = (row: Record<string, unknown>) => ({ ...row, said: JSON.parse(String(row.said)) }) as unknown as MachineRow;
const awayFrom = ({ order_json, over, ...row }: Record<string, unknown>) => ({ ...row, order: JSON.parse(String(order_json)), over: !!over }) as unknown as RunAway;

export class MachineStore {
  constructor(private readonly db: DatabaseSync) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS machines (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, key_hash TEXT NOT NULL UNIQUE, instance TEXT,
        added_at TEXT NOT NULL, seen_at TEXT, said TEXT NOT NULL DEFAULT '{}'
      );
      CREATE TABLE IF NOT EXISTS board_places (
        flow_id TEXT PRIMARY KEY REFERENCES flows(id) ON DELETE CASCADE,
        machine_id TEXT NOT NULL REFERENCES machines(id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS runs_away (
        run_id TEXT PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE, machine_id TEXT NOT NULL,
        order_json TEXT NOT NULL, stop_by TEXT, over INTEGER NOT NULL DEFAULT 0, ended INTEGER
      );
    `);
  }

  all(): MachineRow[] { return this.db.prepare('SELECT * FROM machines ORDER BY rowid').all().map(machineFrom); }
  get(id: string): MachineRow | undefined { const row = this.db.prepare('SELECT * FROM machines WHERE id = ?').get(id); return row && machineFrom(row); }
  byKey(hash: string): MachineRow | undefined { const row = this.db.prepare('SELECT * FROM machines WHERE key_hash = ?').get(hash); return row && machineFrom(row); }
  save({ id, name, key_hash, instance, added_at, seen_at, said }: MachineRow) {
    this.db.prepare(`INSERT INTO machines VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET
      name = excluded.name, instance = excluded.instance, seen_at = excluded.seen_at, said = excluded.said`).run(id, name, key_hash, instance, added_at, seen_at, JSON.stringify(said));
  }
  seen(id: string, at: string) { this.db.prepare('UPDATE machines SET seen_at = ? WHERE id = ?').run(at, id); }
  remove(id: string) { this.db.prepare('DELETE FROM machines WHERE id = ?').run(id); }

  places(): Record<string, string> { return Object.fromEntries(this.db.prepare('SELECT flow_id, machine_id FROM board_places').all().map((row) => [String(row.flow_id), String(row.machine_id)])); }
  placeOf(flowId: string): string | undefined { const row = this.db.prepare('SELECT machine_id FROM board_places WHERE flow_id = ?').get(flowId); return row && String(row.machine_id); }
  put(flowId: string, machineId?: string) {
    if (machineId === undefined) this.db.prepare('DELETE FROM board_places WHERE flow_id = ?').run(flowId);
    else this.db.prepare('INSERT INTO board_places VALUES (?, ?) ON CONFLICT(flow_id) DO UPDATE SET machine_id = excluded.machine_id').run(flowId, machineId);
  }

  away(runId: string): RunAway | undefined { const row = this.db.prepare('SELECT * FROM runs_away WHERE run_id = ?').get(runId); return row && awayFrom(row); }
  isAway(runId: string): boolean { return !!this.db.prepare('SELECT 1 FROM runs_away WHERE run_id = ?').get(runId); }
  send(order: RunOrder, machineId: string) { this.db.prepare('INSERT INTO runs_away (run_id, machine_id, order_json) VALUES (?, ?, ?)').run(order.run.id, machineId, JSON.stringify(order)); }
  stop(runId: string, actor: string) { this.db.prepare('UPDATE runs_away SET stop_by = coalesce(stop_by, ?) WHERE run_id = ?').run(actor, runId); }
  /** What was needed to begin is of no use any more. */
  over(runId: string) { this.db.prepare("UPDATE runs_away SET over = 1, order_json = '{}' WHERE run_id = ?").run(runId); }
  ended(runId: string, nth: number) { this.db.prepare('UPDATE runs_away SET ended = ? WHERE run_id = ?').run(nth, runId); }
  /** Runs that a Mac has and that are not at their end, as far as is known here. */
  going(machineId?: string): RunAway[] {
    return this.db.prepare(`SELECT runs_away.* FROM runs_away JOIN runs ON runs.id = run_id WHERE over = 0 AND runs.status IN ('running', 'waiting')${machineId === undefined ? '' : ' AND machine_id = ?'} ORDER BY runs_away.rowid`)
      .all(...(machineId === undefined ? [] : [machineId])).map(awayFrom);
  }
  /** The number of the last thing that is known of a run here. */
  version(runId: string): number { return Number(this.db.prepare('SELECT coalesce(max(seq), 0) AS v FROM run_events WHERE run_id = ?').get(runId)!.v); }
}

/** What a Mac that only runs boards keeps beside its runs. */
export class TakenStore {
  constructor(private readonly db: DatabaseSync) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS taken (
        run_id TEXT PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE, kept INTEGER NOT NULL DEFAULT 0, allowed_json TEXT NOT NULL, ended INTEGER
      );
      CREATE TABLE IF NOT EXISTS machine_self (key TEXT PRIMARY KEY, json TEXT NOT NULL);
    `);
  }
  has(runId: string): boolean { return !!this.db.prepare('SELECT 1 FROM taken WHERE run_id = ?').get(runId); }
  add(runId: string, allowed: Record<string, string>) { this.db.prepare('INSERT INTO taken (run_id, allowed_json) VALUES (?, ?)').run(runId, JSON.stringify(allowed)); }
  kept(runId: string): number { return Number(this.db.prepare('SELECT kept FROM taken WHERE run_id = ?').get(runId)?.kept ?? 0); }
  keep(runId: string, v: number) { this.db.prepare('UPDATE taken SET kept = ? WHERE run_id = ?').run(v, runId); }
  /** Counts the ends of runs, once each, and says which one this was. The count goes on when boards are gone. */
  end(runId: string): number {
    const known = this.db.prepare('SELECT ended FROM taken WHERE run_id = ?').get(runId)?.ended;
    if (known) return Number(known);
    const nth = (this.self<number>('ends') ?? 0) + 1;
    this.setSelf('ends', nth);
    this.db.prepare('UPDATE taken SET ended = ? WHERE run_id = ?').run(nth, runId);
    return nth;
  }
  allowed(runId: string): Record<string, string> { const row = this.db.prepare('SELECT allowed_json FROM taken WHERE run_id = ?').get(runId); return row ? JSON.parse(String(row.allowed_json)) : {}; }
  allow(runId: string, allowed: Record<string, string>) { this.db.prepare('UPDATE taken SET allowed_json = ? WHERE run_id = ?').run(JSON.stringify(allowed), runId); }
  /** Runs that go on, and those whose last news the server has not kept. */
  unsettled(): { id: string; v: number; flow_id: string }[] {
    return this.db.prepare(`SELECT id, flow_id, (SELECT coalesce(max(seq), 0) FROM run_events WHERE run_id = runs.id) AS v FROM runs JOIN taken ON run_id = id
      WHERE status IN ('running', 'waiting') OR kept < (SELECT coalesce(max(seq), 0) FROM run_events WHERE run_id = runs.id) ORDER BY runs.rowid`)
      .all().map((row) => ({ id: String(row.id), v: Number(row.v), flow_id: String(row.flow_id) }));
  }
  self<T>(key: string): T | undefined { const row = this.db.prepare('SELECT json FROM machine_self WHERE key = ?').get(key); return row && JSON.parse(String(row.json)) as T; }
  setSelf(key: string, value: unknown) { this.db.prepare('INSERT INTO machine_self VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET json = excluded.json').run(key, JSON.stringify(value)); }
}
