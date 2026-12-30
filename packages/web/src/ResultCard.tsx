/** @jsxRuntime automatic */
import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {deckIn,isAppLocale,localeTag,tr,workIn,type AppLocale,type RunDetail,type StepVisit} from '@aflow/core';
import {ApiError,type Api} from './api.ts';
import {DeckView,saveCard,saveDeck} from './Deck.tsx';
import {Icon} from './icons.tsx';
import {AgentMark} from './AgentMark.tsx';
import {useLanguage,ui} from './i18n.ts';
import {sheetOf,type Look} from './rich.ts';
import {Said} from './Said.tsx';
import {saveBlob,savePicture,saveText} from './saveSheet.ts';
import {finalSteps,runSteps} from './work.ts';
import {wordsOf} from './RunProgress.tsx';
import {docxOf} from './office.ts';
import {WorkView,placesOf,savingsOf,workNames,type Saving} from './WorkView.tsx';

const looks:[Look,string][]=[['text','글'],['page','문서'],['poster','인포그래픽']];
const day=(at:string,locale:AppLocale)=>new Date(at).toLocaleDateString(localeTag(locale),{year:'numeric',month:'long',day:'numeric'});

const titleOf=(title:string|undefined,locale:AppLocale)=>title?.trim()||tr(locale,'제목 없음');
type Notice=(message:string,...values:(string|number)[])=>void;

/** The steps of a run that said something, in order, and the ones the run ends with. */
export function saidSteps(detail:RunDetail){
  const last=new Map<string,StepVisit>();
  for(const s of detail.steps)if((last.get(s.node_id)?.visit??0)<=s.visit)last.set(s.node_id,s);
  const steps=runSteps(detail.snapshot,detail.snapshot),finals=finalSteps(steps,detail.snapshot.edges);
  return steps.flatMap(n=>{const step=last.get(n.id),words=n.kind==='gate'?undefined:wordsOf(step?.output);return words&&step?[{node:n,step,words,final:finals.has(n.id)}]:[];});
}

/** The most useful way to keep a result is one press away. The others are in the list beside it. */
function Save({list,done}:{list:Saving[];done:Notice}){
  const [busy,setBusy]=useState(false),menu=useRef<HTMLDetailsElement>(null),best=list.at(-1)!,rest=list.slice(0,-1);
  const go=(s:Saving)=>{if(menu.current)menu.current.open=false;setBusy(true);done('');void Promise.resolve().then(s.run).then(()=>done(s.said??'저장했습니다'),e=>done(e instanceof ApiError?e.message:'하지 못했습니다. 다시 눌러 주세요.')).finally(()=>setBusy(false));};
  return <>{rest.length>2?<details ref={menu} className="save-more" onKeyDown={e=>{if(e.key==='Escape'&&menu.current?.open){e.preventDefault();e.stopPropagation();menu.current.open=false;}}}><summary>{ui('다른 형식')}</summary><div role="menu">{rest.map(s=><button key={s.label} type="button" role="menuitem" disabled={busy} onClick={()=>go(s)}>{s.label}</button>)}</div></details>:
    rest.map(s=><button key={s.label} type="button" disabled={busy} onClick={()=>go(s)}>{s.label}</button>)}
    <button type="button" className="primary" disabled={busy} onClick={()=>go(best)}>{busy?ui('만드는 중'):best.label}</button></>;
}

