import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {setImmediate} from 'node:timers/promises';
import {moduleNode,type BrainOutput,type Op} from '@aflow/core';
import {Brainstorm} from './brainstorm.ts';
import {Editing} from './editing.ts';
import {RoomAccess} from './room-access.ts';
import {Store} from './store.ts';

const text='PRIVATE_HEADING_123\nPRIVATE_BODY_456';
const answer:BrainOutput={reply:'답변',understanding:'요약',ideas:[]};

function fixture(t:TestContext){
  const store=new Store(':memory:'),events:unknown[]=[];
  let timestamp=Date.now();
  const now=()=>timestamp++;
  const editing=new Editing(store,now,(_,event)=>events.push(event));
  const {flow,nodes}=editing.create('첫 생각','concept','brainstorm'),id=flow.id,root=nodes[0].id;
  let resolve!:(output:BrainOutput)=>void,reject!:(error:Error)=>void;
  const brain=new Brainstorm(store,editing,()=>new Promise((done,fail)=>{resolve=done;reject=fail;}),now,(flow,version)=>events.push({flow,version}));
  t.after(()=>{brain.close();store.close();});
  const doc=()=>editing.doc(id),read=()=>brain.read(id);
  const command=(fields:object)=>brain.command(id,'소유자',{version:read().version,rev:doc().flow.rev,...fields});
  const edit=(...ops:Op[])=>editing.edit(id,ops,'편집자',doc().flow.rev,undefined,true);
  const shared=()=>({doc:doc(),log:store.oplog(id,-1,true),events:structuredClone(events)});
  const ask={action:'ask',requestId:'question1',targetId:root,text,lens:'explore'};
  return {id,root,store,editing,answer:(value:BrainOutput)=>resolve(value),fail:()=>reject(new Error(text)),read,doc,command,edit,shared,ask};
}

for(const paused of [false,true])for(const status of ['canceled','error','done']){
  test('첫 자동 질문은 공유 이력과 이벤트에 남기지 않는다 '+(paused?'중지 후 재개 ':'공유 ')+status,async t=>{
    const f=fixture(t);
    f.store.rooms.enable(f.id);
    if(paused)f.store.rooms.pause(f.id);
    const before=f.doc();
    f.command(f.ask);
    const pending=f.shared();
    if(status==='canceled')f.command({action:'cancel',turnId:f.ask.requestId});
    if(status==='error')f.fail();
    else f.answer(answer);
    await setImmediate();
    if(paused)f.store.rooms.enable(f.id);
    const turn=f.read().turns[0];
    assert.equal(turn.status,status);
    assert.equal(turn.text,text);
    for(const snapshot of [pending,f.shared()]){
      assert.doesNotMatch(JSON.stringify(snapshot),/PRIVATE_HEADING|PRIVATE_BODY/);
      assert.deepEqual(snapshot.doc,before);
      assert.deepEqual(snapshot.log,[]);
    }
  });
}

test('공유 직접 쓰기와 비공유 자동 질문은 원래의 첫 생각을 보존한다',t=>{
  for(const manual of [true,false]){
    const f=fixture(t);
    if(manual)f.store.rooms.enable(f.id);
    else f.store.rooms.enable(f.editing.create('다른 보드','concept','brainstorm').flow.id);
    f.command(manual?{action:'write',requestId:'manual01',targetId:f.root,text}:f.ask);
    const {doc,log}=f.shared();
    assert.equal(doc.flow.title,'PRIVATE_HEADING_123');
    assert.equal(doc.nodes[0].body,text);
    if(!manual)f.store.rooms.enable(f.id);
    assert.deepEqual(f.shared().doc,doc);
    assert.deepEqual(f.shared().log,log);
  }
});

async function mapped(t:TestContext,nested=false){
  const f=fixture(t);
  f.store.rooms.enable(f.id);
  if(nested)f.edit({op:'node.add',node:{id:'anchor',title:'기준',kind:'draft',parent:f.root}});
  f.command({...f.ask,structure:true,targetId:nested?'anchor':f.root});
  f.answer({...answer,outline:{title:'작업',parts:text.split('\n').map((quote,i)=>({
    title:i?'확인':'전달',quote,parent:-1,mark:'question',comment:'확인할까요?'
  }))},graph:{steps:[{actor:'가',title:'전달',parts:[0]},{actor:'나',title:'확인',parts:[1]}],
    links:[{from:0,to:1,label:'접수',basis:0}]}});
  await setImmediate();
  const turn=f.read().turns[0],turnId=turn.id,[a,b]=turn.outline!.parts;
  f.command({action:'mark',turnId,nodeId:a.nodeId,decision:'keep'});
  for(const [step,nodeId] of [a.nodeId,b.nodeId].entries())f.command({action:'route',turnId,link:0,step,nodeId});
  f.command({action:'reference',turnId,from:a.nodeId,to:b.nodeId,enabled:true});
  const ledger=f.read();
  assert.equal(ledger.routes?.length,2);
  assert.equal(ledger.references?.length,1);
  assert.equal(ledger.turns[0].outline!.parts[0].decision,'keep');
  return {...f,a,b,ledger};
}

