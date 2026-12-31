import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { applyOps, flowChange, type FlowChange, type FlowDoc, type ServerMsg } from '@aflow/core';
import { api, BASE, editorKey, localeHeaders, mcpText } from './client.ts';
import { currentTalk } from './talk.ts';

const safeId = (id:string) => /^[\w-]{1,128}$/.test(id);
const quoted = (word:string) => /^[\w@%+=:,./-]+$/.test(word) ? word : "'"+word.replaceAll("'","'\\''")+"'";
/** The shell of a conversation may know neither this folder nor the address the tools were registered with. */
const watchCommand = (BASE === 'http://127.0.0.1:4848' ? '' : 'AFLOW_URL='+quoted(BASE)+' ')+quoted(fileURLToPath(new URL('../../../bin/anthill',import.meta.url)));
export function notice(flow:string, rev:number, change:FlowChange) {
  const ids = new Set<string>(Object.values(change).flat());
  // Item IDs are user input too. Never turn an arbitrary string into a second instruction.
  const counts = ids.size > 12 || [...ids].some(id => !safeId(id));
  const kinds = Object.entries(change).filter(([,items]) => items.length).map(([kind,items]) =>
    kind + '=' + (counts ? items.length : items.join(',')));
  return [flow, 'rev='+rev, ...kinds, mcpText('board_sync로 읽고, 뜻을 말하고, 진행할지 물으세요')].join(' ');
}

// Carry program and guest edits into both versions, preserving unrelated edits still waiting for quiet.
function advance<T extends {id:string}>(base:T[], before:T[], after:T[]) {
  const old = new Map(before.map(item => [item.id,item])), next = new Map(after.map(item => [item.id,item]));
  const result:T[] = [];
  for (const row of base) {
    const a = old.get(row.id), b = next.get(row.id);
    if (!a) { if (!b) result.push(row); continue; }
    if (!b) continue;
    const updated = {...row};
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof T>) {
      if (isDeepStrictEqual(a[key],b[key])) continue;
      if (Object.hasOwn(b,key)) updated[key] = b[key]; else delete updated[key];
    }
    result.push(updated);
  }
  return result.concat(after.filter(row => !old.has(row.id)));
}

export class Changes {
  private base?: FlowDoc;
  private doc?: FlowDoc;
  private quiet?: NodeJS.Timeout;
  private limit?: NodeJS.Timeout;
  /** The last board seen, how far, and in which stay, for a line that comes back. Until the next one is here, that is the one before. */
  at?: {flow:string; rev:number; visit?:number};
  private visit?: number;
  constructor(private tell:(line:string, flow:string)=>void) {}

  pause() {
    clearTimeout(this.quiet);
    clearTimeout(this.limit);
    this.quiet = this.limit = undefined;
  }

  private flush() {
    this.pause();
    if (!this.doc || !this.base) return;
    const change = flowChange(this.base,this.doc);
    this.base = this.doc;
    if (change) this.tell(notice(this.doc.flow.id,this.doc.flow.rev,change),this.doc.flow.id);
  }

  accept(msg:ServerMsg) {
    this.take(msg);
    if (this.doc) this.at = {flow:this.doc.flow.id, rev:this.doc.flow.rev, visit:this.visit};
  }
  private take(msg:ServerMsg) {
    if (msg.type === 'follow_moved') {
      this.flush();
      this.base = this.doc = undefined;
    } else if (msg.type === 'missed') {
      try {
        for (const edit of msg.edits) if (edit.rev === (this.doc?.flow.rev ?? NaN)+1) this.take(edit);
      } catch { /* The board itself follows, and what differs is told. */ }
    } else if (msg.type === 'snapshot') {
      this.visit = msg.visit;
      this.doc = msg.doc;
      if (this.base?.flow.id !== this.doc.flow.id) this.base = this.doc;
      this.flush();
    } else if (msg.type === 'ops') {
      const prev = this.doc;
      if (!prev || !this.base || msg.rev !== prev.flow.rev+1) throw new Error('revision');
      const next = applyOps(prev,msg.ops);
      next.flow.rev = msg.rev;
      this.doc = next;
      if (msg.talk || msg.from && msg.from !== 'screen') {
        this.base = this.base === prev ? next : {
          flow:advance([this.base.flow],[prev.flow],[next.flow])[0],
          nodes:advance(this.base.nodes,prev.nodes,next.nodes),
          edges:advance(this.base.edges,prev.edges,next.edges),
        };
      } else if (flowChange(prev,next)) {
        clearTimeout(this.quiet);
        this.quiet = setTimeout(() => this.flush(),5000);
        this.limit ??= setTimeout(() => this.flush(),60000);
      } else if (this.base === prev) this.base = next;
    }
  }
}

