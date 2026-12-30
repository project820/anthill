import {randomUUID} from 'node:crypto';
import {type AssistantSettings,brainAgents,brainChoice,brainEfforts,brainRequest,defaultBrain,isAppLocale,normalizeEdge,normalizeNode,type BrainConfig,type BrainFocus,type BrainLink,type BrainStage,type BrainRequest,type BrainOutline,type MappedPart,
  emptyBrain,ideaText,newId,thinkable,tr,type AppLocale,type BrainCandidate,type BrainGenerator,type BrainInput,type BrainState,type BrainTurn,
  type FlowDoc,type FlowNode,type Op} from '@aflow/core';
import {BrainUnavailable,segmentsFor} from './brain-generator.ts';
import {checkedGraph,graphLimits} from './brain-graph.ts';
import {brainLayoutOnly} from './room-access.ts';
import type {Store} from './store.ts';
import {undoIdentity,type Editing} from './editing.ts';
import {ApiError,integer,object,text} from './errors.ts';
import {checkSelection} from './models.ts';
import {requestLocale,withLocale} from './language.ts';
import {authorText} from './author-language.ts';

const placeholder='내 구상';
const changed='보드가 바뀌었습니다. 최근 내용과 제안을 확인한 뒤 다시 선택하세요.';
function conflict(message=changed):never { throw new ApiError(409,authorText(message)); }
type AuthoredTurn=BrainTurn & {locale?:AppLocale};
function turnText(turn:AuthoredTurn,message:string,...values:(string|number)[]){
  return tr(isAppLocale(turn.locale)?turn.locale:'ko',message,...values);
}
function configFor(value:unknown):BrainConfig{
  const {agent='codex',model,effort,locked}=object(value,'config');
  const known=brainAgents.find(a=>a===agent),level=brainEfforts.find(e=>e===effort);
  if(!known||typeof model!=='string'||!level||typeof locked!=='boolean'||checkSelection({model}))
    throw new ApiError(400,authorText('모델과 추론 수준, 잠금 설정을 확인하세요.'));
  return {...(known!=='codex'&&{agent:known}),model,effort:level,locked};
}
function checkExpected(expected:unknown,request?:BrainRequest){
  if(expected===undefined)return;
  const {agent='codex',model,effort,reason}=object(expected,'expected');
  if(!request||(request.agent??'codex')!==agent||request.model!==model||request.effort!==effort||request.reason!==reason)
    conflict('요청한 모델이나 추론 수준이 다릅니다. 보드 설정을 확인하세요.');
}
function validTarget(doc:FlowDoc,id:string){
  const node=doc.nodes.find(n=>n.id===id);
  if(!node||!thinkable(node))return conflict('노드 한 개를 선택하세요.');
  return node;
}
// Match the generator's title comparison when the board changes during generation.
function titleKey(title:string){
  return title.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{Cf}]/gu,'');
}

// Only a matching add in a later revision can reverse a recorded deletion.
function reversedDeletes(rows: ReturnType<Store['oplog']>) {
  const removed = new Map<string, { rev: number; identity: string }>();
  const at = new Map<number, Set<string>>();
  function record(rev: number, key: string) {
    const keys = at.get(rev) ?? new Set<string>();
    keys.add(key);
    at.set(rev, keys);
  }
  for (const row of rows) {
    for (const op of row.ops) {
      if (op.op !== 'node.add' && op.op !== 'edge.add') continue;
      const key = op.op === 'node.add' ? 'node:' + op.node.id : 'edge:' + op.edge.id;
      const earlier = removed.get(key);
      if (!earlier) continue;
      const entity = op.op === 'node.add' ? normalizeNode(op.node) : normalizeEdge(op.edge);
      if (earlier.identity === undoIdentity(entity)) {
        record(earlier.rev, key);
        record(row.rev, key);
      }
      removed.delete(key);
    }
    for (const effect of row.effects ?? []) {
      if (effect.removedIdentity !== undefined) {
        removed.set(effect.kind + ':' + effect.id, { rev: row.rev, identity: effect.removedIdentity });
      }
    }
  }
  return { removed, at };
}

function changesSince(store:Store,doc:FlowDoc,since:number){
  const nodes=new Map(doc.nodes.map(n=>[n.id,n]));
  const deleted=new Map<string,number>(),path=new Map<string,number>(),content=new Map<string,number>();
  const touched={node:new Map<string,number>(),edge:new Map<string,number>()},edges=new Map(doc.edges.map(e=>[e.id,e]));
  const removedEdges=new Map<string,number>();
  const rows = since < doc.flow.rev ? store.oplog(doc.flow.id, since, true) : [];
  const reversed = reversedDeletes(rows);
  const canvas=doc.flow.mode==='concept'&&doc.flow.brainstorm&&!!doc.flow.boardMaps?.length;
  const visual=(node:boolean,fields:string[])=>brainLayoutOnly(fields)||canvas&&fields.every(k=>
    (node?['group','inputs','outputs','basis','role','displayTitle']:['source','target','source_port','target_port','source_inner','target_inner','label','description','bend','style']).includes(k)||brainLayoutOnly([k]));
  let topic=0;
  function record(id:string,fields:string[]|null,rev:number){
    if(!fields)deleted.set(id,rev);
    if(!fields||fields.includes('title')||fields.includes('parent'))path.set(id,rev);
    if(fields?.some(k=>k==='body'||k==='kind'||(!canvas&&k==='group')))content.set(id,rev);
  }
  for(const row of rows){
    const reversing = reversed.at.get(row.rev);
    const parentLift = (id: string, fields: string[]) => {
      const parent = nodes.get(id)?.parent;
      return !!parent && !!reversing?.has('node:' + parent) &&
        fields.includes('parent') && fields.every(k => k === 'parent' || brainLayoutOnly([k]));
    };
    for(const op of row.ops){
      const kind = op.op.startsWith('node.') ? 'node' : 'edge';
      if(op.op==='node.delete' && reversing?.has('node:'+op.id) || op.op==='edge.delete' && reversing?.has('edge:'+op.id) ||
         op.op==='node.update' && parentLift(op.id,Object.keys(op.set)))continue;
      if('id' in op&&(!('set' in op)||!visual(op.op==='node.update',Object.keys(op.set))))
        touched[kind].set(op.id,row.rev);
      if(op.op==='flow.update'&&'title' in op.set)topic=row.rev;
      if(op.op==='edge.delete')removedEdges.set(op.id,row.rev);
      if(op.op==='node.delete')record(op.id,null,row.rev);
      if(op.op==='node.update')record(op.id,Object.keys(op.set),row.rev);
    }
    for(const e of row.effects??[]){
      if (!e.fields && reversing?.has(e.kind + ':' + e.id) ||
          e.kind === 'node' && e.fields && parentLift(e.id, e.fields)) continue;
      if(e.kind!=='flow'&&(!e.fields||!visual(e.kind==='node',e.fields)))touched[e.kind].set(e.id,row.rev);
      if(e.kind==='node')record(e.id,e.fields,row.rev);
      if(e.kind==='edge'&&!e.fields)removedEdges.set(e.id,row.rev);
    }
  }
  const removable = (node: string, edge?: string) => reversed.removed.has('node:' + node) ||
    (edge !== undefined && reversed.removed.has('edge:' + edge));
  return {
    removable,
    recoverableSource(source: BrainTurn) {
      const outline = source.outline;
      return !!outline && !outline.undone && (removable(source.targetId) ||
        outline.parts.some(part => removable(part.nodeId, part.edgeId)));
    },
    removedSource(source:BrainTurn){
      const outline=source.outline;
      if(!outline||outline.undone)return true;
      const removed=(id:string)=>!nodes.has(id)||(deleted.get(id)??0)>outline.appliedRev;
      return removed(source.targetId)||outline.parts.some(p=>removed(p.nodeId)||!edges.has(p.edgeId)||
        (removedEdges.get(p.edgeId)??0)>outline.appliedRev);
    },
    invalidPart(part:MappedPart,parent:string,rev:number){
      const node=nodes.get(part.nodeId),edge=edges.get(part.edgeId);
      return !node||!edge||node.parent!==parent||(!canvas&&(edge.source!==parent||edge.target!==node.id))||
        node.title!==part.title||(node.body!==''&&node.body!==part.quote)||(touched.node.get(node.id)??0)>rev||(touched.edge.get(edge.id)??0)>rev;
    },
    detached(c:Pick<BrainCandidate,'nodeId'|'edgeId'|'adoptedRev'>){
      const rev = c.adoptedRev ?? 0;
      return c.nodeId && (!nodes.has(c.nodeId) || (deleted.get(c.nodeId) ?? 0) > rev ||
        c.edgeId && (!edges.has(c.edgeId) || (removedEdges.get(c.edgeId) ?? 0) > rev));
    },
    changed(t:BrainTurn,appliedRev?:number){
      // Once drawn, a board rename is independent of the original anchor.
      const since=appliedRev??t.rev;
      if((appliedRev===undefined&&topic>since)||(content.get(t.targetId)??0)>since)return true;
      const seen=new Set<string>();
      let id:string|null|undefined=t.targetId;
      while(id&&!seen.has(id)){
        if(!nodes.has(id)||(path.get(id)??0)>since)return true;
        seen.add(id);
        id=nodes.get(id)?.parent;
      }
      return false;
    }
  };
}

