import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import type { ThreadMessage } from '@aflow/core';
import { Discussion } from './discussion.ts';
import { Editing } from './editing.ts';
import * as roomAccess from './room-access.ts';
import type { RoomPrompt } from './room-model.ts';
import { Store } from './store.ts';

function fixture(t: TestContext) {
  const store = new Store(':memory:');
  const now = () => 0;
  const editing = new Editing(store, now, () => {});
  const { flow } = editing.create('로컬 보드', 'concept');
  const prompts: RoomPrompt[] = [];
  const discussion = new Discussion(store, now, async (_agent, prompt) => {
    prompts.push(prompt);
    return { status: 'done', answer: '로컬 답변' };
  }, () => {});
  t.after(async () => {
    await discussion.close();
    store.close();
  });
  return { store, editing, flow: flow.id, discussion, prompts };
}

const mentioned = '@소유자 (@cOdEx) 연락처 mail@Claude';
const ownerMetadata = { author: '소유자', authorId: 'owner', mentions: ['owner'], agents: ['Codex'] };
const assertOwnerMessage = ({ author, authorId, mentions, agents }: ThreadMessage) =>
  assert.deepEqual({ author, authorId, mentions, agents }, ownerMetadata);

test('로컬 방은 키나 공유 설정 없이 고정 소유자 한 명을 반환한다', () => {
  assert.equal(typeof roomAccess.localRoom, 'function');
  const self = { id: 'owner', name: '소유자' };
  assert.deepEqual(roomAccess.localRoom(), {
    enabled: true, local: true, locked: false, owner: true, self, members: [self],
  });
});

test('로컬 채팅은 공유를 켜지 않고 명시적으로 선택한 모델만 요청한다', async t => {
  const { store, flow, discussion, prompts } = fixture(t);
  assert.throws(() => discussion.post(flow, '외부 호출', mentioned), { status: 409 });
  const { message } = discussion.post(flow, '나', mentioned, true);
  assertOwnerMessage(message);
  assert.equal(store.rooms.enabled(flow), false);
  assert.equal(store.rooms.locked(), false);
  assert.deepEqual(discussion.page(flow, undefined, true), { messages: [message], more: false });
  assert.deepEqual(discussion.page(flow), { messages: [], more: false });
  const request = { messageId: message.id, agent: 'Codex' };
  assert.throws(() => discussion.ask(flow, request), { status: 400 });
  assert.throws(() => discussion.ask(flow, { ...request, agent: 'Claude' }, true), { status: 400 });
  assert.equal(prompts.length, 0);
  assert.deepEqual(discussion.ask(flow, request, true), { ok: true });
  const reopened = new Discussion(store, () => 0, async () => assert.fail(), () => {});
  assert.equal(discussion.page(flow, undefined, true).messages[0]?.request?.status, 'pending');
  assert.equal(reopened.page(flow, undefined, true).messages[0]?.request?.status, 'failed');
  assert.throws(() => discussion.ask(flow, request, true), { status: 409 });
  await setImmediate();
  assert.deepEqual(prompts, [{ title: '로컬 보드', target: undefined, history: [], question: mentioned }]);
  assert.deepEqual(discussion.page(flow, undefined, true).messages[0]?.request, {
    agent: 'Codex', model: 'gpt-6.1-terra', effort: null, status: 'done', answer: '로컬 답변',
  });
  assert.deepEqual(reopened.page(flow, undefined, true), discussion.page(flow, undefined, true));
});

test('로컬 채팅은 보드별로 페이지를 나누고 삭제된 보드의 채팅을 지운다', t => {
  const { store, editing, flow, discussion } = fixture(t);
  const other = editing.create('다른 보드', 'concept').flow.id;
  for (let number = 1; number <= 51; number++) discussion.post(flow, '나', String(number), true);
  discussion.post(other, '나', '다른 대화', true);
  const recent = discussion.page(flow, undefined, true);
  assert.equal(recent.more, true);
  assert.equal(recent.messages.length, 50);
  assert.equal(recent.messages.at(-1)?.body, '51');
  const older = discussion.page(flow, recent.messages[0].seq, true);
  assert.equal(older.more, false);
  assert.deepEqual(older.messages.map(message => message.body), ['1']);
  store.deleteFlow(flow);
  discussion.stop(flow);
  assert.equal(store.setting(`local-chat:${flow}`), undefined);
  assert.deepEqual(discussion.page(other, undefined, true).messages.map(message => message.body), ['다른 대화']);
  assert.throws(() => discussion.post(flow, '나', '삭제된 보드', true), { status: 404 });
});

