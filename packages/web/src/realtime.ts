import { getAppLocale, ui, useLanguage } from './i18n.ts';
import {useRoom} from './useRoom.ts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { IMPLICIT_INPUT,IMPLICIT_OUTPUT,applyOps,appLocales,tr, type AssistantMessage, type ClientMsg, type FlowDoc, type Op, type Run, type RunDetail, type ServerMsg, type Thread } from '@aflow/core';
import { catalogChanged, type Api, type Identity } from './api.ts';
import { MACHINES_CHANGED } from './machines.tsx';

// Compare port edits by identity. An imported frame may exist only in
// the prefix of the first transaction; it has no server title to compare.
const defaultTitleSources = ['새 노드', '새 모듈', '새 그룹', '첫 항목', '담당 노드', ''];
// Recovery and the guide also see placeholder titles saved in a previous app language.
export const defaultNodeTitles = new Set(defaultTitleSources.flatMap(source=>appLocales.map(locale=>tr(locale,source))));

export function editRecovery(before:FlowDoc,ops:Op[],_editor:boolean){
  const expectedTitles:[string,string][]=[];
  const drafts=new Set<string>();
  const renamed = new Set(ops.flatMap(op =>
    op.op === 'node.update' && typeof op.set.title === 'string' ? [op.id] : []));
  const added=new Map<string,Partial<FlowDoc['nodes'][number]>>();
  const collect=(...values:(string|null|undefined)[])=>{for(const value of values)if(value)drafts.add(value);};
  for(const op of ops){
    if(op.op==='node.add'){
      added.set(op.node.id,op.node);
      if (op.node.title !== undefined && !renamed.has(op.node.id) &&
          (op.node.titleLiteral || (!op.node.stageRef && !defaultNodeTitles.has(op.node.title.trim()))))
        collect(op.node.title);
    }else if(op.op==='node.update'){
      const {title,displayTitle,role,body,inputs,outputs}=op.set;
      if(typeof title==='string'||inputs||outputs){
        const prior=before.nodes.find(n=>n.id===op.id);
        if(typeof title==='string'){
          if(prior)expectedTitles.push([prior.id,prior.title]);
          collect(title);
        }
        if(before.flow.brainstorm){
          const source=prior??added.get(op.id);
          for(const list of ['inputs','outputs'] as const){
            const old=source?.[list];
            for(const port of op.set[list]??[]){
              const original=old?.find(p=>p.id===port.id);
              const implicit=list==='inputs'?IMPLICIT_INPUT:IMPLICIT_OUTPUT;
              if(original?original.label!==port.label:port.id===implicit)collect(port.label);
              if(original?.description!==port.description)collect(port.description);
              if(original?.when!==port.when)collect(port.when);
              if(port.schema&&JSON.stringify(port.schema)!==JSON.stringify(original?.schema))collect(JSON.stringify(port.schema));
            }
          }
        }
      }
      collect(displayTitle,role,body);
    }else if(op.op==='edge.update'){
      collect(op.set.label,op.set.description,op.set.when);
    }else if(op.op==='flow.update')collect(op.set.title);
  }
  return {expectedTitles,drafts:[...drafts]};
}

type OperationMessage = Extract<ServerMsg, { type: 'ops' }>;
type Pending = { expectedTitles?: [string,string][]; seq: number; ops: Op[]; base_rev?: number; require_rev?: number; rejected?:()=>void };
// Later optimistic revisions depend on the successful commit of the entire prefix.
// A different editor's revision must never substitute for a rejected or unacknowledged batch.
export function rejectPending(queue:Pending[],seq:number,strict:boolean){
  const keep:Pending[]=[];
  for(const item of queue){
    if(strict || item.seq===seq)item.rejected?.();
    else keep.push(item);
  }
  return keep;
}
export type Cursor = { x: number; y: number } | null;
export type Participant = Extract<ServerMsg, { type: 'presence' }> & { label?: string };

/** Each browser window joins with its own session name so acks and presence never mix between windows. */
export function windowSession(actor: string) {
  return actor + '#' + Math.random().toString(36).slice(2, 6);
}

