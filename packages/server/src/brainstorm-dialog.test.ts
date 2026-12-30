import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {setImmediate} from 'node:timers/promises';
import {brainRequest,defaultBrain,type BrainInput,type BrainOutput,type Op} from '@aflow/core';
import {Brainstorm} from './brainstorm.ts';
import {Editing} from './editing.ts';
import {Store} from './store.ts';

const output:BrainOutput={reply:'구조',understanding:'기지',ideas:[],outline:{title:'시설',parts:[
  {title:'온실',quote:'온실을 지어요',parent:-1,mark:'none',comment:''},
  {title:'물',quote:'물은 순환',parent:0,mark:'risk',comment:'얼지 않나요?'},
  {title:'정원',quote:'정원에 꽃',parent:-1,mark:'alternative',comment:'넓혀 볼까요?'}
]}};
function fixture(t:TestContext){
  const store=new Store(':memory:'),editing=new Editing(store,Date.now,()=>{});
  const {flow,nodes}=editing.create('첫 생각','concept','brainstorm'),root=nodes[0].id,id=flow.id;
  const inputs:BrainInput[]=[];
  let finish!:(o:BrainOutput)=>void;
  const brain=new Brainstorm(store,editing,input=>new Promise(resolve=>{inputs.push(input);finish=resolve;}),Date.now,()=>{});
  t.after(()=>{brain.close();store.close();});
  const read=()=>brain.read(id),doc=()=>editing.doc(id);
  const command=(fields:object)=>brain.command(id,'test',{version:read().version,rev:doc().flow.rev,...fields});
  const ask={action:'ask',targetId:root,requestId:'question1',text:'  온실을 지어요\n물은 순환\n정원에 꽃  ',lens:'explore',structure:true};
  const answer=async(value=output)=>{finish(value);await setImmediate();return read().turns.at(-1)!;};
  const edit=(...ops:Op[])=>editing.edit(id,ops,'test');
  const undo={action:'undoOutline',turnId:ask.requestId};
  return {read,doc,command,ask,answer,edit,inputs,root,undo,store,id,brain,editing};
}
test('잠금과 일회 심층 요청을 기록하고 요청 번호 재사용 때 모델과 방식을 대조한다',async t=>{
  const f=fixture(t),config={...defaultBrain,effort:'medium' as const};
  for(const bad of [{model:'--config'},{agent:'other'},{locked:1},{effort:'ultra'}])
    assert.throws(()=>f.command({action:'config',config:{...config,...bad}}),{status:400});
  f.command({action:'config',config});
  const expected=brainRequest(config,'challenge',true);
  const ask={...f.ask,lens:'challenge',deep:true,expected};
  assert.throws(()=>f.command({...ask,expected:brainRequest(config,'challenge')}),{status:409});
  const pending=f.command(ask);
  assert.deepEqual(f.command(ask),pending);
  for(const patch of [{structure:false},{deep:false},{expected:{...expected,model:'gpt-6-luna'}}])
    assert.throws(()=>f.command({...ask,...patch}),{status:409});
  assert.deepEqual(f.inputs.map(i=>i.request),[expected]);
  assert.deepEqual((await f.answer()).request,expected);
  f.command({...f.ask,requestId:'question2',lens:'challenge'});
  assert.deepEqual(f.inputs[1].request,{model:config.model,effort:'medium',reason:'board'});
});
test('원문과 실선 구조를 보존하고 표시만 다음 대화에 전달한다',async t=>{
  const f=fixture(t),text=f.ask.text.padEnd(12000,'가');
  assert.throws(()=>f.command({...f.ask,text:text+'가'}),{status:400});
  f.command({...f.ask,text});
  assert.equal(f.inputs[0].text,text);
  assert.deepEqual(f.inputs[0].request,brainRequest(defaultBrain,'explore'));
  const turn=await f.answer(),before=f.doc(),parts=turn.outline!.parts;
  assert.equal(turn.text,text);
  assert.equal(before.flow.rev,2);
  assert.equal(before.nodes[0].body,'');
  assert.equal(before.nodes[0].title,output.outline!.title);
  assert.equal(before.flow.title,output.outline!.title);
  assert.deepEqual(parts.map(p=>p.quote),output.outline!.parts.map(p=>p.quote));
  assert.deepEqual(before.nodes.slice(1).map(n=>[n.parent,n.title,n.body,n.kind]),
    parts.map(p=>[p.parent<0?f.root:parts[p.parent].nodeId,p.title,'','draft']));
  assert.ok(before.edges.every(e=>e.style?.pattern==='solid'));
  const mark=(index:number,decision:string)=>f.command({action:'mark',turnId:turn.id,nodeId:parts[index].nodeId,decision});
  mark(0,'keep');mark(1,'discuss');mark(2,'keep');mark(2,'open');
  assert.deepEqual(f.doc(),before);
  f.command({...f.ask,requestId:'question2',structure:false});
  assert.deepEqual(f.inputs[1].decisions,[{title:'온실',decision:'keep',comment:''},{title:'물',decision:'discuss',comment:'얼지 않나요?'}]);
});
test('선택한 그룹과 자유 배치에서 원래 문서를 보존하고 한 번에 되돌린다',async t=>{
  const f=fixture(t);
  f.command({action:'write',requestId:'manual01',targetId:f.root,text:'기지'});
  f.edit({op:'node.add',node:{id:'g',kind:'group'}},{op:'node.update',id:f.root,set:{group:'g'}},
    {op:'flow.update',set:{arrange:'free',layout:'TB'}});
  const before=f.doc();
  f.command(f.ask);
  const turn=await f.answer(),doc=f.doc();
  assert.equal(turn.outline?.appliedRev,before.flow.rev+1);
  assert.ok(doc.nodes.slice(2).every(n=>n.group==='g'));
  assert.equal(new Set(doc.nodes.slice(2).map(n=>[n.x,n.y].join())).size,3);
  assert.equal(f.command(f.undo).turns.at(-1)?.outline?.undone,true);
  assert.deepEqual(f.doc().nodes,before.nodes);
  assert.deepEqual(f.doc().edges,before.edges);
  assert.throws(()=>f.command(f.undo),{status:409});
});
for(const bad of [{quote:'없는 원문'},{parent:1},{mark:'unknown'},{title:'온실',parent:-1}]){
  test('잘못된 구조 전체를 거부한다 '+JSON.stringify(bad),async t=>{
    const f=fixture(t);f.command(f.ask);
    const before=f.doc(),value=structuredClone(output);
    Object.assign(value.outline!.parts[1],bad);
    assert.equal((await f.answer(value)).status,'error');
    assert.deepEqual(f.doc(),before);
  });
}
for(const reason of ['edit','replace','edge','child']){
  test('후속 변경을 보존한다 '+reason,async t=>{
    const f=fixture(t);f.command(f.ask);
    const turn=await f.answer(),part=turn.outline!.parts[1],id=part.nodeId;
    if(reason==='edit')f.edit({op:'node.update',id,set:{body:'수정'}});
    if(reason==='edge')f.edit({op:'edge.update',id:part.edgeId,set:{label:'수정'}});
    if(reason==='child')f.edit({op:'node.add',node:{id:'child',parent:id}});
    if(reason==='replace')f.edit({op:'node.delete',id},{op:'node.add',node:f.doc().nodes.find(n=>n.id===id)!},
      {op:'edge.add',edge:f.doc().edges.find(e=>e.id===part.edgeId)!});
    const before=f.doc();
    assert.throws(()=>f.command(f.undo),{status:409});
    if(reason!=='child')assert.throws(()=>f.command({action:'mark',turnId:turn.id,nodeId:id,decision:'keep'}),{status:409});
    assert.deepEqual(f.doc(),before);
  });
}

