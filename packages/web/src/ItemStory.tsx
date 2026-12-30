/** @jsxRuntime automatic */
import { ui } from './i18n.ts';
import {useEffect,useMemo,useState,type ReactNode} from 'react';
import type {FlowDoc,ItemHistory,ItemHistoryEntry} from '@aflow/core';
import type {Api} from './api.ts';
import {itemTitle,personName} from './labels.ts';
import {neighbours,reach,type Direction} from './lineage.ts';
import {nodeIndex,type Target} from './diagram.ts';
import {runDateTime,runNumber} from './RunInputValues.ts';
import {InspectorSection} from './StylePanel.tsx';

const names:Record<string,string>={title:'제목',displayTitle:'제목',body:'내용',kind:'종류',answer:'적은 내용',files:'파일',control:'입력 방식',style:'모양',color:'색',inputs:'입력',outputs:'출력',
  group:'그룹',parent:'윗노드',agent:'담당',model:'모델',effort:'깊이',skills:'스킬',makes:'결과물',each:'항목마다 하기',run:'명령',rule:'조건',outcomes:'결과값',join:'합치는 방식',
  gate:'합치는 방식',role:'역할',label:'이름',description:'의미',relation:'관계',when:'조건',type:'선 유형',source:'출발',target:'도착',source_port:'출발 연결점',target_port:'도착 연결점',basis:'근거',
  tools_allow:'허용 도구',tools_deny:'금지 도구',output_schema:'출력 형식',show:'보여 줄 값',retry_max:'재시도',timeout_s:'제한 시간',max_visits:'되풀이 상한',effects:'외부 작업'};
export const fieldNames=(fields:string[])=>[...new Set(fields.map(f=>ui(Object.hasOwn(names,f)?names[f]:'세부 설정')))].join(', ');

