import './follow.test.ts';
import { sampleContactFlow } from '../../core/src/sample.fixture.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { applyOps, type LintResult } from '@aflow/core';
import { z } from 'zod';
import { currentTalk, programOf, talkOf, withTalk } from './talk.ts';
import { boundFlow, closeBoards } from './board.ts';
import { ACTOR, api, BASE, editorKey, mcpText } from './client.ts';
import { compactDoc, toolDefs } from './tools.ts';

test('압축 문서는 포트·게이트·그룹과 선의 실행 및 설명 정보를 보존한다', () => {
  const inputs = [{ id: 'enter', label: '입구', required: true }];
  const outputs = [{ id: 'yes', label: '승인', when: 'approved' }];
  const edgeTypes = [
    { id: 'comment', name: '설명', description: '참고', style: { color: '#000000' }, exec: false },
    { id: 'work', name: '작업', description: '', style: {}, exec: true },
  ];
  const doc = applyOps(sampleContactFlow(), [
    { op: 'flow.update', set: { edge_types: edgeTypes, mode: 'concept', arrange: 'free', layout: 'TB' } },
    { op: 'node.add', node: { id: 'group', kind: 'group', collapsed: false, inputs, outputs } },
    { op: 'node.add', node: { id: 'gate', kind: 'gate', gate: 'or', group: 'group', parent: 'group', order: 2 } },
    { op: 'edge.add', edge: {
      id: 'detail', source: 'approve', source_port: 'yes', target: 'group', target_port: 'enter',
      when: 'approved', label: '승인', type: 'comment', description: '승인 흐름 설명',
      relation: '근거', source_inner: false, target_inner: true,
    } },
  ]);
  doc.flow.brainstorm = true;
  const compact = compactDoc(doc);
  assert.deepEqual(compact.edges.find((edge) => edge.id === 'detail'), {
    id: 'detail', from: 'approve', to: 'group', source_port: 'yes', target_port: 'enter',
    when: 'approved', label: '승인', type: 'comment', description: '승인 흐름 설명',
    relation: '근거', source_inner: false, target_inner: true,
  });
  assert.deepEqual(compact.nodes.find((node) => node.id === 'group'), {
    id: 'group', kind: 'group', title: '', parent: null, order: 0, collapsed: false, inputs, outputs,
  });
  assert.deepEqual(compact.nodes.find((node) => node.id === 'gate'), {
    id: 'gate', kind: 'gate', title: '', parent: 'group', order: 2, gate: 'or', group: 'group',
  });
  assert.deepEqual(compact.flow, {
    id: doc.flow.id, title: doc.flow.title, rev: doc.flow.rev, mode: 'concept', arrange: 'free', layout: 'TB', brainstorm: true,
    edge_types: [{ id: 'comment', name: '설명', exec: false }, { id: 'work', name: '작업', exec: true }],
  });
});

test('flow_get 압축 문서에 노드 모델·추론 강도·스킬 이름을 유지한다', () => {
  const id = 'check_contact';
  const policy = { model: 'gpt-6.1-terra', effort: 'low', skills: ['agentic-flow'] };
  const doc = applyOps(sampleContactFlow(), [{ op: 'node.update', id, set: policy }]);
  const node = compactDoc(doc).nodes.find((node) => node.id === id) as Record<string, unknown>;
  for (const [field, value] of Object.entries(policy)) assert.deepEqual(node[field], value);
});

const supported = ['ko', 'en', 'ja', 'zh-Hans', 'zh-Hant', 'es', 'fr'];
const configured = process.env.AFLOW_LOCALE ?? 'ko';
const locale = supported.includes(configured) ? configured : 'ko';
const tool = (name: string) => toolDefs.find(def => def.name === name)!;

