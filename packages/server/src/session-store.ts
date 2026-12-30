import type { DatabaseSync } from 'node:sqlite';

/** way: how they came. The person at this Mac is its owner, whatever account that is. */
export interface SessionRow { id: string; name: string; email: string | null; picture: string | null; way: 'here' | 'tailnet' | 'google'; used_at: number }
/** The account that owns this Anthill, as it was last known. */
export interface KeptOwner { email: string; by: 'tailscale' | 'google' }

/** Who is signed in. id is the digest of a token, which itself is kept nowhere here. */
export class SessionStore {
  constructor(private readonly db: DatabaseSync) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT, picture TEXT, way TEXT NOT NULL, used_at INTEGER NOT NULL
      );
    `);
  }

  get(id: string): SessionRow | undefined { return this.db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as unknown as SessionRow | undefined; }
  add({ id, name, email, picture, way, used_at }: SessionRow) { this.db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?, ?, ?)').run(id, name, email, picture, way, used_at); }
  used(id: string, at: number) { this.db.prepare('UPDATE sessions SET used_at = ? WHERE id = ?').run(at, id); }
  remove(id: string) { this.db.prepare('DELETE FROM sessions WHERE id = ?').run(id); }
  sweep(before: number) { this.db.prepare('DELETE FROM sessions WHERE used_at <= ?').run(before); }

  owner(): KeptOwner | undefined { const row = this.db.prepare("SELECT json FROM settings WHERE key = 'owner'").get(); return row && JSON.parse(String(row.json)); }
  setOwner(owner: KeptOwner) { this.db.prepare("INSERT INTO settings VALUES ('owner', ?) ON CONFLICT(key) DO UPDATE SET json = excluded.json").run(JSON.stringify(owner)); }
}