function parseFocus(body:Record<string,unknown>):BrainFocus|undefined{
  if(body.focus===undefined)return;
  const value=object(body.focus,'focus');
  if(body.action!=='ask'||body.structure===true||Object.keys(value).length!==3)
    throw new ApiError(400,authorText('원문을 선택한 뒤 질문하세요.'));
  const turnId=text(value.turnId,'turnId'),start=integer(value.start,'start'),end=integer(value.end,'end');
  if(start<0||end<=start)throw new ApiError(400,authorText('원문 범위를 확인하세요.'));
  return {turnId,start,end};
}

function focusContext(source:BrainTurn|undefined,targetId:string,{start,end}:BrainFocus):BrainInput['focus']{
  if(!source||source.status!=='done'||!source.structure||source.manual||source.sourceTurn||
    !source.outline||source.outline.undone||end>source.text.length)return;
  const raw=source.text,quote=raw.slice(start,end);
  if(!quote.trim()||/[\n\r]/.test(quote)||/[\uD800-\uDFFF]/u.test(quote))return;
  const matches=source.outline.parts.filter(part=>{
    const index=raw.indexOf(part.quote,Math.max(0,start-part.quote.length+1));
    return index>=0&&index<end&&raw.slice(Math.max(index,start),Math.min(index+part.quote.length,end)).trim();
  });
  if(targetId===source.targetId){
    if(!(matches.length?matches:source.outline.parts).some(p=>!p.detached))return;
  }else{
    const part=matches.find(p=>p.nodeId===targetId&&!p.detached);
    if(!part||raw.indexOf(part.quote)!==raw.lastIndexOf(part.quote))return;
  }
  const before=raw.slice(Math.max(0,start-250),start).replace(/^[\uDC00-\uDFFF]/,'');
  const after=raw.slice(end,end+250).replace(/[\uD800-\uDBFF]$/,'');
  return {quote,before,after};
}

function graphParts(source:BrainTurn|undefined,turn:BrainTurn){
  const outline=source?.outline;
  if(!source||source.status!=='done'||source.manual||!source.structure||source.sourceTurn||
     source.targetId!==turn.targetId||source.text!==turn.text||!outline||outline.undone||
     !outline.parts.length||outline.parts.some(p=>p.detached||!source.text.includes(p.quote)))return;
  return outline.parts;
}

function parseStage(body:Record<string,unknown>):BrainStage|undefined{
  if(body.stage===undefined)return;
  const value=object(body.stage,'stage');
  if(body.action!=='ask'||body.structure!==false||body.focus!==undefined||
    Object.keys(value).some(key=>!['turnId','step','link'].includes(key)))
    throw new ApiError(400,authorText('작동 단계나 연결 하나를 선택한 뒤 질문하세요.'));
  const turnId=text(value.turnId,'turnId'),step=integer(value.step,'step');
  const link='link' in value?integer(value.link,'link'):undefined;
  if(step<0||link!==undefined&&link<0)throw new ApiError(400,authorText('단계와 연결 번호를 확인하세요.'));
  return link===undefined?{turnId,step}:{turnId,step,link};
}

function sameStage(a?:BrainStage,b?:BrainStage){
  return a?.turnId===b?.turnId&&a?.step===b?.step&&a?.link===b?.link;
}

// Only a live graph may resolve a stage. A regenerated graph has its own step indices.
function liveGraph(turns:Map<string,BrainTurn>,turnId:string){
  const owner=turns.get(turnId);
  if(!owner?.graph||!owner.structure||owner.manual||owner.status!=='done')return;
  const parts=graphParts(turns.get(owner.sourceTurn??owner.id),owner);
  if(!parts)return;
  const graph=checkedGraph(owner.graph,parts.length);
  if(graph)return {graph,parts,text:owner.text};
}

function stageSource(turns:Map<string,BrainTurn>,targetId:string,stage:BrainStage){
  const source=liveGraph(turns,stage.turnId);
  if(!source)return;
  const {graph,parts}=source,step=graph.steps[stage.step];
  if(!step)return;
  const link=stage.link===undefined?undefined:graph.links[stage.link];
  if(stage.link!==undefined&&link?.from!==stage.step)return;
  const basis=link?.basis??step.parts.find(i=>parts[i].nodeId===targetId);
  if(basis===undefined||parts[basis].nodeId!==targetId)return;
  return {...source,step,basis};
}

