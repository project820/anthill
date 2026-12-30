import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { listenTest } from './machines.fixture.ts';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const label = 'com.local.agentic-flow-machine', tailnet = 'https://board.example.ts.net:4848';
const first = 'mac_' + 'a'.repeat(43), second = 'mac_' + 'b'.repeat(43);

async function fixture(t: TestContext) {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'aflow-machine-')));
  t.after(() => rm(base, { recursive: true, force: true }));
  const home = join(base, 'test home'), app = join(base, 'source'), ctl = join(base, 'launchctl'), trace = join(base, 'launchctl.log');
  for (const dir of [home, join(app, 'bin'), join(app, 'scripts'), join(app, 'data'), join(app, 'packages/server/src'), join(app, 'node_modules/tsx')])
    await mkdir(dir, { recursive: true });
  for (const file of ['bin/aflow-machine', 'scripts/aflow-machine', 'scripts/aflow-mcp']) await copyFile(join(root, file), join(app, file));
  await writeFile(join(app, 'package.json'), '{"name": "agentic-flow"}');
  await writeFile(join(app, 'data/board.txt'), 'do not copy');
  await writeFile(join(app, 'packages/server/src/machine-main.ts'), '');
  const loaded = join(base, 'loaded');
  await writeFile(ctl, `#!/bin/bash
printf '%s\n' "$*" >> "$CTL_TRACE"
case "$1" in
  print) [ -f "$CTL_LOADED" ] || exit 113; printf 'state = running\n';;
  bootstrap) touch "$CTL_LOADED"; printf '%s\n' "2026-12-30T00:00:00.000Z 보드를 실행할 준비를 마쳤습니다." "2026-12-30T00:00:00.000Z ${'$'}{CTL_SAYS:-서버에 연결했습니다. 이 Mac의 이름은 ‘시험’입니다.}" >> "$CTL_LOG";;
  bootout) if [ -n "$CTL_LATE" ]; then (sleep 1; rm -f "$CTL_LOADED") >/dev/null 2>&1 & else rm -f "$CTL_LOADED"; fi; exit "${'$'}{CTL_OUT:-0}";;
  *) exit 2;;
esac
`, { mode: 0o755 });
  const env = { ...process.env, HOME: home, AFLOW_NODE: process.execPath, AFLOW_LAUNCHCTL: ctl, CTL_TRACE: trace, CTL_LOADED: loaded, CTL_LOG: join(home, 'Library/Logs/agentic-flow-machine.log') };
  const joins: { reuse: boolean, named: boolean, origin?: string; }[] = [];
  const gate = { known: [], next: first, refused: '' } as { known: string[], next: string, refused: string; };
  const http = createServer(async (request, response) => {
    const parts: Buffer[] = [];
    for await (const part of request) parts.push(part);
    const { name } = JSON.parse(Buffer.concat(parts).toString('utf8'));
    const key = request.headers.authorization?.replace(/^Bearer /, ''), reuse = !!key && gate.known.includes(key);
    joins.push({ reuse, named: typeof name === 'string' && !!name.trim(), origin: request.headers.origin });
    assert.equal(request.method, 'POST');
    assert.equal(request.url, '/api/machine/join');
    response.setHeader('Content-Type', 'application/json');
    if (gate.refused) {
      response.writeHead(403);
      return response.end(JSON.stringify({ error: gate.refused }));
    };
    if (!reuse) gate.known.push(gate.next);
    return response.end(JSON.stringify({ id: 'm_test', name: '시험', key: reuse ? key : gate.next }));
  });
  const server = 'http://127.0.0.1:' + await listenTest(http);
  t.after(() => new Promise<void>((done) => http.close(() => done())));
  const run = (args: string[], more: NodeJS.ProcessEnv = {}) => new Promise<{ status: number, stdout: string, stderr: string; }>((done, fail) => {
    const child = execFile(join(app, 'bin/aflow-machine'), args, { encoding: 'utf8', env: { ...env, ...more }, timeout: 15_000 }, (error, stdout, stderr) => {
      if (error && typeof error.code !== 'number') return fail(error);
      assert(!stdout.includes(first) && !stdout.includes(second));
      assert(!stderr.includes(first) && !stderr.includes(second));
      done({ status: Number(error?.code ?? 0), stdout, stderr });
    });
    child.stdin?.end();
  });
  return { home, app, run, trace, env, base, server, gate, joins,
    conf: join(home, '.config/agentic-flow/machine.json'),
    dest: join(home, '.local/share/agentic-flow-machine'),
    plist: join(home, 'Library/LaunchAgents', label + '.plist'),
    log: join(home, 'Library/Logs', 'agentic-flow-machine.log'),
  };
}

