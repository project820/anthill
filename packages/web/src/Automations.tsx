/** @jsxRuntime automatic */
import { ConfirmationCancelled } from './confirmation.ts';
import {lazy,Suspense,useCallback,useEffect,useId,useRef,useState} from 'react';
import {automationWords,isAppLocale,languageNames,triggerText,workIn,type AutomationDetail,type AutomationGate,type AutomationNext,type AutomationState,type AutomationView,type CommandArgs,type Flow,type RunDetail} from '@aflow/core';
import type {Api} from './api.ts';
import {boardRun} from './RunPlayback.ts';
import {AutomationForm,starts,type FormMemory,type FormStart} from './AutomationForm.tsx';
import {automationCounts,automationDisplay,automationErrorText,clockText,duration,historyText,nextText,noteText,notice,stepErrorText} from './automationText.ts';
import {ui} from './i18n.ts';
import {Icon,type IconName} from './icons.tsx';
import {ideaText} from './ideaTools.ts';
import {agentLabels} from './labels.ts';
import {answerHeld,machineLabel,runPlaceText} from './machineText.ts';

const PushSetting=lazy(()=>import('./PushSetting.tsx').then(m=>({default:m.PushSetting})));
const ApprovalCard=lazy(()=>import('./Runs.tsx').then(m=>({default:m.ApprovalCard})));
const Left=lazy(()=>import('./Runs.tsx').then(m=>({default:m.Left})));
const CheckCard=lazy(()=>import('./Runs.tsx').then(m=>({default:m.CheckCard})));

// No timer in the background. Returning also catches a change missed while disconnected.
export function watchAutomations(refresh:()=>void,page:Pick<Document,'hidden'|'addEventListener'|'removeEventListener'>=document,
  host:Pick<Window,'addEventListener'|'removeEventListener'|'setInterval'|'clearInterval'>=window){
  let timer:number|undefined;
  const changed=()=>{if(!page.hidden)refresh();};
  const visible=()=>{
    host.clearInterval(timer);
    if(!page.hidden){refresh();timer=host.setInterval(changed,20000);}
  };
  host.addEventListener('anthill-automations',changed);
  page.addEventListener('visibilitychange',visible);
  visible();
  return ()=>{
    host.clearInterval(timer);
    host.removeEventListener('anthill-automations',changed);
    page.removeEventListener('visibilitychange',visible);
  };
}

export function useAutomations(api:Api,active:boolean){
  const [rows,setRows]=useState<AutomationView[]>(),[error,setError]=useState('');
  const request=useRef(0);
  const refresh=useCallback(()=>{
    if(!active||document.hidden)return;
    const id=++request.current;
    void api.listAutomations().then(({automations})=>{
      if(id===request.current){
        setRows(automations);setError('');
        window.dispatchEvent(new Event('anthill-server-available'));
      }
    }).catch((err:Error)=>{if(id===request.current)setError(err.message);});
  },[api,active]);
  useEffect(()=>{
    setRows(undefined);setError('');
    if(!active)return;
    const stop=watchAutomations(refresh);
    return ()=>{request.current++;stop();};
  },[active,refresh]);
  const update=(row:AutomationView)=>{
    request.current++;
    setRows(old=>old?.some(item=>item.id===row.id)?old.map(item=>item.id===row.id?row:item):[row,...(old??[])]);
    refresh();
  };
  return {rows,error,refresh,update};
}

const marks:Partial<Record<AutomationState,IconName>>={done:'check',waiting:'pause',failed:'exclamation',skipped:'minus',stopped:'stop'};
function Mark({state,small}:{state:AutomationState;small?:boolean}){
  const icon=marks[state];
  return <span className={'ah-mark'+(small?' is-small':'')} data-state={state} aria-hidden="true">
    {icon&&<Icon name={icon} fill={state==='stopped'?'currentColor':'none'}/>}</span>;
}
export function AutomationMenu({rows,active,open}:{rows?:AutomationView[];active:boolean;open:()=>void}){
  const {need,live}=automationCounts(rows??[]);
  return <button type="button" className="ah-nav" aria-current={active?'page':undefined} onClick={open}>
    <Icon name="automation"/>{ui('자동화')}<span className="ah-count" aria-live="polite">
      {live>0&&<><Mark state="running" small/><span className="ah-sr">{ui('{0}개 실행 중',live)}</span></>}
      {need>0&&<><b>{need}</b><span className="ah-sr">{ui('{0}개 확인 필요',need)}</span></>}
    </span></button>;
}

