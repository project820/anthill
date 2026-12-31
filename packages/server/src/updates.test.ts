import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.ts';
import { Store } from './store.ts';
import { SERVICE, Updates, releaseAt, runProgram, serviceUpdates, tryOut, type UpdateRun } from './updates.ts';

const quiet = (t: TestContext) => t.mock.method(console, 'error', () => {});
function temp(t: TestContext) {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'anthill-updates-')));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@b.c', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
/** A repository with one commit on main, and an app that was copied from it. */
function setup(t: TestContext, at = 'service') {
  const base = temp(t), origin = join(base, 'origin'), service = join(base, at), app = join(service, 'app'), update = join(service, 'update');
  mkdirSync(origin); mkdirSync(app, { recursive: true });
  git(origin, 'init', '-q', '-b', 'main');
  const commit = (text: string) => { writeFileSync(join(origin, 'what.txt'), text); git(origin, 'add', '-A'); git(origin, 'commit', '-q', '-m', text); return git(origin, 'rev-parse', 'HEAD'); };
  const release = (sha: string) => writeFileSync(join(app, '.release.json'), JSON.stringify({ commit: sha, at: '2026-12-29T00:00:00+09:00', origin }));
  const first = commit('one'); release(first);
  const npm: string[] = [];
  let broken = false, opens: boolean | Error = true;
  const run: UpdateRun = async (command, args, options) => {
    if (command !== 'npm') return runProgram(command, args, options);
    npm.push(args.join(' '));
    assert.equal(options.env.AFLOW_HUMAN_TOKEN, undefined);
    if (broken) throw new Error('npm이 실패했습니다.');
    return '';
  };
  const make = (from = app) => {
    const made = new Updates(service, from, { ...process.env, AFLOW_HUMAN_TOKEN: 'secret' }, run, async (_app, _env, _signal, boards) => {
      if (boards) { const folder = join(temp(t), 'data'); mkdirSync(folder); boards(folder); }
      if (opens !== true) throw opens || new Error('켜지지 않습니다.');
    });
    t.after(() => made.close()); mkdirSync(update, { recursive: true });
    return made;
  };
  return { base, origin, app, update, version: (sha: string) => join(update, 'versions', sha), commit, release, first, npm, make, breaks: (yes: boolean) => { broken = yes; }, opens: (yes: boolean | Error) => { opens = yes; } };
}

test('main에 합친 새 버전을 옆에 만들어 두고, 누르기 전에는 쓰던 앱을 바꾸지 않는다', async (t) => {
  const f = setup(t), updates = f.make();
  await updates.look();
  assert.equal(updates.read().state, 'latest');
  assert.deepEqual(f.npm, []);
  const second = f.commit('two');
  await updates.look();
  assert.equal(updates.read().state, 'ready');
  assert.equal(updates.read().ready?.commit, second);
  assert.deepEqual(f.npm, ['ci --no-audit --no-fund', 'run build']);
  assert.equal(readFileSync(join(f.version(second), 'what.txt'), 'utf8'), 'two');
  assert.equal(releaseAt(f.app)?.commit, f.first);
  assert.doesNotMatch(JSON.stringify(updates.read()), /origin/);
  await updates.look();
  assert.equal(f.npm.length, 2, '같은 버전은 다시 만들지 않는다');
  const third = f.commit('three');
  await updates.look();
  assert.equal(updates.read().ready?.commit, third);
  assert.deepEqual(readdirSync(f.update).filter((name) => name.startsWith('part-')), []);
  let left = 0; updates.onRestart = () => { left++; };
  for (const old of [second, undefined, '../x']) assert.throws(() => updates.restart(old), /더 새로운 버전/);
  updates.restart(third); updates.restart(third);
  await new Promise((done) => setTimeout(done, 400));
  assert.equal(left, 1);
});

