/** @jsxRuntime automatic */
import {createContext,useCallback,useContext,useEffect,useRef,useState,type ReactNode} from 'react';
import {SERVER,type MachineView,type MachinesReply} from '@aflow/core';
import type {Api} from './api.ts';
import {machineLabel} from './machineText.ts';
import {ui,useLanguage} from './i18n.ts';

export const MACHINES_CHANGED='anthill-machines';
const Machines=createContext<{reply?:MachinesReply;error:string;refresh:()=>Promise<void>}>({error:'',refresh:async()=>{}});
export const useMachines=()=>useContext(Machines);

export function MachinesProvider({api,enabled,children}:{api:Api;enabled:boolean;children:ReactNode}){
  const [loaded,setLoaded]=useState<{api:Api;reply:MachinesReply}>(),[error,setError]=useState('');
  const sequence=useRef(0);
  const refresh=useCallback(async()=>{
    if(!enabled)return;
    const id=++sequence.current;
    try{
      const reply=await api.machines();
      if(id===sequence.current){setLoaded({api,reply});setError('');}
    }catch(err){if(id===sequence.current)setError((err as Error).message);}
  },[api,enabled]);
  useEffect(()=>{
    void refresh();
    if(!enabled)return;
    window.addEventListener(MACHINES_CHANGED,refresh);
    window.addEventListener('focus',refresh);
    return ()=>{
      sequence.current++;
      window.removeEventListener(MACHINES_CHANGED,refresh);
      window.removeEventListener('focus',refresh);
    };
  },[enabled,refresh]);
  return <Machines.Provider value={{reply:enabled&&loaded?.api===api?loaded.reply:undefined,error:enabled?error:'',refresh}}>{children}</Machines.Provider>;
}

export function MachineSelect({machines,value,disabled,change,label}:{machines?:MachineView[];value:string;disabled?:boolean;change:(id:string)=>void;label:string}){
  useLanguage();
  if(!machines?.some(machine=>machine.id!==SERVER))return null;
  return <label className="machine-select">{ui(label)}<select value={value} disabled={disabled} onChange={e=>change(e.target.value)}>
    {machines.map(machine=><option key={machine.id} value={machine.id}>{machineLabel(machine)}</option>)}
  </select></label>;
}
