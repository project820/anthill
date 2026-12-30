/** @jsxRuntime automatic */
import {useEffect,useId,useLayoutEffect,useRef,useState,type FormEvent,type RefObject} from 'react';
import {appLocales,lintMessage,automationDays,languageNames,type AppLocale,ALL_DAYS,WORK_DAYS,LAST_DAY,LEAST_MINUTES,SERVER,checkedSchedule,isWork,nextAt,quotedBoards,type AutomationSchedule,type AutomationTrigger,type AutomationView,type Flow,type FlowDoc} from '@aflow/core';
import {ApiError,type Api} from './api.ts';
import {automationErrorText,clockText,repeatFor} from './automationText.ts';
import {getAppLocale,ui} from './i18n.ts';
import {linkedRun} from './boardLinks.ts';
import {parseObject} from './field-values.ts';
import {Icon} from './icons.tsx';
import {blockedInput,inferRunInputs,readRunInput,setRunInput,type RunInputs} from './RunInputValues.ts';
import {useMachines} from './machines.tsx';
import {boardMachine,machineLabel} from './machineText.ts';

export const starts=[
  {kind:'time',icon:'clock',title:'정한 시각이 되면'},
  {kind:'folder',icon:'folder',title:'폴더에 새 파일이 오면'},
  {kind:'board',icon:'after',title:'다른 보드가 끝나면'},
] as const;
const repeats={daily:'매일',weekdays:'평일',week:'요일 고르기',month:'매달',hour:'매시간',minutes:'몇 분마다',once:'한 번'};
type Draft={locale:AppLocale;flow:string;kind:AutomationTrigger['kind'];path:string;pathMachine?:string;source:string;repeat:keyof typeof repeats;days:number[];at:string;on:string;day:number;minute:string;minutes:string;inputs:RunInputs;raw?:string};
export type FormStart={edit?:AutomationView;board?:string;kind?:Draft['kind'];draft?:Draft};
export type FormMemory=RefObject<Pick<FormStart,'draft'|'edit'>|undefined>;

function initial(start:FormStart,flows:Flow[]):Draft{
  const locale=start.edit?(start.edit.locale??'ko'):getAppLocale();
  if(start.draft)return {...start.draft,locale:start.draft.locale??locale};
  const trigger=start.edit?.trigger,s=trigger?.kind==='time'?trigger.schedule:undefined;
  return {locale,flow:start.edit?.flow_id??start.board??flows[0]?.id??'',kind:trigger?.kind??start.kind??'time',
    path:trigger?.kind==='folder'?trigger.path:'',pathMachine:start.edit?.machine?.id,source:trigger?.kind==='board'?trigger.flow_id:'',
    repeat:s?repeatFor(s):'daily',days:s?.every==='week'?s.days:[1],at:s&&'at'in s?s.at:'09:00',on:s?.every==='once'?s.on:'',
    day:s?.every==='month'?s.day:1,minute:String(s?.every==='hour'?s.minute:0),minutes:String(s?.every==='minutes'?s.minutes:15),
    inputs:start.edit?.inputs??{}};
}
function scheduleOf({repeat,at,days,day,minute,minutes,on}:Draft):AutomationSchedule|undefined{
  switch(repeat){
    case 'minutes':return checkedSchedule({every:repeat,minutes:Number(minutes)});
    case 'hour':return checkedSchedule({every:repeat,minute:minute===''?undefined:Number(minute)});
    case 'month':return checkedSchedule({every:repeat,day,at});
    case 'once':return checkedSchedule({every:repeat,on,at});
    default:return checkedSchedule({every:'week',days:repeat==='daily'?ALL_DAYS:repeat==='weekdays'?WORK_DAYS:days,at});
  }
}

type EditFields={trigger:AutomationTrigger;inputs:RunInputs;locale:AppLocale};

function sameJson(a:unknown,b:unknown){
  const sortKeys=(_:string,value:unknown)=>value&&typeof value==='object'&&!Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a],[b])=>a<b?-1:a>b?1:0))
    : value;
  return a===b||JSON.stringify(a,sortKeys)===JSON.stringify(b,sortKeys);
}

