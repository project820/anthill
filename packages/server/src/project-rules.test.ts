import assert from 'node:assert/strict';
import { appendFile, link, mkdir, mkdtemp, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createApp } from './app.ts';
import { readProjectRules, readSessionObservations } from './project-rules.ts';
import type { ProjectRules } from './project-rules.types.ts';

async function fixture(t: TestContext) {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'anthill-rules-')));
  const dataDir = join(home, 'data');
  const path = join(home, 'project');
  await mkdir(path);
  await mkdir(join(home, '.codex'));
  await mkdir(join(home, '.claude'));
  const app = createApp({listModels:async()=>[], dataDir, activityHome: home, humanToken: 'synthetic-human' });
  t.after(async () => {
    await app.close();
    await rm(home, { recursive: true, force: true });
  });
  const url = await app.listen(0, '127.0.0.1');

  async function request(route: string, body?: object, human = true) {
    const response = await fetch(url + '/api/' + route, {
      method: body ? 'POST' : 'GET',
      body: body && JSON.stringify(body),
      headers: { 'content-type': 'application/json', ...(human ? { 'x-human-token': 'synthetic-human' } : {}) },
    });
    const data = await response.json();
    return { status: response.status, data };
  }

  async function connect(project: string) {
    assert.equal((await request('projects/connect', { path: project })).status, 200);
  }

  async function rules(project: string, harness: string, session?: string, human = true) {
    const query = new URLSearchParams({ path: project, harness });
    if (session !== undefined) query.set('session', session);
    return request('projects/rules?' + query, undefined, human);
  }

  return { home, path, request, connect, rules };
}

test('read the tail of a long session only after a matching context and report absolute byte offsets', async t=>{
  const {home,path}=await fixture(t);
  const dir=join(home,'.codex','sessions');
  await mkdir(dir,{recursive:true});
  const log=join(dir,'large.jsonl');
  const item=(type:string,payload:unknown)=>JSON.stringify({type,payload,timestamp:'2026-12-14T00:00:00Z'})+'\n';
  const call=(name:string)=>item('response_item',{type:'function_call',name,call_id:name});
  const before=item('session_meta',{cwd:path})+'x'.repeat(8*1024*1024)+'\n'+call('unowned')+
    item('turn_context',{cwd:home})+call('unrelated')+item('turn_context',{cwd:path});
  await writeFile(log,before+call('most_recent'));
  const {events,notes}=await readSessionObservations(join(home,'.codex/sessions'),log,'codex',()=>true,cwd=>cwd===path);
  assert.deepEqual(events.map(e=>e.label),['most_recent']);
  assert.equal(events[0].evidence.byteOffset,Buffer.byteLength(before));
  assert.ok(notes.some(note=>note.includes('8 MiB')));
});

test('custom wrappers expose fixed hints and a reported exit, never their JS, arguments or proof of nested execution',async t=>{
  const {home,path}=await fixture(t);
  const dir=join(home,'.codex','sessions');
  await mkdir(dir,{recursive:true});
  const log=join(dir,'wrapped.jsonl');
  const item=(type:string,payload:unknown)=>JSON.stringify({type,payload,timestamp:'2026-12-14T00:00:00Z'})+'\n';
  const raw=JSON.stringify({chunk_id:'anonymous',exit_code:0,wall_time_seconds:1,output:'SENSITIVE_RESULT'});
  await writeFile(log,item('session_meta',{cwd:path})+
    item('response_item',{type:'custom_tool_call',name:'exec',call_id:'a',input:'tools.exec_command({cmd:"npm test --private ARGUMENT_VALUE"})'})+
    item('response_item',{type:'custom_tool_call_output',call_id:'a',output:[{text:'Output:'},{text:raw}]}));
  const result=await readSessionObservations(join(home,'.codex/sessions'),log,'codex',()=>true,cwd=>cwd===path);
  const [request,response]=result.events;
  assert.deepEqual(request.mentions,['npm test','셸 명령']);
  assert.equal(response.reportedExit,0);
  assert.equal(response.outcome,undefined);
  assert.equal(request.key,undefined);
  assert.doesNotMatch(JSON.stringify(result),/ARGUMENT_VALUE|SENSITIVE_RESULT|tools\.exec_command/);
});