test('joins, updates without a key, rotates with --new, and leaves data in place', async (t) => {
  const f = await fixture(t), { server } = f;
  const prod = join(f.home, '.local/share/agentic-flow');
  await mkdir(prod, { recursive: true });
  await writeFile(join(prod, 'untouched'), 'production sentinel');
  const joined = await f.run(['join', server]);
  assert.equal(joined.status, 0, joined.stderr);
  assert.match(joined.stdout, /\n서버에 연결했습니다\. 이 Mac의 이름은 ‘시험’입니다\./);
  assert.equal((await stat(f.conf)).mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse(await readFile(f.conf, 'utf8')), { server, key: first, data: join(f.dest, 'data') });
  assert.equal(await readFile(join(prod, 'untouched'), 'utf8'), 'production sentinel');
  await assert.rejects(stat(join(f.dest, 'app/data/board.txt')), { code: 'ENOENT' });
  const plist = await readFile(f.plist, 'utf8');
  assert.match(plist, /<key>KeepAlive<\/key>\s*<true\/>/);
  assert.match(plist, /<key>RunAtLoad<\/key>\s*<true\/>/);
  assert.match(plist, /<key>ThrottleInterval<\/key>\s*<integer>10<\/integer>/);
  assert(plist.includes(join(f.dest, 'app/scripts/aflow-machine')) && plist.includes(f.log));
  assert(!plist.includes(first));
  await writeFile(join(f.dest, 'data/local.db'), 'machine data');
  await writeFile(join(f.app, 'release.txt'), 'next release');
  const original = await stat(f.conf);
  const updated = await f.run(['join', server + '/']);
  assert.equal(updated.status, 0, updated.stderr);
  assert.equal(JSON.parse(await readFile(f.conf, 'utf8')).key, first);
  assert.equal(await readFile(join(f.dest, 'app/release.txt'), 'utf8'), 'next release');
  assert.equal((await stat(f.conf)).ino, original.ino);
  assert.deepEqual(f.joins, [
    { reuse: false, named: true, origin: undefined },
    { reuse: true, named: true, origin: undefined },
  ]);
  f.gate.next = second;
  const rotated = await f.run(['join', server, '--new']);
  assert.equal(rotated.status, 0, rotated.stderr);
  assert.equal(JSON.parse(await readFile(f.conf, 'utf8')).key, second);
  assert.equal((await stat(f.conf)).mode & 0o777, 0o600);
  await writeFile(f.log, 'synthetic log line\n' + second + '\n');
  const status = await f.run(['status']);
  assert.equal(status.status, 0, status.stderr);
  assert(status.stdout.includes(server));
  assert.match(status.stdout, /synthetic log line/);
  assert.match(status.stdout, /\[숨김\]/);
  assert.equal((await f.run(['leave'])).status, 0);
  assert.match((await f.run(['status'])).stdout, /꺼져 있습니다/);
  const unsure = await f.run(['status'], { AFLOW_LAUNCHCTL: '/usr/bin/false' });
  assert.equal(unsure.status, 1);
  assert.match(unsure.stderr, /켜져 있는지 확인하지 못했습니다/);
  assert(!unsure.stdout.includes('꺼져 있습니다'));
  assert.equal(await readFile(join(f.dest, 'data/local.db'), 'utf8'), 'machine data');
  await assert.rejects(stat(f.plist), { code: 'ENOENT' });
  // Neither the key nor the address stays: agents on this Mac are back at its own server.
  await assert.rejects(stat(f.conf), { code: 'ENOENT' });
  const calls = await readFile(f.trace, 'utf8');
  assert.equal(calls.match(/^bootstrap /gm)?.length, 3);
  assert.equal(calls.match(/^bootout /gm)?.length, 3);
  assert(!calls.includes(first) && !calls.includes(second));
});

