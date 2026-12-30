/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ChatMessage, RoomState, ThreadMessage } from '@aflow/core';

import { RoomPanel, DiscussionMessage, isRoomMemberName } from './Collaboration.tsx';
import { MentionField } from './MentionField.tsx';
import { NewThread } from './CommentComposer.tsx';
import { commentKey } from './commentTarget.ts';
import type { Api } from './api.ts';

const owner = { id: 'owner', name: '주인' };
const member = { id: 'member-1', name: '다솜' };
const room: RoomState = { enabled: true, locked: true, owner: true, self: owner, members: [owner, member] };
const localOwner = { id: 'owner', name: '소유자' };
const local: RoomState = { enabled: true, local: true, locked: false, owner: true, self: localOwner, members: [localOwner] };
const message: ThreadMessage = {
  id: 'message-1', author: '다솜', authorId: member.id, created_at: '2026-12-20T10:00:00Z',
  body: '@주인 @Codex <script>외부 코드</script>', mentions: [owner.id], agents: ['Codex'],
};
const ask = async () => assert.fail('렌더링만으로 모델을 호출했습니다.');
const renderMessage = (value: ThreadMessage, viewer = room) =>
  renderToStaticMarkup(createElement(DiscussionMessage, { message: value, room: viewer, ask }));

test('편집자 이름은 1~24자의 한글, 영문, 숫자, 밑줄, 붙임표를 허용한다', () => {
  for (const name of ['다솜-A_2', 'Z', '가'.repeat(24), '다솜'.normalize('NFD')]) assert.ok(isRoomMemberName(name), name);
  for (const name of ['', '가'.repeat(25), '다 솜', '@다솜', '가\n', 'A!', '👤']) assert.equal(isRoomMemberName(name), false, name);
});

test('멘션 입력창은 공유 상태와 무관하게 트리거를 표시하며 목록은 닫힌 채 시작한다', () => {
  const markup = (state?: RoomState) => renderToStaticMarkup(createElement(MentionField, {
    room: state, value: '주석 초안', onChange: () => assert.fail(), label: '새 주석', placeholder: '주석을 입력하세요',
  }));
  const html = markup(room);
  assert.match(html, /aria-label="새 주석".*rows="3".*주석 초안/);
  assert.match(html, /type="button".*aria-label="멘션 추가".*aria-expanded="false"/);
  assert.doesNotMatch(html, /data-mention-popup|@Codex|@다솜/);
  for (const state of [{ ...room, enabled: false }, undefined]) {
    const privateHtml = markup(state);
    assert.match(privateHtml, /type="button".*aria-label="멘션 추가".*aria-expanded="false"/);
    assert.doesNotMatch(privateHtml, /data-mention-popup|@Codex|@다솜/);
  }
});

test('새 주석에서 기존 담당 초안을 한 줄 자동완성 입력으로 복원한다', () => {
  for (const assignee of ['직접 입력한 이름', '@agent']) {
    const drafts = createDrafts();
    drafts.set('new:' + commentKey(null), '본문 초안');
    drafts.set('assignee:' + commentKey(null), assignee);
    const api = { createThread: async () => assert.fail('렌더링 중 주석을 등록했습니다.') } as unknown as Api;
    const html = renderToStaticMarkup(createElement(DraftScope.Provider, {
      value: drafts,
      children: createElement(NewThread, {
        rev: 1, api, flowId: 'board-1', selection: null, update: () => assert.fail(),
      }),
    }));
    assert.match(html, /aria-label="새 주석".*본문 초안/);
    assert.match(html, /<input[^>]*aria-label="담당 지정"[^>]*role="combobox"/);
    assert.ok(html.includes(`value="${assignee}"`));
    assert.match(html, /type="button"[^>]*aria-label="담당 후보 열기"/);
  }
});

test('서버가 표시한 멘션과 실제 참여자의 메시지만 소유자에게 답변 버튼을 보여준다', () => {
  assert.match(renderMessage(message), /나를 멘션함.*Codex 답변 요청/);
  assert.match(renderMessage(message), /&lt;script&gt;외부 코드/);
  const viewer = { ...room, owner: false, self: member };
  assert.match(renderMessage(message, viewer), /· 나/);
  assert.doesNotMatch(renderMessage(message, viewer), /답변 요청|나를 멘션함/);
  assert.doesNotMatch(renderMessage({ ...message, authorId: undefined }), /답변 요청/);
  assert.doesNotMatch(renderMessage({ ...message, agents: undefined }), /답변 요청/);
  assert.doesNotMatch(renderMessage(message, { ...room, enabled: false }), /답변 요청/);
  assert.doesNotMatch(renderMessage({ ...message, mentions: [] }), /나를 멘션함/);
});