test('도구 이름과 입력 스키마를 유지하며 설명과 테마 이름을 현지화한다', async () => {
  assert.deepEqual(toolDefs.map(def => def.name), [
    'node_add', 'quick_edit', 'board_sync', 'board_leave', 'flow_focus', 'flow_list', 'flow_get',
    'flow_create', 'flow_edit', 'flow_apply_ops', 'list_themes', 'flow_lint', 'assistant_pending',
    'assistant_wait', 'assistant_reply', 'assistant_read', 'thread_list', 'thread_claim',
    'thread_reply', 'thread_propose', 'run_start', 'run_next_step', 'run_submit_step', 'run_status',
  ]);

  const sourceLines = toolDefs.flatMap(def => [def.titleSource ?? def.title, def.description, ...(def.help ?? [])]);
  for (const source of sourceLines.filter(line => /[가-힣]/.test(line))) {
    const message = mcpText(source);
    if (locale === 'ko') assert.equal(message, source);
    else assert.doesNotMatch(message, /[가-힣]/, source);
  }

  const edit = tool('flow_edit');
  assert.deepEqual(Object.keys(edit.input(z)), ['flow_id', 'base_rev', 'ops']);
  assert.deepEqual(Object.keys(tool('flow_apply_ops').input(z)), ['flow_id', 'base_rev', 'ops']);
  assert.equal(tool('flow_apply_ops').help, undefined);
  assert.match(edit.help!.map(line => mcpText(line)).join('\n'), /approved\|rejected.*argv.*none\|external.*any\|all.*max_visits/s);
  const { base_rev } = tool('assistant_reply').input(z);
  assert.match(base_rev.description, /doc\.flow\.rev/);
  if (locale !== 'ko') assert.doesNotMatch(base_rev.description, /[가-힣]/);

  const themes = await tool('list_themes').run({}) as { id: string; name: string; group: string; dark: boolean }[];
  const signalTheme = themes.find(theme => theme.id === 'signal')!;
  assert.deepEqual(signalTheme, { id: 'signal', name: mcpText('신호등'), group: 'light', dark: false });
  if (locale === 'ko') assert.equal(signalTheme.name, '신호등');
  else assert.doesNotMatch(signalTheme.name, /[가-힣]/);
});

