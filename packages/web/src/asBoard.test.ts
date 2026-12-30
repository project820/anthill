import {test} from 'node:test';
import assert from 'node:assert/strict';
import {applyOps,normalizeEdge,normalizeNode,type FlowDoc} from '@aflow/core';
import {asBoard,renewal} from './asBoard.ts';
import {boxes,readPlaces} from './diagram.ts';

const old:FlowDoc={flow:{id:'f',title:'예전 보드',layout:'LR',rev:7,created_at:'',updated_at:'',mode:'agentic'},
  nodes:[normalizeNode({id:'s',kind:'start'}),normalizeNode({id:'g',kind:'group',title:'묶음',inputs:[{id:'i1',label:'입력 1'},{id:'i2',label:'입력 2'}],outputs:[{id:'o',label:'출력 1'}]}),
    normalizeNode({id:'a',kind:'agent',agent:'codex',group:'g'}),normalizeNode({id:'b',kind:'agent',agent:'codex',group:'g'}),normalizeNode({id:'e',kind:'end'})],
  edges:[['s','g',{target_port:'i1'}],['s','g',{target_port:'i2'}],['g','a',{source_port:'i1'}],['g','b',{source_port:'i2'}],['a','g',{target_port:'o'}],['b','g',{target_port:'o'}],['g','e',{source_port:'o'}]]
    .map(([source,target,set],i)=>normalizeEdge({id:'e'+i,source:source as string,target:target as string,...set as object}))};

test('예전 실행 보드는 연결점과 선을 그대로 두고 같은 자리로 열린다',()=>{
  const shown=asBoard(old);
  assert.deepEqual([shown.flow.mode,shown.flow.brainstorm,shown.flow.arrange],['concept',true,'free']);
  assert.deepEqual(shown.nodes.map(n=>[n.id,n.kind,n.group,n.inputs,n.outputs]),old.nodes.map(n=>[n.id,n.kind,n.group,n.inputs,n.outputs]));
  assert.deepEqual(shown.edges,old.edges);
  assert.deepEqual([...boxes(shown)],[...boxes(readPlaces(old).doc)]);
  // Saving it once is enough, and opening it again changes nothing.
  const saved=applyOps(old,renewal(old));
  assert.deepEqual(saved,shown);
  assert.equal(asBoard(saved),saved);
  assert.deepEqual([renewal(saved),readPlaces(saved).ops],[[],[]]);
});
