/// <reference types="node" />
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {test} from 'node:test';
import {applyOps,expandLinks,linkNode,makeRoom,measure,normalizeEdge,normalizeNode,ownOps,readPlaces,runView,settle,type FlowDoc,type FlowEdge,type FlowNode,type LinkedBoard,type Op,type RunDetail} from '@aflow/core';
import {blockedBoards,boxLinks,keepBoards,keepLinkSizes,linkedRun,linkOps,linkProblem,loseBoards,ownTarget,quotedBoardCount,submarineTitle} from './boardLinks.ts';
import {makeApi,type LinkReply} from './api.ts';
import {runCheckKey,runFit} from './RunPlayback.ts';
import {boxes} from './diagram.ts';
import {contentsOf,groupAt,removeNodes,unwrap,wrapNodes} from './groupEdit.ts';
import {copiedLinks,copyModule,pasteModule} from './moduleClipboard.ts';
import {foldBoard} from './promptBoard.ts';
import {wireChoices} from './wireDrop.ts';

const hooks=registerHooks({load(url,context,next){return url.endsWith('.css')?{format:'module',shortCircuit:true,source:''}:next(url,context);}});
const [{linkNote},{linkRows}]=await Promise.all([import('./CanvasElements.tsx'),import('./CanvasTools.tsx')]).finally(()=>hooks.deregister());

const board=(id:string,nodes:(Partial<FlowNode>&{id:string})[],edges:(Partial<FlowEdge>&{id:string;source:string;target:string})[]=[]):FlowDoc=>({
  flow:{id,title:id+' 보드',layout:'LR',rev:4,created_at:'',updated_at:'',mode:'concept',brainstorm:true,arrange:'free'},
  nodes:nodes.map(n=>normalizeNode(n)),edges:edges.map(e=>normalizeEdge(e)),
});
const reader=(...docs:FlowDoc[])=>{const all=new Map(docs.map((doc):[string,LinkedBoard]=>[doc.flow.id,{title:doc.flow.title,doc}]));return (id:string)=>all.get(id)??null;};
const recipe=board('recipe',[{id:'look',title:'찾기',x:40,y:60},{id:'set',kind:'group',title:'묶음',x:320,y:40},{id:'write',title:'쓰기',group:'set',x:40,y:80}],[{id:'a',source:'look',target:'write'}]);
const read=reader(recipe);
/** A board that links the recipe, saved with the size it is drawn in. */
const host=(more:Partial<FlowNode>={})=>{
  const doc=board('host',[{id:'before',x:0,y:100},{id:'after',x:1600,y:100},{id:'g',kind:'group',title:'내 그룹',x:0,y:900},{id:'mine',group:'g',x:36,y:76}],[{id:'in',source:'before',target:'q'}]);
  doc.nodes.push(normalizeNode({...linkNode(doc,{id:'q',x:400,y:40},'recipe',read),...more}));
  return doc;
};
const reply=(boards:LinkReply['boards'],quotedBy:LinkReply['quotedBy']=[]):LinkReply=>({boards,quotedBy});
const sent=(doc:FlowDoc,rev=1,version=0)=>({title:doc.flow.title,rev,version,doc});

test('바뀌지 않은 보드는 같은 객체로 남고 바뀐 보드만 새로 바뀐다',()=>{
  const first=keepBoards(new Map(),{recipe:sent(recipe),gone:null}),kept=first.get('recipe');
  assert.equal(kept!.board!.doc,recipe);
  assert.equal(first.get('gone')?.board,null);
  assert.equal(keepBoards(first,{recipe:sent(structuredClone(recipe)),gone:null}),first,'새로 받은 내용이 같으면 전체가 그대로다');
  const next=keepBoards(first,{recipe:sent(recipe),gone:sent(host())});
  assert.equal(next.get('recipe'),kept);
  assert.equal(next.get('gone')!.board!.title,'host 보드');
  assert.notEqual(keepBoards(first,{recipe:sent(structuredClone(recipe),2)}).get('recipe'),kept);
});

