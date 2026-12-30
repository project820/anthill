import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizeEdge,normalizeNode,type FlowDoc} from '@aflow/core';
import {wirePaths} from './wirePaths.ts';
import {boxes} from './diagram.ts';
import {popupOffset} from './CanvasPopup.tsx';

test('우클릭 메뉴는 가까운 모서리를 선택하고 캔버스 안에 머문다',()=>{
  assert.equal(popupOffset(40,200,728),44);
  assert.equal(popupOffset(717,200,728),513);
  for(const n of [-4,0,10,500,721,728,740])assert.ok(popupOffset(n,200,728)>=8&&popupOffset(n,200,728)<=520);
});

export function sampleCurve(d:string){
  const v=d.match(/-?[\d.]+(?:e[+-]?\d+)?/g)!.map(Number);
  assert.equal((v.length-2)%6,0,d);
  const samples=[];
  for(let i=0;i<v.length-2;i+=6)for(let k=0;k<=80;k++){
    const t=k/80,u=1-t;
    const at=(j:number)=>v[j]*u**3+3*v[j+2]*u*u*t+3*v[j+4]*u*t*t+v[j+6]*t**3;
    samples.push({x:at(i),y:at(i+1)});
  }
  return samples;
}
for(const layout of ['LR','TB'] as const){
  const lr=layout==='LR';
  const pt=(a:number,b:number)=>lr?{x:a,y:b}:{x:b,y:a};
  const item=(id:string,a:number,b:number)=>normalizeNode({id,kind:'group',collapsed:true,title:id,...pt(a,b)});
  const doc:FlowDoc={flow:{id:'f',layout,mode:'concept',brainstorm:true,title:'',rev:0,created_at:'',updated_at:''},
    nodes:[item('a',10,0),{...item('b',970,38),pinned:true},item('block',450,10)],
    edges:[normalizeEdge({id:'forward',source:'a',target:'b'}),normalizeEdge({id:'back',source:'b',target:'a'})]};
  test(layout+' 고정된 그룹 사이에서 연결되지 않은 장애물도 피하고 양 끝은 포트 방향을 따른다',()=>{
    const paths=wirePaths(doc);
    assert.equal(paths.size,2);
    for(const path of paths.values()){
      const v=path.d.match(/-?[\d.]+(?:e[+-]?\d+)?/g)!.map(Number);
      const u=lr?0:1;
      assert.ok(v[u+2]>v[u]&&v.at(-2+u)!>v.at(-4+u)!,path.d);
      assert.equal(v[1-u],v[3-u]);assert.equal(v.at(-1-u),v.at(-3-u));
      for(const p of sampleCurve(path.d))for(const r of boxes(doc).values()){
        assert.ok(p.x<=r.x||p.y<=r.y||p.x>=r.x+r.width||p.y>=r.y+r.height,path.d);
      }
    }
  });
}

import {applyOps} from '@aflow/core';
import {tidy} from './islands.ts';
for(const layout of ['LR','TB'] as const){
  test(layout+' 생성 순서가 반대여도 출력 순서에 따라 형제 그룹을 배치한다',()=>{
    const group=(id:string)=>normalizeNode({id,kind:'group',collapsed:true,title:id});
    const parent={...group('p'),outputs:[{id:'o1',label:'첫 갈래'},{id:'o2',label:'둘째 갈래'}]};
    const doc:FlowDoc={flow:{id:'f',layout,mode:'concept',brainstorm:true,title:'',rev:0,created_at:'',updated_at:''},
      nodes:[parent,group('second'),group('first')],edges:['second','first'].map((target,i)=>
        normalizeEdge({id:'e'+i,source:'p',source_port:i?'o1':'o2',target}))};
    const placed=applyOps(doc,tidy(doc));
    const [,second,first]=placed.nodes;
    assert.ok(layout==='LR'?first.y<second.y:first.x<second.x);
    assert.deepEqual(placed.edges,doc.edges);
    assert.deepEqual(applyOps(placed,tidy(placed)),placed);
  });
}
for(const layout of ['LR','TB'] as const){
  test(layout+' 39px 틈에서도 고정한 가운데 그룹을 우회한다',()=>{
    const nodes=['a','b','c'].map((id,i)=>normalizeNode({id,kind:'group',title:id,collapsed:true,pinned:i===1,
      x:layout==='LR'?i*253:0,y:layout==='TB'?i*161:0}));
    const doc:FlowDoc={flow:{id:'test',layout,title:'',rev:0,mode:'concept',brainstorm:true,created_at:'',updated_at:''},
      nodes,edges:[normalizeEdge({id:'e',source:'a',target:'c'})]};
    const b=boxes(doc).get('b')!;
    const points=sampleCurve(wirePaths(doc).get('e')!.d);
    assert.ok(!points.some(p=>p.x>b.x&&p.y>b.y&&p.x<b.x+b.width&&p.y<b.y+b.height));
  });
}

