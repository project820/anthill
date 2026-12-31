import { randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { SERVER } from '@aflow/core';
import { confirmationError } from './touch.ts';

export interface Device {
  id: string; kind: 'mac' | 'passkey'; name: string; machine?: string; host?: string;
  credential?: string; public: string; added_at: number; used_at?: number;
}

const OPEN_MS = 900_000;
function tables(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS confirm_devices (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, machine TEXT, host TEXT, credential TEXT UNIQUE,
    public TEXT NOT NULL, added_at INTEGER NOT NULL, used_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS confirm_state (key TEXT PRIMARY KEY, json TEXT NOT NULL);`);
}

export function restoredConfirm(db: DatabaseSync) {
  tables(db);
  db.prepare('DELETE FROM confirm_devices WHERE machine=?').run(SERVER);
  db.exec("INSERT OR REPLACE INTO confirm_state VALUES ('first','0')");
}

export class ConfirmStore {
  private readonly db: DatabaseSync;
  private readonly file: string;
  readonly server: string;
  constructor(dir: string, private readonly now: () => number) {
    this.file = join(dir, 'confirm-open.json');
    const db = this.db = new DatabaseSync(join(dir, 'aflow.db'));
    try {
      db.exec('BEGIN IMMEDIATE');
      tables(db);
      const put = db.prepare('INSERT OR IGNORE INTO confirm_state VALUES (?,?)');
      put.run('first', JSON.stringify(now() + OPEN_MS));
      put.run('server', JSON.stringify(randomUUID()));
      this.server = this.read('server');
      db.exec('COMMIT');
    } catch (error) { db.close(); throw error; }
  }
  close() { this.db.close(); }
  private read(key: string) { return JSON.parse(String(this.db.prepare('SELECT json FROM confirm_state WHERE key=?').get(key)!.json)); }
  first(added: number) {
    const end = Number(this.read('first'));
    if (end && added < end - OPEN_MS && this.now() < end) return end;
  }

  opened() {
    try {
      const fd = openSync(this.file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const stat = fstatSync(fd);
        if (!stat.isFile() || stat.size > 1024 || (stat.mode & 0o777) !== 0o600 || stat.uid !== process.getuid?.()) return;
        const { until } = JSON.parse(readFileSync(fd, 'utf8'));
        if (!Number.isSafeInteger(until)) return;
        const end = Math.min(until, Math.floor(stat.mtimeMs) + OPEN_MS);
        if (this.now() < end) return { end, ino: stat.ino, dev: stat.dev };
      } finally { closeSync(fd); }
    } catch { return; }
  }
  // Revoked names are still reserved, even though the member list omits them.
  invited(flow: string, name: string) {
    return !!this.db.prepare('SELECT 1 FROM room_members WHERE flow_id=? AND name=?').get(flow, name);
  }
  devices() { return this.db.prepare('SELECT * FROM confirm_devices ORDER BY rowid').all() as unknown as Device[]; }
  used(id: string) { this.db.prepare('UPDATE confirm_devices SET used_at=? WHERE id=?').run(this.now(), id); }
  remove(id: string) { this.db.prepare('DELETE FROM confirm_devices WHERE id=?').run(id); }
  add(row: Device, permit?: number) {
    const open = this.opened();
    if (open?.end !== permit) throw confirmationError('missing');
    if (open) {
      try {
        const stat = lstatSync(this.file);
        if (stat.ino !== open.ino || stat.dev !== open.dev) throw confirmationError('missing');
        unlinkSync(this.file);
      } catch { throw confirmationError('missing'); }
    }
    const db = this.db;
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec("UPDATE confirm_state SET json='0' WHERE key='first'");
      if (row.machine) db.prepare('DELETE FROM confirm_devices WHERE machine=?').run(row.machine);
      db.prepare('INSERT INTO confirm_devices VALUES (?,?,?,?,?,?,?,?,NULL)').run(row.id, row.kind, row.name, row.machine ?? null,
        row.host ?? null, row.credential ?? null, row.public, row.added_at);
      db.exec('COMMIT');
    } catch { db.exec('ROLLBACK'); throw confirmationError('failed'); }
  }
}
