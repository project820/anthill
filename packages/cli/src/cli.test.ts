import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, lstat, readFile, readlink, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir, homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createApp } from '../../server/src/app.ts';
import { fakeTouch } from '../../server/src/confirm.fixture.ts';

const root = fileURLToPath(new URL('../../../', import.meta.url)).replace(/\/$/, '');
const cli = join(root, 'bin/anthill'), source = join(root, '.agents/skills/agentic-flow');
const entry = (command: string, env: Record<string, string> = {}, enabled = true) => ({ enabled, transport: { type: 'stdio', command, args: [], env } });

async function fixture(t: TestContext, initial: Record<string, unknown> = {}) {
  const home = await mkdtemp(join(tmpdir(), 'anthill home '));
  assert.equal(dirname(home), tmpdir());
  assert.notEqual(home, homedir());
  t.after(() => rm(home, { recursive: true }));
  const bin = join(home, 'bin'), state = join(home, 'state.json'), log = join(home, 'writes');
  await mkdir(bin);
  await writeFile(state, JSON.stringify(initial));
  await writeFile(join(home, '.claude.json'), '{}');
  const hosts = ['codex', 'claude', 'grok'];
  const fake = join(bin, 'host');
  await writeFile(fake, '#!/bin/sh\nexec "' + process.execPath + '" ' + "'"+join(bin,'host.cjs')+"'" + ' "\${0##*/}" "$@"\n', { mode: 0o755 });
  // These programs have the measured interfaces and only write inside the asserted home.
  await writeFile(join(bin, 'host.cjs'), `
    const fs = require('node:fs'), path = require('node:path');
    const home = ${JSON.stringify(home)}, [agent, ...args] = process.argv.slice(2);
    if (process.env.HOME !== home) process.exit(88);
    const pathOf = name => path.join(home, name), config = JSON.parse(fs.readFileSync(pathOf('state.json')));
    const item = config[agent], fields = item?.transport;
    if (args[0] === '--version') return console.log('fixture 1.2.3');
    if (args[0] === 'inspect') {
      const unread = pathOf('unread');
      if (fs.existsSync(unread)) {
        const left = Number(fs.readFileSync(unread, 'utf8'));
        fs.writeFileSync(unread, String(left-1));
        if (left === 0) process.exit(1);
      }
      const borrowed = !item && config.claude;
      const seen = item || borrowed;
      console.log(JSON.stringify({ mcpServers: seen ? [{
        name: 'agentic-flow', transport: seen.transport.type, target: seen.transport.command, enabled: seen.enabled,
        ...(borrowed && { vendor: 'claude' }),
        source: { type: borrowed ? 'claudeJson' : 'configToml', path: path.join(fs.realpathSync(home), borrowed ? '.claude.json' : '.grok/config.toml') },
      }] : [], skills: [] }));
      if (!fs.existsSync(pathOf('meanwhile'))) return;
      const { reads, own, key } = JSON.parse(fs.readFileSync(pathOf('meanwhile'), 'utf8'));
      if (reads > 1) return fs.writeFileSync(pathOf('meanwhile'), JSON.stringify({ reads: reads-1, own, key }));
      config.grok = own;
      fs.unlinkSync(pathOf('meanwhile'));
      fs.writeFileSync(pathOf('.grok/config.toml'), '[mcp_servers.agentic-flow]\\n'+(key ?? 'command')+' = '+JSON.stringify(config.grok.transport.command)+'\\n');
      return fs.writeFileSync(pathOf('state.json'), JSON.stringify(config));
    }
    if (args[1] === 'get') {
      if (!item) { console.error('No MCP server named agentic-flow'); process.exit(1); }
      if (agent === 'codex') return console.log(JSON.stringify(item));
      return console.log('agentic-flow:\\nScope: User config\\nCommand: '+fields.command+'\\nEnvironment:\\n'+Object.entries(fields.env).map(([k,v])=>'  '+k+'='+v).join('\\n'));
    }
    const action = args[1];
    if (!['add','remove'].includes(action)) process.exit(89);
    fs.appendFileSync(pathOf('writes'), agent+':'+action+'\\n');
    if (action === 'add' && fs.existsSync(pathOf('refuse')) && args.at(-1).includes(fs.readFileSync(pathOf('refuse'), 'utf8'))) process.exit(1);
    if (action === 'add' && agent === 'claude' && item) { console.error('MCP server agentic-flow already exists in user config'); process.exit(1); }
    if (action === 'remove') {
      delete config[agent];
      if (agent === 'grok' && fs.existsSync(pathOf('.grok/config.toml'))) fs.unlinkSync(pathOf('.grok/config.toml'));
    }
    else {
      const at = args.indexOf('--'), env = {};
      for (let i=0;i<at;i++) if (['-e','--env'].includes(args[i])) {
        const [k,...v] = args[i+1].split('='); env[k] = v.join('=');
      }
      config[agent] = { enabled: true, transport: { type:'stdio', command: args[at+1], args: args.slice(at+2), env } };
      if (agent === 'grok') {
        fs.mkdirSync(pathOf('.grok'), { recursive: true });
        fs.writeFileSync(pathOf('.grok/config.toml'), ['[mcp_servers.agentic-flow]', 'command = '+JSON.stringify(args[at+1]), 'args = []', 'enabled = true', '',
          '[mcp_servers.agentic-flow.env]', ...Object.entries(env).map(([k,v]) => k+' = '+JSON.stringify(v)), ''].join('\\n'));
      }
    }
    fs.writeFileSync(pathOf('state.json.tmp'), JSON.stringify(config));
    fs.renameSync(pathOf('state.json.tmp'),pathOf('state.json'));
  `);
  for (const host of hosts) await symlink(fake, join(bin, host));
  // The real server: these commands come with no login, and a stand-in would not refuse them.
  const server = join(home, 'server');
  const app = createApp({ touch: fakeTouch, dataDir: server, activityHome: server, projectDir: server, cwd: server, openCodexUrl: 'http://127.0.0.1:1/v1' });
  t.after(() => app.close());
  const url = await app.listen(0);
  const run = (args: string[], override: Record<string, string> = {}) => new Promise<{ status: number; stdout: string; stderr: string; reply: any }>((resolve, reject) => {
    execFile(cli, [...args, '--json'], { cwd: home, env: { HOME: home, PATH: bin + ':/usr/bin:/bin', AFLOW_NODE: process.execPath, AFLOW_URL: url, AFLOW_LOCALE: 'en', ...override } }, (error, stdout, stderr) => {
      if (error && typeof error.code !== 'number') return reject(error);
      const status = Number(error?.code ?? 0);
      try { resolve({ status, stdout, stderr, reply: JSON.parse(stdout) }); }
      catch { reject(new Error('CLI did not return JSON, status ' + status)); }
    });
  });
  const config = async () => JSON.parse(await readFile(state, 'utf8'));
  const writes = () => readFile(log, 'utf8').catch(() => '');
  const forAgent = join(home, '.agents/skills/agentic-flow'), forClaude = join(home, '.claude/skills/agentic-flow'), link = join(home, '.local/bin/anthill');
  return { home, url, run, config, writes, forAgent, forClaude, link };
}