import {planBranch} from './branchCurve.ts';
test('바로 아래 카드로 가는 선은 바깥을 돌지 않고 두 카드 사이로 지난다',()=>{
  for(const lr of [true,false]){
    const box=(at:number)=>lr?{x:0,y:at,width:176,height:64}:{x:at,y:0,width:176,height:64};
    const step=(lr?64:176)+20,a=box(0),b=box(step);
    const start=lr?{x:183,y:32}:{x:88,y:71},end=lr?{x:-7,y:step+32}:{x:step+88,y:-7};
    const {d}=planBranch(start,end,lr,[a,b,box(step*2)]),points=sampleCurve(d);
    assert.ok(points.every(p=>[a,b].every(r=>p.x<=r.x||p.x>=r.x+r.width||p.y<=r.y||p.y>=r.y+r.height)));
    assert.ok(points.every(p=>(lr?p.y:p.x)>=0&&(lr?p.y:p.x)<=step+(lr?64:176)),d);
  }
});

/** Times a curve changes direction across the flow. An S does so never; a wiggle does. */
const swings=(points:{x:number;y:number}[],lr:boolean)=>{
  const v=points.map(p=>lr?p.y:p.x);
  let last=0,count=0;
  for(let i=1;i<v.length;i++){const step=v[i]-v[i-1];if(Math.abs(step)<.01)continue;const sign=Math.sign(step);if(last&&sign!==last)count++;last=sign;}
  return count;
};
const free=(points:{x:number;y:number}[],cards:{x:number;y:number;width:number;height:number}[])=>
  points.every(p=>cards.every(r=>p.x<=r.x||p.x>=r.x+r.width||p.y<=r.y||p.y>=r.y+r.height));

for(const lr of [true,false]){
  const at=(u:number,v:number)=>lr?{x:u,y:v}:{x:v,y:u};
  const card=(u:number,v:number,w=180,h=80)=>lr?{x:u,y:v,width:w,height:h}:{x:v,y:u,width:h,height:w};
  const name=lr?'가로':'세로';
  test(name+' 막는 카드가 없으면 S자 하나로 잇고 가운데서 대칭이다',()=>{
    const path=planBranch(at(0,0),at(600,300),lr),points=sampleCurve(path.d);
    assert.equal(path.d.split('C').length-1,1);
    assert.equal(swings(points,lr),0);
    assert.deepEqual(path.mid,at(300,150));
  });
  test(name+' 카드가 막으면 꺾는 자리를 틈으로 옮기고, 굽이치지 않는다',()=>{
    const cards=[card(260,60),card(260,200)],path=planBranch(at(0,0),at(900,420),lr,cards),points=sampleCurve(path.d);
    assert.ok(free(points,cards),path.d);
    assert.equal(swings(points,lr),0,path.d);
  });
  test(name+' 곧은 길을 막은 카드는 한쪽으로만 비켜 간다',()=>{
    const cards=[card(300,-40)],path=planBranch(at(0,0),at(800,0),lr,cards),points=sampleCurve(path.d);
    assert.ok(free(points,cards),path.d);
    assert.equal(swings(points,lr),1,path.d);
  });
  test(name+' 되돌아가는 선은 고리 하나로 돈다',()=>{
    const cards=[card(-187,-40),card(207,-40),card(607,-40)],path=planBranch(at(794,0),at(200,0),lr,cards),points=sampleCurve(path.d);
    assert.ok(free(points,cards),path.d);
    assert.equal(swings(points,lr),1,path.d);
  });
}

test('촘촘한 보드에서도 선을 빠르게 그린다',()=>{
  let seed=7;
  const random=(n:number)=>(seed=seed*16807%2147483647)%n;
  const cards=Array.from({length:80},(_,i)=>({x:i%10*250,y:Math.floor(i/10)*110,width:176,height:64}));
  const used:Parameters<typeof planBranch>[4]=[],start=performance.now();
  for(let i=0;i<120;i++){
    const a=cards[random(80)],b=cards[random(80)];
    if(a===b)continue;
    const {d}=planBranch({x:a.x+183,y:a.y+32},{x:b.x-7,y:b.y+32},true,cards,used);
    assert.doesNotMatch(d,/NaN|Infinity/);
  }
  const ms=performance.now()-start;
  assert.ok(ms<700,ms+'ms');
  console.log('120 lines on 80 cards',Math.round(ms)+'ms');
});