test('접수된 모델 요청의 상태와 실제 답변을 구분한다', () => {
  for (const [status, label] of [['offline', '연결 안 됨'], ['pending', '응답 대기'], ['failed', '요청 실패'], ['done', '응답 완료']] as const) {
    const answer = status === 'done' ? '서버가 반환한 답변' : undefined;
    const html = renderMessage({ ...message, request: { agent: 'Codex', status, answer } });
    assert.ok(html.includes(label));
    assert.doesNotMatch(html, /답변 요청/);
    assert.equal(html.includes('서버가 반환한 답변'), status === 'done');
  }
});

test('채팅은 보드 공유 상태에 맞는 관리와 대화 기록을 보여준다', () => {
  const chat: ChatMessage[] = [
    { ...message, seq: 3, body: '먼저 쓴 메시지' },
    { ...message, id: 'message-2', seq: 4, body: '나중에 쓴 메시지' },
  ];
  const render = (state: RoomState) => renderToStaticMarkup(createElement(RoomPanel, {
    api: {
      stopRoom: async()=>assert.fail(), enableRoom: async () => assert.fail(), issueMember: async () => assert.fail(),
      revokeMember: async () => assert.fail(), sendChat: async () => assert.fail(),
    },
    flowId: 'board-1', room: state, messages: chat, refresh: () => {}, older: async () => {}, more: true, ask,
  }));
  const ownerHtml = render(room);
  assert.match(ownerHtml, /이전 메시지 더 보기/);
  assert.match(ownerHtml, /먼저 쓴 메시지.*나중에 쓴 메시지/);
  assert.match(ownerHtml, /초대 키 발급/);
  assert.match(ownerHtml, /공유 중지/);
  assert.match(ownerHtml, /AFLOW_EDITOR_TOKEN/);
  assert.match(render({...room,enabled:false,paused:true}),/채팅은 보존됩니다/);
  assert.match(ownerHtml, /다솜의 편집 권한 취소/);
  assert.doesNotMatch(ownerHtml, /주인의 편집 권한 취소/);
  const memberHtml = render({ ...room, owner: false, self: member });
  assert.match(memberHtml, /aria-label="보드 채팅 메시지"/);
  assert.match(memberHtml, /aria-label="멘션 추가"/);
  assert.match(memberHtml, /메시지 보내기/);
  assert.doesNotMatch(memberHtml, /초대 키 발급|편집 권한 취소/);
  const disabledHtml = render({ ...room, enabled: false });
  assert.match(disabledHtml, /초대 키를 받은 사람만 참여/);
  assert.doesNotMatch(disabledHtml, /먼저 쓴 메시지|초대 키 발급/);
  for (const state of [local, { ...room, locked: false, enabled: false }, { ...room, locked: false, enabled: false, owner: false }]) {
    assert.doesNotMatch(render(state), /공유를 켜|공유 켜기|초대 키 발급|AFLOW_EDITOR_TOKEN|편집 권한 관리/);
  }
  const localHtml = render(local);
  assert.match(localHtml, /소유자 · 나/);
  assert.match(localHtml, /먼저 쓴 메시지.*나중에 쓴 메시지/);
  assert.match(localHtml, /aria-label="보드 채팅 메시지"/);
  assert.match(localHtml, /메시지 보내기/);
  assert.match(renderMessage({ ...message, author: '소유자', authorId: 'owner' }, local),
    /소유자<span[^>]*> · 나.*나를 멘션함.*Codex 답변 요청/);
});

import { createDrafts, DraftScope } from './roomDrafts.ts';
import { workspaceTabs, waitingForBoard } from './workspaceTabs.ts';
import { mergeChat } from './useRoom.ts';
import { makeApi } from './api.ts';

