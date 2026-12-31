import { ConfirmationCancelled } from './confirmation.ts';
import { ui } from './i18n.ts';
import {useDraft} from './roomDrafts.ts';
import React, { useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import type { ChatMessage, MentionModels, RoomAgent, RoomState, ThreadMessage } from '@aflow/core';
import { dateTime, personName } from './labels.ts';
import { ApiError } from './api.ts';
import { openHelp } from './Help.tsx';
import { MentionField } from './MentionField.tsx';
import { roomAgents, isRoomMemberName } from './mentions.ts';
import { effortLabels, type Harness } from './harness.tsx';
import { modelName } from './modelChoice.ts';

type Ask = (messageId: string, agent: RoomAgent) => Promise<void>;
type RoomApi = {
  startSharing?: (flowId: string) => Promise<RoomState>;
  endSharing?: () => Promise<{ok:true;}>;
  stopRoom: (flowId: string) => Promise<RoomState>;
  enableRoom: (flowId: string) => Promise<RoomState>;
  issueMember: (flowId: string, name: string) => Promise<{ token: string }>;
  revokeMember: (flowId: string, memberId: string) => Promise<{ ok: true }>;
  sendChat: (flowId: string, body: string) => Promise<{ message: ChatMessage }>;
};
type RoomPanelProps = {
  insteadOfSharing?: React.ReactNode;
  api: RoomApi;
  flowId: string;
  room: RoomState;
  messages: ChatMessage[];
  onSent?: (message:ChatMessage)=>void;
  refresh: () => void;
  older: () => Promise<void>;
  more: boolean;
  ask: Ask;
  models?: MentionModels;
  /** Whether everything typed so far is saved. */
  settled?: () => boolean;
};

const maxMessageLength = 4000;
const requestLabels = {
  pending: '응답 대기',
  offline: '연결 안 됨',
  done: '응답 완료',
  failed: '요청 실패',
};

// The room protocol reserves this ID. The displayed name is independent of the role.
const ownerId = 'owner';
type RoomRole = 'owner' | 'editor' | 'unknown';

function authorRole(id?: string): RoomRole {
  // A recorded editor ID still identifies the role at posting after the key is revoked.
  return !id ? 'unknown' : id === ownerId ? 'owner' : 'editor';
}

function RoleBadge({ role, name }: { role: RoomRole; name?: string }) {
  // Nobody else can be called this, and in Korean it already says who it is.
  if (role === 'owner' && name === '소유자' && ui('소유자') === name) return null;
  return <span className={`collab-role collab-role-${role}`}>{
    ui(role === 'owner' ? '보드 소유자' : role === 'editor' ? '보드 편집자' : '신원 미확인')
  }</span>;
}

/** What the server said, where it said something. */
const reason = (error: unknown, otherwise: string) => error instanceof ConfirmationCancelled ? '' : error instanceof ApiError && error.status < 500 && error.status !== 403 && error.message ? error.message : otherwise;

export { isRoomMemberName } from './mentions.ts';

/** The model by name, and how deeply it was asked to think. */
function answeredBy(agent: RoomAgent, { model, effort, served }: { model?: string | null; effort?: string | null; served?: string }) {
  if (!model && !served) return '';
  const name = modelName(served ?? model, agent.toLowerCase() as Harness);
  const thinking = effort && Object.hasOwn(effortLabels, effort) ? (effortLabels as Record<string,string>)[effort] : effort;
  return name + (thinking ? ' · ' + thinking : '');
}

export function DiscussionMessage({ message, room, ask, models }: { message: ThreadMessage; room: RoomState; ask: Ask; models?: MentionModels }) {
  const [requested, setRequested] = useState<RoomAgent | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState('');
  const submitting = useRef(false);
  const contextId = useId();
  const mine = message.authorId === room.self.id;
  const addressed = message.mentions?.includes(room.self.id);
  const recipients = room.members.filter(({ id }) => id !== room.self.id && message.mentions?.includes(id));
  const request = message.request;
  const canAsk = room.enabled && room.owner && message.authorId && !request;
  const targets = canAsk ? roomAgents.filter(agent => message.agents?.includes(agent)) : [];

  async function requestAnswer(agent: RoomAgent) {
    if (!targets.includes(agent) || submitting.current) return;
    submitting.current = true;
    setRequested(agent);
    setError('');
    try {
      await ask(message.id, agent);
      setAccepted(true);
    } catch (e) {
      submitting.current = false;
      setRequested(null);
      setError(reason(e, '답변 요청을 처리하지 못했습니다. 권한과 연결을 확인해 주세요.'));
    }
  }

  return <div className="collab-message">
    <header>
      <div className="collab-identity">
        <strong>{message.authorId === ownerId && message.author === '소유자' ? ui('소유자') : personName(message.author)}{mine && <span className="muted"> {ui('· 나')}</span>}</strong>
        <RoleBadge role={authorRole(message.authorId)} name={message.author} />
      </div>
      <time dateTime={message.created_at}>{dateTime(message.created_at)}</time>
    </header>
    <p>{message.body}</p>
    {(addressed || recipients.length > 0) && <div className="collab-recipients" aria-label={ui('멘션 수신자')}>
      {addressed && <span className="badge collab-addressed">{ui('나를 멘션함')}</span>}
      {recipients.map(({ id, name }) => <span className="collab-identity" key={id}>
        <span className="badge">@{name}</span><RoleBadge role={authorRole(id)} name={name} />
      </span>)}
    </div>}
    {request && <div className="collab-answer">
      <p role="status"><strong>{request.agent}</strong> · <span className="answer-model" title={request.served ?? request.model ?? undefined}>{answeredBy(request.agent, request) || ui('모델 기록 없음')}</span> · {ui(requestLabels[request.status])}{(request.status === 'offline' || request.status === 'failed') && room.owner &&
        <> · <button type="button" className="link-button" onClick={() => openHelp('links')}>{ui('연결 점검')}</button></>}</p>
      {request.status === 'done' && request.answer && <p>{request.answer}</p>}
    </div>}
    {targets.length > 0 && <div className="collab-request">
      <span className="muted" id={contextId}>{ui('보드 제목과 최근 발언을 모델에 전달합니다. 주석에는 주석 대상도 포함합니다.')}</span>
      {!requested && <div className="button-row">{targets.map(agent => <button type="button" key={agent}
        aria-describedby={contextId} onClick={() => void requestAnswer(agent)}>{ui('{0} 답변 요청', agent)}{models && answeredBy(agent, models[agent]) && <small> · {answeredBy(agent, models[agent])}</small>}</button>)}</div>}
      {requested && <p role="status">{requested} · {ui(accepted ? '요청 접수' : '요청 중')}</p>}
      {error && <p className="field-error" role="alert">{ui(error)}</p>}
    </div>}
  </div>;
}

function IssuedKey({ token, dismiss }: { token: string; dismiss: () => void }) {
  const [status, setStatus] = useState('');

  async function copy() {
    try {
      await navigator.clipboard.writeText(token);
      setStatus('키를 복사했습니다.');
    } catch {
      setStatus('키를 선택해 직접 복사해 주세요.');
    }
  }

  return <div className="collab-issued">
    <p role="status">{ui('이 키는 지금 한 번만 표시됩니다.')}</p>
    <code aria-label={ui('발급된 초대 키')}>{token}</code>
    <div className="button-row">
      <button type="button" onClick={() => void copy()}>{ui('키 복사')}</button>
      <button type="button" onClick={dismiss}>{ui('키 가리기')}</button>
    </div>
    {status && <p role="status">{ui(status)}</p>}
  </div>;
}

function RoomSettings({ api, flowId, room, refresh }: Pick<RoomPanelProps, 'api' | 'flowId' | 'room' | 'refresh'>) {
  const [confirming, setConfirming] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [token, setToken] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // With nobody invited yet, inviting is what comes next.
  const [managing, setManaging] = useState(() => room.enabled && room.members.every(({ id }) => id === room.self.id));
  const working = useRef(false);
  const composing = useRef(false);
  const nameId = useId();
  const nameHelp = useId();
  const validName = isRoomMemberName(name);

  async function run(action: () => Promise<void>, failure: string) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(reason(e, failure));
      return;
    } finally {
      working.current = false;
      setBusy(false);
    }
    refresh();
  }

  function issue(event: FormEvent) {
    event.preventDefault();
    if (!validName || composing.current || token) return;
    void run(async () => {
      const issued = await api.issueMember(flowId, name.normalize('NFC'));
      setToken(issued.token);
      setName('');
    }, '초대 키를 발급하지 못했습니다. 연결을 확인하거나 다른 이름을 입력해 주세요.');
  }

  if (!room.enabled) return <div className="collab-enable">
    <p>{ui('공유를 켜면 초대 키를 받은 사람만 참여할 수 있습니다.')}</p>
    <p>{ui('현재 보드와 이전 주석·채팅이 보입니다. 제목이나 본문에 남은 첫 질문도 공개됩니다. 공유 전에 확인하세요.')}</p>
    <p>{ui('초대한 사람은 키 발급 이후의 편집 기록을 볼 수 있습니다. 실행 설정과 승인 권한은 주인에게만 있습니다.')}</p>
    {room.paused && <p role="status">{ui('공유를 중지했습니다. 채팅은 보존됩니다. 다시 공유하면 새 편집자도 이전 대화를 볼 수 있습니다.')}</p>}
    <p>{ui('Codex와 Claude Code 대화의 기존 연결은 끊깁니다. 초대 키(AFLOW_EDITOR_TOKEN)로 다시 연결하면 주석과 편집만 할 수 있습니다. 보드 만들기와 실행은 하지 못합니다.')}</p>
    {confirming === 'enable' ?
      <div className="button-row">
        <button type="button" className="primary" disabled={busy} onClick={() => void run(async () => {
          await api.enableRoom(flowId);
          setConfirming(null);
        }, '공유를 켜지 못했습니다. 연결을 확인해 주세요.')}>{ui(busy ? '공유를 켜는 중' : '공유 켜기 확인')}</button>
        <button type="button" disabled={busy} onClick={() => setConfirming(null)}>{ui('돌아가기')}</button>
      </div> : <button type="button" className="primary" onClick={() => setConfirming('enable')}>{ui('공유 켜기')}</button>}
    {api.endSharing && <section className="collab-return">
      <p>{ui('더 공유하지 않는다면 개인 모드로 돌아갈 수 있습니다. 로그인한 계정으로 보드를 열 수 있습니다. 나눠 준 키는 모두 사라집니다. 초대 키로 등록한 Codex나 Claude Code는 연결 점검에서 다시 등록해야 합니다. 공유하며 나눈 채팅은 보관되고, 다시 공유하면 보입니다.')}</p>
      {confirming === 'end' ? <div className="button-row">
        <button type="button" className="primary" disabled={busy} onClick={() => void run(async () => {
          await api.endSharing!();
          setConfirming(null);
        }, '개인 모드로 돌아가지 못했습니다. 연결을 확인해 주세요.')}>{ui(busy ? '돌아가는 중' : '돌아가기 확인')}</button>
        <button type="button" disabled={busy} onClick={() => setConfirming(null)}>{ui('취소')}</button>
      </div> : <button type="button" disabled={busy || !!confirming} onClick={() => { setError(''); setConfirming('end'); }}>{ui('개인 모드로 돌아가기')}</button>}
    </section>}
    {error && <p className="field-error" role="alert">{ui(error)}</p>}
  </div>;

  const revoke = (memberId: string) => void run(async () => {
    await api.revokeMember(flowId, memberId);
    setConfirming(null);
  }, '편집 권한을 취소하지 못했습니다. 연결을 확인해 주세요.');

  return <div className="collab-management">
    <details open={managing} onToggle={event => setManaging(event.currentTarget.open)}>
      <summary>{ui('편집 권한 관리')}</summary>
      <div className="collab-settings">
        <p>{ui('사람마다 이름을 정해 키를 발급하고 직접 전달하세요. Codex나 Claude Code 대화도 초대 키(AFLOW_EDITOR_TOKEN)가 필요하고, 편집과 주석만 할 수 있습니다. 보드 만들기와 실행은 주인이 이 화면에서 합니다. 등록 명령은 ? 도움말의 연결 점검에 있습니다.')}</p>
        <form className="collab-fields" onSubmit={issue} autoComplete="off">
          <label className="field" htmlFor={nameId}><span>{ui('편집자 이름')}</span>
            <input id={nameId} value={name} disabled={busy || !!token} aria-describedby={nameHelp}
              aria-invalid={name.length > 0 && !validName} onChange={event => setName(event.target.value)}
              onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
              onKeyDown={event => {
                if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || composing.current)) {
                  event.preventDefault();
                }
              }} />
          </label>
          <small className="muted" id={nameHelp}>{ui('문자·숫자·밑줄·붙임표 1~24자 · 이전 이름은 재사용할 수 없습니다.')}</small>
          <button type="submit" disabled={!validName || busy || !!token}>{ui('초대 키 발급')}</button>
        </form>
        <ul className="collab-members" aria-label={ui('편집자 목록')}>
          {room.members.filter(({ id }) => id !== room.self.id).map(member => <li key={member.id}>
            <span>{member.name}</span>
            {confirming === member.id ? <div className="button-row">
              <button type="button" className="danger-text" disabled={busy} onClick={() => revoke(member.id)}>{ui('권한 취소 확인')}</button>
              <button type="button" disabled={busy} onClick={() => setConfirming(null)}>{ui('돌아가기')}</button>
            </div> : <button type="button" disabled={busy || confirming !== null} aria-label={ui('{0}의 편집 권한 취소', member.name)}
              onClick={() => { setError(''); setConfirming(member.id); }}>{ui('권한 취소')}</button>}
          </li>)}
        </ul>
        {confirming==='stop' ? <>
          <p>{ui('이 보드의 모든 초대 키를 취소하고 연결을 종료합니다. 채팅은 보존됩니다. 다시 공유해도 이전 키는 사용할 수 없습니다.')}</p>
          <p>{ui('공유 상태를 끝내려면 ‘개인 모드로 돌아가기’를 누르세요.')}</p>
          <div className="button-row">
            <button type="button" className="danger" disabled={busy} onClick={()=>void run(async()=>{
              await api.stopRoom(flowId);
              setToken('');
              setConfirming(null);
            },'공유를 중지하지 못했습니다. 연결을 확인하세요.')}>{ui('공유 중지 확인')}</button>
            <button type="button" disabled={busy} onClick={()=>setConfirming(null)}>{ui('돌아가기')}</button>
          </div>
        </> : <button type="button" className="danger-text" disabled={busy||!!confirming} onClick={()=>setConfirming('stop')}>{ui('공유 중지')}</button>}
      </div>
    </details>
    {token && <IssuedKey token={token} dismiss={() => setToken('')} />}
    {error && <p className="field-error" role="alert">{ui(error)}</p>}
  </div>;
}