test('HTTP에 선택한 언어를 보내고 승인·검사 안내와 원문을 구분한다', async (t) => {
  const doc = sampleContactFlow('mock board');
  const lint: LintResult = { ok: false, issues: [
    { level: 'error', code: 'unknown_port', message: '노드에 포트 "사용자 {0}"가 없습니다.', node: 'check_contact' },
    { level: 'warning', code: 'unknown_fixture', message: '저장된 한국어 진단', edge: 'e1' },
  ] };
  const run = {
    run: { id: 'run 1', status: 'waiting' },
    approvals: [{ node_id: 'approve', visit: 1, status: 'pending', args: ['가상 인수'] }],
    steps: [{ node_id: 'approve', visit: 1, status: 'waiting_approval', outcome: null, error: null }],
  };
  const humanApproval = [
    '사람 승인 대기', 'Waiting for human approval', '人の承認待ち', '等待人工批准',
    '等待人工核准', 'Pendiente de aprobación humana', 'En attente d’une approbation humaine',
  ][supported.indexOf(locale)];
  const packet = { node_id: 'check_contact', instruction: '사용자가 적은 지시문', lease_token: 'lease-1' };
  const editOps = [{ op: 'node.update', id: 'check_contact', set: { title: '사용자 제목' } }];
  const proposal = { proposal_id: 'p-1', checks: lint, ops: editOps, summary: '제안 원문' };
  const message = { id: 'msg-1', body: '대화 원문', locale: 'ko', proposal };
  const thread = { id: 't-1', status: 'open', proposal, messages: [{ body: '주석 원문' }] };
  const assistantRequest = { message, messages: [message], doc, lint };
  const paths: string[] = [];
  const path = '/api/flows/mock%20board';
  const inputs = { text: '번역하지 않는 입력 {0}' };
  const expected_links = { linked: { rev: 10, version: 3 } };
  const submit = { lease_token: 'lease-1', submission_id: 'submit-1', output: { text: '한국어 결과' } };
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    const headers = new Headers(options.headers);
    assert.equal(headers.get('x-anthill-locale'), locale);
    assert.equal(headers.get('x-actor'), ACTOR);
    assert.equal(headers.get('x-editor-token'), editorKey || null);
    assert.equal(options.redirect, 'error');
    const route = `${options.method} ${url.slice(BASE.length)}`;
    paths.push(route);
    switch (route) {
      case `GET ${path}`: return Response.json({ doc, lint, threads: [] });
      case `GET ${path}/lint`: return Response.json(lint);
      case `POST ${path}/ops`:
        assert.deepEqual(JSON.parse(String(options.body)), { ops: editOps, base_rev: 4, require_current: true });
        return Response.json({ rev: 5 });
      case 'GET /api/assistant/pending':
      case 'GET /api/assistant/pending?wait=0':
        return Response.json({ requests: [assistantRequest] });
      case `GET ${path}/assistant`: return Response.json({ messages: [message], busy: true });
      case `POST ${path}/assistant/msg-1/reply`:
        assert.deepEqual(JSON.parse(String(options.body)), { body: '수동 답변', base_rev: 4, ops: editOps });
        return Response.json({ messages: [message] });
      case `GET ${path}/threads`: return Response.json({ threads: [thread, { ...thread, status: 'applied' }] });
      case 'POST /api/threads/t-1/claim':
        assert.deepEqual(JSON.parse(String(options.body)), { lease_s: 600 });
        return Response.json({ thread });
      case 'POST /api/threads/t-1/messages':
        assert.deepEqual(JSON.parse(String(options.body)), { body: '답글 원문' });
        return Response.json({ thread });
      case 'POST /api/threads/t-1/proposal':
        assert.deepEqual(JSON.parse(String(options.body)), { summary: '제안 원문', ops: editOps });
        return Response.json({ thread });
      case `POST ${path}/runs`:
        assert.deepEqual(JSON.parse(String(options.body)), { inputs, expected_rev: 4, expected_links });
        return Response.json({ run });
      case 'POST /api/runs/run%201/next':
        if (JSON.parse(String(options.body)).agent === 'manual') return Response.json({ packet });
        return Response.json({ packet: null, status: 'waiting', waiting: [
          { node_id: 'approve', status: 'waiting_approval', reason: '사람 승인 대기' },
          { node_id: 'other', status: 'ready' },
        ] });
      case 'POST /api/runs/run%201/steps/check_contact/submit':
        assert.deepEqual(JSON.parse(String(options.body)), submit);
        return Response.json({ accepted: true, run });
      case 'GET /api/runs/run%201': return Response.json({ run });
      case 'GET /api/mock-error': return Response.json({ error: '서버 원문', issues: lint.issues }, { status: 409 });
      default: assert.fail(`Unexpected request: ${route}`);
    }
  });

  const board = await tool('flow_get').run({ flow_id: doc.flow.id }) as ReturnType<typeof compactDoc> & { lint: LintResult };
  assert.deepEqual(board.nodes, compactDoc(doc).nodes);
  assert.deepEqual(board.edges, compactDoc(doc).edges);
  assert.deepEqual(board.lint.issues[1], lint.issues[1]);
  assert.equal(board.lint.issues[0].code, 'unknown_port');
  assert.equal(board.lint.issues[0].node, 'check_contact');
  assert.ok(board.lint.issues[0].message.includes('사용자 {0}'));
  if (locale === 'ko') assert.deepEqual(board.lint, lint);
  else assert.notEqual(board.lint.issues[0].message, lint.issues[0].message);
  const flow_id = doc.flow.id;
  assert.deepEqual(await tool('flow_lint').run({ flow_id }), board.lint);
  assert.deepEqual(await tool('flow_edit').run({ flow_id, ops: editOps, base_rev: 4 }), { rev: 5, lint: board.lint });
  const displayedProposal = { ...proposal, checks: board.lint };
  const displayedMessage = { ...message, proposal: displayedProposal };
  const displayedThread = { ...thread, proposal: displayedProposal };
  const pending = { requests: [{ ...assistantRequest, message: displayedMessage, messages: [displayedMessage], lint: board.lint }] };
  assert.deepEqual(await tool('assistant_pending').run({}), pending);
  assert.deepEqual(await tool('assistant_wait').run({ timeout_s: 0 }), pending);
  assert.deepEqual(await tool('assistant_read').run({ flow_id }), { messages: [displayedMessage], busy: true });
  assert.deepEqual(await tool('assistant_reply').run({ flow_id, message_id: 'msg-1', body: '수동 답변', base_rev: 4, ops: editOps }),
    { messages: [displayedMessage] });
  assert.deepEqual(await tool('thread_list').run({ flow_id, status: 'open' }), [displayedThread]);
  assert.deepEqual(await tool('thread_claim').run({ thread_id: 't-1', lease_s: 600 }), displayedThread);
  assert.deepEqual(await tool('thread_reply').run({ thread_id: 't-1', body: '답글 원문' }), displayedThread);
  assert.deepEqual(await tool('thread_propose').run({ thread_id: 't-1', summary: '제안 원문', ops: editOps }),
    { status: 'open', checks: board.lint });

  assert.deepEqual(await tool('run_start').run({ flow_id: doc.flow.id, inputs, expected_rev: 4, expected_links }), {
    run_id: 'run 1', status: 'waiting', wait_reason: humanApproval,
  });
  assert.deepEqual(await tool('run_next_step').run({ run_id: 'run 1' }), {
    packet: null, status: 'waiting', waiting: [
      { node_id: 'approve', status: 'waiting_approval', reason: humanApproval },
      { node_id: 'other', status: 'ready' },
    ],
  });
  assert.deepEqual(await tool('run_next_step').run({ run_id: 'run 1', agent: 'manual' }), { packet });
  assert.deepEqual(await tool('run_submit_step').run({ run_id: 'run 1', node_id: 'check_contact', ...submit }), {
    accepted: true, reason: undefined, run_status: 'waiting', wait_reason: humanApproval,
  });
  assert.deepEqual(await tool('run_status').run({ run_id: 'run 1' }), {
    status: 'waiting',
    steps: [{ node: 'approve', visit: 1, status: 'waiting_approval', outcome: null, error: null }],
    pending_approvals: [{ node: 'approve', visit: 1, args: ['가상 인수'], reason: humanApproval }],
  });
  await assert.rejects(() => api('GET', '/api/mock-error'), {
    message: 'GET /api/mock-error → 409: 서버 원문\n' + JSON.stringify(board.lint.issues),
  });
  assert.equal(paths.length, 18);
});