test('main에 없는 버전과 고친 버전은 건드리지 않고, 앞선 버전은 최신으로 본다', async (t) => {
  const f = setup(t);
  git(f.origin, 'checkout', '-q', '-b', 'mine');
  const mine = f.commit('mine');
  git(f.origin, 'checkout', '-q', 'main');
  f.release(mine);
  let updates = f.make();
  await updates.look();
  assert.equal(updates.read().state, 'custom', '아직 올리지 않은 커밋');
  f.commit('two'); await updates.look();
  assert.equal(updates.read().state, 'custom');
  rmSync(join(f.app, '.release.json'));
  updates = f.make(); await updates.look();
  assert.equal(updates.read().state, 'custom', '커밋하지 않은 작업으로 배포한 앱');
  assert.deepEqual(f.npm, []);
  assert.throws(() => updates.restart(f.first), /받아 둔 새 버전이 없습니다/);
});

test('만들지 못하거나 켜지지 않는 버전은 권하지 않고, 세 번까지만 스스로 다시 만든다', async (t) => {
  quiet(t);
  const f = setup(t), updates = f.make();
  const second = f.commit('two'); f.opens(false);
  await updates.look();
  assert.equal(updates.read().state, 'failed');
  assert.equal(existsSync(f.version(second)), false);
  f.breaks(true);
  for (let i = 0; i < 4; i++) await updates.look();
  assert.equal(f.npm.filter((one) => one.startsWith('ci')).length, 3);
  f.breaks(false); f.opens(true);
  await updates.look();
  assert.equal(updates.read().state, 'failed');
  await updates.look(true);
  assert.equal(updates.read().state, 'ready', '사람이 확인을 누르면 다시 해 본다');
});

test('저장소에 닿지 못하면 알리고 주소에 든 열쇠는 기록에 남기지 않는다', async (t) => {
  const said = quiet(t), f = setup(t);
  writeFileSync(join(f.app, '.release.json'), JSON.stringify({ commit: f.first, at: '2026-12-29T00:00:00+09:00', origin: 'https://user:topsecret@127.0.0.1:1/x.git' }));
  const updates = f.make();
  await updates.look();
  assert.equal(updates.read().state, 'failed');
  assert.match(updates.read().error!, /네트워크와 GitHub 로그인/);
  const logged = JSON.stringify(said.mock.calls.map((call) => call.arguments));
  assert.ok(said.mock.callCount() > 0);
  assert.doesNotMatch(logged + JSON.stringify(updates.read()), /topsecret/);
});

test('이 Mac에서 켜지지 않아 되돌린 버전은 다시 권하지 않고 그다음 버전을 받는다', async (t) => {
  const f = setup(t), updates = f.make(), second = f.commit('two');
  writeFileSync(join(f.update, 'returned'), second + '\n');
  await updates.look();
  assert.equal(updates.read().state, 'returned');
  assert.deepEqual(f.npm, []);
  f.commit('three'); await updates.look();
  assert.equal(updates.read().state, 'ready');
});

test('돌아온 버전은 다시 켠 뒤에도 알리고, 손으로 다른 버전을 배포하면 받아 둔 버전을 권하지 않는다', async (t) => {
  const f = setup(t), second = f.commit('two');
  await f.make().look();
  assert.equal(f.make().read().ready?.commit, second, '다시 켜도 받아 둔 버전이 남는다');
  const third = f.commit('three'); f.release(third);
  assert.equal(f.make().read().state, 'latest');
  f.release(f.first);
  writeFileSync(join(f.update, 'returned'), second + '\n');
  const again = f.make();
  assert.equal(again.read().state, 'returned');
  assert.equal(again.read().ready, undefined);
});

test('한동안 켜져 있으면 새 버전이 자리를 잡고, 쓰는 버전과 이전 버전만 남긴다', async (t) => {
  const f = setup(t), updates = f.make(), [a, b, c] = ['a', 'b', 'c'].map((one) => one.repeat(40));
  for (const one of [a, b, c]) mkdirSync(f.version(one), { recursive: true });
  mkdirSync(join(f.update, 'part-old')); writeFileSync(join(f.update, 'trying'), '1'); writeFileSync(join(f.update, 'current'), a + ' ' + b + '\n');
  updates.opened(1e6, 20);
  assert.deepEqual(readdirSync(join(f.update, 'versions')).sort(), [a, b]);
  assert.deepEqual(readdirSync(f.update).sort(), ['current', 'trying', 'versions']);
  await new Promise((done) => setTimeout(done, 60));
  assert.equal(existsSync(join(f.update, 'trying')), false);
});

