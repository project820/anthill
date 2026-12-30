/// <reference types="node" />
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {brainRequest,defaultBrain,normalizeNode,type BrainTurn,type MappedPart} from '@aflow/core';
import {hasStructure,discussionIndex,nextIssue,turnLabel} from './brainDiscussion.ts';
import {requestFor} from './brainInput.ts';

test('짧은 아이디어와 이미 정리한 여러 문장 및 목록을 구별한다',()=>{
  assert.equal(hasStructure('주말에 작은 빵집을 열고 싶어'),false);
  assert.ok(hasStructure('가게는 예약을 받아. 손님은 시간을 고른다. 결제는 매장만 가능해.'));
  assert.ok(hasStructure('1. 참가 신청\n2. 신청자에게 안내\n3. 첫 수업'));
  assert.ok(hasStructure('동네 빵집 → 온라인 예약 → 현장에서 결제하기'));
});
test('잠금, 자동 심화, 다음 한 번을 구분하고 모델을 임의로 바꾸지 않는다',()=>{
  const config={...defaultBrain,locked:false};
  assert.equal(brainRequest(defaultBrain,'challenge').effort,'high');
  assert.equal(brainRequest(defaultBrain,'explore',true).reason,'once');
  assert.equal(brainRequest(config,'challenge').reason,'review');
  assert.equal(brainRequest(config,'narrow').effort,'xhigh');
  assert.equal(brainRequest(config,'explore').effort,'high');
  assert.deepEqual(brainRequest({...config,model:'gpt-6-luna'},'narrow'),{model:'gpt-6-luna',effort:'high',reason:'board'});
});
test('기록이 없는 예전 질문에는 현재 모델명을 붙이지 않는다',()=>{
  const old={id:'t'} as BrainTurn;
  assert.equal(turnLabel(old),'요청 모델 기록 없음');
  assert.equal(turnLabel({...old,manual:true}),'직접 작성');
  assert.match(turnLabel({...old,request:brainRequest(defaultBrain,'narrow',true)}),/Astra.*매우 높음.*이번만/);
});
test('다음 쟁점은 다른 원문이나 유지한 항목으로 넘어가지 않는다',()=>{
  const nodes=['a','b','c','d','e'].map(id=>normalizeNode({id,title:id}));
  const parts:MappedPart[]=nodes.map((n,i)=>({nodeId:n.id,edgeId:'e'+i,quote:n.id,title:n.id,mark:i===2?'none':'question',
    parent:-1,comment:i===2?'':'왜?',detached:i===3,decision:i===1?'keep':undefined}));
  const t={id:'t',status:'done',outline:{title:'예',parts,appliedRev:1}} as BrainTurn;
  const {markers,entries}=discussionIndex([t],nodes);
  assert.equal(markers.size,3);
  assert.equal(entries.size,4);
  assert.equal(markers.get('b')?.decision,'keep');
  assert.equal(nextIssue(parts,'a',entries)?.nodeId,'e');
  assert.equal(nextIssue(parts,'e',entries)?.nodeId,'a');
  t.outline!.undone=true;
  assert.equal(discussionIndex([t],nodes).markers.size,0);
});
test('같은 문장이라도 구조 요청과 일반 제안, 추론 설정에 따라 재시도를 구분한다',()=>{
  const request=brainRequest(defaultBrain,'explore');
  const identity=(structure:boolean,deep=false,prior='')=>requestFor(prior,false,'root','계획','explore',
    {structure,request:deep?brainRequest(defaultBrain,'explore',true):request});
  const row=identity(true),saved=JSON.stringify(row);
  assert.deepEqual(identity(true,false,saved),row);
  assert.notEqual(identity(false,false,saved).requestId,row.requestId);
  assert.notEqual(identity(true,true,saved).requestId,row.requestId);
});

test('다른 보드에 다녀온 동안 새로 쓴 글은 이전 응답으로 지워지지 않는다',async()=>{
  const {createBrainDraft}=await import('./brainDraft.ts');
  const data=new Map<string,string>();
  const storage={getItem:(k:string)=>data.get(k)??null,setItem:(k:string,v:string)=>{data.set(k,v);},removeItem:(k:string)=>{data.delete(k);}};
  const a=createBrainDraft('board1-part',storage);
  a.change('이전 질문');
  const sent=a.read();
  a.change('새 질문');
  assert.equal(a.complete(sent),false);
  assert.equal(createBrainDraft('board1-part',storage).read().text,'새 질문');
  assert.equal(createBrainDraft('board2-part',storage).read().text,'');
});
test('장문 구조화 거부는 대상별로 보관하며 원안 유지 시 자동 반론만 철회한다',async()=>{
  const {createBrainDraft}=await import('./brainDraft.ts');
  const a=createBrainDraft('a'),b=createBrainDraft('b');
  a.change('문장'.repeat(120));
  a.format(false);
  b.format(true);
  assert.equal(a.read().structure,false);
  b.lens('narrow');
  b.suggest('가상의 논의');
  assert.equal(b.read().structure,false);
  b.withdraw();
  assert.equal(b.read().lens,'narrow');
  assert.equal(b.read().text,'');
  assert.equal(b.read().structure,true);
  b.suggest('두 번째 논의');
  b.change('내가 직접 수정한 문장');
  b.withdraw();
  assert.equal(b.read().text,'내가 직접 수정한 문장');
});

test('띄어쓰기 없는 일본어·중국어 문단의 문장과 질문을 구분한다',()=>{
  assert.equal(hasStructure('まず計画を立てます。次に手順を確認します。最後に結果を記録します。'),true);
  assert.equal(hasStructure('先了解目前的要求。然后安排各步骤的顺序。最后核对执行结果。'),true);
  assert.equal(hasStructure('可以怎么改？'),false);
});
