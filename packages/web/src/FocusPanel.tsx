import { ui } from './i18n.ts';
import {indexedSource} from './moduleIndex.ts';
import {canvasNumber} from './diagram.ts';
import type {Controller} from './BrainPanel.tsx';

export function FocusPanel({b}:{b:Controller}){
  const line=b.line!,source=b.moduleTurn!,text=source.text;
  const start=Math.max(text.lastIndexOf('\n',line.start-1)+1,0);
  const next=text.indexOf('\n',line.end);
  const quote=text.slice(line.start,line.end);
  const g=b.projection?.graph;
  const heading=line.title.endsWith(' 제목')&&indexedSource(text,b.projection?.parts??[]).find(module=>
    module.label?.start===line.start&&module.label.end===line.end&&(module.syntheticTitle||line.title===module.title+' 제목')
  );
  const title=heading?ui('{0} 제목',heading.title):line.title;
  const related=g?.steps.filter(s=>s.parts.some(i=>b.projection?.parts[i].nodeId===line.nodeId));
  return <section className="original-part module-focus">
    <button className="link-button" onClick={()=>b.jump(source.targetId,source.id)}>{ui('← 구상 전체 보기')}</button>
    <h2>{title}</h2>
    <small>{ui('원문 {0}행',canvasNumber(text.slice(0,line.start).split('\n').length))}</small>
    <blockquote>{text.slice(start,line.start)}<mark>{quote}</mark>{text.slice(line.end,next<0?text.length:next)}</blockquote>
    {!!related?.length&&<details><summary>{ui(related.length===1?'연결된 단계 1개':'연결된 단계 {0}개',canvasNumber(related.length))}</summary>
      {related.map(step=><button key={g!.steps.indexOf(step)} className="link-button"
        onClick={()=>b.inspectMap(line.nodeId,g!.steps.indexOf(step))}>{step.actor} · {step.title} ↗</button>)}
    </details>}
    {!b.shown&&<div className="brain-actions">{['여기를 바꾸면 어떤 조건과 단계에 영향이 갈까요?','이 부분을 다르게 설계할 방법을 비교해 주세요.'].map((s,i)=>
      <button key={s} disabled={!!b.draft.trim()} onClick={()=>{b.change(ui(s));b.setLens(i?'explore':'challenge');b.input.current?.focus();}}>
        {i?ui('다른 방법 찾기'):ui('영향 짚어보기')}</button>)}</div>}
  </section>;
}
