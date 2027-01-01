import { TalkStore } from './talk-store.ts';
import { RoomStore } from './room-store.ts';
import { SessionStore } from './session-store.ts';
import { AgentStore } from './agent-store.ts';
import { AutomationStore } from './automation-store.ts';
import { MachineStore, TakenStore } from './machine-store.ts';
import { Push, type PushOptions } from './push.ts';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { foldsAway, hiddenIn, isAppLocale } from '@aflow/core';
import type { AgentName, AppSettings, Approval, AssistantMessage, CommandArgs, Flow, FlowDoc, FlowEdge, FlowNode, Op, Run, RunDetail, RunEvent, StepVisit, Thread, TrustedCommand } from '@aflow/core';
import { ApiError, BoardDataError } from './errors.ts';
import type { Source } from './talk.ts';

/** fold: the number of the folding boundary when it was asked or said. */
export type StoredAssistantMessage = AssistantMessage & { answers?: Record<string, string>; fold?: number };

/**
 * n: counts how often something may have been folded away that was told before. It only goes up, and what was said under a lower number
 * is never told to Submarine again. rev: the version that did it last. aside and thoughts: what was said to the assistant beside
 * the board, and what was thought further there, may come from what is folded away.
 */
export interface Fold { n: number; rev: number; aside: boolean; thoughts: boolean }

export interface StoredStep extends StepVisit {
  lease_token: string | null;
  superseded_by?: Pick<StepVisit, 'node_id' | 'visit'>;
  superseded_lease_hash?: string;
  reapproval_after?: Pick<StepVisit, 'node_id' | 'visit'>;
}
export interface StoredRunDetail extends RunDetail { steps: StoredStep[] }
/** Whether somebody without the owner's key passed a check in it. */
export const guestLooked = (detail?: RunDetail) => !!detail?.events.some((event) => event.type === 'approval_decided' && (event.payload as { keyless?: boolean } | null)?.keyless);

interface JsonRow { json: string }
type FlowSettings = Pick<Flow, 'brainstorm' | 'theme' | 'canvas' | 'styles' | 'edge_types' | 'arrange' | 'mode' | 'boardMaps'>;
interface FlowRow extends Omit<Flow, keyof FlowSettings> { settings_json: string | null }
interface RunRow extends Omit<Run, 'inputs' | 'automated'> { inputs_json: string; snapshot_json: string; automated?: number | null }
export interface EditEffect {
  kind: 'flow' | 'node' | 'edge';
  id: string;
  fields: string[] | null;
  removedIdentity?: string;
}
interface LogEntry { rev: number; actor: string; ops: Op[]; ts: string; effects?: EditEffect[]; from?: Source['from']; talk?: string }
export interface Effect {
  key: string;
  run_id: string;
  node_id: string;
  visit: number;
  status: 'reserved' | 'done' | 'unknown' | 'released';
  result_json: string | null;
  ts: string;
}
export interface Verdict { accepted: boolean; reason?: string }
export type PendingJoin = Pick<StepVisit, 'node_id' | 'visit' | 'from'>;

function fromJson<T>(row: unknown): T {
  return JSON.parse((row as JsonRow).json) as T;
}

function threadFromJson(row: unknown): Thread {
  const thread = fromJson<Thread>(row);
  if (thread.proposal && !thread.proposal.proposal_id) {
    // Proposals already on disk keep a stable ID until they are replaced.
    const hash = createHash('sha256').update(JSON.stringify([thread.id, thread.proposal])).digest('hex');
    thread.proposal.proposal_id = 'p_legacy_' + hash;
  }
  return thread;
}

function jsonObject(value: string) {
  const parsed: unknown = JSON.parse(value);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new BoardDataError();
  return parsed;
}

function flowFromRow(row: unknown): Flow {
  const { settings_json, ...flow } = row as FlowRow;
  return { ...(settings_json === null ? {} : jsonObject(settings_json)), ...flow };
}

function boardRow<T extends FlowNode | FlowEdge>(row: unknown, kind: 'node' | 'edge'): T {
  const { id, json } = row as JsonRow & { id: string };
  const object = jsonObject(json) as Partial<FlowNode & FlowEdge>;
  const fields = kind === 'node' ? ['kind', 'title', 'body'] as const : ['source', 'target', 'label'] as const;
  if (object.id !== id || fields.some(field => typeof object[field] !== 'string')) throw new BoardDataError();
  return object as T;
}

function runFromRow(row: RunRow): Run {
  const { inputs_json, snapshot_json, locale, automated, ...run } = row;
  return { ...run, ...(isAppLocale(locale) && { locale }), ...(automated === 1 && { automated: true }), inputs: JSON.parse(inputs_json) };
}

