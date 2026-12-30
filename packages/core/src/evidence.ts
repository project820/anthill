import type {FlowDoc,FlowEdge,FlowNode} from './types.ts';
import {sourceTitle} from './references.ts';

export const relations=['자유','참고','의존','조건','근거','실행'] as const;
export type Relation=typeof relations[number];
export type Point={type:'node'|'edge';id:string};
export type RecordKind='rule'|'access'|'request'|'approve'|'defer'|'check'|'review'|'exception'|'skip'|'delivery'|'comment'|'suggestion'|'adopt'|'undo';
export type Entry={
  id:string; flowId:string; project:string; target:Point; actor:string; at:string; rev:number; version:string;
  kind:RecordKind; reason:string; value:string; summary:string;
  reviewer?:string; simulation?:boolean;
  run?:{id:string;step:string;visit:number};
  source?:{flowId:string;nodeId:string;rev:number;title:string};
  receipt?:{session:string;call:string;harness:string;path:string;edition:string;scope:string;bytes:number;observed:boolean;verified:boolean;processedAt?:string;thread?:string};
};
export type Ledger={rev:number;entries:Entry[];revision:number;currentRule:string};
export type QueueItem={cause?:{id:string;title:string};flowId:string;target:Point;label:string;status:string;key:string};
export const samePoint=(a:Point,b:Point)=>a.type===b.type&&a.id===b.id;
export const pointItem=(doc:FlowDoc,p:Point)=>p.type==='node'?doc.nodes.find(n=>n.id===p.id):doc.edges.find(e=>e.id===p.id);
export const pointName=(doc:FlowDoc,p:Point)=>{
  const item=pointItem(doc,p);
  return item?('title' in item?item.title:item.label||'연결선'):'대상 없음';
};

export const transport=['포함','별도 80만 원','미정'] as const;
export function quotation(doc:FlowDoc){
  const price=doc.nodes.find(n=>n.id==='price'),other=doc.nodes.find(n=>n.id==='other');
  const term=transport.find(t=>'운송비 '+t===price?.body)??'미정';
  const a=price?.title!=='A사 견적'||term==='미정'?null:term==='포함'?1000:1080;
  const b=other?.title==='B사 견적'&&other.body==='운송비 포함 · 1,050만 원'?1050:null;
  return {term,a,b,summary:'A사 '+(a===null?'미정':a.toLocaleString('ko-KR')+'만 원')+' · B사 '+(b===null?'미정':'1,050만 원'),
    result:a===null||b===null?'순위 미정':a<b?'A사가 50만 원 저렴':'B사가 30만 원 저렴'};
}
export const isOrder=(doc:FlowDoc,p:Point)=>doc.flow.id==='quote'&&p.type==='node'&&p.id==='order';
export const isRelease=(doc:FlowDoc,p:Point)=>doc.flow.id==='release'&&p.type==='node'&&p.id==='test';

