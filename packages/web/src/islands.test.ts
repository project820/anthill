import {test} from 'node:test';
import assert from 'node:assert/strict';
import {applyOps,normalizeEdge,normalizeNode,type FlowDoc,type FlowNode,type Op} from '@aflow/core';
import {islandsOf,settle,tidy,turnFlow} from './islands.ts';
import {boxes,displayDocument} from './diagram.ts';
import {growNode} from './grow.ts';

const node=(id:string,x:number,y:number,extra:Partial<FlowNode>={})=>normalizeNode({id,kind:'draft',title:id,x,y,order:0,...extra});
const edge=(source:string,target:string,id=source+'-'+target)=>normalizeEdge({id,source,target});
const doc=(nodes:FlowNode[],edges:ReturnType<typeof edge>[]=[],layout:'LR'|'TB'='LR'):FlowDoc=>({
  flow:{id:'f',title:'t',layout,rev:0,created_at:'',updated_at:'',mode:'concept',brainstorm:true,arrange:'free'} as FlowDoc['flow'],
  nodes:nodes.map((n,order)=>({...n,order})),edges});
const at=(d:FlowDoc)=>Object.fromEntries(d.nodes.map(n=>[n.id,[n.x,n.y]]));

function grow(d:FlowDoc,anchor:string,mode:'child'|'sibling'){
  const made=growNode(d,anchor,mode)!;
  return {id:made.id,doc:applyOps(d,settle(d,made.ops))};
}
const overlaps=(d:FlowDoc)=>{
  const b=[...boxes(d)].filter(([id])=>!d.nodes.find(n=>n.id===id)!.group);
  return b.flatMap(([a,p],i)=>b.slice(i+1).filter(([,q])=>p.x<q.x+q.width&&q.x<p.x+p.width&&p.y<q.y+q.height&&q.y<p.y+p.height).map(([c])=>a+'/'+c));
};

for(const layout of ['LR','TB'] as const)test('빈 곳에서 시작한 생각은 그 자리에서 자라고 다른 노드는 움직이지 않는다 · '+layout,()=>{
  // A large hand-arranged board, including nodes the user pinned long ago.
  const others=Array.from({length:12},(_,i)=>node('m'+i,i%4*420,Math.floor(i/4)*460,{pinned:i%5===0}));
  const lines=others.slice(1).map((n,i)=>edge(others[i].id,n.id));
  let d=doc([...others,node('seed',2400,900)],lines,layout);
  const before=at(d);
  let current='seed';
  const chain:string[]=[];
  for(let i=0;i<5;i++){const next=grow(d,current,'child');d=next.doc;current=next.id;chain.push(next.id);}
  for(let i=0;i<3;i++){const next=grow(d,current,'sibling');d=next.doc;current=next.id;}
  for(const id of Object.keys(before))assert.deepEqual(at(d)[id],before[id],id);
  const axis=layout==='LR'?0:1;
  const run=['seed',...chain].map(id=>at(d)[id][axis]);
  assert.deepEqual([...run].sort((a,b)=>a-b),run);
  assert.ok(run.every((v,i)=>!i||v-run[i-1]<320),String(run));
  assert.deepEqual(overlaps(d),[]);
});

test('형제를 계속 붙이면 부모를 중심으로 가지런히 펴진다',()=>{
  let d=doc([node('root',500,300)]);
  let next=grow(d,'root','child');d=next.doc;
  for(let i=0;i<4;i++){next=grow(d,next.id,'sibling');d=next.doc;}
  const kids=d.nodes.filter(n=>n.id!=='root');
  assert.equal(new Set(kids.map(n=>n.x)).size,1);
  const ys=kids.map(n=>n.y).sort((a,b)=>a-b),steps=ys.slice(1).map((y,i)=>y-ys[i]);
  assert.equal(new Set(steps).size,1);
  assert.ok(Math.abs((ys[0]+ys[4])/2-300)<=2);
  assert.deepEqual(at(d).root,[500,300]);
  assert.deepEqual(tidy(d),[]);
});

test('손으로 놓은 노드들 사이에서는 새 노드만 빈자리에 들어간다',()=>{
  const d=doc([node('a',0,0),node('b',430,-210),node('c',260,190)],[edge('a','b'),edge('a','c')]);
  const next=grow(d,'a','child');
  for(const id of ['a','b','c'])assert.deepEqual(at(next.doc)[id],at(d)[id]);
  assert.deepEqual(overlaps(next.doc),[]);
  // The branch that starts at a hand-placed node still spreads evenly.
  let twig=grow(d,'b','child');
  for(let i=0;i<2;i++)twig=grow(twig.doc,twig.id,'sibling');
  for(const id of ['a','b','c'])assert.deepEqual(at(twig.doc)[id],at(d)[id]);
  const ys=twig.doc.nodes.filter(n=>!at(d)[n.id]).map(n=>n.y).sort((a,b)=>a-b);
  assert.ok(Math.abs((ys[0]+ys[2])/2-(-210))<=2,String(ys));
});

test('떨어져 있던 생각을 이으면 도착 쪽만 출발 쪽 뒤로 온다',()=>{
  const d=doc([node('a',900,0),node('b',0,500),node('far',-900,-900),node('far2',-900,900)],[]);
  const op:Op={op:'edge.add',edge:edge('a','b')};
  const next=applyOps(d,settle(d,[op]));
  assert.deepEqual(at(next).a,[900,0]);
  assert.ok(at(next).b[0]>900+176);
  assert.deepEqual([at(next).far,at(next).far2],[[-900,-900],[-900,900]]);
});

