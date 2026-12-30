import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {setImmediate} from 'node:timers/promises';
import {brainRequest,defaultBrain,type BrainInput,type BrainOutput} from '@aflow/core';
import {promptFor} from './brain-generator.ts';
import {Brainstorm} from './brainstorm.ts';
import {Editing} from './editing.ts';
import {Store} from './store.ts';

const quote='🚀비공개_발사',before='가'.repeat(300)+'\n',after='\n누락된 절차\n'+'나'.repeat(300);
const text=before+quote+after;
const focus={turnId:'original1',start:before.length,end:before.length+quote.length};
const output:BrainOutput={reply:'검토합니다.',understanding:'제약',ideas:[{kind:'test',title:'환경 검사',why:'기온을 확인합니다.'}]};
async function fixture(t:TestContext){
  const store=new Store(':memory:'),editing=new Editing(store,Date.now,()=>{});
  const {flow,nodes}=editing.create('첫 생각','concept','brainstorm'),id=flow.id,root=nodes[0].id;
  const inputs:BrainInput[]=[];
  let resolve!:(value:BrainOutput)=>void;
  const brain=new Brainstorm(store,editing,input=>new Promise(done=>{inputs.push(input);resolve=done;}),Date.now,()=>{});
  t.after(()=>{brain.close();store.close();});
  const read=()=>brain.read(id),doc=()=>editing.doc(id);
  const command=(fields:object)=>brain.command(id,'test',{rev:doc().flow.rev,version:read().version,...fields});
  const answer=async(value=output)=>{resolve(value);await setImmediate();return read().turns.at(-1)!;};
  command({action:'ask',structure:true,requestId:focus.turnId,text,targetId:root,lens:'explore'});
  const source=await answer({...output,ideas:[],outline:{title:'계획',parts:[
    {title:'준비',quote:before,parent:-1,mark:'none',comment:''},
    {title:'실행',quote,parent:-1,mark:'none',comment:''}
  ]}});
  const [other,part]=source.outline!.parts;
  const ask={action:'ask',structure:false,requestId:'question1',text:'영향은?',targetId:part.nodeId,lens:'challenge',focus};
  const undo={action:'undoOutline',turnId:source.id};
  const edit=()=>editing.edit(id,[{op:'edge.update',id:part.edgeId,set:{label:'변경'}}],'test');
  return {command,ask,inputs,answer,other,root,undo,edit,read,doc,log:()=>store.oplog(id,-1,true)};
}

test('원문 좌표로만 앞뒤 문맥을 복원하고 모델 선택과 재시도를 유지한다',async t=>{
  const f=await fixture(t),expected=brainRequest(defaultBrain,'challenge',true);
  const ask={...f.ask,deep:true,expected},pending=f.command(ask);
  assert.deepEqual(f.command(ask),pending);
  assert.deepEqual(pending.turns.at(-1)?.focus,focus);
  assert.deepEqual(f.inputs[1].focus,{quote,before:before.slice(-250),after:after.slice(0,250)});
  assert.deepEqual(f.inputs[1].request,expected);
  const prompt=promptFor(f.inputs[1]);
  assert.deepEqual(JSON.parse(prompt.split('\n').at(-1)!).focus,f.inputs[1].focus);
  assert.match(prompt,/직접 동작.*영향.*제약/);
  assert.doesNotMatch(promptFor({...f.inputs[1],focus:undefined}),/focus/);
  for(const changed of [undefined,{...focus,end:focus.end-1}])
    assert.throws(()=>f.command({...ask,focus:changed}),{status:409});
  assert.equal(f.inputs.length,2);
  const turn=await f.answer();
  f.command({action:'adopt',turnId:turn.id,ideaId:turn.ideas[0].id});
  assert.doesNotMatch(JSON.stringify([f.doc(),f.log()]),/비공개_발사/);
});

test('조작한 문장, 범위, 요청 방식과 무관한 대상을 거부한다',async t=>{
  const f=await fixture(t);
  for(const patch of [{focus:null},{structure:true},{action:'write'},{model:'gpt-6-luna'},{targetId:f.other.nodeId},
    ...[{quote:'날조'},{turnId:'other-board'},{start:1.1},{start:-1},{end:focus.start},{end:text.length+1},
      {start:focus.start+1},{start:focus.start-1,end:focus.start},{end:text.length}].map(x=>({focus:{...focus,...x}}))])
    assert.throws(()=>f.command({...f.ask,...patch}));
  assert.equal(f.inputs.length,1);
});

