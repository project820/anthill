import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {setImmediate} from 'node:timers/promises';
import type {BrainGraph,BrainInput,BrainOutput,Op} from '@aflow/core';
import {promptFor} from './brain-generator.ts';
import {Brainstorm} from './brainstorm.ts';
import {Editing} from './editing.ts';
import {Store} from './store.ts';

const graph:BrainGraph={
  steps:[{actor:'영업',title:'접수',parts:[0]},{actor:'생산',title:'검토',parts:[0,1]},
    {actor:'물류',title:'출고',parts:[1]},{actor:'고객',title:'수령',parts:[1]}],
  links:[{from:0,to:1,label:'PRIVATE_LINK',basis:1},{from:1,to:2,label:'승인',basis:0},{from:2,to:3,label:'인도',basis:1}]
};
const plan:BrainOutput={reply:'계획',understanding:'주문',ideas:[],graph,outline:{title:'절차',parts:[
  {title:'시작',quote:'RAW_FIRST',mark:'none',comment:'',parent:-1},
  {title:'종료',quote:'RAW_LAST',mark:'none',comment:'',parent:-1}
]}};
const proposal:BrainOutput={reply:'검토 결과',understanding:'조건',ideas:[{kind:'idea',title:'일정 확인',why:'납기 점검'}]};

async function fixture(t:TestContext){
  const store=new Store(':memory:'),events:unknown[]=[];
  const editing=new Editing(store,Date.now,(_,event)=>events.push(event));
  const {flow,nodes}=editing.create('첫 생각','concept','brainstorm'),id=flow.id;
  const inputs:BrainInput[]=[],signals:AbortSignal[]=[];
  const replies:((output:BrainOutput)=>void)[]=[];
  const brain=new Brainstorm(store,editing,(input,signal)=>new Promise(resolve=>{
    inputs.push(input);signals.push(signal);replies.push(resolve);
  }),Date.now,()=>{});
  t.after(()=>{brain.close();store.close();});
  const doc=()=>editing.doc(id),read=()=>brain.read(id);
  const command=(fields:object)=>brain.command(id,'test',{rev:doc().flow.rev,version:read().version,...fields});
  const edit=(...ops:Op[])=>editing.edit(id,ops,'test');
  const answer=async(value=proposal,index=replies.length-1)=>{replies[index](value);await setImmediate();return read().turns.at(-1)!;};
  const draw={action:'ask',structure:true,text:'RAW_FIRST\nRAW_LAST',requestId:'original1',targetId:nodes[0].id,lens:'explore'};
  command(draw);
  const source=await answer(plan),[first,last]=source.outline!.parts;
  const stage={turnId:source.id,step:0};
  const ask={...draw,structure:false,text:'위험은?',requestId:'question1',targetId:first.nodeId,stage};
  const project={...draw,requestId:'project01',sourceTurn:source.id};
  const rename={action:'renameLink',turnId:source.id,link:0,previous:'PRIVATE_LINK',label:'PRIVATE_RENAMED'};
  const log=()=>store.oplog(id,-1,true);
  return {command,ask,first,last,draw,project,stage,answer,edit,read,inputs,signals,doc,log,rename,
    shared:()=>[doc(),log(),events],stored:()=>store.setting(`brain:${id}`)};
}

test('같은 원문 항목의 단계별 문맥과 질문 이력을 분리한다',async t=>{
  const f=await fixture(t),pending=f.command(f.ask);
  assert.deepEqual(f.command(f.ask),pending);
  for(const stage of [undefined,{...f.stage,step:1},{...f.stage,link:0}])
    assert.throws(()=>f.command({...f.ask,stage}),{status:409});
  assert.equal(f.inputs.length,2);
  const input=f.inputs[1],prompt=promptFor(input);
  assert.deepEqual(JSON.parse(prompt.split('\n').at(-1)!).stage,input.stage);
  assert.match(prompt,/영업/);
  assert.match(prompt,/PRIVATE_LINK/);
  assert.doesNotMatch(prompt,/RAW_|수령|출고|original1/);
  assert.deepEqual((await f.answer()).stage,f.stage);
  const other={...f.stage,step:1};
  f.command({...f.ask,stage:other,requestId:'question2'});
  assert.equal(f.inputs[2].stage?.title,'검토');
  assert.equal(f.inputs[2].recent.length,0);
  assert.deepEqual((await f.answer()).stage,other);
  f.command({...f.ask,requestId:'question3'});
  assert.equal(f.inputs[3].recent.length,1);
  const turn=await f.answer();
  f.command({action:'adopt',turnId:turn.id,ideaId:turn.ideas[0].id});
  assert.doesNotMatch(JSON.stringify([f.doc(),f.log()]),/RAW_|PRIVATE_LINK/);
});