test('끌어 옮긴 자리에는 손대지 않는다',()=>{
  const d=doc([node('a',0,0),node('b',248,0)],[edge('a','b')]);
  const ops:Op[]=[{op:'node.update',id:'b',set:{x:-300,y:77}}];
  assert.deepEqual(settle(d,ops),ops);
});

test('무작위 편집에서 관계없는 섬은 겹칠 때만 통째로 비킨다',()=>{
  let seed=7;
  const random=(n:number)=>{seed=seed*16807%2147483647;return seed%n;};
  let moved=0,compared=0;
  for(let round=0;round<120;round++){
    let d=doc(Array.from({length:6},(_,i)=>node('n'+i,i%3*700+random(120),Math.floor(i/3)*600+random(90))),[],random(2)?'LR':'TB');
    for(let step=0;step<9;step++){
      const target=d.nodes[random(d.nodes.length)];
      const mine=new Set(islandsOf(d,null).find(i=>i.ids.includes(target.id))!.ids);
      const next=grow(d,target.id,random(2)?'child':'sibling');
      for(const island of islandsOf(d,null).filter(i=>!mine.has(i.ids[0]))){
        const shifts=island.ids.map(id=>[at(next.doc)[id][0]-at(d)[id][0],at(next.doc)[id][1]-at(d)[id][1]].join());
        assert.equal(new Set(shifts).size,1,'섬이 흩어지지 않는다');
        compared++;
        if(shifts[0]!=='0,0')moved++;
      }
      assert.deepEqual(overlaps(next.doc),[]);
      d=next.doc;
    }
  }
  assert.ok(moved<compared*.05,'비킨 횟수 '+moved+' / '+compared);
});

test('손으로 놓은 노드 옆에 추가하면 부모의 줄이 아니라 바로 옆에 이어서 놓인다',()=>{
  const d=doc([node('a',0,0),node('b',248,0,{parent:'a'}),node('hand',-100,400,{parent:'a',pinned:true})],[edge('a','b'),edge('a','hand')]);
  let next=grow(d,'hand','sibling');
  assert.deepEqual(at(next.doc)[next.id],[-100,488]);
  next=grow(next.doc,next.id,'sibling');
  assert.deepEqual(at(next.doc)[next.id],[-100,576]);
  assert.deepEqual([at(next.doc).a,at(next.doc).b],[[0,0],[248,0]]);
  assert.equal(next.doc.edges.at(-1)!.source,'a');
});

test('에이전트가 좌표 없이 붙인 가지는 부모 옆에 자리를 얻고 손으로 놓은 노드는 그대로다',()=>{
  const d=doc([node('root',500,300),node('hand',900,-40,{pinned:true,parent:'root'}),node('other',748,300),node('n1',0,0,{parent:'root'}),node('n2',0,0,{parent:'n1'}),node('loose',0,0)],
    [edge('root','hand'),edge('root','n1'),edge('n1','n2')]);
  const read=displayDocument(d),p=at(read);
  assert.deepEqual([p.root,p.hand,p.loose],[[500,300],[900,-40],[0,0]]);
  assert.ok(p.n1[0]>676&&p.n2[0]>p.n1[0]);
  assert.deepEqual(overlaps(read),[]);
  assert.deepEqual(at(displayDocument(read)),p);
});

test('Enter로 만든 형제는 고른 노드 바로 다음에 놓인다',()=>{
  let d=doc([node('p',0,0)]);
  const kids:string[]=[];
  for(let i=0;i<5;i++){const next=grow(d,'p','child');d=next.doc;kids.push(next.id);}
  const next=grow(d,kids[0],'sibling');
  const line=[...kids,next.id].sort((a,b)=>at(next.doc)[a][1]-at(next.doc)[b][1]);
  assert.deepEqual(line,[kids[0],next.id,...kids.slice(1)]);
});

test('고른 그림만 정리하면 손대지 않은 다른 그림은 가까이 있어도 그대로다',()=>{
  const d=doc([node('a',0,0),node('b',300,90),node('m1',2000,0),node('m2',2000,70)],[edge('a','b')]);
  const next=applyOps(d,tidy(d,new Set(['a'])));
  assert.deepEqual([at(next).m1,at(next).m2],[[2000,0],[2000,70]]);
  assert.notDeepEqual(at(next).b,at(d).b);
});

test('가로와 세로를 바꿔도 선을 당겨 둔 손잡이는 방향만 바뀌어 남고, 정리는 손잡이를 지운다',()=>{
  const line={...edge('a','b'),bend:{x:40,y:-120,mid:true}};
  const d=doc([node('a',0,0),node('b',400,0)],[line,edge('b','c')].slice(0,1)),turned=applyOps(d,turnFlow(d,'TB'));
  assert.deepEqual(turned.edges[0].bend,{x:-120,y:40,mid:true});
  assert.deepEqual(applyOps(turned,turnFlow(turned,'LR')).edges[0].bend,line.bend);
  assert.equal(applyOps(d,tidy(d)).edges[0].bend,undefined);
});
