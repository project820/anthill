/// <reference types="node" />
import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {BrainTurn} from '@aflow/core';
import {boardSource,stageFor,structureFor,turnsAt} from './unifiedPlan.ts';

const parts=['자료 올리기','시안 만들기','시안 고치기'].map((title,i)=>({title,quote:title,mark:'none',comment:'',nodeId:'n'+i,edgeId:'e'+i,parent:-1}));
const source={id:'src',targetId:'root',status:'done',text:parts.map(p=>p.quote).join('\n'),structure:true,outline:{title:'시험',parts},
graph:{steps:[{actor:'나',title:'요청',parts:[0,1]},{actor:'작가',title:'완성',parts:[1,2]}],links:[{from:0,to:1,basis:1,label:'보내기'}]}} as BrainTurn;
const turns=[source];
test('되돌린 원문은 보드의 출처로 선택하지 않는다',()=>{
 assert.equal(boardSource([{...source,outline:{...source.outline!,undone:true}}]),undefined);
});
test('하나의 원문 노드를 공유하는 단계와 선의 대화를 구분한다',()=>{
 const current=boardSource(turns)!;
 const a=stageFor(current,'n1',0),b=stageFor(current,'n1',1),link=stageFor(current,'n1',undefined,0);
 assert.deepEqual(link,{turnId:'src',step:0,link:0});assert.notDeepEqual(a,b);
 assert.equal(stageFor(current,'n2',0),undefined);
 const qs=[a,b,link].map((stage,i)=>({id:'q'+i,targetId:'n1',status:'done',stage} as BrainTurn));
 assert.equal(turnsAt(qs,'n1',undefined,a)?.id,'q0');
 assert.equal(turnsAt(qs,'n1',undefined,link)?.id,'q2');
 assert.equal(turnsAt(qs,'n1',undefined),undefined);
});

test('선택한 단계에 긴 문장을 입력해도 단계가 유지된다',()=>{
 assert.equal(structureFor(true,false,undefined,true),false);
 assert.equal(structureFor(true,true,true,true),false);
 assert.equal(structureFor(false,false,undefined,true),true);
});

test('원문에서 분리된 항목은 이전 그래프를 유지하고 대화 근거로 재사용하지 않는다',()=>{
 const t=structuredClone(source);t.previousGraph=t.graph;t.graph=undefined;
 t.outline!.parts[0].detached=true;
 const archived=boardSource([t])!;
 assert.ok(archived.older);
 assert.deepEqual(archived.groups,source.graph);
 assert.equal(stageFor(archived,'n0',0),undefined);
 assert.ok(t.outline!.parts[0].detached);
});