for(const lr of [true,false]){
  const pt=(u:number,v:number)=>lr?{x:u,y:v}:{x:v,y:u};
  const across=(p:{x:number;y:number})=>lr?p.y:p.x;
  const card=(u:number,v:number,w=100,h=60)=>lr?{x:u,y:v,width:w,height:h}:{x:v,y:u,width:h,height:w};
  /** Where the line crosses a place along the flow. */
  const levels=(d:string,u:number)=>{
    const points=sampleCurve(d),out:number[]=[];
    for(let i=1;i<points.length;i++){
      const [a,b]=[points[i-1],points[i]].map(p=>lr?p.x:p.y);
      if((a-u)*(b-u)<=0&&a!==b)out.push(Math.round(across(points[i])));
    }
    return [...new Set(out)];
  };
  const name=lr?'가로':'세로';
  // Two columns of three cards, 30 apart.
  const grid=[200,460].flatMap(u=>[-120,-30,60].map(v=>card(u,v)));
  const own=[card(-107,-30),card(707,-30)];
  test(name+' 피할 노드가 없으면 손잡이를 어디로 끌어도 S자 하나 그대로다',()=>{
    const plain=planBranch(pt(0,0),pt(400,60),lr,[],[],0).d;
    for(const u of [-600,-120,0,90,700])for(const v of [-420,-30,25,300])assert.equal(planBranch(pt(0,0),pt(400,60),lr,[],[],0,pt(u,v)).d,plain);
  });
  test(name+' 손잡이는 지나갈 틈만 고르고, 선은 그 틈의 한가운데로 간다',()=>{
    const line=(u:number,v:number)=>planBranch(pt(0,0),pt(700,0),lr,[...own,...grid],[],0,pt(u,v)).d;
    assert.deepEqual([levels(line(0,-40),250),levels(line(0,-40),510)],[[-45],[-45]]);
    assert.equal(line(0,-30),line(0,-60),'같은 틈 안에서는 선이 움직이지 않는다');
    assert.deepEqual(levels(line(0,-170),250),[-132]);
    assert.equal(line(0,-170),line(0,-400),'손잡이를 멀리 끌어도 선은 카드 곁에 남는다');
    assert.deepEqual([levels(line(150,100),250),levels(line(150,100),510)],[[45],[132]],'열마다 가까운 틈을 고른다');
  });
  test(name+' 손잡이를 어디에 놓아도 카드를 가로지르지 않는다',()=>{
    const cards=[...own,...grid];
    /** Every piece leaves the way the last one arrived. */
    const smooth=(d:string)=>{
      const v=d.match(/-?[\d.]+/g)!.map(Number),way=(i:number)=>{const x=v[i+2]-v[i],y=v[i+3]-v[i+1],n=Math.hypot(x,y);return [x/n,y/n];};
      for(let i=6;i+6<v.length;i+=6){const [a,b]=[way(i-2),way(i)];if(a[0]*b[0]+a[1]*b[1]<.95)return false;}
      return true;
    };
    for(const [a,b] of [[pt(0,0),pt(700,0)],[pt(814,0),pt(-114,0)]])for(let u=-700;u<=700;u+=175)for(let v=-330;v<=330;v+=55){
      const {d}=planBranch(a,b,lr,cards,[],0,pt(u,v));
      assert.ok(free(sampleCurve(d),cards),[u,v,d].join(' '));
      assert.ok(smooth(d),[u,v,d].join(' '));
    }
  });
  test(name+' 양 끝 밖의 노드 너머로 끌면 그 노드를 돌아서 온다',()=>{
    const cards=[card(-107,-30),card(200,-230),card(200,-30),card(460,-30)],line=planBranch(pt(0,0),pt(193,-200),lr,cards,[],0,pt(520,190)),points=sampleCurve(line.d);
    assert.ok(free(points,cards),line.d);
    assert.equal(Math.round(Math.max(...points.map(p=>lr?p.x:p.y))),579);
  });
  test(name+' 노드를 옮기면 손잡이도 함께 따라가 같은 모양을 지킨다',()=>{
    // With only the cards of its own two ends around, the line stays one S wherever the handle is.
    const pair=[card(-107,-30),card(407,30)],plain=planBranch(pt(0,0),pt(400,60),lr,pair).d;
    for(const u of [-700,-300,300,700])for(const v of [-300,200])assert.equal(planBranch(pt(0,0),pt(400,60),lr,pair,[],0,pt(u,v)).d,plain);
  });
  test(name+' 양 끝 사이를 통째로 막은 카드는 바깥으로 돌아간다',()=>{
    const cards=[card(-107,-30),card(67,770),card(-40,300,200)],{d}=planBranch(pt(0,0),pt(60,800),lr,cards);
    assert.ok(free(sampleCurve(d),cards),d);
  });
  test(name+' 같은 틈을 고른 손잡이는 옮긴 뒤에도 같은 모양이다',()=>{
    const at=(du:number,dv:number)=>planBranch(pt(du,dv),pt(700+du,dv),lr,grid.map(r=>lr?{...r,x:r.x+du,y:r.y+dv}:{...r,x:r.x+dv,y:r.y+du}),[],0,pt(0,-170));
    const [a,b]=[at(0,0),at(50,70)];
    assert.deepEqual([b.mid.x-a.mid.x,b.mid.y-a.mid.y].map(Math.round),lr?[50,70]:[70,50]);
  });
}
test('예전 기준으로 저장한 손잡이는 그림에 쓰지 않고, 새로 끈 손잡이만 쓴다',()=>{
  const doc=(bend?:{x:number;y:number;mid?:boolean}):FlowDoc=>({flow:{id:'f',layout:'LR',mode:'concept',brainstorm:true,arrange:'free',title:'',rev:0,created_at:'',updated_at:''},
    nodes:['a','c','b'].map((id,i)=>normalizeNode({id,kind:'draft',title:id,x:i*400})),edges:[normalizeEdge({id:'e',source:'a',target:'b',...(bend&&{bend})})]});
  const plain=wirePaths(doc()).get('e')!.d,moved=[-200,200].map(y=>wirePaths(doc({x:0,y,mid:true})).get('e')!.d);
  assert.equal(wirePaths(doc({x:922,y:-201})).get('e')!.d,plain);
  assert.notEqual(moved[0],moved[1]);
  assert.equal(wirePaths(doc()).get('e')!.again!({x:0,y:200}).d,moved[1],'끄는 동안 보이는 선과 놓은 뒤의 선이 같다');
});
test('카드가 빽빽한 보드에서도 카드를 가로지르지 않고, 끄는 동안 본 선 그대로 놓인다',()=>{
  let seed=5;
  const random=(n:number)=>(seed=seed*16807%2147483647)%n;
  for(let k=0;k<12;k++){
    const gap=40+random(100),row=90+random(60),nodes=Array.from({length:48},(_,i)=>normalizeNode({id:'n'+i,kind:'draft',title:'n',x:i%8*(176+gap)+random(20),y:Math.floor(i/8)*row}));
    const edges=Array.from({length:24},(_,i)=>normalizeEdge({id:'e'+i,source:'n'+random(24),target:'n'+(24+random(24)),...(i%5===0&&{bend:{x:random(800)-400,y:random(600)-300,mid:true}})}));
    const doc:FlowDoc={flow:{id:'f',layout:'LR',mode:'concept',brainstorm:true,arrange:'free',title:'',rev:0,created_at:'',updated_at:''},nodes,edges};
    const lines=wirePaths(doc),cards=[...boxes(doc).values()];
    for(const [id,line] of lines)assert.ok(free(sampleCurve(line.d),cards),id+' '+line.d);
    const moved=edges[1+random(4)],bend={x:random(900)-450,y:random(700)-350};
    const dropped=wirePaths({...doc,edges:edges.map(e=>e===moved?{...e,bend:{...bend,mid:true}}:e)});
    assert.equal(lines.get(moved.id)!.again!(bend).d,dropped.get(moved.id)!.d);
  }
});

for(const layout of ['LR','TB'] as const)test(layout+' 테두리에 붙은 안쪽 노드로 가는 선은 되돌아 나오지 않는다',()=>{
  const lr=layout==='LR',at=(u:number,v:number)=>lr?{x:u,y:v}:{x:v,y:u};
  for(const v of [-220,-96,-90,-84]){
    const {d}=planBranch(at(212,v),at(222,-90),lr,[{...at(229,-122),width:148,height:64}]);
    const us=sampleCurve(d).map(p=>lr?p.x:p.y);
    assert.ok(us.every((u,i)=>u>=212&&u<=222&&(!i||u>=us[i-1]-.01)),d);
  }
});
