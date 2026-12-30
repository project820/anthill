/// <reference types="node" />
import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {Flow} from '@aflow/core';
import {groupBoards,returnView,validReturnPoints} from './boardNavigation.ts';

test('200개 프로젝트의 연결 키를 선형으로 읽고 순서와 미분류를 보존한다',()=>{
  let reads=0;
  const projects=Array.from({length:200},(_,i)=>({path:String(i),links:[{get flow_id(){reads++;return String(i);}, primary:true}],recap:[],activity:[]}));
  const flows=Array.from({length:201},(_,i)=>({id:String(i)} as Flow));
  const {boards,primary,unassigned}=groupBoards(projects,flows);
  assert.deepEqual(boards.get(projects[55]),[flows[55]]);
  assert.deepEqual(unassigned,[flows[200]]);
  assert.equal(primary.size,200);
  assert.ok(reads<=600);
});

test('규칙 보기와 작업 지도로 복귀하고 사라진 세션은 다시 선택하지 않는다',()=>{
  const p={path:'/test',links:[{flow_id:'f',primary:true}],activity:[
    {id:'s',harness:'codex' as const,event:'start',at:'',count:1,status:''}],recap:[]};
  for(const archive of [true,false]){
    const row={id:'f',view:{path:p.path,archive,session:'s'}};
    assert.ok(validReturnPoints([row]));
    assert.deepEqual(returnView(row,[p]),row.view);
    assert.equal(returnView(row,[]),null);
    assert.equal(returnView(row,[{...p,activity:[]}])?.session,undefined);
  }
});