test('rejects invalid server addresses and unrelated install destinations before invoking launchd', async (t) => {
  const f = await fixture(t), { server } = f;
  for (const bad of ['https://user:pw@board.example.ts.net', 'https://board.example.ts.net.evil.example',
    'http://board.example.ts.net', 'http://localhost:4848', 'http://127.1', 'https://board.example.ts.net:65536',
    'http://127.0.0.1:0', 'https://board.example.ts.net/path', 'https://board.example.ts.net/?key=wrong']) {
    assert.equal((await f.run(['join', bad])).status, 1, bad);
  }
  await mkdir(join(f.dest, 'app'), { recursive: true });
  await writeFile(join(f.dest, 'app/package.json'), '{"name": "other-app"}');
  assert.equal((await f.run(['join', server])).status, 1);
  assert.equal(await readFile(join(f.dest, 'app/package.json'), 'utf8'), '{"name": "other-app"}');
  await rm(join(f.dest, 'app'), { recursive: true });
  const outside = join(f.base, 'external');
  await mkdir(outside);
  await symlink(outside, join(f.dest, 'app'));
  assert.equal((await f.run(['join', server])).status, 1);
  await assert.rejects(stat(f.trace), { code: 'ENOENT' });
});

test('says to install first, before the server hears of the Mac', async (t) => {
  const f = await fixture(t);
  await rm(join(f.app, 'node_modules'), { recursive: true });
  const early = await f.run(['join', f.server]);
  assert.equal(early.status, 1);
  assert.match(early.stderr, /npm install/);
  assert.deepEqual(f.joins, []);
  await assert.rejects(stat(f.trace), { code: 'ENOENT' });
});

test('machine runner selects node and MCP sends only the server address while honoring AFLOW_URL', async (t) => {
  const f = await fixture(t);
  const node = join(f.base, 'test-node');
  await writeFile(node, `#!/bin/bash
if [ "$1" = "-e" ]; then exit 0; fi
printf '%s\n' "$PWD" "${'$'}{AFLOW_URL:-unset}" "${'$'}{AFLOW_PROJECT:-unset}" "$@"
`, { mode: 0o755 });
  const joined = await f.run(['join', f.server]);
  assert.equal(joined.status, 0, joined.stderr);
  const cwd = f.base, env = { ...f.env, AFLOW_NODE: node };
  delete (env as NodeJS.ProcessEnv).AFLOW_URL;
  delete (env as NodeJS.ProcessEnv).AFLOW_PROJECT;
  const machine = spawnSync(join(f.dest, 'app/scripts/aflow-machine'), [], { cwd, env, encoding: 'utf8' });
  assert.equal(machine.status, 0, machine.stderr);
  assert.equal(machine.stdout.split('\n')[0], join(f.dest, 'app'));
  assert.match(machine.stdout, /packages\/server\/src\/machine-main\.ts/);
  const mcp = (override: NodeJS.ProcessEnv) => spawnSync(join(f.dest, 'app/scripts/aflow-mcp'), [], { cwd, env: { ...env, ...override }, encoding: 'utf8' });
  const inherited = mcp({});
  assert.equal(inherited.status, 0, inherited.stderr);
  assert.deepEqual(inherited.stdout.split('\n').slice(0, 3), [join(f.dest, 'app'), f.server, cwd]);
  assert.match(inherited.stdout, /packages\/mcp\/src\/main\.ts/);
  assert(!inherited.stdout.includes(first));
  assert.equal(mcp({ AFLOW_URL: 'http://127.0.0.1:60002' }).stdout.split('\n')[1], 'http://127.0.0.1:60002');
});