for(const reason of ['cancel','restart','edit','storage']){
  test('구조가 뒤늦게 반영되거나 일부만 저장되지 않는다 '+reason,async t=>{
    const f=fixture(t);
    f.command(f.ask);
    if(reason==='cancel')f.command({action:'cancel',turnId:f.ask.requestId});
    if(reason==='restart')f.brain.close();
    if(reason==='edit')f.edit({op:'node.update',id:f.root,set:{body:'수정'}});
    if(reason==='storage')t.mock.method(f.store,'setSetting',()=>{throw new Error('가상 장애');},{times:1});
    const before=f.doc();
    const turn=await f.answer();
    assert.equal(turn.status,reason==='cancel'?'canceled':reason==='edit'?'stale':'error');
    assert.equal(turn.outline,undefined);
    assert.deepEqual(f.doc(),before);
    assert.equal(turn.text,f.ask.text);
    assert.equal(f.store.oplog(f.id,before.flow.rev).length,0);
  });
}
test('기존 노드의 본문을 지키며 하위에 붙이고 대화가 이어진 구조를 보호한다',async t=>{
  const f=fixture(t);
  f.command({action:'write',requestId:'manual01',targetId:f.root,text:'기지'});
  const selected=f.command({action:'write',requestId:'manual02',targetId:f.root,text:'시설\n설명'}).turns[1].ideas[0].nodeId!;
  const before=f.doc();
  f.command({...f.ask,targetId:selected});
  const turn=await f.answer(),doc=f.doc();
  assert.deepEqual(doc.nodes.slice(0,2),before.nodes);
  assert.equal(doc.nodes[2].parent,selected);
  f.command({...f.ask,targetId:turn.outline!.parts[1].nodeId,requestId:'question2',structure:false});
  assert.throws(()=>f.command(f.undo),{status:409});
});
test('과거 모델 미기재를 유지하고 보드마다 별도 설정을 사용한다',async t=>{
  const f=fixture(t);
  const ask={...f.ask,structure:false};
  f.command(ask);
  await f.answer({ideas:[],reply:'답',understanding:'기지'});
  const old=f.read();
  delete old.turns[0].request;
  f.store.setSetting(`brain:${f.id}`,old);
  assert.throws(()=>f.command({...ask,expected:brainRequest(defaultBrain,'explore')}),{status:409});
  const config={...defaultBrain,locked:false};
  f.command({action:'config',config});
  f.command({...ask,lens:'narrow',requestId:'question2'});
  assert.equal(f.inputs[1].request?.reason,'review');
  assert.equal(f.read().turns[0].request,undefined);
  const other=f.editing.create('첫 생각','concept','brainstorm');
  f.brain.command(other.flow.id,'test',{...ask,targetId:other.nodes[0].id,rev:0,version:0});
  assert.deepEqual(f.inputs[2].request,brainRequest(defaultBrain,'explore'));
});
test('응답 방식이 다르거나 주석 규칙을 위반하면 문서에 반영하지 않는다',async t=>{
  const f=fixture(t);
  f.command(f.ask);
  const bad=structuredClone(output);
  bad.outline!.parts[1].comment='';
  assert.equal((await f.answer(bad)).status,'error');
  f.command({...f.ask,requestId:'question2',structure:false});
  assert.equal((await f.answer()).status,'error');
  assert.equal(f.doc().nodes.length,1);
});
test('잘못 지정된 모드나 모델은 기본 요청으로 대체하지 않는다',t=>{
  const f=fixture(t);
  for(const patch of [{model:'gpt-6-luna'},{request:{model:'gpt-6-luna'}},{deep:'false'},{structure:1},{action:'write'}])
    assert.throws(()=>f.command({...f.ask,...patch}),{status:400});
  assert.equal(f.inputs.length,0);
  assert.deepEqual(f.read(),{version:0,turns:[]});
  assert.equal(f.doc().flow.rev,0);
});
test('삭제한 원안의 표시를 다음 질문에 전달하지 않는다',async t=>{
  const f=fixture(t);
  f.command(f.ask);
  const turn=await f.answer(),nodeId=turn.outline!.parts[1].nodeId;
  f.command({action:'mark',turnId:turn.id,nodeId,decision:'keep'});
  f.edit({op:'node.delete',id:nodeId});
  f.command({...f.ask,structure:false,requestId:'question2'});
  assert.deepEqual(f.inputs[1].decisions,[]);
  assert.equal(f.read().turns[0].outline!.parts[1].detached,true);
  assert.throws(()=>f.command(f.undo),{status:409});
});
test('진행 중인 구조 요청의 버전이 바뀌면 먼저 저장된 설정을 지킨다',async t=>{
  const f=fixture(t);f.command(f.ask);
  const config={...defaultBrain,model:'gpt-6-luna' as const};
  f.command({action:'config',config});
  assert.equal((await f.answer()).status,'stale');
  assert.equal(f.doc().nodes.length,1);
  assert.deepEqual(f.read().config,config);
  assert.equal(f.read().turns[0].request?.model,defaultBrain.model);
});

