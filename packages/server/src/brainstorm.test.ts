import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import WebSocket from 'ws';
import { defaultBrain, type BrainInput, type BrainOutput, type BrainState, type FlowDoc, type Op } from '@aflow/core';
import { createApp } from './app.ts';

const output: BrainOutput = {
  reply: '두 가지를 살펴봅니다.', understanding: '가상의 달 기지',
  ideas: [
    { title: '온실', why: '식량을 기릅니다.', kind: 'idea' },
    { title: '먼지', why: '필터가 막힙니다.', kind: 'risk' },
  ],
};
const token = 'brain-test';
const starter = { title: '첫 생각', mode: 'concept', starter: 'brainstorm' };

async function fixture(t: TestContext, lab = false) {
  const dataDir = await mkdtemp(join(process.cwd(), '.brain-test-'));
  const jobs: {input: BrainInput; signal: AbortSignal; finish: () => void}[] = [];
  const open = () => createApp({listModels:async()=>[],
    lab, dataDir, activityHome: dataDir, cwd: dataDir, projectDir: dataDir, humanToken: token,
    openCodexUrl: 'http://127.0.0.1:1/v1', executables: { codex: join(dataDir, 'disabled'), claude: join(dataDir, 'disabled'), grok: join(dataDir, 'disabled') },
    brainstormGenerator: (input, signal) => new Promise(resolve => {
      // Deliberately let canceled requests resolve late.
      jobs.push({ input, signal, finish: () => resolve(output) });
    }),
  });
  let app = open();
  t.after(async () => {
    await app.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  let origin = await app.listen(0, '127.0.0.1');
  async function request<T = unknown>(path: string, body?: unknown, status = 200, auth = token): Promise<T> {
    const res = await fetch(origin + '/api' + path, {
      method: body === undefined ? 'GET' : 'POST', body: JSON.stringify(body),
      headers: { 'content-type': 'application/json', connection: 'close', ...(auth ? {'x-human-token': auth} : {}) },
      signal: AbortSignal.timeout(3000),
    });
    const value = await res.json();
    assert.equal(res.status, status, path + ' ' + JSON.stringify(value));
    return value as T;
  }
  const { doc: initial } = await request<{doc: FlowDoc}>('/flows', starter);
  const path = '/flows/' + initial.flow.id;
  const brain = path + '/brainstorm';
  const root = initial.nodes[0].id;
  const ask = { action: 'ask', targetId: root, lens: 'explore', requestId: 'question1', text: '달 기지', rev: 0, version: 0 };
  const doc = async () => (await request<{doc: FlowDoc}>(path)).doc;
  const read = () => request<BrainState>(brain);
  async function command(fields: object, status = 200) {
    const { version } = await read();
    return request<BrainState>(brain, { version, rev: (await doc()).flow.rev, ...fields }, status);
  }
  async function answer() {
    const pending = await request<BrainState>(brain, ask);
    assert.equal(pending.turns[0].status, 'pending');
    jobs[0].finish();
    const done = await read();
    assert.equal(done.turns[0].status, 'done');
    assert.equal(done.turns[0].reply, output.reply);
    assert.equal(done.turns[0].ideas.length, 2);
    return done.turns[0].ideas.map(idea => ({ turnId: ask.requestId, ideaId: idea.id }));
  }
  async function connect() {
    const ws = new WebSocket(origin.replace('http:', 'ws:') + '/ws');
    const signal = AbortSignal.timeout(3000);
    await once(ws, 'open', { signal });
    ws.send(JSON.stringify({ type: 'hello', flow_id: initial.flow.id, actor: 'tester' }));
    const [data] = await once(ws, 'message', { signal });
    const snapshot = JSON.parse(data.toString());
    assert.equal(snapshot.type, 'snapshot');
    assert.equal(snapshot.doc.flow.id, initial.flow.id);
    return ws;
  }
  return {
    jobs, path, brain, initial, root, ask, request, doc, read, command, answer, connect,
    edit: (...ops: Op[]) => request(path + '/ops', { ops }),
    async restart() {
      await app.close();
      app = open();
      origin = await app.listen(0, '127.0.0.1');
    },
  };
}

test('첫 생각은 초안 하나로 시작하고 읽기와 쓰기에 사람 토큰을 요구한다', async t => {
  const f = await fixture(t);
  const { flow, nodes, edges } = await f.doc();
  assert.equal(flow.mode, 'concept');
  assert.equal(flow.brainstorm, true);
  assert.deepEqual(nodes.map(n => [n.kind, n.title]), [['draft', '첫 생각']]);
  assert.deepEqual(edges, []);
  for (const auth of ['', 'wrong-token']) {
    await f.request(f.brain, undefined, 403, auth);
    await f.request(f.brain, f.ask, 403, auth);
  }
  assert.deepEqual(await f.read(), { version: 0, turns: [], defaults: { ...defaultBrain, model: '' } });
  assert.deepEqual(await f.doc(), f.initial);
  assert.equal(f.jobs.length, 0);
});

test('일반 생각 보드는 대화를 사용할 수 있고 실행 보드는 제외한다', async t => {
  const f = await fixture(t);
  const concept = await f.request<{doc: FlowDoc}>('/flows', { mode: 'concept', title: '일반' });
  assert.deepEqual(await f.request('/flows/' + concept.doc.flow.id + '/brainstorm'), { version: 0, turns: [], defaults: { ...defaultBrain, model: '' } });
  const agentic = await f.request<{doc: FlowDoc}>('/flows', { mode: 'agentic', title: '일반' });
  const path = '/flows/' + agentic.doc.flow.id + '/brainstorm';
  await f.request(path, undefined, 400);
  await f.request(path, { ...f.ask, targetId: agentic.doc.nodes[0].id }, 400);
  await f.request('/flows', { ...starter, mode: 'agentic' }, 400);
  assert.equal(f.jobs.length, 0);
});

test('실험실은 유효한 토큰으로도 대화와 생성기를 열지 않는다', async t => {
  const f = await fixture(t, true);
  await f.request(f.brain, undefined, 400);
  await f.request(f.brain, f.ask, 400);
  assert.deepEqual(await f.doc(), f.initial);
  assert.equal(f.jobs.length, 0);
});

test('생성 전 응답을 돌려주고 재전송과 중복 생성을 구별한다. 취소한 답은 뒤늦게 반영하지 않는다', async t => {
  const f = await fixture(t);
  const pending = await f.request<BrainState>(f.brain, f.ask);
  assert.equal(pending.turns[0].status, 'pending');
  assert.equal((await f.doc()).flow.title, f.ask.text);
  assert.equal(f.jobs[0].input.target.title, f.ask.text);
  assert.deepEqual(await f.request(f.brain, f.ask), pending);
  await f.command({ ...f.ask, rev: 1, version: pending.version, text: '다른 요청' }, 409);
  const next = { ...f.ask, requestId: 'question2', rev: 1, version: pending.version };
  await f.request(f.brain, next, 409);
  assert.equal(f.jobs.length, 1);
  const canceled = await f.command({ action: 'cancel', turnId: f.ask.requestId });
  assert.equal(f.jobs[0].signal.aborted, true);
  assert.equal(canceled.turns[0].status, 'canceled');
  const second = await f.request(f.brain, { ...next, version: canceled.version });
  f.jobs[0].finish();
  assert.deepEqual(await f.read(), second);
  f.jobs[1].finish();
  assert.deepEqual((await f.read()).turns.map(turn => turn.status), ['canceled', 'done']);
});

test('같은 요청 번호로 대화 방식만 바꾼 질문은 충돌한다', async t => {
  const f = await fixture(t);
  await f.answer();
  const state = await f.read();
  await f.request(f.brain, { ...f.ask, lens: 'challenge', version: state.version, rev: 1 }, 409);
  assert.deepEqual(await f.read(), state);
});

test('접속을 끊어도 질문은 유지되고 재접속 시 결과와 버전 알림을 받는다', async t => {
  const f = await fixture(t);
  const first = await f.connect();
  const pending = await f.request<BrainState>(f.brain, f.ask);
  first.close();
  await once(first, 'close', {signal: AbortSignal.timeout(3000)});
  assert.equal(f.jobs[0].signal.aborted, false);
  const second = await f.connect();
  assert.deepEqual(await f.read(), pending);
  const notice = once(second, 'message', {signal: AbortSignal.timeout(3000)});
  f.jobs[0].finish();
  const [data] = await notice;
  const done = await f.read();
  assert.deepEqual(JSON.parse(data.toString()), {type: 'brain', version: done.version});
  assert.equal(done.turns[0].status, 'done');
  second.close();
  await f.restart();
  assert.deepEqual(await f.read(), done);
  assert.deepEqual(await f.request(f.brain, f.ask), done);
  assert.equal(f.jobs.length, 1);
});

test('서버 종료로 끊긴 질문은 재시작하면 오류로 복구하고 다시 질문할 수 있다', async t => {
  const f = await fixture(t);
  await f.request(f.brain, f.ask);
  await f.restart();
  assert.equal(f.jobs[0].signal.aborted, true);
  const recovered = await f.read();
  assert.equal(recovered.turns[0].status, 'error');
  f.jobs[0].finish();
  assert.deepEqual(await f.read(), recovered);
  await f.request(f.brain, { ...f.ask, requestId: 'question2', version: recovered.version, rev: 1 });
  f.jobs[1].finish();
  assert.equal((await f.read()).turns[1].status, 'done');
});

test('보류와 복원은 문서를 보존하고 채택과 되돌리기는 가지와 연결을 함께 바꾼다', async t => {
  const f = await fixture(t);
  const [choice] = await f.answer();
  const before = await f.doc();
  const held = await f.command({ ...choice, action: 'hold' });
  assert.equal(held.turns[0].ideas[0].status, 'held');
  await f.command({ ...choice, action: 'adopt' }, 409);
  const restored = await f.command({ ...choice, action: 'restore' });
  assert.equal(restored.turns[0].ideas[0].status, 'open');
  assert.deepEqual(await f.doc(), before);
  const adopt = { ...choice, action: 'adopt' };
  await f.command({ ...adopt, version: held.version }, 409);
  await f.command({ ...adopt, rev: 0 }, 409);
  const adopted = (await f.command(adopt)).turns[0].ideas[0];
  assert.equal(adopted.status, 'adopted');
  await f.command(adopt, 409);
  const after = await f.doc();
  assert.equal(after.nodes.length, 2);
  const child = after.nodes.find(n => n.id === adopted.nodeId)!;
  assert.deepEqual([child.parent, child.title, child.body], [f.root, output.ideas[0].title, output.ideas[0].why]);
  assert.deepEqual(after.edges.map(e => [e.id, e.source, e.target]), [[adopted.edgeId, f.root, child.id]]);
  const undone = (await f.command({ ...choice, action: 'undo' })).turns[0].ideas[0];
  assert.equal(undone.status, 'open');
  assert.equal(undone.nodeId, undefined);
  assert.equal(undone.edgeId, undefined);
  assert.deepEqual((await f.doc()).nodes, before.nodes);
  assert.deepEqual((await f.doc()).edges, before.edges);
});

for (const change of ['편집', '삭제', '같은 ID로 교체', '하위 가지 추가']) {
  test('채택 뒤 ' + change + ' 시 되돌리기가 후속 변경을 보존한다', async t => {
    const f = await fixture(t);
    const [choice] = await f.answer();
    const idea = (await f.command({ ...choice, action: 'adopt' })).turns[0].ideas[0];
    const id = idea.nodeId!;
    if (change === '편집') await f.edit({op:'node.update', id, set:{body:'사용자 수정'}});
    else if (change === '삭제') await f.edit({op:'node.delete', id});
    else if (change === '같은 ID로 교체') {
      const doc = await f.doc();
      await f.edit({op:'node.delete', id}, {op:'node.add', node:doc.nodes.find(n => n.id === id)!},
        {op:'edge.add', edge:doc.edges[0]});
    } else await f.command({action:'write', requestId:'add-child', targetId:id, text:'후속 가지'});
    const before = await f.doc();
    const state = await f.read();
    await f.command({ ...choice, action: 'undo' }, 409);
    assert.deepEqual(await f.doc(), before);
    assert.deepEqual(await f.read(), state);
  });
}

test('응답 대기 중 원문이 바뀌면 도착한 제안을 폐기한다', async t => {
  const f = await fixture(t);
  await f.request(f.brain, f.ask);
  await f.edit({op:'node.update', id:f.root, set:{body:'새 조건'}});
  f.jobs[0].finish();
  const turn = (await f.read()).turns[0];
  assert.equal(turn.status, 'stale');
  assert.deepEqual(turn.ideas, []);
  assert.equal((await f.doc()).nodes[0].body, '새 조건');
});

test('응답 후 같은 ID와 내용으로 원래 노드를 다시 만들어도 채택을 거부한다', async t => {
  const f = await fixture(t);
  const [choice] = await f.answer();
  const node = (await f.doc()).nodes[0];
  await f.edit({op:'node.delete', id:f.root}, {op:'node.add', node});
  const before = await f.doc();
  assert.equal((await f.read()).turns[0].status, 'stale');
  await f.command({ ...choice, action: 'adopt' }, 409);
  assert.deepEqual(await f.doc(), before);
});

test('무관한 이동은 채택을 막지 않고 후속 질문에 결정과 경로를 전달한다', async t => {
  const f = await fixture(t);
  const [first, second] = await f.answer();
  const write = {action:'write', requestId:'manual-01', targetId:f.root, text:'관측소'};
  const manual = await f.command(write);
  const other = manual.turns[1].ideas[0].nodeId!;
  assert.deepEqual(await f.command(write), manual);
  assert.equal(f.jobs.length, 1);
  await f.edit({op:'node.update', id:other, set:{x:777, y:444}});
  await f.command({...second, action:'hold'});
  const adopted = await f.command({...first, action:'adopt'});
  const id = adopted.turns[0].ideas[0].nodeId!;
  const child = await f.command({...write, targetId:id, requestId:'manual-02', text:'상추\n물 순환'});
  const leaf = child.turns[2].ideas[0].nodeId!;
  const doc = await f.doc();
  assert.equal(doc.nodes.find(n => n.id === other)?.x, 777);
  assert.equal(doc.nodes.find(n => n.id === leaf)?.parent, id);
  assert.ok(doc.edges.some(e => e.source === id && e.target === leaf));
  assert.equal(f.jobs.length, 1);
  await f.command({action:'ask', targetId:leaf, requestId:'question2', text:'어떤 조건?', lens:'narrow'});
  const input = f.jobs[1].input;
  assert.deepEqual(input.target.path, ['달 기지', '온실']);
  assert.equal(input.target.title, '상추');
  assert.deepEqual(input.neighbors, ['온실']);
  assert.deepEqual(input.recent[0], {target:'달 기지', text:f.ask.text, reply:output.reply, accepted:['온실'], held:['먼지']});
  assert.deepEqual(input.recent[1].accepted, ['관측소']);
});

test('첫 직접 입력은 루트를 채우고 실행과 실행 모드 전환을 거부한다', async t => {
  const f = await fixture(t);
  await f.command({action:'write', targetId:f.root, requestId:'manual-01', text:'직접 쓴 주제'});
  const before = await f.doc();
  assert.deepEqual(before.nodes.map(n => [n.id, n.title]), [[f.root, '직접 쓴 주제']]);
  assert.equal(before.flow.title, '직접 쓴 주제');
  await f.request(f.path + '/ops', {ops:[{op:'flow.update', set:{mode:'agentic'}}]}, 409);
  await f.request(f.path + '/runs', {}, 409);
  assert.deepEqual(await f.request(f.path + '/runs'), {runs:[]});
  assert.deepEqual(await f.doc(), before);
  assert.equal(f.jobs.length, 0);
});

test('그룹 안에서는 채택한 가지가 그룹과 결정 내역을 유지하고 직접 쓴 자식을 보호한다', async t => {
  const f = await fixture(t);
  await f.command({action:'write', targetId:f.root, requestId:'manual-01', text:'달 기지'});
  await f.edit({op:'node.add', node:{id:'group1', kind:'group', title:'장소'}},
    {op:'node.update', id:f.root, set:{group:'group1'}});
  await f.command({action:'ask', targetId:f.root, requestId:'question1', lens:'explore', text:'시설은?'});
  f.jobs[0].finish();
  const [first, second] = (await f.read()).turns[1].ideas;
  const choice = {turnId:'question1', ideaId:first.id};
  await f.command({action:'hold', turnId:'question1', ideaId:second.id});
  await f.edit({op:'node.update', id:'group1', set:{x:500}});
  const adopted = await f.command({...choice, action:'adopt'});
  const id = adopted.turns[1].ideas[0].nodeId!;
  assert.equal((await f.doc()).nodes.find(n => n.id === id)?.group, 'group1');
  const manual = await f.command({action:'write', targetId:id, requestId:'manual-02', text:'상추'});
  const leaf = manual.turns[2].ideas[0].nodeId!;
  const before = await f.doc();
  assert.equal(before.nodes.find(n => n.id === leaf)?.group, 'group1');
  await f.command({...choice, action:'undo'}, 409);
  assert.deepEqual(await f.doc(), before);
  await f.command({action:'ask', targetId:leaf, requestId:'question2', lens:'challenge', text:'위험은?'});
  const input = f.jobs[1].input;
  assert.deepEqual(input.target.path, ['달 기지', '온실']);
  assert.deepEqual(input.recent[1].accepted, ['온실']);
  assert.deepEqual(input.recent[1].held, ['먼지']);
});

test('가운데 후보를 먼저 붙여도 앞선 후보는 그 위에 자리잡고 원래 가지의 순서를 보존한다',async t=>{
  const f=await fixture(t);
  const [a,b]=await f.answer();
  const bId=(await f.command({...b,action:'adopt'})).turns[0].ideas[1].nodeId;
  const old=(await f.doc()).nodes.find(n=>n.id===bId)!;
  const aId=(await f.command({...a,action:'adopt'})).turns[0].ideas[0].nodeId;
  const doc=await f.doc();
  assert.equal(doc.nodes.find(n=>n.id===bId)?.order,old.order);
  assert.ok(doc.nodes.find(n=>n.id===aId)!.order<old.order);
});

for(const layout of ['LR','TB'] as const)test('자유 배치에서 선택 순서가 달라도 먼저 있던 가지를 지나치지 않는다 · '+layout,async t=>{
  const f=await fixture(t);
  const [a,b]=await f.answer();
  await f.edit({op:'flow.update',set:{layout,arrange:'free'}});
  const id=(await f.command({...b,action:'adopt'})).turns[0].ideas[1].nodeId;
  const previous=(await f.doc()).nodes.find(n=>n.id===id)!;
  const nextId=(await f.command({...a,action:'adopt'})).turns[0].ideas[0].nodeId;
  const doc=await f.doc();
  const next=doc.nodes.find(n=>n.id===nextId)!;
  assert.deepEqual(doc.nodes.find(n=>n.id===id),previous);
  assert.ok(layout==='LR'?next.y+64<previous.y:next.x+176<previous.x);
});