test('앱 안에서 업데이트해도 명령과 스킬은 새 버전을 따라간다', async (t) => {
  const f = setup(t), next = f.version('a'.repeat(40));
  const names = ['bin/anthill', 'scripts/aflow-mcp', '.agents/skills/agentic-flow/SKILL.md', '.claude/skills/agentic-flow/SKILL.md'];
  mkdirSync(join(f.app, 'scripts')); writeFileSync(join(f.app, 'scripts/aflow-mcp'), 'old');
  f.make().opened(1e6, 1);
  await new Promise((done) => setTimeout(done, 30));
  assert.equal(readFileSync(join(f.app, 'scripts/aflow-mcp'), 'utf8'), 'old', '배포한 폴더가 켜져 있으면 그대로 둔다');
  for (const name of names) { mkdirSync(dirname(join(next, name)), { recursive: true }); writeFileSync(join(next, name), 'new ' + name, { mode: 0o755 }); }
  writeFileSync(join(f.update, 'current'), 'a'.repeat(40) + '\n');
  f.make(next).opened(1e6, 1);
  await new Promise((done) => setTimeout(done, 30));
  for (const name of names) {
    assert.equal(readFileSync(join(f.app, name), 'utf8'), 'new ' + name);
    assert.equal(lstatSync(join(f.app, name)).mode & 0o111, 0o111);
    assert.equal(existsSync(join(f.app, name + '.part')), false);
  }
});

test('앱 안에서 업데이트해도 터미널에서 anthill 명령을 찾고, 이미 있는 다른 명령은 두고 본다', async (t) => {
  const f = setup(t, '.local/share/agentic-flow'), next = f.version('a'.repeat(40)), link = join(f.base, '.local/bin/anthill'), { HOME } = process.env;
  t.after(() => { process.env.HOME = HOME; });
  process.env.HOME = f.base;
  for (const name of ['bin/anthill', 'scripts/aflow-mcp', '.agents/skills/agentic-flow/SKILL.md', '.claude/skills/agentic-flow/SKILL.md']) {
    mkdirSync(dirname(join(next, name)), { recursive: true }); writeFileSync(join(next, name), 'new', { mode: 0o755 });
  }
  writeFileSync(join(f.update, 'current'), 'a'.repeat(40) + '\n');
  f.make(next).opened(1e6, 1);
  await new Promise((done) => setTimeout(done, 100));
  assert.equal(readlinkSync(link), join(f.app, 'bin/anthill'));
  rmSync(link); writeFileSync(link, 'mine');
  f.make(next).opened(1e6, 1);
  await new Promise((done) => setTimeout(done, 100));
  assert.equal(readFileSync(link, 'utf8'), 'mine');
});

test('업데이트 폴더를 정리하지 못해도 서버는 멈추지 않는다', async (t) => {
  const said = quiet(t), f = setup(t), updates = f.make();
  mkdirSync(join(f.update, 'trying', 'x'), { recursive: true }); writeFileSync(join(f.update, 'versions'), 'not a folder');
  updates.opened(1e6, 1);
  await new Promise((done) => setTimeout(done, 30));
  assert.equal(said.mock.callCount(), 2);
});

test('지금 보드를 열지 못하는 버전은 바꾸지 않고 다시 권하지 않는다', async (t) => {
  quiet(t);
  const f = setup(t), updates = f.make(), second = f.commit('two');
  await updates.look();
  f.opens(false);
  let copied = 0;
  await assert.rejects(updates.prove(second, () => { copied++; }), /보드를 열지 못해/);
  assert.equal(copied, 1);
  assert.equal(updates.read().state, 'returned');
  assert.throws(() => updates.restart(second), /받아 둔 새 버전이 없습니다/);
  assert.equal(existsSync(join(f.update, 'current')), false);
});

test('사본을 만들지 못했거나 제때 켜지지 않은 것은 새 버전 탓으로 돌리지 않는다', async (t) => {
  quiet(t);
  const f = setup(t), updates = f.make(), second = f.commit('two');
  await updates.look();
  await assert.rejects(updates.prove(second, () => { throw new Error('ENOSPC'); }), /남은 공간/);
  f.opens(new DOMException('late', 'TimeoutError'));
  await assert.rejects(updates.prove(second, () => {}), /제때 켜지지 않아/);
  assert.deepEqual([updates.read().state, updates.read().ready?.commit], ['ready', second]);
});