test('낮은 원본 rev와 같은 rev의 낮은 대화 version은 현재 보드를 덮지 않는다',()=>{
  const renamed={...recipe,flow:{...recipe.flow,title:'새 원본'}};
  const latest=keepBoards(new Map(),{recipe:sent(renamed,5,2)});
  assert.equal(keepBoards(latest,{recipe:sent(recipe,4,10)}),latest);
  assert.equal(keepBoards(latest,{recipe:sent(recipe,5,1)}),latest);
  const removed=keepBoards(latest,{recipe:null});
  assert.equal(removed.get('recipe')?.board,null);
  assert.equal(keepBoards(removed,{recipe:sent(renamed,5,2)}).get('recipe')?.board?.doc,renamed);
});

test('새 요청의 삭제 응답 뒤에 도착한 옛 응답은 버리고 새 요청에서 다시 보이면 복원한다',()=>{
  const old=keepBoards(new Map(),{recipe:sent(recipe)},1);
  const removed=keepBoards(old,{recipe:null},2);
  assert.equal(keepBoards(removed,{recipe:sent(recipe)},1),removed);
  assert.equal(keepBoards(removed,{recipe:null},4),removed);
  assert.equal(keepBoards(removed,{recipe:sent(recipe,2)},3),removed,'같은 답이라도 더 나중에 물은 것이 기준이다');
  assert.equal(loseBoards(keepBoards(new Map(),{recipe:sent(recipe)},3),['recipe'],true,2).get('recipe')?.board?.doc,recipe);
  assert.equal(keepBoards(removed,{recipe:sent(recipe,2)},5).get('recipe')?.board?.doc,recipe);
});

test('서브마린 스냅샷은 링크 제목을 가리고 영향 보드는 중첩까지 센다',()=>{
  assert.equal(submarineTitle('비공개 원본 제목',true),'링크한 보드');
  assert.equal(submarineTitle('내 보드 제목',false),'내 보드 제목');
  assert.equal(quotedBoardCount(reply({},[{id:'direct',title:'',direct:true},{id:'nested',title:'',direct:false}])),2);
  assert.equal(quotedBoardCount(reply({},[{id:'current',title:'',direct:true},{id:'nested',title:'',direct:false}]),'current'),1);
});

test('실행 문서는 화면과 다른 원본의 실행용 문서를 읽고 여러 겹의 판을 함께 보낸다',async t=>{
  const outer=board('recipe',[{id:'inner',kind:'group',link:{flow:'nested'}}]);
  const nested=board('nested',[{id:'stage',kind:'agent',agent:'manual'},{id:'private',kind:'draft'}]);
  const boards={
    recipe:sent(outer,5,1),
    nested:{...sent(nested,4,2),runDoc:{...nested,nodes:nested.nodes.filter(node=>node.id!=='private')}},
    extra:sent(recipe),
  };
  const docOnBoard=host(),{doc,versions}=linkedRun(docOnBoard,id=>boards[id as keyof typeof boards]);
  const snapshot=runView(expandLinks(docOnBoard,reader(outer,boards.nested.runDoc),{run:true}));
  assert.equal(runFit(doc,{snapshot,run:{flow_id:'host',flow_rev:4}} as RunDetail),'match');
  assert.equal(doc.nodes.some(node=>node.id==='q--inner--stage'),true);
  assert.equal(doc.nodes.some(node=>node.id==='q--inner--private'),false);
  assert.deepEqual(versions,{recipe:{rev:5,version:1},nested:{rev:4,version:2}});
  const fetch=t.mock.method(globalThis,'fetch',async (_url: RequestInfo | URL,_init?: RequestInit)=>new Response('{}'));
  await makeApi({actor:'test',token:''}).startRun(doc.flow.id,{},doc.flow.rev,versions);
  assert.deepEqual(JSON.parse(String(fetch.mock.calls[0].arguments[1]?.body)),{inputs:{},expected_rev:4,expected_links:versions});
});

test('실행 검사 기준은 현재 보드 rev가 그대로여도 링크 rev나 대화 version과 함께 바뀐다',()=>{
  const doc=host(),versions={recipe:{rev:5,version:1},nested:{rev:4,version:2}};
  const key=runCheckKey(doc,versions);
  assert.equal(runCheckKey(doc,{nested:versions.nested,recipe:versions.recipe}),key);
  assert.notEqual(runCheckKey(doc,{...versions,nested:{rev:5,version:2}}),key);
  assert.notEqual(runCheckKey(doc,{...versions,nested:{rev:4,version:3}}),key);
  assert.notEqual(runCheckKey(doc,{...versions,nested:null}),key);
});

