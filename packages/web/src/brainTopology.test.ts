/// <reference types="node" />
import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {BrainGraph,LayoutDir,MappedPart} from '@aflow/core';
import {graphLayout} from './brainGraph.ts';

type Edge=[number,number];
function graph(n:number,edges:Edge[]):BrainGraph{
  return {
    steps:Array.from({length:n},(_,i)=>({actor:'담당자',title:String(i),parts:[i]})),
    links:edges.map(([from,to],basis)=>({from,to,label:'연결',basis})),
  };
}

function check(g:BrainGraph,dir:LayoutDir,parts:MappedPart[]=[],sizes?:Array<{w:number;h:number}>){
  const original=structuredClone(g);
  const {nodes,paths,width,height}=graphLayout(g,dir,parts,false,sizes);
  if(sizes)assert.deepEqual(nodes.map(({w,h})=>({w,h})),sizes);
  assert.deepEqual(g,original);
  assert.equal(nodes.length,g.steps.length);
  assert.equal(paths.length,g.links.length);
  const boxes=[...nodes,...paths.map(p=>({...p,w:104,h:56}))];
  for(const [i,box] of boxes.entries()){
    assert.ok(box.x>=box.w/2&&box.y>=box.h/2&&box.x+box.w/2<=width&&box.y+box.h/2<=height);
    for(const p of boxes.slice(0,i))
      assert.ok(Math.abs(p.x-box.x)>(p.w+box.w)/2||Math.abs(p.y-box.y)>(p.h+box.h)/2);
  }
  for(const [i,path] of paths.entries()){
    const {from,to}=g.links[i];
    const coords=[...path.d.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map(m=>[Number(m[1]),Number(m[2])]);
    for(const [j,node] of [[0,from],[-1,to]]){
      const [x,y]=coords.at(j)!;
      const b=nodes[node];
      assert.equal(Math.max(Math.abs(x-b.x)/b.w,Math.abs(y-b.y)/b.h),.5);
    }
    for(const [j,[x,y]] of coords.entries()){
      if(!j)continue;
      const [xx,yy]=coords[j-1];
      assert.ok(x===xx||y===yy);
      for(const [k,b] of boxes.entries()){
        if(k===nodes.length+i)continue;
        assert.ok(Math.max(x,xx)<=b.x-b.w/2||Math.min(x,xx)>=b.x+b.w/2||
          Math.max(y,yy)<=b.y-b.h/2||Math.min(y,yy)>=b.y+b.h/2,`path ${i} hits box ${k}`);
      }
    }
  }
  return {u:nodes.map(p=>dir==='TB'?p.y:p.x),v:nodes.map(p=>dir==='TB'?p.x:p.y),nodes,paths};
}

for(const dir of ['TB','LR'] as const){
  test(dir+' 판독 세 방법과 저장 두 위치는 각각 같은 단계에 놓인다',()=>{
    const g=graph(10,[[0,1],[1,2],[2,3],[3,4],[3,5],[3,6],[4,7],[5,7],[6,7],[7,8],[7,9]]);
    const {u,v,nodes}=check(g,dir);
    for(const {from,to} of g.links)assert.ok(u[from]<u[to]);
    assert.equal(u[4],u[5]);assert.equal(u[5],u[6]);assert.equal(u[8],u[9]);
    assert.equal(v[3],(v[4]+v[6])/2);assert.equal(v[7],v[3]);assert.equal(v[7],(v[8]+v[9])/2);
    assert.ok(nodes.every(p=>p.w===186&&p.h===112));
  });
  test(dir+' 입력 순서와 길이가 다른 갈래는 긴 경로 이후 합류한다',()=>{
    const g=graph(6,[[2,0],[4,2],[1,3],[4,1],[3,5],[5,0]]);
    const {u}=check(g,dir);
    assert.equal(u[1],u[2]);
    for(const {from,to} of g.links)assert.ok(u[from]<u[to]);
  });
  test(dir+' 재시도는 바깥으로 돌아가며 쟁점 높이와 명시한 연결만 유지한다',()=>{
    const g=graph(7,[[0,1],[1,2],[1,3],[2,4],[3,4],[4,5],[5,1],[4,2]]);
    g.steps[2].parts=[0,1,2];g.steps[0].parts=[3];g.steps[1].parts=[4];
    const parts=[0,1,2].map(i=>({nodeId:String(i),mark:'risk'} as MappedPart));
    const {u,v,nodes,paths}=check(g,dir,parts);
    assert.equal(nodes[2].h,164);
    assert.equal(u[2],u[3]);assert.ok(u[1]<u[4]&&u[4]<u[5]);
    for(const path of paths.slice(6)){
      const cross=dir==='TB'?path.x:path.y;
      assert.ok(cross<Math.min(...v)||cross>Math.max(...v));
    }
  });
}

test('2~16개 단계에서 순환과 건너뛰기가 섞여도 24개까지 선과 라벨이 가려지지 않는다',()=>{
  let seed=1729;
  const random=()=>((seed=seed*16807%2147483647)/2147483647);
  for(let n=2;n<=16;n++)for(let round=0;round<8;round++){
    const pairs:Edge[]=[];
    for(let i=0;i<n;i++)for(let j=0;j<n;j++)if(i!==j)pairs.push([i,j]);
    const edges:Edge[]=[];
    while(pairs.length&&edges.length<24)edges.push(...pairs.splice(Math.floor(random()*pairs.length),1));
    const g=graph(n,edges);
    const sizes=g.steps.map((_,i)=>i===round%n?{w:360,h:480+round*60}:{w:230+i,h:104+i});
    for(const dir of ['TB','LR'] as const){
      check(g,dir);
      check(g,dir,[],sizes);
    }
  }
});

test('다른 선행 단계도 있는 독립 분기는 함께 정렬하고 직접 연결된 단계는 구분한다',()=>{
  const g=graph(6,[[0,1],[0,2],[3,4],[4,2],[1,5],[2,5],[0,5]]);
  for(const dir of ['TB','LR'] as const){
    const {u}=check(g,dir);
    assert.equal(u[1],u[2]);
    for(const {from,to} of g.links)assert.ok(u[from]<u[to]);
  }
});

test('간략한 보기도 분기와 합류 위치, 레이블 개수를 유지한다',()=>{
 const sample=graph(10,[[0,1],[1,2],[2,3],[3,4],[3,5],[3,6],[4,7],[5,7],[6,7],[7,8],[7,9]]);
 const view=graphLayout(sample,'TB',[],true);
 assert.equal(view.paths.length,sample.links.length);
 assert.ok(view.height<graphLayout(sample,'TB').height);
 assert.equal(view.nodes[4].y,view.nodes[6].y);
 assert.equal(view.nodes[5].x,view.nodes[7].x);
});

for(const dir of ['TB','LR'] as const){
  test(dir+' 네 갈래와 합류, 재시도에서 펼친 단계의 실제 경계에 선을 잇는다',()=>{
    const g=graph(7,[[0,1],[1,2],[1,3],[1,4],[1,5],[2,6],[3,6],[4,6],[5,6],[6,1],[5,0]]);
    for(let open=0;open<7;open++){
      const sizes=g.steps.map((_,i)=>i===open?{w:360,h:920}:{w:230,h:104});
      const {u,v}=check(g,dir,[],sizes);
      assert.ok(u[1]<u[2]&&u[5]<u[6]);
      assert.ok(u.slice(2,6).every(x=>x===u[2]));
      assert.equal(v[1],v[6]);
      const breadth=sizes.map(p=>dir==='TB'?p.w:p.h);
      assert.equal(v[6],(v[2]-breadth[2]/2+v[5]+breadth[5]/2)/2);
      for(let i=2;i<5;i++)assert.equal(v[i+1]-v[i],(breadth[i]+breadth[i+1])/2+32);
    }
  });
  test(dir+' 16단계의 크기가 달라도 건너뛰는 선과 복귀선이 라벨을 가리지 않는다',()=>{
    const g=graph(16,[[0,1],[1,2],[1,3],[1,4],[1,5],[2,6],[6,7],[3,7],[4,7],[5,7],
      [7,8],[8,9],[8,10],[9,11],[10,11],[11,12],[12,13],[13,14],[14,15],[0,7],[15,1],[7,3],[12,8],[14,11]]);
    const sizes=g.steps.map((_,i)=>i===3?{w:360,h:480}:i===10?{w:360,h:917}:{w:230+i,h:104+i});
    const saved=structuredClone(sizes);
    const {u}=check(g,dir,[],sizes);
    for(const {from,to} of g.links.slice(0,20))assert.ok(u[from]<u[to]);
    assert.deepEqual(sizes,saved);
    assert.deepEqual(graphLayout(g,dir,[],true,sizes),graphLayout(g,dir,[],false,sizes));
  });
}
