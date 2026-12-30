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

async function fixture(t:TestContext,initial=plan){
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
  const turn=await answer(initial),parts=turn.outline!.parts;
  const send={action:'route',turnId:turn.id,link:0,step:0,nodeId:parts[0].nodeId};
  const project={...draw,requestId:'project01',sourceTurn:turn.id};
  const ref=(from:number,to:number,enabled=true,turnId=turn.id)=>({action:'reference',turnId,from:parts[from].nodeId,to:parts[to].nodeId,enabled});
  let serial=0;
  const ask=(index:number,step?:number,turnId=turn.id)=>command({...draw,text:'점검',structure:false,
    requestId:'question'+(++serial),targetId:parts[index].nodeId,stage:step===undefined?undefined:{turnId,step}});
  return {read,command,answer,inputs,signals,doc,log,edit,ref,ask,project,turn,parts,send,stored:()=>store.setting(`brain:${id}`)};
}

test('실행 선과 별개로 원본 하나를 여러 곳에서 읽고 연쇄 참조하며 해제할 수 있다',async t=>{
  const f=await fixture(t),doc=f.doc(),log=f.log();
  const routed=f.command(f.send);
  const one=f.command(f.ref(0,2));
  assert.equal(one.version,routed.version+1);
  assert.deepEqual(f.command(f.ref(0,2)),one);
  f.command(f.ref(0,1));
  f.command(f.ref(2,3));
  assert.equal(f.stored()?.references?.length,3);
  assert.doesNotMatch(JSON.stringify(f.read().references),/RAW_|창구|심사/);
  for(const bad of [f.ref(3,0),f.ref(2,0),f.ref(1,1),{...f.ref(0,1),from:f.turn.targetId},
    {...f.ref(0,1),to:'another-board'},f.ref(0,1,true,'other-turn'),{...f.ref(0,1),rev:0},{...f.ref(0,1),version:0}])
    assert.throws(()=>f.command(bad),{status:409});
  for(const patch of [{from:null},{to:''},{enabled:1},{enabled:undefined},{turnId:0},{quote:'위조'}])
    assert.throws(()=>f.command({...f.ref(0,1),...patch}),{status:400});
  const cleared=f.command(f.ref(0,2,false));
  assert.equal(cleared.references?.length,2);
  assert.deepEqual(f.command(f.ref(0,2,false)),cleared);
  assert.deepEqual(cleared.routes,routed.routes);
  assert.deepEqual(f.doc(),doc);
  assert.deepEqual(f.log(),log);
  assert.equal(f.inputs.length,1);
});

test('일반 질문과 단계 질문에서 상류 참조만 원본에서 읽는 쪽 순서로 전달한다',async t=>{
  const f=await fixture(t);
  f.command(f.ref(0,2));f.command(f.ref(2,3));f.command(f.ref(0,1));
  for(const step of [undefined,2]){
    f.ask(3,step);
    const input=f.inputs.at(-1)!,notes=input.neighbors.join(' ');
    assert.match(notes,/창구 → 심사/);
    assert.match(notes,/심사 → 인도/);
    assert.doesNotMatch(notes,/담당자|RAW_/);
    assert.ok(!notes.includes(f.parts[0].nodeId));
    if(step!==undefined)assert.doesNotMatch(promptFor(input),/RAW_/);
    await f.answer(result);
  }
  f.ask(0);
  assert.doesNotMatch(f.inputs.at(-1)!.neighbors.join(' '),/참조/);
});

for(const enabled of [true,false])test('참조 변경은 읽는 쪽과 연쇄 의존하는 질문만 무효화한다 '+enabled,async t=>{
  const f=await fixture(t);
  f.command(f.ref(2,3));
  if(!enabled)f.command(f.ref(0,2));
  for(const index of [0,1,2,3]){
    f.ask(index);
    await f.answer(result);
  }
  f.ask(3,2);
  f.command(f.ref(0,2,enabled));
  assert.ok(f.signals.at(-1)?.aborted);
  await f.answer(result);
  const turns=f.read().turns.slice(1);
  assert.deepEqual(turns.map(turn=>turn.status),['done','done','stale','stale','stale']);
  assert.throws(()=>f.command({action:'adopt',turnId:turns[3].id,ideaId:turns[3].ideas[0].id}),{status:409});
  assert.equal(turns[4].ideas.length,0);
});

test('재생성한 그래프의 참조는 원래 그래프의 단계와 섞지 않는다',async t=>{
  const f=await fixture(t);
  f.command(f.project);
  const owner=await f.answer({...plan,outline:undefined});
  f.ask(2,1);
  await f.answer(result);
  f.command(f.ref(0,2,true,owner.id));
  assert.equal(f.read().turns.at(-1)?.status,'done');
  f.ask(2,1,owner.id);
  assert.match(f.inputs.at(-1)!.neighbors.join(' '),/창구 → 심사/);
  await f.answer(result);
  f.ask(2,1);
  assert.doesNotMatch(f.inputs.at(-1)!.neighbors.join(' '),/참조/);
});

