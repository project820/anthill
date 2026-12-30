import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {setImmediate} from 'node:timers/promises';
import type {BrainInput,BrainOutput,Op} from '@aflow/core';
import {promptFor} from './brain-generator.ts';
import {Brainstorm} from './brainstorm.ts';
import {Editing} from './editing.ts';
import {Store} from './store.ts';

const plan:BrainOutput={reply:'절차',understanding:'주문',ideas:[],outline:{title:'주문 처리',
  parts:['창구','담당자','심사','인도'].map((title,i)=>({title,quote:'RAW_'+i,parent:-1,mark:'none',comment:''}))},
  graph:{steps:[{actor:'접수팀',title:'접수',parts:[0,1]},{actor:'검토팀',title:'확인',parts:[2]},
    {actor:'물류팀',title:'전달',parts:[3]}],
    links:[{from:0,to:1,label:'의뢰',basis:3},{from:1,to:2,label:'승인',basis:2}]}};
const result:BrainOutput={reply:'검토',understanding:'조건',ideas:[{kind:'idea',title:'기한 지정',why:'일정 확인'}]};

async function fixture(t:TestContext){
  const store=new Store(':memory:'),editing=new Editing(store,Date.now,()=>{});
  const {flow,nodes}=editing.create('첫 생각','concept','brainstorm'),id=flow.id;
  const inputs:BrainInput[]=[],signals:AbortSignal[]=[];
  let finish!:(output:BrainOutput)=>void;
  const brain=new Brainstorm(store,editing,(input,signal)=>new Promise(resolve=>{
    inputs.push(input);signals.push(signal);finish=resolve;
  }),Date.now,()=>{});
  t.after(()=>{brain.close();store.close();});
  const read=()=>brain.read(id),doc=()=>editing.doc(id),log=()=>store.oplog(id,-1,true);
  const command=(fields:object)=>brain.command(id,'test',{version:read().version,rev:doc().flow.rev,...fields});
  const edit=(...ops:Op[])=>editing.edit(id,ops,'test');
  const answer=async(value:BrainOutput)=>{finish(value);await setImmediate();return read().turns.at(-1)!;};
  const draw={action:'ask',structure:true,text:'RAW_0\nRAW_1\nRAW_2\nRAW_3',requestId:'original1',targetId:nodes[0].id,lens:'explore'};
  command(draw);
  const turn=await answer(plan),parts=turn.outline!.parts;
  const send={action:'route',turnId:turn.id,link:0,step:0,nodeId:parts[0].nodeId};
  const receive={...send,step:1,nodeId:parts[2].nodeId};
  const project={...draw,requestId:'project01',sourceTurn:turn.id};
  const ask={...draw,structure:false,text:'점검',requestId:'question1',targetId:parts[3].nodeId,stage:{turnId:turn.id,step:0,link:0}};
  return {read,doc,log,command,answer,edit,inputs,signals,turn,parts,send,receive,project,ask,stored:()=>store.setting(`brain:${id}`)};
}

test('양 끝의 담당을 명시적으로 지정하고 교체하거나 해제해도 문서와 편집 이력은 같다',async t=>{
  const f=await fixture(t),doc=f.doc(),log=f.log(),before=f.read();
  assert.equal(before.routes,undefined);
  const one=f.command(f.send);
  assert.equal(one.version,before.version+1);
  assert.deepEqual(f.command(f.send),one);
  f.command(f.receive);
  const nodeId=f.parts[1].nodeId;
  f.command({...f.send,nodeId});
  assert.deepEqual(f.stored()?.routes?.map(r=>r.nodeId).sort(),[nodeId,f.receive.nodeId].sort());
  const cleared=f.command({...f.send,nodeId:null});
  assert.deepEqual(cleared.routes,[{turnId:f.turn.id,step:1,link:0,nodeId:f.receive.nodeId}]);
  assert.deepEqual(f.command({...f.send,nodeId:null}),cleared);
  assert.equal(f.command({...f.receive,nodeId:null}).routes?.length??0,0);
  assert.deepEqual(f.doc(),doc);
  assert.deepEqual(f.log(),log);
  assert.equal(f.inputs.length,1);
});

test('인용 근거와 다른 쪽 담당, 무관한 단계, 잘못된 버전과 요청을 거부한다',async t=>{
  const f=await fixture(t),before=f.read();
  for(const patch of [{nodeId:f.parts[3].nodeId},{nodeId:f.receive.nodeId},{nodeId:f.turn.targetId},{nodeId:'otherBoard'},
    {turnId:'otherBoard'},{link:1},{link:2,nodeId:null},{step:2,nodeId:null},{rev:0},{version:0}])
    assert.throws(()=>f.command({...f.send,...patch}),{status:409});
  for(const patch of [{link:-1},{step:0.1},{nodeId:undefined},{nodeId:''},{link:'0'},{turnId:null},{basis:0},{nodeId:1}])
    assert.throws(()=>f.command({...f.send,...patch}),{status:400});
  assert.deepEqual(f.read(),before);
});

