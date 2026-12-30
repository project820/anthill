import { ui } from './i18n.ts';
import type {CSSProperties,MouseEvent} from 'react';
import {brainKinds,type BrainCandidate} from '@aflow/core';
import {Icon} from './icons.tsx';

export type ProposalActions={
  busy:boolean; highlight?:string;
  onInspect:(id:string)=>void;
  onHold:(id:string)=>void;
  onAdopt:(id:string)=>void;
};

type Props={
  idea:BrainCandidate;
  row:ProposalActions;
  style?:CSSProperties;
};
const stop=(event:MouseEvent)=>event.stopPropagation();

// Offer groups contain model suggestions only. User-written branches stay on the board as nodes.
export function ProposalCard({idea,row,style}:Props){
  return <div className="brain-card nodrag nopan"
    data-idea={idea.id} data-highlight={row.highlight===idea.id} style={style}
    onClick={stop} onDoubleClick={stop}>
    <button type="button" className="brain-inspect"
      title={ui('제안 이유 보기')} aria-description={idea.why||undefined}
      onClick={()=>row.onInspect(idea.id)}>
      <span>{ui('AI {0}',ui(brainKinds[idea.kind]))} <u>{ui('확인')}</u></span>
      <strong>{idea.title}</strong>
    </button>
    <button type="button" className="brain-hold" disabled={row.busy}
      aria-label={ui('{0} 보류',idea.title)} onClick={()=>row.onHold(idea.id)}>{ui('보류')}</button>
    <button type="button" className="brain-adopt" disabled={row.busy}
      title={ui('가지로 추가')} aria-label={ui('{0} 가지로 추가',idea.title)} aria-description={ui('제안 채택')}
      onClick={()=>row.onAdopt(idea.id)}><Icon name="plus" size={14}/>{ui('추가')}</button>
  </div>;
}
