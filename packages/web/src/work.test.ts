import {test} from 'node:test';
import assert from 'node:assert/strict';
import {applyOps,lint,normalizeNode,normalizeEdge,runView,templateDoc,templates} from '@aflow/core';
import {edgePort} from './diagram.ts';
import {passedNotes,runSteps,setWork,undecided,workOf} from './work.ts';

test('템플릿을 그대로 두고 누가 할지만 정하면 실행할 수 있다',()=>{
  for(const template of templates){
    let doc=templateDoc(template);
    for(const node of undecided(doc,runView(doc)))
      doc=applyOps(doc,setWork(doc,node.id,/승인|확인/.test(node.title)&&node.outputs?.length===2?'approval':'agent'));
    // What the user has to put in stays empty until then.
    for(const node of doc.nodes)if(node.answer==='')doc=applyOps(doc,[{op:'node.update',id:node.id,set:{answer:'적은 글'}}]);
    assert.deepEqual(undecided(doc,runView(doc)),[],template.id);
    assert.deepEqual(lint(runView(doc)).issues.filter(i=>i.level==='error').map(i=>i.message),[],template.id);
  }
});
test('사람 확인으로 바꾸면 이미 적은 두 출력이 승인과 거절이 되고 선은 그대로다',()=>{
  const made=templateDoc(templates.find(t=>t.id==='intake')!),id='n_intake_approve';
  const doc={...made,nodes:made.nodes.map(n=>n.id===id?{...n,kind:'draft' as const,outputs:n.outputs!.map(({when,...p})=>p)}:n)};
  const next=applyOps(doc,setWork(doc,id,'approval')),node=next.nodes.find(n=>n.id===id)!;
  assert.deepEqual(node.outputs!.map(p=>[p.label,p.when]),[['승인','approved'],['거절','rejected']]);
  assert.deepEqual(next.edges,doc.edges);
  const back=applyOps(next,setWork(next,id,'draft')).nodes.find(n=>n.id===id)!;
  assert.deepEqual(back.outputs,doc.nodes.find(n=>n.id===id)!.outputs);
});
test('출력이 없던 노드는 결과마다 출력이 생기고 기존 선은 첫 결과로 이어진다',()=>{
  const doc=templateDoc(templates.find(t=>t.id==='trip')!),bare={...doc,nodes:doc.nodes.map(n=>n.id==='n_trip_plan'?{...n,outputs:undefined}:n),
    edges:doc.edges.map(e=>e.source==='n_trip_plan'?{...e,source_port:undefined}:e)};
  const next=applyOps(bare,setWork(bare,'n_trip_plan','decision')),node=next.nodes.find(n=>n.id==='n_trip_plan')!;
  assert.deepEqual([node.agent,node.outcomes,node.outputs!.map(p=>p.when)],['codex',['예','아니요'],['예','아니요']]);
  for(const e of next.edges.filter(e=>e.source===node.id))assert.equal(edgePort(next,e,'source').id,node.outputs![0].id);
});
test('이미 이어진 출력은 분기로 바꿔도 사라지지 않고 첫 결과가 된다',()=>{
  const doc=templateDoc(templates.find(t=>t.id==='business')!),id='n_business_idea';
  const next=applyOps(doc,setWork(doc,id,'decision')),node=next.nodes.find(n=>n.id===id)!;
  assert.deepEqual([node.outcomes,node.outputs!.map(p=>p.when)],[['핵심 기능','그 밖에'],['핵심 기능','그 밖에']]);
  assert.deepEqual(next.edges,doc.edges);
  const three={...doc,nodes:doc.nodes.map(n=>n.id===id?{...n,outputs:[{id:'a',label:''},{id:'b',label:''},{id:'c',label:''}]}:n),edges:doc.edges.map(e=>e.source===id?{...e,source_port:'c'}:e)};
  const kept=applyOps(three,setWork(three,id,'approval'));
  assert.deepEqual(kept.nodes.find(n=>n.id===id)!.outputs!.map(p=>[p.id,p.when]),[['a','approved'],['b','rejected'],['c',undefined]]);
  assert.deepEqual(kept.edges,three.edges);
});