test('다시 시작하는 사이 손으로 배포하면 배포한 버전이 켜진다', async (t) => {
  const f = setup(t), updates = f.make(), second = f.commit('two'), data = join(temp(t), 'data');
  await updates.look(); updates.restart(second); mkdirSync(data);
  rmSync(join(f.update, 'ready.json'));
  assert.throws(() => updates.putInPlace(data), /다른 버전이 배포/);
  assert.deepEqual(['current', 'trying'].map((name) => existsSync(join(f.update, name))), [false, false]);
});

test('바꾸기 직전에 보드를 진짜 사본으로 백업하고, 도중에 실패하면 쓰던 버전이 그대로 켜진다', async (t) => {
  const f = setup(t), updates = f.make(), second = f.commit('two');
  await updates.look();
  const real = join(temp(t), 'boards'), data = join(temp(t), 'data');
  mkdirSync(real); symlinkSync(real, data); writeFileSync(join(real, 'aflow.db'), 'boards');
  updates.putInPlace(data);
  assert.equal(existsSync(join(f.update, 'current')), false, '누르지 않았으면 아무것도 하지 않는다');
  updates.restart(second);
  chmodSync(join(real, 'aflow.db'), 0);
  assert.throws(() => updates.putInPlace(data));
  assert.equal(existsSync(join(f.update, 'current')), false);
  chmodSync(join(real, 'aflow.db'), 0o600);
  const before = join(f.update, 'data-before');
  mkdirSync(before); writeFileSync(join(before, 'aflow.db'), 'the time before');
  updates.putInPlace(data);
  assert.equal(readFileSync(join(f.update, 'current'), 'utf8'), second + ' app\n');
  assert.equal(readFileSync(join(f.update, 'trying'), 'utf8').trim(), '0');
  assert.equal(lstatSync(before).isSymbolicLink(), false);
  writeFileSync(join(real, 'aflow.db'), 'changed since');
  assert.equal(readFileSync(join(before, 'aflow.db'), 'utf8'), 'boards');
  assert.equal(releaseAt(f.app)?.commit, f.first, '배포한 앱 폴더는 그대로다');
  // The new one runs from its own folder and goes on from there.
  await updates.close();
  const next = f.make(f.version(second)), third = f.commit('three');
  next.opened(1e6, 1e6);
  await next.look(); next.restart(third); next.putInPlace(data);
  assert.equal(readFileSync(join(f.update, 'current'), 'utf8'), third + ' ' + second + '\n');
});

test('새 버전에 열어 볼 사본에는 실행이 없고 원본은 그대로다', (t) => {
  const folder = temp(t), store = new Store(join(folder, 'aflow.db'));
  t.after(() => store.close());
  const raw = new DatabaseSync(join(folder, 'aflow.db'), { enableForeignKeyConstraints: false });
  t.after(() => raw.close());
  raw.prepare('INSERT INTO steps VALUES (?, ?, 1, ?)').run('run', 'node', JSON.stringify({ status: 'running' }));
  const count = (db: DatabaseSync) => db.prepare('SELECT count(*) AS n FROM steps').get()!.n;
  store.copyForTrial(join(folder, 'copy.db'));
  const copy = new DatabaseSync(join(folder, 'copy.db'));
  t.after(() => copy.close());
  assert.deepEqual([count(raw), count(copy), store.runningRuns()], [1, 0, 1]);
});

