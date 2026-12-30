import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {setImmediate} from 'node:timers/promises';
import {defaultBrain,type BrainGraph,type BrainInput,type BrainOutput,type Op} from '@aflow/core';
import {Brainstorm} from './brainstorm.ts';
import {Editing} from './editing.ts';
import {Store} from './store.ts';

const graph:BrainGraph={
  steps:[{title:'요청 접수',actor:'영업',parts:[0]},{title:'수량 검토',actor:'생산',parts:[1]}],
  links:[{from:0,to:1,label:'PRIVATE_LABEL',basis:0}]
};
const outline:BrainOutput={reply:'기존 구조',understanding:'절차',ideas:[],outline:{title:'주문',parts:[
  {title:'접수',quote:'PRIVATE_A',parent:-1,mark:'none',comment:''},
  {title:'확인',quote:'PRIVATE_B',parent:0,mark:'discussion',comment:'누가 검토하나요?'}
]}};
const projection:BrainOutput={reply:'투영 결과',understanding:'관계',ideas:[],graph};

function fixture(t:TestContext){
  const store=new Store(':memory:'),editing=new Editing(store,Date.now,()=>{});
  const {flow,nodes}=editing.create('첫 생각','concept','brainstorm'),id=flow.id;
  const inputs:BrainInput[]=[];
  let finish!:(output:BrainOutput)=>void;
  const brain=new Brainstorm(store,editing,input=>new Promise(resolve=>{inputs.push(input);finish=resolve;}),Date.now,()=>{});
  t.after(()=>{brain.close();store.close();});
  const doc=()=>editing.doc(id),read=()=>brain.read(id),log=()=>store.oplog(id,-1,true);
  const command=(fields:object)=>brain.command(id,'test',{rev:doc().flow.rev,version:read().version,...fields});
  const ask={action:'ask',requestId:'original1',targetId:nodes[0].id,lens:'explore',structure:true,text:'  PRIVATE_A\nPRIVATE_B  '};
  const reuse={...ask,sourceTurn:ask.requestId,requestId:'projection1'};
  const edit=(...ops:Op[])=>editing.edit(id,ops,'test');
  const answer=async(output:BrainOutput)=>{finish(output);await setImmediate();return read().turns.at(-1)!;};
  const draw=async(output=outline)=>{command(ask);const turn=await answer(output);assert.equal(turn.status,'done');return turn;};
  return {ask,reuse,command,edit,answer,draw,inputs,doc,read,log};
}

test('원문과 관계 레이블을 원장에만 저장하고 잘못된 관계도는 버린다',async t=>{
  const f=fixture(t),value=structuredClone({...outline,graph});
  value.outline!.title='PRIVATE_LABEL';
  value.outline!.parts[0].title='PRIVATE_A';
  const source=await f.draw(value);
  assert.deepEqual(source.graph,graph);
  assert.doesNotMatch(JSON.stringify([f.doc(),f.log()]),/PRIVATE_/);
  const g=fixture(t);
  assert.equal((await g.draw({...outline,graph:{...graph,links:[{...graph.links[0],basis:2}]}})).graph,undefined);
});

test('재생성은 원문의 순서와 새 결정을 유지하고 문서와 편집 기록을 바꾸지 않는다',async t=>{
  const f=fixture(t),source=await f.draw(),before=f.doc(),log=f.log();
  const mark={action:'mark',turnId:source.id,nodeId:source.outline!.parts[1].nodeId};
  f.command({...mark,decision:'keep'});
  const pending=f.command(f.reuse);
  assert.deepEqual(f.command(f.reuse),pending);
  assert.equal(f.inputs.length,2);
  assert.equal(f.inputs[1].text,f.ask.text);
  assert.deepEqual(f.inputs[1].sourceParts,outline.outline!.parts);
  f.command({...mark,decision:'discuss'});
  const original=f.read().turns[0],turn=await f.answer(projection);
  assert.equal(turn.status,'done');
  assert.equal(turn.sourceTurn,source.id);
  assert.equal(turn.outline,undefined);
  assert.deepEqual(turn.graph,graph);
  assert.deepEqual(f.read().turns[0],original);
  assert.deepEqual(f.doc(),before);
  assert.deepEqual(f.log(),log);
  f.command({...f.ask,structure:false,requestId:'followup1',text:'다음 질문'});
  assert.deepEqual(f.inputs[2].recent.map(r=>r.reply),[outline.reply]);
  assert.equal(f.inputs[2].decisions?.[0].decision,'discuss');
});

