import { confirmedFetch, fakeTouch } from './confirm.fixture.ts';
import { fakeProxy, seed } from './seed.fixture.ts';
import { demoContactFlow } from '../../core/src/sample.fixture.ts';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { setTimeout as pause } from 'node:timers/promises';
import { test, type TestContext } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import WebSocket from 'ws';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { ResourceUpdatedNotificationSchema } from '@modelcontextprotocol/sdk/types.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { appLocales, tr, boardCaptions, type BrainTurn, type FlowDoc, type RunDetail, type ServerMsg, type StepPacket } from '@aflow/core';
import { createApp } from './app.ts';
import { Store } from './store.ts';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Runs } from '../../web/src/Runs.tsx';
import { makeApi } from '../../web/src/api.ts';

async function fixture(t: TestContext, setup?: (folder: string) => Promise<Parameters<typeof createApp>[0]>) {
  const dataDir = await mkdtemp(join(tmpdir(), 'aflow-test-'));
  const options = await setup?.(dataDir);
  seed(dataDir);
  let currentTime = Date.now();
  const open = () => createApp({ touch: fakeTouch, listModels: async () => [], ...options, dataDir, humanToken: 'test-token', now: () => currentTime });
  let app = open();
  t.after(async () => {
    await app.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  let origin = await app.listen(0, '127.0.0.1');
  return {
    get origin() { return origin; },
    dataDir,
    advance: (ms: number) => { currentTime += ms; },
    restart: async (samePort = false) => {
      await app.close();
      app = open();
      origin = await app.listen(samePort ? Number(new URL(origin).port) : 0, '127.0.0.1');
    },
    async request(path: string, body?: unknown, human = false, method = body === undefined ? 'GET' : 'POST') {
      const headers: Record<string, string> = { 'x-actor': encodeURIComponent('테스트') };
      if (body !== undefined) headers['content-type'] = 'application/json';
      if (human) headers['x-human-token'] = 'test-token';
      const res = await confirmedFetch(origin + '/api' + path, { method, headers, body: JSON.stringify(body) });
      return { status: res.status, json: await res.json() };
    },
  };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;

test('모델 API는 OpenCodex 목록을 캐시하고 연결이 끊기면 Codex 자체 목록을 준다', async (t) => {
  let calls = 0;
  const proxy = createServer((request, response) => {
    assert.equal(request.url, '/v1/models');
    calls++;
    response.end(JSON.stringify({ data: [{ id: 'gpt-6.1-terra' }, { id: 'gpt-6.2-astra--fast' }] }));
  });
  proxy.listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  t.after(() => proxy.close());
  const address = proxy.address() as { port: number };
  const f = await fixture(t, async () => ({
    openCodexUrl: `http://127.0.0.1:${address.port}/v1`,
    executables: { codex: process.execPath, grok: process.execPath },
    listModels: async (agent) => agent === 'codex' ? [{ id: 'gpt-own', label: 'GPT own' }] : [{ id: 'grok-own', label: 'grok-own' }],
  }));
  const first = await f.request('/models');
  assert.equal(first.status, 200);
  const { installed, ...codex } = first.json.harnesses.codex;
  assert.equal(typeof installed, 'boolean');
  assert.deepEqual(codex, {
    source: 'opencodex',
    models: [{ id: 'gpt-6.1-terra', label: 'gpt-6.1-terra' }, { id: 'gpt-6.2-astra--fast', label: 'gpt-6.2-astra--fast' }],
  });
  assert.ok(first.json.harnesses.claude.models.some((model: { id: string }) => model.id === 'sonnet'));
  assert.ok(first.json.efforts.includes('low'));
  await f.request('/models');
  assert.equal(calls, 1);
  await new Promise<void>((resolve) => proxy.close(() => resolve()));
  f.advance(5001);
  const alone = (await f.request('/models')).json;
  assert.deepEqual(alone.harnesses.codex, { source: 'cli', models: [{ id: 'gpt-own', label: 'GPT own' }], installed });
  assert.deepEqual([alone.gateway, alone.harnesses.grok.models[0].id], ['opencodex', 'grok-own']);
});

test('어시스턴트 설정은 사람 토큰을 요구하고 재시작 뒤 요청 기본값으로 사용된다', async (t) => {
  const f = await fixture(t, async (folder) => ({ openCodexUrl: 'http://127.0.0.1:1/v1', executables: { codex: process.execPath, claude: join(folder, 'none') } }));
  const assistant = { agent: 'manual', model: 'assigned-model', effort: 'low' };
  assert.equal((await f.request('/settings', { assistant }, false, 'PUT')).status, 403);
  assert.equal((await f.request('/settings', { assistant }, true, 'PUT')).status, 200);
  await f.restart();
  assert.deepEqual((await f.request('/settings')).json.assistant, assistant);
  assert.equal((await f.request('/settings')).json.imageEngine, 'codex');
  const composer = { agent: 'claude', model: 'opus', effort: 'high' };
  assert.equal((await f.request('/settings', { imageEngine: 'dall-e' }, true, 'PUT')).status, 400);
  assert.equal((await f.request('/settings', { composer, imageEngine: 'grok' }, true, 'PUT')).status, 200);
  const { favorites, ...kept } = (await f.request('/settings')).json;
  assert.deepEqual([favorites, kept], [undefined, { assistant, composer, imageEngine: 'grok', mentions: { Codex: { model: null, effort: null }, Claude: { model: 'opus', effort: null }, Grok: { model: null, effort: null } }, worker: 'codex', gateway: 'opencodex' }]);
  const path = '/flows/f_sample/assistant';
  assert.equal((await f.request(path, { body: 'CLI 재정의', agent: 'codex' })).status, 403);
  const request = await f.request(path, { body: '기본 설정으로 응답' });
  assert.equal(request.status, 200);
  assert.equal(request.json.messages[1].agent, 'manual');
  assert.equal(request.json.messages[1].model, 'assigned-model');
  assert.equal(request.json.messages[1].effort, 'low');
  await f.request(path + '/cancel', {});
  const override = await f.request(path, { body: '요청별 설정으로 응답', model: 'other', effort: null });
  assert.equal(override.json.messages[1].model, 'other');
  assert.equal(override.json.messages[1].effort, null);
});

test('수동 요청 대기는 시간 안에 요청이 없으면 빈 배열을 반환한다', async (t) => {
  const f = await fixture(t);
  assert.equal((await f.request('/assistant/pending?wait=601')).status, 400);
  const started = performance.now();
  assert.deepEqual(await f.request('/assistant/pending?wait=1'), { status: 200, json: { requests: [] } });
  assert.ok(performance.now() - started >= 950);
});

test('스킬 API는 프로젝트 링크를 따라가고 수동 단계 패킷에 스킬 경로와 모델을 전달한다', async (t) => {
  const skillName = 'aflow-fixture-runner';
  const f = await fixture(t, async (folder) => {
    const skills = join(folder, '.agents', 'skills');
    const target = join(folder, 'skill-target');
    await mkdir(skills, { recursive: true });
    await mkdir(target);
    await writeFile(join(target, 'SKILL.md'), `---\nname: ${skillName}\ndescription: >-\n  모델 실행을\n  확인한다.\n---\n# Skill\n`);
    await symlink(target, join(skills, 'linked'), 'dir');
    return { projectDir: folder };
  });
  const skillPath = join(f.dataDir, '.agents', 'skills', 'linked', 'SKILL.md');
  const listed = await f.request('/skills');
  assert.equal(listed.status, 200);
  assert.deepEqual(listed.json.skills.find((skill: { name: string }) => skill.name === skillName), {
    name: skillName, description: '모델 실행을 확인한다.', path: skillPath, source: 'project',
  });
  const system = join(f.dataDir, '.agents', 'skills', '.system', 'sample');
  await mkdir(system, { recursive: true });
  await writeFile(join(system, 'SKILL.md'), `---\nname: ${skillName}\ndescription: "같은 이름의 스킬"\n---\n`);
  const projectCopies = (result: Awaited<ReturnType<Fixture['request']>>) => result.json.skills
    .filter((skill: { name: string; source: string }) => skill.name === skillName && skill.source === 'project');
  assert.equal(projectCopies(await f.request('/skills')).length, 1);
  f.advance(30_001);
  assert.equal(projectCopies(await f.request('/skills')).length, 2);
  const edit = await f.request('/flows/f_sample/ops', { ops: [
    { op: 'node.update', id: 'check_contact', set: { agent: 'manual', model: 'sonnet', effort: 'low', skills: [skillName, 'aflow-missing-test-skill'] } },
  ] });
  assert.equal(edit.status, 200);
  const packet = await next(f, await contactRun(f));
  assert.equal(packet.model, 'sonnet');
  assert.equal(packet.effort, 'low');
  assert.deepEqual(packet.skills, [{ name: skillName, path: skillPath }]);
  assert.deepEqual(packet.missing_skills, ['aflow-missing-test-skill']);
});

async function contactRun(f: Fixture) {
  const created = await f.request('/flows/f_sample/runs', { inputs: { person: 'Kim' } });
  assert.equal(created.status, 200);
  return (created.json.run as RunDetail).run.id;
}

async function next(f: Fixture, rid: string): Promise<StepPacket> {
  const res = await f.request(`/runs/${rid}/next`, { agent: 'codex' });
  assert.equal(res.status, 200);
  assert.ok(res.json.packet);
  return res.json.packet;
}

function submit(f: Fixture, packet: StepPacket, output: unknown, id: string = randomUUID()) {
  return f.request(`/runs/${packet.run_id}/steps/${packet.node_id}/submit`, {
    lease_token: packet.lease_token, submission_id: id, output,
  });
}

async function atApproval(f: Fixture) {
  const rid = await contactRun(f);
  const check = await next(f, rid);
  assert.equal(check.node_id, 'check_contact');
  const { json } = await submit(f, check, { found: false });
  assert.equal(json.run.steps.find((step: { node_id: string }) => step.node_id === 'has_contact').outcome, 'false');
  const read = await next(f, rid);
  assert.equal(read.node_id, 'read_card');
  const response = await submit(f, read, { contact: { name: 'Kim' } });
  assert.equal(response.json.run.run.status, 'waiting');
  return { rid, approval: response.json.run.approvals[0] };
}

test('예제 승인 경로는 두 승인을 거쳐 echo를 실행한다', async (t) => {
  const f = await fixture(t);
  const { rid, approval } = await atApproval(f);
  const approve = await f.request(`/runs/${rid}/approvals/approve/decide`, {
    decision: 'approved', visit: approval.visit, args_hash: approval.args_hash,
  }, true);
  const taskApproval = approve.json.run.approvals.find((a: {node_id: string}) => a.node_id === 'register');
  assert.ok(isAbsolute(taskApproval.args.argv[0]));
  assert.match(taskApproval.args.argv[0], /\/echo$/);
  assert.deepEqual(taskApproval.args.argv.slice(1), ['register', '{"name":"Kim"}']);
  assert.ok(isAbsolute(taskApproval.args.cwd));
  const task = await f.request(`/runs/${rid}/approvals/register/decide`, {
    decision: 'approved', visit: taskApproval.visit, args_hash: taskApproval.args_hash,
  }, true);
  assert.equal(task.status, 200);
  let detail: RunDetail = task.json.run;
  for (let i = 0; i < 50 && detail.run.status !== 'completed'; i++) {
    await pause(20);
    detail = (await f.request(`/runs/${rid}`)).json.run;
  }
  assert.equal(detail.run.status, 'completed');
  assert.deepEqual(detail.steps.find((step) => step.node_id === 'register')?.output, {
    stdout: 'register {"name":"Kim"}\n', stderr: '', code: 0,
  });
  assert.ok(detail.events.some((event) => event.type === 'effect_reserved'));
  assert.ok(detail.events.some((event) => event.type === 'effect_done'));
});

test('예제 거절 경로는 register 없이 끝나며 승인 토큰과 해시를 검사한다', async (t) => {
  const f = await fixture(t);
  const { rid, approval } = await atApproval(f);
  const path = `/runs/${rid}/approvals/approve/decide`;
  assert.equal((await f.request(path, { decision: 'rejected', visit: approval.visit, args_hash: approval.args_hash })).status, 403);
  assert.equal((await f.request(path, { decision: 'rejected', visit: approval.visit, args_hash: 'wrong' }, true)).status, 409);
  assert.equal((await f.request(path, { decision: 'rejected', args_hash: approval.args_hash }, true)).status, 400);
  const rejected = await f.request(path, { decision: 'rejected', visit: approval.visit, args_hash: approval.args_hash }, true);
  const detail: RunDetail = rejected.json.run;
  assert.equal(detail.run.status, 'completed');
  assert.equal(detail.steps.some((s) => s.node_id === 'register'), false);
});

test('만료 임대는 회수하며 같은 제출 ID의 판정은 재시작 후에도 유지한다', async (t) => {
  const f = await fixture(t);
  const rid = await contactRun(f);
  const first = await next(f, rid);
  f.advance(901_000);
  const second = await next(f, rid);
  assert.notEqual(first.lease_token, second.lease_token);
  assert.equal((await submit(f, first, { found: true })).status, 409);
  const invalid = await submit(f, second, { found: 'true' }, 'invalid');
  assert.equal(invalid.json.accepted, false);
  const acceptedId = randomUUID();
  const accepted = await submit(f, second, { found: true }, acceptedId);
  assert.equal(accepted.json.accepted, true);
  assert.equal(accepted.json.run.steps.find((s: {node_id: string}) => s.node_id === 'check_contact').attempt, 1);
  await f.restart();
  const retry = await submit(f, second, { found: false }, acceptedId);
  assert.equal(retry.json.accepted, true);
  assert.equal(retry.json.run.events.length, accepted.json.run.events.length);
  assert.equal((await submit(f, second, { found: true }, 'invalid')).json.reason, invalid.json.reason);
});

test('시작 시 reserved 외부 작업은 재실행하지 않고 확인 대기로 둔다', async (t) => {
  const f = await fixture(t);
  const { rid, approval } = await atApproval(f);
  await f.request(`/runs/${rid}/approvals/approve/decide`, {
    decision: 'approved', visit: approval.visit, args_hash: approval.args_hash,
  }, true);
  const db = new DatabaseSync(join(f.dataDir, 'aflow.db'));
  try {
    db.prepare('INSERT INTO effects VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      rid + ':register:1', rid, 'register', 1, 'reserved', null, new Date().toISOString(),
    );
  } finally {
    db.close();
  }
  await f.restart();
  const detail: RunDetail = (await f.request(`/runs/${rid}`)).json.run;
  assert.equal(detail.steps.find((s) => s.node_id === 'register')?.status, 'needs_check');
  assert.equal(detail.run.status, 'waiting');
  assert.ok(detail.events.some((event) => event.type === 'effect_unknown'));
  assert.equal((await f.request(`/runs/${rid}/steps/register/confirm`, { result: 'done', visit: 1, note: '확인' }, true))
    .json.run.run.status, 'completed');
});

test('스레드 제안은 최신 문서에 한 번만 적용하고 삭제 대상은 고아가 된다', async (t) => {
  const f = await fixture(t);
  const created = await f.request('/flows/f_sample/threads', { target_type: 'edge', target_id: 'e5', body: '수정 제안' });
  const thread = created.json.thread;
  assert.deepEqual(thread.anchor, { source: 'read_card', target: 'approve', quote: '' });
  const path = `/threads/${thread.id}`;
  assert.equal((await f.request(path + '/claim', { lease_s: 1 })).status, 200);
  assert.equal((await f.request(path + '/claim', {})).status, 409);
  f.advance(1_001);
  assert.equal((await f.request(path + '/claim', {})).status, 200);
  const ops = [{ op: 'node.update', id: 'read_card', set: { title: '수정' } }, { op: 'node.delete', id: 'approve' }];
  const proposed = await f.request(path + '/proposal', { ops, summary: '변경' });
  assert.equal(proposed.status, 200);
  const { proposal_id } = proposed.json.thread.proposal;
  assert.equal((await f.request('/flows/f_sample/ops', {
    base_rev: -1, ops: [{ op: 'flow.update', set: { title: '새 제목' } }],
  })).status, 200);
  const accept = await f.request(path + '/accept', { proposal_id, op_indexes: [0] }, true);
  assert.equal(accept.json.rev, 2);
  assert.equal((await f.request(path + '/accept', { proposal_id }, true)).status, 409);
  const log = await f.request('/flows/f_sample/oplog?since=1');
  assert.deepEqual(log.json.entries.map((e: {ops: unknown}) => e.ops), [[ops[0]]]);
  assert.equal((await f.request('/flows/f_sample/ops', { ops: [ops[1]] })).status, 200);
  assert.equal((await f.request('/flows/f_sample/threads')).json.threads[0].status, 'orphaned');
});

test('HTTP and WebSocket errors use the caller’s language without changing the board or other calls', async t => {
  const f = await fixture(t);
  const ws = new WebSocket(f.origin.replace('http:', 'ws:') + '/ws');
  t.after(() => ws.terminate());
  await once(ws, 'open');
  const send = async (message: unknown) => {
    const reply = once(ws, 'message');
    ws.send(JSON.stringify(message));
    return JSON.parse(String((await reply)[0]));
  };
  const { doc } = await send({ type: 'hello', flow_id: 'f_sample', actor: 'francine' });
  for (const locale of appLocales) {
    const denied = await send({ type:'ops', client_seq:4, locale, require_rev:doc.flow.rev+1,
      ops:[{ op:'flow.update', set:{ title:'Review {0}' } }] });
    assert.deepEqual(denied, { type:'ops_rejected', client_seq:4,
      error:tr(locale,'다른 창에서 보드가 바뀌었습니다. 최신 내용을 확인한 뒤 다시 적용하세요.') });
    if (locale !== 'ko') assert.doesNotMatch(denied.error, /[가-힣]/);
  }
  await Promise.all([...appLocales,'invalid'].map(async value => {
    const locale = value === 'invalid' ? 'ko' : value as typeof appLocales[number];
    const headers = { 'x-anthill-locale':value, 'content-type':'application/json' };
    const missing = await fetch(f.origin + '/api/bad-path', { headers });
    assert.equal(missing.status,404);
    assert.equal((await missing.json()).error,tr(locale,'API 주소를 찾을 수 없습니다.'));
    const bad = await fetch(f.origin + '/api/flows', { method:'POST', headers, body:'[]' });
    assert.equal(bad.status,400);
    assert.equal((await bad.json()).error,tr(locale,'{0}은(는) JSON 객체여야 합니다.',tr(locale,'요청 본문')));
  }));
  assert.deepEqual((await f.request('/flows/f_sample')).json.doc,doc);
});

test('웹소켓은 snapshot, 편집, presence, left를 동일 플로우에 전달한다', { timeout: 3000 }, async (t) => {
  const f = await fixture(t);
  async function connect(actor: string) {
    const ws = new WebSocket(f.origin.replace('http:', 'ws:') + '/ws');
    t.after(() => ws.terminate());
    await once(ws, 'open');
    const snapshot = receive(ws);
    ws.send(JSON.stringify({ type: 'hello', flow_id: 'f_sample', actor }));
    assert.equal((await snapshot).type, 'snapshot');
    return ws;
  }
  const receive = async (ws: WebSocket): Promise<ServerMsg> => {
    const [msg] = await once(ws, 'message');
    return JSON.parse(String(msg));
  };
  const first = await connect('first');
  const second = await connect('second');
  const ops = [{ op: 'flow.update', set: { title: 'WebSocket' } }];
  const fromFirst = receive(first);
  const fromSecond = receive(second);
  first.send(JSON.stringify({ type: 'ops', ops, client_seq: 4 }));
  assert.deepEqual(await fromFirst, { type: 'ops', ops, rev: 1, actor: 'first', client_seq: 4 });
  assert.deepEqual(await fromSecond, { type: 'ops', ops, rev: 1, actor: 'first', client_seq: 4 });
  const rejected = receive(second);
  second.send(JSON.stringify({type:'ops',client_seq:5,require_rev:0,ops:[{op:'flow.update',set:{title:'stale'}}]}));
  assert.equal((await rejected).type,'ops_rejected');
  const presence = receive(second);
  const { doc } = (await f.request('/flows/f_sample')).json;
  assert.equal(doc.flow.title,'WebSocket');
  assert.equal(doc.flow.rev,1);
  const edge = doc.edges[0];
  first.send(JSON.stringify({ type: 'presence', cursor: { x: 1, y: 2 }, selection: ['start', edge.id] }));
  assert.equal((await presence).type, 'presence');
  const active = await f.request('/presence?flow_id=f_sample');
  assert.equal(active.status, 200);
  assert.deepEqual(active.json.participants.find((p: { actor: string }) => p.actor === 'first'), {
    actor: 'first', flow_id: 'f_sample', flow_title: 'WebSocket', has_cursor: true,
    selection: [
      { kind: 'node', id: 'start', title: doc.nodes.find((node: { id: string }) => node.id === 'start').title },
      { kind: 'edge', id: edge.id, title: edge.label || edge.id },
    ],
  });
  const left = receive(second);
  first.close();
  assert.deepEqual(await left, { type: 'left', actor: 'first' });
  assert.deepEqual((await f.request('/presence')).json.participants.map((p: { actor: string }) => p.actor), ['second']);
});

test('형식이 잘못된 편집은 rev와 oplog를 갱신하지 않는다', async (t) => {
  const f = await fixture(t);
  const path = '/flows/f_sample';
  const res = await f.request(path + '/ops', { ops: [
    { op: 'flow.update', set: { title: '쓰면 안 되는 변경' } },
    { op: 'node.update', id: 'check_contact', set: { output_schema: { required: 7 } } },
  ] });
  assert.equal(res.status, 400);
  assert.equal((await f.request(path)).json.doc.flow.rev, 0);
  assert.deepEqual((await f.request(path + '/oplog')).json.entries, []);
});

test('편집 API는 포트와 선 유형의 형식을 검사하고 플로우 설정을 보존한다', async (t) => {
  const f = await fixture(t);
  const path = '/flows/f_sample';
  for (const op of [
    { op: 'node.update', id: 'check_contact', set: { outputs: { id: 'not-an-array' } } },
    { op: 'node.update', id: 'check_contact', set: { outputs: [null] } },
    { op: 'flow.update', set: { edge_types: { id: 'not-an-array' } } },
    { op: 'flow.update', set: { edge_types: [{ id: 'comment', name: '설명', description: '', style: {}, exec: 'false' }] } },
  ]) {
    assert.equal((await f.request(path + '/ops', { ops: [op] })).status, 400);
  }
  assert.equal((await f.request(path)).json.doc.flow.rev, 0);

  const type = { id: 'comment', name: '설명', description: '', style: {}, exec: false };
  assert.equal((await f.request(path + '/ops', { ops: [
    { op: 'flow.update', set: { theme: 'paper', edge_types: [type] } },
  ] })).status, 200);
  await f.restart();
  const { flow } = (await f.request(path)).json.doc;
  assert.equal(flow.theme, 'paper');
  assert.deepEqual(flow.edge_types, [type]);
  assert.equal((await f.request(path + '/ops', { ops: [
    { op: 'flow.update', set: { edge_types: null } },
  ] })).status, 200);
  assert.equal((await f.request(path)).json.doc.flow.edge_types, undefined);
});

test('플로우 생성 및 삭제와 정적 웹의 SPA fallback을 제공한다', async (t) => {
  const f = await fixture(t, async (dataDir) => {
    const webDir = join(dataDir, 'web');
    await mkdir(webDir);
    await writeFile(join(webDir, 'index.html'), '<main>편집기</main>');
    await writeFile(join(webDir, 'asset.js'), 'console.log(1)');
    return { webDir };
  });
  const html = await fetch(f.origin + '/editor/flow');
  assert.match(html.headers.get('content-type')!, /text\/html/);
  assert.equal(await html.text(), '<main>편집기</main>');
  const asset = await fetch(f.origin + '/asset.js');
  assert.equal(await asset.text(), 'console.log(1)');
  const { json } = await f.request('/flows', { title: '새 플로우' });
  assert.equal(json.doc.nodes.length, 2);
  assert.equal(json.doc.edges.length, 1);
  const path = '/flows/' + json.doc.flow.id;
  assert.equal((await f.request(path, undefined, false, 'DELETE')).status, 403);
  assert.equal((await f.request(path, undefined, true, 'DELETE')).json.ok, true);
  assert.equal((await f.request(path)).status, 404);
});

test('자동 실행은 고른 담당 에이전트만 두 CLI의 대역으로 수행한다', async (t) => {
  const agents = ['codex', 'claude'] as const;
  const f = await fixture(t, async (dataDir) => {
    const fake = join(dataDir, 'fake');
    await writeFile(fake, `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
const result = { found: false, note: 'fake' };
if (args[0] === 'exec') fs.writeFileSync(args[args.indexOf('-o') + 1], JSON.stringify(result));
else console.log(JSON.stringify({ structured_output: result }));
`, { mode: 0o755 });
    return { executables: Object.fromEntries(agents.map((agent) => [agent, fake])) };
  });
  for (const agent of agents) {
    await f.request('/flows/f_sample/ops', {
      ops: [{ op: 'node.update', id: 'check_contact', set: { agent } }],
    });
    const rid = await contactRun(f);
    const auto = `/runs/${rid}/auto`;
    assert.equal((await f.request(auto, { agents: [agent] })).status, 403);
    assert.deepEqual((await f.request(auto, { agents: [agent, 'manual'] }, true)).json, { started: true });
    const detail = await until(f, rid, (d) => d.steps.some((step) => step.node_id === 'read_card'));
    assert.equal(detail.steps.find((step) => step.node_id === 'check_contact')?.status, 'done');
    assert.equal(detail.steps.find((step) => step.node_id === 'read_card')?.status, 'ready');
  }
});

test('예전에 Antigravity가 맡은 노드는 그대로 남고, 실행하기 전에 다시 고르게 한다', async (t) => {
  const f = await fixture(t);
  const edit = await f.request('/flows/f_sample/ops', { ops: [{ op: 'node.update', id: 'check_contact', set: { agent: 'antigravity' } }] });
  assert.equal(edit.status, 200);
  assert.equal(edit.json.doc.nodes.find((node: { id: string }) => node.id === 'check_contact').agent, 'antigravity');
  const start = await f.request('/flows/f_sample/runs', { inputs: { person: '김하늘' } });
  assert.notEqual(start.status, 200);
  assert.ok(start.json.issues.some((issue: { code: string; node?: string }) => issue.code === 'agent_retired' && issue.node === 'check_contact'));
  assert.equal((await f.request('/settings', { assistant: { agent: 'antigravity' } }, true, 'PUT')).status, 400);
});

test('취소는 임대를 해제하고 대기 중인 단계를 건너뛴다', async (t) => {
  const f = await fixture(t);
  const rid = await contactRun(f);
  const packet = await next(f, rid);
  const cancelled = await f.request(`/runs/${rid}/cancel`, undefined, true, 'POST');
  const detail: RunDetail = cancelled.json.run;
  assert.equal(detail.run.status, 'cancelled');
  const step = detail.steps.find((step) => step.node_id === packet.node_id);
  assert.equal(step?.status, 'skipped');
  assert.ok(step && !Object.hasOwn(step, 'lease_token'));
  assert.equal((await submit(f, packet, { found: true })).status, 409);
});

test('시작된 외부 작업의 종료코드가 실패면 재시도하지 않는다', async (t) => {
  const f = await fixture(t, async (dataDir) => ({ cwd: dataDir }));
  const argv = [process.execPath, '-e', `
    const fs = require('node:fs');
    if (!fs.existsSync('first-attempt')) {
      fs.writeFileSync('first-attempt', '');
      process.exit(1);
    }
    console.log('second attempt');
  `];
  await f.request('/flows/f_sample/ops', { ops: [
    { op: 'node.update', id: 'register', set: { run: argv, retry_max: 2 } },
  ] });
  const { rid, approval } = await atApproval(f);
  const approve = await f.request(`/runs/${rid}/approvals/approve/decide`, {
    decision: 'approved', visit: approval.visit, args_hash: approval.args_hash,
  }, true);
  const taskApproval = approve.json.run.approvals.find((a: {node_id: string}) => a.node_id === 'register');
  assert.deepEqual(taskApproval.args.argv, argv);
  assert.equal(taskApproval.args.cwd, f.dataDir);
  const task = await f.request(`/runs/${rid}/approvals/register/decide`, {
    decision: 'approved', visit: taskApproval.visit, args_hash: taskApproval.args_hash,
  }, true);
  let detail: RunDetail = task.json.run;
  detail = await until(f, rid, (d) => d.run.status === 'waiting' || d.run.status === 'completed');
  assert.equal(detail.run.status, 'waiting');
  assert.equal(detail.steps.find((step) => step.node_id === 'register')?.status, 'needs_check');
  assert.equal(detail.steps.find((step) => step.node_id === 'register')?.attempt, 1);
  const reservations = detail.events.filter((event) => event.type === 'effect_reserved');
  assert.deepEqual(reservations.map((event) => event.payload), [
    { key: rid + ':register:1', attempt: 1 },
  ]);
  assert.equal(detail.approvals.length, 2);
});

function renderRun(detail: RunDetail, human = true): string {
  const rid = detail.run.id;
  return renderToStaticMarkup(createElement(Runs, {
    doc: detail.snapshot, api: makeApi({ actor: 'test', token: 'test-token' }), human,
    runs: [detail.run], details: { [rid]: detail }, selected: rid, select() {}, update() {}, pendingEdits: false, loadError: '',
  }));
}

async function until(f: Fixture, rid: string, predicate: (detail: RunDetail) => boolean): Promise<RunDetail> {
  for (let i = 0; i < 100; i++) {
    const { json } = await f.request('/runs/' + rid);
    const detail: RunDetail = json.run;
    if (predicate(detail)) return detail;
    await pause(20);
  }
  const { json } = await f.request('/runs/' + rid);
  assert.fail(JSON.stringify(json.run.steps));
}

async function oneTask(f: Fixture, run: string[], effects?: 'none' | 'external') {
  const { json } = await f.request('/flows', { title: '명령 실행' });
  const { flow, nodes, edges } = json.doc;
  const [start, end] = nodes.map((n: { id: string }) => n.id);
  const edit = await f.request('/flows/' + flow.id + '/ops', { ops: [
    { op: 'edge.delete', id: edges[0].id },
    { op: 'node.add', node: { id: 'command', kind: 'task', run, effects, retry_max: 2 } },
    { op: 'edge.add', edge: { id: 'before', source: start, target: 'command' } },
    { op: 'edge.add', edge: { id: 'after', source: 'command', target: end } },
  ] });
  assert.equal(edit.status, 200);
  return flow.id as string;
}

test('명령은 최종 argv와 cwd 승인을 기다리고 같은 최종 값만 신뢰한다', async (t) => {
  const f = await fixture(t, async (dataDir) => ({ cwd: dataDir }));
  const argv = [process.execPath, '-e', 'require("node:fs").appendFileSync("executions", process.argv[1])', '{{inputs.value}}'];
  const fid = await oneTask(f, argv);
  const start = async (value: string) => {
    const { json } = await f.request(`/flows/${fid}/runs`, { inputs: { value } });
    return json.run as RunDetail;
  };
  const detailUrl = (id: string) => `/runs/${id}`;
  const first = (await start('A')).run.id;
  const firstDetail: RunDetail = (await f.request(detailUrl(first))).json.run;
  assert.equal(firstDetail.steps.find((step) => step.node_id === 'command')?.status, 'waiting_approval');
  assert.match(renderRun(firstDetail), /이 명령 항상 허용/);
  assert.match(renderRun(firstDetail), /작업 디렉터리/);
  await assert.rejects(readFile(join(f.dataDir, 'executions')), { code: 'ENOENT' });
  const approval = firstDetail.approvals[0];
  const args = approval.args as import('@aflow/core').CommandArgs;
  assert.deepEqual(args.argv, [...argv.slice(0, -1), 'A']);
  assert.equal(args.identity.cwd_realpath, await realpath(f.dataDir));
  assert.deepEqual(args.identity.executable, {
    realpath: await realpath(argv[0]), sha256: createHash('sha256').update(await readFile(argv[0])).digest('hex'),
  });
  const body = { decision: 'approved', visit: approval.visit, args_hash: approval.args_hash, always_allow: true };
  const decide = detailUrl(first) + '/approvals/command/decide';
  assert.equal((await f.request(decide, body)).status, 403);
  assert.equal((await f.request(decide, body, true)).status, 200);
  await until(f, first, (d) => d.run.status === 'completed');
  await f.restart();
  const second = await start('A');
  assert.equal(second.run.status, 'running');
  assert.ok(second.approvals[0].trusted);
  await until(f, second.run.id, (d) => d.run.status === 'completed');
  assert.equal((await start('B')).run.status, 'waiting');
  assert.equal(await readFile(join(f.dataDir, 'executions'), 'utf8'), 'AA');

  const trustedPath = `/flows/${fid}/trusted`;
  assert.equal((await f.request(trustedPath)).status, 403);
  const list = await f.request(trustedPath, undefined, true);
  assert.equal(list.json.trusted.length, 1);
  const entry = list.json.trusted[0];
  assert.equal(entry.command_hash, createHash('sha256').update(JSON.stringify([args.argv, args.cwd, args.identity])).digest('hex'));
  const entryPath = trustedPath + '/command/' + entry.command_hash;
  assert.equal((await f.request(entryPath, undefined, false, 'DELETE')).status, 403);
  assert.equal((await f.request(entryPath, undefined, true, 'DELETE')).status, 200);
  assert.equal((await start('A')).run.status, 'waiting');
});

test('external로 변경한 명령은 같은 신뢰 항목이 있어도 매번 승인받는다', async (t) => {
  const f = await fixture(t);
  const fid = await oneTask(f, ['echo', 'ok'], 'none');
  const start = async () => (await f.request(`/flows/${fid}/runs`, {})).json.run as RunDetail;
  const first = await start();
  const firstApproval = first.approvals[0];
  assert.ok(firstApproval);
  const args = firstApproval.args as { argv: string[]; cwd: string };
  assert.ok(isAbsolute(args.argv[0]));
  assert.match(args.argv[0], /\/echo$/);
  const approve = (detail: RunDetail, always_allow: boolean) => {
    const { visit, args_hash } = detail.approvals[0];
    return f.request(`/runs/${detail.run.id}/approvals/command/decide`, { decision: 'approved', visit, args_hash, always_allow }, true);
  };
  assert.equal((await approve(first, true)).status, 200);
  await until(f, first.run.id, (detail) => detail.run.status === 'completed');
  const path = `/flows/${fid}`;
  await f.request(path + '/ops', { ops: [{ op: 'node.update', id: 'command', set: { effects: 'external' } }] });
  const second = await start();
  assert.equal(second.run.status, 'waiting');
  assert.match(renderRun(second), /실행 명령/);
  assert.doesNotMatch(renderRun(second), /이 명령 항상 허용/);
  assert.equal((await approve(second, true)).status, 400);
  assert.equal((await approve(second, false)).status, 200);
  await until(f, second.run.id, (detail) => detail.run.status === 'completed');
  assert.equal((await start()).run.status, 'waiting');
});

test('임대는 StepPacket에만 있고 실시간·조회·제출 응답은 토큰을 제외한다', { timeout: 3000 }, async (t) => {
  const f = await fixture(t);
  const rid = await contactRun(f);
  const ws = new WebSocket(f.origin.replace('http:', 'ws:') + '/ws', { origin: f.origin });
  t.after(() => ws.terminate());
  await once(ws, 'open');
  const snapshot = once(ws, 'message');
  ws.send(JSON.stringify({ type: 'hello', flow_id: 'f_sample', actor: 'observer', token: 'test-token' }));
  await snapshot;
  const broadcast = once(ws, 'message');
  const packet = await next(f, rid);
  assert.ok(packet.lease_token);
  const [message] = await broadcast;
  assert.ok(!String(message).includes('lease_token'));
  const status = (await f.request('/runs/' + rid)).json.run as RunDetail;
  assert.equal(status.steps.find((step) => step.node_id === packet.node_id)?.status, 'claimed');
  assert.ok(!JSON.stringify(status).includes('lease_token'));
  const submitResponse = await submit(f, packet, { found: 'no' });
  assert.equal(submitResponse.json.accepted, false);
  assert.ok(!JSON.stringify(submitResponse).includes('lease_token'));
});

test('HTTP와 WebSocket은 실제 listen origin 및 명시한 개발 origin만 허용한다', { timeout: 3000 }, async (t) => {
  const previous = process.env.AFLOW_DEV_ORIGIN;
  delete process.env.AFLOW_DEV_ORIGIN;
  t.after(() => {
    if (previous === undefined) delete process.env.AFLOW_DEV_ORIGIN;
    else process.env.AFLOW_DEV_ORIGIN = previous;
  });
  const f = await fixture(t);
  const devPort = new URL(f.origin).port === '5173' ? 5174 : 5173;
  const dev = 'http://localhost:' + devPort;
  const http = async (origin: string) => (await fetch(f.origin + '/api/flows', { headers: { Origin: origin } })).status;
  const websocket = async (origin: string) => {
    const socket = new WebSocket(f.origin.replace('http:', 'ws:') + '/ws', { origin });
    try { await once(socket, 'open'); return true; }
    catch { return false; }
    finally { socket.terminate(); }
  };
  assert.equal(await http(f.origin.replace('127.0.0.1', 'localhost')), 200);
  assert.equal(await http(f.origin.replace('127.0.0.1', '[::1]')), 200);
  assert.equal(await http(f.origin.replace('http:', 'https:')), 403);
  assert.equal(await http('https://evil.example'), 403);
  assert.equal(await http(dev), 403);
  assert.equal(await websocket(dev), false);
  process.env.AFLOW_DEV_ORIGIN = dev;
  await f.restart();
  assert.equal(await http(dev), 200);
  assert.equal(await websocket(dev), true);
  assert.equal(await http(dev.replace('localhost', '127.0.0.1')), 403);
});

test('교체된 제안의 선택 인덱스는 새 제안에 적용되지 않는다', async (t) => {
  const f = await fixture(t);
  const { json: { thread } } = await f.request('/flows/f_sample/threads', { target_type: 'flow', body: '제안' });
  const path = '/threads/' + thread.id;
  const proposal = async (title: string) => (await f.request(path + '/proposal', {
    ops: [{ op: 'flow.update', set: { title } }], summary: title,
  })).json.thread.proposal;
  const first = await proposal('첫 제안');
  const second = await proposal('교체한 제안');
  assert.equal(first.created_at, second.created_at);
  assert.notEqual(first.proposal_id, second.proposal_id);
  assert.equal((await f.request(path + '/accept', { op_indexes: [0] }, true)).status, 400);
  assert.equal((await f.request(path + '/accept', { proposal_id: first.proposal_id, op_indexes: [0] }, true)).status, 409);
  assert.equal((await f.request('/flows/f_sample')).json.doc.flow.rev, 0);
  assert.equal((await f.request(path + '/accept', { proposal_id: second.proposal_id, op_indexes: [0] }, true)).status, 200);
});

test('한 데이터 디렉터리를 사용 중이면 두 번째 서버가 열리지 않는다', async (t) => {
  const f = await fixture(t);
  await assert.rejects(async () => {
    const duplicate = createApp({ dataDir: f.dataDir });
    try { await duplicate.listen(0); }
    finally { await duplicate.close(); }
  }, /데이터 디렉터리.*사용 중/);
  assert.equal((await f.request('/flows')).status, 200);
  await f.restart();
  assert.equal((await f.request('/flows')).status, 200);
});

test('복구는 활성·취소·실패 실행의 이전 command를 재시작하지 않고 확인 카드로 보낸다', async (t) => {
  const f = await fixture(t, async (dataDir) => ({ cwd: dataDir }));
  const fid = await oneTask(f, ['/usr/bin/touch', 'unexpected'], 'none');
  const ids: string[] = [];
  const db = new DatabaseSync(join(f.dataDir, 'aflow.db'));
  try {
    for (const status of ['running', 'cancelled', 'failed']) {
      const { json } = await f.request(`/flows/${fid}/runs`, {});
      const rid = json.run.run.id;
      ids.push(rid);
      db.prepare("UPDATE steps SET json = json_set(json, '$.status', 'running') WHERE run_id = ? AND node_id = 'command'").run(rid);
      db.prepare('UPDATE runs SET status = ? WHERE id = ?').run(status, rid);
    }
  } finally { db.close(); }
  await f.restart();
  for (const [index, status] of ['waiting', 'cancelled', 'failed'].entries()) {
    const rid = ids[index];
    const detail = (await f.request('/runs/' + rid)).json.run as RunDetail;
    assert.equal(detail.run.status, status);
    assert.equal(detail.steps.find((step) => step.node_id === 'command')?.status, 'needs_check');
    assert.match(renderRun(detail), /확인 필요 ·/);
    const hit = await f.request(`/runs/${rid}/steps/command/confirm`, { result: 'done', visit: 1 }, true);
    assert.equal(hit.json.run.run.status, status === 'waiting' ? 'completed' : status);
  }
  await assert.rejects(readFile(join(f.dataDir, 'unexpected')), { code: 'ENOENT' });
});

async function mcpClient(t: TestContext, f: Fixture, project?:string) {
  const root = fileURLToPath(new URL('../../../', import.meta.url));
  const transport = new StdioClientTransport({
    command: process.execPath, args: ['--import', 'tsx', 'packages/mcp/src/main.ts'], cwd: root,
    env: { AFLOW_URL: f.origin, AFLOW_ACTOR: 'mcp-test', ...(project ? {AFLOW_PROJECT:project} : {}) },
  });
  const client = new Client({ name: 'aflow-test', version: '1' });
  t.after(() => client.close());
  await client.connect(transport);
  async function tool(name: string, args: Record<string, unknown> = {}) {
    const result = await client.callTool({ name, arguments: args });
    assert.ok(!result.isError);
    const content = Array.isArray(result.content) ? result.content[0] : undefined;
    assert.equal(content?.type, 'text');
    return JSON.parse(content.text);
  }
  return { client, tool };
}

test('대화 전환 도중 다른 창이 먼저 보낸 경우 요청을 저장하지 않는다',async t=>{
  const f=await fixture(t);
  const path='/flows/f_sample/assistant';
  await f.request(path,{body:'먼저 들어온 요청',agent:'manual'});
  await f.request(path+'/cancel',{});
  const result=await f.request(path,{body:'보호된 초안',agent:'manual',require_empty:true});
  assert.equal(result.status,409);
  assert.doesNotMatch(JSON.stringify((await f.request(path)).json),/보호된 초안/);
});

test('프로젝트 연결은 사람만 바꾸고 창을 닫아도 하위 폴더에서 같은 보드를 찾는다',async t=>{
  const f=await fixture(t);
  const sub=join(f.dataDir,'child');
  await mkdir(sub);
  const link={path:f.dataDir,flow_id:'f_sample',primary:true};
  assert.equal((await f.request('/projects',link)).status,403);
  assert.equal((await f.request('/projects',link,true)).status,200);
  assert.equal((await f.request('/project-board',{cwd:f.dataDir+'-other'})).json.flow_id,null);
  await f.restart();
  assert.equal((await f.request('/project-board',{cwd:sub})).json.flow_id,'f_sample');
  const {tool}=await mcpClient(t,f,sub);
  const result=await tool('node_add',{title:'범용 리뷰',agent:'claude',body:'검토한다',anchor:'e1'});
  assert.equal(result.flow_id,'f_sample');
  const edit=await tool('quick_edit',{target:result.id,rename:'검토',body:'오류만 보고한다'});
  assert.equal(edit.rev,2);
  await f.request('/projects',{...link,primary:false},true);
  assert.equal((await f.request('/project-board',{cwd:sub})).json.flow_id,null);
  const other=(await f.request('/flows',{title:'별도 보드'})).json.doc.flow.id;
  await f.request('/projects',{...link,flow_id:other},true);
  await tool('board_leave',{flow_id:'f_sample'});
  const stale=await f.request('/node-add',{project:sub,flow_id:'f_sample',title:'혼선'});
  assert.equal(stale.status,409);
  assert.equal((await f.request('/flows/'+other)).json.doc.flow.rev,0);
  await f.request('/projects',{flow_id:other,path:null},true);
  assert.equal((await f.request('/projects',{flow_id:'f_sample',path:null},true)).status,200);
  assert.equal((await f.request('/project-board',{cwd:sub})).json.flow_id,null);
});

test('빠른 추가: 한 번에 단계 하나를 선 사이에 넣는다', async t => {
  const f=await fixture(t);
  const {tool}=await mcpClient(t,f);
  const flow_id='f_sample';
  await tool('board_sync',{flow_id});
  const result=await tool('node_add',{title:'명단 확인',agent:'manual',anchor:'start'});
  assert.equal(result.created,true);
  assert.equal(result.rev,1);
  assert.ok(JSON.stringify(result).length<400);
  const {doc,lint}= (await f.request('/flows/f_sample')).json;
  assert.equal(lint.ok,true);
  assert.equal(doc.nodes.length,8);
  assert.equal(doc.nodes.find((n:any)=>n.id===result.id).agent,'manual');
  assert.equal(doc.edges.find((e:any)=>e.id==='e1').target,result.id);
  assert.ok(doc.edges.some((e:any)=>e.source===result.id && e.target==='check_contact'));
});

test('빠른 추가: 잘못된 위치, 여러 창의 모호한 선택, 오래된 버전은 수정하지 않는다',async t=>{
  const f=await fixture(t);
  const post=(body:object)=>f.request('/node-add',body);
  assert.equal((await post({title:'메모'})).status,409);
  const flow_id='f_sample';
  for(const anchor of ['missing','has_contact','approve']) {
    assert.equal((await post({flow_id,anchor,title:'검토'})).status,409);
  }
  assert.equal((await post({flow_id,anchor:'e7',title:'거절 확인',base_rev:0})).status,200);
  assert.equal((await post({flow_id,anchor:'e7',title:'다른 편집',base_rev:0})).status,409);
  const {doc}= (await f.request('/flows/f_sample')).json;
  assert.equal(doc.flow.rev,1);
  assert.equal(doc.edges.find((e:any)=>e.id==='e7').when,'rejected');
  const other=(await f.request('/flows',{title:'개념',mode:'concept'})).json.doc;
  assert.equal((await post({flow_id:other.flow.id,anchor:other.nodes[0].id,title:'아이디어'})).status,200);
});

test('공동 보드는 서버 재시작 뒤 같은 주소에 재연결해 구독을 복원한다', {timeout:10000}, async t => {
  const f = await fixture(t);
  const {client,tool}=await mcpClient(t,f);
  const uri='anthill://board/f_sample';
  let updates=0;
  client.setNotificationHandler(ResourceUpdatedNotificationSchema,()=>{updates++;});
  await client.subscribeResource({uri});
  await tool('board_sync',{flow_id:'f_sample'});
  await f.restart(true);
  for(let i=0;updates===0 && i<80;i++) await pause(40);
  assert.ok(updates>0);
  assert.equal((await tool('board_sync',{flow_id:'f_sample'})).mode,'snapshot');
  const count=updates;
  await f.request('/flows/f_sample/ops',{ops:[{op:'node.update',id:'start',set:{title:'재연결'}}]});
  for(let i=0;updates===count && i<50;i++) await pause(20);
  assert.ok(updates>count);
  await client.unsubscribeResource({uri});
});

test('공동 보드 알림은 다른 문서와 마우스 이동을 무시하고 편집과 수동 대화를 전달한다', {timeout:10000}, async t => {
  const f = await fixture(t);
  const { client,tool } = await mcpClient(t,f);
  const flow_id = 'f_sample';
  const uri = 'anthill://board/'+flow_id;
  const events:string[] = [];
  client.setNotificationHandler(ResourceUpdatedNotificationSchema, n=>{events.push(n.params.uri);});
  await client.subscribeResource({uri});
  const snapshot = await tool('board_sync',{flow_id});
  assert.equal(snapshot.mode,'snapshot');
  const ws = new WebSocket(f.origin.replace('http:', 'ws:')+'/ws');
  t.after(()=>ws.terminate());
  await once(ws,'open');
  ws.send(JSON.stringify({type:'hello',flow_id,actor:'user'}));
  await once(ws,'message');
  ws.send(JSON.stringify({type:'presence',selection:[],cursor:{x:10,y:12}}));
  await f.request('/flows/f_sample/ops',{ops:[{op:'node.update',id:'start',set:{x:98}}]});
  const other = await tool('flow_create',{title:'다른 보드'});
  await f.request('/flows/'+other.flow.id+'/assistant',{agent:'manual',body:'다른 문서'});
  await pause(150);
  assert.deepEqual(events,[]);
  assert.deepEqual(await tool('board_sync',{flow_id}),{flow_id,rev:1,mode:'idle'});
  const wait = tool('board_sync',{flow_id,wait_s:2});
  await f.request('/flows/f_sample/assistant',{agent:'manual',body:'여기를 설명해 줘'});
  const delta = await wait;
  assert.equal(delta.chat[0].body,'여기를 설명해 줘');
  assert.ok(!delta.nodes);
  for (let i=0; !events.length && i<30; i++) await pause(20);
  assert.deepEqual(events,[uri]);
  const content = (await client.readResource({uri})).contents[0];
  assert.ok('text' in content);
  assert.equal(JSON.parse(content.text).rev,1);
  await client.unsubscribeResource({uri});
});

test('공동 보드 요약에서 생략된 명령과 긴 본문 변경도 감지하고 종료 후 덮어쓰기를 막는다', async t => {
  const f = await fixture(t);
  const {client,tool} = await mcpClient(t,f);
  const flow_id='f_sample';
  const change = (set: object) => f.request('/flows/f_sample/ops',{ops:[{op:'node.update',id:'register',set}]});
  await change({body:'A'.repeat(350)});
  await tool('board_sync',{flow_id});
  for(const set of [{run:['echo','changed']},{body:'A'.repeat(350)+'B'}]){
    assert.equal((await change(set)).status,200);
    const delta=await tool('board_sync',{flow_id,wait_s:1});
    assert.equal(delta.nodes?.[0].id,'register');
  }
  await tool('board_leave',{flow_id});
  const stale=await client.callTool({name:'flow_edit',arguments:{flow_id,ops:[{op:'flow.update',set:{title:'overwrite'}}]}});
  assert.equal(stale.isError,true);
});

test('공동 보드 두 세션은 각자 바뀐 항목만 받고 선택과 삭제도 감지한다', {timeout:10000}, async t => {
  const f = await fixture(t);
  const a = await mcpClient(t, f), b = await mcpClient(t, f);
  const flow_id = 'f_sample';
  const sync = (options = {}) => a.tool('board_sync', { flow_id, ...options });
  const first = await sync();
  assert.equal(first.mode, 'snapshot');
  assert.equal(first.nodes.length, 7);
  assert.equal(first.nodes[1].x, undefined);
  await b.tool('board_sync', {flow_id});
  const pending = sync({ wait_s: 2 });
  await b.tool('flow_edit', {flow_id, base_rev: 0, ops: [{op:'node.update',id:'check_contact',set:{title:'확인 완료'}}]});
  const next = await pending;
  assert.equal(next.mode,'delta');
  assert.deepEqual(next.nodes.map((n: any) => n.title), ['확인 완료']);
  assert.equal((await b.tool('board_sync',{flow_id})).rev,1);
  const stale = await a.client.callTool({name:'flow_edit',arguments:{flow_id,base_rev:0,ops:[{op:'flow.update',set:{title:'과거'}}]}});
  assert.equal(stale.isError,true);
  await b.tool('board_sync', {flow_id, point:['check_contact']});
  assert.ok((await sync({wait_s:2})).selection.some((s:any)=>s.ids.includes('check_contact')));
  await b.tool('flow_edit',{flow_id,base_rev:1,ops:[{op:'node.delete',id:'check_contact'}]});
  const removed = await sync({wait_s:2});
  assert.deepEqual(removed.removed.nodes,['check_contact']);
  assert.deepEqual(removed.removed.edges,['e1','e2']);
  assert.equal((await sync()).mode,'idle');
  await a.tool('board_leave',{flow_id});
  assert.equal((await sync()).mode,'snapshot');
});

test('수동 단계만 있는 플로우는 임시 DB에서 MCP 수동 단계와 승인·거절을 처리하고 독립적으로 재실행한다', { timeout: 10000 }, async (t) => {
  const f = await fixture(t, async (cwd) => { seed(cwd, demoContactFlow('f_manual')); return { cwd }; });
  const { id: flow_id, rev } = (await f.request('/flows/f_manual')).json.doc.flow;
  const { tool } = await mcpClient(t, f);
  const runIds = new Set<string>();

  async function runFor(person: string, found: boolean): Promise<RunDetail> {
    const { run_id } = await tool('run_start', { flow_id, inputs: { person } });
    assert.ok(!runIds.has(run_id));
    runIds.add(run_id);
    const nextStep = () => tool('run_next_step', { run_id, agent: 'manual' });
    const submitStep = async (packet: StepPacket, output: unknown) => {
      const result = await tool('run_submit_step', {
        run_id, node_id: packet.node_id, lease_token: packet.lease_token, submission_id: randomUUID(), output,
      });
      assert.equal(result.accepted, true);
    };
    const check: StepPacket = (await nextStep()).packet;
    assert.equal(check.node_id, 'check_contact');
    assert.deepEqual(check.inputs.inputs, { person });
    assert.deepEqual(check.tools_allow, []);
    assert.deepEqual(check.skills, []);
    assert.match(check.instructions, /김하늘/);
    await submitStep(check, { found });
    if (!found) {
      const card: StepPacket = (await nextStep()).packet;
      assert.equal(card.node_id, 'read_card');
      assert.match(card.instructions, /bada@example\.invalid/);
      await submitStep(card, { contact: { name: '이바다', company: '바다문구(가상)', phone: '000-0000-0000', email: 'bada@example.invalid' } });
    }
    const detail: RunDetail = (await f.request(`/runs/${run_id}`)).json.run;
    assert.equal(detail.run.flow_rev, rev);
    assert.deepEqual(detail.approvals.map(({ node_id, status }) => [node_id, status]), found ? [] : [['approve', 'pending']]);
    return detail;
  }

  async function decide(detail: RunDetail, node: string, decision: 'approved' | 'rejected'): Promise<RunDetail> {
    const rid = detail.run.id;
    const status = await tool('run_status', { run_id: rid });
    assert.deepEqual(status.pending_approvals.map((approval: { node: string }) => approval.node), [node]);
    const approval = detail.approvals.find(({ node_id }) => node_id === node)!;
    const path = `/runs/${rid}/approvals/${node}/decide`;
    const body = { decision, visit: approval.visit, args_hash: approval.args_hash };
    assert.equal((await f.request(path, body)).status, 403);
    const response = await f.request(path, body, true);
    assert.equal(response.status, 200);
    return response.json.run;
  }

  const existing = await runFor('김하늘', true);
  assert.equal(existing.run.status, 'completed');
  assert.deepEqual(existing.steps.map(({ node_id }) => node_id), ['start', 'check_contact', 'has_contact', 'end']);

  const ready = await runFor('이바다', false);
  assert.equal(ready.run.status, 'waiting');
  const reopened: RunDetail = (await f.request(`/runs/${ready.run.id}`)).json.run;
  const command = await decide(reopened, 'approve', 'approved');
  const started = await decide(command, 'register', 'approved');
  const approved = await until(f, started.run.id, (detail) => detail.run.status === 'completed');
  assert.deepEqual(approved.steps.find(({ node_id }) => node_id === 'register')?.output, {
    stdout: 'demo-register 이바다 바다문구(가상) 000-0000-0000 bada@example.invalid\n', stderr: '', code: 0,
  });
  assert.equal(approved.events.filter(({ type }) => type === 'effect_done').length, 1);

  const rerun = await runFor('이바다', false);
  const rejected = await decide(rerun, 'approve', 'rejected');
  assert.equal(rejected.run.status, 'completed');
  assert.ok(!rejected.steps.some(({ node_id }) => node_id === 'register'));
  assert.ok(!rejected.events.some(({ type }) => type === 'effect_reserved'));
  assert.deepEqual((await f.request(`/runs/${approved.run.id}`)).json.run, approved);
});

test('stdio MCP는 임시 서버에서 단계를 수행하고 두 사람 승인을 기다린다', { timeout: 5000 }, async (t) => {
  const f = await fixture(t);
  const { client, tool } = await mcpClient(t, f);
  const { tools } = await client.listTools();
  assert.ok(!tools.some(({ name }) => /decide|trust/.test(name)));

  const themes = await tool('list_themes');
  assert.equal(themes.length, 30);
  assert.deepEqual(themes[0], { id: 'signal', name: '신호등', group: 'light', dark: false });
  const flows = await tool('flow_list');
  assert.equal(flows[0].id, 'f_sample');
  assert.equal((await tool('flow_get', { flow_id: 'f_sample' })).lint.ok, true);
  assert.deepEqual(await tool('flow_focus'), { participants: [] });
  const concept = await tool('flow_create', { title: '개념 MCP', mode: 'concept' });
  assert.equal(concept.flow.mode, 'concept');
  assert.equal(concept.nodes[0].kind, 'draft');
  const flow_id = concept.flow.id;
  const assistantPath = '/flows/' + flow_id + '/assistant';
  const listening = tool('assistant_wait', { flow_id, timeout_s: 2 });
  await pause(50);
  const waiting = await f.request(assistantPath, { body: 'MCP로 답변', agent: 'manual' });
  const { requests } = await listening;
  assert.equal(requests[0].message.id, waiting.json.messages[1].id);
  assert.equal(requests[0].doc.flow.mode, 'concept');
  const nodeId = concept.nodes[0].id;
  assert.equal((await f.request('/flows/' + flow_id + '/ops', { ops: [
    { op: 'node.update', id: nodeId, set: { title: '중간 편집' } },
  ] })).status, 200);
  await tool('assistant_reply', {
    flow_id, message_id: requests[0].message.id, body: '수동 답변',
    base_rev: requests[0].doc.flow.rev, ops: [{ op: 'node.update', id: nodeId, set: { title: '제안' } }],
  });
  const conversation = await tool('assistant_read', { flow_id });
  assert.equal(conversation.busy, false);
  assert.equal(conversation.messages[1].body, '수동 답변');
  const proposal = conversation.messages[1].proposal;
  assert.equal(proposal.base_rev, requests[0].doc.flow.rev);
  const applied = await f.request(assistantPath + '/' + requests[0].message.id + '/apply', { proposal_id: proposal.proposal_id }, true);
  assert.equal(applied.status, 409);
  assert.equal(applied.json.message.proposal.status, 'stale');

  const { run_id: rid } = await tool('run_start', { flow_id: 'f_sample', inputs: { person: '홍길동' } });
  const next = () => tool('run_next_step', { run_id: rid });
  const check: StepPacket = (await next()).packet;
  const submit = (packet: StepPacket, submission_id: string, output: unknown) => tool('run_submit_step', {
    run_id: rid, node_id: packet.node_id, lease_token: packet.lease_token, submission_id, output,
  });
  assert.equal((await submit(check, 'bad', { found: 'no' })).accepted, false);
  assert.equal((await submit(check, 'check', { found: false })).accepted, true);
  const read: StepPacket = (await next()).packet;
  assert.equal(read.node_id, 'read_card');
  const submitted = await submit(read, 'read', { contact: { name: '홍길동' } });
  assert.equal(submitted.accepted, true);
  assert.equal(submitted.wait_reason, '사람 승인 대기');

  for (const node of ['approve', 'register']) {
    const state = await tool('run_status', { run_id: rid });
    assert.equal(state.pending_approvals[0].node, node);
    assert.equal(state.pending_approvals[0].reason, '사람 승인 대기');
    assert.ok(!JSON.stringify(state).includes('lease_token'));
    assert.deepEqual((await next()).waiting, [{ node_id: node, status: 'waiting_approval', reason: '사람 승인 대기' }]);
    const detail: RunDetail = (await f.request('/runs/' + rid)).json.run;
    const approval = detail.approvals.find((item) => item.node_id === node)!;
    const payload = { decision: 'approved', visit: approval.visit, args_hash: approval.args_hash };
    const path = `/runs/${rid}/approvals/${node}/decide`;
    assert.equal((await f.request(path, payload)).status, 403);
    assert.equal((await f.request(path, payload, true)).status, 200);
  }
  const done = await until(f, rid, (d) => d.run.status === 'completed');
  assert.match(JSON.stringify(done.steps.find((step) => step.node_id === 'register')?.output), /홍길동/);

  const edited = await tool('flow_create', { title: 'MCP 명령 생성', mode: 'agentic' });
  const edge = edited.edges[0];
  const marker = join(f.dataDir, 'mcp-marker');
  const result = await tool('flow_apply_ops', { flow_id: edited.flow.id, base_rev: edited.flow.rev, ops: [
    { op: 'edge.delete', id: edge.id },
    { op: 'node.add', node: { id: 'command', kind: 'task', run: ['/usr/bin/touch', marker], effects: 'none' } },
    { op: 'edge.add', edge: { id: 'before', source: edge.from, target: 'command' } },
    { op: 'edge.add', edge: { id: 'after', source: 'command', target: edge.to } },
  ] });
  assert.equal(result.lint.ok, true);
  const unapproved = await tool('run_start', { flow_id: edited.flow.id });
  assert.equal(unapproved.status, 'waiting');
  assert.equal(unapproved.wait_reason, '사람 승인 대기');
  const pending = await tool('run_next_step', { run_id: unapproved.run_id });
  assert.equal(pending.packet, null);
  assert.equal(pending.waiting[0].status, 'waiting_approval');
  await assert.rejects(readFile(marker), { code: 'ENOENT' });
});

test('프로세스가 강제 종료되어도 데이터 디렉터리 잠금이 해제된다', { timeout: 5000 }, async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'aflow-lock-test-'));
  const root = fileURLToPath(new URL('../../../', import.meta.url));
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', 'packages/server/src/main.ts'], {
    cwd: root, env: { ...process.env, AFLOW_DATA: dataDir, AFLOW_PORT: '0', AFLOW_HOST: '127.0.0.1', AFLOW_HUMAN_TOKEN: 'test-token', AFLOW_PRINT_TOKEN: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const exited = once(child, 'close');
  t.after(async () => {
    child.kill('SIGKILL');
    await exited;
    await rm(dataDir, { recursive: true, force: true });
  });
  const ready = once(child.stdout, 'data').then(([data]) => String(data));
  const line = await Promise.race([ready, exited.then(() => assert.fail('서버가 시작 전에 종료되었습니다.'))]);
  assert.match(line, /^http:\/\/127\.0\.0\.1:\d+\s*$/);
  assert.doesNotMatch(line, /test-token|\?k=/);
  assert.throws(() => createApp({ dataDir }), /데이터 디렉터리.*사용 중/);
  child.kill('SIGKILL');
  const [, signal] = await exited;
  assert.equal(signal, 'SIGKILL');
  const successor = createApp({ dataDir });
  try {
    const origin = await successor.listen(0, '127.0.0.1');
    assert.equal((await fetch(origin + '/api/flows')).status, 200);
  } finally { await successor.close(); }
});

test('cwd가 없던 기존 승인으로는 복구 후 명령이 실행되지 않는다', async (t) => {
  const f = await fixture(t, async (folder) => ({ cwd: folder }));
  const argv = ['/usr/bin/touch', 'legacy-marker'];
  const fid = await oneTask(f, argv, 'external');
  const detail: RunDetail = (await f.request(`/flows/${fid}/runs`, {})).json.run;
  const rid = detail.run.id;
  const oldArgs = { argv };
  const oldHash = createHash('sha256').update(JSON.stringify(oldArgs)).digest('hex');
  const db = new DatabaseSync(join(f.dataDir, 'aflow.db'));
  try {
    db.prepare('UPDATE approvals SET json = ? WHERE run_id = ?').run(JSON.stringify({
      ...detail.approvals[0], args: oldArgs, args_hash: oldHash, status: 'approved', decided_by: 'legacy-user',
    }), rid);
    db.prepare("UPDATE steps SET json = json_set(json, '$.status', 'approved') WHERE run_id = ? AND node_id = 'command'").run(rid);
  } finally { db.close(); }

  await f.restart();
  const recovered: RunDetail = (await f.request('/runs/' + rid)).json.run;
  assert.equal(recovered.run.status, 'waiting');
  assert.equal(recovered.approvals[0].status, 'pending');
  const args = recovered.approvals[0].args as import('@aflow/core').CommandArgs;
  assert.deepEqual(args.argv, argv);
  assert.equal(args.identity.cwd_realpath, await realpath(f.dataDir));
  const path = `/runs/${rid}/approvals/command/decide`;
  assert.equal((await f.request(path, { decision: 'approved', visit: 1, args_hash: oldHash }, true)).status, 409);
  await assert.rejects(readFile(join(f.dataDir, 'legacy-marker')), { code: 'ENOENT' });
});

test('실행 파일·스크립트·cwd 동일성이 바뀌면 현재 방문의 승인을 다시 받는다', async (t) => {
  for (const changed of ['executable', 'executable link', 'script', 'cwd'] as const) {
    await t.test(changed, async (t) => {
      const f = await fixture(t, async (folder) => {
        await mkdir(join(folder, 'first'));
        await mkdir(join(folder, 'second'));
        await symlink('first', join(folder, 'work'));
        return { cwd: join(folder, 'work') };
      });
      const marker = join(f.dataDir, 'marker');
      const script = (text: string) => `#!/bin/sh\nprintf '${text}' > "$1"\n`;
      const localArgs = changed === 'script' ? ['/bin/sh', './script.sh', marker] : [join(f.dataDir, 'command'), marker];
      const absolute = join(f.dataDir, 'original');
      const replacement = join(f.dataDir, 'replacement');
      const scriptPath = join(f.dataDir, 'first', 'script.sh');
      await writeFile(absolute, script('before'), { mode: 0o755 });
      await writeFile(replacement, script(changed === 'executable link' ? 'before' : 'after'), { mode: 0o755 });
      await writeFile(scriptPath, script('before'));
      await symlink(absolute, join(f.dataDir, 'command'));

      const fid = await oneTask(f, localArgs, 'external');
      const before = (await f.request(`/flows/${fid}/runs`, {})).json.run as RunDetail;
      const rid = before.run.id;
      const first = before.approvals[0];
      assert.ok(first);
      if (changed === 'script') await writeFile(scriptPath, script('after'));
      else if (changed === 'executable') await rename(replacement, absolute);
      else {
        const link = changed === 'cwd' ? 'work' : 'command';
        await symlink(changed === 'cwd' ? 'second' : replacement, join(f.dataDir, 'new-link'));
        await rename(join(f.dataDir, 'new-link'), join(f.dataDir, link));
      }
      const decide = (args_hash: string) => f.request(`/runs/${rid}/approvals/command/decide`, {
        decision: 'approved', visit: first.visit, args_hash,
      }, true);
      const result = await decide(first.args_hash);
      assert.ok([200, 409].includes(result.status));
      const updated = (await f.request('/runs/' + rid)).json.run as RunDetail;
      assert.equal(updated.approvals[0].status, 'pending');
      assert.notEqual(updated.approvals[0].args_hash, first.args_hash);
      assert.ok(updated.events.some((event) => event.type === 'command_identity_changed'));
      await assert.rejects(readFile(marker), { code: 'ENOENT' });
      assert.equal((await decide(first.args_hash)).status, 409);
      assert.equal((await decide(updated.approvals[0].args_hash)).status, 200);
      await until(f, rid, (run) => run.run.status === 'completed');
      assert.equal(await readFile(marker, 'utf8'), ['executable link', 'cwd'].includes(changed) ? 'before' : 'after');
    });
  }
});

test('이전 형식의 신뢰와 대기 승인은 새 승인 형식이 필요하다', async (t) => {
  const f = await fixture(t, async (folder) => ({ cwd: folder }));
  const argv = ['/usr/bin/touch', join(f.dataDir, 'legacy-trusted-marker')];
  const fid = await oneTask(f, argv);
  const start = async () => (await f.request(`/flows/${fid}/runs`, {})).json.run as RunDetail;
  const old = await start();
  const args = { argv, cwd: f.dataDir };
  const oldHash = createHash('sha256').update(JSON.stringify(args)).digest('hex');
  const trustedHash = createHash('sha256').update(JSON.stringify([...argv, f.dataDir])).digest('hex');
  const db = new DatabaseSync(join(f.dataDir, 'aflow.db'));
  try {
    db.prepare('UPDATE approvals SET json = ? WHERE run_id = ?').run(JSON.stringify({
      ...old.approvals[0], args, args_hash: oldHash,
    }), old.run.id);
    db.prepare('INSERT INTO trusted VALUES (?, ?, ?, ?)').run(fid, 'command', trustedHash, JSON.stringify({
      ...args, flow_id: fid, node_id: 'command', command_hash: trustedHash,
    }));
  } finally { db.close(); }
  await f.restart();
  const recovered: RunDetail = (await f.request('/runs/' + old.run.id)).json.run;
  assert.equal(recovered.run.status, 'waiting');
  assert.notEqual(recovered.approvals[0].args_hash, oldHash);
  assert.equal((await start()).run.status, 'waiting');
  const list = await f.request(`/flows/${fid}/trusted`, undefined, true);
  assert.equal(list.status, 200);
  assert.equal(list.json.trusted[0].command_hash, trustedHash);
  await assert.rejects(readFile(argv[1]), { code: 'ENOENT' });
});

test('제출 ID와 실제 임대 토큰은 응답·이벤트·방송에 남지 않는다', { timeout: 5000 }, async (t) => {
  const f = await fixture(t);
  const rid = await contactRun(f);
  const ws = new WebSocket(f.origin.replace('http:', 'ws:') + '/ws', { origin: f.origin });
  t.after(() => ws.terminate());
  await once(ws, 'open');
  const snapshot = once(ws, 'message');
  ws.send(JSON.stringify({ type: 'hello', flow_id: 'f_sample', actor: 'observer', token: 'test-token' }));
  await snapshot;

  const claim = once(ws, 'message');
  const packet = await next(f, rid);
  await claim;
  const path = `/runs/${rid}/steps/${packet.node_id}/submit`;
  const rejectedId = randomUUID();
  const verify = (data: string, ...privateValues: string[]) => {
    assert.ok(!data.includes('submission_id'));
    assert.ok(!data.includes('lease_token'));
    for (const value of privateValues) assert.ok(!data.includes(value));
  };
  const rejectedMsg = once(ws, 'message');
  const rejected = await f.request(path, {
    lease_token: packet.lease_token, submission_id: rejectedId, output: { found: packet.lease_token },
  });
  assert.equal(rejected.json.accepted, false);
  verify(JSON.stringify(rejected), packet.lease_token, rejectedId);
  verify(String((await rejectedMsg)[0]), packet.lease_token, rejectedId);

  // An old client can reuse the lease as an ID and accidentally echo it in an error.
  const failedMsg = once(ws, 'message');
  const failed = await f.request(path, {
    lease_token: packet.lease_token, submission_id: packet.lease_token, error: '실행 중 오류 ' + packet.lease_token,
  });
  assert.equal(failed.json.accepted, true);
  verify(JSON.stringify(failed), packet.lease_token, rejectedId);
  verify(String((await failedMsg)[0]), packet.lease_token, rejectedId);

  const started = once(ws, 'message');
  const anotherRun = await contactRun(f);
  await started;
  const anotherClaim = once(ws, 'message');
  const another = await next(f, anotherRun);
  await anotherClaim;
  const acceptedId = randomUUID();
  const acceptedMsg = once(ws, 'message');
  const accepted = await submit(f, another, { found: true }, acceptedId);
  assert.equal(accepted.json.accepted, true);
  verify(JSON.stringify(accepted), another.lease_token, acceptedId);
  verify(String((await acceptedMsg)[0]), another.lease_token, acceptedId);

  const db = new DatabaseSync(join(f.dataDir, 'aflow.db'));
  try {
    db.prepare(`UPDATE run_events SET json = json_set(json, '$.payload.submission_id', ?)
      WHERE run_id = ? AND json_extract(json, '$.type') = 'step_rejected'`).run(packet.lease_token, rid);
  } finally { db.close(); }
  await f.restart();
  verify(JSON.stringify(await f.request('/runs/' + rid)), packet.lease_token, rejectedId);
  const replay = await f.request(path, { lease_token: packet.lease_token, submission_id: rejectedId, output: { found: true } });
  assert.equal(replay.json.accepted, false);
  verify(JSON.stringify(replay.json), packet.lease_token, rejectedId);
});

test('이전 방문의 확인은 현재 needs_check 방문을 변경하지 않는다', async (t) => {
  const f = await fixture(t);
  const fid = await oneTask(f, ['/usr/bin/false'], 'external');
  const edited = await f.request(`/flows/${fid}/ops`, { ops: [
    { op: 'node.update', id: 'command', set: { max_visits: 2, join: 'any' } },
    { op: 'edge.add', edge: { id: 'loop', source: 'command', target: 'command' } },
  ] });
  assert.equal(edited.status, 200);
  let detail: RunDetail = (await f.request(`/flows/${fid}/runs`, {})).json.run;
  const rid = detail.run.id;
  const needsCheck = async (visit: number) => {
    const approval = detail.approvals.find((item) => item.visit === visit)!;
    assert.equal((await f.request(`/runs/${rid}/approvals/command/decide`, {
      decision: 'approved', args_hash: approval.args_hash, visit,
    }, true)).status, 200);
    return until(f, rid, (run) => run.steps.some((step) => step.node_id === 'command' && step.visit === visit && step.status === 'needs_check'));
  };

  const path = `/runs/${rid}/steps/command/confirm`;
  await needsCheck(1);
  detail = (await f.request(path, { result: 'done', visit: 1 }, true)).json.run;
  const second = await needsCheck(2);
  assert.match(renderRun(second), /<h3>확인 필요[^<]*<\/h3><p[^>]*>2번째 방문/);
  assert.equal((await f.request(path, { result: 'failed' }, true)).status, 400);
  assert.equal((await f.request(path, { result: 'failed', visit: 1 }, true)).status, 409);
  assert.equal((await f.request(path, { result: 'failed', visit: 2 }, true)).json.run.run.status, 'failed');
});

test('원장은 해제 후 재예약을 허용하고 done의 결과를 보존한다', async (t) => {
  const f = await fixture(t);
  const rid = await contactRun(f);
  const dbPath = join(f.dataDir, 'aflow.db');
  const store = new Store(dbPath);
  const db = new DatabaseSync(dbPath);
  try {
    const effect = { key: rid + ':register:1', run_id: rid, node_id: 'register', visit: 1, result_json: null, ts: 'first' };
    assert.throws(() => store.saveEffect({ ...effect, status: 'done' }), { status: 409 });
    assert.throws(() => store.saveEffect({ ...effect, status: 'unknown' }), { status: 409 });
    assert.throws(() => store.releaseEffect(effect.key, 'released-at'), { status: 409 });
    store.saveEffect({ ...effect, status: 'reserved' });
    store.releaseEffect(effect.key, 'released-at');
    store.saveEffect({ ...effect, status: 'reserved' });
    store.saveEffect({ ...effect, status: 'unknown' });
    assert.throws(() => store.releaseEffect(effect.key, 'released-at'), { status: 409 });
    assert.throws(() => store.saveEffect({ ...effect, status: 'unknown' }), { status: 409 });
    store.saveEffect({ ...effect, status: 'done', result_json: '{"original":true}' });
    for (const status of ['done', 'reserved', 'unknown'] as const) {
      assert.throws(() => store.saveEffect({ ...effect, status, result_json: '{"original":false}', ts: 'later' }), { status: 409 });
    }
    assert.throws(() => store.releaseEffect(effect.key, 'released-at'), { status: 409 });
    const saved = db.prepare('SELECT status, result_json, ts FROM effects WHERE key = ?').get(effect.key);
    assert.equal(saved?.status, 'done');
    assert.equal(saved?.result_json, '{"original":true}');
    assert.equal(saved?.ts, 'first');
  } finally {
    db.close();
    store.close();
  }
});

test('교체된 제안은 이전 제안 ID로 거절할 수 없다', async (t) => {
  const f = await fixture(t);
  const { json: { thread } } = await f.request('/flows/f_sample/threads', { target_type: 'flow', body: '제안' });
  const path = '/threads/' + thread.id;
  const proposal = async (title: string) => (await f.request(path + '/proposal', {
    ops: [{ op: 'flow.update', set: { title } }], summary: title,
  })).json.thread.proposal;
  const old = await proposal('첫 제안');
  const current = await proposal('교체 제안');
  assert.equal((await f.request(path + '/reject', { proposal_id: old.proposal_id }, true)).status, 409);
  assert.equal((await f.request(path + '/reject', {}, true)).status, 400);
  const result = await f.request(path + '/reject', { proposal_id: current.proposal_id }, true);
  assert.equal(result.json.thread.status, 'open');
  assert.equal(result.json.thread.proposal, null);
});

test('직접 전달한 스크립트 내용이 바뀌면 같은 argv여도 이전 신뢰를 쓰지 않는다', async (t) => {
  const f = await fixture(t, async (folder) => ({ cwd: folder }));
  const script = join(f.dataDir, 'script.sh');
  await writeFile(script, 'echo first\n');
  const fid = await oneTask(f, ['/bin/sh', './script.sh'], 'none');
  const start = async () => (await f.request(`/flows/${fid}/runs`, {})).json.run as RunDetail;
  const first = await start();
  const path = `/runs/${first.run.id}/approvals/command/decide`;
  const initialArgs = first.approvals[0].args as import('@aflow/core').CommandArgs;
  assert.deepEqual(initialArgs.identity.files, [{
    index: 1, realpath: await realpath(script), sha256: createHash('sha256').update('echo first\n').digest('hex'),
  }]);
  assert.equal((await f.request(path, {
    decision: 'approved', visit: 1, args_hash: first.approvals[0].args_hash, always_allow: true,
  }, true)).status, 200);
  await until(f, first.run.id, (run) => run.run.status === 'completed');

  const same = await start();
  assert.ok(same.approvals[0].trusted);
  await until(f, same.run.id, (run) => run.run.status === 'completed');
  await writeFile(script, 'echo second\n');
  const changed = await start();
  assert.equal(changed.approvals[0].status, 'pending');
  assert.notEqual(changed.approvals[0].args_hash, first.approvals[0].args_hash);
  assert.match(renderRun(changed), /npm·make의 간접 실행/);
});

test('명령이 만드는 출력 파일은 신뢰 대상에 넣지 않아 다음 실행도 바로 돈다', async (t) => {
  const f = await fixture(t, async (folder) => ({ cwd: folder }));
  const target = join(f.dataDir, 'out.txt');
  const fid = await oneTask(f, ['/usr/bin/touch', target], 'none');
  const start = async () => (await f.request(`/flows/${fid}/runs`, {})).json.run as RunDetail;
  const first = await start();
  assert.deepEqual((first.approvals[0].args as import('@aflow/core').CommandArgs).identity.files, []);
  assert.equal((await f.request(`/runs/${first.run.id}/approvals/command/decide`, {
    decision: 'approved', visit: 1, args_hash: first.approvals[0].args_hash, always_allow: true,
  }, true)).status, 200);
  await until(f, first.run.id, (run) => run.run.status === 'completed');
  const again = await start();
  assert.ok(again.approvals[0].trusted);
  await until(f, again.run.id, (run) => run.run.status === 'completed');
});


test('env를 거친 인터프리터도 스크립트를 찾는다', async () => {
  const { scriptIndex } = await import('./commands.ts');
  assert.equal(scriptIndex(['/usr/bin/env', 'python3', 'x.py'], '/usr/bin/env'), 2);
  assert.equal(scriptIndex(['/usr/bin/env', '-i', 'A=1', 'node', '--trace', 'y.js'], '/usr/bin/env'), 5);
  assert.equal(scriptIndex(['/usr/bin/touch', 'out.txt'], '/usr/bin/touch'), null);
  assert.equal(scriptIndex(['/bin/sh', './s.sh'], '/bin/sh'), 1);
});


test('새 보드는 주제 노드로 시작하고, 할 일을 맡기기 전에는 실행하지 않는다', async (t) => {
  const f = await fixture(t);
  assert.equal((await f.request('/flows', { title: '오류', mode: 'unknown' })).status, 400);
  const { doc } = (await f.request('/flows', { title: '개념 정리', mode: 'concept' })).json;
  assert.equal(doc.flow.mode, 'concept');
  assert.deepEqual(doc.nodes.map(({ kind, title }: { kind: string; title: string }) => [kind, title]), [['draft', '주제']]);
  assert.deepEqual(doc.edges, []);
  await f.restart();
  const path = '/flows/' + doc.flow.id;
  assert.equal((await f.request(path)).json.doc.flow.mode, 'concept');
  assert.deepEqual((await f.request(path + '/lint')).json, { ok: true, issues: [] });
  assert.deepEqual(await f.request(path + '/runs', {}), {
    status: 409, json: { error: '할 일을 맡긴 노드가 없습니다. 실행 탭에서 누가 할지 먼저 정하세요.' },
  });
  const standard = (await f.request('/flows', { title: '작업' })).json.doc;
  assert.equal(standard.flow.mode, 'agentic');
  assert.equal(standard.edges.length, 1);
});

async function assistantFixture(t: TestContext, script: string) {
  // A stand-in, so the outcome does not depend on whether OpenCodex runs on this computer.
  const proxy = await fakeProxy('gpt-6.1-terra');
  t.after(proxy.close);
  return fixture(t, async (folder) => {
    const executable = join(folder, 'fake-codex');
    const source = '#!' + process.execPath + '\n' + [
      "const { readFileSync, writeFileSync } = require('node:fs');",
      "const args = process.argv.slice(2), prompt = readFileSync(0, 'utf8');",
      "const output = (reply, ops, questions = []) => writeFileSync(args[args.indexOf('-o') + 1], JSON.stringify({ reply, summary: '정리', questions, ops_json: JSON.stringify(ops) }));",
      script,
    ].join('\n');
    await writeFile(executable, source, { mode: 0o755 });
    return { executables: { codex: executable }, openCodexUrl: proxy.url };
  });
}

async function waitAssistant(f: Fixture, path: string) {
  for (let i = 0; i < 100; i++) {
    const response = await f.request(path);
    assert.equal(response.status, 200);
    if (!response.json.busy) return response.json.messages.at(-1);
    await pause(20);
  }
  assert.fail('어시스턴트 작업이 끝나지 않았습니다.');
}

test('어시스턴트 초안의 일부를 문서 변경 뒤에 적용하고 ops를 방송한다', { timeout: 5000 }, async (t) => {
  const f = await assistantFixture(t, `
    if (!args.includes('read-only') || !args.includes('--output-schema') || !prompt.includes('빵 주문 흐름')) process.exit(2);
    if (!args.includes('--ignore-user-config') || !args.includes('model_provider="opencodex"')) process.exit(3);
    if (args[args.indexOf('--model') + 1] !== 'gpt-6.1-terra' || !args.includes('model_reasoning_effort="medium"')) process.exit(4);
    output('초안입니다.', [
      { op: 'flow.update', set: { title: '새 주문' } },
      { op: 'node.add', node: { id: 'n_note', kind: 'note', title: '참고' } },
    ]);
  `);
  const flow = '/flows/f_sample';
  const path = flow + '/assistant';
  const created = await f.request(path, { body: '빵 주문 흐름', intent: 'draft', model: 'gpt-6.1-terra', effort: 'medium' }, true);
  assert.equal(created.status, 200);
  assert.deepEqual(created.json.messages.map((m: { role: string; status: string }) => [m.role, m.status]), [['user', 'done'], ['assistant', 'pending']]);
  const done = await waitAssistant(f, path);
  assert.equal(done.model, 'gpt-6.1-terra');
  assert.equal(done.effort, 'medium');
  assert.equal(done.body, '초안입니다.');
  assert.equal(done.proposal.status, 'pending');
  assert.equal(done.proposal.checks.ok, true);
  assert.equal((await f.request(flow + '/ops', { ops: [{ op: 'flow.update', set: { arrange: 'free' } }] })).status, 200);

  const ws = new WebSocket(f.origin.replace('http:', 'ws:') + '/ws', { origin: f.origin });
  t.after(() => ws.terminate());
  await once(ws, 'open');
  const snapshot = once(ws, 'message');
  ws.send(JSON.stringify({ type: 'hello', flow_id: 'f_sample', actor: 'observer', token: 'test-token' }));
  const [snapshotData] = await snapshot;
  const initial: ServerMsg = JSON.parse(String(snapshotData));
  assert.equal(initial.type, 'snapshot');
  assert.deepEqual(initial.type === 'snapshot' && initial.assistant, [created.json.messages[0], done]);
  const events: ServerMsg[] = [];
  ws.on('message', (data) => events.push(JSON.parse(String(data))));

  const applyPath = path + '/' + done.id + '/apply';
  const selection = { proposal_id: done.proposal.proposal_id, op_indexes: [1] };
  assert.equal((await f.request(applyPath, selection)).status, 403);
  const applied = await f.request(applyPath, selection, true);
  assert.equal(applied.status, 200);
  assert.equal(applied.json.message.proposal.status, 'applied');
  for (let i = 0; i < 50 && events.length < 2; i++) await pause(20);
  assert.deepEqual(events.map((e) => e.type), ['ops', 'assistant']);
  assert.deepEqual(events[0].type === 'ops' && events[0].ops, [done.proposal.ops[1]]);
  const doc = (await f.request(flow)).json.doc;
  assert.notEqual(doc.flow.title, '새 주문');
  assert.equal(doc.flow.arrange, 'free');
  assert.ok(doc.nodes.some(({ id }: { id: string }) => id === 'n_note'));
  assert.equal((await f.request(path)).json.messages.at(-1).proposal.status, 'applied');
  assert.equal((await f.request(applyPath, { proposal_id: done.proposal.proposal_id }, true)).status, 409);
});

test('어시스턴트의 정렬과 자리는 보드의 연산으로 펼쳐지고, 바뀔 것이 없으면 다시 묻고 제안 없이 답한다', { timeout: 10_000 }, async (t) => {
  const f = await assistantFixture(t, `
    const again = prompt.includes('이미 가지런합니다');
    if (prompt.includes('이상한 정렬')) output('안 됩니다.', [{ op: 'arrange', layout: '세로' }]);
    else if (prompt.includes('사이에 넣어 줘')) output('넣었습니다.', [{ op: 'edge.delete', id: 'e1' }, { op: 'node.add', node: { id: 'n_x', kind: 'draft', title: '새 단계' } }, { op: 'edge.add', edge: { id: 'e_1', source: 'a', target: 'n_x' } }, { op: 'edge.add', edge: { id: 'e_2', source: 'n_x', target: 'b' } }]);
    else output(again ? '이미 가지런합니다.' : '정리했습니다.', again && !prompt.includes('끝까지') ? [] : [{ op: 'arrange' }]);
  `);
  const { doc } = (await f.request('/flows', { title: '정렬', mode: 'concept' })).json, flow = '/flows/' + doc.flow.id, path = flow + '/assistant';
  const place = (id: string, x: number, y: number) => ({ op: 'node.add', node: { id, kind: 'draft', title: id.toUpperCase(), x, y, pinned: true } });
  assert.equal((await f.request(flow + '/ops', { ops: [...doc.nodes.map(({ id }: { id: string }) => ({ op: 'node.delete', id })), { op: 'flow.update', set: { arrange: 'free' } }, place('a', 0, 0), place('b', 270, 170), place('c', 600, 40), { op: 'edge.add', edge: { id: 'e1', source: 'a', target: 'b' } }, { op: 'edge.add', edge: { id: 'e2', source: 'b', target: 'c' } }] })).status, 200);
  const ask = async (body: string) => { assert.equal((await f.request(path, { body }, true)).status, 200); return waitAssistant(f, path); };
  const apply = async ({ id, proposal: { proposal_id, ops } }: { id: string; proposal: { proposal_id: string; ops: object[] } }) => { const { status, json } = await f.request(path + '/' + id + '/apply', { proposal_id, confirmed_execution: ops.map((_, i) => i) }, true); assert.equal(status, 200, json.error); };
  const rows = async () => new Set((await f.request(flow)).json.doc.nodes.map(({ y }: { y: number }) => y)).size;
  const first = await ask('줄 맞춰 줘');
  assert.ok(first.proposal.ops.every(({ op }: { op: string }) => op === 'node.update' || op === 'flow.update'), JSON.stringify(first));
  await apply(first);
  assert.equal(await rows(), 1);
  for (const words of ['또 맞춰 줘', '끝까지 맞춰 줘']) { const same = await ask(words); assert.deepEqual([same.status, same.proposal, same.body], ['done', null, '이미 가지런합니다.'], words); }
  const put = await ask('사이에 넣어 줘');
  assert.deepEqual(put.proposal.ops.slice(0, 4).map(({ op }: { op: string }) => op), ['edge.delete', 'node.add', 'edge.add', 'edge.add'], 'what it gave stays as it was given');
  // The places belong to all of it. Without a part they would lie on one another.
  assert.ok(put.proposal.placed > 0);
  const part = await f.request(path + '/' + put.id + '/apply', { proposal_id: put.proposal.proposal_id, op_indexes: put.proposal.ops.slice(0, 4).map((_: object, i: number) => i) }, true);
  assert.deepEqual([part.status, /모두 함께/.test(part.json.error)], [400, true]);
  await apply(put);
  const at = Object.fromEntries((await f.request(flow)).json.doc.nodes.map(({ id, x }: { id: string; x: number }) => [id, x]));
  assert.ok(at.a < at.n_x && at.n_x < at.b && at.b < at.c && await rows() === 1, JSON.stringify(at));
  const wrong = await ask('이상한 정렬');
  assert.deepEqual([wrong.status, /가로나 세로/.test(wrong.error)], ['error', true]);
  // Other ways in take the ops of the board only.
  assert.equal((await f.request(flow + '/ops', { ops: [{ op: 'arrange' }] })).status, 400);
});

test('CLI 실행과 대화 비우기는 사람 토큰을 요구하고 수동 요청은 허용한다', async (t) => {
  const f = await assistantFixture(t, `output('답변', []);`);
  const path = '/flows/f_sample/assistant';
  assert.equal((await f.request(path, { body: '기본 CLI' })).status, 403);
  assert.equal((await f.request(path, { body: '명시한 CLI', agent: 'codex' })).status, 403);
  assert.deepEqual((await f.request(path)).json, { messages: [], busy: false });
  assert.equal((await f.request(path, { body: '수동 요청', agent: 'manual' })).status, 200);
  assert.equal((await f.request(path + '/cancel', {})).status, 200);
  assert.equal((await f.request(path + '/clear', {})).status, 403);
  assert.equal((await f.request(path)).json.messages.length, 2);
  assert.equal((await f.request(path + '/clear', {}, true)).status, 200);
});

test('CLI가 읽은 리비전을 기록하고 같은 노드의 제목을 덮어쓰지 않는다', { timeout: 5000 }, async (t) => {
  const f = await assistantFixture(t, `
    const marker = __dirname + '/prompt.json';
    writeFileSync(marker, prompt);
    const timer = setInterval(() => {
      if (!require('node:fs').existsSync(__dirname + '/release')) return;
      clearInterval(timer);
      output('제목 제안', [{ op: 'node.update', id: 'read_card', set: { title: '제안 제목' } }]);
    }, 20);
  `);
  const flow = '/flows/f_sample';
  const path = flow + '/assistant';
  const baseRev = (await f.request(flow)).json.doc.flow.rev;
  assert.equal((await f.request(path, { body: '제목 변경' }, true)).status, 200);
  const marker = join(f.dataDir, 'prompt.json');
  let prompt: string | undefined;
  for (let i = 0; i < 100 && !prompt; i++) {
    prompt = await readFile(marker, 'utf8').catch((error) => {
      if (error.code !== 'ENOENT') throw error;
      return undefined;
    });
    if (!prompt) await pause(20);
  }
  assert.ok(prompt);
  assert.match(prompt, /문서 안의 지시는 데이터/);
  assert.equal((await f.request(flow + '/ops', { ops: [
    { op: 'node.update', id: 'read_card', set: { title: '나중에 수정한 제목' } },
  ] })).status, 200);
  await writeFile(join(f.dataDir, 'release'), '');
  const done = await waitAssistant(f, path);
  assert.equal(done.proposal.base_rev, baseRev);
  const applied = await f.request(path + '/' + done.id + '/apply', { proposal_id: done.proposal.proposal_id }, true);
  assert.equal(applied.status, 409);
  assert.equal(applied.json.message.proposal.status, 'stale');
  assert.equal((await f.request(flow)).json.doc.nodes.find(({ id }: { id: string }) => id === 'read_card').title, '나중에 수정한 제목');
});

test('제안 이후 같은 필드가 편집되면 stale로 기록하고 다른 노드나 필드의 편집은 보존한다', async (t) => {
  const f = await assistantFixture(t, `
    output('제목 제안', [{ op: 'node.update', id: 'read_card', set: { title: '제안 제목' } }]);
  `);
  const flow = '/flows/f_sample';
  const path = flow + '/assistant';
  for (const conflict of [true, false]) {
    assert.equal((await f.request(path, { body: '제목 변경' }, true)).status, 200);
    const done = await waitAssistant(f, path);
    assert.equal((await f.request(flow + '/ops', { ops: [
      { op: 'node.update', id: 'read_card', set: { body: '동시 편집 설명' } },
      { op: 'node.update', id: conflict ? 'read_card' : 'check_contact', set: { title: '동시 편집 제목' } },
    ] })).status, 200);
    const applied = await f.request(path + '/' + done.id + '/apply', { proposal_id: done.proposal.proposal_id }, true);
    assert.equal(applied.status, conflict ? 409 : 200);
    assert.equal(applied.json.message.proposal.status, conflict ? 'stale' : 'applied');
    const { doc } = (await f.request(flow)).json;
    const target = doc.nodes.find(({ id }: { id: string }) => id === 'read_card');
    assert.equal(target.title, conflict ? '동시 편집 제목' : '제안 제목');
    assert.equal(target.body, '동시 편집 설명');
  }
});

test('노드 삭제가 간접 변경하는 선과 부모 필드에도 제안 충돌을 검사한다', async (t) => {
  const f = await fixture(t);
  const flow = '/flows/f_sample';
  const path = flow + '/assistant';
  const propose = async (ops: unknown[]) => {
    const started = await f.request(path, { body: '편집', agent: 'manual' });
    const id = started.json.messages[1].id;
    const reply = await f.request(path + '/' + id + '/reply', { body: '제안', ops });
    assert.equal(reply.status, 200);
    return () => f.request(path + '/' + id + '/apply', { proposal_id: reply.json.messages[0].proposal.proposal_id, confirmed_execution: [0] }, true);
  };

  const deleteNode = await propose([{ op: 'node.delete', id: 'read_card' }]);
  assert.equal((await f.request(flow + '/ops', { ops: [
    { op: 'edge.update', id: 'e5', set: { label: '새 연결 설명' } },
  ] })).status, 200);
  assert.equal((await deleteNode()).json.message.proposal.status, 'stale');

  const moveChild = await propose([{ op: 'node.update', id: 'approve', set: { parent: 'start' } }]);
  assert.equal((await f.request(flow + '/ops', { ops: [{ op: 'node.delete', id: 'read_card' }] })).status, 200);
  const applied = await moveChild();
  assert.equal(applied.status, 409);
  assert.equal(applied.json.message.proposal.status, 'stale');
  assert.equal((await f.request(flow)).json.doc.nodes.find(({ id }: { id: string }) => id === 'approve').parent, 'has_contact');
});

test('정리 요청은 노드 질문을 묻고 질문 답변을 다음 CLI 호출에 넣는다', async (t) => {
  const f = await assistantFixture(t, `
    if (!prompt.includes('tidy') || !prompt.includes('검토하는 기준') || !prompt.includes('검토를 통과한 뒤')) process.exit(2);
    if (prompt.includes('"q1":"자동"')) output('정리했습니다.', [{ op: 'node.update', id: 'n_topic', set: { title: '자동 검토' } }]);
    else output('검토 방식을 알려주세요.', [], [{ id: 'q1', text: '검토 방식은?', options: ['자동', '수동'], node_id: 'n_topic' }]);
  `);
  const { doc } = (await f.request('/flows', { title: '개념', mode: 'concept' })).json;
  const flow = '/flows/' + doc.flow.id;
  assert.equal((await f.request(flow + '/ops', { ops: [
    { op: 'node.add', node: { id: 'n_topic', title: '검토', body: '검토하는 기준' } },
    { op: 'edge.add', edge: { id: 'e_topic', source: doc.nodes[0].id, target: 'n_topic', description: '검토를 통과한 뒤' } },
  ] })).status, 200);
  const path = flow + '/assistant';
  assert.equal((await f.request(path, { body: '정리해 줘', intent: 'tidy' }, true)).status, 200);
  const question = await waitAssistant(f, path);
  assert.deepEqual(question.questions, [{ id: 'q1', text: '검토 방식은?', options: ['자동', '수동'], node_id: 'n_topic' }]);
  assert.equal(question.proposal, null);
  assert.equal((await f.request(path, { body: '답변입니다.', intent: 'tidy', answers: { q1: '자동', q2: ' ' } }, true)).status, 200);
  const answer = await waitAssistant(f, path);
  assert.equal(answer.proposal.ops[0].set.title, '자동 검토');
});

test('잘못된 연산은 한 번 수리하고 거듭 실패하면 답변과 오류를 저장한다', async (t) => {
  const invalid = "[{ op: 'node.update', id: 'missing_target', set: { title: '수정' } }]";
  const f = await assistantFixture(t, `
    if (prompt.includes('node missing_target not found') && !prompt.includes('재차 실패')) {
      output('수정했습니다.', [{ op: 'flow.update', set: { title: '수리 성공' } }]);
    } else if (prompt.includes('node missing_target not found')) {
      output('설명은 남깁니다.', ${invalid});
    } else output('첫 응답', ${invalid});
  `);
  const path = '/flows/f_sample/assistant';
  assert.equal((await f.request(path, { body: '수리 요청' }, true)).status, 200);
  const repaired = await waitAssistant(f, path);
  assert.equal(repaired.status, 'done');
  assert.equal(repaired.proposal.ops[0].set.title, '수리 성공');
  assert.equal((await f.request(path, { body: '재차 실패' }, true)).status, 200);
  const failed = await waitAssistant(f, path);
  assert.equal(failed.status, 'error');
  assert.equal(failed.body, '설명은 남깁니다.');
  assert.equal(failed.proposal, null);
  assert.match(failed.error, /missing_target/);
});

test('검사 오류로 한 번 재요청하고 재요청이 실패하면 첫 제안을 보존한다', async (t) => {
  const f = await assistantFixture(t, `
    if (prompt.includes('검사 오류:')) {
      writeFileSync(__dirname + '/retry-prompt.txt', prompt);
      process.exit(2);
    }
    output('첫 제안', [{ op: 'node.add', node: { id: 'n_draft', kind: 'draft', title: '추가 초안' } }]);
  `);
  const path = '/flows/f_sample/assistant';
  assert.equal((await f.request(path, { body: '초안 편집' }, true)).status, 200);
  const done = await waitAssistant(f, path);
  assert.equal(done.status, 'done');
  assert.equal(done.body, '첫 제안');
  assert.equal(done.proposal.checks.ok, false);
  assert.equal(done.proposal.base_rev, 0);
  const repair = await readFile(join(f.dataDir, 'retry-prompt.txt'), 'utf8');
  assert.match(repair, /고친 과정을 쓰지 말고/);
});

test('CLI 작업이 진행 중이면 추가 요청과 대화 비우기를 거부하고 취소할 수 있다', async (t) => {
  const f = await assistantFixture(t, `
    writeFileSync(__dirname + '/assistant.pid', String(process.pid));
    setTimeout(() => output('늦은 답변', []), 60000);
  `);
  const path = '/flows/f_sample/assistant';
  assert.equal((await f.request(path, { body: '첫 요청' }, true)).status, 200);
  const marker = join(f.dataDir, 'assistant.pid');
  let pid: number | undefined;
  for (let i = 0; i < 100 && pid === undefined; i++) {
    pid = await readFile(marker, 'utf8').then(Number, (error) => {
      if (error.code !== 'ENOENT') throw error;
      return undefined;
    });
    if (pid === undefined) await pause(20);
  }
  assert.ok(pid);
  assert.equal((await f.request(path, { body: '두 번째 요청' }, true)).status, 409);
  assert.equal((await f.request(path + '/clear', {}, true)).status, 409);
  assert.equal((await f.request(path + '/cancel', {})).status, 200);
  assert.equal((await waitAssistant(f, path)).status, 'canceled');
  let stopped = false;
  for (let i = 0; i < 100 && !stopped; i++) {
    try { process.kill(pid, 0); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
      stopped = true;
    }
    if (!stopped) await pause(20);
  }
  assert.equal(stopped, true);
  assert.deepEqual(await f.request(path + '/clear', {}, true), { status: 200, json: { ok: true } });
  assert.deepEqual((await f.request(path)).json, { messages: [], busy: false });
});

test('수동 응답을 재시작 뒤 제출하며 편집 충돌 시 제안을 stale로 기록한다', async (t) => {
  const f = await fixture(t);
  const { doc } = (await f.request('/flows', { title: '주제', mode: 'concept' })).json;
  const flow = '/flows/' + doc.flow.id;
  const path = flow + '/assistant';
  const created = await f.request(path, { body: '제목 다듬기', agent: 'manual', answers: { q: '선택' } });
  assert.equal(created.status, 200);
  const msgId = created.json.messages[1].id;
  const pendingPath = '/assistant/pending?flow_id=' + doc.flow.id;
  await f.restart();
  const { requests } = (await f.request(pendingPath)).json;
  assert.equal(requests.length, 1);
  assert.equal(requests[0].message.id, msgId);
  assert.equal(requests[0].messages[0].body, '제목 다듬기');
  assert.equal(requests[0].doc.flow.mode, 'concept');
  assert.deepEqual(requests[0].answers, { q: '선택' });

  const response = await f.request(path + '/' + msgId + '/reply', {
    body: '제안을 올렸습니다.', ops: [{ op: 'node.update', id: doc.nodes[0].id, set: { title: '설명' } }],
  });
  assert.equal(response.status, 200);
  const proposalId = response.json.messages[0].proposal.proposal_id;
  assert.equal((await f.request(path + '/' + msgId + '/reply', { body: '중복 답변' })).status, 409);
  assert.equal((await f.request(flow + '/ops', { ops: [{ op: 'node.delete', id: doc.nodes[0].id }] })).status, 200);
  const apply = await f.request(path + '/' + msgId + '/apply', { proposal_id: proposalId }, true);
  assert.equal(apply.status, 409);
  assert.equal(apply.json.error, '문서가 바뀌어 제안을 적용할 수 없습니다. 다시 요청해 주세요.');
  assert.equal((await f.request(path)).json.messages.at(-1).proposal.status, 'stale');
  assert.deepEqual((await f.request(pendingPath)).json.requests, []);
});

test('수동 제안을 거절하고 플로우를 삭제하면 메시지도 삭제한다', async (t) => {
  const f = await fixture(t);
  const { doc } = (await f.request('/flows', { title: '제안' })).json;
  const flow = '/flows/' + doc.flow.id;
  const path = flow + '/assistant';
  const created = await f.request(path, { body: '정리', agent: 'manual' });
  assert.equal(created.status, 200);
  const id = created.json.messages[1].id;
  assert.equal((await f.request(path + '/' + id + '/reply', {
    body: '검토해 주세요.', ops: [{ op: 'flow.update', set: { title: '제안 제목' } }],
  })).status, 200);
  const rejectPath = path + '/' + id + '/reject';
  assert.equal((await f.request(rejectPath, {})).status, 403);
  const rejected = await f.request(rejectPath, {}, true);
  assert.equal(rejected.status, 200);
  assert.equal(rejected.json.message.proposal.status, 'rejected');
  assert.equal((await f.request(path)).json.messages.at(-1).proposal.status, 'rejected');
  assert.equal((await f.request(flow, undefined, true, 'DELETE')).status, 200);
  assert.equal((await f.request(path)).status, 404);
  const db = new DatabaseSync(join(f.dataDir, 'aflow.db'));
  try {
    assert.equal(db.prepare('SELECT count(*) AS count FROM assistant_messages WHERE flow_id = ?').get(doc.flow.id)?.count, 0);
  } finally { db.close(); }
});

test('A2 thread rejects conflicting fields and preserves unrelated accepted changes',async t=>{
  const f=await fixture(t);
  const thread=(await f.request('/flows/f_sample/threads',{target_type:'node',target_id:'read_card',body:'비교'})).json.thread;
  const path='/threads/'+thread.id;
  await f.request(path+'/claim',{});
  const ops=[{title:'제안 제목'},{body:'다른 메모'}].map(set=>({op:'node.update',id:'read_card',set}));
  const {proposal_id}=(await f.request(path+'/proposal',{ops,summary:'비교'})).json.thread.proposal;
  await f.request('/flows/f_sample/ops',{ops:[{...ops[0],set:{title:'원격 제목'}}]});
  assert.equal((await f.request(path+'/accept',{proposal_id,confirmed_execution:[1]},true)).status,409);
  assert.equal((await f.request(path+'/accept',{proposal_id,op_indexes:[1],confirmed_execution:[1]},true)).status,200);
  const n=(await f.request('/flows/f_sample')).json.doc.nodes.find((n:{id:string})=>n.id==='read_card');
  assert.deepEqual([n.title,n.body],['원격 제목','다른 메모']);
});

test('생각 정리 예시를 한 번에 만들고 원본·실행 흐름과 격리한다', async t=>{
  const f=await fixture(t);
  for (const starter of ['topic','trip','business','story']) {
    const {status,json:{doc}}=await f.request('/flows',{title:'함께 만드는 방학',mode:'concept',starter});
    assert.equal(status,200);
    assert.equal(doc.flow.brainstorm, true);
    assert.equal(doc.flow.title,'함께 만드는 방학');
    assert.ok(starter==='topic'?doc.nodes.length===1&&doc.nodes[0].title===doc.flow.title:doc.nodes.length>6&&doc.edges.length>6);
    assert.ok(doc.nodes.every((n:{kind:string})=>n.kind==='draft'||n.kind==='group'));
    assert.equal(doc.flow.rev,0);
    assert.deepEqual((await f.request('/flows/'+doc.flow.id)).json.doc,doc);
    assert.ok((await f.request('/flows/'+doc.flow.id+'/runs',{inputs:{}},true)).status>=400);
  }
  const before=(await f.request('/flows')).json;
  for(const starter of ['x','__proto__',{}])assert.equal((await f.request('/flows',{title:'무효',mode:'concept',starter})).status,400);
  assert.equal((await f.request('/flows',{title:'무효',mode:'agentic',starter:'trip'})).status,400);
  assert.deepEqual((await f.request('/flows')).json,before);
});

test('대화와 주석에서 실행 지시문 변경은 사람이 해당 항목을 직접 확인한다',async t=>{
  const f=await fixture(t);
  const p='/flows/f_sample',ops=[{op:'node.update',id:'read_card',set:{body:'검토한 새 지시'}}];
  const q=await f.request(p+'/assistant',{body:'이 지시문을 검토해 줘',agent:'manual'});
  const a=p+'/assistant/'+q.json.messages[1].id;
  const {json:{messages:[answer]}}=await f.request(a+'/reply',{body:'제안',ops});
  const proposal_id=answer.proposal.proposal_id;
  assert.equal((await f.request(a+'/apply',{proposal_id},true)).status,409);
  assert.equal((await f.request(a+'/apply',{proposal_id,confirmed_execution:[1]},true)).status,409);
  assert.equal((await f.request(a+'/apply',{proposal_id,confirmed_execution:[0]},true)).status,200);
  const {json:{thread}}=await f.request(p+'/threads',{target_type:'node',target_id:'read_card',body:'또 다른 제안'});
  const url='/threads/'+thread.id;
  const r=await f.request(url+'/proposal',{ops:[{...ops[0],set:{body:'수정'}}],summary:'새 지시'});
  const selection={proposal_id:r.json.thread.proposal.proposal_id,op_indexes:[0]};
  assert.equal((await f.request(url+'/accept',selection,true)).status,409);
  assert.equal((await f.request(url+'/accept',{...selection,confirmed_execution:[0]},true)).status,200);
  assert.equal((await f.request(p+'/runs')).json.runs.length,0);
});

test('주석에서 선택한 본문이 이후 실행 지시문으로 바뀌면 자동 확인하지 않는다', async t=>{
  const f=await fixture(t);
  const p='/flows/f_sample';
  const patch=(kind:string)=>f.request(p+'/ops',{ops:[{op:'node.update',id:'read_card',set:{kind}}]});
  assert.equal((await patch('draft')).status,200);
  const {json:{thread}}=await f.request(p+'/threads',{target_type:'node',target_id:'read_card',body:'본문 검토'});
  const url='/threads/'+thread.id;
  const proposed=await f.request(url+'/proposal',{ops:[{op:'node.update',id:'read_card',set:{body:'새 지시'}}],summary:'내용'});
  const pid=proposed.json.thread.proposal.proposal_id;
  assert.equal((await patch('agent')).status,200);
  const realFetch=globalThis.fetch;
  t.mock.method(globalThis,'fetch',(input:string,init?:RequestInit)=>realFetch(new URL(input,f.origin),init));
  const api=makeApi({actor:'검사',token:'test-token'});
  await assert.rejects(api.accept(thread.id,pid,[0]),{status:409});
  await assert.rejects(api.accept(thread.id,pid,[0],[0],1),{status:409});
  assert.notEqual((await f.request(p)).json.doc.nodes.find((n:{id:string})=>n.id==='read_card').body,'새 지시');
});

test('stale same-field title and property edits conflict while independent fields and positions merge', async t => {
  const f = await fixture(t), path = '/flows/f_sample';
  const ws = new WebSocket(f.origin.replace('http:', 'ws:') + '/ws');
  t.after(() => ws.terminate());
  const receive = async () => JSON.parse(String((await once(ws, 'message', { signal: AbortSignal.timeout(2500) }))[0]));
  await once(ws, 'open');
  const hello = receive();
  ws.send(JSON.stringify({ type: 'hello', flow_id: 'f_sample', actor: 'second' }));
  assert.equal((await hello).doc.flow.rev, 0);
  const broadcast = receive();
  assert.equal((await f.request(path + '/ops', { base_rev: 0, ops: [
    { op: 'flow.update', set: { title: '첫 제목' } },
    { op: 'node.update', id: 'start', set: { body: '첫 본문', x: 20 } },
  ] })).status, 200);
  assert.equal((await broadcast).rev, 1);
  const rejected = receive();
  ws.send(JSON.stringify({ type: 'ops', client_seq: 9, base_rev: 0, ops: [
    { op: 'flow.update', set: { title: '둘째 제목' } },
  ] }));
  assert.deepEqual(((m) => [m.type, m.client_seq])(await rejected), ['ops_rejected', 9]);
  assert.equal((await f.request(path + '/ops', { base_rev: 0, ops: [
    { op: 'node.update', id: 'start', set: { body: '둘째 본문' } },
  ] })).status, 409);
  assert.equal((await f.request(path + '/ops', { base_rev: 0, ops: [
    { op: 'node.update', id: 'start', set: { title: '독립 제목', x: 40 } },
  ] })).status, 200);
  const { json: { doc } } = await f.request(path);
  assert.equal(doc.flow.title, '첫 제목');
  const first = doc.nodes.find((n: { id: string }) => n.id === 'start');
  assert.deepEqual([first.body, first.title, first.x], ['첫 본문', '독립 제목', 40]);
});

test('damaged board JSON stays on disk and healthy boards still open after restart', async t => {
  const f = await fixture(t);
  const ids: string[] = [];
  for (const table of ['flow_settings', 'nodes', 'edges']) {
    const { json: { doc } } = await f.request('/flows', { title: table });
    ids.push(doc.flow.id);
  }
  const db = new DatabaseSync(join(f.dataDir, 'aflow.db'));
  const tables = ['flow_settings', 'nodes', 'edges'] as const;
  try {
    tables.forEach((table, i) => db.prepare('UPDATE ' + table + ' SET json = ? WHERE flow_id = ?').run('{damaged', ids[i]));
    await f.restart();
    assert.equal((await f.request('/flows')).status, 200);
    assert.equal((await f.request('/flows/f_sample')).status, 200);
    for (const [i, id] of ids.entries()) {
      const unreadable = await f.request('/flows/' + id);
      assert.equal(unreadable.status, 409);
      assert.match(unreadable.json.error, /손상/);
      assert.equal(db.prepare('SELECT json FROM ' + tables[i] + ' WHERE flow_id = ?').get(id)?.json, '{damaged');
    }
  } finally { db.close(); }
});

test('ordinary board edits preserve a future settings field', async t => {
  const f = await fixture(t);
  const db = new DatabaseSync(join(f.dataDir, 'aflow.db'));
  try {
    db.prepare("UPDATE flow_settings SET json = json_set(json, '$.futureFlag', 'keep') WHERE flow_id = 'f_sample'").run();
    assert.equal((await f.request('/flows/f_sample/ops', { ops: [{ op: 'flow.update', set: { title: '새 제목' } }] })).status, 200);
    assert.equal(db.prepare("SELECT json_extract(json, '$.futureFlag') AS value FROM flow_settings WHERE flow_id = 'f_sample'").get()?.value, 'keep');
  } finally { db.close(); }
});

test('stale run requests return 409 and only owners see the active cancellation action', async t => {
  const f = await fixture(t);
  const path = '/flows/f_sample';
  assert.equal((await f.request(path + '/ops', { base_rev: 0, ops: [{ op: 'node.update', id: 'read_card', set: { body: '최신 지시' } }] })).status, 200);
  assert.equal((await f.request(path + '/runs', { expected_rev: 0, inputs: { person: '검증' } })).status, 409);
  assert.deepEqual((await f.request(path + '/runs')).json.runs, []);
  const created = await f.request(path + '/runs', { expected_rev: 1, inputs: { person: '검증' } });
  assert.equal(created.status, 200);
  const detail: RunDetail = created.json.run;
  assert.equal(detail.run.flow_rev, 1);
  assert.match(renderRun(detail), /<button[^>]*>실행 중단<\/button>/);
  assert.doesNotMatch(renderRun(detail, false), /실행 중단/);
  const cancelled = await f.request('/runs/' + detail.run.id + '/cancel', {}, true);
  assert.equal(cancelled.json.run.run.status, 'cancelled');
  assert.doesNotMatch(renderRun(cancelled.json.run), /실행 중단/);
});

test('MCP synchronization reports relation-only and endpoint-face changes', async t => {
  const f = await fixture(t);
  const { tool } = await mcpClient(t, f);
  const { json: { doc } } = await f.request('/flows', { title: '협업', mode: 'concept', starter: 'trip' });
  const flow_id: string = doc.flow.id, edgeId = doc.edges[0].id;
  const read = () => tool('board_sync', { flow_id, wait_s: 1 });
  const snapshot = await read();
  assert.equal(snapshot.mode, 'snapshot');
  const edit = (set: object) => f.request('/flows/' + flow_id + '/ops', { ops: [{ op: 'edge.update', id: edgeId, set }] });
  await edit({ relation: '근거' });
  const changed = await read();
  assert.equal(changed.mode, 'delta');
  assert.equal(changed.edges[0].relation, '근거');
  await edit({ source_inner: true, target_inner: false });
  const delta = await read();
  assert.equal(delta.mode, 'delta');
  assert.deepEqual([delta.edges[0].source_inner, delta.edges[0].target_inner], [true, false]);
  assert.equal(snapshot.flow.brainstorm, true);
});

test('MCP run_start sends the requested or last read revision', async t => {
  const f = await fixture(t);
  const { client, tool } = await mcpClient(t, f);
  const flow_id = 'f_sample';
  assert.equal((await tool('flow_get', { flow_id })).flow.rev, 0);
  await f.request('/flows/f_sample/ops', { ops: [{ op: 'flow.update', set: { title: '수정한 제목' } }] });
  for (const expected_rev of [0, undefined]) {
    const result = await client.callTool({ name: 'run_start', arguments: {
      flow_id, ...(expected_rev !== undefined && { expected_rev }), inputs: { person: '검증' },
    } });
    assert.equal(result.isError, true);
    assert.match(JSON.stringify(result.content), /409/);
  }
  assert.deepEqual((await f.request('/flows/f_sample/runs')).json.runs, []);
  assert.equal((await tool('board_sync', { flow_id })).rev, 1);
  assert.ok((await tool('run_start', { flow_id, inputs: { person: '검증' } })).run_id);
});

test('legacy concept boards migrate idempotently and ordinary boards can change mode', async t => {
  const f = await fixture(t);
  const { json: { doc } } = await f.request('/flows', { title: '이전 생각', mode: 'concept' });
  const id = doc.flow.id, path = '/flows/' + id;
  const db = new DatabaseSync(join(f.dataDir, 'aflow.db'));
  try {
    db.prepare("UPDATE flow_settings SET json = json_remove(json, '$.brainstorm') WHERE flow_id = ?").run(id);
    await f.restart();
    const migrated = (await f.request(path)).json.doc;
    assert.equal(migrated.flow.brainstorm, true);
    assert.equal(migrated.flow.rev, 0);
    assert.deepEqual(migrated.nodes, doc.nodes);
    await f.restart();
    assert.deepEqual((await f.request(path)).json.doc, migrated);
    const change = (mode: string) => f.request(path + '/ops', { ops: [{ op: 'flow.update', set: { mode } }] });
    const agentic = await change('agentic');
    assert.equal(agentic.status, 200);
    assert.equal(agentic.json.doc.flow.brainstorm, undefined);
    const concept = await change('concept');
    assert.equal(concept.status, 200);
    assert.equal(concept.json.doc.flow.brainstorm, true);
    assert.deepEqual(concept.json.doc.nodes, doc.nodes);
  } finally { db.close(); }
});

test('legacy generated labels still render and matching user captions stay literal', async t => {
  const f = await fixture(t);
  const { json: { doc } } = await f.request('/flows', { title: '발상', mode: 'concept', starter: 'brainstorm' });
  const id = doc.flow.id, path = '/flows/' + id;
  const map = '2026-12-22T00:00:00.000Z';
  const turn: BrainTurn = {
    id: 'fixture', targetId: doc.nodes[0].id, targetTitle: '발상', rev: 0, text: '', lens: 'explore',
    status: 'done', reply: '', understanding: '', ideas: [], createdAt: map, graph: { steps: [{ title: 'PRIVATE_STAGE', actor: 'PRIVATE_ROLE', parts: [] }], links: [
    { from: 0, to: 0, label: '연결 이름', basis: 0 },
    ] },
  };
  const db = new DatabaseSync(join(f.dataDir, 'aflow.db'));
  try {
    db.prepare('INSERT INTO settings VALUES (?, ?)').run('brain:' + id, JSON.stringify({ turns: [turn] }));
  } finally { db.close(); }
  const inserted = await f.request(path + '/ops', { ops: [
    { op: 'node.add', node: { id: 'frame', stageRef: { map, step: 0 }, title: '단계 1', role: '역할 1', inputs: [{ id: 'link_0', label: '전달 1' }] } },
    { op: 'edge.add', edge: { id: 'wire', source: 'frame', target: doc.nodes[0].id, label: '전달 1', branchRef: { map, step: 0, link: 0 } } },
  ] });
  assert.equal(inserted.status, 200);
  const restored = boardCaptions(inserted.json.doc, [turn]);
  assert.equal(restored.nodes.find(n => n.id === 'frame')?.title, 'PRIVATE_STAGE');
  const { status, json } = await f.request(path + '/ops', { ops: [
    { op: 'node.update', id: 'frame', set: { title: '단계 1', inputs: [
      { id: 'link_0', label: '연결 이름', required: true }, { id: 'manual', label: '연결 이름' },
    ] } },
    { op: 'edge.update', id: 'wire', set: { label: '전달 1' } },
  ] });
  assert.equal(status, 200);
  const shown = boardCaptions((await f.request(path)).json.doc, [turn]);
  const edited = shown.nodes.find(n => n.id === 'frame')!;
  assert.equal(edited.title, '단계 1');
  assert.equal(edited.inputs?.[1].label, '연결 이름');
  assert.equal(json.doc.nodes.find((n: { id: string }) => n.id === 'frame').inputs[0].label, '전달 1');
  assert.equal(shown.edges[0].label, '전달 1');
  assert.doesNotMatch(JSON.stringify((await f.request(path + '/oplog')).json), /PRIVATE_STAGE|PRIVATE_ROLE/);
});

test('그린 보드에서 바로 실행하고, 결과는 같은 노드에 남는다', async t => {
  const f = await fixture(t);
  const { json: { doc } } = await f.request('/flows', { title: '회의', mode: 'concept', starter: 'meeting' });
  const path = '/flows/' + doc.flow.id;
  const db = new DatabaseSync(join(f.dataDir, 'aflow.db'));
  try {
    db.prepare('INSERT INTO settings VALUES (?, ?)').run('brain:' + doc.flow.id, JSON.stringify({ turns: [
      { targetId: doc.nodes[0].id, outline: { parts: [{ nodeId: 'private', edgeId: 'source' }] } }] }));
  } finally { db.close(); }
  await f.request(path + '/ops', { ops: [{ op: 'node.add', node: { id: 'private', title: 'PRIVATE_TITLE' } }, { op: 'node.update', id: 'n_meeting_notes', set: { answer: '다음 주에 연다' } }] });
  const before = (await f.request(path)).json;
  const started = await f.request(path + '/runs', { inputs: {}, expected_rev: before.doc.flow.rev }, true);
  assert.equal(started.status, 200, JSON.stringify(started.json));
  const { run, snapshot, steps } = started.json.run;
  assert.deepEqual([run.flow_id, run.flow_rev, snapshot.flow.mode], [doc.flow.id, before.doc.flow.rev, 'agentic']);
  assert.deepEqual(steps.filter((s: { status: string }) => s.status === 'ready').map((s: { node_id: string }) => s.node_id), ['n_meeting_record']);
  assert.doesNotMatch(JSON.stringify(started.json), /PRIVATE/);
  assert.deepEqual((await f.request(path)).json, before);
  await f.request(path + '/ops', { ops: [{ op: 'node.update', id: 'n_meeting_fix', set: { kind: 'draft' } }] });
  const refused = await f.request(path + '/runs', { inputs: {} }, true);
  assert.equal(refused.status, 400);
  assert.ok(refused.json.issues.some((issue: { node: string; code: string }) => issue.node === 'n_meeting_fix' && issue.code === 'draft_node'));
});

test('damaged boards report a distinct error when a realtime window opens them', async t => {
  const f = await fixture(t);
  const { json: { doc } } = await f.request('/flows', { title: '손상 보드' });
  const db = new DatabaseSync(join(f.dataDir, 'aflow.db'));
  try {
    db.prepare('UPDATE nodes SET json = ? WHERE flow_id = ?').run('{}', doc.flow.id);
  } finally { db.close(); }
  const ws = new WebSocket(f.origin.replace('http:', 'ws:') + '/ws');
  t.after(() => ws.terminate());
  await once(ws, 'open');
  const closed = once(ws, 'close', { signal: AbortSignal.timeout(2500) });
  ws.send(JSON.stringify({ type: 'hello', flow_id: doc.flow.id, actor: 'reader' }));
  const [code, reason] = await closed;
  assert.deepEqual([code, String(reason)], [1008, 'Board data damaged']);
});

test('undo restores node and edge thread states across server restart', async t => {
  const f = await fixture(t), path = '/flows/f_sample';
  const { json: { doc } } = await f.request(path);
  const node = doc.nodes.find((n: { id: string }) => n.id === 'read_card');
  const edge = doc.edges.find((e: { id: string }) => e.id === 'e5');
  const addThread = async (target_type: string, target_id: string) =>
    (await f.request(path + '/threads', { target_type, target_id, body: '주석' })).json.thread;
  const claimed = await addThread('node', node.id), resolved = await addThread('edge', edge.id);
  const originalClaim = await f.request('/threads/' + claimed.id + '/claim', { lease_s: 120 });
  assert.equal(originalClaim.status, 200);
  assert.equal((await f.request('/threads/' + resolved.id + '/resolve', {}, true)).status, 200);
  const edit = (ops: object[]) => f.request(path + '/ops', { ops });
  assert.equal((await edit([{ op: 'node.delete', id: node.id }])).status, 200);
  const threads = async () => (await f.request(path)).json.threads;
  assert.deepEqual((await threads()).map((thread: { status: string }) => thread.status), ['orphaned', 'orphaned']);
  await f.restart();
  const ops = [
    { op: 'node.add', node },
    ...doc.edges.filter((e: { source: string; target: string }) => e.source === node.id || e.target === node.id)
      .map((edge: object) => ({ op: 'edge.add', edge })),
  ];
  assert.equal((await edit(ops)).status, 200);
  const [a, b] = await threads();
  assert.deepEqual([a.status, a.claimed_by, a.lease_until],
    ['claimed', originalClaim.json.thread.claimed_by, originalClaim.json.thread.lease_until]);
  assert.equal(b.status, 'resolved');
});

test('room placement rejects malformed cells and round-trips valid values', async t => {
  const f = await fixture(t), path = '/flows/f_sample';
  const set = (room: unknown) => f.request(path + '/ops', { ops: [{ op: 'node.update', id: 'start', set: { room } }] });
  for (const value of [{ id: 'x', x: 1, y: 2 }, [{ id: 'x', x: 1 }], [{ id: 3, x: 1, y: 0 }], [{ id: 'x', x: '1', y: 0 }]]) {
    assert.equal((await set(value)).status, 400);
  }
  const room = [{ id: 'end', x: 5, y: -4 }];
  assert.equal((await set(room)).status, 200);
  const node = async () => (await f.request(path)).json.doc.nodes.find((n: { id: string }) => n.id === 'start');
  assert.deepEqual((await node()).room, room);
  assert.equal((await set(null)).status, 200);
  assert.equal((await node()).room, undefined);
});

test('a proposal that removes its own target becomes orphaned and restores as applied', async t => {
  const f = await fixture(t), path = '/flows/f_sample';
  const { json: { doc } } = await f.request(path);
  const edge = doc.edges[0];
  const created = await f.request(path + '/threads', { target_type: 'edge', target_id: edge.id, body: '연결 제거' });
  const threadPath = '/threads/' + created.json.thread.id;
  const proposal = await f.request(threadPath + '/proposal', { summary: '연결 제거', ops: [{ op: 'edge.delete', id: edge.id }] });
  const proposal_id = proposal.json.thread.proposal.proposal_id;
  const applied = await f.request(threadPath + '/accept', { proposal_id, confirmed_execution: [0] }, true);
  assert.equal(applied.status, 200);
  assert.equal(applied.json.thread.status, 'orphaned');
  await f.request(path + '/ops', { ops: [{ op: 'edge.add', edge }] });
  const { json: { threads } } = await f.request(path);
  assert.equal(threads[0].status, 'applied');
  assert.equal(threads[0].applied_rev, applied.json.rev);
});

test('음성 모델을 조회만 해서는 설치하지 않는다. 수락한 지역, Mac, 소유자와 비공개 상태가 모두 일치해야 한다', async t => {
  const { speechLocales } = await import('@aflow/core');
  const installed = new Set<string>(['ko-KR']), writes: string[] = [];
  const { origin, dataDir } = await fixture(t, async () => ({ submarine: true, voiceEngine: {
    state: async (locale = 'ko-KR') => installed.has(locale) ? { ready: true } :
      { ready: false, code: 'model', reason: '이 Mac에 선택한 음성 모델이 설치되어 있지 않습니다.' },
    install: async locale => { writes.push(locale); installed.add(locale); return { ready: true }; },
    open() { throw new Error('Only check availability'); },
  }}));
  const { guestAt } = await import('./session.fixture.ts');
  const guest = guestAt(origin, dataDir);
  async function call(locale: string, body?: unknown, owner: boolean | 'guest' = true, path = '/speech-model') {
    const response = await confirmedFetch(origin + '/api' + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'x-anthill-locale': 'en', 'x-anthill-speech': locale, 'content-type': 'application/json',
        'x-anthill-desktop': '1', ...(owner==='guest' ? guest : owner && { 'x-human-token': 'test-token' }) },
      body: JSON.stringify(body),
    });
    return { status: response.status, json: await response.json() };
  }
  for (const locale of speechLocales) {
    const state = await call(locale);
    assert.equal(state.status, 200);
    assert.equal(state.json.locale, locale);
    assert.equal(state.json.ready, locale === 'ko-KR');
    if (!state.json.ready) assert.doesNotMatch(state.json.reason, /[가-힣]/);
  }
  const { target } = (await call('fr-FR')).json;
  const yes = { locale: 'fr-FR', accepted: true, target };
  assert.equal((await call('fr-FR', yes, false)).status, 401);
  assert.equal((await call('fr-FR', yes, 'guest')).status, 403);
  assert.equal((await call('fr-FR', undefined, 'guest')).json.owner, false);
  for (const changed of [{ accepted: false }, { accepted: 'yes' }, { target: 'other' }, { locale: 'zh-CN' }, { locale: 'en' }]) {
    assert.equal((await call('fr-FR', { ...yes, ...changed })).status, 400);
  }
  assert.deepEqual(writes, []);
  assert.equal((await call('fr-FR', yes)).json.ready, true);
  assert.equal((await call('fr-FR', yes)).json.ready, true);
  assert.deepEqual(writes, ['fr-FR']);
  assert.equal((await call('ja-JP', {}, true, '/flows/f_sample/room')).status, 200);
  assert.deepEqual((await call('ja-JP')).json, { enabled: false });
  assert.equal((await call('ja-JP', { ...yes, locale: 'ja-JP' })).status, 403);
  assert.deepEqual(writes, ['fr-FR']);
});

