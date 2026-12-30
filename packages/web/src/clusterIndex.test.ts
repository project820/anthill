/// <reference types="node" />
import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {BrainGraph,BrainTurn,MappedPart} from '@aflow/core';
import {clusterIndex} from './clusterIndex.ts';
import {indexedSource} from './moduleIndex.ts';
import {issueOwners} from './brainGraph.ts';

function source(text:string,rows:[string,string,MappedPart['mark']?][]):BrainTurn{
  const parts=rows.map(([title,quote,mark='none'],i)=>({
    title,quote,mark,nodeId:'n'+i,edgeId:'e'+i,parent:-1,comment:'',
  }));
  return {text,outline:{title:'합성',parts,appliedRev:1}} as BrainTurn;
}
function graph(...rows:[string,number[],string?][]):BrainGraph{
  return {steps:rows.map(([title,parts,actor=''])=>({title,parts,actor})),links:[]};
}

test('분기와 순환에서 여러 단계가 참조하는 모듈도 한 곳에만 펼친다',()=>{
  const turn=source('■ 채집\r\n- 🌿 새싹\r\n  - 위치 기록\r\n■ 운반\n- 냉장 유지\n■ 보관\n- 선반 정리',[
    ['이동','냉장 유지'],['채집','위치 기록'],['저장','선반 정리'],
  ]);
  const flow=graph(['채집',[1,0,0]],['운반',[0,1,2]],['보관',[2,0]]);
  flow.links=[[0,1],[0,2],[2,0]].map(([from,to])=>({from,to,basis:0,label:''}));
  const before=structuredClone({turn,flow});
  const result=clusterIndex(turn,flow);
  assert.deepEqual(result.modules,indexedSource(turn.text,turn.outline!.parts));
  assert.deepEqual(result.partOwners,[1,0,2]);
  assert.deepEqual(result.moduleOwners,[0,1,2]);
  assert.deepEqual(result.related,[[0,1],[0,1,2],[1,2]]);
  assert.deepEqual({turn,flow},before);
});

test('제목과 주체, 인용문을 대조하고 단서가 없으면 단계의 근거를 따른다',()=>{
  const turn=source('밤에는 접는다\n바늘을 꺼낸다\n오전만 가능',[
    ['시간','밤에는 접는다'],['재봉사','바늘을 꺼낸다'],['예외','오전만 가능'],
  ]);
  const result=clusterIndex(turn,graph(['준비',[0,1,2]],['접는다',[0,1],'재봉사']));
  assert.deepEqual(result.partOwners,[1,1,0]);
  assert.deepEqual(result.moduleOwners,[1,1,0]);
  assert.deepEqual(result.related,[[0,1,2],[0,1]]);
});

test('한 모듈의 서로 다른 근거는 각각 참조하고 쟁점은 기존 위치를 따른다',()=>{
  const turn=source('■ 준비\n- 수량 확인\n- 도구 확인\n■ 종료\n- 상자 닫기',[
    ['수량','수량 확인','risk'],['도구','도구 확인','question'],['닫기','상자 닫기','discussion'],
  ]);
  const flow=graph(['준비',[0,1]],['수량',[0,2]],['종료',[2]]);
  const parts=turn.outline!.parts,slots=issueOwners(flow,parts);
  const result=clusterIndex(turn,flow);
  assert.deepEqual(result.partOwners,parts.map(p=>slots.findIndex(row=>row.includes(p))));
  assert.deepEqual(result.moduleOwners,[0,2]);
  assert.deepEqual(result.related,[[0],[0,1],[1]]);
});

test('중복 위치와 누락, 분리된 인용으로 원문 위치를 추정하지 않는다',()=>{
  const turn=source('■ 동쪽\n- 반복\n■ 서쪽\n- 반복\n■ 북쪽\n- 사과\n■ 남쪽\n- 배추',[
    ['가변','반복'],['예외','누락'],['검사','사과'],['기타','배추'],
  ]);
  turn.outline!.parts[2].detached=true;
  const flow=graph(['검사',[-1,0,0,1,2,3.5,4]]);
  const result=clusterIndex(turn,flow);
  assert.deepEqual(result.moduleOwners,[-1,-1,-1,-1]);
  assert.deepEqual(result.partOwners,[0,0,-1,-1]);
  assert.deepEqual(result.related,[[]]);
});

test('미참조 항목은 명확히 일치할 때만 연결하고 빈 흐름은 공통으로 남긴다',()=>{
  const turn=source('■ 색상 추출\n- 농도 선택\n■ 기록\n- 배경 선택\n■ 출력',[
    ['색상 추출','농도 선택'],['기록','배경 선택'],
  ]);
  const flow=graph(['색상 추출',[]],['기록 시작',[]],['기록 종료',[]],['출력',[]]);
  const result=clusterIndex(turn,flow);
  assert.deepEqual(result.partOwners,[0,-1]);
  assert.deepEqual(result.moduleOwners,[0,-1,3]);
  assert.deepEqual(result.related,[[0],[],[],[2]]);
  assert.deepEqual(clusterIndex(turn,graph()).moduleOwners,[-1,-1,-1]);
  assert.deepEqual(clusterIndex({text:''} as BrainTurn,flow).related,[[],[],[],[]]);
});

test('긴 인용 하나가 여러 모듈에 걸치면 각 표제에 맞춰 따로 배정한다',()=>{
  const text='■ 전처리\n- 기본 조건\n■ 촬영\n- 조리개\n■ 인화\n- 용지';
  const turn=source(text,[['세부 조건',text]]);
  const flow=graph(['촬영',[0]],['인화',[0]],['전처리',[0]]);
  const result=clusterIndex(turn,flow);
  assert.deepEqual(result.moduleOwners,[2,0,1]);
  assert.deepEqual(result.related,[[0,1,2],[0,1,2],[0,1,2]]);
});

test('둘 이상의 파트가 같은 원문 범위를 인용해도 모듈을 잘못 귀속하지 않는다',()=>{
  const turn=source('■ 장비\n- 수건 두 장',[['수량','수건 두 장'],['필수','수건 두 장']]);
  const result=clusterIndex(turn,graph(['물품 목록',[0]],['준비 단계',[1]]));
  assert.deepEqual(result.partOwners,[0,1]);
  assert.deepEqual(result.moduleOwners,[-1]);
  assert.deepEqual(result.related,[[],[]]);
});
