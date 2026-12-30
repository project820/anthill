import {getAppLocale, ui} from './i18n.ts';
import type {BrainReference,FlowDoc} from '@aflow/core';
import {optionsFor} from './moduleIndex.ts';
import type {BoardSource} from './unifiedPlan.ts';

export type Usage={
  kind:'settings'|'shared'|'source'|'connected';
  fields:string[];steps:number[];readers:string[];links:number;
};

function optionFields(quote:string){
  const fields=new Set<string>();
  for(const line of quote.split(/[\r\n]+/)){
    const field=optionsFor(line,{start:0,end:line.length,title:''});
    if(field)fields.add(field.title);
  }
  return [...fields];
}

export function partUsage(board:BoardSource,doc:FlowDoc,refs:BrainReference[]=[]):Map<string,Usage>{
  const {source,parts,plan}=board;
  const usage=new Map<string,Usage>();
  if(source.status!=='done'||!source.outline||source.outline.undone)return usage;
  const nodes=new Set(doc.nodes.map(n=>n.id));
  const outline=new Set(parts.map(p=>p.edgeId));
  let valid=!board.detached;
  for(const {nodeId,quote,detached} of parts){
    if(!nodes.has(nodeId)){valid=false;continue;}
    const attached=!detached&&!!quote.trim()&&source.text.includes(quote)&&!usage.has(nodeId);
    if(!attached)valid=false;
    usage.set(nodeId,{kind:'source',fields:attached?optionFields(quote):[],steps:[],readers:[],links:0});
  }

  // 자동 목차와 편집 전 배치에는 현재 사용처를 연결하지 않는다.
  if(valid&&!board.older&&board.graph&&plan?.status==='done'&&plan.graph&&
    (plan.sourceTurn??plan.id)===source.id&&plan.targetId===source.targetId&&plan.text===source.text){
    plan.graph.steps.forEach((step,index)=>{
      for(const p of new Set(step.parts)){
        if(Number.isInteger(p)&&p>=0&&p<parts.length&&parts[p])usage.get(parts[p].nodeId)?.steps.push(index);
      }
    });
    for(const {turnId,from,to} of refs){
      if(turnId!==plan.id||from===to||!usage.has(to))continue;
      const item=usage.get(from);
      if(item&&!item.readers.includes(to))item.readers.push(to);
    }
  }

  const seen=new Set<string>();
  for(const {id,source:from,target:to} of doc.edges){
    if(outline.has(id)||seen.has(id)||!nodes.has(from)||!nodes.has(to))continue;
    seen.add(id);
    for(const endpoint of new Set([from,to])){
      const item=usage.get(endpoint);
      if(item)item.links++;
    }
  }
  for(const item of usage.values()){
    // 한 단계의 근거라는 사실만으로 사용자 연결이 생기지는 않는다.
    const uses=item.steps.length+item.readers.length;
    item.kind=item.fields.length?'settings':uses>1?'shared':item.links||item.readers.length?'connected':'source';
  }
  return usage;
}

export function usageLabel(item?:Usage){
  if(!item)return;
  const numbers=new Intl.NumberFormat(getAppLocale());
  const role=item.kind==='settings'?ui('설정 {0}개',numbers.format(item.fields.length)):
    ui(item.kind==='shared'?'공유 자료':item.kind==='connected'?'연결 항목':item.steps.length?'단계 근거':'원문 항목');
  return [role,item.steps.length&&ui('사용처 {0}곳',numbers.format(item.steps.length)),
    item.readers.length&&ui('참조 {0}곳',numbers.format(item.readers.length))]
    .filter(Boolean).join(' · ');
}