function invalidateLinkQuestions(state:BrainState,turnId:string,{from,to}:BrainLink,message:string){
  // The stage context includes every adjacent link for either endpoint.
  for(const turn of state.turns){
    if(turn.stage?.turnId!==turnId||(turn.stage.step!==from&&turn.stage.step!==to))continue;
    if(turn.status==='pending'||(turn.status==='done'&&turn.ideas.length)){
      turn.status='stale';
      turn.error=turnText(turn,message);
    }
  }
}

// A link's citation does not assign a sender or receiver.
function setRoute(state:BrainState,body:Record<string,unknown>){
  const turnId=text(body.turnId,'turnId'),link=integer(body.link,'link'),step=integer(body.step,'step');
  const nodeId=body.nodeId===null?null:text(body.nodeId,'nodeId');
  if(link<0||step<0||Object.keys(body).some(k=>!['action','turnId','link','step','nodeId','rev','version'].includes(k)))
    throw new ApiError(400,authorText('연결과 담당 항목을 확인하세요.'));
  const source=liveGraph(new Map(state.turns.map(t=>[t.id,t])),turnId);
  const edge=source?.graph.links[link];
  if(!source||!edge||(step!==edge.from&&step!==edge.to)||
     (nodeId!==null&&!source.graph.steps[step].parts.some(i=>source.parts[i].nodeId===nodeId)))
    return conflict('현재 연결과 해당 단계의 항목을 다시 선택하세요.');
  const routes=state.routes??[];
  const current=routes.find(r=>r.turnId===turnId&&r.link===link&&r.step===step);
  if((current?.nodeId??null)===nodeId)return false;
  state.routes=routes.filter(r=>r!==current);
  if(nodeId!==null)state.routes.push({turnId,link,step,nodeId});
  if(!state.routes.length)delete state.routes;
  invalidateLinkQuestions(state,turnId,edge,'연결 담당이 바뀌었습니다. 현재 담당을 확인하고 다시 물어보세요.');
  return true;
}

type LiveGraph=NonNullable<ReturnType<typeof liveGraph>>;

// Match boardSource: choose the last successful graph per original, even with no references.
function currentPlans(turns:BrainTurn[]){
  const plans=new Map<string,string>();
  for(const t of turns)if(t.status==='done'&&t.graph)plans.set(t.sourceTurn??t.id,t.id);
  return plans;
}

function renameLink(state:BrainState,body:Record<string,unknown>){
  const turnId=text(body.turnId,'turnId'),link=integer(body.link,'link');
  const previous=text(body.previous,'previous'),label=text(body.label,'label');
  if(link<0||Object.keys(body).some(k=>!['action','turnId','link','label','previous','rev','version'].includes(k)))
    throw new ApiError(400,authorText('연결 번호와 설명을 확인하세요.'));
  const turns=new Map(state.turns.map(t=>[t.id,t]));
  const plan=turns.get(turnId),edge=plan?.graph?.links[link];
  const current=liveGraph(turns,turnId);
  if(!plan||!edge||!current||currentPlans(state.turns).get(plan.sourceTurn??plan.id)!==turnId||edge.label!==previous)
    return conflict('현재 연결과 설명을 다시 확인하세요.');
  const {graph,parts}=current;
  const links=graph.links.map((branch,i)=>i===link?{...branch,label}:branch);
  const checked=checkedGraph({...graph,links},parts.length);
  if(!checked)throw new ApiError(400,authorText('연결 설명은 한 줄로 {0}자 이내여야 합니다.',graphLimits.label));
  const next=checked.links[link].label;
  if(edge.label===next)return false;
  // Both versions need protection after the graph and its history are removed.
  state.retiredLinkLabels=[...new Set([...(state.retiredLinkLabels??[]),graph.links[link].label,next])];
  edge.label=next;
  invalidateLinkQuestions(state,turnId,edge,'연결 설명이 바뀌었습니다. 현재 설명을 확인하고 다시 물어보세요.');
  return true;
}

// A selected stage may cover more than one source part. Ordinary questions use just the target.
function referenceTargets(turn:BrainTurn,turnId:string,source:LiveGraph){
  if(turn.stage&&turn.stage.turnId!==turnId)return [];
  const parts=turn.stage?source.graph.steps[turn.stage.step]?.parts??[]:[];
  return [turn.targetId,...parts.map(i=>source.parts[i].nodeId)];
}

function invalidateReaders(state:BrainState,affected:Set<string>,turnId?:string,source?:LiveGraph){
  const ordinary=!turnId||new Set(currentPlans(state.turns).values()).has(turnId);
  for(const turn of state.turns){
    if(!turn.stage&&!ordinary)continue;
    if(turn.structure||turn.manual||!(turn.status==='pending'||(turn.status==='done'&&turn.ideas.length)))continue;
    // Stage questions on a removed graph are already invalidated by invalidateSources.
    const targets=source&&turnId?referenceTargets(turn,turnId,source):turn.stage?[]:[turn.targetId];
    if(!targets.some(id=>affected.has(id)))continue;
    turn.status='stale';
    turn.error=turnText(turn,'참조 관계가 바뀌었습니다. 현재 참조를 확인하고 다시 물어보세요.');
  }
}

function setReference(state:BrainState,body:Record<string,unknown>){
  const turnId=text(body.turnId,'turnId'),from=text(body.from,'from'),to=text(body.to,'to');
  if(typeof body.enabled!=='boolean'||Object.keys(body).some(k=>!['action','turnId','from','to','enabled','rev','version'].includes(k)))
    throw new ApiError(400,authorText('참조할 원본과 읽는 항목을 확인하세요.'));
  const source=liveGraph(new Map(state.turns.map(t=>[t.id,t])),turnId);
  if(!source||from===to||![from,to].every(id=>source.parts.some(p=>p.nodeId===id)))
    return conflict('같은 구조에서 서로 다른 원문 항목을 선택하세요.');
  const all=state.references??[],refs=all.filter(r=>r.turnId===turnId);
  const current=refs.find(r=>r.from===from&&r.to===to);
  if(!!current===body.enabled)return false;
  // Follow readers only, never execution links. The same closure detects a back edge.
  const affected=new Set([to]);
  for(const id of affected)for(const r of refs)if(r.from===id)affected.add(r.to);
  if(body.enabled&&affected.has(from))return conflict('서로를 다시 참조하는 관계는 만들 수 없습니다.');
  state.references=body.enabled?[...all,{turnId,from,to}]:all.filter(r=>r!==current);
  if(!state.references.length)delete state.references;
  invalidateReaders(state,affected,turnId,source);
  return true;
}