test('setup is idempotent even with spaces in HOME', async t => {
  const f = await fixture(t);
  assert.equal((await f.run(['setup'])).status, 0);
  const registrations = await f.config();
  for (const name of ['codex', 'claude', 'grok']) assert.deepEqual(registrations[name], entry(join(root, 'scripts/aflow-mcp'), { AFLOW_ACTOR: name, AFLOW_URL: f.url }));
  const writes = await f.writes(), before = await lstat(f.forAgent);
  assert.equal((await f.run(['setup'])).status, 0);
  assert.equal(await f.writes(), writes);
  assert.deepEqual(await f.config(), registrations);
  assert.equal((await lstat(f.forAgent)).ino, before.ino);
  assert.equal(await readlink(f.forAgent), source);
  assert.equal(await readlink(f.forClaude), join(root, '.claude/skills/agentic-flow'));
  assert.equal(await readlink(f.link), cli);
  assert.ok(basename(f.home).includes(' '));
});

test('setup protects user registrations, disabled and alternate registrations, and user links', async t => {
  const own = { codex: entry(join(root, 'scripts/aflow-mcp'), {}, false), claude: entry(join(root, 'scripts/aflow-mcp'), { AFLOW_URL: 'http://other.test' }), grok: entry('/bin/sh') };
  const f = await fixture(t, own);
  await mkdir(f.forClaude, { recursive: true });
  await mkdir(dirname(f.forAgent), { recursive: true });
  await symlink('/example/user/skill', f.forAgent);
  await mkdir(dirname(f.link), { recursive: true });
  await writeFile(f.link, 'user file');
  const done = await f.run(['setup']);
  assert.equal(done.status, 0);
  assert.equal(done.reply.data.hosts.codex.tools, 'off');
  assert.equal(done.reply.data.hosts.claude.tools, 'elsewhere');
  assert.deepEqual(await f.config(), own);
  assert.equal(await f.writes(), '');
  assert.ok((await lstat(f.forClaude)).isDirectory());
  assert.equal(await readlink(f.forAgent), '/example/user/skill');
  assert.equal(await readFile(f.link, 'utf8'), 'user file');
});