test('credentials and conditional paragraph lists do not become unconditional validations',async t=>{
  const {home,path}=await fixture(t);
  await writeFile(join(path,'AGENTS.md'),[
    '# Checks','- Check PGPASSWORD=fixture_value','- Check _authToken=fixture_private',
    'If production:','','- Never run `npm test`.','- Run `npm run build`.','# Always','- Run `git status`.',
  ].join('\n'));
  const result=await readProjectRules(path,home,'codex');
  assert.doesNotMatch(JSON.stringify(result),/fixture_value|fixture_private/);
  assert.deepEqual(result.rules.filter(r=>r.key).map(r=>r.kind),['condition','condition','command']);
});

test('reads human-only, harness-specific rule files for the exact linked root', async t => {
  const { home, path, connect, rules } = await fixture(t);
  await mkdir(join(path, '.claude'));
  await mkdir(join(path, 'child'));
  await writeFile(join(home, '.codex', 'AGENTS.md'), [
    '# 운영 절차',
    '## 검증',
    '1. 변경 후 `npm test`를 실행한다.',
    '- 실패하면 보고한다.',
    '',
    '| 조건 | 명령 |',
    '| --- | --- |',
    '| 배포 전 | npm run typecheck |',
    '',
    '```sh',
    'git status',
    '```',
    '',
    '## 개인 정보',
    '- 사용자 전화는 010-1234-5678로 확인한다.',
  ].join('\n'));
  await writeFile(join(home, '.codex', 'AGENTS.override.md'), '# Rules\n- Always review the patch.\n');
  await writeFile(join(home, '.claude', 'CLAUDE.md'), 'Review workflow\n===============\n- Check warnings first.\n');
  await writeFile(join(path, '.claude', 'CLAUDE.md'), '## Rules\n- Never commit without approval.\n');
  await writeFile(join(path, 'CLAUDE.md'), '# Project rules\n3. Run `yarn test --watch`.\n');
  await writeFile(join(path, 'PROJECT.md'), '# Notes\nThis project is blue.\n');
  await writeFile(join(path, 'AGENTS.override.md'), '## 검증 프로세스\n- 알림 확인\n- API_KEY=synthetic_secret_value\n');
  const outside = join(home, 'outside.md');
  await writeFile(outside, '# Rules\n1. Always expose synthetic outside content.\n');
  await symlink(outside, join(path, 'AGENTS.md'));
  await symlink(path, join(home, 'alias'));
  await connect(path);

  assert.equal((await rules(path, 'codex', undefined, false)).status, 403);
  assert.equal((await rules(path, 'other')).status, 400);
  assert.equal((await rules(path, 'codex', '')).status, 400);
  for (const candidate of [path + '/', join(path, 'child'), join(home, 'alias'), join(home, '.codex')]) {
    assert.equal((await rules(candidate, 'codex')).status, 404);
  }

  const codexResponse = await rules(path, 'codex');
  assert.equal(codexResponse.status, 200);
  const codex: ProjectRules = codexResponse.data;
  assert.deepEqual(codex.sources.map(source => source.id), [
    'global:.codex/AGENTS.md', 'global:.codex/AGENTS.override.md', 'project:AGENTS.override.md', 'project:PROJECT.md',
  ]);
  assert.ok(codex.sources.every(source => /^sha256:[a-f0-9]{64}$/.test(source.version)));
  assert.equal(codex.sources[0].label, '~/.codex/AGENTS.md');
  assert.deepEqual(codex.rules.filter(rule => rule.key).map(({ line, kind, key, section }) => ({ line, kind, key, section })), [
    { line: 3, kind: 'command', key: 'command:npm test', section: '검증' },
    { line: 8, kind: 'condition', key: 'command:npm run typecheck', section: '검증' },
    { line: 11, kind: 'command', key: 'command:git status', section: '검증' },
  ]);
  assert.ok(codex.rules.some(rule => rule.line === 4 && rule.kind === 'condition'));
  assert.ok(codex.rules.some(rule => rule.source === 'project:AGENTS.override.md' && rule.text === '알림 확인'));
  assert.ok(codex.notes.some(note => note.includes('AGENTS.md은(는) 링크')));
  assert.deepEqual(codex.events, []);
  assert.doesNotMatch(JSON.stringify(codex), /synthetic outside content|synthetic_secret_value|010-1234-5678|.claude\/CLAUDE/);

  const claude: ProjectRules = (await rules(path, 'claude')).data;
  assert.deepEqual(claude.sources.map(source => source.id), [
    'global:.claude/CLAUDE.md', 'project:CLAUDE.md', 'project:.claude/CLAUDE.md', 'project:PROJECT.md',
  ]);
  assert.equal(claude.rules.find(rule => rule.source === 'global:.claude/CLAUDE.md')?.section, 'Review workflow');
  assert.equal(claude.rules.find(rule => rule.source === 'project:CLAUDE.md')?.kind, 'step');
  assert.ok(claude.rules.every(rule => rule.key === undefined));
  const oldVersion = codex.sources[1].version;
  await appendFile(join(home, '.codex', 'AGENTS.override.md'), '- Do not deploy.\n');
  const changed: ProjectRules = (await rules(path, 'codex')).data;
  assert.notEqual(changed.sources[1].version, oldVersion);
});

