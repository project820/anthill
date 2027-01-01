/// <reference types="vite/client" />
import type {
  Account, Door, SignedIn, Automation, AutomationDetail, AutomationView, BoardHit, BoardShelf, ChatMessage, MachineView, MachinesReply, RoomAgent, RoomState, AssistantFocusRequest, AssistantMessage, FlowMode, AgentName, Flow, FlowDoc, LintIssue, LintResult, Op, Run, RunDetail, StepPacket, StepStatus, TargetType, Thread, ThreadAnchor, TrustedCommand,
} from '@aflow/core';
import { SERVER, type CommandInvocation, type ConfirmCode } from '@aflow/core';
import { Confirmations, shownCommand, type Question, type ShownCommand } from './confirmation.ts';
import type { ModelCatalog, SkillInfo } from './harness.tsx';
import { languageHeaders, getAppLocale, ui } from './i18n.ts';
import type { AppLocale, SpeechLocale, PushDevice } from '@aflow/core';

export type SpeechModel = { enabled: false } | ({ enabled: true; owner: boolean; target: string; locale: SpeechLocale }
  & ({ ready: true } | { ready: false; code: string; reason: string; releasable?: SpeechLocale[] }));
export type Role = 'editor'|'owner'|'local';
export type Identity = { actor: string; token: string; editor?:boolean; desktop?:boolean; role?:Role; account?:Account; };
type AutomationChanges = Partial<Pick<Automation,'trigger'|'inputs'|'notify_done'|'enabled'|'locale'>>;
export type NodeAddRequest = { flow_id: string; base_rev: number; title?: string; anchor?: string; body?: string; agent?: 'manual' };
export type NodeAddResult = { id: string; title: string; rev: number; created: boolean };

export const SESSION_KEY = 'anthill.session';
const editorKey = 'anthill.key';
const googleKey = 'anthill.google';

export function readIdentity(): Identity {
  const url = new URL(window.location.href);
  if (url.searchParams.has('k')) {
    url.searchParams.delete('k');
    window.history.replaceState(window.history.state, '', url);
  }
  const key = sessionStorage.getItem(editorKey) ?? '';
  const editor = key.startsWith('edit_');
  if (key && !editor) sessionStorage.removeItem(editorKey);
  const actor = localStorage.getItem('aflow.actor')?.trim() || '나';
  if (import.meta.env?.MODE==='lab')
    return {actor,token:['4957','4958','4959','4960','4961'].includes(url.port)?'local-sample-'+url.port:''};
  return editor ? { actor, token:key, editor:true, role:'editor' }
    : { actor, token:localStorage.getItem(SESSION_KEY) ?? '', desktop:true };
}

export function keepSession(token: string, editor = false) {
  if (editor) sessionStorage.setItem(editorKey, token);
  else {
    sessionStorage.removeItem(editorKey);
    localStorage.setItem(SESSION_KEY, token);
  }
}

// A reply to an old request must not clear a newer login.
export function clearSession({token,editor}: Identity) {
  const [storage,key] = editor ? [sessionStorage,editorKey] : [localStorage,SESSION_KEY];
  if (storage.getItem(key)===token) storage.removeItem(key);
}

export function rememberGoogle(state: string) {
  const search = new URLSearchParams(window.location.search);
  const query = new URLSearchParams();
  for (const name of ['board','automation']) if (search.has(name)) query.set(name, search.get(name)!);
  sessionStorage.setItem(googleKey, JSON.stringify({state,search:query.toString()}));
}

