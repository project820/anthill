import {test} from 'node:test';
import assert from 'node:assert/strict';
import {applyOps,runView,lint,normalizeEdge,normalizeNode,type FlowDoc,type FlowEdge,type FlowNode,type Op} from '@aflow/core';
import {boxes,displayDocument,readPlaces} from './diagram.ts';
import {settle} from './islands.ts';
import {contentsOf,groupAt,insertBetween,moveNodes,removeNodes,unwrap,wireEdit,wrapNodes,type Result} from './groupEdit.ts';
import {foldedLines,wirePaths} from './wirePaths.ts';
import {prepareHistoryEdit} from './editHistory.ts';

const node=(id:string,x:number,y:number,extra:Partial<FlowNode>={})=>normalizeNode({id,kind:'draft',title:id,x,y,order:0,...extra});
const edge=(source:string,target:string,extra:Partial<FlowEdge>={})=>normalizeEdge({id:source+'-'+target,source,target,...extra});
const doc=(nodes:FlowNode[],edges:FlowEdge[]=[],flow:Partial<FlowDoc['flow']>={}):FlowDoc=>({
  flow:{id:'f',title:'t',layout:'LR',rev:0,created_at:'',updated_at:'',mode:'concept',brainstorm:true,arrange:'free',...flow} as FlowDoc['flow'],
  nodes:nodes.map((n,order)=>({...n,order})),edges});
const abs=(d:FlowDoc)=>Object.fromEntries([...boxes(d)].map(([id,b])=>[id,[b.x,b.y]]));
const run=(d:FlowDoc,ops:Op[])=>applyOps(d,settle(d,ops));
function made(r:Result){if('error' in r)assert.fail(r.error);return {ops:r.ops,id:r.id??''};}

const four=()=>doc([node('a',0,0),node('b',260,0),node('c',520,0),node('out',900,300)],[edge('a','b'),edge('b','c'),edge('c','out')]);

test('묶어도 내용물과 선은 제자리에 있고, 풀면 처음과 같다',()=>{
  const d=four(),before=abs(d);
  const wrap=made(wrapNodes(d,['b','c'])),grouped=run(d,wrap.ops);
  for(const id of ['a','b','c','out'])assert.deepEqual(abs(grouped)[id],before[id],id);
  assert.deepEqual(grouped.edges,d.edges);
  assert.equal(grouped.nodes.find(n=>n.id===wrap.id)!.collapsed??false,false);
  assert.deepEqual(contentsOf(grouped,wrap.id).map(n=>n.id).sort(),['b','c']);
  const back=run(grouped,made(unwrap(grouped,wrap.id)).ops);
  assert.deepEqual(abs(back),before);
  assert.deepEqual(back.edges,d.edges);
});

test('그룹을 옮기면 안의 노드가 함께 움직이고 밖은 그대로다',()=>{
  const d=four(),wrap=made(wrapNodes(d,['a','b'])),g=run(d,wrap.ops),start=abs(g),at=start[wrap.id];
  const moved=run(g,moveNodes(g,new Map([[wrap.id,{x:at[0]+130,y:at[1]-70}]]),undefined));
  for(const id of ['a','b'])assert.deepEqual(abs(moved)[id],[start[id][0]+130,start[id][1]-70]);
  for(const id of ['c','out'])assert.deepEqual(abs(moved)[id],start[id]);
});

test('접었다 펴기를 되풀이해도 자리가 흐르지 않는다',()=>{
  let d=four();
  const wrap=made(wrapNodes(d,['a','b']));
  d=run(d,wrap.ops);
  const start=abs(d);
  for(let i=0;i<4;i++){
    d=run(d,[{op:'node.update',id:wrap.id,set:{collapsed:true}}]);
    d=run(d,[{op:'node.update',id:wrap.id,set:{collapsed:false}}]);
  }
  assert.deepEqual(abs(d),start);
});

test('펼칠 때 비켜 준 이웃은 접으면 돌아온다',()=>{
  let d=four();
  const wrap=made(wrapNodes(d,['a','b']));
  d=run(d,wrap.ops);
  d=run(d,[{op:'node.update',id:wrap.id,set:{collapsed:true}}]);
  const box=boxes(d).get(wrap.id)!;
  d=run(d,[{op:'node.add',node:node('near',box.x+box.width+30,box.y)}]);
  const start=abs(d);
  const open=run(d,[{op:'node.update',id:wrap.id,set:{collapsed:false}}]);
  assert.notDeepEqual(abs(open).near,start.near);
  const shut=abs(run(open,[{op:'node.update',id:wrap.id,set:{collapsed:true}}]));
  assert.deepEqual([shut.near,shut.c,shut.out],[start.near,start.c,start.out]);
});

