import {test} from 'node:test';
import assert from 'node:assert/strict';
import {applyOps,executableDoc,lint,normalizeEdge,normalizeNode,runView,type FlowDoc,type PlanStep} from '@aflow/core';
import {inOrder,openAsks,planOps} from './runPlan.ts';
import {finalSteps,runSteps,setWork,workOf} from './work.ts';

const board=(nodes:Parameters<typeof normalizeNode>[0][],lines:[string,string][]=[]):FlowDoc=>({
  flow:{id:'f',title:'여행',layout:'LR',rev:1,mode:'concept',brainstorm:true,arrange:'free',created_at:'',updated_at:''},
  nodes:nodes.map(normalizeNode),edges:lines.map(([source,target])=>normalizeEdge({id:source+target,source,target}))});
const errors=(doc:FlowDoc)=>lint(runView(doc)).issues.filter(i=>i.level==='error');

test('제안을 넣으면 바로 실행할 수 있는 보드가 되고, 답은 단계에 적힌다',()=>{
  const doc=board([{id:'a',kind:'draft',title:'예산'},{id:'b',kind:'approval',title:'갈 곳',tools_allow:['Read']},{id:'c',kind:'draft',title:'고르기'},{id:'d',kind:'draft',title:'일정'}],[['a','b'],['b','c'],['c','d']]);
  const steps:PlanStep[]=[{id:'d',who:'agent',task:'일정을 짜 줘',agent:'codex',model:'astra',effort:'low'},{id:'a',who:'write',task:'',ask:'얼마까지 쓰나요?'},{id:'b',who:'agent',task:'세 곳을 찾아 줘',agent:'claude',model:'opus',effort:'medium',web:true},{id:'c',who:'approval',task:'하나를 고르세요'}];
  assert.deepEqual(inOrder(steps,doc,runView(doc)).map(s=>s.id),['a','b','c','d']);
  assert.deepEqual(openAsks(steps,{}).map(s=>s.id),['a']);
  assert.deepEqual(openAsks(steps,{a:'50만 원'}),[]);
  const next=applyOps(doc,planOps(doc,steps,{a:' 50만 원 '})),at=(id:string)=>next.nodes.find(n=>n.id===id)!;
  assert.deepEqual(['a','b','c','d'].map(id=>workOf(at(id))),['write','agent','approval','agent']);
  assert.deepEqual([at('a').answer,at('a').body,at('b').agent,at('b').model,at('b').tools_allow],['50만 원','얼마까지 쓰나요?','claude','opus',['Read','WebSearch']]);
  assert.deepEqual(errors(next),[]);
  const makes={kind:'images',ratio:'1:1',engine:'grok',style:'유화'} as const,painted=applyOps(next,planOps(next,[{id:'d',who:'agent',task:'그려 줘',agent:'codex',makes}]));
  assert.deepEqual(painted.nodes.find(n=>n.id==='d')!.makes,makes);
  assert.equal(applyOps(painted,planOps(painted,[{id:'d',who:'agent',task:'글로 써 줘',agent:'codex'}])).nodes.find(n=>n.id==='d')!.makes,undefined);
  assert.deepEqual(applyOps(next,planOps(next,[{id:'b',who:'agent',task:'다시',agent:'codex'}])).nodes.find(n=>n.id==='b')!.tools_allow,['Read']);
});
test('빈 보드에는 새 단계를 이어서 겹치지 않게 그린다',()=>{
  const doc=board([{id:'root',kind:'draft',title:'여행',x:0,y:0}]);
  const steps:PlanStep[]=[{id:'root',who:'note',task:''},{id:'new1',title:'지역 찾기',after:[],who:'agent',task:'찾기',agent:'codex'},{id:'new2',title:'일정',after:['new1'],who:'agent',task:'짜기',agent:'codex'},{id:'new3',title:'짐',after:['new1'],who:'agent',task:'적기',agent:'codex'}];
  const next=applyOps(doc,planOps(doc,steps)),made=next.nodes.filter(n=>n.id!=='root');
  assert.equal(made.length,3);
  assert.equal(next.edges.length,2);
  assert.equal(new Set(made.map(n=>n.x+','+n.y)).size,3);
  assert.ok(made.every(n=>n.y>=80));
  assert.deepEqual(errors(next),[]);
});