export function saveAutomationEdit(
  api:Pick<Api,'changeAutomation'|'getAutomation'>, edit:AutomationView, {trigger,inputs,locale}:EditFields,
){
  const previous:Partial<EditFields>={},changes:Partial<EditFields>={};
  if(!sameJson(trigger,edit.trigger)){previous.trigger=edit.trigger;changes.trigger=trigger;}
  if(!sameJson(inputs,edit.inputs)){previous.inputs=edit.inputs;changes.inputs=inputs;}
  const beforeLocale=edit.locale??'ko';
  if(locale!==beforeLocale){previous.locale=beforeLocale;changes.locale=locale;}
  if(!Object.keys(changes).length)return api.getAutomation(edit.id);
  const body={...changes,previous};
  return api.changeAutomation(edit.id,body);
}

export function AutomationForm({start,flows,api,owner,close,saved,setSaving,memory}:{memory?:FormMemory;setSaving:(busy:boolean)=>void;start:FormStart;flows:Flow[];api:Api;owner:boolean;close:()=>void;saved:(row:AutomationView)=>void}){
  const {edit}=start,[first]=useState(()=>initial(start,flows)),[draft,setDraft]=useState(first);
  const [doc,setDoc]=useState<FlowDoc>(),[error,setError]=useState(''),[busy,setBusy]=useState(false),[sending,setSending]=useState(false);
  const {locale,kind,flow,source,path,repeat,days,at,inputs,raw}=draft;
  const {reply}=useMachines(),machine=reply?.machines.find(item=>item.id!==SERVER&&item.id===boardMachine(reply,flow))??(!reply?edit?.machine:undefined);
  const pathMachine=draft.pathMachine??edit?.machine?.id??SERVER;
  const [loadError,setLoadError]=useState(''),[retry,setRetry]=useState(0);
  const name=useId(),form=useRef<HTMLFormElement>(null);
  const zone=edit?.zone??Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [now,setNow]=useState(Date.now);
  const schedule=scheduleOf(draft),next=schedule&&nextAt(schedule,now,zone);
  const change=(patch:Partial<Draft>)=>{setError('');setDraft(old=>({...old,...patch}));};
  useEffect(()=>{
    form.current?.querySelector<HTMLInputElement>('input:checked')?.focus({preventScroll:true});
    form.current?.scrollIntoView({block:'nearest'});
    const timer=window.setInterval(()=>setNow(Date.now()),15000);
    return ()=>clearInterval(timer);
  },[]);
  useEffect(()=>{
    setLoadError('');
    if(!flow)return;
    let live=true;
    void (async()=>{
      const {doc}=await api.getFlow(flow);
      const links=quotedBoards(doc).length?await api.boardLinks(flow):undefined;
      const board=links?linkedRun(doc,id=>links.boards[id]).doc:doc;
      if(live)setDoc(board);
    })().catch((err:Error)=>{if(live)setLoadError(err.message);});
    return ()=>{live=false;};
  },[api,flow,retry]);
  const ready=doc&&doc.flow.id===flow?doc:undefined;
  const fields=ready?inferRunInputs(ready).filter(({path})=>kind!=='folder'||!['file','files','original','originals'].includes(path[0])):[];
  const manual=ready?.nodes.filter(node=>isWork(node)&&node.agent==='manual')??[];
  async function choose(){
    setBusy(true);setError('');
    try{
      const pathMachine=boardMachine(await api.machines(),flow);
      const {path}=await api.chooseFolder(pathMachine);
      if(path)change({path,pathMachine});
    }
    catch(err){setError((err as Error).message);}
    finally{setBusy(false);}
  }
  async function submit(event:FormEvent){
    event.preventDefault();
    if(!ready||busy)return;
    if(kind==='folder'&&!owner)return;
    setBusy(true);setSending(true);setSaving(true);setError('');
    try{
      let trigger:AutomationTrigger;
      if(kind==='time'){
        if(!schedule)throw new Error(repeat==='week'?'요일을 하나 이상 고르세요.':'날짜와 시각을 확인해 주세요.');
        if(!nextAt(schedule,Date.now(),zone))throw new Error('앞으로 올 시각을 골라 주세요.');
        trigger={kind,schedule};
      }else if(kind==='folder'){
        if(!path)throw new Error('새 파일을 기다릴 폴더를 고르세요.');
        if(pathMachine!==boardMachine(await api.machines(),flow))throw new Error('실행할 Mac이 바뀌었습니다. 폴더를 다시 고르세요.');
        trigger={kind,path};
      }else{
        if(!source||source===flow)throw new Error('먼저 끝날 다른 보드를 고르세요.');
        trigger={kind,flow_id:source};
      }
      const body={trigger,inputs:raw===undefined?inputs:parseObject(raw),locale};
      const result=edit?await saveAutomationEdit(api,edit,body):await api.createAutomation({...body,flow_id:flow,zone,enabled:true});
      saved(result.automation);
    }catch(err){
      const details=err instanceof ApiError?err.issues?.filter(issue=>issue.level==='error'&&!err.message.includes(issue.message)).map(issue=>lintMessage(issue,getAppLocale())):[];
      setError([(err as Error).message,...(details??[])].join('\n'));
      // This page may be closed by now. It is there again when it is opened.
      if(memory)memory.current??={edit,draft};
    }finally{setBusy(false);setSending(false);setSaving(false);}
  }
  const showInputs=fields.length>0||Object.keys(inputs).length>0;
  const buttons=<div className="ah-ends"><button type="button" onClick={close}>{ui('취소')}</button>
    <button type="submit" className="primary" disabled={!ready||kind==='folder'&&!owner}>{edit?ui('저장'):ui('만들고 켜기')}</button></div>;
  const changed=!!start.draft||JSON.stringify(draft)!==JSON.stringify(first);
  // What is on its way is not kept: opened once more meanwhile, it would be sent twice.
  useLayoutEffect(()=>{if(memory)memory.current=changed&&!sending?{edit,draft}:undefined;},[memory,changed,sending,edit,draft]);
  const unsaved=busy||changed;
  return <form id="ah-form" ref={form} className="ah-form" data-unsaved={unsaved||undefined} onSubmit={submit}>
    <fieldset disabled={busy}><legend>{edit?ui('시작 조건 고치기'):ui('언제 시작할까요?')}</legend>
      <div className="ah-kinds">{starts.map(item=><label key={item.kind}>
        <input type="radio" name={name} checked={kind===item.kind} onChange={()=>change({kind:item.kind})}/>
        <Icon name={item.icon} size={17}/>{ui(item.title)}</label>)}</div>
      <div className="ah-fields">
        {kind==='time'&&<>
          <label>{ui('반복')}<select value={repeat} onChange={e=>change({repeat:e.target.value as Draft['repeat']})}>
            {Object.entries(repeats).map(([key,label])=><option key={key} value={key}>{ui(label)}</option>)}</select></label>
          {repeat==='week'&&<div className="ah-days" role="group" aria-label={ui('요일 고르기')}>{[1,2,3,4,5,6,0].map(day=>
            <button type="button" key={day} aria-pressed={days.includes(day)} onClick={()=>change({days:days.includes(day)?days.filter(d=>d!==day):[...days,day]})}>{ui(automationDays[day])}</button>)}</div>}
          {repeat==='month'&&<label>{ui('날짜')}<select value={draft.day} onChange={e=>change({day:+e.target.value})}>
            {Array.from({length:LAST_DAY},(_,i)=><option key={i} value={i+1}>{i+1===LAST_DAY?ui('말일'):ui('{0}일',i+1)}</option>)}</select></label>}
          {repeat==='once'&&<label>{ui('날짜')}<input type="date" required value={draft.on} onChange={e=>change({on:e.target.value})}/></label>}
          {repeat==='hour'?<label>{ui('매시간 몇 분')}<input type="number" required min={0} max={59} value={draft.minute} onChange={e=>change({minute:e.target.value})}/></label>:
            repeat==='minutes'?<label>{ui('간격 (5~720분)')}<input type="number" required min={LEAST_MINUTES} max={720} value={draft.minutes} onChange={e=>change({minutes:e.target.value})}/></label>:
            <label>{ui('시각')}<input type="time" required value={at} onChange={e=>change({at:e.target.value})}/></label>}
        </>}
        {kind==='folder'&&(owner?<><button type="button" disabled={!flow} onClick={choose}><Icon name="folder"/>{path?ui('폴더 바꾸기'):ui('폴더 고르기')}</button>{path&&<span className="ah-folder-path">{path}</span>}</>:<p>{ui('이 Anthill의 주인만 할 수 있습니다.')}</p>)}
        {kind==='board'&&<label>{ui('먼저 끝날 보드')}<select required value={source} onChange={e=>change({source:e.target.value})}>
          <option value="">{ui('보드 선택')}</option>{flows.filter(f=>f.id!==flow).map(f=><option key={f.id} value={f.id}>{f.title}</option>)}</select></label>}
        <label>{ui('실행할 보드')}<select disabled={!!edit} required value={flow} onChange={e=>{
          const id=e.target.value;setDoc(undefined);change({flow:id,source:id===source?'':source,inputs:{},raw:undefined,
            ...(pathMachine!==boardMachine(reply,id)&&{path:'',pathMachine:undefined})});
        }}><option value="">{ui('보드 선택')}</option>{flows.map(f=><option key={f.id} value={f.id}>{f.title}</option>)}</select></label>
        <label>{ui('결과물 언어')}<select value={locale} onChange={e=>change({locale:e.target.value as AppLocale})}>
          {appLocales.map(value=><option key={value} value={value}>{languageNames[value]}</option>)}
        </select></label>
        {!showInputs&&buttons}
      </div>
      {machine&&<p className="ah-tip">{machineLabel(machine)}</p>}
      {kind==='time'&&<p className="ah-tip" role="status">{next?ui('다음 실행 · {0} ({1})',clockText(next,zone,now),zone):schedule?ui('앞으로 올 시각을 골라 주세요.'):repeat==='week'&&!days.length?ui('요일을 하나 이상 고르세요.'):ui('날짜와 시각을 확인해 주세요.')}
        {repeat==='month'&&draft.day>=29&&draft.day<LAST_DAY&&' '+ui('해당 날짜가 없는 달은 말일에 실행합니다.')}</p>}
      {kind==='folder'&&<p className="ah-tip">{ui('폴더에 새로 들어오는 파일을 보드의 첫 단계에 전달합니다. 지금 있는 파일은 처리하지 않습니다.')}</p>}
      {kind==='board'&&flows.length>=2&&<p className="ah-tip">{ui('먼저 끝난 보드의 마지막 결과를 받아 실행합니다.')}</p>}
      {kind==='board'&&flows.length<2&&<p className="ah-tip">{ui('먼저 끝날 보드와 실행할 보드가 각각 필요합니다.')}</p>}
      {!flows.length&&<p className="ah-tip">{ui('‘새 보드’에서 먼저 실행할 보드를 만드세요.')}</p>}
      {manual.length>0&&<p className="ah-tip">{ui('사람이 직접 하는 단계에서 멈춥니다. {0}',manual.map(n=>n.title||ui('이름 없는 단계')).join(', '))}</p>}
      {ready?.nodes.some(node=>node.kind==='decision')&&<p className="ah-tip">{ui('분기 조건에 맞을 때만 다음 단계로 갑니다.')}</p>}
      {showInputs&&<div className="ah-inputs">
        <h3>{ui('보드가 받을 값')}</h3>
        {raw!==undefined?<label>{ui('실행 입력값 (JSON 객체)')}<textarea className="mono" rows={5} value={raw} onChange={e=>change({raw:e.target.value})}/></label>:
          <div className="ah-fields">{fields.map(({path,type})=>{
            const key=path.join('.'),value=readRunInput(inputs,path);
            const set=(value?:string|boolean)=>change({inputs:setRunInput(inputs,path,value)});
            return <label key={key}>{key==='person'?ui('대상 인물'):key}
              {value===blockedInput||type==='advanced'||value!==undefined&&!['string','boolean'].includes(typeof value)?<small>{ui('고급 설정에서 값을 적으세요.')}</small>:
                type==='boolean'||typeof value==='boolean'?<select value={value===undefined?'':String(value)} onChange={e=>set(e.target.value===''?undefined:e.target.value==='true')}>
                  <option value="">{ui('미입력')}</option><option value="true">{ui('참')}</option><option value="false">{ui('거짓')}</option></select>:
                <textarea rows={1} value={String(value??'')} onChange={e=>set(e.target.value||undefined)}/>}
            </label>;
          })}</div>}
        <button type="button" className="link-button" onClick={()=>{
          try{change(raw===undefined?{raw:JSON.stringify(inputs,null,2)}:{inputs:parseObject(raw),raw:undefined});}
          catch(err){setError((err as Error).message);}
        }}>{raw===undefined?ui('고급 설정'):ui('일반 입력으로 돌아가기')}</button>
      </div>}
      {loadError&&<p role="alert" className="field-error">{automationErrorText(loadError)} <button type="button" onClick={()=>setRetry(n=>n+1)}>{ui('다시 불러오기')}</button></p>}
      {error&&<p role="alert" className="field-error">{automationErrorText(error)}</p>}
      {showInputs&&buttons}
    </fieldset>
  </form>;
}