test('원문과 기준 노드, 원문 연결 및 보드 제목 변경을 묶음 전체에서 거부한다',async t=>{
  const f=await mapped(t);
  const before=f.shared();
  const blocked:Op[]=[
    {op:'node.update',id:f.root,set:{title:'새 이름'}},
    {op:'node.update',id:f.root,set:{body:'새 설명'}},
    {op:'node.update',id:f.a.nodeId,set:{title:'덮어쓰기'}},
    {op:'node.update',id:f.b.nodeId,set:{body:'덮어쓰기'}},
    {op:'node.update',id:f.a.nodeId,set:{parent:null}},
    {op:'node.delete',id:f.b.nodeId},
    {op:'edge.update',id:f.a.edgeId,set:{label:'다른 관계'}},
    {op:'edge.update',id:f.b.edgeId,set:{description:'다른 설명'}},
    {op:'edge.update',id:f.b.edgeId,set:{source_port:'out'}},
    {op:'edge.delete',id:f.a.edgeId},
    {op:'flow.update',set:{title:'다른 주제'}},
  ];
  for(const op of blocked){
    assert.throws(()=>f.edit({op:'node.add',node:{id:'extra',title:'임시'}},op),{status:409},JSON.stringify(op));
    assert.deepEqual(f.shared(),before);
    assert.deepEqual(f.read(),f.ledger);
  }
});

test('직접 만든 노드와 선을 편집하고 원문 배치를 바꿔도 개인 원장을 유지한다',async t=>{
  const f=await mapped(t);
  f.edit({op:'node.add',node:{id:'free',title:'직접 추가',kind:'draft'}},
    {op:'edge.add',edge:{id:'own',source:f.a.nodeId,target:'free'}},
    {op:'node.add',node:{id:'temp',title:'임시'}});
  f.edit({op:'node.update',id:'free',set:{title:'공개',body:'설명'}},
    {op:'edge.update',id:'own',set:{label:'검토'}},
    {op:'node.update',id:f.a.nodeId,set:{x:271,y:180,pinned:true}},
    {op:'edge.update',id:f.b.edgeId,set:{style:{width:3}}},
    {op:'node.delete',id:'temp'});
  const doc=f.doc();
  assert.equal(doc.nodes.find(n=>n.id==='free')?.body,'설명');
  assert.equal(doc.edges.find(e=>e.id==='own')?.label,'검토');
  assert.equal(doc.nodes.find(n=>n.id===f.a.nodeId)?.x,271);
  assert.deepEqual(f.read(),f.ledger);
  assert.deepEqual(f.doc(),doc);
  assert.doesNotMatch(JSON.stringify(f.shared()),/PRIVATE_HEADING|PRIVATE_BODY/);
});

test('기준 노드 위의 제목과 경로를 지키고 무관한 공개 편집은 허용한다',async t=>{
  const f=await mapped(t,true);
  assert.throws(()=>f.edit({op:'node.update',id:f.root,set:{title:'상위 변경'}}),{status:409});
  assert.throws(()=>f.edit({op:'node.delete',id:f.root}),{status:409});
  f.edit({op:'node.update',id:f.root,set:{body:'공개 설명'}});
  assert.deepEqual(f.read(),f.ledger);
});

test('직접 만든 노드와 원문 연결의 ID가 같아도 서로의 편집을 구분한다',async t=>{
  const f=await mapped(t);
  f.edit({op:'node.add',node:{id:f.a.edgeId,title:'별도 노드',kind:'draft'}});
  f.edit({op:'node.update',id:f.a.edgeId,set:{title:'일반 노드 변경'}});
  assert.deepEqual(f.read(),f.ledger);
});

test('현재 관계도의 연결 레이블 한 개만 개인 원장에 저장한다',async t=>{
  const f=await mapped(t),before=f.shared();
  const turn=f.ledger.turns[0],label='PRIVATE_LINK_RENAME';
  const rename={action:'renameLink',turnId:turn.id,link:0,label,previous:'접수'};
  const expected=structuredClone(f.ledger);
  expected.version++;
  expected.retiredLinkLabels=['접수',label];
  expected.turns[0].graph!.links[0].label=label;
  assert.deepEqual(f.command(rename),expected);
  assert.deepEqual(f.read(),expected);
  assert.deepEqual(f.shared(),{...before,events:[...before.events,{flow:f.id,version:expected.version}]});
  assert.deepEqual(f.command({...rename,previous:label}),expected);

  for(const invalid of [{label:' '},{label:'가'.repeat(25)},{label:'한\n줄'},{link:0.1},{link:-1}])
    assert.throws(()=>f.command({...rename,previous:label,...invalid}),{status:400});
  for(const conflict of [{previous:'접수'},{previous:label,link:1},{previous:label,version:f.ledger.version},
    {previous:label,rev:before.doc.flow.rev-1}])
    assert.throws(()=>f.command({...rename,...conflict}),{status:409});
  const maxLabel='가'.repeat(24);
  assert.equal(f.command({...rename,label:maxLabel,previous:label}).turns[0].graph!.links[0].label,maxLabel);
});

