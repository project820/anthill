import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { appLocales, tr, type ChatMessage, type FlowDoc, type RoomState, type Thread, type ThreadMessage } from '@aflow/core';
import roleMessages from '../../core/src/locales/collab-role.ts';
import type { Api } from './api.ts';
import { DiscussionMessage, isRoomMemberName, RoomPanel } from './Collaboration.tsx';
import { setAppLocale } from './i18n.ts';
import { findMention, mentionOptions, replaceMention } from './mentions.ts';
import { participantLabel } from './realtime.ts';
import { Threads } from './Threads.tsx';

const owner = { id: 'owner', name: '소유자' };
const viewer = { id: 'viewer', name: 'Élodie' };
const message = { id: 'm1', body: '원문 {0} · 原文', created_at: '2026-12-30T07:00:00Z', agents: ['Codex'] as const };
const unexpected = async () => assert.fail('화면을 렌더링하면서 변경을 요청했습니다.');
const api = { enableRoom: unexpected, stopRoom: unexpected, issueMember: unexpected, revokeMember: unexpected, sendChat: unexpected };

function renderMessage(author: Pick<ThreadMessage, 'author' | 'authorId'>, room: RoomState, mentions?: string[]) {
  return renderToStaticMarkup(<DiscussionMessage
    message={{ ...message, ...author, agents: [...message.agents], mentions }} room={room} ask={unexpected} />);
}

function renderRoom(room: RoomState, messages: ChatMessage[] = []) {
  return renderToStaticMarkup(<RoomPanel api={api} flowId="board" room={room} messages={messages} refresh={() => assert.fail()}
    older={unexpected} more={false} ask={unexpected} />);
}

function hasRole(html: string, role: 'owner' | 'editor' | 'unknown', text: string) {
  assert.ok(html.includes('class="collab-role collab-role-' + role + '">' + text + '</span>'), html);
}

test('소유자와 같은 표시 이름의 편집자도 작성자 ID로 구분한다', () => {
  const collisions: string[] = [];
  try {
    for (const locale of appLocales) {
      setAppLocale(locale);
      const displayedOwner = tr(locale, '소유자');
      const nameCollides = isRoomMemberName(displayedOwner);
      if (nameCollides) collisions.push(locale);
      const editor = { id: 'editor', name: nameCollides ? displayedOwner : 'Élodie' };
      const room = { enabled: true, locked: true, owner: false, self: editor, members: [owner, editor] };
      const fromOwner = renderMessage({ author: owner.name, authorId: owner.id }, room);
      const fromEditor = renderMessage({ author: editor.name, authorId: editor.id }, room);
      assert.ok(fromOwner.includes('>' + displayedOwner + '<'), locale);
      assert.ok(fromEditor.includes('>' + editor.name + '<'), locale);
      assert.ok(fromEditor.includes(message.body), locale);
      const ownerRoom = renderRoom({ ...room, owner: true, self: owner });
      if (locale === 'ko') for (const html of [fromOwner, ownerRoom]) assert.doesNotMatch(html, /collab-role-owner/);
      else for (const html of [fromOwner, ownerRoom]) hasRole(html, 'owner', tr(locale, '보드 소유자'));
      hasRole(fromEditor, 'editor', tr(locale, '보드 편집자'));
      assert.doesNotMatch(fromEditor, /collab-role-owner/);
      assert.ok(!fromOwner.includes(tr(locale, '{0} 답변 요청', 'Codex')), locale);
      assert.ok(!fromEditor.includes(tr(locale, '{0} 답변 요청', 'Codex')), locale);
      hasRole(renderRoom(room), 'editor', tr(locale, '보드 편집자'));
    }
    assert.deepEqual(collisions, ['ja', 'zh-Hans', 'zh-Hant', 'es', 'fr']);
  } finally { setAppLocale('ko'); }
});

test('이전 작성자 이름과 작성 당시 식별자를 보존하고 이름으로 권한을 추정하지 않는다', () => {
  const room = { enabled: true, owner: true, self: owner, members: [owner] };
  const previous = renderMessage({ author: '以前の表示名', authorId: owner.id }, room);
  assert.ok(previous.includes('>以前の表示名<'));
  hasRole(previous, 'owner', '보드 소유자');
  assert.ok(previous.includes('Codex 답변 요청'));

  const revoked = renderMessage({ author: 'Propriétaire', authorId: 'previous-editor' }, room);
  assert.ok(revoked.includes('>Propriétaire<'));
  hasRole(revoked, 'editor', '보드 편집자');

  const old = renderMessage({ author: '소유자' }, room);
  assert.ok(old.includes('>소유자<'));
  hasRole(old, 'unknown', '신원 미확인');
  assert.doesNotMatch(old, /collab-role-owner|collab-role-editor|Codex 답변 요청/);
});

