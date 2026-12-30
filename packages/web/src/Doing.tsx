/** @jsxRuntime automatic */
import { ui } from './i18n.ts';
import {useSyncExternalStore} from 'react';
import {ThinkingOrb,type OrbState} from 'thinking-orbs';
import {runNumber} from './RunInputValues.ts';
import type {FlowNode,StepVisit} from '@aflow/core';

/** What is going on in a step, as a movement and in words. The same on the board and in the list. */
export type Doing={orb:OrbState;label:string;about:string[]};
const phases={thinking:['solving','생각하는 중'],searching:['searching','웹에서 찾는 중'],reading:['connecting','자료를 읽는 중'],writing:['composing','답을 쓰는 중'],drawing:['shaping','그림을 그리는 중'],each:['shaping','항목마다 나눠 하는 중']} as const;

export function doingOf(step:StepVisit|undefined,node:Pick<FlowNode,'kind'|'agent'>|undefined):Doing|undefined{
  const say=(orb:OrbState,label:string,about:string[]=[]):Doing=>({orb,label,about});
  switch(step?.status){
    case 'claimed':{
      if(step.doing){
        const {phase,about}=step.doing,[orb,source]=phases[phase];
        if(phase!=='each'&&phase!=='drawing')return say(orb,ui(source),about);
        // Adapt the runner’s legacy counters for display. Everything after the delimiter is author text.
        const read=(line:string)=>/^(\d+) \/ (\d+)(개|장)(?: · ([\s\S]*))?$/.exec(line);
        const latest=read(about.at(-1)??'');
        const shown=about.flatMap(line=>{
          const count=read(line);
          return !count?[line]:count[4]===undefined?[]:[runNumber(Number(count[1]))+' / '+runNumber(Number(count[2]))+' · '+count[4]];
        });
        if(!latest)return say(orb,ui(source),shown);
        const [,done,total,unit]=latest;
        const format=phase==='each'?'항목 {0} / {1}개':unit==='개'?'영상 {0} / {1}개':'그림 {0} / {1}장';
        return say(orb,ui(format,runNumber(Number(done)),runNumber(Number(total))),shown);
      }
      return say('working',node?.agent==='manual'?ui('열어 둔 대화에서 하는 중'):ui('시작하는 중'));
    }
    case 'running':return say('working',ui('명령을 실행하는 중'));
    case 'ready':case 'approved':return say('breathing',node?.agent==='manual'?ui('열어 둔 대화를 기다리는 중'):ui('차례를 기다리는 중'));
    case 'waiting_approval':return say('listening',ui('내 답을 기다리는 중'));
    case 'needs_check':return say('listening',ui('확인을 기다리는 중'));
  }
}

// The surfaces an orb sits on follow the system, also on a canvas painted in another color.
const night=()=>typeof window==='undefined'?undefined:window.matchMedia?.('(prefers-color-scheme: dark)');
const watch=(tell:()=>void)=>{const query=night();query?.addEventListener('change',tell);return ()=>query?.removeEventListener('change',tell);};

/** Decoration beside words that say the same, so a reader hears it once. */
export function Orb({state,size=20,on}:{state:OrbState;size?:20|32|64;/** The color it lies on, when that is not the panel's own. */on?:'dark'|'light'}){
  const system=useSyncExternalStore(watch,()=>!!night()?.matches,()=>false),dark=on?on==='dark':system;
  return <ThinkingOrb state={state} size={size} theme={dark?'dark':'light'} className="orb" role="presentation" aria-label="" aria-hidden="true"/>;
}
