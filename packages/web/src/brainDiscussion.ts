import {ui} from './i18n.ts';
import {modelName} from './modelChoice.ts';
import {effortLabels} from './harness.tsx';
import {type BrainRequest,type BrainTurn,type FlowNode,type MappedPart} from '@aflow/core';

export function requestLabel(r:BrainRequest){
  return modelName(r.model,r.agent??'codex')+' · '+(effortLabels[r.effort]??r.effort);
}
export function turnLabel(t:BrainTurn){
  if(t.manual)return ui('직접 작성');
  if(!t.request)return ui('요청 모델 기록 없음');
  return ui(t.request.reason==='once'?'{0} · 이번만 요청':t.request.reason==='review'?'{0} · 자동 심화 요청':'{0} 요청', requestLabel(t.request));
}

// Suggest mapping for passages and lists. A question or a short thought stays in free conversation.
export function hasStructure(value:string){
  const s=value.trim();
  if(s.length<20)return false;
  return s.length>210 || s.split(/\n+/).filter(l=>l.trim().length>=4).length>=3 ||
    s.split(/(?:[.!?]\s+|[。！？]\s*|[→⇒]|->|(?:^|\s)\d+[.)]\s+)/).filter(l=>l.trim().length>=4).length>=3 ||
    (s.length>65&&s.split(/(?:그다음|그 다음|그리고|그런데|마지막|우선|이후|다음으로|먼저|하고[ ,]|하면[ ,])/).length>=4);
}

export type DiscussionEntry={turn:BrainTurn;part:MappedPart;node:FlowNode};
export function discussionIndex(turns:BrainTurn[],nodes:FlowNode[]){
  const byId=new Map(nodes.map(n=>[n.id,n]));
  const entries=new Map<string,DiscussionEntry>();
  const markers=new Map<string,{kind:'question'|'risk'|'alternative'|'discussion';comment:string;decision?:'keep'|'discuss'}>();
  for(const turn of turns){
    if(!turn.outline||turn.outline.undone||turn.status!=='done')continue;
    for(const part of turn.outline.parts){
      const node=byId.get(part.nodeId);
      if(!node||part.detached)continue;
      entries.set(node.id,{node,turn,part});
      if(part.mark!=='none')markers.set(node.id,{kind:part.mark,comment:part.comment,decision:part.decision});
    }
  }
  return {entries,markers};
}

export function nextIssue(parts:MappedPart[],id:string,entries:Map<string,DiscussionEntry>){
  const i=parts.findIndex(p=>p.nodeId===id);
  return [...parts.slice(i+1),...parts.slice(0,i)].find(p=>p.nodeId!==id&&p.mark!=='none'&&!p.decision&&entries.has(p.nodeId));
}
