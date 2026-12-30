import { createContext, useContext, useState, useSyncExternalStore } from 'react';

import type {MentionBoundary} from './mentions.ts';
type Draft={value:string;baseRev?:number;boundaries?:readonly MentionBoundary[]};

// One in-memory collection per mounted board, never localStorage or the shared document.
export function createDrafts(){
  const drafts=new Map<string,Draft>();
  const pending=new Set<string>();
  const listeners=new Set<()=>void>();
  const empty:Draft={value:''};
  function read(key:string){return drafts.get(key)??empty;}
  function set(key:string,value:string,baseRev?:number,boundaries?:readonly MentionBoundary[]){
    if(value)drafts.set(key,{value,baseRev:read(key).baseRev??baseRev,boundaries});
    else drafts.delete(key);
    listeners.forEach(notify=>notify());
  }
  return {
    read,set,
    any:()=>[...drafts.values()].some(draft=>draft.value.trim()),
    busy:(key:string)=>pending.has(key),
    begin(key:string){
      if(pending.has(key))return false;
      pending.add(key);
      listeners.forEach(notify=>notify());
      return true;
    },
    finish(key:string){
      pending.delete(key);
      listeners.forEach(notify=>notify());
    },
    complete(key:string,sent:{value:string}){
      if(read(key)===sent)set(key,'');
    },
    subscribe(listener:()=>void){
      listeners.add(listener);
      return ()=>{listeners.delete(listener);};
    },
  };
}

export const DraftScope=createContext<ReturnType<typeof createDrafts>|null>(null);
export function useDraft(key:string,baseRev?:number){
  const scope=useContext(DraftScope);
  const [fallback]=useState(createDrafts);
  const drafts=scope??fallback;
  const read=()=>drafts.read(key);
  const current=useSyncExternalStore(drafts.subscribe,read,read);
  const busy=useSyncExternalStore(drafts.subscribe,()=>drafts.busy(key),()=>false);
  return [current.value,(value:string,boundaries?:readonly MentionBoundary[])=>drafts.set(key,value,baseRev,boundaries),()=>drafts.complete(key,current),
    {baseRev:current.baseRev??baseRev,boundaries:current.boundaries,busy,begin:()=>drafts.begin(key),finish:()=>drafts.finish(key)}] as const;
}