function referenceNotes(state:BrainState,turn:BrainTurn){
  if(!state.references?.length||turn.structure)return [];
  const turns=new Map(state.turns.map(t=>[t.id,t]));
  const original=turn.stage?undefined:state.turns.findLast(t=>t.status==='done'&&t.outline&&!t.outline.undone&&
    t.outline.parts.some(p=>p.nodeId===turn.targetId&&!p.detached));
  const turnId=turn.stage?.turnId??(original&&currentPlans(state.turns).get(original.id));
  if(!turnId)return [];
  const source=liveGraph(turns,turnId);
  if(!source)return [];
  const refs=state.references.filter(r=>r.turnId===turnId);
  const readers=new Set(referenceTargets(turn,turnId,source));
  if(!refs.some(r=>readers.has(r.to)))return [];
  const fragments=privateFragments(source.text,source.parts);
  const labels=source.parts.map(p=>fragments.some(q=>p.title.includes(q))?'[원문 생략]':p.title);
  const titles=new Map(source.parts.map((p,i)=>{
    const label=labels[i];
    return [p.nodeId,labels.indexOf(label)===labels.lastIndexOf(label)?label:`[${i+1}] ${label}`] as const;
  }));
  const notes:string[]=[];
  for(const id of readers){
    const origins=new Set(refs.filter(r=>r.to===id).map(r=>r.from));
    for(const from of origins){
      if(!titles.has(from)||!titles.has(id))continue;
      readers.add(from);
      notes.push(`참조(원본 → 읽는 항목) · ${titles.get(from)} → ${titles.get(id)}`);
    }
  }
  return notes;
}

function privateFragments(text:string,parts:{quote:string}[]){
  return [text.trim(),...segmentsFor(text).map(s=>s.trim()).filter(Boolean),...parts.map(p=>p.quote.trim())];
}

function stageContext(state:BrainState,targetId:string,stage:BrainStage,neighbors?:string[]):BrainInput['stage']{
  const source=stageSource(new Map(state.turns.map(t=>[t.id,t])),targetId,stage);
  if(!source)return;
  const {graph,step,basis}=source;
  const fragments=privateFragments(source.text,source.parts);
  const summary=(value:string)=>fragments.some(q=>value.includes(q))?'[원문 생략]':value;
  const adjacent=graph.links.flatMap((edge,link)=>{
    if(edge.from!==stage.step&&edge.to!==stage.step)return [];
    // The generator already accepts neighbor summaries. Do not send route IDs or source quotes.
    if(neighbors)for(const route of state.routes??[]){
      if(route.turnId!==stage.turnId||route.link!==link||(route.step!==edge.from&&route.step!==edge.to))continue;
      const part=graph.steps[route.step].parts.map(i=>source.parts[i]).find(p=>p.nodeId===route.nodeId);
      if(part)neighbors.push(`연결 ${link} ${route.step===edge.from?'송신':'수신'} 담당 · ${summary(part.title)}`);
    }
    const {actor,title}=graph.steps[edge.from===stage.step?edge.to:edge.from];
    return [{...edge,link,actor:summary(actor),title:summary(title),label:summary(edge.label)}];
  });
  return {step:stage.step,actor:summary(step.actor),title:summary(step.title),basis,
    ...(stage.link!==undefined&&{link:stage.link}),adjacent};
}

// A focused question needs its selected part. A graph needs every original part.
function invalidateSources(state:BrainState,changes?:ReturnType<typeof changesSince>){
  const selected=new Set(state.references?.length?currentPlans(state.turns).values():[]);
  const turns=new Map(state.turns.map(t=>[t.id,t]));
  let dirty=false;
  for (const t of state.turns) {
    if (!t.detachedGraph) continue;
    const source = turns.get(t.sourceTurn ?? t.id);
    if (!graphParts(source,t) || !source || changes?.removedSource(source)) continue;
    t.graph = t.detachedGraph;
    delete t.detachedGraph;
    if (t.detachedReferences?.length) state.references = [...state.references ?? [], ...t.detachedReferences];
    if (t.detachedRoutes?.length) state.routes = [...state.routes ?? [], ...t.detachedRoutes];
    delete t.detachedReferences;
    delete t.detachedRoutes;
    if (t.sourceTurn) { t.status = 'done'; delete t.error; }
    dirty = true;
  }
  for(const t of state.turns){
    if(t.focus&&(t.status==='pending'||t.status==='done')&&!focusContext(turns.get(t.focus.turnId),t.targetId,t.focus)){
      t.status='stale';
      t.error=turnText(t,'선택한 원문이 바뀌었습니다. 현재 항목을 다시 선택하세요.');
      dirty=true;
    }
    if(t.stage&&(t.status==='pending'||t.status==='done')&&!stageSource(turns,t.targetId,t.stage)){
      t.status='stale';
      t.error=turnText(t,'작동 흐름의 근거가 바뀌었습니다. 현재 단계를 다시 선택하세요.');
      dirty=true;
    }
    if(!t.graph&&!t.previousGraph&&!(t.sourceTurn&&t.status==='pending'))continue;
    const source=turns.get(t.sourceTurn??t.id);
    if(t.previousGraph&&(!source||source.outline?.undone||changes?.removedSource(source))){
      delete t.previousGraph;
      dirty=true;
    }
    if(!t.graph&&!(t.sourceTurn&&t.status==='pending'))continue;
    if(graphParts(source,t))continue;
    if (t.graph && source && changes?.recoverableSource(source)) t.detachedGraph = t.graph;
    else if(t.graph&&source&&changes&&!changes.removedSource(source)&&source.outline?.parts.some(p=>p.detached))
      t.previousGraph=t.graph;
    delete t.graph;
    if(t.sourceTurn){
      t.status='stale';
      t.error=turnText(t,'원래 구조가 바뀌었습니다. 현재 구조를 확인하세요.');
    }
    dirty=true;
  }
  if(state.references){
    const removed=state.references.filter(r=>!turns.get(r.turnId)?.graph);
    if(removed.length){
      invalidateReaders(state,new Set(removed.filter(r=>selected.has(r.turnId)).map(r=>r.to)));
      for (const reference of removed) {
        const turn = turns.get(reference.turnId);
        if (turn?.detachedGraph) (turn.detachedReferences ??= []).push(reference);
      }
      state.references=state.references.filter(r=>turns.get(r.turnId)?.graph);
      if(!state.references.length)delete state.references;
      dirty=true;
    }
  }
  if(state.routes){
    const active=state.routes.filter(r=>turns.get(r.turnId)?.graph);
    if(active.length!==state.routes.length){
      for (const route of state.routes) {
        const turn = turns.get(route.turnId);
        if (turn?.detachedGraph) (turn.detachedRoutes ??= []).push(route);
      }
      if(active.length)state.routes=active;
      else delete state.routes;
      dirty=true;
    }
  }
  return dirty;
}

function invalidateProposals(state:BrainState){
  for(const t of state.turns){
    if(t.manual||t.structure||!(t.status==='pending'||(t.status==='done'&&t.ideas.length)))continue;
    t.status='stale';
    t.error=turnText(t,'논의 결정이 바뀌었습니다. 새 결정으로 다시 물어보세요.');
  }
}