test('캔버스 핸드셰이크에 언어를 보내고 기존 관찰자 메시지를 유지한다', async (t) => {
  const doc = sampleContactFlow('test-canvas');
  const sent: unknown[] = [];
  const original = globalThis.WebSocket;
  class MockWebSocket {
    onopen?: () => void;
    onmessage?: (event: { data: string }) => void;

    constructor(url: string, options: { headers: Record<string, string> }) {
      assert.equal(url, BASE.replace(/^http/, 'ws') + '/ws');
      assert.deepEqual(options.headers, { 'x-anthill-locale': locale });
      queueMicrotask(() => this.onopen?.());
    }

    send(data: string) {
      const message = JSON.parse(data);
      sent.push(message);
      if (message.type === 'hello') {
        this.onmessage?.({ data: JSON.stringify({ type: 'snapshot', doc, threads: [] }) });
      }
    }

    close() {}
  }
  globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;
  t.after(() => { closeBoards(); globalThis.WebSocket = original; });

  const flow_id = doc.flow.id;
  const board = await tool('board_sync').run({ flow_id }) as { flow_id: string; rev: number; mode: string; flow: { title: string } };
  assert.deepEqual([board.flow_id, board.rev, board.mode, board.flow.title], [flow_id, doc.flow.rev, 'snapshot', doc.flow.title]);
  const [hello, presence] = sent as [{ actor: string }, unknown];
  assert.match(hello.actor, /^Agent#[0-9a-f]{8}$/);
  assert.deepEqual(hello, {
    type: 'hello', flow_id, actor: hello.actor, observer: true, editorOnly: !!editorKey,
    ...(editorKey !== undefined && { token: editorKey }),
  });
  assert.deepEqual(presence, { type: 'presence', cursor: null, selection: [] });
  const error = mcpText('존재하지 않는 항목입니다. 변경분을 먼저 읽어 주세요.');
  if (locale !== 'ko') assert.doesNotMatch(error, /[가-힣]/);
  await assert.rejects(() => tool('board_sync').run({ flow_id, point: ['missing'] }), { message: error });
  assert.deepEqual(await tool('board_leave').run({ flow_id }), { closed: true });
});

test('stdio 초기화와 도구 목록에 현지화된 지침을 노출한다', { timeout: 10_000 }, async (t) => {
  const http = createServer((_req,res) => res.end('{"on":true}'));
  await new Promise<void>(done => http.listen(0,'127.0.0.1',done));
  t.after(() => { http.close(); });
  const addr = http.address();
  assert.ok(addr && typeof addr !== 'string');
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', fileURLToPath(new URL('./main.ts', import.meta.url))],
    env: { AFLOW_URL:'http://127.0.0.1:'+addr.port, AFLOW_LOCALE: process.env.AFLOW_LOCALE ?? '', AFLOW_PROJECT: '', AFLOW_EDITOR_TOKEN: '' },
  });
  const client = new Client({ name: 'MCP locale test', version: '1.0.0' });
  t.after(() => client.close());
  await client.connect(transport);
  assert.deepEqual(client.getServerVersion(), { name: 'agentic-flow', version: '0.3.0' });
  assert.equal(client.getServerCapabilities()?.resources?.subscribe, true);
  const instructions = client.getInstructions() ?? '';
  assert.match(instructions.slice(0,512), /Anthill.*flow_create.*sketch/s);
  assert.match(instructions, /node_add.*quick_edit/s);
  assert.match(instructions, /run_next_step.*SKILL\.md.*run_submit_step/s);
  assert.match(instructions, /thread_claim.*flow_get.*thread_propose/s);
  const listening = instructions.split('\n').find(line => line.includes('assistant_wait')) ?? '';
  assert.match(listening, /assistant_wait.*assistant_reply/);
  assert.match(listening, /doc\.flow\.rev/);
  assert.match(listening, /base_rev/);
  if (locale === 'ko') assert.match(instructions, /외부 도구나 계정을 조회하지 않는다/);
  else assert.doesNotMatch(instructions, /[가-힣]/);

  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(({ name }) => name), toolDefs.map(({ name }) => name));
  const edit = tools.find(({ name }) => name === 'flow_edit')!;
  const def = tool('flow_edit');
  assert.equal(edit.title, mcpText(def.title));
  assert.equal(edit.description, [def.description, ...def.help!].map(line => mcpText(line)).join('\n'));
  assert.deepEqual(edit.inputSchema.required, ['flow_id', 'base_rev', 'ops']);
  const runStartTitles = ['실행 시작', 'Start run', '実行を開始', '开始运行', '開始執行', 'Iniciar ejecución', 'Démarrer l’exécution'];
  assert.equal(tools.find(({ name }) => name === 'run_start')?.title, runStartTitles[supported.indexOf(locale)]);
});

