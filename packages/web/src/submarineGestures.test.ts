import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createGestureReader,type Gesture,type Sample} from './submarineGestures.ts';

const read=(samples:Sample[])=>{const reader=createGestureReader();return samples.map(s=>reader.push(s)).filter((g):g is Gesture=>!!g);};
/** A repeatable stand-in for chance. */
const dice=(seed:number)=>()=>{seed=(seed*1664525+1013904223)>>>0;return seed/2**32;};
const line=(from:[number,number],to:[number,number],start:number,ms:number,noise:()=>number=()=>0):Sample[]=>
  Array.from({length:Math.max(2,Math.round(ms/16))},(_,i)=>{
    const u=(i+1)/Math.max(2,Math.round(ms/16)),k=u*u*u*(10-15*u+6*u*u); // minimum-jerk reach, like a hand
    return {x:from[0]+(to[0]-from[0])*k+noise(),y:from[1]+(to[1]-from[1])*k+noise(),t:start+u*ms};
  });
const loop=(cx:number,cy:number,rx:number,ry:number,{ms=800,turn=1,from=-Math.PI/2,start=0,noise=():number=>0}={}):Sample[]=>
  Array.from({length:Math.round(ms/16)+1},(_,i)=>{
    const a=from+turn*2*Math.PI*i/Math.round(ms/16);
    return {x:cx+rx*Math.cos(a)+noise(),y:cy+ry*Math.sin(a)+noise(),t:start+i*16};
  });
const path=(points:[number,number][],ms:number,noise:()=>number=()=>0)=>points.slice(1).flatMap((p,i)=>line(points[i],p,i*ms,ms,noise));

test('동그라미의 중심을 보드 위 대상으로 돌려준다',()=>{
  const chance=dice(7),noise=()=>(chance()-.5)*3;
  for(const turn of [1.05,-1.05])for(const [rx,ry] of [[26,26],[90,90],[170,75],[60,140]])for(const ms of [420,900,2000]){
    const found=read(loop(500,300,rx,ry,{ms,turn,noise}));
    assert.equal(found.length,1,[turn,rx,ry,ms].join());
    assert.equal(found[0].kind,'circle');
    assert.ok(Math.hypot(found[0].at.x-500,found[0].at.y-300)<.16*Math.max(rx,ry)+3,JSON.stringify(found[0]));
  }
});

test('납작한 동그라미는 가로와 세로 반지름을 따로 알린다',()=>{
  const chance=dice(11),noise=()=>(chance()-.5)*3;
  for(const [rx,ry] of [[210,60],[60,170],[90,90]])for(const turn of [1.05,-1.05])for(let k=0;k<8;k++){
    // Wherever the hand begins, its first stretch belongs to the ring too.
    const [found]=read(loop(500,300,rx,ry,{turn,noise,from:k*Math.PI/4}));
    assert.ok(found?.kind==='circle');
    assert.ok(Math.abs(found.rx-rx)<=rx*.06+2&&Math.abs(found.ry-ry)<=ry*.06+2,JSON.stringify(found));
    const inside=(x:number,y:number)=>((x-found.at.x)/found.rx)**2+((y-found.at.y)/found.ry)**2<=1;
    // Three cards in a row inside a flat ring, and one above it that a round one would have taken in.
    if(rx===210)assert.deepEqual([[350,300],[500,300],[650,300],[500,200]].map(([x,y])=>inside(x,y)),[true,true,true,false]);
  }
});

test('다가갔다가 그리고 떠나도 동그라미만 읽는다',()=>{
  const samples=[...line([100,600],[500,210],0,400),...loop(500,300,90,90,{start:400,turn:1.05})];
  const end=samples.at(-1)!;
  const found=read([...samples,...line([end.x,end.y],[900,80],end.t,400)]);
  assert.deepEqual(found.map(g=>g.kind),['circle']);
  assert.ok(Math.hypot(found[0].at.x-500,found[0].at.y-300)<18,JSON.stringify(found[0]));
});

test('가로, 세로, 비스듬한 흔들기를 읽는다',()=>{
  for(const [dx,dy] of [[80,0],[0,70],[60,45]]){
    const found=read(path([[400,300],[400+dx,300+dy],[400-dx,300-dy],[400+dx,300+dy],[400-dx,300-dy],[400+dx,300+dy]],130));
    assert.deepEqual(found.map(g=>g.kind),['shake'],[dx,dy].join());
    assert.ok(Math.hypot(found[0].at.x-400,found[0].at.y-300)<40);
  }
});