test('업데이트는 자동 실행으로 켠 앱에서만 한다', () => {
  const home = '/Users/someone', app = home + '/.local/share/agentic-flow/app', env = { XPC_SERVICE_NAME: SERVICE, AFLOW_DATA: home + '/.local/share/agentic-flow/data' };
  const on = (more: NodeJS.ProcessEnv = {}, at = app) => !!serviceUpdates(at, { ...env, ...more }, home);
  assert.equal(on(), true);
  assert.equal(serviceUpdates(app, { ...env, AFLOW_UPDATE: '0' }, home)?.read().state, 'off');
  assert.equal(on({ XPC_SERVICE_NAME: undefined }), false);
  assert.equal(on({ AFLOW_DATA: undefined }), false);
  assert.equal(on({ AFLOW_DATA: app + '/data' }), false, '앱과 함께 바뀔 보드');
  assert.equal(on({ AFLOW_DATA: home + '/.local/share/agentic-flow/update/data' }), false);
  assert.equal(on({}, home + '/.local/share/agentic-flow/update/versions/' + 'a'.repeat(40)), true, '받아서 켠 버전');
  assert.equal(on({}, home + '/.local/share/agentic-flow/update/versions/other'), false);
  assert.equal(on({}, home + '/code/anthill'), false);
});

