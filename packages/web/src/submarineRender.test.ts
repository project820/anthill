import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {MATERIAL,flatLens,flatOutline,flatRoll,glints,hotspot,pointerMesh,project,stride,wandMesh,type Pose} from './submarineRender.ts';
import {agentBox,agentSize,agentSpin,wandBox,wandSize,wandSpin} from './submarineScene.ts';
import {clampToBoard,facing,lean,rollStep,spawnStars,travel,travelTime,type Roll} from './submarineMotion.ts';

const vertices=(mesh:Float32Array)=>Array.from({length:mesh.length/stride},(_,i)=>mesh.subarray(i*stride,(i+1)*stride));

test('포인터와 마법봉은 앞뒤 두께가 있는 닫힌 값의 삼각형 메시다',()=>{
  for(const mesh of [pointerMesh(),wandMesh()]){
    assert.equal(mesh.length%(stride*3),0);
    const all=vertices(mesh);
    assert.ok(all.length>500);
    for(const v of all){
      assert.ok(v.every(Number.isFinite));
      assert.ok(Math.abs(Math.hypot(v[3],v[4],v[5])-1)<1e-4);
    }
    const z=all.map(v=>v[2]);
    assert.ok(Math.max(...z)-Math.min(...z)>.1,'두께');
  }
  const used=new Set(vertices(pointerMesh()).map(v=>v[6]));
  for(const m of ['titanium','side','band','lens','ring'] as const)assert.ok(used.has(MATERIAL[m]),m);
});

test('윗면은 위를, 옆면은 바깥을 본다',()=>{
  for(const v of vertices(pointerMesh())){
    if(v[6]===MATERIAL.titanium)assert.ok(v[5]>0);
    if(v[6]===MATERIAL.side)assert.ok(Math.abs(v[5])<1e-6);
  }
  const wing=vertices(pointerMesh()).filter(v=>v[6]===MATERIAL.side&&v[1]>-.5);
  assert.ok(wing.length&&wing.every(v=>v[0]*v[3]>=0),'좌우 날의 법선이 뒤집히지 않는다');
});

test('뾰족점은 기울기와 눌림에 상관없이 같은 화면 자리에 있다',()=>{
  for(const mesh of [pointerMesh(),wandMesh()])
    assert.ok(vertices(mesh).some(v=>Math.hypot(v[0],v[1],v[2])<1e-6),'메시의 꼭짓점이 원점이다');
  for(const tiltX of [-.4,0,.4])for(const tiltY of [-.4,0,.4])for(const press of [0,1]){
    const at=project([0,0,0],{tiltX,tiltY,press,spin:.73},100,190);
    assert.ok(Math.hypot(at.x-190*hotspot.x,at.y-190*hotspot.y)<1e-6);
  }
});

test('어떤 기울기에서도 몸체가 그림판 밖으로 잘리지 않고 뾰족점 위로 튀어나오지 않는다',()=>{
  for(const mesh of [pointerMesh(),wandMesh()])for(const tiltX of [-.35,0,.35])for(const tiltY of [-.35,0,.35])for(const v of vertices(mesh)){
    const at=project([v[0],v[1],v[2]],{tiltX,tiltY,press:0,spin:.73},100,190);
    assert.ok(at.x>0&&at.y>0&&at.x<190&&at.y<190,JSON.stringify(at));
    if(mesh.length===pointerMesh().length)assert.ok(at.y>190*hotspot.y-3,JSON.stringify({tiltX,tiltY,at}));
  }
});

test('이동은 출발점에서 시작해 목표에 정확히 닿는다',()=>{
  const from={x:10,y:20},to={x:510,y:320};
  assert.deepEqual(travel(from,to,0),from);
  assert.deepEqual(travel(from,to,1),to);
  assert.deepEqual(travel(from,to,4),to);
  assert.deepEqual(travel(to,to,.5),to);
  let last=0;
  for(let u=0;u<=1;u+=.05){const p=travel(from,to,u),d=(p.x-from.x)*500+(p.y-from.y)*300;assert.ok(d>=last-1e-6);last=d;}
  assert.equal(travelTime(0),0);
  assert.ok(travelTime(20)>=160&&travelTime(5000)<=640);
});