function Switch({title,checked,disabled,change,describedBy}:{title:string;checked:boolean;disabled:boolean;change:(value:boolean)=>void;describedBy?:string}){
  return <label className="ah-switch"><span className="ah-sr">{title}</span>
    <input type="checkbox" role="switch" aria-describedby={describedBy} checked={checked} disabled={disabled} onChange={e=>change(e.target.checked)}/></label>;
}

function Elapsed({since}:{since:string}){
  const [now,setNow]=useState(Date.now);
  useEffect(()=>{const timer=window.setInterval(()=>setNow(Date.now()),1000);return ()=>clearInterval(timer);},[]);
  return <>{ui('{0}째',duration(Math.max(0,Math.floor((now-Date.parse(since))/1000))))}</>;
}
function Line({row,table}:{row:AutomationView;table:boolean}){
  const {title,steps,state,progress}=row,trigger=triggerText(row,ui),note=notice(row),next=nextText(row),recent=row.recent.slice(-8);
  const running=state==='running'&&progress;
  const failed=state==='failed'?steps.filter(step=>row.note?.startsWith('‘'+step+'’')):[];
  const done=progress?.at??(failed.length===1?steps.indexOf(failed[0])+1:0);
  const machine=row.machine&&<small>{machineLabel(row.machine)}</small>;
  const result=<span className={'ah-txt'+(table?' ah-word':'')} aria-live="polite" aria-atomic="true">
    <b>{ui(row.machine?.waits?'시작 대기':automationWords[state])}</b><small title={note}>{note}</small></span>;
  if(table)return <>
    <Mark state={state}/><div className="ah-txt ah-name"><b>{title}</b><small>{trigger}</small>{machine}{running&&<small><Elapsed since={progress.started_at}/></small>}</div>
    <span className="ah-next">{next}</span>
    {!!recent.length&&<span className="ah-strip" role="img" aria-label={ui('최근 {0}회 · {1}',recent.length,recent.map(s=>ui(automationWords[s])).join(', '))}>
      {recent.map((s,i)=><i key={i} data-state={s} title={ui(automationWords[s])}/>)}</span>}{result}</>;
  return <div className="ah-flow">
    <div className="ah-node is-when"><span className="ah-disc"><Icon name={starts.find(one=>one.kind===row.trigger.kind)!.icon} size={15}/></span>
      <span className="ah-txt"><b>{trigger}</b><small>{next}</small></span></div>
    <span className="ah-wire is-in" aria-hidden="true"><i/></span>
    <div className="ah-node is-board"><span className="ah-disc"><Icon name="layout" size={15}/></span>
      <span className="ah-txt"><b>{title}</b>{machine}<small>{running?<Elapsed since={progress.started_at}/>:<>{ui('단계 {0}개',steps.length)}{progress&&' · '+progress.at+'/'+progress.of}</>}</small></span>
      <span className="ah-steps" aria-hidden="true">{steps.map((step,i)=><span key={i} title={row.unnamedSteps?.includes(i)?ui('이름 없는 단계'):step} data-past={i<done}/>)}</span></div>
    <span className="ah-wire" aria-hidden="true"/>
    <div className="ah-node is-result"><Mark state={state}/>{result}</div>
  </div>;
}

