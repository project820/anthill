import {test} from 'node:test';
import assert from 'node:assert/strict';
import {applyOps,normalizeEdge,normalizeNode,readPlaces,type FlowDoc,type FlowNode} from '@aflow/core';
import {FRAME_CLEAR,GROUP_HEAD,boxes,frameInset,isInside,nodeIndex} from './diagram.ts';
import {moveNodes,wrapNodes} from './groupEdit.ts';
import {followers,rejoin,settle,tidy} from './islands.ts';
import {around,snapTo} from './snap.ts';
import {wirePaths} from './wirePaths.ts';

const board=(layout:'LR'|'TB',nodes:(Partial<FlowNode>&{id:string})[],wires:string[]=[]):FlowDoc=>({
  flow:{id:'f',title:'',layout,rev:0,created_at:'',updated_at:'',mode:'concept',brainstorm:true,arrange:'free'},
  nodes:nodes.map((n,order)=>normalizeNode({title:n.id,order,...n})),
  edges:wires.map(w=>{const [source,target]=w.split('>');return normalizeEdge({id:w,source,target});})});
const card=(x:number,y:number,width=176,height=64)=>({x,y,width,height}),step={x:72,y:20};
const at=(doc:FlowDoc,id:string)=>{const b=boxes(doc).get(id)!;return [b.x,b.y];};

test('가까이 가져간 노드는 이웃과 가운데를 맞추고, 멀면 그대로 있다',()=>{
  const near=snapTo(card(300,5),[card(0,0)],7,step);
  assert.deepEqual([near.dx,near.dy],[0,-5]);
  assert.deepEqual(near.lines,[{x1:0,x2:476,y1:32,y2:32}]);
  const far=snapTo(card(300,9),[card(0,0)],7,step);
  assert.deepEqual(far,{dx:0,dy:0,lines:[],gaps:[]});
});
test('크기가 다르면 가운데뿐 아니라 가장자리에도 맞춘다',()=>{
  const top=snapTo(card(300,3,200,200),[card(0,0)],7,step);
  assert.deepEqual([top.dy,top.lines],[-3,[{x1:0,x2:500,y1:0,y2:0}]]);
});
test('두 노드 사이에서는 양쪽 간격이 같은 자리에 선다',()=>{
  const {dx,gaps}=snapTo(card(305,0),[card(0,0),card(600,0)],7,step);
  assert.equal(dx,-5);
  assert.deepEqual(gaps,[{x1:176,x2:300,y1:32,y2:32},{x1:476,x2:600,y1:32,y2:32}]);
});
test('줄 끝에서는 앞 노드들이 두던 간격을 이어 가고, 이웃이 하나면 보드의 기본 간격에 맞춘다',()=>{
  const {dx,gaps}=snapTo(card(604,0),[card(0,0),card(300,0)],7,step);
  assert.equal(604+dx,600);
  assert.equal(gaps.length,2);
  assert.equal(snapTo(card(251,0),[card(0,0)],7,step).dx,-3);
  assert.equal(snapTo(card(0,87),[card(0,0)],7,step).dy,-3);
});
test('열린 그룹은 선이 나가는 높이로도 줄을 맞춘다',()=>{
  const group={...card(0,0,400,300),line:170},{dy}=snapTo(card(480,135),[group],7,step);
  assert.equal(135+dy+32,170);
});
test('여러 개를 함께 끌면 묶음 전체의 테두리로 맞춘다',()=>{
  assert.deepEqual(around([card(10,20),card(200,60)]),{x:10,y:20,width:366,height:104});
});
test('가지가 놓을 자리에 다시 놓은 노드는 가지를 따라가고, 다른 자리에 놓으면 그 자리를 지킨다',()=>{
  const doc=board('LR',[{id:'a',x:0,y:0},{id:'b',parent:'a',x:300,y:90,pinned:true}],['a>b']);
  const put=(x:number,y:number)=>applyOps(doc,settle(doc,rejoin(doc,moveNodes(doc,new Map([['b',{x,y}]]),undefined))));
  assert.equal(nodeIndex(put(248,0)).get('b')!.pinned,false);
  assert.equal(nodeIndex(put(248,60)).get('b')!.pinned,true);
  const back=put(248,0),moved=applyOps(back,settle(back,rejoin(back,moveNodes(back,new Map([['a',{x:0,y:200}]]),undefined))));
  assert.deepEqual(at(moved,'b'),[248,200]);
});
test('형제의 자리를 바꾸게 되는 노드나 고정한 노드는 가지로 돌려보내지 않는다',()=>{
  const doc=board('LR',[{id:'a',x:0,y:0},{id:'b',parent:'a',x:248,y:-42},{id:'c',parent:'a',x:248,y:200,pinned:true}],['a>b','a>c']);
  const near=rejoin(doc,moveNodes(doc,new Map([['c',{x:248,y:90}]]),undefined));
  assert.ok(near[0].op==='node.update'&&near[0].set.pinned);
  const held={...doc,nodes:doc.nodes.map(n=>n.id==='c'?{...n,fixed:true}:n)};
  const edit=moveNodes(held,new Map([['c',{x:248,y:42}]]),undefined);
  assert.equal(rejoin(held,edit),edit);
});