/** A name as people know it. Windows and conversations carry a mark of their own after a #. */
export function madeBy(actor:string){
  const name=personName(actor.replace(/#[a-z0-9]+$/i,''));
  const agent:Record<string,string>={codex:ui('Codex 대화'),claude:ui('Claude Code 대화'),agent:ui('연결된 대화'),anonymous:ui('이름 없는 연결')};
  return Object.hasOwn(agent,name.toLowerCase())?ui(agent[name.toLowerCase()]):name;
}
export function whatHappened({what,fields,title}:ItemHistoryEntry){
  if(what==='created')return title?ui('만듦 ‘{0}’',title):ui('만듦');
  if(what==='deleted')return ui('지움');
  if(what==='restored')return title?ui('되살림 ‘{0}’',title):ui('되살림');
  return title?ui('{0} 바꿈 ‘{1}’',fieldNames(fields),title):ui('{0} 바꿈',fieldNames(fields));
}

export function useItemHistory(api:Pick<Api,'itemHistory'>,doc:FlowDoc,id:string|undefined){
  const [state,setState]=useState<{id:string;history?:ItemHistory;error?:boolean}>();
  const flow=doc.flow.id,rev=doc.flow.rev;
  useEffect(()=>{
    if(!id)return;
    let live=true;
    // Typing saves often. Ask once it has settled.
    const timer=setTimeout(()=>{void api.itemHistory(flow,id).then(history=>{if(live)setState({id,history});},()=>{if(live)setState({id,error:true});});},state?.id===id?400:0);
    return ()=>{live=false;clearTimeout(timer);};
  },[api,flow,id,rev]);
  return id&&state?.id===id?state:undefined;
}

export function Byline({history,error}:{history?:ItemHistory;error?:boolean}){
  if(error)return <p className="item-byline" role="status">{ui("이력을 불러오지 못했습니다.")}</p>;
  if(!history)return <p className="item-byline" aria-hidden="true">&nbsp;</p>;
  const {created}=history,last=history.entries.find(e=>e.what!=='created');
  return <p className="item-byline">
    {created?<span><b>{madeBy(created.actor)}</b> · {ui('{0} 만듦',runDateTime(created.ts))}</span>:
      <span>{history.partial?ui('만든 기록은 초대받기 전이라 볼 수 없습니다.'):ui('만든 기록이 없습니다. 보드를 만들 때 들어 있던 항목입니다.')}</span>}
    {last&&<span><b>{madeBy(last.actor)}</b> · {ui('{0} 마지막 수정',runDateTime(last.ts))}</span>}
  </p>;
}

function Side({doc,id,direction,go}:{doc:FlowDoc;id:string;direction:Direction;go:(target:Target)=>void}){
  const index=nodeIndex(doc),near=useMemo(()=>neighbours(doc,id,direction),[doc,id,direction]),all=useMemo(()=>reach(doc,id,direction),[doc,id,direction]);
  const close=new Set(near.map(n=>n.id)),far=all.filter(x=>!close.has(x)),before=direction==='before';
  const link=(to:string,note?:string)=><li key={to}><button type="button" onClick={()=>go({type:'node',id:to})}>{itemTitle(index.get(to)?.title)}</button>{note&&<small>{note}</small>}</li>;
  return <div className="lineage-side">
    <h4>{before?ui('앞 노드'):ui('뒤 노드')} <span>{runNumber(near.length)}</span></h4>
    {near.length?<ul>{near.map(n=>link(n.id,[n.label,n.via&&ui('그룹 ‘{0}’을 거쳐',itemTitle(index.get(n.via)?.title))].filter(Boolean).join(' · ')))}</ul>:
      <p className="inspect-hint">{before?ui('앞에서 이어지는 노드가 없습니다.'):ui('이 노드를 이어받는 노드가 없습니다.')}</p>}
    {far.length>0&&<details><summary>{ui(before?'그보다 앞 {0}개':'그보다 뒤 {0}개',runNumber(far.length))}</summary><ul>{far.slice(0,40).map(x=>link(x))}</ul>{far.length>40&&<p className="inspect-hint">{ui('가까운 {0}개만 보여 줍니다.',runNumber(40))}</p>}</details>}
  </div>;
}

export function Lineage({doc,id,go}:{doc:FlowDoc;id:string;go:(target:Target)=>void}){
  const node=nodeIndex(doc).get(id),group=node?.group?nodeIndex(doc).get(node.group):undefined;
  return <InspectorSection title={ui("앞뒤 노드")}><div className="lineage">
    {group&&<p className="inspect-hint">{ui("속한 그룹")}{' '}<button type="button" className="link-button" onClick={()=>go({type:'node',id:group.id})}>{itemTitle(group.title)}</button></p>}
    <Side doc={doc} id={id} direction="before" go={go}/><Side doc={doc} id={id} direction="after" go={go}/>
  </div></InspectorSection>;
}

export function Changes({history}:{history?:ItemHistory}){
  if(!history)return null;
  const {entries,more,moves}=history;
  return <InspectorSection title={entries.length?ui('수정 이력 {0}',runNumber(entries.length+more)):ui('수정 이력')} defaultOpen={false}>
    {entries.length?<ol className="item-changes">{entries.map(e=><li key={e.rev}><p>{whatHappened(e)}</p><small>{madeBy(e.actor)} · <time dateTime={e.ts}>{runDateTime(e.ts)}</time></small></li>)}</ol>:
      <p className="inspect-hint">{ui("아직 고친 기록이 없습니다.")}</p>}
    {more>0&&<p className="inspect-hint">{ui(more===1?'오래된 기록 하나는 줄였습니다.':'오래된 기록 {0}개는 줄였습니다.',runNumber(more))}</p>}
    {moves>0&&<p className="inspect-hint">{ui(moves===1?'위치만 옮긴 기록 한 번은 뺐습니다.':'위치만 옮긴 기록 {0}번은 뺐습니다.',runNumber(moves))}</p>}
    {history.partial&&<p className="inspect-hint">{ui("초대받은 뒤의 기록만 보입니다.")}</p>}
  </InspectorSection>;
}


/** Reads the story once and hands out its two parts: the line under the name, and the lists further down. */
export function ItemStory({api,doc,target,saved,go,children}:{/** Only what is saved with the board has a story. */saved:boolean;api:Pick<Api,'itemHistory'>;doc:FlowDoc;target:Target;go:(target:Target)=>void;children:(byline?:ReactNode,story?:ReactNode)=>ReactNode}){
  const read=useItemHistory(api,doc,saved?target.id:undefined);
  if(!saved)return children();
  return children(<Byline history={read?.history} error={read?.error}/>,<>
    {target.type==='node'&&<Lineage doc={doc} id={target.id} go={go}/>}<Changes history={read?.history}/></>);
}