test('reports absent project rules and declines linked, oversized and binary documents', async t => {
  const { home, path, connect, rules } = await fixture(t);
  await writeFile(join(home, '.codex', 'AGENTS.md'), '# Rules\n- Always check changes.\n');
  await writeFile(join(path, 'PROJECT.md'), Buffer.from('before\0after'));
  await writeFile(join(path, 'AGENTS.md'), 'x'.repeat(128 * 1024 + 1));
  await link(join(path, 'PROJECT.md'), join(path, 'AGENTS.override.md'));
  await connect(path);
  const codex: ProjectRules = (await rules(path, 'codex')).data;
  assert.deepEqual(codex.sources.map(source => source.id), ['global:.codex/AGENTS.md']);
  assert.ok(codex.notes.some(note => note.includes('프로젝트 규칙 문서에서 읽은 소스가 없습니다')));
  assert.ok(codex.notes.some(note => note.includes('AGENTS.override.md')));
  await writeFile(join(path, 'CLAUDE.md'), '# Notes\nThe project is blue.\n');
  const claude: ProjectRules = (await rules(path, 'claude')).data;
  assert.ok(claude.notes.some(note => note.includes('전역 규칙 문서에서 읽은 소스가 없습니다')));
  assert.ok(claude.notes.some(note => note.includes('프로젝트 문서에서 표시할 운영 규칙 후보를 찾지 못했습니다')));
  assert.deepEqual(claude.rules, []);
});

test('reads configured harness homes without exposing their paths', async t => {
  const { home, path } = await fixture(t);
  const config = join(home, 'synthetic-custom-config');
  await mkdir(config);
  await writeFile(join(home, '.codex', 'AGENTS.md'), '# Rules\n- Always check changes.\n');
  await writeFile(join(config, 'AGENTS.md'), '# Rules\n- Never run `git status`.\n');
  await writeFile(join(config, 'CLAUDE.md'), '# Rules\n- Always run `npm test`.\n');
  const codex = await readProjectRules(path, home, 'codex', config);
  const claude = await readProjectRules(path, home, 'claude', config);
  assert.deepEqual(codex.sources.map(source => source.label), ['$CODEX_HOME/AGENTS.md']);
  assert.deepEqual(claude.sources.map(source => source.label), ['$CLAUDE_CONFIG_DIR/CLAUDE.md']);
  assert.deepEqual(codex.rules.map(rule => rule.key), ['command:git status']);
  assert.deepEqual(claude.rules.map(rule => rule.key), ['command:npm test']);
  assert.doesNotMatch(JSON.stringify({ codex, claude }), /synthetic-custom-config/);
});