const cubic=(a:number,b:number,c:number,d:number,t:number)=>{const s=1-t;return s*s*s*a+3*s*s*t*b+3*s*t*t*c+t*t*t*d;};
/** The least room any line inside leaves to the frame and the title. */
function clearance(doc:FlowDoc,group:string){
  const box=boxes(doc).get(group)!;let least=Infinity;
  for(const [id,{d}] of wirePaths(doc)){
    const edge=doc.edges.find(e=>e.id===id)!,n=d.match(/-?[\d.]+/g)!.map(Number);
    if(!isInside(doc,edge.source,group)||!isInside(doc,edge.target,group))continue;
    for(let i=2,p=n.slice(0,2);i<n.length;p=n.slice(i+4,i+6),i+=6)for(let t=0;t<=1;t+=.05){
      const x=cubic(p[0],n[i],n[i+2],n[i+4],t),y=cubic(p[1],n[i+1],n[i+3],n[i+5],t);
      least=Math.min(least,x-box.x,box.x+box.width-x,y-box.y-GROUP_HEAD,box.y+box.height-y);
    }
  }
  return least;
}
const drawings:Record<string,string[]>={'건너뛰는 선':['a>b','b>c','a>c'],'돌아오는 선':['a>b','b>c','c>a'],'겹쳐 도는 선':['a>b','b>c','c>d','d>a','c>a','a>c','b>d'],
  '갈래':['a>b','a>c','a>d','d>a'],'빽빽한 선':['a>b','b>c','c>d','a>c','a>d','b>d','d>a','c>a','d>b','c>b']};