async function regenerate(f:Awaited<ReturnType<typeof mapped>>){
  const source=f.ledger.turns[0],graph=structuredClone(source.graph!);
  graph.links[0].basis=1;
  graph.links.push({from:1,to:0,basis:0,label:'PRIVATE_RETRY'});
  f.command({...f.ask,structure:true,sourceTurn:source.id,requestId:'newplan1'});
  f.answer({...answer,graph});
  await setImmediate();
  return f.read().turns.at(-1)!;
}

test('관계도를 다시 그린 뒤에는 이전 관계도의 연결을 수정할 수 없다',async t=>{
  const f=await mapped(t),plan=await regenerate(f),before=f.read();
  const rename={action:'renameLink',turnId:f.ask.requestId,link:0,label:'새 설명',previous:'접수'};
  assert.throws(()=>f.command(rename),{status:409});
  assert.deepEqual(f.read(),before);
  const updated=f.command({...rename,turnId:plan.id});
  assert.deepEqual(updated.turns[0],before.turns[0]);
  assert.equal(updated.turns[1].graph!.links[0].label,'새 설명');
  assert.deepEqual(updated.turns[1].graph!.links[1],{from:1,to:0,basis:0,label:'PRIVATE_RETRY'});
  f.editing.edit(f.id,[{op:'node.update',id:f.b.nodeId,set:{body:'편집한 내용'}}],'소유자');
  assert.throws(()=>f.command({...rename,turnId:plan.id,previous:'새 설명'}),{status:409});
});

test('브랜치 주석은 연결의 근거 노드를 사용하며 연결 0을 모듈과 구분한다',async t=>{
  const f=await mapped(t),plan=await regenerate(f);
  f.command({action:'renameLink',turnId:plan.id,link:0,label:'PRIVATE_LINK',previous:'접수'});
  const {turns}=f.read(),source=turns[0],anchor={map:plan.createdAt,step:0,link:0};
  assert.equal(moduleNode(source,turns,plan.createdAt,0),f.a.nodeId);
  assert.equal(moduleNode(source,turns,plan.createdAt,0,0),f.b.nodeId);
  assert.equal(moduleNode(source,turns,source.createdAt,0,0),undefined);
  assert.equal(moduleNode({...source,graph:undefined},[],source.createdAt,0,0),undefined);
  const comment={target_type:'node',target_id:f.b.nodeId,body:'확인할 내용',anchor:{
    module:anchor,quote:source.text,source:'PRIVATE_LINK',target:'PRIVATE_RETRY',
  }};
  const access=new RoomAccess(f.store,Buffer.from('owner-secret'));
  const owner=access.authenticate('owner-secret'),{token}=access.issue(f.id,'편집자');
  const editor=access.authenticate(token,true);
  const create=(body:Record<string,unknown>)=>f.editing.createThread(f.id,access.actor(owner,''),body,owner.role==='owner');
  assert.throws(()=>f.editing.createThread(f.id,access.actor(editor,''),comment,editor.role==='owner'),{status:403});
  assert.throws(()=>create({...comment,target_id:f.a.nodeId}),{status:409});
  assert.throws(()=>create({...comment,target_type:'edge',target_id:f.b.edgeId}),{status:409});
  for(const invalid of [{map:source.createdAt},{step:1},{step:-1},{link:2},{link:-1},{link:0.5},{link:null},{link:'0'}])
    assert.throws(()=>create({...comment,anchor:{module:{...anchor,...invalid}}}),{status:409});
  assert.deepEqual(f.store.threads(f.id),[]);

  const thread=create(comment);
  assert.deepEqual(thread.anchor.module,anchor);
  assert.equal(thread.anchor.quote,undefined);
  assert.equal(thread.anchor.source,undefined);
  assert.equal(thread.anchor.target,undefined);
  assert.equal(thread.target_id,f.b.nodeId);
  const replyPath='/threads/'+thread.id+'/messages';
  access.authorize(editor,'POST',replyPath,[thread.id],{},new URLSearchParams());
  f.editing.reply(thread.id,access.actor(editor,''),'확인했습니다.');
  const [stored]=f.store.threads(f.id);
  assert.deepEqual(stored.anchor.module,anchor);
  assert.equal(stored.messages[1].body,'확인했습니다.');
  assert.doesNotMatch(JSON.stringify([stored,f.shared()]),/PRIVATE_/);

  const module=create({...comment,target_id:f.a.nodeId,anchor:{module:{map:plan.createdAt,step:0}}});
  assert.deepEqual(module.anchor.module,{map:plan.createdAt,step:0});
  assert.equal(module.anchor.quote,f.a.title);
});