type Work=(act:()=>Promise<void|{automation:AutomationView}|{run:RunDetail}>)=>Promise<void>;
type Context={api:Api;owner:boolean;openRun:(flow:string,run:string)=>void;refresh:()=>void;update?:(row:AutomationView)=>void};
type Actions={busy:boolean;perform:Work};
function RunCards({detail,api,owner,busy,perform,openRun}:Context&Actions&{detail:RunDetail}){
  const {run,steps,snapshot,approvals}=detail,held=answerHeld(detail.place);
  const nodes=new Map(snapshot.nodes.map(node=>[node.id,node]));
  return <Suspense fallback={<p role="status">{ui('승인 내용을 불러오는 중입니다.')}</p>}>
    {!owner&&steps.some(step=>step.status==='needs_check'||step.status==='waiting_approval'&&nodes.get(step.node_id)?.kind==='task')&&<p>{ui('이 Anthill의 주인만 할 수 있습니다.')}</p>}
    {steps.map(step=>{
      const {node_id:id,visit}=step,node=nodes.get(id),title=node?.title||ui('이름 없는 단계'),key=[run.id,id,visit].join(':');
      if(step.status==='needs_check')return owner?<CheckCard key={key} step={step} title={title}
        disabled={busy} held={held} confirm={(result,note)=>void perform(()=>api.confirm(run.id,id,result,visit,note))}/>:null;
      if(step.status==='ready'&&node?.agent==='manual')return <div className="ah-ask" key={key}>
        <div>{ui('‘{0}’ 단계는 직접 해야 합니다.',title)}</div><button onClick={()=>openRun(run.flow_id,run.id)}>{ui('보드에서 보기')}</button></div>;
      if(step.status!=='waiting_approval')return null;
      const approval=approvals.find(a=>a.status==='pending'&&a.node_id===id&&a.visit===visit);
      if(!approval)return null;
      const args=approval.args as Partial<CommandArgs>|null,task=node?.kind==='task';
      if(task&&!owner)return null;
      const command=task&&Array.isArray(args?.argv)&&typeof args.cwd==='string'?{argv:args.argv,cwd:args.cwd,identity:args.identity}:undefined;
      // A join carries the work of the steps before it, just as on the run tab.
      const previous:RunDetail['steps']=[];
      const collect=(s:typeof step,depth:number)=>{
        for(const from of s.from??[]){
          const prior=steps.find(one=>one.node_id===from.node_id&&one.visit===from.visit);
          if(!prior)continue;
          if(depth<8&&nodes.get(prior.node_id)?.kind==='gate')collect(prior,depth+1);
          else previous.push(prior);
        }
      };
      collect(step,0);
      const choices=task?undefined:previous.map(s=>workIn(s?.output,run.locale)).find(work=>work?.kind==='choices');
      return <div key={key+':'+approval.args_hash}>
        {!task&&<h3>{ui('승인 대기 · {0}',title)}</h3>}
        <ApprovalCard approval={approval} title={title} command={command} canTrust={false} about={ideaText(node?.body??'').trim()||undefined} choices={choices}
          disabled={busy||task&&!command} held={held} error={approval.requires_reapproval?stepErrorText(step):undefined}
          before={previous.map((s,i)=><Left key={i} locale={run.locale} title={nodes.get(s.node_id)?.title??''} output={s.output} open={()=>openRun(run.flow_id,run.id)}/>)}
          decide={(decision,_,note)=>void perform(()=>api.decide(run.id,id,decision,approval.args_hash,visit,false,note,command))}/>
      </div>;
    })}
  </Suspense>;
}

