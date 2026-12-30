/** @jsxRuntime automatic */
import { ui } from './i18n.ts';
import {useEffect,useLayoutEffect,useRef,useState,type ClipboardEvent,type KeyboardEvent} from 'react';
import {appLocales,tr,MOST_OPTIONS,type PickControl,type PickOption} from '@aflow/core';
import {isRunComposition,runNumber,RunMessage} from './RunInputValues.ts';
import {Icon} from './icons.tsx';
import {lineOf,newRow,openEnd,readRows,rowsOf,type PickRow} from './pickRows.ts';

// Defaults can be saved in any display language. The text itself is never rewritten.
const starter=(value:string)=>/^보기 \d+$/.test(value)||appLocales.some(locale=>locale!=='ko'&&[1,2].some(at=>value===tr(locale,'보기 {0}',at)));
/** The choices, one line each. A new empty line follows as soon as the last one is written in. */
export function PickList({control,save,begin}:{control:PickControl;save:(next:PickControl)=>unknown;/** Start writing right away. */begin?:boolean}){
  const [rows,show]=useState<PickRow[]>(()=>rowsOf(control)),[error,setError]=useState<RunMessage>();
  const now=useRef(rows),base=useRef<PickOption[]>(control.options),dirty=useRef(false),composing=useRef(false),timer=useRef(0),list=useRef<HTMLOListElement>(null),aim=useRef<number|undefined>(undefined);
  const latest=useRef({control,save});latest.current={control,save};
  const set=(next:PickRow[])=>{now.current=openEnd(next);show(now.current);};
  function commit(){
    window.clearTimeout(timer.current);
    if(!dirty.current||composing.current)return;
    const {control,save}=latest.current,read=readRows(control,now.current,base.current);
    if(!read){setError(new RunMessage('보기가 하나는 있어야 합니다.'));return;}
    const {options,picked,places}=read;
    if(options.map(lineOf).join('\n')!==control.options.map(lineOf).join('\n')&&save({...control,options,picked})===false){setError(new RunMessage('저장하지 못했습니다. 다시 적어 주세요.'));return;}
    dirty.current=false;base.current=options;
    const lines=now.current.filter(r=>r.line.trim()),full=lines.length>MOST_OPTIONS;
    setError(full?new RunMessage('보기는 {0}개까지 넣을 수 있습니다. 넘는 줄은 저장하지 않았습니다.',[MOST_OPTIONS]):undefined);
    now.current=now.current.map(r=>{const from=places.get(r.key);return from===undefined?{key:r.key,line:r.line}:{...r,from,made:options[from]};});
    // Someone else added or took away options, so the lines follow the list.
    if(options.length>places.size||!full&&lines.length>places.size)now.current=rowsOf({...control,options},lines.filter(r=>places.has(r.key)));
    show(now.current);
  }
  const later=()=>{dirty.current=true;setError(undefined);window.clearTimeout(timer.current);timer.current=window.setTimeout(commit,600);};
  // Someone else changed the list, or it was undone.
  const said=control.options.map(lineOf).join('\n');
  useEffect(()=>{
    if(dirty.current||said===base.current.map(lineOf).join('\n'))return;
    base.current=latest.current.control.options;
    now.current=rowsOf(latest.current.control,now.current.filter(r=>r.line.trim()));show(now.current);
  },[said]);
  // Closed while it is being written in, it still hands over the last words.
  useEffect(()=>()=>{composing.current=false;commit();},[]);
  const fieldAt=(key?:number)=>key===undefined?undefined:list.current?.querySelector<HTMLInputElement>('[data-row="'+key+'"]');
  useLayoutEffect(()=>{const el=fieldAt(aim.current);if(!el)return;aim.current=undefined;el.focus();el.select();});
  useEffect(()=>{if(begin){const el=fieldAt(now.current[0]?.key);el?.focus();el?.select();}},[]);
  const goto=(at:number)=>{const el=fieldAt(now.current[at]?.key);el?.focus();if(el&&starter(el.value))el.select();};
  function remove(at:number,back:boolean){
    aim.current=now.current[back?Math.max(0,at-1):at+1]?.key;
    set(now.current.filter((_,i)=>i!==at));later();
  }
  function keys(e:KeyboardEvent<HTMLInputElement>,at:number){
    if(isRunComposition(e.nativeEvent)||e.metaKey||e.ctrlKey||e.altKey)return;
    if(e.key==='Enter'){e.preventDefault();commit();goto(at+1);}
    else if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();goto(at+(e.key==='ArrowDown'?1:-1));}
    else if(e.key==='Backspace'&&!e.currentTarget.value&&now.current.length>1){e.preventDefault();remove(at,true);}
  }
  /** Several lines at once become several choices. */
  function paste(e:ClipboardEvent<HTMLInputElement>,at:number){
    const lines=e.clipboardData.getData('text/plain').split(/\r?\n/).map(l=>l.trim()).filter(Boolean);
    if(lines.length<2)return;
    e.preventDefault();
    const el=e.currentTarget,row=now.current[at],line=(el.value.slice(0,el.selectionStart??0)+lines[0]).trim(),rest=lines.slice(1).map(newRow);
    const tail=el.value.slice(el.selectionEnd??el.value.length).trim();
    if(tail)rest.at(-1)!.line+=tail;
    aim.current=rest.at(-1)!.key;
    set([...now.current.slice(0,at),{...row,line},...rest,...now.current.slice(at+1)]);later();
  }
  return <div className="pick-list"><span className="field-label">{ui("보기")}</span>
    <ol ref={list}>{rows.map((row,at)=>{const last=at===rows.length-1&&!row.line.trim();return <li key={row.key} data-blank={last||undefined}>
      <input data-row={row.key} value={row.line} aria-label={last?ui('새 보기'):ui('{0}번째 보기',runNumber(at+1))} placeholder={last?(rows.length>1?ui('다음 보기'):ui('첫 보기')):''}
        onFocus={e=>{if(starter(e.currentTarget.value))e.currentTarget.select();}} onBlur={commit}
        onCompositionStart={()=>{composing.current=true;}} onCompositionEnd={()=>{composing.current=false;later();}}
        onChange={e=>{const line=e.target.value;set(now.current.map(r=>r.key===row.key?{...r,line}:r));later();}} onKeyDown={e=>keys(e,at)} onPaste={e=>paste(e,at)}/>
      {!last&&<button type="button" className="icon-button" tabIndex={-1} aria-label={ui('{0} 지우기',row.line.trim()||ui('{0}번째 보기',runNumber(at+1)))} title={ui("지우기")} onPointerDown={e=>e.preventDefault()} onClick={()=>remove(at,false)}><Icon name="close" size={12}/></button>}</li>;})}</ol>
    {error?<p className="field-error" role="alert">{error.display()}</p>:<p className="inspect-hint">{ui("‘이름: 넘길 문장’으로 적으면 고른 이름 대신 문장이 넘어갑니다.")}</p>}
  </div>;
}
