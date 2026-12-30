import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {agentBox,createScene,type AgentCue,type GuideEvent,type SubmarineOverlayProps} from './submarineScene.ts';
import {getAppLocale,setAppLocale} from './i18n.ts';
import {submarineLock} from './submarineLock.ts';
import {createTrail} from './submarineTrail.ts';
import {hovers} from './submarineTurn.ts';

/** Just enough of a page for the scene: boxes that contain each other, and events sent by hand. */
class Box extends EventTarget {
  style:Record<string,string>={};dataset:Record<string,string>={};textContent='';width=0;height=0;
  readonly attributes=new Set<string>();readonly parts=new Map<string,Box>();
  constructor(readonly parent:Box|null=null,readonly id?:string,readonly control=false){super();}
  querySelector(name:string){let part=this.parts.get(name);if(!part)this.parts.set(name,part=new Box(this));return part;}
  closest(name:string):Box|null{
    for(let at:Box|null=this;at;at=at.parent)if(name==='.react-flow__node'?at.id:name==='[data-submarine-control]'&&at.control){if(at.id)at.dataset.id=at.id;return at;}
    return null;
  }
  contains(other:Box|null){for(let at=other;at;at=at.parent)if(at===this)return true;return false;}
  getBoundingClientRect(){return {left:0,top:0,width:1200,height:800};}
  getContext(){return null;}
  setAttribute(name:string){this.attributes.add(name);}
  removeAttribute(name:string){this.attributes.delete(name);}
  toggleAttribute(name:string,on:boolean){on?this.attributes.add(name):this.attributes.delete(name);}
}
function page(t:TestContext,devicePixelRatio=2,calm=false){
  const heard:Record<string,((e:unknown)=>void)[]>={},frames:((now:number)=>void)[]=[];
  const listen=(where:string)=>({addEventListener:(type:string,fn:(e:unknown)=>void)=>{(heard[where+type]??=[]).push(fn);}});
  const restore:(()=>void)[]=[],globals={Element:Box,window:listen('window '),document:{documentElement:listen('page '),elementsFromPoint:()=>[]},
    matchMedia:()=>Object.assign(new EventTarget(),{matches:calm}),devicePixelRatio,
    requestAnimationFrame:(fn:(now:number)=>void)=>frames.push(fn),cancelAnimationFrame(){}};
  for(const [name,value] of Object.entries(globals)){
    const old=Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{value,configurable:true,writable:true});
    restore.push(()=>{old?Object.defineProperty(globalThis,name,old):Reflect.deleteProperty(globalThis,name);});
  }
  const board=new Box(),events:GuideEvent[]=[],same=(p:{x:number;y:number})=>({...p});
  const props={board:{current:board},toScreen:same,toFlow:same,phase:'idle',turn:1,agent:null,onStop(){},onGuide:(e:GuideEvent)=>{events.push(e);}} as unknown as SubmarineOverlayProps;
  const root=new Box(board),scene=createScene(root as unknown as HTMLElement,{current:props});
  t.after(()=>{scene.dispose();submarineLock.set('idle','');for(const undo of restore)undo();});
  let x=0;
  return {board,events,scene,label:root.querySelector('.sm-agent>b'),plain:root.querySelector('.sm-agent>.sm-flat'),
    /** Lets time pass at sixty pictures a second and reads how wide the flat pointer looks in each. */
    pass(from:number,ms:number){
      const across:number[]=[];
      for(let time=from;time<from+ms;time+=16){frames.splice(0).forEach(fn=>fn(time));across.push(+(root.querySelector('.sm-agent>.sm-flat').style.transform?.match(/scale\(1,(-?[\d.]+)\)/)?.[1]??1));}
      return across;
    },ring:root.querySelector('.sm-ring'),pointer:root.querySelector('.sm-agent').querySelector('canvas'),
    /** Runs the frame that is waiting. */
    draw(){frames.pop()?.(performance.now());},node:(id:string)=>new Box(board,id),
    move:(target:Box,time:number,more={})=>heard['window pointermove'].forEach(fn=>fn({target,timeStamp:time,clientX:x+=9,clientY:300,buttons:0,pointerType:'mouse',...more})),
    send:(name:string,time:number)=>heard[name].forEach(fn=>fn({timeStamp:time})),
    /** What typed words mean, with the same trail the session keeps. */
    meant(now:number){
      const trail=createTrail(samples=>hovers(samples,now));
      for(const e of events)if(e.kind==='move')trail.move({t:e.end,board:'b',node:e.nodeId,camera:1});
      return trail.typed(now).flatMap(p=>p.nodes);
    }};
}

const ways:Record<string,(p:ReturnType<typeof page>,time:number)=>void>={
  '보드 밖의 글 입력칸으로':(p,time)=>p.move(new Box(),time),
  '보드 위에 뜬 전용 패널로':(p,time)=>p.move(new Box(p.board,undefined,true),time),
  '창 밖으로':(p,time)=>p.send('page pointerleave',time),
  '다른 창으로':(p,time)=>p.send('window blur',time),
};
for(const [name,leave] of Object.entries(ways))test('A를 가리키고 B를 스쳐 '+name+' 가면 A가 대상이다',t=>{
  const p=page(t),a=p.node('A'),b=p.node('B');
  p.move(a,1000);p.move(a,1450);p.move(p.board,1500);p.move(b,1550);p.move(b,1600);
  leave(p,1650);
  assert.deepEqual(p.meant(9000),['A']);
  assert.equal(p.events.at(-1)!.nodeId,null);
  assert.equal(p.board.attributes.has('data-submarine-wand'),false);
  const count=p.events.length;
  leave(p,1700);
  assert.equal(p.events.length,count,'이미 나간 뒤에는 다시 알리지 않는다');
});

