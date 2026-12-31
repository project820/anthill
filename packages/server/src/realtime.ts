import { withSource, talkId, programOf } from './talk.ts';
import type { RoomAccess, Principal } from './room-access.ts';
import { createHash, randomUUID } from 'node:crypto';
import type { IncomingMessage, Server } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { withLocale } from './language.ts';
import { isAppLocale, tr, type AppLocale, type FlowDoc, type Follower, type PresenceParticipant, type ServerMsg } from '@aflow/core';
import type { Assistant } from './assistant.ts';
import { opsFrom, type Editing } from './editing.ts';
import { ApiError, BoardDataError, errorMessage, integer, object, text } from './errors.ts';
import type { Store } from './store.ts';

// 접속자 색. 보라·파스텔 계열을 빼고 어두운 캔버스와 밝은 캔버스 모두에서 읽히는 색만 쓴다.
const PRESENCE_COLORS = ['#d9480f', '#0b7285', '#2b8a3e', '#e67700', '#1864ab', '#c92a2a', '#5c940d', '#495057'];

type Presence = Extract<ServerMsg, { type: 'presence' }>;
type Edit = Extract<ServerMsg, { type: 'ops'; rev: number }>;
/** One stay of a conversation at a board: how that was when it came, and when it went on to the next. A board that is gone or damaged has neither. */
interface Visit { n: number; flow: string; start?: FlowDoc; end?: FlowDoc }
interface Connection { desktop:boolean; user:Principal; secured:boolean; flowId: string; actor: string; presence?: Presence; observer?: boolean; follow?: string }

function send(socket: WebSocket, message: ServerMsg) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

// Static rejections from editing, board links, and access checks. Validation
// errors can already be localized and contain user-defined values or paths.
const editErrorSources = new Set([
  'ops는 배열이어야 합니다.',
  '지원하지 않는 편집 연산입니다.',
  '플로우를 찾을 수 없습니다.',
  '보드 데이터가 손상되어 열 수 없습니다.',
  '보드가 변경됐습니다. 최신 내용을 확인한 뒤 다시 시도하세요.',
  '보드 판본이 맞지 않습니다. 최신 내용을 확인하세요.',
  '원문과 대화가 있는 보드는 예전 형식으로 되돌릴 수 없습니다.',
  '다른 창에서 같은 필드를 바꿨습니다. 저장된 값과 초안을 비교하세요.',
  '보드 링크는 소유자만 추가하거나 바꿀 수 있습니다.',
  '원문 연결을 유지하려면 직접 추가한 항목을 선택하세요.',
  '실행 설정과 실행 경로는 소유자만 변경할 수 있습니다.',
  '보드 링크는 개념 보드에만 넣을 수 있습니다.',
  '같은 보드를 링크할 수 없습니다.',
  '링크할 보드를 찾을 수 없습니다.',
  '서로 되돌아오는 보드 링크는 만들 수 없습니다.',
  '링크한 보드 안의 항목은 원본 보드에서 고쳐 주세요.',
  '서브마린을 쓰고 있는 보드입니다. 다른 프로그램은 읽기만 할 수 있습니다. 서브마린을 끄면 다시 편집할 수 있습니다.',
]);

function rejectEdit(socket: WebSocket, clientSeq: number, error: string) {
  send(socket, { type: 'ops_rejected', client_seq: clientSeq, error });
}

function presenceOf(message: Record<string, unknown>, actor: string): Presence {
  let cursor: Presence['cursor'] = null;
  if (message.cursor !== null) {
    const point = object(message.cursor, 'cursor');
    if (typeof point.x !== 'number' || typeof point.y !== 'number' || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
      throw new Error('커서 위치가 올바르지 않습니다.');
    }
    cursor = { x: point.x, y: point.y };
  }
  if (!Array.isArray(message.selection) || !message.selection.every((id) => typeof id === 'string')) {
    throw new Error('선택 목록이 올바르지 않습니다.');
  }
  const hash = createHash('sha256').update(actor).digest();
  return { type: 'presence', actor, color: PRESENCE_COLORS[hash.readUInt16BE() % PRESENCE_COLORS.length], cursor, selection: message.selection };
}

function sharedPresence(presence: Presence, connection: Connection, shared: boolean): Presence {
  const role = connection.user.role;
  return shared && connection.secured && role !== 'local' ? { ...presence, roomRole: role } : presence;
}

