import {moduleNode,thinkable,type BrainTurn,type FlowDoc,type Thread,type ThreadAnchor} from '@aflow/core';
import type {BoardSource} from './unifiedPlan.ts';
import { localeTag } from '@aflow/core';
import { getAppLocale, ui } from './i18n.ts';
import type {Target} from './diagram.ts';

export type CommentTarget=Target & Pick<ThreadAnchor,'module'>;
export function commentKey(t:CommentTarget|null){
  return JSON.stringify([t?.type,t?.id,t?.module?.map,t?.module?.step,t?.module?.link]);
}
export function sameTarget(a:CommentTarget|null,b:CommentTarget|null){
  return a?.type===b?.type&&a?.id===b?.id&&a?.module?.map===b?.module?.map&&a?.module?.step===b?.module?.step&&a?.module?.link===b?.module?.link;
}
export function threadAt(t:Thread):CommentTarget|null{
  if(t.status==='orphaned'||t.target_type==='flow'||!t.target_id)return null;
  return {type:t.target_type,id:t.target_id,module:t.anchor.module};
}
export const displayNumber = (n:number) => new Intl.NumberFormat(localeTag(getAppLocale())).format(n);
export function moduleLabel(step:number,link?:number){
  if(link!==undefined)return ui('연결 {0}',displayNumber(link+1));
  return step<0?ui('공통 항목'):ui('모듈 {0}',displayNumber(step+1));
}

export function moduleTarget(plan:BoardSource,turns:BrainTurn[],step:number,link?:number):CommentTarget|undefined{
  if(plan.older)return;
  const map=(plan.plan??plan.source).createdAt;
  const id=moduleNode(plan.source,turns,map,step,link);
  if(id)return {type:'node',id,module:link===undefined?{map,step}:{map,step,link}};
}

export type CommentPoint={
  target:CommentTarget; title:string; kind:string; trigger:HTMLElement; detail?:HTMLElement;
  x:number; y:number; frame:HTMLElement; rev:number;
};

export function commentPointTitle(point: CommentPoint) {
  return point.title || ui(point.kind === '선' || point.target.type === 'edge' ? '이름 없는 선' : '제목 없음');
}

export function isContextEditor(element:Element){
  return !!element.closest('form,input,textarea,select,[role=textbox]')||
    !!element.closest<HTMLElement>('[contenteditable]')?.isContentEditable;
}

export function commentPoint(element:EventTarget|null,x:number,y:number,doc:FlowDoc):CommentPoint|undefined{
  if(!(element instanceof Element)||isContextEditor(element))return;
  const frame=element.closest<HTMLElement>('.canvas');
  if(!frame)return;
  const line=element.closest<HTMLElement>('[data-comment-edge],.react-flow__edge[data-id]');
  if(line){
    const id=line.dataset.commentEdge??line.dataset.id;
    const edge=doc.edges.find(e=>e.id===id);
    if(!edge)return;
    return {target:{type:'edge',id:edge.id},kind:'선',title:edge.label,trigger:line,x,y,frame,
      rev:doc.flow.rev};
  }
  const hit=element.closest<HTMLElement>('.react-flow__node[data-id]');
  if(!hit||hit.closest('.canvas')!==frame)return;
  const node=doc.nodes.find(n=>n.id===hit.dataset.id);
  if(!node)return;
  return {target:{type:'node',id:node.id},kind:node.kind==='group'?'그룹':'노드',title:node.title,
    x,y,frame,rev:doc.flow.rev,trigger:hit,detail:doc.flow.brainstorm&&thinkable(node)?hit:undefined};
}

// Generated frames and wires are only projections until the first edit.
// Their comments must use the same persisted anchor before and after that
// edit, even if a responsible node or an endpoint has since been changed.
export function discussionFor(doc:FlowDoc,selected:CommentTarget|null,plan:BoardSource|undefined,turns:BrainTurn[],threads:Thread[]=[]){
  if(!selected||selected.module)return {target:selected};
  const n=selected.type==='node'?doc.nodes.find(n=>n.id===selected.id):undefined;
  const e=selected.type==='edge'?doc.edges.find(e=>e.id===selected.id):undefined;
  const ref=e?.branchRef??n?.stageRef;
  if(!ref)return {target:selected};
  const link=e?.branchRef?.link;
  const target=plan&&ref.map===(plan.plan??plan.source).createdAt?moduleTarget(plan,turns,ref.step,link):undefined;
  if(target&&doc.nodes.some(n=>n.id===target.id))return {target,alias:selected,title:n?.title??e?.label};
  // A replaced plan cannot accept new comments. Read the old anchor
  // alongside the saved frame, but submit new comments to the live ID.
  const prior=threads.find(t=>{
    const m=t.anchor.module;
    return t.status!=='orphaned'&&t.target_type==='node'&&t.target_id&&m?.map===ref.map&&m.step===ref.step&&m.link===link;
  });
  return {target:selected,alias:prior?threadAt(prior)??undefined:undefined,title:n?.title??e?.label};
}

export function threadMatches(thread:Thread,selection:CommentTarget|null,alias?:CommentTarget){
  const target=threadAt(thread);
  return sameTarget(target,selection)||!!alias&&sameTarget(target,alias);
}