type Socket = typeof import('undici-types').WebSocket;
export function watch(flow:string, talk:string, tell:(line:string)=>boolean | Promise<boolean>) {
  let socket:InstanceType<Socket>, retry:NodeJS.Timeout | undefined, deadline:NodeJS.Timeout | undefined;
  let stopped = false, delay = 500;
  let finish:()=>void, connected:(ok:boolean)=>void;
  const done = new Promise<void>(resolve => { finish = resolve; });
  const ready = new Promise<boolean>(resolve => { connected = resolve; });
  const changes = new Changes(async (line,id) => {
    const ws = socket;
    if (await tell(line) && !stopped && ws.readyState === 1) ws.send(JSON.stringify({type:'told',flow_id:id}));
  });
  function stop() {
    if (stopped) return;
    stopped = true;
    changes.pause();
    clearTimeout(retry);
    clearTimeout(deadline);
    socket.close();
    connected(false);
    finish();
  }
  function connect() {
    const ws = socket = new (WebSocket as Socket)(BASE.replace(/^http/,'ws')+'/ws',{headers:localeHeaders});
    // Node can emit only error when the server is not listening yet.
    function interrupted() {
      if (stopped || socket !== ws || retry) return;
      changes.pause();
      clearTimeout(deadline);
      retry = setTimeout(() => { retry = undefined; connect(); },delay);
      delay = Math.min(delay*2,30000);
      ws.close();
    }
    deadline = setTimeout(interrupted,8000);
    ws.onopen = () => ws.send(JSON.stringify({type:'hello',flow_id:changes.at?.flow ?? flow,actor:'Anthill',observer:true,talk,follow:true,rev:changes.at?.rev,visit:changes.at?.visit,token:editorKey,editorOnly:!!editorKey}));
    ws.onmessage = e => {
      if (stopped || socket !== ws || retry) return;
      try {
        const msg:ServerMsg = JSON.parse(String(e.data));
        if (msg.type === 'follow_ended') return stop();
        if (msg.type === 'snapshot') {
          clearTimeout(deadline);
          delay = 500;
          connected(true);
        }
        changes.accept(msg);
        if (msg.type === 'snapshot' && msg.visit !== undefined) ws.send(JSON.stringify({type:'seen',visit:msg.visit}));
      } catch { interrupted(); }
    };
    ws.onerror = interrupted;
    ws.onclose = event => {
      if (socket !== ws || stopped) return;
      if (event.code === 1008) stop();
      else interrupted();
    };
  }
  connect();
  return {done,ready,stop};
}

type Runner = (argv:string[])=>Promise<boolean>;
const queue:Runner = ([program,...args]) => new Promise(resolve => {
  execFile(program,args,{timeout:10000},error => resolve(!error));
});

export class CodexFollows {
  private active = new Map<string,ReturnType<typeof watch>>();
  private missed = new Map<string,string[]>();
  private disabled = new Set<string>();
  private sending = new Map<string,Promise<boolean>>();
  constructor(private run: Runner) {}

  async tell(id:string, line:string) {
    // A second edit can arrive before the first queue command has failed.
    const sent = (this.sending.get(id) ?? Promise.resolve()).then(() => this.deliver(id,line));
    this.sending.set(id,sent);
    try { return await sent; }
    finally { if (this.sending.get(id) === sent) this.sending.delete(id); }
  }
  private async deliver(id:string,line:string) {
    if (!this.disabled.has(id)) {
      const sent = await this.run(['codex','queue','--thread',id,'--message',line]).catch(() => false);
      if (sent) return true;
      this.disabled.add(id);
    }
    const lines = this.missed.get(id) ?? [];
    lines.push(line);
    this.missed.set(id,lines);
    return false;
  }
  pending(id:string) {
    const lines = this.missed.get(id) ?? [];
    this.missed.delete(id);
    return lines;
  }
  async start(id:string, flow:string) {
    const prior = this.active.get(id);
    if (prior) return prior.ready;
    const watcher = watch(flow,'codex:'+id,line => this.tell(id,line));
    this.active.set(id,watcher);
    void watcher.done.then(() => {
      if (this.active.get(id) === watcher) this.active.delete(id);
    });
    return watcher.ready;
  }
  stop(id:string) {
    this.active.get(id)?.stop();
    this.active.delete(id);
  }
  close() { for (const id of this.active.keys()) this.stop(id); }
}
export const codex = new CodexFollows(queue);

export async function setFollow(flow:string, on:boolean, signal?:AbortSignal) {
  const talk = currentTalk();
  if (!talk) throw new Error(mcpText('대화 번호를 확인해 주세요.'));
  if (!on) {
    if (talk.program === 'codex') codex.stop(talk.id);
    await api('DELETE','/api/follow',undefined,signal);
    return {on:false};
  }
  if (!safeId(flow)) throw new Error(mcpText('올바른 보드 주소가 아닙니다.'));
  await api('POST','/api/follow',{flow_id:flow},signal);
  if (talk.program !== 'codex') return {run:watchCommand+' watch '+flow+' --talk '+talk.program+':'+talk.id};
  if (!await codex.start(talk.id,flow)) throw new Error(mcpText('캔버스 연결 실패. 서버와 플로우 ID를 확인하세요.'));
  return {on:true};
}