function promptData(doc:FlowDoc,anchor:FlowNode,state:BrainState,turn:BrainTurn):BrainInput{
  const nodes=new Map(doc.nodes.map(n=>[n.id,n]));
  const seen=new Set<string>([anchor.id]),path:string[]=[];
  let parent=anchor.parent;
  while(parent&&!seen.has(parent)&&nodes.has(parent)&&path.length<12){
    seen.add(parent);
    const here=nodes.get(parent)!;
    path.unshift(here.title.slice(0,160));
    parent=here.parent;
  }
  const neighbors=doc.edges.flatMap(e=>e.source===anchor.id?[e.target]:e.target===anchor.id?[e.source]:[])
    .slice(0,20).map(id=>nodes.get(id)?.title.slice(0,160)??'');
  neighbors.push(...referenceNotes(state,turn));
  const recent=state.turns.filter(t=>sameStage(turn.stage,t.stage)&&!t.sourceTurn&&t.status==='done'&&!t.outline?.undone&&
    (!t.manual||!t.ideas.length||t.ideas.some(c=>c.status==='adopted'&&c.nodeId))).slice(-8).map(t=>({
    target:t.targetTitle.slice(0,160),text:(t.outline?.title??t.text).slice(0,1500),reply:t.reply.slice(0,500),
    accepted:t.ideas.flatMap(c=>c.status==='adopted'&&c.nodeId&&nodes.has(c.nodeId)?[nodes.get(c.nodeId)!.title.slice(0,160)]:[]),
    held:t.ideas.filter(c=>c.status==='held').map(c=>c.title.slice(0,100))
  }));
  const source=state.turns.flatMap(t=>t.outline&&!t.outline.undone?t.outline.parts:[])
    .find(p=>p.nodeId===anchor.id&&!p.detached);
  return {topic:doc.flow.title.slice(0,200),target:{title:anchor.title.slice(0,160),body:turn.stage?'':source?.quote??ideaText(anchor.body).slice(0,1600),path},
    text:turn.text,lens:turn.lens,recent,neighbors,request:turn.request,structure:turn.structure,
    decisions:state.turns.flatMap(t=>t.status==='done'&&t.outline&&!t.outline.undone?
      t.outline.parts.flatMap(p=>p.decision&&!p.detached?[{title:p.title,decision:p.decision,comment:p.comment}]:[]):[])};
}

function branch(doc:FlowDoc,parent:FlowNode,idea:BrainCandidate,manual:boolean,offers:BrainCandidate[]=[]):[Extract<Op,{op:'node.add'}>,Extract<Op,{op:'edge.add'}>]{
  const nodeId=newId('n'),edgeId=newId('e');
  const siblings=doc.nodes.filter(n=>n.parent===parent.id);
  // Keep offered siblings in visual order regardless of the order of acceptance.
  // Insert between existing siblings without rewriting their saved positions.
  const byId=new Map(siblings.map(n=>[n.id,n]));
  const later=offers.slice(offers.indexOf(idea)+1).find(c=>c.nodeId&&byId.has(c.nodeId));
  const nextSibling=later?.nodeId?byId.get(later.nodeId):undefined;
  const upper=nextSibling?.order;
  const previous=siblings.reduce((v,n)=>n.order<(upper??Infinity)?Math.max(v,n.order):v,-Infinity);
  const order=upper===undefined?(previous===-Infinity?0:previous+1):
    previous===-Infinity?upper-1:(previous+upper)/2;
  let x=parent.x+(doc.flow.layout==='LR'?260:0),y=parent.y+(doc.flow.layout==='LR'?0:146);
  const before=doc.flow.arrange==='free'&&nextSibling;
  if(before){
    if(doc.flow.layout==='LR')y=before.y-108;else x=before.x-220;
  }
  for(let i=0;i<=doc.nodes.length&&doc.nodes.some(n=>(n.group??null)===(parent.group??null)&&Math.abs(n.x-x)<200&&Math.abs(n.y-y)<95);i++){
    if(doc.flow.layout==='LR')y+=before?-108:108;else x+=before?-220:220;
  }
  const style=manual?{shape:'rounded' as const}:idea.kind==='question'?{shape:'bubble' as const,fill:'#1456a2',text:'#ffffff'}:
    idea.kind==='risk'?{shape:'memo' as const,fill:'#ffc448',text:'#251800'}:
    idea.kind==='test'?{shape:'rounded' as const,fill:'#006654',text:'#ffffff'}:{shape:'rounded' as const};
  Object.assign(idea,{status:'adopted',nodeId,edgeId,adoptedRev:doc.flow.rev+1});
  return [{op:'node.add',node:{id:nodeId,title:idea.title,body:idea.why,kind:'draft',style,
    parent:parent.id,order,...(parent.group?{group:parent.group}:{}),x,y}},
    {op:'edge.add',edge:{id:edgeId,source:parent.id,target:nodeId,relation:'자유',label:''}}];
}

// Build against a local projection so later parts see every earlier sibling and parent.
function mapOutline(doc:FlowDoc,turn:BrainTurn,outline:BrainOutline|undefined,first:boolean,graphValue:unknown,protectedLabels:string[]=[]):Op[]{
  if(!outline||typeof outline.title!=='string'||!outline.title.trim()||outline.title.length>48||Object.keys(outline).length!==2||
    !Array.isArray(outline.parts)||!outline.parts.length||outline.parts.length>16)throw new Error('invalid outline');
  const projected={...doc,nodes:[...doc.nodes]},anchor=validTarget(doc,turn.targetId);
  const added:FlowNode[]=[],parts:MappedPart[]=[],ops:Op[]=[];
  // Only summaries cross into the public document, edit log and live edit stream.
  const graph=checkedGraph(graphValue,outline.parts.length);
  const privateText=[...privateFragments(turn.text,outline.parts),...protectedLabels];
  const summary=(value:string,fallback:string)=>privateText.some(q=>value.includes(q))||graph?.links.some(l=>value.includes(l.label))?fallback:value;
  const heading=summary(outline.title,turnText(turn,placeholder));
  const depths:number[]=[];
  let marked=0;
  for(const part of outline.parts){
    const {quote,parent,mark,comment}=part;
    if(Object.keys(part).length!==5||typeof part.title!=='string'||!titleKey(part.title)||part.title.length>48||
      typeof quote!=='string'||!quote.trim()||quote.length>400||
      !turn.text.includes(quote)||!Number.isSafeInteger(parent)||parent< -1||parent>=added.length||
      !['none','risk','question','alternative','discussion'].includes(mark)||typeof comment!=='string'||
      (mark==='none'?comment!=='':!comment.trim()||comment.length>240||++marked>4))
      throw new Error('invalid part');
    const depth=parent===-1?1:depths[parent]+1;
    if(depth>5)throw new Error('invalid depth');
    depths.push(depth);
    const title=summary(part.title,turnText(turn,'항목 {0}',parts.length+1));
    const source=parent===-1?anchor:added[parent];
    if(projected.nodes.some(n=>n.parent===source.id&&titleKey(n.title)===titleKey(title)))throw new Error('duplicate part');
    const [node,edge]=branch(projected,source,{id:randomUUID(),status:'open',kind:'idea',title,why:''},true);
    edge.edge.style={pattern:'solid'};
    const mapped=normalizeNode(node.node);
    added.push(mapped);
    projected.nodes.push(mapped);
    ops.push(node,edge);
    parts.push({title,quote,parent,mark,comment,nodeId:mapped.id,edgeId:edge.edge.id});
  }
  if(first){
    ops.unshift({op:'flow.update',set:{title:heading}},{op:'node.update',id:anchor.id,set:{title:heading}});
    turn.targetTitle=heading;
  }
  turn.outline={title:heading,parts,appliedRev:doc.flow.rev+1};
  if(graph)turn.graph=graph;
  return ops;
}