export class Realtime {
  private readonly ws = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 * 1024 });
  private readonly connections = new Map<WebSocket, Connection>();

  /** Kept while a line is down, so that it comes back to the last ten stays it has not said it saw. Only the last one still goes on. */
  private readonly following = new Map<string, {flow:string; socket?:WebSocket; told_at?:string; visits:Visit[]}>();
  /** Numbers the stays. It begins with the time, so that one from before the server was started anew is not taken for another. */
  private visit: number;
  private readonly first: number;
  private store?: Store;
  /** Conversations that were told to stop. One whose line was down hears it when it is back. */
  private readonly stopped = new Set<string>();
  constructor(private now = Date.now) { this.first = this.visit = now(); }

  private followers(flow:string, only?:WebSocket) {
    const followers: Follower[] = [];
    for (const [talk, state] of this.following) if (state.flow === flow && state.socket?.readyState === WebSocket.OPEN)
      followers.push({ talk, program:programOf(talk), told_at:state.told_at });
    // Before screen logins, clients expected the next frame after a snapshot to be an edit.
    if (only && !followers.length) {
      const user = this.connections.get(only)?.user;
      if (user?.role === 'editor' || !user?.session) return;
    }
    for (const [ws,c] of this.connections) if ((!only || ws === only) && c.flowId === flow && !c.observer && c.user.role !== 'editor')
      send(ws,{type:'followers', followers});
  }

  follow(talk:string, doc:FlowDoc, moveOnly = false) {
    const prior = this.following.get(talk), flow = doc.flow.id;
    if (!prior && moveOnly) return;
    this.stopped.delete(talk);
    if (prior?.flow === flow) return;
    const socket = prior?.socket, connection = socket && this.connections.get(socket), next: Visit = {n:++this.visit, flow, start:doc};
    const past = prior?.visits.map((stay,i,all) => i === all.length-1 ? {...stay, end:this.look(stay.flow)} : stay) ?? [];
    this.following.set(talk,{flow,socket,visits:[...past,next].slice(-10)});
    if (!socket || !connection || !prior) return;
    connection.flowId = flow;
    send(socket, {type:'follow_moved', flow_id:flow});
    send(socket, {type:'snapshot', doc, threads:[], visit:next.n});
    this.followers(prior.flow);
    this.followers(flow);
  }

  /** A board that is gone or damaged has nothing to tell. */
  private look(id:string) {
    try { return this.store?.doc(id); } catch { return undefined; }
  }

  endFollow(talk:string, flow?:string) {
    const state = this.following.get(talk);
    if (flow !== undefined && state?.flow !== flow) return;
    this.stopped.add(talk);
    this.following.delete(talk);
    if (state?.socket) {
      send(state.socket,{type:'follow_ended'});
      state.socket.close(1000);
      this.followers(state.flow);
    }
  }

  projectsChanged() { this.toOwn({type:'projects_changed'}); }
  automationsChanged() { this.toOwn({type:'automations_changed'}); }
  machinesChanged() { this.toOwn({type:'machines_changed'}); }
  private toOwn(message: ServerMsg) {
    for (const [peer, connection] of this.connections)
      if (connection.user.role!=='editor' && !connection.observer) send(peer,message);
  }

  broadcast(flowId: string, message: ServerMsg, except?: WebSocket) {
    for (const [socket, connection] of this.connections) {
      if(connection.user.role==='editor' && ['run','doing','assistant','brain'].includes(message.type))continue;
      if (connection.follow && message.type !== 'ops') continue;
      if(connection.observer && ['chat','room_changed'].includes(message.type))continue;
      if(message.type==='chat' && !connection.secured && !connection.desktop)continue;
      if (socket === except || connection.flowId !== flowId) continue;
      // Legacy peers have no use for attribution. An invite must never disclose a conversation ID.
      if (message.type === 'ops' && (connection.user.role === 'editor' || !connection.observer && !connection.user.session && message.from === 'screen')) {
        const { talk, from, ...edit } = message;
        send(socket, edit);
      } else send(socket, message);
    }
  }

  /** Whether a screen of the person at this Mac, and not just a program, has the board open. */
  watched(flowId: string) {
    return [...this.connections].some(([socket, c]) => c.flowId === flowId && !c.observer && (c.desktop || c.user.role==='owner') && socket.readyState === WebSocket.OPEN);
  }

  participants(store: Store, flowId?: string): PresenceParticipant[] {
    const docs = new Map<string, ReturnType<Store['doc']>>();
    const participants: PresenceParticipant[] = [];
    for (const [socket, connection] of this.connections) {
      if (connection.observer || socket.readyState !== WebSocket.OPEN || (flowId !== undefined && connection.flowId !== flowId)) continue;
      const id = connection.flowId;
      if (!docs.has(id)) docs.set(id, store.doc(id));
      const doc = docs.get(id);
      if (!doc) continue;
      const selection: PresenceParticipant['selection'] = [];
      for (const selected of connection.presence?.selection ?? []) {
        const node = doc.nodes.find((node) => node.id === selected);
        const edge = doc.edges.find((edge) => edge.id === selected);
        if (node) selection.push({ kind: 'node', id: node.id, title: node.title || node.id });
        if (edge) selection.push({ kind: 'edge', id: edge.id, title: edge.label || edge.id });
      }
      participants.push({
        actor: connection.actor, flow_id: id, flow_title: doc.flow.title, selection,
        has_cursor: connection.presence?.cursor != null,
      });
    }
    return participants;
  }

  /** Shows a conversation the rest of the stay it was in and every stay since, each as it would have heard it. */
  private resume(talk:string, socket:WebSocket, hello:Record<string,unknown>, doc:FlowDoc, store:Store, canRead:(id:string)=>boolean) {
    const prior = this.following.get(talk), visits: Visit[] = prior?.visits ?? [{n:++this.visit, flow:doc.flow.id, start:doc}], asked = hello.flow_id as string, {rev, visit} = hello;
    const show = (doc:FlowDoc, visit:number, since?:number) => {
      if (since !== undefined) {
        let edits: Edit[] = [];
        try {
          const sources = store.sources(doc.flow.id,since);
          edits = store.oplog(doc.flow.id,since,false,doc.flow.rev).map(({rev,actor,ops}) => ({type:'ops', rev, actor, ops, ...sources.get(rev)}));
        } catch { /* The board itself follows, and what differs is told. */ }
        for (let i=0; i<edits.length; i+=500) send(socket,{type:'missed', edits:edits.slice(i,i+500)});
      }
      send(socket,{type:'snapshot', doc, threads:[], visit});
    };
    const readable = (id:string) => id === doc.flow.id || canRead(id) && !!this.look(id);
    const last = visits.length-1, left = (i:number) => i === last ? doc : visits[i].end;
    let at = last;
    prior?.socket?.close(1008,'Replaced');
    if (typeof rev !== 'number' || typeof visit !== 'number') {
      // It has just begun. What came before is not news to it.
      if (asked !== doc.flow.id) send(socket,{type:'follow_moved', flow_id:doc.flow.id});
      show(doc,visits[at].n);
    } else {
      at = visits.findIndex(({n,flow}) => n === visit && flow === asked);
      // The numbers are new when the server was started anew meanwhile. A number of this one that is not kept is of long ago.
      const old = at === -1 && visit > this.first;
      if (at === -1 && !old && visits[0].flow === asked) at = 0;
      const here = old ? undefined : at === -1 ? this.look(asked) : left(at);
      if (here && readable(asked)) show(here, visits[at]?.n ?? visit, rev);
      for (let i=at+1; i<visits.length; i++) {
        const {n,flow,start} = visits[i], end = left(i);
        if (!start || !end || !readable(flow)) continue;
        send(socket,{type:'follow_moved', flow_id:flow});
        show(start,n);
        show(end,n,start.flow.rev);
      }
    }
    this.following.set(talk,{flow:doc.flow.id, socket, told_at:prior?.told_at, visits:visits.slice(Math.max(at,0))});
    this.followers(doc.flow.id);
  }

  attach(server: Server, editing: Editing, store: Store, assistant: Assistant, allowed: (request: IncomingMessage) => boolean, access:RoomAccess, canRead:(id:string)=>boolean=()=>true, isDesktop:(request:IncomingMessage)=>boolean=()=>false, isScreen:(request:IncomingMessage)=>boolean=()=>false, refuseOutside:(id:string)=>void=()=>{}) {
    this.store = store;
    server.on('upgrade', (request, socket, head) => {
      // Another Mac that runs boards has a line of its own.
      if (request.url?.split('?')[0] === '/machine') return;
      if (request.url?.split('?')[0] !== '/ws' || !allowed(request)) {
        socket.destroy();
        return;
      }
      this.ws.handleUpgrade(request, socket, head, (ws) => this.ws.emit('connection', ws,request));
    });
    this.ws.on('connection', (socket,request) => {
      const desktop=isDesktop(request), screen=isScreen(request);
      socket.on('error', () => socket.terminate());
      socket.on('message', (data, binary) => {
        let clientSeq: number | undefined;
        let locale: AppLocale = 'ko';
        try {
          if (binary) throw new Error('JSON 텍스트가 필요합니다.');
          const message = object(JSON.parse(data.toString()), '메시지');
          const connection = this.connections.get(socket);
          if(socket.readyState!==WebSocket.OPEN)return;
          if (!connection) {
            if (message.type !== 'hello') throw new Error('첫 메시지는 hello여야 합니다.');
            const asked = text(message.flow_id, 'flow_id');
            let user:Principal;
            try { user=access.authenticate(message.token,message.editorOnly===true,screen); }
            catch {
              // A window of 1.6 has no login to lose. It keeps its board and what was typed until it opens again.
              const old=screen && message.editorOnly!==true && !/^(s_|edit_)/.test(typeof message.token==='string'?message.token:'');
              socket.close(old?1012:1008,old?'Reconnect':'Access revoked');return;
            }
            if(user.role==='editor' && user.flow!==asked){socket.close(1008,'Access revoked');return;}
            const actor = access.locked ? access.actor(user,'')+'#'+randomUUID().replaceAll('-','').slice(0,12) : text(message.actor, 'actor');
            const observer = message.observer === true;
            const follow = message.follow === true ? talkId(message.talk) : undefined;
            if (message.follow === true && (!observer || !follow || user.role === 'editor')) {
              socket.close(1008,'Access revoked'); return;
            }
            // The board it was on can be gone by now, while the one it was moved to is there.
            const flowId = follow && this.following.get(follow)?.flow || asked;
            if(!canRead(flowId)){socket.close(1008,'Access revoked');return;}
            if (follow && this.stopped.has(follow)) {
              send(socket,{type:'follow_ended'});
              socket.close(1000);
              return;
            }
            const doc = editing.doc(flowId);
            this.connections.set(socket, { flowId, actor, observer, user, desktop, secured:access.locked, follow });
            if (follow) return this.resume(follow, socket, message, doc, store, canRead);
            const selections = observer ? [...this.connections.values()].flatMap(c =>
              c.flowId === flowId && c.presence?.selection.length ? [{actor:c.actor,selection:c.presence.selection}] : []) : undefined;
            send(socket, { type: 'snapshot', session:actor, doc, threads: store.threads(flowId), assistant: user.role==='editor'?undefined:assistant.messages(flowId), selections });
            if (observer) return;
            if (user.role !== 'editor') {
              store.talks.opened(flowId);
              this.followers(flowId,socket);
            }
            const shared = access.locked && store.rooms.enabled(flowId);
            for (const [peer, subscribed] of this.connections) {
              if (peer !== socket && subscribed.flowId === flowId && subscribed.presence) {
                send(socket, sharedPresence(subscribed.presence, subscribed, shared));
              }
            }
          } else if (connection.follow) {
            const state = this.following.get(connection.follow), {visit} = message;
            if (state?.socket !== socket) { socket.close(1008,'Invalid message'); return; }
            if (message.type === 'seen' && typeof visit === 'number') {
              state.visits = state.visits.filter(({n},i,all) => n >= visit || i === all.length-1);
              return;
            }
            if (message.type !== 'told') { socket.close(1008,'Invalid message'); return; }
            // It can speak of a board it has left since.
            if (message.flow_id !== undefined && message.flow_id !== state.flow) return;
            state.told_at = new Date(this.now()).toISOString();
            this.followers(state.flow);
          } else if (message.type === 'ops') {
            if (connection.observer) throw new Error('참여 중인 에이전트는 문서 버전을 확인한 뒤 편집해야 합니다.');
            const seq = integer(message.client_seq, 'client_seq');
            clientSeq = seq;
            if (isAppLocale(message.locale)) locale = message.locale;
            withSource(connection.user, true, request.headers['x-anthill-talk'], () => withLocale(locale, () => {
              if (!connection.desktop && connection.user.role!=='owner') refuseOutside(connection.flowId);
              if (connection.user.role!=='editor' && message.require_rev !== undefined && integer(message.require_rev, 'require_rev') !== store.flowHeader(connection.flowId).rev)
                return rejectEdit(socket, seq, tr(locale, '다른 창에서 보드가 바뀌었습니다. 최신 내용을 확인한 뒤 다시 적용하세요.'));
              if(Array.isArray(message.expectedTitles) && message.expectedTitles.length){
                const doc=editing.doc(connection.flowId);
                for(const [id,title] of message.expectedTitles)if(doc.nodes.find(n=>n.id===id)?.title!==title)
                  return rejectEdit(socket, seq, tr(locale, '다른 창에서 제목이 바뀌었습니다. 초안과 비교하세요.'));
              }
              const ops=opsFrom(message.ops);
              const editor=connection.user.role==='editor';
              const rev = editor ? integer(message.require_rev, 'require_rev') :
                message.base_rev === undefined ? undefined : integer(message.base_rev, 'base_rev');
              editing.edit(connection.flowId, ops, connection.actor, rev, seq,editor);
            }));
          } else if (message.type === 'presence') {
            const previous = connection.presence?.selection;
            connection.presence = presenceOf(message, connection.actor);
            if(connection.observer)connection.presence.observer=true;
            const shared = connection.secured && store.rooms.enabled(connection.flowId);
            const presence = sharedPresence(connection.presence, connection, shared);
            if (!connection.observer && JSON.stringify(previous ?? []) === JSON.stringify(connection.presence.selection)) {
              for (const [peer, c] of this.connections) {
                if (peer !== socket && !c.observer && c.flowId === connection.flowId) send(peer, presence);
              }
              return;
            }
            this.broadcast(connection.flowId, presence, socket);
          } else throw new Error('지원하지 않는 메시지입니다.');
        } catch (error) {
          if (clientSeq !== undefined) {
            const detail = errorMessage(error);
            const localize = error instanceof ApiError && !('cause' in error) && editErrorSources.has(detail);
            rejectEdit(socket, clientSeq, localize ? tr(locale, detail) : detail);
          } else socket.close(1008, error instanceof BoardDataError ? 'Board data damaged' : 'Invalid message');
        }
      });
      socket.on('close', () => {
        const connection = this.connections.get(socket);
        this.connections.delete(socket);
        if (connection?.follow) {
          const state = this.following.get(connection.follow);
          if (state?.socket === socket) {
            state.socket = undefined;
            this.followers(state.flow);
          }
          return;
        }
        if (connection) this.broadcast(connection.flowId, { type: 'left', actor: connection.actor });
      });
    });
  }

  secure() {
    for(const [ws,c] of this.connections) {
      if(c.user.role==='local')ws.close(1008,'Access revoked');
      else if(!c.secured)ws.close(1012,'Reconnect');
    }
  }

  /** Every window comes back under the rule that holds now. */
  reopen() { for(const ws of this.connections.keys())ws.close(1012,'Reconnect'); }

  /** The windows of one login. */
  signOut(session:string) {
    for(const [ws,c] of this.connections)if(c.user.role!=='editor' && c.user.session===session)ws.close(1008,'Access revoked');
  }

  stopSharing(flow:string) {
    for(const [ws,c] of this.connections) {
      if(c.flowId===flow && c.user.role==='editor')ws.close(1008,'Access revoked');
    }
    // Clear shared-role labels in other windows, including for participants who are idle.
    for(const [ws,c] of this.connections) {
      if(c.flowId===flow && c.user.role==='owner' && c.presence) this.broadcast(flow,c.presence,ws);
    }
  }

  revoke(id:string) {
    for(const [ws,c] of this.connections) {
      if(c.user.role==='editor' && c.user.member.id===id)ws.close(1008,'Access revoked');
    }
  }

  dropFlow(id: string) {
    for (const talk of this.following.keys()) this.endFollow(talk,id);
    for (const {visits} of this.following.values()) for (const stay of visits) if (stay.flow === id) stay.start = stay.end = undefined;
    for (const [socket, connection] of this.connections) {
      if (connection.flowId === id) socket.close(1008, 'Flow removed');
    }
  }

  close() {
    for (const socket of this.ws.clients) socket.terminate();
    this.ws.close();
  }
}