test('binds observed calls and outcomes to the selected activity, harness, and project', async t => {
  const { home, path, request, connect, rules } = await fixture(t);
  const other = join(path, 'nested');
  await mkdir(other);
  const codex = join(home, '.codex/sessions/2026/12/14');
  const claude = join(home, '.claude/projects', path.replace(/[^a-zA-Z0-9]/g, '-'));
  await mkdir(codex, { recursive: true });
  await mkdir(claude, { recursive: true });
  const timestamp = '2026-12-14T09:00:01Z';
  const item = (type: string, payload: object) => ({ timestamp, type, payload });
  const marker = (type: string) => item('event_msg', { type });
  const context = (cwd: string) => item('turn_context', { cwd });
  const call = (name: string, call_id: string, cmd: string, workdir?: string) =>
    item('response_item', { type: 'function_call', name, call_id, arguments: JSON.stringify({ cmd, workdir }) });
  const result = (call_id: string, extra: object) =>
    item('response_item', { type: 'function_call_output', call_id, ...extra });
  const header = 'Chunk ID: 544bb5\nWall time: 0.002 seconds\nProcess exited with code 0\nFinal output:\n';
  const jsonl = (records: object[]) => records.map(value => JSON.stringify(value)).join('\n') + '\n';
  await writeFile(join(codex, 'rollout-fixture.jsonl'), jsonl([
    item('session_meta', { cwd: path, private: 'secret-title' }),
    marker('task_started'), context(path),
    call('exec_command', 'synthetic-call-secret', 'npm test'),
    result('synthetic-call-secret', { output: header + 'secret-console-output' }),
    call('exec_command', 'with-arguments', 'npm test --workspace secret-workspace'),
    item('event_msg', { type: 'exec_command_end', call_id: 'with-arguments', exit_code: 3 }),
    result('with-arguments', { output: 'duplicate record' }),
    call('exec_command', 'composite', 'npm test && printf secret-shell-text'),
    result('composite', { output: 'Unstructured output\nProcess exited with code 0\nsecret-console-output' }),
    call('exec_command', 'wrong-workdir', 'git status', other),
    call('Read', 'before-project-change', 'pytest'),
    marker('task_started'),
    call('unexpected_missing_context', 'missing-context', 'git status'),
    context(other),
    result('before-project-change', { exit_code: 0 }),
    call('outside_project_tool', 'outside', 'git status'),
    marker('task_complete'),
    marker('task_started'), context(path),
    result('outside', { exit_code: 0 }),
    marker('task_complete'),
  ]));
  const claudeCall = (cwd: string, id: string, name: string, command: string) => ({
    timestamp, cwd, type: 'assistant', sessionId: 'fixture',
    message: { content: [{ type: 'tool_use', id, name, input: { command, private: 'secret-tool-input' } }] },
  });
  const claudeResult = (cwd: string, id: string, is_error?: boolean) => ({
    timestamp, cwd, type: 'user', sessionId: 'fixture',
    message: { content: [{ type: 'tool_result', tool_use_id: id, is_error, content: 'secret-tool-result' }] },
  });
  await writeFile(join(claude, 'fixture.jsonl'), jsonl([
    claudeCall(path, 'claude-secret-id', 'Bash', 'npm run typecheck'),
    claudeResult(path, 'claude-secret-id', false),
    claudeCall(path, 'claude-failure', 'mcp__fixture__operation', 'git diff'),
    claudeResult(path, 'claude-failure', true),
    claudeCall(path, 'claude-unknown', 'Grep', 'git status'),
    claudeResult(path, 'claude-unknown'),
    claudeCall(other, 'other-result-id', 'other_claude_tool', 'git status'),
    claudeResult(path, 'other-result-id', false),
    claudeCall(path, 'wrong-project-result', 'Read', 'git status'),
    claudeResult(other, 'wrong-project-result', false),
    claudeResult(path, 'wrong-project-result', false),
  ]));
  await connect(path);
  await connect(other);

  type ActivityProject = { path: string; activity: { id: string; harness: string; count: number }[] };
  let projects: ActivityProject[] = [];
  for (let tries = 0; tries < 150; tries++) {
    projects = (await request('projects')).data.projects;
    if (projects.find(project => project.path === path)?.activity.length === 2 &&
      projects.find(project => project.path === other)?.activity.length === 2) break;
    await delay(20);
  }
  const activity = (project: string, harness: string) => projects.find(item => item.path === project)?.activity.find(row => row.harness === harness)?.id;
  const codexId = activity(path, 'codex');
  const claudeId = activity(path, 'claude');
  assert.ok(codexId && claudeId && activity(other, 'codex'));
  assert.equal((await rules(other, 'codex', codexId)).status, 404);
  assert.equal((await rules(path, 'codex', claudeId)).status, 404);
  assert.equal((await rules(path, 'codex', '1'.repeat(64))).status, 404);

  const codexRules: ProjectRules = (await rules(path, 'codex', codexId)).data;
  const codexCalls = codexRules.events.filter(event => event.kind === 'call');
  const codexResults = codexRules.events.filter(event => event.kind === 'result');
  assert.deepEqual(codexCalls.map(event => [event.label, event.key, event.exact]), [
    ['exec_command', 'command:npm test', true],
    ['exec_command', 'command:npm test', undefined],
    ['exec_command', undefined, undefined],
    ['Read', undefined, undefined],
  ]);
  assert.deepEqual(codexResults.map(event => [event.callId, event.key, event.exact, event.outcome, event.evidence]), [
    [codexCalls[0].callId, 'command:npm test', true, 'success', { line: 5, record: 'response_item.function_call_output.output.exit_code' }],
    [codexCalls[1].callId, 'command:npm test', undefined, 'failure', { line: 7, record: 'event_msg.exec_command_end.exit_code' }],
    [codexCalls[2].callId, undefined, undefined, undefined, { line: 10, record: 'response_item.function_call_output' }],
  ]);
  assert.ok(codexRules.notes.some(note => note.includes('작업 폴더')));
  assert.ok(codexRules.events.every(event => event.at === '2026-12-14T09:00:01.000Z'));
  assert.doesNotMatch(JSON.stringify(codexRules), /secret-|outside_project|unexpected_missing_context|wrong-workdir|before-project-change/);

  const claudeRules: ProjectRules = (await rules(path, 'claude', claudeId)).data;
  const claudeCalls = claudeRules.events.filter(event => event.kind === 'call');
  assert.deepEqual(claudeCalls.map(event => [event.label, event.key, event.exact]), [
    ['Bash', 'command:npm run typecheck', true],
    ['mcp__fixture__operation', undefined, undefined],
    ['Grep', undefined, undefined],
    ['Read', undefined, undefined],
  ]);
  assert.deepEqual(claudeRules.events.filter(event => event.kind === 'result').map(event => [event.callId, event.outcome, event.evidence.record]), [
    [claudeCalls[0].callId, undefined, 'user.tool_result'],
    [claudeCalls[1].callId, 'failure', 'user.tool_result.is_error'],
    [claudeCalls[2].callId, undefined, 'user.tool_result'],
  ]);
  assert.doesNotMatch(JSON.stringify(claudeRules), /secret-|other_claude_tool|wrong-project-result/);

  const rollout = join(codex, 'rollout-fixture.jsonl');
  await rename(rollout, rollout + '.old');
  await writeFile(rollout, jsonl([item('session_meta', { cwd: path }), call('replacement_tool', 'different', 'git status')]));
  const missingLog: ProjectRules = (await rules(path, 'codex', codexId)).data;
  assert.deepEqual(missingLog.events, []);
  assert.ok(missingLog.notes.some(note => note.includes('일치하는 세션 로그')));
});