test('가지 이동과 글자색 변경은 원문과 논의 결정을 없애지 않는다',async t=>{
  const f=fixture(t);f.command(f.ask);
  const turn=await f.answer(),id=turn.outline!.parts[1].nodeId;
  f.command({action:'mark',turnId:turn.id,nodeId:id,decision:'keep'});
  f.edit({op:'node.update',id,set:{x:490,y:210,pinned:true,style:{fill:'#141414'}}});
  assert.equal(f.read().turns[0].outline!.parts[1].decision,'keep');
  assert.throws(()=>f.command(f.undo),{status:409});
});

test('대기 중 같은 보드에 무관한 메모를 붙여도 입력과 관계도를 보존한다',async t=>{
  const f=fixture(t);f.command(f.ask);
  f.command({action:'write',targetId:f.root,requestId:'memo0001',text:'추후 확인'});
  await f.answer();
  const turn=f.read().turns[0];
  assert.equal(turn.status,'done');
  assert.equal(turn.outline?.parts.length,3);
  assert.ok(f.doc().nodes.some(n=>n.title==='추후 확인'));
});

test('보드 제목 변경은 결정을 유지하고 선택한 항목의 근거만 원장에서 가져온다',async t=>{
  const f=fixture(t);f.command(f.ask);
  const turn=await f.answer(),part=turn.outline!.parts[1];
  f.command({action:'mark',turnId:turn.id,nodeId:part.nodeId,decision:'keep'});
  f.edit({op:'flow.update',set:{title:'가상 기지'}});
  assert.equal(f.read().turns[0].outline!.parts[1].decision,'keep');
  f.command({...f.ask,structure:false,text:'다음 질문',targetId:part.nodeId,requestId:'question2'});
  assert.equal(f.inputs[1].target.body,part.quote);
  assert.equal(f.inputs[1].decisions![0].decision,'keep');
  assert.equal(f.doc().nodes.find(n=>n.id===part.nodeId)!.body,'');
});
for(const reason of ['body','replace','title']){
  test('원래 대상이 변경되면 구조와 결정의 연결을 해제한다 '+reason,async t=>{
    const f=fixture(t);f.command(f.ask);
    const turn=await f.answer(),part=turn.outline!.parts[1];
    f.command({action:'mark',turnId:turn.id,nodeId:part.nodeId,decision:'keep'});
    const doc=f.doc();
    if(reason==='replace')f.edit({op:'node.delete',id:f.root},{op:'node.add',node:doc.nodes[0]});
    else f.edit({op:'node.update',id:f.root,set:{[reason]:'사용자 변경'}});
    assert.equal(f.read().turns[0].outline!.parts[1].detached,true);
    assert.throws(()=>f.command(f.undo),{status:409});
  });
}
const proposal:BrainOutput={reply:'다음 단계',understanding:'가상 기지',ideas:[{title:'난방',kind:'idea',why:'난방이 필요합니다.'}]};
for(const stage of ['pending','done'])for(const decision of ['discuss','open','keep']){
  test('결정이 실제 바뀐 경우에만 이전 제안 채택을 막는다 '+stage+' '+decision,async t=>{
    const f=fixture(t);f.command(f.ask);
    const turn=await f.answer(),part=turn.outline!.parts[1];
    const mark={action:'mark',turnId:turn.id,nodeId:part.nodeId,decision:'keep'};
    f.command(mark);
    f.command({...f.ask,structure:false,text:'다음 질문',requestId:'question2'});
    if(stage==='done')await f.answer(proposal);
    const before=f.read();
    f.command({...mark,decision});
    if(stage==='pending')await f.answer(proposal);
    const result=f.read().turns[1];
    const adopt={action:'adopt',turnId:result.id,ideaId:result.ideas[0]?.id};
    if(decision==='keep'){
      if(stage==='done')assert.deepEqual(f.read(),before);
      assert.equal(result.status,'done');
      f.command(adopt);
    }else{
      assert.equal(result.status,'stale');
      assert.throws(()=>f.command(adopt),{status:409});
      if(stage==='pending')assert.deepEqual(result.ideas,[]);
    }
  });
}
test('대기 중 수정한 첫 노드의 제목과 본문을 덮어쓰지 않는다',async t=>{
  const f=fixture(t);f.command(f.ask);
  f.edit({op:'node.update',id:f.root,set:{title:'수정 제목',body:'사용자 원문'}});
  const doc=f.doc();
  assert.equal((await f.answer()).status,'stale');
  assert.deepEqual(f.doc(),doc);
});
for(const stage of ['pending','done']){
  test('표시된 근거 삭제 시 이전 결정으로 만든 제안을 차단한다 '+stage,async t=>{
    const f=fixture(t);f.command(f.ask);
    const turn=await f.answer(),part=turn.outline!.parts[1];
    f.command({action:'mark',turnId:turn.id,nodeId:part.nodeId,decision:'discuss'});
    f.command({...f.ask,structure:false,text:'다음 질문',requestId:'question2'});
    if(stage==='done')await f.answer(proposal);
    f.edit({op:'node.delete',id:part.nodeId});
    if(stage==='pending')await f.answer(proposal);
    const result=f.read().turns[1];
    assert.equal(result.status,'stale');
    assert.throws(()=>f.command({action:'adopt',turnId:result.id,ideaId:result.ideas[0]?.id}),{status:409});
    f.command({...f.ask,structure:false,text:'새 질문',requestId:'question3'});
    assert.deepEqual(f.inputs[2].decisions,[]);
  });
}

