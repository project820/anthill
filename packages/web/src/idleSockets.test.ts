/// <reference types="node" />
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {readFileSync} from 'node:fs';
import {normalizeNode,normalizeEdge,type FlowDoc} from '@aflow/core';

// Node has no stylesheet loader. Exercise the same projection used in Canvas.
const hooks=registerHooks({load(url,context,next){
  return url.endsWith('.css')?{format:'module',shortCircuit:true,source:''}:next(url,context);
}});
const {idleSockets}=await import('./Canvas.tsx').finally(()=>hooks.deregister());

const nodes=[
  normalizeNode({id:'a',inputs:[],outputs:[]}),
  normalizeNode({id:'b'}),
  normalizeNode({id:'c',inputs:[{id:'in',label:'',required:true}],outputs:[{id:'custom',label:''}]}),
  normalizeNode({id:'g',kind:'group'}),
];
const edge=normalizeEdge({id:'e',source:'a',target:'b'});
const view={flow:{mode:'concept',brainstorm:true},nodes,edges:[edge]} as FlowDoc;
test('실제 선이 닿는 방향만 남기고 선언된 무명 포트는 보존한다',()=>{
  const before=JSON.stringify(view);
  const result=idleSockets(view,nodes);
  assert.deepEqual(result.get('a'),{input:true,output:false});
  assert.deepEqual(result.get('b'),{input:false,output:true});
  assert.deepEqual(result.get('c'),{input:false,output:false});
  assert.deepEqual(result.get('g'),{input:true,output:true});
  assert.equal(JSON.stringify(view),before);
});
test('접힌 노드와 화면에서 제외된 원본 선은 연결로 세지 않는다',()=>{
  const idle={input:true,output:true};
  assert.deepEqual(idleSockets(view,nodes.slice(0,1)).get('a'),idle);
  assert.deepEqual(idleSockets({...view,edges:[]},nodes).get('b'),idle);
  const reverse={...edge,id:'r',source:'b',target:'a',source_port:'out',target_port:'in'};
  assert.deepEqual(idleSockets({...view,edges:[edge,reverse]},nodes).get('a'),{input:false,output:false});
});
test('입력만 선언한 경우와 실제 양방향 연결이 생겼다 사라지는 경우를 구분한다',()=>{
  const declared=normalizeNode({id:'a',inputs:[{id:'in',label:''}]});
  const empty={...view,nodes:[declared,nodes[1]],edges:[]};
  assert.deepEqual(idleSockets(empty,empty.nodes).get('a'),{input:false,output:true});
  const loop={...edge,source:'b',target:'b'};
  assert.deepEqual(idleSockets({...view,edges:[loop]},nodes).get('b'),{input:false,output:false});
  assert.deepEqual(idleSockets(empty,empty.nodes).get('b'),{input:true,output:true});
});
test('추가 버튼이 남긴 이름 없는 연결점은 선언이 없는 것과 같게 본다',()=>{
  const left=normalizeNode({id:'a',inputs:[{id:'in',label:'입력 1'}],outputs:[{id:'out',label:'출력 1',description:'설명'}]});
  assert.deepEqual(idleSockets({...view,nodes:[left],edges:[]},[left]).get('a'),{input:true,output:false});
});
test('그룹 안쪽 선은 입력에서 나가고 출력으로 들어온다',()=>{
  const inside=normalizeNode({id:'k',group:'g'}),group=nodes[3];
  const run=(source:string,target:string)=>idleSockets({...view,nodes:[group,inside],edges:[normalizeEdge({id:'i',source,target})]},[group,inside]).get('g');
  assert.deepEqual(run('g','k'),{input:false,output:true});
  assert.deepEqual(run('k','g'),{input:true,output:false});
});
test('측정과 클릭을 유지하고 포커스, 터치, 연결 중에는 화살표를 표시한다',()=>{
  const css=readFileSync(new URL('./idleSockets.css',import.meta.url),'utf8');
  assert.match(css,/opacity:\s*0/);
  assert.doesNotMatch(css,/display:|visibility:|pointer-events:/);
  for(const state of [':hover',':focus-within',':active','.is-selected','.connectingfrom','.connectingto','.clickconnecting','.idle-socket-glyph path']){
    assert.ok(css.includes(state),state);
  }
});