test('화면 밖 대상은 가장자리에 붙이고 밖이라고 알린다',()=>{
  const board={width:800,height:600};
  assert.deepEqual(clampToBoard({x:300,y:200},board,24),{x:300,y:200,outside:false});
  assert.deepEqual(clampToBoard({x:-90,y:900},board,24),{x:24,y:576,outside:true});
  assert.deepEqual(clampToBoard({x:5,y:5},board,24),{x:5,y:5,outside:false},'보드 안의 가장자리 대상은 옮기지 않는다');
  assert.deepEqual(clampToBoard({x:NaN,y:3},board,24),{x:24,y:24,outside:true});
  assert.deepEqual(clampToBoard({x:90,y:3},{width:20,height:20},24),{x:10,y:3,outside:true});
});

test('기울기와 별은 한도를 넘지 않는다',()=>{
  assert.deepEqual(lean(0,0),{tiltX:0,tiltY:0});
  const fast=lean(90,-90);
  assert.ok(Math.abs(fast.tiltX)<=.35&&Math.abs(fast.tiltY)<=.35);
  const stars=spawnStars({x:0,y:0},{x:4000,y:0},55,60,()=>.5);
  assert.equal(stars.length,5);
  assert.ok(stars.every(s=>s.life>=150&&s.life<=450&&s.size<=2.4));
  assert.equal(spawnStars({x:0,y:0},{x:1,y:0},0,160,()=>.5).length,0);
});

/** The AI pointer as large as it is drawn, in CSS pixels. */
function silhouette(pose:Pose){
  const tip=project([0,0,0],pose,agentSize,agentBox),at=vertices(pointerMesh()).map(v=>project([v[0],v[1],v[2]],pose,agentSize,agentBox));
  const x=at.map(p=>p.x),y=at.map(p=>p.y);
  return {length:Math.max(...at.map(p=>Math.hypot(p.x-tip.x,p.y-tip.y))),
    width:Math.max(...x)-Math.min(...x),height:Math.max(...y)-Math.min(...y),left:Math.min(...x),top:Math.min(...y),right:Math.max(...x),bottom:Math.max(...y)};
}

test('AI 포인터는 어떤 자세에서도 일반 커서 크기다',()=>{
  const still=silhouette({tiltX:0,tiltY:0,press:0,spin:agentSpin});
  assert.ok(Math.abs(still.length-24)<.5,JSON.stringify(still));
  for(const tiltX of [-.35,0,.35])for(const tiltY of [-.35,0,.35])for(const press of [0,.5,1]){
    const s=silhouette({tiltX,tiltY,press,spin:agentSpin});
    assert.ok(s.length>=22&&s.length<=26,JSON.stringify(s));
    assert.ok(Math.max(s.width,s.height)<=28);
    assert.ok(s.left>0&&s.top>0&&s.right<agentBox&&s.bottom<agentBox);
  }
});