for(const reason of ['undo','edit'])for(const stage of ['pending','done']){
  test('원문 연결이 끊기면 지연 응답과 채택을 차단한다 '+reason+' '+stage,async t=>{
    const f=await fixture(t),start=text.indexOf('누락');
    const ask=reason==='undo'?{...f.ask,targetId:f.root,focus:{...focus,start,end:start+6}}:f.ask;
    f.command(ask);
    if(reason==='undo')assert.equal(f.inputs[1].focus?.quote,'누락된 절차');
    if(stage==='done')await f.answer();
    if(reason==='undo')f.command(f.undo);else f.edit();
    if(stage==='pending')await f.answer();
    const turn=f.read().turns.at(-1)!;
    assert.equal(turn.status,'stale');
    assert.throws(()=>f.command({...ask,requestId:'question2'}),{status:409});
    assert.throws(()=>f.command({action:'adopt',turnId:turn.id,ideaId:turn.ideas[0]?.id}),{status:409});
  });
}

test('제안이 선택 원문을 복사해도 공개 노드로 채택하지 않는다',async t=>{
  const f=await fixture(t);
  f.command(f.ask);
  const turn=await f.answer({...output,ideas:[{...output.ideas[0],why:'확인 '+quote}]});
  assert.throws(()=>f.command({action:'adopt',turnId:turn.id,ideaId:turn.ideas[0]?.id}),{status:409});
  assert.doesNotMatch(JSON.stringify([f.doc(),f.log()]),/비공개_발사/);
});

test('취소한 구조와 다른 보드의 구조는 질문 근거가 될 수 없다',async t=>{
  const f=await fixture(t);
  const requestId='cancelled1';
  f.command({...f.ask,requestId,focus:undefined,structure:true,targetId:f.root,text});
  f.command({action:'cancel',turnId:requestId});
  for(const turnId of [requestId,'other-board']){
    assert.throws(()=>f.command({...f.ask,targetId:f.root,focus:{...focus,turnId}}),{status:409});
  }
  assert.equal(f.inputs.length,2);
});

for(const scoped of [false,true])test('다른 구조에서 복사한 원문은 채택과 공개 편집 기록에서 차단한다 '+scoped,async t=>{
  const f=await fixture(t);
  const previous='PRIVATE_OLD_TOPIC_310';
  f.command({action:'ask',requestId:'another1',targetId:f.root,lens:'explore',structure:true,text:previous+'\n추가 사양'});
  await f.answer({...output,ideas:[],outline:{title:'이전 계획',parts:[
    {title:'외부 작업',quote:previous,parent:-1,mark:'none',comment:''}
  ]}});
  f.command({...f.ask,focus:scoped?focus:undefined});
  const result=await f.answer({...output,ideas:[{...output.ideas[0],why:'결정 '+previous}]});
  assert.throws(()=>f.command({action:'adopt',turnId:result.id,ideaId:result.ideas[0].id}),{status:409});
  assert.doesNotMatch(JSON.stringify([f.doc(),f.log()]),/PRIVATE_OLD_TOPIC/);
});

for(const field of ['title','why'] as const)test('선택한 내용이 후속 일반 제안에 재등장해도 공유하지 않는다 '+field,async t=>{
  const f=await fixture(t);
  const selected='비공개';
  const start=text.indexOf(selected);
  f.command({...f.ask,focus:{...focus,start,end:start+selected.length}});
  await f.answer({...output,reply:'검토한 값 '+selected});
  const {focus:_,...plain}=f.ask;
  f.command({...plain,requestId:'follow-up'});
  const proposal=await f.answer({...output,ideas:[{...output.ideas[0],[field]:'재인용 '+selected}]});
  const before=f.doc(),log=f.log();
  assert.throws(()=>f.command({action:'adopt',turnId:proposal.id,ideaId:proposal.ideas[0].id}),{status:409});
  assert.deepEqual(f.doc(),before);
  assert.deepEqual(f.log(),log);
});
