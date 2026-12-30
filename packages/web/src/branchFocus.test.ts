/// <reference types="node" />
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {edgeFocus,flowPalette} from './branchFocus.ts';

test('다른 노드를 가리켜도 클릭한 노드와 선택한 선의 강조를 잃지 않는다',()=>{
 const edge={id:'a→b',source:'a',target:'b'};
 assert.ok(edgeFocus(edge,{type:'node',id:'a'},[]));
 assert.ok(edgeFocus(edge,{type:'node',id:'b'},[]));
 assert.ok(edgeFocus(edge,{type:'edge',id:'a→b'},[]));
 assert.ok(!edgeFocus(edge,{type:'node',id:'c'},[]));
 assert.ok(edgeFocus(edge,null,['b','c']));
});

test('밝은 화면과 어두운 화면 모두 일반은 파란 계열, 선택은 분홍 계열이다',()=>{
 for(const dark of [true,false]){
  const colors=flowPalette(dark);
  for(const key of ['--flow-active','--run-active'] as const){
    const [r,g,b]=colors[key].slice(1).match(/../g)!.map(x=>parseInt(x,16));
    assert.ok(r>g*2&&r>b&&b>g);
  }
  for(const key of ['--flow-triangle','--run-triangle'] as const){
    const [r,g,b]=colors[key].slice(1).match(/../g)!.map(x=>parseInt(x,16));
    assert.ok(b>r*2&&b>g);
  }
 }
});