test('끌기를 시작하면 누르던 노드에 머문 것으로 세지 않는다',t=>{
  const p=page(t),a=p.node('A'),b=p.node('B');
  p.move(a,1000);p.move(a,1400);p.move(p.board,1500);p.move(b,1550);
  for(let time=1600;time<3000;time+=100)p.move(b,time,{buttons:1});
  p.move(p.board,3000);
  assert.deepEqual(p.meant(9000),['A']);
});

test('잠긴 동안에는 버튼을 누른 움직임도 지도로 읽는다',t=>{
  const p=page(t),b=p.node('B');
  submarineLock.set('working','held');
  for(let time=1000;time<1500;time+=50)p.move(b,time,{buttons:1});
  assert.deepEqual(p.meant(1500),['B']);
});

test('납작한 동그라미는 두 반지름으로 전하고 그린 모양 그대로 남긴다',t=>{
  const p=page(t);
  for(let i=0;i<=50;i++){const a=i/50*2.1*Math.PI;p.move(p.board,1000+i*16,{clientX:500+210*Math.cos(a),clientY:300+60*Math.sin(a)});}
  const found=p.events.find(e=>e.kind==='circle');
  assert.ok(found?.rx&&found.ry);
  assert.ok(Math.abs(found.rx-210)<14&&Math.abs(found.ry-60)<6,JSON.stringify(found));
  p.draw();
  assert.ok(Math.abs(parseFloat(p.ring.style.width)-2*found.rx)<.2&&Math.abs(parseFloat(p.ring.style.height)-2*found.ry)<.2,JSON.stringify(p.ring.style));
});

for(const ratio of [1,2,3])test('포인터의 화면 크기는 화면 배율 '+ratio+'에서도 같다',t=>{
  const {pointer}=page(t,ratio);
  assert.deepEqual([pointer.style.width,pointer.style.height],[agentBox+'px',agentBox+'px']);
  assert.ok(agentBox<=48);
});

const cue=(more:object)=>({at:{x:400,y:300},state:'moving',...more}) as AgentCue,card={x:300,y:200,width:120,height:60};

test('듣고 탐색하는 동안 장축으로 계속 돌고, 대상이 정해지면 정면에 앉아 머문다',t=>{
  const p=page(t),start=performance.now();
  p.scene.cue(cue({}),1);
  const seeking=p.pass(start,9000);
  assert.ok(Math.min(...seeking)<-.95&&Math.max(...seeking)>.95,'뒷면까지 돈다');
  assert.ok(seeking.filter((k,i)=>i&&k<0&&seeking[i-1]>=0).length>=2,'한 번 돌고 멈추지 않는다');
  for(const state of ['pointing','moving','paused','done']){
    p.scene.cue(cue({box:card,state}),1);
    if(state==='done')break;
    const settled=p.pass(start+9000,4000);
    assert.ok(settled.slice(-60).every(k=>k===1),state);
    p.scene.cue(cue({}),1);p.pass(start+13000,1000);
  }
});

test('새 대상으로 가는 동안에도 돌고, 도착하면 정면이다',t=>{
  const p=page(t),start=performance.now();
  p.scene.cue(cue({box:card,state:'pointing'}),1);
  p.pass(start,4000);
  p.scene.cue(cue({at:{x:900,y:600},box:card,state:'pointing'}),1);
  const flight=p.pass(performance.now(),4000);
  assert.ok(Math.min(...flight)<-.9,'한 바퀴 돈다');
  assert.ok(flight.slice(-60).every(k=>k===1));
});

test('동작 줄이기에서는 돌지 않는다',t=>{
  const p=page(t,2,true);
  p.scene.cue(cue({}),1);
  assert.ok(p.pass(performance.now(),6000).every(k=>k===1));
});

test('오래 그대로 두면 드문드문 돌며 쉰다',t=>{
  const p=page(t),start=performance.now();
  p.scene.cue(cue({}),1);
  p.pass(start,24_100);
  const later=p.pass(start+24_100,27_000),still=later.filter(k=>k===1).length/later.length;
  assert.ok(still>.35&&still<.85,String(still));
  assert.ok(Math.min(...later)<-.9);
});

test('language changes update the off-screen label without translating the board title',t=>{
  const previous=getAppLocale();
  t.after(()=>setAppLocale(previous));
  setAppLocale('ko');
  const p=page(t,2,true);
  const target={x:1400,y:100};
  p.scene.cue(cue({at:target,state:'pointing',label:'미리보기'}),1);
  p.draw();
  assert.equal(p.label.textContent,'미리보기 · 화면 밖');
  setAppLocale('ja');
  p.send('window anthill-language',0);
  p.draw();
  assert.equal(p.label.textContent,'미리보기 · 画面外');
  p.scene.cue(cue({at:target,state:'pointing',labelKey:'미리보기'}),1);
  p.draw();
  assert.equal(p.label.textContent,'プレビュー · 画面外');
});
