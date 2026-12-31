import type { DatabaseSync } from 'node:sqlite';
import type { FlowDoc, TalkView } from '@aflow/core';
import { ApiError } from './errors.ts';
import { programOf } from './talk.ts';
import type { Store } from './store.ts';

const day = 86400000;
const iso = (value:number) => new Date(value).toISOString();

export class TalkStore {
  constructor(private db: DatabaseSync, private store: Store, private now: () => number) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS talks (
        id TEXT PRIMARY KEY, program TEXT NOT NULL, created_at INTEGER NOT NULL, opened_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sketches (
        flow_id TEXT PRIMARY KEY REFERENCES flows(id) ON DELETE CASCADE,
        talk_id TEXT NOT NULL REFERENCES talks(id), at INTEGER NOT NULL, summary TEXT NOT NULL DEFAULT '', kept_at INTEGER
      );
    `);
  }

  views(hidden: ReadonlySet<string>): TalkView[] {
    const books = new Map<string, TalkView>(), cutoff = this.now() - 30 * day;
    const pages = this.db.prepare(`
      SELECT t.id, t.opened_at, s.flow_id, f.title, s.at, s.summary
      FROM sketches s JOIN talks t ON s.talk_id=t.id JOIN flows f ON f.id=s.flow_id
      WHERE s.kept_at IS NULL ORDER BY t.opened_at DESC, t.rowid DESC, s.at, s.rowid
    `).all();
    for (const row of pages) {
      const id = String(row.id), flow_id = String(row.flow_id), title = String(row.title), opened = Number(row.opened_at);
      if (hidden.has(flow_id)) continue;
      let book = books.get(id);
      if (!book) {
        book = { id, program:programOf(id), title, opened_at:iso(opened), folded:opened < cutoff, pages:[] };
        books.set(id,book);
      }
      book.pages.push({ flow_id, title, at:iso(Number(row.at)), summary:String(row.summary) });
    }
    return [...books.values()];
  }

  add(id:string, talk:string, summary:string) {
    const now = this.now();
    this.db.prepare(`INSERT INTO talks VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET opened_at=excluded.opened_at
      WHERE opened_at<=?`).run(talk,programOf(talk),now,now,now-day);
    this.db.prepare('INSERT INTO sketches(flow_id,talk_id,at,summary) VALUES (?,?,?,?)').run(id,talk,now,summary);
  }

  opened(id:string) {
    const now = this.now();
    this.db.prepare(`UPDATE talks SET opened_at=? WHERE opened_at<=? AND id=(
      SELECT talk_id FROM sketches WHERE flow_id=? AND kept_at IS NULL)`).run(now,now-day,id);
  }

  temporary(id:string) {
    return !!this.db.prepare('SELECT 1 FROM sketches WHERE flow_id=? AND kept_at IS NULL').get(id);
  }

  keptOnly(id:string) {
    if (this.temporary(id)) throw new ApiError(409, '임시 그림입니다. 먼저 ‘보관’을 눌러 주세요.');
  }

  edited(doc: FlowDoc) {
    if (this.temporary(doc.flow.id)) this.opened(doc.flow.id);
    else for (const node of doc.nodes) if (node.link) this.keep(node.link.flow);
  }

  // Called inside the edit or shelf transaction. A retained board must never lose a quoted page.
  keep(id:string) {
    const keep = this.db.prepare('UPDATE sketches SET kept_at=? WHERE flow_id=? AND kept_at IS NULL');
    const pending = new Set([id]), now = this.now();
    for (const flow of pending) if (keep.run(now,flow).changes) {
      for (const {target} of this.store.quotedLinks(flow)) pending.add(target);
    }
  }

  /** A version without sketches lets every page be used. One that was put to use there is a board from then on. */
  keepUsed() {
    this.store.transaction(() => {
      const shelf = this.store.setting('shelf');
      const used = this.db.prepare(`SELECT flow_id FROM sketches s WHERE kept_at IS NULL AND (flow_id IN (SELECT flow_id FROM rooms)
        OR EXISTS (SELECT 1 FROM automations a WHERE a.flow_id=s.flow_id OR json_extract(a.json,'$.trigger.flow_id')=s.flow_id))`).all().map(row => String(row.flow_id));
      for (const id of [...used, ...Object.keys(shelf?.boards ?? {}), ...shelf?.pinned ?? [], ...(this.store.setting('projects') ?? []).map(link => link.flow_id)]) this.keep(id);
      for (const {host, target} of this.store.quotedLinks()) if (!this.temporary(host)) this.keep(target);
    });
  }

  pages(talk:string) {
    return this.db.prepare('SELECT flow_id FROM sketches WHERE talk_id=? AND kept_at IS NULL').all(talk).map(row => String(row.flow_id));
  }
}
