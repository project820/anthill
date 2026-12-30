/// <reference types="node" />
import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {BrainGraph,LayoutDir} from '@aflow/core';
import {graphLayout} from './brainGraph.ts';

const graph:BrainGraph={
  steps:Array.from({length:6},(_,i)=>({title:String(i),actor:'작업자',parts:[i]})),
  links:[[0,3],[2,5],[0,1],[4,5],[0,4],[1,5],[0,2],[3,5],[5,0],[0,5]]
    .map(([from,to],basis)=>({from,to,basis,label:'경로'})),
};
function sizes(){
  return graph.steps.map((_,i)=>({
    w:i===0||i===5?360:230,h:i===0?520:i===5?760:104,
    ports:{inputs:new Map<number,number>(),outputs:new Map<number,number>()},
  }));
}

type Point={x:number;y:number};
function verify(dir:LayoutDir,view:ReturnType<typeof graphLayout>){
  const {nodes,paths}=view;
  const tb=dir==='TB';
  const obstacles=[...nodes,...paths.map(p=>({...p,w:104,h:56}))];
  for(const [i,box] of obstacles.entries()){
    for(const other of obstacles.slice(0,i)){
      assert.ok(Math.abs(box.x-other.x)>(box.w+other.w)/2||Math.abs(box.y-other.y)>(box.h+other.h)/2);
    }
  }
  const segments:{axis:number;low:number;high:number}[]=[];
  for(const [i,path] of paths.entries()){
    const points=[...path.d.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map(m=>({x:+m[1],y:+m[2]}));
    assert.deepEqual(path.start,points[0]);
    assert.deepEqual(path.end,points.at(-1));
    const {from,to}=graph.links[i];
    const a=nodes[from],b=nodes[to];
    assert.equal(tb?path.start.y:path.start.x,tb?a.y+a.h/2:a.x+a.w/2);
    assert.equal(tb?path.end.y:path.end.x,tb?b.y-b.h/2:b.x-b.w/2);
    for(const [j,p] of points.entries()){
      if(!j)continue;
      const q=points[j-1];
      const progress=tb?p.y-q.y:p.x-q.x;
      if(from<to)assert.ok(progress>=0,'forward wire turns back');
      if(j===1||j===points.length-1)assert.ok(progress>0,'wire must meet the port head-on');
      const lowX=Math.min(p.x,q.x),highX=Math.max(p.x,q.x);
      const lowY=Math.min(p.y,q.y),highY=Math.max(p.y,q.y);
      for(const [k,box] of obstacles.entries()){
        if(k===nodes.length+i)continue;
        assert.ok(highX<=box.x-box.w/2||lowX>=box.x+box.w/2||
          highY<=box.y-box.h/2||lowY>=box.y+box.h/2,`wire ${i} touches box ${k}`);
      }
      if((tb?p.y===q.y:p.x===q.x)){
        const axis=tb?p.y:p.x,low=tb?lowX:lowY,high=tb?highX:highY;
        for(const s of segments)assert.ok(axis!==s.axis||low>=s.high||high<=s.low,'parallel bends overlap');
        segments.push({axis,low,high});
      }
    }
  }
}
for(const dir of ['TB','LR'] as const){
  const cross=(p:Point)=>dir==='TB'?p.x:p.y;
  test(dir+' 지정한 입출력 포트는 링크 인덱스를 따른다. 순환과 건너뛰기도 포함한다',()=>{
    const boxes=sizes();
    for(const [i,{from,to}] of graph.links.entries()){
      boxes[from].ports.outputs.set(i,i===0?0:20+i*8.5);
      boxes[to].ports.inputs.set(i,12+i*8.5);
    }
    const saved=structuredClone(boxes);
    const view=graphLayout(graph,dir,[],false,boxes);
    verify(dir,view);
    const edge=(i:number)=>cross(view.nodes[i])-(dir==='TB'?boxes[i].w:boxes[i].h)/2;
    for(const [i,{from,to}] of graph.links.entries()){
      assert.equal(cross(view.paths[i].start),edge(from)+boxes[from].ports.outputs.get(i)!);
      assert.equal(cross(view.paths[i].end),edge(to)+boxes[to].ports.inputs.get(i)!);
    }
    assert.deepEqual(boxes,saved);
  });
  test(dir+' 포트 미지정 시 네 갈래는 화면 순서대로 서로 다른 곳에서 분기하고 합류한다',()=>{
    const view=graphLayout({...graph,links:graph.links.slice(0,8)},dir);
    verify(dir,view);
    const starts=[2,6,0,4].map(i=>cross(view.paths[i].start));
    const ends=[5,1,7,3].map(i=>cross(view.paths[i].end));
    for(const points of [starts,ends])for(let i=1;i<4;i++)assert.ok(points[i]>points[i-1]);
  });
  test(dir+' 일부 포트만 고정해도 나머지 연결을 겹치지 않게 배정한다',()=>{
    const boxes=sizes();
    boxes[0].ports.outputs.set(2,(dir==='TB'?boxes[0].w:boxes[0].h)/2);
    const view=graphLayout(graph,dir,[],false,boxes);
    verify(dir,view);
    assert.equal(cross(view.paths[2].start),cross(view.nodes[0]));
    assert.equal(new Set([0,2,4,6,9].map(i=>cross(view.paths[i].start))).size,5);
  });
  test(dir+' 범위 밖 좌표는 기본 포트로 대체하고 모서리의 지정값은 보존한다',()=>{
    const boxes=sizes();
    const span=dir==='TB'?boxes[0].w:boxes[0].h;
    boxes[0].ports.outputs.set(0,NaN).set(2,-3).set(4,span).set(6,span+1);
    const view=graphLayout(graph,dir,[],false,boxes);
    verify(dir,view);
    const edge=cross(view.nodes[0])-span/2;
    assert.equal(cross(view.paths[4].start),edge+span);
    for(const i of [0,2,6])assert.ok(cross(view.paths[i].start)>edge&&cross(view.paths[i].start)<edge+span);
  });
}
