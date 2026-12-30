import { ui } from './i18n.ts';
import type {Controller} from './BrainPanel.tsx';
import {referenceTree} from './refLinks.ts';
import {displayNumber} from './commentTarget.ts';
import {Icon} from './icons.tsx';

export function References({b}:{b:Controller}){
  const source=b.projection,turnId=source?.plan?.id,to=b.current?.id;
  if(!turnId||!source||!to||!source.parts.some(p=>p.nodeId===to))return null;
  const refs=b.data?.references?.filter(r=>r.turnId===turnId)??[];
  const upstream=referenceTree(refs,to);
  const readers=refs.filter(r=>r.from===to);
  const options=source.parts.filter(p=>!p.detached&&p.nodeId!==to&&upstream.get(p.nodeId)!==1&&!referenceTree(refs,p.nodeId).has(to));
  const title=(id:string)=>{
    const n=source.parts.findIndex(p=>p.nodeId===id),p=source.parts[n];
    if(!p)return ui('원본 없음');
    if(!source.parts.some((q,i)=>q.title===p.title&&i!==n))return p.title;
    return (source.parts[p.parent]?.title??ui('구상'))+' › '+p.title+' (' +displayNumber(n+1)+')';
  };
  const total=upstream.size+readers.length;
  return <details className="ref-panel" key={to} open={total>0||undefined}>
    <summary>{total?ui('노드 참조 · {0}',displayNumber(total)):ui('노드 참조')}</summary>
    {[...upstream].map(([from,depth])=><div key={from}>
      <button className="link-button" onClick={()=>b.jump(from)}><Icon name="link" size={13}/>{depth===1?ui('원본 · {0}',title(from)):ui('{0}단계 앞 · {1}',displayNumber(depth),title(from))}</button>
      {depth===1&&<button aria-label={ui('{0} 참조 해제',title(from))} disabled={b.disabled} onClick={()=>void b.reference(turnId,from,to,false)}><Icon name="close" size={12}/></button>}
    </div>)}
    {readers.map(r=><div key={r.to}><button className="link-button" onClick={()=>b.jump(r.to)}>{ui('참조하는 곳 · {0}',title(r.to))}<Icon name="arrowRight" size={13}/></button></div>)}
    <select aria-label={ui('참조할 원본 노드')} disabled={b.disabled||!options.length||!!b.pending} value=""
      onChange={e=>{const id=e.target.value;if(id)void b.reference(turnId,id,to,true);}}>
      <option value="">{ui('＋ 참조할 원본 선택')}</option>
      {options.map(p=><option key={p.nodeId} value={p.nodeId}>{title(p.nodeId)}</option>)}
    </select>
    <small>{ui('참조한 원본으로 이동해 확인할 수 있습니다.')}</small>
  </details>;
}
