import {createHash,randomUUID} from 'node:crypto';
import {
  readIdeaSources,sourceTitle,candidate,content,decisionState,evidence,history,isAppLocale,isOrder,isRelease,issueText,keyOf,pointItem,
  quotation,reviewStatus,tr,type AppLocale,type BoardEvidence,type Entry,type FlowDoc,type LabState,type Ledger,type Point,
} from '@aflow/core';
import {ApiError,object,text} from './errors.ts';
import type {Store} from './store.ts';
import type {Editing} from './editing.ts';
import {requestLocale} from './language.ts';
import {authorText} from './author-language.ts';

const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const conflict=(message:string):never=>{throw new ApiError(409,authorText(message));};
const ruleText=(edition:string)=>edition==='지침 1판'?'견적 비교 시 운송비 포함 여부를 표시한다.':'운송비가 미정이면 순위도 미정으로 둔다.';
// Unmarked ledgers predate production support and belong to the simulator.
type AuthoredEntry=Entry & {locale?:AppLocale};
type StoredLedger=Ledger & {production?:true};
function read(store:Store,id:string,lab:boolean,writing=false):Ledger{
  const saved:StoredLedger|undefined=store.setting(`lab:${id}` as const);
  if(saved){
    const {production,...ledger}=saved;
    if(lab ? !production : production===true)return ledger;
    if(writing)conflict('실험실과 운영 보드는 같은 판단 기록을 공유할 수 없습니다.');
  }
  return {entries:[],rev:0,revision:0,currentRule:lab?'지침 1판':''};
}
function adoptedState(store:Store,doc:FlowDoc,rows:Entry[],denied:Set<string>){
  const selected=new Map<string,Entry>();
  for(const row of rows)if(row.source){
    const key=JSON.stringify([row.target.id,row.source.flowId,row.source.nodeId]);
    if(row.kind==='adopt'||row.kind==='undo')selected.set(key,row);
  }
  if(!selected.size)return [];
  return [...selected.values()].map(row=>{
    // Keep the undo in the fingerprint so a dependent decision cannot silently become valid again.
    if(row.kind==='undo')return {id:row.id,valid:true};
    const source=row.source!;
    const access=rows.findLast(e=>e.kind==='access'&&e.source?.flowId===source.flowId)?.id;
    const current=denied.has(source.flowId)?undefined:store.referenceTitle(source.flowId,source.nodeId)?.title;
    const item=pointItem(doc,row.target);
    const attached=item&&'body' in item&&readIdeaSources(item.body).some(r=>r.flowId===source.flowId&&r.nodeId===source.nodeId);
    const changed=store.oplog(source.flowId,source.rev).findLast(log=>log.ops.some(op=>
      op.op==='node.delete'&&op.id===source.nodeId||op.op==='node.update'&&op.id===source.nodeId&&'title' in op.set));
    return {id:row.id,access,changed:changed?.rev,valid:!!attached&&current!==undefined&&sourceTitle(current)===source.title&&!changed};
  });
}
// An edge may no longer be in the current dependency graph. Remember when it
// entered a node's evidence, even if it was later deleted, redirected or demoted.
function incomingChanges(doc:FlowDoc,logs:ReturnType<Store['oplog']>){
  const revisions=new Map<string|undefined,number>();
  // Initial edges can predate the log. Use the surviving endpoint/relation for
  // fields never set by a patch, and replace both fields on every edge.add.
  type Link={target?:string;relation?:FlowDoc['edges'][number]['relation']|null};
  const edges=new Map<string,Link>(doc.edges.map(({id,target,relation})=>[id,{target,relation}]));
  for(const {rev,ops} of logs)for(const op of ops){
    if(op.op==='edge.delete'){edges.delete(op.id);continue;}
    if(op.op!=='edge.add'&&op.op!=='edge.update')continue;
    if(op.op==='edge.update'&&!('target' in op.set||'relation' in op.set))continue;
    const id=op.op==='edge.add'?op.edge.id:op.id;
    const next:Link=op.op==='edge.add'?{target:op.edge.target,relation:op.edge.relation}:{...edges.get(id),...op.set};
    edges.set(id,next);
    // A deleted initial edge can leave only a partial patch. An unknown target
    // requires board-wide rechecking, but explicit free/reference edges never do.
    const {target,relation}=next;
    if(!('relation' in next)||(relation&&relation!=='자유'&&relation!=='참고'))revisions.set(target,rev);
  }
  return revisions;
}
function basis(store:Store,doc:FlowDoc,p:Point,entries:Entry[],lab:boolean,denied:Set<string>,logs=store.oplog(doc.flow.id,0,true),incoming=incomingChanges(doc,logs)){
  const {items,summary}=evidence(doc,p,lab);
  const ids=new Set(items.map(item=>('title' in item?'node:':'edge:')+item.id));
  const cosmetic=new Set(['x','y','w','h','color','style','collapsed','order','pinned','fixed','parent']);
  // Include the last relevant mutation, so deleting and recreating an identical object cannot revive approval.
  const changed=logs.findLast(row=>row.ops.some(op=>{
    if(op.op==='flow.update')return 'mode' in op.set || 'edge_types' in op.set;
    const id='id' in op?op.id:op.op==='node.add'?op.node.id:op.edge.id;
    return ids.has(op.op.split('.')[0]+':'+id)&&(!('set' in op)||Object.keys(op.set).some(k=>!cosmetic.has(k)));
  })||row.effects?.some(e=>ids.has(e.kind+':'+e.id)&&(!e.fields||e.fields.some(k=>!cosmetic.has(k)))));
  const related=lab?history(entries,p):entries.filter(e=>e.source&&ids.has(keyOf(e.target)));
  const adopted=adoptedState(store,doc,related,denied);
  let revision=Math.max(changed?.rev??0,incoming.get(undefined)??0)||undefined;
  for(const item of items)if('title' in item){
    const arrival=incoming.get(item.id);
    if(arrival!==undefined&&arrival>(revision??0))revision=arrival;
  }
  const stamp=digest([doc.flow.id,p,revision,items.map(content),adopted,lab&&isOrder(doc,p)?quotation(doc):null]);
  return {stamp,items,summary,adopted};
}
// A summary captures what was visible when recorded. Translate the product wording
// around the snapshot, while keeping titles, labels, descriptions and body excerpts as supplied.
function recordedSummary(doc:FlowDoc,p:Point,lab:boolean,items:ReturnType<typeof evidence>['items'],original:string){
  const locale=requestLocale();
  if(locale==='ko')return original;
  if(lab&&isOrder(doc,p)){
    const q=quotation(doc);
    const amount=(value:number|null)=>value===null?tr(locale,'미정'):tr(locale,'{0}만 원',value.toLocaleString('ko-KR'));
    return tr(locale,'운송비 {0} · {1} · {2}',tr(locale,q.term),tr(locale,'A사 {0} · B사 {1}',amount(q.a),amount(q.b)),tr(locale,q.result));
  }
  const excerpt=(value:string)=>lab||!value?value:sourceTitle(value);
  const context=items.map(i=>'title' in i?[excerpt(i.title),excerpt(i.body.split('<!-- anthill:source')[0].trim().slice(0,160))]
    .filter(Boolean).join(' · '):i.label?excerpt(i.label):tr(locale,i.relation||'자유')).join(' ← ');
  const descriptions=items.flatMap(i=>'source' in i&&i.description?[excerpt(i.description.slice(0,150))]:[]);
  return descriptions.length?tr(locale,'{0} · 선 의미 {1}',context,descriptions.join(' / ')):context;
}
function references(ledger:Ledger){
  const denied=new Set<string>();
  for(const entry of ledger.entries)if(entry.kind==='access'&&entry.source){
    const id=entry.source.flowId;
    if(entry.value==='제한')denied.add(id);else denied.delete(id);
  }
  return [...denied];
}
export function deniedBoards(store:Store){
  return new Set(store.evidenceBoards().flatMap(f=>references(read(store,f.id,true))));
}
const snapshots=new WeakMap<Store,{stamp:string;lab:boolean;locale:AppLocale;state:LabState}>();
export function labState(store:Store,lab=false):LabState{
  const stamp=store.changeStamp(),locale=requestLocale();
  const saved=snapshots.get(store);
  if(saved?.stamp===stamp&&saved.lab===lab&&saved.locale===locale)return saved.state;
  const denied=lab?deniedBoards(store):new Set<string>();
  const boards:Record<string,BoardEvidence>=Object.create(null);
  for(const flow of store.evidenceBoards()){
    if(denied.has(flow.id))continue;
    const ledger=read(store,flow.id,lab);
    const board:BoardEvidence={...ledger,rev:flow.rev,versions:{},queue:[],restricted:references(ledger)};
    board.entries=ledger.entries.map(e=>e.source&&denied.has(e.source.flowId)&&e.kind==='adopt'?
      {...e,value:'접근 제한',source:{...e.source,title:''}}:e);
    boards[flow.id]=board;
    if(!ledger.entries.length)continue;
    const doc=store.doc(flow.id)!,logs=store.oplog(flow.id,0,true);
    const incoming=incomingChanges(doc,logs);
    for(const entry of ledger.entries){
      const p=entry.target,key=keyOf(p);
      if(board.versions[key])continue;
      const rows=history(ledger.entries,p);
      const {stamp:current,items}=basis(store,doc,p,ledger.entries,lab,denied,logs,incoming);
      board.versions[key]=current;
      const status=decisionState(rows,current);
      const item=pointItem(doc,p);
      if(status==='미요청'||status==='승인'||!item)continue;
      const request=rows.findLast(e=>e.kind==='request');
      const name='title' in item?sourceTitle(item.title):item.label?sourceTitle(item.label):tr(locale,'연결선');
      const label=lab&&isOrder(doc,p)?tr(locale,'운송비를 반영해도 A사를 선택할까요?'):lab&&isRelease(doc,p)?
        tr(locale,'배포 검사 결과를 확인할까요?'):request?.reason||tr(locale,'{0}을 다시 확인할까요?',name);
      const signal=rows.findLast(e=>['request','approve','defer','check','skip','exception','adopt','undo'].includes(e.kind)||
        e.kind==='review'&&e.value!=='배정');
      const sources=items.filter(i=>'title' in i&&(p.type!=='node'||i.id!==p.id));
      const approvedRev=rows.findLast(e=>e.kind==='approve')?.rev??flow.rev;
      const changed=logs.filter(row=>row.rev>approvedRev)
        .flatMap(row=>row.ops).findLast(op=>op.op==='node.update'&&sources.some(n=>n.id===op.id)&&('body' in op.set||'title' in op.set));
      const cause=changed?.op==='node.update'?doc.nodes.find(n=>n.id===changed.id):undefined;
      board.queue.push({flowId:flow.id,target:p,label,status,key:current+':'+signal?.id,
        ...(cause?{cause:{id:cause.id,title:sourceTitle(cause.title)}}:{})});
    }
  }
  const state={boards,queue:Object.values(boards).flatMap(b=>b.queue)};
  snapshots.set(store,{stamp,lab,locale,state});
  return state;
}