/** Everything about a step that decides what it does, besides its words. */
function manner({kind,agent,each,all,tools_allow,tools_deny,skills,files,paths,from,unnamedFrom}:AutomationNext){
  return [
    from&&ui('‘{0}’ 다음',from.map((title,i)=>unnamedFrom?.includes(i)?ui('이름 없는 단계'):title).join('’, ‘')),
    agent&&ui(agentLabels[agent]), each&&ui('목록의 항목마다 반복'),
    all!==undefined&&ui(kind==='gate'?(all?'앞 단계가 모두 끝나면 지나감':'앞 단계가 하나라도 끝나면 지나감'):
      (all?'앞 단계가 모두 끝나면 시작':'앞 단계가 하나라도 끝나면 시작')),
    tools_allow&&ui('쓰는 도구 {0}',tools_allow.join(', ')),tools_deny&&ui('막은 도구 {0}',tools_deny.join(', ')),
    skills&&ui('스킬 {0}',skills.join(', ')),files&&ui('붙인 파일 {0}',files.join(', ')),
    ...paths?.map(path=>ui('‘{0}’이면 {1}',path.when,path.titleText?automationDisplay(undefined,path.titleText):path.title))??[],
  ].filter(Boolean).join(' · ');
}
const gateText={ask:'매번 멈추고 묻습니다',changed:'허용한 뒤 바뀌어 다시 멈추고 묻습니다',allowed:'묻지 않고 지나갑니다',always:'보드에서 항상 허용한 명령입니다',never:'사람이 직접 하는 단계입니다'};
export function Gate({gate,owner,busy,allow}:{gate:AutomationGate;owner:boolean;busy:boolean;allow:(on:boolean)=>void}){
  const [review,setReview]=useState(false);
  const scopeId=useId(),scopeLocale=isAppLocale(gate.scopeLocale)?gate.scopeLocale:undefined;
  const title=gate.unnamed?ui('이름 없는 단계'):gate.title;
  const granted=gate.state==='allowed',later=!gate.external&&gate.then?.some(step=>step.external);
  function change(value:boolean){
    if(!value)allow(false);
    else setReview(!review);
  }
  return <div className="ah-gate">
    <div className="ah-allow"><span>{title}{(gate.external||later)&&<strong>{' · '+ui(gate.external?'외부로 보내는 단계':'이어서 외부로 보냄')}</strong>}
      <small>{gate.state==='never'&&gate.problem?automationErrorText(gate.problem):(gate.state==='ask'||gate.state==='changed')&&!gate.external&&gate.varies.length?ui(gate.state==='changed'?'허용한 뒤 바뀌었습니다. 보드에서 항상 허용한 명령이 아니면 멈추고 묻습니다':'보드에서 항상 허용한 명령이 아니면 멈추고 묻습니다'):
        ui(gateText[gate.state])}{!!gate.changed?.length&&' · '+ui('바뀐 곳 {0}',gate.changed.map((label,i)=>gate.changedText?.[i]?automationDisplay(label,gate.changedText[i]):label).join(', '))}</small></span>
      {owner&&gate.hash&&gate.state!=='always'&&gate.state!=='never'&&!gate.problem&&<>
        <em aria-hidden="true">{ui('미리 허용')}</em><Switch title={ui('{0} 단계 미리 허용',title)} describedBy={scopeLocale?scopeId:undefined} checked={granted} disabled={busy} change={change}/></>}
    </div>
    {scopeLocale&&<p id={scopeId} className="warning-text">
      {ui('외부 전송에 적용되는 결과물 언어 · {0}',languageNames[scopeLocale])}<br/>
      {ui('결과물 언어에 따라 전송 내용이나 전송 여부가 달라질 수 있습니다. 허용한 언어와 다르면 다시 확인합니다.')}
    </p>}
    {gate.problem&&gate.state!=='never'&&<p>{automationErrorText(gate.problem)}</p>}
    {gate.state==='changed'&&<p>{ui('허용했던 내용으로 되돌리면 다시 묻지 않습니다.')} {owner&&<button type="button" className="link-button" disabled={busy} onClick={()=>change(false)}>{ui('지난 허용 지우기')}</button>}</p>}
    {(review||granted||gate.state==='always')&&<div className="ah-review">
      <b>{ui(gate.kind==='command'?'실행할 명령':'허용할 내용')}</b>
      <pre className={gate.kind==='command'?undefined:'is-words'}>{gate.about||title}</pre>
      {gate.kind==='command'&&<dl>
        {gate.cwd&&<><dt>{ui('작업 폴더')}</dt><dd><code>{gate.cwd}</code></dd></>}
        {!!gate.files?.length&&<><dt>{ui('확인한 파일')}</dt><dd><ul>{gate.files.map(file=><li key={file}><code>{file}</code></li>)}</ul></dd></>}
      </dl>}
      {gate.kind==='approval'&&!!gate.then?.length&&<>
        <b>{ui('허용하면 이어서 하는 일')}</b>
        <ul className="ah-then">{gate.then.map((step,i)=><li key={i}><b>{step.unnamed?ui('이름 없는 단계'):step.title}</b>{step.external&&<strong>{' · '+ui('외부로 보냄')}</strong>}
          {manner(step)&&<small>{manner(step)}</small>}
          {step.text&&(step.text.length>180||step.text.split('\n').length>4?<details><summary><span>{step.text}</span><em>{ui('전체 보기')}</em></summary><p>{step.text}</p></details>:<p>{step.text}</p>)}
        </li>)}</ul>
      </>}
      {!!gate.show?.length&&<p>{ui('승인할 때 보여 줄 값 · {0}',gate.show.join(', '))}</p>}
      {!!gate.varies.length&&<p>{ui('매번 달라지는 값 · {0}',gate.varies.join(', '))}</p>}
      {(gate.external||later)&&<p className="warning-text">{ui(gate.external?'이 단계는 외부로 정보를 보냅니다.':'이어지는 단계에서 외부로 정보를 보냅니다.')}</p>}
      {owner&&review&&!granted&&<><p>{ui('이 자동화를 실행할 때마다 묻지 않고 진행합니다.')}</p>
        <div className="ah-ends"><button disabled={busy} onClick={()=>setReview(false)}>{ui('취소')}</button>
          <button disabled={busy} className="primary" aria-describedby={scopeLocale?scopeId:undefined} onClick={()=>allow(true)}>{ui('확인하고 미리 허용')}</button></div></>}
    </div>}
  </div>;
}