test('doctor and dry-run leave configuration and links alone', async t => {
  const f = await fixture(t);
  const doctor = await f.run(['doctor']);
  assert.equal(doctor.status, 0);
  assert.equal(doctor.reply.data.hosts.codex.skill, 'none');
  assert.deepEqual(doctor.reply.data.server, { address: f.url });
  assert.equal((await f.run(['setup', '--dry-run'])).status, 0);
  assert.deepEqual(await f.config(), {});
  assert.equal(await f.writes(), '');
  for (const path of [f.link, f.forAgent, f.forClaude]) await assert.rejects(lstat(path), { code: 'ENOENT' });
});

test('setup repairs an old Anthill link and a missing launcher while preserving AFLOW fields', async t => {
  const f = await fixture(t);
  const old = join(f.home, '.local/share/agentic-flow/app');
  const saved = { AFLOW_LOCALE: 'fr', AFLOW_EDITOR_TOKEN: 'synthetic-not-a-key', UNRELATED: 'ignore-me' };
  await writeFile(join(f.home, 'state.json'), JSON.stringify({ codex: entry(join(old, 'scripts/aflow-mcp'), saved) }));
  await mkdir(dirname(f.forAgent), { recursive: true });
  await symlink(join(old, '.agents/skills/agentic-flow'), f.forAgent);
  const doctor = (await f.run(['doctor'])).reply.data.hosts.codex;
  assert.equal(doctor.skill, 'old');
  assert.equal(doctor.launcher, 'missing');
  assert.equal(doctor.tools, 'none');
  const done = await f.run(['setup', '--host', 'codex']);
  assert.equal(done.status, 0);
  assert.ok(!done.stdout.includes(saved.AFLOW_EDITOR_TOKEN) && !done.stderr.includes(saved.AFLOW_EDITOR_TOKEN));
  assert.equal(await readlink(f.forAgent), source);
  assert.deepEqual((await f.config()).codex, entry(join(root, 'scripts/aflow-mcp'), { AFLOW_ACTOR: 'codex', AFLOW_URL: f.url, AFLOW_LOCALE: 'fr', AFLOW_EDITOR_TOKEN: saved.AFLOW_EDITOR_TOKEN }));
  assert.equal(await f.writes(), 'codex:add\n');
});

test('setup only adds a direct Grok registration when Grok borrowed Claude’s', async t => {
  const claude = entry(join(root, 'scripts/aflow-mcp'));
  const f = await fixture(t, { claude });
  const { borrowed, tools } = (await f.run(['doctor'])).reply.data.hosts.grok;
  assert.deepEqual({ borrowed, tools }, { borrowed: true, tools: 'none' });
  assert.equal((await f.run(['setup', '--host', 'grok'])).status, 0);
  assert.deepEqual(await f.config(), { claude, grok: entry(join(root, 'scripts/aflow-mcp'), { AFLOW_ACTOR: 'grok', AFLOW_URL: f.url }) });
  assert.equal((await f.run(['setup', '--host', 'grok'])).status, 0);
  assert.equal(await f.writes(), 'grok:add\n');
  assert.equal((await f.run(['doctor'])).reply.data.hosts.grok.tools, 'ready');
});

test('remove takes out Anthill entries and links only', async t => {
  const f = await fixture(t, { codex: entry('/usr/bin/false') });
  assert.equal((await f.run(['setup'])).status, 0);
  assert.equal((await f.run(['setup', '--remove'])).status, 0);
  assert.deepEqual(await f.config(), { codex: entry('/usr/bin/false') });
  for (const path of [f.link, f.forAgent, f.forClaude]) await assert.rejects(lstat(path), { code: 'ENOENT' });
});

