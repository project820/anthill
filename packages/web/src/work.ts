import type {AppLocale,FlowDoc,FlowNode,NodeKind,Op,Port} from '@aflow/core';
import {newId,tr} from '@aflow/core';
import {isNamed,nodeIndex} from './diagram.ts';
import {portListOps} from './field-values.ts';
import {usualWorker} from './modelChoice.ts';
import {getAppLocale} from './i18n.ts';

/** What a node is for. A thought becomes work by saying who does it. */
export type Work=NodeKind|'write';
export const workNames:[Work,string][]=[['draft','생각'],['write','직접 적기'],['agent','에이전트가 하기'],['approval','사람이 확인하기'],['decision','결과에 따라 나누기'],['task','명령 실행하기'],
  ['gate','여러 갈래 합치기'],['note','메모'],['group','그룹']];
/** A note with an answer is a step the user already did. */
export const workOf=(node:Pick<FlowNode,'kind'|'answer'>):Work=>node.kind==='note'&&node.answer!==undefined?'write':node.kind;

type ConditionalKind = 'approval' | 'decision';
const conditional = (kind: NodeKind): kind is ConditionalKind => kind === 'approval' || kind === 'decision';

function withoutResults(ports: readonly Port[]): Port[] {
  return ports.map(({ when, ...port }) => port);
}

const approvalResults = [['approved', '승인'], ['rejected', '거절']] as const;
const approvalCondition = (when: string) => when === 'approved' || when === 'rejected';
const legacyRefusal = /거절|반려|거부|아니|고쳐|고칠|실패|부족|빠짐|안 |no\b|reject/i;

// Recognize stored captions from before approval outputs kept their condition across kind changes.
function legacyApprovalCondition(label: string) {
  const text = label.trim();
  if (/^(승인|좋아요|완성|approve|approved|yes)$/iu.test(text)) return 'approved';
  if (/^(거절|반려|거부|아니요?|고쳐 주세요|고칠 점|실패|부족|빠짐|안 맞음|no|reject|rejected)$/iu.test(text)) return 'rejected';
}

function approvalPorts(doc: FlowDoc, node: FlowNode, existing: readonly Port[], locale: AppLocale): Port[] {
  const outgoing = doc.edges.filter(edge => edge.source === node.id);
  // Materializing a result as the first port would silently assign lines on the implicit socket.
  if (!existing.length && outgoing.length) return [];

  // A line's explicit condition overrides only that line in the execution graph.
  const attached = new Set(outgoing.map(edge => edge.source_port ?? existing[0]?.id));
  const priorDecision = node.kind === 'decision' || node.savedOutputConditions?.decision !== undefined;
  const next = existing.map((port): Port => {
    if (!port.when || node.kind !== 'decision' || approvalCondition(port.when)) return port;
    const { when, ...stored } = port;
    return stored;
  });
  const candidates = next.filter(port => !port.when && isNamed(port));
  const refused = candidates.find(port => legacyRefusal.test(port.label)) ?? candidates[1];
  const legacyOrder = { approved: candidates.find(port => port !== refused), rejected: refused };
  for (const [when, source] of approvalResults) {
    if (next.some(port => port.when === when)) continue;
    const legacy = candidates.filter(port => legacyApprovalCondition(port.label) === when);
    // For a connected socket, the caption must agree with the historical approval order.
    const match = !priorDecision && legacy.length === 1 && legacyOrder[when] === legacy[0] ? legacy[0] : undefined;
    if (!match && outgoing.some(edge => edge.when === when)) continue;
    const chosen = priorDecision ? undefined : match ?? next.find(port =>
      !port.when && !attached.has(port.id) && !legacyApprovalCondition(port.label));
    if (!chosen && next.some(port => !port.when && attached.has(port.id))) continue;
    const port = { ...chosen, id: chosen?.id ?? newId('p'), label: chosen && isNamed(chosen) ? chosen.label : tr(locale, source), when };
    if (chosen) next[next.indexOf(chosen)] = port;
    else next.push(port);
  }
  return next;
}

function resultPorts(doc: FlowDoc, node: FlowNode, kind: ConditionalKind, outcomes: string[], locale: AppLocale): Port[] {
  const existing = node.outputs ?? [];
  const saved = node.savedOutputConditions?.[kind];
  if (saved) {
    const byId = new Map(saved.map(({ id, when }) => [id, when]));
    return existing.map(port => {
      if (port.when && !conditional(node.kind)) return port;
      const { when: _oldCondition, ...stored } = port;
      const when = byId.get(port.id);
      return when === undefined ? stored : { ...stored, when };
    });
  }
  if (kind === 'approval') return approvalPorts(doc, node, existing, locale);

  const pending = new Map(existing.map(port => [port.id, port]));
  const results = new Map<string, Port>();
  for (const when of new Set(outcomes)) {
    const free = [...pending.values()];
    const port = free.find(port => port.when === when) ??
      free.find(port => !port.when && port.label === when) ??
      free.find(port => !port.when && !isNamed(port));
    const id = port?.id ?? newId('p');
    pending.delete(id);
    results.set(id, { ...port, id, label: port && isNamed(port) ? port.label : when, when });
  }
  const kept = withoutResults(existing).map(port => results.get(port.id) ?? port);
  const added = [...results.values()].filter(port => !existing.some(previous => previous.id === port.id));
  return [...kept, ...added];
}

