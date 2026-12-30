import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createSubmarineLock,idleLock,lockSet,lockStep,type LockInput,type LockState,type Verdict} from './submarineLock.ts';

const input=(type:string,more:Partial<LockInput>={}):LockInput=>({type,at:0,control:false,kind:'other',...more});
const key=(type:'keydown'|'keyup',code:string,more:Partial<LockInput>={})=>input(type,{code,...more});
const working=()=>lockSet(idleLock,'working',1).state;
/** Feeds events in order and returns every verdict with the state left behind. */
function run(state:LockState,...events:LockInput[]){
  const verdicts:Verdict[]=[];
  for(const e of events){const next=lockStep(state,e);state=next.state;verdicts.push(next.verdict);}
  return {state,verdicts};
}
const blockable=['pointerdown','mousedown','click','auxclick','dblclick','contextmenu','wheel','touchstart','touchmove','paste','cut','beforeinput','dragstart','dragenter','dragover','drop'];

test('꺼져 있으면 아무 입력도 건드리지 않는다',()=>{
  for(const type of [...blockable,'pointerup','mouseup','pointercancel'])
    assert.equal(run(idleLock,input(type,{pointerId:1,detail:1})).verdicts[0],'pass',type);
  for(const code of ['Space','Enter','Delete','KeyZ','Tab'])for(const repeat of [false,true])
    assert.equal(run(idleLock,key('keydown',code,{repeat})).verdicts[0],'pass',code);
});

test('작업, 확인 대기, 되묻기에는 보드 입력을 모두 막는다',()=>{
  for(const phase of ['working','confirm','ask'] as const){
    const {state}=lockSet(idleLock,phase,1);
    for(const type of blockable)assert.equal(run(state,input(type,{pointerId:1,detail:1})).verdicts[0],'block',phase+' '+type);
    for(const code of ['Enter','Delete','Backspace','F2','ArrowLeft'])assert.equal(run(state,key('keydown',code)).verdicts[0],'block');
    assert.equal(run(state,key('keydown','KeyZ',{mod:true})).verdicts[0],'block');
    assert.equal(run(state,key('keydown','KeyR',{mod:true})).verdicts[0],'mute','새로고침은 브라우저에 맡긴다');
    assert.equal(run(state,key('keydown','Tab')).verdicts[0],'tab','Tab은 노드를 만들지 않고 전용 패널로 간다');
  }
});

test('전용 패널은 쓸 수 있지만 거기서 앱 단축키가 새지 않는다',()=>{
  const state=lockSet(idleLock,'ask',1).state,button={control:true,kind:'button'} as const,field={control:true,kind:'text'} as const;
  for(const type of ['pointerdown','mousedown','click','wheel'])assert.equal(run(state,input(type,{...button,pointerId:1,detail:1})).verdicts[0],'pass',type);
  assert.deepEqual(run(state,key('keydown','Enter',button),key('keydown','Enter',{...button,repeat:true}),key('keyup','Enter',button)).verdicts,['press','block','block']);
  assert.equal(run(state,key('keydown','Enter',{...button,repeat:true})).verdicts[0],'block');
  assert.equal(run(state,key('keydown','Delete',button)).verdicts[0],'block');
  assert.equal(run(state,key('keydown','KeyZ',{...button,mod:true})).verdicts[0],'block');
  assert.equal(run(state,key('keydown','Space',field)).verdicts[0],'pass','되묻는 글 입력칸에서는 띄어쓴다');
  assert.equal(run(state,key('keydown','Space',button)).verdicts[0],'stop');
  assert.equal(run(state,key('keydown','ArrowDown',{control:true,kind:'choice'})).verdicts[0],'pass');
  assert.equal(run(state,key('keydown','KeyV',{...field,mod:true})).verdicts[0],'pass');
  assert.equal(run(state,key('keydown','KeyK',{...field,mod:true})).verdicts[0],'block');
  assert.equal(run(state,input('paste',field)).verdicts[0],'pass');
  assert.equal(run(state,input('paste',button)).verdicts[0],'block','단추에서 붙여넣으면 앱이 보드로 받는다');
  assert.equal(run(state,input('drop',field)).verdicts[0],'block');
});

