import { sampleContactFlow } from '../../core/src/sample.fixture.ts';
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { type ServerMsg } from '@aflow/core';
import { Assistant, focusedAssistantPrompt } from './assistant.ts';
import { Editing } from './editing.ts';
import { Store } from './store.ts';

const flow = 'f_virtual';
const node = { flow_id: flow, type: 'node', id: 'approve', rev: 0 } as const;
const edge = { ...node, type: 'edge', id: 'e6' } as const;
const manual = { agent: 'manual', model: null, effort: null } as const;
function fixture(t: TestContext) {
  const store = new Store(':memory:');
  t.after(() => store.close());
  const events: ServerMsg[] = [];
  const broadcast = (_id: string, message: ServerMsg) => { events.push(message); };
  const editing = new Editing(store, Date.now, broadcast);
  const doc = sampleContactFlow(flow);
  doc.nodes[0].title = '등록 승인'; // Duplicate title, distinct IDs.
  doc.edges[5].description = '승인 후 등록';
  store.saveDoc(doc);
  const assistant = new Assistant(store, editing, { now: Date.now, broadcast });
  const send = (focus?: unknown) => assistant.start(flow, '가상 사용자', manual, { body: '여기를 설명해 줘', focus });
  return { assistant, editing, events, send, doc };
}

test('선과 양끝을 서버에서 확정하고 대기·답변·재조회·방송에 원래 판본을 유지한다', t => {
  const { assistant, editing, events, send } = fixture(t);
  const [question, pending] = send({ ...edge, label: '위조', source: { id: 'start' } }).messages;
  const focus = question.focus;
  assert.ok(focus?.type === 'edge');
  assert.equal(focus.rev, 0);
  assert.equal(focus.id, 'e6');
  assert.equal(focus.label, '승인');
  assert.equal(focus.description, '승인 후 등록');
  assert.equal(focus.when, 'approved');
  assert.equal(focus.source.id, 'approve');
  assert.equal(focus.source.title, '등록 승인');
  assert.equal(focus.target.id, 'register');
  assert.equal(focus.target.body, '예제에서는 echo로 대신한다.');
  assert.deepEqual(pending.focus, focus);
  editing.edit(flow, [{ op: 'node.update', id: 'approve', set: { title: '다른 제목' } }], '동료');
  const [waiting] = assistant.pending(flow).requests;
  assert.equal(waiting.doc.flow.rev, 1);
  assert.deepEqual(waiting.message.focus, focus);
  assert.equal(waiting.messages[0].body, '여기를 설명해 줘');
  assistant.reply(flow, pending.id, '가상 응답자', { body: '승인 경로입니다.', focus: node });
  const reply = assistant.read(flow).messages.at(-1)!;
  assert.deepEqual(reply.focus, focus);
  assert.deepEqual(events.at(-1), { type: 'assistant', messages: [reply] });
  assert.equal(send().messages[0].focus, undefined);
});

test('같은 제목의 노드를 ID로 구별하고 자동 대화와 재시도에 현재 선택만 지정한다', t => {
  const { send, doc } = fixture(t);
  const [request] = send({ ...node, body: '임의 본문' }).messages;
  assert.ok(request.focus?.type === 'node');
  assert.equal(request.focus.body, '등록할 연락처를 확인한다.');
  const prompt = focusedAssistantPrompt(doc, request, [request], '다시 검사');
  assert.ok(prompt.includes(JSON.stringify(request.focus)));
  assert.match(prompt, /다시 검사/);
  assert.doesNotMatch(prompt, /임의 본문/);
  const unpinned = focusedAssistantPrompt(doc, { ...request, focus: undefined }, [request]);
  assert.ok(!unpinned.includes(JSON.stringify(request.focus)));
});

test('종류·ID·판본·문서가 올바르지 않은 선택은 저장하거나 방송하지 않는다', t => {
  const { send, events, assistant } = fixture(t);
  for (const [focus, status] of [
    [null, 400], [[node, edge], 400], [{ ...node, type: 'flow' }, 400],
    [{ ...node, id: '' }, 400], [{ ...edge, rev: undefined }, 400],
    [{ ...node, rev: 1 }, 409], [{ ...node, flow_id: 'f_other' }, 409],
    [{ ...node, id: '등록 승인' }, 409], [{ ...edge, id: 'approve' }, 409],
  ] as const) assert.throws(() => send(focus), { status });
  assert.deepEqual(assistant.read(flow).messages, []);
  assert.deepEqual(events, []);
});

test('대상 삭제 후 새 요청은 차단하고 기존 답변은 보존하며 제안 적용을 막는다', t => {
  const { send, assistant, editing } = fixture(t);
  const [, pending] = send(edge).messages;
  const [reply] = assistant.reply(flow, pending.id, '가상 응답자', {
    body: '선의 출발 노드를 수정합니다.', ops: [{ op: 'node.update', id: 'approve', set: { title: '변경' } }],
  }).messages;
  editing.edit(flow, [{ op: 'edge.delete', id: edge.id }], '동료');
  assert.throws(() => send({ ...edge, rev: 1 }), /삭제/);
  assert.throws(() => assistant.apply(flow, reply.id, '사람', reply.proposal!.proposal_id, undefined), { status: 409 });
  const saved = assistant.read(flow).messages.at(-1)!;
  assert.equal(saved.proposal?.status, 'stale');
  assert.equal(saved.focus?.id, 'e6');
  assert.equal(editing.doc(flow).flow.rev, 1);
});

