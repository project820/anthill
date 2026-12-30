/// <reference types="node" />
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {normalizeNode,type BrainGraph,type BrainTurn,type FlowDoc} from '@aflow/core';
import {boardSource} from './unifiedPlan.ts';
import {partUsage} from './partUsage.ts';

function sample(){
  const settings=['- 크기: 대 / 중 / 소','  • 형태：원 ／ 사각','3. 방향: 왼쪽 / 오른쪽',
    '재질: 종이 / 천','농도: PRIVATE_VALUE / 보통','크기: 대 / 중','주소: https://a / https://b'].join('\r\n');
  const parts=[settings,'공유 기준','기본 설명','경로: a/b','기한: 3/4'].map((quote,i)=>({
    nodeId:'n'+i,edgeId:'e'+i,title:'항목'+i,mark:'none' as const,comment:'',quote,parent:i===1?0:-1,
  }));
  const source={id:'original',targetId:'root',status:'done',text:parts.map(p=>p.quote).join('\n')+'\n외부: 위 / 아래',
    outline:{title:'합성',parts,appliedRev:1}} as BrainTurn;
  const graph:BrainGraph={steps:[
    {title:'시작',actor:'담당',parts:[0,0,1,-1,1.5,99]},
    {title:'완료',actor:'담당',parts:[0,1,2]},
  ],links:[{from:0,to:1,basis:4,label:'보내기'}]};
  const plan={...source,id:'latest',sourceTurn:source.id,outline:undefined,graph};
  const doc={nodes:['root','other',...parts.map(p=>p.nodeId)].map(id=>normalizeNode({id})),
    edges:parts.map(p=>({id:p.edgeId,source:parts[p.parent]?.nodeId??'root',target:p.nodeId,label:''}))} as FlowDoc;
  return {source,plan,doc,board:boardSource([source,plan])!};
}
const ref=(from:string,to:string,turnId='latest')=>({turnId,from,to});

test('인용에 있는 선택지 다섯 필드만 원문 순서로 반환하고 설정 분류를 우선한다',()=>{
  const {board,doc}=sample(),refs=[ref('n0','n2')];
  const before=structuredClone({board,doc,refs});
  const usage=partUsage(board,doc,refs);
  assert.deepEqual(usage.get('n0'),{kind:'settings',fields:['크기','형태','방향','재질','농도'],
    steps:[0,1],readers:['n2'],links:0});
  assert.deepEqual(usage.get('n1'),{kind:'shared',steps:[0,1],fields:[],readers:[],links:0});
  assert.deepEqual(usage.get('n4'),{kind:'source',steps:[],fields:[],readers:[],links:0});
  assert.doesNotMatch(JSON.stringify([...usage]),/PRIVATE_VALUE|외부|https/);
  assert.deepEqual({board,doc,refs},before);
});

test('현재 관계도에서 원본을 직접 읽는 항목만 한 번씩 센다',()=>{
  const {board,doc}=sample();
  const usage=partUsage(board,doc,[ref('n2','n3'),ref('n2','n3'),ref('n2','n2'),ref('n2','other'),
    ref('n2','missing'),ref('n2','n0','original'),ref('n3','n4')]);
  assert.deepEqual(usage.get('n2'),{kind:'shared',fields:[],steps:[1],readers:['n3'],links:0});
  assert.deepEqual(usage.get('n3')?.readers,['n4']);
  assert.deepEqual(usage.get('n4')?.readers,[]);
  assert.deepEqual([...usage.keys()],['n0','n1','n2','n3','n4']);
});

test('목차 연결과 삭제된 대상을 제외하고 실제 선 번호별로 양쪽에 한 번씩 센다',()=>{
  const {board,doc}=sample();
  const edge={id:'u',source:'other',target:'n3',label:''};
  doc.edges.push(edge,{...edge},{...edge,id:'v',source:'n3',target:'n4'},{...edge,id:'w',source:'deleted'});
  const usage=partUsage(board,doc);
  assert.deepEqual(usage.get('n3'),{kind:'connected',steps:[],fields:[],readers:[],links:2});
  assert.equal(usage.get('n4')?.links,1);
  assert.equal(usage.get('n0')?.links,0);
  assert.equal(usage.get('n1')?.links,0);
});

test('이전 관계도와 자동 목차, 무효화된 계획에서는 단계와 독자 정보를 재사용하지 않는다',()=>{
  const {source,plan,doc}=sample();
  const old={...plan,previousGraph:plan.graph,graph:undefined};
  for(const board of [boardSource([source,old])!,boardSource([source])!,boardSource([source,plan])!]){
    if(board.plan)board.plan.status='stale';
    const usage=partUsage(board,doc,[ref('n1','n2')]);
    assert.deepEqual(usage.get('n1'),{kind:'source',steps:[],fields:[],readers:[],links:0});
    assert.equal(usage.get('n0')?.fields.length,5);
  }
});

test('분리된 원문과 삭제된 노드에 사용처를 붙이지 않고 남은 사용자 선은 보존한다',()=>{
  const {board,doc}=sample();
  board.parts[0].detached=true;
  doc.nodes=doc.nodes.filter(n=>n.id!=='n4');
  doc.edges.push({id:'u',source:'n0',target:'other',label:''});
  const usage=partUsage(board,doc,[ref('n0','n2'),ref('n1','n2')]);
  assert.deepEqual(usage.get('n0'),{kind:'connected',fields:[],steps:[],readers:[],links:1});
  assert.deepEqual(usage.get('n1')?.steps,[]);
  assert.deepEqual(usage.get('n1')?.readers,[]);
  assert.ok(!usage.has('n4'));
});

test('다시 만든 계획의 원문이 달라졌거나 철회된 경우 현재 사용처를 표시하지 않는다',()=>{
  const {board,doc,plan,source}=sample();
  plan.text='이전 원문';
  const usage=partUsage(board,doc,[ref('n1','n2')]);
  assert.deepEqual(usage.get('n1')?.steps,[]);
  assert.deepEqual(usage.get('n1')?.readers,[]);
  source.outline!.undone=true;
  assert.equal(partUsage(board,doc).size,0);
});

test('원문 밖의 선택지와 중복 노드 번호는 설정으로 집계하지 않는다',()=>{
  const {board,doc}=sample();
  board.parts[3].quote='위조: 첫째 / 둘째';
  board.parts[4].nodeId='n0';
  const usage=partUsage(board,doc);
  assert.deepEqual(usage.get('n0')?.fields,[]);
  assert.deepEqual(usage.get('n3')?.fields,[]);
  assert.ok(!usage.has('n4'));
});

import {usageLabel} from './partUsage.ts';
test('설정 항목의 수와 단계 사용처 및 별도 노드 참조를 구분한다',()=>{
  const {board,doc}=sample();
  const data=partUsage(board,doc,[ref('n0','n2')]);
  assert.equal(usageLabel(data.get('n0')),'설정 5개 · 사용처 2곳 · 참조 1곳');
  assert.equal(usageLabel(data.get('n1')),'공유 자료 · 사용처 2곳');
  assert.equal(usageLabel(data.get('n2')),'단계 근거 · 사용처 1곳');
  assert.equal(usageLabel(data.get('n3')),'원문 항목');
  assert.equal(usageLabel(undefined),undefined);
});
