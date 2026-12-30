import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function lockDataDirectory(dataDir: string): DatabaseSync {
  // Use a separate database so the lifetime lock does not block app transactions.
  // SQLite releases the OS lock even if the process is killed.
  const lock = new DatabaseSync(join(dataDir, 'aflow.lock.db'));
  try {
    lock.exec('PRAGMA busy_timeout = 0; BEGIN EXCLUSIVE');
    return lock;
  } catch (error) {
    lock.close();
    if (error instanceof Error && 'errcode' in error && (error.errcode === 5 || error.errcode === 6)) {
      throw new Error(`데이터 디렉터리를 다른 서버가 사용 중입니다. (${dataDir})`);
    }
    throw error;
  }
}