test('공유 발상 보드의 편집자는 일반 편집기와 주석·채팅만 연다',()=>{
  for(const id of ['brain','chat','properties','style','threads','runs'] as const){
    const {tab,tabs}=workspaceTabs(id,true,true);
    assert.deepEqual(tabs.map(t=>t.id),['properties','style','threads','chat']);
    assert.equal(tab,id==='threads'||id==='chat'||id==='style'?id:'properties');
  }
  assert.equal(waitingForBoard(false,undefined,''),false);
  assert.equal(waitingForBoard(true,undefined,''),true);
  assert.equal(waitingForBoard(true,undefined,'실패'),false);
  assert.equal(waitingForBoard(true,{},''),false);
});

test('초안은 탭 전환을 견디고 늦게 도착한 전송 확인이 새 초안을 지우지 않는다',()=>{
  const drafts=createDrafts();
  drafts.set('chat','메시지');
  const sent=drafts.read('chat');
  drafts.set('reply:1','별도 답변');
  assert.equal(drafts.read('chat'),sent);
  drafts.set('chat','다음 메시지');
  drafts.complete('chat',sent);
  assert.equal(drafts.read('chat').value,'다음 메시지');
  drafts.complete('chat',drafts.read('chat'));
  assert.equal(drafts.read('chat').value,'');
  assert.equal(drafts.read('reply:1').value,'별도 답변');
  assert.equal(createDrafts().read('reply:1').value,'');
});

test('늦은 채팅 조회가 실시간 모델 답변 상태를 덮어쓰지 않는다',()=>{
  const first={...message,seq:1},last={...message,id:'last',seq:2};
  const done:ChatMessage={...last,request:{agent:'Claude',status:'done',answer:'완료'}};
  assert.deepEqual(mergeChat([done],[first,last]),[first,done]);
  assert.deepEqual(mergeChat([first,last],[done]),[first,done]);
});

test('초대 키와 원문은 URL에 넣지 않고 리디렉션을 차단한다',async t=>{
  const urls:string[]=[];
  t.mock.method(globalThis,'fetch',async (url:string,options:RequestInit)=>{
    urls.push(url);
    const headers=new Headers(options.headers);
    assert.equal(headers.get('x-editor-token'),'edit_test');
    assert.equal(headers.has('x-human-token'),false);
    assert.equal(options.redirect,'error');
    return Response.json({});
  });
  const api=makeApi({actor:'봄',token:'edit_test',editor:true});
  await api.sendChat('f','비공개');
  await api.listFlows();
  assert.deepEqual(urls,['/api/flows/f/room/chat','/api/flows']);
});

import {rejectPending} from './realtime.ts';
test('거절되거나 전송 결과를 모르는 편집 뒤의 예상 판본을 다른 창의 판본으로 대체하지 않는다',()=>{
  const recovered:number[]=[];
  const queue=[1,2,3].map(seq=>({seq,ops:[],require_rev:seq+5,rejected:()=>recovered.push(seq)}));
  assert.deepEqual(rejectPending(queue,1,true),[]);
  assert.deepEqual(recovered,[1,2,3]);
  assert.deepEqual(rejectPending(queue,1,false),queue.slice(1));
});

import {nextChatCursor} from './useRoom.ts';
test('늦은 답변이 이전 대화 49건을 건너뛰거나 중복시키지 않는다',()=>{
  const rows=Array.from({length:100},(_,i)=>({...message,seq:i+1,id:'m'+(i+1)}));
  const recent={messages:rows.slice(50),more:true};
  const cursor=nextChatCursor(undefined,recent);
  const late:ChatMessage={...rows[0],request:{agent:'Codex',status:'done',answer:'답변'}};
  const live=mergeChat(recent.messages,[late]);
  const previous={messages:rows.filter(m=>m.seq<cursor),more:false};
  const history=mergeChat(live,previous.messages);
  assert.deepEqual(history.map(m=>m.seq),rows.map(m=>m.seq));
  assert.equal(history[0].request?.answer,'답변');
  assert.equal(nextChatCursor(nextChatCursor(cursor,previous),recent),0);
});

test('초대 키가 거절되면 계정 세션 없이 보드를 다시 요청하지 않는다',async t=>{
  const identity={actor:'나',editor:true,token:'edit_expired'};
  let calls=0;
  t.mock.method(globalThis,'fetch',async (_url:string,options:RequestInit)=>{
    calls++;
    const headers=new Headers(options.headers);
    assert.equal(headers.get('x-editor-token'),identity.token);
    assert.equal(headers.has('x-human-token'),false);
    return Response.json({},{status:403});
  });
  await assert.rejects(makeApi(identity).listFlows(),{status:403});
  assert.equal(calls,1);
});
