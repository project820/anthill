import { AGENT_NAMES, baseSize, freePlace, newId, tr, type AgentName, type FlowDoc, type FlowNode, type Op, type PresenceParticipant } from '@aflow/core';
import { ApiError, integer, text } from './errors.ts';
import type { Editing } from './editing.ts';
import { requestLocale } from './language.ts';

const conflict = (message: string): never => { throw new ApiError(409, message); };

function location(doc: FlowDoc, anchor: string) {
  if (anchor === 'root') return {};
  const nodes = doc.nodes.filter(n => n.id === anchor || n.title === anchor);
  const namedEdge = doc.edges.find(e => e.id === anchor);
  if (nodes.length + Number(!!namedEdge) !== 1) return conflict('위치가 불분명합니다. 노드나 선 한 곳을 선택하세요.');
  const node = nodes[0];
  const concept = doc.flow.mode === 'concept';
  const outgoing = node ? doc.edges.filter(e=>e.source===node.id) : [];
  const edge = namedEdge ?? (concept ? undefined : outgoing[0]);
  if (node && !concept && outgoing.length > 1) return conflict('여러 갈래가 있습니다. 추가할 선을 선택하세요.');
  const source = node ?? doc.nodes.find(n=>n.id===edge?.source);
  const target = edge && doc.nodes.find(n=>n.id===edge.target);
  if (!source || source.kind==='group' || target?.kind==='group' || (edge && source.group != target?.group))
    return conflict('그룹 경계에서는 내부의 연결 위치를 직접 지정하세요.');
  if (!concept && (source.kind==='end' || source.kind==='note' || (!edge && ['decision','approval'].includes(source.kind))))
    return conflict('이 노드 다음에는 바로 연결할 수 없습니다. 실행할 선을 선택하세요.');
  if (edge && doc.flow.edge_types?.some(t=>t.id===edge.type && !t.exec))
    return conflict('설명용 선에는 실행 단계를 넣을 수 없습니다.');
  return {source, target, edge};
}

export function quickAdd(editing: Editing, participants: () => PresenceParticipant[], actor: string, body: Record<string, unknown>,editor=false) {
  const requested = body.flow_id === undefined ? undefined : text(body.flow_id,'flow_id');
  const views = requested && body.anchor !== undefined ? [] : participants().filter(v=>!requested || v.flow_id===requested);
  const ids = new Set(views.map(v=>v.flow_id));
  const flowId = requested ?? (ids.size===1 ? views[0].flow_id : conflict('대상 보드를 하나로 정하거나 flow_id를 지정하세요.'));
  const doc = editing.doc(flowId);
  const rev = doc.flow.rev;
  if (body.base_rev !== undefined && integer(body.base_rev,'base_rev')!==rev) return conflict('보드가 바뀌었습니다. 위치를 다시 확인하세요.');
  const concept = doc.flow.mode==='concept';
  if (body.agent!==undefined && !AGENT_NAMES.includes(body.agent as AgentName)) throw new ApiError(400,'알 수 없는 담당입니다.');
  const title = body.title===undefined ? tr(requestLocale(), '새 노드') : text(body.title,'title').trim();
  if (title.length>160) throw new ApiError(400,'제목은 160자 이내로 입력하세요.');
  const selected = new Set(views.flatMap(v=>v.selection.map(item=>item.id)));
  if (views.length>1 && selected.size && views.some(v=>!v.selection.length)) return conflict('여러 창이 열려 있습니다. 위치를 명시하세요.');
  const anchor = body.anchor==='@start' ? doc.nodes.find(n=>n.kind==='start')?.id : body.anchor!==undefined ? text(body.anchor,'anchor') :
    selected.size>1 ? conflict('서로 다른 항목이 선택됐습니다. 추가할 위치를 지정하세요.') :
    [...selected][0] ?? 'root';
  if (!anchor) return conflict('시작 노드가 없습니다. 추가할 위치를 지정하세요.');
  const {source,target,edge} = location(doc,anchor);
  const id = newId();
  const parent = source?.id ?? null;
  const vertical = doc.flow.layout==='TB';
  const node: FlowNode = {
    id, title, kind:'draft', body:'', parent, group:source?.group ?? null,
    order: target?.parent===parent ? target.order : doc.nodes.reduce((max,n)=>n.parent===parent ? Math.max(max,n.order+1) : max,0),
    x: source ? source.x+(vertical?0:240) : 0, y:source ? source.y+(vertical?120:0) : 0, pinned:false,
  };
  if (body.body !== undefined) node.body = text(body.body,'body');
  if (body.agent !== undefined) {
    node.kind='agent';
    node.agent=body.agent as AgentName;
  }
  if (doc.flow.arrange==='free') {
    const used = doc.nodes.filter(n=>n.group==node.group);
    if (used.some(n=>n.link)) Object.assign(node, freePlace(doc, node.group ?? null, node, baseSize(node, doc.flow.layout)));
    else while (used.some(n=>Math.abs(n.x-node.x)<210 && Math.abs(n.y-node.y)<90)) {
      if (vertical) node.x+=230; else node.y+=110;
    }
  }
  const ops: Op[] = [{op:'node.add',node}];
  if (edge && source && target) {
    ops.push({op:'edge.update',id:edge.id,set:{target:id,target_port:null}},
      {op:'edge.add',edge:{id:newId('e'),source:id,target:target.id,...(edge.target_port ? {target_port:edge.target_port}:{}),label:''}});
    const update: Partial<FlowNode> = {};
    if (target.parent===parent) update.parent=id;
    if (Object.keys(update).length) ops.push({op:'node.update',id:target.id,set:update});
  } else if (source) ops.push({op:'edge.add',edge:{id:newId('e'),source:source.id,target:id,label:''}});
  const result=editing.edit(flowId,ops,actor,rev,undefined,editor);
  return {flow_id:flowId,rev:result.rev,created:true,id,title,kind:node.kind,after:parent,before:target?.id};
}