export function setWork(doc:FlowDoc,id:string,work:Work,locale=getAppLocale()):Op[]{
  const node=nodeIndex(doc).get(id),kind=work==='write'?'note':work;
  if(!node||workOf(node)===work)return [];
  const set:Partial<Record<keyof FlowNode,unknown>>&{outcomes?:string[]}={kind,...(node.makes&&{makes:null}),...(node.each&&{each:null}),...(node.control&&{control:null}),...(node.files&&!['write','agent','decision'].includes(work)&&{files:null}),...(work==='write'?{answer:''}:node.answer!==undefined&&{answer:null})};
  if((kind==='agent'||kind==='decision')&&!node.agent&&!node.rule)set.agent=usualWorker();
  if (conditional(node.kind)) {
    const conditions = (node.outputs ?? []).flatMap(({ id, when }) => when ? [{ id, when }] : []);
    set.savedOutputConditions = { ...node.savedOutputConditions, [node.kind]: conditions };
  }
  const named=(node.outputs??[]).filter(isNamed).map(p=>p.when||p.label);
  if(kind==='decision'&&!node.outcomes?.length&&!node.savedOutputConditions?.decision)
    set.outcomes=named.length>1?named:named.length?[named[0],tr(locale,'그 밖에')]:[tr(locale,'예'),tr(locale,'아니요')];
  const update={op:'node.update',id,set} as Op;
  if(conditional(kind)) {
    const ports=resultPorts(doc,node,kind,set.outcomes??node.outcomes??[],locale);
    return ports.length ? [update,...portListOps(doc,node,'outputs',ports)] : [update];
  }
  if(node.outputs?.some(p=>p.when))set.outputs=withoutResults(node.outputs);
  return [update];
}

/** Steps on the way of a run that nobody has been asked to do yet. */
export const undecided=(doc:FlowDoc,view:FlowDoc)=>{
  const open=new Set(view.nodes.filter(n=>n.kind==='draft').map(n=>n.id));
  return doc.nodes.filter(n=>open.has(n.id)).sort((a,b)=>a.order-b.order);
};

/** Every step a run passes, in the order it comes to them. Points where lines only meet are left out. */
export function runSteps(doc:FlowDoc,view:FlowDoc):FlowNode[]{
  const nodes=nodeIndex(doc),next=new Map<string,string[]>(),seen=new Set<string>(),waits=new Map<string,number>();
  for(const e of view.edges){(next.get(e.source)??next.set(e.source,[]).get(e.source)!).push(e.target);waits.set(e.target,(waits.get(e.target)??0)+1);}
  const todo=view.nodes.filter(n=>n.kind==='start').map(n=>n.id),all=new Set(view.nodes.filter(n=>n.kind!=='note'&&n.kind!=='group').map(n=>n.id));
  const out:FlowNode[]=[];
  while(todo.length||seen.size<all.size){
    // A loop never runs out of waiting lines, so the walk picks up with the first step it has not seen.
    const id=todo.shift()??[...all].find(i=>!seen.has(i)&&view.edges.some(e=>e.target===i&&seen.has(e.source)))??[...all].find(i=>!seen.has(i))!;
    if(seen.has(id))continue;
    seen.add(id);
    const node=nodes.get(id);
    if(node&&all.has(id)&&(node.kind!=='note'||node.answer!==undefined)&&(node.kind!=='gate'||node.answer!==undefined)&&node.kind!=='start'&&node.kind!=='end')out.push(node);
    for(const to of next.get(id)??[]){const left=waits.get(to)!-1;waits.set(to,left);if(left<=0&&!seen.has(to))todo.push(to);}
  }
  return out;
}

/** Notes a line runs through. The run goes past them, and they can be made a step again. */
export function passedNotes(doc:FlowDoc):FlowNode[]{
  const linked=new Set(doc.edges.flatMap(e=>[e.source,e.target]));
  return doc.nodes.filter(n=>n.kind==='note'&&n.answer===undefined&&linked.has(n.id)).sort((a,b)=>a.order-b.order);
}

/** Steps with no other step after them, also when the ways only meet in between. What they say is what a run ends with. */
export function finalSteps(steps:readonly FlowNode[],edges:FlowDoc['edges']):ReadonlySet<string>{
  const next=new Map<string,string[]>(),ids=new Set(steps.filter(n=>n.kind!=='gate').map(n=>n.id));
  for(const e of edges)(next.get(e.source)??next.set(e.source,[]).get(e.source)!).push(e.target);
  const leads=(id:string)=>{
    const seen=new Set([id]),todo=[...next.get(id)??[]];
    for(let at=todo.pop();at!==undefined;at=todo.pop()){if(at!==id&&ids.has(at))return true;if(!seen.has(at)){seen.add(at);todo.push(...next.get(at)??[]);}}
    return false;
  };
  return new Set([...ids].filter(id=>!leads(id)));
}