test('끌어 넣고 끌어내도 선은 남고, 접힌 그룹에도 넣을 수 있다',()=>{
  const d=four(),wrap=made(wrapNodes(d,['a','b'])),g=run(d,wrap.ops),inside=boxes(g).get(wrap.id)!;
  assert.equal(groupAt(g,{x:inside.x+20,y:inside.y+70}),wrap.id);
  const into=run(g,moveNodes(g,new Map([['out',{x:120,y:90}]]),wrap.id));
  assert.equal(into.nodes.find(n=>n.id==='out')!.group,wrap.id);
  assert.deepEqual(abs(into).out,[120,90]);
  assert.deepEqual(into.edges,g.edges);
  const out=run(into,moveNodes(into,new Map([['out',{x:900,y:300}]]),null));
  assert.equal(out.nodes.find(n=>n.id==='out')!.group??null,null);
  assert.deepEqual(abs(out).out,[900,300]);
  const folded=run(g,[{op:'node.update',id:wrap.id,set:{collapsed:true}}]);
  const taken=run(folded,moveNodes(folded,new Map([['out',{x:0,y:0}]]),wrap.id));
  assert.equal(taken.nodes.find(n=>n.id==='out')!.group,wrap.id);
});

test('그룹 안에 그룹을 만들 수 있고 삭제는 내용까지 되돌릴 수 있다',()=>{
  let d=four();
  const inner=made(wrapNodes(d,['a','b']));
  d=run(d,inner.ops);
  const outer=made(wrapNodes(d,[inner.id,'c'])),places=abs(d);
  d=run(d,outer.ops);
  for(const id of ['a','b','c'])assert.deepEqual(abs(d)[id],places[id]);
  const ops=settle(d,removeNodes(d,[outer.id])),gone=applyOps(d,ops);
  assert.deepEqual(gone.nodes.map(n=>n.id),['out']);
  const {entry,after}=prepareHistoryEdit(d,ops);
  const restored=applyOps(after,entry!.undo);
  assert.deepEqual(abs(restored),abs(d));
  assert.equal(restored.edges.length,d.edges.length);
});

test('그룹 경계를 넘는 선은 노드끼리 잇고, 접으면 그룹 카드에 붙는다',()=>{
  let d=doc([node('a',0,0),node('b',0,200),node('c',700,0),node('d',700,200)]);
  const left=made(wrapNodes(d,['a','b']));d=run(d,left.ops);
  const right=made(wrapNodes(d,['c','d']));d=run(d,right.ops);
  const link=made(wireEdit(d,{source:'b',target:'c',sourceHandle:'out',targetHandle:'in'}));
  const before=abs(d);
  d=run(d,link.ops);
  assert.deepEqual(abs(d),before);
  assert.deepEqual([d.edges[0].source,d.edges[0].target],['b','c']);
  for(const folds of [[left.id],[right.id],[left.id,right.id]]){
    const shown=foldedLines(applyOps(d,folds.map(id=>({op:'node.update',id,set:{collapsed:true}}))));
    assert.deepEqual([shown.edges[0].source,shown.edges[0].target],[folds.includes(left.id)?left.id:'b',folds.includes(right.id)?right.id:'c']);
    assert.ok(wirePaths(shown).has(shown.edges[0].id));
  }
  assert.ok('error' in wireEdit(d,{source:'b',target:'c',sourceHandle:'out',targetHandle:'in'}));
});

test('선 끝을 옮기면 같은 선이 남는다',()=>{
  const d=four(),old={id:'a-b',source:'a',target:'b',sourceHandle:'out',targetHandle:'in'};
  const next=run(d,made(wireEdit(d,{source:'a',target:'out',sourceHandle:'out',targetHandle:'in'},old)).ops);
  assert.equal(next.edges.find(e=>e.id==='a-b')!.target,'out');
  assert.equal(next.edges.length,d.edges.length);
});

test('선 가운데에 노드를 끼우면 양쪽으로 이어진다',()=>{
  const d=four(),add=insertBetween(d,d.edges[2]),next=run(d,add.ops);
  assert.equal(next.edges.find(e=>e.id==='c-out')!.target,add.id);
  assert.ok(next.edges.some(e=>e.source===add.id&&e.target==='out'));
});

