import '@aflow/core/register-messages';
import { randomUUID } from 'node:crypto';
import { lstat, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { displayLanguage, tr } from '@aflow/core';
import { cliLinkChange, hostNames, hosts, installedRoots, probe, setupHost, skillState, toolState, usual, type Host } from '../../server/src/hosts.ts';
import { isLocked } from '../../server/src/data-lock.ts';
import { runProcess } from '../../server/src/process.ts';

const [root, ...args] = process.argv.slice(2);
const locale = displayLanguage(process.env.AFLOW_LOCALE ?? 'en') ?? 'en';
const say = (source: string, ...values: (string | number)[]) => tr(locale, source, ...values);
const json = args.includes('--json'), words = args.filter(arg => arg !== '--json');
const command = words.shift();
const lines: string[] = [];
function reply(code: number, data?: unknown, message?: string, next?: string[]) {
  if (json) console.log(JSON.stringify({ ok: code === 0, data, ...(message && { error: { code, message } }), next }));
  else {
    if (lines.length) console.log(lines.join('\n'));
    if (message) console.error(message);
    if (next?.length) console.log(next.join('\n'));
  }
  process.exitCode = code;
}
const usage = () => reply(2, undefined, say('명령을 확인해 주세요.'), [
  'anthill setup [--host codex,claude,grok] [--dry-run] [--remove]', 'anthill doctor', 'anthill open [board-id]', 'anthill watch <board-id> --talk <program:id>', 'anthill confirm open', 'anthill version',
]);
const changed = {
  add: '추가', replace: '교체', remove: '제거', keep: '유지', other: '다른 설정 유지', missing: '설치 필요',
  unknown: '등록 상태를 확인하지 못했습니다.', off: '꺼짐', elsewhere: '다른 서버', failed: '변경 실패',
};
const checked = {
  ready: '연결됨', none: '없음', old: '이전 설치 경로', other: '다른 설정 유지', off: '꺼짐',
  unknown: '등록 상태를 확인하지 못했습니다.', elsewhere: '다른 서버', key: '초대 키 필요', stale: '이전 초대 키',
};
const loopback = (url?: URL) => !!url && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
function address(raw?: string) {
  try {
    const url = new URL(raw ?? '');
    if (['http:', 'https:'].includes(url.protocol) && url.href === url.origin + '/') return url;
  } catch { /* Configuration text can contain credentials. */ }
}

async function machineServer() {
  try {
    const data = JSON.parse(await readFile(join(homedir(), '.config/agentic-flow/machine.json'), 'utf8'));
    return typeof data.server === 'string' && data.server ? data.server : undefined;
  } catch { return undefined; }
}
async function checkServer(url?: URL) {
  try {
    if (!url) return;
    // The front door is the one answer that needs no login.
    const response = await fetch(new URL('/api/session', url), { redirect: 'error', signal: AbortSignal.timeout(3500) });
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) return;
    const { google, invited, server } = await response.json();
    if (typeof google === 'boolean' && typeof invited === 'boolean' && typeof server?.name === 'string') return { address: url.origin };
  } catch { /* A redirector or sandbox denial is not an Anthill response. */ }
}
const noServer = (data?: unknown) => reply(3, data, say('Anthill 서버에 연결하지 못했습니다.'), [
  say('앱이 꺼져 있다면 서버 Mac에서 Anthill을 켜 주세요.'),
  say('샌드박스가 연결을 막으면 Mac의 터미널에서 다시 실행해 주세요.'),
]);

/** The installed service and a repository have a folder each. In a repository, the one that a server has open counts. */
function dataFolder(root: string, serverRoot: string, url: URL) {
  const service = join(dirname(serverRoot), 'data'), own = join(root, 'data');
  return root === serverRoot || (isLocked(service) && (url.origin === usual || !isLocked(own))) ? service : own;
}