export function quickEdit(editing: Editing, participants:()=>PresenceParticipant[], actor:string, body:Record<string,unknown>,editor=false) {
  const requested=body.flow_id===undefined ? undefined : text(body.flow_id,'flow_id');
  const views=requested && body.target!==undefined ? [] : participants().filter(v=>!requested || v.flow_id===requested);
  const flows=new Set(views.map(v=>v.flow_id));
  const flowId=requested ?? (flows.size===1?views[0].flow_id:conflict('수정할 보드를 지정하세요.'));
  const doc=editing.doc(flowId);
  if (body.base_rev!==undefined && integer(body.base_rev,'base_rev')!==doc.flow.rev) return conflict('변경분을 확인하세요.');
  const selected=new Set(views.flatMap(v=>v.selection.map(s=>s.id)));
  const key=body.target===undefined ? (selected.size===1 && views.every(v=>v.selection.length)?[...selected][0]:conflict('항목을 하나만 선택하세요.')) : text(body.target,'target');
  const nodes=doc.nodes.filter(n=>n.id===key || n.title===key);
  const edges=doc.edges.filter(e=>e.id===key || e.label===key);
  if(nodes.length+edges.length!==1) return conflict('같은 이름이 여러 개이거나 대상이 없습니다. ID를 지정하세요.');
  const title=body.rename===undefined?undefined:text(body.rename,'rename').trim();
  const description=body.body===undefined?undefined:text(body.body,'body');
  if (!title && !description && !body.agent) throw new ApiError(400,'변경 사항이 없습니다.');
  const item=nodes[0]??edges[0];
  if(body.agent!==undefined && (!AGENT_NAMES.includes(body.agent as AgentName) || nodes[0]?.kind!=='agent'))
    throw new ApiError(400,'에이전트 단계의 담당만 지정할 수 있습니다.');
  const op:Op=nodes.length ? {op:'node.update',id:item.id,set:{
    ...(title && {title}),...(description && {body:description}),
    ...(body.agent && body.agent!==nodes[0].agent ? {agent:body.agent as AgentName,model:null,effort:null}:{})
  }} : {op:'edge.update',id:item.id,set:{...(title && {label:title}),...(description && {description})}};
  const {rev}=editing.edit(flowId,[op],actor,doc.flow.rev,undefined,editor);
  return {flow_id:flowId,id:item.id,rev,updated:Object.keys(op.set)};
}
