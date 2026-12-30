/** @jsxRuntime automatic */
import { ui, useLanguage } from './i18n.ts';
import {useEffect,useId,useRef,useState,type ReactNode} from 'react';
import type {BrainLens} from '@aflow/core';

export type AskMode='map'|BrainLens|'edit';

/** A small card in a moving example. cls says how it moves. */
const Card=({x,y,w=56,text,cls=''}:{x:number;y:number;w?:number;text:string;cls?:string})=>
  <g transform={'translate('+x+' '+y+')'}><g className={'tip-card '+cls}><rect width={w} height="24" rx="6"/><foreignObject x="2" y="0" width={w-4} height="24"><span className="tip-card-label">{ui(text)}</span></foreignObject></g></g>;
const Wire=({d,cls=''}:{d:string;cls?:string})=><path className={'tip-wire '+cls} d={d} pathLength={1}/>;

const examples:Record<AskMode,()=>ReactNode>={
  map:()=><>
    <g className="tip-lines"><path d="M10 22h70M10 38h58M10 54h66M10 70h44"/></g>
    <path className="tip-arrow" d="M92 46h14m-5-5 5 5-5 5"/>
    <Card x={120} y={10} text="숙소 예약" cls="tip-in d1"/><Wire d="M148 34v14" cls="tip-draw d2"/>
    <Card x={120} y={48} text="짐 싸기" cls="tip-in d2"/><Wire d="M176 60h20" cls="tip-draw d3"/>
    <Card x={196} y={48} text="출발" cls="tip-in d3"/>
  </>,
  explore:()=><>
    <Card x={14} y={34} w={64} text="여행지"/>
    <Wire d="M78 46C106 46 106 16 136 16" cls="tip-draw d1"/><Wire d="M78 46H136" cls="tip-draw d2"/><Wire d="M78 46C106 46 106 76 136 76" cls="tip-draw d3"/>
    <Card x={136} y={4} w={84} text="바다 근처" cls="tip-in d1"/><Card x={136} y={34} w={84} text="기차로 1시간" cls="tip-in d2"/><Card x={136} y={64} w={84} text="집에서 캠핑" cls="tip-in d3"/>
  </>,
  challenge:()=><>
    <Card x={14} y={34} w={64} text="아침 비행기"/><Wire d="M78 46H164"/><Card x={164} y={34} w={72} text="바로 관광"/>
    <g transform="translate(121 46)"><g className="tip-badge tip-in d1"><circle r="10"/><text y="4">?</text></g></g>
    <Card x={74} y={66} w={96} text="아이 낮잠 시간은" cls="tip-in d2 tip-ask"/>
  </>,
  narrow:()=><>
    <Card x={14} y={34} w={64} text="여행지"/>
    <Wire d="M78 46C106 46 106 16 136 16" cls="tip-out d1"/><Wire d="M78 46H136" cls="tip-pick"/><Wire d="M78 46C106 46 106 76 136 76" cls="tip-out d2"/>
    <Card x={136} y={4} w={84} text="바다 근처" cls="tip-out d1"/><Card x={136} y={34} w={84} text="기차로 1시간" cls="tip-pick"/><Card x={136} y={64} w={84} text="집에서 캠핑" cls="tip-out d2"/>
  </>,
  edit:()=><>
    <Card x={10} y={34} text="견적"/><Wire d="M66 46H186" cls="tip-old"/><Card x={186} y={34} text="회신"/>
    <Wire d="M66 46H96" cls="tip-draw d1"/><Wire d="M156 46H186" cls="tip-draw d2"/><Card x={96} y={34} w={60} text="승인 단계" cls="tip-in d1 tip-new"/>
  </>,
};
export const askModes:Record<AskMode,{name:string;says:string}>={
  map:{name:'그리기',says:'계획을 통째로 적으면 적은 내용 그대로 노드와 선으로 나눕니다.'},
  explore:{name:'펼치기',says:'고른 생각에서 갈 수 있는 다른 길을 보여 줍니다. 마음에 드는 것만 가지로 붙입니다.'},
  challenge:{name:'따져보기',says:'놓친 전제와 걸리는 곳을 짚고, 확인할 방법을 제안합니다.'},
  narrow:{name:'좁히기',says:'말한 조건에 맞춰 후보를 줄이고, 먼저 해 볼 하나를 고릅니다.'},
  edit:{name:'고치기',says:'노드와 선을 더하거나 바꾼 안을 보여 줍니다. 적용을 눌러야 보드가 바뀝니다.'},
};

/** What to ask for. Resting on a choice shows it happening. */
export function AskModes({value,pick,without=[]}:{value:AskMode;pick:(mode:AskMode)=>void;without?:AskMode[]}){
  useLanguage();
  const [tip,setTip]=useState<AskMode>(),timer=useRef(0),id=useId();
  useEffect(()=>()=>window.clearTimeout(timer.current),[]);
  // Passing over the row shows nothing. Once one is open, its neighbours follow at once.
  const later=(next:AskMode|undefined,wait:number)=>{window.clearTimeout(timer.current);timer.current=window.setTimeout(()=>setTip(next),wait);};
  return <div className="ask-modes" onPointerLeave={()=>later(undefined,120)}
    onKeyDown={e=>{if(e.key==='Escape'&&tip){e.stopPropagation();later(undefined,0);}}}>
    <div className="segmented wide" role="group" aria-label={ui("무엇을 할까요")}>
      {(Object.keys(askModes) as AskMode[]).filter(m=>!without.includes(m)).map(m=><button type="button" key={m} aria-pressed={value===m} aria-describedby={tip===m?id:undefined}
        onPointerEnter={e=>{if(e.pointerType!=='touch')later(m,tip?0:180);}} onFocus={e=>{if(e.currentTarget.matches(':focus-visible'))later(m,0);}} onBlur={()=>later(undefined,0)}
        onClick={()=>pick(m)}>{ui(askModes[m].name)}</button>)}
    </div>
    <div className="mode-tip" data-open={!!tip||undefined} id={id} role="tooltip">
      {tip&&<div key={tip}><svg viewBox="0 0 250 92" aria-hidden="true">{examples[tip]()}</svg>
        <p><b>{ui(askModes[tip].name)}</b> {ui(askModes[tip].says)}</p></div>}
    </div>
  </div>;
}