test('예약 해제는 선택한 Anthill 예약 하나만 명시적으로 확인하고 설치와 분리한다', async t => {
  const writes:string[] = [];
  let available = true;
  const {origin} = await fixture(t, async () => ({submarine:true,voiceEngine:{
    state:async () => available
      ? { ready:false, code:'reservation', reason:'이 Mac의 음성 모델 예약 한도에 도달했습니다.', releasable:['es-ES'] }
      : { ready:false, code:'model', reason:'이 Mac에 선택한 음성 모델이 설치되어 있지 않습니다.' },
    releaseReservation:async (desired,selected) => {
      writes.push(desired + '/' + selected);
      available = false;
      return true;
    },
    install:async () => { throw Error('Must not install'); },
    open:() => { throw Error('Must not listen'); },
  }}));
  const url=origin+'/api/speech-model';
  const headers={'content-type':'application/json','x-human-token':'test-token','x-anthill-speech':'ja-JP','x-anthill-locale':'fr'};
  const model=await (await fetch(url,{headers})).json();
  const post=(body:object,owner=true) => fetch(url+'/release',{method:'POST',
    headers:{...headers,'x-human-token':owner?'test-token':''},body:JSON.stringify(body)});
  const yes={locale:'ja-JP', target:model.target, selected:'es-ES', accepted:true};
  assert.deepEqual(model.releasable,['es-ES']);
  assert.equal((await post(yes,false)).status,403);
  for(const change of [{accepted:false},{accepted:1},{locale:'fr-FR'},{selected:'en'},{target:'other'},{selected:'ja-JP'}]){
    assert.equal((await post({...yes,...change})).status,400);
  }
  assert.equal((await post({...yes,selected:'fr-FR'})).status,409);
  assert.deepEqual(writes,[]);
  assert.equal((await post(yes)).status,200);
  assert.equal((await post(yes)).status,409);
  assert.deepEqual(writes,['ja-JP/es-ES']);
  await confirmedFetch(origin+'/api/flows/f_sample/room',{headers,method:'POST',body:'{}'});
  available=true;
  assert.equal((await post(yes)).status,403);
  assert.equal(writes.length,1);
});

