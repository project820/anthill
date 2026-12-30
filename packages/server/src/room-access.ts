import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import {isWork, changesExecution, type FlowDoc } from '@aflow/core';
import type { Account, Op, RoomMember, RoomState, RoomAgent, ThreadMessage } from '@aflow/core';
import type { Accounts } from './accounts.ts';
import type { Store } from './store.ts';
import { ApiError, text } from './errors.ts';

const owner = {id:'owner',name:'소유자'};
const agents:RoomAgent[]=['Codex','Claude','Grok'];
const digest=(key:string)=>createHash('sha256').update(key).digest('hex');
const denied=()=>new ApiError(403,'이 보드의 유효한 참여 키가 필요합니다.');
/** The one refusal for everything that only the owner does. */
export const ownerOnly=()=>new ApiError(403,'이 Anthill의 주인만 할 수 있습니다.');
/** session: which login it is, to end what hangs on it. */
export type Principal = {role:'owner'|'local'; account?:Account; session?:string;} | {role:'editor'; member:RoomMember; flow:string;};

export class RoomAccess {
  locked:boolean;
  constructor(private store:Store, private secret:Buffer, private accounts?:Accounts) {
    this.locked=store.rooms.locked();
  }

  /** screen: a window of the app asks, and that shows boards only to somebody who signed in. */
  authenticate(value:unknown, editorOnly=false, screen=false):Principal {
    const key=typeof value==='string'?value:'';
    const bytes=Buffer.from(key);
    if(!editorOnly && bytes.length===this.secret.length && timingSafeEqual(bytes,this.secret))return {role:'owner'};
    if(!editorOnly && !key.startsWith('edit_')){
      const signed=key.startsWith('s_')?this.accounts?.of(key):undefined;
      if(signed?.account.owner)return {role:'owner',...signed};
      if(!signed && screen)throw new ApiError(401,'로그인이 필요합니다.');
      if(!this.locked)return {role:'local',...signed};
    }
    const row=this.store.rooms.member(digest(key));
    if(!row)throw denied();
    return {role:'editor',member:{id:row.id,name:row.name},flow:row.flow_id};
  }

  // All editor routes are opt-in. Never infer a flow from the active project or another window.
  authorize(user:Principal,method:string,path:string,params:string[],body:Record<string,unknown>,query:URLSearchParams) {
    if(user.role!=='editor')return;
    const [id]=params;
    if(method==='GET' && path==='/flows')return;
    if(method==='GET' && path==='/presence' && query.get('flow_id')===user.flow)return;
    if(id===user.flow){
      if(method==='GET' && /^\/flows\/[^/]+(?:\/(?:lint|oplog|threads|room|room\/chat|files\/[a-f0-9]{64}|history\/[^/]+))?$/.test(path))return;
      if(method==='POST' && /^\/flows\/[^/]+\/(?:ops|threads|room\/chat)$/.test(path))return;
    }
    if(method==='POST' && /^\/threads\/[^/]+\/messages$/.test(path) && this.store.thread(id)?.flow_id===user.flow)return;
    if(method==='POST' && ['/quick-edit','/node-add'].includes(path) && !body.project && !body.agent && body.flow_id===user.flow){
      if(body.base_rev===undefined)throw new ApiError(400,'base_rev가 필요합니다. board_sync로 최신 판본을 읽고 그 번호를 함께 보내세요.');
      return;
    }
    throw denied();
  }

  actor(user:Principal, fallback:string) {
    if(user.role==='editor')return user.member.name;
    return this.locked ? owner.name : fallback;
  }

  state(flow:string,user:Principal):RoomState {
    if(user.role==='local')throw denied();
    const enabled=this.store.rooms.enabled(flow);
    return {enabled,locked:this.locked,paused:this.store.rooms.paused(flow),owner:user.role==='owner', self:user.role==='editor'?user.member:owner,
      members:[owner,...this.store.rooms.list(flow)]};
  }

