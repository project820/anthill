import {test} from 'node:test';
import {registerHooks} from 'node:module';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {appLocales,type Door} from '@aflow/core';
import {getAppLocale,setAppLocale} from '../i18n.ts';
import assert from 'node:assert/strict';
import {grain,layout,mood,reach,rounds,score,socket,type Box,type End,type Plan} from './scene.ts';

/* Screens as the browser lays them out: the size, and where the door stands in it. */
const screens:[w:number,h:number,door:[number,number,number,number],flow:{down:boolean;part:number;meet:number}][]=[
  [320,568,[16,190,288,292],{down:true,part:2,meet:2}],
  [390,844,[16,380,358,292],{down:true,part:2,meet:2}],
  [768,1024,[198,348,372,328],{down:true,part:3,meet:3}],
  [1024,768,[326,220,372,328],{down:true,part:3,meet:3}],
  [1200,680,[414,176,372,328],{down:false,part:3,meet:3}],
  [1280,720,[454,196,372,328],{down:false,part:3,meet:3}],
  [1311,760,[470,216,372,328],{down:false,part:3,meet:3}],
  [1440,900,[534,286,372,328],{down:false,part:3,meet:3}],
  [1920,1080,[774,376,372,328],{down:false,part:3,meet:3}],
  [1280,560,[454,116,372,328],{down:false,part:1,meet:1}],
];
const plans=screens.map(([w,h,[x,y,dw,dh],flow])=>({name:w+'x'+h,w,h,flow,plan:layout(w,h,{x,y,w:dw,h:dh})}));
/** How deep inside a box a point lies. Below zero it is outside by that much. */
const depth=(b:Box,x:number,y:number)=>Math.min(x-b.x,b.x+b.w-x,y-b.y,b.y+b.h-y);
const boxes=(plan:Plan):(Box&{id:Exclude<End,null>})[]=>[{id:'door',...plan.door},...plan.nodes];
const leaving=(plan:Plan,id:string)=>plan.wires.filter(w=>w.from===id).length,arriving=(plan:Plan,id:string)=>plan.wires.filter(w=>w.to===id).length;
/** Everything that shows at a moment, as lengths in pixels. */
const shown=(plan:Plan,time:number)=>{const notes=score(plan);return rounds(notes,time).flatMap(t=>plan.wires.map((w,i)=>{const [a,b]=reach(notes,i,t);return (b-a)*w.length;})).reduce((a,b)=>a+b,0);};

test('선은 소켓에서 시작해 소켓에서 끝나고 화면 밖에서 들어와 화면 밖으로 나간다',()=>{
  for(const {name,w,h,plan} of plans){
    const off=(x:number,y:number)=>x<0||y<0||x>w||y>h;
    for(const wire of plan.wires){
      const last=wire.x.length-1,label=name+' '+wire.from+'>'+wire.to;
      if(wire.from){const p=socket(plan,wire.from,'out');assert.ok(Math.hypot(p.x-wire.x[0],p.y-wire.y[0])<1,label);}else assert.ok(off(wire.x[0],wire.y[0]),label);
      if(wire.to){const p=socket(plan,wire.to,'in');assert.ok(Math.hypot(p.x-wire.x[last],p.y-wire.y[last])<1,label);}else assert.ok(off(wire.x[last],wire.y[last]),label);
      for(let i=1;i<=last;i++)assert.ok(Math.hypot(wire.x[i]-wire.x[i-1],wire.y[i]-wire.y[i-1])<4,label+' 끊김');
    }
    assert.equal(plan.wires.filter(wire=>!wire.from).length,1,name);
    assert.equal(plan.wires.filter(wire=>!wire.to).length,1,name);
  }
});

test('한 노드에서 갈라지고 뒤에서 다시 한 곳으로 모인다',()=>{
  for(const {name,flow,plan} of plans){
    assert.equal(plan.down,flow.down,name);
    const first=plan.wires.find(wire=>!wire.from)!.to!;
    assert.equal(leaving(plan,first),flow.part,name+' 갈라짐');
    // On a phone the lines meet at the door, and otherwise at the last node.
    assert.equal(Math.max(arriving(plan,'door'),arriving(plan,'check')),flow.meet,name+' 모임');
    for(const {id} of boxes(plan))assert.ok(arriving(plan,id)>0&&leaving(plan,id)>0,name+' '+id+' 이어짐');
  }
});

test('너비 1200~1311, 높이 680 이상인 창에서도 세 갈래로 갈라졌다가 모인다',()=>{
  for(let w=1200;w<=1311;w++)for(let h=680;h<=1100;h+=20){
    const plan=layout(w,h,{x:Math.round((w-372)/2),y:Math.round((h-328)/2),w:372,h:328}),name=w+'x'+h;
    assert.equal(plan.down,false,name);
    assert.equal(leaving(plan,'ask'),3,name);
    assert.equal(arriving(plan,'check'),3,name);
  }
});