for(const reason of ['node','edge','delete','undo'])test('원문 구조 무효화 시 참조와 의존 제안도 제거한다 '+reason,async t=>{
  const f=await fixture(t);
  f.command(f.ref(0,2));
  if(reason==='undo')f.command({action:'undoOutline',turnId:f.turn.id});
  else{
    f.ask(2);
    await f.answer(result);
    f.edit({op:'node.update',id:f.parts[1].nodeId,set:{x:500}});
    assert.equal(f.read().references?.length,1);
    if(reason==='node')f.edit({op:'node.update',id:f.parts[1].nodeId,set:{title:'수정'}});
    if(reason==='edge')f.edit({op:'edge.update',id:f.parts[1].edgeId,set:{label:'수정'}});
    if(reason==='delete')f.edit({op:'node.delete',id:f.parts[1].nodeId});
    assert.equal(f.read().turns.at(-1)?.status,'stale');
  }
  assert.equal(f.read().references?.length??0,0);
  assert.equal(f.stored()?.references?.length??0,0);
  assert.throws(()=>f.command(f.ref(0,2)),{status:409});
});

test('선택 단계의 다른 파트도 참조를 읽되 무관한 노드의 지연 응답은 살린다',async t=>{
  const f=await fixture(t);
  f.ask(3);
  f.command(f.ref(0,1));
  assert.equal(f.signals.at(-1)?.aborted,false);
  assert.equal((await f.answer(result)).status,'done');
  f.ask(0,0);
  assert.match(f.inputs.at(-1)!.neighbors.join(' '),/창구 → 담당자/);
  await f.answer(result);
  f.command(f.ref(0,1,false));
  assert.deepEqual(f.read().turns.slice(1).map(turn=>turn.status),['done','stale']);
  assert.equal(f.stored()?.references?.length??0,0);
});

test('여러 경로로 같은 원본을 읽어도 참조마다 한 번만 전달하고 공개 채택을 검사한다',async t=>{
  const f=await fixture(t);
  for(const pair of [[0,1],[0,2],[1,3],[2,3]])f.command(f.ref(pair[0],pair[1]));
  f.ask(3,2);
  const notes=f.inputs.at(-1)!.neighbors.filter(note=>note.startsWith('참조'));
  assert.equal(notes.length,4);
  assert.equal(new Set(notes).size,4);
  const turn=await f.answer({...result,ideas:[{...result.ideas[0],why:'근거 RAW_0'}]});
  assert.throws(()=>f.command({action:'adopt',turnId:turn.id,ideaId:turn.ideas[0].id}),{status:409});
  assert.doesNotMatch(JSON.stringify([f.doc(),f.log()]),/RAW_/);
});

test('재생성본의 참조 해제 후 일반 질문에 이전 참조가 남지 않는다',async t=>{
  const f=await fixture(t);
  f.command(f.ref(0,2));
  f.command(f.project);
  const owner=await f.answer({...plan,outline:undefined});
  f.command(f.ref(1,2,true,owner.id));
  f.command(f.ref(1,2,false,owner.id));
  f.ask(2);
  assert.doesNotMatch(f.inputs.at(-1)!.neighbors.join(' '),/참조/);
  f.command(f.ref(0,2,false));
  assert.equal(f.signals.at(-1)?.aborted,false);
  assert.equal((await f.answer(result)).status,'done');
  f.command(f.ref(0,2));
  assert.equal(f.read().turns.at(-1)?.status,'done');
  f.command(f.ref(1,2,true,owner.id));
  assert.equal(f.read().turns.at(-1)?.status,'stale');
  f.ask(2,1);
  assert.match(f.inputs.at(-1)!.neighbors.join(' '),/창구 → 심사/);
});

test('다른 부모 아래 동명 원본 두 개를 번호로 구별하고 모델에는 ID를 숨긴다',async t=>{
  const initial=structuredClone(plan),parts=initial.outline!.parts;
  parts[1].title=parts[3].title='검토';
  parts[1].parent=0;parts[3].parent=2;
  const f=await fixture(t,initial);
  f.command(f.ref(1,2));f.command(f.ref(3,2));
  for(const step of [undefined,1]){
    f.ask(2,step);
    const data=JSON.parse(promptFor(f.inputs.at(-1)!).split('\n').at(-1)!);
    const notes=data.neighbors.filter((s:string)=>s.startsWith('참조'));
    assert.equal(notes.length,2);
    assert.equal(new Set(notes).size,2);
    assert.ok(notes.every((s:string)=>s.includes('검토')&&s.includes('심사')));
    for(const p of f.parts)assert.ok(!JSON.stringify(data).includes(p.nodeId));
    assert.doesNotMatch(notes.join(' '),/RAW_/);
    await f.answer(result);
  }
});

test('그래프 교체 시 일반 제안만 만료하고 과거 참조 제거는 현재 일반 제안을 건드리지 않는다',async t=>{
  const f=await fixture(t);
  f.command(f.ref(0,2));
  f.ask(2);await f.answer(result);
  f.ask(2,1);await f.answer(result);
  f.command(f.project);await f.answer({...plan,outline:undefined});
  assert.deepEqual(f.read().turns.slice(1,3).map(q=>q.status),['stale','done']);
  f.ask(2);await f.answer(result);
  f.edit({op:'node.update',id:f.parts[3].nodeId,set:{title:'바꿈'}});
  assert.equal(f.read().turns.at(-1)?.status,'done');
});

test('재생성 실패 시 마지막 유효 그래프와 그 참조로 만든 제안을 유지한다',async t=>{
  const f=await fixture(t);
  f.command(f.ref(0,2));
  f.ask(2);await f.answer(result);
  f.command(f.project);
  assert.equal((await f.answer({...plan,outline:undefined,graph:undefined})).status,'error');
  assert.equal(f.read().turns[1].status,'done');
  f.ask(2);
  assert.match(f.inputs.at(-1)!.neighbors.join(' '),/창구 → 심사/);
});
