/// <reference types="node" />
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizeNode,type BrainTurn} from '@aflow/core';
import {requestFor,brainAnchor} from './brainInput.ts';

test('재시도는 같은 요청으로 보내고 다른 대상과 대화 방식은 분리한다',()=>{
  const row=requestFor('',true,'A','첫 가지','explore');
  const saved=JSON.stringify(row);
  assert.deepEqual(requestFor(saved,true,'A','첫 가지 ','challenge'),row);
  assert.notEqual(requestFor(saved,true,'B','첫 가지','explore').requestId,row.requestId);
  assert.notEqual(requestFor(saved,false,'A','첫 가지','explore').requestId,row.requestId);
  const asked=JSON.stringify(requestFor('',false,'A','하나','explore'));
  assert.notEqual(JSON.stringify(requestFor(asked,false,'A','하나','challenge')),asked);
});

test('빈 곳과 선을 선택하면 이전 대상이나 첫 노드에 붙이지 않는다',()=>{
  const nodes=['a','b'].map(id=>normalizeNode({id}));
  assert.equal(brainAnchor(nodes,{type:'node',id:'b'})?.id,'b');
  for(const item of [null,{type:'edge',id:'b'} as const,{type:'node',id:'no'} as const])
    assert.equal(brainAnchor(nodes,item),undefined);
});

test('배치 변경은 첫 생각 작성을 방해하지 않고 직접 쓴 본문과 제목은 보존한다',async()=>{
  const {emptyBrain}=await import('@aflow/core');
  const n=normalizeNode({id:'one',title:'첫 생각'});
  const doc={nodes:[n],edges:[],flow:{id:'f',title:'첫 생각',mode:'concept' as const,brainstorm:true,layout:'TB' as const,created_at:'',updated_at:'',rev:12}};
  assert.equal(emptyBrain(doc,n,[]),true);
  assert.equal(emptyBrain(doc,{...n,body:'직접 쓴 설명'},[]),false);
  assert.equal(emptyBrain({...doc,flow:{...doc.flow,title:'우리 주제'}},n,[]),false);
});