test('다시 시작은 보드를 고칠 수 있는 창에서만 하고, 실행 중이면 먼저 묻는다', async (t) => {
  const f = setup(t), updates = f.make();
  let left = 0; updates.onRestart = () => { left++; };
  const second = f.commit('two'); await updates.look();
  const dataDir = join(temp(t), 'data'), app = createApp({ dataDir, humanToken: 'owner-key-for-test', updates }), origin = await app.listen(0);
  t.after(() => app.close());
  const ask = async (path: string, headers: Record<string, string>, body?: object) => {
    const got = await fetch(origin + '/api/update' + path, { method: body ? 'POST' : 'GET', headers: { ...headers, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: got.status, said: await got.json() as Record<string, unknown> };
  };
  const owner = { 'x-human-token': 'owner-key-for-test' };
  for (const [path, body] of [['', undefined], ['/check', {}], ['/restart', {}]] as const) assert.equal((await ask(path, {}, body)).status, 403);
  const seen = await ask('', owner);
  assert.deepEqual([seen.status, seen.said.state, seen.said.running], [200, 'ready', 0]);
  const db = new DatabaseSync(join(dataDir, 'aflow.db'), { enableForeignKeyConstraints: false });
  db.prepare('INSERT INTO steps VALUES (?, ?, 1, ?)').run('run', 'node', JSON.stringify({ status: 'running' }));
  const held = await ask('/restart', owner, { commit: second });
  assert.deepEqual([held.status, held.said.running], [409, 1]);
  assert.equal((await ask('/restart', owner, { commit: f.first, stop_runs: true })).status, 409, '화면에서 본 버전이 아니다');
  db.close();
  assert.equal((await ask('/restart', owner, { commit: second, stop_runs: true })).status, 200);
  await new Promise((done) => setTimeout(done, 400));
  assert.equal(left, 1);
});

/** The folders of the service, with programs that only say which version they are. */
function service(t: TestContext) {
  const home = temp(t), base = join(home, '.local', 'share', 'agentic-flow'), data = join(base, 'data'), update = join(base, 'update');
  const from = (name: string) => readFileSync(fileURLToPath(new URL('../../../' + name, import.meta.url)));
  const version = (folder: string, name: string) => {
    for (const one of ['bin', 'scripts', 'packages/mcp/src']) mkdirSync(join(folder, one), { recursive: true });
    writeFileSync(join(folder, 'bin', 'aflow-server'), from('bin/aflow-server'), { mode: 0o755 });
    writeFileSync(join(folder, 'scripts', 'aflow-install-messages.sh'), from('scripts/aflow-install-messages.sh'));
    writeFileSync(join(folder, 'scripts', 'aflow-mcp'), from('scripts/aflow-mcp'), { mode: 0o755 });
    writeFileSync(join(folder, 'packages', 'mcp', 'src', 'main.ts'), '');
    writeFileSync(join(folder, 'scripts', 'aflow-server'), '#!/bin/sh\necho "opened ' + name + '"\n', { mode: 0o755 });
  };
  const a = 'a'.repeat(40), b = 'b'.repeat(40), app = join(base, 'app'), node = join(home, 'node');
  mkdirSync(data, { recursive: true }); writeFileSync(join(data, 'aflow.db'), 'boards');
  version(app, 'app'); version(join(update, 'versions', a), 'a'); version(join(update, 'versions', b), 'b');
  // Says where it was started instead of starting anything.
  writeFileSync(node, '#!/bin/sh\n[ "$1" = -e ] || pwd\n', { mode: 0o755 });
  const env = { HOME: home, PATH: '/usr/bin:/bin', XPC_SERVICE_NAME: SERVICE, AFLOW_DATA: data };
  const start = (more: NodeJS.ProcessEnv = {}) => spawnSync(join(app, 'bin', 'aflow-server'), { encoding: 'utf8', env: { ...env, ...more } });
  const tools = () => spawnSync(join(app, 'scripts', 'aflow-mcp'), { encoding: 'utf8', env: { ...env, AFLOW_NODE: node } });
  const say = (name: string, text: string) => writeFileSync(join(update, name), text + '\n');
  const said = (name: string) => readFileSync(join(update, name), 'utf8').trim();
  return { app, data, update, a, b, start, tools, say, said };
}
const mac = { skip: process.platform !== 'darwin' };

test('정한 버전을 켜고, 적힌 값이 이상하거나 자동 실행이 아니면 배포한 앱을 켠다', mac, (t) => {
  const f = service(t);
  assert.match(f.start().stdout, /opened app/);
  assert.deepEqual([f.tools().stdout.trim(), f.tools().stderr], [f.app, '']);
  f.say('current', f.a + ' app');
  assert.match(f.start().stdout, /opened a\n/);
  assert.equal(f.tools().stdout.trim(), join(f.update, 'versions', f.a), '대화의 도구도 켜 둔 버전에서 온다');
  assert.match(f.start({ XPC_SERVICE_NAME: 'other' }).stdout, /opened app/);
  assert.match(f.start({ AFLOW_UPDATE: '0' }).stdout, /opened a\n/, '확인을 꺼도 쓰던 버전을 켠다');
  for (const odd of ['', 'c'.repeat(40), '../../app', '*', 'a', f.a + 'a']) {
    f.say('current', odd);
    assert.match(f.start().stdout, /opened app/, odd);
    assert.equal(f.tools().stdout.trim(), f.app, odd);
  }
});

test('새 버전이 네 번 켜지지 않으면 이전 버전을 켜고 보드는 건드리지 않는다', mac, (t) => {
  const f = service(t);
  f.say('current', f.b + ' ' + f.a); f.say('trying', '0');
  for (let i = 0; i < 4; i++) assert.match(f.start().stdout, /opened b\n/);
  const back = f.start();
  assert.match(back.stdout, /opened a\n/);
  assert.match(back.stderr, /이전 버전을 켭니다/);
  assert.deepEqual([f.said('returned'), f.said('current')], [f.b, f.a + ' app']);
  assert.equal(existsSync(join(f.update, 'trying')), false);
  assert.equal(readFileSync(join(f.data, 'aflow.db'), 'utf8'), 'boards');
  for (let i = 0; i < 6; i++) assert.match(f.start().stdout, /opened a\n/);
});

test('자리 잡은 버전은 몇 번을 다시 켜도 그대로다', mac, (t) => {
  const f = service(t);
  f.say('current', f.b + ' app');
  for (let i = 0; i < 6; i++) assert.match(f.start().stdout, /opened b\n/);
});

test('켠 횟수를 적지 못하거나 읽지 못하면 이전 버전을 켠다', mac, (t) => {
  const f = service(t);
  f.say('current', f.b + ' ' + f.a); f.say('trying', 'odd');
  assert.match(f.start().stdout, /opened a\n/);
  f.say('current', f.b + ' ' + f.a); f.say('trying', '0');
  chmodSync(join(f.update, 'trying'), 0o400); chmodSync(f.update, 0o500);
  try { for (let i = 0; i < 2; i++) assert.match(f.start().stdout, /opened a\n/); }
  finally { chmodSync(f.update, 0o700); }
});

test('켜지지 않는 버전은 시험에서 걸린다', { skip: process.platform !== 'darwin' }, async (t) => {
  const app = temp(t);
  mkdirSync(join(app, 'scripts')); writeFileSync(join(app, 'scripts', 'aflow-server'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  await assert.rejects(tryOut(app, { PATH: process.env.PATH }, new AbortController().signal), /켜지지 않았습니다/);
});