test('a launcher of the same name that is not Anthill’s is left alone', async t => {
  const f = await fixture(t);
  const live = join(f.home, 'mine/scripts/aflow-mcp'), other = join(f.home, 'theirs/scripts/aflow-mcp');
  await mkdir(dirname(live), { recursive: true });
  await writeFile(live, '#!/bin/sh\n', { mode: 0o755 });
  await mkdir(dirname(other), { recursive: true });
  await writeFile(join(f.home, 'theirs/package.json'), '{"name":"their-tool"}');
  const own = { codex: entry(live), claude: entry(other), grok: entry('/nowhere/bin/aflow-mcp') };
  await writeFile(join(f.home, 'state.json'), JSON.stringify(own));
  const doctor = (await f.run(['doctor'])).reply.data.hosts;
  for (const host of ['codex', 'claude', 'grok']) assert.equal(doctor[host].tools, 'other', host);
  assert.equal((await f.run(['setup'])).status, 0);
  assert.equal((await f.run(['setup', '--remove'])).status, 0);
  assert.deepEqual(await f.config(), own);
  assert.equal(await f.writes(), '');
});

test('a registration whose program is gone is Anthill’s only when its folder is known to be', async t => {
  const f = await fixture(t);
  const far = join(f.home, 'far');
  await mkdir(join(far, 'deep'), { recursive: true });
  await mkdir(join(far, 'tool/scripts'), { recursive: true });
  await writeFile(join(far, 'tool/scripts/aflow-mcp'), '#!/bin/sh\n', { mode: 0o755 });
  await symlink(join(far, 'deep'), join(f.home, 'alias'));
  // A disk that is not plugged in, and two that read as text lead somewhere else than they really do.
  const own = { codex: entry(join(f.home, 'external disk/my-own/scripts/aflow-mcp')), claude: entry(f.home + '/alias/../tool/scripts/aflow-mcp'),
    grok: entry(f.home + '/alias/../.local/share/agentic-flow/app/scripts/aflow-mcp') };
  await writeFile(join(f.home, 'state.json'), JSON.stringify(own));
  const doctor = (await f.run(['doctor'])).reply.data.hosts;
  for (const host of ['codex', 'claude', 'grok']) assert.equal(doctor[host].tools, 'other', host);
  assert.equal((await f.run(['setup'])).status, 0);
  assert.equal((await f.run(['setup', '--remove'])).status, 0);
  assert.deepEqual(await f.config(), own);
  assert.equal(await f.writes(), '');
});

test('a registration of either launcher in an Anthill folder is Anthill’s', async t => {
  const f = await fixture(t);
  const own = { codex: entry(join(root, 'bin/aflow-mcp'), { AFLOW_URL: f.url }), claude: entry(join(f.home, '.local/share/agentic-flow/app/bin/aflow-mcp'), { AFLOW_URL: f.url }) };
  await writeFile(join(f.home, 'state.json'), JSON.stringify(own));
  const doctor = (await f.run(['doctor'])).reply.data.hosts;
  assert.deepEqual([doctor.codex.tools, doctor.claude.tools], ['ready', 'none']);
  await f.run(['setup', '--host', 'codex']);
  assert.deepEqual(await f.config(), own);
});

test('a skill link is read from where its folder really is', async t => {
  const f = await fixture(t);
  const kept = join(f.home, 'dot/files/skills'), app = '.local/share/agentic-flow/app/.agents/skills/agentic-flow';
  await mkdir(kept, { recursive: true });
  await mkdir(join(f.home, 'dot', app), { recursive: true });
  await mkdir(join(f.home, '.agents'));
  await symlink(kept, join(f.home, '.agents/skills'));
  // Read as text this leads into an Anthill folder. It really leads to the person's own.
  await symlink('../../' + app, f.forAgent);
  assert.equal((await f.run(['doctor'])).reply.data.hosts.codex.skill, 'other');
  await f.run(['setup', '--host', 'codex']);
  await f.run(['setup', '--host', 'codex', '--remove']);
  assert.equal(await readlink(f.forAgent), '../../' + app);
  await rm(f.forAgent);
  assert.equal((await f.run(['setup', '--host', 'codex'])).reply.data.hosts.codex.skill, 'add');
  assert.equal((await f.run(['doctor'])).reply.data.hosts.codex.skill, 'ready');
  // The same when the end of it is gone: the text says Anthill's folder, and the system says another.
  await rm(f.forAgent);
  await mkdir(join(f.home, 'custom/deep'), { recursive: true });
  await symlink(join(f.home, 'custom/deep'), join(f.home, 'alias'));
  await symlink(f.home + '/alias/../' + app, f.forAgent);
  assert.equal((await f.run(['doctor'])).reply.data.hosts.codex.skill, 'other');
  assert.equal((await f.run(['setup', '--host', 'codex', '--remove'])).reply.data.hosts.codex.skill, 'other');
  assert.equal(await readlink(f.forAgent), f.home + '/alias/../' + app);
});

