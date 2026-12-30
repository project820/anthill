import assert from 'node:assert/strict';
import {test} from 'node:test';
import {applyOps,lint,normalizeEdge,normalizeNode,readPrompt,runView,type Control,type FlowDoc,type PlanStep} from '@aflow/core';
import {measure,nodeIndex} from './diagram.ts';
import {removeNodes} from './groupEdit.ts';
import {eachOps,inputNodes,presetOf,presetOps,shuffleOps} from './inputs.ts';
import {settle} from './islands.ts';
import {realFile,sheetsIn,slidesIn} from './office.ts';
import {promptBoard} from './promptBoard.ts';
import {planOps} from './runPlan.ts';
import {setWork} from './work.ts';

const board=(nodes:Parameters<typeof normalizeNode>[0][]=[],lines:[string,string][]=[]):FlowDoc=>({flow:{id:'f',title:'보드',layout:'LR',rev:1,mode:'concept',brainstorm:true,arrange:'free',created_at:'',updated_at:''},nodes:nodes.map(normalizeNode),edges:lines.map(([source,target])=>normalizeEdge({id:source+target,source,target}))});
const pick=(names:string[],more={}):Control=>({kind:'pick',options:names.map(name=>({name})),picked:[0],...more});
const write=(id:string,control:Control|undefined,section:string):PlanStep=>({id,title:id,after:[],who:'write',task:'',answer:'',control,section});
const plan:PlanStep[]=[{id:'root',who:'note',task:''},write('장소',pick(['밤','낮','비']),'촬영'),write('거리',pick(['가까이','멀리']),'촬영'),write('그레인',{kind:'scale',min:0,max:100,step:5,value:50},'필름'),write('덧붙일 말',{kind:'text',optional:true},'필름'),
  {id:'mix',title:'조립',after:['장소','거리','그레인','덧붙일 말'],who:'agent',task:'글로 조립',agent:'codex'},{id:'draw',title:'그리기',after:['mix'],who:'agent',task:'그리기',agent:'codex',makes:{kind:'images',ratio:'1:1',engine:'grok'}}];
const made=(title='')=>{const doc=board([{id:'root',kind:'draft',title}]);return applyOps(doc,planOps(doc,plan,{},[{id:'p',name:'비 오는 날',values:{장소:{picked:['비']},그레인:{value:83}}}]));};
const named=(doc:FlowDoc,title:string)=>doc.nodes.find(n=>n.title===title)!;

