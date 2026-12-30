import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {Flow} from '@aflow/core';
import {shelve,touched} from './shelf.ts';

const flow=(id:string)=>({id,title:id,layout:'TB',rev:0,created_at:'',updated_at:''}) as Flow;
test('보드를 프로젝트별로 나누고, 없어진 프로젝트와 보드는 조용히 뺀다',()=>{
  const {boards,loose,pinned}=shelve(['a','b','c','d'].map(flow),{projects:[{id:'p',name:'게임'},{id:'q',name:'여행'}],boards:{a:'p',b:'gone',c:'p',z:'p'},pinned:['c','z']},new Set(['d']));
  assert.deepEqual([...boards].map(([id,list])=>[id,list.map(f=>f.id)]),[['p',['a','c']],['q',[]]]);
  assert.deepEqual(loose.map(f=>f.id),['b']);
  assert.deepEqual(pinned.map(f=>f.id),['c']);
});
test('고친 때를 목록에 맞게 짧게 쓴다',()=>{
  const now=new Date(2026,11,22,15,0),at=(...args:[number,number,number,number,number])=>touched(new Date(...args).toISOString(),now);
  assert.equal(at(2026,11,22,14,58),'2분 전');
  assert.equal(at(2026,11,22,9,5),'09:05');
  assert.equal(at(2026,11,21,23,59),'어제');
  assert.equal(at(2026,11,20,1,0),'2일 전');
  assert.equal(at(2026,11,18,1,0),'4일 전');
  assert.equal(at(2026,10,2,1,0),'11. 2.');
  assert.equal(at(2025,10,2,1,0),'2025. 11. 2.');
});
