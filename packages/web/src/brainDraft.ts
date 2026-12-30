import type {BrainLens} from '@aflow/core';
type Draft={
  text:string; lens:BrainLens; structure?:boolean;
  suggested?:{text:string;lens:BrainLens;structure?:boolean};
};
type Slots=Pick<Storage,'getItem'|'setItem'|'removeItem'>;
function restore(key:string,storage?:Slots):Draft{
  const empty:Draft={text:'',lens:'explore'};
  try{
    const raw=storage?.getItem(key+'.v2');
    if(!raw)return {...empty,text:storage?.getItem(key)??''};
    const value=JSON.parse(raw);
    if(typeof value?.text!=='string'||!['explore','challenge','narrow'].includes(value.lens))return empty;
    return {text:value.text,lens:value.lens,
      structure:typeof value.structure==='boolean'?value.structure:undefined,
      suggested:typeof value.suggested?.text==='string'&&['explore','challenge','narrow'].includes(value.suggested.lens)?
        value.suggested:undefined};
  }catch{return empty;}
}

// Each tab keeps one immutable snapshot per board/node. Only the exact sent
// snapshot can be cleared, even when the original panel has been unmounted.
export function createBrainDraft(key:string,storage?:Slots){
  let current=restore(key,storage);
  const listeners=new Set<()=>void>();
  function put(value:Draft){
    current=value;
    try{
      storage?.setItem(key+'.v2',JSON.stringify(current));
      storage?.removeItem(key);
      storage?.removeItem(key+'.retry');
    }catch{/* Memory still holds the current text. */}
    listeners.forEach(notify=>notify());
  }
  return {
    read:()=>current,
    subscribe(notify:()=>void){listeners.add(notify);return ()=>{listeners.delete(notify);};},
    change(text:string){put({...current,text,suggested:undefined});},
    format(structure:boolean){put({...current,structure});},
    lens(lens:BrainLens){put({...current,lens});},
    suggest(text:string){
      if(current.text.trim())return;
      put({text,lens:'challenge',structure:false,suggested:{text,lens:current.lens,structure:current.structure}});
    },
    withdraw(){
      const seed=current.suggested;
      if(seed&&seed.text===current.text)put({text:'',lens:seed.lens,structure:seed.structure});
    },
    complete(sent:Draft){
      if(current!==sent)return false;
      put({text:'',lens:sent.lens});
      return true;
    }
  };
}
const all=new Map<string,ReturnType<typeof createBrainDraft>>();
export function brainDraft(key:string){
  if(typeof window==='undefined')return createBrainDraft(key);
  let slot=all.get(key);
  if(!slot){
    let storage:Storage|undefined;
    try{storage=window.sessionStorage;}catch{/* Embedded views may deny storage. */}
    slot=createBrainDraft(key,storage);
    all.set(key,slot);
  }
  return slot;
}