test('나란한 단계, 갈림길, OR 게이트가 있는 제안도 그대로 실행할 수 있는 보드가 된다',()=>{
  const doc=board([{id:'root',kind:'draft',title:'나들이',x:0,y:0}]),agent=(id:string,after:string[],when?:string):PlanStep=>({id,title:id,after,who:'agent',task:'하기',agent:'codex',model:'m',...(when&&{when})});
  const steps:PlanStep[]=[{id:'q',title:'출발지',after:[],who:'write',task:'',answer:'부산'},agent('a',['q']),agent('b',['q']),agent('c',['q']),{id:'f',title:'비가 오나',after:['a','b','c'],who:'decision',task:'날씨로',agent:'codex',outcomes:['맑음','비']},
    agent('in',['f'],'비'),agent('out',['f'],'맑음'),{id:'g',title:'모으기',after:['in','out'],who:'any',task:''},{id:'ok',title:'고르기',after:['g'],who:'approval',task:'보기'},agent('end',['ok'])];
  const next=applyOps(doc,planOps(doc,steps)),named=(title:string)=>next.nodes.find(n=>n.title===title)!,view=runView(next);
  assert.deepEqual(errors(next),[]);
  assert.deepEqual([named('모으기').kind,named('모으기').gate,next.edges.length],['gate','or',12]);
  const fork=named('비가 오나'),ways=view.edges.filter(e=>e.source===fork.id).map(e=>[next.nodes.find(n=>n.id===e.target)!.title,fork.outputs!.find(p=>p.id===e.source_port)?.when]);
  assert.deepEqual(fork.outputs!.map(p=>p.when),['맑음','비']);
  assert.deepEqual(ways.sort(),[['in','비'],['out','맑음']]);
  const order=runSteps(view,view);
  assert.deepEqual([...finalSteps(order,view.edges)].map(id=>next.nodes.find(n=>n.id===id)!.title),['end']);
  assert.equal(new Set(['a','b','c'].map(t=>named(t).x)).size,1);
});

test('원래 있던 노드가 갈래가 되어도 길마다 자기 결과에 붙는다',()=>{
  const doc=board([{id:'root',kind:'draft',title:'비가 오나',x:0,y:0}]),agent=(id:string,when:string):PlanStep=>({id,title:id,after:['root'],who:'agent',task:'하기',agent:'codex',model:'m',when});
  const next=applyOps(doc,planOps(doc,[{id:'root',who:'decision',task:'날씨로',agent:'codex',outcomes:['비','맑음']},agent('in','비'),agent('out','맑음')])),root=next.nodes.find(n=>n.id==='root')!;
  assert.deepEqual(errors(next),[]);
  assert.deepEqual(next.edges.map(e=>[next.nodes.find(n=>n.id===e.target)!.title,root.outputs!.find(p=>p.id===e.source_port)?.when]).sort(),[['in','비'],['out','맑음']]);
});

test('계획으로 새 승인 단계를 만들 때 한 갈래만 연결하고 기존 조건은 바꾸지 않는다', () => {
  const doc = board([{ id:'a', kind:'draft', title:'Review' }, { id:'b', kind:'draft', title:'Publish' }], [['a','b']]);
  const approval: PlanStep = { id:'a', who:'approval', task:'Check the draft' };
  const edit = (input: FlowDoc) => applyOps(input, planOps(input, [approval]));
  const approved = edit(doc);
  assert.equal(approved.edges[0].when, undefined);
  assert.equal(executableDoc(runView(approved)).edges.find(edge => edge.id === 'ab')?.when, 'approved');
  const refused = applyOps(doc, [{op:'edge.update', id:'ab', set:{when:'rejected'}}]);
  assert.deepEqual(edit(refused).edges,refused.edges);
  const manual = applyOps(doc,setWork(doc,'a','approval'));
  assert.deepEqual(manual.edges,doc.edges);
  assert.ok(errors(manual).some(issue => issue.code === 'approval_when' && issue.edge === 'ab'));
  const fork = applyOps(doc, [
    {op:'node.add',node:{id:'c',kind:'draft',title:'Archive'}},
    {op:'edge.add',edge:{id:'ac',source:'a',target:'c'}},
  ]);
  const ambiguous = edit(fork);
  assert.deepEqual(ambiguous.edges, fork.edges);
  assert.ok(errors(ambiguous).some(issue => issue.code === 'approval_no_approved'));
});

