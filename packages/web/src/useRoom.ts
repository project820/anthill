import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatMessage, RoomState } from '@aflow/core';
import { ui } from './i18n.ts';
import type { Api } from './api.ts';

export function mergeChat(current:ChatMessage[],incoming:ChatMessage[]){
  const byId=new Map(current.map(m=>[m.id,m]));
  for(const row of incoming){
    const prior=byId.get(row.id);
    // HTTP history can arrive after the live response. A request only moves forward.
    if(prior?.request && (!row.request || prior.request.status!=='pending'))continue;
    byId.set(row.id,row);
  }
  return [...byId.values()].sort((a,b)=>a.seq-b.seq);
}

// Live updates can refer to an older, unloaded message. Move the history cursor
// only when a complete HTTP page arrives, never to the first live message.
type ChatPage={messages:ChatMessage[];more:boolean};
export function nextChatCursor(cursor:number|undefined,page:ChatPage){
  if(!page.more)return 0;
  return Math.min(cursor??Infinity,page.messages[0]?.seq??0);
}

export function useRoom(api:Api,flowId:string,enabled:boolean){
  const [room,setRoom]=useState<RoomState>();
  const [messages,setMessages]=useState<ChatMessage[]>([]);
  const [cursor,setCursor]=useState<number>();
  const [error,setError]=useState('');
  const generation=useRef(0);
  const append=useCallback((message:ChatMessage)=>setMessages(old=>mergeChat(old,[message])),[]);
  const refresh=useCallback((reconnect=false)=>{
    if(!enabled)return;
    const request=++generation.current;
    if(reconnect){setMessages([]);setCursor(undefined);}
    void api.room(flowId).then(async state=>{
      if(request!==generation.current)return;
      setRoom(state);
      if(state.enabled){
        const page=await api.chat(flowId);
        if(request!==generation.current)return;
        setMessages(old=>mergeChat(old,page.messages));
        setCursor(old=>nextChatCursor(old,page));
      }else{setMessages([]);setCursor(undefined);}
      setError('');
    }).catch(()=>{if(request===generation.current)setError('채팅을 불러오지 못했습니다.');});
  },[api,enabled,flowId]);
  const older=async()=>{
    const request=generation.current;
    if(!cursor)return;
    const page=await api.chat(flowId,cursor);
    if(request!==generation.current)return;
    setMessages(old=>mergeChat(old,page.messages));
    setCursor(old=>nextChatCursor(old,page));
  };
  useEffect(()=>()=>{generation.current++;},[]);
  return {room,messages,more:!!cursor,refresh,append,older,error:ui(error)};
}