type RowProps=Context&{row:AutomationView;edit:()=>void;expand:(id:string)=>void};
function Detail({row,edit,expand,busy,perform,...context}:RowProps&Actions){
  const {api,owner,openRun}=context;
  const [detail,setDetail]=useState<AutomationDetail>(),[run,setRun]=useState<RunDetail>(),[error,setError]=useState('');
  const [remove,setRemove]=useState(false),[notify,setNotify]=useState<boolean>(),[all,setAll]=useState(false);
  const runId=row.progress?.run_id;
  const here=boardRun(run,row.flow_id,runId);
  const problem=automationDisplay(row.problem,row.problemText),note=noteText(row);
  useEffect(()=>{
    let live=true;
    setError('');
    void api.getAutomation(row.id).then(data=>{if(live)setDetail(data);})
      .catch((err:Error)=>{if(live){setDetail(undefined);setError(err.message);}});
    if(runId)void api.getRun(runId).then(result=>{if(live)setRun(result.run);})
      .catch((err:Error)=>{if(live){setRun(undefined);setError(err.message);}});
    return ()=>{live=false;};
  },[api,row]);
  return <>
    {error&&<p role="alert" className="field-error">{automationErrorText(error)}</p>}
    {runPlaceText(here?.place).map(text=><p className="ah-manual" key={text} role="status">{text}</p>)}
    {here&&<RunCards detail={here} api={api} owner={owner} openRun={openRun} refresh={context.refresh} busy={busy} perform={perform}/>}
    {row.state==='waiting'&&<div className={here?'ah-ends':'ah-ask'}>
      {!here&&<div>{notice(row)}</div>}{runId&&<>
        <button onClick={()=>openRun(row.flow_id,runId)}>{ui('실행 보기')}</button>
        <button disabled={busy} onClick={()=>void perform(()=>api.stopAutomation(row.id,runId))}>{ui('멈추기')}</button></>}</div>}
    {(problem||row.state==='failed')&&<div className="ah-ask"><div><b>{problem||note||ui('실행 도중 문제가 생겼습니다.')}</b>
      {problem&&note&&<p>{note}</p>}</div></div>}
    {row.trigger.kind==='folder'&&row.state!=='running'&&row.state!=='waiting'&&(row.state!=='failed'||row.again===undefined)
      &&<p className="ah-manual">{ui('‘지금 실행’은 새 파일 없이 실행합니다.')}</p>}
    {!detail&&!error&&<p role="status">{ui('실행 기록을 불러오는 중입니다.')}</p>}
    {detail&&<div className="ah-split">
      <div><h3>{ui('최근 실행')}</h3><ul className="ah-hist">
        {detail.past.slice(0,all?undefined:3).map(one=>{
          const words=<><Mark state={one.state}/><span>{clockText(one.at,row.zone)} {ui(automationWords[one.state])}
            <small>{historyText(one,row.zone)}</small></span></>;
          return <li key={one.id}>{one.run_id?<button onClick={()=>openRun(row.flow_id,one.run_id!)}>{words}<Icon name="chevronRight" size={14}/></button>:words}</li>;
        })}
        {!detail.past.length&&<li>{ui('아직 실행한 적이 없습니다.')}</li>}
      </ul>
        {detail.past.length>3&&<button className="link-button" aria-expanded={all} onClick={()=>setAll(!all)}>{all?ui('접기'):ui('이전 기록 {0}개 더 보기',detail.past.length-3)}</button>}
      </div>
      <div><h3>{ui('승인이 필요한 단계')}</h3>
        {detail.gates_problem?<p className="ah-allow" role="status">{automationErrorText(detail.gates_problem)}</p>:!detail.gates.length&&<p className="ah-allow">{ui('없습니다')}</p>}
        {!detail.gates_problem&&detail.gates.map(gate=><Gate key={[gate.node_id,gate.hash,gate.state].join(':')} gate={gate} owner={owner} busy={busy}
          allow={on=>void perform(async()=>setDetail(await api.allowAutomation(row.id,gate.node_id,gate.hash,on,gate.hash?{hash:gate.hash,line:gate.about,folder:gate.cwd}:undefined)))}/>)}
      </div>
    </div>}
    <div className="ah-settings"><span>{ui('완료 알림')}</span>
      <Switch checked={notify??row.notify_done} title={ui('{0} 완료 알림',row.title)} disabled={busy} change={on=>{
        if(on===row.notify_done)return;
        const body={notify_done:on,previous:{notify_done:row.notify_done}};
        setNotify(on);void perform(()=>api.changeAutomation(row.id,body)).finally(()=>setNotify(undefined));
      }}/>
      <button disabled={busy} onClick={edit}>{ui('시작 조건 고치기')}</button>
      {remove?<><span>{ui('이 자동화를 지울까요?')} {runId&&ui('지금 실행은 계속됩니다.')}</span><button disabled={busy} onClick={()=>setRemove(false)}>{ui('취소')}</button>
        <button className="danger" disabled={busy} onClick={()=>void perform(async()=>{await api.deleteAutomation(row.id);expand('');})}>{ui('확인하고 지우기')}</button></>:
        <button disabled={busy} className="danger-text" onClick={()=>setRemove(true)}>{ui('지우기')}</button>}
    </div>
  </>;
}