test('수동 제안은 질문 당시 판본을 기준으로 충돌을 확인하고 무관한 변경 뒤 부분 적용한다', t => {
  const { send, assistant, editing } = fixture(t);
  const [, pending] = send(node).messages;
  editing.edit(flow, [{ op: 'node.update', id: node.id, set: { title: '동료 수정' } }], '동료');
  const [reply] = assistant.reply(flow, pending.id, '가상 응답자', {
    body: '수정 제안', ops: [
      { op: 'node.update', id: node.id, set: { title: '제안' } },
      { op: 'node.update', id: node.id, set: { body: '설명 변경' } },
    ],
  }).messages;
  assert.equal(reply.proposal?.base_rev, 0);
  const applied = assistant.apply(flow, reply.id, '사람', reply.proposal!.proposal_id, [1], [1]);
  assert.equal(applied.message.proposal?.status, 'applied');
  assert.deepEqual(applied.message.focus, pending.focus);
  assert.equal(applied.doc.nodes.find(n => n.id === node.id)?.title, '동료 수정');
  assert.equal(applied.doc.nodes.find(n => n.id === node.id)?.body, '설명 변경');
});

test('현재 선택으로 질문을 열어도 기존 답변의 원래 선을 다시 선택할 수 있고 삭제 후에는 차단한다', async t => {
  const { registerHooks } = await import('node:module');
  const { tsImport } = await import('tsx/esm/api');
  const { fileURLToPath } = await import('node:url');
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { makeApi } = await import('../../web/src/api.ts');
  // Node's renderer needs the web JSX settings but doesn't consume styles.
  const hooks = registerHooks({ load(url, context, next) {
    return url.split('?')[0].endsWith('/assistant.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, context);
  } });
  t.after(() => hooks.deregister());
  const { Assistant } = await tsImport('../../web/src/Assistant.tsx', {
    parentURL: import.meta.url, tsconfig: fileURLToPath(new URL('../../web/tsconfig.json', import.meta.url)),
  });
  const { send, assistant, editing } = fixture(t);
  const [, pending] = send(edge).messages;
  assistant.reply(flow, pending.id, '가상 응답자', { body: '선에 대한 답입니다.' });
  const render = () => renderToStaticMarkup(createElement(Assistant, {
    api: makeApi({ actor: '테스트', token: '' }), doc: editing.doc(flow), messages: assistant.messages(flow),
    update() {}, setPreview() {}, preview: null, pendingEdits: false, human: false,
    focusTarget: node, onFocusTarget() {}, request: { intent: 'chat', seq: 1 },
  }));
  const before = render();
  assert.match(before, /등록 승인 → 연락처 등록<\/summary><small>e6 · 판본 0/);
  assert.equal(before.match(/다시 선택<\/button>/g)?.length, 2);
  assert.match(before, /대화 대상 해제/);
  assert.match(before, /title="approve · 판본 0">노드 · 등록 승인/);
  editing.edit(flow, [{ op: 'edge.delete', id: 'e6' }], '동료');
  const after = render();
  assert.match(after, /대상 삭제됨/);
  assert.match(after, /승인 후 등록/);
  assert.doesNotMatch(after, /다시 선택<\/button>/);
});

test('응답 대기 중 선이 사라지면 수동 대화에 알리고 기존 질문에는 답할 수 있다', t => {
  const { send, assistant, editing } = fixture(t);
  const [, pending] = send(edge).messages;
  editing.edit(flow, [{ op: 'edge.delete', id: edge.id }], '동료');
  const [waiting] = assistant.pending(flow).requests;
  assert.match(waiting.focus_warning ?? '', /삭제/);
  const [reply] = assistant.reply(flow, pending.id, '가상 응답자', { body: '전송한 선은 삭제되었습니다.' }).messages;
  assert.equal(reply.status, 'done');
  assert.deepEqual(reply.focus, pending.focus);
});

test('삭제 후 같은 ID로 복원한 선에 과거 대화의 제안을 적용하지 않는다',t=>{
  const {send,assistant,editing,doc}=fixture(t);
  const [,pending]=send(edge).messages;
  const old=doc.edges.find(e=>e.id===edge.id)!;
  editing.edit(flow,[{op:'edge.delete',id:old.id},{op:'edge.add',edge:old}],'다른 창');
  const [reply]=assistant.reply(flow,pending.id,'가상 응답자',{body:'제안',ops:[
    {op:'node.update',id:'register',set:{title:'변경할 수 없음'}}
  ]}).messages;
  assert.throws(()=>assistant.apply(flow,reply.id,'사람',reply.proposal!.proposal_id,undefined),{status:409});
  assert.equal(editing.doc(flow).nodes.find(n=>n.id==='register')?.title,'연락처 등록');
});