test('재생성한 그래프의 선과 원문 근거를 대조하고 조작을 거부한다',async t=>{
  const f=await fixture(t);
  f.command(f.project);
  const owner=await f.answer({...plan,outline:undefined,graph:{...graph,links:[{...graph.links[0],label:'검토 요청'},...graph.links.slice(1)]}});
  const stage={turnId:owner.id,step:0,link:0},ask={...f.ask,targetId:f.last.nodeId,stage};
  for(const patch of [{stage:null},{structure:true},{action:'write'},{focus:{turnId:f.stage.turnId,start:0,end:3}},
    ...[{step:-1},{step:0.5},{link:-1},{link:null},{label:'조작'},{basis:0}].map(x=>({stage:{...stage,...x}}))])
    assert.throws(()=>f.command({...ask,...patch}),{status:400});
  for(const patch of [{targetId:f.first.nodeId},{targetId:f.draw.targetId},{stage:f.stage},
    ...[{turnId:'other0001'},{step:1},{link:3},{step:4}].map(x=>({stage:{...stage,...x}}))])
    assert.throws(()=>f.command({...ask,...patch}),{status:409});
  f.command(ask);
  assert.equal(f.inputs.length,3);
  const input=f.inputs[2];
  assert.equal(input.stage?.link,0);
  assert.equal(input.stage?.basis,1);
  assert.match(promptFor(input),/검토 요청/);
  assert.doesNotMatch(promptFor(input),/PRIVATE_LINK|RAW_/);
  assert.deepEqual((await f.answer()).stage,stage);
});

for(const status of ['pending','done'])for(const kind of ['node','edge']){
  test('다른 근거 편집 시 기존 그래프는 이력으로만 남기고 제안을 무효화한다 '+kind+' '+status,async t=>{
    const f=await fixture(t);
    f.command(f.project);
    await f.answer({...plan,outline:undefined});
    const ask={...f.ask,stage:{...f.stage,turnId:f.project.requestId}};
    f.command(ask);
    if(status==='done')await f.answer();
    if(kind==='node')f.edit({op:'node.update',id:f.last.nodeId,set:{body:'수정'}});
    else f.edit({op:'edge.update',id:f.last.edgeId,set:{label:'변경'}});
    const state=f.read();
    for(const owner of state.turns.slice(0,2)){
      assert.equal(owner.graph,undefined);
      assert.deepEqual(owner.previousGraph,graph);
    }
    if(status==='pending'){
      assert.ok(f.signals.at(-1)?.aborted);
      await f.answer();
    }
    const turn=f.read().turns[2];
    assert.equal(turn.status,'stale');
    assert.equal(turn.ideas.length,status==='pending'?0:1);
    assert.throws(()=>f.command({action:'adopt',turnId:turn.id,ideaId:turn.ideas[0]?.id}),{status:409});
    for(const request of [ask,f.ask])assert.throws(()=>f.command({...request,requestId:'question2'}),{status:409});
    assert.deepEqual(f.read(),state);
  });
}

for(const reason of ['undo','delete','edge','replace'])test('되돌리거나 삭제한 원문의 그래프는 보존하지 않는다 '+reason,async t=>{
  const f=await fixture(t);
  if(reason==='undo')f.command({action:'undoOutline',turnId:f.stage.turnId});
  if(reason==='delete')f.edit({op:'node.delete',id:f.last.nodeId});
  if(reason==='edge')f.edit({op:'edge.delete',id:f.last.edgeId});
  if(reason==='replace')f.edit({op:'edge.delete',id:f.last.edgeId},{op:'edge.add',edge:f.doc().edges.find(e=>e.id===f.last.edgeId)!});
  const turn=f.read().turns[0];
  assert.equal(turn.graph,undefined);
  assert.equal(turn.previousGraph,undefined);
  assert.throws(()=>f.command(f.ask),{status:409});
});

test('취소 뒤 늦은 응답을 버리고 재질문에서 원문과 연결 문구의 공개를 막는다',async t=>{
  const f=await fixture(t);
  f.command(f.ask);
  f.command({action:'cancel',turnId:f.ask.requestId});
  assert.equal((await f.answer()).status,'canceled');
  for(const why of ['RAW_FIRST','PRIVATE_LINK']){
    f.command({...f.ask,requestId:'retry_'+why});
    const turn=await f.answer({...proposal,ideas:[{...proposal.ideas[0],why:'근거 '+why}]});
    assert.throws(()=>f.command({action:'adopt',turnId:turn.id,ideaId:turn.ideas[0].id}),{status:409});
  }
  assert.doesNotMatch(JSON.stringify([f.doc(),f.log()]),/RAW_|PRIVATE_LINK/);
});

