/** @jsxRuntime automatic */
import {useEffect,useRef,useState} from 'react';
import {newId,type FlowDoc,type Op,type RunDetail,type Thread} from '@aflow/core';
import type {Api} from './api.ts';
import type {Target} from './diagram.ts';
import {Icon} from './icons.tsx';
import {drawnAll,guidePlace,guideSteps,keepGuide,practised,sampleAnswer,sampleSteps,writeId,type GuideStep} from './guideSteps.ts';
import type {HelpTab} from './Help.tsx';
import {ui,useLanguage} from './i18n.ts';
import type {Tab} from './workspaceTabs.ts';

/** Shows where to look, and stays out of the way of the pointer. */
function Mark({at}:{at:string}){
  const ring=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    let frame=0,found=false;
    const follow=()=>{
      const target=document.querySelector(at),el=ring.current;
      // Further down a panel it would go unseen. The canvas keeps its own view.
      if(target&&!found){found=true;if(!target.closest('.react-flow'))target.scrollIntoView({block:'nearest'});}
      const box=target?.getBoundingClientRect();
      if(el){
        const seen=!!box&&box.width>0&&!document.querySelector('dialog[open]');
        el.hidden=!seen;
        if(seen)Object.assign(el.style,{left:box.left-5+'px',top:box.top-5+'px',width:box.width+10+'px',height:box.height+10+'px'});
      }
      frame=requestAnimationFrame(follow);
    };
    follow();return ()=>cancelAnimationFrame(frame);
  },[at]);
  return <div ref={ring} className="guide-mark" hidden aria-hidden="true"/>;
}

/** What to press stands out from the sentence around it. */
const Says=({text}:{text:string})=><>{text.split('**').map((part,i)=>i%2?<strong key={i}>{part}</strong>:part)}</>;

type Props={doc:FlowDoc;threads:readonly Thread[];details:readonly RunDetail[];api:Pick<Api,'nextStep'|'submitStep'>;ready:boolean;
  edit:(ops:Op[])=>boolean;show:(tab:Tab)=>void;pick:(target:Target)=>void;drew:()=>void;updateRun:(run:RunDetail)=>void;help:(tab:HelpTab)=>void};

/** Walks through a practice board. Each step is done with the real controls, and notices by itself when it is done. */
export function Guide(props:Props){
  const [step,setStep]=useState<GuideStep|undefined>(()=>{const at=guidePlace();return at?.flow===props.doc.flow.id?at.step:undefined;});
  return step?<GuideCard {...props} step={step} go={next=>{keepGuide(next&&{flow:props.doc.flow.id,step:next});setStep(next);}}/>:null;
}

function GuideCard({doc,threads,details,api,ready,edit,show,pick,drew,updateRun,help,step,go}:Props&{step:GuideStep;go:(step?:GuideStep)=>void}){
  useLanguage();
  const at=guideSteps.findIndex(s=>s.id===step),now=guideSteps[at],last=step==='end';
  const done=now.done?.({doc,threads,details})??false,[error,setError]=useState('');
  const insert=()=>{const ops=sampleSteps(doc);if(ops.length&&!edit(ops)){setError('단계를 넣지 못했습니다. 다시 눌러 주세요.');return false;}setError('');if(ops.length)drew();return true;};
  // What a step talks about has to be on the board, also when it was opened out of turn.
  const opened=useRef<GuideStep>(undefined),drawn=drawnAll(doc);
  useEffect(()=>{
    if(!ready||opened.current===step)return;
    if(!last&&at>guideSteps.findIndex(s=>s.id==='compose')&&!drawn){insert();return;}
    if(step==='run')insert();
    opened.current=step;setError('');
    if(now.pick)pick({type:'node',id:now.pick});
    if(now.tab)show(now.tab);
  },[step,ready,drawn]);
  // The step that would ask a model gets the prepared text instead, through the same door a conversation uses.
  const answering=useRef<string>(undefined);
  const open=practised(details).find(d=>d.run.status!=='cancelled'&&d.steps.some(s=>s.node_id===writeId&&s.status==='ready'));
  useEffect(()=>{
    if(!open||answering.current===open.run.id)return;
    const run=open.run.id;
    answering.current=run;
    const timer=setTimeout(()=>{void (async()=>{
      try{
        const next=await api.nextStep(run,'manual');
        if(!next.packet||next.packet.node_id!==writeId)return;
        const result=await api.submitStep(run,writeId,{lease_token:next.packet.lease_token,submission_id:newId('guide'),output:{answer:ui(sampleAnswer)}});
        updateRun(result.run);
      }catch(e){answering.current=undefined;setError(ui('예시 글을 넣지 못했습니다. {0}',(e as Error).message));}
    })();},900);
    return ()=>{clearTimeout(timer);if(answering.current===run)answering.current=undefined;};
  },[open?.run.id]);
  const next=guideSteps[at+1]?.id;
  // Without a run there is nothing to approve yet.
  const first=step==='check'&&!practised(details).length,pointed=first?guideSteps.find(s=>s.id==='run')!.mark:now.mark;
  const mark=typeof pointed==='function'?pointed(doc):pointed;
  const instruction=first?ui('먼저 **실행**을 누르세요. 준비된 예시 글이 나오면 읽고 승인합니다.'):
    typeof now.body==='function'?now.body(doc):ui(now.body);
  return <>
    {mark&&!done&&<Mark key={mark} at={mark}/>}
    <section className="guide-card" aria-label={ui('따라 해보기')} data-done={done||undefined}>
      <header><span>{last?ui('따라 해보기'):ui('따라 해보기 {0} / {1}',at+1,guideSteps.length-1)}</span>
        <button type="button" className="icon-button" aria-label={ui('따라 해보기 닫기')} title={ui('닫기')} onClick={()=>go()}><Icon name="close" size={13}/></button></header>
      <h3>{ui(now.title)}</h3><p><Says text={instruction}/></p>
      <p className="guide-done" role="status">{done?<><Icon name="check" size={13}/>{now.said?.(doc)??ui('해냈습니다.')}</>:''}</p>
      {error&&<p className="field-error" role="alert">{ui(error)}</p>}
      <footer>
        {last?<><button type="button" onClick={()=>help('can')}>{ui('할 수 있는 일 보기')}</button><button type="button" className="primary" onClick={()=>go()}>{ui('마치기')}</button></>:<>
          {at>0&&<button type="button" className="link-button" onClick={()=>go(guideSteps[at-1].id)}>{ui('이전')}</button>}<span/>
          {!done&&now.done&&<button type="button" className="link-button" onClick={()=>go(next)}>{ui('건너뛰기')}</button>}
          {step==='compose'&&!done?<button type="button" className="primary guide-press" disabled={!ready} onClick={insert}>{ui('예시 단계 넣기')}</button>:
            (done||!now.done)&&<button type="button" className="primary" onClick={()=>go(next)}>{ui('다음')}</button>}
        </>}
      </footer>
    </section>
  </>;
}

