import { currentTalk, talkName, withTalk } from './talk.ts';
import { createHash, randomUUID } from 'node:crypto';
import { applyOps, type FlowDoc, type ServerMsg, type Thread, type AssistantMessage } from '@aflow/core';
import { BASE, editorKey, localeHeaders, mcpText } from './client.ts';

// Node accepts handshake headers. The shared tsconfig also loads the DOM overload.
type NodeWebSocketConstructor = typeof import('undici-types').WebSocket;

type Row = { id: string };
const excerpt = (s: string) => s.length > 320 ? s.slice(0, 319) + '…' : s;
// Fingerprint omitted execution fields without sending command text or full schemas to the model.
function fingerprint(value: unknown) {
  const json = JSON.stringify(value);
  if (!json || json === '{}') return undefined;
  return createHash('sha256').update(json).digest('base64url').slice(0,16);
}
function summary(doc: FlowDoc) {
  const { title, mode = 'agentic', edge_types, brainstorm } = doc.flow;
  return {
    flow: { title, mode, brainstorm, types: edge_types?.map(({id,name,exec,description})=>({id,name,exec,description})) },
    nodes: doc.nodes.map(({id,kind,title,body,agent,model,skills,group,parent,order,gate,join,rule,inputs,outputs,effects,
      style,color,x,y,w,h,collapsed,pinned,fixed,room,link,...policy}) =>
      ({id,kind,title,body:body ? excerpt(body) : undefined,agent,model,skills,group:group || undefined,parent:parent || undefined,
        order:order || undefined,gate,join,rule,inputs,outputs,effects,link,
        detail:fingerprint({...policy,body:body.length>320?body:undefined})})),
    edges: doc.edges.map(({id,source,target,label,when,source_port,target_port,description,type,relation,source_inner,target_inner}) =>
      ({id,from:source,to:target,label:label || undefined,when,source_port,target_port,description:description && excerpt(description),type,relation,source_inner,target_inner,
        detail:description && description.length>320 ? fingerprint(description) : undefined})),
  };
}

function diff<T extends Row>(prev: T[], next: T[]) {
  const old = new Map(prev.map(item => [item.id, JSON.stringify(item)]));
  const changed = next.filter(item => {
    const before = old.get(item.id);
    old.delete(item.id);
    return before !== JSON.stringify(item);
  });
  return { changed, removed: [...old.keys()] };
}

type Options = { flow_id: string; point?: string[]; reset?: boolean; wait_s?: number };
type BoardState = ReturnType<Board['state']>;
const boards = new Map<string, Board>();
const own = () => [...boards.values()].filter(board => board.talk === talkName());
const key = (id:string) => talkName() + '/' + id;
export function boundFlow() {
  const open = own();
  if (open.length > 1) throw new Error(mcpText('여러 보드에 연결되어 있습니다. flow_id를 지정하세요.'));
  return open[0]?.id;
}
const subscriptions = new Map<string,{talk:ReturnType<typeof currentTalk>; id:string; name:string; notify:()=>void; retry?:ReturnType<typeof setTimeout>}>();
export function retire(id:string) {
  const board = boards.get(key(id));
  if (board && !board.notify && !board.reading) board.close();
}
export function leave(id: string) { drop(key(id)); }
function drop(id:string) {
  clearTimeout(subscriptions.get(id)?.retry);
  subscriptions.delete(id);
  boards.get(id)?.close();
}
export function closeBoards() {
  for (const id of new Set([...subscriptions.keys(), ...boards.keys()])) drop(id);
}
export async function subscribe(id:string, name:string, notify:()=>void) {
  const board = await connectBoard(id,name);
  clearTimeout(subscriptions.get(key(id))?.retry);
  subscriptions.set(key(id),{talk:currentTalk(),id,name,notify});
  board.notify=notify;
  board.touch();
}

