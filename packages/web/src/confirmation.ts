import {confirmLabel,type CommandInvocation,type ConfirmAbout,type ConfirmAsk,type ConfirmCode,type ConfirmDevice,type ConfirmState,type ConfirmWay} from '@aflow/core';
import {createPasskey,usePasskey,type Creation} from './approvalPasskey.ts';
import {ui} from './i18n.ts';
import {pushDeviceName} from './push.ts';

export class ConfirmationCancelled extends Error {}
export type Question=ConfirmAsk|{needs:'device'};
export type ShownCommand={hash:string;line:string;folder?:string};
type Send=<T>(path:string,method:string,body?:unknown,signal?:AbortSignal,id?:string)=>Promise<T>;
type Submit<T>=(signal:AbortSignal,id?:string)=>Promise<T>;
export type Prompt={
  phase:'loading'|'enroll'|'tap'|'waiting'|'preparing'|'failed'|'done';
  about?:ConfirmAbout;way?:ConfirmWay;another?:boolean;state?:ConfirmState;code?:ConfirmCode;
  adding?:'mac'|'passkey';offline?:boolean;
};
export type AccountDevice='mac'|'passkey'|'closed'|'old'|'unsupported'|'elsewhere';

export const applePhone=()=>/^iPhone|^iPad/.test(pushDeviceName(navigator));
export const phone=()=>applePhone()||/Android/i.test(navigator.userAgent);
const supportsPasskeys=()=>typeof PublicKeyCredential!=='undefined'&&!!navigator.credentials;
export function deviceChoice(state:ConfirmState,mobile=phone(),supports=supportsPasskeys()):AccountDevice{
  if(state.add==='closed')return 'closed';
  if(state.here&&!state.here.can&&!mobile)return 'old';
  if(!mobile&&state.here)return 'mac';
  if(!mobile||!state.passkey)return 'elsewhere';
  return supports?'passkey':'unsupported';
}
export function usableWays(ways:ConfirmWay[],supports=supportsPasskeys()){
  const rank=(way:ConfirmWay)=>way.kind==='passkey'?2:way.here?0:1;
  return ways.filter(w=>w.online&&(w.kind==='mac'||supports&&w.credential)).sort((a,b)=>rank(a)-rank(b));
}

