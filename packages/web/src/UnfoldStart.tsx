/** @jsxRuntime automatic */
import { ui, getAppLocale } from './i18n.ts';
import {createContext,useContext,useMemo,useState} from 'react';
import {newId,readPrompt} from '@aflow/core';
import {Icon} from './icons.tsx';
import {Orb} from './Doing.tsx';
import {leavesOf} from './promptBoard.ts';
import {details,expected,type Detail,type Unfolder} from './unfold.ts';

// A board can be opened by different accounts in the same tab. Keep unsent text private.
export const PromptScope=createContext('');
const promptId=(flow:string,scope:string)=>scope?JSON.stringify([scope,flow]):flow;
export function usePromptId(flow:string){return promptId(flow,useContext(PromptScope));}
/** Somebody who was invited has no account. Their unsent text stays with the tab, through a reload too. */
export function guestScope(){
  const at='anthill.guest';
  try{const kept=sessionStorage.getItem(at)??newId('guest');sessionStorage.setItem(at,kept);return kept;}
  catch{return newId('guest');}
}

const key=(flow:string)=>'anthill.long.'+flow;
const inMemory=new Map<string,string>();

/** A text brought to a board that is about to open. */
export function holdText(flow:string,text:string){
  try{sessionStorage.setItem(key(flow),text);inMemory.delete(flow);}
  catch{inMemory.set(flow,text);}
}
export const heldOnlyInMemory=(flow:string)=>inMemory.has(flow);
/** Up to 1.7.0 it was kept under the board alone. */
function bringOld(id:string){
  if(!id.startsWith('['))return;
  const old=key((JSON.parse(id) as string[])[1]),text=sessionStorage.getItem(old);
  if(text===null)return;
  sessionStorage.removeItem(old);
  if(!inMemory.has(id)&&sessionStorage.getItem(key(id))===null)holdText(id,text);
}
export function heldText(flow:string){
  try{bringOld(flow);return inMemory.get(flow)??sessionStorage.getItem(key(flow))??undefined;}
  catch{return inMemory.get(flow);}
}
export function dropText(flow:string){
  inMemory.delete(flow);
  try{sessionStorage.removeItem(key(flow));}catch{/* Storage is unavailable. */}
}

export async function createWithPrompt<T extends {id:string}>(text:string|undefined,create:()=>Promise<T>,scope=''){
  if(!text)return create();
  // Check the whole prompt before asking the server to create a board.
  const probe=promptId(newId('new-flow-draft'),scope);
  try{sessionStorage.setItem(key(probe),text);}
  catch{throw new Error(ui('이 탭에 초안을 저장하지 못했습니다. 저장 공간을 확보한 뒤 다시 시도해 주세요.'));}
  dropText(probe);
  const board=await create();
  holdText(promptId(board.id,scope),text);
  return board;
}
/** Says several things, so it reads better as a board than as one field. */
export const isLong=(text:string)=>text.length>=500||text.length>160&&(text.match(/\n/g)?.length??0)>=4;

const count = (value: number) => new Intl.NumberFormat(getAppLocale()).format(value);
const estimate = (value: number) => ui(value < 1000 ? '{0}개' : '약 {0}개', count(value));

/** How far to take a text apart, said in notes. */
export function UnfoldStart({text,off,begin}:{text:string;off:boolean;begin:(detail:Detail)=>void}){
  const long=isLong(text),leaves=useMemo(()=>text.trim()?leavesOf(readPrompt(text).pieces).length:0,[text]);
  const [picked,pick]=useState<Detail>(),detail=picked??(long?'as-is':'rich');
  return <div className="goal-unfold">
    <div className="segmented" role="group" aria-label={ui("얼마나 자세히 펼칠까요")}>{(Object.keys(details) as Detail[]).map(d=>
      <button key={d} type="button" disabled={off} aria-pressed={detail===d} onClick={()=>pick(d)}>{details[d].name}<small>{estimate(expected(leaves,d))}</small></button>)}</div>
    <button type="button" className={long?'primary':undefined} disabled={off} title={detail==='as-is'?ui('글을 고치지 않고 조각으로 나눠 보드에 놓습니다'):ui('글을 나누고, 빠진 세부를 AI가 보탭니다. 보탠 것은 따로 표시됩니다')} onClick={()=>begin(detail)}><Icon name="layout" size={13}/>{ui("구조로 펼치기")}</button>
  </div>;
}

/** What is going on, over the board it is happening on. */
export function UnfoldStatus({of}:{of:Unfolder}){
  const {now,note}=of;
  if(!now&&!note)return null;
  return <div className="unfold-status" role="status">
    {now?<><Orb state={now.total?'shaping':'connecting'} size={32}/><span><b>{now.what}</b><small>{ui('노드 {0}개', count(now.count))}{now.total>1?' · '+count(now.done)+' / '+count(now.total):''}</small></span>
      {now.total>1&&<progress max={now.total} value={now.done} aria-label={ui("진행")}/>}<button type="button" onClick={of.stop}>{ui("멈추기")}</button></>:
      <><span>{note}</span><button type="button" className="icon-button" aria-label={ui("닫기")} onClick={of.dismiss}><Icon name="close" size={13}/></button></>}
  </div>;
}