test('읽지 못한 보드는 없는 것으로 보고, 보던 보드는 권한이 없을 때만 사라진다',()=>{
  const seen=keepBoards(new Map(),{recipe:sent(recipe)});
  assert.equal(loseBoards(new Map(),['new'],false).get('new')?.board,null);
  assert.equal(loseBoards(seen,['recipe'],false),seen);
  assert.equal(loseBoards(seen,['recipe'],true).get('recipe')?.board,null);
});

test('자기 자신과 되돌아오는 보드, 볼 수 없는 보드는 이유를 알리고 넣지 않는다',()=>{
  const back=board('back',[{id:'x',kind:'group',link:{flow:'host'}}]),around=board('around',[{id:'x',kind:'group',link:{flow:'back'}}]);
  assert.match(linkProblem('host','host')!,/자기 자신/);
  assert.match(linkProblem('host','recipe',reply({recipe:null}))!,/권한/);
  assert.match(linkProblem('host','around',reply({around:sent(around),back:sent(back)}))!,/되돌아오게/);
  assert.match(linkProblem('host','recipe',reply({recipe:sent(recipe)},[{id:'recipe',title:'',direct:false}]))!,/되돌아오게/);
  assert.equal(linkProblem('host','recipe',reply({recipe:sent(recipe)})),undefined);
  assert.deepEqual([...blockedBoards('host',reply({},[{id:'back',title:'',direct:true}])).keys()],['host','back']);
});

test('놓은 자리에 링크만 저장되고, 되돌리면 하나도 남지 않는다',()=>{
  const doc=board('host',[{id:'before',x:0,y:0},{id:'g',kind:'group',x:600,y:400},{id:'mine',group:'g',x:40,y:80}]);
  const {id,ops}=linkOps(doc,'recipe',{x:200.4,y:900},null,read),next=applyOps(doc,ops),node=next.nodes.find(n=>n.id===id)!;
  assert.equal(ops.length,1);
  assert.deepEqual([node.kind,node.x,node.y,node.title,node.link,node.pinned],['group',200,900,'recipe 보드',{flow:'recipe'},true]);
  const shown=expandLinks(next,read),size=measure(shown).get(id)!;
  assert.deepEqual([node.w,node.h],[size.width,size.height],'저장한 크기가 그려질 크기와 같다');
  assert.deepEqual(readPlaces(shown).ops,[]);
  assert.deepEqual(applyOps(next,[{op:'node.delete',id}]).nodes,doc.nodes);

  const origin=boxes(doc).get('g')!,inside=linkOps(doc,'recipe',{x:origin.x+200,y:origin.y+150},'g',read),added=inside.ops.at(-1) as Extract<Op,{op:'node.add'}>;
  assert.deepEqual([added.node.group,added.node.x,added.node.y],['g',200,150]);
  const edge=linkOps(doc,'recipe',{x:origin.x-20,y:origin.y-10},'g',read).ops.at(-1) as typeof added;
  assert.ok(edge.node.x!>=0&&edge.node.y!>0,'그룹 가장자리에 놓아도 그룹의 제목을 덮지 않는다');
  const folded=applyOps(doc,[{op:'node.update',id:'g',set:{collapsed:true}}]);
  assert.deepEqual(linkOps(folded,'recipe',{x:origin.x+10,y:origin.y+10},'g',read).ops[0],{op:'node.update',id:'g',set:{collapsed:false}});
});

test('안쪽을 고르면 링크 전체를 고른 것이 된다',()=>{
  const view=expandLinks(host(),read),q={type:'node',id:'q'};
  assert.deepEqual(ownTarget(view,{type:'node',id:'q--look'}),q);
  assert.deepEqual(ownTarget(view,{type:'edge',id:'q--a'}),q);
  for(const own of [{type:'node',id:'before'},{type:'edge',id:'in'},null] as const)assert.equal(ownTarget(view,own),own);
});

test('자리를 계산하는 보드에는 안쪽이 없고 링크는 보이는 크기를 지킨다',()=>{
  const plain=board('plain',[{id:'n'}]);
  assert.equal(boxLinks(plain),plain);
  for(const collapsed of [false,true]){
    const view=expandLinks(host({collapsed}),read),boxed=boxLinks(view,read);
    assert.deepEqual(boxed.nodes.map(n=>n.id),['before','after','g','mine','q']);
    assert.deepEqual(boxed.edges.map(e=>e.id),['in']);
    assert.deepEqual(measure(boxed).get('q'),measure(view).get('q'));
  }
});

