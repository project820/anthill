import { randomUUID } from 'node:crypto';
import type { ChatMessage, MentionModels, RoomAgent, ServerMsg, ThreadMessage } from '@aflow/core';
import { ApiError, text } from './errors.ts';
import { authorText } from './author-language.ts';
import { requestLocale, withLocale } from './language.ts';
import { attribution, isLocalDiscussion } from './room-access.ts';
import { mentionDefaults, type RoomModel, type RoomPrompt } from './room-model.ts';
import type { Store } from './store.ts';

type Result = NonNullable<ThreadMessage['request']>;
type Target = {flow:string; thread?:string; id:string; local:boolean};

export class Discussion {
  private jobs=new Map<string,{id:string;controller:AbortController;done:Promise<void>}>();
  constructor(private store:Store, private now:()=>number, private model:RoomModel,
    private emit:(id:string,msg:ServerMsg)=>void,
    private models:()=>MentionModels=()=>mentionDefaults) {}

  private localChat(flow:string) {
    return this.store.setting(`local-chat:${flow}`)??[];
  }

  private messages(flow:string,local:boolean,before=Number.MAX_SAFE_INTEGER,limit=51):ChatMessage[] {
    if(!local)return this.store.rooms.messages(flow,before,limit);
    return this.localChat(flow).filter(message=>message.seq<before).slice(-limit);
  }

  page(flow:string,before?:number,desktop=false) {
    const local=isLocalDiscussion(this.store,desktop);
    const rows=this.messages(flow,local,before);
    if(local){
      const pending=this.jobs.get(flow)?.id;
      for(const message of rows){
        // A previous process cannot complete its pending model request.
        if(message.request?.status==='pending' && message.id!==pending)message.request.status='failed';
      }
    }
    return {messages:rows.slice(-50),more:rows.length>50};
  }

  private appendLocal(flow:string,entry:ThreadMessage):ChatMessage {
    return this.store.transaction(()=>{
      this.store.flowHeader(flow);
      const messages=this.localChat(flow);
      const message={...entry,seq:(messages.at(-1)?.seq??0)+1};
      messages.push(message);
      this.store.setSetting(`local-chat:${flow}`,messages);
      return message;
    });
  }

  post(flow:string,actor:string,value:unknown,desktop=false) {
    const local=isLocalDiscussion(this.store,desktop);
    if(!local && !this.store.rooms.enabled(flow))throw new ApiError(409,authorText('먼저 협업을 켜세요.'));
    const body=text(value,'body').trim();
    const entry={id:randomUUID(),author:actor,body,created_at:new Date(this.now()).toISOString(),
      ...attribution(this.store,flow,actor,body,local)};
    const message=local?this.appendLocal(flow,entry):this.store.rooms.append(flow,entry);
    this.emit(flow,{type:'chat',message});
    return {message};
  }

  // Read again after inference: a reply, resolution or edit can land while the model is running.
  private write({flow,thread,id,local}:Target,request:Result) {
    // Sharing can be enabled while a personal answer is in flight.
    if(local && this.store.rooms.locked()){
      if(!thread)return;
      const {answer:_,served:__,...asked}=request;
      request={...asked,status:'failed'};
    }
    if(thread){
      const current=this.store.thread(thread);
      const message=current?.messages.find(m=>m.id===id);
      if(!current || current.flow_id!==flow || !message)return;
      message.request=request;
      current.updated_at=new Date(this.now()).toISOString();
      this.store.saveThread(current);
      this.emit(flow,{type:'threads',threads:[current]});
    }else if(local){
      const message=this.store.transaction(()=>{
        const messages=this.localChat(flow);
        const message=messages.find(item=>item.id===id);
        if(!message)return;
        message.request=request;
        this.store.setSetting(`local-chat:${flow}`,messages);
        return message;
      });
      if(message)this.emit(flow,{type:'chat',message});
    }else{
      const message=this.store.rooms.message(flow,id);
      if(!message)return;
      message.request=request;
      this.store.rooms.update(flow,message);
      this.emit(flow,{type:'chat',message});
    }
  }

  ask(flow:string,body:Record<string,unknown>,desktop=false) {
    const id=text(body.messageId,'messageId');
    const agent=text(body.agent,'agent') as RoomAgent;
    const thread=body.threadId===undefined?undefined:text(body.threadId,'threadId');
    const local=isLocalDiscussion(this.store,desktop);
    const ref={flow,id,thread,local};
    const topic=thread?this.store.thread(thread):undefined;
    if(thread && topic?.flow_id!==flow)throw new ApiError(404,authorText('주석을 찾을 수 없습니다.'));
    const message=topic?topic.messages.find(m=>m.id===id):
      local?this.localChat(flow).find(m=>m.id===id):this.store.rooms.message(flow,id);
    if(!message?.authorId || !message.agents?.includes(agent) || (!local && !this.store.rooms.enabled(flow)))
      throw new ApiError(400,authorText('이 메시지에 표시된 에이전트를 선택하세요.'));
    if(message.request || this.jobs.has(flow))throw new ApiError(409,authorText('이미 요청했거나 다른 답변을 기다리는 중입니다.'));
    const previous=topic?topic.messages.slice(0,topic.messages.indexOf(message)).slice(-10):
      this.messages(flow,local,(message as ChatMessage).seq,10);
    const history=previous.filter(m=>m.authorId).flatMap(m=>[
      {author:m.author,body:m.body.slice(0,1000)},
      ...(m.request?.answer?[{author:m.request.agent,body:m.request.answer.slice(0,1000)}]:[]),
    ]).slice(-10);
    const input:RoomPrompt={title:this.store.flowHeader(flow).title.slice(0,200),target:topic?.anchor.quote?.slice(0,200),
      history,question:message.body};
    const locale = requestLocale(), selection=this.models()[agent],asked={agent,...selection,...(locale !== 'ko' && { locale })};
    this.write(ref,{...asked,status:'pending'});
    const controller=new AbortController();
    const done=Promise.resolve().then(()=>withLocale(locale,()=>this.model(agent,input,controller.signal,selection)))
      .then(result=>this.write(ref,controller.signal.aborted?{...asked,status:'failed'}:{...asked,...result}))
      .catch(()=>this.write(ref,{...asked,status:'failed'}))
      .finally(()=>this.jobs.delete(flow));
    this.jobs.set(flow,{id,controller,done});
    return {ok:true};
  }

  stop(id:string) {
    this.jobs.get(id)?.controller.abort();
  }
  close() {
    for(const job of this.jobs.values())job.controller.abort();
    return Promise.allSettled([...this.jobs.values()].map(j=>j.done));
  }
}