test('자동 정렬 시절의 보드는 한 번 읽고 나면 다시 바뀌지 않는다',()=>{
  const d=doc([node('a',0,0),node('b',0,0,{parent:'a'}),node('c',0,0,{parent:'a'})],[edge('a','b'),edge('a','c')],{arrange:'auto'});
  const {ops,doc:read}=readPlaces(d);
  assert.ok(ops.some(o=>o.op==='flow.update'));
  assert.deepEqual(readPlaces(read).ops,[]);
  assert.equal(new Set(displayDocument(d).nodes.map(n=>n.x+','+n.y)).size,3);
});

test('위쪽 노드가 나가면 남은 노드는 제자리에 있고 틀만 줄어든다',()=>{
  let d=doc([node('a',0,0),node('b',0,200),node('c',0,300)]);
  const wrap=made(wrapNodes(d,['a','b','c']));d=run(d,wrap.ops);
  const tall=boxes(d).get(wrap.id)!,out=run(d,moveNodes(d,new Map([['a',{x:600,y:0}]]),null)),now=boxes(out).get(wrap.id)!;
  assert.deepEqual([abs(out).b,abs(out).c,abs(out).a],[[0,200],[0,300],[600,0]]);
  assert.ok(now.y>tall.y&&now.height<tall.height);
});

const fold=(d:FlowDoc,id:string,collapsed:boolean)=>run(d,[{op:'node.update',id,set:{collapsed}}]);
const crowded=(d:FlowDoc)=>{
  const list=[...boxes(d)].filter(([id])=>!d.nodes.find(n=>n.id===id)!.group);
  return list.flatMap(([a,p],i)=>list.slice(i+1).filter(([,q])=>p.x<q.x+q.width&&q.x<p.x+p.width&&p.y<q.y+q.height&&q.y<p.y+p.height).map(([b])=>a+'/'+b));
};

test('접힌 그룹을 풀어도 나온 노드가 이웃과 겹치지 않는다',()=>{
  let d=four();
  const wrap=made(wrapNodes(d,['a','b','c']));d=fold(run(d,wrap.ops),wrap.id,true);
  const box=boxes(d).get(wrap.id)!;
  d=run(d,[{op:'node.add',node:node('near',box.x+box.width+30,box.y)}]);
  assert.deepEqual(crowded(d),[]);
  const out=run(d,made(unwrap(d,wrap.id)).ops);
  assert.equal(out.nodes.filter(n=>n.group).length,0);
  assert.deepEqual(crowded(out),[]);
});

test('그룹 둘을 펴고 먼저 편 것부터 접어도 이웃이 모두 돌아온다',()=>{
  let d=doc([node('a1',0,0),node('a2',260,0),node('a3',520,0),node('b1',0,600),node('b2',260,600),node('b3',520,600)]);
  const a=made(wrapNodes(d,['a1','a2','a3']));d=fold(run(d,a.ops),a.id,true);
  const b=made(wrapNodes(d,['b1','b2','b3']));d=fold(run(d,b.ops),b.id,true);
  const box=boxes(d).get(a.id)!;
  d=run(d,moveNodes(d,new Map([[b.id,{x:box.x+box.width+30,y:box.y}],['x',{x:0,y:0}]]),undefined));
  const at=boxes(d).get(b.id)!;
  d=run(d,[{op:'node.add',node:node('near',at.x+at.width+30,at.y)}]);
  const start=abs(d);
  let open=fold(fold(d,a.id,false),b.id,false);
  assert.deepEqual(crowded(open),[]);
  open=fold(fold(open,a.id,true),b.id,true);
  for(const id of [a.id,b.id,'near'])assert.deepEqual(abs(open)[id],start[id],id);
});

test('안쪽 그룹을 펴서 밀린 바깥 이웃도 접으면 돌아온다',()=>{
  let d=doc([node('a',0,0),node('b',260,0),node('c',520,0),node('d',0,200)]);
  const inner=made(wrapNodes(d,['a','b','c']));d=fold(run(d,inner.ops),inner.id,true);
  const outer=made(wrapNodes(d,[inner.id,'d']));d=run(d,outer.ops);
  const box=boxes(d).get(outer.id)!;
  d=run(d,[{op:'node.add',node:node('near',box.x+box.width+30,box.y)}]);
  const start=abs(d),open=fold(d,inner.id,false);
  assert.notDeepEqual(abs(open).near,start.near);
  assert.deepEqual(abs(fold(open,inner.id,true)).near,start.near);
});

