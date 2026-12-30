import {ALL_DAYS,WORK_DAYS,automationMessageText,legacyAutomationNote,type AutomationMessage,type AutomationPast,type AutomationSchedule,type AutomationView,type StepVisit} from '@aflow/core';
import {ui} from './i18n.ts';
import {machineError,whenOn} from './machineText.ts';

export function automationCounts(rows:AutomationView[]){
  const need=rows.filter(row=>row.state==='waiting'||row.enabled&&(row.state==='failed'||!!(row.problem||row.problemText))).length;
  return {need,live:rows.filter(row=>row.state==='running').length,on:rows.filter(row=>row.enabled).length};
}

const clocks=new Map<string,Intl.DateTimeFormat>();
function parts(at:number,zone:string){
  let clock=clocks.get(zone);
  if(!clock)clocks.set(zone,clock=new Intl.DateTimeFormat('en',{timeZone:zone,year:'numeric',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}));
  return Object.fromEntries(clock.formatToParts(at).map(({type,value})=>[type,value]));
}
export function clockText(time:string|number,zone:string,now=Date.now()){
  const at=typeof time==='number'?time:Date.parse(time);
  if(!Number.isFinite(at))return '';
  const then=parts(at,zone),today=parts(now,zone);
  const day=(d:typeof then)=>Date.UTC(+d.year,+d.month-1,+d.day);
  const distance=(day(then)-day(today))/86400000;
  const date=distance===0?ui('오늘'):distance===1?ui('내일'):distance===-1?ui('어제'):ui('{0}월 {1}일',then.month,then.day);
  return date+' '+then.hour+':'+then.minute;
}
export const duration=(s:number)=>s<60?ui('{0}초',s):s<3600?ui('{0}분 {1}초',Math.floor(s/60),s%60):ui('{0}시간 {1}분',Math.floor(s/3600),Math.floor(s%3600/60));

export function automationErrorText(error:string){
  return error.split('\n').map(line=>{
    const loop=/^보드끼리 서로를 다시 시작해 끝없이 반복됩니다\. \((.*)\)$/.exec(line);
    if(loop)return ui('보드끼리 서로를 다시 시작해 끝없이 반복됩니다. ({0})',loop[1]);
    const folder=/^이 보드에 연결한 폴더를 찾을 수 없습니다: (.*)$/.exec(line);
    if(folder)return ui('이 보드에 연결한 폴더를 찾을 수 없습니다: {0}',folder[1]);
    const command=/^(작업 실행 파일을 찾을 수 없습니다\.|일반 파일이 아닙니다\.|승인 대상 파일을 읽는 동안 변경되었습니다\.|작업 디렉터리를 사용할 수 없습니다\.) \((.*)\)$/.exec(line);
    if(command)return ui(command[1]+' ({0})',command[2]);
    const issue=/^보드를 먼저 고쳐 주세요\. (.*)$/.exec(line);
    if(issue)return ui('보드를 먼저 고쳐 주세요. {0}',ui(issue[1]));
    const response=/^요청을 처리하지 못했습니다\. \(오류 (\d+)\)$/.exec(line);
    if(response)return ui('요청을 처리하지 못했습니다. (오류 {0})',response[1]);
    const type=/^(flow_id|path|inputs|notify_done|enabled|node_id|allow|hash|id|시작 조건|알림 구독|알림 구독 키)(?:은\(는\)|는) (.*)$/.exec(line);
    if(type)return ui('{0}은(는) {1}',ui(type[1]),ui(type[2]));
    return machineError(line);
  }).join('\n');
}

export function automationDisplay(raw?:string,text?:AutomationMessage){
  if(text){
    try{
      // Translate only message sources. Names and tool output in value slots stay as received.
      const rendered=automationMessageText(text,ui);
      if(typeof rendered==='string')return rendered;
    }catch{/* If a stored template is malformed, the saved text can still be shown. */}
    return raw??'';
  }
  return raw?automationErrorText(raw):'';
}
export function stepErrorText(step?:Pick<StepVisit,'error'|'errorText'>){
  if(!step)return;
  return step.errorText?automationDisplay(step.error??undefined,step.errorText):step.error;
}

export const noteText=({note,noteText,state}:Pick<AutomationPast,'note'|'noteText'|'state'>)=>
  automationDisplay(note,noteText??(note?legacyAutomationNote(note,state):undefined));

export function historyText(row:AutomationPast,zone:string,now=Date.now()){
  return [row.due&&ui('{0} 예정 · 늦게 실행',clockText(row.due,zone,now)),row.seconds!==undefined&&duration(row.seconds),noteText(row)].filter(Boolean).join(' · ');
}
export function nextText(row:AutomationView){
  const problem=automationDisplay(row.problem,row.problemText);
  if(problem)return row.enabled?problem:ui('꺼짐 · {0}',problem);
  if(!row.enabled)return ui('꺼짐 · 시작하지 않음');
  if(row.trigger.kind==='folder')return ui('새 파일을 기다리는 중');
  if(row.trigger.kind==='board')return ui('앞 보드를 기다리는 중');
  return row.next_at?ui('다음 {0}',clockText(row.next_at,row.zone)):ui('다음 실행 없음');
}
export function notice(row:AutomationView){
  const {state,progress,last_at,zone,due,machine}=row,note=noteText(row);
  if(machine?.waits)return ui('{0} 시작합니다.',whenOn(machine.name));
  if(state==='running'&&progress)return progress.at+'/'+progress.of+' '+progress.title;
  if(state==='waiting'||state==='failed')return note;
  if(state==='new')return note||ui('첫 실행을 기다립니다');
  return [last_at&&clockText(last_at,zone),due&&ui('늦게 실행'),note].filter(Boolean).join(' · ');
}

export function repeatFor(schedule:AutomationSchedule){
  if(schedule.every!=='week')return schedule.every;
  const days=schedule.days.join();
  return days===ALL_DAYS.join()?'daily':days===WORK_DAYS.join()?'weekdays':'week';
}
