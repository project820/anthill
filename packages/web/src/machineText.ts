import {SERVER,type MachineView,type MachinesReply,type RunPlace,type RunStatus} from '@aflow/core';
import {getAppLocale,ui} from './i18n.ts';
import {josa,runLabels} from './labels.ts';

type NamedMachine=Pick<MachineView,'name'|'server'> & Partial<Pick<MachineView,'id'>>;
// The settings instructions and the board picker have to appear under the same conditions.
export const canChooseMachine=(owner:boolean|undefined,reply?:MachinesReply)=>
  !!owner&&!!reply?.machines.some(machine=>machine.id!==SERVER);
export const boardMachine=(reply:MachinesReply|undefined,flow:string)=>reply?.boards[flow]??SERVER;
export function machineName({id,name,server}:NamedMachine){
  if(name==='서버'||!server&&id!==SERVER)return name;
  return ui('{0} (서버)',name);
}
export const machineState=({online}:Pick<MachineView,'online'>)=>ui(online?'켜짐':'꺼짐');
export function machineLabel(machine:NamedMachine & Pick<MachineView,'online'|'problem'>){
  return [machineName(machine),machineState(machine),machine.problem&&ui('문제')].filter(Boolean).join(' · ');
}

const afterName=(name:string,closed:string,open:string)=>{
  const last=name.trim().normalize('NFC');
  if(/(?:mac|[036178])$/i.test(last))return name+closed;
  return name+josa(last,closed,open).slice(last.length);
};
const withParticle=(name:string,closed:string,open:string)=>getAppLocale()==='ko'?afterName(name,closed,open):name;
export const whenOn=(name:string)=>ui('{0} 켜지면',withParticle(name,'이','가'));

export function runPlaceText(place?:RunPlace){
  if(!place)return [];
  const name=machineName({id:place.machine,name:place.name});
  return [
    place.stopping?ui('{0} 켜지면 멈춥니다.',withParticle(name,'이','가')):place.waiting?ui('{0}에서 시작하기를 기다립니다.',name):'',
    !place.online?ui('{0} 연결이 끊겼습니다. 마지막으로 받은 상태입니다.',withParticle(name,'과','와')):'',
  ].filter(Boolean);
}

const going=(status:RunStatus)=>status==='running'||status==='waiting';
/** How a run stands, in a word. One that is held up by its Mac says so. */
export const runState=(status:RunStatus,place?:RunPlace)=>going(status)&&place?.stopping?ui('멈추는 중'):going(status)&&place?.waiting?ui('시작 대기'):runLabels[status];
/** Why an answer cannot be given now. The Mac that runs the board is the one to hear it. */
export function answerHeld(place?:RunPlace){
  if(!place||place.online&&!place.stopping)return;
  if(place.stopping)return ui('멈추는 중에는 답할 수 없습니다.');
  return ui('{0} 켜지면 답할 수 있습니다.',withParticle(machineName({id:place.machine,name:place.name}),'이','가'));
}

const namedErrors=[
  '‘{0}’의 폴더에 연결된 보드라 그 Mac에서 실행합니다. 옮기려면 폴더 연결을 먼저 풀어 주세요.',
  '‘{0}’에서 답이 오지 않습니다. 잠시 뒤에 지금 상태를 확인해 주세요.',
  '‘{0}’에 이어진 연결이 끊겼습니다. 다시 연결된 뒤에 지금 상태를 확인해 주세요.',
] as const;
/** Older Macs can send these diagnostics as plain strings. Only known wrappers are localized. */
export function machineError(message:string){
  if(!message.startsWith('‘'))return ui(message);
  for(const key of namedErrors){
    const suffix=key.slice(4);
    if(message.endsWith(suffix))return ui(key,message.slice(1,-suffix.length));
  }
  const offline=/^‘(.+)’에 연결되어 있지 않습니다\. ([\s\S]*)$/.exec(message);
  return offline?ui('‘{0}’에 연결되어 있지 않습니다. {1}',offline[1],ui(offline[2])):ui(message);
}
