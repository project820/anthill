import {ui} from './i18n.ts';
import {canvasNumber} from './diagram.ts';
import {useLayoutEffect,useRef,useState,type ReactNode,type SyntheticEvent} from 'react';
import type {Controller} from './BrainPanel.tsx';
import type {ModuleItem} from './brainModules.ts';
import {Icon} from './icons.tsx';
import {type indexedSource,moduleTitle,matchingModules,optionsFor,type Span} from './moduleIndex.ts';

type Props={b:Controller;modules:ReturnType<typeof indexedSource>;query:string};
const stop=(event:SyntheticEvent)=>event.stopPropagation();

export function ClusterContents({b,modules,query}:Props){
  const source=b.moduleTurn??b.projection?.source;
  const term=query.trim();
  const visible=term?matchingModules(modules,term):modules;
  const pane=useRef<HTMLDivElement>(null);
  const line=b.line;
  useLayoutEffect(()=>{
    if(pane.current)pane.current.scrollTop=0;
  },[source?.id,term]);
  useLayoutEffect(()=>{
    const list=pane.current;
    if(!list||!line)return;
    const choice=list.querySelector<HTMLElement>('[aria-pressed=true]');
    if(!choice)return;
    // Layout coordinates stay in the pane's own units even at canvas zoom.
    const top=choice.offsetTop;
    if(top<list.scrollTop||top+choice.offsetHeight>list.scrollTop+list.clientHeight)
      list.scrollTop=Math.max(0,top-list.clientHeight/3);
  },[source?.id,line,term]);
  if(!source||!visible.length)return null;
  const {text}=source;

  function pick(span:Span,label:string,kind:string,content=span.title,displayLabel=label){
    return <button type="button" key={span.start} className={kind}
      aria-pressed={line?.start===span.start&&line.end===span.end}
      aria-label={displayLabel} title={text.slice(span.start,span.end)}
      onClick={()=>b.pickLine(span.start,span.end,label)}>{content}</button>;
  }
  function rows(items:ModuleItem[],parent:string):ReactNode{
    return <ul>{items.map(item=>{
      const choices=optionsFor(text,item);
      const title=choices?.title??item.title;
      const path=parent+' › '+title;
      return <li key={item.start}>
        {pick(item,path,'cluster-leaf',title)}
        {choices&&<div className="cluster-options">{choices.values.map(option=>
          pick(option,path+' › '+option.title,'cluster-value'))}</div>}
        {!!item.children.length&&rows(item.children,path)}
      </li>;
    })}</ul>;
  }
  return <div ref={pane} className="cluster-content nodrag nopan nowheel"
    onPointerDown={stop} onMouseDown={stop} onClick={stop} onDoubleClick={stop}
    onKeyDown={stop} onKeyUp={stop}>
    {visible.map((m,i)=>{
      const current=line&&m.start<=line.start&&line.end<=m.end?line:undefined;
      return <Folder key={source.id+':'+m.start} title={moduleTitle(m)} count={m.flat.length}
        query={term} current={current} first={i===0}>
        {()=><>
          {m.label&&pick(m.label,m.title+' 제목','cluster-heading',ui('제목과 범위 논의'),ui('{0} 제목',moduleTitle(m)))}
          {!!m.items.length&&rows(m.items,m.title)}
        </>}
      </Folder>;
    })}
  </div>;
}

function Folder({title,count,query,current,first,children}:{
  title:string;count:number;query:string;current:Controller['line'];first:boolean;children:()=>ReactNode;
}){
  const [manual,setManual]=useState<{query:string;current:Controller['line'];open:boolean}>();
  const open=manual&&manual.query===query&&manual.current===current?manual.open:!!(query||current||first);
  return <div className="cluster-folder" data-current={!!current}>
    <button type="button" className="cluster-toggle" aria-label={title} aria-expanded={open}
      onClick={()=>setManual({query,current,open:!open})}>
      <Icon name={open?'chevronDown':'chevronRight'} size={14}/><b>{title}</b><small>{canvasNumber(count)}</small>
    </button>
    {open&&children()}
  </div>;
}
