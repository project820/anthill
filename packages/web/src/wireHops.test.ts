import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizeEdge,normalizeNode,type FlowDoc} from '@aflow/core';
import type {Branch} from './branchCurve.ts';
import {boxes} from './diagram.ts';
import {HOP,REACH,aboveFloors,drawWires,type Drawn} from './wireHops.ts';
import {wirePaths} from './wirePaths.ts';

const board=(nodes:FlowDoc['nodes']=[],edges:FlowDoc['edges']=[],layout:'LR'|'TB'='TB'):FlowDoc=>
  ({flow:{id:'f',layout,mode:'concept',title:'',rev:0,created_at:'',updated_at:''},nodes,edges});
const line=(x0:number,y0:number,x1:number,y1:number):Branch=>({d:['M',x0,y0,'C',x0+(x1-x0)/3,y0+(y1-y0)/3,x1-(x1-x0)/3,y1-(y1-y0)/3,x1,y1].join(' '),
  mid:{x:(x0+x1)/2,y:(y0+y1)/2},sx:x0,sy:y0,tx:x1,ty:y1});
const draw=(lines:Record<string,Branch>)=>drawWires(board(),new Map(Object.entries(lines)));
/** The points of every step, the ends of its curves among them. */
const steps=(line?:Drawn)=>(line?.bridges??[]).map(b=>[...b.d.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map(m=>[Number(m[1]),Number(m[2])]));

test('선이 엇갈리면 세로 선이 오른쪽으로 비켜 넘고, 가로 선은 그대로다',()=>{
  const down=line(100,0,100,200),across=line(0,100,200,100),out=draw({down,across});
  assert.equal(out.get('across')!.d,across.d);
  const [step]=steps(out.get('down'));
  assert.equal(Math.max(...step.map(p=>p[0])),100+HOP);assert.equal(Math.min(...step.map(p=>p[0])),100);
  // 넘는 자리는 따로 그려 위에 얹고, 그늘은 아래 선에서 다리가 지나는 곳에 진다.
  const {bridges,rest}=out.get('down')!;
  assert.deepEqual(bridges!.map(b=>b.over),[['across']]);
  assert.ok(rest!.includes(' M 100 '+(100+REACH)));
  const [{from,to}]=bridges![0].shades;
  assert.equal((from.x+to.x)/2,100+HOP);assert.deepEqual([from.y,to.y],[100,100]);
  assert.equal(out.get('across')!.bridges,undefined);
  // 위로 가는 선도 같은 쪽으로 넘는다.
  assert.equal(Math.max(...steps(draw({up:line(100,200,100,0),across}).get('up'))[0].map(p=>p[0])),100+HOP);
  assert.ok(out.get('down')!.d.startsWith('M 100 0')&&out.get('down')!.d.endsWith('100 200'));
});
test('나란한 두 선은 가로 선이 한 번에 넘는다',()=>{
  const out=draw({a:line(100,0,100,200),b:line(110,0,110,200),across:line(0,100,220,100)});
  assert.equal(steps(out.get('a')).length+steps(out.get('b')).length,0);
  const all=steps(out.get('across'));
  assert.equal(all.length,1);
  assert.equal(Math.min(...all[0].map(p=>p[1])),100-HOP);
  assert.deepEqual(out.get('across')!.bridges![0].over,['a','b']);
});
test('끝 가까이에서 갈라지거나 스치듯 만나는 선에는 기호를 붙이지 않는다',()=>{
  for(const lines of [{a:line(0,0,200,0),b:line(6,-10,6,120)},{a:line(0,0,400,0),b:line(0,-20,400,20)}])
    for(const [id,path] of draw(lines as Record<string,Branch>))assert.equal(path.d,(lines as Record<string,Branch>)[id].d);
});
test('그룹 안 노드로 바로 가는 선은 테두리에 문이 생기고, 제목 글자를 비켜 간다',()=>{
  const doc=board([normalizeNode({id:'out',title:'밖',x:0,y:0}),normalizeNode({id:'g',kind:'group',title:'예약',x:-20,y:200}),
    normalizeNode({id:'in',title:'안',group:'g',x:24,y:60,parent:null})],[normalizeEdge({id:'e',source:'out',target:'in'})]);
  const path=drawWires(doc,wirePaths(doc)).get('e')!,g=boxes(doc).get('g')!;
  assert.equal(path.doors!.length,1);
  assert.ok(Math.abs(path.doors![0].y-g.y)<1);
  assert.deepEqual(path.heads!.map(h=>h.id),['g']);
  const inside={...doc,edges:[normalizeEdge({id:'e',source:'g',target:'in',source_inner:true})]};
  assert.equal(drawWires(inside,wirePaths(inside)).get('e')!.doors,undefined);
});
test('그룹 안에서 이어지는 선도 그룹 바닥 위에 그린다',()=>{
  const doc=board([normalizeNode({id:'room',kind:'group',title:'바깥'}),normalizeNode({id:'a',kind:'group',title:'공장',group:'room'}),normalizeNode({id:'b',kind:'group',title:'지점',group:'room'}),
    normalizeNode({id:'db',title:'자료',group:'room'}),normalizeNode({id:'shop',title:'본점',group:'b'}),normalizeNode({id:'out',title:'밖'}),normalizeNode({id:'far',title:'멀리'})],[]);
  const above=(source:string,target:string)=>aboveFloors(doc,{source,target});
  for(const [from,to] of [['a','b'],['a','db'],['a','shop'],['b','shop'],['out','shop'],['room','db']])assert.equal(above(from,to),true,from+'>'+to);
  assert.equal(above('out','far'),false);
  assert.equal(above('out','room'),false);
});
test('다리의 자리는 그려진 선을 따라 잰다',()=>{
  // 두 번 넘는 선. 뒤의 다리는 앞의 다리가 돌아간 만큼 멀다.
  const [one,two]=draw({down:line(100,0,100,400),a:line(0,100,200,100),b:line(0,300,200,300)}).get('down')!.bridges!;
  assert.ok(Math.abs(one.from-(100-REACH-3))<.5);
  const bow=one.to-one.from-2*(REACH+3);
  assert.ok(bow>2&&bow<HOP*2);
  assert.ok(Math.abs(two.from-(300-REACH-3)-bow)<.5&&Math.abs(two.to-(300+REACH+3)-bow*2)<.5);
});
test('같은 길로 겹쳐 가는 구간을 알고, 엇갈리기만 하는 선은 세지 않는다',()=>{
  // 처음 절반은 a와 겹치고, 그 뒤로 벌어진다.
  const out=draw({a:line(0,0,400,0),b:{...line(0,0,400,0),d:'M 0 1 C 60 1 130 1 200 1 C 260 1 330 100 400 100'},c:line(200,-200,200,200)});
  const [found,...more]=out.get('a')!.beside!;
  assert.deepEqual([found.id,more.length],['b',0]);
  assert.equal(found.from,0);assert.ok(found.to>205&&found.to<270,String(found.to));
  assert.ok(!out.get('c')?.beside);
  // 앞에서 다른 선을 넘었으면 그만큼 뒤로 밀린다.
  const plain=draw({a:line(0,0,400,0),b:line(300,1,400,1)}).get('a')!.beside![0];
  const later=draw({a:line(0,0,400,0),b:line(300,1,400,1),c:line(100,-20,100,20),d:line(108,-20,108,20)}).get('a')!;
  const bridge=later.bridges![0],bow=bridge.to-bridge.from-(bridge.over.length>1?8:0)-2*(REACH+3);
  assert.ok(Math.abs(later.beside!.find(b=>b.id==='b')!.from-plain.from-bow)<1);
});
test('휜 선도 넘는 자리의 처음과 끝에서 꺾이지 않는다',()=>{
  // 가운데가 가파른 S자 선. 넘는 자리의 양 끝에서 선의 방향이 이어져야 한다.
  const curve:Branch={d:'M 0 0 C 60 0 30 160 120 160',mid:{x:52,y:80},sx:0,sy:0,tx:120,ty:160},out=draw({curve,across:line(-60,92,220,70)});
  const v=out.get('curve')!.d.match(/-?[\d.]+/g)!.map(Number),turns:number[]=[];
  for(let i=6;i+5<v.length;i+=6){
    const [ax,ay,x,y,bx,by]=v.slice(i-2+0,i+4),before=Math.atan2(y-ay,x-ax),after=Math.atan2(by-y,bx-x);
    turns.push(Math.abs(Math.atan2(Math.sin(after-before),Math.cos(after-before)))*180/Math.PI);
  }
  assert.equal(out.get('curve')!.bridges!.length,1);
  assert.ok(Math.max(...turns)<6,turns.map(t=>t.toFixed(1)).join(' '));
});