export function googleReturn(): {code:string;state:string;} | {error:string;} | undefined {
  const url = new URL(window.location.href);
  if (url.pathname !== '/signin/google') return;
  let saved: {state?:string;search?:string;} | undefined;
  try { saved = JSON.parse(sessionStorage.getItem(googleKey) ?? 'null') ?? undefined; } catch {}
  sessionStorage.removeItem(googleKey);
  window.history.replaceState(window.history.state, '', '/' + (saved?.search ? '?'+saved.search : ''));
  const state = url.searchParams.get('state');
  if (!state || state !== saved?.state) return {error:'로그인 요청을 확인하지 못했습니다. 다시 시도해 주세요.'};
  if (url.searchParams.has('error')) return {error:url.searchParams.get('error')==='access_denied'
    ? 'Google 로그인이 취소됐습니다.' : 'Google에서 로그인을 마치지 못했습니다. 다시 시도해 주세요.'};
  const code = url.searchParams.get('code');
  return code ? {code,state} : {error:'Google 로그인 응답을 받지 못했습니다. 다시 시도해 주세요.'};
}

export class ApiError extends Error {
  constructor(public status: number, message: string, public issues?: LintIssue[], public confirm?: Question, public code?: ConfirmCode) { super(message); }
}

export type ProjectCandidate = {
  path:string;name:string;sources:('codex'|'claude')[];recent:number;worktree:boolean;
};
export type ShelfCommand =
  | {action:'create';name:string;flow_ids?:string[]} | {action:'rename';project_id:string;name:string} | {action:'remove';project_id:string}
  | {action:'move';flow_ids:string[];project_id:string|null} | {action:'pin';flow_id:string;pinned:boolean};
type ProjectsResponse = {projects:import('./Projects.tsx').Project[]};
const onMachine = (machine?: string) => machine && machine !== SERVER ? { machine } : {};
const machineQuery = (machine?: string) => machine && machine !== SERVER ? '?' + new URLSearchParams({ machine }) : '';
type Settings = { assistant: { agent: string; model: string | null; effort: string | null }; favorites?: { agent: string; model: string }[]; composer?: { agent: string; model: string | null; effort: string | null }; imageEngine?: import('@aflow/core').ImageEngine; mentions?: import('@aflow/core').MentionModels };
type LinkVersion = { rev: number; version: number };
export type LinkVersions = Record<string, LinkVersion | null>;
export type LinkBoard = LinkVersion & { title: string; doc: FlowDoc; runDoc?: FlowDoc };
/** The boards linked on one board, however deep, and the boards that link it. */
export type LinkReply = { boards: Record<string, LinkBoard | null>; quotedBy: { id: string; title: string; direct: boolean }[] };
export type UpdateState = {
  state: 'off' | 'latest' | 'preparing' | 'ready' | 'custom' | 'failed' | 'returned';
  version?: { commit: string; at: string }; ready?: { commit: string; at: string }; checkedAt?: number; error?: string; running: number;
};
export const CATALOG_CHANGED = 'anthill-catalog';
let catalogAge = 0;
/** A program was set up, or another way to its models was chosen: lists read before no longer count. */
export function catalogChanged() {
  catalogAge++;
  window.dispatchEvent(new Event(CATALOG_CHANGED));
}