test('단계에서 시작한 MCP는 도구, 자원, 안내문을 공개하지 않는다', { timeout: 10_000 }, async t => {
  const transport = new StdioClientTransport({
    command: process.execPath, args: ['--import', 'tsx', fileURLToPath(new URL('./main.ts', import.meta.url))],
    env: { AFLOW_STEP: '1', AFLOW_PROJECT: '', AFLOW_EDITOR_TOKEN: '' },
  });
  const client = new Client({ name: 'Claude Code', version: '1.0.0' });
  t.after(() => client.close());
  await client.connect(transport);
  assert.equal(client.getInstructions(), undefined);
  assert.equal(client.getServerCapabilities()?.tools, undefined);
  assert.equal(client.getServerCapabilities()?.resources, undefined);
});

test('each program recognizes only its own valid conversation ID', () => {
  const env = { CLAUDE_CODE_SESSION_ID: 'a_1-C', GROK_SESSION_ID: 'g_2-A' };
  assert.equal(programOf('grok-shell-agentic-flow'), 'grok');
  assert.deepEqual(talkOf('claude', { threadId: 'other' }, env), { program: 'claude', id: 'a_1-C' });
  assert.deepEqual(talkOf('grok', undefined, env), { program: 'grok', id: 'g_2-A' });
  assert.deepEqual(talkOf('codex', { threadId: 'b-2_' }, env), { program: 'codex', id: 'b-2_' });
  assert.equal(talkOf(undefined, { threadId: 'other' }, env), undefined);
  for (const threadId of ['', 'a\n', 'a:b', 'a'.repeat(129), 2]) assert.equal(talkOf('codex', { threadId }, env), undefined);
});