// Compare only decision-bearing fields. Geometry, paint and folding never confer or revoke approval.
function content(item:FlowNode|FlowEdge){
  const ignore=new Set(['x','y','pinned','fixed','style','collapsed','w','h','color','parent','order','room']);
  return Object.entries(item).filter(([k])=>!ignore.has(k)).sort(([a],[b])=>a.localeCompare(b));
}
export function evidence(doc:FlowDoc,p:Point,lab=false){
  const seen=new Set<string>(), items:(FlowNode|FlowEdge)[]=[];
  const nodes=new Map(doc.nodes.map(n=>[n.id,n]));
  const incoming=new Map<string,FlowEdge[]>();
  for(const e of doc.edges){
    if(!incoming.has(e.target))incoming.set(e.target,[]);
    incoming.get(e.target)!.push(e);
  }
  const todo:string[]=[];
  if(p.type==='node')todo.push(p.id);
  else {
    const edge=doc.edges.find(e=>e.id===p.id);
    if(edge){items.push(edge);todo.push(edge.source,edge.target);}
  }
  let uncertain=false, reference=false;
  while(todo.length){
    const id=todo.pop()!;
    if(seen.has(id))continue;
    seen.add(id);
    const node=nodes.get(id);
    if(node)items.push(node);
    for(const e of incoming.get(id)??[]){
      if(!e.relation||e.relation==='자유'){uncertain=true;continue;}
      if(e.relation==='참고'){reference=true;continue;}
      if(!items.includes(e))items.push(e);
      todo.push(e.source);
    }
  }
  const q=lab&&isOrder(doc,p)?quotation(doc):undefined;
  const excerpt=(value:string)=>lab||!value?value:sourceTitle(value);
  const summary=q?'운송비 '+q.term+' · '+q.summary+' · '+q.result:
    items.map(i=>'title' in i?[excerpt(i.title),excerpt(i.body.split('<!-- anthill:source')[0].trim().slice(0,160))]
      .filter(Boolean).join(' · '):excerpt(i.label||i.relation||'자유')).join(' ← ');
  const descriptions=items.flatMap(i=>'source' in i&&i.description?[excerpt(i.description.slice(0,150))]:[]);
  return {summary:descriptions.length?summary+' · 선 의미 '+descriptions.join(' / '):summary,uncertain,reference,items};
}
export function reviewStatus(entries:Entry[]){
  const check=entries.findLast(e=>e.kind==='check'||e.kind==='skip'||e.kind==='exception');
  const visit=check?entries.slice(entries.lastIndexOf(check)+1):[];
  const reviews=new Map<string,string>();
  for(const e of visit)if(e.kind==='review'&&e.reviewer&&['검토자 1','검토자 2'].includes(e.reviewer)){
    if(e.value!=='배정'||!reviews.has(e.reviewer))reviews.set(e.reviewer,e.value);
  }
  const passed=[...reviews.values()].filter(value=>value==='통과').length;
  const ready=check?.value==='성공'&&passed>=2&&![...reviews.values()].includes('반려');
  return {check,assigned:reviews.size,passed,ready,independenceVerified:false,executionAllowed:false};
}
export function candidate(entries:Entry[],reason:string){
  const seen=new Set<string>(),sessions=new Set<string>();
  return entries.filter(e=>{
    if(e.kind!=='comment'||!e.receipt||e.reason!==reason||seen.has(e.receipt.call)||sessions.has(e.receipt.session))return false;
    seen.add(e.receipt.call);sessions.add(e.receipt.session);
    return true;
  });
}
export function history(entries:Entry[],p:Point){return entries.filter(e=>samePoint(e.target,p));}
export function decisionState(entries:Entry[],version:string){
  const last=entries.findLast(e=>e.kind==='approve'||e.kind==='request'||e.kind==='defer');
  if(!last)return '미요청';
  if(last.kind==='request')return '승인 요청';
  if(last.version!==version)return '재확인';
  if(last.kind==='defer')return '보류';
  const after=entries.slice(entries.lastIndexOf(last)+1);
  if(after.some(e=>e.kind==='check'||e.kind==='skip'||e.kind==='exception'||(e.kind==='review'&&e.value!=='배정')
    ||e.kind==='adopt'||e.kind==='undo'))return '재확인';
  if(last.simulation&&last.flowId==='release'&&last.target.type==='node'&&last.target.id==='test'&&
    !reviewStatus(entries.filter(e=>e.version===version)).ready)return '재확인';
  return '승인';
}
export {content};
export type BoardEvidence=Ledger & {versions:Record<string,string>;queue:QueueItem[];restricted:string[]};
export type LabState={boards:Record<string,BoardEvidence>;queue:QueueItem[]};
export const keyOf=(p:Point)=>p.type+':'+p.id;
export const issueText='운송비 포함 여부를 명시해 주세요.';

export function changesExecution(op:import('./types.ts').Op,doc?:FlowDoc){
  switch(op.op){
    case 'flow.update':return 'edge_types' in op.set||'mode' in op.set||'goal' in op.set;
    case 'node.update':return ('body' in op.set &&
      !['note','draft',...(doc?.flow.mode==='concept'?['group']:[])].includes(doc?.nodes.find(n=>n.id===op.id)?.kind??'')) ||
      ['run','answer','files','control','group','show','kind','effects','agent','rule','inputs','outputs','tools_allow','tools_deny','outcomes','savedOutputConditions','join','max_visits','model','skills','timeout_s','effort','output_schema','makes','each','part','retry_max','gate'].some(k=>k in op.set);
    case 'node.delete':return true;
    case 'node.add':return !!op.node.run||!!op.node.savedOutputConditions||op.node.effects==='external'||!['draft','note',undefined].includes(op.node.kind);
    case 'edge.update':return ['type','relation','when','source','target','source_port','target_port','source_inner','target_inner'].some(k=>k in op.set);
    case 'edge.add':case 'edge.delete':return true;
    default:return false;
  }
}