function RoomConversation({ api, flowId, room, messages, refresh, older, more, ask, onSent, models }: RoomPanelProps) {
  const [draft,setDraft,completeDraft,chatDraft]=useDraft('chat:'+room.self.id);
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(false);
  const [sendError, setSendError] = useState('');
  const [loadError, setLoadError] = useState(false);
  const sendingRef = useRef(false);
  const loadingRef = useRef(false);
  const composing = useRef(false);
  const feed = useRef<HTMLDivElement>(null);
  const nearEnd = useRef(true);
  const chatHelp = useId();
  const tail = messages.at(-1)?.seq;
  const body = draft.trim();
  const tooLong = body.length > maxMessageLength;

  useLayoutEffect(() => {
    if (nearEnd.current && feed.current) feed.current.scrollTop = feed.current.scrollHeight;
  }, [tail]);

  async function send() {
    if (!body || tooLong || sendingRef.current || composing.current) return;
    sendingRef.current = true;
    setSending(true);
    setSendError('');
    nearEnd.current = true;
    try {
      const sent=await api.sendChat(flowId, body);
      onSent?.(sent.message);
    } catch (e) {
      setSendError(reason(e, '메시지를 보내지 못했습니다. 연결과 편집 권한을 확인해 주세요.'));
      return;
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
    if (!composing.current) completeDraft();
    if(!onSent)refresh();
  }

  async function loadOlder() {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    setLoadError(false);
    try {
      await older();
    } catch {
      setLoadError(true);
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }

  return <>
    {more && <div className="collab-history">
      <button type="button" disabled={loading} onClick={() => void loadOlder()}>{ui(loading ? '불러오는 중' : '이전 메시지 더 보기')}</button>
      {loadError && <p className="field-error" role="alert">{ui('이전 메시지를 불러오지 못했습니다.')}</p>}
    </div>}
    <div className="collab-feed" role="region" aria-label={ui('채팅 기록')} tabIndex={0} ref={feed} onScroll={event => {
      const el = event.currentTarget;
      nearEnd.current = el.scrollHeight - el.clientHeight - el.scrollTop < 32;
    }}>
      {messages.length > 0 ? <ol className="collab-messages">
        {messages.map(message => <li key={message.id}><DiscussionMessage message={message} room={room} ask={ask} models={models} /></li>)}
      </ol> : <p className="empty-compact">{ui('첫 메시지를 남겨 보세요.')}</p>}
    </div>
    <form className="collab-compose" onSubmit={event => { event.preventDefault(); void send(); }}>
      <MentionField room={room} boundaries={chatDraft.boundaries} value={draft} onChange={setDraft} label={ui('보드 채팅 메시지')}
        placeholder={ui('메시지를 입력하세요')} rows={2} submitOnEnter onSubmit={() => void send()}
        aria-describedby={chatHelp} aria-invalid={tooLong}
        onCompositionChange={active => { composing.current = active; }} />
      <div className="collab-compose-actions">
        <button className="primary" type="submit" disabled={sending || !body || tooLong}>
          {ui(sending ? '보내는 중' : '메시지 보내기')}
        </button>
      </div>
      <p className="muted collab-help" id={chatHelp}>{ui('Enter로 전송 · Shift+Enter로 줄바꿈')}</p>
      {tooLong && <p className="field-error" role="alert">{ui('메시지는 4,000자까지 보낼 수 있습니다.')}</p>}
      {sendError && <p className="field-error" role="alert">{ui(sendError)}</p>}
    </form>
  </>;
}

function ShareStart({ api, flowId, settled, refresh }: Pick<RoomPanelProps, 'api' | 'flowId' | 'settled' | 'refresh'>) {
  const [agreed,setAgreed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
  async function start(event: FormEvent) {
    event.preventDefault();
    if(busy||!agreed)return;
    if(settled&&!settled()){setError('저장하지 않은 편집이 있습니다. 저장한 뒤 다시 눌러 주세요.');return;}
    setBusy(true);
    setError('');
    try{
      await api.startSharing!(flowId);
      refresh();
    }catch(e){setError(reason(e,'공유를 켜지 못했습니다. 연결을 확인해 주세요.'));}
    finally{setBusy(false);}
  }
  return <details className="collab-share"><summary>{ui('다른 사람과 함께 쓰기')}</summary>
    <form className="collab-settings" onSubmit={start}>
      <p>{ui('공유를 켜면 초대 키를 받은 사람만 참여할 수 있습니다.')}</p>
      <p>{ui('초대한 사람은 보드 내용과 주석을 볼 수 있습니다.')}</p>
      <label className="check-row"><input type="checkbox" checked={agreed} disabled={busy} onChange={event=>setAgreed(event.target.checked)}/>{ui('공유할 내용을 확인했습니다')}</label>
      <button type="submit" className="primary" disabled={busy||!agreed}>{ui(busy?'공유를 켜는 중':'공유 켜기')}</button>
      {error&&<p className="field-error" role="alert">{ui(error)}</p>}
    </form>
  </details>;
}

export function RoomPanel(props: RoomPanelProps) {
  const { flowId, room } = props;
  const key = JSON.stringify([flowId, room.self.id]);
  const legacy = room.locked === true && !room.local;
  return <section className="collab-panel" aria-label={ui('보드 채팅')}>
    <header className="inspector-heading">
      <h2>{ui('보드 채팅')}</h2>
      {room.enabled && <div className="collab-identity">
        <span className="badge">{room.owner && room.self.name === '소유자' ? ui('소유자') : room.self.name} · {ui('나')}</span>
        <RoleBadge role={room.owner ? 'owner' : 'editor'} name={room.self.name} />
      </div>}
    </header>
    {props.insteadOfSharing ?? <>
    {room.local && room.owner && props.api.startSharing && <ShareStart api={props.api} flowId={flowId} settled={props.settled} refresh={props.refresh}/>}
    {legacy && room.owner && <RoomSettings key={key+String(room.enabled)} {...props} />}
    </>}
    {room.enabled ? <RoomConversation key={key} {...props} /> :
      legacy && !room.owner && <p className="empty-compact">{ui('소유자가 보드 공유를 켜면 채팅을 이용할 수 있습니다.')}</p>}
  </section>;
}