test('remote MCP resolves project aliases in the cwd and fallback project request bodies', async (t) => {
  const f = await fixture(t);
  const project = join(f.base, 'project'), alias = join(f.base, 'project alias');
  await mkdir(project);
  await symlink(project, alias);
  const script = `
    globalThis.fetch = async (_url, req) => {
      console.log(req.body);
      return Response.json({});
    };
    const { autoConnect, toolDefs } = await import('./packages/mcp/src/tools.ts');
    await autoConnect(process.argv[1]);
    await toolDefs.find(({name}) => name === 'quick_edit').run({rename:'synthetic'});
  `;
  for (const [url, expected] of [[tailnet, project], [f.server, alias]]) {
    const env = { ...f.env, AFLOW_URL: url, AFLOW_EDITOR_TOKEN: '' };
    const result = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script, alias], { cwd: root, env, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(result.stdout.trim().split('\n').map((line) => JSON.parse(line)), [{ cwd: expected }, { rename: 'synthetic', project: expected }]);
  }
});

test('join says why the server did not take the Mac, and waits for the service that was still stopping', async (t) => {
  const f = await fixture(t), { server } = f;
  await mkdir(join(f.home, 'Library/Logs'), { recursive: true });
  // What an earlier start said is not the answer to this one.
  await writeFile(f.log, '2026-12-29T00:00:00.000Z 서버에 연결했습니다. 이 Mac의 이름은 ‘예전’입니다.\n');
  const refused = await f.run(['join', server], { CTL_SAYS: '서버가 이 Mac을 확인할 수 없습니다. 다시 연결해 주세요.' });
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /아직 서버에 연결되지 않았습니다\. 서버가 이 Mac을 확인할 수 없습니다/);
  assert(!refused.stdout.includes('예전'));
  const again = await f.run(['join', server, '--new'], { CTL_OUT: '36' });
  assert.equal(again.status, 0, again.stderr);
});

test('leave keeps the key when it cannot tell whether the service is off, and waits for one that stops late', async (t) => {
  const f = await fixture(t), { server } = f;
  assert.equal((await f.run(['join', server])).status, 0);
  const blind = await f.run(['leave'], { AFLOW_LAUNCHCTL: '/usr/bin/false', AFLOW_PAUSE: '0.01' });
  assert.equal(blind.status, 1);
  assert.match(blind.stderr, /꺼졌는지 확인하지 못했습니다/);
  assert.equal(JSON.parse(await readFile(f.conf, 'utf8')).key, first);
  await stat(f.plist);
  assert.equal((await f.run(['leave'], { CTL_LATE: '1', CTL_OUT: '36' })).status, 0);
  await assert.rejects(stat(f.env.CTL_LOADED), { code: 'ENOENT' });
  await assert.rejects(stat(f.conf), { code: 'ENOENT' });
});


test('a refused join preserves the installed connection, and an unknown key is replaced on the next join', async (t) => {
  const f = await fixture(t), { server } = f;
  assert.equal((await f.run(['join', server])).status, 0);
  const trace = await readFile(f.trace, 'utf8');
  f.gate.refused = '이 Mac은 시험 계정으로 로그인되어 있습니다.';
  const refused = await f.run(['join', server]);
  assert.equal(refused.status, 1);
  assert.equal(refused.stderr.trim(), f.gate.refused);
  assert.equal(await readFile(f.trace, 'utf8'), trace);
  assert.equal(JSON.parse(await readFile(f.conf, 'utf8')).key, first);
  f.gate.refused = '';
  f.gate.known.length = 0;
  f.gate.next = second;
  assert.equal((await f.run(['join', server])).status, 0);
  assert.deepEqual(f.joins.map(({ reuse }) => reuse), [false, true, false]);
  assert.equal(JSON.parse(await readFile(f.conf, 'utf8')).key, second);
  assert.equal((await stat(f.conf)).mode & 0o777, 0o600);
});
