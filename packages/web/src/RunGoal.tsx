/** @jsxRuntime automatic */
import { ui } from './i18n.ts';
import {boardAcceptsInput} from './canvasKeys.ts';
import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {isDrawn,linkHost,type Control,type FlowDoc,type Op,type PlanStep,type Preset} from '@aflow/core';
import type {Api} from './api.ts';
import {Icon} from './icons.tsx';
import {itemTitle} from './labels.ts';
import {ideaText,isStarterTitle} from './ideaTools.ts';
import {workOf} from './work.ts';
import {Orb} from './Doing.tsx';
import {AgentMark} from './AgentMark.tsx';
import {Metal} from './glow.tsx';
import {inOrder,openAsks,planOps} from './runPlan.ts';
import {ModelMenu} from './ModelMenu.tsx';
import {useProfile,type Choice} from './modelChoice.ts';
import {makeNames} from './WorkFields.tsx';
import {InputsPanel} from './Controls.tsx';
import {bringFiles,filesOf,hasFiles} from './files.tsx';
import {UnfoldStart,dropText,heldOnlyInMemory,heldText,holdText,isLong,usePromptId} from './UnfoldStart.tsx';
import {ProgramNote,Trouble} from './ProgramNote.tsx';
import type {Unfolder} from './unfold.ts';
import {isRunComposition,runErrorText,runNumber, runSeconds, RunMessage} from './RunInputValues.ts';
import {boxLinks} from './boardLinks.ts';
import {needsPrompt} from './newFlowInput.ts';

type Draft={text?:string;heldAtEdit?:string;before?:string;asks?:{label:string;question:string}[];plan?:PlanStep[];limits?:string[];presets?:Preset[];of?:string;answers?:Record<string,string>};
// Kept while other tabs are open. The text itself is saved with the board.
const drafts=new Map<string,Draft>();
/** The text a board was made of, for as long as this window is open. */
const taken=new Map<string,string>();

/** The part of the board a plan was made for. Moving things about does not count. */
const gist=(doc:FlowDoc)=>JSON.stringify([doc.nodes.filter(n=>n.kind!=='group').map(n=>[n.id,n.kind,n.title,n.body,n.answer,n.agent]),doc.edges.map(e=>[e.source,e.target,e.source_port,e.when])]);

function Working({what,orb,stop}:{what:string;orb:'composing'|'connecting';stop:()=>void}){
  const [seconds,tick]=useState(0);
  useEffect(()=>{const timer=setInterval(()=>tick(n=>n+1),1000);return ()=>clearInterval(timer);},[]);
  return <p className="goal-working" role="status"><Orb state={orb}/>{what} · {runSeconds(seconds)}<button type="button" className="link-button" onClick={stop}>{ui("멈추기")}</button></p>;
}

const controlLine=(c:Control)=>c.kind==='pick'
  ? ui('고르기 {0}개 · {1}',runNumber(c.options.length),c.options.map(o=>o.name).join(', '))
  : c.kind==='scale'?ui('정도 {0}~{1}',runNumber(c.min),runNumber(c.max)+(c.unit??''))
  : c.kind==='text'?ui('글로 적기 (선택)'):c.optional?ui('파일 붙이는 자리 (선택)'):ui('파일 붙이는 자리');

function PlanRow({step,index,title,answer,write}:{step:PlanStep;index:number;title:string;answer:string;write:(text:string)=>void}){
  const [open,setOpen]=useState(false);
  const who=step.who==='agent'||step.who==='decision'?<><AgentMark agent={step.agent} model={step.model}/>{step.who==='decision'?ui(' · 갈래 나누기'):step.makes?' · '+ui(makeNames[step.makes.kind])+(isDrawn(step.makes)?' '+step.makes.ratio:'')+(step.makes.style?' · '+step.makes.style:''):step.web?ui(' · 웹 검색'):''}{step.each?ui(' · 항목마다'):''}</>:
    step.who==='approval'?ui('내가 보고 고르기'):step.who==='write'?ui('내가 적기'):step.who==='any'?ui('OR · 먼저 온 길로'):ui('메모');
  const text=step.who==='decision'?step.task+'\n'+ui('결과: {0}',step.outcomes?.join(' / ')??''):step.task;
  return <li data-who={step.who}>
    <span className="step-number">{runNumber(index+1)}</span>
    <div><p className="plan-title"><b>{step.when&&<i>{step.when}</i>}{title}</b><small>{who}</small></p>
      {step.control?<p className="plan-task">{controlLine(step.control)}</p>:step.who==='write'?step.ask?<label><span>{step.ask}</span><input value={answer} onChange={e=>write(e.target.value)} placeholder={ui("여기에 답하기")}/></label>:<p className="plan-task">{step.answer}</p>:
        text&&<button type="button" className="plan-task" data-open={open||undefined} aria-expanded={open} onClick={()=>setOpen(!open)}>{text}</button>}
    </div>
  </li>;
}