test('omits whole credential rows, headings, and commands and preserves condition scopes and ordinals', async t => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'anthill-rule-scrub-')));
  t.after(() => rm(home, { recursive: true, force: true }));
  const path = join(home, 'project');
  await mkdir(path);
  const lines = [
    '# Rules',
    '- Use DB_PASSWORD=synthetic_value before running tests.',
    '- Use **TEAM_CLIENT_SECRET** = synthetic_bold_value.',
    '- Use [DB_PASSWORD=synthetic_filename.md](docs/another.md).',
    '## DB_PASSWORD=synthetic_heading',
    '- Always run `npm test` to test suppressed section.',
    '## Rules',
    '| Variable | Value |',
    '| --- | --- |',
    '| AWS_SESSION_TOKEN | **synthetic_table_value** |',
    '| public mode | preview |',
    '',
    '| DB_PASSWORD | Action |',
    '| --- | --- |',
    '| synthetic_header_value | Run tests |',
    '',
    '```sh',
    'npm test --api-key synthetic_cli_arg',
    'git status # MY_AUTH_TOKEN=synthetic_code_value',
    'npm test \\',
    '  --password synthetic_continuation',
    'git log',
    '```',
    '```sh DB_PASSWORD=synthetic_fence',
    'npm run lint',
    '```',
    '- Run curl -u example:synthetic_basic_auth.',
    '- Use `curl -H "X-Custom-Token: synthetic_header_arg"`.',
    '- Run `npm test` with AUTHORIZATION_HEADER=synthetic_prefixed_header.',
    '## If production',
    '7. Run `npm test`.',
    '### Verification',
    '```sh',
    'git status',
    '```',
    '## Rules',
    '- **When staging**:',
    '  - Check the service.',
    '    3) Run `npm run typecheck`.',
    '  ```sh',
    '  git diff',
    '  ```',
    '12. Run `npm run build`.',
    '0) Run `yarn test`.',
    '- Run `git status` <!-- DB_PASSWORD=synthetic_comment -->',
    '- Run `ssh -i synthetic_identity_file example`.',
    '## DB_PASSWORD',
    '- Run `npm test` to check synthetic_subtree.',
  ];
  await writeFile(join(path, 'AGENTS.md'), lines.join('\n'));
  const result = await readProjectRules(path, home, 'codex');
  assert.doesNotMatch(JSON.stringify(result), /synthetic_|DB_PASSWORD|TEAM_CLIENT_SECRET|AWS_SESSION_TOKEN|suppressed section/);
  assert.ok(result.notes.some(note => note.includes('민감')));
  assert.deepEqual(result.rules.filter(rule => rule.key).map(rule => [rule.line, rule.key, rule.kind, rule.ordinal]), [
    [22, 'command:git log', 'command', undefined],
    [31, 'command:npm test', 'condition', 7],
    [34, 'command:git status', 'condition', undefined],
    [39, 'command:npm run typecheck', 'condition', 3],
    [41, 'command:git diff', 'condition', undefined],
    [43, 'command:npm run build', 'command', 12],
    [44, 'command:yarn test', 'command', 0],
  ]);
});