export function makeApi(identity: Identity, unauthorized?: () => void) {
  /** Submarine and its voice ask through this as well, so that an ended login shows the same everywhere. */
  const watched: typeof fetch = async (...given) => {
    const response = await fetch(...given);
    if (response.status===401) unauthorized?.();
    return response;
  };
  const send = (path: string, init: RequestInit) => watched('/api' + path, init);
  let cached:{tag:string;value:unknown}|undefined;
  const harnessLists = new Map<string, { age: number; expiresAt: number; result: Promise<unknown> }>();
  let settingsWrites = Promise.resolve();
  let latestSettingsWrite: Promise<Settings> | undefined;
  let pass: string | undefined;
  const confirmations = new Confirmations((path,method,body,signal,id)=>json(path,method,JSON.stringify(body),signal,getAppLocale(),id),()=>{pass=undefined;});
  function request<T>(path: string, method = 'GET', body?: unknown, human = false, signal?: AbortSignal, locale = getAppLocale(), shown?: ShownCommand): Promise<T> {
    const bytes = JSON.stringify(body);
    const submit = (stop: AbortSignal, id?: string) => json<T>(path, method, bytes, signal ? AbortSignal.any([stop, signal]) : stop, locale, id);
    // Serialize before asking so a pending result approval can reuse the previous receipt.
    if (method==='POST' && /\/(?:decide|confirm|allow|room(?:\/members)?)$/.test(path)) return confirmations.request(submit,shown);
    return json<T>(path,method,bytes,signal,locale).catch(error=>{
      if (error instanceof ApiError && error.status===403 && error.confirm) return confirmations.request(submit,shown,error.confirm);
      throw error;
    });
  }
  async function json<T>(path: string, method: string, body: string | undefined, signal: AbortSignal | undefined, locale: AppLocale, id?: string): Promise<T> {
    // Fetch header values are byte strings. Keep ASCII actor names verbatim.
    const actor = /^[\x20-\x7e]+$/.test(identity.actor) ? identity.actor : encodeURIComponent(identity.actor);
    const headers = new Headers({ ...languageHeaders(), 'x-anthill-locale': locale, 'x-actor': actor });
    if (!identity.editor && (path==='/flows' || path.startsWith('/session') || identity.desktop || identity.account)) headers.set('x-anthill-desktop','1');
    if (identity.token) headers.set(identity.editor?'x-editor-token':'x-human-token', identity.token);
    if (body !== undefined) headers.set('content-type', 'application/json');

    if(pass)headers.set('x-anthill-pass',pass);
    if(id)headers.set('x-anthill-confirm',id);
    const before=path==='/lab'?cached:undefined;
    if(before)headers.set('if-none-match',before.tag);
    let response: Response;
    try {
      response = await send(path, { method, headers, signal, redirect:'error', referrerPolicy:'same-origin', body,
        keepalive: method==='DELETE'&&path.startsWith('/confirm/asks/') });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new Error(ui('서버에 연결할 수 없습니다. 서버가 켜져 있는지 확인해 주세요.'));
    }
    const receipt=response.headers.get('x-anthill-pass');
    if(receipt&&response.ok)pass=receipt;
    if(response.status===401||path==='/session'&&method==='DELETE')confirmations.clear();
    if(response.status===304&&before)return before.value as T;
    const result = await response.json().catch(() => null);
    if (!response.ok) {
      const message = response.status===403&&path.startsWith('/lab')?ui('접근 제한'):
        typeof result?.error === 'string' ? result.error : response.status === 403 ? ui('이 창에서 사용할 수 없는 기능입니다.') : ui('요청을 처리하지 못했습니다. (오류 {0})', response.status);
      throw new ApiError(response.status, message, result?.issues, result?.confirm, result?.code);
    }
    if (result === null) throw new Error(ui('서버 응답을 읽을 수 없습니다.'));
    if(path.startsWith('/confirm/devices')&&(method==='DELETE'||result.device))pass=undefined;
    if(path==='/lab'&&cached===before){
      const tag=response.headers.get('etag');
      cached=tag?{tag,value:result}:undefined;
    }
    return result as T;
  }

  async function picture(run: string, name: string): Promise<Blob> {
    const headers = secret();
    const response = await send('/runs/' + encodeURIComponent(run) + '/images/' + encodeURIComponent(name), { headers, redirect: 'error', referrerPolicy: 'same-origin' });
    if (!response.ok) throw new ApiError(response.status, ui('이미지를 불러오지 못했습니다.'));
    return response.blob();
  }

  const secret = () => { const headers = new Headers({ ...languageHeaders(), 'x-anthill-desktop': '1' }); if (identity.token) headers.set(identity.editor?'x-editor-token':'x-human-token', identity.token); if(pass)headers.set('x-anthill-pass',pass); return headers; };
  /** look: what a model sees of it, which is also what it looks like small. */
  async function file(flow: string, { id, name }: Pick<import('@aflow/core').FileRef, 'id' | 'name'>, look = false): Promise<Blob> {
    const response = await send('/flows/' + encodeURIComponent(flow) + '/files/' + id + '?' + new URLSearchParams({ name, ...(look && { look: '1' }) }), { headers: secret(), redirect: 'error', referrerPolicy: 'same-origin' });
    if (!response.ok) throw new ApiError(response.status, ui('파일을 불러오지 못했습니다.'));
    return response.blob();
  }
  async function sendFile(flow: string, given: File): Promise<{ file: import('@aflow/core').FileRef }> {
    const headers = secret(); headers.set('content-type', 'application/octet-stream');
    const response = await send('/flows/' + encodeURIComponent(flow) + '/files?' + new URLSearchParams({ name: given.name || ui('붙여넣은 파일') }), { method: 'POST', headers, body: given, redirect: 'error', referrerPolicy: 'same-origin' });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result) throw new ApiError(response.status, typeof result?.error === 'string' ? result.error : ui('올리지 못했습니다.'));
    return result;
  }

  /** A page as a PDF, printed by the server on this computer. */
  async function pdf(html: string, size: { width?: number; height?: number; margin?: number } = {}): Promise<Blob> {
    const headers = secret(); headers.set('content-type', 'application/json');
    const response = await send('/pdf', { method: 'POST', headers, body: JSON.stringify({ html, ...size }), redirect: 'error', referrerPolicy: 'same-origin' });
    if (!response.ok) throw new ApiError(response.status, (await response.json().catch(() => null))?.error ?? ui('PDF를 만들지 못했습니다.'));
    return response.blob();
  }

  function harnessList<T>(path: string): Promise<T> {
    const now = Date.now();
    const cached = harnessLists.get(path);
    if (cached && cached.age === catalogAge && cached.expiresAt > now) return cached.result as Promise<T>;
    const result = request<T>(path).catch((error) => {
      if (harnessLists.get(path)?.result === result) harnessLists.delete(path);
      throw error;
    });
    harnessLists.set(path, { result, age: catalogAge, expiresAt: now + 60_000 });
    return result;
  }

  const flowPath = (id: string) => '/flows/' + encodeURIComponent(id);
  const threadPath = (id: string) => '/threads/' + encodeURIComponent(id);
  const automationPath = (id: string) => '/automations/' + encodeURIComponent(id);
  const runPath = (id: string) => '/runs/' + encodeURIComponent(id);
  const machinePath = (id: string) => '/machines/' + encodeURIComponent(id);
  const stepPath = (run: string, node: string) => runPath(run) + '/steps/' + encodeURIComponent(node);
  const enableRoom=(id:string)=>request<RoomState>(flowPath(id)+'/room','POST',{});

  return {
    watched, confirmations,
    brainRead:(id:string)=>request<import('@aflow/core').BrainState>(flowPath(id)+'/brainstorm','GET',undefined,true),
    brainCommand:(id:string,body:import('@aflow/core').BrainCommand)=>request<import('@aflow/core').BrainState>(flowPath(id)+'/brainstorm','POST',body,true),
    lab:()=>request<import('@aflow/core').LabState>('/lab','GET',undefined,true),
    labEvent:(id:string,body:Record<string,unknown>)=>request<import('@aflow/core').Entry>('/lab/'+encodeURIComponent(id),'POST',body,true),
    sourceSnapshot:(id:string,flowId:string,nodeId:string)=>request<import('./ideaTools.ts').IdeaSource>(
      '/lab/'+encodeURIComponent(id)+'?'+new URLSearchParams({flowId,nodeId}),'GET',undefined,true),
    session: () => request<Door & {account?:Account;}>('/session'),
    signIn: () => request<SignedIn>('/session','POST',{}),
    startGoogle: () => request<{url:string;state:string;}>('/session/google','POST',{}),
    finishGoogle: (code:string,state:string) => request<SignedIn>('/session/google/finish','POST',{code,state}),
    signOut: () => request<{ok:true;}>('/session','DELETE'),
    listFlows: () => request<{ flows: Flow[]; talks?:import('@aflow/core').TalkView[]; viewer?:{role:Role;actor:string;desktop?:boolean;account?:Account;}; }>('/flows'),
    keepSketch:(id:string,project_id?:string)=>request<{ok:true}>('/sketches/'+encodeURIComponent(id)+'/keep','POST',{project_id},true),
    /** Deletes the pages the person was shown, and none drawn since. */
    deleteTalk:(id:string,pages:string[])=>request<{ok:true}>('/talks/'+encodeURIComponent(id)+'?pages='+pages.join(),'DELETE',undefined,true),
    stopFollower:(id:string,talk:string)=>request<{ok:true}>(flowPath(id)+'/followers/'+encodeURIComponent(talk),'DELETE',undefined,true),
    offers:()=>request<{on:boolean}>('/offers'),
    setOffers:(on:boolean)=>request<{on:boolean}>('/offers','POST',{on},true),
    speechModel: (signal?: AbortSignal) => request<SpeechModel>('/speech-model', 'GET', undefined, false, signal),
    installSpeechModel: (locale: SpeechLocale, target: string) =>
      request<SpeechModel>('/speech-model', 'POST', { locale, target, accepted: true }, true),
    releaseSpeechReservation: (locale: SpeechLocale, selected: SpeechLocale, target: string) =>
      request<{released: SpeechLocale}>('/speech-model/release', 'POST', { locale, selected, target, accepted: true }, true),
    pushState: () => request<{ key: string; devices: PushDevice[] }>('/push'),
    addPushDevice: (subscription: PushSubscriptionJSON, name: string, locale: AppLocale = getAppLocale(), expected_id?: string) => request<{ device: PushDevice }>('/push/devices', 'POST', { subscription, name, locale, expected_id }),
    removePushDevice: (id: string) => request<{ ok: true }>('/push/devices/' + encodeURIComponent(id), 'DELETE'),
    testPush: (id?: string) => request<{ sent: number }>('/push/test', 'POST', { id }),
    room:(id:string)=>request<RoomState>(flowPath(id)+'/room'),
    stopRoom:(id:string)=>request<RoomState>(flowPath(id)+'/room','DELETE'),
    enableRoom,
    startSharing: enableRoom,
    endSharing: () => request<{ok:true;}>('/sharing','DELETE'),
    issueMember:(id:string,name:string)=>request<{token:string}>(flowPath(id)+'/room/members','POST',{name}),
    revokeMember:(id:string,member:string)=>request<{ok:true}>(flowPath(id)+'/room/members/'+encodeURIComponent(member),'DELETE'),
    chat:(id:string,before?:number)=>request<{messages:ChatMessage[];more:boolean}>(flowPath(id)+'/room/chat'+(before?'?before='+before:'')),
    sendChat:(id:string,body:string)=>request<{message:ChatMessage}>(flowPath(id)+'/room/chat','POST',{body}),
    askRoom:(id:string,messageId:string,agent:RoomAgent,threadId?:string)=>
      request<void>(flowPath(id)+'/room/ask','POST',{messageId,agent,threadId}),
    projectRules: (path:string,harness:'codex'|'claude',session?:string) =>
      request<import('../../server/src/project-rules.types.ts').ProjectRules>('/projects/rules?'+
        new URLSearchParams({path,harness,...(session?{session}:{})}),'GET',undefined,true),
    saveRecap: (path:string,entry: Omit<import('@aflow/core').RecapEntry,'id'|'rev'> & { id?:string; rev?:number }) =>
      request<{entry:import('@aflow/core').RecapEntry}>('/recap','POST',{path,entry},true),
    machines:()=>request<MachinesReply>('/machines','GET',undefined,true).catch(error=>{
      if(error instanceof ApiError && error.status===404)return {machines:[],boards:{}};
      throw error;
    }),
    renameMachine:(id:string,name:string)=>request<{machine:MachineView}>(machinePath(id),'POST',{name},true),
    removeMachine:(id:string)=>request<{ok:true}>(machinePath(id),'DELETE',undefined,true),
    setPlace:(flowId:string,machine:string)=>request<unknown>(flowPath(flowId)+'/place','POST',{machine},true),
    catalog:(machine?:string)=>request<{candidates:ProjectCandidate[];warnings:string[]}>('/projects/catalog'+machineQuery(machine),'GET',undefined,true),
    connectProject:(path:string,name?:string,board?:{title:string;mode:FlowMode;starter?:string},machine?:string)=>
      request<{flow:Flow;created:boolean}>('/projects/connect','POST',{path,name,board,...onMachine(machine)},true),
    chooseFolder:(machine?:string)=>request<{path:string|null}>('/projects/folder','POST',onMachine(machine),true),
    projects:()=>request<ProjectsResponse>('/projects','GET',undefined,true),
    shelf:()=>request<BoardShelf>('/shelf','GET',undefined,true),
    editShelf:(body:ShelfCommand)=>request<{shelf:BoardShelf;created?:string}>('/shelf','POST',body,true),
    search:(q:string)=>request<{boards:BoardHit[];more:boolean}>('/search?'+new URLSearchParams({q}),'GET',undefined,true),
    assignProject:(flow_id:string,path:string|null,primary:boolean,machine?:string)=>request<ProjectsResponse>('/projects','POST',{flow_id,path,primary,...onMachine(machine)},true),
    createFlow: (title: string, mode?: FlowMode, starter?:string) => request<{ doc: FlowDoc }>('/flows', 'POST', { title, mode, starter }),
    assistantList: (id: string) => request<{ messages: AssistantMessage[]; busy: boolean }>(flowPath(id) + '/assistant'),
    assistantSend: async (id: string, body: { body: string; focus?: AssistantFocusRequest; require_empty?: boolean; intent: AssistantMessage['intent']; agent?: NonNullable<AssistantMessage['agent']>; answers?: Record<string, string>; model?: string; effort?: string }) => {
      if (body.agent === undefined) {
        // A new default can be queued while this question waits for the current write.
        while (latestSettingsWrite) {
          const save = latestSettingsWrite;
          try {
            await save;
          } catch (error) {
            if (save === latestSettingsWrite) throw error;
          }
          if (save === latestSettingsWrite) break;
        }
      }
      return request<{ messages: AssistantMessage[] }>(flowPath(id) + '/assistant', 'POST', body, true);
    },
    assistantApply: (id: string, message: string, proposal_id: string, op_indexes?: number[], confirmed_execution?:number[]) =>
      request<{ message: AssistantMessage }>(flowPath(id) + '/assistant/' + encodeURIComponent(message) + '/apply', 'POST', { proposal_id, op_indexes, confirmed_execution }, true),
    assistantReject: (id: string, message: string) =>
      request<{ message: AssistantMessage }>(flowPath(id) + '/assistant/' + encodeURIComponent(message) + '/reject', 'POST', {}, true),
    assistantCancel: (id: string) => request<{ messages: AssistantMessage[] }>(flowPath(id) + '/assistant/cancel', 'POST', {}),
    models: (machine?:string) => harnessList<ModelCatalog>('/models'+machineQuery(machine)),
    skills: (machine?:string) => harnessList<{ skills: SkillInfo[] }>('/skills'+machineQuery(machine)),
    // Workspace changes remount SettingsMenu but keep this API client and its write order.
    picture, file, sendFile, pdf,
    update: () => request<UpdateState>('/update', 'GET', undefined, true),
    checkUpdate: () => request<UpdateState>('/update/check', 'POST', {}, true),
    restartForUpdate: (commit: string, stop_runs: boolean) => request<UpdateState>('/update/restart', 'POST', { commit, stop_runs }, true),
    star: () => request<import('@aflow/core').StarAsked>('/star', 'GET', undefined, true),
    answerStar: (answer: import('@aflow/core').StarAnswer) => request<import('@aflow/core').StarReply>('/star', 'POST', { answer }, true),
    engines: () => request<{ grok: { installed: boolean; ready: boolean } }>('/engines'),
    connections: (again = false) => request<import('@aflow/core').Connections>('/connections' + (again ? '?again=1' : ''), 'GET', undefined, true),
    connectTools: (agent: 'codex' | 'claude' | 'grok') => request<import('@aflow/core').Connections>('/connections', 'POST', { agent }, true),
    itemHistory: (id: string, item: string) => request<import('@aflow/core').ItemHistory>(flowPath(id) + '/history/' + encodeURIComponent(item)),
    getSettings: () => settingsWrites.then(() => request<Settings>('/settings')),
    putSettings: (body: Partial<Settings>) => {
      const save = settingsWrites.then(() => request<Settings>('/settings', 'PUT', body, true));
      if (body.assistant) latestSettingsWrite = save;
      settingsWrites = save.then(() => {}, () => {});
      return save;
    },
    assistantClear: (id: string) => request<{ ok: true }>(flowPath(id) + '/assistant/clear', 'POST', {}, true),
    getFlow: (id: string) => request<{ doc: FlowDoc; threads: Thread[]; lint: LintResult }>(flowPath(id)),
    /** withFlow: a board that is not linked there yet comes along too. */
    boardLinks: (id: string, withFlow?: string) => request<LinkReply>(flowPath(id) + '/links' + (withFlow ? '?' + new URLSearchParams({ with: withFlow }) : '')),
    deleteFlow: (id: string) => request<{ ok: true }>(flowPath(id), 'DELETE', undefined, true),
    nodeAdd: (body: NodeAddRequest) => request<NodeAddResult>('/node-add', 'POST', body, true),
    getOplog: (id: string, since: number) =>
      request<{ entries: { rev: number; actor: string; ops: Op[]; ts: string }[] }>(flowPath(id) + '/oplog?since=' + since),
    createThread: (id: string, body: {
      target_type: TargetType; target_id: string | null; anchor?: ThreadAnchor; body: string; assignee?: string; base_rev?:number;
    }) => request<{ thread: Thread }>(flowPath(id) + '/threads', 'POST', body),
    reply: (id: string, body: string) => request<{ thread: Thread }>(threadPath(id) + '/messages', 'POST', { body }),
    accept: (id: string, proposal_id: string, op_indexes?: number[], confirmed_execution?: number[],reviewed_rev?:number) =>
      request<{ thread: Thread; rev: number }>(threadPath(id) + '/accept', 'POST', { proposal_id, op_indexes, confirmed_execution, reviewed_rev }, true),
    reject: (id: string, proposal_id: string, reason?: string) =>
      request<{ thread: Thread }>(threadPath(id) + '/reject', 'POST', { proposal_id, reason }, true),
    resolve: (id: string) => request<{ thread: Thread }>(threadPath(id) + '/resolve', 'POST', undefined, true),
    listAutomations: () => request<{automations:AutomationView[]}>('/automations'),
    getAutomation: (id:string) => request<AutomationDetail>(automationPath(id)),
    createAutomation: (body:Pick<Automation,'flow_id'|'trigger'> & {zone?:string} & AutomationChanges) => request<{automation:AutomationView}>('/automations','POST',body),
    changeAutomation: (id:string,body:AutomationChanges & {previous?:AutomationChanges}) => request<{automation:AutomationView}>(automationPath(id),'POST',body),
    deleteAutomation: (id:string) => request<{ok:true}>(automationPath(id),'DELETE'),
    runAutomation: (id:string,again?:number) => request<{automation:AutomationView}>(automationPath(id)+'/run','POST',{again}),
    stopAutomation: (id:string,run_id:string) => request<{automation:AutomationView}>(automationPath(id)+'/stop','POST',{run_id}),
    allowAutomation: (id:string,node_id:string,hash:string|undefined,allow:boolean,shown?:ShownCommand) => request<AutomationDetail>(automationPath(id)+'/allow','POST',{node_id,hash,allow},true,undefined,undefined,shown),
    listRuns: (id: string) => request<{ runs: Run[] }>(flowPath(id) + '/runs'),
    /** agents: whose steps begin with the run. */
    startRun: (id: string, inputs: Record<string, unknown>, expected_rev?: number, expected_links?: LinkVersions, agents?: AgentName[]) =>
      request<{ run: RunDetail }>(flowPath(id) + '/runs', 'POST', { inputs, expected_rev, expected_links, agents }, !!agents),
    getRun: (id: string) => request<{ run: RunDetail }>(runPath(id)),
    nextStep: (id: string, agent?: AgentName) =>
      request<{ packet: StepPacket } | { packet: null; status: Run['status']; waiting: { node_id: string; status: StepStatus; reason?: string }[] }>(
        runPath(id) + '/next', 'POST', { agent },
      ),
    submitStep: (run: string, node: string, body: {
      lease_token: string; submission_id: string; output?: unknown; outcome?: string; error?: string;
    }) => request<{ accepted: boolean; reason?: string; run: RunDetail }>(stepPath(run, node) + '/submit', 'POST', body),
    listTrustedCommands: (id: string) =>
      request<{ trusted: TrustedCommand[] }>(flowPath(id) + '/trusted', 'GET', undefined, true),
    revokeTrustedCommand: (command: TrustedCommand) =>
      request<{ ok: true }>(flowPath(command.flow_id) + '/trusted/' + encodeURIComponent(command.node_id) + '/' + command.command_hash,
        'DELETE', undefined, true),
    decide: (run: string, node: string, decision: 'approved' | 'rejected', args_hash: string, visit: number, always_allow?: boolean, note?: string, command?: CommandInvocation) =>
      request<{ run: RunDetail }>(runPath(run) + '/approvals/' + encodeURIComponent(node) + '/decide', 'POST',
        { decision, args_hash, visit, always_allow, note }, true, undefined, undefined, shownCommand(args_hash,command)),
    confirm: (run: string, node: string, result: 'done' | 'failed', visit: number, note?: string) =>
      request<{ run: RunDetail }>(stepPath(run, node) + '/confirm', 'POST', { result, visit, note }, true),
    /** A question about Anthill itself. Nothing of a board goes with it. */
    askHelp: (question: string, before: import('@aflow/core').HelpTurn[], signal?: AbortSignal) => request<import('@aflow/core').HelpAnswer>('/help', 'POST', { question, before }, true, signal),
    polishGoal: (id: string, goal: string, signal?: AbortSignal) => request<import('@aflow/core').PolishedGoal>(flowPath(id) + '/plan', 'POST', { action: 'polish', goal }, true, signal),
    outline: <T,>(id: string, body: Record<string, unknown>, signal?: AbortSignal, locale?: AppLocale) => request<T>(flowPath(id) + '/outline', 'POST', body, true, signal, locale),
    planFlow: (id: string, goal: string, ids?: string[], signal?: AbortSignal) => request<import('@aflow/core').FlowPlan>(flowPath(id) + '/plan', 'POST', { action: 'plan', goal, ids }, true, signal),
    cancelRun: (id: string) => request<{ run: RunDetail }>(runPath(id) + '/cancel', 'POST', undefined, true),
    autoRun: (id: string, agents: AgentName[]) =>
      request<{ started: true }>(runPath(id) + '/auto', 'POST', { agents }, true),
  };
}

export type Api = ReturnType<typeof makeApi>;