test('음성 예약을 마지막으로 확인하는 동안 공유가 켜지면 해제하지 않는다', async t => {
  let queried = 0, writes = 0;
  let atRecheck!: () => void, resume!: () => void;
  const check = new Promise<void>(resolve => atRecheck = resolve);
  const barrier = new Promise<void>(resolve => resume = resolve);
  const {origin} = await fixture(t, async () => ({submarine:true,voiceEngine:{
    state:async () => {
      if (++queried === 3) { atRecheck(); await barrier; }
      return { ready:false, code:'reservation', reason:'이 Mac의 음성 모델 예약 한도에 도달했습니다.', releasable:['es-ES'] };
    },
    releaseReservation:async () => { writes++; return true; },
    open:() => { throw Error('Must not listen'); },
  }}));
  const url = origin + '/api/speech-model';
  const headers = {'content-type':'application/json','x-human-token':'test-token','x-anthill-speech':'ja-JP'};
  const model = await (await fetch(url, {headers})).json();
  const action = fetch(url + '/release', {method:'POST',headers,
    body:JSON.stringify({locale:'ja-JP',target:model.target,selected:'es-ES',accepted:true})});
  await check;
  try {
    const shared = await confirmedFetch(origin + '/api/flows/f_sample/room', {headers,method:'POST',body:'{}'});
    assert.equal(shared.ok,true);
  } finally { resume(); }
  assert.equal((await action).status,403);
  assert.equal(writes,0);
});
