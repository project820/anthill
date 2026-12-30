import {ui} from './i18n.ts';
import type {BrainFocus,BrainGraph,BrainStage,BrainTurn} from '@aflow/core';

// Without action links, group only the explicit sections. Do not infer a
// sequence from their order in the text.
export function boardSource(turns:BrainTurn[],prefer?:string){
  const usable=(t:BrainTurn)=>t.status==='done'&&!!t.outline&&!t.outline.undone;
  const source=turns.find(t=>t.id===prefer&&usable(t))??turns.findLast(usable);
  if(!source?.outline)return;
  const parts=source.outline.parts;
  const belongs=(t:BrainTurn)=>t.id===source.id||t.sourceTurn===source.id;
  const attempt=turns.findLast(t=>t.sourceTurn===source.id);
  const plan=turns.findLast(t=>belongs(t)&&t.status==='done'&&t.graph);
  const previous=!plan?turns.findLast(t=>belongs(t)&&t.previousGraph)?.previousGraph:undefined;
  const graph=plan?.graph??previous;
  const groups:BrainGraph=graph??{
    steps:parts.map((p,i)=>({actor:ui('원문 항목'),title:p.title,parts:[i]})),
    links:parts.flatMap((p,i)=>p.parent<0?[]:[{from:p.parent,to:i,basis:i,label:ui('세부 항목')}])
  };
  return {source,parts,plan,graph,groups,attempt,older:!!previous,detached:parts.some(p=>p.detached)};
}
export type BoardSource=NonNullable<ReturnType<typeof boardSource>>;
export function stageFor(board:BoardSource|undefined,id:string,step?:number,link?:number):BrainStage|undefined{
  if(!board?.plan?.graph||board.detached)return;
  const graph=board.plan.graph,edge=link===undefined?undefined:graph.links[link];
  const at=edge?.from??step;
  if(at===undefined||!graph.steps[at])return;
  if(link===undefined?!graph.steps[at].parts.some(p=>board.parts[p]?.nodeId===id):
    !edge||board.parts[edge.basis]?.nodeId!==id)return;
  return {turnId:board.plan.id,step:at,...(link!==undefined?{link}:{})};
}
export function turnsAt(turns:BrainTurn[],id?:string,picked?:string,stage?:BrainStage,line?:BrainFocus){
  const matches=(t:BrainTurn)=>t.targetId===id&&t.stage?.turnId===stage?.turnId&&
    t.stage?.step===stage?.step&&t.stage?.link===stage?.link&&
    t.focus?.turnId===line?.turnId&&t.focus?.start===line?.start&&t.focus?.end===line?.end;
  const chosen=turns.find(t=>t.id===picked);
  return turns.find(t=>t.id===(chosen?.sourceTurn??picked)&&matches(t))??
    turns.findLast(t=>!t.manual&&!t.sourceTurn&&matches(t));
}
export function structureFor(phase:boolean,line:boolean,manual:boolean|undefined,automatic:boolean){
  return !phase&&!line&&(manual??automatic);
}
