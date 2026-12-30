import {test} from 'node:test';
import assert from 'node:assert/strict';
import {apart,bezier,clear,crosses,easeGoo,grow,leaving,liquid,merging,within,type Box} from './goo.ts';

const box=(x:number,y:number,width=100,height=60):Box=>({x,y,width,height}),steps=Array.from({length:101},(_,i)=>i/100);

test('갈라지는 빠르기는 처음과 끝을 지키고, 넘쳤다 돌아오지 않는다',()=>{
  assert.equal(easeGoo(0),0);assert.equal(easeGoo(1),1);assert.equal(easeGoo(2),1);
  const way=steps.map(easeGoo);
  assert.ok(way.every((v,i)=>v<=1&&(!i||v>=way[i-1]-1e-9)));
  assert.ok(Math.abs(bezier(0,0,1,1)(.3)-.3)<1e-6);
});
test('두 카드 사이의 거리는 겹치면 0이다',()=>{
  assert.equal(apart(box(0,0),box(50,30)),0);
  assert.equal(apart(box(0,0),box(150,0)),50);
  assert.equal(apart(box(0,0),box(130,100)),50);
});
test('곧은 길에 걸리는 카드만 지나가는 것으로 본다',()=>{
  assert.ok(crosses(box(0,0),box(400,0),box(200,0)));
  assert.ok(crosses(box(0,0),box(400,60),box(130,0)));
  assert.ok(!crosses(box(0,0),box(400,0),box(200,100)));
  assert.ok(!crosses(box(0,0),box(400,0),box(600,0)));
  assert.ok(!crosses(box(0,0),box(0,200),box(150,100)));
  assert.ok(crosses(box(0,0),box(0,300),box(0,120)));
});
test('묽어지는 정도는 0에서 시작해 0으로 끝나고, 한 걸음에 크게 튀지 않는다',()=>{
  for(const much of [liquid,merging]){
    const all=steps.map(much);
    assert.equal(all[0],0);assert.equal(all[100],0);
    assert.ok(Math.max(...all)>.99);
    assert.ok(all.every((v,i)=>v>=0&&v<=1&&(!i||Math.abs(v-all[i-1])<.13)));
  }
});
test('새 카드는 원래 카드보다 크지 않게 시작해 제 크기로 자라고, 원래 카드는 처음에만 남아 있다',()=>{
  assert.deepEqual(within(box(0,0,176,64),box(0,0,88,88)),{x:.5,y:1});
  assert.deepEqual(within(box(0,0,100,60),box(0,0,300,200)),{x:1,y:1});
  assert.deepEqual(grow({x:.5,y:1},0),{x:.5,y:1});assert.deepEqual(grow({x:.5,y:1},1),{x:1,y:1});
  assert.equal(leaving(0),1);assert.equal(leaving(.24),0);assert.equal(leaving(1),0);
});
test('파랑이 0인 색은 투명한 색이 아니다',()=>{
  for(const color of ['rgb(0, 0, 0)','rgb(255, 140, 0)','rgba(0, 0, 0, 0.5)','color(srgb 1 0.5 0)','color(srgb 0 0 0 / 0.4)'])assert.equal(clear(color),false,color);
  for(const color of ['transparent','none','','rgba(0, 0, 0, 0)','color(srgb 1 1 1 / 0)'])assert.equal(clear(color),true,color);
});