async function confirmOpen(root: string, url: URL | undefined, machine?: string) {
  const [serverRoot, machineRoot] = installedRoots();
  if (root === machineRoot || !loopback(url) || (machine && !loopback(address(machine)) && root !== serverRoot)) {
    return reply(4, undefined, say('승인 기기 등록은 Anthill 서버 Mac에서 열어 주세요.'));
  }
  const dir = resolve(process.env.AFLOW_DATA ?? dataFolder(root, serverRoot, url!));
  const owner = process.getuid?.();
  const folder = await lstat(dir).catch(() => undefined);
  if (!folder?.isDirectory() || folder.uid !== owner) return reply(4, undefined, say('이 Mac의 Anthill 데이터 폴더를 확인하지 못했습니다.'));
  if (!await checkServer(url)) return noServer();
  const file = join(dir, 'confirm-open.json'), draft = join(dir, '.confirm-open-' + randomUUID());
  const until = Date.now() + 900_000;
  try {
    const prior = await lstat(file).catch(error => { if (error.code !== 'ENOENT') throw error; });
    if (prior && (!prior.isFile() || prior.uid !== owner)) return reply(4, undefined, say('이 Mac의 Anthill 데이터 폴더를 확인하지 못했습니다.'));
    await writeFile(draft, JSON.stringify({ until }) + '\n', { mode: 0o600, flag: 'wx' });
    try { await rename(draft, file); }
    finally { await unlink(draft).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
  } catch { return reply(1, undefined, say('승인 기기 등록을 열지 못했습니다.')); }
  lines.push(say('15분 동안 승인 기기를 한 대 등록할 수 있습니다.'));
  return reply(0, { until }, undefined, [url!.origin]);
}

function selectedHosts(words: string[]) {
  let selected: readonly Host[] = hosts, dry = false, remove = false;
  const used = new Set<string>();
  while (words.length) {
    const flag = words.shift()!;
    if (used.has(flag)) return;
    used.add(flag);
    switch (flag) {
      case '--host': {
        const list = words.shift()?.split(',');
        if (!list?.length || !list.every((host): host is Host => hosts.some(value => value === host))) return;
        selected = [...new Set(list)];
        break;
      }
      case '--dry-run': dry = true; break;
      case '--remove': remove = true; break;
      default: return;
    }
  }
  return { selected, dry, remove };
}

async function main() {
  if (command === 'version' && !words.length) {
    const { version } = JSON.parse(await readFile(new URL('../../../package.json', import.meta.url), 'utf8'));
    lines.push(say('Anthill {0}', version));
    return reply(0, { version });
  }
  // Installers only add the command to PATH. They do not change the agent settings.
  if (command === '--install-link' && !words.length) {
    const cli = await cliLinkChange(root);
    lines.push(say('anthill 명령 · {0}', say(changed[cli])));
    return reply(0, { cli });
  }
  if (command === 'open' && (words.length > 1 || (words.length === 1 && !/^[A-Za-z0-9_][A-Za-z0-9_-]*$/.test(words[0])))) return usage();
  const machine = await machineServer(), url = address(process.env.AFLOW_URL ?? machine ?? usual);
  if (command === 'confirm' && words.length === 1 && words[0] === 'open') return confirmOpen(root, url, machine);
  if (command === 'watch') {
    if (words.length !== 3 || !/^[\w-]{1,128}$/.test(words[0]) || words[1] !== '--talk' || !/^(codex|claude|grok):[\w-]{1,128}$/.test(words[2])) return usage();
    if (!url) return noServer();
    const state = await fetch(new URL('/api/offers',url), {redirect:'error', signal:AbortSignal.timeout(3500)})
      .then(response => response.ok && response.json()).catch(() => undefined);
    if (typeof state?.on !== 'boolean') return noServer();
    process.env.AFLOW_URL = url.origin;
    const { watchBoard } = await import('./watch.ts');
    if (!await watchBoard(words[0],words[2],json)) return reply(4, undefined, say('캔버스 연결 실패. 서버와 플로우 ID를 확인하세요.'));
    return;
  }
  if (command === 'open') {
    if (!await checkServer(url)) return noServer();
    if (words[0]) url!.searchParams.set('board', words[0]);
    const result = await runProcess(['/usr/bin/open', url!.href], { cwd: root, timeoutMs: 8000 });
    return result.code === 0 ? reply(0, { url: url!.href }, undefined, [url!.href]) :
      reply(1, undefined, say('브라우저를 열지 못했습니다.'), [url!.href]);
  }
  const defaultAddress = address(machine ?? usual)?.origin ?? usual;
  const options = { root, address: url?.origin ?? defaultAddress, defaultAddress };
  if (command === 'doctor' && !words.length) {
    const [version, server, statuses] = await Promise.all([
      readFile(new URL('../../../package.json', import.meta.url), 'utf8').then(bytes => JSON.parse(bytes).version as string),
      checkServer(url),
      Promise.all(hosts.map(async host => {
        const [found, skill] = await Promise.all([probe(host, options), skillState(host, root)]), { installed, version, entry, launcher } = found;
        return [host, { installed, version, tools: toolState(found, options), skill, launcher, borrowed: !!entry?.borrowed }] as const;
      })),
    ]);
    lines.push(say('Anthill {0}', version));
    if (server) lines.push(say('서버 연결 · {0}', server.address));
    for (const [host, found] of statuses) {
      const name = [hostNames[host], found.version].filter(Boolean).join(' ');
      lines.push(say('{0} · MCP {1} · 스킬 {2}', name, say(found.installed ? checked[found.tools] : changed.missing), say(checked[found.skill ?? 'none'])));
      if (found.launcher === 'missing') lines.push(say('{0}의 Anthill 실행 파일이 없습니다.', hostNames[host]));
      if (found.borrowed) lines.push(say('Grok은 Claude 등록을 빌려 씁니다. anthill setup --host grok으로 직접 등록하세요.'));
    }
    const data = { version, server, hosts: Object.fromEntries(statuses) };
    return server ? reply(0, data) : noServer(data);
  }
  if (command === 'setup') {
    const parsed = selectedHosts(words);
    if (!parsed) return usage();
    if (!parsed.remove && (!url || (!parsed.dry && !await checkServer(url)))) return noServer();
    const { selected, dry, remove } = parsed;
    if (!installedRoots().includes(root)) lines.push(say('개발 폴더를 사용합니다. {0}', root));
    if (dry) lines.push(say('변경 예정입니다. 설정과 링크는 그대로입니다.'));
    const changes: [Host, Awaited<ReturnType<typeof setupHost>>][] = [];
    for (const host of selected) {
      const state = await setupHost(host, options, dry, remove);
      changes.push([host, state]);
      lines.push(say('{0} · MCP {1} · 스킬 {2}', hostNames[host], say(changed[state.tools]), say(changed[state.skill])));
    }
    const cli = remove && selected.length !== hosts.length ? 'keep' : await cliLinkChange(root, dry, remove);
    lines.push(say('anthill 명령 · {0}', say(changed[cli])));
    const data = { root, development: !installedRoots().includes(root), dryRun: dry, hosts: Object.fromEntries(changes), cli };
    return changes.some(([, state]) => state.tools === 'failed') ? reply(1, data, say('일부 연결을 바꾸지 못했습니다.')) : reply(0, data);
  }
  return usage();
}

await main().catch(() => reply(1, undefined, say('anthill 명령을 마치지 못했습니다.')));