test('a registration made while an old one is replaced is left alone', async t => {
  for (const [reads, key, ...args] of [[1, 'command'], [2, 'command'], [2, '"command"'], [2, 'command', '--remove']] as const) await t.test(String([reads, key, ...args]), async t => {
    const f = await fixture(t);
    const old = join(f.home, '.local/share/agentic-flow/app/scripts/aflow-mcp'), own = entry('/usr/bin/true');
    await writeFile(join(f.home, 'state.json'), JSON.stringify({ grok: entry(old) }));
    await mkdir(join(f.home, '.grok'));
    await writeFile(join(f.home, '.grok/config.toml'), '[mcp_servers.agentic-flow]\ncommand = ' + JSON.stringify(old) + '\nenv = {}\n');
    await writeFile(join(f.home, 'meanwhile'), JSON.stringify({ reads, own, key }));
    assert.equal((await f.run(['setup', '--host', 'grok', ...args])).reply.data.hosts.grok.tools, 'other');
    assert.deepEqual((await f.config()).grok, own);
    assert.equal(await f.writes(), '');
  });
});

test('a program that cannot be read for a moment does not lose what was set', async t => {
  const f = await fixture(t);
  const old = entry(join(f.home, '.local/share/agentic-flow/app/scripts/aflow-mcp'), { AFLOW_ACTOR: 'me', AFLOW_LOCALE: 'fr' });
  await writeFile(join(f.home, 'state.json'), JSON.stringify({ grok: old }));
  await mkdir(join(f.home, '.grok'));
  await writeFile(join(f.home, '.grok/config.toml'), '[mcp_servers.agentic-flow]\ncommand = ' + JSON.stringify(old.transport.command) + '\nenv = { AFLOW_ACTOR = "me", AFLOW_LOCALE = "fr" }\n');
  for (const reads of [1, 2]) {
    await writeFile(join(f.home, 'unread'), String(reads));
    await f.run(['setup', '--host', 'grok']);
    if (reads === 1) assert.deepEqual((await f.config()).grok, old);
  }
  assert.deepEqual((await f.config()).grok, entry(join(root, 'scripts/aflow-mcp'), { AFLOW_ACTOR: 'me', AFLOW_URL: f.url, AFLOW_LOCALE: 'fr' }));
});

test('a refused repair puts the old registration back', async t => {
  for (const [host, borrows] of [['codex'], ['claude'], ['grok'], ['grok', true]] as const) await t.test(host + (borrows ? ' beside Claude' : ''), async t => {
    const f = await fixture(t);
    const old = entry(join(f.home, '.local/share/agentic-flow/app/scripts/aflow-mcp'), { AFLOW_ACTOR: 'me', AFLOW_URL: f.url, AFLOW_EDITOR_TOKEN: 'synthetic-not-a-key' });
    const all = { [host]: old, ...(borrows && { claude: entry(join(root, 'scripts/aflow-mcp')) }) };
    await writeFile(join(f.home, 'state.json'), JSON.stringify(all));
    if (host === 'grok') {
      await mkdir(join(f.home, '.grok'));
      await writeFile(join(f.home, '.grok/config.toml'), '[mcp_servers.agentic-flow]\ncommand = ' + JSON.stringify(old.transport.command) +
        '\nenv = { AFLOW_ACTOR = "me", AFLOW_URL = "' + f.url + '", AFLOW_EDITOR_TOKEN = "synthetic-not-a-key" }\n');
    }
    await writeFile(join(f.home, 'refuse'), join(root, 'scripts/aflow-mcp'));
    const done = await f.run(['setup', '--host', host]);
    assert.equal(done.status, 1);
    assert.equal(done.reply.data.hosts[host].tools, 'failed');
    assert.deepEqual(await f.config(), all);
  });
});