test('단계의 두 번째 근거도 허용하고 위치 변경 후에도 직접 연결만 전달한다',async t=>{
  const f=await fixture(t);
  f.edit({op:'node.update',id:f.last.nodeId,set:{x:800}});
  f.command({...f.ask,stage:{...f.stage,step:1},targetId:f.last.nodeId});
  const input=f.inputs.at(-1)!;
  assert.equal(input.stage?.basis,1);
  assert.deepEqual(input.stage?.adjacent.map(e=>[e.from,e.to,e.title]),[[0,1,'접수'],[1,2,'출고']]);
  assert.equal((await f.answer()).status,'done');
  f.edit({op:'node.update',id:f.first.nodeId,set:{title:'개정'}});
  assert.deepEqual(f.read().turns[0].previousGraph,graph);
  f.edit({op:'node.delete',id:f.first.nodeId});
  assert.equal(f.read().turns[0].previousGraph,undefined);
});

test('단계나 연결에 원문을 그대로 쓴 경우에도 질문 문맥에 복제하지 않는다',async t=>{
  const f=await fixture(t);
  f.command(f.project);
  const copy=structuredClone(graph);
  copy.steps[0].title='검토 RAW_FIRST';
  copy.steps[1].actor='RAW_LAST';
  copy.links[0].label='RAW_LAST';
  await f.answer({...plan,outline:undefined,graph:copy});
  f.command({...f.ask,stage:{...f.stage,turnId:f.project.requestId}});
  assert.doesNotMatch(promptFor(f.inputs.at(-1)!),/RAW_/);
});

test('단계 연결 문구가 일반 후속 질문과 공개 기록에 섞이지 않는다',async t=>{
 const f=await fixture(t);
 f.command(f.ask);await f.answer({...proposal,reply:'확인 PRIVATE_LINK'});
 f.command({...f.ask,stage:undefined,requestId:'general1'});
 const turn=await f.answer({...proposal,ideas:[{...proposal.ideas[0],why:'다시 PRIVATE_LINK'}]});
 assert.throws(()=>f.command({action:'adopt',turnId:turn.id,ideaId:turn.ideas[0].id}),{status:409});
 assert.doesNotMatch(JSON.stringify(f.inputs.at(-1)!.recent),/PRIVATE_LINK/);
 assert.doesNotMatch(JSON.stringify([f.doc(),f.log()]),/PRIVATE_LINK/);
});

test('이름을 바꾸거나 관계도가 사라져도 기존 일반 제안의 옛 연결 문구만 공개 채택을 차단한다',async t=>{
  const f=await fixture(t);
  f.command({...f.ask,stage:undefined,targetId:f.last.nodeId});
  const turn=await f.answer({...proposal,ideas:[{...proposal.ideas[0],title:'PRIVATE_LINK 인용'},proposal.ideas[0]]});
  const adopt=(index:number)=>f.command({action:'adopt',turnId:turn.id,ideaId:turn.ideas[index].id});
  assert.throws(()=>adopt(0),{status:409});
  f.command(f.rename);
  assert.throws(()=>adopt(0),{status:409});
  assert.doesNotMatch(JSON.stringify(f.shared()),/PRIVATE_LINK/);

  f.command({...f.rename,previous:'PRIVATE_RENAMED',label:'PRIVATE_LINK'});
  f.command(f.rename);
  assert.deepEqual(f.stored()?.retiredLinkLabels,['PRIVATE_LINK','PRIVATE_RENAMED']);
  f.edit({op:'node.delete',id:f.first.nodeId});
  assert.equal(f.read().turns[0].graph,undefined);
  assert.equal(f.read().turns[0].previousGraph,undefined);
  assert.throws(()=>adopt(0),{status:409});
  const adopted=adopt(1).turns.at(-1)!;
  assert.equal(adopted.status,'done');
  assert.equal(adopted.ideas[1].status,'adopted');
  assert.doesNotMatch(JSON.stringify(f.shared()),/PRIVATE_LINK|PRIVATE_RENAMED/);
});

test('근거 노드를 삭제한 뒤에도 변경 후 문구를 인용한 일반 제안의 재채택을 거절한다',async t=>{
  const f=await fixture(t);
  f.command(f.rename);
  f.command({...f.ask,stage:undefined});
  const turn=await f.answer({...proposal,ideas:[{...proposal.ideas[0],why:'PRIVATE_RENAMED 인용'}]});
  const adopt=()=>f.command({action:'adopt',turnId:turn.id,ideaId:turn.ideas[0].id});
  assert.throws(adopt,{status:409});
  f.edit({op:'node.delete',id:f.last.nodeId});
  const [graphOwner,question]=f.read().turns;
  assert.equal(graphOwner.graph,undefined);
  assert.equal(graphOwner.previousGraph,undefined);
  assert.equal(question.status,'done');
  assert.throws(adopt,{status:409});
  assert.doesNotMatch(JSON.stringify(f.shared()),/PRIVATE_LINK|PRIVATE_RENAMED/);
});