test('the conversation header is scoped to each request', async t => {
  const headers: (string | null)[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    headers.push(new Headers(init.headers).get('x-anthill-talk'));
    return new Response('{}');
  });
  await Promise.all(['one', 'two'].map(id => withTalk({ program: 'codex', id }, async () => {
    await Promise.resolve();
    assert.equal(currentTalk()?.id, id);
    await api('GET', '/fixture');
  })));
  await api('GET', '/fixture');
  assert.deepEqual(headers, ['codex:one', 'codex:two', null]);
});

test('stdio forwards Codex metadata and Claude and Grok session IDs to the local API', { timeout: 10_000 }, async () => {
  const received: (string | undefined)[] = [];
  const http = createServer((req, res) => {
    if (req.url === '/api/offers') { res.end('{"on":false}'); return; }
    const header = req.headers['x-anthill-talk'];
    received.push(typeof header === 'string' ? header : undefined);
    res.end('{"flows":[]}');
  });
  await new Promise<void>(done => http.listen(0, '127.0.0.1', done));
  try {
    const addr = http.address();
    assert.ok(addr && typeof addr === 'object');
    for (const [name, env, threadId, expected] of [
      ['codex', {}, 'codex_10', 'codex:codex_10'],
      ['Claude Code', { CLAUDE_CODE_SESSION_ID: 'claude-20' }, 'ignored-codex', 'claude:claude-20'],
      ['grok-shell-agentic-flow', { GROK_SESSION_ID: 'grok_30' }, 'ignored-too', 'grok:grok_30'],
      ['codex', {}, 'invalid:id', undefined],
    ] as const) {
      const transport = new StdioClientTransport({
        command: process.execPath, args: ['--import', 'tsx', fileURLToPath(new URL('./main.ts', import.meta.url))],
        env: { AFLOW_URL: 'http://127.0.0.1:' + addr.port, AFLOW_PROJECT: '', AFLOW_EDITOR_TOKEN: '', ...env } as Record<string, string>,
      });
      const client = new Client({ name, version: '1.0.0' });
      try {
        await client.connect(transport);
        assert.doesNotMatch(client.getInstructions() ?? '', /sketch/);
        const result = await client.callTool({ name: 'flow_list', arguments: {}, _meta: { threadId } });
        assert.notEqual(result.isError, true);
        assert.equal(received.at(-1), expected);
      } finally { await client.close(); }
    }
    assert.equal(received.length, 4);
  } finally { await new Promise<void>(done => http.close(() => done())); }
});


test('matching skills and sketch metadata', async t => {
  const [a,b] = await Promise.all(['.agents','.claude'].map(dir => readFile(new URL('../../../'+dir+'/skills/agentic-flow/SKILL.md',import.meta.url),'utf8')));
  assert.equal(a,b);
  assert.match(a,/sketch: true/);
  assert.match(a,/follow: true/);
  for (const name of ['board_sync','flow_create']) {
    const fields = tool(name).input(z);
    for (const key of name==='board_sync' ? ['follow'] : ['sketch','summary']) assert.ok(fields[key].isOptional());
  }
  const doc = sampleContactFlow(), url = 'http://example.invalid/?board=f_sample';
  t.mock.method(globalThis,'fetch',async (_url:string, options:RequestInit) => {
    if (options.method === 'POST') {
      assert.deepEqual(JSON.parse(String(options.body)),{title:'test',mode:'concept',sketch:true,summary:'test'});
      return Response.json({doc,url});
    }
    return Response.json({flows:[doc.flow],talks:[{id:'codex:one',pages:[{flow_id:doc.flow.id}]}]});
  });
  const created = await tool('flow_create').run({title:'test',sketch:true,summary:'test'}) as any;
  assert.equal(created.url,url);
  for (const id of ['one','two']) {
    const listed = await withTalk({program:'codex',id},() => tool('flow_list').run({})) as any;
    assert.deepEqual(listed[0].sketch,{talk:'codex:one',mine:id==='one'});
  }
});