test('옮기거나 접을 때만 원본이 자란 만큼의 크기를 함께 저장한다',()=>{
  const doc=host({w:10,h:10}),boxed=boxLinks(expandLinks(doc,read),read),{w,h}=boxed.nodes.find(n=>n.id==='q')!;
  assert.deepEqual(keepLinkSizes(doc,boxed,[{op:'node.update',id:'q',set:{x:9}},{op:'node.update',id:'q',set:{fixed:true}},{op:'node.update',id:'before',set:{x:3}}]),
    [{op:'node.update',id:'q',set:{x:9,w,h}},{op:'node.update',id:'q',set:{fixed:true}},{op:'node.update',id:'before',set:{x:3}}]);
  const same=host(),move:Op[]=[{op:'node.update',id:'q',set:{x:9}}];
  assert.deepEqual(keepLinkSizes(same,boxLinks(expandLinks(same,read),read),move),move);
});

test('링크를 복사하면 안쪽 없이 링크만 복사되고, 붙여넣어도 링크다',()=>{
  const view=expandLinks(host(),read),other=board('other',[]);
  assert.ok(copyModule(view,'q',new Set()));
  assert.deepEqual(copiedLinks(),['recipe']);
  const ops=pasteModule(other,{x:500,y:400},read)!.ops,[add]=ops as Extract<Op,{op:'node.add'}>[];
  assert.equal(ops.length,1);
  assert.deepEqual([add.node.link,add.node.title],[{flow:'recipe'},'recipe 보드']);
  assert.equal(expandLinks(applyOps(other,ops),read).nodes.length,4);

  const wrapped=applyOps(host(),(wrapNodes(host(),['q','before']) as {ops:Op[]}).ops),group=wrapped.nodes.find(n=>n.id==='q')!.group!;
  assert.ok(copyModule(expandLinks(wrapped,read),group,new Set()));
  assert.deepEqual(pasteModule(other,{x:0,y:0},read)!.ops.map(o=>o.op).sort(),['edge.add','node.add','node.add','node.add']);
  assert.ok(copyModule(view,'g',new Set()));
  assert.deepEqual(copiedLinks(),[]);
});

test('링크 안에는 노드를 넣거나 풀 수 없고, 링크째로 묶고 지운다',()=>{
  const view=expandLinks(host(),read),rects=boxes(view),q=rects.get('q')!,inner=rects.get('q--set')!;
  for(const at of [{x:q.x+q.width/2,y:q.y+8},{x:inner.x+20,y:inner.y+20}]){
    assert.equal(groupAt(view,at),null);
    assert.equal(groupAt(view,at,undefined,rects,true),'q');
  }
  const g=rects.get('g')!;
  assert.equal(groupAt(view,{x:g.x+20,y:g.y+20}),'g');
  assert.match((unwrap(view,'q') as {error:string}).error,/풀 수 없습니다/);
  assert.deepEqual(contentsOf(view,'q'),[]);
  assert.deepEqual(removeNodes(view,['q']),[{op:'node.delete',id:'q'}]);
  const wrapped=wrapNodes(view,['q','before']) as {ops:Op[];id:string};
  assert.deepEqual(ownOps(view,wrapped.ops),wrapped.ops);
  assert.equal(applyOps(host(),wrapped.ops).nodes.find(n=>n.id==='q')!.group,wrapped.id);
});

test('바깥에서 끈 선을 링크나 그 안쪽에 놓으면 링크 전체에 이어진다',()=>{
  const view=expandLinks(host(),read);
  for(const id of ['q','q--look']){
    const found=wireChoices(view,{fixed:{nodeId:'after',handleId:null,type:'source'}},id);
    assert.ok('choices' in found&&found.choices.length===1);
    const [line]=ownOps(view,[{op:'edge.add',edge:{id:'e',source:found.choices[0].connection.source,target:found.choices[0].connection.target}}]) as Extract<Op,{op:'edge.add'}>[];
    assert.deepEqual([line.edge.source,line.edge.target],['after','q']);
  }
});

