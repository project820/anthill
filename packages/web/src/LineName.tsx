import {useEffect,useId,useRef,useState,type KeyboardEvent} from 'react';
import type {FlowEdge} from '@aflow/core';
import {CanvasPopup,type PopupPoint} from './CanvasPopup.tsx';
import {ui,useLanguage} from './i18n.ts';

type LineText={label:string;description:string};
const textOf=(edge:FlowEdge):LineText=>({label:edge.label,description:edge.description??''});
/** What a person changed since they began. clash: what somebody else changed meanwhile. shown: their own words, and what others wrote where they wrote nothing. */
export function lineChange(began:LineText,now:LineText,mine:LineText):{set:Partial<LineText>;clash:(keyof LineText)[];shown:LineText}{
  // What nobody touched stays as it was, blanks at its ends too.
  const text=(k:keyof LineText)=>mine[k]===began[k]?began[k]:mine[k].trim();
  const changed=(['label','description'] as const).filter(k=>text(k)!==began[k]&&text(k)!==now[k]);
  const set:Partial<LineText>=Object.fromEntries(changed.map(k=>[k,text(k)]));
  return {set,clash:changed.filter(k=>now[k]!==began[k]),shown:{...now,...set}};
}
const short=(text:string)=>text.length>60?text.slice(0,60)+'…':text;
export function clashText(clash:(keyof LineText)[],now:LineText){
  return [
    ui('그사이 다른 곳에서 바꿨습니다.'),
    ...clash.map(field=>field==='label'
      ? now.label?ui('지금 이름은 ‘{0}’입니다.',short(now.label)):ui('지금 이름은 비어 있습니다.')
      : now.description?ui('지금 의미는 ‘{0}’입니다.',short(now.description)):ui('지금 의미는 비어 있습니다.')),
    ui('내가 적은 것으로 바꾸려면 저장을 누르세요.'),
  ].join(' ');
}

type LineFailure = { fields:(keyof LineText)[]; current:LineText } | 'save';

/** Names a line where it is, and says what it means. Clicking elsewhere keeps what was written, like the name of a node. */
export function LineName({canvas,point,edge,path,when,save,close}:{
  canvas:HTMLElement;point:PopupPoint;edge:FlowEdge;/** The two ends it joins. */path:string;when?:string;save:(set:Partial<LineText>)=>boolean;close:(back:boolean)=>void;
}){
  useLanguage();
  const id=useId(),began=useRef(textOf(edge)),first=useRef<HTMLInputElement>(null),composing=useRef(false);
  const [clashed,setClashed]=useState(false);
  const [label,setLabel]=useState(edge.label),[description,setDescription]=useState(edge.description??'');
  const [failure,warn]=useState<LineFailure>();
  const error=failure==='save'?ui('저장하지 못했습니다. 다시 시도하세요.'):failure&&clashText(failure.fields,failure.current);
  const composition={
    onCompositionStart:()=>{composing.current=true;},
    onCompositionEnd:()=>{composing.current=false;},
  };
  // The popup takes the focus when it opens, so this waits until that is done.
  useEffect(()=>{
    first.current?.focus({preventScroll:true});
    first.current?.select();
  },[]);
  function done(back:boolean,sure=true){
    if(composing.current)return;
    const now=textOf(edge),{set,clash,shown}=lineChange(began.current,now,{label,description});
    if(clash.length){
      began.current=now;setLabel(shown.label);setDescription(shown.description);setClashed(true);
      return warn({fields:clash,current:now});
    }
    // Clicking elsewhere does not say that the words of somebody else may go.
    if(clashed&&!sure&&Object.keys(set).length)return;
    if(Object.keys(set).length&&!save(set))return warn('save');
    close(back);
  }
  const enter=(e:KeyboardEvent)=>{
    if(e.key!=='Enter'||e.shiftKey||composing.current||e.nativeEvent.isComposing)return;
    if(e.keyCode===229){e.preventDefault();return;}
    // A button does its own work, and a key that is held down says nothing twice.
    if(e.target instanceof HTMLButtonElement&&!e.repeat)return;
    e.preventDefault();
    if(!e.repeat)done(true);
  };
  return <CanvasPopup canvas={canvas} point={point} label={ui('선 이름 적기')} className="line-popup" dismiss={why=>why==='escape'?close(true):done(false,false)}>
    <form onSubmit={e=>{e.preventDefault();done(true);}} onKeyDown={enter}>
      <small className="line-path" title={path}>{path}</small>
      <label htmlFor={id+'name'}>{ui('이름')}</label>
      <input ref={first} id={id+'name'} value={label} autoComplete="off" placeholder={ui('예: 급한 건만')} {...composition} onChange={e=>setLabel(e.target.value)}/>
      <label htmlFor={id+'means'}>{ui('의미')}</label>
      <textarea id={id+'means'} rows={2} value={description} placeholder={ui('이 선이 무엇을 뜻하나요? 사람과 AI가 함께 읽습니다.')} {...composition} onChange={e=>setDescription(e.target.value)}/>
      {when&&<small>{ui('조건 · {0}',when)}</small>}
      {error&&<p className="field-error" role="alert">{error}</p>}
      <footer><small>{ui('Enter 저장 · Esc 취소')}</small>{clashed&&<button type="button" onClick={()=>close(true)}>{ui('취소')}</button>}<button type="submit" className="primary">{ui('저장')}</button></footer>
    </form>
  </CanvasPopup>;
}