test('a new page of a followed conversation is where the next edit goes', async t => {
  const original = globalThis.WebSocket;
  class MockSocket {
    onopen?: () => void;
    onmessage?: (event:{data:string}) => void;
    constructor() { queueMicrotask(() => this.onopen?.()); }
    send(line:string) {
      const { type, flow_id } = JSON.parse(line), doc = sampleContactFlow();
      doc.flow.id = flow_id;
      if (type === 'hello') this.onmessage?.({data:JSON.stringify({type:'snapshot',doc,threads:[]})});
    }
    close() {}
  }
  globalThis.WebSocket = MockSocket as unknown as typeof WebSocket;
  t.after(() => { closeBoards(); globalThis.WebSocket = original; });
  const edited:string[] = [];
  t.mock.method(globalThis,'fetch',async (url:string, options:RequestInit) => {
    const path = url.slice(BASE.length), body = options.body ? JSON.parse(String(options.body)) : {};
    if (options.method === 'POST' && path === '/api/flows') { const doc = sampleContactFlow(); doc.flow.id = 'f_new'; return Response.json({doc,url:'x'}); }
    if (body.title === 'step') edited.push(path+' '+(body.flow_id ?? ''));
    return Response.json({ok:true,rev:1,lint:{issues:[]}});
  });
  await withTalk({program:'claude',id:'draws'}, async () => {
    await tool('board_sync').run({flow_id:'f_old',follow:true});
    await tool('flow_create').run({title:'new',sketch:true});
    await tool('node_add').run({title:'step',anchor:'root'}).catch(() => {});
  });
  assert.equal(edited.length,1);
  assert.match(edited[0],/f_new/);
});

test('two MCP conversations keep distinct board cursors and follow commands', async t => {
  const original = globalThis.WebSocket;
  const doc = sampleContactFlow();
  class MockSocket {
    onopen?: () => void;
    onmessage?: (event:{data:string}) => void;
    constructor() { queueMicrotask(() => this.onopen?.()); }
    send(line:string) {
      if (JSON.parse(line).type === 'hello') this.onmessage?.({data:JSON.stringify({type:'snapshot',doc,threads:[]})});
    }
    close() {}
  }
  globalThis.WebSocket = MockSocket as unknown as typeof WebSocket;
  t.after(() => { closeBoards(); globalThis.WebSocket = original; });
  const calls:string[] = [];
  t.mock.method(globalThis,'fetch',async (url:string, options:RequestInit) => {
    calls.push([options.method,url.slice(BASE.length),new Headers(options.headers).get('x-anthill-talk')].join(' '));
    return Response.json({ok:true});
  });
  const flow_id = doc.flow.id;
  for (const program of ['grok','claude'] as const) {
    const result = await withTalk({program,id:'one'},() => tool('board_sync').run({flow_id,follow:true})) as any;
    assert.equal(result.mode,'snapshot');
    const [command, words] = result.follow.run.split(' watch ');
    assert.equal(words,flow_id+' --talk '+program+':one');
    // The conversation's own shell may have none of our folders in its PATH.
    assert.match(execFileSync('/bin/sh',['-c',command+' version'],{cwd:'/',env:{PATH:'/usr/bin:/bin',HOME:process.env.HOME,AFLOW_NODE:process.execPath,AFLOW_LOCALE:'en'},encoding:'utf8'}),/^Anthill \d/);
  }
  await withTalk({program:'grok',id:'one'},() => tool('board_leave').run({flow_id}));
  const other = await withTalk({program:'claude',id:'one'},() => tool('board_sync').run({flow_id,follow:false})) as any;
  assert.equal(other.mode,'idle');
  assert.equal(withTalk({program:'claude',id:'one'},boundFlow),undefined);
  // It can be told to stop with another board at hand than the one it follows.
  for (const [id,follow] of [['f_a',true],['f_b',false]] as const) await withTalk({program:'claude',id:'one'},() => tool('board_sync').run({flow_id:id,follow}));
  assert.equal(withTalk({program:'claude',id:'one'},boundFlow),undefined);
  calls.length = 4;
  assert.deepEqual(calls,['POST /api/follow grok:one','POST /api/follow claude:one','DELETE /api/follow grok:one','DELETE /api/follow claude:one']);
  await withTalk({program:'claude',id:'many'}, async () => {
    for(let i=0; i<20; i++) {
      const id = 'f_'+i;
      const result = await tool('board_sync').run({flow_id:id,follow:true}) as any;
      assert.ok(result.follow.run.endsWith(' watch '+id+' --talk claude:many'));
    }
    await tool('board_leave').run({flow_id:'f_19'});
  });
});