for(const layout of ['LR','TB'] as const)for(const [name,wires] of Object.entries(drawings))test(layout+' '+name+'도 그룹 테두리와 제목에서 10px 넘게 떨어진다',()=>{
  const ids=[...new Set(wires.flatMap(w=>w.split('>')))];
  const doc=board(layout,[{id:'g',kind:'group',x:100,y:100},...ids.map((id,i)=>({id,group:'g',x:layout==='LR'?36+i*248:36,y:layout==='LR'?76:76+i*128}))],wires);
  assert.ok(clearance(doc,'g')>=FRAME_CLEAR,String(clearance(doc,'g')));
  const even=applyOps(doc,tidy(doc));
  assert.ok(clearance(even,'g')>=FRAME_CLEAR,String(clearance(even,'g')));
});
test('좁게 그려 둔 그룹은 읽을 때 넓어지고, 뒤의 노드는 가지를 따라 물러난다',()=>{
  const old=board('LR',[{id:'s',x:0,y:0},{id:'g',kind:'group',parent:'s',x:248,y:-40},{id:'a',group:'g',x:24,y:56},{id:'z',parent:'g',x:560,y:0},{id:'by',x:248,y:112}],['s>g','g>z']);
  const now=readPlaces(old).doc,inset=frameInset(nodeIndex(now).get('g')!,'LR');
  assert.deepEqual([nodeIndex(now).get('a')!.x,nodeIndex(now).get('a')!.y],[inset.x,inset.y]);
  const rects=boxes(now),g=rects.get('g')!,z=rects.get('z')!,by=rects.get('by')!;
  assert.equal(z.x-g.x-g.width,72);
  assert.ok(!nodeIndex(now).get('z')!.pinned&&!nodeIndex(now).get('g')!.pinned);
  assert.ok(by.y>=g.y+g.height||by.x>=g.x+g.width);
  assert.deepEqual(readPlaces({...now,nodes:[...now.nodes]}).ops,[]);
});
test('접힌 그룹은 안쪽 자리가 바뀌어도 카드가 움직이지 않는다',()=>{
  const old=board('LR',[{id:'g',kind:'group',x:100,y:100,collapsed:true},{id:'a',group:'g',x:24,y:56}]);
  assert.deepEqual(at(readPlaces(old).doc,'g'),[100,100]);
});
test('한 단계씩 이어진 그림은 건너뛰는 선이 있어도 정리하면 일직선이 된다',()=>{
  for(const layout of ['LR','TB'] as const){
    const doc=board(layout,[{id:'a'},{id:'b',x:300,y:40},{id:'c',x:700,y:10}],['a>b','b>c','a>c']),next=applyOps(doc,tidy(doc)),cross=layout==='LR'?1:0;
    assert.equal(at(next,'a')[cross],at(next,'b')[cross]);
    assert.equal(at(next,'b')[cross],at(next,'c')[cross]);
    assert.deepEqual(tidy(next),[]);
  }
  // Two rows side by side stay two rows.
  const two=board('LR',[{id:'a'},{id:'b',y:200},{id:'c',x:300},{id:'d',x:600},{id:'e',x:600,y:200}],['a>c','c>d','b>e','b>d']),next=applyOps(two,tidy(two));
  assert.notEqual(at(next,'d')[1],at(next,'e')[1]);
});
test('정리하면 열린 그룹으로 드나드는 선이 곧게 이어지고, 예전에 가운데로 맞춘 보드는 핀으로 바뀌지 않는다',()=>{
  // Reads the ends of each line that crosses no frame. Straight means both ends stand level.
  const level=(doc:FlowDoc)=>[...boxes(doc)].filter(([id])=>nodeIndex(doc).get(id)!.group===null||!nodeIndex(doc).get(id)!.group).map(([id,b])=>
    nodeIndex(doc).get(id)!.kind==='group'?b.y+(b.height+GROUP_HEAD)/2:b.y+b.height/2);
  const start=board('LR',[{id:'a',x:0,y:0},{id:'g',kind:'group',x:300,y:-40},{id:'i',group:'g',x:36,y:76},{id:'j',group:'g',x:36,y:260},{id:'c',x:700,y:90}],['a>g','g>c']);
  const neat=applyOps(start,tidy(start));
  assert.equal(new Set(level(neat)).size,1);
  assert.deepEqual(readPlaces(neat).ops,[]);
  // The same row by the middle of each card, as it was saved before.
  const middle=(doc:FlowDoc)=>({...doc,nodes:doc.nodes.map(n=>n.id==='g'?{...n,y:n.y+GROUP_HEAD/2}:n)});
  const old=readPlaces(middle(neat));
  assert.deepEqual(old.ops,[]);
  // A join is laid out in ranks instead of branches, and stands just as level.
  const loop=board('LR',[{id:'a',x:0,y:0},{id:'b',x:300,y:30},{id:'g',kind:'group',x:600,y:-40},{id:'i',group:'g',x:36,y:76},{id:'j',group:'g',x:36,y:260}],['a>b','b>g','a>g']);
  assert.equal(new Set(level(applyOps(loop,tidy(loop)))).size,1);
});
for(const layout of ['LR','TB'] as const){
  test(layout+' 손으로 옮긴 그룹의 크기가 바뀌어도 형제 노드는 핀으로 바뀌지 않는다',()=>{
    const first=board(layout,[{id:'a'},{id:'g',kind:'group'},{id:'b'},{id:'c'},{id:'i',group:'g'}],['a>g','a>b','a>c']);
    let doc=applyOps(first,tidy(first));
    const run=(...ops:Parameters<typeof settle>[1])=>{doc=applyOps(doc,settle(doc,ops));};
    const pins=()=>doc.nodes.filter(n=>n.pinned).map(n=>n.id),g=nodeIndex(doc).get('g')!;
    run({op:'node.update',id:'g',set:{x:g.x+400,y:g.y-300,pinned:true}});
    const before=[at(doc,'b'),at(doc,'c')];
    run({op:'node.update',id:'g',set:{collapsed:true}});
    assert.deepEqual([pins(),readPlaces(doc).ops],[['g'],[]]);
    run({op:'node.update',id:'g',set:{collapsed:false}});
    assert.deepEqual([pins(),at(doc,'b'),at(doc,'c')],[['g'],...before]);
    // The same board as it was saved when frames ran closer to their contents.
    const saved=layout==='LR'?{a:[0,0],g:[648,-444],b:[280,20],c:[280,104],i:[24,56]}:{a:[0,0],g:[144,-172],b:[16,168],c:[224,168],i:[24,56]};
    const read=readPlaces({...doc,nodes:doc.nodes.map(n=>{const [x,y]=saved[n.id as keyof typeof saved];return {...n,x,y};})}).doc;
    assert.deepEqual([read.nodes.filter(n=>n.pinned).map(n=>n.id),readPlaces({...read}).ops],[['g'],[]]);
  });
}
test('원점에 고정한 노드는 옆 노드를 그룹으로 묶어도 움직이지 않고, 그룹이 비켜선다',()=>{
  const doc=board('TB',[{id:'topic',fixed:true},{id:'a',y:128,parent:'topic'}],['topic>a']),wrapped=wrapNodes(doc,['a']);
  assert.ok('ops' in wrapped&&wrapped.id);
  const next=applyOps(doc,settle(doc,wrapped.ops)),[topic,group]=[boxes(next).get('topic')!,boxes(next).get(wrapped.id)!];
  assert.deepEqual([topic.x,topic.y],[0,0]);
  assert.ok(group.y>=topic.y+topic.height);
  assert.deepEqual(readPlaces(next).ops,[]);
});
for(const layout of ['LR','TB'] as const)test(layout+' 손으로 옮긴 그룹을 펼쳤다 접으면 밀려난 이웃도 제자리로 돌아온다',()=>{
  const inner=[0,1,2,3].map(i=>({id:'i'+i,group:'g',...(layout==='LR'?{x:36,y:76+i*84}:{x:36+i*208,y:76})}));
  const first=board(layout,[{id:'a'},{id:'g',kind:'group'},{id:'b'},{id:'c'},...inner],['a>g','a>b','a>c']);
  let doc=applyOps(first,tidy(first));
  const run=(...ops:Parameters<typeof settle>[1])=>{doc=applyOps(doc,settle(doc,ops));};
  run({op:'node.update',id:'g',set:{collapsed:true}});
  const g=nodeIndex(doc).get('g')!,c=boxes(doc).get('c')!;
  run({op:'node.update',id:'g',set:{x:g.x+900,y:g.y-900,pinned:true}});
  run({op:'node.add',node:normalizeNode({id:'x',title:'x',order:20,pinned:true,...(layout==='LR'?{x:c.x,y:c.y+c.height+40}:{x:c.x+c.width+40,y:c.y})})});
  const before=at(doc,'x');
  run({op:'node.update',id:'g',set:{collapsed:false}});
  assert.notDeepEqual(at(doc,'x'),before);
  run({op:'node.update',id:'g',set:{collapsed:true}});
  assert.deepEqual([at(doc,'x'),nodeIndex(doc).get('g')!.room??[]],[before,[]]);
});
test('끄는 노드를 따라오는 뒤쪽 노드는 줄을 맞출 대상이 아니다',()=>{
  const doc=board('LR',[{id:'a'},{id:'b',x:248,parent:'a'},{id:'c',x:496,parent:'b'},{id:'d',x:744,parent:'c',pinned:true}],['a>b','b>c','c>d']);
  assert.deepEqual([...followers(doc,['b'])],['c']);
  assert.deepEqual([...followers(doc,['a','b'])],['c']);
});
