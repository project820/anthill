/** @jsxRuntime automatic */
import {useEffect,useRef,useState} from 'react';
import {abilities,abilityWords,type HelpAnswer} from '@aflow/core';
import type {Api} from './api.ts';
import {Orb} from './Doing.tsx';
import {ui,useLanguage} from './i18n.ts';
import {Icon} from './icons.tsx';
import {modelName,useProfile,type Choice} from './modelChoice.ts';
import {ProgramNote,Trouble} from './ProgramNote.tsx';
import type {GuideStep} from './guideSteps.ts';

type Turn={question:string;reply:HelpAnswer};
// Kept for as long as this window is open, so the help can be closed to try something out.
let kept:{turns:Turn[];draft:string}={turns:[],draft:''};
export const askExamples=['이 앱으로 뭘 할 수 있어?','긴 기획서를 보드로 만들고 싶어','잘 만든 보드를 다른 데서 또 쓰고 싶어','AI가 한 일을 내가 확인하고 넘기고 싶어','보드를 다른 Mac에서 실행하려면 어떻게 해?'];
const limits={partly:'일부만 되는 일입니다',no:'아직 없는 기능입니다'};

function Waiting({stop}:{stop:()=>void}){
  const [seconds,tick]=useState(0);
  useEffect(()=>{const timer=setInterval(()=>tick(n=>n+1),1000);return ()=>clearInterval(timer);},[]);
  return <p className="ask-waiting"><Orb state="searching"/><span role="status">{ui('답을 찾는 중')}</span> · {ui('{0}초',seconds)}<button type="button" className="link-button" onClick={stop}>{ui('멈추기')}</button></p>;
}

export function Answered({turn:{question,reply},begin,busy}:{turn:Turn;begin:(step:GuideStep)=>void;busy?:boolean}){
  const locale=useLanguage();
  const ways=reply.related.flatMap(title=>abilities.find(a=>a.title===title)??[]);
  return <li><p className="ask-question">{question}</p>
    <div className="ask-answer">
      {reply.can!=='yes'&&<span className="ask-can" data-can={reply.can}>{ui(limits[reply.can])}</span>}
      <p>{reply.answer}</p>
      {ways.length>0&&<ul>{ways.map(a=>{
        const {title,where}=abilityWords(a,locale);
        return <li key={a.title}><span><b>{title}</b><small>{where}</small></span>
          {a.step&&<button type="button" disabled={busy} aria-label={ui('해보기')+' · '+title} onClick={()=>begin(a.step!)}>{ui('해보기')}</button>}</li>;
      })}</ul>}
      <small className="ask-model">{modelName(reply.model,reply.agent as Choice['agent'])}</small>
    </div>
  </li>;
}

/** Ask about Anthill in your own words. Only the question and the manual go to the model. */
export function AskHelp({api,begin,busy}:{api:Pick<Api,'askHelp'|'getSettings'|'putSettings'>;begin:(step:GuideStep)=>void;busy?:boolean}){
  useLanguage();
  const [turns,setTurns]=useState(kept.turns),[draft,setDraft]=useState(kept.draft),[asked,setAsked]=useState<string>(),[error,setError]=useState('');
  const job=useRef<AbortController>(undefined),log=useRef<HTMLDivElement>(null),field=useRef<HTMLTextAreaElement>(null);
  const {profile}=useProfile(api),mine=profile?.assistant,agent=mine&&mine.agent!=='manual'?mine.agent:profile?.worker;
  useEffect(()=>{kept={turns,draft};},[turns,draft]);
  useEffect(()=>{field.current?.focus();return ()=>job.current?.abort();},[]);
  useEffect(()=>{const el=log.current;el?.scrollTo({top:el.scrollHeight});},[turns,asked,error]);
  async function ask(text:string){
    const question=text.trim();
    if(!question||asked)return;
    const own=job.current=new AbortController();
    setAsked(question);setDraft('');setError('');
    try{
      const reply=await api.askHelp(question,turns.map(t=>({question:t.question,answer:t.reply.answer})).slice(-6),own.signal);
      if(!own.signal.aborted)setTurns(now=>[...now,{question,reply}]);
    }catch(e){
      // Stopped or closed, the question goes back to where it was written.
      setDraft(now=>now.trim()?now:question);
      if(!kept.draft.trim())kept={...kept,draft:question};
      if(!own.signal.aborted)setError((e as Error).message);
    }finally{setAsked(undefined);field.current?.focus();}
  }
  return <div className="help-ask">
    <div className="ask-log" ref={log}>
      {!turns.length&&!asked?<div className="ask-start"><Orb state="listening" size={64}/><h3>{ui('무엇을 하고 싶으세요?')}</h3><p>{ui('하고 싶은 일이나 궁금한 기능을 편하게 적으면, 어디서 어떻게 하는지 알려 드립니다.')}</p>
        <div>{askExamples.map(e=><button type="button" key={e} onClick={()=>void ask(ui(e))}>{ui(e)}</button>)}</div></div>:
        <ol aria-live="polite">{turns.map((t,i)=><Answered key={i} turn={t} begin={begin} busy={busy}/>)}{asked&&<li><p className="ask-question">{asked}</p><Waiting stop={()=>job.current?.abort()}/></li>}</ol>}
      {error&&<Trouble text={ui(error)} alert/>}
    </div>
    <form onSubmit={e=>{e.preventDefault();void ask(draft);}}>
      <ProgramNote agent={agent}/>
      <div><textarea ref={field} rows={1} maxLength={2000} value={draft} aria-label={ui('Anthill에 대해 묻기')} placeholder={ui('예: 회의 내용을 붙여넣고 할 일로 나누고 싶어')} onChange={e=>setDraft(e.target.value)}
        onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing&&e.nativeEvent.keyCode!==229){e.preventDefault();void ask(draft);}}}/>
        <button type="submit" className="primary" disabled={!draft.trim()||!!asked} aria-label={ui('물어보기')}><Icon name="chevronUp"/></button></div>
      <p><span>{agent?ui('{0}에 이 대화와 사용 설명만 보냅니다. 보드 내용은 보내지 않습니다.',modelName(mine?.agent===agent?mine.model:null,agent)):ui('이 대화와 사용 설명만 보냅니다. 보드 내용은 보내지 않습니다.')}</span>
        {turns.length>0&&<button type="button" className="link-button" disabled={!!asked} onClick={()=>{setTurns([]);setError('');}}>{ui('대화 지우기')}</button>}</p>
    </form>
  </div>;
}
