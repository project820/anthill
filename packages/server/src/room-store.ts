import type { DatabaseSync } from 'node:sqlite';
import type { ChatMessage, RoomMember, ThreadMessage } from '@aflow/core';

export class RoomStore {
  constructor(private db:DatabaseSync) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS rooms (
        flow_id TEXT PRIMARY KEY REFERENCES flows(id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS room_pauses (
        flow_id TEXT PRIMARY KEY REFERENCES rooms(flow_id) ON DELETE CASCADE, paused INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS room_members (
        id TEXT PRIMARY KEY, flow_id TEXT NOT NULL REFERENCES rooms(flow_id) ON DELETE CASCADE,
        name TEXT NOT NULL COLLATE NOCASE, digest TEXT UNIQUE, UNIQUE(flow_id,name)
      );
      CREATE TABLE IF NOT EXISTS room_history_start (
        member_id TEXT PRIMARY KEY REFERENCES room_members(id) ON DELETE CASCADE, rev INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS room_chat (
        seq INTEGER PRIMARY KEY, flow_id TEXT NOT NULL REFERENCES rooms(flow_id) ON DELETE CASCADE,
        id TEXT NOT NULL UNIQUE, json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS room_page ON room_chat(flow_id,seq);
    `);
  }

  locked() {
    return !!this.db.prepare("SELECT 1 FROM settings WHERE key='require_credentials'").get();
  }

  enabled(id:string) {
    return !!this.db.prepare(`SELECT 1 FROM rooms LEFT JOIN room_pauses USING(flow_id)
      WHERE flow_id=? AND COALESCE(paused,0)=0`).get(id);
  }

  paused(id:string) {
    return !!this.db.prepare('SELECT 1 FROM room_pauses WHERE flow_id=? AND paused=1').get(id);
  }

  pause(id:string) {
    this.db.prepare('UPDATE room_members SET digest=NULL WHERE flow_id=?').run(id);
    this.db.prepare('INSERT INTO room_pauses VALUES (?,1) ON CONFLICT(flow_id) DO UPDATE SET paused=1').run(id);
  }

  enable(id:string) {
    // This latch must survive removal of the last shared board. Only unlock() opens it.
    this.db.prepare("INSERT OR IGNORE INTO settings VALUES ('require_credentials','true')").run();
    this.db.prepare('INSERT OR IGNORE INTO rooms VALUES (?)').run(id);
    this.db.prepare('UPDATE room_pauses SET paused=0 WHERE flow_id=?').run(id);
  }

  /** Undone only by the owner, once no board is shared. Keys given out before stay dead. */
  unlock() {
    if(this.db.prepare('SELECT 1 FROM rooms LEFT JOIN room_pauses USING(flow_id) WHERE COALESCE(paused,0)=0').get())return false;
    this.db.prepare('UPDATE room_members SET digest=NULL').run();
    this.db.prepare("DELETE FROM settings WHERE key='require_credentials'").run();
    return true;
  }

  member(digest:string) {
    return this.db.prepare('SELECT id, name, flow_id FROM room_members WHERE digest=?').get(digest) as
      (RoomMember & {flow_id:string}) | undefined;
  }

  list(id:string) {
    return this.db.prepare('SELECT id,name FROM room_members WHERE flow_id=? AND digest IS NOT NULL ORDER BY rowid').all(id) as unknown as RoomMember[];
  }

  issue(flow:string, member:RoomMember, digest:string) {
    const issued=this.db.prepare('INSERT OR IGNORE INTO room_members VALUES (?,?,?,?)').run(member.id,flow,member.name,digest).changes;
    if(issued)this.db.prepare('INSERT INTO room_history_start SELECT ?,rev FROM flows WHERE id=?').run(member.id,flow);
    return issued;
  }

  historyStart(member:string) {
    // Older test credentials have no grant timestamp. Show the current
    // snapshot but never replay records from before authorization.
    const row=this.db.prepare('SELECT rev FROM room_history_start WHERE member_id=?').get(member);
    return row?Number(row.rev):Number.MAX_SAFE_INTEGER;
  }

  revoke(flow:string, member:string) {
    return this.db.prepare('UPDATE room_members SET digest=NULL WHERE flow_id=? AND id=? AND digest IS NOT NULL').run(flow,member).changes;
  }

  messages(flow:string, before=Number.MAX_SAFE_INTEGER, limit=51):ChatMessage[] {
    return this.db.prepare('SELECT seq,json FROM room_chat WHERE flow_id=? AND seq<? ORDER BY seq DESC LIMIT ?')
      .all(flow,before,limit).reverse().map(row=>({...JSON.parse(String(row.json)),seq:Number(row.seq)}));
  }

  message(flow:string,id:string):ChatMessage|undefined {
    const row=this.db.prepare('SELECT seq,json FROM room_chat WHERE flow_id=? AND id=?').get(flow,id);
    if(row)return {...JSON.parse(String(row.json)),seq:Number(row.seq)};
  }

  append(flow:string,message:ThreadMessage):ChatMessage {
    const row=this.db.prepare('INSERT INTO room_chat(flow_id,id,json) VALUES (?,?,?)').run(flow,message.id,JSON.stringify(message));
    return {...message,seq:Number(row.lastInsertRowid)};
  }

  update(flow:string,message:ChatMessage) {
    this.db.prepare('UPDATE room_chat SET json=? WHERE flow_id=? AND id=?').run(JSON.stringify(message),flow,message.id);
  }

  recover() {
    // A process restart must never replay a model request.
    this.db.exec(`
      UPDATE room_chat SET json=json_set(json,'$.request.status','failed')
      WHERE json_extract(json,'$.request.status')='pending';
      -- A scalar subquery can strip SQLite's JSON subtype. Re-tag it so
      -- messages stays an array after restart, not a quoted JSON string.
      UPDATE threads SET json=json_set(json,'$.messages',json((
        SELECT json_group_array(json(CASE WHEN json_extract(value,'$.request.status')='pending'
          THEN json_set(value,'$.request.status','failed') ELSE value END))
        FROM json_each(threads.json,'$.messages')
      ))) WHERE EXISTS (SELECT 1 FROM json_each(threads.json,'$.messages') WHERE json_extract(value,'$.request.status')='pending');
    `);
  }
}