test('작업과 확인 대기의 Space는 초점이 어디에 있어도 한 번만 멈춘다',()=>{
  for(const phase of ['working','confirm'] as const)
  for(const at of [{},{control:true,kind:'button'},{control:true,kind:'text'},{control:true,kind:'text',composing:true}] as Partial<LockInput>[]){
    const {state,verdicts}=run(lockSet(idleLock,phase,1).state,key('keydown','Space',at),key('keydown','Space',{...at,repeat:true}),
      input('beforeinput',{...at,data:' '}),key('keyup','Space',at),key('keydown','Space',at));
    assert.deepEqual(verdicts,['stop','block','block','block','pass']);
    assert.equal(state.phase,'idle');
  }
  assert.equal(run(working(),key('keydown','Space',{mod:true})).verdicts[0],'block','입력기 전환은 중지가 아니다');
  assert.equal(run(working(),key('keydown','Space',{repeat:true})).verdicts[0],'block','작업 전부터 누르고 있던 키는 중지가 아니다');
});

test('확정을 누른 Enter를 떼지 않아도 이어진 작업에서 다시 눌리지 않는다',()=>{
  const button={control:true,kind:'button'} as const;
  let {state}=run(lockSet(idleLock,'confirm',1).state,key('keydown','Enter',button));
  state=lockSet(state,'working',2).state;
  assert.deepEqual(run(state,key('keydown','Enter',{...button,repeat:true}),key('keyup','Enter',button)).verdicts,['block','block']);
  state=lockSet(state,'idle',2).state;
  assert.deepEqual(run(state,key('keydown','Enter',{repeat:true}),key('keyup','Enter'),key('keydown','Enter')).verdicts,['block','block','pass'],'풀린 뒤 보드에 노드를 만들지 않는다');
});

test('중지한 작업은 늦은 응답으로 다시 잠기지 않는다',()=>{
  const {state}=run(working(),key('keydown','Space'));
  for(const phase of ['working','confirm'] as const){
    const late=lockSet(state,phase,1);
    assert.equal(late.ok,false);assert.equal(late.state.phase,'idle');
  }
  const next=lockSet(state,'working',2);
  assert.equal(next.ok,true);
  const late=lockSet(next.state,'confirm',1);
  assert.equal(late.ok,false);assert.equal(late.state.phase,'working');assert.equal(late.state.turn,2);
});

test('중지 단추를 누른 손가락이 보드까지 이어지지 않는다',()=>{
  const control={control:true,kind:'button'} as const;
  let {state}=run(working(),input('pointerdown',{...control,pointerId:4,at:100}));
  state=lockSet(state,'idle',1).state;
  // The button is gone by now, so the rest of the press lands on the board.
  const rest=run(state,input('mousedown',{at:100}),input('pointerup',{pointerId:4,at:160}),input('mouseup',{at:160}),input('click',{detail:1,at:160}));
  assert.deepEqual(rest.verdicts,['block','block','block','block']);
  const next=run(rest.state,input('pointerdown',{pointerId:4,at:900}),input('mousedown',{at:900}),input('pointerup',{pointerId:4,at:950}),input('mouseup',{at:950}),input('click',{detail:1,at:950}));
  assert.deepEqual(next.verdicts,['pass','pass','pass','pass','pass']);
});

test('잠긴 동안 보드를 누르다 풀려도 클릭과 더블클릭이 되살아나지 않는다',()=>{
  let {state}=run(working(),input('pointerdown',{pointerId:1,at:100}));
  state=lockSet(state,'idle',1).state;
  const rest=run(state,input('pointerup',{pointerId:1,at:150}),input('mouseup',{at:150}),input('click',{detail:1,at:150}),
    input('pointerdown',{pointerId:1,at:300}),input('pointerup',{pointerId:1,at:330}),input('click',{detail:2,at:330}),input('dblclick',{detail:2,at:330}));
  assert.deepEqual(rest.verdicts,['block','block','block','pass','pass','pass','block']);
  const keyboard=run(lockSet(run(working(),input('pointerdown',{pointerId:1})).state,'idle',1).state,input('pointerup',{pointerId:1}),input('click',{detail:0}));
  assert.equal(keyboard.verdicts[1],'pass','키보드로 누른 단추는 막지 않는다');
});

test('잠기기 전에 시작한 끌기는 놓을 수 있다',()=>{
  const {state}=run(idleLock,input('pointerdown',{pointerId:7}),input('mousedown'));
  const locked=lockSet(state,'working',1).state;
  assert.deepEqual(run(locked,input('pointerup',{pointerId:7}),input('mouseup'),input('click',{detail:1})).verdicts,['pass','pass','block']);
});