// Local receiver only. Its receipt describes the exact packet consumed here, never an external model.
function receive(harness:string,session:string,edition:string,scope:string,thread?:string,context?:string){
  const path=harness==='Codex'?'AGENTS.md':'CLAUDE.md';
  const packet={path,edition,scope,...(scope==='본문'?{body:ruleText(edition)}:{}),context};
  const input=JSON.parse(JSON.stringify(packet));
  const receipt={session,call:randomUUID(),harness,path,edition,scope,
    bytes:Buffer.byteLength(input.body??''),observed:false,verified:false,thread};
  return receipt;
}
export class EvidenceLog {
  private timers=new Set<ReturnType<typeof setTimeout>>();
  constructor(private store:Store,private editing:Editing,private lab=false){
    if(!lab)return;
    for(const flow of store.evidenceBoards())for(const entry of read(store,flow.id,true).entries)
      if(entry.receipt?.thread&&!entry.receipt.observed)this.schedule(entry);
  }

  private schedule(entry:AuthoredEntry){
    const timer=setTimeout(()=>{
      this.timers.delete(timer);
      const {flowId:id,target:p}=entry;
      const ledger=read(this.store,id,true);
      const receipt=ledger.entries.find(e=>e.id===entry.id)?.receipt;
      if(!receipt?.thread||receipt.observed)return;
      const thread=this.store.thread(receipt.thread),doc=this.store.doc(id);
      if(!thread||!doc||thread.flow_id!==id||thread.target_type!==p.type||thread.target_id!==p.id)return;
      const item=pointItem(doc,p);
      const fresh=item&&basis(this.store,doc,p,ledger.entries,true,deniedBoards(this.store)).stamp===entry.version;
      const locale=isAppLocale(entry.locale)?entry.locale:'ko';
      const reply=thread.status==='orphaned'?tr(locale,'대상이 사라져 답변을 보류했습니다.'):!fresh?
        tr(locale,'요청 뒤 내용이 바뀌어 제안을 보류했습니다.'):tr(locale,'검토한 항목 · {0}',entry.summary.slice(0,180));
      const actor='가상 '+receipt.harness,body=tr(locale,'요청 r{0} · {1}',entry.rev,reply);
      try{
        if(!thread.messages.some(m=>m.author===actor&&m.body===body))this.editing.reply(thread.id,actor,body);
        if(fresh&&thread.status==='open'&&'source' in item)
          this.editing.propose(thread.id,actor,[{op:'edge.update',id:p.id,set:{description:
            [item.description,tr(locale,'확인할 조건 · {0}',entry.reason)].filter(Boolean).join('\n')}}],tr(locale,'요청한 조건을 선 설명에 남깁니다.'));
        receipt.observed=true;
        receipt.verified=!!fresh&&!!this.store.thread(thread.id)?.messages.some(m=>m.author===actor&&m.body===body);
      }catch{
        receipt.observed=true;receipt.verified=false;
      }
      // A receipt is observational. The store stamp invalidates the read cache without superseding a decision.
      receipt.processedAt=new Date().toISOString();
      this.store.setSetting(`lab:${id}` as const,ledger);
    },Math.max(0,Date.parse(entry.at)+2400-Date.now()));
    this.timers.add(timer);
  }
  close(){for(const timer of this.timers)clearTimeout(timer);this.timers.clear();}
  source(id:string,flowId:string,nodeId:string){
    if(this.lab&&deniedBoards(this.store).has(flowId))throw new ApiError(403,authorText('참조 접근 제한'));
    if(id===flowId)throw new ApiError(400,authorText('다른 보드를 선택하세요.'));
    const source=this.store.referenceTitle(flowId,nodeId);
    if(!source)throw new ApiError(404,authorText('원본 보드 삭제'));
    if(source.title===undefined)throw new ApiError(404,authorText('원본 노드 삭제'));
    return {flowId,nodeId,rev:source.rev,title:sourceTitle(source.title)};
  }
  record(id:string,actor:string,body:Record<string,unknown>){
    if(!this.lab&&(
      typeof body.kind!=='string'||!['request','approve','defer','adopt','undo'].includes(body.kind)||
      ['simulation','session','receipt','reviewer','scope','run'].some(key=>key in body)
    ))throw new ApiError(400,authorText('지원하지 않는 판단 요청입니다.'));
    const doc=this.editing.doc(id),ledger=read(this.store,id,this.lab,true);
    if(doc.flow.rev!==body.rev||ledger.revision!==body.revision)conflict('판본이 바뀌었습니다. 현재 내용과 이전 판단을 비교하고 다시 선택하세요.');
    const raw=object(body.target,'대상');
    if(raw.type!=='node'&&raw.type!=='edge')throw new ApiError(400,authorText('대상 종류를 확인하세요.'));
    const p:Point={type:raw.type,id:text(raw.id,'항목')};
    const item=pointItem(doc,p);
    if(body.kind==='access'&&body.value==='복구'){
      // Recovery remains available even if the originating node was removed while access was restricted.
      const ref=object(body.source,'참조');
      const last=ledger.entries.findLast(e=>e.kind==='access'&&e.source?.flowId===ref.flowId);
      if(!last||last.value!=='제한'||last.source?.nodeId!==ref.nodeId)conflict('현재 접근 제한을 확인하세요.');
      const restored:Entry={...last!,id:randomUUID(),actor,at:new Date().toISOString(),rev:doc.flow.rev,value:'복구',summary:authorText('가상 원본 열람 복구')};
      ledger.entries.push(restored);ledger.revision++;
      this.store.setSetting(`lab:${id}` as const,ledger);
      return restored;
    }
    if(!item)throw new ApiError(409,authorText('대상이 사라졌습니다.'));
    const rows=history(ledger.entries,p);
    const {stamp,summary,adopted,items}=basis(this.store,doc,p,ledger.entries,this.lab,this.lab?deniedBoards(this.store):new Set());
    if(body.version!==undefined&&stamp!==body.version)conflict('판단 근거가 변경됐습니다. 최신 내용을 확인하세요.');
    const current=rows.filter(e=>e.version===stamp);
    const value=typeof body.value==='string'?body.value.trim():'';
    const reason=typeof body.reason==='string'?body.reason.trim():'';
    if(reason.length>1000||value.length>200)throw new ApiError(400,authorText('입력이 너무 깁니다.'));
    const project=this.store.setting('projects')?.find(l=>l.flow_id===id)?.name;
    const entry:AuthoredEntry={id:randomUUID(),actor,at:new Date().toISOString(),rev:doc.flow.rev,kind:'request',
      project:project===undefined?authorText('미분류'):sourceTitle(project),flowId:id,target:p,
      version:stamp,reason,value,summary:recordedSummary(doc,p,this.lab,items,summary)};
    const requireValue=(choices:string[])=>{if(!choices.includes(value))throw new ApiError(400,authorText('선택지를 확인하세요.'));};
    const mustExplain=()=>{if(!reason)throw new ApiError(400,authorText('판단 이유를 적어 주세요.'));};
    switch(body.kind){
      case 'request':mustExplain();break;
      case 'defer':entry.kind='defer';break;
      case 'approve':{
        mustExplain();
        if(decisionState(rows,stamp)==='승인')conflict('이 판본은 이미 승인했습니다.');
        if(adopted.some(a=>!a.valid))conflict('채택한 원본이 달라졌거나 접근할 수 없습니다. 다시 채택하거나 취소하세요.');
        if(this.lab&&isRelease(doc,p))entry.simulation=true;
        if(this.lab&&isOrder(doc,p)){
          requireValue(['A사','B사']);
          const q=quotation(doc);
          if(!q.a||!q.b||!['basis','compare'].every((eid,i)=>doc.edges.some(e=>e.id===eid&&e.target===p.id&&
            e.source===['price','other'][i]&&e.relation==='근거')))conflict('비교 금액과 두 견적의 근거선을 먼저 확인하세요.');
        }
        if(this.lab&&isRelease(doc,p)&&!reviewStatus(current).ready)conflict('현재 검사 성공과 독립 검토 두 명의 통과가 필요합니다.');
        entry.kind='approve';break;
      }
      case 'review':case 'check':case 'exception':case 'skip':{
        if(!isRelease(doc,p))throw new ApiError(400,authorText('배포 검사 대상만 가능합니다.'));
        entry.kind=body.kind;
        if(body.kind==='skip')entry.value='생략';
        if(body.kind==='exception')entry.value='예외';
        if(body.kind==='review'){
          requireValue(['배정','통과','반려']);
          if(typeof body.reviewer!=='string'||!['검토자 1','검토자 2'].includes(body.reviewer))throw new ApiError(400,authorText('검토자를 확인하세요.'));
          entry.reviewer=body.reviewer;entry.simulation=true;
        }else if(body.kind==='check'){
          const build=doc.nodes.find(n=>n.id==='build');
          const valid=doc.edges.some(e=>e.source==='build'&&e.target==='test'&&e.relation==='의존');
          entry.value=valid&&build?.body==='검사 대상 A'&&build.title==='판본 A'?'성공':'실패';
          entry.reason='로컬 샘플 · 기준 입력 A 일치 검사';
        }else mustExplain();
        const visit=current.filter(e=>e.kind==='check').length+(body.kind==='check'?1:0);
        entry.run={id:'local-'+stamp.slice(0,12)+'-'+visit,step:'test',visit};
        break;
      }
      case 'rule':entry.kind='rule';ledger.currentRule=ledger.currentRule==='지침 1판'?'지침 2판':'지침 1판';entry.value=ledger.currentRule;break;
      case 'delivery':case 'comment':case 'ask':{
        requireValue(['Codex','Claude']);
        const session=text(body.session,'가상 세션');
        if(!['1','2','3'].includes(session))throw new ApiError(400,authorText('세션을 확인하세요.'));
        const sid=id+'·'+value+'·'+session;
        const prior=rows.findLast(e=>e.receipt?.session===sid&&e.kind==='delivery'&&!e.receipt.thread);
        if(body.kind==='comment'){
          if(!prior?.receipt)throw new ApiError(400,authorText('먼저 이 세션의 전달 범위를 확인하세요.'));
          if(rows.some(e=>e.kind==='comment'&&e.receipt?.call===prior.receipt?.call))conflict('같은 호출의 지적은 한 번만 셉니다.');
          entry.receipt=prior.receipt;entry.kind='comment';entry.reason=issueText;
        }else{
          entry.kind='delivery';
          const ask=body.kind==='ask';
          if(ask){mustExplain();entry.locale=requestLocale();}
          const scope=ask?'대상 발췌':body.scope==='본문'?'본문':'목록';
          const thread=ask?this.editing.createThread(id,actor,{target_type:p.type,target_id:p.id,body:reason,assignee:value}):undefined;
          entry.receipt=receive(value,sid,ledger.currentRule,scope,thread?.id,ask?entry.summary.slice(0,240):undefined);
        }
        break;
      }
      case 'suggestion':
        requireValue(['채택','보류','취소']);
        if(candidate(rows,issueText).length<2)conflict('서로 다른 세션의 지적이 두 건 필요합니다.');
        entry.kind='suggestion';entry.reason=reason||issueText;break;
      case 'access':case 'adopt':case 'undo':{
        if(p.type!=='node'||!('body' in item))throw new ApiError(400,authorText('참조 노드를 선택하세요.'));
        const source=object(body.source,'참조'),fid=text(source.flowId,'보드'),nid=text(source.nodeId,'원본');
        if(fid===id)throw new ApiError(400,authorText('다른 보드를 선택하세요.'));
        entry.kind=body.kind;
        const attached=readIdeaSources(item.body).some(r=>r.flowId===fid&&r.nodeId===nid);
        if(!attached&&body.kind!=='undo')
          throw new ApiError(409,authorText('현재 노드에 연결된 참조가 아닙니다.'));
        if(body.kind==='access'&&value==='제한'&&(deniedBoards(this.store).has(fid)||references(read(this.store,fid,true)).length))
          conflict('이미 제한했거나 접근 복구에 필요한 보드입니다.');
        entry.source={flowId:fid,nodeId:nid,title:'',rev:0};
        if(body.kind==='access'){requireValue(['제한']);break;}
        if(body.kind==='undo'){
          const last=rows.findLast(e=>e.source?.flowId===fid&&e.source.nodeId===nid&&(e.kind==='adopt'||e.kind==='undo'));
          if(last?.kind!=='adopt')conflict('취소할 채택본이 없습니다.');
          break;
        }
        const latest=this.source(id,fid,nid);
        if(latest.rev!==source.rev||latest.title!==source.title||latest.title==='제목 숨김')conflict('원본이 바뀌었거나 확인할 수 없습니다. 차이를 다시 확인하세요.');
        entry.source=latest;entry.value=latest.title;break;
      }
      default:throw new ApiError(400,authorText('알 수 없는 작업입니다.'));
    }
    ledger.entries.push(entry);
    ledger.revision++;
    const saved:StoredLedger=this.lab?ledger:{...ledger,production:true};
    this.store.setSetting(`lab:${id}` as const,saved);
    if(this.lab&&entry.receipt?.thread)this.schedule(entry);
    return entry;
  }
}
