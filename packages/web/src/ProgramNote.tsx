/** @jsxRuntime automatic */
import { ui } from './i18n.ts';
import type {AgentName} from '@aflow/core';
import {isHarness,useCatalog,type ModelCatalog} from './harness.tsx';
import {openHelp} from './Help.tsx';
import {agentNames} from './modelChoice.ts';

export const LinksButton=()=><button type="button" className="link-button" onClick={()=>openHelp('links')}>{ui("연결 점검")}</button>;
/** Whether this program is known not to be on this Mac. */
export const absent=(catalog:ModelCatalog,agent?:AgentName|null)=>isHarness(agent)&&catalog.harnesses[agent]?.installed===false;

/** Said before anything is sent to a program that is not here. */
export function ProgramNote({agent}:{agent?:AgentName|null}){
  const catalog=useCatalog();
  return absent(catalog,agent)?<p className="warning-text program-note" role="status">{ui('답을 받으려면 이 Mac에 {0} 설치가 필요합니다. 다른 모델을 골라도 됩니다.', agentNames[agent!])} <LinksButton/></p>:null;
}
/** What went wrong. Where a program is named, the way to look at it stands next to it. */
export const Trouble=({text,className='field-error',alert}:{text:string;className?:string;alert?:boolean})=>
  <p className={className} role={alert?'alert':undefined}>{ui(text)}{/Codex|Claude|Grok|grok/.test(text)&&<> <LinksButton/></>}</p>;
