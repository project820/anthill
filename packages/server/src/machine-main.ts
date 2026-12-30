import { chmodSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { cliLocale, machineLogText } from '../../../bin/aflow-cli-i18n.ts';
import { tr } from '@aflow/core';
import { errorMessage } from './errors.ts';
import { withToolFolders } from './homes.ts';
import { Machine } from './machine.ts';

// The installed service log is also how join reads the result of its connection attempt.
const locale = process.env.AFLOW_MACHINE_LOG === 'source' ? 'ko' : cliLocale(process.env.AFLOW_LOCALE);

/** What bin/aflow-machine wrote down: which server, with which key, and where the runs are kept. */
function settings(path: string): { server: string; key: string; data: string } {
  let said: Record<string, unknown>;
  try {
    // Whoever has the key can stand in for this Mac.
    if (statSync(path).mode & 0o077) chmodSync(path, 0o600);
    said = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  } catch { throw new Error(tr(locale, '연결 설정을 읽지 못했습니다. bin/aflow-machine join <서버 주소>를 다시 실행해 주세요. ({0})', path)); }
  const { server, key, data } = said;
  if (typeof server !== 'string' || !/^https?:\/\/[^/]+$/.test(server) || typeof key !== 'string' || !/^mac_[\w-]{20,100}$/.test(key.trim()) || typeof data !== 'string' || !isAbsolute(data))
    throw new Error(tr(locale, '연결 설정이 올바르지 않습니다. bin/aflow-machine join <서버 주소>를 다시 실행해 주세요. ({0})', path));
  return { server, key: key.trim(), data };
}

const log = (line: string) => console.log(new Date().toISOString() + ' ' + machineLogText(locale, line));
process.env.PATH = withToolFolders(process.env.PATH);
try {
  const { server, key, data } = settings(process.env.AFLOW_MACHINE_FILE || join(homedir(), '.config', 'agentic-flow', 'machine.json'));
  const machine = new Machine({ server, key, dataDir: data, log });
  log('보드를 실행할 준비를 마쳤습니다. ' + server + '에 연결합니다.');
  machine.start();
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => {
    // launchd waits twenty seconds.
    setTimeout(() => process.exit(1), 15_000).unref();
    machine.close().then(() => process.exit(0), (error) => { log(errorMessage(error)); process.exit(1); });
  });
} catch (error) {
  log(errorMessage(error));
  process.exitCode = 1;
}