function Row({table,open,...props}:RowProps&{table:boolean;open:boolean}){
  const {row,expand,api,refresh,update}=props;
  const {id,state,title}=row;
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[enabled,setEnabled]=useState<boolean>();
  const item=useRef<HTMLLIElement>(null);
  useEffect(()=>{if(open)item.current?.scrollIntoView({block:'nearest'});},[open]);
  const perform:Work=async act=>{
    if(busy)return;
    setBusy(true);setError('');
    try{
      const answer=await act();
      if(update&&answer&&'automation' in answer)update(answer.automation);
      else refresh();
    }catch(err){if(!(err instanceof ConfirmationCancelled)){setError((err as Error).message);refresh();}}
    finally{setBusy(false);}
  };
  const runId=row.progress?.run_id,again=state==='failed'?row.again:undefined;
  const retry=state==='failed'&&(again!==undefined||row.trigger.kind==='time');
  const act=()=>{
    if(state==='waiting')expand(id);
    else if(state==='running'){if(runId)void perform(()=>api.stopAutomation(id,runId));}
    else void perform(()=>api.runAutomation(id,again));
  };
  const on=enabled??row.enabled;
  return <li ref={item} className="ah-item" data-state={state} data-on={on}>
    <div className="ah-row">
      <Line row={enabled===undefined?row:{...row,enabled:on}} table={table}/>
      {(state!=='running'||runId)&&<button className="ah-act" disabled={busy} onClick={act}>
        {ui(state==='running'?'멈추기':state==='waiting'?'확인하기':retry?'다시 실행':'지금 실행')}</button>}
      <Switch title={ui('{0} 자동화 켜기',title)} checked={on} disabled={busy} change={value=>{
        if(value===row.enabled)return;
        const body={enabled:value,previous:{enabled:row.enabled}};
        setEnabled(value);void perform(()=>api.changeAutomation(id,body)).finally(()=>setEnabled(undefined));
      }}/>
      <button className="ah-more" aria-expanded={open} aria-controls={'ah-detail-'+id} aria-label={ui('{0} 기록과 승인 설정',title)} onClick={()=>expand(open?'':id)}>
        <Icon name="chevronDown" size={18}/></button>
    </div>
    {error&&<p className="field-error" role="alert">{automationErrorText(error)}</p>}
    <div className="ah-detail" id={'ah-detail-'+id} hidden={!open}>{open&&<Detail {...props} busy={busy} perform={perform}/>}</div>
  </li>;
}