  enable(flow:string) {
    this.store.transaction(()=>this.store.rooms.enable(flow));
    this.locked=true;
  }

  issue(flow:string,value:unknown) {
    if(!this.store.rooms.enabled(flow))throw new ApiError(409,'먼저 협업을 켜세요.');
    const name=text(value,'name').trim().normalize('NFC');
    if(!/^[\p{L}\p{N}_-][\p{L}\p{M}\p{N}_-]{0,23}$/u.test(name) || /^(소유자|나|owner|agent|manual|codex|claude|grok|agy|antigravity)$/i.test(name))
      throw new ApiError(400,'예약어를 제외한 문자, 숫자, 밑줄, 붙임표로 24자 이내의 이름을 입력하세요.');
    const token='edit_'+randomBytes(32).toString('base64url');
    const member={id:randomUUID(),name};
    if(!this.store.transaction(()=>this.store.rooms.issue(flow,member,digest(token))))throw new ApiError(409,'이미 사용한 이름입니다. 다른 이름을 입력하세요.');
    return {member,token};
  }
}

export function localRoom(): RoomState {
  const self = { ...owner };
  return { enabled: true, local: true, locked: false, owner: true, self, members: [self] };
}

export function isLocalDiscussion(store: Store, desktop: boolean) {
  return desktop === true && !store.rooms.locked();
}

export function attribution(store:Store,flow:string,actor:string,body:string,local=false):Partial<ThreadMessage> {
  if(!local && !store.rooms.enabled(flow))return {};
  const members=local?[owner]:[owner,...store.rooms.list(flow)];
  const authorId=local?owner.id:members.find(m=>m.name===actor)?.id;
  if(!authorId)throw denied();
  if(body.length>4000)throw new ApiError(400,'메시지는 4,000자까지 입력할 수 있습니다.');
  const tags=new Set([...body.normalize('NFC').matchAll(/(?:^|[^\p{L}\p{M}\p{N}_@-])@([\p{L}\p{M}\p{N}_-]+)/gu)].map(m=>m[1].toLowerCase()));
  return {...(local && {author:owner.name}),authorId,mentions:members.filter(m=>tags.has(m.name.toLowerCase())).map(m=>m.id),
    // Somebody invited under this name before it was an agent's is the one who is meant.
    agents:agents.filter(agent=>tags.has(agent.toLowerCase())&&!members.some(m=>m.name.toLowerCase()===agent.toLowerCase()))};
}

// The ledger and editor guard must agree on layout-only edits, including batch effects.
export function brainLayoutOnly(fields:string[]){
  return fields.every(k=>['x','y','w','h','pinned','fixed','order','style','color','collapsed','room'].includes(k));
}