/** One answer, large, over the board. What is around it stays where it was. */
export function ResultCard({api,detail,id,go,close}:{api:Api;detail:RunDetail;id:string;go:(id:string)=>void;close:()=>void}){
  const box=useRef<HTMLDialogElement>(null),frame=useRef<HTMLIFrameElement>(null);
  const uiLocale=useLanguage(),runLocale=detail.run.locale??'ko';
  const steps=useMemo(()=>saidSteps(detail),[detail]),at=steps.findIndex(s=>s.node.id===id),here=steps[at];
  // The end of a run is something to show. What came before it is something to read.
  const [chosen,choose]=useState<Look>(()=>{const saved=localStorage.getItem('anthill.look');return looks.some(([l])=>l===saved)?saved as Look:'poster';}),[early,setEarly]=useState<Look>('text');
  const deck=deckIn(here?.step.output),[cards,showCards]=useState(true),[card,setCard]=useState(0),[saving,setSaving]=useState(false),onCards=!!deck&&cards,work=useMemo(()=>workIn(here?.step.output,runLocale),[here,runLocale]),onWork=!!work&&cards,places=onCards?deck!.items.length:onWork?placesOf(work!):1,at1=Math.min(card,places-1);
  useEffect(()=>{setCard(0);showCards(true);},[id]);
  const look=deck||work?'text':here?.final?chosen:early,setLook=(next:Look)=>{if(here?.final){choose(next);localStorage.setItem('anthill.look',next);}else setEarly(next);};
  const language=(here?.step.output as {locale?:unknown}|undefined)?.locale;
  const locale=deck?.locale??work?.locale??(isAppLocale(language)?language:runLocale);
  const title=here?titleOf(here.node.title,uiLocale):'',documentTitle=here?titleOf(here.node.title,locale):'',board=titleOf(detail.snapshot.flow.title,locale);
  const [note,setNote]=useState<{message:string;values:(string|number)[]}>();
  const sheet=useMemo(()=>here&&look!=='text'?sheetOf(board,documentTitle,here.words,look,day(here.step.updated_at,locale),locale):undefined,[here,look,board,documentTitle,locale]);
  useEffect(()=>setNote(undefined),[id,look]);
  // The card lies on the board and leaves the panel beside it in view.
  useLayoutEffect(()=>{
    const dialog=box.current!,canvas=document.querySelector('.editor-mount .canvas, .canvas');
    const place=()=>{const r=canvas?.getBoundingClientRect();if(r)for(const [k,v] of [['left',r.left],['top',r.top],['width',r.width],['height',r.height]] as const)dialog.style.setProperty('--on-'+k,v+'px');};
    place();dialog.showModal();
    const watch=new ResizeObserver(place);if(canvas)watch.observe(canvas);window.addEventListener('resize',place);
    return ()=>{watch.disconnect();window.removeEventListener('resize',place);dialog.close();};
  },[]);
  function leave(){
    const dialog=box.current;
    if(!dialog||matchMedia('(prefers-reduced-motion: reduce)').matches)return close();
    dialog.setAttribute('data-leaving','');
    window.setTimeout(close,160);
  }
  if(!here)return <dialog ref={box} className="result-card" onCancel={close}><p>{ui('이 단계의 결과가 없습니다.')}</p><button type="button" onClick={close}>{ui('닫기')}</button></dialog>;
  const step=(by:number)=>{const next=steps[at+by];if(next)go(next.node.id);};
  const name=board+' - '+documentTitle,done:Notice=(message,...values)=>setNote(message?{message,values}:undefined);
  const pdf=api.pdf,said=here.words,copy:Saving={label:ui('복사'),said:'복사했습니다',run:()=>navigator.clipboard.writeText(said)};
  const savings:Saving[]=onWork?savingsOf(work!,name,at1,pdf,runLocale):[...(sheet?[]:[copy]),{label:ui('워드 저장'),run:()=>saveBlob(name+'.docx',docxOf(documentTitle,said,locale))},{label:ui('PDF 저장'),run:async()=>saveBlob(name+'.pdf',await pdf((sheet&&look==='page'?sheet:sheetOf(board,documentTitle,said,'page',day(here.step.updated_at,locale),locale)).html))},
    ...(sheet?[{label:ui('HTML 저장'),run:()=>saveText(name+'.html',sheet.html,'text/html')},{label:ui('이미지 저장'),run:()=>savePicture(name+'.png',sheet,look==='poster'?1080:820)}]:[])];
  const who=here.node.agent&&here.node.agent!=='manual'&&['agent','decision'].includes(here.node.kind)?<AgentMark agent={here.node.agent} model={here.node.model}/>:ui('내가 적음');
  return <dialog ref={box} className="result-card" aria-labelledby="result-title" onCancel={e=>{e.preventDefault();leave();}} onClick={e=>{if(e.target===e.currentTarget)leave();}}
    onKeyDown={e=>{e.stopPropagation();if(e.shiftKey||e.metaKey||e.altKey||e.ctrlKey)return;const by=e.key==='ArrowLeft'?-1:e.key==='ArrowRight'?1:0;if(!by)return;if((e.target as Element).closest('input,textarea,[role=tablist]'))return;if(places>1)setCard(Math.max(0,Math.min(places-1,at1+by)));else step(by);}}>
    <div className="result-sheet" data-wide={onWork&&work!.kind!=='choices'||undefined}>
      <header>
        <div><h2 id="result-title">{title}</h2><small>{who} · {day(here.step.updated_at,uiLocale)}</small></div>
        <div className="segmented" role="group" aria-label={ui('보는 모양')}>{deck||work?([[true,work?workNames[work.kind]:deck!.kind==='cards'?'카드':deck!.kind==='video'?'영상':'이미지'],[false,'글']] as const).map(([v,text])=><button key={text} type="button" aria-pressed={cards===v} onClick={()=>showCards(v)}>{ui(text)}</button>):looks.map(([l,text])=><button key={l} type="button" aria-pressed={look===l} onClick={()=>setLook(l)}>{ui(text)}</button>)}</div>
        <button type="button" className="icon-button" aria-label={ui('닫기')} title={ui('닫기 (Esc)')} onClick={leave}><Icon name="close"/></button>
      </header>
      {onCards?<DeckView api={api} run={detail.run.id} deck={deck!} at={at1} go={setCard} locale={locale}/>:onWork?<WorkView key={id} work={work!} at={at1} go={setCard} leave={leave} locale={runLocale}/>:sheet?<iframe key={look+id} ref={frame} className={'result-frame is-'+look} title={title} sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" srcDoc={sheet.html}
        onLoad={e=>{const inside=e.currentTarget.contentDocument;if(!inside)return;
          inside.addEventListener('keydown',k=>{if(k.key==='Escape')leave();});
          // The poster has one width of its own and is shown as large as the card allows.
          if(look==='poster'){const root=inside.documentElement;root.style.overflowX='hidden';root.style.scrollbarWidth='thin';
            const fit=()=>{const w=frame.current?.clientWidth;if(w)root.style.setProperty('zoom',String(Math.min(1,(w-11)/1080)));};fit();new ResizeObserver(fit).observe(frame.current!);}
        }}/>:<div className="result-text run-words" lang={locale} tabIndex={0} autoFocus><Said text={here.words}/></div>}
      <footer>
        {steps.length>1&&<><button type="button" className="icon-button" disabled={at<1} aria-label={ui('앞 단계')} title={ui('앞 단계 (←)')} onClick={()=>step(-1)}><Icon name="chevronRight" className="flip"/></button>
        <span>{at+1} / {steps.length}</span>
        <button type="button" className="icon-button" disabled={at>=steps.length-1} aria-label={ui('다음 단계')} title={ui('다음 단계 (→)')} onClick={()=>step(1)}><Icon name="chevronRight"/></button></>}
        <em role="status">{note&&ui(note.message,...note.values)}</em>
        {onCards?<>{deck!.items.length>1&&<button type="button" disabled={saving} onClick={()=>{setSaving(true);void saveCard(api,detail.run.id,deck!,at1,locale).then(()=>done('저장했습니다'),()=>done('저장하지 못했습니다. 다시 눌러 주세요.')).finally(()=>setSaving(false));}}>{ui('이것만 저장')}</button>}
          <button type="button" className="primary" disabled={saving} onClick={()=>{setSaving(true);void saveDeck(api,detail.run.id,deck!,name,n=>done('{0} / {1} 준비 중',n,deck!.items.length),locale).then(()=>done('저장했습니다'),()=>done('저장하지 못했습니다. 다시 눌러 주세요.')).finally(()=>setSaving(false));}}>{ui(deck!.items.length>1?'모두 저장':'저장')}</button></>:savings.length?<Save list={savings} done={done}/>:null}
      </footer>
    </div>
  </dialog>;
}