test('멘션의 실제 수신자를 역할로 구분하고 입력하는 이름은 그대로 유지한다', () => {
  const editor = { id: 'editor', name: '所有者' };
  const room = { enabled: true, owner: false, self: viewer, members: [owner, editor, viewer] };
  const html = renderMessage({ author: viewer.name, authorId: viewer.id }, room, [owner.id, editor.id]);
  assert.ok(html.includes('@소유자'));
  assert.ok(html.includes('@所有者'));
  assert.doesNotMatch(html, /collab-role-owner/);
  hasRole(html, 'editor', '보드 편집자');
  const match = findMention('@', 1)!;
  const options = mentionOptions(room, '');
  for (const member of [owner, editor]) {
    const option = options.find(({ id }) => id === 'member:' + member.id)!;
    assert.equal(replaceMention('@', match, option.name, 'assignee').value, '@' + member.name);
  }
});

test('채팅 기록과 주석 목록에서 같은 작성자 역할을 표시한다', () => {
  const editor = { id: 'editor', name: '所有者' };
  const room = { enabled: true, locked: true, owner: false, self: editor, members: [owner, editor] };
  const posts: ChatMessage[] = [owner, editor].map(({ id, name }, index) => ({
    id: String(index), seq: index, authorId: id, author: name, body: message.body, created_at: message.created_at,
  }));
  const doc: FlowDoc = {
    flow: { id: 'board', title: '原文', rev: 1, layout: 'LR', created_at: message.created_at, updated_at: message.created_at },
    nodes: [], edges: [],
  };
  const thread: Thread = {
    id: 'thread', flow_id: 'board', status: 'open', target_type: 'flow', target_id: null,
    anchor: {}, messages: posts, created_at: message.created_at, updated_at: message.created_at,
    assignee: null, claimed_by: null, lease_until: null, base_rev: 1, created_by: owner.name,
    proposal: null, applied_rev: null,
  };
  try {
    setAppLocale('ja');
    const comments = renderToStaticMarkup(<Threads doc={doc} api={api as unknown as Api} room={room}
      selection={null} threads={[thread]} human={false} update={() => assert.fail()} preview={null}
      setPreview={() => assert.fail()} previewError="" pendingEdits={false} />);
    for (const html of [renderRoom(room, posts), comments]) {
      assert.ok(html.includes(message.body));
      hasRole(html, 'owner', tr('ja', '보드 소유자'));
      hasRole(html, 'editor', tr('ja', '보드 편집자'));
    }
  } finally { setAppLocale('ko'); }
});

test('별도 어휘집은 여섯 번역에서 소유자와 편집자 역할을 구분한다', () => {
  const labels: Record<'보드 소유자' | '보드 편집자', readonly string[]> = roleMessages;
  for (const [i, locale] of appLocales.slice(1).entries()) {
    assert.ok(labels['보드 소유자'][i], locale);
    assert.ok(labels['보드 편집자'][i], locale);
    assert.notEqual(labels['보드 소유자'][i], labels['보드 편집자'][i], locale);
  }
});

test('접속자는 공유 역할로 구별한다. 직접 정한 이름은 번역하지 않는다', () => {
  try {
    for (const locale of appLocales) {
      setAppLocale(locale);
      const owner = tr(locale, '소유자');
      assert.equal(participantLabel({ actor: '소유자#abc', roomRole: 'owner' }, 'User'), owner);
      assert.equal(participantLabel({ actor: owner + '#abc', roomRole: 'editor' }, 'User'),
        owner + ' · ' + tr(locale, '보드 편집자'));
      assert.equal(participantLabel({ actor: '나#abc' }, '나'), tr(locale, '{0} (다른 창)', '나'));
      assert.equal(participantLabel({ actor: '나#abc' }, '나', tr(locale, '나')),
        tr(locale, '{0} (다른 창)', tr(locale, '나')));
    }
  } finally { setAppLocale('ko'); }
});