test('재생성한 그래프는 따로 지정하며 질문 문맥에는 지정한 송수신 요약만 추가한다',async t=>{
  const f=await fixture(t);
  f.command(f.send);
  f.command(f.project);
  const owner=await f.answer({...plan,outline:undefined});
  f.command({...f.send,turnId:owner.id,nodeId:f.parts[1].nodeId});
  f.command({...f.receive,turnId:owner.id});
  assert.equal(f.read().routes?.length,3);
  f.command({...f.ask,stage:{...f.ask.stage,turnId:owner.id}});
  const prompt=promptFor(f.inputs.at(-1)!);
  assert.match(prompt,/송신[^"]*담당자/);
  assert.match(prompt,/수신[^"]*심사/);
  assert.doesNotMatch(prompt,/RAW_|창구|project01/);
  assert.ok(!prompt.includes(f.parts[1].nodeId));
});

for(const reason of ['node','edge','delete','undo'])test('그래프 무효화 시 원본과 재생성본의 지정도 제거한다 '+reason,async t=>{
  const f=await fixture(t);
  f.command(f.project);
  const owner=await f.answer({...plan,outline:undefined});
  const route={...f.receive,turnId:owner.id};
  f.command(f.send);f.command(route);
  if(reason!=='undo')f.edit({op:'node.update',id:f.send.nodeId,set:{x:500}});
  assert.equal(f.read().routes?.length,2);
  if(reason==='undo')f.command({action:'undoOutline',turnId:f.turn.id});
  if(reason==='node')f.edit({op:'node.update',id:f.parts[3].nodeId,set:{title:'수정'}});
  if(reason==='edge')f.edit({op:'edge.update',id:f.parts[3].edgeId,set:{label:'수정'}});
  if(reason==='delete')f.edit({op:'node.delete',id:f.parts[3].nodeId});
  assert.equal(f.read().routes?.length??0,0);
  assert.equal(f.stored()?.routes?.length??0,0);
  for(const r of [f.send,route])assert.throws(()=>f.command(r),{status:409});
});

for(const pending of [false,true])test('담당 변경 전 질문의 지연 응답과 오래된 제안을 차단한다 '+pending,async t=>{
  const f=await fixture(t);
  f.command(f.send);f.command(f.ask);
  if(!pending)await f.answer(result);
  f.command({...f.send,link:1,step:2,nodeId:f.parts[3].nodeId});
  assert.equal(f.read().turns.at(-1)?.status,pending?'pending':'done');
  f.command(f.receive);
  if(pending){
    assert.ok(f.signals.at(-1)?.aborted);
    await f.answer(result);
  }
  const turn=f.read().turns.at(-1)!;
  assert.equal(turn.status,'stale');
  assert.throws(()=>f.command({action:'adopt',turnId:turn.id,ideaId:turn.ideas[0]?.id}),{status:409});
});

test('미지정 연결의 인용 근거는 담당으로 전달하지 않고 미완료 그래프의 지정은 거부한다',async t=>{
  const f=await fixture(t);
  f.command(f.ask);
  assert.doesNotMatch(promptFor(f.inputs.at(-1)!),/송신 담당|수신 담당|RAW_/);
  await f.answer(result);
  f.command(f.project);
  const route={...f.send,turnId:f.project.requestId};
  assert.throws(()=>f.command(route),{status:409});
  f.command({action:'cancel',turnId:route.turnId});
  await f.answer({...plan,outline:undefined});
  assert.throws(()=>f.command(route),{status:409});
  assert.equal(f.read().routes,undefined);
});

test('담당 변경으로 채택 이력이 무효화돼도 기존 노드는 남고 되돌린 제안은 다시 채택할 수 없다',async t=>{
  const f=await fixture(t);
  f.command(f.ask);
  const turn=await f.answer(result),idea={turnId:turn.id,ideaId:turn.ideas[0].id};
  f.command({...idea,action:'adopt'});
  const doc=f.doc(),log=f.log();
  f.command(f.send);
  assert.deepEqual(f.doc(),doc);
  assert.deepEqual(f.log(),log);
  f.command({...idea,action:'undo'});
  assert.throws(()=>f.command({...idea,action:'adopt'}),{status:409});
});