test('confirm open writes the local mode-0600 expiry and rejects a remote server', async t => {
  const f = await fixture(t);
  const data = join(f.home, 'data'), path = join(data, 'confirm-open.json');
  await mkdir(data);
  assert.equal((await f.run(['confirm', 'open'], { AFLOW_DATA: data, AFLOW_URL: 'https://remote.invalid' })).status, 4);
  await assert.rejects(lstat(path), { code: 'ENOENT' });
  const before = Date.now();
  assert.equal((await f.run(['confirm', 'open'], { AFLOW_DATA: data })).status, 0);
  const { until } = JSON.parse(await readFile(path, 'utf8'));
  assert.ok(until >= before + 900_000 && until <= Date.now() + 900_000);
  assert.equal((await lstat(path)).mode & 0o777, 0o600);
});

test('confirm open from a repository writes where the installed service reads', async t => {
  const f = await fixture(t), data = join(f.home, '.local/share/agentic-flow/data');
  await mkdir(data, { recursive: true });
  const app = createApp({ touch: fakeTouch, dataDir: data, activityHome: data, projectDir: data, cwd: data, openCodexUrl: 'http://127.0.0.1:1/v1' });
  t.after(() => app.close());
  assert.equal((await f.run(['confirm', 'open'], { AFLOW_URL: await app.listen(0) })).status, 0);
  assert.ok((await lstat(join(data, 'confirm-open.json'))).isFile());
});

test('doctor rejects an unrelated endpoint and explains both reachability cases', async t => {
  const f = await fixture(t);
  const info = await f.run(['doctor'], { AFLOW_URL: 'file:///etc/passwd' });
  assert.equal(info.status, 3);
  assert.equal(info.reply.error.code, 3);
  assert.equal(info.reply.next.length, 2);
});

test('Grok preserves the environment when inspect does not show it', async t => {
  for (const [command, env] of [['command', 'env'], ['"command"', '"env"'], ["'command'", "'env'"]]) await t.test(command, async t => {
  const f = await fixture(t);
  const old = join(f.home, 'old/scripts/aflow-mcp');
  await mkdir(join(f.home, 'old'));
  await writeFile(join(f.home, 'old/package.json'), '{"name":"agentic-flow"}');
  const grok = entry(old);
  await writeFile(join(f.home, 'state.json'), JSON.stringify({ grok: { ...grok, transport: { ...grok.transport, env: undefined } } }));
  await mkdir(join(f.home, '.grok'));
  await writeFile(join(f.home, '.grok/config.toml'), '[mcp_servers.agentic-flow]\n' + command + ' = ' + JSON.stringify(old) +
    '\n' + env + ' = { AFLOW_EDITOR_TOKEN = "\${FIXTURE_KEY}", AFLOW_LOCALE = \'fr\', UNRELATED = "fixture" }\n');
  const result = await f.run(['setup', '--host', 'grok']);
  assert.equal(result.status, 0);
  assert.deepEqual((await f.config()).grok, entry(join(root, 'scripts/aflow-mcp'), { AFLOW_ACTOR: 'grok', AFLOW_URL: f.url, AFLOW_EDITOR_TOKEN: '\${FIXTURE_KEY}', AFLOW_LOCALE: 'fr' }));
  assert.ok(!result.stdout.includes('FIXTURE_KEY') && !result.stderr.includes('FIXTURE_KEY'));
  });
});

test('Grok setup preserves an own disabled registration omitted by inspect', async t => {
  const f = await fixture(t, { claude: entry(join(root, 'scripts/aflow-mcp')) });
  await mkdir(join(f.home, '.grok'));
  await writeFile(join(f.home, '.grok/config.toml'), '[mcp_servers."agentic-flow"]\ncommand = "/usr/bin/false"\n"enabled" = false\n');
  const result = await f.run(['setup', '--host', 'grok']);
  assert.equal(result.status, 0);
  assert.equal(result.reply.data.hosts.grok.tools, 'off');
  assert.equal(await f.writes(), '');
});