/** The word as it stands inside stored JSON, with nothing in it read as a wildcard. */
const like=(word:string)=>'%'+word.replace(/[\\%_]/g,'\\$&')+'%';
const within=(word:string)=>'%'+JSON.stringify(word).slice(1,-1).replace(/[\\%_]/g,'\\$&')+'%';

export class Store {
  private readonly db: DatabaseSync;
  readonly talks: TalkStore;
  readonly rooms: RoomStore;
  readonly sessions: SessionStore;
  readonly automations: AutomationStore;
  readonly machines: MachineStore;
  private takenStore?: TakenStore;
  /** Only a Mac that runs boards for a server has this. */
  get taken() { return this.takenStore ??= new TakenStore(this.db); }
  private agentStore?: AgentStore;
  get agents() { return this.agentStore ??= new AgentStore(this.db); }
  /** The devices that are told live in the same file as the boards. */
  push(options: Omit<PushOptions, 'db'>) { return new Push({ ...options, db: this.db }); }

  constructor(path: string, now = Date.now) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS flows (
        id TEXT PRIMARY KEY, title TEXT NOT NULL, layout TEXT NOT NULL, rev INTEGER NOT NULL,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS flow_settings (
        flow_id TEXT PRIMARY KEY REFERENCES flows(id) ON DELETE CASCADE,
        json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS nodes (
        flow_id TEXT NOT NULL REFERENCES flows(id) ON DELETE CASCADE,
        id TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY(flow_id, id)
      );
      CREATE TABLE IF NOT EXISTS edges (
        flow_id TEXT NOT NULL REFERENCES flows(id) ON DELETE CASCADE,
        id TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY(flow_id, id)
      );
      CREATE TABLE IF NOT EXISTS oplog (
        flow_id TEXT NOT NULL REFERENCES flows(id) ON DELETE CASCADE,
        rev INTEGER NOT NULL, actor TEXT NOT NULL, ops_json TEXT NOT NULL,
        ts TEXT NOT NULL, base_rev INTEGER, PRIMARY KEY(flow_id, rev)
      );
      CREATE TABLE IF NOT EXISTS oplog_effects (
        flow_id TEXT NOT NULL, rev INTEGER NOT NULL, effects_json TEXT NOT NULL, PRIMARY KEY(flow_id, rev),
        FOREIGN KEY (flow_id, rev) REFERENCES oplog(flow_id, rev) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS oplog_sources (
        flow_id TEXT NOT NULL, rev INTEGER NOT NULL, source TEXT NOT NULL, talk TEXT, PRIMARY KEY(flow_id, rev),
        FOREIGN KEY (flow_id, rev) REFERENCES oplog(flow_id, rev) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS fold_boundaries (
        flow_id TEXT PRIMARY KEY REFERENCES flows(id) ON DELETE CASCADE, n INTEGER NOT NULL, rev INTEGER NOT NULL,
        seen INTEGER NOT NULL, aside INTEGER NOT NULL, thoughts INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS threads (
        id TEXT PRIMARY KEY, flow_id TEXT NOT NULL REFERENCES flows(id) ON DELETE CASCADE, json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS assistant_messages (
        flow_id TEXT NOT NULL REFERENCES flows(id) ON DELETE CASCADE,
        id TEXT NOT NULL, json TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(flow_id, id)
      );
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY, json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY, flow_id TEXT NOT NULL REFERENCES flows(id) ON DELETE CASCADE,
        flow_rev INTEGER NOT NULL, status TEXT NOT NULL, inputs_json TEXT NOT NULL, snapshot_json TEXT NOT NULL,
        created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS run_locales (
        run_id TEXT PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE, locale TEXT NOT NULL, automated INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS steps (
        run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE, node_id TEXT NOT NULL,
        visit INTEGER NOT NULL, json TEXT NOT NULL, PRIMARY KEY(run_id, node_id, visit)
      );
      CREATE TABLE IF NOT EXISTS approvals (
        run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE, node_id TEXT NOT NULL,
        visit INTEGER NOT NULL, json TEXT NOT NULL, PRIMARY KEY(run_id, node_id, visit)
      );
      CREATE TABLE IF NOT EXISTS run_events (
        run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL, json TEXT NOT NULL, PRIMARY KEY(run_id, seq)
      );
      CREATE TABLE IF NOT EXISTS effects (
        key TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
        node_id TEXT NOT NULL, visit INTEGER NOT NULL, status TEXT NOT NULL,
        result_json TEXT, ts TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS run_auto (
        run_id TEXT PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE, agents_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS trusted (
        flow_id TEXT NOT NULL REFERENCES flows(id) ON DELETE CASCADE,
        node_id TEXT NOT NULL, command_hash TEXT NOT NULL, json TEXT NOT NULL,
        PRIMARY KEY(flow_id, node_id, command_hash)
      );
      CREATE TABLE IF NOT EXISTS submissions (
        run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
        node_id TEXT NOT NULL, id TEXT NOT NULL, lease_token TEXT NOT NULL, json TEXT NOT NULL,
        PRIMARY KEY(run_id, node_id, id)
      );
      CREATE TABLE IF NOT EXISTS pending_joins (
        run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
        node_id TEXT NOT NULL, visit INTEGER NOT NULL, from_json TEXT, PRIMARY KEY(run_id, node_id, visit)
      );
      UPDATE run_events SET json = json_remove(json, '$.payload.submission_id')
        WHERE json_extract(json, '$.type') IN ('step_submitted', 'step_rejected')
          AND json_type(json, '$.payload.submission_id') IS NOT NULL;
    `);
    this.talks = new TalkStore(this.db, this, now);
    this.rooms = new RoomStore(this.db);
    this.sessions = new SessionStore(this.db);
    this.automations = new AutomationStore(this.db);
    this.machines = new MachineStore(this.db);
    this.transaction(() => {
      const columns = this.db.prepare('PRAGMA table_info(pending_joins)').all();
      if (!columns.some(({ name }) => name === 'from_json')) {
        this.db.exec('ALTER TABLE pending_joins ADD COLUMN from_json TEXT');
      }
    });
  }

  close() { this.db.close(); }

  transaction<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  // This connection's writes and commits from other connections both invalidate lab views.
  changeStamp():string {
    const row=this.db.prepare('SELECT total_changes() AS local, data_version AS other FROM pragma_data_version').get()!;
    return String(row.local)+'/'+String(row.other);
  }

  flows(): Flow[] {
    return this.db.prepare(`
      SELECT flows.*, flow_settings.json AS settings_json
      FROM flows LEFT JOIN flow_settings ON flows.id = flow_settings.flow_id
      ORDER BY flows.updated_at DESC, flows.rowid DESC
    `).all().map(row => {
      try { return flowFromRow(row); }
      catch {
        const { settings_json, ...header } = row as unknown as FlowRow;
        return header;
      }
    });
  }

  migrateConceptBoards() {
    this.db.exec(`
      UPDATE flow_settings SET json = json_set(json, '$.brainstorm', json('true'))
      WHERE CASE WHEN json_valid(json) THEN
        json_type(json) = 'object' AND json_extract(json, '$.mode') = 'concept'
        AND json_type(json, '$.brainstorm') IS NOT 'true'
      ELSE 0 END
    `);
  }

  evidenceBoards() {
    return this.db.prepare('SELECT id, rev FROM flows ORDER BY updated_at DESC, rowid DESC').all()
      .map(row => ({ id: String(row.id), rev: Number(row.rev) }));
  }

  referenceTitle(flowId: string, nodeId: string) {
    const row = this.db.prepare(`
      SELECT flows.rev, CASE WHEN json_valid(nodes.json) THEN json_extract(nodes.json, '$.title') END AS title
      FROM flows LEFT JOIN nodes ON nodes.flow_id = flows.id AND nodes.id = ?
      WHERE flows.id = ?
    `).get(nodeId, flowId);
    return row && { rev: Number(row.rev), title: typeof row.title === 'string' ? row.title : undefined };
  }

  // Collaboration metadata and list requests should not hydrate the whole canvas.
  /** Nodes whose stored form contains the word, by board. A quick first pass: the caller reads what the node really says. */
  nodesWith(word:string){
    const found=new Map<string,FlowNode[]>();
    for(const row of this.db.prepare(`SELECT flow_id, id, json FROM nodes WHERE json LIKE ?1 ESCAPE '\\' AND CASE WHEN json_valid(json) THEN
      (coalesce(json_extract(json,'$.title'),'')||' '||coalesce(json_extract(json,'$.displayTitle'),'')||' '||coalesce(json_extract(json,'$.answer'),'')||' '||coalesce(json_extract(json,'$.body'),'')) LIKE ?2 ESCAPE '\\' END`).all(within(word),like(word))){
      const node=boardRow<FlowNode>(row,'node'),list=found.get(String(row.flow_id));
      if(list)list.push(node);else found.set(String(row.flow_id),[node]);
    }
    return found;
  }
  /** Boards whose conversation contains the word. Generated steps are named there. */
  talksWith(word:string){
    return new Set(this.db.prepare("SELECT key FROM settings WHERE key >= 'brain:' AND key < 'brain;' AND json LIKE ? ESCAPE '\\'").all(within(word))
      .map(row=>String(row.key).slice('brain:'.length)));
  }
  /** Read only the link relation when opening or updating the index. */
  quotedLinks(id?: string) {
    const query = this.db.prepare(`SELECT id, flow_id AS host, CASE WHEN json_valid(json) THEN
      CASE WHEN json_extract(json,'$.kind')='group' THEN json_extract(json,'$.link.flow') END END AS target
      FROM nodes WHERE ${id === undefined ? '' : 'flow_id=? AND '} json LIKE '%"link"%'`);
    return (id === undefined ? query.all() : query.all(id)).flatMap(row =>
      typeof row.target === 'string' && row.target ? [{ host: String(row.host), node: String(row.id), target: row.target }] : []);
  }

  findFlowHeader(id: string) {
    const row = this.db.prepare('SELECT title,rev FROM flows WHERE id=?').get(id);
    return row && { title: String(row.title), rev: Number(row.rev) };
  }

  flowHeader(id:string) {
    const header = this.findFlowHeader(id);
    if (!header) throw new ApiError(404,'플로우를 찾을 수 없습니다.');
    return header;
  }

  doc(id: string): FlowDoc | undefined {
    const row = this.db.prepare(`
      SELECT flows.*, flow_settings.json AS settings_json
      FROM flows LEFT JOIN flow_settings ON flows.id = flow_settings.flow_id
      WHERE flows.id = ?
    `).get(id);
    if (!row) return undefined;
    try {
      const flow = flowFromRow(row);
      const nodes = this.db.prepare('SELECT id, json FROM nodes WHERE flow_id = ? ORDER BY rowid').all(id).map(row => boardRow<FlowNode>(row, 'node'));
      const edges = this.db.prepare('SELECT id, json FROM edges WHERE flow_id = ? ORDER BY rowid').all(id).map(row => boardRow<FlowEdge>(row, 'edge'));
      return { flow, nodes, edges };
    } catch (error) {
      if (error instanceof SyntaxError) throw new BoardDataError();
      throw error;
    }
  }

  /** The only way a board is stored, so whatever folds something away leaves its boundary here, together with the edit. */
  saveDoc(doc: FlowDoc) {
    const { flow, nodes, edges } = doc, known = !!this.db.prepare('SELECT 1 FROM flows WHERE id = ?').get(flow.id), was = known ? this.fold(flow.id) : undefined, before = known ? this.legible(flow.id) : undefined;
    this.db.prepare(`
      INSERT INTO flows VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET title = excluded.title, layout = excluded.layout,
        rev = excluded.rev, updated_at = excluded.updated_at
    `).run(flow.id, flow.title, flow.layout, flow.rev, flow.created_at, flow.updated_at);
    const { id, title, layout, rev, created_at, updated_at, ...settings } = flow;
    this.db.prepare(`
      INSERT INTO flow_settings VALUES (?, ?)
      ON CONFLICT(flow_id) DO UPDATE SET json = excluded.json
    `).run(flow.id, JSON.stringify(settings));
    this.db.prepare('DELETE FROM nodes WHERE flow_id = ?').run(flow.id);
    this.db.prepare('DELETE FROM edges WHERE flow_id = ?').run(flow.id);
    const node = this.db.prepare('INSERT INTO nodes VALUES (?, ?, ?)');
    const edge = this.db.prepare('INSERT INTO edges VALUES (?, ?, ?)');
    for (const item of nodes) node.run(flow.id, item.id, JSON.stringify(item));
    for (const item of edges) edge.run(flow.id, item.id, JSON.stringify(item));
    if (known) this.talks.edited(doc);
    const crossed = known && (!before || foldsAway(before, doc)), mixed = crossed || hiddenIn(doc).size > 0;
    this.setFold(flow.id, { n: (was?.n ?? 0) + Number(crossed), rev: was && !crossed ? was.rev : flow.rev, aside: mixed || !!was?.aside, thoughts: mixed || !!was?.thoughts }, flow.rev);
  }

  private legible(id: string): FlowDoc | undefined {
    try { return this.doc(id); } catch (error) { if (error instanceof BoardDataError) return undefined; throw error; }
  }
  private setFold(id: string, { n, rev, aside, thoughts }: Fold, seen: number) {
    this.db.prepare(`INSERT INTO fold_boundaries VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(flow_id) DO UPDATE SET
      n = excluded.n, rev = excluded.rev, seen = excluded.seen, aside = excluded.aside, thoughts = excluded.thoughts`).run(id, n, rev, seen, Number(aside), Number(thoughts));
  }
  private thoughtsOn(id: string) { return !!this.setting(`brain:${id}`)?.turns.length; }
  /** The boundary of now. A board that was last saved without this record gets one here: nothing said until then is trusted. */
  fold(id: string): Fold {
    const row = this.db.prepare('SELECT flows.rev AS now, n, fold_boundaries.rev AS rev, seen, aside, thoughts FROM flows LEFT JOIN fold_boundaries ON flow_id = id WHERE id = ?').get(id);
    if (!row) throw new ApiError(404, '플로우를 찾을 수 없습니다.');
    if (row.seen === row.now) return { n: Number(row.n), rev: Number(row.rev), aside: !!row.aside, thoughts: !!row.thoughts };
    const doc = this.legible(id), hidden = !doc || hiddenIn(doc).size > 0, last = this.db.prepare("SELECT count(*) AS said, max(json_extract(json, '$.fold')) AS n FROM assistant_messages WHERE flow_id = ?").get(id)!;
    const fold = { n: Math.max(Number(row.n ?? -1), Number(last.n ?? -1)) + 1, rev: Number(row.now), aside: hidden || !!row.aside || Number(last.said) > 0, thoughts: hidden || !!row.thoughts || this.thoughtsOn(id) };
    this.setFold(id, fold, fold.rev);
    return fold;
  }
  /** Done once when the server starts, before anything new is said about a board from before this record. */
  markFolds() {
    this.transaction(() => { for (const { id } of this.db.prepare('SELECT id FROM flows LEFT JOIN fold_boundaries ON flow_id = id WHERE seen IS NOT flows.rev').all()) this.fold(String(id)); });
  }

  deleteFlow(id: string) {
    this.db.prepare('DELETE FROM flows WHERE id = ?').run(id);
    this.db.prepare('DELETE FROM settings WHERE key = ?').run('lab:' + id);
    this.db.prepare('DELETE FROM settings WHERE key = ?').run('brain:' + id);
    this.db.prepare('DELETE FROM settings WHERE key = ?').run('local-chat:' + id);
    this.db.prepare('DELETE FROM settings WHERE key = ?').run('wiped:' + id);
  }

  addOps(id: string, entry: LogEntry, baseRev?: number) {
    this.db.prepare('INSERT INTO oplog VALUES (?, ?, ?, ?, ?, ?)').run(
      id, entry.rev, entry.actor, JSON.stringify(entry.ops), entry.ts, baseRev ?? null,
    );
    if (entry.effects?.length) {
      this.db.prepare('INSERT INTO oplog_effects VALUES (?, ?, ?)').run(id, entry.rev, JSON.stringify(entry.effects));
    }
    if (entry.from && entry.from !== 'screen') this.db.prepare('INSERT INTO oplog_sources VALUES (?, ?, ?, ?)').run(id, entry.rev, entry.from, entry.talk ?? null);
  }

  /** Which edits after a revision were made by something else than the person at a screen. The log itself, that others can read, only has a name. */
  sources(id: string, since: number): Map<number, Source> {
    return new Map(this.db.prepare('SELECT rev, source, talk FROM oplog_sources WHERE flow_id = ? AND rev > ?').all(id, since)
      .map(({ rev, source, talk }) => [Number(rev), { from: source as Source['from'], ...(talk != null && { talk: String(talk) }) }]));
  }

  oplog(id: string, since: number, includeEffects = false, until = Number.MAX_SAFE_INTEGER): LogEntry[] {
    const query = includeEffects
      ? 'SELECT rev, actor, ops_json, ts, effects_json FROM oplog LEFT JOIN oplog_effects USING (flow_id, rev)'
      : 'SELECT rev, actor, ops_json, ts FROM oplog';
    const rows = this.db.prepare(query + ' WHERE flow_id = ? AND rev > ? AND rev <= ? ORDER BY rev').all(id, since, until);
    return rows.map(({ rev, actor, ops_json, ts, effects_json }) => ({
      rev: Number(rev), actor: String(actor), ops: JSON.parse(String(ops_json)), ts: String(ts),
      ...(effects_json != null && { effects: JSON.parse(String(effects_json)) }),
    }));
  }

  threads(id: string): Thread[] {
    return this.db.prepare('SELECT json FROM threads WHERE flow_id = ? ORDER BY rowid').all(id).map(threadFromJson);
  }

  thread(id: string): Thread | undefined {
    const row = this.db.prepare('SELECT json FROM threads WHERE id = ?').get(id);
    return row && threadFromJson(row);
  }

  saveThread(thread: Thread) {
    this.db.prepare('INSERT INTO threads VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET json = excluded.json').run(
      thread.id, thread.flow_id, JSON.stringify(thread),
    );
  }

  setting<K extends keyof AppSettings>(key: K): AppSettings[K] | undefined {
    const row = this.db.prepare('SELECT json FROM settings WHERE key = ?').get(key);
    return row && fromJson<AppSettings[K]>(row);
  }

  setSetting<K extends keyof AppSettings>(key: K, value: AppSettings[K]) {
    this.db.prepare('INSERT INTO settings VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET json = excluded.json')
      .run(key, JSON.stringify(value));
  }

  assistantMessages(flowId: string, limit = -1): StoredAssistantMessage[] {
    return this.db.prepare('SELECT json FROM assistant_messages WHERE flow_id = ? ORDER BY rowid DESC LIMIT ?')
      .all(flowId, limit).reverse().map(fromJson<StoredAssistantMessage>);
  }
  /** The latest that was said since the boundary, to Submarine or to the assistant beside the board. */
  saidSince(flowId: string, { n }: Fold, submarine: boolean, limit: number): StoredAssistantMessage[] {
    return this.db.prepare(`
      SELECT json FROM assistant_messages WHERE flow_id = ? AND json_extract(json, '$.fold') = ? AND json_extract(json, '$.submarine') IS ${submarine ? 'NOT NULL' : 'NULL'}
      ORDER BY rowid DESC LIMIT ?
    `).all(flowId, n, limit).reverse().map(fromJson<StoredAssistantMessage>);
  }
  /** Whether there is anything that Submarine is not told of. */
  saidBefore(flowId: string, { n, aside, thoughts }: Fold): boolean {
    return thoughts && this.thoughtsOn(flowId) || !!this.db.prepare("SELECT 1 FROM assistant_messages WHERE flow_id = ? AND (json_extract(json, '$.fold') IS NOT ? OR ? AND json_extract(json, '$.submarine') IS NULL) LIMIT 1").get(flowId, n, Number(aside));
  }

  assistantMessage(flowId: string, id: string): StoredAssistantMessage | undefined {
    const row = this.db.prepare('SELECT json FROM assistant_messages WHERE flow_id = ? AND id = ?').get(flowId, id);
    return row && fromJson<StoredAssistantMessage>(row);
  }

  /** The answer of Submarine that showed a proposal, and those whose proposal is still up. */
  talkMessage(flowId: string, proposal: string): StoredAssistantMessage | undefined {
    const row = this.db.prepare("SELECT json FROM assistant_messages WHERE flow_id = ? AND json_extract(json, '$.submarine.edit.proposal_id') = ?").get(flowId, proposal);
    return row && fromJson<StoredAssistantMessage>(row);
  }
  openTalkMessages(): StoredAssistantMessage[] {
    return this.db.prepare("SELECT json FROM assistant_messages WHERE json_extract(json, '$.submarine.edit.state') = 'open'").all().map(fromJson<StoredAssistantMessage>);
  }

  pendingAssistantMessages(flowId?: string): StoredAssistantMessage[] {
    const rows = this.db.prepare(`
      SELECT json FROM assistant_messages
      WHERE json_extract(json, '$.status') = 'pending'${flowId === undefined ? '' : ' AND flow_id = ?'}
      ORDER BY created_at, rowid
    `).all(...(flowId === undefined ? [] : [flowId]));
    return rows.map(fromJson<StoredAssistantMessage>);
  }

  saveAssistantMessage(message: StoredAssistantMessage) {
    this.db.prepare(`
      INSERT INTO assistant_messages VALUES (?, ?, ?, ?)
      ON CONFLICT(flow_id, id) DO UPDATE SET json = excluded.json
    `).run(message.flow_id, message.id, JSON.stringify(message), message.created_at);
  }

  clearAssistantMessages(flowId: string) {
    this.db.prepare('DELETE FROM assistant_messages WHERE flow_id = ?').run(flowId);
    // The assistant remembers nothing now, and nothing is folded away that it could learn anew.
    const fold = this.fold(flowId), doc = this.legible(flowId);
    if (doc) this.setSetting(`wiped:${flowId}`, doc.flow.rev);
    if (doc && !hiddenIn(doc).size) this.setFold(flowId, { ...fold, aside: false, thoughts: fold.thoughts && this.thoughtsOn(flowId) }, doc.flow.rev);
  }

  runs(flowId: string): Run[] {
    return this.db.prepare('SELECT runs.*, run_locales.locale, run_locales.automated FROM runs LEFT JOIN run_locales ON runs.id = run_locales.run_id WHERE flow_id = ? ORDER BY created_at DESC, runs.rowid DESC').all(flowId)
      .map((row) => runFromRow(row as unknown as RunRow));
  }

  /** How many runs have a step that would be cut off now. Those of another Mac go on without this server. */
  runningRuns(): number {
    return Number(this.db.prepare("SELECT count(DISTINCT run_id) AS n FROM steps WHERE json_extract(json, '$.status') = 'running' AND run_id NOT IN (SELECT run_id FROM runs_away)").get()!.n);
  }

  /** How many runs have ended well, over all boards. */
  completedRuns(): number { return Number(this.db.prepare("SELECT count(*) AS n FROM runs WHERE status = 'completed'").get()!.n); }

  /** Everything as it is at this moment, in a file of its own. */
  copyTo(path: string) { this.db.prepare('VACUUM INTO ?').run(path); }

  /** The boards of now for a newer version to open once. Its runs and automations are left out, or that version would go on with them, and tell the person's devices. */
  copyForTrial(path: string) {
    this.db.prepare('VACUUM INTO ?').run(path);
    const copy = new DatabaseSync(path);
    try { copy.exec("PRAGMA foreign_keys = ON; DELETE FROM automations; DROP TABLE IF EXISTS push_waiting; DROP TABLE IF EXISTS push_devices; DELETE FROM effects; DELETE FROM runs; DELETE FROM steps; DELETE FROM settings WHERE key = 'projects'"); }
    finally { copy.close(); }
  }

  /** Runs that this computer has to go on with. */
  recoverableRunIds(): string[] {
    return this.db.prepare(`
      SELECT id FROM (SELECT id FROM runs WHERE status IN ('running', 'waiting')
      UNION SELECT run_id AS id FROM steps WHERE json_extract(json, '$.status') = 'running')
      WHERE id NOT IN (SELECT run_id FROM runs_away)
    `).all()
      .map((row) => String(row.id));
  }

  run(id: string): StoredRunDetail | undefined {
    const row = this.db.prepare('SELECT runs.*, run_locales.locale, run_locales.automated FROM runs LEFT JOIN run_locales ON runs.id = run_locales.run_id WHERE id = ?').get(id) as unknown as RunRow | undefined;
    if (!row) return undefined;
    return {
      run: runFromRow(row),
      snapshot: JSON.parse(row.snapshot_json),
      steps: this.db.prepare('SELECT json FROM steps WHERE run_id = ? ORDER BY rowid').all(id).map(fromJson<StoredStep>),
      approvals: this.db.prepare('SELECT json FROM approvals WHERE run_id = ? ORDER BY rowid').all(id).map(fromJson<Approval>),
      events: this.db.prepare('SELECT json FROM run_events WHERE run_id = ? ORDER BY seq').all(id).map(fromJson<RunEvent>),
    };
  }

  /** Restore automation metadata from a confirmed legacy order without replacing its original locale. */
  markAutomatedRun(id: string, locale: NonNullable<Run['locale']>) {
    this.db.prepare(`
      INSERT INTO run_locales (run_id, locale, automated) VALUES (?, ?, 1)
      ON CONFLICT(run_id) DO UPDATE SET automated = 1 WHERE automated = 0
    `).run(id, locale);
  }

  pendingJoins(id: string): PendingJoin[] {
    const rows = this.db.prepare('SELECT node_id, visit, from_json FROM pending_joins WHERE run_id = ? ORDER BY rowid')
      .all(id) as unknown as (Omit<PendingJoin, 'from'> & { from_json: string | null })[];
    return rows.map(({ from_json, ...join }) => from_json === null ? join : { ...join, from: JSON.parse(from_json) });
  }

  saveRun({ run, snapshot, steps, approvals, events }: StoredRunDetail, pending: PendingJoin[], eventOffset: number) {
    this.db.prepare(`
      INSERT INTO runs VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at
    `).run(run.id, run.flow_id, run.flow_rev, run.status, JSON.stringify(run.inputs), JSON.stringify(snapshot),
      run.created_by, run.created_at, run.updated_at);
    // Preserve the original runs schema and never replace a language on resume.
    if (run.locale) this.db.prepare('INSERT OR IGNORE INTO run_locales (run_id, locale, automated) VALUES (?, ?, ?)').run(run.id, run.locale, run.automated ? 1 : 0);
    const writeStep = this.db.prepare(`
      INSERT INTO steps VALUES (?, ?, ?, ?)
      ON CONFLICT(run_id, node_id, visit) DO UPDATE SET json = excluded.json
    `);
    const writeApproval = this.db.prepare(`
      INSERT INTO approvals VALUES (?, ?, ?, ?)
      ON CONFLICT(run_id, node_id, visit) DO UPDATE SET json = excluded.json
    `);
    const writeEvent = this.db.prepare('INSERT INTO run_events VALUES (?, ?, ?)');
    for (const step of steps) writeStep.run(run.id, step.node_id, step.visit, JSON.stringify(step));
    for (const approval of approvals) writeApproval.run(run.id, approval.node_id, approval.visit, JSON.stringify(approval));
    for (const event of events.slice(eventOffset)) writeEvent.run(run.id, event.seq, JSON.stringify(event));
    this.db.prepare('DELETE FROM pending_joins WHERE run_id = ?').run(run.id);
    const writeJoin = this.db.prepare('INSERT INTO pending_joins (run_id, node_id, visit, from_json) VALUES (?, ?, ?, ?)');
    for (const { node_id, visit, from } of pending) {
      writeJoin.run(run.id, node_id, visit, from === undefined ? null : JSON.stringify(from));
    }
  }

  /** Whose steps begin by themselves in a run. Kept, so that it goes on when the server comes back. */
  autoOf(runId: string): AgentName[] | undefined {
    const row = this.db.prepare('SELECT agents_json FROM run_auto WHERE run_id = ?').get(runId);
    return row && JSON.parse(String(row.agents_json));
  }
  saveAuto(runId: string, agents: AgentName[] = []) {
    if (agents.length) this.db.prepare('INSERT INTO run_auto VALUES (?, ?) ON CONFLICT(run_id) DO UPDATE SET agents_json = excluded.agents_json').run(runId, JSON.stringify(agents));
    else this.db.prepare('DELETE FROM run_auto WHERE run_id = ?').run(runId);
  }

  submission(runId: string, nodeId: string, id: string): (Verdict & { lease_token: string }) | undefined {
    const row = this.db.prepare('SELECT json, lease_token FROM submissions WHERE run_id = ? AND node_id = ? AND id = ?')
      .get(runId, nodeId, id);
    return row && { ...fromJson<Verdict>(row), lease_token: String(row.lease_token) };
  }

  saveSubmission(runId: string, nodeId: string, id: string, token: string, verdict: Verdict) {
    this.db.prepare('INSERT INTO submissions VALUES (?, ?, ?, ?, ?)').run(runId, nodeId, id, token, JSON.stringify(verdict));
  }

  trustedCommands(flowId: string): TrustedCommand[] {
    return this.db.prepare('SELECT json FROM trusted WHERE flow_id = ? ORDER BY rowid').all(flowId)
      .map(fromJson<TrustedCommand>);
  }

  isTrusted(flowId: string, nodeId: string, hash: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM trusted WHERE flow_id = ? AND node_id = ? AND command_hash = ?')
      .get(flowId, nodeId, hash);
  }

  trust(command: TrustedCommand & CommandArgs) {
    this.db.prepare('INSERT INTO trusted VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING')
      .run(command.flow_id, command.node_id, command.command_hash, JSON.stringify(command));
  }

  revokeTrust(flowId: string, nodeId: string, hash: string) {
    this.db.prepare('DELETE FROM trusted WHERE flow_id = ? AND node_id = ? AND command_hash = ?').run(flowId, nodeId, hash);
  }

  reservedEffects(): Effect[] {
    return this.db.prepare("SELECT * FROM effects WHERE status = 'reserved' ORDER BY rowid").all() as unknown as Effect[];
  }

  isEffectReserved(key: string) {
    return !!this.db.prepare("SELECT 1 FROM effects WHERE key = ? AND status = 'reserved'").get(key);
  }

  releaseEffect(key: string, ts: string) {
    const { changes } = this.db.prepare(`
      UPDATE effects SET status = 'released', result_json = NULL, ts = ?
      WHERE key = ? AND status = 'reserved'
    `).run(ts, key);
    if (!changes) throw new ApiError(409, '예약된 외부 작업만 해제할 수 있습니다.');
  }

  saveEffect(effect: Effect & { status: Exclude<Effect['status'], 'released'> }) {
    const { key, run_id, node_id, visit, status, result_json, ts } = effect;
    const result = status === 'reserved' ? this.db.prepare(`
      INSERT INTO effects VALUES (?, ?, ?, ?, 'reserved', ?, ?)
      ON CONFLICT(key) DO UPDATE SET status = 'reserved', result_json = excluded.result_json, ts = excluded.ts
      WHERE effects.status = 'released'
    `).run(key, run_id, node_id, visit, result_json, ts) : this.db.prepare(`
      UPDATE effects SET status = ?, result_json = ?, ts = ?
      WHERE key = ? AND (status = 'reserved' OR (status = 'unknown' AND ? = 'done'))
    `).run(status, result_json, ts, key, status);
    if (!result.changes) throw new ApiError(409, '허용되지 않은 외부 작업 원장 전이입니다.');
  }
}