// Editing a board never grants access to change the execution policy of a workflow.
export function checkEditorOps(ops:Op[],doc:FlowDoc,store:Store,linkedWork=()=>false) {
  const linked = new Set(doc.nodes.filter(node => node.link).map(node => node.id));
  if (ops.some(op => op.op === 'node.add' && 'link' in op.node || op.op === 'node.update' && 'link' in op.set ||
      op.op === 'node.delete' && linked.has(op.id)))
    throw new ApiError(403,'보드 링크는 이 Anthill의 주인만 추가하거나 바꿀 수 있습니다.');
  // Editors use the ordinary canvas. Never serialize the owner's private ledger.
  if(doc.flow.brainstorm){
    const changedNodes=new Set<string>(),changedEdges=new Set<string>();
    const pathChanges=new Set<string>(),deleted=new Set<string>();
    let renamed=false;
    for(const op of ops){
      if(op.op==='flow.update' && 'title' in op.set)renamed=true;
      if(op.op==='node.delete')deleted.add(op.id);
      if(op.op==='node.delete'||(op.op==='node.update' && ('title' in op.set||'parent' in op.set)))
        pathChanges.add(op.id);
      if(op.op==='node.delete'||(op.op==='node.update' && !brainLayoutOnly(Object.keys(op.set))))
        changedNodes.add(op.id);
      if(op.op==='edge.delete'||(op.op==='edge.update' && !brainLayoutOnly(Object.keys(op.set))))
        changedEdges.add(op.id);
    }
    if(renamed || changedNodes.size || changedEdges.size){
      const nodes=new Map(doc.nodes.map(n=>[n.id,n]));
      const protectedNode=(id:string)=>changedNodes.has(id)||deleted.has(nodes.get(id)?.group??'');
      const rejectSource=()=>{throw new ApiError(409,'원문 연결을 유지하려면 직접 추가한 항목을 선택하세요.');};
      for(const turn of store.setting(`brain:${doc.flow.id}`)?.turns??[]){
        if(!turn.outline || turn.outline.undone)continue;
        if(renamed || protectedNode(turn.targetId) ||
          turn.outline.parts.some(p=>protectedNode(p.nodeId)||changedEdges.has(p.edgeId)))rejectSource();
        // Changing the anchor's ancestry also invalidates its source in changesSince.
        const seen=new Set<string>();
        let parent=nodes.get(turn.targetId)?.parent;
        while(parent&&!seen.has(parent)){
          if(pathChanges.has(parent))rejectSource();
          seen.add(parent);
          parent=nodes.get(parent)?.parent;
        }
      }
    }
  }
  const restricted=['run','effects','agent','tools_allow','tools_deny','skills','model','effort','gate','rule','output_schema','makes','each','part','files','control','show','retry_max','timeout_s','max_visits','outcomes','savedOutputConditions','promptResult','join'];
  // A drawing with work in it runs as drawn, so guests may not change what it does.
  const execution=doc.flow.mode!=='concept'||doc.nodes.some(isWork)||linked.size>0&&linkedWork();
  const nodes=new Map(doc.nodes.map(n=>[n.id,n.kind]));
  const reject=()=>{throw new ApiError(403,'실행 설정과 실행 경로는 이 Anthill의 주인만 바꿀 수 있습니다.');};
  for(const op of ops){
    if(op.op==='flow.update' && ('boardMaps' in op.set||changesExecution(op)))reject();
    if(execution){
      if(op.op==='node.update'){
        if('title' in op.set && !['draft','note','start','end','group'].includes(nodes.get(op.id)??''))reject();
        if('body' in op.set && !['draft','note'].includes(nodes.get(op.id)??''))reject();
        if('group' in op.set || 'kind' in op.set || 'answer' in op.set)reject();
      }else if(changesExecution(op))reject();
      if(op.op==='edge.update' && ('source_port' in op.set||'target_port' in op.set))reject();
    }
    if(op.op==='node.delete')nodes.delete(op.id);
    if(op.op!=='node.add' && op.op!=='node.update')continue;
    const data=op.op==='node.add'?op.node:op.set;
    // The module shortcut emits node.add then node.update in the same atomic batch.
    // On a drawing without work a socket is only a name and a meaning, which editors may write.
    const id=op.op==='node.add'?op.node.id:op.id;
    const kind=data.kind??nodes.get(id);
    // Leaving a group requires the explicit dissolve operation, which also restores its edges.
    if(nodes.get(id)==='group' && kind!=='group')reject();
    if(data.kind!==undefined)nodes.set(id,data.kind);
    for(const side of ['inputs','outputs'] as const){
      if(!(side in data))continue;
      // Undoing the first socket sends null, which means the same as an empty list.
      const ports=op.op==='node.update'&&data[side]===null?[]:data[side];
      if(execution || !['group','draft',undefined].includes(kind) || !Array.isArray(ports) ||
        ports.some(port=>!port || typeof port.id!=='string' || typeof port.label!=='string' ||
          (port.labelLiteral !== undefined && typeof port.labelLiteral !== 'boolean') ||
          Object.keys(port).some(key=>!['id','label','labelLiteral','description'].includes(key))))reject();
    }
    if(restricted.some(k=>k in data) || (data.kind!==undefined && !['draft','group','note'].includes(data.kind)))reject();
  }
}