function reconnect(id:string, delay=500) {
  const sub=subscriptions.get(id);
  if (!sub || sub.retry) return;
  sub.retry=setTimeout(async ()=>{
    try {
      const board=await withTalk(sub.talk, () => connectBoard(sub.id,sub.name));
      if (subscriptions.get(id)!==sub) return;
      sub.retry=undefined;
      board.notify=sub.notify;
      board.touch();
      sub.notify();
    } catch {
      sub.retry=undefined;
      if (subscriptions.get(id)===sub) reconnect(id,Math.min(30000,delay*2));
    }
  },delay);
}

class Board {
  socket: InstanceType<NodeWebSocketConstructor>;
  ready: Promise<void>;
  doc!: FlowDoc;
  previous?: BoardState;
  reading = false;
  private idle?: ReturnType<typeof setTimeout>;
  private wake?: () => void;
  private selections = new Map<string,string[]>();
  private threads = new Map<string, ReturnType<typeof threadSummary>>();
  private chat: AssistantMessage[] = [];
  private run?: { id: string; status: string; rev: number; active: string[] };
  private changed = true;
  private notifyTimer?: ReturnType<typeof setTimeout>;
  notify?: () => void;

  readonly talk = talkName();
  readonly key: string;
  constructor(readonly id: string, name: string) {
    this.key = key(id);
    const actor = name + '#' + randomUUID().slice(0,8);
    this.socket = new (WebSocket as NodeWebSocketConstructor)(BASE.replace(/^http/, 'ws') + '/ws', { headers: localeHeaders });
    this.ready = new Promise<void>((resolve,reject) => {
      const timer = setTimeout(() => this.close(), 8000);
      this.socket.onopen = () => this.send({ type:'hello', flow_id:id, actor, observer:true, token:editorKey, editorOnly:!!editorKey });
      this.socket.onclose = (event) => {
        if(event.code===1008)subscriptions.delete(this.key);
        clearTimeout(timer);
        this.close();
        reject(new Error(mcpText('캔버스 연결 실패. 서버와 플로우 ID를 확인하세요.')));
      };
      this.socket.onerror = () => this.close();
      this.socket.onmessage = e => {
        try {
          const msg: ServerMsg = JSON.parse(String(e.data));
          if (msg.type === 'snapshot') {
            this.doc = msg.doc;
            this.chat = msg.assistant?.slice(-4) ?? [];
            for (const item of msg.threads) this.threads.set(item.id,threadSummary(item));
            for (const p of msg.selections ?? []) if (p.selection.length) this.selections.set(p.actor,p.selection);
            clearTimeout(timer);
            this.point([]);
            resolve();
          } else this.accept(msg);
        } catch { this.close(); }
      };
    });
    this.touch();
  }

  touch() {
    clearTimeout(this.idle);
    if (!this.notify) this.idle = setTimeout(() => this.close(), 15 * 60_000);
  }

  close() {
    if (boards.get(this.key) !== this) return;
    boards.delete(this.key);
    clearTimeout(this.idle);
    clearTimeout(this.notifyTimer);
    this.wake?.();
    this.socket.close();
    reconnect(this.key);
  }

  send(data: unknown) { this.socket.send(JSON.stringify(data)); }
  point(ids: string[]) {
    if (ids.some(id => !this.doc.nodes.some(n=>n.id===id) && !this.doc.edges.some(e=>e.id===id)))
      throw new Error(mcpText('존재하지 않는 항목입니다. 변경분을 먼저 읽어 주세요.'));
    this.send({ type:'presence',cursor:null,selection:ids });
  }