test('선은 문과 노드 안으로 들어가지 않고 남의 노드 곁도 스치지 않는다',()=>{
  const check=(plan:Plan,name:string)=>{
    for(const wire of plan.wires)for(const box of boxes(plan)){
      const own=box.id===wire.from||box.id===wire.to;
      for(let i=0;i<wire.x.length;i++)assert.ok(depth(box,wire.x[i],wire.y[i])<(own?0:-12),name+' '+wire.from+'>'+wire.to+'가 '+box.id+'에 닿음');
    }
  };
  for(const {name,plan} of plans)check(plan,name);
  for(let w=1200;w<=1311;w+=3)for(const h of [680,720,800,900])check(layout(w,h,{x:Math.round((w-372)/2),y:Math.round((h-328)/2),w:372,h:328}),w+'x'+h);
});

test('노드는 화면 안에 있고 문이나 다른 노드와 겹치지 않는다',()=>{
  for(const {name,w,h,plan} of plans){
    const all=boxes(plan);
    for(const n of plan.nodes)assert.ok(n.x>=0&&n.y>=0&&n.x+n.w<=w&&n.y+n.h<=h,name+' '+n.id+' 화면 밖');
    all.forEach((a,i)=>all.slice(i+1).forEach(b=>assert.ok(Math.max(a.x-(b.x+b.w),b.x-(a.x+a.w),a.y-(b.y+b.h),b.y-(a.y+a.h))>=20,name+' '+a.id+'와 '+b.id+' 겹침')));
  }
});

test('끝을 나누지 않는 두 선은 서로 넘지 않는다',()=>{
  for(const {name,plan} of plans)plan.wires.forEach((a,i)=>plan.wires.slice(i+1).forEach(b=>{
    if([a.from,a.to].some(end=>end&&(end===b.from||end===b.to)))return;
    for(let k=0;k<a.x.length;k+=2)for(let m=0;m<b.x.length;m+=2)assert.ok(Math.hypot(a.x[k]-b.x[m],a.y[k]-b.y[m])>40,name+' '+a.from+'>'+a.to+' / '+b.from+'>'+b.to);
  }));
});

test('바닥의 가는 선은 문 양쪽으로 갈라져 지나가고 문 안으로 들어가지 않는다',()=>{
  for(const {name,w,h,plan} of plans){
    const lines=grain(w,h,plan.door,plan.down),{door,down}=plan,mid=down?door.x+door.w/2:door.y+door.h/2,at=down?door.y+door.h/2:door.x+door.w/2;
    for(const line of lines)for(let i=0;i<line.x.length;i++)assert.ok(depth(door,line.x[i],line.y[i])<-8,name);
    // Where the door stands, some of them pass on one side of it and some on the other.
    const sides=lines.map(line=>{let k=0;for(let i=1;i<line.x.length;i++)if(Math.abs((down?line.y[i]:line.x[i])-at)<Math.abs((down?line.y[k]:line.x[k])-at))k=i;return Math.sign((down?line.x[k]:line.y[k])-mid);});
    assert.ok(sides.includes(-1)&&sides.includes(1),name);
  }
});

test('선은 앞 노드에 닿아 일이 끝난 뒤에 떠나고 한 노드의 선들은 조금씩 어긋나 떠난다',()=>{
  for(const {name,plan} of plans){
    const notes=score(plan);
    plan.wires.forEach((wire,i)=>{
      const {start,dur}=notes.beats[i];
      assert.ok(start>=0&&dur>=1.3&&dur<=4.2,name);
      if(!wire.from){assert.equal(start,0,name);return;}
      const arrived=Math.max(...plan.wires.flatMap((v,k)=>v.to===wire.from?[notes.beats[k].start+notes.beats[k].dur]:[]));
      assert.ok(start>=arrived+1-1e-9&&start<arrived+2,name+' '+wire.from+'>'+wire.to);
    });
    for(const {id} of boxes(plan)){
      const starts=plan.wires.flatMap((wire,i)=>wire.from===id?[notes.beats[i].start]:[]);
      assert.equal(new Set(starts.map(v=>v.toFixed(3))).size,starts.length,name+' '+id);
    }
  }
});