const actorName = (actor: string) => actor.replace(/#[a-z0-9]+$/, '');

/** Shows another window of the same person as "나 (다른 창)" and strips the session suffix for others. */
export function personLabel(actor: string, self: string, selfLabel = self) {
  const base = actorName(actor);
  return base === self && base !== actor ? ui('{0} (다른 창)', selfLabel) : base;
}

/** A display label only. Presence roles are supplied by the server for shared boards. */
export function participantLabel(person: Pick<Participant, 'actor' | 'roomRole'>, self: string, selfLabel = self): string {
  if (!person.roomRole) return personLabel(person.actor, self, selfLabel);
  const name = actorName(person.actor);
  const defaultOwner = person.roomRole === 'owner' && name === '소유자';
  const caption = defaultOwner ? ui('소유자') : name;
  const label = name === self && name !== person.actor ? ui('{0} (다른 창)', caption) : caption;
  if (defaultOwner) return label;
  return label + ' · ' + ui(person.roomRole === 'owner' ? '보드 소유자' : '보드 편집자');
}
type Connection = 'connecting' | 'online' | 'offline';
type SyncIssue = { source: string; detail?: string } | { text: string };

export function advanceDocument(doc: FlowDoc, message: OperationMessage): FlowDoc | null {
  if (message.rev <= doc.flow.rev) return doc;
  if (message.rev !== doc.flow.rev + 1) return null;
  try {
    const edited = applyOps(doc, message.ops);
    return { ...edited, flow: { ...edited.flow, rev: message.rev } };
  } catch { return null; }
}

export function optimisticDocument(doc: FlowDoc, pending: Pending[]) {
  return pending.reduce((current, { ops }) => {
    try { return applyOps(current, ops); }
    catch { return current; }
  }, doc);
}

function newerRun(incoming: RunDetail, previous?: RunDetail) {
  if (!previous) return true;
  const nextEvent = incoming.events.at(-1)?.seq ?? -1;
  const previousEvent = previous.events.at(-1)?.seq ?? -1;
  return nextEvent > previousEvent || (nextEvent === previousEvent && incoming.run.updated_at >= previous.run.updated_at);
}

function mergeRuns(current: Run[], incoming: Run[]) {
  const all = new Map(current.map((run) => [run.id, run]));
  for (const run of incoming) {
    const previous = all.get(run.id);
    if (!previous || run.updated_at > previous.updated_at) all.set(run.id, run);
  }
  return [...all.values()].sort((a, b) => b.created_at.localeCompare(a.created_at));
}

let nextSequence = Math.floor(Math.random() * (2 ** 30));

export function useRealtime(flowId: string, api: Api, identity: Identity & { session?: string }) {
  const locale = useLanguage();
  const session = identity.session ?? identity.actor;
  const collaboration=useRoom(api,flowId,(!!identity.token||!!identity.desktop) && import.meta.env?.MODE!=='lab');
  const {refresh:refreshRoom,append:appendChat}=collaboration;
  const [doc, setDoc] = useState<FlowDoc | null>(null);
  const [confirmed, setConfirmed] = useState<FlowDoc | null>(null);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [assistant, setAssistant] = useState<AssistantMessage[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [runsLoaded, setRunsLoaded] = useState(false);
  const [details, setDetails] = useState<Record<string, RunDetail>>({});
  const [followers,setFollowers]=useState<import('@aflow/core').Follower[]>([]);
  const [people, setPeople] = useState<Record<string, Participant>>({});
  const [connection, setConnection] = useState<Connection>('connecting');
  const [pendingCount, setPendingCount] = useState(0);
  const [titleDrafts,setTitleDrafts]=useState<string[]>([]);
  const [syncIssue, setSyncIssue] = useState<SyncIssue>({text:''});
  const setSyncError = useCallback((source: string) => setSyncIssue({source}), []);
  const syncError = 'text' in syncIssue ? syncIssue.text : syncIssue.detail === undefined
    ? tr(locale, syncIssue.source) : tr(locale, syncIssue.source, syncIssue.detail);
  /** Goes up whenever the boards linked on this one may have changed. */
  const [linksChanged, setLinksChanged] = useState(0);
  const serverDoc = useRef<FlowDoc | null>(null);
  const pending = useRef<Pending[]>([]);
  const sendNext = useRef(() => {});
  const socket = useRef<WebSocket | null>(null);
  const ready = useRef(false);
  const reloading = useRef<((read: boolean) => void)[]>([]);
  const presence = useRef<ClientMsg & { type: 'presence' }>({ type: 'presence', cursor: null, selection: [] });

  const refresh = useCallback(() => {
    const current = serverDoc.current;
    setConfirmed(current);
    setDoc(current && optimisticDocument(current, pending.current));
    setPendingCount(pending.current.length);
  }, []);

  /** Merges messages by id in time order; replace swaps in a full list from the server. */
  const updateAssistant = useCallback((incoming: AssistantMessage[], replace = false) => {
    setAssistant((current) => {
      const byId = new Map((replace ? [] : current).map((message) => [message.id, message]));
      for (const message of incoming) {
        const known = byId.get(message.id);
        if (!known || known.updated_at <= message.updated_at) byId.set(message.id, message);
      }
      // A request and its reply share a timestamp: the request comes first.
      const rank = (message: AssistantMessage) => message.role === 'user' ? 0 : 1;
      return [...byId.values()].sort((a, b) => a.created_at.localeCompare(b.created_at) || rank(a) - rank(b) || a.id.localeCompare(b.id));
    });
  }, []);
  const updateThread = useCallback((thread: Thread) => {
    setThreads((current) => {
      const previous = current.find((item) => item.id === thread.id);
      if (previous && previous.updated_at > thread.updated_at) return current;
      return previous ? current.map((item) => item.id === thread.id ? thread : item) : [...current, thread];
    });
  }, []);

  const updateRun = useCallback((incoming: RunDetail) => {
    setDetails((current) => newerRun(incoming, current[incoming.run.id]) ? { ...current, [incoming.run.id]: incoming } : current);
    setRuns((current) => {
      const previous = current.find((item) => item.id === incoming.run.id);
      if (previous && previous.updated_at > incoming.run.updated_at) return current;
      return mergeRuns(current.filter((item) => item.id !== incoming.run.id), [incoming.run]);
    });
  }, []);

  /** Reads the board again. A new connection begins with all of it. False when the server cannot be reached for a while. */
  const reload = useCallback(() => new Promise<boolean>((done) => {
    const timer = window.setTimeout(() => done(false), 12000);
    reloading.current.push((read) => { window.clearTimeout(timer); done(read); });
    socket.current?.close();
  }), []);

  const hasPending = useCallback(() => pending.current.length > 0, []);

  const enqueueEdit = useCallback((ops: Op[], requireRev?: number, rejected?:()=>void): boolean => {
    const current = serverDoc.current;
    if (!current || !ops.length) return false;
    if (requireRev!==undefined && (current.flow.rev!==requireRev || pending.current.length ||
      !ready.current || socket.current?.readyState!==WebSocket.OPEN)) {
      setSyncError('보드가 변경됐거나 동기화 중입니다. 연결과 최신 내용을 확인하고 다시 시도하세요.');
      return false;
    }
    const before=optimisticDocument(current,pending.current);
    try { applyOps(before, ops); }
    catch {
      setSyncError('편집할 수 없습니다. 대상이 다른 곳에서 삭제되거나 바뀌었습니다.');
      return false;
    }
    const {expectedTitles,drafts}=editRecovery(before,ops,!!identity.editor);
    pending.current.push({ seq: ++nextSequence, ops, base_rev:current.flow.rev, require_rev:requireRev??(identity.editor?current.flow.rev+pending.current.length:undefined), expectedTitles,
      rejected:()=>{rejected?.();if(drafts.length)setTitleDrafts(old=>[...old,...drafts]);} });
    refresh();
    sendNext.current();
    return true;
  }, [refresh,identity.editor,setSyncError]);

  const publishPresence = useCallback((cursor: Cursor, selection: string[]) => {
    presence.current = { type: 'presence', cursor, selection };
    if (ready.current && socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify(presence.current));
  }, []);

  useEffect(() => {
    let disposed = false;
    let timer: number | undefined;
    let deadline: number | undefined;
    let inFlight: number | null = null;
    let attempts = 0;
    let verifiedSession=session;
    const note = (message: string) => setSyncError(message);

    let assistantSynced=false;
    function loadRuns(){
      if(identity.editor){setRunsLoaded(true);return;}
      void api.listRuns(flowId).then(({runs:latest})=>{
        if(disposed)return;
        setRuns(current=>mergeRuns(current,latest));
        setRunsLoaded(true);
      }).catch((error:Error)=>{if(!disposed)setSyncIssue({text:error.message});});
    }

    function connect() {
      let ws: WebSocket;
      try {
        const url = new URL('/ws', location.href);
        url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
        ws = new WebSocket(url);
      } catch {
        setConnection('offline');
        timer = window.setTimeout(connect, 4000);
        return;
      }

      socket.current = ws;
      let snapshotReceived = false;
      deadline = window.setTimeout(() => ws.close(), 8000);
      const send = (message: ClientMsg) => ws.send(JSON.stringify(message));
      sendNext.current = () => {
        const batch = pending.current[0];
        if (!snapshotReceived || !batch || inFlight !== null || ws.readyState !== WebSocket.OPEN) return;
        inFlight = batch.seq;
        send({ type: 'ops', locale: getAppLocale(), ops: batch.ops, expectedTitles:batch.expectedTitles, client_seq: batch.seq, base_rev:batch.base_rev, require_rev:batch.require_rev });
        deadline = window.setTimeout(() => ws.close(), 8000);
      };

      ws.onopen = () => send({ type: 'hello', flow_id: flowId, actor: session, token: identity.token || undefined });
      ws.onerror = () => ws.close();
      ws.onclose = (event) => {
        if (disposed) return;
        setFollowers([]);
        if(event.code===1008&&['Access revoked','Flow removed','Board data damaged'].includes(event.reason)){
          window.clearTimeout(deadline);
          disposed=true;
          ready.current=false;
          setConnection('offline');
          serverDoc.current=null;setDoc(null);setConfirmed(null);setThreads([]);setPeople({});
          if (event.reason === 'Board data damaged') {
            pending.current=rejectPending(pending.current,inFlight ?? -1,true);
            note('보드 데이터가 손상되어 열 수 없습니다.');
          } else {
            window.dispatchEvent(new Event('lab-access'));
          }
          return;
        }
        window.clearTimeout(deadline);
        if (inFlight !== null) {
          pending.current=rejectPending(pending.current,inFlight,!!identity.editor);
          inFlight = null;
          note('연결이 끊겨 마지막 전송 결과를 확인할 수 없습니다. 다시 연결되면 화면에서 적용 여부를 확인해 주세요.');
          refresh();
        }
        ready.current = false;
        setPeople({});
        setConnection('offline');
        timer = window.setTimeout(connect, Math.min(500 * 2 ** attempts++, 5000));
      };
      ws.onmessage = (event) => {
        if (disposed) return;
        let message: ServerMsg;
        try { message = JSON.parse(event.data) as ServerMsg; }
        catch { note('실시간 서버 메시지를 읽을 수 없습니다.'); return; }

        switch (message.type) {
          case 'followers':
            setFollowers(message.followers);
            break;
          case 'room_changed':
            refreshRoom();
            break;
          case 'chat':
            appendChat(message.message);
            break;
          case 'automations_changed':
            window.dispatchEvent(new Event('anthill-automations'));
            break;
          case 'machines_changed':
            window.dispatchEvent(new Event(MACHINES_CHANGED));
            window.dispatchEvent(new Event('anthill-projects'));
            catalogChanged();
            break;
          case 'links_changed':
            setLinksChanged((count) => count + 1);
            // Whether a link has work in it is all an editor is told of it.
            if (identity.editor) refreshRoom();
            break;
          case 'projects_changed':
            window.dispatchEvent(new Event('anthill-projects'));
            window.dispatchEvent(new Event(MACHINES_CHANGED));
            break;
          case 'snapshot':
            window.clearTimeout(fallback);
            verifiedSession=message.session??session;
            // While it was cut off, a linked board could change unnoticed.
            setLinksChanged((count) => count + 1);
            refreshRoom(true);
            window.dispatchEvent(new Event('anthill-projects'));
            window.clearTimeout(deadline);
            serverDoc.current = message.doc;
            setThreads(message.threads);
            // The snapshot carries the conversation too, so a reconnecting window catches up on what it missed.
            if (message.assistant) { assistantSynced = true; updateAssistant(message.assistant, true); }
            snapshotReceived = ready.current = true;
            if (attempts) window.dispatchEvent(new Event('anthill-server-available'));
            attempts = 0;
            setConnection('online');
            refresh();
            send(presence.current);
            sendNext.current();
            loadRuns();
            for (const done of reloading.current.splice(0)) done(true);
            break;
          case 'ops': {
            const current = serverDoc.current;
            if (!current || !snapshotReceived) return;
            if (message.client_seq !== undefined && message.client_seq === inFlight && message.actor === verifiedSession) {
              window.clearTimeout(deadline);
              pending.current = pending.current.filter((item) => item.seq !== inFlight);
              // A contiguous acknowledgement accounts for an edit already visible in the optimistic queue.
              for (const item of pending.current) {
                if (item.base_rev === message.rev - 1) item.base_rev = message.rev;
              }
              inFlight = null;
            }
            const next = advanceDocument(current, message);
            if (!next) {
              ws.close();
              return;
            }
            serverDoc.current = next;
            refresh();
            sendNext.current();
            break;
          }
          case 'ops_rejected':
            if (message.client_seq !== inFlight) break;
            window.clearTimeout(deadline);
            pending.current=rejectPending(pending.current,inFlight,!!identity.editor);
            inFlight = null;
            setSyncIssue({source:identity.editor?'이 편집과 뒤따른 변경을 보류했습니다. {0}':'서버가 편집을 적용하지 못했습니다. {0}',detail:message.error});
            refresh();
            sendNext.current();
            break;
          case 'threads':
            message.threads.forEach(updateThread);
            break;
          case 'run':
            updateRun(message.run);
            break;
          case 'doing':
            setDetails((current) => {
              const run = current[message.run_id], { node_id, visit, doing } = message;
              return run ? { ...current, [message.run_id]: { ...run, steps: run.steps.map((step) =>
                step.node_id === node_id && step.visit === visit && step.status === 'claimed' ? { ...step, doing } : step) } } : current;
            });
            break;
          case 'brain':
            window.dispatchEvent(new CustomEvent('anthill-brain',{detail:{flowId,version:message.version}}));
            break;
          case 'assistant':
            // An empty list means someone cleared the conversation.
            updateAssistant(message.messages, !message.messages.length);
            break;
          case 'presence':
            setPeople((current) => ({ ...current, [message.actor]: message }));
            break;
          case 'left':
            setPeople((current) => Object.fromEntries(Object.entries(current).filter(([name]) => name !== message.actor)));
            break;
        }
      };
    }

    // A normal hello already returns the document, threads and assistant in one
    // atomic snapshot. Only fetch the HTTP copy if the socket is slow or blocked.
    const fallback=window.setTimeout(()=>{
      if(disposed||ready.current)return;
      void api.getFlow(flowId).then(snapshot=>{
        if(disposed||serverDoc.current)return;
        serverDoc.current=snapshot.doc;
        setThreads(snapshot.threads);
        refresh();
        refreshRoom();
        loadRuns();
        if(!identity.editor)void api.assistantList(flowId).then(({messages})=>{
          if(!disposed && !assistantSynced)updateAssistant(messages,true);
        }).catch(()=>undefined);
      }).catch((error:Error)=>{if(!disposed&&!serverDoc.current)setSyncIssue({text:error.message});});
    },800);
    connect();
    return () => {
      disposed = true;
      ready.current = false;
      window.clearTimeout(fallback);
      window.clearTimeout(timer);
      window.clearTimeout(deadline);
      socket.current?.close();
    };
  }, [flowId, api, identity, refresh, updateThread, updateRun, updateAssistant, refreshRoom, appendChat,setSyncError]);

  return {
    collaboration, doc, confirmed, threads, runs, runsLoaded, details, people, followers, connection, pendingCount, syncError, setSyncError, linksChanged,
    titleDrafts,setTitleDrafts,edit: enqueueEdit, hasPending, reload, publishPresence, updateThread, updateRun, assistant, updateAssistant,
  };
}
