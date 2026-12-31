import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const name = 'aflow.lock.db';
class InUse extends Error {}
/** Whether a server has it open. Looking takes the lock for a moment, which a server that starts waits for. */
export function isLocked(dataDir: string) {
  if (!existsSync(join(dataDir, name))) return false;
  try { lockDataDirectory(dataDir, 0).close(); return false; } catch (error) { return error instanceof InUse; }
}

export function lockDataDirectory(dataDir: string, waitMs = 300): DatabaseSync {
  // Use a separate database so the lifetime lock does not block app transactions.
  // SQLite releases the OS lock even if the process is killed.
  const lock = new DatabaseSync(join(dataDir, name));
  try {
    lock.exec('PRAGMA busy_timeout = ' + waitMs + '; BEGIN EXCLUSIVE');
    return lock;
  } catch (error) {
    lock.close();
    if (error instanceof Error && 'errcode' in error && (error.errcode === 5 || error.errcode === 6)) {
      throw new InUse(`데이터 디렉터리를 다른 서버가 사용 중입니다. (${dataDir})`);
    }
    throw error;
  }
}