const viewKey='anthill.automations.view';
/** What was being written goes on, unless a board was opened here to be automated itself. */
export const pickedUp=(kept:FormMemory['current'],start?:FormStart)=>kept&&(!start?.board||!kept.edit&&kept.draft?.flow===start.board)?kept:start;
type Props=Context&{flows:Flow[];rows?:AutomationView[];error:string;back:()=>void;expanded:string;expand:(id:string)=>void;start?:FormStart;memory?:FormMemory};
export function Automations({flows,rows,error,back,expanded,expand,start,memory,...context}:Props){
  const [table,setTable]=useState(()=>{try{return localStorage.getItem(viewKey)==='table';}catch{return false;}});
  const [form,setForm]=useState<FormStart|undefined>(()=>pickedUp(memory?.current,start)),[alerts,setAlerts]=useState(false);
  const [saving,setSaving]=useState(false);
  const heading=useRef<HTMLElement>(null),create=useRef<HTMLButtonElement>(null);
  const {need,live,on}=automationCounts(rows??[]);
  const summary=[need&&ui('{0}개는 확인이 필요합니다',need),live&&ui('{0}개 실행 중',live),ui('{0}개 켜짐',on)].filter(Boolean).join(' · ');
  const leave=()=>{setForm(undefined);create.current?.focus();};
  const close=()=>{if(memory)memory.current=undefined;leave();};
  function swap(){
    setTable(!table);
    try{localStorage.setItem(viewKey,table?'flow':'table');}catch{/* A private window can still switch views. */}
  }
  useEffect(()=>{if(!expanded&&!form)heading.current?.focus({preventScroll:true});},[]);
  return <main ref={heading} className="ah-main" tabIndex={-1} aria-label={ui('자동화')}>
    <header className="ah-head">
      <button className="ah-back" onClick={back} title={ui('보드로 돌아가기')}><Icon name="arrowRight"/>{ui('보드')}</button>
      <div className="ah-title"><h2>{ui('자동화')}</h2><p aria-live="polite">{rows?rows.length?summary:ui('아직 만든 자동화가 없습니다'):error?ui('목록을 불러오지 못했습니다.'):ui('목록을 불러오는 중입니다.')}</p></div>
      <div className="ah-tools">
        <button onClick={swap} aria-label={ui(table?'흐름형':'목록형')} title={ui(table?'흐름형으로 보기':'목록형으로 보기')}>
          <Icon name={table?'layout':'list'}/><span>{ui(table?'흐름형':'목록형')}</span></button>
        <button onClick={()=>setAlerts(!alerts)} aria-expanded={alerts} aria-label={ui('알림')}><Icon name="bell"/><span>{ui('알림')}</span></button>
        <button className="primary" ref={create} disabled={saving} aria-expanded={!!form} aria-controls="ah-form" onClick={()=>form?close():setForm({})}><Icon name="plus" size={14}/>{ui('새 자동화')}</button>
      </div>
    </header>
    {alerts&&<div className="ah-push"><Suspense fallback={ui('알림 설정을 여는 중입니다.')}><PushSetting api={context.api}/></Suspense></div>}
    {error&&<div className="ah-message" role="alert">{automationErrorText(error)} <button onClick={context.refresh}>{ui('다시 불러오기')}</button></div>}
    {form&&<AutomationForm key={(form.edit?.id??'new')+':'+(form.kind??'')} start={form} api={context.api} owner={context.owner} flows={flows}
      memory={memory} setSaving={setSaving} close={close} saved={row=>{/* What is kept by now belongs to another form. */leave();context.update?.(row);expand(row.id);}}/>}
    {rows&&expanded&&!rows.some(row=>row.id===expanded)&&<p className="ah-message" role="status">{ui('이 자동화를 찾을 수 없습니다.')}</p>}
    {rows&&!rows.length&&!form&&<section className="ah-empty">
      <span className="ah-disc"><Icon name="automation" size={22}/></span>
      <h2>{ui('언제 보드를 자동으로 실행할까요?')}</h2>
      <p>{ui('시작 조건을 고르면 보드가 알아서 실행됩니다. 승인이 필요하거나 문제가 생기면 알려 드립니다.')}</p>
      <div className="ah-kinds">{starts.map(({kind,icon,title})=><button key={kind} onClick={()=>setForm({kind})}>
        <Icon name={icon} size={18}/>{ui(title)}<Icon name="chevronRight" size={14}/></button>)}</div>
    </section>}
    {!!rows?.length&&<div className={table?'ah-table':'ah-flowlist'}>
      {table&&<div className="ah-cols" aria-hidden="true"><span hidden/><span>{ui('보드와 시작 조건')}</span><span>{ui('다음 실행')}</span><span>{ui('최근 8회')}</span><span>{ui('최근 결과')}</span><span/><span>{ui('켜기')}</span><span/></div>}
      <ul className="ah-list">{rows.map(row=><Row key={row.id} row={row} {...context} table={table} open={expanded===row.id} expand={expand} edit={()=>{if(!saving)setForm({edit:row});}}/>)}</ul>
    </div>}
  </main>;
}
