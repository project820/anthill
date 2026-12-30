/// <reference types="node" />
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {type BrainGraph,type BrainTurn} from '@aflow/core';
import {graphLayout,issueOwners} from './brainGraph.ts';

const sample=(count:number):BrainGraph=>({
  steps:Array.from({length:count},(_,i)=>({actor:'담당자',title:'단계'+i,parts:[i]})),
  links:Array.from({length:count-1},(_,from)=>({from,to:from+1,label:'다음으로',basis:from})),
});
function turn(id='a'){
  return {id,targetId:'root',status:'done',outline:{parts:[0,1,2].map(n=>({nodeId:'n'+n,mark:n===1?'discussion':'none'}))}} as BrainTurn;
}
for(const direction of ['TB','LR'] as const)for(const count of [2,3,4,5,6,7,8]){
 test(direction+' '+count+'단계 · 순환과 분기에서 모든 표제가 노드와 겹치지 않는다',()=>{
  const graph=sample(count);
  graph.links.push({from:count-1,to:0,label:'재시도',basis:1});
  if(count>2)graph.links.push({from:0,to:count-1,label:'건너뛰기',basis:0});
  if(count>4)graph.links.push({from:count-2,to:1,label:'다시 선택',basis:1});
  const {nodes,paths,width,height}=graphLayout(graph,direction);
  assert.equal(paths.length,graph.links.length);
  assert.equal(nodes.length,count);
  for(const [i,line] of paths.entries()){
   assert.ok(line.x>=50&&line.x<=width-50&&line.y>=14&&line.y<=height-14);
   assert.ok(!line.d.includes('NaN'));
   for(const box of nodes)assert.ok(Math.abs(box.x-line.x)>box.w/2+50||Math.abs(box.y-line.y)>box.h/2+14);
   for(const other of paths.slice(0,i))assert.ok(Math.abs(other.x-line.x)>100||Math.abs(other.y-line.y)>28);
  }
  if(direction==='LR')assert.ok(nodes[1].x>nodes[0].x);else assert.ok(nodes[1].y>nodes[0].y);
 });
}


test('여러 단계가 같은 쟁점을 참조해도 한 번만 표시하고 다른 종류가 가려지지 않는다',()=>{
 const parts=turn().outline!.parts;
 parts[0].mark='risk';parts[2].mark='question';
 const graph=sample(3);
 graph.steps[0].parts=[0,1];graph.steps[1].parts=[0,2];graph.steps[2].parts=[2];
 const slots=issueOwners(graph,parts);
 assert.deepEqual(slots.map(set=>set.map(p=>p.mark)),[['discussion'],['risk'],['question']]);
});

for(const dir of ['LR','TB'] as const)test(dir+' 두 개의 순환이 한 행에서 돌아와도 선의 이름은 고유한 자리에 둔다',()=>{
  const graph=sample(4);
  for(const [from,to] of [[0,3],[3,0],[2,1]])graph.links.push({from,to,label:'돌아간다',basis:0});
  const {paths}=graphLayout(graph,dir);
  for(const [i,line] of paths.entries())for(const other of paths.slice(0,i))
    assert.ok(Math.abs(other.x-line.x)>106||Math.abs(other.y-line.y)>56);
});

test('긴 노드가 있으면 글자 공간을 확보하고 짧은 보드의 기존 크기를 유지한다',()=>{
 const example=sample(4);
 example.steps[2].title='단계'.repeat(20);
 const box=graphLayout(example,'TB').nodes[2];
 assert.ok(box.w>=254&&box.h>=130);
 assert.equal(graphLayout(sample(2),'LR').nodes[0].w,186);
});