test('입력이 많은 제안은 구역으로 묶이고, 구역마다 선 하나로 이어져 그대로 실행된다',()=>{
  const doc=made(),groups=doc.nodes.filter(n=>n.kind==='group');
  assert.deepEqual(groups.map(g=>g.title),['촬영','필름']);
  assert.equal(doc.edges.length,3);
  assert.equal(nodeIndex(doc).has('root'),false);
  assert.deepEqual(lint(runView(doc)).issues.filter(i=>i.level==='error'),[]);
  assert.equal(runView(doc).edges.filter(e=>e.target===named(doc,'조립').id).length,4);
  const sizes=measure(doc);
  for(const g of groups)for(const a of doc.nodes.filter(n=>n.group===g.id))for(const b of doc.nodes.filter(n=>n.group===g.id&&n.id>a.id)){const s=sizes.get(a.id)!,t=sizes.get(b.id)!;assert.ok(a.x>=b.x+t.width||b.x>=a.x+s.width||a.y>=b.y+t.height||b.y>=a.y+s.height);}
});
test('실행 계획을 그릴 때 직접 입력한 기본 제목과 같은 주제를 남긴다',()=>{
  for(const title of ['주제','새 보드','Topic','Sujet']){
    const doc=made(title),root=nodeIndex(doc).get('root');
    assert.equal(root?.title,title);
    assert.equal(root?.kind,'note');
  }
});
test('프리셋은 여러 값을 한 번에 바꾸되 잠근 값은 두고, 무작위도 그렇다',()=>{
  const doc=made(),next=applyOps(doc,presetOps(doc,doc.flow.presets![0]));
  assert.deepEqual([named(next,'장소').answer,named(next,'그레인').answer,named(next,'거리').answer],['비','85','가까이']);
  const place=named(doc,'장소'),locked=applyOps(doc,[{op:'node.update',id:place.id,set:{control:{...place.control!,locked:true}}}]);
  assert.equal(named(applyOps(locked,presetOps(locked,doc.flow.presets![0])),'장소').answer,'밤');
  assert.ok(!shuffleOps(locked,()=>.9).some(o=>'id' in o&&o.id===place.id));
  assert.deepEqual(presetOps(next,presetOf(next,'지금')).flatMap(o=>o.op==='node.update'?[o.set.answer]:[]),['비','85','가까이']);
  assert.equal(inputNodes(doc).length,4);
});
test('고른 것마다 따로 만들기는 조립과 그리기까지 이어지고, 끄면 돌아온다',()=>{
  const doc=made(),on=applyOps(doc,eachOps(doc,named(doc,'장소'),true));
  assert.deepEqual([named(on,'조립').each,named(on,'그리기').each],[true,true]);
  const off=applyOps(on,eachOps(on,named(on,'장소'),false));
  assert.deepEqual([named(off,'조립').each,named(off,'그리기').each,named(off,'장소').control],[undefined,undefined,named(doc,'장소').control]);
});
test('사진을 붙여 커진 노드는 이웃을 덮지 않고, 할 일이 바뀌면 필요 없는 파일은 떨어진다',()=>{
  const doc=applyOps(board(),[{op:'node.add',node:{id:'g',kind:'group'}},{op:'node.add',node:{id:'a',kind:'note',answer:'',group:'g',x:88,y:56,pinned:true}},{op:'node.add',node:{id:'b',kind:'note',answer:'',group:'g',x:88,y:144,pinned:true}}]);
  const next=applyOps(doc,settle(doc,[{op:'node.update',id:'a',set:{files:[{id:'a'.repeat(64),name:'a.png',type:'image/png',size:1,reads:'picture'}]}}])),at=(id:string)=>nodeIndex(next).get(id)!;
  assert.ok(at('b').y>=at('a').y+measure(next).get('a')!.height);
  assert.ok(applyOps(next,setWork(next,'a','agent')).nodes.find(n=>n.id==='a')!.files);
  assert.equal(applyOps(next,setWork(next,'a','approval')).nodes.find(n=>n.id==='a')!.files,undefined);
});
test('펼친 글을 지우면 손대지 않은 결과 단계도 함께 지워진다',()=>{
  const read='# 가\n\n- 하나\n- 둘\n\n# 나\n\n- 셋',made=promptBoard(board(),read,{},readPrompt(read)),doc=applyOps(board(),made.ops);
  assert.equal(applyOps(doc,removeNodes(doc,[made.folder])).nodes.length,0);
  const used=applyOps(doc,[{op:'node.update',id:made.step,set:{body:'이렇게 만들어 줘'}}]);
  assert.deepEqual(applyOps(used,removeNodes(used,[made.folder])).nodes.map(n=>n.id),[made.step]);
  const named=applyOps(doc,[{op:'node.update',id:made.step,set:{title:'포스터'}}]);
  assert.deepEqual(applyOps(named,removeNodes(named,[made.folder])).nodes.map(n=>n.id),[made.step]);
});
test('글로 적은 오피스 파일이 진짜 파일이 된다',async()=>{
  assert.deepEqual(sheetsIn('## 시트: 매출\n월,금액\n1월,"1,200"\n\n## 시트: 견적\n품목\n문').map(s=>[s.name,s.rows]),[['매출',[['월','금액'],['1월','1,200']]],['견적',[['품목'],['문']]]]);
  const slides=slidesIn('발표','## 첫 장\n- 하나\n> 할 말\n\n## 둘째\n| 가 | 나 |\n|---|---|\n| 1 | 2 |').slides;
  assert.deepEqual([slides.length,slides[0].points,slides[0].note,slides[1].rows],[2,['하나'],'할 말',[['1','2']]]);
  const none=async()=>new Blob(['%PDF-'])as Blob;
  for(const [name,mark] of [['가.docx','word/document.xml'],['가.xlsx','xl/workbook.xml'],['가.pptx','ppt/presentation.xml']] as const)assert.ok(Buffer.from(await (await realFile(name,'## 시트: 가\n이름\n값',none)).arrayBuffer()).includes(mark));
  assert.equal(await (await realFile('가.pdf','# 제목\n본문',none)).text(),'%PDF-');
  assert.equal(await (await realFile('a.md','그대로',none)).text(),'그대로');
});