test('로컬 주석과 답글만 고정 소유자 멘션을 기록하고 답변을 요청할 수 있다', async t => {
  const { store, editing, flow, discussion, prompts } = fixture(t);
  const input = { target_type: 'flow', body: mentioned };
  const legacy = editing.createThread(flow, '기존 호출', input, true);
  assert.equal(legacy.messages[0].author, '기존 호출');
  assert.equal(legacy.messages[0].authorId, undefined);
  const thread = editing.createThread(flow, '나', input, true, true);
  assert.equal(thread.created_by, '소유자');
  assertOwnerMessage(thread.messages[0]);
  assertOwnerMessage(editing.reply(thread.id, '나', mentioned, true).messages[1]);
  assert.equal(editing.reply(thread.id, '기존 호출', mentioned).messages[2].authorId, undefined);
  const request = { threadId: thread.id, messageId: thread.messages[0].id, agent: 'Codex' };
  assert.throws(() => discussion.ask(flow, request), { status: 400 });
  assert.throws(() => discussion.ask(flow, { ...request, messageId: legacy.messages[0].id }, true), { status: 400 });
  assert.equal(prompts.length, 0);
  assert.deepEqual(discussion.ask(flow, request, true), { ok: true });
  await setImmediate();
  assert.equal(prompts[0]?.target, '로컬 보드');
  assert.equal(store.thread(thread.id)?.messages[0].request?.answer, '로컬 답변');
});

test('잠금 DB는 desktop 플래그가 있어도 공유 경로와 기존 작성자를 사용한다', t => {
  const { store, editing, flow, discussion } = fixture(t);
  const access = new roomAccess.RoomAccess(store, Buffer.from('owner-secret'));
  access.enable(flow);
  const { member } = access.issue(flow, '봄');
  const { message } = discussion.post(flow, member.name, '@소유자 @Codex', true);
  assert.equal(message.authorId, member.id);
  assert.deepEqual(message.mentions, ['owner']);
  const thread = editing.createThread(flow, member.name, { target_type: 'flow', body: '@봄 @Codex' }, false, true);
  assert.equal(thread.messages[0].authorId, member.id);
  assert.deepEqual(thread.messages[0].mentions, [member.id]);
  store.rooms.pause(flow);
  assert.throws(() => discussion.post(flow, '소유자', mentioned, true), { status: 409 });
  assert.throws(() => discussion.ask(flow, { messageId: message.id, agent: 'Codex' }, true), { status: 400 });
  const { messages } = editing.reply(thread.id, '기존 작성자', mentioned, true);
  assert.equal(messages[1].author, '기존 작성자');
  assert.equal(messages[1].authorId, undefined);
});

test('개인 모드의 지연 응답이 공유 전환 뒤 새 참여자에게 전송되지 않는다', async t=>{
  const {store, flow}=fixture(t);
  const events:unknown[]=[];
  const pending=new Discussion(store,Date.now,async()=>({status:'done',answer:'비공개 답변'}),(_,event)=>events.push(event));
  const {message}=pending.post(flow,'나','@Codex 개인 질문',true);
  pending.ask(flow,{messageId:message.id,agent:'Codex'},true);
  events.length=0;
  const access=new roomAccess.RoomAccess(store,Buffer.from('owner-secret'));
  access.enable(flow);
  access.issue(flow,'봄');
  await setImmediate();
  assert.deepEqual(events,[]);
  assert.deepEqual(pending.page(flow),{messages:[],more:false});
  await pending.close();
});