const approvedPlanStep: PlanStep = {id:'review',title:'Review',who:'approval',task:'Review the work'};
const followup = (id:string):PlanStep => ({id,title:id,after:['review'],who:'agent',task:id});

test('a single planned approval route becomes unconditional when its source becomes an agent',()=>{
  const initial=board([]),planned=applyOps(initial,planOps(initial,[approvedPlanStep,followup('send')]));
  const approval=planned.nodes.find(node=>node.title==='Review')!;
  assert.deepEqual(errors(planned),[]);
  assert.equal(executableDoc(runView(planned)).edges.find(edge=>edge.source===approval.id)?.when,'approved');
  const manual=applyOps(planned,setWork(planned,approval.id,'agent'));
  const replanned=applyOps(planned,planOps(planned,[{id:approval.id,who:'agent',task:'Review directly'}]));
  for(const doc of [manual,replanned]){
    assert.deepEqual(errors(doc),[]);
    assert.deepEqual(doc.edges,planned.edges);
    assert.equal(executableDoc(runView(doc)).edges.find(edge=>edge.source===approval.id)?.when,undefined);
    const restored=applyOps(doc,setWork(doc,approval.id,'approval'));
    assert.deepEqual(restored.edges,planned.edges);
    assert.equal(executableDoc(runView(restored)).edges.find(edge=>edge.source===approval.id)?.when,'approved');
  }
});

test('all generated parallel approval followups use the approved port',()=>{
  const initial=board([]),planned=applyOps(initial,planOps(initial,[
    approvedPlanStep,followup('send'),followup('log'),
  ]));
  const approval=planned.nodes.find(node=>node.title==='Review')!;
  const paths=executableDoc(runView(planned)).edges.filter(edge=>edge.source===approval.id);
  assert.deepEqual(paths.map(edge=>[planned.nodes.find(node=>node.id===edge.target)?.title,edge.when]).sort(),
    [['log','approved'],['send','approved']]);
  assert.deepEqual(errors(planned),[]);
});

test('new planned routes do not condition a manual line that still uses the implicit output',()=>{
  const doc=board([{id:'review',title:'Review'},{id:'manual',title:'Manual',kind:'agent',agent:'codex'}],[['review','manual']]);
  const planned=applyOps(doc,planOps(doc,[
    {id:'review',who:'approval',task:'Review the work'},followup('send'),followup('log'),
  ]));
  const edges=executableDoc(runView(planned)).edges.filter(edge=>edge.source==='review');
  assert.deepEqual(edges.map(edge=>[planned.nodes.find(node=>node.id===edge.target)?.title,edge.when]).sort(),
    [['Manual',undefined],['log','approved'],['send','approved']]);
  assert.deepEqual(planned.edges.find(edge=>edge.id==='reviewmanual'),doc.edges[0]);
  assert.ok(errors(planned).some(issue=>issue.code==='approval_when'&&issue.edge==='reviewmanual'));
});


test('a planned dependency to an existing node does not also approve an older manual line',()=>{
  const doc=board([{id:'review',title:'Review'},{id:'manual',kind:'agent',agent:'codex'},
    {id:'existing',kind:'agent',agent:'codex'}],[['review','manual']]);
  const planned=applyOps(doc,planOps(doc,[
    {id:'review',who:'approval',task:'Review the work'},{id:'existing',who:'agent',task:'Continue',after:['review']},
  ]));
  const edges=executableDoc(runView(planned)).edges.filter(edge=>edge.source==='review');
  assert.deepEqual(edges.map(edge=>[edge.target,edge.when]).sort(),[['existing','approved'],['manual',undefined]]);
  assert.ok(errors(planned).some(issue=>issue.code==='approval_when'&&issue.edge==='reviewmanual'));
});