test('직접 적기는 적은 내용을 들고 실행에 들어가고, 비어 있으면 실행 전에 알려 준다',()=>{
  const doc=templateDoc(templates.find(t=>t.id==='trip')!),[first]=undecided(doc,runView(doc));
  const asked=applyOps(doc,setWork(doc,first.id,'write')),node=asked.nodes.find(n=>n.id===first.id)!;
  assert.equal(workOf(node),'write');
  assert.ok(!undecided(asked,runView(asked)).some(n=>n.id===first.id));
  assert.deepEqual(lint(runView(asked)).issues.filter(i=>i.code==='empty_answer').map(i=>i.node),[first.id]);
  const said=applyOps(asked,[{op:'node.update',id:first.id,set:{answer:'강릉'}}]),step=runView(said).nodes.find(n=>n.id===first.id)!;
  assert.deepEqual([step.kind,step.answer],['gate','강릉']);
  assert.ok(!lint(runView(said)).issues.some(i=>i.code==='empty_answer'));
  const back=applyOps(said,setWork(said,first.id,'note'));
  assert.equal(workOf(back.nodes.find(n=>n.id===first.id)!),'note');
});
test('선이 지나가는 메모는 실행 순서에 넣지 않고 따로 한 번만 보여 준다',()=>{
  const doc=templateDoc(templates.find(t=>t.id==='trip')!),mid=doc.nodes.find(n=>n.kind==='draft'&&doc.edges.some(e=>e.source===n.id)&&doc.edges.some(e=>e.target===n.id))!;
  const memo=applyOps(doc,[{op:'node.update',id:mid.id,set:{kind:'note'}}]);
  assert.ok(!runSteps(memo,runView(memo)).some(n=>n.id===mid.id));
  assert.equal(passedNotes(memo).filter(n=>n.id===mid.id).length,1);
  const said=applyOps(memo,[{op:'node.update',id:mid.id,set:{answer:'강릉'}}]);
  assert.equal(runSteps(said,runView(said)).filter(n=>n.id===mid.id).length,1);
  assert.ok(!passedNotes(said).some(n=>n.id===mid.id));
});
test('할 일은 실행되는 순서대로 한 번씩 나오고, 되돌아가는 선이 있어도 끝난다',()=>{
  for(const template of templates){
    const doc=templateDoc(template),view=runView(doc),steps=runSteps(doc,view),at=new Map(steps.map((n,i)=>[n.id,i]));
    assert.equal(at.size,steps.length,template.id);
    assert.ok(undecided(doc,view).every(n=>at.has(n.id)),template.id);
  }
  const doc=templateDoc(templates.find(t=>t.id==='trip')!),steps=runSteps(doc,runView(doc)).map(n=>n.id),place=(id:string)=>steps.indexOf(id);
  for(const e of doc.edges)if(place(e.source)>=0&&place(e.target)>=0)assert.ok(place(e.source)<place(e.target),e.source+' '+e.target);
});

test('새 승인 이름을 번역해도 승인과 거절 값 및 연결은 보존한다',()=>{
  const doc=templateDoc(templates.find(t=>t.id==='business')!),id='n_business_idea';
  const bare={...doc,nodes:doc.nodes.map(n=>n.id===id?{...n,outputs:[{id:'a',label:'원본 이름',when:'approved'}, {id:'b',label:''}]}:n),
    edges:doc.edges.map(e=>e.source===id?{...e,source_port:'a'}:e)};
  const next=applyOps(bare,setWork(bare,id,'approval','fr')),after=next.nodes.find(n=>n.id===id)!;
  assert.deepEqual(after.outputs?.map(p=>[p.id,p.label,p.when]),[['a','원본 이름','approved'],['b','Refuser','rejected']]);
  assert.deepEqual(next.edges,bare.edges);
  assert.deepEqual(setWork(next,id,'approval','ja'),[]);
});


test('removing approval keeps a user-authored line condition for explicit review',()=>{
  const fixture=templateDoc(templates.find(t=>t.id==='intake')!);
  const doc={...fixture,nodes:[normalizeNode({id:'review',kind:'approval'}),normalizeNode({id:'send',kind:'end'})],
    edges:[normalizeEdge({id:'manual',source:'review',target:'send',when:'approved'})]};
  const changed=applyOps(doc,setWork(doc,'review','agent'));
  assert.deepEqual(changed.edges,doc.edges);
  assert.ok(lint(runView(changed)).issues.some(issue=>issue.code==='when_not_allowed'&&issue.edge==='manual'));
});