  accept(msg: ServerMsg) {
    switch (msg.type) {
      case 'ops':
        if (msg.rev !== this.doc.flow.rev + 1) return this.close();
        this.doc = applyOps(this.doc,msg.ops);
        this.doc.flow.rev = msg.rev;
        if (msg.ops.every(op => (op.op === 'node.update' || op.op === 'edge.update' || op.op === 'flow.update') &&
          Object.keys(op.set).every(key => ['x','y','color','style','w','h','pinned','fixed','theme','canvas','collapsed','room'].includes(key)))) return;
        break;
      case 'presence':
        if (JSON.stringify(this.selections.get(msg.actor) ?? []) === JSON.stringify(msg.selection)) return;
        if (msg.selection.length) this.selections.set(msg.actor,msg.selection);
        else this.selections.delete(msg.actor);
        break;
      case 'left':
        if (!this.selections.delete(msg.actor)) return;
        break;
      case 'threads':
        for (const item of msg.threads) this.threads.set(item.id,threadSummary(item));
        break;
      case 'assistant':
        if (!msg.messages.length) this.chat = [];
        for (const item of msg.messages) this.chat = [...this.chat.filter(m=>m.id!==item.id),item].slice(-4);
        break;
      case 'run':
        this.run = {id:msg.run.run.id,status:msg.run.run.status,rev:msg.run.run.flow_rev,
          active:msg.run.steps.filter(s=>!['done','rejected','failed','skipped'].includes(s.status)).map(s=>s.node_id+':'+s.status)};
        break;
      default: return;
    }
    this.changed = true;
    this.wake?.();
    if (this.notify && !this.notifyTimer) this.notifyTimer = setTimeout(() => {
      this.notifyTimer = undefined;
      this.notify?.();
    }, 90);
  }

  state() {
    return { ...summary(this.doc), selection:[...this.selections].map(([actor,ids])=>({actor,ids})),
      threads:[...this.threads.values()].filter(t=>!['applied','resolved','orphaned'].includes(t.status)),
      chat:this.chat.map(({id,body,role,status,agent})=>({id,role,body:excerpt(body),status,agent})), run:this.run };
  }

  async read(options: Options, signal?: AbortSignal) {
    if (this.reading) throw new Error(mcpText('이 세션에서 이미 변경을 기다리고 있습니다.'));
    this.reading = true;
    try {
      if (options.point) this.point(options.point);
      const prev = options.reset ? undefined : this.previous;
      if (prev && !this.changed && options.wait_s && !signal?.aborted) await new Promise<void>(resolve => {
        const finish = () => { clearTimeout(timer); signal?.removeEventListener('abort',finish); this.wake=undefined; resolve(); };
        const timer = setTimeout(finish, options.wait_s! * 1000);
        this.wake = finish;
        signal?.addEventListener('abort',finish,{once:true});
      });
      if (signal?.aborted) throw new Error(mcpText('변경 대기를 취소했습니다.'));
      if (boards.get(this.key) !== this) throw new Error(mcpText('연결이 끊어졌습니다. board_sync로 다시 연결하세요.'));
      const base = { flow_id:this.id, rev:this.doc.flow.rev };
      if (prev && !this.changed) return {...base,mode:'idle'};
      const next = this.state();
      this.changed = false;
      this.previous = next;
      if (!prev) return {...base,mode:'snapshot',...next};
      const nodes=diff(prev.nodes,next.nodes), edges=diff(prev.edges,next.edges);
      const patch:Record<string,unknown> = {};
      if (nodes.changed.length) patch.nodes = nodes.changed;
      if (edges.changed.length) patch.edges = edges.changed;
      if (nodes.removed.length || edges.removed.length) patch.removed = {nodes:nodes.removed,edges:edges.removed};
      for (const key of ['flow','selection','threads','chat','run'] as const)
        if (JSON.stringify(prev[key]) !== JSON.stringify(next[key])) patch[key] = next[key];
      return {...base,mode:Object.keys(patch).length ? 'delta':'idle',...patch};
    } finally { this.reading = false; }
  }
}

function threadSummary(t: Thread) {
  return {id:t.id, target:t.target_id,status:t.status,by:t.claimed_by,body:excerpt(t.messages.at(-1)?.body ?? '')};
}

export async function connectBoard(id:string, name:string) {
  let board=boards.get(key(id));
  if (!board) {
    if (own().length >= 8) throw new Error(mcpText('열린 보드가 8개입니다. board_leave로 한 곳을 닫아 주세요.'));
    board=new Board(id,name);
    boards.set(board.key,board);
  }
  await board.ready;
  board.touch();
  return board;
}
