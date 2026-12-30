/// <reference types="node" />
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {firstTab,keepTab,workspaceTabs} from './workspaceTabs.ts';
import {boardAcceptsInput} from './canvasKeys.ts';

test('모든 보드에 AI와 실행 탭이 함께 있고, 초대 편집자는 속성, 모양, 대화만 쓴다',()=>{
  assert.deepEqual(workspaceTabs('runs',true).tabs.map(t=>t.id),['runs','brain','properties','style','threads','chat']);
  for(const id of ['runs','brain'] as const){
    assert.equal(workspaceTabs(id).tab,id);
    assert.equal(workspaceTabs(id,true,true).tab,'properties');
  }
});
test('처음에는 실행 탭에서 시작하고, 직접 고른 AI와 실행 탭만 다음 보드에서 이어진다',t=>{
  const saved=new Map<string,string>(),before=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:(k:string)=>saved.get(k)??null,setItem:(k:string,v:string)=>saved.set(k,v)}});
  t.after(()=>{if(before)Object.defineProperty(globalThis,'localStorage',before);else delete (globalThis as {localStorage?:unknown}).localStorage;});
  assert.equal(firstTab(),'runs');
  keepTab('brain');assert.equal(firstTab(),'brain');
  keepTab('style');assert.equal(firstTab(),'brain');
  keepTab('runs');assert.equal(firstTab(),'runs');
});
test('운영 규칙과 작업 지도 뒤의 편집기는 전역 키 입력을 받지 않는다',()=>{
  let state='';
  const root={closest:(selector:string)=>state&&selector.includes(state)?{}:null} as Pick<Element,'closest'>;
  assert.equal(boardAcceptsInput(null),false);
  for(state of ['[hidden]','[inert]',''])assert.equal(boardAcceptsInput(root),!state);
});