class Host extends EventTarget {
  document={activeElement:null as unknown,documentElement:{dataset:{} as Record<string,string>},querySelector:()=>null};
}
function send(host:Host,type:string,props:Record<string,unknown>={}){
  const event=Object.assign(new Event(type,{cancelable:true}),props);
  host.dispatchEvent(event);
  return event;
}

test('먼저 등록한 잠금이 나중에 등록한 앱 단축키보다 앞선다',()=>{
  const host=new Host(),lock=createSubmarineLock(host as unknown as Window),heard:string[]=[],stops:unknown[]=[];
  for(const type of ['keydown','pointermove'])host.addEventListener(type,()=>heard.push(type),true);
  lock.onStop((reason,turn)=>{stops.push([reason,turn,lock.phase]);});
  send(host,'keydown',{code:'KeyZ',metaKey:true});
  assert.deepEqual(heard,['keydown']);
  assert.equal(lock.set('working','a'),true);
  assert.equal(host.document.documentElement.dataset.submarineLock,'working');
  assert.equal(send(host,'keydown',{code:'KeyZ',metaKey:true}).defaultPrevented,true);
  // The board listens to the wheel below the window, so the lock hears it first even though it starts listening late.
  host.addEventListener('wheel',()=>heard.push('wheel'),true);
  assert.equal(send(host,'wheel').defaultPrevented,true);
  send(host,'pointermove');
  assert.deepEqual(heard,['keydown','pointermove'],'지도용 포인터 움직임만 지난다');
  send(host,'keydown',{code:'Space'});send(host,'keydown',{code:'Space',repeat:true});
  assert.deepEqual(stops,[['space','a','idle']],'조작권을 먼저 돌려준 뒤 알린다');
  assert.equal('submarineLock' in host.document.documentElement.dataset,false);
  assert.equal(lock.set('confirm','a'),false);
  assert.equal(lock.stop('button'),false);
  assert.equal(send(host,'wheel').defaultPrevented,false);
  assert.deepEqual(heard,['keydown','pointermove','wheel']);
  lock.set('working','b');
  assert.equal(lock.stop('button'),true);
  assert.deepEqual(stops[1],['button','b','idle']);
  lock.destroy();
});

test('잠글 때 진행 중이던 끌기에 취소를 알리고, 멈춤 처리의 오류가 조작권을 붙잡지 않는다',()=>{
  const host=new Host(),lock=createSubmarineLock(host as unknown as Window),heard:unknown[]=[];
  host.addEventListener('keydown',e=>heard.push((e as KeyboardEvent).key),true);
  lock.set('working',1);lock.set('idle',1);
  assert.deepEqual(heard,[]);
  send(host,'pointerdown',{pointerId:1});
  lock.set('working',2);
  assert.deepEqual(heard,['Escape']);
  lock.onStop(()=>{throw new Error('늦은 처리');});
  assert.throws(()=>lock.stop('button'),/늦은 처리/);
  assert.equal(lock.phase,'idle');
  lock.destroy();
});

test('읽기만 하는 칸은 굴러가지만, 안의 단추와 입력은 보드와 함께 멈춘다',()=>{
  const host=Object.assign(new EventTarget(),{document:{activeElement:null,documentElement:{dataset:{} as Record<string,string>},querySelector:()=>null}});
  const lock=createSubmarineLock(host as unknown as Window);
  const at=(mode:string,kind:string)=>({closest:(query:string)=>query.includes('data-submarine-control')?{dataset:{submarineControl:mode}}:query.startsWith('button')&&kind==='button'?{}:null});
  const send=(type:string,mode:string,kind:string)=>{const event=new Event(type,{cancelable:true});Object.defineProperty(event,'composedPath',{value:()=>[at(mode,kind)]});host.dispatchEvent(event);return !event.defaultPrevented;};
  lock.set('ask',1);
  assert.deepEqual([send('wheel','read','other'),send('wheel','read','button'),send('click','read','button'),send('click','true','button'),send('wheel','true','other')],[true,true,false,true,true]);
  lock.set('idle',1);
  assert.equal(send('click','read','button'),true);
  lock.destroy();
});