export function shownCommand(hash:string,command?:CommandInvocation):ShownCommand|undefined{
  if(!command||!command.argv.every(s=>typeof s==='string'))return;
  const line=command.argv.map(s=>/[\s"'\\]/.test(s)||!s?'"'+s.replace(/["\\]/g,'\\$&')+'"':s).join(' ');
  return {hash,line,folder:command.cwd};
}
const visible=(value:string)=>value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,ch=>'\\u{'+ch.codePointAt(0)!.toString(16)+'}');
/** Expand only the matching command already shown to the person, never a newer board edit. */
export function expanded(about:ConfirmAbout,shown?:ShownCommand):ConfirmAbout{
  if(!shown||(about.kind!=='command'&&about.kind!=='allow')||about.hash!==shown.hash||about.line!==confirmLabel(shown.line))return about;
  const folder=shown.folder;
  if(about.kind==='command'&&(!folder||confirmLabel(folder)!==about.folder))return about;
  return {...about,line:visible(shown.line),...(folder&&{folder:visible(folder)})};
}

function failure(e:unknown):ConfirmCode{
  const code=(e as {code?:ConfirmCode})?.code;
  if(code==='cancelled'||e instanceof ConfirmationCancelled)throw new ConfirmationCancelled();
  if(e instanceof DOMException)return e.name==='NotAllowedError'?'cancelled':'failed';
  return code??'failed';
}
class EnrollmentClosed extends Error {}
type ReplyError={status:number;confirm?:Question};
const question=(e:unknown)=>(e as ReplyError)?.status===403?(e as ReplyError).confirm:undefined;
const MOST_ROUNDS=3;
const askPath=(id:string)=>'/confirm/asks/'+encodeURIComponent(id);

/** One request, including any enrollment and replacement questions, owns the dialog until it finishes. */
class Approval {
  private stop=new AbortController();
  private attempt?:AbortController;
  private resume?:(another:boolean)=>void;
  private active?:string;
  private next?:string;
  private rounds=0;
  constructor(private send:Send,private show:(prompt:Prompt)=>void,private added:(device:ConfirmDevice)=>void,private shown?:ShownCommand){}
  get signal(){return this.stop.signal;}
  private check(){if(this.signal.aborted)throw new ConfirmationCancelled();}
  cancel(){
    this.stop.abort();
    this.resume?.(false);
    this.withdraw();
  }
  act(another=false){
    if(this.resume)this.resume(another);
    else if(another)this.attempt?.abort();
  }
  private withdraw(){
    if(this.active)void this.send(askPath(this.active),'DELETE').catch(()=>{});
    this.active=undefined;
  }
  private wait(prompt:Prompt){
    this.check();
    return new Promise<boolean>((resolve,reject)=>{
      this.resume=another=>{
        this.resume=undefined;
        if(this.signal.aborted)reject(new ConfirmationCancelled());
        else resolve(another);
      };
      this.show(prompt);
    });
  }
  private async answer(ask:ConfirmAsk){
    const ways=usableWays(ask.ways),way=ways.find(w=>w.device===this.next)??ways[0];
    this.next=undefined;
    const about=expanded(ask.about,this.shown),base={about,way,another:ways.length>1};
    if(!way){
      await this.wait({about,phase:'failed',offline:true});
      return;
    }
    const another=()=>{this.next=ways[(ways.indexOf(way)+1)%ways.length].device;};
    if(way.kind==='passkey'&&await this.wait({...base,phase:'tap'})){another();return;}
    for(;;){
      this.check();
      const attempt=this.attempt=new AbortController(),signal=AbortSignal.any([this.signal,attempt.signal]);
      this.show({...base,phase:'waiting'});
      try{
        const body=way.kind==='mac'?{device:way.device}:await usePasskey(ask,way,signal);
        signal.throwIfAborted();
        await this.send(askPath(ask.id)+'/'+way.kind,'POST',body,signal);
        signal.throwIfAborted();
        this.show({about,phase:'done'});
        return ask.id;
      }catch(e){
        this.check();
        if(attempt.signal.aborted){another();return;}
        const code=failure(e);
        if(await this.wait({...base,phase:'failed',code})){another();return;}
        if(code==='missing'||code==='timeout')return;
      }finally{this.attempt=undefined;}
    }
  }
  async submit<T>(send:Submit<T>,first?:Question,adding?:'mac'|'passkey',known=false):Promise<T>{
    let id:string|undefined,enrolled=false;
    for(;;){
      this.check();
      let q=first,again=false;
      first=undefined;
      if(!q){
        let timer:ReturnType<typeof setTimeout>|undefined;
        if(adding){
          const before=known&&!id;
          this.show({phase:before?'loading':'waiting',adding});
          // Only enrollment can require the first helper build. A normal window may just be waiting for a finger.
          if(!before&&adding==='mac')timer=setTimeout(()=>this.show({phase:'preparing',adding}),3000);
        }
        try{
          const result=await send(this.signal,id);
          this.check();
          this.active=undefined;
          return result;
        }catch(error){
          this.check();
          q=question(error);
          if(!q)throw error;
          this.withdraw();
          // Only a refused answer counts. Taking another device or trying again may ask any number of times.
          again=!!id||enrolled&&'needs' in q;
          id=undefined;
        }finally{clearTimeout(timer);}
      }
      this.active='id' in q?q.id:undefined;
      if(again&&++this.rounds>=MOST_ROUNDS)throw new Error(ui('확인할 내용이 바뀌었습니다. 다시 시작해 주세요.'));
      if('needs' in q){
        if(adding)throw new EnrollmentClosed();
        await this.enroll();
        enrolled=true;
      }else{
        id=await this.answer(q);
        if(!id)this.withdraw();
      }
    }
  }
  async enroll(initial?:ConfirmState){
    let state=initial;
    for(;;){
      this.check();
      try{
        if(!state){
          this.show({phase:'loading'});
          state=await this.send<ConfirmState>('/confirm','GET',undefined,this.signal);
          this.check();
          if(state.devices.length&&!initial)return;
          const choice=deviceChoice(state);
          const retry=choice!=='mac'&&choice!=='passkey';
          await this.wait({phase:'enroll',state});
          if(retry){state=undefined;continue;}
        }
        const adding=deviceChoice(state);
        if(adding==='mac'){
          await this.submit((signal,id)=>this.send('/confirm/devices','POST',{kind:'mac'},signal,id),undefined,adding,state.add==='known');
        }else if(adding==='passkey'){
          this.show({phase:'waiting',adding});
          const {creation}=await this.send<{creation:Creation}>('/confirm/devices','POST',{kind:'passkey',name:pushDeviceName(navigator,ui)},this.signal);
          this.check();
          const body=await createPasskey(creation,this.signal);
          const result=await this.submit((signal,id)=>this.send<{device:ConfirmDevice}>('/confirm/devices/finish','POST',body,signal,id),undefined,adding);
          this.added(result.device);
        }else{state=undefined;continue;}
        this.check();
        this.show({phase:'done',adding});
        return;
      }catch(e){
        this.check();
        this.withdraw();
        if(this.rounds>=MOST_ROUNDS)throw e;
        if(e instanceof EnrollmentClosed||question(e)){state=undefined;continue;}
        const code=failure(e);
        await this.wait({phase:'failed',code,state});
        if(code==='missing')state=undefined;
      }
    }
  }
  close(){this.withdraw();}
}

/** Keep independent calls in order, including a second pass request that can now use the first one's receipt. */
export class Confirmations {
  private tail=Promise.resolve();
  private job?:Approval;
  private prompt?:Prompt;
  private listeners=new Set<()=>void>();
  private generation=0;
  private phoneHere?:string;
  constructor(private send:Send,private forget:()=>void){}
  subscribe=(listener:()=>void)=>{this.listeners.add(listener);return ()=>{this.listeners.delete(listener);};};
  snapshot=()=>this.prompt;
  private show=(prompt?:Prompt)=>{this.prompt=prompt;for(const listener of this.listeners)listener();};
  act=(another=false)=>this.job?.act(another);
  cancel=()=>this.job?.cancel();
  clear=()=>{this.generation++;this.cancel();this.forget();this.phoneHere=undefined;};
  state=async()=>{
    const state=await this.send<ConfirmState>('/confirm','GET');
    // The server knows this Mac. Only this page knows which phone just enrolled.
    if(this.phoneHere)for(const d of state.devices)if(d.id===this.phoneHere&&d.kind==='passkey')d.here=true;
    return state;
  };
  enroll=(state?:ConfirmState)=>this.queue(job=>job.enroll(state));
  remove=(id:string)=>this.queue(job=>job.submit((signal,answer)=>this.send('/confirm/devices/'+encodeURIComponent(id),'DELETE',undefined,signal,answer)));
  request<T>(send:Submit<T>,shown?:ShownCommand,first?:Question){
    return this.queue(job=>job.submit(send,first),shown);
  }
  private queue<T>(work:(job:Approval)=>Promise<T>,shown?:ShownCommand){
    const from=typeof document==='undefined'?null:document.activeElement as HTMLElement|null,generation=this.generation;
    const result=this.tail.then(async()=>{
      if(generation!==this.generation)throw new ConfirmationCancelled();
      const job=this.job=new Approval(this.send,this.show,device=>{this.phoneHere=device.id;},shown);
      try{
        const result=await work(job);
        if(this.prompt?.phase==='done')await new Promise(resolve=>setTimeout(resolve,280));
        return result;
      }finally{
        job.close();
        this.job=undefined;
        if(this.prompt){
          this.show();
          // The calling button stays disabled until its finally runs.
          if(from)requestAnimationFrame(()=>{if(!this.prompt&&from.isConnected)from.focus({preventScroll:true});});
        }
      }
    });
    this.tail=result.then(()=>{},()=>{});
    return result;
  }
}
