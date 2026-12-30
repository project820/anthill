import type {Point} from '@aflow/core';

export type Draft={text:string;stamp?:string};
export const draftKey=(flow:string,p:Point,kind:string)=>'lab.draft.'+JSON.stringify([flow,p.type,p.id,kind]);
export function readDraft(storage:Pick<Storage,'getItem'>,key:string):Draft{
  try{
    const draft=JSON.parse(storage.getItem(key)??'null');
    if(typeof draft?.text==='string')return draft;
  }catch{ /* Invalid saved input cannot replace an editable field. */ }
  return {text:''};
}
export function clearSent(storage:Pick<Storage,'getItem'|'removeItem'>,key:string,sent:Draft){
  const stored=readDraft(storage,key);
  if(stored.text===sent.text&&stored.stamp===sent.stamp){storage.removeItem(key);return true;}
  return false;
}