test('소나와 그림자도 포인터에 맞춰 작다',()=>{
  const css=readFileSync(new URL('./submarineOverlay.css',import.meta.url),'utf8');
  const sonar=css.match(/\.sm-sonar>i\{[^}]*?width:([\d.]+)px;height:([\d.]+)px/);
  assert.ok(sonar&&+sonar[1]<=28&&sonar[1]===sonar[2],String(sonar));
  const shadow=css.match(/\.sm-agent>\.sm-flat\{filter:drop-shadow\(([\d.]+)px ([\d.]+)px ([\d.]+)px/);
  assert.ok(shadow&&shadow.slice(1).every(n=>+n<=2.5),String(shadow));
});

test('평면 그림에도 같은 크기의 뾰족점과 렌즈가 있다',()=>{
  const pose={tiltX:0,tiltY:0,press:0,spin:agentSpin},points=flatOutline('pointer',pose,agentSize,agentBox).split(' ').map(p=>p.split(',').map(Number));
  const tip=points[0],lens=flatLens(pose,agentSize,agentBox);
  assert.ok(Math.hypot(tip[0]-agentBox*hotspot.x,tip[1]-agentBox*hotspot.y)<.1);
  const reach=Math.max(...points.map(([x,y])=>Math.hypot(x-tip[0],y-tip[1])));
  assert.ok(reach>=22&&reach<=26,String(reach));
  assert.ok(lens.r>=1.4&&lens.r<=2.5);
  assert.ok(Math.hypot(lens.x-tip[0],lens.y-tip[1])<reach-lens.r);
});

const turns=Array.from({length:72},(_,i)=>i*Math.PI/36);

test('한 바퀴 도는 내내 촉과 꼬리 중심이 제자리에 있고 크기가 커서를 넘지 않는다',()=>{
  for(const [tiltX,tiltY] of [[0,0],[.35,-.35],[-.35,.35]]){
    const still:Pose={tiltX,tiltY,press:0,spin:agentSpin},tail=project([0,-1,0],still,agentSize,agentBox);
    for(const roll of turns){
      const pose={...still,roll},tip=project([0,0,0],pose,agentSize,agentBox),end=project([0,-1,0],pose,agentSize,agentBox);
      assert.ok(Math.hypot(tip.x-agentBox*hotspot.x,tip.y-agentBox*hotspot.y)<1e-9);
      assert.ok(Math.hypot(end.x-tail.x,end.y-tail.y)<1e-9);
      const s=silhouette(pose);
      assert.ok(s.length>=22&&s.length<=26,roll+JSON.stringify(s));
      assert.ok(s.left>0&&s.top>0&&s.right<agentBox&&s.bottom<agentBox,roll+JSON.stringify(s));
    }
  }
});

test('회전은 화면 위의 방향이 아니라 몸체만 돌린다',()=>{
  const still:Pose={tiltX:0,tiltY:0,press:0,spin:agentSpin},wing=(roll:number)=>project([.36,-.76,0],{...still,roll},agentSize,agentBox);
  assert.ok(Math.hypot(wing(0).x-wing(Math.PI).x,wing(0).y-wing(Math.PI).y)>10,'반 바퀴 뒤에는 날개가 반대쪽에 있다');
  assert.ok(Math.hypot(wing(0).x-wing(2*Math.PI).x,wing(0).y-wing(2*Math.PI).y)<1e-9);
});

test('몸체는 뒤와 옆에서도 닫혀 있고 읽힌다',()=>{
  const all=vertices(pointerMesh()),back=all.filter(v=>v[6]===MATERIAL.back);
  assert.ok(back.length>200&&back.every(v=>v[5]<0),'뒷면이 뒤를 본다');
  assert.ok(all.some(v=>v[6]===MATERIAL.lens&&v[2]<0)&&all.some(v=>v[6]===MATERIAL.lens&&v[2]>0),'렌즈가 앞뒤에 있다');
  // The width across the axis, which is all that is left when the blade is seen edge on.
  const still:Pose={tiltX:0,tiltY:0,press:0,spin:agentSpin},tip=project([0,0,0],still,agentSize,agentBox),end=project([0,-1,0],still,agentSize,agentBox);
  const n=Math.hypot(end.x-tip.x,end.y-tip.y),nx=-(end.y-tip.y)/n,ny=(end.x-tip.x)/n;
  for(const roll of turns){
    const across=all.map(v=>{const p=project([v[0],v[1],v[2]],{...still,roll},agentSize,agentBox);return p.x*nx+p.y*ny;});
    assert.ok(Math.max(...across)-Math.min(...across)>=5,roll+' '+(Math.max(...across)-Math.min(...across)));
  }
});

test('도는 동안 반짝임이 켜졌다 꺼지고 정면에 멈추면 없다',()=>{
  const still:Pose={tiltX:0,tiltY:0,press:0,spin:agentSpin};
  const bright=turns.map(roll=>Math.max(0,...glints({...still,roll},1).map(g=>g.strength)));
  assert.ok(Math.max(...bright)>.8&&Math.min(...bright)<.1,JSON.stringify(bright.map(b=>+b.toFixed(2))));
  const peaks=bright.filter((b,i)=>b>.5&&b>=bright.at(i-1)!&&b>bright[(i+1)%bright.length]).length;
  assert.ok(peaks>=2&&peaks<=6,String(peaks));
  assert.deepEqual(glints(still,0),[]);
  for(const roll of turns)for(const g of glints({...still,roll},1)){
    const at=project([...g.at],{...still,roll},agentSize,agentBox),r=g.size*agentSize;
    assert.ok(r<=4.5&&at.x-r>0&&at.y-r>0&&at.x+r<agentBox&&at.y+r<agentBox);
  }
});

test('회전은 되감기나 튀는 순간 없이 이어지고 정면에 앉는다',()=>{
  const slow=2*Math.PI/3200,fast=2*Math.PI/900;
  for(const pace of [slow,fast])for(let lead=0;lead<4000;lead+=137)for(const dt of [8,16.7,50]){
    let roll:Roll=facing,time=0,turned=0;
    const step=(want:number)=>{
      const next=rollStep(roll,dt,want);
      let moved=next.angle-roll.angle;
      moved=((moved%(2*Math.PI))+3*Math.PI)%(2*Math.PI)-Math.PI;
      assert.ok(moved>=-1e-3,'되감지 않는다 '+moved);
      assert.ok(moved<=.0125*dt+1e-3,'한 번에 튀지 않는다 '+moved/dt);
      turned+=moved;roll=next;time+=dt;
    };
    while(time<lead)step(pace);
    const from=time;
    while(roll!==facing&&time-from<4000)step(0);
    assert.equal(roll,facing,'정면에 앉는다');
    assert.ok(time-from<=2600,String(time-from));
    assert.ok(Math.abs(turned/(2*Math.PI)-Math.round(turned/(2*Math.PI)))<.01);
  }
  assert.equal(rollStep(facing,16,0),facing);
});

test('평면 그림도 같은 장축으로 돌고 옆에서도 사라지지 않는다',()=>{
  const still:Pose={tiltX:0,tiltY:0,press:0,spin:agentSpin};
  assert.equal(flatRoll(still,agentSize,agentBox).across,1);
  assert.equal(flatRoll({...still,roll:Math.PI},agentSize,agentBox).across,-1);
  for(const roll of turns)assert.ok(Math.abs(flatRoll({...still,roll},agentSize,agentBox).across)>=.25);
  const tip=project([0,0,0],still,agentSize,agentBox),end=project([0,-1,0],still,agentSize,agentBox);
  assert.ok(Math.abs(flatRoll(still,agentSize,agentBox).angle-Math.atan2(end.y-tip.y,end.x-tip.x))<1e-9);
});

test('사람의 마법봉도 커서 크기이고 별이 흔들리지 않는다',()=>{
  const mesh=vertices(wandMesh()),star=(pose:Pose)=>project([0,-.25,0],pose,wandSize,wandBox),still:Pose={tiltX:0,tiltY:0,press:0,spin:wandSpin};
  for(const tiltX of [-.14,0,.14])for(const tiltY of [-.14,0,.14]){
    const pose={...still,tiltX,tiltY},tip=project([0,0,0],pose,wandSize,wandBox),at=mesh.map(v=>project([v[0],v[1],v[2]],pose,wandSize,wandBox));
    const length=Math.max(...at.map(p=>Math.hypot(p.x-tip.x,p.y-tip.y)));
    assert.ok(length>=24&&length<=28,String(length));
    if(!tiltX&&!tiltY)assert.ok(Math.abs(length-26)<.4,String(length));
    assert.ok(at.every(p=>p.x>0&&p.y>0&&p.x<wandBox&&p.y<wandBox));
    assert.ok(Math.hypot(star(pose).x-star(still).x,star(pose).y-star(still).y)<.75);
  }
  const points=flatOutline('wand',still,wandSize,wandBox).split(' ').map(p=>p.split(',').map(Number));
  assert.ok(Math.hypot(points[0][0]-wandBox*hotspot.x,points[0][1]-wandBox*hotspot.y)<.1);
});
