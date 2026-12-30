/** @jsxRuntime automatic */
import {useEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {deckIn,filesIn,isAppLocale,localeTag,type AppLocale,workIn,type RunDetail,type StepVisit} from '@aflow/core';
import {Icon} from './icons.tsx';
import {Said} from './Said.tsx';
import type {Api} from './api.ts';
import {DeckStrip} from './Deck.tsx';
import {WorkPeek} from './WorkView.tsx';
import {itemTitle} from './labels.ts';
import {AgentMark,makerOf} from './AgentMark.tsx';
import {Beam,Metal} from './glow.tsx';
import {finalSteps,runSteps} from './work.ts';
import {LinksButton} from './ProgramNote.tsx';
import {runNumber,runSeconds} from './RunInputValues.ts';
import {stepErrorText} from './automationText.ts';
import {getAppLocale,ui} from './i18n.ts';
import {Orb,doingOf} from './Doing.tsx';
import {runPlaceText,runState} from './machineText.ts';

/** What a person or an agent wrote. Other results are data and stay in the record. */
export function wordsOf(output:unknown):string|undefined{
  if(!output||typeof output!=='object')return;
  const {title,answer,made,files,parts,locale,...rest}=output as Record<string,unknown>;
  const said=typeof answer==='string'&&!answer.trim()?filesIn(output).map(f=>'- '+f.name).join('\n'):answer;
  return typeof said==='string'&&!Object.keys(rest).length?said:undefined;
}
function Since({at}:{at:string}){
  const [now,setNow]=useState(Date.now);
  useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),1000);return ()=>clearInterval(timer);},[]);
  const s=Math.max(0,Math.round((now-Date.parse(at))/1000));
  const minutes=new Intl.NumberFormat(localeTag(getAppLocale()),{style:'unit',unit:'minute'});
  return <>{s<60?runSeconds(s):minutes.format(Math.floor(s/60))+' '+runSeconds(s%60)}</>;
}

function resultLanguage(output:unknown,fallback:AppLocale='ko'){
  const language=(output as {locale?:unknown}|null)?.locale;
  return isAppLocale(language)?language:fallback;
}

const marks:Partial<Record<StepVisit['status'],string>>={done:'done',failed:'failed',rejected:'failed',claimed:'busy',running:'busy',ready:'busy',approved:'busy',waiting_approval:'ask',needs_check:'ask'};