test('보통의 이동은 손짓으로 읽지 않는다',()=>{
  const chance=dice(3),shiver=()=>(chance()-.5)*4;
  const cases:Record<string,Sample[]>={
    직선:path([[50,50],[900,400]],600),
    꺾기:path([[50,50],[600,60],[610,500]],300),
    '두 노드 비교':path([[200,300],[620,310],[210,300],[610,305],[200,300]],420),
    '짧은 되돌림':path([[200,300],[300,300],[220,300]],160),
    '멈춘 손떨림':Array.from({length:300},(_,i)=>({x:400+shiver(),y:300+shiver(),t:i*16})),
    반원:loop(400,300,120,120,{turn:.5}),
    '큰 곡선':loop(400,300,300,200,{turn:.7,ms:900}),
    '느린 배회':loop(400,300,260,200,{turn:1.05,ms:6000}),
    '글 읽기':path([[100,100],[500,104],[110,130],[500,134],[110,160],[500,164]],300),
    '세 노드 순회':path([[200,200],[600,220],[400,520],[200,200]],380),
    '네 노드 순회':path([[200,200],[600,200],[600,500],[200,500],[200,200]],330),
  };
  for(const [name,samples] of Object.entries(cases))assert.deepEqual(read(samples),[],name);
});

test('몇 곳을 서둘러 살펴도 흔들기로 읽지 않는다',()=>{
  // Both were read as a shake once. Each reach takes about twice as long as a stroke of a shake.
  assert.deepEqual(read(path([[649,381],[542,563],[825,429],[528,505],[894,177]],288)),[]);
  assert.deepEqual(read(path([[772,678],[473,233],[445,488],[517,372],[549,461]],304)),[]);
});

test('노드 사이를 오가는 무작위 이동 3,000번에서 오인하지 않는다',()=>{
  const chance=dice(20261226),reader=createGestureReader(),noise=()=>(chance()-.5)*2,wrong:Gesture[]=[];
  let at:[number,number]=[600,400],t=0;
  for(let i=0;i<3000;i++){
    const to:[number,number]=[60+chance()*1300,60+chance()*700],ms=300+chance()*600;
    for(const s of line(at,to,t,ms,noise)){const g=reader.push(s);if(g)wrong.push(g);}
    at=to;t+=ms+(chance()<.5?chance()*300:0);
  }
  assert.deepEqual(wrong,[]);
});

test('휘어진 이동이 이어져 고리가 되어도 동그라미로 읽지 않는다',()=>{
  // Real reaches bow to one side, so three or four of them can close into something round.
  const chance=dice(7919),reader=createGestureReader(),wrong:Gesture[]=[];
  let at={x:600,y:400},t=0;
  for(let i=0;i<3000;i++){
    const to={x:60+chance()*1300,y:60+chance()*700},ms=220+chance()*680,bow=(chance()-.5)*.35,steps=Math.round(ms/16);
    for(let k=1;k<=steps;k++){
      const u=k/steps,s=u*u*u*(10-15*u+6*u*u),dx=to.x-at.x,dy=to.y-at.y,b=Math.sin(Math.PI*s)*bow;
      const g=reader.push({x:at.x+dx*s-dy*b+(chance()-.5)*2,y:at.y+dy*s+dx*b+(chance()-.5)*2,t:t+u*ms});
      if(g)wrong.push(g);
    }
    at=to;t+=ms+(chance()<.5?chance()*300:0);
  }
  assert.ok(wrong.length<=1,JSON.stringify(wrong.slice(0,3))+' '+wrong.length);
});

test('화면이 움직여 다시 시작하면 앞의 획을 잇지 않는다',()=>{
  const reader=createGestureReader(),samples=loop(400,300,90,90,{turn:1.05});
  const found=samples.map((s,i)=>{if(i===Math.round(samples.length/2))reader.reset();return reader.push(s);}).filter(Boolean);
  assert.deepEqual(found,[]);
});

test('계속 돌려도 한 번의 손짓을 연달아 알리지 않고, 잘못된 좌표를 견딘다',()=>{
  const found=read(loop(400,300,90,90,{turn:2,ms:1000}));
  assert.equal(found.length,1);
  const reader=createGestureReader();
  assert.equal(reader.push({x:NaN,y:0,t:0}),null);
  assert.equal(reader.push({x:0,y:0,t:10}),null);
  assert.equal(reader.push({x:0,y:0,t:5}),null);
});
