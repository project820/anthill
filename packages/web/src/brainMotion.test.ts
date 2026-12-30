/// <reference types="node" />
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizeNode,type BrainTurn} from '@aflow/core';
import {adoptionOrigin,adoptionViewport,between,continuation,mayFollow} from './brainMotion.ts';

const parent=normalizeNode({id:'p',title:'질문'});
const n=normalizeNode({parent:'p',id:'n',title:'첫 후보'});
const move={parent:'p',title:'첫 후보',rev:4,idea:'a',previous:'p',turn:'t',origin:{x:252,y:-90,width:224,height:74}};
const box={x:248,y:0,width:176,height:64};
test('제안 중심에서 출발하고 다른 부모나 오래된 응답은 동작을 가져가지 않는다',()=>{
  assert.deepEqual(adoptionOrigin(move,n,5,box,box),{x:276,y:-85});
  assert.deepEqual(adoptionOrigin(move,n,5,box,{x:48,y:10}),{x:76,y:-75});
  assert.equal(adoptionOrigin(move,{...n,parent:'other'},5,box,box),undefined);
  assert.equal(adoptionOrigin(move,n,6,box,box),undefined);
  assert.equal(adoptionOrigin({...move,node:'different'},n,5,box,box),undefined);
  assert.equal(mayFollow(move,{type:'node',id:'p'},true),true);
  assert.equal(mayFollow(move,{type:'node',id:'b'},true),false);
  assert.equal(mayFollow(move,{type:'node',id:'p'},false),false);
  assert.equal(mayFollow(move,null,true),false);
});
test('움직임은 처음과 끝에서 느려지며 남은 후보도 중간 위치를 지난다',()=>{
  const from={...box,y:-100};
  assert.equal(between(from,box,.5).y,-50);
  const values=Array.from({length:21},(_,i)=>between(from,box,i/20).y);
  assert.equal(values[0],-100);assert.equal(values.at(-1),0);
  assert.ok(values.every((v,i)=>i===0||v>values[i-1]&&v-values[i-1]<8));
  assert.ok(values[1]-values[0]<1&&values[20]-values[19]<1);
});
test('현재 확대율을 유지하고 선택한 노드를 보이는 편집 영역 가운데에 둔다',()=>{
  for(const zoom of [.6,1,1.5]){
    const v=adoptionViewport(box,{x:100,y:-220,zoom},728,668,72);
    assert.equal(v.zoom,zoom);assert.equal(v.x+336*zoom,364);assert.equal(v.y+32*zoom,328);
  }
});
test('채택한 자식에서 원본 대화와 선택하지 않은 후보를 찾는다',()=>{
  const t={targetId:parent.id,id:'t',status:'done',ideas:[{nodeId:n.id,status:'adopted'},{status:'open'}]} as BrainTurn;
  assert.equal(continuation([t],n),t);
  assert.equal(continuation([t],parent),undefined);
  assert.equal(continuation([{...t,status:'stale'}],n),undefined);
  assert.equal(continuation([t],{...n,parent:'else'}),undefined);
});

test('위와 아래 후보를 골라도 다른 후보가 가로질러 반대편으로 가지 않는다',async()=>{
  const {branchLayout}=await import('./brainLayout.ts');
  const parent={x:0,y:0,width:176,height:64};
  const options=branchLayout(parent,[parent],[72,72,72]);
  const center={...box};
  for(let i=0;i<3;i++){
    const rest=options.filter((_,j)=>i!==j);
    const next=branchLayout(parent,[parent,center],[72,72],rest.map(r=>r.y),{index:i,box:center});
    assert.ok(next.every((r,j)=>j<i?r.y+r.height<=center.y-14:r.y>=center.y+center.height+14));
    for(let f=0;f<=30;f++){
      const chosen=between(options[i],center,f/30);
      next.forEach((b,j)=>{
        const card=between(rest[j],b,f/30);
        assert.ok(j<i?card.y+card.height<=chosen.y:card.y>=chosen.y+chosen.height);
      });
    }
  }
});

test('작은 화면에서는 하단 도구가 남은 카드를 가리지 않도록 범위 안에서만 가운데를 조정한다',()=>{
  const v=adoptionViewport(box,{x:0,y:0,zoom:1},728,360,72,
    [{x:252,y:84,width:224,height:72},{x:252,y:170,width:224,height:72}]);
  assert.ok(v.y>=60&&v.y+242*v.zoom<=288.01);
  assert.equal(v.x+336*v.zoom,364);
});
test('세로로 이어진 두 단계의 후보는 부모 아래 서로 다른 행에 둔다',async()=>{
  const {branchLayout,branchViewport}=await import('./brainLayout.ts');
  const a={x:0,y:0,width:176,height:64},b={...a,y:132};
  const older=branchLayout(a,[a,b],[72,162,72],[],undefined,'TB');
  const after=Math.max(...older.map(c=>c.y+c.height))+18;
  const newer=branchLayout(b,[a,b],[72,72,72],[],undefined,'TB',after);
  assert.ok(older.every(c=>c.y+c.height<newer[0].y));
  assert.ok(newer.every(c=>c.y>b.y+b.height));
  const v=branchViewport(b,newer,{x:90,y:100,zoom:1},728,640)!;
  assert.ok(v.x+newer[0].x*v.zoom>=15);
});

test('세로에서 왼쪽 제안을 채택해도 읽을 수 있는 크기로 가운데 정렬한다',()=>{
  const card={x:0,y:0,width:176,height:64};
  const v=adoptionViewport(card,{x:0,y:0,zoom:1},906,933,72,
    [{x:196,y:0,width:224,height:72},{x:434,y:0,width:224,height:72}]);
  assert.ok(v.zoom>=.76);
  assert.ok(Math.abs(v.x+88*v.zoom-453)<1);
  assert.ok(v.x+658*v.zoom<=891);
});