test('이름을 바꾼 연결의 양쪽 단계 제안만 오래된 상태가 된다',async t=>{
  const f=await fixture(t);
  f.command(f.ask);
  const sender=await f.answer();
  f.command({...f.ask,requestId:'receiver1',stage:{...f.stage,step:1,link:1}});
  const receiver=await f.answer();
  f.command({...f.ask,requestId:'unrelated1',targetId:f.last.nodeId,stage:{...f.stage,step:2}});
  const unrelated=await f.answer();
  const {turns:[,sent,received,independent]}=f.command(f.rename);
  assert.equal(sent.status,'stale');
  assert.equal(received.status,'stale');
  assert.deepEqual(independent,unrelated);
  for(const turn of [sender,receiver])
    assert.throws(()=>f.command({action:'adopt',turnId:turn.id,ideaId:turn.ideas[0].id}),{status:409});
  f.command({action:'adopt',turnId:unrelated.id,ideaId:unrelated.ideas[0].id});
  assert.doesNotMatch(JSON.stringify(f.shared()),/PRIVATE_LINK|PRIVATE_RENAMED/);
});

test('이름 변경 전에 시작한 관련 응답을 취소하고 새 질문의 응답을 보존한다',async t=>{
  const f=await fixture(t);
  f.command(f.ask);
  assert.equal(f.inputs[1].stage?.adjacent[0].label,'PRIVATE_LINK');
  f.command(f.rename);
  assert.ok(f.signals[1].aborted);
  f.command({...f.ask,requestId:'newlabel1'});
  assert.equal(f.inputs[2].stage?.adjacent[0].label,'PRIVATE_RENAMED');
  const late=await f.answer({...proposal,ideas:[{...proposal.ideas[0],why:'예전 설명 PRIVATE_LINK'}]},1);
  assert.equal(late.status,'pending');
  assert.equal(f.read().turns[1].status,'stale');
  assert.deepEqual(f.read().turns[1].ideas,[]);
  assert.equal(f.read().turns[1].reply,'');
  const turn=await f.answer();
  assert.equal(turn.status,'done');
  f.command({action:'adopt',turnId:turn.id,ideaId:turn.ideas[0].id});
  assert.doesNotMatch(JSON.stringify(f.shared()),/PRIVATE_LINK|PRIVATE_RENAMED/);
});

test('이름 변경 전의 무관한 대기 응답은 받고 옛 문구를 인용한 후보만 거절한다',async t=>{
  const f=await fixture(t);
  f.command({...f.ask,stage:undefined});
  f.command(f.rename);
  assert.equal(f.signals[1].aborted,false);
  const turn=await f.answer({...proposal,ideas:[{...proposal.ideas[0],why:'PRIVATE_LINK 인용'},
    {...proposal.ideas[0],title:'다른 제안'}]});
  assert.equal(turn.status,'done');
  assert.throws(()=>f.command({action:'adopt',turnId:turn.id,ideaId:turn.ideas[0].id}),{status:409});
  f.command({action:'adopt',turnId:turn.id,ideaId:turn.ideas[1].id});
  assert.doesNotMatch(JSON.stringify(f.shared()),/PRIVATE_LINK|PRIVATE_RENAMED/);
});

for(const label of ['PRIVATE_LINK','PRIVATE_RENAMED'])test('새 구조의 요약에서 변경 이력에 있는 레이블을 가린다 '+label,async t=>{
  const f=await fixture(t);
  f.command(f.rename);
  f.command({...f.draw,requestId:'newoutline1',targetId:f.last.nodeId,text:'새 원문'});
  const turn=await f.answer({...plan,graph:undefined,outline:{title:'요약 '+label,parts:[
    {...plan.outline!.parts[0],title:'다음 '+label,quote:'새 원문'},
  ]}});
  assert.equal(turn.status,'done');
  assert.doesNotMatch(JSON.stringify(f.shared()),/PRIVATE_LINK|PRIVATE_RENAMED/);
});

test('직접 작성한 문구는 변경된 연결 레이블과 같아도 그대로 저장한다',async t=>{
  const f=await fixture(t);
  f.command(f.rename);
  f.command({action:'write',requestId:'manual001',targetId:f.last.nodeId,text:'PRIVATE_RENAMED'});
  assert.ok(f.doc().nodes.some(node=>node.parent===f.last.nodeId&&node.title==='PRIVATE_RENAMED'));
});