export class Brainstorm {
  private jobs=new Map<string,{id:string;controller:AbortController}>();
  constructor(private store:Store,private editing:Editing,private generate:BrainGenerator,private now:()=>number,
    private notify:(id:string,version:number)=>void,private mine:()=>AssistantSettings|undefined=()=>store.setting('assistant')){}
  /** Boards without a choice of their own are answered by the model this person uses everywhere. */
  defaults(){return brainChoice(this.mine());}
  private board(id:string){
    const doc=this.editing.doc(id);
    if(doc.flow.mode!=='concept'||!doc.flow.brainstorm)throw new ApiError(400,authorText('브레인스토밍 보드를 선택하세요.'));
    return doc;
  }
  private load(id:string):BrainState{
    return this.store.setting(`brain:${id}`)??{version:0,turns:[]};
  }
  private commit(doc:FlowDoc,state:BrainState,ops:Op[]=[],actor='',ts=new Date(this.now()).toISOString()){
    const {id,rev}=doc.flow;
    const saved=this.store.transaction(()=>{
      if(this.load(id).version!==state.version||this.board(id).flow.rev!==rev)return conflict();
      const edit=ops.length?this.editing.applyAndSave(id,ops,actor,ts,{baseRev:rev}):null;
      state.version++;
      this.store.setSetting(`brain:${id}`,state);
      return edit;
    });
    const job=this.jobs.get(id);
    if(job&&state.turns.some(t=>t.id===job.id&&t.status==='stale'))this.stop(id);
    return saved;
  }
  read(id:string){
    const doc=this.board(id);
    const state=this.load(id);
    const changes=changesSince(this.store,doc,state.turns.reduce((rev,t)=>Math.min(rev,t.rev),doc.flow.rev));
    let dirty=false,decisionRemoved=false;
    for(const t of state.turns){
      if(t.status==='pending'&&this.jobs.get(id)?.id!==t.id){
        t.status='error';t.error=turnText(t,'이전 대화가 중단됐습니다. 다시 제안을 요청할 수 있습니다.');
        dirty=true;
      }
      const outline=t.outline;
      if(outline&&!outline.undone){
        const changed=changes.changed(t,outline.appliedRev);
        for(const part of outline.parts){
          const parent=part.parent===-1?undefined:outline.parts[part.parent];
          const detached = changed || parent?.detached || changes.invalidPart(part,parent?.nodeId??t.targetId,outline.appliedRev);
          if (!part.detached && detached) {
            part.detached = true;
            if (part.decision) {
              decisionRemoved = true;
              if (changes.recoverableSource(t)) part.detachedDecision = part.decision;
            }
            delete part.decision;
            dirty = true;
          } else if (part.detached && !detached) {
            delete part.detached;
            if (part.detachedDecision) part.decision = part.detachedDecision;
            delete part.detachedDecision;
            dirty = true;
          }
        }
      }
      for(const idea of t.ideas){
        if(idea.status==='adopted'&&changes.detached(idea)){
          if (idea.nodeId && idea.edgeId && idea.adoptedRev !== undefined && changes.removable(idea.nodeId, idea.edgeId))
            idea.detachedAdoption = { nodeId: idea.nodeId, edgeId: idea.edgeId, adoptedRev: idea.adoptedRev };
          delete idea.nodeId;delete idea.edgeId;delete idea.adoptedRev;
          dirty=true;
        } else if (idea.detachedAdoption && !changes.detached(idea.detachedAdoption)) {
          Object.assign(idea, idea.detachedAdoption);
          delete idea.detachedAdoption;
          dirty = true;
        }
      }
      if(t.status==='done'&&!t.manual&&t.ideas.some(i=>i.status!=='adopted')&&changes.changed(t)){
        t.status='stale';
        dirty=true;
      }
    }
    if(decisionRemoved)invalidateProposals(state);
    if(invalidateSources(state,changes))dirty=true;
    if(dirty)this.commit(doc,state);
    return state;
  }
  private undoOutline(doc:FlowDoc,state:BrainState,turn:BrainTurn):Op[]{
    const outline=turn.outline;
    if(turn.status!=='done'||!outline||outline.undone||outline.parts.some(p=>p.detached))return conflict();
    const nodes=new Set(outline.parts.map(p=>p.nodeId)),edges=new Set(outline.parts.map(p=>p.edgeId));
    const ids=new Set([...nodes,...edges]);
    if(this.store.oplog(doc.flow.id,outline.appliedRev,true).some(row=>row.ops.some(op=>'id' in op&&ids.has(op.id))||
      row.effects?.some(e=>ids.has(e.id))))return conflict('그린 뒤 편집한 항목이 있어 그대로 보존했습니다.');
    if(doc.nodes.some(n=>!nodes.has(n.id)&&(nodes.has(n.parent??'')||nodes.has(n.group??'')))||
       doc.edges.some(e=>!edges.has(e.id)&&(nodes.has(e.source)||nodes.has(e.target)))||
       state.turns.some(t=>nodes.has(t.targetId))||this.store.threads(doc.flow.id).some(t=>ids.has(t.target_id??''))||
       this.store.setting(`lab:${doc.flow.id}`)?.entries.some(e=>ids.has(e.target.id)))
      return conflict('다른 생각이나 주석과 연결된 구조입니다. 그대로 보존했습니다.');
    if(outline.parts.some(p=>p.decision))invalidateProposals(state);
    outline.undone=true;
    invalidateSources(state);
    return [...outline.parts].reverse().map(p=>({op:'node.delete',id:p.nodeId}));
  }
  private undo(doc:FlowDoc,state:BrainState,idea:BrainCandidate):Op[]{
    const {nodeId,edgeId,adoptedRev}=idea;
    if(!nodeId||!edgeId||!adoptedRev||idea.status!=='adopted')return conflict();
    const ids=new Set([nodeId,edgeId]);
    if(!doc.nodes.some(n=>n.id===nodeId)||!doc.edges.some(e=>e.id===edgeId)||
       doc.nodes.some(n=>n.parent===nodeId||n.group===nodeId)||
       doc.edges.some(e=>e.id!==edgeId&&(e.source===nodeId||e.target===nodeId))||
       state.turns.some(t=>t.targetId===nodeId)||this.store.threads(doc.flow.id).some(t=>ids.has(t.target_id??''))||
       this.store.setting(`lab:${doc.flow.id}`)?.entries.some(e=>ids.has(e.target.id))||
       this.store.oplog(doc.flow.id,adoptedRev,true).some(row=>row.ops.some(op=>'id' in op&&ids.has(op.id))||
         row.effects?.some(e=>ids.has(e.id))))
      return conflict('이미 편집했거나 다른 생각과 연결된 가지입니다. 그대로 보존했습니다.');
    idea.status='open';
    delete idea.nodeId;delete idea.edgeId;delete idea.adoptedRev;
    return [{op:'node.delete',id:nodeId}];
  }
  command(id:string,actor:string,body:Record<string,unknown>){
    const doc=this.board(id),state=this.read(id);
    const action=body.action;
    const ts=new Date(this.now()).toISOString();
    const sourceTurn=body.sourceTurn,focus=parseFocus(body),stage=parseStage(body);
    if(body.sourceParts!==undefined||(sourceTurn!==undefined&&
      (action!=='ask'||body.structure!==true||typeof sourceTurn!=='string'||!sourceTurn.trim())))
      throw new ApiError(400,authorText('기존 구조를 선택하세요.'));
    if(action==='ask'||action==='write'){
      if(['model','effort','request','config','mode'].some(key=>key in body))
        throw new ApiError(400,authorText('모델은 보드 설정에서 선택하고 expected로 확인하세요.'));
      if((action==='write'&&(body.structure!==undefined||body.deep!==undefined||body.expected!==undefined))||
         (body.deep!==undefined&&typeof body.deep!=='boolean')||
         (body.structure!==undefined&&typeof body.structure!=='boolean'))
        throw new ApiError(400,authorText('요청 방식을 확인하세요.'));
    }
    const raw=action==='ask'||action==='write'?text(body.text,'생각'):'';
    const input=action==='ask'&&body.structure===true?raw:raw.trim();
    const prior=state.turns.find(t=>t.id===body.requestId);
    if((action==='ask'||action==='write')&&prior){
      if(!sameStage(prior.stage,stage))return conflict();
      if(prior.focus?.turnId!==focus?.turnId||prior.focus?.start!==focus?.start||prior.focus?.end!==focus?.end)return conflict();
      if(prior.sourceTurn!==sourceTurn||prior.text!==input||prior.targetId!==body.targetId||!!prior.manual!==(action==='write')||
         (action==='ask'&&(prior.lens!==body.lens||!!prior.structure!==!!body.structure||
           (!prior.request&&body.deep!==undefined)||(prior.request?.reason==='once')!==!!body.deep)))return conflict();
      if(action==='ask')checkExpected(body.expected,prior.request);
      return state;
    }
    if(integer(body.version,'version')!==state.version||integer(body.rev,'rev')!==doc.flow.rev)return conflict();
    let ops:Op[]=[], launch:{turn:AuthoredTurn;input:BrainInput;first:boolean}|undefined;
    if(action==='reference'){
      if(!setReference(state,body))return state;
    }else if(action==='route'){
      if(!setRoute(state,body))return state;
    }else if(action==='renameLink'){
      if(!renameLink(state,body))return state;
    }else if(action==='config'){
      // Without a choice of its own the board goes back to the personal one.
      if(body.config===null)delete state.config;
      else state.config=configFor(body.config);
    }else if(action==='ask'||action==='write'){
      const manual=action==='write',target=validTarget(doc,text(body.targetId,'targetId'));
      const requestId=text(body.requestId,'requestId');
      if(raw.length>12000||!/^[-_a-zA-Z0-9]{8,80}$/.test(requestId))throw new ApiError(400,authorText('생각의 길이와 요청 번호를 확인하세요.'));
      const lens=manual?'explore':body.lens;
      if(lens!=='explore'&&lens!=='challenge'&&lens!=='narrow')throw new ApiError(400,authorText('대화 방식을 선택하세요.'));
      if(!manual&&this.jobs.has(id))return conflict('앞선 답을 기다리거나 멈춘 뒤 다시 보내세요.');
      const turn:AuthoredTurn={locale:requestLocale(),id:requestId,targetId:target.id,targetTitle:target.title,rev:doc.flow.rev,text:input,lens,
        status:manual?'done':'pending',reply:'',understanding:'',ideas:[],createdAt:ts,manual};
      if(!manual){
        turn.request=brainRequest(state.config===undefined?this.defaults():configFor(state.config),lens,body.deep===true);
        checkExpected(body.expected,turn.request);
        turn.structure=body.structure===true;
      }
      const line=input.trim().split('\n')[0];
      const heading=turn.structure?turnText(turn,placeholder):Array.from(line).length>26?Array.from(line.split(/(?<=[.!?])\s/)[0]).slice(0,26).join('').trim():line;
      const first=emptyBrain(doc,target,state.turns);
      // A paused room can reopen with its entire edit history. Keep ordinary questions private.
      const privateAsk=first&&!manual&&!turn.structure&&(this.store.rooms.enabled(id)||this.store.rooms.paused(id));
      if(first&&!privateAsk){
        ops=[{op:'flow.update',set:{title:heading}},{op:'node.update',id:target.id,set:{title:heading,body:turn.structure||heading===input?'':input}}];
        turn.rev++;turn.targetTitle=heading;
      }else if(manual){
        const c:BrainCandidate={id:randomUUID(),title:heading,why:heading===input?'':input,kind:'idea',status:'open'};
        turn.ideas.push(c);ops=branch(doc,target,c,true);
      }
      if(!manual){
        if(stage)turn.stage=stage;
        const prompt=promptData(doc,target,state,turn);
        if(stage){
          const context=stageContext(state,target.id,stage,prompt.neighbors);
          if(!context)return conflict('원문과 연결된 작동 단계나 연결을 다시 선택하세요.');
          prompt.stage=context;
        }
        if(focus){
          const context=focusContext(state.turns.find(t=>t.id===focus.turnId),target.id,focus);
          if(!context)return conflict('원문과 연결된 항목을 다시 선택하세요.');
          turn.focus=focus;
          prompt.focus=context;
        }
        if(typeof sourceTurn==='string'){
          const parts=graphParts(state.turns.find(t=>t.id===sourceTurn),turn);
          if(!parts)return conflict('원문과 연결된 구조를 다시 선택하세요.');
          turn.sourceTurn=sourceTurn;
          prompt.sourceParts=parts.map(({title,quote,parent,mark,comment})=>({title,quote,parent,mark,comment}));
        }
        if(first){prompt.topic=heading;prompt.target.title=heading;}
        launch={turn,input:prompt,first};
      }
      state.turns.push(turn);
    }else{
      const turn=state.turns.find(t=>t.id===body.turnId);
      if(!turn)return conflict();
      if(action==='undoOutline')ops=this.undoOutline(doc,state,turn);
      else if(action==='mark'){
        const part=turn.outline?.parts.find(p=>p.nodeId===body.nodeId);
        if(turn.status!=='done'||turn.outline?.undone||!part||part.detached)return conflict();
        if((part.decision??'open')===body.decision)return state;
        if(body.decision==='open')delete part.decision;
        else if(body.decision==='keep'||body.decision==='discuss')part.decision=body.decision;
        else throw new ApiError(400,authorText('표시 방법을 확인하세요.'));
        invalidateProposals(state);
      }else if(action==='cancel'){
        if(turn.status!=='pending')return conflict();
        turn.status='canceled';
      }else{
        const idea=turn.ideas.find(c=>c.id===body.ideaId);
        if(!idea)return conflict();
        if(action==='undo')ops=this.undo(doc,state,idea);
        else if(action==='hold'&&idea.status==='open')idea.status='held';
        else if(action==='restore'&&idea.status==='held')idea.status='open';
        else if(action==='adopt'&&idea.status==='open'&&turn.status==='done'){
          if(turn.manual&&changesSince(this.store,doc,turn.rev).changed(turn))return conflict();
          if(!turn.manual){
            const copied=(s:string)=>!!s.trim()&&(idea.title.includes(s.trim())||idea.why.includes(s.trim()));
            // A later suggestion may repeat a previous selection through recent replies.
            // Use the stored range even after the source has been detached.
            const originals=new Map(state.turns.filter(t=>t.structure&&!t.sourceTurn).map(t=>[t.id,t.text]));
            const protectedText=state.retiredLinkLabels?.some(copied)||state.turns.some(source=>{
              if(source.focus){
                const {turnId,start,end}=source.focus;
                const raw=originals.get(turnId);
                if(raw&&copied(raw.slice(start,end)))return true;
              }
              if([source.graph,source.previousGraph].some(graph=>graph?.links.some(l=>copied(l.label))))return true;
              if(!source.structure||source.sourceTurn)return false;
              return copied(source.text)||source.outline?.parts.some(p=>copied(p.quote))||segmentsFor(source.text).some(copied);
            });
            const selection=turn.focus&&focusContext(state.turns.find(t=>t.id===turn.focus!.turnId),turn.targetId,turn.focus);
            if(turn.focus&&!selection)return conflict();
            const stage=turn.stage&&stageContext(state,turn.targetId,turn.stage);
            if(turn.stage&&!stage)return conflict();
            if(protectedText||stage?.adjacent.some(edge=>copied(edge.label))||selection&&[selection.quote,selection.before,selection.after].some(copied))
              return conflict('원문을 인용한 제안입니다. 원문을 제외한 요약을 요청하세요.');
          }
          const key=titleKey(idea.title);
          if(doc.nodes.some(n=>n.parent===turn.targetId&&titleKey(n.title)===key))
            return conflict('같은 제목의 가지가 이미 있습니다.');
          ops=branch(doc,validTarget(doc,turn.targetId),idea,!!turn.manual,turn.ideas);
        }else return conflict();
      }
    }
    const edit=this.commit(doc,state,ops,actor,ts);
    if(action==='cancel')this.stop(id);
    if(edit)this.editing.emitEdit(id,ops,actor,edit.rev,edit.threadChanges);
    if(launch){
      const controller=new AbortController();
      this.jobs.set(id,{id:launch.turn.id,controller});
      const {turn,input,first}=launch;
      void withLocale(turn.locale??'ko',()=>this.run(id,turn.id,input,controller.signal,actor,JSON.stringify(state.config??defaultBrain),first)).catch(()=>{
        // run releases the job before storing. Recover only a still-pending turn.
        if(controller.signal.aborted)return;
        try{
          const recovered=this.read(id);
          this.notify(id,recovered.version);
        }catch{ /* A lasting storage outage is retried by the next read. */ }
      });
    }
    this.notify(id,state.version);
    return state;
  }
  private async run(id:string,turnId:string,input:BrainInput,signal:AbortSignal,actor:string,requestedConfig:string,first:boolean){
    let result:Awaited<ReturnType<BrainGenerator>>|undefined,reason='';
    // Never return process logs or model text as an error.
    try{result=await this.generate(input,signal);}catch(e){if(e instanceof BrainUnavailable)reason=e.message;}
    if(signal.aborted||this.jobs.get(id)?.id!==turnId)return;
    let state:BrainState,doc:FlowDoc|undefined;
    try{
      doc=this.store.doc(id);
      if(!doc)return;
      // A deleted or edited source may have removed a decision since the last read.
      state=this.read(id);
    }finally{
      if(this.jobs.get(id)?.id===turnId)this.jobs.delete(id);
    }
    const turn=state.turns.find(t=>t.id===turnId);
    if(!turn||turn.status!=='pending'){
      this.notify(id,state.version);
      return;
    }
    let ops:Op[]=[];
    if((turn.structure&&JSON.stringify(state.config??defaultBrain)!==requestedConfig)||
      changesSince(this.store,doc,turn.rev).changed(turn)){turn.status='stale';turn.error=turnText(turn,'질문한 생각이 바뀌었습니다. 새 내용으로 다시 물어보세요.');}
    else if(!result){turn.status='error';turn.error=reason||turnText(turn,'이 설정으로 응답을 받지 못했습니다. 원문은 남아 있습니다. 다시 시도하거나 모델을 선택하세요.');}
    else{
      try{
        if(typeof result.reply!=='string'||typeof result.understanding!=='string'||!Array.isArray(result.ideas))
          throw new Error('invalid response');
        if(turn.structure?result.ideas.length>0:result.outline!==undefined||result.graph!==undefined)
          throw new Error('unexpected response mode');
        if(turn.sourceTurn){
          const parts=graphParts(state.turns.find(t=>t.id===turn.sourceTurn),turn);
          const graph=checkedGraph(result.graph,parts?.length??0);
          if(!graph||result.outline!==undefined)throw new Error('invalid graph');
          // A successful regeneration starts with no references. Explicit stage questions keep their owner.
          const previous=currentPlans(state.turns).get(turn.sourceTurn);
          if(previous&&state.references?.length)
            invalidateReaders(state,new Set(state.references.filter(r=>r.turnId===previous).map(r=>r.to)));
          turn.graph=graph;
        }else if(turn.structure)ops=mapOutline(doc,turn,result.outline,first,result.graph,state.retiredLinkLabels);
        else turn.ideas=result.ideas.map(({title,kind,why})=>({id:randomUUID(),status:'open',title,kind,why}));
        turn.status='done';turn.reply=result.reply;turn.understanding=result.understanding;
      }catch{
        turn.status='error';
        turn.error=turnText(turn,turn.sourceTurn?'작동 흐름의 근거를 확인하지 못해 관계도를 그리지 않았습니다. 기존 항목은 그대로 남습니다.':
          '응답 형식을 확인할 수 없습니다. 다시 요청하세요.');
      }
    }
    const edit=this.commit(doc,state,ops,actor);
    if(edit)this.editing.emitEdit(id,ops,actor,edit.rev,edit.threadChanges);
    this.notify(id,state.version);
  }
  stop(id:string){const j=this.jobs.get(id);this.jobs.delete(id);j?.controller.abort();}
  close(){for(const id of this.jobs.keys())this.stop(id);}
}
