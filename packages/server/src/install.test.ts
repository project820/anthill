import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmod, copyFile, mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, type TestContext } from 'node:test';

const deploy = fileURLToPath(new URL('../../../bin/aflow-deploy', import.meta.url));
/** A small copy of the app, a home of its own and stand-ins for launchctl, lsof and curl. The real service is never touched. */
async function machine(t: TestContext) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'anthill-install-'))), home = join(root, 'home'), src = join(root, 'src'), bin = join(root, 'bin');
  t.after(() => rm(root, { recursive: true, force: true }));
  const put = async (path: string, text: string, mode = 0o644) => { await mkdir(dirname(path), { recursive: true }); await writeFile(path, text); await chmod(path, mode); };
  await mkdir(join(src, 'bin'), { recursive: true }); await mkdir(home);
  await mkdir(join(src, 'scripts'), { recursive:true });
  await copyFile(join(dirname(deploy), '..', 'scripts', 'aflow-install-messages.sh'), join(src, 'scripts', 'aflow-install-messages.sh'));
  await copyFile(deploy, join(src, 'bin', 'aflow-deploy')); await chmod(join(src, 'bin', 'aflow-deploy'), 0o755);
  await put(join(src, 'package.json'), '{\n  "name": "agentic-flow"\n}');
  await put(join(src, 'packages/web/dist/index.html'), '<html></html>');
  await put(join(bin, 'launchctl'), '#!/bin/sh\ncd "$(dirname "$0")/.."\necho "$@" >> launchctl\n[ "$1" != print ] || [ -f loaded ]\n', 0o755);
  await put(join(bin, 'lsof'), '#!/bin/sh\ncd "$(dirname "$0")/.."\ncase "$1" in -nP) [ -f port ];; *) [ -f open ];; esac\n', 0o755);
  // Refuses as many times as the file late has lines, or always when it says never.
  await put(join(bin, 'curl'), '#!/bin/sh\ncd "$(dirname "$0")/.."\necho "$@" >> curl\ngrep -q never late 2>/dev/null && exit 7\n[ -s late ] || exit 0\nsed -i "" 1d late\nexit 7\n', 0o755);
  await put(join(bin, 'sleep'), '#!/bin/sh\n', 0o755);
  const run = () => new Promise<{ code: number; said: string }>((done) => execFile('/bin/zsh', [join(src, 'bin', 'aflow-deploy')], { env: { HOME: home, AFLOW_LOCALE:'ko', PATH: bin + ':/usr/bin:/bin' } },
    (error, stdout, stderr) => done({ code: error ? Number(error.code) : 0, said: stdout + stderr })));
  return { root, src, home, data: join(home, '.local/share/agentic-flow/data'), put, run };
}
const skip = process.platform !== 'darwin';

test('자동 실행을 처음 켤 때 지금까지 만든 보드를 옮기고, 원본과 이미 있는 보드는 건드리지 않는다', { skip }, async (t) => {
  const { root, src, home, data, put, run } = await machine(t), read = (path: string) => readFile(path, 'utf8');
  for (const [name, text] of [['aflow.db', 'boards'], ['aflow.db-journal', 'unfinished'], ['aflow.db-wal', 'latest'], ['aflow.lock.db', 'lock'], ['files/a', 'photo']]) await put(join(src, 'data', name), text);
  const first = await run();
  assert.equal(first.code, 0, first.said);
  assert.match(first.said, /보드를 옮겨 담았습니다/);
  assert.deepEqual(await Promise.all(['aflow.db', 'aflow.db-journal', 'aflow.db-wal', 'files/a'].map((name) => read(join(data, name)))), ['boards', 'unfinished', 'latest', 'photo']);
  await assert.rejects(stat(join(data, 'aflow.lock.db')));
  assert.equal(await read(join(src, 'data/aflow.db')), 'boards');
  const plist = await read(join(home, 'Library/LaunchAgents/com.local.agentic-flow.plist'));
  assert.match(plist, /\.local\/bin:.*\/opt\/homebrew\/bin/);
  await put(join(data, 'aflow.db'), 'newer'); await put(join(root, 'loaded'), ''); await put(join(root, 'port'), '');
  const second = await run();
  assert.equal(second.code, 0, second.said);
  assert.equal(await read(join(data, 'aflow.db')), 'newer');
  assert.equal(await read(join(home, 'Library/LaunchAgents/com.local.agentic-flow.plist')), plist);
  assert.match(await read(join(root, 'launchctl')), /bootstrap[\s\S]*kickstart -k/);
});

test('켜 둔 서버가 있으면 옮기거나 켜기 전에 멈추고 무엇을 할지 알린다', { skip }, async (t) => {
  const { root, src, data, put, run } = await machine(t);
  await put(join(src, 'data/aflow.db'), 'boards');
  for (const [mark, says] of [['port', /4848 주소를 쓰고 있습니다/], ['open', /먼저 꺼 주세요/]] as const) {
    await put(join(root, mark), '');
    const { code, said } = await run();
    assert.equal(code, 1); assert.match(said, says);
    await rm(join(root, mark));
    await assert.rejects(stat(join(data, 'aflow.db')));
  }
  assert.doesNotMatch(await readFile(join(root, 'launchctl'), 'utf8'), /bootstrap|kickstart/);
});

test('화면이 실제로 열린 뒤에 끝났다고 알리고, 열리지 않으면 기록 위치를 알린다', { skip }, async (t) => {
  const { root, put, run } = await machine(t), asked = async () => (await readFile(join(root, 'curl'), 'utf8')).trim().split('\n').length;
  await put(join(root, 'late'), 'no\nno\nno\n');
  const opened = await run();
  assert.equal(opened.code, 0, opened.said);
  assert.match(opened.said, /배포 완료[\s\S]*http:\/\/127\.0\.0\.1:4848\//);
  assert.equal(await asked(), 4);
  await put(join(root, 'late'), 'never\n');
  const stuck = await run();
  assert.equal(stuck.code, 1);
  assert.match(stuck.said, /아직 열리지 않습니다.*agentic-flow\.log/);
  assert.doesNotMatch(stuck.said, /배포 완료/);
});