test('선은 뒤로 물러나지 않고 머리와 꼬리가 느리게 떠나 느리게 닿는다',()=>{
  for(const {name,plan} of plans){
    const notes=score(plan);
    plan.wires.forEach((_,i)=>{
      let before=reach(notes,i,0),fastest=0;
      for(let t=0;t<=2*notes.period;t+=1/60){
        const now=reach(notes,i,t);
        assert.ok(now[0]>=before[0]&&now[1]>=before[1]&&now[0]<=now[1]&&now[0]>=0&&now[1]<=1,name);
        fastest=Math.max(fastest,now[1]-before[1]);before=now;
      }
      const {start,dur}=notes.beats[i],first=reach(notes,i,start+dur*.05)[1],last=1-reach(notes,i,start+dur*.95)[1];
      // An even pace would cover a twentieth of the way in a twentieth of the time.
      assert.ok(first<.02&&last<.02&&fastest>1.5/60/dur,name);
    });
  }
});

test('동작을 줄이면 모든 선과 완료 표시가 다 그려진 한 장면이 선다',()=>{
  for(const {name,plan} of plans){
    const notes=score(plan);
    assert.ok(notes.still>notes.end&&notes.still<notes.lag,name);
    plan.wires.forEach((_,i)=>assert.deepEqual(reach(notes,i,notes.still),[0,1],name));
    for(const {id} of plan.nodes)assert.equal(mood(notes,id,[notes.still]),'done',name+' '+id);
  }
});

test('노드는 선이 닿을 때 깨어나 일하고 끝낸 뒤 선이 떠나면 다시 잠든다',()=>{
  for(const {name,plan} of plans){
    const notes=score(plan);
    for(const {id} of boxes(plan)){
      const seen:string[]=[];
      for(let t=0;t<2*notes.period;t+=1/30){const m=mood(notes,id,[t]);if(seen[seen.length-1]!==m)seen.push(m);}
      assert.deepEqual(seen,['','on','done',''],name+' '+id);
      const life=notes.lives.get(id)!,touch=Math.min(...plan.wires.flatMap((wire,i)=>wire.to===id?[notes.beats[i].start+notes.beats[i].dur]:[]));
      assert.ok(life.wake<touch&&life.wake>touch-.5,name+' '+id);
    }
  }
});

test('되풀이되는 이음매에서 화면이 튀지 않는다',()=>{
  for(const {name,plan} of plans){
    const notes=score(plan),{period}=notes,near=1e-4;
    // A round is gone before the one after the next begins, and a new one begins with nothing.
    plan.wires.forEach((_,i)=>{assert.deepEqual(reach(notes,i,2*period),[1,1],name);assert.deepEqual(reach(notes,i,0),[0,0],name);});
    // Just before and just after, the same lengths show to within half a pixel.
    for(const k of [1,2,3])assert.ok(Math.abs(shown(plan,k*period+near)-shown(plan,k*period-near))<.5,name+' '+k+'번째 이음매');
    for(let t=period;t<2*period;t+=.37)assert.ok(Math.abs(shown(plan,t)-shown(plan,t+period))<1e-3,name);
    // The picture never stands empty for long: the next round comes in while the last one leaves.
    assert.ok(shown(plan,period+.6)>0&&shown(plan,2*period+.6)>0,name);
  }
});


const css = registerHooks({ load(url, context, next) {
  return url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, context);
} });
const {Landing} = await import('./Landing.tsx').finally(() => css.deregister());

test('공개 로그인에는 7가지 앱 언어를 제공하고 계정과 초대 문구를 번역한다', t=>{
  const previous=getAppLocale();
  t.after(()=>setAppLocale(previous));
  const door={google:true,known:{name:'봄 사용자',owner:true},invited:true,server:{name:'Fixture Mac',form:'desktop'}} satisfies Door;
  const titles=['Anthill에 로그인','Sign in to Anthill','Anthill にログイン','登录 Anthill','登入 Anthill','Iniciar sesión en Anthill','Se connecter à Anthill'];
  t.mock.method(globalThis,'fetch',async()=>assert.fail('Public landing cannot request a speech model.'));
  appLocales.forEach((locale,index)=>{
    setAppLocale(locale);
    const html=renderToStaticMarkup(createElement(Landing,{door,enter(){},join(){}}));
    assert.ok(html.includes('<h1>'+titles[index]+'</h1>'));
    assert.match(html,/landing-google/);
    assert.match(html,/landing-known/);
    assert.match(html,/landing-invited/);
    assert.equal(html.match(/<select /g)?.length,1);
    assert.equal(html.match(/<option /g)?.length,7);
    assert.match(html,new RegExp('<option [^>]*value="'+locale+'"[^>]* selected='));
    assert.doesNotMatch(html,/speech-offer|speech-model|소유자 키/);
    if(locale==='fr'){
      assert.match(html,/Continuer avec Google/);
      assert.match(html,/Continuer avec 봄 사용자/);
      assert.match(html,/invitation/);
    }
  });
});