const ported=()=>doc([node('from',0,0),node('g',300,0,{kind:'group',title:'g',inputs:[{id:'i',label:'받기'}],outputs:[{id:'o',label:'보내기'}]}),
  node('m1',20,60,{group:'g'}),node('m2',260,60,{group:'g'}),node('to',1000,0)],
  [edge('from','g',{target_port:'i'}),edge('g','m1',{source_port:'i'}),edge('m1','m2'),edge('m2','g',{target_port:'o'}),edge('g','to',{source_port:'o'})]);
/** The steps a run takes, straight from the drawing. */
const reach=(d:FlowDoc)=>{
  const work=run(d,d.nodes.filter(n=>n.kind!=='group').map(n=>({op:'node.update',id:n.id,set:{kind:'agent',agent:'manual'}}))),view=runView(work);
  return view.edges.map(e=>e.source+'>'+e.target).sort();
};
test('입출력이 있는 그룹에서 노드를 꺼내거나 그룹을 풀어도 실행 순서는 그대로다',()=>{
  const d=ported(),steps=['from>m1','m1>m2','m2>to','run_start>from','to>run_end'];
  assert.deepEqual(reach(d),steps);
  const out=run(d,moveNodes(d,new Map([['m1',{x:300,y:400}],['m2',{x:560,y:400}]]),null));
  assert.ok(out.nodes.filter(n=>n.id[0]==='m').every(n=>!n.group));
  assert.deepEqual(reach(out),steps);
  assert.deepEqual(reach(run(d,made(unwrap(d,'g')).ops)),steps);
  assert.deepEqual(lint(out).issues.filter(i=>i.code==='group_port_open'||i.code==='unknown_port'),[]);
});

test('예전 보드의 이름 없는 포트를 정리해도 담당과 설명은 남는다',()=>{
  const legacy=(inner:Partial<FlowEdge>,ports:FlowNode['inputs'])=>doc([node('from',0,0),node('g',300,0,{kind:'group',title:'단계',inputs:ports}),node('m',20,60,{group:'g'}),node('k',20,160,{group:'g'})],
    [edge('from','g',{target_port:'p'}),...(inner.id?[edge('g','m',{source_port:'p',source_inner:true,...inner})]:[])],{arrange:'auto'});
  const plain=displayDocument(legacy({id:'in'},[{id:'p',label:'입력 1'}]));
  assert.deepEqual(plain.edges.map(e=>[e.id,e.source,e.target]),[['from-g','from','m']]);
  const told=displayDocument(legacy({id:'in',label:'먼저',description:'이유'},[{id:'p',label:'입력 1'}]));
  assert.deepEqual(told.edges.map(e=>[e.id,e.source,e.target,e.label,e.description]),[['from-g','from','g','',undefined],['in','g','m','먼저','이유']]);
  const owned=displayDocument(legacy({},[{id:'p',label:'입력 1',assignee:'m'}]));
  assert.deepEqual(owned.edges.map(e=>[e.source,e.target]),[['from','m']]);
  const maybe=displayDocument(legacy({},[{id:'p',label:'입력 1',candidate:'m'}]));
  assert.ok(maybe.edges.some(e=>e.source==='g'&&e.target==='m'&&e.style?.pattern==='dashed'));
});

test('안쪽 형제와 바깥 이웃이 함께 밀려도 접으면 둘 다 돌아온다',()=>{
  let d=doc([node('a',0,0),node('b',260,0),node('c',520,0),node('s',240,0)]);
  const inner=made(wrapNodes(d,['a','b','c']));
  d=run(d,[{op:'node.update',id:'s',set:{x:1200,y:0,pinned:true}}]);
  d=fold(run(d,inner.ops.map(o=>o)),inner.id,true);
  const small=boxes(d).get(inner.id)!;
  d=run(d,moveNodes(d,new Map([['s',{x:small.x+small.width+30,y:small.y}]]),undefined));
  const outer=made(wrapNodes(d,[inner.id,'s']));d=run(d,outer.ops);
  const box=boxes(d).get(outer.id)!;
  d=run(d,[{op:'node.add',node:node('near',box.x+box.width+30,box.y)}]);
  const start=abs(d),open=fold(d,inner.id,false);
  assert.notDeepEqual(abs(open).s,start.s);
  assert.notDeepEqual(abs(open).near,start.near);
  const shut=fold(open,inner.id,true);
  assert.deepEqual([abs(shut).s,abs(shut).near],[start.s,start.near]);
});