/** The run as one list: what each step said, what is going on, and what is asked of the user. */
export function RunProgress({detail,focus,selected,ask,open:enlarge,api}:{detail:RunDetail;api:Api;/** Shows an answer in full, over the board. */open?:(id:string)=>void;focus?:(id:string)=>void;/** The node picked on the board. Its step comes into view. */selected?:string;ask:(step:StepVisit)=>ReactNode}){
  const steps=useMemo(()=>runSteps(detail.snapshot,detail.snapshot),[detail.snapshot]);
  const last=useMemo(()=>{const map=new Map<string,StepVisit>();for(const s of detail.steps)if((map.get(s.node_id)?.visit??0)<=s.visit)map.set(s.node_id,s);return map;},[detail.steps]);
  const [open,setOpen]=useState<ReadonlySet<string>>(new Set()),[copied,setCopied]=useState('');
  const ended=detail.run.status!=='running'&&detail.run.status!=='waiting';
  // The steps nothing follows carry the result. On a straight flow that is the last one.
  const finals=finalSteps(steps,detail.snapshot.edges);
  const ends=detail.run.status==='completed'?steps.flatMap(n=>{const words=wordsOf(last.get(n.id)?.output);return words&&finals.has(n.id)?[{id:n.id,title:itemTitle(n.title),words,lang:resultLanguage(last.get(n.id)?.output,detail.run.locale),deck:deckIn(last.get(n.id)?.output),work:workIn(last.get(n.id)?.output,detail.run.locale)}]:[];}):[];
  // Several ends are several answers. They read better in their places below.
  const results=ends.length===1?ends:[],said=steps.flatMap(n=>{const words=wordsOf(last.get(n.id)?.output);return words?[itemTitle(n.title)+'\n'+words]:[];});
  // What the user filled in was read when it was filled in.
  const given=steps.filter(n=>n.answer!==undefined),[allGiven,showGiven]=useState(false);
  const list=useRef<HTMLOListElement>(null),here=steps.some(n=>n.id===selected)?selected:undefined;
  useEffect(()=>{if(here)list.current?.querySelector('[data-here]')?.scrollIntoView?.({block:'nearest',behavior:'smooth'});},[here]);
  // The end of a run that is being watched is brought into view and stands out until it is touched.
  const top=useRef<HTMLDivElement>(null),was=useRef(detail.run.status),[fresh,setFresh]=useState(false);
  useEffect(()=>{
    const live=was.current==='running'||was.current==='waiting';
    was.current=detail.run.status;
    if(!live||detail.run.status!=='completed')return;
    setFresh(true);
    (top.current??list.current?.querySelector('[data-final]'))?.scrollIntoView?.({block:'start',behavior:'smooth'});
  },[detail.run.status]);
  const toggle=(id:string)=>setOpen(now=>{const next=new Set(now);if(!next.delete(id))next.add(id);return next;});
  return <section className="field-group run-progress" data-fresh={fresh||undefined} onPointerDown={()=>setFresh(false)}>
    {results.length>0&&<div ref={top} className="run-result">
      <h3>{ui("결과")}</h3>
      {results.map(r=><div key={r.id}><b>{r.title}</b>{enlarge&&<Metal preset="gold"><button type="button" className="primary result-open" onClick={()=>enlarge(r.id)}><Icon name="expand" size={13}/>{ui("결과 크게 보기")}</button></Metal>}{r.deck?<DeckStrip locale={detail.run.locale??'ko'} api={api} run={detail.run.id} deck={r.deck} open={enlarge&&(()=>enlarge(r.id))}/>:r.work?<WorkPeek locale={detail.run.locale??'ko'} work={r.work} open={enlarge&&(()=>enlarge(r.id))}/>:<div className="run-words" lang={r.lang}><Said text={r.words}/></div>}</div>)}
    </div>}
    <header><h3>{results.length?ui('지나온 단계'):ended&&detail.run.status!=='completed'?ui('지난 실행'):ui('진행')}</h3>{ended&&said.length>1&&<button type="button" className="link-button" onClick={()=>void navigator.clipboard.writeText(said.join('\n\n')).then(()=>setCopied('복사했습니다'),()=>setCopied('복사하지 못했습니다'))}>{ui(copied||'모두 복사')}</button>}<span className={'badge run-'+detail.run.status}>{runState(detail.run.status,detail.place)}</span></header>
    {runPlaceText(detail.place).map(text=><p className="run-place-note muted" key={text} role="status">{text}</p>)}
    <ol ref={list}>{given.length>3&&<li data-mark="done" className="run-given"><span className="run-mark" aria-hidden="true"><Icon name="check" size={12}/></span><div><button type="button" className="run-step" aria-expanded={allGiven} onClick={()=>showGiven(!allGiven)}><b>{ui('입력 {0}개',runNumber(given.length))}</b><small>{allGiven?ui('접기'):ui('펼치기')}</small></button></div></li>}
    {steps.map((n,i)=>{
      if(given.length>3&&!allGiven&&given.includes(n)&&n.id!==here)return null;
      const step=last.get(n.id),words=wordsOf(step?.output),mark=step?marks[step.status]:undefined,question=step&&ask(step),shown=open.has(n.id),maker=n.kind==='agent'||n.kind==='decision'&&!n.rule?makerOf(n):undefined,who=maker?<AgentMark agent={n.agent} model={n.model}/>:'';
      const doing=ended?undefined:doingOf(step,n),deck=deckIn(step?.output),made=workIn(step?.output,detail.run.locale),error=stepErrorText(step);
      return <li key={n.id} data-mark={mark??(ended?'skipped':'next')} data-here={n.id===here||undefined} data-final={detail.run.status==='completed'&&!!words&&finals.has(n.id)||undefined}>
        <span className="run-mark" aria-hidden="true">{mark==='done'?<Icon name="check" size={12}/>:mark==='failed'?<Icon name="close" size={12}/>:mark==='ask'&&doing?<Orb state={doing.orb}/>:runNumber(i+1)}</span>
        <div>
          <button type="button" className="run-step" aria-expanded={words&&!deck&&!made?shown:undefined} onClick={()=>{if(words&&!deck&&!made)toggle(n.id);focus?.(n.id);}}><b>{itemTitle(n.title)}</b>
            <small>{mark==='busy'?<>{who||(n.agent==='manual'?ui('내 대화'):detail.place?.name??ui('이 컴퓨터'))} · <Since at={step!.updated_at}/></>:mark==='ask'?ui('확인해 주세요'):mark==='failed'?step!.status==='rejected'?ui('거절함'):ui('실패'):mark==='done'?who:''}</small></button>
          {mark==='busy'&&doing&&<button type="button" className="run-live" title={ui("보드에서 보기")} onClick={()=>focus?.(n.id)}>
            {step!.status!=='ready'&&<Beam radius={10}/>}<Orb state={doing.orb} size={64}/>
            <span><b role="status">{doing.label}</b>{doing.about.slice(-3).map((what,at,all)=><small key={what} data-now={at===all.length-1||undefined}>{what}</small>)}</span></button>}
          {error&&mark==='failed'&&<p className="field-error">{error}{/Codex|Claude|Grok|grok/.test(error)&&<> <LinksButton/></>}</p>}
          {deck&&<DeckStrip locale={detail.run.locale??'ko'} api={api} run={detail.run.id} deck={deck} width={72} open={enlarge&&(()=>enlarge(n.id))}/>}
          {made&&!question&&<WorkPeek locale={detail.run.locale??'ko'} work={made} open={enlarge&&(()=>enlarge(n.id))}/>}
          {words&&!question&&!deck&&!made&&<div className="run-words" lang={resultLanguage(step?.output,detail.run.locale)} data-short={!shown||undefined} data-opens={!!enlarge||undefined} title={enlarge?ui('눌러서 크게 보기'):undefined}
            onClick={e=>{if(enlarge&&!(e.target as Element).closest('a')&&!getSelection()?.toString())enlarge(n.id);}}><Said text={words}/>
            {enlarge&&<button type="button" className="words-open" lang={getAppLocale()} aria-label={ui('{0} 결과 크게 보기',itemTitle(n.title))} onClick={e=>{e.stopPropagation();enlarge(n.id);}}><Icon name="expand" size={12}/>{ui("크게 보기")}</button>}</div>}
          {question}
        </div>
      </li>;
    })}</ol>
  </section>;
}