/** Say what is wanted. The steps, and who does each one, are worked out from that. */
export function RunGoal({api,doc,confirmedGoal,view,edit,scope,unscope,ready,needsInput,busy,run,drew,unfolder,stop,stopping,focus}:{
  focus?:(id:string)=>void;
  /** Takes a long text apart on the board. */
  unfolder?:Unfolder;
  /** Given while a run is going on. */
  stop?:()=>void;/** Asked to stop already. Its Mac has yet to hear of it. */stopping?:boolean;
  api:Api;doc:FlowDoc;view:FlowDoc;edit:(ops:Op[])=>boolean;
  /** Null is a confirmed empty goal. Undefined uses the document goal. */
  confirmedGoal?:string|null;
  /** Nodes picked on the canvas. Only these are planned. */
  scope?:string[];unscope:()=>void;
  ready:boolean;needsInput:boolean;busy:boolean;
  /** Starts once the board is saved. drawn: it was changed just now. */
  run:(drawn:boolean)=>void;
  /** New steps were drawn, so the board can bring them into view. */
  drew?:()=>void;
}){
  // Only this board is planned. The steps of a linked one are decided on the original.
  const board=useMemo(()=>boxLinks(doc),[doc]);
  const id=doc.flow.id,saved=doc.flow.goal??'';
  const confirmed=confirmedGoal===undefined?saved:confirmedGoal??'';
  const promptId=usePromptId(id);
  const [draft,setDraft]=useState<Draft>(()=>drafts.get(promptId)??{}),[working,setWorking]=useState<'polish'|'plan'>(),[error,setError]=useState<string|RunMessage>('');
  const job=useRef<AbortController>(undefined),field=useRef<HTMLTextAreaElement>(null),picker=useRef<HTMLInputElement>(null),desk=useRef<HTMLElement>(null),{profile,save:saveProfile}=useProfile(api);
  // The request stays on top. What is brought into view stops below it.
  useLayoutEffect(()=>{
    const el=desk.current,box=el?.closest<HTMLElement>('[role=tabpanel]');
    if(!el||!box||typeof ResizeObserver==='undefined')return;
    const watch=new ResizeObserver(()=>{box.style.scrollPaddingTop=el.offsetHeight+10+'px';});
    watch.observe(el);return ()=>{watch.disconnect();box.style.scrollPaddingTop='';};
  },[]);
  const change=(next:Partial<Draft>)=>{
    const source='text' in next?{heldAtEdit:next.text===undefined?undefined:heldText(promptId)}:{};
    setDraft(now=>{const all={...now,...next,...source};drafts.set(promptId,all);return all;});
  };
  // A board that so far says one thing has already said what it is for.
  const said=board.nodes.length===1&&!board.edges.length&&board.nodes[0].kind!=='group'&&!board.nodes[0].body&&!isStarterTitle(board.nodes[0].title)?board.nodes[0].title:'';
  const held=heldText(promptId);
  const text=draft.text??held??(saved||said),plan=draft.plan,answers=draft.answers??{},asks=draft.asks??[];
  useEffect(()=>()=>job.current?.abort(),[]);
  useEffect(()=>{
    const take=(incoming:string|undefined)=>{
      if(!incoming||incoming===drafts.get(promptId)?.text)return;
      change({text:incoming,before:undefined,asks:[],plan:undefined});
      field.current?.scrollTo?.({top:0});
    };
    const hear=()=>{if(boardAcceptsInput(desk.current?.closest('.workspace')??desk.current))take(heldText(promptId));};
    // Keep edits based on the current cached text. A paste while this panel was closed replaces it.
    if(held?.trim()!==confirmed&&(draft.text===undefined||held!==draft.heldAtEdit))take(held);
    window.addEventListener('anthill-long',hear);return ()=>window.removeEventListener('anthill-long',hear);
  },[promptId]);
  // Taken back from the board, the text returns to where it was written. Put on it again, it leaves.
  const onBoard=board.nodes.some(n=>n.part),going=!!unfolder?.now;
  useEffect(()=>{
    const was=taken.get(promptId);
    if(!was||going)return;
    if(!onBoard&&draft.text===undefined)change({text:was});
    else if(onBoard&&draft.text===was)change({text:undefined});
  },[promptId,onBoard,going]);
  // Keep the local draft until the server confirms it.
  useEffect(()=>{
    const cached=heldText(promptId);
    const confirmedHeld=cached!==undefined&&cached.trim()===confirmed;
    if(confirmedHeld)dropText(promptId);
    else if(cached!==undefined)return;
    if(draft.text?.trim()===confirmed||(confirmedHeld&&draft.text===undefined))change({text:undefined});
  },[promptId,confirmed,held]);
  useEffect(()=>{if(scope)field.current?.focus();},[scope]);
  // A text this long is meant for the board. It is not carried along with every step.
  const tooLong=(value:string)=>value.trim().length>20_000;
  const keep=(value=text)=>{
    if(tooLong(value)){holdText(promptId,value);return true;}
    const goal=value.trim();
    const accepted=goal===saved||edit([{op:'flow.update',set:{goal:goal||null}}]);
    if(held!==undefined){
      if(goal===confirmed)dropText(promptId);
      else holdText(promptId,value);
    }
    return accepted;
  };
  async function ask(what:'polish'|'plan'){
    job.current?.abort();
    const own=job.current=new AbortController();
    keep();setWorking(what);setError('');
    try{
      if(what==='polish'){
        const next=await api.polishGoal(id,text.trim(),own.signal);
        keep(next.goal);
        change({text:next.goal,before:text,asks:next.asks});
      }else{const of=gist(board),next=await api.planFlow(id,text.trim(),scope,own.signal);change({plan:next.steps,limits:next.limits,presets:next.presets,of,answers:{},asks:[]});}
    }catch(e){if(!own.signal.aborted)setError((e as Error).message);}
    finally{if(job.current===own)setWorking(undefined);}
  }
  const answerAsk=(label:string,value:string)=>{
    if(!value.trim())return;
    const next=text.trimEnd()+'\n'+label+': '+value.trim();
    change({text:next,asks:asks.filter(a=>a.label!==label)});keep(next);
  };
  const rows=plan?inOrder(plan.filter(s=>s.title!==undefined||board.nodes.some(n=>n.id===s.id)),doc,view):[],open=openAsks(rows,answers);
  const title=(s:PlanStep)=>s.title??itemTitle(doc.nodes.find(n=>n.id===s.id)?.title??'');
  const planned=new Set(rows.map(s=>s.id)),leftOver=view.nodes.some(n=>n.kind==='draft'&&!planned.has(n.id));
  function draw(start=false){
    if(draft.of!==gist(board)){change({plan:undefined});setError(new RunMessage('구성하는 사이 보드가 바뀌었습니다. 바뀐 보드로 다시 구성해 주세요.'));return;}
    const ops=planOps(board,rows,answers,draft.presets);
    if(ops.length&&!edit(ops)){setError(new RunMessage('보드에 넣지 못했습니다. 다시 시도해 주세요.'));return;}
    change({plan:undefined,answers:undefined});unscope();if(rows.some(s=>s.title!==undefined))drew?.();if(start)run(ops.length>0);
  }
  const unsaid=plan?[]:view.nodes.filter(n=>n.answer!==undefined&&!n.answer.trim()&&!n.files?.length&&!n.control?.optional&&doc.nodes.some(o=>o.id===n.id&&workOf(o)==='write'));
  const off=busy||!!working||!!unfolder?.now;
  /** Something is still missing. The button leads there instead of vanishing. */
  function lead(){
    const panel=desk.current?.closest('[role=tabpanel]'),row=panel?.querySelector<HTMLElement>(unsaid.length?'[data-input="'+CSS.escape(unsaid[0].id)+'"]':'.run-issue')??panel?.querySelector<HTMLElement>('.who-does');
    if(!row){setError(new RunMessage('아직 실행할 수 없습니다. 아래에 표시된 단계를 먼저 고쳐 주세요.'));return;}
    row.closest('details')?.setAttribute('open','');
    row.scrollIntoView({block:'center',behavior:'smooth'});
    // The buttons in the title only lock or find it. What fills it stands below.
    [...row.querySelectorAll<HTMLElement>('input:not([hidden]),textarea,select,button')].find(el=>!el.closest('header'))?.focus({preventScroll:true});
    row.animate([{backgroundColor:'color-mix(in srgb,var(--accent) 26%,transparent)'},{backgroundColor:'transparent'}],{duration:1400,easing:'ease-out'});
  }
  const pendingPrompt=needsPrompt(text)||(isLong(text)&&text.trim()!==saved);
  const unfolding=!!unfolder&&!!text.trim()&&!plan&&!working&&!scope&&(!doc.edges.length||pendingPrompt);
  const worker=plan?.find(s=>s.agent&&(s.who==='agent'||s.who==='decision')),same=worker&&plan!.every(s=>!s.agent||s.agent===worker.agent&&s.model===worker.model);
  const more=asks.length>0||unsaid.length>0||!!scope||!!plan&&!working;
  return <><section ref={desk} className="field-group run-goal">
    <header><label htmlFor="goal-text">{ui("무엇을 해 드릴까요?")}</label>{profile?.composer&&<span title={ui("‘AI 다듬기’와 ‘구성하기’를 맡는 모델")}><ModelMenu api={api} label={ui("다듬고 구성할 모델")} value={profile.composer} disabled={off} save={composer=>saveProfile({composer})}/></span>}</header>
    <ProgramNote agent={profile?.composer?.agent}/>
    <div className="goal-field">
      <textarea id="goal-text" ref={field} rows={isLong(text)?6:2} maxLength={400_000} value={text} readOnly={!!working} onPaste={e=>{const files=[...e.clipboardData.files];if(files.length&&!e.clipboardData.getData('text/plain')){e.preventDefault();e.stopPropagation();bringFiles({files});}}} onDragOver={e=>{if(hasFiles(e.dataTransfer))e.preventDefault();}} onDrop={e=>{if(hasFiles(e.dataTransfer)){e.preventDefault();void filesOf(e.dataTransfer).then(files=>bringFiles({files}));}}} onChange={e=>change({text:e.target.value})} onBlur={()=>{if(text!==held)keep();}}
        placeholder={ui("예: 3살 아이와 부산 근처 1박 2일. 24일 출발, 전기차로 가고 낮잠 시간은 비워 줘")}/></div>
    {working?<Working what={working==='polish'?ui('글을 다듬는 중'):ui('단계를 구성하는 중')} orb={working==='polish'?'composing':'connecting'} stop={()=>{job.current?.abort();setWorking(undefined);}}/>:
      <div className="goal-actions">
        <button type="button" className="ghost" disabled={off||!text.trim()} title={ui("목표와 조건이 분명한 글로 바꾸고, 빠진 것을 물어봅니다")} onClick={()=>void ask('polish')}><Icon name="star" size={13}/>{ui("AI 다듬기")}</button>
        <button type="button" className="ghost" aria-label={ui("파일 붙이기")} disabled={off} title={ui("파일 붙이기 · 사진, 문서, 표, 코드를 보드에 놓습니다. 끌어 놓거나 붙여넣어도 됩니다")} onClick={()=>picker.current?.click()}><Icon name="clip" size={14}/></button>
        <input ref={picker} type="file" multiple hidden onChange={e=>{const files=[...e.target.files??[]];e.target.value='';bringFiles({files});}}/>
        {draft.before!==undefined&&draft.before!==text&&<button type="button" className="link-button" onClick={()=>{change({text:draft.before,before:undefined,asks:[]});keep(draft.before);}}>{ui("되돌리기")}</button>}
        <span/>
        {stop?<><button type="button" disabled={off} onClick={()=>void ask('plan')}>{ui("구성하기")}</button><button type="button" className="danger" disabled={busy||stopping} onClick={stop}>{ui(stopping?'멈추는 중':'실행 중단')}</button></>:ready&&!scope&&!plan&&!needsInput?<><button type="button" disabled={off} onClick={()=>void ask('plan')}>{ui("구성하기")}</button>
          <Metal off={off}><button type="button" className="primary" disabled={off} onClick={()=>{if(tooLong(text)){setError(new RunMessage('{0}자가 넘는 글은 먼저 ‘구조로 펼치기’로 보드에 놓은 뒤 실행해 주세요.',[20_000]));return;}const changed=text.trim()!==saved;if(keep())run(changed);}}><Icon name="play" size={13}/>{ui("실행")}</button></Metal></>:
          !plan&&!scope&&!needsInput&&doc.edges.length>0?<><button type="button" disabled={off} onClick={()=>void ask('plan')}>{ui("구성하기")}</button>
            <button type="button" className="primary" disabled={off} onClick={lead}><Icon name="play" size={13}/>{ui("실행")}</button></>:
          !plan&&<button type="button" className={unfolding&&isLong(text)?undefined:'primary'} disabled={off} onClick={()=>void ask('plan')}>{ui("구성하기")}</button>}
      </div>}
    {unfolding&&<UnfoldStart text={text} off={off} begin={detail=>unfolder!.begin(text,detail,()=>{taken.set(promptId,text);dropText(promptId);change({text:undefined,before:undefined,asks:[]});})}/>}
    {held&&heldOnlyInMemory(promptId)&&<Trouble text={ui('이 탭을 닫거나 새로고침하기 전에 원문을 복사해 주세요. 초안은 이 탭에만 남아 있습니다.')} alert/>}
    {error&&<Trouble text={runErrorText(error)} alert/>}
  </section>
  {more&&<section className="field-group goal-more">
    {asks.length>0&&<div className="goal-asks"><p>{ui("알려 주면 더 정확해집니다")}</p>{asks.map(a=><label key={a.label}><span>{a.question}</span>
      <input placeholder={a.label} onKeyDown={e=>{if(e.key==='Enter'&&!isRunComposition(e.nativeEvent)){e.preventDefault();answerAsk(a.label,e.currentTarget.value);}}} onBlur={e=>answerAsk(a.label,e.currentTarget.value)}/></label>)}</div>}
    {unsaid.some(n=>n.control)&&<div className="goal-asks"><p>{ui('실행하려면 아래 입력에서 채워 주세요: {0}',unsaid.filter(n=>n.control).map(n=>itemTitle(n.title)).join(', '))}</p></div>}
    {unsaid.some(n=>!n.control)&&<div className="goal-asks"><p>{ui("실행하려면 알려 주세요")}</p>{unsaid.filter(n=>!n.control).map(n=>linkHost(doc,n.id)?<label key={n.id} data-input={n.id}><span>{ideaText(n.body).trim()||itemTitle(n.title)}</span>
      <textarea rows={2} disabled placeholder={ui("링크한 보드의 입력입니다. 원본에서 바꿉니다.")}/></label>:<label key={n.id} data-input={n.id}><span>{ideaText(n.body).trim()||itemTitle(n.title)}</span>
      <textarea rows={2} placeholder={itemTitle(n.title)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!isRunComposition(e.nativeEvent)){e.preventDefault();e.currentTarget.blur();}}} onBlur={e=>{const answer=e.currentTarget.value.trim();if(answer)edit([{op:'node.update',id:n.id,set:{answer}}]);}}/></label>)}</div>}
    {scope&&<p className="goal-scope">{ui(scope.length===1?'고른 노드만 구성합니다':'고른 노드 {0}개만 구성합니다',runNumber(scope.length))}<button type="button" className="icon-button" aria-label={ui("보드 전체로 바꾸기")} title={ui("보드 전체로 바꾸기")} onClick={unscope}><Icon name="close" size={12}/></button></p>}
    {plan&&!working&&<div className="goal-plan" role="region" aria-label={ui("구성 제안")}>
      <header><h3>{ui("이렇게 할까요?")}</h3>{worker&&<ModelMenu api={api} label={ui("단계를 할 모델")} status={same?undefined:ui('여러 모델')} value={{agent:worker.agent!,model:worker.model??null,effort:null} as Choice}
        save={({agent,model})=>{if(agent!=='manual')change({plan:plan!.map(s=>s.agent?{...s,agent,model:model??undefined}:s)});}}/>}</header>
      <ol>{rows.map((s,i)=><PlanRow key={s.id} step={s} index={i} title={title(s)} answer={answers[s.id]??''} write={value=>change({answers:{...answers,[s.id]:value}})}/>)}</ol>
      {!!draft.limits?.length&&<ul className="goal-limits" aria-label={ui("다르게 하는 점")}>{draft.limits.map(l=><li key={l}>{l}</li>)}</ul>}
      {open.length>0&&<p className="muted" role="status">{ui(open.length===1?'질문에 답하면 바로 실행할 수 있습니다.':'질문 {0}개에 답하면 바로 실행할 수 있습니다.',runNumber(open.length))}</p>}
      <div className="goal-actions">
        <button type="button" className="link-button" onClick={()=>change({plan:undefined})}>{ui("버리기")}</button>
        <span/>
        <button type="button" disabled={off} onClick={()=>draw()}>{ui("보드에 넣기")}</button>
        {!leftOver&&!needsInput&&<Metal off={off||open.length>0}><button type="button" className="primary" disabled={off||open.length>0} onClick={()=>draw(true)}><Icon name="play" size={13}/>{ui("이대로 실행")}</button></Metal>}
      </div>
    </div>}
  </section>}
  {!plan&&<InputsPanel doc={doc} edit={edit} api={api} focus={focus}/>}</>;
}