test('prefers exit evidence, merges late shell results, and leaves contradictory exits unknown', async t => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'anthill-rule-exits-')));
  t.after(() => rm(home, { recursive: true, force: true }));
  const codexRoot = join(home, '.codex/sessions/2026/12/14');
  const claudeRoot = join(home, '.claude/projects/synthetic');
  await mkdir(codexRoot, { recursive: true });
  await mkdir(claudeRoot, { recursive: true });
  const project = join(home, 'project');
  const codex = join(codexRoot, 'fixture.jsonl');
  const claude = join(claudeRoot, 'fixture.jsonl');
  const timestamp = '2026-12-14T09:00:00Z';
  const item = (type: string, payload: object) => ({ timestamp, type, payload });
  const call = (call_id: string) =>
    item('response_item', { type: 'function_call', name: 'exec_command', call_id, arguments: '{"cmd":"npm test"}' });
  const reply = (call_id: string, extra: object) =>
    item('response_item', { type: 'function_call_output', call_id, ...extra });
  const ended = (call_id: string, exit_code: number) => item('event_msg', { type: 'exec_command_end', call_id, exit_code });
  const header = (code: number) => 'Chunk ID: a2\nWall time: 0.1 seconds\nProcess exited with code ' + code + '\nOutput:\nsynthetic_output';
  const jsonl = (records: object[]) => records.map(value => JSON.stringify(value)).join('\n') + '\n';

  await writeFile(codex, jsonl([
    item('session_meta', { cwd: project }),
    call('wrapper-wins'), reply('wrapper-wins', { is_error: false, output: header(1) }),
    call('boolean-only'), reply('boolean-only', { is_error: false }),
    call('late-result'), reply('late-result', { is_error: false }),
    call('record-conflict'), reply('record-conflict', { output: header(0) }), ended('record-conflict', 1),
    call('field-conflict'), reply('field-conflict', { output: header(1), exit_code: 0 }),
    call('final-then-output'), ended('final-then-output', 0), reply('final-then-output', { output: header(1) }),
    item('event_msg', { type: 'task_complete' }),
    ended('late-result', 0),
    item('event_msg', { type: 'task_started' }),
    ended('boolean-only', 0),
  ]));
  const obs = await readSessionObservations(join(home, '.codex/sessions'), codex, 'codex', () => true, cwd => cwd === project);
  const codexCalls = obs.events.filter(event => event.kind === 'call');
  const codexResults = obs.events.filter(event => event.kind === 'result');
  assert.equal(codexCalls.length, 6);
  assert.equal(codexResults.length, 6);
  assert.deepEqual(codexCalls.map(callEvent => {
    const result = codexResults.find(event => event.callId === callEvent.callId);
    return [result?.outcome, result?.evidence.record];
  }), [
    ['failure', 'response_item.function_call_output.output.exit_code'],
    [undefined, 'response_item.function_call_output'],
    ['success', 'event_msg.exec_command_end.exit_code'],
    [undefined, 'event_msg.exec_command_end.exit_code'],
    [undefined, 'response_item.function_call_output.exit_code'],
    [undefined, 'response_item.function_call_output.output.exit_code'],
  ]);
  assert.ok(obs.notes.some(note => note.includes('상충')));
  assert.doesNotMatch(JSON.stringify(obs), /synthetic_output|wrapper-wins|late-result/);

  const claudeCall = (id: string, name: string) => ({
    timestamp, cwd: project, type: 'assistant',
    message: { content: [{ type: 'tool_use', name, id, input: { command: 'npm test' } }] },
  });
  const block = (id: string, is_error: boolean, exitCode?: number) => ({
    type: 'tool_result', tool_use_id: id, is_error, exitCode, content: 'synthetic_output',
  });
  const claudeReply = (content: object[], exitCode?: number) => ({
    timestamp, cwd: project, type: 'user', message: { content }, toolUseResult: { exitCode },
  });
  await writeFile(claude, jsonl([
    claudeCall('bash-only', 'Bash'), claudeReply([block('bash-only', false)]),
    claudeCall('bash-exit', 'Bash'), claudeReply([block('bash-exit', false)], 1),
    claudeCall('read-success', 'Read'), claudeReply([block('read-success', false)]),
    claudeCall('bash-batch-one', 'Bash'), claudeCall('bash-batch-two', 'Bash'),
    claudeReply([block('bash-batch-one', false), block('bash-batch-two', true)], 0),
    claudeCall('bash-conflict', 'Bash'), claudeReply([block('bash-conflict', false, 0)], 1),
  ]));
  const claudeObs = await readSessionObservations(join(home, '.claude/projects'), claude, 'claude', () => true, cwd => cwd === project);
  assert.deepEqual(claudeObs.events.filter(event => event.kind === 'result').map(event => [event.outcome, event.evidence.record]), [
    [undefined, 'user.tool_result'],
    ['failure', 'user.tool_result.toolUseResult.exitCode'],
    ['success', 'user.tool_result.is_error'],
    [undefined, 'user.tool_result'],
    ['failure', 'user.tool_result.is_error'],
    [undefined, 'user.tool_result.exitCode'],
  ]);
  assert.ok(claudeObs.notes.some(note => note.includes('상충')));
  assert.doesNotMatch(JSON.stringify(claudeObs), /synthetic_output|bash-batch-one/);
});
