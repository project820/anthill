/// <reference types="node" />
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {SERVER,type MachineView,type MachinesReply} from '@aflow/core';
import {arrived,formOf,keeperOf,placeMap,placeText,runsAt} from './places.ts';

const server:MachineView={id:SERVER,server:true,name:'서재 미니',form:'desktop',online:true,boards:3};
const laptop:MachineView={id:'m1',name:'작업용 노트북',form:'laptop',online:true,boards:1};
const reply=(set:Partial<MachinesReply>={}):MachinesReply=>({machines:[server,laptop],boards:{far:'m1'},...set});

test('컴퓨터가 하나면 보드마다 위치를 붙이지 않고, 보관하는 곳만 말한다',()=>{
  const alone=reply({machines:[server],boards:{}});
  assert.equal(runsAt(alone,'any'),undefined);
  assert.equal(runsAt(undefined,'any'),undefined);
  assert.equal(keeperOf(alone)!.name,'서재 미니');
  assert.equal(keeperOf(undefined),undefined);
  assert.equal(keeperOf({...alone,here:SERVER})!.name,'이 Mac');
});

test('보드가 도는 곳은 지금 보는 기기인지, 꺼져 있는지까지 글자로 구분된다',()=>{
  assert.equal(placeText(runsAt(reply(),'far')!),'작업용 노트북에서 실행');
  assert.equal(placeText(runsAt(reply({here:'m1'}),'far')!),'이 Mac에서 실행');
  assert.equal(placeText(runsAt(reply({here:'m1'}),'near')!),'서재 미니에서 실행');
  assert.equal(placeText(runsAt(reply({machines:[server,{...laptop,online:false}]}),'far')!),'작업용 노트북에서 실행 · 꺼짐');
  assert.equal(placeText(runsAt(reply({machines:[server,{...laptop,problem:'버전이 다릅니다.'}]}),'far')!),'작업용 노트북에서 실행 · 문제');
  // A Mac that left the list a moment ago.
  assert.equal(runsAt(reply({boards:{far:'gone'}}),'far'),undefined);
  // Nobody sits at a cloud server.
  assert.equal(keeperOf(reply({machines:[{...server,form:'cloud'}],here:SERVER}))!.here,false);
});

test('모양을 알려 주지 않은 Mac은 이름으로 짐작한다',()=>{
  assert.equal(formOf({name:'Sample MacBook Pro'}),'laptop');
  assert.equal(formOf({name:'Sample-Mac-mini'}),'desktop');
  assert.equal(formOf({name:'MacBook',form:'cloud'}),'cloud');
});

test('새 Mac과 다시 켜진 Mac만 연결된 것으로 알린다',()=>{
  const came={...laptop,id:'m2'};
  assert.equal(arrived([server,laptop],[server,laptop]),undefined);
  assert.equal(arrived([server,laptop],[server,laptop,{...came,online:false}]),undefined);
  assert.equal(arrived([server,laptop],[server,laptop,came])?.id,'m2');
  assert.equal(arrived([server,{...laptop,online:false}],[server,laptop])?.id,'m1');
});

test('Mac이 늘거나 창이 좁아져도 카드가 겹치거나 밖으로 나가지 않는다',()=>{
  for(const width of [210,244,270,340,459,460,520,700])for(let count=0;count<=7;count++){
    const {spots,keeper,card,height}=placeMap(count,width);
    const boxes=[{...keeper,height:100},...spots.map(s=>({x:s.x,y:s.y,width:card,height:84}))];
    assert.equal(spots.length,count);
    boxes.forEach((a,i)=>{
      const where=[width,count,i].join('/');
      assert.ok(a.x-a.width/2>=-.1&&a.x+a.width/2<=width+.1&&a.y-a.height/2>=0&&a.y+a.height/2<=height,where);
      for(const b of boxes.slice(i+1))assert.ok(Math.abs(a.x-b.x)>=(a.width+b.width)/2||Math.abs(a.y-b.y)>=(a.height+b.height)/2,where);
    });
  }
});
