import { getAppLocale, ui } from './i18n.ts';
import {useId,useLayoutEffect,useMemo,useRef,useState} from 'react';
import type {RecapEntry} from '@aflow/core';
import {storyLayout,storyPath,storyViewport} from './story.ts';
import {Icon} from './icons.tsx';
import {projectDate,projectNumber} from './sessions.ts';

export const statusName={open:'진행 중',done:'완료',blocked:'막힘'};
export const numberOf=(i:number)=>projectNumber(i+1,{minimumIntegerDigits:2,useGrouping:false});
export const stamp=(at:string)=>projectDate(at,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit',hourCycle:getAppLocale()==='ko'?'h23':undefined});
const stampWithVersion=(at:string,source:string)=>{
  const version=source.match(/^v\d+\.\d+/)?.[0];
  return version?version+' · '+projectDate(at,{hour:'numeric',minute:'2-digit',hourCycle:getAppLocale()==='ko'?'h23':undefined}):stamp(at);
};

export function StoryGraph({records,selected,session,pick,until}:{
  records:RecapEntry[];selected?:string;session?:string;pick:(id:string)=>void;until?:number;
}){
  const area=useRef<HTMLDivElement>(null);
  const plot=useRef<HTMLDivElement>(null);
  const [size,setSize]=useState({w:0,h:0});
  const [zoom,setZoom]=useState<number>();
  const marker=useId();
  useLayoutEffect(()=>{
    // Observing the scrollport feeds scrollbar changes back into the fit calculation.
    const el=plot.current!;
    const measure=()=>{
      const w=el.clientWidth,h=el.clientHeight;
      if(w && h) setSize(old=>old.w===w && old.h===h ? old : {w,h});
    };
    measure();
    const observer=new ResizeObserver(measure);
    observer.observe(el);
    return ()=>observer.disconnect();
  },[]);
  const across=useMemo(()=>storyLayout(records),[records]);
  const down=useMemo(()=>storyLayout(records,true),[records]);
  const score=(g:typeof across)=>Math.min(size.w/g.width,size.h/g.height);
  const shape=score(across)>=score(down) ? across : down;
  const visible=useMemo(()=>new Set(records.slice(0,until).map(e=>e.id)),[records,until]);
  const path=useMemo(()=>selected?storyPath(records.slice(0,until),selected):new Set<string>(),[records,selected,until]);
  const lit=(id:string)=>session ? records.some(e=>e.id===id && e.sessions.includes(session)) : !selected || path.has(id);
  const {scale,fit,width,height}=storyViewport(size,shape,zoom);
  useLayoutEffect(()=>{
    const areaEl=area.current;
    const item=shape.nodes.find(n=>n.item.id===selected);
    if(!areaEl || !item) return;
    if (areaEl.scrollWidth>areaEl.clientWidth) areaEl.scrollLeft=(item.x+shape.nodeWidth/2)*scale-areaEl.clientWidth/2;
    if (areaEl.scrollHeight>areaEl.clientHeight) areaEl.scrollTop=(item.y+shape.nodeHeight/2)*scale-areaEl.clientHeight/2;
  },[selected,scale,size,shape]);
  return <div ref={plot} className="story-plot">
    <div ref={area} className="story-scroll" role="region" aria-label={ui("작업 사이의 관계")} tabIndex={0}>
      <div style={{width,height}} className="story-bounds">
        <div className="story-inner" style={{width:shape.width,height:shape.height,transform:'translate(-50%,-50%) scale('+scale+')'}}>
          <svg width={shape.width} height={shape.height} aria-hidden="true">
            <defs>{['#767e88','#e99924'].map((fill,i)=><marker key={i} id={marker+i} markerWidth="7" markerHeight="7" refX="6.5" refY="3.5" orient="auto"><path d="M0 0L7 3.5L0 7" fill={fill}/></marker>)}</defs>
            {shape.links.filter(link=>visible.has(link.from)&&visible.has(link.to)).map(link=>{
              const active=link.to===selected || link.from===selected;
              return <path key={link.from+link.to} d={link.d} stroke={active?'#e99924':'#767e88'} fill="none" strokeWidth={active?2.5:1.7}
                opacity={active || (lit(link.from)&&lit(link.to))?1:.35} markerEnd={'url(#'+marker+Number(active)+')'}/>;
            })}
          </svg>
          {shape.nodes.filter(n=>visible.has(n.item.id)).map(({item,index,x,y})=><button type="button" key={item.id}
            style={{left:x,top:y,width:shape.nodeWidth,height:shape.nodeHeight}}
            className={'story-point state-'+item.state+(!lit(item.id)?' is-faint':'')}
            aria-pressed={selected===item.id} onClick={()=>pick(item.id)}
            title={item.title+' · '+stamp(item.at)}>
            <span className="story-point-top"><b>{numberOf(index)}</b><time dateTime={item.at}>{stampWithVersion(item.at,item.source)}</time><span>{ui(statusName[item.state])}</span></span>
            <strong>{item.title}</strong>
            <span className="story-fact">{item.result||item.reason}</span>
          </button>)}
        </div>
      </div>
    </div>
    <div className="story-zoom">
      <button className="icon-button" aria-label={ui("관계도 축소")} disabled={scale<=.55} onClick={()=>setZoom(Math.max(.55,scale-.15))}><Icon name="minus"/></button>
      <button className="story-scale" title={ui("기본 배율")} onClick={()=>setZoom(1)}>{projectNumber(scale,{style:'percent'})}</button>
      <button className="icon-button" aria-label={ui("관계도 확대")} disabled={scale>=2} onClick={()=>setZoom(Math.min(2,scale+.15))}><Icon name="plus"/></button>
      <button className="icon-button" aria-label={ui("관계도 전체 보기")} onClick={()=>setZoom(fit)}><Icon name="fit"/></button>
    </div>
  </div>;
}
