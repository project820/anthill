import { ui } from './i18n.ts';
import {useCallback,useEffect,useSyncExternalStore} from 'react';
import type {AgentName,Gateway,ImageEngine,MentionModels} from '@aflow/core';
import {catalogChanged,type Api} from './api.ts';
import {harnesses,isHarness,type Harness,type ModelCatalog} from './harness.tsx';

export type Choice={agent:AgentName;model:string|null;effort:string|null};
export type Favorite={agent:Harness;model:string};
/** One model as people know it. An empty id is whatever the program itself is set to. */
export type Offered={agent:Harness;id:string;name:string};

export const agentNames:Record<Choice['agent'],string>={codex:'Codex',claude:'Claude',grok:'Grok',antigravity:'Antigravity',get manual(){return ui('열어 둔 대화');}};
/** Korean grammatical subject form for legacy callers. */
export const agentIs=(agent:Choice['agent'])=>(agent==='manual'?'열어 둔 대화':agentNames[agent])+(agent==='grok'?'이':'가');
/** The fast copies of a model cost more and are asked for by name only. */
const shown=(id:string)=>!id.endsWith('--fast');
export const isFast=(id?:string|null)=>!!id?.endsWith('--fast');
export const plainModel=(id:string)=>id.replace(/--fast$/,'');

export function modelName(id?:string|null,agent?:Choice['agent']):string{
  if(!id)return agent&&agent!=='manual'?ui('{0} 기본 모델', agentNames[agent]):ui('기본 모델');
  if(isFast(id))return ui('{0} 빠름', modelName(plainModel(id),agent));
  const short=id.replace(/^[^/]+\//,'');
  if(/[\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(short))return short;
  const words=short.replace(/-\d{8}$/,'').split('-');
  if(words[0]==='gpt')return ['GPT‑'+words[1],...words.slice(2).map(capital)].join(' ');
  if(agent==='claude'&&words.length===1)return 'Claude '+capital(words[0]);
  // Claude writes 5.6 as 5-6.
  return words.reduce((name,word)=>name+(name&&/^\d+$/.test(word)&&/\d$/.test(name)?'.':name?' ':'')+capital(word),'');
}
const capital=(word:string)=>word.slice(0,1).toUpperCase()+word.slice(1);

export function offeredModels(catalog:ModelCatalog):Offered[]{
  const here=harnesses.filter(agent=>catalog.harnesses[agent]);
  // A program that is not on this Mac offers nothing, unless none is: then the list still shows what could be had.
  const ready=here.filter(agent=>catalog.harnesses[agent]!.installed!==false);
  return (ready.length?ready:here).flatMap(agent=>{
    const {models,installed}=catalog.harnesses[agent]!,named=models.filter(m=>shown(m.id)).map(({id,label})=>({agent,id,name:label&&label!==id?label:modelName(id,agent)}));
    return named.length||!installed?named:[{agent,id:'',name:modelName('',agent)}];
  });
}
export const sameModel=(a:{agent:AgentName;model:string|null},b:{agent:AgentName;model:string|null})=>a.agent===b.agent&&plainModel(a.model??'')===plainModel(b.model??'');
/** Whether this model also answers in a hurry, for more. */
export const hasFast=(catalog:ModelCatalog,{agent,model}:{agent:AgentName;model:string|null})=>!!model&&isHarness(agent)&&!!catalog.harnesses[agent]?.models.some(m=>m.id===plainModel(model)+'--fast');

/** Whether Codex is asked for a model it cannot reach the way it is set up now. */
export const offProxy=(catalog:ModelCatalog,{agent,model}:{agent:AgentName;model:string|null})=>agent==='codex'&&!!model&&(model.includes('/')||isFast(model))&&!!catalog.harnesses.codex&&catalog.harnesses.codex.source!=='opencodex';

/** Shown until this person has starred models of their own. */
export function favoritesOf(offered:Offered[],saved?:Favorite[]):Offered[]{
  const wanted:Favorite[]=saved??[{agent:'codex',model:''},{agent:'codex',model:'gpt-6.3-astra'},{agent:'codex',model:'gpt-6.1-terra'},{agent:'claude',model:'opus'},{agent:'claude',model:'sonnet'}];
  // Grok puts the model it takes by itself first, whichever that is by now.
  const grok=saved?undefined:offered.find(m=>m.agent==='grok');
  return [...wanted.flatMap(w=>offered.find(m=>m.agent===w.agent&&m.id===plainModel(w.model))??[]),...(grok?[grok]:[])];
}

// ---- What this person uses on every board. One copy for the whole window. ----
export type Profile={assistant:Choice;favorites?:Favorite[];/** Works a request out into steps. */composer?:Choice;imageEngine?:ImageEngine;/** Who answers a mention. */mentions?:MentionModels;/** The program a new step goes to. */worker?:Harness;/** How Codex reaches its models. */gateway?:Gateway};
let profile:Profile|undefined,loading:Promise<void>|undefined,trouble='';
const listeners=new Set<()=>void>();
/** Whom a step is given to when nobody says. */
export const usualWorker=():Harness=>profile?.worker??'codex';
function publish(next:Profile){profile=next;trouble='';for(const tell of listeners)tell();}
function load(api:SettingsApi){
  if(profile||loading)return;
  loading=api.getSettings().then(result=>publish(result as Profile)).catch((error:Error)=>{trouble=error.message;for(const tell of listeners)tell();}).finally(()=>{loading=undefined;});
}
/** The other open windows of this browser. What they show was read before the way to the models changed. */
const windows=typeof window==='undefined'||typeof BroadcastChannel==='undefined'?undefined:new BroadcastChannel('anthill-gateway');
let readAgain:(()=>void)|undefined;
if(windows)windows.onmessage=()=>{catalogChanged();readAgain?.();};
const subscribe=(tell:()=>void)=>{listeners.add(tell);return ()=>{listeners.delete(tell);};};
type SettingsApi=Pick<Api,'getSettings'|'putSettings'>;

export function useProfile(api:SettingsApi,enabled=true){
  const value=useSyncExternalStore(subscribe,()=>profile,()=>undefined);
  const failed=useSyncExternalStore(subscribe,()=>trouble,()=>'');
  useEffect(()=>{if(!enabled)return;load(api);readAgain=()=>void api.getSettings().then(result=>publish(result as Profile)).catch(()=>{});},[api,enabled]);
  const retry=useCallback(()=>load(api),[api]);
  const save=useCallback(async(change:Partial<Profile>)=>{
    const before=profile;
    if(before)publish({...before,...change});
    try{
      publish(await api.putSettings(change) as Profile);
      if(change.gateway){catalogChanged();windows?.postMessage('changed');}
      if(change.assistant)window.dispatchEvent(new Event('anthill-model'));
    }catch(error){if(before)publish(before);throw error;}
  },[api]);
  return {profile:value,save,failed,retry};
}
