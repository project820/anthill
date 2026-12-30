import {createContext,useContext,useEffect,useMemo,useRef,useState} from 'react';
import {templateDoc,templates,type BoardShelf,type Template} from '@aflow/core';
import { AppLanguage, SpeechOffer } from './LanguageSettings.tsx';
import { ui, useLanguage } from './i18n.ts';
import type { Api } from './api.ts';
import type {Project} from './Projects.tsx';
import {boxes,readPlaces} from './diagram.ts';
import {Icon} from './icons.tsx';
import {wirePaths} from './wirePaths.ts';
import { newFlowInput, needsPrompt, promptLength } from './newFlowInput.ts';
import {openHelp} from './Help.tsx';
import './start.css';

export const NewFlowPaused=createContext(false);
export type CreateFlow=(title:string,path:string,starter:string,long?:string)=>Promise<string>;

/** The board itself, drawn small: the same places and lines the canvas will show. */
function TemplatePreview({template}:{template:Template}){
  const locale = useLanguage();
  const {doc,rects,lines,view}=useMemo(()=>{
    const {doc}=readPlaces(templateDoc(template,{},locale)),rects=boxes(doc),lines=wirePaths(doc);
    // Loops run outside the cards.
    const all=[...rects.values(),...[...lines.values()].flatMap(line=>{
      const n=line.d.match(/-?[\d.]+/g)!.map(Number);
      return n.flatMap((x,i)=>i%2?[]:[{x,y:n[i+1],width:0,height:0}]);
    })];
    const x=Math.min(...all.map(b=>b.x))-16,y=Math.min(...all.map(b=>b.y))-16;
    return {doc,rects,lines,view:[x,y,Math.max(...all.map(b=>b.x+b.width))+16-x,Math.max(...all.map(b=>b.y+b.height))+16-y].join(' ')};
  },[template,locale]);
  return <svg viewBox={view} aria-hidden="true" focusable="false">
    {doc.nodes.map(n=>{const b=rects.get(n.id)!,group=n.kind==='group';
      return group&&<rect key={n.id} className="is-group" x={b.x} y={b.y} width={b.width} height={b.height} rx={18}/>;})}
    {[...lines].map(([id,line])=><path key={id} d={line.d}/>)}
    {doc.nodes.map(n=>{const b=rects.get(n.id)!;
      return n.kind!=='group'&&<rect key={n.id} x={b.x} y={b.y} width={b.width} height={b.height} rx={16}/>;})}
  </svg>;
}

export function NewFlow({api,welcome,projects,shelf,initial,create,close}:{api?:Api;welcome?:boolean;projects:Project[];shelf?:BoardShelf;initial:string;create:CreateFlow;close:()=>void}){
  const locale = useLanguage();
  const paused=useContext(NewFlowPaused);
  const ref=useRef<HTMLDialogElement>(null);
  const title=useRef<HTMLTextAreaElement>(null);
  const [folder,setFolder]=useState(initial);
  const [value,setValue]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const long=needsPrompt(value);
  const count=useMemo(()=>long?promptLength(value):0,[value,long]);
  const missing=!!folder&&!projects.some(p=>p.path===folder)&&!shelf?.projects.some(p=>p.id===folder);
  useEffect(()=>{
    const dialog=ref.current!;
    dialog.showModal();
    title.current?.focus();
    return ()=>dialog.close();
  },[]);
  async function start(template?:Template){
    if(busy||missing||paused)return;
    setBusy(true);setError('');
    try{
      const input = newFlowInput(value, template);
      await create(input.title, folder, input.starter, input.prompt);
      close();
    }catch(e){setError((e as Error).message);setBusy(false);}
  }
  return <dialog className="start-flow" aria-labelledby="start-heading" ref={ref}
    onCancel={e=>{e.preventDefault();if(!busy)close();}}>
    <form onSubmit={e=>{e.preventDefault();void start();}}>
      <div className="start-title"><h2 id="start-heading">{ui('새 보드')}</h2>
        <AppLanguage disabled={busy} />
        <button type="button" className="icon-button" aria-label={ui('닫기')} disabled={busy} onClick={close}><Icon name="close"/></button>
      </div>
      <fieldset disabled={busy}>
        <label htmlFor="topic-name">{ui('무엇을 그려 볼까요?')}</label>
        <div className="start-input">
          <textarea id="topic-name" data-unsent="" ref={title} rows={1} maxLength={400_000} value={value} onChange={e=>setValue(e.target.value)}
            placeholder={ui('주제를 적거나, 긴 프롬프트를 통째로 붙여넣으세요')}
            onKeyDown={e=>{if(e.key!=='Enter'||e.shiftKey)return;if(e.nativeEvent.isComposing||e.nativeEvent.keyCode===229||long)return;e.preventDefault();e.currentTarget.form?.requestSubmit();}}/>
          <button className="primary" disabled={missing||paused}>{ui(busy?'만드는 중':long?'이 글로 시작':'빈 보드로 시작')}</button>
        </div>
        {long&&<p>{ui('{0}자 글입니다. 보드에서 구조로 펼칠 수 있습니다.',count.toLocaleString(locale))}</p>}
        {(!!projects.length||!!shelf?.projects.length||missing)&&<label className="start-folder">{ui('프로젝트')}
          <select value={folder} onChange={e=>setFolder(e.target.value)}>
            {missing&&<option value={folder} disabled>{ui('연결 해제됨 · 다시 선택')}</option>}
            <option value="">{ui('프로젝트 없음')}</option>
            {shelf?.projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
            {projects.map(p=><option key={p.path} value={p.path}>{p.name||p.path.split('/').at(-1)}</option>)}
          </select>
        </label>}
        <p className="start-guide"><button type="button" className="link-button" onClick={()=>{close();openHelp();}}>{ui('따라 해보기')}</button> {ui('AI를 부르지 않고 연습할 수 있습니다.')}</p>
        {paused&&<p role="alert">{ui('저장하지 않은 편집이 있습니다. 같은 계정으로 다른 탭에서 로그인해 주세요.')} <a href="/" target="_blank" rel="noopener">{ui('로그인 화면 열기')}</a></p>}
        {!paused&&api&&<SpeechOffer api={api} compact initialCheck={welcome} onDismiss={() => title.current?.focus()} />}
        <h3>{ui('템플릿으로 시작')}</h3>
        <div className="start-examples">{templates.map(t=><button key={t.id} type="button" disabled={missing||paused} onClick={()=>void start(t)}>
          <TemplatePreview template={t}/><strong>{ui(t.label)}</strong><small>{ui(t.summary)}</small>
        </button>)}</div>
        {error&&<p className="field-error" role="alert">{error}</p>}
      </fieldset>
    </form>
  </dialog>;
}
