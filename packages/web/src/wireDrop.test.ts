/// <reference types="node" />
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {applyOps,edgePort,normalizeEdge,normalizeNode,type FlowDoc,type FlowNode} from '@aflow/core';
import {wireEdit} from './groupEdit.ts';
import {facing,wireChoices} from './wireDrop.ts';

const doc=(nodes:FlowNode[],edges:FlowDoc['edges']=[]):FlowDoc=>({flow:{id:'f',title:'',layout:'LR',rev:0,mode:'concept',brainstorm:true,arrange:'free',created_at:'',updated_at:''},nodes,edges});
const a=normalizeNode({id:'a',title:'출발'}),b=normalizeNode({id:'b',title:'도착',x:400});
const from=(nodeId:string,type:'source'|'target'='source',handleId:string|null=type==='source'?'out':'in')=>({fixed:{nodeId,handleId,type}});
function choices(...args:Parameters<typeof wireChoices>){const r=wireChoices(...args);if('error' in r)assert.fail(r.error);return r.choices;}

test('카드 아무 데나 놓아도 한 번에 이어지고, 입력에서 거꾸로 끌어도 방향은 맞다',()=>{
  const d=doc([a,b]);
  const [forward]=choices(d,from('a'),'b'),[back]=choices(d,from('b','target'),'a');
  for(const c of [forward,back])assert.deepEqual([c.connection.source,c.connection.target],['a','b']);
});
test('이미 이어진 짝이나 자기 자신에게는 잇지 않고 이유를 알린다',()=>{
  const d=doc([a,b],[normalizeEdge({id:'e',source:'a',target:'b'})]);
  assert.match((wireChoices(d,from('a'),'b') as {error:string}).error,/이미/);
  assert.match((wireChoices(d,from('a'),'a') as {error:string}).error,/같은 노드/);
});
test('입력이 여럿이면 고르게 하고 값 형식이 다른 입력은 제안하지 않는다',()=>{
  const out=normalizeNode({...a,outputs:[{id:'o',label:'결과',schema:{type:'string'}}]});
  const many=normalizeNode({...b,inputs:[{id:'x',label:'이름',schema:{type:'string'}},{id:'y',label:'개수',schema:{type:'number'}},{id:'z',label:''}]});
  assert.deepEqual(choices(doc([out,many]),from('a','source','o'),'b').map(c=>c.label),['이름','입력 3']);
});
test('접힌 그룹 뒤에 숨은 끝은 그대로 두고 잡은 끝만 옮긴다',()=>{
  const group=normalizeNode({id:'g',kind:'group',title:'폴더',collapsed:true}),inside={...a,group:'g'},c=normalizeNode({id:'c',title:'다른 곳',x:800});
  const d=doc([group,inside,b,c],[normalizeEdge({id:'e',source:'a',target:'b',label:'이름',bend:{x:3,y:4}})]);
  const old={id:'e',source:'g',sourceHandle:'out',target:'b',targetHandle:'in'};
  const [choice]=choices(d,{fixed:{nodeId:'g',handleId:'out',type:'source'},old},'c');
  const result=wireEdit(d,choice.connection,old);
  if(result.error!==undefined)assert.fail(result.error);
  const edge=applyOps(d,result.ops).edges[0];
  assert.deepEqual([edge.id,edge.source,edge.target,edge.label,edge.bend],['e','a','c','이름',{x:3,y:4}]);
});
const room=normalizeNode({id:'room',kind:'group',title:'바깥'}),kid=normalizeNode({id:'kid',kind:'group',title:'공장',group:'room',collapsed:true,inputs:[{id:'in',label:'입력 1'}]}),deep=normalizeNode({id:'deep',title:'안',group:'kid'});
const joined=(d:FlowDoc,origin:Parameters<typeof wireChoices>[1],id:string,socket?:string)=>{
  const [c]=choices(d,origin,id,socket),r=wireEdit(d,c.connection);
  if(r.error!==undefined)assert.fail(r.error);
  const next=applyOps(d,r.ops),e=next.edges.at(-1)!;
  return [e.source,edgePort(next,e,'source'),e.target,edgePort(next,e,'target')];
};
test('그룹 입력에서 안쪽 노드로 끌면 들어온 것이 안으로 이어지고, 출력에서 끌면 안에서 나온다',()=>{
  const d=doc([room,kid,deep,a]);
  for(const brainstorm of [true,false]){
    const board={...d,flow:{...d.flow,brainstorm}};
    assert.deepEqual(joined(board,from('room','target','in'),'kid','in'),['room',{id:'in',inner:true},'kid',{id:'in',inner:false}]);
    assert.deepEqual(joined(board,from('room','source','out'),'kid'),['kid',{id:'out',inner:false},'room',{id:'out',inner:true}]);
    assert.deepEqual(joined(board,from('kid','source','out'),'room','out'),['kid',{id:'out',inner:false},'room',{id:'out',inner:true}]);
    assert.deepEqual(joined(board,from('kid','target','in'),'room','in'),['room',{id:'in',inner:true},'kid',{id:'in',inner:false}]);
  }
  assert.deepEqual(joined(d,from('room','target','in'),'a'),['a',{id:'out',inner:false},'room',{id:'in',inner:false}]);
});
test('그룹 안 빈 곳에 놓은 선만 안쪽을 향한다',()=>{
  const d=doc([room,{...kid,collapsed:false},deep,a]),input=from('room','target','in').fixed;
  assert.deepEqual(facing(d,input,{floor:'room'}),{nodeId:'room',handleId:'inner:in',type:'source'});
  assert.equal(facing(d,input,{floor:null}),input);
  assert.equal(facing(d,from('kid','target','in').fixed,{floor:'room'}).type,'target');
  assert.equal(facing(d,from('a').fixed,{floor:'room'}).type,'source');
  const strict={...d,flow:{...d.flow,brainstorm:false}};
  assert.deepEqual([facing(d,input,{floor:'kid'}).type,facing(strict,input,{floor:'kid'}).type],['source','target']);
});
test('놓은 연결점이 분명하면 다시 묻지 않는다',()=>{
  const many=normalizeNode({...b,inputs:[{id:'x',label:'이름'},{id:'y',label:'개수'}]});
  assert.deepEqual(choices(doc([a,many]),from('a'),'b','y').map(c=>c.label),['개수']);
  assert.equal(choices(doc([a,many]),from('a'),'b','out').length,2);
});
