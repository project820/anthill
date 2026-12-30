/** @jsxRuntime automatic */
/// <reference types="vite/client" />
import { ui, useLanguage } from './i18n.ts';
import {useEffect,useRef,useState,useSyncExternalStore} from 'react';
import {Orb,type OrbLook} from './thinkingOrbs.tsx';
import {useMachines} from './machines.tsx';
import {keeperOf} from './places.ts';
import {PlaceIcon} from './BoardPlace.tsx';
import {projectNumber} from './sessions.ts';

/** How the open board stands with the server. The board tells, the foot of the sidebar shows. */
export type Sync={connection:'connecting'|'online'|'offline';pending:number};
let now:Sync|undefined;
const listeners=new Set<()=>void>();
export function tellSync(next?:Sync){
  if(now===next||now&&next&&now.connection===next.connection&&now.pending===next.pending)return;
  now=next;for(const tell of listeners)tell();
}
const subscribe=(tell:()=>void)=>{listeners.add(tell);return ()=>{listeners.delete(tell);};};

export type Status={id:'online'|'syncing'|'connecting'|'offline';label:string;about:string};
/** list: how reading the boards went, for as long as none is open. */
export function statusOf(sync:Sync|undefined,list:{loading?:boolean;error?:boolean}={}):Status{
  const connection=sync?.connection??(list.loading?'connecting':list.error?'offline':'online'),pending=sync?.pending??0;
  if(connection==='offline')return {id:'offline',label:ui('오프라인'),about:pending?ui('변경 {0}개 저장 대기',projectNumber(pending)):ui('다시 연결하는 중')};
  if(connection==='connecting')return {id:'connecting',label:ui('연결 중'),about:pending?ui('변경 {0}개 저장 대기',projectNumber(pending)):''};
  if(pending)return {id:'syncing',label:ui('동기화 중'),about:ui('변경 {0}개',projectNumber(pending))};
  return {id:'online',label:ui('온라인'),about:sync?ui('모두 저장됨'):''};
}
/** A board that is just being opened, or saved in a blink, would only make this flicker. */
const after={online:0,syncing:0,connecting:500,offline:900},atLeast={online:0,syncing:900,connecting:0,offline:0};
export const calmDelay=(shown:Status['id'],since:number,next:Status['id'])=>shown===next?0:Math.max(after[next],atLeast[shown]-since,0);

function useCalm(next:Status){
  const [shown,show]=useState(next),since=useRef(0),latest=useRef(next);
  latest.current=next;
  useEffect(()=>{
    const put=()=>{if(latest.current.id!==shown.id)since.current=performance.now();show(latest.current);};
    const wait=calmDelay(shown.id,performance.now()-since.current,next.id);
    if(!wait){put();return;}
    const timer=window.setTimeout(put,wait);return ()=>clearTimeout(timer);
  },[next.id,next.about,next.label,shown.id]);
  return shown;
}

const orbs:Record<Status['id'],OrbLook>={online:{state:'searching',variant:'lighthouse'},syncing:{state:'working'},connecting:{state:'working'},offline:{state:'searching'}};
/** The number of the version this page was built from. */
export const version:string=import.meta.env?.VITE_ANTHILL_VERSION??'';

export function SidebarStatus({loading,error}:{loading?:boolean;error?:boolean}){
  useLanguage();
  const sync=useSyncExternalStore(subscribe,()=>now,()=>undefined),status=useCalm(statusOf(sync,{loading,error}));
  const keeper=keeperOf(useMachines().reply);
  return <footer className="sidebar-status" data-status={status.id}>
    <span className="status-orb" key={status.id}><Orb {...orbs[status.id]} size={28}/></span>
    <p><span role="status"><b>{status.label}</b>{status.about&&<small>{status.about}</small>}</span>
      {keeper&&<small className="kept-at" title={ui('모든 보드를 {0}에 보관합니다',keeper.machine.name)}><PlaceIcon place={keeper} size={13}/>{keeper.here?ui('이 Mac에 보관'):ui('{0}에 보관',keeper.name)}</small>}
      <small className="status-version">Anthill {version}</small></p>
  </footer>;
}