test('그룹을 모두 접었다 펼쳐도 링크 안쪽은 바뀌지 않고 자리가 돌아온다',()=>{
  const doc=host(),view=expandLinks(doc,read),boxed=boxLinks(view,read),names=new Set(doc.nodes.map(n=>n.id));
  const shut=settle(boxed,foldBoard(boxed,true));
  assert.ok(shut.every(o=>o.op!=='node.update'||names.has(o.id)));
  const folded=applyOps(doc,shut),again=boxLinks(expandLinks(folded,read),read);
  assert.ok(['g','q'].every(id=>folded.nodes.find(n=>n.id===id)!.collapsed));
  assert.deepEqual(readPlaces(expandLinks(folded,read)).ops,[]);
  const open=applyOps(folded,settle(again,foldBoard(again,false))),at=(d:FlowDoc)=>d.nodes.map(n=>[n.id,n.x,n.y]);
  assert.deepEqual(at(open),at(doc));
});

test('링크 메뉴에는 원본 편집과 링크 빼기만 있고 안쪽을 바꾸는 항목은 없다',()=>{
  const node=host().nodes.find(n=>n.id==='q')!;
  assert.deepEqual(linkRows(node).map(r=>r.label),['원본 편집…','접기','위치 고정','주석 달기','링크 빼기']);
  assert.deepEqual(linkRows({...node,collapsed:true,fixed:true}).map(r=>r.label).slice(1,3),['펼치기','위치 고정 풀기']);
  assert.ok(!linkRows(node,false).some(r=>r.id==='original'));
});

test('보이지 않는 링크는 이유를, 빈 보드는 비었다고 알린다',()=>{
  const node=normalizeNode({id:'q',kind:'group',link:{flow:'recipe'}}),say=(state?:'shown'|'missing'|'loop'|'deep'|'large',n=0)=>linkNote({...node,link:{flow:'recipe',state}},n);
  assert.equal(say(),'원본을 불러오는 중');
  assert.equal(say('shown'),'원본 보드가 비어 있습니다');
  assert.equal(say('shown',2),undefined);
  assert.equal(new Set((['missing','loop','deep','large'] as const).map(state=>say(state))).size,4);
  assert.equal(linkNote(normalizeNode({id:'g',kind:'group'}),0),undefined);
});

test('원본이 커지면 옆 노드가 비켜 서고, 커지지 않았으면 아무것도 바꾸지 않는다',()=>{
  const doc=host(),calm=expandLinks(doc,read);
  assert.deepEqual(makeRoom(doc,calm),{ops:[],doc:calm},'넣을 때 저장한 크기가 그려지는 크기와 같다');
  const big=board('recipe',[...recipe.nodes,{id:'far',title:'멀리',x:1500,y:60}],recipe.edges),more=reader(big),shown=expandLinks(doc,more),room=makeRoom(doc,shown);
  const hits=(board:FlowDoc)=>{const at=boxes(board),q=at.get('q')!,a=at.get('after')!;return q.x<a.x+a.width&&a.x<q.x+q.width&&q.y<a.y+a.height&&a.y<q.y+q.height;};
  assert.ok(hits(shown),'비키지 않으면 겹친다');
  assert.ok(!hits(room.doc));
  assert.ok(room.ops.every(op=>op.op==='node.update'&&!op.id.startsWith('q--')&&!('title' in op.set)));
  // Once these are saved, nothing is left to do.
  const saved=applyOps(doc,room.ops);
  assert.deepEqual(makeRoom(saved,expandLinks(saved,more)).ops,[]);
  // One that is held in place stays there.
  const held={...doc,nodes:doc.nodes.map(node=>node.id==='after'?{...node,fixed:true}:node)};
  assert.ok(makeRoom(held,expandLinks(held,more)).ops.every(op=>op.op!=='node.update'||op.id!=='after'));
});

test('판 번호가 같아도 글이 달라졌으면 새로 받은 보드로 바꾼다',()=>{
  const first=keepBoards(new Map(),{recipe:sent(recipe)}),renamed={...recipe,nodes:recipe.nodes.map(node=>node.id==='look'?{...node,title:'새 이름'}:node)};
  assert.equal(keepBoards(first,{recipe:sent(renamed)}).get('recipe')!.board!.doc.nodes[0].title,'새 이름');
});