test('기존 주제가 임시 제목과 같아도 제목과 원문을 보존한다',async t=>{
  const f=fixture(t);
  f.command({action:'write',requestId:'manual01',targetId:f.root,text:'내 구상\n직접 쓴 본문'});
  const before=f.doc();
  f.command(f.ask);
  await f.answer();
  assert.equal(f.doc().flow.title,before.flow.title);
  assert.deepEqual(f.doc().nodes[0],before.nodes[0]);
  assert.equal(f.store.oplog(f.id,before.flow.rev).flatMap(row=>row.ops).some(op=>op.op.endsWith('.update')),false);
});

test('undo restores deleted outline and relationship evidence after a detached read', async t => {
  const f = fixture(t);
  const graph = { steps: [
    { title: '시설', actor: '조성팀', parts: [0, 1] }, { title: '정원', actor: '관리팀', parts: [2] },
  ], links: [{ from: 0, to: 1, label: '공간 전달', basis: 1 }] };
  f.command(f.ask);
  const source = await f.answer({ ...output, graph });
  const part = source.outline!.parts[0], child = source.outline!.parts[1];
  f.command({ action: 'route', turnId: source.id, step: 0, link: 0, nodeId: child.nodeId });
  f.command({ action: 'mark', turnId: source.id, nodeId: part.nodeId, decision: 'keep' });
  const doc = f.doc(), node = doc.nodes.find(n => n.id === part.nodeId)!;
  const edges = doc.edges.filter(e => e.source === node.id || e.target === node.id);
  f.edit({ op: 'node.delete', id: node.id });
  assert.equal(f.read().turns[0].outline!.parts[0].detached, true);
  assert.equal(f.read().turns[0].graph, undefined);
  f.edit({ op: 'node.add', node }, { op: 'node.update', id: child.nodeId, set: { parent: node.id } },
    ...edges.map(edge => ({ op: 'edge.add' as const, edge })));
  const restored = f.read().turns[0];
  assert.ok(restored.outline?.parts.every(row => !row.detached));
  assert.equal(restored.outline!.parts[0].decision, 'keep');
  assert.deepEqual(restored.graph, graph);
  assert.deepEqual(f.read().routes, [{ turnId: source.id, step: 0, link: 0, nodeId: child.nodeId }]);
  f.command({ ...f.ask, targetId: part.nodeId, requestId: 'question2', structure: false });
  assert.equal(f.inputs[1].target.body, part.quote);
});

test('보드가 따로 고르지 않으면 내 모델로 묻고, 보드에서 고르면 그 보드만 바뀐다',async t=>{
  const f=fixture(t);
  f.store.setSetting('assistant',{agent:'claude',model:'opus',effort:'max'});
  f.command({...f.ask,structure:false});
  assert.deepEqual(f.inputs[0].request,{agent:'claude',model:'opus',effort:'max',reason:'board'});
  f.command({action:'cancel',turnId:f.ask.requestId});
  f.command({action:'config',config:{agent:'claude',model:'sonnet',effort:'low',locked:true}});
  f.command({...f.ask,structure:false,requestId:'question2'});
  assert.equal(f.inputs[1].request!.model,'sonnet');
  f.command({action:'cancel',turnId:'question2'});
  f.command({action:'config',config:null});
  assert.equal(f.read().config,undefined);
  // 직접 답하는 설정으로는 제안을 만들 수 없으므로 기본 모델이 답한다.
  f.store.setSetting('assistant',{agent:'manual',model:null,effort:null});
  assert.deepEqual(f.brain.defaults(),defaultBrain);
});