test('다른 대상과 원문, 구조 없는 요청, 요청 번호의 다른 용도를 거부한다',async t=>{
  const f=fixture(t),source=await f.draw();
  for(const patch of [{action:'write'},{structure:false},{sourceTurn:1},{sourceTurn:''},{sourceParts:[]}])
    assert.throws(()=>f.command({...f.reuse,...patch}),{status:400});
  for(const patch of [{sourceTurn:'missing1'},{targetId:source.outline!.parts[0].nodeId},{text:f.ask.text.trim()},
    {requestId:source.id},{expected:{...defaultBrain,effort:'low',reason:'board'}}])
    assert.throws(()=>f.command({...f.reuse,...patch}),{status:409});
  f.command(f.reuse);
  assert.throws(()=>f.command({...f.reuse,requestId:'other0001'}),{status:409});
  await f.answer(projection);
  for(const patch of [{sourceTurn:undefined},{sourceTurn:'missing1'},{sourceTurn:f.reuse.requestId,requestId:'other0001'}])
    assert.throws(()=>f.command({...f.reuse,...patch}),{status:409});
  assert.equal(f.inputs.length,2);
});

test('관계도 누락, 잘못된 근거, 구조 교체 응답은 기존 보드를 보존하고 재시도를 허용한다',async t=>{
  const f=fixture(t),source=await f.draw(),before=f.doc(),log=f.log();
  for(const [i,value] of [{...projection,graph:undefined},{...projection,graph:{...graph,links:[{...graph.links[0],basis:2}]}},
    {...projection,outline:outline.outline},{...projection,ideas:[{title:'새 항목',why:'추가',kind:'idea' as const}]}].entries()){
    f.command({...f.reuse,requestId:'invalid0'+i});
    const turn=await f.answer(value);
    assert.equal(turn.status,'error');
    assert.match(turn.error!,/관계도/);
    assert.equal(turn.graph,undefined);
    assert.equal(turn.outline,undefined);
    assert.deepEqual(f.read().turns[0],source);
  }
  f.command(f.reuse);
  assert.deepEqual((await f.answer(projection)).graph,graph);
  assert.deepEqual(f.doc(),before);
  assert.deepEqual(f.log(),log);
});

for(const reason of ['edit','delete','undo','anchor'])for(const stage of ['pending','done']){
  test('구조가 바뀌면 기존 관계도와 지연 응답을 무효화한다 '+reason+' '+stage,async t=>{
    const f=fixture(t),source=await f.draw({...outline,graph}),part=source.outline!.parts[1];
    f.command(f.reuse);
    if(stage==='done')assert.deepEqual((await f.answer(projection)).graph,graph);
    if(reason==='undo'){
      const undone=f.command({action:'undoOutline',turnId:source.id});
      assert.ok(undone.turns.every(turn=>!turn.graph));
      assert.equal(undone.turns[1].status,'stale');
    }else if(reason==='delete')f.edit({op:'node.delete',id:part.nodeId});
    else f.edit({op:'node.update',id:reason==='anchor'?source.targetId:part.nodeId,set:{body:'편집한 내용'}});
    const before=f.doc();
    if(stage==='pending')await f.answer(projection);
    const turns=f.read().turns;
    assert.ok(turns.every(turn=>!turn.graph));
    assert.equal(turns[1].status,'stale');
    assert.equal(turns[0].text,f.ask.text);
    assert.deepEqual(f.doc(),before);
    assert.throws(()=>f.command({...f.reuse,requestId:'another01'}),{status:409});
  });
}

for(const reason of ['cancel','config','layout']){
  test('재생성 중 변경을 구별한다 '+reason,async t=>{
    const f=fixture(t),source=await f.draw();
    f.command(f.reuse);
    if(reason==='cancel')f.command({action:'cancel',turnId:f.reuse.requestId});
    if(reason==='config')f.command({action:'config',config:{...defaultBrain,effort:'low'}});
    if(reason==='layout')f.edit({op:'node.update',id:source.outline!.parts[1].nodeId,set:{x:500,y:50}});
    const before=f.doc(),turn=await f.answer(projection);
    assert.equal(turn.status,reason==='cancel'?'canceled':reason==='config'?'stale':'done');
    assert.deepEqual(turn.graph,reason==='layout'?graph:undefined);
    assert.deepEqual(f.doc(),before);
    assert.deepEqual(f.read().turns[0],source);
  });
}

test('생성기가 입력 배열을 바꿔도 원래 파트 범위를 넘어선 관계도를 저장하지 않는다',async t=>{
  const f=fixture(t),source=await f.draw();
  f.command(f.reuse);
  const parts=f.inputs[1].sourceParts!;
  parts.push({...parts[0]});
  const turn=await f.answer({...projection,graph:{...graph,links:[{...graph.links[0],basis:2}]}});
  assert.equal(turn.status,'error');
  assert.equal(turn.graph,undefined);
  assert.deepEqual(f.read().turns[0],source);
});

test('여러 줄을 묶은 인용의 한 줄이 문서 제목이나 편집 이력에 노출되지 않는다',async t=>{
 const f=fixture(t);
 const out=structuredClone(outline);
 out.outline!.title='제목 PRIVATE_A';
 out.outline!.parts=[{...out.outline!.parts[0],title:'PRIVATE_B',quote:f.ask.text}];
 const turn=await f.draw(out);
 assert.doesNotMatch(JSON.stringify([f.doc(),f.log()]),/PRIVATE_/);
 assert.equal(turn.outline!.parts[0].quote,f.ask.text);
});
