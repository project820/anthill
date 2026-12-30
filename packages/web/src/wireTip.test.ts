import {test} from 'node:test';
import assert from 'node:assert/strict';
import {aim,headsOf,shorten,shortenDots,tipOf} from './wireTip.ts';

const numbers=(d:string)=>d.match(/-?\d*\.?\d+/g)!.map(Number);
test('화살촉은 선이 굵어도 선보다 넓다',()=>{
  for(const width of [1,1.6,2,6,8,12]){const {half,length}=tipOf(width);assert.ok(half*2>width+3,String(width));assert.ok(length>half);}
});
test('선은 화살촉 앞에서 멈추고 나머지 모양은 그대로다',()=>{
  const flat='M 0 0 C 30 0 60 0 90 0';
  assert.equal(shorten(flat,0,0),flat);
  assert.deepEqual(numbers(shorten(flat,0,10)).slice(-2).map(Math.round),[80,0]);
  assert.deepEqual(numbers(shorten(flat,10,0)).slice(0,2).map(Math.round),[10,0]);
  assert.deepEqual(numbers(shorten(flat,0,10)).slice(0,2),[0,0]);
  // 마지막 조각보다 길게 잘라도 앞 조각에서 이어서 자른다.
  const two=numbers(shorten('M 0 0 C 30 0 60 0 90 0 C 92 0 94 0 96 0',0,16));
  assert.deepEqual(two.slice(-2).map(Math.round),[80,0]);
  // 건너뛰느라 끊긴 선은 앞쪽을 건드리지 않는다.
  assert.match(shorten('M 0 0 C 10 0 20 0 30 0 M 40 0 C 60 0 80 0 100 0',0,10),/^M 0 0 C 10 0 20 0 30 0 M 40 0 C/);
});
test('아주 짧은 선도 절반 넘게 남고, 읽을 수 없는 선은 그대로 둔다',()=>{
  assert.ok(numbers(shorten('M 0 0 C 2 0 4 0 6 0',0,20)).at(-2)!>=3);
  for(const d of ['','M 0 0','M 0 0 L 5 5','M 0 0 A 3 3 0 0 1 5 5'])assert.equal(shorten(d,4,4),d);
});
test('움직이는 동안에도 같은 만큼 앞에서 멈춘다',()=>{
  const line=new Float64Array([0,0,10,0,20,0,30,0]);
  assert.deepEqual([...shortenDots(line,0,0)],[...line]);
  const cut=shortenDots(line,5,12);
  // 끝점 앞뒤의 아주 짧은 걸음은 화살촉의 방향을 잡는다.
  assert.ok(Math.abs(cut[0]-5)<=.5&&Math.abs(cut.at(-2)!-18)<=.5);
});
test('급하게 꺾이는 짧은 선에서도 화살촉은 선이 닿을 곳을 가리킨다',()=>{
  const angle=(a:number[],b:number[])=>Math.atan2(b[1]-a[1],b[0]-a[0]);
  const cut=shorten('M 0 0 C 12 0 12 -36 24 -36',0,9).match(/-?\d+(?:\.\d+)?/g)!.map(Number),[cx,cy,ex,ey]=cut.slice(-4);
  assert.ok(Math.abs(angle([cx,cy],[ex,ey])-angle([ex,ey],[24,-36]))<.02);
  const dots=shortenDots(new Float64Array([0,0,8,-4,12,-18,16,-32,24,-36]),0,9),n=dots.length;
  assert.ok(Math.abs(angle([dots[n-4],dots[n-3]],[dots[n-2],dots[n-1]])-angle([dots[n-4],dots[n-3]],[24,-36]))<1e-6);
});
test('가파르게 꺾이는 선도 화살촉이 연결점으로 곧게 들어간다',()=>{
  const tip=tipOf(8).length;
  // 가로로 30, 세로로 350을 가는 선. 화살촉 자리에서도 꺾이는 중이었다.
  const steep='M 0 0 C 15 0 15 350 30 350',{d,mid}=aim(steep,0,tip),v=numbers(d),end=numbers(shorten(d,0,tip)).slice(-4);
  assert.deepEqual(v.slice(-2),[30,350]);assert.deepEqual(v.slice(0,4),[0,0,15,0]);
  assert.ok(Math.abs(end[3]-350)<.1&&Math.abs(end[2]-(30-tip))<.2,'선은 연결점과 같은 높이에서 끝난다');
  assert.ok(Math.abs(end[1]-end[3])<.1&&end[0]<end[2],'들어가는 방향으로 끝난다');
  assert.ok(Math.abs(mid!.y-175)<8);
  // 시작 쪽도 같고, 세로로 흐르는 보드에서도 같다.
  const both=numbers(aim('M 0 0 C 0 15 350 15 350 30',tip,tip).d);
  assert.ok(Math.abs(both[6])<.1&&Math.abs(both[7]-tip)<.1);
  assert.ok(Math.abs(both.at(-8)!-350)<.1&&Math.abs(both.at(-7)!-(30-tip))<.1);
});
test('이미 곧게 들어가는 선과 화살촉이 없는 선은 다시 그리지 않는다',()=>{
  for(const [d,s,e] of [['M 0 0 C 30 0 60 0 90 0',0,10],['M 0 0 C 15 0 15 350 30 350',0,0],['M 0 0 L 9 9',4,4],['M 0 0 C 1 0 2 0 3 0 M 9 0 C 10 0 11 0 12 0',2,2]] as const)assert.equal(aim(d,s,e).d,d);
  const once=aim('M 0 0 C 15 0 15 350 30 350',12,12).d;
  assert.equal(aim(once,12,12).d,once,'두 번 해도 같다');
  assert.deepEqual([headsOf({width:8,arrow:'end'})[0],headsOf({width:8,arrow:'none'})[1]],[0,0]);
  assert.ok(headsOf({width:8,arrow:'both'}).every(v=>v===tipOf(8).length));
});
test('화살촉은 가로로든 세로로든 선이 들어가는 쪽을 향한다',()=>{
  for(const width of [1.6,2,4,8,12])for(const turn of [false,true])for(const arrow of ['end','start','both']){
    const reach=headsOf({width,arrow}),d=turn?'M 88 71 C 88 112 188 112 188 153':'M 71 88 C 112 88 112 188 153 188',v=numbers(shorten(aim(d,...reach).d,...reach));
    // 끝의 방향은 마지막 두 점이 정한다. 둘이 겹치면 화살촉이 옆으로 눕는다.
    for(const [on,[ax,ay,bx,by]] of [[reach[1],v.slice(-4)],[reach[0],[v[2],v[3],v[0],v[1]]]] as const)if(on){
      const [along,across]=turn?[by-ay,bx-ax]:[bx-ax,by-ay];
      assert.ok(Math.abs(along)>2&&Math.abs(across)<.1,[width,turn,arrow,along,across].join());
      assert.equal(Math.sign(along),on===reach[1]&&bx===v.at(-2)&&by===v.at(-1)?1:-1);
    }
  }
});
